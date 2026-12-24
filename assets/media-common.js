// Shared helpers for the Weather, Radio and Music tabs:
// - adds a tab to the side rail and a view the router in games.js knows about (window.WDExtraViews)
// - loads Leaflet (the map library) once, from cdn.jsdelivr.net, which sw.js can send through the Worker
// - makes sure only one of Radio / Music / Videos plays sound at a time
(() => {
  const ICONS = {
    weather: '<svg viewBox="0 0 24 24"><path d="M7 18h10a4 4 0 0 0 .6-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 18z"/><path d="M9 21l1-1.5M13 21l1-1.5"/></svg>',
    radio: '<svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="12" rx="3"/><path d="M7 8 17 3.5"/><circle cx="15.5" cy="14" r="2.5"/><path d="M6.5 12.5h3M6.5 15.5h3"/></svg>',
    music: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>',
  };

  // Adds a rail tab (after `after`, or before Requests) and an empty view. Returns the view element.
  function addTab({ id, label, after, icon }) {
    const rail = document.querySelector('.rail');
    let link = rail.querySelector(`.tab[data-tab="${id}"]`);
    if (!link) {
      link = document.createElement('a');
      link.className = 'tab';
      link.href = '#' + id;
      link.dataset.tab = id;
      link.innerHTML = `${icon || ICONS[id] || ''}<span>${label}</span>`;
      const prev = after && rail.querySelector(`.tab[data-tab="${after}"]`);
      if (prev) prev.after(link);
      else (rail.querySelector('.tab[data-tab="requests"]') || rail.querySelector('.rail-spacer')).before(link);
    }
    let view = document.getElementById('view-' + id);
    if (!view) {
      view = document.createElement('main');
      view.className = 'view';
      view.id = 'view-' + id;
      view.dataset.extra = '';
      view.dataset.tab = id;
      view.hidden = true;
      const anchor = document.getElementById('view-player') || document.getElementById('view-settings');
      anchor.before(view);
    }
    return view;
  }

  function register(id, handlers) {
    window.WDExtraViews = window.WDExtraViews || {};
    window.WDExtraViews[id] = { id: 'view-' + id, ...handlers };
  }

  let leaflet = null;
  function loadLeaflet() {
    if (window.L?.map) return Promise.resolve(window.L);
    if (leaflet) return leaflet;
    const base = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/';
    leaflet = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = base + 'leaflet.css';
      document.head.append(css);
      const s = document.createElement('script');
      s.src = base + 'leaflet.js';
      s.onload = () => resolve(window.L);
      s.onerror = () => { leaflet = null; reject(new Error("The map couldn't load. Check your connection.")); };
      document.head.append(s);
    });
    return leaflet;
  }

  // Map tiles that follow the site theme (dark or light).
  // CARTO's tiles need a key, which is kept on Cloudflare as the Worker secret CARTO_KEY, so the
  // tiles come through the Worker (/api/music/tiles). If the Worker can't send them, the map
  // switches to OpenStreetMap's own tiles (darkened with a CSS filter for the dark themes).
  function baseTiles(L) {
    const light = document.documentElement.dataset.theme === 'light';
    const osm = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';
    const fallback = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: osm, className: light ? '' : 'wd-dark-tiles',
    });
    if (!window.WINEDOG_API) return fallback();
    const carto = L.tileLayer(`${window.WINEDOG_API}/api/music/tiles/${light ? 'light' : 'dark'}/{z}/{x}/{y}{r}.png`, {
      maxZoom: 18, attribution: osm + ' &copy; <a href="https://carto.com/attributions" target="_blank">CARTO</a>',
    });
    let fails = 0, loaded = 0;
    carto.on('tileload', () => { loaded++; });
    carto.on('tileerror', () => {
      if (++fails < 3 || loaded || !carto._map) return;
      const map = carto._map;
      map.removeLayer(carto);
      fallback().addTo(map).bringToBack();
    });
    return carto;
  }

  // Only one thing plays sound at a time. Each player calls claimAudio('radio'|'music')
  // when it starts, and listens with onAudioClaim to stop itself when another one starts.
  function claimAudio(who) {
    if (who !== 'videos') window.WDVideos?.pause?.();
    window.dispatchEvent(new CustomEvent('wd-audio', { detail: who }));
  }
  function onAudioClaim(who, stop) {
    window.addEventListener('wd-audio', (e) => { if (e.detail !== who) stop(); });
  }
  // Lights up a little dot on the rail tab while something plays there.
  function setPlaying(id, on) {
    document.querySelector(`.rail .tab[data-tab="${id}"]`)?.classList.toggle('playing', !!on);
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  function toast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.hidden = true; }, 2600);
  }
  async function api(path) {
    const token = localStorage.getItem('winedog_token');
    const r = await fetch(window.WINEDOG_API + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  window.WDMedia = { addTab, register, loadLeaflet, baseTiles, claimAudio, onAudioClaim, setPlaying, esc, read, write, toast, api };
})();
