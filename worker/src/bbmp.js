// Baldi's Basics Plus multiplayer (Games tab): a relay for networks that block direct connections.
//
// Players normally connect straight to each other (WebRTC). Some networks, like school wifi, block
// that, so the game falls back to sending its messages through here instead, over a normal secure
// WebSocket. One Durable Object (class BBRelay) per room code passes messages between the host and
// the other players. It keeps nothing: when everyone leaves, the room is gone.
//
//   GET /api/bbmp/ws?code=ABC123&role=host                  the host opens the room
//   GET /api/bbmp/ws?code=ABC123&role=join&m=<json>         a player joins (m = name, skin and so on)
//   GET  /api/bbmp/lobbies                                  public lobbies, one per line: code \t players \t max \t host
//   POST /api/bbmp/lobbies   { c, h, n, m } or { c, gone }  the host lists or unlists its lobby
//
// Messages, all binary:
//   player -> relay: payload               relay -> host:   [1][id length][id][payload]
//   host -> relay:   [id length][id][payload]   relay -> player: payload
//   relay -> host when someone joins:  [2][id length][id][metadata json]
//   relay -> host when someone leaves: [3][id length][id]
// The relay answers "ok" (text) once a connection is let in.
// Close codes: 4001 code in use, 4004 no such room, 4005 room full, 4006 host left, 4007 removed by the host.

const MAX_LINKS = 8;              // players besides the host (the game allows 4 in all)
const MAX_MESSAGE = 64 * 1024;
const LOBBY_SECONDS = 60;         // a listed lobby that has not checked in for this long disappears

function cleanCode(s) {
  const code = String(s || '').toUpperCase();
  return /^[A-Z0-9]{1,10}$/.test(code) ? code : '';
}

function originAllowed(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
  return !origin || allowed.includes(origin);
}

// Called before the normal router, because a WebSocket answer can't have headers added to it.
export async function bbmpSocket(request, env) {
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
  if (!originAllowed(request, env)) return new Response('Forbidden', { status: 403 });
  const url = new URL(request.url);
  const code = cleanCode(url.searchParams.get('code'));
  if (!code) return new Response('Bad room code', { status: 400 });
  const role = url.searchParams.get('role') === 'host' ? 'host' : 'join';
  const meta = String(url.searchParams.get('m') || '{}').slice(0, 1000);
  const stub = env.BBRELAY.get(env.BBRELAY.idFromName(code));
  const headers = new Headers(request.headers);
  headers.set('X-BB-Role', role);
  headers.set('X-BB-Meta', encodeURIComponent(meta));
  return stub.fetch(new Request('https://relay/ws', { headers }));
}

export async function bbmpLobbies(request, env, cors) {
  const stub = env.BBRELAY.get(env.BBRELAY.idFromName('__lobbies__'));
  let res;
  if (request.method === 'GET') {
    res = await stub.fetch('https://relay/lobbies');
  } else if (request.method === 'POST' && originAllowed(request, env)) {
    const body = (await request.text()).slice(0, 2000);
    res = await stub.fetch('https://relay/lobbies', { method: 'POST', body });
  } else {
    res = new Response('Not allowed', { status: 405 });
  }
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}

const enc = new TextEncoder();

function frame(type, id, data) {
  const idb = enc.encode(id);
  const d = data instanceof Uint8Array ? data : enc.encode(data || '');
  const out = new Uint8Array(2 + idb.length + d.length);
  out[0] = type; out[1] = idb.length; out.set(idb, 2); out.set(d, 2 + idb.length);
  return out;
}

export class BBRelay {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.lobbies = new Map();
  }

  host() { return this.state.getWebSockets('host')[0] || null; }
  player(id) { return this.state.getWebSockets('p:' + id)[0] || null; }
  players() { return this.state.getWebSockets('player'); }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/lobbies') return this.lobbyList(request);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const role = request.headers.get('X-BB-Role');
    const host = this.host();
    let refuse = 0;
    if (role === 'host' && host) refuse = 4001;
    else if (role !== 'host' && !host) refuse = 4004;
    else if (role !== 'host' && this.players().length >= MAX_LINKS) refuse = 4005;
    if (refuse) {
      server.accept();
      server.close(refuse, 'refused');
      return new Response(null, { status: 101, webSocket: client });
    }
    if (role === 'host') {
      this.state.acceptWebSocket(server, ['host']);
      server.serializeAttachment({ role: 'host' });
      server.send('ok');
    } else {
      const id = 'r' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      this.state.acceptWebSocket(server, ['player', 'p:' + id]);
      server.serializeAttachment({ role: 'player', id });
      server.send('ok');
      let meta = '{}';
      try { meta = decodeURIComponent(request.headers.get('X-BB-Meta') || '{}'); } catch {}
      try { host.send(frame(2, id, meta)); } catch {}
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, data) {
    const me = ws.deserializeAttachment() || {};
    if (typeof data === 'string') {
      // "k" keeps the connection open; the host can send "kick:<id>" to remove a player.
      if (me.role === 'host' && data.startsWith('kick:')) {
        const p = this.player(data.slice(5));
        if (p) try { p.close(4007, 'removed'); } catch {}
      }
      return;
    }
    const b = new Uint8Array(data);
    if (b.length === 0 || b.length > MAX_MESSAGE) return;
    if (me.role === 'host') {
      const n = b[0];
      if (b.length < 1 + n) return;
      const id = new TextDecoder().decode(b.subarray(1, 1 + n));
      const p = this.player(id);
      if (p) try { p.send(b.subarray(1 + n)); } catch {}
    } else {
      const h = this.host();
      if (h) try { h.send(frame(1, me.id, b)); } catch {}
    }
  }

  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }

  gone(ws) {
    const me = ws.deserializeAttachment() || {};
    if (me.role === 'host') {
      for (const p of this.players()) try { p.close(4006, 'host left'); } catch {}
    } else if (me.id) {
      const h = this.host();
      if (h && h !== ws) try { h.send(frame(3, me.id, '')); } catch {}
    }
    try { ws.close(1000, 'bye'); } catch {}
  }

  // The public lobby list lives in the one object named "__lobbies__", in memory only.
  async lobbyList(request) {
    const now = Date.now();
    for (const [c, l] of this.lobbies) if (now - l.t > LOBBY_SECONDS * 1000) this.lobbies.delete(c);
    if (request.method === 'POST') {
      let o;
      try { o = JSON.parse(await request.text()); } catch { return new Response('Bad', { status: 400 }); }
      const c = cleanCode(o && o.c);
      if (!c) return new Response('Bad', { status: 400 });
      if (o.gone) this.lobbies.delete(c);
      else if (this.lobbies.size < 200 || this.lobbies.has(c)) {
        const name = String(o.h || 'Host').replace(/[\t\r\n]/g, ' ').slice(0, 14);
        this.lobbies.set(c, { t: now, n: Math.max(0, Math.min(8, o.n | 0)), m: Math.max(1, Math.min(8, o.m | 0)), h: name });
      }
      return new Response('ok');
    }
    const lines = [...this.lobbies].slice(0, 50).map(([c, l]) => [c, l.n, l.m, l.h].join('\t'));
    return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}
