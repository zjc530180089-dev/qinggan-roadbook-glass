'use strict';

function classifyMapWeather({ current = {}, today } = {}) {
  // Older cached observations carry the icon but no WMO code.
  const legacyCodes = { snow: 71, rain: 61, thunder: 95, fog: 45, cloudy: 3, 'partly-cloudy': 2, clear: 0 };
  const code = current.code ?? legacyCodes[current.icon?.replace(/-(day|night)$/, '')];
  let wind = current.wind;
  if (!Number.isFinite(wind)) {
    // AMap supplies Beaufort force, sometimes as a range. Use the lower bound.
    const force = /^(\d+)/.exec(current.windLevel)?.[1];
    wind = [0, 1, 6, 12, 20, 29, 39, 50][force] ?? (Number(force) > 7 ? 50 : 0);
  }
  const windLevel = wind >= 45 ? 3 : wind >= 30 ? 2 : wind >= 18 ? 1 : 0;
  let primary = 'none';
  let level = 0;
  let snowAccumulation = 0;
  const dailySnow = today?.snow ?? 0;

  if ([71, 73, 75, 77, 85, 86].includes(code) || current.snow > 0 ||
      (dailySnow >= .5 && Number.isFinite(current.temp) && current.temp <= 1)) {
    primary = 'snow';
    level = current.snow > 1 || dailySnow > 3 || [75, 86].includes(code) ? 3 :
      current.snow >= .3 || dailySnow >= 1 || code === 73 ? 2 : 1;
    snowAccumulation = level >= 2 ? level : 0;
  } else if ([95, 96, 99].includes(code)) {
    primary = 'thunder';
    level = 3;
  } else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) ||
      current.rain > 0 || current.precip > 0) {
    primary = 'rain';
    const rate = Math.max(current.rain ?? 0, current.precip ?? 0);
    level = rate > 4 || [65, 67, 82].includes(code) ? 3 :
      rate >= 1 || [55, 63, 81].includes(code) ? 2 : 1;
  } else if ([45, 48].includes(code)) {
    primary = 'fog';
    level = code === 48 ? 2 : 1;
  } else if ([1, 2, 3].includes(code) || current.cloud_cover >= 45) {
    primary = 'cloudy';
    level = code === 3 || current.cloud_cover >= 85 ? 2 : 1;
  } else if (code === 0) {
    primary = 'clear';
    level = 1;
  }
  return { primary, level, windLevel, snowAccumulation };
}

function createWeatherAtmosphere(map, stageEl, { mobile }) {
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const storageKey = 'qinggan-roadbook-weather-fx';
  const panel = document.querySelector('#weather-dialog .weather-fx-panel');
  const previewToggle = panel.querySelector('#weather-fx-preview-toggle');
  const presets = panel.querySelector('.weather-fx-presets');
  const badge = panel.querySelector('.weather-fx-preview-status');
  const previewWeather = {
    clear: { code: 0 }, cloudy: { code: 2 },
    'rain-1': { code: 61 }, 'rain-3': { code: 65, wind: 20 },
    'snow-1': { code: 71 }, 'snow-3': { code: 75 },
    'wind-3': { wind: 50 }, 'fog-2': { code: 48 }
  };
  let mode = 'live';
  try {
    if (localStorage.getItem(storageKey) === 'off') mode = 'off';
  } catch {}
  let preset = '';
  let live = classifyMapWeather();
  let liveLabel = '';
  let effect = live;
  let night = false;
  let frame = 0;
  let lastFrame = 0;
  let elapsed = 0;
  let nextFlash = 6 + Math.random() * 5;
  let particles = [];
  const snap = value => Math.round(value / 2) * 2;
  const wrap = (value, size) => ((value % size) + size) % size;
  const layers = [
    makeLayer('weatherGround', 'weather-ground-canvas', 404),
    makeLayer('weatherSky', 'weather-fx-canvas', 640)
  ];
  const frost = document.createElement('canvas');
  let frostKey = '';

  function makeLayer(name, id, zIndex) {
    const pane = map.createPane(name);
    Object.assign(pane.style, { zIndex, pointerEvents: 'none' });
    const canvas = document.createElement('canvas');
    canvas.id = id;
    canvas.className = 'weather-map-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    pane.append(canvas);
    return { canvas, ctx: canvas.getContext('2d') };
  }

  for (const [index, card] of [
    document.querySelector('.roadbook'), stageEl.querySelector('.map-top'), document.getElementById('weather-trigger')
  ].entries()) {
    // Repeating SVG units keep the steps at native CSS pixel sizes on every card.
    const cap = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const id = 'snow-rim-' + index;
    cap.setAttribute('class', 'pixel-snow-cap');
    cap.setAttribute('aria-hidden', 'true');
    cap.setAttribute('shape-rendering', 'crispEdges');
    cap.innerHTML = `<defs><pattern id="${id}" width="104" height="8" patternUnits="userSpaceOnUse">
      <path class="snow-rim-full snow-rim-ice" d="M0 3h12V2h16V1h12v1h18v2h14V2h18v1h14v3H92v2h-8V6H58v1H46V6H24v2h-8V6H0z"/>
      <path class="snow-rim-full snow-rim-white" d="M0 2h12V1h16V0h12v1h18v2h14V1h18v1h14v3H90v1h-4V5H56v1h-8V5H22v1h-4V5H0z"/>
      <path class="snow-rim-thin snow-rim-ice" d="M0 2h12V1h28v1h18v1h14V1h18v1h14v2H0z"/>
      <path class="snow-rim-thin snow-rim-white" d="M0 1h12V0h28v1h18v1h14V0h18v1h14v2H0z"/>
    </pattern></defs><rect width="100%" height="8" fill="url(#${id})"/>`;
    card.append(cap);
  }

  function syncLayers() {
    const size = map.getSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const origin = map.containerPointToLayerPoint([0, 0]);
    for (const { canvas, ctx } of layers) {
      const width = Math.round(size.x * dpr);
      const height = Math.round(size.y * dpr);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      canvas.style.width = size.x + 'px';
      canvas.style.height = size.y + 'px';
      L.DomUtil.setPosition(canvas, origin);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, size.x, size.y);
    }
    return size;
  }

  function drawFrost(ctx, w, h, snow) {
    const key = [w, h, snow, night].join(':');
    if (frostKey !== key) {
      frostKey = key;
      frost.width = w;
      frost.height = h;
      const wash = frost.getContext('2d');
      const strength = snow === 3 ? .22 : .12;
      wash.fillStyle = night ? '#8DB8E0' : '#E3F3FF';
      wash.globalAlpha = strength * .43;
      wash.fillRect(0, 0, w, h);
      // Ordered dither concentrates at the perimeter and breaks up the wash.
      const threshold = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
      wash.globalAlpha = strength;
      for (let y = 0; y < h; y += 4) {
        for (let x = 0; x < w; x += 4) {
          const edge = Math.min(x, y, w - x, h - y);
          const density = 2 + 10 * Math.max(0, 1 - edge / 120) ** 2;
          if (threshold[(y / 4 % 4) * 4 + x / 4 % 4] < density) wash.fillRect(x, y, 2, 2);
        }
      }
    }
    ctx.drawImage(frost, 0, 0);
  }

  function drawClouds(ctx, w, h, mist, level) {
    const count = mist ? level + 2 : 3 * level - 1;
    ctx.fillStyle = mist ? (night ? '#82A8BC' : '#F4F8F7') : (night ? '#080E16' : '#364A52');
    for (let i = 0; i < count; i++) {
      const span = snap(mist ? w * .72 : Math.min(w * .52, 280 + i * 38));
      const x = snap(wrap(w * (i * .381 + .29) + elapsed * (3 + i), w + span) - span);
      const y = snap(h * (.16 + i * .72 / count));
      const step = mist ? 4 : 10;
      ctx.globalAlpha = mist ? (night ? .14 : .22) : (night ? .18 : .08);
      ctx.fillRect(x + 16, y, span - 30, step);
      ctx.fillRect(x + 4, y + step, span - 8, step);
      ctx.fillRect(x, y + step * 2, span, step);
      ctx.globalAlpha *= .6;
      ctx.fillRect(x + 22, y + step * 3, span - 38, step);
    }
    ctx.globalAlpha = 1;
  }

  function resetParticles() {
    const { primary, level, windLevel } = effect;
    const count = {
      clear: 7, snow: [0, 28, 54, 82][level], rain: [0, 32, 56, 80][level], thunder: 80
    }[primary] || 0;
    const scale = mobile.matches ? .5 : 1;
    const groups = [
      ['dust', windLevel === 3 ? 5 : 0],
      ['wind', windLevel * 3],
      ['ripple', isRain() ? 4 + 4 * level : 0],
      [primary === 'thunder' ? 'rain' : primary, count]
    ];
    const budget = mobile.matches ? 55 : 110;
    particles = [];
    for (const [kind, amount] of groups) {
      const length = Math.min(budget - particles.length, Math.ceil(amount * (kind === 'clear' ? 1 : scale)));
      for (let i = 0; i < length; i++) {
        particles.push({ kind, u: Math.random(), v: Math.random(), phase: Math.random(), size: i % 9 });
      }
    }
  }

  function drawParticle(ground, sky, p, w, h) {
    const { kind, u, v, phase, size } = p;
    const { level, windLevel } = effect;
    const t = elapsed;
    const speed = .7 + phase * .65;
    const slant = 1 + windLevel;
    let x = snap(u * w);
    let y = snap(v * h);

    if (kind === 'snow') {
      x = snap(wrap(u * w + t * slant * 7 * speed + Math.sin(t * 1.25 + phase * 12) * 7, w + 12) - 6);
      y = snap(wrap(v * h + t * (27 + level * 10) * speed, h + 12) - 6);
      const side = size < 4 ? 2 : 3;
      if (!night) {
        sky.globalAlpha = .55;
        sky.fillStyle = '#78A3CC';
        sky.fillRect(x + 1, y + 1, side, side);
      }
      sky.globalAlpha = .48 + phase * .42;
      const palette = night ? ['#F0F8FF', '#B4DCFF', '#7EB8E8'] : ['#9EC2E4', '#CFE4F7', '#FFFFFF'];
      sky.fillStyle = palette[size % 3];
      if (size === 8) {
        sky.fillRect(x, y + 2, 5, 1);
        sky.fillRect(x + 2, y, 1, 5);
      } else {
        sky.fillRect(x, y, side, side);
      }
    } else if (kind === 'rain') {
      x = snap(wrap(u * w + t * (24 + slant * 36) * speed, w + 40) - 20);
      y = snap(wrap(v * h + t * (320 + 70 * level) * speed, h + 24) - 16);
      sky.fillStyle = night ? '#8BD0FA' : '#5C9FD1';
      sky.globalAlpha = .29 + phase * .3;
      for (let j = 0; j < 4 + size % 4; j++) {
        sky.fillRect(x + snap(j * (.5 + slant * .32)), y + 2 * j, 2, 2);
      }
    } else if (kind === 'ripple') {
      const cycle = (t * .9 + phase) % 1;
      const radius = cycle < .4 ? 2 : 4;
      ground.fillStyle = night ? '#8BD0FA' : '#5C9FD1';
      ground.globalAlpha = (1 - cycle) * .5;
      ground.fillRect(x - radius, y - 1, 1, 2);
      ground.fillRect(x + radius - 1, y - 1, 1, 2);
      for (let step = 1; step < radius; step++) {
        ground.fillRect(x - radius + step, y - 1 - step, 1, 1);
        ground.fillRect(x + radius - 1 - step, y - 1 - step, 1, 1);
        ground.fillRect(x - radius + step, y + step, 1, 1);
        ground.fillRect(x + radius - 1 - step, y + step, 1, 1);
      }
      ground.globalAlpha = 1;
    } else if (kind === 'wind') {
      const length = 18 + 2 * size + 6 * windLevel;
      x = snap(wrap(u * w + t * (62 + windLevel * 36) * speed, w + 100) - 100);
      sky.fillStyle = night ? '#BAE2FF' : '#FFFFFF';
      sky.globalAlpha = Math.sin(Math.PI * ((phase + t * .33) % 1)) * (night ? .30 : .42);
      sky.fillRect(x, y + 2, length, 2);
      sky.fillRect(x + length, y, 8 + size * 2, 2);
      sky.globalAlpha *= .5;
      sky.fillRect(x - 12, y + 4, 12, 2);
    } else {
      x = snap(wrap(u * w + t * (kind === 'dust' ? 102 : 4), w));
      y = kind === 'clear' ? snap(y * .27 + Math.sin(t + phase * 6) * 4) : y;
      sky.fillStyle = kind === 'dust' ? '#C9A275' : (night ? '#C9E3F7' : '#E6B76E');
      sky.globalAlpha = .21 + .09 * Math.sin(t + phase * 12);
      sky.fillRect(x, y, 2, 2);
    }
    sky.globalAlpha = 1;
  }

  function isRain() {
    return effect.primary === 'rain' || effect.primary === 'thunder';
  }

  function draw() {
    const { x: w, y: h } = syncLayers();
    if (!w || !h || mode === 'off') return;
    const [{ ctx: ground }, { ctx: sky }] = layers;
    const { primary, level, snowAccumulation } = effect;
    if (snowAccumulation) drawFrost(ground, w, h, snowAccumulation);
    if (reduced.matches) return;
    if (primary === 'cloudy' || primary === 'fog') drawClouds(ground, w, h, primary === 'fog', level);
    for (const particle of particles) drawParticle(ground, sky, particle, w, h);
    if (primary === 'thunder' && elapsed >= nextFlash) {
      const age = elapsed - nextFlash;
      if (age >= .35) nextFlash = elapsed + 6 + Math.random() * 5;
      else {
        sky.fillStyle = night ? '#C5DFFF' : '#F2F8FF';
        sky.globalAlpha = .14 * Math.max(0, 1 - age / .35);
        sky.fillRect(0, 0, w, h);
        sky.globalAlpha = 1;
      }
    }
  }

  function animate(now) {
    frame = 0;
    if (document.hidden || reduced.matches || mode === 'off') return;
    const delta = now - lastFrame;
    if (!lastFrame || !mobile.matches || delta >= 32) {
      elapsed += lastFrame ? Math.min(delta, 80) / 1000 : 0;
      lastFrame = now;
      draw();
    }
    frame = requestAnimationFrame(animate);
  }

  function refresh() {
    cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
    if (document.hidden) return;
    draw();
    if (mode !== 'off' && !reduced.matches && (effect.primary !== 'none' || effect.windLevel)) {
      frame = requestAnimationFrame(animate);
    }
  }

  function syncEffect() {
    const next = mode === 'off' ? classifyMapWeather() :
      preset ? classifyMapWeather({ current: previewWeather[preset] }) : live;
    const changed = Object.keys(next).some(key => next[key] !== effect[key]);
    effect = next;
    root.dataset.snowLevel = String(effect.snowAccumulation);
    root.dataset.rainLevel = String(isRain() ? effect.level : 0);
    if (changed) {
      elapsed = 0;
      nextFlash = 6 + Math.random() * 5;
      resetParticles();
    }
    refresh();
  }

  function updateControls() {
    for (const button of panel.querySelectorAll('[data-fx-mode], [data-fx-preset]')) {
      const active = button.dataset.fxPreset ? button.dataset.fxPreset === preset :
        !preset && button.dataset.fxMode === mode;
      button.setAttribute('aria-pressed', String(active));
    }
    const activeChip = presets.querySelector('[aria-pressed="true"]');
    if (activeChip) badge.textContent = '试看中：' + activeChip.textContent;
    else if (mode === 'off') badge.textContent = '已关闭';
    else badge.textContent = liveLabel ? '实时位置：' + liveLabel : '开启定位后随实时位置生效';
  }

  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button === previewToggle) {
      presets.hidden = !presets.hidden;
      previewToggle.setAttribute('aria-expanded', String(!presets.hidden));
      return;
    }
    if (button.dataset.fxMode) {
      preset = '';
      mode = button.dataset.fxMode;
      try { localStorage.setItem(storageKey, mode); } catch {}
    } else if (button.dataset.fxPreset) {
      preset = button.dataset.fxPreset;
      mode = 'preview';
    }
    updateControls();
    syncEffect();
  });

  // Leaflet positions the map pane independently during a drag.
  const track = () => {
    const origin = map.containerPointToLayerPoint([0, 0]);
    for (const { canvas } of layers) L.DomUtil.setPosition(canvas, origin);
  };
  const resize = () => {
    resetParticles();
    refresh();
  };
  const lifecycle = new AbortController();
  const listenerOptions = { signal: lifecycle.signal };
  map.on('move zoom zoomend', track);
  map.on('resize', resize);
  document.addEventListener('visibilitychange', refresh, listenerOptions);
  reduced.addEventListener('change', refresh, listenerOptions);
  mobile.addEventListener('change', resize, listenerOptions);
  map.once('unload', () => {
    lifecycle.abort();
    cancelAnimationFrame(frame);
    map.off('move zoom zoomend', track);
    map.off('resize', resize);
  });
  updateControls();
  syncEffect();

  return {
    setWeather(payload) {
      live = classifyMapWeather(payload || undefined);
      liveLabel = payload?.current?.label || '';
      updateControls();
      if (mode === 'live') syncEffect();
    },
    setTheme(theme) {
      night = theme === 'night';
      refresh();
    }
  };
}
