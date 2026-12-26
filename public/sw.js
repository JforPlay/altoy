const CACHE_VERSION = '2.0.1';
const STATIC_CACHE = `altoy-static-${CACHE_VERSION}`;
const DATA_CACHE = `altoy-data-${CACHE_VERSION}`;

const BASE = self.location.pathname.replace(/\/sw\.js$/, '');

const PRECACHE_ASSETS = [
    `${BASE}/js/utils.js`,
    `${BASE}/js/global.script.js`
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then(cache => cache.addAll(PRECACHE_ASSETS))
            .then(() => self.skipWaiting())
    );
});

// Claim clients before the cleanup, so an in-flight fetch already sees the new SW.
self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        await self.clients.claim();
        const keys = await caches.keys();
        await Promise.all(
            keys.filter(key =>
                (key.startsWith('altoy-static-') || key.startsWith('altoy-data-')) &&
                key !== STATIC_CACHE && key !== DATA_CACHE
            ).map(key => caches.delete(key))
        );
    })());
});

// JS/CSS are stale-while-revalidate on purpose: network-first made every page load revalidate ~20 files.
// global.init.js offers a reload after a deploy.
self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    if (event.request.method !== 'GET') return;

    if (url.origin !== self.location.origin) return;

    if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
        event.respondWith(staleWhileRevalidate(event.request, DATA_CACHE));
        return;
    }

    if (url.pathname.match(/\.(js|css)$/)) {
        event.respondWith(staleWhileRevalidate(event.request, STATIC_CACHE));
        return;
    }

    if (url.pathname.match(/\.(png|jpg|jpeg|webp|gif|svg|ico|woff2?)$/)) {
        event.respondWith(cacheFirst(event.request, STATIC_CACHE));
        return;
    }
});

async function cacheFirst(request, cacheName) {
    const cached = await caches.match(request);
    if (cached) return cached;

    try {
        const response = await fetch(request);
        if (response.ok) {
            const cache = await caches.open(cacheName);
            cache.put(request, response.clone());
        }
        return response;
    } catch (e) {
        return new Response('Offline', { status: 503 });
    }
}

async function staleWhileRevalidate(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);

    const fetchPromise = fetch(request).then(response => {
        if (response.ok) {
            cache.put(request, response.clone());
        }
        return response;
    }).catch(() => cached);

    return cached || fetchPromise;
}
