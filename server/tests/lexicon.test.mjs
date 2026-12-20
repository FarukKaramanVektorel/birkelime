import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildLexicon, loadLexicon } from "../src/core/lexicon.mjs";
import { generateSolvablePool } from "../src/core/pool.mjs";
import { canFormFromPool } from "../src/core/dictionary.mjs";
import { DEFAULT_RULES } from "../../shared/rules.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const lex = loadLexicon(fs, ROOT);

test("buildLexicon merges everyday forms and applies the blacklist to their lemma", () => {
  const l = buildLexicon({
    lemmasText: "kalem\nkahpe\n",
    commonText: "kalemi\t50\tkalem\nkalem\t90\t=\nkahpeler\t10\tkahpe\n",
    blacklistText: "# yorum\nkahpe\n",
  });
  assert.equal(l.dictionary.has("kalem"), true);
  assert.equal(l.dictionary.has("kalemi"), true);
  assert.equal(l.dictionary.has("kahpe"), false);
  assert.equal(l.dictionary.has("kahpeler"), false);
  assert.equal(l.commonness.get("kalemi"), 50);
  assert.equal(l.lemmaOf.get("kalemi"), "kalem");
});

test("everyday inflected forms are accepted", () => {
  for (const w of ["geldi", "kalemi", "istiyorum", "söylüyor", "kitabı", "rengi", "oğlum", "olsun", "evde", "bak", "gel", "arkadaşım", "yapacağız"]) {
    assert.ok(lex.dictionary.has(w), `${w} should be valid`);
  }
});

test("names, foreign words and non-words are rejected", () => {
  for (const w of ["john", "jack", "charlie", "michael", "kinney", "bobby", "the", "you", "kessler", "nin", "nın"]) {
    assert.equal(lex.dictionary.has(w), false, `${w} should be invalid`);
  }
});

test("blacklisted words and their inflections are rejected", () => {
  for (const w of ["orospu", "orospunun", "kahpe", "pezevenk", "pezevengin"]) {
    assert.equal(lex.dictionary.has(w), false, `${w} should be blocked`);
  }
});

test("TDK lemmas stay valid even when rare", () => {
  for (const w of ["kalem", "abajur", "kakule"]) assert.ok(lex.dictionary.has(w), w);
  assert.ok(lex.commonness.get("kalem") > lex.commonness.get("abajur") || !lex.commonness.has("abajur"));
});

test("round pools guarantee enough common words, including long ones", () => {
  const common = new Set(lex.commonness.keys());
  for (let i = 0; i < 5; i++) {
    const { letters, jokerCount } = generateSolvablePool({
      vowelCount: DEFAULT_RULES.poolVowels,
      consonantCount: DEFAULT_RULES.poolConsonants,
      jokerCount: DEFAULT_RULES.jokerCount,
      dictionary: common,
      minSolvable: DEFAULT_RULES.minSolvableWords,
      minLongWords: DEFAULT_RULES.minLongWords,
      longWordLength: DEFAULT_RULES.longWordLength,
      maxAttempts: 40,
    });
    let total = 0;
    let long = 0;
    for (const w of common) {
      if (w.length >= 3 && canFormFromPool(w, letters, jokerCount)) {
        total++;
        if (w.length >= 5) long++;
      }
    }
    assert.ok(total >= DEFAULT_RULES.minSolvableWords, `${letters.join("")}: ${total}`);
    assert.ok(long >= DEFAULT_RULES.minLongWords, `${letters.join("")}: ${long} long`);
  }
});
