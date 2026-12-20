// Daily puzzle: same letters for everyone today, 90 seconds, one try, shareable result.
import { h, esc, toast, api, errorText, reasonText, meaningLink, formatDuration } from "./ui.js";
import { wordBoardHtml, mountWordBoard } from "./board.js";
import { loadStats, recordDaily, currentStreak, deviceId, savedName, saveName } from "./stats.js";

const PROGRESS_KEY = "birkelime.daily.progress";
const app = () => document.getElementById("app");

function loadProgress(date) {
  try {
    const p = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "null");
    return p && p.date === date ? p : null;
  } catch {
    return null;
  }
}
function saveProgress(p) {
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}
function clearProgress() {
  try { localStorage.removeItem(PROGRESS_KEY); } catch { /* ignore */ }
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

// ---------------------------------------------------------------- home card

/** Card on the home screen: today's puzzle, streak, play/result button. */
export async function mountDailyCard(container, { onOpen }) {
  container.innerHTML = `<div class="card daily-card"><div class="muted">Günün bulmacası yükleniyor…</div></div>`;
  const res = await api(`/api/daily?device=${encodeURIComponent(deviceId())}`);
  if (!res.ok) {
    container.innerHTML = `<div class="card daily-card"><div class="muted">Günün bulmacası şu an yüklenemedi.</div></div>`;
    return;
  }
  const { puzzle, result } = res;
  const stats = loadStats();
  const streak = currentStreak(stats, puzzle.date);
  const inProgress = loadProgress(puzzle.date);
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

// ---------------------------------------------------------------- screens

export async function openDaily({ goHome }) {
  const res = await api(`/api/daily?device=${encodeURIComponent(deviceId())}`);
  if (!res.ok) return toast(errorText(res.error, "Bulmaca yüklenemedi"), "error");
  if (res.result) return renderResult(res.result, { goHome });
  const progress = loadProgress(res.puzzle.date);
  if (progress) return renderPlay(res.puzzle, progress, { goHome });
  renderIntro(res.puzzle, { goHome });
}

function renderIntro(puzzle, { goHome }) {
  app().innerHTML = "";
  app().appendChild(h(`
    <div class="card">
      <div class="eyebrow">GÜNÜN BULMACASI #${puzzle.number}</div>
      <h1>Hazır mısın?</h1>
      <ul class="rules">
        <li>Bugün herkes aynı 8 harfi görür: <strong>2 sesli + 6 sessiz</strong> ve bir <strong>★ joker</strong>.</li>
        <li><strong>${puzzle.durationSeconds} saniyen</strong> var; olabildiğince çok kelime bul. Uzun kelime çok puan: 3→3, 4→5, 5→8, 6→13, 7+→21.</li>
        <li>Ekli haller de geçerli: <em>kalemi, geldi, istiyorum</em>.</li>
        <li>Tek hakkın var. Sonunda sıralamanı ve kaçırdığın kelimeleri görürsün.</li>
      </ul>
      <label for="daily-name">Sıralamada görünecek adın</label>
      <input id="daily-name" type="text" maxlength="24" placeholder="Adın (isteğe bağlı)" value="${esc(savedName())}" />
      <div class="row" style="margin-top:14px">
        <button class="primary big" id="daily-start">Başla</button>
        <button class="ghost" id="daily-back">Geri</button>
      </div>
    </div>
  `));
  document.getElementById("daily-back").onclick = goHome;
  document.getElementById("daily-start").onclick = () => {
    const name = document.getElementById("daily-name").value.trim();
    if (name) saveName(name);
    const progress = { date: puzzle.date, startedAt: Date.now(), words: [], name };
    saveProgress(progress);
    renderPlay(puzzle, progress, { goHome });
  };
}

function renderPlay(puzzle, progress, { goHome }) {
  const endsAt = progress.startedAt + puzzle.durationSeconds * 1000;
  if (Date.now() >= endsAt) return finish(puzzle, progress, { goHome });

  app().innerHTML = "";
  app().appendChild(h(`
    <div class="card">
      <div class="row" style="align-items:center;justify-content:space-between">
        <div>
          <div class="eyebrow">GÜNÜN BULMACASI #${puzzle.number}</div>
          <div class="muted">Puan: <strong id="d-score" class="accent-num">0</strong> · <span id="d-count">0</span> kelime</div>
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
  const words = progress.words; // accepted: [{word, points, lemma}]
  const attempts = []; // rejected attempts this session, only for display
  const renderWords = () => {
    const score = words.reduce((s, w) => s + w.points, 0);
    document.getElementById("d-score").textContent = score;
    document.getElementById("d-count").textContent = words.length;
    const all = [...attempts, ...words.map((w) => ({ ...w, accepted: true }))].sort((a, b) => (b.at || 0) - (a.at || 0));
    document.getElementById("d-words").innerHTML = all.map((w) => `
      <div class="word-item">
        <span class="${w.accepted ? "ok-text" : "bad-text"}">${w.accepted ? "✓" : "✕"} <span class="w">${esc(w.word)}</span>${w.accepted ? "" : ` <span class="muted">(${esc(reasonText(w.reason))})</span>`}</span>
        <span class="pts ${w.accepted ? "ok-text" : "bad-text"}">${w.accepted ? "+" + w.points : "0"}</span>
      </div>`).join("");
  };

  const board = mountWordBoard({
    letters: puzzle.letters,
    jokerCount: puzzle.jokerCount,
    onSubmit: async (word) => {
      const res = await api("/api/daily/check", { word, used: words.map((w) => w.word) });
      if (finished) return;
      if (res.ok) {
        if (!words.some((w) => w.word === res.word)) {
          words.push({ word: res.word, points: res.points, lemma: res.lemma, at: Date.now() });
          saveProgress(progress);
        }
      } else {
        attempts.push({ word: res.word || word, reason: res.reason || res.error, accepted: false, at: Date.now() });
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
    finish(puzzle, progress, { goHome });
  };
  document.getElementById("d-finish").onclick = () => {
    if (confirm("Bitirmek istiyor musun? Bugün tekrar oynayamazsın.")) end();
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

async function finish(puzzle, progress, { goHome }) {
  app().innerHTML = `<div class="card"><h2>Sonuçlar hesaplanıyor…</h2></div>`;
  const res = await api("/api/daily/submit", {
    deviceId: deviceId(),
    name: progress.name || savedName(),
    words: progress.words.map((w) => w.word),
  });
  if (!res.ok) {
    app().innerHTML = `<div class="card"><h2>Sonuç gönderilemedi</h2><p class="muted">${esc(errorText(res.error))}</p><button class="primary" id="retry">Tekrar dene</button></div>`;
    document.getElementById("retry").onclick = () => finish(puzzle, progress, { goHome });
    return;
  }
  clearProgress();
  recordDaily(res.date, res.score);
  renderResult(res, { goHome });
}

const LENGTH_SQUARES = { 3: "⬜", 4: "🟨", 5: "🟩", 6: "🟦" };
const squareFor = (len) => LENGTH_SQUARES[len] || "🟪";

export function shareText(result, url = location.origin) {
  const squares = [...result.words]
    .sort((a, b) => a.word.length - b.word.length)
    .slice(0, 24)
    .map((w) => squareFor(w.word.length))
    .join("");
  const longest = result.words.reduce((m, w) => Math.max(m, w.word.length), 0);
  return [
    `Bir Kelime · Günün Bulmacası #${result.number}`,
    `🏆 ${result.score} puan · ${result.words.length} kelime${result.rank ? ` · ${result.rank}./${result.players}` : ""}`,
    squares || "—",
    longest ? `En uzun kelimem: ${longest} harf` : "",
    url,
  ].filter(Boolean).join("\n");
}

function renderResult(result, { goHome }) {
  const stats = loadStats();
  const streak = currentStreak(stats, result.date);
  const words = [...result.words].sort((a, b) => b.points - a.points || b.word.length - a.word.length);
  app().innerHTML = "";
  app().appendChild(h(`
    <div class="card result-hero">
      <div class="eyebrow">GÜNÜN BULMACASI #${result.number}</div>
      <div class="big-score">${result.score}<span>puan</span></div>
      <div class="result-line">${result.words.length} kelime · ${result.players} oyuncu içinde <strong>${result.rank}.</strong>${result.players > 1 ? ` · oyuncuların <strong>%${result.percentile}</strong>'inden iyi` : ""}</div>
      <div class="stat-row">
        <div><strong>🔥 ${streak}</strong><span>seri</span></div>
        <div><strong>${stats.daily.played}</strong><span>oynanan</span></div>
        <div><strong>${stats.daily.best}</strong><span>en iyi</span></div>
        <div><strong>${stats.daily.maxStreak}</strong><span>en uzun seri</span></div>
      </div>
      <div class="row" style="margin-top:14px;justify-content:center">
        <button class="primary big" id="share">Sonucu paylaş</button>
        <button class="ghost" id="home">Ana sayfa</button>
      </div>
      <div class="muted" style="margin-top:10px">Yeni bulmaca: <span id="next-puzzle"></span></div>
    </div>
    <div class="card">
      <h3>Bulduğun kelimeler</h3>
      <div class="chips">${words.length ? words.map((w) => `<span class="chip">${meaningLink(w)} <b>+${w.points}</b></span>`).join("") : '<span class="muted">Kelime bulamadın — yarın tekrar dene!</span>'}</div>
    </div>
    <div class="card">
      <h3>Kaçırdığın güzel kelimeler</h3>
      <p class="muted" style="margin-top:0">Bugünkü harflerle yaygın kullanılan ${result.possibleWords} kelime kurulabiliyordu.</p>
      <div class="chips">${result.missed.map((w) => `<span class="chip missed">${meaningLink(w)} <b>+${w.points}</b></span>`).join("")}</div>
    </div>
    <div class="card">
      <h3>Bugünün sıralaması</h3>
      <table class="standings"><thead><tr><th>#</th><th>Oyuncu</th><th class="num">Kelime</th><th class="num">Puan</th></tr></thead>
      <tbody>${result.leaderboard.map((e) => `<tr class="${e.me ? "me" : ""}"><td>${e.rank}</td><td class="stand-name">${esc(e.name)}${e.me ? " (sen)" : ""}</td><td class="num">${e.wordCount}</td><td class="num">${e.score}</td></tr>`).join("")}</tbody></table>
    </div>
  `));
  document.getElementById("home").onclick = goHome;
  document.getElementById("share").onclick = async () => {
    const text = shareText(result);
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast("Sonuç kopyalandı, istediğin yere yapıştır", "success");
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        try { await navigator.clipboard.writeText(text); toast("Sonuç kopyalandı", "success"); }
        catch { toast("Paylaşılamadı", "error"); }
      }
    }
  };
  const until = Date.now() + result.nextPuzzleInMs;
  tickWhile("next-puzzle", () => {
    const el = document.getElementById("next-puzzle");
    if (el) el.textContent = formatDuration(until - Date.now());
  });
}
