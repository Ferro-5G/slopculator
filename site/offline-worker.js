// The build substitutes the app's revision so a new deployment warms a new cache.
const CACHE_PREFIX = 'slopculator-offline-';
const CACHE = CACHE_PREFIX + '__APP_REVISION__';
const APP = '/app';
const ASSETS = ['/manifest.webmanifest', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    // Reuse the HTTP cache from the initial navigation on first install so visit #1 downloads /app once.
    // On an update from an older revision, bypass any fresh HTTP cache entry so the new deployment is cached.
    const keys = await caches.keys();
    const isUpdate = keys.some((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE);
    const mode = isUpdate ? 'reload' : 'force-cache';
    const cache = await caches.open(CACHE);
    await cache.addAll([APP, ...ASSETS].map((path) => new Request(path, { cache: mode })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE).map((key) => caches.delete(key))),
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = request.mode === 'navigate' && url.pathname === APP ? APP
    : ASSETS.includes(url.pathname) ? url.pathname : null;
  if (!path) return;
  // Stale-while-revalidate: serve immediately from the revisioned cache so Slow 3G and lie-fi never stall,
  // then refresh in the background and check for a newer worker revision when online so the next reload updates.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(path);
    if (cached) {
      if (!self.navigator || self.navigator.onLine !== false) {
        event.waitUntil((async () => {
          try {
            const live = await fetch(new Request(path, { cache: 'no-cache' }));
            if (live.ok && await caches.has(CACHE)) await cache.put(path, live);
          } catch {
            // Offline or lie-fi: keep the last good cached copy.
          }
          if (path === APP) {
            try { await self.registration.update(); } catch { /* ignore offline update check */ }
          }
        })());
      }
      return cached;
    }
    try {
      const live = await fetch(request, { cache: 'no-cache' });
      if (live.ok && await caches.has(CACHE)) event.waitUntil(cache.put(path, live.clone()));
      return live;
    } catch {
      return Response.error();
    }
  })());
});
