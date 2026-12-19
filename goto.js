/* Цэг рүү очих: шулуун чиглэл, үлдсэн зай, зүг, луужин сум, хүрэхэд мэдэгдэх */
'use strict';

const G = { id: null, heading: null, compassOn: false, arrived: false };
const CARD = ['Хойд', 'Зүүн хойд', 'Зүүн', 'Зүүн өмнө', 'Өмнө', 'Баруун өмнө', 'Баруун', 'Баруун хойд'];

function bearing(a, b) { // a,b = [lon,lat] -> 0..360, хойд = 0
  const r = Math.PI / 180, f1 = a[1] * r, f2 = b[1] * r, dl = (b[0] - a[0]) * r;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}
function gotoTarget() { return G.id ? state.points.find(p => p.id === G.id) : null; }

window.gotoId = () => G.id;

window.startGoto = async (id) => {
  const p = state.points.find(x => x.id === id);
  if (!p) return;
  G.id = id; G.arrived = false;
  await DB.put('kv', id, 'goto');
  $('gotobar').classList.remove('hidden');
  $('g-name').textContent = p.name;
  if ('DeviceOrientationEvent' in window && typeof DeviceOrientationEvent.requestPermission !== 'function') enableCompass();
  window.onGotoPos();
  fitGoto();
};

window.stopGoto = async () => {
  G.id = null;
  await DB.del('kv', 'goto');
  $('gotobar').classList.add('hidden');
  if (map && map.getSource('goto')) map.getSource('goto').setData(emptyFC());
};

function fitGoto() {
  const p = gotoTarget(); if (!p || !map) return;
  setFollow(false);
  if (state.me) {
    const b = new maplibregl.LngLatBounds([state.me.lon, state.me.lat], [state.me.lon, state.me.lat]).extend([p.lon, p.lat]);
    map.fitBounds(b, { padding: { top: 140, bottom: 320, left: 60, right: 60 }, maxZoom: 16 });
  } else map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 13) });
}

window.onGotoPos = () => {
  const p = gotoTarget();
  if (!p) return;
  const src = map && map.getSource('goto');
  if (!state.me) {
    $('g-dist').textContent = 'GPS хүлээж байна…';
    $('g-dir').textContent = '';
    return;
  }
  const me = [state.me.lon, state.me.lat], to = [p.lon, p.lat];
  const d = haversine(me, to), brg = bearing(me, to);
  if (src) src.setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: [me, to] }, properties: {} });
  $('g-dist').textContent = fmtDist(d);
  let dir = `${CARD[Math.round(brg / 45) % 8]} зүгт · ${Math.round(brg)}°`;
  const sp = state.me.speed;
  if (sp != null && sp > 0.7) {
    const sec = d / sp, h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    dir += ` · ойролцоогоор ${h ? h + ' ц ' : ''}${m} мин`;
  }
  $('g-dir').textContent = dir;
  // Сум: луужин асаалттай бол утасны чиглэлд, эсвэл хөдөлж буй чиглэлд, үгүй бол хойд зүгт харьцуулна
  let ref = 0;
  if (G.compassOn && G.heading != null) ref = G.heading;
  else if (state.me.heading != null && sp > 1) ref = state.me.heading;
  $('g-arrow').style.transform = `rotate(${brg - ref - 90}deg)`;
  $('g-arrow').title = ref ? '' : 'Хойд зүгт харьцуулсан';
  if (!G.arrived && d <= Math.max(25, state.me.acc)) {
    G.arrived = true;
    toast('🎉 Та "' + p.name + '" цэгт хүрлээ!', 5000);
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  } else if (G.arrived && d > 80) G.arrived = false;
};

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
$('g-fit').onclick = fitGoto;
$('g-compass').onclick = () => { if (!G.compassOn) enableCompass(); };

// Апп дахин нээгдэхэд өмнөх "очих" горимыг сэргээнэ
(async () => {
  for (let i = 0; i < 40 && !state.points.length; i++) await new Promise(r => setTimeout(r, 100));
  const id = await DB.get('kv', 'goto').catch(() => null);
  if (id && state.points.find(p => p.id === id)) {
    G.id = id;
    $('gotobar').classList.remove('hidden');
    $('g-name').textContent = gotoTarget().name;
    window.onGotoPos();
  }
})();
