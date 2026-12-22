// WineDog API — Cloudflare Worker
// Handles account login, remembered devices (sessions), and the /dev admin panel.

import { homeHtml } from './home.js';
import { buddyRoute, BUDDY_SCHEMA } from './buddy.js';
import { groupRoute, adminGroupRoute, GROUP_SCHEMA, GROUP_COLUMNS, groupUnread, groupsForgetAccount, mutedText } from './groups.js';
import { roomsRoute, roomsSocket } from './rooms.js';
import { wallSocket } from './wall.js';
import { specialGameRoute, publicGameFileRoute } from './special-games.js';
import { mediaRoute } from './media.js';
import { bbmpSocket, bbmpLobbies } from './bbmp.js';
import { videosRoute } from './videos.js';
import { watchRoute, watchSocket } from './watch.js';
import { partySocket } from './musicparty.js';
import { toolsRoute } from './tools.js';
import { dogRoute, adminDogUsage, DOG_SCHEMA, DOG_COLUMNS } from './dog.js';
import { shopRoute, adminPoints, adminGifts, lookOf, setProfileStyle, SHOP_SCHEMA, SHOP_COLUMNS } from './shop.js';

export { Room } from './rooms.js';
export { Wall } from './wall.js';
export { BBRelay } from './bbmp.js';
export { MusicParty } from './musicparty.js';
import { SOCIAL_SCHEMA, SOCIAL_COLUMNS, setDoing, doingOf, storeImage, serveImage, dmMessageRoute, adminSocialRoute, maybeExpireChats, chatCutoff, dropImageSql } from './social.js';
import { CALL_SCHEMA, callsRoute, callsSocket } from './calls.js';
import { CATEGORY_SCHEMA, categoriesRoute, adminCategoriesRoute, categoriesForgetAccount } from './categories.js';

export { CallRoom } from './calls.js';
export { WatchParty } from './watch.js';

const ADMIN_SESSION_HOURS = 12;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion
// Admin is stored as accounts.admin = 1 (role column stays Special), so the old
// role check on the table doesn't need changing. Admins can open /dev without the password.
const ROLES = ['Normal', 'Special', 'Admin'];

// Login rate limits (attempts per window)
const LIMITS = {
  loginIp: { max: 10, windowSec: 15 * 60 },
  adminIp: { max: 5, windowSec: 15 * 60 },
};

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (new URL(request.url).pathname.startsWith('/p/')) return gameFile(request, cors);
    // Krillion (Games tab): a friend's game whose prompts and answers live on krillion.io. See krillionApi.
    if (new URL(request.url).pathname.startsWith('/api/krillion/')) return krillionApi(request, cors);
    // Minellion (Games tab): a friend's game whose prompts and answers live on minellion.io. See minellionApi.
    if (new URL(request.url).pathname.startsWith('/api/minellion/')) return minellionApi(request, cors);
    // Baldi's Basics Plus multiplayer relay, for networks that block direct connections. See bbmp.js.
    if (new URL(request.url).pathname === '/api/bbmp/ws') return bbmpSocket(request, env);
    if (new URL(request.url).pathname === '/api/bbmp/lobbies') return bbmpLobbies(request, env, cors);
    // Live rooms: Shared Canvas (Draw tab), Grapevine and Sniff It Out (Games tab). See rooms.js.
    if (new URL(request.url).pathname === '/api/rooms/ws') return roomsSocket(request, env, { requireUser, profileOf });
    // Music tab listening parties (listen together). See musicparty.js.
    if (new URL(request.url).pathname === '/api/music/party/ws') return partySocket(request, env, { requireUser, profileOf });
    // Draw tab Corkboard: the shared pixel board. See wall.js.
    if (new URL(request.url).pathname === '/api/wall/ws') return wallSocket(request, env, { requireUser, profileOf });

    // Videos tab watch parties. See watch.js.
    if (new URL(request.url).pathname === '/api/watch/ws') return watchSocket(request, env, { requireUser, profileOf });
    // Voice and video calls. See calls.js.
    if (new URL(request.url).pathname === '/api/calls/ws') return callsSocket(request, env, { requireUser, profileOf, ensureSchema, nowSec });
    let res;
    try {
      res = await route(request, env, ctx);
    } catch (err) {
      if (err instanceof HttpError) {
        res = json({ error: err.message }, err.status);
      } else {
        console.error(err);
        res = json({ error: 'Server error' }, 500);
      }
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },
};

// ---------------------------------------------------------------- game files
// Many games load their files from other sites (mostly cdn.jsdelivr.net). Public and school
// wifi often blocks those sites, so the website's service worker (sw.js) sends those requests
// here instead, as /p/<site>/<path>, and this fetches the file and passes it on.

const GAME_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'raw.githubusercontent.com',
  'game3.glov3.me',
]);

const MIME = {
  js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html', htm: 'text/html',
  json: 'application/json', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp3: 'audio/mpeg',
  ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', swf: 'application/x-shockwave-flash',
};

async function gameFile(request, cors) {
  const url = new URL(request.url);
  const [, , host, ...rest] = url.pathname.split('/');
  // Only for WineDog's own pages (and only for game sites), so it isn't an open proxy.
  if (!cors['Access-Control-Allow-Origin']) return new Response('Forbidden', { status: 403 });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  if (!GAME_HOSTS.has(host)) return new Response('Not allowed', { status: 403 });

  const target = `https://${host}/${rest.join('/')}${url.search}`;
  const headers = {};
  const range = request.headers.get('Range');
  if (range) headers.Range = range;
  let upstream;
  try {
    upstream = await fetch(target, { headers, redirect: 'follow', cf: { cacheEverything: true, cacheTtl: 7 * 86400 } });
  } catch {
    return new Response('Could not reach ' + host, { status: 502, headers: cors });
  }
  const out = new Headers();
  for (const k of ['Content-Type', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    const v = upstream.headers.get(k);
    if (v) out.set(k, v);
  }
  // raw.githubusercontent.com sends everything as text/plain, which browsers refuse to run.
  const ext = (rest[rest.length - 1] || '').split('.').pop().toLowerCase();
  const type = out.get('Content-Type') || '';
  if (MIME[ext] && (!type || type.startsWith('text/plain') || type.startsWith('application/octet-stream'))) out.set('Content-Type', MIME[ext]);
  out.set('Cache-Control', upstream.ok ? 'public, max-age=604800' : 'no-store');
  for (const [k, v] of Object.entries(cors)) out.set(k, v);
  out.set('Access-Control-Expose-Headers', 'Content-Range, Content-Type');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

// ---------------------------------------------------------------- krillion
// Krillion (Games/Krillion) is kp's daily rare-answer game, copied into WineDog with permission.
// Its prompts and answers live on krillion.io, which doesn't allow calls from other sites, so the
// game's page sends /api/... here as /api/krillion/... and this passes it on. Only the game's own
// calls are let through: accounts, purchases and Puffer Party stay on krillion.io.

const KRILLION_ALLOWED = new RegExp(
  '^(today(/complete)?|submit|shuffle|answer-popularity|announcements/(current|vote)|feedback|suggest' +
  '|(archive|unlimited|packs/(movies|sports|geography|lexicon))/[0-9]{1,5}(/(submit|reveal|complete))?)$'
);

async function krillionApi(request, cors) {
  const url = new URL(request.url);
  // Only for WineDog's own pages, so it isn't an open relay.
  if (!cors['Access-Control-Allow-Origin']) return new Response('Forbidden', { status: 403 });
  if (request.method !== 'GET' && request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: cors });
  const jsonHeaders = { ...cors, 'Content-Type': 'application/json' };
  const rest = url.pathname.slice('/api/krillion/'.length);
  if (!KRILLION_ALLOWED.test(rest)) {
    return new Response(JSON.stringify({ error: 'Only available on krillion.io' }), { status: 404, headers: jsonHeaders });
  }

  let upstream;
  try {
    upstream = await fetch(`https://krillion.io/api/${rest}${url.search}`, {
      method: request.method,
      headers: { 'Content-Type': request.headers.get('Content-Type') || 'application/json', 'User-Agent': 'WineDog-Krillion-Relay' },
      body: request.method === 'POST' ? await request.text() : undefined,
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Could not reach Krillion' }), { status: 502, headers: jsonHeaders });
  }
  const out = new Headers({ 'Content-Type': upstream.headers.get('Content-Type') || 'application/json', 'Cache-Control': 'no-store' });
  for (const [k, v] of Object.entries(cors)) out.set(k, v);
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

// ---------------------------------------------------------------- minellion
// Minellion (Games/Minellion) is Hydro's daily Minecraft trivia game, copied into WineDog with
// permission. Its prompts, answers, parties and friends live on minellion.io, which doesn't allow
// calls from other sites, so the game's page sends /api/... here as /api/minellion/... and this
// passes it on. Players are known by the id the game keeps in the browser, so no cookies are needed.
// Google sign-in, payments and push reminders only work on minellion.io itself, so they're turned
// off here, along with minellion.io's ads and analytics (they belong to that site).

const MINELLION_BLOCKED = /^(admin|auth|checkout|account\/delete|reminder)(\/|$)/;

async function minellionApi(request, cors) {
  const url = new URL(request.url);
  // Only for WineDog's own pages, so it isn't an open relay.
  if (!cors['Access-Control-Allow-Origin']) return new Response('Forbidden', { status: 403 });
  if (request.method !== 'GET' && request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: cors });
  const rest = url.pathname.slice('/api/minellion/'.length);
  if (!/^[a-z0-9_-][a-z0-9_.-]*(\/[a-z0-9_.-]+){0,3}$/.test(rest) || rest.includes('..') || MINELLION_BLOCKED.test(rest)) {
    return new Response(JSON.stringify({ error: 'Not available on WineDog' }), { status: 404, headers: { ...cors, 'Content-Type': 'application/json' } });
  }

  const headers = { 'x-minellion': '1' };
  for (const k of ['Content-Type', 'Accept', 'x-minellion-lang']) {
    const v = request.headers.get(k);
    if (v) headers[k] = v;
  }
  let upstream;
  try {
    upstream = await fetch(`https://minellion.io/api/${rest}${url.search}`, {
      method: request.method,
      headers,
      body: request.method === 'POST' ? await request.text() : undefined,
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Could not reach Minellion' }), { status: 502, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
  const type = upstream.headers.get('Content-Type') || 'application/json';
  const out = new Headers({ 'Content-Type': type, 'Cache-Control': 'no-store' });
  for (const [k, v] of Object.entries(cors)) out.set(k, v);

  if (rest === 'config' && upstream.ok && type.includes('json')) {
    const cfg = await upstream.json().catch(() => null);
    if (cfg && typeof cfg === 'object') {
      Object.assign(cfg, { ads: null, analytics: null, signIn: false, payments: false });
      return new Response(JSON.stringify(cfg), { status: 200, headers: out });
    }
    return new Response('{}', { status: 502, headers: out });
  }
  // Party updates are a live event stream: pass it through as it comes.
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

// ---------------------------------------------------------------- routing

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const m = request.method;

  // Pictures sent in chats (the long random key in the address is the pass). See social.js.
  let img;
  if (m === 'GET' && (img = match(path, '/api/chat-img/:key'))) {
    await ensureSchema(env);
    return serveImage(env, img.key);
  }

  // Special games (Changed and others): files sent only to accounts with the Special games switch on. See special-games.js.
  if (path.startsWith('/api/special-games/')) {
    await ensureSchema(env);
    const r = await specialGameRoute(request, env, path, { requireUser, HttpError });
    if (r) return r;
  }

  // Big files of normal games, kept in the private game-files repo (Pages has a 1 GB limit). See special-games.js.
  if (path.startsWith('/api/game-files/')) {
    const r = await publicGameFileRoute(request, env, path, { HttpError });
    if (r) return r;
  }

  // Game categories: which categories this person can see (see categories.js).
  if (m === 'GET' && path === '/api/categories') {
    await ensureSchema(env);
    return categoriesRoute(request, env, path, m, { requireUser, readJson, json, HttpError, nowSec });
  }

  // Public
  if (m === 'POST' && path === '/api/login') return login(request, env);
  if (m === 'GET' && path === '/api/me') return me(request, env);
  if (m === 'POST' && path === '/api/dev-access') return devAccess(request, env);
  if (m === 'POST' && path === '/api/logout') return logout(request, env);
  if (m === 'GET' && path === '/api/transcript') return transcript(request, env, url);
  if (m === 'GET' && path === '/api/storyboard') return storyboard(request, env, url);
  if (path.startsWith('/api/videos/')) {
    // Videos tab: YouTube search. See videos.js.
    const res = await videosRoute(request, env, path, url, { requireUser, HttpError, json });
    if (res) return res;
  }
  if (path === '/api/watch') return watchRoute(request, env, path, m, { requireUser, readJson, json, HttpError });
  if (path.startsWith('/api/music/')) {
    // Music tab: finds a song's YouTube video and the top-songs chart. See media.js.
    const res = await mediaRoute(request, env, path, url, { requireUser, HttpError, json });
    if (res) return res;
  }

  // Signed-in users: game requests and play stats
  if (/^\/api\/(requests|stats|friends|chat|players|users|profile|notifications|pulse)(\/|$)/.test(path)) {
    await ensureSchema(env);
    if (/^\/api\/(chat|friends|pulse)(\/|$)/.test(path)) maybeExpireChats(env, ctx); // messages disappear after a day
    let q;
    if (m === 'GET' && path === '/api/requests') return listRequests(request, env);
    if (m === 'POST' && path === '/api/requests') return createRequest(request, env);
    if ((q = match(path, '/api/requests/:id/vote'))) {
      if (m === 'POST') return vote(request, env, q.id, true);
      if (m === 'DELETE') return vote(request, env, q.id, false);
    }
    if (m === 'DELETE' && (q = match(path, '/api/requests/:id'))) return deleteOwnRequest(request, env, q.id);
    if (m === 'GET' && path === '/api/stats') return myStats(request, env);
    if (m === 'POST' && path === '/api/stats/play') return recordPlay(request, env);
    if (m === 'POST' && path === '/api/stats/site') return recordSite(request, env);
    if (m === 'POST' && path === '/api/profile/avatar') return setAvatar(request, env);
    if (m === 'POST' && path === '/api/profile/status') return setStatus(request, env);
    if (m === 'POST' && path === '/api/profile/name') return setDisplayName(request, env);
    if (m === 'POST' && path === '/api/profile/doing') return setDoing(request, env, socialHelpers);
    if (m === 'POST' && path === '/api/profile/style') return setProfileStyle(request, env, { requireUser, readJson, json, HttpError }, (a) => roleOf(a) === 'Admin');
    if (m === 'GET' && path === '/api/players') return players(request, env);
    if (m === 'GET' && path === '/api/pulse') return pulse(request, env, url);
    if (m === 'GET' && path === '/api/notifications') return listNotifications(request, env);
    if (m === 'POST' && path === '/api/notifications/read') return readNotifications(request, env);
    if (m === 'DELETE' && path === '/api/notifications') return clearNotifications(request, env);
    if (m === 'DELETE' && (q = match(path, '/api/notifications/:id'))) return dismissNotification(request, env, q.id);
    if (m === 'GET' && path === '/api/users') return searchUsers(request, env, url);
    if (m === 'GET' && (q = match(path, '/api/users/:id'))) return userCard(request, env, q.id);
    if (m === 'GET' && path === '/api/friends') return listFriends(request, env);
    if ((q = match(path, '/api/friends/:id'))) {
      if (m === 'POST') return addFriend(request, env, q.id);
      if (m === 'DELETE') return removeFriend(request, env, q.id);
    }
    if ((q = match(path, '/api/chat/:id'))) {
      if (m === 'GET') return readChat(request, env, q.id, url);
      if (m === 'POST') return sendChat(request, env, q.id);
    }
    if (m === 'DELETE' && (q = match(path, '/api/chat/:id/messages/:mid'))) return dmMessageRoute(request, env, 'DELETE', q.id, q.mid, socialHelpers);
    if (m === 'POST' && (q = match(path, '/api/chat/:id/messages/:mid/report'))) return dmMessageRoute(request, env, 'REPORT', q.id, q.mid, socialHelpers);
  }

  // Group chats
  if (path === '/api/groups' || path.startsWith('/api/groups/')) {
    await ensureSchema(env);
    maybeExpireChats(env, ctx);
    return groupRoute(request, env, path, m, groupHelpers);
  }

  // Voice and video calls (the WebSocket part is handled before this router)
  if (path === '/api/calls' || path.startsWith('/api/calls/')) {
    await ensureSchema(env);
    return callsRoute(request, env, path, m, { ...groupHelpers, mutedText, profileOf });
  }
  // Tools tab: speed test and website screenshots. See tools.js.
  if (path.startsWith('/api/tools/')) return toolsRoute(request, env, path, m, { requireUser, HttpError });

  // Dog chat bot (Ask WineDog tab): only accounts with the Dog chat switch on in /dev. See dog.js.
  if (path === '/api/dog' || path.startsWith('/api/dog/')) {
    await ensureSchema(env);
    return dogRoute(request, env, path, m, { requireUser, readJson, json, HttpError });
  }

  // Points shop (Shop tab): earn points for time on the site, spend them on looks. See shop.js.
  if (path === '/api/shop' || path.startsWith('/api/shop/')) {
    await ensureSchema(env);
    return shopRoute(request, env, path, m, { requireUser, readJson, json, HttpError, nowSec });
  }

  // Live rooms: Shared Canvas (Draw tab), Grapevine and Sniff It Out (Games tab)
  if (path === '/api/rooms' || path.startsWith('/api/rooms/')) {
    return roomsRoute(request, env, path, m, { requireUser, readJson, json, HttpError });
  }

  // Buddies (only accounts given buddy access in /dev; checked inside buddyRoute)
  if (path === '/api/buddy' || path.startsWith('/api/buddy/')) {
    await ensureSchema(env);
    return buddyRoute(request, env, path, m, { requireUser, readJson, json, HttpError, nowSec, match });
  }

  // Admin
  if (m === 'POST' && path === '/api/admin/login') return adminLogin(request, env);
  if (path.startsWith('/api/admin/')) {
    await requireAdmin(request, env);
    if (m === 'POST' && path === '/api/admin/logout') return adminLogout(request, env);
    if (/^\/api\/admin\/(groups|group-messages|group-reports)(\/|$)/.test(path) || /^\/api\/admin\/accounts\/\d+\/chat-mute$/.test(path)) {
      await ensureSchema(env);
      const res = await adminGroupRoute(request, env, path, m, groupHelpers);
      if (res) return res;
    }
    if (/^\/api\/admin\/dm-messages\/\d+$/.test(path) || /^\/api\/admin\/accounts\/\d+\/doing$/.test(path)) {
      await ensureSchema(env);
      const res = await adminSocialRoute(request, env, path, m, socialHelpers);
      if (res) return res;
    }
    if (/^\/api\/admin\/(categories|game-categories)(\/|$)/.test(path) || /^\/api\/admin\/accounts\/\d+\/categories(\/|$)/.test(path)) {
      await ensureSchema(env);
      const res = await adminCategoriesRoute(request, env, path, m, { readJson, json, HttpError, nowSec, match });
      if (res) return res;
    }
    if (m === 'GET' && path === '/api/admin/dog') { await ensureSchema(env); return adminDogUsage(env, { json }); }
    if (m === 'GET' && path === '/api/admin/accounts') return listAccounts(env);
    if (m === 'POST' && path === '/api/admin/accounts') return createAccount(request, env);
    if (m === 'GET' && path === '/api/admin/random-code') return json({ code: await uniqueRandomCode(env) });

    let p;
    if ((p = match(path, '/api/admin/accounts/:id'))) {
      if (m === 'PATCH') return updateAccount(request, env, p.id);
      if (m === 'DELETE') return deleteAccount(env, p.id);
    }
    if (m === 'POST' && (p = match(path, '/api/admin/accounts/:id/email'))) return emailCode(env, p.id);
    if (m === 'GET' && (p = match(path, '/api/admin/accounts/:id/sessions'))) return listSessions(env, p.id);
    if (m === 'DELETE' && (p = match(path, '/api/admin/accounts/:id/sessions'))) return revokeAllSessions(env, p.id);
    if (m === 'DELETE' && (p = match(path, '/api/admin/sessions/:sid'))) return revokeSession(env, p.sid);
    if (m === 'GET' && (p = match(path, '/api/admin/accounts/:id/stats'))) return accountStats(env, p.id);
    if (m === 'POST' && (p = match(path, '/api/admin/accounts/:id/level'))) return adminLevel(request, env, p.id);
    if (m === 'POST' && (p = match(path, '/api/admin/accounts/:id/points'))) { await ensureSchema(env); return adminPoints(request, env, p.id, { readJson, json, HttpError }); }
    if ((m === 'GET' || m === 'POST') && (p = match(path, '/api/admin/accounts/:id/gifts'))) { await ensureSchema(env); return adminGifts(request, env, p.id, m, { readJson, json, HttpError, nowSec }); }
    if (m === 'DELETE' && (p = match(path, '/api/admin/accounts/:id/avatar'))) return adminRemoveAvatar(env, p.id);
    if (m === 'POST' && (p = match(path, '/api/admin/accounts/:id/notify'))) return adminNotify(request, env, p.id);
    if (m === 'GET' && (p = match(path, '/api/admin/accounts/:id/notes'))) return adminListNotes(env, p.id);
    if (m === 'DELETE' && (p = match(path, '/api/admin/notes/:id'))) return adminRemoveNote(env, p.id);
    if (m === 'GET' && path === '/api/admin/requests') return adminRequests(env);
    if ((p = match(path, '/api/admin/requests/:id'))) {
      if (m === 'PATCH') return adminUpdateRequest(request, env, p.id);
      if (m === 'DELETE') return adminDeleteRequest(env, p.id);
    }
  }

  if (path === '' || path === '/api') return json({ ok: true, service: 'winedog-api' });
  throw new HttpError(404, 'Not found');
}

function match(path, pattern) {
  const a = path.split('/');
  const b = pattern.split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < b.length; i++) {
    if (b[i].startsWith(':')) params[b[i].slice(1)] = decodeURIComponent(a[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

// ---------------------------------------------------------------- user side

async function login(request, env) {
  const body = await readJson(request);
  // Codes are not case-sensitive: they're always stored and checked in capitals.
  const code = String(body.code ?? '').trim().toUpperCase();
  if (!code) throw new HttpError(400, 'Enter your code.');

  const ip = clientIp(request);
  await checkLimit(env, `login-ip:${ip}`, LIMITS.loginIp);

  const account = await env.DB.prepare('SELECT * FROM accounts WHERE code = ?').bind(code).first();
  if (!account || account.disabled) {
    await hitLimit(env, `login-ip:${ip}`, LIMITS.loginIp);
    throw new HttpError(401, 'That code is not valid.');
  }
  await clearLimit(env, `login-ip:${ip}`);

  const token = randomToken();
  const now = nowSec();
  const loc = [request.cf?.city, request.cf?.region, request.cf?.country].filter(Boolean).join(', ');
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO sessions (id, account_id, token_hash, created_at, last_seen_at, user_agent, ip, location) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(randomId(), account.id, await sha256(token), now, now, (request.headers.get('User-Agent') || '').slice(0, 300), ip, loc),
    env.DB.prepare('UPDATE accounts SET last_login_at = ? WHERE id = ?').bind(now, account.id),
  ]);
  return json({ token, account: publicAccount(account) });
}

async function me(request, env) {
  await ensureSchema(env);
  const { account, session } = await requireUser(request, env);
  // Update "last seen" at most every 5 minutes to keep writes low.
  const now = nowSec();
  if (now - session.last_seen_at > 300) {
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(now, session.id).run();
  }
  return json({ account: publicAccount(account), home: homeHtml(account) });
}

async function logout(request, env) {
  const token = bearer(request);
  if (token) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  }
  return json({ ok: true });
}

async function requireUser(request, env) {
  const token = bearer(request);
  if (!token) throw new HttpError(401, 'Not logged in');
  const row = await env.DB.prepare(
    `SELECT s.id AS s_id, s.last_seen_at AS s_last_seen, a.*
       FROM sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = ?`
  ).bind(await sha256(token)).first();
  if (!row || row.disabled) throw new HttpError(401, 'Not logged in');
  return { account: row, session: { id: row.s_id, last_seen_at: row.s_last_seen } };
}

function publicAccount(a) {
  return { email: a.email, name: a.name, displayName: a.display_name || '', role: roleOf(a), buddy: !!a.buddy, specialGames: !!a.special_games, dogChat: !!a.dog_chat };
}

function roleOf(a) {
  return a.admin ? 'Admin' : a.role;
}

// Signed-in Admin accounts get a dev panel session without typing the admin password.
async function devAccess(request, env) {
  await ensureSchema(env);
  const { account } = await requireUser(request, env);
  if (!account.admin) throw new HttpError(403, 'Your account does not have the Admin role.');
  const token = randomToken();
  const now = nowSec();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO admin_sessions (token_hash, created_at, expires_at, account_id) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), now, now + ADMIN_SESSION_HOURS * 3600, account.id),
  ]);
  return json({ token, expiresIn: ADMIN_SESSION_HOURS * 3600, name: account.name || account.email });
}

// ---------------------------------------------------------------- YouTube storyboards
// YouTube makes small preview frames of every video (the pictures you see when you
// hover the progress bar). Ambient light uses them so the glow follows the video.
// This only looks up where those pictures are; the browser loads them from YouTube.

async function storyboard(request, env, url) {
  await requireUser(request, env);
  const id = url.searchParams.get('v') || '';
  if (!/^[\w-]{11}$/.test(id)) throw new HttpError(400, 'Bad video id.');

  const cacheKey = new Request(`https://winedog-cache/storyboard/${id}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  let spec = await specFromWatchPage(id);
  if (!spec) spec = await specFromAppApi(id);
  const parsed = spec ? parseStoryboardSpec(spec) : null;
  if (!parsed || !parsed.levels.length) throw new HttpError(404, 'No preview frames for this video.');

  const res = json(parsed);
  res.headers.set('Cache-Control', 'public, max-age=21600');
  await cache.put(cacheKey, res.clone());
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

async function specFromWatchPage(id) {
  try {
    const r = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, {
      headers: { 'User-Agent': YT_UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' },
    });
    if (!r.ok) return null;
    const html = await r.text();
    const m = html.match(/"playerStoryboardSpecRenderer":\{"spec":"((?:[^"\\]|\\.)*)"/);
    return m ? JSON.parse(`"${m[1]}"`) : null;
  } catch { return null; }
}

async function specFromAppApi(id) {
  try {
    const r = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'com.google.android.youtube/19.44.38 (Linux; U; Android 14) gzip' },
      body: JSON.stringify({
        videoId: id,
        context: { client: { clientName: 'ANDROID', clientVersion: '19.44.38', androidSdkVersion: 34, hl: 'en', gl: 'US' } },
      }),
    });
    if (!r.ok) return null;
    const data = await r.json();
    return data?.storyboards?.playerStoryboardSpecRenderer?.spec || null;
  } catch { return null; }
}

// Spec looks like:
//   https://i.ytimg.com/sb/ID/storyboard3_L$L/$N.jpg?sqp=...|48#27#100#10#10#0#default#rs$AB|80#45#123#10#10#2000#M$M#rs$CD|...
// Each part after the first: width#height#frames#columns#rows#ms-per-frame#page-name#signature.
// Returns page URL templates with {page} where the sheet number goes.
export function parseStoryboardSpec(spec) {
  const parts = String(spec).split('|');
  const base = parts.shift();
  if (!/^https:\/\/i\d*\.ytimg\.com\//.test(base)) return null;
  const levels = [];
  parts.forEach((p, L) => {
    const [w, h, count, cols, rows, interval, name, sigh] = p.split('#');
    const n = { w: +w, h: +h, count: +count, cols: +cols, rows: +rows, interval: +interval };
    if (!n.w || !n.h || !n.count || !n.cols || !n.rows) return;
    let u = base.replace('$L', String(L)).replace('$N', name.includes('$M') ? name.replace('$M', '{page}') : name);
    if (sigh) u += (u.includes('?') ? '&' : '?') + 'sigh=' + encodeURIComponent(sigh);
    levels.push({ ...n, url: u });
  });
  return { levels };
}

// ---------------------------------------------------------------- YouTube transcripts
// Looks up a video's caption text so the Videos tab can show a transcript and its own captions.
// Signed-in users only, so this can't be used as an open relay.

const YT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function transcript(request, env, url) {
  await requireUser(request, env);
  const id = url.searchParams.get('v') || '';
  if (!/^[\w-]{11}$/.test(id)) throw new HttpError(400, 'Bad video id.');
  const want = (url.searchParams.get('lang') || 'en').slice(0, 12);

  const cacheKey = new Request(`https://winedog-cache/transcript/${id}/${want}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  let tracks = await tracksFromWatchPage(id);
  let result = tracks.length ? await fetchTrack(tracks, want) : null;
  if (!result || !result.lines.length) {
    // Second try through YouTube's app API, which sometimes returns captions the web page doesn't.
    const appTracks = await tracksFromAppApi(id);
    if (appTracks.length) { tracks = appTracks; result = await fetchTrack(tracks, want); }
  }
  if (!tracks.length) throw new HttpError(404, 'This video has no captions.');
  if (!result || !result.lines.length) throw new HttpError(502, "YouTube didn't send the captions for this video. Try again later.");

  const res = json({
    lang: result.lang,
    tracks: tracks.map((t) => ({ lang: t.languageCode, name: trackName(t), auto: t.kind === 'asr' })),
    lines: result.lines,
  });
  res.headers.set('Cache-Control', 'public, max-age=86400');
  await cache.put(cacheKey, res.clone());
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

function trackName(t) {
  return t.name?.simpleText || t.name?.runs?.map((r) => r.text).join('') || t.languageCode;
}

async function tracksFromWatchPage(id) {
  try {
    const r = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, {
      headers: { 'User-Agent': YT_UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' },
    });
    if (!r.ok) return [];
    const html = await r.text();
    const i = html.indexOf('"captionTracks":');
    if (i < 0) return [];
    const start = html.indexOf('[', i);
    let depth = 0, end = start;
    for (; end < html.length; end++) {
      const c = html[end];
      if (c === '[') depth++;
      else if (c === ']') { depth--; if (depth === 0) break; }
    }
    return JSON.parse(html.slice(start, end + 1));
  } catch { return []; }
}

async function tracksFromAppApi(id) {
  try {
    const r = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'com.google.android.youtube/19.44.38 (Linux; U; Android 14) gzip' },
      body: JSON.stringify({
        videoId: id,
        context: { client: { clientName: 'ANDROID', clientVersion: '19.44.38', androidSdkVersion: 34, hl: 'en', gl: 'US' } },
      }),
    });
    if (!r.ok) return [];
    const data = await r.json();
    return data?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  } catch { return []; }
}

async function fetchTrack(tracks, want) {
  const pick =
    tracks.find((t) => t.languageCode === want && t.kind !== 'asr') ||
    tracks.find((t) => t.languageCode === want) ||
    tracks.find((t) => t.languageCode?.startsWith(want.split('-')[0]) && t.kind !== 'asr') ||
    tracks.find((t) => t.languageCode?.startsWith(want.split('-')[0])) ||
    tracks.find((t) => t.kind !== 'asr') ||
    tracks[0];
  try {
    const u = new URL(pick.baseUrl.replace(/\\u0026/g, '&'));
    u.searchParams.set('fmt', 'json3');
    const r = await fetch(u.toString(), { headers: { 'User-Agent': YT_UA } });
    if (!r.ok) return null;
    const text = await r.text();
    if (!text.trim()) return null;
    const data = JSON.parse(text);
    const lines = [];
    for (const ev of data.events || []) {
      if (!ev.segs) continue;
      const t = ev.segs.map((s) => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      lines.push({ start: (ev.tStartMs || 0) / 1000, dur: (ev.dDurationMs || 2000) / 1000, text: t });
    }
    return { lang: pick.languageCode, lines };
  } catch { return null; }
}

// ---------------------------------------------------------------- admin auth

async function adminLogin(request, env) {
  if (!env.ADMIN_PASSWORD) throw new HttpError(500, 'ADMIN_PASSWORD secret is not set on the Worker.');
  const body = await readJson(request);
  const ip = clientIp(request);
  await checkLimit(env, `admin-ip:${ip}`, LIMITS.adminIp);
  if (!safeEqual(env.ADMIN_PASSWORD, String(body.password ?? ''))) {
    await hitLimit(env, `admin-ip:${ip}`, LIMITS.adminIp);
    throw new HttpError(401, 'Wrong password.');
  }
  await clearLimit(env, `admin-ip:${ip}`);
  const token = randomToken();
  const now = nowSec();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), now, now + ADMIN_SESSION_HOURS * 3600),
  ]);
  return json({ token, expiresIn: ADMIN_SESSION_HOURS * 3600 });
}

async function requireAdmin(request, env) {
  const token = bearer(request);
  if (!token) throw new HttpError(401, 'Admin login required');
  await ensureSchema(env);
  const row = await env.DB.prepare('SELECT * FROM admin_sessions WHERE token_hash = ?')
    .bind(await sha256(token)).first();
  if (!row || row.expires_at < nowSec()) throw new HttpError(401, 'Admin login required');
  // Opened through an Admin account: stop working as soon as that account loses the role or is disabled.
  if (row.account_id) {
    const a = await env.DB.prepare('SELECT admin, disabled FROM accounts WHERE id = ?').bind(row.account_id).first();
    if (!a || !a.admin || a.disabled) throw new HttpError(401, 'Admin login required');
  }
}

async function adminLogout(request, env) {
  await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(await sha256(bearer(request))).run();
  return json({ ok: true });
}

// ---------------------------------------------------------------- admin: accounts

async function listAccounts(env) {
  const { results } = await env.DB.prepare(
    `SELECT a.*, (SELECT COUNT(*) FROM sessions s WHERE s.account_id = a.id) AS session_count
       FROM accounts a ORDER BY a.created_at DESC`
  ).all();
  return json({ accounts: results, emailConfigured: !!env.RESEND_API_KEY });
}

async function createAccount(request, env) {
  const body = await readJson(request);
  const email = normEmail(body.email);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email.');
  const pick = ROLES.includes(body.role) ? body.role : 'Normal';
  const role = pick === 'Admin' ? 'Special' : pick;
  const admin = pick === 'Admin' ? 1 : 0;
  const code = body.code ? cleanCode(body.code) : await uniqueRandomCode(env);
  await assertCodeFree(env, code);
  const now = nowSec();
  const exists = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
  if (exists) throw new HttpError(409, 'An account with that email already exists.');
  const r = await env.DB.prepare(
    'INSERT INTO accounts (email, name, role, admin, code, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(email, String(body.name ?? '').trim().slice(0, 100), role, admin, code, String(body.notes ?? '').slice(0, 2000), now, now).run();
  const id = r.meta.last_row_id;

  let emailResult = null;
  if (body.sendEmail) emailResult = await sendCodeEmail(env, id);
  return json({ ok: true, id, code, email: emailResult });
}

async function updateAccount(request, env, id) {
  await ensureSchema(env); // makes sure newer columns (buddy, special_games) exist
  const account = await getAccount(env, id);
  const body = await readJson(request);
  const sets = [];
  const vals = [];
  const stmts = [];

  if (body.email !== undefined) {
    const email = normEmail(body.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email.');
    const clash = await env.DB.prepare('SELECT id FROM accounts WHERE email = ? AND id != ?').bind(email, account.id).first();
    if (clash) throw new HttpError(409, 'Another account already uses that email.');
    sets.push('email = ?'); vals.push(email);
  }
  if (body.name !== undefined) { sets.push('name = ?'); vals.push(String(body.name).trim().slice(0, 100)); }
  if (body.display_name !== undefined) { sets.push('display_name = ?'); vals.push(cleanDisplayName(body.display_name)); }
  if (body.notes !== undefined) { sets.push('notes = ?'); vals.push(String(body.notes).slice(0, 2000)); }
  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) throw new HttpError(400, 'Role must be Normal, Special or Admin.');
    const admin = body.role === 'Admin' ? 1 : 0;
    sets.push('role = ?', 'admin = ?'); vals.push(admin ? 'Special' : body.role, admin);
    if (!admin && account.admin) stmts.push(env.DB.prepare('DELETE FROM admin_sessions WHERE account_id = ?').bind(account.id));
  }
  let logoutAll = false;
  if (body.code !== undefined && body.code !== '') {
    const code = body.code === '__random__' ? await uniqueRandomCode(env) : cleanCode(body.code);
    if (code !== account.code) {
      await assertCodeFree(env, code, account.id);
      sets.push('code = ?'); vals.push(code);
      logoutAll = true; // changing the code logs them out everywhere
    }
  }
  if (body.buddy !== undefined) { sets.push('buddy = ?'); vals.push(body.buddy ? 1 : 0); }
  if (body.specialGames !== undefined) { sets.push('special_games = ?'); vals.push(body.specialGames ? 1 : 0); }
  if (body.dogChat !== undefined) { sets.push('dog_chat = ?'); vals.push(body.dogChat ? 1 : 0); }
  if (body.disabled !== undefined) {
    sets.push('disabled = ?'); vals.push(body.disabled ? 1 : 0);
    if (body.disabled) logoutAll = true;
  }
  if (!sets.length) return json({ ok: true });

  sets.push('updated_at = ?'); vals.push(nowSec());
  stmts.push(env.DB.prepare(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, account.id));
  if (logoutAll) stmts.push(env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(account.id));
  await env.DB.batch(stmts);
  return json({ ok: true, loggedOut: logoutAll });
}

async function deleteAccount(env, id) {
  const account = await getAccount(env, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(account.id),
    env.DB.prepare('DELETE FROM game_request_votes WHERE account_id = ?').bind(account.id),
    env.DB.prepare('DELETE FROM game_request_votes WHERE request_id IN (SELECT id FROM game_requests WHERE account_id = ?)').bind(account.id),
    env.DB.prepare('DELETE FROM game_requests WHERE account_id = ?').bind(account.id),
    env.DB.prepare('DELETE FROM game_stats WHERE account_id = ?').bind(account.id),
    env.DB.prepare('DELETE FROM admin_sessions WHERE account_id = ?').bind(account.id),
    env.DB.prepare('DELETE FROM friends WHERE a_id = ?1 OR b_id = ?1').bind(account.id),
    env.DB.prepare('DELETE FROM messages WHERE from_id = ?1 OR to_id = ?1').bind(account.id),
    env.DB.prepare('DELETE FROM notifications WHERE account_id = ?').bind(account.id),
    env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(account.id),
  ]);
  await ensureSchema(env);
  await env.DB.prepare('DELETE FROM chat_images WHERE account_id = ?').bind(account.id).run();
  await groupsForgetAccount(env, account.id, groupHelpers);
  await categoriesForgetAccount(env, account.id);
  return json({ ok: true });
}

async function emailCode(env, id) {
  await getAccount(env, id);
  return json(await sendCodeEmail(env, id));
}

async function listSessions(env, id) {
  const account = await getAccount(env, id);
  const { results } = await env.DB.prepare(
    'SELECT id, created_at, last_seen_at, user_agent, ip, location FROM sessions WHERE account_id = ? ORDER BY last_seen_at DESC'
  ).bind(account.id).all();
  return json({ sessions: results });
}

async function revokeAllSessions(env, id) {
  const account = await getAccount(env, id);
  await env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(account.id).run();
  return json({ ok: true });
}

async function revokeSession(env, sid) {
  await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sid).run();
  return json({ ok: true });
}

async function getAccount(env, id) {
  const a = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(Number(id)).first();
  if (!a) throw new HttpError(404, 'Account not found.');
  return a;
}

// ---------------------------------------------------------------- new tables
// The game request and stats tables are created here the first time they're needed,
// so nothing has to be run by hand on the database. The same SQL is in schema.sql.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS game_requests (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     account_id INTEGER NOT NULL,
     title      TEXT NOT NULL,
     details    TEXT NOT NULL DEFAULT '',
     status     TEXT NOT NULL DEFAULT 'open',
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS game_request_votes (
     request_id INTEGER NOT NULL,
     account_id INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (request_id, account_id)
   )`,
  `CREATE INDEX IF NOT EXISTS game_request_votes_account ON game_request_votes(account_id)`,
  `CREATE TABLE IF NOT EXISTS friends (
     a_id       INTEGER NOT NULL,
     b_id       INTEGER NOT NULL,
     status     TEXT NOT NULL DEFAULT 'pending',
     created_at INTEGER NOT NULL,
     PRIMARY KEY (a_id, b_id)
   )`,
  `CREATE INDEX IF NOT EXISTS friends_b ON friends(b_id)`,
  `CREATE TABLE IF NOT EXISTS messages (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     from_id    INTEGER NOT NULL,
     to_id      INTEGER NOT NULL,
     body       TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     read_at    INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS messages_pair ON messages(from_id, to_id, id)`,
  `CREATE INDEX IF NOT EXISTS messages_to ON messages(to_id, read_at)`,
  `CREATE TABLE IF NOT EXISTS notifications (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     account_id INTEGER NOT NULL,
     kind       TEXT NOT NULL,
     title      TEXT NOT NULL,
     body       TEXT NOT NULL DEFAULT '',
     link       TEXT NOT NULL DEFAULT '',
     pinned     INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     read_at    INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS notifications_account ON notifications(account_id, id)`,
  `CREATE TABLE IF NOT EXISTS game_stats (
     account_id      INTEGER NOT NULL,
     game_path       TEXT NOT NULL,
     game_name       TEXT NOT NULL DEFAULT '',
     plays           INTEGER NOT NULL DEFAULT 0,
     seconds         INTEGER NOT NULL DEFAULT 0,
     first_played_at INTEGER NOT NULL,
     last_played_at  INTEGER NOT NULL,
     PRIMARY KEY (account_id, game_path)
   )`,
  ...BUDDY_SCHEMA,
  ...GROUP_SCHEMA,
  ...SOCIAL_SCHEMA,
  ...CALL_SCHEMA,
  ...DOG_SCHEMA,
  ...SHOP_SCHEMA,
  ...CATEGORY_SCHEMA,
];
// New columns on existing tables. SQLite has no "ADD COLUMN IF NOT EXISTS", so a
// "duplicate column" error just means it was already added.
const COLUMNS = [
  'ALTER TABLE accounts ADD COLUMN admin INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE admin_sessions ADD COLUMN account_id INTEGER',
  'ALTER TABLE accounts ADD COLUMN site_seconds INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE accounts ADD COLUMN level_bonus INTEGER NOT NULL DEFAULT 0',
  "ALTER TABLE accounts ADD COLUMN avatar TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE accounts ADD COLUMN last_active_at INTEGER',
  "ALTER TABLE accounts ADD COLUMN playing_path TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE accounts ADD COLUMN playing_name TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE accounts ADD COLUMN playing_at INTEGER',
  "ALTER TABLE accounts ADD COLUMN status TEXT NOT NULL DEFAULT 'online'",
  "ALTER TABLE accounts ADD COLUMN display_name TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE accounts ADD COLUMN buddy INTEGER NOT NULL DEFAULT 0',
  // Special games switch in /dev (Changed and the other protected games, see special-games.js)
  'ALTER TABLE accounts ADD COLUMN special_games INTEGER NOT NULL DEFAULT 0',
  ...GROUP_COLUMNS,
  ...SOCIAL_COLUMNS,
  ...DOG_COLUMNS,
  ...SHOP_COLUMNS,
];
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = (async () => {
      await env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql)));
      for (const sql of COLUMNS) {
        try { await env.DB.prepare(sql).run(); }
        catch (e) { if (!/duplicate column/i.test(String(e?.message || e) + String(e?.cause?.message || ''))) throw e; }
      }
    })().catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

// ---------------------------------------------------------------- game requests

const REQUEST_STATUSES = ['open', 'added', 'declined'];
const REQUESTS_PER_DAY = 5;

async function listRequests(request, env) {
  const { account } = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.title, r.details, r.status, r.created_at, r.account_id = ?1 AS mine,
            (SELECT COUNT(*) FROM game_request_votes v WHERE v.request_id = r.id) AS votes,
            EXISTS (SELECT 1 FROM game_request_votes v WHERE v.request_id = r.id AND v.account_id = ?1) AS voted
       FROM game_requests r
      ORDER BY (r.status = 'open') DESC, votes DESC, r.created_at DESC
      LIMIT 300`
  ).bind(account.id).all();
  return json({ requests: results.map((r) => ({ ...r, mine: !!r.mine, voted: !!r.voted })) });
}

async function createRequest(request, env) {
  const { account } = await requireUser(request, env);
  const body = await readJson(request);
  const title = String(body.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const details = String(body.details ?? '').trim().slice(0, 500);
  if (title.length < 2) throw new HttpError(400, 'Type the name of the game.');

  // Same game already asked for: add a vote to it instead of making a copy.
  const same = await env.DB.prepare('SELECT id FROM game_requests WHERE title = ? COLLATE NOCASE').bind(title).first();
  if (same) {
    await env.DB.prepare('INSERT OR IGNORE INTO game_request_votes (request_id, account_id, created_at) VALUES (?, ?, ?)')
      .bind(same.id, account.id, nowSec()).run();
    return json({ ok: true, id: same.id, existed: true });
  }

  const now = nowSec();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM game_requests WHERE account_id = ? AND created_at > ?')
    .bind(account.id, now - 86400).first();
  if (recent.n >= REQUESTS_PER_DAY) throw new HttpError(429, `You can request up to ${REQUESTS_PER_DAY} games a day. Try again tomorrow.`);

  const r = await env.DB.prepare('INSERT INTO game_requests (account_id, title, details, status, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(account.id, title, details, 'open', now).run();
  const id = r.meta.last_row_id;
  await env.DB.prepare('INSERT OR IGNORE INTO game_request_votes (request_id, account_id, created_at) VALUES (?, ?, ?)')
    .bind(id, account.id, now).run();
  return json({ ok: true, id });
}

async function vote(request, env, id, on) {
  const { account } = await requireUser(request, env);
  const req = await env.DB.prepare('SELECT id FROM game_requests WHERE id = ?').bind(Number(id)).first();
  if (!req) throw new HttpError(404, 'That request was removed.');
  if (on) {
    await env.DB.prepare('INSERT OR IGNORE INTO game_request_votes (request_id, account_id, created_at) VALUES (?, ?, ?)')
      .bind(req.id, account.id, nowSec()).run();
  } else {
    await env.DB.prepare('DELETE FROM game_request_votes WHERE request_id = ? AND account_id = ?').bind(req.id, account.id).run();
  }
  return json({ ok: true });
}

async function deleteOwnRequest(request, env, id) {
  const { account } = await requireUser(request, env);
  const req = await env.DB.prepare('SELECT id, account_id FROM game_requests WHERE id = ?').bind(Number(id)).first();
  if (!req) throw new HttpError(404, 'That request was already removed.');
  if (req.account_id !== account.id) throw new HttpError(403, 'You can only remove your own requests.');
  await deleteRequestRows(env, req.id);
  return json({ ok: true });
}

function deleteRequestRows(env, id) {
  return env.DB.batch([
    env.DB.prepare('DELETE FROM game_request_votes WHERE request_id = ?').bind(id),
    env.DB.prepare('DELETE FROM game_requests WHERE id = ?').bind(id),
  ]);
}

async function adminRequests(env) {
  const [reqs, votes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT r.*, a.name AS by_name, a.email AS by_email
         FROM game_requests r LEFT JOIN accounts a ON a.id = r.account_id
        ORDER BY r.created_at DESC`
    ),
    env.DB.prepare(
      `SELECT v.request_id, v.account_id, v.created_at, a.name, a.email
         FROM game_request_votes v LEFT JOIN accounts a ON a.id = v.account_id
        ORDER BY v.created_at`
    ),
  ]);
  const byReq = new Map();
  for (const v of votes.results) {
    if (!byReq.has(v.request_id)) byReq.set(v.request_id, []);
    byReq.get(v.request_id).push({ id: v.account_id, name: v.name || '', email: v.email || '', at: v.created_at });
  }
  const requests = reqs.results.map((r) => ({ ...r, voters: byReq.get(r.id) || [] }));
  requests.sort((a, b) => (b.status === 'open') - (a.status === 'open') || b.voters.length - a.voters.length || b.created_at - a.created_at);
  return json({ requests });
}

async function adminUpdateRequest(request, env, id) {
  const body = await readJson(request);
  if (!REQUEST_STATUSES.includes(body.status)) throw new HttpError(400, 'Status must be open, added or declined.');
  const req = await env.DB.prepare('SELECT * FROM game_requests WHERE id = ?').bind(Number(id)).first();
  if (!req) throw new HttpError(404, 'Request not found.');
  await env.DB.prepare('UPDATE game_requests SET status = ? WHERE id = ?').bind(body.status, req.id).run();
  if (body.status !== req.status && body.status !== 'open') {
    // Tell everyone who asked for it or voted for it.
    const { results } = await env.DB.prepare('SELECT account_id FROM game_request_votes WHERE request_id = ? UNION SELECT ?')
      .bind(req.id, req.account_id).all();
    const n = body.status === 'added'
      ? { kind: 'request', title: `${req.title} was added!`, body: 'A game you asked for or voted for is now on WineDog.', link: '#games' }
      : { kind: 'request', title: `${req.title} won't be added`, body: "A game you asked for or voted for isn't being added.", link: '#requests' };
    await Promise.all(results.map((r) => notify(env, r.account_id, n)));
  }
  return json({ ok: true });
}

async function adminDeleteRequest(env, id) {
  await deleteRequestRows(env, Number(id));
  return json({ ok: true });
}

// ---------------------------------------------------------------- play stats
// The games page sends a small update about once a minute while a game is open.
// Each update adds the seconds played since the last one.

const MAX_SECONDS_PER_UPDATE = 120;

async function recordPlay(request, env) {
  const { account } = await requireUser(request, env);
  const body = await readJson(request);
  const path = String(body.path ?? '').trim().slice(0, 200);
  const name = String(body.name ?? '').trim().slice(0, 120) || path;
  if (!path) throw new HttpError(400, 'Missing game.');
  const seconds = Math.max(0, Math.min(MAX_SECONDS_PER_UPDATE, Math.round(Number(body.seconds) || 0)));
  const start = body.start ? 1 : 0;
  const now = nowSec();
  if (body.stop) {
    await env.DB.prepare("UPDATE accounts SET playing_path = '', playing_name = '', playing_at = NULL WHERE id = ? AND playing_path = ?")
      .bind(account.id, path).run();
    if (!seconds) return json({ ok: true });
  } else {
    // "Playing now" for the Games tab. Kept fresh by these updates; it counts as stopped after a few minutes without one.
    await env.DB.prepare('UPDATE accounts SET playing_path = ?, playing_name = ?, playing_at = ?, last_active_at = ? WHERE id = ?')
      .bind(path, name, now, now, account.id).run();
  }
  if (!start && !seconds) return json({ ok: true });
  await env.DB.prepare(
    `INSERT INTO game_stats (account_id, game_path, game_name, plays, seconds, first_played_at, last_played_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
     ON CONFLICT(account_id, game_path) DO UPDATE SET
       game_name = ?3, plays = plays + ?4, seconds = seconds + ?5, last_played_at = ?6`
  ).bind(account.id, path, name, start, seconds, now).run();
  return json({ ok: true });
}

// Time on the site (any tab, while the page is visible). Sent about once a minute.
async function recordSite(request, env) {
  const { account } = await requireUser(request, env);
  const body = await readJson(request);
  const seconds = Math.max(0, Math.min(MAX_SECONDS_PER_UPDATE, Math.round(Number(body.seconds) || 0)));
  await env.DB.prepare('UPDATE accounts SET site_seconds = site_seconds + ?, last_active_at = ? WHERE id = ?')
    .bind(seconds, nowSec(), account.id).run();
  const unread = await env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL').bind(account.id).first();
  return json({ ok: true, unread: unread.n });
}

// Levels: start at 1 and go up one for every 5 minutes on the site.
// Admins can add, take away or set levels; that is kept as level_bonus.
const LEVEL_SECONDS = 300;
const MAX_LEVEL = 1000000;

function earnedLevel(a) {
  return 1 + Math.floor((a.site_seconds || 0) / LEVEL_SECONDS);
}

function levelFor(a) {
  const into = (a.site_seconds || 0) % LEVEL_SECONDS;
  return {
    level: Math.max(1, earnedLevel(a) + (a.level_bonus || 0)),
    progress: into / LEVEL_SECONDS,
    nextInMinutes: Math.ceil((LEVEL_SECONDS - into) / 60),
  };
}

async function adminLevel(request, env, id) {
  const a = await getAccount(env, id);
  const body = await readJson(request);
  const amount = Math.round(Number(body.amount));
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_LEVEL) throw new HttpError(400, 'Enter a level number.');
  const current = levelFor(a).level;
  let target;
  if (body.action === 'add') target = current + amount;
  else if (body.action === 'subtract') target = current - amount;
  else if (body.action === 'set') target = amount;
  else throw new HttpError(400, 'Action must be add, subtract or set.');
  target = Math.max(1, Math.min(MAX_LEVEL, target));
  await env.DB.prepare('UPDATE accounts SET level_bonus = ? WHERE id = ?').bind(target - earnedLevel(a), a.id).run();
  return json({ ok: true, level: target });
}

function profileOf(a) {
  return {
    id: a.id,
    avatar: a.avatar || '',
    name: (a.display_name || '').trim() || (a.name || '').trim() || String(a.email || '').split('@')[0],
    displayName: a.display_name || '',
    username: (a.name || '').trim() || String(a.email || '').split('@')[0],
    role: roleOf(a),
    siteSeconds: a.site_seconds || 0,
    memberSince: a.created_at,
    status: a.status || 'online',
    doing: doingOf(a, nowSec()),
    doingUntil: doingOf(a, nowSec()) ? a.doing_until || null : null,
    look: lookOf(a),
    points: a.points || 0,
    ...levelFor(a),
  };
}

async function statsFor(env, accountId) {
  const { results } = await env.DB.prepare(
    `SELECT game_path AS path, game_name AS name, plays, seconds, first_played_at, last_played_at
       FROM game_stats WHERE account_id = ? ORDER BY seconds DESC, plays DESC`
  ).bind(accountId).all();
  const totals = results.reduce((t, g) => ({ games: t.games + 1, plays: t.plays + g.plays, seconds: t.seconds + g.seconds }),
    { games: 0, plays: 0, seconds: 0 });
  const since = results.reduce((m, g) => Math.min(m, g.first_played_at), Infinity);
  totals.since = Number.isFinite(since) ? since : null;
  return { totals, games: results };
}

async function myStats(request, env) {
  const { account } = await requireUser(request, env);
  const stats = await statsFor(env, account.id);
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM game_requests WHERE account_id = ?').bind(account.id).first();
  const v = await env.DB.prepare('SELECT COUNT(*) AS n FROM game_request_votes WHERE account_id = ?').bind(account.id).first();
  return json({ ...stats, requests: n, votes: v.n, profile: profileOf(account) });
}

async function accountStats(env, id) {
  const account = await getAccount(env, id);
  return json({ ...(await statsFor(env, account.id)), profile: profileOf(account) });
}

// ---------------------------------------------------------------- people: pictures, friends, chat
// Other people only ever see a "public card": name, picture, role, level and what they're playing.
// Emails and codes never leave through these routes.

const ONLINE_SECONDS = 150;   // seen this recently = online
const PLAYING_SECONDS = 180;  // game update this recently = still playing
const AVATAR_MAX = 60000;     // characters of the data: URL (about 45 KB of picture)
const CHAT_MAX = 500;
const CHAT_PER_MINUTE = 20;

// Status the person picked: online (normal), away, busy (do not disturb: no pop-ups or ringing calls),
// hidden (shows online, but not what they play), offline (looks offline).
const STATUSES = ['online', 'away', 'busy', 'hidden', 'offline'];

function publicCard(a, now = nowSec()) {
  const status = a.status || 'online';
  const playing = status !== 'hidden' && status !== 'offline' && a.playing_path && a.playing_at && now - a.playing_at < PLAYING_SECONDS
    ? { path: a.playing_path, name: a.playing_name || a.playing_path } : null;
  const active = !!(a.last_active_at && now - a.last_active_at < ONLINE_SECONDS) || !!(a.playing_at && now - a.playing_at < PLAYING_SECONDS);
  return {
    id: a.id,
    name: cardName(a),
    username: (a.name || '').trim() || `Player ${a.id}`, // the account's real name, shown on their card
    avatar: a.avatar || '',
    role: roleOf(a),
    level: levelFor(a).level,
    online: status !== 'offline' && active,
    // what to show next to the name: online, away, busy or offline
    presence: status !== 'offline' && active ? (status === 'away' || status === 'busy' ? status : 'online') : 'offline',
    doing: doingOf(a, now),
    look: lookOf(a), // name color, font, glow, badge, picture frame, profile background and effect (shop.js)
    playing,
  };
}

const CARD_COLS = 'a.id, a.name, a.role, a.admin, a.avatar, a.site_seconds, a.level_bonus, a.last_active_at, a.playing_path, a.playing_name, a.playing_at, a.disabled, a.status, a.display_name, a.doing, a.doing_until, a.cosmetics';

async function friendState(env, me, otherId) {
  const row = await env.DB.prepare('SELECT a_id, b_id, status FROM friends WHERE (a_id = ?1 AND b_id = ?2) OR (a_id = ?2 AND b_id = ?1)')
    .bind(me, otherId).first();
  if (!row) return 'none';
  if (row.status === 'accepted') return 'friends';
  return row.a_id === me ? 'sent' : 'received';
}

async function setStatus(request, env) {
  const { account } = await requireUser(request, env);
  const body = await readJson(request);
  if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Status must be online, away, busy, hidden or offline.');
  await env.DB.prepare('UPDATE accounts SET status = ? WHERE id = ?').bind(body.status, account.id).run();
  return json({ ok: true, status: body.status });
}

// Display name, picked on the Profile tab. 2 to 24 characters, and no two people can have the same one.
async function setDisplayName(request, env) {
  const { account } = await requireUser(request, env);
  const body = await readJson(request);
  const name = cleanDisplayName(body.name);
  if (name && name.length < 2) throw new HttpError(400, 'Use at least 2 characters.');
  if (name) {
    const taken = await env.DB.prepare(
      `SELECT id FROM accounts WHERE id != ?1 AND (display_name = ?2 COLLATE NOCASE OR (display_name = '' AND name = ?2 COLLATE NOCASE))`
    ).bind(account.id, name).first();
    if (taken) throw new HttpError(409, 'Someone already has that name. Try another one.');
  }
  await env.DB.prepare('UPDATE accounts SET display_name = ? WHERE id = ?').bind(name, account.id).run();
  return json({ ok: true, name });
}

function cleanDisplayName(v) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 24);
}

async function setAvatar(request, env) {
  const { account } = await requireUser(request, env);
  const body = await readJson(request);
  const img = String(body.image ?? '');
  if (img && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img)) throw new HttpError(400, 'That picture could not be used.');
  if (img.length > AVATAR_MAX) throw new HttpError(400, 'That picture is too big.');
  await env.DB.prepare('UPDATE accounts SET avatar = ? WHERE id = ?').bind(img, account.id).run();
  return json({ ok: true });
}

async function adminRemoveAvatar(env, id) {
  const a = await getAccount(env, id);
  await env.DB.prepare("UPDATE accounts SET avatar = '' WHERE id = ?").bind(a.id).run();
  return json({ ok: true });
}

// Everyone online right now, people playing first. Friends are marked.
async function players(request, env) {
  const { account } = await requireUser(request, env);
  const now = nowSec();
  const { results } = await env.DB.prepare(
    `SELECT ${CARD_COLS},
            (SELECT status FROM friends f WHERE (f.a_id = ?1 AND f.b_id = a.id) OR (f.a_id = a.id AND f.b_id = ?1)) AS fstatus
       FROM accounts a
      WHERE a.disabled = 0 AND a.id != ?1 AND a.status != 'offline' AND (a.last_active_at > ?2 OR a.playing_at > ?3)
      ORDER BY a.playing_at DESC LIMIT 100`
  ).bind(account.id, now - ONLINE_SECONDS, now - PLAYING_SECONDS).all();
  const list = results.map((a) => ({ ...publicCard(a, now), friend: a.fstatus === 'accepted' }));
  list.sort((x, y) => !!y.playing - !!x.playing || y.friend - x.friend);
  return json({ players: list });
}

async function searchUsers(request, env, url) {
  const { account } = await requireUser(request, env);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 50);
  if (q.length < 2) return json({ users: [] });
  const { results } = await env.DB.prepare(
    `SELECT ${CARD_COLS} FROM accounts a
      WHERE a.disabled = 0 AND a.id != ?1 AND (a.display_name LIKE ?2 ESCAPE '\\' OR a.name LIKE ?2 ESCAPE '\\')
      ORDER BY a.display_name, a.name LIMIT 20`
  ).bind(account.id, '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%').all();
  return json({ users: results.map((a) => publicCard(a)) });
}

async function userCard(request, env, id) {
  const { account } = await requireUser(request, env);
  const a = await env.DB.prepare(`SELECT ${CARD_COLS} FROM accounts a WHERE a.id = ?`).bind(Number(id)).first();
  if (!a || a.disabled) throw new HttpError(404, 'That person was not found.');
  const top = await env.DB.prepare('SELECT game_name AS name FROM game_stats WHERE account_id = ? ORDER BY seconds DESC LIMIT 1').bind(a.id).first();
  return json({
    user: { ...publicCard(a), mostPlayed: top?.name || null, me: a.id === account.id },
    friend: a.id === account.id ? 'me' : await friendState(env, account.id, a.id),
  });
}

async function listFriends(request, env) {
  const { account } = await requireUser(request, env);
  const now = nowSec();
  const { results } = await env.DB.prepare(
    `SELECT ${CARD_COLS}, f.status, f.a_id,
            (SELECT COUNT(*) FROM messages mm WHERE mm.from_id = a.id AND mm.to_id = ?1 AND mm.read_at IS NULL AND mm.created_at > ?2 AND mm.deleted_by IS NULL) AS unread,
            (SELECT MAX(id) FROM messages mm WHERE ((mm.from_id = a.id AND mm.to_id = ?1) OR (mm.from_id = ?1 AND mm.to_id = a.id)) AND mm.created_at > ?2) AS last_msg
       FROM friends f JOIN accounts a ON a.id = CASE WHEN f.a_id = ?1 THEN f.b_id ELSE f.a_id END
      WHERE (f.a_id = ?1 OR f.b_id = ?1) AND a.disabled = 0`
  ).bind(account.id, chatCutoff(now)).all();
  const friends = [], incoming = [], outgoing = [];
  for (const r of results) {
    const card = publicCard(r, now);
    if (r.status === 'accepted') friends.push({ ...card, unread: r.unread, lastMsg: r.last_msg || 0 });
    else if (r.a_id === account.id) outgoing.push(card);
    else incoming.push(card);
  }
  friends.sort((x, y) => y.unread - x.unread || y.lastMsg - x.lastMsg || y.online - x.online || x.name.localeCompare(y.name));
  return json({ friends, incoming, outgoing });
}

// Sends a friend request, or accepts one they already sent you.
async function addFriend(request, env, id) {
  const { account } = await requireUser(request, env);
  const other = await env.DB.prepare('SELECT id, disabled FROM accounts WHERE id = ?').bind(Number(id)).first();
  if (!other || other.disabled) throw new HttpError(404, 'That person was not found.');
  if (other.id === account.id) throw new HttpError(400, "You can't add yourself.");
  const state = await friendState(env, account.id, other.id);
  if (state === 'friends' || state === 'sent') return json({ ok: true, friend: state });
  if (state === 'received') {
    await env.DB.prepare("UPDATE friends SET status = 'accepted' WHERE a_id = ? AND b_id = ?").bind(other.id, account.id).run();
    await notify(env, other.id, { kind: 'friend', title: `${cardName(account)} accepted your friend request`, link: '#chat/' + account.id });
    return json({ ok: true, friend: 'friends' });
  }
  const pending = await env.DB.prepare("SELECT COUNT(*) AS n FROM friends WHERE a_id = ? AND status = 'pending'").bind(account.id).first();
  if (pending.n >= 50) throw new HttpError(429, 'You have a lot of friend requests waiting. Wait for some answers first.');
  await env.DB.prepare("INSERT INTO friends (a_id, b_id, status, created_at) VALUES (?, ?, 'pending', ?)").bind(account.id, other.id, nowSec()).run();
  await notify(env, other.id, { kind: 'friend', title: `${cardName(account)} sent you a friend request`, body: 'Open Chat to accept it.', link: '#chat' });
  return json({ ok: true, friend: 'sent' });
}

// Unfriend, decline a request, or cancel one you sent.
async function removeFriend(request, env, id) {
  const { account } = await requireUser(request, env);
  await env.DB.prepare('DELETE FROM friends WHERE (a_id = ?1 AND b_id = ?2) OR (a_id = ?2 AND b_id = ?1)').bind(account.id, Number(id)).run();
  return json({ ok: true, friend: 'none' });
}

async function requireFriend(env, me, id) {
  const other = Number(id);
  if ((await friendState(env, me, other)) !== 'friends') throw new HttpError(403, 'You can only chat with friends.');
  return other;
}

async function readChat(request, env, id, url) {
  const { account } = await requireUser(request, env);
  const other = await requireFriend(env, account.id, id);
  const after = Number(url.searchParams.get('after')) || 0;
  const cutoff = chatCutoff(nowSec()); // messages disappear after a day
  const { results } = await env.DB.prepare(
    `SELECT id, from_id, body, image, deleted_by, created_at FROM messages
      WHERE id > ?3 AND created_at > ?4 AND ((from_id = ?1 AND to_id = ?2) OR (from_id = ?2 AND to_id = ?1))
      ORDER BY id DESC LIMIT 100`
  ).bind(account.id, other, after, cutoff).all();
  // Messages seen earlier that were deleted since, so the page can hide them.
  const { results: gone } = after
    ? await env.DB.prepare(
      `SELECT id, deleted_by FROM messages WHERE id <= ?3 AND created_at > ?4 AND deleted_by IS NOT NULL
          AND ((from_id = ?1 AND to_id = ?2) OR (from_id = ?2 AND to_id = ?1))`
    ).bind(account.id, other, after, cutoff).all()
    : { results: [] };
  if (results.some((r) => r.from_id === other)) {
    await env.DB.batch([
      env.DB.prepare('UPDATE messages SET read_at = ? WHERE from_id = ? AND to_id = ? AND read_at IS NULL').bind(nowSec(), other, account.id),
      env.DB.prepare("UPDATE notifications SET read_at = ? WHERE account_id = ? AND kind = 'chat' AND link = ? AND read_at IS NULL")
        .bind(nowSec(), account.id, '#chat/' + other),
    ]);
  }
  return json({
    messages: results.reverse().map((r) => dmOut(r, account.id)),
    deleted: gone.map((r) => ({ id: r.id, by: r.deleted_by })),
    expiresAfter: CHAT_TTL_SECONDS,
  });
}

async function sendChat(request, env, id) {
  const { account } = await requireUser(request, env);
  const other = await requireFriend(env, account.id, id);
  const body = await readJson(request);
  const text = String(body.body ?? '').replace(/\r/g, '').trim().slice(0, CHAT_MAX);
  if (!text && !body.image) throw new HttpError(400, 'Type a message.');
  const now = nowSec();
  const muted = mutedText(account.chat_muted_until, now);
  if (muted) throw new HttpError(403, muted);
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE from_id = ? AND created_at > ?').bind(account.id, now - 60).first();
  if (recent.n >= CHAT_PER_MINUTE) throw new HttpError(429, 'Slow down a little, then try again.');
  const image = body.image ? await storeImage(env, account, body.image, socialHelpers) : '';
  const r = await env.DB.prepare('INSERT INTO messages (from_id, to_id, body, image, created_at) VALUES (?, ?, ?, ?, ?)').bind(account.id, other, text, image, now).run();
  // One notification per conversation until it's read, kept up to date with the newest message.
  const link = '#chat/' + account.id;
  const open = await env.DB.prepare("SELECT id FROM notifications WHERE account_id = ? AND kind = 'chat' AND link = ? AND read_at IS NULL")
    .bind(other, link).first();
  if (open) await env.DB.prepare('DELETE FROM notifications WHERE id = ?').bind(open.id).run();
  await notify(env, other, { kind: 'chat', title: `Message from ${cardName(account)}`, body: text.slice(0, 140) || '📷 Picture', link });
  return json({ ok: true, message: dmOut({ id: r.meta.last_row_id, from_id: account.id, body: text, image, created_at: now }, account.id) });
}

const CHAT_TTL_SECONDS = 24 * 3600;
function dmOut(r, me) {
  const deleted = r.deleted_by || null;
  return { id: r.id, mine: r.from_id === me, body: deleted ? '' : r.body, image: deleted ? '' : (r.image || ''), deleted, at: r.created_at };
}

// ---------------------------------------------------------------- notifications
// Made by the server for friend requests, messages, game request updates, and admin messages.
// Admin messages marked Important are "pinned": the person can't dismiss them; only an admin can remove them.

async function notify(env, accountId, n) {
  await env.DB.prepare(
    'INSERT INTO notifications (account_id, kind, title, body, link, pinned, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(accountId, n.kind, String(n.title).slice(0, 120), String(n.body || '').slice(0, 1000), n.link || '', n.pinned ? 1 : 0, nowSec()).run();
}

// What other people see: the display name the person picked, else the name an admin gave the account.
function cardName(a) {
  return (a.display_name || '').trim() || (a.name || '').trim() || `Player ${a.id}`;
}

async function listNotifications(request, env) {
  const { account } = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT id, kind, title, body, link, pinned, created_at, read_at FROM notifications
      WHERE account_id = ? ORDER BY pinned DESC, id DESC LIMIT 100`
  ).bind(account.id).all();
  return json({ notifications: results.map((n) => ({ ...n, pinned: !!n.pinned, read: !!n.read_at })) });
}

async function readNotifications(request, env) {
  const { account } = await requireUser(request, env);
  await env.DB.prepare('UPDATE notifications SET read_at = ? WHERE account_id = ? AND read_at IS NULL').bind(nowSec(), account.id).run();
  return json({ ok: true });
}

async function dismissNotification(request, env, id) {
  const { account } = await requireUser(request, env);
  const n = await env.DB.prepare('SELECT pinned FROM notifications WHERE id = ? AND account_id = ?').bind(Number(id), account.id).first();
  if (!n) return json({ ok: true });
  if (n.pinned) throw new HttpError(403, "Messages from admins can't be removed.");
  await env.DB.prepare('DELETE FROM notifications WHERE id = ?').bind(Number(id)).run();
  return json({ ok: true });
}

async function clearNotifications(request, env) {
  const { account } = await requireUser(request, env);
  await env.DB.prepare('DELETE FROM notifications WHERE account_id = ? AND pinned = 0').bind(account.id).run();
  return json({ ok: true });
}

// Small, frequent check (every ~20 seconds while the site is open): unread counts and new notifications.
async function pulse(request, env, url) {
  const { account } = await requireUser(request, env);
  const after = Number(url.searchParams.get('after')) || 0;
  const [chat, notif, fresh, pinned] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL AND created_at > ? AND deleted_by IS NULL').bind(account.id, chatCutoff(nowSec())),
    env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE account_id = ? AND read_at IS NULL').bind(account.id),
    env.DB.prepare('SELECT id, kind, title, body, link, pinned, created_at FROM notifications WHERE account_id = ? AND id > ? ORDER BY id DESC LIMIT 5').bind(account.id, after),
    env.DB.prepare('SELECT id, title, body, created_at FROM notifications WHERE account_id = ? AND pinned = 1 ORDER BY id DESC').bind(account.id),
  ]);
  const latest = await env.DB.prepare('SELECT MAX(id) AS id FROM notifications WHERE account_id = ?').bind(account.id).first();
  return json({
    unreadChat: chat.results[0].n + await groupUnread(env, account.id),
    unreadNotifications: notif.results[0].n,
    status: account.status || 'online',
    latestId: latest.id || 0,
    fresh: fresh.results.map((n) => ({ ...n, pinned: !!n.pinned })),
    pinned: pinned.results,
  });
}

async function adminNotify(request, env, id) {
  const a = await getAccount(env, id);
  const body = await readJson(request);
  const text = String(body.body ?? '').trim();
  if (!text) throw new HttpError(400, 'Type a message.');
  // "Important" messages are pinned: the person can't dismiss them, only an admin can remove them.
  await notify(env, a.id, { kind: 'admin', title: String(body.title || 'Message from an admin').trim() || 'Message from an admin', body: text, pinned: !!body.important });
  return json({ ok: true });
}

async function adminListNotes(env, id) {
  const a = await getAccount(env, id);
  const { results } = await env.DB.prepare(
    "SELECT id, title, body, pinned, created_at, read_at FROM notifications WHERE account_id = ? AND kind = 'admin' ORDER BY id DESC LIMIT 50"
  ).bind(a.id).all();
  return json({ notes: results });
}

async function adminRemoveNote(env, id) {
  await env.DB.prepare("DELETE FROM notifications WHERE id = ? AND kind = 'admin'").bind(Number(id)).run();
  return json({ ok: true });
}

// ---------------------------------------------------------------- email

const SITE_LOGIN_URL = 'https://winedog.site/1';

function codeEmailText(a) {
  const hi = a.name ? `Hi ${a.name},` : 'Hi,';
  return [
    hi,
    '',
    'Here is your WineDog access code:',
    '',
    `    ${a.code}`,
    '',
    `Sign in here: ${SITE_LOGIN_URL}`,
    '',
    'IMPORTANT: This code is for you only. Do not share it with anyone.',
    'Sharing your code can get your account suspended or permanently terminated.',
    '',
    "If you didn't expect this email, you can ignore it.",
    '',
    'WineDog',
  ].join('\n');
}

function codeEmailHtml(a) {
  const name = a.name ? `Hi ${escapeHtml(a.name)},` : 'Hi,';
  const code = escapeHtml(a.code);
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>Your WineDog code</title></head>
<body style="margin:0;padding:0;background:#140a0e;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#140a0e;">
<tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background:#1d0f15;border:1px solid #3a1c26;border-radius:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f3e8ec;">
    <tr><td align="center" style="padding:28px 28px 8px;">
      <div style="font-size:26px;font-weight:700;letter-spacing:0.5px;color:#ffffff;">WineDog</div>
    </td></tr>
    <tr><td style="padding:12px 28px 0;font-size:16px;line-height:1.5;color:#f3e8ec;">
      <p style="margin:0 0 12px;">${name}</p>
      <p style="margin:0;">Here is your access code for WineDog:</p>
    </td></tr>
    <tr><td align="center" style="padding:20px 28px;">
      <div style="display:inline-block;background:#2a1219;border:1px solid #6a2c40;border-radius:12px;padding:16px 28px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:6px;color:#ffffff;">${code}</div>
    </td></tr>
    <tr><td align="center" style="padding:0 28px 24px;">
      <a href="${SITE_LOGIN_URL}" target="_blank" style="display:inline-block;background:#d8456f;color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:13px 30px;border-radius:10px;">Sign in to WineDog</a>
      <div style="margin-top:10px;font-size:13px;color:#a8899a;">or go to <a href="${SITE_LOGIN_URL}" target="_blank" style="color:#d8456f;">winedog.site/1</a></div>
    </td></tr>
    <tr><td style="padding:0 28px 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#3a1016;border:1px solid #a3333f;border-radius:10px;">
        <tr><td style="padding:14px 16px;font-size:14px;line-height:1.5;color:#ffd9dd;">
          <b style="color:#ffffff;">&#9888;&#65039; Keep this code private.</b><br>
          This code is for you only. Sharing it with anyone else can get your account <b style="color:#ffffff;">suspended</b> or even <b style="color:#ffffff;">permanently terminated</b>.
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:0 28px 28px;font-size:12px;line-height:1.5;color:#a8899a;border-top:1px solid #3a1c26;">
      <p style="margin:16px 0 0;">If you didn't expect this email, you can safely ignore it.</p>
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`;
}

async function sendCodeEmail(env, id) {
  const a = await getAccount(env, id);
  const text = codeEmailText(a);
  if (!env.RESEND_API_KEY) {
    return { sent: false, reason: 'Email sending is not set up yet (RESEND_API_KEY missing).', to: a.email, text };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM || 'WineDog <noreply@winedog.site>',
      to: [a.email],
      subject: 'Your WineDog code',
      text,
      html: codeEmailHtml(a),
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error('Resend error', res.status, detail);
    return { sent: false, reason: `Email provider error (${res.status}): ${detail.slice(0, 200)}`, to: a.email, text };
  }
  await env.DB.prepare('UPDATE accounts SET code_sent_at = ? WHERE id = ?').bind(nowSec(), a.id).run();
  return { sent: true, to: a.email };
}

// ---------------------------------------------------------------- rate limiting

async function checkLimit(env, key, { max }) {
  const row = await env.DB.prepare('SELECT count, reset_at FROM rate_limits WHERE key = ?').bind(key).first();
  if (row && row.reset_at > nowSec() && row.count >= max) {
    const mins = Math.ceil((row.reset_at - nowSec()) / 60);
    throw new HttpError(429, `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
  }
}

async function hitLimit(env, key, { windowSec }) {
  const now = nowSec();
  await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       count    = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END`
  ).bind(key, now + windowSec, now).run();
}

async function clearLimit(env, key) {
  await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
}

// ---------------------------------------------------------------- helpers

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function readJson(request) {
  try { return await request.json(); } catch { throw new HttpError(400, 'Bad request'); }
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-Minellion, X-Minellion-Lang, X-Krillion-Unlock',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function bearer(request) {
  const h = request.headers.get('Authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

function normEmail(e) { return String(e ?? '').trim().toLowerCase(); }

function cleanCode(c) {
  const code = String(c).trim().toUpperCase();
  if (code.length < 1 || code.length > 64) throw new HttpError(400, 'Code must be 1 to 64 characters.');
  return code;
}

async function assertCodeFree(env, code, exceptId = 0) {
  const taken = await env.DB.prepare('SELECT id FROM accounts WHERE code = ? AND id != ?').bind(code, exceptId).first();
  if (taken) throw new HttpError(409, 'Another account already uses that code. Codes must be unique.');
}

async function uniqueRandomCode(env) {
  for (let len = 3; len <= 8; len++) {
    for (let i = 0; i < 20; i++) {
      const code = randomCode(len);
      const taken = await env.DB.prepare('SELECT 1 FROM accounts WHERE code = ?').bind(code).first();
      if (!taken) return code;
    }
  }
  throw new HttpError(500, 'Could not find a free code.');
}

function randomCode(len = 3) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  // alphabet length is 32, so modulo is unbiased
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function randomToken() { return b64url(crypto.getRandomValues(new Uint8Array(32))); }
function randomId() { return b64url(crypto.getRandomValues(new Uint8Array(9))); }

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function nowSec() { return Math.floor(Date.now() / 1000); }

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Shared with groups.js (group chats).
const groupHelpers = {
  requireUser, readJson, json, HttpError, nowSec, match, notify, cardName, publicCard, CARD_COLS,
  storeImage: (env, account, data) => storeImage(env, account, data, socialHelpers), chatCutoff, dropImageSql,
};
const socialHelpers = { requireUser, readJson, json, HttpError, nowSec, match };
