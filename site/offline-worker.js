// The build substitutes the app's revision so a new deployment warms a new cache.
const CACHE_PREFIX = 'slopculator-offline-';
const CACHE = CACHE_PREFIX + '__APP_REVISION__';
const APP = '/app';
const ASSETS = ['/manifest.webmanifest', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  // An HTTP cache entry can outlive the deployment that supplied it.
  const fresh = [APP, ...ASSETS].map((path) => new Request(path, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()));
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
  event.respondWith((async () => {
    try {
      const live = await fetch(request, { cache: 'no-cache' });
      if (live.status < 500) return live;
      return await caches.match(path, { cacheName: CACHE }) ?? live;
    } catch {
      return await caches.match(path, { cacheName: CACHE }) ?? Response.error();
    }
  })());
});
