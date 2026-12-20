import fs from "node:fs";
import path from "node:path";
import { randomInt } from "node:crypto";
import {
  DAILY_RULES, checkWord, cleanName, findSolutions, isDeviceId, makePuzzlePool, rankEntries, resultView, scoreWords,
} from "./daily.mjs";

// Challenges: someone starts a fresh puzzle, plays it, and sends the link; everyone who opens
// the link plays the same letters once and lands on that challenge's own leaderboard.
const ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const ID_LENGTH = 6;
const KEEP_MS = 14 * 86_400_000;
const MAX_CHALLENGES = 20_000;
const MAX_PLAYERS = 500;
const CREATE_LIMIT_PER_HOUR = 10;
const LEADERBOARD_SIZE = 30;

export const normalizeChallengeId = (id) => String(id || "").trim().toUpperCase();
export const isChallengeId = (id) => new RegExp(`^[${ID_ALPHABET}]{${ID_LENGTH}}$`).test(id);

export class ChallengeService {
  constructor({ dictionary, commonness = new Map(), lemmaOf = new Map(), storePath = null, nameFilter = (n) => n, now = () => Date.now(), rng = Math.random }) {
    const commonWords = new Set([...commonness.keys()].filter((w) => dictionary.has(w)));
    this.lex = { dictionary, commonness, lemmaOf, commonWords };
    this.storePath = storePath;
    this.nameFilter = nameFilter;
    this.now = now;
    this.rng = rng;
    this.challenges = {};
    this.solutionCache = new Map();
    this._saveTimer = null;
    this._load();
  }

  _load() {
    if (!this.storePath || !fs.existsSync(this.storePath)) return;
    try {
      this.challenges = JSON.parse(fs.readFileSync(this.storePath, "utf8")).challenges || {};
    } catch (err) {
      console.error("[challenge] could not read store, starting empty:", err.message);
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
    fs.writeFileSync(tmp, JSON.stringify({ challenges: this.challenges }));
    fs.renameSync(tmp, this.storePath);
  }

  _prune() {
    const cutoff = this.now() - KEEP_MS;
    const ids = Object.keys(this.challenges);
    for (const id of ids) if (this.challenges[id].createdAt < cutoff) delete this.challenges[id];
    // Hard cap: drop the oldest first.
    const left = Object.entries(this.challenges);
    if (left.length > MAX_CHALLENGES) {
      left.sort((a, b) => a[1].createdAt - b[1].createdAt);
      for (const [id] of left.slice(0, left.length - MAX_CHALLENGES)) delete this.challenges[id];
    }
  }

  _newId() {
    for (;;) {
      let id = "";
      for (let i = 0; i < ID_LENGTH; i++) id += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
      if (!this.challenges[id]) return id;
    }
  }

  /** Start a new challenge with fresh letters; the creator plays it like everyone else. */
  create({ deviceId, name }) {
    if (!isDeviceId(deviceId)) return { ok: false, error: "BAD_DEVICE" };
    const hourAgo = this.now() - 3_600_000;
    const recent = Object.values(this.challenges).filter((c) => c.creatorId === deviceId && c.createdAt > hourAgo).length;
    if (recent >= CREATE_LIMIT_PER_HOUR) return { ok: false, error: "RATE_LIMIT" };
    const id = this._newId();
    const pool = makePuzzlePool(this.lex, this.rng);
    this.challenges[id] = {
      ...pool,
      createdAt: this.now(),
      creatorId: deviceId,
      creatorName: this.nameFilter(cleanName(name)) || "Bir arkadaşın",
      results: {},
    };
    if (Object.keys(this.challenges).length > MAX_CHALLENGES) this._prune();
    this._scheduleSave();
    return { ok: true, puzzle: this._puzzleView(id) };
  }

  _puzzleView(id) {
    const c = this.challenges[id];
    const creatorResult = c.results[c.creatorId];
    return {
      id,
      letters: c.letters,
      jokerCount: c.jokerCount,
      durationSeconds: DAILY_RULES.roundSeconds,
      creatorName: c.creatorName,
      creatorScore: creatorResult ? creatorResult.score : null,
      players: Object.keys(c.results).length,
    };
  }

  _find(id) {
    const key = normalizeChallengeId(id);
    return isChallengeId(key) && this.challenges[key] ? key : null;
  }

  /** The challenge and, if this device already played it, its result. */
  get(id, deviceId) {
    const key = this._find(id);
    if (!key) return { ok: false, error: "CHALLENGE_NOT_FOUND" };
    const played = isDeviceId(deviceId) && this.challenges[key].results[deviceId];
    return { ok: true, puzzle: this._puzzleView(key), result: played ? this._resultView(key, deviceId) : null };
  }

  check(id, word, used) {
    const key = this._find(id);
    if (!key) return { ok: false, error: "CHALLENGE_NOT_FOUND" };
    return checkWord(this.lex, this.challenges[key], word, used);
  }

  /** First submission per device counts; later calls return the stored result. */
  submit(id, { deviceId, name, words }) {
    const key = this._find(id);
    if (!key) return { ok: false, error: "CHALLENGE_NOT_FOUND" };
    if (!isDeviceId(deviceId)) return { ok: false, error: "BAD_DEVICE" };
    const c = this.challenges[key];
    let alreadyPlayed = true;
    if (!c.results[deviceId]) {
      if (Object.keys(c.results).length >= MAX_PLAYERS) return { ok: false, error: "CHALLENGE_FULL" };
      alreadyPlayed = false;
      const { accepted, score } = scoreWords(this.lex, c, words);
      c.results[deviceId] = { name: this.nameFilter(cleanName(name)) || "Anonim", score, words: accepted, at: this.now() };
      this._scheduleSave();
    }
    return { ok: true, alreadyPlayed, ...this._resultView(key, deviceId) };
  }

  _solutions(id) {
    if (!this.solutionCache.has(id)) {
      this.solutionCache.set(id, findSolutions(this.lex, this.challenges[id]));
      if (this.solutionCache.size > 50) this.solutionCache.delete(this.solutionCache.keys().next().value);
    }
    return this.solutionCache.get(id);
  }

  _resultView(id, deviceId) {
    const c = this.challenges[id];
    return {
      id,
      letters: c.letters,
      creatorName: c.creatorName,
      isCreator: c.creatorId === deviceId,
      ...resultView(this.lex, { ranked: rankEntries(c.results), solutions: this._solutions(id), deviceId, leaderboardSize: LEADERBOARD_SIZE, creatorId: c.creatorId }),
    };
  }
}
