/**
 * Clean-Room V2 2.2 Unified 9-Ball Loading Screen (`loading_9balls` + `loading_assets`).
 *
 * Merges boot/scene loading and local asset caching into one cohesive 1280×720 stage:
 *   - Atmospheric dimmed key-art backdrop (zero blur flash, zero boxed chrome)
 *   - PixiJS v8 + GSAP iconic 2014 9-ball discrete crimson-gold charge row
 *   - Optically anchored starter companion hopping orb-to-orb with tactile starlight play
 *   - Floating big-type percentage, status copy & borderless rotating adventure tips
 *   - Complete 5-state resilience (loading / instant-cache / complete / error-retry / reduced-motion)
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import { useV2FocusTrap } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import {
  getV2QualityState,
  subscribeV2Quality,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import {
  mountLoadingPixiStage,
  type LoadingInteractEvent,
  type LoadingPixiController,
  type LoadingStageStatus,
} from './loadingPixi.ts';
import { attachEntryEffects } from './entryEffects.ts';
import { SunnyMuteButton } from './SunnyMuteButton.tsx';
import './LoadingV2.css';

export interface LoadingV2Props {
  percent: number;
  heading: string;
  subtitle?: string;
  metaText: string;
  onRetry?: () => void;
  onContinueAnyway?: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

const ADVENTURE_TIPS: readonly string[] = [
  '草克水、水克火、火克草。记住属性克制，挑战道馆更轻松！',
  '脚底闪耀彩虹光环的是稀有异色精灵，先压低体力再用高级球更易收服。',
  '15 号公路露天温泉可让随行精灵舒缓恢复，同时持续收获成长经验。',
  '电系技能命中地面系只会造成 1 点伤害，善用属性联防可逆转馆主战。',
  '首次进入会自动缓存岛屿与精灵图鉴至本地，之后切换地图几乎秒开。',
  '周末前往生态区巡游，邂逅稀有异色五品精灵的概率会大幅提升。',
];

// App owns the preloader, including retries, cancellation and the completion transition.
export const LoadingV2: React.FC<LoadingV2Props> = ({
  percent, heading, subtitle, metaText, onRetry, onContinueAnyway, onStageReady,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  useV2FocusTrap(rootRef, true);
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<LoadingPixiController | null>(null);
  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const status: LoadingStageStatus = onRetry || onContinueAnyway
    ? 'error' : percent >= 100 ? 'complete' : 'loading';
  const latest = useRef({ percent, status });
  latest.current = { percent, status };
  const [tipIndex, setTipIndex] = useState(0);
  const [starCount, setStarCount] = useState(0);
  const [pixiContentReady, setPixiContentReady] = useState(false);
  const [cheerToast, setCheerToast] = useState<string | null>(null);
  const cheerTimerRef = useRef<number | null>(null);
  useEffect(() => subscribeV2Quality(setQuality), []);
  // Sync quality updates to PixiJS controller
  useEffect(() => {
    controllerRef.current?.setQuality(quality);
  }, [quality]);

  // Mount PixiJS 9-ball interactive stage once
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;

    const handleInteract = (ev: LoadingInteractEvent): void => {
      try {
        audio.playSfx(ev.kind === 'companion' ? 'badge' : 'click');
      } catch {
        // Silent fallback in headless / muted sessions
      }
      setStarCount(ev.starCount);
      if (ev.kind === 'companion' && ev.companionName) {
        setCheerToast(`${ev.companionName} 为充能注入了星光！`);
        if (cheerTimerRef.current) window.clearTimeout(cheerTimerRef.current);
        cheerTimerRef.current = window.setTimeout(() => setCheerToast(null), 1800);
      }
    };

    const dispose = attachEntryEffects(host, mountLoadingPixiStage({
      host,
      initialPercent: latest.current.percent,
      initialStatus: latest.current.status,
      quality: getV2QualityState(),
      onInteract: handleInteract,
    }), (ctrl) => {
      controllerRef.current = ctrl;
      setPixiContentReady(Boolean(ctrl && ctrl.backend !== 'canvas_fallback'));
      ctrl?.setProgress(latest.current.percent, latest.current.status);
    }, onStageReady);

    return () => {
      if (cheerTimerRef.current) window.clearTimeout(cheerTimerRef.current);
      dispose();
    };
  }, []);

  // Push progress & status into PixiJS controller smoothly
  useEffect(() => {
    controllerRef.current?.setProgress(percent, status);
  }, [percent, status]);

  const handleCycleTip = useCallback(() => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore muted audio
    }
    setTipIndex((i) => (i + 1) % ADVENTURE_TIPS.length);
  }, []);

  const displayPercent = Math.max(0, Math.min(100, Math.round(percent)));
  const litBallsCount = displayPercent >= 100 ? 9 : Math.floor((displayPercent / 100) * 9);
  const activeBallIdx = Math.min(8, litBallsCount);
  const companionLeftPx = 264 + activeBallIdx * 94;

  return (
    <div
      ref={rootRef}
      onErrorCapture={(e) => {
        if (e.target instanceof HTMLImageElement) applyLocalAssetFallback(e.target);
      }}
      className={`v2-ld-root v2-ld-root--${status}${quality.reducedMotionActive ? ' is-reduced-motion' : ''}`}
      data-v2-screen="loading"
      data-v2-loading-status={status}
      data-v2-loading-percent={displayPercent}
      role="region"
      aria-label="少年精灵王加载舞台"
    >
      {/* Sunny daylight full-bleed key-art backdrop with bright warm mist veil */}
      <img
        src={assetUrl('./assets/maps/splash_cover.jpg')}
        alt=""
        className="v2-ld-backdrop"
        aria-hidden="true"
      />
      <div className="v2-ld-scrim" aria-hidden="true" />

      {/* Frame-0 instant painted 9-ball & companion fallback (zero cold-start blank void before Pixi paints) */}
      {!pixiContentReady && (
        <div className="v2-ld-instant-stage" aria-hidden="true">
          <div className="v2-ld-instant-rail">
            <div
              className="v2-ld-instant-rail-fill"
              style={{ width: `${displayPercent}%` }}
            />
          </div>
          <div className="v2-ld-instant-balls">
            {Array.from({ length: 9 }).map((_, idx) => {
              const isLit = idx < litBallsCount;
              const isActive = idx === activeBallIdx && displayPercent < 100;
              return (
                <div key={idx} className="v2-ld-instant-ball-slot">
                  {(isLit || isActive) && (
                    <img
                      src={assetUrl('./assets/v2/loading/ball_corona.png')}
                      alt=""
                      className="v2-ld-instant-corona"
                    />
                  )}
                  <img
                    src={assetUrl(
                      isLit
                        ? './assets/v2/loading/ball_lit.png'
                        : './assets/v2/loading/ball_dormant.png',
                    )}
                    alt=""
                    className="v2-ld-instant-ball"
                  />
                </div>
              );
            })}
          </div>
          <img
            src={assetUrl('./assets/sprites/huoxintu.png')}
            alt=""
            className="v2-ld-instant-companion"
            style={{ left: `${companionLeftPx}px` }}
          />
        </div>
      )}

      {/* Live PixiJS v8 interactive 9-ball & optically anchored companion stage */}
      <div
        ref={pixiHostRef}
        className="v2-ld-pixi-host"
        data-testid="v2-loading-pixi-host"
      />

      {/* Error comic sweat-drop emote anchored near perched companion */}
      {status === 'error' && (
        <img
          src={assetUrl('./assets/v2/story/emote_sweat.png')}
          alt=""
          aria-hidden="true"
          className="v2-ld-error-sweat"
          style={{ left: `${companionLeftPx + 36}px` }}
        />
      )}

      {/* Top-right sound toggle */}
      <div className="v2-ld-top-tools">
        <SunnyMuteButton dataTestId="v2-loading-mute-toggle" />
      </div>

      {/* Sunny comic typography & painted tip ribbon */}
      <div className="v2-ld-overlay">
        <div className="v2-ld-percent-row" aria-live="polite">
          <span
            className={`v2-ld-percent-num${status === 'complete' ? ' is-complete' : ''}${status === 'error' ? ' is-error' : ''}`}
            data-testid="v2-loading-percent"
          >
            {displayPercent}%
          </span>
          {starCount > 0 && (
            <span className="v2-ld-star-counter" data-testid="v2-loading-stars">
              ✦ ×{starCount}
            </span>
          )}
        </div>

        {cheerToast && (
          <div className="v2-ld-cheer-toast" role="status">
            {cheerToast}
          </div>
        )}

        <div className="v2-ld-status-zone" tabIndex={-1} data-v2-autofocus="true">
          <p
            className={`v2-ld-status-title${status === 'complete' ? ' is-complete' : ''}${status === 'error' ? ' is-error' : ''}`}
            data-testid="v2-loading-status"
          >
            {heading}
          </p>
          {subtitle && <p className="v2-ld-status-meta">{subtitle}</p>}
          {metaText && <p className="v2-ld-status-meta">{metaText}</p>}
        </div>

        {status === 'error' && (
          <div className="v2-ld-actions" data-testid="v2-loading-error-actions">
            {onRetry && <ActionPlateButton
              tone="gold"
              label="重试"
              onClick={onRetry}
              dataAttrs={{ 'data-testid': 'v2-loading-retry' }}
            />}
            {onContinueAnyway && <ActionPlateButton
              tone="bronze"
              label="继续进入"
              onClick={onContinueAnyway}
              dataAttrs={{ 'data-testid': 'v2-loading-skip' }}
            />}
          </div>
        )}

        {/* Painted sunny cream adventure tip ribbon (hidden during error recovery) */}
        {status !== 'error' && (
          <button
            type="button"
            className="v2-ld-tip-btn"
            onClick={handleCycleTip}
            data-testid="v2-loading-tip"
          >
            <img
              src={assetUrl('./assets/v2/overworld/sunny_quest_pill.png')}
              alt=""
              className="v2-ld-tip-bg"
              aria-hidden="true"
            />
            <img
              src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
              alt=""
              className="v2-ld-tip-star-img"
              aria-hidden="true"
            />
            <span className="v2-ld-tip-text">{ADVENTURE_TIPS[tipIndex]}</span>
          </button>
        )}
      </div>
    </div>
  );
};

export default LoadingV2;
