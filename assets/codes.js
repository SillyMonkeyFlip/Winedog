// Codes tab: type a secret code to unlock something fun.
//
// Codes are kept here only as SHA-256 hashes of the cleaned-up code (lowercase, letters and
// numbers only), so reading this file doesn't give them away. To add a code:
//   1. Pick the code, e.g. "Bad Apple" -> cleaned "badapple".
//   2. Get its hash: in the browser console run  await WDCodes.hash('Bad Apple')
//   3. Add an entry to CODES below with that hash, a name, and a run() function.
//
// Code 1, "Bad Apple": the whole site plays the Bad Apple!! shadow-art video. The video sits over
// the site with a CSS blend mode, so its black and white shapes flip the colors of the real page
// underneath while you keep using it. The video is YouTube's official privacy-enhanced embed.
(() => {
  const M = window.WDMedia;
  if (!M) return;
  const { esc, read, write, toast } = M;
  const LS_FOUND = 'wd_codes_found';
  const LS_LOOK = 'wd_badapple_look';

  // How many code slots the page shows. Slots past the CODES list say "Coming soon".
  const SLOTS = 2;

  const CODES = [
    {
      hash: 'bf521c50849fd4451ec70d0d18ad67972b760fce8aad32f49a53ae07b00c61bb',
      id: 'badapple',
      name: 'Bad Apple!!',
      about: 'The whole site turns into the Bad Apple!! shadow animation.',
      run: () => badApple.start(),
    },
  ];

  const clean = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  async function hash(s) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clean(s)));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // ------------------------------------------------------------------ styles

  const css = document.createElement('style');
  css.textContent = `
  .cd-wrap { max-width: 640px; margin: 0 auto; padding: 28px 32px 60px; }
  .cd-wrap h1 { font-size: 22px; margin: 0 0 4px; }
  .cd-form { display: flex; gap: 10px; margin-top: 4px; }
  .cd-form input { flex: 1; text-align: center; font-size: 20px; letter-spacing: .18em; text-transform: uppercase; }
  .cd-msg { min-height: 20px; margin: 10px 0 0; font-size: 14px; color: var(--muted); }
  .cd-msg.bad { color: var(--danger); }
  .cd-msg.good { color: var(--ok); }
  .cd-form.shake { animation: cd-shake .35s; }
  @keyframes cd-shake { 20%, 60% { transform: translateX(-6px); } 40%, 80% { transform: translateX(6px); } }
  .cd-slot { display: flex; align-items: center; gap: 14px; padding: 12px 0; border-top: 1px solid var(--line); }
  .cd-slot:first-of-type { border-top: 0; }
  .cd-num { width: 34px; height: 34px; flex: none; border-radius: 50%; display: grid; place-items: center;
    background: var(--panel-2); border: 1px solid var(--line); font-weight: 600; font-size: 14px; }
  .cd-slot.found .cd-num { background: var(--accent); color: var(--accent-text); border-color: var(--accent); }
  .cd-info { flex: 1; min-width: 0; }
  .cd-info b { display: block; font-size: 15px; }
  .cd-info span { font-size: 13px; color: var(--muted); }

  /* ---- Bad Apple ---- */
  .ba-gray { position: fixed; inset: 0; z-index: 2147482990; pointer-events: none;
    backdrop-filter: grayscale(1) contrast(1.35); -webkit-backdrop-filter: grayscale(1) contrast(1.35);
    opacity: 0; transition: opacity .8s; }
  .ba-gray.shadow { backdrop-filter: grayscale(1) contrast(1.6) brightness(1.5); -webkit-backdrop-filter: grayscale(1) contrast(1.6) brightness(1.5); }
  .ba-layer { position: fixed; inset: 0; z-index: 2147482995; pointer-events: none; overflow: hidden;
    mix-blend-mode: difference; opacity: 0; transition: opacity .8s; }
  .ba-layer.shadow { mix-blend-mode: multiply; }
  .ba-layer.video { mix-blend-mode: normal; background: #000; }
  .ba-on .ba-gray, .ba-on .ba-layer { opacity: 1; }
  .ba-layer iframe, .ba-layer > div { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); border: 0; }
  .ba-bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 2147483000;
    display: flex; align-items: center; gap: 6px; padding: 6px 6px 6px 14px; border-radius: 999px;
    background: #000; color: #fff; border: 1px solid #fff; font: 600 13px/1 ui-sans-serif, system-ui, sans-serif;
    box-shadow: 0 6px 24px rgba(0,0,0,.5); transition: opacity .3s; max-width: calc(100vw - 20px); flex-wrap: wrap; justify-content: center; }
  .ba-bar.idle { opacity: .25; }
  .ba-bar:hover { opacity: 1; }
  .ba-bar .ba-title { margin-right: 6px; white-space: nowrap; }
  .ba-bar button { background: #000; color: #fff; border: 1px solid #555; border-radius: 999px; padding: 6px 11px; font-size: 12px; cursor: pointer; }
  .ba-bar button:hover { border-color: #fff; }
  .ba-bar button.on { background: #fff; color: #000; border-color: #fff; }
  .ba-bar .ba-err { color: #ff8a8a; font-weight: 500; margin: 0 6px; white-space: normal; }
  @media (max-width: 760px) { .ba-bar { bottom: 76px; } }
  `;
  document.head.append(css);

  // ------------------------------------------------------------------ the page

  const ICON = '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3M14 9l2 2"/></svg>';
  const view = M.addTab({ id: 'codes', label: 'Codes', after: 'profile', icon: ICON });
  view.innerHTML = `
    <div class="cd-wrap">
      <h1>Codes</h1>
      <p class="muted settings-note">Got a secret code? Type it here. Spaces and capitals don't matter.</p>
      <section class="panel">
        <form class="cd-form" id="cd-form" autocomplete="off">
          <input id="cd-input" placeholder="Enter a code" spellcheck="false" autocapitalize="characters" maxlength="60" aria-label="Secret code">
          <button class="primary" type="submit">Enter</button>
        </form>
        <p class="cd-msg" id="cd-msg"></p>
      </section>
      <section class="panel">
        <h2>Codes found</h2>
        <div id="cd-list"></div>
      </section>
    </div>`;
  const $ = (id) => document.getElementById(id);

  function renderList() {
    const found = read(LS_FOUND, []);
    let html = '';
    for (let i = 0; i < SLOTS; i++) {
      const c = CODES[i];
      const has = c && found.includes(c.id);
      if (has) {
        html += `<div class="cd-slot found"><div class="cd-num">${i + 1}</div>
          <div class="cd-info"><b>${esc(c.name)}</b><span>${esc(c.about)}</span></div>
          <button class="small" type="button" data-run="${esc(c.id)}">Play again</button></div>`;
      } else {
        html += `<div class="cd-slot"><div class="cd-num">${i + 1}</div>
          <div class="cd-info"><b>${c ? '???' : 'Coming soon'}</b><span>${c ? 'Not found yet.' : 'No code here yet. Check back later.'}</span></div></div>`;
      }
    }
    $('cd-list').innerHTML = html;
  }

  function msg(text, kind) {
    const m = $('cd-msg');
    m.textContent = text;
    m.className = 'cd-msg' + (kind ? ' ' + kind : '');
  }

  $('cd-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = $('cd-input').value;
    if (!clean(val)) { msg('Type a code first.', 'bad'); return; }
    let h;
    try { h = await hash(val); } catch { msg("Codes need a secure (https) page to work.", 'bad'); return; }
    const c = CODES.find((x) => x.hash === h);
    if (!c) {
      msg("That code doesn't do anything... yet.", 'bad');
      const f = $('cd-form');
      f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
      return;
    }
    const found = read(LS_FOUND, []);
    const isNew = !found.includes(c.id);
    if (isNew) write(LS_FOUND, [...found, c.id]);
    $('cd-input').value = '';
    msg(isNew ? `Code found: ${c.name}` : `${c.name}`, 'good');
    renderList();
    c.run();
  });

  $('cd-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-run]');
    if (b) CODES.find((c) => c.id === b.dataset.run)?.run();
  });

  M.register('codes', { show: () => { renderList(); setTimeout(() => $('cd-input').focus(), 0); } });
  renderList();

  // ------------------------------------------------------------------ Bad Apple

  const badApple = (() => {
    const VIDEO = 'FtutLA63Cp8'; // 【東方】Bad Apple!! PV【影絵】
    const LOOKS = { invert: 'Flip colors', shadow: 'Shadows', video: 'Just the video' };
    let gray, layer, bar, player, iframe, idleTimer, startTimer, apiReady, running = false;

    function loadApi() {
      if (window.YT && window.YT.Player) return Promise.resolve();
      if (apiReady) return apiReady;
      apiReady = new Promise((resolve, reject) => {
        const prev = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
        if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
          const s = document.createElement('script');
          s.src = 'https://www.youtube.com/iframe_api';
          s.onerror = () => { apiReady = null; reject(new Error('api')); };
          document.head.append(s);
        }
        setTimeout(() => { if (!(window.YT && window.YT.Player)) { apiReady = null; reject(new Error('timeout')); } }, 12000);
      });
      return apiReady;
    }

    // Sizes the 16:9 player so the 4:3 picture inside it covers the whole screen (this also
    // pushes YouTube's own title and buttons off screen). "Just the video" fits it instead.
    function fit() {
      const el = iframe || layer?.firstElementChild;
      if (!el) return;
      const vw = innerWidth, vh = innerHeight;
      let h;
      if (look() === 'video') h = Math.min(vh, vw * 9 / 16);
      else h = Math.max(vh, vw * 3 / 4);
      el.style.width = Math.ceil(h * 16 / 9) + 'px';
      el.style.height = Math.ceil(h) + 'px';
    }

    const look = () => (LOOKS[read(LS_LOOK, 'invert')] ? read(LS_LOOK, 'invert') : 'invert');
    function setLook(l) {
      write(LS_LOOK, l);
      gray.className = 'ba-gray' + (l === 'shadow' ? ' shadow' : '');
      layer.className = 'ba-layer' + (l !== 'invert' ? ' ' + l : '');
      bar.querySelectorAll('[data-look]').forEach((b) => b.classList.toggle('on', b.dataset.look === l));
      fit();
    }

    function showError(text) {
      let e = bar?.querySelector('.ba-err');
      if (!bar) return;
      if (!e) { e = document.createElement('span'); e.className = 'ba-err'; bar.querySelector('.ba-title').after(e); }
      e.textContent = text;
    }

    function poke() {
      if (!bar) return;
      bar.classList.remove('idle');
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => bar?.classList.add('idle'), 3000);
    }

    function onKey(e) { if (e.key === 'Escape') stop(); }

    async function start() {
      if (running) stop(true);
      running = true;
      M.claimAudio('badapple');

      gray = document.createElement('div');
      layer = document.createElement('div');
      bar = document.createElement('div');
      bar.className = 'ba-bar';
      bar.innerHTML = `<span class="ba-title">Bad Apple!!</span>
        ${Object.entries(LOOKS).map(([k, v]) => `<button type="button" data-look="${k}">${v}</button>`).join('')}
        <button type="button" data-act="play" hidden>Tap to play</button>
        <button type="button" data-act="mute">Mute</button>
        <button type="button" data-act="stop">Stop</button>`;
      const holder = document.createElement('div');
      holder.id = 'ba-player';
      layer.append(holder);
      document.body.append(gray, layer, bar);
      setLook(look());
      requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('ba-on')));

      bar.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.look) setLook(b.dataset.look);
        else if (b.dataset.act === 'stop') stop();
        else if (b.dataset.act === 'play') { try { player.playVideo(); } catch {} }
        else if (b.dataset.act === 'mute') {
          try {
            if (player.isMuted()) { player.unMute(); b.textContent = 'Mute'; }
            else { player.mute(); b.textContent = 'Unmute'; }
          } catch {}
        }
        poke();
      });
      addEventListener('resize', fit);
      addEventListener('keydown', onKey);
      addEventListener('pointermove', poke);
      poke();

      try { await loadApi(); } catch {
        showError("Couldn't load the YouTube player. Check your connection.");
        return;
      }
      if (!running || !layer.contains(holder)) return;
      player = new YT.Player(holder, {
        host: 'https://www.youtube-nocookie.com',
        videoId: VIDEO,
        width: 640, height: 360,
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, rel: 0, playsinline: 1, iv_load_policy: 3, cc_load_policy: 0, fs: 0 },
        events: {
          onReady: () => {
            try { player.playVideo(); } catch {}
            // Some browsers block sound until you tap. Offer a button if it hasn't started.
            startTimer = setTimeout(() => {
              try { if (player.getPlayerState() !== 1) bar.querySelector('[data-act="play"]').hidden = false; } catch {}
            }, 2500);
          },
          onStateChange: (e) => {
            if (e.data === 1) bar.querySelector('[data-act="play"]').hidden = true;
            if (e.data === 0) { stop(); toast('Bad Apple!! finished'); }
          },
          onError: () => showError("The video couldn't play here."),
        },
      });
      iframe = player.getIframe?.() || layer.querySelector('iframe');
      fit();
    }

    function stop(instant) {
      if (!running) return;
      running = false;
      clearTimeout(idleTimer);
      clearTimeout(startTimer);
      removeEventListener('resize', fit);
      removeEventListener('keydown', onKey);
      removeEventListener('pointermove', poke);
      const p = player, g = gray, l = layer, b = bar;
      player = iframe = gray = layer = bar = null;
      try { p?.stopVideo(); } catch {}
      b?.remove();
      document.body.classList.remove('ba-on');
      setTimeout(() => { try { p?.destroy(); } catch {} g?.remove(); l?.remove(); }, instant ? 0 : 800);
    }

    M.onAudioClaim('badapple', () => stop());
    return { start, stop, get running() { return running; } };
  })();

  window.WDCodes = { hash, badApple };
})();
