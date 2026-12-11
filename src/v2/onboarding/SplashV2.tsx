/**
 * Clean-Room V2 2.1 Splash Cover & 3 Hand-Painted Auxiliary Overlays
 * (`splash`, `splash_fav`, `splash_desktop`, `splash_parents`).
 *
 * Preserves 100% of the approved 6-layer PSD cover art, calm 4.4s breathing cadence,
 * live electric/sunburst/sparkle canvas FX, pointer parallax & razor-sharp DOM health notice,
 * while rebuilding all 3 auxiliary popovers (`收藏游戏`, `桌面图标`, `家长须知`) with bespoke
 * hand-painted plaques (`tooltip_plaque.png`, `settle_frame_panel.png`, `btn_plate_gold.png`),
 * Big-Type/Big-Icon readability (`>= 15px` floor), GSAP spring motion, focus traps & ESC stack.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SPLASH_PSD_LAYERS,
  SPLASH_PSD_NOTICE_SLOT,
  SPLASH_PSD_SIDE_WIDGETS,
  SPLASH_PSD_START_WIDGET,
  type SplashPsdRect,
} from '../../data/splashPsdManifest.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { getPwaInstallState, triggerNativeInstallPrompt } from '../../utils/pwaInstall.ts';
import { ActionPlateButton, getSunnyTile9SliceStyle } from '../postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  createV2Timeline,
  getV2QualityState,
  subscribeV2Quality,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import { mountSplashLiveFx, type SplashFxController } from './splashLiveFx.ts';
import './SplashV2.css';

export type SplashInfoOverlayKey = 'fav' | 'desktop' | 'parents';

export interface SplashV2Props {
  onStart: () => void;
  onRegister?: () => void;
  onExitToHub?: () => void;
  initialInfoOpen?: SplashInfoOverlayKey | null;
}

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

interface ParentsPillar {
  id: string;
  title: string;
  body: string;
  iconPath: string;
}

const PARENTS_PILLARS: readonly ParentsPillar[] = [
  {
    id: 'free',
    title: '零充值扣费',
    body: '游戏内无任何充值扣费项目，专注精灵养成、策略对战与趣味探索。',
    iconPath: './assets/v2/postbattle/settle_ev_shield.png',
  },
  {
    id: 'vision',
    title: '护眼与作息',
    body: '建议每次游玩 30 分钟后远眺休息，劳逸结合、规律作息。',
    iconPath: './assets/v2/battle/hud_star_gold.png',
  },
  {
    id: 'learn',
    title: '寓教于乐',
    body: '趣味百科问答、属性搭配与精灵图鉴收集融入丰富的自然小知识。',
    iconPath: './assets/v2/battle/hud_star_rainbow.png',
  },
  {
    id: 'warm',
    title: '文明友善岛',
    body: '一起守护健康温暖的趣丸岛，游玩遇到任何问题都可以随时反馈。',
    iconPath: './assets/v2/overworld/spot_heal.png',
  },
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
    // Ignore browser download restrictions
  }
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
}

export const SplashV2: React.FC<SplashV2Props> = ({
  onStart,
  onRegister,
  onExitToHub,
  initialInfoOpen = null,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sunCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const orbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fxCtrlRef = useRef<SplashFxController | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [openInfo, setOpenInfo] = useState<SplashInfoOverlayKey | null>(initialInfoOpen);
  const [desktopFeedback, setDesktopFeedback] = useState<string | null>(null);

  const pwaState = useMemo(() => getPwaInstallState(), []);
  const macShortcut = useMemo(() => isMacPlatform(), []);

  useEffect(() => {
    setOpenInfo(initialInfoOpen ?? null);
  }, [initialInfoOpen]);

  useEffect(() => subscribeV2Quality(setQuality), []);

  useEffect(() => {
    const sun = sunCanvasRef.current;
    const orb = orbCanvasRef.current;
    const fg = fgCanvasRef.current;
    if (!sun || !orb || !fg) return undefined;

    const ctrl = mountSplashLiveFx(sun, orb, fg, getV2QualityState());
    fxCtrlRef.current = ctrl;
    return () => {
      ctrl.destroy();
      fxCtrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    fxCtrlRef.current?.setQuality(quality);
  }, [quality]);

  // GSAP crisp spring entry whenever one of the 3 auxiliary popovers opens
  useEffect(() => {
    const el = popoverRef.current;
    if (!openInfo || !el || quality.reducedMotionActive) return undefined;
    const tl = createV2Timeline();
    tl.fromTo(
      el,
      { opacity: 0, y: 12, scale: 0.94 },
      { opacity: 1, y: 0, scale: 1, duration: 0.24, ease: 'back.out(1.6)' },
    );
    return () => {
      tl.kill();
    };
  }, [openInfo, quality.reducedMotionActive]);

  const closeOverlay = useCallback(() => {
    audio.playSfx('uiClose');
    setOpenInfo(null);
  }, []);

  useV2FocusTrap(popoverRef, openInfo !== null);
  useV2EscapeHatch('v2-splash-info-esc', openInfo !== null, closeOverlay, 58);
  useV2EscapeHatch(
    'v2-splash-hub-esc',
    openInfo === null && Boolean(onExitToHub),
    () => onExitToHub?.(),
    24,
  );

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = rootRef.current;
    if (!el || e.pointerType === 'touch' || quality.reducedMotionActive) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    el.style.setProperty('--v2sp-px', Math.max(-1, Math.min(1, nx)).toFixed(3));
    el.style.setProperty('--v2sp-py', Math.max(-1, Math.min(1, ny)).toFixed(3));
  };

  const handlePointerLeave = () => {
    const el = rootRef.current;
    if (!el) return;
    el.style.setProperty('--v2sp-px', '0');
    el.style.setProperty('--v2sp-py', '0');
  };

  const toggleInfo = (key: SplashInfoOverlayKey) => {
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
          audio.playSfx('badge');
          setDesktopFeedback('已添加到桌面，下次点图标就能直接开玩！');
        } else if (outcome === 'unavailable') {
          downloadDesktopShortcutUrl();
          audio.playSfx('badge');
          setDesktopFeedback('已保存桌面快捷方式「少年精灵王.url」，拖到桌面双击即玩！');
        }
      });
      return;
    }
    downloadDesktopShortcutUrl();
    audio.playSfx('badge');
    setDesktopFeedback('已保存桌面快捷方式「少年精灵王.url」，拖到桌面双击即玩！');
  };

  const reducedClass = quality.reducedMotionActive ? ' v2-sp-root--reduced' : '';

  return (
    <div
      ref={rootRef}
      className={`v2-sp-root${reducedClass}`}
      data-v2-screen="splash"
      data-v2-splash-info={openInfo ?? 'none'}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={() => {
        if (openInfo) setOpenInfo(null);
      }}
    >
      {/* Opening comic bright flash curtain */}
      <div aria-hidden="true" className="v2-sp-open-flash" />

      {/* L1: 6-Layer PSD Background */}
      <div className="v2-sp-layer v2-sp-layer--bg" style={boxStyle(SPLASH_PSD_LAYERS.background)}>
        <img
          src={assetUrl(SPLASH_PSD_LAYERS.background.src)}
          alt="少年精灵王漫画分格与放射背景"
          draggable={false}
          className="v2-sp-layer-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
      </div>

      {/* 60fps Live FX Canvases: Sunburst (z=1), Orb Electric Corona (z=7), Foreground Sparkles (z=10) */}
      <canvas ref={sunCanvasRef} aria-hidden="true" className="v2-sp-fx v2-sp-fx--sunburst" />
      <canvas ref={orbCanvasRef} aria-hidden="true" className="v2-sp-fx v2-sp-fx--orb" />
      <canvas ref={fgCanvasRef} aria-hidden="true" className="v2-sp-fx v2-sp-fx--fg" />

      {/* L2: Left/Mid Side Elves */}
      <div className="v2-sp-layer v2-sp-layer--side" style={boxStyle(SPLASH_PSD_LAYERS.sideElves)}>
        <div className="v2-sp-layer-side-inner">
          <img
            src={assetUrl(SPLASH_PSD_LAYERS.sideElves.src)}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="v2-sp-layer-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </div>
      </div>

      {/* L3: Right Foreground Hero Cast */}
      <div className="v2-sp-layer v2-sp-layer--hero" style={boxStyle(SPLASH_PSD_LAYERS.heroCast)}>
        <div className="v2-sp-layer-hero-inner">
          <img
            src={assetUrl(SPLASH_PSD_LAYERS.heroCast.src)}
            alt="少年精灵王主角团"
            draggable={false}
            className="v2-sp-layer-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </div>
      </div>

      {/* L4: Center-Top Flame Calligraphy Logo */}
      <div className="v2-sp-layer v2-sp-layer--logo" style={boxStyle(SPLASH_PSD_LAYERS.gameLogo)}>
        <div className="v2-sp-layer-logo-inner">
          <img
            src={assetUrl(SPLASH_PSD_LAYERS.gameLogo.src)}
            alt="少年精灵王"
            draggable={false}
            className="v2-sp-layer-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </div>
      </div>

      {/* L5: Upper-Left Promo Title */}
      <div className="v2-sp-layer v2-sp-layer--promo" style={boxStyle(SPLASH_PSD_LAYERS.promoTitle)}>
        <div className="v2-sp-layer-promo-inner">
          <img
            src={assetUrl(SPLASH_PSD_LAYERS.promoTitle.src)}
            alt="终极测试 华丽开启"
            draggable={false}
            className="v2-sp-layer-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        </div>
      </div>

      {/* L6a: Bronze Mecha Bottom Dock */}
      <div className="v2-sp-layer v2-sp-layer--dock" style={boxStyle(SPLASH_PSD_LAYERS.dockBase)}>
        <img
          src={assetUrl(SPLASH_PSD_LAYERS.dockBase.src)}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="v2-sp-layer-img"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
      </div>

      {/* Crisp DOM Health Notice seated inside bottom bronze slot */}
      <div
        className="v2-sp-notice-bar"
        role="note"
        aria-label="健康上网公告"
        style={boxStyle(SPLASH_PSD_NOTICE_SLOT)}
      >
        {HEALTH_NOTICE_SEGMENTS.map((seg) => (
          <span key={seg} className="v2-sp-notice-item">
            {seg}
          </span>
        ))}
      </div>

      {/* L6b: 4 Side Floating Bubble Widgets + Central Start Orb */}
      {(
        [
          { key: 'fav', label: '收藏游戏', delay: '220ms', bobDelay: '680ms' },
          { key: 'desktop', label: '桌面图标', delay: '270ms', bobDelay: '1830ms' },
          { key: 'register', label: '注册账号', delay: '310ms', bobDelay: '2980ms' },
          { key: 'parents', label: '家长须知', delay: '350ms', bobDelay: '4130ms' },
        ] as const
      ).map((w) => {
        const spec = SPLASH_PSD_SIDE_WIDGETS[w.key];
        const isActive = openInfo === w.key;
        return (
          <button
            key={w.key}
            type="button"
            className={`v2-sp-bubble-btn${isActive ? ' v2-sp-bubble-btn--active' : ''}`}
            data-v2-splash-widget={w.key}
            aria-label={w.label}
            aria-pressed={w.key === 'register' ? undefined : isActive}
            style={{
              ...boxStyle(spec),
              ['--v2sp-delay' as string]: w.delay,
              ['--v2sp-bob-delay' as string]: w.bobDelay,
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (w.key === 'register') {
                audio.playSfx('click');
                setOpenInfo(null);
                (onRegister ?? onStart)();
              } else {
                toggleInfo(w.key);
              }
            }}
          >
            <span className="v2-sp-bubble-enter">
              <span className="v2-sp-bubble-hover-wrap" style={boxStyle(spec.bubble)}>
                <img
                  src={assetUrl(spec.bubble.src)}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  className="v2-sp-widget-bubble"
                  onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                />
              </span>
              <img
                src={assetUrl(spec.plaque.src)}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="v2-sp-widget-plaque"
                style={boxStyle(spec.plaque)}
                onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              />
            </span>
            <span className="v2-sp-a11y-text">{w.label}</span>
          </button>
        );
      })}

      {/* Central Start Orb (calm 4.4s breathing sync + hover electric surge) */}
      <button
        type="button"
        className="v2-sp-start-btn"
        data-v2-splash-widget="start"
        aria-label="开始游戏"
        style={boxStyle(SPLASH_PSD_START_WIDGET)}
        onPointerEnter={() => {
          fxCtrlRef.current?.setOrbHovered(true);
          fxCtrlRef.current?.triggerBurst();
        }}
        onPointerLeave={() => fxCtrlRef.current?.setOrbHovered(false)}
        onClick={(e) => {
          e.stopPropagation();
          audio.playSfx('click');
          fxCtrlRef.current?.triggerBurst();
          setOpenInfo(null);
          onStart();
        }}
      >
        <span className="v2-sp-orb-stage">
          <img
            src={assetUrl(SPLASH_PSD_START_WIDGET.src)}
            alt="开始 START"
            draggable={false}
            className="v2-sp-widget-img"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
          <span aria-hidden="true" className="v2-sp-orb-sheen" />
          <svg aria-hidden="true" className="v2-sp-orb-glint" viewBox="0 0 40 40">
            <path d="M20 2 L24 16 L38 20 L24 24 L20 38 L16 24 L2 20 L16 16 Z" fill="#FFFFFF" />
          </svg>
        </span>
        <span className="v2-sp-a11y-text">开始 START</span>
      </button>

      {/* ── Overlay 1: 「收藏游戏」 Sunny Hand-Painted Plaque (`splash_fav`) ── */}
      {openInfo === 'fav' && (
        <div
          ref={popoverRef}
          className="v2-sp-popover v2-sp-popover--fav"
          role="dialog"
          aria-label="收藏游戏"
          data-v2-splash-overlay="fav"
          onClick={(e) => e.stopPropagation()}
        >
          <img
            src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
            alt=""
            className="v2-sp-plaque-bg"
            aria-hidden="true"
          />
          <button
            type="button"
            className="v2-sp-close-x v2-sp-close-x--corner"
            aria-label="关闭收藏提示"
            onClick={closeOverlay}
          >
            <img
              src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
              alt=""
              className="v2-sp-close-img"
            />
          </button>
          <div className="v2-sp-popover-inner">
            <div className="v2-sp-popover-head">
              <img
                src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
                alt=""
                className="v2-sp-popover-icon"
              />
              <h3 className="v2-sp-popover-title">收藏《少年精灵王》</h3>
            </div>

            <div
              className="v2-sp-hotkey-row"
              aria-label="快捷收藏键位"
              style={getSunnyTile9SliceStyle(22, 12)}
            >
              <div className="v2-sp-hotkey-inner">
                <kbd className="v2-sp-kbd">{macShortcut ? '⌘ Cmd' : 'Ctrl'}</kbd>
                <span className="v2-sp-kbd-plus">+</span>
                <kbd className="v2-sp-kbd">D</kbd>
                <span className="v2-sp-hotkey-note">一键加入书签栏</span>
              </div>
            </div>

            <p className="v2-sp-popover-body">
              收藏后每次打开浏览器点一下就能直达趣丸岛，不用再找入口。
            </p>

            <div className="v2-sp-popover-foot">
              <ActionPlateButton
                tone="gold"
                size="sm"
                label="我知道了"
                onClick={closeOverlay}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Overlay 2: 「桌面图标」 Sunny Hand-Painted Plaque (`splash_desktop`) ── */}
      {openInfo === 'desktop' && (
        <div
          ref={popoverRef}
          className="v2-sp-popover v2-sp-popover--desktop"
          role="dialog"
          aria-label="桌面图标"
          data-v2-splash-overlay="desktop"
          onClick={(e) => e.stopPropagation()}
        >
          <img
            src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
            alt=""
            className="v2-sp-plaque-bg"
            aria-hidden="true"
          />
          <button
            type="button"
            className="v2-sp-close-x v2-sp-close-x--corner"
            aria-label="关闭桌面图标提示"
            onClick={closeOverlay}
          >
            <img
              src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
              alt=""
              className="v2-sp-close-img"
            />
          </button>
          <div className="v2-sp-popover-inner">
            <div className="v2-sp-popover-head">
              <img
                src={assetUrl('./assets/v2/postbattle/settle_ev_shield.png')}
                alt=""
                className="v2-sp-popover-icon"
              />
              <h3 className="v2-sp-popover-title">{pwaState.guideTitle}</h3>
            </div>

            <p className={`v2-sp-popover-body${desktopFeedback ? ' v2-sp-popover-body--ok' : ''}`}>
              {desktopFeedback ?? pwaState.guideTip}
            </p>

            {!desktopFeedback && pwaState.guideSteps.length > 0 && (
              <ol className="v2-sp-steps-list">
                {pwaState.guideSteps.slice(0, 2).map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
            )}

            <div className="v2-sp-popover-foot">
              <ActionPlateButton
                tone="gold"
                size="sm"
                label={pwaState.canNativePrompt ? '添加到桌面' : '保存快捷方式'}
                dataAttrs={{ 'data-v2-splash-desktop-cta': '1' }}
                onClick={handleDesktopAction}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Overlay 3: 「家长须知」 Sunny Hand-Painted Covenant Board (`splash_parents`) ── */}
      {openInfo === 'parents' && (
        <div
          className="v2-sp-parents-scrim"
          role="dialog"
          aria-modal="true"
          aria-label="家长须知"
          data-v2-splash-overlay="parents"
          onClick={closeOverlay}
        >
          <div
            ref={popoverRef}
            className="v2-sp-parents-frame"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="v2-sp-parents-crest">
              <img
                src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
                alt=""
                className="v2-sp-parents-crest-bg"
                aria-hidden="true"
              />
              <div className="v2-sp-parents-crest-row">
                <img
                  src={assetUrl('./assets/v2/postbattle/settle_ev_shield.png')}
                  alt=""
                  className="v2-sp-parents-crest-icon"
                />
                <h2 className="v2-sp-parents-title">家长须知</h2>
                <img
                  src={assetUrl('./assets/v2/postbattle/settle_ev_shield.png')}
                  alt=""
                  className="v2-sp-parents-crest-icon"
                />
              </div>
            </div>

            <img
              src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
              alt=""
              className="v2-sp-plaque-bg"
              aria-hidden="true"
            />

            <button
              type="button"
              className="v2-sp-close-x v2-sp-close-x--frame"
              aria-label="关闭家长须知"
              onClick={closeOverlay}
            >
              <img
                src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
                alt=""
                className="v2-sp-close-img"
              />
            </button>

            <div className="v2-sp-parents-sub">绿色健康 · 零充值扣费 · 护眼成长精灵世界</div>

            <div className="v2-sp-parents-grid">
              {PARENTS_PILLARS.map((item) => (
                <div
                  key={item.id}
                  className="v2-sp-pillar"
                  style={getSunnyTile9SliceStyle(28, 14)}
                >
                  <div className="v2-sp-pillar-icon-wrap">
                    <img
                      src={assetUrl(item.iconPath)}
                      alt=""
                      className="v2-sp-pillar-icon"
                    />
                  </div>
                  <div className="v2-sp-pillar-copy">
                    <div className="v2-sp-pillar-title">{item.title}</div>
                    <p className="v2-sp-pillar-body">{item.body}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="v2-sp-parents-actions">
              <ActionPlateButton
                tone="gold"
                label="我知道了"
                dataAttrs={{ 'data-v2-splash-parents-ok': '1' }}
                onClick={closeOverlay}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
