// Service worker: lets Nightbloom install as an app and run offline.
// Always loads the latest files: every request goes to the server and
// bypasses the browser's HTTP cache (cache: 'no-cache' revalidates, so an
// unchanged file is just a quick 304). The saved copy is used only when the
// server can't be reached or takes longer than TIMEOUT_MS. Bump VERSION to
// drop old caches.
const VERSION = 'nightbloom-v1';
const TIMEOUT_MS = 2500; // wait this long for the server before using the saved copy
const ASSETS = [
  './', './index.html', './main.js', './audio.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Once the server has proven slow or unreachable, the other files of the same
// launch use their saved copies right away instead of each waiting again.
let serverSlowUntil = 0;

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  const network = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); return caches.open(VERSION).then((c) => c.put(req, copy)).then(() => res); }
    return res;
  });
  // Let a slow download finish and refresh the saved copy even if we stopped
  // waiting for it, so the next launch is up to date.
  e.waitUntil(network.catch(() => {}));

  const saved = () => caches.match(req, { ignoreSearch: true })
    .then((r) => r || (req.mode === 'navigate' ? caches.match('./index.html') : undefined));

  e.respondWith(new Promise((resolve) => {
    let settled = false;
    const finish = (r) => { if (!settled && r) { settled = true; clearTimeout(timer); resolve(r); } };
    // Server too slow: use the saved copy (if there is none, keep waiting).
    const wait = Date.now() < serverSlowUntil ? 0 : TIMEOUT_MS;
    const timer = setTimeout(() => saved().then((r) => {
      if (r) serverSlowUntil = Date.now() + 10000;
      finish(r);
    }), wait);
    network.then(finish, () => {
      serverSlowUntil = Date.now() + 10000;
      saved().then((r) => finish(r || Response.error()));
    });
  }));
});
