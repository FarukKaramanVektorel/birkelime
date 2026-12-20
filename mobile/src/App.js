import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { io } from "socket.io-client";
import { EVENTS, SERVER_URL, reasonText } from "./protocol";

const COLORS = {
  bg: "#0f172a",
  panel: "#1e293b",
  line: "#334155",
  text: "#e2e8f0",
  muted: "#94a3b8",
  accent: "#38bdf8",
  purple: "#a78bfa",
  ok: "#86efac",
  bad: "#fca5a5",
  gold: "#fbbf24",
};

function Badge({ children, tone }) {
  const bg = tone === "ready" ? "rgba(34,197,94,.18)" : tone === "owner" ? "rgba(251,191,36,.18)" : tone === "bot" ? "rgba(167,139,250,.18)" : "rgba(148,163,184,.18)";
  const color = tone === "ready" ? COLORS.ok : tone === "owner" ? COLORS.gold : tone === "bot" ? COLORS.purple : COLORS.muted;
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={{ color, fontSize: 10, fontWeight: "700" }}>{children}</Text>
    </View>
  );
}

function Button({ title, onPress, tone = "primary", disabled, small }) {
  const bg = tone === "primary" ? COLORS.accent : tone === "purple" ? COLORS.purple : tone === "danger" ? "#ef4444" : COLORS.line;
  const fg = tone === "ghost" ? COLORS.text : "#08121f";
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, { backgroundColor: bg, opacity: disabled ? 0.45 : 1, paddingVertical: small ? 8 : 13 }, tone === "ghost" && { borderWidth: 1, borderColor: COLORS.line }]}
    >
      <Text style={{ color: fg, fontWeight: "700", fontSize: small ? 13 : 15 }}>{title}</Text>
    </TouchableOpacity>
  );
}

function Card({ children }) {
  return <View style={styles.card}>{children}</View>;
}

// The server keeps everything lowercase; the UI shows letters/words uppercase.
const upperTr = (s) => String(s ?? "").toLocaleUpperCase("tr");
const lowerTr = (s) => String(s ?? "").toLocaleLowerCase("tr");

// Release clicked letter tiles when the text no longer contains those letters
// (e.g. the user deleted characters with Backspace). The most recently used
// tiles are released first.
function syncUsedTiles(text, prevUsed, letters) {
  const inputCounts = {};
  for (const ch of text) inputCounts[ch] = (inputCounts[ch] || 0) + 1;
  const drop = new Set();
  const usedCounts = {};
  for (let k = prevUsed.length - 1; k >= 0; k--) {
    const idx = prevUsed[k];
    const l = letters[idx];
    usedCounts[l] = (usedCounts[l] || 0) + 1;
    if (usedCounts[l] > (inputCounts[l] || 0)) drop.add(idx);
  }
  return prevUsed.filter((idx) => !drop.has(idx));
}

export default function App() {
  const socketRef = useRef(null);
  const [myId, setMyId] = useState(null);
  const [room, setRoom] = useState(null);
  const [round, setRound] = useState(null);
  const [roundEnd, setRoundEnd] = useState(null);
  const [gameOver, setGameOver] = useState(null);
  const [myWords, setMyWords] = useState([]);
  const [view, setView] = useState("login");
  const [connected, setConnected] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [word, setWord] = useState("");
  const [usedTiles, setUsedTiles] = useState([]);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [roundSeconds, setRoundSeconds] = useState(30);

  const ensureSocket = useCallback(() => {
    if (socketRef.current) return socketRef.current;
    const s = io(SERVER_URL, { transports: ["websocket", "polling"], reconnection: true });
    socketRef.current = s;
    s.on("connect", () => setConnected(true));
    s.on("disconnect", () => setConnected(false));

    s.on(EVENTS.ROOM_STATE, (r) => {
      setRoom(r);
      if (r.status === "LOBBY") setView((v) => (v === "login" ? v : "waiting"));
      else if (r.status === "ROUND_END") setView("roundEnd");
      else if (r.status === "GAME_END") setView("gameOver");
    });
    s.on(EVENTS.ROUND_START, (payload) => {
      setRound(payload);
      setRoundEnd(null);
      setGameOver(null);
      setMyWords([]);
      setWord("");
      setUsedTiles([]);
      setView("playing");
    });
    s.on(EVENTS.ROUND_END, (summary) => {
      setRoundEnd(summary);
      setView("roundEnd");
    });
    s.on(EVENTS.GAME_OVER, (over) => {
      setGameOver(over);
      setView("gameOver");
    });
    // word:result also comes as the ack to word:submit; ack is the single source of truth.
    return s;
  }, []);

  const emitAck = useCallback(
    (event, payload = {}) => {
      const s = ensureSocket();
      return new Promise((resolve) => {
        const send = () => s.emit(event, payload, (res) => resolve(res || { ok: false, error: "YANIT_YOK" }));
        if (s.connected) return send();
        s.once("connect", send);
        setTimeout(() => {
          s.off("connect", send);
          resolve({ ok: false, error: "BAĞLANTI_ZAMAN_AŞIMI" });
        }, 5000);
      });
    },
    [ensureSocket]
  );

  useEffect(() => {
    return () => {
      const s = socketRef.current;
      if (s) s.disconnect();
    };
  }, []);

  useEffect(() => {
    if (view !== "playing" || !round) return undefined;
    const tick = () => setLeft(Math.max(0, Math.ceil((Date.parse(round.endsAtUtc) - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 300);
    return () => clearInterval(id);
  }, [view, round]);

  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const doCreate = () =>
    run(async () => {
      if (!name.trim()) return Alert.alert("Hata", "Oyuncu adı gerekli");
      const res = await emitAck(EVENTS.ROOM_CREATE, { name: name.trim(), roundSeconds });
      if (!res.ok) return Alert.alert("Hata", res.error || "Oda oluşturulamadı");
      setMyId(res.playerId);
      setRoom(res.room);
      setView("waiting");
    });

  const doJoin = () =>
    run(async () => {
      if (!name.trim() || !code.trim()) return Alert.alert("Hata", "Ad ve oda kodu gerekli");
      const res = await emitAck(EVENTS.ROOM_JOIN, { code: code.trim().toUpperCase(), name: name.trim() });
      if (!res.ok) return Alert.alert("Hata", res.error || "Odaya katılamadı");
      setMyId(res.playerId);
      setRoom(res.room);
      setView("waiting");
    });

  const doReady = (ready) =>
    run(async () => {
      const res = await emitAck(EVENTS.ROOM_READY, { ready });
      if (!res.ok) Alert.alert("Hata", res.error || "Durum güncellenemedi");
    });

  const doStart = () =>
    run(async () => {
      const res = await emitAck(EVENTS.GAME_START, {});
      if (!res.ok) Alert.alert("Hata", res.error || "Başlatılamadı");
    });

  const doStartBots = () =>
    run(async () => {
      const res = await emitAck(EVENTS.GAME_START_BOTS, { botCount: 3 });
      if (!res.ok) Alert.alert("Hata", res.error || "Botlu oyun başlatılamadı");
    });

  const doSubmit = () =>
    run(async () => {
      const w = word.trim();
      if (!w || !round) return;
      setWord("");
      setUsedTiles([]);
      const res = await emitAck(EVENTS.WORD_SUBMIT, { roundId: round.roundId, word: w });
      setMyWords((prev) => [{ word: res.word || w, accepted: !!res.ok, reason: res.reason, points: res.points || 0 }, ...prev]);
      if (!res.ok && res.reason) Alert.alert("Geçersiz", reasonText(res.reason));
    });

  const doLeave = () => {
    emitAck(EVENTS.ROOM_LEAVE, {});
    setRoom(null);
    setRound(null);
    setRoundEnd(null);
    setGameOver(null);
    setMyId(null);
    setView("login");
  };

  const me = room?.players?.find((p) => p.id === myId);
  const isOwner = room?.ownerId === myId;
  const connectedPlayers = room?.players?.filter((p) => p.connected) || [];
  const allReady = connectedPlayers.length >= (room?.rules.minPlayers || 2) && connectedPlayers.every((p) => p.ready);
  const canStart = isOwner && allReady && connectedPlayers.length >= (room?.rules.minPlayers || 2);
  // Solo play: only the owner is in the lobby → offer a game against 3 bots.
  const canStartWithBots = isOwner && room?.status === "LOBBY" && room?.players?.length === 1;

  const poolCounts = {};
  if (round) for (const l of round.letters) poolCounts[l] = (poolCounts[l] || 0) + 1;

  const pressLetter = (l, i) => {
    if (!round) return;
    if (usedTiles.includes(i)) {
      // Clicking the most recently added letter again removes it from the word.
      const isLast = usedTiles[usedTiles.length - 1] === i;
      if (isLast && word.endsWith(l)) {
        setWord(word.slice(0, -1));
        setUsedTiles(usedTiles.slice(0, -1));
      }
      return;
    }
    const inWord = [...word].filter((c) => c === l).length;
    if (inWord >= (poolCounts[l] || 0)) return; // no more copies of this letter in the pool
    setWord(word + l);
    setUsedTiles([...usedTiles, i]);
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Bir Kelime Bir İşlem</Text>
        <Text style={styles.subtitle}>{connected ? "Sunucu bağlı" : "Sunucuya bağlanılıyor…"} · Web ile aynı odada oyna</Text>

        {view === "login" && (
          <>
            <Card>
              <Text style={styles.label}>Oyuncu adı</Text>
              <TextInput style={styles.input} value={name} onChangeText={setName} maxLength={24} placeholder="Adını yaz" placeholderTextColor={COLORS.muted} />
              <Text style={styles.label}>Tur süresi (20–40 saniye)</Text>
              <View style={{ flexDirection: "row", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
                {[20, 25, 30, 35, 40].map((s) => (
                  <TouchableOpacity
                    key={s}
                    onPress={() => setRoundSeconds(s)}
                    style={[styles.secondsChip, roundSeconds === s && styles.secondsChipActive]}
                  >
                    <Text style={{ color: roundSeconds === s ? "#08121f" : COLORS.text, fontWeight: "700" }}>{s} sn</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Button title="Oda Oluştur" onPress={doCreate} disabled={busy} />
            </Card>
            <Card>
              <Text style={styles.label}>Oda kodu ile katıl</Text>
              <TextInput style={styles.input} value={code} onChangeText={(t) => setCode(t.toUpperCase())} maxLength={8} placeholder="Örn. A6EPN" placeholderTextColor={COLORS.muted} autoCapitalize="characters" />
              <Button title="Katıl" tone="purple" onPress={doJoin} disabled={busy} />
            </Card>
          </>
        )}

        {view === "waiting" && room && (
          <>
            <Card>
              <Text style={styles.h2}>Bekleme Odası</Text>
              <Text style={styles.code}>{room.code}</Text>
              <Text style={styles.muted}>En az {room.rules.minPlayers} kişi hazır olunca sahip başlatır. Kimse yoksa sahip 3 botla tek başına oynayabilir.</Text>
            </Card>
            <Card>
              <Text style={styles.h3}>Oyuncular ({room.players.length}/{room.rules.maxPlayers})</Text>
              {room.players.map((p) => (
                <View key={p.id} style={styles.playerRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.playerName}>{p.name}</Text>
                    <View style={{ flexDirection: "row", marginTop: 3 }}>
                      {p.isBot && <Badge tone="bot">BOT</Badge>}
                      {p.isOwner && <Badge tone="owner">SAHİP</Badge>}
                      {p.ready ? <Badge tone="ready">HAZIR</Badge> : <Badge>BEKLİYOR</Badge>}
                      {p.id === myId && <Badge>SEN</Badge>}
                      {!p.connected && <Badge>BAĞLANTI YOK</Badge>}
                    </View>
                  </View>
                  {p.id === myId && <Button small tone={me?.ready ? "ghost" : "primary"} title={me?.ready ? "Hazırı geri al" : "Hazırım"} onPress={() => doReady(!me?.ready)} />}
                </View>
              ))}
              <View style={{ flexDirection: "row", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                {isOwner && <Button title={`Başlat (${connectedPlayers.length}/${room.rules.minPlayers}+)`} onPress={doStart} disabled={!canStart || busy} small />}
                {canStartWithBots && <Button title="3 Botla Başla" tone="purple" onPress={doStartBots} disabled={busy} small />}
                <Button title="Çık" tone="ghost" onPress={doLeave} small />
              </View>
            </Card>
          </>
        )}

        {view === "playing" && round && (
          <>
            <Card>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <View>
                  <Text style={styles.h2}>Tur {round.roundIndex} / {round.totalRounds}</Text>
                  <Text style={styles.muted}>Oda {round.code}</Text>
                </View>
                <Text style={[styles.timer, left <= 10 && { color: "#ef4444" }]}>{String(left).padStart(2, "0")}</Text>
              </View>
            </Card>
            <Card>
              <Text style={styles.h3}>Ortak Harf Havuzu</Text>
              <View style={styles.letters}>
                {round.letters.map((l, i) => {
                  const used = usedTiles.includes(i);
                  const isLast = used && usedTiles[usedTiles.length - 1] === i && word.endsWith(l);
                  const inWord = [...word].filter((c) => c === l).length;
                  const quotaFull = !used && inWord >= (poolCounts[l] || 0);
                  const disabled = (used && !isLast) || quotaFull;
                  return (
                    <TouchableOpacity
                      key={`${l}-${i}`}
                      style={[
                        styles.letter,
                        ((used && !isLast) || quotaFull) && { opacity: 0.35 },
                        isLast && { borderColor: COLORS.accent, backgroundColor: "#243b55" },
                      ]}
                      disabled={disabled}
                      onPress={() => pressLetter(l, i)}
                    >
                      <Text style={styles.letterText}>{upperTr(l)}</Text>
                    </TouchableOpacity>
                  );
                })}
                {round.jokerCount > 0 && (
                  <View style={[styles.letter, { borderColor: COLORS.purple }]}>
                    <Text style={[styles.letterText, { color: COLORS.purple }]}>★</Text>
                  </View>
                )}
              </View>
              <Text style={[styles.muted, { marginBottom: 8 }]}>Harflere tıkla; son eklediğin harfe tekrar tıklarsan kelimeden silinir.</Text>
              <TextInput
                style={styles.input}
                value={upperTr(word)}
                onChangeText={(text) => {
                  const lower = lowerTr(text);
                  setWord(lower);
                  setUsedTiles((prev) => syncUsedTiles(lower, prev, round.letters));
                }}
                autoCapitalize="characters"
                placeholder="Kelimeni yaz"
                placeholderTextColor={COLORS.muted}
                maxLength={12}
                onSubmitEditing={doSubmit}
                returnKeyType="send"
                autoCapitalize="none"
              />
              <Button title="Gönder" onPress={doSubmit} disabled={busy} />
            </Card>
            <Card>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={styles.h3}>Kelimelerim</Text>
                <Text style={{ color: COLORS.accent, fontWeight: "800", fontSize: 20 }}>
                  {myWords.reduce((sum, w) => sum + (w.accepted ? w.points : 0), 0)}
                </Text>
              </View>
              {myWords.map((w, i) => (
                <View key={i} style={styles.wordRow}>
                  <Text style={{ color: w.accepted ? COLORS.ok : COLORS.bad }}>{w.accepted ? "✓" : "✕"} {upperTr(w.word)} {!w.accepted && `(${reasonText(w.reason)})`}</Text>
                  <Text style={{ color: w.accepted ? COLORS.ok : COLORS.bad, fontWeight: "700" }}>{w.accepted ? `+${w.points}` : "0"}</Text>
                </View>
              ))}
            </Card>
          </>
        )}

        {view === "roundEnd" && roundEnd && (
          <>
            <Card>
              <Text style={styles.h2}>Tur {roundEnd.roundIndex} Bitti</Text>
              <Text style={styles.muted}>Harfler: {roundEnd.letters.map(upperTr).join(" ")}</Text>
              {roundEnd.players.map((p) => {
                const words = p.words.filter((w) => w.accepted).map((w) => upperTr(w.word));
                return (
                  <View key={p.playerId} style={styles.standRow}>
                    <Text style={styles.standLine}>
                      <Text style={styles.standName}>{p.name}</Text>
                      <Text style={styles.standWords}>{words.length ? ` - ${words.join(" - ")}` : " —"}</Text>
                    </Text>
                    <View style={styles.standMeta}>
                      <Text style={styles.muted}>{p.acceptedCount} kelime</Text>
                      <Text style={{ color: COLORS.accent, fontWeight: "700" }}>{p.roundScore} / {p.totalScore}</Text>
                    </View>
                  </View>
                );
              })}
            </Card>
            <Card>
              <Text style={styles.h3}>Hazırlık</Text>
              {room?.players.map((p) => (
                <View key={p.id} style={styles.playerRow}>
                  <Text style={{ flex: 1, color: COLORS.text }}>
                    {p.name}{" "}
                    <Text style={{ color: p.ready ? COLORS.ok : COLORS.muted, fontWeight: "700" }}>{p.ready ? "✓" : "…"}</Text>
                  </Text>
                  {p.id === myId && <Button small tone={me?.ready ? "ghost" : "primary"} title={me?.ready ? "Hazırı geri al" : "Hazırım"} onPress={() => doReady(!me?.ready)} />}
                </View>
              ))}
              <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                {!roundEnd.isLast && isOwner && <Button small title="Sonraki Tur" onPress={doStart} disabled={!canStart || busy} />}
                <Button small tone="ghost" title="Çık" onPress={doLeave} />
              </View>
            </Card>
          </>
        )}

        {view === "gameOver" && gameOver && (
          <Card>
            <Text style={styles.h2}>Oyun Bitti</Text>
            <Text style={styles.muted}>{gameOver.totalRounds} tur sonunda genel sıralama</Text>
            {gameOver.standings.map((p, i) => (
              <View key={p.playerId} style={[styles.podiumRow, i === 0 && styles.podiumFirst]}>
                <Text style={{ width: 40, fontSize: 20, fontWeight: "800", color: i === 0 ? COLORS.gold : COLORS.muted }}>{i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `#${i + 1}`}</Text>
                <Text style={{ flex: 1, fontWeight: "700", color: COLORS.text }}>{p.name}{p.playerId === myId ? " (sen)" : ""}</Text>
                <Text style={{ color: i === 0 ? COLORS.gold : COLORS.text, fontWeight: "800", fontSize: 18 }}>{p.totalScore}</Text>
              </View>
            ))}
            <View style={{ flexDirection: "row", gap: 8, marginTop: 14 }}>
              <Button title="Tekrar Oyna" onPress={doCreate} disabled={busy} />
              <Button title="Çık" tone="ghost" onPress={doLeave} />
            </View>
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  container: { padding: 16, paddingBottom: 48, maxWidth: 720, width: "100%", alignSelf: "center" },
  title: { color: COLORS.text, fontSize: 24, fontWeight: "800" },
  subtitle: { color: COLORS.muted, fontSize: 13, marginBottom: 16 },
  card: { backgroundColor: COLORS.panel, borderWidth: 1, borderColor: COLORS.line, borderRadius: 14, padding: 16, marginBottom: 12 },
  h2: { color: COLORS.text, fontSize: 19, fontWeight: "800", marginBottom: 6 },
  h3: { color: COLORS.text, fontSize: 15, fontWeight: "700", marginBottom: 8 },
  muted: { color: COLORS.muted, fontSize: 13 },
  label: { color: COLORS.muted, fontSize: 12, marginBottom: 5 },
  input: { backgroundColor: "#0b1220", color: COLORS.text, borderWidth: 1, borderColor: COLORS.line, borderRadius: 9, padding: 12, fontSize: 16, marginBottom: 10 },
  secondsChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, borderWidth: 1, borderColor: COLORS.line, backgroundColor: "#0b1220" },
  secondsChipActive: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  button: { borderRadius: 9, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  badge: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, marginRight: 4 },
  code: { color: COLORS.gold, fontSize: 30, fontWeight: "800", letterSpacing: 5, marginVertical: 10 },
  playerRow: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#0b1220", borderRadius: 9, padding: 10, marginBottom: 7 },
  playerName: { color: COLORS.text, fontWeight: "700" },
  timer: { color: COLORS.accent, fontSize: 40, fontWeight: "800" },
  letters: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  letter: { width: 48, height: 48, borderRadius: 9, backgroundColor: COLORS.line, borderWidth: 1, borderColor: "#4a6285", alignItems: "center", justifyContent: "center" },
  letterText: { color: COLORS.text, fontSize: 22, fontWeight: "800" },
  wordRow: { flexDirection: "row", justifyContent: "space-between", backgroundColor: "#0b1220", padding: 8, borderRadius: 8, marginBottom: 5 },
  standRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  standLine: { color: COLORS.text, fontSize: 14, lineHeight: 21 },
  standName: { color: "#ffffff", fontWeight: "800" },
  standWords: { color: COLORS.text, fontWeight: "500" },
  standMeta: { flexDirection: "row", justifyContent: "space-between", marginTop: 3 },
  podiumRow: { flexDirection: "row", alignItems: "center", backgroundColor: "rgba(148,163,184,0.12)", borderRadius: 10, padding: 12, marginBottom: 7 },
  podiumFirst: { borderColor: COLORS.gold, borderWidth: 1 },
});
