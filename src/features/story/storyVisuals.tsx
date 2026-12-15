import { HARBOR_SCENE } from '../../data/scenery.ts';
import React, { useEffect, useState } from 'react';
import type { StoryArc, StoryDialogueLine, StoryEpisode } from '../../../shared/protocol.ts';
import type { MapId } from '../../data/types.ts';
import { ITEMS, MAPS } from '../../data/world.ts';
import { SPECIES } from '../../data/sprites.ts';
import { ItemSpriteIcon } from '../../components/FlashChrome.tsx';
import { SpriteBallIcon } from '../../components/Icons.tsx';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';

/** Verified Sunny Ghibli bespoke story illustrations in `public/assets/maps/`. */
export const STORY_PROLOGUE_ART = './assets/maps/story_prologue_ghibli.jpg' as const;
export const STORY_CH1_ART = './assets/maps/story_ch1_gymtour_ghibli.jpg' as const;

/** Verified per-chapter hero banner art (all paths verified in `public/assets/maps/`). */
const CHAPTER_BANNER_PATHS: Record<number, string> = {
  0: STORY_PROLOGUE_ART,
  1: STORY_CH1_ART,
  2: './assets/maps/map_eco_ice.jpg',
  3: './assets/maps/map_eco_bamboo.jpg',
  4: './assets/maps/map_chunlei.jpg',
  5: './assets/maps/battle_pvp_arena_ghibli.jpg',
  6: './assets/maps/map_gym_steel.jpg',
  7: './assets/maps/map_shenshou.jpg',
  8: './assets/maps/map_lanxing.jpg',
  9: HARBOR_SCENE,
};

export interface ArcPalette {
  label: string;
  bg: string;
  border: string;
  text: string;
  dot: string;
  ring: string;
}

/** Warm, high-contrast Sunny Ghibli faction palettes (readable on cream parchment & cedar wood). */
export const ARC_PALETTES: Record<StoryArc, ArcPalette> = {
  光照会: {
    label: '光照会',
    bg: 'linear-gradient(180deg, #FFE88E 0%, #E89D24 100%)',
    border: '#9C550A',
    text: '#2B1203',
    dot: '#F59E0B',
    ring: '#D97706',
  },
  极英团: {
    label: '极英团',
    bg: 'linear-gradient(180deg, #E8C7FF 0%, #9E5ED6 100%)',
    border: '#5E248C',
    text: '#260B3B',
    dot: '#A855F7',
    ring: '#7E22CE',
  },
  传说: {
    label: '传说',
    bg: 'linear-gradient(180deg, #BAEFFF 0%, #3CA2E8 100%)',
    border: '#0E5A94',
    text: '#092B4A',
    dot: '#38BDF8',
    ring: '#0284C7',
  },
};

export const BADGE_COLORS: Record<string, { fill: string; rim: string; gem: string }> = {
  胜利勋章: { fill: '#F59E0B', rim: '#FEF08A', gem: '#FFFBEB' },
  烈焰勋章: { fill: '#DC2626', rim: '#FCA5A5', gem: '#FEF08A' },
  大地勋章: { fill: '#B45309', rim: '#FCD34D', gem: '#FDE68A' },
  森林勋章: { fill: '#16A34A', rim: '#86EFAC', gem: '#ECFCCB' },
  钢烈勋章: { fill: '#475569', rim: '#CBD5E1', gem: '#E0F2FE' },
  天雷勋章: { fill: '#EAB308', rim: '#FEF9C3', gem: '#FFFFFF' },
  海浪勋章: { fill: '#0284C7', rim: '#7DD3FC', gem: '#E0F2FE' },
  飓风勋章: { fill: '#0D9488', rim: '#99F6E4', gem: '#F0FDFA' },
  斗士勋章: { fill: '#C2410C', rim: '#FDBA74', gem: '#FFEDD5' },
  虫群勋章: { fill: '#65A30D', rim: '#BEF264', gem: '#F7FEE7' },
  冰雪勋章: { fill: '#06B6D4', rim: '#A5F3FC', gem: '#ECFEFF' },
  毒雾勋章: { fill: '#7E22CE', rim: '#D8B4FE', gem: '#F5D0FE' },
  异能勋章: { fill: '#9333EA', rim: '#F0ABFC', gem: '#FAE8FF' },
  怒炎勋章: { fill: '#B91C1C', rim: '#FDE047', gem: '#FEF2F2' },
  飞鹰勋章: { fill: '#0369A1', rim: '#BAE6FD', gem: '#FEF08A' },
  丛林勋章: { fill: '#15803D', rim: '#BBF7D0', gem: '#FEF08A' },
  冰霜勋章: { fill: '#0891B2', rim: '#CFFAFE', gem: '#FFFFFF' },
  波浪勋章: { fill: '#1D4ED8', rim: '#93C5FD', gem: '#DBEAFE' },
  怒雷勋章: { fill: '#CA8A04', rim: '#FDE047', gem: '#FEF9C3' },
  金钢勋章: { fill: '#64748B', rim: '#FDE68A', gem: '#F8FAFC' },
  邪恶勋章: { fill: '#581C87', rim: '#C084FC', gem: '#F43F5E' },
  鬼怪勋章: { fill: '#4C1D95', rim: '#A78BFA', gem: '#38BDF8' },
  地怪勋章: { fill: '#6D28D9', rim: '#FCD34D', gem: '#FDE68A' },
  龙怪勋章: { fill: '#991B1B', rim: '#FBBF24', gem: '#FDE68A' },
};

/** Resolve chapter hero painting canonical path (`./assets/maps/...`). */
export function getChapterBannerImage(chapter: number): string {
  return CHAPTER_BANNER_PATHS[chapter] ?? (chapter <= 0 ? STORY_PROLOGUE_ART : STORY_CH1_ART);
}

/** Resolve bespoke fallback Ghibli painting for any chapter. */
export function getEpisodeBackdropFallback(chapter: number): string {
  return chapter <= 0 ? STORY_PROLOGUE_ART : STORY_CH1_ART;
}

/**
 * Resolve full-bleed theatrical backdrop canonical path for an episode:
 * - Chapter 0 (序幕): `story_prologue_ghibli.jpg`
 * - Chapter 1 (第1章): `story_ch1_gymtour_ghibli.jpg`
 * - Other chapters: matching `MAPS[mapId].bgImage`, falling back to `story_ch1_gymtour_ghibli.jpg`
 */
export function getEpisodeBackdropImage(
  episode: Pick<StoryEpisode, 'chapter' | 'mapId'>,
): string {
  if (episode.chapter === 0) return STORY_PROLOGUE_ART;
  if (episode.chapter === 1) return STORY_CH1_ART;
  if (episode.mapId && MAPS[episode.mapId]?.bgImage) {
    return MAPS[episode.mapId].bgImage;
  }
  return getChapterBannerImage(episode.chapter);
}

/** Kid-friendly episode number label (e.g., `第 1 集`). */
export function formatEpisodeNumberLabel(episode: Pick<StoryEpisode, 'seq'>): string {
  return `第 ${episode.seq} 集`;
}

/** Hand-painted mini SVG glyphs used across the Story Theater (zero OS emoji). */
export type StoryGlyphName =
  | 'play'
  | 'pause'
  | 'auto'
  | 'skip'
  | 'lock'
  | 'eye'
  | 'replay'
  | 'pin'
  | 'gift'
  | 'scroll'
  | 'caretRight';

export const StoryGlyph: React.FC<{
  name: StoryGlyphName;
  size?: number;
  color?: string;
}> = ({ name, size = 16, color }) => {
  const ink = '#1E0B03';
  const fill = color ?? 'currentColor';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' }}
    >
      {name === 'play' && (
        <polygon
          points="6.5,4.5 19.5,12 6.5,19.5"
          fill={fill}
          stroke={ink}
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
      )}
      {name === 'caretRight' && (
        <polygon
          points="7,4.5 18.5,12 7,19.5"
          fill={color ?? '#F59E0B'}
          stroke={ink}
          strokeWidth="2.3"
          strokeLinejoin="round"
        />
      )}
      {name === 'pause' && (
        <>
          <rect x="6" y="4.5" width="4.5" height="15" rx="1.4" fill={fill} stroke={ink} strokeWidth="1.9" />
          <rect x="13.5" y="4.5" width="4.5" height="15" rx="1.4" fill={fill} stroke={ink} strokeWidth="1.9" />
        </>
      )}
      {name === 'auto' && (
        <>
          <circle cx="12" cy="12" r="8.5" fill="none" stroke={fill} strokeWidth="2.4" />
          <polygon points="10,8.2 16.2,12 10,15.8" fill={fill} />
        </>
      )}
      {name === 'skip' && (
        <>
          <polygon points="4.5,5.5 12.8,12 4.5,18.5" fill={fill} stroke={ink} strokeWidth="1.8" strokeLinejoin="round" />
          <polygon points="12.2,5.5 20.5,12 12.2,18.5" fill={fill} stroke={ink} strokeWidth="1.8" strokeLinejoin="round" />
        </>
      )}
      {name === 'lock' && (
        <>
          <path d="M7.5 11V8.2A4.5 4.5 0 0 1 16.5 8.2V11" fill="none" stroke={fill} strokeWidth="2.4" strokeLinecap="round" />
          <rect x="5" y="10.5" width="14" height="10" rx="2.6" fill={fill} stroke={ink} strokeWidth="1.9" />
          <circle cx="12" cy="15.4" r="1.5" fill={ink} />
        </>
      )}
      {name === 'eye' && (
        <>
          <path
            d="M2.5 12C5.2 7.5 8.6 5.5 12 5.5C15.4 5.5 18.8 7.5 21.5 12C18.8 16.5 15.4 18.5 12 18.5C8.6 18.5 5.2 16.5 2.5 12Z"
            fill={color ?? '#FFF9E8'}
            stroke={ink}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="3.4" fill="#1E88E5" stroke={ink} strokeWidth="1.8" />
          <circle cx="11" cy="10.8" r="1.1" fill="#FFFFFF" />
        </>
      )}
      {name === 'replay' && (
        <>
          <path
            d="M6.2 8.2A7.2 7.2 0 1 1 5.6 15.5"
            fill="none"
            stroke={fill}
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <polygon points="3.5,4.5 9.8,7.4 4.5,11" fill={fill} />
        </>
      )}
      {name === 'pin' && (
        <>
          <path
            d="M12 2.8C7.8 2.8 4.8 5.8 4.8 9.9C4.8 14.8 12 21.2 12 21.2C12 21.2 19.2 14.8 19.2 9.9C19.2 5.8 16.2 2.8 12 2.8Z"
            fill={color ?? '#FFD24D'}
            stroke={ink}
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="9.8" r="2.8" fill="#FFFDF4" stroke={ink} strokeWidth="1.6" />
        </>
      )}
      {name === 'gift' && (
        <>
          <rect x="4" y="9.5" width="16" height="11" rx="2" fill={color ?? '#FFD34F'} stroke={ink} strokeWidth="2" />
          <rect x="3" y="6.8" width="18" height="4" rx="1.2" fill="#FF7B42" stroke={ink} strokeWidth="1.9" />
          <rect x="10.4" y="6.8" width="3.2" height="13.7" fill="#E53935" stroke={ink} strokeWidth="1.4" />
          <path d="M12 6.8C9.2 6.8 7.2 5 8 3.6C8.8 2.4 11 3.6 12 6.8ZM12 6.8C14.8 6.8 16.8 5 16 3.6C15.2 2.4 13 3.6 12 6.8Z" fill="#FFE885" stroke={ink} strokeWidth="1.7" />
        </>
      )}
      {name === 'scroll' && (
        <>
          <rect x="5" y="4" width="14" height="16" rx="3" fill={color ?? '#FFF6D8'} stroke={ink} strokeWidth="2.1" />
          <line x1="8.5" y1="9" x2="15.5" y2="9" stroke="#8C4B16" strokeWidth="2" strokeLinecap="round" />
          <line x1="8.5" y1="12.5" x2="15.5" y2="12.5" stroke="#8C4B16" strokeWidth="2" strokeLinecap="round" />
          <line x1="8.5" y1="16" x2="13" y2="16" stroke="#8C4B16" strokeWidth="2" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
};

/**
 * Classic storybook mouse click-to-continue indicator with glowing orange-red
 * left-button pulse (matches the iconic bottom-right dialogue continue prompt).
 */
export const StoryMousePrompt: React.FC<{
  active?: boolean;
  size?: number;
}> = ({ active = true, size = 28 }) => {
  const uid = React.useId().replace(/:/g, '');
  const bodyGradId = `storyMouseBody_${uid}`;
  const btnGradId = `storyMouseBtn_${uid}`;
  return (
    <svg
      width={size}
      height={Math.round(size * 1.18)}
      viewBox="0 0 28 33"
      aria-hidden="true"
      className={`story-gh-mouse-svg${active ? ' story-gh-mouse-svg--active' : ''}`}
      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' }}
    >
      <defs>
        <linearGradient id={bodyGradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F5FCFF" />
          <stop offset="56%" stopColor="#CBE8F7" />
          <stop offset="100%" stopColor="#8DBEDB" />
        </linearGradient>
        <linearGradient id={btnGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FF9642" />
          <stop offset="55%" stopColor="#F24B1D" />
          <stop offset="100%" stopColor="#C4250B" />
        </linearGradient>
      </defs>
      {/* Crisp mouse shell */}
      <rect
        x="3.5"
        y="3"
        width="21"
        height="27"
        rx="10.5"
        fill={`url(#${bodyGradId})`}
        stroke="#1E0B03"
        strokeWidth="2.4"
      />
      {/* Animated glowing left click button */}
      <path
        d="M14 4.2 H13.5 C8.5 4.2 4.7 8 4.7 13 V14.6 H14 Z"
        fill={active ? `url(#${btnGradId})` : '#E2B488'}
        className={active ? 'story-gh-mouse-lmb' : undefined}
      />
      {/* Top gloss sheen on right side */}
      <path
        d="M16.5 7.4 C19.4 7.8 21.4 10 21.6 12.8"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.7"
        strokeLinecap="round"
        opacity="0.82"
      />
      {/* Divider lines */}
      <line x1="14" y1="3.4" x2="14" y2="14.8" stroke="#1E0B03" strokeWidth="2" />
      <line x1="4.2" y1="14.8" x2="23.8" y2="14.8" stroke="#1E0B03" strokeWidth="2" />
      {/* Tiny scroll wheel bead */}
      <rect
        x="12.6"
        y="8.2"
        width="2.8"
        height="4.8"
        rx="1.4"
        fill="#FFF7D4"
        stroke="#1E0B03"
        strokeWidth="1.2"
      />
      {/* Soft highlight specular on lower body */}
      <ellipse cx="10.2" cy="22.8" rx="2.6" ry="3.8" fill="#FFFFFF" opacity="0.45" />
    </svg>
  );
};

/** Pure SVG four-point golden sparkle star used in celebration headers & particles. */
export const StorySparkleStar: React.FC<{
  size?: number;
  fill?: string;
  stroke?: string;
}> = ({ size = 18, fill = '#FFE97A', stroke = '#6E2A06' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    aria-hidden="true"
    style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle' }}
  >
    <path
      d="M12 1.8 L14.7 9.3 L22.2 12 L14.7 14.7 L12 22.2 L9.3 14.7 L1.8 12 L9.3 9.3 Z"
      fill={fill}
      stroke={stroke}
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <circle cx="12" cy="12" r="2.2" fill="#FFFDF4" />
  </svg>
);

/** Pure SVG hand-painted badge ribbon emblem (zero native OS emoji). */
export const StoryBadgeMedal: React.FC<{
  badgeName: string;
  earned?: boolean;
  size?: number;
}> = ({ badgeName, earned = true, size = 18 }) => {
  const palette = BADGE_COLORS[badgeName] ?? {
    fill: '#D97706',
    rim: '#FDE68A',
    gem: '#FFFBEB',
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{
        flexShrink: 0,
        display: 'inline-block',
        opacity: earned ? 1 : 0.48,
        filter: earned ? 'drop-shadow(0 1.5px 1.5px rgba(30, 11, 3, 0.35))' : undefined,
      }}
    >
      <path d="M8 14 L5.5 22 L10 19.8 L12 22.5 L12 14 Z" fill={earned ? '#C8281E' : '#7C6C5E'} stroke="#1E0B03" strokeWidth="1" strokeLinejoin="round" />
      <path d="M16 14 L18.5 22 L14 19.8 L12 22.5 L12 14 Z" fill={earned ? '#A31B12' : '#65574B'} stroke="#1E0B03" strokeWidth="1" strokeLinejoin="round" />
      <polygon
        points="12,1.8 14.9,5.2 19.2,5.6 17.8,9.8 20,13.6 15.8,15 12,18.2 8.2,15 4,13.6 6.2,9.8 4.8,5.6 9.1,5.2"
        fill={earned ? palette.fill : '#948271'}
        stroke="#1E0B03"
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <circle
        cx="12"
        cy="10"
        r="4.3"
        fill={earned ? palette.rim : '#B8A796'}
        stroke="#1E0B03"
        strokeWidth="1.2"
      />
      <polygon points="12,7.1 14.6,11.7 9.4,11.7" fill={earned ? palette.gem : '#E2D6C8'} />
    </svg>
  );
};

export const MOOD_META: Record<
  NonNullable<StoryDialogueLine['mood']>,
  { label: string; bg: string; color: string; border: string }
> = {
  normal: { label: '平静', bg: '#F3E3BE', color: '#4A260A', border: '#8C5824' },
  happy: { label: '开心', bg: '#4FB818', color: '#FFFFFF', border: '#1E0B03' },
  excited: { label: '热血', bg: '#E66A12', color: '#FFFDF2', border: '#1E0B03' },
  serious: { label: '认真', bg: '#5B3FA6', color: '#FFFDF8', border: '#1E0B03' },
  shock: { label: '惊讶', bg: '#D62D24', color: '#FFF9F5', border: '#1E0B03' },
};

/** Crisp kid-readable mood badge beside the speaker nameplate (min 12.5px, zero emoji). */
export const StoryMoodChip: React.FC<{
  mood?: StoryDialogueLine['mood'];
}> = ({ mood }) => {
  if (!mood || mood === 'normal') return null;
  const info = MOOD_META[mood];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '3px 10px',
        fontSize: 12.5,
        fontWeight: 900,
        lineHeight: 1.15,
        color: info.color,
        background: info.bg,
        border: `2px solid ${info.border}`,
        borderRadius: 999,
        boxShadow: '0 2px 0 #1E0B03',
        whiteSpace: 'nowrap',
      }}
    >
      <svg width={12} height={12} viewBox="0 0 16 16" aria-hidden="true">
        {mood === 'happy' && (
          <path
            d="M8 1.5 L9.8 6.2 L14.5 8 L9.8 9.8 L8 14.5 L6.2 9.8 L1.5 8 L6.2 6.2 Z"
            fill={info.color}
          />
        )}
        {mood === 'excited' && (
          <polygon points="8,1 10.5,6 15,6.5 11.5,10 12.5,15 8,12.2 3.5,15 4.5,10 1,6.5 5.5,6" fill={info.color} />
        )}
        {mood === 'serious' && (
          <>
            <rect x="2" y="4" width="12" height="2.6" rx="1.1" fill={info.color} />
            <rect x="4" y="9.5" width="8" height="2.6" rx="1.1" fill={info.color} />
          </>
        )}
        {mood === 'shock' && (
          <>
            <rect x="6.5" y="1.4" width="3" height="8.6" rx="1.3" fill={info.color} />
            <circle cx="8" cy="13.2" r="1.7" fill={info.color} />
          </>
        )}
      </svg>
      <span>{info.label}</span>
    </span>
  );
};

/**
 * Illustrated warm Sunny Ghibli brass crest medallion for canonical NPCs
 * without a dedicated PNG portrait file (solid engraved rings, zero broken images).
 */
export const StoryGuestMedallion: React.FC<{
  speaker: string;
  arc: StoryArc;
  size?: number;
}> = ({ speaker, arc, size = 148 }) => {
  const palette = ARC_PALETTES[arc];
  const glyph = speaker.trim().slice(0, 1) || '客';
  const crestBg =
    arc === '极英团'
      ? 'radial-gradient(circle at 36% 28%, #8849BD 0%, #4E2278 64%, #2B1045 100%)'
      : arc === '传说'
        ? 'radial-gradient(circle at 36% 28%, #3B9CE0 0%, #1B5A96 64%, #0E3259 100%)'
        : 'radial-gradient(circle at 36% 28%, #B56224 0%, #703512 64%, #3E1A07 100%)';

  return (
    <div
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: crestBg,
        border: '3.5px solid #1E0B03',
        boxShadow:
          'inset 0 0 0 3.5px #F8D36A, inset 0 0 0 6px rgba(30, 11, 3, 0.45), 0 6px 0 #1E0B03, 0 14px 26px rgba(24, 10, 3, 0.44)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        flexShrink: 0,
      }}
    >
      <svg
        width={size - 20}
        height={size - 20}
        viewBox="0 0 100 100"
        style={{ position: 'absolute', pointerEvents: 'none', opacity: 0.42 }}
      >
        <circle cx="50" cy="50" r="44" fill="none" stroke="#FFF3B8" strokeWidth="2.2" />
        <polygon points="50,6 56,18 44,18" fill="#FFE885" />
        <polygon points="50,94 56,82 44,82" fill="#FFE885" />
        <polygon points="6,50 18,56 18,44" fill="#FFE885" />
        <polygon points="94,50 82,56 82,44" fill="#FFE885" />
      </svg>
      <span
        style={{
          fontSize: Math.round(size * 0.4),
          fontWeight: 900,
          lineHeight: 1,
          color: '#FFFDF2',
          WebkitTextStroke: '4px #1E0B03',
          paintOrder: 'stroke fill',
          textShadow: '0 3px 0 #1E0B03',
          position: 'relative',
          zIndex: 1,
        }}
      >
        {glyph}
      </span>
      <span
        style={{
          marginTop: 6,
          padding: '2px 10px',
          fontSize: Math.max(12, Math.round(size * 0.1)),
          fontWeight: 900,
          color: '#2B1203',
          background: 'linear-gradient(180deg, #FFF8DE 0%, #F5D88A 100%)',
          border: `1.8px solid ${palette.border}`,
          borderRadius: 999,
          boxShadow: '0 2px 0 #1E0B03',
          maxWidth: size - 18,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          position: 'relative',
          zIndex: 1,
        }}
      >
        {speaker}
      </span>
    </div>
  );
};

/** Crisp sprite PNG thumbnail with mirror fallback & SpriteBall fallback (never broken <img>). */
export const StorySpriteThumb: React.FC<{
  speciesId: string;
  size?: number;
  isShiny?: boolean;
}> = ({ speciesId, size = 36, isShiny = false }) => {
  const [failed, setFailed] = useState(false);
  const def = SPECIES[speciesId];
  const label = def?.name ?? speciesId;

  useEffect(() => {
    setFailed(false);
  }, [speciesId]);

  if (failed) {
    return <SpriteBallIcon size={Math.round(size * 0.82)} />;
  }

  return (
    <img
      src={assetUrl(`./assets/sprites/${speciesId}.png`)}
      alt={label}
      width={size}
      height={size}
      draggable={false}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        setFailed(true);
      }}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        flexShrink: 0,
        filter: isShiny
          ? 'drop-shadow(0 0 5px rgba(250, 204, 21, 0.9)) saturate(1.22)'
          : 'drop-shadow(0 2px 3px rgba(30, 11, 3, 0.38))',
      }}
    />
  );
};

/** Normalize item display label (avoid raw 恢复 in player-facing text). */
export function formatStoryItemName(itemId: string): string {
  const raw = ITEMS[itemId]?.name ?? itemId;
  return raw.replace(/恢复药/g, '体力回复药').replace(/恢复/g, '回复');
}

/** Crisp hand-painted item icon backed by FlashChrome's safe fallback pipeline. */
export const StoryItemIcon: React.FC<{ itemId: string; size?: number }> = ({
  itemId,
  size = 20,
}) => <ItemSpriteIcon itemId={itemId} size={size} alt={formatStoryItemName(itemId)} />;

export function getSpeciesDisplayName(speciesId: string): string {
  return SPECIES[speciesId]?.name ?? speciesId;
}

export function getSpeciesTypes(speciesId: string): string {
  const def = SPECIES[speciesId];
  return def ? def.types.join('/') : '';
}

/** Warm Sunny Ghibli CSS-only atmospheric fallback backdrop keyed by arc & map (ZERO blur). */
export function getStoryStageBackdrop(arc: StoryArc, mapId?: MapId): string {
  if (mapId === 'shenshou' || arc === '传说') {
    return 'linear-gradient(180deg, #3D9EE3 0%, #8BD6FA 52%, #E5F4D8 100%)';
  }
  if (mapId === 'eco_ice') {
    return 'linear-gradient(180deg, #5BB6EB 0%, #C8EEFF 58%, #EBF8FF 100%)';
  }
  if (mapId === 'gym_forest' || mapId === 'eco_bamboo') {
    return 'linear-gradient(180deg, #63B8EE 0%, #BEE8C2 54%, #76B856 100%)';
  }
  if (mapId === 'gym_steel') {
    return 'linear-gradient(180deg, #5A8EC4 0%, #BCD4EC 54%, #D9C49E 100%)';
  }
  if (arc === '极英团') {
    return 'linear-gradient(180deg, #6E6CC4 0%, #C4A9E8 52%, #F6D8B4 100%)';
  }
  return 'linear-gradient(180deg, #5AB2E8 0%, #BDE7FA 48%, #F8DF9C 100%)';
}

export function getBattleKindLabel(kind: 'gym' | 'boss' | 'rival' | 'wild'): string {
  switch (kind) {
    case 'gym':
      return '道馆正式考核';
    case 'boss':
      return '强敌试炼对决';
    case 'rival':
      return '伙伴切磋对战';
    case 'wild':
      return '野外精灵切磋';
  }
}
