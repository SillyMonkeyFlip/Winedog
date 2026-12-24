// Music tab: search any song, artist or album and play it.
// Song info and 30-second previews come from Apple's free iTunes Search API.
// Full songs play through YouTube's official embedded player: the WineDog Worker
// (/api/music/yt) finds the song's YouTube video, and nothing is downloaded or re-hosted.
//
// Also here:
//   Looks         WineDog, Spotify or YouTube Music style (just the look, saved on this device)
//   Transitions   crossfade between songs (two players fade into each other), and a transition maker
//                 for any two songs next to each other in a playlist
//   Import        paste a YouTube, YouTube Music or Spotify playlist link to copy it into a WineDog playlist
//   Shared        playlists friends can add songs to, joined with a share code
//   Party         listen together: everyone in a party hears the same song at the same moment
//                 (worker/src/musicparty.js keeps everyone in step)
(() => {
  const M = window.WDMedia;
  const { esc, read, write } = M;
  const LS = {
    pls: 'wd_mu_playlists', liked: 'wd_mu_liked', recent: 'wd_mu_recent', vol: 'wd_mu_vol', mode: 'wd_mu_mode', last: 'wd_mu_last',
    shuffle: 'wd_mu_shuffle', repeat: 'wd_mu_repeat', theme: 'wd_mu_theme', xfade: 'wd_mu_xfade',
  };
  const view = M.addTab({ id: 'music', label: 'Music', after: 'radio' });

  // Links like /1/?party=ABCDE#music or /1/?mpl=CODE#music (sent to friends) open the party or shared playlist.
  const linkParams = new URLSearchParams(location.search);
  let pendingParty = (linkParams.get('party') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
  let pendingShare = (linkParams.get('mpl') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  if (pendingParty || pendingShare) {
    linkParams.delete('party');
    linkParams.delete('mpl');
    const qs = linkParams.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + (location.hash || '#music'));
  }

  const ICON = {
    note: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>',
    party: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.4 3-5.4 6-5.4s5.4 2 6 5.4"/><path d="M16 4.5a3.2 3.2 0 0 1 0 6.4M18.5 14.8c1.4.8 2.3 2.6 2.5 5.2"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    tx: '<svg viewBox="0 0 24 24"><path d="M4 7h11l-3-3M20 17H9l3 3"/></svg>',
    link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    share: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4"/></svg>',
  };

  view.innerHTML = `
    <div class="mu-wrap">
      <header class="games-head mu-head">
        <h1><span class="mu-logo">${ICON.note}</span><span>Music</span></h1>
        <form class="vid-form" id="mu-form" autocomplete="off">
          <div class="search">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="mu-q" type="search" placeholder="Search songs, artists or albums" spellcheck="false">
          </div>
          <button type="submit" class="primary small">Search</button>
        </form>
        <div class="mu-head-btns">
          <div class="seg mu-themes" id="mu-theme" title="Music tab look">
            <button type="button" data-v="wd">WineDog</button><button type="button" data-v="spotify">Spotify</button><button type="button" data-v="ytm">YouTube Music</button>
          </div>
          <button type="button" class="small mu-party-btn" id="mu-party-btn">${ICON.party}<span>Listen together</span></button>
        </div>
      </header>
      <div class="mu-layout">
        <section class="mu-stage" id="mu-stage">
          <div class="mu-backdrop" id="mu-backdrop"></div>
          <div class="mu-stage-in">
            <div class="mu-media" id="mu-media">
              <img id="mu-art" alt="" hidden>
              <div class="mu-empty" id="mu-empty">${ICON.note}<span>Pick a song to start</span></div>
              <div class="mu-reacts" id="mu-reacts"></div>
            </div>
            <div class="mu-info">
              <div class="mu-title" id="mu-title"></div>
              <div class="mu-artist" id="mu-artist"></div>
              <div class="mu-badge" id="mu-badge" hidden></div>
            </div>
            <div class="mu-bar">
              <div class="mu-bar-now">
                <img id="mu-bar-art" alt="">
                <div class="mu-meta"><div class="mu-name" id="mu-bar-title"></div><div class="muted small" id="mu-bar-artist"></div></div>
              </div>
              <div class="mu-transport">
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
              </div>
              <div class="mu-extra">
                <button class="iconbtn" type="button" id="mu-add" title="Add to playlist"><svg viewBox="0 0 24 24"><path d="M3 6h12M3 12h12M3 18h8M18 14v8M14 18h8"/></svg></button>
                <button class="iconbtn" type="button" id="mu-like" title="Like"><svg viewBox="0 0 24 24"><path d="M20.8 8.6a5 5 0 0 0-8.8-3.2 5 5 0 0 0-8.8 3.2c0 5.4 8.8 10.9 8.8 10.9s8.8-5.5 8.8-10.9z"/></svg></button>
                <button class="iconbtn" type="button" id="mu-settings" title="Transitions and settings">${ICON.gear}</button>
                <svg viewBox="0 0 24 24" class="mu-vol-ico"><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7"/></svg>
                <input type="range" id="mu-vol" min="0" max="100" title="Volume">
                <div class="seg" id="mu-mode" title="Full songs play from YouTube. Previews are 30 seconds from iTunes.">
                  <button type="button" data-v="full">Full songs</button><button type="button" data-v="preview">Previews</button>
                </div>
              </div>
            </div>
          </div>
        </section>
        <section class="mu-side">
          <div class="seg" id="mu-pane"><button type="button" data-v="list">Songs</button><button type="button" data-v="liked">Liked</button><button type="button" data-v="playlists">Playlists</button><button type="button" data-v="recent">Recent</button><button type="button" data-v="party">Party</button></div>
          <h2 id="mu-list-title">Top songs</h2>
          <div class="mu-list" id="mu-list"><p class="muted small">Loading…</p></div>
        </section>
      </div>
      <div class="mu-pop" id="mu-pop" hidden></div>
      <p class="muted small mu-credit">Song search by Apple iTunes. Full songs play through YouTube's own player. The Spotify and YouTube Music looks are just styles; WineDog isn't connected to either company.</p>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg>';
  const PAUSE = '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>';
  const LOADING = '<svg viewBox="0 0 24 24" class="spin"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
  const country = (navigator.language.split('-')[1] || 'us').toLowerCase();
  const fmt = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const parseTime = (v) => {
    v = String(v || '').trim();
    if (!v) return null;
    const parts = v.split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
    return parts.reduce((a, b) => a * 60 + b, 0);
  };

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
  let theme = read(LS.theme, 'wd');
  let xfade = read(LS.xfade, 0);   // seconds of crossfade between songs, 0 = off
  let ytReady = null;
  let playing = false;
  let started = false;
  let seeking = false;
  let listToken = 0, playToken = 0;
  let prepared = null;     // the next song, picked a little before a transition so its video is ready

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
  const paneItems = () => (pane === 'liked' ? read(LS.liked, []) : pane === 'recent' ? read(LS.recent, [])
    : pane === 'playlists' ? (openPl() ? openPl().songs : []) : pane === 'party' ? [] : list);

  function renderList() {
    if (pane === 'party') { $('mu-list-title').hidden = true; renderParty(); return; }
    $('mu-list').classList.remove('mu-party-pane');
    const items = paneItems();
    const pl = pane === 'playlists' ? openPl() : null;
    $('mu-list-title').textContent = pane === 'liked' ? 'Liked songs' : pane === 'recent' ? 'Recently played' : pane === 'playlists' ? (pl ? '' : 'Your playlists') : listTitle;
    $('mu-list-title').hidden = !!pl;
    if (pane === 'playlists' && !pl) { renderPlaylists(); return; }
    const head = pl ? `
      <div class="mu-pl-head">
        <button type="button" class="iconbtn" data-pl-back title="All playlists"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg></button>
        <div class="mu-pl-art">${plArt(pl)}</div>
        <div class="mu-meta"><div class="mu-pl-name">${esc(pl.name)}</div><div class="muted small">${plSub(pl)}${pl.pending ? ' · saving…' : ''}</div></div>
      </div>
      <div class="mu-pl-actions">
        <button type="button" class="primary small" data-pl-play ${pl.songs.length ? '' : 'disabled'}>Play</button>
        <button type="button" class="small" data-pl-shuffle ${pl.songs.length ? '' : 'disabled'}>Shuffle</button>
        ${party ? `<button type="button" class="small" data-pl-party ${pl.songs.length ? '' : 'disabled'}>Add to party</button>` : ''}
        <button type="button" class="small" data-pl-share>${ICON.share}${pl.mine ? (pl.shared ? 'Shared' : 'Share') : 'People'}</button>
        ${pl.mine ? '<button type="button" class="small" data-pl-rename>Rename</button><button type="button" class="small danger" data-pl-delete>Delete</button>'
          : '<button type="button" class="small danger" data-pl-leave>Leave</button>'}
      </div>` : '';
    if (!items.length) {
      if (pl) { $('mu-list').innerHTML = head + '<p class="muted small">This playlist is empty. Use the + button on any song to add it.</p>'; return; }
      $('mu-list').innerHTML = `<p class="muted small">${pane === 'liked' ? 'Tap the heart on a song to keep it here.' : pane === 'recent' ? 'Songs you play show up here.' : 'No songs found.'}</p>`;
      return;
    }
    const liked = new Set(read(LS.liked, []).map((s) => s.id));
    $('mu-list').innerHTML = head + items.map((s, i) => `
      <div class="mu-row${current?.id === s.id ? ' on' : ''}" data-i="${i}">
        <div class="mu-thumb">${s.thumb ? `<img src="${esc(s.thumb)}" alt="" loading="lazy">` : ICON.note}<span class="mu-num">${i + 1}</span></div>
        <div class="mu-meta">
          <div class="mu-name">${esc(s.title)}${s.explicit ? ' <b class="mu-e">E</b>' : ''}</div>
          <div class="muted small"><a href="#music" class="mu-link" data-artist="${i}">${esc(s.artist)}</a>${s.album ? ` · <a href="#music" class="mu-link" data-album="${i}">${esc(s.album)}</a>` : ''}</div>
        </div>
        <span class="muted small mu-dur">${s.ms ? fmt(s.ms / 1000) : ''}</span>
        <span class="mu-row-btns">
          <button type="button" class="linkbtn mu-heart${liked.has(s.id) ? ' on' : ''}" data-like="${i}" title="Like">♥</button>
          ${pl ? `${i < items.length - 1 ? `<button type="button" class="linkbtn mu-rowbtn mu-txbtn${s.tx ? ' on' : ''}" data-tx="${i}" title="Transition into the next song">${ICON.tx}</button>` : ''}<button type="button" class="linkbtn mu-rowbtn" data-up="${i}" title="Move up" ${i ? '' : 'disabled'}>↑</button><button type="button" class="linkbtn mu-rowbtn" data-rm="${i}" title="Remove from playlist">×</button>`
            : `<button type="button" class="linkbtn mu-rowbtn" data-add="${i}" title="Add to playlist">+</button>`}
        </span>
      </div>
      ${pl && s.tx && i < items.length - 1 ? `<div class="mu-tx-chip" data-tx="${i}">${ICON.tx}${txLabel(s.tx)}</div>` : ''}`).join('');
  }

  $('mu-list').addEventListener('click', (e) => {
    if (pane === 'party') return;
    const items = paneItems();
    const a = e.target.closest('[data-artist]');
    if (a) { e.preventDefault(); const s = items[a.dataset.artist]; showList(s.artist, () => (s.artistId ? lookup(s.artistId, 100) : searchSongs(s.artist))); return; }
    const al = e.target.closest('[data-album]');
    if (al) { e.preventDefault(); const s = items[al.dataset.album]; showList(s.album, () => (s.albumId ? lookup(s.albumId, 200) : searchSongs(s.artist + ' ' + s.album))); return; }
    const l = e.target.closest('[data-like]');
    if (l) { toggleLike(items[l.dataset.like]); return; }
    const ad = e.target.closest('[data-add]');
    if (ad) { addMenu(items[ad.dataset.add], ad); return; }
    const pl = openPl();
    const tx = e.target.closest('[data-tx]');
    if (tx && pl) { txMenu(pl, +tx.dataset.tx, tx); return; }
    const rm = e.target.closest('[data-rm]');
    if (rm && pl) { const s = pl.songs[+rm.dataset.rm]; plOp(pl, { op: 'remove', id: s.id }, (songs) => songs.filter((x) => x.id !== s.id)); return; }
    const up = e.target.closest('[data-up]');
    if (up && pl) {
      const i = +up.dataset.up;
      plOp(pl, { op: 'move', id: pl.songs[i].id, to: i - 1 }, (songs) => { const c = songs.slice(); [c[i - 1], c[i]] = [c[i], c[i - 1]]; return c; });
      return;
    }
    if (e.target.closest('[data-pl-back]')) { openId = null; renderList(); return; }
    if (e.target.closest('[data-pl-play]') && pl) { ctl.play(pl.songs, 0); return; }
    if (e.target.closest('[data-pl-shuffle]') && pl) {
      shuffle = true; write(LS.shuffle, true); renderToggles();
      ctl.play(pl.songs, Math.floor(Math.random() * pl.songs.length));
      return;
    }
    if (e.target.closest('[data-pl-party]') && pl) { psend({ t: 'queue-add', songs: pl.songs }); M.toast(`Added ${pl.songs.length} songs to the party`); return; }
    const sh = e.target.closest('[data-pl-share]');
    if (sh && pl) { shareMenu(pl, sh); return; }
    const rn = e.target.closest('[data-pl-rename]');
    if (rn && pl) { nameMenu(rn, 'Rename playlist', pl.name, 'Save', (name) => savePl(pl, { name })); return; }
    const del = e.target.closest('[data-pl-delete]');
    if (del && pl) { confirmMenu(del, `Delete "${pl.name}"?${pl.shared ? ' Everyone it\u2019s shared with loses it too.' : ''}`, 'Delete', () => deletePl(pl)); return; }
    const lv = e.target.closest('[data-pl-leave]');
    if (lv && pl) { confirmMenu(lv, `Leave "${pl.name}"? You can join again with its code.`, 'Leave', () => deletePl(pl)); return; }
    const card = e.target.closest('[data-pl-open]');
    if (card) { openId = card.dataset.plOpen; renderList(); return; }
    const nw = e.target.closest('[data-pl-new]');
    if (nw) { nameMenu(nw, 'New playlist', '', 'Create', (name) => createPl(name, [])); return; }
    const im = e.target.closest('[data-pl-import]');
    if (im) { importMenu(im); return; }
    const jn = e.target.closest('[data-pl-join]');
    if (jn) { joinMenu(jn, ''); return; }
    const row = e.target.closest('.mu-row');
    if (row) ctl.play(items, +row.dataset.i);
  });

  // ---------------------------------------------------------------- playlists
  // Saved to the account through the Worker (/api/music/playlists), so they're the same on every device.
  // A copy is kept in this browser so the list shows up instantly; the account copy wins on refresh.

  let playlists = read(LS.pls, []);
  let openId = null;
  const openPl = () => playlists.find((p) => String(p.id) === String(openId)) || null;
  const keepLocal = () => write(LS.pls, playlists.filter((p) => !p.pending || p.id > 0));
  const plSub = (pl) => {
    const n = `${pl.songs.length} song${pl.songs.length === 1 ? '' : 's'}`;
    if (!pl.mine && pl.owner) return `${n} · shared by ${esc(pl.owner.name)}`;
    if (pl.shared) return `${n} · shared${pl.members ? ` with ${pl.members} ${pl.members === 1 ? 'person' : 'people'}` : ''}`;
    return n;
  };

  async function req(method, path, body) {
    const token = localStorage.getItem('winedog_token');
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body) headers['Content-Type'] = 'application/json';
    const r = await fetch(window.WINEDOG_API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Couldn't save. Check your connection.");
    return data;
  }

  const fixPl = (p) => { if (p.mine === undefined) p.mine = true; return p; };
  playlists.forEach(fixPl);

  async function syncPlaylists() {
    try {
      const d = await req('GET', '/api/music/playlists');
      const pend = playlists.filter((p) => p.pending);
      playlists = (d.playlists || []).map(fixPl).map((p) => pend.find((x) => x.id === p.id) || p);
      keepLocal();
      if (openId && !openPl()) openId = null;
      if (pane === 'playlists') renderList();
    } catch {}
  }
  // Shared playlists can change while someone has them open, so check again now and then.
  setInterval(() => { const pl = openPl(); if (pl?.shared && pane === 'playlists' && !view.hidden && !document.hidden && !pl.pending) syncPlaylists(); }, 15000);

  function plArt(pl) {
    const arts = [...new Set(pl.songs.map((s) => s.thumb).filter(Boolean))].slice(0, 4);
    if (!arts.length) return ICON.note;
    if (arts.length < 4) return `<img src="${esc(arts[0])}" alt="">`;
    return arts.map((a) => `<img class="q" src="${esc(a)}" alt="">`).join('');
  }

  function renderPlaylists() {
    $('mu-list').innerHTML = `
      <div class="mu-pl-tools">
        <button type="button" class="mu-pl-card mu-pl-new" data-pl-new><div class="mu-pl-art">+</div><div class="mu-meta"><div class="mu-pl-name">New playlist</div></div></button>
        <button type="button" class="mu-pl-card mu-pl-new" data-pl-import><div class="mu-pl-art">${ICON.link}</div><div class="mu-meta"><div class="mu-pl-name">Import from a link</div><div class="muted small">YouTube, YouTube Music or Spotify</div></div></button>
        <button type="button" class="mu-pl-card mu-pl-new" data-pl-join><div class="mu-pl-art">${ICON.party}</div><div class="mu-meta"><div class="mu-pl-name">Join a shared playlist</div><div class="muted small">Type a friend's share code</div></div></button>
      </div>
      ${playlists.map((p) => `
        <button type="button" class="mu-pl-card" data-pl-open="${esc(p.id)}">
          <div class="mu-pl-art">${plArt(p)}</div>
          <div class="mu-meta"><div class="mu-pl-name">${esc(p.name)}${p.shared || !p.mine ? ' <span class="mu-tag">Shared</span>' : ''}</div><div class="muted small">${plSub(p)}</div></div>
        </button>`).join('')}
      ${playlists.length ? '' : '<p class="muted small">Make a playlist, then add songs with the + button. Playlists are saved to your account, so they show up on all your devices.</p>'}`;
  }

  async function createPl(name, songs) {
    const temp = { id: -Date.now(), name, songs, pending: true, mine: true };
    playlists.unshift(temp);
    renderList();
    try {
      const d = await req('POST', '/api/music/playlists', { name, songs });
      Object.assign(temp, d.playlist, { pending: false });
      keepLocal();
      renderList();
      return temp;
    } catch (e) {
      playlists = playlists.filter((p) => p !== temp);
      renderList();
      M.toast(e.message);
      return null;
    }
  }

  let saveChain = Promise.resolve();
  function savePl(pl, patch) {
    const before = { name: pl.name, songs: pl.songs };
    Object.assign(pl, patch, { pending: true });
    renderList();
    saveChain = saveChain.then(async () => {
      try {
        const d = await req('PATCH', '/api/music/playlists/' + pl.id, patch);
        Object.assign(pl, d.playlist, { pending: false });
        keepLocal();
      } catch (e) {
        Object.assign(pl, before, { pending: false });
        M.toast(e.message);
      }
      renderList();
    });
  }

  // One change to the songs (add, remove, move, transition). It shows straight away, and the saved
  // copy that comes back (with anyone else's changes to a shared playlist) replaces it.
  function plOp(pl, op, local) {
    const before = pl.songs;
    pl.songs = local(pl.songs.slice());
    pl.pending = true;
    renderList();
    saveChain = saveChain.then(async () => {
      try {
        const d = await req('POST', `/api/music/playlists/${pl.id}/ops`, op);
        Object.assign(pl, d.playlist, { pending: false });
        keepLocal();
      } catch (e) {
        pl.songs = before;
        pl.pending = false;
        M.toast(e.message);
      }
      renderList();
    });
  }

  async function deletePl(pl) {
    const i = playlists.indexOf(pl);
    playlists.splice(i, 1);
    openId = null;
    renderList();
    try {
      await req('DELETE', '/api/music/playlists/' + pl.id);
      keepLocal();
    } catch (e) {
      playlists.splice(i, 0, pl);
      renderList();
      M.toast(e.message);
    }
  }

  function addTo(pl, s) {
    if (pl.songs.some((x) => x.id === s.id)) { M.toast(`Already in ${pl.name}`); return; }
    plOp(pl, { op: 'add', song: s }, (songs) => [...songs, s]);
    M.toast(`Added to ${pl.name}`);
  }

  // Small pop-up menus next to a button.
  function popAt(anchor, html, w = 260) {
    const pop = $('mu-pop');
    pop.innerHTML = html;
    pop.hidden = false;
    pop.style.width = w + 'px';
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
    const h = pop.offsetHeight;
    const below = r.bottom + 6;
    pop.style.top = (below + h > window.innerHeight - 8 ? Math.max(8, r.top - 6 - h) : below) + 'px';
    return pop;
  }
  const closePop = () => { $('mu-pop').hidden = true; $('mu-pop').innerHTML = ''; };
  document.addEventListener('pointerdown', (e) => { if (!$('mu-pop').hidden && !e.target.closest('#mu-pop')) closePop(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });

  function addMenu(s, anchor) {
    if (!s) return;
    const pop = popAt(anchor, `
      ${party ? '<div class="mu-pop-list"><button type="button" data-party-q><b>Add to party queue</b></button></div>' : ''}
      <div class="mu-pop-title">Add to playlist</div>
      <div class="mu-pop-list">${playlists.filter((p) => p.id > 0).map((p) => `<button type="button" data-to="${p.id}">${esc(p.name)}<span class="muted small">${p.songs.length}</span></button>`).join('')}</div>
      <form class="mu-pop-form"><input maxlength="80" placeholder="New playlist name"><button class="primary small" type="submit">Create</button></form>`);
    pop.querySelectorAll('.mu-pop-list').forEach((el) => el.addEventListener('click', (e) => {
      if (e.target.closest('[data-party-q]')) { closePop(); psend({ t: 'queue-add', song: s }); M.toast('Added to the party queue'); return; }
      const b = e.target.closest('[data-to]');
      if (!b) return;
      closePop();
      addTo(playlists.find((p) => String(p.id) === b.dataset.to), s);
    }));
    pop.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = e.target.querySelector('input').value.trim();
      if (!name) return;
      closePop();
      const pl = await createPl(name, [s]);
      if (pl) M.toast(`Added to ${pl.name}`);
    });
  }

  function nameMenu(anchor, title, value, label, done) {
    const pop = popAt(anchor, `<div class="mu-pop-title">${esc(title)}</div><form class="mu-pop-form"><input maxlength="80" placeholder="Playlist name"><button class="primary small" type="submit">${esc(label)}</button></form>`);
    const input = pop.querySelector('input');
    input.value = value;
    input.focus();
    input.select();
    pop.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      closePop();
      done(name);
    });
  }

  function confirmMenu(anchor, text, label, done) {
    const pop = popAt(anchor, `<div class="mu-pop-title">${esc(text)}</div><div class="mu-pop-form"><button type="button" class="small" data-no>Cancel</button><button type="button" class="small danger" data-yes>${esc(label)}</button></div>`);
    pop.querySelector('[data-no]').addEventListener('click', closePop);
    pop.querySelector('[data-yes]').addEventListener('click', () => { closePop(); done(); });
  }

  async function copyText(text, what) {
    try { await navigator.clipboard.writeText(text); M.toast(`${what} copied`); } catch { M.toast(text); }
  }
  const siteLink = (param, code) => `${location.origin}${location.pathname}?${param}=${code}#music`;

  // ----- import a playlist from a link

  function importMenu(anchor) {
    const pop = popAt(anchor, `
      <div class="mu-pop-title">Import a playlist</div>
      <p class="muted small mu-pop-note">Paste a link to a public or unlisted YouTube or YouTube Music playlist, or a public Spotify playlist or album. It's copied into a new WineDog playlist.</p>
      <form class="mu-pop-form mu-pop-col"><input type="url" required placeholder="https://www.youtube.com/playlist?list=…"><button class="primary small" type="submit">Import</button></form>
      <p class="muted small mu-pop-status" hidden></p>`, 320);
    const input = pop.querySelector('input');
    input.focus();
    pop.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = input.value.trim();
      if (!url) return;
      const btn = pop.querySelector('button[type="submit"]');
      const status = pop.querySelector('.mu-pop-status');
      btn.disabled = true;
      status.hidden = false;
      status.textContent = 'Importing… big playlists can take a few seconds.';
      try {
        const d = await req('POST', '/api/music/import', { url });
        closePop();
        const pl = fixPl(d.playlist);
        playlists.unshift(pl);
        keepLocal();
        openId = pl.id;
        setPane('playlists');
        M.toast(d.total > pl.songs.length ? `Imported ${pl.songs.length} of ${d.total} songs (the most a playlist can hold)` : `Imported ${pl.songs.length} songs`);
      } catch (err) {
        btn.disabled = false;
        status.textContent = err.message;
        status.classList.add('error');
      }
    });
  }

  // ----- shared playlists

  async function joinShared(code) {
    const d = await req('POST', '/api/music/playlists/join', { code });
    const pl = fixPl(d.playlist);
    playlists = playlists.filter((p) => p.id !== pl.id);
    playlists.unshift(pl);
    keepLocal();
    openId = pl.id;
    setPane('playlists');
    M.toast(pl.mine ? 'That\u2019s your own playlist' : `Joined "${pl.name}". You can add songs to it now.`);
  }

  function joinMenu(anchor, code) {
    const pop = popAt(anchor, `
      <div class="mu-pop-title">Join a shared playlist</div>
      <form class="mu-pop-form"><input maxlength="8" placeholder="Share code" style="text-transform:uppercase"><button class="primary small" type="submit">Join</button></form>
      <p class="muted small mu-pop-status error" hidden></p>`);
    const input = pop.querySelector('input');
    input.value = code;
    input.focus();
    pop.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const c = input.value.trim();
      if (!c) return;
      try { await joinShared(c); closePop(); } catch (err) { const st = pop.querySelector('.mu-pop-status'); st.hidden = false; st.textContent = err.message; }
    });
  }

  async function shareMenu(pl, anchor) {
    const people = '<div class="mu-pop-title">People</div><div class="mu-pop-people" data-people><p class="muted small">Loading…</p></div>';
    let html;
    if (!pl.mine) {
      html = `<div class="mu-pop-title">${esc(pl.name)}</div><p class="muted small mu-pop-note">Shared by ${esc(pl.owner?.name || 'a friend')}. Anyone here can add, remove and reorder songs.</p>
        ${pl.code ? `<div class="mu-code">${esc(pl.code)}</div><div class="mu-pop-form"><button type="button" class="small" data-copy-link>Copy link</button></div>` : ''}${people}`;
    } else if (!pl.shared) {
      html = `<div class="mu-pop-title">Share "${esc(pl.name)}"</div>
        <p class="muted small mu-pop-note">Friends who join with the code can add, remove and reorder songs. Only you can rename or delete it.</p>
        <div class="mu-pop-form"><button type="button" class="primary small" data-make>Make a share code</button></div>`;
    } else {
      html = `<div class="mu-pop-title">Sharing "${esc(pl.name)}"</div>
        <p class="muted small mu-pop-note">Send friends this code or link. They can add, remove and reorder songs.</p>
        <div class="mu-code">${esc(pl.code)}</div>
        <div class="mu-pop-form"><button type="button" class="small" data-copy-code>Copy code</button><button type="button" class="small" data-copy-link>Copy link</button></div>
        ${people}
        <div class="mu-pop-form"><button type="button" class="small danger" data-stop>Stop sharing</button></div>`;
    }
    const pop = popAt(anchor, html, 300);
    pop.querySelector('[data-copy-code]')?.addEventListener('click', () => copyText(pl.code, 'Code'));
    pop.querySelector('[data-copy-link]')?.addEventListener('click', () => copyText(siteLink('mpl', pl.code), 'Link'));
    pop.querySelector('[data-make]')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const d = await req('POST', `/api/music/playlists/${pl.id}/share`);
        Object.assign(pl, d.playlist);
        keepLocal();
        renderList();
        shareMenu(pl, anchor.isConnected ? anchor : $('mu-list'));
      } catch (err) { M.toast(err.message); e.target.disabled = false; }
    });
    pop.querySelector('[data-stop]')?.addEventListener('click', async () => {
      closePop();
      try {
        const d = await req('DELETE', `/api/music/playlists/${pl.id}/share`);
        Object.assign(pl, d.playlist);
        keepLocal();
        renderList();
        M.toast('Stopped sharing. Friends no longer see it.');
      } catch (err) { M.toast(err.message); }
    });
    const box = pop.querySelector('[data-people]');
    if (box) {
      try {
        const d = await req('GET', `/api/music/playlists/${pl.id}/members`);
        box.innerHTML = d.members.map((m) => `<div class="mu-person">${avatar(m)}<span>${esc(m.name)}</span>${m.owner ? '<span class="muted small">owner</span>' : ''}</div>`).join('')
          + (d.members.length < 2 ? '<p class="muted small">Nobody has joined yet.</p>' : '');
      } catch (err) { box.innerHTML = `<p class="error small">${esc(err.message)}</p>`; }
    }
  }

  const avatar = (p) => (p.avatar ? `<img class="mu-av" src="${esc(p.avatar)}" alt="">` : `<span class="mu-av" style="background:${esc(p.color || 'var(--panel-2)')}">${esc((p.name || '?').slice(0, 1).toUpperCase())}</span>`);

  // ----- transition maker (between song i and song i + 1 of a playlist)

  const txLabel = (t) => `${t.style === 'cut' ? 'Cut' : t.style === 'dip' ? `Fade out and in, ${t.fade}s` : `Crossfade ${t.fade}s`}${t.out != null ? ` at ${fmt(t.out)}` : ''}${t.in ? `, next starts at ${fmt(t.in)}` : ''}`;

  function txMenu(pl, i, anchor) {
    const a = pl.songs[i], b = pl.songs[i + 1];
    if (!a || !b) return;
    const t = a.tx || { style: 'cross', fade: xfade || 6, out: null, in: 0 };
    const pop = popAt(anchor, `
      <div class="mu-pop-title">Transition</div>
      <div class="mu-tx-pair"><span>${esc(a.title)}</span>${ICON.tx}<span>${esc(b.title)}</span></div>
      <div class="seg mu-tx-style" data-style>
        <button type="button" data-v="cross">Crossfade</button><button type="button" data-v="dip">Fade out, fade in</button><button type="button" data-v="cut">Cut</button>
      </div>
      <label class="mu-tx-field" data-fade-row>Length <input type="range" min="1" max="20" step="1" data-fade><b data-fade-v></b></label>
      <label class="mu-tx-field">Leave "${esc(a.title.slice(0, 24))}" at <input data-out placeholder="the end" value="${t.out != null ? fmt(t.out) : ''}"></label>
      <label class="mu-tx-field">Start "${esc(b.title.slice(0, 24))}" at <input data-in placeholder="0:00" value="${t.in ? fmt(t.in) : ''}"></label>
      <p class="muted small mu-pop-note">Times are minutes:seconds, like 2:45. Leave them empty to use the end of the song and the start of the next.</p>
      <p class="error small mu-pop-status" hidden></p>
      <div class="mu-pop-form">
        ${a.tx ? '<button type="button" class="small danger" data-clear>Remove</button>' : ''}
        <button type="button" class="small" data-preview>Preview</button>
        <button type="button" class="primary small" data-save>Save</button>
      </div>`, 340);
    let style = t.style;
    const fade = pop.querySelector('[data-fade]');
    fade.value = t.fade || 6;
    const sync = () => {
      pop.querySelectorAll('[data-style] button').forEach((x) => x.classList.toggle('on', x.dataset.v === style));
      pop.querySelector('[data-fade-row]').hidden = style === 'cut';
      pop.querySelector('[data-fade-v]').textContent = fade.value + 's';
    };
    sync();
    pop.querySelector('[data-style]').addEventListener('click', (e) => { const x = e.target.closest('[data-v]'); if (x) { style = x.dataset.v; sync(); } });
    fade.addEventListener('input', sync);
    const collect = () => {
      const out = parseTime(pop.querySelector('[data-out]').value);
      const inn = parseTime(pop.querySelector('[data-in]').value);
      if (Number.isNaN(out) || Number.isNaN(inn)) {
        const st = pop.querySelector('.mu-pop-status');
        st.hidden = false;
        st.textContent = 'Write times like 2:45.';
        return null;
      }
      return { style, fade: style === 'cut' ? 0 : +fade.value, out, in: inn || 0 };
    };
    pop.querySelector('[data-save]').addEventListener('click', () => {
      const tx = collect();
      if (!tx) return;
      closePop();
      plOp(pl, { op: 'tx', id: a.id, tx }, (songs) => songs.map((s) => (s.id === a.id ? { ...s, tx } : s)));
    });
    pop.querySelector('[data-clear]')?.addEventListener('click', () => {
      closePop();
      plOp(pl, { op: 'tx', id: a.id, tx: null }, (songs) => songs.map((s) => { if (s.id !== a.id) return s; const c = { ...s }; delete c.tx; return c; }));
    });
    pop.querySelector('[data-preview]').addEventListener('click', () => {
      const tx = collect();
      if (!tx) return;
      if (party) { M.toast("Previews don't work during a party."); return; }
      closePop();
      // Plays the last few seconds before the transition point, then the transition itself.
      const songs = pl.songs.map((s) => (s.id === a.id ? { ...s, tx } : s));
      const lead = Math.max(6, (tx.fade || 0) + 4);
      const outGuess = tx.out != null ? tx.out : (a.ms ? a.ms / 1000 - (tx.fade || 0) : 0);
      queue = songs;
      qi = i;
      start(songs[i], { startAt: Math.max(0, outGuess - lead) });
      M.toast('Previewing the transition…');
    });
  }

  $('mu-add').addEventListener('click', (e) => { if (current) addMenu(current, e.currentTarget); });
  window.addEventListener('focus', () => { if (started && !view.hidden) syncPlaylists(); });

  function toggleLike(s) {
    if (!s) return;
    let liked = read(LS.liked, []);
    if (liked.some((x) => x.id === s.id)) liked = liked.filter((x) => x.id !== s.id);
    else { const c = { ...s }; delete c.tx; liked.unshift(c); }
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
  // Two "decks", each with its own YouTube player and audio element. Normally only the active deck (D)
  // plays. For a crossfade, the next song starts on the other deck and the two fade into each other.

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

  function mkDeck(n) {
    const box = document.createElement('div');
    box.className = 'mu-yt-box';
    box.hidden = true;
    box.innerHTML = `<div id="mu-yt-${n}"></div>`;
    $('mu-media').insertBefore(box, $('mu-reacts'));
    const d = { n, box, audio: new Audio(), yt: null, using: null, song: null, cands: [], tryI: 0, fade: 1, startAt: 0, searched: false, waiters: [] };
    d.audio.preload = 'auto';
    const a = d.audio;
    a.addEventListener('playing', () => { if (d.using !== 'audio') return; d.waiters.splice(0).forEach((f) => f()); if (d === D) setState('playing'); });
    a.addEventListener('waiting', () => { if (d.using === 'audio' && d === D) setState('loading'); });
    a.addEventListener('pause', () => { if (d.using === 'audio' && d === D && !a.ended) setState('paused'); });
    a.addEventListener('ended', () => { if (d.using === 'audio' && d === D) ended(); });
    a.addEventListener('loadedmetadata', () => { if (d.using === 'audio' && d.startAt && d.startAt < a.duration) a.currentTime = d.startAt; });
    return d;
  }
  const decks = [mkDeck('a'), mkDeck('b')];
  let D = decks[0];
  const other = (d) => (d === decks[0] ? decks[1] : decks[0]);
  const waitPlaying = (d, ms) => new Promise((resolve) => { d.waiters.push(resolve); setTimeout(resolve, ms); });

  function applyVol(d) {
    const v = Math.max(0, Math.min(100, Math.round(vol * d.fade)));
    d.audio.volume = v / 100;
    try { d.yt?.setVolume?.(v); } catch {}
  }

  function showMedia() {
    const art = !D.using || D.using === 'audio';
    $('mu-empty').hidden = !!current;
    $('mu-art').hidden = !current || !art;
    for (const d of decks) {
      d.box.hidden = d.using !== 'yt';
      d.box.classList.toggle('front', d === D);
    }
  }

  const ytCache = new Map();
  function findVideos(s) {
    if (s.yt) return Promise.resolve([s.yt]);
    let p = ytCache.get(s.id);
    if (!p) {
      p = M.api(`/api/music/yt?q=${encodeURIComponent(s.artist + ' ' + s.title)}&secs=${Math.round((s.ms || 0) / 1000)}`).then((d) => (d.items || []).map((x) => x.id));
      p.catch(() => ytCache.delete(s.id));
      ytCache.set(s.id, p);
    }
    return p;
  }

  function onYTState(d, st) {
    if (d.using !== 'yt') return;
    if (st === YT.PlayerState.PLAYING) {
      d.waiters.splice(0).forEach((f) => f());
      if (d.fresh) { d.fresh = false; applyVol(d); }
    }
    if (d !== D) { if (st === YT.PlayerState.ENDED) stopDeck(d); return; }
    if (st === YT.PlayerState.PLAYING) setState('playing');
    else if (st === YT.PlayerState.BUFFERING) setState('loading');
    else if (st === YT.PlayerState.PAUSED) setState('paused');
    else if (st === YT.PlayerState.ENDED) ended();
  }

  async function onYTError(d) {
    if (d.using !== 'yt') return;
    // This video can't be embedded: try the next match, then a search, then the preview.
    d.tryI++;
    if (d.tryI < d.cands.length) { d.yt.loadVideoById({ videoId: d.cands[d.tryI], startSeconds: d.startAt || 0 }); return; }
    const s = d.song;
    if (s?.yt && !d.searched) {
      d.searched = true;
      try {
        const res = await M.api(`/api/music/yt?q=${encodeURIComponent(s.artist + ' ' + s.title)}&secs=${Math.round((s.ms || 0) / 1000)}`);
        const more = (res.items || []).map((x) => x.id).filter((id) => !d.cands.includes(id));
        if (d.song === s && more.length) { d.cands.push(...more); d.yt.loadVideoById({ videoId: d.cands[d.tryI], startSeconds: d.startAt || 0 }); return; }
      } catch {}
    }
    if (d.song === s) playPreview(d);
  }

  async function ytPlay(d, id) {
    try { await loadYT(); } catch { playPreview(d); return; }
    d.using = 'yt';
    d.fresh = true;
    showMedia();
    const startSeconds = Math.max(0, Math.floor(d.startAt || 0));
    if (!d.yt) {
      await new Promise((resolve) => {
        d.yt = new YT.Player('mu-yt-' + d.n, {
          host: 'https://www.youtube-nocookie.com',
          videoId: id,
          playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, controls: 0, disablekb: 1, iv_load_policy: 3, start: startSeconds },
          events: {
            onReady: () => { applyVol(d); if (d.using === 'yt') d.yt.playVideo(); resolve(); },
            onStateChange: (e) => onYTState(d, e.data),
            onError: () => onYTError(d),
          },
        });
        setTimeout(resolve, 8000);
      });
    } else {
      applyVol(d);
      d.yt.loadVideoById({ videoId: id, startSeconds });
    }
  }

  function playPreview(d) {
    d.using = 'audio';
    try { d.yt?.stopVideo?.(); } catch {}
    showMedia();
    if (d === D) { $('mu-badge').hidden = false; $('mu-badge').textContent = '30-second preview'; }
    if (!d.song?.preview) { if (d === D) { setState('paused'); M.toast('No preview for this song.'); } return; }
    applyVol(d);
    d.audio.src = d.song.preview;
    d.audio.play().catch(() => { if (d === D) setState('paused'); });
  }

  async function deckLoad(d, s, startAt, mine) {
    d.song = s;
    d.startAt = startAt || 0;
    d.tryI = 0;
    d.searched = false;
    d.cands = [];
    if (d === D) $('mu-badge').hidden = true;
    if (mode === 'full' || !s.preview) {
      try {
        const cands = await findVideos(s);
        if (mine !== playToken) return;
        if (cands.length) { d.cands = cands.slice(); await ytPlay(d, cands[0]); return; }
      } catch {
        if (mine !== playToken) return;
        if (s.preview && !deckLoad.warned) { deckLoad.warned = true; M.toast("Full songs aren't available right now, so this plays a 30-second preview."); }
      }
    }
    if (mine === playToken) playPreview(d);
  }

  function stopDeck(d) {
    d.audio.pause();
    try { d.yt?.stopVideo?.(); } catch {}
    d.using = null;
    d.fade = 1;
    d.waiters.splice(0).forEach((f) => f());
    showMedia();
  }

  let fadeTimer = null;
  function cancelFade() {
    if (fadeTimer) { clearInterval(fadeTimer); fadeTimer = null; }
    for (const d of decks) if (d !== D && d.using) stopDeck(d);
    if (D.fade !== 1) { D.fade = 1; applyVol(D); }
  }
  // Moves deck volumes from where they are to where they should end, over `secs`. Equal-power curve,
  // so a crossfade doesn't dip in the middle.
  function ramp(secs, step, mine) {
    return new Promise((resolve) => {
      if (fadeTimer) clearInterval(fadeTimer);
      const t0 = performance.now();
      const tick = () => {
        if (mine !== playToken) { clearInterval(fadeTimer); fadeTimer = null; resolve(false); return; }
        const t = Math.min(1, (performance.now() - t0) / (secs * 1000));
        step(t);
        if (t >= 1) { clearInterval(fadeTimer); fadeTimer = null; resolve(true); }
      };
      fadeTimer = setInterval(tick, 50);
      tick();
    });
  }

  // Starts a song. opts: { startAt, fade (seconds), style: 'cross' | 'dip' | 'cut', party }
  async function start(s, opts = {}) {
    if (!s) return;
    current = s;
    prepared = null;
    write(LS.last, s);
    let recent = read(LS.recent, []).filter((r) => r.id !== s.id);
    const rc = { ...s };
    delete rc.tx;
    delete rc.by;
    recent.unshift(rc);
    write(LS.recent, recent.slice(0, 50));
    M.claimAudio('music');
    cancelFade();
    const mine = ++playToken;
    const from = D;
    const style = opts.style || 'cross';
    const blend = (opts.fade || 0) > 0 && from.using && (playing || muState === 'loading');
    renderNow();
    renderList();
    if (blend && style === 'dip') {
      const f0 = from.fade;
      const ok = await ramp(opts.fade / 2, (t) => { from.fade = f0 * Math.cos((t * Math.PI) / 2); applyVol(from); }, mine);
      if (!ok) return;
    }
    let to = from;
    if (blend && style === 'cross') to = other(from);
    else stopDeck(from);
    D = to;
    to.fade = blend ? 0 : 1;
    setState('loading');
    renderNow();
    await deckLoad(to, s, opts.startAt || 0, mine);
    if (mine !== playToken) return;
    if (!blend) return;
    await waitPlaying(to, 5000);
    if (mine !== playToken) return;
    if (style === 'cross') {
      const f0 = from.fade;
      const ok = await ramp(opts.fade, (t) => {
        from.fade = f0 * Math.cos((t * Math.PI) / 2);
        to.fade = Math.sin((t * Math.PI) / 2);
        applyVol(from);
        applyVol(to);
      }, mine);
      if (ok) stopDeck(from);
    } else {
      await ramp(opts.fade / 2, (t) => { to.fade = Math.sin((t * Math.PI) / 2); applyVol(to); }, mine);
    }
  }

  function pauseLocal() {
    cancelFade();
    if (D.using === 'yt') D.yt?.pauseVideo?.(); else D.audio.pause();
  }
  function resumeLocal() {
    M.claimAudio('music');
    if (D.using === 'yt') D.yt?.playVideo?.();
    else if (D.using === 'audio') D.audio.play().catch(() => {});
    else if (current) start(current);
  }
  M.onAudioClaim('music', () => {
    if (party && (playing || muState === 'loading')) party.away = true;
    if (playing || muState === 'loading') pauseLocal();
  });

  function ended() {
    if (party) { psend({ t: 'ended', key: party.key }); setState('paused'); return; }
    if (repeat && current) { seekLocal(0); resumeLocal(); return; }
    next(true);
  }

  // What plays after the current song: the same pick is used for the transition and for the song itself.
  function pickNext(auto) {
    if (!queue.length) return null;
    if (shuffle && queue.length > 1) {
      let n;
      do { n = Math.floor(Math.random() * queue.length); } while (n === qi);
      return { i: n, song: queue[n] };
    }
    if (qi + 1 < queue.length) return { i: qi + 1, song: queue[qi + 1] };
    return auto ? null : { i: 0, song: queue[0] };
  }
  const curTx = () => (current && queue[qi]?.id === current.id ? queue[qi].tx || null : null);

  function next(auto) {
    const nx = (auto && prepared) || pickNext(auto);
    if (!nx) { if (auto) setState('paused'); return; }
    const tx = curTx();
    qi = nx.i;
    // Skipping by hand still blends a little when crossfade is on, so it never just chops.
    start(nx.song, auto ? { startAt: tx?.in || 0 } : { fade: xfade ? Math.min(2, xfade) : 0 });
  }
  function prev() {
    if (pos() > 4 || !queue.length) { seekLocal(0); return; }
    qi = (qi - 1 + queue.length) % queue.length;
    start(queue[qi]);
  }
  const pos = () => (D.using === 'yt' ? D.yt?.getCurrentTime?.() || 0 : D.audio.currentTime || 0);
  const dur = () => (D.using === 'yt' ? D.yt?.getDuration?.() || 0 : D.audio.duration || 0);
  function seekLocal(t) {
    if (D.using === 'yt') D.yt?.seekTo?.(t, true);
    else if (D.using === 'audio') D.audio.currentTime = t;
  }

  // Watches for the moment to start the next song early: at the transition point the playlist set,
  // or `xfade` seconds before the end when crossfade is on.
  setInterval(() => {
    if (party || !current || !playing || repeat || fadeTimer || !D.using) return;
    const tx = curTx();
    if (!tx && !xfade) return;
    if (!tx && queue[qi]?.id !== current.id) return;
    const d = dur(), p = pos();
    if (!d || d < 15) return;
    const style = tx ? tx.style : 'cross';
    const fade = style === 'cut' ? 0 : tx ? tx.fade : xfade;
    const outAt = tx && tx.out != null ? Math.min(tx.out, d - 0.5) : d - Math.max(0.4, fade);
    if (!prepared && p >= outAt - 20) {
      prepared = pickNext(true);
      if (prepared && mode === 'full') findVideos(prepared.song).catch(() => {});
    }
    if (p >= outAt && prepared) {
      const nx = prepared;
      prepared = null;
      qi = nx.i;
      start(nx.song, { fade, style, startAt: tx?.in || 0 });
    }
  }, 250);

  // ----- controls go through here, so during a party they're sent to everyone instead
  const ctl = {
    play(items, i) {
      if (party) {
        if (partyCan()) {
          const rest = shuffle ? items.filter((_, j) => j !== i).sort(() => Math.random() - 0.5) : items.slice(i + 1);
          psend({ t: 'play', song: items[i], then: rest });
        } else { psend({ t: 'queue-add', song: items[i] }); M.toast('Added to the party queue'); }
        return;
      }
      queue = items.slice();
      qi = i;
      start(queue[qi]);
    },
    toggle() {
      if (party) {
        if (party.away) { party.away = false; applyParty(true); return; }
        if (!party.st?.song) { M.toast('Pick a song to start the party'); return; }
        if (!partyCan()) { M.toast('Only the host can pause the party.'); return; }
        psend(party.st.playing ? { t: 'pause', pos: pos() } : { t: 'resume', pos: pos() });
        return;
      }
      if (playing) pauseLocal(); else resumeLocal();
    },
    next() { if (party) { partyCan() ? psend({ t: 'next' }) : M.toast('Only the host can skip.'); return; } next(false); },
    prev() { if (party) { partyCan() ? psend({ t: 'prev' }) : M.toast('Only the host can skip.'); return; } prev(); },
    seek(t) { if (party) { partyCan() ? psend({ t: 'seek', pos: t }) : M.toast('Only the host can skip around.'); return; } seekLocal(t); },
  };

  let muState = 'paused';
  function setState(st) {
    muState = st;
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
  $('mu-pos').addEventListener('change', () => { ctl.seek((dur() * $('mu-pos').value) / 1000); seeking = false; });

  function renderNow() {
    showMedia();
    if (!current) return;
    const s = current;
    const art = s.art || (s.yt ? `https://i.ytimg.com/vi/${s.yt}/hqdefault.jpg` : '');
    $('mu-art').src = art;
    $('mu-bar-art').src = s.thumb || art;
    $('mu-backdrop').style.backgroundImage = art ? `url("${art}")` : '';
    $('mu-title').textContent = s.title;
    $('mu-artist').textContent = s.artist + (s.album ? ' · ' + s.album : '');
    $('mu-bar-title').textContent = s.title;
    $('mu-bar-artist').textContent = s.artist;
    $('mu-like').classList.toggle('on', read(LS.liked, []).some((x) => x.id === s.id));
    if ('mediaSession' in navigator && art) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: s.title, artist: s.artist, album: s.album, artwork: [{ src: art, sizes: '600x600', type: 'image/jpeg' }] });
    }
  }

  function renderToggles() {
    document.querySelectorAll('#mu-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === mode));
    $('mu-shuffle').classList.toggle('on', shuffle);
    $('mu-repeat').classList.toggle('on', repeat);
    $('mu-settings').classList.toggle('on', xfade > 0);
  }

  function setMode(m) {
    if (m === mode) return;
    mode = m;
    write(LS.mode, mode);
    renderToggles();
    if (current && (playing || D.using) && !party) start(current);
    else if (party) applyParty(true);
  }

  $('mu-toggle').addEventListener('click', () => ctl.toggle());
  $('mu-next').addEventListener('click', () => ctl.next());
  $('mu-prev').addEventListener('click', () => ctl.prev());
  $('mu-like').addEventListener('click', () => toggleLike(current));
  $('mu-shuffle').addEventListener('click', () => { shuffle = !shuffle; write(LS.shuffle, shuffle); prepared = null; renderToggles(); });
  $('mu-repeat').addEventListener('click', () => { repeat = !repeat; write(LS.repeat, repeat); renderToggles(); });
  $('mu-mode').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) setMode(b.dataset.v); });
  $('mu-vol').value = vol;
  $('mu-vol').addEventListener('input', (e) => {
    vol = +e.target.value;
    write(LS.vol, vol);
    decks.forEach(applyVol);
  });
  if ('mediaSession' in navigator) {
    const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
    h('nexttrack', () => ctl.next());
    h('previoustrack', () => ctl.prev());
  }

  // ----- settings: crossfade length
  $('mu-settings').addEventListener('click', (e) => {
    const pop = popAt(e.currentTarget, `
      <div class="mu-pop-title">Play</div>
      <div class="seg mu-tx-style" data-pmode><button type="button" data-v="full">Full songs</button><button type="button" data-v="preview">30-second previews</button></div>
      <div class="mu-pop-title">Song transitions</div>
      <label class="mu-tx-field">Crossfade <input type="range" min="0" max="12" step="1" data-x value="${xfade}"><b data-xv></b></label>
      <p class="muted small mu-pop-note">Songs blend into each other instead of stopping and starting. Set it to 0 to turn it off.
      For a custom transition between two songs, open a playlist and tap the arrows button next to a song.</p>`, 300);
    const pm = pop.querySelector('[data-pmode]');
    const showMode = () => pm.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === mode));
    showMode();
    pm.addEventListener('click', (ev) => { const b = ev.target.closest('[data-v]'); if (b) { setMode(b.dataset.v); showMode(); } });
    const x = pop.querySelector('[data-x]');
    const show = () => { pop.querySelector('[data-xv]').textContent = +x.value ? x.value + 's' : 'Off'; };
    show();
    x.addEventListener('input', () => { xfade = +x.value; write(LS.xfade, xfade); prepared = null; show(); renderToggles(); });
  });

  // ----- looks
  function applyTheme() {
    view.classList.toggle('mu-th-spotify', theme === 'spotify');
    view.classList.toggle('mu-th-ytm', theme === 'ytm');
    document.querySelectorAll('#mu-theme button').forEach((b) => b.classList.toggle('on', b.dataset.v === theme));
    $('mu-q').placeholder = theme === 'spotify' ? 'What do you want to play?' : theme === 'ytm' ? 'Search songs, albums, artists' : 'Search songs, artists or albums';
    const labels = theme === 'ytm' ? ['Up next', 'Liked', 'Library', 'History', 'Party'] : theme === 'spotify' ? ['Songs', 'Liked Songs', 'Your Library', 'Recents', 'Jam'] : ['Songs', 'Liked', 'Playlists', 'Recent', 'Party'];
    document.querySelectorAll('#mu-pane button').forEach((b, i) => { b.textContent = labels[i]; });
  }
  $('mu-theme').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    theme = b.dataset.v;
    write(LS.theme, theme);
    applyTheme();
  });
  applyTheme();

  // ---------------------------------------------------------------- listening party

  let party = null;   // { ws, code, me, host, mode, people, st, key, offset, chat, away, left, tries }
  const partyCan = () => !!party && (party.mode === 'all' || party.host === party.me);
  const psend = (o) => { if (party?.ws?.readyState === 1) party.ws.send(JSON.stringify(o)); };
  const partyNow = () => Date.now() + (party?.offset || 0);
  const expectedPos = () => { const st = party.st; return st.playing ? st.pos + (partyNow() - st.at) / 1000 : st.pos; };

  async function startParty(btn) {
    if (btn) btn.disabled = true;
    try {
      const d = await req('POST', '/api/music/party');
      joinParty(d.code, true);
    } catch (e) { M.toast(e.message); if (btn) btn.disabled = false; }
  }

  function joinParty(code, fresh) {
    leaveParty(true);
    party = { code, me: 0, host: 0, mode: 'host', people: [], st: null, key: -1, offset: 0, chat: [], away: false, left: false, tries: 0, fresh, unread: 0 };
    connectParty();
    setPane('party');
    renderPartyBtn();
  }

  function connectParty() {
    const p = party;
    const base = String(window.WINEDOG_API || '').replace(/^http/, 'ws');
    const ws = new WebSocket(`${base}/api/music/party/ws?code=${encodeURIComponent(p.code)}&t=${encodeURIComponent(localStorage.getItem('winedog_token') || '')}`);
    p.ws = ws;
    ws.onmessage = (ev) => {
      if (party !== p) return;
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      onPartyMsg(m);
    };
    ws.onopen = () => { p.tries = 0; };
    ws.onclose = () => {
      if (party !== p || p.left) return;
      if (p.tries++ < 5) setTimeout(() => { if (party === p && !p.left) connectParty(); }, 800 * p.tries);
      else { M.toast('Lost the party connection.'); leaveParty(); }
    };
  }

  function leaveParty(quiet) {
    if (!party) return;
    party.left = true;
    try { party.ws?.close(); } catch {}
    party = null;
    renderPartyBtn();
    if (!quiet) { pauseLocal(); setState('paused'); M.toast('You left the party'); }
    if (pane === 'party') renderList();
  }

  function onPartyMsg(m) {
    if (m.t === 'hello') {
      party.me = m.you;
      party.offset = m.now - Date.now();
      party.chat = m.chat || [];
      if (party.fresh) {
        party.fresh = false;
        // The party starts with whatever was playing here.
        if (current) psend({ t: 'play', song: current, pos: pos(), then: queue[qi]?.id === current.id ? queue.slice(qi + 1, qi + 200) : [] });
      }
      renderParty(true);
    } else if (m.t === 'people') {
      party.host = m.host;
      party.mode = m.mode;
      party.people = m.people;
      renderParty();
    } else if (m.t === 'state') {
      party.offset = party.offset * 0.7 + (m.now - Date.now()) * 0.3;
      party.st = m;
      party.host = m.host;
      party.mode = m.mode;
      applyParty();
      renderParty();
    } else if (m.t === 'chat') {
      party.chat.push(m.m);
      if (party.chat.length > 80) party.chat.shift();
      if (pane !== 'party' || view.hidden) { party.unread++; renderPartyBtn(); }
      renderPartyChat();
    } else if (m.t === 'react') {
      floatReact(m.e);
    } else if (m.t === 'error') {
      M.toast(m.msg);
      if (m.fatal) { party.left = true; leaveParty(true); }
    }
  }

  // Makes this player match the party: same song, playing or paused, and within a couple of seconds.
  function applyParty(force) {
    const st = party?.st;
    if (!st) return;
    if (!st.song) {
      party.key = st.key;
      if (playing || muState === 'loading') pauseLocal();
      return;
    }
    if (party.away) return;
    if (force || st.key !== party.key) {
      party.key = st.key;
      const mine = playToken + 1;
      start(st.song, { startAt: expectedPos() }).then(() => {
        if (playToken === mine && party && !party.st.playing) pauseLocal();
      });
      return;
    }
    if (st.playing && !playing && muState !== 'loading') { seekLocal(expectedPos()); resumeLocal(); }
    else if (!st.playing && (playing || muState === 'loading')) { pauseLocal(); seekLocal(st.pos); }
    else if (st.playing && Math.abs(pos() - expectedPos()) > 2) seekLocal(expectedPos());
  }
  setInterval(() => {
    if (!party?.st?.song || party.away || !playing || seeking) return;
    if (Math.abs(pos() - expectedPos()) > 2.5) seekLocal(expectedPos());
  }, 3000);

  function renderPartyBtn() {
    const b = $('mu-party-btn');
    b.classList.toggle('on', !!party);
    b.querySelector('span').textContent = party ? `Party ${party.code}${party.unread ? ` · ${party.unread} new` : ''}` : (theme === 'spotify' ? 'Start a Jam' : 'Listen together');
  }
  $('mu-party-btn').addEventListener('click', () => setPane('party'));

  const REACTS = ['🔥', '❤️', '😂', '👏', '🎉', '😭'];
  function floatReact(e) {
    const el = document.createElement('span');
    el.className = 'mu-react';
    el.textContent = e;
    el.style.left = 10 + Math.random() * 80 + '%';
    $('mu-reacts').append(el);
    setTimeout(() => el.remove(), 2600);
  }

  // The Party pane is built once and then only its parts change, so typing in the chat isn't interrupted.
  function renderParty(rebuild) {
    if (pane !== 'party') return;
    const box = $('mu-list');
    box.classList.add('mu-party-pane');
    if (!party) {
      if (!box.querySelector('#mu-pt-out')) {
        box.innerHTML = `
          <div id="mu-pt-out" class="mu-pt-intro">
            <div class="mu-pt-ico">${ICON.party}</div>
            <h3>Listen together</h3>
            <p class="muted small">Start a party and send friends the code. Everyone hears the same song at the same moment, can add songs to the queue and chat.</p>
            <button type="button" class="primary" data-pt-start>Start a party</button>
            <form class="mu-pop-form" data-pt-join><input maxlength="5" placeholder="Party code" style="text-transform:uppercase" value="${esc(pendingParty)}"><button type="submit" class="small">Join</button></form>
          </div>`;
        box.querySelector('[data-pt-start]').addEventListener('click', (e) => startParty(e.currentTarget));
        box.querySelector('[data-pt-join]').addEventListener('submit', (e) => {
          e.preventDefault();
          const code = e.target.querySelector('input').value.toUpperCase().replace(/[^A-Z]/g, '');
          if (code.length !== 5) { M.toast('Party codes are 5 letters.'); return; }
          pendingParty = '';
          joinParty(code, false);
        });
      }
      return;
    }
    party.unread = 0;
    renderPartyBtn();
    if (rebuild || !box.querySelector('#mu-pt-in')) {
      box.innerHTML = `
        <div id="mu-pt-in">
          <div class="mu-pt-top">
            <div><div class="muted small">Party code</div><div class="mu-code">${esc(party.code)}</div></div>
            <div class="mu-pt-top-btns">
              <button type="button" class="small" data-pt-copy>${ICON.link}Copy link</button>
              <button type="button" class="small danger" data-pt-leave>Leave</button>
            </div>
          </div>
          <div class="mu-pt-people" id="mu-pt-people"></div>
          <div class="mu-pt-mode" id="mu-pt-mode"></div>
          <div class="mu-pt-reacts">${REACTS.map((r) => `<button type="button" data-react="${r}">${r}</button>`).join('')}</div>
          <div class="mu-pt-sec"><h3>Up next</h3><button type="button" class="linkbtn small" data-pt-clear hidden>Clear</button></div>
          <div class="mu-pt-queue" id="mu-pt-queue"></div>
          <div class="mu-pt-sec"><h3>Chat</h3></div>
          <div class="mu-pt-chat" id="mu-pt-chat"></div>
          <form class="mu-pop-form mu-pt-say" data-pt-say><input maxlength="300" placeholder="Say something"><button type="submit" class="small">Send</button></form>
        </div>`;
      box.querySelector('[data-pt-copy]').addEventListener('click', () => copyText(siteLink('party', party.code), 'Party link'));
      box.querySelector('[data-pt-leave]').addEventListener('click', () => leaveParty());
      box.querySelector('[data-pt-clear]').addEventListener('click', () => psend({ t: 'queue-clear' }));
      box.querySelector('.mu-pt-reacts').addEventListener('click', (e) => { const b = e.target.closest('[data-react]'); if (b) psend({ t: 'react', e: b.dataset.react }); });
      box.querySelector('[data-pt-say]').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = e.target.querySelector('input');
        const text = input.value.trim();
        if (text) psend({ t: 'chat', text });
        input.value = '';
      });
      $('mu-pt-mode').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) psend({ t: 'mode', mode: b.dataset.v }); });
      $('mu-pt-people').addEventListener('click', (e) => {
        const b = e.target.closest('[data-host]');
        if (b && party.host === party.me) confirmMenu(b, `Make ${b.dataset.name} the host?`, 'Make host', () => psend({ t: 'host', id: +b.dataset.host }));
      });
      $('mu-pt-queue').addEventListener('click', (e) => {
        const rm = e.target.closest('[data-qrm]');
        if (rm) { psend({ t: 'queue-rm', i: +rm.dataset.qrm }); return; }
        const up = e.target.closest('[data-qup]');
        if (up) { const i = +up.dataset.qup; psend({ t: 'queue-move', i, to: i - 1 }); return; }
        const row = e.target.closest('[data-qplay]');
        if (row && partyCan()) { const i = +row.dataset.qplay; const q = party.st.queue; psend({ t: 'play', song: q[i].song, then: q.slice(i + 1).map((x) => x.song) }); }
      });
      renderPartyChat();
    }
    const amHost = party.host === party.me;
    $('mu-pt-people').innerHTML = party.people.map((p) => `
      <span class="mu-person${p.id === party.host ? ' host' : ''}" ${amHost && p.id !== party.me ? `data-host="${p.id}" data-name="${esc(p.name)}" title="Make host"` : ''}>${avatar(p)}<span>${esc(p.name)}${p.id === party.me ? ' (you)' : ''}</span>${p.id === party.host ? '<b title="Host">★</b>' : ''}</span>`).join('');
    $('mu-pt-mode').innerHTML = amHost
      ? `<span class="muted small">Who controls the music</span><div class="seg"><button type="button" data-v="host" class="${party.mode === 'host' ? 'on' : ''}">Just me</button><button type="button" data-v="all" class="${party.mode === 'all' ? 'on' : ''}">Everyone</button></div>`
      : `<span class="muted small">${party.mode === 'all' ? 'Everyone can play, pause and skip.' : 'The host controls the music. You can add songs to the queue.'}</span>`;
    const q = party.st?.queue || [];
    const can = partyCan();
    const myName = party.people.find((p) => p.id === party.me)?.name;
    box.querySelector('[data-pt-clear]').hidden = !can || !q.length;
    $('mu-pt-queue').innerHTML = (party.away ? '<p class="mu-pt-away">You paused the party here. Press play to catch up with everyone.</p>' : '')
      + (party.st?.song ? `<div class="mu-row on"><div class="mu-thumb">${party.st.song.thumb ? `<img src="${esc(party.st.song.thumb)}" alt="">` : ICON.note}</div><div class="mu-meta"><div class="mu-name">${esc(party.st.song.title)}</div><div class="muted small">${esc(party.st.song.artist)}${party.st.song.by ? ` · picked by ${esc(party.st.song.by)}` : ''}</div></div><span class="muted small">${party.st.playing ? 'Playing' : 'Paused'}</span><span></span></div>` : '<p class="muted small">Nothing playing yet. Pick any song from Songs, Liked or a playlist.</p>')
      + q.map((x, i) => `
        <div class="mu-row" data-qplay="${i}">
          <div class="mu-thumb">${x.song.thumb ? `<img src="${esc(x.song.thumb)}" alt="" loading="lazy">` : ICON.note}<span class="mu-num">${i + 1}</span></div>
          <div class="mu-meta"><div class="mu-name">${esc(x.song.title)}</div><div class="muted small">${esc(x.song.artist)} · added by ${esc(x.by)}</div></div>
          <span class="muted small">${x.song.ms ? fmt(x.song.ms / 1000) : ''}</span>
          <span class="mu-row-btns">${can && i ? `<button type="button" class="linkbtn mu-rowbtn" data-qup="${i}" title="Move up">↑</button>` : ''}${can || x.by === myName ? `<button type="button" class="linkbtn mu-rowbtn" data-qrm="${i}" title="Remove">×</button>` : ''}</span>
        </div>`).join('');
  }

  function renderPartyChat() {
    const box = $('mu-pt-chat');
    if (!box || !party) return;
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = party.chat.map((m) => (m.sys ? `<div class="mu-msg sys">${esc(m.text)}</div>` : `<div class="mu-msg"><b style="color:${esc(m.color)}">${esc(m.name)}</b> ${esc(m.text)}</div>`)).join('')
      || '<p class="muted small">No messages yet.</p>';
    if (atEnd) box.scrollTop = box.scrollHeight;
  }

  // ---------------------------------------------------------------- tab

  function showTab() {
    renderPartyBtn();
    if (pendingShare) {
      const code = pendingShare;
      pendingShare = '';
      joinShared(code).catch((e) => M.toast(e.message));
    }
    if (pendingParty && !party) setPane('party');
    if (started) { syncPlaylists(); if (pane === 'party') renderParty(); return; }
    started = true;
    syncPlaylists();
    renderToggles();
    setState('paused');
    if (pane !== 'party') showList('Top songs', topSongs);
    else topSongs().then((r) => { list = r; }).catch(() => {});
    const last = read(LS.last, null);
    if (last) { current = last; renderNow(); }
  }
  M.register('music', { show: showTab });

  // For the Music window in VR (assets/vr-apps.js).
  window.WDMusic = {
    init: () => { if (!started) showTab(); },
    state: () => ({
      current, playing, loading: muState === 'loading', list, listTitle, pos: pos(), dur: dur(), mode, shuffle, repeat,
      liked: read(LS.liked, []), recent: read(LS.recent, []), preview: D.using === 'audio',
    }),
    search(q) { q = (q || '').trim(); if (q) showList(`Results for "${q}"`, () => searchSongs(q)); else showList('Top songs', topSongs); },
    playFrom(items, i) { ctl.play(items, i); },
    toggle() { ctl.toggle(); },
    next: () => ctl.next(), prev: () => ctl.prev(), seek: (t) => ctl.seek(t),
    like: toggleLike,
    isLiked: (s) => !!s && read(LS.liked, []).some((x) => x.id === s.id),
    setMode,
    toggleShuffle() { shuffle = !shuffle; write(LS.shuffle, shuffle); prepared = null; renderToggles(); },
    toggleRepeat() { repeat = !repeat; write(LS.repeat, repeat); renderToggles(); },
  };
})();
