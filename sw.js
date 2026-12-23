const V = 'reader-v12';
const CDN = [
  'lib/jszip.min.js',
  'lib/epub.min.js',
  'lib/pdf.min.mjs',
  'lib/pdf.worker.min.mjs',
  'lib/manrope-latin.woff2',
  'lib/manrope-latin-ext.woff2'
];
const SHELL = ['./', 'index.html', 'sync.js', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  // a failing lib file must not block installation
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL).then(() => Promise.all(CDN.map(u => c.add(u).catch(() => {}))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  if (new URL(r.url).hostname === 'api.github.com') return;   // sync: always the live copy, never kept in the app cache
  const same = new URL(r.url).origin === location.origin;
  if (same) {
    // app files: network first (so updates arrive), cache fallback offline
    e.respondWith(fetch(r).then(res => {
      const cp = res.clone(); caches.open(V).then(c => c.put(r, cp)); return res;
    }).catch(() => caches.match(r).then(h => h || caches.match('index.html'))));
  } else {
    // libraries: cache first
    // (only successful responses are cached, so a failed dictionary lookup is never remembered)
    e.respondWith(caches.match(r).then(h => h || fetch(r).then(res => {
      if (res.ok) { const cp = res.clone(); caches.open(V).then(c => c.put(r, cp)); }
      return res;
    })));
  }
});
