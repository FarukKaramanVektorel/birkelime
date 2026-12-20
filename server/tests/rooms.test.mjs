import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { RoomManager } from "../src/rooms.mjs";
import { EVENTS, ROOM_STATUS } from "../../shared/protocol.mjs";

// Minimal Socket.IO stand-ins: enough for RoomManager, no network.
function makeIo() {
  const sockets = new Map();
  const roomEmits = [];
  return {
    sockets: { sockets },
    roomEmits,
    to(code) {
      return { emit: (event, payload) => roomEmits.push({ code, event, payload }) };
    },
  };
}

let nextId = 1;
function makeSocket(io) {
  const s = {
    id: `s${nextId++}`,
    rooms: new Set(),
    emitted: [],
    join(code) { this.rooms.add(code); },
    leave(code) { this.rooms.delete(code); },
    emit(event, payload) { this.emitted.push({ event, payload }); },
  };
  io.sockets.sockets.set(s.id, s);
  return s;
}

const DICT = new Set(["kalem", "elma", "kel", "mal", "kale", "alem", "lama", "ela", "kem", "mel"]);

let io;
let rm;

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  io = makeIo();
  rm = new RoomManager({ io, dictionary: DICT, rules: { roundSeconds: 20 } });
});

afterEach(() => {
  rm.dispose();
  mock.timers.reset();
});

function setupTwoPlayerRound() {
  const a = makeSocket(io);
  const b = makeSocket(io);
  const created = rm.createRoom(a, { name: "Ali", roundSeconds: 20 });
  const joined = rm.joinRoom(b, { code: created.room.code, name: "Ayşe" });
  rm.setReady(b, { ready: true });
  assert.equal(rm.startGame(a).ok, true);
  return { a, b, created, joined, code: created.room.code, room: rm.rooms.get(created.room.code) };
}

test("create/join hand out a secret reconnect token", () => {
  const a = makeSocket(io);
  const res = rm.createRoom(a, { name: "Ali" });
  assert.equal(res.ok, true);
  assert.equal(typeof res.token, "string");
  assert.ok(res.token.length >= 20);
  // token is never broadcast in room state
  assert.equal(JSON.stringify(res.room).includes(res.token), false);
});

test("a name alone cannot take over a dropped seat", () => {
  const { b, code } = setupTwoPlayerRound();
  rm.handleDisconnect(b);
  const thief = makeSocket(io);
  const res = rm.joinRoom(thief, { code, name: "Ayşe" });
  assert.equal(res.ok, false);
  assert.equal(res.error, "NAME_TAKEN");
});

test("a wrong token is rejected", () => {
  const { b, code } = setupTwoPlayerRound();
  rm.handleDisconnect(b);
  const res = rm.joinRoom(makeSocket(io), { code, token: "nope" });
  assert.equal(res.ok, false);
  assert.equal(res.error, "SESSION_EXPIRED");
});

test("reconnect mid-round restores round, own words and score in the ack", () => {
  const { b, code, room, joined } = setupTwoPlayerRound();
  room.round.letters = ["k", "a", "l", "e", "m", "t", "r", "s"];
  const r = rm.submitWord(b, { roundId: room.round.roundId, word: "kalem" });
  assert.equal(r.ok, true);

  rm.handleDisconnect(b);
  const b2 = makeSocket(io);
  const res = rm.joinRoom(b2, { code, token: joined.token });
  assert.equal(res.ok, true);
  assert.equal(res.reconnected, true);
  assert.equal(res.playerId, joined.playerId);
  assert.equal(res.round.roundId, room.round.roundId);
  assert.deepEqual(res.myWords.map((w) => w.word), ["kalem"]);
  assert.equal(res.myScore, 8);
  // no separate round:start that could race with the ack
  assert.equal(b2.emitted.some((e) => e.event === EVENTS.ROUND_START), false);
  // the new socket can keep playing
  mock.timers.tick(300);
  assert.equal(rm.submitWord(b2, { roundId: room.round.roundId, word: "elma" }).ok, true);
});

test("reconnecting from a second tab detaches the stale socket", () => {
  const { b, code, joined, room } = setupTwoPlayerRound();
  const b2 = makeSocket(io);
  const res = rm.joinRoom(b2, { code, token: joined.token });
  assert.equal(res.ok, true);
  assert.equal(rm.socketIndex.has(b.id), false);
  assert.equal(b.rooms.has(code), false);
  // the stale socket disconnecting later must not mark the seat offline
  rm.handleDisconnect(b);
  assert.equal(room.players.get(joined.playerId).connected, true);
});

test("lobby drop keeps the seat during the grace period, then frees it", () => {
  const a = makeSocket(io);
  const b = makeSocket(io);
  const created = rm.createRoom(a, { name: "Ali" });
  const joined = rm.joinRoom(b, { code: created.room.code, name: "Ayşe" });
  const room = rm.rooms.get(created.room.code);

  rm.handleDisconnect(b);
  assert.equal(room.players.has(joined.playerId), true);
  assert.equal(room.players.get(joined.playerId).connected, false);

  // back within the grace period
  mock.timers.tick(10_000);
  const b2 = makeSocket(io);
  assert.equal(rm.joinRoom(b2, { code: created.room.code, token: joined.token }).ok, true);

  // drop again and stay away
  rm.handleDisconnect(b2);
  mock.timers.tick(31_000);
  assert.equal(room.players.has(joined.playerId), false);
});

test("explicit leave in the lobby frees the seat at once", () => {
  const a = makeSocket(io);
  const b = makeSocket(io);
  const created = rm.createRoom(a, { name: "Ali" });
  const joined = rm.joinRoom(b, { code: created.room.code, name: "Ayşe" });
  rm.leaveRoom(b, { explicit: true });
  assert.equal(rm.rooms.get(created.room.code).players.has(joined.playerId), false);
});

test("solo bot game survives a short drop of the only human", () => {
  const a = makeSocket(io);
  const created = rm.createRoom(a, { name: "Ali" });
  assert.equal(rm.startWithBots(a, {}).ok, true);
  rm.handleDisconnect(a);
  mock.timers.tick(5_000);
  assert.ok(rm.rooms.has(created.room.code));
  const a2 = makeSocket(io);
  const res = rm.joinRoom(a2, { code: created.room.code, token: created.token });
  assert.equal(res.ok, true);
  assert.equal(res.room.ownerId, created.playerId);
});

test("room with no human left is removed after the grace period", () => {
  const a = makeSocket(io);
  const created = rm.createRoom(a, { name: "Ali" });
  rm.startWithBots(a, {});
  rm.handleDisconnect(a);
  mock.timers.tick(31_000);
  assert.equal(rm.rooms.has(created.room.code), false);
});

test("oversized words are rejected and never stored or broadcast", () => {
  const { a, room } = setupTwoPlayerRound();
  const huge = "a".repeat(100_000);
  const res = rm.submitWord(a, { roundId: room.round.roundId, word: huge });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "TOO_LONG");
  assert.equal(res.word, "");
  const stored = room.round.wordsByPlayer.get(room.ownerId);
  assert.equal(stored.length, 0);
});

test("non-string words are rejected", () => {
  const { a, room } = setupTwoPlayerRound();
  const res = rm.submitWord(a, { roundId: room.round.roundId, word: { x: 1 } });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "INVALID_CHARS");
});

test("recorded rejected attempts per round are capped", () => {
  const { a, room } = setupTwoPlayerRound();
  for (let i = 0; i < 100; i++) {
    mock.timers.tick(300);
    rm.submitWord(a, { roundId: room.round.roundId, word: `zzz${i}`.replace(/\d/g, "q") });
  }
  const stored = room.round.wordsByPlayer.get(room.ownerId);
  assert.ok(stored.length <= 30, `stored ${stored.length}`);
});

test("round end flags isLast and schedules an automatic next round", () => {
  const { room, code } = setupTwoPlayerRound();
  mock.timers.tick(20_000);
  assert.equal(room.status, ROOM_STATUS.ROUND_END);
  const end = io.roomEmits.find((e) => e.event === EVENTS.ROUND_END);
  assert.equal(end.payload.isLast, false);
  const state = io.roomEmits.filter((e) => e.event === EVENTS.ROOM_STATE).at(-1).payload;
  assert.ok(state.nextRoundAtUtc);

  // nobody presses ready: the game still moves on
  mock.timers.tick(30_000);
  assert.equal(room.status, ROOM_STATUS.IN_ROUND);
  assert.equal(room.roundIndex, 2);
  assert.ok(rm.rooms.has(code));
});

test("last round is flagged isLast and finished rooms are swept", () => {
  const { room, code } = setupTwoPlayerRound();
  mock.timers.tick(20_000); // end R1
  mock.timers.tick(30_000); // auto R2
  mock.timers.tick(20_000); // end R2
  mock.timers.tick(30_000); // auto R3
  mock.timers.tick(20_000); // end R3
  assert.equal(room.status, ROOM_STATUS.GAME_END);
  const ends = io.roomEmits.filter((e) => e.event === EVENTS.ROUND_END);
  assert.equal(ends.at(-1).payload.isLast, true);
  assert.equal(room.nextRoundTimer, null);

  mock.timers.tick(10 * 60_000 + 60_000);
  assert.equal(rm.rooms.has(code), false);
});

test("idle lobby rooms are swept", () => {
  const a = makeSocket(io);
  const created = rm.createRoom(a, { name: "Ali" });
  mock.timers.tick(61 * 60_000);
  assert.equal(rm.rooms.has(created.room.code), false);
  assert.equal(rm.socketIndex.has(a.id), false);
});

test("remaining players can continue after an opponent drops mid-game", () => {
  const { a, b, room } = setupTwoPlayerRound();
  mock.timers.tick(20_000); // round end
  rm.handleDisconnect(b);
  rm.setReady(a, { ready: true }); // the only connected player is ready -> next round starts
  assert.equal(room.status, ROOM_STATUS.IN_ROUND);
  assert.equal(room.roundIndex, 2);
});

test("game over shares first place on equal scores", () => {
  const { room, a, b } = setupTwoPlayerRound();
  for (const p of room.players.values()) p.totalScore = 10;
  const over = rm._buildGameOver(room);
  assert.equal(over.isTie, true);
  assert.equal(over.winner, null);
  assert.equal(over.winners.length, 2);
  assert.deepEqual(over.standings.map((s) => s.rank), [1, 1]);
  void a; void b;
});

test("game over ranks use competition ranking", () => {
  const { room } = setupTwoPlayerRound();
  const [p1, p2] = [...room.players.values()];
  p1.totalScore = 20;
  p2.totalScore = 5;
  const over = rm._buildGameOver(room);
  assert.equal(over.isTie, false);
  assert.equal(over.winner.playerId, p1.id);
  assert.deepEqual(over.standings.map((s) => s.rank), [1, 2]);
});

test("client round length is clamped to 20–40 s", () => {
  const a = makeSocket(io);
  assert.equal(rm.createRoom(a, { name: "Ali", roundSeconds: 5 }).room.rules.roundSeconds, 20);
  assert.equal(rm.createRoom(a, { name: "Ali", roundSeconds: 999 }).room.rules.roundSeconds, 40);
  assert.equal(rm.createRoom(a, { name: "Ali" }).room.rules.roundSeconds, 20);
});

test("forceRoundSeconds (ROUND_SECONDS env) overrides the client's choice", () => {
  const forced = new RoomManager({ io, dictionary: DICT, forceRoundSeconds: 3 });
  try {
    const a = makeSocket(io);
    assert.equal(forced.createRoom(a, { name: "Ali", roundSeconds: 30 }).room.rules.roundSeconds, 3);
  } finally {
    forced.dispose();
  }
});

test("rounds use 2 vowels + 6 consonants and one joker by default", async () => {
  const { VOWELS, CONSONANTS } = await import("../src/core/normalizeTr.mjs");
  const { room } = setupTwoPlayerRound();
  const { letters, jokerCount } = room.round;
  assert.equal(jokerCount, 1);
  assert.equal(letters.filter((c) => VOWELS.has(c)).length, 2);
  assert.equal(letters.filter((c) => CONSONANTS.has(c)).length, 6);
  assert.equal(rm._serializeRoom(room).rules.poolVowels, 2);
});

test("a word needing the joker is accepted and scored normally", () => {
  const { a, room } = setupTwoPlayerRound();
  room.round.letters = ["a", "e", "k", "l", "r", "t", "s", "n"]; // no "m"
  const res = rm.submitWord(a, { roundId: room.round.roundId, word: "kalem" });
  assert.equal(res.ok, true);
  assert.equal(res.points, 8);
});

test("bots only play common words within their level", () => {
  const dict = new Set(["kalem", "kale", "elma", "kel", "alem", "kakule", "mel"]);
  const commonness = new Map([["kalem", 900], ["kale", 800], ["elma", 700], ["kel", 50]]);
  const rmc = new RoomManager({ io, dictionary: dict, commonness });
  try {
    const known = rmc._botVocabulary([...dict], { minWords: 2, vocab: 2, maxLen: 5 });
    assert.deepEqual(known, ["kalem", "kale"]); // most common first, rare "kakule"/"mel" never
    const easy = rmc._botVocabulary([...dict], { minWords: 1, vocab: 10, maxLen: 4 });
    assert.ok(easy.every((w) => w.length <= 4 && commonness.has(w)));
  } finally {
    rmc.dispose();
  }
});

test("quick match: a lone player gets bots after the wait, then a countdown", () => {
  const a = makeSocket(io);
  const res = rm.quickJoin(a, { name: "Ali" });
  assert.equal(res.ok, true);
  assert.equal(res.queued, true);
  mock.timers.tick(8_000);
  const matched = a.emitted.find((e) => e.event === EVENTS.QUICK_MATCHED);
  assert.ok(matched, "matched event sent");
  const room = rm.rooms.get(matched.payload.room.code);
  assert.equal(room.quick, true);
  assert.equal(room.players.size, 4);
  assert.equal([...room.players.values()].filter((p) => p.isBot).length, 3);
  assert.equal(room.status, ROOM_STATUS.LOBBY);
  assert.ok(matched.payload.room.startsAtUtc);
  assert.ok(matched.payload.token);
  mock.timers.tick(3_000);
  assert.equal(room.status, ROOM_STATUS.IN_ROUND);
});

test("quick match: four people are seated together at once", () => {
  const sockets = [1, 2, 3, 4].map(() => makeSocket(io));
  const acks = sockets.map((s, i) => rm.quickJoin(s, { name: i === 3 ? "Ali" : `Oyuncu${i}` }));
  assert.equal(acks[0].queued, true);
  assert.ok(acks[3].room, "the 4th player gets the room in the ack");
  const room = rm.rooms.get(acks[3].room.code);
  assert.equal([...room.players.values()].filter((p) => !p.isBot).length, 4);
  for (const s of sockets.slice(0, 3)) assert.ok(s.emitted.some((e) => e.event === EVENTS.QUICK_MATCHED));
  assert.equal(rm.quickQueue.length, 0);
});

test("quick match: two people with the same name both get a seat", () => {
  const a = makeSocket(io);
  const b = makeSocket(io);
  rm.quickJoin(a, { name: "Ali" });
  rm.quickJoin(b, { name: "Ali" });
  mock.timers.tick(8_000);
  const code = a.emitted.find((e) => e.event === EVENTS.QUICK_MATCHED).payload.room.code;
  const names = [...rm.rooms.get(code).players.values()].filter((p) => !p.isBot).map((p) => p.name).sort();
  assert.deepEqual(names, ["Ali", "Ali 2"]);
});

test("quick match: leaving or disconnecting removes you from the queue", () => {
  const a = makeSocket(io);
  const b = makeSocket(io);
  rm.quickJoin(a, { name: "Ali" });
  rm.quickJoin(b, { name: "Ayşe" });
  assert.equal(rm.quickLeave(a).ok, true);
  rm.handleDisconnect(b);
  assert.equal(rm.quickQueue.length, 0);
  mock.timers.tick(10_000);
  assert.equal(rm.rooms.size, 0);
  assert.equal(rm.quickJoin(a, { name: "Ali" }).ok, true);
  assert.equal(rm.quickJoin(a, { name: "Ali" }).error, "ALREADY_QUEUED");
});

test("next round starts as soon as everyone connected is ready", () => {
  const { a, b, room } = setupTwoPlayerRound();
  mock.timers.tick(20_000);
  assert.equal(room.status, ROOM_STATUS.ROUND_END);
  rm.setReady(a, { ready: true });
  assert.equal(room.status, ROOM_STATUS.ROUND_END);
  rm.setReady(b, { ready: true });
  assert.equal(room.status, ROOM_STATUS.IN_ROUND);
  assert.equal(room.roundIndex, 2);
});
