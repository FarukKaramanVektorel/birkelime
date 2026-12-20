import { EVENTS, ROOM_STATUS } from "../../shared/protocol.mjs";
import { DEFAULT_RULES, clampRoundSeconds } from "../../shared/rules.mjs";
import { validateSubmission, REJECT_REASONS, canFormFromPool } from "./core/dictionary.mjs";
import { generateSolvablePool } from "./core/pool.mjs";

// Bot players are only added when the owner is alone in the lobby, so the game is
// playable solo: 1 human + 3 bots = 4 players (the room maximum).
const BOT_NAMES = ["Bot Ayşe", "Bot Mehmet", "Bot Zeynep", "Bot Can", "Bot Elif", "Bot Deniz"];
// Per-bot word targets per round (index = bot slot). Difficulty ramps across the three bots.
const BOT_PROFILES = [
  { minWords: 2, maxWords: 3 },
  { minWords: 3, maxWords: 4 },
  { minWords: 4, maxWords: 5 },
];
const BOT_MIN_SUBMIT_GAP_MS = 320; // safely above the 250ms human rate limit

function makeCode(len = 5) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous chars
  let out = "";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function nowIso() {
  return new Date().toISOString();
}

function publicPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    ready: p.ready,
    connected: p.connected,
    totalScore: p.totalScore,
    isBot: !!p.isBot,
    isOwner: false, // filled by room serializer
  };
}

export class RoomManager {
  constructor({ io, dictionary, rules = DEFAULT_RULES }) {
    this.io = io;
    this.dictionary = dictionary;
    this.rules = { ...DEFAULT_RULES, ...rules };
    this.rooms = new Map(); // code -> room
    this.socketIndex = new Map(); // socketId -> {code, playerId}
  }

  _emitRoomState(code) {
    const room = this.rooms.get(code);
    if (!room) return;
    this.io.to(code).emit(EVENTS.ROOM_STATE, this._serializeRoom(room));
  }

  _serializeRoom(room) {
    return {
      code: room.code,
      status: room.status,
      rules: {
        minPlayers: room.rules.minPlayers,
        maxPlayers: room.rules.maxPlayers,
        rounds: room.rules.rounds,
        roundSeconds: room.rules.roundSeconds,
        poolSize: room.rules.poolSize,
        jokerCount: room.rules.jokerCount,
        minWordLength: room.rules.minWordLength,
      },
      roundIndex: room.roundIndex,
      totalRounds: room.rules.rounds,
      ownerId: room.ownerId,
      players: [...room.players.values()].map((p) => ({
        ...publicPlayer(p),
        isOwner: p.id === room.ownerId,
      })),
      currentRound: room.round
        ? {
            roundId: room.round.roundId,
            index: room.round.index,
            letters: room.round.letters,
            jokerCount: room.round.jokerCount,
            startedAtUtc: room.round.startedAtUtc,
            endsAtUtc: room.round.endsAtUtc,
          }
        : null,
    };
  }

  _getRoomBySocket(socketId) {
    const ref = this.socketIndex.get(socketId);
    if (!ref) return null;
    const room = this.rooms.get(ref.code);
    if (!room) return null;
    const player = room.players.get(ref.playerId);
    if (!player) return null;
    return { room, player, ref };
  }

  createRoom(socket, { name, roundSeconds } = {}) {
    const playerName = this._cleanName(name);
    if (!playerName) return { ok: false, error: "NAME_REQUIRED" };

    // Leave previous room if any.
    this.leaveRoom(socket, { silent: true });

    let code;
    do {
      code = makeCode();
    } while (this.rooms.has(code));

    const playerId = this._newPlayerId();
    const player = {
      id: playerId,
      name: playerName,
      ready: true, // owner is ready by default
      connected: true,
      socketId: socket.id,
      totalScore: 0,
      isBot: false,
    };

    const room = {
      code,
      ownerId: playerId,
      status: ROOM_STATUS.LOBBY,
      rules: { ...this.rules, roundSeconds: clampRoundSeconds(roundSeconds, this.rules.roundSeconds) },
      players: new Map([[playerId, player]]),
      round: null,
      roundIndex: 0,
      history: [],
      roundTimer: null,
      botTimers: [],
    };

    this.rooms.set(code, room);
    this.socketIndex.set(socket.id, { code, playerId });
    socket.join(code);
    this._emitRoomState(code);
    return { ok: true, room: this._serializeRoom(room), playerId };
  }

  joinRoom(socket, { code, name }) {
    const roomCode = String(code || "").trim().toUpperCase();
    const room = this.rooms.get(roomCode);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };
    // Mid-round join not supported in MVP; reconnect of an existing disconnected player is handled below.

    const playerName = this._cleanName(name);
    if (!playerName) return { ok: false, error: "NAME_REQUIRED" };

    // Reconnect: same name in room that is disconnected (bots never reconnect).
    const existing = [...room.players.values()].find(
      (p) => !p.isBot && p.name.toLocaleLowerCase("tr") === playerName.toLocaleLowerCase("tr")
    );
    if (existing) {
      if (existing.connected) {
        return { ok: false, error: "NAME_TAKEN" };
      }
      // Reconnect existing player
      this.leaveRoom(socket, { silent: true });
      existing.connected = true;
      existing.socketId = socket.id;
      this.socketIndex.set(socket.id, { code: roomCode, playerId: existing.id });
      socket.join(roomCode);
      this._emitRoomState(roomCode);
      // If a round is active, also send current round to the reconnecting socket.
      if (room.status === ROOM_STATUS.IN_ROUND && room.round) {
        socket.emit(EVENTS.ROUND_START, this._roundPayload(room));
      }
      return { ok: true, room: this._serializeRoom(room), playerId: existing.id, reconnected: true };
    }

    if (room.status !== ROOM_STATUS.LOBBY) {
      return { ok: false, error: "GAME_ALREADY_STARTED" };
    }
    if (room.players.size >= room.rules.maxPlayers) {
      return { ok: false, error: "ROOM_FULL" };
    }

    this.leaveRoom(socket, { silent: true });
    const playerId = this._newPlayerId();
    const player = {
      id: playerId,
      name: playerName,
      ready: false,
      connected: true,
      socketId: socket.id,
      totalScore: 0,
      isBot: false,
    };
    room.players.set(playerId, player);
    this.socketIndex.set(socket.id, { code: roomCode, playerId });
    socket.join(roomCode);
    this._emitRoomState(roomCode);
    return { ok: true, room: this._serializeRoom(room), playerId };
  }

  setReady(socket, { ready }) {
    const ctx = this._getRoomBySocket(socket.id);
    if (!ctx) return { ok: false, error: "NOT_IN_ROOM" };
    const { room, player } = ctx;
    if (room.status !== ROOM_STATUS.LOBBY && room.status !== ROOM_STATUS.ROUND_END) {
      return { ok: false, error: "INVALID_STATE" };
    }
    player.ready = !!ready;
    this._emitRoomState(room.code);
    return { ok: true };
  }

  leaveRoom(socket, { silent = false } = {}) {
    const ref = this.socketIndex.get(socket.id);
    if (!ref) return { ok: false, error: "NOT_IN_ROOM" };
    const room = this.rooms.get(ref.code);
    this.socketIndex.delete(socket.id);
    socket.leave(ref.code);

    if (!room) return { ok: true };

    const player = room.players.get(ref.playerId);
    if (!player) return { ok: true };

    if (room.status === ROOM_STATUS.LOBBY) {
      // In lobby, remove player completely.
      room.players.delete(ref.playerId);
      if (room.ownerId === ref.playerId) {
        const next = [...room.players.values()].find((p) => !p.isBot);
        room.ownerId = next ? next.id : null;
        if (next) next.ready = true;
      }
      if (room.players.size === 0) {
        this._clearRoundTimer(room);
        this.rooms.delete(room.code);
        return { ok: true };
      }
    } else {
      // During/after game, mark disconnected (allow reconnect by name).
      player.connected = false;
      player.socketId = null;
      // Bots never keep a room alive; clean up when no connected human remains.
      const anyConnectedHuman = [...room.players.values()].some((p) => p.connected && !p.isBot);
      if (!anyConnectedHuman) {
        this._clearRoundTimer(room);
        this.rooms.delete(room.code);
        return { ok: true };
      }
      // If owner disconnected, transfer ownership to a connected human.
      if (room.ownerId === ref.playerId) {
        const next = [...room.players.values()].find((p) => p.connected && !p.isBot);
        if (next) room.ownerId = next.id;
      }
    }

    if (!silent) this._emitRoomState(room.code);
    return { ok: true };
  }

  handleDisconnect(socket) {
    // Treat as leave (marks disconnected during game).
    const ref = this.socketIndex.get(socket.id);
    if (!ref) return;
    const room = this.rooms.get(ref.code);
    if (!room) {
      this.socketIndex.delete(socket.id);
      return;
    }
    // For lobby: full remove. For game: mark disconnected.
    this.leaveRoom(socket, { silent: false });
  }

  startGame(socket) {
    const ctx = this._getRoomBySocket(socket.id);
    if (!ctx) return { ok: false, error: "NOT_IN_ROOM" };
    const { room, player } = ctx;
    if (room.ownerId !== player.id) return { ok: false, error: "NOT_OWNER" };
    if (room.status === ROOM_STATUS.IN_ROUND) return { ok: false, error: "ROUND_ALREADY_RUNNING" };
    if (room.status === ROOM_STATUS.GAME_END) return { ok: false, error: "GAME_ALREADY_ENDED" };

    const connectedPlayers = [...room.players.values()].filter((p) => p.connected);
    if (connectedPlayers.length < room.rules.minPlayers) return { ok: false, error: "NOT_ENOUGH_PLAYERS" };
    const allReady = connectedPlayers.every((p) => p.ready);
    if (!allReady) return { ok: false, error: "PLAYERS_NOT_READY" };

    if (room.roundIndex >= room.rules.rounds) return { ok: false, error: "NO_ROUNDS_LEFT" };

    this._startRound(room);
    return { ok: true };
  }

  /**
   * Solo mode: when the owner is the only player in the lobby, fill the room with
   * 3 bots and start the game immediately.
   */
  startWithBots(socket, { botCount = 3 } = {}) {
    const ctx = this._getRoomBySocket(socket.id);
    if (!ctx) return { ok: false, error: "NOT_IN_ROOM" };
    const { room, player } = ctx;
    if (room.ownerId !== player.id) return { ok: false, error: "NOT_OWNER" };
    if (room.status !== ROOM_STATUS.LOBBY) return { ok: false, error: "INVALID_STATE" };
    if (room.players.size > 1) return { ok: false, error: "OTHER_PLAYERS_PRESENT" };

    const free = room.rules.maxPlayers - room.players.size;
    const count = Math.max(0, Math.min(Number(botCount) || 3, 3, free));
    if (room.players.size + count < room.rules.minPlayers) return { ok: false, error: "ROOM_FULL" };

    const taken = new Set([...room.players.values()].map((p) => p.name.toLocaleLowerCase("tr")));
    const names = BOT_NAMES.filter((n) => !taken.has(n.toLocaleLowerCase("tr")));
    for (let i = 0; i < count; i++) {
      const id = this._newPlayerId("b");
      room.players.set(id, {
        id,
        name: names[i] || `Bot ${i + 1}`,
        ready: true,
        connected: true,
        socketId: null,
        totalScore: 0,
        isBot: true,
        botProfile: BOT_PROFILES[i % BOT_PROFILES.length],
      });
    }
    player.ready = true;
    this._emitRoomState(room.code);
    this._startRound(room);
    return { ok: true, botCount: count };
  }

  _startRound(room) {
    this._clearRoundTimer(room);
    room.roundIndex += 1;
    const roundId = `${room.code}-R${room.roundIndex}-${Date.now()}`;
    const { letters, jokerCount } = generateSolvablePool({
      size: room.rules.poolSize,
      jokerCount: room.rules.jokerCount,
      dictionary: this.dictionary,
      minWordLength: room.rules.minWordLength,
      minSolvable: 5,
    });
    const startedAt = Date.now();
    const endsAt = startedAt + room.rules.roundSeconds * 1000;
    room.round = {
      roundId,
      index: room.roundIndex,
      letters,
      jokerCount,
      startedAtUtc: new Date(startedAt).toISOString(),
      endsAtUtc: new Date(endsAt).toISOString(),
      closed: false,
      usedByPlayer: new Map(), // playerId -> Set(normalized)
      wordsByPlayer: new Map(), // playerId -> [{word, normalized, points, accepted, reason}]
      scoreByPlayer: new Map(), // playerId -> number
    };
    // init per-player containers
    for (const p of room.players.values()) {
      room.round.usedByPlayer.set(p.id, new Set());
      room.round.wordsByPlayer.set(p.id, []);
      room.round.scoreByPlayer.set(p.id, 0);
    }

    room.status = ROOM_STATUS.IN_ROUND;
    this.io.to(room.code).emit(EVENTS.ROUND_START, this._roundPayload(room));
    this._emitRoomState(room.code);

    const ms = Math.max(0, endsAt - Date.now());
    room.roundTimer = setTimeout(() => this._endRound(room.code, roundId), ms);

    this._scheduleBotSubmissions(room, roundId, startedAt, endsAt);
  }

  /**
   * Plan each bot's words for the round and submit them through the normal
   * validation/scoring path at human-like random times inside the round window.
   */
  _scheduleBotSubmissions(room, roundId, startedAt, endsAt) {
    const bots = [...room.players.values()].filter((p) => p.isBot);
    if (bots.length === 0) return;

    const candidates = [];
    for (const w of this.dictionary) {
      if (w.length < room.rules.minWordLength || w.length > room.rules.maxWordLength) continue;
      if (canFormFromPool(w, room.round.letters, room.round.jokerCount)) candidates.push(w);
    }
    if (candidates.length === 0) return;

    const duration = Math.max(0, endsAt - startedAt);
    const windowStart = startedAt + duration * 0.12;
    const windowEnd = startedAt + duration * 0.88;
    const span = Math.max(0, windowEnd - windowStart);

    for (const bot of bots) {
      const profile = bot.botProfile || { minWords: 2, maxWords: 3 };
      const wanted = Math.min(
        candidates.length,
        profile.minWords + Math.floor(Math.random() * (profile.maxWords - profile.minWords + 1))
      );
      // Shuffle so bots don't all pick the same words; cap by what fits the timing window.
      const shuffled = candidates.slice();
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const maxFit = Math.max(1, Math.floor(span / BOT_MIN_SUBMIT_GAP_MS) + 1);
      const count = Math.min(wanted, maxFit);
      const chosen = shuffled.slice(0, count);

      let last = -Infinity;
      for (let i = 0; i < count; i++) {
        const slotStart = windowStart + (span * i) / count;
        const slotEnd = windowStart + (span * (i + 1)) / count;
        let at = slotStart + Math.random() * (slotEnd - slotStart) * 0.8;
        at = Math.max(at, last + BOT_MIN_SUBMIT_GAP_MS);
        if (at > windowEnd && i < count - 1) at = Math.max(slotStart, last + BOT_MIN_SUBMIT_GAP_MS);
        last = at;
        const delay = Math.max(0, at - Date.now());
        const word = chosen[i];
        const timer = setTimeout(() => {
          const live = this.rooms.get(room.code);
          if (!live || live !== room) return;
          if (!room.round || room.round.roundId !== roundId || room.round.closed) return;
          this._applySubmission(room, bot, roundId, word);
        }, delay);
        room.botTimers.push(timer);
      }
    }
  }

  _roundPayload(room) {
    return {
      code: room.code,
      roundId: room.round.roundId,
      roundIndex: room.round.index,
      totalRounds: room.rules.rounds,
      letters: room.round.letters,
      jokerCount: room.round.jokerCount,
      startedAtUtc: room.round.startedAtUtc,
      endsAtUtc: room.round.endsAtUtc,
      durationSeconds: room.rules.roundSeconds,
    };
  }

  submitWord(socket, { roundId, word }) {
    const ctx = this._getRoomBySocket(socket.id);
    if (!ctx) return { ok: false, error: "NOT_IN_ROOM" };
    const { room, player } = ctx;

    // Simple per-socket rate limit (spam guard)
    const now = Date.now();
    if (player._lastSubmitAt && now - player._lastSubmitAt < 250) {
      return this._wordResult(socket, { ok: false, reason: "RATE_LIMIT", word: String(word || ""), points: 0, totalScore: this._playerRoundScore(room, player.id), roundId });
    }
    player._lastSubmitAt = now;

    const payload = this._applySubmission(room, player, roundId, word);
    return this._wordResult(socket, payload);
  }

  /**
   * Shared validation/scoring for humans and bots. Does not touch sockets or rate limits.
   */
  _applySubmission(room, player, roundId, word) {
    const now = Date.now();
    const rawWord = String(word || "");
    const currentRoundId = room.round?.roundId ?? roundId;

    if (room.status !== ROOM_STATUS.IN_ROUND || !room.round) {
      return { ok: false, reason: REJECT_REASONS.ROUND_CLOSED, word: rawWord, points: 0, totalScore: this._playerRoundScore(room, player.id), roundId: currentRoundId };
    }
    if (roundId !== room.round.roundId) {
      return { ok: false, reason: REJECT_REASONS.ROUND_CLOSED, word: rawWord, points: 0, totalScore: this._playerRoundScore(room, player.id), roundId: currentRoundId };
    }

    // Server-authoritative time check
    const endsAt = Date.parse(room.round.endsAtUtc);
    const roundClosed = room.round.closed || now >= endsAt;

    const usedWords = room.round.usedByPlayer.get(player.id) || new Set();
    const result = validateSubmission({
      word,
      dictionary: this.dictionary,
      poolLetters: room.round.letters,
      usedWords,
      jokerCount: room.round.jokerCount,
      rules: room.rules,
      roundClosed,
    });

    if (result.ok) {
      usedWords.add(result.normalized);
      room.round.usedByPlayer.set(player.id, usedWords);
      const prev = room.round.scoreByPlayer.get(player.id) || 0;
      room.round.scoreByPlayer.set(player.id, prev + result.points);
      const list = room.round.wordsByPlayer.get(player.id) || [];
      list.push({ word: result.normalized, points: result.points, accepted: true, reason: null });
      room.round.wordsByPlayer.set(player.id, list);
    } else if (!roundClosed) {
      // record rejected attempt (optional, but useful for UI)
      const list = room.round.wordsByPlayer.get(player.id) || [];
      list.push({ word: result.normalized || rawWord, points: 0, accepted: false, reason: result.reason });
      room.round.wordsByPlayer.set(player.id, list);
    }

    return {
      ok: result.ok,
      reason: result.reason,
      word: result.normalized || rawWord,
      points: result.points,
      totalScore: this._playerRoundScore(room, player.id),
      roundId: room.round.roundId,
    };
  }

  _playerRoundScore(room, playerId) {
    if (!room.round) return 0;
    return room.round.scoreByPlayer.get(playerId) || 0;
  }

  _wordResult(socket, payload) {
    const message = {
      type: EVENTS.WORD_RESULT,
      ...payload,
      serverTime: nowIso(),
    };
    socket.emit(EVENTS.WORD_RESULT, message);
    return message;
  }

  _endRound(code, roundId) {
    const room = this.rooms.get(code);
    if (!room || !room.round) return;
    if (room.round.roundId !== roundId) return; // stale timer
    if (room.round.closed) return;
    room.round.closed = true;
    this._clearRoundTimer(room);

    // Apply round scores to totals
    for (const p of room.players.values()) {
      const roundScore = room.round.scoreByPlayer.get(p.id) || 0;
      p.totalScore += roundScore;
      p.ready = !!p.isBot; // bots are always ready for the next round; humans must confirm
    }
    // Owner stays "ready" convenience? no, keep explicit.

    const roundSummary = this._buildRoundSummary(room);
    room.history.push(roundSummary);

    const isLast = room.roundIndex >= room.rules.rounds;
    room.status = isLast ? ROOM_STATUS.GAME_END : ROOM_STATUS.ROUND_END;

    this.io.to(room.code).emit(EVENTS.ROUND_END, roundSummary);
    this._emitRoomState(room.code);

    if (isLast) {
      this.io.to(room.code).emit(EVENTS.GAME_OVER, this._buildGameOver(room));
      // keep room for a bit? For MVP leave it; owner can create new room.
    }
  }

  _buildRoundSummary(room) {
    const players = [...room.players.values()].map((p) => {
      const words = (room.round.wordsByPlayer.get(p.id) || []).map((w) => ({ ...w }));
      const roundScore = room.round.scoreByPlayer.get(p.id) || 0;
      const acceptedWords = words.filter((w) => w.accepted);
      return {
        playerId: p.id,
        name: p.name,
        roundScore,
        totalScore: p.totalScore,
        acceptedCount: acceptedWords.length,
        words,
      };
    });
    // sort by round score desc then total
    players.sort((a, b) => b.roundScore - a.roundScore || b.totalScore - a.totalScore);

    return {
      code: room.code,
      roundId: room.round.roundId,
      roundIndex: room.round.index,
      totalRounds: room.rules.rounds,
      letters: room.round.letters,
      jokerCount: room.round.jokerCount,
      startedAtUtc: room.round.startedAtUtc,
      endedAtUtc: nowIso(),
      players,
    };
  }

  _buildGameOver(room) {
    const standings = [...room.players.values()]
      .map((p) => ({
        playerId: p.id,
        name: p.name,
        totalScore: p.totalScore,
      }))
      .sort((a, b) => b.totalScore - a.totalScore);
    return {
      code: room.code,
      totalRounds: room.rules.rounds,
      standings,
      winner: standings[0] || null,
      history: room.history,
    };
  }

  _clearRoundTimer(room) {
    if (room.roundTimer) {
      clearTimeout(room.roundTimer);
      room.roundTimer = null;
    }
    if (room.botTimers?.length) {
      for (const t of room.botTimers) clearTimeout(t);
      room.botTimers = [];
    }
  }

  _cleanName(name) {
    const n = String(name || "").trim().replace(/\s+/g, " ").slice(0, 24);
    return n;
  }

  _newPlayerId(prefix = "p") {
    return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
  }
}
