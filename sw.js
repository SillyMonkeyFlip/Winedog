// WineDog service worker.
// Adds a small helper script (assets/game-hook.js) to every game page under /Games/
// so the Mute button can silence the game's sound.
// It also makes /blender/ cross-origin isolated (see isolated() below).

// It also sends game files that live on other sites (mostly cdn.jsdelivr.net) through the
// WineDog Cloudflare Worker, because public and school wifi often blocks those sites.

const HOOK = '<script src="/assets/game-hook.js"></script>';

// Reads window.WINEDOG_API from assets/config.js, so the Worker address lives in one place.
self.window = self;
try { importScripts('/assets/config.js'); } catch {}
const API = self.WINEDOG_API;

// Keep this list the same as GAME_HOSTS in worker/src/index.js.
const GAME_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'raw.githubusercontent.com',
  'game3.glov3.me',
]);

async function viaWorker(req, url) {
  const headers = {};
  const range = req.headers.get('Range');
  if (range) headers.Range = range;
  try {
    const res = await fetch(`${API}/p/${url.hostname}${url.pathname}${url.search}`, {
      mode: 'cors', credentials: 'omit', headers,
    });
    if (res.ok || res.status === 206) return res;
  } catch {}
  return fetch(req); // Worker unreachable: try the site directly, which works on most home wifi.
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Blender (/blender/) needs SharedArrayBuffer, which only works when the page is
// "cross-origin isolated". GitHub Pages can't send those headers, so add them here.
async function isolated(req) {
  const res = await fetch(req);
  if (res.type === 'opaque' || res.type === 'opaqueredirect' || res.status === 0) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.delete('content-encoding');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin && (url.pathname.startsWith('/blender/') || url.pathname === '/blender')) {
    event.respondWith(isolated(req));
    return;
  }
  if (API && GAME_HOSTS.has(url.hostname) && url.protocol === 'https:') {
    event.respondWith(viaWorker(req, url));
    return;
  }
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/Games/')) return;
  if (req.mode !== 'navigate' && req.destination !== 'iframe' && req.destination !== 'document') return;

  event.respondWith((async () => {
    const res = await fetch(req);
    const type = res.headers.get('content-type') || '';
    if (!res.ok || res.type === 'opaqueredirect' || !type.includes('text/html')) return res;
    const html = await res.text();
    const out = /<head[^>]*>/i.test(html)
      ? html.replace(/<head[^>]*>/i, (m) => m + HOOK)
      : HOOK + html;
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    return new Response(out, { status: res.status, statusText: res.statusText, headers });
  })());
});
