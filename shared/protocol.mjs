export const EVENTS = {
  ROOM_CREATE: "room:create",
  ROOM_JOIN: "room:join",
  ROOM_LEAVE: "room:leave",
  ROOM_READY: "room:ready",
  ROOM_STATE: "room:state",

  GAME_START: "game:start", // client -> server (owner requests start / next round)
  GAME_START_BOTS: "game:start-bots", // client -> server (owner alone starts with 3 bots)

  ROUND_START: "round:start", // server -> room
  WORD_SUBMIT: "word:submit", // client -> server
  WORD_RESULT: "word:result", // server -> client
  ROUND_END: "round:end", // server -> room
  GAME_OVER: "game:over", // server -> room

  QUICK_JOIN: "quick:join", // client -> server: find me a game (matchmaking)
  QUICK_LEAVE: "quick:leave", // client -> server: stop searching
  QUICK_MATCHED: "quick:matched", // server -> client: you were placed in a room (join snapshot)
};

export const ROOM_STATUS = {
  LOBBY: "LOBBY",
  IN_ROUND: "IN_ROUND",
  ROUND_END: "ROUND_END",
  GAME_END: "GAME_END",
};
