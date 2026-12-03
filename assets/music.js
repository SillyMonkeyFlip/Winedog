// Music tab: search any song, artist or album and play it.
// Song info and 30-second previews come from Apple's free iTunes Search API.
// Full songs play through YouTube's official embedded player: the WineDog Worker
// (/api/music/yt) finds the song's YouTube video, and nothing is downloaded or re-hosted.
(() => {
  const M = window.WDMedia;
  const { esc, read, write } = M;
  const LS = { liked: 'wd_mu_liked', recent: 'wd_mu_recent', vol: 'wd_mu_vol', mode: 'wd_mu_mode', last: 'wd_mu_last', shuffle: 'wd_mu_shuffle', repeat: 'wd_mu_repeat' };
  const view = M.addTab({ id: 'music', label: 'Music', after: 'radio' });

  view.innerHTML = `
    <div class="mu-wrap">
      <header class="games-head">
        <h1>Music</h1>
        <form class="vid-form" id="mu-form" autocomplete="off">
          <div class="search">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="mu-q" type="search" placeholder="Search songs, artists or albums" spellcheck="false">
          </div>
          <button type="submit" class="primary small">Search</button>
        </form>
      </header>
      <div class="mu-layout">
        <section class="mu-stage" id="mu-stage">
          <div class="mu-backdrop" id="mu-backdrop"></div>
          <div class="mu-stage-in">
            <div class="mu-media" id="mu-media">
              <img id="mu-art" alt="" hidden>
              <div class="mu-yt-box" id="mu-yt-box" hidden><div id="mu-yt"></div></div>
              <div class="mu-empty" id="mu-empty"><svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg><span>Pick a song to start</span></div>
            </div>
            <div class="mu-info">
              <div class="mu-title" id="mu-title"></div>
              <div class="mu-artist" id="mu-artist"></div>
              <div class="mu-badge" id="mu-badge" hidden></div>
            </div>
            <div class="mu-seek">
              <span id="mu-cur">0:00</span>
              <input type="range" id="mu-pos" min="0" max="1000" value="0">
              <span id="mu-dur">0:00</span>
            </div>
            <div class="mu-controls">
              <button class="iconbtn" type="button" id="mu-shuffle" title="Shuffle"><svg viewBox="0 0 24 24"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg></button>
              <button class="iconbtn" type="button" id="mu-prev" title="Previous"><svg viewBox="0 0 24 24"><path d="M19 20 9 12l10-8zM5 5v14"/></svg></button>
              <button class="iconbtn mu-big" type="button" id="mu-toggle" title="Play"></button>
              <button class="iconbtn" type="button" id="mu-next" title="Next"><svg viewBox="0 0 24 24"><path d="m5 4 10 8-10 8zM19 5v14"/></svg></button>
              <button class="iconbtn" type="button" id="mu-repeat" title="Repeat"><svg viewBox="0 0 24 24"><path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/></svg></button>
            </div>
            <div class="mu-extra">
              <button class="iconbtn" type="button" id="mu-like" title="Like"><svg viewBox="0 0 24 24"><path d="M20.8 8.6a5 5 0 0 0-8.8-3.2 5 5 0 0 0-8.8 3.2c0 5.4 8.8 10.9 8.8 10.9s8.8-5.5 8.8-10.9z"/></svg></button>
              <svg viewBox="0 0 24 24" class="mu-vol-ico"><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7"/></svg>
              <input type="range" id="mu-vol" min="0" max="100" title="Volume">
              <div class="seg" id="mu-mode" title="Full songs play from YouTube. Previews are 30 seconds from iTunes.">
                <button type="button" data-v="full">Full songs</button><button type="button" data-v="preview">Previews</button>
              </div>
            </div>
          </div>
        </section>
        <section class="mu-side">
          <div class="seg" id="mu-pane"><button type="button" data-v="list">Songs</button><button type="button" data-v="liked">Liked</button><button type="button" data-v="recent">Recent</button></div>
          <h2 id="mu-list-title">Top songs</h2>
          <div class="mu-list" id="mu-list"><p class="muted small">Loading…</p></div>
        </section>
      </div>
      <p class="muted small mu-credit">Song search by Apple iTunes. Full songs play through YouTube's own player.</p>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg>';
  const PAUSE = '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>';
  const LOADING = '<svg viewBox="0 0 24 24" class="spin"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
  const country = (navigator.language.split('-')[1] || 'us').toLowerCase();

  let list = [];           // songs in the current list (search, album, artist, chart)
  let listTitle = 'Top songs';
  let pane = 'list';
  let queue = [];          // what Next/Previous walk through: the list the song was picked from
  let qi = -1;
  let current = null;
  let mode = read(LS.mode, 'full');
  let shuffle = read(LS.shuffle, false);
  let repeat = read(LS.repeat, false);
  let vol = read(LS.vol, 80);
  let using = null;        // 'yt' or 'audio': what's playing the current song
  let yt = null, ytReady = null, ytCandidates = [], ytTry = 0;
  let playing = false;
  let started = false;
  let seeking = false;
  let listToken = 0, playToken = 0;
  const audio = new Audio();
  audio.volume = vol / 100;

  // ---------------------------------------------------------------- iTunes

  function jsonp(url) {
    return new Promise((resolve, reject) => {
      const cb = 'wdMu' + Math.random().toString(36).slice(2);
      const s = document.createElement('script');
      const done = () => { delete window[cb]; s.remove(); clearTimeout(timer); };
      const timer = setTimeout(() => { done(); reject(new Error('Music search timed out. Try again.')); }, 12000);
      window[cb] = (d) => { done(); resolve(d); };
      s.onerror = () => { done(); reject(new Error("Music search isn't reachable right now.")); };
      s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
      document.head.append(s);
    });
  }
  const song = (r) => ({
    id: r.trackId, title: r.trackName, artist: r.artistName, artistId: r.artistId,
    album: r.collectionName || '', albumId: r.collectionId,
    art: (r.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/600x600bb.'),
    thumb: (r.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/120x120bb.'),
    preview: r.previewUrl || '', ms: r.trackTimeMillis || 0, explicit: r.trackExplicitness === 'explicit',
  });
  const songsOf = (d) => (d.results || []).filter((r) => r.wrapperType === 'track' && r.kind === 'song').map(song);

  async function searchSongs(q) {
    const d = await jsonp(`https://itunes.apple.com/search?media=music&entity=song&limit=60&country=${country}&term=${encodeURIComponent(q)}`);
    return songsOf(d);
  }
  async function lookup(id, limit = 100) {
    const d = await jsonp(`https://itunes.apple.com/lookup?id=${id}&entity=song&limit=${limit}&country=${country}`);
    return songsOf(d);
  }

  async function showList(title, getter) {
    listTitle = title;
    setPane('list');
    $('mu-list').innerHTML = '<p class="muted small">Loading…</p>';
    const mine = ++listToken;
    try {
      const res = await getter();
      if (mine !== listToken) return;
      list = res;
      renderList();
    } catch (e) {
      if (mine === listToken) $('mu-list').innerHTML = `<p class="error">${esc(e.message)}</p>`;
    }
  }

  async function topSongs() {
    try {
      const d = await M.api('/api/music/top?cc=' + country);
      if (d.ids?.length) {
        const r = await jsonp(`https://itunes.apple.com/lookup?id=${d.ids.slice(0, 50).join(',')}&country=${country}`);
        const byId = new Map(songsOf(r).map((s) => [s.id, s]));
        const out = d.ids.map((id) => byId.get(+id)).filter(Boolean);
        if (out.length) return out;
      }
    } catch {}
    listTitle = 'Popular right now';
    return searchSongs('top hits ' + new Date().getFullYear());
  }

  // ---------------------------------------------------------------- list

  function setPane(p) {
    pane = p;
    document.querySelectorAll('#mu-pane button').forEach((b) => b.classList.toggle('on', b.dataset.v === p));
    renderList();
  }
  $('mu-pane').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) setPane(b.dataset.v); });
  const paneItems = () => (pane === 'liked' ? read(LS.liked, []) : pane === 'recent' ? read(LS.recent, []) : list);
  const fmt = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  function renderList() {
    const items = paneItems();
    $('mu-list-title').textContent = pane === 'liked' ? 'Liked songs' : pane === 'recent' ? 'Recently played' : listTitle;
    if (!items.length) {
      $('mu-list').innerHTML = `<p class="muted small">${pane === 'liked' ? 'Tap the heart on a song to keep it here.' : pane === 'recent' ? 'Songs you play show up here.' : 'No songs found.'}</p>`;
      return;
    }
    const liked = new Set(read(LS.liked, []).map((s) => s.id));
    $('mu-list').innerHTML = items.map((s, i) => `
      <div class="mu-row${current?.id === s.id ? ' on' : ''}" data-i="${i}">
        <div class="mu-thumb"><img src="${esc(s.thumb)}" alt="" loading="lazy"><span class="mu-num">${i + 1}</span></div>
        <div class="mu-meta">
          <div class="mu-name">${esc(s.title)}${s.explicit ? ' <b class="mu-e">E</b>' : ''}</div>
          <div class="muted small"><a href="#music" class="mu-link" data-artist="${i}">${esc(s.artist)}</a>${s.album ? ` · <a href="#music" class="mu-link" data-album="${i}">${esc(s.album)}</a>` : ''}</div>
        </div>
        <span class="muted small">${fmt(s.ms / 1000)}</span>
        <button type="button" class="linkbtn mu-heart${liked.has(s.id) ? ' on' : ''}" data-like="${i}" title="Like">♥</button>
      </div>`).join('');
  }
  $('mu-list').addEventListener('click', (e) => {
    const items = paneItems();
    const a = e.target.closest('[data-artist]');
    if (a) { e.preventDefault(); const s = items[a.dataset.artist]; showList(s.artist, () => lookup(s.artistId, 100)); return; }
    const al = e.target.closest('[data-album]');
    if (al) { e.preventDefault(); const s = items[al.dataset.album]; showList(s.album, () => lookup(s.albumId, 200)); return; }
    const l = e.target.closest('[data-like]');
    if (l) { toggleLike(items[l.dataset.like]); return; }
    const row = e.target.closest('.mu-row');
    if (row) { queue = items.slice(); qi = +row.dataset.i; start(queue[qi]); }
  });

  function toggleLike(s) {
    if (!s) return;
    let liked = read(LS.liked, []);
    if (liked.some((x) => x.id === s.id)) liked = liked.filter((x) => x.id !== s.id);
    else liked.unshift(s);
    write(LS.liked, liked.slice(0, 500));
    renderList();
    renderNow();
  }

  $('mu-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('mu-q').value.trim();
    if (q) showList(`Results for "${q}"`, () => searchSongs(q));
    else showList('Top songs', topSongs);
  });

  // ---------------------------------------------------------------- playback

  function loadYT() {
    if (ytReady) return ytReady;
    ytReady = new Promise((resolve, reject) => {
      if (window.YT?.Player) return resolve();
      if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        document.head.append(s);
      }
      let waited = 0;
      const t = setInterval(() => {
        waited += 200;
        if (window.YT?.Player) { clearInterval(t); resolve(); }
        else if (waited > 12000) { clearInterval(t); ytReady = null; reject(new Error('YouTube player did not load')); }
      }, 200);
    });
    return ytReady;
  }

  async function start(s) {
    if (!s) return;
    current = s;
    write(LS.last, s);
    let recent = read(LS.recent, []).filter((r) => r.id !== s.id);
    recent.unshift(s);
    write(LS.recent, recent.slice(0, 50));
    M.claimAudio('music');
    stopAll();
    setState('loading');
    renderNow();
    renderList();
    const mine = ++playToken;
    if (mode === 'full') {
      try {
        const d = await M.api(`/api/music/yt?q=${encodeURIComponent(s.artist + ' ' + s.title)}&secs=${Math.round(s.ms / 1000)}`);
        if (mine !== playToken) return;
        ytCandidates = (d.items || []).map((x) => x.id);
        ytTry = 0;
        if (ytCandidates.length) { await playYT(ytCandidates[0]); return; }
      } catch (e) {
        if (mine !== playToken) return;
        if (!start.warned) { start.warned = true; M.toast("Full songs aren't available right now, so this plays a 30-second preview."); }
      }
    }
    if (mine === playToken) playPreview();
  }

  function playPreview() {
    using = 'audio';
    showMedia('art');
    if (!current.preview) { setState('paused'); M.toast('No preview for this song.'); return; }
    audio.src = current.preview;
    audio.play().catch(() => setState('paused'));
    $('mu-badge').hidden = false;
    $('mu-badge').textContent = '30-second preview';
  }

  async function playYT(id) {
    using = 'yt';
    $('mu-badge').hidden = true;
    try { await loadYT(); } catch { playPreview(); return; }
    showMedia('yt');
    if (!yt) {
      await new Promise((resolve) => {
        yt = new YT.Player('mu-yt', {
          host: 'https://www.youtube-nocookie.com',
          videoId: id,
          playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, controls: 0, disablekb: 1, iv_load_policy: 3 },
          events: {
            onReady: () => { yt.setVolume(vol); yt.playVideo(); resolve(); },
            onStateChange: (e) => {
              if (using !== 'yt') return;
              if (e.data === YT.PlayerState.PLAYING) setState('playing');
              else if (e.data === YT.PlayerState.BUFFERING) setState('loading');
              else if (e.data === YT.PlayerState.PAUSED) setState('paused');
              else if (e.data === YT.PlayerState.ENDED) ended();
            },
            onError: () => {
              if (using !== 'yt') return;
              // This video can't be embedded: try the next match, then fall back to the preview.
              ytTry++;
              if (ytTry < ytCandidates.length) yt.loadVideoById(ytCandidates[ytTry]);
              else playPreview();
            },
          },
        });
        setTimeout(resolve, 8000);
      });
    } else {
      yt.loadVideoById(id);
      yt.setVolume(vol);
    }
  }

  function stopAll() {
    audio.pause();
    try { yt?.stopVideo?.(); } catch {}
  }
  function pause() {
    if (using === 'yt') yt?.pauseVideo?.(); else audio.pause();
  }
  function resume() {
    M.claimAudio('music');
    if (using === 'yt') yt?.playVideo?.();
    else if (using === 'audio') audio.play().catch(() => {});
    else if (current) start(current);
  }
  M.onAudioClaim('music', () => { if (playing) pause(); });

  function ended() {
    if (repeat && current) { seekTo(0); resume(); return; }
    next(true);
  }
  function next(auto) {
    if (!queue.length) { if (auto) setState('paused'); return; }
    if (shuffle && queue.length > 1) {
      let n; do { n = Math.floor(Math.random() * queue.length); } while (n === qi);
      qi = n;
    } else if (qi + 1 < queue.length) qi++;
    else if (auto) { setState('paused'); return; }
    else qi = 0;
    start(queue[qi]);
  }
  function prev() {
    if (pos() > 4 || !queue.length) { seekTo(0); return; }
    qi = (qi - 1 + queue.length) % queue.length;
    start(queue[qi]);
  }
  const pos = () => (using === 'yt' ? yt?.getCurrentTime?.() || 0 : audio.currentTime || 0);
  const dur = () => (using === 'yt' ? yt?.getDuration?.() || 0 : audio.duration || 0);
  function seekTo(t) {
    if (using === 'yt') yt?.seekTo?.(t, true);
    else if (using === 'audio') audio.currentTime = t;
  }

  audio.addEventListener('playing', () => { if (using === 'audio') setState('playing'); });
  audio.addEventListener('waiting', () => { if (using === 'audio') setState('loading'); });
  audio.addEventListener('pause', () => { if (using === 'audio' && !audio.ended) setState('paused'); });
  audio.addEventListener('ended', () => { if (using === 'audio') ended(); });

  function setState(st) {
    playing = st === 'playing';
    $('mu-toggle').innerHTML = st === 'playing' ? PAUSE : st === 'loading' ? LOADING : PLAY;
    $('mu-toggle').title = st === 'playing' ? 'Pause' : 'Play';
    $('mu-stage').classList.toggle('is-playing', playing);
    M.setPlaying('music', playing || st === 'loading');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }

  setInterval(() => {
    if (!current || seeking || view.hidden) return;
    const d = dur(), p = pos();
    $('mu-cur').textContent = fmt(p);
    $('mu-dur').textContent = fmt(d);
    $('mu-pos').value = d ? String(Math.round((p / d) * 1000)) : '0';
    $('mu-pos').style.setProperty('--p', (d ? (p / d) * 100 : 0) + '%');
  }, 500);
  $('mu-pos').addEventListener('input', () => { seeking = true; $('mu-cur').textContent = fmt((dur() * $('mu-pos').value) / 1000); });
  $('mu-pos').addEventListener('change', () => { seekTo((dur() * $('mu-pos').value) / 1000); seeking = false; });

  function showMedia(which) {
    $('mu-empty').hidden = true;
    $('mu-art').hidden = which !== 'art';
    $('mu-yt-box').hidden = which !== 'yt';
  }

  function renderNow() {
    if (!current) return;
    const s = current;
    $('mu-empty').hidden = true;
    $('mu-art').src = s.art;
    if (using !== 'yt') $('mu-art').hidden = false;
    $('mu-backdrop').style.backgroundImage = `url("${s.art}")`;
    $('mu-title').textContent = s.title;
    $('mu-artist').textContent = s.artist + (s.album ? ' · ' + s.album : '');
    $('mu-like').classList.toggle('on', read(LS.liked, []).some((x) => x.id === s.id));
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: s.title, artist: s.artist, album: s.album, artwork: [{ src: s.art, sizes: '600x600', type: 'image/jpeg' }] });
    }
  }

  function renderToggles() {
    document.querySelectorAll('#mu-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === mode));
    $('mu-shuffle').classList.toggle('on', shuffle);
    $('mu-repeat').classList.toggle('on', repeat);
  }

  $('mu-toggle').addEventListener('click', () => (playing ? pause() : resume()));
  $('mu-next').addEventListener('click', () => next(false));
  $('mu-prev').addEventListener('click', prev);
  $('mu-like').addEventListener('click', () => toggleLike(current));
  $('mu-shuffle').addEventListener('click', () => { shuffle = !shuffle; write(LS.shuffle, shuffle); renderToggles(); });
  $('mu-repeat').addEventListener('click', () => { repeat = !repeat; write(LS.repeat, repeat); renderToggles(); });
  $('mu-mode').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b || b.dataset.v === mode) return;
    mode = b.dataset.v;
    write(LS.mode, mode);
    renderToggles();
    if (current && (playing || using)) start(current);
  });
  $('mu-vol').value = vol;
  $('mu-vol').addEventListener('input', (e) => {
    vol = +e.target.value;
    write(LS.vol, vol);
    audio.volume = vol / 100;
    try { yt?.setVolume?.(vol); } catch {}
  });
  if ('mediaSession' in navigator) {
    const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
    h('nexttrack', () => next(false));
    h('previoustrack', prev);
  }

  // ---------------------------------------------------------------- tab

  M.register('music', {
    show() {
      if (started) return;
      started = true;
      renderToggles();
      setState('paused');
      showList('Top songs', topSongs);
      const last = read(LS.last, null);
      if (last) { current = last; renderNow(); }
    },
  });
})();
