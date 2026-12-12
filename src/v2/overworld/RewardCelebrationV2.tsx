/**
 * Clean-Room V2 Reusable Sunny Reward Celebration Overlay (`RewardCelebrationV2.tsx`).
 *
 * Strictly enforces `docs/v2-art-bible.md`:
 *   - Compact warm ivory-cream winged card (`sunny_auth_card.png`, L > 0.94) over airy sky tint
 *   - Vibrant sky-blue top ribbon (`story_nameplate_sky.png`) preserving top jewel crest
 *   - Cheerful breakout companion (`huoxintu.png`) + comic sparkle burst (`emote_sparkle.png`)
 *   - Close button cleanly outside right wing tip (`btn_close_round.png`) — zero wing overlap
 *   - Plump amber primary CTA (`story_cta_amber.png`) with crisp `#3E1F0D` hard drop-shadow
 */

import React from 'react';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import './RewardCelebrationV2.css';

export type RewardIconKind = 'pearl' | 'stamp' | 'heal' | 'gift' | 'egg' | 'sprite' | 'item' | 'badge';

export interface RewardGrantItem {
  readonly kind: RewardIconKind;
  readonly label: string;
  readonly amountText: string;
  readonly iconPath?: string;
  readonly shinyFilter?: string;
}

export interface RewardCelebrationPayload {
  readonly heading: string;
  readonly subtitle?: string;
  readonly items: readonly RewardGrantItem[];
}

export interface RewardSecondaryAction {
  readonly label: string;
  readonly testId?: string;
  readonly onSelect: () => void;
}

export interface RewardCelebrationV2Props {
  reward: RewardCelebrationPayload;
  reducedMotion: boolean;
  variant?: 'default' | 'sunny';
  primaryLabel?: string;
  secondaryAction?: RewardSecondaryAction;
  onDismiss: () => void;
}

const REWARD_ICON_PATH: Record<RewardIconKind, string> = {
  pearl: './assets/v2/overworld/icon_pearl_reward.png',
  stamp: './assets/v2/overworld/icon_stamp_reward.png',
  heal: './assets/v2/overworld/spot_heal.png',
  gift: './assets/v2/overworld/icon_top_events.png',
  egg: './assets/items/egg_gold.png',
  sprite: './assets/sprites/huoxintu.png',
  item: './assets/items/donut_mid.png',
  badge: './assets/v2/overworld/icon_top_events.png',
};

export const RewardCelebrationV2: React.FC<RewardCelebrationV2Props> = ({
  reward,
  reducedMotion,
  primaryLabel = '开心收下',
  secondaryAction,
  onDismiss,
}) => {
  const playClick = (): void => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
  };

  const handlePrimary = (): void => {
    playClick();
    onDismiss();
  };

  const handleEscape = (): void => {
    playClick();
    if (secondaryAction) {
      secondaryAction.onSelect();
      return;
    }
    onDismiss();
  };

  useV2EscapeHatch('v2-reward-esc', true, handleEscape, 86);

  return (
    <div
      className={`v2-rwd-backdrop v2-rwd-backdrop--sunny${reducedMotion ? ' v2-rwd-reduced' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={reward.heading}
      data-testid="v2-reward-modal"
      onClick={handleEscape}
    >
      <div className="v2-rwd-card" onClick={(ev) => ev.stopPropagation()}>
        <img
          src={assetUrl('./assets/v2/loading/loading_spark_star.png')}
          alt=""
          className="v2-rwd-card-sunburst"
          aria-hidden="true"
        />
        <img
          src={assetUrl('./assets/v2/onboarding/sunny_auth_card.png')}
          alt=""
          className="v2-rwd-frame-bg"
          aria-hidden="true"
        />

        {/* Close Medallion safely OUTSIDE right wing tip (zero wing overlap!) */}
        <button
          type="button"
          className="v2-rwd-close"
          aria-label="关闭奖励弹窗"
          data-testid="v2-reward-close"
          onClick={handleEscape}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-rwd-close-img"
            aria-hidden="true"
          />
        </button>

        {/* Vibrant Sky-Blue Ribbon Perched Cleanly Above Top Crest */}
        <div className="v2-rwd-ribbon">
          <img
            src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
            alt=""
            className="v2-rwd-ribbon-bg"
            aria-hidden="true"
          />
          <span className="v2-rwd-ribbon-text">{reward.heading}</span>
        </div>

        {/* Cheerful Verbatim Partner Breakout + Comic Sparkle */}
        <img
          src={assetUrl('./assets/v2/story/emote_sparkle.png')}
          alt=""
          className="v2-rwd-corner-sparkle"
          aria-hidden="true"
        />
        <img
          src={assetUrl('./assets/sprites/huoxintu.png')}
          alt=""
          className="v2-rwd-mascot"
          aria-hidden="true"
        />

        {/* Reward Items Display with Warm Radiant Glow */}
        <div className="v2-rwd-items" data-testid="v2-reward-items">
          {reward.items.map((item, idx) => (
            <div key={`${item.kind}-${idx}`} className="v2-rwd-item">
              <div className="v2-rwd-icon-halo">
                <img
                  src={assetUrl('./assets/v2/loading/loading_spark_star.png')}
                  alt=""
                  className="v2-rwd-halo-spark"
                  aria-hidden="true"
                />
                <img
                  src={assetUrl(item.iconPath ?? REWARD_ICON_PATH[item.kind])}
                  alt=""
                  className="v2-rwd-icon"
                  style={item.shinyFilter ? { filter: item.shinyFilter } : undefined}
                  aria-hidden="true"
                />
              </div>
              <span className="v2-rwd-amount">{item.amountText}</span>
              <span className="v2-rwd-label">{item.label}</span>
            </div>
          ))}
        </div>

        {/* 5-Day Stamp Progress Strip for Daily Sign-In Rewards (breaks empty form void!) */}
        {reward.heading.includes('签到') && (
          <div className="v2-rwd-stamps" aria-label="每日打卡印章进度">
            {[1, 2, 3, 4, 5].map((day) => (
              <div
                key={day}
                className={`v2-rwd-stamp${day === 1 ? ' v2-rwd-stamp--done' : ''}`}
              >
                <img
                  src={assetUrl(
                    day === 1
                      ? './assets/v2/story/stamp_active_gold.png'
                      : './assets/v2/story/stamp_avail_cream.png',
                  )}
                  alt=""
                  className="v2-rwd-stamp-bg"
                  aria-hidden="true"
                />
                <span className="v2-rwd-stamp-day">D{day}</span>
              </div>
            ))}
          </div>
        )}

        {reward.subtitle && <p className="v2-rwd-sub">{reward.subtitle}</p>}

        {/* Plump Sunny Amber Primary CTA (+ optional painted cream ticket secondary action) */}
        <div className="v2-rwd-actions">
          <button
            type="button"
            className="v2-rwd-confirm"
            data-testid="v2-reward-confirm"
            onClick={handlePrimary}
          >
            <img
              src={assetUrl('./assets/v2/story/story_cta_amber.png')}
              alt=""
              className="v2-rwd-confirm-bg"
              aria-hidden="true"
            />
            <span className="v2-rwd-confirm-label">{primaryLabel}</span>
          </button>
          {secondaryAction && (
            <button
              type="button"
              className="v2-rwd-secondary"
              data-testid={secondaryAction.testId ?? 'v2-reward-secondary'}
              onClick={handleEscape}
            >
              <img
                src={assetUrl('./assets/v2/story/story_episode_ticket.png')}
                alt=""
                className="v2-rwd-secondary-bg"
                aria-hidden="true"
              />
              <span className="v2-rwd-secondary-label">{secondaryAction.label}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default RewardCelebrationV2;
