// Radio tab: live radio stations from around the world, on a map and in lists.
// Station info comes from the free community Radio Browser directory (radio-browser.info);
// the audio streams straight from each station. Only https streams are listed, because
// browsers block http audio on an https site.
(() => {
  const M = window.WDMedia;
  const { esc, read, write } = M;
  const LS = { favs: 'wd_radio_favs', recent: 'wd_radio_recent', vol: 'wd_radio_vol', last: 'wd_radio_last', pane: 'wd_radio_pane' };
  const SERVERS = ['de1', 'de2', 'fi1', 'nl1'].map((s) => `https://${s}.api.radio-browser.info`).sort(() => Math.random() - 0.5);
  const GENRES = ['pop', 'rock', 'hip hop', 'jazz', 'classical', 'electronic', 'lofi', 'country', 'news', 'talk', 'oldies', 'chill', 'dance', 'latin', 'kpop', 'anime'];
  const view = M.addTab({ id: 'radio', label: 'Radio', after: 'weather' });

  view.innerHTML = `
    <div class="radio-wrap">
      <header class="games-head">
        <h1>Radio</h1>
        <form class="vid-form" id="rd-form" autocomplete="off">
          <div class="search">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="rd-q" type="search" placeholder="Search stations" spellcheck="false">
          </div>
          <select id="rd-country" title="Country"><option value="">All countries</option></select>
        </form>
      </header>
      <div class="rd-genres" id="rd-genres">${GENRES.map((g) => `<button type="button" class="wx-chip" data-g="${g}">${g}</button>`).join('')}</div>
      <div class="rd-layout">
        <div class="rd-map-col">
          <div class="rd-map" id="rd-map"><div class="wx-map-msg" id="rd-map-msg">Loading map…</div></div>
          <p class="muted small" id="rd-map-note">Each dot is a station. Tap one to listen.</p>
        </div>
        <aside class="rd-side">
          <div class="seg" id="rd-pane">
            <button type="button" data-v="list">Stations</button><button type="button" data-v="favs">Favorites</button><button type="button" data-v="recent">Recent</button>
          </div>
          <h2 id="rd-list-title">Popular now</h2>
          <div class="rd-list" id="rd-list"><p class="muted small">Loading stations…</p></div>
        </aside>
      </div>
    </div>
    <div class="rd-now" id="rd-now" hidden>
      <img id="rd-now-img" alt="">
      <div class="rd-now-text">
        <div class="rd-now-name" id="rd-now-name"></div>
        <div class="muted small" id="rd-now-sub"></div>
      </div>
      <div class="rd-eq" id="rd-eq"><i></i><i></i><i></i><i></i></div>
      <button class="iconbtn" type="button" id="rd-fav" title="Favorite"><svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg></button>
      <button class="iconbtn rd-play" type="button" id="rd-toggle" title="Play"></button>
      <input type="range" id="rd-vol" min="0" max="1" step="0.01" title="Volume">
      <button class="iconbtn" type="button" id="rd-site" title="Station website"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></button>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg>';
  const PAUSE = '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>';
  const LOADING = '<svg viewBox="0 0 24 24" class="spin"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
  const audio = new Audio();
  audio.preload = 'none';
  audio.volume = read(LS.vol, 0.8);
  let current = null;
  let list = [];
  let mapStations = [];
  let map = null, dots = null, dotById = new Map(), hl = null;
  let pane = read(LS.pane, 'list');
  let started = false;
  const canHls = !!audio.canPlayType('application/vnd.apple.mpegurl');

  // ---------------------------------------------------------------- directory

  async function rb(path) {
    let err;
    for (const s of SERVERS) {
      try {
        const r = await fetch(s + path);
        if (r.ok) return await r.json();
        err = new Error('Radio directory error ' + r.status);
      } catch (e) { err = e; }
      SERVERS.push(SERVERS.shift()); // try the next server first next time
    }
    throw err || new Error('Radio directory is not reachable');
  }
  const slim = (s) => ({
    id: s.stationuuid, name: (s.name || '').trim() || 'Unnamed station', url: s.url_resolved || s.url,
    icon: s.favicon || '', home: s.homepage || '', cc: s.countrycode || '', country: s.country || '',
    tags: (s.tags || '').split(',').filter(Boolean).slice(0, 3), br: s.bitrate || 0, codec: s.codec || '',
    lat: s.geo_lat, lon: s.geo_long, hls: !!s.hls,
  });
  const playable = (s) => s.url && s.url.startsWith('https:') && (!s.hls || canHls);
  async function search(params) {
    const q = new URLSearchParams({ hidebroken: 'true', is_https: 'true', order: 'clickcount', reverse: 'true', limit: '80', ...params });
    return (await rb('/json/stations/search?' + q)).map(slim).filter(playable);
  }

  const flag = (cc) => (cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : '');

  // ---------------------------------------------------------------- lists

  let listTitle = 'Popular now';
  let listQuery = {};
  async function loadList(params, title) {
    listQuery = params; listTitle = title;
    setPane('list');
    $('rd-list').innerHTML = '<p class="muted small">Loading stations…</p>';
    try {
      const res = await search(params);
      if (listQuery !== params) return;
      list = res;
      renderList();
    } catch (e) {
      $('rd-list').innerHTML = `<p class="error">${esc(e.message)}</p>`;
    }
  }

  function setPane(p) {
    pane = p;
    write(LS.pane, p);
    document.querySelectorAll('#rd-pane button').forEach((b) => b.classList.toggle('on', b.dataset.v === p));
    renderList();
  }
  $('rd-pane').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) setPane(b.dataset.v); });

  function renderList() {
    const items = pane === 'favs' ? read(LS.favs, []) : pane === 'recent' ? read(LS.recent, []) : list;
    $('rd-list-title').textContent = pane === 'favs' ? 'Favorites' : pane === 'recent' ? 'Recently played' : listTitle;
    if (!items.length) {
      $('rd-list').innerHTML = `<p class="muted small">${pane === 'favs' ? 'Tap the star on a station to keep it here.' : pane === 'recent' ? 'Stations you play show up here.' : 'No stations found.'}</p>`;
      return;
    }
    const favs = new Set(read(LS.favs, []).map((s) => s.id));
    $('rd-list').innerHTML = items.map((s, i) => `
      <div class="rd-item${current?.id === s.id ? ' on' : ''}" data-i="${i}">
        <div class="rd-logo">${s.icon ? `<img src="${esc(s.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<span>${esc(s.name.slice(0, 1).toUpperCase())}</span></div>
        <div class="rd-meta">
          <div class="rd-name">${esc(s.name)}</div>
          <div class="muted small">${flag(s.cc)} ${esc(s.country || s.cc)}${s.tags.length ? ' · ' + esc(s.tags.join(', ')) : ''}</div>
        </div>
        <button type="button" class="linkbtn rd-star${favs.has(s.id) ? ' on' : ''}" data-fav="${i}" title="Favorite">★</button>
      </div>`).join('');
    $('rd-list').dataset.src = pane;
  }
  $('rd-list').addEventListener('click', (e) => {
    const items = pane === 'favs' ? read(LS.favs, []) : pane === 'recent' ? read(LS.recent, []) : list;
    const f = e.target.closest('[data-fav]');
    if (f) { toggleFav(items[f.dataset.fav]); return; }
    const row = e.target.closest('.rd-item');
    if (row) play(items[row.dataset.i]);
  });

  function toggleFav(s) {
    if (!s) return;
    let favs = read(LS.favs, []);
    if (favs.some((f) => f.id === s.id)) favs = favs.filter((f) => f.id !== s.id);
    else favs.unshift(s);
    write(LS.favs, favs.slice(0, 100));
    renderList();
    renderNow();
  }

  $('rd-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('rd-q').value.trim();
    const cc = $('rd-country').value;
    document.querySelectorAll('#rd-genres .wx-chip').forEach((b) => b.classList.remove('on'));
    if (q) loadList({ name: q, ...(cc ? { countrycode: cc } : {}) }, `Results for "${q}"`);
    else loadList(cc ? { countrycode: cc } : {}, cc ? `Popular in ${$('rd-country').selectedOptions[0].dataset.name}` : 'Popular now');
  });
  $('rd-country').addEventListener('change', () => $('rd-form').requestSubmit());
  $('rd-genres').addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    const on = !b.classList.contains('on');
    document.querySelectorAll('#rd-genres .wx-chip').forEach((x) => x.classList.toggle('on', x === b && on));
    const cc = $('rd-country').value;
    if (!on) { $('rd-form').requestSubmit(); return; }
    loadList({ tag: b.dataset.g, ...(cc ? { countrycode: cc } : {}) }, `${b.dataset.g[0].toUpperCase() + b.dataset.g.slice(1)} stations`);
  });

  async function loadCountries() {
    try {
      const cs = await rb('/json/countries?order=stationcount&reverse=true&hidebroken=true');
      const opts = cs.filter((c) => c.iso_3166_1 && c.stationcount > 4)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => `<option value="${esc(c.iso_3166_1)}" data-name="${esc(c.name)}">${flag(c.iso_3166_1)} ${esc(c.name)}</option>`).join('');
      $('rd-country').insertAdjacentHTML('beforeend', opts);
    } catch {}
  }

  // ---------------------------------------------------------------- playing

  function play(s) {
    if (!s) return;
    if (current?.id === s.id && !audio.paused) return;
    current = s;
    write(LS.last, s);
    let recent = read(LS.recent, []).filter((r) => r.id !== s.id);
    recent.unshift(s);
    write(LS.recent, recent.slice(0, 30));
    M.claimAudio('radio');
    audio.src = s.url;
    state('loading');
    audio.play().catch(() => {});
    renderNow();
    renderList();
    highlight();
    rb('/json/url/' + s.id).catch(() => {}); // counts the listen, as Radio Browser asks apps to
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: s.name, artist: [s.country, ...s.tags].filter(Boolean).join(' · '), artwork: s.icon ? [{ src: s.icon }] : [] });
    }
  }
  function stop() {
    audio.pause();
    state('paused');
  }
  M.onAudioClaim('radio', () => { if (!audio.paused) stop(); });

  function state(st) {
    $('rd-toggle').innerHTML = st === 'playing' ? PAUSE : st === 'loading' ? LOADING : PLAY;
    $('rd-toggle').title = st === 'playing' ? 'Pause' : 'Play';
    $('rd-eq').classList.toggle('on', st === 'playing');
    M.setPlaying('radio', st === 'playing');
  }
  audio.addEventListener('playing', () => state('playing'));
  audio.addEventListener('waiting', () => state('loading'));
  audio.addEventListener('pause', () => state('paused'));
  audio.addEventListener('error', () => {
    if (!current) return;
    state('paused');
    M.toast(`${current.name} isn't working right now. Try another station.`);
  });

  function renderNow() {
    if (!current) return;
    $('rd-now').hidden = false;
    view.classList.add('has-now');
    const img = $('rd-now-img');
    img.hidden = !current.icon;
    if (current.icon) img.src = current.icon;
    img.onerror = () => { img.hidden = true; };
    $('rd-now-name').textContent = current.name;
    $('rd-now-sub').textContent = [flag(current.cc) + ' ' + (current.country || current.cc), current.tags.join(', '), current.br ? current.br + ' kbps' : ''].filter((x) => x.trim()).join(' · ');
    $('rd-fav').classList.toggle('on', read(LS.favs, []).some((f) => f.id === current.id));
    $('rd-site').hidden = !current.home;
  }
  $('rd-toggle').addEventListener('click', () => {
    if (!current) return;
    if (audio.paused) {
      M.claimAudio('radio');
      // Reload the live stream so it starts at "now", not where it was paused.
      audio.src = current.url;
      state('loading');
      audio.play().catch(() => state('paused'));
    } else stop();
  });
  $('rd-fav').addEventListener('click', () => toggleFav(current));
  $('rd-site').addEventListener('click', () => current?.home && window.open(current.home, '_blank', 'noopener'));
  $('rd-vol').value = audio.volume;
  $('rd-vol').addEventListener('input', (e) => { audio.volume = +e.target.value; write(LS.vol, audio.volume); });
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler?.('pause', () => { if (!audio.paused) stop(); });
  }

  // ---------------------------------------------------------------- map

  async function initMap() {
    let L;
    try { L = await M.loadLeaflet(); } catch (e) { $('rd-map-msg').textContent = e.message; return; }
    $('rd-map-msg').remove();
    map = L.map('rd-map', { worldCopyJump: true, minZoom: 2, preferCanvas: true }).setView([30, 10], 2);
    M.baseTiles(L).addTo(map);
    new ResizeObserver(() => map.invalidateSize()).observe($('rd-map'));
    try {
      const res = await rb('/json/stations/search?' + new URLSearchParams({ hidebroken: 'true', is_https: 'true', has_geo_info: 'true', order: 'clickcount', reverse: 'true', limit: '3000' }));
      mapStations = res.map(slim).filter((s) => playable(s) && s.lat != null && s.lon != null);
    } catch {
      $('rd-map-note').textContent = "Couldn't load stations for the map. The lists still work.";
      return;
    }
    const renderer = L.canvas({ padding: 0.3 });
    dots = L.layerGroup().addTo(map);
    for (const s of mapStations) {
      const d = L.circleMarker([s.lat, s.lon], { renderer, radius: 3.5, weight: 0, fillOpacity: 0.85, fillColor: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7cf' });
      d.bindTooltip(`${flag(s.cc)} ${esc(s.name)}`, { direction: 'top', offset: [0, -4] });
      d.on('click', () => { play(s); nearby(s); });
      d.addTo(dots);
      dotById.set(s.id, d);
    }
    $('rd-map-note').textContent = `${mapStations.length.toLocaleString()} stations on the map. Tap a dot to listen.`;
    highlight();
  }

  function highlight() {
    if (!map || !current) return;
    const L = window.L;
    if (hl) map.removeLayer(hl);
    if (current.lat == null) return;
    hl = L.marker([current.lat, current.lon], { icon: L.divIcon({ className: 'rd-pulse', html: '<i></i>', iconSize: [22, 22] }), interactive: false }).addTo(map);
    if (!map.getBounds().pad(-0.1).contains([current.lat, current.lon])) map.panTo([current.lat, current.lon]);
  }

  // Stations closest to the one tapped on the map.
  function nearby(s) {
    const d = (a) => (a.lat - s.lat) ** 2 + ((a.lon - s.lon) * Math.cos((s.lat * Math.PI) / 180)) ** 2;
    list = mapStations.filter((x) => x.id !== s.id).sort((a, b) => d(a) - d(b)).slice(0, 40);
    list.unshift(s);
    listQuery = {};
    listTitle = `Near ${s.name}`;
    setPane('list');
  }

  // ---------------------------------------------------------------- tab

  M.register('radio', {
    show() {
      if (started) { map?.invalidateSize(); return; }
      started = true;
      const saved = pane;
      loadCountries();
      loadList({}, 'Popular now');
      setPane(saved);
      initMap();
      const last = read(LS.last, null);
      if (last) { current = last; renderNow(); state('paused'); }
    },
  });
})();
