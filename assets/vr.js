// WineDog VR. Only on a VR headset (Quest, Pico, a computer with a VR headset set up) a VR button shows
// in the side rail. It opens WineDog VR Home, laid out like a VR dashboard:
//  - a floating dashboard with the game library (All, Favorites, Recent, VR games, and search),
//  - a bottom bar (Library, Now Playing, Keyboard, the app windows, game sound on/off, Exit VR, and a clock),
//  - app windows for the Videos, Music, Chat, Maps and Draw tabs (assets/vr-apps.js),
//  - a grab bar under every window, the dashboard, the keyboard and the giant screen: point at it, hold the
//    trigger and move your hand to put it anywhere (push the stick forward or back to move it away or closer),
//    and its ✕ closes it. The Videos window can also dock to a hand.
//  - a giant screen that normal games play on. Controller lasers are the mouse, sticks and buttons are keys,
//  - a VR keyboard that types into the game or the library search,
//  - VR (WebXR) games (vr.txt in the game folder, see update-games.ps1) leave WineDog VR Home and start their own VR.
// The game player also gets a headset button that opens the open game on the giant screen.
//
// A normal game runs in a hidden iframe (data-wd-big) on this page and its canvas is copied onto the
// screen every VR frame. assets/game-hook.js keeps it running while the headset is in VR.
// To try the button on something that isn't detected as a headset, open /1/?vr=1 (/1/?vr=0 goes back to automatic).
// three.js and its controller models come from cdn.jsdelivr.net (sw.js can send them through the Worker).
// The import map in 1/index.html points "three" at the same three.js file, for the controller model add-ons.
(() => {
  const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js';
  const ADDONS = 'https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/';
  const LS_MODE = 'wd_vr_mode';
  const LS_SCREEN = 'wd_vr_screen';
  const HEADSET_UA = /OculusBrowser|Quest|Pico|Wolvic|Firefox Reality|HorizonOS|MobileVR/i;
  const ICON = '<svg viewBox="0 0 24 24"><path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-3.5l-2-2.5h-3l-2 2.5H5a2 2 0 0 1-2-2z"/><circle cx="8" cy="12" r="1.5"/><circle cx="16" cy="12" r="1.5"/></svg>';

  const $ = (id) => document.getElementById(id);
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };

  // Colors for the VR panels.
  const C = {
    panel: 'rgba(23,28,38,0.96)', panel2: '#232b3a', line: '#34405a', text: '#e8eef7', muted: '#93a1b8',
    accent: '#4fb3ff', accentText: '#04131f', hover: '#2e3a50', danger: '#e0566b', gold: '#f5c451',
  };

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
    if (/Android|iPhone|iPad/i.test(ua)) return false; // phone-in-a-box viewers aren't headsets
    return true; // a computer with a VR headset set up (SteamVR, Quest Link, Apple Vision Pro)
  }

  // ---------------------------------------------------------------- helpers

  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const gameUrl = (g) => window.WineDogGames?.url ? window.WineDogGames.url(g) : `/Games/${enc(g.path)}/index.html`;
  const iconUrl = (g) => window.WineDogGames?.icon ? window.WineDogGames.icon(g) : (g.icon ? `/Games/${enc(g.path)}/${enc(g.icon)}` : null);

  function toast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 4000);
  }

  // Game sound: the same switch as the mute button in the normal game player (assets/game-hook.js does the muting).
  const isMuted = () => !!read('wd_muted', false);
  function applyMute() {
    const m = isMuted();
    window.__wdMuted = m;
    const f = $('vr-frame');
    try { f?.contentWindow?.postMessage({ __wdMute: m }, location.origin); } catch {}
    try { f?.contentDocument?.querySelectorAll('audio,video').forEach((el) => { el.muted = m; }); } catch {}
  }

  function launchVRGame(g, { replace = false } = {}) {
    const url = gameUrl(g);
    if (replace) location.replace(url); else location.assign(url);
  }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }
  function fitText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }
  function text(ctx, str, x, y, { size = 28, weight = 500, color = C.text, align = 'left', base = 'middle' } = {}) {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = base;
    ctx.fillText(str, x, y);
  }
  // Splits text into lines that fit maxW (uses the current font). The last line gets … if it's cut.
  function wrap(ctx, str, maxW, maxLines = 99) {
    const out = [];
    for (const para of String(str || '').split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const t = line ? line + ' ' + word : word;
        if (ctx.measureText(t).width <= maxW || !line) line = t;
        else { out.push(line); line = word; }
        while (ctx.measureText(line).width > maxW && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxW) cut--;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
      out.push(line);
    }
    if (out.length > maxLines) { const keep = out.slice(0, maxLines); keep[maxLines - 1] = fitText(ctx, keep[maxLines - 1] + '…', maxW); return keep; }
    return out;
  }
  // Pictures from other sites for the VR windows. They must allow being drawn (CORS), or the headset
  // couldn't show the window at all, so ones that don't are left out.
  const pics = new Map();
  let onPic = null;
  function img(src) {
    let im = pics.get(src);
    if (!im) {
      if (pics.size > 300) pics.delete(pics.keys().next().value);
      im = new Image();
      im.crossOrigin = 'anonymous';
      im.decoding = 'async';
      im.onload = () => { im.ok = true; onPic?.(); };
      im.src = src;
      pics.set(src, im);
    }
    return im.ok && im.naturalWidth ? im : null;
  }
  function hue(name) { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

  let libs = null;
  function loadLibs() {
    if (libs) return libs;
    libs = Promise.all([
      import(THREE_URL),
      import(ADDONS + 'webxr/XRControllerModelFactory.js').catch(() => null),
      import(ADDONS + 'webxr/XRHandModelFactory.js').catch(() => null),
    ]).catch((e) => { libs = null; throw e; });
    return libs;
  }

  // ---------------------------------------------------------------- the hidden game frame

  function addHost() {
    if ($('vr-host')) return;
    const host = document.createElement('div');
    host.id = 'vr-host';
    host.className = 'vr-host';
    host.innerHTML = '<iframe id="vr-frame" data-wd-big title="Game" allow="fullscreen; autoplay; gamepad; clipboard-read; clipboard-write"></iframe>';
    document.body.append(host);
    $('vr-frame').addEventListener('load', () => {
      if (xr.session) applyMute();
      // If the service worker didn't add the game helper (first visit), add it now.
      try {
        const w = $('vr-frame').contentWindow;
        if (w && !w.__wdFrame && w.location.pathname.startsWith('/Games/')) {
          const s = w.document.createElement('script');
          s.src = '/assets/game-hook.js';
          w.document.head.append(s);
        }
      } catch {}
    });
  }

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

  // ---------------------------------------------------------------- input into the game

  const KEYCODES = {
    ' ': ['Space', 32], Enter: ['Enter', 13], Backspace: ['Backspace', 8], Tab: ['Tab', 9], Escape: ['Escape', 27],
    Shift: ['ShiftLeft', 16], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
    '-': ['Minus', 189], '=': ['Equal', 187], '[': ['BracketLeft', 219], ']': ['BracketRight', 221], ';': ['Semicolon', 186],
    "'": ['Quote', 222], ',': ['Comma', 188], '.': ['Period', 190], '/': ['Slash', 191], '`': ['Backquote', 192],
  };
  const UNSHIFT = { '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0', _: '-', '+': '=', '{': '[', '}': ']', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`' };
  function keyInfo(key) {
    if (KEYCODES[key]) return KEYCODES[key];
    if (/^[a-z]$/i.test(key)) return ['Key' + key.toUpperCase(), key.toUpperCase().charCodeAt(0)];
    if (/^[0-9]$/.test(key)) return ['Digit' + key, key.charCodeAt(0)];
    if (UNSHIFT[key]) return keyInfo(UNSHIFT[key]);
    return ['', 0];
  }

  function gameDoc() {
    if (xr.canvas?.ownerDocument) return xr.canvas.ownerDocument;
    try { return $('vr-frame').contentDocument; } catch { return null; }
  }

  const held = new Map();
  function sendKey(type, key) {
    const doc = gameDoc();
    const win = doc?.defaultView;
    if (!win) return null;
    const [code, keyCode] = keyInfo(key);
    const charCode = type === 'keypress' ? key.charCodeAt(0) : 0;
    const e = new win.KeyboardEvent(type, { key, code, bubbles: true, cancelable: true, composed: true, shiftKey: held.has('Shift') || /^[A-Z]$/.test(key) || !!UNSHIFT[key] });
    Object.defineProperty(e, 'keyCode', { get: () => (type === 'keypress' ? charCode : keyCode) });
    Object.defineProperty(e, 'which', { get: () => (type === 'keypress' ? charCode : keyCode) });
    Object.defineProperty(e, 'charCode', { get: () => charCode });
    const target = doc.activeElement && doc.activeElement !== doc.documentElement ? doc.activeElement : (doc.body || doc);
    target.dispatchEvent(e);
    return e;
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

  // One key press from the VR keyboard: down, the typed text if a text box has focus, then up.
  function typeKey(key) {
    const doc = gameDoc();
    if (!doc) return;
    const down = sendKey('keydown', key);
    const printable = key.length === 1;
    if (printable) sendKey('keypress', key);
    if (down && !down.defaultPrevented) {
      const el = doc.activeElement;
      const editable = el && (el.isContentEditable || (/^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(button|checkbox|radio|range|submit|file|color)$/i.test(el.type || '')));
      if (editable) {
        try {
          if (printable) doc.execCommand('insertText', false, key);
          else if (key === 'Backspace') doc.execCommand('delete', false);
          else if (key === 'Enter' && el.tagName === 'TEXTAREA') doc.execCommand('insertText', false, '\n');
          else if (key === 'Enter' && el.form) el.form.requestSubmit?.();
        } catch {}
      }
    }
    sendKey('keyup', key);
  }

  function sendPointer(type, pressed, u, v) {
    const c = xr.canvas;
    if (!c) return;
    const doc = c.ownerDocument;
    const win = doc.defaultView;
    const r = c.getBoundingClientRect();
    const x = r.left + u * r.width;
    const y = r.top + (1 - v) * r.height;
    const target = doc.elementFromPoint(x, y) || c;
    const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, view: win, button: 0, buttons: pressed ? 1 : 0 };
    const map = { move: ['pointermove', 'mousemove'], down: ['pointerdown', 'mousedown'], up: ['pointerup', 'mouseup'] }[type];
    try { target.dispatchEvent(new win.PointerEvent(map[0], { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true })); } catch {}
    target.dispatchEvent(new win.MouseEvent(map[1], base));
    if (type === 'up') target.dispatchEvent(new win.MouseEvent('click', base));
    if (type === 'down') { try { target.focus?.({ preventScroll: true }); } catch {} }
  }

  // ---------------------------------------------------------------- WineDog VR Home

  const xr = { session: null, canvas: null, lastFind: 0, game: null };
  const screenCfg = () => Object.assign({ width: 4.5, distance: 3.4 }, read(LS_SCREEN, {}));
  const saveScreen = (s) => localStorage.setItem(LS_SCREEN, JSON.stringify(s));

  async function enter(startGame) {
    if (xr.session) return;
    if (!navigator.xr) { toast("This browser can't start VR."); return; }
    let session;
    try {
      // Ask for VR straight away (it needs the button press), then load the 3D side.
      session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'hand-tracking'] });
    } catch (e) {
      toast("VR couldn't start: " + (e?.message || e));
      return;
    }
    let mods;
    try { mods = await loadLibs(); } catch {
      session.end().catch(() => {});
      toast("WineDog VR couldn't load. Check your connection and try again.");
      return;
    }
    xr.session = session;
    window.__wdXR = true;
    try {
      await home(mods, session, startGame || null);
    } catch (e) {
      console.error(e);
      session.end().catch(() => {});
      toast("WineDog VR couldn't start: " + (e?.message || e));
    }
  }

  async function home([T, CMF, HMF], session, startGame) {
    const renderer = new T.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(1);
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local-floor');
    try { await renderer.xr.setSession(session); } catch {
      renderer.xr.setReferenceSpaceType('local');
      await renderer.xr.setSession(session);
    }

    const scene = new T.Scene();
    // Keeps the Videos and Music players laid out (out of sight) while their tabs are closed, so they keep playing.
    document.documentElement.classList.add('wd-xr-on');
    const inView = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const disposables = [];
    const track = (x) => { disposables.push(x); return x; };

    // ---------- the room: a sky that fades to a glowing horizon, a grid floor and a play area ring
    {
      const sky = document.createElement('canvas');
      sky.width = 4; sky.height = 512;
      const g = sky.getContext('2d');
      const grad = g.createLinearGradient(0, 0, 0, 512);
      grad.addColorStop(0, '#05070c');
      grad.addColorStop(0.42, '#16202f');
      grad.addColorStop(0.5, '#3d5270');
      grad.addColorStop(0.53, '#1a2333');
      grad.addColorStop(1, '#07090d');
      g.fillStyle = grad;
      g.fillRect(0, 0, 4, 512);
      const skyTex = track(new T.CanvasTexture(sky));
      skyTex.colorSpace = T.SRGBColorSpace;
      const skyMesh = new T.Mesh(track(new T.SphereGeometry(60, 48, 24)), track(new T.MeshBasicMaterial({ map: skyTex, side: T.BackSide, depthWrite: false })));
      skyMesh.renderOrder = -3; // the room is drawn first, everything else on top
      scene.add(skyMesh);
      const floor = new T.Mesh(track(new T.CircleGeometry(40, 96)), track(new T.MeshBasicMaterial({ color: 0x0d1118 })));
      floor.rotation.x = -Math.PI / 2;
      floor.renderOrder = -2;
      scene.add(floor);
      const grid = new T.GridHelper(80, 160, 0x2b3a52, 0x1a2230);
      grid.position.y = 0.003;
      grid.material.transparent = true;
      grid.material.opacity = 0.7;
      grid.renderOrder = -1;
      track(grid.geometry); track(grid.material);
      scene.add(grid);
      const ring = new T.Mesh(track(new T.RingGeometry(1.48, 1.5, 96)), track(new T.MeshBasicMaterial({ color: 0x4fb3ff, transparent: true, opacity: 0.35 })));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.006;
      ring.renderOrder = -1;
      scene.add(ring);
      const pts = [];
      for (let i = 0; i < 600; i++) {
        const a = Math.random() * Math.PI * 2, b = 0.08 + Math.random() * Math.PI * 0.45, r = 55;
        pts.push(Math.cos(a) * Math.cos(b) * r, Math.sin(b) * r, Math.sin(a) * Math.cos(b) * r);
      }
      const sg = track(new T.BufferGeometry());
      sg.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
      scene.add(new T.Points(sg, track(new T.PointsMaterial({ color: 0x9fb4d8, size: 0.12, sizeAttenuation: true }))));
    }

    // ---------- canvas panels with buttons
    const panels = [];
    const windows = []; // the app windows (assets/vr-apps.js)
    function panel(wm, hm, pxW, pxH, draw) {
      const canvas = document.createElement('canvas');
      canvas.width = pxW; canvas.height = pxH;
      const ctx = canvas.getContext('2d');
      const tex = track(new T.CanvasTexture(canvas));
      tex.colorSpace = T.SRGBColorSpace;
      tex.anisotropy = 4;
      const mesh = new T.Mesh(track(new T.PlaneGeometry(wm, hm)), track(new T.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false })));
      const p = {
        canvas, ctx, tex, mesh, hits: [], hover: null, pxW, pxH,
        redraw() { p.hits = []; ctx.clearRect(0, 0, pxW, pxH); draw(p, ctx); tex.needsUpdate = true; },
        hit(x, y, w, h, id, act, extra) { p.hits.push({ x, y, w, h, id, act, ...extra }); return p.hover === id; },
        px(uv) { return [uv.x * pxW, (1 - uv.y) * pxH]; },
        at(uv) {
          const x = uv.x * pxW, y = (1 - uv.y) * pxH;
          for (let i = p.hits.length - 1; i >= 0; i--) { const b = p.hits[i]; if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b; }
          return null;
        },
      };
      mesh.userData.panel = p;
      panels.push(p);
      return p;
    }
    function button(p, ctx, x, y, w, h, label, id, act, { primary = false, danger = false, disabled = false, size = 34, radius } = {}) {
      const hov = !disabled && p.hit(x, y, w, h, id, act);
      ctx.fillStyle = disabled ? 'rgba(40,48,62,.5)' : primary ? (hov ? '#7cc7ff' : C.accent) : danger ? (hov ? '#f07083' : C.danger) : hov ? C.hover : C.panel2;
      rr(ctx, x, y, w, h, radius ?? Math.min(18, h / 2));
      ctx.fill();
      ctx.fillStyle = disabled ? '#5d6a80' : primary ? C.accentText : C.text;
      ctx.font = `600 ${size}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, label, w - 16), x + w / 2, y + h / 2 + 1);
    }

    // ---------- library data
    const allGames = (await window.WineDogGames?.list?.()) || [];
    const lib = { tab: 'all', q: '', page: 0, perPage: 18, note: '' };
    const images = new Map();
    function image(g) {
      const src = iconUrl(g);
      if (!src) return null;
      let img = images.get(src);
      if (!img) {
        img = new Image();
        img.decoding = 'async';
        img.onload = () => dash.redraw();
        img.onerror = () => { img.failed = true; };
        img.src = src;
        images.set(src, img);
      }
      return img.complete && !img.failed && img.naturalWidth ? img : null;
    }
    function shown() {
      const byPath = new Map(allGames.map((g) => [g.path, g]));
      let list = lib.tab === 'fav' ? read('wd_favorites', []).map((p) => byPath.get(p)).filter(Boolean)
        : lib.tab === 'recent' ? read('wd_recent', []).map((p) => byPath.get(p)).filter(Boolean)
        : lib.tab === 'vr' ? allGames.filter((g) => g.vr)
        : allGames;
      const q = lib.q.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (q) list = list.filter((g) => g.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(q));
      return list;
    }

    // ---------- the dashboard: Library or Now Playing
    let view = 'library';
    const kb = { visible: false, target: 'search', shift: false };
    const dash = panel(1.7, 1.06, 1700, 1060, (p, ctx) => {
      ctx.fillStyle = C.panel;
      rr(ctx, 0, 0, p.pxW, p.pxH, 36);
      ctx.fill();
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 3;
      ctx.stroke();
      if (view === 'playing' && xr.game) drawPlaying(p, ctx); else drawLibrary(p, ctx);
    });

    function drawLibrary(p, ctx) {
      ctx.fillStyle = C.text;
      ctx.font = '700 50px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Library', 44, 70);
      const tabs = [['all', 'All games'], ['fav', 'Favorites'], ['recent', 'Recent'], ['vr', 'VR games']];
      let x = 280;
      for (const [id, label] of tabs) {
        ctx.font = '600 32px system-ui, sans-serif';
        const w = ctx.measureText(label).width + 56;
        const on = lib.tab === id;
        const hov = p.hit(x, 40, w, 62, 'tab-' + id, () => { lib.tab = id; lib.page = 0; dash.redraw(); });
        ctx.fillStyle = on ? C.accent : hov ? C.hover : 'rgba(0,0,0,0)';
        rr(ctx, x, 40, w, 62, 31);
        ctx.fill();
        ctx.fillStyle = on ? C.accentText : C.text;
        ctx.textAlign = 'center';
        ctx.fillText(label, x + w / 2, 72);
        x += w + 10;
      }
      // Search box: opens the VR keyboard.
      const sx = 1180, sw = 476;
      const typing = kb.visible && kb.target === 'search';
      const hov = p.hit(sx, 40, sw, 62, 'search', () => { kb.target = 'search'; showKeyboard(true); dash.redraw(); });
      ctx.fillStyle = hov || typing ? C.hover : C.panel2;
      rr(ctx, sx, 40, sw, 62, 31);
      ctx.fill();
      ctx.strokeStyle = typing ? C.accent : C.line;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.font = '500 30px system-ui, sans-serif';
      ctx.fillStyle = lib.q ? C.text : C.muted;
      ctx.fillText(fitText(ctx, lib.q ? lib.q + (typing ? '|' : '') : '\u{1F50D}  Search games', sw - 60), sx + 28, 72);

      const list = shown();
      const pages = Math.max(1, Math.ceil(list.length / lib.perPage));
      lib.page = Math.min(lib.page, pages - 1);
      const items = list.slice(lib.page * lib.perPage, (lib.page + 1) * lib.perPage);
      const cols = 6, gap = 22, gx = 44, gy = 130;
      const tw = (p.pxW - gx * 2 - gap * (cols - 1)) / cols;
      const th = tw + 52;
      items.forEach((g, i) => {
        const x = gx + (i % cols) * (tw + gap);
        const y = gy + Math.floor(i / cols) * (th + 12);
        const h = p.hit(x, y, tw, th, 'game-' + g.path, () => openGame(g));
        ctx.save();
        rr(ctx, x, y, tw, tw, 18);
        ctx.clip();
        const img = image(g);
        if (img) {
          const s = Math.max(tw / img.naturalWidth, tw / img.naturalHeight);
          const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
          ctx.drawImage(img, x + (tw - iw) / 2, y + (tw - ih) / 2, iw, ih);
        } else {
          const hh = hue(g.name);
          ctx.fillStyle = `hsl(${hh} 32% 20%)`;
          ctx.fillRect(x, y, tw, tw);
          ctx.fillStyle = `hsl(${hh} 60% 80%)`;
          ctx.font = '700 70px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(g.name.replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 2).toUpperCase() || '?', x + tw / 2, y + tw / 2);
        }
        ctx.restore();
        if (h) {
          ctx.strokeStyle = C.accent;
          ctx.lineWidth = 6;
          rr(ctx, x - 3, y - 3, tw + 6, tw + 6, 20);
          ctx.stroke();
        }
        if (g.vr) {
          ctx.fillStyle = C.accent;
          rr(ctx, x + 12, y + 12, 70, 38, 10);
          ctx.fill();
          ctx.fillStyle = C.accentText;
          ctx.font = '800 26px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('VR', x + 47, y + 32);
        }
        ctx.fillStyle = h ? '#fff' : C.text;
        ctx.font = '500 27px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(fitText(ctx, g.name, tw - 6), x + 4, y + tw + 28);
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = C.muted;
      ctx.font = '500 30px system-ui, sans-serif';
      if (!items.length) {
        ctx.fillText(lib.tab === 'vr' ? 'No VR games yet. Add vr.txt to a WebXR game’s folder and run Update Games.' : 'Nothing here yet.', p.pxW / 2, 500);
      }
      const py = p.pxH - 86;
      button(p, ctx, p.pxW / 2 - 250, py, 120, 60, '◀', 'prev', () => { lib.page = Math.max(0, lib.page - 1); dash.redraw(); }, { disabled: lib.page === 0 });
      button(p, ctx, p.pxW / 2 + 130, py, 120, 60, '▶', 'next', () => { lib.page = Math.min(pages - 1, lib.page + 1); dash.redraw(); }, { disabled: lib.page >= pages - 1 });
      ctx.fillStyle = C.muted;
      ctx.font = '500 30px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${lib.page + 1} / ${pages}`, p.pxW / 2, py + 31);
      ctx.textAlign = 'right';
      ctx.fillText(`${list.length} game${list.length === 1 ? '' : 's'}`, p.pxW - 44, py + 31);
      if (lib.note) {
        ctx.fillStyle = C.gold;
        ctx.textAlign = 'left';
        ctx.fillText(fitText(ctx, lib.note, 560), 44, py + 31);
      }
    }

    function drawPlaying(p, ctx) {
      const g = xr.game;
      ctx.fillStyle = C.muted;
      ctx.font = '600 30px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('NOW PLAYING', 60, 80);
      const img = image(g);
      const cs = 300;
      ctx.save();
      rr(ctx, 60, 130, cs, cs, 24);
      ctx.clip();
      if (img) {
        const s = Math.max(cs / img.naturalWidth, cs / img.naturalHeight);
        ctx.drawImage(img, 60 + (cs - img.naturalWidth * s) / 2, 130 + (cs - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
      } else { ctx.fillStyle = `hsl(${hue(g.name)} 32% 22%)`; ctx.fillRect(60, 130, cs, cs); }
      ctx.restore();
      ctx.fillStyle = C.text;
      ctx.font = '700 64px system-ui, sans-serif';
      ctx.fillText(fitText(ctx, g.name, 1200), 400, 180);
      button(p, ctx, 400, 240, 300, 84, 'Resume', 'resume', () => setDashboard(false), { primary: true, size: 38 });
      button(p, ctx, 720, 240, 260, 84, 'Restart', 'restart', restartGame, { size: 38 });
      button(p, ctx, 1000, 240, 300, 84, 'Close game', 'close', () => { closeGame(); view = 'library'; dash.redraw(); bar.redraw(); }, { danger: true, size: 38 });
      const m = isMuted();
      button(p, ctx, 1320, 240, 320, 84, m ? '🔇  Unmute' : '🔊  Mute', 'mute', () => setMuted(!m), { primary: m, size: 38 });

      ctx.fillStyle = C.muted;
      ctx.font = '600 30px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('SCREEN', 60, 520);
      const s = screenCfg();
      const adjust = (f) => () => { const c = screenCfg(); f(c); saveScreen(c); layoutScreen(); dash.redraw(); };
      button(p, ctx, 60, 560, 250, 84, 'Smaller', 'smaller', adjust((c) => { c.width = Math.max(1.5, c.width / 1.15); }));
      button(p, ctx, 330, 560, 250, 84, 'Bigger', 'bigger', adjust((c) => { c.width = Math.min(16, c.width * 1.15); }));
      button(p, ctx, 600, 560, 250, 84, 'Closer', 'closer', adjust((c) => { c.distance = Math.max(1.2, c.distance - 0.4); }));
      button(p, ctx, 870, 560, 250, 84, 'Farther', 'farther', adjust((c) => { c.distance = Math.min(14, c.distance + 0.4); }));
      button(p, ctx, 1140, 560, 300, 84, 'Move here', 'recenter', () => placeScreen());
      ctx.fillStyle = C.muted;
      ctx.font = '500 28px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${s.width.toFixed(1)} m wide, ${s.distance.toFixed(1)} m away`, 60, 690);

      ctx.fillStyle = C.muted;
      ctx.font = '600 30px system-ui, sans-serif';
      ctx.fillText('CONTROLS', 60, 780);
      ctx.font = '500 28px system-ui, sans-serif';
      ctx.fillStyle = C.text;
      [
        'Point at the screen and pull the trigger (or pinch) to click.',
        'Left stick: W A S D.  Right stick: arrow keys.  A: Space.  B: Enter.  X: Z.  Y: X.  Grips: Shift.',
        'Press a thumbstick in to open or close this dashboard.  Hold the trigger on a grab bar to move things.',
      ].forEach((t, i) => ctx.fillText(t, 60, 830 + i * 46));
    }

    // ---------- the bottom bar: Library, Now Playing, Keyboard | app windows | game sound, Exit VR, clock
    const bar = panel(2.2, 0.17, 2200, 170, (p, ctx) => {
      ctx.fillStyle = C.panel;
      rr(ctx, 0, 0, p.pxW, p.pxH, 40);
      ctx.fill();
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 3;
      ctx.stroke();
      const items = [
        ['library', 'Library', 190, () => { view = 'library'; setDashboard(true); }, dashOpen && view === 'library', false],
        ['playing', 'Now Playing', 250, () => { view = 'playing'; setDashboard(true); }, dashOpen && view === 'playing' && !!xr.game, !xr.game],
        ['keyboard', 'Keyboard', 200, () => { kb.target = xr.game ? 'game' : 'search'; showKeyboard(!kb.visible); dash.redraw(); }, kb.visible, false],
      ];
      let x = 24;
      const tab = (id, label, w, act, on, disabled, icon) => {
        const hov = !disabled && p.hit(x, 25, w, 120, id, act);
        ctx.fillStyle = on ? 'rgba(79,179,255,.22)' : hov ? C.hover : 'rgba(0,0,0,0)';
        rr(ctx, x, 25, w, 120, 26);
        ctx.fill();
        if (on) { ctx.fillStyle = C.accent; rr(ctx, x + w / 2 - 40, 132, 80, 8, 4); ctx.fill(); }
        const col = disabled ? '#566278' : C.text;
        if (icon) {
          text(ctx, icon, x + w / 2, 66, { size: 44, align: 'center', color: col });
          text(ctx, label, x + w / 2, 116, { size: 24, weight: 600, align: 'center', color: col });
        } else text(ctx, label, x + w / 2, 86, { size: 34, weight: 600, align: 'center', color: col });
        x += w + 10;
      };
      for (const it of items) tab(...it);
      ctx.fillStyle = C.line;
      ctx.fillRect(x + 2, 40, 3, 90);
      x += 16;
      for (const w of windows) tab('app-' + w.def.id, w.def.label, 140, () => toggleWindow(w), w.open, false, w.def.icon);
      ctx.fillRect(x + 2, 40, 3, 90);
      x += 16;
      const m = isMuted();
      tab('mute', m ? 'Sound off' : 'Sound on', 150, () => setMuted(!m), m, false, m ? '🔇' : '🔊');
      button(p, ctx, x + 6, 35, 210, 100, 'Exit VR', 'exit', () => session.end(), { danger: true, size: 36, radius: 26 });
      text(ctx, new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), p.pxW - 40, 86, { size: 48, weight: 600, align: 'right' });
    });

    // ---------- the VR keyboard
    const ROWS = [
      ['`', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', ['Backspace', '⌫', 1.6]],
      [['Tab', 'Tab', 1.4], 'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '[', ']', '/'],
      [['Escape', 'Esc', 1.6], 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'", ['Enter', 'Enter', 2]],
      [['Shift', 'Shift', 2.1], 'z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', ['ArrowUp', '↑', 1], ['Hide', 'Hide', 1.5]],
      [[' ', '', 8.6], ['ArrowLeft', '←', 1], ['ArrowDown', '↓', 1], ['ArrowRight', '→', 1]],
    ];
    const SHIFT_MAP = { '`': '~', 1: '!', 2: '@', 3: '#', 4: '$', 5: '%', 6: '^', 7: '&', 8: '*', 9: '(', 0: ')', '-': '_', '=': '+', '[': '{', ']': '}', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?' };
    const keyboard = panel(1.5, 0.52, 1500, 520, (p, ctx) => {
      ctx.fillStyle = C.panel;
      rr(ctx, 0, 0, p.pxW, p.pxH, 30);
      ctx.fill();
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = C.muted;
      ctx.font = '500 24px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(typeof kb.target === 'object' ? `Typing in: ${kb.target.name}` : kb.target === 'search' ? 'Typing in: Library search' : `Typing in: ${xr.game?.name || 'game'}`, 30, 26);
      const unit = 92, gap = 8, top = 48, kh = 84;
      ROWS.forEach((row, r) => {
        const widths = row.map((k) => (Array.isArray(k) ? k[2] : 1));
        const total = widths.reduce((a, b) => a + b, 0) * unit + gap * (row.length - 1);
        let x = (p.pxW - total) / 2;
        const y = top + r * (kh + gap);
        row.forEach((k, i) => {
          const [key, label] = Array.isArray(k) ? k : [k, k];
          const w = widths[i] * unit;
          const text = key.length === 1 && key !== ' ' ? (kb.shift ? (SHIFT_MAP[key] || key.toUpperCase()) : key) : label;
          const hov = p.hit(x, y, w, kh, 'k' + r + '-' + i, () => pressKey(key));
          const on = key === 'Shift' && kb.shift;
          ctx.fillStyle = on ? C.accent : hov ? C.hover : C.panel2;
          rr(ctx, x, y, w, kh, 14);
          ctx.fill();
          ctx.fillStyle = on ? C.accentText : C.text;
          ctx.font = `600 ${label.length > 2 ? 30 : 38}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(text, x + w / 2, y + kh / 2 + 1);
          x += w + gap;
        });
      });
    });

    function pressKey(key) {
      if (key === 'Hide') { showKeyboard(false); dash.redraw(); return; }
      if (key === 'Shift') { kb.shift = !kb.shift; keyboard.redraw(); return; }
      let k = key;
      if (k.length === 1 && k !== ' ' && kb.shift) k = SHIFT_MAP[k] || k.toUpperCase();
      if (kb.shift && k.length === 1) { kb.shift = false; keyboard.redraw(); }
      if (typeof kb.target === 'object') {
        // Typing into a VR window (assets/vr-apps.js): a text buffer that the window shows.
        const t = kb.target;
        if (k === 'Backspace') t.value = t.value.slice(0, -1);
        else if (k === 'Escape') { showKeyboard(false); refreshWindows(); return; }
        else if (k === 'Enter') {
          const v = t.value;
          if (t.keepOpen) t.value = ''; else showKeyboard(false);
          t.change?.(t.value);
          t.enter?.(v);
          refreshWindows();
          return;
        } else if (k.length === 1) t.value += k;
        t.change?.(t.value);
        refreshWindows();
      } else if (kb.target === 'search') {
        if (k === 'Backspace') lib.q = lib.q.slice(0, -1);
        else if (k === 'Enter' || k === 'Escape') showKeyboard(false);
        else if (k.length === 1) lib.q += k;
        lib.page = 0;
        dash.redraw();
      } else {
        typeKey(k);
      }
    }

    // ---------- the giant screen
    const pic = document.createElement('canvas');
    pic.width = 1280; pic.height = 720;
    const pctx = pic.getContext('2d');
    const screenTex = track(new T.CanvasTexture(pic));
    screenTex.colorSpace = T.SRGBColorSpace;
    screenTex.minFilter = T.LinearFilter;
    screenTex.generateMipmaps = false;
    const rig = new T.Group();
    rig.visible = false;
    scene.add(rig);
    const screen = new T.Mesh(track(new T.PlaneGeometry(1, 1)), track(new T.MeshBasicMaterial({ map: screenTex, toneMapped: false })));
    const bezel = new T.Mesh(track(new T.PlaneGeometry(1, 1)), track(new T.MeshBasicMaterial({ color: 0x000000 })));
    const glow = new T.Mesh(track(new T.PlaneGeometry(1, 1)), track(new T.MeshBasicMaterial({ color: 0x4fb3ff, transparent: true, opacity: 0.06 })));
    glow.rotation.x = -Math.PI / 2;
    rig.add(bezel, screen, glow);
    let aspect = 16 / 9;
    // Under the screen: open the dashboard, and turn the game's sound on or off.
    const pill = panel(0.68, 0.09, 680, 90, (p, ctx) => {
      const hov = p.hit(0, 0, 480, p.pxH, 'dash', () => { view = 'playing'; setDashboard(true); });
      ctx.fillStyle = hov ? C.hover : 'rgba(23,28,38,.85)';
      rr(ctx, 0, 0, 480, p.pxH, 45);
      ctx.fill();
      text(ctx, '☰  Dashboard', 240, p.pxH / 2 + 1, { size: 36, weight: 600, align: 'center' });
      const m = isMuted();
      const hm = p.hit(500, 0, 180, p.pxH, 'mute', () => setMuted(!m));
      ctx.fillStyle = hm ? C.hover : m ? 'rgba(224,86,107,.85)' : 'rgba(23,28,38,.85)';
      rr(ctx, 500, 0, 180, p.pxH, 45);
      ctx.fill();
      text(ctx, m ? '🔇' : '🔊', 590, p.pxH / 2 + 2, { size: 40, align: 'center' });
    });
    pill.mesh.visible = false;
    rig.add(pill.mesh);
    let screenGrab = null; // the giant screen's grab bar (made with the others below)

    function layoutScreen() {
      const s = screenCfg();
      const h = s.width / aspect;
      const y = Math.max(1.6, h / 2 + 0.4);
      screen.scale.set(s.width, h, 1);
      bezel.scale.set(s.width + 0.06, h + 0.06, 1);
      screen.position.set(0, y, -s.distance);
      bezel.position.set(0, y, -s.distance - 0.01);
      glow.scale.set(s.width * 1.1, 2.5, 1);
      glow.position.set(0, 0.008, -s.distance + 1.1);
      const ps = Math.max(1, s.distance / 2.5);
      pill.mesh.scale.setScalar(ps);
      pill.mesh.position.set(0, y - h / 2 - 0.08 - 0.045 * ps, -s.distance + 0.02);
      if (screenGrab) {
        screenGrab.bar.mesh.scale.setScalar(ps * 1.5);
        screenGrab.bar.mesh.position.set(0, pill.mesh.position.y - 0.1 * ps, -s.distance + 0.03);
      }
    }

    // Where the person's head is, and which way they face (yaw only).
    const headPos = new T.Vector3();
    const headDir = new T.Vector3();
    function headYaw() {
      const cam = renderer.xr.getCamera();
      cam.getWorldPosition(headPos);
      cam.getWorldDirection(headDir);
      headDir.y = 0;
      if (headDir.lengthSq() < 1e-4) headDir.set(0, 0, -1);
      headDir.normalize();
      if (headPos.y < 0.3) headPos.y = 1.6;
      return Math.atan2(-headDir.x, -headDir.z);
    }
    function placeScreen() {
      const yaw = headYaw();
      rig.position.set(headPos.x, 0, headPos.z);
      rig.rotation.y = yaw;
      layoutScreen();
    }

    // The dashboard appears in front of you each time it opens, a little below eye level.
    const dashGroup = new T.Group();
    dashGroup.add(dash.mesh, bar.mesh);
    bar.mesh.position.set(0, -0.66, 0.05);
    bar.mesh.rotation.x = -0.15;
    scene.add(dashGroup);
    const kbGroup = new T.Group();
    kbGroup.add(keyboard.mesh);
    kbGroup.visible = false;
    scene.add(kbGroup);
    let dashOpen = true;
    function setDashboard(open) {
      dashOpen = open;
      if (open) {
        const yaw = headYaw();
        const d = 1.7;
        dashGroup.position.set(headPos.x - Math.sin(yaw) * d, Math.max(1.15, headPos.y + 0.02), headPos.z - Math.cos(yaw) * d);
        dashGroup.rotation.y = yaw;
        dash.redraw();
      }
      bar.redraw();
      dashGroup.visible = open;
      pill.mesh.visible = !open && !!xr.game;
      if (kb.visible) showKeyboard(true);
    }
    function showKeyboard(on, near) {
      const was = kb.visible;
      kb.visible = on;
      if (!on) kb.moved = false;
      // Once you've moved the keyboard yourself, it stays where you put it until it's hidden.
      if (on && (near || !was || !kb.moved)) {
        kb.moved = false;
        const nearPos = near ? near.getWorldPosition(new T.Vector3()) : null;
        if (nearPos) {
          // Under the window you're typing into.
          headYaw();
          const yaw = Math.atan2(-(nearPos.x - headPos.x), -(nearPos.z - headPos.z));
          kbGroup.position.set(nearPos.x, Math.max(0.8, nearPos.y - near.scale.y * (near.userData.halfH || 0.5) - 0.35), nearPos.z);
          kbGroup.rotation.set(0, yaw, 0);
          kbGroup.translateZ(0.4);
        } else if (dashOpen) {
          // Under the dashboard if it's open, otherwise low in front of you, tilted like a real keyboard.
          kbGroup.position.copy(dashGroup.position);
          kbGroup.rotation.set(0, dashGroup.rotation.y, 0);
          kbGroup.translateY(-1.05);
          kbGroup.translateZ(0.45);
        } else {
          const yaw = headYaw();
          kbGroup.position.set(headPos.x - Math.sin(yaw) * 0.7, Math.max(0.8, headPos.y - 0.6), headPos.z - Math.cos(yaw) * 0.7);
          kbGroup.rotation.set(0, yaw, 0);
        }
        keyboard.mesh.rotation.x = -0.6;
      }
      if (on) keyboard.redraw();
      kbGroup.visible = on;
      bar.redraw();
    }

    // ---------- grab bars: hold the trigger on one to move what it's under
    const grabs = [];
    function grabBar(group, { y, z = 0.01, onClose, onGrab, yawOnly = false }) {
      const g = { group, active: null, yawOnly, onGrab };
      g.bar = panel(0.6, 0.07, 600, 70, (p, ctx) => {
        const hov = p.hit(140, 0, 320, 70, 'grab', () => {}, { grab: g });
        ctx.fillStyle = g.active ? C.accent : hov ? '#e3efff' : 'rgba(205,216,232,.72)';
        rr(ctx, 160, 22, 280, 26, 13);
        ctx.fill();
        if (onClose) {
          const hc = p.hit(486, 5, 60, 60, 'close', onClose);
          ctx.fillStyle = hc ? C.danger : 'rgba(23,28,38,.9)';
          ctx.beginPath(); ctx.arc(516, 35, 28, 0, Math.PI * 2); ctx.fill();
          text(ctx, '✕', 516, 37, { size: 30, weight: 700, align: 'center' });
        }
      });
      g.bar.mesh.position.set(0, y, z);
      g.bar.mesh.userData.grab = g;
      group.add(g.bar.mesh);
      g.bar.redraw();
      grabs.push(g);
      return g;
    }
    function startGrab(h, g, hit) {
      if (g.active) return;
      g.onGrab?.();
      g.active = h;
      h.grab = g;
      h.grabDist = hit.distance;
      g.bar.redraw();
    }
    function endGrab(h) {
      const g = h.grab;
      h.grab = null;
      if (!g) return;
      g.active = null;
      g.bar.redraw();
    }
    const grabPoint = new T.Vector3();
    const grabOff = new T.Vector3();
    // Keeps the grab bar on the end of the laser, with the thing turned to face you.
    function moveGrab(h) {
      const g = h.grab;
      const ay = h.source?.gamepad?.axes?.[3] ?? 0;
      if (Math.abs(ay) > 0.25) h.grabDist = Math.min(12, Math.max(0.35, h.grabDist - ay * 0.04));
      grabPoint.copy(origin).addScaledVector(dir, h.grabDist);
      headYaw();
      const grp = g.group;
      if (g.yawOnly) grp.rotation.set(0, Math.atan2(headPos.x - grabPoint.x, headPos.z - grabPoint.z), 0);
      else { grp.position.copy(grabPoint); grp.lookAt(headPos); }
      grabOff.copy(g.bar.mesh.position).multiply(grp.scale).applyQuaternion(grp.quaternion);
      grp.position.copy(grabPoint).sub(grabOff);
    }
    grabBar(dashGroup, { y: -0.81, z: 0.08, onClose: () => setDashboard(false) });
    grabBar(kbGroup, { y: -0.29, z: 0.18, onClose: () => { showKeyboard(false); dash.redraw(); }, onGrab: () => { kb.moved = true; } });
    screenGrab = grabBar(rig, { y: 0, yawOnly: true });

    // ---------- app windows: Videos, Music, Chat, Maps, Draw (assets/vr-apps.js)
    const DOCK_SCALE = 0.3;
    function refreshWindows() { for (const w of windows) if (w.open) w.dirty = true; }
    onPic = refreshWindows;
    function makeKit(win) {
      return {
        T, C, rr, fitText, hue, text, wrap, img, button,
        // Opens the VR keyboard on a text box: { id, name, value, enter(v), change(v), keepOpen }.
        type(t) { kb.target = { ...t, win, value: t.value || '' }; showKeyboard(true, win.docked ? null : win.group); refreshWindows(); },
        typing(id) { return kb.visible && typeof kb.target === 'object' && kb.target.id === id ? kb.target.value : null; },
        clearTyping(id) { if (typeof kb.target === 'object' && kb.target.id === id) kb.target.value = ''; },
      };
    }
    function applyScale(win) { win.group.scale.setScalar(win.scale * (win.docked ? DOCK_SCALE : 1)); }
    for (const def of window.WDVRApps || []) {
      const win = { def, open: false, docked: null, dirty: true, scale: 1, group: new T.Group() };
      const self = {
        redraw: () => { win.dirty = true; },
        close: () => closeWindow(win),
        dock: (h) => dockWindow(win, h),
        undock: () => undockWindow(win, true),
        get docked() { return !!win.docked; },
        scale: (f) => { win.scale = Math.min(3, Math.max(0.4, win.scale * f)); applyScale(win); },
      };
      try { win.api = def.create(makeKit(win), self); } catch (e) { console.error(e); continue; }
      win.content = panel(def.w, def.h, def.pxW, def.pxH, (p, ctx) => {
        ctx.fillStyle = C.panel;
        rr(ctx, 0, 0, p.pxW, p.pxH, 36);
        ctx.fill();
        ctx.strokeStyle = C.line;
        ctx.lineWidth = 3;
        ctx.stroke();
        try { win.api.draw(p, ctx); } catch (e) { console.error(e); }
      });
      win.content.mesh.userData.win = win;
      win.group.add(win.content.mesh);
      win.grab = grabBar(win.group, { y: -def.h / 2 - 0.06, onClose: () => closeWindow(win), onGrab: () => { if (win.docked) undockWindow(win, false); } });
      win.group.visible = false;
      win.group.userData.halfH = def.h / 2;
      scene.add(win.group);
      windows.push(win);
    }
    function placeWindow(win) {
      const base = headYaw();
      // Side by side around you, next to the dashboard if it's open.
      const n = windows.filter((w) => w.open && w !== win && !w.docked).length;
      const offs = dashOpen ? [0.95, -0.95, 1.8, -1.8, 0] : [0, 0.95, -0.95, 1.8, -1.8];
      const yaw = base + offs[n % offs.length];
      const d = 1.6;
      win.group.position.set(headPos.x - Math.sin(yaw) * d, Math.max(1.1, headPos.y - 0.05), headPos.z - Math.cos(yaw) * d);
      win.group.rotation.set(0, yaw, 0);
    }
    function openWindow(win) {
      win.open = true;
      win.group.visible = true;
      if (!win.docked) placeWindow(win);
      try { win.api.open?.(); } catch (e) { console.error(e); }
      win.dirty = true;
      bar.redraw();
    }
    function closeWindow(win) {
      if (!win.open) return;
      for (const h of hands) { if (h.grab === win.grab) endGrab(h); if (h.drag?.win === win) h.drag = null; }
      try { win.api.close?.(); } catch (e) { console.error(e); }
      if (win.docked) undockWindow(win, false);
      win.open = false;
      win.group.visible = false;
      if (kb.visible && typeof kb.target === 'object' && kb.target.win === win) showKeyboard(false);
      bar.redraw();
    }
    function toggleWindow(win) { if (win.open) closeWindow(win); else openWindow(win); }
    // Docks a window just above the other hand (not the one pointing): it follows that hand and turns to face you.
    function dockWindow(win, h) {
      const other = hands.find((x) => x !== h && x.source) || hands[h ? 1 - h.i : 0];
      for (const w of windows) if (w !== win && w.docked === other) undockWindow(w, true);
      win.docked = other;
      applyScale(win);
      followHand(win);
      win.dirty = true;
    }
    function undockWindow(win, place) {
      if (!win.docked) return;
      win.docked = null;
      applyScale(win);
      if (place) placeWindow(win);
      win.dirty = true;
    }
    const handPos = new T.Vector3();
    function followHand(win) {
      grips[win.docked.i].getWorldPosition(handPos);
      headYaw();
      const s = win.group.scale.y;
      win.group.position.set(handPos.x, handPos.y + 0.06 + (win.def.h / 2 + 0.1) * s, handPos.z);
      win.group.lookAt(headPos);
    }
    function setMuted(m) {
      try { localStorage.setItem('wd_muted', JSON.stringify(!!m)); } catch {}
      applyMute();
      bar.redraw();
      pill.redraw();
      if (view === 'playing') dash.redraw();
    }

    // ---------- games
    function openGame(g) {
      if (g.vr) {
        // A VR game runs its own VR, so leave WineDog VR Home and open it.
        lib.note = `Opening ${g.name}… press its Enter VR button.`;
        dash.redraw();
        setTimeout(() => { session.end().catch(() => {}); launchVRGame(g); }, 700);
        return;
      }
      releaseAllKeys();
      xr.game = g;
      window.__wdBigFrames = new Set();
      xr.canvas = null;
      xr.lastFind = 0;
      noPicture = false;
      aspect = 16 / 9;
      pic.width = 1280; pic.height = 720;
      drawMessage(`Loading ${g.name}…`);
      applyMute();
      $('vr-frame').src = gameUrl(g);
      try {
        const recent = read('wd_recent', []);
        localStorage.setItem('wd_recent', JSON.stringify([g.path, ...recent.filter((p) => p !== g.path)].slice(0, 8)));
      } catch {}
      rig.visible = true;
      placeScreen();
      view = 'playing';
      kb.target = 'game';
      showKeyboard(false);
      setDashboard(false);
    }
    function restartGame() {
      if (!xr.game) return;
      const f = $('vr-frame');
      window.__wdBigFrames = new Set();
      xr.canvas = null;
      try { f.contentWindow.location.reload(); } catch { f.src = gameUrl(xr.game); }
      setDashboard(false);
    }
    function closeGame() {
      releaseAllKeys();
      xr.game = null;
      xr.canvas = null;
      rig.visible = false;
      pill.mesh.visible = false;
      kb.target = 'search';
      const f = $('vr-frame');
      if (f.getAttribute('src')) f.src = 'about:blank';
      window.__wdBigFrames = new Set();
    }

    let noPicture = false;
    function drawMessage(text) {
      pctx.fillStyle = '#0b0e14';
      pctx.fillRect(0, 0, pic.width, pic.height);
      pctx.fillStyle = C.text;
      pctx.font = `500 ${Math.round(pic.width / 30)}px system-ui, sans-serif`;
      pctx.textAlign = 'center';
      pctx.textBaseline = 'middle';
      const lines = text.split('\n');
      lines.forEach((line, i) => pctx.fillText(line, pic.width / 2, pic.height / 2 + (i - (lines.length - 1) / 2) * pic.width / 22));
      screenTex.needsUpdate = true;
    }

    // ---------- controllers and hands
    const ray = new T.Raycaster();
    const cmf = CMF?.XRControllerModelFactory ? new CMF.XRControllerModelFactory() : null;
    const hmf = HMF?.XRHandModelFactory ? new HMF.XRHandModelFactory() : null;
    const grips = [];
    const hands = [0, 1].map((i) => {
      const c = renderer.xr.getController(i);
      const line = new T.Line(
        track(new T.BufferGeometry().setFromPoints([new T.Vector3(0, 0, 0), new T.Vector3(0, 0, -1)])),
        track(new T.LineBasicMaterial({ color: 0x9fd6ff, transparent: true, opacity: 0.75 })),
      );
      c.add(line);
      const dot = new T.Mesh(track(new T.SphereGeometry(0.01, 12, 8)), track(new T.MeshBasicMaterial({ color: 0xffffff })));
      dot.visible = false;
      scene.add(c, dot);
      const grip = renderer.xr.getControllerGrip(i);
      grips[i] = grip;
      scene.add(grip);
      try {
        if (cmf) grip.add(cmf.createControllerModel(grip));
        if (hmf) { const hand = renderer.xr.getHand(i); hand.add(hmf.createHandModel(hand, 'mesh')); scene.add(hand); }
      } catch {}
      const h = { i, c, line, dot, source: null, pressed: false, hit: null, lastUV: null, downOnScreen: false, stick: {}, btn: {}, grab: null, drag: null };
      c.addEventListener('connected', (e) => { h.source = e.data; });
      c.addEventListener('disconnected', () => { h.source = null; });
      c.addEventListener('selectstart', () => {
        h.pressed = true;
        const hit = h.hit;
        h.downOnScreen = hit?.object === screen;
        if (!hit) return;
        if (hit.object === screen) sendPointer('down', true, hit.uv.x, hit.uv.y);
        else {
          const p = hit.object.userData.panel;
          const b = p?.at(hit.uv);
          if (b?.grab) { startGrab(h, b.grab, hit); pulse(h, 0.3, 30); return; }
          const [x, y] = p ? p.px(hit.uv) : [0, 0];
          if (b?.act) { b.act(x, y, h); pulse(h, 0.25, 25); return; }
          // Dragging on a window (the map, the drawing).
          const win = hit.object.userData.win;
          try { if (win?.api.pointer?.('down', x, y, h)) h.drag = { win, mesh: hit.object, x, y }; } catch (e) { console.error(e); }
        }
      });
      c.addEventListener('selectend', () => {
        h.pressed = false;
        if (h.grab) endGrab(h);
        if (h.drag) {
          const d = h.drag;
          h.drag = null;
          try { d.win.api.pointer?.('up', d.x, d.y, h); } catch (e) { console.error(e); }
        }
        if (!h.downOnScreen) return;
        h.downOnScreen = false;
        const uv = h.hit?.object === screen ? h.hit.uv : h.lastUV;
        if (uv) sendPointer('up', false, uv.x, uv.y);
      });
      return h;
    });
    function pulse(h, strength, ms) {
      try { h.source?.gamepad?.hapticActuators?.[0]?.pulse?.(strength, ms); } catch {}
    }

    const origin = new T.Vector3();
    const dir = new T.Vector3();
    const STICK = { left: ['a', 'd', 'w', 's'], right: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] };
    const BTN = { right: { 4: ' ', 5: 'Enter', 1: 'Shift' }, left: { 4: 'z', 5: 'x', 1: 'Shift' } };

    function pollGamepad(h) {
      const src = h.source;
      const gp = src?.gamepad;
      if (!gp || !src.handedness || src.handedness === 'none') return;
      const side = src.handedness;
      // Pressing a thumbstick in opens and closes the dashboard.
      const stickDown = !!gp.buttons[3]?.pressed;
      if (stickDown && !h.btn.stick) { if (xr.game) view = 'playing'; setDashboard(!dashOpen); }
      h.btn.stick = stickDown;
      const ax = gp.axes[2] ?? 0, ay = gp.axes[3] ?? 0;
      const on = (val, was) => (was ? val > 0.35 : val > 0.6);
      const st = h.stick;
      st.L = on(-ax, st.L); st.R = on(ax, st.R); st.U = on(-ay, st.U); st.D = on(ay, st.D);
      if (dashOpen && h.hit?.object === dash.mesh && view === 'library') {
        // Flick a stick to turn library pages.
        const any = st.R || st.D || st.L || st.U;
        if (any && !h.btn.page) {
          lib.page = st.R || st.D ? lib.page + 1 : Math.max(0, lib.page - 1);
          dash.redraw();
        }
        h.btn.page = any;
      }
      // Pointing at a window that uses the stick (the map zooms, the chat scrolls), or holding a grab bar
      // (the stick moves it nearer or farther), keeps the stick away from the game.
      const win = h.hit?.object?.userData?.win;
      if (!h.grab && win?.api.stick) { try { win.api.stick(ax, ay, h); } catch (e) { console.error(e); } }
      const toGame = !dashOpen && !!xr.game && !h.grab && !win?.api.stick;
      const [L, R, U, D] = STICK[side] || STICK.right;
      const who = 'stick' + side;
      setKey(L, toGame && st.L, who); setKey(R, toGame && st.R, who);
      setKey(U, toGame && st.U, who); setKey(D, toGame && st.D, who);
      for (const [idx, key] of Object.entries(BTN[side] || {})) setKey(key, toGame && !!gp.buttons[idx]?.pressed, side + idx);
    }

    // For testing in a headset emulator: /1/?vr=1&vrdebug shows the 3D side as window.WDVR.debug.
    if (new URLSearchParams(location.search).has('vrdebug')) {
      window.WDVR.debug = { T, scene, renderer, panels, windows, grabs, hands, dash, bar, keyboard, kbGroup, dashGroup, rig, screen, pill, kb, setDashboard, openGame, openWindow, closeWindow };
    }

    // ---------- the frame loop
    for (const p of panels) p.redraw(); // draw everything once (the screen pill was blank until something redrew it)
    let frames = 0;
    let lastClock = '';
    renderer.setAnimationLoop(() => {
      frames++;
      // Wait a couple of frames for the headset's position, then put things in front of the person.
      if (frames === 3) {
        setDashboard(true);
        if (startGame) openGame(startGame);
      }
      // 1. Let the game draw its next frame, then copy its picture onto the screen.
      if (xr.game) {
        for (const w of [...(window.__wdBigFrames || [])]) {
          try { if (w.closed) throw 0; w.__wdFrame?.(); } catch { window.__wdBigFrames.delete(w); }
        }
        const now = performance.now();
        let looked = false;
        if (!xr.canvas || !xr.canvas.isConnected || now - xr.lastFind > 1000) { xr.canvas = findCanvas(); xr.lastFind = now; looked = true; }
        const c = xr.canvas;
        if (c && c.width && c.height) {
          noPicture = false;
          const a = c.width / c.height;
          if (Math.abs(a - aspect) > 0.01) { aspect = a; layoutScreen(); }
          const w = Math.min(1600, c.width), h = Math.round(w / a);
          if (pic.width !== w || pic.height !== h) { pic.width = w; pic.height = h; screenTex.dispose(); }
          try { pctx.drawImage(c, 0, 0, w, h); screenTex.needsUpdate = true; } catch {}
        } else if (!noPicture && looked) {
          let ready = false;
          try { ready = $('vr-frame').contentDocument?.readyState === 'complete' && $('vr-frame').contentWindow.location.href !== 'about:blank'; } catch {}
          if (ready) {
            noPicture = true;
            drawMessage(`${xr.game.name} isn't drawn on a canvas,\nso it can't go on the big screen.\nExit VR to play it in the normal window.`);
          }
        }
      }
      for (const w of windows) if (w.open && w.docked) followHand(w);
      // 2. Lasers, hover, clicks and buttons.
      const targets = [];
      if (dashGroup.visible) targets.push(dash.mesh, bar.mesh);
      if (kbGroup.visible) targets.push(keyboard.mesh);
      if (rig.visible) { targets.push(screen); if (pill.mesh.visible) targets.push(pill.mesh); }
      for (const w of windows) if (w.open) targets.push(w.content.mesh);
      for (const g of grabs) if (inView(g.bar.mesh)) targets.push(g.bar.mesh);
      const hovers = new Map();
      for (const h of hands) {
        if (!h.source || h.source.targetRayMode === 'gaze') { h.dot.visible = false; h.line.visible = false; continue; }
        h.line.visible = true;
        origin.setFromMatrixPosition(h.c.matrixWorld);
        dir.set(0, 0, -1).transformDirection(h.c.matrixWorld);
        if (h.grab) moveGrab(h);
        ray.set(origin, dir);
        const hit = ray.intersectObjects(targets, false)[0] || null;
        h.hit = hit;
        if (hit) {
          h.dot.visible = true;
          h.dot.position.copy(hit.point);
          h.line.scale.z = hit.distance;
          if (h.drag && hit.object === h.drag.mesh) {
            const [x, y] = hit.object.userData.panel.px(hit.uv);
            if (Math.abs(x - h.drag.x) > 0.5 || Math.abs(y - h.drag.y) > 0.5) {
              h.drag.x = x; h.drag.y = y;
              try { h.drag.win.api.pointer?.('move', x, y, h); } catch (e) { console.error(e); }
            }
          }
          if (hit.object === screen) {
            const last = h.lastUV;
            if (!last || Math.abs(last.x - hit.uv.x) > 0.0008 || Math.abs(last.y - hit.uv.y) > 0.0008) {
              sendPointer('move', h.pressed, hit.uv.x, hit.uv.y);
              h.lastUV = hit.uv.clone();
            }
            h.hoverId = null;
          } else {
            const p = hit.object.userData.panel;
            const b = p?.at(hit.uv);
            if (p && b?.act) {
              hovers.set(p, b.id);
              if (h.hoverId !== b.id) pulse(h, 0.08, 8);
            }
            h.hoverId = b?.id;
          }
        } else {
          h.dot.visible = false;
          h.line.scale.z = 4;
          h.hoverId = null;
        }
        pollGamepad(h);
      }
      for (const p of panels) {
        const id = hovers.get(p) ?? null;
        if (p.hover !== id) { p.hover = id; p.redraw(); }
      }
      // 3. The windows: let them update, and redraw the ones that changed.
      const now = performance.now();
      for (const w of windows) {
        if (!w.open) continue;
        try { w.api.tick?.(now); } catch (e) { console.error(e); }
        if (w.dirty) { w.dirty = false; w.content.redraw(); }
      }
      // 4. The clock on the bar.
      const clock = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      if (clock !== lastClock) { lastClock = clock; bar.redraw(); }
      renderer.render(scene, renderer.xr.getCamera());
    });

    session.addEventListener('end', () => {
      renderer.setAnimationLoop(null);
      for (const w of windows) { try { if (w.open) w.api.close?.(); } catch {} }
      onPic = null;
      document.documentElement.classList.remove('wd-xr-on');
      closeGame();
      window.__wdXR = false;
      xr.session = null;
      setTimeout(() => {
        renderer.dispose();
        for (const d of disposables) { try { d.dispose(); } catch {} }
      }, 0);
    }, { once: true });
  }

  // ---------------------------------------------------------------- buttons on the page

  function addRailButton() {
    if ($('vr-btn')) return;
    const b = document.createElement('button');
    b.className = 'tab vr-rail-btn';
    b.id = 'vr-btn';
    b.type = 'button';
    b.title = 'Open WineDog VR';
    b.innerHTML = ICON + '<span>VR</span>';
    b.addEventListener('click', () => enter());
    const after = document.querySelector('.rail .tab[data-tab="games"]');
    if (after) after.after(b);
    else document.querySelector('.rail .rail-spacer')?.before(b);
  }

  function addPlayerButton() {
    const bar = document.querySelector('#view-player .player-bar');
    if (!bar || $('btn-bigscreen')) return;
    const b = document.createElement('button');
    b.className = 'iconbtn';
    b.id = 'btn-bigscreen';
    b.type = 'button';
    b.title = 'Play on the giant screen in VR';
    b.innerHTML = ICON;
    b.addEventListener('click', () => {
      const g = window.WineDogGames?.current?.();
      if (!g) return;
      // Start VR first (it needs this button press), then close the game in the normal player
      // so it isn't playing twice.
      enter(g);
      location.hash = g.folder ? '#folder/' + enc(g.folder) : '#games';
    });
    $('btn-fav')?.before(b);
  }

  // ---------------------------------------------------------------- start

  window.WDVR = { active: false, launchVRGame, enter };

  detect().then((on) => {
    if (!on) return;
    window.WDVR.active = true;
    document.documentElement.classList.add('wd-vr');
    addHost();
    addRailButton();
    addPlayerButton();
    loadLibs().catch(() => {}); // get the 3D side ready, so pressing VR starts right away
  });
})();
