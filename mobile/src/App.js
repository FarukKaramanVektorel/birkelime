import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  Linking,
  Vibration,
  View,
} from "react-native";
import { io } from "socket.io-client";
import { ChallengeCard, DailyCard, SoloScreen } from "./Daily";
import { EVENTS, SERVER_URL, errorText, reasonText } from "./protocol";
import { loadStats, recordMultiGame, saveName, savedName } from "./storage";
import { Badge, Button, Card, COLORS, MeaningWord, StatRow, ui, upperTr } from "./theme";
import WordBoard from "./WordBoard";

// Alert.alert does nothing on react-native-web; fall back to the browser's alert there.
function notify(title, message) {
  if (Platform.OS === "web") window.alert(`${title}: ${message}`);
  else Alert.alert(title, message);
}

export default function App() {
  const socketRef = useRef(null);
  const [myId, setMyId] = useState(null);
  const [room, setRoom] = useState(null);
  const [round, setRound] = useState(null);
  const [roundEnd, setRoundEnd] = useState(null);
  const [gameOver, setGameOver] = useState(null);
  const [myWords, setMyWords] = useState([]);
  const [view, setView] = useState("home"); // home | solo | searching | waiting | playing | roundEnd | gameOver
  const [soloTarget, setSoloTarget] = useState(null); // { kind: "daily" } | { kind: "challenge", id } | { kind: "newChallenge" }
  const [connected, setConnected] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [roundSeconds, setRoundSeconds] = useState(30);
  const [now, setNow] = useState(Date.now());
  const [privateOpen, setPrivateOpen] = useState(false);
  const [stats, setStats] = useState(null);
  const [homeKey, setHomeKey] = useState(0); // bump to reload the home cards
  // { code, token, name }: lets the app take its seat back after a network drop.
  const sessionRef = useRef(null);
  const applyJoinRef = useRef(null);
  const viewRef = useRef(view);
  const nameRef = useRef("");
  viewRef.current = view;

  useEffect(() => {
    savedName().then((n) => { if (n) { setName((cur) => cur || n); nameRef.current = nameRef.current || n; } });
  }, []);

  useEffect(() => {
    if (view === "home") loadStats().then(setStats);
  }, [view, homeKey]);

  const ensureSocket = useCallback(() => {
    if (socketRef.current) return socketRef.current;
    const s = io(SERVER_URL, { transports: ["websocket", "polling"], reconnection: true });
    socketRef.current = s;
    s.on("connect", () => {
      setConnected(true);
      // The server drops us from the quick-match queue on disconnect: queue again.
      if (viewRef.current === "searching") {
        s.emit(EVENTS.QUICK_JOIN, { name: nameRef.current }, (res) => {
          if (res?.ok && res.room) applyJoinRef.current?.(res, nameRef.current);
        });
        return;
      }
      const session = sessionRef.current;
      if (!session?.token) return;
      s.emit(EVENTS.ROOM_JOIN, { code: session.code, token: session.token }, (res) => {
        if (res?.ok) applyJoinRef.current?.(res, session.name);
        else if (res?.error === "SESSION_EXPIRED" || res?.error === "ROOM_NOT_FOUND") {
          sessionRef.current = null;
          setRoom(null); setRound(null); setRoundEnd(null); setGameOver(null); setMyId(null);
          setView("home");
          notify("Bağlantı", "Oda artık yok veya oturum süresi doldu.");
        }
      });
    });
    s.on("disconnect", () => setConnected(false));

    s.on(EVENTS.ROOM_STATE, (r) => {
      setRoom(r);
      if (r.status === "LOBBY") setView((v) => (v === "home" || v === "solo" || v === "searching" ? v : "waiting"));
      // ROUND_END / GAME_END screens are driven by round:end / game:over (or the join ack).
    });
    s.on(EVENTS.ROUND_START, (payload) => {
      setRound(payload);
      setRoundEnd(null);
      setGameOver(null);
      setMyWords([]);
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
    // Quick match found a table while we were searching.
    s.on(EVENTS.QUICK_MATCHED, (res) => {
      if (viewRef.current !== "searching") return;
      applyJoinRef.current?.(res, nameRef.current);
    });
    return s;
  }, []);

  // Connect at start so the status line is honest and quick match is instant.
  useEffect(() => {
    ensureSocket();
    return () => {
      const s = socketRef.current;
      if (s) s.disconnect();
    };
  }, [ensureSocket]);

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
    if (view !== "playing" || !round) return undefined;
    const tick = () => setLeft(Math.max(0, Math.ceil((Date.parse(round.endsAtUtc) - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 300);
    return () => clearInterval(id);
  }, [view, round]);

  // Countdowns on the round-end screen and the quick-match table.
  const ticking = (view === "roundEnd" && room?.nextRoundAtUtc) || (view === "waiting" && room?.quick && room?.startsAtUtc);
  useEffect(() => {
    if (!ticking) return undefined;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [ticking]);

  // Apply a room:create / room:join / quick ack; a reconnect ack also restores the current screen.
  const applyJoin = (res, playerName) => {
    setMyId(res.playerId);
    setRoom(res.room);
    sessionRef.current = { code: res.room.code, token: res.token, name: playerName };
    const status = res.room.status;
    if (status === "IN_ROUND" && res.round) {
      setRound(res.round);
      setRoundEnd(null);
      setGameOver(null);
      setMyWords((res.myWords || []).slice().reverse());
      setView("playing");
    } else if (status === "GAME_END" && res.gameOver) {
      setGameOver(res.gameOver);
      setView("gameOver");
    } else if (status === "ROUND_END" && res.lastRound) {
      setRoundEnd(res.lastRound);
      setView("roundEnd");
    } else {
      setRoundEnd(null);
      setGameOver(null);
      setView("waiting");
    }
  };
  applyJoinRef.current = applyJoin;

  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const playerName = () => {
    const n = name.trim();
    if (n) { saveName(n); nameRef.current = n; }
    return n;
  };

  const resetRoom = () => {
    sessionRef.current = null;
    setRoom(null);
    setRound(null);
    setRoundEnd(null);
    setGameOver(null);
    setMyId(null);
  };

  const openSolo = (target) => {
    setSoloTarget(target);
    setView("solo");
  };

  const goHome = () => {
    setHomeKey((k) => k + 1);
    setView("home");
  };

  const doQuick = () =>
    run(async () => {
      const n = playerName();
      if (!n) return notify("Hata", "Önce adını yaz");
      resetRoom();
      setView("searching");
      const res = await emitAck(EVENTS.QUICK_JOIN, { name: n });
      if (!res.ok) {
        setView("home");
        return notify("Hata", errorText(res.error, "Rakip aranamadı"));
      }
      if (res.room) applyJoin(res, n);
    });

  const cancelQuick = () => {
    emitAck(EVENTS.QUICK_LEAVE, {});
    goHome();
  };

  const doCreate = () =>
    run(async () => {
      const n = playerName();
      if (!n) return notify("Hata", "Oyuncu adı gerekli");
      const res = await emitAck(EVENTS.ROOM_CREATE, { name: n, roundSeconds });
      if (!res.ok) return notify("Hata", errorText(res.error, "Oda oluşturulamadı"));
      applyJoin(res, n);
    });

  const doJoin = () =>
    run(async () => {
      const n = playerName();
      if (!n || !code.trim()) return notify("Hata", "Ad ve oda kodu gerekli");
      const res = await emitAck(EVENTS.ROOM_JOIN, { code: code.trim().toUpperCase(), name: n });
      if (!res.ok) return notify("Hata", errorText(res.error, "Odaya katılamadı"));
      applyJoin(res, n);
    });

  const doReady = (ready) =>
    run(async () => {
      const res = await emitAck(EVENTS.ROOM_READY, { ready });
      if (!res.ok) notify("Hata", errorText(res.error, "Durum güncellenemedi"));
    });

  const doStart = () =>
    run(async () => {
      const res = await emitAck(EVENTS.GAME_START, {});
      if (!res.ok) notify("Hata", errorText(res.error, "Başlatılamadı"));
    });

  const doStartBots = () =>
    run(async () => {
      const res = await emitAck(EVENTS.GAME_START_BOTS, { botCount: 3 });
      if (!res.ok) notify("Hata", errorText(res.error, "Botlu oyun başlatılamadı"));
    });

  const submitWord = async (w) => {
    if (!round) return null;
    const res = await emitAck(EVENTS.WORD_SUBMIT, { roundId: round.roundId, word: w });
    setMyWords((prev) => [{ word: res.word || w, accepted: !!res.ok, reason: res.reason, points: res.points || 0 }, ...prev]);
    if (res.ok) {
      Vibration.vibrate(15);
      return { ok: true, message: `+${res.points} ${upperTr(res.word || w)}` };
    }
    return { ok: false, message: res.reason ? reasonText(res.reason) : errorText(res.error) };
  };

  const doLeave = () => {
    emitAck(EVENTS.ROOM_LEAVE, {});
    resetRoom();
    goHome();
  };

  // Count a finished game in the player's stats once.
  useEffect(() => {
    if (!gameOver || !myId) return;
    const me = gameOver.standings.find((p) => p.playerId === myId);
    if (!me) return;
    const words = gameOver.history.flatMap((r) => (r.players.find((p) => p.playerId === myId)?.words || []).filter((w) => w.accepted));
    const endedAt = gameOver.history[gameOver.history.length - 1]?.endedAtUtc || "";
    recordMultiGame({ gameKey: `${gameOver.code}-${endedAt}`, place: me.rank ?? gameOver.standings.indexOf(me) + 1, words });
  }, [gameOver, myId]);

  const me = room?.players?.find((p) => p.id === myId);
  const isOwner = room?.ownerId === myId;
  const connectedPlayers = room?.players?.filter((p) => p.connected) || [];
  const allReady = connectedPlayers.length >= (room?.rules.minPlayers || 2) && connectedPlayers.every((p) => p.ready);
  const canStart = isOwner && allReady;
  // Solo play: only the owner is in the lobby → offer a game against 3 bots.
  const canStartWithBots = isOwner && room?.status === "LOBBY" && room?.players?.length === 1;
  const wasQuick = !!room?.quick;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.bg} />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        {view === "home" ? (
          <View style={{ alignItems: "center", marginBottom: 14, marginTop: 8 }}>
            <Text style={styles.logo}>Lafzen</Text>
            <Text style={[ui.muted, { fontSize: 14, textAlign: "center" }]}>8 harf, 1 joker, sayılı saniye. Kaç Türkçe kelime bulabilirsin?</Text>
          </View>
        ) : (
          <Text style={styles.subtitle}>{connected ? "● Sunucu bağlı" : "○ Sunucuya bağlanılıyor…"}</Text>
        )}

        {view === "home" && (
          <>
            <DailyCard refreshKey={homeKey} onOpen={() => openSolo({ kind: "daily" })} />
            <ChallengeCard
              refreshKey={homeKey}
              onNew={() => openSolo({ kind: "newChallenge" })}
              onOpen={(id) => openSolo({ kind: "challenge", id })}
            />
            <Card>
              <Text style={ui.h2}>Online oyna</Text>
              <Text style={ui.label}>Adın</Text>
              <TextInput style={ui.input} value={name} onChangeText={setName} maxLength={24} placeholder="Adını yaz" placeholderTextColor={COLORS.muted} />
              <Button big title="⚡ Hızlı Oyun" onPress={doQuick} disabled={busy} />
              <Text style={[ui.muted, { marginTop: 6 }]}>Sana rakip bulur; kimse yoksa botlarla hemen başlar.</Text>
              <TouchableOpacity onPress={() => setPrivateOpen((o) => !o)} style={styles.privateToggle}>
                <Text style={{ color: COLORS.muted, fontWeight: "700" }}>{privateOpen ? "▾" : "▸"} Arkadaşlarınla özel oda</Text>
              </TouchableOpacity>
              {privateOpen && (
                <View>
                  <Text style={ui.label}>Tur süresi</Text>
                  <View style={{ flexDirection: "row", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
                    {[20, 25, 30, 35, 40].map((s) => (
                      <TouchableOpacity key={s} onPress={() => setRoundSeconds(s)} style={[styles.secondsChip, roundSeconds === s && styles.secondsChipActive]}>
                        <Text style={{ color: roundSeconds === s ? "#08121f" : COLORS.text, fontWeight: "700" }}>{s} sn</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <Button title="Oda Oluştur" onPress={doCreate} disabled={busy} />
                  <Text style={[ui.label, { marginTop: 14 }]}>Oda kodu ile katıl</Text>
                  <TextInput style={ui.input} value={code} onChangeText={(t) => setCode(t.toUpperCase())} maxLength={8} placeholder="Örn. A6EPN" placeholderTextColor={COLORS.muted} autoCapitalize="characters" />
                  <Button title="Katıl" tone="purple" onPress={doJoin} disabled={busy} />
                </View>
              )}
            </Card>
            {stats && (stats.multi.games > 0 || stats.daily.played > 0) && (
              <Card>
                <Text style={ui.h3}>İstatistiklerin</Text>
                <StatRow items={[[stats.daily.played, "günlük"], [stats.daily.best, "en iyi gün"], [stats.multi.games, "online oyun"], [stats.multi.wins, "galibiyet"]]} />
                {!!stats.multi.bestWord && (
                  <Text style={[ui.muted, { marginTop: 10 }]}>
                    En iyi kelimen: <Text style={{ color: COLORS.text, fontWeight: "800" }}>{upperTr(stats.multi.bestWord)}</Text> (+{stats.multi.bestWordPoints})
                  </Text>
                )}
              </Card>
            )}
            <Card>
              <Text style={ui.h3}>Nasıl oynanır?</Text>
              {[
                "Herkes aynı harfleri görür: 2 sesli + 6 sessiz ve istediğin harfin yerine geçen bir ★ joker.",
                "Süre bitmeden olabildiğince çok kelime yaz. Ekli haller de geçerli: kalemi, geldi.",
                "Uzun kelime çok puan: 3→3, 4→5, 5→8, 6→13, 7+→21.",
              ].map((t) => (
                <Text key={t} style={{ color: COLORS.text, marginBottom: 6, lineHeight: 20 }}>•  {t}</Text>
              ))}
            </Card>
            <Text
              accessibilityRole="link"
              onPress={() => Linking.openURL(`${SERVER_URL.replace(/\/$/, "")}/gizlilik.html`).catch(() => {})}
              style={[ui.muted, { textAlign: "center", textDecorationLine: "underline", marginBottom: 12 }]}
            >
              Gizlilik
            </Text>
          </>
        )}

        {view === "solo" && soloTarget && <SoloScreen key={JSON.stringify(soloTarget)} target={soloTarget} onHome={goHome} />}

        {view === "searching" && (
          <Card style={{ alignItems: "center" }}>
            <ActivityIndicator size="large" color={COLORS.accent} style={{ marginVertical: 8 }} />
            <Text style={ui.h2}>Rakip aranıyor…</Text>
            <Text style={[ui.muted, { marginBottom: 12, textAlign: "center" }]}>Birkaç saniye içinde kimse gelmezse botlarla başlıyoruz.</Text>
            <Button small tone="ghost" title="Vazgeç" onPress={cancelQuick} />
          </Card>
        )}

        {view === "waiting" && room && room.quick && (
          <>
            <Card style={{ alignItems: "center" }}>
              <Text style={ui.h2}>Rakipler hazır!</Text>
              <Text style={styles.bigCountdown}>
                {room.startsAtUtc ? Math.max(1, Math.ceil((Date.parse(room.startsAtUtc) - now) / 1000)) : "…"}
              </Text>
              <Text style={ui.muted}>{room.rules.rounds} tur · {room.rules.roundSeconds} sn · 2 sesli + 6 sessiz + ★ joker</Text>
            </Card>
            <Card>
              <Text style={ui.h3}>Oyuncular</Text>
              {room.players.map((p) => (
                <View key={p.id} style={styles.playerRow}>
                  <Text style={styles.playerName}>{p.name}</Text>
                  {p.isBot && <Badge tone="bot">BOT</Badge>}
                  {p.id === myId && <Badge>SEN</Badge>}
                </View>
              ))}
            </Card>
          </>
        )}

        {view === "waiting" && room && !room.quick && (
          <>
            <Card>
              <Text style={ui.h2}>Bekleme Odası</Text>
              <Text style={styles.code} selectable>{room.code}</Text>
              <Text style={ui.muted}>Kodu arkadaşlarına gönder. En az {room.rules.minPlayers} kişi hazır olunca sahip başlatır. Kimse yoksa sahip 3 botla tek başına oynayabilir.</Text>
              <Text style={[ui.muted, { marginTop: 6 }]}>
                {room.rules.rounds} tur · {room.rules.roundSeconds} sn · {room.rules.poolVowels != null ? `${room.rules.poolVowels} sesli + ${room.rules.poolConsonants} sessiz harf` : `${room.rules.poolSize} harf`}{room.rules.jokerCount ? " + ★ joker" : ""}
              </Text>
            </Card>
            <Card>
              <Text style={ui.h3}>Oyuncular ({room.players.length}/{room.rules.maxPlayers})</Text>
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
                  <Text style={ui.h2}>Tur {round.roundIndex} / {round.totalRounds}</Text>
                  <Text style={ui.muted}>{wasQuick ? "Hızlı oyun" : `Oda ${round.code}`}</Text>
                </View>
                <Text style={[ui.timer, left <= 10 && { color: "#ef4444" }]}>{String(left).padStart(2, "0")}</Text>
              </View>
            </Card>
            <Card>
              <Text style={ui.h3}>Ortak Harf Havuzu</Text>
              <WordBoard key={round.roundId} letters={round.letters} jokerCount={round.jokerCount || 0} onSubmit={submitWord} disabled={left === 0} />
            </Card>
            <Card>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <Text style={ui.h3}>Kelimelerim</Text>
                <Text style={{ color: COLORS.accent, fontWeight: "800", fontSize: 20 }}>
                  {myWords.reduce((sum, w) => sum + (w.accepted ? w.points : 0), 0)}
                </Text>
              </View>
              {myWords.map((w, i) => (
                <View key={i} style={ui.wordRow}>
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
              <Text style={ui.h2}>Tur {roundEnd.roundIndex} Bitti</Text>
              <Text style={ui.muted}>Harfler: {roundEnd.letters.map(upperTr).join(" ")} · kelimeye dokun, anlamına bak</Text>
              {roundEnd.players.map((p) => {
                const words = p.words.filter((w) => w.accepted);
                return (
                  <View key={p.playerId} style={styles.standRow}>
                    <Text style={styles.standLine}>
                      <Text style={styles.standName}>{p.name}</Text>
                      {words.length ? (
                        words.map((w) => (
                          <Text key={w.word} style={styles.standWords}>
                            {" - "}
                            <MeaningWord word={w.word} lemma={w.lemma} />
                          </Text>
                        ))
                      ) : (
                        <Text style={styles.standWords}> —</Text>
                      )}
                    </Text>
                    <View style={styles.standMeta}>
                      <Text style={ui.muted}>{p.acceptedCount} kelime</Text>
                      <Text style={{ color: COLORS.accent, fontWeight: "700" }}>{p.roundScore} / {p.totalScore}</Text>
                    </View>
                  </View>
                );
              })}
            </Card>
            <Card>
              <Text style={ui.h3}>Hazırlık</Text>
              {!roundEnd.isLast && room?.nextRoundAtUtc && (
                <Text style={[ui.muted, { marginBottom: 8 }]}>
                  Herkes hazır olunca hemen, olmasa da {Math.max(0, Math.ceil((Date.parse(room.nextRoundAtUtc) - now) / 1000))} sn içinde sonraki tur başlar.
                </Text>
              )}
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
                {!roundEnd.isLast && isOwner && !wasQuick && <Button small title="Sonraki Tur" onPress={doStart} disabled={!canStart || busy} />}
                <Button small tone="ghost" title="Çık" onPress={doLeave} />
              </View>
            </Card>
          </>
        )}

        {view === "gameOver" && gameOver && (
          <Card>
            <Text style={ui.h2}>Oyun Bitti</Text>
            <Text style={ui.muted}>
              {gameOver.isTie ? `Berabere! ${gameOver.winners.map((w) => w.name).join(", ")} birinciliği paylaştı. ` : ""}
              {gameOver.totalRounds} tur sonunda genel sıralama
            </Text>
            {gameOver.standings.map((p, idx) => {
              const i = (p.rank ?? idx + 1) - 1; // equal scores share a rank
              return (
                <View key={p.playerId} style={[styles.podiumRow, i === 0 && styles.podiumFirst]}>
                  <Text style={{ width: 40, fontSize: 20, fontWeight: "800", color: i === 0 ? COLORS.gold : COLORS.muted }}>{i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `#${i + 1}`}</Text>
                  <Text style={{ flex: 1, fontWeight: "700", color: COLORS.text }}>{p.name}{p.playerId === myId ? " (sen)" : ""}</Text>
                  <Text style={{ color: i === 0 ? COLORS.gold : COLORS.text, fontWeight: "800", fontSize: 18 }}>{p.totalScore}</Text>
                </View>
              );
            })}
            <View style={{ flexDirection: "row", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
              {wasQuick ? <Button title="⚡ Yeni Hızlı Oyun" onPress={doQuick} disabled={busy} /> : <Button title="Tekrar Oyna" onPress={doCreate} disabled={busy} />}
              <Button title="Ana sayfa" tone="ghost" onPress={doLeave} />
            </View>
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  container: { padding: 16, paddingTop: 40, paddingBottom: 48, maxWidth: 720, width: "100%", alignSelf: "center" },
  logo: { color: COLORS.accent, fontSize: 40, fontWeight: "900", letterSpacing: -1, marginBottom: 4 },
  subtitle: { color: COLORS.muted, fontSize: 12, marginBottom: 12 },
  privateToggle: { marginTop: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: COLORS.line, marginBottom: 8 },
  secondsChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.field },
  secondsChipActive: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  code: { color: COLORS.gold, fontSize: 30, fontWeight: "800", letterSpacing: 5, marginVertical: 10 },
  playerRow: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: COLORS.field, borderRadius: 9, padding: 10, marginBottom: 7 },
  playerName: { color: COLORS.text, fontWeight: "700" },
  bigCountdown: { color: COLORS.accent, fontSize: 72, fontWeight: "900", marginVertical: 4 },
  standRow: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  standLine: { color: COLORS.text, fontSize: 14, lineHeight: 21 },
  standName: { color: "#ffffff", fontWeight: "800" },
  standWords: { color: COLORS.text, fontWeight: "500" },
  standMeta: { flexDirection: "row", justifyContent: "space-between", marginTop: 3 },
  podiumRow: { flexDirection: "row", alignItems: "center", backgroundColor: "rgba(148,163,184,0.12)", borderRadius: 10, padding: 12, marginBottom: 7 },
  podiumFirst: { borderColor: COLORS.gold, borderWidth: 1 },
});
