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
//   POST   /api/buddy/sheets/:id/share   make a share code (a snapshot copy of the buddy)
//   DELETE /api/buddy/sheets/:id/share   stop sharing it
//   GET    /api/buddy/shared/:code       look at a shared buddy
//   POST   /api/buddy/shared/:code/add   add a copy of it to your own buddies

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
  `CREATE TABLE IF NOT EXISTS buddy_shares (
     code       TEXT PRIMARY KEY,
     account_id INTEGER NOT NULL,
     sheet_id   INTEGER NOT NULL,
     name       TEXT NOT NULL,
     image      TEXT NOT NULL,
     meta       TEXT NOT NULL DEFAULT '{}',
     adds       INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS buddy_shares_sheet ON buddy_shares(sheet_id)',
];
const SHARE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export async function buddyRoute(request, env, path, m, h) {
  const { account } = await h.requireUser(request, env);
  if (!account.buddy) throw new h.HttpError(403, 'Not available for this account.');
  const id = account.id;
  const now = h.nowSec();
  let q;

  if (m === 'GET' && path === '/api/buddy') {
    const [s, list] = await Promise.all([
      env.DB.prepare('SELECT data FROM buddy_settings WHERE account_id = ?').bind(id).first(),
      env.DB.prepare(`SELECT b.id, b.name, b.meta, b.updated_at, (SELECT code FROM buddy_shares s WHERE s.sheet_id = b.id) AS share
         FROM buddy_sheets b WHERE b.account_id = ? ORDER BY b.id`).bind(id).all(),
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

  if ((q = h.match(path, '/api/buddy/sheets/:id/share'))) {
    const row = await env.DB.prepare('SELECT id, name, image, meta FROM buddy_sheets WHERE id = ? AND account_id = ?')
      .bind(Number(q.id) || 0, id).first();
    if (!row) throw new h.HttpError(404, 'That buddy was not found.');
    if (m === 'DELETE') {
      await env.DB.prepare('DELETE FROM buddy_shares WHERE sheet_id = ?').bind(row.id).run();
      return h.json({ ok: true });
    }
    if (m === 'POST') {
      // One code per buddy. Sharing again updates the copy to the buddy as it is now, same code.
      const old = await env.DB.prepare('SELECT code FROM buddy_shares WHERE sheet_id = ?').bind(row.id).first();
      if (old) {
        await env.DB.prepare('UPDATE buddy_shares SET name = ?, image = ?, meta = ?, created_at = ? WHERE code = ?')
          .bind(row.name, row.image, row.meta, now, old.code).run();
        return h.json({ code: old.code });
      }
      for (let tries = 0; tries < 8; tries++) {
        const bytes = crypto.getRandomValues(new Uint8Array(6));
        const code = [...bytes].map((b) => SHARE_ALPHABET[b % SHARE_ALPHABET.length]).join('');
        try {
          await env.DB.prepare('INSERT INTO buddy_shares (code, account_id, sheet_id, name, image, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(code, id, row.id, row.name, row.image, row.meta, now).run();
          return h.json({ code });
        } catch (e) { if (!/UNIQUE|constraint/i.test(String(e?.message || e))) throw e; }
      }
      throw new h.HttpError(500, 'Could not make a share code. Try again.');
    }
  }

  if ((q = h.match(path, '/api/buddy/shared/:code')) || (q = h.match(path, '/api/buddy/shared/:code/add'))) {
    const code = String(q.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const sh = await env.DB.prepare(
      `SELECT s.code, s.name, s.image, s.meta, s.account_id, COALESCE(NULLIF(a.display_name, ''), NULLIF(a.name, ''), 'someone') AS owner
         FROM buddy_shares s LEFT JOIN accounts a ON a.id = s.account_id WHERE s.code = ?`
    ).bind(code).first();
    if (!sh) throw new h.HttpError(404, 'No buddy has that share code. Check the code, or it may have stopped being shared.');
    if (m === 'GET' && !path.endsWith('/add')) return h.json({ code: sh.code, name: sh.name, image: sh.image, meta: parse(sh.meta), from: sh.owner, mine: sh.account_id === id });
    if (m === 'POST' && path.endsWith('/add')) {
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM buddy_sheets WHERE account_id = ?').bind(id).first();
      if (n.n >= MAX_SHEETS) throw new h.HttpError(400, `You can save up to ${MAX_SHEETS} buddies. Delete one first.`);
      const r = await env.DB.prepare('INSERT INTO buddy_sheets (account_id, name, image, meta, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, sh.name, sh.image, sh.meta, now, now).run();
      await env.DB.prepare('UPDATE buddy_shares SET adds = adds + 1 WHERE code = ?').bind(sh.code).run();
      return h.json({ ok: true, id: r.meta.last_row_id, name: sh.name, meta: parse(sh.meta), updated_at: now });
    }
  }

  if ((q = h.match(path, '/api/buddy/sheets/:id'))) {
    const row = await env.DB.prepare('SELECT id, name, image, meta, updated_at FROM buddy_sheets WHERE id = ? AND account_id = ?')
      .bind(Number(q.id) || 0, id).first();
    if (!row) throw new h.HttpError(404, 'That buddy was not found.');
    if (m === 'GET') return h.json({ ...row, meta: parse(row.meta) });
    if (m === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM buddy_sheets WHERE id = ?').bind(row.id),
        env.DB.prepare('DELETE FROM buddy_shares WHERE sheet_id = ?').bind(row.id),
      ]);
      return h.json({ ok: true });
    }
    if (m === 'PATCH') {
      const body = await h.readJson(request);
      const name = body.name !== undefined ? cleanName(body.name) : row.name;
      const image = body.image !== undefined ? cleanImage(body.image, h) : row.image;
      const meta = body.meta !== undefined ? cleanMeta(body.meta, h) : row.meta;
      await env.DB.batch([
        env.DB.prepare('UPDATE buddy_sheets SET name = ?, image = ?, meta = ?, updated_at = ? WHERE id = ?').bind(name, image, meta, now, row.id),
        // A shared buddy's code always gives the newest version.
        env.DB.prepare('UPDATE buddy_shares SET name = ?, image = ?, meta = ? WHERE sheet_id = ?').bind(name, image, meta, row.id),
      ]);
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
