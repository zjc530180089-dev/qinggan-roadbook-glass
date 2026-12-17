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
  const rasters = new Map();
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const dither = (x, y) => bayer[(y / 2 % 4) * 4 + x / 2 % 4];

  function raster(parts, width, height, paint) {
    const key = parts.join(':');
    if (rasters.has(key)) return rasters.get(key);
    const image = document.createElement('canvas');
    image.width = width;
    image.height = height;
    const ctx = image.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    paint(ctx);
    rasters.set(key, image);
    return image;
  }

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
    cap.innerHTML = `<defs><pattern id="${id}" width="104" height="12" patternUnits="userSpaceOnUse">
      <path class="snow-rim-full snow-rim-ice" d="M0 6h10V4h12V2h10V1h12v2h10v2h12V4h10V2h14v2h8v2h6v3H94v1h-6v2h-6V9H62v2h-8V9H34v1h-8v2h-6V9H0z"/>
      <path class="snow-rim-full snow-rim-body" d="M0 5h10V3h12V1h10V0h12v2h10v2h12V3h10V1h14v2h8v2h6v3H90v1h-6V8H60v1h-6V8H29v1h-8V8H0z"/>
      <path class="snow-rim-full snow-rim-white" d="M0 5h10V3h12V1h10V0h12v2h10v2h12V3h10V1h14v2h8v2h6v1H96V5h-8V3H76v2H66v1H53V4H43V2H32v1H23v2H12v2H0z"/>
      <path class="snow-rim-thin snow-rim-ice" d="M0 3h12V2h16V1h14v1h12v1h18V2h18v1h14v2H86v1h-6V5H32v1h-6V5H0z"/>
      <path class="snow-rim-thin snow-rim-body" d="M0 2h12V1h16V0h14v1h12v1h18V1h18v1h14v2H0z"/>
      <path class="snow-rim-thin snow-rim-white" d="M0 2h12V1h16V0h14v1h12v1h18V1h18v1h14v1H88V2H72v1H53V2H40V1H29v1H13v1H0z"/>
    </pattern></defs><rect width="100%" height="12" fill="url(#${id})"/>`;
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

  function buildFrost(wash, w, h, snow) {
    const strength = snow === 3 ? .34 : .18;
    wash.fillStyle = night ? '#8DB8E0' : '#E3F3FF';
    wash.globalAlpha = strength * .72;
    wash.fillRect(0, 0, w, h);
    wash.globalAlpha = strength;
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const edge = Math.min(x, y, w - x, h - y);
        const drifts = 1 + .23 * Math.sin(x / 52 + y / 38);
        const density = 1 + 13 * Math.max(0, 1 - edge / (200 * drifts)) ** 1.3;
        if (dither(x, y) < density) wash.fillRect(x, y, 2, 2);
      }
    }
  }

  function drawFrost(ctx, w, h, snow) {
    const image = raster(['frost', w, h, snow], w, h, ctx => buildFrost(ctx, w, h, snow));
    ctx.drawImage(image, 0, 0);
  }

  const cloudBands = [
    [.84, .14], [.38, .24], [.93, .48], [.44, .66], [.72, .83],
    [.58, .10], [.21, .43], [.63, .51], [.89, .71]
  ];

  function paintCloud(ctx, width, height, variant, shadow) {
    const peak = .32 + (variant % 3) * .12;
    const domes = [
      [.13, .17, .38], [.25, .20, .55], [peak, .23, .96],
      [peak + .23, .21, .71], [.83, .18, .53], [.93, .10, .31]
    ];
    const palette = shadow
      ? Array(3).fill(night ? 'rgba(4,9,16,.30)' : 'rgba(36,54,64,.16)')
      : night
        ? ['rgba(126,158,184,.38)', 'rgba(74,101,122,.34)', 'rgba(42,62,79,.32)']
        : ['rgba(255,255,255,.62)', 'rgba(229,239,246,.54)', 'rgba(179,199,214,.46)'];
    for (let x = 0; x < width; x += 4) {
      const u = (x + 2) / width;
      let top = height;
      let bottom = 0;
      for (const [center, radius, rise] of domes) {
        const dx = (u - center) / radius;
        if (Math.abs(dx) >= 1) continue;
        const arc = Math.sqrt(1 - dx * dx);
        top = Math.min(top, height * (.74 - .72 * rise * arc));
        bottom = Math.max(bottom, height * (.74 + .25 * arc));
      }
      if (top >= bottom) continue;
      top = Math.round(top / 4) * 4;
      bottom = Math.round(bottom / 4) * 4;
      const depth = bottom - top;
      const crest = Math.max(4, Math.round(depth * .27 / 4) * 4);
      const belly = Math.round(depth * .74 / 4) * 4;
      ctx.fillStyle = palette[0];
      ctx.fillRect(x, top, 4, shadow ? depth : crest);
      if (shadow) continue;
      ctx.fillStyle = palette[1];
      ctx.fillRect(x, top + crest, 4, Math.max(0, belly - crest));
      ctx.fillStyle = palette[2];
      ctx.fillRect(x, top + Math.max(crest, belly), 4, Math.max(0, depth - Math.max(crest, belly)));
    }
  }

  function drawClouds(ground, sky, w, h, level) {
    for (let i = 0; i < (level === 1 ? 5 : 9); i++) {
      const width = 120 + (i * 76 + 140) % 144;
      const height = 48 + (i * 20 + 32) % 36;
      const [u, v] = cloudBands[i];
      const x = Math.round((wrap(u * w + width / 2 + elapsed * (6 + i), w + width + 32) - width) / 4) * 4;
      const y = Math.round((v * h - height / 2) / 4) * 4;
      const body = raster(['cloud', i], width, height, ctx => paintCloud(ctx, width, height, i, false));
      const shadow = raster(['cloud-shadow', i], width, height, ctx => paintCloud(ctx, width, height, i, true));
      ground.drawImage(shadow, x + 26, y + 38);
      sky.drawImage(body, x, y);
    }
  }

  function paintMistTile(ctx, width, height, color) {
    ctx.fillStyle = color;
    for (let x = 0; x < width; x += 2) {
      const wave = 2 * Math.PI * x / width;
      const center = height / 2 + Math.sin(wave) * 18 + Math.sin(2 * wave + 1) * 9;
      const spread = 45 + Math.cos(wave + 1) * 13;
      for (let y = 0; y < height; y += 2) {
        const distance = (y - center) / spread;
        const density = 15 * Math.max(0, 1 - distance * distance) ** 2;
        if (dither(x, y) < density) ctx.fillRect(x, y, 2, 2);
      }
    }
  }

  function drawFog(ground, sky, w, h, level) {
    const rgb = night ? '142,176,194' : '238,244,243';
    const vapor = alpha => 'rgba(' + rgb + ',' + alpha + ')';
    const veil = raster(['fog-veil', w, h, level], w, h, ctx => {
      ctx.scale(w, h);
      const gradient = ctx.createRadialGradient(.5, .46, .08, .5, .46, .71);
      gradient.addColorStop(0, vapor(night ? .18 : level === 2 ? .36 : .22));
      gradient.addColorStop(1, vapor(night ? (level === 2 ? .40 : .30) : level === 2 ? .68 : .48));
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 1, 1);
    });
    ground.drawImage(veil, 0, 0);

    const upper = raster(['fog-upper', w, h, level], w, h, ctx => {
      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, vapor(.07));
      gradient.addColorStop(.42, vapor(.05));
      gradient.addColorStop(1, vapor(level === 2 ? .22 : .14));
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
    });
    sky.drawImage(upper, 0, 0);

    const width = 512;
    const height = 192;
    // The darker day stratum gives pale terrain enough contrast to show the mist moving.
    const tile = raster(['fog-tile'], width, height, ctx => paintMistTile(ctx, width, height, night ? '#B9D0D9' : '#A4BAC1'));
    const shimmer = raster(['fog-shimmer'], width, height, ctx => paintMistTile(ctx, width, height, night ? '#C1D7E1' : '#FFFFFF'));
    for (const [i, speed] of [4, 7, -3].entries()) {
      const offset = snap(wrap(elapsed * speed + i * 146, width));
      const y = snap(h * (.28 + i * .28) - height / 2 + Math.sin(elapsed * .22 + i * 2) * 10);
      ground.globalAlpha = (level === 2 ? .19 : .12) + i * .025;
      sky.globalAlpha = (level === 2 ? .11 : .07) + i * .023;
      for (let x = offset - width; x < w; x += width) {
        ground.drawImage(tile, x, y);
        sky.drawImage(shimmer, x, y + 20);
      }
    }
    ground.globalAlpha = sky.globalAlpha = 1;
  }

  function resetParticles() {
    const { primary, level, windLevel } = effect;
    const count = {
      clear: 7, snow: [0, 55, 140, 240][level], rain: [0, 65, 155, 250][level], thunder: 250
    }[primary] || 0;
    const scale = mobile.matches ? .55 : 1;
    const groups = [
      [primary === 'thunder' ? 'rain' : primary, count],
      ['ripple', isRain() ? [0, 8, 20, 36][level] : 0],
      ['wind', [0, 12, 22, 34][windLevel]],
      ['dust', [0, 0, 14, 36][windLevel]]
    ];
    const budget = mobile.matches ? 145 : 280;
    const rain = isRain();
    const impactReserve = rain ? Math.round((level === 3 ? 24 : level === 2 ? 20 : 8) * scale) : 0;
    const windReserve = rain && windLevel ? Math.round((windLevel === 1 ? 6 : 10) * scale) : 0;
    particles = [];
    for (const [kind, amount] of groups) {
      const desired = Math.round(amount * scale);
      const available = budget - particles.length;
      // Keep secondary wind visible during precipitation without crowding out impacts.
      const reserve = kind === 'rain' ? impactReserve + windReserve : kind === 'ripple' ? windReserve : 0;
      const length = Math.max(0, Math.min(desired, available - reserve));
      for (let i = 0; i < length; i++) {
        particles.push({ kind, u: Math.random(), v: Math.random(), phase: Math.random(), size: i % 10 });
      }
    }
  }

  function paintFlake(ctx, size, tier) {
    const pixels = tier === 2
      ? size === 8 ? ['..#..', '..#..', '#####', '..#..', '..#..']
        : ['#..#..#', '.#.#.#.', '..###..', '#######', '..###..', '.#.#.#.', '#..#..#']
      : null;
    const side = tier === 0 ? 2 : 3 + size % 2;
    const paint = offset => {
      if (!pixels) {
        ctx.fillRect(offset, offset, side, side);
        return;
      }
      pixels.forEach((row, y) => {
        for (let x = 0; x < row.length; x++) {
          if (row[x] === '#') ctx.fillRect(x + offset, y + offset, 1, 1);
        }
      });
    };
    if (!night) {
      ctx.fillStyle = '#6D98C2';
      ctx.globalAlpha = .85;
      paint(1);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = (night ? ['#F4FAFF', '#B6E0FF'] : ['#FFFFFF', '#D6EBFF', '#99C2E8'])[size % (night ? 2 : 3)];
    paint(0);
  }

  function drawSnow(sky, p, w, h) {
    const { level, windLevel } = effect;
    const { u, v, phase, size } = p;
    const tier = size < 4 ? 0 : size >= 8 && level >= 2 ? 2 : 1;
    const speed = .75 + phase * .55;
    const sway = Math.sin(elapsed * (1 + tier * .5) + phase * 12) * (5 + tier * 8);
    const x = snap(wrap(u * w + elapsed * (8 + tier * 14 + level * 5 + windLevel * 12) * speed + sway, w + 16) - 8);
    const y = snap(wrap(v * h + elapsed * (18 + tier * 27 + level * 6) * speed, h + 16) - 8);
    const flake = raster(['flake', size, tier], 8, 8, ctx => paintFlake(ctx, size, tier));
    sky.globalAlpha = [.55, .80, .94][tier] + phase * .06;
    sky.drawImage(flake, x, y);
  }

  function paintRain(ctx, steps, drift) {
    const near = steps >= 12;
    for (let j = 0; j < steps; j++) {
      const progress = j / (steps - 1);
      const x = snap(j * drift);
      const tip = j === steps - 1;
      ctx.globalAlpha = tip ? .85 : .45 + progress * .25;
      ctx.fillStyle = night ? '#7CCBFF' : progress < .42 ? '#6CB2E0' : '#3B82B8';
      ctx.fillRect(x, j * 2, near && progress > .52 ? 4 : 2, 2);
      if (tip) {
        ctx.fillStyle = night ? '#DDF4FF' : '#D6F0FF';
        ctx.fillRect(x + (near ? 2 : 1), j * 2, near ? 2 : 1, 2);
      }
    }
  }

  function drawRain(sky, p, w, h) {
    const { level, windLevel } = effect;
    const { u, v, phase, size } = p;
    const steps = 7 + size;
    const drift = .5 + windLevel * .3;
    const speed = (285 + level * 72) * (.78 + phase * .45 + (size >= 5 ? .24 : 0));
    const x = snap(wrap(u * w + elapsed * speed * drift / 2, w + 48) - 24);
    const y = snap(wrap(v * h + elapsed * speed, h + 40) - 36);
    const streak = raster(['rain', steps, windLevel], 32, 32, ctx => paintRain(ctx, steps, drift));
    sky.globalAlpha = size >= 5 ? 1 : .76;
    sky.drawImage(streak, x, y);
  }

  function drawRipple(ground, p, w, h) {
    const time = elapsed * (.72 + p.u * .32) + p.phase;
    const cycle = time % 1;
    const impact = Math.floor(time);
    const x = snap(wrap(p.u + impact * .618, 1) * w);
    const y = snap(wrap(p.v + impact * .382, 1) * h);
    ground.fillStyle = night ? '#A9DFFF' : '#397BAC';
    for (let i = 0; i < 3; i++) {
      const age = cycle - i * .17;
      if (age < 0) continue;
      const radius = snap(4 + 11 * Math.min(1, age * 1.12));
      const shoulder = Math.max(2, snap(radius * .52));
      const rise = Math.max(2, snap(radius * .42));
      ground.globalAlpha = .72 * (1 - cycle) * (1 - i * .19);
      for (const offset of [-1, 1]) {
        ground.fillRect(x - shoulder, y + offset * rise, shoulder * 2, 2);
        if (rise > 2) {
          ground.fillRect(x - radius + 2, y + offset * (rise - 2), radius - shoulder, 2);
          ground.fillRect(x + shoulder - 2, y + offset * (rise - 2), radius - shoulder, 2);
        }
      }
      ground.fillRect(x - radius, y, 2, 2);
      ground.fillRect(x + radius - 2, y, 2, 2);
    }
    if (cycle < .25) {
      ground.globalAlpha = .92 * (1 - cycle);
      ground.fillStyle = '#FFFFFF';
      ground.fillRect(x, y, 2, 2);
    }
    ground.globalAlpha = 1;
  }

  const curl = [[0, 4], [0, 2], [2, 0], [4, 0], [6, 2], [6, 4], [4, 6], [2, 6], [2, 4]];

  function paintGust(ctx, length, shape, hero) {
    const baseline = 12;
    let previous = baseline;
    for (let j = 0; j < length; j += 2) {
      const progress = j / length;
      const wave = Math.sin(progress * 7 + shape * Math.PI / 6) - Math.sin(shape * Math.PI / 6);
      const rise = Math.sin(progress * Math.PI / 2) * 5;
      const y = baseline + snap(wave * 3 - rise);
      ctx.fillStyle = night ? '#9ED8FF' : '#4C7385';
      ctx.globalAlpha = .58 + .14 * Math.sin(progress * Math.PI);
      ctx.fillRect(j + 8, Math.min(y, previous) + 2, 2, 2 + Math.abs(y - previous));
      ctx.fillStyle = '#FFFFFF';
      ctx.globalAlpha = .72 + .18 * Math.sin(progress * Math.PI);
      ctx.fillRect(j + 8, y, 2, 2);
      previous = y;
    }
    if (hero) {
      for (const [x, y] of curl) {
        ctx.fillStyle = night ? '#9ED8FF' : '#4C7385';
        ctx.globalAlpha = .63;
        ctx.fillRect(x, baseline - 4 + y, 2, 2);
        ctx.globalAlpha = .85;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(x, baseline - 6 + y, 2, 2);
      }
    }
  }

  function drawWind(sky, p, w, h) {
    const { u, v, phase, size } = p;
    const length = 80 + size * 14;
    const surge = elapsed * 1.45 + phase * Math.PI * 2;
    const speed = (72 + effect.windLevel * 39) * (.8 + phase * .4);
    const x = snap(wrap(u * w + elapsed * speed + Math.sin(surge) * 17, w + length + 24) - length - 16);
    const y = snap(v * h + Math.sin(elapsed + phase * 12) * 10) - 12;
    const shape = wrap(Math.floor(elapsed * 3 + size), 12);
    const ribbon = raster(['gust', size, shape], length + 8, 28, ctx => paintGust(ctx, length, shape, size < 3));
    sky.globalAlpha = (.78 + .22 * Math.sin(surge)) * (isRain() ? .43 : 1);
    sky.drawImage(ribbon, x, y);
  }

  function drawParticle(ground, sky, p, w, h) {
    switch (p.kind) {
      case 'snow': drawSnow(sky, p, w, h); break;
      case 'rain': drawRain(sky, p, w, h); break;
      case 'ripple': drawRipple(ground, p, w, h); break;
      case 'wind': drawWind(sky, p, w, h); break;
      case 'dust': {
        const x = snap(wrap(p.u * w + elapsed * (213 + p.phase * 130), w + 4) - 4);
        const y = snap(p.v * h + Math.sin(elapsed * 4 + p.phase * 14) * 11);
        sky.globalAlpha = .58 + p.phase * .32;
        sky.fillStyle = ['#C79458', '#629478', '#FFFFFF'][p.size % 3];
        sky.fillRect(x, y, p.size % 2 ? 4 : 2, 2);
        break;
      }
      case 'clear': {
        const x = snap(wrap(p.u * w + elapsed * 4, w));
        const y = snap(p.v * h * .27 + Math.sin(elapsed + p.phase * 6) * 4);
        sky.fillStyle = night ? '#C9E3F7' : '#E6B76E';
        sky.globalAlpha = .21 + .09 * Math.sin(elapsed + p.phase * 12);
        sky.fillRect(x, y, 2, 2);
        break;
      }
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
    if (primary === 'cloudy') drawClouds(ground, sky, w, h, level);
    if (primary === 'fog') drawFog(ground, sky, w, h, level);
    if (isRain() && level >= 2) {
      ground.fillStyle = night ? '#608CB0' : '#416D90';
      ground.globalAlpha = level === 3 ? .14 : .08;
      ground.fillRect(0, 0, w, h);
      ground.globalAlpha = 1;
    }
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
      rasters.clear();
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
    rasters.clear();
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
      const nextNight = theme === 'night';
      if (night !== nextNight) rasters.clear();
      night = nextNight;
      refresh();
    }
  };
}
