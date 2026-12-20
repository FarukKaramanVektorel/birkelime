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
};

export const SERVER_URL =
  process.env.EXPO_PUBLIC_SERVER_URL || "http://localhost:3000";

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
