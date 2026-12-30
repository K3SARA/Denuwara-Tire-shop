const CACHE_NAME = 'cashew-billing-v179';
const ASSETS = [
  './',
  './index.html',
  './receipt-print.html',
  './receipt.html',
  './manifest.json?v=146',
  './css/variables.css?v=146',
  './css/base.css?v=146',
  './css/components.css?v=163',
  './css/pages.css?v=164',
  './fonts/SamsungOne-400.woff2',
  './fonts/SamsungOne-700.woff2',
  './vendor/leaflet/leaflet.css?v=146',
  './vendor/leaflet/leaflet.js?v=146',
  './vendor/leaflet/images/marker-icon.png',
  './vendor/leaflet/images/marker-icon-2x.png',
  './vendor/leaflet/images/marker-shadow.png',
  './vendor/leaflet/images/layers.png',
  './vendor/leaflet/images/layers-2x.png',
  './js/deploy-config.js?v=146',
  './js/supabase-config.js?v=146',
  './js/db.js?v=165',
  './js/auth.js?v=164',
  './js/app.js?v=160',
  './js/billing.js?v=162',
  './js/history.js?v=163',
  './js/customers.js?v=163',
  './js/suppliers.js?v=157',
  './js/collection.js?v=163',
  './js/expenses.js?v=158',
  './js/pdf.js?v=146',
  './js/reports.js?v=163',
  './js/inventory.js?v=146',
  './js/share.js?v=164',
  './js/receipt-print.js?v=146',
  './js/receipt-preview.js?v=146',
  './js/loader.js?v=163',
  './icons/jco-loader.svg',
  './js/clear-inputs.js?v=147',
  './js/home.js?v=160',
  './js/recovery.js?v=165',
  './js/drafts.js?v=158',
  './icons/logo-print.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        ASSETS.map((url) =>
          cache.add(url).catch(() => {
            // Skip missing/unreachable assets instead of failing SW install.
          })
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  if (
    e.request.method !== 'GET' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.endsWith('/deploy-config.js') ||
    url.pathname.endsWith('/supabase-config.js')
  ) {
    return;
  }

  // HTML navigation: network-first so users always get fresh HTML after updates.
  // Falls back to cached index.html when offline.
  if (e.request.mode === 'navigate') {
    const cachedPage = () =>
      caches.open(CACHE_NAME).then(async (cache) =>
        (await cache.match(e.request, { ignoreSearch: true })) ||
        (await cache.match('./index.html'))
      );

    e.respondWith(
      fetch(e.request)
        .then(async (res) => {
          if (res && res.ok) {
            try {
              const copy = res.clone();
              caches.open(CACHE_NAME)
                .then((cache) => cache.put(e.request, copy))
                .catch(() => {});
            } catch (err) {}
            return res;
          }
          // A 5xx here usually means the host is still waking the server
          // (serverless sleep). Open the saved copy instead of an error page;
          // the app's own data calls wait for the server to come up.
          if (res && res.status >= 500) {
            const page = await cachedPage();
            if (page) return page;
          }
          return res;
        })
        .catch(async () =>
          (await cachedPage()) || new Response('Offline', { status: 504 })
        )
    );
    return;
  }

  // Same-origin assets: stale-while-revalidate
  // Serve cached instantly, update cache in background for next load
  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.open(CACHE_NAME).then((cache) => {
        return cache.match(e.request).then((cached) => {
          const fetchPromise = fetch(e.request).then((res) => {
            if (res && res.ok) {
              try {
                const copy = res.clone();
                cache.put(e.request, copy).catch(() => {});
              } catch (err) {}
            }
            return res;
          }).catch(() => null);

          if (cached) return cached;

          return fetchPromise.then((res) => {
            if (res) return res;
            if (e.request.destination === 'document') {
              return cache.match('./index.html').then((page) => page || new Response('Offline', { status: 504 }));
            }
            return new Response('', { status: 504, statusText: 'Offline' });
          });
        });
      })
    );
    return;
  }

  // External resources (Google Fonts, etc): cache-first with network fallback
  // Ensures fonts are available offline after first successful load
  e.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.match(e.request).then((cached) => {
        if (cached) return cached;
        return fetch(e.request).then((res) => {
          if (res && res.ok) {
            try {
              const copy = res.clone();
              cache.put(e.request, copy).catch(() => {});
            } catch (err) {}
          }
          return res;
        }).catch(() => new Response('', { status: 504, statusText: 'Offline' }));
      });
    })
  );
});





















