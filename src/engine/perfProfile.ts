/**
 * Mobile thermal & canvas performance profile.
 *
 * Keeps desktop at crisp 2K (`ultra`: DPR 2, 60 fps, full particles/shadows)
 * while automatically throttling mobile GPU fill-rate and frame rate to match
 * physical viewport size so phones stay cool and smooth.
 */

export type PerfPreference = 'auto' | 'saver' | 'balanced' | 'ultra';
export type PerfTier = 'saver' | 'balanced' | 'ultra';
export type ScreenOrientationKind = 'portrait' | 'landscape';

export interface PerfTierSpec {
  targetFps: number;
  dprCap: number;
  reduceParticles: boolean;
  reduceShadows: boolean;
}

export interface PerfSnapshot extends PerfTierSpec {
  preference: PerfPreference;
  tier: PerfTier;
  isMobile: boolean;
  orientation: ScreenOrientationKind;
  frameIntervalMs: number;
  effectiveDpr: number;
  stageScale: number;
}

export type PerfListener = (snapshot: PerfSnapshot) => void;

export const PERF_STORAGE_KEY = 'snjlw_perf_mode_v1';

const REF_HD_WIDTH = 1280;
const REF_HD_HEIGHT = 720;
const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger|QQ\//i;

const listeners = new Set<PerfListener>();

let cachedPreference: PerfPreference = readStoredPreference();
let storageWritable = true;
let lastStageScale = 1;
let hasExplicitStageScale = false;
let lastNotifiedKey = '';

function isPerfPreference(value: unknown): value is PerfPreference {
  return value === 'auto' || value === 'saver' || value === 'balanced' || value === 'ultra';
}

function tryReadStoredPreference(): PerfPreference | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage?.getItem(PERF_STORAGE_KEY);
    return isPerfPreference(raw) ? raw : null;
  } catch {
    return null;
  }
}

function readStoredPreference(): PerfPreference {
  return tryReadStoredPreference() ?? 'auto';
}

function writeStoredPreference(pref: PerfPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(PERF_STORAGE_KEY, pref);
    storageWritable = true;
  } catch {
    // Keep in-memory preference working when storage is blocked or full.
    storageWritable = false;
  }
}

function roundToEighth(value: number): number {
  return Math.round(value * 8) / 8;
}

function estimateStageScale(): number {
  if (typeof window === 'undefined') return 1;
  const vw = window.innerWidth || REF_HD_WIDTH;
  const vh = window.innerHeight || REF_HD_HEIGHT;
  const raw = Math.min(vw / REF_HD_WIDTH, vh / REF_HD_HEIGHT);
  return Math.max(0.2, raw);
}

function snapshotKey(snap: PerfSnapshot): string {
  return [
    snap.preference,
    snap.tier,
    snap.isMobile ? '1' : '0',
    snap.orientation,
    snap.targetFps,
    snap.dprCap,
    snap.effectiveDpr,
    snap.reduceParticles ? '1' : '0',
    snap.reduceShadows ? '1' : '0',
    snap.stageScale.toFixed(4),
  ].join('|');
}

function emitIfChanged(snapshot: PerfSnapshot): void {
  const key = snapshotKey(snapshot);
  if (key === lastNotifiedKey) return;
  lastNotifiedKey = key;
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      // Isolate subscriber errors so other listeners keep syncing.
    }
  }
}

/**
 * Returns `true` on touch/mobile/tablet/in-app mobile WebViews.
 * Returns `false` on desktop fine-pointer browsers (including 1280x720 headless Chrome at DPR=2).
 */
export function detectIsMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(pointer: coarse)').matches) return true;
    } catch {
      // Ignore malformed matchMedia polyfills.
    }
  }
  const touchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  const minViewportDim = Math.min(window.innerWidth || 0, window.innerHeight || 0);
  if (touchPoints > 0 && minViewportDim > 0 && minViewportDim <= 620) {
    return true;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return MOBILE_UA_RE.test(ua);
}

export function detectScreenOrientation(): ScreenOrientationKind {
  if (typeof window === 'undefined') return 'landscape';
  return window.innerHeight > window.innerWidth ? 'portrait' : 'landscape';
}

export function resolvePerfTier(preference: PerfPreference, isMobile: boolean): PerfTier {
  if (preference !== 'auto') return preference;
  if (!isMobile) return 'ultra';

  const cores =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 0;
  const minViewportDim =
    typeof window !== 'undefined'
      ? Math.min(window.innerWidth || REF_HD_WIDTH, window.innerHeight || REF_HD_HEIGHT)
      : REF_HD_WIDTH;

  if ((cores > 0 && cores <= 4) || minViewportDim <= 430) {
    return 'saver';
  }
  return 'balanced';
}

function readRawDevicePixelRatio(): number {
  if (typeof window === 'undefined') return 2;
  return Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 2;
}

function getTierSpec(tier: PerfTier, isMobile: boolean, rawDpr: number): PerfTierSpec {
  const isHiDpi = rawDpr >= 2;
  if (tier === 'saver') {
    return {
      targetFps: 30,
      dprCap: isHiDpi ? 1.375 : 1.125,
      reduceParticles: true,
      reduceShadows: true,
    };
  }
  if (tier === 'balanced') {
    return {
      targetFps: 30,
      dprCap: isHiDpi ? 1.625 : 1.5,
      reduceParticles: true,
      reduceShadows: isMobile,
    };
  }
  return {
    targetFps: 60,
    dprCap: 2.0,
    reduceParticles: false,
    reduceShadows: false,
  };
}

export function getCurrentStageScale(): number {
  return hasExplicitStageScale ? lastStageScale : estimateStageScale();
}

export function setCurrentStageScale(scale: number): void {
  if (!Number.isFinite(scale) || scale <= 0) return;
  const clamped = Math.max(0.1, Math.min(4, scale));
  const changed = !hasExplicitStageScale || Math.abs(clamped - lastStageScale) >= 0.001;
  lastStageScale = clamped;
  hasExplicitStageScale = true;
  if (changed) {
    emitIfChanged(getPerfSnapshot());
  }
}

/**
 * Computes canvas backing-store DPR quantized to 0.125 (1/8) increments so both
 * 1280 and 720 yield exact integer pixel dimensions and avoid resize reallocation churn.
 *
 * - Desktop `ultra`: locked to `2` (crisp 2560x1440 regardless of OS DPR 1/1.5/2/3).
 * - Mobile explicit `ultra`: capped at `2.0` (never 3.0).
 * - `saver`: `[1.0, 1.375]` on HiDPI screens (`rawDpr >= 2`) so in-canvas nameplates/text
 *   stay legible while staying cool at 30 fps; `[0.85, 1.15]` on lower-DPR screens.
 * - `balanced`: `[1.125, 1.625]` on HiDPI screens (`rawDpr >= 2`), `[1.0, 1.5]` otherwise.
 */
export function computeEffectiveCanvasDpr(stageScaleOverride?: number, isMobileOverride?: boolean): number {
  if (typeof window === 'undefined') return 2;

  const isMobile = isMobileOverride ?? detectIsMobileDevice();
  const tier = resolvePerfTier(cachedPreference, isMobile);

  if (tier === 'ultra' && !isMobile) {
    return 2;
  }

  const rawDpr = readRawDevicePixelRatio();
  const scale =
    stageScaleOverride !== undefined && Number.isFinite(stageScaleOverride) && stageScaleOverride > 0
      ? stageScaleOverride
      : getCurrentStageScale();
  const physicalNeed = scale * rawDpr;

  if (tier === 'saver') {
    if (rawDpr >= 2) {
      return roundToEighth(Math.min(1.375, Math.max(1.0, physicalNeed)));
    }
    return roundToEighth(Math.min(1.15, Math.max(0.85, physicalNeed)));
  }
  if (tier === 'balanced') {
    if (rawDpr >= 2) {
      return roundToEighth(Math.min(1.625, Math.max(1.125, physicalNeed)));
    }
    return roundToEighth(Math.min(1.5, Math.max(1.0, physicalNeed)));
  }
  // Explicit `ultra` on mobile: crisp up to 2.0 max (never 3.0).
  return roundToEighth(Math.min(2.0, Math.max(1.25, physicalNeed)));
}

export function getPerfPreference(): PerfPreference {
  if (storageWritable) {
    const stored = tryReadStoredPreference();
    if (stored !== null && stored !== cachedPreference) {
      cachedPreference = stored;
    }
  }
  return cachedPreference;
}

export function getPerfSnapshot(): PerfSnapshot {
  const preference = cachedPreference;
  const isMobile = detectIsMobileDevice();
  const orientation = detectScreenOrientation();
  const tier = resolvePerfTier(preference, isMobile);
  const spec = getTierSpec(tier, isMobile, readRawDevicePixelRatio());
  const stageScale = getCurrentStageScale();
  const effectiveDpr = computeEffectiveCanvasDpr(stageScale, isMobile);

  return {
    preference,
    tier,
    isMobile,
    orientation,
    targetFps: spec.targetFps,
    frameIntervalMs: Math.round((1000 / spec.targetFps) * 100) / 100,
    dprCap: spec.dprCap,
    effectiveDpr,
    reduceParticles: spec.reduceParticles,
    reduceShadows: spec.reduceShadows,
    stageScale,
  };
}

export function applyPerfAttributesToDocument(): PerfSnapshot {
  const snapshot = getPerfSnapshot();
  if (typeof document !== 'undefined' && document.documentElement) {
    const root = document.documentElement;
    const nextMobile = snapshot.isMobile ? '1' : '0';
    if (root.getAttribute('data-perf') !== snapshot.tier) {
      root.setAttribute('data-perf', snapshot.tier);
    }
    if (root.getAttribute('data-mobile') !== nextMobile) {
      root.setAttribute('data-mobile', nextMobile);
    }
    if (root.getAttribute('data-orientation') !== snapshot.orientation) {
      root.setAttribute('data-orientation', snapshot.orientation);
    }
  }
  return snapshot;
}

export function setPerfPreference(pref: PerfPreference): PerfSnapshot {
  const next: PerfPreference = isPerfPreference(pref) ? pref : 'auto';
  cachedPreference = next;
  writeStoredPreference(next);
  const snapshot = applyPerfAttributesToDocument();
  emitIfChanged(snapshot);
  return snapshot;
}

export function subscribePerfProfile(fn: PerfListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function initPerfProfile(): () => void {
  cachedPreference = readStoredPreference();
  const initial = applyPerfAttributesToDocument();
  emitIfChanged(initial);

  if (typeof window === 'undefined') {
    return () => {};
  }

  const sync = () => {
    const snap = applyPerfAttributesToDocument();
    emitIfChanged(snap);
  };

  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== PERF_STORAGE_KEY) return;
    cachedPreference = readStoredPreference();
    sync();
  };

  window.addEventListener('resize', sync, { passive: true });
  window.addEventListener('orientationchange', sync, { passive: true });
  window.addEventListener('storage', onStorage);

  let coarseMql: MediaQueryList | null = null;
  if (typeof window.matchMedia === 'function') {
    try {
      coarseMql = window.matchMedia('(pointer: coarse)');
      if (typeof coarseMql.addEventListener === 'function') {
        coarseMql.addEventListener('change', sync);
      } else if (typeof coarseMql.addListener === 'function') {
        coarseMql.addListener(sync);
      }
    } catch {
      coarseMql = null;
    }
  }

  return () => {
    window.removeEventListener('resize', sync);
    window.removeEventListener('orientationchange', sync);
    window.removeEventListener('storage', onStorage);
    if (coarseMql) {
      try {
        if (typeof coarseMql.removeEventListener === 'function') {
          coarseMql.removeEventListener('change', sync);
        } else if (typeof coarseMql.removeListener === 'function') {
          coarseMql.removeListener(sync);
        }
      } catch {
        // Ignore teardown errors on legacy WebViews.
      }
    }
  };
}
