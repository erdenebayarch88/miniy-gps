/* Загасчны тэмдэглэл: барьсан загас, тухайн үеийн нөхцөл, статистик */
'use strict';

const FISH = ['Зэвэг', 'Хадран', 'Цурхай', 'Алгана', 'Шивэр', 'Хилэм', 'Сугас', 'Хариус', 'Мөрөг', 'Тул', 'Бусад'];
const BAITS = ['Хорхой', 'Блесна', 'Воблер', 'Ялаа (мушка)', 'Мормышка', 'Царцаа', 'Талх', 'Силикон'];
const FL = { form: false, view: 'list' };

async function loadCatches() { return (await DB.get('kv', 'catches')) || []; }
async function saveCatches(list) { await DB.put('kv', list, 'catches'); }

// Барьсан үеийн нөхцөлийг хадгалсан цаг агаар, сар, нарны тооцооноос авна
async function catchConditions(lat, lon, t) {
  const c = {};
  const d = new Date(t), ill = SunCalc.getMoonIllumination(d);
  c.phase = ill.phase; c.illum = ill.fraction;
  const d0 = new Date(t); d0.setHours(0, 0, 0, 0);
  // хамгийн ойрын хадгалсан цаг агаар (миний байршил эсвэл цэгүүд, 25 км дотор)
  let wx = null;
  const keys = ['weather', ...state.points.map(p => 'weather:' + p.id)];
  let best = 25000;
  for (const k of keys) {
    const r = await DB.get('kv', k).catch(() => null);
    if (!r || !r.data || !r.data.hourly) continue;
    const dist = haversine([r.lon, r.lat], [lon, lat]);
    if (dist < best && weatherFactor(r.data, t)) { best = dist; wx = r.data; }
  }
  const elev = wx && wx.elevation != null ? wx.elevation : 1300;
  const w0 = wx ? estWater(wx, t) : null;
  const water = w0 ? waterEffect(w0, elev) : null;
  const s = solunarDay(d0, lat, lon, wx, water);
  const slot = Math.min(95, Math.floor((t - d0) / (15 * 60000)));
  c.activity = s.slots[slot]; c.stars = s.rating[0];
  const per = s.periods.find(p => t >= p.s && t <= p.e);
  c.period = per ? per.type : null;
  if (wx) {
    const w = weatherFactor(wx, t);
    if (w) {
      c.temp = w.temp; c.p = w.p; c.ws = w.ws; c.wd = w.wd; c.pr = w.pr;
      c.trend = w.why.includes('p--') || w.why.includes('p-') ? 'down' : w.why.includes('p++') || w.why.includes('p+') ? 'up' : 'flat';
      const T = wxIndex(wx); let i = 0; while (i < T.length - 1 && T[i + 1] <= t) i++;
      c.code = wx.hourly.weather_code[i];
    }
    if (water) { c.water = Math.round(water.temp * 10) / 10; c.do = Math.round(water.do * 10) / 10; c.ice = !!w0.ice; }
  }
  return c;
}

function condLine(c) {
  if (!c) return '';
  const [mi, mt] = moonPhaseInfo(c.phase);
  const parts = [`${mi} ${mt}`];
  if (c.period) parts.push(c.period === 'major' ? '🎯 Гол үе' : '🎯 Туслах үе');
  if (c.activity != null) parts.push(`идэвх ${Math.round(c.activity * 100)}%`);
  if (c.temp != null) parts.push(`🌡 ${Math.round(c.temp)}°`);
  if (c.p != null) parts.push(`${c.trend === 'down' ? '📉' : c.trend === 'up' ? '📈' : '➡️'} ${Math.round(c.p)} гПа`);
  if (c.ws != null) parts.push(`🌬 ${c.ws.toFixed(0)} м/с${c.wd != null ? ' ' + compass16(c.wd) : ''}`);
  if (c.water != null) parts.push(`💧 ≈${c.water}°`);
  return parts.join(' · ');
}

async function renderFishLog(el) {
  const list = (await loadCatches()).sort((a, b) => b.t - a.t);
  const me = nLocMe();
  const form = FL.form ? `
    <div class="card fl-form">
      <b>🎣 Шинэ загас</b>
      <div class="muted small">📍 ${esc(me.src)}: ${me.lat.toFixed(5)}, ${me.lon.toFixed(5)} · ${fmtDate(Date.now())}</div>
      <label>Загасны төрөл<select id="fl-sp">${FISH.map(f => `<option>${f}</option>`).join('')}</select></label>
      <div id="fl-tul" class="small hidden">⚠️ Тул нь Улаан номонд орсон. Барьсан бол гэмтээлгүй буцаан тавина уу (catch &amp; release).</div>
      <div class="row">
        <label>Жин (кг)<input id="fl-w" type="number" inputmode="decimal" step="0.1" min="0"></label>
        <label>Урт (см)<input id="fl-l" type="number" inputmode="decimal" step="1" min="0"></label>
      </div>
      <label>Өгөөш<input id="fl-bait" list="fl-baits" placeholder="жнь: Блесна"></label>
      <datalist id="fl-baits">${BAITS.map(b => `<option value="${b}">`).join('')}</datalist>
      <label>Тэмдэглэл<input id="fl-note" placeholder="гүн, газар, буцааж тавьсан г.м."></label>
      <label class="btn small">📷 Зураг нэмэх<input id="fl-photo" type="file" accept="image/*" hidden></label> <span id="fl-ph" class="muted small"></span>
      <div class="row"><button id="fl-cancel">Болих</button><button id="fl-save" class="primary">Хадгалах</button></div>
    </div>` : '';
  const tabs = `<div class="row"><button id="fl-new" class="primary">＋ Загас барьсан</button>
    <button id="fl-v-list" class="small ${FL.view === 'list' ? 'active' : ''}">📋 Жагсаалт (${list.length})</button>
    <button id="fl-v-stats" class="small ${FL.view === 'stats' ? 'active' : ''}">📊 Статистик</button></div>`;
  let body;
  if (FL.view === 'stats') body = statsHTML(list);
  else body = list.length ? list.map(c => `<div class="item">
      <div class="t">🐟 <b>${esc(c.species)}</b>${c.weight ? ` · ${c.weight} кг` : ''}${c.length ? ` · ${c.length} см` : ''}</div>
      <div class="muted small">${fmtDate(c.t)}${c.bait ? ' · Өгөөш: ' + esc(c.bait) : ''}</div>
      <div class="small">${condLine(c.cond)}</div>
      ${c.note ? `<div class="small">📝 ${esc(c.note)}</div>` : ''}
      <div class="thumbs" data-cthumbs="${c.id}"></div>
      <div class="row"><button class="small" data-cact="map" data-id="${c.id}">🗺 Газрын зураг</button>
      <label class="btn small">📷<input type="file" accept="image/*" hidden data-cphoto="${c.id}"></label>
      <button class="small danger" data-cact="del" data-id="${c.id}">Устгах</button></div></div>`).join('')
    : '<div class="empty">Тэмдэглэл алга. Загас барьсан даруйдаа "＋ Загас барьсан" дарвал байршил, цаг агаар, сарны үе автоматаар хадгалагдана.</div>';
  el.innerHTML = tabs + form + body;

  $('fl-new').onclick = () => { FL.form = true; FL.view = 'list'; FL.photos = []; renderFishLog(el); };
  $('fl-v-list').onclick = () => { FL.view = 'list'; renderFishLog(el); };
  $('fl-v-stats').onclick = () => { FL.view = 'stats'; renderFishLog(el); };
  if (FL.form) {
    $('fl-sp').onchange = () => $('fl-tul').classList.toggle('hidden', $('fl-sp').value !== 'Тул');
    $('fl-photo').onchange = async (e) => { for (const f of e.target.files) FL.photos.push(await window.savePhoto(f)); $('fl-ph').textContent = `${FL.photos.length} зураг`; };
    $('fl-cancel').onclick = () => { FL.form = false; renderFishLog(el); };
    $('fl-save').onclick = async () => {
      const t = Date.now(), loc = nLocMe();
      const num = (id) => { const v = parseFloat(String($(id).value).replace(',', '.')); return isNaN(v) ? null : v; };
      const c = { id: uid(), t, lat: loc.lat, lon: loc.lon, species: $('fl-sp').value, weight: num('fl-w'), length: num('fl-l'),
        bait: $('fl-bait').value.trim(), note: $('fl-note').value.trim(), photos: FL.photos || [] };
      c.cond = await catchConditions(c.lat, c.lon, t).catch(() => null);
      const all = await loadCatches(); all.push(c); await saveCatches(all);
      FL.form = false; toast('Тэмдэглэл хадгалагдлаа 🎣'); renderFishLog(el);
    };
  }
  el.querySelectorAll('[data-cthumbs]').forEach(th => { const c = list.find(x => x.id === th.dataset.cthumbs); if (c) window.renderThumbs(th, c.photos); });
  el.querySelectorAll('[data-cphoto]').forEach(inp => inp.onchange = async () => {
    const all = await loadCatches(); const c = all.find(x => x.id === inp.dataset.cphoto); if (!c) return;
    for (const f of inp.files) (c.photos = c.photos || []).push(await window.savePhoto(f));
    await saveCatches(all); renderFishLog(el);
  });
  el.querySelectorAll('[data-cact]').forEach(b => b.onclick = async () => {
    const all = await loadCatches(); const c = all.find(x => x.id === b.dataset.id); if (!c) return;
    if (b.dataset.cact === 'del') {
      if (!await confirmBox(`${c.species} (${fmtDate(c.t)}) тэмдэглэлийг устгах уу?`)) return;
      for (const p of c.photos || []) await DB.del('kv', 'photo:' + p);
      await saveCatches(all.filter(x => x.id !== c.id)); renderFishLog(el);
    } else {
      closeSheets(); setFollow(false);
      map.flyTo({ center: [c.lon, c.lat], zoom: Math.max(map.getZoom(), 14) });
      new maplibregl.Popup({ offset: 8 }).setLngLat([c.lon, c.lat]).setHTML(`<b>🐟 ${esc(c.species)}</b><div class="muted small">${fmtDate(c.t)}</div>`).addTo(map);
    }
  });
}

function bars(title, rows, total) {
  const max = Math.max(1, ...rows.map(r => r[1]));
  return `<h3>${title}</h3>` + rows.map(r => `<div class="fl-st"><span>${r[0]}</span><div class="fl-bar"><i style="width:${r[1] / max * 100}%"></i></div><b>${r[1]}</b>${r[2] ? `<span class="muted small">${r[2]}</span>` : ''}</div>`).join('')
    + (total ? '' : '');
}
function statsHTML(list) {
  if (!list.length) return '<div class="empty">Статистик гаргахад тэмдэглэл хэрэгтэй.</div>';
  const n = list.length, totalW = list.reduce((a, c) => a + (c.weight || 0), 0);
  const big = list.filter(c => c.weight).sort((a, b) => b.weight - a.weight)[0];
  const sp = {}; list.forEach(c => { sp[c.species] = sp[c.species] || [0, 0]; sp[c.species][0]++; sp[c.species][1] = Math.max(sp[c.species][1], c.weight || 0); });
  const moon = [['🌑 Шинэ сар орчим', 0], ['🌓 Өсөж буй', 0], ['🌕 Тэргэл сар орчим', 0], ['🌗 Хорогдож буй', 0]];
  const hours = [['🌅 04–10 цаг', 0], ['☀️ 10–16 цаг', 0], ['🌇 16–22 цаг', 0], ['🌙 22–04 цаг', 0]];
  const pres = [['📉 Буурч байхад', 0], ['➡️ Тогтвортой', 0], ['📈 Өсөж байхад', 0]];
  const per = [['🎯 Гол үе', 0], ['🎯 Туслах үе', 0], ['Бусад цаг', 0]];
  const bait = {};
  list.forEach(c => {
    const k = c.cond;
    if (k) {
      const p = k.phase; moon[p < 0.125 || p >= 0.875 ? 0 : p < 0.375 ? 1 : p < 0.625 ? 2 : 3][1]++;
      if (k.trend) pres[k.trend === 'down' ? 0 : k.trend === 'flat' ? 1 : 2][1]++;
      per[k.period === 'major' ? 0 : k.period === 'minor' ? 1 : 2][1]++;
    }
    const h = new Date(c.t).getHours(); hours[h >= 4 && h < 10 ? 0 : h >= 10 && h < 16 ? 1 : h >= 16 && h < 22 ? 2 : 3][1]++;
    if (c.bait) bait[c.bait] = (bait[c.bait] || 0) + 1;
  });
  const baitRows = Object.entries(bait).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([b, k]) => [esc(b), k]);
  return `<div class="w-press"><b>Нийт ${n} загас</b>${totalW ? ` · ${totalW.toFixed(1)} кг` : ''}${big ? `<br>🏆 Хамгийн том: ${esc(big.species)} ${big.weight} кг (${fmtDate(big.t)})` : ''}</div>
    ${bars('Төрлөөр', Object.entries(sp).sort((a, b) => b[1][0] - a[1][0]).map(([s, v]) => [esc(s), v[0], v[1] ? `дээд ${v[1]} кг` : '']))}
    ${bars('Сарны үеэр', moon)}
    ${bars('Solunar үеэр', per)}
    ${pres.some(r => r[1]) ? bars('Агаарын даралтаар', pres) : ''}
    ${bars('Өдрийн цагаар', hours)}
    ${baitRows.length ? bars('Өгөөшөөр', baitRows) : ''}
    <p class="muted small">Тэмдэглэл олшрох тусам аль үе, ямар цаг агаарт танай усанд загас сайн иддэгийг харуулна.</p>`;
}
window.renderFishLog = renderFishLog;
