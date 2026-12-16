/**
 * 《少年精灵王》Safe High-Speed Service Worker v2 (`public/sw.js`).
 *
 * Security & correctness invariants:
 * - Same-origin hashed Vite chunks (`/assets/*-<hash>.{js,css}`) are cached Cache-First
 *   ONLY from `self.location.origin` with strict MIME agreement (never SPA HTML fallback).
 * - Same-origin static media under `/assets/{maps,sprites,npcs,items,ui,audio,v2,atlases}/`
 *   AND explicitly allowlisted CORS media CDN origins (configured dynamically via
 *   `SET_ALLOWED_CDN_ORIGINS`, never hardcoded) are cached Cache-First with a bounded LRU cap.
 * - MEDIA-ONLY CDN REDLINE: NEVER intercepts or caches external `.js`, `.mjs`, `.cjs`, `.css`,
 *   `.html`, `.htm`, `.wasm`, or `.map` files from any cross-origin host.
 * - NEVER intercepts `/api/`, `/ws`, `/sw.js`, `/assets-manifest.json`, `probe.{png,webp}`,
 *   `/assets/video/`, HTTP 206 `Range` requests, opaque responses, or `text/html` portal pages.
 */

const CACHE_PREFIX = 'snjlw-';
const MEDIA_CACHE_PREFIX = 'snjlw-media-';
const CACHE_NAME = 'snjlw-media-v1';
const CHUNK_CACHE_NAME = 'snjlw-chunks-v2';
const MAX_MEDIA_ENTRIES = 500;
const CDN_ORIGINS_META_KEY = '/__snjlw_sw_allowed_cdn_origins__';

const MEDIA_PATH_RE = /^\/assets\/(?:maps|sprites|npcs|items|ui|audio|v2|atlases)\//i;
const MEDIA_EXT_RE = /\.(?:webp|png|jpe?g|gif|mp3|m4a|ogg|woff2)$/i;
const HASHED_CHUNK_RE = /^\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{6,12}\.(?:js|css)$/i;
const FORBIDDEN_EXT_RE = /\.(?:js|mjs|cjs|css|html|htm|wasm|map)$/i;
const PROBE_PATH_RE = /\/probe\.(?:png|webp)$/i;

let activeAssetVersion = null;
let allowedMediaCdnOrigins = new Set();
let cdnOriginsLoaded = false;

function normalizeOrigins(list) {
  const out = new Set();
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (typeof item !== 'string') continue;
    try {
      const parsed = new URL(item.trim());
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        parsed.origin !== self.location.origin
      ) {
        out.add(parsed.origin);
      }
    } catch {
      // Ignore invalid origin strings
    }
  }
  return out;
}

async function persistAllowedCdnOrigins(originsSet) {
  try {
    const cache = await caches.open(CACHE_NAME);
    const key = new Request(`${self.location.origin}${CDN_ORIGINS_META_KEY}`, { method: 'GET' });
    await cache.put(
      key,
      new Response(JSON.stringify(Array.from(originsSet)), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }),
    );
  } catch {
    // Best-effort metadata persistence
  }
}

async function ensureAllowedCdnOriginsLoaded() {
  if (cdnOriginsLoaded) return;
  cdnOriginsLoaded = true;
  try {
    const cache = await caches.open(CACHE_NAME);
    const key = new Request(`${self.location.origin}${CDN_ORIGINS_META_KEY}`, { method: 'GET' });
    const res = await cache.match(key);
    if (res && res.ok) {
      const parsed = await res.json();
      const loaded = normalizeOrigins(parsed);
      for (const o of loaded) allowedMediaCdnOrigins.add(o);
    }
  } catch {
    // Ignore storage read error
  }
}

function isSafeCacheableResponse(pathname, res, isChunk) {
  if (!res || !res.ok || res.status !== 200 || res.type === 'opaque') return false;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) return false;
  if (isChunk) {
    if (pathname.endsWith('.js') && !ct.includes('javascript')) return false;
    if (pathname.endsWith('.css') && !ct.includes('text/css')) return false;
    return true;
  }
  return true;
}

async function trimMediaCacheIfOversized(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= MAX_MEDIA_ENTRIES) return;
    let excess = keys.length - MAX_MEDIA_ENTRIES;
    for (let i = 0; i < keys.length && excess > 0; i += 1) {
      const url = keys[i].url;
      if (url.endsWith(CDN_ORIGINS_META_KEY)) continue;
      await cache.delete(keys[i]);
      excess -= 1;
    }
  } catch {
    // Best-effort LRU trim
  }
}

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
            .filter(
              (key) =>
                key.startsWith(CACHE_PREFIX) &&
                key !== CACHE_NAME &&
                key !== CHUNK_CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => ensureAllowedCdnOriginsLoaded())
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
            keys
              .filter((key) => key.startsWith(MEDIA_CACHE_PREFIX))
              .map((key) => caches.delete(key)),
          ),
        )
        .then(() => {
          activeAssetVersion = null;
          if (allowedMediaCdnOrigins.size > 0) {
            return persistAllowedCdnOrigins(allowedMediaCdnOrigins);
          }
          return undefined;
        })
        .then(() => {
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
      activeAssetVersion = data.version.trim();
    }
    if (replyPort) replyPort.postMessage({ ok: true, version: activeAssetVersion });
    return;
  }

  if (data.type === 'SET_ALLOWED_CDN_ORIGINS') {
    allowedMediaCdnOrigins = normalizeOrigins(data.origins);
    cdnOriginsLoaded = true;
    event.waitUntil(
      persistAllowedCdnOrigins(allowedMediaCdnOrigins).then(() => {
        if (replyPort) replyPort.postMessage({ ok: true, count: allowedMediaCdnOrigins.size });
      }),
    );
  }
});

async function handleCacheFirstFetch(event, request, cacheName, cacheKey, isChunk, pathname) {
  let cache = null;
  try {
    cache = await caches.open(cacheName);
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  } catch {
    cache = null;
  }

  const res = await fetch(request);
  if (cache && isSafeCacheableResponse(pathname, res, isChunk)) {
    const writePromise = cache
      .put(cacheKey, res.clone())
      .then(() => (isChunk ? undefined : trimMediaCacheIfOversized(cache)))
      .catch(() => {});
    try {
      event.waitUntil(writePromise);
    } catch {
      // Ignore if waitUntil cannot be extended; writePromise still runs.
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

  const pathname = url.pathname;

  if (url.origin !== self.location.origin) {
    // External CDN redline: NEVER intercept or cache executable code/markup, video, or probes.
    if (
      FORBIDDEN_EXT_RE.test(pathname) ||
      !MEDIA_EXT_RE.test(pathname) ||
      PROBE_PATH_RE.test(pathname) ||
      /\/video\//i.test(pathname)
    ) {
      return;
    }
    if (cdnOriginsLoaded && !allowedMediaCdnOrigins.has(url.origin)) {
      return;
    }
    event.respondWith(
      (async () => {
        await ensureAllowedCdnOriginsLoaded();
        if (!allowedMediaCdnOrigins.has(url.origin)) {
          return fetch(request);
        }
        const cacheKey = new Request(`${url.origin}${pathname}`, { method: 'GET' });
        return handleCacheFirstFetch(event, request, CACHE_NAME, cacheKey, false, pathname);
      })(),
    );
    return;
  }

  if (
    pathname === '/sw.js' ||
    pathname === '/assets-manifest.json' ||
    pathname === CDN_ORIGINS_META_KEY ||
    pathname.startsWith('/api/') ||
    pathname === '/ws' ||
    pathname.startsWith('/ws/') ||
    pathname.startsWith('/assets/video/') ||
    PROBE_PATH_RE.test(pathname)
  ) {
    return;
  }

  if (HASHED_CHUNK_RE.test(pathname)) {
    const cacheKey = new Request(`${url.origin}${pathname}`, { method: 'GET' });
    event.respondWith(handleCacheFirstFetch(event, request, CHUNK_CACHE_NAME, cacheKey, true, pathname));
    return;
  }

  if (MEDIA_PATH_RE.test(pathname) && MEDIA_EXT_RE.test(pathname) && !FORBIDDEN_EXT_RE.test(pathname)) {
    const cacheKey = new Request(`${url.origin}${pathname}`, { method: 'GET' });
    event.respondWith(handleCacheFirstFetch(event, request, CACHE_NAME, cacheKey, false, pathname));
  }
});
