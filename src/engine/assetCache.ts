/**
 * In-memory LRU pre-decoded image cache & lightweight FPS/jank telemetry for 《少年精灵王》.
 *
 * Solves live player feedback #37-2: `assetPreloader.ts` previously called `img.decode()`
 * on detached temporary `HTMLImageElement` instances that were immediately garbage-collected,
 * forcing the browser to re-decode maps & sprites on scene entry.
 *
 * Keeping strong references to up to `MAX_DECODED_IMAGES` decoded bitmaps ensures frame-1
 * instant rendering on both `<canvas>` (WorldStage / BattleStage) and `<img>` elements
 * while bounding memory safely on mobile devices.
 */

import { assetUrl, extractCanonicalAssetPath, recordAssetLoadFailure, recordAssetLoadSuccess } from '../utils/assetUrl.ts';

const MAX_DECODED_IMAGES = 160;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;

interface DecodedEntry {
  key: string;
  img: HTMLImageElement;
  resolvedUrl: string;
  width: number;
  height: number;
  decodedAt: number;
}

const lruCache = new Map<string, DecodedEntry>();
const inflightMap = new Map<string, Promise<HTMLImageElement | null>>();

let cacheHits = 0;
let cacheMisses = 0;
let decodeSuccesses = 0;
let decodeFailures = 0;

function normalizeCacheKey(rawPathOrUrl: string): string {
  if (!rawPathOrUrl) return '';
  const canonical = extractCanonicalAssetPath(rawPathOrUrl, true);
  if (canonical) return canonical;
  const clean = rawPathOrUrl.split(/[?#]/)[0] ?? rawPathOrUrl;
  return clean;
}

function isImagePath(rawPathOrUrl: string): boolean {
  const clean = (rawPathOrUrl.split(/[?#]/)[0] ?? rawPathOrUrl).trim();
  return IMAGE_EXT_RE.test(clean);
}

function touchEntry(key: string, entry: DecodedEntry): void {
  lruCache.delete(key);
  lruCache.set(key, entry);
  while (lruCache.size > MAX_DECODED_IMAGES) {
    const oldestKey = lruCache.keys().next().value;
    if (oldestKey === undefined) break;
    lruCache.delete(oldestKey);
  }
}

/**
 * Synchronously retrieve a ready, pre-decoded `HTMLImageElement` from the LRU cache.
 * Returns `null` if not yet decoded (callers can fall back to async load or `predecodeImage`).
 */
export function getDecodedImage(pathOrUrl: string): HTMLImageElement | null {
  const key = normalizeCacheKey(pathOrUrl);
  if (!key) return null;
  const hit = lruCache.get(key);
  if (hit && hit.img.complete && hit.img.naturalWidth > 0) {
    cacheHits += 1;
    touchEntry(key, hit);
    return hit.img;
  }
  cacheMisses += 1;
  return null;
}

/** Check if an image path is already decoded and hot in memory without altering stats. */
export function hasDecodedImage(pathOrUrl: string): boolean {
  const key = normalizeCacheKey(pathOrUrl);
  if (!key) return false;
  const hit = lruCache.get(key);
  return Boolean(hit && hit.img.complete && hit.img.naturalWidth > 0);
}

/**
 * Register an already-loaded `HTMLImageElement` into the LRU cache (e.g. from Canvas loaders).
 */
export function rememberDecodedImage(pathOrUrl: string, img: HTMLImageElement): void {
  if (typeof window === 'undefined' || !img.complete || img.naturalWidth <= 0) return;
  const key = normalizeCacheKey(pathOrUrl);
  if (!key || !isImagePath(key)) return;
  touchEntry(key, {
    key,
    img,
    resolvedUrl: img.currentSrc || img.src,
    width: img.naturalWidth,
    height: img.naturalHeight,
    decodedAt: Date.now(),
  });
}

/**
 * Fetch + decode an image into GPU/RAM memory and pin it in the LRU cache.
 * Concurrent calls for the same canonical path share a single in-flight promise.
 */
export function predecodeImage(pathOrUrl: string): Promise<HTMLImageElement | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }
  const key = normalizeCacheKey(pathOrUrl);
  if (!key || !isImagePath(key)) {
    return Promise.resolve(null);
  }

  const existing = lruCache.get(key);
  if (existing && existing.img.complete && existing.img.naturalWidth > 0) {
    cacheHits += 1;
    touchEntry(key, existing);
    return Promise.resolve(existing.img);
  }

  const inflight = inflightMap.get(key);
  if (inflight) return inflight;

  const resolvedUrl = key.startsWith('./assets/') ? assetUrl(key) : pathOrUrl;

  const task = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.decoding = 'async';

    const finishOk = () => {
      if (img.naturalWidth <= 0) {
        decodeFailures += 1;
        resolve(null);
        return;
      }
      recordAssetLoadSuccess(img.currentSrc || resolvedUrl);
      decodeSuccesses += 1;
      touchEntry(key, {
        key,
        img,
        resolvedUrl: img.currentSrc || resolvedUrl,
        width: img.naturalWidth,
        height: img.naturalHeight,
        decodedAt: Date.now(),
      });
      resolve(img);
    };

    const finishErr = () => {
      recordAssetLoadFailure(resolvedUrl);
      // One clean same-origin canonical retry if external mirror failed
      if (key.startsWith('./assets/') && resolvedUrl !== key) {
        const retry = new Image();
        retry.decoding = 'async';
        retry.onload = () => {
          const finalize = () => {
            if (retry.naturalWidth > 0) {
              decodeSuccesses += 1;
              touchEntry(key, {
                key,
                img: retry,
                resolvedUrl: retry.currentSrc || key,
                width: retry.naturalWidth,
                height: retry.naturalHeight,
                decodedAt: Date.now(),
              });
              resolve(retry);
            } else {
              decodeFailures += 1;
              resolve(null);
            }
          };
          if (typeof retry.decode === 'function') {
            retry.decode().catch(() => {}).finally(finalize);
          } else {
            finalize();
          }
        };
        retry.onerror = () => {
          decodeFailures += 1;
          resolve(null);
        };
        retry.src = key;
        return;
      }
      decodeFailures += 1;
      resolve(null);
    };

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(finishOk);
      } else {
        finishOk();
      }
    };
    img.onerror = finishErr;
    img.src = resolvedUrl;
  }).finally(() => {
    inflightMap.delete(key);
  });

  inflightMap.set(key, task);
  return task;
}

/** Pre-decode a batch of canonical paths with bounded concurrency (never blocks UI frames). */
export async function predecodeBatch(
  paths: readonly string[],
  concurrency = 4,
): Promise<number> {
  if (typeof window === 'undefined' || paths.length === 0) return 0;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const p of paths) {
    const k = normalizeCacheKey(p);
    if (!k || seen.has(k) || !isImagePath(k)) continue;
    seen.add(k);
    unique.push(p);
  }
  if (unique.length === 0) return 0;

  let cursor = 0;
  let loaded = 0;
  const workerCount = Math.max(1, Math.min(concurrency, unique.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < unique.length) {
      const idx = cursor;
      cursor += 1;
      const item = unique[idx];
      if (!item) continue;
      const img = await predecodeImage(item);
      if (img) loaded += 1;
    }
  });
  await Promise.all(workers);
  return loaded;
}

export interface AssetCacheStats {
  size: number;
  capacity: number;
  inflight: number;
  hits: number;
  misses: number;
  hitRate: number;
  decodeSuccesses: number;
  decodeFailures: number;
}

export function getAssetCacheStats(): AssetCacheStats {
  const totalLookups = cacheHits + cacheMisses;
  return {
    size: lruCache.size,
    capacity: MAX_DECODED_IMAGES,
    inflight: inflightMap.size,
    hits: cacheHits,
    misses: cacheMisses,
    hitRate: totalLookups > 0 ? Number((cacheHits / totalLookups).toFixed(3)) : 1,
    decodeSuccesses,
    decodeFailures,
  };
}

// ============================================================================
// Lightweight Real-Time FPS & Jank Telemetry (rolling 60-frame window)
// ============================================================================

const FRAME_WINDOW = 60;
const frameDeltas: number[] = [];
let perfRunning = false;
let perfRafId: number | null = null;
let lastFrameTs = 0;
let totalFramesMeasured = 0;
let jankFramesOver32ms = 0;
let jankFramesOver50ms = 0;

export interface PerfSnapshot {
  running: boolean;
  fps: number;
  avgFrameMs: number;
  p95FrameMs: number;
  totalFrames: number;
  jank32Count: number;
  jank50Count: number;
  cache: AssetCacheStats;
}

export function startPerfMonitor(): void {
  if (perfRunning || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return;
  }
  perfRunning = true;
  lastFrameTs = performance.now();

  const tick = (now: number) => {
    if (!perfRunning) return;
    if (typeof document !== 'undefined' && document.hidden) {
      lastFrameTs = now;
      perfRafId = window.requestAnimationFrame(tick);
      return;
    }
    const dt = now - lastFrameTs;
    lastFrameTs = now;
    if (dt > 0 && dt < 250) {
      frameDeltas.push(dt);
      if (frameDeltas.length > FRAME_WINDOW) frameDeltas.shift();
      totalFramesMeasured += 1;
      if (dt > 32) jankFramesOver32ms += 1;
      if (dt > 50) jankFramesOver50ms += 1;
    }
    perfRafId = window.requestAnimationFrame(tick);
  };

  perfRafId = window.requestAnimationFrame(tick);
}

export function stopPerfMonitor(): void {
  perfRunning = false;
  if (perfRafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(perfRafId);
    perfRafId = null;
  }
}

export function getPerfSnapshot(): PerfSnapshot {
  if (frameDeltas.length === 0) {
    return {
      running: perfRunning,
      fps: 60,
      avgFrameMs: 16.67,
      p95FrameMs: 16.67,
      totalFrames: totalFramesMeasured,
      jank32Count: jankFramesOver32ms,
      jank50Count: jankFramesOver50ms,
      cache: getAssetCacheStats(),
    };
  }
  const sum = frameDeltas.reduce((acc, v) => acc + v, 0);
  const avg = sum / frameDeltas.length;
  const sorted = [...frameDeltas].sort((a, b) => a - b);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  const p95 = sorted[p95Idx] ?? avg;
  const fps = avg > 0 ? Math.min(120, Math.round(1000 / avg)) : 60;
  return {
    running: perfRunning,
    fps,
    avgFrameMs: Number(avg.toFixed(2)),
    p95FrameMs: Number(p95.toFixed(2)),
    totalFrames: totalFramesMeasured,
    jank32Count: jankFramesOver32ms,
    jank50Count: jankFramesOver50ms,
    cache: getAssetCacheStats(),
  };
}
