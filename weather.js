function createRouteWeather(places, { onLocationWeatherChange = () => {} } = {}) {
  const cityNames = {
    hangzhou: '杭州', tianshui: '天水', xining: '西宁', delhi: '德令哈',
    da: '大柴旦', dun: '敦煌', zhangye: '张掖', xian: '西安'
  };
  const cities = Object.fromEntries(Object.entries(cityNames).map(([id, name]) => {
    const [, lng, lat] = places[id];
    return [id, { name, lat, lng, key: id }];
  }));
  const dayCities = ['xining', 'tianshui', 'xining', 'delhi', 'da', 'dun', 'dun', 'dun', 'zhangye', 'xian', 'hangzhou'];
  const cacheName = 'qinggan-roadbook-weather-v1';
  const cacheDuration = 15 * 60 * 1000;
  const timeZone = 'Asia/Shanghai';
  const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone });
  const localTime = new Intl.DateTimeFormat('zh-CN', { timeZone, timeStyle: 'short', hourCycle: 'h23' });
  const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone, weekday: 'short' });
  const cache = new Map();
  const pending = new Map();
  try {
    for (const [key, value] of Object.entries(JSON.parse(localStorage.getItem(cacheName)) || {})) {
      if (Number.isFinite(value?.at) && value.weather?.current && Array.isArray(value.weather.days)) {
        cache.set(key, value);
      }
    }
  } catch {
    // Storage may be blocked or cleared independently of this page.
  }

  const trigger = document.getElementById('weather-trigger');
  const dialog = document.getElementById('weather-dialog');
  const inDialog = selector => dialog.querySelector(selector);
  const cityStrip = inDialog('.weather-cities');
  const report = inDialog('#weather-report');
  const status = inDialog('#weather-status');
  const refresh = inDialog('#weather-refresh');
  const badgeIcon = document.getElementById('weather-badge-icon');
  const badgeCity = document.getElementById('weather-badge-city');
  const badgeTemp = document.getElementById('weather-badge-temp');

  let routeDay;
  let autoCity = 'xining';
  let pinnedCity;
  let gps;
  let viewRequest = 0;
  let gpsRequest = 0;
  let gpsSyncedKey = '';
  let gpsSyncedAt = 0;
  let selectedHour;

  const activeId = () => pinnedCity || autoCity;
  const activeCity = () => activeId() === 'gps' ? gps : cities[activeId()];
  const finite = Number.isFinite;
  const numeric = value => value == null || String(value).trim() === '' || !finite(Number(value)) ? null : Number(value);
  const temperature = value => finite(value) ? Math.round(value) + '°' : '--°';
  const amount = value => Number(value.toFixed(1));

  const conditions = {
    0: ['clear', '晴'], 1: ['partly-cloudy', '多云'], 2: ['partly-cloudy', '多云'], 3: ['cloudy', '阴'],
    45: ['fog', '雾'], 48: ['fog', '雾'],
    51: ['rain', '毛毛雨'], 53: ['rain', '毛毛雨'], 55: ['rain', '毛毛雨'],
    56: ['rain', '冻雨'], 57: ['rain', '冻雨'],
    61: ['rain', '小雨'], 63: ['rain', '中雨'], 65: ['rain', '大雨'],
    66: ['rain', '冻雨'], 67: ['rain', '冻雨'],
    71: ['snow', '小雪'], 73: ['snow', '中雪'], 75: ['snow', '大雪'], 77: ['snow', '雪粒'],
    80: ['rain', '阵雨'], 81: ['rain', '阵雨'], 82: ['rain', '阵雨'],
    85: ['snow', '阵雪'], 86: ['snow', '阵雪'],
    95: ['thunder', '雷阵雨'], 96: ['thunder', '雷阵雨'], 99: ['thunder', '雷阵雨']
  };

  function condition(code, isDay = true) {
    const [type, label] = conditions[code] || ['unknown', '天气待更新'];
    const suffix = type === 'clear' || type === 'partly-cloudy' ? (isDay ? '-day' : '-night') : '';
    return { icon: type + suffix, label, code };
  }

  function amapCondition(label, isDay) {
    if (typeof label !== 'string') return condition(null);
    if (/雷/.test(label)) return condition(95);
    if (/冻雨/.test(label)) return condition(66);
    if (/阵雪/.test(label)) return condition(85);
    if (/大雪|暴雪/.test(label)) return condition(75);
    if (/中雪/.test(label)) return condition(73);
    if (/雪/.test(label)) return condition(71);
    if (/阵雨/.test(label)) return condition(80);
    if (/大雨|暴雨/.test(label)) return condition(65);
    if (/中雨/.test(label)) return condition(63);
    if (/雨/.test(label)) return condition(61);
    if (/雾|霾/.test(label)) return condition(45);
    if (/多云|少云/.test(label)) return condition(2, isDay);
    if (/阴/.test(label)) return condition(3);
    if (/晴/.test(label)) return condition(0, isDay);
    return condition(null);
  }

  const sun = `<path fill="#FFA62B" d="M6 4h4v1h2v2h1v3h-1v2h-2v1H6v-1H4v-2H3V7h1V5h2z"/>
    <path fill="#FFD24C" d="M6 5h4v1h1v5h-1v1H6v-1H5V6h1z"/><path fill="#FFF3B0" d="M6 6h3v1H7v2H6z"/>
    <path class="weather-spark" fill="#FFD24C" d="M7 0h2v3H7zM7 14h2v2H7zM0 7h2v2H0zM14 7h2v2h-2zM2 2h2v2H2zM12 2h2v2h-2zM2 12h2v2H2zM12 12h2v2h-2z"/>`;
  const moon = `<path fill="#C6E4FF" d="M6 2h4v1H8v2H7v4h1v2h2v1h3v1h-2v1H5v-1H3v-2H2V6h1V4h1V3h2z"/>
    <path fill="#FFE082" d="M6 3h2v1H7v2H6v4h1v2h2v1H5v-1H4v-2H3V6h1V4h2z"/>
    <path fill="#FFF6CC" d="M5 5h1v3H5v2H4V6h1z"/><path class="weather-spark" fill="#FFF6CC" d="M12 2h1v3h-1zM11 3h3v1h-3zM14 7h2v2h-2zM10 7h1v1h-1z"/>`;

  function cloud(dark = false) {
    return `<path fill="${dark ? '#586E87' : '#99AEBD'}" d="M6 4h4v1h2v2h2v1h2v4h-1v1H2v-1H0V9h1V8h2V6h2V5h1z"/>
      <path fill="${dark ? '#8196AC' : '#DCE6EE'}" d="M6 5h4v1h2v2h2v1h1v2H1V9h3V7h2z"/>
      <path fill="${dark ? '#A6B7C8' : '#FFFFFF'}" d="M6 5h4v1h1v1H7v1H5V7h1zM2 9h3v1H2z"/>`;
  }

  const icons = {
    'clear-day': sun,
    'clear-night': moon,
    'partly-cloudy-day': `<g transform="translate(5 0) scale(.625)">${sun}</g><g transform="translate(1 5) scale(.875)">${cloud()}</g>`,
    'partly-cloudy-night': `<g transform="translate(5 0) scale(.625)">${moon}</g><g transform="translate(1 5) scale(.875)">${cloud()}</g>`,
    cloudy: `<g class="weather-cloud" transform="translate(0 1)">${cloud()}</g>`,
    fog: `<g class="weather-spark" fill="#99AEBD"><path d="M3 4h10v2H3zM1 7h12v2H1zM5 10h10v2H5zM2 13h9v1H2z"/>
      <path fill="#DCE6EE" d="M5 4h7v1H5zM2 7h8v1H2zM7 10h6v1H7z"/></g>`,
    rain: `<g transform="translate(0 -3)">${cloud()}</g>
      <path class="weather-fall" fill="#59B8EE" d="M4 10h1v2H4zM9 11h1v2H9zM13 10h1v2h-1z"/>
      <path class="weather-fall weather-fall-alt" fill="#A4DCFA" d="M2 12h1v2H2zM6 12h1v2H6zM11 12h1v2h-1z"/>`,
    snow: `<g transform="translate(0 -3)">${cloud()}</g>
      <path class="weather-fall" fill="#FFFFFF" d="M4 10h2v2H4zM10 11h2v2h-2zM14 10h1v1h-1z"/>
      <path class="weather-fall weather-fall-alt" fill="#D0EEFF" d="M2 13h1v1H2zM7 12h2v2H7zM13 13h1v1h-1z"/>`,
    thunder: `<g transform="translate(0 -3)">${cloud(true)}</g>
      <g class="weather-spark"><path fill="#FFA62B" d="M8 8h4v2h-1v1h2v1h-2v1H9v2H7v-3H5v-1h1v-1h1V9h1z"/>
      <path fill="#FFE169" d="M8 8h3v1h-1v2h2v1H9v2H8v-2H6v-1h1v-1h1z"/></g>`,
    unknown: '<path fill="#99AEBD" d="M3 7h2v2H3zM7 7h2v2H7zM11 7h2v2h-2z"/>'
  };

  function icon(name) {
    return `<svg class="weather-pixel" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${icons[name] || icons.unknown}</svg>`;
  }

  async function openMeteo(city) {
    const query = new URLSearchParams({
      latitude: city.lat, longitude: city.lng,
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,snowfall,weather_code,wind_speed_10m,cloud_cover,is_day',
      hourly: 'temperature_2m,precipitation_probability,precipitation,rain,snowfall',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,precipitation_probability_max',
      timezone: timeZone, forecast_days: 5
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch('https://api.open-meteo.com/v1/forecast?' + query, { signal: controller.signal });
      if (!response.ok) throw new Error('Open-Meteo unavailable');
      const { current, hourly, daily } = await response.json();
      if (!finite(current?.temperature_2m) || !(daily?.time?.length >= 5) || !(hourly?.time?.length >= 24)) {
        throw new Error('Incomplete Open-Meteo forecast');
      }
      // Convert reported interval totals to hourly rates for the map atmosphere.
      const perHour = 3600 / (current.interval > 0 ? current.interval : 900);
      return {
        source: 'Open-Meteo',
        current: {
          ...condition(current.weather_code, current.is_day !== 0),
          time: current.time, temp: current.temperature_2m, feels: current.apparent_temperature,
          wind: current.wind_speed_10m, humidity: current.relative_humidity_2m,
          cloud_cover: current.cloud_cover, snow: (current.snowfall ?? 0) * perHour,
          rain: (current.rain ?? 0) * perHour, precip: (current.precipitation ?? 0) * perHour
        },
        hours: hourly.time.slice(0, 24).map((time, i) => ({
          time, temp: hourly.temperature_2m[i], probability: hourly.precipitation_probability[i],
          precip: hourly.precipitation[i], rain: hourly.rain[i], snow: hourly.snowfall[i]
        })),
        days: daily.time.slice(0, 5).map((date, i) => ({
          date, ...condition(daily.weather_code[i]),
          min: daily.temperature_2m_min[i], max: daily.temperature_2m_max[i],
          probability: daily.precipitation_probability_max[i], precip: daily.precipitation_sum[i],
          snow: daily.snowfall_sum[i]
        }))
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function amapWeather(city) {
    const amap = window.AMap;
    if (!amap?.plugin) throw new Error('AMap unavailable');
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('AMap weather timed out')), 6500);
    });
    async function read() {
      await new Promise(resolve => amap.plugin(city.isGps ? ['AMap.Weather', 'AMap.Geocoder'] : ['AMap.Weather'], resolve));
      let name = city.name;
      if (city.isGps) {
        const [lat, lng] = city.amapPoint || [city.lat, city.lng];
        name = await new Promise((resolve, reject) => {
          new amap.Geocoder().getAddress([lng, lat], (state, data) => {
            const district = data?.regeocode?.addressComponent?.adcode;
            if (state === 'complete' && district) resolve(district);
            else reject(new Error('AMap district unavailable'));
          });
        });
      }
      const service = new amap.Weather();
      const call = method => new Promise((resolve, reject) => {
        service[method](name, (error, result) => error ? reject(error) : resolve(result));
      });
      const [live, forecast] = await Promise.allSettled([call('getLive'), call('getForecast')]);
      const data = live.value;
      if (numeric(data?.temperature) === null) throw new Error('Incomplete AMap live weather');
      const hour = Number(localTime.format().slice(0, 2));
      return {
        source: '高德天气兜底', hourlyPrecipUnavailable: true,
        current: {
          ...amapCondition(data.weather, hour >= 6 && hour < 19),
          temp: numeric(data.temperature), humidity: numeric(data.humidity),
          windLevel: /^[≤<]?\d{1,2}(?:-\d{1,2})?$/.test(data.windPower) ? data.windPower : ''
        },
        days: (forecast.value?.forecasts || []).slice(0, 5).map(day => ({
          ...amapCondition(day.dayWeather), date: day.date,
          min: numeric(day.nightTemp), max: numeric(day.dayTemp)
        }))
      };
    }
    try {
      return await Promise.race([read(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function readWeather(city, force) {
    const cached = cache.get(city.key);
    if (!force && cached && Date.now() - cached.at < cacheDuration &&
        localDate.format(cached.at) === localDate.format()) return cached;
    if (pending.has(city.key)) return pending.get(city.key);

    const request = (async () => {
      let weather;
      try {
        weather = await openMeteo(city);
      } catch {
        try {
          weather = await amapWeather(city);
        } catch {
          return cached ? { ...cached, stale: true } : null;
        }
      }
      const entry = { at: Date.now(), weather };
      cache.set(city.key, entry);
      // Keep route cities and the ten latest GPS forecast cells.
      const oldFixes = [...cache.keys()].filter(key => key.startsWith('gps:')).slice(0, -10);
      for (const key of oldFixes) cache.delete(key);
      try {
        localStorage.setItem(cacheName, JSON.stringify(Object.fromEntries(cache)));
      } catch {
        // The in-memory cache still works.
      }
      return entry;
    })();
    pending.set(city.key, request);
    try {
      return await request;
    } finally {
      pending.delete(city.key);
    }
  }

  function renderCities() {
    let gpsButton = cityStrip.querySelector('[data-city="gps"]');
    if (gps && !gpsButton) {
      gpsButton = document.createElement('button');
      gpsButton.type = 'button';
      gpsButton.dataset.city = 'gps';
      gpsButton.textContent = gps.name;
      cityStrip.prepend(gpsButton);
    } else if (!gps && gpsButton) {
      if (document.activeElement === gpsButton) cityStrip.querySelector('[data-city="xining"]').focus();
      gpsButton.remove();
    }
    for (const button of cityStrip.children) {
      button.setAttribute('aria-pressed', String(button.dataset.city === activeId()));
    }
  }

  function renderHero(city, current, today) {
    const wind = finite(current.wind) ? amount(current.wind) + ' km/h' : current.windLevel ? current.windLevel + ' 级' : '—';
    const hero = inDialog('.weather-hero');
    hero.innerHTML = `
      <div class="weather-now">${icon(current.icon)}<strong>${temperature(current.temp)}</strong>
       <div><h3></h3><p>${today ? `最高 ${temperature(today.max)} · 最低 ${temperature(today.min)}` : '当日温差待更新'}</p></div>
      </div>
      <div class="weather-stats">
       <span>体感 ${finite(current.feels) ? temperature(current.feels) : '—'}</span>
       <span>风速 ${wind}</span><span>湿度 ${finite(current.humidity) ? current.humidity + '%' : '—'}</span>
      </div>`;
    hero.querySelector('h3').textContent = city.name + ' · ' + current.label;

    const warning = inDialog('.weather-alert');
    const freezing = finite(today?.min) && today.min <= 0;
    const lowNow = current.temp <= 0;
    const snowy = today?.snow > 0 || today?.icon === 'snow' || current.icon === 'snow';
    let warningText = '';
    if (snowy) warningText = '❄ 有降雪风险，注意防滑与路面结冰';
    else if (current.label === '冻雨') warningText = '❄ 当前有冻雨，注意路面结冰';
    else if (freezing || lowNow) {
      const low = freezing ? '今日最低 ' + Math.round(today.min) : '当前 ' + Math.round(current.temp);
      warningText = `❄ ${low}°C，注意高海拔桥梁与背阴弯道暗冰`;
    } else if (current.icon === 'fog') warningText = '❄ 当前有雾，注意低能见度路段';
    warning.textContent = warningText;
    warning.hidden = !warningText;
  }

  function precipSummary(today, hours) {
    const probability = finite(today.probability) ? '最高概率 ' + today.probability + '%' : '';
    const snow = today.snow;
    const total = today.precip;
    // Open-Meteo expresses 1 mm of snow water equivalent as 0.7 cm of snow.
    const snowWater = snow > 0 ? snow / 0.7 : 0;
    const measuredRain = hours.reduce((sum, hour) => sum + (hour.rain || 0), 0);
    const liquid = finite(total) ? Math.max(0, total - snowWater) : measuredRain;
    const parts = [];
    if (amount(liquid) > 0) parts.push(`降雨 ${amount(liquid)} mm`);
    if (snowWater > 0) parts.push(`降雪 ${amount(snow)} cm（约合 ${amount(snowWater)} mm）`);
    if (!parts.length) return (finite(total) ? '今日预计无明显降水' : '今日降水量待更新') + (probability ? `（${probability}）` : '');
    return '今日预计' + [...parts, probability].filter(Boolean).join(' · ');
  }

  function renderPrecip(weather, today) {
    const chart = inDialog('.weather-chart');
    const summary = inDialog('#weather-precip-summary');
    const bars = inDialog('.weather-bars');
    const readout = inDialog('.weather-readout');
    chart.hidden = true;
    bars.replaceChildren();
    if (weather.hourlyPrecipUnavailable) {
      summary.textContent = '高德备用源暂不提供逐小时降水量';
      return;
    }
    if (!today || weather.hours?.[0]?.time?.slice(0, 10) !== today.date) {
      summary.textContent = '今日逐小时降水待更新';
      return;
    }
    const { hours } = weather;
    summary.textContent = precipSummary(today, hours);
    chart.hidden = false;
    const peak = Math.max(1, ...hours.map(hour => hour.precip || 0));
    const currentHour = Number(localTime.format().slice(0, 2));
    for (const [index, hour] of hours.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'precip-bar';
      button.classList.toggle('is-snow', hour.snow > 0);
      if (index === currentHour) button.setAttribute('aria-current', 'time');
      button.style.setProperty('--probability', Math.min(100, hour.probability || 0) + '%');
      button.style.setProperty('--precipitation', (hour.precip || 0) / peak * 100 + '%');
      button.innerHTML = '<span class="precip-chance"></span><span class="precip-amount"></span>';
      const details = [
        String(index).padStart(2, '0') + ':00',
        finite(hour.probability) ? `降水概率 ${hour.probability}%` : '概率待更新',
        finite(hour.precip) ? `${amount(hour.precip)} mm` : '降水量待更新'
      ];
      if (hour.snow > 0) details.push(`雪 ${amount(hour.snow)} cm`);
      if (finite(hour.temp)) details.push(`${Math.round(hour.temp)}°C`);
      button.setAttribute('aria-label', details.join(' · '));
      button.addEventListener('pointerenter', event => {
        if (event.pointerType !== 'touch') readout.textContent = button.getAttribute('aria-label');
      });
      button.addEventListener('focus', () => readout.textContent = button.getAttribute('aria-label'));
      button.addEventListener('click', () => {
        selectedHour = index;
        selectHour();
      });
      bars.append(button);
    }
    function selectHour() {
      const index = selectedHour ?? currentHour;
      for (const [i, button] of [...bars.children].entries()) {
        button.setAttribute('aria-pressed', String(i === index));
      }
      readout.textContent = bars.children[index]?.getAttribute('aria-label') || '';
    }
    bars.onpointerleave = selectHour;
    selectHour();
  }

  function renderForecast(days, date, fallback) {
    const section = inDialog('.weather-days');
    section.replaceChildren();
    inDialog('#weather-forecast-title').textContent = fallback ? '未来天气预报' : '未来 5 天预报';
    if (!days.length) {
      section.textContent = '预报待更新';
      return;
    }
    const min5 = Math.min(...days.map(day => day.min).filter(finite));
    const max5 = Math.max(...days.map(day => day.max).filter(finite));
    const span = max5 - min5;
    for (const day of days) {
      const row = document.createElement('div');
      row.className = 'weather-day';
      row.innerHTML = `<span class="weather-day-label"><strong></strong><small></small></span>
        <span class="weather-day-icon">${icon(day.icon)}<small>${day.probability >= 15 ? day.probability + '%' : ''}</small></span>
        <span class="weather-min">${temperature(day.min)}</span>
        <span class="temp-track"><span class="temp-fill"></span></span>
        <span class="weather-max">${temperature(day.max)}</span>`;
      const dayDate = new Date(day.date + 'T12:00:00+08:00');
      if (finite(dayDate.getTime())) {
        const [, month, dayOfMonth] = day.date.split('-');
        row.querySelector('strong').textContent = day.date === date ? '今天' : weekday.format(dayDate);
        row.querySelector('.weather-day-label small').textContent = Number(month) + '/' + Number(dayOfMonth);
      }
      const dailyIcon = row.querySelector('.weather-day-icon');
      dailyIcon.title = day.label;
      dailyIcon.querySelector('svg').removeAttribute('aria-hidden');
      dailyIcon.querySelector('svg').setAttribute('role', 'img');
      dailyIcon.querySelector('svg').setAttribute('aria-label', day.label);
      const fill = row.querySelector('.temp-fill');
      if (finite(day.min) && finite(day.max)) {
        const left = span > 0 ? (day.min - min5) / span : 0.5;
        const width = span > 0 ? (day.max - day.min) / span : 0;
        fill.style.left = left * 100 + '%';
        fill.style.width = Math.max(0, width) * 100 + '%';
        fill.style.setProperty('--range-start', left * 100 + '%');
        fill.style.setProperty('--range-end', (left + width) * 100 + '%');
      } else {
        fill.hidden = true;
      }
      section.append(row);
    }
  }

  function render(city, entry) {
    const hasData = Boolean(entry);
    report.hidden = !hasData;
    badgeIcon.innerHTML = icon(entry?.weather.current.icon);
    badgeTemp.textContent = temperature(entry?.weather.current.temp);
    status.hidden = hasData;
    status.textContent = hasData ? '' : '暂时无法获取天气，请点击「刷新」重试。';
    if (!hasData) {
      inDialog('.weather-meta').hidden = true;
      if (city.isGps) onLocationWeatherChange(null);
      return;
    }

    const { weather, at, stale } = entry;
    const date = localDate.format();
    const today = weather.days.find(day => day.date === date);
    const olderDate = stale && localDate.format(at) !== date;
    if (city.isGps) onLocationWeatherChange({ current: weather.current, today });
    renderHero(city, weather.current, today);
    renderPrecip(weather, today);
    renderForecast(weather.days, date, weather.hourlyPrecipUnavailable);
    inDialog('.weather-meta').hidden = false;
    inDialog('.weather-meta').textContent =
      `更新于 ${olderDate ? localDate.format(at) + ' ' : ''}${localTime.format(at)} · 数据源：${weather.source}${stale ? ' · 离线缓存' : ''}`;
  }

  async function update({ force = false, changed = false } = {}) {
    const request = ++viewRequest;
    const city = activeCity();
    badgeCity.textContent = city.name;
    renderCities();
    if (changed) selectedHour = undefined;
    const cached = cache.get(city.key);
    if (cached) render(city, cached);
    else {
      badgeIcon.innerHTML = icon('unknown');
      badgeTemp.textContent = '--°';
      report.hidden = true;
      inDialog('.weather-meta').hidden = true;
      if (changed) onWeatherChange(null);
    }
    status.hidden = !force && Boolean(cached);
    status.textContent = '正在更新天气…';
    dialog.setAttribute('aria-busy', 'true');
    refresh.setAttribute('aria-disabled', 'true');
    const entry = await readWeather(city, force);
    if (request !== viewRequest) return;
    render(city, entry);
    dialog.removeAttribute('aria-busy');
    refresh.removeAttribute('aria-disabled');
  }

  function refreshVisibleWeather() {
    if (document.hidden || routeDay === undefined || dialog.hasAttribute('aria-busy')) return;
    const cached = cache.get(activeCity().key);
    if (!cached || Date.now() - cached.at >= cacheDuration) update();
  }
  setInterval(refreshVisibleWeather, cacheDuration);
  document.addEventListener('visibilitychange', refreshVisibleWeather);

  for (const [id, city] of Object.entries(cities)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.city = id;
    button.textContent = city.name;
    cityStrip.append(button);
  }
  cityStrip.addEventListener('click', event => {
    const id = event.target.closest('[data-city]')?.dataset.city;
    if (!id || id === activeId()) return;
    pinnedCity = id;
    update({ changed: true });
  });
  trigger.addEventListener('click', () => {
    if (dialog.open) return;
    dialog.showModal();
    cityStrip.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    update();
  });
  refresh.addEventListener('click', () => {
    if (!refresh.hasAttribute('aria-disabled')) update({ force: true });
  });
  inDialog('.scene-close').addEventListener('click', () => dialog.close());
  let backdropPress = false;
  dialog.addEventListener('pointerdown', event => { backdropPress = event.target === dialog; });
  dialog.addEventListener('click', event => {
    if (backdropPress && event.target === dialog) dialog.close();
    backdropPress = false;
  });
  dialog.addEventListener('close', () => {
    if (pinnedCity) {
      pinnedCity = undefined;
      update({ changed: true });
    }
    trigger.focus({ preventScroll: true });
  });

  return {
    syncDay(day, scope) {
      const route = day + ':' + scope;
      if (routeDay === route) return;
      routeDay = route;
      pinnedCity = undefined;
      autoCity = dayCities[day] || 'xining';
      update({ changed: true });
    },
    setGpsLocation(fix) {
      const previousKey = gps?.key;
      gps = fix && {
        ...fix, name: '当前位置', isGps: true,
        key: 'gps:' + fix.lat.toFixed(2) + ',' + fix.lng.toFixed(2)
      };
      if (!gps) {
        gpsRequest++;
        gpsSyncedKey = '';
        gpsSyncedAt = 0;
        onLocationWeatherChange(null);
        if (pinnedCity === 'gps') {
          pinnedCity = undefined;
          update({ changed: true });
        } else {
          renderCities();
        }
        return;
      }
      renderCities();
      if (pinnedCity === 'gps' && previousKey !== gps.key) {
        update({ changed: true });
      }
      const needsFetch = gps.key !== gpsSyncedKey || Date.now() - gpsSyncedAt >= cacheDuration;
      if (needsFetch) {
        const target = gps;
        const req = ++gpsRequest;
        readWeather(target, false).then(entry => {
          if (req !== gpsRequest || !gps || gps.key !== target.key) return;
          gpsSyncedKey = target.key;
          gpsSyncedAt = entry?.at || Date.now();
          if (!entry) {
            onLocationWeatherChange(null);
            return;
          }
          const today = entry.weather.days.find(day => day.date === localDate.format());
          onLocationWeatherChange({ current: entry.weather.current, today });
        });
      }
    }
  };
}
