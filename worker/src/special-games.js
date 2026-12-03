// Special-only games (Changed, Changed Special, My Furry Protogen 3). The game files are not in the website files on GitHub:
// they live in the GAMEFILES KV store and are sent only to signed-in accounts with the
// "Special games" switch turned on in /dev (accounts.special_games), like the Buddies switch.
//
//   GET /api/special-games/<game>/manifest   size, sha256 and part sizes
//   GET /api/special-games/<game>/part/<n>   one part of the game archive
//
// To upload a new version: split the archive into parts of at most 24 MiB, then
//   npx wrangler kv key put "<game>/part0" --path part0 --binding GAMEFILES --remote
//   ...and the same for every part, then "<game>/manifest" with the new manifest.json.

const GAMES = new Set(['changed', 'changed-special', 'my-furry-protogen-3']);

export async function specialGameRoute(request, env, path, { requireUser, HttpError }) {
  const m = path.match(/^\/api\/special-games\/([a-z0-9-]+)\/(manifest|part\/(\d{1,3}))$/);
  if (!m || request.method !== 'GET') return null;
  const [, game, what, part] = m;
  if (!GAMES.has(game)) throw new HttpError(404, 'Not found');

  const { account } = await requireUser(request, env);
  if (!account.special_games) {
    throw new HttpError(403, 'Special games are not turned on for this account.');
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
