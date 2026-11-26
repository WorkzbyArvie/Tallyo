/*
 * Register app-shell service worker.
 *
 * Network-first for the register page and its static assets, falling back to the last
 * cached copy when offline. It never serves stale code while online, so it is safe in
 * development too. API calls are NOT cached here: the register handles offline itself
 * (IndexedDB bootstrap cache + sales outbox). Back-office pages are not cached.
 */
const CACHE = "pos-shell-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

function cacheable(url, request) {
  if (request.method !== "GET" || url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/admin")) return false;
  if (url.pathname.startsWith("/_next/webpack-hmr")) return false;
  return url.pathname.startsWith("/pos") || url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/_next/image") || url.pathname === "/favicon.ico";
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (!cacheable(url, event.request)) return;
  // Page navigations are cached by path (ignoring query strings); assets by full URL.
  const key = event.request.mode === "navigate" ? new Request(url.pathname) : event.request;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(event.request);
        if (res.ok && res.type === "basic") await cache.put(key, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(key);
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});
