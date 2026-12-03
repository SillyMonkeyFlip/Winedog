// Music tab helpers (see assets/music.js on the website). Signed-in users only.
//   GET /api/music/yt?q=<artist title>&secs=<song length>
//       Finds YouTube videos for a song, best match first. The website plays them with
//       YouTube's own embedded player; nothing is downloaded or stored here.
//   GET /api/music/top?cc=us
//       Apple Music's public "most played songs" chart for a country, as iTunes track ids.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function mediaRoute(request, env, path, url, { requireUser, HttpError, json }) {
  if (request.method !== 'GET') return null;
  if (path === '/api/music/yt') {
    await requireUser(request, env);
    const q = (url.searchParams.get('q') || '').trim().slice(0, 200);
    if (!q) throw new HttpError(400, 'Missing search.');
    const secs = Number(url.searchParams.get('secs')) || 0;
    return cached(`yt/${encodeURIComponent(q.toLowerCase())}/${Math.round(secs / 5)}`, 86400, async () => {
      let items = await searchApi(q);
      if (!items.length) items = await searchPage(q);
      if (!items.length) throw new HttpError(404, 'No video found for this song.');
      return json({ items: rank(items, q, secs).slice(0, 5) });
    });
  }
  if (path === '/api/music/top') {
    await requireUser(request, env);
    const cc = /^[a-z]{2}$/.test(url.searchParams.get('cc') || '') ? url.searchParams.get('cc') : 'us';
    return cached(`top/${cc}`, 6 * 3600, async () => {
      let r = await fetch(`https://rss.applemarketingtools.com/api/v2/${cc}/music/most-played/50/songs.json`);
      if (!r.ok && cc !== 'us') r = await fetch('https://rss.applemarketingtools.com/api/v2/us/music/most-played/50/songs.json');
      if (!r.ok) throw new HttpError(502, 'Chart not available.');
      const d = await r.json();
      return json({ ids: (d.feed?.results || []).map((x) => x.id) });
    });
  }
  return null;
}

async function cached(key, maxAge, make) {
  const cacheKey = new Request(`https://winedog-cache/music/${key}`);
  const hit = await caches.default.match(cacheKey);
  if (hit) return new Response(hit.body, hit);
  const res = await make();
  res.headers.set('Cache-Control', `public, max-age=${maxAge}`);
  await caches.default.put(cacheKey, res.clone());
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

// Pulls { id, title, channel, secs } out of any YouTube search response.
function collect(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const n of node) collect(n, out); return out; }
  const v = node.videoRenderer;
  if (v?.videoId) {
    const len = v.lengthText?.simpleText || '';
    out.push({
      id: v.videoId,
      title: v.title?.runs?.map((r) => r.text).join('') || v.title?.simpleText || '',
      channel: v.ownerText?.runs?.[0]?.text || v.longBylineText?.runs?.[0]?.text || '',
      secs: len ? len.split(':').reduce((a, b) => a * 60 + Number(b), 0) : 0,
    });
    return out;
  }
  for (const k in node) collect(node[k], out);
  return out;
}

async function searchApi(q) {
  try {
    const r = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      body: JSON.stringify({
        query: q,
        params: 'EgIQAQ==', // videos only
        context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' } },
      }),
    });
    if (!r.ok) return [];
    return collect(await r.json());
  } catch { return []; }
}

async function searchPage(q) {
  try {
    const r = await fetch(`https://www.youtube.com/results?hl=en&search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' },
    });
    if (!r.ok) return [];
    const html = await r.text();
    const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    return m ? collect(JSON.parse(m[1])) : [];
  } catch { return []; }
}

// Prefers the song itself: the artist's "- Topic" upload or official audio, close to the right length,
// and not a live, cover, remix, sped-up or karaoke version unless that's what was searched.
function rank(items, q, secs) {
  const ql = q.toLowerCase();
  const avoid = ['live', 'cover', 'remix', 'sped up', 'slowed', 'karaoke', 'instrumental', 'reaction', '8d', 'nightcore', 'reverb'].filter((w) => !ql.includes(w));
  const seen = new Set();
  return items
    .filter((it) => !seen.has(it.id) && seen.add(it.id))
    .map((it, i) => {
      const t = it.title.toLowerCase();
      let s = -i * 2;
      if (/ - topic$/i.test(it.channel)) s += 12;
      if (t.includes('official audio')) s += 8;
      else if (t.includes('official music video') || t.includes('official video')) s += 5;
      if (t.includes('lyric')) s += 2;
      for (const w of avoid) if (new RegExp(`\\b${w}\\b`).test(t)) s -= 10;
      if (secs && it.secs) {
        const diff = Math.abs(it.secs - secs);
        s += diff < 5 ? 8 : diff < 15 ? 4 : diff < 40 ? 0 : -6;
      }
      if (it.secs > 1200) s -= 15;
      return { ...it, s };
    })
    .sort((a, b) => b.s - a.s)
    .map(({ s, ...it }) => it);
}
