import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTr, isValidWordForm } from "../src/core/normalizeTr.mjs";

test("normalizeTr maps Turkish dotted/dotless I correctly", () => {
  assert.equal(normalizeTr("I"), "ı");
  assert.equal(normalizeTr("İ"), "i");
  assert.equal(normalizeTr("İSTANBUL"), "istanbul");
  assert.equal(normalizeTr("IRMAK"), "ırmak");
  assert.equal(normalizeTr("IĞDIR"), "ığdır");
});

test("normalizeTr lowercases other Turkish chars", () => {
  assert.equal(normalizeTr("ÇĞÖŞÜ"), "çğöşü");
  assert.equal(normalizeTr("ÂLÂ"), "ala"); // circumflex normalized
});

test("normalizeTr trims and handles non-strings", () => {
  assert.equal(normalizeTr("  Elma  "), "elma");
  assert.equal(normalizeTr(null), "");
  assert.equal(normalizeTr(undefined), "");
});

test("isValidWordForm enforces alphabet and length", () => {
  assert.equal(isValidWordForm("elma"), true);
  assert.equal(isValidWordForm("ağrı"), true);
  assert.equal(isValidWordForm("ab"), false); // too short
  assert.equal(isValidWordForm("çokuzunbirkelime"), false); // too long
  assert.equal(isValidWordForm("ab1"), false);
  assert.equal(isValidWordForm("a-b"), false);
  assert.equal(isValidWordForm("a b"), false);
});
