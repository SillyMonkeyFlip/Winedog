// WineDog points shop (the Shop tab).
//
// People earn points for time they are actually on the site, and spend them on looks:
// name colors, name fonts, name glows, a badge next to the name, a frame around the
// profile picture, and an animated background and floating effect on their profile card.
// What someone has on ("equipped") is part of their public card, so everyone sees it
// wherever their name or picture shows.
//
// Earning (all checked here, not in the browser):
//   - The page sends POST /api/shop/beat about once a minute while it is open, visible and
//     being used (mouse, keys, touch, a game or video that is focused or playing).
//   - Each beat is worth POINTS_PER_BEAT, but only if at least MIN_BEAT_GAP seconds have
//     passed since the last paid beat for that account. Many tabs or devices at once earn
//     no faster than one.
//   - At most DAILY_CAP points a day from time (days reset at midnight UTC).
//   - The first paid beat of the day also gives a daily bonus, bigger for each day in a row
//     (up to STREAK_MAX days).
//
//   GET  /api/shop          { points, earnedToday, dailyCap, streak, items, owned, equipped }
//   POST /api/shop/beat     { active }        -> { points, earned, bonus, earnedToday, ... }
//   POST /api/shop/buy      { item }          -> { points, owned }
//   POST /api/shop/equip    { slot, item }    -> { equipped }   (item null or '' takes it off)
//   POST /api/admin/accounts/:id/points  { action: add|subtract|set, amount }
//   GET  /api/admin/accounts/:id/gifts   -> { items: [{ id, name, owned, wearing }] }  (staff-only items)
//   POST /api/admin/accounts/:id/gifts   { item, action: give|take|on|off }
//        give = they get it and wear it, take = gone for good, off = taken off but they keep it, on = put on

const POINTS_PER_BEAT = 1;   // one point a minute
const MIN_BEAT_GAP = 50;     // seconds between paid beats (the page sends one every 60)
const DAILY_CAP = 300;       // points a day from time on the site (5 hours)
const DAILY_BONUS = 20;      // first visit of the day
const STREAK_STEP = 5;       // + this much per day in a row
const STREAK_MAX = 7;        // bonus stops growing after a week (20 + 6*5 = 50)
const MAX_POINTS = 10000000;

// Kinds of things you can wear. One item per slot at a time.
export const SLOTS = {
  color: 'Name color',
  font: 'Name font',
  glow: 'Name glow',
  badge: 'Name badge',
  frame: 'Picture frame',
  bg: 'Profile background',
  fx: 'Profile effect',
  crown: 'Crown',
};

// The catalog. Prices live only here; how each one looks is in assets/shop.css (class lk-<id>).
// Changing a price never changes what people already own. Removing an item takes it off
// whoever had it on, and nobody can buy it any more.
export const ITEMS = [
  // Name colors: plain
  { id: 'c-rose', slot: 'color', name: 'Rose', price: 50 },
  { id: 'c-sky', slot: 'color', name: 'Sky', price: 50 },
  { id: 'c-mint', slot: 'color', name: 'Mint', price: 50 },
  { id: 'c-lemon', slot: 'color', name: 'Lemon', price: 50 },
  { id: 'c-tangerine', slot: 'color', name: 'Tangerine', price: 50 },
  { id: 'c-grape', slot: 'color', name: 'Grape', price: 75 },
  { id: 'c-blood', slot: 'color', name: 'Crimson', price: 75 },
  { id: 'c-gold', slot: 'color', name: 'Gold', price: 120 },
  // Name colors: gradients
  { id: 'g-sunset', slot: 'color', name: 'Sunset', price: 200 },
  { id: 'g-ocean', slot: 'color', name: 'Ocean', price: 200 },
  { id: 'g-cotton', slot: 'color', name: 'Cotton Candy', price: 220 },
  { id: 'g-toxic', slot: 'color', name: 'Toxic', price: 220 },
  { id: 'g-wine', slot: 'color', name: 'Fine Wine', price: 250 },
  { id: 'g-galaxy', slot: 'color', name: 'Galaxy', price: 300, animated: true },
  { id: 'g-fire', slot: 'color', name: 'Fire', price: 350, animated: true },
  { id: 'g-rainbow', slot: 'color', name: 'Rainbow', price: 500, animated: true },
  { id: 'g-chrome', slot: 'color', name: 'Chrome', price: 450, animated: true },

  // Name fonts
  { id: 'f-comic', slot: 'font', name: 'Comic', price: 100 },
  { id: 'f-typewriter', slot: 'font', name: 'Typewriter', price: 120 },
  { id: 'f-pacifico', slot: 'font', name: 'Surfer', price: 150 },
  { id: 'f-lobster', slot: 'font', name: 'Diner', price: 150 },
  { id: 'f-bungee', slot: 'font', name: 'Block', price: 180 },
  { id: 'f-orbitron', slot: 'font', name: 'Sci-fi', price: 180 },
  { id: 'f-creepster', slot: 'font', name: 'Spooky', price: 200 },
  { id: 'f-pixel', slot: 'font', name: 'Pixel', price: 250 },

  // Name glows
  { id: 'w-soft', slot: 'glow', name: 'Soft glow', price: 120 },
  { id: 'w-neon-pink', slot: 'glow', name: 'Neon pink', price: 200 },
  { id: 'w-neon-blue', slot: 'glow', name: 'Neon blue', price: 200 },
  { id: 'w-toxic', slot: 'glow', name: 'Radioactive', price: 220 },
  { id: 'w-pulse', slot: 'glow', name: 'Heartbeat', price: 350, animated: true },
  { id: 'w-rainbow', slot: 'glow', name: 'Rainbow glow', price: 450, animated: true },

  // Badges next to the name
  { id: 'b-paw', slot: 'badge', name: 'Paw', price: 75, emoji: '🐾' },
  { id: 'b-grape', slot: 'badge', name: 'Grapes', price: 75, emoji: '🍇' },
  { id: 'b-star', slot: 'badge', name: 'Star', price: 100, emoji: '⭐' },
  { id: 'b-fire', slot: 'badge', name: 'Fire', price: 100, emoji: '🔥' },
  { id: 'b-moon', slot: 'badge', name: 'Moon', price: 100, emoji: '🌙' },
  { id: 'b-game', slot: 'badge', name: 'Gamer', price: 120, emoji: '🎮' },
  { id: 'b-skull', slot: 'badge', name: 'Skull', price: 120, emoji: '💀' },
  { id: 'b-diamond', slot: 'badge', name: 'Diamond', price: 400, emoji: '💎' },

  // Picture frames
  { id: 'fr-silver', slot: 'frame', name: 'Silver', price: 200 },
  { id: 'fr-gold', slot: 'frame', name: 'Gold', price: 300 },
  { id: 'fr-grape', slot: 'frame', name: 'Grapevine', price: 300 },
  { id: 'fr-ice', slot: 'frame', name: 'Ice', price: 350 },
  { id: 'fr-neon', slot: 'frame', name: 'Neon', price: 450, animated: true },
  { id: 'fr-fire', slot: 'frame', name: 'Fire', price: 550, animated: true },
  { id: 'fr-rainbow', slot: 'frame', name: 'Rainbow', price: 700, animated: true },

  // Profile backgrounds (on the profile card)
  { id: 'bg-sunset', slot: 'bg', name: 'Sunset', price: 300 },
  { id: 'bg-paws', slot: 'bg', name: 'Paw prints', price: 350, animated: true },
  { id: 'bg-aurora', slot: 'bg', name: 'Aurora', price: 500, animated: true },
  { id: 'bg-ocean', slot: 'bg', name: 'Deep sea', price: 500, animated: true },
  { id: 'bg-stars', slot: 'bg', name: 'Starfield', price: 600, animated: true },
  { id: 'bg-lava', slot: 'bg', name: 'Lava lamp', price: 650, animated: true },
  { id: 'bg-synth', slot: 'bg', name: 'Synthwave', price: 800, animated: true },

  // Profile effects (float over the profile card)
  { id: 'fx-sparkles', slot: 'fx', name: 'Sparkles', price: 400, animated: true },
  { id: 'fx-hearts', slot: 'fx', name: 'Hearts', price: 400, animated: true },
  { id: 'fx-snow', slot: 'fx', name: 'Snow', price: 450, animated: true },
  { id: 'fx-bubbles', slot: 'fx', name: 'Bubbles', price: 450, animated: true },
  { id: 'fx-fireflies', slot: 'fx', name: 'Fireflies', price: 550, animated: true },
  { id: 'fx-grapes', slot: 'fx', name: 'Grape rain', price: 600, animated: true },
  { id: 'fx-confetti', slot: 'fx', name: 'Confetti', price: 750, animated: true },

  // Crowns (sit on top of the profile picture). staffOnly: can't be bought, only given
  // and taken away by staff from /dev (adminGifts below). The holder can wear it or take it off.
  { id: 'cr-dragon', slot: 'crown', name: 'Dragon crown', price: 0, staffOnly: true, animated: true },
];
const BY_ID = new Map(ITEMS.map((i) => [i.id, i]));

export const SHOP_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS shop_owned (
     account_id INTEGER NOT NULL,
     item_id    TEXT NOT NULL,
     price      INTEGER NOT NULL DEFAULT 0,
     bought_at  INTEGER NOT NULL,
     PRIMARY KEY (account_id, item_id)
   )`,
];
export const SHOP_COLUMNS = [
  'ALTER TABLE accounts ADD COLUMN points INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE accounts ADD COLUMN points_total INTEGER NOT NULL DEFAULT 0', // everything ever earned
  "ALTER TABLE accounts ADD COLUMN points_day TEXT NOT NULL DEFAULT ''",      // UTC date of points_today
  'ALTER TABLE accounts ADD COLUMN points_today INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE accounts ADD COLUMN points_streak INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE accounts ADD COLUMN points_beat_at INTEGER',
  "ALTER TABLE accounts ADD COLUMN cosmetics TEXT NOT NULL DEFAULT ''",       // JSON { slot: itemId }
];

// What someone has on, as sent to everyone: { color, font, glow, badge, frame, bg, fx, crown },
// plus their free profile style { nameColor, cardColor, hideCrown }.
// Unknown or removed items are left out. Badges carry their emoji so the page needs no list.
export function lookOf(a) {
  let raw;
  try { raw = a?.cosmetics ? JSON.parse(a.cosmetics) : null; } catch { raw = null; }
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const slot of Object.keys(SLOTS)) {
    const item = BY_ID.get(raw[slot]);
    if (item && item.slot === slot) out[slot] = item.id;
  }
  if (out.badge) out.badgeEmoji = BY_ID.get(out.badge).emoji;
  // Free profile style picked on the Profile tab (setProfileStyle below), kept in the same JSON.
  if (HEX.test(raw.nameColor || '')) out.nameColor = raw.nameColor.toLowerCase();
  if (HEX.test(raw.cardColor || '')) out.cardColor = raw.cardColor.toLowerCase();
  if (raw.hideCrown === true) out.hideCrown = true;
  return Object.keys(out).length ? out : null;
}

const HEX = /^#[0-9a-f]{6}$/i;

// Profile tab: free name color, profile card color, and (Admins only) hiding the Admin crown.
//   POST /api/profile/style  { nameColor?, cardColor?, hideCrown? }
//   Only the fields sent change. '' or null clears a color.
export async function setProfileStyle(request, env, h, isAdmin) {
  const { account } = await h.requireUser(request, env);
  const body = await h.readJson(request);
  const look = lookOf(account) || {};
  delete look.badgeEmoji;
  for (const k of ['nameColor', 'cardColor']) {
    if (!(k in body)) continue;
    const v = body[k] == null ? '' : String(body[k]);
    if (v === '') delete look[k];
    else if (HEX.test(v)) look[k] = v.toLowerCase();
    else throw new h.HttpError(400, 'Colors look like #ff66aa.');
  }
  if ('hideCrown' in body) {
    if (!isAdmin(account)) throw new h.HttpError(403, 'Only Admins have a crown to take off.');
    if (body.hideCrown) look.hideCrown = true;
    else delete look.hideCrown;
  }
  const text = Object.keys(look).length ? JSON.stringify(look) : '';
  await env.DB.prepare('UPDATE accounts SET cosmetics = ? WHERE id = ?').bind(text, account.id).run();
  return h.json({ ok: true, look: lookOf({ cosmetics: text }) || {} });
}

const dayOf = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);

function walletOf(a, now) {
  const today = dayOf(now);
  return {
    points: a.points || 0,
    earnedToday: a.points_day === today ? a.points_today || 0 : 0,
    dailyCap: DAILY_CAP,
    streak: a.points_streak || 0,
    gotBonusToday: a.points_day === today,
  };
}

export async function shopRoute(request, env, path, m, h) {
  const { account } = await h.requireUser(request, env);
  const now = h.nowSec();

  if (m === 'GET' && path === '/api/shop') {
    const { results } = await env.DB.prepare('SELECT item_id FROM shop_owned WHERE account_id = ?').bind(account.id).all();
    return h.json({
      ...walletOf(account, now),
      slots: SLOTS,
      items: ITEMS,
      owned: results.map((r) => r.item_id).filter((id) => BY_ID.has(id)),
      equipped: lookOf(account) || {},
      perMinute: POINTS_PER_BEAT,
    });
  }

  if (m === 'POST' && path === '/api/shop/beat') {
    const body = await h.readJson(request);
    const w = walletOf(account, now);
    const tooSoon = account.points_beat_at && now - account.points_beat_at < MIN_BEAT_GAP;
    if (!body.active || tooSoon) return h.json({ ...w, earned: 0, bonus: 0 });

    const today = dayOf(now);
    const firstToday = account.points_day !== today;
    let bonus = 0;
    let streak = account.points_streak || 0;
    if (firstToday) {
      const yesterday = dayOf(now - 86400);
      streak = account.points_day === yesterday ? streak + 1 : 1;
      bonus = DAILY_BONUS + STREAK_STEP * (Math.min(streak, STREAK_MAX) - 1);
    }
    const earned = Math.max(0, Math.min(POINTS_PER_BEAT, DAILY_CAP - w.earnedToday));
    const add = earned + bonus;
    // The WHERE makes two beats that arrive together count once: only the one that still
    // sees the old points_beat_at gets paid.
    const r = await env.DB.prepare(
      `UPDATE accounts SET points = MIN(?1, points + ?2), points_total = points_total + ?2,
              points_today = ?3, points_day = ?4, points_streak = ?5, points_beat_at = ?6
        WHERE id = ?7 AND (points_beat_at IS ?8)`
    ).bind(MAX_POINTS, add, w.earnedToday + earned, today, streak, now, account.id, account.points_beat_at ?? null).run();
    if (!r.meta?.changes) return h.json({ ...w, earned: 0, bonus: 0 });
    return h.json({
      points: Math.min(MAX_POINTS, w.points + add), earnedToday: w.earnedToday + earned, dailyCap: DAILY_CAP,
      streak, gotBonusToday: true, earned, bonus,
    });
  }

  if (m === 'POST' && path === '/api/shop/buy') {
    const body = await h.readJson(request);
    const item = BY_ID.get(String(body.item || ''));
    if (!item) throw new h.HttpError(404, 'That item is not in the shop.');
    if (item.staffOnly) throw new h.HttpError(403, 'Only WineDog staff can give this out.');
    // Both run as one transaction: points come off only if they have enough and don't
    // already own it, and the item is added only if the points came off.
    const [paid] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE accounts SET points = points - ?1
          WHERE id = ?2 AND points >= ?1
            AND NOT EXISTS (SELECT 1 FROM shop_owned WHERE account_id = ?2 AND item_id = ?3)`
      ).bind(item.price, account.id, item.id),
      env.DB.prepare('INSERT OR IGNORE INTO shop_owned (account_id, item_id, price, bought_at) SELECT ?1, ?2, ?3, ?4 WHERE changes() = 1')
        .bind(account.id, item.id, item.price, now),
    ]);
    if (!paid.meta?.changes) {
      const own = await env.DB.prepare('SELECT 1 FROM shop_owned WHERE account_id = ? AND item_id = ?').bind(account.id, item.id).first();
      if (own) throw new h.HttpError(409, 'You already have that.');
      throw new h.HttpError(402, `You need ${item.price - (account.points || 0)} more points for that.`);
    }
    const a = await env.DB.prepare('SELECT points FROM accounts WHERE id = ?').bind(account.id).first();
    return h.json({ ok: true, points: a.points, item: item.id });
  }

  if (m === 'POST' && path === '/api/shop/equip') {
    const body = await h.readJson(request);
    const slot = String(body.slot || '');
    if (!SLOTS[slot]) throw new h.HttpError(400, 'Unknown slot.');
    const look = lookOf(account) || {};
    delete look.badgeEmoji;
    if (body.item) {
      const item = BY_ID.get(String(body.item));
      if (!item || item.slot !== slot) throw new h.HttpError(400, 'That item does not go there.');
      const own = await env.DB.prepare('SELECT 1 FROM shop_owned WHERE account_id = ? AND item_id = ?').bind(account.id, item.id).first();
      if (!own) throw new h.HttpError(403, item.staffOnly ? 'Only WineDog staff can give this out.' : 'Buy it first.');
      look[slot] = item.id;
    } else {
      delete look[slot];
    }
    const text = Object.keys(look).length ? JSON.stringify(look) : '';
    await env.DB.prepare('UPDATE accounts SET cosmetics = ? WHERE id = ?').bind(text, account.id).run();
    return h.json({ ok: true, equipped: lookOf({ cosmetics: text }) || {} });
  }

  throw new h.HttpError(404, 'Not found');
}

// Dev panel: add, take away or set someone's points.
export async function adminPoints(request, env, id, h) {
  const a = await env.DB.prepare('SELECT id, points FROM accounts WHERE id = ?').bind(Number(id)).first();
  if (!a) throw new h.HttpError(404, 'No such account.');
  const body = await h.readJson(request);
  const amount = Math.round(Number(body.amount));
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_POINTS) throw new h.HttpError(400, 'Enter a number of points.');
  let target;
  if (body.action === 'add') target = a.points + amount;
  else if (body.action === 'subtract') target = a.points - amount;
  else if (body.action === 'set') target = amount;
  else throw new h.HttpError(400, 'Action must be add, subtract or set.');
  target = Math.max(0, Math.min(MAX_POINTS, target));
  await env.DB.prepare('UPDATE accounts SET points = ? WHERE id = ?').bind(target, a.id).run();
  return h.json({ ok: true, points: target });
}

// Dev panel: give, take away, put on or take off a staff-only item (the Dragon crown).
const STAFF_ITEMS = ITEMS.filter((i) => i.staffOnly);

async function setWorn(env, id, slot, itemId) {
  const a = await env.DB.prepare('SELECT cosmetics FROM accounts WHERE id = ?').bind(id).first();
  const look = lookOf(a) || {};
  delete look.badgeEmoji;
  if (itemId) look[slot] = itemId;
  else delete look[slot];
  const text = Object.keys(look).length ? JSON.stringify(look) : '';
  await env.DB.prepare('UPDATE accounts SET cosmetics = ? WHERE id = ?').bind(text, id).run();
}

export async function adminGifts(request, env, id, m, h) {
  const a = await env.DB.prepare('SELECT id, cosmetics FROM accounts WHERE id = ?').bind(Number(id)).first();
  if (!a) throw new h.HttpError(404, 'No such account.');
  if (m === 'POST') {
    const body = await h.readJson(request);
    const item = STAFF_ITEMS.find((i) => i.id === String(body.item || ''));
    if (!item) throw new h.HttpError(400, 'That is not a staff item.');
    const action = String(body.action || '');
    if (action === 'give') {
      await env.DB.prepare('INSERT OR IGNORE INTO shop_owned (account_id, item_id, price, bought_at) VALUES (?, ?, 0, ?)')
        .bind(a.id, item.id, h.nowSec()).run();
      await setWorn(env, a.id, item.slot, item.id);
    } else if (action === 'take') {
      await env.DB.prepare('DELETE FROM shop_owned WHERE account_id = ? AND item_id = ?').bind(a.id, item.id).run();
      if ((lookOf(a) || {})[item.slot] === item.id) await setWorn(env, a.id, item.slot, null);
    } else if (action === 'off') {
      if ((lookOf(a) || {})[item.slot] === item.id) await setWorn(env, a.id, item.slot, null);
    } else if (action === 'on') {
      const own = await env.DB.prepare('SELECT 1 FROM shop_owned WHERE account_id = ? AND item_id = ?').bind(a.id, item.id).first();
      if (!own) throw new h.HttpError(409, 'They don\'t have it. Give it to them first.');
      await setWorn(env, a.id, item.slot, item.id);
    } else {
      throw new h.HttpError(400, 'Action must be give, take, on or off.');
    }
  }
  const fresh = await env.DB.prepare('SELECT cosmetics FROM accounts WHERE id = ?').bind(a.id).first();
  const look = lookOf(fresh) || {};
  const { results } = await env.DB.prepare('SELECT item_id FROM shop_owned WHERE account_id = ?').bind(a.id).all();
  const owned = new Set(results.map((r) => r.item_id));
  return h.json({
    ok: true,
    items: STAFF_ITEMS.map((i) => ({ id: i.id, name: i.name, slot: i.slot, owned: owned.has(i.id), wearing: look[i.slot] === i.id })),
  });
}
