// Carb Tracker offline cache. Bump the version when you change files.
const CACHE = 'carbs-v3';
const ASSETS = ['./', './index.html', './styles.css', './logic.js', './app.js', './manifest.webmanifest', './icon-180.png', './icon-512.png',
  './fonts/bodoni-moda-latin-500-normal.woff2', './fonts/bodoni-moda-latin-500-italic.woff2', './fonts/bodoni-moda-latin-700-normal.woff2', './fonts/bodoni-moda-latin-700-italic.woff2', './fonts/josefin-sans-latin-400-normal.woff2', './fonts/josefin-sans-latin-600-normal.woff2', './fonts/josefin-sans-latin-700-normal.woff2', './fonts/libre-caslon-text-latin-400-normal.woff2', './fonts/libre-caslon-text-latin-400-italic.woff2', './fonts/libre-caslon-text-latin-700-normal.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('carbs-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Own files: serve from cache instantly and refresh in the background.
// Food lookups (USDA, Open Food Facts) are other origins and always go to the network.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(cache =>
      cache.match(req, { ignoreSearch: true }).then(hit => {
        const net = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
        if (hit) { e.waitUntil(net); return hit; }
        return net;
      })
    )
  );
});
