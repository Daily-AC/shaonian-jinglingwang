import React, { useEffect, useMemo, useRef, useState } from 'react';
import { audio } from '../engine/audio.ts';
import { assetUrl } from '../utils/assetUrl.ts';
import {
  getPwaInstallState,
  subscribePwaInstall,
  triggerNativeInstallPrompt,
  type PwaInstallState,
} from '../utils/pwaInstall.ts';
import { HandPaintedIcon, SpriteBallIcon } from './Icons.tsx';
import '../styles/flash-2013-onboarding.css';

export interface AssetLoadingScreenProps {
  title: string;
  subtitle?: string;
  percent: number; // 0..100
  doneFiles?: number;
  totalFiles?: number;
  cachedHits?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBps?: number;
  mirrorLabel?: string;
  originOnly?: boolean;
  failedCount?: number;
  onRetry?: () => void;
  onContinueAnyway?: () => void;
  isMultiplayerGate?: boolean;
}

const DEFAULT_SUBTITLE = '首次进入会缓存岛屿与精灵资源，下次秒进不卡顿哦！';

const LOADING_ADVENTURE_TIPS: readonly string[] = [
  '小贴士：电系技能攻击地面系精灵只会造成 1 点伤害哦！',
  '小贴士：在 15 号公路泡温泉可以获得满满经验，还能顺便休息一下！',
  '小贴士：脚底闪着彩虹光环的是稀有异色精灵，千万别放过！',
  '小贴士：初始伙伴会一直陪伴你冒险，记得常给它喂甜甜圈升级！',
  '小贴士：周六日前往生态区，邂逅稀有异色精灵的概率更高哦！',
  '小贴士：下载好的画面会自动存到设备里，下次打开秒进趣丸岛！',
];

const TIP_ROTATE_MS = 3800;
const BALL_COUNT = 9;

interface SkyStarOrb {
  id: number;
  xPct: number;
  yPct: number;
  tone: 'gold' | 'aqua' | 'ruby';
  delaySec: number;
}

interface SkyBurst {
  id: number;
  xPct: number;
  yPct: number;
}

const INITIAL_SKY_ORBS: readonly SkyStarOrb[] = [
  { id: 1, xPct: 14, yPct: 26, tone: 'gold', delaySec: 0 },
  { id: 2, xPct: 28, yPct: 19, tone: 'aqua', delaySec: 0.7 },
  { id: 3, xPct: 50, yPct: 16, tone: 'ruby', delaySec: 1.3 },
  { id: 4, xPct: 73, yPct: 21, tone: 'gold', delaySec: 0.4 },
  { id: 5, xPct: 86, yPct: 30, tone: 'aqua', delaySec: 1.1 },
];

function formatByteProgress(doneBytes: number, totalBytes: number): string {
  const safeTotal = Math.max(0, totalBytes);
  const safeDone = Math.min(safeTotal, Math.max(0, doneBytes));
  const mb = 1024 * 1024;
  if (safeTotal >= mb) {
    return `${(safeDone / mb).toFixed(1)} / ${(safeTotal / mb).toFixed(1)} MB`;
  }
  const kb = 1024;
  return `${Math.round(safeDone / kb)} / ${Math.max(1, Math.round(safeTotal / kb))} KB`;
}

function formatSpeed(speedBps: number | undefined): string {
  if (!speedBps || !Number.isFinite(speedBps) || speedBps <= 0) return '';
  const mb = 1024 * 1024;
  if (speedBps >= mb) {
    return `${(speedBps / mb).toFixed(1)} MB/s`;
  }
  if (speedBps >= 1024) {
    return `${Math.round(speedBps / 1024)} KB/s`;
  }
  return `${Math.round(speedBps)} B/s`;
}

export interface QuwanLoadingStageProps {
  title: string;
  subtitle?: string;
  badgeLabel?: string;
  percent: number;
  tips?: readonly string[];
  telemetry?: React.ReactNode;
  recovery?: React.ReactNode;
  zIndex?: number;
}

/**
 * Unified 2013 Quwan Island Loading Shell (shared by 9-ball screen & asset preloader):
 * - Full-bleed Quwan Adventure Island panoramic art backdrop
 * - True discrete 9-ball lighting (ZERO clipPath slicing any ball in half!)
 * - Lightweight interactive Star-Orb sky mini-toy to eliminate perceived latency
 * - Sleek dark translucent bottom tip band with smooth crossfading copy
 */
export const QuwanLoadingStage: React.FC<QuwanLoadingStageProps> = ({
  title,
  subtitle,
  badgeLabel = '趣丸岛航线加载中',
  percent,
  tips = LOADING_ADVENTURE_TIPS,
  telemetry,
  recovery,
  zIndex,
}) => {
  const [tipIndex, setTipIndex] = useState(0);
  const [orbs, setOrbs] = useState<SkyStarOrb[]>(() => [...INITIAL_SKY_ORBS]);
  const [bursts, setBursts] = useState<SkyBurst[]>([]);
  const [poppedCount, setPoppedCount] = useState(0);
  const nextIdRef = useRef(20);
  const timersRef = useRef<number[]>([]);

  const backdropSrc = useMemo(
    () => assetUrl('./assets/ui/v2_2013/loading_panorama_bg.c58961a9.jpg'),
    [],
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setTipIndex((prev) => (prev + 1) % tips.length);
    }, TIP_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [tips.length]);

  useEffect(() => {
    return () => {
      for (const tid of timersRef.current) {
        window.clearTimeout(tid);
      }
      timersRef.current = [];
    };
  }, []);

  const clampedPercent = Number.isFinite(percent)
    ? Math.max(0, Math.min(100, percent))
    : 0;
  const displayPercent = Math.round(clampedPercent);
  // Discrete whole-ball lighting: each ball lights up cleanly at 1/9..9/9 thresholds (GAME-11 fix!)
  const litBalls =
    clampedPercent >= 99.5
      ? BALL_COUNT
      : Math.min(BALL_COUNT, Math.floor((clampedPercent / 100) * BALL_COUNT));
  const chargingIndex = litBalls < BALL_COUNT && clampedPercent > 0 ? litBalls : -1;

  const handlePopOrb = (orb: SkyStarOrb) => {
    audio.playSfx('coin');
    setPoppedCount((c) => c + 1);
    setOrbs((prev) => prev.filter((item) => item.id !== orb.id));

    const burstId = nextIdRef.current++;
    setBursts((prev) => [...prev, { id: burstId, xPct: orb.xPct, yPct: orb.yPct }]);
    const cleanTimer = window.setTimeout(() => {
      setBursts((prev) => prev.filter((b) => b.id !== burstId));
    }, 580);

    const respawnTimer = window.setTimeout(() => {
      const tones: Array<'gold' | 'aqua' | 'ruby'> = ['gold', 'aqua', 'ruby'];
      const id = nextIdRef.current++;
      const xPct = 10 + Math.round(Math.random() * 80);
      const yPct = 15 + Math.round(Math.random() * 20);
      const tone = tones[id % tones.length];
      setOrbs((prev) => [...prev, { id, xPct, yPct, tone, delaySec: (id % 5) * 0.35 }]);
    }, 950);

    timersRef.current.push(cleanTimer, respawnTimer);
  };

  return (
    <div
      className="f13w-load-root"
      role="progressbar"
      aria-label={title}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={displayPercent}
      style={zIndex !== undefined ? { zIndex } : undefined}
    >
      <img
        src={backdropSrc}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="f13w-load-bg"
      />
      <div className="f13w-load-scrim" aria-hidden="true" />

      {/* Interactive Sky Star-Orbs (lightweight perceived-latency mini-toy!) */}
      <div className="f13w-sky-layer" aria-label="加载互动星光球">
        {orbs.map((orb) => (
          <button
            key={orb.id}
            type="button"
            className={`f13w-sky-orb f13w-sky-orb--${orb.tone}`}
            style={{
              left: `${orb.xPct}%`,
              top: `${orb.yPct}%`,
              animationDelay: `${orb.delaySec}s`,
            }}
            aria-label="点亮星光球"
            title="点一点收集星光！"
            onClick={() => handlePopOrb(orb)}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <polygon
                points="10,1.5 12.4,7.6 18.5,10 12.4,12.4 10,18.5 7.6,12.4 1.5,10 7.6,7.6"
                fill="#FFFDF2"
              />
            </svg>
          </button>
        ))}
        {bursts.map((b) => (
          <span
            key={b.id}
            className="f13w-sky-burst"
            style={{ left: `${b.xPct}%`, top: `${b.yPct}%` }}
            aria-hidden="true"
          >
            +1 ★
          </span>
        ))}
      </div>

      {/* Top Strip: Route Badge & Interactive Starlight Counter */}
      <div className="f13w-load-top">
        <div className="f13w-load-brand">
          <SpriteBallIcon size={18} variant="normal" />
          <span>{badgeLabel}</span>
        </div>
        <div className="f13w-sky-score tabular">
          <HandPaintedIcon name="sparkle" size={14} color="#FFE46B" />
          <span>
            {poppedCount > 0 ? `已点亮星光 × ${poppedCount}` : '点一点空中的星光球吧'}
          </span>
        </div>
      </div>

      {/* Center Console: Title + 9-Ball Discrete Progress Rail + Optional Telemetry/Recovery */}
      <div className="f13w-load-center">
        <div className="f13w-load-heading">
          <div className="f13w-load-title-row">
            <h2 className="f13w-load-title">{title}</h2>
            <span className="f13w-load-pct tabular">{displayPercent}%</span>
          </div>
          {subtitle && <p className="f13w-load-sub">{subtitle}</p>}
        </div>

        <div className="f13w-9ball-dock" data-progress={displayPercent}>
          <div className="f13w-9ball-row">
            {Array.from({ length: BALL_COUNT }).map((_, i) => {
              const isLit = i < litBalls;
              const isCharging = i === chargingIndex;
              return (
                <div
                  key={i}
                  className={`f13w-ball-slot${isLit ? ' f13w-ball-slot--lit' : isCharging ? ' f13w-ball-slot--charging' : ''}`}
                >
                  <SpriteBallIcon
                    size={46}
                    variant={isLit ? 'normal' : 'dim'}
                  />
                  {isLit && (
                    <svg className="f13w-ball-spark" viewBox="0 0 18 18" aria-hidden="true">
                      <polygon
                        points="9,1 11.2,6.8 17,9 11.2,11.2 9,17 6.8,11.2 1,9 6.8,6.8"
                        fill="#FFF6A8"
                        stroke="#240802"
                        strokeWidth="1.2"
                      />
                    </svg>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {telemetry}
        {recovery}
      </div>

      {/* Bottom Translucent Vignette Adventure Tip Ribbon (zero plastic yellow box!) */}
      <div className="f13w-tip-bar" aria-live="off">
        <HandPaintedIcon name="sparkle" size={16} color="#FFE46B" />
        <span key={tipIndex} className="f13w-tip-text">
          {tips[tipIndex]}
        </span>
      </div>
    </div>
  );
};

export const AssetLoadingScreen: React.FC<AssetLoadingScreenProps> = ({
  title,
  subtitle,
  percent,
  doneFiles,
  totalFiles,
  cachedHits,
  downloadedBytes,
  totalBytes,
  speedBps,
  mirrorLabel,
  originOnly,
  failedCount,
  onRetry,
  onContinueAnyway,
  isMultiplayerGate = false,
}) => {
  const safeTotalFiles =
    typeof totalFiles === 'number' && Number.isFinite(totalFiles) && totalFiles > 0
      ? Math.round(totalFiles)
      : 0;
  const safeDoneFiles =
    typeof doneFiles === 'number' && Number.isFinite(doneFiles) && doneFiles >= 0
      ? Math.min(safeTotalFiles || Math.round(doneFiles), Math.round(doneFiles))
      : 0;
  const safeCachedHits =
    typeof cachedHits === 'number' && Number.isFinite(cachedHits) && cachedHits > 0
      ? Math.round(cachedHits)
      : 0;
  const safeFailedCount =
    typeof failedCount === 'number' && Number.isFinite(failedCount) && failedCount > 0
      ? Math.round(failedCount)
      : 0;

  const hasTelemetry = safeTotalFiles > 0;
  const hasBytes =
    typeof totalBytes === 'number' && Number.isFinite(totalBytes) && totalBytes > 0;
  const allCached = safeDoneFiles > 0 && safeCachedHits >= safeDoneFiles;
  const speedText = formatSpeed(speedBps);
  const routeName = originOnly ? '直连源' : (mirrorLabel?.trim() || '');
  const showRoutePill = Boolean(routeName || speedText);
  const showFailureActions =
    safeFailedCount > 0 && Boolean(onRetry || onContinueAnyway);

  return (
    <QuwanLoadingStage
      title={title}
      subtitle={subtitle ?? DEFAULT_SUBTITLE}
      badgeLabel={isMultiplayerGate ? '多人广场资源预下载' : '正在准备冒险小岛'}
      percent={percent}
      zIndex={95}
      telemetry={
        hasTelemetry ? (
          <div className="f13w-telemetry-row">
            {hasBytes && (
              <span className="f13w-telemetry-pill tabular">
                {formatByteProgress(downloadedBytes ?? 0, totalBytes!)}
              </span>
            )}
            <span
              className={`f13w-telemetry-pill tabular${allCached ? ' f13w-telemetry-pill--ok' : ''}`}
            >
              {allCached
                ? `秒速命中缓存 ${safeDoneFiles} / ${safeTotalFiles}`
                : `已存本地 ${safeDoneFiles} / ${safeTotalFiles}`}
            </span>
            {showRoutePill && (
              <span className="f13w-telemetry-pill tabular">
                {`线路：${routeName || '直连源'}${speedText ? ` · ${speedText}` : ''}`}
              </span>
            )}
          </div>
        ) : undefined
      }
      recovery={
        showFailureActions ? (
          <div className="f13w-recovery-card">
            <div className="f13w-recovery-msg">
              <HandPaintedIcon name="warningSign" size={18} />
              <span>
                有 {safeFailedCount} 个小文件没下完，可以点重试或先进入游戏哦
              </span>
            </div>
            <div className="f13w-recovery-actions">
              {onRetry && (
                <button
                  type="button"
                  className="ld-gh-btn ld-gh-btn--gold"
                  onClick={onRetry}
                >
                  <HandPaintedIcon name="refresh" size={17} color="#1E0B03" />
                  <span>重试未完成 ({safeFailedCount})</span>
                </button>
              )}
              {onContinueAnyway && (
                <button
                  type="button"
                  className="ld-gh-btn ld-gh-btn--wood"
                  onClick={onContinueAnyway}
                >
                  <span>先进入游戏</span>
                </button>
              )}
            </div>
          </div>
        ) : undefined
      }
    />
  );
};

export interface MobilePortraitBarProps {
  onEnterLandscapeFullscreen: () => void;
  onDismiss?: () => void;
  message?: string;
  buttonLabel?: string;
  className?: string;
}

const PhoneRotateIcon: React.FC = () => (
  <svg
    width="26"
    height="26"
    viewBox="0 0 32 32"
    className="mob-gh-rotate-svg"
    aria-hidden="true"
  >
    {/* Hand-painted rotated phone outline */}
    <rect
      x="5"
      y="10"
      width="18"
      height="12"
      rx="3"
      fill="#FFF7DF"
      stroke="#1E0B03"
      strokeWidth="2.4"
      transform="rotate(-14 14 16)"
    />
    <rect
      x="8"
      y="12.5"
      width="11.5"
      height="7"
      rx="1.2"
      fill="#63B8EE"
      stroke="#1E0B03"
      strokeWidth="1.4"
      transform="rotate(-14 14 16)"
    />
    {/* Warm golden rotation arrow */}
    <path
      d="M20.5 6.2A10.5 10.5 0 0 1 27.6 15.8"
      fill="none"
      stroke="#FFE474"
      strokeWidth="2.6"
      strokeLinecap="round"
    />
    <path
      d="M24.2 14.3L27.9 16.9L29.3 12.6"
      fill="none"
      stroke="#FFE474"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const HomeShortcutIcon: React.FC<{ color?: string }> = ({ color = '#FFFDF2' }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
    <rect
      x="5"
      y="2.5"
      width="14"
      height="19"
      rx="3"
      fill="none"
      stroke={color}
      strokeWidth="2.4"
    />
    <path
      d="M12 7.5V15.5M8 11.5H16"
      stroke={color}
      strokeWidth="2.4"
      strokeLinecap="round"
    />
  </svg>
);

export const MobilePortraitBar: React.FC<MobilePortraitBarProps> = ({
  onEnterLandscapeFullscreen,
  onDismiss,
  message = '横过来玩画面大 2 倍！',
  buttonLabel = '全屏横屏',
  className,
}) => {
  const [pwaState, setPwaState] = useState<PwaInstallState>(() => getPwaInstallState());
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    setPwaState(getPwaInstallState());
    return subscribePwaInstall((next) => {
      setPwaState(next);
      if (next.isStandalone) setGuideOpen(false);
    });
  }, []);

  const handleSaveToDesktop = () => {
    if (pwaState.canNativePrompt) {
      void triggerNativeInstallPrompt().then((outcome) => {
        if (outcome === 'unavailable') {
          setGuideOpen(true);
        }
      });
      return;
    }
    setGuideOpen((open) => !open);
  };

  const hasDualActions = !pwaState.isStandalone;

  return (
    <div
      className={className ? `mob-gh-portrait-wrap ${className}` : 'mob-gh-portrait-wrap'}
      role="region"
      aria-label="横屏游玩提示"
    >
      <div className={hasDualActions ? 'mob-gh-portrait-bar mob-gh-portrait-bar--dual' : 'mob-gh-portrait-bar'}>
        <div className="mob-gh-portrait-top">
          <div className="mob-gh-portrait-main">
            <span className="mob-gh-portrait-icon" aria-hidden="true">
              <PhoneRotateIcon />
            </span>
            <span className="mob-gh-portrait-text">{message}</span>
          </div>

          {hasDualActions && onDismiss && (
            <button
              type="button"
              className="mob-gh-portrait-dismiss"
              onClick={onDismiss}
              aria-label="收起横屏提示"
              title="收起提示"
            >
              <HandPaintedIcon name="close" size={13} color="#FFF3A8" />
            </button>
          )}
        </div>

        <div className={hasDualActions ? 'mob-gh-portrait-actions mob-gh-portrait-actions--grid' : 'mob-gh-portrait-actions'}>
          <button
            type="button"
            className="mob-gh-portrait-btn"
            onClick={onEnterLandscapeFullscreen}
          >
            <HandPaintedIcon name="fullscreenEnter" size={14} color="#1E0B03" />
            <span>{buttonLabel}</span>
          </button>
          {hasDualActions && (
            <button
              type="button"
              className="mob-gh-portrait-btn mob-gh-portrait-btn--save"
              onClick={handleSaveToDesktop}
              aria-expanded={guideOpen}
            >
              <HomeShortcutIcon color="#FFFDF2" />
              <span>存到桌面</span>
            </button>
          )}
          {!hasDualActions && onDismiss && (
            <button
              type="button"
              className="mob-gh-portrait-dismiss"
              onClick={onDismiss}
              aria-label="收起横屏提示"
              title="收起提示"
            >
              <HandPaintedIcon name="close" size={13} color="#FFF3A8" />
            </button>
          )}
        </div>
      </div>

      {!pwaState.isStandalone && guideOpen && (
        <div className="mob-gh-install-card" role="note" aria-label="添加到桌面步骤">
          <div className="mob-gh-install-head">
            <span className="mob-gh-install-title">
              <HandPaintedIcon name="sparkle" size={15} color="#C26B10" />
              <span>{pwaState.guideTitle}</span>
            </span>
            <button
              type="button"
              className="mob-gh-install-close"
              onClick={() => setGuideOpen(false)}
              aria-label="关闭添加步骤"
            >
              <HandPaintedIcon name="close" size={12} color="#4A1E05" />
            </button>
          </div>
          <ol className="mob-gh-install-steps">
            {pwaState.guideSteps.map((step, idx) => (
              <li key={idx} className="mob-gh-install-step">
                <span className="mob-gh-install-num tabular">{idx + 1}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          <div className="mob-gh-install-tip">{pwaState.guideTip}</div>
        </div>
      )}
    </div>
  );
};

export default AssetLoadingScreen;
