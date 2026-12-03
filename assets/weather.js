// Weather tab: current weather with an animated sky, hourly and 7-day forecasts,
// and a live map with rain radar (RainViewer), a temperature layer and moving wind.
// Forecasts come from Open-Meteo (free, no key). Place names come from Open-Meteo's
// geocoding, and the name of a spot tapped on the map from BigDataCloud's free lookup.
(() => {
  const M = window.WDMedia;
  const { esc, read, write } = M;
  const LS = { place: 'wd_wx_place', saved: 'wd_wx_saved', unit: 'wd_wx_unit', layer: 'wd_wx_layer' };
  const view = M.addTab({ id: 'weather', label: 'Weather', after: 'maps' });

  // WMO weather codes -> words and a "kind" used for icons and the animated sky.
  const CODES = {
    0: ['Clear', 'clear'], 1: ['Mostly clear', 'clear'], 2: ['Partly cloudy', 'partly'], 3: ['Cloudy', 'cloudy'],
    45: ['Fog', 'fog'], 48: ['Freezing fog', 'fog'],
    51: ['Light drizzle', 'drizzle'], 53: ['Drizzle', 'drizzle'], 55: ['Heavy drizzle', 'drizzle'],
    56: ['Freezing drizzle', 'drizzle'], 57: ['Freezing drizzle', 'drizzle'],
    61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'],
    66: ['Freezing rain', 'rain'], 67: ['Freezing rain', 'rain'],
    71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
    80: ['Showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Heavy showers', 'rain'],
    85: ['Snow showers', 'snow'], 86: ['Heavy snow showers', 'snow'],
    95: ['Thunderstorm', 'storm'], 96: ['Thunderstorm with hail', 'storm'], 99: ['Thunderstorm with hail', 'storm'],
  };
  const codeInfo = (c) => CODES[c] || ['Unknown', 'cloudy'];

  function icon(kind, day = true) {
    const sun = '<circle cx="12" cy="12" r="4.2" class="i-sun"/><path class="i-sun" d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>';
    const moon = '<path class="i-moon" d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>';
    const cloud = (y = 0) => `<path class="i-cloud" transform="translate(0 ${y})" d="M7 18h10a4 4 0 0 0 .6-8 6 6 0 0 0-11.5 1.6A3.2 3.2 0 0 0 7 18z"/>`;
    const smallSun = '<g transform="translate(-3 -4) scale(.75)"><circle cx="12" cy="12" r="4" class="i-sun"/><path class="i-sun" d="M12 3.5v1.5M3.5 12H5M6 6l1 1M18 6l-1 1"/></g>';
    const smallMoon = '<g transform="translate(-3 -4) scale(.7)">' + moon + '</g>';
    const drops = '<path class="i-rain" d="M8.5 20.5l-1 2M12.5 20.5l-1 2M16.5 20.5l-1 2"/>';
    switch (kind) {
      case 'clear': return `<svg viewBox="0 0 24 24" class="wx-ico">${day ? sun : moon}</svg>`;
      case 'partly': return `<svg viewBox="0 0 24 24" class="wx-ico">${day ? smallSun : smallMoon}${cloud(2)}</svg>`;
      case 'cloudy': return `<svg viewBox="0 0 24 24" class="wx-ico">${cloud(0)}</svg>`;
      case 'fog': return '<svg viewBox="0 0 24 24" class="wx-ico"><path class="i-cloud" d="M4 9h16M3 13h18M5 17h14M8 21h8"/></svg>';
      case 'drizzle':
      case 'rain': return `<svg viewBox="0 0 24 24" class="wx-ico">${cloud(-3)}${drops}</svg>`;
      case 'snow': return `<svg viewBox="0 0 24 24" class="wx-ico">${cloud(-3)}<path class="i-snow" d="M8 20.5h.01M12 22h.01M16 20.5h.01M10 23h.01M14 23h.01"/></svg>`;
      case 'storm': return `<svg viewBox="0 0 24 24" class="wx-ico">${cloud(-3)}<path class="i-bolt" d="M13 15.5l-3 4h4l-2.5 4"/></svg>`;
      default: return `<svg viewBox="0 0 24 24" class="wx-ico">${cloud(0)}</svg>`;
    }
  }

  view.innerHTML = `
    <div class="wx-wrap">
      <header class="games-head">
        <h1>Weather</h1>
        <form class="vid-form" id="wx-form" autocomplete="off">
          <div class="search wx-search">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="wx-q" placeholder="Search a city" spellcheck="false">
            <div class="wx-suggest" id="wx-suggest" hidden></div>
          </div>
          <button class="iconbtn labeled" type="button" id="wx-locate" title="Use my location"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/></svg><span>My location</span></button>
          <div class="seg" id="wx-unit"><button type="button" data-v="f">°F</button><button type="button" data-v="c">°C</button></div>
        </form>
      </header>
      <div class="wx-saved" id="wx-saved"></div>
      <p class="error" id="wx-error"></p>

      <div class="wx-grid">
        <section class="wx-hero" id="wx-hero">
          <canvas id="wx-sky"></canvas>
          <div class="wx-hero-in">
            <div class="wx-place-row">
              <div>
                <div class="wx-place" id="wx-place">Loading…</div>
                <div class="wx-sub" id="wx-time"></div>
              </div>
              <button class="iconbtn" type="button" id="wx-star" title="Save place"><svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg></button>
            </div>
            <div class="wx-now">
              <div class="wx-big" id="wx-temp">--</div>
              <div>
                <div class="wx-cond" id="wx-cond"></div>
                <div class="wx-sub" id="wx-hilo"></div>
              </div>
            </div>
          </div>
        </section>

        <section class="wx-stats" id="wx-stats"></section>

        <section class="wx-card wx-hourly-card">
          <h2>Next 24 hours</h2>
          <div class="wx-hourly" id="wx-hourly"></div>
        </section>

        <section class="wx-card wx-days-card">
          <h2>7 days</h2>
          <div id="wx-days"></div>
        </section>

        <section class="wx-card wx-map-card">
          <div class="wx-map-head">
            <h2>Live map</h2>
            <div class="seg" id="wx-layer"><button type="button" data-v="radar">Rain radar</button><button type="button" data-v="temp">Temperature</button><button type="button" data-v="wind">Wind</button></div>
          </div>
          <div class="wx-map" id="wx-map"><div class="wx-map-msg" id="wx-map-msg">Loading map…</div></div>
          <div class="wx-radar-bar" id="wx-radar-bar">
            <button class="iconbtn" type="button" id="wx-play" title="Play"><svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg></button>
            <input type="range" id="wx-frame" min="0" max="0" value="0">
            <span class="wx-sub" id="wx-frame-time"></span>
          </div>
          <div class="wx-legend" id="wx-legend"></div>
          <p class="muted small wx-credit">Tap anywhere on the map to see the weather there. Forecasts by <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a>, radar by <a href="https://www.rainviewer.com" target="_blank" rel="noopener">RainViewer</a>.</p>
        </section>
      </div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  let unit = read(LS.unit, null) || (/^en-(US|LR|MM)|^en$/.test(navigator.language) ? 'f' : 'c');
  let place = read(LS.place, null) || { name: 'New York', admin: 'New York, United States', lat: 40.7128, lon: -74.006 };
  let data = null;
  let started = false;

  const tUnit = () => (unit === 'f' ? '°' : '°');
  const fmtT = (v) => (v == null ? '--' : Math.round(v) + tUnit());
  const speedUnit = () => (unit === 'f' ? 'mph' : 'km/h');

  // ---------------------------------------------------------------- data

  async function getJson(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('Weather service error (' + r.status + ')');
    return r.json();
  }

  async function load() {
    $('wx-error').textContent = '';
    const p = place;
    const params = new URLSearchParams({
      latitude: p.lat, longitude: p.lon, timezone: 'auto', forecast_days: 7,
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,uv_index',
      hourly: 'temperature_2m,weather_code,precipitation_probability,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max',
      temperature_unit: unit === 'f' ? 'fahrenheit' : 'celsius',
      wind_speed_unit: unit === 'f' ? 'mph' : 'kmh',
    });
    try {
      const [wx, air] = await Promise.all([
        getJson('https://api.open-meteo.com/v1/forecast?' + params),
        getJson(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${p.lat}&longitude=${p.lon}&current=us_aqi`).catch(() => null),
      ]);
      if (p !== place) return;
      data = { wx, aqi: air?.current?.us_aqi };
      render();
    } catch (e) {
      $('wx-error').textContent = e.message || "Couldn't load the weather.";
    }
  }

  function setPlace(p) {
    place = p;
    write(LS.place, p);
    $('wx-place').textContent = p.name;
    load();
    if (map) { map.setView([p.lat, p.lon], Math.max(map.getZoom(), 5)); setMarker(); }
    renderSaved();
  }

  // ---------------------------------------------------------------- render

  function render() {
    const { wx, aqi } = data;
    const c = wx.current;
    const d = wx.daily;
    const [label, kind] = codeInfo(c.weather_code);
    $('wx-place').textContent = place.name;
    const localTime = new Date(c.time);
    $('wx-time').textContent = (place.admin ? place.admin + ' · ' : '') + localTime.toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' });
    $('wx-temp').textContent = fmtT(c.temperature_2m);
    $('wx-cond').innerHTML = `${icon(kind, !!c.is_day)}<span>${label}</span>`;
    $('wx-hilo').textContent = `H ${fmtT(d.temperature_2m_max[0])}  L ${fmtT(d.temperature_2m_min[0])} · Feels like ${fmtT(c.apparent_temperature)}`;
    sky.set(kind, !!c.is_day, c.wind_speed_10m);
    $('wx-star').classList.toggle('on', isSaved());

    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const compass = dirs[Math.round(c.wind_direction_10m / 45) % 8];
    const vis = c.visibility == null ? '--' : unit === 'f' ? (c.visibility / 1609).toFixed(1) + ' mi' : (c.visibility / 1000).toFixed(1) + ' km';
    const timeOf = (s) => new Date(s).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const aqiWord = aqi == null ? '' : aqi <= 50 ? 'Good' : aqi <= 100 ? 'Moderate' : aqi <= 150 ? 'Unhealthy for some' : aqi <= 200 ? 'Unhealthy' : 'Very unhealthy';
    const uv = c.uv_index ?? d.uv_index_max[0];
    const stats = [
      ['Wind', `${Math.round(c.wind_speed_10m)} ${speedUnit()}`, `<span class="wx-arrow" style="transform:rotate(${c.wind_direction_10m + 180}deg)">↑</span> ${compass} · gusts ${Math.round(c.wind_gusts_10m)}`],
      ['Humidity', `${c.relative_humidity_2m}%`, `${c.cloud_cover}% cloud cover`],
      ['Rain chance', `${d.precipitation_probability_max[0] ?? 0}%`, `${c.precipitation} mm falling now`],
      ['UV index', uv == null ? '--' : Math.round(uv), uv == null ? '' : uv < 3 ? 'Low' : uv < 6 ? 'Moderate' : uv < 8 ? 'High' : 'Very high'],
      ['Air quality', aqi == null ? '--' : aqi, aqiWord],
      ['Visibility', vis, `Pressure ${Math.round(c.pressure_msl)} hPa`],
      ['Sunrise', timeOf(d.sunrise[0]), `Sunset ${timeOf(d.sunset[0])}`],
    ];
    $('wx-stats').innerHTML = stats.map(([k, v, s]) => `<div class="wx-stat"><div class="wx-k">${k}</div><div class="wx-v">${v}</div><div class="wx-s">${s}</div></div>`).join('');

    renderHourly();
    renderDays();
  }

  function renderHourly() {
    const h = data.wx.hourly;
    const nowKey = data.wx.current.time.slice(0, 13) + ':00';
    let i0 = h.time.indexOf(nowKey);
    if (i0 < 0) i0 = 0;
    const idx = [...Array(24).keys()].map((k) => i0 + k).filter((i) => i < h.time.length);
    const temps = idx.map((i) => h.temperature_2m[i]);
    const min = Math.min(...temps), max = Math.max(...temps), span = Math.max(1, max - min);
    const W = 64, H = 44;
    const pts = temps.map((t, k) => [k * W + W / 2, 8 + (1 - (t - min) / span) * (H - 16)]);
    const path = pts.map((p, k) => (k ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const width = idx.length * W;
    $('wx-hourly').innerHTML = `
      <div class="wx-hours" style="width:${width}px">
        ${idx.map((i, k) => {
          const [, kind] = codeInfo(h.weather_code[i]);
          const pp = h.precipitation_probability[i] ?? 0;
          const t = k === 0 ? 'Now' : new Date(h.time[i]).toLocaleTimeString([], { hour: 'numeric' });
          return `<div class="wx-hour"><div class="wx-s">${t}</div>${icon(kind, !!h.is_day[i])}<div class="wx-rain" style="opacity:${pp ? 1 : 0}">${pp}%</div></div>`;
        }).join('')}
        <svg class="wx-curve" width="${width}" height="${H + 18}" viewBox="0 0 ${width} ${H + 18}">
          <path d="${path}" />
          ${pts.map((p, k) => `<circle cx="${p[0]}" cy="${p[1]}" r="2.5"/><text x="${p[0]}" y="${p[1] + 16}">${Math.round(temps[k])}°</text>`).join('')}
        </svg>
      </div>`;
  }

  function renderDays() {
    const d = data.wx.daily;
    const lo = Math.min(...d.temperature_2m_min), hi = Math.max(...d.temperature_2m_max), span = Math.max(1, hi - lo);
    $('wx-days').innerHTML = d.time.map((t, i) => {
      const [label, kind] = codeInfo(d.weather_code[i]);
      const name = i === 0 ? 'Today' : new Date(t + 'T12:00').toLocaleDateString([], { weekday: 'short' });
      const a = ((d.temperature_2m_min[i] - lo) / span) * 100, b = ((d.temperature_2m_max[i] - lo) / span) * 100;
      const pp = d.precipitation_probability_max[i];
      return `<div class="wx-day" title="${esc(label)}">
        <span class="wx-day-name">${name}</span>
        ${icon(kind, true)}
        <span class="wx-rain">${pp ? pp + '%' : ''}</span>
        <span class="wx-s">${fmtT(d.temperature_2m_min[i])}</span>
        <span class="wx-range"><i style="left:${a}%;right:${100 - b}%;background:linear-gradient(90deg,${tempColor(toC(d.temperature_2m_min[i]))},${tempColor(toC(d.temperature_2m_max[i]))})"></i></span>
        <span>${fmtT(d.temperature_2m_max[i])}</span>
      </div>`;
    }).join('');
  }

  const toC = (t) => (unit === 'f' ? (t - 32) * 5 / 9 : t);
  const TSTOPS = [[-30, [150, 80, 220]], [-15, [70, 90, 230]], [0, [60, 180, 235]], [10, [70, 200, 140]], [20, [235, 215, 80]], [30, [245, 140, 50]], [40, [220, 50, 60]]];
  function tempRGB(c) {
    if (c <= TSTOPS[0][0]) return TSTOPS[0][1];
    for (let i = 1; i < TSTOPS.length; i++) {
      if (c <= TSTOPS[i][0]) {
        const [a, ca] = TSTOPS[i - 1], [b, cb] = TSTOPS[i];
        const f = (c - a) / (b - a);
        return ca.map((v, k) => Math.round(v + (cb[k] - v) * f));
      }
    }
    return TSTOPS[TSTOPS.length - 1][1];
  }
  const tempColor = (c) => `rgb(${tempRGB(c).join(',')})`;

  // ---------------------------------------------------------------- saved places

  const isSaved = () => read(LS.saved, []).some((s) => Math.abs(s.lat - place.lat) < 0.01 && Math.abs(s.lon - place.lon) < 0.01);
  function renderSaved() {
    const saved = read(LS.saved, []);
    $('wx-saved').innerHTML = saved.map((s, i) => `<button type="button" class="wx-chip${Math.abs(s.lat - place.lat) < 0.01 && Math.abs(s.lon - place.lon) < 0.01 ? ' on' : ''}" data-i="${i}">${esc(s.name)}</button>`).join('');
    $('wx-star').classList.toggle('on', isSaved());
  }
  $('wx-saved').addEventListener('click', (e) => {
    const b = e.target.closest('.wx-chip');
    if (b) setPlace(read(LS.saved, [])[b.dataset.i]);
  });
  $('wx-star').addEventListener('click', () => {
    let saved = read(LS.saved, []);
    if (isSaved()) saved = saved.filter((s) => !(Math.abs(s.lat - place.lat) < 0.01 && Math.abs(s.lon - place.lon) < 0.01));
    else saved.push(place);
    write(LS.saved, saved.slice(0, 12));
    renderSaved();
  });

  // ---------------------------------------------------------------- search

  let searchTimer = 0;
  let results = [];
  async function suggest() {
    const q = $('wx-q').value.trim();
    if (q.length < 2) { $('wx-suggest').hidden = true; return; }
    try {
      const r = await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=${encodeURIComponent(q)}`);
      if ($('wx-q').value.trim() !== q) return;
      results = r.results || [];
      $('wx-suggest').innerHTML = results.length
        ? results.map((p, i) => `<button type="button" data-i="${i}"><b>${esc(p.name)}</b> <span class="muted">${esc([p.admin1, p.country].filter(Boolean).join(', '))}</span></button>`).join('')
        : '<div class="muted small" style="padding:10px 12px">No places found</div>';
      $('wx-suggest').hidden = false;
    } catch {}
  }
  const pickResult = (p) => {
    $('wx-suggest').hidden = true;
    $('wx-q').value = '';
    $('wx-q').blur();
    setPlace({ name: p.name, admin: [p.admin1, p.country].filter(Boolean).join(', '), lat: p.latitude, lon: p.longitude });
  };
  $('wx-q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(suggest, 250); });
  $('wx-q').addEventListener('blur', () => setTimeout(() => { $('wx-suggest').hidden = true; }, 200));
  $('wx-suggest').addEventListener('mousedown', (e) => e.preventDefault());
  $('wx-suggest').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (b) pickResult(results[b.dataset.i]);
  });
  $('wx-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    clearTimeout(searchTimer);
    await suggest();
    if (results[0]) pickResult(results[0]);
  });
  $('wx-locate').addEventListener('click', () => {
    if (!navigator.geolocation) { M.toast('Location is not available in this browser.'); return; }
    navigator.geolocation.getCurrentPosition(
      async (pos) => pickPoint(pos.coords.latitude, pos.coords.longitude, 'My location'),
      () => M.toast("Couldn't get your location. Check the browser's location permission."),
      { timeout: 10000 },
    );
  });
  $('wx-unit').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b || b.dataset.v === unit) return;
    unit = b.dataset.v;
    write(LS.unit, unit);
    renderUnit();
    load();
    if (layer === 'temp') drawOverlay();
  });
  const renderUnit = () => document.querySelectorAll('#wx-unit button').forEach((b) => b.classList.toggle('on', b.dataset.v === unit));

  async function pickPoint(lat, lon, fallback) {
    let name = fallback || `${lat.toFixed(2)}, ${lon.toFixed(2)}`, admin = '';
    try {
      const r = await getJson(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
      name = r.city || r.locality || r.principalSubdivision || r.countryName || name;
      admin = [r.principalSubdivision !== name ? r.principalSubdivision : '', r.countryName].filter(Boolean).join(', ');
    } catch {}
    setPlace({ name, admin, lat: +lat.toFixed(4), lon: +lon.toFixed(4) });
  }

  // ---------------------------------------------------------------- animated sky

  const sky = (() => {
    const cv = $('wx-sky');
    const ctx = cv.getContext('2d');
    let kind = 'clear', day = true, wind = 5, raf = 0, w = 0, h = 0, t = 0, flash = 0;
    let parts = [], clouds = [], stars = [];
    const GRAD = {
      clear: day => day ? ['#2f7fd6', '#7cc0f2'] : ['#0a1030', '#24305e'],
      partly: day => day ? ['#3b7cc4', '#9bc6e8'] : ['#0d1430', '#2b3558'],
      cloudy: day => day ? ['#56677a', '#9aa7b5'] : ['#15191f', '#333a44'],
      fog: day => day ? ['#7f8a93', '#c2c8cc'] : ['#1d2024', '#3d4248'],
      drizzle: day => day ? ['#4a5a6b', '#7c8b99'] : ['#12161c', '#2a313a'],
      rain: day => day ? ['#3a4856', '#6a7885'] : ['#0d1117', '#232b35'],
      snow: day => day ? ['#8b9bb0', '#d5dde6'] : ['#1b2230', '#3c4658'],
      storm: day => day ? ['#262c38', '#4a5160'] : ['#08090d', '#1d2029'],
    };
    function resize() {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = r.width; h = r.height;
      cv.width = w * dpr; cv.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
    }
    function seed() {
      const n = { drizzle: 70, rain: 160, storm: 220, snow: 120 }[kind] || 0;
      parts = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, s: 0.6 + Math.random() * 0.8, r: Math.random() * 6.28 }));
      const cn = { clear: 0, partly: 4, cloudy: 7, fog: 6, drizzle: 6, rain: 7, snow: 6, storm: 8 }[kind] ?? 3;
      clouds = Array.from({ length: cn }, (_, i) => ({ x: Math.random() * (w + 300) - 150, y: (kind === 'fog' ? 0.25 + Math.random() * 0.7 : Math.random() * 0.45) * h, r: 50 + Math.random() * 70, s: 0.08 + Math.random() * 0.15, k: i }));
      stars = Array.from({ length: 70 }, () => ({ x: Math.random() * w, y: Math.random() * h * 0.7, r: Math.random() * 1.2 + 0.3, p: Math.random() * 6.28 }));
    }
    function cloud(c, alpha) {
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.r * 1.6);
      const col = day ? '255,255,255' : '160,170,190';
      g.addColorStop(0, `rgba(${col},${alpha})`);
      g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, c.r * 1.8, c.r * 0.9, 0, 0, 6.29);
      ctx.fill();
    }
    function frame() {
      if (view.hidden || document.hidden) { raf = 0; return; }
      t += 1;
      const [a, b] = GRAD[kind](day);
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, a); g.addColorStop(1, b);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      if (!day && (kind === 'clear' || kind === 'partly')) {
        for (const s of stars) {
          ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(t / 60 + s.p));
          ctx.fillStyle = '#fff';
          ctx.fillRect(s.x, s.y, s.r, s.r);
        }
        ctx.globalAlpha = 1;
      }
      if (kind === 'clear' || kind === 'partly') {
        const cx = w * 0.82, cy = h * 0.28;
        const r = day ? 46 : 30;
        const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 4);
        glow.addColorStop(0, day ? 'rgba(255,240,180,.85)' : 'rgba(230,235,255,.5)');
        glow.addColorStop(1, 'rgba(255,240,180,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
        if (day) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(t / 900);
          ctx.strokeStyle = 'rgba(255,245,200,.18)';
          ctx.lineWidth = 10;
          for (let i = 0; i < 12; i++) { ctx.rotate(Math.PI / 6); ctx.beginPath(); ctx.moveTo(r * 1.4, 0); ctx.lineTo(r * 3.2, 0); ctx.stroke(); }
          ctx.restore();
        }
        ctx.fillStyle = day ? '#fff4c4' : '#eef1ff';
        ctx.beginPath(); ctx.arc(cx, cy, r * (day ? 0.75 : 0.8), 0, 6.29); ctx.fill();
        if (!day) { ctx.fillStyle = GRAD[kind](day)[0]; ctx.beginPath(); ctx.arc(cx + 10, cy - 7, r * 0.7, 0, 6.29); ctx.fill(); }
      }
      const drift = 0.4 + Math.min(wind, 60) / 25;
      const ca = { partly: 0.55, cloudy: 0.5, fog: 0.45, drizzle: 0.4, rain: 0.35, snow: 0.45, storm: 0.3 }[kind] || 0.4;
      for (const c of clouds) {
        c.x += c.s * drift;
        if (c.x - c.r * 2 > w) c.x = -c.r * 2;
        cloud(c, ca);
      }

      const slant = Math.min(wind, 50) / 12;
      if (kind === 'rain' || kind === 'drizzle' || kind === 'storm') {
        ctx.strokeStyle = 'rgba(200,220,255,.55)';
        ctx.lineWidth = kind === 'drizzle' ? 1 : 1.3;
        ctx.beginPath();
        const len = kind === 'drizzle' ? 7 : 15;
        const sp = kind === 'drizzle' ? 6 : 13;
        for (const p of parts) {
          p.y += sp * p.s; p.x += slant * p.s;
          if (p.y > h) { p.y = -20; p.x = Math.random() * (w + 100) - 50; }
          if (p.x > w + 20) p.x = -20;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - slant * 1.2, p.y - len * p.s);
        }
        ctx.stroke();
      } else if (kind === 'snow') {
        ctx.fillStyle = 'rgba(255,255,255,.9)';
        for (const p of parts) {
          p.y += 1.1 * p.s; p.r += 0.02; p.x += Math.sin(p.r) * 0.6 + slant * 0.3;
          if (p.y > h) { p.y = -5; p.x = Math.random() * w; }
          if (p.x > w + 5) p.x = -5;
          ctx.beginPath(); ctx.arc(p.x, p.y, 1.2 + p.s * 1.6, 0, 6.29); ctx.fill();
        }
      }
      if (kind === 'storm') {
        if (flash <= 0 && Math.random() < 0.006) flash = 14;
        if (flash > 0) {
          ctx.fillStyle = `rgba(230,235,255,${(flash % 7) / 14})`;
          ctx.fillRect(0, 0, w, h);
          flash--;
        }
      }
      raf = requestAnimationFrame(frame);
    }
    const start = () => { if (!raf) raf = requestAnimationFrame(frame); };
    new ResizeObserver(() => resize()).observe(cv);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !view.hidden) start(); });
    return {
      set(k, d, wnd) { const changed = k !== kind || d !== day; kind = k; day = d; wind = wnd || 0; if (changed) seed(); start(); },
      start,
    };
  })();

  // ---------------------------------------------------------------- map

  let map = null, marker = null, layer = read(LS.layer, 'radar');
  let overlay = null, octx = null, grid = null, gridKey = '', particles = [], windRaf = 0;
  let framesAt = 0, frames = [], frameHost = '', frameIdx = 0, frameLayers = new Map(), playTimer = 0;

  async function initMap() {
    let L;
    try { L = await M.loadLeaflet(); } catch (e) { $('wx-map-msg').textContent = e.message; return; }
    $('wx-map-msg').remove();
    map = L.map('wx-map', { worldCopyJump: true, minZoom: 2, zoomControl: true, attributionControl: true }).setView([place.lat, place.lon], 5);
    M.baseTiles(L).addTo(map);
    overlay = document.createElement('canvas');
    overlay.className = 'wx-overlay';
    map.getContainer().append(overlay);
    octx = overlay.getContext('2d');
    map.on('click', (e) => pickPoint(e.latlng.lat, ((e.latlng.lng + 540) % 360) - 180));
    map.on('movestart zoomstart', () => { clearOverlay(); });
    map.on('moveend', () => { sizeOverlay(); if (layer !== 'radar') loadGrid(); });
    new ResizeObserver(() => { map.invalidateSize(); sizeOverlay(); }).observe($('wx-map'));
    setMarker();
    setLayer(layer);
  }

  function setMarker() {
    if (!map) return;
    const L = window.L;
    const ic = L.divIcon({ className: 'wx-pin', html: '<i></i>', iconSize: [18, 18] });
    if (!marker) marker = L.marker([place.lat, place.lon], { icon: ic, interactive: false }).addTo(map);
    else marker.setLatLng([place.lat, place.lon]);
  }

  function setLayer(v) {
    layer = v;
    write(LS.layer, v);
    document.querySelectorAll('#wx-layer button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    $('wx-radar-bar').hidden = v !== 'radar';
    stopRadar(v !== 'radar');
    cancelAnimationFrame(windRaf); windRaf = 0;
    clearOverlay();
    if (!map) return;
    if (v === 'radar') startRadar();
    else loadGrid();
    renderLegend();
  }
  $('wx-layer').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) setLayer(b.dataset.v); });

  function renderLegend() {
    if (layer === 'radar') {
      $('wx-legend').innerHTML = '<span>Light</span><i class="wx-scale" style="background:linear-gradient(90deg,#88ddee,#0099cc,#0077aa,#005588,#ffee00,#ffaa00,#ff4400,#c10000,#ffaaff)"></i><span>Heavy</span>';
    } else if (layer === 'temp') {
      const lab = (c) => (unit === 'f' ? Math.round(c * 9 / 5 + 32) : c) + '°';
      $('wx-legend').innerHTML = `<span>${lab(-30)}</span><i class="wx-scale" style="background:linear-gradient(90deg,${TSTOPS.map(([, c]) => `rgb(${c})`).join(',')})"></i><span>${lab(40)}</span>`;
    } else {
      $('wx-legend').innerHTML = '<span>Calm</span><i class="wx-scale" style="background:linear-gradient(90deg,rgba(255,255,255,.2),#fff)"></i><span>Strong</span>';
    }
  }

  // Rain radar: the last two hours of frames, animated.
  async function startRadar() {
    try {
      if (!frames.length) {
        const r = await getJson('https://api.rainviewer.com/public/weather-maps.json');
        framesAt = Date.now();
        frameHost = r.host;
        frames = r.radar?.past || [];
        frameIdx = frames.length - 1;
        $('wx-frame').max = String(frames.length - 1);
      }
      showFrame(frameIdx);
    } catch {
      $('wx-frame-time').textContent = "Radar isn't available right now.";
    }
  }
  function radarLayer(i) {
    if (!frameLayers.has(i)) {
      const f = frames[i];
      // Universal Blue colors (2), smoothed, with snow (1_1). RainViewer's free tiles stop at zoom 7.
      frameLayers.set(i, window.L.tileLayer(`${frameHost}${f.path}/512/{z}/{x}/{y}/2/1_1.png`, {
        tileSize: 512, zoomOffset: -1, maxNativeZoom: 8, maxZoom: 18, opacity: 0, zIndex: 5,
        attribution: 'Radar &copy; <a href="https://www.rainviewer.com" target="_blank">RainViewer</a>',
      }));
    }
    return frameLayers.get(i);
  }
  function showFrame(i) {
    if (!frames.length || !map) return;
    frameIdx = (i + frames.length) % frames.length;
    const next = (frameIdx + 1) % frames.length;
    for (const [k, l] of frameLayers) if (k !== frameIdx && k !== next && map.hasLayer(l)) map.removeLayer(l);
    const cur = radarLayer(frameIdx);
    if (!map.hasLayer(cur)) cur.addTo(map);
    cur.setOpacity(0.78);
    const pre = radarLayer(next);
    if (!map.hasLayer(pre)) pre.addTo(map);
    if (next !== frameIdx) pre.setOpacity(0);
    $('wx-frame').value = String(frameIdx);
    const ago = Math.round((Date.now() / 1000 - frames[frameIdx].time) / 60);
    $('wx-frame-time').textContent = new Date(frames[frameIdx].time * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (ago < 12 ? ' · latest' : ` · ${ago} min ago`);
  }
  function stopRadar(removeLayers) {
    clearInterval(playTimer); playTimer = 0;
    $('wx-play').innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg>';
    if (removeLayers && map) for (const l of frameLayers.values()) if (map.hasLayer(l)) map.removeLayer(l);
  }
  $('wx-play').addEventListener('click', () => {
    if (playTimer) { stopRadar(false); return; }
    $('wx-play').innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>';
    playTimer = setInterval(() => {
      if (view.hidden) { stopRadar(false); return; }
      showFrame(frameIdx + 1);
    }, 700);
  });
  $('wx-frame').addEventListener('input', (e) => { stopRadar(false); showFrame(+e.target.value); });

  // Temperature and wind: a grid of points across the visible map from Open-Meteo.
  function sizeOverlay() {
    if (!overlay) return;
    const s = map.getSize();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    overlay.width = s.x * dpr; overlay.height = s.y * dpr;
    overlay.style.width = s.x + 'px'; overlay.style.height = s.y + 'px';
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (layer !== 'radar' && grid) drawOverlay();
  }
  function clearOverlay() {
    if (!octx) return;
    octx.clearRect(0, 0, overlay.width, overlay.height);
    map?.getPanes().markerPane.querySelectorAll('.wx-tlabel').forEach((n) => n.remove());
  }

  let gridTimer = 0;
  function loadGrid() {
    clearTimeout(gridTimer);
    gridTimer = setTimeout(async () => {
      if (!map || layer === 'radar') return;
      const b = map.getBounds();
      const south = Math.max(-75, b.getSouth()), north = Math.min(80, b.getNorth());
      let west = b.getWest(), east = b.getEast();
      if (east - west > 360) { west = -180; east = 180; }
      const cols = 9, rows = 6;
      const pts = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const lat = south + (north - south) * (r + 0.5) / rows;
          const lng = west + (east - west) * (c + 0.5) / cols;
          pts.push([+lat.toFixed(2), +lng.toFixed(2)]);
        }
      }
      const key = pts.map((p) => p.join(',')).join(';');
      if (key === gridKey && grid) { drawOverlay(); return; }
      gridKey = key;
      const lats = pts.map((p) => p[0]).join(',');
      const lons = pts.map((p) => (((p[1] + 540) % 360) - 180).toFixed(2)).join(',');
      try {
        const r = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m,wind_speed_10m,wind_direction_10m&wind_speed_unit=kmh`);
        if (key !== gridKey) return;
        const arr = Array.isArray(r) ? r : [r];
        grid = pts.map((p, i) => ({ lat: p[0], lng: p[1], t: arr[i]?.current?.temperature_2m, ws: arr[i]?.current?.wind_speed_10m ?? 0, wd: arr[i]?.current?.wind_direction_10m ?? 0 }))
          .filter((g) => g.t != null);
        drawOverlay();
      } catch {
        M.toast("Couldn't load map weather. Try again in a minute.");
      }
    }, 450);
  }

  function gridPixels() {
    return grid.map((g) => {
      const p = map.latLngToContainerPoint([g.lat, g.lng]);
      const rad = (g.wd * Math.PI) / 180;
      return { x: p.x, y: p.y, t: g.t, ws: g.ws, u: -g.ws * Math.sin(rad), v: -g.ws * Math.cos(rad) };
    });
  }
  function idw(px, x, y, f) {
    let num = 0, den = 0;
    for (const p of px) {
      const d2 = (p.x - x) ** 2 + (p.y - y) ** 2 + 1;
      const wgt = 1 / (d2 * d2);
      num += f(p) * wgt; den += wgt;
    }
    return num / den;
  }

  function drawOverlay() {
    if (!grid || !map || layer === 'radar') return;
    clearOverlay();
    cancelAnimationFrame(windRaf); windRaf = 0;
    const px = gridPixels();
    const s = map.getSize();
    if (layer === 'temp') {
      const step = 10;
      for (let y = 0; y < s.y; y += step) {
        for (let x = 0; x < s.x; x += step) {
          const c = tempRGB(idw(px, x + step / 2, y + step / 2, (p) => p.t));
          octx.fillStyle = `rgba(${c.join(',')},.42)`;
          octx.fillRect(x, y, step, step);
        }
      }
      octx.filter = 'none';
      const pane = map.getPanes().markerPane;
      for (const g of grid) {
        const p = map.latLngToLayerPoint([g.lat, g.lng]);
        const el = document.createElement('div');
        el.className = 'wx-tlabel';
        el.textContent = Math.round(unit === 'f' ? g.t * 9 / 5 + 32 : g.t) + '°';
        el.style.transform = `translate(${p.x}px, ${p.y}px)`;
        el.style.background = tempColor(g.t);
        pane.append(el);
      }
    } else if (layer === 'wind') {
      particles = Array.from({ length: Math.round((s.x * s.y) / 900) }, () => ({ x: Math.random() * s.x, y: Math.random() * s.y, a: Math.random() * 80 }));
      const field = new Map();
      const cell = 12;
      const at = (x, y) => {
        const k = ((x / cell) | 0) + ',' + ((y / cell) | 0);
        let v = field.get(k);
        if (!v) { v = [idw(px, x, y, (p) => p.u), idw(px, x, y, (p) => p.v), idw(px, x, y, (p) => p.ws)]; field.set(k, v); }
        return v;
      };
      const step = () => {
        if (view.hidden || layer !== 'wind') { windRaf = 0; return; }
        octx.globalCompositeOperation = 'destination-in';
        octx.fillStyle = 'rgba(0,0,0,.9)';
        octx.fillRect(0, 0, s.x, s.y);
        octx.globalCompositeOperation = 'source-over';
        octx.lineWidth = 1.4;
        for (const p of particles) {
          const [u, v, ws] = at(p.x, p.y);
          const nx = p.x + u * 0.06, ny = p.y - v * 0.06;
          octx.strokeStyle = `rgba(255,255,255,${Math.min(0.9, 0.25 + ws / 50)})`;
          octx.beginPath(); octx.moveTo(p.x, p.y); octx.lineTo(nx, ny); octx.stroke();
          p.x = nx; p.y = ny; p.a--;
          if (p.a < 0 || p.x < 0 || p.y < 0 || p.x > s.x || p.y > s.y) { p.x = Math.random() * s.x; p.y = Math.random() * s.y; p.a = 40 + Math.random() * 60; }
        }
        windRaf = requestAnimationFrame(step);
      };
      windRaf = requestAnimationFrame(step);
    }
  }

  // ---------------------------------------------------------------- tab

  M.register('weather', {
    show() {
      if (!started) {
        started = true;
        renderUnit();
        renderSaved();
        load();
        initMap();
      } else {
        if (Date.now() - (load.at || 0) > 10 * 60 * 1000) load();
        sky.start();
        if (map) {
          map.invalidateSize();
          if (layer === 'radar' && Date.now() - framesAt > 10 * 60 * 1000) {
            stopRadar(true);
            frames = []; frameLayers.clear();
            startRadar();
          } else if (layer === 'wind') drawOverlay();
        }
      }
      load.at = Date.now();
    },
  });
})();
