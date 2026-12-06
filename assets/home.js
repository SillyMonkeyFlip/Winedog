(() => {
  const API = window.WINEDOG_API;
  const KEY = 'winedog_token';
  const $ = (id) => document.getElementById(id);
  let clockTimer = null;

  // Some phones block site storage (private browsing, "block all cookies").
  // Fall back to remembering the sign-in for this visit only, instead of failing.
  const memory = {};
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return memory[k] ?? null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { memory[k] = v; } },
    remove(k) { try { localStorage.removeItem(k); } catch {} delete memory[k]; },
  };

  async function api(path, opts = {}) {
    const token = store.get(KEY);
    let res;
    try {
      res = await fetch(API + path, {
        ...opts,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
      });
    } catch (e) {
      throw Object.assign(new Error('network'), { network: true });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status });
    return data;
  }

  // Other tabs (requests, stats, game time) use the same signed-in connection.
  window.WDApi = api;

  function showLogin() {
    $('home').hidden = true;
    $('login').hidden = false;
    $('code').focus();
  }

  // Extras (greeting, clock, games, intro) must never stop someone from getting in.
  const safely = (fn) => { try { fn(); } catch (e) { console.error(e); } };

  // Time on the site, saved to the account for the Profile page and level.
  const site = { unsent: 0, last: 0, timer: null, flusher: null };
  function siteTick() {
    const now = Date.now();
    if (site.last && document.visibilityState === 'visible') site.unsent += Math.min(now - site.last, 20000) / 1000;
    site.last = now;
  }
  function siteFlush(keepalive = false) {
    if (!site.timer) return;
    siteTick();
    const secs = Math.min(120, Math.floor(site.unsent));
    if (secs < 1) return;
    site.unsent -= secs;
    api('/api/stats/site', { method: 'POST', body: JSON.stringify({ seconds: secs }), keepalive }).catch(() => {});
  }
  function siteStart() {
    siteStop();
    window.WDAlerts?.stop();
    window.WDChat?.hide();
    site.unsent = 0;
    site.last = Date.now();
    site.timer = setInterval(siteTick, 5000);
    site.flusher = setInterval(() => siteFlush(), 60000);
    // Shows as online to friends right away.
    api('/api/stats/site', { method: 'POST', body: JSON.stringify({ seconds: 0 }) }).catch(() => {});
  }
  function siteStop() {
    if (!site.timer) return;
    siteFlush();
    clearInterval(site.timer);
    clearInterval(site.flusher);
    site.timer = null;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') siteFlush(true);
    else site.last = Date.now();
  });
  window.addEventListener('pagehide', () => siteFlush(true));

  function showHome(data) {
    $('login').hidden = true;
    $('home-content').innerHTML = data.home; // HTML from our own Worker
    window.WDAccount = data.account || null; // specialGames decides whether Special games show (games.js)
    $('home').hidden = false;
    safely(() => showGreeting(data.account));
    safely(startClock);
    // If sign-in finished before games.js loaded, start the tabs once the page has loaded.
    safely(() => (window.WineDogGames ? window.WineDogGames.start() : addEventListener('DOMContentLoaded', () => window.WineDogGames?.start(), { once: true })));
    safely(siteStart);
    safely(() => window.WDShop?.start()); // points for time on the site (shop.js)
    safely(() => window.WDAlerts?.start());
    loadBuddy(data.account).catch((e) => console.error(e));
  }

  // Extras the server sends only to accounts that are allowed them. The code is not in
  // these public files: the Worker checks the account first.
  async function loadBuddy(account) {
    if (!account?.buddy || window.WDBuddy) return;
    const data = await api('/api/buddy');
    window.WDBuddyBoot = { ...data, api };
    const s = document.createElement('script');
    s.textContent = data.code + '\n//# sourceURL=wd-buddy.js';
    document.body.append(s);
    s.remove();
  }

  function errorText(e, fallback) {
    if (e.network) return 'Could not reach the server. Check your connection, or this network may block it.';
    if (e.status) return e.message;
    return `${fallback} (${e.message || e})`;
  }

  // "Good evening, Sam" above the clock. Uses the name from the dev panel,
  // or the start of the email if no name was set.
  let greetName = '';
  function showGreeting(account) {
    const a = account || {};
    greetName = (a.displayName || '').trim() || (a.name || '').trim() || String(a.email || '').split('@')[0];
    const wrap = document.querySelector('#home-content .clock-wrap');
    if (!wrap) return;
    let g = $('greeting');
    if (!g) {
      g = document.createElement('div');
      g.id = 'greeting';
      g.className = 'greeting';
      wrap.prepend(g);
    }
    updateGreeting();
  }
  function updateGreeting() {
    const g = $('greeting');
    if (!g) return;
    const h = new Date().getHours();
    const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Good night';
    g.textContent = greetName ? `${part}, ${greetName}` : part; // textContent, so names can't inject HTML
  }

  function startClock() {
    clearInterval(clockTimer);
    const c = $('clock');
    const d = $('date');
    if (!c) return;
    const tick = () => {
      const now = new Date();
      const set = window.WDSettings ? window.WDSettings.get() : {};
      const opts = { hour: '2-digit', minute: '2-digit', hour12: !set.clock24 };
      if (set.clockSeconds !== false) opts.second = '2-digit';
      c.textContent = now.toLocaleTimeString([], opts);
      if (now.getSeconds() === 0) updateGreeting();
      if (d) d.textContent = now.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).toUpperCase();
    };
    tick();
    clockTimer = setInterval(tick, 1000);
  }

  // Intro animation. Setting "intro": "login" (default), "open" (every visit) or "off".
  function intro(reason) {
    const mode = (window.WDSettings?.get().intro) || 'login';
    if (mode === 'off' || !window.WDSplash) return;
    if (reason === 'open') {
      if (mode !== 'open' || sessionStorage.getItem('wd_intro_seen')) return;
    }
    sessionStorage.setItem('wd_intro_seen', '1');
    window.WDSplash.play();
  }

  async function boot() {
    if (!store.get(KEY)) return showLogin();
    try {
      const data = await api('/api/me');
      safely(() => intro('open'));
      showHome(data);
    } catch (e) {
      if (e.status === 401) store.remove(KEY);
      showLogin();
      if (e.status !== 401) $('login-error').textContent = errorText(e, 'Something went wrong');
    }
  }

  $('login-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('login-btn');
    $('login-error').textContent = '';
    btn.disabled = true;
    try {
      const r = await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({ code: $('code').value }),
      });
      store.set(KEY, r.token);
      $('code').value = '';
      const data = await api('/api/me');
      safely(() => intro('login'));
      showHome(data);
    } catch (e) {
      $('login-error').textContent = errorText(e, 'Something went wrong signing in');
    } finally {
      btn.disabled = false;
    }
  });

  $('logout').addEventListener('click', async () => {
    siteStop();
    window.WDShop?.stop();
    try { await api('/api/logout', { method: 'POST' }); } catch {}
    store.remove(KEY);
    clearInterval(clockTimer);
    window.WineDogGames?.stop();
    window.WDBuddy?.destroy();
    $('home-content').innerHTML = '';
    showLogin();
  });

  boot();
})();
