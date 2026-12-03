// WineDog chat extras: "doing now" statuses, pictures in chats, reporting direct messages,
// and messages that disappear after a day.
//
//   POST   /api/profile/doing                     { doing, hours }   custom status line (hours: 0 = keep it)
//   GET    /api/chat-img/:key                     a picture sent in a chat (the long random key is the pass)
//   DELETE /api/chat/:id/messages/:mid            delete your own direct message
//   POST   /api/chat/:id/messages/:mid/report     { reason }   report a direct message to the admins
//
//   Admin (behind requireAdmin):
//   DELETE /api/admin/dm-messages/:mid            remove a reported direct message
//   DELETE /api/admin/accounts/:id/doing          clear someone's status line
//
// Pictures are kept in D1 (table chat_images) and go away with their message after 24 hours.
// Reported messages (and their pictures) are kept until an admin deals with the report in /dev.

export const CHAT_TTL = 24 * 3600;              // messages disappear after this many seconds
export const IMAGE_MAX_BYTES = 1_500_000;       // after decoding; the page shrinks pictures well below this
const IMAGES_PER_HOUR = 40;
const DOING_MAX = 60;
const EXPIRE_EVERY_MS = 5 * 60 * 1000;

export const SOCIAL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS chat_images (
     key        TEXT PRIMARY KEY,
     account_id INTEGER NOT NULL,
     type       TEXT NOT NULL,
     data       BLOB NOT NULL,
     bytes      INTEGER NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  'CREATE INDEX IF NOT EXISTS chat_images_created ON chat_images(created_at)',
  'CREATE INDEX IF NOT EXISTS chat_images_account ON chat_images(account_id, created_at)',
  'CREATE INDEX IF NOT EXISTS messages_created ON messages(created_at)',
  'CREATE INDEX IF NOT EXISTS group_messages_created ON group_messages(created_at)',
];

export const SOCIAL_COLUMNS = [
  "ALTER TABLE accounts ADD COLUMN doing TEXT NOT NULL DEFAULT ''",   // "what I'm doing" status line
  'ALTER TABLE accounts ADD COLUMN doing_until INTEGER',              // when it clears by itself (null = never)
  "ALTER TABLE messages ADD COLUMN image TEXT NOT NULL DEFAULT ''",   // chat_images key
  'ALTER TABLE messages ADD COLUMN deleted_by TEXT',                  // null, 'self' or 'admin'
  "ALTER TABLE group_messages ADD COLUMN image TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE group_reports ADD COLUMN dm INTEGER NOT NULL DEFAULT 0', // 1 = message_id is a direct message
];

export const chatCutoff = (now) => now - CHAT_TTL;

// ---------------------------------------------------------------- statuses

// The status line, unless it has run out or the person looks offline.
export function doingOf(a, now) {
  if (!a.doing || (a.status || 'online') === 'offline') return '';
  if (a.doing_until && a.doing_until <= now) return '';
  return a.doing;
}

export function cleanDoing(v) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim();
}

export async function setDoing(request, env, h) {
  const { account } = await h.requireUser(request, env);
  const body = await h.readJson(request);
  const doing = cleanDoing(body.doing);
  if ([...doing].length > DOING_MAX) throw new h.HttpError(400, `Keep it to ${DOING_MAX} characters.`);
  const hours = Math.max(0, Math.min(24 * 7, Number(body.hours) || 0));
  const until = doing && hours ? h.nowSec() + Math.round(hours * 3600) : null;
  await env.DB.prepare('UPDATE accounts SET doing = ?, doing_until = ? WHERE id = ?').bind(doing, until, account.id).run();
  return h.json({ ok: true, doing, doingUntil: until });
}

// ---------------------------------------------------------------- pictures

const TYPES = { 'image/jpeg': [0xff, 0xd8], 'image/png': [0x89, 0x50], 'image/webp': [0x52, 0x49], 'image/gif': [0x47, 0x49] };

// Saves a data: URL picture and answers its key. Throws a friendly error if it can't be used.
export async function storeImage(env, account, dataUrl, h) {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new h.HttpError(400, 'That picture could not be used.');
  if (m[2].length > Math.ceil(IMAGE_MAX_BYTES / 3) * 4 + 4) throw new h.HttpError(400, 'That picture is too big.');
  let bytes;
  try {
    const bin = atob(m[2]);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch { throw new h.HttpError(400, 'That picture could not be used.'); }
  const magic = TYPES[m[1]];
  if (bytes.length < 16 || bytes[0] !== magic[0] || bytes[1] !== magic[1]) throw new h.HttpError(400, 'That picture could not be used.');
  if (bytes.length > IMAGE_MAX_BYTES) throw new h.HttpError(400, 'That picture is too big.');
  const now = h.nowSec();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_images WHERE account_id = ? AND created_at > ?').bind(account.id, now - 3600).first();
  if (recent.n >= IMAGES_PER_HOUR) throw new h.HttpError(429, "You've sent a lot of pictures. Try again in a while.");
  const key = b64url(crypto.getRandomValues(new Uint8Array(18)));
  await env.DB.prepare('INSERT INTO chat_images (key, account_id, type, data, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(key, account.id, m[1], bytes.buffer, bytes.length, now).run();
  return key;
}

// Sent without a sign-in so it works in <img>. The 24-character random key is only ever given to
// the people in that chat (and admins looking at a report), and the picture is deleted after a day.
export async function serveImage(env, key) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(key)) return new Response('Not found', { status: 404 });
  const row = await env.DB.prepare('SELECT type, data FROM chat_images WHERE key = ?').bind(key).first();
  if (!row) return new Response('This picture is gone. Chat pictures disappear after a day.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return new Response(new Uint8Array(row.data), {
    headers: {
      'Content-Type': row.type,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}

// SQL to delete the picture of a message, to run alongside marking the message deleted.
// keepReported: leave it while a report on the message is open, so the admins can still see it.
export function dropImageSql(env, table, messageId, keepReported = false) {
  const dm = table === 'messages' ? 1 : 0;
  const guard = keepReported ? ` AND NOT EXISTS (SELECT 1 FROM group_reports WHERE dm = ${dm} AND message_id = ?1 AND resolved_at IS NULL)` : '';
  return env.DB.prepare(`DELETE FROM chat_images WHERE key = (SELECT image FROM ${table} WHERE id = ?1 AND image != '')${guard}`).bind(Number(messageId));
}

// ---------------------------------------------------------------- direct messages: delete and report

export async function dmMessageRoute(request, env, m, other, mid, h) {
  const { account } = await h.requireUser(request, env);
  const me = account.id;
  const msg = await env.DB.prepare(
    'SELECT id, from_id, to_id, deleted_by FROM messages WHERE id = ? AND ((from_id = ?2 AND to_id = ?3) OR (from_id = ?3 AND to_id = ?2))'
  ).bind(Number(mid), me, Number(other)).first();
  if (!msg) throw new h.HttpError(404, 'Message not found.');
  if (m === 'DELETE') {
    if (msg.from_id !== me) throw new h.HttpError(403, 'You can only delete your own messages.');
    await env.DB.batch([
      dropImageSql(env, 'messages', msg.id, true),
      env.DB.prepare("UPDATE messages SET deleted_by = 'self' WHERE id = ? AND deleted_by IS NULL").bind(msg.id),
    ]);
    return h.json({ ok: true });
  }
  // report
  if (msg.from_id === me) throw new h.HttpError(400, "You can't report your own message.");
  const body = await h.readJson(request);
  const dup = await env.DB.prepare('SELECT id FROM group_reports WHERE dm = 1 AND message_id = ? AND reporter_id = ?').bind(msg.id, me).first();
  if (!dup) {
    const today = await env.DB.prepare('SELECT COUNT(*) AS n FROM group_reports WHERE reporter_id = ? AND created_at > ?').bind(me, h.nowSec() - 86400).first();
    if (today.n >= 30) throw new h.HttpError(429, "You've sent a lot of reports today. The admins will look at them.");
    const reason = String(body.reason ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
    await env.DB.prepare('INSERT INTO group_reports (message_id, group_id, reporter_id, reason, created_at, dm) VALUES (?, 0, ?, ?, ?, 1)')
      .bind(msg.id, me, reason, h.nowSec()).run();
  }
  return h.json({ ok: true });
}

export async function adminSocialRoute(request, env, path, m, h) {
  let q;
  if (m === 'DELETE' && (q = h.match(path, '/api/admin/dm-messages/:mid'))) {
    const id = Number(q.mid);
    await env.DB.batch([
      dropImageSql(env, 'messages', id),
      env.DB.prepare("UPDATE messages SET deleted_by = 'admin', image = '' WHERE id = ?").bind(id),
      env.DB.prepare('UPDATE group_reports SET resolved_at = ? WHERE dm = 1 AND message_id = ? AND resolved_at IS NULL').bind(h.nowSec(), id),
    ]);
    return h.json({ ok: true });
  }
  if (m === 'DELETE' && (q = h.match(path, '/api/admin/accounts/:id/doing'))) {
    const r = await env.DB.prepare("UPDATE accounts SET doing = '', doing_until = NULL WHERE id = ?").bind(Number(q.id)).run();
    if (!r.meta.changes) throw new h.HttpError(404, 'Account not found.');
    return h.json({ ok: true });
  }
  return null;
}

// ---------------------------------------------------------------- disappearing messages

// Deletes chat messages (and their pictures and chat alerts) older than a day. Messages with a
// report the admins haven't dealt with yet are kept, so /dev can still see them.
// Runs at most every few minutes per Worker instance, after the answer has gone out.
let lastExpire = 0;
export function maybeExpireChats(env, ctx) {
  const now = Date.now();
  if (now - lastExpire < EXPIRE_EVERY_MS) return;
  lastExpire = now;
  const job = expireChats(env).catch((e) => { console.error('expire chats', e); lastExpire = 0; });
  if (ctx?.waitUntil) ctx.waitUntil(job);
}

export async function expireChats(env) {
  const cutoff = chatCutoff(Math.floor(Date.now() / 1000));
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM messages WHERE created_at < ?1
         AND id NOT IN (SELECT message_id FROM group_reports WHERE dm = 1 AND resolved_at IS NULL)`
    ).bind(cutoff),
    env.DB.prepare(
      `DELETE FROM group_messages WHERE created_at < ?1
         AND id NOT IN (SELECT message_id FROM group_reports WHERE dm = 0 AND resolved_at IS NULL)`
    ).bind(cutoff),
    env.DB.prepare(
      `DELETE FROM chat_images WHERE created_at < ?1
         AND key NOT IN (SELECT image FROM messages WHERE image != '')
         AND key NOT IN (SELECT image FROM group_messages WHERE image != '')`
    ).bind(cutoff),
    env.DB.prepare("DELETE FROM notifications WHERE kind IN ('chat', 'call') AND created_at < ?1").bind(cutoff),
  ]);
}

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
