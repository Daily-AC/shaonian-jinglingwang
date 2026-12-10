import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  SPLASH_PSD_LAYERS,
  SPLASH_PSD_WIDGETS,
  type SplashPsdLayerBox,
} from '../../data/splashPsdManifest.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { getPwaInstallState, triggerNativeInstallPrompt } from '../../utils/pwaInstall.ts';
import { HandPaintedIcon } from '../Icons.tsx';
import '../../styles/splash-psd.css';

export interface SplashScreenProps {
  onStart: () => void;
  onRegister?: () => void;
  onOpenPrologue?: () => void;
  onReplayPrologue?: () => void;
  /** 保留可选属性以兼容外部调用 */
  onOpenMuseum?: () => void;
  onOpenUpdates?: () => void;
  muted: boolean;
  onToggleMute: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

type CoverInfoKey = 'fav' | 'desktop' | 'parents';

const PARENTS_INTRO =
  '《少年精灵王》是专为少年打造的绿色健康精灵养成世界。在这里你可以扮演精灵训练师，收服并培育可爱的精灵伙伴，与大家一起探索趣丸岛、快乐成长。';

const PARENTS_POINTS: readonly string[] = [
  '绿色健康体验：游戏内无充值扣费项目，专注精灵养成、策略对战与趣味解谜。',
  '保护视力与作息：建议每次游玩 30 分钟后远眺休息，合理安排学习与休息时间。',
  '寓教于乐：趣味答题、属性搭配与图鉴收集融入丰富的百科小知识。',
  '文明友善交流：共同维护健康温暖的趣丸岛，遇到问题可随时告诉我们。',
];

function boxStyle(box: SplashPsdLayerBox): React.CSSProperties {
  return {
    left: `${box.leftPct}%`,
    top: `${box.topPct}%`,
    width: `${box.widthPct}%`,
    height: `${box.heightPct}%`,
  };
}

function downloadDesktopShortcutUrl(): void {
  try {
    const targetUrl =
      typeof window !== 'undefined' && window.location?.href
        ? window.location.href
        : 'https://snjlw.z10.dev/';
    const content = `[InternetShortcut]\r\nURL=${targetUrl}\r\n`;
    const blob = new Blob([content], { type: 'application/octet-stream' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = '少年精灵王.url';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  } catch {
    // 忽略浏览器下载限制
  }
}

function shouldShowTopUtilityBar(): boolean {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      return new URLSearchParams(window.location.search).get('splashTools') === '1';
    }
  } catch {
    // 忽略非浏览器环境
  }
  return false;
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  onStart,
  onRegister,
  onOpenPrologue,
  onReplayPrologue,
  onOpenUpdates,
  muted,
  onToggleMute,
  isFullscreen,
  onToggleFullscreen,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [openInfo, setOpenInfo] = useState<CoverInfoKey | null>(null);
  const [desktopFeedback, setDesktopFeedback] = useState<string | null>(null);
  const handlePrologue = onReplayPrologue ?? onOpenPrologue;
  const showTopTools = useMemo(() => shouldShowTopUtilityBar(), []);
  const pwaState = useMemo(() => getPwaInstallState(), []);
  const macShortcut = useMemo(() => isMacPlatform(), []);

  useEffect(() => {
    if (!openInfo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenInfo(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openInfo]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = rootRef.current;
    if (!el || e.pointerType === 'touch') return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    el.style.setProperty('--spsd-px', Math.max(-1, Math.min(1, nx)).toFixed(3));
    el.style.setProperty('--spsd-py', Math.max(-1, Math.min(1, ny)).toFixed(3));
  };

  const handlePointerLeave = () => {
    const el = rootRef.current;
    if (!el) return;
    el.style.setProperty('--spsd-px', '0');
    el.style.setProperty('--spsd-py', '0');
  };

  const toggleInfo = (key: CoverInfoKey) => {
    audio.playSfx('click');
    setDesktopFeedback(null);
    setOpenInfo((prev) => (prev === key ? null : key));
  };

  const handleDesktopAction = () => {
    audio.playSfx('click');
    const latest = getPwaInstallState();
    if (latest.canNativePrompt) {
      void triggerNativeInstallPrompt().then((outcome) => {
        if (outcome === 'accepted') {
          setDesktopFeedback('已添加到桌面，下次点图标就能直接开始冒险啦！');
        } else if (outcome === 'unavailable') {
          downloadDesktopShortcutUrl();
          setDesktopFeedback('已为你下载桌面快捷方式「少年精灵王.url」，拖到桌面就能双击开玩！');
        }
      });
      return;
    }
    downloadDesktopShortcutUrl();
    setDesktopFeedback('已为你下载桌面快捷方式「少年精灵王.url」，拖到桌面就能双击开玩！');
  };

  const startBox = SPLASH_PSD_WIDGETS.start;
  // Slightly wider concentric halo centered strictly behind the Start Orb
  const pulseStyle: React.CSSProperties = {
    left: `${startBox.leftPct - 2.3}%`,
    top: `${startBox.topPct - 4.1}%`,
    width: `${startBox.widthPct + 4.6}%`,
    height: `${startBox.heightPct + 8.2}%`,
  };

  return (
    <div
      ref={rootRef}
      className="spsd-root"
      data-splash-mode="psd-6layer-2013"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={() => {
        if (openInfo) setOpenInfo(null);
      }}
    >
      {/* L1: 纯漫画分格波普底板 + 顶深蓝条 + 向上大箭头 */}
      <div
        className="spsd-layer spsd-layer-bg"
        data-psd-layer="l1_background"
        style={boxStyle(SPLASH_PSD_LAYERS.background)}
      >
        <img
          src={assetUrl(SPLASH_PSD_LAYERS.background.src)}
          alt="少年精灵王漫画分格背景"
          draggable={false}
          className="spsd-layer-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
      </div>

      {/* L2: 左/中景 5 个配角与精灵（独立透明层，含微浮与视差） */}
      <div
        className="spsd-layer spsd-layer-side"
        data-psd-layer="l2_side_elves"
        style={boxStyle(SPLASH_PSD_LAYERS.sideElves)}
      >
        <div className="spsd-layer-side-inner">
          <img
            src={assetUrl(SPLASH_PSD_LAYERS.sideElves.src)}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="spsd-layer-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </div>
      </div>

      {/* L3: 右侧前景主角团与核心精灵（独立透明层，含呼吸动效与视差） */}
      <div
        className="spsd-layer spsd-layer-hero"
        data-psd-layer="l3_hero_cast"
        style={boxStyle(SPLASH_PSD_LAYERS.heroCast)}
      >
        <div className="spsd-layer-hero-inner">
          <img
            src={assetUrl(SPLASH_PSD_LAYERS.heroCast.src)}
            alt="少年精灵王主角团"
            draggable={false}
            className="spsd-layer-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </div>
      </div>

      {/* L4: 顶部居中「少年精灵王」火焰书法主 Logo */}
      <div
        className="spsd-layer spsd-layer-logo"
        data-psd-layer="l4_game_logo"
        style={boxStyle(SPLASH_PSD_LAYERS.gameLogo)}
      >
        <div className="spsd-layer-logo-inner">
          <img
            src={assetUrl(SPLASH_PSD_LAYERS.gameLogo.src)}
            alt="少年精灵王"
            draggable={false}
            className="spsd-layer-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </div>
      </div>

      {/* L5: 左上角「终极测试 华丽开启」独立热替换主题大字 */}
      <div
        className="spsd-layer spsd-layer-promo"
        data-psd-layer="l5_promo_title"
        style={boxStyle(SPLASH_PSD_LAYERS.promoTitle)}
      >
        <div className="spsd-layer-promo-inner">
          <img
            src={assetUrl(SPLASH_PSD_LAYERS.promoTitle.src)}
            alt="终极测试 华丽开启"
            draggable={false}
            className="spsd-layer-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </div>
      </div>

      {/* 可选顶栏工具条（默认关闭以保持 1:1 纯净官方画面，URL 带 ?splashTools=1 时展示） */}
      {showTopTools && (
        <div className="spsd-top-bar-tools" onClick={(e) => e.stopPropagation()}>
          <div className="spsd-top-bar-group">
            {handlePrologue && (
              <button
                type="button"
                className="spsd-navy-pill"
                onClick={handlePrologue}
                aria-label="开场动画"
              >
                开场动画
              </button>
            )}
            {onOpenUpdates && (
              <button
                type="button"
                className="spsd-navy-pill"
                onClick={onOpenUpdates}
                aria-label="更新公告"
              >
                更新公告
              </button>
            )}
          </div>
          <div className="spsd-top-bar-group">
            <button
              type="button"
              className="spsd-navy-pill"
              onClick={onToggleMute}
              aria-label={muted ? '开启声音' : '静音'}
            >
              <HandPaintedIcon name={muted ? 'soundOff' : 'soundOn'} size={14} />
              <span>{muted ? '已静音' : '声音'}</span>
            </button>
            <button
              type="button"
              className="spsd-navy-pill"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? '退出全屏' : '全屏'}
            >
              <HandPaintedIcon
                name={isFullscreen ? 'fullscreenExit' : 'fullscreenEnter'}
                size={13}
              />
              <span>{isFullscreen ? '退出全屏' : '全屏'}</span>
            </button>
          </div>
        </div>
      )}

      {/* L6a: 底部无损复原青铜机甲底栏 + 六角底座 + 金色电光环 + 健康上网公告条 */}
      <div
        className="spsd-layer spsd-layer-dock"
        data-psd-layer="l6_dock_base"
        style={boxStyle(SPLASH_PSD_LAYERS.dockBase)}
      >
        <img
          src={assetUrl(SPLASH_PSD_LAYERS.dockBase.src)}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="spsd-layer-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
      </div>

      {/* 中央「开始 START」球背后脉动金光柔晕 */}
      <div aria-hidden="true" className="spsd-start-pulse" style={pulseStyle} />

      {/* L6b: 5 枚独立透明 RGBA 交互控件（精确对齐 PSD 坐标，悬停抬升零底栏撕裂） */}
      <button
        type="button"
        className={`spsd-bubble-btn splash-bubble-btn${openInfo === 'fav' ? ' is-active' : ''}`}
        data-psd-widget="fav"
        aria-label="收藏游戏"
        aria-pressed={openInfo === 'fav'}
        style={{
          ...boxStyle(SPLASH_PSD_WIDGETS.fav),
          ['--spsd-delay' as string]: '200ms',
        }}
        onClick={(e) => {
          e.stopPropagation();
          toggleInfo('fav');
        }}
      >
        <img
          src={assetUrl(SPLASH_PSD_WIDGETS.fav.src)}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="spsd-widget-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
        <span className="spsd-a11y-text">收藏游戏</span>
      </button>

      <button
        type="button"
        className={`spsd-bubble-btn splash-bubble-btn${openInfo === 'desktop' ? ' is-active' : ''}`}
        data-psd-widget="desktop"
        aria-label="桌面图标"
        aria-pressed={openInfo === 'desktop'}
        style={{
          ...boxStyle(SPLASH_PSD_WIDGETS.desktop),
          ['--spsd-delay' as string]: '250ms',
        }}
        onClick={(e) => {
          e.stopPropagation();
          toggleInfo('desktop');
        }}
      >
        <img
          src={assetUrl(SPLASH_PSD_WIDGETS.desktop.src)}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="spsd-widget-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
        <span className="spsd-a11y-text">桌面图标</span>
      </button>

      <button
        type="button"
        className="spsd-start-btn start-ball-btn"
        data-psd-widget="start"
        aria-label="开始游戏"
        style={boxStyle(SPLASH_PSD_WIDGETS.start)}
        onClick={(e) => {
          e.stopPropagation();
          setOpenInfo(null);
          onStart();
        }}
      >
        <img
          src={assetUrl(SPLASH_PSD_WIDGETS.start.src)}
          alt="开始 START"
          draggable={false}
          className="spsd-widget-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
        <span className="spsd-a11y-text">开始 START</span>
      </button>

      <button
        type="button"
        className="spsd-bubble-btn splash-bubble-btn"
        data-psd-widget="register"
        aria-label="注册账号"
        style={{
          ...boxStyle(SPLASH_PSD_WIDGETS.register),
          ['--spsd-delay' as string]: '280ms',
        }}
        onClick={(e) => {
          e.stopPropagation();
          setOpenInfo(null);
          (onRegister ?? onStart)();
        }}
      >
        <img
          src={assetUrl(SPLASH_PSD_WIDGETS.register.src)}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="spsd-widget-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
        <span className="spsd-a11y-text">注册账号</span>
      </button>

      <button
        type="button"
        className={`spsd-bubble-btn splash-bubble-btn${openInfo === 'parents' ? ' is-active' : ''}`}
        data-psd-widget="parents"
        aria-label="家长须知"
        aria-pressed={openInfo === 'parents'}
        style={{
          ...boxStyle(SPLASH_PSD_WIDGETS.parents),
          ['--spsd-delay' as string]: '320ms',
        }}
        onClick={(e) => {
          e.stopPropagation();
          toggleInfo('parents');
        }}
      >
        <img
          src={assetUrl(SPLASH_PSD_WIDGETS.parents.src)}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="spsd-widget-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
        <span className="spsd-a11y-text">家长须知</span>
      </button>

      {/* 「收藏游戏」2013 黑曜金边气泡卡 */}
      {openInfo === 'fav' && (
        <div
          className="spsd-popover"
          role="dialog"
          aria-label="收藏游戏"
          style={{ left: 32 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="spsd-popover-inner">
            <div className="spsd-popover-head">
              <span className="spsd-popover-title">收藏《少年精灵王》</span>
              <button
                type="button"
                className="spsd-close-btn"
                aria-label="关闭收藏提示"
                onClick={() => setOpenInfo(null)}
              >
                ×
              </button>
            </div>
            <p className="spsd-popover-body">
              按下键盘 {macShortcut ? '⌘ + D' : 'Ctrl + D'} 即可把趣丸岛收藏到书签栏，下次点一下就能马上回来和精灵玩耍！
            </p>
            <div className="spsd-popover-actions">
              <button
                type="button"
                className="spsd-gold-cta"
                onClick={() => setOpenInfo(null)}
              >
                我知道了
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 「桌面图标」2013 黑曜金边气泡卡（支持一键安装或下载快捷方式） */}
      {openInfo === 'desktop' && (
        <div
          className="spsd-popover"
          role="dialog"
          aria-label="桌面图标"
          style={{ left: 220, width: 356 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="spsd-popover-inner">
            <div className="spsd-popover-head">
              <span className="spsd-popover-title">{pwaState.guideTitle}</span>
              <button
                type="button"
                className="spsd-close-btn"
                aria-label="关闭桌面图标提示"
                onClick={() => setOpenInfo(null)}
              >
                ×
              </button>
            </div>
            <p className="spsd-popover-body">
              {desktopFeedback ?? pwaState.guideTip}
            </p>
            {!desktopFeedback && (
              <ol className="spsd-popover-steps">
                {pwaState.guideSteps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            )}
            <div className="spsd-popover-actions">
              <button
                type="button"
                className="spsd-gold-cta"
                onClick={handleDesktopAction}
              >
                {pwaState.canNativePrompt ? '立即添加到桌面' : '保存桌面快捷方式'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 「家长须知」2013 黑曜金边健康公约弹窗 */}
      {openInfo === 'parents' && (
        <div
          className="spsd-modal-scrim"
          role="dialog"
          aria-modal="true"
          aria-label="家长须知"
          onClick={() => setOpenInfo(null)}
        >
          <div
            className="spsd-modal-shell"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="spsd-modal-panel">
              <div className="spsd-popover-head">
                <span className="spsd-popover-title">家长须知 · 绿色健康精灵世界</span>
                <button
                  type="button"
                  className="spsd-close-btn"
                  aria-label="关闭家长须知"
                  onClick={() => setOpenInfo(null)}
                >
                  ×
                </button>
              </div>
              <p className="spsd-modal-intro">{PARENTS_INTRO}</p>
              <ol className="spsd-modal-list">
                {PARENTS_POINTS.map((point, idx) => (
                  <li key={idx}>{point}</li>
                ))}
              </ol>
              <div className="spsd-modal-foot">
                <button
                  type="button"
                  className="spsd-gold-cta"
                  onClick={() => setOpenInfo(null)}
                >
                  我知道了
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
