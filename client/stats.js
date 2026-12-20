// Player progress kept on this device: daily streak, records, multiplayer results.
// Storage keys keep the project's old name on purpose: renaming them would wipe players' streaks.
const KEY = "birkelime.stats.v1";
const DEVICE_KEY = "birkelime.device";
const NAME_KEY = "birkelime.name";

function empty() {
  return {
    daily: { played: 0, streak: 0, maxStreak: 0, lastDate: null, best: 0, totalScore: 0, history: {} },
    multi: { games: 0, wins: 0, podiums: 0, bestWord: "", bestWordPoints: 0, totalWords: 0, counted: [] },
  };
}

export function loadStats() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!s) return empty();
    const base = empty();
    return { daily: { ...base.daily, ...s.daily }, multi: { ...base.multi, ...s.multi } };
  } catch {
    return empty();
  }
}

function save(stats) {
  try { localStorage.setItem(KEY, JSON.stringify(stats)); } catch { /* private mode */ }
}

function previousDay(dateKey) {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** The streak still counts if the last daily was today or yesterday. */
export function currentStreak(stats, todayKey) {
  const d = stats.daily;
  if (!d.lastDate) return 0;
  return d.lastDate === todayKey || d.lastDate === previousDay(todayKey) ? d.streak : 0;
}

/** Record a finished daily puzzle once per day; returns the updated stats. */
export function recordDaily(dateKey, score) {
  const stats = loadStats();
  const d = stats.daily;
  if (d.history[dateKey] != null) return stats;
  d.history[dateKey] = score;
  d.played += 1;
  d.totalScore += score;
  d.best = Math.max(d.best, score);
  d.streak = d.lastDate === previousDay(dateKey) ? d.streak + 1 : 1;
  d.maxStreak = Math.max(d.maxStreak, d.streak);
  d.lastDate = dateKey;
  // keep the last 60 days of history
  const keys = Object.keys(d.history).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 60))) delete d.history[k];
  save(stats);
  return stats;
}

/** Record a finished multiplayer game once (gameKey = room code + end time). */
export function recordMultiGame({ gameKey, place, words }) {
  const stats = loadStats();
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
  save(stats);
  return stats;
}

/** Anonymous id for the daily leaderboard (one result per device per day). */
export function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    id = (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, "");
    try { localStorage.setItem(DEVICE_KEY, id); } catch { /* ignore */ }
  }
  return id;
}

export function savedName() {
  try { return localStorage.getItem(NAME_KEY) || ""; } catch { return ""; }
}

export function saveName(name) {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* ignore */ }
}
