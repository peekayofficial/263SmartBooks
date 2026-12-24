const CACHE_NAME = 'sb263-shell-v1';
const SHELL_ASSETS = [
  '/',
  '/pos',
  '/login',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/printcircuit-logo.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache live accounting, POS, or auth API calls
  if (url.pathname.startsWith('/api/')) return;

  // Network-first for HTML navigations & Next chunks with cached offline fallback
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (req.mode === 'navigate' || url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/'))) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const posCached = await caches.match('/pos');
          if (posCached) return posCached;
          const rootCached = await caches.match('/');
          if (rootCached) return rootCached;
        }
        return new Response('Offline — please reconnect to 263smartbooks.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain' },
        });
      })
  );
});
