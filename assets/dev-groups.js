// Dev panel: group chat moderation. Reported messages, every group, and one group's full log.
(() => {
  const $ = (id) => document.getElementById(id);
  const D = () => window.WDDev;
  let tab = 'reports';
  let data = { groups: [], reports: [] };
  let openGroup = null;

  const nameOf = (name, display, email, id) => (display || name || email || (id ? 'Account #' + id : 'Deleted account'));

  async function load() {
    try {
      data = await D().api('/api/admin/groups');
      render();
      if (openGroup && $('gc-dlg').open) loadGroup(openGroup);
    } catch (e) {
      $('gc-list').replaceChildren(D().el('p', { class: 'error', textContent: e.message }));
    }
  }

  function render() {
    const { el, when, full } = D();
    document.querySelectorAll('#gc-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.v === tab));
    $('gc-count').textContent = `Group chats (${data.groups.length})` + (data.reports.length ? ` · ${data.reports.length} reported` : '');
    $('gc-tabs').querySelector('[data-v="reports"]').textContent = data.reports.length ? `Reports (${data.reports.length})` : 'Reports';
    $('gc-search-box').hidden = tab !== 'groups';
    let items = [];
    if (tab === 'reports') {
      items = data.reports.map((r) => {
        const from = nameOf(r.from_name, r.from_display, r.from_email, r.from_id);
        const to = r.dm ? D().accounts().find((x) => x.id === r.to_id) : null;
        const where = r.dm ? `a direct message to ${to ? nameOf(to.name, to.display_name, to.email, to.id) : 'someone'}` : `"${r.group_name || 'a deleted group'}"`;
        const muted = D().muteText(r.from_muted);
        const pic = r.image && r.deleted_by !== 'admin' ? el('a', { href: window.WINEDOG_API + '/api/chat-img/' + encodeURIComponent(r.image), target: '_blank', rel: 'noopener' },
          el('img', { class: 'gc-pic', src: window.WINEDOG_API + '/api/chat-img/' + encodeURIComponent(r.image), alt: 'Reported picture' })) : null;
        return el('div', { class: 'gc-item gc-report' },
          el('div', { class: 'gc-main' },
            el('div', { class: 'gc-title' },
              el('span', { textContent: `${from} in ${where}` }),
              r.deleted_by ? el('span', { class: 'tag off', textContent: 'Deleted' }) : null,
              muted ? el('span', { class: 'tag muted-tag', textContent: 'Muted' }) : null),
            pic,
            r.body || !pic ? el('div', { class: 'gc-quote', textContent: r.body ?? '(message is gone)' }) : null,
            el('div', { class: 'gc-meta muted', textContent: `Reported by ${nameOf(r.by_name, r.by_display)} · ${when(r.created_at)}` + (r.reason ? ` · "${r.reason}"` : ''), title: full(r.created_at) }),
            el('div', { class: 'gc-actions' },
              r.deleted_by !== 'admin' && r.body != null ? el('button', { class: 'small danger', textContent: r.deleted_by ? 'Remove for good' : 'Delete message', onclick: () => delMsg(r.message_id, r.dm) }) : null,
              r.from_id ? el('button', { class: 'small', textContent: muted ? 'Mute settings' : `Mute ${from}`, onclick: () => muteDialog(r.from_id) }) : null,
              r.group_name ? el('button', { class: 'small', textContent: 'Open group', onclick: () => loadGroup(r.group_id) }) : null,
              el('button', { class: 'small', textContent: 'Dismiss report', onclick: () => resolve(r.id) }))));
      });
      $('gc-empty').textContent = 'No reported messages. When someone reports a chat message or picture, it shows here. Reported messages are kept until you delete them or dismiss the report; other messages disappear after 24 hours.';
    } else {
      const q = $('gc-search').value.trim().toLowerCase();
      const list = data.groups.filter((g) => !q || g.name.toLowerCase().includes(q)
        || nameOf(g.owner_name, g.owner_display, g.owner_email).toLowerCase().includes(q));
      items = list.map((g) => el('div', { class: 'gc-item' },
        el('div', { class: 'gc-main' },
          el('div', { class: 'gc-title' },
            el('span', { textContent: g.name }),
            g.open_reports ? el('span', { class: 'tag off', textContent: `${g.open_reports} reported` }) : null),
          el('div', { class: 'gc-meta muted', textContent: `Owner ${nameOf(g.owner_name, g.owner_display, g.owner_email, g.owner_id)} · ${g.member_count} people · ${g.message_count} messages · last active ${when(g.last_msg_at)}` })),
        el('button', { class: 'small', textContent: 'Open', onclick: () => loadGroup(g.id) })));
      $('gc-empty').textContent = data.groups.length ? 'No groups match.' : 'No group chats yet.';
    }
    $('gc-list').replaceChildren(...items);
    $('gc-empty').hidden = items.length > 0;
  }

  async function loadGroup(id) {
    const { el, api, toast, full } = D();
    openGroup = id;
    try {
      const r = await api('/api/admin/groups/' + id);
      $('gc-title').textContent = r.group.name;
      $('gc-sub').textContent = `${r.members.length} people · made ${full(r.group.created_at)}`;
      $('gc-members').replaceChildren(...r.members.map((m) => {
        const muted = D().muteText(m.chat_muted_until);
        return el('span', { class: 'gc-member' },
          el('button', { class: 'name-link', textContent: nameOf(m.name, m.display_name, m.email, m.id) + (m.id === r.group.owner_id ? ' (owner)' : ''), title: m.email, onclick: () => { $('gc-dlg').close(); D().openDetails(m.id); } }),
          muted ? el('span', { class: 'tag muted-tag', textContent: 'Muted' }) : null,
          el('button', { class: 'small', textContent: muted ? 'Unmute' : 'Mute', onclick: () => muteDialog(m.id) }),
          el('button', { class: 'small danger', textContent: 'Remove', onclick: () => removeMember(id, m) }));
      }));
      const log = $('gc-log');
      log.replaceChildren(...(r.messages.length ? r.messages.map((m) => {
        if (m.system) return el('div', { class: 'gc-line sys' }, el('div', { textContent: m.body }), el('span', { class: 't', textContent: full(m.created_at) }));
        return el('div', { class: 'gc-line' + (m.deleted_by ? ' gone' : '') + (m.reports ? ' reported' : '') },
          el('div', {},
            el('span', { class: 'who', textContent: nameOf(m.from_name, m.from_display, m.from_email, m.from_id) }),
            m.image && !m.deleted_by ? el('a', { href: window.WINEDOG_API + '/api/chat-img/' + encodeURIComponent(m.image), target: '_blank', rel: 'noopener' },
              el('img', { class: 'gc-pic small', src: window.WINEDOG_API + '/api/chat-img/' + encodeURIComponent(m.image), alt: 'Picture' })) : null,
            el('span', { class: 'txt', textContent: m.body }),
            el('span', { class: 't', textContent: full(m.created_at) + (m.deleted_by ? ` · deleted (${m.deleted_by})` : '') + (m.reports ? ` · reported ${m.reports}×` : '') })),
          m.deleted_by ? el('span') : el('button', { class: 'small danger', textContent: 'Delete', onclick: () => delMsg(m.id) }));
      }) : [el('p', { class: 'muted', textContent: 'No messages yet.' })]));
      if (!$('gc-dlg').open) $('gc-dlg').showModal();
      log.scrollTop = log.scrollHeight;
    } catch (e) { toast(e.message); }
  }

  async function delMsg(id, dm = false) {
    if (!confirm(dm ? 'Delete this message? Both people will see "Removed by an admin".' : 'Delete this message? Everyone in the group will see "Removed by an admin".')) return;
    try { await D().api((dm ? '/api/admin/dm-messages/' : '/api/admin/group-messages/') + id, { method: 'DELETE' }); D().toast('Message deleted'); load(); } catch (e) { D().toast(e.message); }
  }

  async function resolve(id) {
    try { await D().api(`/api/admin/group-reports/${id}/resolve`, { method: 'POST' }); load(); } catch (e) { D().toast(e.message); }
  }

  async function removeMember(groupId, m) {
    if (!confirm(`Remove ${nameOf(m.name, m.display_name, m.email)} from this group?`)) return;
    try { await D().api(`/api/admin/groups/${groupId}/members/${m.id}`, { method: 'DELETE' }); D().toast('Removed'); load(); } catch (e) { D().toast(e.message); }
  }

  // Mute or unmute someone, using the same control as the account details.
  function muteDialog(id) {
    const a = D().accounts().find((x) => x.id === id);
    if (!a) { D().toast('Account not found'); return; }
    if ($('gc-dlg').open) $('gc-dlg').close();
    D().openDetails(id);
    setTimeout(() => document.querySelector('#d-body .muted-tag, #d-body select')?.scrollIntoView({ block: 'center' }), 50);
  }

  $('gc-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    tab = b.dataset.v;
    render();
  });
  $('gc-search').addEventListener('input', render);
  $('gc-reload').addEventListener('click', () => loadGroup(openGroup));
  $('gc-close').addEventListener('click', () => { $('gc-dlg').close(); openGroup = null; });
  $('gc-delete').addEventListener('click', async () => {
    const g = data.groups.find((x) => x.id === openGroup);
    if (!confirm(`Delete "${g ? g.name : 'this group'}" and all its messages for everyone? This can't be undone.`)) return;
    try {
      await D().api('/api/admin/groups/' + openGroup, { method: 'DELETE' });
      $('gc-dlg').close();
      openGroup = null;
      D().toast('Group deleted');
      load();
    } catch (e) { D().toast(e.message); }
  });

  window.WDDevGroups = { load };
})();
