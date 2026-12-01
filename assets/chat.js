// Chat tab: find people, friend requests, friends list, and messages with friends.
(() => {
  const $ = (id) => document.getElementById(id);
  const api = (...a) => window.WDApi(...a);
  const P = () => window.WDPeople;
  const el = (...a) => window.WDPeople.el(...a);

  let data = { friends: [], incoming: [], outgoing: [] };
  let openId = null;
  let lastMsgId = 0;
  let msgTimer = null;
  let listTimer = null;
  let active = false;

  function time(sec) {
    const d = new Date(sec * 1000);
    const today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // ---------------------------------------------------------------- side: requests and friends

  async function loadFriends() {
    try {
      data = await api('/api/friends');
      renderSide();
    } catch (e) {
      $('friend-list').replaceChildren(el('p', { class: 'error', textContent: e.message }));
    }
  }

  function personRow(u, sub, extra, onclick) {
    return el('div', { class: 'person-row' + (u.id === openId ? ' on' : ''), onclick },
      P().avatar(u, 40, true),
      el('div', { class: 'pr-text' }, P().nameLine(u), el('div', { class: 'pr-sub muted', textContent: sub })),
      extra);
  }

  function statusText(u) {
    return u.playing ? 'Playing ' + u.playing.name : u.online ? 'Online' : 'Offline';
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
    $('friend-empty').hidden = data.friends.length > 0;
    $('friend-list').replaceChildren(...data.friends.map((u) => personRow(u, statusText(u),
      u.unread && u.id !== openId ? el('b', { class: 'unread', textContent: String(u.unread) }) : null,
      () => { location.hash = '#chat/' + u.id; })));
    if (openId) renderHead();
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

  // ---------------------------------------------------------------- conversation

  function renderHead() {
    const u = data.friends.find((f) => f.id === openId);
    if (!u) return;
    const back = el('button', { type: 'button', class: 'iconbtn chat-back', title: 'Back', onclick: () => { location.hash = '#chat'; } });
    back.innerHTML = '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>';
    $('chat-head').replaceChildren(
      back,
      el('button', { type: 'button', class: 'chat-who', onclick: () => P().openCard(u.id) },
        P().avatar(u, 36, true),
        el('div', {}, P().nameLine(u, true), el('div', { class: 'pr-sub muted', textContent: statusText(u) }))),
    );
  }

  function addMessages(list) {
    const box = $('chat-msgs');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    for (const m of list) {
      if (m.id <= lastMsgId) continue;
      lastMsgId = m.id;
      box.append(el('div', { class: 'msg' + (m.mine ? ' mine' : '') },
        el('div', { class: 'bubble', textContent: m.body }),
        el('div', { class: 'msg-time muted', textContent: time(m.at) })));
    }
    if (atBottom || list.some((m) => m.mine)) box.scrollTop = box.scrollHeight;
  }

  async function poll() {
    if (!openId || document.visibilityState !== 'visible') return;
    const id = openId;
    try {
      const { messages } = await api(`/api/chat/${id}?after=${lastMsgId}`);
      if (id !== openId) return;
      if (!lastMsgId && !messages.length) {
        $('chat-msgs').replaceChildren(el('p', { class: 'muted small chat-hint', textContent: 'Say hi! Messages are only seen by the two of you.' }));
      }
      if (messages.length) $('chat-msgs').querySelector('.chat-hint')?.remove();
      addMessages(messages);
    } catch (e) {
      if (e.status === 403) { location.hash = '#chat'; P().toast(e.message); }
    }
  }

  function openConvo(id) {
    openId = id;
    lastMsgId = 0;
    $('chat-wrap').classList.toggle('in-convo', !!id);
    $('chat-empty').hidden = !!id;
    $('chat-convo').hidden = !id;
    clearInterval(msgTimer);
    if (!id) { renderSide(); return; }
    $('chat-msgs').replaceChildren();
    renderHead();
    renderSide();
    poll().then(() => { $('chat-msgs').scrollTop = $('chat-msgs').scrollHeight; window.WDAlerts?.check(); });
    msgTimer = setInterval(poll, 3000);
    if (matchMedia('(min-width: 641px)').matches) $('chat-input').focus();
  }

  $('chat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('chat-input').value.trim();
    if (!text || !openId) return;
    $('chat-input').value = '';
    try {
      const { message } = await api(`/api/chat/${openId}`, { method: 'POST', body: JSON.stringify({ body: text }) });
      $('chat-msgs').querySelector('.chat-hint')?.remove();
      addMessages([message]);
    } catch (err) {
      $('chat-input').value = text;
      P().toast(err.message);
    }
  });

  // ---------------------------------------------------------------- public

  async function show(friendId) {
    active = true;
    await loadFriends();
    if (friendId && !data.friends.some((f) => f.id === friendId)) friendId = null;
    if (friendId !== openId || !friendId) openConvo(friendId);
    clearInterval(listTimer);
    listTimer = setInterval(() => { if (document.visibilityState === 'visible') loadFriends(); }, 15000);
  }

  function hide() {
    if (!active) return;
    active = false;
    openId = null;
    clearInterval(msgTimer);
    clearInterval(listTimer);
  }

  window.WDChat = { show, hide, refresh: () => { if (active) loadFriends(); } };
})();
