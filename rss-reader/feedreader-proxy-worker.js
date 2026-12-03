// Optional: your own CORS proxy for Feed Reader, for Cloudflare Workers (free plan).
// Deploy it, then add this line under Settings > Proxies:
//   https://YOUR-NAME.YOUR-SUBDOMAIN.workers.dev/?url={url}
//
// It only relays GET requests for http and https addresses, refuses private network addresses,
// and only answers requests that come from the origins listed in ALLOWED_ORIGINS.

const ALLOWED_ORIGINS = [
  'https://YOUR-GITHUB-USERNAME.github.io',
  // 'http://localhost:8000',
];

const BLOCKED_HOST = /^(localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?|\[?f[cd][0-9a-f]{2}:)/i;

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : 'null',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return new Response('GET only', { status: 405, headers: cors });
    if (!allowed) return new Response('Origin not allowed', { status: 403, headers: cors });

    const target = new URL(request.url).searchParams.get('url');
    let u;
    try { u = new URL(target); } catch { return new Response('Bad url', { status: 400, headers: cors }); }
    if (!/^https?:$/.test(u.protocol) || BLOCKED_HOST.test(u.hostname)) return new Response('Blocked address', { status: 400, headers: cors });

    const res = await fetch(u.href, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FeedReader/1.0)', 'Accept': 'text/html,application/xhtml+xml,application/xml,application/rss+xml,application/atom+xml,application/json;q=0.9,*/*;q=0.8' },
      redirect: 'follow',
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    const headers = new Headers(cors);
    const ct = res.headers.get('content-type');
    if (ct) headers.set('Content-Type', ct);
    return new Response(res.body, { status: res.status, headers });
  },
};
