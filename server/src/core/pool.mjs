import { VOWELS, CONSONANTS, TURKISH_ALPHABET } from "./normalizeTr.mjs";

// Letter frequency weights (rough, Turkish-friendly). Vowels are boosted to keep pools playable.
const WEIGHTED_LETTERS = [
  // vowels (higher weight)
  ..."aaaaaeeeeıııiiiooouuüüö",
  // common consonants
  ..."rrrnnnlllkkkmmmtssyydd",
  // medium
  ..."bbbccççggğhhppşşvz",
  // rare
  ..."fj",
];

const LETTER_WEIGHTS = new Map();
for (const c of WEIGHTED_LETTERS) {
  LETTER_WEIGHTS.set(c, (LETTER_WEIGHTS.get(c) || 0) + 1);
}
const ALL_LETTERS = [...TURKISH_ALPHABET];

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function countVowels(letters) {
  return letters.filter((c) => VOWELS.has(c)).length;
}

function countConsonants(letters) {
  return letters.filter((c) => CONSONANTS.has(c)).length;
}

function defaultRng() {
  return Math.random;
}

/** Weighted pick from the letters not chosen yet (sampling without replacement). */
function pickUniqueWeighted(chosen, allowed, rng) {
  const candidates = ALL_LETTERS.filter((c) => !chosen.has(c) && allowed.has(c) && LETTER_WEIGHTS.has(c));
  if (candidates.length === 0) return null;
  let total = 0;
  for (const c of candidates) total += LETTER_WEIGHTS.get(c);
  let r = rng() * total;
  for (const c of candidates) {
    r -= LETTER_WEIGHTS.get(c);
    if (r <= 0) return c;
  }
  return candidates[candidates.length - 1];
}

function pickUnique(arr, chosen, rng) {
  const candidates = arr.filter((c) => !chosen.has(c));
  if (candidates.length === 0) return null;
  return candidates[Math.floor(rng() * candidates.length)];
}

/**
 * Generate a letter pool with UNIQUE letters (no duplicates).
 * Ensures a vowel/consonant balance so the pool is playable.
 */
export function generatePool({
  size = 8,
  jokerCount = 0,
  rng = defaultRng(),
  minVowels = 2,
  minConsonants = 3,
} = {}) {
  const target = Math.max(0, Math.min(size, ALL_LETTERS.length));
  const chosen = new Set();

  const vowelArr = [...VOWELS];
  const consonantArr = [...CONSONANTS];

  const wantVowels = Math.min(minVowels, target);
  const wantConsonants = Math.min(minConsonants, Math.max(0, target - wantVowels));

  // seed minimum distinct vowels/consonants
  while (countVowels([...chosen]) < wantVowels) {
    const c = pickUnique(vowelArr, chosen, rng);
    if (!c) break;
    chosen.add(c);
  }
  while (countConsonants([...chosen]) < wantConsonants) {
    const c = pickUnique(consonantArr, chosen, rng);
    if (!c) break;
    chosen.add(c);
  }

  // fill the rest without repeating any letter
  while (chosen.size < target) {
    const c = pickUniqueWeighted(chosen, new Set(ALL_LETTERS), rng);
    if (!c) break;
    chosen.add(c);
  }

  return {
    letters: shuffle([...chosen], rng),
    jokerCount,
  };
}

function canForm(word, poolLetters, jokerCount) {
  const need = new Map();
  for (const ch of word) need.set(ch, (need.get(ch) || 0) + 1);
  const have = new Map();
  for (const ch of poolLetters) have.set(ch, (have.get(ch) || 0) + 1);
  let jokers = jokerCount;
  for (const [ch, n] of need) {
    const miss = n - (have.get(ch) || 0);
    if (miss > 0) {
      jokers -= miss;
      if (jokers < 0) return false;
    }
  }
  return true;
}

/**
 * Generate a pool that can form at least `minSolvable` dictionary words of min length.
 * Tries several times; falls back to the last generated pool.
 */
export function generateSolvablePool({
  size = 8,
  jokerCount = 0,
  dictionary,
  minWordLength = 3,
  minSolvable = 5,
  maxAttempts = 200,
  rng = defaultRng(),
} = {}) {
  let last = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    last = generatePool({ size, jokerCount, rng });
    if (!dictionary) return last;
    let count = 0;
    for (const w of dictionary) {
      if (w.length < minWordLength) continue;
      if (canForm(w, last.letters, jokerCount)) {
        count++;
        if (count >= minSolvable) return last;
      }
    }
  }
  return last || generatePool({ size, jokerCount, rng });
}
