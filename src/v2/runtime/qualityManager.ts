/**
 * V2 Runtime Quality Tier, Graceful Degradation & GSAP Motion Controller (Phase 0.3).
 *
 * Automatically classifies device capability into `high | medium | low`, monitors live
 * FPS to step down gracefully on struggling hardware, and honors `prefers-reduced-motion`.
 */

import gsap from 'gsap';
import { getPerfSnapshot as getLegacyPerfProfile, subscribePerfProfile } from '../../engine/perfProfile.ts';

export type V2QualityPreference = 'auto' | 'high' | 'medium' | 'low';
export type V2QualityTier = 'high' | 'medium' | 'low';
export type V2ReducedMotionPref = 'system' | 'on' | 'off';

export interface V2QualityState {
  preference: V2QualityPreference;
  tier: V2QualityTier;
  dprCap: number;
  targetFps: number;
  particleDensity: number;
  enableShaders: boolean;
  enableBloom: boolean;
  reducedMotionPref: V2ReducedMotionPref;
  reducedMotionActive: boolean;
  motionDurationScale: number;
  autoDowngraded: boolean;
}

type QualityListener = (state: V2QualityState) => void;

const QUALITY_STORAGE_KEY = 'snjlw_v2_quality_pref_v1';
const MOTION_STORAGE_KEY = 'snjlw_v2_reduced_motion_v1';

const TIER_SPECS: Record<
  V2QualityTier,
  Pick<V2QualityState, 'dprCap' | 'targetFps' | 'particleDensity' | 'enableShaders' | 'enableBloom'>
> = {
  high: {
    dprCap: 2,
    targetFps: 60,
    particleDensity: 1,
    enableShaders: true,
    enableBloom: true,
  },
  medium: {
    dprCap: 1.5,
    targetFps: 60,
    particleDensity: 0.55,
    enableShaders: true,
    enableBloom: false,
  },
  low: {
    dprCap: 1,
    targetFps: 30,
    particleDensity: 0.25,
    enableShaders: false,
    enableBloom: false,
  },
};

const listeners = new Set<QualityListener>();

let qualityPref: V2QualityPreference = readQualityPref();
let reducedMotionPref: V2ReducedMotionPref = readReducedMotionPref();
let autoDowngraded = false;
let initialized = false;
let gsapConfigured = false;
let lastStateKey = '';

function readQualityPref(): V2QualityPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage?.getItem(QUALITY_STORAGE_KEY);
    if (raw === 'auto' || raw === 'high' || raw === 'medium' || raw === 'low') return raw;
  } catch {
    // Ignore restricted storage
  }
  return 'auto';
}

function readReducedMotionPref(): V2ReducedMotionPref {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage?.getItem(MOTION_STORAGE_KEY);
    if (raw === 'system' || raw === 'on' || raw === 'off') return raw;
  } catch {
    // Ignore restricted storage
  }
  return 'system';
}

function detectSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function resolveTier(): V2QualityTier {
  if (qualityPref !== 'auto') return qualityPref;
  const legacy = getLegacyPerfProfile();
  let base: V2QualityTier =
    legacy.tier === 'ultra' ? 'high' : legacy.tier === 'balanced' ? 'medium' : 'low';
  if (autoDowngraded) {
    base = base === 'high' ? 'medium' : 'low';
  }
  return base;
}

export function getV2QualityState(): V2QualityState {
  const tier = resolveTier();
  const spec = TIER_SPECS[tier];
  const reducedMotionActive =
    reducedMotionPref === 'on' || (reducedMotionPref === 'system' && detectSystemReducedMotion());
  return {
    preference: qualityPref,
    tier,
    ...spec,
    reducedMotionPref,
    reducedMotionActive,
    motionDurationScale: reducedMotionActive ? 0.25 : 1,
    autoDowngraded,
  };
}

function notifyIfChanged(): void {
  const next = getV2QualityState();
  const key = `${next.preference}|${next.tier}|${next.reducedMotionPref}|${next.reducedMotionActive}|${next.autoDowngraded}`;
  if (key === lastStateKey) return;
  lastStateKey = key;
  for (const fn of listeners) {
    try {
      fn(next);
    } catch {
      // Isolate listener errors
    }
  }
}

export function initV2QualityManager(): void {
  if (!gsapConfigured) {
    gsapConfigured = true;
    gsap.ticker.lagSmoothing(500, 33);
  }
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  subscribePerfProfile(() => notifyIfChanged());

  if (typeof window.matchMedia === 'function') {
    try {
      const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = () => notifyIfChanged();
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onChange);
      }
    } catch {
      // Ignore legacy media query errors
    }
  }
}

/** Feed live FPS telemetry from Pixi/RAF ticker to trigger automatic thermal downgrade if sustained < 36fps. */
let lowFpsStreak = 0;
export function reportV2SampledFps(fps: number): void {
  if (qualityPref !== 'auto' || autoDowngraded) return;
  if (fps > 0 && fps < 36) {
    lowFpsStreak += 1;
    if (lowFpsStreak >= 3) {
      autoDowngraded = true;
      lowFpsStreak = 0;
      notifyIfChanged();
    }
  } else {
    lowFpsStreak = 0;
  }
}

export function setV2QualityPreference(pref: V2QualityPreference): V2QualityState {
  qualityPref = pref;
  if (pref !== 'auto') autoDowngraded = false;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(QUALITY_STORAGE_KEY, pref);
    } catch {
      // Ignore storage quota errors
    }
  }
  notifyIfChanged();
  return getV2QualityState();
}

export function setV2ReducedMotionPref(pref: V2ReducedMotionPref): V2QualityState {
  reducedMotionPref = pref;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(MOTION_STORAGE_KEY, pref);
    } catch {
      // Ignore storage quota errors
    }
  }
  notifyIfChanged();
  return getV2QualityState();
}

export function subscribeV2Quality(listener: QualityListener): () => void {
  initV2QualityManager();
  listeners.add(listener);
  listener(getV2QualityState());
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Create a GSAP Timeline configured to honor V2's active reduced-motion scale.
 * Callers should kill the timeline on unmount (`tl.kill()`).
 */
export function createV2Timeline(vars?: gsap.TimelineVars): gsap.core.Timeline {
  initV2QualityManager();
  const state = getV2QualityState();
  const tl = gsap.timeline(vars);
  if (state.reducedMotionActive) {
    tl.timeScale(1 / Math.max(0.1, state.motionDurationScale));
  }
  return tl;
}
