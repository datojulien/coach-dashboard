// An explicit same-origin shell allowlist keeps credentials, callbacks and all API data out of Cache Storage.
const prefix = "training-room-shell-" + new URL(self.registration.scope).pathname + "-";
const cacheName = prefix + "v20";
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

self.addEventListener("push", (event) => {
  let topic;
  try { topic = event.data?.json().topic; } catch { /* The alert can display without a tag. */ }
  event.waitUntil(self.registration.showNotification("Training Room", {
    body: "A new workout is ready to view.",
    icon: new URL("track-club-192.png", home).href,
    ...(/^[0-9a-f]{32}$/.test(topic) ? { tag: topic } : {}),
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const page = windows.find((client) => client.url === home);
    if (page) return page.focus();
    return self.clients.openWindow(home);
  })());
});
