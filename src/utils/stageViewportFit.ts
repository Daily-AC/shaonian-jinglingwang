import { useLayoutEffect, type RefObject } from 'react';
import { HD_HEIGHT, HD_WIDTH } from '../engine/stageScale.ts';

/**
 * Cross-engine viewport fit calculations that replace CSS `tan(atan2(...))` length
 * ratios. In Safari 15.4–16.x (WebKit Bug #263000), `tan(atan2(length, length))`
 * evaluates to `0`, collapsing scaled stages to `0px`; in Chromium <111, CSS trig
 * functions trigger IACVT and break dependent layout calculations.
 */

export const MANOR_MIN_SAFE_FIT = 0.5;
export const MANOR_MIN_SAFE_FIT_Y = 0.8;
export const STAGE_WIDE_MIN_WIDTH = HD_WIDTH;
export const STAGE_WIDE_MAX_WIDTH = HD_WIDTH * 2;

export interface ViewportSafeMetrics {
  viewportWidth: number;
  viewportHeight: number;
  safeInsetLeft?: number;
  safeInsetRight?: number;
  safeInsetBottom?: number;
}

export interface ManorLandscapeFit {
  /** Horizontal scale ratio for `.stage-scaler`, strictly clamped to [0.5, 1]. */
  fitX: number;
  /** Vertical scale ratio for `.stage-scaler`, strictly clamped to [0.8, 1]. */
  fitY: number;
  /** Extra vertical lift (stage px) for the bottom dock & door sign over safe-area-inset-bottom. */
  dockRisePx: number;
}

function sanitizeNonNegative(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function computeManorLandscapeFit(input: ViewportSafeMetrics): ManorLandscapeFit {
  const vw = input.viewportWidth;
  const vh = input.viewportHeight;
  if (!Number.isFinite(vw) || !Number.isFinite(vh) || vw <= 0 || vh <= 0) {
    return { fitX: 1, fitY: 1, dockRisePx: 0 };
  }
  // CSS `@media (orientation: landscape)` matches only when width > height.
  if (vw <= vh) {
    return { fitX: 1, fitY: 1, dockRisePx: 0 };
  }

  const safeLeft = sanitizeNonNegative(input.safeInsetLeft);
  const safeRight = sanitizeNonNegative(input.safeInsetRight);
  const safeBottom = sanitizeNonNegative(input.safeInsetBottom);

  const manorWidth = Math.min(vw, (vh * HD_WIDTH) / HD_HEIGHT);
  if (!Number.isFinite(manorWidth) || manorWidth <= 0) {
    return { fitX: 1, fitY: 1, dockRisePx: 0 };
  }

  const safeWidth = vw - safeLeft - safeRight;
  const rawRatio = safeWidth / manorWidth;
  const clampedFitX = Number.isFinite(rawRatio)
    ? Math.min(1, Math.max(MANOR_MIN_SAFE_FIT, rawRatio))
    : 1;
  const fitX = roundTo(clampedFitX, 6);
  const fitY = roundTo(Math.max(MANOR_MIN_SAFE_FIT_Y, fitX), 6);

  const extraVerticalMargin = Math.max(0, vh - (vw * HD_HEIGHT) / HD_WIDTH);
  const rawRise = Math.max(0, 2 * safeBottom - extraVerticalMargin);
  const dockRisePx = rawRise < 1e-4 ? 0 : roundTo(rawRise, 3);

  return { fitX, fitY, dockRisePx };
}

export function computeWideLandscapeStageWidth(viewportWidth: number, viewportHeight: number): number {
  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return STAGE_WIDE_MIN_WIDTH;
  }

  const rawWidth = HD_HEIGHT * (viewportWidth / viewportHeight);
  if (!Number.isFinite(rawWidth)) {
    return STAGE_WIDE_MIN_WIDTH;
  }
  const clamped = Math.min(STAGE_WIDE_MAX_WIDTH, Math.max(STAGE_WIDE_MIN_WIDTH, rawWidth));
  return roundTo(clamped, 2);
}

function readViewportMetrics(shell: HTMLElement | null): ViewportSafeMetrics {
  const rect = shell?.getBoundingClientRect();
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const viewportWidth =
    rect && rect.width > 0
      ? rect.width
      : (vv?.width ?? (typeof window !== 'undefined' ? window.innerWidth : 0));
  const viewportHeight =
    rect && rect.height > 0
      ? rect.height
      : (vv?.height ?? (typeof window !== 'undefined' ? window.innerHeight : 0));

  const cs = shell && typeof window !== 'undefined' ? window.getComputedStyle(shell) : null;
  const safeInsetLeft = cs ? parseFloat(cs.paddingLeft) || 0 : 0;
  const safeInsetRight = cs ? parseFloat(cs.paddingRight) || 0 : 0;
  const safeInsetBottom = cs ? parseFloat(cs.paddingBottom) || 0 : 0;

  return {
    viewportWidth,
    viewportHeight,
    safeInsetLeft,
    safeInsetRight,
    safeInsetBottom,
  };
}

function subscribeViewportGeometry(target: HTMLElement | null, onUpdate: () => void): () => void {
  onUpdate();

  if (typeof window === 'undefined') {
    return () => {};
  }

  let observer: ResizeObserver | null = null;
  if (target && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => onUpdate());
    // Observing content-box fires both on viewport resize and when env(safe-area-inset-*) padding changes.
    observer.observe(target);
  }

  window.addEventListener('resize', onUpdate);
  window.addEventListener('orientationchange', onUpdate);
  const vv = window.visualViewport;
  vv?.addEventListener('resize', onUpdate);

  const landscapeQuery =
    typeof window.matchMedia === 'function' ? window.matchMedia('(orientation: landscape)') : null;
  if (landscapeQuery) {
    if (typeof landscapeQuery.addEventListener === 'function') {
      landscapeQuery.addEventListener('change', onUpdate);
    } else if (typeof landscapeQuery.addListener === 'function') {
      landscapeQuery.addListener(onUpdate);
    }
  }

  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', onUpdate);
    window.removeEventListener('orientationchange', onUpdate);
    vv?.removeEventListener('resize', onUpdate);
    if (landscapeQuery) {
      if (typeof landscapeQuery.removeEventListener === 'function') {
        landscapeQuery.removeEventListener('change', onUpdate);
      } else if (typeof landscapeQuery.removeListener === 'function') {
        landscapeQuery.removeListener(onUpdate);
      }
    }
  };
}

/**
 * Synchronously writes `--manor-fit`, `--manor-fit-y`, and `--manor-dock-rise` on
 * the nearest `.viewport-shell` while `ManorHud` is mounted, and cleans them up on unmount.
 */
export function useManorLandscapeFit(
  courtyardRef: RefObject<HTMLElement | null>,
  upright: boolean,
): void {
  useLayoutEffect(() => {
    const root = courtyardRef.current;
    const shell = root?.closest<HTMLElement>('.viewport-shell') ?? null;
    if (!shell) return;

    let prevFitX = '';
    let prevFitY = '';
    let prevDockRise = '';

    const update = () => {
      const fit = upright
        ? { fitX: 1, fitY: 1, dockRisePx: 0 }
        : computeManorLandscapeFit(readViewportMetrics(shell));
      const nextFitX = String(fit.fitX);
      const nextFitY = String(fit.fitY);
      const nextDockRise = `${fit.dockRisePx}px`;

      if (nextFitX !== prevFitX) {
        shell.style.setProperty('--manor-fit', nextFitX);
        prevFitX = nextFitX;
      }
      if (nextFitY !== prevFitY) {
        shell.style.setProperty('--manor-fit-y', nextFitY);
        prevFitY = nextFitY;
      }
      if (nextDockRise !== prevDockRise) {
        shell.style.setProperty('--manor-dock-rise', nextDockRise);
        prevDockRise = nextDockRise;
      }
    };

    const unsubscribe = subscribeViewportGeometry(shell, update);
    return () => {
      unsubscribe();
      shell.style.removeProperty('--manor-fit');
      shell.style.removeProperty('--manor-fit-y');
      shell.style.removeProperty('--manor-dock-rise');
    };
  }, [courtyardRef, upright]);
}

/**
 * Synchronously writes a per-scene wide-landscape stage width custom property
 * (`720px * vw / vh`, clamped to `[1280px, 2560px]`) on `.game-stage`, and cleans
 * it up on unmount so non-wide scenes stay untouched.
 */
export function useWideLandscapeStageWidth(
  sceneRef: RefObject<HTMLElement | null>,
  cssVarName: '--desk-stage-width' | '--fb-stage-width',
): void {
  useLayoutEffect(() => {
    const root = sceneRef.current;
    const stage = root?.closest<HTMLElement>('.game-stage') ?? null;
    if (!stage) return;
    const shell = stage.closest<HTMLElement>('.viewport-shell') ?? null;

    let prevWidth = '';

    const update = () => {
      const { viewportWidth, viewportHeight } = readViewportMetrics(shell);
      const nextWidth = `${computeWideLandscapeStageWidth(viewportWidth, viewportHeight)}px`;
      if (nextWidth !== prevWidth) {
        stage.style.setProperty(cssVarName, nextWidth);
        prevWidth = nextWidth;
      }
    };

    const unsubscribe = subscribeViewportGeometry(shell, update);
    return () => {
      unsubscribe();
      stage.style.removeProperty(cssVarName);
    };
  }, [sceneRef, cssVarName]);
}
