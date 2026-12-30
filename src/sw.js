// aflink service worker: network-first with cache fallback.
//
// Freshness is this site's whole point (overrides fix broken links), so the
// network is always tried first and every successful response replaces the
// cached copy. The cache is only read when the network fails — offline users
// get the last successfully loaded version.
//
// Navigation preload sends a page's request while this worker is still
// starting, so that being network-first costs no start-up time.

const CACHE = 'aflink-v4';

// The first page load is never service-worker-controlled, so the shell must
// be cached at install time or offline fails until the second visit. The
// manifest and icons are re-requested by the browser on load/install, so
// they belong here too.
const PRECACHE = [
  '/',
  '/static/usaf.svg',
  '/static/github.svg',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.resolve(self.registration.navigationPreload?.enable())
      .then(() => caches.keys())
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  // Pages are stored without their query, so /?q=... updates the one homepage copy
  const page = req.mode === 'navigate';
  const key = page ? new URL(req.url).pathname : req;

  event.respondWith(
    Promise.resolve(event.preloadResponse)
      // Offline, Firefox gives an error response where Chrome rejects
      .then((preloaded) => (preloaded && preloaded.type !== 'error' ? preloaded : fetch(req)))
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(key, copy)));
        }
        return res;
      })
      .catch(() =>
        // Offline: serve the cached copy, or the homepage for an uncached page
        // (links here say /tutorial, which the server redirects to /tutorial/)
        caches.match(key)
          .then((hit) => hit || (page ? caches.match(key + '/') : undefined))
          .then((hit) => hit || (page ? caches.match('/') : undefined))
          .then((hit) => hit || Response.error())
      )
  );
});
