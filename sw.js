// Service worker: lets Nightbloom install as an app and run offline, always
// with the latest files on a good connection, and opening within about
// NETWORK_TIMEOUT on a poor one. (Based on the `pwa` skill's template.)

// Bump CACHE_VERSION when APP_SHELL changes (files added, renamed or removed).
// Changed files don't need it: they're fetched from the network first.
const CACHE_VERSION = 'nightbloom-v3';
// How long a request waits for the network before using the cached copy. The
// download carries on, so the next launch gets it.
const NETWORK_TIMEOUT = 2500;
// After a request times out, everything but pages comes straight from the cache
// for this long: the connection is poor, and each round of files (the page, then
// its scripts, then what they load) would otherwise wait in turn.
const SLOW_MODE = 30000;
// The page to open for any navigation that has no cached copy of its own
const FALLBACK_PAGE = './index.html';

// Everything the app needs to start offline, relative to this file
const APP_SHELL = [
  './', './index.html', './main.js', './audio.js', './sitar.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png',
];

// Until when to skip the network wait (see SLOW_MODE). (The browser may stop an
// idle worker, which resets this: it just starts trying the network again.)
let slowUntil = 0;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // 'reload': fresh from the server, not a copy the HTTP cache may hold for
    // up to 10 minutes after a deploy. (Any file missing fails the install.)
    await cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' })));
    await self.skipWaiting(); // (take over from an older version without waiting for tabs to close)
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)));
    await self.clients.claim(); // (control pages already open)
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Only this site's GETs; anything else goes to the browser as usual
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(respond(event).then(checkEachTime));
});

// Every response goes to the page marked 'no-cache'. Otherwise the browser keeps
// GitHub Pages' max-age (10 minutes) and, within a tab, reuses its in-memory copy
// of a script without asking this worker: after a deploy, a reload would run the
// new page with the old scripts. (Not redirects: they can't be rebuilt.)
function checkEachTime(response) {
  if (response.type === 'opaqueredirect' || response.status !== 200) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-cache');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function respond(event) {
  const { request } = event;
  const page = request.mode === 'navigate';
  // Pages are saved without their query string: one copy each, always the latest.
  const key = page ? request.url.split('?')[0] : request;
  const cache = await caches.open(CACHE_VERSION);
  // Always ask the network, and save what comes back for next time, even after
  // the cached copy has been used. 'no-cache' makes the browser check with the
  // server instead of reusing its HTTP copy (an unchanged file is a quick 304).
  // Only whole, successful responses are saved.
  const network = fetch(request, { cache: 'no-cache' }).then((response) => {
    if (response.status === 200) event.waitUntil(cache.put(key, response.clone()));
    return response;
  });
  event.waitUntil(network.catch(() => {}));
  const cached = (await cache.match(key)) || (page ? await cache.match(FALLBACK_PAGE) : undefined);
  if (!cached) return network; // (nothing to fall back to: first visit, or a new file)

  // While the connection is poor, everything but pages comes from the cache.
  // (Pages always try the network: they decide whether the connection is poor,
  // so a page and its scripts come from the same version.)
  if (!page && Date.now() < slowUntil) return cached;

  // Network first; the cached copy when offline or after NETWORK_TIMEOUT
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => {
      slowUntil = Date.now() + SLOW_MODE;
      resolve(cached);
    }, NETWORK_TIMEOUT);
  });
  const answer = network.then((response) => {
    if (page) slowUntil = 0; // (a page in time: the connection is fine again)
    return response;
  }, () => cached); // (offline: fails at once, no wait)
  return Promise.race([answer.finally(() => clearTimeout(timer)), late]);
}
