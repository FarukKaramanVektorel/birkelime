import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RULES, ROUND_SECONDS_LIMITS, clampRoundSeconds } from "../../shared/rules.mjs";

test("round seconds default is within limits", () => {
  assert.equal(DEFAULT_RULES.roundSeconds, 30);
  assert.ok(DEFAULT_RULES.roundSeconds >= ROUND_SECONDS_LIMITS.min);
  assert.ok(DEFAULT_RULES.roundSeconds <= ROUND_SECONDS_LIMITS.max);
});

test("clampRoundSeconds keeps values inside 20-40", () => {
  assert.equal(clampRoundSeconds(20), 20);
  assert.equal(clampRoundSeconds(30), 30);
  assert.equal(clampRoundSeconds(40), 40);
  assert.equal(clampRoundSeconds(25), 25);
});

test("clampRoundSeconds clamps out-of-range values", () => {
  assert.equal(clampRoundSeconds(5), 20);
  assert.equal(clampRoundSeconds(0), 30); // <= 0 means "not chosen"
  assert.equal(clampRoundSeconds(90), 40);
  assert.equal(clampRoundSeconds(29.6), 30); // rounded
});

test("clampRoundSeconds falls back for invalid input", () => {
  assert.equal(clampRoundSeconds(undefined), 30);
  assert.equal(clampRoundSeconds("abc"), 30);
  assert.equal(clampRoundSeconds(null), 30);
  assert.equal(clampRoundSeconds(undefined, 25), 25);
});
