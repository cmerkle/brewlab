// Brewlab service worker — makes the app installable and lets the shell open offline.
// Data is never cached: /api/* and /uploads/* always go to the network, so the app can't
// show stale stash / brew data. Hashed build assets are cache-first (their URLs change
// every build); the page itself is network-first with the cached copy as offline fallback.
// Every cache write is inside event.waitUntil: iOS stops a service worker as soon as the response
// is sent, so a write outside it can be lost — and the offline copy would stay an old version.
const CACHE = "brewlab-shell-v5"; // bump when shell files (icons, manifest) change — or to drop an old cached page
const SHELL = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/favicon.png", "/favicon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/uploads/")) return; // always live
  if (url.pathname === "/" && req.mode !== "navigate") return; // the app fetching the page to keep (keepShell) wants the server's, never the kept one

  // Each fetch is split once, before anything reads it: one copy for the page, one for the cache.
  const fetchTwo = () => fetch(req).then((res) => ({ page: res, keep: res.ok ? res.clone() : null }));
  const store = (key, keep) => (keep ? caches.open(CACHE).then((c) => c.put(key, keep)) : null);

  // Page navigations: network first, fall back to the cached shell when offline.
  if (req.mode === "navigate") {
    const net = fetchTwo();
    event.respondWith(net.then((r) => r.page, () => caches.match("/")));
    event.waitUntil(net.then((r) => store("/", r.keep), () => {}));
    return;
  }

  // Content-hashed build assets: cache first.
  if (url.pathname.startsWith("/assets/")) {
    const got = caches.match(req).then((hit) => (hit ? { page: hit, keep: null } : fetchTwo()));
    event.respondWith(got.then((r) => r.page));
    event.waitUntil(got.then((r) => store(req, r.keep), () => {}));
    return;
  }

  // Icons / manifest: stale-while-revalidate.
  const net = fetchTwo();
  event.respondWith(caches.match(req).then((hit) => hit || net.then((r) => r.page)));
  event.waitUntil(net.then((r) => store(req, r.keep), () => {}));
});

// Push (Settings → Notifications). Every message shows a notification: browsers require it, and iOS ends the
// registration of a page that doesn't. Tapping it opens that page in Brewlab, in the window already open if there is one.
self.addEventListener("push", (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch { /* shown as a plain message */ }
  event.waitUntil(self.registration.showNotification(m.title || "Brewlab", {
    body: m.body || "", tag: m.tag || "brewlab", icon: "/icon-192.png", data: { hash: m.hash },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const h = event.notification.data && event.notification.data.hash;
  const hash = typeof h === "string" && h.startsWith("#/") ? h : "#/";
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
    const open = list[0];
    if (!open) return self.clients.openWindow("/" + hash);
    open.postMessage({ type: "brewlab-open", hash });
    return open.focus();
  }));
});
