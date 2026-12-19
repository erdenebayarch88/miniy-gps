/* Цаг агаар, нар·сар, загасны идэвх (Garmin Fenix "Hunt & Fish" маягийн solunar) */
'use strict';

const N = {
  tab: 'weather',
  day: 0,            // 0 = өнөөдөр, 1 = маргааш ...
  loading: false,
  place: null,       // null = миний байршил, эсвэл хадгалсан цэгийн id
};
const WEEKDAYS = ['Ням', 'Даваа', 'Мягмар', 'Лхагва', 'Пүрэв', 'Баасан', 'Бямба'];

/* ---------- helpers ---------- */
function nLoc() {
  if (N.place) {
    const p = state.points.find(x => x.id === N.place);
    if (p) return { lat: p.lat, lon: p.lon, src: 'Цэг: ' + p.name, key: 'weather:' + p.id, fixed: true };
    N.place = null;
  }
  const l = nLocMe(); l.key = 'weather'; return l;
}
function nLocMe() {
  if (state.me) return { lat: state.me.lat, lon: state.me.lon, src: 'Таны байршил' };
  if (map) { const c = map.getCenter(); return { lat: c.lat, lon: c.lng, src: 'Газрын зургийн төв (GPS олдоогүй)' }; }
  return { lat: 47.9185, lon: 106.9177, src: 'Улаанбаатар' };
}
const hm = (d) => d ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '—';
const utcOff = (d) => -d.getTimezoneOffset();
function dayStart(offsetDays) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offsetDays); return d; }
function dayLabel(d) {
  const today = dayStart(0), diff = Math.round((d - today) / 86400000);
  const name = diff === 0 ? 'Өнөөдөр' : diff === 1 ? 'Маргааш' : diff === -1 ? 'Өчигдөр' : WEEKDAYS[d.getDay()];
  return `${name}, ${d.getMonth() + 1}/${d.getDate()}`;
}

/* ---------- weather codes (WMO) ---------- */
const WMO = {
  0: ['☀️', 'Цэлмэг'], 1: ['🌤', 'Ихэнхдээ цэлмэг'], 2: ['⛅', 'Багавтар үүлтэй'], 3: ['☁️', 'Үүлэрхэг'],
  45: ['🌫', 'Манан'], 48: ['🌫', 'Цантай манан'],
  51: ['🌦', 'Бага шиврээ'], 53: ['🌦', 'Шиврээ'], 55: ['🌧', 'Их шиврээ'], 56: ['🌧', 'Хүйтэн шиврээ'], 57: ['🌧', 'Хүйтэн шиврээ'],
  61: ['🌦', 'Бага бороо'], 63: ['🌧', 'Бороо'], 65: ['🌧', 'Их бороо'], 66: ['🌧', 'Хүйтэн бороо'], 67: ['🌧', 'Их хүйтэн бороо'],
  71: ['🌨', 'Бага цас'], 73: ['🌨', 'Цас'], 75: ['❄️', 'Их цас'], 77: ['🌨', 'Мөхлөг цас'],
  80: ['🌦', 'Бага аадар'], 81: ['🌧', 'Аадар бороо'], 82: ['⛈', 'Хүчтэй аадар'],
  85: ['🌨', 'Бага цасан шуурга'], 86: ['❄️', 'Цасан шуурга'],
  95: ['⛈', 'Аянга цахилгаан'], 96: ['⛈', 'Аянга, мөндөр'], 99: ['⛈', 'Аянга, их мөндөр'],
};
const wmo = (c) => WMO[c] || ['❔', 'Тодорхойгүй'];
function windDir(deg) {
  if (deg == null) return '';
  return ['Хойд', 'Зүүн хойд', 'Зүүн', 'Зүүн өмнө', 'Өмнө', 'Баруун өмнө', 'Баруун', 'Баруун хойд'][Math.round(deg / 45) % 8];
}

/* ---------- weather fetch & cache ---------- */
async function fetchWeather(force, loc = nLoc(), silent = false, maxAgeMin = 60) {
  const cached = await DB.get('kv', loc.key);
  const fresh = cached && (Date.now() - cached.fetched < maxAgeMin * 60 * 1000) &&
    haversine([cached.lon, cached.lat], [loc.lon, loc.lat]) < 25000;
  if (!force && fresh) return;
  if (!navigator.onLine) { if (force) toast('Интернэт алга. Сүүлд татсан мэдээг харуулж байна.'); return; }
  if (!silent) { N.loading = true; renderNature(); }
  const params = new URLSearchParams({
    latitude: loc.lat.toFixed(4), longitude: loc.lon.toFixed(4), timezone: 'auto', forecast_days: '7', past_days: '7',
    wind_speed_unit: 'ms',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,pressure_msl,precipitation',
    hourly: 'temperature_2m,precipitation,snowfall,precipitation_probability,weather_code,wind_speed_10m,wind_direction_10m,pressure_msl',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,rain_sum,snowfall_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant',
  });
  try {
    const r = await fetch('https://api.open-meteo.com/v1/forecast?' + params);
    const data = await r.json();
    if (!r.ok || data.error) throw new Error(data.reason || ('HTTP ' + r.status));
    await DB.put('kv', { lat: loc.lat, lon: loc.lon, fetched: Date.now(), data }, loc.key);
  } catch (e) {
    if (!silent) toast('Цаг агаар татаж чадсангүй: ' + e.message, 4000);
  } finally {
    if (!silent) N.loading = false;
  }
}

// Интернэттэй үед бүх хадгалсан цэгийн мэдээг урьдчилан татаж хадгална (офлайн үед харахад)
let prefetching = false;
async function prefetchPoints() {
  if (prefetching || !navigator.onLine) return;
  prefetching = true;
  try {
    for (const p of state.points.slice(0, 50)) {
      await fetchWeather(false, { lat: p.lat, lon: p.lon, key: 'weather:' + p.id }, true, 180);
    }
  } finally { prefetching = false; }
}

// Open-Meteo returns local times like "2026-12-19T14:00" for the place (timezone=auto)
function wTime(s, utcOffsetSec) {
  const [d, t] = s.split('T'); const [Y, M, D] = d.split('-').map(Number); const [h, m] = (t || '00:00').split(':').map(Number);
  return new Date(Date.UTC(Y, M - 1, D, h, m) - utcOffsetSec * 1000);
}

function pressureTrend(data) {
  const H = data.hourly; if (!H || !H.pressure_msl) return null;
  const now = Date.now(); let idx = -1;
  for (let i = 0; i < H.time.length; i++) if (wTime(H.time[i], data.utc_offset_seconds) <= now) idx = i;
  if (idx < 3) return null;
  const p = H.pressure_msl[idx], p3 = H.pressure_msl[idx - 3], p24 = idx >= 24 ? H.pressure_msl[idx - 24] : null;
  if (p == null || p3 == null) return null;
  const d3 = p - p3;
  let txt, fish;
  if (d3 <= -1.5) { txt = 'Хурдан буурч байна ↓↓'; fish = 'Цаг агаар өөрчлөгдөхийн өмнө загас ихэвчлэн идэвхтэй иддэг.'; }
  else if (d3 <= -0.5) { txt = 'Аажим буурч байна ↓'; fish = 'Загас идэх магадлал сайн.'; }
  else if (d3 >= 1.5) { txt = 'Хурдан өсөж байна ↑↑'; fish = 'Хүйтэн фронтын дараа загас ихэвчлэн сул иддэг.'; }
  else if (d3 >= 0.5) { txt = 'Аажим өсөж байна ↑'; fish = 'Загас идэх нь дунд зэрэг.'; }
  else { txt = 'Тогтвортой →'; fish = 'Тогтвортой даралт: загас хэвийн иддэг.'; }
  return { p, d3, d24: p24 != null ? p - p24 : null, txt, fish };
}

function renderWeather(el, rec) {
  if (!rec) {
    el.innerHTML = `<div class="empty">${N.loading ? 'Татаж байна…' : 'Цаг агаарын мэдээ татаагүй байна. Интернэттэй үедээ "Шинэчлэх" дарна уу.'}</div>
      <div class="row"><button class="primary" id="w-refresh">Шинэчлэх</button></div>`;
    $('w-refresh').onclick = () => fetchWeather(true).then(renderNature);
    return;
  }
  const d = rec.data, off = d.utc_offset_seconds || 0, c = d.current || {};
  const ageMin = Math.round((Date.now() - rec.fetched) / 60000);
  const age = ageMin < 60 ? ageMin + ' мин' : ageMin < 2880 ? Math.round(ageMin / 60) + ' цаг' : Math.round(ageMin / 1440) + ' хоног';
  const loc = nLoc();
  const far = loc.fixed ? 0 : haversine([rec.lon, rec.lat], [loc.lon, loc.lat]);
  const pt = pressureTrend(d);
  const [cIc, cTx] = wmo(c.weather_code);

  // next 24h, every 3 hours
  const H = d.hourly, now = Date.now(); const hrs = [];
  for (let i = 0; i < H.time.length && hrs.length < 8; i++) {
    const t = wTime(H.time[i], off);
    if (t < now - 3600000) continue;
    if (hrs.length && (t - hrs[hrs.length - 1].t) < 3 * 3600000) continue;
    hrs.push({ t, temp: H.temperature_2m[i], pr: H.precipitation[i], sn: H.snowfall[i], pp: H.precipitation_probability[i], code: H.weather_code[i] });
  }
  const D = d.daily;
  const days = D.time.map((s, i) => ({
    t: wTime(s, off), code: D.weather_code[i], max: D.temperature_2m_max[i], min: D.temperature_2m_min[i],
    pr: D.precipitation_sum[i], rain: D.rain_sum[i], sn: D.snowfall_sum[i], pp: D.precipitation_probability_max[i],
    w: D.wind_speed_10m_max[i], g: D.wind_gusts_10m_max[i], wd: D.wind_direction_10m_dominant[i],
  })).filter(x => x.t >= dayStart(0) - 12 * 3600000);

  el.innerHTML = `
    <div class="w-now">
      <div class="w-big">${cIc} ${Math.round(c.temperature_2m)}°</div>
      <div><b>${cTx}</b><br><span class="muted small">Мэдрэгдэх ${Math.round(c.apparent_temperature)}° · Чийг ${c.relative_humidity_2m}%<br>
      Салхи ${c.wind_speed_10m?.toFixed(1)} м/с ${windDir(c.wind_direction_10m)}</span></div>
    </div>
    ${pt ? `<div class="w-press">Агаарын даралт <b>${Math.round(pt.p)} гПа</b> · ${pt.txt}<br><span class="muted small">3 цагт ${pt.d3 > 0 ? '+' : ''}${pt.d3.toFixed(1)}${pt.d24 != null ? `, 24 цагт ${pt.d24 > 0 ? '+' : ''}${pt.d24.toFixed(1)}` : ''} гПа</span></div>` : ''}
    <h3>Ойрын 24 цаг</h3>
    <div class="w-hours">${hrs.map(h => `<div class="w-h"><div class="muted small">${hm(h.t)}</div><div class="w-ic">${wmo(h.code)[0]}</div>
      <b>${Math.round(h.temp)}°</b><div class="small">${h.sn > 0 ? '❄ ' + h.sn.toFixed(1) + ' см' : h.pr > 0 ? '💧 ' + h.pr.toFixed(1) + ' мм' : '&nbsp;'}</div>
      <div class="muted small">${h.pp != null ? h.pp + '%' : ''}</div></div>`).join('')}</div>
    <h3>7 хоног</h3>
    ${days.map(x => `<div class="w-day">
      <div class="w-dn">${dayLabel(x.t)}</div><div class="w-ic">${wmo(x.code)[0]}</div>
      <div class="w-temp"><b>${Math.round(x.max)}°</b> / <span class="muted">${Math.round(x.min)}°</span></div>
      <div class="w-det small">${wmo(x.code)[1]}${x.sn > 0 ? ` · ❄ ${x.sn.toFixed(1)} см` : ''}${x.rain > 0 ? ` · 💧 ${x.rain.toFixed(1)} мм` : ''}${x.pp != null ? ` · ${x.pp}%` : ''}<br>
      <span class="muted">Салхи ${x.w?.toFixed(0)} м/с (шуурга ${x.g?.toFixed(0)}) ${windDir(x.wd)}</span></div></div>`).join('')}
    <p class="muted small">Татсан: ${age}-н өмнө${far > 25000 ? ` · ⚠️ Таны одоогийн байршлаас ${fmtDist(far)} зайтай газрын мэдээ` : ''}. Эх сурвалж: Open‑Meteo.</p>
    <div class="row"><button class="primary" id="w-refresh">${N.loading ? 'Татаж байна…' : 'Шинэчлэх'}</button></div>`;
  $('w-refresh').onclick = () => fetchWeather(true).then(renderNature);
}

/* ---------- moon & sun ---------- */
function moonPhaseInfo(p) {
  const names = [['🌑', 'Шинэ сар'], ['🌒', 'Өсөж буй хавирган сар'], ['🌓', 'Эхний хагас сар'], ['🌔', 'Өсөж буй товгор сар'],
    ['🌕', 'Тэргэл сар'], ['🌖', 'Хорогдож буй товгор сар'], ['🌗', 'Сүүлийн хагас сар'], ['🌘', 'Хорогдож буй хавирган сар']];
  return names[Math.round(p * 8) % 8];
}
function nextPhaseDate(from, target) { // target 0 = new, 0.5 = full
  for (let h = 1; h < 24 * 31; h++) {
    const t = new Date(from.getTime() + h * 3600000);
    const p = SunCalc.getMoonIllumination(t).phase;
    const pPrev = SunCalc.getMoonIllumination(new Date(t.getTime() - 3600000)).phase;
    if (target === 0 && pPrev > 0.9 && p < 0.1) return t;
    if (target === 0.5 && pPrev < 0.5 && p >= 0.5) return t;
  }
  return null;
}

function renderAstro(el) {
  const { lat, lon } = nLoc();
  const d0 = dayStart(N.day), noon = new Date(d0.getTime() + 12 * 3600000), off = utcOff(noon);
  const sun = SunCalc.getTimes(noon, lat, lon, 0, off);
  const moon = SunCalc.getMoonTimes(noon, lat, lon, off);
  const ill = SunCalc.getMoonIllumination(noon);
  const [mIc, mTx] = moonPhaseInfo(ill.phase);
  const dayLen = sun.sunset && sun.sunrise ? fmtTime(sun.sunset - sun.sunrise) : '—';
  const nNew = nextPhaseDate(d0, 0), nFull = nextPhaseDate(d0, 0.5);
  const md = (t) => t ? `${t.getMonth() + 1}/${t.getDate()} ${hm(t)}` : '—';
  el.innerHTML = `${dayNav()}
    <div class="a-grid">
      <div class="a-card"><div class="a-h">☀️ Нар</div>
        <div>Мандах <b>${hm(sun.sunrise)}</b></div><div>Шингэх <b>${hm(sun.sunset)}</b></div>
        <div class="muted small">Үүр цайх ${hm(sun.dawn)} · Бүрэнхий ${hm(sun.dusk)}</div>
        <div class="muted small">Өдрийн урт ${dayLen}</div></div>
      <div class="a-card"><div class="a-h">${mIc} Сар</div>
        <div>Мандах <b>${hm(moon.rise)}</b></div><div>Шингэх <b>${hm(moon.set)}</b></div>
        <div class="muted small">${moon.alwaysUp ? 'Өдөржин тэнгэрт' : moon.alwaysDown ? 'Өнөөдөр мандахгүй' : ''}</div>
        <div class="muted small">Оройн цэг ${hm(moon.transit)}</div></div>
    </div>
    <div class="a-card"><b>${mIc} ${mTx}</b> · гэрэлтэлт ${Math.round(ill.fraction * 100)}%<br>
      <span class="muted small">Дараагийн шинэ сар: ${md(nNew)} · Тэргэл сар: ${md(nFull)}</span></div>`;
  bindDayNav();
}

/* ---------- solunar / fish activity ---------- */
function solunarDay(d0, lat, lon, wx, water) {
  const noon = new Date(d0.getTime() + 12 * 3600000), off = utcOff(noon);
  const sun = SunCalc.getTimes(noon, lat, lon, 0, off);
  const moon = SunCalc.getMoonTimes(noon, lat, lon, off);
  const ill = SunCalc.getMoonIllumination(noon);
  const dist = SunCalc.getMoonPosition(noon, lat, lon).distance; // km

  // Major (≈2 цаг): сар оройн цэгт ба доод цэгт. Minor (≈1 цаг): сар мандах, шингэх.
  const periods = [];
  if (moon.transit) periods.push({ type: 'major', c: moon.transit, label: 'Сар оройд' });
  if (moon.lowerTransit) periods.push({ type: 'major', c: moon.lowerTransit, label: 'Сар доод цэгт' });
  if (moon.rise) periods.push({ type: 'minor', c: moon.rise, label: 'Сар мандах' });
  if (moon.set) periods.push({ type: 'minor', c: moon.set, label: 'Сар шингэх' });
  periods.forEach(p => {
    const half = p.type === 'major' ? 60 : 30;
    p.s = new Date(p.c.getTime() - half * 60000); p.e = new Date(p.c.getTime() + half * 60000);
  });
  periods.sort((a, b) => a.c - b.c);

  // Сарны үе: шинэ, тэргэл сарын үед хамгийн идэвхтэй (±3 хоног)
  const ph = ill.phase, dPh = Math.min(ph, Math.abs(ph - 0.5), 1 - ph); // 0..0.25
  const phaseScore = Math.max(0, 1 - dPh / 0.25);
  // Нар мандах/шингэхтэй давхцвал илүү сайн
  const sunEv = [sun.sunrise, sun.sunset].filter(Boolean);
  let overlap = 0;
  periods.forEach(p => sunEv.forEach(s => { const dm = Math.abs(p.c - s) / 60000; if (dm <= 60) { overlap = Math.max(overlap, p.type === 'major' ? 1 : 0.6); p.sunBoost = true; } }));
  // Сар дэлхийд ойр (перигей) үед бага зэрэг нэмэгдэнэ
  const perigee = Math.max(0, Math.min(1, (385000 - dist) / 28000));
  const solScore = 0.6 * phaseScore + 0.25 * overlap + 0.15 * perigee;

  // 15 минут тутмын идэвхийн муруй (сар, нар) × цаг агаарын нөлөө
  const slots = [], wf = [], solSlots = [];
  for (let i = 0; i < 96; i++) {
    const t = d0.getTime() + i * 15 * 60000 + 7.5 * 60000;
    let v = 0.08;
    periods.forEach(p => {
      const sig = p.type === 'major' ? 50 : 30, w = p.type === 'major' ? 1 : 0.6;
      const x = (t - p.c) / 60000; v = Math.max(v, w * Math.exp(-(x * x) / (2 * sig * sig)) * (p.sunBoost ? 1.15 : 1));
    });
    sunEv.forEach(s => { const x = (t - s) / 60000; v = Math.max(v, 0.4 * Math.exp(-(x * x) / (2 * 45 * 45))); });
    v = Math.min(1, v * (0.55 + 0.45 * phaseScore));
    solSlots.push(v);
    const w = wx ? weatherFactor(wx, t, water) : null;
    wf.push(w);
    slots.push(w ? Math.min(1, v * w.f) : v);
  }
  // Өдрийн үнэлгээ: цаг агаарын мэдээ байвал түүний дундаж нөлөөг нэмнэ
  const ws = wf.filter(Boolean);
  const avgW = ws.length >= 24 ? ws.reduce((a, w) => a + w.f, 0) / ws.length : null;
  const score = avgW == null ? solScore : Math.max(0, Math.min(1, solScore + (avgW - 1) * 0.9));
  const rating = score >= 0.75 ? [4, 'Маш сайн'] : score >= 0.5 ? [3, 'Сайн'] : score >= 0.25 ? [2, 'Дунд'] : [1, 'Сул'];
  return { periods: periods.filter(p => p.e > d0 && p.s < new Date(d0.getTime() + 86400000)), rating, score, solScore, avgW, slots, solSlots, wf, sun, ill, phaseScore };
}

/* ---------- цаг агаарын нөлөө (Open-Meteo-ийн хадгалсан цагийн мэдээгээр) ---------- */
function wxIndex(data) {
  if (data._idx) return data._idx;
  const H = data.hourly, off = data.utc_offset_seconds || 0;
  data._idx = H.time.map(s => wTime(s, off).getTime());
  return data._idx;
}
function weatherFactor(data, t, water) {
  const H = data.hourly; if (!H || !H.pressure_msl) return null;
  const T = wxIndex(data);
  if (t < T[0] || t > T[T.length - 1] + 3600000) return null;
  let i = 0; while (i < T.length - 1 && T[i + 1] <= t) i++;
  const val = (arr, k) => (k >= 0 && k < arr.length ? arr[k] : null);
  const p = val(H.pressure_msl, i), p3 = val(H.pressure_msl, i - 3);
  const pr = val(H.precipitation, i) || 0, sn = val(H.snowfall, i) || 0, code = val(H.weather_code, i);
  const temp = val(H.temperature_2m, i), t24 = val(H.temperature_2m, i - 24);
  let prNext = 0; for (let k = 1; k <= 3; k++) prNext += val(H.precipitation, i + k) || 0;
  let f = 1; const why = [];
  if (p != null && p3 != null) {
    const d = p - p3;
    if (d <= -1.5) { f += 0.25; why.push('p--'); } else if (d <= -0.5) { f += 0.12; why.push('p-'); }
    else if (d >= 1.5) { f -= 0.25; why.push('p++'); } else if (d >= 0.5) { f -= 0.1; why.push('p+'); }
  }
  if (code >= 95) { f -= 0.35; why.push('storm'); }
  else if (sn >= 0.2) { f -= 0.15; why.push('snow'); }
  else if (pr >= 4) { f -= 0.3; why.push('rain++'); }
  else if (pr >= 1) { f -= 0.08; why.push('rain+'); }
  else if (pr >= 0.1) { f += 0.05; why.push('rain'); }
  else if (prNext >= 0.3) { f += 0.1; why.push('prerain'); }
  if (temp != null && t24 != null && temp - t24 <= -6) { f -= 0.15; why.push('cold'); }
  if (temp != null && temp >= 30) { f -= 0.1; why.push('hot'); }
  if (temp != null && temp <= -25) { f -= 0.1; why.push('frost'); }
  const ws = val(H.wind_speed_10m, i), wd = H.wind_direction_10m ? val(H.wind_direction_10m, i) : null;
  if (ws != null) {
    if (ws >= 10) { f -= 0.12; why.push('wind++'); }
    else if (ws >= 2 && ws < 6) { f += 0.05; why.push('ripple'); }
    else if (ws < 1) { why.push('calm'); }
  }
  if (wd != null && ws != null && ws >= 2) { // ардын туршлага: зүүн салхинд муу, баруун/өмнөд салхинд сайн
    if (wd >= 45 && wd < 135) { f -= 0.05; why.push('east'); }
    else if (wd >= 180 && wd < 300) { f += 0.03; why.push('westsouth'); }
  }
  if (water) { f += water.adj; water.why.forEach(k => why.push(k)); }
  return { f: Math.max(0.45, Math.min(1.4, f)), why, p, temp, pr, sn, ws, wd };
}
const WHY = {
  'p--': ['📉', 'Даралт хурдан буурч байна — фронтын өмнө загас идэвхжинэ', 1],
  'p-': ['↘️', 'Даралт аажим буурч байна — сайн', 1],
  'p++': ['📈', 'Даралт хурдан өсөж байна (хүйтэн фронт) — сул', -1],
  'p+': ['↗️', 'Даралт өсөж байна — бага зэрэг сулруулна', -1],
  'storm': ['⛈', 'Аянга цахилгаантай — аюултай, загас идэхгүй', -1],
  'snow': ['🌨', 'Цас орж байна — идэвх буурна', -1],
  'rain++': ['🌧', 'Их бороо — ус булингартаж идэвх буурна', -1],
  'rain+': ['🌦', 'Дунд зэргийн бороо — бага зэрэг буурна', -1],
  'rain': ['💧', 'Бага бороо — загас идэвхтэй байх нь элбэг', 1],
  'prerain': ['☁️', 'Бороо орохын өмнөх үе — сайн', 1],
  'cold': ['🥶', 'Өчигдрөөс 6°+ хүйтэрсэн — идэвх буурна', -1],
  'hot': ['🥵', 'Хэт халуун (30°+) — үд дунд сул', -1],
  'frost': ['❄️', 'Маш хүйтэн (−25°-аас доош) — идэвх буурна', -1],
  'wind++': ['💨', 'Хүчтэй салхи (10+ м/с) — загасчлахад хүнд, идэвх буурна', -1],
  'ripple': ['🌬', 'Сул салхи (2–6 м/с) — усны гадарга хуниралдаж сайн', 1],
  'calm': ['🪞', 'Салхигүй тогтуун', 0],
  'east': ['🧭', 'Зүүн салхи — ардын туршлагаар загас муу иддэг', -1],
  'westsouth': ['🧭', 'Баруун/өмнөд салхи — ардын туршлагаар сайн', 1],
  'w-icecover': ['🧊', 'Мөс тогтсон байх магадлалтай — мөсөн доорх загас удаан', -1],
  'w-ice': ['🧊', 'Ус маш хүйтэн (4°-аас доош) — загас удаан', -1],
  'w-cool': ['💧', 'Ус сэрүүн (4–10°) — идэвх дунд', -1],
  'w-good': ['🐟', 'Усны температур тохиромжтой (10–22°)', 1],
  'w-warm': ['🌡', 'Ус халуун (25°-аас дээш) — хүчилтөрөгч багасна', -1],
  'do-low': ['⚠️', 'Хүчилтөрөгч бага (5 мг/л-ээс доош) — загас сул', -1],
};

// Усны температур (хэрэглэгч өөрөө оруулна) ба хүчилтөрөгч (онолын ханалт, өндрийн засвартай)
function doSat(tw, elevM) { // мг/л, Benson & Krause (1984), цэвэр ус
  const T = tw + 273.15;
  const lnC = -139.34411 + 1.575701e5 / T - 6.642308e7 / T ** 2 + 1.2438e10 / T ** 3 - 8.621949e11 / T ** 4;
  return Math.exp(lnC) * Math.exp(-(elevM || 0) / 8434); // агаарын даралтын засвар
}
function waterEffect(w, elev) {
  if (!w) return null;
  const why = []; let adj = 0;
  const t = w.temp, d = doSat(t, elev);
  if (w.ice) { adj -= 0.12; why.push('w-icecover'); }
  else if (t < 4) { adj -= 0.15; why.push('w-ice'); } else if (t < 10) { adj -= 0.05; why.push('w-cool'); }
  else if (t <= 22) { adj += 0.05; why.push('w-good'); } else if (t >= 25) { adj -= 0.1; why.push('w-warm'); }
  if (d < 5) { adj -= 0.15; why.push('do-low'); }
  return { adj, why, temp: t, do: d };
}
const WATER_MAX_AGE = 3 * 86400000;
// Усны температурыг агаарын 7 хоногийн дундаж температураас ойролцоогоор тооцоолно (нуур, голын гадаргын ус)
function estWater(wx, t) {
  if (!wx || !wx.hourly || !wx.hourly.temperature_2m) return null;
  const T = wxIndex(wx), A = wx.hourly.temperature_2m;
  let sum = 0, n = 0;
  for (let i = 0; i < T.length; i++) if (T[i] <= t && T[i] > t - 7 * 86400000 && A[i] != null) { sum += A[i]; n++; }
  if (n < 72) return null; // 3 хоногоос бага өгөгдөл
  const mean = sum / n;
  if (mean <= -2) return { temp: 2, ice: true, est: true, mean, days: n / 24 };
  return { temp: Math.max(0.5, Math.min(28, 3 + 0.8 * mean)), ice: false, est: true, mean, days: n / 24 };
}
function compass16(d) { return ['Х', 'ХХЗ', 'ЗХ', 'ЗХЗ', 'З', 'ЗӨЗ', 'ЗӨ', 'ӨӨЗ', 'Ө', 'ӨӨБ', 'БӨ', 'БӨБ', 'Б', 'БХБ', 'БХ', 'ХХБ'][Math.round(d / 22.5) % 16]; }

async function renderFish(el) {
  const loc = nLoc(), { lat, lon } = loc;
  const rec = await DB.get('kv', loc.key).catch(() => null);
  const wx = rec && rec.data && rec.data.hourly ? rec.data : null;
  const elev = rec && rec.data && rec.data.elevation != null ? rec.data.elevation : null;
  const wrec = await DB.get('kv', 'water:' + loc.key).catch(() => null);
  const wFresh = wrec && (Date.now() - wrec.t < WATER_MAX_AGE) ? wrec : null;
  const d0 = dayStart(N.day);
  const waterFor = (dd) => { const w = wFresh || estWater(wx, dd.getTime() + 12 * 3600000); return w ? waterEffect(w, elev ?? 1300) : null; };
  const wNow = wFresh || estWater(wx, N.day === 0 ? Date.now() : d0.getTime() + 12 * 3600000);
  const water = wNow ? Object.assign(waterEffect(wNow, elev ?? 1300), { src: wNow }) : null;
  const s = solunarDay(d0, lat, lon, wx, water);
  const [mIc, mTx] = moonPhaseInfo(s.ill.phase);
  const stars = '★'.repeat(s.rating[0]) + '☆'.repeat(4 - s.rating[0]);
  const nowPct = N.day === 0 ? ((Date.now() - d0) / 86400000) * 100 : -1;
  const bars = s.slots.map((v, i) => {
    const sol = s.solSlots[i];
    return `<div class="f-bar" style="height:${Math.round(8 + v * 92)}%;background:${v > 0.7 ? '#1a7f37' : v > 0.4 ? '#4ac26b' : '#aceebb'}">${s.wf[i] && Math.abs(v - sol) > 0.03 ? `<i class="f-sol" style="bottom:${Math.round((8 + sol * 92) / (8 + v * 92) * 100)}%"></i>` : ''}</div>`;
  }).join('');
  // 3 цаг тутмын цаг агаарын дүрс
  let icons = '';
  if (s.wf.some(Boolean)) {
    icons = '<div class="f-wx">' + [0, 12, 24, 36, 48, 60, 72, 84].map(k => {
      const w = s.wf[k + 6]; if (!w) return '<span></span>';
      const ic = w.why.includes('storm') ? '⛈' : w.sn >= 0.2 ? '🌨' : w.pr >= 1 ? '🌧' : w.pr >= 0.1 ? '💧' : '';
      return `<span>${ic}<br><small>${w.temp != null ? Math.round(w.temp) + '°' : ''}</small></span>`;
    }).join('') + '</div>';
  }
  // энэ өдрийн цаг агаарын шалтгаанууд
  const cnt = {}; s.wf.forEach(w => w && w.why.forEach(k => cnt[k] = (cnt[k] || 0) + 1));
  const reasons = Object.keys(cnt).filter(k => cnt[k] >= 4).sort((a, b) => cnt[b] - cnt[a]).slice(0, 4);
  let wxBox;
  if (!wx) wxBox = `<div class="w-press small">ℹ️ Цаг агаарын мэдээ татаагүй тул зөвхөн сар, нарны тооцоо. Интернэттэй үед "Цаг агаар" табыг нээвэл даралт, бороо, температур нэмэгдэж тооцогдоно.</div>`;
  else if (s.avgW == null) wxBox = `<div class="w-press small">ℹ️ Энэ өдрийн цаг агаарын урьдчилсан мэдээ байхгүй (7 хоногоос хэтэрсэн) тул зөвхөн сар, нарны тооцоо.</div>`;
  else {
    const pct = Math.round((s.avgW - 1) * 100);
    wxBox = `<div class="w-press"><b>🌦 Цаг агаарын нөлөө: ${pct > 2 ? '+' + pct + '% (сайжруулж байна)' : pct < -2 ? pct + '% (сулруулж байна)' : 'бараг нөлөөгүй'}</b>
      ${reasons.length ? '<div class="small">' + reasons.map(k => `${WHY[k][0]} ${WHY[k][1]}`).join('<br>') + '</div>' : '<div class="small">Тогтвортой цаг агаар</div>'}
      <div class="muted small">Сар·нарын оноо ${'★'.repeat(s.solScore >= 0.75 ? 4 : s.solScore >= 0.5 ? 3 : s.solScore >= 0.25 ? 2 : 1)} → цаг агаартай нийлээд ${stars}</div></div>`;
  }

  // Салхины мэдээ: өдрийн 3 цаг тутам
  let windBox = '';
  if (wx && wx.hourly.wind_speed_10m) {
    const cells = [0, 3, 6, 9, 12, 15, 18, 21].map(hh => {
      const w = weatherFactor(wx, d0.getTime() + hh * 3600000 + 1);
      if (!w || w.ws == null) return '<span></span>';
      const arrow = w.wd != null ? `<span style="display:inline-block;transform:rotate(${w.wd + 180}deg)">↑</span>` : '';
      return `<span><small>${String(hh).padStart(2, '0')}</small><br>${arrow}<br><b>${w.ws.toFixed(0)}</b><br><small>${w.wd != null ? compass16(w.wd) : ''}</small></span>`;
    }).join('');
    windBox = `<h3>🌬 Салхи (м/с, сум = салхи үлээх чиг)</h3><div class="f-wind">${cells}</div>
      <div class="muted small">Х — хойд, З — зүүн, Ө — өмнөд, Б — баруун зүгээс үлээх салхи</div>`;
  }

  // 7 хоногийн тойм
  const week = [];
  for (let i = 0; i < 7; i++) { const dd = dayStart(N.day + i); const r = solunarDay(dd, lat, lon, wx, waterFor(dd)); week.push({ d: dd, r: r.rating, w: r.avgW != null }); }

  el.innerHTML = `${dayNav()}
    <div class="f-rating"><span class="f-stars">${stars}</span> <b>${s.rating[1]}</b> өдөр
      <div class="muted small">${mIc} ${mTx} · Нар мандах ${hm(s.sun.sunrise)}, шингэх ${hm(s.sun.sunset)}</div></div>
    <div class="f-chart">${bars}${nowPct >= 0 ? `<div class="f-now" style="left:${nowPct}%"></div>` : ''}</div>
    ${icons}
    <div class="f-axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
    ${s.wf.some(Boolean) ? '<div class="muted small">Ногоон багана = сар, нар, цаг агаарыг нийлүүлсэн идэвх. Хар зураас = зөвхөн сар, нарны идэвх.</div>' : ''}
    ${wxBox}
    ${windBox}
    <h3>💧 Ус</h3>
    <div class="w-press">
      ${water ? `<div>🌡 Усны температур: <b>${water.src.est ? '≈ ' : ''}${water.temp.toFixed(1)} °C</b>${water.src.ice ? ' 🧊 мөсөн доор' : ''}</div>
      <div class="muted small">${water.src.est ? `Сүүлийн ${Math.round(water.src.days)} хоногийн агаарын дундаж ${water.src.mean.toFixed(1)}°-аас тооцоолсон ойролцоо утга` : `Таны хэмжсэн утга · ${fmtDate(water.src.t)}`}</div>
      <div>🫧 Усан дахь хүчилтөрөгч: <b>${water.do.toFixed(1)} мг/л</b>${water.do < 5 ? ' — бага' : water.do >= 8 ? ' — хангалттай' : ' — дунд'}</div>
      <div class="muted small">Ханасан үеийн онолын хэмжээ, ${Math.round(elev ?? 1300)} м өндөрт. Мөсөн доор удаан хаагдсан, ургамал ихтэй усанд бодит хэмжээ бага байж болно.</div>`
      : '<div class="muted small">Усны температурыг тооцоолохын тулд интернэттэй үед "Цаг агаар" табыг нээж мэдээ татна уу.</div>'}
      <details ${wrec ? 'open' : ''}><summary class="small">Хэмжсэн утгаа оруулах (заавал биш)</summary>
      <div class="row" style="align-items:center">
        <input id="wt-in" type="number" inputmode="decimal" step="0.5" placeholder="°C" value="${wrec ? wrec.temp : ''}" style="width:80px;font-size:16px;padding:6px;border:1px solid #d0d7de;border-radius:8px">
        <button id="wt-save" class="small primary">Хадгалах</button>${wrec ? '<button id="wt-clear" class="small">Арилгах</button>' : ''}</div>
      ${wrec && !wFresh ? '<div class="small">⚠️ Хэмжсэн утга 3 хоногоос хуучин тул тооцоолсон утгыг ашиглаж байна.</div>' : ''}
      </details>
    </div>
    <h3>Идэвхтэй үеүд</h3>
    ${s.periods.length ? s.periods.map(p => {
      const w = wx ? weatherFactor(wx, p.c.getTime(), water) : null;
      const tag = w ? (w.f >= 1.08 ? ' · 🌦 цаг агаар сайжруулна' : w.f <= 0.9 ? ' · 🌦 цаг агаар сулруулна' : '') : '';
      return `<div class="f-per ${p.type}"><b>${p.type === 'major' ? 'Гол үе' : 'Туслах үе'}</b> ${hm(p.s)} – ${hm(p.e)}
      <span class="muted small">· ${p.label}${p.sunBoost ? ' · ☀️ нартай давхцсан' : ''}${tag}</span></div>`;
    }).join('') : '<div class="muted">Энэ өдөр тодорхой үе алга</div>'}
    <h3>Ойрын 7 хоног</h3>
    <div class="f-week">${week.map(w => `<div><div class="small">${WEEKDAYS[w.d.getDay()].slice(0, 2)} ${w.d.getDate()}</div><div class="f-stars">${'★'.repeat(w.r[0])}</div>${w.w ? '<div class="muted small">🌦</div>' : ''}</div>`).join('')}</div>
    <p class="muted small">Тооцоолол: Garmin "Hunt & Fish"-тэй ижил solunar (сар тэнгэрийн орой/доод цэг = <b>гол үе</b> ≈2 цаг, сар мандах/шингэх = <b>туслах үе</b> ≈1 цаг, шинэ/тэргэл сар, нар мандах/шингэхтэй давхцал) дээр цаг агаарын нөлөөг нэмсэн:
    даралт буурах, бороо орохын өмнөх үе, бага бороо → сайжруулна; даралт огцом өсөх (хүйтэн фронт), их бороо, аянга, цас, огцом хүйтрэлт, хэт халуун → сулруулна.
    Энэ бол загасчдын түгээмэл туршлагад суурилсан ерөнхий баримжаа; ус, улирал, загасны төрлөөс хамаарна.</p>`;
  bindDayNav();
  $('wt-save').onclick = async () => {
    const v = parseFloat(String($('wt-in').value).replace(',', '.'));
    if (isNaN(v) || v < -2 || v > 40) { toast('−2…40 °C хооронд тоо оруулна уу'); return; }
    await DB.put('kv', { temp: v, t: Date.now() }, 'water:' + nLoc().key); toast('Усны температур хадгалагдлаа'); renderNature();
  };
  if ($('wt-clear')) $('wt-clear').onclick = async () => { await DB.del('kv', 'water:' + nLoc().key); renderNature(); };
}

/* ---------- day navigation ---------- */
function dayNav() {
  return `<div class="daynav"><button id="dn-prev">◀</button><b>${dayLabel(dayStart(N.day))}</b><button id="dn-next">▶</button>
    ${N.day !== 0 ? '<button id="dn-today" class="small">Өнөөдөр</button>' : ''}</div>`;
}
function bindDayNav() {
  $('dn-prev').onclick = () => { N.day--; renderNature(); };
  $('dn-next').onclick = () => { N.day++; renderNature(); };
  if ($('dn-today')) $('dn-today').onclick = () => { N.day = 0; renderNature(); };
}

/* ---------- main render ---------- */
async function renderNature() {
  const loc = nLoc();
  const me = nLocMe();
  $('n-loc').innerHTML = `<select id="n-place" class="n-place">
      <option value="">📍 ${esc(me.src)}</option>
      ${state.points.map(p => `<option value="${p.id}" ${p.id === N.place ? 'selected' : ''}>🚩 ${esc(p.name)}</option>`).join('')}
    </select> <span class="muted small">${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)}</span>`;
  $('n-place').onchange = (e) => {
    N.place = e.target.value || null; renderNature();
    fetchWeather(false).then(() => { if (N.tab === 'weather') renderNature(); });
  };
  ['weather', 'astro', 'fish', 'log'].forEach(t => {
    $('ntab-' + t).classList.toggle('hidden', t !== N.tab);
    if (t !== N.tab) $('ntab-' + t).innerHTML = '';
  });
  document.querySelectorAll('.ntab').forEach(b => b.classList.toggle('active', b.dataset.ntab === N.tab));
  if (N.tab === 'weather') renderWeather($('ntab-weather'), await DB.get('kv', loc.key));
  else if (N.tab === 'astro') renderAstro($('ntab-astro'));
  else if (N.tab === 'log') window.renderFishLog($('ntab-log'));
  else renderFish($('ntab-fish'));
}

function openNature(placeId) {
  ['sheet', 'settings'].forEach(id => $(id).classList.add('hidden'));
  $('nature').classList.remove('hidden');
  N.place = placeId || null;
  renderNature();
  fetchWeather(false).then(() => { if (N.tab === 'weather') renderNature(); prefetchPoints(); });
}
window.openNatureFor = (id) => { if (typeof popup !== 'undefined' && popup) popup.remove(); openNature(id); };
$('btn-nature').onclick = () => {
  if (!$('nature').classList.contains('hidden')) { $('nature').classList.add('hidden'); return; }
  openNature(null);
};
window.addEventListener('online', () => prefetchPoints());
document.querySelectorAll('.ntab').forEach(b => b.onclick = () => { N.tab = b.dataset.ntab; renderNature(); });
document.querySelector('[data-close="nature"]').onclick = () => $('nature').classList.add('hidden');
