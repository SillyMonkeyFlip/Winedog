// Tools tab: network speed test and website screenshots.
//
// Speed test (no sign-in needed, only WineDog's own pages can call it because of CORS):
//   GET  /api/tools/ping            tiny reply, used to time the round trip (and say which Cloudflare city answered)
//   GET  /api/tools/down?bytes=N    sends N bytes (up to 50 MB) of random data
//   POST /api/tools/up              reads whatever is sent and says how many bytes arrived
//
// Screenshots (signed in only):
//   GET  /api/tools/shot?url=...&w=1280&h=800&full=1&type=png
//   Uses Cloudflare Browser Run (the BROWSER binding in wrangler.toml, free plan: 10 browser
//   minutes a day, 1 screenshot every 10 seconds). If that is unavailable or used up, it falls
//   back to WordPress's free mShots service.

const MAX_DOWN = 50 * 1024 * 1024;
const CHUNK = 1024 * 1024;
let randomChunk = null;

function noStore(headers = {}) {
  return { 'Cache-Control': 'no-store, no-transform', ...headers };
}

function ping(request) {
  const cf = request.cf || {};
  return new Response(JSON.stringify({ t: Date.now(), colo: cf.colo || '', city: cf.city || '', country: cf.country || '', asOrg: cf.asOrganization || '' }), {
    headers: noStore({ 'Content-Type': 'application/json' }),
  });
}

function down(url) {
  let total = Math.floor(Number(url.searchParams.get('bytes')) || 0);
  total = Math.max(1, Math.min(MAX_DOWN, total));
  if (!randomChunk) {
    randomChunk = new Uint8Array(CHUNK);
    for (let i = 0; i < CHUNK; i += 65536) crypto.getRandomValues(randomChunk.subarray(i, i + 65536));
  }
  let left = total;
  const body = new ReadableStream({
    pull(controller) {
      if (left <= 0) { controller.close(); return; }
      const n = Math.min(CHUNK, left);
      controller.enqueue(randomChunk.slice(0, n));
      left -= n;
    },
  });
  return new Response(body, {
    headers: noStore({ 'Content-Type': 'application/octet-stream', 'Content-Length': String(total) }),
  });
}

async function up(request) {
  let bytes = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
    }
  }
  return new Response(JSON.stringify({ bytes }), { headers: noStore({ 'Content-Type': 'application/json' }) });
}

// ---------------------------------------------------------------- screenshots

function cleanUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (/^(10|127|0)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.startsWith('[')) return null;
  return u.href;
}

async function viaBrowserRun(env, target, opt) {
  if (!env.BROWSER?.quickAction) return { error: 'not-set-up' };
  let res;
  try {
    res = await env.BROWSER.quickAction('screenshot', {
      url: target,
      viewport: { width: opt.w, height: opt.h, deviceScaleFactor: opt.scale },
      gotoOptions: { waitUntil: 'networkidle2', timeout: 30000 },
      screenshotOptions: opt.type === 'jpeg' ? { fullPage: opt.full, type: 'jpeg', quality: 85 } : { fullPage: opt.full, type: 'png' },
    });
  } catch (e) {
    return { error: String(e?.message || e) };
  }
  if (res.status === 429) return { error: 'busy', status: 429, retryAfter: Number(res.headers.get('Retry-After')) || 10 };
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || !type.startsWith('image/')) {
    const text = await res.text().catch(() => '');
    return { error: text.slice(0, 300) || 'HTTP ' + res.status, status: res.status };
  }
  return { body: await res.arrayBuffer(), type };
}

async function viaMshots(target, opt) {
  const src = `https://s0.wp.com/mshots/v1/${encodeURIComponent(target)}?w=${opt.w}&h=${opt.h}&vpw=${opt.w}&vph=${opt.h}`;
  // mShots replies with a small "generating" GIF until the real picture is ready, so ask a few times.
  for (let i = 0; i < 6; i++) {
    let res;
    try { res = await fetch(src, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (WineDog screenshot tool)' } }); } catch { res = null; }
    if (res && res.ok) {
      const type = res.headers.get('Content-Type') || '';
      const body = await res.arrayBuffer();
      if (type.startsWith('image/') && !type.includes('gif') && body.byteLength > 2000) return { body, type };
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  return { error: 'pending' };
}

async function shot(request, env, url, { requireUser, HttpError }) {
  await requireUser(request, env);
  const target = cleanUrl(url.searchParams.get('url'));
  if (!target) throw new HttpError(400, 'Type a website address, like example.com');
  const num = (k, d, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(url.searchParams.get(k)) || d)));
  const opt = {
    w: num('w', 1280, 320, 2560),
    h: num('h', 800, 320, 2560),
    scale: num('scale', 1, 1, 3),
    full: url.searchParams.get('full') === '1',
    type: url.searchParams.get('type') === 'jpeg' ? 'jpeg' : 'png',
  };
  let r = await viaBrowserRun(env, target, opt);
  let via = 'browser';
  if (r.error) {
    console.log('Browser Run screenshot failed, using mShots:', r.error);
    const busy = r.status === 429;
    r = await viaMshots(target, opt);
    via = 'mshots';
    if (r.error) {
      throw new HttpError(busy ? 429 : 502, busy
        ? 'The screenshot browser is busy or used up for today. Try again in a bit.'
        : 'Could not take a screenshot of that site. Check the address and try again.');
    }
  }
  return new Response(r.body, {
    headers: noStore({ 'Content-Type': r.type, 'X-Shot-Via': via, 'X-Shot-Url': target, 'Access-Control-Expose-Headers': 'X-Shot-Via, X-Shot-Url' }),
  });
}

export async function toolsRoute(request, env, path, m, helpers) {
  const url = new URL(request.url);
  if (m === 'GET' && path === '/api/tools/ping') return ping(request);
  if (m === 'GET' && path === '/api/tools/down') return down(url);
  if (m === 'POST' && path === '/api/tools/up') return up(request);
  if (m === 'GET' && path === '/api/tools/shot') return shot(request, env, url, helpers);
  throw new helpers.HttpError(404, 'Not found');
}
