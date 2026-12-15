/**
 * Persistent local-first static media preloader for 《少年精灵王》.
 *
 * Works hand-in-hand with `public/sw.js` (`snjlw-media-v1` Cache Storage) and
 * `src/utils/assetUrl.ts` so boot & multiplayer avatars/sprites/maps are fetched once,
 * stored under canonical same-origin pathname keys, and served in <1ms offline thereafter.
 */

import {
  SPLASH_PSD_LAYERS,
  SPLASH_PSD_SIDE_WIDGETS,
  SPLASH_PSD_START_WIDGET,
} from '../data/splashPsdManifest.ts';
import { SPECIES, getSpriteAssetPath } from '../data/sprites.ts';
import { predecodeImage } from './assetCache.ts';
import {
  ASSET_VERSION,
  extractCanonicalAssetPath,
  getAssetCandidates,
  getMirrorHealthSummary,
  identifyMirrorFromUrl,
  recordAssetLoadFailure,
  recordAssetLoadSuccess,
} from '../utils/assetUrl.ts';

export interface AssetManifestEntry {
  path: string; // canonical './assets/...'
  bytes: number;
  pack: 'boot' | 'multiplayer' | 'video';
  group: 'ui' | 'items' | 'npcs' | 'costumes' | 'maps' | 'sprites' | 'audio' | 'video';
}

export interface AssetManifest {
  version: string;
  generatedAt: string;
  totalBytes: number;
  packs: {
    boot: { count: number; bytes: number };
    multiplayer: { count: number; bytes: number };
    video: { count: number; bytes: number };
  };
  entries: AssetManifestEntry[];
}

export type PreloadPackKind = 'boot' | 'multiplayer' | 'all' | 'map';

export interface AssetPreloadSnapshot {
  active: boolean;
  pack: PreloadPackKind | null;
  title: string;
  totalFiles: number;
  doneFiles: number;
  cachedHits: number;
  failedFiles: number;
  totalBytes: number;
  downloadedBytes: number; // includes cached bytes for smooth 0..100% progress
  networkBytes: number; // actual bytes pulled over network this run
  speedBps: number;
  percent: number; // 0..100
  mirrorLabel: string;
  originOnly: boolean;
  currentFile: string;
  failedPaths: string[];
}

export interface CacheStorageStats {
  supported: boolean;
  manifestVersion: string | null;
  bootTotal: number;
  bootCached: number;
  bootBytes: number;
  mpTotal: number;
  mpCached: number;
  mpBytes: number;
  allReady: boolean;
  mpReady: boolean;
  bootReady: boolean;
}

export interface PreloadAssetsOptions {
  pack: PreloadPackKind;
  extraPaths?: string[];
  title?: string;
  concurrency?: number;
  signal?: AbortSignal;
  decodeImages?: boolean;
  onProgress?: (snap: AssetPreloadSnapshot) => void;
}

export const MEDIA_CACHE_NAME = 'snjlw-media-v1';

/** All 15 layered Splash Cover PSD assets guaranteed in the `'boot'` preload pack. */
export const FESTIVAL_POSTER = './assets/ui/festival-poster.webp';
export const FESTIVAL_LETTERING = './assets/ui/festival-lettering.webp';

export const SPLASH_BOOT_ASSET_PATHS: readonly string[] = [
  FESTIVAL_POSTER,
  FESTIVAL_LETTERING,
  SPLASH_PSD_LAYERS.gameLogo.src,
  SPLASH_PSD_LAYERS.dockBase.src,
  SPLASH_PSD_START_WIDGET.src,
  ...Object.values(SPLASH_PSD_SIDE_WIDGETS).flatMap((w) => [w.bubble.src, w.plaque.src]),
];
const MEDIA_CACHE_PREFIX = 'snjlw-media-';
const PACK_READY_STORAGE_KEY = 'snjlw_cached_pack_ver_v1';
const ENTRY_BYTES_STORAGE_KEY = 'snjlw_cached_entry_bytes_v1';
const MANIFEST_TIMEOUT_MS = 8_000;
const FILE_FETCH_TIMEOUT_MS = 12_000;
const PROGRESS_THROTTLE_MS = 80;
const SPEED_WINDOW_MS = 2_500;
const IDLE_YIELD_MS = 120;
const SMALL_SET_THRESHOLD = 12;

const SAFE_NPC_KEY_RE = /^[a-z0-9_-]+$/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i;
const FALLBACK_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
};

let swRegisterPromise: Promise<boolean> | null = null;
let cachedManifest: AssetManifest | null = null;
let manifestLoadPromise: Promise<AssetManifest | null> | null = null;
let cacheVerifyStarted = false;
let cacheLifetime = new AbortController();
let activeForegroundCount = 0;
let activeIdleCancel: (() => void) | null = null;
const foregroundIdleWaiters = new Set<() => void>();

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function isCacheStorageSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.caches !== 'undefined' && typeof window.caches.open === 'function';
}

function isSecureSwOrigin(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const { protocol, hostname } = window.location;
  return (
    protocol === 'https:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

function getDefaultConcurrency(): number {
  if (typeof window === 'undefined') return 4;
  try {
    const coarse =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (coarse || window.innerWidth <= 900) return 4;
  } catch {
    return 4;
  }
  return 6;
}

function defaultTitleForPack(pack: PreloadPackKind): string {
  switch (pack) {
    case 'boot':
      return '正在准备基础资源';
    case 'multiplayer':
      return '正在缓存全图与精灵资源';
    case 'all':
      return '正在下载完整本地资源包';
    case 'map':
      return '正在加载当前场景';
  }
}

function readStorageJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  const storages: Storage[] = [];
  try {
    storages.push(window.localStorage);
  } catch {
    // ignore
  }
  try {
    storages.push(window.sessionStorage);
  } catch {
    // ignore
  }
  for (const s of storages) {
    try {
      const raw = s.getItem(key);
      if (raw) return JSON.parse(raw) as T;
    } catch {
      // try next storage
    }
  }
  return null;
}

function writeStorageJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  let raw: string;
  try {
    raw = JSON.stringify(value);
  } catch {
    return;
  }
  try {
    window.localStorage.setItem(key, raw);
    return;
  } catch {
    // fallback to sessionStorage
  }
  try {
    window.sessionStorage.setItem(key, raw);
  } catch {
    // ignore quota / sandbox errors
  }
}

function removeStorageKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

interface PackReadyRecord {
  boot?: string;
  multiplayer?: string;
}

function readPackReadyRecord(): PackReadyRecord {
  const parsed = readStorageJson<PackReadyRecord>(PACK_READY_STORAGE_KEY);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return {
    boot: typeof parsed.boot === 'string' ? parsed.boot : undefined,
    multiplayer: typeof parsed.multiplayer === 'string' ? parsed.multiplayer : undefined,
  };
}

function setPackReadyMarker(pack: 'boot' | 'multiplayer', version: string | null): void {
  const next = readPackReadyRecord();
  if (version) {
    next[pack] = version;
  } else {
    delete next[pack];
  }
  if (!next.boot && !next.multiplayer) {
    removeStorageKey(PACK_READY_STORAGE_KEY);
  } else {
    writeStorageJson(PACK_READY_STORAGE_KEY, next);
  }
}

function readCachedEntryBytes(): Record<string, number> {
  const parsed = readStorageJson<Record<string, unknown>>(ENTRY_BYTES_STORAGE_KEY);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[k] = v;
    }
  }
  return out;
}

function saveCachedEntryBytes(updates: Map<string, number>): void {
  if (updates.size === 0) return;
  const merged = readCachedEntryBytes();
  let changed = false;
  for (const [k, v] of updates.entries()) {
    if (merged[k] !== v) {
      merged[k] = v;
      changed = true;
    }
  }
  if (changed) {
    writeStorageJson(ENTRY_BYTES_STORAGE_KEY, merged);
  }
}

function normalizeCanonicalPath(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const qIdx = trimmed.search(/[?#]/);
  const clean = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  if (clean.startsWith('./assets/')) return clean;
  if (clean.startsWith('/assets/')) return `.${clean}`;
  const recovered = extractCanonicalAssetPath(clean, false);
  return recovered;
}

function toSameOriginPathname(urlOrPath: string): string | null {
  if (typeof window === 'undefined' || !window.location?.href) {
    const clean = urlOrPath.split(/[?#]/)[0] ?? '';
    if (clean.startsWith('./assets/')) return clean.slice(1);
    if (clean.startsWith('/assets/')) return clean;
    return null;
  }
  const mirrorId = identifyMirrorFromUrl(urlOrPath);
  if (mirrorId && mirrorId !== 'origin') {
    const canonExact = extractCanonicalAssetPath(urlOrPath, false);
    if (!canonExact) return null;
    try {
      return new URL(canonExact, window.location.href).pathname;
    } catch {
      return null;
    }
  }
  try {
    return new URL(urlOrPath, window.location.href).pathname;
  } catch {
    return null;
  }
}

function toSameOriginCacheRequest(urlOrPath: string): Request | null {
  if (typeof window === 'undefined' || !window.location?.origin) return null;
  const pathname = toSameOriginPathname(urlOrPath);
  if (!pathname) return null;
  return new Request(`${window.location.origin}${pathname}`, { method: 'GET' });
}

function inferFallbackMime(urlOrPath: string): string {
  const clean = (urlOrPath.split(/[?#]/)[0] ?? '').toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot >= 0) {
    const mime = FALLBACK_MIME_BY_EXT[clean.slice(dot)];
    if (mime) return mime;
  }
  return 'application/octet-stream';
}

function displayLabelForPath(canonPath: string): string {
  return canonPath.startsWith('./assets/') ? canonPath.slice('./assets/'.length) : canonPath;
}

function notifySwAssetVersion(version: string): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    navigator.serviceWorker.controller?.postMessage({ type: 'SET_ASSET_VERSION', version });
  } catch {
    // ignore
  }
}

function postSwMessageWithReply<T>(
  worker: ServiceWorker,
  message: Record<string, unknown>,
  timeoutMs = 1500,
): Promise<T | null> {
  if (typeof MessageChannel === 'undefined') {
    try {
      worker.postMessage(message);
    } catch {
      // ignore
    }
    return Promise.resolve(null);
  }
  return new Promise<T | null>((resolve) => {
    let settled = false;
    const channel = new MessageChannel();
    const finish = (val: T | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      channel.port1.onmessage = null;
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    channel.port1.onmessage = (ev) => finish((ev.data as T) ?? null);
    try {
      worker.postMessage(message, [channel.port2]);
    } catch {
      finish(null);
    }
  });
}

async function openMediaCache(): Promise<Cache | null> {
  if (!isCacheStorageSupported()) return null;
  try {
    return await window.caches.open(MEDIA_CACHE_NAME);
  } catch {
    return null;
  }
}

async function readCachedPathnames(cache: Cache | null): Promise<Set<string>> {
  const set = new Set<string>();
  if (!cache) return set;
  try {
    const keys = await cache.keys();
    for (const req of keys) {
      try {
        set.add(new URL(req.url).pathname);
      } catch {
        // ignore malformed URL key
      }
    }
  } catch {
    // ignore cache enumeration failure
  }
  return set;
}

function isEntryCached(
  canonPath: string,
  expectedBytes: number | undefined,
  cachedPathnames: Set<string>,
  prevEntryBytes: Record<string, number>,
): boolean {
  if (cachedPathnames.size === 0) return false;
  // If manifest bytes for a previously cached canonical path changed across a deploy, force refresh.
  if (
    typeof expectedBytes === 'number' &&
    expectedBytes > 0 &&
    typeof prevEntryBytes[canonPath] === 'number' &&
    prevEntryBytes[canonPath] !== expectedBytes
  ) {
    return false;
  }
  const candidates = getAssetCandidates(canonPath);
  const primaryCand = candidates[0] ?? canonPath;
  const primaryPathname = toSameOriginPathname(primaryCand);
  const canonicalPathname = toSameOriginPathname(canonPath);
  return Boolean(
    (primaryPathname && cachedPathnames.has(primaryPathname)) ||
      (canonicalPathname && cachedPathnames.has(canonicalPathname)),
  );
}

function linkAbortSignals(
  timeoutMs: number,
  outerSignal?: AbortSignal,
): { controller: AbortController; cleanup: () => void; wasOuterAborted: () => boolean } {
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort();
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }
  const timer =
    typeof globalThis.setTimeout === 'function'
      ? globalThis.setTimeout(() => controller.abort(), timeoutMs)
      : null;

  return {
    controller,
    cleanup: () => {
      if (timer !== null) globalThis.clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
    },
    wasOuterAborted: () => Boolean(outerSignal?.aborted),
  };
}

function warmDecodedImage(url: string): Promise<void> {
  if (typeof Image === 'undefined' || !IMAGE_EXT_RE.test(url.split(/[?#]/)[0] ?? '')) {
    return Promise.resolve();
  }
  return predecodeImage(url).then(() => undefined);
}

async function fetchAndCacheAsset(
  canonPath: string,
  cache: Cache | null,
  opts: { signal?: AbortSignal; decodeImage?: boolean; timeoutMs?: number } = {},
): Promise<{ ok: boolean; aborted: boolean; networkBytes: number; stored: boolean }> {
  const candidates = getAssetCandidates(canonPath);
  const timeoutMs = opts.timeoutMs ?? FILE_FETCH_TIMEOUT_MS;

  for (const url of candidates) {
    if (opts.signal?.aborted) {
      return { ok: false, aborted: true, networkBytes: 0, stored: false };
    }
    const mirrorId = identifyMirrorFromUrl(url);
    const isExternal = Boolean(mirrorId && mirrorId !== 'origin');
    const linked = linkAbortSignals(timeoutMs, opts.signal);

    try {
      const res = await fetch(url, {
        method: 'GET',
        mode: isExternal ? 'cors' : 'same-origin',
        credentials: isExternal ? 'omit' : 'same-origin',
        cache: 'default',
        signal: linked.controller.signal,
      });

      if (!res.ok || res.status !== 200 || res.type === 'opaque') {
        if (isExternal) recordAssetLoadFailure(url);
        continue;
      }

      const rawContentType = res.headers.get('content-type') ?? '';
      if (rawContentType.toLowerCase().includes('text/html')) {
        // Reject SPA fallback / captive-portal HTML pages so media cache is never poisoned.
        if (isExternal) recordAssetLoadFailure(url);
        continue;
      }

      const buf = await res.arrayBuffer();
      if (buf.byteLength === 0) {
        if (isExternal) recordAssetLoadFailure(url);
        continue;
      }

      if (isExternal) {
        recordAssetLoadSuccess(url);
      }

      const contentType = rawContentType.trim() || inferFallbackMime(url);
      const cacheReq = toSameOriginCacheRequest(url);
      let stored = false;

      if (cache && cacheReq) {
        try {
          // Construct a clean non-redirected 200 Response so Cache Storage accepts both
          // same-origin and CORS mirror payloads reliably across iOS Safari & Chromium.
          const headers = new Headers({
            'Content-Type': contentType,
            'Content-Length': String(buf.byteLength),
          });
          await cache.put(cacheReq, new Response(buf, { status: 200, headers }));
          stored = true;
        } catch {
          // QuotaExceededError or private mode write failure — keep going smoothly.
        }
      }

      if (opts.decodeImage) {
        await warmDecodedImage(url);
      }

      return { ok: true, aborted: false, networkBytes: buf.byteLength, stored };
    } catch {
      if (linked.wasOuterAborted()) {
        return { ok: false, aborted: true, networkBytes: 0, stored: false };
      }
      if (isExternal) {
        recordAssetLoadFailure(url);
      }
    } finally {
      linked.cleanup();
    }
  }

  return { ok: false, aborted: Boolean(opts.signal?.aborted), networkBytes: 0, stored: false };
}

function wakeIdleWaiters(): void {
  if (activeForegroundCount > 0) return;
  for (const fn of Array.from(foregroundIdleWaiters)) {
    fn();
  }
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden);
}

/**
 * Safely register `./sw.js` on HTTPS or localhost/127.0.0.1. Silent no-op when unsupported.
 */
export function registerAssetServiceWorker(): Promise<boolean> {
  if (swRegisterPromise) return swRegisterPromise;
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !isSecureSwOrigin()
  ) {
    return Promise.resolve(false);
  }

  swRegisterPromise = navigator.serviceWorker
    .register('./sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      try {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        const version = cachedManifest?.version;
        if (version) {
          (reg.active ?? navigator.serviceWorker.controller)?.postMessage({
            type: 'SET_ASSET_VERSION',
            version,
          });
        }
      } catch {
        // ignore postMessage failures
      }
      return true;
    })
    .catch(() => {
      swRegisterPromise = null;
      return false;
    });

  return swRegisterPromise;
}

/**
 * Fetch and cache `./assets-manifest.json` in memory. Never throws.
 */
export function loadAssetManifest(opts?: { force?: boolean }): Promise<AssetManifest | null> {
  if (opts?.force) {
    cachedManifest = null;
    manifestLoadPromise = null;
  }
  if (cachedManifest) return Promise.resolve(cachedManifest);
  if (manifestLoadPromise) return manifestLoadPromise;
  if (typeof fetch !== 'function') return Promise.resolve(null);

  const manifestUrl = ASSET_VERSION
    ? `./assets-manifest.json?t=${encodeURIComponent(ASSET_VERSION)}`
    : './assets-manifest.json';

  manifestLoadPromise = (async () => {
    const linked = linkAbortSignals(MANIFEST_TIMEOUT_MS);
    try {
      const res = await fetch(manifestUrl, {
        method: 'GET',
        cache: 'no-cache',
        credentials: 'same-origin',
        signal: linked.controller.signal,
      });
      if (!res.ok) return null;
      const parsed = (await res.json()) as Partial<AssetManifest>;
      if (
        !parsed ||
        typeof parsed.version !== 'string' ||
        !parsed.version ||
        !Array.isArray(parsed.entries) ||
        !parsed.packs
      ) {
        return null;
      }
      cachedManifest = parsed as AssetManifest;
      notifySwAssetVersion(cachedManifest.version);
      return cachedManifest;
    } catch {
      return null;
    } finally {
      linked.cleanup();
      if (!cachedManifest) {
        manifestLoadPromise = null;
      }
    }
  })();

  return manifestLoadPromise;
}

/**
 * Inspect `snjlw-media-v1` Cache Storage keys against the current asset manifest.
 */
export async function inspectCacheStats(): Promise<CacheStorageStats> {
  const supported = isCacheStorageSupported();
  const manifest = await loadAssetManifest();
  if (!manifest) {
    return {
      supported,
      manifestVersion: null,
      bootTotal: 0,
      bootCached: 0,
      bootBytes: 0,
      mpTotal: 0,
      mpCached: 0,
      mpBytes: 0,
      allReady: false,
      mpReady: false,
      bootReady: false,
    };
  }

  let bootTotal = 0;
  let bootCached = 0;
  let bootBytes = 0;
  let mpTotal = 0;
  let mpCached = 0;
  let mpBytes = 0;

  const cache = supported ? await openMediaCache() : null;
  const cachedPathnames = await readCachedPathnames(cache);
  const prevEntryBytes = readCachedEntryBytes();

  const seenBootPaths = new Set<string>();
  for (const entry of manifest.entries) {
    if (entry.pack === 'boot') {
      seenBootPaths.add(entry.path);
      bootTotal += 1;
      bootBytes += entry.bytes;
      if (supported && isEntryCached(entry.path, entry.bytes, cachedPathnames, prevEntryBytes)) {
        bootCached += 1;
      }
    } else if (entry.pack === 'multiplayer') {
      mpTotal += 1;
      mpBytes += entry.bytes;
      if (supported && isEntryCached(entry.path, entry.bytes, cachedPathnames, prevEntryBytes)) {
        mpCached += 1;
      }
    }
  }
  for (const splashPath of SPLASH_BOOT_ASSET_PATHS) {
    if (seenBootPaths.has(splashPath)) continue;
    bootTotal += 1;
    if (supported && isEntryCached(splashPath, undefined, cachedPathnames, prevEntryBytes)) {
      bootCached += 1;
    }
  }

  const bootReady = supported && (bootTotal === 0 || bootCached >= bootTotal);
  const mpReady = supported && (mpTotal === 0 || mpCached >= mpTotal);
  const allReady = bootReady && mpReady;

  // Keep localStorage markers in sync with actual Cache Storage contents (e.g. after Safari eviction).
  if (supported) {
    setPackReadyMarker('boot', bootReady ? manifest.version : null);
    setPackReadyMarker('multiplayer', mpReady ? manifest.version : null);
  }

  return {
    supported,
    manifestVersion: manifest.version,
    bootTotal,
    bootCached,
    bootBytes,
    mpTotal,
    mpCached,
    mpBytes,
    allReady,
    mpReady,
    bootReady,
  };
}

function triggerInitialCacheVerification(): void {
  if (cacheVerifyStarted || !isCacheStorageSupported()) return;
  cacheVerifyStarted = true;
  void inspectCacheStats().catch(() => {
    // ignore background verification failure
  });
}

/**
 * Fast synchronous check for whether a pack is marked ready in `localStorage`.
 * Triggers a one-shot background verification against Cache Storage on first call
 * so evicted caches self-heal automatically.
 */
export function isPackMarkedReady(pack: 'boot' | 'multiplayer'): boolean {
  const record = readPackReadyRecord();
  const storedVer = record[pack];
  if (!storedVer) return false;

  triggerInitialCacheVerification();

  if (cachedManifest) {
    return storedVer === cachedManifest.version;
  }
  if (ASSET_VERSION) {
    return storedVer === ASSET_VERSION || storedVer.startsWith(`${ASSET_VERSION}-`);
  }
  return storedVer.length > 0;
}

/** Clearing persistent media invalidates work started against the old cache. */
export function getAssetCacheSignal(): AbortSignal {
  return cacheLifetime.signal;
}

/**
 * Preload a manifest pack (`'boot' | 'multiplayer' | 'all' | 'map'`) and/or explicit `extraPaths`
 * directly into persistent `snjlw-media-v1` Cache Storage.
 */
export async function preloadAssets(opts: PreloadAssetsOptions): Promise<AssetPreloadSnapshot> {
  const { pack, extraPaths, concurrency, signal, decodeImages = false, onProgress } = opts;
  const cacheSignal = getAssetCacheSignal();
  const title = opts.title ?? defaultTitleForPack(pack);
  const manifest = await loadAssetManifest();
  const manifestByPath = new Map<string, AssetManifestEntry>();
  if (manifest) {
    for (const entry of manifest.entries) {
      manifestByPath.set(entry.path, entry);
    }
  }

  // Deduplicate canonical paths (extraPaths first so active map/party loads immediately).
  const items: Array<{ path: string; bytes: number; fromManifest: boolean }> = [];
  const seen = new Set<string>();
  const addPath = (raw: string, explicitBytes?: number, fromManifest = false) => {
    const canon = normalizeCanonicalPath(raw);
    if (!canon || seen.has(canon)) return;
    seen.add(canon);
    const meta = manifestByPath.get(canon);
    items.push({
      path: canon,
      bytes: explicitBytes ?? meta?.bytes ?? 0,
      fromManifest: fromManifest || Boolean(meta),
    });
  };

  if (extraPaths) {
    for (const p of extraPaths) addPath(p);
  }

  // Always include & prioritize all 15 Splash Cover layers in the `'boot'` (and `'all'`) preload pack
  if (pack === 'boot' || pack === 'all') {
    for (const p of SPLASH_BOOT_ASSET_PATHS) addPath(p);
  }

  if (manifest && pack !== 'map') {
    for (const entry of manifest.entries) {
      if (
        (pack === 'boot' && entry.pack === 'boot') ||
        (pack === 'multiplayer' && entry.pack === 'multiplayer') ||
        (pack === 'all' && (entry.pack === 'boot' || entry.pack === 'multiplayer'))
      ) {
        addPath(entry.path, entry.bytes, true);
      }
    }
  }

  const totalFiles = items.length;
  const totalBytes = items.reduce((sum, it) => sum + it.bytes, 0);
  const initialHealth = getMirrorHealthSummary();

  if (totalFiles === 0) {
    const doneSnap: AssetPreloadSnapshot = {
      active: false,
      pack,
      title,
      totalFiles: 0,
      doneFiles: 0,
      cachedHits: 0,
      failedFiles: 0,
      totalBytes: 0,
      downloadedBytes: 0,
      networkBytes: 0,
      speedBps: 0,
      percent: 100,
      mirrorLabel: initialHealth.activeLabel,
      originOnly: initialHealth.originOnly,
      currentFile: '',
      failedPaths: [],
    };
    onProgress?.(doneSnap);
    return doneSnap;
  }

  let doneFiles = 0;
  let cachedHits = 0;
  let failedFiles = 0;
  let downloadedBytes = 0;
  let networkBytes = 0;
  let currentFile = '';
  const failedPaths: string[] = [];
  const verifiedManifestBytes = new Map<string, number>();
  const unpersisted = new Set<'boot' | 'multiplayer'>();
  const speedSamples: Array<{ ts: number; bytes: number }> = [];
  let lastEmitTs = 0;
  const emitEveryItem = totalFiles <= SMALL_SET_THRESHOLD;

  const computeSpeedBps = (ts: number): number => {
    if (networkBytes === 0) return 0;
    const cutoff = ts - SPEED_WINDOW_MS;
    while (speedSamples.length > 0 && (speedSamples[0]?.ts ?? 0) < cutoff) {
      speedSamples.shift();
    }
    if (speedSamples.length === 0) return 0;
    let sum = 0;
    for (const s of speedSamples) sum += s.bytes;
    const oldest = speedSamples[0]?.ts ?? ts;
    const spanSec = Math.max(0.25, (ts - oldest) / 1000);
    return Math.round(sum / spanSec);
  };

  const makeSnapshot = (active: boolean): AssetPreloadSnapshot => {
    const ts = nowMs();
    const health = getMirrorHealthSummary();
    let percent: number;
    if (doneFiles >= totalFiles && failedFiles === 0) {
      percent = 100;
    } else if (totalBytes > 0) {
      percent = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
    } else {
      percent = Math.min(100, Math.round((doneFiles / totalFiles) * 100));
    }
    return {
      active,
      pack,
      title,
      totalFiles,
      doneFiles,
      cachedHits,
      failedFiles,
      totalBytes,
      downloadedBytes,
      networkBytes,
      speedBps: active ? computeSpeedBps(ts) : 0,
      percent,
      mirrorLabel: health.activeLabel,
      originOnly: health.originOnly,
      currentFile,
      failedPaths: failedPaths.slice(),
    };
  };

  const maybeEmitProgress = (force = false) => {
    if (!onProgress) return;
    const ts = nowMs();
    if (force || emitEveryItem || ts - lastEmitTs >= PROGRESS_THROTTLE_MS) {
      lastEmitTs = ts;
      onProgress(makeSnapshot(true));
    }
  };

  activeForegroundCount += 1;
  try {
    const cache = await openMediaCache();
    const cachedPathnames = await readCachedPathnames(cache);
    const prevEntryBytes = readCachedEntryBytes();

    const toFetch: typeof items = [];
    for (const item of items) {
      if (isEntryCached(item.path, item.bytes, cachedPathnames, prevEntryBytes)) {
        cachedHits += 1;
        doneFiles += 1;
        downloadedBytes += item.bytes;
        if (item.fromManifest && item.bytes > 0) {
          verifiedManifestBytes.set(item.path, item.bytes);
        }
      } else {
        toFetch.push(item);
      }
    }

    maybeEmitProgress(true);

    if (toFetch.length > 0 && !signal?.aborted) {
      const workerCount = Math.max(
        1,
        Math.min(toFetch.length, Math.floor(concurrency ?? getDefaultConcurrency())),
      );
      let cursor = 0;

      const runWorker = async () => {
        while (!signal?.aborted && !cacheSignal.aborted) {
          const idx = cursor;
          cursor += 1;
          if (idx >= toFetch.length) return;
          const item = toFetch[idx];
          if (!item) return;

          currentFile = displayLabelForPath(item.path);
          maybeEmitProgress(false);

          const res = await fetchAndCacheAsset(item.path, cache, {
            signal,
            decodeImage: decodeImages,
          });
          if (res.aborted) return;

          doneFiles += 1;
          if (res.ok) {
            networkBytes += res.networkBytes;
            downloadedBytes += item.bytes > 0 ? item.bytes : res.networkBytes;
            speedSamples.push({ ts: nowMs(), bytes: res.networkBytes });
            // A usable download may still have failed to replace an older
            // cached response. Only verified storage advances offline metadata.
            if (res.stored) {
              if (item.fromManifest && item.bytes > 0) verifiedManifestBytes.set(item.path, item.bytes);
            } else if (cache) {
              const group = manifestByPath.get(item.path)?.pack;
              if (group === 'multiplayer') unpersisted.add('multiplayer');
              if (group === 'boot' || SPLASH_BOOT_ASSET_PATHS.includes(item.path)) unpersisted.add('boot');
            }
          } else {
            failedFiles += 1;
            failedPaths.push(item.path);
          }
          maybeEmitProgress(false);
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    }

    // A pending Cache.put can succeed on a detached cache after deletion.
    if (cacheSignal.aborted) return makeSnapshot(false);
    if (verifiedManifestBytes.size > 0 && cache) {
      saveCachedEntryBytes(verifiedManifestBytes);
    }

    if (manifest && cache && !signal?.aborted) {
      for (const group of ['boot', 'multiplayer'] as const) {
        if (unpersisted.has(group)) setPackReadyMarker(group, null);
        else if (failedFiles === 0 && (pack === group || pack === 'all')) {
          setPackReadyMarker(group, manifest.version);
        }
      }
    }

    const finalSnap = makeSnapshot(false);
    finalSnap.currentFile = '';
    onProgress?.(finalSnap);
    return finalSnap;
  } finally {
    activeForegroundCount = Math.max(0, activeForegroundCount - 1);
    wakeIdleWaiters();
  }
}

/**
 * Gently download uncached `multiplayer` pack assets in the background (default concurrency 2,
 * 120ms yield between files). Automatically pauses when `document.hidden` or during any active
 * foreground `preloadAssets()` call. Returns a cancel function.
 */
export function startIdleMultiplayerWarmup(opts?: { concurrency?: number }): () => void {
  if (activeIdleCancel) {
    activeIdleCancel();
    activeIdleCancel = null;
  }

  let cancelled = false;
  const abortController = new AbortController();
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  const pauseListeners = new Set<() => void>();

  const onVisibilityChange = () => {
    if (!isDocumentHidden()) {
      for (const fn of Array.from(pauseListeners)) fn();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      if (cancelled) {
        resolve();
        return;
      }
      const wake = () => {
        clearTimeout(timer);
        pendingTimers.delete(timer);
        pauseListeners.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      pendingTimers.add(timer);
      pauseListeners.add(wake);
    });

  const waitUntilResumed = async (): Promise<boolean> => {
    while (!cancelled && (isDocumentHidden() || activeForegroundCount > 0)) {
      await new Promise<void>((resolve) => {
        const wake = () => {
          pauseListeners.delete(wake);
          foregroundIdleWaiters.delete(wake);
          resolve();
        };
        pauseListeners.add(wake);
        foregroundIdleWaiters.add(wake);
      });
    }
    return !cancelled;
  };

  const cleanup = () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    for (const timer of pendingTimers) clearTimeout(timer);
    pendingTimers.clear();
    for (const fn of Array.from(pauseListeners)) fn();
    pauseListeners.clear();
    if (activeIdleCancel === cancel) {
      activeIdleCancel = null;
    }
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    abortController.abort();
    cleanup();
  };

  activeIdleCancel = cancel;

  void (async () => {
    try {
      if (!isCacheStorageSupported()) return;
      const manifest = await loadAssetManifest();
      if (cancelled || !manifest) return;

      const cache = await openMediaCache();
      if (cancelled || !cache) return;

      const cachedPathnames = await readCachedPathnames(cache);
      if (cancelled) return;
      const prevEntryBytes = readCachedEntryBytes();
      const missing: AssetManifestEntry[] = [];
      for (const entry of manifest.entries) {
        if (entry.pack !== 'multiplayer') continue;
        if (!isEntryCached(entry.path, entry.bytes, cachedPathnames, prevEntryBytes)) {
          missing.push(entry);
        }
      }

      if (missing.length === 0) {
        setPackReadyMarker('multiplayer', manifest.version);
        return;
      }

      const requested = Math.floor(opts?.concurrency ?? 2);
      const workerCount = Math.max(1, Math.min(4, requested, missing.length));
      let cursor = 0;
      let failures = 0;
      let writeFailed = false;
      const verifiedBytes = new Map<string, number>();

      const runWorker = async () => {
        while (!cancelled) {
          if (!(await waitUntilResumed())) return;
          const idx = cursor;
          cursor += 1;
          if (idx >= missing.length) return;
          const entry = missing[idx];
          if (!entry) return;

          const res = await fetchAndCacheAsset(entry.path, cache, {
            signal: abortController.signal,
            decodeImage: false,
          });
          if (cancelled || res.aborted) return;
          if (res.ok) {
            if (!res.stored) writeFailed = true;
            else if (entry.bytes > 0) verifiedBytes.set(entry.path, entry.bytes);
          } else {
            failures += 1;
          }
          if (!cancelled && cursor < missing.length) {
            await sleep(IDLE_YIELD_MS);
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      // A cache clear may have cancelled a worker during its idle yield.
      if (cancelled) return;
      if (verifiedBytes.size > 0) {
        saveCachedEntryBytes(verifiedBytes);
      }
      if (writeFailed || failures === 0) {
        setPackReadyMarker('multiplayer', writeFailed ? null : manifest.version);
      }
    } finally {
      cleanup();
    }
  })();

  return cancel;
}

/**
 * Delete persistent `snjlw-media-*` Cache Storage entries and clear ready markers.
 */
export async function clearAssetCache(): Promise<void> {
  const previous = cacheLifetime;
  cacheLifetime = new AbortController();
  previous.abort();
  if (activeIdleCancel) {
    activeIdleCancel();
    activeIdleCancel = null;
  }

  removeStorageKey(PACK_READY_STORAGE_KEY);
  removeStorageKey(ENTRY_BYTES_STORAGE_KEY);
  cachedManifest = null;
  manifestLoadPromise = null;
  cacheVerifyStarted = false;

  if (isCacheStorageSupported()) {
    try {
      const keys = await window.caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith(MEDIA_CACHE_PREFIX)).map((k) => window.caches.delete(k)),
      );
    } catch {
      // ignore
    }
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    const controller = navigator.serviceWorker.controller;
    if (controller) {
      await postSwMessageWithReply<{ ok?: boolean }>(controller, { type: 'CLEAR_MEDIA_CACHE' });
    }
  }
}

/**
 * Collect deduplicated canonical `./assets/...` paths needed to render a map scene immediately.
 */
export function getMapAssetPaths(mapDef: {
  bgImage: string;
  npcs: ReadonlyArray<{ npcKey: string }>;
  wildSpawns: ReadonlyArray<{ speciesId: string }>;
  displaySprites?: ReadonlyArray<{ speciesId: string; isShiny?: boolean }>;
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | null | undefined) => {
    if (!raw) return;
    const canon = normalizeCanonicalPath(raw);
    if (!canon || seen.has(canon)) return;
    seen.add(canon);
    out.push(canon);
  };

  push(mapDef.bgImage);

  for (const npc of mapDef.npcs) {
    const key = npc.npcKey?.trim();
    if (!key || key === 'narrator' || key === 'player' || !SAFE_NPC_KEY_RE.test(key)) continue;
    push(`./assets/npcs/${key}.png`);
  }

  for (const spawn of mapDef.wildSpawns) {
    const spId = spawn.speciesId?.trim();
    if (!spId || !SPECIES[spId]) continue;
    push(getSpriteAssetPath(spId, false));
  }

  if (mapDef.displaySprites) {
    for (const ds of mapDef.displaySprites) {
      const spId = ds.speciesId?.trim();
      if (!spId || !SPECIES[spId]) continue;
      push(getSpriteAssetPath(spId, Boolean(ds.isShiny)));
    }
  }

  return out;
}
