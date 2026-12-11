// WineDog VR tab. It only shows up on a VR headset (Quest, Pico, a PC with a VR headset set up).
//
// Two things live here:
//  - Big screen: any normal WineDog game, shown on a giant screen in VR. The game runs in an
//    iframe on this page (marked data-wd-big). Each VR frame its picture is copied onto the
//    screen, the controller lasers act as the mouse, and the buttons and sticks press keys.
//    assets/game-hook.js keeps the game running while the headset is in VR.
//  - VR games: games with "vr": true in Games/games.json (a vr.txt file in the game's folder, see
//    update-games.ps1). They are real WebXR games, so they open as their own page and start VR themselves.
//
// To try the tab on a device that isn't detected as a headset, open /1/?vr=1 (and /1/?vr=0 to go back
// to automatic). The 3D side uses three.js, loaded from cdn.jsdelivr.net (sw.js can send it through the Worker).
(() => {
  const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js';
  const LS_MODE = 'wd_vr_mode';     // 'on' / 'off' to override the headset check
  const LS_SCREEN = 'wd_vr_screen'; // big screen size and distance
  const HEADSET_UA = /OculusBrowser|Quest|Pico|Wolvic|Firefox Reality|HorizonOS|MobileVR/i;
  const ICON = '<svg viewBox="0 0 24 24"><path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-3.5l-2-2.5h-3l-2 2.5H5a2 2 0 0 1-2-2z"/><circle cx="8" cy="12" r="1.5"/><circle cx="16" cy="12" r="1.5"/></svg>';

  const $ = (id) => document.getElementById(id);
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

  // ---------------------------------------------------------------- is this a headset?

  async function detect() {
    const q = new URLSearchParams(location.search).get('vr');
    if (q === '1') localStorage.setItem(LS_MODE, '"on"');
    if (q === '0') localStorage.removeItem(LS_MODE);
    const mode = read(LS_MODE, '');
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    if (!navigator.xr?.isSessionSupported) return false;
    let vr = false;
    try { vr = await navigator.xr.isSessionSupported('immersive-vr'); } catch {}
    if (!vr) return false;
    const ua = navigator.userAgent;
    if (HEADSET_UA.test(ua)) return true;
    // Phones can say yes to VR (phone-in-a-box viewers), but that isn't a headset.
    if (/Android|iPhone|iPad/i.test(ua)) return false;
    return true; // a computer with a VR headset set up (SteamVR, Quest Link, Apple Vision Pro)
  }

  // ---------------------------------------------------------------- small helpers

  const gameUrl = (g) => window.WineDogGames?.url ? window.WineDogGames.url(g) : `/Games/${g.path.split('/').map(encodeURIComponent).join('/')}/index.html`;
  const iconUrl = (g) => window.WineDogGames?.icon?.(g) || null;

  function tile(g, onclick) {
    const a = document.createElement('a');
    a.className = 'game';
    a.href = '#vr';
    a.title = g.name;
    const src = iconUrl(g);
    const letter = () => {
      const d = document.createElement('div');
      d.className = 'thumb letter';
      d.textContent = g.name.replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 2).toUpperCase() || '?';
      let h = 0; for (const c of g.name) h = (h * 31 + c.charCodeAt(0)) % 360;
      d.style.setProperty('--h', h);
      return d;
    };
    if (src) {
      const img = document.createElement('img');
      img.className = 'thumb'; img.src = src; img.alt = ''; img.loading = 'lazy';
      img.addEventListener('error', () => img.replaceWith(letter()), { once: true });
      a.append(img);
    } else a.append(letter());
    const name = document.createElement('span');
    name.className = 'game-name';
    name.textContent = g.name;
    a.append(name);
    if (g.vr) { const b = document.createElement('span'); b.className = 'game-vr'; b.textContent = 'VR'; a.append(b); }
    a.addEventListener('click', (e) => { e.preventDefault(); onclick(g); });
    return a;
  }

  function toast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  let threeLoad = null;
  const loadThree = () => (threeLoad ||= import(THREE_URL).catch((e) => { threeLoad = null; throw e; }));

  // ---------------------------------------------------------------- tab and view

  function addTab() {
    if (document.querySelector('.rail .tab[data-tab="vr"]')) return;
    const a = document.createElement('a');
    a.className = 'tab';
    a.href = '#vr';
    a.dataset.tab = 'vr';
    a.innerHTML = ICON + '<span>VR</span>';
    const after = document.querySelector('.rail .tab[data-tab="games"]');
    if (after) after.after(a);
    else document.querySelector('.rail .rail-spacer')?.before(a);
  }

  function addView() {
    const v = document.createElement('main');
    v.className = 'view';
    v.id = 'view-vr';
    v.hidden = true;
    v.dataset.extra = '';
    v.dataset.tab = 'vr';
    v.innerHTML = `
      <div class="settings-wrap vr-wrap">
        <h1>VR</h1>
        <p class="muted settings-note">This tab only shows on a VR headset. Play VR games, or put any WineDog game on a giant screen.</p>

        <section class="panel">
          <h2>VR games</h2>
          <p class="muted small">These start VR on their own. Tap one, then press its Enter VR button.</p>
          <div class="game-grid" id="vr-games"></div>
          <p class="muted small" id="vr-games-empty" hidden>No VR games yet. To add one, put it in the Games folder like any other game, add an empty file named <b>vr.txt</b> to its folder, and run Update Games.</p>
        </section>

        <section class="panel">
          <h2>Big screen</h2>
          <p class="muted small">Pick any game to play it on a huge screen in VR.</p>
          <div class="vr-stage" id="vr-stage" hidden>
            <div class="vr-stage-head">
              <b id="vr-now"></b>
              <span class="rail-spacer"></span>
              <button type="button" class="small" id="vr-close">Close</button>
              <button type="button" class="primary small" id="vr-enter">Enter VR</button>
            </div>
            <div class="vr-frame-wrap">
              <iframe id="vr-frame" data-wd-big title="Game" allow="fullscreen; autoplay; gamepad; clipboard-read; clipboard-write"></iframe>
            </div>
            <label class="check" id="vr-pass-row" hidden><input type="checkbox" id="vr-pass"> See my room around the screen (passthrough)</label>
            <details class="vr-help">
              <summary>Controls in VR</summary>
              <ul class="muted small">
                <li>Point a controller (or your hand) at the screen and pull the trigger (or pinch) to click.</li>
                <li>Left stick: W A S D. Right stick: arrow keys.</li>
                <li>A: Space. B: Enter. X: Z. Y: X. Grips: Shift.</li>
                <li>The panel by your hands makes the screen bigger, smaller, closer or farther, and leaves VR.</li>
                <li>Games that aren't drawn on a canvas (some word and card games) can't go on the big screen.</li>
              </ul>
            </details>
          </div>
          <div class="search vr-search">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="vr-search" type="search" placeholder="Search games" autocomplete="off" spellcheck="false">
          </div>
          <div class="game-grid" id="vr-pick"></div>
        </section>
      </div>`;
    const anchor = $('view-player') || $('view-settings');
    anchor.before(v);

    $('vr-search').addEventListener('input', renderPick);
    $('vr-close').addEventListener('click', closeBig);
    $('vr-enter').addEventListener('click', () => enterVR().catch((e) => toast(e?.message || "VR couldn't start.")));
    $('vr-frame').addEventListener('load', onFrameLoad);
  }

  let allGames = [];

  async function render() {
    allGames = (await window.WineDogGames?.list?.()) || [];
    const vrGames = allGames.filter((g) => g.vr);
    $('vr-games').replaceChildren(...vrGames.map((g) => tile(g, (x) => launchVRGame(x))));
    $('vr-games-empty').hidden = vrGames.length > 0;
    renderPick();
    if (navigator.xr?.isSessionSupported) {
      navigator.xr.isSessionSupported('immersive-ar').then((ok) => { $('vr-pass-row').hidden = !ok; }).catch(() => {});
    }
  }

  function renderPick() {
    const q = $('vr-search').value.toLowerCase().replace(/[^a-z0-9]/g, '');
    const list = allGames.filter((g) => !g.vr && (!q || g.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(q)));
    $('vr-pick').replaceChildren(...list.map((g) => tile(g, openBig)));
  }

  function launchVRGame(g, { replace = false } = {}) {
    const url = gameUrl(g);
    if (replace) location.replace(url); else location.assign(url);
  }

  // ---------------------------------------------------------------- big screen: the game on the page

  const big = { game: null };

  function openBig(g) {
    big.game = g;
    window.__wdBigFrames = new Set();
    $('vr-now').textContent = g.name;
    $('vr-stage').hidden = false;
    $('vr-frame').src = gameUrl(g);
    $('vr-stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
    loadThree().catch(() => {}); // get it ready, so Enter VR starts right away
  }

  function closeBig() {
    if (xr.session) xr.session.end().catch(() => {});
    big.game = null;
    $('vr-stage').hidden = true;
    const f = $('vr-frame');
    if (f.getAttribute('src')) f.src = 'about:blank';
    window.__wdBigFrames = new Set();
  }

  function onFrameLoad() {
    // If the service worker didn't add the game helper (first visit), add it now so the game keeps
    // running in VR. Games that saved requestAnimationFrame early may still pause; reloading fixes it.
    try {
      const w = $('vr-frame').contentWindow;
      if (w && !w.__wdFrame && w.location.pathname.startsWith('/Games/')) {
        const s = w.document.createElement('script');
        s.src = '/assets/game-hook.js';
        w.document.head.append(s);
      }
      if (w) w.__wdMuted = false;
    } catch {}
  }

  // Every window of the game we can reach (the game, and frames inside it from this site).
  function gameWindows() {
    const out = [];
    const walk = (w, depth) => {
      if (!w || depth > 4) return;
      try { void w.document; } catch { return; }
      out.push(w);
      for (let i = 0; i < w.frames.length; i++) walk(w.frames[i], depth + 1);
    };
    try { walk($('vr-frame').contentWindow, 0); } catch {}
    return out;
  }

  // The game's picture: the biggest canvas that's showing.
  function findCanvas() {
    let best = null, bestArea = 0;
    for (const w of gameWindows()) {
      let list;
      try { list = w.document.querySelectorAll('canvas'); } catch { continue; }
      for (const c of list) {
        const r = c.getBoundingClientRect();
        const area = r.width * r.height;
        if (area > bestArea && c.width > 16 && c.height > 16) { best = c; bestArea = area; }
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- big screen: input into the game

  const KEYS = {
    w: ['KeyW', 87], a: ['KeyA', 65], s: ['KeyS', 83], d: ['KeyD', 68],
    ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
    ' ': ['Space', 32], Enter: ['Enter', 13], z: ['KeyZ', 90], x: ['KeyX', 88], Shift: ['ShiftLeft', 16],
  };
  const held = new Map(); // key -> number of things holding it

  function sendKey(type, key) {
    const c = xr.canvas;
    const doc = c?.ownerDocument || $('vr-frame').contentDocument;
    const win = doc?.defaultView;
    if (!win) return;
    const [code, keyCode] = KEYS[key];
    const e = new win.KeyboardEvent(type, { key, code, bubbles: true, cancelable: true, composed: true, shiftKey: held.has('Shift') });
    // Older games read keyCode / which, which the constructor can't set.
    Object.defineProperty(e, 'keyCode', { get: () => keyCode });
    Object.defineProperty(e, 'which', { get: () => keyCode });
    const target = doc.activeElement && doc.activeElement !== doc.documentElement ? doc.activeElement : (doc.body || doc);
    target.dispatchEvent(e);
  }

  function setKey(key, down, who) {
    const holders = held.get(key) || new Set();
    const was = holders.size > 0;
    if (down) holders.add(who); else holders.delete(who);
    if (holders.size) held.set(key, holders); else held.delete(key);
    const now = holders.size > 0;
    if (now !== was) sendKey(now ? 'keydown' : 'keyup', key);
  }

  function releaseAllKeys() {
    for (const key of [...held.keys()]) { held.delete(key); sendKey('keyup', key); }
  }

  // Mouse and pointer events at a spot on the screen (u, v from 0 to 1).
  function sendPointer(type, hand, u, v) {
    const c = xr.canvas;
    if (!c) return;
    const doc = c.ownerDocument;
    const win = doc.defaultView;
    const r = c.getBoundingClientRect();
    const x = r.left + u * r.width;
    const y = r.top + (1 - v) * r.height;
    const target = doc.elementFromPoint(x, y) || c;
    const pressed = hand.pressed ? 1 : 0;
    const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, view: win, button: 0, buttons: pressed };
    const map = { move: ['pointermove', 'mousemove'], down: ['pointerdown', 'mousedown'], up: ['pointerup', 'mouseup'] }[type];
    try { target.dispatchEvent(new win.PointerEvent(map[0], { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true })); } catch {}
    target.dispatchEvent(new win.MouseEvent(map[1], base));
    if (type === 'up') target.dispatchEvent(new win.MouseEvent('click', base));
    if (type === 'down') { try { target.focus?.({ preventScroll: true }); } catch {} }
  }

  // ---------------------------------------------------------------- big screen: VR

  const xr = { session: null, renderer: null, canvas: null, lastFind: 0 };
  const screenCfg = () => Object.assign({ width: 4, distance: 3.2 }, read(LS_SCREEN, {}));
  const saveScreen = (s) => localStorage.setItem(LS_SCREEN, JSON.stringify(s));

  async function enterVR() {
    if (xr.session) return;
    if (!navigator.xr) throw new Error("This browser can't start VR.");
    const pass = $('vr-pass').checked && !$('vr-pass-row').hidden;
    // Ask for the session straight away (it needs the button press), then load the 3D side.
    const session = await navigator.xr.requestSession(pass ? 'immersive-ar' : 'immersive-vr', {
      optionalFeatures: ['local-floor', 'hand-tracking'],
    });
    let T;
    try { T = await loadThree(); } catch {
      session.end().catch(() => {});
      throw new Error("The VR screen couldn't load. Check your connection and try again.");
    }
    xr.session = session;
    window.__wdXR = true;
    try { await startScene(T, session, pass); } catch (e) {
      session.end().catch(() => {});
      throw e;
    }
  }

  async function startScene(T, session, pass) {
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: pass });
    renderer.setPixelRatio(1);
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local-floor');
    try { await renderer.xr.setSession(session); } catch {
      renderer.xr.setReferenceSpaceType('local');
      await renderer.xr.setSession(session);
    }
    xr.renderer = renderer;

    const scene = new T.Scene();
    if (!pass) {
      scene.background = new T.Color(0x07060b);
      const floor = new T.Mesh(new T.CircleGeometry(12, 64), new T.MeshBasicMaterial({ color: 0x120c18 }));
      floor.rotation.x = -Math.PI / 2;
      scene.add(floor);
      const grid = new T.GridHelper(24, 48, 0x3a2450, 0x22172e);
      grid.position.y = 0.002;
      scene.add(grid);
      // A few faint stars, so the room doesn't feel empty.
      const stars = new T.BufferGeometry();
      const pts = [];
      for (let i = 0; i < 400; i++) {
        const a = Math.random() * Math.PI * 2, b = Math.random() * Math.PI * 0.45, r = 40;
        pts.push(Math.cos(a) * Math.cos(b) * r, Math.sin(b) * r + 2, Math.sin(a) * Math.cos(b) * r);
      }
      stars.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
      scene.add(new T.Points(stars, new T.PointsMaterial({ color: 0x8877aa, size: 0.12 })));
    }

    // The screen: the game's picture is copied onto this canvas every frame.
    const pic = document.createElement('canvas');
    pic.width = 1280; pic.height = 720;
    const pctx = pic.getContext('2d');
    const tex = new T.CanvasTexture(pic);
    tex.colorSpace = T.SRGBColorSpace;
    tex.minFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    const rig = new T.Group();
    scene.add(rig);
    const screen = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: tex, toneMapped: false }));
    const bezel = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ color: 0x000000 }));
    bezel.position.z = -0.01;
    rig.add(bezel, screen);
    let aspect = 16 / 9;
    const layout = () => {
      const s = screenCfg();
      screen.scale.set(s.width, s.width / aspect, 1);
      bezel.scale.set(s.width + 0.08, s.width / aspect + 0.08, 1);
      rig.position.set(0, Math.max(1.5, s.width / aspect / 2 + 0.3), -s.distance);
    };
    layout();

    // The panel by your hands: buttons for the screen.
    const BUTTONS = [
      { label: 'Exit VR', act: () => session.end() },
      { label: 'Smaller', act: () => { const s = screenCfg(); s.width = Math.max(1.5, s.width / 1.2); saveScreen(s); layout(); } },
      { label: 'Bigger', act: () => { const s = screenCfg(); s.width = Math.min(14, s.width * 1.2); saveScreen(s); layout(); } },
      { label: 'Closer', act: () => { const s = screenCfg(); s.distance = Math.max(1.2, s.distance - 0.5); saveScreen(s); layout(); } },
      { label: 'Farther', act: () => { const s = screenCfg(); s.distance = Math.min(12, s.distance + 0.5); saveScreen(s); layout(); } },
      { label: 'Restart', act: () => { const f = $('vr-frame'); try { f.contentWindow.location.reload(); } catch { f.src = gameUrl(big.game); } } },
    ];
    const pc = document.createElement('canvas');
    pc.width = 1200; pc.height = 140;
    const pcx = pc.getContext('2d');
    const ptex = new T.CanvasTexture(pc);
    ptex.colorSpace = T.SRGBColorSpace;
    let hover = -1;
    const drawPanel = () => {
      pcx.clearRect(0, 0, pc.width, pc.height);
      const w = pc.width / BUTTONS.length;
      BUTTONS.forEach((b, i) => {
        pcx.fillStyle = i === hover ? '#d8456f' : 'rgba(30,22,40,.92)';
        pcx.beginPath();
        pcx.roundRect(i * w + 8, 10, w - 16, pc.height - 20, 22);
        pcx.fill();
        pcx.fillStyle = '#fff';
        pcx.font = '600 40px system-ui, sans-serif';
        pcx.textAlign = 'center';
        pcx.textBaseline = 'middle';
        pcx.fillText(b.label, i * w + w / 2, pc.height / 2 + 2);
      });
      ptex.needsUpdate = true;
    };
    drawPanel();
    const panel = new T.Mesh(new T.PlaneGeometry(1.2, 0.14), new T.MeshBasicMaterial({ map: ptex, transparent: true, toneMapped: false }));
    panel.position.set(0, 0.85, -0.75);
    panel.rotation.x = -0.6;
    scene.add(panel);

    // Controllers (and hands): a laser each, and a dot where it points.
    const ray = new T.Raycaster();
    const hands = [0, 1].map((i) => {
      const c = renderer.xr.getController(i);
      const line = new T.Line(
        new T.BufferGeometry().setFromPoints([new T.Vector3(0, 0, 0), new T.Vector3(0, 0, -1)]),
        new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }),
      );
      c.add(line);
      const dot = new T.Mesh(new T.SphereGeometry(0.012, 12, 8), new T.MeshBasicMaterial({ color: 0xffffff }));
      dot.visible = false;
      scene.add(c, dot);
      const hand = { i, c, line, dot, source: null, pressed: false, hit: null, lastUV: null, stick: {} };
      c.addEventListener('connected', (e) => { hand.source = e.data; });
      c.addEventListener('disconnected', () => { hand.source = null; });
      c.addEventListener('selectstart', () => {
        hand.pressed = true;
        if (hand.hit?.object === screen) sendPointer('down', hand, hand.hit.uv.x, hand.hit.uv.y);
        else if (hand.hit?.object === panel) BUTTONS[Math.floor(hand.hit.uv.x * BUTTONS.length)]?.act();
      });
      c.addEventListener('selectend', () => {
        hand.pressed = false;
        const uv = hand.hit?.object === screen ? hand.hit.uv : hand.lastUV;
        if (uv) sendPointer('up', hand, uv.x, uv.y);
      });
      return hand;
    });

    const origin = new T.Vector3();
    const dir = new T.Vector3();
    const STICK = { left: ['a', 'd', 'w', 's'], right: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] };
    const BTN = { right: { 4: ' ', 5: 'Enter', 1: 'Shift' }, left: { 4: 'z', 5: 'x', 1: 'Shift' } };

    function pollGamepad(hand) {
      const src = hand.source;
      const gp = src?.gamepad;
      if (!gp || !src.handedness || src.handedness === 'none') return;
      const side = src.handedness;
      const [L, R, U, D] = STICK[side] || STICK.right;
      const ax = gp.axes[2] ?? 0, ay = gp.axes[3] ?? 0;
      // A bit of give, so a resting stick doesn't press anything.
      const on = (name, val, was) => (was ? val > 0.35 : val > 0.6);
      const st = hand.stick;
      st.L = on('L', -ax, st.L); st.R = on('R', ax, st.R); st.U = on('U', -ay, st.U); st.D = on('D', ay, st.D);
      setKey(L, st.L, 'stick' + side); setKey(R, st.R, 'stick' + side);
      setKey(U, st.U, 'stick' + side); setKey(D, st.D, 'stick' + side);
      for (const [idx, key] of Object.entries(BTN[side] || {})) {
        setKey(key, !!gp.buttons[idx]?.pressed, side + idx);
      }
    }

    let noPicture = false;
    function drawMessage(text) {
      pctx.fillStyle = '#0d0a12';
      pctx.fillRect(0, 0, pic.width, pic.height);
      pctx.fillStyle = '#e8e0f0';
      pctx.font = '500 40px system-ui, sans-serif';
      pctx.textAlign = 'center';
      pctx.textBaseline = 'middle';
      text.split('\n').forEach((line, i, all) => pctx.fillText(line, pic.width / 2, pic.height / 2 + (i - (all.length - 1) / 2) * 56));
      tex.needsUpdate = true;
    }
    drawMessage('Loading…');

    renderer.setAnimationLoop((time) => {
      // 1. Let the game draw its next frame.
      for (const w of [...(window.__wdBigFrames || [])]) {
        try { if (w.closed) throw 0; w.__wdFrame?.(); } catch { window.__wdBigFrames.delete(w); }
      }
      // 2. Copy its picture onto the screen.
      const now = performance.now();
      if (!xr.canvas || !xr.canvas.isConnected || now - xr.lastFind > 1000) {
        xr.canvas = findCanvas();
        xr.lastFind = now;
      }
      const c = xr.canvas;
      if (c && c.width && c.height) {
        noPicture = false;
        const a = c.width / c.height;
        if (Math.abs(a - aspect) > 0.01) { aspect = a; layout(); }
        const w = Math.min(1600, c.width);
        const h = Math.round(w / a);
        if (pic.width !== w || pic.height !== h) { pic.width = w; pic.height = h; tex.dispose(); }
        try { pctx.drawImage(c, 0, 0, w, h); tex.needsUpdate = true; } catch {}
      } else if (!noPicture && now - xr.lastFind < 50 && big.game) {
        noPicture = true;
        aspect = 16 / 9; layout();
        drawMessage(`${big.game.name} isn't drawn on a canvas,\nso it can't go on the big screen yet.\nExit VR to play it in the normal window.`);
      }
      // 3. Lasers, clicks and buttons.
      let newHover = -1;
      for (const hand of hands) {
        if (!hand.source) { hand.dot.visible = false; hand.line.visible = false; continue; }
        hand.line.visible = true;
        origin.setFromMatrixPosition(hand.c.matrixWorld);
        dir.set(0, 0, -1).transformDirection(hand.c.matrixWorld);
        ray.set(origin, dir);
        const hit = ray.intersectObjects([screen, panel], false)[0] || null;
        hand.hit = hit;
        if (hit) {
          hand.dot.visible = true;
          hand.dot.position.copy(hit.point);
          hand.line.scale.z = hit.distance;
          if (hit.object === screen) {
            const last = hand.lastUV;
            if (!last || Math.abs(last.x - hit.uv.x) > 0.0008 || Math.abs(last.y - hit.uv.y) > 0.0008) {
              sendPointer('move', hand, hit.uv.x, hit.uv.y);
              hand.lastUV = hit.uv.clone();
            }
          } else if (hit.object === panel) {
            newHover = Math.floor(hit.uv.x * BUTTONS.length);
          }
        } else {
          hand.dot.visible = false;
          hand.line.scale.z = 5;
        }
        pollGamepad(hand);
      }
      if (newHover !== hover) { hover = newHover; drawPanel(); }
      renderer.render(scene, renderer.xr.getCamera());
    });

    session.addEventListener('end', () => {
      renderer.setAnimationLoop(null);
      releaseAllKeys();
      window.__wdXR = false;
      xr.session = null;
      xr.renderer = null;
      // Hand the game back to the browser's own animation frames.
      for (const w of [...(window.__wdBigFrames || [])]) {
        try { w.__wdFrame?.(); w.__wdKick?.(); } catch {}
      }
      setTimeout(() => {
        renderer.dispose();
        tex.dispose(); ptex.dispose();
      }, 0);
    }, { once: true });
  }

  // ---------------------------------------------------------------- the normal player: "Big screen" button

  function addPlayerButton() {
    const bar = document.querySelector('#view-player .player-bar');
    if (!bar || $('btn-bigscreen')) return;
    const b = document.createElement('button');
    b.className = 'iconbtn';
    b.id = 'btn-bigscreen';
    b.type = 'button';
    b.title = 'Play on the VR big screen';
    b.innerHTML = ICON;
    b.addEventListener('click', () => {
      const g = window.WineDogGames?.current?.();
      if (!g) return;
      window.WineDogGames.close?.();
      location.hash = '#vr';
      openBig(g);
    });
    $('btn-fav')?.before(b);
  }

  // Leaving the VR tab closes the big screen game, so it doesn't keep playing out of sight.
  window.addEventListener('hashchange', () => {
    if (location.hash !== '#vr' && big.game) closeBig();
  });

  // ---------------------------------------------------------------- start

  window.WDVR = { active: false, launchVRGame };

  detect().then((on) => {
    if (!on) return;
    window.WDVR.active = true;
    document.documentElement.classList.add('wd-vr');
    addTab();
    addView();
    addPlayerButton();
    window.WDExtraViews = Object.assign(window.WDExtraViews || {}, { vr: { id: 'view-vr', show: render } });
    // The page may already be on #vr from before the check finished.
    if (location.hash === '#vr') window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
})();
