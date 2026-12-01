// WineDog API — Cloudflare Worker
// Handles account login, remembered devices (sessions), and the /dev admin panel.

import { homeHtml } from './home.js';

const ADMIN_SESSION_HOURS = 12;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion
const ROLES = ['Normal', 'Special'];

// Login rate limits (attempts per window)
const LIMITS = {
  loginIp: { max: 10, windowSec: 15 * 60 },
  adminIp: { max: 5, windowSec: 15 * 60 },
};

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (new URL(request.url).pathname.startsWith('/p/')) return gameFile(request, cors);
    let res;
    try {
      res = await route(request, env);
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

// ---------------------------------------------------------------- routing

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const m = request.method;

  // Public
  if (m === 'POST' && path === '/api/login') return login(request, env);
  if (m === 'GET' && path === '/api/me') return me(request, env);
  if (m === 'POST' && path === '/api/logout') return logout(request, env);
  if (m === 'GET' && path === '/api/transcript') return transcript(request, env, url);
  if (m === 'GET' && path === '/api/storyboard') return storyboard(request, env, url);

  // Admin
  if (m === 'POST' && path === '/api/admin/login') return adminLogin(request, env);
  if (path.startsWith('/api/admin/')) {
    await requireAdmin(request, env);
    if (m === 'POST' && path === '/api/admin/logout') return adminLogout(request, env);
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
  return { email: a.email, name: a.name, role: a.role };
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
  const row = await env.DB.prepare('SELECT expires_at FROM admin_sessions WHERE token_hash = ?')
    .bind(await sha256(token)).first();
  if (!row || row.expires_at < nowSec()) throw new HttpError(401, 'Admin login required');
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
  const role = ROLES.includes(body.role) ? body.role : 'Normal';
  const code = body.code ? cleanCode(body.code) : await uniqueRandomCode(env);
  await assertCodeFree(env, code);
  const now = nowSec();
  const exists = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
  if (exists) throw new HttpError(409, 'An account with that email already exists.');
  const r = await env.DB.prepare(
    'INSERT INTO accounts (email, name, role, code, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(email, String(body.name ?? '').trim().slice(0, 100), role, code, String(body.notes ?? '').slice(0, 2000), now, now).run();
  const id = r.meta.last_row_id;

  let emailResult = null;
  if (body.sendEmail) emailResult = await sendCodeEmail(env, id);
  return json({ ok: true, id, code, email: emailResult });
}

async function updateAccount(request, env, id) {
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
  if (body.notes !== undefined) { sets.push('notes = ?'); vals.push(String(body.notes).slice(0, 2000)); }
  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) throw new HttpError(400, 'Role must be Normal or Special.');
    sets.push('role = ?'); vals.push(body.role);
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
    env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(account.id),
  ]);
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
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range',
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
