// Player progress kept on this device, same shape as the web client's stats.js:
// daily streak and records, multiplayer results, an anonymous device id and the last used name.
import AsyncStorage from "@react-native-async-storage/async-storage";

// Same keys as the web client; they keep the project's old name so players' streaks survive the rename.
const KEY = "birkelime.stats.v1";
const DEVICE_KEY = "birkelime.device";
const NAME_KEY = "birkelime.name";
const PROGRESS_KEY = "birkelime.daily.progress";

function empty() {
  return {
    daily: { played: 0, streak: 0, maxStreak: 0, lastDate: null, best: 0, totalScore: 0, history: {} },
    multi: { games: 0, wins: 0, podiums: 0, bestWord: "", bestWordPoints: 0, totalWords: 0, counted: [] },
  };
}

async function getJson(key) {
  try {
    return JSON.parse((await AsyncStorage.getItem(key)) || "null");
  } catch {
    return null;
  }
}

async function setJson(key, value) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable: progress is a nice-to-have */
  }
}

export async function loadStats() {
  const s = await getJson(KEY);
  const base = empty();
  if (!s) return base;
  return { daily: { ...base.daily, ...s.daily }, multi: { ...base.multi, ...s.multi } };
}

function previousDay(dateKey) {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** The streak still counts if the last daily was today or yesterday. */
export function currentStreak(stats, todayKey) {
  const d = stats.daily;
  if (!d.lastDate || !todayKey) return 0;
  return d.lastDate === todayKey || d.lastDate === previousDay(todayKey) ? d.streak : 0;
}

/** Record a finished daily puzzle once per day; returns the updated stats. */
export async function recordDaily(dateKey, score) {
  const stats = await loadStats();
  const d = stats.daily;
  if (d.history[dateKey] != null) return stats;
  d.history[dateKey] = score;
  d.played += 1;
  d.totalScore += score;
  d.best = Math.max(d.best, score);
  d.streak = d.lastDate === previousDay(dateKey) ? d.streak + 1 : 1;
  d.maxStreak = Math.max(d.maxStreak, d.streak);
  d.lastDate = dateKey;
  const keys = Object.keys(d.history).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 60))) delete d.history[k];
  await setJson(KEY, stats);
  return stats;
}

/** Record a finished multiplayer game once (gameKey = room code + end time). */
export async function recordMultiGame({ gameKey, place, words }) {
  const stats = await loadStats();
  const m = stats.multi;
  if (m.counted.includes(gameKey)) return stats;
  m.counted = [...m.counted.slice(-19), gameKey];
  m.games += 1;
  if (place === 1) m.wins += 1;
  if (place <= 3) m.podiums += 1;
  m.totalWords += words.length;
  for (const w of words) {
    if (w.points > m.bestWordPoints || (w.points === m.bestWordPoints && w.word.length > m.bestWord.length)) {
      m.bestWord = w.word;
      m.bestWordPoints = w.points;
    }
  }
  await setJson(KEY, stats);
  return stats;
}

/** Anonymous id for the daily leaderboard (one result per device per day). */
export async function deviceId() {
  let id = null;
  try { id = await AsyncStorage.getItem(DEVICE_KEY); } catch { /* ignore */ }
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    const rand = () => Math.random().toString(36).slice(2, 10);
    id = `m${Date.now().toString(36)}${rand()}${rand()}`.replace(/[^A-Za-z0-9_-]/g, "");
    try { await AsyncStorage.setItem(DEVICE_KEY, id); } catch { /* ignore */ }
  }
  return id;
}

export async function savedName() {
  try { return (await AsyncStorage.getItem(NAME_KEY)) || ""; } catch { return ""; }
}

export async function saveName(name) {
  try { await AsyncStorage.setItem(NAME_KEY, name); } catch { /* ignore */ }
}

/** Solo puzzle in progress (daily or challenge): survives the app being closed mid-puzzle. */
export const DAILY_PROGRESS = PROGRESS_KEY;
export const CHALLENGE_PROGRESS = "birkelime.challenge.progress";

export async function loadProgress(key, id) {
  const p = await getJson(key);
  // older daily progress stored the day as `date`
  return p && (p.id ?? p.date) === id ? p : null;
}
export const saveProgress = (key, p) => setJson(key, p);
export async function clearProgress(key) {
  try { await AsyncStorage.removeItem(key); } catch { /* ignore */ }
}
/** A challenge left half-played, so the home screen can offer to resume it. */
export async function pendingChallengeId() {
  return (await getJson(CHALLENGE_PROGRESS))?.id || null;
}
