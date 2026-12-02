// WineDog buddies: little desktop-style pets that walk around the site.
// Only accounts given buddy access in the /dev panel (the "Buddies" switch) can use them. The buddy code itself (buddy.client.js)
// and the default sprite sheet are sent from here, after the role check, so they are
// never in the public GitHub files.
//
//   GET    /api/buddy              code + default sheet + saved settings + list of saved buddies
//   POST   /api/buddy/settings     save on/off switches, size, etc. (syncs between devices)
//   GET    /api/buddy/sheets/:id   one saved buddy's sprite sheet
//   POST   /api/buddy/sheets       save a new buddy  { name, image, meta }
//   PATCH  /api/buddy/sheets/:id   change it         { name?, image?, meta? }
// meta holds the fun extras: speech lines, what happens on click, speed, etc.
//   DELETE /api/buddy/sheets/:id

import CLIENT from './buddy.client.js';
import { WINEDOG_SHEET } from './buddy-sprite.js';

const MAX_SHEETS = 30;
const MAX_IMAGE = 1_500_000;   // characters of a data: URL (about 1.1 MB of PNG)
const MAX_SETTINGS = 20_000;

export const BUDDY_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS buddy_settings (
     account_id INTEGER PRIMARY KEY,
     data       TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS buddy_sheets (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     account_id INTEGER NOT NULL,
     name       TEXT NOT NULL,
     image      TEXT NOT NULL,
     meta       TEXT NOT NULL DEFAULT '{}',
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS buddy_sheets_account ON buddy_sheets(account_id)',
];

export async function buddyRoute(request, env, path, m, h) {
  const { account } = await h.requireUser(request, env);
  if (!account.buddy) throw new h.HttpError(403, 'Not available for this account.');
  const id = account.id;
  const now = h.nowSec();
  let q;

  if (m === 'GET' && path === '/api/buddy') {
    const [s, list] = await Promise.all([
      env.DB.prepare('SELECT data FROM buddy_settings WHERE account_id = ?').bind(id).first(),
      env.DB.prepare('SELECT id, name, meta, updated_at FROM buddy_sheets WHERE account_id = ? ORDER BY id').bind(id).all(),
    ]);
    let settings = null;
    try { settings = s ? JSON.parse(s.data) : null; } catch {}
    const sheets = list.results.map((r) => ({ ...r, meta: parse(r.meta) }));
    return h.json({ code: CLIENT, sheet: WINEDOG_SHEET, settings, sheets });
  }

  if (m === 'POST' && path === '/api/buddy/settings') {
    const body = await h.readJson(request);
    const data = JSON.stringify(body.settings ?? {});
    if (data.length > MAX_SETTINGS) throw new h.HttpError(400, 'Settings are too big.');
    await env.DB.prepare(
      `INSERT INTO buddy_settings (account_id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).bind(id, data, now).run();
    return h.json({ ok: true });
  }

  if (m === 'POST' && path === '/api/buddy/sheets') {
    const body = await h.readJson(request);
    const name = cleanName(body.name);
    const image = cleanImage(body.image, h);
    const meta = cleanMeta(body.meta, h);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM buddy_sheets WHERE account_id = ?').bind(id).first();
    if (n.n >= MAX_SHEETS) throw new h.HttpError(400, `You can save up to ${MAX_SHEETS} buddies. Delete one first.`);
    const r = await env.DB.prepare('INSERT INTO buddy_sheets (account_id, name, image, meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, name, image, meta, now, now).run();
    return h.json({ ok: true, id: r.meta.last_row_id, name, updated_at: now });
  }

  if ((q = h.match(path, '/api/buddy/sheets/:id'))) {
    const row = await env.DB.prepare('SELECT id, name, image, meta, updated_at FROM buddy_sheets WHERE id = ? AND account_id = ?')
      .bind(Number(q.id) || 0, id).first();
    if (!row) throw new h.HttpError(404, 'That buddy was not found.');
    if (m === 'GET') return h.json({ ...row, meta: parse(row.meta) });
    if (m === 'DELETE') {
      await env.DB.prepare('DELETE FROM buddy_sheets WHERE id = ?').bind(row.id).run();
      return h.json({ ok: true });
    }
    if (m === 'PATCH') {
      const body = await h.readJson(request);
      const name = body.name !== undefined ? cleanName(body.name) : row.name;
      const image = body.image !== undefined ? cleanImage(body.image, h) : row.image;
      const meta = body.meta !== undefined ? cleanMeta(body.meta, h) : row.meta;
      await env.DB.prepare('UPDATE buddy_sheets SET name = ?, image = ?, meta = ?, updated_at = ? WHERE id = ?').bind(name, image, meta, now, row.id).run();
      return h.json({ ok: true, id: row.id, name, updated_at: now });
    }
  }

  throw new h.HttpError(404, 'Not found');

  function cleanName(v) {
    const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return s || 'My buddy';
  }
}

function cleanImage(v, h) {
  const img = String(v ?? '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(img)) throw new h.HttpError(400, 'The sprite sheet must be a PNG picture.');
  if (img.length > MAX_IMAGE) throw new h.HttpError(400, 'That sprite sheet is too big. Try smaller frames (64 or 128 pixels).');
  return img;
}

function cleanMeta(v, h) {
  const s = JSON.stringify(v && typeof v === 'object' ? v : {});
  if (s.length > 20_000) throw new h.HttpError(400, 'Too many speech lines.');
  return s;
}

function parse(s) {
  try { return JSON.parse(s || '{}'); } catch { return {}; }
}
