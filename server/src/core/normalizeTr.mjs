export const TURKISH_ALPHABET = "abcçdefgğhıijklmnoöprsştuüvyz";
export const VOWELS = new Set(["a", "e", "ı", "i", "o", "ö", "u", "ü"]);
export const CONSONANTS = new Set([...TURKISH_ALPHABET].filter((c) => !VOWELS.has(c)));

// Locale-correct Turkish lowercasing. Never use String.prototype.toLowerCase() for Turkish.
export function normalizeTr(input) {
  if (typeof input !== "string") return "";
  // toLocaleLowerCase('tr') correctly maps I->ı and İ->i.
  let s = input.toLocaleLowerCase("tr");
  // Normalize common circumflex variants seen in Turkish dictionaries.
  s = s
    .replace(/â/g, "a")
    .replace(/î/g, "i")
    .replace(/û/g, "u")
    .replace(/ô/g, "o");
  // Normalize narrow no-break space etc.
  s = s.replace(/\u00A0/g, " ").trim();
  return s;
}

const VALID_RE = /^[abcçdefgğhıijklmnoöprsştuüvyz]+$/u;

export function isValidWordForm(word, { min = 3, max = 12 } = {}) {
  if (typeof word !== "string") return false;
  if (word.length < min || word.length > max) return false;
  return VALID_RE.test(word);
}

export function lettersOf(word) {
  return [...word];
}
