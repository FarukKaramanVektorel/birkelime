import { io } from "socket.io-client";
import fs from "node:fs";

const URL = process.env.URL || "http://localhost:3000";
const words = new Set(fs.readFileSync("data/words_tr.txt", "utf8").trim().split(/\r?\n/));

function connect() {
  const s = io(URL, { transports: ["websocket"], forceNew: true });
  return new Promise((res, rej) => { s.once("connect", () => res(s)); s.once("connect_error", rej); });
}
function once(s, e, ms = 5000) {
  return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("timeout " + e)), ms); s.once(e, d => { clearTimeout(t); res(d); }); });
}
function ack(s, e, p) { return new Promise(r => s.emit(e, p, r)); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

const a = await connect();
const b = await connect();
const created = await ack(a, "room:create", { name: "Alice" });
const code = created.room.code;
const joined = await ack(b, "room:join", { code, name: "Bob" });
if (!joined.ok) throw new Error(JSON.stringify(joined));
await ack(b, "room:ready", { ready: true });
const rA = once(a, "round:start");
const rB = once(b, "round:start");
const endA = once(a, "round:end", 12000);
await ack(a, "game:start", {});
const round = await rA;
await rB;
console.log("letters", round.letters.join(""));

// find a dictionary word formable from pool
function canForm(w, letters) {
  const need = {}; for (const c of w) need[c] = (need[c] || 0) + 1;
  const have = {}; for (const c of letters) have[c] = (have[c] || 0) + 1;
  return Object.entries(need).every(([c, n]) => (have[c] || 0) >= n);
}
const candidates = [...words].filter(w => w.length >= 3 && w.length <= round.letters.length && canForm(w, round.letters));
console.log("solvable candidates", candidates.length, "first", candidates.slice(0, 5));

let firstAccepted = null;
for (const w of candidates.slice(0, 20)) {
  await sleep(300);
  const res = await ack(a, "word:submit", { roundId: round.roundId, word: w });
  console.log("submit", w, res.ok, res.reason, res.points, res.totalScore);
  if (res.ok) { firstAccepted = { w, res }; break; }
}
if (!firstAccepted) throw new Error("no accepted word found");

// duplicate test
await sleep(300);
const dup = await ack(a, "word:submit", { roundId: round.roundId, word: firstAccepted.w });
console.log("duplicate", dup.ok, dup.reason);

const end = await endA;
console.log("round end players", end.players.map(p => `${p.name}:${p.roundScore}/${p.totalScore}`));
a.close(); b.close();
console.log("integration ok");
process.exit(0);
