/**
 * Multi-source network-aware static media asset router for 《少年精灵王》.
 *
 * Security invariant: ONLY routes static media files (images/audio/video under `./assets/...`)
 * to external mirrors — NEVER executable `.js`/`.mjs`/`.css`/`.html`.
 *
 * Canonical data tables in `src/data/*` keep `./assets/...` relative paths intact
 * for unit/contract test compatibility.
 *
 * Build-time environment variables (all optional; empty => pure same-origin `./assets/...`):
 *   VITE_ASSET_MIRRORS           Comma-separated `id|label|baseUrl[|flags]` entries.
 *                                Flags joined by `+`: `webp` (exact lossless .webp for .png),
 *                                `range` (reliable HTTP 206 Partial Content for .mp4/.mp3).
 *   VITE_CDN_BASE                Legacy single-mirror fallback when VITE_ASSET_MIRRORS is unset.
 *   VITE_ASSET_VERSION           Appended as `?v=<ver>` on same-origin URLs to bust `immutable` cache.
 *   VITE_ASSET_LOCAL_WEBP        Set to `1` when same-origin `dist/assets/` serves side-by-side `.webp`.
 *   VITE_ASSET_ORIGIN_HANDICAP_MS  Head-start (ms) given to free external mirrors over same-origin (default 120).
 */

import { HARBOR_SCENE, WINDMILL_ARENA } from '../data/scenery.ts';

// These media ship with the client while existing mirrors still serve the older pack.
const NATIVE_FESTIVAL_ART = /^\.\/assets\/(?:maps|ui|sprites)\/festival-[a-z]+\.webp$/;

export interface AssetMirrorConfig {
  id: string;
  label: string;
  baseUrl: string;
  webp: boolean;
  range: boolean;
  queryVer: boolean;
}

export interface AssetMirrorProbeResult {
  id: string;
  label: string;
  ok: boolean;
  rttMs: number | null;
  failures: number;
  demoted: boolean;
}

export interface AssetRouterSnapshot {
  initialized: boolean;
  activeMirrorId: string;
  preferredMirrorId: string;
  losslessWebp: boolean;
  assetVersion: string;
  rankedOrder: string[];
  mirrors: AssetMirrorProbeResult[];
}

export interface MirrorHealthSummary {
  hasHealthyExternal: boolean;
  workingCount: number;
  totalCount: number;
  originOnly: boolean;
  activeLabel: string;
}

const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const rawCdnBase = String(metaEnv?.VITE_CDN_BASE ?? '').trim().replace(/\/+$/, '');
const rawMirrorsEnv = String(metaEnv?.VITE_ASSET_MIRRORS ?? '').trim();
export const ASSET_VERSION = String(metaEnv?.VITE_ASSET_VERSION ?? '').trim();
const LOCAL_WEBP_ENABLED = String(metaEnv?.VITE_ASSET_LOCAL_WEBP ?? '').trim() === '1';
const parsedHandicap = Number(metaEnv?.VITE_ASSET_ORIGIN_HANDICAP_MS ?? '120');
const ORIGIN_HANDICAP_MS = Number.isFinite(parsedHandicap) && parsedHandicap >= 0 ? parsedHandicap : 120;

const ORIGIN_ID = 'origin';
const PREF_STORAGE_KEY = 'snjlw_asset_mirror_pref';
const PROBE_CACHE_KEY = 'snjlw_asset_probe_v2';
const PROBE_CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const CIRCUIT_BREAKER_THRESHOLD = 2;

const MEDIA_PATH_RE = /^\.\/assets\/(?:(?:maps|sprites|npcs|items|ui|audio|video|v2)\/.+|probe\.(?:png|webp))$/i;
const SAFE_MEDIA_EXT_RE = /\.(?:png|jpe?g|webp|gif|mp3|m4a|mp4|woff2)$/i;
const STREAM_MEDIA_EXT_RE = /\.(?:mp4|mp3|m4a)$/i;
// Minimal valid 26-byte 1x1 lossless WebP (VP8L) with alpha
const LOSSLESS_WEBP_DATA_URI =
  'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

/** Parse comma-separated `id|label|baseUrl[|flags]` mirror specs. */
export function parseMirrorSpecs(raw: string, legacyCdnBase = ''): AssetMirrorConfig[] {
  const out: AssetMirrorConfig[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();

  if (raw.trim()) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const segs = trimmed.split('|').map((s) => s.trim());
      let id: string;
      let label: string;
      let baseUrl: string;
      let flagsRaw = '';
      if (segs.length === 1) {
        baseUrl = segs[0];
        id = `m${out.length + 1}`;
        label = `镜像 ${out.length + 1}`;
      } else if (segs.length === 2) {
        [id, baseUrl] = segs;
        label = id;
      } else {
        [id, label, baseUrl, flagsRaw = ''] = segs;
      }
      const cleanUrl = baseUrl.replace(/\/+$/, '');
      if (!id || id === ORIGIN_ID || !/^https?:\/\//i.test(cleanUrl)) continue;
      if (seenIds.has(id) || seenUrls.has(cleanUrl)) continue;
      const flagSet = new Set(
        flagsRaw
          .toLowerCase()
          .split(/[+;/\s]+/)
          .filter(Boolean),
      );
      seenIds.add(id);
      seenUrls.add(cleanUrl);
      out.push({
        id,
        label: label || id,
        baseUrl: cleanUrl,
        webp: flagSet.has('webp'),
        range: flagSet.has('range') || flagSet.has('media'),
        queryVer: flagSet.has('qv') || flagSet.has('ver'),
      });
    }
  } else if (legacyCdnBase && /^https?:\/\//i.test(legacyCdnBase)) {
    const clean = legacyCdnBase.replace(/\/+$/, '');
    out.push({
      id: 'cdn',
      label: '默认加速',
      baseUrl: clean,
      webp: false,
      range: true,
      queryVer: false,
    });
  }

  return out;
}

const CONFIGURED_MIRRORS: readonly AssetMirrorConfig[] = parseMirrorSpecs(rawMirrorsEnv, rawCdnBase);
const MIRROR_BY_ID = new Map<string, AssetMirrorConfig>(CONFIGURED_MIRRORS.map((m) => [m.id, m]));
const CONFIG_SIGNATURE = `${ASSET_VERSION}|${CONFIGURED_MIRRORS.map((m) => `${m.id}=${m.baseUrl}`).join(',')}`;

/** Legacy export kept for backwards compatibility (points to first configured mirror or ''). */
export const CDN_BASE: string = CONFIGURED_MIRRORS[0]?.baseUrl ?? rawCdnBase;

export interface AssetTelemetryHooks {
  onPick?: (info: {
    host: string;
    mirrorId: string;
    latencyMs: number | null;
    webp: boolean;
    reason: 'probe' | 'cache' | 'manual' | 'origin_fallback';
  }) => void;
  onFallback?: (info: {
    fromHost: string;
    toHost: string;
    fromMirrorId: string | undefined;
    toMirrorId: string | undefined;
    failures: number | undefined;
    demoted: boolean;
  }) => void;
}

let telemetryHooks: AssetTelemetryHooks = {};

/** Register optional telemetry callbacks for CDN mirror selection & cascading fallbacks. */
export function setAssetTelemetryHooks(hooks: AssetTelemetryHooks): void {
  telemetryHooks = hooks;
}

function hostForMirrorId(id: string): string {
  if (id === ORIGIN_ID) return 'origin';
  return MIRROR_BY_ID.get(id)?.baseUrl ?? id;
}

function emitCdnPick(reason: 'probe' | 'cache' | 'manual' | 'origin_fallback'): void {
  if (!telemetryHooks.onPick) return;
  const activeId = getEffectiveOrder()[0] ?? ORIGIN_ID;
  try {
    telemetryHooks.onPick({
      host: hostForMirrorId(activeId),
      mirrorId: activeId,
      latencyMs: rttById.get(activeId) ?? null,
      webp: supportsLosslessWebp,
      reason,
    });
  } catch {
    // ignore telemetry errors
  }
}

let routerInitialized = false;
let initPromise: Promise<AssetRouterSnapshot> | null = null;
let globalListenersInstalled = false;
let supportsLosslessWebp = false;
let preferredMirrorId = 'auto';
let rankedIds: string[] = [...CONFIGURED_MIRRORS.map((m) => m.id), ORIGIN_ID];
const rttById = new Map<string, number | null>();
const okById = new Map<string, boolean>();
const consecutiveFailuresById = new Map<string, number>();
const demotedIds = new Set<string>();

function isSafeMediaAsset(canonicalPath: string): boolean {
  return MEDIA_PATH_RE.test(canonicalPath) && SAFE_MEDIA_EXT_RE.test(canonicalPath);
}

function readStoredPreference(): string {
  if (typeof window === 'undefined') return 'auto';
  try {
    const v = window.localStorage.getItem(PREF_STORAGE_KEY);
    if (!v || v === 'auto' || v === ORIGIN_ID || MIRROR_BY_ID.has(v)) {
      return v || 'auto';
    }
  } catch {
    // Ignore storage errors (private mode / sandbox)
  }
  return 'auto';
}

interface CachedProbePayload {
  sig: string;
  ts: number;
  ranked: string[];
  rtts: Record<string, number | null>;
  webp?: boolean;
  demoted?: string[];
}

function readProbeStorageRaw(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const localVal = window.localStorage.getItem(PROBE_CACHE_KEY);
    if (localVal) return localVal;
  } catch {
    // Fallback to sessionStorage when localStorage is unavailable (private mode / sandbox)
  }
  try {
    return window.sessionStorage.getItem(PROBE_CACHE_KEY);
  } catch {
    return null;
  }
}

function readCachedProbe(): CachedProbePayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = readProbeStorageRaw();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedProbePayload>;
    if (
      parsed.sig !== CONFIG_SIGNATURE ||
      typeof parsed.ts !== 'number' ||
      Date.now() - parsed.ts > PROBE_CACHE_TTL_MS ||
      !Array.isArray(parsed.ranked)
    ) {
      return null;
    }
    const validRanked = parsed.ranked.filter(
      (id): id is string => typeof id === 'string' && (id === ORIGIN_ID || MIRROR_BY_ID.has(id)),
    );
    if (validRanked.length === 0) return null;
    const validDemoted = Array.isArray(parsed.demoted)
      ? parsed.demoted.filter((id): id is string => typeof id === 'string' && MIRROR_BY_ID.has(id))
      : undefined;
    return {
      sig: parsed.sig,
      ts: parsed.ts,
      ranked: validRanked,
      rtts: (parsed.rtts && typeof parsed.rtts === 'object' ? parsed.rtts : {}) as Record<string, number | null>,
      webp: typeof parsed.webp === 'boolean' ? parsed.webp : undefined,
      demoted: validDemoted,
    };
  } catch {
    return null;
  }
}

function writeCachedProbe(): void {
  if (typeof window === 'undefined') return;
  const rtts: Record<string, number | null> = {};
  let anyReachable = false;
  for (const [k, v] of rttById.entries()) {
    rtts[k] = v;
    if (typeof v === 'number') anyReachable = true;
  }
  // Avoid caching a completely offline probe snapshot for 2 hours.
  if (!anyReachable) return;

  const payload: CachedProbePayload = {
    sig: CONFIG_SIGNATURE,
    ts: Date.now(),
    ranked: rankedIds,
    rtts,
    webp: supportsLosslessWebp,
    demoted: demotedIds.size > 0 ? Array.from(demotedIds) : undefined,
  };
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return;
  }
  try {
    window.localStorage.setItem(PROBE_CACHE_KEY, serialized);
    return;
  } catch {
    // Fallback to sessionStorage
  }
  try {
    window.sessionStorage.setItem(PROBE_CACHE_KEY, serialized);
  } catch {
    // Ignore storage errors
  }
}

function appendVersionQuery(url: string, version: string = ASSET_VERSION): string {
  if (!version) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}v=${encodeURIComponent(version)}`;
}

function stripQueryAndHash(url: string): string {
  const q = url.search(/[?#]/);
  return q >= 0 ? url.slice(0, q) : url;
}

function toWebpRel(rel: string): string {
  return rel.replace(/\.png$/i, '.webp');
}

function normalizeRankedOrder(ids: string[]): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const id of ids) {
    if ((id === ORIGIN_ID || MIRROR_BY_ID.has(id)) && !seen.has(id)) {
      seen.add(id);
      valid.push(id);
    }
  }
  for (const m of CONFIGURED_MIRRORS) {
    if (!seen.has(m.id)) {
      seen.add(m.id);
      valid.push(m.id);
    }
  }
  if (!seen.has(ORIGIN_ID)) valid.push(ORIGIN_ID);
  return valid;
}

function getEffectiveOrder(): string[] {
  const base = normalizeRankedOrder(rankedIds);
  const isUnhealthyExternal = (id: string) =>
    id !== ORIGIN_ID && (demotedIds.has(id) || okById.get(id) === false);
  const healthy = base.filter((id) => !isUnhealthyExternal(id));
  const unhealthy = base.filter((id) => isUnhealthyExternal(id));
  const combined = [...healthy, ...unhealthy];

  if (preferredMirrorId !== 'auto' && (preferredMirrorId === ORIGIN_ID || MIRROR_BY_ID.has(preferredMirrorId))) {
    return [preferredMirrorId, ...combined.filter((id) => id !== preferredMirrorId)];
  }
  return combined;
}

function buildMirrorUrl(mirrorId: string, rel: string, useWebp: boolean): string {
  const isPng = /\.png$/i.test(rel);
  const outRel = isPng && useWebp ? toWebpRel(rel) : rel;
  if (mirrorId === ORIGIN_ID) {
    return appendVersionQuery(`./assets/${outRel}`);
  }
  const m = MIRROR_BY_ID.get(mirrorId);
  if (!m) return appendVersionQuery(`./assets/${rel}`);
  const full = `${m.baseUrl}/${outRel}`;
  return m.queryVer ? appendVersionQuery(full) : full;
}

/**
 * Identify which mirror ID owns a given URL (returns `null` if unknown/external unrelated URL).
 */
export function identifyMirrorFromUrl(url: string): string | null {
  if (!url) return null;
  const clean = stripQueryAndHash(url);
  for (const m of CONFIGURED_MIRRORS) {
    if (clean.startsWith(`${m.baseUrl}/`)) return m.id;
  }
  if (clean.startsWith('./assets/') || clean.startsWith('/assets/')) return ORIGIN_ID;
  if (typeof window !== 'undefined' && window.location?.origin) {
    const originPrefix = `${window.location.origin}/assets/`;
    if (clean.startsWith(originPrefix)) return ORIGIN_ID;
  }
  return null;
}

/**
 * Recover canonical `./assets/...` relative path from a resolved mirror/local URL.
 * When `restorePngExt` is true (default), converts upgraded `.webp` back to `.png`.
 */
export function extractCanonicalAssetPath(url: string, restorePngExt = true): string | null {
  if (!url) return null;
  const clean = stripQueryAndHash(url);
  let rel: string | null = null;

  for (const m of CONFIGURED_MIRRORS) {
    const prefix = `${m.baseUrl}/`;
    if (clean.startsWith(prefix)) {
      rel = clean.slice(prefix.length);
      break;
    }
  }
  if (rel === null) {
    if (clean.startsWith('./assets/')) {
      rel = clean.slice('./assets/'.length);
    } else if (clean.startsWith('/assets/')) {
      rel = clean.slice('/assets/'.length);
    } else if (typeof window !== 'undefined' && window.location?.origin) {
      const originPrefix = `${window.location.origin}/assets/`;
      if (clean.startsWith(originPrefix)) {
        rel = clean.slice(originPrefix.length);
      }
    }
  }
  if (!rel) return null;
  if (NATIVE_FESTIVAL_ART.test(`./assets/${rel}`)) return `./assets/${rel}`;
  const normalizedRel = restorePngExt && /\.webp$/i.test(rel) ? rel.replace(/\.webp$/i, '.png') : rel;
  const canon = `./assets/${normalizedRel}`;
  return isSafeMediaAsset(canon) ? canon : null;
}

/**
 * Build the ordered, deduplicated list of candidate URLs for a canonical `./assets/...` media path.
 * Always ends with canonical same-origin `./assets/...` (with `?v=` if ASSET_VERSION is set).
 */
export function getAssetCandidates(path: string): string[] {
  if (path === HARBOR_SCENE || path === WINDMILL_ARENA || NATIVE_FESTIVAL_ART.test(path)) {
    return [appendVersionQuery(path)];
  }
  if (!path.startsWith('./assets/') || !isSafeMediaAsset(path)) return [path];
  const rel = path.slice('./assets/'.length);
  const isPng = /\.png$/i.test(rel);
  const isStream = STREAM_MEDIA_EXT_RE.test(rel);
  const order = getEffectiveOrder();

  const candidates: string[] = [];
  const pushUnique = (u: string) => {
    if (!candidates.includes(u)) candidates.push(u);
  };

  // Fast path: when origin is healthy and every external mirror failed/demoted (typical mainland phone),
  // route straight to origin at index 0 with zero wasted hops unless the user pinned a mirror.
  const allExternalsDown =
    CONFIGURED_MIRRORS.length > 0 &&
    CONFIGURED_MIRRORS.every((m) => demotedIds.has(m.id) || okById.get(m.id) === false);
  if (preferredMirrorId === 'auto' && okById.get(ORIGIN_ID) === true && allExternalsDown) {
    if (isPng && supportsLosslessWebp && LOCAL_WEBP_ENABLED) {
      pushUnique(buildMirrorUrl(ORIGIN_ID, rel, true));
    }
    pushUnique(buildMirrorUrl(ORIGIN_ID, rel, false));
    return candidates;
  }

  for (const id of order) {
    if (id === ORIGIN_ID) {
      if (isPng && supportsLosslessWebp && LOCAL_WEBP_ENABLED) {
        pushUnique(buildMirrorUrl(ORIGIN_ID, rel, true));
      }
      pushUnique(buildMirrorUrl(ORIGIN_ID, rel, false));
      continue;
    }
    const m = MIRROR_BY_ID.get(id);
    if (!m) continue;
    // Skip mirrors known dead or circuit-broken unless explicitly chosen by the user.
    if (
      preferredMirrorId !== id &&
      (demotedIds.has(id) || okById.get(id) === false)
    ) {
      continue;
    }
    // Skip non-Range mirrors for streaming MP4/MP3 unless user explicitly chose this mirror,
    // so iOS Safari HTTP 206 playback stays reliable.
    if (isStream && !m.range && preferredMirrorId !== id) continue;
    if (isPng && m.webp && supportsLosslessWebp) {
      pushUnique(buildMirrorUrl(id, rel, true));
    } else if (!isPng || !m.webp) {
      pushUnique(buildMirrorUrl(id, rel, false));
    }
  }

  // Always guarantee canonical same-origin fallback strictly at the tail
  const localCanonical = buildMirrorUrl(ORIGIN_ID, rel, false);
  const existingIdx = candidates.indexOf(localCanonical);
  if (existingIdx >= 0 && existingIdx !== candidates.length - 1) {
    // Only stop at origin if origin was ranked first (slow mirrors after origin aren't worth retrying)
    candidates.splice(existingIdx + 1);
  } else {
    pushUnique(localCanonical);
  }
  return candidates;
}

/**
 * Rewrite canonical `./assets/...` relative paths to a specific CDN base (pure helper)
 * or, when `cdnBase` is omitted, to the active router's fastest mirror.
 */
export function resolveAssetUrl(path: string, cdnBase?: string): string {
  if (!path.startsWith('./assets/') || !isSafeMediaAsset(path)) return path;
  if (cdnBase !== undefined) {
    const cleanBase = cdnBase.replace(/\/+$/, '');
    if (!cleanBase) return appendVersionQuery(path);
    return `${cleanBase}/${path.slice('./assets/'.length)}`;
  }
  return getAssetCandidates(path)[0] ?? path;
}

/** Resolve canonical `./assets/...` media path via the active network-aware mirror router. */
export function assetUrl(path: string): string {
  return resolveAssetUrl(path);
}

/** Record a successful media load (clears consecutive failure count for that mirror). */
export function recordAssetLoadSuccess(url: string): void {
  const id = identifyMirrorFromUrl(url);
  if (!id || id === ORIGIN_ID) return;
  consecutiveFailuresById.set(id, 0);
}

/** Record a failed media load and demote flaky mirrors after repeated consecutive failures. */
export function recordAssetLoadFailure(url: string): void {
  const id = identifyMirrorFromUrl(url);
  if (!id || id === ORIGIN_ID) return;
  const nextCount = (consecutiveFailuresById.get(id) ?? 0) + 1;
  consecutiveFailuresById.set(id, nextCount);
  if (nextCount >= CIRCUIT_BREAKER_THRESHOLD && !demotedIds.has(id)) {
    demotedIds.add(id);
    if (routerInitialized) {
      writeCachedProbe();
    }
  }
}

function urlsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (typeof window !== 'undefined' && window.location?.href) {
    try {
      return new URL(a, window.location.href).href === new URL(b, window.location.href).href;
    } catch {
      return false;
    }
  }
  return stripQueryAndHash(a) === stripQueryAndHash(b);
}

/**
 * Return the next cascading fallback URL after `currentSrc`, or `null` when already at
 * canonical same-origin (so caller-specific fallbacks like shiny CSS tint or inline SVG can run).
 */
export function getNextAssetFallback(currentSrc: string, canonicalHint?: string): string | null {
  const canon = canonicalHint && isSafeMediaAsset(canonicalHint)
    ? canonicalHint
    : extractCanonicalAssetPath(currentSrc);
  if (!canon) return null;
  const candidates = getAssetCandidates(canon);
  const idx = candidates.findIndex((c) => urlsMatch(c, currentSrc));
  if (idx >= 0) {
    return candidates[idx + 1] ?? null;
  }
  // If `currentSrc` is an external mirror URL not in the active subset, fall straight to same-origin.
  const id = identifyMirrorFromUrl(currentSrc);
  if (id && id !== ORIGIN_ID) {
    return candidates[candidates.length - 1] ?? null;
  }
  return null;
}

/**
 * Backwards-compatible alias: returns next fallback URL (mirror cascade -> canonical same-origin)
 * or `null` when already on canonical local asset.
 */
export function toLocalAssetFallback(src: string): string | null {
  return getNextAssetFallback(src);
}

/**
 * Cascading `<img onError>` fallback across all mirrors -> local `.webp` -> canonical local `.png`.
 * Returns `true` when `img.src` was advanced to a backup URL, or `false` when exhausted
 * (allowing caller fallbacks such as `SpriteArt` shiny hue-rotate or inline SVG icons to fire).
 */
export function applyLocalAssetFallback(img: HTMLImageElement): boolean {
  const attrSrc = img.getAttribute('src') ?? '';
  const failingUrl = attrSrc || img.src;
  const canon = extractCanonicalAssetPath(failingUrl) ?? extractCanonicalAssetPath(img.src);
  if (!canon) return false;

  recordAssetLoadFailure(failingUrl);

  const candidates = getAssetCandidates(canon);
  // Reset per-element step cursor if React reassigned this <img> to a different canonical asset.
  let nextIdx: number;
  if (img.dataset.assetCanon === canon && img.dataset.assetFallbackIdx !== undefined) {
    // Demotion may have shortened the list. Check the final origin URL even
    // if its new index is at or behind the old cursor. The loop skips repeats.
    nextIdx = Math.min(Number(img.dataset.assetFallbackIdx) + 1, candidates.length - 1);
  } else {
    const matched = candidates.findIndex((c) => urlsMatch(c, failingUrl) || urlsMatch(c, img.src));
    nextIdx = matched >= 0 ? matched + 1 : candidates.length - 1;
  }

  while (nextIdx < candidates.length) {
    const cand = candidates[nextIdx];
    if (!urlsMatch(cand, failingUrl) && !urlsMatch(cand, img.src)) {
      const fromId = identifyMirrorFromUrl(failingUrl) ?? undefined;
      const toId = identifyMirrorFromUrl(cand) ?? undefined;
      img.dataset.assetCanon = canon;
      img.dataset.assetFallbackIdx = String(nextIdx);
      img.dataset.cdnFallbackApplied = cand.startsWith('./assets/') && !/\.webp(?:$|\?)/i.test(cand) ? '1' : '0';
      img.src = cand;
      if (telemetryHooks.onFallback && fromId !== toId) {
        try {
          telemetryHooks.onFallback({
            fromHost: fromId ? hostForMirrorId(fromId) : failingUrl,
            toHost: toId ? hostForMirrorId(toId) : cand,
            fromMirrorId: fromId,
            toMirrorId: toId,
            failures: fromId ? consecutiveFailuresById.get(fromId) : undefined,
            demoted: fromId ? demotedIds.has(fromId) : false,
          });
        } catch {
          // ignore telemetry errors
        }
      }
      return true;
    }
    nextIdx += 1;
  }

  img.dataset.assetCanon = canon;
  img.dataset.assetFallbackIdx = String(candidates.length);
  img.dataset.cdnFallbackApplied = '1';
  return false;
}

function probeImageUrl(url: string, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let settled = false;
    const finish = (rtt: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(rtt);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.decoding = 'async';
    img.onload = () => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      finish(img.naturalWidth > 0 ? Math.max(1, Math.round(now - start)) : null);
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function detectLosslessWebp(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => resolve(false), 180);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img.width === 1 && img.height === 1);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    img.src = LOSSLESS_WEBP_DATA_URI;
  });
}

function recomputeRankingFromRtts(): void {
  const scored: Array<{ id: string; score: number }> = [];
  for (const m of CONFIGURED_MIRRORS) {
    const rtt = rttById.get(m.id);
    if (typeof rtt === 'number') {
      scored.push({ id: m.id, score: rtt });
    }
  }
  const originRtt = rttById.get(ORIGIN_ID);
  if (typeof originRtt === 'number') {
    scored.push({ id: ORIGIN_ID, score: originRtt + ORIGIN_HANDICAP_MS });
  }
  scored.sort((a, b) => a.score - b.score);
  if (scored.length > 0) {
    rankedIds = normalizeRankedOrder(scored.map((s) => s.id));
  }
}

function installGlobalAssetListeners(): void {
  if (globalListenersInstalled || typeof document === 'undefined') return;
  globalListenersInstalled = true;

  document.addEventListener(
    'error',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLImageElement)) return;
      const src = target.getAttribute('src') ?? target.src;
      if (!src) return;
      // Only intercept while an external mirror or `.webp` upgrade fallback remains;
      // canonical local `.png` errors propagate untouched to component `onError` handlers.
      const mirrorId = identifyMirrorFromUrl(src);
      const isUpgradedWebp = mirrorId === ORIGIN_ID && /\.webp(?:$|\?)/i.test(src);
      if ((mirrorId && mirrorId !== ORIGIN_ID) || isUpgradedWebp) {
        if (applyLocalAssetFallback(target)) {
          ev.stopImmediatePropagation();
        }
      }
    },
    true,
  );

  document.addEventListener(
    'load',
    (ev) => {
      const target = ev.target;
      if (target instanceof HTMLImageElement) {
        recordAssetLoadSuccess(target.getAttribute('src') ?? target.src);
      }
    },
    true,
  );
}

export function getAssetMirrors(): ReadonlyArray<AssetMirrorConfig> {
  return CONFIGURED_MIRRORS;
}

export function getAssetRouterSnapshot(): AssetRouterSnapshot {
  const order = getEffectiveOrder();
  const mirrors: AssetMirrorProbeResult[] = [
    ...CONFIGURED_MIRRORS.map((m) => ({
      id: m.id,
      label: m.label,
      ok: okById.get(m.id) ?? false,
      rttMs: rttById.get(m.id) ?? null,
      failures: consecutiveFailuresById.get(m.id) ?? 0,
      demoted: demotedIds.has(m.id),
    })),
    {
      id: ORIGIN_ID,
      label: '直连源',
      ok: okById.get(ORIGIN_ID) ?? true,
      rttMs: rttById.get(ORIGIN_ID) ?? null,
      failures: 0,
      demoted: false,
    },
  ];
  return {
    initialized: routerInitialized,
    activeMirrorId: order[0] ?? ORIGIN_ID,
    preferredMirrorId,
    losslessWebp: supportsLosslessWebp,
    assetVersion: ASSET_VERSION,
    rankedOrder: order,
    mirrors,
  };
}

export function getMirrorHealthSummary(): MirrorHealthSummary {
  const order = getEffectiveOrder();
  const activeId = order[0] ?? ORIGIN_ID;
  const healthyExternalCount = CONFIGURED_MIRRORS.filter(
    (m) => okById.get(m.id) === true && !demotedIds.has(m.id),
  ).length;
  const hasHealthyExternal = healthyExternalCount > 0;
  const originHealthy = okById.get(ORIGIN_ID) !== false;
  const totalCount = CONFIGURED_MIRRORS.length + 1;
  const workingCount = healthyExternalCount + (originHealthy ? 1 : 0);
  const originOnly =
    activeId === ORIGIN_ID &&
    (!hasHealthyExternal || preferredMirrorId === ORIGIN_ID || CONFIGURED_MIRRORS.length === 0);
  const activeLabel =
    activeId === ORIGIN_ID ? '直连源' : (MIRROR_BY_ID.get(activeId)?.label ?? activeId);

  return {
    hasHealthyExternal,
    workingCount,
    totalCount,
    originOnly,
    activeLabel,
  };
}

export function reprobeAssetMirrors(timeoutMs = 2400): Promise<AssetRouterSnapshot> {
  return initAssetRouter({ force: true, timeoutMs, waitAll: true });
}

export function setPreferredMirror(id: string): AssetRouterSnapshot {
  const next = id === 'auto' || id === ORIGIN_ID || MIRROR_BY_ID.has(id) ? id : 'auto';
  preferredMirrorId = next;
  demotedIds.delete(next);
  consecutiveFailuresById.set(next, 0);
  if (typeof window !== 'undefined') {
    try {
      if (next === 'auto') window.localStorage.removeItem(PREF_STORAGE_KEY);
      else window.localStorage.setItem(PREF_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  }
  emitCdnPick('manual');
  return getAssetRouterSnapshot();
}

function exposeDebugHandle(): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as {
    __SNJLW_ASSETS__?: {
      snapshot: () => AssetRouterSnapshot;
      setMirror: (id: string) => AssetRouterSnapshot;
      reprobe: () => Promise<AssetRouterSnapshot>;
      candidates: (path: string) => string[];
    };
  };
  win.__SNJLW_ASSETS__ = {
    snapshot: getAssetRouterSnapshot,
    setMirror: setPreferredMirror,
    reprobe: () => reprobeAssetMirrors(),
    candidates: getAssetCandidates,
  };
}

/**
 * Initialize multi-source mirror routing before React mounts.
 * - Zero overhead in local dev when no mirrors & no local WebP overlay are configured.
 * - Reuses 2-hour `localStorage` (fallback `sessionStorage`) probe ranking across reloads (0ms).
 * - Races free external mirrors in parallel (with a small head start over same-origin)
 *   and caps startup waiting at `timeoutMs` (default 650ms).
 */
export function initAssetRouter(opts?: {
  timeoutMs?: number;
  force?: boolean;
  waitAll?: boolean;
}): Promise<AssetRouterSnapshot> {
  const timeoutMs = opts?.timeoutMs ?? 650;
  const force = Boolean(opts?.force);
  const waitAll = Boolean(opts?.waitAll);
  if (!force && initPromise) return initPromise;

  initPromise = (async () => {
    preferredMirrorId = readStoredPreference();
    installGlobalAssetListeners();

    const needWebpCheck = LOCAL_WEBP_ENABLED || CONFIGURED_MIRRORS.some((m) => m.webp);
    if (!force && CONFIGURED_MIRRORS.length === 0) {
      supportsLosslessWebp = needWebpCheck ? await detectLosslessWebp() : false;
      rankedIds = [ORIGIN_ID];
      okById.set(ORIGIN_ID, true);
      routerInitialized = true;
      exposeDebugHandle();
      emitCdnPick('origin_fallback');
      return getAssetRouterSnapshot();
    }

    if (!force) {
      const cached = readCachedProbe();
      if (cached) {
        rankedIds = normalizeRankedOrder(cached.ranked);
        rttById.clear();
        okById.clear();
        demotedIds.clear();
        for (const [k, v] of Object.entries(cached.rtts)) {
          rttById.set(k, v);
          okById.set(k, typeof v === 'number');
        }
        if (cached.demoted) {
          for (const id of cached.demoted) demotedIds.add(id);
        }
        supportsLosslessWebp = cached.webp ?? (needWebpCheck ? await detectLosslessWebp() : false);
        routerInitialized = true;
        exposeDebugHandle();
        emitCdnPick('cache');
        return getAssetRouterSnapshot();
      }
    }

    rttById.clear();
    okById.clear();
    demotedIds.clear();
    consecutiveFailuresById.clear();

    const webpPromise = needWebpCheck ? detectLosslessWebp() : Promise.resolve(false);
    const cacheBust = String(Date.now());
    const fullProbeTimeout = waitAll
      ? Math.max(1200, timeoutMs)
      : Math.max(2200, timeoutMs + 1200);

    let firstWinnerResolved = false;
    let resolveFirst!: () => void;
    const firstReady = new Promise<void>((resolve) => {
      resolveFirst = () => {
        if (firstWinnerResolved) return;
        firstWinnerResolved = true;
        resolve();
      };
    });

    const bootTimer =
      typeof window !== 'undefined' ? window.setTimeout(resolveFirst, timeoutMs) : null;

    const allProbes: Array<Promise<void>> = CONFIGURED_MIRRORS.map((m) => {
      const probeFile = m.webp ? 'probe.webp' : 'probe.png';
      const url = `${m.baseUrl}/${probeFile}?t=${cacheBust}`;
      return probeImageUrl(url, fullProbeTimeout).then((rtt) => {
        rttById.set(m.id, rtt);
        okById.set(m.id, typeof rtt === 'number');
        if (typeof rtt === 'number') {
          recomputeRankingFromRtts();
          // Free external CDN succeeded fast — start rendering right away!
          if (!waitAll) resolveFirst();
        }
      });
    });

    // Give free external mirrors a brief head start (capped at 120ms for fast mainland detection)
    // before probing same-origin so origin RTT is measured promptly when overseas CDNs stall.
    const originStartDelayMs = Math.min(120, ORIGIN_HANDICAP_MS);
    const originProbe = new Promise<void>((resolve) => {
      const startOrigin = () => {
        const url = `./assets/probe.png?t=${cacheBust}`;
        void probeImageUrl(url, fullProbeTimeout).then((rtt) => {
          rttById.set(ORIGIN_ID, rtt);
          okById.set(ORIGIN_ID, typeof rtt === 'number');
          if (typeof rtt === 'number') {
            recomputeRankingFromRtts();
            if (!waitAll) resolveFirst();
          }
          resolve();
        });
      };
      if (typeof window !== 'undefined' && originStartDelayMs > 0) {
        window.setTimeout(startOrigin, originStartDelayMs);
      } else {
        startOrigin();
      }
    });
    allProbes.push(originProbe);

    const allSettledPromise = Promise.allSettled(allProbes);
    const waitGate = waitAll ? Promise.race([allSettledPromise, firstReady]) : firstReady;

    // Wait for lossless WebP check + (first mirror winner / all probes / boot timeout)
    const [webpOk] = await Promise.all([webpPromise, waitGate]);
    supportsLosslessWebp = webpOk;
    if (bootTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(bootTimer);
    }

    recomputeRankingFromRtts();

    // If all probes were still pending or failed at boot timeout, prefer origin until background probes finish
    const hasAnyOk = Array.from(okById.values()).some(Boolean);
    if (!hasAnyOk && preferredMirrorId === 'auto') {
      rankedIds = normalizeRankedOrder([ORIGIN_ID, ...CONFIGURED_MIRRORS.map((m) => m.id)]);
    }

    routerInitialized = true;
    exposeDebugHandle();
    emitCdnPick(hasAnyOk ? 'probe' : 'origin_fallback');

    if (waitAll) {
      writeCachedProbe();
    }

    // Let slower mirrors finish in background to complete fallback ranking & persist to localStorage
    void allSettledPromise.then(() => {
      const prevActive = getEffectiveOrder()[0] ?? ORIGIN_ID;
      recomputeRankingFromRtts();
      writeCachedProbe();
      const nextActive = getEffectiveOrder()[0] ?? ORIGIN_ID;
      if (nextActive !== prevActive) {
        emitCdnPick('probe');
      }
    });

    return getAssetRouterSnapshot();
  })();

  return initPromise;
}
