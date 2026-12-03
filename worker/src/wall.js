// WineDog Corkboard: one shared pixel board for everyone on the site (Draw tab).
// Each person can pin one pixel a minute. Admins have no wait, so they can clean things up.
//
//   GET /api/wall/ws?t=<sign-in key>   WebSocket into the board
//
// The whole board is one Durable Object (class Wall, named "main"). It keeps the board in its own
// storage in 25 chunks of 40x40, so a pixel only rewrites its own chunk. Sockets use hibernation,
// so an idle board costs nothing while people leave the tab open.
//
// Messages from the browser:   { t: 'place', x, y, c }   { t: 'who', x, y }   { t: 'ping' }
// Messages to the browser:     hello, px (someone pinned), who (who pinned a pixel), wait, online, error

export const WALL_W = 200;
export const WALL_H = 200;
const CHUNK = 40;
const CHUNKS_X = WALL_W / CHUNK;
const COOLDOWN_MS = 60_000;
// 24 pin colors. Index 0 is the bare cork.
export const WALL_COLORS = [
  '#e9d3ae', '#ffffff', '#c9c3cf', '#7d7388', '#3a3240', '#0f0b12',
  '#5c1a33', '#a3204a', '#d8456f', '#ff9db5', '#f2541b', '#ff9f43',
  '#f7d046', '#fff3a8', '#2e8b57', '#7bd36a', '#0f6e6e', '#3dc1c9',
  '#1f3f99', '#4aa3ff', '#bfe3ff', '#6b3fa0', '#b28dff', '#7a4a2a',
];

export async function wallSocket(request, env, h) {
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
  const p = h.profileOf(account);
  const user = { id: account.id, name: p.name, admin: !!account.admin };
  const stub = env.WALL.get(env.WALL.idFromName('main'));
  const headers = new Headers(request.headers);
  headers.set('X-WD-User', encodeURIComponent(JSON.stringify(user)));
  return stub.fetch(new Request('https://wall/ws', { headers }));
}

export class Wall {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.px = new Uint8Array(WALL_W * WALL_H);
    this.who = new Uint32Array(WALL_W * WALL_H);
    this.at = new Uint32Array(WALL_W * WALL_H);   // unix seconds
    this.names = {};
    this.cd = {};
    // Keep-alive pings are answered without waking the board up.
    try { state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}')); } catch {}
    state.blockConcurrencyWhile(() => this.load());
  }

  async load() {
    const all = await this.state.storage.get(['names', 'cd', ...Array.from({ length: CHUNKS_X * CHUNKS_X }, (_, i) => 'c' + i)]);
    this.names = all.get('names') || {};
    this.cd = all.get('cd') || {};
    for (let i = 0; i < CHUNKS_X * CHUNKS_X; i++) {
      const c = all.get('c' + i);
      if (!c) continue;
      const px = new Uint8Array(c.px), who = new Uint32Array(c.who), at = new Uint32Array(c.at);
      const cx = (i % CHUNKS_X) * CHUNK, cy = Math.floor(i / CHUNKS_X) * CHUNK;
      for (let y = 0; y < CHUNK; y++) {
        const row = (cy + y) * WALL_W + cx;
        this.px.set(px.subarray(y * CHUNK, y * CHUNK + CHUNK), row);
        this.who.set(who.subarray(y * CHUNK, y * CHUNK + CHUNK), row);
        this.at.set(at.subarray(y * CHUNK, y * CHUNK + CHUNK), row);
      }
    }
  }

  chunkOf(x, y) {
    const i = Math.floor(y / CHUNK) * CHUNKS_X + Math.floor(x / CHUNK);
    const cx = (i % CHUNKS_X) * CHUNK, cy = Math.floor(i / CHUNKS_X) * CHUNK;
    const px = new Uint8Array(CHUNK * CHUNK), who = new Uint32Array(CHUNK * CHUNK), at = new Uint32Array(CHUNK * CHUNK);
    for (let r = 0; r < CHUNK; r++) {
      const from = (cy + r) * WALL_W + cx;
      px.set(this.px.subarray(from, from + CHUNK), r * CHUNK);
      who.set(this.who.subarray(from, from + CHUNK), r * CHUNK);
      at.set(this.at.subarray(from, from + CHUNK), r * CHUNK);
    }
    return ['c' + i, { px: px.buffer, who: who.buffer, at: at.buffer }];
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname !== '/ws') return new Response('Not found', { status: 404 });
    const user = JSON.parse(decodeURIComponent(req.headers.get('X-WD-User') || '%7B%7D'));
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ id: user.id, name: String(user.name || 'Someone').slice(0, 40), admin: !!user.admin, last: 0 });
    send(server, {
      t: 'hello', now: Date.now(), w: WALL_W, h: WALL_H, colors: WALL_COLORS,
      px: b64(this.px), next: this.nextFor(user), cooldown: user.admin ? 0 : COOLDOWN_MS,
      online: this.state.getWebSockets().length,
    });
    this.bcOnline();
    return new Response(null, { status: 101, webSocket: client });
  }

  nextFor(user) { return user.admin ? 0 : (this.cd[user.id] || 0) + COOLDOWN_MS; }

  async webSocketMessage(ws, data) {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    const u = ws.deserializeAttachment() || {};
    if (msg.t === 'ping') return send(ws, { t: 'pong', now: Date.now() });
    const x = Math.floor(Number(msg.x)), y = Math.floor(Number(msg.y));
    if (!(x >= 0 && x < WALL_W && y >= 0 && y < WALL_H)) return;
    const i = y * WALL_W + x;
    if (msg.t === 'who') {
      // a little limit so nobody can scrape the whole board's history quickly
      const now = Date.now();
      if (now - (u.whoT || 0) < 120) return;
      u.whoT = now;
      ws.serializeAttachment(u);
      const id = this.who[i];
      return send(ws, { t: 'who', x, y, name: id ? this.names[id] || 'Someone' : '', at: this.at[i] * 1000 });
    }
    if (msg.t !== 'place') return;
    const c = Math.floor(Number(msg.c));
    if (!(c >= 0 && c < WALL_COLORS.length)) return;
    const now = Date.now();
    const next = this.nextFor(u);
    if (now < next - 400) return send(ws, { t: 'wait', next, now });
    if (!u.admin) this.cd[u.id] = now;
    this.names[u.id] = u.name;
    this.px[i] = c;
    this.who[i] = u.id;
    this.at[i] = Math.floor(now / 1000);
    const [key, chunk] = this.chunkOf(x, y);
    // Forget waits that finished long ago, so this list stays small.
    if (Math.random() < 0.02) for (const [k, t] of Object.entries(this.cd)) if (now - t > COOLDOWN_MS * 10) delete this.cd[k];
    await this.state.storage.put({ [key]: chunk, names: this.names, cd: this.cd });
    const out = JSON.stringify({ t: 'px', x, y, c, name: u.name, at: now });
    for (const s of this.state.getWebSockets()) { try { s.send(out); } catch {} }
    send(ws, { t: 'wait', next: this.nextFor(u), now });
  }

  webSocketClose(ws) { try { ws.close(); } catch {} this.bcOnline(ws); }
  webSocketError(ws) { this.bcOnline(ws); }

  bcOnline(gone) {
    const list = this.state.getWebSockets().filter((s) => s !== gone);
    const out = JSON.stringify({ t: 'online', n: list.length });
    for (const s of list) { try { s.send(out); } catch {} }
  }
}

function send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch {} }
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
