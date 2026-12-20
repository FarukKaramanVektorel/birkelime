const EVENTS = {
  ROOM_CREATE: "room:create",
  ROOM_JOIN: "room:join",
  ROOM_LEAVE: "room:leave",
  ROOM_READY: "room:ready",
  ROOM_STATE: "room:state",
  GAME_START: "game:start",
  GAME_START_BOTS: "game:start-bots",
  ROUND_START: "round:start",
  WORD_SUBMIT: "word:submit",
  WORD_RESULT: "word:result",
  ROUND_END: "round:end",
  GAME_OVER: "game:over",
};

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
};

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

  socket.on("connect", () => toast("Sunucuya bağlandı", "success"));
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
    if (!res.ok) return toast(res.error || "Oda oluşturulamadı", "error");
    state.myId = res.playerId;
    state.room = res.room;
    state.view = "waiting";
    renderWaiting();
  };

  document.getElementById("join").onclick = async () => {
    const name = nameEl.value.trim();
    const code = codeEl.value.trim().toUpperCase();
    if (!name || !code) return toast("Ad ve oda kodu gerekli", "error");
    state.lastPlayerName = name;
    state.lastRoomCode = code;
    connectSocket();
    const res = await emitAck(EVENTS.ROOM_JOIN, { code, name });
    if (!res.ok) return toast(res.error || "Odaya katılamadı", "error");
    state.myId = res.playerId;
    state.room = res.room;
    state.view = "waiting";
    renderWaiting();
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
      if (!res.ok) toast(res.error || "Durum güncellenemedi", "error");
    };
  });
  const start = document.getElementById("start");
  if (start) start.onclick = async () => {
    const res = await emitAck(EVENTS.GAME_START, {});
    if (!res.ok) toast(res.error || "Başlatılamadı", "error");
  };
  const startBots = document.getElementById("start-bots");
  if (startBots) startBots.onclick = async () => {
    const res = await emitAck(EVENTS.GAME_START_BOTS, { botCount: 3 });
    if (!res.ok) toast(res.error || "Botlu oyun başlatılamadı", "error");
  };
  const leave = document.getElementById("leave");
  if (leave) leave.onclick = async () => {
    await emitAck(EVENTS.ROOM_LEAVE, {});
    state.room = null; state.myId = null; state.me = null;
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
      <p class="muted">${room.rules.rounds} tur · ${room.rules.roundSeconds} saniye · ${room.rules.poolSize} harf · en az ${room.rules.minWordLength} harfli kelimeler · aynı turda tekrar puan getirmez.</p>
    </div>
  `));
  document.getElementById("copy").onclick = async () => {
    try { await navigator.clipboard.writeText(room.code); toast("Kod kopyalandı", "success"); }
    catch { toast("Kopyalanamadı: " + room.code); }
  };
  bindWaitingControls();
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
        ${round.jokerCount > 0 ? `<div class="letter joker" data-letter="">★</div>` : ""}
      </div>
      <p class="muted">Harflere tıkla veya klavyeden yaz. Son eklediğin harfe tekrar tıklarsan kelimeden silinir. Enter ile gönder.</p>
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
  };

  letterEls.forEach((el) => {
    el.onclick = () => {
      const letter = el.dataset.letter;
      if (!letter) return; // joker placeholder: no auto insertion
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
  input.addEventListener("input", syncLetterTiles);
  syncLetterTiles();

  const submit = async () => {
    const word = input.value.trim();
    if (!word) return;
    input.value = "";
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

function standingsTable(players, highlightId) {
  const rows = players.map((p, i) => {
    const words = (p.words || []).filter((w) => w.accepted).map((w) => w.word);
    return `
    <tr class="${p.playerId === highlightId ? "me" : ""}">
      <td>${i + 1}</td>
      <td class="stand-name">${esc(p.name)}</td>
      <td class="stand-words">${words.length ? esc(words.join(" - ")) : '<span class="muted">—</span>'}</td>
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
            <span class="${w.accepted ? "ok-text" : "bad-text"}">${w.accepted ? "✓" : "✕"} <span class="w">${esc(w.word)}</span>${w.accepted ? "" : ` <span class="muted">(${esc(reasonText(w.reason))})</span>`}</span>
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
  const next = document.getElementById("next");
  if (next) next.onclick = async () => {
    const res = await emitAck(EVENTS.GAME_START, {});
    if (!res.ok) toast(res.error || "Başlatılamadı", "error");
  };
}

function renderGameOver() {
  if (!state.gameOver) return;
  const g = state.gameOver;
  stopCountdown();
  const rows = g.standings.map((p, i) => `
    <div class="podium-row ${i === 0 ? "first" : ""}">
      <span class="podium-rank">${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : "#" + (i + 1)}</span>
      <span class="player-name">${esc(p.name)} ${p.playerId === state.myId ? '<span class="badge">SEN</span>' : ""}</span>
      <span class="podium-score">${p.totalScore}</span>
    </div>
  `).join("");

  const history = g.history.map((r) => `
    <tr><td>${r.roundIndex}</td><td class="w">${esc(r.letters.join(" "))}</td><td class="num">${Math.max(...r.players.map((p) => p.roundScore))}</td></tr>
  `).join("");

  app.innerHTML = "";
  app.appendChild(h(`
    <div class="card">
      <h1>Oyun Bitti</h1>
      <p class="subtitle">${g.totalRounds} tur sonunda genel sıralama</p>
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
    if (!res.ok) return toast(res.error || "Oda oluşturulamadı", "error");
    state.myId = res.playerId;
    state.room = res.room;
    state.roundEnd = null; state.gameOver = null;
    renderWaiting();
  };
  document.getElementById("leave").onclick = () => {
    state.room = null; state.myId = null; state.me = null;
    renderLogin();
  };
}

// boot
renderLogin();
