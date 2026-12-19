/* Миний GPS — service worker: апп-ын файлуудыг офлайн хадгална */
const CACHE = 'miniigps-v2.1.0';
const FILES = ["./", "app.css", "app.js", "fonts/Noto%20Sans%20Italic/0-255.pbf", "fonts/Noto%20Sans%20Italic/1024-1279.pbf", "fonts/Noto%20Sans%20Italic/256-511.pbf", "fonts/Noto%20Sans%20Italic/8192-8447.pbf", "fonts/Noto%20Sans%20Medium/0-255.pbf", "fonts/Noto%20Sans%20Medium/1024-1279.pbf", "fonts/Noto%20Sans%20Medium/256-511.pbf", "fonts/Noto%20Sans%20Medium/8192-8447.pbf", "fonts/Noto%20Sans%20Regular/0-255.pbf", "fonts/Noto%20Sans%20Regular/1024-1279.pbf", "fonts/Noto%20Sans%20Regular/256-511.pbf", "fonts/Noto%20Sans%20Regular/8192-8447.pbf", "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "index.html", "lib/LICENSE-maplibre.txt", "lib/LICENSE-suncalc.txt", "lib/maplibre-gl.css", "lib/maplibre-gl.js", "lib/pmtiles.js", "lib/suncalc.js", "manifest.webmanifest", "map-layers.js", "goto.js", "router.js", "nature.js", "extras.js", "fishlog.js", "sprites/light@2x.json", "sprites/light@2x.png", "sprites/light.json", "sprites/light.png"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== 'sat-tiles').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'server.arcgisonline.com') { // хиймэл дагуулын зураг: харсан хэсгийг хадгална
    e.respondWith((async () => {
      const c = await caches.open('sat-tiles');
      const hit = await c.match(url.href);
      if (hit) return hit;
      try { const res = await fetch(url.href, { mode: 'cors' }); if (res.ok) c.put(url.href, res.clone()); return res; }
      catch (err) { return new Response('', { status: 404 }); }
    })());
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/map/') || url.pathname.includes('/route/') || url.pathname.includes('/terrain/')) return; // газрын зургийн хэсгүүдийг шууд сүлжээнээс
  e.respondWith((async () => {
    const cached = await caches.match(e.request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const res = await fetch(e.request);
      if (res.ok && url.pathname.endsWith('.pbf') === false) {
        const c = await caches.open(CACHE); c.put(e.request, res.clone());
      }
      if (!res.ok && url.pathname.includes('/fonts/')) return new Response(new ArrayBuffer(0));
      return res;
    } catch (err) {
      // Офлайн үед байхгүй фонт хүсвэл хоосон хариу (шошго алдаагүй харагдана)
      if (url.pathname.includes('/fonts/')) return new Response(new ArrayBuffer(0));
      if (e.request.mode === 'navigate') return caches.match('./');
      throw err;
    }
  })());
});
