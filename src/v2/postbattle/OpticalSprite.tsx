/**
 * Shared Configurable Hand-Painted V2 UI Primitives:
 * - `OpticalSprite`: Alpha-scanned (`spriteAnchors.json`) pedestal-grounded creature showcase
 * - `ElementOrbBadge`: Hand-painted gemstone orb (`el_orb_*.png`) with optically centered bold element kanji
 * - `ActionPlateButton`: Bespoke symmetrical chamfered CTA plaque (`btn_plate_*.png`) with big bold game typography
 * - `SculptedRibbon`: True 3-Slice adaptive brushed-gold stat ribbon (`ribbon_cap_l` + `ribbon_mid` + `ribbon_slope` + `ribbon_rail`)
 *   whose gold blade automatically sizes tightly around its label with zero distortion or dead space
 */

import React from 'react';
import type { ElementType } from '../../data/types.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { computeNormalizedDisplaySize, getSpriteAnchor } from '../runtime/spriteAnchors.ts';
import { resolveOrbFamily } from './postBattleTypes.ts';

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

export interface ElementOrbBadgeProps {
  element: ElementType;
  size?: number;
  className?: string;
}

export const ElementOrbBadge: React.FC<ElementOrbBadgeProps> = ({
  element,
  size = 32,
  className = '',
}) => {
  const family = resolveOrbFamily(element);
  const shortChar = element.length <= 1 ? element : element.slice(0, 1);
  const fontSize = Math.max(12, Math.round(size * 0.52));

  return (
    <span
      className={`v2-pb-el-badge${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      aria-label={`${element}属性`}
    >
      <img
        src={assetUrl(`./assets/v2/battle/el_orb_${family}.png`)}
        alt=""
        className="v2-pb-el-badge-img"
        aria-hidden="true"
      />
      <span className="v2-pb-el-badge-char" style={{ fontSize }}>
        {shortChar}
      </span>
    </span>
  );
};

export type ActionPlateTone = 'gold' | 'crimson' | 'sapphire' | 'bronze';

const PLATE_ASSET_BY_TONE: Record<ActionPlateTone, string> = {
  gold: './assets/v2/postbattle/btn_plate_gold.png',
  crimson: './assets/v2/postbattle/btn_plate_crimson.png',
  sapphire: './assets/v2/postbattle/btn_plate_sapphire.png',
  bronze: './assets/v2/postbattle/btn_plate_bronze.png',
};

export interface ActionPlateButtonProps {
  tone: ActionPlateTone;
  label: string;
  iconPath?: string;
  size?: 'md' | 'sm';
  disabled?: boolean;
  className?: string;
  dataAttrs?: Record<string, string>;
  onClick: () => void;
}

export const ActionPlateButton: React.FC<ActionPlateButtonProps> = ({
  tone,
  label,
  iconPath,
  size = 'md',
  disabled = false,
  className = '',
  dataAttrs,
  onClick,
}) => (
  <button
    type="button"
    disabled={disabled}
    className={`v2-pb-plate-btn v2-pb-plate-btn--${tone}${size === 'sm' ? ' v2-pb-plate-btn--sm' : ''}${className ? ` ${className}` : ''}`}
    onClick={onClick}
    {...dataAttrs}
  >
    <img
      src={assetUrl(PLATE_ASSET_BY_TONE[tone])}
      alt=""
      className="v2-pb-plate-btn-bg"
      aria-hidden="true"
    />
    <span className="v2-pb-plate-btn-content">
      {iconPath && (
        <img
          src={assetUrl(iconPath)}
          alt=""
          className="v2-pb-plate-btn-icon"
          aria-hidden="true"
        />
      )}
      <span className="v2-pb-plate-btn-label">{label}</span>
    </span>
  </button>
);

export interface SculptedRibbonProps {
  label: string;
  bladeMinWidth?: number;
  variant?: 'stat' | 'ev';
  className?: string;
  dataAttrs?: Record<string, string>;
  children: React.ReactNode;
}

export const SculptedRibbon: React.FC<SculptedRibbonProps> = ({
  label,
  bladeMinWidth = 114,
  variant = 'stat',
  className = '',
  dataAttrs,
  children,
}) => (
  <div
    className={`v2-pb-r3-row v2-pb-r3-row--${variant}${className ? ` ${className}` : ''}`}
    {...dataAttrs}
  >
    <div className="v2-pb-r3-blade" style={{ minWidth: bladeMinWidth }}>
      <div className="v2-pb-r3-blade-art" aria-hidden="true">
        <img
          src={assetUrl('./assets/v2/postbattle/ribbon_cap_l.png')}
          alt=""
          className="v2-pb-r3-cap"
        />
        <img
          src={assetUrl('./assets/v2/postbattle/ribbon_mid.png')}
          alt=""
          className="v2-pb-r3-mid"
        />
        <img
          src={assetUrl('./assets/v2/postbattle/ribbon_slope.png')}
          alt=""
          className="v2-pb-r3-slope"
        />
      </div>
      <span className="v2-pb-r3-label">{label}</span>
    </div>

    <div className="v2-pb-r3-tail">
      <img
        src={assetUrl('./assets/v2/postbattle/ribbon_rail.png')}
        alt=""
        className="v2-pb-r3-rail"
        aria-hidden="true"
      />
      <div className="v2-pb-r3-content">{children}</div>
    </div>
  </div>
);
