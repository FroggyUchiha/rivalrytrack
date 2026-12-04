const CACHE_VERSION = 'rivalry-tracker-shell-v5';
const APP_SHELL = ['/', '/index.html', '/manifest.webmanifest', '/rivalry-logo.jpg', '/assets/achievement-badges.svg'];
const FIREBASE_ENTRYPOINTS = [
  'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js',
  'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js'
];
const OPTIONAL_ASSETS = [
  'https://cdn.tailwindcss.com',
  'https://fonts.googleapis.com/css2?family=Anton&family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;600;700&display=swap'
];

async function cacheModuleGraph(url, cache, visited = new Set()) {
  if (visited.has(url)) return;
  visited.add(url);
  try {
    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) return;
    await cache.put(url, response.clone());
    const source = await response.clone().text();
    const imports = [...source.matchAll(/(?:from\s*|import\s*)["']([^"']+)["']/g)];
    await Promise.all(imports.map(match => {
      const dependency = new URL(match[1], url).href;
      return dependency.startsWith('https://www.gstatic.com/firebasejs/')
        ? cacheModuleGraph(dependency, cache, visited)
        : Promise.resolve();
    }));
  } catch (error) {
    console.warn('Could not pre-cache module', url, error);
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    await cache.addAll(APP_SHELL);
    await Promise.allSettled([
      ...FIREBASE_ENTRYPOINTS.map(url => cacheModuleGraph(url, cache)),
      ...OPTIONAL_ASSETS.map(url => fetch(url, { mode: 'cors' }).then(response => {
        if (response.ok) return cache.put(url, response);
      }))
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('rivalry-tracker-') && key !== CACHE_VERSION).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isFirebaseModule = url.origin === 'https://www.gstatic.com' && url.pathname.includes('/firebasejs/');
  const isTailwind = url.hostname === 'cdn.tailwindcss.com';
  const isFontAsset = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  const isImage = request.destination === 'image' || /\.(?:png|jpe?g|webp|gif|svg|avif|ico)(?:$|\?)/i.test(request.url);

  // Cache every image requested by the app, including remote avatars and CDN images.
  // User-uploaded avatars stored as data URLs are persisted inside cached Firestore documents.
  if (isImage) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok || response.type === 'opaque') {
          await cache.put(request, response.clone());
        }
        return response;
      } catch (error) {
        return cached || Response.error();
      }
    })());
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then(cache => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match('/index.html')))
    );
    return;
  }

  if (isFirebaseModule || isTailwind || isFontAsset) {
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then(cache => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});
