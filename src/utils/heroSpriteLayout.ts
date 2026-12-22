import { getSpriteAnchor, listAnchorKeys, normalizeAnchorKey } from '../v2/runtime/spriteAnchors.ts';

const ANCHOR_KEY_SET = new Set(listAnchorKeys());

/**
 * Exact pixel-measured feet anchors for V2 full-body onboarding portraits
 * (`480x480` RGBA, shoe sole bottom at y = 462/480 = 0.9625) that are outside
 * the battle/overworld `spriteAnchors.json` scan table.
 */
const FALLBACK_FEET_ANCHORS: Readonly<Record<string, { x: number; y: number }>> = {
  './assets/v2/onboarding/trainer_boy_v2.png': { x: 0.5, y: 0.9625 },
  './assets/v2/onboarding/trainer_girl_v2.png': { x: 0.5, y: 0.9625 },
};

export interface HeroDrawRect {
  dx: number;
  dy: number;
  drawW: number;
  drawH: number;
  feetAnchorX: number;
  feetAnchorY: number;
}

/**
 * Compute aspect-ratio-preserving draw rect anchored at `(0, 0)` foot contact point
 * for `ctx.drawImage(img, dx, dy, drawW, drawH)` after `ctx.translate(groundX, groundY)`.
 *
 * Works identically for tight-cropped vertical V2 walk frames (`156..189 x 340`),
 * square V2 portraits (`480 x 480`), and square legacy costume sprites (`320 x 320`),
 * preventing horizontal stretching while landing shoes squarely on the ground shadow.
 */
export function computeHeroDrawRect(
  canonicalSrc: string,
  naturalWidth: number,
  naturalHeight: number,
  drawH: number,
): HeroDrawRect {
  const key = normalizeAnchorKey(canonicalSrc);
  const anchor = ANCHOR_KEY_SET.has(key) ? getSpriteAnchor(key) : null;
  const fallbackFeet = FALLBACK_FEET_ANCHORS[key];
  const feetAnchorX = anchor?.feetAnchor.x ?? fallbackFeet?.x ?? 0.5;
  const feetAnchorY = anchor?.feetAnchor.y ?? fallbackFeet?.y ?? 305 / 320;
  const aspect =
    naturalWidth > 0 && naturalHeight > 0
      ? naturalWidth / naturalHeight
      : anchor
        ? anchor.width / Math.max(1, anchor.height)
        : 1;
  const drawW = drawH * aspect;
  return {
    dx: -drawW * feetAnchorX,
    dy: -drawH * feetAnchorY,
    drawW,
    drawH,
    feetAnchorX,
    feetAnchorY,
  };
}
