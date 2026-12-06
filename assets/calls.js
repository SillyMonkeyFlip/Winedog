// Voice and video calls with a friend or a group chat.
//
// The sound and video go straight between the people in the call (WebRTC, peer to peer, up to 8 people).
// The Worker (worker/src/calls.js) only rings people and passes connection details while they connect.
// Every call has an audio and a video lane from the start, so turning the camera or screen sharing
// on and off just swaps what's sent, without reconnecting.
(() => {
  const api = (...a) => window.WDApi(...a);
  const P = () => window.WDPeople;
  const el = (...a) => window.WDPeople.el(...a);
  const token = () => { try { return localStorage.getItem('winedog_token') || ''; } catch { return ''; } };

  const NO_ANSWER_MS = 45_000;
  let call = null;          // the call you're in
  let live = [];            // calls going on in your chats: { id, groupId, withId, video }
  let liveKey = '';
  const rings = new Map();  // call id -> ring box on screen
  let ringTimer = null;
  let ringing = false;
  let iceServers = null;

  // ---------------------------------------------------------------- icons

  const ICON = {
    mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    micOff: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18"/></svg>',
    cam: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5z"/></svg>',
    camOff: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5zM3 3l18 18"/></svg>',
    screen: '<svg viewBox="0 0 24 24"><rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4M9 10.5l3-3 3 3M12 7.5V14"/></svg>',
    min: '<svg viewBox="0 0 24 24"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>',
    max: '<svg viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
    hang: '<svg viewBox="0 0 24 24"><path d="M3 15.5c5-5 13-5 18 0l-2.5 2.5-3.5-1.8v-3a12 12 0 0 0-6 0v3L5.5 18z"/></svg>',
    phone: '<svg viewBox="0 0 24 24"><path d="M5 4h3.5l1.6 4.2-2.1 1.4a11 11 0 0 0 6.4 6.4l1.4-2.1L20 15.5V19a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4z"/></svg>',
  };
  function btn(icon, title, onclick, cls = '') {
    const b = el('button', { type: 'button', class: 'call-btn ' + cls, title, onclick });
    b.innerHTML = ICON[icon];
    b.setAttribute('aria-label', title);
    return b;
  }

  // ---------------------------------------------------------------- sounds (made here, no files)

  let audioCtx = null;
  function tone(freqs, ms = 180, vol = 0.08) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      let t = audioCtx.currentTime;
      for (const f of freqs) {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(vol, t + 0.02);
        g.gain.linearRampToValueAtTime(0, t + ms / 1000);
        o.connect(g).connect(audioCtx.destination);
        o.start(t);
        o.stop(t + ms / 1000 + 0.05);
        t += ms / 1000 + 0.04;
      }
    } catch {}
  }
  const SOUND = {
    ring: () => tone([880, 660, 880, 660], 160, 0.09),
    outgoing: () => tone([440, 440], 380, 0.05),
    join: () => tone([523, 784], 140),
    leave: () => tone([784, 523], 140),
  };

  // ---------------------------------------------------------------- ringing and calls going on

  async function checkRing() {
    if (!token()) return;
    try {
      const r = await api('/api/calls/ring');
      const key = JSON.stringify(r.live);
      live = r.live;
      if (key !== liveKey) { liveKey = key; document.dispatchEvent(new CustomEvent('wd-calls-live')); }
      showRings(r.rings);
    } catch (e) {
      if (e.status === 401) stopRing();
    }
  }

  function startRing() {
    ringing = true;
    clearInterval(ringTimer);
    checkRing();
    let n = 0;
    // Every 4 seconds while the page is in front, every 12 seconds while it's in the background.
    ringTimer = setInterval(() => { n++; if (ringing && (document.visibilityState === 'visible' || n % 3 === 0)) checkRing(); }, 4000);
  }
  function stopRing() {
    ringing = false;
    clearInterval(ringTimer);
    for (const box of rings.values()) box.remove();
    rings.clear();
  }
  document.addEventListener('visibilitychange', () => { if (ringing && document.visibilityState === 'visible') checkRing(); });

  function ringHolder() {
    let h = document.getElementById('call-rings');
    if (!h) { h = el('div', { id: 'call-rings', class: 'call-rings' }); document.body.append(h); }
    return h;
  }

  function showRings(list) {
    const ids = new Set(list.map((r) => r.id));
    for (const [id, box] of rings) if (!ids.has(id) || call?.id === id) { clearInterval(box.sound); box.remove(); rings.delete(id); }
    for (const r of list) {
      if (rings.has(r.id) || call?.id === r.id) continue;
      const target = r.group ? { group: r.group.id, name: r.group.name } : { to: r.from.id, name: r.from.name };
      const kind = r.video ? 'Video call' : 'Voice call';
      const box = el('div', { class: 'call-ring' },
        P().avatar(r.from, 48),
        el('div', { class: 'call-ring-text' },
          el('b', {}, window.WDLook ? window.WDLook.name(r.from, 'call-from') : r.from.name),
          el('span', { class: 'muted', textContent: r.group ? `${kind} in ${r.group.name}` : `${kind}…` })),
        el('div', { class: 'call-ring-btns' },
          btn('hang', 'Decline', () => decline(r.id), 'red'),
          r.video ? btn('phone', 'Answer with sound only', () => answer(r.id, { ...target, video: false }), 'green') : null,
          btn(r.video ? 'cam' : 'phone', r.video ? 'Answer with video' : 'Answer', () => answer(r.id, { ...target, video: r.video }), 'green')));
      box.sound = setInterval(() => { if (!call) SOUND.ring(); }, 2200);
      if (!call) SOUND.ring();
      rings.set(r.id, box);
      ringHolder().append(box);
      try {
        if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
          new Notification(`${r.from.name} is calling`, { body: r.group ? `${kind} in ${r.group.name}` : kind, tag: 'wd-call-' + r.id });
        }
      } catch {}
    }
  }

  function dropRing(id) {
    const box = rings.get(id);
    if (box) { clearInterval(box.sound); box.remove(); rings.delete(id); }
  }

  async function decline(id) {
    dropRing(id);
    try { await api(`/api/calls/${id}/decline`, { method: 'POST' }); } catch {}
  }

  function answer(id, target) {
    dropRing(id);
    join(id, target);
  }

  function liveFor(t) {
    return live.find((c) => (t.group ? c.groupId === t.group : !c.groupId && c.withId === t.to)) || null;
  }

  // ---------------------------------------------------------------- starting and joining

  async function start(target) {
    if (call) { P().toast("You're already in a call. Hang up first."); showCall(); return; }
    try {
      const r = await api('/api/calls', { method: 'POST', body: JSON.stringify({ to: target.to, group: target.group, video: !!target.video }) });
      await join(r.id, { ...target, outgoing: !r.joined });
      checkRing();
    } catch (e) { P().toast(e.message); }
  }

  async function getMedia(video) {
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    const cam = { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' };
    if (!navigator.mediaDevices?.getUserMedia) return new MediaStream();
    try { return await navigator.mediaDevices.getUserMedia({ audio, video: video ? cam : false }); } catch {}
    if (video) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio });
        P().toast("Couldn't use your camera, so you joined with sound only.");
        return s;
      } catch {}
    }
    P().toast("Couldn't use your microphone. Others won't hear you. Check the site's permissions.");
    return new MediaStream();
  }

  async function join(id, target) {
    if (call) {
      if (call.id === id) { showCall(); return; }
      hangup();
    }
    if (!window.RTCPeerConnection) { P().toast("This browser can't make calls."); return; }
    call = {
      id, target, peers: new Map(), me: null, ws: null, local: null, videoTrack: null, screenTrack: null,
      mic: true, cam: false, screen: false, startedAt: Date.now(), connectedAt: 0, ended: false, ui: null,
    };
    const c = call;
    buildUi(c);
    try {
      if (!iceServers) iceServers = (await api('/api/calls/ice')).iceServers;
    } catch { iceServers = [{ urls: 'stun:stun.cloudflare.com:3478' }]; }
    c.local = await getMedia(!!target.video);
    if (c.ended) { c.local.getTracks().forEach((t) => t.stop()); return; }
    c.videoTrack = c.local.getVideoTracks()[0] || null;
    c.cam = !!c.videoTrack;
    c.mic = !!c.local.getAudioTracks()[0];
    renderSelf(c);
    renderControls(c);

    const url = window.WINEDOG_API.replace(/^http/, 'ws') + `/api/calls/ws?id=${id}&t=${encodeURIComponent(token())}`;
    const ws = new WebSocket(url);
    c.ws = ws;
    ws.addEventListener('message', (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } onMessage(c, m); });
    ws.addEventListener('close', () => {
      if (c.ended) return;
      P().toast(c.peers.size ? 'The call was cut off.' : c.replaced ? 'You joined this call somewhere else.' : 'The call has ended.');
      hangup(c, true);
    });
    c.ping = setInterval(() => sendWs(c, { t: 'ping' }), 25000);
    c.tick = setInterval(() => tickCall(c), 1000);
    if (target.outgoing) { SOUND.outgoing(); c.outTone = setInterval(() => { if (!c.peers.size) SOUND.outgoing(); }, 3000); }
  }

  function sendWs(c, msg) {
    if (c.ws?.readyState === 1) c.ws.send(JSON.stringify(msg));
  }
  function sendState(c) { sendWs(c, { t: 'state', mic: c.mic, cam: c.cam || c.screen, screen: c.screen }); }

  function onMessage(c, m) {
    if (c !== call) return;
    if (m.t === 'welcome') {
      c.me = m.you;
      sendState(c);
      for (const u of m.peers) addPeer(c, u, true);
      layout(c);
    } else if (m.t === 'join') {
      addPeer(c, m.user, false);
      SOUND.join();
      layout(c);
    } else if (m.t === 'signal') {
      onSignal(c, m.from, m.data).catch((e) => console.warn('call signal', e));
    } else if (m.t === 'state') {
      const p = c.peers.get(m.from);
      if (p) { p.state = { mic: m.mic, cam: m.cam, screen: m.screen }; renderTile(c, p); }
    } else if (m.t === 'leave') {
      removePeer(c, m.from ?? m.id);
      SOUND.leave();
      if (!c.peers.size && !c.target.group && c.connectedAt) { P().toast('The call has ended.'); hangup(c); }
    } else if (m.t === 'declined') {
      if (!c.target.group && !c.peers.size) { P().toast(`${c.target.name || 'They'} declined the call.`); hangup(c); }
    } else if (m.t === 'replaced') {
      c.replaced = true;
    } else if (m.t === 'error') {
      P().toast(m.msg);
    }
  }

  // ---------------------------------------------------------------- peer connections

  function addPeer(c, user, initiator) {
    if (c.peers.has(user.id)) removePeer(c, user.id);
    const pc = new RTCPeerConnection({ iceServers });
    const p = { user, pc, stream: new MediaStream(), queue: [], state: { mic: user.mic !== false, cam: !!user.cam, screen: !!user.screen }, tile: null };
    c.peers.set(user.id, p);
    if (!c.connectedAt) c.connectedAt = Date.now();
    clearInterval(c.outTone);
    pc.ontrack = (e) => {
      if (!p.stream.getTracks().includes(e.track)) p.stream.addTrack(e.track);
      const v = p.tile?.querySelector('video');
      if (v && v.srcObject !== p.stream) v.srcObject = p.stream;
      v?.play().catch(() => {});
    };
    pc.onicecandidate = (e) => { if (e.candidate) sendWs(c, { t: 'signal', to: user.id, data: { candidate: e.candidate } }); };
    pc.onconnectionstatechange = () => {
      renderTile(c, p);
      if (pc.connectionState === 'failed' && initiator) offer(c, p, true);
    };
    if (initiator) {
      pc.addTransceiver('audio', { direction: 'sendrecv' });
      pc.addTransceiver('video', { direction: 'sendrecv' });
      attachLocal(c, p);
      offer(c, p, false);
    }
    renderTile(c, p);
    return p;
  }

  async function offer(c, p, restart) {
    try {
      const o = await p.pc.createOffer(restart ? { iceRestart: true } : undefined);
      await p.pc.setLocalDescription(o);
      sendWs(c, { t: 'signal', to: p.user.id, data: { description: p.pc.localDescription } });
    } catch (e) { console.warn('call offer', e); }
  }

  async function onSignal(c, from, data) {
    let p = c.peers.get(from) || addPeer(c, { id: from, name: 'Someone' }, false);
    const pc = p.pc;
    if (data.description) {
      await pc.setRemoteDescription(data.description);
      if (data.description.type === 'offer') {
        for (const t of pc.getTransceivers()) t.direction = 'sendrecv';
        attachLocal(c, p);
        await pc.setLocalDescription(await pc.createAnswer());
        sendWs(c, { t: 'signal', to: from, data: { description: pc.localDescription } });
      }
      for (const cand of p.queue.splice(0)) await pc.addIceCandidate(cand).catch(() => {});
    } else if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else p.queue.push(data.candidate);
    }
  }

  function sender(p, kind) {
    return p.pc.getTransceivers().find((t) => t.receiver.track?.kind === kind)?.sender;
  }
  function outVideo(c) { return c.screen ? c.screenTrack : c.cam ? c.videoTrack : null; }
  function attachLocal(c, p) {
    const a = sender(p, 'audio');
    const v = sender(p, 'video');
    a?.replaceTrack(c.local?.getAudioTracks()[0] || null).catch(() => {});
    v?.replaceTrack(outVideo(c)).catch(() => {});
  }
  function pushVideo(c) {
    for (const p of c.peers.values()) sender(p, 'video')?.replaceTrack(outVideo(c)).catch(() => {});
    renderSelf(c);
    sendState(c);
  }

  function removePeer(c, id) {
    const p = c.peers.get(id);
    if (!p) return;
    try { p.pc.close(); } catch {}
    p.tile?.remove();
    c.peers.delete(id);
    layout(c);
  }

  // ---------------------------------------------------------------- buttons

  function toggleMic(c) {
    const t = c.local?.getAudioTracks()[0];
    if (!t) { P().toast("No microphone. Check the site's permissions and join again."); return; }
    c.mic = !c.mic;
    t.enabled = c.mic;
    sendState(c);
    renderControls(c);
    renderSelf(c);
  }

  async function toggleCam(c) {
    if (c.cam) {
      c.cam = false;
      c.videoTrack?.stop();
      if (c.videoTrack) c.local.removeTrack(c.videoTrack);
      c.videoTrack = null;
    } else {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } });
        if (c !== call) { s.getTracks().forEach((t) => t.stop()); return; }
        c.videoTrack = s.getVideoTracks()[0];
        c.local.addTrack(c.videoTrack);
        c.cam = true;
      } catch { P().toast("Couldn't use your camera. Check the site's permissions."); return; }
    }
    pushVideo(c);
    renderControls(c);
  }

  async function toggleScreen(c) {
    if (c.screen) { stopScreen(c); return; }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
      if (c !== call) { s.getTracks().forEach((t) => t.stop()); return; }
      c.screenTrack = s.getVideoTracks()[0];
      c.screen = true;
      c.screenTrack.addEventListener('ended', () => { if (c.screen) stopScreen(c); });
      pushVideo(c);
      renderControls(c);
    } catch {}
  }
  function stopScreen(c) {
    c.screen = false;
    c.screenTrack?.stop();
    c.screenTrack = null;
    pushVideo(c);
    renderControls(c);
  }

  function hangup(c = call, fromClose = false) {
    if (!c || c.ended) return;
    c.ended = true;
    clearInterval(c.ping);
    clearInterval(c.tick);
    clearInterval(c.outTone);
    if (!fromClose) try { c.ws?.close(1000, 'bye'); } catch {}
    for (const p of c.peers.values()) try { p.pc.close(); } catch {}
    c.local?.getTracks().forEach((t) => t.stop());
    c.screenTrack?.stop();
    c.ui?.remove();
    if (call === c) call = null;
    setTimeout(checkRing, 800);
    document.dispatchEvent(new CustomEvent('wd-calls-live'));
  }
  window.addEventListener('pagehide', () => hangup());

  function tickCall(c) {
    const t = c.ui?.querySelector('.call-time');
    if (t) {
      if (!c.peers.size && !c.connectedAt) t.textContent = c.target.group ? 'Waiting for people to join…' : 'Calling…';
      else if (!c.peers.size) t.textContent = 'Waiting for others…';
      else {
        const s = Math.floor((Date.now() - c.connectedAt) / 1000);
        t.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      }
    }
    // Friend calls nobody picks up stop by themselves.
    if (!c.target.group && !c.peers.size && !c.connectedAt && Date.now() - c.startedAt > NO_ANSWER_MS) {
      P().toast('No answer.');
      hangup(c);
    }
  }

  // ---------------------------------------------------------------- the call window

  function buildUi(c) {
    const ui = el('div', { class: 'call-ui', role: 'dialog', 'aria-label': 'Call' });
    const head = el('div', { class: 'call-head' },
      el('div', { class: 'call-title' }, el('b', { textContent: c.target.name || 'Call' }), el('span', { class: 'call-time muted', textContent: 'Connecting…' })),
      btn('min', 'Make small', (e) => { e.stopPropagation(); toggleSmall(c); }, 'call-small-btn'));
    const grid = el('div', { class: 'call-grid' });
    const bar = el('div', { class: 'call-bar' });
    ui.append(head, grid, bar);
    ui.addEventListener('click', (e) => { if (ui.classList.contains('small') && e.target.isConnected && !e.target.closest('.call-bar')) toggleSmall(c); });
    document.body.append(ui);
    c.ui = ui;
    renderControls(c);
  }

  function showCall() { if (call?.ui?.classList.contains('small')) toggleSmall(call); }

  function toggleSmall(c) {
    const small = c.ui.classList.toggle('small');
    const b = c.ui.querySelector('.call-small-btn');
    b.innerHTML = small ? ICON.max : ICON.min;
    b.title = small ? 'Make big' : 'Make small';
  }

  function renderControls(c) {
    const bar = c.ui?.querySelector('.call-bar');
    if (!bar) return;
    bar.replaceChildren(
      btn(c.mic ? 'mic' : 'micOff', c.mic ? 'Mute' : 'Unmute', () => toggleMic(c), c.mic ? '' : 'off'),
      btn(c.cam ? 'cam' : 'camOff', c.cam ? 'Turn camera off' : 'Turn camera on', () => toggleCam(c), c.cam ? '' : 'off'),
      navigator.mediaDevices?.getDisplayMedia ? btn('screen', c.screen ? 'Stop sharing your screen' : 'Share your screen', () => toggleScreen(c), c.screen ? 'on' : '') : null,
      btn('hang', 'Hang up', () => hangup(c), 'red'),
    );
  }

  function tileFor(c, id, user) {
    let t = c.ui.querySelector(`.call-tile[data-id="${id}"]`);
    if (!t) {
      const v = el('video', { autoplay: true, playsInline: true });
      v.setAttribute('playsinline', '');
      t = el('div', { class: 'call-tile' }, v, el('div', { class: 'call-face' }, P().avatar({ ...user, role: '' }, 84)),
        el('div', { class: 'call-name' }, el('span', { class: 'call-mute', hidden: true, innerHTML: ICON.micOff }), window.WDLook ? window.WDLook.name(user) : el('span', { class: 'nm', textContent: user.name })));
      t.dataset.id = id;
      if (id === 'me') c.ui.querySelector('.call-grid').append(t);
      else c.ui.querySelector('.call-grid').insertBefore(t, c.ui.querySelector('.call-tile[data-id="me"]'));
    }
    return t;
  }

  function renderSelf(c) {
    if (!c.ui) return;
    const t = tileFor(c, 'me', { name: 'You', avatar: '', id: 0 });
    t.classList.add('me');
    const v = t.querySelector('video');
    v.muted = true;
    const track = outVideo(c);
    const show = !!track;
    if (show) {
      const s = new MediaStream([track]);
      if (v.srcObject?.getVideoTracks()[0] !== track) v.srcObject = s;
      v.play().catch(() => {});
    } else v.srcObject = null;
    t.classList.toggle('mirror', show && !c.screen);
    t.classList.toggle('cam-on', show);
    t.querySelector('.call-mute').hidden = c.mic;
    layout(c);
  }

  function renderTile(c, p) {
    if (!c.ui) return;
    const t = tileFor(c, p.user.id, p.user);
    p.tile = t;
    const v = t.querySelector('video');
    if (v.srcObject !== p.stream) { v.srcObject = p.stream; v.play().catch(() => {}); }
    t.classList.toggle('cam-on', !!(p.state.cam || p.state.screen));
    t.querySelector('.call-mute').hidden = p.state.mic !== false;
    const st = p.pc.connectionState;
    t.classList.toggle('connecting', st === 'new' || st === 'connecting');
    t.classList.toggle('bad', st === 'failed' || st === 'disconnected');
    t.title = st === 'failed' ? 'Could not connect to this person. Their network may block calls.' : '';
  }

  function layout(c) {
    const g = c.ui?.querySelector('.call-grid');
    if (!g) return;
    const n = g.children.length;
    g.dataset.n = String(Math.min(n, 9));
  }

  // ---------------------------------------------------------------- public

  window.WDCalls = {
    start, join, liveFor,
    inCall: (id) => !!call && call.id === id,
    startRing, stopRing,
  };
})();
