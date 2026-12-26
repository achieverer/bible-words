// Offline support. The app shell is cached on install; Bible data is cached
// the first time it is opened (so any chapter you've read works offline).
const VERSION = 'v28';
const SHELL = `shell-${VERSION}`, DATA = 'data-v1';
const SHELL_FILES = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/render.js', 'js/refs.js', 'js/study.js', 'js/listen.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));   // cache: reload skips the browser's 10-minute cache
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/data/index.json')) {
    // the library list: always try the network first so new versions appear right away
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(DATA).then(d => d.put(e.request, c)); } return r; })
      .catch(() => caches.match(e.request)));
    return;
  }
  if (url.pathname.includes('/data/') || url.pathname.includes('/art/')) {
    // stale-while-revalidate: instant from cache, refreshed in the background
    e.respondWith(caches.open(DATA).then(async c => {
      const hit = await c.match(e.request);
      const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  // app shell: network first (so updates arrive), cache when offline.
  // no-cache: always ask the server whether the file changed (GitHub Pages lets browsers keep files 10 minutes)
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
    if (r.ok) caches.open(SHELL).then(c => c.put(e.request, r.clone()));
    return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
