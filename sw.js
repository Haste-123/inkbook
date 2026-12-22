/* Offline support: caches the app + libraries so it works with no internet. */
const VERSION = 'inkbook-v52', LIBCACHE = 'inkbook-libs-1', ARTCACHE = 'inkbook-art-1';      // the libraries have fixed versions, so they stay when the app updates
const CORE = ['./', './index.html', './styles.css', './app.js', './features.js', './extras.js', './organize.js', './typeset.js', './tables.js', './plus.js', './reminders.js', './declick.js', './sync.js', './history.js', './phone.js', './edit.js', './board.js', './sharp.js', './syllabus.js', './select.js', './smooth.js', './backdrops.js', './marble.js', './io.js', './manifest.json',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
const LIBS = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.9/katex.min.css',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
];

const CDN = new Set(['cdnjs.cloudflare.com', 'cdn.jsdelivr.net']);

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION), libs = await caches.open(LIBCACHE);
    await c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })));
    await Promise.all(LIBS.map(async u => {
      if (await libs.match(u)) return;
      const old = await caches.match(u);                           // already downloaded by an earlier version: move it over
      if (old) await libs.put(u, old); else await libs.add(new Request(u, { mode: 'cors' })).catch(() => {});
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const libs = await caches.open(LIBCACHE);
    for (const k of await caches.keys()) {
      if (k === VERSION || k === LIBCACHE || k === ARTCACHE || !k.startsWith('inkbook-')) continue;
      const old = await caches.open(k);                            // keep fonts and the handwriting reader you already downloaded
      for (const r of await old.keys()) if (CDN.has(new URL(r.url).hostname) && !(await libs.match(r))) { const res = await old.match(r); if (res) await libs.put(r, res).catch(() => {}); }
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin && url.pathname.includes('/art/')) {      // backgrounds and covers: kept after the first time you see them
    e.respondWith((async () => {
      const cache = await caches.open(ARTCACHE), hit = await cache.match(req); if (hit) return hit;
      const res = await fetch(req).catch(() => null); if (!res) return new Response('Offline', { status: 503 });
      if (res.ok) e.waitUntil(cache.put(req, res.clone()).catch(() => {}));
      return res;
    })());
  } else if (url.origin === self.location.origin) {
    // the app's own files: all from one version, so an update never mixes old and new files
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('./index.html') : null);
      return hit || fetch(req).catch(() => new Response('Offline', { status: 503 }));
    })());
  } else if (CDN.has(url.hostname)) {
    e.respondWith((async () => {
      const cache = await caches.open(LIBCACHE), hit = await cache.match(req); if (hit) return hit;
      const res = await fetch(req).catch(() => null); if (!res) return new Response('Offline', { status: 503 });
      if (res.ok || res.type === 'opaque') e.waitUntil(cache.put(req, res.clone()).catch(() => {}));
      return res;
    })());
  }                                                                // anything else (GitHub, Claude) is live data: never cached
});

// Tapping a reminder notification opens Inkbook on the Reminders panel
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { c.postMessage({ openReminders: true }); if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./?reminders=1');
  })());
});
