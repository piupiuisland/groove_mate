// SPDX-License-Identifier: GPL-2.0-only
/// <reference lib="webworker" />
/**
 * Groove Mate service worker (ARCHITECTURE.md §12). Built by scripts/build-sw.ts, which
 * injects the precache list (every file of the build) and a content-derived build id.
 *
 *  - navigation: network-first; offline, this build's precached index.html (never re-cached)
 *  - same-origin GET: cache-first from the precache, network fallback
 *  - cross-origin: not handled
 *  - updates wait until the page sends SKIP_WAITING (the user accepted the update)
 */
declare const __PRECACHE__: string[];
declare const __BUILD_ID__: string;

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE_PREFIX = 'groove-mate-';
const CACHE = `${CACHE_PREFIX}${__BUILD_ID__}`;
const scopeUrl = (path: string) => new URL(path, sw.registration.scope).href;
const INDEX = () => scopeUrl('./index.html');

sw.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(__PRECACHE__.map(scopeUrl))));
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k)),
      );
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') void sw.skipWaiting();
});

/**
 * Pages: the network when online (always the latest deploy), otherwise this build's own precached
 * index.html. Never write a fetched page into the cache: after a new deploy that page would point
 * at assets only the waiting new worker has cached, and the app would open blank offline.
 */
async function networkFirstPage(request: Request): Promise<Response> {
  try {
    return await fetch(request);
  } catch {
    return (await caches.match(INDEX(), { cacheName: CACHE })) ?? Response.error();
  }
}

async function cacheFirst(request: Request): Promise<Response> {
  const cached = await caches.match(request, { cacheName: CACHE });
  return cached ?? fetch(request);
}

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== sw.location.origin) return;
  event.respondWith(request.mode === 'navigate' ? networkFirstPage(request) : cacheFirst(request));
});
