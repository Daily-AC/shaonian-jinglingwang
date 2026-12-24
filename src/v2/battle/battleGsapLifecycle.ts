/**
 * Safe GSAP + PixiJS v8 lifecycle helpers for the battle stage.
 *
 * Addresses two GSAP 3.14/3.15 hazards observed with PixiJS v8 `Container.destroy()`:
 * 1. `gsap.killTweensOf([a, b])` uses strict target-array length matching, so passing a
 *    multi-element array fails to kill uninitialized single-target tweens (`[a]`), and
 *    killing one target of an uninitialized multi-target tween (`[a, b]`) leaves `_initTween`
 *    reading properties off the destroyed Pixi container.
 * 2. Calling `tl.timeScale(...)` on an already-killed `Timeline` (whose `tl.parent === null`
 *    but `tl.isActive()` still returns `true` via `this._dp`) resurrects the timeline onto
 *    `gsap.globalTimeline`, ticking stale tweens against destroyed Pixi nodes.
 */

import gsap from 'gsap';
import type { Container } from 'pixi.js';

/**
 * Kill GSAP tweens one target at a time so GSAP never skips uninitialized tweens due to
 * multi-target array length mismatches.
 */
export function killTargetTweens(
  ...targets: ReadonlyArray<object | null | undefined>
): void {
  for (const target of targets) {
    if (!target) continue;
    gsap.killTweensOf(target);
    // Defense-in-depth: if an uninitialized multi-target tween (e.g. `tl.to([a, b], ...)`)
    // still retains `target`, kill it before `target` is destroyed and `_initTween` throws.
    for (const tw of gsap.getTweensOf(target)) {
      if (tw.totalTime() === 0 && !tw.isActive()) {
        tw.kill();
      }
    }
  }
}

/**
 * Recursively kill GSAP tweens on a Pixi display subtree before destroying it.
 * Safe to call even if `node` (or an ancestor) has already been destroyed.
 */
export function killNodeTreeTweens(node: Container | null | undefined): void {
  if (!node) return;
  if (node.destroyed) {
    killTargetTweens(node);
    return;
  }
  killTargetTweens(node, node.scale);
  for (const child of node.children) {
    killNodeTreeTweens(child);
  }
}

/**
 * Permanently dispose a GSAP timeline: untrack from any registry, detach from its parent,
 * and clear all child tweens/callbacks so nothing can resurrect or render stale targets.
 */
export function disposeTimeline(
  tl: gsap.core.Timeline | null | undefined,
  registry?: Set<gsap.core.Timeline>,
): void {
  if (!tl) return;
  registry?.delete(tl);
  tl.kill();
  tl.clear();
}

/**
 * True only while `tl` is still attached to a parent timeline (typically `gsap.globalTimeline`).
 * Unlike `tl.isActive()`, this never consults GSAP's retained `this._dp` reference on killed
 * timelines, and stays `true` for newly created timelines before GSAP's first ticker frame.
 */
export function isLiveActionTimeline(tl: gsap.core.Timeline): boolean {
  return Boolean(tl.parent);
}
