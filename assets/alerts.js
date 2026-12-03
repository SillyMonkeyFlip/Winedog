// Alerts: notification badges, pop-ups, the Alerts tab, and important admin messages.
(() => {
  const $ = (id) => document.getElementById(id);
  const api = (...a) => window.WDApi(...a);
  const el = (...a) => window.WDPeople.el(...a);
  const SEEN_KEY = 'wd_alert_seen';
  const ICON = { friend: '👋', chat: '💬', request: '🎮', admin: '📣', call: '📞' };

  let timer = null;
  let running = false;
  let viewing = false;

  const seen = () => Number(localStorage.getItem(SEEN_KEY)) || 0;
  const setSeen = (id) => { try { localStorage.setItem(SEEN_KEY, String(id)); } catch {} };
  // Do not disturb (status "busy", set on the Profile tab) turns pop-ups off too.
  const popupsOn = () => window.WDSettings?.get().popups !== false && window.WDMyStatus !== 'busy';

  function ago(sec) {
    const d = Date.now() / 1000 - sec;
    if (d < 60) return 'Just now';
    if (d < 3600) return Math.floor(d / 60) + ' min ago';
    if (d < 86400) return Math.floor(d / 3600) + ' hr ago';
    return new Date(sec * 1000).toLocaleDateString();
  }

  function badge(id, n) {
    const b = $(id);
    b.hidden = !n;
    b.textContent = n > 99 ? '99+' : String(n);
  }

  function go(link) {
    if (link) location.hash = link;
  }

  // ---------------------------------------------------------------- pop-ups

  function popup(n) {
    const box = el('div', { class: 'popup' + (n.pinned ? ' important' : ''), onclick: () => { close(); go(n.link || '#alerts'); } },
      el('span', { class: 'popup-icon', textContent: ICON[n.kind] || '🔔' }),
      el('div', { class: 'popup-text' },
        el('div', { class: 'popup-title', textContent: (n.pinned ? 'Important: ' : '') + n.title }),
        n.body ? el('div', { class: 'popup-body', textContent: n.body }) : null),
      el('button', { type: 'button', class: 'popup-x', title: 'Close', textContent: '×', onclick: (e) => { e.stopPropagation(); close(); } }));
    function close() { box.classList.add('out'); setTimeout(() => box.remove(), 250); }
    $('popups').prepend(box);
    while ($('popups').children.length > 3) $('popups').lastChild.remove();
    if (!n.pinned) setTimeout(close, 7000);
  }

  // ---------------------------------------------------------------- important admin messages (can't be dismissed)

  function renderPinned(list) {
    const items = list.map((n) => el('div', { class: 'pinned' },
      el('span', { class: 'popup-icon', textContent: '📣' }),
      el('div', {},
        el('div', { class: 'pinned-title', textContent: n.title }),
        el('div', { class: 'pinned-body', textContent: n.body }),
        el('div', { class: 'pinned-meta', textContent: 'Important message from an admin · ' + ago(n.created_at) }))));
    $('pinned-home').replaceChildren(...items);
  }

  // ---------------------------------------------------------------- polling

  async function check() {
    if (!running) return;
    try {
      const p = await api('/api/pulse?after=' + seen());
      if (p.status) window.WDMyStatus = p.status;
      badge('chat-badge', p.unreadChat);
      badge('alerts-badge', p.unreadNotifications);
      renderPinned(p.pinned);
      if (!localStorage.getItem(SEEN_KEY)) {
        // First visit on this device: don't flood with old alerts.
        setSeen(p.latestId);
      } else if (p.latestId > seen()) {
        const onChat = (n) => n.kind === 'chat' && location.hash === n.link;
        for (const n of p.fresh.slice().reverse()) {
          if (onChat(n)) continue; // already looking at that chat
          if (popupsOn() || n.pinned) popup(n);
        }
        setSeen(p.latestId);
      }
      if (viewing && p.unreadNotifications) show();
    } catch (e) {
      if (e.status === 401) stop();
    }
  }

  function start() {
    running = true;
    window.WDCalls?.startRing();
    check();
    clearInterval(timer);
    timer = setInterval(() => { if (document.visibilityState === 'visible') check(); }, 20000);
  }
  function stop() {
    running = false;
    window.WDCalls?.stopRing();
    clearInterval(timer);
    $('pinned-home').replaceChildren();
    $('popups').replaceChildren();
    badge('chat-badge', 0);
    badge('alerts-badge', 0);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && running) check(); });

  // ---------------------------------------------------------------- Alerts tab

  async function show() {
    viewing = true;
    try {
      const { notifications } = await api('/api/notifications');
      const list = $('alerts-list');
      $('alerts-empty').hidden = notifications.length > 0;
      $('alerts-clear').hidden = !notifications.some((n) => !n.pinned);
      list.replaceChildren(...notifications.map((n) => {
        const item = el('div', { class: 'alert-item' + (n.read ? '' : ' unread') + (n.pinned ? ' important' : ''), onclick: () => go(n.link) },
          el('span', { class: 'popup-icon', textContent: ICON[n.kind] || '🔔' }),
          el('div', { class: 'alert-text' },
            el('div', { class: 'alert-title', textContent: n.title }),
            n.body ? el('div', { class: 'alert-body', textContent: n.body }) : null,
            el('div', { class: 'alert-meta muted', textContent: (n.pinned ? 'Important · from an admin · ' : '') + ago(n.created_at) })),
          n.pinned
            ? el('span', { class: 'alert-lock', title: "Important messages from admins can't be removed", textContent: '📌' })
            : el('button', { type: 'button', class: 'popup-x', title: 'Remove', textContent: '×', onclick: async (e) => {
              e.stopPropagation();
              try { await api('/api/notifications/' + n.id, { method: 'DELETE' }); item.remove(); } catch (err) { window.WDPeople.toast(err.message); }
            } }));
        if (n.link) item.classList.add('clickable');
        return item;
      }));
      if (notifications.some((n) => !n.read)) {
        await api('/api/notifications/read', { method: 'POST' });
        badge('alerts-badge', 0);
      }
    } catch (e) {
      $('alerts-list').replaceChildren(el('p', { class: 'error', textContent: e.message }));
    }
  }

  $('alerts-clear').addEventListener('click', async () => {
    try { await api('/api/notifications', { method: 'DELETE' }); show(); } catch (e) { window.WDPeople.toast(e.message); }
  });
  window.addEventListener('hashchange', () => { if (location.hash !== '#alerts') viewing = false; });

  window.WDAlerts = { start, stop, check, show };
})();
