import React, { useState } from 'react';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { TYPE_META } from '../../data/typeChart.ts';
import type { SpriteInstance } from '../../data/types.ts';
import { getDisplaySpeciesId, isSpriteShiny } from '../../engine/core.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { ElementalCrestGlyph } from './ElementalPedestal.tsx';
import { GhibliEmptySlot, UI_ICONS } from '../FlashChrome.tsx';

function getHpBarFill(hp: number, maxHp: number): string {
  if (hp <= 0) return '#786960';
  const r = hp / Math.max(1, maxHp);
  if (r > 0.5) return 'linear-gradient(180deg, #9CFF48 0%, #44C80F 56%, #238706 100%)';
  if (r > 0.22) return 'linear-gradient(180deg, #FFE066 0%, #F59E0B 56%, #B45309 100%)';
  return 'linear-gradient(180deg, #FF7B72 0%, #E11D1D 56%, #991B1B 100%)';
}

const StripThumb: React.FC<{
  speciesId: string;
  isShiny: boolean;
  fainted?: boolean;
  alt: string;
}> = ({ speciesId, isShiny, fainted = false, alt }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useTintFallback = isShiny && failedKey === activeKey;
  const src = assetUrl(getSpriteAssetPath(speciesId, isShiny && !useTintFallback));
  const shinyCss = getSpriteShinyFilter(speciesId, isShiny, useTintFallback);
  const faintedCss = fainted ? 'grayscale(0.8) brightness(0.78)' : '';

  return (
    <img
      key={`${activeKey}:${useTintFallback ? 'fb' : 'raw'}`}
      src={src}
      alt={alt}
      draggable={false}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && failedKey !== activeKey) setFailedKey(activeKey);
      }}
      style={{
        width: 50,
        height: 50,
        objectFit: 'contain',
        display: 'block',
        filter: [shinyCss, faintedCss, 'drop-shadow(0 2px 3px rgba(16, 5, 2, 0.58))']
          .filter(Boolean)
          .join(' '),
      }}
    />
  );
};

const SwapCycleIcon: React.FC<{ size?: number }> = ({ size = 12 }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 20 20">
    <path
      d="M15.5 6.5 A6.5 6.5 0 0 0 5.2 5.4 M4.5 13.5 A6.5 6.5 0 0 0 14.8 14.6"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
    <polygon points="16.5,2.5 17.2,8.2 11.6,7.2" fill="currentColor" />
    <polygon points="3.5,17.5 2.8,11.8 8.4,12.8" fill="currentColor" />
  </svg>
);

export interface PartySpriteStripProps {
  inst: SpriteInstance | null;
  idx: number;
  maxHp: number;
  isActive: boolean;
  isLead: boolean;
  isDragging: boolean;
  isDropTarget: boolean;
  isSwapSource: boolean;
  canDrag: boolean;
  onSelect: () => void;
  onStartSwap: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onHoverTip?: (show: boolean) => void;
}

export const PartySpriteStrip: React.FC<PartySpriteStripProps> = ({
  inst,
  idx,
  maxHp,
  isActive,
  isLead,
  isDragging,
  isDropTarget,
  isSwapSource,
  canDrag,
  onSelect,
  onStartSwap,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onHoverTip,
}) => {
  if (!inst) {
    return (
      <div className="party-hd-strip-slot is-empty" aria-label={`空出战位 ${idx + 1}`}>
        <GhibliEmptySlot
          dark
          className="party-hd-strip-empty"
          style={{
            width: '100%',
            height: 60,
            flexDirection: 'row',
            gap: 8,
            padding: '0 14px',
          }}
        >
          <img
            src={assetUrl('./assets/ui/party_ball_92jlw.png')}
            alt=""
            aria-hidden="true"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            style={{ width: 22, height: 22, opacity: 0.35, filter: 'grayscale(0.9)' }}
          />
          <span style={{ fontSize: 12, fontWeight: 900, color: '#BFA07E' }}>
            空出战位 {idx + 1}
          </span>
        </GhibliEmptySlot>
      </div>
    );
  }

  const sp = getSpecies(inst.speciesId);
  const primaryType = sp.types[0];
  const typeMeta = TYPE_META[primaryType] ?? TYPE_META['火'];
  const dispId = getDisplaySpeciesId(inst);
  const effectiveShiny = isSpriteShiny(inst);
  const name = inst.nickname?.trim() || sp.name;
  const fainted = inst.hp <= 0;
  const hpPct = Math.max(0, Math.min(100, Math.round((inst.hp / Math.max(1, maxHp)) * 100)));

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={canDrag}
      data-party-slot={idx}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onMouseEnter={() => onHoverTip?.(true)}
      onMouseLeave={() => onHoverTip?.(false)}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={[
        'party-hd-strip-slot',
        isActive ? 'is-active' : '',
        isLead ? 'is-lead' : '',
        fainted ? 'is-fainted' : '',
        isDragging ? 'party-hd-strip-slot--dragging' : '',
        isDropTarget ? 'party-hd-strip-slot--drop' : '',
        isSwapSource ? 'party-hd-strip-slot--swap' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Slanted parchment & brass card bar */}
      <div
        className="party-hd-strip-bar"
        style={{
          ['--party-strip-accent' as string]: typeMeta.bg,
        }}
      >
        <div className="party-hd-strip-top">
          <div className="party-hd-strip-name-row">
            <span className="party-hd-strip-name">{name}</span>
            <span
              aria-label={inst.gender === 'M' ? '雄性' : '雌性'}
              className="party-hd-strip-gender"
              style={{ color: inst.gender === 'M' ? '#60C8FF' : '#FF7EB6' }}
            >
              {inst.gender === 'M' ? '♂' : '♀'}
            </span>
          </div>

          <div className="party-hd-strip-badges">
            {isLead && <span className="party-hd-lead-pill">首发</span>}
            <ElementalCrestGlyph
              type={primaryType}
              isPrismatic={effectiveShiny}
              size={19}
            />
          </div>
        </div>

        <div className="party-hd-strip-hp-row">
          <img
            src={assetUrl(UI_ICONS.ivHeart)}
            alt=""
            aria-hidden="true"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            style={{ width: 15, height: 15, objectFit: 'contain', flexShrink: 0 }}
          />
          <div className="party-hd-hp-track">
            <div
              className="party-hd-hp-fill"
              style={{ width: `${hpPct}%`, background: getHpBarFill(inst.hp, maxHp) }}
            />
            <span className="party-hd-hp-text tabular">
              {inst.hp}/{maxHp}
            </span>
          </div>
        </div>
      </div>

      {/* Portrait medallion */}
      <div className="party-hd-strip-portrait">
        <StripThumb speciesId={dispId} isShiny={effectiveShiny} fainted={fainted} alt={name} />
      </div>

      {/* Level pill anchored bottom-left */}
      <span className="party-hd-strip-lv tabular">Lv.{inst.level}</span>

      {/* Circular brass reorder button */}
      {canDrag && (
        <button
          type="button"
          className="party-hd-strip-swap-btn"
          aria-label={`调换${name}顺序`}
          title="拖动或点击调换出战顺序"
          onClick={(e) => {
            e.stopPropagation();
            onStartSwap();
          }}
        >
          <SwapCycleIcon size={12} />
        </button>
      )}
    </div>
  );
};
