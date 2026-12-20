// Shared look and small building blocks for every screen.
import React from "react";
import { Linking, StyleSheet, Text, TouchableOpacity, View } from "react-native";

export const COLORS = {
  bg: "#0f172a",
  panel: "#1e293b",
  line: "#334155",
  field: "#0b1220",
  text: "#e2e8f0",
  muted: "#94a3b8",
  accent: "#38bdf8",
  purple: "#a78bfa",
  ok: "#86efac",
  bad: "#fca5a5",
  gold: "#fbbf24",
  fire: "#fb923c",
};

// The server keeps everything lowercase; the UI shows letters/words uppercase.
export const upperTr = (s) => String(s ?? "").toLocaleUpperCase("tr");
export const lowerTr = (s) => String(s ?? "").toLocaleLowerCase("tr");

export function Badge({ children, tone }) {
  const bg = tone === "ready" ? "rgba(34,197,94,.18)" : tone === "owner" ? "rgba(251,191,36,.18)" : tone === "bot" ? "rgba(167,139,250,.18)" : "rgba(148,163,184,.18)";
  const color = tone === "ready" ? COLORS.ok : tone === "owner" ? COLORS.gold : tone === "bot" ? COLORS.purple : COLORS.muted;
  return (
    <View style={[ui.badge, { backgroundColor: bg }]}>
      <Text style={{ color, fontSize: 10, fontWeight: "700" }}>{children}</Text>
    </View>
  );
}

export function Button({ title, onPress, tone = "primary", disabled, small, big, style }) {
  const bg = tone === "primary" ? COLORS.accent : tone === "purple" ? COLORS.purple : tone === "danger" ? "#ef4444" : COLORS.line;
  const fg = tone === "ghost" ? COLORS.text : "#08121f";
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled}
      style={[
        ui.button,
        { backgroundColor: bg, opacity: disabled ? 0.45 : 1, paddingVertical: small ? 8 : big ? 16 : 13 },
        tone === "ghost" && { borderWidth: 1, borderColor: COLORS.line },
        style,
      ]}
    >
      <Text style={{ color: fg, fontWeight: big ? "900" : "700", fontSize: small ? 13 : big ? 17 : 15 }}>{title}</Text>
    </TouchableOpacity>
  );
}

export function Card({ children, style }) {
  return <View style={[ui.card, style]}>{children}</View>;
}

/** A word that opens a meaning search when tapped (lemma: the dictionary form). */
export function MeaningWord({ word, lemma, style }) {
  const open = () => Linking.openURL(`https://www.google.com/search?q=${encodeURIComponent(`${lemma || word} anlamı TDK`)}`).catch(() => {});
  return (
    <Text onPress={open} style={[{ textDecorationLine: "underline", textDecorationStyle: "dotted" }, style]}>
      {upperTr(word)}
    </Text>
  );
}

/** "5 sa 12 dk" style countdown text. */
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  if (hh) return `${hh} sa ${String(mm).padStart(2, "0")} dk`;
  return `${mm}:${String(ss).padStart(2, "0")}`;
}

export const ui = StyleSheet.create({
  card: { backgroundColor: COLORS.panel, borderWidth: 1, borderColor: COLORS.line, borderRadius: 14, padding: 16, marginBottom: 12 },
  h1: { color: COLORS.text, fontSize: 26, fontWeight: "900", marginBottom: 6 },
  h2: { color: COLORS.text, fontSize: 19, fontWeight: "800", marginBottom: 6 },
  h3: { color: COLORS.text, fontSize: 15, fontWeight: "700", marginBottom: 8 },
  muted: { color: COLORS.muted, fontSize: 13 },
  label: { color: COLORS.muted, fontSize: 12, marginBottom: 5 },
  eyebrow: { color: COLORS.purple, fontSize: 11, fontWeight: "900", letterSpacing: 1.5 },
  input: { backgroundColor: COLORS.field, color: COLORS.text, borderWidth: 1, borderColor: COLORS.line, borderRadius: 9, padding: 12, fontSize: 16, marginBottom: 10 },
  button: { borderRadius: 9, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  badge: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, marginRight: 4 },
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" },
  wordRow: { flexDirection: "row", justifyContent: "space-between", backgroundColor: COLORS.field, padding: 8, borderRadius: 8, marginBottom: 5 },
  timer: { color: COLORS.accent, fontSize: 40, fontWeight: "800" },
  code: { color: COLORS.gold, fontSize: 30, fontWeight: "800", letterSpacing: 5, marginVertical: 10 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: "rgba(34,197,94,.4)", backgroundColor: "rgba(34,197,94,.12)", flexDirection: "row", alignItems: "center", gap: 4 },
  chipMissed: { borderColor: COLORS.line, backgroundColor: "rgba(148,163,184,.08)" },
  statRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  stat: { flex: 1, backgroundColor: "rgba(148,163,184,.08)", borderRadius: 12, paddingVertical: 10, alignItems: "center" },
  statNum: { color: COLORS.text, fontSize: 20, fontWeight: "900" },
  statLabel: { color: COLORS.muted, fontSize: 11 },
});

export function StatRow({ items }) {
  return (
    <View style={ui.statRow}>
      {items.map(([value, label]) => (
        <View key={label} style={ui.stat}>
          <Text style={ui.statNum}>{value}</Text>
          <Text style={ui.statLabel}>{label}</Text>
        </View>
      ))}
    </View>
  );
}
