import fs from "node:fs";
import path from "node:path";
import { DEFAULT_RULES, scoreForLength } from "../../shared/rules.mjs";
import { validateSubmission, canFormFromPool } from "./core/dictionary.mjs";
import { generateSolvablePool } from "./core/pool.mjs";

// Daily puzzle: everyone gets the same letters for the day (Europe/Istanbul, UTC+3, no DST).
export const DAILY_RULES = {
  ...DEFAULT_RULES,
  roundSeconds: 90,
  minSolvableWords: 150,
  minLongWords: 35,
};
const TZ_OFFSET_MS = 3 * 60 * 60 * 1000;
const EPOCH_DATE = "2026-12-20"; // puzzle #1
const KEEP_DAYS = 30;
const LEADERBOARD_SIZE = 20;
const MAX_WORDS_PER_SUBMIT = 200;
const NAME_MAX = 24;

/** YYYY-MM-DD of the given instant in Turkey. */
export function dateKeyFor(now = Date.now()) {
  return new Date(now + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

export function puzzleNumber(dateKey) {
  return Math.round((Date.parse(`${dateKey}T00:00:00Z`) - Date.parse(`${EPOCH_DATE}T00:00:00Z`)) / 86_400_000) + 1;
}

/** Milliseconds until the next puzzle (midnight in Turkey). */
export function msUntilNextPuzzle(now = Date.now()) {
  const local = now + TZ_OFFSET_MS;
  const nextMidnight = Math.floor(local / 86_400_000 + 1) * 86_400_000;
  return nextMidnight - local;
}

function hashString(s) {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cleanName(name) {
  return String(name || "").trim().replace(/\s+/g, " ").slice(0, NAME_MAX);
}

/**
 * Daily puzzle service. State (the day's letters and everyone's results) is persisted to a
 * JSON file so a restart neither changes today's letters nor loses the leaderboard.
 */
export class DailyService {
  constructor({ dictionary, commonness = new Map(), lemmaOf = new Map(), storePath = null, salt = "", nameFilter = (n) => n, now = () => Date.now() }) {
    this.dictionary = dictionary;
    this.commonness = commonness;
    this.lemmaOf = lemmaOf;
    this.commonWords = new Set([...commonness.keys()].filter((w) => dictionary.has(w)));
    this.storePath = storePath;
    this.salt = salt;
    this.nameFilter = nameFilter;
    this.now = now;
    this.state = { puzzles: {}, results: {} };
    this.solutionCache = new Map();
    this._saveTimer = null;
    this._load();
  }

  _load() {
    if (!this.storePath || !fs.existsSync(this.storePath)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
      this.state = { puzzles: data.puzzles || {}, results: data.results || {} };
    } catch (err) {
      console.error("[daily] could not read store, starting empty:", err.message);
    }
  }

  _scheduleSave() {
    if (!this.storePath || this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.flush();
    }, 1000);
    this._saveTimer.unref?.();
  }

  flush() {
    if (!this.storePath) return;
    this._prune();
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state));
    fs.renameSync(tmp, this.storePath);
  }

  _prune() {
    const cutoff = dateKeyFor(this.now() - KEEP_DAYS * 86_400_000);
    for (const key of Object.keys(this.state.results)) if (key < cutoff) delete this.state.results[key];
    for (const key of Object.keys(this.state.puzzles)) if (key < cutoff) delete this.state.puzzles[key];
  }

  /** Today's (or the given day's) letters; generated once per day, then fixed. */
  puzzle(dateKey = dateKeyFor(this.now())) {
    let p = this.state.puzzles[dateKey];
    if (!p) {
      const rng = mulberry32(hashString(`${dateKey}:${this.salt}`));
      const pool = generateSolvablePool({
        vowelCount: DAILY_RULES.poolVowels,
        consonantCount: DAILY_RULES.poolConsonants,
        jokerCount: DAILY_RULES.jokerCount,
        dictionary: this.commonWords.size ? this.commonWords : this.dictionary,
        minWordLength: DAILY_RULES.minWordLength,
        minSolvable: DAILY_RULES.minSolvableWords,
        minLongWords: DAILY_RULES.minLongWords,
        longWordLength: DAILY_RULES.longWordLength,
        maxAttempts: 60,
        rng,
      });
      p = { letters: pool.letters, jokerCount: pool.jokerCount };
      this.state.puzzles[dateKey] = p;
      this._scheduleSave();
    }
    return {
      date: dateKey,
      number: puzzleNumber(dateKey),
      letters: p.letters,
      jokerCount: p.jokerCount,
      durationSeconds: DAILY_RULES.roundSeconds,
      nextPuzzleInMs: msUntilNextPuzzle(this.now()),
    };
  }

  /** Validate one word against today's puzzle (stateless; the client tracks its own list). */
  check(word, used = []) {
    const p = this.puzzle();
    const usedSet = new Set((Array.isArray(used) ? used : []).slice(0, MAX_WORDS_PER_SUBMIT).map(String));
    const r = validateSubmission({
      word: typeof word === "string" ? word.slice(0, 32) : "",
      dictionary: this.dictionary,
      poolLetters: p.letters,
      usedWords: usedSet,
      jokerCount: p.jokerCount,
      rules: DAILY_RULES,
    });
    return { ok: r.ok, reason: r.reason, word: r.normalized, points: r.points, lemma: r.ok ? this.lemmaOf.get(r.normalized) || r.normalized : null };
  }

  /** Score a list of words server-side (dedupe, validate); never trusts client points. */
  _score(words, p) {
    const accepted = [];
    const used = new Set();
    for (const raw of (Array.isArray(words) ? words : []).slice(0, MAX_WORDS_PER_SUBMIT)) {
      if (typeof raw !== "string") continue;
      const r = validateSubmission({
        word: raw.slice(0, 32),
        dictionary: this.dictionary,
        poolLetters: p.letters,
        usedWords: used,
        jokerCount: p.jokerCount,
        rules: DAILY_RULES,
      });
      if (!r.ok) continue;
      used.add(r.normalized);
      accepted.push({ word: r.normalized, points: r.points, lemma: this.lemmaOf.get(r.normalized) || r.normalized });
    }
    const score = accepted.reduce((s, w) => s + w.points, 0);
    return { accepted, score };
  }

  /** Best common words for the day (shown after playing, never before). */
  solutions(dateKey = dateKeyFor(this.now())) {
    if (this.solutionCache.has(dateKey)) return this.solutionCache.get(dateKey);
    const p = this.puzzle(dateKey);
    const source = this.commonWords.size ? this.commonWords : this.dictionary;
    const found = [];
    for (const w of source) {
      if (w.length >= DAILY_RULES.minWordLength && canFormFromPool(w, p.letters, p.jokerCount)) found.push(w);
    }
    const byValue = (a, b) => scoreForLength(b.length) - scoreForLength(a.length) || (this.commonness.get(b) || 0) - (this.commonness.get(a) || 0);
    found.sort(byValue);
    const result = {
      total: found.length,
      maxScore: found.reduce((s, w) => s + scoreForLength(w.length), 0),
      top: found.slice(0, 40),
    };
    this.solutionCache.set(dateKey, result);
    if (this.solutionCache.size > 5) this.solutionCache.delete(this.solutionCache.keys().next().value);
    return result;
  }

  /**
   * Record a finished daily game. Only the first submission per device per day counts,
   * like Wordle; later calls return the stored result.
   */
  submit({ deviceId, name, words }) {
    const id = String(deviceId || "").slice(0, 64);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return { ok: false, error: "BAD_DEVICE" };
    const dateKey = dateKeyFor(this.now());
    const p = this.puzzle(dateKey);
    const day = (this.state.results[dateKey] ||= {});
    let entry = day[id];
    let alreadyPlayed = true;
    if (!entry) {
      alreadyPlayed = false;
      const { accepted, score } = this._score(words, p);
      entry = {
        name: this.nameFilter(cleanName(name)) || "Anonim",
        score,
        words: accepted,
        at: this.now(),
      };
      day[id] = entry;
      this._scheduleSave();
    }
    return { ok: true, alreadyPlayed, ...this._resultView(dateKey, id) };
  }

  _ranked(dateKey) {
    const day = this.state.results[dateKey] || {};
    return Object.entries(day)
      .map(([id, e]) => ({ id, ...e }))
      .sort((a, b) => b.score - a.score || a.at - b.at);
  }

  _resultView(dateKey, deviceId) {
    const ranked = this._ranked(dateKey);
    const idx = ranked.findIndex((e) => e.id === deviceId);
    const me = ranked[idx];
    const solutions = this.solutions(dateKey);
    const mine = new Set(me ? me.words.map((w) => w.word) : []);
    return {
      date: dateKey,
      number: puzzleNumber(dateKey),
      letters: this.puzzle(dateKey).letters,
      score: me?.score ?? 0,
      words: me?.words ?? [],
      rank: idx >= 0 ? idx + 1 : null,
      players: ranked.length,
      // share of players you beat (0–100)
      percentile: idx >= 0 && ranked.length > 1 ? Math.round(((ranked.length - 1 - idx) / (ranked.length - 1)) * 100) : 100,
      possibleWords: solutions.total,
      missed: solutions.top.filter((w) => !mine.has(w)).slice(0, 12).map((w) => ({ word: w, lemma: this.lemmaOf.get(w) || w, points: scoreForLength(w.length) })),
      leaderboard: this.leaderboard(dateKey, deviceId).top,
      nextPuzzleInMs: msUntilNextPuzzle(this.now()),
    };
  }

  /** The device's stored result for today, or null if it has not played. */
  myResult(deviceId) {
    const dateKey = dateKeyFor(this.now());
    const id = String(deviceId || "");
    if (!this.state.results[dateKey]?.[id]) return null;
    return this._resultView(dateKey, id);
  }

  leaderboard(dateKey = dateKeyFor(this.now()), deviceId = null) {
    const ranked = this._ranked(dateKey);
    return {
      date: dateKey,
      players: ranked.length,
      top: ranked.slice(0, LEADERBOARD_SIZE).map((e, i) => ({
        rank: i + 1,
        name: e.name,
        score: e.score,
        wordCount: e.words.length,
        me: e.id === deviceId,
      })),
    };
  }
}
