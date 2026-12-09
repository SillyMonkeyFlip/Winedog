// WineDog service worker.
// Adds a small helper script (assets/game-hook.js) to every game page under /Games/
// so the Mute button can silence the game's sound.
// It also makes /blender/ cross-origin isolated (see isolated() below).
// It also serves /htmlview/... from Cache Storage for the HTML viewer in the Tools tab (see htmlView() below).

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

// HTML viewer (Tools tab). assets/tools.js puts the files someone opened into the 'wd-htmlview'
// cache at /htmlview/<id>/<path>. Answer those from the cache, so relative links in the page work.
// Pages shown there that ask for "/something" (starting from the site root) get the file from
// their own upload first, and only fall back to the real WineDog file if the upload has none.
const VIEW_CACHE = 'wd-htmlview';
const VIEW_RE = /^\/htmlview\/([a-z0-9]+)\//;

async function htmlView(url) {
  if (url.pathname === '/htmlview/ping') return new Response('ok', { headers: { 'x-wd-htmlview': '1', 'Cache-Control': 'no-store' } });
  const cache = await caches.open(VIEW_CACHE);
  let hit = await cache.match(url.origin + url.pathname);
  if (!hit && url.pathname.endsWith('/')) hit = await cache.match(url.origin + url.pathname + 'index.html');
  if (!hit) hit = await cache.match(url.origin + url.pathname + '/index.html');
  if (hit) return hit;
  let path = url.pathname.replace(VIEW_RE, '');
  try { path = decodeURIComponent(path); } catch {}
  return new Response(`"${path}" is not in the files you opened.`, { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

// Which upload a request came from, going by the page (or stylesheet) that asked for it.
function viewIdOf(req) {
  try {
    const ref = new URL(req.referrer);
    if (ref.origin !== self.location.origin) return '';
    return ref.pathname.match(VIEW_RE)?.[1] || '';
  } catch { return ''; }
}

async function fromUpload(req, url, id) {
  const cache = await caches.open(VIEW_CACHE);
  const hit = await cache.match(`${url.origin}/htmlview/${id}${url.pathname}`);
  return hit || fetch(req);
}

// Special games that are unpacked on the device (Onaka Game). Games/<game>/index.html checks the account,
// downloads the game through the Worker and puts its files in the 'winedog-special-play' cache at
// /special-play/<game>/<path>. Answer those from the cache; anything missing sends the page back to the loader.
const PLAY_CACHE = 'winedog-special-play';
const PLAY_RE = /^\/special-play\/([a-z0-9-]+)\//;
const PLAY_FOLDERS = { onaka: 'Onaka' }; // game -> its folder in Games

async function specialPlay(req, url) {
  if (url.pathname === '/special-play/ping') return new Response('ok', { headers: { 'x-wd-special-play': '1', 'Cache-Control': 'no-store' } });
  const cache = await caches.open(PLAY_CACHE);
  const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
  const hit = await cache.match(url.origin + path);
  if (hit) return hit;
  const folder = PLAY_FOLDERS[url.pathname.match(PLAY_RE)?.[1]];
  if (req.mode === 'navigate' && folder) return Response.redirect(`${url.origin}/Games/${encodeURIComponent(folder)}/`, 302);
  return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin && url.pathname.startsWith('/special-play/')) {
    event.respondWith(specialPlay(req, url));
    return;
  }
  if (url.origin === self.location.origin && url.pathname.startsWith('/htmlview/')) {
    event.respondWith(htmlView(url));
    return;
  }
  const viewId = url.origin === self.location.origin && req.referrer ? viewIdOf(req) : '';
  if (viewId) {
    event.respondWith(fromUpload(req, url, viewId));
    return;
  }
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
