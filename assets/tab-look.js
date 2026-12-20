// Device settings store + custom tab name/picture. Loaded in <head> so the tab changes right away.
(() => {
  const KEY = 'wd_settings';
  const DEFAULT_ICON = '/assets/favicon-32.png';
  let pageTitle = document.title || 'WineDog';

  const get = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };

  function applyTab() {
    const s = get();
    document.title = s.tabTitle || pageTitle;
    const href = s.tabIcon || DEFAULT_ICON;
    const links = document.querySelectorAll('link[rel~="icon"]');
    if (!links.length) {
      const l = document.createElement('link');
      l.rel = 'icon';
      document.head.append(l);
    }
    document.querySelectorAll('link[rel~="icon"]').forEach((l) => {
      l.href = href;
      if (s.tabIcon) l.removeAttribute('sizes'); else if (l.dataset.sizes) l.sizes = l.dataset.sizes;
    });
  }

  const THEME_COLORS = {
    midnight: '#0b0b0d', wine: '#140a0e', ocean: '#08111a', forest: '#0a120d',
    violet: '#100b18', ember: '#140d08', oled: '#000000', light: '#f4f4f6',
    sakura: '#170b12', aqua: '#071413', sunset: '#160a0c', cyber: '#05090a', slate: '#0c1016', coffee: '#120e0b',
    custom: '#0b0b0d',
  };

  // "Custom" theme: the whole page is tinted from one color the person picks (themeColor).
  const CUSTOM_VARS = ['--bg', '--panel', '--panel-2', '--line', '--text', '--muted', '--accent', '--accent-text', '--focus'];
  function customVars(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = Math.round(h * 60 + 360) % 360;
    const sat = d ? Math.min(30, Math.round((d / (1 - Math.abs(max + min - 1))) * 30)) : 0;
    const hsl = (s, l) => `hsl(${h} ${s}% ${l}%)`;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return {
      '--bg': hsl(sat, 6), '--panel': hsl(sat, 8.5), '--panel-2': hsl(sat, 12), '--line': hsl(sat, 18),
      '--text': hsl(Math.min(sat, 20), 93), '--muted': hsl(Math.min(sat, 14), 62),
      '--accent': hex, '--accent-text': lum > 0.55 ? '#0b0b0d' : '#ffffff', '--focus': hsl(sat + 10, 30),
    };
  }

  function applyTheme() {
    const s = get();
    const t = s.theme || 'midnight';
    const root = document.documentElement;
    root.dataset.theme = t;
    const custom = t === 'custom' && /^#[0-9a-f]{6}$/i.test(s.themeColor || '') ? customVars(s.themeColor) : null;
    for (const v of CUSTOM_VARS) {
      if (custom) root.style.setProperty(v, custom[v]);
      else root.style.removeProperty(v);
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = custom ? custom['--bg'] : THEME_COLORS[t] || THEME_COLORS.midnight;
  }

  window.WDSettings = {
    get,
    set(patch) {
      const s = { ...get(), ...patch };
      for (const k of Object.keys(s)) if (s[k] === null || s[k] === '') delete s[k];
      localStorage.setItem(KEY, JSON.stringify(s));
      applyTheme();
      applyTab();
      return s;
    },
    // Pages call this instead of setting document.title, so a custom tab name always wins.
    setTitle(t) { pageTitle = t; applyTab(); },
    applyTab,
    DEFAULT_ICON,
    THEMES: Object.keys(THEME_COLORS),
    customVars,
  };

  document.querySelectorAll('link[rel~="icon"]').forEach((l) => { if (l.sizes?.value) l.dataset.sizes = l.sizes.value; });
  applyTheme();
  applyTab();

  // Register the service worker early so the site can be installed as an app.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {}));
  }

  // Chrome offers installing only through this event; keep it for the Install button.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__wdInstallPrompt = e;
    window.dispatchEvent(new Event('wd-installable'));
  });
})();
