import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DailyService, dateKeyFor, puzzleNumber, msUntilNextPuzzle } from "../src/daily.mjs";
import { loadLexicon } from "../src/core/lexicon.mjs";
import { makeNameFilter } from "../src/core/names.mjs";
import { VOWELS, CONSONANTS } from "../src/core/normalizeTr.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const lex = loadLexicon(fs, ROOT);
const NOON = Date.parse("2026-12-21T09:00:00Z"); // 12:00 in Turkey

function service(extra = {}) {
  return new DailyService({ dictionary: lex.dictionary, commonness: lex.commonness, lemmaOf: lex.lemmaOf, salt: "test", now: () => NOON, ...extra });
}

test("Turkish calendar day and puzzle numbering", () => {
  assert.equal(dateKeyFor(Date.parse("2026-12-20T20:59:00Z")), "2026-12-20"); // 23:59 TR
  assert.equal(dateKeyFor(Date.parse("2026-12-20T21:00:00Z")), "2026-12-21"); // 00:00 TR
  assert.equal(puzzleNumber("2026-12-20"), 1);
  assert.equal(puzzleNumber("2026-12-21"), 2);
  assert.equal(msUntilNextPuzzle(Date.parse("2026-12-20T20:00:00Z")), 60 * 60 * 1000);
});

test("everyone gets the same 2+6 letters with a joker for the day", () => {
  const a = service().puzzle();
  const b = service().puzzle();
  assert.deepEqual(a.letters, b.letters);
  assert.equal(a.letters.filter((c) => VOWELS.has(c)).length, 2);
  assert.equal(a.letters.filter((c) => CONSONANTS.has(c)).length, 6);
  assert.equal(a.jokerCount, 1);
  assert.equal(a.number, 2);
  const other = service({ now: () => NOON + 86_400_000 }).puzzle();
  assert.notDeepEqual(other.letters, a.letters);
});

test("letters and results survive a restart", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daily-"));
  const storePath = path.join(dir, "daily.json");
  const s1 = service({ storePath });
  const letters = s1.puzzle().letters;
  const word = s1.solutions().top.find((w) => w.length >= 4);
  s1.submit({ deviceId: "device-aaaa", name: "Ali", words: [word] });
  s1.flush();
  const s2 = service({ storePath, salt: "different-salt" }); // stored letters win
  assert.deepEqual(s2.puzzle().letters, letters);
  assert.equal(s2.myResult("device-aaaa").words[0].word, word);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("check validates against the day's pool and the player's used words", () => {
  const s = service();
  const word = s.solutions().top[0];
  const ok = s.check(word);
  assert.equal(ok.ok, true);
  assert.ok(ok.points > 0);
  assert.equal(s.check(word, [word]).reason, "DUPLICATE");
  assert.equal(s.check("zzzz").ok, false);
});

test("submit scores on the server and ignores invalid or repeated words", () => {
  const s = service();
  const [w1, w2] = s.solutions().top;
  const res = s.submit({ deviceId: "device-bbbb", name: "Ayşe", words: [w1, w1, w2, "uydurmasözcük", 42, null] });
  assert.equal(res.ok, true);
  assert.equal(res.alreadyPlayed, false);
  assert.deepEqual(res.words.map((w) => w.word), [w1, w2]);
  assert.equal(res.score, res.words.reduce((t, w) => t + w.points, 0));
  assert.ok(res.missed.every((m) => m.word !== w1 && m.word !== w2));
  assert.ok(res.possibleWords >= 150);
});

test("only the first daily submission counts", () => {
  const s = service();
  const top = s.solutions().top;
  const first = s.submit({ deviceId: "device-cccc", name: "Can", words: [top[5]] });
  const again = s.submit({ deviceId: "device-cccc", name: "Can", words: top.slice(0, 20) });
  assert.equal(again.alreadyPlayed, true);
  assert.equal(again.score, first.score);
});

test("leaderboard ranks by score and reports percentile", () => {
  const s = service();
  const top = s.solutions().top;
  s.submit({ deviceId: "device-0001", name: "Az", words: [top[30]] });
  s.submit({ deviceId: "device-0002", name: "Çok", words: top.slice(0, 10) });
  const mid = s.submit({ deviceId: "device-0003", name: "Orta", words: top.slice(0, 3) });
  assert.equal(mid.rank, 2);
  assert.equal(mid.players, 3);
  assert.equal(mid.percentile, 50);
  const lb = s.leaderboard(undefined, "device-0002");
  assert.deepEqual(lb.top.map((e) => e.name), ["Çok", "Orta", "Az"]);
  assert.equal(lb.top[0].me, true);
});

test("bad device ids are rejected", () => {
  assert.equal(service().submit({ deviceId: "x", words: [] }).ok, false);
  assert.equal(service().submit({ deviceId: "../../etc", words: [] }).ok, false);
});

test("offensive player names are replaced, innocent ones kept", () => {
  const filter = makeNameFilter(lex.blacklist);
  for (const bad of ["orospu", "Or0spu çocuğu", "PEZEVENK", "orrrospu", "sik"]) assert.equal(filter(bad), "Oyuncu", bad);
  for (const ok of ["Işık", "Kasım", "Ayşe", "Mehmet Can", "Sıla"]) assert.equal(filter(ok), ok, ok);
  const s = service({ nameFilter: filter });
  const res = s.submit({ deviceId: "device-dddd", name: "pezevenk", words: [] });
  assert.equal(res.leaderboard.find((e) => e.me).name, "Oyuncu");
});
