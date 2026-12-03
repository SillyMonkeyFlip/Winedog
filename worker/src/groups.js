// WineDog group chats: a named chat with up to 50 people. Lives in the Chat tab next to friends.
//
// Anyone signed in can start a group with their friends. Any member can add their own friends.
// The owner can rename the group, remove people, delete messages and delete the group.
// Everyone can leave, delete their own messages and report a message to the admins.
// Admins (the /dev panel) can read every group, delete messages or groups, remove people,
// mute someone from chatting, and see reported messages.
//
//   GET    /api/groups                            my groups, newest activity first, with unread counts
//   POST   /api/groups                            { name, members: [ids] }
//   GET    /api/groups/:id                        name, owner, members
//   PATCH  /api/groups/:id                        { name }                (owner)
//   DELETE /api/groups/:id                                                (owner)
//   POST   /api/groups/:id/members                { ids: [...] }          (any member, their friends)
//   DELETE /api/groups/:id/members/:uid           leave (yourself) or remove someone (owner)
//   GET    /api/groups/:id/messages?after=N
//   POST   /api/groups/:id/messages               { body }
//   DELETE /api/groups/:id/messages/:mid          your own message, or any message if you own the group
//   POST   /api/groups/:id/messages/:mid/report   { reason }
//
//   Admin (behind requireAdmin):
//   GET    /api/admin/groups                      every group, plus open reports
//   GET    /api/admin/groups/:id                  members + latest messages (deleted ones too)
//   DELETE /api/admin/groups/:id
//   DELETE /api/admin/groups/:id/members/:uid
//   DELETE /api/admin/group-messages/:mid
//   POST   /api/admin/group-reports/:id/resolve
//   POST   /api/admin/accounts/:id/chat-mute      { minutes }  (0 = unmute)

const NAME_MAX = 40;
const MAX_MEMBERS = 50;
const MAX_GROUPS = 50;          // groups one person can be in
const NEW_GROUPS_PER_DAY = 10;
const MSG_MAX = 1000;
const MSG_PER_MINUTE = 20;
const PAGE = 100;
const CHAT_TTL = 24 * 3600;     // messages disappear after a day (see social.js)

export const GROUP_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS chat_groups (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     name        TEXT NOT NULL,
     owner_id    INTEGER NOT NULL,
     created_by  INTEGER NOT NULL,
     created_at  INTEGER NOT NULL,
     last_msg_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS group_members (
     group_id     INTEGER NOT NULL,
     account_id   INTEGER NOT NULL,
     joined_at    INTEGER NOT NULL,
     last_read_id INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (group_id, account_id)
   )`,
  'CREATE INDEX IF NOT EXISTS group_members_account ON group_members(account_id)',
  `CREATE TABLE IF NOT EXISTS group_messages (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     group_id   INTEGER NOT NULL,
     from_id    INTEGER NOT NULL,        -- 0 for "X added Y" style notes
     body       TEXT NOT NULL,
     system     INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     deleted_by TEXT                     -- null, 'self', 'owner' or 'admin'
   )`,
  'CREATE INDEX IF NOT EXISTS group_messages_group ON group_messages(group_id, id)',
  'CREATE INDEX IF NOT EXISTS group_messages_from ON group_messages(from_id, created_at)',
  `CREATE TABLE IF NOT EXISTS group_reports (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     message_id  INTEGER NOT NULL,
     group_id    INTEGER NOT NULL,
     reporter_id INTEGER NOT NULL,
     reason      TEXT NOT NULL DEFAULT '',
     created_at  INTEGER NOT NULL,
     resolved_at INTEGER
   )`,
  'CREATE INDEX IF NOT EXISTS group_reports_open ON group_reports(resolved_at)',
];

// Added to accounts by the main schema code: chat_muted_until (no messages until then).
export const GROUP_COLUMNS = ['ALTER TABLE accounts ADD COLUMN chat_muted_until INTEGER'];

// ---------------------------------------------------------------- helpers

function cleanName(v) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

function cleanBody(v, max) {
  return String(v ?? '').replace(/\r/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, max);
}

export function mutedText(until, now) {
  if (!until || until <= now) return null;
  const mins = Math.ceil((until - now) / 60);
  if (until - now > 3650 * 86400) return 'An admin has stopped you from sending messages.';
  const left = mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.ceil(mins / 60)} hr` : `${Math.ceil(mins / 1440)} days`;
  return `An admin has muted you. You can send messages again in ${left}.`;
}

async function getGroup(env, id, HttpError) {
  const g = await env.DB.prepare('SELECT * FROM chat_groups WHERE id = ?').bind(Number(id)).first();
  if (!g) throw new HttpError(404, 'That group chat was not found.');
  return g;
}

async function requireMember(env, groupId, accountId, HttpError) {
  const g = await getGroup(env, groupId, HttpError);
  const m = await env.DB.prepare('SELECT * FROM group_members WHERE group_id = ? AND account_id = ?').bind(g.id, accountId).first();
  if (!m) throw new HttpError(403, "You're not in that group chat.");
  return { group: g, member: m };
}

async function members(env, groupId, h) {
  const { results } = await env.DB.prepare(
    `SELECT ${h.CARD_COLS}, m.joined_at FROM group_members m JOIN accounts a ON a.id = m.account_id
      WHERE m.group_id = ? ORDER BY m.joined_at, a.id`
  ).bind(groupId).all();
  const now = h.nowSec();
  return results.map((a) => ({ ...h.publicCard(a, now), disabled: !!a.disabled }));
}

function systemMsg(env, groupId, text, now) {
  return env.DB.prepare('INSERT INTO group_messages (group_id, from_id, body, system, created_at) VALUES (?, 0, ?, 1, ?)').bind(groupId, text.slice(0, 300), now);
}

// Friends of `me` among `ids` (others are skipped). Returns account rows.
async function friendsAmong(env, me, ids) {
  const clean = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n !== me))].slice(0, MAX_MEMBERS);
  if (!clean.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.name, a.display_name FROM accounts a
       JOIN friends f ON f.status = 'accepted' AND ((f.a_id = ?1 AND f.b_id = a.id) OR (f.b_id = ?1 AND f.a_id = a.id))
      WHERE a.disabled = 0 AND a.id IN (${clean.map((_, i) => '?' + (i + 2)).join(',')})`
  ).bind(me, ...clean).all();
  return results;
}

function names(list, cardName) {
  const n = list.map(cardName);
  if (n.length <= 3) return n.join(n.length === 2 ? ' and ' : ', ').replace(/, ([^,]*)$/, ' and $1');
  return `${n.slice(0, 2).join(', ')} and ${n.length - 2} others`;
}

// When the owner leaves or is removed, the person who joined earliest takes over. Empty groups are deleted.
async function fixOwner(env, g, h) {
  const next = await env.DB.prepare('SELECT account_id FROM group_members WHERE group_id = ? ORDER BY joined_at, account_id LIMIT 1').bind(g.id).first();
  if (!next) { await deleteGroupRows(env, g.id); return; }
  if (next.account_id !== g.owner_id && !(await env.DB.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND account_id = ?').bind(g.id, g.owner_id).first())) {
    const a = await env.DB.prepare('SELECT id, name, display_name FROM accounts WHERE id = ?').bind(next.account_id).first();
    await env.DB.batch([
      env.DB.prepare('UPDATE chat_groups SET owner_id = ? WHERE id = ?').bind(next.account_id, g.id),
      systemMsg(env, g.id, `${h.cardName(a || { id: next.account_id })} is the group owner now`, h.nowSec()),
    ]);
  }
}

function deleteGroupRows(env, id) {
  return env.DB.batch([
    env.DB.prepare("DELETE FROM chat_images WHERE key IN (SELECT image FROM group_messages WHERE group_id = ? AND image != '')").bind(id),
    env.DB.prepare('DELETE FROM group_messages WHERE group_id = ?').bind(id),
    env.DB.prepare('DELETE FROM group_members WHERE group_id = ?').bind(id),
    env.DB.prepare('DELETE FROM group_reports WHERE group_id = ? AND dm = 0').bind(id),
    env.DB.prepare("DELETE FROM notifications WHERE kind = 'chat' AND link = ?").bind('#chat/g' + id),
    env.DB.prepare('DELETE FROM chat_groups WHERE id = ?').bind(id),
  ]);
}

// Unread group messages for the Chat badge.
export async function groupUnread(env, accountId) {
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM group_members m JOIN group_messages g ON g.group_id = m.group_id
      WHERE m.account_id = ?1 AND g.id > m.last_read_id AND g.from_id != ?1 AND g.system = 0 AND g.deleted_by IS NULL AND g.created_at > ?2`
  ).bind(accountId, Math.floor(Date.now() / 1000) - CHAT_TTL).first();
  return r?.n || 0;
}

// When an account is deleted: leave every group (handing ownership on), drop their reports.
export async function groupsForgetAccount(env, accountId, h) {
  const { results } = await env.DB.prepare('SELECT g.* FROM chat_groups g JOIN group_members m ON m.group_id = g.id WHERE m.account_id = ?').bind(accountId).all();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM group_members WHERE account_id = ?').bind(accountId),
    env.DB.prepare('DELETE FROM group_reports WHERE reporter_id = ?').bind(accountId),
  ]);
  for (const g of results) await fixOwner(env, g, h);
}

function msgOut(r, me) {
  const deleted = !!r.deleted_by;
  return {
    id: r.id,
    from: r.from_id,
    mine: r.from_id === me,
    system: !!r.system,
    body: deleted ? '' : r.body,
    image: deleted ? '' : (r.image || ''),
    deleted: deleted ? r.deleted_by : null,
    at: r.created_at,
  };
}

// ---------------------------------------------------------------- user routes

export async function groupRoute(request, env, path, m, h) {
  const { HttpError, json, match } = h;
  const { account } = await h.requireUser(request, env);
  const me = account.id;
  let q;

  if (path === '/api/groups') {
    if (m === 'GET') return json({ groups: await listGroups(env, me, h) });
    if (m === 'POST') return createGroup(request, env, account, h);
  }
  if ((q = match(path, '/api/groups/:id'))) {
    if (m === 'GET') {
      const { group } = await requireMember(env, q.id, me, HttpError);
      return json({ group: { id: group.id, name: group.name, ownerId: group.owner_id, createdAt: group.created_at }, members: (await members(env, group.id, h)).filter((x) => !x.disabled), me });
    }
    if (m === 'PATCH') {
      const { group } = await requireMember(env, q.id, me, HttpError);
      if (group.owner_id !== me) throw new HttpError(403, 'Only the group owner can rename it.');
      const body = await h.readJson(request);
      const name = cleanName(body.name);
      if (!name) throw new HttpError(400, 'Give the group a name.');
      if (name === group.name) return json({ ok: true, name });
      await env.DB.batch([
        env.DB.prepare('UPDATE chat_groups SET name = ? WHERE id = ?').bind(name, group.id),
        systemMsg(env, group.id, `${h.cardName(account)} renamed the group to "${name}"`, h.nowSec()),
      ]);
      return json({ ok: true, name });
    }
    if (m === 'DELETE') {
      const { group } = await requireMember(env, q.id, me, HttpError);
      if (group.owner_id !== me) throw new HttpError(403, 'Only the group owner can delete it.');
      await deleteGroupRows(env, group.id);
      return json({ ok: true });
    }
  }
  if (m === 'POST' && (q = match(path, '/api/groups/:id/members'))) return addMembers(request, env, account, q.id, h);
  if (m === 'DELETE' && (q = match(path, '/api/groups/:id/members/:uid'))) {
    const { group } = await requireMember(env, q.id, me, HttpError);
    const uid = Number(q.uid);
    if (uid !== me && group.owner_id !== me) throw new HttpError(403, 'Only the group owner can remove people.');
    const target = await env.DB.prepare('SELECT a.id, a.name, a.display_name FROM group_members m JOIN accounts a ON a.id = m.account_id WHERE m.group_id = ? AND m.account_id = ?').bind(group.id, uid).first();
    if (!target) return json({ ok: true });
    const now = h.nowSec();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM group_members WHERE group_id = ? AND account_id = ?').bind(group.id, uid),
      env.DB.prepare("DELETE FROM notifications WHERE account_id = ? AND kind = 'chat' AND link = ?").bind(uid, '#chat/g' + group.id),
      systemMsg(env, group.id, uid === me ? `${h.cardName(target)} left` : `${h.cardName(account)} removed ${h.cardName(target)}`, now),
    ]);
    if (uid !== me) await h.notify(env, uid, { kind: 'chat', title: `You were removed from "${group.name}"`, link: '#chat' });
    await fixOwner(env, group, h);
    return json({ ok: true });
  }
  if ((q = match(path, '/api/groups/:id/messages'))) {
    if (m === 'GET') return readMessages(env, me, q.id, new URL(request.url), h);
    if (m === 'POST') return sendMessage(request, env, account, q.id, h);
  }
  if (m === 'DELETE' && (q = match(path, '/api/groups/:id/messages/:mid'))) {
    const { group } = await requireMember(env, q.id, me, HttpError);
    const msg = await env.DB.prepare('SELECT * FROM group_messages WHERE id = ? AND group_id = ?').bind(Number(q.mid), group.id).first();
    if (!msg || msg.system) throw new HttpError(404, 'Message not found.');
    if (msg.from_id !== me && group.owner_id !== me) throw new HttpError(403, 'You can only delete your own messages.');
    await env.DB.batch([
      h.dropImageSql(env, 'group_messages', msg.id, true),
      env.DB.prepare("UPDATE group_messages SET deleted_by = ? WHERE id = ? AND deleted_by IS NULL").bind(msg.from_id === me ? 'self' : 'owner', msg.id),
    ]);
    return json({ ok: true });
  }
  if (m === 'POST' && (q = match(path, '/api/groups/:id/messages/:mid/report'))) {
    const { group } = await requireMember(env, q.id, me, HttpError);
    const msg = await env.DB.prepare('SELECT id, from_id, system FROM group_messages WHERE id = ? AND group_id = ?').bind(Number(q.mid), group.id).first();
    if (!msg || msg.system) throw new HttpError(404, 'Message not found.');
    if (msg.from_id === me) throw new HttpError(400, "You can't report your own message.");
    const body = await h.readJson(request);
    const dup = await env.DB.prepare('SELECT id FROM group_reports WHERE dm = 0 AND message_id = ? AND reporter_id = ?').bind(msg.id, me).first();
    if (!dup) {
      const today = await env.DB.prepare('SELECT COUNT(*) AS n FROM group_reports WHERE reporter_id = ? AND created_at > ?').bind(me, h.nowSec() - 86400).first();
      if (today.n >= 30) throw new HttpError(429, "You've sent a lot of reports today. The admins will look at them.");
      await env.DB.prepare('INSERT INTO group_reports (message_id, group_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(msg.id, group.id, me, cleanBody(body.reason, 300), h.nowSec()).run();
    }
    return json({ ok: true });
  }
  throw new HttpError(404, 'Not found');
}

async function listGroups(env, me, h) {
  const { results } = await env.DB.prepare(
    `SELECT g.id, g.name, g.owner_id, g.last_msg_at,
            (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id) AS member_count,
            (SELECT COUNT(*) FROM group_messages mm WHERE mm.group_id = g.id AND mm.id > m.last_read_id AND mm.from_id != ?1 AND mm.system = 0 AND mm.deleted_by IS NULL AND mm.created_at > ?2) AS unread,
            (SELECT mm.id FROM group_messages mm WHERE mm.group_id = g.id AND mm.deleted_by IS NULL AND mm.created_at > ?2 ORDER BY mm.id DESC LIMIT 1) AS last_id
       FROM group_members m JOIN chat_groups g ON g.id = m.group_id
      WHERE m.account_id = ?1
      ORDER BY g.last_msg_at DESC`
  ).bind(me, h.chatCutoff(h.nowSec())).all();
  // Last message preview and a few faces for the group picture.
  const lastIds = results.map((r) => r.last_id).filter(Boolean);
  const last = new Map();
  if (lastIds.length) {
    const { results: lm } = await env.DB.prepare(
      `SELECT g.id, g.body, g.image, g.system, g.from_id, a.name, a.display_name FROM group_messages g LEFT JOIN accounts a ON a.id = g.from_id
        WHERE g.id IN (${lastIds.map(() => '?').join(',')})`
    ).bind(...lastIds).all();
    for (const r of lm) last.set(r.id, r);
  }
  const ids = results.map((r) => r.id);
  const faces = new Map();
  if (ids.length) {
    const { results: fm } = await env.DB.prepare(
      `SELECT m.group_id, ${h.CARD_COLS} FROM group_members m JOIN accounts a ON a.id = m.account_id
        WHERE m.group_id IN (${ids.map(() => '?').join(',')}) AND m.account_id != ? AND a.disabled = 0
        ORDER BY m.joined_at`
    ).bind(...ids, me).all();
    const now = h.nowSec();
    for (const a of fm) {
      const list = faces.get(a.group_id) || [];
      if (list.length < 3) list.push(h.publicCard(a, now));
      faces.set(a.group_id, list);
    }
  }
  return results.map((r) => {
    const l = last.get(r.last_id);
    return {
      id: r.id,
      name: r.name,
      ownerId: r.owner_id,
      memberCount: r.member_count,
      unread: r.unread,
      lastAt: r.last_msg_at,
      faces: faces.get(r.id) || [],
      last: l ? { body: l.body.slice(0, 80) || (l.image ? '📷 Picture' : ''), system: !!l.system, mine: l.from_id === me, from: l.system ? '' : h.cardName({ id: l.from_id, name: l.name, display_name: l.display_name }) } : null,
    };
  });
}

async function createGroup(request, env, account, h) {
  const { HttpError, json } = h;
  const body = await h.readJson(request);
  const now = h.nowSec();
  const muted = mutedText(account.chat_muted_until, now);
  if (muted) throw new HttpError(403, muted);
  const people = await friendsAmong(env, account.id, body.members);
  if (!people.length) throw new HttpError(400, 'Pick at least one friend to add.');
  if (people.length + 1 > MAX_MEMBERS) throw new HttpError(400, `Groups can have up to ${MAX_MEMBERS} people.`);
  const name = cleanName(body.name) || names([account, ...people], h.cardName).slice(0, NAME_MAX);
  const [mine, made] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS n FROM group_members WHERE account_id = ?').bind(account.id),
    env.DB.prepare('SELECT COUNT(*) AS n FROM chat_groups WHERE created_by = ? AND created_at > ?').bind(account.id, now - 86400),
  ]);
  if (mine.results[0].n >= MAX_GROUPS) throw new HttpError(400, `You're in ${MAX_GROUPS} groups already. Leave one first.`);
  if (made.results[0].n >= NEW_GROUPS_PER_DAY) throw new HttpError(429, "You've made a lot of groups today. Try again tomorrow.");
  const r = await env.DB.prepare('INSERT INTO chat_groups (name, owner_id, created_by, created_at, last_msg_at) VALUES (?, ?, ?, ?, ?)')
    .bind(name, account.id, account.id, now, now).run();
  const id = r.meta.last_row_id;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO group_members (group_id, account_id, joined_at) VALUES (?, ?, ?)').bind(id, account.id, now),
    ...people.map((p) => env.DB.prepare('INSERT OR IGNORE INTO group_members (group_id, account_id, joined_at) VALUES (?, ?, ?)').bind(id, p.id, now)),
    systemMsg(env, id, `${h.cardName(account)} made the group and added ${names(people, h.cardName)}`, now),
    ...people.map((p) => env.DB.prepare(
      "INSERT INTO notifications (account_id, kind, title, body, link, pinned, created_at) VALUES (?, 'chat', ?, '', ?, 0, ?)"
    ).bind(p.id, `${h.cardName(account)} added you to "${name}"`.slice(0, 120), '#chat/g' + id, now)),
  ]);
  return json({ ok: true, id });
}

async function addMembers(request, env, account, groupId, h) {
  const { HttpError, json } = h;
  const { group } = await requireMember(env, groupId, account.id, HttpError);
  const body = await h.readJson(request);
  const people = await friendsAmong(env, account.id, body.ids);
  const { results: already } = await env.DB.prepare('SELECT account_id FROM group_members WHERE group_id = ?').bind(group.id).all();
  const inGroup = new Set(already.map((r) => r.account_id));
  const fresh = people.filter((p) => !inGroup.has(p.id));
  if (!fresh.length) throw new HttpError(400, 'Pick friends who are not in the group yet.');
  if (inGroup.size + fresh.length > MAX_MEMBERS) throw new HttpError(400, `Groups can have up to ${MAX_MEMBERS} people.`);
  const now = h.nowSec();
  await env.DB.batch([
    ...fresh.map((p) => env.DB.prepare('INSERT OR IGNORE INTO group_members (group_id, account_id, joined_at) VALUES (?, ?, ?)').bind(group.id, p.id, now)),
    systemMsg(env, group.id, `${h.cardName(account)} added ${names(fresh, h.cardName)}`, now),
    ...fresh.map((p) => env.DB.prepare(
      "INSERT INTO notifications (account_id, kind, title, body, link, pinned, created_at) VALUES (?, 'chat', ?, '', ?, 0, ?)"
    ).bind(p.id, `${h.cardName(account)} added you to "${group.name}"`.slice(0, 120), '#chat/g' + group.id, now)),
  ]);
  return json({ ok: true, added: fresh.length });
}

async function readMessages(env, me, groupId, url, h) {
  const { group, member } = await requireMember(env, groupId, me, h.HttpError);
  const after = Number(url.searchParams.get('after')) || 0;
  const before = Number(url.searchParams.get('before')) || 0;
  const cutoff = h.chatCutoff(h.nowSec()); // messages disappear after a day
  const { results } = before
    ? await env.DB.prepare('SELECT * FROM group_messages WHERE group_id = ? AND id < ? AND created_at > ? ORDER BY id DESC LIMIT ?').bind(group.id, before, cutoff, PAGE).all()
    : await env.DB.prepare('SELECT * FROM group_messages WHERE group_id = ? AND id > ? AND created_at > ? ORDER BY id DESC LIMIT ?').bind(group.id, after, cutoff, PAGE).all();
  results.reverse();
  // Deleted messages seen earlier: let the page hide them.
  const { results: gone } = after
    ? await env.DB.prepare('SELECT id FROM group_messages WHERE group_id = ? AND id <= ? AND deleted_by IS NOT NULL AND id > ? ').bind(group.id, after, Math.max(0, after - 300)).all()
    : { results: [] };
  // Cards for everyone who wrote in this batch.
  const senders = [...new Set(results.map((r) => r.from_id).filter(Boolean))];
  const people = {};
  if (senders.length) {
    const { results: cards } = await env.DB.prepare(`SELECT ${h.CARD_COLS} FROM accounts a WHERE a.id IN (${senders.map(() => '?').join(',')})`).bind(...senders).all();
    const now = h.nowSec();
    for (const a of cards) people[a.id] = h.publicCard(a, now);
  }
  const newest = results.length ? results[results.length - 1].id : 0;
  if (newest > member.last_read_id) {
    await env.DB.batch([
      env.DB.prepare('UPDATE group_members SET last_read_id = ? WHERE group_id = ? AND account_id = ? AND last_read_id < ?').bind(newest, group.id, me, newest),
      env.DB.prepare("UPDATE notifications SET read_at = ? WHERE account_id = ? AND kind = 'chat' AND link = ? AND read_at IS NULL").bind(h.nowSec(), me, '#chat/g' + group.id),
    ]);
  }
  return h.json({
    messages: results.map((r) => msgOut(r, me)),
    people,
    deleted: gone.map((r) => r.id),
    name: group.name,
    ownerId: group.owner_id,
    more: !after && results.length === PAGE,
  });
}

async function sendMessage(request, env, account, groupId, h) {
  const { HttpError, json } = h;
  const { group } = await requireMember(env, groupId, account.id, HttpError);
  const body = await h.readJson(request);
  const text = cleanBody(body.body, MSG_MAX);
  if (!text && !body.image) throw new HttpError(400, 'Type a message.');
  const now = h.nowSec();
  const muted = mutedText(account.chat_muted_until, now);
  if (muted) throw new HttpError(403, muted);
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM group_messages WHERE from_id = ? AND created_at > ?').bind(account.id, now - 60).first();
  if (recent.n >= MSG_PER_MINUTE) throw new HttpError(429, 'Slow down a little, then try again.');
  const image = body.image ? await h.storeImage(env, account, body.image) : '';
  const r = await env.DB.prepare('INSERT INTO group_messages (group_id, from_id, body, image, created_at) VALUES (?, ?, ?, ?, ?)').bind(group.id, account.id, text, image, now).run();
  const id = r.meta.last_row_id;
  const link = '#chat/g' + group.id;
  // One alert per group until it's read, kept up to date with the newest message.
  await env.DB.batch([
    env.DB.prepare('UPDATE chat_groups SET last_msg_at = ? WHERE id = ?').bind(now, group.id),
    env.DB.prepare('UPDATE group_members SET last_read_id = ? WHERE group_id = ? AND account_id = ?').bind(id, group.id, account.id),
    env.DB.prepare(
      `DELETE FROM notifications WHERE kind = 'chat' AND link = ?1 AND read_at IS NULL
         AND account_id IN (SELECT account_id FROM group_members WHERE group_id = ?2 AND account_id != ?3)`
    ).bind(link, group.id, account.id),
    env.DB.prepare(
      `INSERT INTO notifications (account_id, kind, title, body, link, pinned, created_at)
       SELECT account_id, 'chat', ?1, ?2, ?3, 0, ?4 FROM group_members WHERE group_id = ?5 AND account_id != ?6`
    ).bind(`${h.cardName(account)} in ${group.name}`.slice(0, 120), text.slice(0, 140) || '📷 Picture', link, now, group.id, account.id),
  ]);
  return json({ ok: true, message: msgOut({ id, from_id: account.id, body: text, image, system: 0, created_at: now, deleted_by: null }, account.id) });
}

// ---------------------------------------------------------------- admin routes

export async function adminGroupRoute(request, env, path, m, h) {
  const { json, match, HttpError } = h;
  let q;
  if (m === 'GET' && path === '/api/admin/groups') {
    const { results: groups } = await env.DB.prepare(
      `SELECT g.id, g.name, g.owner_id, g.created_at, g.last_msg_at, o.name AS owner_name, o.display_name AS owner_display, o.email AS owner_email,
              (SELECT COUNT(*) FROM group_members x WHERE x.group_id = g.id) AS member_count,
              (SELECT COUNT(*) FROM group_messages x WHERE x.group_id = g.id AND x.system = 0) AS message_count,
              (SELECT COUNT(*) FROM group_reports x WHERE x.group_id = g.id AND x.dm = 0 AND x.resolved_at IS NULL) AS open_reports
         FROM chat_groups g LEFT JOIN accounts o ON o.id = g.owner_id
        ORDER BY open_reports > 0 DESC, g.last_msg_at DESC LIMIT 300`
    ).all();
    const { results: reports } = await env.DB.prepare(
      `SELECT r.id, r.message_id, r.group_id, r.reason, r.created_at, r.dm, g.name AS group_name,
              COALESCE(msg.body, dmm.body) AS body, COALESCE(msg.image, dmm.image) AS image,
              COALESCE(msg.from_id, dmm.from_id) AS from_id, COALESCE(msg.deleted_by, dmm.deleted_by) AS deleted_by,
              COALESCE(msg.created_at, dmm.created_at) AS msg_at, dmm.to_id,
              s.name AS from_name, s.display_name AS from_display, s.email AS from_email, s.chat_muted_until AS from_muted,
              p.name AS by_name, p.display_name AS by_display
         FROM group_reports r
         LEFT JOIN chat_groups g ON g.id = r.group_id AND r.dm = 0
         LEFT JOIN group_messages msg ON msg.id = r.message_id AND r.dm = 0
         LEFT JOIN messages dmm ON dmm.id = r.message_id AND r.dm = 1
         LEFT JOIN accounts s ON s.id = COALESCE(msg.from_id, dmm.from_id)
         LEFT JOIN accounts p ON p.id = r.reporter_id
        WHERE r.resolved_at IS NULL ORDER BY r.id DESC LIMIT 200`
    ).all();
    return json({ groups, reports, now: h.nowSec() });
  }
  if ((q = match(path, '/api/admin/groups/:id'))) {
    const g = await getGroup(env, q.id, HttpError);
    if (m === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT msg.*, a.name AS from_name, a.display_name AS from_display, a.email AS from_email,
                (SELECT COUNT(*) FROM group_reports r WHERE r.message_id = msg.id AND r.dm = 0 AND r.resolved_at IS NULL) AS reports
           FROM group_messages msg LEFT JOIN accounts a ON a.id = msg.from_id
          WHERE msg.group_id = ? ORDER BY msg.id DESC LIMIT 300`
      ).bind(g.id).all();
      const { results: mem } = await env.DB.prepare(
        `SELECT a.id, a.name, a.display_name, a.email, a.chat_muted_until, m.joined_at FROM group_members m JOIN accounts a ON a.id = m.account_id
          WHERE m.group_id = ? ORDER BY m.joined_at`
      ).bind(g.id).all();
      return json({ group: g, members: mem, messages: results.reverse(), now: h.nowSec() });
    }
    if (m === 'DELETE') {
      const { results } = await env.DB.prepare('SELECT account_id FROM group_members WHERE group_id = ?').bind(g.id).all();
      await deleteGroupRows(env, g.id);
      for (const r of results) await h.notify(env, r.account_id, { kind: 'admin', title: `An admin deleted the group "${g.name}"` });
      return json({ ok: true });
    }
  }
  if (m === 'DELETE' && (q = match(path, '/api/admin/groups/:id/members/:uid'))) {
    const g = await getGroup(env, q.id, HttpError);
    const uid = Number(q.uid);
    const a = await env.DB.prepare('SELECT id, name, display_name FROM accounts WHERE id = ?').bind(uid).first();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM group_members WHERE group_id = ? AND account_id = ?').bind(g.id, uid),
      env.DB.prepare("DELETE FROM notifications WHERE account_id = ? AND kind = 'chat' AND link = ?").bind(uid, '#chat/g' + g.id),
      systemMsg(env, g.id, `An admin removed ${h.cardName(a || { id: uid })}`, h.nowSec()),
    ]);
    if (a) await h.notify(env, uid, { kind: 'admin', title: `An admin removed you from "${g.name}"` });
    await fixOwner(env, g, h);
    return json({ ok: true });
  }
  if (m === 'DELETE' && (q = match(path, '/api/admin/group-messages/:mid'))) {
    const now = h.nowSec();
    await env.DB.batch([
      h.dropImageSql(env, 'group_messages', q.mid),
      env.DB.prepare("UPDATE group_messages SET deleted_by = 'admin', image = '' WHERE id = ?").bind(Number(q.mid)),
      env.DB.prepare('UPDATE group_reports SET resolved_at = ? WHERE message_id = ? AND dm = 0 AND resolved_at IS NULL').bind(now, Number(q.mid)),
    ]);
    return json({ ok: true });
  }
  if (m === 'POST' && (q = match(path, '/api/admin/group-reports/:id/resolve'))) {
    await env.DB.prepare('UPDATE group_reports SET resolved_at = ? WHERE id = ?').bind(h.nowSec(), Number(q.id)).run();
    return json({ ok: true });
  }
  if (m === 'POST' && (q = match(path, '/api/admin/accounts/:id/chat-mute'))) {
    const body = await h.readJson(request);
    const minutes = Math.max(0, Math.min(Number(body.minutes) || 0, 100 * 365 * 1440));
    const until = minutes ? h.nowSec() + minutes * 60 : null;
    const r = await env.DB.prepare('UPDATE accounts SET chat_muted_until = ? WHERE id = ?').bind(until, Number(q.id)).run();
    if (!r.meta.changes) throw new HttpError(404, 'Account not found.');
    return json({ ok: true, until });
  }
  return null;
}
