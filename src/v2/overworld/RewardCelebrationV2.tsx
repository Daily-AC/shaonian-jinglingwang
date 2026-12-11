/**
 * Clean-Room V2 Reusable Reward Celebration Overlay (`RewardCelebrationV2.tsx`).
 *
 * Shared across daily check-in, furniture/map easter eggs, quest milestones, and future
 * 4.x-6.x reward claims. Uses 100% native-RGBA hand-painted art (`hud_drawer_panel.png`,
 * `reward_ribbon_v2.png`, `icon_pearl_reward.png`, `icon_stamp_reward.png`, `dialogue_choice_btn.png`),
 * zero CSS box-chrome, ESC & backdrop click dismissal.
 */

import React from 'react';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import './RewardCelebrationV2.css';

export type RewardIconKind = 'pearl' | 'stamp' | 'heal' | 'gift';

export interface RewardGrantItem {
  readonly kind: RewardIconKind;
  readonly label: string;
  readonly amountText: string;
}

export interface RewardCelebrationPayload {
  readonly heading: string;
  readonly subtitle?: string;
  readonly items: readonly RewardGrantItem[];
}

export interface RewardCelebrationV2Props {
  reward: RewardCelebrationPayload;
  reducedMotion: boolean;
  onDismiss: () => void;
}

const REWARD_ICON_PATH: Record<RewardIconKind, string> = {
  pearl: './assets/v2/overworld/icon_pearl_reward.png',
  stamp: './assets/v2/overworld/icon_stamp_reward.png',
  heal: './assets/v2/overworld/spot_heal.png',
  gift: './assets/v2/overworld/icon_top_events.png',
};

export const RewardCelebrationV2: React.FC<RewardCelebrationV2Props> = ({
  reward,
  reducedMotion,
  onDismiss,
}) => {
  const handleDismiss = (): void => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    onDismiss();
  };

  useV2EscapeHatch('v2-reward-esc', true, handleDismiss, 86);

  return (
    <div
      className={`v2-rwd-backdrop${reducedMotion ? ' v2-rwd-reduced' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={reward.heading}
      data-testid="v2-reward-modal"
      onClick={handleDismiss}
    >
      <div className="v2-rwd-card" onClick={(ev) => ev.stopPropagation()}>
        <img
          src={assetUrl('./assets/v2/overworld/hud_drawer_panel.png')}
          alt=""
          className="v2-rwd-frame-bg"
          aria-hidden="true"
        />

        {/* Festive Crimson-Gold Curved Header Ribbon */}
        <div className="v2-rwd-ribbon">
          <img
            src={assetUrl('./assets/v2/overworld/reward_ribbon_v2.png')}
            alt=""
            className="v2-rwd-ribbon-bg"
            aria-hidden="true"
          />
          <span className="v2-rwd-ribbon-text">{reward.heading}</span>
        </div>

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
                  src={assetUrl(REWARD_ICON_PATH[item.kind])}
                  alt=""
                  className="v2-rwd-icon"
                  aria-hidden="true"
                />
              </div>
              <span className="v2-rwd-amount">{item.amountText}</span>
              <span className="v2-rwd-label">{item.label}</span>
            </div>
          ))}
        </div>

        {reward.subtitle && <p className="v2-rwd-sub">{reward.subtitle}</p>}

        {/* Sculpted Confirm CTA */}
        <button
          type="button"
          className="v2-rwd-confirm"
          data-testid="v2-reward-confirm"
          onClick={handleDismiss}
        >
          <img
            src={assetUrl('./assets/v2/overworld/dialogue_choice_btn.png')}
            alt=""
            className="v2-rwd-confirm-bg"
            aria-hidden="true"
          />
          <span className="v2-rwd-confirm-label">开心收下</span>
        </button>
      </div>
    </div>
  );
};

export default RewardCelebrationV2;
