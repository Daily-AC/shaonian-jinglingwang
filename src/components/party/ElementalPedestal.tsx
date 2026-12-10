import React, { useEffect, useId, useMemo } from 'react';
import { TYPE_META } from '../../data/typeChart.ts';
import type { ElementType } from '../../data/types.ts';
import { getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';

export interface ElementalCrestBadgeProps {
  type: ElementType;
  isPrismatic?: boolean;
  size?: number;
}

/**
 * Hand-crafted Elemental Crest Medallion for the top arch of the Party showcase frame
 * and the pedestal core emblem.
 */
export const ElementalCrestGlyph: React.FC<ElementalCrestBadgeProps> = ({
  type,
  isPrismatic = false,
  size = 36,
}) => {
  const uid = useId();
  const meta = TYPE_META[type] ?? TYPE_META['普'];

  const renderSymbol = () => {
    switch (type) {
      case '火':
        return (
          <path
            d="M16 4.5C20 9.8 23.5 13.5 23.5 18.8C23.5 23.4 20.1 27 16 27C11.9 27 8.5 23.4 8.5 18.8C8.5 14.5 11.4 11.4 13.2 9.4C13.7 12.2 15.2 13 15.7 11C16.2 9 15.7 6.8 16 4.5Z"
            fill="#FFE66D"
            stroke="#1E0B03"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        );
      case '水':
        return (
          <path
            d="M16 5.5C19.5 11 23 15.2 23 19.6C23 23.8 19.9 27 16 27C12.1 27 9 23.8 9 19.6C9 15.2 12.5 11 16 5.5Z"
            fill="#B8F2FF"
            stroke="#1E0B03"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        );
      case '草':
        return (
          <path
            d="M24 7C16 7 9.5 12.5 9.5 20.5C9.5 22.8 10.2 24.6 11.5 25.8C13.5 25.8 18.8 24.4 21.8 19.6C24.2 15.8 24.5 11 24 7ZM12.5 23.5C14.5 19.5 18 15.5 22 12"
            fill="#C4FF8A"
            stroke="#1E0B03"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case '电':
        return (
          <polygon
            points="17.5,4.5 10,16.5 15.5,16.5 13.5,27.5 22.5,14.5 16.8,14.5"
            fill="#FFF275"
            stroke="#1E0B03"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        );
      case '冰':
        return (
          <g stroke="#E0FCFF" strokeWidth="2.2" strokeLinecap="round">
            <line x1="16" y1="5.5" x2="16" y2="26.5" />
            <line x1="7" y1="10.8" x2="25" y2="21.2" />
            <line x1="25" y1="10.8" x2="7" y2="21.2" />
          </g>
        );
      case '龙':
      case '圣':
        return (
          <polygon
            points="16,4.5 19.2,12 27,13 21.2,18.4 22.8,26.2 16,22.2 9.2,26.2 10.8,18.4 5,13 12.8,12"
            fill="#FFF3A8"
            stroke="#1E0B03"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        );
      default:
        return (
          <>
            <circle cx="16" cy="16" r="7.5" fill="rgba(255,247,223,0.9)" stroke="#1E0B03" strokeWidth="1.5" />
            <text
              x="16"
              y="20"
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="900"
              fill={meta.border}
            >
              {meta.short}
            </text>
          </>
        );
    }
  };

  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <radialGradient id={`crest-${uid}`} cx="34%" cy="28%" r="72%">
          <stop offset="0%" stopColor={meta.highlight} />
          <stop offset="55%" stopColor={meta.bg} />
          <stop offset="100%" stopColor={meta.border} />
        </radialGradient>
        {isPrismatic && (
          <linearGradient id={`prism-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FF7CE5" />
            <stop offset="35%" stopColor="#FFE866" />
            <stop offset="68%" stopColor="#56F0B8" />
            <stop offset="100%" stopColor="#5CC8FF" />
          </linearGradient>
        )}
      </defs>
      <circle
        cx="16"
        cy="16"
        r="14"
        fill={`url(#crest-${uid})`}
        stroke={isPrismatic ? `url(#prism-${uid})` : '#F8D36A'}
        strokeWidth="2.4"
      />
      <circle cx="16" cy="16" r="14" fill="none" stroke="#1E0B03" strokeWidth="1.2" />
      {renderSymbol()}
    </svg>
  );
};

export interface ElementalPedestalProps {
  speciesId: string;
  petName: string;
  primaryType: ElementType;
  isShiny?: boolean;
  fainted?: boolean;
  crownGrade?: number;
  maxSpriteSize?: number;
  compact?: boolean;
  /** Center dead-on without reserving left offset for action medallions (e.g. SkillAwakenModal) */
  centered?: boolean;
  /** Key to retrigger spring pop-in animation when switching pets */
  motionKey?: string;
}

/**
 * Animated Elemental Aura Pedestal with 3 continuous ambient motions registered in
 * `window.__SNJLW_AMBIENT__.party`:
 *   1) Breathing sprite idle
 *   2) Rising elemental aura motes
 *   3) Rotating rune / halo pedestal ring
 */
export const ElementalPedestal: React.FC<ElementalPedestalProps> = ({
  speciesId,
  petName,
  primaryType,
  isShiny = false,
  fainted = false,
  crownGrade = 1,
  maxSpriteSize = 220,
  compact = false,
  centered = false,
  motionKey,
}) => {
  const uid = useId();
  const [failedShinyKey, setFailedShinyKey] = React.useState<string | null>(null);
  const typeMeta = TYPE_META[primaryType] ?? TYPE_META['火'];
  const effectiveShiny = Boolean(isShiny || crownGrade >= 5);
  const isPrismatic = effectiveShiny;
  const activeKey = `${speciesId}:${effectiveShiny ? 1 : 0}`;
  const useTintFallback = effectiveShiny && failedShinyKey === activeKey;
  const src = assetUrl(getSpriteAssetPath(speciesId, effectiveShiny && !useTintFallback));
  const shinyCss = getSpriteShinyFilter(speciesId, effectiveShiny, useTintFallback);

  // Register 3 continuous ambient motions under window.__SNJLW_AMBIENT__['party']
  useEffect(() => {
    const win = window as unknown as {
      __SNJLW_AMBIENT__?: {
        getCounts?: () => Record<string, number | string>;
        party?: number;
        partyMotions?: string[];
        [key: string]: unknown;
      };
    };
    const prev = win.__SNJLW_AMBIENT__ ?? {};
    const prevGetCounts = prev.getCounts;
    const motionList = ['breathing-sprite', 'rising-aura-motes', 'rotating-pedestal-ring'];
    const wrappedGetCounts = () => ({
      ...(prevGetCounts ? prevGetCounts() : {}),
      party: 3,
    });
    win.__SNJLW_AMBIENT__ = {
      ...prev,
      party: 3,
      partyMotions: motionList,
      getCounts: wrappedGetCounts,
    };
    return () => {
      const current = win.__SNJLW_AMBIENT__;
      if (!current) return;
      if (prevGetCounts) {
        current.getCounts = prevGetCounts;
      }
      delete current.party;
      delete current.partyMotions;
    };
  }, []);

  const motes = useMemo(
    () =>
      Array.from({ length: compact ? 8 : 14 }, (_, idx) => {
        const leftPct = 14 + ((idx * 37) % 72);
        const delay = (idx * 0.28).toFixed(2);
        const dur = (2.1 + (idx % 4) * 0.45).toFixed(2);
        const size = compact ? 4 + (idx % 3) * 1.5 : 5 + (idx % 3) * 2.2;
        const rainbowColors = ['#FF72C6', '#FFE666', '#6EF2B6', '#56D0FF', '#B788FF'];
        const color = isPrismatic
          ? rainbowColors[idx % rainbowColors.length]
          : idx % 2 === 0
            ? typeMeta.highlight
            : '#FFF4B0';
        return { id: idx, leftPct, delay, dur, size, color };
      }),
    [compact, isPrismatic, typeMeta.highlight],
  );

  const stageStyle = {
    '--party-aura-hi': typeMeta.highlight,
    '--party-aura-mid': typeMeta.bg,
    '--party-aura-lo': typeMeta.border,
  } as React.CSSProperties;

  return (
    <div
      className={`party-hd-pedestal-stage ${compact ? 'is-compact' : ''} ${centered ? 'party-hd-pedestal-stage--centered' : ''} ${isPrismatic ? 'is-prismatic' : ''}`}
      style={stageStyle}
      data-ambient-party="3"
    >
      {/* Warm sunlit circular elemental aura halo behind sprite */}
      <div className="party-hd-aura-bloom" aria-hidden="true">
        <div className="party-hd-aura-ring" />
      </div>

      {/* Ambient Motion #2: Rising elemental aura motes */}
      <div className="party-hd-motes-layer" aria-hidden="true">
        {motes.map((m) => (
          <span
            key={m.id}
            className="party-hd-mote"
            style={{
              left: `${m.leftPct}%`,
              width: m.size,
              height: m.size,
              background: m.color,
              boxShadow: `0 0 ${Math.round(m.size * 1.6)}px ${m.color}`,
              animationDelay: `${m.delay}s`,
              animationDuration: `${m.dur}s`,
            }}
          />
        ))}
      </div>

      {/* Ambient Motion #3: Rotating rune / halo pedestal ring + sculpted stone & brass plinth */}
      <div className={`party-hd-plinth ${compact ? 'is-compact' : ''}`} aria-hidden="true">
        <div className="party-hd-rune-halo-wrap">
          <svg className="party-hd-rune-halo" viewBox="0 0 220 220">
            <defs>
              <linearGradient id={`halo-${uid}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={isPrismatic ? '#FF6EC7' : typeMeta.highlight} />
                <stop offset="50%" stopColor={isPrismatic ? '#FFE45E' : '#FFF6CC'} />
                <stop offset="100%" stopColor={isPrismatic ? '#48DBFF' : typeMeta.bg} />
              </linearGradient>
            </defs>
            <circle
              cx="110"
              cy="110"
              r="98"
              fill="none"
              stroke={`url(#halo-${uid})`}
              strokeWidth="4.5"
              strokeDasharray="16 10 4 10"
              strokeLinecap="round"
            />
            <circle
              cx="110"
              cy="110"
              r="82"
              fill="none"
              stroke={isPrismatic ? '#8CF7FF' : typeMeta.highlight}
              strokeWidth="2.2"
              strokeOpacity="0.72"
            />
            {[0, 60, 120, 180, 240, 300].map((deg) => {
              const rad = (deg * Math.PI) / 180;
              const rx = 110 + Math.cos(rad) * 90;
              const ry = 110 + Math.sin(rad) * 90;
              return (
                <circle
                  key={deg}
                  cx={rx}
                  cy={ry}
                  r="4.2"
                  fill="#FFF8D2"
                  stroke={typeMeta.border}
                  strokeWidth="1.5"
                />
              );
            })}
          </svg>
        </div>

        {/* Sculpted stone & glowing brass-trimmed pedestal */}
        <svg className="party-hd-stone-base" viewBox="0 0 240 68">
          <defs>
            <linearGradient id={`stoneTop-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F5D59B" />
              <stop offset="55%" stopColor="#C88B4B" />
              <stop offset="100%" stopColor="#854D22" />
            </linearGradient>
            <linearGradient id={`stoneWall-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8D5A36" />
              <stop offset="100%" stopColor="#4A2611" />
            </linearGradient>
          </defs>
          {/* Ground soft contact shadow */}
          <ellipse cx="120" cy="56" rx="108" ry="11" fill="rgba(30, 11, 3, 0.34)" />
          {/* Pedestal stone side wall */}
          <path
            d="M22,26 L218,26 L206,52 C198,60 42,60 34,52 Z"
            fill={`url(#stoneWall-${uid})`}
            stroke="#1E0B03"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          {/* Glowing elemental energy seam */}
          <path
            d="M36,36 C65,44 175,44 204,36"
            fill="none"
            stroke={isPrismatic ? '#7CEBFF' : typeMeta.highlight}
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          {/* Top stone disc */}
          <ellipse
            cx="120"
            cy="24"
            rx="98"
            ry="18"
            fill={`url(#stoneTop-${uid})`}
            stroke="#1E0B03"
            strokeWidth="2.6"
          />
          {/* Inner glowing elemental ring */}
          <ellipse
            cx="120"
            cy="24"
            rx="74"
            ry="12.5"
            fill={isPrismatic ? 'rgba(130, 232, 255, 0.28)' : 'rgba(255, 240, 178, 0.26)'}
            stroke={isPrismatic ? '#FFE45E' : typeMeta.highlight}
            strokeWidth="2.2"
          />
          {/* Center front elemental gem */}
          <polygon
            points="120,34 129,44 120,54 111,44"
            fill={isPrismatic ? '#72F4FF' : typeMeta.highlight}
            stroke="#1E0B03"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        </svg>
      </div>

      {/* Ambient Motion #1: Breathing sprite idle + spring switch pop */}
      <div
        key={motionKey ?? activeKey}
        className="party-hd-sprite-wrap"
      >
        <img
          key={`${activeKey}:${useTintFallback ? 1 : 0}`}
          src={src}
          alt={petName}
          draggable={false}
          className={fainted ? undefined : 'party-hd-sprite-breathe'}
          onError={(e) => {
            if (applyLocalAssetFallback(e.currentTarget)) return;
            if (effectiveShiny && failedShinyKey !== activeKey) setFailedShinyKey(activeKey);
          }}
          style={{
            maxWidth: `min(${maxSpriteSize}px, 100%)`,
            maxHeight: maxSpriteSize,
            width: 'auto',
            height: 'auto',
            objectFit: 'contain',
            display: 'block',
            filter: [
              shinyCss,
              fainted ? 'grayscale(0.8) brightness(0.78)' : '',
              'drop-shadow(0 6px 10px rgba(16, 5, 2, 0.56))',
            ]
              .filter(Boolean)
              .join(' '),
          }}
        />
      </div>
    </div>
  );
};
