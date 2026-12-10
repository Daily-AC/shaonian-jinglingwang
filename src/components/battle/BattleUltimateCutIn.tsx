import React from 'react';
import { getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { TYPE_META } from '../../data/typeChart.ts';
import { getDecodedImage, rememberDecodedImage } from '../../engine/assetCache.ts';
import { isSpriteShiny } from '../../engine/core.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import type { UltimateCutInState } from './types.ts';

interface BattleUltimateCutInProps {
  cutIn: UltimateCutInState | null;
}

export const BattleUltimateCutIn: React.FC<BattleUltimateCutInProps> = ({ cutIn }) => {
  if (!cutIn) return null;
  const meta = TYPE_META[cutIn.skillType];
  const isEnemy = cutIn.side === 'enemy';
  const shiny = isSpriteShiny({ isShiny: cutIn.isShiny, crownGrade: cutIn.crownGrade ?? 1 });
  const rawPath = getSpriteAssetPath(cutIn.displaySpeciesId, shiny);
  const spriteSrc = getDecodedImage(rawPath)?.currentSrc || assetUrl(rawPath);
  const shinyFilter = getSpriteShinyFilter(cutIn.displaySpeciesId, shiny);

  const badgeLabel = cutIn.isBoss
    ? '传说奥义'
    : cutIn.isCrit
      ? '会心绝技'
      : '奥义爆发';

  const bandGradient = cutIn.isBoss
    ? 'linear-gradient(104deg, #2D0504 0%, #8C1109 24%, #DC2626 52%, #F59E0B 82%, #FFE980 100%)'
    : `linear-gradient(104deg, #220B04 0%, ${meta.border} 22%, ${meta.bg} 56%, ${meta.highlight} 96%)`;

  return (
    <div
      key={cutIn.id}
      className={`battle-hd-cutin ${isEnemy ? 'battle-hd-cutin--enemy' : 'battle-hd-cutin--player'}`}
      data-testid="battle-ultimate-cutin"
      aria-hidden="true"
    >
      {/* Solid high-contrast cinema focus bars & vignette */}
      <div className="battle-hd-cutin-scrim" />
      <div className="battle-hd-cutin-letterbox battle-hd-cutin-letterbox--top" />
      <div className="battle-hd-cutin-letterbox battle-hd-cutin-letterbox--bot" />

      {/* Outer opaque diagonal slash frame (allows portrait to burst above/below edge!) */}
      <div className="battle-hd-cutin-band-wrap">
        <div
          className="battle-hd-cutin-band"
          style={{ background: bandGradient }}
        >
          {/* Comic starburst + razor anime speedlines */}
          <svg
            className="battle-hd-cutin-lines"
            viewBox="0 0 1280 260"
            preserveAspectRatio="none"
          >
            <defs>
              <radialGradient id={`cutinBurst_${cutIn.id}`} cx={isEnemy ? '80%' : '20%'} cy="50%" r="48%">
                <stop offset="0%" stopColor="#FFFBE0" stopOpacity="0.92" />
                <stop offset="38%" stopColor="#FFE169" stopOpacity="0.52" />
                <stop offset="100%" stopColor="#FFE169" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect x="0" y="0" width="1280" height="260" fill={`url(#cutinBurst_${cutIn.id})`} />
            {/* Dramatic slanted light wedges */}
            <polygon points="880,0 1010,0 760,260 630,260" fill="rgba(255,253,230,0.24)" />
            <polygon points="1060,0 1120,0 870,260 810,260" fill="rgba(255,253,230,0.34)" />
            <polygon points="340,0 410,0 160,260 90,260" fill="rgba(20,5,2,0.22)" />
            {/* Crisp horizontal-slanted speed streaks */}
            <line x1="0" y1="24" x2="1280" y2="10" stroke="#FFFCE8" strokeWidth="6" opacity="0.88" />
            <line x1="40" y1="54" x2="1240" y2="38" stroke="#FFFFFF" strokeWidth="2.5" opacity="0.9" />
            <line x1="120" y1="92" x2="1220" y2="76" stroke="#FFE474" strokeWidth="8" opacity="0.6" />
            <line x1="0" y1="146" x2="1280" y2="128" stroke="#FFFFFF" strokeWidth="4" opacity="0.82" />
            <line x1="60" y1="188" x2="1260" y2="170" stroke="#FFE875" strokeWidth="9" opacity="0.64" />
            <line x1="20" y1="230" x2="1280" y2="214" stroke="#FFFBE0" strokeWidth="4.5" opacity="0.88" />
            {/* Bright impact sparks near attacker side */}
            <polygon
              points={isEnemy ? '1020,130 900,40 970,115 860,130 970,145 900,220' : '260,130 380,40 310,115 420,130 310,145 380,220'}
              fill="#FFFDF0"
              opacity="0.72"
            />
          </svg>
          {/* Crisp dark vignette under title so white-gold kanji ALWAYS pop */}
          <div className="battle-hd-cutin-title-shade" />
        </div>

        <div className="battle-hd-cutin-content">
          <div className="battle-hd-cutin-portrait-wrap">
            <div className="battle-hd-cutin-aura" />
            <img
              src={spriteSrc}
              alt=""
              draggable={false}
              className="battle-hd-cutin-portrait"
              onLoad={(e) => rememberDecodedImage(rawPath, e.currentTarget)}
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              style={{
                transform: isEnemy ? 'scaleX(-1)' : 'scaleX(1)',
                filter: [
                  shinyFilter,
                  'drop-shadow(0 0 18px rgba(255, 240, 140, 0.95))',
                  'drop-shadow(0 10px 16px rgba(18, 5, 2, 0.9))',
                ]
                  .filter(Boolean)
                  .join(' '),
              }}
            />
          </div>

          <div className="battle-hd-cutin-text">
            <div className="battle-hd-cutin-eyebrow">
              <span
                className="battle-hd-cutin-tag"
                style={{
                  background: cutIn.isBoss
                    ? 'linear-gradient(180deg, #FFF29A, #F59E0B)'
                    : 'linear-gradient(180deg, #FFF5B0, #F59E0B)',
                }}
              >
                {badgeLabel}
              </span>
              <span className="battle-hd-cutin-actor">
                {cutIn.attackerName} · {meta.fullName}
              </span>
            </div>
            <div className="battle-hd-cutin-title">{cutIn.skillName}！</div>
          </div>
        </div>
      </div>
    </div>
  );
};
