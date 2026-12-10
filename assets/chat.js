// Chat tab: find people, friend requests, friends list, group chats, and messages.
// Addresses: #chat (list), #chat/5 (chat with friend 5), #chat/g3 (group chat 3).
(() => {
  const $ = (id) => document.getElementById(id);
  const api = (...a) => window.WDApi(...a);
  const P = () => window.WDPeople;
  const el = (...a) => window.WDPeople.el(...a);

  let data = { friends: [], incoming: [], outgoing: [] };
  let groups = [];
  let open = null;          // { type: 'dm' | 'group', id }
  let lastMsgId = 0;
  let firstMsgId = 0;
  let msgTimer = null;
  let listTimer = null;
  let active = false;
  let groupInfo = null;     // { group, members, me } for the open group
  const people = new Map(); // cards of people who wrote in the open group
  let myId = null;

  const isOpen = (type, id) => open && open.type === type && open.id === id;

  function time(sec) {
    const d = new Date(sec * 1000);
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function svg(html) { const s = el('span', { class: 'ico' }); s.innerHTML = html; return s; }
  const ICON = {
    back: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.8"/><path d="M16 14.2A5 5 0 0 1 21.5 19"/></svg>',
    dots: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>',
    image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/></svg>',
    phone: '<svg viewBox="0 0 24 24"><path d="M5 4h3.5l1.6 4.2-2.1 1.4a11 11 0 0 0 6.4 6.4l1.4-2.1L20 15.5V19a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4z"/></svg>',
    video: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5z"/></svg>',
  };
  const imgUrl = (key) => window.WINEDOG_API + '/api/chat-img/' + encodeURIComponent(key);
  function iconBtn(name, title, onclick, cls = '') {
    const b = el('button', { type: 'button', class: 'iconbtn ' + cls, title, onclick });
    b.innerHTML = ICON[name];
    return b;
  }

  // ---------------------------------------------------------------- side: requests, groups and friends

  async function loadFriends() {
    try {
      const [f, g] = await Promise.all([api('/api/friends'), api('/api/groups').catch(() => ({ groups }))]);
      data = f;
      groups = g.groups;
      renderSide();
    } catch (e) {
      $('friend-list').replaceChildren(el('p', { class: 'error', textContent: e.message }));
    }
  }

  function personRow(u, sub, extra, onclick, on = false) {
    return el('div', { class: 'person-row' + (on ? ' on' : ''), onclick },
      P().avatar(u, 40, true),
      el('div', { class: 'pr-text' }, P().nameLine(u), el('div', { class: 'pr-sub muted', textContent: sub })),
      extra);
  }

  // Up to three faces stacked, for a group's picture.
  function groupPic(g, size = 40) {
    const faces = (g.faces || []).slice(0, 2);
    const box = el('span', { class: 'group-pic' });
    box.style.setProperty('--s', size + 'px');
    if (!faces.length) {
      box.classList.add('empty');
      box.innerHTML = ICON.people;
      return box;
    }
    faces.forEach((u, i) => {
      const a = P().avatar({ ...u, role: '' }, Math.round(size * (faces.length > 1 ? 0.7 : 1)));
      a.classList.add('gp-' + (faces.length > 1 ? i : 'solo'));
      box.append(a);
    });
    return box;
  }

  function groupRow(g) {
    const last = g.last
      ? (g.last.system ? g.last.body : (g.last.mine ? 'You: ' : g.last.from + ': ') + g.last.body)
      : `${g.memberCount} people`;
    return el('div', { class: 'person-row' + (isOpen('group', g.id) ? ' on' : ''), onclick: () => { location.hash = '#chat/g' + g.id; } },
      groupPic(g),
      el('div', { class: 'pr-text' },
        el('span', { class: 'name-line' }, el('span', { class: 'nm', textContent: g.name })),
        el('div', { class: 'pr-sub muted', textContent: last })),
      g.unread && !isOpen('group', g.id) ? el('b', { class: 'unread', textContent: String(g.unread) }) : null);
  }

  function statusText(u) {
    return P().statusText(u);
  }

  function renderSide() {
    const btn = (label, cls, fn) => el('button', { type: 'button', class: 'small ' + cls, textContent: label, onclick: (e) => { e.stopPropagation(); fn(); } });
    const act = async (id, method, msg) => {
      try { await api('/api/friends/' + id, { method }); P().toast(msg); loadFriends(); } catch (e) { P().toast(e.message); }
    };
    const reqs = [];
    if (data.incoming.length) {
      reqs.push(el('h2', { class: 'chat-h2', textContent: `Friend requests (${data.incoming.length})` }));
      for (const u of data.incoming) {
        reqs.push(personRow(u, 'Wants to be friends', el('div', { class: 'pr-actions' },
          btn('Accept', 'primary', () => act(u.id, 'POST', `You and ${u.name} are friends now`)),
          btn('Decline', '', () => act(u.id, 'DELETE', 'Request declined'))), () => P().openCard(u.id)));
      }
    }
    if (data.outgoing.length) {
      reqs.push(el('h2', { class: 'chat-h2', textContent: 'Waiting for an answer' }));
      for (const u of data.outgoing) {
        reqs.push(personRow(u, 'Request sent', el('div', { class: 'pr-actions' },
          btn('Cancel', '', () => act(u.id, 'DELETE', 'Request canceled'))), () => P().openCard(u.id)));
      }
    }
    $('friend-requests').replaceChildren(...reqs);
    $('group-list').replaceChildren(...groups.map(groupRow));
    $('group-empty').hidden = groups.length > 0;
    $('friend-empty').hidden = data.friends.length > 0;
    $('friend-list').replaceChildren(...data.friends.map((u) => personRow(u, statusText(u),
      u.unread && !isOpen('dm', u.id) ? el('b', { class: 'unread', textContent: String(u.unread) }) : null,
      () => { location.hash = '#chat/' + u.id; }, isOpen('dm', u.id))));
    if (open) renderHead();
  }

  // ---------------------------------------------------------------- search

  let searchTimer;
  $('people-q').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(search, 300);
  });
  async function search() {
    const q = $('people-q').value.trim();
    if (q.length < 2) { $('people-results').replaceChildren(); return; }
    try {
      const { users } = await api('/api/users?q=' + encodeURIComponent(q));
      $('people-results').replaceChildren(
        ...(users.length ? users.map((u) => personRow(u, statusText(u), null, () => P().openCard(u.id)))
          : [el('p', { class: 'muted small', textContent: 'Nobody with that name.' })]));
    } catch (e) { P().toast(e.message); }
  }

  // ---------------------------------------------------------------- conversation header

  function renderHead() {
    const back = iconBtn('back', 'Back', () => { location.hash = '#chat'; }, 'chat-back');
    if (open.type === 'dm') {
      const u = data.friends.find((f) => f.id === open.id);
      if (!u) return;
      $('chat-head').replaceChildren(
        back,
        el('button', { type: 'button', class: 'chat-who', onclick: () => P().openCard(u.id) },
          P().avatar(u, 36, true),
          el('div', {}, P().nameLine(u, true), el('div', { class: 'pr-sub muted', textContent: statusText(u) }))),
        el('div', { class: 'chat-head-actions' }, ...callButtons({ to: u.id, name: u.name })),
      );
      return;
    }
    const g = groups.find((x) => x.id === open.id);
    const name = groupInfo?.group.name || g?.name || 'Group chat';
    const count = groupInfo ? groupInfo.members.length : g?.memberCount || 0;
    const online = groupInfo ? groupInfo.members.filter((m) => m.online && m.id !== myId).length : 0;
    $('chat-head').replaceChildren(
      back,
      el('button', { type: 'button', class: 'chat-who', onclick: openGroupInfo },
        groupPic(g || { faces: groupInfo?.members.filter((m) => m.id !== myId) || [] }, 36),
        el('div', {},
          el('span', { class: 'name-line' }, el('span', { class: 'nm', textContent: name })),
          el('div', { class: 'pr-sub muted', textContent: `${count} ${count === 1 ? 'person' : 'people'}` + (online ? ` · ${online} online` : '') }))),
      el('div', { class: 'chat-head-actions' }, ...callButtons({ group: open.id, name }), iconBtn('people', 'People and settings', openGroupInfo)),
    );
  }

  // Voice / video call buttons, or a green "Join call" while a call is going on in this chat.
  function callButtons(target) {
    const C = window.WDCalls;
    if (!C) return [];
    const live = C.liveFor(target);
    if (live && !C.inCall(live.id)) {
      return [el('button', { type: 'button', class: 'small join-call', onclick: () => C.join(live.id, { ...target, video: live.video }) },
        svg(ICON.phone), 'Join call')];
    }
    return [
      iconBtn('phone', 'Voice call', () => C.start({ ...target, video: false })),
      iconBtn('video', 'Video call', () => C.start({ ...target, video: true })),
    ];
  }
  document.addEventListener('wd-calls-live', () => { if (open) renderHead(); });

  // ---------------------------------------------------------------- messages

  function hint(text) {
    $('chat-msgs').replaceChildren(el('p', { class: 'muted small chat-hint', textContent: text }));
  }

  function msgNode(m) {
    if (m.system) {
      const n = el('div', { class: 'msg-system muted', textContent: m.body + ' · ' + time(m.at) });
      n.dataset.id = m.id;
      n.dataset.at = m.at;
      return n;
    }
    const box = el('div', { class: 'msg' + (m.mine ? ' mine' : '') });
    box.dataset.id = m.id;
    box.dataset.from = m.from || '';
    box.dataset.at = m.at;
    if (open.type === 'group' && !m.mine) {
      const u = people.get(m.from) || { id: m.from, name: 'Someone', role: '' };
      box.classList.add('has-who');
      box.append(el('button', { type: 'button', class: 'msg-who', onclick: () => P().openCard(u.id) },
        P().avatar(u, 26), window.WDLook ? window.WDLook.name(u, 'who-nm') : el('span', { textContent: u.name })));
    }
    const row = el('div', { class: 'msg-row' });
    const bubble = el('div', { class: 'bubble' + (m.deleted ? ' gone' : '') + (m.image && !m.deleted ? ' has-pic' : '') + (m.image && !m.body && !m.deleted ? ' pic-only' : '') });
    if (m.deleted) bubble.textContent = deletedText(m.deleted);
    else {
      if (m.image) bubble.append(picNode(m.image));
      if (m.body) bubble.append(el('span', { class: 'bubble-text', textContent: m.body }));
      const wv = !m.mine && /Wordle Vs: join my room! Code ([A-Z]{5})\b/.exec(m.body || '');
      if (wv) bubble.append(el('button', { type: 'button', class: 'small btnlink wordle-join', textContent: 'Join Wordle Vs', onclick: () => joinWordleVs(wv[1]) }));
    }
    row.append(bubble);
    if (!m.deleted) row.append(iconBtn('dots', 'More', (e) => msgMenu(e, m, box), 'msg-more'));
    box.append(row, el('div', { class: 'msg-time muted', textContent: time(m.at) }));
    return box;
  }

  // A Wordle Vs invite: leave the room code for the Wordle page, then open the game.
  // If Wordle is already open (in the background), it notices the code through the storage event.
  function joinWordleVs(code) {
    try { sessionStorage.setItem('wd_wordle_join', code); } catch {}
    location.hash = '#play/' + encodeURIComponent('Wordle Unlimited');
  }

  // A picture in a message. Tap to see it big.
  function picNode(key) {
    const img = el('img', { class: 'msg-pic', src: imgUrl(key), alt: 'Picture', loading: 'lazy', decoding: 'async' });
    img.addEventListener('load', () => {
      const box = $('chat-msgs');
      if (box.scrollHeight - box.scrollTop - box.clientHeight < img.offsetHeight + 120) box.scrollTop = box.scrollHeight;
    }, { once: true });
    img.addEventListener('error', () => img.replaceWith(el('span', { class: 'pic-gone muted', textContent: 'Picture expired' })), { once: true });
    img.addEventListener('click', () => viewPic(key));
    return img;
  }

  function viewPic(key) {
    const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const box = el('div', { class: 'pic-viewer', onclick: (e) => { if (e.target === box) close(); } },
      el('img', { src: imgUrl(key), alt: 'Picture' }),
      el('div', { class: 'pic-viewer-bar' },
        el('a', { class: 'small btnlink', href: imgUrl(key), target: '_blank', rel: 'noopener', textContent: 'Open full size' }),
        el('button', { type: 'button', class: 'small', textContent: 'Close', onclick: close })));
    document.addEventListener('keydown', onKey);
    document.body.append(box);
  }

  function deletedText(by) {
    return by === 'admin' ? 'Removed by an admin' : by === 'owner' ? 'Removed by the group owner' : 'Message deleted';
  }

  // Hides the name and picture on messages that follow one from the same person a moment earlier.
  function tidy() {
    let prev = null;
    for (const n of $('chat-msgs').children) {
      if (!n.classList.contains('msg')) { prev = null; continue; }
      const same = prev && prev.dataset.from === n.dataset.from && n.dataset.at - prev.dataset.at < 300;
      n.classList.toggle('follow', !!same);
      prev = n;
    }
  }

  function addMessages(list, atTop = false) {
    const box = $('chat-msgs');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (atTop) {
      const h = box.scrollHeight;
      const nodes = list.filter((m) => !firstMsgId || m.id < firstMsgId).map(msgNode);
      if (list.length) firstMsgId = Math.min(firstMsgId || Infinity, list[0].id);
      const anchor = box.querySelector('.group-hint') || box.querySelector('.load-older');
      if (anchor) anchor.after(...nodes); else box.prepend(...nodes);
      box.scrollTop += box.scrollHeight - h;
      tidy();
      return;
    }
    for (const m of list) {
      if (m.id <= lastMsgId) continue;
      lastMsgId = m.id;
      if (!firstMsgId) firstMsgId = m.id;
      box.append(msgNode(m));
    }
    if (open?.type === 'group') tidy();
    if (atBottom || list.some((m) => m.mine)) box.scrollTop = box.scrollHeight;
  }

  function markDeleted(ids, by = 'self') {
    for (const id of ids) {
      const n = $('chat-msgs').querySelector(`.msg[data-id="${id}"]`);
      if (!n || n.querySelector('.bubble.gone')) continue;
      const b = n.querySelector('.bubble');
      b.textContent = deletedText(by);
      b.classList.remove('has-pic', 'pic-only');
      b.classList.add('gone');
      n.querySelector('.msg-more')?.remove();
    }
  }

  async function poll() {
    if (!open || document.visibilityState !== 'visible') return;
    const cur = open;
    // Messages disappear after a day, also from a chat that stays open.
    const old = Date.now() / 1000 - 86400;
    for (const n of [...$('chat-msgs').querySelectorAll('.msg, .msg-system')]) if (Number(n.dataset.at) < old) n.remove();
    try {
      if (cur.type === 'dm') {
        const r = await api(`/api/chat/${cur.id}?after=${lastMsgId}`);
        if (cur !== open) return;
        const messages = r.messages;
        const first = !lastMsgId;
        if (first && !messages.length) hint('Say hi! Messages are only seen by the two of you, and disappear after 24 hours.');
        if (messages.length) $('chat-msgs').querySelector('.chat-hint')?.remove();
        addMessages(messages);
        if (first && messages.length) $('chat-msgs').prepend(el('p', { class: 'muted small group-hint', textContent: 'Messages disappear 24 hours after they are sent.' }));
        for (const d of r.deleted || []) markDeleted([d.id], d.by);
      } else {
        const r = await api(`/api/groups/${cur.id}/messages?after=${lastMsgId}`);
        if (cur !== open) return;
        for (const [id, u] of Object.entries(r.people)) people.set(Number(id), u);
        const first = !lastMsgId;
        if (r.messages.length) $('chat-msgs').querySelector('.chat-hint')?.remove();
        addMessages(r.messages);
        if (first) $('chat-msgs').prepend(el('p', { class: 'muted small group-hint', textContent: 'Everyone in the group sees these messages, and they disappear after 24 hours. Admins can see group chats too, to keep them safe.' }));
        if (first && r.more) $('chat-msgs').prepend(el('button', { type: 'button', class: 'small load-older', textContent: 'Show older messages', onclick: loadOlder }));
        markDeleted(r.deleted);
        if (groupInfo && (r.name !== groupInfo.group.name || r.ownerId !== groupInfo.group.ownerId || r.messages.some((m) => m.system))) loadGroupInfo();
      }
    } catch (e) {
      if (e.status === 403 || e.status === 404) { location.hash = '#chat'; P().toast(e.message); loadFriends(); }
    }
  }

  async function loadOlder() {
    const b = $('chat-msgs').querySelector('.load-older');
    try {
      const r = await api(`/api/groups/${open.id}/messages?before=${firstMsgId}`);
      for (const [id, u] of Object.entries(r.people)) people.set(Number(id), u);
      if (r.messages.length < 100) b?.remove();
      addMessages(r.messages, true);
    } catch (e) { P().toast(e.message); }
  }

  // ---------------------------------------------------------------- message menu (delete / report)

  function closeMenu() { document.querySelector('.msg-menu')?.remove(); }
  document.addEventListener('click', (e) => { if (!e.target.closest('.msg-menu, .msg-more')) closeMenu(); });

  function msgMenu(e, m, node) {
    e.stopPropagation();
    closeMenu();
    const owner = open.type === 'group' && groupInfo && groupInfo.group.ownerId === myId;
    const items = [];
    if (m.body) items.push(['Copy text', () => navigator.clipboard?.writeText(m.body).then(() => P().toast('Copied'))]);
    if (m.image) items.push(['Open picture', () => viewPic(m.image)]);
    if (m.mine || owner) items.push(['Delete', () => deleteMsg(m), 'danger']);
    if (!m.mine) items.push(['Report to admins', () => reportMsg(m), 'danger']);
    const menu = el('div', { class: 'msg-menu' }, ...items.map(([label, fn, cls]) =>
      el('button', { type: 'button', class: cls || '', textContent: label, onclick: () => { closeMenu(); fn(); } })));
    document.body.append(menu);
    const r = e.currentTarget.getBoundingClientRect();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(innerWidth - w - 8, m.mine ? r.right - w : r.left)) + 'px';
    menu.style.top = (r.bottom + h + 8 > innerHeight ? r.top - h - 4 : r.bottom + 4) + 'px';
    void node;
  }

  async function deleteMsg(m) {
    if (!confirm(open.type === 'group' ? 'Delete this message for everyone?' : 'Delete this message for both of you?')) return;
    try {
      await api(open.type === 'group' ? `/api/groups/${open.id}/messages/${m.id}` : `/api/chat/${open.id}/messages/${m.id}`, { method: 'DELETE' });
      markDeleted([m.id], m.mine ? 'self' : 'owner');
    } catch (e) { P().toast(e.message); }
  }

  async function reportMsg(m) {
    const reason = prompt('Report this message to the admins. Why? (optional)');
    if (reason === null) return;
    try {
      await api(open.type === 'group' ? `/api/groups/${open.id}/messages/${m.id}/report` : `/api/chat/${open.id}/messages/${m.id}/report`, { method: 'POST', body: JSON.stringify({ reason }) });
      P().toast('Thanks. The admins will take a look.');
    } catch (e) { P().toast(e.message); }
  }

  // ---------------------------------------------------------------- open / send

  function openConvo(next) {
    open = next;
    lastMsgId = 0;
    firstMsgId = 0;
    groupInfo = null;
    people.clear();
    closeMenu();
    clearPending();
    $('chat-wrap').classList.toggle('in-convo', !!next);
    $('chat-empty').hidden = !!next;
    $('chat-convo').hidden = !next;
    $('chat-convo').classList.toggle('is-group', next?.type === 'group');
    clearInterval(msgTimer);
    if (!next) { renderSide(); return; }
    $('chat-msgs').replaceChildren();
    $('chat-input').maxLength = next.type === 'group' ? 1000 : 500;
    $('chat-input').placeholder = next.type === 'group' ? 'Message the group' : 'Message';
    renderHead();
    renderSide();
    if (next.type === 'group') loadGroupInfo();
    poll().then(() => { $('chat-msgs').scrollTop = $('chat-msgs').scrollHeight; window.WDAlerts?.check(); loadFriends(); });
    msgTimer = setInterval(poll, next.type === 'group' ? 2500 : 3000);
    if (matchMedia('(min-width: 641px)').matches) $('chat-input').focus();
  }

  $('chat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('chat-input').value.trim();
    const pic = pending;
    if ((!text && !pic) || !open || sending) return;
    sending = true;
    $('chat-input').value = '';
    clearPending();
    const url = open.type === 'dm' ? `/api/chat/${open.id}` : `/api/groups/${open.id}/messages`;
    const sendBtn = $('chat-form').querySelector('button[type=submit]');
    if (pic) sendBtn.textContent = 'Sending…';
    try {
      const { message } = await api(url, { method: 'POST', body: JSON.stringify({ body: text, image: pic ? pic.data : undefined }) });
      $('chat-msgs').querySelector('.chat-hint')?.remove();
      addMessages([message]);
    } catch (err) {
      $('chat-input').value = text;
      if (pic) setPending(pic);
      P().toast(err.message);
    } finally {
      sending = false;
      sendBtn.textContent = 'Send';
    }
  });

  // ---------------------------------------------------------------- pictures: pick, paste or drop one, then send

  let pending = null;   // { data: data: URL, url: preview }
  let sending = false;
  const picInput = el('input', { type: 'file', accept: 'image/*', hidden: true });
  const attach = iconBtn('image', 'Send a picture', () => picInput.click(), 'chat-attach');
  const preview = el('div', { class: 'chat-pending', hidden: true });
  $('chat-form').prepend(attach, picInput);
  $('chat-form').before(preview);
  picInput.addEventListener('change', () => { const f = picInput.files[0]; picInput.value = ''; if (f) usePicture(f); });
  $('chat-input').addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    if (f) { e.preventDefault(); usePicture(f); }
  });
  $('chat-main').addEventListener('dragover', (e) => { if (open && [...e.dataTransfer.items].some((i) => i.type.startsWith('image/'))) { e.preventDefault(); $('chat-main').classList.add('drop'); } });
  $('chat-main').addEventListener('dragleave', (e) => { if (!e.relatedTarget || !$('chat-main').contains(e.relatedTarget)) $('chat-main').classList.remove('drop'); });
  $('chat-main').addEventListener('drop', (e) => {
    $('chat-main').classList.remove('drop');
    const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
    if (f && open) { e.preventDefault(); usePicture(f); }
  });

  function setPending(p) {
    pending = p;
    preview.hidden = false;
    preview.replaceChildren(el('img', { src: p.data, alt: '' }),
      el('span', { class: 'muted small', textContent: `Picture ready (${Math.round(p.bytes / 1024)} KB). Add a message or press Send.` }),
      el('button', { type: 'button', class: 'small', textContent: 'Remove', onclick: clearPending }));
    $('chat-input').focus();
  }
  function clearPending() { pending = null; preview.hidden = true; preview.replaceChildren(); }

  // Shrinks the picture so it sends quickly (and fits the server limit). Animated GIFs are sent as they are.
  async function usePicture(file) {
    if (!open) return;
    if (!file.type.startsWith('image/')) { P().toast('That file is not a picture.'); return; }
    try {
      if (file.type === 'image/gif' && file.size <= 1_400_000) {
        setPending({ data: await readAsDataUrl(file), bytes: file.size });
        return;
      }
      const url = URL.createObjectURL(file);
      let img;
      try { img = await loadImg(url); } finally { URL.revokeObjectURL(url); }
      const MAX = 1600;
      let scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
      let data = '';
      for (let tries = 0; tries < 6; tries++) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        if (file.type === 'image/jpeg') g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        data = c.toDataURL('image/webp', 0.82);
        if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', 0.82);
        if (data.length * 0.75 < 900_000) break;
        scale *= 0.75;
      }
      setPending({ data, bytes: Math.round(data.length * 0.75) });
    } catch { P().toast('That picture could not be opened.'); }
  }
  function loadImg(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  }
  function readAsDataUrl(file) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
  }

  // ---------------------------------------------------------------- groups: info, members, new group

  async function loadGroupInfo() {
    if (open?.type !== 'group') return;
    const id = open.id;
    try {
      const r = await api('/api/groups/' + id);
      if (!isOpen('group', id)) return;
      groupInfo = r;
      myId = r.me;
      for (const u of r.members) people.set(u.id, u);
      renderHead();
      if ($('group-dlg').open && $('group-dlg').dataset.mode === 'info') renderGroupInfo();
    } catch (e) {
      if (e.status === 403 || e.status === 404) { location.hash = '#chat'; P().toast(e.message); loadFriends(); }
    }
  }

  function openGroupInfo() {
    if (!groupInfo) return;
    $('group-dlg').dataset.mode = 'info';
    renderGroupInfo();
    if (!$('group-dlg').open) $('group-dlg').showModal();
  }

  function renderGroupInfo() {
    const { group, members } = groupInfo;
    const owner = group.ownerId === myId;
    const body = [];
    const nameRow = el('div', { class: 'gd-name' },
      el('h2', { textContent: group.name }),
      owner ? el('button', { type: 'button', class: 'small', textContent: 'Rename', onclick: rename }) : null);
    body.push(nameRow);
    body.push(el('p', { class: 'muted small', textContent: `${members.length} ${members.length === 1 ? 'person' : 'people'} · made ${new Date(group.createdAt * 1000).toLocaleDateString()}` }));
    body.push(el('button', { type: 'button', class: 'block gd-add', onclick: () => openPicker('add') }, svg(ICON.plus), 'Add people'));
    const list = el('div', { class: 'gd-members' }, ...members.map((u) => personRow(u,
      (u.id === group.ownerId ? 'Group owner · ' : '') + statusText(u),
      owner && u.id !== myId ? el('div', { class: 'pr-actions' }, el('button', { type: 'button', class: 'small danger', textContent: 'Remove', onclick: (e) => { e.stopPropagation(); removeMember(u); } })) : null,
      () => { $('group-dlg').close(); P().openCard(u.id); })));
    body.push(list);
    $('group-dlg-body').replaceChildren(...body);
    $('group-dlg-actions').replaceChildren(
      el('button', { type: 'button', class: 'danger', textContent: 'Leave group', onclick: leave }),
      owner ? el('button', { type: 'button', class: 'danger', textContent: 'Delete group', onclick: delGroup }) : null,
      el('div', { class: 'spacer' }),
      el('button', { type: 'button', textContent: 'Close', onclick: () => $('group-dlg').close() }));
  }

  async function rename() {
    const name = prompt('Group name', groupInfo.group.name);
    if (name === null || !name.trim()) return;
    try {
      await api('/api/groups/' + open.id, { method: 'PATCH', body: JSON.stringify({ name }) });
      await loadGroupInfo();
      loadFriends();
      poll();
    } catch (e) { P().toast(e.message); }
  }

  async function removeMember(u) {
    if (!confirm(`Remove ${u.name} from the group?`)) return;
    try {
      await api(`/api/groups/${open.id}/members/${u.id}`, { method: 'DELETE' });
      await loadGroupInfo();
      poll();
    } catch (e) { P().toast(e.message); }
  }

  async function leave() {
    if (!confirm(`Leave "${groupInfo.group.name}"? You'll need someone to add you again to come back.`)) return;
    try {
      await api(`/api/groups/${open.id}/members/${myId}`, { method: 'DELETE' });
      $('group-dlg').close();
      P().toast('You left the group');
      location.hash = '#chat';
      loadFriends();
    } catch (e) { P().toast(e.message); }
  }

  async function delGroup() {
    if (!confirm(`Delete "${groupInfo.group.name}" and all of its messages for everyone? This can't be undone.`)) return;
    try {
      await api('/api/groups/' + open.id, { method: 'DELETE' });
      $('group-dlg').close();
      P().toast('Group deleted');
      location.hash = '#chat';
      loadFriends();
    } catch (e) { P().toast(e.message); }
  }

  // Friend picker: making a new group, or adding people to the open one.
  function openPicker(mode) {
    const dlg = $('group-dlg');
    dlg.dataset.mode = mode;
    const inGroup = new Set(mode === 'add' && groupInfo ? groupInfo.members.map((m) => m.id) : []);
    const picked = new Set();
    const nameIn = el('input', { id: 'gp-name', maxLength: 40, placeholder: 'Group name (optional)', autocomplete: 'off' });
    const filter = el('input', { type: 'search', placeholder: 'Search friends', autocomplete: 'off', spellcheck: false });
    const list = el('div', { class: 'gd-pick' });
    const go = el('button', { type: 'button', class: 'primary', disabled: true });
    const label = () => {
      go.textContent = mode === 'new' ? (picked.size ? `Make group (${picked.size + 1})` : 'Make group') : (picked.size ? `Add ${picked.size}` : 'Add');
      go.disabled = !picked.size;
    };
    const draw = () => {
      const q = filter.value.trim().toLowerCase();
      const friends = data.friends.filter((u) => !q || u.name.toLowerCase().includes(q) || (u.username || '').toLowerCase().includes(q));
      list.replaceChildren(...(friends.length ? friends.map((u) => {
        const already = inGroup.has(u.id);
        const box = el('input', { type: 'checkbox', checked: already || picked.has(u.id), disabled: already });
        return el('label', { class: 'gd-pick-row' + (already ? ' already' : '') },
          box, P().avatar(u, 34, true),
          el('div', { class: 'pr-text' }, P().nameLine(u), el('div', { class: 'pr-sub muted', textContent: already ? 'Already in the group' : statusText(u) })),
          // change handler
          (box.addEventListener('change', () => { box.checked ? picked.add(u.id) : picked.delete(u.id); label(); }), null));
      }) : [el('p', { class: 'muted small', textContent: data.friends.length ? 'No friends with that name.' : 'You need friends to make a group. Find people in the search box on the Chat tab first.' })]));
    };
    filter.addEventListener('input', draw);
    go.addEventListener('click', async () => {
      go.disabled = true;
      try {
        if (mode === 'new') {
          const { id } = await api('/api/groups', { method: 'POST', body: JSON.stringify({ name: nameIn.value, members: [...picked] }) });
          dlg.close();
          await loadFriends();
          location.hash = '#chat/g' + id;
        } else {
          await api(`/api/groups/${open.id}/members`, { method: 'POST', body: JSON.stringify({ ids: [...picked] }) });
          await loadGroupInfo();
          poll();
          openGroupInfo();
        }
      } catch (e) { P().toast(e.message); label(); }
    });
    $('group-dlg-body').replaceChildren(
      el('h2', { textContent: mode === 'new' ? 'New group chat' : 'Add people' }),
      mode === 'new' ? nameIn : null,
      el('div', { class: 'search gd-filter' }, svg('<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'), filter),
      list);
    $('group-dlg-actions').replaceChildren(
      el('button', { type: 'button', textContent: mode === 'new' ? 'Cancel' : 'Back', onclick: () => (mode === 'new' ? dlg.close() : openGroupInfo()) }),
      go);
    label();
    draw();
    if (!dlg.open) dlg.showModal();
    (mode === 'new' ? nameIn : filter).focus();
  }

  $('new-group').addEventListener('click', () => openPicker('new'));

  // ---------------------------------------------------------------- public

  function fromHash() {
    const h = location.hash.replace(/^#chat\/?/, '');
    if (/^g\d+$/.test(h)) return { type: 'group', id: Number(h.slice(1)) };
    if (/^\d+$/.test(h)) return { type: 'dm', id: Number(h) };
    return null;
  }

  async function show() {
    active = true;
    await loadFriends();
    let next = fromHash();
    if (next?.type === 'dm' && !data.friends.some((f) => f.id === next.id)) next = null;
    if (next?.type === 'group' && !groups.some((g) => g.id === next.id)) {
      P().toast("You're not in that group chat.");
      next = null;
    }
    if (!next || !open || next.type !== open.type || next.id !== open.id) openConvo(next);
    clearInterval(listTimer);
    listTimer = setInterval(() => { if (document.visibilityState === 'visible') loadFriends(); }, 15000);
  }

  function hide() {
    if (!active) return;
    active = false;
    open = null;
    closeMenu();
    if ($('group-dlg').open) $('group-dlg').close();
    clearInterval(msgTimer);
    clearInterval(listTimer);
  }

  window.WDChat = { show, hide, refresh: () => { if (active) loadFriends(); } };
})();
