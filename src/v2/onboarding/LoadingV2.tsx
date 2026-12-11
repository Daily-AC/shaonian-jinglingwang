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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  preloadAssets,
  type AssetPreloadSnapshot,
  type PreloadPackKind,
} from '../../engine/assetPreloader.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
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
import './LoadingV2.css';

export type LoadingV2PresetState = 'loading' | 'mid' | 'complete' | 'error' | 'live';

export interface LoadingV2Props {
  /** Preview preset or live preloader mode */
  presetState?: LoadingV2PresetState;
  /** Initial progress percent when `presetState === 'mid'` */
  initialProgress?: number;
  /** Asset pack to preload when `presetState === 'live'` */
  pack?: PreloadPackKind;
  /** Destination backdrop art (`boot` splash art or target map vista) */
  backdropPath?: string;
  /** Custom primary status copy while loading */
  statusHeading?: string;
  /** Optional scene-specific async prewarm task (reuses 9-ball progress bar for cold map loads) */
  customLoader?: (onProgress: (percent: number, detail: string) => void) => Promise<void>;
  /** Automatically invoke `onComplete` after the 100% golden domino wave */
  autoProceedOnComplete?: boolean;
  /** Proceed into next game scene */
  onComplete: () => void;
  /** Escape hatch (ESC or skip preload on error) */
  onExit: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

const ADVENTURE_TIPS: readonly string[] = [
  '草克水、水克火、火克草——推进蓝星镇主线还会获赠克制属性的第二只主宠。',
  '脚底闪耀彩虹光环的是稀有异色精灵，先压低体力再用高级球更易收服。',
  '15 号公路露天温泉可让随行精灵舒缓恢复，同时持续收获成长经验。',
  '电系技能命中地面系只会造成 1 点伤害，善用属性联防可逆转馆主战。',
  '首次进入会自动缓存岛屿与精灵图鉴至本地，之后切换地图几乎秒开。',
  '周末前往生态区巡游，邂逅稀有异色五品精灵的概率会大幅提升。',
];

const DEMO_STAGE_LABELS: ReadonlyArray<{ minPct: number; text: string }> = [
  { minPct: 0, text: '正在唤醒精灵世界……' },
  { minPct: 24, text: '正在加载精灵图鉴与技能光效……' },
  { minPct: 55, text: '正在铺设源深镇航线与大地图……' },
  { minPct: 82, text: '正在同步随行伙伴与音频舞台……' },
];

const TIP_ROTATE_MS = 4600;
const DEMO_DURATION_MS = 5400;

function demoLabelForPercent(pct: number, fallbackTitle?: string): string {
  if (fallbackTitle) return fallbackTitle;
  let label = DEMO_STAGE_LABELS[0].text;
  for (const step of DEMO_STAGE_LABELS) {
    if (pct >= step.minPct) label = step.text;
  }
  return label;
}

export const LoadingV2: React.FC<LoadingV2Props> = ({
  presetState = 'loading',
  initialProgress = 64,
  pack = 'boot',
  backdropPath = './assets/maps/splash_cover.jpg',
  statusHeading,
  customLoader,
  autoProceedOnComplete = true,
  onComplete,
  onExit,
  onStageReady,
}) => {
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<LoadingPixiController | null>(null);
  const customLoaderRef = useRef(customLoader);
  customLoaderRef.current = customLoader;
  const hasCustomLoader = Boolean(customLoader);
  const runAbortRef = useRef<AbortController | null>(null);
  const rafRef = useRef<number | null>(null);
  const autoProceedTimerRef = useRef<number | null>(null);

  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [runKey, setRunKey] = useState(0);

  const initialComputedPct = useMemo(() => {
    if (presetState === 'complete') return 100;
    if (presetState === 'mid') return Math.max(5, Math.min(95, initialProgress));
    if (presetState === 'error') return 56;
    return 0;
  }, [presetState, initialProgress]);

  const initialComputedStatus: LoadingStageStatus = useMemo(() => {
    if (presetState === 'complete') return 'complete';
    if (presetState === 'error') return 'error';
    return 'loading';
  }, [presetState]);

  const [percent, setPercent] = useState<number>(initialComputedPct);
  const [status, setStatus] = useState<LoadingStageStatus>(initialComputedStatus);
  const [statusLabel, setStatusLabel] = useState<string>(() => {
    if (presetState === 'complete') return '精灵世界已准备就绪！';
    if (presetState === 'error') return '连接有点卡壳，再试一次吧！';
    return demoLabelForPercent(initialComputedPct, statusHeading);
  });
  const [metaText, setMetaText] = useState<string>('');
  const [tipIndex, setTipIndex] = useState(0);
  const [starCount, setStarCount] = useState(0);
  const [pixiContentReady, setPixiContentReady] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [cheerToast, setCheerToast] = useState<string | null>(null);
  const cheerTimerRef = useRef<number | null>(null);
  const exitFadeTimerRef = useRef<number | null>(null);

  useEffect(() => subscribeV2Quality(setQuality), []);

  // ESC escape hatch always stays responsive
  useV2EscapeHatch('v2-loading-esc', true, onExit, 40);

  // Sync quality updates to PixiJS controller
  useEffect(() => {
    controllerRef.current?.setQuality(quality);
  }, [quality]);

  // Mount PixiJS 9-ball interactive stage once
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;

    let cancelled = false;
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

    void mountLoadingPixiStage({
      host,
      initialPercent: initialComputedPct,
      initialStatus: initialComputedStatus,
      quality: getV2QualityState(),
      onInteract: handleInteract,
      onBackendReady: (b) => onStageReady?.({ backend: b }),
      onContentReady: () => {
        if (!cancelled) setPixiContentReady(true);
      },
    }).then((ctrl) => {
      if (cancelled) {
        ctrl.destroy();
        return;
      }
      controllerRef.current = ctrl;
    });

    return () => {
      cancelled = true;
      if (cheerTimerRef.current) window.clearTimeout(cheerTimerRef.current);
      controllerRef.current?.destroy();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push progress & status into PixiJS controller smoothly
  useEffect(() => {
    controllerRef.current?.setProgress(percent, status);
  }, [percent, status]);

  // Rotate floating borderless adventure tips cleanly
  useEffect(() => {
    if (status === 'error') return undefined;
    const id = window.setInterval(() => {
      setTipIndex((i) => (i + 1) % ADVENTURE_TIPS.length);
    }, TIP_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [status]);

  // Helper to finalize loading cleanly — auto-enters directly after golden wave unless statically pinned
  const markComplete = useCallback(
    (finalMeta = '') => {
      setPercent(100);
      setStatus('complete');
      setStatusLabel('精灵世界已准备就绪！');
      setMetaText(finalMeta);
      if (autoProceedOnComplete) {
        if (exitFadeTimerRef.current) window.clearTimeout(exitFadeTimerRef.current);
        if (autoProceedTimerRef.current) window.clearTimeout(autoProceedTimerRef.current);
        const holdMs = quality.reducedMotionActive ? 220 : 540;
        const fadeMs = quality.reducedMotionActive ? 60 : 220;
        exitFadeTimerRef.current = window.setTimeout(() => {
          setIsExiting(true);
        }, holdMs);
        autoProceedTimerRef.current = window.setTimeout(() => {
          onComplete();
        }, holdMs + fadeMs);
      }
    },
    [autoProceedOnComplete, onComplete, quality.reducedMotionActive],
  );

  // Main progress driver: live `preloadAssets` OR smooth interactive demo / pinned review state
  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (exitFadeTimerRef.current) window.clearTimeout(exitFadeTimerRef.current);
    if (autoProceedTimerRef.current) window.clearTimeout(autoProceedTimerRef.current);
    setIsExiting(false);
    runAbortRef.current?.abort();

    const effectivePreset: LoadingV2PresetState =
      runKey > 0 && (presetState === 'error' || presetState === 'complete' || presetState === 'mid')
        ? 'loading'
        : presetState;

    if (effectivePreset === 'mid') {
      const p = Math.max(5, Math.min(95, initialProgress));
      setPercent(p);
      setStatus('loading');
      setStatusLabel(demoLabelForPercent(p, statusHeading));
      setMetaText('火心兔正在为你点亮趣丸岛航标……');
      return undefined;
    }

    if (effectivePreset === 'complete') {
      setPercent(100);
      setStatus('complete');
      setStatusLabel('精灵世界已准备就绪！');
      setMetaText('趣丸岛已经就位，准备出发！');
      return undefined;
    }

    if (effectivePreset === 'error') {
      setPercent(56);
      setStatus('error');
      setStatusLabel('连接有点卡壳，再试一次吧！');
      setMetaText('可点击重新加载，或先跳过预加载直接登岛');
      return undefined;
    }

    if (effectivePreset === 'live' && hasCustomLoader && customLoaderRef.current) {
      let aborted = false;
      const startedAt = performance.now();
      setPercent(8);
      setStatus('loading');
      setStatusLabel(statusHeading ?? '正在载入场景资源……');
      setMetaText('正在加载贴图与骨骼资源……');

      void customLoaderRef.current((rawPct, detail) => {
        if (aborted) return;
        setPercent(Math.max(8, Math.min(98, Math.round(rawPct))));
        if (detail) setMetaText(detail);
      })
        .then(() => {
          if (aborted) return;
          const elapsed = performance.now() - startedAt;
          if (elapsed < 340 && !quality.reducedMotionActive) {
            const sweepStart = performance.now();
            const sweep = (now: number): void => {
              if (aborted) return;
              const t = Math.min(1, (now - sweepStart) / 360);
              const eased = 1 - (1 - t) * (1 - t);
              setPercent(Math.round(24 + eased * 76));
              if (t < 1) {
                rafRef.current = requestAnimationFrame(sweep);
              } else {
                markComplete('场景资源加载完成');
              }
            };
            rafRef.current = requestAnimationFrame(sweep);
          } else {
            markComplete('场景资源加载完成');
          }
        })
        .catch(() => {
          if (aborted) return;
          setStatus('error');
          setStatusLabel('场景资源加载受阻，可点击重试或直接进入');
        });

      return () => {
        aborted = true;
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
      };
    }

    if (effectivePreset === 'live') {
      const ac = new AbortController();
      runAbortRef.current = ac;
      const startedAt = performance.now();
      setPercent(4);
      setStatus('loading');
      setStatusLabel(statusHeading ?? '正在检测本地资源缓存……');
      setMetaText('');

      void preloadAssets({
        pack,
        title: statusHeading,
        signal: ac.signal,
        onProgress: (snap: AssetPreloadSnapshot) => {
          if (ac.signal.aborted) return;
          const pct = Math.max(4, Math.min(99, Math.round(snap.percent)));
          setPercent(pct);
          setStatusLabel(snap.title || demoLabelForPercent(pct, statusHeading));
          setMetaText(
            snap.totalFiles > 0 ? `正在整理岛屿画卷（${snap.doneFiles}/${snap.totalFiles}）` : '',
          );
        },
      })
        .then((finalSnap) => {
          if (ac.signal.aborted) return;
          if (finalSnap.failedFiles > 0 && finalSnap.failedFiles >= Math.max(3, finalSnap.totalFiles * 0.25)) {
            setPercent(Math.max(12, Math.min(94, Math.round(finalSnap.percent))));
            setStatus('error');
            setStatusLabel('连接有点卡壳，再试一次吧！');
            setMetaText('可点击重新加载，或先跳过预加载直接登岛');
            return;
          }

          // Instant cache-hit grace sweep (0.48s) so 9 balls visibly ignite instead of flashing
          const elapsed = performance.now() - startedAt;
          if (elapsed < 420 && !quality.reducedMotionActive) {
            const sweepStart = performance.now();
            const sweep = (now: number): void => {
              const t = Math.min(1, (now - sweepStart) / 480);
              const eased = 1 - (1 - t) * (1 - t);
              const p = Math.round(12 + eased * 88);
              setPercent(p);
              if (t < 1) {
                rafRef.current = requestAnimationFrame(sweep);
              } else {
                markComplete('趣丸岛已经就位，准备出发！');
              }
            };
            rafRef.current = requestAnimationFrame(sweep);
          } else {
            markComplete('趣丸岛已经就位，准备出发！');
          }
        })
        .catch(() => {
          if (ac.signal.aborted) return;
          setStatus('error');
          setStatusLabel('连接有点卡壳，再试一次吧！');
          setMetaText('可点击重新加载，或先跳过预加载直接登岛');
        });

      return () => {
        ac.abort();
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
      };
    }

    // Smooth interactive demo sweep (`loading` default preview)
    controllerRef.current?.reset();
    const startTs = performance.now();
    setPercent(0);
    setStatus('loading');
    setStatusLabel(demoLabelForPercent(0, statusHeading));
    setMetaText('');

    const tickDemo = (now: number): void => {
      const rawT = Math.min(1, (now - startTs) / DEMO_DURATION_MS);
      // Natural game loader curve: quick start, realistic brief mid-settle, crisp finish
      const eased =
        rawT < 0.72
          ? (rawT / 0.72) * 0.78
          : 0.78 + ((rawT - 0.72) / 0.28) * 0.22;
      const pct = Math.min(100, Math.round(eased * 100));
      setPercent(pct);
      setStatusLabel(demoLabelForPercent(pct, statusHeading));
      setMetaText(pct < 100 ? '火心兔正在为你点亮趣丸岛航标……' : '趣丸岛已经就位，准备出发！');

      if (rawT < 1) {
        rafRef.current = requestAnimationFrame(tickDemo);
      } else {
        markComplete('趣丸岛已经就位，准备出发！');
      }
    };

    rafRef.current = requestAnimationFrame(tickDemo);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (exitFadeTimerRef.current) window.clearTimeout(exitFadeTimerRef.current);
      if (autoProceedTimerRef.current) window.clearTimeout(autoProceedTimerRef.current);
    };
  }, [presetState, initialProgress, pack, statusHeading, hasCustomLoader, runKey, markComplete, quality.reducedMotionActive]);

  // Keyboard support: Space hops companion while loading, or confirms when 100% ready
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === ' ' || ev.key === 'Enter') {
        if (status === 'complete') {
          ev.preventDefault();
          onComplete();
        } else if (status === 'loading' && ev.key === ' ') {
          ev.preventDefault();
          controllerRef.current?.triggerCompanionCheer();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status, onComplete]);

  const handleReplayOrRetry = useCallback(() => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore muted audio
    }
    setStarCount(0);
    setRunKey((k) => k + 1);
  }, []);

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
      className={`v2-ld-root v2-ld-root--${status}${isExiting ? ' is-exiting' : ''}${quality.reducedMotionActive ? ' is-reduced-motion' : ''}`}
      data-v2-screen="loading"
      data-v2-loading-status={status}
      data-v2-loading-percent={displayPercent}
      role="region"
      aria-label="少年精灵王加载舞台"
    >
      {/* Sunny daylight full-bleed key-art backdrop with bright warm mist veil */}
      <img
        src={assetUrl(backdropPath)}
        alt=""
        className="v2-ld-backdrop"
        aria-hidden="true"
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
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

        <div className="v2-ld-status-zone">
          <p
            className={`v2-ld-status-title${status === 'complete' ? ' is-complete' : ''}${status === 'error' ? ' is-error' : ''}`}
            data-testid="v2-loading-status"
          >
            {statusLabel}
          </p>
          {metaText && <p className="v2-ld-status-meta">{metaText}</p>}
        </div>

        {/* Recovery or completion hand-painted CTAs */}
        {status === 'error' && (
          <div className="v2-ld-actions" data-testid="v2-loading-error-actions">
            <ActionPlateButton
              tone="gold"
              label="重新加载"
              onClick={handleReplayOrRetry}
              dataAttrs={{ 'data-testid': 'v2-loading-retry' }}
            />
            <ActionPlateButton
              tone="bronze"
              label="先直接进入"
              onClick={onComplete}
              dataAttrs={{ 'data-testid': 'v2-loading-skip' }}
            />
          </div>
        )}

        {status === 'complete' && !autoProceedOnComplete && (
          <div className="v2-ld-actions" data-testid="v2-loading-complete-actions">
            <ActionPlateButton
              tone="sapphire"
              label="进入源深镇"
              onClick={onComplete}
              dataAttrs={{ 'data-testid': 'v2-loading-enter' }}
            />
            <ActionPlateButton
              tone="bronze"
              label="再看一遍充能"
              onClick={handleReplayOrRetry}
              dataAttrs={{ 'data-testid': 'v2-loading-replay' }}
            />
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
