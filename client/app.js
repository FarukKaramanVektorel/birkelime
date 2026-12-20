// Single source of truth for event names, served by the game server at /shared.
import { EVENTS } from "/shared/protocol.mjs";

const { io } = window; // global from /socket.io/socket.io.js

const app = document.getElementById("app");
const toastEl = document.getElementById("toast");

const state = {
  socket: null,
  myId: null,
  me: null,
  room: null,
  round: null,
  roundEnd: null,
  gameOver: null,
  myWords: [],
  countdownTimer: null,
  view: "login", // login | waiting | playing | roundEnd | gameOver
  lastRoomCode: "",
  lastPlayerName: "",
  lastRoundSeconds: 30,
  session: loadSession(), // { code, token, name } for reconnecting after a drop or reload
};

const SESSION_KEY = "birkelime.session";

function loadSession() {
  try { return JSON.parse(sessionStorage.getItem("birkelime.session") || "null"); } catch { return null; }
}

function saveSession(session) {
  state.session = session;
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch { /* storage unavailable: reconnect still works while the page stays open */ }
}

function clearRoomState() {
  saveSession(null);
  state.room = null; state.myId = null; state.me = null;
  state.round = null; state.roundEnd = null; state.gameOver = null; state.myWords = [];
}

/**
 * Apply a room:create / room:join ack. A reconnect ack also carries the current round,
 * my words so far, the last round summary and the game-over payload, so the right
 * screen can be restored without waiting for further events.
 */
function applyJoinResult(res, name) {
  state.myId = res.playerId;
  state.room = res.room;
  state.me = res.room.players.find((p) => p.id === res.playerId) || null;
  saveSession({ code: res.room.code, token: res.token, name: name || state.me?.name || "" });
  const status = res.room.status;
  if (status === "IN_ROUND" && res.round) {
    state.round = res.round;
    state.roundEnd = null; state.gameOver = null;
    state.myWords = (res.myWords || []).slice().reverse().map((w, i) => ({ ...w, nonce: `r${i}` }));
    state.view = "playing";
    renderPlaying();
    const scoreEl = document.getElementById("my-score");
    if (scoreEl) scoreEl.textContent = res.myScore || 0;
    startCountdown();
  } else if (status === "GAME_END" && res.gameOver) {
    state.gameOver = res.gameOver;
    state.view = "gameOver";
    renderGameOver();
  } else if (status === "ROUND_END" && res.lastRound) {
    state.roundEnd = res.lastRound;
    state.view = "roundEnd";
    renderRoundEnd();
  } else {
    state.view = "waiting";
    renderWaiting();
  }
}

async function rejoin() {
  const session = state.session;
  if (!session?.token) return;
  const res = await emitAck(EVENTS.ROOM_JOIN, { code: session.code, token: session.token });
  if (res.ok) {
    applyJoinResult(res, session.name);
    toast("Odaya yeniden bağlanıldı", "success");
  } else if (res.error === "SESSION_EXPIRED" || res.error === "ROOM_NOT_FOUND") {
    clearRoomState();
    renderLogin();
    toast("Oda artık yok veya oturum süresi doldu", "error");
  }
}

function h(html) {
  // Keep all root elements (a <template> would only expose the first one).
  const wrap = document.createElement("div");
  wrap.innerHTML = html.trim();
  return wrap;
}

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const ERROR_TEXTS = {
  NAME_REQUIRED: "Oyuncu adı gerekli",
  NAME_TAKEN: "Bu isim odada zaten kullanılıyor",
  ROOM_NOT_FOUND: "Oda bulunamadı",
  ROOM_FULL: "Oda dolu",
  GAME_ALREADY_STARTED: "Oyun başlamış, yeni oyuncu katılamaz",
  GAME_ALREADY_ENDED: "Oyun bitti",
  NOT_IN_ROOM: "Bir odada değilsin",
  NOT_OWNER: "Bunu yalnızca oda sahibi yapabilir",
  INVALID_STATE: "Bu işlem şu anda yapılamaz",
  ROUND_ALREADY_RUNNING: "Tur zaten devam ediyor",
  NOT_ENOUGH_PLAYERS: "Yeterli oyuncu yok",
  PLAYERS_NOT_READY: "Herkes hazır değil",
  NO_ROUNDS_LEFT: "Oynanacak tur kalmadı",
  OTHER_PLAYERS_PRESENT: "Odada başka oyuncu varken botla başlatılamaz",
  SESSION_EXPIRED: "Oturum süresi doldu",
  SERVER_ERROR: "Sunucu hatası",
  YANIT_YOK: "Sunucudan yanıt gelmedi",
  BAĞLANTI_YOK: "Sunucuya bağlı değilsin",
  BAĞLANTI_ZAMAN_AŞIMI: "Sunucuya bağlanılamadı",
};

function errorText(code, fallback) {
  return ERROR_TEXTS[code] || fallback || code || "Bilinmeyen hata";
}

function toast(msg, kind = "") {
  toastEl.textContent = msg;
  toastEl.className = `toast ${kind}`;
  toastEl.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toastEl.hidden = true; }, 2600);
}

function emitAck(event, payload = {}) {
  return new Promise((resolve) => {
    const send = () => state.socket.emit(event, payload, (res) => resolve(res || { ok: false, error: "YANIT_YOK" }));
    if (!state.socket) return resolve({ ok: false, error: "BAĞLANTI_YOK" });
    if (state.socket.connected) return send();
    // Wait for the initial connection instead of dropping the first action.
    state.socket.once("connect", send);
    setTimeout(() => {
      state.socket.off("connect", send);
      resolve({ ok: false, error: "BAĞLANTI_ZAMAN_AŞIMI" });
    }, 4000);
  });
}

function connectSocket() {
  if (state.socket) return state.socket;
  const socket = io({ transports: ["websocket", "polling"] });
  state.socket = socket;

  socket.on("connect", () => {
    // After a network drop or page reload, take the same seat back with the token.
    if (state.session?.token) rejoin();
    else toast("Sunucuya bağlandı", "success");
  });
  socket.on("disconnect", () => toast("Bağlantı koptu, yeniden deneniyor…", "error"));

  socket.on(EVENTS.ROOM_STATE, (room) => {
    state.room = room;
    // my player reference
    state.me = room.players.find((p) => p.id === state.myId) || null;
    if (room.status === "LOBBY" && state.view !== "login") renderWaiting();
    else if (room.status === "IN_ROUND") { /* round:start drives the view */ }
    else if (room.status === "ROUND_END" && state.roundEnd) renderRoundEnd();
    else if (room.status === "GAME_END" && state.gameOver) renderGameOver();
  });

  socket.on(EVENTS.ROUND_START, (round) => {
    state.round = round;
    state.roundEnd = null;
    state.gameOver = null;
    state.myWords = [];
    state.view = "playing";
    renderPlaying();
    startCountdown();
  });

  socket.on(EVENTS.ROUND_END, (summary) => {
    state.roundEnd = summary;
    state.view = "roundEnd";
    stopCountdown();
    renderRoundEnd();
  });

  socket.on(EVENTS.GAME_OVER, (over) => {
    state.gameOver = over;
    state.view = "gameOver";
    renderGameOver();
  });

  // word:result also arrives as an ack to word:submit; the ack path in submit()
  // is the single source of truth for the player's own word list.

  return socket;
}

function stopCountdown() {
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  state.countdownTimer = null;
}

function startCountdown() {
  stopCountdown();
  const tick = () => {
    const el = document.getElementById("timer");
    if (!el || !state.round) return;
    const left = Math.max(0, Math.ceil((Date.parse(state.round.endsAtUtc) - Date.now()) / 1000));
    el.textContent = String(left).padStart(2, "0");
    el.classList.toggle("low", left <= 10);
    if (left === 0) stopCountdown();
  };
  tick();
  state.countdownTimer = setInterval(tick, 250);
}

function renderLogin() {
  stopCountdown();
  state.view = "login";
  app.innerHTML = "";
  app.appendChild(h(`
    <div class="card">
      <h1>Bir Kelime Bir İşlem</h1>
      <p class="subtitle">Ortak harflerden süre içinde olabildiğince çok Türkçe kelime üret. 2–4 kişi, online.</p>
      <div class="row">
        <div>
          <label for="name">Oyuncu adı</label>
          <input id="name" type="text" maxlength="24" placeholder="Adını yaz" value="${esc(state.lastPlayerName)}" />
        </div>
        <div>
          <label for="seconds">Tur süresi</label>
          <select id="seconds">
            ${[20, 25, 30, 35, 40].map((s) => `<option value="${s}" ${s === state.lastRoundSeconds ? "selected" : ""}>${s} saniye</option>`).join("")}
          </select>
        </div>
      </div>
      <p class="muted" style="margin:8px 0 0">Tur süresi 20–40 saniye arasında seçilebilir.</p>
      <div class="row" style="margin-top:14px">
        <button class="primary" id="create">Oda Oluştur</button>
      </div>
    </div>
    <div class="card">
      <h2>Mevcut odaya katıl</h2>
      <div class="row">
        <div>
          <label for="code">Oda kodu</label>
          <input id="code" type="text" maxlength="8" placeholder="Örn. A6EPN" value="${esc(state.lastRoomCode)}" style="text-transform:uppercase" />
        </div>
        <div style="display:flex;align-items:flex-end">
          <button class="secondary" id="join">Katıl</button>
        </div>
      </div>
    </div>
  `));

  const nameEl = document.getElementById("name");
  const codeEl = document.getElementById("code");
  const secondsEl = document.getElementById("seconds");

  document.getElementById("create").onclick = async () => {
    const name = nameEl.value.trim();
    if (!name) return toast("Oyuncu adı gerekli", "error");
    const roundSeconds = Number(secondsEl.value) || 30;
    state.lastPlayerName = name;
    state.lastRoundSeconds = roundSeconds;
    connectSocket();
    const res = await emitAck(EVENTS.ROOM_CREATE, { name, roundSeconds });
    if (!res.ok) return toast(errorText(res.error, "Oda oluşturulamadı"), "error");
    applyJoinResult(res, name);
  };

  document.getElementById("join").onclick = async () => {
    const name = nameEl.value.trim();
    const code = codeEl.value.trim().toUpperCase();
    if (!name || !code) return toast("Ad ve oda kodu gerekli", "error");
    state.lastPlayerName = name;
    state.lastRoomCode = code;
    connectSocket();
    const res = await emitAck(EVENTS.ROOM_JOIN, { code, name });
    if (!res.ok) return toast(errorText(res.error, "Odaya katılamadı"), "error");
    applyJoinResult(res, name);
  };

  nameEl.addEventListener("keydown", (e) => { if (e.key === "Enter") document.getElementById("create").click(); });
  codeEl.addEventListener("keydown", (e) => { if (e.key === "Enter") document.getElementById("join").click(); });
}

function playersHtml(room, { showReadyControls = false, showActionControls = true } = {}) {
  const min = room.rules.minPlayers;
  const players = room.players.map((p) => {
    const badges = [
      p.isBot ? '<span class="badge bot">BOT</span>' : "",
      p.isOwner ? '<span class="badge owner">SAHİP</span>' : "",
      p.ready ? '<span class="badge ready">HAZIR</span>' : '<span class="badge">BEKLİYOR</span>',
      !p.connected ? '<span class="badge off">BAĞLANTI YOK</span>' : "",
      p.id === state.myId ? '<span class="badge">SEN</span>' : "",
    ].join(" ");
    const readyControl = showReadyControls && p.id === state.myId
      ? `<button class="small ${p.ready ? "ghost" : "primary"}" data-ready="${p.ready ? "false" : "true"}">${p.ready ? "Hazırı geri al" : "Hazırım"}</button>`
      : "";
    return `<li><span class="player-name">${esc(p.name)} ${badges}</span>${readyControl}</li>`;
  }).join("");

  const connectedCount = room.players.filter((p) => p.connected).length;
  const allReady = connectedCount >= min && room.players.filter((p) => p.connected).every((p) => p.ready);
  const isOwner = room.ownerId === state.myId;
  const canStart = isOwner && allReady && connectedCount >= min;
  // Solo play: only the owner is in the lobby → offer a game against 3 bots.
  const canStartWithBots = isOwner && room.status === "LOBBY" && room.players.length === 1;

  const controls = showReadyControls && showActionControls ? `
    <div class="row" style="margin-top:12px">
      ${isOwner ? `<button class="primary" id="start" ${canStart ? "" : "disabled"}>Oyunu Başlat (${connectedCount}/${min}+)</button>` : ""}
      ${canStartWithBots ? `<button class="secondary" id="start-bots">3 Botla Başla</button>` : ""}
      <button class="ghost" id="leave">Odadan Çık</button>
    </div>
  ` : "";

  return `
    <ul class="player-list">${players}</ul>
    ${controls}
  `;
}

function bindWaitingControls() {
  document.querySelectorAll("[data-ready]").forEach((btn) => {
    btn.onclick = async () => {
      const res = await emitAck(EVENTS.ROOM_READY, { ready: btn.dataset.ready === "true" });
      if (!res.ok) toast(errorText(res.error, "Durum güncellenemedi"), "error");
    };
  });
  const start = document.getElementById("start");
  if (start) start.onclick = async () => {
    const res = await emitAck(EVENTS.GAME_START, {});
    if (!res.ok) toast(errorText(res.error, "Başlatılamadı"), "error");
  };
  const startBots = document.getElementById("start-bots");
  if (startBots) startBots.onclick = async () => {
    const res = await emitAck(EVENTS.GAME_START_BOTS, { botCount: 3 });
    if (!res.ok) toast(errorText(res.error, "Botlu oyun başlatılamadı"), "error");
  };
  const leave = document.getElementById("leave");
  if (leave) leave.onclick = async () => {
    await emitAck(EVENTS.ROOM_LEAVE, {});
    clearRoomState();
    renderLogin();
  };
}

function renderWaiting() {
  if (!state.room) return renderLogin();
  stopCountdown();
  const room = state.room;
  app.innerHTML = "";
  app.appendChild(h(`
    <div class="card">
      <h1>Bekleme Odası</h1>
      <p class="subtitle">Oda kodunu arkadaşlarına gönder. En az ${room.rules.minPlayers} kişi hazır olunca sahip başlatır. Kimse yoksa sahip 3 botla tek başına oynayabilir.</p>
      <div class="row" style="align-items:center">
        <span class="code-badge">${esc(room.code)}</span>
        <button class="ghost small" id="copy">Kodu Kopyala</button>
      </div>
    </div>
    <div class="card">
      <h2>Oyuncular (${room.players.length}/${room.rules.maxPlayers})</h2>
      <div id="players">${playersHtml(room, { showReadyControls: true })}</div>
    </div>
    <div class="card">
      <h3>Kurallar</h3>
      <p class="muted">${room.rules.rounds} tur · ${room.rules.roundSeconds} saniye · ${room.rules.poolVowels != null ? `${room.rules.poolVowels} sesli + ${room.rules.poolConsonants} sessiz harf` : `${room.rules.poolSize} harf`}${room.rules.jokerCount ? " + ★ joker" : ""} · en az ${room.rules.minWordLength} harfli kelimeler · aynı turda tekrar puan getirmez.</p>
    </div>
  `));
  document.getElementById("copy").onclick = async () => {
    try { await navigator.clipboard.writeText(room.code); toast("Kod kopyalandı", "success"); }
    catch { toast("Kopyalanamadı: " + room.code); }
  };
  bindWaitingControls();
}

const VOWEL_LETTERS = [..."aeıioöuü"];
const CONSONANT_LETTERS = [..."bcçdfgğhjklmnprsştvyz"];

/**
 * Which letters of `word` must come from the joker: every copy of a letter beyond what the
 * pool holds. Returns the indexes (in the word) that the joker covers.
 */
function jokerPositions(word, poolCounts) {
  const seen = new Map();
  const out = [];
  [...word].forEach((c, i) => {
    const n = (seen.get(c) || 0) + 1;
    seen.set(c, n);
    if (n > (poolCounts.get(c) || 0)) out.push(i);
  });
  return out;
}

function renderPlaying() {
  const round = state.round;
  if (!round) return;
  const room = state.room;
  app.innerHTML = "";
  app.appendChild(h(`
    <div class="card">
      <div class="row" style="align-items:center;justify-content:space-between">
        <div>
          <h2 style="margin:0">Tur ${round.roundIndex} / ${round.totalRounds}</h2>
          <p class="muted" style="margin:0">Oda ${esc(round.code || room?.code || "")}</p>
        </div>
        <div style="text-align:right">
          <div class="muted">Kalan süre</div>
          <div id="timer" class="timer">--</div>
        </div>
      </div>
    </div>
    <div class="card">
      <h3>Ortak Harf Havuzu</h3>
      <div class="letters" id="letters">
        ${round.letters.map((l, i) => `<div class="letter" data-letter="${esc(l)}" data-i="${i}">${esc(l)}</div>`).join("")}
        ${round.jokerCount > 0 ? `<div class="letter joker" id="joker" title="Joker: istediğin harf yerine geçer">★</div>` : ""}
      </div>
      ${round.jokerCount > 0 ? `
      <div id="joker-picker" class="joker-picker" hidden>
        <div class="muted">Joker hangi harf olsun?</div>
        <div class="jp-row"><span class="jp-label">Sesli</span>${VOWEL_LETTERS.map((l) => `<button class="jp" data-jl="${l}">${l}</button>`).join("")}</div>
        <div class="jp-row"><span class="jp-label">Sessiz</span>${CONSONANT_LETTERS.map((l) => `<button class="jp" data-jl="${l}">${l}</button>`).join("")}</div>
      </div>` : ""}
      <p class="muted">Harflere tıkla veya klavyeden yaz. Son eklediğin harfe tekrar tıklarsan kelimeden silinir. ${round.jokerCount > 0 ? "★ joker, kelime başına bir kez istediğin sesli ya da sessiz harfin yerine geçer (havuzda olmayan bir harfi yazarsan otomatik joker sayılır). " : ""}Enter ile gönder.</p>
      <p id="word-hint" class="bad-text" hidden></p>
      <div class="submit-row">
        <input id="word" type="text" autocomplete="off" placeholder="Kelimeni yaz" maxlength="12" />
        <button class="primary" id="send">Gönder</button>
      </div>
    </div>
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h3 style="margin:0">Bu turdaki kelimelerim</h3>
        <div>Puan: <strong id="my-score" style="color:var(--accent);font-size:20px">0</strong></div>
      </div>
      <div id="my-words" class="list"></div>
    </div>
  `));

  const input = document.getElementById("word");
  const letterEls = [...document.querySelectorAll("[data-letter]")];
  const poolCounts = new Map();
  for (const l of round.letters) poolCounts.set(l, (poolCounts.get(l) || 0) + 1);
  let usedStack = []; // clicked tiles in click order; the last element is the last written letter

  const countInInput = (letter) => [...input.value].filter((c) => c === letter).length;
  const jokerEl = document.getElementById("joker");
  const pickerEl = document.getElementById("joker-picker");
  const hintEl = document.getElementById("word-hint");
  const jokerCount = round.jokerCount || 0;

  const syncJoker = () => {
    const pos = jokerPositions(input.value, poolCounts);
    const over = pos.length > jokerCount;
    input.classList.toggle("over", over);
    if (hintEl) {
      hintEl.hidden = !over;
      if (over) hintEl.textContent = jokerCount
        ? "Havuzda olmayan birden fazla harf var; joker yalnızca birini karşılar."
        : "Havuzda olmayan harf var.";
    }
    if (!jokerEl) return;
    const usedLetter = pos.length ? [...input.value][pos[0]] : "";
    const lastIsJoker = pos.length > 0 && pos[pos.length - 1] === [...input.value].length - 1;
    jokerEl.innerHTML = usedLetter ? `★<small>${esc(usedLetter)}</small>` : "★";
    jokerEl.classList.toggle("used", pos.length >= jokerCount && !lastIsJoker);
    jokerEl.classList.toggle("last", lastIsJoker);
    jokerEl.title = lastIsJoker ? "Silmek için tekrar tıkla" : "Joker: istediğin harf yerine geçer";
    if (pickerEl) {
      // Letters still free in the pool should be taken from their own tile, not the joker.
      pickerEl.querySelectorAll("[data-jl]").forEach((b) => {
        const l = b.dataset.jl;
        b.disabled = countInInput(l) < (poolCounts.get(l) || 0);
      });
      if (pos.length >= jokerCount) pickerEl.hidden = true;
    }
  };

  // Reconcile clicked tiles with the text box. If the user deletes characters (Backspace,
  // clear, etc.) the most recently used tiles are released first. The most recently added
  // letter stays clickable so a second click removes it from the word.
  const syncLetterTiles = () => {
    const usedCounts = new Map();
    for (const el of usedStack) {
      const l = el.dataset.letter;
      usedCounts.set(l, (usedCounts.get(l) || 0) + 1);
    }
    for (const [l, usedCount] of usedCounts) {
      let remove = usedCount - countInInput(l);
      for (let k = usedStack.length - 1; k >= 0 && remove > 0; k--) {
        if (usedStack[k].dataset.letter === l) {
          usedStack.splice(k, 1);
          remove--;
        }
      }
    }
    const lastEl = usedStack[usedStack.length - 1] || null;
    for (const el of letterEls) {
      const l = el.dataset.letter;
      if (!l) continue;
      const used = usedStack.includes(el);
      const available = poolCounts.get(l) || 0;
      const quotaFull = !used && countInInput(l) >= available;
      const isLast = used && el === lastEl && input.value.endsWith(l);
      el.dataset.used = used ? "1" : "0";
      el.classList.toggle("used", (used && !isLast) || quotaFull);
      el.classList.toggle("last", isLast);
      if (isLast) el.title = "Silmek için tekrar tıkla";
      else el.removeAttribute("title");
    }
    syncJoker();
  };

  letterEls.forEach((el) => {
    el.onclick = () => {
      const letter = el.dataset.letter;
      const used = usedStack.includes(el);
      if (used) {
        // Clicking the most recently added letter again removes it from the word.
        const isLast = usedStack[usedStack.length - 1] === el && input.value.endsWith(letter);
        if (isLast) {
          input.value = input.value.slice(0, -1);
          usedStack.pop();
          syncLetterTiles();
          input.focus();
        }
        return;
      }
      const available = poolCounts.get(letter) || 0;
      if (countInInput(letter) >= available) return; // pool has no more of this letter
      input.value += letter;
      usedStack.push(el);
      syncLetterTiles();
      input.focus();
    };
  });
  input.addEventListener("input", () => {
    // Keep the text in Turkish lowercase so it matches the pool (I→ı, İ→i).
    const lower = input.value.toLocaleLowerCase("tr");
    if (lower !== input.value) input.value = lower;
    syncLetterTiles();
  });
  syncLetterTiles();

  if (jokerEl) {
    jokerEl.onclick = () => {
      const pos = jokerPositions(input.value, poolCounts);
      const lastIsJoker = pos.length > 0 && pos[pos.length - 1] === [...input.value].length - 1;
      if (lastIsJoker) {
        // Second click on the joker removes the letter it stands for.
        input.value = [...input.value].slice(0, -1).join("");
        syncLetterTiles();
        input.focus();
        return;
      }
      if (pos.length >= jokerCount) return toast("Joker bu kelimede kullanıldı", "error");
      pickerEl.hidden = !pickerEl.hidden;
    };
    pickerEl.querySelectorAll("[data-jl]").forEach((b) => {
      b.onclick = () => {
        input.value += b.dataset.jl;
        pickerEl.hidden = true;
        syncLetterTiles();
        input.focus();
      };
    });
  }

  const submit = async () => {
    const word = input.value.trim();
    if (!word) return;
    input.value = "";
    if (pickerEl) pickerEl.hidden = true;
    syncLetterTiles();
    input.focus();
    const res = await emitAck(EVENTS.WORD_SUBMIT, { roundId: round.roundId, word });
    const accepted = !!res.ok;
    state.myWords.unshift({
      word: res.word || word,
      accepted,
      reason: res.reason,
      points: res.points || 0,
      nonce: `${Date.now()}-${Math.random()}`,
    });
    renderMyWordList();
    const scoreEl = document.getElementById("my-score");
    if (scoreEl && typeof res.totalScore === "number") scoreEl.textContent = res.totalScore;
    if (!accepted && res.reason) toast(reasonText(res.reason), "error");
  };

  document.getElementById("send").onclick = submit;
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  renderMyWordList();
}

function reasonText(reason) {
  const map = {
    EMPTY: "Boş kelime",
    TOO_SHORT: "Çok kısa (en az 3 harf)",
    TOO_LONG: "Çok uzun",
    INVALID_CHARS: "Geçersiz karakter",
    NOT_IN_DICTIONARY: "Sözlükte yok",
    BAD_LETTERS: "Harfler havuza uymuyor",
    DUPLICATE: "Bu kelimeyi zaten gönderdin",
    ROUND_CLOSED: "Tur kapandı",
    RATE_LIMIT: "Çok hızlı gönderim",
  };
  return map[reason] || reason || "Geçersiz";
}

function renderMyWordList() {
  const el = document.getElementById("my-words");
  if (!el) return;
  el.innerHTML = state.myWords.map((w) => `
    <div class="word-item">
      <span class="${w.accepted ? "ok-text" : "bad-text"}">
        ${w.accepted ? "✓" : "✕"} <span class="w">${esc(w.word)}</span>
        ${w.accepted ? "" : `<span class="muted">(${esc(reasonText(w.reason))})</span>`}
      </span>
      <span class="pts ${w.accepted ? "ok-text" : "bad-text"}">${w.accepted ? "+" + w.points : "0"}</span>
    </div>
  `).join("");
}

// Meaning lookup for a played word (inflected forms link to their dictionary lemma).
function meaningLink(w) {
  const q = encodeURIComponent(`${w.lemma || w.word} anlamı TDK`);
  return `<a class="w meaning" href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener" title="Anlamına bak">${esc(w.word)}</a>`;
}

function standingsTable(players, highlightId) {
  const rows = players.map((p, i) => {
    const words = (p.words || []).filter((w) => w.accepted);
    return `
    <tr class="${p.playerId === highlightId ? "me" : ""}">
      <td>${i + 1}</td>
      <td class="stand-name">${esc(p.name)}</td>
      <td class="stand-words">${words.length ? words.map(meaningLink).join(" - ") : '<span class="muted">—</span>'}</td>
      <td class="num">${p.roundScore ?? "—"}</td>
      <td class="num">${p.totalScore}</td>
    </tr>
  `;
  }).join("");
  return `<table class="standings"><thead><tr><th>#</th><th>Oyuncu</th><th>Kelimeler</th><th class="num">Tur</th><th class="num">Toplam</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderRoundEnd() {
  if (!state.roundEnd) return;
  const s = state.roundEnd;
  const room = state.room;
  const isOwner = room?.ownerId === state.myId;
  const connectedCount = room ? room.players.filter((p) => p.connected).length : 0;
  const allReady = room ? room.players.filter((p) => p.connected).every((p) => p.ready) : false;
  const canStart = isOwner && allReady && connectedCount >= (room?.rules.minPlayers || 2) && !s.isLast;

  const detail = s.players.map((p) => `
    <div class="card">
      <h3>${esc(p.name)} — ${p.roundScore} puan <span class="muted">(toplam ${p.totalScore})</span></h3>
      <div class="list">
        ${p.words.length ? p.words.map((w) => `
          <div class="word-item">
            <span class="${w.accepted ? "ok-text" : "bad-text"}">${w.accepted ? "✓" : "✕"} ${w.accepted ? meaningLink(w) : `<span class="w">${esc(w.word)}</span>`}${w.accepted ? "" : ` <span class="muted">(${esc(reasonText(w.reason))})</span>`}</span>
            <span class="pts">${w.accepted ? "+" + w.points : "0"}</span>
          </div>
        `).join("") : '<p class="muted">Kelime gönderilmedi.</p>'}
      </div>
    </div>
  `).join("");

  app.innerHTML = "";
  app.appendChild(h(`
    <div class="card">
      <h1>Tur ${s.roundIndex} Bitti</h1>
      <p class="subtitle">Harfler: <strong class="w" style="color:var(--accent)">${esc(s.letters.join(" "))}</strong></p>
      ${standingsTable(s.players, state.myId)}
      <div id="players" style="margin-top:16px">${room ? playersHtml(room, { showReadyControls: true, showActionControls: false }) : ""}</div>
      ${!s.isLast && room?.nextRoundAtUtc ? `<p class="muted" style="margin-top:12px">Herkes hazır olmasa da sonraki tur <strong id="next-in">${Math.max(0, Math.ceil((Date.parse(room.nextRoundAtUtc) - Date.now()) / 1000))}</strong> sn içinde otomatik başlar.</p>` : ""}
      ${!s.isLast ? `
        <div class="row" style="margin-top:12px">
          ${isOwner ? `<button class="primary" id="next" ${canStart ? "" : "disabled"}>Sonraki Tur</button>` : ""}
          <button class="ghost" id="leave">Odadan Çık</button>
        </div>
      ` : '<p class="muted">Son tur tamamlandı.</p>'}
    </div>
    ${detail}
  `));
  bindWaitingControls();
  startNextRoundCountdown();
  const next = document.getElementById("next");
  if (next) next.onclick = async () => {
    const res = await emitAck(EVENTS.GAME_START, {});
    if (!res.ok) toast(errorText(res.error, "Başlatılamadı"), "error");
  };
}

function startNextRoundCountdown() {
  stopCountdown();
  const at = Date.parse(state.room?.nextRoundAtUtc || "");
  if (!Number.isFinite(at)) return;
  state.countdownTimer = setInterval(() => {
    const el = document.getElementById("next-in");
    if (!el) return stopCountdown();
    el.textContent = Math.max(0, Math.ceil((at - Date.now()) / 1000));
  }, 500);
}

function renderGameOver() {
  if (!state.gameOver) return;
  const g = state.gameOver;
  stopCountdown();
  const medal = (rank) => (rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : "#" + rank);
  const rows = g.standings.map((p, i) => {
    const rank = p.rank ?? i + 1; // equal scores share a rank
    return `
    <div class="podium-row ${rank === 1 ? "first" : ""}">
      <span class="podium-rank">${medal(rank)}</span>
      <span class="player-name">${esc(p.name)} ${p.playerId === state.myId ? '<span class="badge">SEN</span>' : ""}</span>
      <span class="podium-score">${p.totalScore}</span>
    </div>
  `;
  }).join("");

  const history = g.history.map((r) => `
    <tr><td>${r.roundIndex}</td><td class="w">${esc(r.letters.join(" "))}</td><td class="num">${Math.max(...r.players.map((p) => p.roundScore))}</td></tr>
  `).join("");

  app.innerHTML = "";
  app.appendChild(h(`
    <div class="card">
      <h1>Oyun Bitti</h1>
      <p class="subtitle">${g.isTie ? `Berabere! ${g.winners.map((w) => esc(w.name)).join(", ")} birinciliği paylaştı. ` : ""}${g.totalRounds} tur sonunda genel sıralama</p>
      <div class="podium">${rows}</div>
      <div class="row" style="margin-top:18px">
        <button class="primary" id="again">Tekrar Oyna (Yeni Oda)</button>
        <button class="ghost" id="leave">Çık</button>
      </div>
    </div>
    <div class="card">
      <h3>Tur Geçmişi</h3>
      <table><thead><tr><th>Tur</th><th>Harfler</th><th class="num">En Yüksek</th></tr></thead><tbody>${history}</tbody></table>
    </div>
  `));
  document.getElementById("again").onclick = async () => {
    const name = state.lastPlayerName || state.me?.name || "Oyuncu";
    const res = await emitAck(EVENTS.ROOM_CREATE, { name, roundSeconds: state.lastRoundSeconds });
    if (!res.ok) return toast(errorText(res.error, "Oda oluşturulamadı"), "error");
    state.roundEnd = null; state.gameOver = null;
    applyJoinResult(res, name);
  };
  document.getElementById("leave").onclick = async () => {
    await emitAck(EVENTS.ROOM_LEAVE, {});
    clearRoomState();
    renderLogin();
  };
}

// boot: a reloaded tab reconnects to its room (the connect handler calls rejoin()).
renderLogin();
if (state.session?.token) connectSocket();
