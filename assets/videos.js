// Videos tab: plays YouTube videos through YouTube's official privacy-enhanced embed,
// with a queue, history, theater mode, transcript, WineDog captions and ambient mode.
(() => {
  const $ = (id) => document.getElementById(id);
  const LS = {
    queue: 'wd_vid_queue', history: 'wd_vid_history', theater: 'wd_vid_theater',
    titles: 'wd_vid_titles', opts: 'wd_vid_opts', pane: 'wd_vid_pane',
    mini: 'wd_vid_mini',
  };
  const MAX_HISTORY = 40;
  const DEFAULT_OPTS = {
    cc: false,
    ccSize: 'm', ccBg: 'box', ccPos: 'bottom', ccFont: 'sans', ccLang: 'en',
  };

  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const opts = () => ({ ...DEFAULT_OPTS, ...read(LS.opts, {}) });
  const setOpt = (patch) => { write(LS.opts, { ...read(LS.opts, {}), ...patch }); applyOpts(); };

  let player = null;
  let apiReady = null;
  let current = null;        // { id, start, list }
  let ticker = 0;
  let lines = [];            // transcript lines for the current video
  let tracks = [];
  let lastLine = -1;
  let userScrolledAt = 0;
  // Watch party hooks (assets/watch-party.js). Each returns true when the party handled it.
  let hooks = {};
  let quietUntil = 0;         // our own pause/seek calls don't count as the viewer's

  // ---------------------------------------------------------------- links

  // Accepts youtu.be, youtube.com/watch, /shorts, /embed, /live links, or a bare 11-character id.
  function parse(input) {
    const text = String(input || '').trim();
    if (!text) return null;
    if (/^[\w-]{11}$/.test(text)) return { id: text, start: 0 };
    let url;
    try { url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text); } catch { return null; }
    const host = url.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (url.pathname === '/watch') id = url.searchParams.get('v');
      else {
        const m = url.pathname.match(/^\/(shorts|embed|live|v)\/([\w-]{11})/);
        if (m) id = m[2];
      }
      if (!id && url.pathname === '/playlist' && url.searchParams.get('list')) {
        return { id: null, list: url.searchParams.get('list'), start: 0 };
      }
    }
    if (!id || !/^[\w-]{11}$/.test(id)) return null;
    const t = url.searchParams.get('t') || url.searchParams.get('start') || '';
    let start = 0;
    const hms = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
    if (hms) start = (+hms[1] || 0) * 3600 + (+hms[2] || 0) * 60 + (+hms[3] || 0);
    return { id, start, list: url.searchParams.get('list') || null };
  }

  const thumb = (id, name = 'mqdefault') => `https://i.ytimg.com/vi/${id}/${name}.jpg`;
  const keyOf = (v) => v.id || 'list:' + v.list;
  const watchUrl = (v) => v.id
    ? `https://www.youtube.com/watch?v=${v.id}${v.list ? '&list=' + encodeURIComponent(v.list) : ''}${v.start ? '&t=' + v.start + 's' : ''}`
    : `https://www.youtube.com/playlist?list=${encodeURIComponent(v.list)}`;
  const fmtTime = (s) => {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
  };

  // Video titles come from YouTube's public oEmbed lookup and are remembered.
  const titles = read(LS.titles, {});
  async function titleFor(v) {
    const key = keyOf(v);
    if (titles[key]) return titles[key];
    try {
      const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(watchUrl(v)));
      if (r.ok) {
        const data = await r.json();
        titles[key] = data.title;
        const keys = Object.keys(titles);
        if (keys.length > 300) delete titles[keys[0]];
        write(LS.titles, titles);
        return data.title;
      }
    } catch {}
    return v.id ? 'YouTube video' : 'YouTube playlist';
  }

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 2500);
  }

  // ---------------------------------------------------------------- player

  function loadApi() {
    if (apiReady) return apiReady;
    apiReady = new Promise((resolve, reject) => {
      if (window.YT && window.YT.Player) return resolve();
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { apiReady = null; reject(new Error('api')); };
      setTimeout(() => { if (!(window.YT && window.YT.Player)) { apiReady = null; reject(new Error('timeout')); } }, 12000);
      document.head.append(s);
    });
    return apiReady;
  }

  function onState(e) {
    hooks.state?.(e.data, Date.now() < quietUntil);
    if (e.data === 0 /* ended */ && hooks.ended?.()) return;
    if (e.data === 0 /* ended */ && !current?.list) playNext(true);
    // Playlists change video on their own; follow along.
    if (e.data === 1 && current?.list) {
      try {
        const vid = player.getVideoData()?.video_id;
        if (vid && vid !== current.id) { current = { ...current, id: vid }; afterVideoChange(); }
      } catch {}
    }
  }

  function onError(e) {
    const msg = {
      2: "That link doesn't point to a valid video.",
      5: "This video can't play here.",
      100: 'That video was removed or is private.',
      101: "The owner doesn't allow this video to play on other sites. Use the open-on-YouTube button.",
      150: "The owner doesn't allow this video to play on other sites. Use the open-on-YouTube button.",
    }[e.data] || "This video couldn't be played.";
    $('vid-error').textContent = msg;
  }

  async function play(v, { addToHistory = true } = {}) {
    $('vid-error').textContent = '';
    current = v;
    $('vid-empty').hidden = true;
    if (addToHistory) {
      write(LS.history, [{ id: v.id, list: v.list || null }, ...read(LS.history, []).filter((h) => keyOf(h) !== keyOf(v))].slice(0, MAX_HISTORY));
    }
    afterVideoChange();

    try { await loadApi(); } catch {
      $('vid-error').textContent = "Couldn't load the YouTube player. Check your connection.";
      return;
    }
    const vars = { autoplay: 1, rel: 0, playsinline: 1, start: v.start || 0, cc_load_policy: 0, iv_load_policy: 3 };
    if (v.list) { vars.listType = 'playlist'; vars.list = v.list; }
    if (player && player.loadVideoById && !v.list && !player.__list) {
      player.loadVideoById({ videoId: v.id, startSeconds: v.start || 0 });
    } else {
      // Playlists (or switching away from one) need a fresh player.
      if (player) { try { player.destroy(); } catch {} player = null; }
      const holder = document.createElement('div');
      holder.id = 'vid-player';
      $('vid-player').replaceWith(holder);
      player = new YT.Player('vid-player', {
        host: 'https://www.youtube-nocookie.com',
        videoId: v.id || undefined,
        playerVars: vars,
        events: { onStateChange: onState, onError },
      });
      player.__list = !!v.list;
    }
    clearInterval(ticker);
    ticker = setInterval(tick, 250);
  }

  // Everything that depends on which video is showing.
  function afterVideoChange() {
    const v = current;
    $('vid-title').textContent = titles[keyOf(v)] || '';
    $('vid-mini-title').textContent = titles[keyOf(v)] || '';
    titleFor(v).then((t) => { if (current === v) { $('vid-title').textContent = t; $('vid-mini-title').textContent = t; } renderLists(); });
    window.WDAmbient?.setVideo(v.id);
    renderLists();
    loadTranscript();
  }

  function playNext(auto) {
    if (hooks.next?.(auto)) return;
    const q = read(LS.queue, []);
    if (!q.length) { if (!auto) toast('The queue is empty'); return; }
    const [nextV, ...rest] = q;
    write(LS.queue, rest);
    play({ id: nextV.id, list: nextV.list || null, start: 0 });
  }

  function now() {
    try { return player?.getCurrentTime?.() || 0; } catch { return 0; }
  }

  function seek(t) {
    try { player.seekTo(t, true); player.playVideo(); } catch {}
  }

  // ---------------------------------------------------------------- transcript

  async function loadTranscript() {
    lines = [];
    tracks = [];
    lastLine = -1;
    $('tr-list').replaceChildren();
    $('vid-cc').hidden = true;
    const v = current;
    if (!v?.id) { $('tr-status').textContent = 'Transcripts are available once a video is playing.'; return; }
    $('tr-status').textContent = 'Loading transcript…';
    const token = localStorage.getItem('winedog_token');
    try {
      const r = await fetch(`${window.WINEDOG_API}/api/transcript?v=${v.id}&lang=${encodeURIComponent(opts().ccLang)}`, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      const data = await r.json().catch(() => ({}));
      if (current !== v) return;
      if (!r.ok) { $('tr-status').textContent = data.error || "This video's transcript isn't available."; renderLangs(); return; }
      lines = data.lines || [];
      tracks = data.tracks || [];
      renderLangs(data.lang);
      renderTranscript();
      $('tr-status').textContent = lines.length ? '' : "This video doesn't have a transcript.";
    } catch {
      if (current === v) $('tr-status').textContent = "Couldn't reach the server for the transcript.";
    }
  }

  function renderLangs(selected) {
    const sel = $('cc-lang');
    sel.replaceChildren();
    if (!tracks.length) {
      const o = document.createElement('option');
      o.textContent = 'No captions';
      sel.append(o);
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    for (const t of tracks) {
      const o = document.createElement('option');
      o.value = t.lang;
      o.textContent = t.name + (t.auto ? ' (auto)' : '');
      if (t.lang === selected) o.selected = true;
      sel.append(o);
    }
  }

  function renderTranscript() {
    const q = $('tr-search').value.trim().toLowerCase();
    const list = $('tr-list');
    const rows = [];
    lines.forEach((l, i) => {
      if (q && !l.text.toLowerCase().includes(q)) return;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'tr-line';
      row.dataset.i = i;
      const time = document.createElement('span');
      time.className = 'tr-time';
      time.textContent = fmtTime(l.start);
      const text = document.createElement('span');
      text.className = 'tr-text';
      if (q) {
        const lower = l.text.toLowerCase();
        let pos = 0, idx;
        while ((idx = lower.indexOf(q, pos)) !== -1) {
          text.append(l.text.slice(pos, idx));
          const mk = document.createElement('mark');
          mk.textContent = l.text.slice(idx, idx + q.length);
          text.append(mk);
          pos = idx + q.length;
        }
        text.append(l.text.slice(pos));
      } else text.textContent = l.text;
      row.append(time, text);
      row.addEventListener('click', () => seek(l.start));
      rows.push(row);
    });
    list.replaceChildren(...rows);
    if (q) $('tr-status').textContent = rows.length ? `${rows.length} match${rows.length === 1 ? '' : 'es'}` : 'No matches.';
    else if (lines.length) $('tr-status').textContent = '';
    lastLine = -1;
  }

  function lineAt(t) {
    // Last line that has started by time t.
    let lo = 0, hi = lines.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].start <= t + 0.05) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  // ---------------------------------------------------------------- every 250ms while playing

  function tick() {
    if (!player || !current) return;
    const t = now();
    hooks.tick?.(t, Date.now() < quietUntil);
    const i = lines.length ? lineAt(t) : -1;
    const o = opts();

    // WineDog captions
    const cc = $('vid-cc');
    const active = i >= 0 && t < lines[i].start + Math.max(lines[i].dur, 1.2) + 0.4;
    if (o.cc && active) {
      if (cc.firstChild.textContent !== lines[i].text) cc.firstChild.textContent = lines[i].text;
      cc.hidden = false;
    } else cc.hidden = true;

    // Transcript highlight
    if (i !== lastLine) {
      document.querySelectorAll('.tr-line.on').forEach((el) => el.classList.remove('on'));
      const row = document.querySelector(`.tr-line[data-i="${i}"]`);
      if (row) {
        row.classList.add('on');
        if ($('tr-follow').checked && Date.now() - userScrolledAt > 4000) {
          const list = $('tr-list');
          list.scrollTo({ top: row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2, behavior: 'smooth' });
        }
      }
      lastLine = i;
    }
  }

  // ---------------------------------------------------------------- options

  function applyOpts() {
    const o = opts();
    const wrap = $('videos-wrap');
    for (const k of ['ccSize', 'ccBg', 'ccPos', 'ccFont']) wrap.dataset[k] = o[k];
    $('vid-cc-btn').classList.toggle('on', !!o.cc);
    $('vid-cc-btn').title = o.cc ? 'Turn off WineDog captions' : 'WineDog captions';
    document.querySelectorAll('#cc-panel .seg[data-opt]').forEach((seg) => {
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === o[seg.dataset.opt]));
    });
    if (!o.cc) $('vid-cc').hidden = true;
  }

  // ---------------------------------------------------------------- queue + history

  function item(v, actions) {
    const row = document.createElement('div');
    row.className = 'vid-item';
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.classList.add('broken'), { once: true });
    if (v.id) img.src = thumb(v.id); else img.classList.add('broken');
    const name = document.createElement('div');
    name.className = 'vid-item-title';
    name.dataset.k = keyOf(v);
    name.textContent = titles[keyOf(v)] || (v.id ? 'YouTube video' : 'YouTube playlist');
    row.append(img, name);
    const btns = document.createElement('div');
    btns.className = 'vid-item-actions';
    for (const [label, title, fn] of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'linkbtn';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      btns.append(b);
    }
    row.append(btns);
    row.addEventListener('click', () => userPlay({ id: v.id, list: v.list || null, start: 0 }));
    return row;
  }

  function renderLists() {
    const q = read(LS.queue, []);
    const h = read(LS.history, []);
    $('vid-queue').replaceChildren(...q.map((v, i) => item(v, [
      ['↑', 'Move up', () => { if (i > 0) { const a = read(LS.queue, []); [a[i - 1], a[i]] = [a[i], a[i - 1]]; write(LS.queue, a); renderLists(); } }],
      ['✕', 'Remove', () => { const a = read(LS.queue, []); a.splice(i, 1); write(LS.queue, a); renderLists(); }],
    ])));
    $('vid-queue-empty').hidden = q.length > 0;
    $('vid-queue-count').textContent = q.length ? `(${q.length})` : '';
    $('vid-history').replaceChildren(...h.map((v) => item(v, [
      ['+', 'Add to queue', () => userQueue(v)],
    ])));
    $('vid-history-empty').hidden = h.length > 0;
    $('vid-history-clear').hidden = h.length === 0;
    for (const v of [...q, ...h]) {
      const k = keyOf(v);
      if (titles[k]) continue;
      titleFor(v).then((t) => {
        document.querySelectorAll('.vid-item-title').forEach((el) => { if (el.dataset.k === k) el.textContent = t; });
      });
    }
  }

  function showPane(name) {
    write(LS.pane, name);
    document.querySelectorAll('#vid-side-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.pane === name));
    document.querySelectorAll('.vid-pane').forEach((p) => { p.hidden = p.dataset.pane !== name; });
  }

  function setTheater(on) {
    write(LS.theater, on);
    $('videos-wrap').classList.toggle('theater', on);
    $('vid-theater').classList.toggle('on', on);
    $('vid-theater').title = on ? 'Exit theater mode' : 'Theater mode';
  }

  // ---------------------------------------------------------------- events

  function submitLink(queue) {
    const text = $('vid-url').value.trim();
    if (!text) { $('vid-url').focus(); return; }
    const v = parse(text);
    if (!v) {
      if (queue) { $('vid-error').textContent = 'Paste a YouTube link to queue it, or search and press + on a result.'; return; }
      $('vid-error').textContent = '';
      return search(text);
    }
    $('vid-error').textContent = '';
    $('vid-url').value = '';
    if (!queue) return userPlay(v);
    userQueue({ id: v.id, list: v.list || null });
  }

  // Playing or queueing because the viewer asked (not because a watch party said so).
  function userPlay(v) {
    if (hooks.play?.(v)) return;
    play(v);
  }
  function userQueue(v) {
    if (hooks.queue?.(v)) return;
    write(LS.queue, [...read(LS.queue, []), { id: v.id, list: v.list || null }]);
    titleFor(v).then(renderLists);
    renderLists();
    toast('Added to queue');
    if (!current) playNext(true);
  }

  // ---------------------------------------------------------------- search
  // Results come from the Worker (/api/videos/search, see worker/src/videos.js).

  let searchQ = '';
  let searchNext = '';
  let searchSeq = 0;

  const fmtDur = (s) => (s ? fmtTime(s) : '');

  function resultCard(it) {
    const v = { id: it.id, list: null, start: 0 };
    if (it.title) titles[it.id] = it.title;
    const card = document.createElement('div');
    card.className = 'vid-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    const pic = document.createElement('div');
    pic.className = 'vid-card-pic';
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = thumb(it.id);
    img.addEventListener('error', () => img.classList.add('broken'), { once: true });
    pic.append(img);
    if (it.live || it.secs) {
      const d = document.createElement('span');
      d.className = 'vid-card-dur' + (it.live ? ' live' : '');
      d.textContent = it.live ? 'LIVE' : fmtDur(it.secs);
      pic.append(d);
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'vid-card-add';
    add.title = 'Add to queue';
    add.textContent = '+';
    add.addEventListener('click', (e) => { e.stopPropagation(); userQueue(v); });
    pic.append(add);
    const name = document.createElement('div');
    name.className = 'vid-card-title';
    name.textContent = it.title || 'YouTube video';
    name.title = it.title || '';
    const meta = document.createElement('div');
    meta.className = 'vid-card-meta';
    meta.textContent = [it.channel, it.views, it.ago].filter(Boolean).join(' · ');
    card.append(pic, name, meta);
    const go = () => {
      userPlay(v);
      // Results step aside so the video is in view; one click brings them back.
      $('vid-results').hidden = true;
      $('vid-results-back').textContent = `← Back to results for "${searchQ}"`;
      $('vid-results-back').hidden = false;
      $('videos-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    card.addEventListener('click', go);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    return card;
  }

  async function search(q, more = false) {
    const seq = ++searchSeq;
    const box = $('vid-results');
    box.hidden = false;
    $('vid-results-back').hidden = true;
    $('vid-results-more').hidden = true;
    if (!more) {
      searchQ = q;
      searchNext = '';
      $('vid-results-title').textContent = `Results for "${q}"`;
      $('vid-grid').replaceChildren();
    }
    $('vid-results-status').textContent = 'Searching…';
    const token = localStorage.getItem('winedog_token');
    const params = new URLSearchParams(more ? { q: searchQ, next: searchNext } : { q });
    try {
      const r = await fetch(`${window.WINEDOG_API}/api/videos/search?${params}`, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      const data = await r.json().catch(() => ({}));
      if (seq !== searchSeq) return;
      if (!r.ok) { $('vid-results-status').textContent = data.error || "Search isn't working right now. You can still paste a link."; return; }
      const have = new Set([...$('vid-grid').children].map((c) => c.dataset.id));
      const items = (data.items || []).filter((it) => !have.has(it.id));
      $('vid-grid').append(...items.map((it) => { const c = resultCard(it); c.dataset.id = it.id; return c; }));
      write(LS.titles, titles);
      searchNext = data.next || '';
      $('vid-results-more').hidden = !searchNext || !items.length;
      $('vid-results-status').textContent = $('vid-grid').children.length ? '' : 'No videos found. Try other words.';
    } catch {
      if (seq === searchSeq) $('vid-results-status').textContent = "Couldn't reach the server to search. Check your connection.";
    }
  }

  $('vid-results-more').addEventListener('click', () => search(searchQ, true));
  $('vid-results-close').addEventListener('click', () => { $('vid-results').hidden = true; $('vid-results-back').hidden = true; searchSeq++; });
  $('vid-results-back').addEventListener('click', () => { $('vid-results').hidden = false; $('vid-results-back').hidden = true; });

  $('vid-form').addEventListener('submit', (e) => { e.preventDefault(); submitLink(false); });
  $('vid-queue-add').addEventListener('click', () => submitLink(true));
  $('vid-next').addEventListener('click', () => playNext(false));
  $('vid-theater').addEventListener('click', () => setTheater(!read(LS.theater, false)));
  $('vid-open').addEventListener('click', () => {
    if (!current) return;
    const t = Math.floor(now());
    quietUntil = Date.now() + 1500;
    try { player?.pauseVideo?.(); } catch {}
    window.open(watchUrl({ ...current, start: t || current.start }), '_blank', 'noopener');
  });
  $('vid-fullscreen').addEventListener('click', () => {
    const el = $('vid-stage');
    if (document.fullscreenElement) document.exitFullscreen();
    else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
  });
  $('vid-history-clear').addEventListener('click', () => { write(LS.history, []); renderLists(); });

  $('vid-cc-btn').addEventListener('click', () => {
    const on = !opts().cc;
    setOpt({ cc: on });
    if (on && !lines.length) toast(current ? 'No captions loaded for this video yet.' : 'Captions will show when a video plays.');
  });
  $('vid-cc-settings').addEventListener('click', () => {
    const p = $('cc-panel');
    p.hidden = !p.hidden;
    $('vid-cc-settings').classList.toggle('on', !p.hidden);
  });
  document.querySelectorAll('#cc-panel .seg[data-opt]').forEach((seg) => {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (b) setOpt({ [seg.dataset.opt]: b.dataset.v });
    });
  });
  $('cc-lang').addEventListener('change', (e) => { setOpt({ ccLang: e.target.value }); loadTranscript(); });

  $('vid-side-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-pane]');
    if (b) showPane(b.dataset.pane);
  });
  $('tr-search').addEventListener('input', renderTranscript);
  $('tr-list').addEventListener('wheel', () => { userScrolledAt = Date.now(); }, { passive: true });
  $('tr-list').addEventListener('touchmove', () => { userScrolledAt = Date.now(); }, { passive: true });
  $('tr-copy').addEventListener('click', async () => {
    if (!lines.length) return toast('No transcript to copy');
    try {
      await navigator.clipboard.writeText(lines.map((l) => l.text).join('\n'));
      toast('Transcript copied');
    } catch { toast("Couldn't copy. Your browser blocked it."); }
  });

  // ---------------------------------------------------------------- pop out
  // Opens the video in a small always-on-top window (Chrome's picture-in-picture window),
  // or a normal small popup in browsers without it. It picks up where you were, and when
  // the small window closes, the video here continues from where it got to.

  let pip = null;

  async function popOut() {
    if (!current) return toast('Play a video first');
    if (pip) { pip.close(); return; }
    const t = Math.floor(now());
    const p = new URLSearchParams({ autoplay: '1', start: String(t), rel: '0', playsinline: '1', enablejsapi: '1', origin: location.origin, iv_load_policy: '3' });
    if (current.list) p.set('list', current.list);
    const src = `https://www.youtube-nocookie.com/embed/${current.id || ''}?${p}`;
    quietUntil = Date.now() + 1500;
    try { player?.pauseVideo?.(); } catch {}

    if (!window.documentPictureInPicture) {
      const w = window.open(src, 'wd-popout', 'popup,width=640,height=360');
      if (!w) toast('Your browser blocked the pop-out window.');
      return;
    }

    let lastTime = t;
    let lastId = current.id;
    try {
      pip = await documentPictureInPicture.requestWindow({ width: 480, height: 270 });
    } catch {
      toast("Couldn't open the pop-out window.");
      return;
    }
    const doc = pip.document;
    doc.title = $('vid-title').textContent || 'WineDog video';
    doc.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
    const f = doc.createElement('iframe');
    f.src = src;
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0';
    doc.body.append(f);

    // Ask the player to report its time, so the main page can continue from there.
    const listen = () => { try { f.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'wdpip', channel: 'widget' }), '*'); } catch {} };
    f.addEventListener('load', () => { listen(); setTimeout(listen, 1000); });
    pip.addEventListener('message', (e) => {
      if (!/youtube(-nocookie)?\.com$/.test(new URL(e.origin).hostname)) return;
      let d; try { d = JSON.parse(e.data); } catch { return; }
      const info = d?.info;
      if (info && typeof info.currentTime === 'number') lastTime = info.currentTime;
      if (info?.videoData?.video_id) lastId = info.videoData.video_id;
    });
    $('vid-popout').classList.add('on');
    $('vid-popout').title = 'Bring the video back';

    pip.addEventListener('pagehide', () => {
      pip = null;
      $('vid-popout').classList.remove('on');
      $('vid-popout').title = 'Pop out (keeps playing in a small window on top)';
      if (lastId && current && lastId !== current.id && current.list) { current = { ...current, id: lastId }; afterVideoChange(); }
      try {
        if (lastId && current && lastId === current.id) player.seekTo(lastTime, true);
        player.playVideo();
      } catch {}
    });
  }

  $('vid-popout').addEventListener('click', popOut);

  // ---------------------------------------------------------------- play on site
  // The player floats in a corner of WineDog and keeps playing while you use other tabs
  // (games, chat, drawing...). The video never moves in the page, so it doesn't restart:
  // only its position changes. Drag the bar to move it, drag the corner to resize it.

  const SIZES = [320, 420, 560];
  let floating = false;

  function miniPrefs() { return { w: 420, x: null, y: null, ...read(LS.mini, {}) }; }

  function placeMini() {
    const st = $('vid-stage');
    const m = miniPrefs();
    const w = Math.max(240, Math.min(m.w, window.innerWidth - 16));
    const h = Math.round(w * 9 / 16);
    let x = m.x == null ? window.innerWidth - w - 20 : m.x;
    let y = m.y == null ? window.innerHeight - h - (window.innerWidth <= 640 ? 84 : 20) : m.y; // above the phone tab bar
    x = Math.max(4, Math.min(x, window.innerWidth - w - 4));
    y = Math.max(4, Math.min(y, window.innerHeight - h - 4));
    st.style.setProperty('--mini-w', w + 'px');
    st.style.setProperty('--mini-x', x + 'px');
    st.style.setProperty('--mini-y', y + 'px');
  }

  function setFloating(on) {
    if (on && !current) { toast('Play a video first'); return; }
    floating = !!on;
    $('view-videos').classList.toggle('vid-floating', floating);
    document.documentElement.classList.toggle('wd-vid-floating', floating);
    $('vid-onsite').classList.toggle('on', floating);
    $('vid-onsite').title = floating ? 'Bring the video back here' : 'Play on site (keeps the video in a corner while you use other tabs)';
    if (floating) placeMini();
    window.WDAmbient?.apply?.();
  }

  function stopVideo() {
    try { player?.stopVideo?.(); } catch {}
    hooks.closed?.();
    setFloating(false);
  }

  function drag(handle, onMove) {
    handle.addEventListener('pointerdown', (e) => {
      if (!floating || e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const start = { x: e.clientX, y: e.clientY, r: $('vid-stage').getBoundingClientRect() };
      $('vid-stage').classList.add('dragging');
      const move = (ev) => onMove(ev, start);
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        $('vid-stage').classList.remove('dragging');
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }

  drag($('vid-mini-bar'), (ev, s) => {
    write(LS.mini, { ...miniPrefs(), x: s.r.left + ev.clientX - s.x, y: s.r.top + ev.clientY - s.y });
    placeMini();
  });
  // The resize handle is the top-left corner, so the bottom-right corner stays put.
  drag($('vid-mini-resize'), (ev, s) => {
    const w = Math.max(240, Math.min(window.innerWidth - 16, s.r.width - (ev.clientX - s.x)));
    write(LS.mini, { ...miniPrefs(), w, x: s.r.right - w, y: s.r.bottom - w * 9 / 16 });
    placeMini();
  });
  $('vid-mini-size').addEventListener('click', () => {
    const m = miniPrefs();
    const i = SIZES.findIndex((n) => n > m.w + 10);
    const w = SIZES[i === -1 ? 0 : i];
    const r = $('vid-stage').getBoundingClientRect();
    write(LS.mini, { ...m, w, x: r.right - w, y: r.bottom - w * 9 / 16 });
    placeMini();
  });
  $('vid-mini-back').addEventListener('click', () => { setFloating(false); location.hash = '#videos'; });
  $('vid-mini-close').addEventListener('click', stopVideo);
  $('vid-onsite').addEventListener('click', () => setFloating(!floating));
  $('vid-dock').addEventListener('click', () => setFloating(false));
  window.addEventListener('resize', () => { if (floating) placeMini(); });

  window.WDAmbient?.attach(() => player);

  window.WDVideos = {
    show() {
      setTheater(read(LS.theater, false));
      showPane(read(LS.pane, 'transcript'));
      applyOpts();
      window.WDAmbient?.apply();
      renderLists();
      if (!current) $('vid-url').focus();
    },
    pause() { quietUntil = Date.now() + 800; try { player?.pauseVideo?.(); } catch {} },
    // Leaving the Videos tab: keeps playing in the corner when Play on site is on (or in a
    // watch party, so you don't fall behind), otherwise pauses.
    hide() {
      if (floating) return;
      let st = -1;
      try { st = player?.getPlayerState?.() ?? -1; } catch {}
      if (hooks.active?.() && current && (st === 1 || st === 3)) { setFloating(true); return; }
      window.WDVideos.pause();
    },
    isFloating: () => floating,
    parse,
    // For assets/watch-party.js.
    party: {
      setHooks(h) { hooks = h || {}; },
      current: () => current,
      title: (v) => titles[keyOf(v)] || '',
      titleFor,
      load(v, start, playing) {
        quietUntil = Date.now() + 2500;
        if (v.title && !titles[v.id]) titles[v.id] = v.title;
        return play({ id: v.id, list: null, start: Math.floor(start || 0) }).then(() => {
          if (!playing) setTimeout(() => { quietUntil = Date.now() + 1500; try { player?.pauseVideo?.(); } catch {} }, 600);
        });
      },
      // The party is playing while the Videos tab is hidden: show it in the corner.
      showOnSite() { if (!floating && $('view-videos').hidden) setFloating(true); },
      state() { try { return player?.getPlayerState?.() ?? -1; } catch { return -1; } },
      time: now,
      play() { quietUntil = Date.now() + 1500; try { player?.playVideo?.(); } catch {} },
      pause() { quietUntil = Date.now() + 1500; try { player?.pauseVideo?.(); } catch {} },
      seek(t) { quietUntil = Date.now() + 1500; try { player?.seekTo?.(t, true); } catch {} },
      rate(r) { try { if (player?.getPlaybackRate?.() !== r) player?.setPlaybackRate?.(r); } catch {} },
      getRate() { try { return player?.getPlaybackRate?.() || 1; } catch { return 1; } },
      stage: () => $('vid-stage'),
      toast,
      showPane,
    },
    // For the Videos window in VR (assets/vr-apps.js).
    vr: {
      state() {
        let st = -1, dur = 0;
        try { st = player?.getPlayerState?.() ?? -1; dur = player?.getDuration?.() || 0; } catch {}
        const t = now();
        const i = current && lines.length ? lineAt(t) : -1;
        const line = i >= 0 && t < lines[i].start + Math.max(lines[i].dur, 1.2) + 0.4 ? lines[i].text : '';
        return {
          current, title: current ? titles[keyOf(current)] || '' : '', playing: st === 1, buffering: st === 3,
          time: t, dur, line, queue: read(LS.queue, []), history: read(LS.history, []), error: $('vid-error').textContent,
        };
      },
      title(v) { const k = keyOf(v); if (!titles[k]) titleFor(v); return titles[k] || ''; },
      play(v) { play({ id: v.id, list: v.list || null, start: v.start || 0 }); },
      toggle() {
        try {
          if (player?.getPlayerState?.() === 1) player.pauseVideo();
          else if (player?.playVideo) player.playVideo();
          else if (current) play(current, { addToHistory: false });
        } catch {}
      },
      seek(t) { seek(Math.max(0, t)); },
      next() { playNext(false); },
      queue(v) { write(LS.queue, [...read(LS.queue, []), { id: v.id, list: v.list || null }]); renderLists(); },
      unqueue(i) { const a = read(LS.queue, []); a.splice(i, 1); write(LS.queue, a); renderLists(); },
      thumb, keyOf,
    },
  };
})();
