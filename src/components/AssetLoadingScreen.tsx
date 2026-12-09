import React, { useEffect, useMemo, useState } from 'react';
import { assetUrl } from '../utils/assetUrl.ts';
import {
  getPwaInstallState,
  subscribePwaInstall,
  triggerNativeInstallPrompt,
  type PwaInstallState,
} from '../utils/pwaInstall.ts';
import { HandPaintedIcon, SpriteBallIcon } from './Icons.tsx';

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

const DEFAULT_SUBTITLE = '第一次进图会先存到手机里，以后打开秒进不卡顿哦！';

const KID_TIPS: readonly string[] = [
  '小提示：手机横过来玩，画面会大两倍哦！',
  '小提示：所有精灵和服装都会先下载好，遇到其他小伙伴不卡顿！',
  '小提示：觉得手机热可以在右上角「设置」切到省电模式~',
  '小提示：下好的画面会自动存起来，下次打开秒进小岛！',
];

const TIP_ROTATE_MS = 4200;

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
  const [bgLoaded, setBgLoaded] = useState(false);
  const [bgFailed, setBgFailed] = useState(false);
  const [tipIndex, setTipIndex] = useState(0);

  const backdropSrc = useMemo(
    () => assetUrl('./assets/maps/story_prologue_ghibli.jpg'),
    [],
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setTipIndex((prev) => (prev + 1) % KID_TIPS.length);
    }, TIP_ROTATE_MS);
    return () => window.clearInterval(id);
  }, []);

  const clampedPercent = Number.isFinite(percent)
    ? Math.max(0, Math.min(100, percent))
    : 0;
  const displayPercent = Math.round(clampedPercent);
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

  const ribbonLabel = isMultiplayerGate
    ? '多人广场资源预下载'
    : '正在准备冒险小岛';
  const fillComplete = clampedPercent >= 100;

  return (
    <div
      className="ld-gh-root"
      role="status"
      aria-live="polite"
      aria-busy={!fillComplete && !showFailureActions}
    >
      {!bgFailed && (
        <img
          className={`ld-gh-bg-img${bgLoaded ? ' is-ready' : ''}`}
          src={backdropSrc}
          alt=""
          aria-hidden="true"
          decoding="async"
          onLoad={() => setBgLoaded(true)}
          onError={() => setBgFailed(true)}
        />
      )}
      <div className="ld-gh-scrim" aria-hidden="true" />
      <div className="ld-gh-sunbeam" aria-hidden="true" />

      <div className="ld-gh-center">
        <div className="ld-gh-shell">
          <div className="ld-gh-ribbon">
            <span className="ld-gh-ribbon-dot" aria-hidden="true" />
            <span>{ribbonLabel}</span>
            <span className="ld-gh-ribbon-dot" aria-hidden="true" />
          </div>

          <span className="ld-gh-rivet ld-gh-rivet--tl" aria-hidden="true" />
          <span className="ld-gh-rivet ld-gh-rivet--tr" aria-hidden="true" />
          <span className="ld-gh-rivet ld-gh-rivet--bl" aria-hidden="true" />
          <span className="ld-gh-rivet ld-gh-rivet--br" aria-hidden="true" />

          <div className="ld-gh-card">
            <div className="ld-gh-header">
              <div className="ld-gh-ball-stage" aria-hidden="true">
                <div className={`ld-gh-ball-wrap${fillComplete ? ' is-ready' : ''}`}>
                  <SpriteBallIcon size={42} variant="normal" />
                </div>
                <span className="ld-gh-ball-shadow" />
              </div>
              <div className="ld-gh-heading">
                <h2 className="ld-gh-title">{title}</h2>
                <p className="ld-gh-subtitle">{subtitle ?? DEFAULT_SUBTITLE}</p>
              </div>
            </div>

            <div className="ld-gh-progress-row">
              <div
                className="ld-gh-track"
                role="progressbar"
                aria-label={title}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={displayPercent}
              >
                <div
                  className={`ld-gh-fill${fillComplete ? ' is-ready' : ''}`}
                  style={{
                    width: `${clampedPercent}%`,
                    minWidth: clampedPercent > 0 ? '18px' : '0px',
                  }}
                >
                  <span className="ld-gh-fill-gloss" aria-hidden="true" />
                  {!fillComplete && (
                    <span className="ld-gh-fill-sheen" aria-hidden="true" />
                  )}
                </div>
              </div>
              <div className="ld-gh-pct tabular">{displayPercent}%</div>
            </div>

            {hasTelemetry && (
              <div className="ld-gh-stats">
                {hasBytes && (
                  <span className="ld-gh-pill tabular">
                    {formatByteProgress(downloadedBytes ?? 0, totalBytes!)}
                  </span>
                )}
                <span
                  className={`ld-gh-pill tabular${allCached ? ' ld-gh-pill--cache' : ''}`}
                >
                  {allCached
                    ? `秒速命中缓存 ${safeDoneFiles} / ${safeTotalFiles}`
                    : `已存本地 ${safeDoneFiles} / ${safeTotalFiles}`}
                </span>
                {showRoutePill && (
                  <span className="ld-gh-pill tabular">
                    {`线路：${routeName || '直连源'}${speedText ? ` · ${speedText}` : ''}`}
                  </span>
                )}
              </div>
            )}

            {showFailureActions && (
              <div className="ld-gh-recovery">
                <div className="ld-gh-recovery-note">
                  <HandPaintedIcon name="warningSign" size={18} />
                  <span>
                    有 {safeFailedCount} 个小文件没下完，可以点重试或先进入游戏哦
                  </span>
                </div>
                <div className="ld-gh-actions">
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
            )}
          </div>
        </div>

        <div className="ld-gh-tip" aria-live="off">
          <HandPaintedIcon name="sparkle" size={16} />
          <span>{KID_TIPS[tipIndex]}</span>
        </div>
      </div>
    </div>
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
