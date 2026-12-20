// The letter board used by both multiplayer rounds and the daily puzzle:
// letter tiles, the joker (★) with its letter picker, and the word input.
import { esc, toast } from "./ui.js";

export const VOWEL_LETTERS = [..."aeıioöuü"];
export const CONSONANT_LETTERS = [..."bcçdfgğhjklmnprsştvyz"];

/**
 * Which letters of `word` must come from the joker: every copy of a letter beyond what the
 * pool holds. Returns the indexes (in the word) that the joker covers.
 */
export function jokerPositions(word, poolCounts) {
  const seen = new Map();
  const out = [];
  [...word].forEach((c, i) => {
    const n = (seen.get(c) || 0) + 1;
    seen.set(c, n);
    if (n > (poolCounts.get(c) || 0)) out.push(i);
  });
  return out;
}

export function wordBoardHtml({ letters, jokerCount }) {
  return `
    <div class="letters" id="letters">
      ${letters.map((l, i) => `<div class="letter" data-letter="${esc(l)}" data-i="${i}">${esc(l)}</div>`).join("")}
      ${jokerCount > 0 ? `<div class="letter joker" id="joker" title="Joker: istediğin harf yerine geçer">★</div>` : ""}
    </div>
    ${jokerCount > 0 ? `
    <div id="joker-picker" class="joker-picker" hidden>
      <div class="muted">Joker hangi harf olsun?</div>
      <div class="jp-row"><span class="jp-label">Sesli</span>${VOWEL_LETTERS.map((l) => `<button class="jp" data-jl="${l}">${l}</button>`).join("")}</div>
      <div class="jp-row"><span class="jp-label">Sessiz</span>${CONSONANT_LETTERS.map((l) => `<button class="jp" data-jl="${l}">${l}</button>`).join("")}</div>
    </div>` : ""}
    <p class="muted">Harflere tıkla veya klavyeden yaz. Son eklediğin harfe tekrar tıklarsan kelimeden silinir. ${jokerCount > 0 ? "★ joker, kelime başına bir kez istediğin sesli ya da sessiz harfin yerine geçer (havuzda olmayan bir harfi yazarsan otomatik joker sayılır). " : ""}Enter ile gönder.</p>
    <p id="word-hint" class="bad-text" hidden></p>
    <div class="submit-row">
      <input id="word" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Kelimeni yaz" maxlength="12" />
      <button class="primary" id="send">Gönder</button>
    </div>
  `;
}

/**
 * Wire up a board rendered with wordBoardHtml. `onSubmit(word)` is called with the
 * lowercase word; the input is cleared first so the player can keep typing.
 */
export function mountWordBoard({ letters, jokerCount = 0, onSubmit }) {
  const input = document.getElementById("word");
  const letterEls = [...document.querySelectorAll("[data-letter]")];
  const poolCounts = new Map();
  for (const l of letters) poolCounts.set(l, (poolCounts.get(l) || 0) + 1);
  let usedStack = []; // clicked tiles in click order; the last element is the last written letter
  let disabled = false;

  const countInInput = (letter) => [...input.value].filter((c) => c === letter).length;
  const jokerEl = document.getElementById("joker");
  const pickerEl = document.getElementById("joker-picker");
  const hintEl = document.getElementById("word-hint");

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
      const used = usedStack.includes(el);
      const available = poolCounts.get(l) || 0;
      const quotaFull = !used && countInInput(l) >= available;
      const isLast = used && el === lastEl && input.value.endsWith(l);
      el.classList.toggle("used", (used && !isLast) || quotaFull);
      el.classList.toggle("last", isLast);
      if (isLast) el.title = "Silmek için tekrar tıkla";
      else el.removeAttribute("title");
    }
    syncJoker();
  };

  letterEls.forEach((el) => {
    el.onclick = () => {
      if (disabled) return;
      const letter = el.dataset.letter;
      if (usedStack.includes(el)) {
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
      if (countInInput(letter) >= (poolCounts.get(letter) || 0)) return; // no more of this letter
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

  if (jokerEl) {
    jokerEl.onclick = () => {
      if (disabled) return;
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

  const submit = () => {
    if (disabled) return;
    const word = input.value.trim();
    if (!word) return;
    input.value = "";
    if (pickerEl) pickerEl.hidden = true;
    syncLetterTiles();
    input.focus();
    onSubmit(word);
  };
  document.getElementById("send").onclick = submit;
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  syncLetterTiles();
  input.focus();

  return {
    disable() {
      disabled = true;
      input.disabled = true;
      document.getElementById("send").disabled = true;
      if (pickerEl) pickerEl.hidden = true;
    },
  };
}
