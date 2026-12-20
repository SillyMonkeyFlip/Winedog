// Watch parties (Videos tab): friends watch the same YouTube video in sync, with chat and reactions.
//
//   POST /api/watch                                     makes a party, answers { code }
//   GET  /api/watch/ws?code=ABCDE&t=<sign-in key>       WebSocket into the party
//
// Each party is one Durable Object (class WatchParty) named by its 5-letter code. Parties live in
// memory only: once everyone has left, the party is gone a minute or two later.
//
// The party keeps one playback state: { v: { id, title }, playing, pos, at, rate }.
// `pos` is the video time (seconds) at server time `at` (ms). While playing, everyone works out
// the current time as pos + (now - at) / 1000 * rate, so they stay together without constant messages.
// Anyone can play, pause, seek or change the video, unless the host turns on "Only host controls".
//
// `media` says what the party is for. Only 'video' is used so far; the field is there so a music
// listening party can reuse this same class later.

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_PEOPLE = 24;
const MAX_QUEUE = 50;
const REACTIONS = ['😂', '😮', '😍', '🔥', '👏', '💀', '😭', '👀'];
const COLORS = ['#e5484d', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#6366f1', '#84cc16', '#06b6d4', '#d8456f'];

export async function watchRoute(request, env, path, m, h) {
  if (m === 'POST' && path === '/api/watch') {
    await h.requireUser(request, env);
    const body = await h.readJson(request).catch(() => ({}));
    const media = body.media === 'music' ? 'music' : 'video';
    for (let i = 0; i < 6; i++) {
      let code = '';
      for (const b of crypto.getRandomValues(new Uint8Array(5))) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
      const stub = env.WATCH.get(env.WATCH.idFromName(code));
      const res = await stub.fetch('https://party/init', { method: 'POST', body: JSON.stringify({ code, media }) });
      if ((await res.json()).ok) return h.json({ code });
    }
    throw new h.HttpError(503, 'Could not start a party. Try again.');
  }
  throw new h.HttpError(404, 'Not found');
}

// Called before the normal router, because a WebSocket answer can't have headers added to it.
export async function watchSocket(request, env, h) {
  const url = new URL(request.url);
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
  if (origin && !allowed.includes(origin)) return new Response('Forbidden', { status: 403 });
  const code = String(url.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 5) return new Response('Bad party code', { status: 400 });
  let account;
  try {
    const fake = new Request(request.url, { headers: { Authorization: 'Bearer ' + (url.searchParams.get('t') || '') } });
    ({ account } = await h.requireUser(fake, env));
  } catch {
    return new Response('Not logged in', { status: 401 });
  }
  const p = h.profileOf(account);
  const user = { id: account.id, name: p.name, avatar: p.avatar.length <= 60_000 ? p.avatar : '' };
  const stub = env.WATCH.get(env.WATCH.idFromName(code));
  const headers = new Headers(request.headers);
  headers.set('X-WD-User', encodeURIComponent(JSON.stringify(user)));
  return stub.fetch(new Request('https://party/ws', { headers }));
}

export class WatchParty {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.code = null;
  }

  reset(code, media) {
    this.code = code;
    this.media = media;
    this.host = 0;
    this.hostOnly = false;
    this.people = new Map();  // account id -> { id, name, avatar, color, socks: Set }
    this.colorN = 0;
    this.chat = [];
    this.queue = [];          // [{ id, title, by }]
    this.s = { v: null, playing: false, pos: 0, at: Date.now(), rate: 1 };
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/init') {
      const { code, media } = await req.json();
      if (this.code && this.online() > 0) return Response.json({ taken: true });
      this.reset(code, media);
      return Response.json({ ok: true });
    }
    if (url.pathname === '/ws') {
      const user = JSON.parse(decodeURIComponent(req.headers.get('X-WD-User') || '%7B%7D'));
      const [client, server] = Object.values(new WebSocketPair());
      server.accept();
      if (!this.code) {
        send(server, { t: 'error', fatal: true, msg: 'There is no party with that code. Check it, or start a new party.' });
        server.close(4004, 'No party');
      } else this.join(server, user);
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('Not found', { status: 404 });
  }

  online() {
    let n = 0;
    if (this.people) for (const p of this.people.values()) if (p.socks.size) n++;
    return n;
  }

  join(ws, user) {
    let p = this.people.get(user.id);
    if (!p) {
      if (this.online() >= MAX_PEOPLE) {
        send(ws, { t: 'error', fatal: true, msg: `This party is full (${MAX_PEOPLE} people).` });
        ws.close(4003, 'Full');
        return;
      }
      p = { id: user.id, color: COLORS[this.colorN++ % COLORS.length], socks: new Set() };
      this.people.set(user.id, p);
    }
    p.name = user.name;
    p.avatar = user.avatar;
    const first = !p.socks.size;
    p.socks.add(ws);
    ws.lastChat = 0;
    ws.lastReact = 0;
    ws.lastCtl = 0;
    if (!this.host || !this.people.get(this.host)?.socks.size) this.host = p.id;

    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      try { this.onMessage(ws, p, msg); } catch (e) { console.error(e); }
    });
    const gone = () => this.leave(ws, p);
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);

    send(ws, { t: 'hello', you: p.id, code: this.code, media: this.media, now: Date.now(), chat: this.chat, reactions: REACTIONS });
    send(ws, this.stateMsg());
    send(ws, { t: 'queue', queue: this.queue });
    if (first) this.sys(`${p.name} joined`);
    this.sendPeople();
  }

  leave(ws, p) {
    if (!p.socks.delete(ws) || p.socks.size) return;
    this.people.delete(p.id);
    this.sys(`${p.name} left`);
    if (this.host === p.id) {
      const next = [...this.people.values()].find((x) => x.socks.size);
      this.host = next ? next.id : 0;
      if (next && this.hostOnly) this.sys(`${next.name} is the host now`);
    }
    // Nobody left watching: stop the clock so it doesn't race ahead.
    if (!this.online() && this.s.playing) this.s = { ...this.s, pos: this.posNow(), at: Date.now(), playing: false };
    this.sendPeople();
  }

  posNow() {
    const s = this.s;
    return s.playing ? s.pos + ((Date.now() - s.at) / 1000) * s.rate : s.pos;
  }

  stateMsg() { return { t: 'state', now: Date.now(), s: this.s }; }

  sendPeople() {
    this.bc({
      t: 'people', host: this.host, hostOnly: this.hostOnly,
      people: [...this.people.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, color: p.color })),
    });
  }

  bc(obj, except) {
    const s = JSON.stringify(obj);
    for (const p of this.people.values()) for (const ws of p.socks) if (ws !== except) { try { ws.send(s); } catch {} }
  }

  addChat(m) {
    m.at = Date.now();
    this.chat.push(m);
    if (this.chat.length > 100) this.chat.splice(0, this.chat.length - 100);
    this.bc({ t: 'chat', m });
  }

  sys(text) { this.addChat({ kind: 'sys', text }); }

  setState(patch, by, what) {
    this.s = { ...this.s, ...patch, at: Date.now() };
    this.bc({ ...this.stateMsg(), by: by?.id || 0, what: what || '' });
  }

  loadVideo(v, by) {
    this.setState({ v, pos: 0, playing: true }, by, 'load');
    this.sys(`${by ? by.name + ' put on' : 'Now playing'}: ${v.title || 'a video'}`);
  }

  onMessage(ws, p, msg) {
    switch (msg.t) {
      case 'ping': send(ws, { t: 'pong', c: num(msg.c), now: Date.now() }); return;
      case 'chat': {
        const text = String(msg.text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
        const now = Date.now();
        if (!text || now - ws.lastChat < 350) return;
        ws.lastChat = now;
        this.addChat({ kind: 'msg', by: p.id, name: p.name, color: p.color, text });
        return;
      }
      case 'react': {
        const now = Date.now();
        if (!REACTIONS.includes(msg.e) || now - ws.lastReact < 250) return;
        ws.lastReact = now;
        this.bc({ t: 'react', e: msg.e, by: p.id, name: p.name });
        return;
      }
      case 'lock':
        if (p.id !== this.host) return;
        this.hostOnly = !!msg.on;
        this.sys(this.hostOnly ? `${p.name} turned on "Only host controls"` : `Everyone can control the video now`);
        this.sendPeople();
        return;
      case 'host': {
        if (p.id !== this.host) return;
        const to = this.people.get(Number(msg.id));
        if (!to || !to.socks.size) return;
        this.host = to.id;
        this.sys(`${to.name} is the host now`);
        this.sendPeople();
        return;
      }
    }

    // Everything below changes what's playing.
    const may = !this.hostOnly || p.id === this.host;
    if (!may) { send(ws, { ...this.stateMsg(), denied: true }); return; }
    const now = Date.now();
    switch (msg.t) {
      case 'load': {
        const v = cleanVideo(msg.v);
        if (!v || now - ws.lastCtl < 800) return;
        ws.lastCtl = now;
        this.loadVideo(v, p);
        return;
      }
      case 'play':
        if (!this.s.v) return;
        this.setState({ playing: true, pos: clampPos(msg.pos, this.posNow()) }, p, 'play');
        return;
      case 'pause':
        if (!this.s.v) return;
        this.setState({ playing: false, pos: clampPos(msg.pos, this.posNow()) }, p, 'pause');
        return;
      case 'seek':
        if (!this.s.v) return;
        this.setState({ pos: clampPos(msg.pos, this.posNow()) }, p, 'seek');
        return;
      case 'rate': {
        const rate = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].includes(Number(msg.rate)) ? Number(msg.rate) : 1;
        this.setState({ pos: this.posNow(), rate }, p, 'rate');
        return;
      }
      case 'queue': {
        const v = cleanVideo(msg.v);
        if (!v || this.queue.length >= MAX_QUEUE) return;
        if (!this.s.v) { this.loadVideo(v, p); return; }
        this.queue.push({ ...v, by: p.name });
        this.bc({ t: 'queue', queue: this.queue });
        this.sys(`${p.name} queued: ${v.title || 'a video'}`);
        return;
      }
      case 'unqueue': {
        const i = Number(msg.i);
        if (!(i >= 0 && i < this.queue.length)) return;
        this.queue.splice(i, 1);
        this.bc({ t: 'queue', queue: this.queue });
        return;
      }
      case 'next': {
        // `from` is the video that just ended, so several people ending at once only skip once.
        if (msg.from && this.s.v && msg.from !== this.s.v.id) return;
        const nextV = this.queue.shift();
        this.bc({ t: 'queue', queue: this.queue });
        if (nextV) this.loadVideo({ id: nextV.id, title: nextV.title }, msg.from ? null : p);
        else this.setState({ playing: false, pos: this.posNow() }, p, 'pause');
        return;
      }
    }
  }
}

function cleanVideo(v) {
  const id = String(v?.id || '');
  if (!/^[\w-]{11}$/.test(id)) return null;
  return { id, title: String(v.title || '').replace(/\s+/g, ' ').trim().slice(0, 200) };
}
function clampPos(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 7 * 24 * 3600 ? n : fallback;
}
function send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch {} }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
