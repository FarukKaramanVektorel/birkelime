import path from "node:path";
import { loadDictionaryFromText, loadBlacklistFromText, applyBlacklist } from "./dictionary.mjs";

/**
 * Parse data/words_common.tsv (word \t count \t lemma|=) produced by scripts/build-common.mjs.
 * @returns {Map<string, {count: number, lemma: string}>}
 */
export function loadCommonFromText(text) {
  const map = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line) continue;
    const [word, count, lemma] = line.split("\t");
    if (!word) continue;
    map.set(word, { count: Number(count) || 0, lemma: lemma === "=" || !lemma ? word : lemma });
  }
  return map;
}

/**
 * Everything the game knows about words:
 * - dictionary: every accepted word (TDK lemmas + everyday inflected forms), blacklist removed
 * - commonness: word -> usage count (only words seen in real usage; absent = rare/obscure)
 * - lemmaOf: inflected form -> its dictionary lemma (for "anlamı" links)
 */
export function buildLexicon({ lemmasText, commonText = "", blacklistText = "" }) {
  const dictionary = loadDictionaryFromText(lemmasText);
  const blacklist = loadBlacklistFromText(blacklistText);
  const common = loadCommonFromText(commonText);

  const commonness = new Map();
  const lemmaOf = new Map();
  let forms = 0;
  for (const [word, { count, lemma }] of common) {
    if (blacklist.has(word) || blacklist.has(lemma)) continue;
    if (!dictionary.has(word)) {
      dictionary.add(word);
      forms++;
    }
    commonness.set(word, count);
    if (lemma !== word) lemmaOf.set(word, lemma);
  }
  const removed = applyBlacklist(dictionary, blacklist);
  for (const w of blacklist) commonness.delete(w);
  return { dictionary, commonness, lemmaOf, blacklist, stats: { words: dictionary.size, forms, common: commonness.size, blacklisted: removed } };
}

export function loadLexicon(fs, root) {
  const read = (rel) => {
    const p = path.join(root, rel);
    return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
  };
  const lemmasText = read("data/words_tr.txt");
  if (!lemmasText) throw new Error(`Word list not found: ${path.join(root, "data/words_tr.txt")}`);
  return buildLexicon({
    lemmasText,
    commonText: read("data/words_common.tsv"),
    blacklistText: read("data/blacklist.txt"),
  });
}
