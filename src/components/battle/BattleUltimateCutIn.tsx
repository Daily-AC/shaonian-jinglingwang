import React from 'react';
import { getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { TYPE_META } from '../../data/typeChart.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import type { UltimateCutInState } from './types.ts';

interface BattleUltimateCutInProps {
  cutIn: UltimateCutInState | null;
}

export const BattleUltimateCutIn: React.FC<BattleUltimateCutInProps> = ({ cutIn }) => {
  if (!cutIn) return null;
  const meta = TYPE_META[cutIn.skillType];
  const isEnemy = cutIn.side === 'enemy';
  const spriteSrc = assetUrl(getSpriteAssetPath(cutIn.displaySpeciesId, cutIn.isShiny));
  const shinyFilter = getSpriteShinyFilter(cutIn.displaySpeciesId, cutIn.isShiny);

  const badgeLabel = cutIn.isBoss
    ? '传说奥义'
    : cutIn.isCrit
      ? '会心绝技'
      : '奥义爆发';

  return (
    <div
      key={cutIn.id}
      className={`battle-hd-cutin ${isEnemy ? 'battle-hd-cutin--enemy' : 'battle-hd-cutin--player'}`}
      data-testid="battle-ultimate-cutin"
      aria-hidden="true"
    >
      {/* Dimmed cinema focus bars */}
      <div className="battle-hd-cutin-scrim" />

      {/* Diagonal slash ribbon across 1280x720 */}
      <div
        className="battle-hd-cutin-band"
        style={{
          background: cutIn.isBoss
            ? 'linear-gradient(105deg, #540C06 0%, #B81D0D 42%, #F59E0B 78%, #FFF29A 100%)'
            : `linear-gradient(105deg, ${meta.border} 0%, ${meta.bg} 46%, ${meta.highlight} 92%)`,
        }}
      >
        {/* Dynamic speed-line SVG streaks */}
        <svg
          className="battle-hd-cutin-lines"
          viewBox="0 0 1280 260"
          preserveAspectRatio="none"
        >
          <line x1="40" y1="38" x2="1240" y2="18" stroke="#FFFBE0" strokeWidth="5" opacity="0.58" />
          <line x1="120" y1="86" x2="1190" y2="62" stroke="#FFFFFF" strokeWidth="2.5" opacity="0.72" />
          <line x1="10" y1="154" x2="1260" y2="130" stroke="#FFE474" strokeWidth="7" opacity="0.45" />
          <line x1="80" y1="212" x2="1220" y2="190" stroke="#FFFBE0" strokeWidth="3.5" opacity="0.65" />
          <polygon points="940,0 1040,0 820,260 720,260" fill="rgba(255,253,230,0.18)" />
        </svg>

        <div className="battle-hd-cutin-content">
          <div className="battle-hd-cutin-portrait-wrap">
            <img
              src={spriteSrc}
              alt=""
              draggable={false}
              className="battle-hd-cutin-portrait"
              style={{
                transform: isEnemy ? 'scaleX(-1)' : 'scaleX(1)',
                filter: [shinyFilter, 'drop-shadow(0 8px 14px rgba(18, 6, 2, 0.72))'].filter(Boolean).join(' '),
              }}
            />
          </div>

          <div className="battle-hd-cutin-text">
            <div className="battle-hd-cutin-eyebrow">
              <span
                className="battle-hd-cutin-tag"
                style={{
                  background: cutIn.isBoss
                    ? 'linear-gradient(180deg, #FFE46B, #D93814)'
                    : 'linear-gradient(180deg, #FFF3A8, #E07B0C)',
                }}
              >
                {badgeLabel}
              </span>
              <span className="battle-hd-cutin-actor">
                {cutIn.attackerName} · {meta.fullName}
              </span>
            </div>
            <div className="battle-hd-cutin-title">{cutIn.skillName}</div>
          </div>
        </div>
      </div>
    </div>
  );
};
