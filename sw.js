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

// Game categories: games blocked for whoever is signed in on this device. assets/games.js sends the
// list each time the games load (an empty one on sign-out), and it's kept in Cache Storage so it
// survives this worker being restarted. Blocked games' pages and files aren't loaded, even from a typed address.
const BLOCK_CACHE = 'wd-blocked';
const BLOCK_KEY = '/__wd-blocked';
let blocked = null;
async function loadBlocked() {
  if (blocked) return blocked;
  try {
    const hit = await (await caches.open(BLOCK_CACHE)).match(BLOCK_KEY);
    blocked = hit ? await hit.json() : [];
  } catch { blocked = []; }
  return blocked;
}
loadBlocked();
self.addEventListener('message', (event) => {
  const list = event.data?.wdBlocked;
  if (!Array.isArray(list)) return;
  blocked = list.map(String);
  event.waitUntil(caches.open(BLOCK_CACHE).then((c) => c.put(BLOCK_KEY, new Response(JSON.stringify(blocked)))));
});
function gamePathOf(url) {
  let p = url.pathname;
  try { p = decodeURIComponent(p); } catch {}
  return p.startsWith('/Games/') ? p.slice(7) : null;
}
const isBlocked = (list, p) => list.some((h) => p === h || p.startsWith(h + '/'));
function blockedResponse(req) {
  if (req.mode !== 'navigate' && req.destination !== 'iframe' && req.destination !== 'document') {
    return new Response('', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Not available</title>'
    + '<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#e8e8ec;font:16px system-ui,sans-serif">'
    + '<p>This game isn\'t available on your account.</p></body>', {
    status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const gp = url.origin === self.location.origin ? gamePathOf(url) : null;
  if (gp) {
    if (blocked && isBlocked(blocked, gp)) { event.respondWith(blockedResponse(req)); return; }
    // Just restarted and the list isn't read yet: check game pages before loading them.
    if (!blocked && (req.mode === 'navigate' || req.destination === 'iframe' || req.destination === 'document')) {
      event.respondWith(loadBlocked().then((list) => (isBlocked(list, gp) ? blockedResponse(req) : gameDocument(req))));
      return;
    }
  }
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

  event.respondWith(gameDocument(req));
});

// A game page, with the mute helper added.
async function gameDocument(req) {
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
}
