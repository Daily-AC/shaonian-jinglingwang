/**
 * V2 2.3 Sunlit Grand Trainer Hall — PixiJS v8 Atmospheric & Spotlight Overlay.
 *
 * Layers warm overhead volumetric sunbeam dust motes (hand-painted `loading_spark_star.png`)
 * and dynamic pedestal spotlight shafts for `login`, `register`, `char_select`, and
 * `server_select`, cleanly obeying 3-tier quality & reduced-motion degradation.
 */

import gsap from 'gsap';
import { Container, Graphics, Sprite } from 'pixi.js';
import {
  createV2PixiStage,
  loadV2Texture,
  type V2PixiStageHandle,
  type V2RendererBackend,
} from '../runtime/pixiApp.ts';
import type { V2QualityState } from '../runtime/qualityManager.ts';

export const HALL_STAGE_W = 1280;
export const HALL_STAGE_H = 720;

export const CHAR_PEDESTAL_X: readonly [number, number, number] = [306, 640, 974] as const;
export const CHAR_PEDESTAL_Y = 446;

interface HallMote {
  sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  baseScale: number;
  burst: boolean;
  age: number;
  life: number;
}

export interface OnboardingHallPixiController {
  readonly backend: V2RendererBackend;
  setSpotlightSlot: (slotIndex: 0 | 1 | 2 | null) => void;
  sparkleAtPedestal: (slotIndex: 0 | 1 | 2) => void;
  setQuality: (quality: V2QualityState) => void;
  destroy: () => void;
}

export interface MountOnboardingHallOptions {
  host: HTMLElement;
  quality: V2QualityState;
  spotlightSlot: 0 | 1 | 2 | null;
  onBackendReady?: (backend: V2RendererBackend) => void;
}

const SPARK_ASSET = './assets/v2/loading/loading_spark_star.png';

export async function mountOnboardingHallPixi(
  opts: MountOnboardingHallOptions,
): Promise<OnboardingHallPixiController> {
  let destroyed = false;
  let quality = opts.quality;
  let activeSlot: 0 | 1 | 2 | null = opts.spotlightSlot;
  let beamX = activeSlot !== null ? CHAR_PEDESTAL_X[activeSlot] : HALL_STAGE_W / 2;
  let beamAlpha = activeSlot !== null ? 1 : 0;
  let elapsed = 0;

  const motes: HallMote[] = [];
  const activeTweens: gsap.core.Tween[] = [];

  const stageHandle: V2PixiStageHandle = await createV2PixiStage(opts.host, {
    width: HALL_STAGE_W,
    height: HALL_STAGE_H,
    backgroundAlpha: 0,
  });

  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setSpotlightSlot: () => {},
      sparkleAtPedestal: () => {},
      setQuality: () => {},
      destroy: () => {},
    };
  }

  opts.onBackendReady?.(stageHandle.backend);

  const app = stageHandle.app;
  if (!app) {
    return {
      backend: 'canvas_fallback',
      setSpotlightSlot: () => {},
      sparkleAtPedestal: () => {},
      setQuality: () => {},
      destroy: () => stageHandle.destroy(),
    };
  }

  const texSpark = await loadV2Texture(SPARK_ASSET);
  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setSpotlightSlot: () => {},
      sparkleAtPedestal: () => {},
      setQuality: () => {},
      destroy: () => {},
    };
  }

  const root = new Container();
  const beamLayer = new Graphics();
  const moteLayer = new Container();
  root.addChild(beamLayer, moteLayer);
  app.stage.addChild(root);

  const drawSpotlight = (): void => {
    beamLayer.clear();
    if (beamAlpha <= 0.01 || quality.tier === 'low') return;

    // Soft stacked concentric elliptical sunbeam glow pools (no hard trapezoid bottom cut!)
    const topY = 132;
    const midY = 308;
    const floorY = CHAR_PEDESTAL_Y + 6;

    beamLayer
      .ellipse(beamX, midY, 134, 178)
      .fill({ color: 0xffe49c, alpha: 0.055 * beamAlpha });
    beamLayer
      .ellipse(beamX, midY + 24, 98, 136)
      .fill({ color: 0xfff3c8, alpha: 0.06 * beamAlpha });
    beamLayer
      .ellipse(beamX, topY + 68, 72, 68)
      .fill({ color: 0xffeaa8, alpha: 0.045 * beamAlpha });

    // Warm golden floor pool hugging the active circular pedestal disc
    beamLayer
      .ellipse(beamX, floorY, 148, 44)
      .fill({ color: 0xffd56e, alpha: 0.14 * beamAlpha });
  };

  const seedMotes = (): void => {
    for (let i = motes.length - 1; i >= 0; i -= 1) {
      if (!motes[i].burst) {
        motes[i].sprite.destroy();
        motes.splice(i, 1);
      }
    }
    if (!texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
    const count = quality.tier === 'high' ? 20 : 10;
    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(texSpark);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
      sp.tint = i % 3 === 0 ? 0xfff3cb : 0xffd578;
      const x = 160 + Math.random() * (HALL_STAGE_W - 320);
      const y = 96 + Math.random() * 520;
      const baseScale = 0.065 + Math.random() * 0.105;
      sp.x = x;
      sp.y = y;
      sp.scale.set(baseScale);
      sp.alpha = 0.18 + Math.random() * 0.34;
      moteLayer.addChild(sp);

      motes.push({
        sprite: sp,
        x,
        y,
        vx: (Math.random() - 0.5) * 8,
        vy: -(5 + Math.random() * 10),
        phase: Math.random() * Math.PI * 2,
        baseScale,
        burst: false,
        age: 0,
        life: 99,
      });
    }
  };

  const spawnPedestalSparkles = (slotIndex: 0 | 1 | 2): void => {
    if (!texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
    const cx = CHAR_PEDESTAL_X[slotIndex];
    const count = quality.tier === 'high' ? 8 : 4;
    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(texSpark);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
      sp.tint = i % 2 === 0 ? 0xffe48e : 0xfff8dc;
      const spreadX = (Math.random() - 0.5) * 180;
      const baseScale = 0.14 + Math.random() * 0.12;
      sp.x = cx + spreadX;
      sp.y = CHAR_PEDESTAL_Y - 12 + (Math.random() - 0.5) * 32;
      sp.scale.set(baseScale);
      moteLayer.addChild(sp);

      motes.push({
        sprite: sp,
        x: sp.x,
        y: sp.y,
        vx: spreadX * 0.35,
        vy: -(48 + Math.random() * 55),
        phase: Math.random() * Math.PI * 2,
        baseScale,
        burst: true,
        age: 0,
        life: 0.72 + Math.random() * 0.36,
      });
    }
  };

  seedMotes();
  drawSpotlight();

  const onTick = (ticker: { deltaMS: number }): void => {
    if (destroyed) return;
    const dt = Math.min(0.05, ticker.deltaMS / 1000);
    elapsed += dt;

    if (activeSlot !== null && !quality.reducedMotionActive) {
      drawSpotlight();
    }

    for (let i = motes.length - 1; i >= 0; i -= 1) {
      const m = motes[i];
      if (!m.burst) {
        m.x += m.vx * dt + Math.sin(elapsed * 0.75 + m.phase) * 5 * dt;
        m.y += m.vy * dt;
        if (m.y < 84) {
          m.y = 610;
          m.x = 160 + Math.random() * (HALL_STAGE_W - 320);
        }
        m.sprite.x = m.x;
        m.sprite.y = m.y;
        m.sprite.alpha = 0.16 + 0.30 * (0.5 + 0.5 * Math.sin(elapsed * 1.9 + m.phase));
      } else {
        m.age += dt;
        if (m.age >= m.life) {
          m.sprite.destroy();
          motes.splice(i, 1);
          continue;
        }
        const t = m.age / m.life;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        m.vx *= 0.94;
        m.vy *= 0.96;
        m.sprite.x = m.x;
        m.sprite.y = m.y;
        m.sprite.alpha = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8);
        m.sprite.scale.set(Math.max(0.03, m.baseScale * (1 - t * 0.45)));
      }
    }
  };

  app.ticker.add(onTick);

  const trackTween = (tw: gsap.core.Tween): void => {
    activeTweens.push(tw);
    tw.eventCallback('onComplete', () => {
      const idx = activeTweens.indexOf(tw);
      if (idx >= 0) activeTweens.splice(idx, 1);
    });
  };

  return {
    backend: stageHandle.backend,
    setSpotlightSlot: (slotIndex) => {
      if (destroyed) return;
      activeSlot = slotIndex;
      if (slotIndex === null) {
        const state = { a: beamAlpha };
        trackTween(
          gsap.to(state, {
            a: 0,
            duration: quality.reducedMotionActive ? 0.01 : 0.24,
            onUpdate: () => {
              beamAlpha = state.a;
              drawSpotlight();
            },
          }),
        );
        return;
      }

      const targetX = CHAR_PEDESTAL_X[slotIndex];
      if (quality.reducedMotionActive) {
        beamX = targetX;
        beamAlpha = 1;
        drawSpotlight();
        return;
      }

      const state = { x: beamX, a: beamAlpha };
      trackTween(
        gsap.to(state, {
          x: targetX,
          a: 1,
          duration: 0.34,
          ease: 'power2.out',
          onUpdate: () => {
            beamX = state.x;
            beamAlpha = state.a;
            drawSpotlight();
          },
        }),
      );
      spawnPedestalSparkles(slotIndex);
    },
    sparkleAtPedestal: (slotIndex) => {
      if (!destroyed) spawnPedestalSparkles(slotIndex);
    },
    setQuality: (next) => {
      if (destroyed) return;
      const changed =
        next.tier !== quality.tier || next.reducedMotionActive !== quality.reducedMotionActive;
      quality = next;
      if (changed) {
        seedMotes();
        drawSpotlight();
      }
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      for (const tw of activeTweens) tw.kill();
      activeTweens.length = 0;
      try {
        app.ticker.remove(onTick);
      } catch {
        // Ignore teardown race
      }
      stageHandle.destroy();
    },
  };
}
