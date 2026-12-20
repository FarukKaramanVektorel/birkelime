import { io } from "socket.io-client";
import { EVENTS, ROOM_STATUS } from "../shared/protocol.mjs";

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

function connect(url) {
  const socket = io(url, { transports: ["websocket"], forceNew: true });
  return new Promise((resolve, reject) => {
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

function onceEvent(socket, event, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting ${event}`)), timeoutMs);
    socket.once(event, (data) => { clearTimeout(t); resolve(data); });
  });
}

function onCollect(socket, event) {
  const arr = [];
  const fn = (d) => arr.push(d);
  socket.on(event, fn);
  return { arr, off: () => socket.off(event, fn) };
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function main() {
  const url = process.env.URL || "http://localhost:3000";
  const a = await connect(url);
  const b = await connect(url);
  console.log("connected");

  const created = await emitAck(a, EVENTS.ROOM_CREATE, { name: "Alice" });
  if (!created.ok) throw new Error("create failed: " + JSON.stringify(created));
  const code = created.room.code;
  console.log("room", code);

  const joined = await emitAck(b, EVENTS.ROOM_JOIN, { code, name: "Bob" });
  if (!joined.ok) throw new Error("join failed: " + JSON.stringify(joined));

  const aStates = onCollect(a, EVENTS.ROOM_STATE);
  const bStates = onCollect(b, EVENTS.ROOM_STATE);
  const aRound = onceEvent(a, EVENTS.ROUND_START, 5000);
  const bRound = onceEvent(b, EVENTS.ROUND_START, 5000);
  const aEnds = onceEvent(a, EVENTS.ROUND_END, 15000);
  const bEnds = onceEvent(b, EVENTS.ROUND_END, 15000);

  const readyB = await emitAck(b, EVENTS.ROOM_READY, { ready: true });
  if (!readyB.ok) throw new Error("ready failed");

  const start = await emitAck(a, EVENTS.GAME_START, {});
  if (!start.ok) throw new Error("start failed: " + JSON.stringify(start));

  const roundA = await aRound;
  const roundB = await bRound;
  console.log("round started", roundA.roundId, "letters", roundA.letters.join(""), "ends", roundA.endsAtUtc);
  if (roundA.roundId !== roundB.roundId) throw new Error("round id mismatch");
  if (roundA.letters.join("") !== roundB.letters.join("")) throw new Error("letters mismatch");

  // submit an invalid word and a duplicate flow
  const bad = await emitAck(a, EVENTS.WORD_SUBMIT, { roundId: roundA.roundId, word: "zz" });
  console.log("bad submit:", bad.ok, bad.reason);

  // submit a word made from pool letters but maybe not in dict - just to exercise path; find a guaranteed-valid by trying common pool-derived? easier: pick from dictionary by computing? skip.
  // Instead just send same short too-short, and a valid-looking but maybe not in dict:
  const bad2 = await emitAck(a, EVENTS.WORD_SUBMIT, { roundId: roundA.roundId, word: "asdfgh" });
  console.log("submit2:", bad2.ok, bad2.reason, bad2.word);

  // wait for round end
  const endA = await aEnds;
  const endB = await bEnds;
  console.log("round ended", endA.roundIndex, "players", endA.players.length);
  console.log("round ended match", endA.roundId === endB.roundId);
  console.log("states seen A:", aStates.arr.length, "B:", bStates.arr.length);

  aStates.off(); bStates.off();
  a.close(); b.close();
  console.log("smoke ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
