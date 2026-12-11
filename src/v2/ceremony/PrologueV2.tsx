/**
 * Clean-Room V2 2.4 Opening Worldview Prologue Cinema (`prologue`).
 *
 * Fixes both legacy V1 defects permanently:
 *   1. ZERO auto-replay: `prologue_earth.mp4` runs with `loop={false}` + strict
 *      `finishedRef` once-guard so Act 3 flows smoothly once into `starter_select`.
 *   2. ZERO BGM gap: Starts `'splash'` (nostalgic childhood piano theme) idempotently
 *      without calling `stopBgm()` on exit so `StarterSelectV2` inherits seamless audio.
 *
 * 3 Acts (4.6s each, click / Space / Enter to advance, ESC or top-right emerald
 * double-chevron to skip immediately):
 *   - Act 0: Cosmic Earth (`prologue_earth.mp4` / `prologue_earth.jpg`) + glowing Pokéball
 *   - Act 1: Sunlit Ghibli Quwan Island (`story_ch1_gymtour_ghibli.jpg`) + 3 joyful starters
 *   - Act 2: Shonen Champion Finale — official `少年精灵王` crest + leaping hero cast
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { SunnyChevronAction } from '../onboarding/OnboardingChrome.tsx';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import {
  getV2QualityState,
  subscribeV2Quality,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import {
  mountProloguePixi,
  type ProloguePixiController,
} from './prologuePixi.ts';
import './CeremonyV2.css';

export interface PrologueV2Props {
  /** Optional pinned act (0 | 1 | 2) for deterministic preview/QA screenshots; auto-plays when omitted */
  pinnedAct?: 0 | 1 | 2 | null;
  onComplete: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

const PROLOGUE_ACTS: readonly {
  readonly act: 0 | 1 | 2;
  readonly tag: string;
  readonly line: string;
}[] = [
  {
    act: 0,
    tag: '序幕 · 精灵纪元',
    line: '50 年前，人们以神秘的果子为原型发明了精灵球，开启了精灵的时代。',
  },
  {
    act: 1,
    tag: '序幕 · 趣丸岛',
    line: '人们和精灵相亲相爱，共同生活在这座阳光灿烂的趣丸岛上。',
  },
  {
    act: 2,
    tag: '序幕 · 王者之战',
    line: '每一年，年满 10 岁的少年都会踏上旅程，向着「王者之战」的冠军进发！',
  },
] as const;

const ACT_DURATION_MS = 4600;
const EXIT_FADE_MS = 320;

export const PrologueV2: React.FC<PrologueV2Props> = ({
  pinnedAct = null,
  onComplete,
  onStageReady,
}) => {
  const [act, setAct] = useState<0 | 1 | 2>(() => pinnedAct ?? 0);
  const [videoFailed, setVideoFailed] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());

  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const pixiCtrlRef = useRef<ProloguePixiController | null>(null);
  const finishedRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);

  useEffect(() => subscribeV2Quality(setQuality), []);

  // Keep continuous nostalgic piano BGM across prologue -> starter_select (NEVER stopBgm on unmount!)
  useEffect(() => {
    try {
      audio.playBgm('splash', 0.45);
    } catch {
      // Ignore autoplay lock in headless/muted environments
    }
  }, []);

  const finishOnce = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setExiting(true);
    exitTimerRef.current = window.setTimeout(() => {
      onComplete();
    }, EXIT_FADE_MS);
  }, [onComplete]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  const advanceAct = useCallback(() => {
    if (finishedRef.current) return;
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    setAct((prev) => {
      if (prev < 2) return (prev + 1) as 0 | 1 | 2;
      finishOnce();
      return prev;
    });
  }, [finishOnce]);

  // Auto-advance across 3 acts once, then fade straight into starter_select (ZERO replay!)
  useEffect(() => {
    if (pinnedAct !== null || finishedRef.current) return undefined;
    const timer = window.setTimeout(() => {
      if (act < 2) {
        setAct((act + 1) as 0 | 1 | 2);
      } else {
        finishOnce();
      }
    }, ACT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [act, pinnedAct, finishOnce]);

  // ESC skips straight to starter selection
  useV2EscapeHatch('v2-prologue-skip', true, finishOnce, 48);

  // Space / Enter advances smoothly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault();
        advanceAct();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [advanceAct]);

  // Mount PixiJS atmospheric starlight overlay
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;
    let cancelled = false;

    void mountProloguePixi({
      host,
      initialAct: act,
      quality: getV2QualityState(),
      onBackendReady: (backend) => onStageReady?.({ backend }),
    }).then((ctrl) => {
      if (cancelled) {
        ctrl.destroy();
        return;
      }
      pixiCtrlRef.current = ctrl;
    });

    return () => {
      cancelled = true;
      pixiCtrlRef.current?.destroy();
      pixiCtrlRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    pixiCtrlRef.current?.setAct(act);
  }, [act]);

  useEffect(() => {
    pixiCtrlRef.current?.setQuality(quality);
  }, [quality]);

  const currentSpec = PROLOGUE_ACTS[act];
  const useVideo = !videoFailed && quality.tier !== 'low' && !quality.reducedMotionActive;

  return (
    <div
      className={`v2-cer-root v2-cer-prologue${exiting ? ' v2-cer-exiting' : ''}${quality.reducedMotionActive ? ' v2-cer-reduced' : ''}`}
      data-v2-screen="prologue"
      data-prologue-act={act}
      role="region"
      aria-label="开场世界观剧情"
      onClick={advanceAct}
    >
      {/* Layer 0: Act 0 Cosmic Earth (loop={false} — NEVER auto-replays!) */}
      <div className={`v2-cer-backdrop${act === 0 ? ' v2-cer-backdrop--visible' : ''}`}>
        {useVideo ? (
          <video
            className="v2-cer-video"
            src={assetUrl('./assets/video/prologue_earth.mp4')}
            poster={assetUrl('./assets/maps/prologue_earth.jpg')}
            autoPlay
            muted
            playsInline
            loop={false}
            onError={() => setVideoFailed(true)}
          />
        ) : (
          <img
            src={assetUrl('./assets/maps/prologue_earth.jpg')}
            alt=""
            className="v2-cer-bg-img v2-cer-bg-img--earth"
            aria-hidden="true"
            onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          />
        )}
      </div>

      {/* Layer 1: Acts 1 & 2 Sunlit Ghibli Quwan Island Panorama */}
      <div className={`v2-cer-backdrop${act >= 1 ? ' v2-cer-backdrop--visible' : ''}`}>
        <img
          src={assetUrl('./assets/maps/story_ch1_gymtour_ghibli.jpg')}
          alt=""
          className={`v2-cer-bg-img v2-cer-bg-img--island${act === 2 ? ' v2-cer-bg-img--zoomed' : ''}`}
          aria-hidden="true"
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        />
      </div>

      {/* Layer 2: Soft bottom feather gradient for borderless luminous caption */}
      <div className="v2-cer-cinema-scrim" aria-hidden="true" />

      {/* Layer 3: PixiJS Starlight & Golden Sunburst */}
      <div ref={pixiHostRef} className="v2-cer-pixi-host" aria-hidden="true" />

      {/* Layer 4: Act-Specific Focal Hero Composition */}
      <div className="v2-cer-act-stage" aria-hidden="true">
        {/* Act 0: Radiant Origin Pokéball rising in front of the glowing planet */}
        <div className={`v2-cer-act-layer${act === 0 ? ' v2-cer-act-layer--on' : ''}`}>
          <img
            src={assetUrl('./assets/v2/ceremony/pact_seal_ring.png')}
            alt=""
            className="v2-cer-origin-seal"
          />
          <img
            src={assetUrl('./assets/v2/loading/ball_lit.png')}
            alt=""
            className="v2-cer-origin-ball"
          />
        </div>

        {/* Act 1: Three joyful starters welcoming players along Quwan Island's sunny arch */}
        <div className={`v2-cer-act-layer${act === 1 ? ' v2-cer-act-layer--on' : ''}`}>
          <div className="v2-cer-island-trio">
            <img
              src={assetUrl('./assets/sprites/huoxintu.png')}
              alt=""
              className="v2-cer-trio-mon v2-cer-trio-mon--fire"
            />
            <img
              src={assetUrl('./assets/sprites/boboxiong.png')}
              alt=""
              className="v2-cer-trio-mon v2-cer-trio-mon--water"
            />
            <img
              src={assetUrl('./assets/sprites/youyalu.png')}
              alt=""
              className="v2-cer-trio-mon v2-cer-trio-mon--grass"
            />
          </div>
        </div>

        {/* Act 2: Explosive Shonen Champion Finale — Official Logo + Leaping Hero Cast */}
        <div className={`v2-cer-act-layer${act === 2 ? ' v2-cer-act-layer--on' : ''}`}>
          <div className="v2-cer-finale-cast">
            <img
              src={assetUrl('./assets/ui/splash_2013/l4_game_logo.651b3ea4.png')}
              alt=""
              className="v2-cer-finale-logo"
            />
            <img
              src={assetUrl('./assets/ui/splash_2013/l3_hero_cast.1d3fb7ae.png')}
              alt=""
              className="v2-cer-finale-heroes"
            />
          </div>
        </div>
      </div>

      {/* Layer 5: Top Cinema Controls (Non-Rectangular Emerald Skip Chevron) */}
      <header
        className="v2-cer-prologue-header"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="v2-cer-act-ribbon">
          <img
            src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
            alt=""
            className="v2-cer-act-ribbon-bg"
            aria-hidden="true"
          />
          <span className="v2-cer-act-ribbon-text">{currentSpec.tag}</span>
        </div>

        <SunnyChevronAction
          label="跳过序幕"
          onClick={() => {
            try {
              audio.playSfx('click');
            } catch {
              // ignore
            }
            finishOnce();
          }}
          dataTestId="v2-prologue-skip"
        />
      </header>

      {/* Layer 6: Borderless Luminous Subtitle + 3 Pokéball Act Gems */}
      <footer className="v2-cer-caption-dock">
        <p className="v2-cer-caption-line" data-testid="v2-prologue-caption">
          {currentSpec.line}
        </p>

        <div className="v2-cer-caption-bar" onClick={(e) => e.stopPropagation()}>
          <div className="v2-cer-act-orbs" role="tablist" aria-label="序幕章节">
            {PROLOGUE_ACTS.map((item) => {
              const active = item.act === act;
              return (
                <button
                  key={item.act}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`切换到第 ${item.act + 1} 幕`}
                  className={`v2-cer-act-orb-btn${active ? ' v2-cer-act-orb-btn--active' : ''}`}
                  data-testid={`v2-prologue-dot-${item.act}`}
                  onClick={() => setAct(item.act)}
                >
                  <img
                    src={assetUrl(
                      active
                        ? './assets/v2/loading/ball_lit.png'
                        : './assets/v2/loading/ball_dormant.png',
                    )}
                    alt=""
                    className="v2-cer-act-orb-img"
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="v2-cer-next-hint"
            onClick={advanceAct}
            data-testid="v2-prologue-next"
          >
            {act < 2 ? '点击继续 ▸' : '踏上旅程 ▸'}
          </button>
        </div>
      </footer>
    </div>
  );
};

export default PrologueV2;
