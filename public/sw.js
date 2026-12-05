const STATIC_CACHE = 'marrownode-static-v1';

const PRECACHE_URLS = [
  '/offline',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/logo-mark.png',
  '/logo-mark-dark.png',
];

const SAFE_PUBLIC_ASSETS = new Set([
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/favicon.png',
  '/logo-mark.png',
  '/logo-mark-dark.png',
  '/logo-full.png',
  '/logo-full-dark.png',
  '/marrownode-logo.png',
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return Promise.allSettled(
        PRECACHE_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
        )
      );
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== STATIC_CACHE).map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data.type === 'CLEAR_CACHES') {
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))));
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // 1. Only inspect same-origin GET requests
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 2. SECURITY: Never intercept or cache API calls, OAuth callbacks, RSC payloads, or authenticated routes
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/auth') ||
    request.headers.has('RSC') ||
    url.searchParams.has('_rsc')
  ) {
    return;
  }

  // 3. Always hit the live network for document navigations so auth sessions and project data stay fresh.
  //    Never write authenticated HTML pages to CacheStorage; serve /offline only when network truly fails.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cachedOffline = await caches.match('/offline');
        if (cachedOffline) return cachedOffline;
        return new Response(
          '<!doctype html><html><body style="font-family:sans-serif;padding:2rem;background:#0E1310;color:#F2F3EE;"><h1>You\'re offline</h1><p>Reconnect to continue using MarrowNode.</p></body></html>',
          {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }
        );
      })
    );
    return;
  }

  // 4. Cache static immutable Next.js bundles and official public branding/icon assets safely
  const isNextImmutableStatic = url.pathname.startsWith('/_next/static/');
  const isSafePublicIcon = SAFE_PUBLIC_ASSETS.has(url.pathname);

  if (isNextImmutableStatic || isSafePublicIcon) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') {
              const copy = response.clone();
              caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached);

        return cached || networkFetch;
      })
    );
  }
});
