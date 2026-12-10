// Ask WineDog: a chat bot that is the WineDog buddy, a little pixel dachshund.
// It lives in a round button in the bottom-right corner of the signed-in site; tap it to open the chat.
// The button and chat hide while a game or Draw is open. 1/index.html only needs the <script> tag.
// The Worker side is worker/src/dog.js (Cloudflare Workers AI, free allowance only). The dog picture is
// the WineDog buddy sheet, sent by the Worker to signed-in people (GET /api/dog?sprite=1) and kept in
// localStorage so it isn't fetched every time.
//
// The dog has four moods:
//   sleep  can't chat right now (no access, or out of messages for today): lying down, Zzz
//   idle   waiting for you: sits, blinks, and now and then sips its glass of "wine" (grape juice!)
//   think  waiting for the answer: thought bubble and a little head bob
//   talk   while the answer is typed out: tongue out, panting happily
(() => {
  const $ = (id) => document.getElementById(id);
  const HISTORY_KEY = 'wd_dog_chat';
  const SPRITE_KEY = 'wd_dog_sprite';
  const OPEN_KEY = 'wd_dog_open';
  const MAX_SAVED = 60;

  function h(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  // ---------------------------------------------------------------- styles
  // --wdc-b is how far the round button sits from the bottom; the chat opens just above it.

  const CSS = `
  .wdc { --wdc-b: 18px; --wdc-r: 18px; }
  .wdc[hidden], .wdc [hidden] { display: none !important; }
  .wdc-btn { position: fixed; right: var(--wdc-r); bottom: var(--wdc-b); z-index: 45; width: 60px; height: 60px; padding: 0; border-radius: 50%;
    background: radial-gradient(circle at 50% 38%, #fff4e2 0%, #f3dcbc 70%, #e8c99f 100%); border: 3px solid #8a4b25;
    box-shadow: 0 6px 18px rgba(0,0,0,.38), 0 0 0 3px rgba(255,244,226,.18); cursor: pointer; overflow: hidden;
    display: grid; place-items: center; transition: transform .15s ease, bottom .25s ease; -webkit-tap-highlight-color: transparent; }
  .wdc-btn:hover { transform: translateY(-2px) scale(1.05); }
  .wdc-btn:active { transform: scale(.95); }
  .wdc-btn:focus-visible { outline: 3px solid var(--accent, #f0b46c); outline-offset: 3px; }
  .wdc-btn canvas { width: 64px; height: 64px; image-rendering: pixelated; image-rendering: crisp-edges; transform: translate(-3px, -5px); pointer-events: none; }
  .wdc-btn.open { border-color: #c47a3e; }
  .wdc-btn.zz canvas { transform: translate(-2px, -13px); }
  .wdc-fallback { font-size: 30px; line-height: 1; pointer-events: none; }
  .wdc-z { position: fixed; right: calc(var(--wdc-r) - 2px); bottom: calc(var(--wdc-b) + 46px); z-index: 46; pointer-events: none;
    font: 700 15px/1 'Comic Sans MS', 'Chalkboard SE', system-ui, sans-serif; color: #cfc4ff; text-shadow: 0 1px 2px rgba(0,0,0,.6);
    animation: wdcZBtn 2.4s ease-in-out infinite; transition: bottom .25s ease; }
  @keyframes wdcZBtn { 0%, 100% { transform: translate(0, 0); opacity: .55; } 50% { transform: translate(3px, -5px); opacity: 1; } }

  .wdc-panel { position: fixed; right: var(--wdc-r); bottom: calc(var(--wdc-b) + 72px); z-index: 45;
    width: min(360px, calc(100vw - 24px)); height: min(540px, calc(100vh - var(--wdc-b) - 100px));
    display: flex; flex-direction: column; background: var(--panel); border: 1px solid var(--line); border-radius: 18px; overflow: hidden;
    box-shadow: 0 18px 50px rgba(0,0,0,.5); transform-origin: calc(100% - 30px) calc(100% + 40px); animation: wdcPop .18s ease-out;
    transition: bottom .25s ease; }
  @keyframes wdcPop { from { transform: scale(.85); opacity: 0; } to { transform: scale(1); opacity: 1; } }

  .wdc-stage { position: relative; display: flex; align-items: center; gap: 10px; padding: 10px 12px 8px 6px; flex: none;
    background: linear-gradient(180deg, #2a1830 0%, #1d1520 70%, #2a1b17 100%); border-bottom: 1px solid var(--line); color: #fbeee2; }
  .wdc-stage::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 34px; background: linear-gradient(180deg, transparent, rgba(150, 80, 45, .22)); pointer-events: none; }
  .wdc-pup { position: relative; width: 128px; height: 128px; flex: none; cursor: pointer; z-index: 1; -webkit-tap-highlight-color: transparent; }
  .wdc-dog { width: 128px; height: 128px; image-rendering: pixelated; image-rendering: crisp-edges; display: block; transform-origin: 50% 90%; }
  .wdc-pup .wdc-fallback { position: absolute; inset: 0; display: grid; place-items: center; font-size: 64px; }
  .wdc-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; z-index: 1; }
  .wdc-info b { font-size: 17px; padding-right: 30px; }
  .wdc-mood { font-size: 12.5px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); border-radius: 12px; padding: 5px 10px; min-height: 16px; line-height: 1.35; }
  .wdc-left { font-size: 11.5px; color: #cdb8a6; min-height: 14px; }
  .wdc-new { align-self: flex-start; }
  .wdc-close { position: absolute; top: 8px; right: 8px; z-index: 2; width: 30px; height: 30px; padding: 0; border-radius: 50%; display: grid; place-items: center;
    background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.14); color: #fbeee2; cursor: pointer; font-size: 16px; line-height: 1; }
  .wdc-close:hover { background: rgba(255,255,255,.18); }

  /* thought bubble (think), Z's (sleep), hearts (tap) */
  .wdc-think { position: absolute; left: 68px; top: -4px; width: 52px; height: 30px; pointer-events: none; display: none; }
  .wdc-think i { position: absolute; background: #fff; border-radius: 50%; }
  .wdc-think .b1 { width: 6px; height: 6px; left: 2px; top: 30px; } .wdc-think .b2 { width: 9px; height: 9px; left: 8px; top: 20px; }
  .wdc-think .cloud { position: absolute; left: 14px; top: 0; width: 46px; height: 22px; border-radius: 12px; background: #fff; display: flex; align-items: center; justify-content: center; gap: 4px; }
  .wdc-think .cloud span { width: 6px; height: 6px; border-radius: 50%; background: #7a4a2a; animation: wdcDot 1.1s infinite ease-in-out; }
  .wdc-think .cloud span:nth-child(2) { animation-delay: .18s; } .wdc-think .cloud span:nth-child(3) { animation-delay: .36s; }
  @keyframes wdcDot { 0%, 60%, 100% { transform: translateY(0); opacity: .45; } 30% { transform: translateY(-3px); opacity: 1; } }
  .wdc-zzz { position: absolute; left: 88px; top: 46px; pointer-events: none; display: none; font: 700 16px/1 'Comic Sans MS', 'Chalkboard SE', system-ui, sans-serif; color: #cfc4ff; }
  .wdc-zzz span { position: absolute; left: 0; top: 0; opacity: 0; animation: wdcZ 3s linear infinite; }
  .wdc-zzz span:nth-child(2) { animation-delay: 1s; font-size: 19px; } .wdc-zzz span:nth-child(3) { animation-delay: 2s; font-size: 23px; }
  @keyframes wdcZ { 0% { transform: translate(0, 0) scale(.6); opacity: 0; } 15% { opacity: 1; } 100% { transform: translate(20px, -46px) scale(1.2); opacity: 0; } }
  .wdc-hearts { position: absolute; inset: 0; pointer-events: none; z-index: 3; overflow: hidden; }
  .wdc-heart { position: absolute; font-size: 18px; animation: wdcHeart 1.4s ease-out forwards; }
  @keyframes wdcHeart { from { transform: translate(-50%, 0) scale(.6); opacity: 1; } to { transform: translate(-50%, -80px) scale(1.2); opacity: 0; } }

  .wdc-stage.think .wdc-think { display: block; }
  .wdc-stage.think .wdc-dog { animation: wdcBob 1s ease-in-out infinite; }
  .wdc-stage.talk .wdc-dog { animation: wdcTalk .3s ease-in-out infinite alternate; }
  .wdc-stage.sleep .wdc-zzz { display: block; }
  .wdc-stage.sleep .wdc-dog { animation: wdcBreathe 3.6s ease-in-out infinite; }
  .wdc-stage.pet .wdc-dog { animation: wdcHop .4s ease-out 2; }
  @keyframes wdcBob { 0%, 100% { transform: rotate(0) translateY(0); } 50% { transform: rotate(-3deg) translateY(-2px); } }
  @keyframes wdcTalk { from { transform: translateY(0); } to { transform: translateY(-2px); } }
  @keyframes wdcBreathe { 0%, 100% { transform: scale(1, 1); } 50% { transform: scale(1.02, .98); } }
  @keyframes wdcHop { 0%, 100% { transform: translateY(0); } 40% { transform: translateY(-8px); } }

  /* chat */
  .wdc-log { flex: 1; min-height: 0; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  .wdc-msg { max-width: 85%; padding: 8px 12px; border-radius: 14px; line-height: 1.42; font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .wdc-msg.user { align-self: flex-end; background: #7a2a48; color: #fff; border-bottom-right-radius: 4px; }
  .wdc-msg.dog { align-self: flex-start; background: #3a2a22; color: #fbeee2; border-bottom-left-radius: 4px; }
  .wdc-msg.dog::before { content: '🐶 '; }
  .wdc-msg.note { align-self: center; background: none; color: var(--muted); font-size: 12px; text-align: center; }
  .wdc-msg.typing span { display: inline-block; width: 7px; height: 7px; margin: 0 2px; border-radius: 50%; background: #e7c9a8; animation: wdcDot 1s infinite ease-in-out; }
  .wdc-msg.typing span:nth-child(2) { animation-delay: .15s; } .wdc-msg.typing span:nth-child(3) { animation-delay: .3s; }
  .wdc-msg.typing::before { content: ''; }
  .wdc-ideas { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 8px; flex: none; }
  .wdc-ideas button { font-size: 12px; padding: 5px 10px; border-radius: 999px; }
  .wdc-form { display: flex; gap: 8px; padding: 10px; border-top: 1px solid var(--line); flex: none; }
  .wdc-form textarea { flex: 1; resize: none; min-height: 40px; max-height: 110px; background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 12px; padding: 9px 11px; font: inherit; font-size: 14px; box-sizing: border-box; }
  .wdc-form button { align-self: flex-end; height: 40px; }
  .wdc-safe { font-size: 10.5px; color: var(--muted); padding: 0 12px 8px; line-height: 1.35; flex: none; }

  /* keep out of the way of other things at the bottom of the screen */
  body:has(.call-ui.small) .wdc { --wdc-b: 272px; }
  body:has(#view-chat:not([hidden])) .wdc { --wdc-b: 84px; }
  body:has(#view-radio.has-now:not([hidden])) .wdc { --wdc-b: 104px; }
  .toast { z-index: 60; }

  /* small screens: the menu rail is along the bottom, so sit above it */
  @media (max-width: 640px) {
    .wdc { --wdc-b: 80px; --wdc-r: 12px; }
    body:has(#view-chat:not([hidden])) .wdc { --wdc-b: 146px; }
    body:has(#view-radio.has-now:not([hidden])) .wdc { --wdc-b: 160px; }
    body:has(.call-ui.small) .wdc { --wdc-b: 272px; }
    .wdc-btn { width: 54px; height: 54px; }
    .wdc-z { bottom: calc(var(--wdc-b) + 40px); }
    .wdc-panel { left: 8px; right: 8px; width: auto; bottom: calc(var(--wdc-b) + 64px); height: min(540px, calc(100vh - var(--wdc-b) - 84px)); height: min(540px, calc(100dvh - var(--wdc-b) - 84px)); }
    .wdc-pup, .wdc-dog { width: 96px; height: 96px; }
    .wdc-think { left: 58px; top: -6px; }
    .wdc-zzz { left: 64px; top: 30px; }
  }
  @media (max-height: 520px) {
    .wdc-pup, .wdc-dog { width: 64px; height: 64px; }
    .wdc-think { left: 38px; top: -8px; transform: scale(.8); }
    .wdc-zzz { left: 40px; top: 10px; }
  }

  @media (prefers-reduced-motion: reduce) {
    .wdc *, .wdc-z { animation-duration: 0s !important; animation-iteration-count: 1 !important; }
  }`;
  document.head.append(h('style', { id: 'dog-style', text: CSS }));

  // ---------------------------------------------------------------- the dog picture (buddy sprite)

  let sprite = null;   // { img, frameW, frameH, frames }
  function useSprite(s) {
    if (!s?.image || !s.frames) return;
    const img = new Image();
    img.onload = () => {
      sprite = { img, frameW: s.frameW || 64, frameH: s.frameH || 64, frames: s.frames, v: s.v };
      for (const c of canvases) { c.width = sprite.frameW; c.height = sprite.frameH; c.key = ''; }
      for (const f of document.querySelectorAll('.wdc-fallback')) f.hidden = true;
      for (const c of canvases) c.hidden = false;
      draw();
    };
    img.src = s.image;
  }

  // ---------------------------------------------------------------- page bits

  const btnCanvas = h('canvas', { width: '64', height: '64', hidden: true });
  const btn = h('button', { type: 'button', class: 'wdc-btn', 'aria-label': 'Chat with WineDog', title: 'Chat with WineDog', 'aria-expanded': 'false' },
    btnCanvas, h('span', { class: 'wdc-fallback', text: '🐶' }));
  const btnZ = h('span', { class: 'wdc-z', text: 'z', hidden: true, 'aria-hidden': 'true' });

  const dogCanvas = h('canvas', { class: 'wdc-dog', width: '64', height: '64', hidden: true, role: 'img', 'aria-label': 'WineDog, a little brown dachshund' });
  const canvases = [btnCanvas, dogCanvas];
  const pup = h('div', { class: 'wdc-pup', title: 'Pet WineDog' },
    dogCanvas, h('span', { class: 'wdc-fallback', text: '🐶' }),
    h('div', { class: 'wdc-think', html: '<i class="b1"></i><i class="b2"></i><div class="cloud"><span></span><span></span><span></span></div>' }),
    h('div', { class: 'wdc-zzz', html: '<span>z</span><span>Z</span><span>Z</span>' }));
  const hearts = h('div', { class: 'wdc-hearts' });
  const mood = h('div', { class: 'wdc-mood', text: 'Waking up…' });
  const left = h('div', { class: 'wdc-left' });
  const stage = h('div', { class: 'wdc-stage sleep' },
    pup,
    h('div', { class: 'wdc-info' },
      h('b', { text: 'WineDog' }), mood, left,
      h('button', { type: 'button', class: 'small wdc-new', text: 'New chat', onclick: newChat })),
    h('button', { type: 'button', class: 'wdc-close', 'aria-label': 'Close the chat', title: 'Close (Esc)', text: '✕', onclick: () => setOpen(false) }),
    hearts);

  const log = h('div', { class: 'wdc-log', 'aria-live': 'polite' });
  const ideas = h('div', { class: 'wdc-ideas' });
  const input = h('textarea', { id: 'dog-input', rows: '1', maxlength: '600', placeholder: 'Say something to WineDog…' });
  const send = h('button', { class: 'primary', type: 'submit', text: 'Send' });
  const form = h('form', { class: 'wdc-form' }, input, send);
  const panel = h('section', { class: 'wdc-panel', role: 'dialog', 'aria-label': 'Chat with WineDog', hidden: true },
    stage, log, ideas, form,
    h('div', { class: 'wdc-safe', text: 'WineDog is an AI pup and can get things wrong. Never share your full name, address, school or passwords.' }));
  const root = h('div', { class: 'wdc', id: 'dog-chat', hidden: true }, panel, btn, btnZ);
  document.body.append(root);

  // ---------------------------------------------------------------- state

  let history = store.get(HISTORY_KEY, []);
  if (!Array.isArray(history)) history = [];
  let status = null;     // from GET /api/dog
  let busy = false;
  let talking = null;
  let sleepWhy = '';
  let moodNow = 'sleep';
  let open = false;

  const MOOD_TEXT = {
    idle: ['Sipping grape juice 🍇', 'Ready to chat!', 'Wagging and waiting 🐾'],
    think: ['Hmm, let me think…', 'Sniffing out an answer…', 'Thinking really hard…'],
    talk: ['Woof! Talking…'],
  };
  const SLEEP_TEXT = {
    'no-access': 'Zzz… WineDog is fast asleep. Ask an admin to wake the dog up for you!',
    'you-tired': "Zzz… you've used all of today's messages. WineDog wakes up tomorrow!",
    'site-tired': 'Zzz… WineDog chatted so much today that it fell asleep. Back tomorrow!',
    'offline': "Zzz… WineDog can't be reached right now. Try again in a bit.",
  };
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const rnd = (a, b) => a + Math.random() * (b - a);

  // ---------------------------------------------------------------- animation

  let act = null;         // a short one-off animation: { list: [[row, col, ms], ...], t0 }
  let nextBlink = 0, nextSip = 0, petUntil = 0;

  function plan(now) {
    nextBlink = now + rnd(2200, 4800);
    nextSip = now + rnd(4500, 8000);
  }

  function frameNow(now) {
    const F = sprite.frames;
    const f = (name, i = 0) => (F[name] && F[name][i % F[name].length]) || F.sit[0];
    if (now < petUntil) return f('talk', 0);
    if (moodNow === 'sleep') return f('sleep', Math.floor(now / 900));
    if (moodNow === 'talk') return f('talk', Math.floor(now / 150));
    if (moodNow === 'think') return Math.floor(now / 2600) % 4 === 3 && now % 2600 < 160 ? f('blink') : f('sit');
    // idle
    if (act) {
      let t = now - act.t0;
      for (const [r, c, ms] of act.list) { if (t < ms) return [r, c]; t -= ms; }
      act = null;
    }
    if (now >= nextSip) {
      const sip = F.sip || [F.sit[0]];
      act = { t0: now, list: [[...sip[0], 450], [...(sip[1] || sip[0]), 1500], [...sip[0], 450]] };
      nextSip = now + rnd(6000, 10000);
      nextBlink = Math.max(nextBlink, now + 3000);
      return frameNow(now);
    }
    if (now >= nextBlink) {
      act = { t0: now, list: [[...f('blink'), 150]] };
      nextBlink = now + rnd(2200, 5200);
      return frameNow(now);
    }
    return f('sit');
  }

  function paint(c, fr) {
    const key = fr[0] + ',' + fr[1];
    if (c.key === key) return;
    c.key = key;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(sprite.img, fr[1] * sprite.frameW, fr[0] * sprite.frameH, sprite.frameW, sprite.frameH, 0, 0, sprite.frameW, sprite.frameH);
  }

  function draw() {
    if (!sprite) return;
    const fr = frameNow(performance.now());
    paint(btnCanvas, sleepWhy ? (sprite.frames.sleep?.[0] || fr) : fr);
    if (open) paint(dogCanvas, fr);
  }

  let ticker = null;
  function runTicker() {
    const want = !root.hidden && document.visibilityState === 'visible';
    if (want && !ticker) ticker = setInterval(draw, 80);
    else if (!want && ticker) { clearInterval(ticker); ticker = null; }
  }
  document.addEventListener('visibilitychange', runTicker);

  // ---------------------------------------------------------------- moods

  function setMood(m, text) {
    moodNow = m;
    stage.classList.remove('idle', 'think', 'talk', 'sleep', 'pet');
    stage.classList.add(m);
    mood.textContent = text || pick(MOOD_TEXT[m] || ['']);
    if (m === 'idle') { act = null; plan(performance.now()); }
    draw();
  }

  function sleep(why) {
    sleepWhy = why;
    setMood('sleep', SLEEP_TEXT[why] || SLEEP_TEXT['no-access']);
    input.disabled = true;
    send.disabled = true;
    input.placeholder = why === 'no-access' ? 'WineDog is asleep' : 'WineDog is asleep until tomorrow';
    ideas.replaceChildren();
    btnZ.hidden = false;
    btn.classList.add('zz');
    btn.title = 'WineDog is asleep';
  }

  function wake() {
    sleepWhy = '';
    input.disabled = false;
    send.disabled = false;
    input.placeholder = 'Say something to WineDog…';
    btnZ.hidden = true;
    btn.classList.remove('zz');
    btn.title = 'Chat with WineDog';
    setMood('idle');
    showIdeas();
  }

  function showLeft() {
    if (!status || !status.access) { left.textContent = ''; return; }
    left.textContent = `${status.left} of ${status.limit} messages left today`;
  }

  // ---------------------------------------------------------------- chat log

  function bubble(role, text) {
    const b = h('div', { class: 'wdc-msg ' + (role === 'user' ? 'user' : role === 'assistant' ? 'dog' : 'note'), text });
    log.append(b);
    log.scrollTop = log.scrollHeight;
    return b;
  }

  function renderLog() {
    log.replaceChildren();
    if (!history.length) bubble('assistant', "Woof woof! Hi, I'm WineDog! 🐾 Ask me anything, want a joke, or need help with homework?");
    for (const m of history) bubble(m.role, m.content);
  }

  function save() {
    history = history.slice(-MAX_SAVED);
    store.set(HISTORY_KEY, history);
  }

  function newChat() {
    if (busy) return;
    history = [];
    save();
    renderLog();
    if (!sleepWhy) showIdeas();
  }

  const IDEAS = ['Tell me a joke 😄', 'Give me a drawing idea', 'Help me with homework', 'What game should I play?', 'Tell me a fun fact'];
  function showIdeas() {
    ideas.replaceChildren();
    if (history.length || sleepWhy) return;
    for (const t of IDEAS) ideas.append(h('button', { type: 'button', class: 'small', text: t, onclick: () => { input.value = t.replace(/\s*\p{Extended_Pictographic}+$/u, ''); ask(); } }));
  }

  // Types the reply out while the dog pants happily.
  function typeOut(el, text) {
    return new Promise((resolve) => {
      let i = 0;
      const step = Math.max(1, Math.round(text.length / 160));
      clearInterval(talking);
      talking = setInterval(() => {
        i = Math.min(text.length, i + step);
        el.textContent = text.slice(0, i);
        log.scrollTop = log.scrollHeight;
        if (i >= text.length) { clearInterval(talking); talking = null; resolve(); }
      }, 28);
    });
  }

  async function ask() {
    const text = input.value.trim();
    if (!text || busy || sleepWhy) return;
    busy = true;
    send.disabled = true;
    ideas.replaceChildren();
    input.value = '';
    fit();
    history.push({ role: 'user', content: text });
    save();
    bubble('user', text);
    const dots = h('div', { class: 'wdc-msg dog typing', html: '<span></span><span></span><span></span>' });
    log.append(dots);
    log.scrollTop = log.scrollHeight;
    setMood('think');

    let data = null;
    let err = null;
    try {
      data = await window.WDApi('/api/dog/chat', { method: 'POST', body: JSON.stringify({ messages: history.slice(-12) }) });
    } catch (e) { err = e; }
    dots.remove();

    if (data?.reply) {
      history.push({ role: 'assistant', content: data.reply });
      save();
      if (status) { status.left = data.left; showLeft(); }
      const b = bubble('assistant', '');
      setMood('talk');
      await typeOut(b, data.reply);
      busy = false;
      if (status && status.left <= 0) sleep('you-tired');
      else { send.disabled = false; setMood('idle'); if (open) input.focus(); }
      return;
    }

    busy = false;
    send.disabled = false;
    // Give the unanswered message back so it can be sent again.
    history.pop();
    save();
    log.lastElementChild?.remove();
    input.value = text;
    if (err?.status === 403) { status = { ...(status || {}), access: false }; showLeft(); sleep('no-access'); }
    else if (err?.status === 429) {
      if (/tomorrow/i.test(err.message) && /chatted so much/i.test(err.message)) sleep('site-tired');
      else { if (status) status.left = 0; showLeft(); sleep('you-tired'); }
    } else {
      setMood('idle', 'Oops! 🐿️');
      bubble('note', err?.network ? 'Could not reach WineDog. Check your connection and try again.' : (err?.message || 'Something went wrong. Try again.'));
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); ask(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); }
  });
  function fit() { input.style.height = 'auto'; input.style.height = Math.min(110, input.scrollHeight + 2) + 'px'; }
  input.addEventListener('input', fit);

  // Petting: tap the dog for hearts (or a snore if it's asleep).
  pup.addEventListener('click', (e) => {
    const r = stage.getBoundingClientRect();
    const heart = h('span', { class: 'wdc-heart', text: sleepWhy ? '💤' : pick(['❤️', '💕', '🐾', '💖']) });
    heart.style.left = (e.clientX - r.left) + 'px';
    heart.style.top = (e.clientY - r.top - 10) + 'px';
    hearts.append(heart);
    setTimeout(() => heart.remove(), 1500);
    if (sleepWhy || busy) return;
    stage.classList.remove('idle', 'pet');
    void stage.offsetWidth;
    stage.classList.add('pet');
    petUntil = performance.now() + 1500;
    act = null;
    mood.textContent = pick(['*happy wiggles*', 'Hehe, that tickles!', '*wags tail super fast*']);
    clearTimeout(stage.petTimer);
    stage.petTimer = setTimeout(() => { if (!busy && !sleepWhy) setMood('idle'); }, 1600);
  });

  // ---------------------------------------------------------------- load

  let lastRefresh = 0;
  async function refresh() {
    if (busy || !window.WDApi) return;
    lastRefresh = Date.now();
    const cached = store.get(SPRITE_KEY, null);
    if (cached?.image && !sprite) useSprite(cached);
    try {
      status = await window.WDApi('/api/dog' + (cached?.image ? '' : '?sprite=1'));
    } catch (e) {
      status = null;
      showLeft();
      sleep(e?.status === 401 ? 'no-access' : 'offline');
      return;
    }
    if (status.sprite) { store.set(SPRITE_KEY, status.sprite); useSprite(status.sprite); delete status.sprite; }
    else if (status.spriteV && cached?.v !== status.spriteV) {
      window.WDApi('/api/dog?sprite=1').then((d) => { if (d.sprite) { store.set(SPRITE_KEY, d.sprite); useSprite(d.sprite); } }).catch(() => {});
    }
    if (busy) return;
    showLeft();
    if (!status.access) sleep('no-access');
    else if (status.left <= 0) sleep('you-tired');
    else if (status.siteTired) sleep('site-tired');
    else wake();
  }

  renderLog();
  setMood('sleep', 'Zzz…');
  { const c = store.get(SPRITE_KEY, null); if (c?.image) useSprite(c); }

  // ---------------------------------------------------------------- open / close

  function setOpen(v, focus = true) {
    open = !!v;
    store.set(OPEN_KEY, open);
    panel.hidden = !open;
    btn.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.title = open ? 'Close the chat' : sleepWhy ? 'WineDog is asleep' : 'Chat with WineDog';
    if (open) {
      dogCanvas.key = '';
      draw();
      log.scrollTop = log.scrollHeight;
      if (Date.now() - lastRefresh > 20000) refresh();
      if (focus && !sleepWhy && !input.disabled) input.focus();
    } else if (focus && panel.contains(document.activeElement)) btn.focus();
  }
  btn.addEventListener('click', () => setOpen(!open));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open && !root.hidden && !document.querySelector('dialog[open]')) { e.preventDefault(); setOpen(false); }
  });

  // ---------------------------------------------------------------- when to show
  // Only for signed-in people (#home showing), and never on top of a game or Draw.

  function gameOpen() {
    if (location.hash.startsWith('#play/')) return true;
    const p = $('view-player');
    return !!p && !p.hidden && !p.classList.contains('parked');
  }
  function drawOpen() {
    const d = $('view-draw');
    return location.hash === '#draw' || (!!d && !d.hidden);
  }
  let everShown = false;
  function update() {
    const home = $('home');
    // Only people with Dog chat switched on in /dev see the dog at all.
    const show = !!home && !home.hidden && !!window.WDAccount?.dogChat && !gameOpen() && !drawOpen();
    if (root.hidden === !show) return;
    root.hidden = !show;
    runTicker();
    if (show && !everShown) {
      everShown = true;
      refresh();
      if (store.get(OPEN_KEY, false)) setOpen(true, false);
    }
  }
  window.addEventListener('hashchange', update);
  const watch = new MutationObserver(update);
  for (const id of ['home', 'view-player', 'view-draw']) {
    const el = $(id);
    if (el) watch.observe(el, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }
  update();
  // The account arrives after sign-in, so look again until it has.
  const waitAccount = setInterval(() => { if (window.WDAccount !== undefined) { clearInterval(waitAccount); update(); } }, 500);
})();
