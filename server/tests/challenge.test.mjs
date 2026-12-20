import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ChallengeService, isChallengeId } from "../src/challenge.mjs";
import { findSolutions } from "../src/daily.mjs";
import { loadLexicon } from "../src/core/lexicon.mjs";
import { makeNameFilter } from "../src/core/names.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const lex = loadLexicon(fs, ROOT);
const T0 = Date.parse("2026-12-21T09:00:00Z");
const ALI = "device-ali-123";
const AYSE = "device-ayse-456";

function service(extra = {}) {
  let now = T0;
  const svc = new ChallengeService({ dictionary: lex.dictionary, commonness: lex.commonness, lemmaOf: lex.lemmaOf, now: () => now, ...extra });
  svc.advance = (ms) => { now += ms; };
  return svc;
}

/** A few valid words for the challenge, best first. */
function wordsFor(svc, id, n = 3) {
  const c = svc.challenges[id];
  const commonWords = new Set([...lex.commonness.keys()].filter((w) => lex.dictionary.has(w)));
  return findSolutions({ ...lex, commonWords }, c).top.slice(0, n);
}

test("creating a challenge returns fresh solvable letters and a readable id", () => {
  const svc = service();
  const res = svc.create({ deviceId: ALI, name: "Ali" });
  assert.equal(res.ok, true);
  assert.ok(isChallengeId(res.puzzle.id), res.puzzle.id);
  assert.equal(res.puzzle.letters.length, 8);
  assert.equal(res.puzzle.jokerCount, 1);
  assert.equal(res.puzzle.creatorName, "Ali");
  assert.equal(res.puzzle.creatorScore, null);
  assert.ok(wordsFor(svc, res.puzzle.id, 30).length >= 30);
  assert.equal(svc.create({ deviceId: "bad", name: "Ali" }).error, "BAD_DEVICE");
});

test("friends play the same letters and share one leaderboard; ids are case-insensitive", () => {
  const svc = service();
  const { id } = svc.create({ deviceId: ALI, name: "Ali" }).puzzle;
  const [w1, w2, w3] = wordsFor(svc, id, 3);

  const ali = svc.submit(id, { deviceId: ALI, name: "Ali", words: [w1] });
  assert.equal(ali.ok, true);
  assert.equal(ali.isCreator, true);
  assert.equal(ali.rank, 1);

  // the friend sees who challenged them and the score to beat
  const seen = svc.get(id.toLowerCase(), AYSE);
  assert.equal(seen.ok, true);
  assert.equal(seen.puzzle.creatorName, "Ali");
  assert.equal(seen.puzzle.creatorScore, ali.score);
  assert.equal(seen.result, null);

  assert.equal(svc.check(id, w2, []).ok, true);
  assert.equal(svc.check(id, "xyzq", []).ok, false);
  const ayse = svc.submit(id, { deviceId: AYSE, name: "Ayşe", words: [w1, w2, w3, w2, "uydurma"] });
  assert.equal(ayse.words.length, 3, "duplicates and junk are dropped server-side");
  assert.equal(ayse.rank, 1);
  assert.equal(ayse.isCreator, false);
  assert.deepEqual(ayse.leaderboard.map((e) => e.name), ["Ayşe", "Ali"]);
  assert.deepEqual(ayse.leaderboard.map((e) => e.isCreator), [false, true]);

  // a second try does not change the stored result
  const again = svc.submit(id, { deviceId: AYSE, name: "Ayşe", words: [] });
  assert.equal(again.alreadyPlayed, true);
  assert.equal(again.score, ayse.score);
  assert.ok(svc.get(id, AYSE).result);
});

test("unknown challenges and rate limits", () => {
  const svc = service();
  assert.equal(svc.get("ZZZZZZ", ALI).error, "CHALLENGE_NOT_FOUND");
  assert.equal(svc.get("../etc", ALI).error, "CHALLENGE_NOT_FOUND");
  assert.equal(svc.check("ZZZZZZ", "kalem").error, "CHALLENGE_NOT_FOUND");
  assert.equal(svc.submit("ZZZZZZ", { deviceId: ALI, words: [] }).error, "CHALLENGE_NOT_FOUND");
  for (let i = 0; i < 10; i++) assert.equal(svc.create({ deviceId: ALI, name: "Ali" }).ok, true);
  assert.equal(svc.create({ deviceId: ALI, name: "Ali" }).error, "RATE_LIMIT");
  svc.advance(3_600_001);
  assert.equal(svc.create({ deviceId: ALI, name: "Ali" }).ok, true);
});

test("challenges survive a restart and expire after two weeks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lafzen-challenge-"));
  const storePath = path.join(dir, "challenges.json");
  const svc = service({ storePath });
  const { id, letters } = svc.create({ deviceId: ALI, name: "Ali" }).puzzle;
  svc.submit(id, { deviceId: ALI, name: "Ali", words: wordsFor(svc, id, 2) });
  svc.flush();

  const reloaded = service({ storePath });
  const got = reloaded.get(id, ALI);
  assert.deepEqual(got.puzzle.letters, letters);
  assert.ok(got.result.score > 0);

  reloaded.advance(15 * 86_400_000);
  reloaded.flush();
  assert.equal(reloaded.get(id, ALI).error, "CHALLENGE_NOT_FOUND");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("player names go through the name filter", () => {
  const filter = makeNameFilter(lex.blacklist);
  const svc = service({ nameFilter: filter });
  const bad = [...lex.blacklist].find((w) => w.length > 4);
  const { id, creatorName } = svc.create({ deviceId: ALI, name: bad }).puzzle;
  assert.notEqual(creatorName, bad);
  const res = svc.submit(id, { deviceId: AYSE, name: bad, words: [] });
  assert.notEqual(res.leaderboard[0].name, bad);
});
