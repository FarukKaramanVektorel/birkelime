// Round duration is chosen per room when the room is created (web/mobile offer it).
export const ROUND_SECONDS_LIMITS = { min: 20, max: 40, default: 30 };

export function clampRoundSeconds(value, fallback = ROUND_SECONDS_LIMITS.default) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(ROUND_SECONDS_LIMITS.max, Math.max(ROUND_SECONDS_LIMITS.min, Math.round(n)));
}

export const DEFAULT_RULES = {
  minPlayers: 2,
  maxPlayers: 4,
  rounds: 3,
  roundSeconds: ROUND_SECONDS_LIMITS.default,
  poolSize: 8, // = poolVowels + poolConsonants
  poolVowels: 2, // exactly 2 distinct vowels ...
  poolConsonants: 6, // ... and 6 distinct consonants per round
  jokerCount: 1, // the joker stands for any letter (vowel or consonant) once per word
  // A round pool must allow at least this many words (joker counted), so rounds stay playable.
  // (Counted on common words when frequency data is loaded.)
  minSolvableWords: 120,
  minLongWords: 25, // words with longWordLength+ letters
  longWordLength: 5,
  minWordLength: 3,
  maxWordLength: 12,
  // Scoring: points by word length
  scoring: {
    3: 3,
    4: 5,
    5: 8,
    6: 13,
    7: 21, // 7+ gets 21 in this rule set
  },
};

export function scoreForLength(len, rules = DEFAULT_RULES) {
  if (len < rules.minWordLength) return 0;
  const table = rules.scoring;
  if (table[len] != null) return table[len];
  // 7+ fallback: use the highest defined threshold
  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
  const maxKey = keys[keys.length - 1];
  if (len >= maxKey) return table[maxKey];
  // should not happen for configured range
  return 0;
}
