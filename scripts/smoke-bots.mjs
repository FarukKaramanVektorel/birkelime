// Integration test for solo-play bots: 1 human (+3 bots) starting from an empty lobby.
// Run against a server with short rounds, e.g.:
//   $env:PORT='3102'; $env:ROUND_SECONDS='2'; node server/src/index.mjs
//   $env:URL='http://localhost:3102'; node scripts/smoke-bots.mjs
import { io } from "socket.io-client";

const URL = process.env.URL || "http://localhost:3000";
const ROUND_MS = Number(process.env.ROUND_MS || 2000);
const ROUNDS = 3;

function connect() {
  const s = io(URL, { transports: ["websocket"], forceNew: true });
  return new Promise((res, rej) => {
    s.once("connect", () => res(s));
    s.once("connect_error", rej);
  });
}
function once(s, event, timeoutMs = 8000) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout waiting for " + event)), timeoutMs);
    s.once(event, (data) => {
      clearTimeout(t);
      res(data);
    });
  });
}
function ack(s, event, payload) {
  return new Promise((res) => s.emit(event, payload, (r) => res(r)));
}
function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT FAILED: " + msg);
  console.log("  ok -", msg);
}

const a = await connect();
const b = await connect();

// --- 1. Bots are only allowed when the owner is alone in the lobby ---
const created = await ack(a, "room:create", { name: "Solo" });
assert(created.ok, "room created");
const code = created.room.code;
const joined = await ack(b, "room:join", { code, name: "Arkadas" });
assert(joined.ok, "second human joined");

const notOwner = await ack(b, "game:start-bots", { botCount: 3 });
assert(!notOwner.ok && notOwner.error === "NOT_OWNER", "non-owner cannot start bot game");
const blocked = await ack(a, "game:start-bots", { botCount: 3 });
assert(!blocked.ok && blocked.error === "OTHER_PLAYERS_PRESENT", "bot start blocked while another human is present");

await ack(b, "room:leave", {});
await ack(a, "room:leave", {});
console.log("lobby guard checks passed");

// --- 2. Solo owner starts with 3 bots ---
const solo = await ack(a, "room:create", { name: "Solo" });
assert(solo.ok && solo.room.players.length === 1, "fresh solo room created");
const roomCode = solo.room.code;

const roundStarts = [];
const roundEnds = [];
const gameOvers = [];
a.on("round:start", (r) => roundStarts.push(r));
a.on("round:end", (r) => roundEnds.push(r));
a.on("game:over", (g) => gameOvers.push(g));

let roomStates = [];
a.on("room:state", (r) => roomStates.push(r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Register before the rounds start: game:over fires immediately after the last round:end.
const gameOverP = once(a, "game:over", ROUND_MS * ROUNDS + 12000);

const firstRoundP = once(a, "round:start", 5000);
const started = await ack(a, "game:start-bots", { botCount: 3 });
assert(started.ok && started.botCount === 3, "game:start-bots accepted (3 bots)");
const round1 = await firstRoundP;
await sleep(150);

const stateAfterStart = roomStates[roomStates.length - 1];
const bots = stateAfterStart.players.filter((p) => p.isBot);
assert(stateAfterStart.players.length === 4, "room now has 4 players (1 human + 3 bots)");
assert(bots.length === 3, "exactly 3 bots added");
assert(bots.every((p) => p.name.startsWith("Bot ") && p.connected && !p.isOwner), "bots are named, connected and not owner");
assert(new Set(round1.letters).size === round1.letters.length, `round 1 pool has unique letters (${round1.letters.join("")})`);

// --- 3. Round 1: bots submit valid words through normal validation ---
const end1 = await once(a, "round:end", ROUND_MS + 6000);
assert(end1.players.length === 4, "round summary includes 4 players");
for (const bot of bots) {
  const summaryBot = end1.players.find((p) => p.playerId === bot.id);
  assert(summaryBot, `${bot.name} present in round summary`);
  assert(summaryBot.acceptedCount >= 2, `${bot.name} submitted accepted words (${summaryBot.acceptedCount})`);
  assert(summaryBot.roundScore > 0 && summaryBot.totalScore === summaryBot.roundScore, `${bot.name} scored ${summaryBot.roundScore} puan`);
  const everyWordValid = summaryBot.words.every((w) => w.accepted && w.reason === null && w.points > 0);
  assert(everyWordValid, `${bot.name}'s words are all accepted (${summaryBot.words.map((w) => w.word).join(", ")})`);
}
const humanSummary = end1.players.find((p) => p.playerId === solo.playerId);
assert(humanSummary && humanSummary.roundScore === 0, "human summary present with 0 points");

// Late submission after round end must be rejected cleanly (not crash).
await sleep(150);
const late = await ack(a, "word:submit", { roundId: round1.roundId, word: "bir" });
assert(late.ok === false && late.reason === "ROUND_CLOSED", "late submission rejected with ROUND_CLOSED");

// Bots must be auto-ready for the next round; the human must ready up.
const stateAfterEnd1 = roomStates[roomStates.length - 1];
assert(stateAfterEnd1.status === "ROUND_END", "room status ROUND_END");
assert(stateAfterEnd1.players.filter((p) => p.isBot).every((p) => p.ready), "all bots auto-ready after round");
assert(stateAfterEnd1.players.find((p) => p.id === solo.playerId).ready === false, "human must ready up manually");

// Without human ready, starting next round must fail.
const notReady = await ack(a, "game:start", {});
assert(!notReady.ok && notReady.error === "PLAYERS_NOT_READY", "next round blocked until human readies");

// --- 4. Continue through rounds 2 and 3 ---
for (let roundIndex = 2; roundIndex <= ROUNDS; roundIndex++) {
  const ready = await ack(a, "room:ready", { ready: true });
  assert(ready.ok, `human ready for round ${roundIndex}`);
  const rsP = once(a, "round:start", 5000);
  const startRes = await ack(a, "game:start", {});
  assert(startRes.ok, `round ${roundIndex} started with bots`);
  const rs = await rsP;
  assert(rs.roundIndex === roundIndex, `round index is ${roundIndex}`);
  assert(new Set(rs.letters).size === rs.letters.length, `round ${roundIndex} pool unique (${rs.letters.join("")})`);
  const endP = once(a, "round:end", ROUND_MS + 6000);
  const end = await endP;
  assert(end.players.length === 4, `round ${roundIndex} summary has 4 players`);
  assert(end.players.filter((p) => bots.some((b) => b.id === p.playerId)).every((p) => p.acceptedCount >= 2), `round ${roundIndex}: every bot scored`);
}

// --- 5. Game over standings include bots ---
const over = await gameOverP;
assert(gameOvers.length === 1, "game:over received once");
assert(over.standings.length === 4, "final standings include 4 players");
assert(over.standings.filter((p) => bots.some((b) => b.id === p.playerId)).length === 3, "final standings include 3 bots");
assert(over.standings.every((p) => p.totalScore > 0 || p.playerId === solo.playerId), "every bot has a positive total score");
assert(over.history.length === ROUNDS, `history has ${ROUNDS} rounds`);
assert(over.winner && over.winner.totalScore === over.standings[0].totalScore, "winner matches top of standings");

// --- 6. Human leaving a bot game cleans up the room (bots do not keep it alive) ---
const aliveAfterLeave = await ack(a, "room:leave", {});
assert(aliveAfterLeave.ok, "human left the bot room");
const rejoin = await ack(b, "room:join", { code: roomCode, name: "Arkadas" });
assert(!rejoin.ok && rejoin.error === "ROOM_NOT_FOUND", "room cleaned up after the only human left");

a.close();
b.close();
console.log("BOT INTEGRATION OK");
process.exit(0);
