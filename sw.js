// Network first, so updates arrive at once; the cache is only for playing offline.
const FILES = ['./', 'index.html', 'css/style.css', 'icon.svg', 'manifest.webmanifest',
  ...['app', 'engine', 'ai', 'room', 'net', 'pieces', 'sound', 'bot-worker'].map((f) => `js/${f}.js`)];
addEventListener('install', (e) => e.waitUntil(caches.open('fourchess').then((c) => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener('activate', (e) => e.waitUntil(clients.claim()));
addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open('fourchess').then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
