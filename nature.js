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
    latitude: loc.lat.toFixed(4), longitude: loc.lon.toFixed(4), timezone: 'auto', forecast_days: '7', past_days: '1',
    wind_speed_unit: 'ms',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,pressure_msl,precipitation',
    hourly: 'temperature_2m,precipitation,snowfall,precipitation_probability,weather_code,wind_speed_10m,pressure_msl',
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
function solunarDay(d0, lat, lon) {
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
  const score = 0.6 * phaseScore + 0.25 * overlap + 0.15 * perigee;
  const rating = score >= 0.75 ? [4, 'Маш сайн'] : score >= 0.5 ? [3, 'Сайн'] : score >= 0.25 ? [2, 'Дунд'] : [1, 'Сул'];

  // 15 минут тутмын идэвхийн муруй
  const slots = [];
  for (let i = 0; i < 96; i++) {
    const t = d0.getTime() + i * 15 * 60000 + 7.5 * 60000;
    let v = 0.08;
    periods.forEach(p => {
      const sig = p.type === 'major' ? 50 : 30, w = p.type === 'major' ? 1 : 0.6;
      const x = (t - p.c) / 60000; v = Math.max(v, w * Math.exp(-(x * x) / (2 * sig * sig)) * (p.sunBoost ? 1.15 : 1));
    });
    sunEv.forEach(s => { const x = (t - s) / 60000; v = Math.max(v, 0.4 * Math.exp(-(x * x) / (2 * 45 * 45))); });
    slots.push(Math.min(1, v * (0.55 + 0.45 * phaseScore)));
  }
  return { periods: periods.filter(p => p.e > d0 && p.s < new Date(d0.getTime() + 86400000)), rating, score, slots, sun, ill, phaseScore };
}

function renderFish(el) {
  const { lat, lon } = nLoc();
  const d0 = dayStart(N.day);
  const s = solunarDay(d0, lat, lon);
  const [mIc, mTx] = moonPhaseInfo(s.ill.phase);
  const stars = '★'.repeat(s.rating[0]) + '☆'.repeat(4 - s.rating[0]);
  const nowPct = N.day === 0 ? ((Date.now() - d0) / 86400000) * 100 : -1;
  const bars = s.slots.map(v => `<div class="f-bar" style="height:${Math.round(8 + v * 92)}%;background:${v > 0.7 ? '#1a7f37' : v > 0.4 ? '#4ac26b' : '#aceebb'}"></div>`).join('');

  // 7 хоногийн тойм
  const week = [];
  for (let i = 0; i < 7; i++) { const dd = dayStart(N.day + i); week.push({ d: dd, r: solunarDay(dd, lat, lon).rating }); }

  el.innerHTML = `${dayNav()}
    <div class="f-rating"><span class="f-stars">${stars}</span> <b>${s.rating[1]}</b> өдөр
      <div class="muted small">${mIc} ${mTx} · Нар мандах ${hm(s.sun.sunrise)}, шингэх ${hm(s.sun.sunset)}</div></div>
    <div class="f-chart">${bars}${nowPct >= 0 ? `<div class="f-now" style="left:${nowPct}%"></div>` : ''}</div>
    <div class="f-axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
    <h3>Идэвхтэй үеүд</h3>
    ${s.periods.length ? s.periods.map(p => `<div class="f-per ${p.type}">
      <b>${p.type === 'major' ? 'Гол үе' : 'Туслах үе'}</b> ${hm(p.s)} – ${hm(p.e)}
      <span class="muted small">· ${p.label}${p.sunBoost ? ' · ☀️ нартай давхцсан' : ''}</span></div>`).join('') : '<div class="muted">Энэ өдөр тодорхой үе алга</div>'}
    <h3>Ойрын 7 хоног</h3>
    <div class="f-week">${week.map(w => `<div><div class="small">${WEEKDAYS[w.d.getDay()].slice(0, 2)} ${w.d.getDate()}</div><div class="f-stars">${'★'.repeat(w.r[0])}</div></div>`).join('')}</div>
    <div id="f-press"></div>
    <p class="muted small">Garmin-ий "Hunt & Fish"-тэй ижил solunar онолоор интернэтгүй тооцоолно: <b>гол үе</b> (≈2 цаг) нь сар тэнгэрийн оройн болон доод цэгт байх үе,
    <b>туслах үе</b> (≈1 цаг) нь сар мандах, шингэх үе. Шинэ болон тэргэл сарын үед, мөн нар мандах/шингэхтэй давхцахад хамгийн сайн. Энэ бол ерөнхий баримжаа; ус, улирал, загасны төрлөөс хамаарна.</p>`;
  bindDayNav();
  DB.get('kv', nLoc().key).then(rec => {
    const pt = rec && pressureTrend(rec.data);
    if (pt && N.day === 0 && $('f-press')) $('f-press').innerHTML = `<div class="w-press">🎣 Даралт ${Math.round(pt.p)} гПа, ${pt.txt}<br><span class="small">${pt.fish}</span></div>`;
  });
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
  ['weather', 'astro', 'fish'].forEach(t => {
    $('ntab-' + t).classList.toggle('hidden', t !== N.tab);
    if (t !== N.tab) $('ntab-' + t).innerHTML = '';
  });
  document.querySelectorAll('.ntab').forEach(b => b.classList.toggle('active', b.dataset.ntab === N.tab));
  if (N.tab === 'weather') renderWeather($('ntab-weather'), await DB.get('kv', loc.key));
  else if (N.tab === 'astro') renderAstro($('ntab-astro'));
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
