// Keep in sync with shared/protocol.mjs — same WebSocket contract as the web client.
export const EVENTS = {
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
  QUICK_JOIN: "quick:join",
  QUICK_LEAVE: "quick:leave",
  QUICK_MATCHED: "quick:matched",
};

import { Platform } from "react-native";

// Android emulator reaches the host machine via 10.0.2.2 (localhost is the emulator itself).
// On a real device set EXPO_PUBLIC_SERVER_URL to the computer's LAN address, and use https
// for release builds (Android blocks plain http there by default).
export const SERVER_URL =
  process.env.EXPO_PUBLIC_SERVER_URL ||
  (Platform.OS === "android" ? "http://10.0.2.2:3000" : "http://localhost:3000");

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
