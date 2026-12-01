// Game requests tab: ask for games and vote on what others asked for.
(() => {
  const $ = (id) => document.getElementById(id);
  const api = (...a) => window.WDApi(...a);
  let list = [];
  let filter = 'open';
  let loaded = false;

  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e[k] = v;
    }
    for (const c of children) if (c != null) e.append(c);
    return e;
  }

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3000);
  }

  function ago(sec) {
    const d = Date.now() / 1000 - sec;
    if (d < 60) return 'Just now';
    if (d < 3600) return Math.floor(d / 60) + ' min ago';
    if (d < 86400) return Math.floor(d / 3600) + ' hr ago';
    if (d < 86400 * 30) return Math.floor(d / 86400) + ' days ago';
    return new Date(sec * 1000).toLocaleDateString();
  }

  const STATUS = { open: 'Open', added: 'Added', declined: 'Not adding' };

  function render() {
    document.querySelectorAll('#req-filter button').forEach((b) => b.classList.toggle('on', b.dataset.v === filter));
    const shown = list.filter((r) => filter === 'all' || (filter === 'mine' ? r.mine || r.voted : r.status === filter));
    $('req-status').textContent = shown.length ? '' : filter === 'open' ? 'No open requests yet. Be the first!' : 'Nothing here yet.';
    $('req-list').replaceChildren(...shown.map((r) => {
      const voteBtn = el('button', {
        type: 'button',
        class: 'req-vote' + (r.voted ? ' on' : ''),
        title: r.voted ? 'Remove your vote' : 'Vote for this game',
        disabled: r.status !== 'open' && !r.voted,
        onclick: () => toggleVote(r),
      }, el('span', { class: 'arrow', textContent: '▲' }), el('span', { textContent: String(r.votes) }));
      return el('div', { class: 'req-item' },
        voteBtn,
        el('div', { class: 'req-body' },
          el('div', { class: 'req-title' },
            el('span', { textContent: r.title }),
            r.status !== 'open' ? el('span', { class: 'tag ' + r.status, textContent: STATUS[r.status] || r.status }) : null,
          ),
          r.details ? el('div', { class: 'req-details', textContent: r.details }) : null,
          el('div', { class: 'req-meta muted' },
            (r.mine ? 'Your request · ' : '') + ago(r.created_at),
            r.mine ? el('button', { type: 'button', class: 'linkbtn', textContent: 'Remove', onclick: () => removeOwn(r) }) : null,
          ),
        ),
      );
    }));
  }

  async function load() {
    $('req-status').textContent = loaded ? '' : 'Loading…';
    try {
      list = (await api('/api/requests')).requests;
      loaded = true;
      render();
    } catch (e) {
      $('req-status').textContent = e.message || 'Could not load requests.';
    }
  }

  async function toggleVote(r) {
    const on = !r.voted;
    r.voted = on; r.votes += on ? 1 : -1; render(); // show it right away
    try {
      await api(`/api/requests/${r.id}/vote`, { method: on ? 'POST' : 'DELETE' });
    } catch (e) {
      toast(e.message);
      load();
    }
  }

  async function removeOwn(r) {
    if (!confirm(`Remove your request for "${r.title}"? Its votes go too.`)) return;
    try {
      await api(`/api/requests/${r.id}`, { method: 'DELETE' });
      toast('Request removed');
      load();
    } catch (e) { toast(e.message); }
  }

  $('req-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('req-error').textContent = '';
    $('req-send').disabled = true;
    try {
      const r = await api('/api/requests', {
        method: 'POST',
        body: JSON.stringify({ title: $('req-title').value, details: $('req-details').value }),
      });
      ev.target.reset();
      toast(r.existed ? 'Someone already asked for that one, so your vote was added to it.' : 'Request sent!');
      filter = 'open';
      await load();
    } catch (e) {
      $('req-error').textContent = e.message;
    } finally {
      $('req-send').disabled = false;
    }
  });

  $('req-filter').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    filter = b.dataset.v;
    render();
  });

  window.WDRequests = { show: load };
})();
