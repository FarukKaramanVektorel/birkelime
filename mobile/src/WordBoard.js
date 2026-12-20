// Letter tiles, the ★ joker picker and the word field. Used by both the daily puzzle and online rounds.
import React, { useState } from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Button, COLORS, lowerTr, ui, upperTr } from "./theme";

const VOWEL_LETTERS = [..."aeıioöuü"];
const CONSONANT_LETTERS = [..."bcçdfgğhjklmnprsştvyz"];

// Release clicked letter tiles when the text no longer contains those letters
// (e.g. the user deleted characters with Backspace). The most recently used tiles go first.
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

// Indexes of `word` the joker has to cover: every copy of a letter beyond the pool's count.
function jokerPositions(word, poolCounts) {
  const seen = {};
  const out = [];
  [...word].forEach((c, i) => {
    seen[c] = (seen[c] || 0) + 1;
    if (seen[c] > (poolCounts[c] || 0)) out.push(i);
  });
  return out;
}

/**
 * onSubmit(word) may return a promise of { ok, message }: a short line shown under the field.
 * Give the board a new `key` when the letters change so its state resets.
 */
export default function WordBoard({ letters, jokerCount = 0, onSubmit, disabled }) {
  const [word, setWord] = useState("");
  const [usedTiles, setUsedTiles] = useState([]);
  const [jokerOpen, setJokerOpen] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [sending, setSending] = useState(false);

  const poolCounts = {};
  for (const l of letters) poolCounts[l] = (poolCounts[l] || 0) + 1;

  const jokerPos = jokerPositions(word, poolCounts);
  const jokerLastIsJoker = jokerPos.length > 0 && jokerPos[jokerPos.length - 1] === [...word].length - 1;
  const jokerLetter = jokerPos.length ? [...word][jokerPos[0]] : "";
  const tooManyMissing = jokerPos.length > jokerCount;

  const pressLetter = (l, i) => {
    if (usedTiles.includes(i)) {
      // Pressing the most recently added letter again removes it from the word.
      const isLast = usedTiles[usedTiles.length - 1] === i;
      if (isLast && word.endsWith(l)) {
        setWord(word.slice(0, -1));
        setUsedTiles(usedTiles.slice(0, -1));
      }
      return;
    }
    const inWord = [...word].filter((c) => c === l).length;
    if (inWord >= (poolCounts[l] || 0)) return;
    setWord(word + l);
    setUsedTiles([...usedTiles, i]);
  };

  const pressJoker = () => {
    if (jokerLastIsJoker) {
      setWord([...word].slice(0, -1).join(""));
      return;
    }
    if (jokerPos.length >= jokerCount) {
      setFeedback({ ok: false, message: "Joker bu kelimede kullanıldı." });
      return;
    }
    setJokerOpen((o) => !o);
  };

  const submit = async () => {
    const w = word.trim();
    if (!w || disabled || sending) return;
    setWord("");
    setUsedTiles([]);
    setJokerOpen(false);
    setSending(true);
    try {
      const res = await onSubmit(w);
      if (res?.message) setFeedback(res);
      else setFeedback(null);
    } finally {
      setSending(false);
    }
  };

  return (
    <View>
      <View style={styles.letters}>
        {letters.map((l, i) => {
          const used = usedTiles.includes(i);
          const isLast = used && usedTiles[usedTiles.length - 1] === i && word.endsWith(l);
          const inWord = [...word].filter((c) => c === l).length;
          const quotaFull = !used && inWord >= (poolCounts[l] || 0);
          return (
            <TouchableOpacity
              key={`${l}-${i}`}
              style={[styles.letter, ((used && !isLast) || quotaFull) && { opacity: 0.35 }, isLast && { borderColor: COLORS.accent, backgroundColor: "#243b55" }]}
              disabled={(used && !isLast) || quotaFull || disabled}
              onPress={() => pressLetter(l, i)}
            >
              <Text style={styles.letterText}>{upperTr(l)}</Text>
            </TouchableOpacity>
          );
        })}
        {jokerCount > 0 && (
          <TouchableOpacity
            onPress={pressJoker}
            disabled={disabled}
            style={[
              styles.letter,
              { borderColor: COLORS.purple },
              jokerPos.length >= jokerCount && !jokerLastIsJoker && { opacity: 0.35 },
              jokerLastIsJoker && { backgroundColor: "#2e2550" },
            ]}
          >
            <Text style={[styles.letterText, { color: COLORS.purple }]}>★</Text>
            {!!jokerLetter && <Text style={styles.jokerSub}>{upperTr(jokerLetter)}</Text>}
          </TouchableOpacity>
        )}
      </View>
      {jokerOpen && (
        <View style={styles.jokerPicker}>
          <Text style={ui.muted}>Joker hangi harf olsun?</Text>
          {[["Sesli", VOWEL_LETTERS], ["Sessiz", CONSONANT_LETTERS]].map(([label, set]) => (
            <View key={label} style={styles.jpRow}>
              <Text style={styles.jpLabel}>{label}</Text>
              {set.map((l) => {
                // Letters still free in the pool come from their own tile, not the joker.
                const free = [...word].filter((c) => c === l).length < (poolCounts[l] || 0);
                return (
                  <TouchableOpacity key={l} disabled={free} onPress={() => { setWord(word + l); setJokerOpen(false); }} style={[styles.jp, free && { opacity: 0.3 }]}>
                    <Text style={styles.jpText}>{upperTr(l)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </View>
      )}
      <Text style={[ui.muted, { marginBottom: 8 }]}>
        Harflere dokun; son eklediğin harfe tekrar dokunursan silinir.
        {jokerCount > 0 ? " ★ joker, kelime başına bir kez istediğin harfin yerine geçer." : ""}
      </Text>
      {tooManyMissing && (
        <Text style={{ color: COLORS.bad, marginBottom: 6 }}>
          {jokerCount ? "Havuzda olmayan birden fazla harf var; joker yalnızca birini karşılar." : "Havuzda olmayan harf var."}
        </Text>
      )}
      <TextInput
        style={[ui.input, tooManyMissing && { borderColor: "#ef4444" }]}
        value={upperTr(word)}
        onChangeText={(text) => {
          const lower = lowerTr(text);
          setWord(lower);
          setUsedTiles((prev) => syncUsedTiles(lower, prev, letters));
        }}
        editable={!disabled}
        placeholder="Kelimeni yaz"
        placeholderTextColor={COLORS.muted}
        maxLength={12}
        onSubmitEditing={submit}
        blurOnSubmit={false}
        returnKeyType="send"
        autoCapitalize="none"
        autoCorrect={false}
      />
      {feedback?.message ? (
        <Text style={{ color: feedback.ok ? COLORS.ok : COLORS.bad, marginBottom: 8, fontWeight: "600" }}>{feedback.message}</Text>
      ) : null}
      <Button title="Gönder" onPress={submit} disabled={disabled || sending || !word} />
    </View>
  );
}

const styles = StyleSheet.create({
  letters: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  letter: { width: 48, height: 48, borderRadius: 9, backgroundColor: COLORS.line, borderWidth: 1, borderColor: "#4a6285", alignItems: "center", justifyContent: "center" },
  letterText: { color: COLORS.text, fontSize: 22, fontWeight: "800" },
  jokerSub: { position: "absolute", right: 4, bottom: 1, fontSize: 11, fontWeight: "800", color: COLORS.purple },
  jokerPicker: { borderWidth: 1, borderColor: COLORS.purple, backgroundColor: "rgba(167,139,250,0.08)", borderRadius: 10, padding: 10, marginBottom: 12 },
  jpRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 8 },
  jpLabel: { width: 52, color: COLORS.muted, fontSize: 12 },
  jp: { minWidth: 34, height: 34, borderRadius: 8, backgroundColor: COLORS.line, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  jpText: { color: COLORS.text, fontWeight: "800", fontSize: 15 },
});
