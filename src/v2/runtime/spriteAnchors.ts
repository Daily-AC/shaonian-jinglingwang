/**
 * V2 Optical Alignment & Sprite Placement Engine (Phase 0.2).
 *
 * Reads the offline-scanned `spriteAnchors.json` (311 transparent PNGs) so every
 * ground shadow, pedestal, hit burst, and capture absorption vortex aligns to the
 * creature's true optical core and feet rather than the 50%/50% image bounding box.
 */

import rawAnchorTable from '../data/spriteAnchors.json';

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface SpriteAnchorEntry {
  width: number;
  height: number;
  bbox: NormalizedRect;
  opticalCenter: NormalizedPoint;
  feetAnchor: NormalizedPoint;
  headAnchor?: NormalizedPoint;
  groundContactWidth: number;
  visibleHeightRatio: number;
  visibleWidthRatio: number;
}

interface RawAnchorPayload {
  version: number;
  count: number;
  anchors: Record<string, SpriteAnchorEntry>;
}

const DEFAULT_ANCHOR: SpriteAnchorEntry = {
  width: 256,
  height: 256,
  bbox: { x: 0.1, y: 0.1, w: 0.8, h: 0.85 },
  opticalCenter: { x: 0.5, y: 0.5 },
  feetAnchor: { x: 0.5, y: 0.94 },
  headAnchor: { x: 0.5, y: 0.1 },
  groundContactWidth: 0.45,
  visibleHeightRatio: 0.85,
  visibleWidthRatio: 0.8,
};

const table = (rawAnchorTable as unknown as RawAnchorPayload).anchors;

/** Normalize `./assets/...` or `/assets/...` paths into canonical anchor keys. */
export function normalizeAnchorKey(path: string): string {
  const clean = (path.split(/[?#]/)[0] ?? path).trim();
  if (clean.startsWith('./assets/')) return clean;
  if (clean.startsWith('/assets/')) return `.${clean}`;
  if (clean.startsWith('assets/')) return `./${clean}`;
  return clean;
}

export function getSpriteAnchor(canonicalPath: string): SpriteAnchorEntry {
  const key = normalizeAnchorKey(canonicalPath);
  return table[key] ?? DEFAULT_ANCHOR;
}

export function getAnchorCatalogCount(): number {
  return Object.keys(table).length;
}

export function listAnchorKeys(): string[] {
  return Object.keys(table);
}

export interface SpritePlacementResult {
  /** Image rendered dimensions in stage logical pixels */
  drawWidth: number;
  drawHeight: number;
  /** Top-left corner to draw the unflipped image so its feet land on `(groundX, groundY)` */
  topLeftX: number;
  topLeftY: number;
  /** Exact PixiJS anchor `(0..1, 0..1)` placing sprite pivot directly at feet contact point */
  pixiFeetAnchorX: number;
  pixiFeetAnchorY: number;
  /** World-space optical center (torso core) for hit bursts, status icons & capture vortex */
  opticalX: number;
  opticalY: number;
  /** World-space optical head crown center for pixel-accurate floating nameplates */
  headX: number;
  headTopY: number;
  /** Proportional ground contact shadow radii */
  shadowRx: number;
  shadowRy: number;
}

/**
 * Compute normalized draw dimensions so sprites with large transparent padding stay
 * visually balanced next to full-bleed sprites.
 */
export function computeNormalizedDisplaySize(
  anchor: SpriteAnchorEntry,
  targetVisibleHeight: number,
  maxCanvasHeight = targetVisibleHeight * 1.45,
): { drawWidth: number; drawHeight: number } {
  const ratio = Math.max(0.45, Math.min(1.0, anchor.visibleHeightRatio));
  const rawCanvasH = targetVisibleHeight / ratio;
  const drawHeight = Math.min(maxCanvasHeight, Math.max(targetVisibleHeight * 0.85, rawCanvasH));
  const aspect = anchor.width / Math.max(1, anchor.height);
  return {
    drawWidth: drawHeight * aspect,
    drawHeight,
  };
}

/**
 * Resolve exact world-space coordinates for a sprite standing on `(groundX, groundY)`.
 * Handles horizontal mirroring (`flipX`) automatically for optical center & feet X.
 */
export function resolveSpritePlacement(
  canonicalPath: string,
  groundX: number,
  groundY: number,
  targetVisibleHeight: number,
  flipX = false,
): SpritePlacementResult {
  const anchor = getSpriteAnchor(canonicalPath);
  const { drawWidth, drawHeight } = computeNormalizedDisplaySize(anchor, targetVisibleHeight);

  const rawHead = anchor.headAnchor ?? { x: anchor.opticalCenter.x, y: anchor.bbox.y };
  const effFeetX = flipX ? 1 - anchor.feetAnchor.x : anchor.feetAnchor.x;
  const effOptX = flipX ? 1 - anchor.opticalCenter.x : anchor.opticalCenter.x;
  const effHeadX = flipX ? 1 - rawHead.x : rawHead.x;

  const topLeftX = groundX - effFeetX * drawWidth;
  const topLeftY = groundY - anchor.feetAnchor.y * drawHeight;

  const opticalX = topLeftX + effOptX * drawWidth;
  const opticalY = topLeftY + anchor.opticalCenter.y * drawHeight;
  const headX = topLeftX + effHeadX * drawWidth;
  const headTopY = topLeftY + rawHead.y * drawHeight;

  const shadowRx = Math.max(18, (anchor.groundContactWidth * drawWidth) * 0.56);
  const shadowRy = Math.max(6, shadowRx * 0.25);

  return {
    drawWidth,
    drawHeight,
    topLeftX,
    topLeftY,
    pixiFeetAnchorX: anchor.feetAnchor.x,
    pixiFeetAnchorY: anchor.feetAnchor.y,
    opticalX,
    opticalY,
    headX,
    headTopY,
    shadowRx,
    shadowRy,
  };
}
