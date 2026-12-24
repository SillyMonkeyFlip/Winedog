// WineDog party games (Games tab: Grapevine, Sniff It Out): the small helpers that the Draw tab
// normally provides, for pages that run on their own inside the Games player.
// Load after /assets/config.js and before /assets/draw/live.js.
(() => {
  const W = (window.WDDraw = window.WDDraw || {});

  const token = () => { try { return localStorage.getItem('winedog_token') || ''; } catch { return ''; } };

  // Same shape as the site's WDApi: JSON in, JSON out, throws Error(message).
  if (!window.WDApi) {
    window.WDApi = async (path, opts = {}) => {
      let res;
      try {
        res = await fetch(String(window.WINEDOG_API || '') + path, {
          ...opts,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token(), ...(opts.headers || {}) },
        });
      } catch { throw new Error('network'); }
      let data = {};
      try { data = await res.json(); } catch {}
      if (res.status === 401) throw new Error('Sign in to WineDog first, then open this game again.');
      if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
      return data;
    };
  }
  W.signedIn = () => !!token();

  // Toasts
  W.toast = (msg) => {
    let t = document.getElementById('pt-toast');
    if (!t) { t = document.createElement('div'); t.id = 'pt-toast'; t.className = 'pt-toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(W.toast.timer);
    W.toast.timer = setTimeout(() => t.classList.remove('on'), 2600);
  };

  // A yes/no box. Resolves true or false.
  let open = 0;
  W.dialogOpen = () => open > 0;
  W.confirm = (title, text, ok = 'OK') => new Promise((resolve) => {
    open++;
    const wrap = document.createElement('div');
    wrap.className = 'pt-modal';
    wrap.innerHTML = '<div class="pt-modal-card" role="dialog" aria-modal="true"><h3></h3><p></p><div class="pt-modal-row"><button type="button" class="pt-btn ghost" data-v="0">Cancel</button><button type="button" class="pt-btn" data-v="1"></button></div></div>';
    wrap.querySelector('h3').textContent = title;
    wrap.querySelector('p').textContent = text;
    wrap.querySelector('[data-v="1"]').textContent = ok;
    const done = (v) => { open--; wrap.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
    wrap.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) done(b.dataset.v === '1'); else if (e.target === wrap) done(false); });
    document.addEventListener('keydown', key, true);
    document.body.append(wrap);
    wrap.querySelector('[data-v="1"]').focus();
  });

  W.download = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  // Shown instead of the game when nobody is signed in on this browser.
  W.needSignIn = (root, title) => {
    root.innerHTML = '<div class="pt-center"><div class="pt-card pt-signin"><h2></h2><p>Sign in to WineDog first, then open this game again.</p><a class="pt-btn" href="/1/" target="_top">Go to sign in</a></div></div>';
    root.querySelector('h2').textContent = title;
  };
})();
