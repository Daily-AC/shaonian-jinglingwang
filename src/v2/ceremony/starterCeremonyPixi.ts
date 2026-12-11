/**
 * V2 2.4 Sunlit Glass Conservatory Starter Ceremony — PixiJS v8 Elemental Aura & Pact FX.
 *
 * Optically locked to the 3 measured marble pedestals in `starter_pedestal_bg.b1d5409d.jpg`:
 *   - Fire  (huoxintu):  (299, 519)
 *   - Water (boboxiong): (641, 521)
 *   - Grass (youyalu):   (981, 519)
 *
 * Renders:
 *   - Continuous gentle elemental particles rising from all 3 pedestals
 *   - Perspective-projected rotating golden `pact_seal_ring.png` + spotlight corona on active dais
 *   - Evolution-preview elemental flash bursts & grand celebratory Partner Pact seal explosion
 */

import gsap from 'gsap';
import { Container, Sprite } from 'pixi.js';
import type { StarterId } from '../../data/sprites.ts';
import {
  createV2PixiStage,
  loadV2Texture,
  type V2PixiStageHandle,
  type V2RendererBackend,
} from '../runtime/pixiApp.ts';
import type { V2QualityState } from '../runtime/qualityManager.ts';

export const CEREMONY_STAGE_W = 1280;
export const CEREMONY_STAGE_H = 720;

export const STARTER_PEDESTAL_ANCHORS: Readonly<
  Record<StarterId, { readonly x: number; readonly y: number; readonly tintA: number; readonly tintB: number }>
> = {
  huoxintu: { x: 299, y: 519, tintA: 0xff8a2b, tintB: 0xffe478 },
  boboxiong: { x: 641, y: 521, tintA: 0x4ad6ff, tintB: 0xd4f8ff },
  youyalu: { x: 981, y: 519, tintA: 0x56ea74, tintB: 0xdcff92 },
};

const STARTER_IDS: readonly StarterId[] = ['huoxintu', 'boboxiong', 'youyalu'];

interface CeremonySpark {
  sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseScale: number;
  age: number;
  life: number;
  ambientStarter?: StarterId;
  phase: number;
}

export interface StarterCeremonyPixiController {
  readonly backend: V2RendererBackend;
  setActiveStarter: (starterId: StarterId) => void;
  pulseEvoSwitch: (starterId: StarterId) => void;
  playPactCelebration: (starterId: StarterId) => Promise<void>;
  setQuality: (quality: V2QualityState) => void;
  destroy: () => void;
}

export interface MountStarterCeremonyOptions {
  host: HTMLElement;
  initialStarter: StarterId;
  quality: V2QualityState;
  onBackendReady?: (backend: V2RendererBackend) => void;
}

const SPARK_ASSET = './assets/v2/loading/loading_spark_star.png';
const CORONA_ASSET = './assets/v2/loading/ball_corona.png';
const SEAL_ASSET = './assets/v2/ceremony/pact_seal_ring.png';

export async function mountStarterCeremonyPixi(
  opts: MountStarterCeremonyOptions,
): Promise<StarterCeremonyPixiController> {
  let destroyed = false;
  let quality = opts.quality;
  let activeStarter: StarterId = opts.initialStarter;
  let elapsed = 0;

  const sparks: CeremonySpark[] = [];
  const activeTweens: Array<gsap.core.Tween | gsap.core.Timeline> = [];

  const stageHandle: V2PixiStageHandle = await createV2PixiStage(opts.host, {
    width: CEREMONY_STAGE_W,
    height: CEREMONY_STAGE_H,
    backgroundAlpha: 0,
  });

  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setActiveStarter: () => {},
      pulseEvoSwitch: () => {},
      playPactCelebration: async () => {},
      setQuality: () => {},
      destroy: () => {},
    };
  }

  opts.onBackendReady?.(stageHandle.backend);

  const app = stageHandle.app;
  if (!app) {
    return {
      backend: 'canvas_fallback',
      setActiveStarter: () => {},
      pulseEvoSwitch: () => {},
      playPactCelebration: async () => {},
      setQuality: () => {},
      destroy: () => stageHandle.destroy(),
    };
  }

  const [texSpark, texCorona, texSeal] = await Promise.all([
    loadV2Texture(SPARK_ASSET),
    loadV2Texture(CORONA_ASSET),
    loadV2Texture(SEAL_ASSET),
  ]);
  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setActiveStarter: () => {},
      pulseEvoSwitch: () => {},
      playPactCelebration: async () => {},
      setQuality: () => {},
      destroy: () => {},
    };
  }

  const root = new Container();

  // Perspective-squashed rotating golden pact seal ring seated under the active pedestal
  const ringAnchor = new Container();
  const initialPos = STARTER_PEDESTAL_ANCHORS[activeStarter];
  ringAnchor.position.set(initialPos.x, initialPos.y + 4);
  ringAnchor.scale.set(1, 0.36);

  const floorCorona = new Sprite(texCorona ?? undefined);
  floorCorona.anchor.set(0.5);
  floorCorona.blendMode = 'add';
  floorCorona.width = 290;
  floorCorona.height = 290;
  floorCorona.tint = initialPos.tintA;
  floorCorona.alpha = quality.tier === 'low' ? 0 : 0.42;

  const floorSeal = new Sprite(texSeal ?? undefined);
  floorSeal.anchor.set(0.5);
  floorSeal.blendMode = 'add';
  floorSeal.width = 250;
  floorSeal.height = 250;
  floorSeal.tint = initialPos.tintB;
  floorSeal.alpha = quality.tier === 'low' ? 0 : 0.68;

  ringAnchor.addChild(floorCorona, floorSeal);

  // Celebratory upright pact seal burst ring (hidden until Partner Pact confirmation!)
  const pactRing = new Sprite(texSeal ?? undefined);
  pactRing.anchor.set(0.5);
  pactRing.blendMode = 'add';
  pactRing.alpha = 0;

  const sparkLayer = new Container();
  root.addChild(ringAnchor, sparkLayer, pactRing);
  app.stage.addChild(root);

  const trackAnim = (anim: gsap.core.Tween | gsap.core.Timeline): void => {
    activeTweens.push(anim);
    const prevComplete = anim.eventCallback('onComplete');
    anim.eventCallback('onComplete', () => {
      const i = activeTweens.indexOf(anim);
      if (i >= 0) activeTweens.splice(i, 1);
      if (typeof prevComplete === 'function') prevComplete();
    });
  };

  const seedAmbient = (): void => {
    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      if (sparks[i].ambientStarter) {
        sparks[i].sprite.destroy();
        sparks.splice(i, 1);
      }
    }
    if (!texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
    const perPedestal = quality.tier === 'high' ? 8 : 4;
    for (const sid of STARTER_IDS) {
      const anchor = STARTER_PEDESTAL_ANCHORS[sid];
      for (let i = 0; i < perPedestal; i += 1) {
        const sp = new Sprite(texSpark);
        sp.anchor.set(0.5);
        sp.blendMode = 'add';
        sp.tint = i % 2 === 0 ? anchor.tintA : anchor.tintB;
        const x = anchor.x + (Math.random() - 0.5) * 180;
        const y = anchor.y - Math.random() * 190;
        const baseScale = 0.065 + Math.random() * 0.095;
        sp.x = x;
        sp.y = y;
        sp.scale.set(baseScale);
        sparkLayer.addChild(sp);

        sparks.push({
          sprite: sp,
          x,
          y,
          vx: (Math.random() - 0.5) * 16,
          vy: -(20 + Math.random() * 28),
          baseScale,
          age: 0,
          life: 99,
          ambientStarter: sid,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
  };

  const spawnBurst = (starterId: StarterId, count: number, spreadSpeed: number): void => {
    if (!texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
    const anchor = STARTER_PEDESTAL_ANCHORS[starterId];
    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(texSpark);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
      sp.tint = i % 2 === 0 ? anchor.tintA : anchor.tintB;
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3;
      const speed = spreadSpeed * (0.55 + Math.random() * 0.75);
      const baseScale = 0.14 + Math.random() * 0.16;
      sp.x = anchor.x + (Math.random() - 0.5) * 32;
      sp.y = anchor.y - 74 + (Math.random() - 0.5) * 30;
      sp.scale.set(baseScale);
      sparkLayer.addChild(sp);

      sparks.push({
        sprite: sp,
        x: sp.x,
        y: sp.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 48,
        baseScale,
        age: 0,
        life: 0.62 + Math.random() * 0.34,
        phase: Math.random() * Math.PI * 2,
      });
    }
  };

  seedAmbient();

  const onTick = (ticker: { deltaMS: number }): void => {
    if (destroyed) return;
    const dt = Math.min(0.05, ticker.deltaMS / 1000);
    elapsed += dt;

    if (!quality.reducedMotionActive && quality.tier !== 'low') {
      floorSeal.rotation += dt * 0.55;
      floorCorona.alpha = 0.34 + 0.12 * Math.sin(elapsed * 2.6);
    }

    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const s = sparks[i];
      if (s.ambientStarter) {
        const anchor = STARTER_PEDESTAL_ANCHORS[s.ambientStarter];
        const isHot = s.ambientStarter === activeStarter;
        s.x += (s.vx + Math.sin(elapsed * 1.4 + s.phase) * 14) * dt;
        s.y += s.vy * (isHot ? 1.45 : 0.72) * dt;
        if (s.y < anchor.y - 220) {
          s.y = anchor.y + 6;
          s.x = anchor.x + (Math.random() - 0.5) * 176;
        }
        s.sprite.x = s.x;
        s.sprite.y = s.y;
        const twinkle = 0.5 + 0.5 * Math.sin(elapsed * 2.8 + s.phase);
        s.sprite.alpha = isHot ? 0.35 + 0.55 * twinkle : 0.14 + 0.22 * twinkle;
        s.sprite.scale.set(s.baseScale * (isHot ? 1.24 : 0.85));
      } else {
        s.age += dt;
        if (s.age >= s.life) {
          s.sprite.destroy();
          sparks.splice(i, 1);
          continue;
        }
        const t = s.age / s.life;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= 0.94;
        s.vy *= 0.95;
        s.sprite.x = s.x;
        s.sprite.y = s.y;
        s.sprite.alpha = t < 0.14 ? t / 0.14 : Math.max(0, 1 - (t - 0.14) / 0.86);
        s.sprite.scale.set(Math.max(0.03, s.baseScale * (1 - t * 0.48)));
      }
    }
  };

  app.ticker.add(onTick);

  return {
    backend: stageHandle.backend,
    setActiveStarter: (starterId) => {
      if (destroyed) return;
      activeStarter = starterId;
      const target = STARTER_PEDESTAL_ANCHORS[starterId];
      floorCorona.tint = target.tintA;
      floorSeal.tint = target.tintB;

      if (quality.reducedMotionActive || quality.tier === 'low') {
        ringAnchor.position.set(target.x, target.y + 4);
        return;
      }

      trackAnim(
        gsap.to(ringAnchor, {
          x: target.x,
          y: target.y + 4,
          duration: 0.32,
          ease: 'power2.out',
        }),
      );
      spawnBurst(starterId, quality.tier === 'high' ? 10 : 5, 110);
    },
    pulseEvoSwitch: (starterId) => {
      if (destroyed) return;
      spawnBurst(starterId, quality.tier === 'high' ? 14 : 6, 135);
    },
    playPactCelebration: (starterId) => {
      if (destroyed || quality.reducedMotionActive || quality.tier === 'low') {
        return new Promise((resolve) => {
          window.setTimeout(resolve, 260);
        });
      }
      const target = STARTER_PEDESTAL_ANCHORS[starterId];
      spawnBurst(starterId, quality.tier === 'high' ? 28 : 14, 210);

      pactRing.position.set(target.x, target.y - 82);
      pactRing.tint = target.tintB;
      pactRing.width = 76;
      pactRing.height = 76;
      pactRing.rotation = 0;
      pactRing.alpha = 0.95;

      return new Promise((resolve) => {
        const tl = gsap.timeline({
          onComplete: () => {
            pactRing.alpha = 0;
            resolve();
          },
        });
        tl.to(
          pactRing,
          {
            width: 390,
            height: 390,
            rotation: Math.PI * 0.72,
            duration: 0.78,
            ease: 'power2.out',
          },
          0,
        ).to(
          pactRing,
          {
            alpha: 0,
            duration: 0.32,
            ease: 'power1.in',
          },
          0.46,
        );
        trackAnim(tl);
      });
    },
    setQuality: (next) => {
      if (destroyed) return;
      const changed =
        next.tier !== quality.tier || next.reducedMotionActive !== quality.reducedMotionActive;
      quality = next;
      if (changed) {
        floorCorona.alpha = next.tier === 'low' ? 0 : 0.42;
        floorSeal.alpha = next.tier === 'low' ? 0 : 0.68;
        seedAmbient();
      }
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      for (const anim of activeTweens) anim.kill();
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
