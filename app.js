/* Миний GPS — офлайн газрын зурагтай GPS веб апп */
'use strict';

const APP_VERSION = '2.1.0';
const MONGOLIA_BOUNDS = [[87.7, 41.5], [119.95, 52.2]];
const BASE = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '');

/* ---------------- IndexedDB ---------------- */
const DB = (() => {
  let dbp;
  function open() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('miniigps', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('kv');
        db.createObjectStore('mapparts');
        db.createObjectStore('points', { keyPath: 'id' });
        db.createObjectStore('tracks', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      const req = fn(s);
      if (req) req.onsuccess = () => { out = req.result; };
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
  return {
    get: (store, key) => tx(store, 'readonly', s => s.get(key)),
    put: (store, val, key) => tx(store, 'readwrite', s => key === undefined ? s.put(val) : s.put(val, key)),
    del: (store, key) => tx(store, 'readwrite', s => s.delete(key)),
    all: (store) => tx(store, 'readonly', s => s.getAll()),
    clear: (store) => tx(store, 'readwrite', s => s.clear()),
  };
})();

/* ---------------- Helpers ---------------- */
const $ = (id) => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function haversine(a, b) {
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function lineLength(coords) {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1], coords[i]);
  return d;
}
function fmtDist(m) {
  if (m < 1000) return Math.round(m) + ' м';
  if (m < 100000) return (m / 1000).toFixed(2) + ' км';
  return Math.round(m / 1000) + ' км';
}
function fmtTime(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
}
function fmtCoord(lat, lon) { return lat.toFixed(6) + ', ' + lon.toFixed(6); }
function dms(v, pos, neg) {
  const s = v >= 0 ? pos : neg; v = Math.abs(v);
  const d = Math.floor(v), mf = (v - d) * 60, m = Math.floor(mf), sec = ((mf - m) * 60).toFixed(1);
  return `${d}°${m}′${sec}″${s}`;
}
function fmtDate(t) {
  const d = new Date(t);
  return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0') +
    ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function fmtBytes(b) { return b > 1e9 ? (b / 1e9).toFixed(2) + ' ГБ' : (b / 1e6).toFixed(0) + ' МБ'; }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

let toastTimer;
function toast(msg, ms = 2500) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

function ask(title, value = '', okText = 'Хадгалах') {
  return new Promise(res => {
    $('modal-title').textContent = title;
    const inp = $('modal-input'); inp.value = value;
    $('modal-ok').textContent = okText;
    $('modal').classList.remove('hidden');
    setTimeout(() => { inp.focus(); inp.select(); }, 50);
    const done = (v) => { $('modal').classList.add('hidden'); $('modal-ok').onclick = $('modal-cancel').onclick = inp.onkeydown = null; res(v); };
    $('modal-ok').onclick = () => done(inp.value.trim() || value);
    $('modal-cancel').onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value.trim() || value); };
  });
}
function confirmBox(title) {
  return new Promise(res => {
    $('modal-title').textContent = title;
    $('modal-input').classList.add('hidden');
    $('modal-ok').textContent = 'Тийм';
    $('modal').classList.remove('hidden');
    const done = (v) => { $('modal').classList.add('hidden'); $('modal-input').classList.remove('hidden'); $('modal-ok').onclick = $('modal-cancel').onclick = null; res(v); };
    $('modal-ok').onclick = () => done(true);
    $('modal-cancel').onclick = () => done(false);
  });
}

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/* ---------------- Offline map data (PMTiles in IndexedDB) ---------------- */
class BlobSource {
  constructor(blob, key = 'mongolia') { this.blob = blob; this.key = key; }
  getKey() { return this.key; }
  async getBytes(offset, length) {
    const data = await this.blob.slice(offset, offset + length).arrayBuffer();
    return { data };
  }
}

async function loadMapBlob() {
  const meta = await DB.get('kv', 'mapmeta');
  if (!meta || !meta.complete) return null;
  const parts = [];
  for (let i = 0; i < meta.count; i++) {
    const p = await DB.get('mapparts', i);
    if (!p) return null;
    parts.push(p);
  }
  return new Blob(parts);
}

async function downloadMap() {
  const btn = $('btn-download');
  btn.disabled = true;
  try {
    if (navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) { } }
    const r = await fetch('map/parts.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('parts.json олдсонгүй');
    const info = await r.json();
    let meta = await DB.get('kv', 'mapmeta');
    if (!meta || meta.version !== info.version || meta.source !== 'download') {
      await DB.clear('mapparts');
      meta = { source: 'download', version: info.version, count: info.parts.length, bytes: info.bytes, done: [], complete: false };
      await DB.put('kv', meta, 'mapmeta');
    }
    $('dl-progress').classList.remove('hidden');
    let doneBytes = info.parts.filter((p, i) => meta.done.includes(i)).reduce((a, p) => a + p.size, 0);
    const show = (extra) => {
      const pct = ((doneBytes + extra) / info.bytes) * 100;
      $('dl-bar').style.width = pct.toFixed(1) + '%';
      $('dl-text').textContent = `Татаж байна: ${fmtBytes(doneBytes + extra)} / ${fmtBytes(info.bytes)} (${pct.toFixed(0)}%) — апп-аа хааж болохгүй`;
    };
    show(0);
    for (let i = 0; i < info.parts.length; i++) {
      if (meta.done.includes(i)) continue;
      const part = info.parts[i];
      const res = await fetch('map/' + part.name, { cache: 'no-store' });
      if (!res.ok) throw new Error(part.name + ' татаж чадсангүй');
      const reader = res.body.getReader();
      const chunks = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.length; show(got);
      }
      if (got !== part.size) throw new Error(part.name + ' дутуу татагдлаа');
      await DB.put('mapparts', new Blob(chunks), i);
      meta.done.push(i); doneBytes += part.size;
      await DB.put('kv', meta, 'mapmeta');
    }
    meta.complete = true;
    await DB.put('kv', meta, 'mapmeta');
    $('dl-text').textContent = 'Амжилттай татлаа! Апп дахин ачааллаж байна…';
    setTimeout(() => location.reload(), 1200);
  } catch (e) {
    $('dl-text').textContent = 'Алдаа: ' + e.message + '. Интернэтээ шалгаад дахин "Татах" дарвал үргэлжилнэ.';
  } finally {
    btn.disabled = false;
  }
}

async function importMapFile(file) {
  if (!file) return;
  $('dl-text').textContent = 'Файлыг хадгалж байна…';
  try {
    const head = new Uint8Array(await file.slice(0, 7).arrayBuffer());
    if (String.fromCharCode(...head) !== 'PMTiles') throw new Error('Энэ .pmtiles файл биш байна');
    if (navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) { } }
    await DB.clear('mapparts');
    // Save in 50 MB pieces so Safari copies the file into its own storage
    const size = 50 * 1024 * 1024; let i = 0;
    for (let off = 0; off < file.size; off += size, i++) {
      const buf = await file.slice(off, off + size).arrayBuffer();
      await DB.put('mapparts', new Blob([buf]), i);
      $('dl-text').textContent = `Хадгалж байна: ${fmtBytes(Math.min(off + size, file.size))} / ${fmtBytes(file.size)}`;
    }
    await DB.put('kv', { source: 'file', version: file.name, count: i, bytes: file.size, done: [], complete: true }, 'mapmeta');
    $('dl-text').textContent = 'Амжилттай! Апп дахин ачааллаж байна…';
    setTimeout(() => location.reload(), 1200);
  } catch (e) {
    $('dl-text').textContent = 'Алдаа: ' + e.message;
  }
}

/* ---------------- Map ---------------- */
let map, hasMapData = false;
const state = {
  me: null,            // {lon, lat, acc, alt, speed, t}
  follow: false,
  points: [],
  tracks: [],
  shownTracks: new Set(),
  rec: null,           // {id, start, coords:[[lon,lat,alt,t]], dist}
  measure: null,       // [[lon,lat],...]
};

function emptyFC() { return { type: 'FeatureCollection', features: [] }; }
function circlePoly(lon, lat, r) {
  const pts = [], n = 48;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const dx = r * Math.cos(a), dy = r * Math.sin(a);
    pts.push([lon + (dx / (111320 * Math.cos(lat * Math.PI / 180))), lat + dy / 110540]);
  }
  return { type: 'Polygon', coordinates: [pts] };
}

async function initMap() {
  const blob = await loadMapBlob().catch(() => null);
  hasMapData = !!blob;
  const style = {
    version: 8,
    glyphs: BASE + 'fonts/{fontstack}/{range}.pbf',
    sprite: BASE + 'sprites/light',
    sources: {},
    layers: [],
  };
  const protocol = new pmtiles.Protocol();
  maplibregl.addProtocol('pmtiles', protocol.tile);
  if (blob) {
    const pm = new pmtiles.PMTiles(new BlobSource(blob));
    protocol.add(pm);
    style.sources.mn = {
      type: 'vector', url: 'pmtiles://mongolia',
      attribution: '© <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>, Protomaps',
    };
    style.layers = window.MAP_LAYERS;
  } else {
    style.layers = [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8eef2' } }];
  }
  style.layers = style.layers.slice();
  if (window.prepareExtraSources) await window.prepareExtraSources(protocol, style).catch(e => console.warn(e));

  map = new maplibregl.Map({
    container: 'map', style, bounds: MONGOLIA_BOUNDS, maxZoom: 18, attributionControl: { compact: true },
    dragRotate: true, pitchWithRotate: false,
  });
  map.touchZoomRotate.enableRotation();
  map.addControl(new maplibregl.NavigationControl({ showZoom: false, visualizePitch: false }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

  map.on('load', () => {
    map.addSource('acc', { type: 'geojson', data: emptyFC() });
    map.addSource('me', { type: 'geojson', data: emptyFC() });
    map.addSource('tracks', { type: 'geojson', data: emptyFC() });
    map.addSource('rec', { type: 'geojson', data: emptyFC() });
    map.addSource('measure', { type: 'geojson', data: emptyFC() });
    map.addSource('points', { type: 'geojson', data: emptyFC() });
    map.addSource('goto', { type: 'geojson', data: emptyFC() });

    map.addLayer({ id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': '#1f6feb', 'fill-opacity': 0.12 } });
    map.addLayer({ id: 'tracks', type: 'line', source: 'tracks', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#8250df', 'line-width': 4, 'line-opacity': 0.85 } });
    map.addLayer({ id: 'rec', type: 'line', source: 'rec', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#d1242f', 'line-width': 4 } });
    map.addLayer({ id: 'measure-line', type: 'line', source: 'measure', filter: ['==', '$type', 'LineString'],
      paint: { 'line-color': '#bf8700', 'line-width': 3, 'line-dasharray': [2, 1] } });
    map.addLayer({ id: 'measure-pt', type: 'circle', source: 'measure', filter: ['==', '$type', 'Point'],
      paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#bf8700', 'circle-stroke-width': 2 } });
    map.addSource('route', { type: 'geojson', data: emptyFC() });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 9 } });
    map.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#0969da', 'line-width': 6 } });
    map.addLayer({ id: 'goto', type: 'line', source: 'goto', layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#0969da', 'line-width': 4, 'line-dasharray': [1, 1.5], 'line-opacity': 0.9 } });
    map.addLayer({ id: 'points', type: 'circle', source: 'points',
      paint: { 'circle-radius': 8, 'circle-color': '#d1242f', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'points-label', type: 'symbol', source: 'points',
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Medium'], 'text-size': 13, 'text-offset': [0, 1.3], 'text-anchor': 'top' },
      paint: { 'text-color': '#7a1016', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
    if (window.LAYERS_APPLY) window.LAYERS_APPLY();
    map.addLayer({ id: 'me', type: 'circle', source: 'me',
      paint: { 'circle-radius': 8, 'circle-color': '#1f6feb', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });

    refreshPoints(); refreshTracks(); refreshRec(); updateMe();
    if (window.onGotoPos) window.onGotoPos();

    map.on('click', 'points', (e) => {
      if (state.measure) return;
      const id = e.features[0].properties.id;
      const p = state.points.find(x => x.id === id);
      if (p) showPointPopup(p);
    });
    map.on('mouseenter', 'points', () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', 'points', () => map.getCanvas().style.cursor = '');
    map.on('click', (e) => {
      if (state.measure) {
        state.measure.push([e.lngLat.lng, e.lngLat.lat]);
        refreshMeasure();
        return;
      }
      // Нэг дарахад: тэмдэг тавиад жижиг цэс (Очих / Хадгалах). Хадгалсан цэг дээр дарвал цэгийн цэс.
      if (map.queryRenderedFeatures(e.point, { layers: ['points'] }).length) return;
      if (longPressFired) { longPressFired = false; return; }
      showMapMenu(e.lngLat.lng, e.lngLat.lat);
    });
  });

  // Stop following when the user drags the map
  map.on('dragstart', () => setFollow(false));

  setupLongPress();

  if (!hasMapData) {
    toast('Офлайн газрын зураг татаагүй байна. Тохиргоо руу орж татна уу.', 5000);
  }
}

let longPressFired = false;
function setupLongPress() {
  let timer = null, startPt = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  map.on('touchstart', (e) => {
    longPressFired = false;
    if (e.originalEvent.touches.length !== 1 || state.measure) return;
    startPt = e.point;
    const ll = e.lngLat;
    timer = setTimeout(() => { timer = null; longPressFired = true; addPointAt(ll.lng, ll.lat); }, 650);
  });
  map.on('touchmove', (e) => { if (timer && startPt && (Math.abs(e.point.x - startPt.x) > 8 || Math.abs(e.point.y - startPt.y) > 8)) cancel(); });
  map.on('touchend', cancel);
  map.on('touchcancel', cancel);
  map.on('movestart', (e) => { if (e.originalEvent) cancel(); });
  map.on('contextmenu', (e) => addPointAt(e.lngLat.lng, e.lngLat.lat)); // desktop right-click
}

// Газрын зураг дээр нэг дарахад гарах цэс: очих, цэг хадгалах
let pickMarker = null;
function clearPick() { if (pickMarker) { pickMarker.remove(); pickMarker = null; } }
function showMapMenu(lon, lat) {
  if (popup) popup.remove();
  clearPick();
  pickMarker = new maplibregl.Marker({ color: '#6e7781', scale: 0.8 }).setLngLat([lon, lat]).addTo(map);
  const d = state.me ? `<div>Надаас шулуунаар: <b>${fmtDist(haversine([state.me.lon, state.me.lat], [lon, lat]))}</b></div>` : '';
  const html = `<div class="muted small">${fmtCoord(lat, lon)}</div>${d}
    <div class="row">
      <button class="small primary" data-act="goto">➜ Очих</button>
      <button class="small" data-act="save">📍 Цэг хадгалах</button>
    </div>`;
  const pp = popup = new maplibregl.Popup({ offset: [0, -30], closeButton: true }).setLngLat([lon, lat]).setHTML(html).addTo(map);
  pp.on('close', () => { if (popup === pp) clearPick(); });
  const el = pp.getElement();
  el.querySelector('[data-act=goto]').onclick = () => { pp.remove(); clearPick(); window.startGotoAt(lon, lat); };
  el.querySelector('[data-act=save]').onclick = () => { pp.remove(); clearPick(); addPointAt(lon, lat); };
}

/* ---------------- GPS ---------------- */
function startGPS() {
  if (!('geolocation' in navigator)) { $('coords').textContent = 'Энэ төхөөрөмж GPS дэмжихгүй байна'; return; }
  navigator.geolocation.watchPosition(onPos, (err) => {
    const msg = err.code === 1 ? 'Байршлын зөвшөөрөл өгөөгүй байна. iPhone: Тохиргоо › Нууцлал › Байршил › Safari вэб сайт › "Ашиглах үед"' :
      err.code === 3 ? 'GPS дохио хүлээж байна… (задгай газар гарвал хурдан олдоно)' : 'GPS алдаа: ' + err.message;
    $('coords').textContent = msg;
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}

function onPos(pos) {
  const c = pos.coords;
  state.me = { lon: c.longitude, lat: c.latitude, acc: c.accuracy, alt: c.altitude, speed: c.speed, heading: c.heading, t: pos.timestamp };
  $('coords').textContent = fmtCoord(c.latitude, c.longitude);
  let extra = `${dms(c.latitude, 'N', 'S')} ${dms(c.longitude, 'E', 'W')} · нарийвчлал ±${Math.round(c.accuracy)} м`;
  if (c.altitude != null) extra += ` · өндөр ${Math.round(c.altitude)} м`;
  $('coords2').textContent = extra;
  updateMe();
  if (state.follow && map) map.easeTo({ center: [c.longitude, c.latitude], duration: 500 });
  if (state.rec) onRecPos(state.me);
  if (window.onGotoPos) window.onGotoPos();
}

function updateMe() {
  if (!map || !map.getSource('me') || !state.me) return;
  const m = state.me;
  map.getSource('me').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: [m.lon, m.lat] }, properties: {} });
  map.getSource('acc').setData({ type: 'Feature', geometry: circlePoly(m.lon, m.lat, m.acc), properties: {} });
}

function setFollow(on) {
  state.follow = on;
  $('btn-locate').classList.toggle('following', on);
}

/* ---------------- Points ---------------- */
async function loadPoints() {
  state.points = (await DB.all('points')).sort((a, b) => b.created - a.created);
}
function refreshPoints() {
  if (!map || !map.getSource('points')) return;
  map.getSource('points').setData({
    type: 'FeatureCollection',
    features: state.points.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: { id: p.id, name: p.name } })),
  });
}
async function addPointAt(lon, lat, alt) {
  const name = await ask('Цэгийн нэр', 'Цэг ' + (state.points.length + 1));
  if (name === null) return;
  const p = { id: uid(), name, lon, lat, alt: alt ?? null, created: Date.now() };
  await DB.put('points', p);
  state.points.unshift(p);
  refreshPoints(); renderPoints();
  toast('Цэг хадгалагдлаа: ' + name);
  if (window.fillPointElevation) window.fillPointElevation(p);
}
let popup;
function showPointPopup(p) {
  if (popup) popup.remove();
  clearPick();
  const distTxt = state.me ? `<div>Надаас: <b>${fmtDist(haversine([state.me.lon, state.me.lat], [p.lon, p.lat]))}</b></div>` : '';
  const html = `<div class="t"><b>${esc(p.name)}</b></div>
    <div class="muted small">${fmtCoord(p.lat, p.lon)}</div>${distTxt}
    <div class="muted small">${fmtDate(p.created)}</div>
    ${window.pointPopupExtra ? window.pointPopupExtra(p) : ''}
    <div class="row">
      <button class="small primary" data-act="goto">➜ Очих</button>
      <button class="small" data-act="weather">🌤 Цаг агаар</button>
      <button class="small" data-act="copy">Хуулах</button>
      <button class="small" data-act="rename">Нэр</button>
      <button class="small danger" data-act="del">Устгах</button>
    </div>`;
  popup = new maplibregl.Popup({ offset: 12, closeButton: true }).setLngLat([p.lon, p.lat]).setHTML(html).addTo(map);
  popup.getElement().querySelectorAll('button[data-act]').forEach(b => b.onclick = () => pointAction(b.dataset.act, p.id));
  if (window.bindPointPopupExtra) window.bindPointPopupExtra(popup.getElement(), p);
}
async function pointAction(act, id) {
  const p = state.points.find(x => x.id === id);
  if (!p) return;
  if (act === 'goto') { if (popup) popup.remove(); closeSheets(); window.startGoto(id); return; }
  if (act === 'weather') { if (popup) popup.remove(); window.openNatureFor(id); return; }
  if (act === 'copy') {
    const txt = `${p.name}: ${fmtCoord(p.lat, p.lon)}`;
    try { await navigator.clipboard.writeText(txt); toast('Хууллаа'); } catch (e) { toast(txt, 5000); }
  } else if (act === 'rename') {
    const n = await ask('Шинэ нэр', p.name);
    if (n === null) return;
    p.name = n; await DB.put('points', p);
  } else if (act === 'del') {
    if (!await confirmBox(`"${p.name}" цэгийг устгах уу?`)) return;
    if (window.gotoId && window.gotoId() === id) window.stopGoto();
    await DB.del('points', id);
    state.points = state.points.filter(x => x.id !== id);
    if (popup) popup.remove();
  } else if (act === 'go') {
    closeSheets();
    map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 14) });
    setFollow(false);
    setTimeout(() => showPointPopup(p), 600);
  }
  refreshPoints(); renderPoints();
}
function renderPoints() {
  const el = $('tab-points');
  if (!state.points.length) { el.innerHTML = '<div class="empty">Цэг алга. Доорх "Цэг" товч эсвэл газрын зураг дээр удаан дарж нэмнэ.</div>'; return; }
  el.innerHTML = state.points.map(p => {
    const d = state.me ? ' · ' + fmtDist(haversine([state.me.lon, state.me.lat], [p.lon, p.lat])) : '';
    return `<div class="item"><div class="t">${esc(p.name)}</div>
      <div class="muted small">${fmtCoord(p.lat, p.lon)}${d}</div>
      <div class="row"><button class="small primary" data-act="go" data-id="${p.id}">Харах</button>
      <button class="small" data-act="goto" data-id="${p.id}">➜ Очих</button>
      <button class="small" data-act="weather" data-id="${p.id}">🌤 Цаг агаар</button>
      <button class="small" data-act="copy" data-id="${p.id}">Хуулах</button>
      <button class="small danger" data-act="del" data-id="${p.id}">Устгах</button></div></div>`;
  }).join('');
  el.querySelectorAll('button[data-act]').forEach(b => b.onclick = () => pointAction(b.dataset.act, b.dataset.id));
}

/* ---------------- Track recording ---------------- */
let wakeLock = null, recTimer = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { }
}
document.addEventListener('visibilitychange', () => { if (state.rec && document.visibilityState === 'visible') keepAwake(true); });

async function startRec() {
  state.rec = { id: uid(), start: Date.now(), coords: [], dist: 0 };
  await DB.put('kv', state.rec, 'recording');
  if (state.me && state.me.acc <= 50) onRecPos(state.me);
  keepAwake(true);
  uiRec();
  setFollow(true);
  toast('Зам бичиж эхэллээ. Дэлгэцийг асаалттай, апп-аа нээлттэй байлгана уу.', 4500);
}
let lastSave = 0;
function onRecPos(m) {
  const r = state.rec;
  if (m.acc > 50) return; // too inaccurate
  const pt = [m.lon, m.lat, m.alt == null ? null : Math.round(m.alt * 10) / 10, m.t];
  const last = r.coords[r.coords.length - 1];
  if (last) {
    const d = haversine(last, pt);
    if (d < Math.max(5, m.acc / 2)) return; // ignore jitter
    r.dist += d;
  }
  r.coords.push(pt);
  refreshRec();
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); DB.put('kv', r, 'recording'); }
}
function refreshRec() {
  if (!map || !map.getSource('rec')) return;
  const c = state.rec ? state.rec.coords.map(p => [p[0], p[1]]) : [];
  map.getSource('rec').setData(c.length > 1 ? { type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: {} } : emptyFC());
}
function uiRec() {
  const on = !!state.rec;
  $('trackstats').classList.toggle('hidden', !on);
  $('btn-track').classList.toggle('recording', on);
  $('btn-track-label').textContent = on ? 'Зогсоох' : 'Зам бичих';
  clearInterval(recTimer);
  if (on) {
    const tick = () => {
      const r = state.rec; if (!r) return;
      const ms = Date.now() - r.start;
      $('ts-dist').textContent = fmtDist(r.dist);
      $('ts-time').textContent = fmtTime(ms);
      const sp = state.me && state.me.speed != null && state.me.speed >= 0 ? state.me.speed * 3.6 : (ms > 0 ? r.dist / (ms / 3600000) / 1000 : 0);
      $('ts-speed').textContent = sp.toFixed(1) + ' км/ц';
    };
    tick(); recTimer = setInterval(tick, 1000);
  }
}
async function stopRec() {
  const r = state.rec;
  if (!r) return;
  if (!await confirmBox('Зам бичихийг зогсоох уу?')) return;
  state.rec = null; uiRec(); keepAwake(false); refreshRec();
  await DB.del('kv', 'recording');
  if (r.coords.length < 2) { toast('Хэт богино зам тул хадгалсангүй'); return; }
  const name = await ask('Замын нэр', 'Зам ' + fmtDate(r.start));
  const t = { id: r.id, name: name || 'Зам ' + fmtDate(r.start), start: r.start, end: Date.now(), coords: r.coords, dist: r.dist };
  await DB.put('tracks', t);
  state.tracks.unshift(t);
  state.shownTracks.add(t.id);
  refreshTracks(); renderTracks();
  toast('Зам хадгалагдлаа: ' + fmtDist(t.dist));
}
async function loadTracks() {
  state.tracks = (await DB.all('tracks')).sort((a, b) => b.start - a.start);
  const r = await DB.get('kv', 'recording');
  if (r) { state.rec = r; uiRec(); keepAwake(true); toast('Өмнөх зам бичлэг үргэлжилж байна'); }
}
function refreshTracks() {
  if (!map || !map.getSource('tracks')) return;
  map.getSource('tracks').setData({
    type: 'FeatureCollection',
    features: state.tracks.filter(t => state.shownTracks.has(t.id)).map(t => ({
      type: 'Feature', geometry: { type: 'LineString', coordinates: t.coords.map(p => [p[0], p[1]]) }, properties: { id: t.id },
    })),
  });
}
function trackGPX(t) {
  const pts = t.coords.map(p => `<trkpt lat="${p[1]}" lon="${p[0]}">${p[2] != null ? `<ele>${p[2]}</ele>` : ''}<time>${new Date(p[3]).toISOString()}</time></trkpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Miniy GPS" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>${esc(t.name)}</name><trkseg>
${pts}
</trkseg></trk></gpx>`;
}
async function trackAction(act, id) {
  const t = state.tracks.find(x => x.id === id);
  if (!t) return;
  if (act === 'show') {
    state.shownTracks.add(id); refreshTracks(); closeSheets();
    const b = new maplibregl.LngLatBounds();
    t.coords.forEach(p => b.extend([p[0], p[1]]));
    setFollow(false);
    map.fitBounds(b, { padding: 60, maxZoom: 16 });
  } else if (act === 'hide') {
    state.shownTracks.delete(id); refreshTracks();
  } else if (act === 'profile') {
    window.showProfile(t);
  } else if (act === 'gpx') {
    download(t.name.replace(/[\\/:*?"<>|]/g, '_') + '.gpx', trackGPX(t), 'application/gpx+xml');
  } else if (act === 'del') {
    if (!await confirmBox(`"${t.name}" замыг устгах уу?`)) return;
    await DB.del('tracks', id);
    state.tracks = state.tracks.filter(x => x.id !== id);
    state.shownTracks.delete(id); refreshTracks();
  }
  renderTracks();
}
function renderTracks() {
  const el = $('tab-tracks');
  if (!state.tracks.length) { el.innerHTML = '<div class="empty">Хадгалсан зам алга. "Зам бичих" товчоор эхэлнэ.</div>'; return; }
  el.innerHTML = state.tracks.map(t => {
    const shown = state.shownTracks.has(t.id);
    return `<div class="item"><div class="t">${esc(t.name)}</div>
      <div class="muted small">${fmtDate(t.start)} · ${fmtDist(t.dist)} · ${fmtTime(t.end - t.start)}</div>
      <div class="row"><button class="small primary" data-act="show" data-id="${t.id}">Харах</button>
      ${shown ? `<button class="small" data-act="hide" data-id="${t.id}">Нуух</button>` : ''}
      <button class="small" data-act="profile" data-id="${t.id}">⛰ Өндөр</button>
      <button class="small" data-act="gpx" data-id="${t.id}">GPX</button>
      <button class="small danger" data-act="del" data-id="${t.id}">Устгах</button></div></div>`;
  }).join('');
  el.querySelectorAll('button[data-act]').forEach(b => b.onclick = () => trackAction(b.dataset.act, b.dataset.id));
}

/* ---------------- Measure ---------------- */
function refreshMeasure() {
  const pts = state.measure || [];
  const feats = pts.map(c => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: {} }));
  if (pts.length > 1) feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pts }, properties: {} });
  map.getSource('measure').setData({ type: 'FeatureCollection', features: feats });
  $('m-total').textContent = fmtDist(lineLength(pts));
}
function toggleMeasure(on) {
  state.measure = on ? [] : null;
  if (on && state.me) state.measure.push([state.me.lon, state.me.lat]);
  $('measurebar').classList.toggle('hidden', !on);
  $('btn-measure').classList.toggle('active', on);
  refreshMeasure();
  if (on) toast(state.me ? 'Таны байршлаас эхэллээ. Газрын зураг дээр дарна уу.' : 'Газрын зураг дээр дарж цэг нэмнэ');
}

/* ---------------- Sheets / settings ---------------- */
function closeSheets() { ['sheet', 'settings', 'nature', 'sos', 'profile'].forEach(id => $(id).classList.add('hidden')); }
async function updateMapStatus() {
  const meta = await DB.get('kv', 'mapmeta');
  let s;
  if (meta && meta.complete) s = `✅ Газрын зураг татагдсан (${fmtBytes(meta.bytes)}). Интернэтгүй ажиллана.`;
  else if (meta && meta.done && meta.done.length) s = `⚠️ Дутуу татагдсан (${meta.done.length}/${meta.count} хэсэг). "Татах" дарж үргэлжлүүлнэ үү.`;
  else s = '❌ Газрын зураг татаагүй байна.';
  const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!standalone && /iPhone|iPad/.test(navigator.userAgent)) {
    s += '<br><b>Анхаар:</b> Эхлээд Safari-ийн "Хуваалцах ⬆" › "Нүүр дэлгэцэнд нэмэх" хийж, нүүр дэлгэц дээрх апп-аас нээгээд татна уу. Safari дотор татсан зураг апп-д харагдахгүй.';
  }
  $('map-status').innerHTML = s;
  if (window.updateRouteStatus) window.updateRouteStatus();
  if (window.updateTerrainStatus) window.updateTerrainStatus();
  $('btn-delete-map').classList.toggle('hidden', !(meta && (meta.complete || (meta.done && meta.done.length))));
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const e = await navigator.storage.estimate();
      $('storage-info').textContent = `Ашигласан: ${fmtBytes(e.usage || 0)}${e.quota ? ' / боломжит ' + fmtBytes(e.quota) : ''} · ${state.points.length} цэг, ${state.tracks.length} зам`;
    } catch (err) { }
  }
}
async function backup() {
  const data = { app: 'miniigps', version: 1, exported: new Date().toISOString(), points: state.points, tracks: state.tracks, catches: (await DB.get('kv', 'catches')) || [] };
  download('miniigps-noots-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(data), 'application/json');
}
async function restore(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'miniigps') throw new Error('Буруу файл');
    let np = 0, nt = 0;
    for (const p of data.points || []) { if (!state.points.find(x => x.id === p.id)) { await DB.put('points', p); np++; } }
    for (const t of data.tracks || []) { if (!state.tracks.find(x => x.id === t.id)) { await DB.put('tracks', t); nt++; } }
    if (data.catches && data.catches.length) {
      const cur = (await DB.get('kv', 'catches')) || [];
      data.catches.forEach(c => { if (!cur.find(x => x.id === c.id)) cur.push(c); });
      await DB.put('kv', cur, 'catches');
    }
    await loadPoints(); await loadTracks();
    refreshPoints(); renderPoints(); renderTracks(); updateMapStatus();
    toast(`Сэргээлээ: ${np} цэг, ${nt} зам`);
  } catch (e) { toast('Алдаа: ' + e.message); }
}

/* ---------------- Wire up UI ---------------- */
function bindUI() {
  $('btn-locate').onclick = () => {
    if (!state.me) { toast('GPS байршил хүлээж байна…'); return; }
    setFollow(true);
    map.flyTo({ center: [state.me.lon, state.me.lat], zoom: Math.max(map.getZoom(), 15) });
  };
  $('btn-point').onclick = () => {
    if (state.me) addPointAt(state.me.lon, state.me.lat, state.me.alt);
    else { const c = map.getCenter(); toast('GPS олдоогүй тул газрын зургийн голд тавина'); addPointAt(c.lng, c.lat); }
  };
  $('btn-track').onclick = () => state.rec ? stopRec() : startRec();
  $('btn-measure').onclick = () => toggleMeasure(!state.measure);
  $('m-undo').onclick = () => { if (state.measure) { state.measure.pop(); refreshMeasure(); } };
  $('m-clear').onclick = () => { if (state.measure) { state.measure = []; refreshMeasure(); } };
  $('m-close').onclick = () => toggleMeasure(false);
  $('btn-list').onclick = () => { $('settings').classList.add('hidden'); $('nature').classList.add('hidden'); renderPoints(); renderTracks(); $('sheet').classList.toggle('hidden'); };
  $('btn-settings').onclick = () => { $('sheet').classList.add('hidden'); $('nature').classList.add('hidden'); updateMapStatus(); $('settings').classList.toggle('hidden'); };
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => $(b.dataset.close).classList.add('hidden'));
  document.querySelectorAll('.tab:not(.ntab)').forEach(b => b.onclick = () => {
    document.querySelectorAll('.tab:not(.ntab)').forEach(x => x.classList.toggle('active', x === b));
    $('tab-points').classList.toggle('hidden', b.dataset.tab !== 'points');
    $('tab-tracks').classList.toggle('hidden', b.dataset.tab !== 'tracks');
  });
  $('btn-download').onclick = downloadMap;
  $('file-map').onchange = (e) => importMapFile(e.target.files[0]);
  $('btn-delete-map').onclick = async () => {
    if (!await confirmBox('Офлайн газрын зургийг устгах уу? (Цэг, зам устахгүй)')) return;
    await DB.clear('mapparts'); await DB.del('kv', 'mapmeta'); location.reload();
  };
  $('btn-backup').onclick = backup;
  $('file-backup').onchange = (e) => e.target.files[0] && restore(e.target.files[0]);
  $('app-version').textContent = 'Хувилбар ' + APP_VERSION;
}

/* ---------------- Start ---------------- */
window.addEventListener('DOMContentLoaded', async function main() {
  bindUI();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
  await loadPoints().catch(() => { });
  await loadTracks().catch(() => { });
  await initMap();
  startGPS();
  if (!hasMapData) { updateMapStatus(); $('settings').classList.remove('hidden'); }
});
