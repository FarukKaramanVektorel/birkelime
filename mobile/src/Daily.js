// Solo puzzles: the daily puzzle (same letters for everyone today) and challenges (fresh letters
// shared by code or link). Mirrors client/daily.js.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Share, Text, TextInput, Vibration, View } from "react-native";
import { api } from "./api";
import { errorText, reasonText, SERVER_URL } from "./protocol";
import {
  CHALLENGE_PROGRESS, DAILY_PROGRESS, clearProgress, currentStreak, deviceId, loadProgress, loadStats,
  pendingChallengeId, recordDaily, saveName, saveProgress, savedName,
} from "./storage";
import { Button, Card, COLORS, formatDuration, MeaningWord, StatRow, ui, upperTr } from "./theme";
import WordBoard from "./WordBoard";

/** Re-render every `ms` while mounted (for countdowns). */
function useNow(ms = 1000, active = true) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms, active]);
  return now;
}

// ------------------------------------------------------------------ modes

const DAILY = {
  kind: "daily",
  progressKey: DAILY_PROGRESS,
  progressId: (p) => p.date,
  eyebrow: (p) => `GÜNÜN BULMACASI #${p.number}`,
  load: async () => api(`/api/daily?device=${encodeURIComponent(await deviceId())}`),
  check: (word, used) => api("/api/daily/check", { word, used }),
  submit: (body) => api("/api/daily/submit", body),
};

function challengeMode(id) {
  const base = `/api/challenge/${encodeURIComponent(id)}`;
  return {
    kind: "challenge",
    progressKey: CHALLENGE_PROGRESS,
    progressId: (p) => p.id,
    eyebrow: () => "MEYDAN OKUMA",
    load: async () => api(`${base}?device=${encodeURIComponent(await deviceId())}`),
    check: (word, used) => api(`${base}/check`, { word, used }),
    submit: (body) => api(`${base}/submit`, body),
  };
}

export const normalizeCode = (code) => String(code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

// ------------------------------------------------------------------ sharing

const LENGTH_SQUARES = { 3: "⬜", 4: "🟨", 5: "🟩", 6: "🟦" };
const squareFor = (len) => LENGTH_SQUARES[len] || "🟪";
const squaresFor = (words) => [...words].sort((a, b) => a.word.length - b.word.length).slice(0, 24).map((w) => squareFor(w.word.length)).join("");
// Links only make sense when the server is reachable from the internet.
const publicUrl = SERVER_URL.startsWith("https://") ? SERVER_URL.replace(/\/$/, "") : "";

export function shareText(result) {
  const longest = result.words.reduce((m, w) => Math.max(m, w.word.length), 0);
  return [
    `Lafzen · Günün Bulmacası #${result.number}`,
    `🏆 ${result.score} puan · ${result.words.length} kelime${result.rank ? ` · ${result.rank}./${result.players}` : ""}`,
    squaresFor(result.words) || "—",
    longest ? `En uzun kelimem: ${longest} harf` : "",
    publicUrl,
  ].filter(Boolean).join("\n");
}

export function challengeShareText(result) {
  return [
    "Lafzen · Meydan okuma ⚔️",
    `🏆 ${result.score} puan · ${result.words.length} kelime`,
    squaresFor(result.words) || "—",
    "Aynı harflerle beni geçebilir misin?",
    `Kod: ${result.id}`,
    publicUrl ? `${publicUrl}/m/${result.id}` : "",
  ].filter(Boolean).join("\n");
}

// ------------------------------------------------------------------ home cards

/** Home screen card: today's puzzle, streak and the play / result button. `refreshKey` reloads it. */
export function DailyCard({ onOpen, refreshKey }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await DAILY.load();
      if (!alive) return;
      if (!res.ok) return setState({ error: true });
      const stats = await loadStats();
      const progress = await loadProgress(DAILY_PROGRESS, res.puzzle.date);
      setState({
        puzzle: res.puzzle,
        result: res.result,
        streak: currentStreak(stats, res.puzzle.date),
        inProgress: !!progress,
        loadedAt: Date.now(),
      });
    })();
    return () => { alive = false; };
  }, [refreshKey]);
  const now = useNow(1000, !!state.result);

  if (state.loading) return <Card style={dailyCardStyle}><ActivityIndicator color={COLORS.purple} /></Card>;
  if (state.error) return <Card style={dailyCardStyle}><Text style={ui.muted}>Günün bulmacası şu an yüklenemedi.</Text></Card>;
  const { puzzle, result, streak, inProgress, loadedAt } = state;
  return (
    <Card style={dailyCardStyle}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}>
          <Text style={ui.eyebrow}>GÜNÜN BULMACASI #{puzzle.number}</Text>
          <Text style={[ui.h2, { marginTop: 4, marginBottom: 2 }]}>Herkese aynı harfler, tek hak</Text>
          <Text style={ui.muted}>{puzzle.durationSeconds} saniye · 2 sesli + 6 sessiz + ★ joker</Text>
        </View>
        <View style={[streakStyle, streak > 0 && { backgroundColor: "rgba(251,146,60,.14)" }]}>
          <Text style={{ fontSize: 20, fontWeight: "900", color: streak > 0 ? COLORS.fire : COLORS.muted }}>🔥 {streak}</Text>
        </View>
      </View>
      {result ? (
        <>
          <Text style={{ color: COLORS.text, marginTop: 12, fontSize: 15 }}>
            Bugün <Text style={{ fontWeight: "900" }}>{result.score}</Text> puan · {result.players} oyuncu içinde <Text style={{ fontWeight: "900" }}>{result.rank}.</Text>
          </Text>
          <Button title="Sonucu ve sıralamayı gör" onPress={onOpen} style={{ marginTop: 10 }} />
          <Text style={[ui.muted, { marginTop: 8 }]}>Yeni bulmaca: {formatDuration(puzzle.nextPuzzleInMs - (now - loadedAt))}</Text>
        </>
      ) : (
        <Button big title={inProgress ? "Devam et" : "Oyna"} onPress={onOpen} style={{ marginTop: 12, alignSelf: "flex-start", paddingHorizontal: 28 }} />
      )}
    </Card>
  );
}

const dailyCardStyle = { borderColor: "rgba(167,139,250,.55)", backgroundColor: "#221f3d" };
const streakStyle = { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, backgroundColor: "rgba(148,163,184,.12)" };

/** Home screen card: start a challenge, join one by code, or finish the one left open. */
export function ChallengeCard({ onNew, onOpen, refreshKey }) {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(null);
  useEffect(() => {
    pendingChallengeId().then(setPending);
  }, [refreshKey]);
  const clean = normalizeCode(code);
  return (
    <Card style={{ borderColor: "rgba(56,189,248,.45)", backgroundColor: "#16283b" }}>
      <Text style={[ui.eyebrow, { color: COLORS.accent }]}>MEYDAN OKU</Text>
      <Text style={[ui.h2, { marginTop: 4, marginBottom: 2 }]}>Arkadaşına aynı harfleri gönder</Text>
      <Text style={[ui.muted, { marginBottom: 12 }]}>Yeni harflerle 90 saniye oyna, kodu gönder. Kim daha çok puan yapacak?</Text>
      <View style={ui.row}>
        {pending && <Button title="Yarım kalanı bitir" onPress={() => onOpen(pending)} />}
        <Button title="⚔️ Meydan okuma başlat" tone={pending ? "ghost" : "primary"} onPress={onNew} />
      </View>
      <Text style={[ui.label, { marginTop: 14 }]}>Arkadaşından kod mu geldi?</Text>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <TextInput
          style={[ui.input, { flex: 1, marginBottom: 0, letterSpacing: 3 }]}
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase())}
          maxLength={8}
          placeholder="Örn. HUFJJ7"
          placeholderTextColor={COLORS.muted}
          autoCapitalize="characters"
          autoCorrect={false}
        />
        <Button title="Oyna" tone="purple" onPress={() => onOpen(clean)} disabled={clean.length !== 6} />
      </View>
    </Card>
  );
}

// ------------------------------------------------------------------ screen

/**
 * Full solo flow: intro → play → result.
 * target: { kind: "daily" } | { kind: "challenge", id } | { kind: "newChallenge" }
 */
export function SoloScreen({ target, onHome }) {
  const [mode, setMode] = useState(null);
  const [phase, setPhase] = useState("loading"); // loading | error | intro | play | sending | sendError | result
  const [puzzle, setPuzzle] = useState(null);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [starting, setStarting] = useState(false);

  const showResult = useCallback(async (m, res) => {
    setStats(await loadStats());
    setMode(m);
    setResult(res);
    setPhase("result");
  }, []);

  const finish = useCallback(async (m, pr) => {
    setPhase("sending");
    const res = await m.submit({
      deviceId: await deviceId(),
      name: pr.name || (await savedName()),
      words: pr.words.map((w) => w.word),
    });
    if (!res.ok) {
      setError(errorText(res.error, "Sonuç gönderilemedi"));
      setPhase("sendError");
      return;
    }
    await clearProgress(m.progressKey);
    if (m.kind === "daily") await recordDaily(res.date, res.score);
    showResult(m, res);
  }, [showResult]);

  useEffect(() => {
    (async () => {
      setName(await savedName());
      if (target.kind === "newChallenge") {
        setMode(null);
        return setPhase("intro");
      }
      const m = target.kind === "daily" ? DAILY : challengeMode(target.id);
      setMode(m);
      const res = await m.load();
      if (!res.ok) {
        if (m.kind === "challenge" && (await pendingChallengeId()) === target.id) await clearProgress(m.progressKey);
        setError(errorText(res.error, "Bulmaca yüklenemedi"));
        return setPhase("error");
      }
      setPuzzle(res.puzzle);
      if (res.result) return showResult(m, res.result);
      const saved = await loadProgress(m.progressKey, m.progressId(res.puzzle));
      if (saved) {
        setProgress(saved);
        if (Date.now() >= saved.startedAt + res.puzzle.durationSeconds * 1000) return finish(m, saved);
        return setPhase("play");
      }
      setPhase("intro");
    })();
  }, [target, finish, showResult]);

  if (phase === "loading" || phase === "sending") {
    return (
      <Card>
        <ActivityIndicator color={COLORS.accent} style={{ marginBottom: 8 }} />
        <Text style={[ui.muted, { textAlign: "center" }]}>{phase === "sending" ? "Sonuçlar hesaplanıyor…" : "Bulmaca yükleniyor…"}</Text>
      </Card>
    );
  }
  if (phase === "error" || phase === "sendError") {
    return (
      <Card>
        <Text style={ui.h2}>{phase === "error" ? "Bulmaca açılamadı" : "Sonuç gönderilemedi"}</Text>
        <Text style={[ui.muted, { marginBottom: 12 }]}>{error}</Text>
        <View style={ui.row}>
          {phase === "sendError" && <Button title="Tekrar dene" onPress={() => finish(mode, progress)} />}
          <Button title="Ana sayfa" tone="ghost" onPress={onHome} />
        </View>
      </Card>
    );
  }
  if (phase === "intro") {
    const creating = !mode;
    const start = async () => {
      const n = name.trim();
      if (n) await saveName(n);
      let m = mode;
      let p = puzzle;
      if (creating) {
        setStarting(true);
        const res = await api("/api/challenge", { deviceId: await deviceId(), name: n });
        setStarting(false);
        if (!res.ok) return setError(errorText(res.error, "Meydan okuma başlatılamadı"));
        p = res.puzzle;
        m = challengeMode(p.id);
        setMode(m);
        setPuzzle(p);
      }
      const pr = { id: m.progressId(p), startedAt: Date.now(), words: [], name: n };
      await saveProgress(m.progressKey, pr);
      setProgress(pr);
      setPhase("play");
    };
    let heading = "Hazır mısın?";
    let lead = null;
    if (creating) {
      heading = "Meydan okuma başlat";
      lead = "Yeni harflerle önce sen oyna. Bitince kodu arkadaşlarına gönder; aynı harflerle seni geçmeye çalışsınlar.";
    } else if (mode.kind === "challenge") {
      heading = `${puzzle.creatorName} sana meydan okudu!`;
      lead = puzzle.creatorScore != null ? `${puzzle.creatorScore} puan yaptı. Geçebilir misin?` : "Aynı harflerle kim daha çok puan yapacak?";
    }
    return (
      <Card>
        <Text style={ui.eyebrow}>{creating ? "MEYDAN OKUMA" : mode.eyebrow(puzzle)}</Text>
        <Text style={ui.h1}>{heading}</Text>
        {!!lead && <Text style={[ui.muted, { fontSize: 15, marginBottom: 10 }]}>{lead}</Text>}
        {[
          "Herkes aynı 8 harfi görür: 2 sesli + 6 sessiz ve bir ★ joker.",
          `${puzzle?.durationSeconds || 90} saniyen var. Uzun kelime çok puan: 3→3, 4→5, 5→8, 6→13, 7+→21.`,
          "Ekli haller de geçerli: kalemi, geldi, istiyorum.",
          "Tek hakkın var. Sonunda sıralamanı ve kaçırdığın kelimeleri görürsün.",
        ].map((t) => (
          <Text key={t} style={{ color: COLORS.text, marginBottom: 6, lineHeight: 20 }}>•  {t}</Text>
        ))}
        <Text style={[ui.label, { marginTop: 8 }]}>Sıralamada görünecek adın</Text>
        <TextInput style={ui.input} value={name} onChangeText={setName} maxLength={24} placeholder="Adın (isteğe bağlı)" placeholderTextColor={COLORS.muted} />
        {!!error && <Text style={{ color: COLORS.bad, marginBottom: 8 }}>{error}</Text>}
        <View style={ui.row}>
          <Button big title="Başla" onPress={start} disabled={starting} style={{ paddingHorizontal: 28 }} />
          <Button title="Geri" tone="ghost" onPress={onHome} />
        </View>
      </Card>
    );
  }
  if (phase === "play") return <SoloPlay mode={mode} puzzle={puzzle} progress={progress} onEnd={(p) => finish(mode, p)} />;
  return <SoloResult mode={mode} result={result} stats={stats} onHome={onHome} onNewChallenge={() => { setMode(null); setPuzzle(null); setError(""); setPhase("intro"); }} />;
}

function SoloPlay({ mode, puzzle, progress, onEnd }) {
  const endsAt = progress.startedAt + puzzle.durationSeconds * 1000;
  const [words, setWords] = useState(progress.words); // accepted: [{word, points, lemma, at}]
  const [attempts, setAttempts] = useState([]); // rejected, display only
  const [confirmFinish, setConfirmFinish] = useState(false);
  const wordsRef = useRef(words);
  const endedRef = useRef(false);
  const now = useNow(250);
  const left = Math.max(0, Math.ceil((endsAt - now) / 1000));

  const end = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;
    onEnd({ ...progress, words: wordsRef.current });
  }, [onEnd, progress]);

  useEffect(() => {
    if (left === 0) end();
  }, [left, end]);

  const submit = async (word) => {
    const res = await mode.check(word, wordsRef.current.map((w) => w.word));
    if (endedRef.current) return null;
    if (res.ok) {
      if (!wordsRef.current.some((w) => w.word === res.word)) {
        const next = [...wordsRef.current, { word: res.word, points: res.points, lemma: res.lemma, at: Date.now() }];
        wordsRef.current = next;
        setWords(next);
        saveProgress(mode.progressKey, { ...progress, words: next });
        Vibration.vibrate(15);
      }
      return { ok: true, message: `+${res.points} ${upperTr(res.word)}` };
    }
    const message = res.reason ? reasonText(res.reason) : errorText(res.error);
    setAttempts((a) => [...a, { word: res.word || word, reason: message, at: Date.now() }]);
    return { ok: false, message };
  };

  const score = words.reduce((s, w) => s + w.points, 0);
  const list = [...attempts.map((a) => ({ ...a, accepted: false })), ...words.map((w) => ({ ...w, accepted: true }))].sort((a, b) => (b.at || 0) - (a.at || 0));
  const target = mode.kind === "challenge" && puzzle.creatorScore != null ? puzzle.creatorScore : null;

  return (
    <>
      <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View>
            <Text style={ui.eyebrow}>{mode.eyebrow(puzzle)}</Text>
            <Text style={ui.muted}>
              Puan: <Text style={{ color: COLORS.accent, fontWeight: "900", fontSize: 18 }}>{score}</Text> · {words.length} kelime
              {target != null ? ` · hedef ${target}` : ""}
            </Text>
          </View>
          <Text style={[ui.timer, left <= 10 && { color: "#ef4444" }]}>{String(left).padStart(2, "0")}</Text>
        </View>
      </Card>
      <Card>
        <WordBoard letters={puzzle.letters} jokerCount={puzzle.jokerCount} onSubmit={submit} disabled={left === 0} />
      </Card>
      <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <Text style={[ui.h3, { marginBottom: 0 }]}>Bulduğun kelimeler</Text>
          {confirmFinish ? (
            <View style={ui.row}>
              <Button small tone="danger" title="Evet, bitir" onPress={end} />
              <Button small tone="ghost" title="Vazgeç" onPress={() => setConfirmFinish(false)} />
            </View>
          ) : (
            <Button small tone="ghost" title="Bitir" onPress={() => setConfirmFinish(true)} />
          )}
        </View>
        {confirmFinish && <Text style={[ui.muted, { marginBottom: 8 }]}>Bitirirsen bunu tekrar oynayamazsın.</Text>}
        {list.map((w, i) => (
          <View key={`${w.word}-${i}`} style={ui.wordRow}>
            <Text style={{ color: w.accepted ? COLORS.ok : COLORS.bad }}>{w.accepted ? "✓" : "✕"} {upperTr(w.word)}{w.accepted ? "" : ` (${w.reason})`}</Text>
            <Text style={{ color: w.accepted ? COLORS.ok : COLORS.bad, fontWeight: "700" }}>{w.accepted ? `+${w.points}` : "0"}</Text>
          </View>
        ))}
      </Card>
    </>
  );
}

/** One line comparing you with the person who sent the challenge. */
function rivalLine(result) {
  if (result.isCreator) {
    return result.players > 1 ? `${result.players} kişi oynadı · sıran ${result.rank}.` : "Şimdi kodu gönder; arkadaşların seni geçmeye çalışsın.";
  }
  const creator = result.leaderboard.find((e) => e.isCreator);
  if (!creator) return `${result.players} oyuncu içinde ${result.rank}.`;
  const diff = result.score - creator.score;
  if (diff > 0) return `🎉 ${creator.name} adlı rakibini ${diff} puan farkla geçtin!`;
  if (diff === 0) return `Berabere! İkiniz de ${result.score} puan.`;
  return `${creator.name} ${-diff} puan önde. Sen de yeni bir meydan okuma başlat!`;
}

function SoloResult({ mode, result, stats, onHome, onNewChallenge }) {
  const isDaily = mode.kind === "daily";
  const [loadedAt] = useState(Date.now());
  const [shareFallback, setShareFallback] = useState("");
  const now = useNow(1000, isDaily);
  const streak = isDaily ? currentStreak(stats, result.date) : 0;
  const words = [...result.words].sort((a, b) => b.points - a.points || b.word.length - a.word.length);

  const share = async () => {
    const text = isDaily ? shareText(result) : challengeShareText(result);
    try {
      await Share.share({ message: text });
    } catch {
      setShareFallback(text); // e.g. web without navigator.share: let the player copy it by hand
    }
  };

  return (
    <>
      <Card style={{ alignItems: "center" }}>
        <Text style={ui.eyebrow}>{isDaily ? `GÜNÜN BULMACASI #${result.number}` : "MEYDAN OKUMA"}</Text>
        <Text style={{ color: COLORS.accent, fontSize: 60, fontWeight: "900", lineHeight: 70 }}>
          {result.score}<Text style={{ color: COLORS.muted, fontSize: 18, fontWeight: "600" }}> puan</Text>
        </Text>
        <Text style={{ color: COLORS.text, fontSize: 15, textAlign: "center" }}>
          {result.words.length} kelime · {isDaily
            ? `${result.players} oyuncu içinde ${result.rank}.${result.players > 1 ? ` · oyuncuların %${result.percentile}'inden iyi` : ""}`
            : rivalLine(result)}
        </Text>
        {isDaily ? (
          <View style={{ alignSelf: "stretch" }}>
            <StatRow items={[[`🔥 ${streak}`, "seri"], [stats.daily.played, "oynanan"], [stats.daily.best, "en iyi"], [stats.daily.maxStreak, "en uzun seri"]]} />
          </View>
        ) : (
          <Text style={[ui.code, { marginTop: 10 }]} selectable>{result.id}</Text>
        )}
        <View style={[ui.row, { marginTop: 14, justifyContent: "center" }]}>
          <Button big title={isDaily ? "Sonucu paylaş" : "⚔️ Kodu gönder"} onPress={share} style={{ paddingHorizontal: 22 }} />
          {!isDaily && <Button title="Yeni meydan okuma" tone="purple" onPress={onNewChallenge} />}
          <Button title="Ana sayfa" tone="ghost" onPress={onHome} />
        </View>
        {!!shareFallback && (
          <View style={{ alignSelf: "stretch", marginTop: 10 }}>
            <Text style={ui.label}>Paylaşım açılamadı; metni seçip kopyala:</Text>
            <Text selectable style={[ui.input, { marginBottom: 0 }]}>{shareFallback}</Text>
          </View>
        )}
        {isDaily && <Text style={[ui.muted, { marginTop: 10 }]}>Yeni bulmaca: {formatDuration(result.nextPuzzleInMs - (now - loadedAt))}</Text>}
      </Card>
      <Card>
        <Text style={ui.h3}>Bulduğun kelimeler</Text>
        <View style={ui.chips}>
          {words.length ? words.map((w) => (
            <View key={w.word} style={ui.chip}>
              <MeaningWord word={w.word} lemma={w.lemma} style={{ color: COLORS.text }} />
              <Text style={{ color: COLORS.ok, fontSize: 12, fontWeight: "800" }}>+{w.points}</Text>
            </View>
          )) : <Text style={ui.muted}>Kelime bulamadın — bir dahaki sefere!</Text>}
        </View>
      </Card>
      <Card>
        <Text style={ui.h3}>Kaçırdığın güzel kelimeler</Text>
        <Text style={[ui.muted, { marginBottom: 8 }]}>Bu harflerle yaygın kullanılan {result.possibleWords} kelime kurulabiliyordu.</Text>
        <View style={ui.chips}>
          {result.missed.map((w) => (
            <View key={w.word} style={[ui.chip, ui.chipMissed]}>
              <MeaningWord word={w.word} lemma={w.lemma} style={{ color: COLORS.text }} />
              <Text style={{ color: COLORS.muted, fontSize: 12, fontWeight: "800" }}>+{w.points}</Text>
            </View>
          ))}
        </View>
      </Card>
      <Card>
        <Text style={ui.h3}>{isDaily ? "Bugünün sıralaması" : "Bu meydan okumanın sıralaması"}</Text>
        {result.leaderboard.map((e) => (
          <View key={`${e.rank}-${e.name}`} style={[ui.wordRow, e.me && { borderWidth: 1, borderColor: COLORS.accent }]}>
            <Text style={{ color: COLORS.text, flex: 1 }}>
              <Text style={{ color: COLORS.muted }}>{e.rank}.  </Text>
              <Text style={{ fontWeight: "700" }}>{e.name}{e.me ? " (sen)" : ""}{e.isCreator ? " ⚔️" : ""}</Text>
            </Text>
            <Text style={{ color: COLORS.muted, width: 70, textAlign: "right" }}>{e.wordCount} kelime</Text>
            <Text style={{ color: COLORS.accent, fontWeight: "800", width: 50, textAlign: "right" }}>{e.score}</Text>
          </View>
        ))}
      </Card>
    </>
  );
}
