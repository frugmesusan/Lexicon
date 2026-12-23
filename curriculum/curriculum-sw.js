// Caches the app so it opens offline. Topics and progress are in localStorage, not here.
const CACHE = 'curriculum-48db8c70';
const IMG = 'curimg-v1';
const SHELL = ['./', 'index.html', 'curriculum.js', 'curriculum.css', 'curriculum.webmanifest', 'curriculum-icon-180.png', 'curriculum-icon-192.png', 'curriculum-icon-512.png', 'fonts/nunito-sans-latin-400-normal.woff2', 'fonts/nunito-sans-latin-400-italic.woff2', 'fonts/nunito-sans-latin-600-normal.woff2', 'fonts/nunito-sans-latin-700-normal.woff2', 'fonts/nunito-sans-latin-800-normal.woff2'];
const MAX_IMG = 300;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('curriculum-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
async function trim() {
  const c = await caches.open(IMG);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - MAX_IMG; i++) await c.delete(keys[i]);
}
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  // pictures from Wikipedia and Commons are kept after the first view so they work offline
  if (u.hostname === 'upload.wikimedia.org') {
    e.respondWith(caches.open(IMG).then(async (c) => {
      const hit = await c.match(req.url);
      if (hit) return hit;
      try {
        const res = await fetch(req.url, { mode: 'cors' });
        if (res.ok) { c.put(req.url, res.clone()).then(trim); }
        return res;
      } catch { return fetch(req); }
    }));
    return;
  }
  if (u.origin !== location.origin) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./')))
  );
});
