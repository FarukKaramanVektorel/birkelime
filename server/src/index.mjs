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
import { loadDictionaryFromFile, loadBlacklistFromText, applyBlacklist } from "./core/dictionary.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const WORDS_PATH = path.join(ROOT, "data", "words_tr.txt");
const BLACKLIST_PATH = path.join(ROOT, "data", "blacklist.txt");
const CLIENT_DIR = path.join(ROOT, "client");
const SHARED_DIR = path.join(ROOT, "shared"); // client-safe modules (protocol, rules)

const PORT = Number(process.env.PORT || 3000);

function loadDictionary() {
  if (!fs.existsSync(WORDS_PATH)) {
    console.error(`[server] Word list not found: ${WORDS_PATH}`);
    console.error("[server] Run: node scripts/build-wordlist.mjs");
    process.exit(1);
  }
  const dict = loadDictionaryFromFile(fs, WORDS_PATH);
  // Apply the blacklist at load time too, so editing blacklist.txt takes effect
  // without regenerating words_tr.txt (whose raw source is not in the repo).
  if (fs.existsSync(BLACKLIST_PATH)) {
    const removed = applyBlacklist(dict, loadBlacklistFromText(fs.readFileSync(BLACKLIST_PATH, "utf8")));
    if (removed) console.log(`[server] Blacklist removed ${removed} words`);
  }
  console.log(`[server] Loaded dictionary: ${dict.size} words`);
  return dict;
}

const dictionary = loadDictionary();

// CORS_ORIGIN: comma-separated list of allowed web origins (default: any).
// Native mobile clients are not subject to CORS.
const CORS_ORIGIN = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean)
  : "*";

const app = express();
app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ ok: true, words: dictionary.size, now: new Date().toISOString() });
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
const rooms = new RoomManager({ io, dictionary, rules: DEFAULT_RULES, forceRoundSeconds });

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

server.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
});
