import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";

import { EVENTS } from "../../shared/protocol.mjs";
import { DEFAULT_RULES } from "../../shared/rules.mjs";
import { RoomManager } from "./rooms.mjs";
import { loadLexicon } from "./core/lexicon.mjs";
import { makeNameFilter } from "./core/names.mjs";
import { DailyService } from "./daily.mjs";
import { ChallengeService } from "./challenge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const CLIENT_DIR = path.join(ROOT, "client");
const SHARED_DIR = path.join(ROOT, "shared"); // client-safe modules (protocol, rules)

const PORT = Number(process.env.PORT || 3000);

function loadWords() {
  try {
    const lex = loadLexicon(fs, ROOT);
    const { words, forms, common, blacklisted } = lex.stats;
    console.log(`[server] Loaded dictionary: ${words} words (${forms} everyday forms, ${common} common, ${blacklisted} blacklisted)`);
    return lex;
  } catch (err) {
    console.error(`[server] ${err.message}`);
    console.error("[server] Run: node scripts/build-wordlist.mjs && node scripts/build-common.mjs");
    process.exit(1);
  }
}

const lexicon = loadWords();
const { dictionary } = lexicon;
const nameFilter = makeNameFilter(lexicon.blacklist);

// Daily puzzle state lives in var/ (gitignored). DAILY_SALT makes the letters unguessable
// from the source code; set it in production.
const daily = new DailyService({
  dictionary,
  commonness: lexicon.commonness,
  lemmaOf: lexicon.lemmaOf,
  nameFilter,
  // Default kept from the old project name: changing it would change the puzzles players already know.
  salt: process.env.DAILY_SALT || "birkelime",
  storePath: process.env.DAILY_STORE || path.join(ROOT, "var", "daily.json"),
});
if (process.env.NODE_ENV === "production" && !process.env.DAILY_SALT) {
  console.warn("[server] WARNING: DAILY_SALT is not set; anyone with the source code can compute upcoming daily puzzles.");
}

const challenges = new ChallengeService({
  dictionary,
  commonness: lexicon.commonness,
  lemmaOf: lexicon.lemmaOf,
  nameFilter,
  storePath: process.env.CHALLENGE_STORE || path.join(ROOT, "var", "challenges.json"),
});

/** Tiny fixed-window rate limiter per client IP. */
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();
  return (req, res, next) => {
    // Behind the Cloudflare tunnel every request comes from localhost; use the visitor IP.
    const key = req.get("cf-connecting-ip") || req.ip || "?";
    const n = (hits.get(key) || 0) + 1;
    hits.set(key, n);
    if (n > max) return res.status(429).json({ ok: false, error: "RATE_LIMIT" });
    next();
  };
}

// CORS_ORIGIN: comma-separated list of allowed web origins (default: any).
// Native mobile clients are not subject to CORS.
const CORS_ORIGIN = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean)
  : "*";

const app = express();
app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json({ limit: "32kb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, words: dictionary.size, now: new Date().toISOString() });
});

// ---- Daily puzzle API ----
const dailyLimiter = rateLimit({ windowMs: 10_000, max: 60 });
app.get("/api/daily", dailyLimiter, (req, res) => {
  const puzzle = daily.puzzle();
  const result = req.query.device ? daily.myResult(String(req.query.device)) : null;
  res.json({ ok: true, puzzle, result });
});
app.post("/api/daily/check", dailyLimiter, (req, res) => {
  res.json(daily.check(req.body?.word, req.body?.used));
});
app.post("/api/daily/submit", dailyLimiter, (req, res) => {
  res.json(daily.submit({ deviceId: req.body?.deviceId, name: req.body?.name, words: req.body?.words }));
});
app.get("/api/daily/leaderboard", dailyLimiter, (req, res) => {
  res.json({ ok: true, ...daily.leaderboard(undefined, req.query.device ? String(req.query.device) : null) });
});

// ---- Challenges: a fresh puzzle shared by link (/m/ABC123) ----
const challengeCreateLimiter = rateLimit({ windowMs: 60_000, max: 10 });
app.post("/api/challenge", challengeCreateLimiter, (req, res) => {
  res.json(challenges.create({ deviceId: req.body?.deviceId, name: req.body?.name }));
});
app.get("/api/challenge/:id", dailyLimiter, (req, res) => {
  res.json(challenges.get(req.params.id, req.query.device ? String(req.query.device) : null));
});
app.post("/api/challenge/:id/check", dailyLimiter, (req, res) => {
  res.json(challenges.check(req.params.id, req.body?.word, req.body?.used));
});
app.post("/api/challenge/:id/submit", dailyLimiter, (req, res) => {
  res.json(challenges.submit(req.params.id, { deviceId: req.body?.deviceId, name: req.body?.name, words: req.body?.words }));
});

// Serve client if built/present (Faz 3 will populate this).
if (fs.existsSync(CLIENT_DIR)) {
  app.use(express.static(CLIENT_DIR));
  app.use("/shared", express.static(SHARED_DIR));
  app.get("/{*splat}", (req, res, next) => {
    if (req.path.startsWith("/socket.io")) return next();
    res.sendFile(path.join(CLIENT_DIR, "index.html"));
  });
}

const server = http.createServer(app);
const io = new Server(server, {
  // Game messages are tiny; refuse large payloads outright (default is 1 MB).
  maxHttpBufferSize: 16 * 1024,
  cors: {
    origin: CORS_ORIGIN,
    methods: ["GET", "POST"],
  },
});

// ROUND_SECONDS (testing): when set, forces this round length for every room and
// overrides the 20–40 s choice sent by clients. Unset: clients choose within 20–40 s.
const forcedRoundSeconds = Number(process.env.ROUND_SECONDS);
const forceRoundSeconds = Number.isFinite(forcedRoundSeconds) && forcedRoundSeconds > 0 ? forcedRoundSeconds : null;
if (forceRoundSeconds) console.log(`[server] ROUND_SECONDS=${forceRoundSeconds} forced for all rooms`);
const rooms = new RoomManager({ io, dictionary, commonness: lexicon.commonness, lemmaOf: lexicon.lemmaOf, nameFilter, rules: DEFAULT_RULES, forceRoundSeconds });

function ack(cb, payload) {
  if (typeof cb === "function") cb(payload);
}

io.on("connection", (socket) => {
  console.log(`[ws] connected ${socket.id}`);

  socket.on(EVENTS.ROOM_CREATE, (payload = {}, cb) => {
    try {
      const result = rooms.createRoom(socket, payload);
      ack(cb, result);
    } catch (err) {
      console.error("[room:create] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on(EVENTS.ROOM_JOIN, (payload = {}, cb) => {
    try {
      const result = rooms.joinRoom(socket, payload);
      ack(cb, result);
    } catch (err) {
      console.error("[room:join] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on(EVENTS.ROOM_READY, (payload = {}, cb) => {
    try {
      const result = rooms.setReady(socket, payload);
      ack(cb, result);
    } catch (err) {
      console.error("[room:ready] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on(EVENTS.GAME_START, (_payload = {}, cb) => {
    try {
      const result = rooms.startGame(socket);
      ack(cb, result);
    } catch (err) {
      console.error("[game:start] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on(EVENTS.GAME_START_BOTS, (payload = {}, cb) => {
    try {
      const result = rooms.startWithBots(socket, payload);
      ack(cb, result);
    } catch (err) {
      console.error("[game:start-bots] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on(EVENTS.QUICK_JOIN, (payload = {}, cb) => {
    try {
      ack(cb, rooms.quickJoin(socket, payload));
    } catch (err) {
      console.error("[quick:join] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on(EVENTS.QUICK_LEAVE, (_payload = {}, cb) => {
    try {
      ack(cb, rooms.quickLeave(socket));
    } catch (err) {
      console.error("[quick:leave] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on(EVENTS.WORD_SUBMIT, (payload = {}, cb) => {
    try {
      const result = rooms.submitWord(socket, payload);
      // submitWord already emits word:result to the sender; ack carries same info for callers using ack.
      ack(cb, result);
    } catch (err) {
      console.error("[word:submit] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on(EVENTS.ROOM_LEAVE, (_payload = {}, cb) => {
    try {
      const result = rooms.leaveRoom(socket, { silent: false });
      ack(cb, result);
    } catch (err) {
      console.error("[room:leave] error", err);
      ack(cb, { ok: false, error: "SERVER_ERROR" });
    }
  });

  socket.on("disconnect", (reason) => {
    console.log(`[ws] disconnected ${socket.id} (${reason})`);
    try {
      rooms.handleDisconnect(socket);
    } catch (err) {
      console.error("[disconnect] error", err);
    }
  });
});

// Persist daily and challenge results on shutdown.
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    try { daily.flush(); } catch (err) { console.error("[daily] flush failed", err); }
    try { challenges.flush(); } catch (err) { console.error("[challenge] flush failed", err); }
    process.exit(0);
  });
}

server.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
});
