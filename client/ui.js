// Shared UI helpers for every screen.

export function h(html) {
  // Keep all root elements (a <template> would only expose the first one).
  const wrap = document.createElement("div");
  wrap.innerHTML = html.trim();
  return wrap;
}

export function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export const ERROR_TEXTS = {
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
  RATE_LIMIT: "Çok hızlı istek gönderildi, biraz bekle",
  BAD_DEVICE: "Cihaz kimliği geçersiz",
  ALREADY_QUEUED: "Zaten rakip aranıyor",
  CHALLENGE_NOT_FOUND: "Meydan okuma bulunamadı ya da süresi doldu",
  CHALLENGE_FULL: "Bu meydan okuma doldu",
  NOT_QUEUED: "Rakip aramıyorsun",
  YANIT_YOK: "Sunucudan yanıt gelmedi",
  BAĞLANTI_YOK: "Sunucuya bağlı değilsin",
  BAĞLANTI_ZAMAN_AŞIMI: "Sunucuya bağlanılamadı",
};

export function errorText(code, fallback) {
  return ERROR_TEXTS[code] || fallback || code || "Bilinmeyen hata";
}

export function reasonText(reason) {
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

/** Short vibration on phones that support it (accepted word). */
export function buzz(ms = 12) {
  try { navigator.vibrate?.(ms); } catch { /* not supported */ }
}

export function toast(msg, kind = "") {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = `toast ${kind}`;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 2600);
}

/** Meaning lookup for a played word (inflected forms link to their dictionary lemma). */
export function meaningLink(w) {
  const q = encodeURIComponent(`${w.lemma || w.word} anlamı TDK`);
  return `<a class="w meaning" href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener" title="Anlamına bak">${esc(w.word)}</a>`;
}

/** "5 sa 12 dk" style countdown text. */
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  if (hh) return `${hh} sa ${String(mm).padStart(2, "0")} dk`;
  return `${mm}:${String(ss).padStart(2, "0")}`;
}

export async function api(path, body) {
  try {
    const res = await fetch(path, body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && data.ok === undefined) return { ok: false, error: res.status === 429 ? "RATE_LIMIT" : "SERVER_ERROR" };
    return data;
  } catch {
    return { ok: false, error: "BAĞLANTI_YOK" };
  }
}

/** Points per word length, same table as the server (shared/rules.mjs). */
export function pointsForLength(len) {
  return len >= 7 ? 21 : ({ 3: 3, 4: 5, 5: 8, 6: 13 }[len] || 0);
}
