import React, { useEffect, useState } from 'react';
import { getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import {
  parseRewardToastText,
  type RewardCelebrationEntry,
  type RewardCelebrationPayload,
  type RewardEntryKind,
} from '../engine/rewardParser.ts';
import { assetUrl } from '../utils/assetUrl.ts';
import { ItemSpriteIcon, PearlDot, StampBadge, UiIcon } from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';

export { parseRewardToastText };
export type { RewardCelebrationEntry, RewardCelebrationPayload, RewardEntryKind };

export interface RewardCelebrationModalProps {
  reward: RewardCelebrationPayload;
  onClose: () => void;
}

const RewardSpriteThumb: React.FC<{ speciesId: string; isShiny?: boolean; alt: string }> = ({
  speciesId,
  isShiny,
  alt,
}) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const useTintFallback = failedKey === activeKey;
  const src = getSpriteAssetPath(speciesId, Boolean(isShiny && !useTintFallback));
  const filter = isShiny ? getSpriteShinyFilter(speciesId, useTintFallback) : undefined;

  return (
    <img
      key={`${activeKey}:${useTintFallback ? 1 : 0}`}
      src={assetUrl(src)}
      alt={alt}
      draggable={false}
      className="fux-reward-sprite-img"
      style={filter ? { filter } : undefined}
      onError={() => {
        if (isShiny && !useTintFallback) setFailedKey(activeKey);
      }}
    />
  );
};

/**
 * Celebratory 2013-Flash / Ghibli "恭喜获得！" reward modal.
 * Replaces tiny single-line bottom toasts when claiming gifts, chests, quests,
 * sign-in rewards, lucky draws, dex milestones, and new companions.
 */
export const RewardCelebrationModal: React.FC<RewardCelebrationModalProps> = ({
  reward,
  onClose,
}) => {
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const title = reward.title || '恭喜获得！';
  const count = reward.entries.length;
  const gridClass =
    count === 1
      ? 'fux-reward-grid fux-reward-grid--single'
      : count <= 3
        ? 'fux-reward-grid fux-reward-grid--row'
        : 'fux-reward-grid fux-reward-grid--multi';

  return (
    <div
      className="fux-reward-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div className="fux-reward-shell">
        <div className="fux-reward-sunburst" aria-hidden="true" />
        <div className="fux-reward-ribbon" aria-hidden="true">
          <span className="fux-reward-ribbon-star">
            <HandPaintedIcon name="sparkle" size={16} color="#FFF4B8" />
          </span>
          <span className="fux-reward-ribbon-text">{title}</span>
          <span className="fux-reward-ribbon-star">
            <HandPaintedIcon name="sparkle" size={16} color="#FFF4B8" />
          </span>
        </div>

        <div className="fux-reward-panel">
          {reward.subtitle && <div className="fux-reward-subtitle">{reward.subtitle}</div>}

          <div className={gridClass}>
            {reward.entries.map((entry, idx) => {
              const rarity =
                entry.rarity ??
                (entry.isShiny ? 'legend' : entry.kind === 'sprite' ? 'rare' : 'normal');
              const amountText =
                entry.amount === undefined || entry.amount === null || entry.amount === ''
                  ? null
                  : typeof entry.amount === 'number'
                    ? `+${entry.amount.toLocaleString()}`
                    : entry.amount;
              return (
                <div
                  key={`${entry.kind}-${entry.itemId ?? entry.speciesId ?? entry.label}-${idx}`}
                  className={`fux-reward-tile fux-reward-tile--${rarity}`}
                  style={{ animationDelay: `${Math.min(idx * 55, 280)}ms` }}
                >
                  {entry.badge && <span className="fux-reward-tile-badge">{entry.badge}</span>}
                  <div className="fux-reward-icon-well">
                    {entry.kind === 'pearls' ? (
                      <PearlDot size={36} />
                    ) : entry.kind === 'stamps' ? (
                      <StampBadge size={34} />
                    ) : entry.kind === 'vouchers' ? (
                      <HandPaintedIcon name="sparkle" size={34} color="#FFD95E" />
                    ) : entry.kind === 'sprite' && entry.speciesId ? (
                      <RewardSpriteThumb
                        speciesId={entry.speciesId}
                        isShiny={entry.isShiny}
                        alt={entry.label}
                      />
                    ) : entry.kind === 'item' && entry.itemId ? (
                      <ItemSpriteIcon itemId={entry.itemId} size={40} alt={entry.label} />
                    ) : entry.kind === 'costume' ? (
                      <UiIcon name="costume" size={38} />
                    ) : entry.kind === 'exp' ? (
                      <HandPaintedIcon name="star" size={34} color="#7CE8FF" />
                    ) : entry.kind === 'ev' ? (
                      <HandPaintedIcon name="flame" size={34} color="#FF9642" />
                    ) : entry.kind === 'title' ? (
                      <HandPaintedIcon name="trophy" size={34} color="#FFE066" />
                    ) : (
                      <HandPaintedIcon name="sparkle" size={32} color="#FFE066" />
                    )}
                  </div>
                  <div className="fux-reward-tile-label">{entry.label}</div>
                  {amountText && <div className="fux-reward-tile-amount">{amountText}</div>}
                </div>
              );
            })}
          </div>

          <div className="fux-reward-footer">
            <button type="button" className="fux-reward-cta" onClick={onClose}>
              {reward.ctaLabel || '开心收下！'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
