import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { NewYearNianshouStatusResponse } from '../../shared/newYearNianshou.ts';
import { audio } from '../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl, getNextAssetFallback } from '../utils/assetUrl.ts';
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

const CROWN_STAR_INDICES = [0, 1, 2, 3, 4] as const;

/** Must stay strictly identical to the portrait `@media` breakpoint in `NewYearNianshouModal.css`. */
export const NY27_PORTRAIT_MEDIA_QUERY = '(max-width: 680px) and (orientation: portrait)';
const NY27_FRAME_LANDSCAPE_PATH = './assets/ui/ny27_frame_ornament.png';
const NY27_FRAME_PORTRAIT_PATH = './assets/ui/ny27_frame_ornament_portrait.png';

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

  const handleFrameError = (ev: React.SyntheticEvent<HTMLImageElement>) => {
    const img = ev.currentTarget;
    const failingUrl = img.currentSrc || img.getAttribute('src') || '';
    const sourceEl = img.parentElement?.querySelector('source');
    if (sourceEl && failingUrl.includes('ny27_frame_ornament_portrait')) {
      const next = getNextAssetFallback(failingUrl, NY27_FRAME_PORTRAIT_PATH);
      if (next && sourceEl.srcset !== next) {
        sourceEl.srcset = next;
        return;
      }
    }
    applyLocalAssetFallback(img);
  };

  const laterText =
    status.phase === 'grace'
      ? '稍后再领 · 元旦资格已锁定，1 月 10 日 23:59 前均可补领'
      : '稍后再领 · 元旦资格已锁定，1 月 10 日前均可补领';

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
        className="ny27-stage"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ny27-nianshou-heading"
        data-testid="ny27-nianshou-modal"
      >
        {/* Inner Clipped Canvas: strictly inset inside the opaque lacquer-gold rails (0 leaked corner pixels!) */}
        <div className="ny27-canvas" aria-hidden="true">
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
          <div className="ny27-canvas-mist" />
        </div>

        {/* Ornate Hand-Painted Frame Overlay (single fetch via <picture>: 900x1560 portrait vs 16:9 landscape) */}
        <picture className="ny27-frame-picture" aria-hidden="true">
          <source
            media={NY27_PORTRAIT_MEDIA_QUERY}
            srcSet={assetUrl(NY27_FRAME_PORTRAIT_PATH)}
          />
          <img
            src={assetUrl(NY27_FRAME_LANDSCAPE_PATH)}
            alt=""
            className="ny27-frame-overlay"
            draggable={false}
            aria-hidden="true"
            onError={handleFrameError}
          />
        </picture>

        {/* Floating Hand-Painted Blue-Gold Close Medallion */}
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

        {/* Open Theatrical Poster Content (Zero SaaS cards, zero white pills, zero wireframe icons) */}
        <div className="ny27-content">
          <h2 id="ny27-nianshou-heading" className="ny27-sr-only">
            2027 元旦盛典 · 神兽年兽
          </h2>

          {/* Left Stage (Center on Portrait): Shiny Nianshou + 5 Crown Stars + Hand-Painted Scroll Nameplate */}
          <div className="ny27-hero-stage">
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

            <div className="ny27-stars-row" aria-label="五品异色五冠星徽">
              {CROWN_STAR_INDICES.map((idx) => (
                <img
                  key={idx}
                  src={assetUrl(
                    idx === 4
                      ? './assets/v2/battle/hud_star_rainbow.png'
                      : './assets/v2/battle/hud_star_gold.png',
                  )}
                  alt=""
                  className={`ny27-star-img${idx === 4 ? ' ny27-star-img--rainbow' : ''}`}
                  draggable={false}
                  aria-hidden="true"
                />
              ))}
            </div>

            <div className="ny27-name-plaque">
              <img
                src={assetUrl('./assets/ui/ny27_name_plaque.png')}
                alt=""
                className="ny27-plaque-bg"
                draggable={false}
                aria-hidden="true"
                onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
              />
              <div className="ny27-plaque-inner">
                <span className="ny27-dex-num">No.{status.summary.dexId}</span>
                <strong className="ny27-pet-name">{status.summary.name}</strong>
                <span className="ny27-type-orb ny27-type-orb--fire" aria-label="火系">
                  火
                </span>
                <span className="ny27-type-orb ny27-type-orb--holy" aria-label="圣系">
                  圣
                </span>
              </div>
            </div>
          </div>

          {/* Right Column (Split Top Logo + Bottom Copy/CTA on Portrait via CSS Grid) */}
          <div className="ny27-title-wrap">
            <img
              src={assetUrl('./assets/ui/ny27_title_logo.png')}
              alt="2027 元旦盛典 · 神兽年兽"
              className="ny27-title-img"
              draggable={false}
              onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
            />
          </div>

          <div className="ny27-cta-stage">
            <div className="ny27-copy-rule" aria-hidden="true">
              <span className="ny27-rule-line" />
              <span className="ny27-rule-gem" />
              <span className="ny27-rule-line" />
            </div>

            <p className="ny27-spec-line ny27-spec-line--primary">
              黄金三星 · Lv.100 五品异色 · 6×31 全满 · 6 优秀护符
            </p>
            <p className="ny27-spec-line ny27-spec-line--secondary">
              携专属大招「岁焰神咆」 · 元旦假期免费直发
            </p>

            {tutorialLocked && !isClaimed && (
              <p className="ny27-status-note ny27-status-note--locked" role="status">
                已为你保留 2027 元旦限定最高配年兽，完成首抓教学后即可一键迎回
              </p>
            )}
            {isClaimed && (
              <p className="ny27-status-note ny27-status-note--claimed" role="status">
                已迎回满配神兽年兽！可在精灵背包、仓库与图鉴中随时查看
              </p>
            )}
            {errorText && (
              <p className="ny27-error-text" role="alert">
                {errorText}
              </p>
            )}

            <div className="ny27-actions">
              {isClaimed ? (
                <button
                  type="button"
                  className="ny27-jade-btn ny27-jade-btn--done"
                  onClick={handleClose}
                  data-testid="ny27-done-btn"
                >
                  <img
                    src={assetUrl('./assets/ui/ny27_cta_button.png')}
                    alt=""
                    className="ny27-jade-bg"
                    draggable={false}
                    aria-hidden="true"
                    onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
                  />
                  <span className="ny27-jade-label">已迎回 · 返回冒险</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="ny27-jade-btn"
                    disabled={!canSubmit}
                    onClick={handlePrimaryClick}
                    data-testid="ny27-claim-btn"
                  >
                    <img
                      src={assetUrl('./assets/ui/ny27_cta_button.png')}
                      alt=""
                      className="ny27-jade-bg"
                      draggable={false}
                      aria-hidden="true"
                      onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
                    />
                    <span className="ny27-jade-label">
                      {claiming ? (
                        <>
                          <InlineSpinner size={18} tone="ink" />
                          <span>正在迎回神兽…</span>
                        </>
                      ) : tutorialLocked ? (
                        '完成首抓教学后可领'
                      ) : (
                        '迎回神兽年兽'
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="ny27-later-link"
                    disabled={claiming}
                    onClick={handleClose}
                    data-testid="ny27-later-btn"
                  >
                    {laterText}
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
