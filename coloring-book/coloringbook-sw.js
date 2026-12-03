// Caches the app shell so it opens offline. Pages you color are stored in IndexedDB, not here.
const CACHE = 'coloring-book-73fe759a';
const SHELL = ['./', 'index.html', 'coloringbook.js', 'coloringbook-worker.js', 'coloringbook.css', 'coloringbook.webmanifest', 'coloringbook-icon-180.png', 'coloringbook-icon-192.png', 'coloringbook-icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('coloring-book-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./')))
  );
});
