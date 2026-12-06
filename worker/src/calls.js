// WineDog calls: voice and video calls with a friend or a whole group chat.
//
// The video and sound go straight between the people in the call (WebRTC). The Worker only
// helps them find each other: who is calling who (D1 tables calls and call_people), and passing
// the connection details back and forth while they connect (one Durable Object per call, class CallRoom).
//
//   POST /api/calls                       { to: friendId } or { group: groupId }, { video }   start or join
//   GET  /api/calls/ring                  calls ringing for me now, and calls going on in my chats
//   GET  /api/calls/ice                   STUN/TURN servers for the browser
//   POST /api/calls/:id/decline
//   GET  /api/calls/ws?id=N&t=<sign-in key>   WebSocket into the call (before the normal router)
//
// TURN (optional): calls on strict networks (some school wifi) need a relay. Make a free TURN key in
// Cloudflare (Realtime → TURN) and add it with
//   npx wrangler secret put TURN_KEY_ID
//   npx wrangler secret put TURN_KEY_API_TOKEN
// Without them, calls use STUN only, which works on most home and phone networks.

const RING_SECONDS = 40;
const ALIVE_SECONDS = 150;   // a call nobody has touched for this long is over
const MAX_PEOPLE = 8;
const CALLS_PER_HOUR = 30;

export const CALL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS calls (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     group_id   INTEGER NOT NULL DEFAULT 0,   -- group call, or 0 for a call between two friends
     a_id       INTEGER NOT NULL DEFAULT 0,   -- friend calls: who called
     b_id       INTEGER NOT NULL DEFAULT 0,   -- friend calls: who was called
     started_by INTEGER NOT NULL,
     video      INTEGER NOT NULL DEFAULT 1,
     started_at INTEGER NOT NULL,
     alive_at   INTEGER NOT NULL,
     ended_at   INTEGER
   )`,
  'CREATE INDEX IF NOT EXISTS calls_open ON calls(ended_at, alive_at)',
  `CREATE TABLE IF NOT EXISTS call_people (
     call_id    INTEGER NOT NULL,
     account_id INTEGER NOT NULL,
     state      TEXT NOT NULL,                -- joined or declined
     at         INTEGER NOT NULL,
     PRIMARY KEY (call_id, account_id)
   )`,
];

function liveSql(now) {
  return { sql: 'c.ended_at IS NULL AND c.alive_at > ' + (now - ALIVE_SECONDS) };
}

async function canUse(env, c, me) {
  if (c.group_id) return !!(await env.DB.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND account_id = ?').bind(c.group_id, me).first());
  return c.a_id === me || c.b_id === me;
}

export async function callsRoute(request, env, path, m, h) {
  const { account } = await h.requireUser(request, env);
  const me = account.id;
  const now = h.nowSec();
  let q;

  if (m === 'GET' && path === '/api/calls/ring') {
    const live = liveSql(now).sql;
    const { results } = await env.DB.prepare(
      `SELECT c.id, c.group_id, c.a_id, c.b_id, c.started_by, c.video, c.started_at, g.name AS group_name,
              (SELECT COUNT(*) FROM call_people p WHERE p.call_id = c.id AND p.state = 'joined') AS joined,
              (SELECT state FROM call_people p WHERE p.call_id = c.id AND p.account_id = ?1) AS my_state
         FROM calls c LEFT JOIN chat_groups g ON g.id = c.group_id
        WHERE ${live} AND (
              (c.group_id = 0 AND (c.a_id = ?1 OR c.b_id = ?1))
           OR (c.group_id > 0 AND c.group_id IN (SELECT group_id FROM group_members WHERE account_id = ?1)))
        ORDER BY c.id DESC LIMIT 20`
    ).bind(me).all();
    const rings = [];
    const live2 = [];
    const callerIds = new Set();
    for (const c of results) {
      live2.push({ id: c.id, groupId: c.group_id, withId: c.group_id ? 0 : (c.a_id === me ? c.b_id : c.a_id), video: !!c.video });
      if (c.started_by !== me && !c.my_state && now - c.started_at < RING_SECONDS && account.status !== 'busy') {
        rings.push(c);
        callerIds.add(c.started_by);
      }
    }
    const cards = {};
    if (callerIds.size) {
      const ids = [...callerIds];
      const { results: rows } = await env.DB.prepare(`SELECT ${h.CARD_COLS} FROM accounts a WHERE a.id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
      for (const a of rows) cards[a.id] = h.publicCard(a, now);
    }
    return h.json({
      rings: rings.map((c) => ({
        id: c.id, video: !!c.video, from: cards[c.started_by] || { id: c.started_by, name: 'Someone' },
        group: c.group_id ? { id: c.group_id, name: c.group_name || 'Group chat' } : null,
      })),
      live: live2,
    });
  }

  if (m === 'GET' && path === '/api/calls/ice') return h.json({ iceServers: await iceServers(env) });

  if (m === 'POST' && path === '/api/calls') {
    const body = await h.readJson(request);
    const video = body.video !== false;
    const muted = h.mutedText(account.chat_muted_until, now);
    if (muted) throw new h.HttpError(403, muted.replace('send messages', 'call'));
    const live = liveSql(now).sql;
    let existing;
    let row;
    if (body.group) {
      const g = await env.DB.prepare('SELECT g.id, g.name FROM chat_groups g JOIN group_members m ON m.group_id = g.id WHERE g.id = ? AND m.account_id = ?')
        .bind(Number(body.group), me).first();
      if (!g) throw new h.HttpError(403, "You're not in that group chat.");
      existing = await env.DB.prepare(`SELECT c.id FROM calls c WHERE ${live} AND c.group_id = ? ORDER BY c.id DESC LIMIT 1`).bind(g.id).first();
      if (existing) return h.json({ id: existing.id, joined: true });
      await limit(env, me, now, h);
      row = await env.DB.prepare('INSERT INTO calls (group_id, started_by, video, started_at, alive_at) VALUES (?, ?, ?, ?, ?)')
        .bind(g.id, me, video ? 1 : 0, now, now).run();
      await env.DB.batch([
        env.DB.prepare('INSERT INTO group_messages (group_id, from_id, body, system, created_at) VALUES (?, 0, ?, 1, ?)')
          .bind(g.id, `📞 ${h.cardName(account)} started a ${video ? 'video' : 'voice'} call`, now),
        env.DB.prepare('UPDATE chat_groups SET last_msg_at = ? WHERE id = ?').bind(now, g.id),
      ]);
    } else {
      const other = Number(body.to);
      const f = await env.DB.prepare(
        "SELECT a.id, a.status, a.disabled FROM friends f JOIN accounts a ON a.id = ?2 WHERE f.status = 'accepted' AND ((f.a_id = ?1 AND f.b_id = ?2) OR (f.a_id = ?2 AND f.b_id = ?1))"
      ).bind(me, other).first();
      if (!f || f.disabled) throw new h.HttpError(403, 'You can only call friends.');
      existing = await env.DB.prepare(`SELECT c.id FROM calls c WHERE ${live} AND c.group_id = 0 AND ((c.a_id = ?1 AND c.b_id = ?2) OR (c.a_id = ?2 AND c.b_id = ?1)) ORDER BY c.id DESC LIMIT 1`)
        .bind(me, other).first();
      if (existing) return h.json({ id: existing.id, joined: true });
      if (f.status === 'busy') throw new h.HttpError(409, 'They have Do not disturb on right now. Send a message instead.');
      await limit(env, me, now, h);
      row = await env.DB.prepare('INSERT INTO calls (a_id, b_id, started_by, video, started_at, alive_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(me, other, me, video ? 1 : 0, now, now).run();
    }
    return h.json({ id: row.meta.last_row_id });
  }

  if (m === 'POST' && (q = h.match(path, '/api/calls/:id/decline'))) {
    const c = await env.DB.prepare('SELECT * FROM calls WHERE id = ?').bind(Number(q.id)).first();
    if (!c || !(await canUse(env, c, me))) return h.json({ ok: true });
    await env.DB.prepare("INSERT OR IGNORE INTO call_people (call_id, account_id, state, at) VALUES (?, ?, 'declined', ?)").bind(c.id, me, now).run();
    if (!c.group_id) {
      const stub = env.CALLS.get(env.CALLS.idFromName('call-' + c.id));
      await stub.fetch('https://call/declined', { method: 'POST', body: JSON.stringify({ by: me }) }).catch(() => {});
    }
    return h.json({ ok: true });
  }
  throw new h.HttpError(404, 'Not found');
}

async function limit(env, me, now, h) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM calls WHERE started_by = ? AND started_at > ?').bind(me, now - 3600).first();
  if (r.n >= CALLS_PER_HOUR) throw new h.HttpError(429, "You've started a lot of calls. Try again in a while.");
}

let iceCache = null;
async function iceServers(env) {
  const stun = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return stun;
  if (iceCache && iceCache.until > Date.now()) return iceCache.servers;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.TURN_KEY_API_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 86400 }),
    });
    if (!r.ok) throw new Error('TURN ' + r.status);
    const { iceServers: servers } = await r.json();
    // Browsers time out on port 53, so leave those addresses out.
    const clean = servers.map((s) => ({ ...s, urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)) }));
    iceCache = { servers: clean, until: Date.now() + 6 * 3600 * 1000 };
    return clean;
  } catch (e) {
    console.error(e);
    return stun;
  }
}

// Called before the normal router, because a WebSocket answer can't have headers added to it.
export async function callsSocket(request, env, h) {
  const url = new URL(request.url);
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
  if (origin && !allowed.includes(origin)) return new Response('Forbidden', { status: 403 });
  let account;
  try {
    const fake = new Request(request.url, { headers: { Authorization: 'Bearer ' + (url.searchParams.get('t') || '') } });
    ({ account } = await h.requireUser(fake, env));
  } catch {
    return new Response('Not logged in', { status: 401 });
  }
  await h.ensureSchema(env);
  const now = h.nowSec();
  const c = await env.DB.prepare('SELECT * FROM calls WHERE id = ?').bind(Number(url.searchParams.get('id'))).first();
  if (!c || c.ended_at || c.alive_at <= now - ALIVE_SECONDS) return new Response('That call has ended', { status: 410 });
  if (!(await canUse(env, c, account.id))) return new Response('Not in this call', { status: 403 });
  await env.DB.batch([
    env.DB.prepare("INSERT INTO call_people (call_id, account_id, state, at) VALUES (?, ?, 'joined', ?) ON CONFLICT(call_id, account_id) DO UPDATE SET state = 'joined', at = excluded.at")
      .bind(c.id, account.id, now),
    env.DB.prepare('UPDATE calls SET alive_at = ? WHERE id = ?').bind(now, c.id),
  ]);
  const p = h.profileOf(account);
  const user = { id: account.id, name: p.name, avatar: p.avatar.length <= 60_000 ? p.avatar : '', role: p.role, look: p.look };
  const stub = env.CALLS.get(env.CALLS.idFromName('call-' + c.id));
  const headers = new Headers(request.headers);
  headers.set('X-WD-User', encodeURIComponent(JSON.stringify(user)));
  headers.set('X-WD-Call', JSON.stringify({ id: c.id, groupId: c.group_id, a: c.a_id, b: c.b_id, by: c.started_by }));
  return stub.fetch(new Request('https://call/ws', { headers }));
}

// ------------------------------------------------------------------------- the call

// Passes connection details between the people in one call. Uses hibernating WebSockets, so it
// costs nothing while everyone is just talking.
export class CallRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  sockets() { return this.state.getWebSockets(); }
  userOf(ws) { try { return ws.deserializeAttachment() || {}; } catch { return {}; } }

  broadcast(msg, except) {
    const text = JSON.stringify(msg);
    for (const ws of this.sockets()) if (ws !== except) { try { ws.send(text); } catch {} }
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/declined') {
      const { by } = await req.json();
      this.broadcast({ t: 'declined', by });
      return new Response('ok');
    }
    if (url.pathname !== '/ws') return new Response('Not found', { status: 404 });
    const user = JSON.parse(decodeURIComponent(req.headers.get('X-WD-User') || '%7B%7D'));
    const call = JSON.parse(req.headers.get('X-WD-Call') || '{}');
    await this.state.storage.put('call', call);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    // Same person in another tab: that tab leaves the call.
    for (const ws of this.sockets()) {
      if (this.userOf(ws).id === user.id) {
        try { ws.send(JSON.stringify({ t: 'replaced' })); ws.close(4001, 'Joined somewhere else'); } catch {}
      }
    }
    const others = this.sockets().filter((ws) => this.userOf(ws).id !== user.id);
    if (others.length >= MAX_PEOPLE) {
      server.accept();
      server.send(JSON.stringify({ t: 'error', msg: `This call is full (${MAX_PEOPLE} people).` }));
      server.close(4003, 'Full');
      return new Response(null, { status: 101, webSocket: client });
    }
    const me = { ...user, mic: true, cam: false, screen: false };
    this.state.acceptWebSocket(server);
    server.serializeAttachment(me);
    server.send(JSON.stringify({ t: 'welcome', you: user.id, peers: others.map((ws) => this.userOf(ws)), call }));
    this.broadcast({ t: 'join', user: me }, server);
    const joined = new Set((await this.state.storage.get('joined')) || []);
    joined.add(user.id);
    await this.state.storage.put('joined', [...joined]);
    if (!(await this.state.storage.getAlarm())) await this.state.storage.setAlarm(Date.now() + 60_000);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, data) {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    const me = this.userOf(ws);
    if (msg.t === 'signal' && msg.to) {
      if (String(data).length > 200_000) return;
      for (const other of this.sockets()) {
        if (this.userOf(other).id === msg.to) { try { other.send(JSON.stringify({ t: 'signal', from: me.id, data: msg.data })); } catch {} }
      }
    } else if (msg.t === 'state') {
      const next = { ...me, mic: !!msg.mic, cam: !!msg.cam, screen: !!msg.screen };
      ws.serializeAttachment(next);
      this.broadcast({ t: 'state', from: me.id, mic: next.mic, cam: next.cam, screen: next.screen }, ws);
    } else if (msg.t === 'ping') {
      try { ws.send('{"t":"pong"}'); } catch {}
    }
  }

  async webSocketClose(ws) { await this.left(ws); }
  async webSocketError(ws) { await this.left(ws); }

  async left(ws) {
    const me = this.userOf(ws);
    try { ws.close(1000, 'bye'); } catch {}
    const still = this.sockets().filter((x) => x !== ws && x.readyState === 1);
    if (!still.some((x) => this.userOf(x).id === me.id)) this.broadcast({ t: 'leave', id: me.id }, ws);
    if (!still.length) await this.end();
  }

  // Keeps the call marked as going on while people are in it.
  async alarm() {
    const call = await this.state.storage.get('call');
    if (!this.sockets().length) { await this.end(); return; }
    if (call?.id) await this.env.DB.prepare('UPDATE calls SET alive_at = ? WHERE id = ? AND ended_at IS NULL').bind(Math.floor(Date.now() / 1000), call.id).run().catch(() => {});
    await this.state.storage.setAlarm(Date.now() + 60_000);
  }

  async end() {
    const call = await this.state.storage.get('call');
    if (!call?.id) return;
    const now = Math.floor(Date.now() / 1000);
    const joined = new Set((await this.state.storage.get('joined')) || []);
    try {
      const r = await this.env.DB.prepare('UPDATE calls SET ended_at = ? WHERE id = ? AND ended_at IS NULL').bind(now, call.id).run();
      // A friend call nobody picked up: tell the person who was called.
      if (r.meta.changes && !call.groupId && call.b && !joined.has(call.b)) {
        const caller = await this.env.DB.prepare('SELECT id, name, display_name FROM accounts WHERE id = ?').bind(call.by).first();
        const declined = await this.env.DB.prepare("SELECT 1 FROM call_people WHERE call_id = ? AND account_id = ? AND state = 'declined'").bind(call.id, call.b).first();
        if (caller && !declined) {
          const name = (caller.display_name || '').trim() || (caller.name || '').trim() || `Player ${caller.id}`;
          await this.env.DB.prepare(
            "INSERT INTO notifications (account_id, kind, title, body, link, pinned, created_at) VALUES (?, 'call', ?, '', ?, 0, ?)"
          ).bind(call.b, `Missed call from ${name}`.slice(0, 120), '#chat/' + call.by, now).run();
        }
      }
    } catch (e) { console.error(e); }
    await this.state.storage.deleteAlarm().catch(() => {});
    await this.state.storage.deleteAll();
  }
}
