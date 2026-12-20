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
//   POST /api/music/playlists/<id>/ops   { op: add|remove|move|tx, ... }
//       One change to a playlist's songs, applied to the saved copy, so two people editing a shared
//       playlist at the same time don't undo each other.
//   POST/DELETE /api/music/playlists/<id>/share, POST /api/music/playlists/join { code },
//   POST /api/music/playlists/<id>/leave
//       Shared playlists: the owner makes a share code, and anyone who joins with it can add, remove
//       and reorder songs (table music_playlist_members). Only the owner can rename or delete it.
//   POST /api/music/import { url }
//       Turns a public or unlisted YouTube / YouTube Music playlist, or a public Spotify playlist or
//       album, into a WineDog playlist on the account.
//   POST /api/music/party
//       Makes a listening party (listen together) and answers { code }. The live part is the
//       MusicParty Durable Object in musicparty.js.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function mediaRoute(request, env, path, url, { requireUser, HttpError, json }) {
  if (path.startsWith('/api/music/tiles/')) return tile(request, env, path);
  if (path === '/api/music/party' && request.method === 'POST') return createParty(request, env, { requireUser, HttpError, json });
  if (path === '/api/music/import' && request.method === 'POST') return importPlaylist(request, env, { requireUser, HttpError, json });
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
const MAX_MEMBERS = 30;
const SHARE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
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
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS music_playlist_members (
      playlist_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (playlist_id, account_id)
    )`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS music_playlist_members_account ON music_playlist_members (account_id)'),
  ]);
  // Columns added after the table first shipped. ALTER fails harmlessly once they exist.
  for (const col of ['share_code TEXT', 'source TEXT']) {
    try { await env.DB.prepare(`ALTER TABLE music_playlists ADD COLUMN ${col}`).run(); } catch {}
  }
  try { await env.DB.prepare('CREATE UNIQUE INDEX IF NOT EXISTS music_playlists_share ON music_playlists (share_code)').run(); } catch {}
  tableReady = true;
}

const str = (v, n) => String(v ?? '').slice(0, n);
const httpsUrl = (v) => (/^https:\/\/[^\s"'<>]+$/.test(String(v || '')) ? String(v).slice(0, 400) : '');
const secsOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(36000, Math.round(Number(v) * 10) / 10)));

// A transition from this song into the next one in the playlist (made in the Music tab's transition maker).
function cleanTx(t) {
  if (!t || typeof t !== 'object') return undefined;
  const style = ['cross', 'dip', 'cut'].includes(t.style) ? t.style : 'cross';
  const fade = Math.max(0, Math.min(20, Math.round((Number(t.fade) || 0) * 10) / 10));
  return { style, fade, out: secsOrNull(t.out), in: secsOrNull(t.in) || 0 };
}

// Keeps only the song fields the Music tab uses, with sane lengths.
function cleanSong(s) {
  const id = Number(s?.id);
  if (!Number.isFinite(id) || !id) return null;
  const out = {
    id, title: str(s.title, 200), artist: str(s.artist, 200), artistId: Number(s.artistId) || 0,
    album: str(s.album, 200), albumId: Number(s.albumId) || 0, art: httpsUrl(s.art), thumb: httpsUrl(s.thumb),
    preview: httpsUrl(s.preview), ms: Number(s.ms) || 0, explicit: !!s.explicit,
  };
  if (/^[\w-]{11}$/.test(String(s.yt || ''))) out.yt = String(s.yt);
  const tx = cleanTx(s.tx);
  if (tx) out.tx = tx;
  return out;
}
export function cleanSongs(list, HttpError) {
  if (!Array.isArray(list)) throw new HttpError(400, 'Bad song list.');
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const s = cleanSong(raw);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
    if (out.length >= MAX_SONGS) break;
  }
  return out;
}
export { cleanSong };

const nameOf = (a) => (a?.display_name || '').trim() || (a?.name || '').trim() || String(a?.email || '').split('@')[0] || 'Someone';

function rowOut(r, me, extra = {}) {
  const mine = r.account_id === me;
  return {
    id: r.id, name: r.name, songs: JSON.parse(r.songs || '[]'), updated: r.updated_at,
    mine, shared: !!r.share_code, code: r.share_code || null,
    owner: mine ? null : { id: r.account_id, name: r.owner_name || 'Someone' },
    ...extra,
  };
}

async function playlists(request, env, path, { requireUser, HttpError, json }) {
  const { account } = await requireUser(request, env);
  await ensureTable(env);
  const me = account.id;
  const m = request.method;
  const now = Math.floor(Date.now() / 1000);
  const body = async () => { try { return await request.json(); } catch { throw new HttpError(400, 'Bad request.'); } };
  const name = (v) => {
    const n = String(v ?? '').trim().slice(0, 80);
    if (!n) throw new HttpError(400, 'Give the playlist a name.');
    return n;
  };
  const SELECT = `SELECT p.*, a.display_name AS o_display, a.name AS o_name, a.email AS o_email,
      (SELECT COUNT(*) FROM music_playlist_members mm WHERE mm.playlist_id = p.id) AS members
    FROM music_playlists p LEFT JOIN accounts a ON a.id = p.account_id`;
  const fix = (r) => { if (r) r.owner_name = nameOf({ display_name: r.o_display, name: r.o_name, email: r.o_email }); return r; };
  const out = (r) => rowOut(fix(r), me, { members: r.members || 0 });

  if (path === '/api/music/playlists') {
    if (m === 'GET') {
      const { results } = await env.DB.prepare(`${SELECT}
        WHERE p.account_id = ?1 OR p.id IN (SELECT playlist_id FROM music_playlist_members WHERE account_id = ?1)
        ORDER BY p.updated_at DESC`).bind(me).all();
      return json({ playlists: results.map(out) });
    }
    if (m === 'POST') {
      const b = await body();
      const songs = cleanSongs(b.songs || [], HttpError);
      return json({ playlist: await insertPlaylist(env, me, name(b.name), songs, null, HttpError) });
    }
    throw new HttpError(405, 'Method not allowed');
  }

  if (path === '/api/music/playlists/join') {
    if (m !== 'POST') throw new HttpError(405, 'Method not allowed');
    const code = String((await body()).code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) throw new HttpError(400, 'Type the share code.');
    const row = await env.DB.prepare(`${SELECT} WHERE p.share_code = ?`).bind(code).first();
    if (!row) throw new HttpError(404, "There's no shared playlist with that code. Check it and try again.");
    if (row.account_id !== me) {
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM music_playlist_members WHERE playlist_id = ?').bind(row.id).first('n');
      const already = await env.DB.prepare('SELECT 1 FROM music_playlist_members WHERE playlist_id = ? AND account_id = ?').bind(row.id, me).first();
      if (!already && n >= MAX_MEMBERS) throw new HttpError(400, `This playlist already has ${MAX_MEMBERS} people.`);
      await env.DB.prepare('INSERT OR IGNORE INTO music_playlist_members (playlist_id, account_id, joined_at) VALUES (?, ?, ?)').bind(row.id, me, now).run();
      row.members = already ? row.members : row.members + 1;
    }
    return json({ playlist: out(row) });
  }

  const parts = path.split('/');                       // ['', 'api', 'music', 'playlists', id, action?]
  const id = Number(parts[4]);
  const action = parts[5] || '';
  if (!Number.isInteger(id) || parts.length > 6) throw new HttpError(404, 'Playlist not found.');
  const row = await env.DB.prepare(`${SELECT} WHERE p.id = ?`).bind(id).first();
  const isOwner = row && row.account_id === me;
  const isMember = row && !isOwner && !!(await env.DB.prepare('SELECT 1 FROM music_playlist_members WHERE playlist_id = ? AND account_id = ?').bind(id, me).first());
  if (!row || (!isOwner && !isMember)) throw new HttpError(404, 'Playlist not found.');
  // A member whose playlist stopped being shared just sees it disappear.
  if (isMember && !row.share_code) throw new HttpError(404, 'This playlist is no longer shared.');

  const saveSongs = async (songs, newName) => {
    const r = await env.DB.prepare('UPDATE music_playlists SET name = ?, songs = ?, updated_at = ? WHERE id = ? RETURNING *')
      .bind(newName ?? row.name, JSON.stringify(songs), now, id).first();
    return json({ playlist: out({ ...row, ...r }) });
  };

  if (action === '') {
    if (m === 'GET') return json({ playlist: out(row) });
    if (m === 'DELETE') {
      if (isMember) {
        await env.DB.prepare('DELETE FROM music_playlist_members WHERE playlist_id = ? AND account_id = ?').bind(id, me).run();
        return json({ ok: true, left: true });
      }
      await env.DB.batch([
        env.DB.prepare('DELETE FROM music_playlists WHERE id = ? AND account_id = ?').bind(id, me),
        env.DB.prepare('DELETE FROM music_playlist_members WHERE playlist_id = ?').bind(id),
      ]);
      return json({ ok: true });
    }
    if (m === 'PATCH') {
      const b = await body();
      if (b.name !== undefined && !isOwner) throw new HttpError(403, 'Only the person who made this playlist can rename it.');
      const songs = b.songs !== undefined ? cleanSongs(b.songs, HttpError) : JSON.parse(row.songs || '[]');
      return saveSongs(songs, b.name !== undefined ? name(b.name) : row.name);
    }
    throw new HttpError(405, 'Method not allowed');
  }

  if (action === 'ops' && m === 'POST') {
    const b = await body();
    const songs = JSON.parse(row.songs || '[]');
    const at = (sid) => songs.findIndex((s) => s.id === Number(sid));
    if (b.op === 'add') {
      const list = (Array.isArray(b.songs) ? b.songs : [b.song]).map(cleanSong).filter(Boolean);
      for (const s of list) if (at(s.id) < 0 && songs.length < MAX_SONGS) songs.push(s);
    } else if (b.op === 'remove') {
      const i = at(b.id);
      if (i >= 0) songs.splice(i, 1);
    } else if (b.op === 'move') {
      const i = at(b.id);
      const to = Math.max(0, Math.min(songs.length - 1, Number(b.to) | 0));
      if (i >= 0) songs.splice(to, 0, songs.splice(i, 1)[0]);
    } else if (b.op === 'tx') {
      const i = at(b.id);
      if (i >= 0) { const tx = cleanTx(b.tx); if (tx) songs[i].tx = tx; else delete songs[i].tx; }
    } else throw new HttpError(400, 'Unknown change.');
    return saveSongs(songs);
  }

  if (action === 'share') {
    if (!isOwner) throw new HttpError(403, 'Only the person who made this playlist can change sharing.');
    if (m === 'POST') {
      if (row.share_code) return json({ playlist: out(row) });
      for (let i = 0; i < 6; i++) {
        let code = '';
        for (const x of crypto.getRandomValues(new Uint8Array(6))) code += SHARE_ALPHABET[x % SHARE_ALPHABET.length];
        try {
          await env.DB.prepare('UPDATE music_playlists SET share_code = ? WHERE id = ?').bind(code, id).run();
          return json({ playlist: out({ ...row, share_code: code }) });
        } catch {}
      }
      throw new HttpError(503, "Couldn't make a share code. Try again.");
    }
    if (m === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('UPDATE music_playlists SET share_code = NULL WHERE id = ?').bind(id),
        env.DB.prepare('DELETE FROM music_playlist_members WHERE playlist_id = ?').bind(id),
      ]);
      return json({ playlist: out({ ...row, share_code: null, members: 0 }) });
    }
  }

  if (action === 'members' && m === 'GET') {
    const { results } = await env.DB.prepare(`SELECT a.id, a.display_name, a.name, a.email, a.avatar FROM accounts a
      WHERE a.id = ?1 OR a.id IN (SELECT account_id FROM music_playlist_members WHERE playlist_id = ?2)`).bind(row.account_id, id).all();
    return json({
      members: results.map((a) => ({ id: a.id, name: nameOf(a), avatar: (a.avatar || '').length <= 60_000 ? a.avatar || '' : '', owner: a.id === row.account_id })),
    });
  }

  throw new HttpError(404, 'Not found');
}

async function insertPlaylist(env, me, name, songs, source, HttpError) {
  await ensureTable(env);
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM music_playlists WHERE account_id = ?').bind(me).first('n');
  if (count >= MAX_PLAYLISTS) throw new HttpError(400, `You can have up to ${MAX_PLAYLISTS} playlists.`);
  const now = Math.floor(Date.now() / 1000);
  const r = await env.DB.prepare('INSERT INTO music_playlists (account_id, name, songs, created_at, updated_at, source) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
    .bind(me, name, JSON.stringify(songs), now, now, source).first();
  return rowOut(r, me, { members: 0 });
}

// ---------------------------------------------------------------- listening parties

const PARTY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

async function createParty(request, env, { requireUser, HttpError, json }) {
  await requireUser(request, env);
  if (!env.MUSIC_PARTY) throw new HttpError(503, 'Listening parties are not set up yet.');
  for (let i = 0; i < 6; i++) {
    let code = '';
    for (const b of crypto.getRandomValues(new Uint8Array(5))) code += PARTY_ALPHABET[b % PARTY_ALPHABET.length];
    const stub = env.MUSIC_PARTY.get(env.MUSIC_PARTY.idFromName(code));
    const res = await stub.fetch('https://party/init', { method: 'POST', body: JSON.stringify({ code }) });
    if ((await res.json()).ok) return json({ code });
  }
  throw new HttpError(503, "Couldn't start a party. Try again.");
}

// ---------------------------------------------------------------- playlist import

// Small, stable number for songs that don't come from iTunes (negative, so it never matches an iTunes id).
function hashId(key) {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = Math.imul(b ^ c, 2246822519) >>> 0;
  }
  return -((a % 2097152) * 4294967296 + b) || -1;
}

// Tidies a YouTube video title into a song title (and an artist, when the title has "Artist - Song").
function songFromVideo(v) {
  let title = v.title || '';
  let artist = (v.channel || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  const topic = / - Topic$/i.test(v.channel || '');
  title = title
    .replace(/\s*[([](official\s*)?(music\s*)?(video|audio|lyrics?|lyric video|visuali[sz]er|hd|hq|4k|mv|m\/v)[^)\]]*[)\]]/gi, '')
    .replace(/\s*[([]\s*official[^)\]]*[)\]]/gi, '')
    .replace(/\s+\|.*$/, '')
    .trim();
  if (!topic) {
    const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (m) { artist = m[1].trim(); title = m[2].trim(); }
  }
  return {
    id: hashId('yt:' + v.id), title: title || v.title || 'Untitled', artist: artist || 'Unknown artist', artistId: 0,
    album: v.album || '', albumId: 0,
    art: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, thumb: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
    preview: '', ms: (v.secs || 0) * 1000, explicit: false, yt: v.id,
  };
}

const textOf = (t) => t?.simpleText ?? t?.content ?? (t?.runs ? t.runs.map((r) => r.text).join('') : '');
const toSecs = (s) => (s ? String(s).split(':').reduce((a, b) => a * 60 + Number(b), 0) : 0);

// Pulls playlist entries, the playlist title and the next-page token out of a YouTube browse response.
function collectPlaylist(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) collectPlaylist(n, out); return; }
  const v = node.playlistVideoRenderer || node.playlistPanelVideoRenderer;
  if (v?.videoId) {
    if (v.isPlayable === false) return;
    out.items.push({
      id: v.videoId, title: textOf(v.title),
      channel: textOf(v.shortBylineText) || textOf(v.longBylineText) || '',
      secs: Number(v.lengthSeconds) || toSecs(textOf(v.lengthText)),
    });
    return;
  }
  // Newer YouTube responses (late 2025 on) list playlist videos as lockupViewModel instead.
  const l = node.lockupViewModel;
  if (l) {
    if (l.contentId && (!l.contentType || l.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO')) {
      const md = l.metadata?.lockupMetadataViewModel;
      const parts = md?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts || [];
      let secs = 0;
      for (const o of l.contentImage?.thumbnailViewModel?.overlays || []) {
        for (const b of o.thumbnailBottomOverlayViewModel?.badges || []) {
          const t = b.thumbnailBadgeViewModel?.text;
          if (!secs && /^\d+(:\d+)+$/.test(t || '')) secs = toSecs(t);
        }
      }
      out.items.push({ id: l.contentId, title: textOf(md?.title), channel: textOf(parts[0]?.text) || '', secs });
    }
    return;
  }
  const cv = node.continuationItemViewModel;
  if (cv) {
    const tok = cv.continuationCommand?.innertubeCommand?.continuationCommand?.token || cv.continuationCommand?.continuationCommand?.token;
    if (tok) out.next = tok;
    return;
  }
  if (node.playlistMetadataRenderer?.title && !out.title) out.title = node.playlistMetadataRenderer.title;
  if (node.playlistHeaderRenderer?.title && !out.title) out.title = textOf(node.playlistHeaderRenderer.title);
  if (node.pageHeaderViewModel?.title?.dynamicTextViewModel?.text?.content && !out.title) out.title = node.pageHeaderViewModel.title.dynamicTextViewModel.text.content;
  if (node.continuationItemRenderer) {
    const tok = node.continuationItemRenderer.continuationEndpoint?.continuationCommand?.token;
    if (tok) out.next = tok;
    return;
  }
  for (const k in node) collectPlaylist(node[k], out);
}

const YT_CONTEXT = { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' } };
async function ytBrowse(payload) {
  const r = await fetch('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    body: JSON.stringify({ ...payload, context: YT_CONTEXT }),
  });
  if (!r.ok) throw new Error('YouTube said ' + r.status);
  return r.json();
}

async function importYouTube(listId, HttpError) {
  if (/^(RD|UL|LL|WL)/.test(listId)) throw new HttpError(400, "That's a YouTube mix or a private list, which can't be imported. Use a normal public or unlisted playlist.");
  const out = { items: [], title: '', next: null };
  try {
    collectPlaylist(await ytBrowse({ browseId: 'VL' + listId }), out);
  } catch {}
  if (!out.items.length) {
    // Fallback: the playlist web page itself.
    try {
      const r = await fetch(`https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}&hl=en`, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' },
      });
      const html = await r.text();
      const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
      if (m) collectPlaylist(JSON.parse(m[1]), out);
    } catch {}
  }
  for (let page = 0; out.next && page < 8 && out.items.length < MAX_SONGS; page++) {
    const tok = out.next;
    out.next = null;
    try { collectPlaylist(await ytBrowse({ continuation: tok }), out); } catch { break; }
  }
  if (!out.items.length) throw new HttpError(404, "Couldn't read that playlist. Make sure it's public or unlisted, not private.");
  const seen = new Set();
  const songs = out.items.filter((v) => !seen.has(v.id) && seen.add(v.id)).map(songFromVideo);
  return { name: out.title || 'YouTube playlist', songs };
}

async function importSpotify(kind, id, HttpError) {
  const r = await fetch(`https://open.spotify.com/embed/${kind}/${id}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
  if (!r.ok) throw new HttpError(404, "Couldn't open that Spotify link. Make sure the playlist is public.");
  const html = await r.text();
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s);
  let entity = null;
  try { entity = JSON.parse(m[1]).props.pageProps.state.data.entity; } catch {}
  const tracks = entity?.trackList || [];
  if (!tracks.length) throw new HttpError(404, "Couldn't read that Spotify playlist. Make sure it's public.");
  const cover = (entity.coverArt?.sources || []).sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || '';
  const small = (entity.coverArt?.sources || []).sort((a, b) => (a.width || 0) - (b.width || 0))[0]?.url || cover;
  const songs = tracks.filter((t) => t.isPlayable !== false && t.title).map((t) => ({
    id: hashId('sp:' + (t.uri || t.title + t.subtitle)), title: t.title,
    artist: String(t.subtitle || '').replace(/\u00a0/g, ' ').trim() || 'Unknown artist', artistId: 0,
    album: kind === 'album' ? entity.name || entity.title || '' : '', albumId: 0,
    art: httpsUrl(cover), thumb: httpsUrl(small), preview: httpsUrl(t.audioPreview?.url), ms: Number(t.duration) || 0,
    explicit: !!t.isExplicit,
  }));
  return { name: entity.name || entity.title || 'Spotify playlist', songs };
}

async function importPlaylist(request, env, { requireUser, HttpError, json }) {
  const { account } = await requireUser(request, env);
  let b;
  try { b = await request.json(); } catch { throw new HttpError(400, 'Bad request.'); }
  let u;
  try { u = new URL(String(b.url || '').trim()); } catch { throw new HttpError(400, 'Paste a playlist link, like https://www.youtube.com/playlist?list=...'); }
  const host = u.hostname.replace(/^(www|m)\./, '');
  let got;
  if (['youtube.com', 'music.youtube.com', 'youtu.be'].includes(host)) {
    const list = u.searchParams.get('list');
    if (!list || !/^[\w-]{10,64}$/.test(list)) throw new HttpError(400, "That YouTube link isn't a playlist. Open the playlist and copy the link with list= in it.");
    got = await importYouTube(list, HttpError);
  } else if (host === 'open.spotify.com') {
    const m = u.pathname.match(/\/(playlist|album)\/([A-Za-z0-9]{10,40})/);
    if (!m) throw new HttpError(400, 'Use a Spotify playlist or album link.');
    got = await importSpotify(m[1], m[2], HttpError);
  } else {
    throw new HttpError(400, 'Paste a YouTube, YouTube Music or Spotify playlist link.');
  }
  const name = String(b.name || got.name).trim().slice(0, 80) || 'Imported playlist';
  const songs = cleanSongs(got.songs, HttpError);
  const playlist = await insertPlaylist(env, account.id, name, songs, host, HttpError);
  return json({ playlist, total: got.songs.length });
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
