// Watch parties (Videos tab, Party pane): everyone in the party sees the same video at the same
// moment, with chat and emoji reactions. The server side is worker/src/watch.js.
//
// How it stays in sync: the party has one playback state { v, playing, pos, at, rate }, where `pos`
// is the video time at server time `at`. Each person works out where the video should be from that
// and nudges their own player when it drifts more than a second or so. When someone plays, pauses,
// seeks, changes speed or puts on a video, they send it and everyone follows.
(() => {
  const V = window.WDVideos?.party;
  if (!V) return;
  const $ = (id) => document.getElementById(id);
  const SAVE = 'wd_watch_party';

  let ws = null;
  let code = '';
  let you = 0;
  let host = 0;
  let hostOnly = false;
  let people = [];
  let queue = [];
  let reactions = [];
  let s = null;              // party playback state
  let skew = 0;              // server clock - our clock (ms)
  let tries = 0;
  let closed = true;
  let retry = 0;
  let pinger = 0;
  let loadedAt = 0;          // when we last loaded a video for the party
  let lastT = null;          // for spotting seeks: video time and wall time at the last tick
  let lastWall = 0;
  let offSince = 0;          // when our player stopped matching a playing party
  let unread = false;

  const token = () => localStorage.getItem('winedog_token') || '';
  const serverNow = () => Date.now() + skew;
  const inParty = () => !closed && !!code;
  const canControl = () => !hostOnly || you === host;
  const fmt = (t) => {
    t = Math.max(0, Math.floor(t));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  };
  const nameOf = (id) => people.find((p) => p.id === id)?.name || 'Someone';

  function expected() {
    if (!s) return 0;
    return s.playing ? s.pos + ((serverNow() - s.at) / 1000) * s.rate : s.pos;
  }

  // ---------------------------------------------------------------- connection

  async function start() {
    $('wp-error').textContent = '';
    $('wp-start').disabled = true;
    try {
      const { code: c } = await window.WDApi('/api/watch', { method: 'POST', body: JSON.stringify({ media: 'video' }) });
      connect(c);
      // Bring along what's already playing here.
      const cur = V.current();
      if (cur?.id) {
        const t = V.time();
        const playing = V.state() === 1;
        V.titleFor(cur).then((title) => {
          sendWhenOpen({ t: 'load', v: { id: cur.id, title } }, () => {
            if (t > 2) send({ t: 'seek', pos: t });
            if (!playing) send({ t: 'pause', pos: t });
          });
        });
      }
    } catch (e) {
      $('wp-error').textContent = e.message || "Couldn't start a party.";
    } finally {
      $('wp-start').disabled = false;
    }
  }

  function connect(c) {
    leave(true);
    code = String(c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
    if (code.length !== 5) { $('wp-error').textContent = 'Party codes are 5 letters.'; code = ''; return; }
    closed = false;
    tries = 0;
    sessionStorage.setItem(SAVE, code);
    open();
    render();
  }

  function open() {
    const base = String(window.WINEDOG_API || '').replace(/^http/, 'ws');
    const sock = (ws = new WebSocket(`${base}/api/watch/ws?code=${code}&t=${encodeURIComponent(token())}`));
    sock.onmessage = (ev) => {
      if (sock !== ws) return;
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      onMessage(m);
    };
    sock.onopen = () => {
      clearInterval(pinger);
      pinger = setInterval(() => send({ t: 'ping', c: Date.now() }), 20000);
      send({ t: 'ping', c: Date.now() });
      const q = sendWhenOpen.q.splice(0);
      for (const fn of q) fn();
    };
    sock.onclose = () => {
      if (sock !== ws) return;
      clearInterval(pinger);
      if (closed) return;
      if (++tries > 6) { fail('Lost the connection to the party.'); return; }
      $('wp-error').textContent = 'Reconnecting…';
      retry = setTimeout(open, Math.min(8000, 600 * 2 ** tries));
    };
  }

  function sendWhenOpen(obj, after) {
    const go = () => { send(obj); after?.(); };
    if (ws?.readyState === 1) go(); else sendWhenOpen.q.push(go);
  }
  sendWhenOpen.q = [];

  function send(obj) {
    if (ws?.readyState === 1) { ws.send(JSON.stringify(obj)); return true; }
    return false;
  }

  function fail(msg) {
    leave(true);
    $('wp-error').textContent = msg;
    V.showPane('party');
  }

  function leave(quiet) {
    closed = true;
    clearTimeout(retry);
    clearInterval(pinger);
    if (ws) { const w = ws; ws = null; try { w.close(1000); } catch {} }
    sendWhenOpen.q = [];
    code = ''; you = 0; host = 0; people = []; queue = []; s = null; hostOnly = false;
    sessionStorage.removeItem(SAVE);
    $('vid-sync').hidden = true;
    if (!quiet) V.toast('You left the watch party');
    render();
  }

  // ---------------------------------------------------------------- messages from the party

  function onMessage(m) {
    switch (m.t) {
      case 'hello':
        tries = 0;
        you = m.you;
        reactions = m.reactions || [];
        if (m.now) skew = m.now - Date.now();
        $('wp-error').textContent = '';
        renderChat(m.chat || []);
        renderReacts();
        render();
        return;
      case 'pong':
        // Half the round trip is roughly how old the server's clock reading is.
        if (m.c && m.now) skew = m.now + (Date.now() - m.c) / 2 - Date.now();
        return;
      case 'error':
        if (m.fatal) fail(m.msg);
        else V.toast(m.msg);
        return;
      case 'people':
        people = m.people || [];
        host = m.host;
        hostOnly = !!m.hostOnly;
        render();
        return;
      case 'queue':
        queue = m.queue || [];
        renderQueue();
        return;
      case 'chat':
        addChat(m.m);
        if (m.m.kind === 'msg' && m.m.by !== you && !paneOpen()) { unread = true; render(); }
        return;
      case 'react':
        floatReaction(m.e, m.name);
        return;
      case 'state': {
        if (m.denied) V.toast('Only the host can control the video in this party');
        const was = s;
        s = m.s;
        if (m.by && m.by !== you && m.what && was?.v) {
          const who = nameOf(m.by);
          if (m.what === 'play') V.toast(`${who} pressed play`);
          else if (m.what === 'pause') V.toast(`${who} paused at ${fmt(s.pos)}`);
          else if (m.what === 'seek') V.toast(`${who} skipped to ${fmt(s.pos)}`);
          else if (m.what === 'rate') V.toast(`${who} set the speed to ${s.rate}×`);
        }
        apply();
        return;
      }
    }
  }

  // ---------------------------------------------------------------- keeping the player in step

  function apply() {
    if (!s?.v) return;
    if (s.playing) V.showOnSite();
    const cur = V.current();
    if (!cur || cur.id !== s.v.id || cur.list) {
      loadedAt = Date.now();
      lastT = null;
      V.load(s.v, expected(), s.playing);
      return;
    }
    V.rate(s.rate);
    const st = V.state();
    if (s.playing && st !== 1 && st !== 3) V.play();
    if (!s.playing && (st === 1 || st === 3)) V.pause();
    if (Math.abs(V.time() - expected()) > 1) V.seek(expected());
    lastT = null;
  }

  // Something the viewer did on their own player.
  function control(t, pos) {
    if (!canControl()) {
      V.toast('Only the host can control the video in this party');
      apply();
      return;
    }
    send({ t, pos });
    // Act on it straight away instead of waiting for the server to answer.
    if (s) s = { ...s, pos, at: serverNow(), playing: t === 'play' ? true : t === 'pause' ? false : s.playing };
  }

  const settling = () => Date.now() - loadedAt < 3500;

  function onState(st, quiet) {
    if (!inParty() || !s?.v || quiet || settling()) return;
    if (V.current()?.id !== s.v.id) return;
    const t = V.time();
    if (st === 1 && !s.playing) control('play', t);
    else if (st === 2 && s.playing) control('pause', t);
    else if (st === 1 && Math.abs(t - expected()) > 2) control('seek', t);
  }

  function onTick(t, quiet) {
    if (!inParty() || !s?.v) return;
    const wall = Date.now();
    const st = V.state();
    const mine = V.current()?.id === s.v.id;

    // A jump in the video time that playing doesn't explain is a seek.
    if (mine && lastT != null && !quiet && !settling()) {
      const ran = st === 1 ? ((wall - lastWall) / 1000) * V.getRate() : 0;
      if (Math.abs(t - (lastT + ran)) > 2.5) control('seek', t);
      const r = V.getRate();
      if (r !== s.rate && canControl()) { send({ t: 'rate', rate: r }); s = { ...s, pos: expected(), at: serverNow(), rate: r }; }
    }
    lastT = t;
    lastWall = wall;

    // The party is playing but we aren't (the browser blocked autoplay, or something else paused us).
    const off = mine && s.playing && st !== 1 && st !== 3;
    if (off && !offSince) offSince = wall;
    if (!off) offSince = 0;
    $('vid-sync').hidden = !(off && wall - offSince > 2500);

    // Gentle drift correction every couple of seconds.
    if (mine && !quiet && !settling() && st === 1 && s.playing && wall - (onTick.fixed || 0) > 2000) {
      onTick.fixed = wall;
      if (Math.abs(t - expected()) > 1.5) V.seek(expected());
    }
  }

  V.setHooks({
    active: inParty,
    state: onState,
    tick: onTick,
    ended() {
      if (!inParty() || !s?.v) return false;
      send({ t: 'next', from: s.v.id });
      return true;
    },
    next(auto) {
      if (!inParty()) return false;
      if (!auto) {
        if (!canControl()) V.toast('Only the host can skip in this party');
        else if (!queue.length) V.toast('Nothing queued in the party');
        else send({ t: 'next' });
      }
      return true;
    },
    play(v) {
      if (!inParty()) return false;
      if (!v.id) { V.toast('Watch parties play single videos, not whole playlists'); return true; }
      if (!canControl()) { V.toast('Only the host can change the video in this party'); return true; }
      V.titleFor(v).then((title) => send({ t: 'load', v: { id: v.id, title } }));
      return true;
    },
    queue(v) {
      if (!inParty()) return false;
      if (!v.id) { V.toast('Watch parties play single videos, not whole playlists'); return true; }
      if (!canControl()) { V.toast('Only the host can add videos in this party'); return true; }
      V.titleFor(v).then((title) => { send({ t: 'queue', v: { id: v.id, title } }); V.toast('Added to the party queue'); });
      return true;
    },
  });

  $('vid-sync').addEventListener('click', () => {
    $('vid-sync').hidden = true;
    offSince = 0;
    V.seek(expected());
    V.play();
  });

  // ---------------------------------------------------------------- the Party pane

  function paneOpen() {
    const pane = document.querySelector('.vid-pane[data-pane="party"]');
    return pane && !pane.hidden && !$('view-videos').hidden;
  }

  function avatar(p) {
    const a = document.createElement('span');
    a.className = 'wp-av';
    a.style.setProperty('--c', p.color);
    a.title = p.name + (p.id === host ? ' (host)' : '');
    if (p.avatar) { const img = document.createElement('img'); img.src = p.avatar; img.alt = ''; a.append(img); }
    else a.textContent = (p.name || '?').trim().charAt(0).toUpperCase();
    return a;
  }

  function render() {
    const on = inParty();
    $('wp-out').hidden = on;
    $('wp-in').hidden = !on;
    $('vid-party-dot').hidden = !on;
    $('vid-party-dot').classList.toggle('unread', on && unread);
    if (!on) return;
    $('wp-code-show').textContent = code;
    $('wp-people').replaceChildren(...people.map((p) => {
      const row = document.createElement('div');
      row.className = 'wp-person';
      const nm = document.createElement('span');
      nm.textContent = p.name + (p.id === you ? ' (you)' : '');
      row.append(avatar(p), nm);
      if (p.id === host) {
        const b = document.createElement('span');
        b.className = 'wp-host';
        b.textContent = 'Host';
        row.append(b);
      } else if (you === host) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'linkbtn wp-make-host';
        b.textContent = 'Make host';
        b.addEventListener('click', () => send({ t: 'host', id: p.id }));
        row.append(b);
      }
      return row;
    }));
    $('wp-lock-row').hidden = you !== host;
    $('wp-lock').checked = hostOnly;
    $('wp-locked-note').hidden = !(hostOnly && you !== host);
    renderQueue();
  }

  function renderReacts() {
    $('wp-reacts').replaceChildren(...reactions.map((e) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = e;
      b.title = 'React';
      b.addEventListener('click', () => send({ t: 'react', e }));
      return b;
    }));
  }

  function renderQueue() {
    $('wp-queue-count').textContent = queue.length ? `(${queue.length})` : '';
    $('wp-queue-empty').hidden = queue.length > 0;
    $('wp-queue').replaceChildren(...queue.map((v, i) => {
      const row = document.createElement('div');
      row.className = 'vid-item';
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.src = `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`;
      const name = document.createElement('div');
      name.className = 'vid-item-title';
      name.textContent = v.title || 'YouTube video';
      const by = document.createElement('div');
      by.className = 'muted small';
      by.textContent = 'Added by ' + v.by;
      name.append(by);
      const acts = document.createElement('div');
      acts.className = 'vid-item-actions';
      if (canControl()) {
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'linkbtn';
        x.textContent = '✕';
        x.title = 'Remove';
        x.addEventListener('click', () => send({ t: 'unqueue', i }));
        acts.append(x);
      }
      row.append(img, name, acts);
      return row;
    }));
  }

  function chatLine(m) {
    const row = document.createElement('div');
    row.className = 'wp-line' + (m.kind === 'sys' ? ' sys' : '');
    if (m.kind === 'msg') {
      const n = document.createElement('b');
      n.style.color = m.color;
      n.textContent = m.name + ' ';
      row.append(n);
    }
    row.append(m.text);
    return row;
  }

  function renderChat(list) {
    $('wp-chat').replaceChildren(...list.map(chatLine));
    $('wp-chat').scrollTop = $('wp-chat').scrollHeight;
  }

  function addChat(m) {
    const box = $('wp-chat');
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.append(chatLine(m));
    while (box.children.length > 120) box.firstChild.remove();
    if (atEnd) box.scrollTop = box.scrollHeight;
  }

  function floatReaction(e, name) {
    const layer = $('vid-reacts');
    const el = document.createElement('span');
    el.className = 'vid-react';
    el.textContent = e;
    el.title = name || '';
    el.style.left = 8 + Math.random() * 80 + '%';
    el.style.setProperty('--drift', (Math.random() * 60 - 30).toFixed(0) + 'px');
    layer.append(el);
    setTimeout(() => el.remove(), 2600);
    while (layer.children.length > 30) layer.firstChild.remove();
  }

  $('wp-start').addEventListener('click', start);
  $('wp-join').addEventListener('submit', (e) => {
    e.preventDefault();
    $('wp-error').textContent = '';
    connect($('wp-code').value);
    $('wp-code').value = '';
  });
  $('wp-leave').addEventListener('click', () => leave(false));
  $('wp-lock').addEventListener('change', (e) => send({ t: 'lock', on: e.target.checked }));
  $('wp-copy').addEventListener('click', async () => {
    const link = `${location.origin}/1#videos/party/${code}`;
    try {
      await navigator.clipboard.writeText(link);
      V.toast(`Invite link copied. The code is ${code}`);
    } catch { V.toast('Party code: ' + code); }
  });
  $('wp-say').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('wp-text').value.trim();
    if (!text) return;
    if (send({ t: 'chat', text })) $('wp-text').value = '';
  });
  $('vid-side-tabs').addEventListener('click', () => setTimeout(() => {
    if (paneOpen() && unread) { unread = false; render(); }
  }));

  // Invite links: /1#videos/party/ABCDE joins that party.
  function fromHash() {
    const m = decodeURIComponent(location.hash).match(/^#videos\/party\/([A-Za-z]{5})$/);
    if (!m || !token()) return;
    history.replaceState(null, '', '#videos');
    if (code !== m[1].toUpperCase()) connect(m[1]);
    V.showPane('party');
  }
  window.addEventListener('hashchange', fromHash);
  setTimeout(() => {
    fromHash();
    // Still in a party from before a reload: rejoin it.
    const saved = sessionStorage.getItem(SAVE);
    if (saved && !inParty() && token()) connect(saved);
  }, 1200);

  window.WDWatchParty = { leave: () => leave(true), code: () => code };
})();
