// Daily puzzle: same letters for everyone today, one try, shareable result. Mirrors client/daily.js.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Share, Text, TextInput, View } from "react-native";
import { api } from "./api";
import { errorText, reasonText, SERVER_URL } from "./protocol";
import {
  clearProgress, currentStreak, deviceId, loadProgress, loadStats, recordDaily, saveName, saveProgress, savedName,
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

const LENGTH_SQUARES = { 3: "⬜", 4: "🟨", 5: "🟩", 6: "🟦" };
const squareFor = (len) => LENGTH_SQUARES[len] || "🟪";

export function shareText(result) {
  const squares = [...result.words]
    .sort((a, b) => a.word.length - b.word.length)
    .slice(0, 24)
    .map((w) => squareFor(w.word.length))
    .join("");
  const longest = result.words.reduce((m, w) => Math.max(m, w.word.length), 0);
  return [
    `Bir Kelime · Günün Bulmacası #${result.number}`,
    `🏆 ${result.score} puan · ${result.words.length} kelime${result.rank ? ` · ${result.rank}./${result.players}` : ""}`,
    squares || "—",
    longest ? `En uzun kelimem: ${longest} harf` : "",
    SERVER_URL.startsWith("https://") ? SERVER_URL : "",
  ].filter(Boolean).join("\n");
}

// ------------------------------------------------------------------ home card

/** Home screen card: today's puzzle, streak and the play / result button. `refreshKey` reloads it. */
export function DailyCard({ onOpen, refreshKey }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let alive = true;
    (async () => {
      const id = await deviceId();
      const res = await api(`/api/daily?device=${encodeURIComponent(id)}`);
      if (!alive) return;
      if (!res.ok) return setState({ error: true });
      const stats = await loadStats();
      const progress = await loadProgress(res.puzzle.date);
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

// ------------------------------------------------------------------ screen

/** Full daily flow: intro → play → result. `onHome` returns to the home screen. */
export function DailyScreen({ onHome }) {
  const [phase, setPhase] = useState("loading"); // loading | error | intro | play | sending | sendError | result
  const [puzzle, setPuzzle] = useState(null);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");

  const showResult = useCallback(async (res) => {
    setStats(await loadStats());
    setResult(res);
    setPhase("result");
  }, []);

  const finish = useCallback(async (pz, pr) => {
    setPhase("sending");
    const res = await api("/api/daily/submit", {
      deviceId: await deviceId(),
      name: pr.name || (await savedName()),
      words: pr.words.map((w) => w.word),
    });
    if (!res.ok) {
      setError(errorText(res.error, "Sonuç gönderilemedi"));
      setPhase("sendError");
      return;
    }
    await clearProgress();
    await recordDaily(res.date, res.score);
    showResult(res);
  }, [showResult]);

  useEffect(() => {
    (async () => {
      const id = await deviceId();
      const res = await api(`/api/daily?device=${encodeURIComponent(id)}`);
      if (!res.ok) {
        setError(errorText(res.error, "Bulmaca yüklenemedi"));
        return setPhase("error");
      }
      setPuzzle(res.puzzle);
      if (res.result) return showResult(res.result);
      setName(await savedName());
      const saved = await loadProgress(res.puzzle.date);
      if (saved) {
        setProgress(saved);
        if (Date.now() >= saved.startedAt + res.puzzle.durationSeconds * 1000) return finish(res.puzzle, saved);
        return setPhase("play");
      }
      setPhase("intro");
    })();
  }, [finish, showResult]);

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
        <Text style={ui.h2}>{phase === "error" ? "Bulmaca yüklenemedi" : "Sonuç gönderilemedi"}</Text>
        <Text style={[ui.muted, { marginBottom: 12 }]}>{error}</Text>
        <View style={ui.row}>
          {phase === "sendError" && <Button title="Tekrar dene" onPress={() => finish(puzzle, progress)} />}
          <Button title="Ana sayfa" tone="ghost" onPress={onHome} />
        </View>
      </Card>
    );
  }
  if (phase === "intro") {
    const start = async () => {
      const n = name.trim();
      if (n) await saveName(n);
      const p = { date: puzzle.date, startedAt: Date.now(), words: [], name: n };
      await saveProgress(p);
      setProgress(p);
      setPhase("play");
    };
    return (
      <Card>
        <Text style={ui.eyebrow}>GÜNÜN BULMACASI #{puzzle.number}</Text>
        <Text style={ui.h1}>Hazır mısın?</Text>
        {[
          "Bugün herkes aynı 8 harfi görür: 2 sesli + 6 sessiz ve bir ★ joker.",
          `${puzzle.durationSeconds} saniyen var. Uzun kelime çok puan: 3→3, 4→5, 5→8, 6→13, 7+→21.`,
          "Ekli haller de geçerli: kalemi, geldi, istiyorum.",
          "Tek hakkın var. Sonunda sıralamanı ve kaçırdığın kelimeleri görürsün.",
        ].map((t) => (
          <Text key={t} style={{ color: COLORS.text, marginBottom: 6, lineHeight: 20 }}>•  {t}</Text>
        ))}
        <Text style={[ui.label, { marginTop: 8 }]}>Sıralamada görünecek adın</Text>
        <TextInput style={ui.input} value={name} onChangeText={setName} maxLength={24} placeholder="Adın (isteğe bağlı)" placeholderTextColor={COLORS.muted} />
        <View style={ui.row}>
          <Button big title="Başla" onPress={start} style={{ paddingHorizontal: 28 }} />
          <Button title="Geri" tone="ghost" onPress={onHome} />
        </View>
      </Card>
    );
  }
  if (phase === "play") return <DailyPlay puzzle={puzzle} progress={progress} onEnd={(p) => finish(puzzle, p)} />;
  return <DailyResult result={result} stats={stats} onHome={onHome} />;
}

function DailyPlay({ puzzle, progress, onEnd }) {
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
    const res = await api("/api/daily/check", { word, used: wordsRef.current.map((w) => w.word) });
    if (endedRef.current) return null;
    if (res.ok) {
      if (!wordsRef.current.some((w) => w.word === res.word)) {
        const next = [...wordsRef.current, { word: res.word, points: res.points, lemma: res.lemma, at: Date.now() }];
        wordsRef.current = next;
        setWords(next);
        saveProgress({ ...progress, words: next });
      }
      return { ok: true, message: `+${res.points} ${upperTr(res.word)}` };
    }
    const message = res.reason ? reasonText(res.reason) : errorText(res.error);
    setAttempts((a) => [...a, { word: res.word || word, reason: message, at: Date.now() }]);
    return { ok: false, message };
  };

  const score = words.reduce((s, w) => s + w.points, 0);
  const list = [...attempts.map((a) => ({ ...a, accepted: false })), ...words.map((w) => ({ ...w, accepted: true }))].sort((a, b) => (b.at || 0) - (a.at || 0));

  return (
    <>
      <Card>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View>
            <Text style={ui.eyebrow}>GÜNÜN BULMACASI #{puzzle.number}</Text>
            <Text style={ui.muted}>
              Puan: <Text style={{ color: COLORS.accent, fontWeight: "900", fontSize: 18 }}>{score}</Text> · {words.length} kelime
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
        {confirmFinish && <Text style={[ui.muted, { marginBottom: 8 }]}>Bitirirsen bugün tekrar oynayamazsın.</Text>}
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

function DailyResult({ result, stats, onHome }) {
  const [loadedAt] = useState(Date.now());
  const [shareFallback, setShareFallback] = useState("");
  const now = useNow(1000);
  const streak = currentStreak(stats, result.date);
  const words = [...result.words].sort((a, b) => b.points - a.points || b.word.length - a.word.length);

  const share = async () => {
    const text = shareText(result);
    try {
      await Share.share({ message: text });
    } catch {
      setShareFallback(text); // e.g. web without navigator.share: let the player copy it by hand
    }
  };

  return (
    <>
      <Card style={{ alignItems: "center" }}>
        <Text style={ui.eyebrow}>GÜNÜN BULMACASI #{result.number}</Text>
        <Text style={{ color: COLORS.accent, fontSize: 60, fontWeight: "900", lineHeight: 70 }}>
          {result.score}<Text style={{ color: COLORS.muted, fontSize: 18, fontWeight: "600" }}> puan</Text>
        </Text>
        <Text style={{ color: COLORS.text, fontSize: 15, textAlign: "center" }}>
          {result.words.length} kelime · {result.players} oyuncu içinde <Text style={{ fontWeight: "900" }}>{result.rank}.</Text>
          {result.players > 1 ? ` · oyuncuların %${result.percentile}'inden iyi` : ""}
        </Text>
        <View style={{ alignSelf: "stretch" }}>
          <StatRow items={[[`🔥 ${streak}`, "seri"], [stats.daily.played, "oynanan"], [stats.daily.best, "en iyi"], [stats.daily.maxStreak, "en uzun seri"]]} />
        </View>
        <View style={[ui.row, { marginTop: 14, justifyContent: "center" }]}>
          <Button big title="Sonucu paylaş" onPress={share} style={{ paddingHorizontal: 22 }} />
          <Button title="Ana sayfa" tone="ghost" onPress={onHome} />
        </View>
        {!!shareFallback && (
          <View style={{ alignSelf: "stretch", marginTop: 10 }}>
            <Text style={ui.label}>Paylaşım açılamadı; metni seçip kopyala:</Text>
            <Text selectable style={[ui.input, { marginBottom: 0 }]}>{shareFallback}</Text>
          </View>
        )}
        <Text style={[ui.muted, { marginTop: 10 }]}>Yeni bulmaca: {formatDuration(result.nextPuzzleInMs - (now - loadedAt))}</Text>
      </Card>
      <Card>
        <Text style={ui.h3}>Bulduğun kelimeler</Text>
        <View style={ui.chips}>
          {words.length ? words.map((w) => (
            <View key={w.word} style={ui.chip}>
              <MeaningWord word={w.word} lemma={w.lemma} style={{ color: COLORS.text }} />
              <Text style={{ color: COLORS.ok, fontSize: 12, fontWeight: "800" }}>+{w.points}</Text>
            </View>
          )) : <Text style={ui.muted}>Kelime bulamadın — yarın tekrar dene!</Text>}
        </View>
      </Card>
      <Card>
        <Text style={ui.h3}>Kaçırdığın güzel kelimeler</Text>
        <Text style={[ui.muted, { marginBottom: 8 }]}>Bugünkü harflerle yaygın kullanılan {result.possibleWords} kelime kurulabiliyordu.</Text>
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
        <Text style={ui.h3}>Bugünün sıralaması</Text>
        {result.leaderboard.map((e) => (
          <View key={`${e.rank}-${e.name}`} style={[ui.wordRow, e.me && { borderWidth: 1, borderColor: COLORS.accent }]}>
            <Text style={{ color: COLORS.text, flex: 1 }}>
              <Text style={{ color: COLORS.muted }}>{e.rank}.  </Text>
              <Text style={{ fontWeight: "700" }}>{e.name}{e.me ? " (sen)" : ""}</Text>
            </Text>
            <Text style={{ color: COLORS.muted, width: 70, textAlign: "right" }}>{e.wordCount} kelime</Text>
            <Text style={{ color: COLORS.accent, fontWeight: "800", width: 50, textAlign: "right" }}>{e.score}</Text>
          </View>
        ))}
      </Card>
    </>
  );
}
