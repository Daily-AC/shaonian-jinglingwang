/**
 * Canonical 960x560 world coordinate bridge to native 1280x720 (16:9 HD, DPR >= 2) visual stage.
 * Keeps `shared/protocol.ts` and `src/data/world.ts` map geometry 100% intact.
 */

import { computeEffectiveCanvasDpr } from './perfProfile.ts';

export const WORLD_WIDTH = 960;
export const WORLD_HEIGHT = 560;
export const HD_WIDTH = 1280;
export const HD_HEIGHT = 720;

export const HD_SCALE_X = HD_WIDTH / WORLD_WIDTH; // 4/3 ≈ 1.333333
export const HD_SCALE_Y = HD_HEIGHT / WORLD_HEIGHT; // 9/7 ≈ 1.285714
export const ENTITY_SCALE = HD_HEIGHT / WORLD_HEIGHT; // uniform 1:1 sprite/ring aspect scale

export function getRenderDpr(stageScale?: number): number {
  if (typeof window === 'undefined') return 2;
  return computeEffectiveCanvasDpr(stageScale);
}

export function computeStageScale(vw: number, vh: number, pad?: number): number {
  const effectivePad =
    pad !== undefined ? pad : vw <= HD_WIDTH || vh <= HD_HEIGHT ? 0 : 16;
  const s = Math.min(
    (vw - effectivePad) / HD_WIDTH,
    (vh - effectivePad) / HD_HEIGHT,
  );
  if (!Number.isFinite(s)) return 1;
  // Floor at 4 decimal places so portrait phones (360/375/390px) never overflow horizontally by subpixels.
  const rounded = Math.floor(s * 10000 + 1e-9) / 10000;
  return Math.max(0.2, rounded);
}

export function worldToHd(wx: number, wy: number): { x: number; y: number } {
  return {
    x: wx * HD_SCALE_X,
    y: wy * HD_SCALE_Y,
  };
}

export function hdToWorld(hx: number, hy: number): { x: number; y: number } {
  return {
    x: hx / HD_SCALE_X,
    y: hy / HD_SCALE_Y,
  };
}
