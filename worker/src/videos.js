// Videos tab search (see assets/videos.js on the website). Signed-in users only.
//   GET /api/videos/search?q=<words>[&next=<token>]
//       YouTube search results: { items: [{ id, title, channel, secs, views, ago, live }], next }
//       `next` is a token for the following page of results (pass it back as &next=).
//       Nothing is downloaded or stored; the website plays videos with YouTube's own embedded player.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const CLIENT = { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' };

export async function videosRoute(request, env, path, url, { requireUser, HttpError, json }) {
  if (request.method !== 'GET' || path !== '/api/videos/search') return null;
  await requireUser(request, env);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
  const next = (url.searchParams.get('next') || '').slice(0, 2000);
  if (!q && !next) throw new HttpError(400, 'Type something to search for.');
  const key = next ? `next/${await hash(next)}` : `q/${encodeURIComponent(q.toLowerCase())}`;
  return cached(key, 3600, async () => {
    let out = await searchApi(q, next);
    if (!out.items.length && !next) out = await searchPage(q);
    return json(out);
  });
}

async function hash(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function cached(key, maxAge, make) {
  const cacheKey = new Request(`https://winedog-cache/videos/${key}`);
  const hit = await caches.default.match(cacheKey);
  if (hit) return new Response(hit.body, hit);
  const res = await make();
  if (res.ok) {
    res.headers.set('Cache-Control', `public, max-age=${maxAge}`);
    await caches.default.put(cacheKey, res.clone());
    res.headers.set('Cache-Control', 'no-store');
  }
  return res;
}

const text = (t) => t?.simpleText ?? t?.runs?.map((r) => r.text).join('') ?? '';

// Pulls the videos and the next-page token out of any YouTube search response.
function collect(node, out = { items: [], next: '' }) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const n of node) collect(n, out); return out; }
  const v = node.videoRenderer;
  if (v?.videoId) {
    const len = text(v.lengthText);
    const badges = JSON.stringify(v.badges || []) + JSON.stringify(v.thumbnailOverlays || []);
    out.items.push({
      id: v.videoId,
      title: text(v.title),
      channel: text(v.ownerText) || text(v.longBylineText),
      secs: len ? len.split(':').reduce((a, b) => a * 60 + Number(b), 0) : 0,
      views: text(v.shortViewCountText) || text(v.viewCountText),
      ago: text(v.publishedTimeText),
      live: !len && /LIVE/.test(badges),
    });
    return out;
  }
  const token = node.continuationCommand?.token;
  if (token && !out.next) out.next = token;
  for (const k in node) collect(node[k], out);
  return out;
}

function clean(out) {
  const seen = new Set();
  return { items: out.items.filter((it) => !seen.has(it.id) && seen.add(it.id)).slice(0, 40), next: out.next || '' };
}

async function searchApi(q, next) {
  try {
    const body = next ? { continuation: next, context: { client: CLIENT } }
      : { query: q, params: 'EgIQAQ==' /* videos only */, context: { client: CLIENT } };
    const r = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      body: JSON.stringify(body),
    });
    if (!r.ok) return { items: [], next: '' };
    return clean(collect(await r.json()));
  } catch { return { items: [], next: '' }; }
}

async function searchPage(q) {
  try {
    const r = await fetch(`https://www.youtube.com/results?hl=en&search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' },
    });
    if (!r.ok) return { items: [], next: '' };
    const html = await r.text();
    const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    return m ? clean(collect(JSON.parse(m[1]))) : { items: [], next: '' };
  } catch { return { items: [], next: '' }; }
}

// Exported for a quick local test (node): node -e "import('./src/videos.js').then(m=>m._collect)"
export const _collect = (data) => clean(collect(data));
export const _searchApi = searchApi;
