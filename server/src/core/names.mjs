import { normalizeTr } from "./normalizeTr.mjs";

// Look-alike characters people use to dodge filters.
const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i", q: "k", w: "v", x: "ks" };

function squash(s) {
  return [...normalizeTr(s)]
    .map((c) => LEET[c] ?? c)
    .join("")
    .replace(/[^abcçdefgğhıijklmnoöprsştuüvyz ]/gu, "")
    .replace(/(.)\1+/gu, "$1"); // "orrrospu" -> "orospu"
}

/**
 * Returns a filter that replaces offensive player names with a neutral fallback.
 * Long blacklisted words match anywhere in the name; short ones (<= 3 letters, e.g. "sik")
 * only as a whole word, so innocent names like "Işık" or "Kasım" stay.
 */
export function makeNameFilter(blacklist, fallback = "Oyuncu") {
  const long = [...blacklist].filter((w) => w.length > 3).map(squash);
  const short = new Set([...blacklist].filter((w) => w.length <= 3).map(squash));
  return (name) => {
    const n = String(name || "");
    if (!n) return n;
    const s = squash(n);
    const glued = s.replace(/ /g, "");
    if (long.some((w) => glued.includes(w))) return fallback;
    if (s.split(" ").some((t) => short.has(t))) return fallback;
    return n;
  };
}
