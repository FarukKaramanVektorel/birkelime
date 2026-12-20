// Service worker: makes the game installable and keeps the app shell available on a flaky connection.
// Network first, so a new deploy is picked up on the next load; the cache is only a fallback.
// Live data (/api, /socket.io) is never cached.
const CACHE = "birkelime-v1";
const SHELL = ["/", "/styles.css", "/app.js", "/ui.js", "/board.js", "/stats.js", "/daily.js",
  "/shared/protocol.mjs", "/shared/rules.mjs", "/manifest.webmanifest", "/icons/icon-192.png", "/favicon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/socket.io")) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === "navigate" ? caches.match("/") : Response.error()))),
  );
});
