import test from "node:test";
import assert from "node:assert/strict";
import { scoreForLength, DEFAULT_RULES } from "../../shared/rules.mjs";
import { canFormFromPool, validateSubmission, REJECT_REASONS } from "../src/core/dictionary.mjs";

const DICT = new Set(["elma", "male", "ela", "lam", "kelam", "emlak", "kam"]);

const POOL = ["e", "l", "m", "a", "k", "t", "r", "i"]; // 8 letters
const RULES = { ...DEFAULT_RULES, minWordLength: 3, maxWordLength: 12 };

test("scoreForLength follows the configured table", () => {
  assert.equal(scoreForLength(3, RULES), 3);
  assert.equal(scoreForLength(4, RULES), 5);
  assert.equal(scoreForLength(5, RULES), 8);
  assert.equal(scoreForLength(6, RULES), 13);
  assert.equal(scoreForLength(7, RULES), 21);
  assert.equal(scoreForLength(9, RULES), 21); // 7+
  assert.equal(scoreForLength(2, RULES), 0);
});

test("canFormFromPool respects letter frequencies", () => {
  assert.equal(canFormFromPool("elma", POOL, 0), true);
  assert.equal(canFormFromPool("kam", POOL, 0), true);
  assert.equal(canFormFromPool("alma", POOL, 0), false); // needs two 'a' but pool has one
  assert.equal(canFormFromPool("elle", POOL, 0), false); // needs two 'l' and two 'e'
  assert.equal(canFormFromPool("ekmek", POOL, 0), false);
});

test("canFormFromPool supports jokers", () => {
  // "ekme" needs e,k,m,e -> missing one 'e' relative to [e,k,m,a]
  assert.equal(canFormFromPool("ekme", ["e", "k", "m", "a"], 0), false);
  assert.equal(canFormFromPool("ekme", ["e", "k", "m", "a"], 1), true);
  // "ekmek" needs e,k,m,e,k -> missing one 'e' and one 'k'
  assert.equal(canFormFromPool("ekmek", ["e", "k", "m", "a"], 1), false);
  assert.equal(canFormFromPool("ekmek", ["e", "k", "m", "a"], 2), true);
});

test("validateSubmission accepts a valid word", () => {
  const used = new Set();
  const res = validateSubmission({ word: "elma", dictionary: DICT, poolLetters: POOL, usedWords: used, rules: RULES });
  assert.deepEqual(res, { ok: true, reason: null, normalized: "elma", points: 5 });
});

test("validateSubmission normalizes Turkish case (I/İ)", () => {
  const used = new Set();
  const pool = ["ı", "r", "m", "a", "k", "t", "e", "l"];
  const dict = new Set(["ırmak"]);
  const res = validateSubmission({ word: "IRMAK", dictionary: dict, poolLetters: pool, usedWords: used, rules: RULES });
  assert.equal(res.ok, true);
  assert.equal(res.normalized, "ırmak");
});

test("validateSubmission rejects too short / too long / empty", () => {
  const used = new Set();
  const base = { dictionary: DICT, poolLetters: POOL, usedWords: used, rules: RULES };
  assert.equal(validateSubmission({ ...base, word: "" }).reason, REJECT_REASONS.EMPTY);
  assert.equal(validateSubmission({ ...base, word: "el" }).reason, REJECT_REASONS.TOO_SHORT);
  assert.equal(validateSubmission({ ...base, word: "a".repeat(13) }).reason, REJECT_REASONS.TOO_LONG);
});

test("validateSubmission rejects invalid chars and non-dictionary words", () => {
  const used = new Set();
  const base = { dictionary: DICT, poolLetters: POOL, usedWords: used, rules: RULES };
  assert.equal(validateSubmission({ ...base, word: "elma!" }).reason, REJECT_REASONS.INVALID_CHARS);
  assert.equal(validateSubmission({ ...base, word: "test" }).reason, REJECT_REASONS.NOT_IN_DICTIONARY);
});

test("validateSubmission rejects letters not in pool", () => {
  const used = new Set();
  const dict = new Set(["elma", "üzüm"]);
  const res = validateSubmission({ word: "üzüm", dictionary: dict, poolLetters: POOL, usedWords: used, rules: RULES });
  assert.equal(res.reason, REJECT_REASONS.BAD_LETTERS);
});

test("validateSubmission rejects duplicates in same round", () => {
  const used = new Set(["elma"]);
  const res = validateSubmission({ word: "elma", dictionary: DICT, poolLetters: POOL, usedWords: used, rules: RULES });
  assert.equal(res.reason, REJECT_REASONS.DUPLICATE);
});

test("validateSubmission rejects when round is closed", () => {
  const used = new Set();
  const res = validateSubmission({ word: "elma", dictionary: DICT, poolLetters: POOL, usedWords: used, rules: RULES, roundClosed: true });
  assert.equal(res.reason, REJECT_REASONS.ROUND_CLOSED);
});
