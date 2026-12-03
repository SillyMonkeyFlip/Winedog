// Music tab helpers (see assets/music.js on the website). Signed-in users only.
//   GET /api/music/yt?q=<artist title>&secs=<song length>
//       Finds YouTube videos for a song, best match first. The website plays them with
//       YouTube's own embedded player; nothing is downloaded or stored here.
//   GET /api/music/top?cc=us
//       Apple Music's public "most played songs" chart for a country, as iTunes track ids.
//   GET /api/music/tiles/<dark|light>/<z>/<x>/<y>.png
//       Map tiles for the Weather and Radio maps, fetched from CARTO with the CARTO_KEY secret
//       (set with `npx wrangler secret put CARTO_KEY`), so the key never reaches the browser.
//   GET/POST /api/music/playlists, PATCH/DELETE /api/music/playlists/<id>
//       Each account's playlists, so they show up on every device. Stored in D1 (table music_playlists,
//       made here the first time it's needed).

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function mediaRoute(request, env, path, url, { requireUser, HttpError, json }) {
  if (path.startsWith('/api/music/tiles/')) return tile(request, env, path);
  if (path === '/api/music/playlists' || path.startsWith('/api/music/playlists/')) {
    return playlists(request, env, path, { requireUser, HttpError, json });
  }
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

// ---------------------------------------------------------------- playlists

const MAX_PLAYLISTS = 100;
const MAX_SONGS = 500;
let tableReady = false;

async function ensureTable(env) {
  if (tableReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS music_playlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      songs TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS music_playlists_account ON music_playlists (account_id)'),
  ]);
  tableReady = true;
}

// Keeps only the song fields the Music tab uses, with sane lengths.
function cleanSongs(list, HttpError) {
  if (!Array.isArray(list)) throw new HttpError(400, 'Bad song list.');
  const str = (v, n) => String(v ?? '').slice(0, n);
  const url = (v) => (/^https:\/\/[^\s"'<>]+$/.test(String(v || '')) ? String(v).slice(0, 400) : '');
  const seen = new Set();
  const out = [];
  for (const s of list) {
    const id = Number(s?.id);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id, title: str(s.title, 200), artist: str(s.artist, 200), artistId: Number(s.artistId) || 0,
      album: str(s.album, 200), albumId: Number(s.albumId) || 0, art: url(s.art), thumb: url(s.thumb),
      preview: url(s.preview), ms: Number(s.ms) || 0, explicit: !!s.explicit,
    });
    if (out.length >= MAX_SONGS) break;
  }
  return out;
}

const rowOut = (r) => ({ id: r.id, name: r.name, songs: JSON.parse(r.songs || '[]'), updated: r.updated_at });

async function playlists(request, env, path, { requireUser, HttpError, json }) {
  const { account } = await requireUser(request, env);
  await ensureTable(env);
  const m = request.method;
  const now = Math.floor(Date.now() / 1000);
  const body = async () => { try { return await request.json(); } catch { throw new HttpError(400, 'Bad request.'); } };
  const name = (v) => {
    const n = String(v ?? '').trim().slice(0, 80);
    if (!n) throw new HttpError(400, 'Give the playlist a name.');
    return n;
  };

  if (path === '/api/music/playlists') {
    if (m === 'GET') {
      const { results } = await env.DB.prepare('SELECT * FROM music_playlists WHERE account_id = ? ORDER BY updated_at DESC').bind(account.id).all();
      return json({ playlists: results.map(rowOut) });
    }
    if (m === 'POST') {
      const b = await body();
      const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM music_playlists WHERE account_id = ?').bind(account.id).first('n');
      if (count >= MAX_PLAYLISTS) throw new HttpError(400, `You can have up to ${MAX_PLAYLISTS} playlists.`);
      const songs = cleanSongs(b.songs || [], HttpError);
      const r = await env.DB.prepare('INSERT INTO music_playlists (account_id, name, songs, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING *')
        .bind(account.id, name(b.name), JSON.stringify(songs), now, now).first();
      return json({ playlist: rowOut(r) });
    }
    throw new HttpError(405, 'Method not allowed');
  }

  const id = Number(path.split('/').pop());
  if (!Number.isInteger(id)) throw new HttpError(404, 'Playlist not found.');
  const row = await env.DB.prepare('SELECT * FROM music_playlists WHERE id = ? AND account_id = ?').bind(id, account.id).first();
  if (!row) throw new HttpError(404, 'Playlist not found.');
  if (m === 'GET') return json({ playlist: rowOut(row) });
  if (m === 'DELETE') {
    await env.DB.prepare('DELETE FROM music_playlists WHERE id = ? AND account_id = ?').bind(id, account.id).run();
    return json({ ok: true });
  }
  if (m === 'PATCH') {
    const b = await body();
    const newName = b.name !== undefined ? name(b.name) : row.name;
    const songs = b.songs !== undefined ? JSON.stringify(cleanSongs(b.songs, HttpError)) : row.songs;
    const r = await env.DB.prepare('UPDATE music_playlists SET name = ?, songs = ?, updated_at = ? WHERE id = ? AND account_id = ? RETURNING *')
      .bind(newName, songs, now, id, account.id).first();
    return json({ playlist: rowOut(r) });
  }
  throw new HttpError(405, 'Method not allowed');
}

// ---------------------------------------------------------------- map tiles

async function tile(request, env, path) {
  const m = path.match(/^\/api\/music\/tiles\/(dark|light)\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})(@2x)?\.png$/);
  if (!m || +m[2] > 20) return new Response('Not found', { status: 404 });
  // Only for WineDog's own pages, so the key can't be used by other sites.
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const from = request.headers.get('Origin') || request.headers.get('Referer') || '';
  if (!allowed.some((o) => from === o || from.startsWith(o + '/'))) return new Response('Forbidden', { status: 403 });
  if (!env.CARTO_KEY) return new Response('Map key not set', { status: 503 });

  const style = m[1] === 'light' ? 'light_all' : 'dark_all';
  const sub = 'abcd'[(+m[3] + +m[4]) % 4];
  const upstream = await fetch(`https://${sub}.basemaps.cartocdn.com/${style}/${m[2]}/${m[3]}/${m[4]}${m[5] || ''}.png?key=${encodeURIComponent(env.CARTO_KEY)}`, {
    cf: { cacheEverything: true, cacheTtl: 30 * 86400 },
  });
  const headers = new Headers({
    'Content-Type': upstream.headers.get('Content-Type') || 'image/png',
    'Cache-Control': upstream.ok ? 'public, max-age=604800' : 'no-store',
  });
  return new Response(upstream.body, { status: upstream.status, headers });
}
