// Music tab listening parties ("listen together"): everyone in a party hears the same song at the same spot.
//
//   POST /api/music/party                              makes a party, answers { code }   (in media.js)
//   GET  /api/music/party/ws?code=ABCDE&t=<sign-in key>  WebSocket into the party
//
// Each party is one Durable Object (class MusicParty) named by its 5-letter code, kept in memory only:
// once everyone has left, it's gone a minute or two later. Nothing is played here. The party just keeps
// "this song, started at this moment, at this position", and each browser plays it with its own player
// and keeps itself in step.

import { cleanSong } from './media.js';

const MAX_PEOPLE = 30;
const MAX_QUEUE = 300;
const COLORS = ['#1ed760', '#ff4e45', '#3b82f6', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#6366f1', '#84cc16'];

export async function partySocket(request, env, h) {
  const url = new URL(request.url);
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
  if (origin && !allowed.includes(origin)) return new Response('Forbidden', { status: 403 });
  const code = String(url.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 5) return new Response('Bad party code', { status: 400 });
  if (!env.MUSIC_PARTY) return new Response('Parties not set up', { status: 503 });
  let account;
  try {
    const fake = new Request(request.url, { headers: { Authorization: 'Bearer ' + (url.searchParams.get('t') || '') } });
    ({ account } = await h.requireUser(fake, env));
  } catch {
    return new Response('Not logged in', { status: 401 });
  }
  const p = h.profileOf(account);
  const user = { id: account.id, name: p.name, avatar: p.avatar.length <= 60_000 ? p.avatar : '' };
  const stub = env.MUSIC_PARTY.get(env.MUSIC_PARTY.idFromName(code));
  const headers = new Headers(request.headers);
  headers.set('X-WD-User', encodeURIComponent(JSON.stringify(user)));
  return stub.fetch(new Request('https://party/ws', { headers }));
}

const send = (ws, obj) => { try { ws.send(JSON.stringify(obj)); } catch {} };

export class MusicParty {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.code = null;
  }

  reset(code) {
    this.code = code;
    this.host = 0;
    this.mode = 'host';          // who can play, pause, seek and skip: 'host' or 'all'
    this.people = new Map();     // account id -> { id, name, avatar, color, socks: Set }
    this.colorN = 0;
    this.song = null;
    this.key = 0;                // goes up every time the song changes
    this.playing = false;
    this.pos = 0;                // seconds into the song at time `at`
    this.at = Date.now();
    this.queue = [];             // [{ song, by }]
    this.history = [];
    this.chat = [];
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/init') {
      const { code } = await req.json();
      if (this.code && this.online() > 0) return Response.json({ taken: true });
      this.reset(code);
      return Response.json({ ok: true });
    }
    if (url.pathname === '/ws') {
      const user = JSON.parse(decodeURIComponent(req.headers.get('X-WD-User') || '%7B%7D'));
      const [client, server] = Object.values(new WebSocketPair());
      server.accept();
      if (!this.code) {
        send(server, { t: 'error', fatal: true, msg: "There's no party with that code. Check it, or start a new party." });
        server.close(4004, 'No party');
      } else {
        this.join(server, user);
      }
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
      p = { id: user.id, name: user.name, avatar: user.avatar, color: COLORS[this.colorN++ % COLORS.length], socks: new Set() };
      this.people.set(user.id, p);
    }
    p.name = user.name;
    p.avatar = user.avatar;
    const first = !p.socks.size;
    p.socks.add(ws);
    if (!this.host || !this.people.get(this.host)?.socks.size) this.host = p.id;

    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      try { this.onMessage(ws, p, msg); } catch (e) { console.error(e); }
    });
    const gone = () => this.leave(ws, p);
    ws.addEventListener('close', gone);
    ws.addEventListener('error', gone);

    send(ws, { t: 'hello', you: p.id, code: this.code, now: Date.now(), chat: this.chat });
    if (first) this.sys(`${p.name} joined the party`);
    this.sendPeople();
    send(ws, this.stateMsg());
  }

  leave(ws, p) {
    if (!p.socks.has(ws)) return;
    p.socks.delete(ws);
    if (p.socks.size) return;
    this.people.delete(p.id);
    this.sys(`${p.name} left`);
    if (this.host === p.id) {
      const next = [...this.people.values()].find((x) => x.socks.size);
      this.host = next ? next.id : 0;
      if (next) this.sys(`${next.name} is the host now`);
    }
    this.sendPeople();
    if (!this.online()) this.playing = false;
  }

  bc(obj) {
    const s = JSON.stringify(obj);
    for (const p of this.people.values()) for (const ws of p.socks) { try { ws.send(s); } catch {} }
  }

  sys(text) { this.say({ sys: true, text }); }
  say(m) {
    m.ts = Date.now();
    this.chat.push(m);
    if (this.chat.length > 80) this.chat.shift();
    this.bc({ t: 'chat', m });
  }

  sendPeople() {
    this.bc({
      t: 'people', host: this.host, mode: this.mode,
      people: [...this.people.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, color: p.color })),
    });
  }

  curPos() { return this.playing ? this.pos + (Date.now() - this.at) / 1000 : this.pos; }

  stateMsg() {
    return {
      t: 'state', now: Date.now(), song: this.song, key: this.key, playing: this.playing, pos: this.pos, at: this.at,
      queue: this.queue.map((q) => ({ song: q.song, by: q.by })), mode: this.mode, host: this.host, canPrev: this.history.length > 0,
    };
  }
  sendState() { this.bc(this.stateMsg()); }

  setSong(song, by) {
    if (this.song) { this.history.push(this.song); if (this.history.length > 50) this.history.shift(); }
    this.song = song ? { ...song, by } : null;
    this.key++;
    this.pos = 0;
    this.at = Date.now();
    this.playing = !!song;
  }

  advance() {
    const nx = this.queue.shift();
    if (nx) this.setSong(nx.song, nx.by);
    else { this.playing = false; this.pos = 0; this.at = Date.now(); if (this.song) this.history.push(this.song); this.song = null; this.key++; }
  }

  onMessage(ws, p, msg) {
    const can = this.mode === 'all' || p.id === this.host;
    const pos = (v) => Math.max(0, Math.min(36000, Number(v) || 0));
    switch (msg.t) {
      case 'sync': send(ws, this.stateMsg()); return;
      case 'chat': {
        const text = String(msg.text || '').trim().slice(0, 300);
        if (!text || Date.now() - (ws.lastChat || 0) < 400) return;
        ws.lastChat = Date.now();
        this.say({ by: p.id, name: p.name, color: p.color, text });
        return;
      }
      case 'react': {
        const e = String(msg.e || '').slice(0, 8);
        if (!e || Date.now() - (ws.lastReact || 0) < 250) return;
        ws.lastReact = Date.now();
        this.bc({ t: 'react', e, by: p.id, name: p.name });
        return;
      }
      case 'queue-add': {
        const list = (Array.isArray(msg.songs) ? msg.songs : [msg.song]).map(cleanSong).filter(Boolean);
        if (!list.length) return;
        const room = MAX_QUEUE - this.queue.length;
        for (const s of list.slice(0, room)) this.queue.push({ song: s, by: p.name });
        if (!this.song && can) this.advance();
        this.sys(list.length === 1 ? `${p.name} added ${list[0].title}` : `${p.name} added ${Math.min(list.length, room)} songs`);
        this.sendState();
        return;
      }
      case 'queue-rm': {
        const i = Number(msg.i);
        const q = this.queue[i];
        if (!q || (!can && q.by !== p.name)) return;
        this.queue.splice(i, 1);
        this.sendState();
        return;
      }
      case 'queue-move': {
        if (!can) return;
        const i = Number(msg.i), to = Math.max(0, Math.min(this.queue.length - 1, Number(msg.to) | 0));
        if (!this.queue[i]) return;
        this.queue.splice(to, 0, this.queue.splice(i, 1)[0]);
        this.sendState();
        return;
      }
      case 'queue-clear': if (can) { this.queue = []; this.sendState(); } return;
      case 'ended':
        // Whoever's player finishes first moves everyone on. Repeats for the same song are ignored.
        if (Number(msg.key) === this.key && this.song) { this.advance(); this.sendState(); }
        return;
      case 'mode':
        if (p.id !== this.host || !['host', 'all'].includes(msg.mode)) return;
        this.mode = msg.mode;
        this.sys(msg.mode === 'all' ? 'Everyone can control the music now' : 'Only the host can control the music now');
        this.sendPeople();
        this.sendState();
        return;
      case 'host': {
        const to = this.people.get(Number(msg.id));
        if (p.id !== this.host || !to) return;
        this.host = to.id;
        this.sys(`${to.name} is the host now`);
        this.sendPeople();
        this.sendState();
        return;
      }
    }
    if (!can) { send(ws, { t: 'error', msg: 'Only the host can control the music. Ask them to let everyone control it.' }); return; }
    switch (msg.t) {
      case 'play': {
        const s = cleanSong(msg.song);
        if (!s) return;
        // Playing a song from a list also puts the rest of that list up next, like the normal player does.
        if (Array.isArray(msg.then)) this.queue = msg.then.map(cleanSong).filter(Boolean).slice(0, MAX_QUEUE).map((song) => ({ song, by: p.name }));
        this.setSong(s, p.name);
        if (msg.pos) this.pos = pos(msg.pos);
        break;
      }
      case 'pause': this.pos = msg.pos !== undefined ? pos(msg.pos) : this.curPos(); this.at = Date.now(); this.playing = false; break;
      case 'resume': if (!this.song) return; this.pos = msg.pos !== undefined ? pos(msg.pos) : this.pos; this.at = Date.now(); this.playing = true; break;
      case 'seek': this.pos = pos(msg.pos); this.at = Date.now(); break;
      case 'next': this.advance(); break;
      case 'prev': {
        if (this.curPos() > 4 || !this.history.length) { this.pos = 0; this.at = Date.now(); break; }
        const back = this.history.pop();
        if (this.song) this.queue.unshift({ song: this.song, by: this.song.by || p.name });
        this.song = back;
        this.key++;
        this.pos = 0;
        this.at = Date.now();
        this.playing = true;
        break;
      }
      default: return;
    }
    this.sendState();
  }
}
