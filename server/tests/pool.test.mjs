import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generatePool, generateSolvablePool } from "../src/core/pool.mjs";
import { VOWELS, CONSONANTS } from "../src/core/normalizeTr.mjs";
import { canFormFromPool } from "../src/core/dictionary.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");

function seededRng(seed = 42) {
  // simple LCG for deterministic tests
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test("generatePool returns requested size and respects balance", () => {
  const { letters, jokerCount } = generatePool({ size: 8, jokerCount: 0, rng: seededRng(1) });
  assert.equal(letters.length, 8);
  assert.equal(jokerCount, 0);
  const vowelCount = letters.filter((c) => VOWELS.has(c)).length;
  const consonantCount = letters.filter((c) => CONSONANTS.has(c)).length;
  assert.ok(vowelCount >= 2, `vowels=${vowelCount}`);
  assert.ok(consonantCount >= 3, `consonants=${consonantCount}`);
});

test("generatePool works for 9 letters", () => {
  const { letters } = generatePool({ size: 9, rng: seededRng(2) });
  assert.equal(letters.length, 9);
});

test("generatePool never produces duplicate letters", () => {
  for (let seed = 1; seed <= 50; seed++) {
    for (const size of [8, 9]) {
      const { letters } = generatePool({ size, rng: seededRng(seed) });
      assert.equal(letters.length, size);
      assert.equal(new Set(letters).size, letters.length, `duplicate in ${letters.join("")}`);
    }
  }
});

test("generateSolvablePool yields a pool with at least N formable words from real dictionary", () => {
  const dictPath = path.join(ROOT, "data", "words_tr.txt");
  assert.ok(fs.existsSync(dictPath), "data/words_tr.txt must exist (run build:wordlist)");
  const words = fs.readFileSync(dictPath, "utf8").trim().split(/\r?\n/);
  const dict = new Set(words);

  const rng = seededRng(123);
  const { letters, jokerCount } = generateSolvablePool({
    size: 8,
    jokerCount: 0,
    dictionary: dict,
    minWordLength: 3,
    minSolvable: 5,
    maxAttempts: 200,
    rng,
  });

  let count = 0;
  for (const w of dict) {
    if (w.length < 3) continue;
    if (canFormFromPool(w, letters, jokerCount)) {
      count++;
      if (count >= 5) break;
    }
  }
  assert.ok(count >= 5, `only ${count} solvable words for pool ${letters.join(",")}`);
});

test("split pool has exactly 2 distinct vowels and 6 distinct consonants", () => {
  for (let seed = 1; seed <= 50; seed++) {
    const { letters, jokerCount } = generatePool({ vowelCount: 2, consonantCount: 6, jokerCount: 1, rng: seededRng(seed) });
    assert.equal(letters.length, 8);
    assert.equal(jokerCount, 1);
    assert.equal(new Set(letters).size, 8, `duplicate in ${letters.join("")}`);
    assert.equal(letters.filter((c) => VOWELS.has(c)).length, 2, letters.join(""));
    assert.equal(letters.filter((c) => CONSONANTS.has(c)).length, 6, letters.join(""));
  }
});

test("2+6 pool with a joker guarantees plenty of words, including long ones", () => {
  const words = fs.readFileSync(path.join(ROOT, "data", "words_tr.txt"), "utf8").trim().split(/\r?\n/);
  const dict = new Set(words);
  for (const seed of [7, 99, 2024]) {
    const { letters, jokerCount } = generateSolvablePool({
      vowelCount: 2,
      consonantCount: 6,
      jokerCount: 1,
      dictionary: dict,
      minSolvable: 80,
      minLongWords: 15,
      longWordLength: 5,
      maxAttempts: 40,
      rng: seededRng(seed),
    });
    let total = 0;
    let long = 0;
    for (const w of dict) {
      if (canFormFromPool(w, letters, jokerCount)) {
        total++;
        if (w.length >= 5) long++;
      }
    }
    assert.ok(total >= 80, `pool ${letters.join("")}: ${total} words`);
    assert.ok(long >= 15, `pool ${letters.join("")}: ${long} long words`);
  }
});

test("the joker covers one missing letter or one repeated letter, not two", () => {
  const pool = ["a", "e", "k", "l", "m", "n", "r", "t"];
  assert.equal(canFormFromPool("kalem", pool, 1), true); // no joker needed
  assert.equal(canFormFromPool("anne", pool, 1), true); // joker = second n
  assert.equal(canFormFromPool("kitap", pool, 1), false); // i and p both missing
  assert.equal(canFormFromPool("kalım", pool, 1), true); // joker = ı
  assert.equal(canFormFromPool("kalım", pool, 0), false);
});
