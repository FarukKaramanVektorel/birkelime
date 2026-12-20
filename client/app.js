// Single source of truth for event names, served by the game server at /shared.
import { EVENTS } from "/shared/protocol.mjs";
import { h, esc, toast, buzz, errorText, reasonText, meaningLink } from "./ui.js";
import { wordBoardHtml, mountWordBoard } from "./board.js";
import { loadStats, recordMultiGame, savedName, saveName } from "./stats.js";
import { mountDailyCard, openDaily, challengeCardHtml, bindChallengeCard, openChallenge } from "./daily.js";

const { io } = window; // global from /socket.io/socket.io.js

const app = document.getElementById("app");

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

  // Quick match found a table for us while we were searching.
  socket.on(EVENTS.QUICK_MATCHED, (res) => {
    if (state.view !== "searching" && state.room) return;
    applyJoinResult(res, state.lastPlayerName);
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

function statsCardHtml() {
  const { daily, multi } = loadStats();
  if (!daily.played && !multi.games) return "";
  return `
    <div class="card">
      <h3>İstatistiklerin</h3>
      <div class="stat-row">
        <div><strong>${daily.played}</strong><span>günlük bulmaca</span></div>
        <div><strong>${daily.best}</strong><span>en iyi günlük</span></div>
        <div><strong>${multi.games}</strong><span>online oyun</span></div>
        <div><strong>${multi.wins}</strong><span>galibiyet</span></div>
      </div>
      ${multi.bestWord ? `<p class="muted" style="margin:10px 0 0">En değerli kelimen: <strong class="w">${esc(multi.bestWord)}</strong> (+${multi.bestWordPoints})</p>` : ""}
    </div>`;
}

function renderLogin() {
  stopCountdown();
  state.view = "login";
  if (!state.lastPlayerName) state.lastPlayerName = savedName();
  app.innerHTML = "";
  app.appendChild(h(`
    <header class="hero">
      <h1 class="logo">Lafzen</h1>
      <p class="subtitle">8 harf, 1 joker, sayılı saniye. Kaç Türkçe kelime bulabilirsin?</p>
    </header>
    <div id="daily-slot"></div>
    ${challengeCardHtml()}
    <div class="card">
      <h2>Online oyna</h2>
      <label for="name">Adın</label>
      <input id="name" type="text" maxlength="24" placeholder="Adını yaz" value="${esc(state.lastPlayerName)}" />
      <div class="row" style="margin-top:12px;align-items:center">
        <button class="primary big" id="quick">⚡ Hızlı Oyun</button>
        <span class="muted">Sana rakip bulur; kimse yoksa botlarla hemen başlar.</span>
      </div>
      <details class="private-room" ${state.lastRoomCode ? "open" : ""}>
        <summary>Arkadaşlarınla özel oda</summary>
        <div class="row" style="margin-top:10px">
          <div>
            <label for="seconds">Tur süresi</label>
            <select id="seconds">
              ${[20, 25, 30, 35, 40].map((s) => `<option value="${s}" ${s === state.lastRoundSeconds ? "selected" : ""}>${s} saniye</option>`).join("")}
            </select>
          </div>
          <div style="display:flex;align-items:flex-end">
            <button class="secondary" id="create">Oda Oluştur</button>
          </div>
        </div>
        <div class="row" style="margin-top:10px">
          <div>
            <label for="code">Oda kodu</label>
            <input id="code" type="text" maxlength="8" placeholder="Örn. A6EPN" value="${esc(state.lastRoomCode)}" style="text-transform:uppercase" />
          </div>
          <div style="display:flex;align-items:flex-end">
            <button class="secondary" id="join">Katıl</button>
          </div>
        </div>
      </details>
    </div>
    ${statsCardHtml()}
    <div class="card how">
      <h3>Nasıl oynanır?</h3>
      <ul class="rules">
        <li>Herkes aynı harfleri görür: <strong>2 sesli + 6 sessiz</strong> harf ve istediğin harfin yerine geçen bir <strong>★ joker</strong>.</li>
        <li>Süre bitmeden olabildiğince çok kelime yaz. Ekli haller de geçerli: <em>kalemi, geldi</em>.</li>
        <li>Uzun kelime çok puan: 3→3, 4→5, 5→8, 6→13, 7+→21.</li>
      </ul>
    </div>
    <p class="footer-links"><a href="/gizlilik.html">Gizlilik</a></p>
  `));

  mountDailyCard(document.getElementById("daily-slot"), { onOpen: () => openDaily({ goHome: renderLogin }) });
  bindChallengeCard({ goHome: renderLogin });

  const nameEl = document.getElementById("name");
  const codeEl = document.getElementById("code");
  const secondsEl = document.getElementById("seconds");
  const takeName = () => {
    const name = nameEl.value.trim();
    if (!name) {
      toast("Önce adını yaz", "error");
      nameEl.focus();
      return null;
    }
    state.lastPlayerName = name;
    saveName(name);
    return name;
  };

  document.getElementById("quick").onclick = async () => {
    const name = takeName();
    if (!name) return;
    connectSocket();
    const res = await emitAck(EVENTS.QUICK_JOIN, { name });
    if (!res.ok) return toast(errorText(res.error, "Rakip aranamadı"), "error");
    if (res.room) applyJoinResult(res, name);
    else renderSearching();
  };

  document.getElementById("create").onclick = async () => {
    const name = takeName();
    if (!name) return;
    const roundSeconds = Number(secondsEl.value) || 30;
    state.lastRoundSeconds = roundSeconds;
    connectSocket();
    const res = await emitAck(EVENTS.ROOM_CREATE, { name, roundSeconds });
    if (!res.ok) return toast(errorText(res.error, "Oda oluşturulamadı"), "error");
    applyJoinResult(res, name);
  };

  document.getElementById("join").onclick = async () => {
    const name = takeName();
    if (!name) return;
    const code = codeEl.value.trim().toUpperCase();
    if (!code) return toast("Oda kodunu yaz", "error");
    state.lastRoomCode = code;
    connectSocket();
    const res = await emitAck(EVENTS.ROOM_JOIN, { code, name });
    if (!res.ok) return toast(errorText(res.error, "Odaya katılamadı"), "error");
    applyJoinResult(res, name);
  };

  codeEl.addEventListener("keydown", (e) => { if (e.key === "Enter") document.getElementById("join").click(); });
}

function renderSearching() {
  stopCountdown();
  state.view = "searching";
  app.innerHTML = "";
  app.appendChild(h(`
    <div class="card searching">
      <div class="spinner" aria-hidden="true"></div>
      <h2>Rakip aranıyor…</h2>
      <p class="muted">Birkaç saniye içinde kimse gelmezse botlarla başlıyoruz.</p>
      <button class="ghost" id="cancel">Vazgeç</button>
    </div>
  `));
  document.getElementById("cancel").onclick = async () => {
    await emitAck(EVENTS.QUICK_LEAVE, {});
    renderLogin();
  };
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
  if (room.quick) return renderQuickLobby(room);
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

/** Quick match table: players are seated, the first round starts after a short countdown. */
function renderQuickLobby(room) {
  app.innerHTML = "";
  app.appendChild(h(`
    <div class="card searching">
      <h2>Rakipler hazır!</h2>
      <div class="big-countdown" id="start-in">3</div>
      <p class="muted">${room.rules.rounds} tur · ${room.rules.roundSeconds} saniye · 2 sesli + 6 sessiz + ★ joker</p>
    </div>
    <div class="card">
      <h3>Oyuncular</h3>
      ${playersHtml(room, { showReadyControls: false })}
    </div>
  `));
  const at = Date.parse(room.startsAtUtc || "");
  if (!Number.isFinite(at)) return;
  stopCountdown();
  const tick = () => {
    const el = document.getElementById("start-in");
    if (!el) return stopCountdown();
    el.textContent = Math.max(1, Math.ceil((at - Date.now()) / 1000));
  };
  tick();
  state.countdownTimer = setInterval(tick, 200);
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
      ${wordBoardHtml(round)}
    </div>
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h3 style="margin:0">Bu turdaki kelimelerim</h3>
        <div>Puan: <strong id="my-score" style="color:var(--accent);font-size:20px">0</strong></div>
      </div>
      <div id="my-words" class="list"></div>
    </div>
  `));

  mountWordBoard({
    letters: round.letters,
    jokerCount: round.jokerCount,
    onSubmit: async (word) => {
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
      if (accepted) buzz();
      if (!accepted && res.reason) toast(reasonText(res.reason), "error");
    },
  });
  renderMyWordList();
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

  // Count the finished game in the player's stats once.
  const me = g.standings.find((p) => p.playerId === state.myId);
  if (me) {
    const myWords = g.history.flatMap((r) => (r.players.find((p) => p.playerId === state.myId)?.words || []).filter((w) => w.accepted));
    const endedAt = g.history.at(-1)?.endedAtUtc || "";
    recordMultiGame({ gameKey: `${g.code}-${endedAt}`, place: me.rank ?? g.standings.indexOf(me) + 1, words: myWords });
  }
  const wasQuick = !!state.room?.quick;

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
        <button class="primary" id="again">${wasQuick ? "⚡ Yeni Hızlı Oyun" : "Tekrar Oyna (Yeni Oda)"}</button>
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
    if (wasQuick) {
      const q = await emitAck(EVENTS.QUICK_JOIN, { name });
      if (!q.ok) return toast(errorText(q.error, "Rakip aranamadı"), "error");
      state.roundEnd = null; state.gameOver = null;
      saveSession(null);
      state.room = null;
      if (q.room) applyJoinResult(q, name);
      else renderSearching();
      return;
    }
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

// boot: a /m/ABC123 link opens that challenge; a reloaded tab reconnects to its room
// (the connect handler calls rejoin()).
const challengeLink = location.pathname.match(/^\/m\/([A-Za-z0-9]{6})\/?$/);
if (challengeLink && !state.session?.token) openChallenge(challengeLink[1].toUpperCase(), { goHome: renderLogin });
else renderLogin();
if (state.session?.token) connectSocket();
