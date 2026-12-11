/**
 * Optical-Aligned Sprite Display for 1.4 Post-Battle / EV / Defeat Showcases.
 *
 * Uses the offline-scanned `spriteAnchors.json` catalog so every creature stands
 * flush on its spotlight pedestal with balanced visual scale and proportional shadow.
 */

import React from 'react';
import { assetUrl } from '../../utils/assetUrl.ts';
import { computeNormalizedDisplaySize, getSpriteAnchor } from '../runtime/spriteAnchors.ts';

export interface OpticalSpriteProps {
  canonicalPath: string;
  alt: string;
  targetHeight?: number;
  maxCanvasHeight?: number;
  flipX?: boolean;
  className?: string;
}

export const OpticalSprite: React.FC<OpticalSpriteProps> = ({
  canonicalPath,
  alt,
  targetHeight = 164,
  maxCanvasHeight,
  flipX = false,
  className = '',
}) => {
  const anchor = getSpriteAnchor(canonicalPath);
  const { drawWidth, drawHeight } = computeNormalizedDisplaySize(
    anchor,
    targetHeight,
    maxCanvasHeight ?? targetHeight * 1.42,
  );
  const feetXRatio = flipX ? 1 - anchor.feetAnchor.x : anchor.feetAnchor.x;
  const offsetX = Math.round((0.5 - feetXRatio) * drawWidth);
  const offsetY = Math.round((anchor.feetAnchor.y - 1) * drawHeight);
  const shadowW = Math.max(54, Math.round(drawWidth * Math.max(0.36, anchor.groundContactWidth) * 1.12));
  const shadowH = Math.max(14, Math.round(shadowW * 0.22));

  return (
    <div
      className={`v2-pb-optical-slot${className ? ` ${className}` : ''}`}
      style={{
        width: Math.max(targetHeight + 24, Math.round(drawWidth)),
        height: Math.max(targetHeight + 18, Math.round(drawHeight * 0.96)),
      }}
    >
      <div
        className="v2-pb-optical-shadow"
        style={{ width: shadowW, height: shadowH }}
        aria-hidden="true"
      />
      <img
        src={assetUrl(canonicalPath)}
        alt={alt}
        draggable={false}
        className="v2-pb-optical-img"
        style={{
          width: Math.round(drawWidth),
          height: Math.round(drawHeight),
          transform: `translate(${offsetX}px, ${-offsetY}px)${flipX ? ' scaleX(-1)' : ''}`,
        }}
      />
    </div>
  );
};
