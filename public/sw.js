// Service worker : fichiers statiques en cache, pages en « réseau d'abord » avec page hors ligne.
const CACHE = 'batimatch-v4';
const ASSETS = ['/style.css', '/app.js', '/fonts/archivo.woff2', '/icon.svg', '/icon-192.png', '/hors-ligne'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') { e.respondWith(fetch(req).catch(() => caches.match('/hors-ligne'))); return; }
  if (ASSETS.includes(new URL(req.url).pathname)) e.respondWith(caches.open(CACHE).then(c => c.match(req).then(r => { const f = fetch(req).then(n => { c.put(req, n.clone()); return n; }).catch(() => r); return r || f; })));
});
