import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  SPLASH_PSD_LAYERS,
  SPLASH_PSD_NOTICE_SLOT,
  SPLASH_PSD_SIDE_WIDGETS,
  SPLASH_PSD_START_WIDGET,
  type SplashPsdRect,
} from '../../data/splashPsdManifest.ts';
import { audio } from '../../engine/audio.ts';
import { SPLASH_BOOT_ASSET_PATHS } from '../../engine/assetPreloader.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { getPwaInstallState, triggerNativeInstallPrompt } from '../../utils/pwaInstall.ts';
import { QuwanLoadingStage } from '../AssetLoadingScreen.tsx';
import { HandPaintedIcon } from '../Icons.tsx';
import { SplashLiveFx } from './SplashLiveFx.tsx';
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
  /** Localhost-only Review Studio hook to preview popovers/modals cleanly */
  initialInfoOpen?: 'fav' | 'desktop' | 'parents' | null;
}

type CoverInfoKey = 'fav' | 'desktop' | 'parents';

const PARENTS_INTRO =
  '《少年精灵王》是专为少年打造的绿色健康精灵养成世界。你可以扮演训练师收服并培育精灵伙伴，与大家一起探索趣丸岛、快乐成长。';

const PARENTS_POINTS: readonly string[] = [
  '绿色健康体验：游戏内无充值扣费项目，专注精灵养成、策略对战与趣味解谜。',
  '保护视力与作息：建议每次游玩 30 分钟后远眺休息，合理安排学习与休息时间。',
  '寓教于乐：趣味答题、属性搭配与图鉴收集融入丰富的百科小知识。',
  '文明友善交流：共同维护健康温暖的趣丸岛，遇到问题可随时告诉我们。',
];

const HEALTH_NOTICE_SEGMENTS: readonly string[] = [
  '健康上网公告：抵制不良游戏',
  '拒绝盗版游戏',
  '注意自我保护',
  '谨防受骗上当',
  '适度游戏益脑',
  '沉迷游戏伤身',
  '合理安排时间',
  '享受健康生活',
];

function boxStyle(box: SplashPsdRect): React.CSSProperties {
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
  initialInfoOpen = null,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [openInfo, setOpenInfo] = useState<CoverInfoKey | null>(initialInfoOpen);

  useEffect(() => {
    setOpenInfo(initialInfoOpen ?? null);
  }, [initialInfoOpen]);
  const [desktopFeedback, setDesktopFeedback] = useState<string | null>(null);
  const [orbHovered, setOrbHovered] = useState(false);
  const [burstSeq, setBurstSeq] = useState(0);
  const [coverProgress, setCoverProgress] = useState<{ ready: boolean; done: number; total: number }>(() => ({
    ready: Boolean(initialInfoOpen),
    done: 0,
    total: SPLASH_BOOT_ASSET_PATHS.length,
  }));
  const handlePrologue = onReplayPrologue ?? onOpenPrologue;
  const showTopTools = useMemo(() => shouldShowTopUtilityBar(), []);
  const pwaState = useMemo(() => getPwaInstallState(), []);
  const macShortcut = useMemo(() => isMacPlatform(), []);

  useEffect(() => {
    if (initialInfoOpen) return undefined;
    const total = SPLASH_BOOT_ASSET_PATHS.length;
    if (total === 0) {
      setCoverProgress({ ready: true, done: 0, total: 0 });
      return undefined;
    }
    let cancelled = false;
    let done = 0;
    let settled = false;

    const finish = () => {
      if (cancelled || settled) return;
      settled = true;
      setCoverProgress({ ready: true, done: total, total });
    };

    const bump = () => {
      if (cancelled || settled) return;
      done += 1;
      if (done >= total) {
        finish();
      } else {
        setCoverProgress({ ready: false, done, total });
      }
    };

    // Safety cap: never block entry beyond 6s even on flaky mobile networks
    const safetyTimer = window.setTimeout(finish, 6000);

    for (const relPath of SPLASH_BOOT_ASSET_PATHS) {
      const img = new Image();
      img.decoding = 'async';
      img.src = assetUrl(relPath);
      if (img.complete && img.naturalWidth > 0) {
        bump();
      } else {
        let counted = false;
        const once = () => {
          if (counted) return;
          counted = true;
          bump();
        };
        img.onload = () => {
          if (typeof img.decode === 'function') {
            img.decode().catch(() => {}).finally(once);
          } else {
            once();
          }
        };
        img.onerror = once;
      }
    }

    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
    };
  }, [initialInfoOpen]);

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
          setDesktopFeedback('已为你保存桌面快捷方式「少年精灵王」，拖到桌面就能双击开玩！');
        }
      });
      return;
    }
    downloadDesktopShortcutUrl();
    setDesktopFeedback('已为你保存桌面快捷方式「少年精灵王」，拖到桌面就能双击开玩！');
  };

  return (
    <div
      ref={rootRef}
      className="spsd-root"
      data-splash-mode="psd-6layer-2013-live"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={() => {
        if (openInfo) setOpenInfo(null);
      }}
    >
      {/* 开屏一瞬的 2013 Flash 漫画亮闪幕帘 */}
      <div aria-hidden="true" className="spsd-open-flash" />

      {/* L1: 1:1 复原的漫画分格 + 右侧黄白放射芒线与原始蓝色箭头背景 */}
      <div
        className="spsd-layer spsd-layer-bg"
        data-psd-layer="l1_background"
        style={boxStyle(SPLASH_PSD_LAYERS.background)}
      >
        <img
          src={assetUrl(SPLASH_PSD_LAYERS.background.src)}
          alt="少年精灵王漫画分格与放射背景"
          draggable={false}
          className="spsd-layer-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
      </div>

      {/* 60fps Canvas 实景动效系统：右侧放射光束 + 中央开始球高频电弧闪电与 22 颗十字星芒 + 手套/Logo 闪光与漂浮星芒 */}
      <SplashLiveFx orbHovered={orbHovered} burstSeq={burstSeq} />

      {/* L2: 左/中景 5 个配角与精灵（独立透明层，含元气浮跃与视差） */}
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

      {/* L3: 右侧前景主角团与核心精灵（独立透明层，含元气呼吸微倾与视差） */}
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

      {/* L6a: 去静帧闪电 + 清理公告槽后的纯净青铜机甲底栏 + 琥珀六角底座 */}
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

      {/* 底部金属凹槽内高清真实矢量文字：彻底消除原位图小字 AI 放大畸变 */}
      <div
        className="spsd-notice-bar"
        role="note"
        aria-label="健康上网公告"
        style={boxStyle(SPLASH_PSD_NOTICE_SLOT)}
      >
        {HEALTH_NOTICE_SEGMENTS.map((seg) => (
          <span key={seg} className="spsd-notice-item">
            {seg}
          </span>
        ))}
      </div>

      {/* L6b: 5 枚独立交互控件（外层响应悬停/按压形变，内层承载进场与柔和呼吸，零 CSS 动画级联冲突） */}
      <button
        type="button"
        className={`spsd-bubble-btn splash-bubble-btn${openInfo === 'fav' ? ' is-active' : ''}`}
        data-psd-widget="fav"
        aria-label="收藏游戏"
        aria-pressed={openInfo === 'fav'}
        style={{
          ...boxStyle(SPLASH_PSD_SIDE_WIDGETS.fav),
          ['--spsd-delay' as string]: '220ms',
          ['--spsd-bob-delay' as string]: '680ms',
        }}
        onClick={(e) => {
          e.stopPropagation();
          toggleInfo('fav');
        }}
      >
        <span className="spsd-bubble-enter">
          <span
            className="spsd-bubble-hover-wrap"
            style={boxStyle(SPLASH_PSD_SIDE_WIDGETS.fav.bubble)}
          >
            <img
              src={assetUrl(SPLASH_PSD_SIDE_WIDGETS.fav.bubble.src)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="spsd-widget-bubble"
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            />
          </span>
          <img
            src={assetUrl(SPLASH_PSD_SIDE_WIDGETS.fav.plaque.src)}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="spsd-widget-plaque"
            style={boxStyle(SPLASH_PSD_SIDE_WIDGETS.fav.plaque)}
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </span>
        <span className="spsd-a11y-text">收藏游戏</span>
      </button>

      <button
        type="button"
        className={`spsd-bubble-btn splash-bubble-btn${openInfo === 'desktop' ? ' is-active' : ''}`}
        data-psd-widget="desktop"
        aria-label="桌面图标"
        aria-pressed={openInfo === 'desktop'}
        style={{
          ...boxStyle(SPLASH_PSD_SIDE_WIDGETS.desktop),
          ['--spsd-delay' as string]: '270ms',
          ['--spsd-bob-delay' as string]: '1830ms',
        }}
        onClick={(e) => {
          e.stopPropagation();
          toggleInfo('desktop');
        }}
      >
        <span className="spsd-bubble-enter">
          <span
            className="spsd-bubble-hover-wrap"
            style={boxStyle(SPLASH_PSD_SIDE_WIDGETS.desktop.bubble)}
          >
            <img
              src={assetUrl(SPLASH_PSD_SIDE_WIDGETS.desktop.bubble.src)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="spsd-widget-bubble"
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            />
          </span>
          <img
            src={assetUrl(SPLASH_PSD_SIDE_WIDGETS.desktop.plaque.src)}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="spsd-widget-plaque"
            style={boxStyle(SPLASH_PSD_SIDE_WIDGETS.desktop.plaque)}
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </span>
        <span className="spsd-a11y-text">桌面图标</span>
      </button>

      <button
        type="button"
        className="spsd-start-btn start-ball-btn"
        data-psd-widget="start"
        aria-label="开始游戏"
        style={boxStyle(SPLASH_PSD_START_WIDGET)}
        onPointerEnter={() => {
          setOrbHovered(true);
          setBurstSeq((n) => n + 1);
        }}
        onPointerLeave={() => setOrbHovered(false)}
        onClick={(e) => {
          e.stopPropagation();
          setBurstSeq((n) => n + 1);
          setOpenInfo(null);
          onStart();
        }}
      >
        <span className="spsd-orb-stage">
          <img
            src={assetUrl(SPLASH_PSD_START_WIDGET.src)}
            alt="开始 START"
            draggable={false}
            className="spsd-widget-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
          <span aria-hidden="true" className="spsd-orb-sheen" />
          <svg
            aria-hidden="true"
            className="spsd-orb-glint"
            viewBox="0 0 40 40"
          >
            <path
              d="M20 2 L24 16 L38 20 L24 24 L20 38 L16 24 L2 20 L16 16 Z"
              fill="#FFFFFF"
            />
          </svg>
        </span>
        <span className="spsd-a11y-text">开始 START</span>
      </button>

      <button
        type="button"
        className="spsd-bubble-btn splash-bubble-btn"
        data-psd-widget="register"
        aria-label="注册账号"
        style={{
          ...boxStyle(SPLASH_PSD_SIDE_WIDGETS.register),
          ['--spsd-delay' as string]: '310ms',
          ['--spsd-bob-delay' as string]: '2980ms',
        }}
        onClick={(e) => {
          e.stopPropagation();
          setOpenInfo(null);
          (onRegister ?? onStart)();
        }}
      >
        <span className="spsd-bubble-enter">
          <span
            className="spsd-bubble-hover-wrap"
            style={boxStyle(SPLASH_PSD_SIDE_WIDGETS.register.bubble)}
          >
            <img
              src={assetUrl(SPLASH_PSD_SIDE_WIDGETS.register.bubble.src)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="spsd-widget-bubble"
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            />
          </span>
          <img
            src={assetUrl(SPLASH_PSD_SIDE_WIDGETS.register.plaque.src)}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="spsd-widget-plaque"
            style={boxStyle(SPLASH_PSD_SIDE_WIDGETS.register.plaque)}
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </span>
        <span className="spsd-a11y-text">注册账号</span>
      </button>

      <button
        type="button"
        className={`spsd-bubble-btn splash-bubble-btn${openInfo === 'parents' ? ' is-active' : ''}`}
        data-psd-widget="parents"
        aria-label="家长须知"
        aria-pressed={openInfo === 'parents'}
        style={{
          ...boxStyle(SPLASH_PSD_SIDE_WIDGETS.parents),
          ['--spsd-delay' as string]: '350ms',
          ['--spsd-bob-delay' as string]: '4130ms',
        }}
        onClick={(e) => {
          e.stopPropagation();
          toggleInfo('parents');
        }}
      >
        <span className="spsd-bubble-enter">
          <span
            className="spsd-bubble-hover-wrap"
            style={boxStyle(SPLASH_PSD_SIDE_WIDGETS.parents.bubble)}
          >
            <img
              src={assetUrl(SPLASH_PSD_SIDE_WIDGETS.parents.bubble.src)}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="spsd-widget-bubble"
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            />
          </span>
          <img
            src={assetUrl(SPLASH_PSD_SIDE_WIDGETS.parents.plaque.src)}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="spsd-widget-plaque"
            style={boxStyle(SPLASH_PSD_SIDE_WIDGETS.parents.plaque)}
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </span>
        <span className="spsd-a11y-text">家长须知</span>
      </button>

      {/* 「收藏游戏」2013 黑曜红金书签卡（锚定在收藏气泡正上方） */}
      {openInfo === 'fav' && (
        <div
          className="spsd-popover spsd-popover--fav"
          role="dialog"
          aria-label="收藏游戏"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="spsd-popover-inner">
            <div className="spsd-popover-head">
              <div className="spsd-popover-head-left">
                <span className="spsd-popover-badge" aria-hidden="true">
                  <HandPaintedIcon name="star" size={14} color="#2A0C02" />
                </span>
                <span className="spsd-popover-title">收藏《少年精灵王》</span>
              </div>
              <button
                type="button"
                className="spsd-close-btn"
                aria-label="关闭收藏提示"
                onClick={() => setOpenInfo(null)}
              >
                ×
              </button>
            </div>
            <div className="spsd-hotkey-strip" aria-label="快捷收藏键位">
              <kbd className="spsd-kbd">{macShortcut ? '⌘ Cmd' : 'Ctrl'}</kbd>
              <span className="spsd-kbd-plus">+</span>
              <kbd className="spsd-kbd">D</kbd>
              <span className="spsd-hotkey-caption">一键加入浏览器书签栏</span>
            </div>
            <p className="spsd-popover-body">
              收藏后每次打开浏览器点一下即可直达趣丸岛，不用再费心找入口啦。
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
          <span className="spsd-popover-tail spsd-popover-tail--fav" aria-hidden="true" />
        </div>
      )}

      {/* 「桌面图标」2013 黑曜红金快捷卡（锚定在桌面图标气泡正上方） */}
      {openInfo === 'desktop' && (
        <div
          className="spsd-popover spsd-popover--desktop"
          role="dialog"
          aria-label="桌面图标"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="spsd-popover-inner">
            <div className="spsd-popover-head">
              <div className="spsd-popover-head-left">
                <span className="spsd-popover-badge" aria-hidden="true">
                  <HandPaintedIcon name="drawerHome" size={14} color="#2A0C02" />
                </span>
                <span className="spsd-popover-title">{pwaState.guideTitle}</span>
              </div>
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
          <span className="spsd-popover-tail spsd-popover-tail--desktop" aria-hidden="true" />
        </div>
      )}

      {/* 「家长须知」2013 皇家红金健康公约弹窗 */}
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
                <div className="spsd-popover-head-left">
                  <span className="spsd-popover-badge" aria-hidden="true">
                    <HandPaintedIcon name="shield" size={14} color="#2A0C02" />
                  </span>
                  <span className="spsd-popover-title">家长须知 · 绿色健康精灵世界</span>
                </div>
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

      {/* Real Splash Cover Preload Progress Curtain — holds until all 15 cover layers decode */}
      {!coverProgress.ready && (
        <QuwanLoadingStage
          title="正在加载趣丸岛首页"
          subtitle={`正在准备封面画面（${coverProgress.done} / ${coverProgress.total}）…`}
          badgeLabel="趣丸岛封面资源加载"
          percent={
            coverProgress.total > 0
              ? Math.min(99, Math.round((coverProgress.done / coverProgress.total) * 100))
              : 0
          }
          zIndex={65}
        />
      )}
    </div>
  );
};
