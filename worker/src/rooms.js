// WineDog live rooms: the Draw tab's multiplayer modes, joined with a 5-letter room code.
//
//   canvas     Shared Canvas: everyone draws on one board at the same time
//   grapevine  Grapevine (Games tab): write a prompt, the next person draws it, the next describes the drawing...
//              Modes: classic, speed, blind, animation, memory, addon, story (see GV_MODES below)
//   sniff      Sniff It Out (Games tab): one person draws a secret word, everyone else guesses in the chat
//   race       Zoomies (Games tab): typing race, everyone types the same passage
//   wordle     Wordle Vs (Games tab, Wordle Unlimited): up to 8 players, same random word or pick a word for each other
//
//   POST /api/rooms        { kind }   makes a room, answers { code }
//   GET  /api/rooms/ws?code=ABCDE&t=<sign-in key>   WebSocket into the room
//
// Each room is one Durable Object (class Room) named by its code. Rooms live in memory only:
// once everyone has left, the room is gone a minute or two later.

import { WORDLE_ANSWERS } from './wordle-words.js';

const KINDS = ['canvas', 'grapevine', 'sniff', 'race', 'wordle'];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_PLAYERS = 16;
const WORDLE_MAX = 8;            // Wordle Vs: players in one room
const WORDLE_BACK_SEC = 60;       // Wordle Vs: how long someone who dropped out mid-game has to come back
const MAX_POINTS = 400_000;       // shared canvas: total stroke points before the board is full
const MAX_IMAGE = 600_000;        // grapevine drawing (data: URL characters)
// Grapevine modes. Each round of a vine is one of these steps:
//   write     write something to draw            draw      draw the text before it
//   describe  say what the drawing is            frame     draw the next frame of an animation
//   copy      redraw a drawing from memory       add       add to the drawing before it
//   continue  write the next line of a story
const GV_MODES = ['classic', 'speed', 'blind', 'animation', 'memory', 'addon', 'story'];
const GV_IMG = new Set(['draw', 'frame', 'copy', 'add']);
const GV_MAX_FRAMES = 24;         // animation: most frames in one flipbook
const GV_PEEK_SEC = 6;            // memory: how long the drawing to copy is shown
const COLORS = ['#e5484d', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#6366f1', '#84cc16', '#06b6d4', '#d8456f', '#8b5cf6', '#eab308', '#10b981', '#ef4444'];

export async function roomsRoute(request, env, path, m, h) {
  if (m === 'POST' && path === '/api/rooms') {
    await h.requireUser(request, env);
    const body = await h.readJson(request);
    if (!KINDS.includes(body.kind)) throw new h.HttpError(400, 'Unknown room type.');
    for (let i = 0; i < 6; i++) {
      let code = '';
      const r = crypto.getRandomValues(new Uint8Array(5));
      for (const b of r) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      const res = await stub.fetch('https://room/init', { method: 'POST', body: JSON.stringify({ kind: body.kind, code }) });
      const out = await res.json();
      if (out.ok) return h.json({ code });
    }
    throw new h.HttpError(503, 'Could not make a room. Try again.');
  }
  throw new h.HttpError(404, 'Not found');
}

// Called before the normal router, because a WebSocket answer can't have headers added to it.
export async function roomsSocket(request, env, h) {
  const url = new URL(request.url);
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
  if (origin && !allowed.includes(origin)) return new Response('Forbidden', { status: 403 });
  const code = String(url.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 5) return new Response('Bad room code', { status: 400 });
  let account;
  try {
    const fake = new Request(request.url, { headers: { Authorization: 'Bearer ' + (url.searchParams.get('t') || '') } });
    ({ account } = await h.requireUser(fake, env));
  } catch {
    return new Response('Not logged in', { status: 401 });
  }
  const p = h.profileOf(account);
  const user = { id: account.id, name: p.name, avatar: p.avatar.length <= 60_000 ? p.avatar : '' };
  const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
  const headers = new Headers(request.headers);
  headers.set('X-WD-User', encodeURIComponent(JSON.stringify(user)));
  return stub.fetch(new Request('https://room/ws', { headers }));
}

// ------------------------------------------------------------------------- the room

export class Room {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.kind = null;
  }

  reset(kind, code) {
    this.kind = kind;
    this.code = code;
    this.host = 0;
    this.players = new Map();   // account id -> { id, name, avatar, color, socks: Set, online, score }
    this.chat = [];
    this.strokes = [];           // { id, by, c, s, e, p: [x,y,...], done }
    this.points = 0;
    this.game = { phase: 'lobby', opts: kind === 'grapevine' ? cleanOpts('grapevine', {}) : kind === 'race' ? { len: 'medium' } : kind === 'wordle' ? { mode: 'same', free: false } : { rounds: 3, drawSec: 80 } };
    this.colorN = 0;
    this.clearTimers();
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/init') {
      const { kind, code } = await req.json();
      if (this.kind && this.onlineCount() > 0) return Response.json({ taken: true });
      this.reset(kind, code);
      return Response.json({ ok: true });
    }
    if (url.pathname === '/ws') {
      const user = JSON.parse(decodeURIComponent(req.headers.get('X-WD-User') || '%7B%7D'));
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      if (!this.kind) {
        send(server, { t: 'error', fatal: true, msg: 'There is no room with that code. Check it, or make a new room.' });
        server.close(4004, 'No room');
      } else {
        this.join(server, user);
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('Not found', { status: 404 });
  }

  // ------------------------------------------------------------------ people

  onlineCount() {
    let n = 0;
    if (this.players) for (const p of this.players.values()) if (p.socks.size) n++;
    return n;
  }

  join(ws, user) {
    let p = this.players.get(user.id);
    if (!p) {
      const most = this.kind === 'wordle' ? WORDLE_MAX : MAX_PLAYERS;
      const wdBusy = this.kind === 'wordle' && this.game.phase !== 'lobby' && this.game.phase !== 'done';
      if (wdBusy || (this.kind === 'wordle' ? this.players.size : this.onlineCount()) >= most) {
        send(ws, { t: 'error', fatal: true, msg: wdBusy ? 'This Wordle Vs game has already started. Join when it\u2019s over.' : `This room is full (${most} people).` });
        ws.close(4003, 'Full');
        return;
      }
      p = { id: user.id, name: user.name, avatar: user.avatar, color: COLORS[this.colorN++ % COLORS.length], socks: new Set(), score: 0, joinedAt: Date.now() };
      this.players.set(user.id, p);
      if (this.kind === 'sniff' && this.game.order && !this.game.order.includes(p.id)) this.game.order.push(p.id);
    }
    p.name = user.name;
    p.avatar = user.avatar;
    const first = !p.socks.size;
    p.socks.add(ws);
    ws.pid = p.id;
    ws.lastChat = 0;
    if (!this.host || !this.players.get(this.host)?.socks.size) this.host = p.id;
    if (this.kind === 'wordle' && first) this.wdBack(p);

    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      try { this.onMessage(ws, p, msg); } catch (e) { console.error(e); }
    });
    const gone = () => this.leave(ws, p);
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);

    send(ws, {
      t: 'hello', you: p.id, code: this.code, kind: this.kind, now: Date.now(),
      chat: this.chat.filter((m) => !m.only || m.only.includes(p.id)).map(stripOnly),
      strokes: this.kind === 'grapevine' ? [] : this.strokes,
    });
    if (first) this.sys(`${p.name} joined`);
    this.sendPlayers();
    this.sendGame(ws);
  }

  leave(ws, p) {
    if (!p.socks.has(ws)) return;
    p.socks.delete(ws);
    if (p.socks.size) return;
    this.sys(`${p.name} left`);
    if (this.host === p.id) {
      const next = [...this.players.values()].find((x) => x.socks.size);
      this.host = next ? next.id : 0;
    }
    const playing = this.game.phase !== 'lobby' && this.game.phase !== 'done';
    if (!playing) this.players.delete(p.id);
    this.sendPlayers();
    if (this.onlineCount() === 0) { this.clearTimers(); return; }
    if (this.kind === 'grapevine' && playing) this.gvCheck();
    if (this.kind === 'sniff' && playing) this.snLeft(p);
    if (this.kind === 'race' && playing) this.raceLeft(p);
    if (this.kind === 'wordle' && playing) this.wdLeft(p);
  }

  playerList() {
    return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, color: p.color, online: p.socks.size > 0, score: p.score }));
  }

  sendPlayers() { this.bc({ t: 'players', host: this.host, players: this.playerList() }); }

  bc(obj, except, only) {
    const s = JSON.stringify(obj);
    for (const p of this.players.values()) {
      if (only && !only.includes(p.id)) continue;
      for (const ws of p.socks) if (ws !== except) { try { ws.send(s); } catch {} }
    }
  }

  sendTo(pid, obj) {
    const p = this.players.get(pid);
    if (p) for (const ws of p.socks) send(ws, obj);
  }

  addChat(m) {
    m.at = Date.now();
    this.chat.push(m);
    if (this.chat.length > 120) this.chat.splice(0, this.chat.length - 120);
    this.bc({ t: 'chat', m: stripOnly(m) }, null, m.only);
  }

  sys(text, only, kind = 'sys') { this.addChat({ kind, text, only }); }

  // ------------------------------------------------------------------ messages

  onMessage(ws, p, msg) {
    const g = this.game;
    switch (msg.t) {
      case 'ping': send(ws, { t: 'pong' }); return;
      case 'chat': {
        const text = String(msg.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        const now = Date.now();
        if (!text || now - ws.lastChat < 350) return;
        ws.lastChat = now;
        if (this.kind === 'sniff' && g.phase === 'draw') return this.snGuess(p, text);
        this.addChat({ kind: 'msg', by: p.id, name: p.name, color: p.color, text });
        return;
      }
      case 'cur':
        if (this.kind !== 'canvas') return;
        this.bc({ t: 'cur', by: p.id, x: num(msg.x), y: num(msg.y) }, ws);
        return;
      case 'sb': case 'sp': case 'se': case 'undo': case 'clear':
        return this.onStroke(ws, p, msg);
      case 'start':
        if (p.id !== this.host) return;
        if (this.kind === 'wordle') return this.wdStart(p, msg.opts || {});
        if (this.kind === 'grapevine') return this.gvStart(msg.opts || {});
        if (this.kind === 'sniff') return this.snStart(msg.opts || {});
        if (this.kind === 'race') return this.raceStart(msg.opts || {});
        return;
      case 'lobby':
        if (p.id !== this.host || this.kind === 'canvas') return;
        return this.toLobby();
      case 'submit':
        if (this.kind === 'grapevine') this.gvSubmit(p, msg);
        return;
      case 'next':
        if (this.kind === 'grapevine' && p.id === this.host) this.gvNext();
        return;
      case 'pick':
        if (this.kind === 'sniff') this.snPick(p, msg.i);
        return;
      case 'prog':
        if (this.kind === 'race') this.raceProg(p, msg);
        return;
      case 'word':
        if (this.kind === 'wordle') this.wdPick(p, msg.w);
        return;
      case 'guess':
        if (this.kind === 'wordle') this.wdGuess(ws, p, msg.w);
        return;
      case 'opts':
        if (p.id !== this.host || g.phase !== 'lobby') return;
        g.opts = cleanOpts(this.kind, msg.opts || {});
        this.sendGame();
        return;
    }
  }

  canDraw(p) {
    if (this.kind === 'canvas') return true;
    if (this.kind === 'sniff') return this.game.phase === 'draw' && this.game.drawer === p.id;
    return false;
  }

  onStroke(ws, p, msg) {
    if (!this.canDraw(p)) return;
    if (msg.t === 'clear') {
      if (this.kind === 'canvas' && p.id !== this.host) return;
      this.strokes = [];
      this.points = 0;
      this.bc({ t: 'clear', by: p.id }, ws);
      if (this.kind === 'canvas') this.sys(`${p.name} cleared the board`);
      return;
    }
    if (msg.t === 'undo') {
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        const s = this.strokes[i];
        if (s.by === p.id && s.done) {
          this.strokes.splice(i, 1);
          this.points -= s.p.length / 2;
          this.bc({ t: 'undo', id: s.id }, ws);
          return;
        }
      }
      return;
    }
    const id = String(msg.id || '').slice(0, 40);
    if (msg.t === 'sb') {
      if (this.points > MAX_POINTS) {
        send(ws, { t: 'full' });
        return;
      }
      const pts = cleanPts(msg.p);
      const s = { id, by: p.id, c: /^#[0-9a-f]{6}$/i.test(msg.c) ? msg.c : '#111111', s: Math.max(1, Math.min(120, num(msg.s) || 6)), e: !!msg.e, p: pts, done: false };
      this.strokes.push(s);
      this.points += pts.length / 2;
      this.bc({ t: 'sb', ...s }, ws);
      return;
    }
    const s = this.findStroke(id, p.id);
    if (!s) return;
    if (msg.t === 'sp') {
      const pts = cleanPts(msg.p);
      for (const v of pts) s.p.push(v);
      this.points += pts.length / 2;
      this.bc({ t: 'sp', id, p: pts }, ws);
    } else if (msg.t === 'se') {
      s.done = true;
      this.bc({ t: 'se', id }, ws);
    }
  }

  findStroke(id, by) {
    for (let i = this.strokes.length - 1; i >= 0 && i >= this.strokes.length - 40; i--) {
      const s = this.strokes[i];
      if (s.id === id) return s.by === by ? s : null;
    }
    return null;
  }

  // ------------------------------------------------------------------ game state

  clearTimers() {
    clearTimeout(this.timer);
    clearInterval(this.tick);
    this.timer = 0;
    this.tick = 0;
  }

  toLobby() {
    this.clearTimers();
    const opts = this.game.opts;
    this.game = { phase: 'lobby', opts };
    for (const [id, p] of this.players) if (!p.socks.size) this.players.delete(id);
    // Zoomies keeps counting wins between races; the drawing games start everyone at 0 again.
    // Wordle Vs keeps its win tally too.
    if (this.kind !== 'race' && this.kind !== 'wordle') for (const p of this.players.values()) p.score = 0;
    this.strokes = [];
    this.points = 0;
    this.bc({ t: 'clear' });
    this.sendPlayers();
    this.sendGame();
  }

  sendGame(only) {
    if (this.kind === 'canvas') return;
    const list = only ? [only] : [...this.players.values()].flatMap((p) => [...p.socks]);
    for (const ws of list) {
      const view = this.kind === 'grapevine' ? this.gvView(ws.pid) : this.kind === 'race' ? this.raceView()
        : this.kind === 'wordle' ? this.wdView(ws.pid) : this.snView(ws.pid);
      send(ws, { t: 'game', now: Date.now(), g: view });
    }
  }

  // ------------------------------------------------------------------ Grapevine

  gvStart(opts) {
    const g = this.game;
    if (g.phase !== 'lobby') return;
    const order = [...this.players.values()].filter((p) => p.socks.size).map((p) => p.id);
    if (order.length < 2) return this.sys('Grapevine needs at least 2 people.');
    shuffle(order);
    const o = cleanOpts('grapevine', { ...g.opts, ...opts });
    const rounds = o.mode === 'animation' ? Math.min(GV_MAX_FRAMES, Math.max(4, order.length * o.loops)) : order.length;
    this.game = { phase: 'play', opts: o, order, round: 0, rounds, chains: order.map(() => []) };
    this.sys({
      animation: 'Grapevine Animation started! Draw the first frame.',
      memory: 'Grapevine Memory started! Draw anything you like.',
      addon: 'Grapevine Add-On started! Start a drawing.',
      story: 'Grapevine Story started! Write the first line.',
    }[o.mode] || 'Grapevine started! Everyone writes something to draw.');
    this.gvRound();
  }

  gvKind(r) {
    switch (this.game.opts?.mode) {
      case 'animation': return 'frame';
      case 'memory': return r === 0 ? 'draw' : 'copy';
      case 'addon': return r === 0 ? 'draw' : 'add';
      case 'story': return r === 0 ? 'write' : 'continue';
      default: return r === 0 ? 'write' : r % 2 ? 'draw' : 'describe';
    }
  }

  gvSecs(kind) {
    const o = this.game.opts;
    const speed = o.mode === 'speed';
    if (GV_IMG.has(kind)) return (speed ? 30 : o.drawSec) + (kind === 'copy' ? GV_PEEK_SEC : 0);
    return speed ? 20 : o.writeSec;
  }

  gvRound() {
    const g = this.game;
    g.subs = new Map();
    g.forced = false;
    const secs = this.gvSecs(this.gvKind(g.round));
    g.deadline = Date.now() + secs * 1000;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.gvTimeUp(), secs * 1000 + 500);
    this.sendGame();
  }

  gvTimeUp() {
    const g = this.game;
    if (g.phase !== 'play') return;
    g.forced = true;
    this.bc({ t: 'force' });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.gvAdvance(), 3500);
  }

  gvSubmit(p, msg) {
    const g = this.game;
    if (g.phase !== 'play') return;
    const i = g.order.indexOf(p.id);
    if (i < 0) return;
    const kind = this.gvKind(g.round);
    let v;
    if (GV_IMG.has(kind)) {
      v = String(msg.v || '');
      if (!/^data:image\/(png|webp|jpeg);base64,/.test(v) || v.length > MAX_IMAGE) return;
    } else {
      v = String(msg.v || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!v) return;
    }
    g.subs.set(p.id, v);
    this.bc({ t: 'prog', done: g.subs.size, total: g.order.length, ids: [...g.subs.keys()] });
    this.gvCheck();
  }

  gvCheck() {
    const g = this.game;
    if (g.phase !== 'play') return;
    const online = g.order.filter((id) => this.players.get(id)?.socks.size);
    if (online.length < 2) {
      this.sys('Not enough people left, so the game ended.');
      return this.toLobby();
    }
    if (online.every((id) => g.subs.has(id))) this.gvAdvance();
  }

  gvAdvance() {
    const g = this.game;
    if (g.phase !== 'play') return;
    const n = g.order.length, kind = this.gvKind(g.round);
    g.order.forEach((pid, i) => {
      const chain = (i - g.round + n * 4) % n;
      let v = g.subs.get(pid);
      const prev = g.chains[chain][g.chains[chain].length - 1];
      if (v == null) {
        // Nothing sent in time. Animations and add-on drawings carry the last picture forward so they don't break.
        if (kind === 'frame' || kind === 'add') v = prev?.v || '';
        else if (GV_IMG.has(kind)) v = '';
        else if (kind === 'write') v = IDEAS[(Math.random() * IDEAS.length) | 0];
        else if (kind === 'continue') v = '…';
        else v = '(no answer)';
      }
      g.chains[chain].push({ by: pid, kind: GV_IMG.has(kind) ? 'img' : 'text', v });
    });
    g.round++;
    if (g.round >= g.rounds) {
      clearTimeout(this.timer);
      g.phase = 'reveal';
      // Animations are shown a whole flipbook at a time.
      g.rv = { chain: 0, step: g.opts.mode === 'animation' ? g.chains[0].length - 1 : 0 };
      this.sys('Time for the reveal!');
      this.sendGame();
      return;
    }
    this.gvRound();
  }

  gvNext() {
    const g = this.game;
    if (g.phase !== 'reveal') return;
    const chain = g.chains[g.rv.chain];
    if (g.rv.step < chain.length - 1) g.rv.step++;
    else if (g.rv.chain < g.chains.length - 1) g.rv = { chain: g.rv.chain + 1, step: 0 };
    else { g.phase = 'done'; this.sendGame(); return; }
    const c = g.chains[g.rv.chain], owner = c[0].by;
    // Animations: send every frame of the next flipbook, one message each.
    const last = g.opts.mode === 'animation' ? c.length - 1 : g.rv.step;
    for (let s = g.rv.step; s <= last; s++) this.bc({ t: 'rv', chain: g.rv.chain, step: s, owner, e: c[s], last: s === last });
    g.rv.step = last;
  }

  gvView(pid) {
    const g = this.game;
    const base = { phase: g.phase, opts: g.opts };
    if (g.phase === 'lobby') return base;
    base.order = g.order;
    if (g.phase === 'play') {
      const n = g.order.length, i = g.order.indexOf(pid);
      const kind = this.gvKind(g.round);
      Object.assign(base, { round: g.round, rounds: g.rounds, kind, deadline: g.deadline, done: g.subs.size, total: n, ids: [...g.subs.keys()], peek: kind === 'copy' ? GV_PEEK_SEC : 0 });
      if (i >= 0) {
        const chain = (i - g.round + n * 4) % n;
        base.mine = { chain, prev: g.round ? g.chains[chain][g.round - 1] : null, sent: g.subs.get(pid) ?? null };
      }
      return base;
    }
    // reveal / done: everything that has been shown so far
    const upto = g.phase === 'done' ? g.chains.length : g.rv.chain + 1;
    base.chains = g.chains.slice(0, upto).map((c, ci) => (g.phase === 'reveal' && ci === g.rv.chain ? c.slice(0, g.rv.step + 1) : c));
    base.rv = g.rv;
    base.total = g.chains.length;
    base.rounds = g.rounds;
    return base;
  }

  // ------------------------------------------------------------------ Sniff It Out

  snStart(opts) {
    const g = this.game;
    if (g.phase !== 'lobby') return;
    const order = [...this.players.values()].filter((p) => p.socks.size).map((p) => p.id);
    if (order.length < 2) return this.sys('Sniff It Out needs at least 2 people.');
    shuffle(order);
    for (const p of this.players.values()) p.score = 0;
    const o = cleanOpts('sniff', { ...g.opts, ...opts });
    this.game = { phase: 'choose', opts: o, order, round: 1, turn: -1, used: new Set() };
    this.sendPlayers();
    this.snNextTurn();
  }

  snNextTurn() {
    const g = this.game;
    this.clearTimers();
    // next drawer who is still here
    for (;;) {
      g.turn++;
      if (g.turn >= g.order.length) { g.turn = 0; g.round++; }
      if (g.round > g.opts.rounds) return this.snFinish();
      if (this.players.get(g.order[g.turn])?.socks.size) break;
    }
    if (this.onlineCount() < 2) {
      this.sys('Not enough people left, so the game ended.');
      return this.toLobby();
    }
    g.drawer = g.order[g.turn];
    g.phase = 'choose';
    g.word = '';
    g.choices = pickWords(3, g.used);
    g.guessed = new Map();
    g.deadline = Date.now() + 15000;
    this.strokes = [];
    this.points = 0;
    this.bc({ t: 'clear' });
    this.timer = setTimeout(() => this.snPick(this.players.get(g.drawer), (Math.random() * 3) | 0, true), 15500);
    this.sendGame();
  }

  snPick(p, i, auto) {
    const g = this.game;
    if (!p || g.phase !== 'choose' || p.id !== g.drawer) return;
    clearTimeout(this.timer);
    g.word = g.choices[Math.max(0, Math.min(2, i | 0))] || g.choices[0];
    g.used.add(g.word);
    g.phase = 'draw';
    g.start = Date.now();
    g.deadline = g.start + g.opts.drawSec * 1000;
    g.shown = new Set();
    // letters to reveal as hints, in a random order (never spaces)
    g.hintOrder = shuffle([...g.word].map((ch, k) => (/[a-z]/i.test(ch) ? k : -1)).filter((k) => k >= 0));
    g.hints = 0;
    if (!auto) this.sys(`${p.name} is drawing now`);
    else this.sys(`${p.name} is drawing now (a word was picked for them)`);
    this.tick = setInterval(() => this.snTick(), 1000);
    this.sendGame();
  }

  snTick() {
    const g = this.game;
    if (g.phase !== 'draw') return;
    const now = Date.now();
    if (now >= g.deadline) return this.snEndTurn(false);
    const frac = (now - g.start) / (g.deadline - g.start);
    const letters = g.hintOrder.length;
    const want = letters < 3 ? 0 : frac > 0.8 ? Math.min(2, letters - 2) : frac > 0.5 ? 1 : 0;
    if (want > g.hints) {
      g.hints = want;
      this.bc({ t: 'hint', mask: this.snMask() }, null, this.guessers());
    }
  }

  guessers() {
    const g = this.game;
    return [...this.players.keys()].filter((id) => id !== g.drawer && !g.guessed.has(id));
  }

  snMask() {
    const g = this.game;
    const show = new Set(g.hintOrder.slice(0, g.hints));
    return [...g.word].map((ch, k) => (ch === ' ' ? ' ' : /[^a-z]/i.test(ch) ? ch : show.has(k) ? ch : '_')).join('');
  }

  snGuess(p, text) {
    const g = this.game;
    const msg = { kind: 'msg', by: p.id, name: p.name, color: p.color, text };
    if (p.id === g.drawer) {
      if (norm(text).includes(norm(g.word))) return this.sendTo(p.id, { t: 'chat', m: { kind: 'sys', text: "You can't say the word!", at: Date.now() } });
      return this.addChat(msg);
    }
    if (g.guessed.has(p.id)) {
      // people who already got it only talk to each other, so they can't give it away
      msg.only = [g.drawer, ...g.guessed.keys()];
      msg.kind = 'good-chat';
      return this.addChat(msg);
    }
    const guess = norm(text), word = norm(g.word);
    if (guess === word) {
      const left = Math.max(0, g.deadline - Date.now()) / (g.deadline - g.start);
      const pts = Math.round(60 + 200 * left) + (g.guessed.size === 0 ? 40 : 0);
      g.guessed.set(p.id, pts);
      p.score += pts;
      const d = this.players.get(g.drawer);
      if (d) d.score += 25;
      this.addChat({ kind: 'good', text: `${p.name} sniffed it out! (+${pts})` });
      this.sendTo(p.id, { t: 'word', word: g.word });
      this.sendPlayers();
      const left2 = this.guessers().filter((id) => this.players.get(id)?.socks.size);
      if (!left2.length) this.snEndTurn(true);
      return;
    }
    this.addChat(msg);
    if (word.length >= 4 && lev(guess, word) === 1) this.sendTo(p.id, { t: 'chat', m: { kind: 'close', text: `"${text}" is so close!`, at: Date.now() } });
  }

  snEndTurn(all) {
    const g = this.game;
    if (g.phase !== 'draw') return;
    this.clearTimers();
    g.phase = 'reveal';
    g.last = { word: g.word, drawer: g.drawer, all, gained: Object.fromEntries(g.guessed) };
    this.sys(`The word was "${g.word}"`);
    g.deadline = Date.now() + 5000;
    this.sendGame();
    this.timer = setTimeout(() => this.snNextTurn(), 5000);
  }

  snLeft(p) {
    const g = this.game;
    if (p.id === g.drawer && (g.phase === 'draw' || g.phase === 'choose')) {
      this.sys(`${p.name} left while drawing, so we're moving on`);
      if (g.phase === 'draw') this.snEndTurn(false);
      else this.snNextTurn();
      return;
    }
    if (this.onlineCount() < 2) { this.sys('Not enough people left, so the game ended.'); this.toLobby(); return; }
    if (g.phase === 'draw' && !this.guessers().some((id) => this.players.get(id)?.socks.size)) this.snEndTurn(true);
  }

  snFinish() {
    const g = this.game;
    this.clearTimers();
    g.phase = 'done';
    g.podium = this.playerList().sort((a, b) => b.score - a.score);
    this.sendGame();
  }

  // ------------------------------------------------------------------ Zoomies (typing race)
  // Everyone types the same passage. Clients send how many characters they have typed correctly
  // ({ t: 'prog', n, acc }); the server checks it can't jump ahead faster than a person can type.

  raceStart(opts) {
    const g = this.game;
    if (g.phase !== 'lobby' && g.phase !== 'done') return;
    for (const [id, p] of this.players) if (!p.socks.size) this.players.delete(id);
    const racers = [...this.players.values()].map((p) => p.id);
    if (!racers.length) return;
    const o = cleanOpts('race', { ...g.opts, ...opts });
    const text = makePassage(RACE_LEN[o.len].words);
    const start = Date.now() + 4000;
    this.clearTimers();
    this.game = { phase: 'count', opts: o, text, racers, start, deadline: start, fin: [],
      prog: new Map(racers.map((id) => [id, { n: 0, last: start, acc: 100 }])) };
    this.timer = setTimeout(() => this.raceGo(), 4000);
    this.sendPlayers();
    this.sendGame();
  }

  raceGo() {
    const g = this.game;
    if (g.phase !== 'count') return;
    g.phase = 'race';
    g.deadline = g.start + RACE_LEN[g.opts.len].sec * 1000;
    this.timer = setTimeout(() => this.raceEnd(), RACE_LEN[g.opts.len].sec * 1000 + 300);
    this.sendGame();
  }

  raceProg(p, msg) {
    const g = this.game;
    if (g.phase !== 'race') return;
    const me = g.prog.get(p.id);
    if (!me || me.t) return;
    const now = Date.now();
    let n = Math.max(0, Math.min(g.text.length, Math.floor(num(msg.n))));
    if (n <= me.n) return;
    // At most ~30 characters a second (360 WPM), plus a little slack for network bunching.
    const most = me.n + Math.ceil(((now - me.last) / 1000) * 30) + 8;
    if (n > most) n = most;
    me.n = n;
    me.last = now;
    me.acc = Math.max(0, Math.min(100, Math.round(num(msg.acc))));
    this.bc({ t: 'rp', id: p.id, n });
    if (n < g.text.length) return;
    me.t = now - g.start;
    me.wpm = wpmOf(g.text.length, me.t);
    g.fin.push(p.id);
    me.place = g.fin.length;
    if (me.place === 1) p.score++;
    const medal = ['🥇', '🥈', '🥉'][me.place - 1] || `#${me.place}`;
    this.sys(`${medal} ${p.name} finished: ${me.wpm} WPM`);
    this.sendPlayers();
    this.sendGame();
    this.raceCheck();
  }

  raceCheck() {
    const g = this.game;
    if (g.phase !== 'race' && g.phase !== 'count') return;
    const left = g.racers.filter((id) => this.players.get(id)?.socks.size && !g.prog.get(id).t);
    if (!left.length) this.raceEnd();
  }

  raceLeft(p) {
    if (this.onlineCount() === 0) return;
    this.raceCheck();
  }

  raceEnd() {
    const g = this.game;
    if (g.phase !== 'race' && g.phase !== 'count') return;
    this.clearTimers();
    const now = Date.now();
    g.phase = 'done';
    g.results = g.racers.map((id) => {
      const r = g.prog.get(id), p = this.players.get(id);
      return { id, name: p?.name || 'Someone', color: p?.color, n: r.n, t: r.t || 0, place: r.place || 0, acc: r.acc,
        wpm: r.t ? r.wpm : wpmOf(r.n, Math.max(1000, Math.min(now, g.deadline) - g.start)) };
    }).sort((a, b) => (a.place || 99) - (b.place || 99) || b.n - a.n);
    this.sendPlayers();
    this.sendGame();
  }

  raceView() {
    const g = this.game;
    const v = { phase: g.phase, opts: g.opts };
    if (g.phase === 'lobby') return v;
    Object.assign(v, { text: g.text, racers: g.racers, start: g.start, deadline: g.deadline, results: g.results,
      prog: Object.fromEntries([...g.prog].map(([id, r]) => [id, { n: r.n, t: r.t || 0, wpm: r.wpm || 0, place: r.place || 0 }])) });
    return v;
  }

  // ------------------------------------------------------------------ Wordle Vs (2 to 8 players)
  // mode 'same': everyone gets the same random word, first to solve it wins.
  // mode 'pick': everyone picks a word, and each player guesses the word of the next player in a
  //              shuffled circle. Fewest guesses wins; a tie goes to whoever solved it faster.
  //              With opts.free the words can be made up and 3 to 8 letters long (no dictionary).
  // The page checks guesses against its dictionary (unless free); the server keeps the answers and
  // scores every guess, so nobody can peek at a word.

  wdStart(p, opts) {
    const g = this.game;
    if (g.phase !== 'lobby' && g.phase !== 'done') return;
    for (const [id, x] of this.players) if (!x.socks.size) this.players.delete(id);
    const order = shuffle([...this.players.values()].map((x) => x.id));
    if (order.length < 2) return this.sys('Wordle Vs needs at least 2 players. Send your friends the room code!', [p.id]);
    const o = cleanOpts('wordle', { ...g.opts, ...opts });
    this.clearTimers();
    this.game = { phase: o.mode === 'pick' ? 'pick' : 'play', opts: o, order, picks: {}, words: {}, from: {}, start: 0, gone: {},
      boards: Object.fromEntries(order.map((id) => [id, { g: [], r: [], solved: 0, t: 0 }])) };
    if (o.mode === 'same') {
      const n = WORDLE_ANSWERS.length / 5;
      const w = WORDLE_ANSWERS.substr(((Math.random() * n) | 0) * 5, 5);
      for (const id of order) this.game.words[id] = w;
      this.game.start = Date.now();
      this.sys('Go! Same word for everyone. First to get it wins.');
    } else {
      this.sys(o.free ? 'Pick a word for the next player. Made-up words are fine, 3 to 8 letters.' : 'Pick a word for the next player to guess.');
    }
    this.sendPlayers();
    this.sendGame();
  }

  // Who guesses the word you pick: the next player in the circle.
  wdTarget(g, id) { const i = g.order.indexOf(id); return g.order[(i + 1) % g.order.length]; }

  wdPick(p, w) {
    const g = this.game;
    if (g.phase !== 'pick' || !g.order.includes(p.id) || g.picks[p.id]) return;
    w = String(w || '').toLowerCase();
    if (!(g.opts.free ? /^[a-z]{3,8}$/ : /^[a-z]{5}$/).test(w)) return;
    g.picks[p.id] = w;
    this.sys(`${p.name} picked a word.`);
    this.wdPickCheck();
    this.sendGame();
  }

  // Everyone still here has picked: hand the words out and go.
  wdPickCheck() {
    const g = this.game;
    if (g.phase !== 'pick') return;
    if (!g.order.every((id) => g.picks[id] || g.gone[id])) return;
    // Anyone who left without picking is dropped from the circle.
    g.order = g.order.filter((id) => g.picks[id]);
    if (g.order.length < 2) return this.wdEnd(g.order[0] || 0, 'left');
    for (const id of g.order) {
      const to = this.wdTarget(g, id);
      g.words[to] = g.picks[id];
      g.from[to] = id;
    }
    g.phase = 'play';
    g.start = Date.now();
    this.sys('All the words are in. Go!');
  }

  wdGuess(ws, p, w) {
    const g = this.game;
    if (g.phase !== 'play') return;
    const me = g.boards[p.id], ans = g.words[p.id];
    if (!me || !ans || me.solved || me.g.length >= 6 || g.gone[p.id]) return;
    w = String(w || '').toLowerCase();
    if (!/^[a-z]+$/.test(w) || w.length !== ans.length) return;
    const r = wordleScore(w, ans);
    me.g.push(w);
    me.r.push(r);
    if (w === ans) { me.solved = me.g.length; me.t = Date.now() - g.start; }
    send(ws, { t: 'wg', i: me.g.length - 1, w, r });
    this.wdCheck();
    if (this.game === g && g.phase === 'play') this.sendGame();
  }

  wdCheck() {
    const g = this.game;
    if (g.phase !== 'play') return;
    const all = g.order.map((id) => ({ id, ...g.boards[id], out: !!g.gone[id] }));
    const over = (x) => x.out || x.solved || x.g.length >= 6;
    const solvers = all.filter((x) => x.solved);
    if (g.opts.mode === 'same') {
      if (solvers.length) return this.wdEnd(solvers.sort((x, y) => x.t - y.t)[0].id, 'solved');
    } else if (solvers.length) {
      // Fewest guesses wins. Someone still playing can only win by solving in fewer than the best.
      const best = solvers.sort((x, y) => x.solved - y.solved || x.t - y.t)[0];
      if (all.every((x) => over(x) || x.g.length >= best.solved - 1)) return this.wdEnd(best.id, 'fewer');
      return;
    }
    if (all.every(over)) this.wdEnd(0, 'nobody');
  }

  wdEnd(winner, why) {
    const g = this.game;
    this.clearTimers();
    g.phase = 'done';
    g.winner = winner;
    g.why = why;
    const w = this.players.get(winner);
    if (w) w.score++;
    if (why === 'left') this.sys(`${w ? w.name : 'Someone'} wins: everyone else left.`);
    else if (w) this.sys(`🏆 ${w.name} wins!`);
    else this.sys('Nobody got it. It’s a draw.');
    this.sendPlayers();
    this.sendGame();
  }

  // Someone dropped out mid-game: give them a minute to come back, then count them out.
  wdLeft(p) {
    const g = this.game;
    if ((g.phase !== 'pick' && g.phase !== 'play') || !g.order.includes(p.id)) return;
    this.sys(`${p.name} dropped out. They have ${WORDLE_BACK_SEC} seconds to come back.`);
    clearTimeout(p.wdT);
    p.wdT = setTimeout(() => {
      if (this.game !== g || (g.phase !== 'pick' && g.phase !== 'play') || p.socks.size) return;
      g.gone[p.id] = true;
      this.sys(`${p.name} is out.`);
      const left = g.order.filter((id) => !g.gone[id]);
      if (left.length < 2) return this.wdEnd(left[0] || 0, 'left');
      if (g.phase === 'pick') this.wdPickCheck();
      else this.wdCheck();
      this.sendGame();
    }, WORDLE_BACK_SEC * 1000);
  }

  wdBack(p) { clearTimeout(p.wdT); p.wdT = 0; }

  wdView(pid) {
    const g = this.game;
    const v = { phase: g.phase, opts: g.opts };
    if (g.phase === 'lobby') return v;
    const done = g.phase === 'done';
    Object.assign(v, { order: g.order, start: g.start, picked: Object.keys(g.picks).map(Number), gone: Object.keys(g.gone).map(Number),
      winner: g.winner || 0, why: g.why || '' });
    const mine = g.boards[pid];
    if (mine) {
      v.me = { g: mine.g, r: mine.r, solved: mine.solved, t: mine.t, picked: g.picks[pid] || '', len: g.words[pid] ? g.words[pid].length : 5,
        pickFor: g.order.includes(pid) && g.opts.mode === 'pick' ? this.wdTarget(g, pid) : 0, from: g.from[pid] || 0 };
    }
    // Everyone else's colors are shown live; their letters only once the game is over.
    v.opps = g.order.filter((id) => id !== pid).map((id) => {
      const b = g.boards[id];
      return { id, r: b.r, g: done ? b.g : [], solved: b.solved, t: b.t, len: g.words[id] ? g.words[id].length : 5, from: g.from[id] || 0 };
    });
    if (done) v.words = g.words;
    return v;
  }

  snView(pid) {
    const g = this.game;
    const v = { phase: g.phase, opts: g.opts };
    if (g.phase === 'lobby') return v;
    Object.assign(v, { round: g.round, rounds: g.opts.rounds, drawer: g.drawer, deadline: g.deadline, order: g.order });
    if (g.phase === 'choose') {
      if (pid === g.drawer) v.choices = g.choices;
    } else if (g.phase === 'draw') {
      const knows = pid === g.drawer || g.guessed.has(pid);
      v.word = knows ? g.word : '';
      v.mask = this.snMask();
      v.guessed = [...g.guessed.keys()];
    } else if (g.phase === 'reveal') {
      v.last = g.last;
    } else if (g.phase === 'done') {
      v.podium = g.podium;
    }
    return v;
  }
}

// ------------------------------------------------------------------------- helpers

function send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch {} }
function stripOnly(m) { const { only, ...rest } = m; return rest; }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function cleanPts(a) {
  if (!Array.isArray(a)) return [];
  const out = [];
  for (let i = 0; i + 1 < a.length && i < 4000; i += 2) out.push(Math.round(num(a[i]) * 10) / 10, Math.round(num(a[i + 1]) * 10) / 10);
  return out;
}
function pickFrom(v, list, def) { v = Number(v); return list.includes(v) ? v : def; }
function cleanOpts(kind, o) {
  if (kind === 'grapevine') {
    const mode = GV_MODES.includes(o.mode) ? o.mode : 'classic';
    return { mode, drawSec: pickFrom(o.drawSec, [20, 30, 60, 90, 120, 180], mode === 'animation' ? 30 : 90), writeSec: pickFrom(o.writeSec, [30, 45, 60, 90], 45), loops: pickFrom(o.loops, [1, 2, 3], 2) };
  }
  if (kind === 'race') return { len: RACE_LEN[o.len] ? o.len : 'medium' };
  if (kind === 'wordle') return { mode: o.mode === 'pick' ? 'pick' : 'same', free: o.free === true };
  return { rounds: pickFrom(o.rounds, [1, 2, 3, 4, 5], 3), drawSec: pickFrom(o.drawSec, [60, 80, 100, 120], 80) };
}
// Same scoring as the Wordle page: 'c' right spot, 'p' in the word, 'a' not in it (repeats counted).
function wordleScore(guess, ans) {
  const n = ans.length, res = Array(n).fill('a'), left = {};
  for (let i = 0; i < n; i++) { if (guess[i] === ans[i]) res[i] = 'c'; else left[ans[i]] = (left[ans[i]] || 0) + 1; }
  for (let i = 0; i < n; i++) if (res[i] !== 'c' && left[guess[i]]) { res[i] = 'p'; left[guess[i]]--; }
  return res.join('');
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim(); }
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function pickWords(n, used) {
  const out = [];
  for (let tries = 0; out.length < n && tries < 200; tries++) {
    const w = WORDS[(Math.random() * WORDS.length) | 0];
    if (!out.includes(w) && !used.has(w)) out.push(w);
  }
  while (out.length < n) out.push(WORDS[(Math.random() * WORDS.length) | 0]);
  return out;
}

const WORDS = `apple,banana,pizza,burger,taco,donut,cookie,cake,ice cream,popcorn,cheese,egg,carrot,broccoli,watermelon,
grapes,pineapple,cherry,lemon,sandwich,spaghetti,pancake,hot dog,sushi,cupcake,dog,cat,fish,bird,horse,cow,pig,sheep,
chicken,duck,frog,snake,turtle,rabbit,mouse,lion,tiger,bear,elephant,giraffe,monkey,penguin,shark,whale,octopus,spider,
bee,butterfly,snail,crab,owl,bat,dinosaur,dragon,unicorn,robot,alien,ghost,zombie,vampire,pirate,ninja,wizard,king,queen,
clown,astronaut,firefighter,doctor,chef,car,bus,train,plane,boat,bike,rocket,helicopter,tractor,skateboard,submarine,
house,castle,tent,bridge,tower,lighthouse,igloo,school,hospital,church,barn,windmill,tree,flower,cactus,mushroom,leaf,
mountain,volcano,island,beach,river,waterfall,rainbow,sun,moon,star,cloud,lightning,snowman,tornado,planet,comet,
phone,computer,keyboard,television,camera,headphones,lamp,clock,watch,key,lock,door,window,chair,table,bed,couch,
toilet,bathtub,umbrella,glasses,hat,crown,shoe,sock,shirt,dress,backpack,wallet,ring,necklace,balloon,kite,ball,
guitar,piano,drum,trumpet,microphone,book,pencil,scissors,paintbrush,hammer,saw,ladder,shovel,bucket,candle,
fire,bomb,sword,shield,bow,arrow,magnet,battery,lightbulb,trophy,medal,gift,map,compass,anchor,flag,bell,
basketball,soccer,baseball,football,tennis,bowling,swimming,fishing,camping,surfing,skiing,dancing,sleeping,
snowflake,ice cube,coffee,teapot,cup,fork,spoon,knife,plate,pan,toaster,fridge,oven,ladybug,jellyfish,starfish,
peacock,flamingo,koala,kangaroo,panda,zebra,camel,hedgehog,squirrel,raccoon,fox,wolf,deer,goat,llama,parrot,
eyeball,nose,ear,hand,foot,tooth,brain,heart,skeleton,mustache,beard,wig,tattoo,mermaid,treasure,pyramid,
statue,fountain,swing,slide,trampoline,roller coaster,ferris wheel,carousel,bone,doghouse,leash,paw,wine glass,
grape,barrel,cork,teddy bear,yo-yo,puzzle,dice,cards,chess,controller,joystick,video game,popsicle,lollipop,
hamburger,french fries,bacon,toast,cereal,milk,juice,soda,pretzel,peanut,corn,potato,tomato,onion,pepper`
  .split(',').map((s) => s.trim()).filter(Boolean);

const IDEAS = ['a dog drinking fancy wine', 'a cat stuck in a tree', 'a pizza on vacation', 'a robot learning to dance',
  'a shark at the dentist', 'a ghost eating spaghetti', 'a frog king on a throne', 'a snowman at the beach',
  'a dinosaur riding a bike', 'a penguin in space', 'an angry cupcake', 'a wizard who lost his hat'];
export { WORDS, IDEAS };

// ------------------------------------------------------------------------- Zoomies passages

const RACE_LEN = { short: { words: 18, sec: 60 }, medium: { words: 35, sec: 100 }, long: { words: 60, sec: 160 } };
function wpmOf(chars, ms) { return Math.round((chars / 5) / (ms / 60000)); }

// Joins random sentences until the passage is about `words` long.
function makePassage(words) {
  const pool = shuffle([...SENTENCES]);
  const out = [];
  let n = 0;
  for (const s of pool) {
    out.push(s);
    n += s.split(' ').length;
    if (n >= words) break;
  }
  return out.join(' ');
}

const SENTENCES = [
  'The dog in the tiny hat waited by the door for the mail to arrive.',
  'A good nap in a warm patch of sunlight can fix almost any bad afternoon.',
  'Every time the doorbell rang, the puppy barked as if it were the first time ever.',
  'She packed three sandwiches, two apples, and a map that was mostly doodles.',
  'The old lighthouse blinked all night so the fishing boats could find their way home.',
  'Never trust a cat that sits perfectly still and stares at an empty corner.',
  'The robot tried to dance at the party, but it only knew how to do the robot.',
  'If you type fast enough, the keyboard starts to sound like heavy rain on a roof.',
  'A small brown dog chased its own tail for a full minute and then fell asleep.',
  'The best pizza in town comes from a tiny shop with a hand painted sign.',
  'We built a fort out of couch cushions and declared it a brand new country.',
  'The thunder rolled across the hills while the horses huddled under the big oak tree.',
  'My grandmother can beat anyone at checkers, and she likes to remind us about it.',
  'The museum had a dinosaur skeleton so tall that its head nearly touched the ceiling.',
  'He forgot his umbrella again, so he walked home with a newspaper on his head.',
  'The bus was late, the coffee was cold, and the sky could not decide on a color.',
  'Somewhere in the backyard, a squirrel is planning something we will not like.',
  'Practice a little every day and you will be surprised by how quickly you improve.',
  'The spaceship landed in the cornfield, and the cows did not seem impressed at all.',
  'Our team won the game in the last second, and the whole crowd jumped to its feet.',
  'She painted the fence bright purple, which the neighbors are still talking about.',
  'The library is quiet, but if you listen closely, you can hear pages turning everywhere.',
  'A wizard who loses his hat has to find it before anyone notices he is bald.',
  'Penguins cannot fly, but they swim so fast that it looks a lot like flying underwater.',
  'The pancakes were stacked so high that we had to eat the top ones standing up.',
  'Two dogs met at the park, sniffed each other, and became best friends instantly.',
  'Before the storm, the air smelled like wet pavement and fresh cut grass.',
  'The volcano rumbled once, puffed a little smoke, and then went back to sleep.',
  'Knock three times on the old wooden door, and someone inside will answer in a whisper.',
  'Learning to juggle takes patience, a lot of dropped balls, and a very forgiving floor.',
  'The train rushed through the tunnel, and for a moment everything was completely dark.',
  'He named his goldfish Shark, which he thought was the funniest joke in the world.',
  'A quick brown fox jumps over the lazy dog, and then it runs off into the woods.',
  'The cookies came out of the oven just as the whole family walked into the kitchen.',
  'At the top of the mountain, the clouds rolled beneath us like a soft white ocean.',
  'Our class hamster escaped twice this week and was found both times in the art closet.',
  'Every great adventure starts with someone saying that it seemed like a good idea.',
  'The ice cream truck played its song, and every kid on the street came running.',
  'When the lights went out, we told ghost stories by the glow of a single flashlight.',
  'Fresh snow covered the whole town, and not a single footprint had touched it yet.',
];
