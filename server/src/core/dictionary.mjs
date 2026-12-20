import { normalizeTr } from "./normalizeTr.mjs";
import { DEFAULT_RULES, scoreForLength } from "../../../shared/rules.mjs";

/**
 * Load a cleaned word list (one word per line) into a Set for O(1) lookup.
 * Expects words to already be normalized (normalizeTr) as produced by build-wordlist.
 */
export function loadDictionaryFromText(text) {
  const set = new Set();
  for (const line of text.split(/\r?\n/)) {
    const w = line.trim();
    if (w) set.add(w);
  }
  return set;
}

export function loadDictionaryFromFile(fs, filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  return loadDictionaryFromText(text);
}

/** Parse a blacklist (one word per line, `#` comments) into a Set of normalized words. */
export function loadBlacklistFromText(text) {
  const set = new Set();
  for (const line of String(text || "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    set.add(normalizeTr(t));
  }
  return set;
}

/** Remove blacklisted words from the dictionary in place; returns how many were removed. */
export function applyBlacklist(dictionary, blacklist) {
  let removed = 0;
  for (const w of blacklist) if (dictionary.delete(w)) removed++;
  return removed;
}

/**
 * Check whether `word` can be formed from `poolLetters` (array of single chars, normalized).
 * Each pool letter may be used at most once. Optional `jokerCount` allows that many
 * missing letters to be substituted.
 */
export function canFormFromPool(word, poolLetters, jokerCount = 0) {
  const need = new Map();
  for (const ch of word) need.set(ch, (need.get(ch) || 0) + 1);
  const have = new Map();
  for (const ch of poolLetters) have.set(ch, (have.get(ch) || 0) + 1);

  let jokersLeft = jokerCount;
  for (const [ch, count] of need) {
    const missing = count - (have.get(ch) || 0);
    if (missing > 0) {
      jokersLeft -= missing;
      if (jokersLeft < 0) return false;
    }
  }
  return true;
}

export const REJECT_REASONS = {
  EMPTY: "EMPTY",
  TOO_SHORT: "TOO_SHORT",
  TOO_LONG: "TOO_LONG",
  INVALID_CHARS: "INVALID_CHARS",
  NOT_IN_DICTIONARY: "NOT_IN_DICTIONARY",
  BAD_LETTERS: "BAD_LETTERS",
  DUPLICATE: "DUPLICATE",
  ROUND_CLOSED: "ROUND_CLOSED",
};

/**
 * Validate and score a word submission.
 *
 * @param {object} args
 * @param {string} args.word            - raw user input
 * @param {Set<string>} args.dictionary  - normalized word set
 * @param {string[]} args.poolLetters    - normalized pool letters for the round
 * @param {Set<string>} args.usedWords   - normalized words already accepted this round for this player
 * @param {number} args.jokerCount
 * @param {object} args.rules
 * @param {boolean} args.roundClosed
 * @returns {{ok: boolean, reason: string|null, normalized: string, points: number}}
 */
export function validateSubmission({
  word,
  dictionary,
  poolLetters,
  usedWords,
  jokerCount = 0,
  rules = DEFAULT_RULES,
  roundClosed = false,
}) {
  const normalized = normalizeTr(word ?? "");

  if (roundClosed) {
    return { ok: false, reason: REJECT_REASONS.ROUND_CLOSED, normalized, points: 0 };
  }
  if (!normalized) {
    return { ok: false, reason: REJECT_REASONS.EMPTY, normalized, points: 0 };
  }
  if (normalized.length < rules.minWordLength) {
    return { ok: false, reason: REJECT_REASONS.TOO_SHORT, normalized, points: 0 };
  }
  if (normalized.length > rules.maxWordLength) {
    return { ok: false, reason: REJECT_REASONS.TOO_LONG, normalized, points: 0 };
  }
  if (!/^[abcçdefgğhıijklmnoöprsştuüvyz]+$/u.test(normalized)) {
    return { ok: false, reason: REJECT_REASONS.INVALID_CHARS, normalized, points: 0 };
  }
  if (!dictionary.has(normalized)) {
    return { ok: false, reason: REJECT_REASONS.NOT_IN_DICTIONARY, normalized, points: 0 };
  }
  if (!canFormFromPool(normalized, poolLetters, jokerCount)) {
    return { ok: false, reason: REJECT_REASONS.BAD_LETTERS, normalized, points: 0 };
  }
  if (usedWords.has(normalized)) {
    return { ok: false, reason: REJECT_REASONS.DUPLICATE, normalized, points: 0 };
  }

  const points = scoreForLength(normalized.length, rules);
  return { ok: true, reason: null, normalized, points };
}

