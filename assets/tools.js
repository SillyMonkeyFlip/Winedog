// Tools tab: network speed test, website screenshots and a screen recorder.
// Adds its own menu tab and page, so 1/index.html only needs the <script> tag.
// The Worker side is worker/src/tools.js.
(() => {
  const API = window.WINEDOG_API;
  const $ = (id) => document.getElementById(id);

  function h(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k in e && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  function toast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function token() {
    try { return localStorage.getItem('winedog_token') || ''; } catch { return ''; }
  }

  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  function seg(opts, value, onpick) {
    const box = h('div', { class: 'seg' });
    for (const [v, label] of opts) {
      const b = h('button', { type: 'button', class: String(v) === String(value) ? 'on' : '', text: label });
      b.addEventListener('click', () => {
        box.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        onpick(v);
      });
      box.append(b);
    }
    return box;
  }

  function download(blob, name) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
  }

  function sizeText(b) {
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(0) + ' KB';
    if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
    return (b / 1073741824).toFixed(2) + ' GB';
  }

  // ---------------------------------------------------------------- styles

  const CSS = `
  .wdt-wrap { max-width: 760px; }
  .wdt-tabs { margin: 14px 0 22px; }
  .wdt-gauges { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }
  .wdt-gauge { background: var(--bg); border: 1px solid var(--line); border-radius: 12px; padding: 14px 14px 12px; min-width: 0; }
  .wdt-gauge.big { grid-column: span 2; }
  .wdt-gauge .k { font-size: 11.5px; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
  .wdt-gauge .v { font-size: 30px; font-weight: 650; margin-top: 4px; font-variant-numeric: tabular-nums; line-height: 1.1; }
  .wdt-gauge.big .v { font-size: 44px; }
  .wdt-gauge .u { font-size: 13px; color: var(--muted); font-weight: 500; margin-left: 4px; }
  .wdt-gauge.live { border-color: var(--focus); }
  .wdt-graph { width: 100%; height: 90px; display: block; background: var(--bg); border: 1px solid var(--line); border-radius: 12px; margin-bottom: 14px; }
  .wdt-status { font-size: 13px; color: var(--muted); min-height: 18px; margin: 10px 0 0; }
  .wdt-bar { height: 4px; background: var(--line); border-radius: 4px; overflow: hidden; margin-top: 12px; }
  .wdt-bar i { display: block; height: 100%; width: 0; background: var(--accent); transition: width .2s linear; }
  .wdt-hist { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
  .wdt-hist td, .wdt-hist th { text-align: left; padding: 7px 6px; border-bottom: 1px solid var(--line); }
  .wdt-hist th { color: var(--muted); font-weight: 500; font-size: 12px; }
  .wdt-opts { display: flex; flex-wrap: wrap; gap: 10px 18px; align-items: center; margin: 12px 0 4px; }
  .wdt-opts .check { margin: 0; }
  .wdt-shot { margin-top: 16px; }
  .wdt-shot img, .wdt-shot video { display: block; max-width: 100%; max-height: 70vh; margin: 0 auto; border: 1px solid var(--line); border-radius: 10px; background: #000; }
  .wdt-shot .row { margin-top: 10px; flex-wrap: wrap; }
  .wdt-shot .muted { font-size: 12.5px; }
  .wdt-gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; margin-top: 14px; }
  .wdt-gallery button { padding: 0; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--bg); aspect-ratio: 16 / 10; }
  .wdt-gallery img, .wdt-gallery video { width: 100%; height: 100%; object-fit: cover; object-position: top; display: block; }
  .wdt-rec-live { display: flex; align-items: center; gap: 10px; font-variant-numeric: tabular-nums; font-size: 22px; font-weight: 600; }
  .wdt-dot { width: 12px; height: 12px; border-radius: 50%; background: var(--danger); animation: wdt-blink 1s steps(2) infinite; }
  .wdt-dot.paused { animation: none; background: var(--muted); }
  @keyframes wdt-blink { 50% { opacity: .2; } }
  .wdt-spin { display: inline-block; width: 14px; height: 14px; border: 2px solid var(--line); border-top-color: var(--text); border-radius: 50%; animation: wdt-rot .8s linear infinite; vertical-align: -2px; margin-right: 6px; }
  @keyframes wdt-rot { to { transform: rotate(360deg); } }
  @media (max-width: 640px) {
    .wdt-gauges { grid-template-columns: 1fr 1fr; }
    .wdt-gauge.big .v { font-size: 34px; }
  }`;
  document.head.append(h('style', { id: 'wdt-style', text: CSS }));

  // ---------------------------------------------------------------- page

  const view = h('main', { class: 'view', id: 'view-tools', 'data-extra': '', 'data-tab': 'tools', hidden: true });
  const wrap = h('div', { class: 'settings-wrap wdt-wrap' });
  view.append(wrap);
  (document.querySelector('#home.app') || document.body).append(view);

  const panes = {};
  let pane = store.get('wd_tools_pane', 'speed');
  wrap.append(
    h('h1', { text: 'Tools' }),
    h('p', { class: 'muted settings-note', text: 'Test your internet speed, take screenshots of websites, and record your screen.' }),
    h('div', { class: 'wdt-tabs' }, seg([['speed', 'Speed test'], ['shot', 'Screenshot'], ['rec', 'Screen recorder']], pane, (v) => { pane = v; store.set('wd_tools_pane', v); showPane(); })),
  );
  function showPane() {
    for (const [k, el] of Object.entries(panes)) el.hidden = k !== pane;
  }

  // ================================================================ speed test

  const speed = (() => {
    const root = h('div');
    const g = (label, unit, big) => {
      const v = h('span', { text: '–' });
      const box = h('div', { class: 'wdt-gauge' + (big ? ' big' : '') }, h('div', { class: 'k', text: label }), h('div', { class: 'v' }, v, h('span', { class: 'u', text: unit })));
      return { box, v };
    };
    const dl = g('Download', 'Mbps', true);
    const ul = g('Upload', 'Mbps', true);
    const pg = g('Ping', 'ms');
    const jt = g('Jitter', 'ms');
    const srv = g('Server', '');
    srv.box.classList.add('big');
    srv.v.style.fontSize = '17px';
    const graph = h('canvas', { class: 'wdt-graph' });
    const status = h('p', { class: 'wdt-status', text: 'Tests against Cloudflare, the same network WineDog runs on.' });
    const bar = h('i');
    const startBtn = h('button', { type: 'button', class: 'primary', text: 'Start test' });
    const histBox = h('div');

    root.append(
      h('section', { class: 'panel' },
        h('div', { class: 'wdt-gauges' }, dl.box, ul.box, pg.box, jt.box, srv.box),
        graph,
        h('div', { class: 'row wrap-row' }, startBtn),
        h('div', { class: 'wdt-bar' }, bar),
        status,
      ),
      h('section', { class: 'panel' }, h('h2', { text: 'Past tests on this device' }), histBox),
    );

    let running = false;
    let points = [];
    const fmt = (n) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2));

    function draw(color) {
      const dpr = window.devicePixelRatio || 1;
      const w = graph.clientWidth, hh = graph.clientHeight;
      if (!w) return;
      graph.width = w * dpr; graph.height = hh * dpr;
      const c = graph.getContext('2d');
      c.scale(dpr, dpr);
      c.clearRect(0, 0, w, hh);
      if (points.length < 2) return;
      const max = Math.max(1, ...points.map((p) => p.v)) * 1.15;
      const t0 = points[0].t, t1 = Math.max(points[points.length - 1].t, t0 + 1);
      c.beginPath();
      points.forEach((p, i) => {
        const x = ((p.t - t0) / (t1 - t0)) * (w - 8) + 4;
        const y = hh - 6 - (p.v / max) * (hh - 14);
        i ? c.lineTo(x, y) : c.moveTo(x, y);
      });
      c.strokeStyle = color || getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#e8e8ec';
      c.lineWidth = 2;
      c.lineJoin = 'round';
      c.stroke();
      c.lineTo(w - 4, hh); c.lineTo(4, hh); c.closePath();
      c.globalAlpha = 0.08; c.fillStyle = c.strokeStyle; c.fill();
    }

    function renderHistory() {
      const list = store.get('wd_speed_history', []);
      histBox.replaceChildren();
      if (!list.length) { histBox.append(h('p', { class: 'muted small', text: 'No tests yet.' })); return; }
      const tb = h('tbody');
      for (const r of list) {
        tb.append(h('tr', {},
          h('td', { text: new Date(r.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }),
          h('td', { text: fmt(r.down) + ' Mbps' }),
          h('td', { text: fmt(r.up) + ' Mbps' }),
          h('td', { text: Math.round(r.ping) + ' ms' }),
          h('td', { class: 'muted', text: r.server || '' }),
        ));
      }
      histBox.append(
        h('div', { style: 'overflow-x:auto' }, h('table', { class: 'wdt-hist' }, h('thead', {}, h('tr', {}, ...['When', 'Download', 'Upload', 'Ping', 'Server'].map((t) => h('th', { text: t })))), tb)),
        h('p', {}, h('button', { type: 'button', class: 'small', text: 'Clear history', onclick: () => { store.set('wd_speed_history', []); renderHistory(); } })),
      );
    }

    const rand = () => Math.random().toString(36).slice(2);

    async function measurePing() {
      const times = [];
      let info = null;
      for (let i = 0; i < 12 && running; i++) {
        const t = performance.now();
        const r = await fetch(`${API}/api/tools/ping?r=${rand()}`, { cache: 'no-store' });
        const d = await r.json();
        const dt = performance.now() - t;
        if (i === 0) { info = d; continue; } // first one also opens the connection, so it doesn't count
        times.push(dt);
        const sorted = [...times].sort((a, b) => a - b);
        pg.v.textContent = Math.round(sorted[Math.floor(sorted.length / 2)]);
      }
      const sorted = [...times].sort((a, b) => a - b);
      const ping = sorted[Math.floor(sorted.length / 2)] || 0;
      let jit = 0;
      for (let i = 1; i < times.length; i++) jit += Math.abs(times[i] - times[i - 1]);
      jit = times.length > 1 ? jit / (times.length - 1) : 0;
      return { ping, jitter: jit, info };
    }

    // Runs `streams` loops in parallel for `secs` seconds and reports live speed. The first second is a
    // warm-up and doesn't count toward the final number (connections start slow).
    function timed(secs, streams, loop, gauge, phaseStart, phaseLen) {
      return new Promise((resolve) => {
        const ctl = new AbortController();
        let bytes = 0;
        const start = performance.now();
        const warm = 1000;
        let warmBytes = null;
        const samples = [];
        const add = (n) => { bytes += n; };
        for (let i = 0; i < streams; i++) loop(add, ctl.signal).catch(() => {});
        gauge.box.classList.add('live');
        const tick = setInterval(() => {
          const now = performance.now();
          const el = now - start;
          if (warmBytes === null && el >= warm) warmBytes = bytes;
          samples.push({ t: now, b: bytes });
          while (samples.length > 2 && now - samples[0].t > 1500) samples.shift();
          const s0 = samples[0];
          const live = now > s0.t ? ((bytes - s0.b) * 8) / ((now - s0.t) / 1000) / 1e6 : 0;
          gauge.v.textContent = fmt(live);
          points.push({ t: now, v: live });
          draw();
          bar.style.width = Math.min(100, ((phaseStart + Math.min(1, el / (secs * 1000)) * phaseLen) * 100)) + '%';
          if (el >= secs * 1000 || !running) {
            clearInterval(tick);
            ctl.abort();
            gauge.box.classList.remove('live');
            const counted = bytes - (warmBytes ?? 0);
            const time = (el - (warmBytes === null ? 0 : warm)) / 1000;
            const mbps = time > 0 ? (counted * 8) / time / 1e6 : 0;
            gauge.v.textContent = fmt(mbps);
            resolve(mbps);
          }
        }, 200);
      });
    }

    async function downLoop(add, signal) {
      let size = 1 << 20;
      while (!signal.aborted) {
        const t = performance.now();
        const r = await fetch(`${API}/api/tools/down?bytes=${size}&r=${rand()}`, { cache: 'no-store', signal });
        const reader = r.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          add(value.byteLength);
        }
        // Grow the request size on fast connections so time isn't wasted starting requests.
        if (performance.now() - t < 1500 && size < 50 << 20) size *= 2;
      }
    }

    const upChunk = (() => {
      let buf = null;
      return (size) => {
        if (!buf || buf.byteLength < size) {
          buf = new Uint8Array(size);
          for (let i = 0; i < size; i += 65536) crypto.getRandomValues(buf.subarray(i, Math.min(size, i + 65536)));
        }
        return buf.subarray(0, size);
      };
    })();

    async function upLoop(add, signal) {
      let size = 256 << 10;
      while (!signal.aborted) {
        const body = upChunk(size);
        const t = performance.now();
        await new Promise((resolve, reject) => {
          const x = new XMLHttpRequest();
          let last = 0;
          x.open('POST', `${API}/api/tools/up?r=${rand()}`);
          x.setRequestHeader('Content-Type', 'application/octet-stream');
          x.upload.onprogress = (e) => { add(e.loaded - last); last = e.loaded; };
          x.onload = () => { add(body.byteLength - last); resolve(); };
          x.onerror = x.onabort = () => reject(new Error('upload'));
          signal.addEventListener('abort', () => x.abort(), { once: true });
          x.send(body);
        });
        if (performance.now() - t < 1500 && size < 16 << 20) size *= 2;
      }
    }

    async function run() {
      if (running) { running = false; return; }
      running = true;
      startBtn.textContent = 'Stop';
      for (const x of [dl, ul, pg, jt, srv]) x.v.textContent = '–';
      points = [];
      draw();
      bar.style.width = '0%';
      try {
        status.textContent = 'Measuring ping…';
        const p = await measurePing();
        pg.v.textContent = Math.round(p.ping);
        jt.v.textContent = Math.round(p.jitter);
        const server = p.info ? [p.info.colo && 'Cloudflare ' + p.info.colo, p.info.city].filter(Boolean).join(', ') : '';
        srv.v.textContent = server || '–';
        bar.style.width = '8%';
        if (!running) throw new Error('stopped');
        status.textContent = 'Testing download speed…' + (server ? ` (server: ${server})` : '');
        points = [];
        const down = await timed(10, 4, downLoop, dl, 0.08, 0.46);
        if (!running) throw new Error('stopped');
        status.textContent = 'Testing upload speed…' + (server ? ` (server: ${server})` : '');
        points = [];
        const up = await timed(10, 3, upLoop, ul, 0.54, 0.46);
        if (!running) throw new Error('stopped');
        bar.style.width = '100%';
        status.textContent = `Done. ${p.info?.asOrg ? 'Network: ' + p.info.asOrg + '. ' : ''}${server ? 'Server: ' + server + '.' : ''}`;
        const list = store.get('wd_speed_history', []);
        list.unshift({ at: Date.now(), down, up, ping: p.ping, jitter: p.jitter, server });
        store.set('wd_speed_history', list.slice(0, 15));
        renderHistory();
      } catch (e) {
        status.textContent = e.message === 'stopped' ? 'Stopped.' : 'The test could not reach the server. Check your connection and try again.';
      } finally {
        running = false;
        startBtn.textContent = 'Start again';
      }
    }

    startBtn.addEventListener('click', run);
    renderHistory();
    return { root, show: () => draw() };
  })();

  // ================================================================ screenshots

  const SIZES = {
    desktop: { label: 'Desktop', w: 1280, h: 800, scale: 1 },
    wide: { label: 'Big screen', w: 1920, h: 1080, scale: 1 },
    tablet: { label: 'Tablet', w: 820, h: 1180, scale: 1 },
    phone: { label: 'Phone', w: 390, h: 844, scale: 2 },
  };

  const gallery = []; // { url, blob, name, kind: 'image' | 'video', label }

  const shots = (() => {
    const root = h('div');
    const opts = store.get('wd_shot_opts', { size: 'desktop', full: false, type: 'png' });
    const url = h('input', { type: 'url', placeholder: 'example.com', autocomplete: 'off', spellcheck: false, inputmode: 'url' });
    const take = h('button', { type: 'submit', class: 'primary small', text: 'Take screenshot' });
    const full = h('input', { type: 'checkbox' });
    full.checked = !!opts.full;
    full.addEventListener('change', () => { opts.full = full.checked; store.set('wd_shot_opts', opts); });
    const status = h('p', { class: 'wdt-status' });
    const result = h('div', { class: 'wdt-shot' });
    const galleryBox = h('div', { class: 'wdt-gallery' });
    const screenBtn = h('button', { type: 'button', class: 'small', text: 'Screenshot my screen' });

    const form = h('form', { autocomplete: 'off' },
      h('div', { class: 'row' }, url, take),
      h('div', { class: 'wdt-opts' },
        seg(Object.entries(SIZES).map(([k, v]) => [k, v.label]), opts.size, (v) => { opts.size = v; store.set('wd_shot_opts', opts); }),
        h('label', { class: 'check' }, full, ' Whole page'),
        seg([['png', 'PNG'], ['jpeg', 'JPG']], opts.type, (v) => { opts.type = v; store.set('wd_shot_opts', opts); }),
      ),
    );

    root.append(
      h('section', { class: 'panel' },
        h('h2', { text: 'Screenshot a website' }),
        h('p', { class: 'muted small', text: 'Type an address and a browser on Cloudflare opens it and takes the picture. Sites that need a sign-in show their sign-in page. It can take 10 to 30 seconds.' }),
        form, status, result,
      ),
      h('section', { class: 'panel' },
        h('h2', { text: 'Screenshot your own screen' }),
        h('p', { class: 'muted small', text: 'Pick a window, browser tab or your whole screen, and WineDog saves a picture of it. Works on computers and Chromebooks.' }),
        screenBtn,
      ),
      h('section', { class: 'panel', id: 'wdt-gallery-panel', hidden: true },
        h('h2', { text: 'This visit' }),
        h('p', { class: 'muted small', text: 'Screenshots and recordings from this visit. They go away when you close WineDog, so download the ones you want.' }),
        galleryBox,
      ),
    );

    function showResult(item) {
      result.replaceChildren();
      const media = item.kind === 'video'
        ? h('video', { src: item.url, controls: true, playsInline: true })
        : h('img', { src: item.url, alt: item.label });
      const actions = h('div', { class: 'row' },
        h('button', { type: 'button', class: 'primary small', text: 'Download', onclick: () => download(item.blob, item.name) }),
      );
      if (item.kind === 'image' && navigator.clipboard && window.ClipboardItem) {
        actions.append(h('button', { type: 'button', class: 'small', text: 'Copy', onclick: copy }));
      }
      actions.append(h('button', { type: 'button', class: 'small', text: 'Open in new tab', onclick: () => window.open(item.url, '_blank') }));
      actions.append(h('span', { class: 'muted', text: `${item.label} · ${sizeText(item.blob.size)}` }));
      result.append(media, actions);

      async function copy() {
        try {
          let blob = item.blob;
          if (blob.type !== 'image/png') blob = await toPng(item.url);
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          toast('Copied to the clipboard.');
        } catch {
          toast('Copying is blocked here. Use Download instead.');
        }
      }
    }

    function toPng(src) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const c = h('canvas');
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          c.getContext('2d').drawImage(img, 0, 0);
          c.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png');
        };
        img.onerror = reject;
        img.src = src;
      });
    }

    function addToGallery(item) {
      gallery.unshift(item);
      if (gallery.length > 24) URL.revokeObjectURL(gallery.pop().url);
      renderGallery();
    }

    function renderGallery() {
      $('wdt-gallery-panel').hidden = !gallery.length;
      galleryBox.replaceChildren(...gallery.map((it) => h('button', { type: 'button', title: it.label, onclick: () => { pane = it.kind === 'video' ? 'rec' : 'shot'; showPane(); (it.kind === 'video' ? recorder.showResult : showResult)(it); } },
        it.kind === 'video' ? h('video', { src: it.url, muted: true, preload: 'metadata' }) : h('img', { src: it.url, alt: '', loading: 'lazy' }))));
    }

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const target = url.value.trim();
      if (!target) { url.focus(); return; }
      const sz = SIZES[opts.size] || SIZES.desktop;
      take.disabled = true;
      status.replaceChildren(h('span', { class: 'wdt-spin' }), 'Opening the site and taking the picture…');
      const q = new URLSearchParams({ url: target, w: sz.w, h: sz.h, scale: sz.scale, full: opts.full ? '1' : '0', type: opts.type });
      try {
        const r = await fetch(`${API}/api/tools/shot?${q}`, { headers: { Authorization: 'Bearer ' + token() }, cache: 'no-store' });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          throw new Error(d.error || 'Something went wrong.');
        }
        const blob = await r.blob();
        const shownUrl = r.headers.get('X-Shot-Url') || target;
        let host = shownUrl;
        try { host = new URL(shownUrl).hostname.replace(/^www\./, ''); } catch {}
        const ext = blob.type.includes('jpeg') ? 'jpg' : blob.type.split('/')[1] || 'png';
        const item = { url: URL.createObjectURL(blob), blob, kind: 'image', name: `${host} ${stamp()}.${ext}`, label: `${host} (${sz.label}${opts.full ? ', whole page' : ''})` };
        addToGallery(item);
        showResult(item);
        status.textContent = r.headers.get('X-Shot-Via') === 'mshots' ? 'The main screenshot browser was busy, so this one came from a backup service and may be a little older or smaller.' : '';
      } catch (e) {
        status.textContent = e.message;
      } finally {
        take.disabled = false;
      }
    });

    screenBtn.addEventListener('click', async () => {
      if (!navigator.mediaDevices?.getDisplayMedia) { toast('This browser can’t share its screen. Try Chrome or Edge on a computer.'); return; }
      let stream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false, preferCurrentTab: false, selfBrowserSurface: 'exclude' });
      } catch { return; }
      try {
        const v = h('video', { muted: true, playsInline: true });
        v.srcObject = stream;
        await v.play();
        await new Promise((r) => setTimeout(r, 350)); // let the first real frame arrive
        const c = h('canvas');
        c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext('2d').drawImage(v, 0, 0);
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        const label = stream.getVideoTracks()[0]?.label || 'Screen';
        const item = { url: URL.createObjectURL(blob), blob, kind: 'image', name: `Screenshot ${stamp()}.png`, label: `${label.slice(0, 40)} (${c.width}×${c.height})` };
        addToGallery(item);
        showResult(item);
        status.textContent = '';
      } finally {
        stream.getTracks().forEach((t) => t.stop());
      }
    });

    return { root, addToGallery, showResult };
  })();

  // ================================================================ screen recorder

  const recorder = (() => {
    const root = h('div');
    const supported = !!(navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder);
    const opts = store.get('wd_rec_opts', { quality: '1080', sysAudio: true, mic: false, countdown: true });
    const save = () => store.set('wd_rec_opts', opts);
    const check = (key, label) => {
      const i = h('input', { type: 'checkbox' });
      i.checked = !!opts[key];
      i.addEventListener('change', () => { opts[key] = i.checked; save(); });
      return h('label', { class: 'check' }, i, ' ' + label);
    };

    const startBtn = h('button', { type: 'button', class: 'primary', text: 'Start recording' });
    const pauseBtn = h('button', { type: 'button', class: 'small', text: 'Pause' });
    const snapBtn = h('button', { type: 'button', class: 'small', text: 'Take a picture' });
    const stopBtn = h('button', { type: 'button', class: 'small danger', text: 'Stop' });
    const dot = h('span', { class: 'wdt-dot' });
    const clock = h('span', { text: '0:00' });
    const sizeEl = h('span', { class: 'muted small', style: 'font-size:13px;font-weight:400' });
    const preview = h('video', { muted: true, playsInline: true, autoplay: true });
    const live = h('div', { hidden: true },
      h('div', { class: 'wdt-rec-live' }, dot, clock, sizeEl),
      h('div', { class: 'wdt-shot' }, preview),
      h('div', { class: 'row wrap-row', style: 'margin-top:10px' }, pauseBtn, snapBtn, stopBtn),
    );
    const setup = h('div', {},
      h('div', { class: 'wdt-opts' },
        seg([['720', '720p'], ['1080', '1080p'], ['1440', '1440p']], opts.quality, (v) => { opts.quality = v; save(); }),
        check('sysAudio', 'Tab / computer sound'),
        check('mic', 'Microphone'),
        check('countdown', '3 second countdown'),
      ),
      h('div', { class: 'row', style: 'margin-top:14px' }, startBtn),
    );
    const status = h('p', { class: 'wdt-status' });
    const result = h('div', { class: 'wdt-shot' });

    root.append(h('section', { class: 'panel' },
      h('h2', { text: 'Record your screen' }),
      h('p', { class: 'muted small', text: supported
        ? 'Record a browser tab, a window or your whole screen. The video stays on this device until you download it. To get sound from a tab, pick a Chrome tab and leave "Share tab audio" on.'
        : 'This browser can’t record the screen. Use Chrome, Edge or Firefox on a computer or Chromebook. (Phones and iPads don’t allow it in a browser.)' }),
      supported ? setup : null, live, status, result,
    ));

    let rec = null, stream = null, extra = [], chunks = [], bytes = 0, startedAt = 0, pausedMs = 0, pauseAt = 0, timer = null, audioCtx = null;

    function pickType() {
      const types = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      return types.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
    }

    function fmtTime(ms) {
      const s = Math.floor(ms / 1000);
      const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
      return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
    }

    function elapsed() {
      return (rec?.state === 'paused' ? pauseAt : performance.now()) - startedAt - pausedMs;
    }

    async function start() {
      status.textContent = '';
      const height = Number(opts.quality) || 1080;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { height: { ideal: height }, frameRate: { ideal: 30 } },
          audio: opts.sysAudio ? { suppressLocalAudioPlayback: false } : false,
          selfBrowserSurface: 'include',
          systemAudio: 'include',
        });
      } catch {
        return; // they pressed Cancel
      }
      extra = [];
      let tracks = [...stream.getVideoTracks()];
      const sources = [];
      if (stream.getAudioTracks().length) sources.push(new MediaStream(stream.getAudioTracks()));
      if (opts.mic) {
        try {
          const m = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
          extra.push(m);
          sources.push(m);
        } catch {
          toast('The microphone was blocked, so it won’t be recorded.');
        }
      }
      if (sources.length === 1) tracks.push(...sources[0].getAudioTracks());
      else if (sources.length > 1) {
        // Mix tab sound and microphone into one track.
        audioCtx = new AudioContext();
        const dest = audioCtx.createMediaStreamDestination();
        for (const s of sources) audioCtx.createMediaStreamSource(s).connect(dest);
        tracks.push(...dest.stream.getAudioTracks());
      }
      const mixed = new MediaStream(tracks);

      preview.srcObject = stream;
      setup.hidden = true;
      live.hidden = false;
      result.replaceChildren();

      if (opts.countdown) {
        for (let i = 3; i > 0; i--) {
          clock.textContent = 'Starting in ' + i;
          await new Promise((r) => setTimeout(r, 1000));
          if (!stream.active) { cleanup(); return; }
        }
      }

      const type = pickType();
      chunks = []; bytes = 0; pausedMs = 0;
      const bps = { 720: 4e6, 1080: 8e6, 1440: 14e6 }[opts.quality] || 8e6;
      try {
        rec = new MediaRecorder(mixed, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: bps, audioBitsPerSecond: 160000 });
      } catch {
        rec = new MediaRecorder(mixed);
      }
      rec.ondataavailable = (e) => { if (e.data.size) { chunks.push(e.data); bytes += e.data.size; } };
      rec.onstop = finish;
      rec.start(1000);
      startedAt = performance.now();
      stream.getVideoTracks()[0].addEventListener('ended', stop); // "Stop sharing" in the browser bar
      tick();
      timer = setInterval(tick, 500);
    }

    function tick() {
      clock.textContent = fmtTime(elapsed());
      sizeEl.textContent = sizeText(bytes);
      dot.classList.toggle('paused', rec?.state === 'paused');
    }

    function stop() {
      if (rec && rec.state !== 'inactive') rec.stop();
      else cleanup();
    }

    function cleanup() {
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      extra.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      audioCtx?.close().catch(() => {});
      audioCtx = null;
      preview.srcObject = null;
      live.hidden = true;
      setup.hidden = false;
      pauseBtn.textContent = 'Pause';
    }

    function finish() {
      const dur = elapsed();
      cleanup();
      const type = (rec.mimeType || 'video/webm').split(';')[0];
      const blob = new Blob(chunks, { type });
      chunks = [];
      rec = null;
      if (!blob.size) { status.textContent = 'Nothing was recorded.'; return; }
      const ext = type.includes('mp4') ? 'mp4' : 'webm';
      const item = { url: URL.createObjectURL(blob), blob, kind: 'video', name: `Recording ${stamp()}.${ext}`, label: `Recording, ${fmtTime(dur)} (${ext.toUpperCase()})` };
      shots.addToGallery(item);
      showResult(item);
    }

    function showResult(item) {
      result.replaceChildren(
        h('video', { src: item.url, controls: true, playsInline: true }),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'primary small', text: 'Download', onclick: () => download(item.blob, item.name) }),
          h('span', { class: 'muted', text: `${item.label} · ${sizeText(item.blob.size)}` }),
        ),
      );
    }

    startBtn.addEventListener('click', start);
    stopBtn.addEventListener('click', stop);
    pauseBtn.addEventListener('click', () => {
      if (!rec) return;
      if (rec.state === 'recording') { rec.pause(); pauseAt = performance.now(); pauseBtn.textContent = 'Resume'; }
      else if (rec.state === 'paused') { pausedMs += performance.now() - pauseAt; rec.resume(); pauseBtn.textContent = 'Pause'; }
      tick();
    });
    snapBtn.addEventListener('click', async () => {
      if (!preview.videoWidth) return;
      const c = h('canvas');
      c.width = preview.videoWidth; c.height = preview.videoHeight;
      c.getContext('2d').drawImage(preview, 0, 0);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      shots.addToGallery({ url: URL.createObjectURL(blob), blob, kind: 'image', name: `Screenshot ${stamp()}.png`, label: `Picture from recording (${c.width}×${c.height})` });
      toast('Picture saved below the Screenshot tab, under “This visit”.');
    });
    // Leaving mid-recording would lose it.
    window.addEventListener('beforeunload', (e) => { if (rec) { e.preventDefault(); e.returnValue = ''; } });

    return { root, showResult };
  })();

  panes.speed = speed.root;
  panes.shot = shots.root;
  panes.rec = recorder.root;
  wrap.append(speed.root, shots.root, recorder.root);
  showPane();

  // ---------------------------------------------------------------- menu tab and routing

  const railTab = h('a', { class: 'tab', href: '#tools', 'data-tab': 'tools', id: 'wdt-rail-tab',
    html: '<svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0 5 5L21 12.6a6 6 0 0 1-7.9 1.9l-6.6 6.6a2 2 0 0 1-2.8-2.8l6.6-6.6A6 6 0 0 1 12.2 3.8l1.3 1.3a4 4 0 0 0 1.2 1.2z"/></svg><span>Tools</span>' });
  const before = document.querySelector('.rail .tab[data-tab="requests"]') || document.querySelector('.rail .tab[data-tab="settings"]');
  if (before) before.before(railTab);
  else document.querySelector('.rail')?.append(railTab);
  if (location.hash === '#tools') railTab.classList.add('active');

  window.WDExtraViews = Object.assign(window.WDExtraViews || {}, {
    tools: { id: 'view-tools', show() { showPane(); if (pane === 'speed') speed.show(); } },
  });
})();
