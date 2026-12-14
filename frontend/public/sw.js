const CACHE_NAME = 'demenag-shell-v5';
const APP_SHELL = [
  '/',
  '/manifest.webmanifest',
  '/assets/logo.png?v=20261214',
  '/assets/logo-dark.png?v=20261214',
  '/assets/logo-horizontal.png',
  '/assets/pwa-192.png?v=20261214',
  '/assets/pwa-512.png?v=20261214',
];

function cacheResponse(request, response) {
  const responseCopy = response.clone();
  void caches
    .open(CACHE_NAME)
    .then((cache) => cache.put(request, responseCopy))
    .catch(() => {});
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/')
  )
    return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) cacheResponse('/', response);
          return response;
        })
        .catch(async () => (await caches.match('/')) || Response.error()),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || url.pathname.endsWith('.webmanifest')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            // Ne jamais mémoriser la page HTML à la place d'un fichier manquant.
            const isHtml = response.headers.get('content-type')?.includes('text/html');
            if (response.ok && !isHtml) cacheResponse(request, response);
            return response;
          }),
      ),
    );
  }
});
