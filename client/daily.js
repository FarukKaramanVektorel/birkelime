// Solo puzzles: the daily puzzle (same letters for everyone today) and challenges (fresh letters
// shared by link). 90 seconds, one try each, result with leaderboard and missed words.
import { h, esc, toast, api, buzz, errorText, reasonText, meaningLink, formatDuration } from "./ui.js";
import { wordBoardHtml, mountWordBoard } from "./board.js";
import { loadStats, recordDaily, currentStreak, deviceId, savedName, saveName } from "./stats.js";

const app = () => document.getElementById("app");

// ---------------------------------------------------------------- modes

const DAILY = {
  kind: "daily",
  progressKey: "birkelime.daily.progress",
  progressId: (p) => p.date,
  eyebrow: (p) => `GÜNÜN BULMACASI #${p.number}`,
  load: () => api(`/api/daily?device=${encodeURIComponent(deviceId())}`),
  check: (word, used) => api("/api/daily/check", { word, used }),
  submit: (body) => api("/api/daily/submit", body),
  path: "/",
};

function challengeMode(id) {
  const base = `/api/challenge/${encodeURIComponent(id)}`;
  return {
    kind: "challenge",
    progressKey: "birkelime.challenge.progress",
    progressId: (p) => p.id,
    eyebrow: () => "MEYDAN OKUMA",
    load: () => api(`${base}?device=${encodeURIComponent(deviceId())}`),
    check: (word, used) => api(`${base}/check`, { word, used }),
    submit: (body) => api(`${base}/submit`, body),
    path: `/m/${id}`,
  };
}

function loadProgress(mode, id) {
  try {
    const p = JSON.parse(localStorage.getItem(mode.progressKey) || "null");
    // older daily progress stored the day as `date`
    return p && (p.id ?? p.date) === id ? p : null;
  } catch {
    return null;
  }
}
function saveProgress(mode, p) {
  try { localStorage.setItem(mode.progressKey, JSON.stringify(p)); } catch { /* ignore */ }
}
function clearProgress(mode) {
  try { localStorage.removeItem(mode.progressKey); } catch { /* ignore */ }
}
/** A challenge left half-played, so the home screen can offer to resume it. */
export function pendingChallengeId() {
  try { return JSON.parse(localStorage.getItem("birkelime.challenge.progress") || "null")?.id || null; } catch { return null; }
}

/** Keep the address bar in step with the screen, so a reload or a copied link lands here. */
function setPath(path) {
  if (location.pathname !== path) history.replaceState(null, "", path);
}

/** Interval that stops by itself once its element leaves the page. */
function tickWhile(elId, fn, ms = 1000) {
  fn();
  const t = setInterval(() => {
    if (!document.getElementById(elId)) return clearInterval(t);
    fn();
  }, ms);
  return t;
}

// ---------------------------------------------------------------- home cards

/** Card on the home screen: today's puzzle, streak, play/result button. */
export async function mountDailyCard(container, { onOpen }) {
  container.innerHTML = `<div class="card daily-card"><div class="muted">Günün bulmacası yükleniyor…</div></div>`;
  const res = await DAILY.load();
  if (!res.ok) {
    container.innerHTML = `<div class="card daily-card"><div class="muted">Günün bulmacası şu an yüklenemedi.</div></div>`;
    return;
  }
  const { puzzle, result } = res;
  const streak = currentStreak(loadStats(), puzzle.date);
  const inProgress = loadProgress(DAILY, puzzle.date);
  container.innerHTML = `
    <div class="card daily-card">
      <div class="daily-head">
        <div>
          <div class="eyebrow">GÜNÜN BULMACASI #${puzzle.number}</div>
          <h2 style="margin:4px 0 2px">Herkese aynı harfler, tek hak</h2>
          <div class="muted">${puzzle.durationSeconds} saniye · 2 sesli + 6 sessiz + ★ joker</div>
        </div>
        <div class="streak ${streak ? "on" : ""}" title="Üst üste oynanan gün">🔥 ${streak}</div>
      </div>
      ${result
        ? `<div class="daily-done">Bugün <strong>${result.score}</strong> puan · ${result.players} oyuncu içinde <strong>${result.rank}.</strong></div>
           <div class="row" style="margin-top:10px"><button class="primary" id="daily-open">Sonucu ve sıralamayı gör</button></div>
           <div class="muted" style="margin-top:8px">Yeni bulmaca: <span id="daily-next"></span></div>`
        : `<div class="row" style="margin-top:12px"><button class="primary big" id="daily-open">${inProgress ? "Devam et" : "Oyna"}</button></div>`}
    </div>`;
  document.getElementById("daily-open").onclick = () => onOpen();
  if (result) {
    const until = Date.now() + puzzle.nextPuzzleInMs;
    tickWhile("daily-next", () => {
      const el = document.getElementById("daily-next");
      if (el) el.textContent = formatDuration(until - Date.now());
    });
  }
}

/** Card on the home screen: start a challenge, or finish the one left open. */
export function challengeCardHtml() {
  const pending = pendingChallengeId();
  return `
    <div class="card challenge-card">
      <div class="eyebrow">MEYDAN OKU</div>
      <h2 style="margin:4px 0 2px">Arkadaşına aynı harfleri gönder</h2>
      <p class="muted" style="margin:0 0 12px">Yeni harflerle 90 saniye oyna, linki gönder. Kim daha çok puan yapacak?</p>
      <div class="row">
        ${pending ? `<button class="primary" id="challenge-resume">Yarım kalanı bitir</button>` : ""}
        <button class="${pending ? "ghost" : "primary"}" id="challenge-new">⚔️ Meydan okuma başlat</button>
      </div>
    </div>`;
}

export function bindChallengeCard({ goHome }) {
  const pending = pendingChallengeId();
  document.getElementById("challenge-new").onclick = () => openNewChallenge({ goHome });
  if (pending) document.getElementById("challenge-resume").onclick = () => openChallenge(pending, { goHome });
}

// ---------------------------------------------------------------- entry points

export async function openDaily({ goHome }) {
  const res = await DAILY.load();
  if (!res.ok) return toast(errorText(res.error, "Bulmaca yüklenemedi"), "error");
  if (res.result) return renderResult(DAILY, res.result, { goHome });
  const progress = loadProgress(DAILY, res.puzzle.date);
  if (progress) return renderPlay(DAILY, res.puzzle, progress, { goHome });
  renderIntro(DAILY, res.puzzle, { goHome });
}

/** Opened from a /m/ABC123 link or from the home card. */
export async function openChallenge(id, { goHome }) {
  const mode = challengeMode(id);
  app().innerHTML = `<div class="card"><h2>Meydan okuma yükleniyor…</h2></div>`;
  const res = await mode.load();
  if (!res.ok) {
    if (pendingChallengeId() === id) clearProgress(mode);
    setPath("/");
    goHome();
    return toast(errorText(res.error, "Meydan okuma açılamadı"), "error");
  }
  setPath(mode.path);
  if (res.result) return renderResult(mode, res.result, { goHome });
  const progress = loadProgress(mode, res.puzzle.id);
  if (progress) return renderPlay(mode, res.puzzle, progress, { goHome });
  renderIntro(mode, res.puzzle, { goHome });
}

/** A new challenge: pick a name, then the server deals fresh letters. */
export function openNewChallenge({ goHome }) {
  renderIntro(null, null, { goHome });
}

// ---------------------------------------------------------------- screens

const RULES_HTML = (seconds) => `
  <li>Herkes aynı 8 harfi görür: <strong>2 sesli + 6 sessiz</strong> ve bir <strong>★ joker</strong>.</li>
  <li><strong>${seconds} saniyen</strong> var; olabildiğince çok kelime bul. Uzun kelime çok puan: 3→3, 4→5, 5→8, 6→13, 7+→21.</li>
  <li>Ekli haller de geçerli: <em>kalemi, geldi, istiyorum</em>.</li>
  <li>Tek hakkın var. Sonunda sıralamanı ve kaçırdığın kelimeleri görürsün.</li>`;

/** mode = null means "new challenge": the puzzle is created when the player presses Başla. */
function renderIntro(mode, puzzle, { goHome }) {
  const creating = !mode;
  let heading = "Hazır mısın?";
  let lead = "";
  if (creating) {
    heading = "Meydan okuma başlat";
    lead = `<p class="subtitle" style="margin-bottom:10px">Yeni harflerle önce sen oyna. Bitince linki arkadaşlarına gönder; aynı harflerle seni geçmeye çalışsınlar.</p>`;
  } else if (mode.kind === "challenge") {
    heading = `${esc(puzzle.creatorName)} sana meydan okudu!`;
    lead = `<p class="subtitle" style="margin-bottom:10px">${puzzle.creatorScore != null
      ? `<strong class="accent-num">${puzzle.creatorScore}</strong> puan yaptı. Geçebilir misin?`
      : "Aynı harflerle kim daha çok puan yapacak?"}${puzzle.players > 1 ? ` · ${puzzle.players} kişi oynadı` : ""}</p>`;
  }
  app().innerHTML = "";
  app().appendChild(h(`
    <div class="card">
      <div class="eyebrow">${creating ? "MEYDAN OKUMA" : esc(mode.eyebrow(puzzle))}</div>
      <h1>${heading}</h1>
      ${lead}
      <ul class="rules">${RULES_HTML(puzzle?.durationSeconds || 90)}</ul>
      <label for="solo-name">Sıralamada görünecek adın</label>
      <input id="solo-name" type="text" maxlength="24" placeholder="Adın (isteğe bağlı)" value="${esc(savedName())}" />
      <div class="row" style="margin-top:14px">
        <button class="primary big" id="solo-start">Başla</button>
        <button class="ghost" id="solo-back">Geri</button>
      </div>
    </div>
  `));
  document.getElementById("solo-back").onclick = () => { setPath("/"); goHome(); };
  const startBtn = document.getElementById("solo-start");
  startBtn.onclick = async () => {
    const name = document.getElementById("solo-name").value.trim();
    if (name) saveName(name);
    let m = mode;
    let p = puzzle;
    if (creating) {
      startBtn.disabled = true;
      const res = await api("/api/challenge", { deviceId: deviceId(), name });
      if (!res.ok) {
        startBtn.disabled = false;
        return toast(errorText(res.error, "Meydan okuma başlatılamadı"), "error");
      }
      p = res.puzzle;
      m = challengeMode(p.id);
      setPath(m.path);
    }
    const progress = { id: m.progressId(p), startedAt: Date.now(), words: [], name };
    saveProgress(m, progress);
    renderPlay(m, p, progress, { goHome });
  };
}

function renderPlay(mode, puzzle, progress, { goHome }) {
  const endsAt = progress.startedAt + puzzle.durationSeconds * 1000;
  if (Date.now() >= endsAt) return finish(mode, progress, { goHome });

  app().innerHTML = "";
  app().appendChild(h(`
    <div class="card">
      <div class="row" style="align-items:center;justify-content:space-between">
        <div>
          <div class="eyebrow">${esc(mode.eyebrow(puzzle))}</div>
          <div class="muted">Puan: <strong id="d-score" class="accent-num">0</strong> · <span id="d-count">0</span> kelime${mode.kind === "challenge" && puzzle.creatorScore != null ? ` · hedef <strong>${puzzle.creatorScore}</strong>` : ""}</div>
        </div>
        <div style="text-align:right">
          <div class="muted">Kalan süre</div>
          <div id="d-timer" class="timer">--</div>
        </div>
      </div>
    </div>
    <div class="card">${wordBoardHtml(puzzle)}</div>
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h3 style="margin:0">Bulduğun kelimeler</h3>
        <button class="ghost small" id="d-finish">Bitir</button>
      </div>
      <div id="d-words" class="list"></div>
    </div>
  `));

  let finished = false;
  let newest = null;
  const words = progress.words; // accepted: [{word, points, lemma, at}]
  const attempts = []; // rejected attempts this session, only for display
  const renderWords = () => {
    const score = words.reduce((s, w) => s + w.points, 0);
    document.getElementById("d-score").textContent = score;
    document.getElementById("d-count").textContent = words.length;
    const all = [...attempts, ...words.map((w) => ({ ...w, accepted: true }))].sort((a, b) => (b.at || 0) - (a.at || 0));
    document.getElementById("d-words").innerHTML = all.map((w) => `
      <div class="word-item ${w.at === newest ? "new" : ""}">
        <span class="${w.accepted ? "ok-text" : "bad-text"}">${w.accepted ? "✓" : "✕"} <span class="w">${esc(w.word)}</span>${w.accepted ? "" : ` <span class="muted">(${esc(reasonText(w.reason))})</span>`}</span>
        <span class="pts ${w.accepted ? "ok-text" : "bad-text"}">${w.accepted ? "+" + w.points : "0"}</span>
      </div>`).join("");
  };

  const board = mountWordBoard({
    letters: puzzle.letters,
    jokerCount: puzzle.jokerCount,
    onSubmit: async (word) => {
      const res = await mode.check(word, words.map((w) => w.word));
      if (finished) return;
      const at = Date.now();
      newest = at;
      if (res.ok) {
        if (!words.some((w) => w.word === res.word)) {
          words.push({ word: res.word, points: res.points, lemma: res.lemma, at });
          saveProgress(mode, progress);
          buzz();
        }
      } else {
        attempts.push({ word: res.word || word, reason: res.reason || res.error, accepted: false, at });
        toast(res.reason ? reasonText(res.reason) : errorText(res.error), "error");
      }
      renderWords();
    },
  });
  renderWords();

  const end = () => {
    if (finished) return;
    finished = true;
    board.disable();
    finish(mode, progress, { goHome });
  };
  document.getElementById("d-finish").onclick = () => {
    if (confirm("Bitirmek istiyor musun? Bunu tekrar oynayamazsın.")) end();
  };
  tickWhile("d-timer", () => {
    const el = document.getElementById("d-timer");
    if (!el) return;
    const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    el.textContent = String(left).padStart(2, "0");
    el.classList.toggle("low", left <= 10);
    if (left === 0) end();
  }, 250);
}

async function finish(mode, progress, { goHome }) {
  app().innerHTML = `<div class="card"><h2>Sonuçlar hesaplanıyor…</h2></div>`;
  const res = await mode.submit({
    deviceId: deviceId(),
    name: progress.name || savedName(),
    words: progress.words.map((w) => w.word),
  });
  if (!res.ok) {
    app().innerHTML = `<div class="card"><h2>Sonuç gönderilemedi</h2><p class="muted">${esc(errorText(res.error))}</p><button class="primary" id="retry">Tekrar dene</button></div>`;
    document.getElementById("retry").onclick = () => finish(mode, progress, { goHome });
    return;
  }
  clearProgress(mode);
  if (mode.kind === "daily") recordDaily(res.date, res.score);
  renderResult(mode, res, { goHome });
}

// ---------------------------------------------------------------- sharing

const LENGTH_SQUARES = { 3: "⬜", 4: "🟨", 5: "🟩", 6: "🟦" };
const squareFor = (len) => LENGTH_SQUARES[len] || "🟪";
const squaresFor = (words) => [...words].sort((a, b) => a.word.length - b.word.length).slice(0, 24).map((w) => squareFor(w.word.length)).join("");

export function shareText(result, url = location.origin) {
  const longest = result.words.reduce((m, w) => Math.max(m, w.word.length), 0);
  return [
    `Lafzen · Günün Bulmacası #${result.number}`,
    `🏆 ${result.score} puan · ${result.words.length} kelime${result.rank ? ` · ${result.rank}./${result.players}` : ""}`,
    squaresFor(result.words) || "—",
    longest ? `En uzun kelimem: ${longest} harf` : "",
    url,
  ].filter(Boolean).join("\n");
}

export function challengeShareText(result, origin = location.origin) {
  return [
    "Lafzen · Meydan okuma ⚔️",
    `🏆 ${result.score} puan · ${result.words.length} kelime`,
    squaresFor(result.words) || "—",
    "Aynı harflerle beni geçebilir misin?",
    `${origin}/m/${result.id}`,
  ].join("\n");
}

async function share(text) {
  try {
    if (navigator.share) await navigator.share({ text });
    else {
      await navigator.clipboard.writeText(text);
      toast("Kopyalandı, istediğin yere yapıştır", "success");
    }
  } catch (err) {
    if (err?.name !== "AbortError") {
      try { await navigator.clipboard.writeText(text); toast("Kopyalandı", "success"); }
      catch { toast("Paylaşılamadı", "error"); }
    }
  }
}

// ---------------------------------------------------------------- result

/** One line comparing you with the person who sent the challenge. */
function rivalLine(result) {
  if (result.isCreator) {
    return result.players > 1
      ? `${result.players} kişi oynadı · sıran <strong>${result.rank}.</strong>`
      : "Şimdi linki gönder; arkadaşların aynı harflerle seni geçmeye çalışsın.";
  }
  const creator = result.leaderboard.find((e) => e.isCreator);
  if (!creator) return `${result.players} oyuncu içinde <strong>${result.rank}.</strong>`;
  const diff = result.score - creator.score;
  if (diff > 0) return `🎉 <strong>${esc(creator.name)}</strong> adlı rakibini ${diff} puan farkla geçtin!`;
  if (diff === 0) return `Berabere! İkiniz de ${result.score} puan.`;
  return `<strong>${esc(creator.name)}</strong> ${-diff} puan önde. Sen de yeni bir meydan okuma başlat!`;
}

function renderResult(mode, result, { goHome }) {
  const isDaily = mode.kind === "daily";
  setPath(mode.path);
  const stats = loadStats();
  const streak = isDaily ? currentStreak(stats, result.date) : 0;
  const words = [...result.words].sort((a, b) => b.points - a.points || b.word.length - a.word.length);
  const leave = () => { setPath("/"); goHome(); };
  app().innerHTML = "";
  app().appendChild(h(`
    <div class="card result-hero">
      <div class="eyebrow">${isDaily ? `GÜNÜN BULMACASI #${result.number}` : "MEYDAN OKUMA"}</div>
      <div class="big-score">${result.score}<span>puan</span></div>
      ${isDaily
        ? `<div class="result-line">${result.words.length} kelime · ${result.players} oyuncu içinde <strong>${result.rank}.</strong>${result.players > 1 ? ` · oyuncuların <strong>%${result.percentile}</strong>'inden iyi` : ""}</div>
           <div class="stat-row">
             <div><strong>🔥 ${streak}</strong><span>seri</span></div>
             <div><strong>${stats.daily.played}</strong><span>oynanan</span></div>
             <div><strong>${stats.daily.best}</strong><span>en iyi</span></div>
             <div><strong>${stats.daily.maxStreak}</strong><span>en uzun seri</span></div>
           </div>`
        : `<div class="result-line">${result.words.length} kelime · ${rivalLine(result)}</div>`}
      <div class="row" style="margin-top:14px;justify-content:center">
        <button class="primary big" id="share">${isDaily ? "Sonucu paylaş" : "⚔️ Linki gönder"}</button>
        ${isDaily ? "" : `<button class="secondary" id="again">Yeni meydan okuma</button>`}
        <button class="ghost" id="home">Ana sayfa</button>
      </div>
      ${isDaily ? `<div class="muted" style="margin-top:10px">Yeni bulmaca: <span id="next-puzzle"></span></div>` : ""}
    </div>
    <div class="card">
      <h3>Bulduğun kelimeler</h3>
      <div class="chips">${words.length ? words.map((w) => `<span class="chip">${meaningLink(w)} <b>+${w.points}</b></span>`).join("") : '<span class="muted">Kelime bulamadın — bir dahaki sefere!</span>'}</div>
    </div>
    <div class="card">
      <h3>Kaçırdığın güzel kelimeler</h3>
      <p class="muted" style="margin-top:0">Bu harflerle yaygın kullanılan ${result.possibleWords} kelime kurulabiliyordu.</p>
      <div class="chips">${result.missed.map((w) => `<span class="chip missed">${meaningLink(w)} <b>+${w.points}</b></span>`).join("")}</div>
    </div>
    <div class="card">
      <h3>${isDaily ? "Bugünün sıralaması" : "Bu meydan okumanın sıralaması"}</h3>
      <table class="standings"><thead><tr><th>#</th><th>Oyuncu</th><th class="num">Kelime</th><th class="num">Puan</th></tr></thead>
      <tbody>${result.leaderboard.map((e) => `<tr class="${e.me ? "me" : ""}"><td>${e.rank}</td><td class="stand-name">${esc(e.name)}${e.me ? " (sen)" : ""}${e.isCreator ? " ⚔️" : ""}</td><td class="num">${e.wordCount}</td><td class="num">${e.score}</td></tr>`).join("")}</tbody></table>
    </div>
  `));
  document.getElementById("home").onclick = leave;
  document.getElementById("share").onclick = () => share(isDaily ? shareText(result) : challengeShareText(result));
  if (!isDaily) document.getElementById("again").onclick = () => openNewChallenge({ goHome: leave });
  if (isDaily) {
    const until = Date.now() + result.nextPuzzleInMs;
    tickWhile("next-puzzle", () => {
      const el = document.getElementById("next-puzzle");
      if (el) el.textContent = formatDuration(until - Date.now());
    });
  }
}
