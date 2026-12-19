/* Нэмэлт боломжууд: SOS, GPX/KML, цэгийн зураг, хиймэл дагуул, рельеф, өндрийн профиль */
'use strict';

/* ================= Ерөнхий: татаж IndexedDB-д хадгалах багц ================= */
async function downloadPack(folder, prefix, ui) {
  const r = await fetch(folder + '/parts.json', { cache: 'no-store' });
  if (!r.ok) throw new Error(folder + '/parts.json олдсонгүй');
  const info = await r.json();
  let meta = await DB.get('kv', prefix + 'meta');
  if (!meta || meta.version !== info.version) { meta = { version: info.version, count: info.parts.length, bytes: info.bytes, done: [], complete: false }; await DB.put('kv', meta, prefix + 'meta'); }
  ui.prog.classList.remove('hidden');
  let doneBytes = info.parts.filter((_, i) => meta.done.includes(i)).reduce((a, p) => a + p.size, 0);
  const show = (x) => { const pct = (doneBytes + x) / info.bytes * 100; ui.bar.style.width = pct.toFixed(1) + '%'; ui.text.textContent = `Татаж байна: ${fmtBytes(doneBytes + x)} / ${fmtBytes(info.bytes)}`; };
  show(0);
  for (let i = 0; i < info.parts.length; i++) {
    if (meta.done.includes(i)) continue;
    const part = info.parts[i];
    const res = await fetch(folder + '/' + part.name, { cache: 'no-store' });
    if (!res.ok) throw new Error(part.name + ' татаж чадсангүй');
    const reader = res.body.getReader(); const chunks = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; show(got); }
    if (got !== part.size) throw new Error(part.name + ' дутуу татагдлаа');
    await DB.put('kv', new Blob(chunks), prefix + ':' + i);
    meta.done.push(i); doneBytes += part.size; await DB.put('kv', meta, prefix + 'meta');
  }
  meta.complete = true; await DB.put('kv', meta, prefix + 'meta');
}
async function loadPack(prefix) {
  const meta = await DB.get('kv', prefix + 'meta');
  if (!meta || !meta.complete) return null;
  const parts = [];
  for (let i = 0; i < meta.count; i++) { const b = await DB.get('kv', prefix + ':' + i); if (!b) return null; parts.push(b); }
  return new Blob(parts);
}

/* ================= Хиймэл дагуул ба рельеф (газрын зургийн давхарга) ================= */
const SAT_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const LAYERS = { sat: false, hill: true };
let terrainPM = null;

// initMap-аас дуудагдана: style-д хиймэл дагуул, рельефийн эх сурвалж нэмнэ
window.prepareExtraSources = async (protocol, style) => {
  Object.assign(LAYERS, (await DB.get('kv', 'layers').catch(() => null)) || {});
  const firstRoad = style.layers.findIndex(l => l.id === 'roads_tunnels_other_casing');
  const insertAt = firstRoad >= 0 ? firstRoad : style.layers.length;
  const extra = [];
  if (protocol) {
    const tb = await loadPack('terrain').catch(() => null);
    if (tb) {
      terrainPM = new pmtiles.PMTiles(new BlobSource(tb, 'terrain'));
      protocol.add(terrainPM);
      style.sources.terrain = { type: 'raster-dem', url: 'pmtiles://terrain', encoding: 'terrarium', tileSize: 256, attribution: 'Өндөр: Mapzen Terrain Tiles' };
      const waterIdx = style.layers.findIndex(l => l.id === 'water');
      style.layers.splice(waterIdx >= 0 ? waterIdx : insertAt, 0, {
        id: 'hillshade', type: 'hillshade', source: 'terrain',
        layout: { visibility: LAYERS.hill ? 'visible' : 'none' },
        paint: { 'hillshade-exaggeration': 0.45, 'hillshade-shadow-color': '#5a5a5a', 'hillshade-highlight-color': '#ffffff' },
      });
    }
  }
  style.sources.sat = { type: 'raster', tiles: [SAT_URL], tileSize: 256, maxzoom: 19, attribution: 'Хиймэл дагуул: Esri, Maxar, Earthstar Geographics' };
  const idx = style.layers.findIndex(l => l.id === 'roads_tunnels_other_casing');
  extra.push({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: LAYERS.sat ? 'visible' : 'none' } });
  style.layers.splice(idx >= 0 ? idx : style.layers.length, 0, ...extra);
};
window.LAYERS_APPLY = () => { if (map.getLayer('buildings')) map.setLayoutProperty('buildings', 'visibility', LAYERS.sat ? 'none' : 'visible'); };
function applyLayers() {
  if (!map || !map.getLayer('sat')) return;
  map.setLayoutProperty('sat', 'visibility', LAYERS.sat ? 'visible' : 'none');
  if (map.getLayer('buildings')) map.setLayoutProperty('buildings', 'visibility', LAYERS.sat ? 'none' : 'visible');
  if (map.getLayer('hillshade')) map.setLayoutProperty('hillshade', 'visibility', LAYERS.hill ? 'visible' : 'none');
  DB.put('kv', LAYERS, 'layers');
  renderLayerCard();
}
function renderLayerCard() {
  const el = $('layercard'); if (!el) return;
  el.innerHTML = `
    <div class="lc-row"><label><input type="radio" name="base" value="map" ${!LAYERS.sat ? 'checked' : ''}> 🗺 Энгийн газрын зураг</label></div>
    <div class="lc-row"><label><input type="radio" name="base" value="sat" ${LAYERS.sat ? 'checked' : ''}> 🛰 Хиймэл дагуулын зураг</label></div>
    <div class="lc-row"><label><input type="checkbox" id="lc-hill" ${LAYERS.hill ? 'checked' : ''} ${terrainPM ? '' : 'disabled'}> ⛰ Рельеф (уулын сүүдэр)</label>
      ${terrainPM ? '' : '<div class="muted small">Тохиргоо → "Өндрийн мэдээ татах"</div>'}</div>
    ${LAYERS.sat ? `<div class="muted small">Хиймэл дагуулын зураг интернэттэй үед ачаална. Харсан хэсэг тань утсанд хадгалагдана.</div>
      <div class="row"><button id="lc-save" class="small primary">⬇ Энэ хэсгийг офлайн хадгалах</button><button id="lc-clear" class="small">Хадгалсныг устгах</button></div>
      <div id="lc-text" class="muted small"></div>` : ''}`;
  el.querySelectorAll('input[name=base]').forEach(r => r.onchange = () => { LAYERS.sat = r.value === 'sat' && r.checked; applyLayers(); });
  const h = $('lc-hill'); if (h) h.onchange = () => { LAYERS.hill = h.checked; applyLayers(); };
  if ($('lc-save')) $('lc-save').onclick = saveSatArea;
  if ($('lc-clear')) $('lc-clear').onclick = async () => { await caches.delete('sat-tiles'); $('lc-text').textContent = 'Хадгалсан хиймэл дагуулын зургийг устгалаа'; };
}
// Одоо харж буй хэсгийн хиймэл дагуулын зургийг (одоогийн томруулалтаас +3 түвшин хүртэл) хадгална
async function saveSatArea() {
  if (!navigator.onLine) { toast('Интернэт хэрэгтэй'); return; }
  const b = map.getBounds(), z0 = Math.max(1, Math.floor(map.getZoom())), z1 = Math.min(18, z0 + 3);
  const lx = (l, z) => Math.floor((l + 180) / 360 * 2 ** z);
  const ly = (la, z) => { const r = la * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
  const urls = [];
  for (let z = z0; z <= z1; z++)
    for (let x = lx(b.getWest(), z); x <= lx(b.getEast(), z); x++)
      for (let y = ly(b.getNorth(), z); y <= ly(b.getSouth(), z); y++)
        urls.push(SAT_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  if (urls.length > 2500) { $('lc-text').textContent = `Хэт том хэсэг (${urls.length} зураг). Газрын зургийг томруулаад дахин оролдоно уу.`; return; }
  const cache = await caches.open('sat-tiles'); let done = 0, fail = 0;
  const worker = async () => { while (urls.length) { const u = urls.pop(); try { if (!(await cache.match(u))) { const r = await fetch(u, { mode: 'cors' }); if (r.ok) await cache.put(u, r); else fail++; } } catch (e) { fail++; } done++; if (done % 10 === 0) $('lc-text').textContent = `Хадгалж байна: ${done}…`; } };
  const total = urls.length;
  $('lc-text').textContent = `Хадгалж байна: 0 / ${total}`;
  await Promise.all([worker(), worker(), worker(), worker()]);
  $('lc-text').textContent = `✅ ${total - fail} зураг хадгалагдлаа (${z0}–${z1} түвшин)${fail ? `, ${fail} алдаа` : ''}. Энэ хэсэг интернэтгүй харагдана.`;
}

/* ================= Өндөр (DEM) ================= */
const demCache = new Map();
async function demTile(z, x, y) {
  const k = z + '/' + x + '/' + y;
  if (demCache.has(k)) return demCache.get(k);
  const p = (async () => {
    const r = await terrainPM.getZxy(z, x, y); if (!r || !r.data) return null;
    const bmp = await createImageBitmap(new Blob([r.data], { type: 'image/webp' }));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(bmp, 0, 0);
    return { w: bmp.width, d: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
  })();
  demCache.set(k, p); if (demCache.size > 40) demCache.delete(demCache.keys().next().value);
  return p;
}
window.elevAt = async (lon, lat) => {
  if (!terrainPM) return null;
  const z = 9, n = 2 ** z, fx = (lon + 180) / 360 * n, r = lat * Math.PI / 180, fy = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
  const t = await demTile(z, Math.floor(fx), Math.floor(fy)); if (!t) return null;
  const px = Math.min(t.w - 1, Math.floor((fx % 1) * t.w)), py = Math.min(t.w - 1, Math.floor((fy % 1) * t.w)), i = (py * t.w + px) * 4;
  return t.d[i] * 256 + t.d[i + 1] + t.d[i + 2] / 256 - 32768;
};

/* ================= Замын өндрийн профиль ================= */
window.showProfile = async (t) => {
  const pts = t.coords; if (!pts || pts.length < 2) return;
  const dist = [0]; for (let i = 1; i < pts.length; i++) dist.push(dist[i - 1] + haversine(pts[i - 1], pts[i]));
  const hasGps = pts.filter(p => p[2] != null).length > pts.length * 0.8;
  const el = [];
  for (const p of pts) el.push(hasGps && p[2] != null ? p[2] : await window.elevAt(p[0], p[1]));
  const valid = el.filter(v => v != null);
  if (valid.length < 2) { toast('Өндрийн мэдээ алга. Тохиргоо → "Өндрийн мэдээ татах"'); return; }
  // жигдрүүлэх (GPS-ийн өндөр хэлбэлздэг)
  const sm = el.map((v, i) => { let s = 0, n = 0; for (let k = Math.max(0, i - 2); k <= Math.min(el.length - 1, i + 2); k++) if (el[k] != null) { s += el[k]; n++; } return n ? s / n : null; });
  let up = 0, down = 0; for (let i = 1; i < sm.length; i++) if (sm[i] != null && sm[i - 1] != null) { const d = sm[i] - sm[i - 1]; if (d > 0) up += d; else down -= d; }
  const mn = Math.min(...valid), mx = Math.max(...valid);
  $('profile-body').innerHTML = `<b>${esc(t.name)}</b>
    <div class="muted small">${fmtDist(dist[dist.length - 1])} · Хамгийн нам ${Math.round(mn)} м · өндөр ${Math.round(mx)} м<br>↗ Өгсөлт ${Math.round(up)} м · ↘ Уруудалт ${Math.round(down)} м · ${hasGps ? 'GPS-ийн өндөр' : 'газрын зургийн өндөр'}</div>
    <canvas id="profile-canvas" width="700" height="300" style="width:100%;height:auto"></canvas>`;
  $('profile').classList.remove('hidden');
  const c = $('profile-canvas'), ctx = c.getContext('2d'), W = c.width, H = c.height, P = 40;
  const X = d => P + (W - P - 10) * d / dist[dist.length - 1], Y = v => H - 30 - (H - 50) * (v - mn) / ((mx - mn) || 1);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#ddd'; ctx.fillStyle = '#666'; ctx.font = '20px sans-serif';
  for (let k = 0; k <= 4; k++) { const v = mn + (mx - mn) * k / 4, y = Y(v); ctx.beginPath(); ctx.moveTo(P, y); ctx.lineTo(W - 10, y); ctx.stroke(); ctx.fillText(Math.round(v), 2, y + 6); }
  ctx.beginPath(); let started = false;
  sm.forEach((v, i) => { if (v == null) return; const x = X(dist[i]), y = Y(v); if (!started) { ctx.moveTo(x, H - 30); ctx.lineTo(x, y); started = true; } else ctx.lineTo(x, y); });
  ctx.lineTo(X(dist[dist.length - 1]), H - 30); ctx.closePath(); ctx.fillStyle = 'rgba(31,111,235,.2)'; ctx.fill();
  ctx.beginPath(); started = false;
  sm.forEach((v, i) => { if (v == null) return; const x = X(dist[i]), y = Y(v); if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y); });
  ctx.strokeStyle = '#1f6feb'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#666'; ctx.fillText('0', P, H - 6); ctx.fillText(fmtDist(dist[dist.length - 1]), W - 110, H - 6);
};

/* ================= SOS ================= */
function sosText() {
  const m = state.me;
  if (!m) return null;
  return `ТУСЛАМЖ ХЭРЭГТЭЙ! Миний байршил: ${m.lat.toFixed(6)}, ${m.lon.toFixed(6)} (±${Math.round(m.acc)} м, ${fmtDate(m.t || Date.now())}). Газрын зураг: https://www.google.com/maps?q=${m.lat.toFixed(6)},${m.lon.toFixed(6)}`;
}
async function openSOS() {
  closeSheets();
  const num = (await DB.get('kv', 'sosNumber')) || '';
  const txt = sosText();
  $('sos-body').innerHTML = `
    ${txt ? `<div class="w-press"><b>📍 ${state.me.lat.toFixed(6)}, ${state.me.lon.toFixed(6)}</b><br><span class="small">${dms(state.me.lat, 'N', 'S')} ${dms(state.me.lon, 'E', 'W')} · ±${Math.round(state.me.acc)} м</span></div>` : '<div class="w-press">⚠️ GPS байршил хараахан олдоогүй байна. Задгай газар гарч хүлээнэ үү.</div>'}
    <div class="row" style="align-items:center">Итгэлтэй хүний дугаар:
      <input id="sos-num" type="tel" value="${esc(num)}" placeholder="99xxxxxx" style="width:130px;font-size:16px;padding:6px;border:1px solid #d0d7de;border-radius:8px"></div>
    <div class="row">
      <button id="sos-sms" class="primary" ${txt ? '' : 'disabled'}>📩 SMS-ээр байршил илгээх</button>
      <button id="sos-share" ${txt ? '' : 'disabled'}>📤 Хуваалцах</button>
    </div>
    <h3>Яаралтай дугаарууд</h3>
    <div class="row">
      <a class="btn sos-call" href="tel:105">🆘 105 Онцгой байдал</a>
      <a class="btn sos-call" href="tel:103">🚑 103 Түргэн тусламж</a>
      <a class="btn sos-call" href="tel:102">🚓 102 Цагдаа</a>
      <a class="btn sos-call" href="tel:101">🚒 101 Гал</a>
    </div>
    <p class="muted small">SMS илгээхэд утасны сүлжээ (хамгийн багадаа 1 зураас) хэрэгтэй. Интернэт шаардлагагүй. Утасны мессеж апп нээгдэж бэлэн бичвэр гарна, та "Илгээх" дарна.</p>`;
  $('sos').classList.remove('hidden');
  $('sos-num').onchange = () => DB.put('kv', $('sos-num').value.trim(), 'sosNumber');
  if ($('sos-sms')) $('sos-sms').onclick = () => {
    const n = $('sos-num').value.trim(); DB.put('kv', n, 'sosNumber');
    location.href = `sms:${encodeURIComponent(n)}${/iPhone|iPad|Mac/.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(sosText())}`;
  };
  if ($('sos-share')) $('sos-share').onclick = async () => {
    const t = sosText();
    if (navigator.share) { try { await navigator.share({ text: t }); } catch (e) { } }
    else { try { await navigator.clipboard.writeText(t); toast('Хууллаа'); } catch (e) { toast(t, 6000); } }
  };
}

/* ================= Цэгийн зураг ================= */
async function resizeImage(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.82));
}
window.savePhoto = async (file) => { const id = uid(); await DB.put('kv', await resizeImage(file), 'photo:' + id); return id; };
const urlCache = new Map();
window.photoURL = async (id) => {
  if (urlCache.has(id)) return urlCache.get(id);
  const b = await DB.get('kv', 'photo:' + id); if (!b) return null;
  const u = URL.createObjectURL(b); urlCache.set(id, u); return u;
};
window.showPhoto = async (id) => { const u = await window.photoURL(id); if (!u) return; $('photoview-img').src = u; $('photoview').classList.remove('hidden'); };
window.renderThumbs = async (el, ids) => {
  el.innerHTML = '';
  for (const id of ids || []) {
    const u = await window.photoURL(id); if (!u) continue;
    const im = document.createElement('img'); im.src = u; im.className = 'thumb'; im.onclick = () => window.showPhoto(id); el.appendChild(im);
  }
};
// Цэгийн popup-д зураг нэмэх хэсэг (app.js showPointPopup дуудна)
window.pointPopupExtra = (p) => `<div class="thumbs" data-thumbs="${p.id}"></div>
  <div class="row"><label class="btn small">📷 Зураг нэмэх<input type="file" accept="image/*" hidden data-addphoto="${p.id}"></label>
  ${p.alt != null ? `<span class="muted small">⛰ ${Math.round(p.alt)} м</span>` : ''}</div>`;
window.bindPointPopupExtra = (root, p) => {
  const th = root.querySelector(`[data-thumbs="${p.id}"]`); if (th) window.renderThumbs(th, p.photos);
  const inp = root.querySelector(`[data-addphoto="${p.id}"]`);
  if (inp) inp.onchange = async () => {
    for (const f of inp.files) { const id = await window.savePhoto(f); (p.photos = p.photos || []).push(id); }
    await DB.put('points', p); if (th) window.renderThumbs(th, p.photos); toast('Зураг хадгалагдлаа');
  };
};
// Цэг хадгалахад өндрийг DEM-ээс нэмнэ
window.fillPointElevation = async (p) => { if (p.alt == null) { const e = await window.elevAt(p.lon, p.lat).catch(() => null); if (e != null) { p.alt = e; await DB.put('points', p); } } };

/* ================= GPX / KML ================= */
const xmlEsc = (s) => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
function buildGPX() {
  const w = state.points.map(p => `<wpt lat="${p.lat}" lon="${p.lon}">${p.alt != null ? `<ele>${p.alt}</ele>` : ''}<time>${new Date(p.created).toISOString()}</time><name>${xmlEsc(p.name)}</name></wpt>`).join('\n');
  const t = state.tracks.map(tr => `<trk><name>${xmlEsc(tr.name)}</name><trkseg>\n${tr.coords.map(c => `<trkpt lat="${c[1]}" lon="${c[0]}">${c[2] != null ? `<ele>${c[2]}</ele>` : ''}${c[3] ? `<time>${new Date(c[3]).toISOString()}</time>` : ''}</trkpt>`).join('\n')}\n</trkseg></trk>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Miniy GPS" xmlns="http://www.topografix.com/GPX/1/1">\n${w}\n${t}\n</gpx>`;
}
function buildKML() {
  const w = state.points.map(p => `<Placemark><name>${xmlEsc(p.name)}</name><Point><coordinates>${p.lon},${p.lat}${p.alt != null ? ',' + p.alt : ''}</coordinates></Point></Placemark>`).join('\n');
  const t = state.tracks.map(tr => `<Placemark><name>${xmlEsc(tr.name)}</name><LineString><coordinates>${tr.coords.map(c => `${c[0]},${c[1]}${c[2] != null ? ',' + c[2] : ''}`).join(' ')}</coordinates></LineString></Placemark>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Миний GPS</name>\n${w}\n${t}\n</Document></kml>`;
}
async function importGeo(file) {
  const txt = await file.text();
  const doc = new DOMParser().parseFromString(txt, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Файлыг уншиж чадсангүй');
  const tag = (el, n) => el.getElementsByTagName(n);
  let np = 0, nt = 0; const now = Date.now();
  const addPoint = async (name, lat, lon, ele) => { if (isNaN(lat) || isNaN(lon)) return; const p = { id: uid(), name: name || 'Цэг', lat, lon, alt: isNaN(ele) ? null : ele, created: now }; await DB.put('points', p); np++; };
  const addTrack = async (name, coords) => {
    if (coords.length < 2) return; let d = 0; for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1], coords[i]);
    const ts = coords.map(c => c[3]).filter(Boolean);
    const t = { id: uid(), name: name || 'Оруулсан зам', start: ts[0] || now, end: ts[ts.length - 1] || now, coords: coords.map(c => [c[0], c[1], c[2], c[3] || now]), dist: d };
    await DB.put('tracks', t); nt++;
  };
  const txtOf = (el, n) => { const x = tag(el, n)[0]; return x ? x.textContent.trim() : ''; };
  if (tag(doc, 'gpx').length) {
    for (const w of tag(doc, 'wpt')) await addPoint(txtOf(w, 'name'), +w.getAttribute('lat'), +w.getAttribute('lon'), parseFloat(txtOf(w, 'ele')));
    for (const trk of [...tag(doc, 'trk'), ...tag(doc, 'rte')]) {
      const pts = [...tag(trk, 'trkpt'), ...tag(trk, 'rtept')].map(p => [+p.getAttribute('lon'), +p.getAttribute('lat'), parseFloat(txtOf(p, 'ele')) || null, Date.parse(txtOf(p, 'time')) || null]);
      await addTrack(txtOf(trk, 'name'), pts);
    }
  } else if (tag(doc, 'kml').length) {
    for (const pm of tag(doc, 'Placemark')) {
      const name = txtOf(pm, 'name');
      for (const pt of tag(pm, 'Point')) { const [lon, lat, ele] = txtOf(pt, 'coordinates').split(',').map(Number); await addPoint(name, lat, lon, ele); }
      for (const ls of tag(pm, 'LineString')) {
        const pts = txtOf(ls, 'coordinates').split(/\s+/).filter(Boolean).map(s => { const [lon, lat, ele] = s.split(',').map(Number); return [lon, lat, isNaN(ele) ? null : ele, null]; });
        await addTrack(name, pts);
      }
    }
  } else throw new Error('GPX эсвэл KML файл биш байна');
  await loadPoints(); await loadTracks(); refreshPoints(); renderPoints(); renderTracks();
  toast(`Оруулсан: ${np} цэг, ${nt} зам`, 4000);
}

/* ================= UI холболт ================= */
$('btn-sos').onclick = openSOS;
$('btn-layers').onclick = () => { const c = $('layercard'); c.classList.toggle('hidden'); if (!c.classList.contains('hidden')) renderLayerCard(); };
$('btn-gpx').onclick = () => download('miniy-gps-' + new Date().toISOString().slice(0, 10) + '.gpx', buildGPX(), 'application/gpx+xml');
$('btn-kml').onclick = () => download('miniy-gps-' + new Date().toISOString().slice(0, 10) + '.kml', buildKML(), 'application/vnd.google-earth.kml+xml');
$('file-geo').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { await importGeo(f); } catch (err) { toast('Алдаа: ' + err.message, 4000); } e.target.value = ''; };
$('photoview').onclick = () => $('photoview').classList.add('hidden');
window.updateTerrainStatus = async () => {
  const meta = await DB.get('kv', 'terrainmeta');
  $('terrain-status').innerHTML = meta && meta.complete ? `✅ Өндрийн мэдээ татагдсан (${fmtBytes(meta.bytes)}).` : '❌ Өндрийн мэдээ татаагүй. Татвал газрын зурагт уулын сүүдэр, замд өндрийн профиль гарна.';
};
$('btn-terrain-dl').onclick = async () => {
  const btn = $('btn-terrain-dl'); btn.disabled = true;
  try {
    await downloadPack('terrain', 'terrain', { prog: $('tr-progress'), bar: $('tr-bar'), text: $('tr-text') });
    $('tr-text').textContent = 'Амжилттай! Апп дахин ачааллаж байна…'; setTimeout(() => location.reload(), 1200);
  } catch (e) { $('tr-text').textContent = 'Алдаа: ' + e.message + '. Дахин дарвал үргэлжилнэ.'; }
  finally { btn.disabled = false; window.updateTerrainStatus(); }
};
