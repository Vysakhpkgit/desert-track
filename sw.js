// Keeps the whole app on the phone so it opens with no signal.
// When you change any file, raise this number so phones pick up the new version.
const CACHE = 'desert-track-2';
const FILES = ['./', 'index.html', 'nav.js', 'manifest.json', 'icon.png'];
self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('desert-track-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
const TILES = 'https://tiles.maps.eox.at/';
// Satellite pictures: use the saved copy if there is one, otherwise download it and keep it.
async function tile(e) {
  const c = await caches.open('sat-tiles'), hit = await c.match(e.request.url);
  if (hit) return hit;
  let r;
  try { r = await fetch(e.request.url); } catch { r = await fetch(e.request); }
  if (r.ok || r.type === 'opaque') e.waitUntil(c.put(e.request.url, r.clone()).catch(() => {}));
  return r;
}
self.addEventListener('fetch', e => {
  if (e.request.method === 'GET' && e.request.url.startsWith(TILES) && e.request.destination === 'image') return e.respondWith(tile(e));
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
