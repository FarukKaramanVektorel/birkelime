import { EVENTS, ROOM_STATUS } from "../../shared/protocol.mjs";
import { DEFAULT_RULES, clampRoundSeconds } from "../../shared/rules.mjs";
import { validateSubmission, REJECT_REASONS, canFormFromPool } from "./core/dictionary.mjs";
import { generateSolvablePool } from "./core/pool.mjs";
import { randomBytes } from "node:crypto";

// Input limits (memory/broadcast abuse guard).
const MAX_RAW_WORD_CHARS = 32; // anything longer is rejected without being stored
const MAX_RECORDED_REJECTS_PER_ROUND = 30; // rejected attempts kept per player per round

// Lifecycle timings.
const LOBBY_RECONNECT_GRACE_MS = 30_000; // a dropped lobby player keeps the seat this long
const NEXT_ROUND_AUTO_MS = 30_000; // ROUND_END -> next round starts automatically
const SWEEP_INTERVAL_MS = 60_000;
const GAME_END_TTL_MS = 10 * 60_000; // finished rooms are dropped after this
const IDLE_ROOM_TTL_MS = 60 * 60_000; // rooms with no activity are dropped after this

// Bot players are only added when the owner is alone in the lobby, so the game is
// playable solo: 1 human + 3 bots = 4 players (the room maximum).
const BOT_NAMES = ["Bot Ayşe", "Bot Mehmet", "Bot Zeynep", "Bot Can", "Bot Elif", "Bot Deniz", "Bot Ece", "Bot Emre", "Bot Selin", "Bot Burak", "Bot Defne", "Bot Kaan"];
// Per-bot word targets per round (index = bot slot). Difficulty ramps across the three bots.
// vocab: a bot only knows the N most common words that fit the pool; maxLen caps word length.
// Bots therefore play everyday words like people do, not obscure dictionary entries.
const BOT_PROFILES = [
  { minWords: 2, maxWords: 3, vocab: 25, maxLen: 5 },
  { minWords: 2, maxWords: 4, vocab: 50, maxLen: 6 },
  { minWords: 3, maxWords: 4, vocab: 60, maxLen: 5 }, // ~44 points over 3 rounds on average
];
// Quick match: wait this long for other people, then fill the table with bots.
const QUICK_WAIT_MS = 8_000;
const QUICK_COUNTDOWN_MS = 3_000; // "get ready" pause before the first round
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
  /**
   * @param {object} opts
   * @param {number|null} [opts.forceRoundSeconds] - testing override: every room uses this
   *   round length, ignoring the client's 20–40 s choice.
   */
  constructor({ io, dictionary, commonness = new Map(), lemmaOf = new Map(), nameFilter = (n) => n, rules = DEFAULT_RULES, forceRoundSeconds = null }) {
    this.forceRoundSeconds = forceRoundSeconds;
    this.io = io;
    this.dictionary = dictionary;
    // word -> usage count. Pools are judged by how many *common* words they allow, and bots
    // pick from common words. Without frequency data everything falls back to the dictionary.
    this.commonness = commonness;
    this.lemmaOf = lemmaOf; // inflected form -> dictionary lemma (for meaning links)
    this.nameFilter = nameFilter; // replaces offensive player names
    this.commonWords = new Set([...commonness.keys()].filter((w) => dictionary.has(w)));
    this.rules = { ...DEFAULT_RULES, ...rules };
    this.rooms = new Map(); // code -> room
    this.socketIndex = new Map(); // socketId -> {code, playerId}
    this.quickQueue = []; // [{ socket, name, at }]
    this.quickTimer = null;
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  /** Drop finished and long-idle rooms so memory does not grow forever. */
  sweep(now = Date.now()) {
    for (const room of [...this.rooms.values()]) {
      const finishedExpired = room.status === ROOM_STATUS.GAME_END && now - (room.endedAt || now) >= GAME_END_TTL_MS;
      const idleExpired = now - (room.lastActivityAt || now) >= IDLE_ROOM_TTL_MS;
      if (finishedExpired || idleExpired) this._destroyRoom(room);
    }
  }

  dispose() {
    clearInterval(this.sweepTimer);
    clearTimeout(this.quickTimer);
    this.quickQueue = [];
    for (const room of [...this.rooms.values()]) this._destroyRoom(room);
  }

  _destroyRoom(room) {
    this._clearRoundTimer(room);
    this._clearNextRoundTimer(room);
    if (room.startTimer) clearTimeout(room.startTimer);
    if (room.abandonTimer) clearTimeout(room.abandonTimer);
    room.abandonTimer = null;
    for (const p of room.players.values()) {
      if (p.removeTimer) clearTimeout(p.removeTimer);
      if (p.socketId) {
        this.socketIndex.delete(p.socketId);
        this.io.sockets?.sockets?.get(p.socketId)?.leave(room.code);
      }
    }
    this.rooms.delete(room.code);
  }

  _touch(room) {
    room.lastActivityAt = Date.now();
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
        poolVowels: room.rules.poolVowels,
        poolConsonants: room.rules.poolConsonants,
        jokerCount: room.rules.jokerCount,
        minWordLength: room.rules.minWordLength,
      },
      roundIndex: room.roundIndex,
      totalRounds: room.rules.rounds,
      nextRoundAtUtc: room.nextRoundAt ? new Date(room.nextRoundAt).toISOString() : null,
      startsAtUtc: room.startsAt ? new Date(room.startsAt).toISOString() : null,
      quick: !!room.quick,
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
    this.leaveRoom(socket, { explicit: true });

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
      token: this._newToken(),
      removeTimer: null,
    };

    const room = {
      lastActivityAt: Date.now(),
      endedAt: null,
      nextRoundAt: null,
      nextRoundTimer: null,
      code,
      ownerId: playerId,
      status: ROOM_STATUS.LOBBY,
      rules: {
        ...this.rules,
        roundSeconds: this.forceRoundSeconds ?? clampRoundSeconds(roundSeconds, clampRoundSeconds(this.rules.roundSeconds)),
      },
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
    return { ok: true, room: this._serializeRoom(room), playerId, token: player.token };
  }

  joinRoom(socket, { code, name, token } = {}) {
    const roomCode = String(code || "").trim().toUpperCase();
    const room = this.rooms.get(roomCode);
    if (!room) return { ok: false, error: "ROOM_NOT_FOUND" };

    // Reconnect: only with the secret token handed out on create/join. A name alone is
    // never enough, otherwise anyone knowing the code could take over a dropped seat.
    if (token) {
      const existing = [...room.players.values()].find((p) => !p.isBot && p.token === String(token));
      if (!existing) return { ok: false, error: "SESSION_EXPIRED" };
      return this._reattach(socket, room, existing);
    }

    const playerName = this._cleanName(name);
    if (!playerName) return { ok: false, error: "NAME_REQUIRED" };

    const sameName = [...room.players.values()].some(
      (p) => p.name.toLocaleLowerCase("tr") === playerName.toLocaleLowerCase("tr")
    );
    if (sameName) return { ok: false, error: "NAME_TAKEN" };

    if (room.status !== ROOM_STATUS.LOBBY) {
      return { ok: false, error: "GAME_ALREADY_STARTED" };
    }
    if (room.players.size >= room.rules.maxPlayers) {
      return { ok: false, error: "ROOM_FULL" };
    }

    this.leaveRoom(socket, { explicit: true });
    const playerId = this._newPlayerId();
    const player = {
      id: playerId,
      name: playerName,
      ready: false,
      connected: true,
      socketId: socket.id,
      totalScore: 0,
      isBot: false,
      token: this._newToken(),
      removeTimer: null,
    };
    room.players.set(playerId, player);
    this.socketIndex.set(socket.id, { code: roomCode, playerId });
    socket.join(roomCode);
    this._touch(room);
    this._emitRoomState(roomCode);
    return { ok: true, room: this._serializeRoom(room), playerId, token: player.token };
  }

  /**
   * Bind a (new) socket to an existing player seat. If the seat is still held by
   * another socket (e.g. a stale tab), that socket is detached first.
   * The ack carries everything the client needs to restore the current screen,
   * so no separate round:start is emitted (it would race with the ack).
   */
  _reattach(socket, room, player) {
    if (player.socketId === socket.id) {
      // Same socket asking again: just resend the snapshot.
      return this._joinSnapshot(room, player, true);
    }
    // Detach this socket from any other room first.
    const prevRef = this.socketIndex.get(socket.id);
    if (prevRef && !(prevRef.code === room.code && prevRef.playerId === player.id)) {
      this.leaveRoom(socket, { silent: false, explicit: true });
      if (this.rooms.get(room.code) !== room || room.players.get(player.id) !== player) {
        return { ok: false, error: "SESSION_EXPIRED" };
      }
    }
    if (room.abandonTimer) {
      clearTimeout(room.abandonTimer);
      room.abandonTimer = null;
    }
    if (player.socketId) {
      this.socketIndex.delete(player.socketId);
      this.io.sockets?.sockets?.get(player.socketId)?.leave(room.code);
    }
    if (player.removeTimer) {
      clearTimeout(player.removeTimer);
      player.removeTimer = null;
    }
    player.connected = true;
    player.socketId = socket.id;
    this.socketIndex.set(socket.id, { code: room.code, playerId: player.id });
    socket.join(room.code);
    if (!room.ownerId || !room.players.get(room.ownerId)?.connected) {
      room.ownerId = player.id;
      if (room.status === ROOM_STATUS.LOBBY) player.ready = true;
    }
    this._touch(room);
    this._emitRoomState(room.code);
    return this._joinSnapshot(room, player, true);
  }

  _joinSnapshot(room, player, reconnected) {
    const snapshot = {
      ok: true,
      room: this._serializeRoom(room),
      playerId: player.id,
      token: player.token,
      reconnected,
      round: null,
      myWords: [],
      myScore: 0,
      lastRound: room.history[room.history.length - 1] || null,
      gameOver: room.status === ROOM_STATUS.GAME_END ? this._buildGameOver(room) : null,
    };
    if (room.status === ROOM_STATUS.IN_ROUND && room.round) {
      snapshot.round = this._roundPayload(room);
      snapshot.myWords = (room.round.wordsByPlayer.get(player.id) || []).map((w) => ({ ...w }));
      snapshot.myScore = this._playerRoundScore(room, player.id);
    }
    return snapshot;
  }

  setReady(socket, { ready }) {
    const ctx = this._getRoomBySocket(socket.id);
    if (!ctx) return { ok: false, error: "NOT_IN_ROOM" };
    const { room, player } = ctx;
    if (room.status !== ROOM_STATUS.LOBBY && room.status !== ROOM_STATUS.ROUND_END) {
      return { ok: false, error: "INVALID_STATE" };
    }
    player.ready = !!ready;
    this._touch(room);
    this._emitRoomState(room.code);
    // Between rounds, once everyone still connected is ready there is nothing to wait for.
    if (room.status === ROOM_STATUS.ROUND_END && room.roundIndex < room.rules.rounds) {
      const connected = [...room.players.values()].filter((p) => p.connected);
      if (connected.length && connected.every((p) => p.ready)) this._startRound(room);
    }
    return { ok: true };
  }

  /**
   * Detach a socket from its room.
   * - explicit (room:leave / joining another room): the seat is given up right away in the lobby.
   * - not explicit (network drop): the seat is kept so the client can come back with its token;
   *   in the lobby it is released after LOBBY_RECONNECT_GRACE_MS.
   */
  leaveRoom(socket, { silent = false, explicit = true } = {}) {
    const ref = this.socketIndex.get(socket.id);
    if (!ref) return { ok: false, error: "NOT_IN_ROOM" };
    const room = this.rooms.get(ref.code);
    this.socketIndex.delete(socket.id);
    socket.leave(ref.code);

    if (!room) return { ok: true };

    const player = room.players.get(ref.playerId);
    if (!player || player.socketId !== socket.id) return { ok: true }; // seat already taken over

    this._touch(room);
    player.connected = false;
    player.socketId = null;

    if (room.status === ROOM_STATUS.LOBBY) {
      if (explicit) {
        this._removeLobbyPlayer(room, player.id, { silent });
        return { ok: true };
      }
      if (player.removeTimer) clearTimeout(player.removeTimer);
      player.removeTimer = setTimeout(() => {
        player.removeTimer = null;
        const live = this.rooms.get(room.code);
        if (live !== room || player.connected) return;
        if (room.status === ROOM_STATUS.LOBBY) this._removeLobbyPlayer(room, player.id);
      }, LOBBY_RECONNECT_GRACE_MS);
      player.removeTimer.unref?.();
    }

    this._transferOwnerIfNeeded(room);

    // Bots never keep a room alive. With no connected human left, an explicit leave ends
    // the room now; a network drop gets a grace period to reconnect.
    const anyConnectedHuman = [...room.players.values()].some((p) => p.connected && !p.isBot);
    if (!anyConnectedHuman) {
      if (explicit) {
        this._destroyRoom(room);
        return { ok: true };
      }
      if (!room.abandonTimer) {
        room.abandonTimer = setTimeout(() => {
          room.abandonTimer = null;
          if (this.rooms.get(room.code) !== room) return;
          if (![...room.players.values()].some((p) => p.connected && !p.isBot)) this._destroyRoom(room);
        }, LOBBY_RECONNECT_GRACE_MS);
        room.abandonTimer.unref?.();
      }
    }

    if (!silent) this._emitRoomState(room.code);
    return { ok: true };
  }

  _removeLobbyPlayer(room, playerId, { silent = false } = {}) {
    const player = room.players.get(playerId);
    if (player?.removeTimer) clearTimeout(player.removeTimer);
    room.players.delete(playerId);
    const humans = [...room.players.values()].filter((p) => !p.isBot);
    if (humans.length === 0) {
      this._destroyRoom(room);
      return;
    }
    if (room.ownerId === playerId) {
      const next = humans.find((p) => p.connected) || humans[0];
      room.ownerId = next.id;
      next.ready = true;
    }
    if (!silent) this._emitRoomState(room.code);
  }

  /** Hand ownership to a connected human when the owner is gone. */
  _transferOwnerIfNeeded(room) {
    const owner = room.players.get(room.ownerId);
    if (owner && owner.connected) return;
    const next = [...room.players.values()].find((p) => p.connected && !p.isBot);
    if (!next) return;
    room.ownerId = next.id;
    if (room.status === ROOM_STATUS.LOBBY) next.ready = true;
  }

  handleDisconnect(socket) {
    this._removeFromQueue(socket.id);
    // A network drop keeps the seat for reconnecting with the token.
    this.leaveRoom(socket, { silent: false, explicit: false });
  }

  startGame(socket) {
    const ctx = this._getRoomBySocket(socket.id);
    if (!ctx) return { ok: false, error: "NOT_IN_ROOM" };
    const { room, player } = ctx;
    if (room.ownerId !== player.id) return { ok: false, error: "NOT_OWNER" };
    if (room.status === ROOM_STATUS.IN_ROUND) return { ok: false, error: "ROUND_ALREADY_RUNNING" };
    if (room.status === ROOM_STATUS.GAME_END) return { ok: false, error: "GAME_ALREADY_ENDED" };

    const connectedPlayers = [...room.players.values()].filter((p) => p.connected);
    // The player minimum applies to starting a game; once it runs, the remaining players
    // may finish it even if someone dropped out.
    if (room.status === ROOM_STATUS.LOBBY && connectedPlayers.length < room.rules.minPlayers) {
      return { ok: false, error: "NOT_ENOUGH_PLAYERS" };
    }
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

    this._addBots(room, count);
    player.ready = true;
    this._emitRoomState(room.code);
    this._startRound(room);
    return { ok: true, botCount: count };
  }

  _addBots(room, count) {
    const taken = new Set([...room.players.values()].map((p) => p.name.toLocaleLowerCase("tr")));
    const names = BOT_NAMES.filter((n) => !taken.has(n.toLocaleLowerCase("tr")));
    for (let i = names.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [names[i], names[j]] = [names[j], names[i]];
    }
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
  }

  // ------------------------------------------------------------ quick match

  /**
   * Put the socket in the matchmaking queue. As soon as 4 people are waiting they get a
   * room together; otherwise, QUICK_WAIT_MS after the first one queued, everyone waiting
   * is seated and the free seats are filled with bots. The game starts after a short
   * countdown. Returns the join snapshot directly when this call completes a table.
   */
  quickJoin(socket, { name } = {}) {
    const playerName = this._cleanName(name);
    if (!playerName) return { ok: false, error: "NAME_REQUIRED" };
    if (this.quickQueue.some((q) => q.socket.id === socket.id)) return { ok: false, error: "ALREADY_QUEUED" };
    this.leaveRoom(socket, { explicit: true });
    this.quickQueue.push({ socket, name: playerName, at: Date.now() });
    const max = this.rules.maxPlayers;
    if (this.quickQueue.length >= max) {
      const group = this.quickQueue.splice(0, max);
      this._rescheduleQuick();
      const snapshots = this._seatQuickGroup(group);
      return snapshots.get(socket.id) || { ok: true, queued: true };
    }
    this._rescheduleQuick();
    return { ok: true, queued: true, waitMs: QUICK_WAIT_MS };
  }

  quickLeave(socket) {
    return this._removeFromQueue(socket.id) ? { ok: true } : { ok: false, error: "NOT_QUEUED" };
  }

  _removeFromQueue(socketId) {
    const before = this.quickQueue.length;
    this.quickQueue = this.quickQueue.filter((q) => q.socket.id !== socketId);
    if (this.quickQueue.length !== before) this._rescheduleQuick();
    return this.quickQueue.length !== before;
  }

  _rescheduleQuick() {
    clearTimeout(this.quickTimer);
    this.quickTimer = null;
    if (!this.quickQueue.length) return;
    const wait = Math.max(0, this.quickQueue[0].at + QUICK_WAIT_MS - Date.now());
    this.quickTimer = setTimeout(() => {
      this.quickTimer = null;
      const group = this.quickQueue.splice(0, this.rules.maxPlayers);
      if (group.length) this._seatQuickGroup(group);
      this._rescheduleQuick();
    }, wait);
    this.quickTimer.unref?.();
  }

  /** Create a room for the queued group, fill with bots, notify everyone, start soon. */
  _seatQuickGroup(group) {
    const [first, ...rest] = group;
    const created = this.createRoom(first.socket, { name: first.name });
    const room = this.rooms.get(created.room.code);
    room.quick = true;
    const results = new Map([[first.socket.id, created]]);
    for (const q of rest) {
      // Same names in one room are not allowed; add a number.
      let name = q.name;
      for (let n = 2; [...room.players.values()].some((p) => p.name.toLocaleLowerCase("tr") === name.toLocaleLowerCase("tr")); n++) {
        name = `${q.name.slice(0, 21)} ${n}`;
      }
      results.set(q.socket.id, this.joinRoom(q.socket, { code: room.code, name }));
    }
    for (const p of room.players.values()) p.ready = true;
    this._addBots(room, room.rules.maxPlayers - room.players.size);
    room.startsAt = Date.now() + QUICK_COUNTDOWN_MS;
    room.startTimer = setTimeout(() => {
      room.startTimer = null;
      room.startsAt = null;
      if (this.rooms.get(room.code) === room && room.status === ROOM_STATUS.LOBBY) this._startRound(room);
    }, QUICK_COUNTDOWN_MS);
    room.startTimer.unref?.();
    this._emitRoomState(room.code);

    const snapshots = new Map();
    for (const q of group) {
      const res = results.get(q.socket.id);
      if (!res?.ok) continue;
      const player = room.players.get(res.playerId);
      const snap = this._joinSnapshot(room, player, false);
      snapshots.set(q.socket.id, snap);
      q.socket.emit(EVENTS.QUICK_MATCHED, snap);
    }
    return snapshots;
  }

  _startRound(room) {
    this._clearRoundTimer(room);
    this._clearNextRoundTimer(room);
    this._touch(room);
    room.roundIndex += 1;
    const roundId = `${room.code}-R${room.roundIndex}-${Date.now()}`;
    const { letters, jokerCount } = generateSolvablePool({
      size: room.rules.poolSize,
      vowelCount: room.rules.poolVowels,
      consonantCount: room.rules.poolConsonants,
      jokerCount: room.rules.jokerCount,
      dictionary: this.commonWords.size ? this.commonWords : this.dictionary,
      minWordLength: room.rules.minWordLength,
      minSolvable: room.rules.minSolvableWords,
      minLongWords: room.rules.minLongWords,
      longWordLength: room.rules.longWordLength,
      maxAttempts: 40,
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
      const profile = bot.botProfile || BOT_PROFILES[0];
      const known = this._botVocabulary(candidates, profile);
      const wanted = Math.min(
        known.length,
        profile.minWords + Math.floor(Math.random() * (profile.maxWords - profile.minWords + 1))
      );
      // Shuffle so bots don't all pick the same words; cap by what fits the timing window.
      const shuffled = known.slice();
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

  /** The words a bot "knows" this round: the most common fitting words, up to its level. */
  _botVocabulary(candidates, profile) {
    if (!this.commonness.size) return candidates;
    const fitting = candidates.filter((w) => w.length <= (profile.maxLen || 99) && this.commonness.has(w));
    if (fitting.length < profile.minWords) return candidates;
    fitting.sort((a, b) => this.commonness.get(b) - this.commonness.get(a));
    return fitting.slice(0, profile.vocab || fitting.length);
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
      return this._wordResult(socket, { ok: false, reason: "RATE_LIMIT", word: String(word || "").slice(0, MAX_RAW_WORD_CHARS), points: 0, totalScore: this._playerRoundScore(room, player.id), roundId });
    }
    player._lastSubmitAt = now;
    this._touch(room);

    // Reject oversized/non-string input before it is normalized, stored or broadcast.
    if (typeof word !== "string" || word.length > MAX_RAW_WORD_CHARS) {
      return this._wordResult(socket, {
        ok: false,
        reason: typeof word === "string" ? REJECT_REASONS.TOO_LONG : REJECT_REASONS.INVALID_CHARS,
        word: "",
        points: 0,
        totalScore: this._playerRoundScore(room, player.id),
        roundId: room.round?.roundId ?? null,
      });
    }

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
      list.push({ word: result.normalized, lemma: this.lemmaOf.get(result.normalized) || result.normalized, points: result.points, accepted: true, reason: null });
      room.round.wordsByPlayer.set(player.id, list);
    } else if (!roundClosed) {
      // Record rejected attempts for the round summary, capped so spam cannot grow it.
      const list = room.round.wordsByPlayer.get(player.id) || [];
      const rejected = list.reduce((n, w) => n + (w.accepted ? 0 : 1), 0);
      if (rejected < MAX_RECORDED_REJECTS_PER_ROUND) {
        list.push({
          word: (result.normalized || rawWord).slice(0, MAX_RAW_WORD_CHARS),
          points: 0,
          accepted: false,
          reason: result.reason,
        });
      }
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

    const isLast = room.roundIndex >= room.rules.rounds;
    const roundSummary = { ...this._buildRoundSummary(room), isLast };
    room.history.push(roundSummary);

    room.status = isLast ? ROOM_STATUS.GAME_END : ROOM_STATUS.ROUND_END;
    if (isLast) {
      room.endedAt = Date.now(); // swept after GAME_END_TTL_MS
    } else {
      // Nobody can stall the game by never pressing "ready": the next round starts by itself.
      room.nextRoundAt = Date.now() + NEXT_ROUND_AUTO_MS;
      room.nextRoundTimer = setTimeout(() => this._autoNextRound(room), NEXT_ROUND_AUTO_MS);
      room.nextRoundTimer.unref?.();
    }

    this.io.to(room.code).emit(EVENTS.ROUND_END, roundSummary);
    this._emitRoomState(room.code);

    if (isLast) {
      this.io.to(room.code).emit(EVENTS.GAME_OVER, this._buildGameOver(room));
    }
  }

  _autoNextRound(room) {
    room.nextRoundTimer = null;
    room.nextRoundAt = null;
    if (this.rooms.get(room.code) !== room) return;
    if (room.status !== ROOM_STATUS.ROUND_END) return;
    if (room.roundIndex >= room.rules.rounds) return;
    const anyConnectedHuman = [...room.players.values()].some((p) => p.connected && !p.isBot);
    if (!anyConnectedHuman) return;
    this._startRound(room);
  }

  _clearNextRoundTimer(room) {
    if (room.nextRoundTimer) clearTimeout(room.nextRoundTimer);
    room.nextRoundTimer = null;
    room.nextRoundAt = null;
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
    // Competition ranking: equal scores share a rank (1, 1, 3, ...).
    standings.forEach((s, i) => {
      s.rank = i > 0 && s.totalScore === standings[i - 1].totalScore ? standings[i - 1].rank : i + 1;
    });
    const winners = standings.filter((s) => s.rank === 1);
    return {
      code: room.code,
      totalRounds: room.rules.rounds,
      standings,
      winners,
      isTie: winners.length > 1,
      winner: winners.length === 1 ? winners[0] : null,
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
    return n ? this.nameFilter(n) : n;
  }

  _newToken() {
    return randomBytes(18).toString("base64url");
  }

  _newPlayerId(prefix = "p") {
    return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
  }
}
