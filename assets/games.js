// WineDog games tab: list, search, favorites, recently played and the game player.
(() => {
  const $ = (id) => document.getElementById(id);
  const LS = {
    fav: 'wd_favorites',
    recent: 'wd_recent',
    muted: 'wd_muted',
  };
  const MAX_RECENT = 8;

  let games = [];
  let byPath = new Map();
  // Game folders: any folder in Games with a folder.txt in it (see update-games.ps1).
  // A game or folder inside one has "folder" set to that folder's path.
  let folders = [];
  let folderByPath = new Map();
  let openFolder = null;
  // Game categories (made in the WineDog Panel app, see worker/src/categories.js). A game can be in
  // several. Categories blocked for this person are left out, and so are their games.
  let categories = [];
  let activeCat = null;
  let hiddenPaths = new Set();
  // A game is hidden if its path, or a folder above it, is in the blocked list.
  const isHidden = (p) => { for (const h of hiddenPaths) if (p === h || p.startsWith(h + '/')) return true; return false; };

  // The service worker (sw.js) refuses to load blocked games' pages, even from a typed or shared address.
  async function tellServiceWorker(list) {
    if (!('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      (reg.active || navigator.serviceWorker.controller)?.postMessage({ wdBlocked: list });
    } catch {}
  }
  let current = null;
  let started = false;
  // True while a game is open but another tab is showing. The game keeps its page
  // (it is moved off screen, not closed), so going back to Games finds it as it was.
  let parked = false;
  let loading = null;

  // ---------------------------------------------------------------- storage

  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const favorites = () => read(LS.fav, []);
  const recents = () => read(LS.recent, []);
  const isMuted = () => read(LS.muted, false);

  // ---------------------------------------------------------------- helpers

  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const gameUrl = (g) => `/Games/${enc(g.path)}/index.html`;
  const iconUrl = (g) => (g.icon ? `/Games/${enc(g.path)}/${enc(g.icon)}` : null);

  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(e.dataset, v);
      else e[k] = v;
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3000);
  }

  // A plain letter tile for games without a picture.
  function initials(name) {
    const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
  }
  function hue(name) {
    let h = 0;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
    return h;
  }

  function thumb(g, cls = 'thumb') {
    const src = iconUrl(g);
    const fallback = () => el('div', { class: cls + ' letter', textContent: initials(g.name), style: `--h:${hue(g.name)}` });
    if (!src) return fallback();
    const img = el('img', { class: cls, src, alt: '', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
    return img;
  }

  // ---------------------------------------------------------------- list

  // How many games are in a folder, counting folders inside it.
  function folderSize(f) {
    return games.filter((g) => g.folder === f.path).length
      + folders.filter((c) => c.folder === f.path).reduce((n, c) => n + folderSize(c), 0);
  }

  const FOLDER_SVG = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

  // A game folder looks like a folder: a back with a tab, a couple of pages peeking out, and a
  // front with the folder's picture (or emoji, or letters) on it. Its color is set in WineDog Panel.
  function folderIcon(f) {
    const letters = () => el('span', { class: 'folder-icon letter', textContent: initials(f.name), style: `--h:${hue(f.name)}` });
    if (f.icon) {
      const img = el('img', { class: 'folder-icon', src: iconUrl(f), alt: '', loading: 'lazy', decoding: 'async' });
      img.addEventListener('error', () => img.replaceWith(f.emoji ? el('span', { class: 'folder-icon emoji', textContent: f.emoji }) : letters()), { once: true });
      return img;
    }
    if (f.emoji) return el('span', { class: 'folder-icon emoji', textContent: f.emoji });
    return letters();
  }

  function folderCard(f) {
    const n = folderSize(f);
    const count = el('span', { class: 'folder-count' });
    count.innerHTML = FOLDER_SVG;
    count.append(String(n));
    return el('a', { class: 'game folder', href: '#folder/' + enc(f.path), title: `${f.name} (${n} game${n === 1 ? '' : 's'})` },
      el('div', { class: 'folder-shape', style: f.color ? `--fc:${f.color}` : null },
        el('span', { class: 'folder-back' }),
        el('span', { class: 'folder-page' }),
        el('span', { class: 'folder-page two' }),
        el('span', { class: 'folder-front' }, folderIcon(f), count)),
      el('span', { class: 'game-name', textContent: f.name }),
    );
  }

  function card(g) {
    if (folderByPath.get(g.path) === g) return folderCard(g);
    const fav = favorites().includes(g.path);
    return el('a', { class: 'game', href: '#play/' + enc(g.path), title: g.name },
      thumb(g),
      el('span', { class: 'game-name', textContent: g.name }),
      fav ? el('span', { class: 'game-star', textContent: '★', title: 'Favorite' }) : null,
      g.vr ? el('span', { class: 'game-vr', textContent: 'VR', title: 'VR game' }) : null,
    );
  }

  function fill(grid, list) {
    grid.replaceChildren(...list.map(card));
  }

  function normalize(s) {
    return s.toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function renderList() {
    const q = normalize($('search').value);
    const searching = q.length > 0;
    const favs = favorites().map((p) => byPath.get(p)).filter(Boolean);
    const recent = recents().map((p) => byPath.get(p)).filter(Boolean);

    $('fav-section').hidden = searching || favs.length === 0;
    $('recent-section').hidden = searching || recent.length === 0;
    if (!searching) {
      fill($('fav-grid'), favs);
      fill($('recent-grid'), recent);
    }

    const f = openFolder;
    const inside = (x) => !f || x.folder === f.path || (x.folder || '').startsWith(f.path + '/');
    const here = (x) => (f ? x.folder === f.path : !x.folder);
    const match = (x) => normalize(x.name).includes(q) || normalize(x.path).includes(q);
    renderCats();
    const cat = activeCat ? categories.find((c) => c.id === activeCat) : null;
    const inCat = cat ? new Set(cat.games) : null;
    // Folders first, then games. Searching looks inside every folder (or the open one).
    // A picked category, like searching, lists its games from every folder.
    const shown = cat
      ? games.filter((x) => inCat.has(x.path) && inside(x) && (!searching || match(x)))
      : searching
      ? [...folders.filter((x) => inside(x) && match(x)), ...games.filter((x) => inside(x) && match(x))]
      : [...folders.filter(here), ...games.filter(here)];

    $('view-games').classList.toggle('in-folder', !!f);
    $('folder-back').hidden = !f;
    if (f) $('folder-back').href = f.folder ? '#folder/' + enc(f.folder) : '#games';
    // Inside a folder in a folder, the title shows the way there: "Outer / Inner".
    const trail = [];
    for (let x = f; x; x = x.folder ? folderByPath.get(x.folder) : null) trail.unshift(x.name);
    $('all-title').textContent = searching ? `Results (${shown.length})` : cat ? `${cat.emoji ? cat.emoji + ' ' : ''}${cat.name} (${shown.length})` : f ? trail.join(' / ') : 'All games';
    $('search').placeholder = f ? `Search ${f.name}` : 'Search games';
    fill($('all-grid'), shown);
    $('no-results').hidden = shown.length > 0;
    $('game-count').textContent = games.length ? `· ${games.length}` : '';
  }

  // The category chips above the games list. Only categories with a game this person can see show.
  function renderCats() {
    const box = $('cat-chips');
    if (!box) return;
    const list = categories.filter((c) => c.games.some((p) => byPath.has(p)));
    if (activeCat && !list.some((c) => c.id === activeCat)) activeCat = null;
    box.hidden = list.length === 0;
    const chip = (id, label) => el('button', {
      type: 'button', class: 'cat-chip' + (activeCat === id ? ' on' : ''), textContent: label,
      onclick: () => { activeCat = activeCat === id || id === null ? null : id; renderList(); },
    });
    box.replaceChildren(chip(null, 'All'), ...list.map((c) => chip(c.id, (c.emoji ? c.emoji + ' ' : '') + c.name)));
  }

  function loadCategories() {
    if (!window.WDApi) return Promise.resolve({ categories: [], hidden: [] });
    return window.WDApi('/api/categories').catch(() => ({ categories: [], hidden: [] }));
  }

  async function loadGames() {
    if (loading) return loading;
    const cats = loadCategories();
    loading = fetch('/Games/games.json', { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : { games: [] }))
      .then(async (data) => {
        const catData = await cats;
        const hidden = new Set(catData?.hidden || []);
        hiddenPaths = hidden;
        tellServiceWorker([...hidden]);
        categories = Array.isArray(catData?.categories) ? catData.categories : [];
        // A place in the list set by dragging in WineDog Panel ("order") comes first, then the name.
        const byName = (a, b) => ((a.order ?? 1e9) - (b.order ?? 1e9)) || a.name.localeCompare(b.name, undefined, { numeric: true });
        // Games marked "special" (a special.txt in their folder) only show for accounts with the
        // Special games switch on in /dev. Their files are protected by the Worker too; this just keeps the tile out of everyone else's list.
        const allowed = (g) => (!g.special || !!window.WDAccount?.specialGames) && !hidden.has(g.path);
        games = (data.games || []).filter(allowed).sort(byName);
        byPath = new Map(games.map((g) => [g.path, g]));
        folders = (data.folders || []).slice().sort(byName);
        folderByPath = new Map(folders.map((f) => [f.path, f]));
        // A folder whose games are all blocked for this person isn't shown either.
        if (hidden.size) {
          folders = folders.filter((f) => folderSize(f) > 0);
          folderByPath = new Map(folders.map((f) => [f.path, f]));
        }
      })
      .catch(() => { games = []; byPath = new Map(); folders = []; folderByPath = new Map(); categories = []; });
    return loading;
  }

  // ---------------------------------------------------------------- play time
  // Counts time while a game is open and the page is visible, and saves it to the
  // account about once a minute (see /api/stats/play on the Worker).

  const track = { game: null, unsent: 0, lastTick: 0, timer: null, flushTimer: null };

  function tick() {
    const now = Date.now();
    if (track.game && !parked && track.lastTick && document.visibilityState === 'visible') {
      track.unsent += Math.min(now - track.lastTick, 20000) / 1000;
    }
    track.lastTick = now;
  }

  function sendPlay(body, keepalive) {
    if (!window.WDApi) return;
    window.WDApi('/api/stats/play', { method: 'POST', body: JSON.stringify(body), keepalive }).catch(() => {});
  }

  function flushPlay(keepalive = false) {
    tick();
    const g = track.game;
    const secs = Math.floor(track.unsent);
    if (!g || secs < 1) return;
    track.unsent -= secs;
    // The server takes at most 120 seconds per update, so split bigger amounts.
    for (let left = secs; left > 0; left -= 120) sendPlay({ path: g.path, name: g.name, seconds: Math.min(120, left) }, keepalive);
  }

  function startTracking(g) {
    stopTracking();
    track.game = g;
    track.unsent = 0;
    track.lastTick = Date.now();
    sendPlay({ path: g.path, name: g.name, start: true });
    track.timer = setInterval(tick, 5000);
    track.flushTimer = setInterval(() => flushPlay(), 60000);
  }

  function stopTracking(keepalive = false) {
    if (!track.game) return;
    flushPlay(keepalive);
    sendPlay({ path: track.game.path, name: track.game.name, stop: true }, keepalive);
    clearInterval(track.timer);
    clearInterval(track.flushTimer);
    track.game = null;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPlay(true);
    else track.lastTick = Date.now();
  });
  window.addEventListener('pagehide', () => flushPlay(true));

  // ---------------------------------------------------------------- player

  function sendMute() {
    // A game left open on another tab is kept quiet until you come back to it.
    const muted = isMuted() || parked;
    window.__wdMuted = muted;
    $('btn-mute').classList.toggle('on', isMuted());
    $('btn-mute').title = isMuted() ? 'Unmute' : 'Mute';
    const frame = $('game-frame');
    try { frame.contentWindow?.postMessage({ __wdMute: muted }, location.origin); } catch {}
    // Fallback for pages the helper script didn't reach.
    try {
      frame.contentDocument?.querySelectorAll('audio,video').forEach((m) => { m.muted = muted; });
    } catch {}
  }

  function updateFavButton() {
    const on = current && favorites().includes(current.path);
    $('btn-fav').classList.toggle('on', !!on);
    $('btn-fav').title = on ? 'Remove from favorites' : 'Add to favorites';
  }

  async function swReady() {
    if (!('serviceWorker' in navigator)) return;
    await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 1500))]);
  }

  async function play(g) {
    // On a VR headset, VR games open on their own (not inside the player) so they can start VR.
    if (g.vr && window.WDVR?.active) { window.WDVR.launchVRGame(g, { replace: true }); return; }
    current = g;
    $('player-title').textContent = g.name;
    // The back button returns to the folder the game is in.
    $('player-back').href = g.folder && folderByPath.has(g.folder) ? '#folder/' + enc(g.folder) : '#games';
    const icon = $('player-icon');
    const src = iconUrl(g);
    icon.hidden = !src;
    if (src) icon.src = src;
    window.WDSettings.setTitle(g.name + ' · WineDog');
    updateFavButton();
    sendMute();
    write(LS.recent, [g.path, ...recents().filter((p) => p !== g.path)].slice(0, MAX_RECENT));
    await swReady();
    if (current !== g) return; // user moved on while waiting
    const frame = $('game-frame');
    // "Fill screen" games (set in WineDog Panel) hide the Unity page around the game: see game-hook.js.
    frame.dataset.wdFill = g.fill ? '1' : '';
    frame.src = gameUrl(g);
    frame.focus();
    startTracking(g);
  }

  // Moves the open game off screen (same size, still loaded) when another tab is shown.
  function park() {
    if (!current || parked) return;
    const v = $('view-player');
    const r = v.getBoundingClientRect();
    if (r.width && r.height) {
      v.style.width = r.width + 'px';
      v.style.height = r.height + 'px';
    }
    flushPlay();
    parked = true;
    v.classList.add('parked');
    try { $('game-frame').blur(); } catch {}
    sendMute();
    document.querySelector('.rail .tab[data-tab="games"]')?.classList.add('has-game');
    window.WDSettings.setTitle('WineDog');
  }

  function unpark() {
    if (!parked) return;
    const v = $('view-player');
    parked = false;
    v.classList.remove('parked');
    v.style.width = '';
    v.style.height = '';
    track.lastTick = Date.now();
    sendMute();
    document.querySelector('.rail .tab[data-tab="games"]')?.classList.remove('has-game');
    if (current) {
      window.WDSettings.setTitle(current.name + ' · WineDog');
      $('game-frame').focus();
    }
  }

  function stopGame() {
    unpark();
    stopTracking();
    current = null;
    const frame = $('game-frame');
    if (frame.getAttribute('src')) frame.src = 'about:blank';
    window.WDSettings.setTitle('WineDog');
  }

  // Opens the game in a separate blank window, so the address bar shows about:blank.
  function popOut() {
    if (!current) return;
    const g = current;
    const w = window.open('about:blank', '_blank');
    if (!w) { toast('Your browser blocked the pop-up. Allow pop-ups for this site and try again.'); return; }
    const d = w.document;
    const look = window.WDSettings.get();
    d.title = look.tabTitle || g.name;
    const link = d.createElement('link');
    link.rel = 'icon';
    link.href = look.tabIcon || (iconUrl(g) ? location.origin + iconUrl(g) : location.origin + '/assets/favicon-32.png');
    d.head.append(link);
    d.body.style.cssText = 'margin:0;height:100vh;background:#000;overflow:hidden';
    const f = d.createElement('iframe');
    f.src = location.origin + gameUrl(g);
    f.allow = 'fullscreen; autoplay; gamepad; clipboard-read; clipboard-write; xr-spatial-tracking';
    f.allowFullscreen = true;
    f.style.cssText = 'border:0;width:100%;height:100%;display:block';
    if (g.fill) f.dataset.wdFill = '1';
    d.body.append(f);
    f.focus();
    // Stop it here so it isn't playing twice.
    location.hash = '#games';
  }

  function fullscreen() {
    const wrap = $('frame-wrap');
    const req = wrap.requestFullscreen || wrap.webkitRequestFullscreen;
    if (req) req.call(wrap).catch?.(() => toast('Fullscreen is not available here.'));
    else toast('Fullscreen is not available here.');
  }

  // ---------------------------------------------------------------- routing

  function show(view) {
    if (view === 'view-player') unpark();
    else if (current && !$('view-player').hidden) park();
    for (const id of ['view-home', 'view-games', 'view-player', 'view-settings', 'view-videos', 'view-maps', 'view-requests', 'view-stats', 'view-chat', 'view-alerts', 'view-draw']) $(id).hidden = id !== view;
    // Views added by other scripts (marked data-extra) are hidden the same way.
    document.querySelectorAll('.view[data-extra]').forEach((v) => { v.hidden = v.id !== view; });
    if (parked) $('view-player').hidden = false; // kept alive off screen, see park()
    const tab = { 'view-home': 'home', 'view-settings': 'settings', 'view-videos': 'videos', 'view-maps': 'maps', 'view-requests': 'requests', 'view-stats': 'profile', 'view-chat': 'chat', 'view-alerts': 'alerts', 'view-draw': 'draw' }[view] || ($(view)?.hasAttribute('data-extra') ? ($(view).dataset.tab || '') : 'games');
    if (view !== 'view-videos') (window.WDVideos?.hide || window.WDVideos?.pause)?.();
    if (view !== 'view-draw') window.WDDraw?.hide?.();
    document.querySelectorAll('.rail .tab[data-tab]').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  }

  async function route() {
    if (!started) return;
    const h = decodeURIComponent(location.hash.slice(1));
    if (h.startsWith('play/')) {
      await loadGames();
      const g = byPath.get(h.slice(5));
      if (g) {
        show('view-player');
        if (current !== g) play(g);
        return;
      }
      location.replace('#games');
      return;
    }
    // Going to the games list closes the game. Any other tab only parks it (see show()).
    if (h === 'games' || h.startsWith('folder/')) stopGame();
    if (h !== 'games') window.WDPeople?.hidePlayers();
    if (!h.startsWith('chat')) window.WDChat?.hide();
    if (h === 'draw') {
      show('view-draw');
      window.WDDraw?.show?.();
    } else if (h === 'maps') {
      show('view-maps');
      window.WDMaps?.show();
    } else if (h === 'videos' || h.startsWith('videos/')) {
      show('view-videos');
      window.WDVideos?.show();
    } else if (h === 'requests') {
      show('view-requests');
      window.WDRequests?.show();
    } else if (h === 'chat' || h.startsWith('chat/')) {
      show('view-chat');
      window.WDChat?.show(h.startsWith('chat/') ? Number(h.slice(5)) : null);
    } else if (h === 'alerts') {
      show('view-alerts');
      window.WDAlerts?.show();
    } else if (h === 'profile' || h === 'stats') {
      show('view-stats');
      window.WDStats?.show();
    } else if (h === 'settings') {
      show('view-settings');
      window.WDSettingsPage?.render();
    } else if (h === 'games' || h.startsWith('folder/')) {
      show('view-games');
      await loadGames();
      const f = h.startsWith('folder/') ? folderByPath.get(h.slice(7)) : null;
      if (h.startsWith('folder/') && !f) { location.replace('#games'); return; }
      if (f !== openFolder) { openFolder = f; $('search').value = ''; window.scrollTo(0, 0); }
      renderList();
      if (f) window.WDPeople?.hidePlayers();
      else window.WDPeople?.showPlayers();
    } else if (window.WDExtraViews?.[h]) {
      const v = window.WDExtraViews[h];
      show(v.id);
      v.show?.();
    } else {
      show('view-home');
    }
  }

  // ---------------------------------------------------------------- events

  $('search').addEventListener('input', renderList);
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = $('all-grid').querySelector('a.game');
      if (first) location.hash = first.getAttribute('href');
    } else if (e.key === 'Escape') {
      if (!$('search').value && openFolder) { location.hash = $('folder-back').getAttribute('href'); return; }
      $('search').value = '';
      renderList();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !$('view-games').hidden && document.activeElement !== $('search')) {
      e.preventDefault();
      $('search').focus();
    }
  });

  $('random').addEventListener('click', async () => {
    await loadGames();
    if (!games.length) return;
    // Inside a folder, pick from that folder's games.
    const f = openFolder && !$('view-games').hidden ? openFolder.path : null;
    let from = f ? games.filter((g) => g.folder === f || (g.folder || '').startsWith(f + '/')) : games;
    const cat = activeCat && !$('view-games').hidden ? categories.find((c) => c.id === activeCat) : null;
    if (cat) from = from.filter((g) => cat.games.includes(g.path));
    if (!from.length) return;
    const pool = from.length > 1 && current ? from.filter((g) => g !== current) : from;
    const g = pool[Math.floor(Math.random() * pool.length)];
    location.hash = '#play/' + enc(g.path);
  });

  $('btn-fav').addEventListener('click', () => {
    if (!current) return;
    const f = favorites();
    const on = f.includes(current.path);
    write(LS.fav, on ? f.filter((p) => p !== current.path) : [...f, current.path]);
    updateFavButton();
    toast(on ? 'Removed from favorites' : 'Added to favorites');
  });

  $('btn-reload').addEventListener('click', () => {
    if (!current) return;
    const frame = $('game-frame');
    try { frame.contentWindow.location.reload(); } catch { frame.src = gameUrl(current); }
  });

  $('btn-mute').addEventListener('click', () => {
    write(LS.muted, !isMuted());
    sendMute();
    toast(isMuted() ? 'Sound off' : 'Sound on');
  });

  $('btn-popout').addEventListener('click', popOut);
  $('btn-fullscreen').addEventListener('click', fullscreen);

  // Re-send the mute state whenever a game (re)loads.
  $('game-frame').addEventListener('load', sendMute);
  // Before the service worker is running, the game page has no helper script yet. A "Fill screen"
  // game gets it added here so it still fills the player.
  $('game-frame').addEventListener('load', () => {
    const frame = $('game-frame');
    try {
      const w = frame.contentWindow;
      if (frame.dataset.wdFill === '1' && w && !w.__wdHook && w.location.origin === location.origin) {
        const s = w.document.createElement('script');
        s.src = '/assets/game-hook.js';
        w.document.head.append(s);
      }
    } catch {}
  });

  window.addEventListener('hashchange', route);

  // With a game left open on another tab, the Games tab goes back to that game.
  document.addEventListener('click', (e) => {
    const t = e.target.closest?.('.rail .tab[data-tab="games"]');
    if (!t || !parked || !current || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    location.hash = '#play/' + enc(current.path);
  });

  // ---------------------------------------------------------------- public

  window.WineDogGames = {
    start() {
      started = true;
      window.__wdMuted = isMuted();
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
      }
      loadGames();
      route();
    },
    // Used by people.js so blocked games don't show in Playing now or on person cards.
    isHidden: (p) => !!p && isHidden(p),
    // Used by vr.js: the games this person can see, the open game, and closing it.
    list: async () => { await loadGames(); return games.slice(); },
    current: () => current,
    close: stopGame,
    url: gameUrl,
    icon: iconUrl,
    stop() {
      started = false;
      hiddenPaths = new Set();
      tellServiceWorker([]);
      stopGame();
      window.WDVideos?.pause();
      if (location.hash) history.replaceState(null, '', location.pathname);
    },
  };
})();
