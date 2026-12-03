// Caches the app and its paintings so puzzles open offline. Saved puzzles are in localStorage, not here.
const CACHE = 'jigsaw-c295980b';
const SHELL = ['./', 'index.html', 'jigsaw.js', 'jigsaw.css', 'jigsaw.webmanifest', 'jigsaw-icon-180.png', 'jigsaw-icon-192.png', 'jigsaw-icon-512.png', 'paintings/manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('jigsaw-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isPainting = /\/paintings\/(hi\/)?[^/]+\.jpg$/.test(new URL(req.url).pathname);
  if (isPainting) {
    // paintings never change: serve from the cache first
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })));
    return;
  }
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./')))
  );
});
