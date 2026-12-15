/**
 * Authentic 1–5 Quality Crown Strip for V2 Battle & Post-Battle HUDs.
 *
 * Matches the original 《少年精灵王》 crown silhouette (1–4 burnished-gold crowns +
 * 5th prismatic rainbow crown when quality >= 5 or shiny) without importing V1 UI modules.
 */

import React, { useId } from 'react';

export interface CrownStripV2Props {
  quality: number;
  isShiny?: boolean;
  max?: number;
  size?: number;
  showEmpty?: boolean;
  className?: string;
}

export const CrownStripV2: React.FC<CrownStripV2Props> = ({
  quality,
  isShiny = false,
  max = 5,
  size = 18,
  showEmpty = false,
  className = '',
}) => {
  const uid = useId();
  const hasRainbow = quality >= 5 || isShiny;
  const filledCount = hasRainbow
    ? Math.max(5, Math.min(max, Math.round(quality)))
    : Math.max(1, Math.min(max, Math.round(quality)));
  const totalSlots = showEmpty ? max : filledCount;

  return (
    <span
      className={className || undefined}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}
      aria-label={hasRainbow ? `${filledCount}品 异色` : `${filledCount}品`}
      data-v2-crown-strip={filledCount}
    >
      {Array.from({ length: totalSlots }, (_, i) => {
        const filled = i < filledCount;
        const isFifthRainbow = i === 4 && hasRainbow;
        const goldId = `${uid}_g_${i}`;
        const rainbowId = `${uid}_r_${i}`;
        return (
          <svg
            key={i}
            width={size}
            height={size}
            viewBox="0 0 22 18"
            aria-hidden="true"
            data-v2-crown-kind={isFifthRainbow ? 'rainbow' : filled ? 'gold' : 'empty'}
          >
            <defs>
              <linearGradient id={goldId} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFF6A8" />
                <stop offset="48%" stopColor="#FFD34F" />
                <stop offset="100%" stopColor="#D67C0E" />
              </linearGradient>
              <linearGradient id={rainbowId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FF5EC4" />
                <stop offset="38%" stopColor="#4CE8FF" />
                <stop offset="72%" stopColor="#7BFF75" />
                <stop offset="100%" stopColor="#FFE14D" />
              </linearGradient>
            </defs>
            <path
              d="M2 15L1 5L6.5 9.5L11 2.5L15.5 9.5L21 5L20 15H2Z"
              fill={!filled ? '#361A12' : isFifthRainbow ? `url(#${rainbowId})` : `url(#${goldId})`}
              stroke="#1B0904"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            {filled && (
              <circle
                cx="11"
                cy="11.5"
                r="1.4"
                fill={isFifthRainbow ? '#FFFFFF' : '#FFF8D6'}
              />
            )}
          </svg>
        );
      })}
    </span>
  );
};
