// Game categories, made in the WineDog Panel app (panel/) or by devs in /dev.
//
// - A category has a name, an optional emoji, and can be "blocked by default".
// - A game can be in any number of categories (games are named by their path in Games/games.json).
// - Devs can block a category for one person, or let one person see a category that is blocked by default.
// - A game is hidden from someone if ANY of its categories is blocked for them.
// - Admin accounts skip "blocked by default", so devs see every game, but a category blocked
//   for one admin by name still applies to them.
//
// Games are plain files on GitHub Pages, so this keeps blocked games out of someone's list and
// out of search, Random, favorites and recents; it can't stop someone who types a game's address.
//
//   GET  /api/categories                        the categories this person can see, and the game paths hidden from them
//   GET  /api/admin/categories                  every category with its games
//   POST /api/admin/categories                  { name, emoji, blockedDefault }
//   PATCH /api/admin/categories/:id             { name, emoji, blockedDefault, sort }
//   DELETE /api/admin/categories/:id
//   PUT  /api/admin/categories/:id/games        { paths: [...] }      the games in a category
//   PUT  /api/admin/game-categories             { path, categoryIds } the categories of one game
//   GET  /api/admin/accounts/:id/categories     each category with this person's setting
//   PUT  /api/admin/accounts/:id/categories/:cid { mode: 'block' | 'allow' | 'default' }

export const CATEGORY_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS game_categories (
     id              INTEGER PRIMARY KEY AUTOINCREMENT,
     name            TEXT NOT NULL,
     emoji           TEXT NOT NULL DEFAULT '',
     blocked_default INTEGER NOT NULL DEFAULT 0,
     sort            INTEGER NOT NULL DEFAULT 0,
     created_at      INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS game_category_games (
     category_id INTEGER NOT NULL,
     game_path   TEXT NOT NULL,
     PRIMARY KEY (category_id, game_path)
   )`,
  `CREATE INDEX IF NOT EXISTS game_category_games_path ON game_category_games(game_path)`,
  `CREATE TABLE IF NOT EXISTS game_category_access (
     account_id  INTEGER NOT NULL,
     category_id INTEGER NOT NULL,
     mode        TEXT NOT NULL,
     created_at  INTEGER NOT NULL,
     PRIMARY KEY (account_id, category_id)
   )`,
];

const MODES = ['block', 'allow'];

function cleanName(v, HttpError) {
  const name = String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!name) throw new HttpError(400, 'Give the category a name.');
  return name;
}
const cleanEmoji = (v) => String(v ?? '').trim().slice(0, 8);
const cleanPath = (v) => String(v ?? '').trim().replace(/^\/+|\/+$/g, '').slice(0, 300);

async function allCategories(env) {
  const [{ results: cats }, { results: links }] = await Promise.all([
    env.DB.prepare('SELECT * FROM game_categories ORDER BY sort, name COLLATE NOCASE').all(),
    env.DB.prepare('SELECT category_id, game_path FROM game_category_games').all(),
  ]);
  const games = new Map(cats.map((c) => [c.id, []]));
  for (const l of links) games.get(l.category_id)?.push(l.game_path);
  return cats.map((c) => ({
    id: c.id, name: c.name, emoji: c.emoji, blockedDefault: !!c.blocked_default, sort: c.sort,
    games: games.get(c.id) || [],
  }));
}

// Which categories are blocked for this account.
function blockedIds(cats, access, isAdmin) {
  const mode = new Map(access.map((r) => [r.category_id, r.mode]));
  return new Set(cats.filter((c) => mode.get(c.id) === 'block' || (!isAdmin && c.blockedDefault && mode.get(c.id) !== 'allow')).map((c) => c.id));
}

async function getCategory(env, id, HttpError) {
  const c = await env.DB.prepare('SELECT * FROM game_categories WHERE id = ?').bind(Number(id)).first();
  if (!c) throw new HttpError(404, 'Category not found.');
  return c;
}

export async function categoriesRoute(request, env, path, m, h) {
  const { requireUser, readJson, json, HttpError, nowSec } = h;
  if (m === 'GET' && path === '/api/categories') {
    const { account } = await requireUser(request, env);
    const cats = await allCategories(env);
    const { results: access } = await env.DB.prepare('SELECT category_id, mode FROM game_category_access WHERE account_id = ?').bind(account.id).all();
    const blocked = blockedIds(cats, access, !!account.admin);
    const hidden = new Set(cats.filter((c) => blocked.has(c.id)).flatMap((c) => c.games));
    return json({
      categories: cats.filter((c) => !blocked.has(c.id)).map(({ id, name, emoji, games }) => ({ id, name, emoji, games: games.filter((p) => !hidden.has(p)) })),
      hidden: [...hidden],
    });
  }
  return null;
}

// Called after requireAdmin.
export async function adminCategoriesRoute(request, env, path, m, h) {
  const { readJson, json, HttpError, nowSec, match } = h;
  let p;
  if (path === '/api/admin/categories') {
    if (m === 'GET') return json({ categories: await allCategories(env) });
    if (m === 'POST') {
      const body = await readJson(request);
      const name = cleanName(body.name, HttpError);
      const clash = await env.DB.prepare('SELECT id FROM game_categories WHERE name = ? COLLATE NOCASE').bind(name).first();
      if (clash) throw new HttpError(409, 'There is already a category with that name.');
      const top = await env.DB.prepare('SELECT COALESCE(MAX(sort), 0) AS s FROM game_categories').first();
      const r = await env.DB.prepare('INSERT INTO game_categories (name, emoji, blocked_default, sort, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(name, cleanEmoji(body.emoji), body.blockedDefault ? 1 : 0, (top?.s || 0) + 1, nowSec()).run();
      return json({ ok: true, id: r.meta.last_row_id });
    }
  }
  if ((p = match(path, '/api/admin/categories/:id'))) {
    const c = await getCategory(env, p.id, HttpError);
    if (m === 'PATCH') {
      const body = await readJson(request);
      const sets = [], vals = [];
      if (body.name !== undefined) {
        const name = cleanName(body.name, HttpError);
        const clash = await env.DB.prepare('SELECT id FROM game_categories WHERE name = ? COLLATE NOCASE AND id != ?').bind(name, c.id).first();
        if (clash) throw new HttpError(409, 'There is already a category with that name.');
        sets.push('name = ?'); vals.push(name);
      }
      if (body.emoji !== undefined) { sets.push('emoji = ?'); vals.push(cleanEmoji(body.emoji)); }
      if (body.blockedDefault !== undefined) { sets.push('blocked_default = ?'); vals.push(body.blockedDefault ? 1 : 0); }
      if (body.sort !== undefined) { sets.push('sort = ?'); vals.push(Math.trunc(Number(body.sort)) || 0); }
      if (sets.length) await env.DB.prepare(`UPDATE game_categories SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, c.id).run();
      return json({ ok: true });
    }
    if (m === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM game_category_games WHERE category_id = ?').bind(c.id),
        env.DB.prepare('DELETE FROM game_category_access WHERE category_id = ?').bind(c.id),
        env.DB.prepare('DELETE FROM game_categories WHERE id = ?').bind(c.id),
      ]);
      return json({ ok: true });
    }
  }
  if (m === 'PUT' && (p = match(path, '/api/admin/categories/:id/games'))) {
    const c = await getCategory(env, p.id, HttpError);
    const body = await readJson(request);
    const paths = [...new Set((Array.isArray(body.paths) ? body.paths : []).map(cleanPath).filter(Boolean))].slice(0, 2000);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM game_category_games WHERE category_id = ?').bind(c.id),
      ...paths.map((gp) => env.DB.prepare('INSERT INTO game_category_games (category_id, game_path) VALUES (?, ?)').bind(c.id, gp)),
    ]);
    return json({ ok: true, count: paths.length });
  }
  if (m === 'PUT' && path === '/api/admin/game-categories') {
    const body = await readJson(request);
    const gp = cleanPath(body.path);
    if (!gp) throw new HttpError(400, 'Which game?');
    const ids = [...new Set((Array.isArray(body.categoryIds) ? body.categoryIds : []).map(Number).filter(Number.isInteger))];
    const { results: known } = await env.DB.prepare('SELECT id FROM game_categories').all();
    const ok = new Set(known.map((k) => k.id));
    await env.DB.batch([
      env.DB.prepare('DELETE FROM game_category_games WHERE game_path = ?').bind(gp),
      ...ids.filter((id) => ok.has(id)).map((id) => env.DB.prepare('INSERT INTO game_category_games (category_id, game_path) VALUES (?, ?)').bind(id, gp)),
    ]);
    return json({ ok: true });
  }
  if (m === 'GET' && (p = match(path, '/api/admin/accounts/:id/categories'))) {
    const a = await env.DB.prepare('SELECT id, admin FROM accounts WHERE id = ?').bind(Number(p.id)).first();
    if (!a) throw new HttpError(404, 'Account not found.');
    const cats = await allCategories(env);
    const { results: access } = await env.DB.prepare('SELECT category_id, mode FROM game_category_access WHERE account_id = ?').bind(a.id).all();
    const mode = new Map(access.map((r) => [r.category_id, r.mode]));
    const blocked = blockedIds(cats, access, !!a.admin);
    return json({
      admin: !!a.admin,
      categories: cats.map((c) => ({ id: c.id, name: c.name, emoji: c.emoji, blockedDefault: c.blockedDefault, games: c.games.length, mode: mode.get(c.id) || 'default', blocked: blocked.has(c.id) })),
    });
  }
  if (m === 'PUT' && (p = match(path, '/api/admin/accounts/:id/categories/:cid'))) {
    const a = await env.DB.prepare('SELECT id FROM accounts WHERE id = ?').bind(Number(p.id)).first();
    if (!a) throw new HttpError(404, 'Account not found.');
    const c = await getCategory(env, p.cid, HttpError);
    const body = await readJson(request);
    if (MODES.includes(body.mode)) {
      await env.DB.prepare(
        `INSERT INTO game_category_access (account_id, category_id, mode, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(account_id, category_id) DO UPDATE SET mode = excluded.mode`
      ).bind(a.id, c.id, body.mode, nowSec()).run();
    } else {
      await env.DB.prepare('DELETE FROM game_category_access WHERE account_id = ? AND category_id = ?').bind(a.id, c.id).run();
    }
    return json({ ok: true });
  }
  return null;
}

export const categoriesForgetAccount = (env, id) =>
  env.DB.prepare('DELETE FROM game_category_access WHERE account_id = ?').bind(id).run();
