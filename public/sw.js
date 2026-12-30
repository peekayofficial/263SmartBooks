const CACHE_NAME = 'sb263-shell-v13';
const CORE_SHELL = [
  '/',
  '/login',
  '/pos',
  '/sales',
  '/sales/receipts',
  '/customers',
  '/suppliers',
  '/purchasing',
  '/inventory',
  '/inventory/operations',
  '/reports/sales',
  '/reports/financials',
  '/accounting',
  '/accounting/banking',
  '/accounting/assets',
  '/currencies',
  '/expenses',
  '/integrations',
  '/payroll',
  '/security',
  '/settings',
  '/users',
  '/sync',
  '/backup-restore',
  '/shop',
  '/plan',
  '/terms',
  '/manifest.webmanifest',
  '/263smartbooks-logo.png?v=4',
  '/263smartbooks-logo-dark.png?v=4',
  '/263smartbooks-mark.png?v=4',
  '/printcircuit-logo.png',
  '/favicon.ico?v=4',
  '/icon.png',
  '/icons/icon-192.png?v=4',
  '/icons/icon-512.png?v=4',
  '/icons/apple-touch-icon.png?v=4',
  '/icons/icon-maskable-512.png?v=4',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.allSettled(
        CORE_SHELL.map((url) =>
          fetch(url, { credentials: 'same-origin', cache: 'reload' })
            .then((res) => {
              if (res && res.ok) {
                return cache.put(url, res);
              }
              return undefined;
            })
            .catch(() => undefined)
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data && event.data.type === 'FORCE_REFRESH_CACHE') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).then(() => self.skipWaiting())
    );
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'sb263-sync-queue') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: 'SB263_FLUSH_SYNC' });
        }
      })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    if (request.url.includes('/api/')) {
      event.respondWith(
        fetch(request).catch(
          () =>
            new Response(
              JSON.stringify({
                offline: true,
                error: 'Device is offline. Transaction will be queued locally in IndexedDB.',
              }),
              {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              }
            )
        )
      );
    }
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never serve stale /api/ GET responses except returning structured 503 when offline
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            JSON.stringify({
              offline: true,
              error: 'Device is currently offline. Showing local IndexedDB data where available.',
            }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            }
          )
      )
    );
    return;
  }

  // Always refresh app icons, logos, favicon & manifest from network when online so devices update automatically
  const isMutableBrandAsset =
    url.pathname === '/favicon.ico' ||
    url.pathname === '/icon.png' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/263smartbooks-');

  if (isMutableBrandAsset) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(async () => (await caches.match(request)) || caches.match(url.pathname))
    );
    return;
  }

  // Next.js static hashed bundles & fonts -> Cache First with background update
  const isImmutableAsset =
    url.pathname.startsWith('/_next/static/') ||
    /\.(?:png|jpg|jpeg|svg|webp|css|js|woff2?)$/i.test(url.pathname);

  if (isImmutableAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
    return;
  }

  // App pages / RSC routes -> Network First with Cache Fallback
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res && res.status === 200 && request.mode === 'navigate') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return res;
      })
      .catch(async () => {
        const exact = await caches.match(request);
        if (exact) return exact;
        const pathMatch = await caches.match(url.pathname);
        if (pathMatch) return pathMatch;
        return (await caches.match('/')) || Response.error();
      })
  );
});
