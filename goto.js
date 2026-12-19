/* Цэг рүү очих: шулуун чиглэл, үлдсэн зай, зүг, луужин сум, хүрэхэд мэдэгдэх */
'use strict';

const G = { preview: false, id: null, heading: null, compassOn: false, arrived: false,
  route: null, cum: null, routing: false, lastRouteAt: 0, worker: null, graphReady: false, noGraphWarned: false };
const CARD = ['Хойд', 'Зүүн хойд', 'Зүүн', 'Зүүн өмнө', 'Өмнө', 'Баруун өмнө', 'Баруун', 'Баруун хойд'];

function bearing(a, b) { // a,b = [lon,lat] -> 0..360, хойд = 0
  const r = Math.PI / 180, f1 = a[1] * r, f2 = b[1] * r, dl = (b[0] - a[0]) * r;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}
function gotoTarget() {
  if (G.id === 'tmp') return G.tmp;
  return G.id ? state.points.find(p => p.id === G.id) : null;
}
let tmpMarker = null;
function showTmpMarker() {
  if (tmpMarker) { tmpMarker.remove(); tmpMarker = null; }
  if (G.id === 'tmp' && G.tmp && map) tmpMarker = new maplibregl.Marker({ color: '#0969da' }).setLngLat([G.tmp.lon, G.tmp.lat]).addTo(map);
}

window.gotoId = () => G.id;

// Хадгалаагүй дурын газар руу очих
window.startGotoAt = (lon, lat, name) => {
  window.startGoto('tmp', { id: 'tmp', name: name || 'Сонгосон газар', lon, lat });
};
window.startGoto = async (id, tmpObj) => {
  const p = id === 'tmp' ? (tmpObj || G.tmp) : state.points.find(x => x.id === id);
  if (!p) return;
  // Эхлээд маршрутыг урьдчилан харуулна. "Эхлэх" дарсны дараа чиглүүлэлт эхэлнэ.
  G.prev = G.preview ? G.prev : (G.id ? { id: G.id, tmp: G.tmp && { ...G.tmp } } : null);
  if (id === 'tmp') G.tmp = p;
  G.id = id; G.arrived = false; G.route = null; G.lastRouteAt = 0; G.preview = true;
  loadGraph().then(() => requestRoute(true));
  showTmpMarker(); uiGoto();
  $('g-name').textContent = p.name;
  window.onGotoPos();
  fitGoto();
};
function uiGoto() {
  $('gotobar').classList.toggle('hidden', !G.id);
  $('gotobar').classList.toggle('preview', G.preview);
  $('g-prev-row').classList.toggle('hidden', !G.preview);
  $('g-nav-row').classList.toggle('hidden', G.preview);
}
async function beginGoto() {
  if (!G.id) return;
  G.preview = false; G.prev = null; uiGoto();
  await DB.put('kv', G.id === 'tmp' ? { tmp: G.tmp } : G.id, 'goto');
  if ('DeviceOrientationEvent' in window && typeof DeviceOrientationEvent.requestPermission !== 'function') enableCompass();
  if (state.me) { setFollow(true); map.flyTo({ center: [state.me.lon, state.me.lat], zoom: Math.max(map.getZoom(), 15) }); }
  toast('Чиглүүлэлт эхэллээ');
  window.onGotoPos();
}
async function cancelPreview() {
  const prev = G.prev; G.prev = null; G.preview = false;
  if (prev) { // өмнөх идэвхтэй чиглүүлэлт рүү буцна
    G.id = prev.id; G.tmp = prev.tmp; G.route = null; G.lastRouteAt = 0;
    showTmpMarker(); uiGoto(); $('g-name').textContent = gotoTarget() ? gotoTarget().name : '';
    requestRoute(true); window.onGotoPos();
  } else window.stopGoto();
}

window.stopGoto = async () => {
  G.id = null; G.tmp = null; G.preview = false; G.prev = null; showTmpMarker();
  await DB.del('kv', 'goto');
  uiGoto();
  G.route = null;
  if (map && map.getSource('goto')) map.getSource('goto').setData(emptyFC());
  if (map && map.getSource('route')) map.getSource('route').setData(emptyFC());
};

function fitGoto() {
  const p = gotoTarget(); if (!p || !map) return;
  setFollow(false);
  if (state.me) {
    const b = new maplibregl.LngLatBounds([state.me.lon, state.me.lat], [state.me.lon, state.me.lat]).extend([p.lon, p.lat]);
    map.fitBounds(b, { padding: { top: 140, bottom: 320, left: 60, right: 60 }, maxZoom: 16 });
  } else map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 13) });
}

// ---- route helpers
function routeCum(coords) { const c = [0]; for (let i = 1; i < coords.length; i++) c.push(c[i - 1] + haversine(coords[i - 1], coords[i])); return c; }
function projectOnRoute(p) { // -> {i, t, d, along}
  const co = G.route.coords, kx = Math.cos(p[1] * Math.PI / 180);
  let best = { i: 0, t: 0, d: Infinity };
  for (let i = 0; i < co.length - 1; i++) {
    const ax = co[i][0] * kx, ay = co[i][1], bx = co[i + 1][0] * kx, by = co[i + 1][1];
    const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy;
    let t = L ? ((p[0] * kx - ax) * vx + (p[1] - ay) * vy) / L : 0; t = Math.max(0, Math.min(1, t));
    const q = [(ax + t * vx) / kx, ay + t * vy], d = haversine(p, q);
    if (d < best.d) best = { i, t, d, q };
  }
  best.along = G.cum[best.i] + (G.cum[best.i + 1] - G.cum[best.i]) * best.t;
  return best;
}
function pointAhead(pr, meters) {
  const co = G.route.coords, target = pr.along + meters;
  for (let i = pr.i + 1; i < co.length; i++) if (G.cum[i] >= target) return co[i];
  return co[co.length - 1];
}
function getWorker() {
  if (!G.worker) {
    G.worker = new Worker('router.js');
    G.worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'loaded') { G.graphReady = true; window.onGotoPos(); }
      else if (m.type === 'route') {
        G.routing = false;
        if (!G.id) return;
        const tg = gotoTarget();
        if (!tg || Math.abs(tg.lon * 1e6 - m.tx) > 1 || Math.abs(tg.lat * 1e6 - m.ty) > 1) { G.route = null; requestRoute(true); return; } // хуучин зорилтын хариу
        if (m.result && m.result.coords.length > 1) { G.route = m.result; G.cum = routeCum(m.result.coords); }
        else { G.route = null; toast('Зам олдсонгүй. Шулуун чиглэл харуулж байна.'); }
        window.onGotoPos();
      } else if (m.type === 'error') { G.routing = false; console.warn('router', m.error); }
    };
  }
  return G.worker;
}
async function loadGraph() {
  if (G.graphReady || G.loadingGraph) return;
  const meta = await DB.get('kv', 'routemeta');
  if (!meta || !meta.complete) return false;
  G.loadingGraph = true;
  const parts = [];
  for (let i = 0; i < meta.count; i++) parts.push(await DB.get('kv', 'route:' + i));
  const buf = await new Blob(parts).arrayBuffer();
  getWorker().postMessage({ type: 'load', buffer: buf }, [buf]);
  return true;
}
function requestRoute(force) {
  const p = gotoTarget(); if (!p || !state.me || !G.graphReady || G.routing) return;
  if (!force && Date.now() - G.lastRouteAt < 8000) return;
  G.routing = true; G.lastRouteAt = Date.now();
  getWorker().postMessage({ type: 'route', fx: state.me.lon * 1e6, fy: state.me.lat * 1e6, tx: p.lon * 1e6, ty: p.lat * 1e6 });
}

window.onGotoPos = () => {
  const p = gotoTarget();
  if (!p) return;
  const src = map && map.getSource('goto'), rsrc = map && map.getSource('route');
  if (!state.me) {
    $('g-dist').textContent = 'GPS хүлээж байна…';
    $('g-dir').textContent = '';
    return;
  }
  const me = [state.me.lon, state.me.lat], to = [p.lon, p.lat];
  const straight = haversine(me, to);
  if (!G.graphReady) {
    loadGraph().then(ok => { if (ok === false && !G.noGraphWarned) { G.noGraphWarned = true; toast('Зам дагасан маршрутад Тохиргоо → "Замын сүлжээ татах" хийнэ үү', 5000); } });
  }
  let remain = straight, aheadPt = to, timeTxt = '', viaRoad = false;
  if (G.route) {
    const pr = projectOnRoute(me);
    const offTol = Math.max(60, (state.me.acc || 0) * 1.5);
    if (pr.d > offTol && straight > 50) requestRoute(false); // замаас гарсан бол дахин тооцоолно
    const co = G.route.coords, rest = [pr.q, ...co.slice(pr.i + 1)];
    remain = (G.cum[G.cum.length - 1] - pr.along) + pr.d;
    viaRoad = true;
    aheadPt = pointAhead(pr, 80);
    if (rsrc) rsrc.setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: rest }, properties: {} });
    const conn = [];
    if (pr.d > 15) conn.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [me, pr.q] }, properties: {} });
    const end = co[co.length - 1];
    if (haversine(end, to) > 15) conn.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [end, to] }, properties: {} });
    if (src) src.setData({ type: 'FeatureCollection', features: conn });
    const total = G.cum[G.cum.length - 1] || 1, sec = G.route.time * Math.max(0, remain - pr.d) / total + pr.d / 1.4;
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    timeTxt = `≈ ${h ? h + ' ц ' : ''}${m} мин`;
  } else {
    if (rsrc) rsrc.setData(emptyFC());
    if (src) src.setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: [me, to] }, properties: {} });
    if (G.graphReady) requestRoute(false);
    const sp = state.me.speed;
    if (sp != null && sp > 0.7) { const sec = straight / sp, h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); timeTxt = `≈ ${h ? h + ' ц ' : ''}${m} мин`; }
  }
  const brgT = bearing(me, to), brgA = bearing(me, aheadPt);
  $('g-dist').textContent = fmtDist(remain) + (viaRoad ? ' замаар' : '');
  let dir = `Цэг ${CARD[Math.round(brgT / 45) % 8]} зүгт ${Math.round(brgT)}°`;
  if (viaRoad) dir += ` · шулуунаар ${fmtDist(straight)}`;
  else if (G.routing) dir += ' · маршрут тооцоолж байна…';
  if (timeTxt) dir += ' · ' + timeTxt;
  $('g-dir').textContent = dir;
  // Сум: маршрут байвал замын дагуу 80 м урагшх цэг рүү, үгүй бол цэг рүү
  let ref = 0;
  if (G.compassOn && G.heading != null) ref = G.heading;
  else if (state.me.heading != null && state.me.speed > 1) ref = state.me.heading;
  $('g-arrow').style.transform = `rotate(${brgA - ref - 90}deg)`;
  if (G.preview) {
    $('g-dist').textContent = (viaRoad ? 'Замаар ' : 'Шулуунаар ') + fmtDist(remain);
    $('g-dir').textContent = (G.routing && !viaRoad ? 'Маршрут тооцоолж байна… · ' : '') + (timeTxt ? 'Хугацаа ' + timeTxt + ' · ' : '') + `${CARD[Math.round(brgT / 45) % 8]} зүгт`;
    return;
  }
  if (!G.arrived && straight <= Math.max(25, state.me.acc)) {
    G.arrived = true;
    toast('🎉 Та "' + p.name + '" цэгт хүрлээ!', 5000);
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  } else if (G.arrived && straight > 80) G.arrived = false;
};

// ---- Замын сүлжээ татах
window.updateRouteStatus = async () => {
  const meta = await DB.get('kv', 'routemeta');
  let s;
  if (meta && meta.complete) s = `✅ Замын сүлжээ татагдсан (${fmtBytes(meta.bytes)}).`;
  else if (meta && meta.done && meta.done.length) s = `⚠️ Дутуу татагдсан. "Татах" дарж үргэлжлүүлнэ үү.`;
  else s = '❌ Замын сүлжээ татаагүй байна. Татвал "Очих" нь зам дагасан маршрут гаргана.';
  $('route-status').innerHTML = s;
};
async function downloadRoutes() {
  const btn = $('btn-route-dl'); btn.disabled = true;
  try {
    const r = await fetch('route/parts.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('route/parts.json олдсонгүй');
    const info = await r.json();
    let meta = await DB.get('kv', 'routemeta');
    if (!meta || meta.version !== info.version) { meta = { version: info.version, count: info.parts.length, bytes: info.bytes, done: [], complete: false }; await DB.put('kv', meta, 'routemeta'); }
    $('rt-progress').classList.remove('hidden');
    let doneBytes = info.parts.filter((_, i) => meta.done.includes(i)).reduce((a, p) => a + p.size, 0);
    const show = (x) => { const pct = (doneBytes + x) / info.bytes * 100; $('rt-bar').style.width = pct.toFixed(1) + '%'; $('rt-text').textContent = `Татаж байна: ${fmtBytes(doneBytes + x)} / ${fmtBytes(info.bytes)}`; };
    show(0);
    for (let i = 0; i < info.parts.length; i++) {
      if (meta.done.includes(i)) continue;
      const part = info.parts[i];
      const res = await fetch('route/' + part.name, { cache: 'no-store' });
      if (!res.ok) throw new Error(part.name + ' татаж чадсангүй');
      const reader = res.body.getReader(); const chunks = []; let got = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; show(got); }
      if (got !== part.size) throw new Error(part.name + ' дутуу татагдлаа');
      await DB.put('kv', new Blob(chunks), 'route:' + i);
      meta.done.push(i); doneBytes += part.size; await DB.put('kv', meta, 'routemeta');
    }
    meta.complete = true; await DB.put('kv', meta, 'routemeta');
    $('rt-text').textContent = 'Амжилттай! Одоо "Очих" нь зам дагасан маршрут гаргана.';
    G.graphReady = false; G.loadingGraph = false; loadGraph();
  } catch (e) {
    $('rt-text').textContent = 'Алдаа: ' + e.message + '. Интернэтээ шалгаад дахин дарна уу.';
  } finally { btn.disabled = false; window.updateRouteStatus(); }
}
$('btn-route-dl').onclick = downloadRoutes;

function onOrient(e) {
  let h = null;
  if (e.webkitCompassHeading != null) h = e.webkitCompassHeading;           // iPhone
  else if (e.absolute && e.alpha != null) h = 360 - e.alpha;                   // Android
  if (h == null) return;
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  G.heading = (h + so + 360) % 360;
  window.onGotoPos();
}
async function enableCompass() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') { toast('Луужингийн зөвшөөрөл өгөөгүй байна'); return; }
    }
    window.addEventListener('deviceorientationabsolute', onOrient);
    window.addEventListener('deviceorientation', onOrient);
    G.compassOn = true;
    $('g-compass').textContent = '🧭 Асаалттай';
    $('g-compass').classList.add('primary');
  } catch (e) { toast('Луужин ажиллахгүй байна'); }
}

$('g-stop').onclick = () => window.stopGoto();
$('g-start').onclick = beginGoto;
$('g-cancel').onclick = cancelPreview;
$('g-fit').onclick = fitGoto;
$('g-compass').onclick = () => { if (!G.compassOn) enableCompass(); };

// Апп дахин нээгдэхэд өмнөх "очих" горимыг сэргээнэ
(async () => {
  for (let i = 0; i < 40 && !state.points.length; i++) await new Promise(r => setTimeout(r, 100));
  let id = await DB.get('kv', 'goto').catch(() => null);
  if (id && typeof id === 'object' && id.tmp) { G.tmp = id.tmp; id = 'tmp'; }
  if (id && (id === 'tmp' || state.points.find(p => p.id === id))) {
    G.id = id;
    for (let i = 0; i < 50 && !map; i++) await new Promise(r => setTimeout(r, 100));
    showTmpMarker();
    uiGoto();
    $('g-name').textContent = gotoTarget().name;
    window.onGotoPos();
  }
})();
