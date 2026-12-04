// Ask WineDog: a chat bot that is a cute brown cartoon dog.
// Adds its own menu tab ("Dog") and page, so 1/index.html only needs the <script> tag.
// The Worker side is worker/src/dog.js (Cloudflare Workers AI, free allowance only).
//
// The dog has four moods:
//   sleep  can't chat right now (no access, or out of messages for today)
//   idle   waiting for you, sipping from a little glass of "wine" (grape juice!)
//   think  waiting for the answer
//   talk   while the answer is typed out
(() => {
  const $ = (id) => document.getElementById(id);
  const HISTORY_KEY = 'wd_dog_chat';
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

  const CSS = `
  .dog-wrap { max-width: 980px; margin: 0 auto; padding: 28px 24px 24px; display: grid; grid-template-columns: 320px 1fr; gap: 22px; height: 100vh; box-sizing: border-box; }
  .dog-stage { background: linear-gradient(180deg, #2a1830 0%, #1b1420 70%, #22171a 100%); border: 1px solid var(--line); border-radius: 18px; padding: 18px 16px 16px; display: flex; flex-direction: column; align-items: center; position: relative; overflow: hidden; align-self: start; }
  .dog-stage h1 { margin: 0; font-size: 20px; }
  .dog-stage .dog-sub { font-size: 12px; color: var(--muted); margin: 2px 0 6px; text-align: center; }
  .dog-floor { position: absolute; left: 0; right: 0; bottom: 0; height: 70px; background: linear-gradient(180deg, transparent, rgba(120, 60, 40, .18)); pointer-events: none; }
  .dog-svg { width: 260px; max-width: 100%; height: auto; display: block; cursor: pointer; position: relative; z-index: 1; -webkit-tap-highlight-color: transparent; }
  .dog-mood { font-size: 13px; color: var(--text); background: rgba(255,255,255,.06); border: 1px solid var(--line); border-radius: 999px; padding: 6px 14px; margin-top: 6px; text-align: center; position: relative; z-index: 1; min-height: 18px; }
  .dog-left { font-size: 12px; color: var(--muted); margin-top: 8px; position: relative; z-index: 1; }
  .dog-hearts { position: absolute; inset: 0; pointer-events: none; z-index: 2; }
  .dog-heart { position: absolute; font-size: 20px; animation: dogHeart 1.4s ease-out forwards; }
  @keyframes dogHeart { from { transform: translate(-50%, 0) scale(.6); opacity: 1; } to { transform: translate(-50%, -90px) scale(1.2); opacity: 0; } }

  .dog-stage, .dog-chat { margin: 0; }
  .dog-chat { display: flex; flex-direction: column; min-height: 0; background: var(--panel); border: 1px solid var(--line); border-radius: 18px; overflow: hidden; }
  .dog-chat-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  .dog-chat-head b { flex: 1; font-weight: 600; }
  .dog-log { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
  .dog-msg { max-width: 82%; padding: 10px 14px; border-radius: 16px; line-height: 1.45; font-size: 14.5px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .dog-msg.user { align-self: flex-end; background: #7a2a48; color: #fff; border-bottom-right-radius: 5px; }
  .dog-msg.dog { align-self: flex-start; background: #3a2a22; color: #fbeee2; border-bottom-left-radius: 5px; }
  .dog-msg.dog::before { content: '🐶 '; }
  .dog-msg.note { align-self: center; background: none; color: var(--muted); font-size: 12.5px; text-align: center; }
  .dog-msg.typing span { display: inline-block; width: 7px; height: 7px; margin: 0 2px; border-radius: 50%; background: #e7c9a8; animation: dogDots 1s infinite ease-in-out; }
  .dog-msg.typing span:nth-child(2) { animation-delay: .15s; } .dog-msg.typing span:nth-child(3) { animation-delay: .3s; }
  .dog-msg.typing::before { content: ''; }
  @keyframes dogDots { 0%, 60%, 100% { transform: translateY(0); opacity: .5; } 30% { transform: translateY(-5px); opacity: 1; } }
  .dog-ideas { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 16px 10px; }
  .dog-ideas button { font-size: 12.5px; padding: 6px 12px; border-radius: 999px; }
  .dog-form { display: flex; gap: 8px; padding: 12px; border-top: 1px solid var(--line); }
  .dog-form textarea { flex: 1; resize: none; min-height: 42px; max-height: 140px; background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; font: inherit; font-size: 14.5px; box-sizing: border-box; }
  .dog-form button { align-self: flex-end; height: 42px; }
  .dog-safe { font-size: 11.5px; color: var(--muted); padding: 0 16px 10px; }

  @media (max-width: 760px) {
    .dog-wrap { grid-template-columns: 1fr; height: auto; padding: 16px 12px 90px; }
    .dog-stage { flex-direction: row; flex-wrap: wrap; justify-content: center; padding: 10px; }
    .dog-svg { width: 160px; }
    .dog-chat { height: 62vh; }
  }

  /* ---- the dog ---- */
  .wdog * { transform-box: view-box; }
  .wdog #dg-tail { transform-origin: 148px 160px; animation: dgWag 1.6s ease-in-out infinite; }
  .wdog #dg-head { transform-origin: 100px 120px; transition: transform .5s ease; }
  .wdog #dg-body { transform-origin: 100px 190px; }
  .wdog #dg-earL { transform-origin: 66px 56px; animation: dgEarL 4s ease-in-out infinite; }
  .wdog #dg-earR { transform-origin: 134px 56px; animation: dgEarR 4s ease-in-out infinite; }
  .wdog #dg-eyes { transform-origin: 100px 74px; animation: dgBlink 5s infinite; }
  .wdog #dg-pupils { transition: transform .4s ease; }
  .wdog #dg-closed, .wdog #dg-happy, .wdog #dg-zzz, .wdog #dg-bubble, .wdog #dg-open { display: none; }
  .wdog #dg-arm { transform-origin: 132px 150px; }
  .wdog #dg-wine { transform-origin: 158px 118px; }

  @keyframes dgWag { 0%, 100% { transform: rotate(-8deg); } 50% { transform: rotate(14deg); } }
  @keyframes dgWagFast { 0%, 100% { transform: rotate(-14deg); } 50% { transform: rotate(20deg); } }
  @keyframes dgEarL { 0%, 85%, 100% { transform: rotate(0); } 90% { transform: rotate(-9deg); } 95% { transform: rotate(3deg); } }
  @keyframes dgEarR { 0%, 60%, 100% { transform: rotate(0); } 65% { transform: rotate(9deg); } 70% { transform: rotate(-3deg); } }
  @keyframes dgBlink { 0%, 46%, 50%, 100% { transform: scaleY(1); } 48% { transform: scaleY(.1); } }
  @keyframes dgBreathe { 0%, 100% { transform: scale(1, 1); } 50% { transform: scale(1.025, .975); } }

  /* idle: sips wine now and then */
  .wdog.idle #dg-body { animation: dgBreathe 3.2s ease-in-out infinite; }
  .wdog.idle #dg-arm { animation: dgSip 7s ease-in-out infinite; }
  .wdog.idle #dg-wine { animation: dgTilt 7s ease-in-out infinite; }
  .wdog.idle #dg-head { animation: dgSipHead 7s ease-in-out infinite; }
  .wdog.idle #dg-eyes { animation: dgSipEyes 7s infinite; }
  .wdog.idle #dg-happy { display: inline; animation: dgSipHappy 7s infinite; }
  @keyframes dgSip { 0%, 52%, 90%, 100% { transform: rotate(0); } 62%, 80% { transform: rotate(-40deg); } }
  @keyframes dgTilt { 0%, 52%, 90%, 100% { transform: rotate(0); } 62%, 80% { transform: rotate(-24deg); } }
  @keyframes dgSipHead { 0%, 52%, 90%, 100% { transform: rotate(0); } 62%, 80% { transform: rotate(5deg) translateY(1px); } }
  @keyframes dgSipEyes { 0%, 20%, 24%, 58%, 86%, 100% { transform: scaleY(1); opacity: 1; } 22% { transform: scaleY(.1); } 60%, 84% { opacity: 0; } }
  @keyframes dgSipHappy { 0%, 58%, 86%, 100% { opacity: 0; } 60%, 84% { opacity: 1; } }

  /* think: head tilt, eyes up, thought bubble */
  .wdog.think #dg-head { transform: rotate(-9deg); }
  .wdog.think #dg-pupils { transform: translate(3px, -4px); }
  .wdog.think #dg-bubble { display: inline; }
  .wdog.think #dg-bubble circle.d { animation: dgDot 1.1s infinite ease-in-out; }
  .wdog.think #dg-bubble circle.d2 { animation-delay: .18s; } .wdog.think #dg-bubble circle.d3 { animation-delay: .36s; }
  .wdog.think #dg-tail { animation-duration: 3s; }
  .wdog.think #dg-body { animation: dgBreathe 3.2s ease-in-out infinite; }
  @keyframes dgDot { 0%, 60%, 100% { transform: translateY(0); opacity: .45; } 30% { transform: translateY(-4px); opacity: 1; } }

  /* talk: mouth moves, happy fast wag */
  .wdog.talk #dg-open { display: inline; transform-origin: 100px 104px; animation: dgTalk .26s ease-in-out infinite alternate; }
  .wdog.talk #dg-smile { display: none; }
  .wdog.talk #dg-tail { animation: dgWagFast .45s ease-in-out infinite; }
  .wdog.talk #dg-head { animation: dgNod .9s ease-in-out infinite; }
  @keyframes dgTalk { from { transform: scaleY(.25); } to { transform: scaleY(1.05); } }
  @keyframes dgNod { 0%, 100% { transform: rotate(-2deg); } 50% { transform: rotate(2deg) translateY(1px); } }

  /* sleep: eyes shut, head droops, slow breathing, Zzz, nightcap */
  .wdog.sleep #dg-eyes { display: none; }
  .wdog.sleep #dg-closed, .wdog.sleep #dg-zzz { display: inline; }
  .wdog.sleep #dg-head { transform: rotate(7deg) translateY(10px); }
  .wdog.sleep #dg-body { animation: dgBreathe 4.2s ease-in-out infinite; }
  .wdog.sleep #dg-tail { animation: none; transform: rotate(32deg); }
  .wdog.sleep #dg-earL, .wdog.sleep #dg-earR { animation: none; }
  .wdog.sleep #dg-arm { display: none; }
  .wdog.sleep #dg-cap { display: inline; }
  .wdog #dg-cap { display: none; }
  .wdog.sleep #dg-zzz text { animation: dgZ 3s linear infinite; opacity: 0; }
  .wdog.sleep #dg-zzz text:nth-child(2) { animation-delay: 1s; } .wdog.sleep #dg-zzz text:nth-child(3) { animation-delay: 2s; }
  @keyframes dgZ { 0% { transform: translate(0, 0) scale(.6); opacity: 0; } 15% { opacity: 1; } 100% { transform: translate(22px, -46px) scale(1.25); opacity: 0; } }

  .wdog.pet #dg-tail { animation: dgWagFast .3s ease-in-out infinite; }
  .wdog.pet #dg-eyes { display: none; }
  .wdog.pet #dg-happy { display: inline; animation: none; opacity: 1; }

  @media (prefers-reduced-motion: reduce) {
    .wdog *, .wdog.idle *, .wdog.talk *, .wdog.think *, .wdog.sleep * { animation-duration: 0s !important; animation-iteration-count: 1 !important; }
  }`;
  document.head.append(h('style', { id: 'dog-style', text: CSS }));

  // ---------------------------------------------------------------- the dog picture

  const BROWN = '#a8693d';
  const DARK = '#6e3f20';
  const CREAM = '#f1d2ad';
  const DOG_SVG = `
  <svg class="dog-svg wdog idle" id="dog-svg" viewBox="0 0 220 230" role="img" aria-label="WineDog, a cute brown cartoon dog">
    <ellipse cx="104" cy="218" rx="70" ry="8" fill="rgba(0,0,0,.25)"/>
    <g id="dg-tail"><path d="M146 168 C170 160 176 136 168 122 C164 116 158 120 160 128 C164 142 156 154 142 158 Z" fill="${BROWN}" stroke="${DARK}" stroke-width="2"/></g>
    <g id="dg-body">
      <ellipse cx="104" cy="176" rx="50" ry="40" fill="${BROWN}"/>
      <ellipse cx="104" cy="184" rx="28" ry="28" fill="${CREAM}"/>
      <ellipse cx="70" cy="210" rx="20" ry="10" fill="${BROWN}"/>
      <ellipse cx="138" cy="210" rx="20" ry="10" fill="${BROWN}"/>
      <ellipse cx="90" cy="208" rx="11" ry="9" fill="${CREAM}"/>
      <ellipse cx="118" cy="208" rx="11" ry="9" fill="${CREAM}"/>
      <path d="M85 211v-5M90 212v-5M95 211v-5M113 211v-5M118 212v-5M123 211v-5" stroke="${DARK}" stroke-width="1.4" stroke-linecap="round" opacity=".55"/>
      <!-- collar with a little grape tag -->
      <path d="M68 138 Q104 156 140 138 L141 146 Q104 165 67 146 Z" fill="#8e1b3a"/>
      <circle cx="104" cy="156" r="6.5" fill="#f2c14e" stroke="#b98a22" stroke-width="1.5"/>
      <circle cx="102.5" cy="155" r="1.6" fill="#7b3fa0"/><circle cx="105.5" cy="155" r="1.6" fill="#7b3fa0"/><circle cx="104" cy="157.6" r="1.6" fill="#7b3fa0"/>
    </g>
    <g id="dg-head">
      <g id="dg-earL"><path d="M70 50 C50 46 34 70 38 102 C40 116 54 118 60 106 C66 92 70 72 76 58 Z" fill="${DARK}"/></g>
      <g id="dg-earR"><path d="M138 50 C158 46 174 70 170 102 C168 116 154 118 148 106 C142 92 138 72 132 58 Z" fill="${DARK}"/></g>
      <ellipse cx="104" cy="84" rx="46" ry="43" fill="${BROWN}"/>
      <path d="M92 44 Q104 36 116 44 Q110 52 104 50 Q98 52 92 44 Z" fill="${DARK}" opacity=".55"/>
      <g id="dg-cap">
        <path d="M64 58 Q100 18 140 52 Q170 30 182 60 Q150 46 140 58 Q104 40 64 58 Z" fill="#5b4bb7"/>
        <path d="M62 60 Q104 42 142 60" stroke="#efe9ff" stroke-width="7" fill="none" stroke-linecap="round"/>
        <circle cx="182" cy="62" r="7" fill="#efe9ff"/>
      </g>
      <ellipse cx="104" cy="102" rx="27" ry="19" fill="${CREAM}"/>
      <ellipse cx="74" cy="98" rx="8" ry="5" fill="#ff8fa3" opacity=".45"/>
      <ellipse cx="134" cy="98" rx="8" ry="5" fill="#ff8fa3" opacity=".45"/>
      <g id="dg-eyes">
        <ellipse cx="86" cy="76" rx="8" ry="9" fill="#24150e"/>
        <ellipse cx="122" cy="76" rx="8" ry="9" fill="#24150e"/>
        <g id="dg-pupils" fill="#fff">
          <circle cx="89" cy="72" r="3"/><circle cx="84" cy="80" r="1.4"/>
          <circle cx="125" cy="72" r="3"/><circle cx="120" cy="80" r="1.4"/>
        </g>
      </g>
      <g id="dg-happy" stroke="#24150e" stroke-width="3" fill="none" stroke-linecap="round">
        <path d="M78 78 Q86 70 94 78"/><path d="M114 78 Q122 70 130 78"/>
      </g>
      <g id="dg-closed" stroke="#24150e" stroke-width="3" fill="none" stroke-linecap="round">
        <path d="M78 76 Q86 83 94 76"/><path d="M114 76 Q122 83 130 76"/>
      </g>
      <ellipse cx="104" cy="92" rx="9" ry="6.5" fill="#24150e"/>
      <ellipse cx="101" cy="90" rx="3" ry="1.6" fill="#fff" opacity=".7"/>
      <path d="M104 98v4" stroke="#24150e" stroke-width="2.2" stroke-linecap="round"/>
      <path id="dg-smile" d="M94 103 Q99 110 104 103 Q109 110 114 103" stroke="#24150e" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <g id="dg-open">
        <path d="M94 103 Q104 103 114 103 Q113 118 104 118 Q95 118 94 103 Z" fill="#5a1620"/>
        <ellipse cx="104" cy="114" rx="6" ry="4" fill="#ff7d93"/>
      </g>
    </g>
    <!-- paw holding the wine glass (grape juice!) -->
    <g id="dg-arm">
      <path d="M128 150 Q142 136 150 124" stroke="${BROWN}" stroke-width="15" stroke-linecap="round" fill="none"/>
      <g id="dg-wine">
        <path d="M146 96 L170 96 Q170 114 158 118 Q146 114 146 96 Z" fill="rgba(255,255,255,.22)" stroke="rgba(255,255,255,.75)" stroke-width="1.6"/>
        <path d="M147.5 104 L168.5 104 Q167 114 158 116.5 Q149 114 147.5 104 Z" fill="#8e1b3a"/>
        <path d="M158 118 V134 M150 135 H166" stroke="rgba(255,255,255,.75)" stroke-width="2" stroke-linecap="round"/>
        <path d="M150 99 Q150 106 152 109" stroke="#fff" stroke-width="1.4" opacity=".6" fill="none" stroke-linecap="round"/>
      </g>
      <ellipse cx="151" cy="125" rx="9" ry="8" fill="${CREAM}"/>
    </g>
    <g id="dg-bubble">
      <circle cx="160" cy="58" r="4" fill="#fff" opacity=".85"/>
      <circle cx="170" cy="44" r="6" fill="#fff" opacity=".9"/>
      <ellipse cx="188" cy="22" rx="26" ry="16" fill="#fff"/>
      <circle class="d d1" cx="177" cy="22" r="3.6" fill="#7a4a2a"/>
      <circle class="d d2" cx="188" cy="22" r="3.6" fill="#7a4a2a"/>
      <circle class="d d3" cx="199" cy="22" r="3.6" fill="#7a4a2a"/>
    </g>
    <g id="dg-zzz" fill="#cfc4ff" font-family="Comic Sans MS, Chalkboard SE, system-ui, sans-serif" font-weight="700">
      <text x="146" y="46" font-size="16">z</text>
      <text x="146" y="46" font-size="20">Z</text>
      <text x="146" y="46" font-size="24">Z</text>
    </g>
  </svg>`;

  // ---------------------------------------------------------------- page

  const view = h('main', { class: 'view', id: 'view-dog', 'data-extra': '', 'data-tab': 'dog', hidden: true });
  const stage = h('section', { class: 'dog-stage' },
    h('h1', { text: 'WineDog' }),
    h('p', { class: 'dog-sub', text: 'Your friendly chat pup' }),
  );
  stage.insertAdjacentHTML('beforeend', DOG_SVG);
  const hearts = h('div', { class: 'dog-hearts' });
  const mood = h('div', { class: 'dog-mood', text: 'Waking up…' });
  const left = h('div', { class: 'dog-left' });
  stage.append(hearts, mood, left, h('div', { class: 'dog-floor' }));

  const log = h('div', { class: 'dog-log', 'aria-live': 'polite' });
  const ideas = h('div', { class: 'dog-ideas' });
  const input = h('textarea', { id: 'dog-input', rows: '1', maxlength: '600', placeholder: 'Say something to WineDog…' });
  const send = h('button', { class: 'primary', type: 'submit', text: 'Send' });
  const form = h('form', { class: 'dog-form' }, input, send);
  const chat = h('section', { class: 'dog-chat' },
    h('div', { class: 'dog-chat-head' },
      h('b', { text: 'Chat with WineDog' }),
      h('button', { type: 'button', class: 'small', text: 'New chat', onclick: newChat })),
    log, ideas, form,
    h('div', { class: 'dog-safe', text: 'WineDog is an AI pup and can get things wrong. Never share your full name, address, school or passwords.' }));
  view.append(h('div', { class: 'dog-wrap' }, stage, chat));
  (document.querySelector('#home.app') || document.body).append(view);

  const dog = () => $('dog-svg');

  // ---------------------------------------------------------------- state

  let history = store.get(HISTORY_KEY, []);
  if (!Array.isArray(history)) history = [];
  let status = null;     // from GET /api/dog
  let busy = false;
  let talking = null;
  let sleepWhy = '';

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

  function setMood(m, text) {
    const d = dog();
    if (!d) return;
    d.classList.remove('idle', 'think', 'talk', 'sleep', 'pet');
    d.classList.add(m);
    mood.textContent = text || pick(MOOD_TEXT[m] || ['']);
  }

  function sleep(why) {
    sleepWhy = why;
    setMood('sleep', SLEEP_TEXT[why] || SLEEP_TEXT['no-access']);
    input.disabled = true;
    send.disabled = true;
    input.placeholder = why === 'no-access' ? 'WineDog is asleep' : 'WineDog is asleep until tomorrow';
    ideas.replaceChildren();
  }

  function wake() {
    sleepWhy = '';
    input.disabled = false;
    send.disabled = false;
    input.placeholder = 'Say something to WineDog…';
    setMood('idle');
    showIdeas();
  }

  function showLeft() {
    if (!status || !status.access) { left.textContent = ''; return; }
    left.textContent = `${status.left} of ${status.limit} messages left today`;
  }

  // ---------------------------------------------------------------- chat log

  function bubble(role, text) {
    const b = h('div', { class: 'dog-msg ' + (role === 'user' ? 'user' : role === 'assistant' ? 'dog' : 'note'), text });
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

  // Types the reply out while the dog's mouth moves.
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
    const dots = h('div', { class: 'dog-msg dog typing', html: '<span></span><span></span><span></span>' });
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
      else { send.disabled = false; setMood('idle'); input.focus(); }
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
  function fit() { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight + 2) + 'px'; }
  input.addEventListener('input', fit);

  // Petting: tap the dog for hearts (or a snore if it's asleep).
  stage.addEventListener('click', (e) => {
    const d = dog();
    if (!d || !e.target.closest('#dog-svg')) return;
    const r = stage.getBoundingClientRect();
    const heart = h('span', { class: 'dog-heart', text: sleepWhy ? '💤' : pick(['❤️', '💕', '🐾', '💖']) });
    heart.style.left = (e.clientX - r.left) + 'px';
    heart.style.top = (e.clientY - r.top - 10) + 'px';
    hearts.append(heart);
    setTimeout(() => heart.remove(), 1500);
    if (sleepWhy || busy) return;
    d.classList.remove('idle');
    d.classList.add('pet');
    mood.textContent = pick(['*happy wiggles*', 'Hehe, that tickles!', '*wags tail super fast*']);
    clearTimeout(stage.petTimer);
    stage.petTimer = setTimeout(() => { if (!busy && !sleepWhy) setMood('idle'); }, 1600);
  });

  // ---------------------------------------------------------------- load

  async function refresh() {
    if (busy) return;
    if (!window.WDApi) return;
    try {
      status = await window.WDApi('/api/dog');
    } catch (e) {
      status = null;
      showLeft();
      sleep(e?.status === 401 ? 'no-access' : 'offline');
      return;
    }
    showLeft();
    if (!status.access) sleep('no-access');
    else if (status.left <= 0) sleep('you-tired');
    else if (status.siteTired) sleep('site-tired');
    else wake();
  }

  renderLog();
  setMood('sleep', 'Zzz…');

  // ---------------------------------------------------------------- menu tab and routing

  const railTab = h('a', { class: 'tab', href: '#dog', 'data-tab': 'dog', id: 'dog-rail-tab',
    html: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="16" rx="4.5" ry="3.8"/><ellipse cx="5.8" cy="10.5" rx="1.9" ry="2.4"/><ellipse cx="18.2" cy="10.5" rx="1.9" ry="2.4"/><ellipse cx="9.3" cy="6.3" rx="1.9" ry="2.5"/><ellipse cx="14.7" cy="6.3" rx="1.9" ry="2.5"/></svg><span>Dog</span>' });
  const before = document.querySelector('.rail .tab[data-tab="requests"]') || document.querySelector('.rail .tab[data-tab="settings"]');
  if (before) before.before(railTab);
  else document.querySelector('.rail')?.append(railTab);
  if (location.hash === '#dog') railTab.classList.add('active');

  window.WDExtraViews = Object.assign(window.WDExtraViews || {}, {
    dog: { id: 'view-dog', show() { log.scrollTop = log.scrollHeight; refresh(); if (!sleepWhy) input.focus(); } },
  });
})();
