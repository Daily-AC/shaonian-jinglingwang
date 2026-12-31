import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Clock,
  Crown,
  Flame,
  Lock,
  ShieldCheck,
  Sparkles,
  Star,
} from 'lucide-react';
import type { NewYearNianshouStatusResponse } from '../../shared/newYearNianshou.ts';
import { audio } from '../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../v2/runtime/interactionGuards.ts';
import { InlineSpinner } from './InlineSpinner.tsx';
import './NewYearNianshouModal.css';

export interface NewYearNianshouModalProps {
  status: NewYearNianshouStatusResponse;
  tutorialStep: number;
  claiming?: boolean;
  errorText?: string | null;
  onClaim: () => Promise<void>;
  onClose: () => void;
}

const QUALITY_MEDALLIONS = [
  { id: 'tier', label: '黄金三星', Icon: Crown },
  { id: 'lv', label: '满级 100', Icon: Star },
  { id: 'shiny', label: '五品异色', Icon: Sparkles },
  { id: 'iv', label: '6×31 全满个体', Icon: Flame },
  { id: 'charms', label: '6 优秀护符', Icon: ShieldCheck },
] as const;

export const NewYearNianshouModal: React.FC<NewYearNianshouModalProps> = ({
  status,
  tutorialStep,
  claiming = false,
  errorText = null,
  onClaim,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [bannerMissing, setBannerMissing] = useState(false);

  useV2FocusTrap(dialogRef, true);
  useV2EscapeHatch('ny27-nianshou-modal', true, onClose, 84);

  const tutorialLocked = tutorialStep < 2;
  const isClaimed = status.claimed;
  const canSubmit = status.canClaimNow && !isClaimed && !tutorialLocked && !claiming;

  const handleClose = () => {
    audio.playSfx('click');
    onClose();
  };

  const handlePrimaryClick = () => {
    if (!canSubmit) return;
    audio.playSfx('click');
    void onClaim();
  };

  const deadlineNote =
    status.phase === 'grace'
      ? '已锁定 2027 元旦资格 · 节后补领通道开放至 1 月 10 日 23:59'
      : '2027 元旦盛典限时馈赠 · 资格已锁定，补领保留至 1 月 10 日';

  const modalNode = (
    <div
      className="ny27-backdrop"
      role="presentation"
      data-testid="ny27-nianshou-backdrop"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) handleClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ny27-poster"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ny27-nianshou-heading"
        data-testid="ny27-nianshou-modal"
      >
        {/* Full-bleed 16:9 New Year Celebration Backdrop + Festive Lacquer Vignette */}
        <div className="ny27-bg-layer" aria-hidden="true">
          {!bannerMissing && (
            <img
              src={assetUrl('./assets/ui/newyear-nianshou-banner.webp')}
              alt=""
              className="ny27-banner-img"
              draggable={false}
              onError={(ev) => {
                if (!applyLocalAssetFallback(ev.currentTarget)) {
                  setBannerMissing(true);
                }
              }}
            />
          )}
          <div className="ny27-bg-vignette" />
          <div className="ny27-gold-filigree" />
        </div>

        {/* Close Medallion */}
        <button
          type="button"
          className="ny27-close-btn"
          aria-label="关闭元旦年兽庆典弹窗"
          data-testid="ny27-close-btn"
          onClick={handleClose}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="ny27-close-img"
            draggable={false}
            aria-hidden="true"
          />
        </button>

        {/* Main Two-Column Festive Poster Content */}
        <div className="ny27-content">
          {/* Left Hero Stage: Floating 5-Crown Shiny Nianshou */}
          <div className="ny27-hero-stage">
            <div className="ny27-festival-crest">
              <Sparkles size={15} aria-hidden="true" />
              <span>2027 元旦盛典 · 岁首限定</span>
            </div>

            <div className="ny27-sprite-altar">
              <div className="ny27-sprite-halo" aria-hidden="true" />
              <div className="ny27-sprite-shadow" aria-hidden="true" />
              <img
                src={assetUrl('./assets/sprites/nianshou_shiny.png')}
                alt="五品异色神兽年兽"
                className="ny27-sprite-art"
                draggable={false}
                onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
              />
            </div>

            <div className="ny27-name-plaque">
              <span className="ny27-dex-num">No.{status.summary.dexId}</span>
              <strong className="ny27-pet-name">{status.summary.name}</strong>
              <span className="ny27-type-pill ny27-type-pill--fire">火</span>
              <span className="ny27-type-pill ny27-type-pill--holy">圣</span>
            </div>
          </div>

          {/* Right Festive Scroll Copy & Gilded CTA */}
          <div className="ny27-scroll-panel">
            <div className="ny27-kicker">岁焰护佑 · 满配巅峰直发</div>
            <h2 id="ny27-nianshou-heading" className="ny27-heading">
              迎回 2027 元旦神兽年兽
            </h2>
            <p className="ny27-lead">
              辞旧迎新之际，火圣双系限定神兽「年兽」降临趣丸岛！携专属大招
              <strong className="ny27-lead-accent">「岁焰神咆」</strong>
              与满编巅峰配置，领取后即刻与你并肩出战。
            </p>

            {/* Sculpted Quality Medallion Strip (No stat spreadsheet!) */}
            <ul className="ny27-medallions" aria-label="满配年兽品质徽印">
              {QUALITY_MEDALLIONS.map(({ id, label, Icon }) => (
                <li key={id} className="ny27-medallion">
                  <Icon size={15} className="ny27-medallion-ic" aria-hidden="true" />
                  <span>{label}</span>
                </li>
              ))}
            </ul>

            {/* Contextual Status Ribbon */}
            {tutorialLocked && !isClaimed ? (
              <div className="ny27-notice ny27-notice--locked" role="status">
                <Lock size={16} aria-hidden="true" />
                <span>已为你保留 2027 元旦限定最高配年兽，完成首抓教学后即可一键迎回！</span>
              </div>
            ) : isClaimed ? (
              <div className="ny27-notice ny27-notice--claimed" role="status">
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>已迎回满配神兽年兽！可在精灵背包、精灵仓库与图鉴中随时查看。</span>
              </div>
            ) : (
              <div className="ny27-deadline-row">
                <Clock size={14} aria-hidden="true" />
                <span>{deadlineNote}</span>
              </div>
            )}

            {errorText && (
              <p className="ny27-error-text" role="alert">
                {errorText}
              </p>
            )}

            {/* Primary Gilded CTA + Secondary Dismiss */}
            <div className="ny27-actions">
              {isClaimed ? (
                <button
                  type="button"
                  className="ny27-cta-primary ny27-cta-primary--done"
                  onClick={handleClose}
                  data-testid="ny27-done-btn"
                >
                  <CheckCircle2 size={19} aria-hidden="true" />
                  <span>已迎回 · 返回冒险</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="ny27-cta-primary"
                    disabled={!canSubmit}
                    onClick={handlePrimaryClick}
                    data-testid="ny27-claim-btn"
                  >
                    {claiming ? (
                      <>
                        <InlineSpinner size={18} tone="ink" />
                        <span>正在迎回神兽…</span>
                      </>
                    ) : tutorialLocked ? (
                      <>
                        <Lock size={18} aria-hidden="true" />
                        <span>完成首抓教学后可领</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={19} aria-hidden="true" />
                        <span>迎回神兽年兽</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    className="ny27-cta-later"
                    disabled={claiming}
                    onClick={handleClose}
                    data-testid="ny27-later-btn"
                  >
                    稍后再领
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
};
