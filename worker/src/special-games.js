// Special-only games (Changed, Changed Special, My Furry Protogen 3, Kemopop!, People Playground, Onaka Game). The game files are not in the
// website files: they are sent only to signed-in accounts with the "Special games" switch turned on in /dev
// (accounts.special_games), like the Buddies switch.
//
//   GET /api/special-games/<game>/manifest   size, sha256 and part sizes
//   GET /api/special-games/<game>/part/<n>   one part of the game archive
//
// Where each game's files are stored:
//   'kv'     - the GAMEFILES KV store. Parts of at most 24 MiB, uploaded with
//                npx wrangler kv key put "<game>/part0" --path part0 --binding GAMEFILES --remote
//              ...and the same for every part, then "<game>/manifest" with the new manifest.json.
//   'github' - the public repo GAMES_REPO, folder <game>/ (part0, part1, ..., manifest.json; parts under 100 MB).
//              The owner chose a public repo (2026-12-03): the files can be downloaded by anyone who finds them;
//              the Special switch only controls who gets them through the site.

const GAMES = {
  changed: 'kv',
  'changed-special': 'kv',
  'my-furry-protogen-3': 'kv',
  kemopop: 'github',
  'people-playground': 'github',
  onaka: 'github',
};
const GAMES_REPO = 'SillyMonkeyFlip/winedog-game-files';

async function fromGitHub(env, file, HttpError) {
  // The repo is public, so the raw file needs no key. If GITHUB_GAMES_TOKEN is set (a read-only token),
  // the API is used instead, which also works if the repo is made private again.
  const r = env.GITHUB_GAMES_TOKEN
    ? await fetch(`https://api.github.com/repos/${GAMES_REPO}/contents/${file}`, {
        headers: {
          Authorization: `Bearer ${env.GITHUB_GAMES_TOKEN}`,
          Accept: 'application/vnd.github.raw+json',
          'User-Agent': 'winedog-worker',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      })
    : await fetch(`https://raw.githubusercontent.com/${GAMES_REPO}/main/${file}`, {
        headers: { 'User-Agent': 'winedog-worker' },
      });
  if (r.status === 404) return null;
  if (!r.ok) throw new HttpError(502, `Game storage answered ${r.status}.`);
  return r;
}

export async function specialGameRoute(request, env, path, { requireUser, HttpError }) {
  const m = path.match(/^\/api\/special-games\/([a-z0-9-]+)\/(manifest|part\/(\d{1,3}))$/);
  if (!m || request.method !== 'GET') return null;
  const [, game, what, part] = m;
  const store = Object.hasOwn(GAMES, game) ? GAMES[game] : null;
  if (!store) throw new HttpError(404, 'Not found');

  const { account } = await requireUser(request, env);
  if (!account.special_games) {
    throw new HttpError(403, 'Special games are not turned on for this account.');
  }

  if (store === 'github') {
    const r = await fromGitHub(env, what === 'manifest' ? `${game}/manifest.json` : `${game}/part${Number(part)}`, HttpError);
    if (!r) throw new HttpError(404, what === 'manifest' ? 'Game files are not uploaded yet.' : 'Not found');
    return new Response(r.body, {
      headers: what === 'manifest'
        ? { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        : { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store' },
    });
  }

  if (!env.GAMEFILES) throw new HttpError(500, 'Game storage is not set up.');
  if (what === 'manifest') {
    const manifest = await env.GAMEFILES.get(`${game}/manifest`, 'json');
    if (!manifest) throw new HttpError(404, 'Game files are not uploaded yet.');
    return new Response(JSON.stringify(manifest), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  const body = await env.GAMEFILES.get(`${game}/part${Number(part)}`, 'stream');
  if (!body) throw new HttpError(404, 'Not found');
  return new Response(body, {
    headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store' },
  });
}

// Public game files kept in GAMES_REPO for normal (not Special) games whose files are too big for GitHub Pages.
// GET /api/game-files/<game>/<path> - no sign-in. Only games listed here are served.
const PUBLIC_GAME_FILES = { 'codename-engine': true };
const FILE_TYPES = {
  js: 'text/javascript', json: 'application/json', ogg: 'audio/ogg', mp3: 'audio/mpeg', mp4: 'video/mp4',
  webm: 'video/webm', png: 'image/png', bin: 'application/octet-stream',
};

export async function publicGameFileRoute(request, env, path, { HttpError }) {
  const m = path.match(/^\/api\/game-files\/([a-z0-9-]+)\/(.+)$/);
  if (!m || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  const [, game, rawFile] = m;
  if (!Object.hasOwn(PUBLIC_GAME_FILES, game)) throw new HttpError(404, 'Not found');
  let file;
  try { file = decodeURIComponent(rawFile); } catch { throw new HttpError(400, 'Bad path'); }
  const parts = file.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..') || file.length > 400) throw new HttpError(400, 'Bad path');

  const cache = caches.default;
  const key = new Request(new URL(request.url).toString(), { method: 'GET' });
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, hit); // cached responses have locked headers; CORS is added later

  const r = await fromGitHub(env, `${game}/${parts.map(encodeURIComponent).join('/')}`, HttpError);
  if (!r) throw new HttpError(404, 'Not found');
  const ext = file.split('.').pop().toLowerCase();
  const res = new Response(r.body, {
    headers: {
      'Content-Type': FILE_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=86400',
    },
  });
  try { await cache.put(key, res.clone()); } catch {}
  return res;
}
