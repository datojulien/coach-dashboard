// An explicit same-origin shell allowlist keeps credentials, callbacks and all API data out of Cache Storage.
const prefix = "training-room-shell-" + new URL(self.registration.scope).pathname + "-";
const cacheName = prefix + "v13";
const shell = ["./", "./index.html", "./app.js", "./model.mjs", "./style.css", "./manifest.webmanifest",
  "./icons.svg", "./track-club-48.png", "./track-club-180.png", "./track-club-192.png",
  "./track-club-512.png", "./barlow-condensed.woff2", "./manrope.woff2"];
const urls = new Set(shell.map((path) => new URL(path, self.registration.scope).href));
const home = new URL("./", self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((key) => key.startsWith(prefix) && key !== cacheName);
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || !urls.has(request.url)) return;
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(request) ?? (request.mode === "navigate" ? await cache.match(home) : undefined) ?? Response.error();
  }));
});
