/**
 * 《少年精灵王》Safe Static Media Offline Cache Service Worker.
 *
 * Security & correctness invariants:
 * - ONLY intercepts same-origin GET requests under /assets/{maps,sprites,npcs,items,ui,audio,v2}/.
 * - NEVER intercepts /api/, /ws, /sw.js, /assets-manifest.json, probe.{png,webp},
 *   executable code/markup (.js, .mjs, .css, .html), /assets/video/, or Range (HTTP 206) requests.
 * - Normalizes cache keys to canonical same-origin origin+pathname (stripping ?v= query while
 *   keeping .webp vs .png distinct).
 */

const CACHE_PREFIX = 'snjlw-media-';
const CACHE_NAME = 'snjlw-media-v1';
const MEDIA_PATH_RE = /^\/assets\/(?:maps|sprites|npcs|items|ui|audio|v2)\//i;
const FORBIDDEN_EXT_RE = /\.(?:js|mjs|css|html)$/i;
const PROBE_PATH_RE = /\/probe\.(?:png|webp)$/i;

let activeAssetVersion = null;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  const replyPort = event.ports && event.ports[0] ? event.ports[0] : null;

  if (data.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
    return;
  }

  if (data.type === 'CLEAR_MEDIA_CACHE') {
    event.waitUntil(
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys.filter((key) => key.startsWith(CACHE_PREFIX)).map((key) => caches.delete(key)),
          ),
        )
        .then(() => {
          activeAssetVersion = null;
          if (replyPort) replyPort.postMessage({ ok: true });
        })
        .catch(() => {
          if (replyPort) replyPort.postMessage({ ok: false });
        }),
    );
    return;
  }

  if (data.type === 'SET_ASSET_VERSION') {
    if (typeof data.version === 'string' && data.version.trim()) {
      // Track active version gently without nuking unchanged cached files;
      // assetPreloader.ts handles selective refresh & CLEAR_MEDIA_CACHE nukes all.
      activeAssetVersion = data.version.trim();
    }
    if (replyPort) replyPort.postMessage({ ok: true, version: activeAssetVersion });
  }
});

async function handleMediaFetch(event, request, cacheKey) {
  let cache = null;
  try {
    cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  } catch {
    cache = null;
  }

  const res = await fetch(request);
  if (cache && res && res.ok && res.status === 200 && res.type !== 'opaque') {
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Never poison media cache with SPA/captive-portal HTML responses.
    if (!contentType.includes('text/html')) {
      const writePromise = cache.put(cacheKey, res.clone()).catch(() => {});
      try {
        event.waitUntil(writePromise);
      } catch {
        // Ignore if waitUntil cannot be extended; writePromise still runs.
      }
    }
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  // Preserve HTTP 206 streaming for <audio>/<video> (especially iOS Safari).
  if (request.headers.has('range')) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;

  const pathname = url.pathname;
  if (
    pathname === '/sw.js' ||
    pathname === '/assets-manifest.json' ||
    pathname.startsWith('/api/') ||
    pathname === '/ws' ||
    pathname.startsWith('/ws/') ||
    PROBE_PATH_RE.test(pathname) ||
    FORBIDDEN_EXT_RE.test(pathname) ||
    !MEDIA_PATH_RE.test(pathname)
  ) {
    return;
  }

  const cacheKey = new Request(`${url.origin}${pathname}`, { method: 'GET' });
  event.respondWith(handleMediaFetch(event, request, cacheKey));
});
