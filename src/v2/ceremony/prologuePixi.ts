/**
 * V2 2.4 Opening Prologue Cinema — PixiJS v8 Starlight & Sunburst Atmosphere.
 *
 * Renders floating cosmic stardust (Act 0), sunlit Quwan Island golden motes (Act 1-2),
 * rotating golden sunburst corona, and energetic act-transition starlight sweeps.
 * Strictly respects 3-tier quality & reduced-motion degradation.
 */

import gsap from 'gsap';
import { Container, Sprite } from 'pixi.js';
import {
  createV2PixiStage,
  loadV2Texture,
  type V2PixiStageHandle,
  type V2RendererBackend,
} from '../runtime/pixiApp.ts';
import type { V2QualityState } from '../runtime/qualityManager.ts';

export const PROLOGUE_STAGE_W = 1280;
export const PROLOGUE_STAGE_H = 720;

interface PrologueParticle {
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

export interface ProloguePixiController {
  readonly backend: V2RendererBackend;
  setAct: (act: 0 | 1 | 2) => void;
  setQuality: (quality: V2QualityState) => void;
  destroy: () => void;
}

export interface MountProloguePixiOptions {
  host: HTMLElement;
  initialAct: 0 | 1 | 2;
  quality: V2QualityState;
  onBackendReady?: (backend: V2RendererBackend) => void;
}

const SPARK_ASSET = './assets/v2/loading/loading_spark_star.png';
const CORONA_ASSET = './assets/v2/loading/ball_corona.png';

export async function mountProloguePixi(
  opts: MountProloguePixiOptions,
): Promise<ProloguePixiController> {
  let destroyed = false;
  let quality = opts.quality;
  let currentAct: 0 | 1 | 2 = opts.initialAct;
  let elapsed = 0;

  const particles: PrologueParticle[] = [];
  const activeTweens: gsap.core.Tween[] = [];

  const stageHandle: V2PixiStageHandle = await createV2PixiStage(opts.host, {
    width: PROLOGUE_STAGE_W,
    height: PROLOGUE_STAGE_H,
    backgroundAlpha: 0,
  });

  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setAct: () => {},
      setQuality: () => {},
      destroy: () => {},
    };
  }

  opts.onBackendReady?.(stageHandle.backend);

  const app = stageHandle.app;
  if (!app) {
    return {
      backend: 'canvas_fallback',
      setAct: () => {},
      setQuality: () => {},
      destroy: () => stageHandle.destroy(),
    };
  }

  const [texSpark, texCorona] = await Promise.all([
    loadV2Texture(SPARK_ASSET),
    loadV2Texture(CORONA_ASSET),
  ]);
  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setAct: () => {},
      setQuality: () => {},
      destroy: () => {},
    };
  }

  const root = new Container();
  const corona = new Sprite(texCorona ?? undefined);
  corona.anchor.set(0.5);
  corona.blendMode = 'add';
  corona.x = PROLOGUE_STAGE_W * 0.5;
  corona.y = PROLOGUE_STAGE_H * 0.42;
  corona.width = 460;
  corona.height = 460;
  corona.alpha = quality.tier === 'low' ? 0 : 0.24;

  const moteLayer = new Container();
  root.addChild(corona, moteLayer);
  app.stage.addChild(root);

  const tintForAct = (act: 0 | 1 | 2, idx: number): number => {
    if (act === 0) return idx % 2 === 0 ? 0x9fe6ff : 0xffe48e;
    if (act === 1) return idx % 2 === 0 ? 0xfff3b8 : 0xaef6c8;
    return idx % 2 === 0 ? 0xffd262 : 0xfff8dc;
  };

  const applyActCorona = (act: 0 | 1 | 2): void => {
    if (quality.tier === 'low') {
      corona.alpha = 0;
      return;
    }
    const targetTint = act === 0 ? 0x70d4ff : act === 1 ? 0xffe994 : 0xffbe48;
    const targetAlpha = act === 2 ? 0.34 : 0.22;
    const targetY = act === 0 ? 310 : act === 1 ? 260 : 320;
    corona.tint = targetTint;
    if (quality.reducedMotionActive) {
      corona.alpha = targetAlpha;
      corona.y = targetY;
      return;
    }
    const tw = gsap.to(corona, {
      alpha: targetAlpha,
      y: targetY,
      duration: 0.65,
      ease: 'power2.out',
    });
    activeTweens.push(tw);
    tw.eventCallback('onComplete', () => {
      const i = activeTweens.indexOf(tw);
      if (i >= 0) activeTweens.splice(i, 1);
    });
  };

  const seedAmbient = (): void => {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      if (!particles[i].burst) {
        particles[i].sprite.destroy();
        particles.splice(i, 1);
      }
    }
    if (!texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
    const count = quality.tier === 'high' ? 28 : 14;
    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(texSpark);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
      sp.tint = tintForAct(currentAct, i);
      const x = 40 + Math.random() * (PROLOGUE_STAGE_W - 80);
      const y = 40 + Math.random() * (PROLOGUE_STAGE_H - 120);
      const baseScale = 0.06 + Math.random() * 0.12;
      sp.x = x;
      sp.y = y;
      sp.scale.set(baseScale);
      sp.alpha = 0.2 + Math.random() * 0.45;
      moteLayer.addChild(sp);

      particles.push({
        sprite: sp,
        x,
        y,
        vx: (Math.random() - 0.5) * 14,
        vy: -(8 + Math.random() * 14),
        phase: Math.random() * Math.PI * 2,
        baseScale,
        burst: false,
        age: 0,
        life: 99,
      });
    }
  };

  const spawnActSweep = (act: 0 | 1 | 2): void => {
    if (!texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
    const count = quality.tier === 'high' ? 14 : 6;
    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(texSpark);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
      sp.tint = tintForAct(act, i);
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
      const speed = 110 + Math.random() * 120;
      const baseScale = 0.14 + Math.random() * 0.14;
      sp.x = PROLOGUE_STAGE_W * 0.5;
      sp.y = PROLOGUE_STAGE_H * 0.44;
      sp.scale.set(baseScale);
      moteLayer.addChild(sp);

      particles.push({
        sprite: sp,
        x: sp.x,
        y: sp.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.72,
        phase: Math.random() * Math.PI * 2,
        baseScale,
        burst: true,
        age: 0,
        life: 0.75 + Math.random() * 0.35,
      });
    }
  };

  seedAmbient();
  applyActCorona(currentAct);

  const onTick = (ticker: { deltaMS: number }): void => {
    if (destroyed) return;
    const dt = Math.min(0.05, ticker.deltaMS / 1000);
    elapsed += dt;

    if (!quality.reducedMotionActive && quality.tier !== 'low') {
      corona.rotation += dt * 0.14;
    }

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      if (!p.burst) {
        p.x += p.vx * dt + Math.sin(elapsed * 0.9 + p.phase) * 7 * dt;
        p.y += p.vy * dt;
        if (p.y < 24) {
          p.y = PROLOGUE_STAGE_H - 96;
          p.x = 40 + Math.random() * (PROLOGUE_STAGE_W - 80);
        }
        p.sprite.x = p.x;
        p.sprite.y = p.y;
        p.sprite.alpha = 0.18 + 0.42 * (0.5 + 0.5 * Math.sin(elapsed * 2.2 + p.phase));
      } else {
        p.age += dt;
        if (p.age >= p.life) {
          p.sprite.destroy();
          particles.splice(i, 1);
          continue;
        }
        const t = p.age / p.life;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.95;
        p.vy *= 0.95;
        p.sprite.x = p.x;
        p.sprite.y = p.y;
        p.sprite.alpha = t < 0.15 ? t / 0.15 : Math.max(0, 1 - (t - 0.15) / 0.85);
        p.sprite.scale.set(Math.max(0.03, p.baseScale * (1 - t * 0.45)));
      }
    }
  };

  app.ticker.add(onTick);

  return {
    backend: stageHandle.backend,
    setAct: (act) => {
      if (destroyed) return;
      currentAct = act;
      for (let i = 0; i < particles.length; i += 1) {
        if (!particles[i].burst) {
          particles[i].sprite.tint = tintForAct(act, i);
        }
      }
      applyActCorona(act);
      spawnActSweep(act);
    },
    setQuality: (next) => {
      if (destroyed) return;
      const changed =
        next.tier !== quality.tier || next.reducedMotionActive !== quality.reducedMotionActive;
      quality = next;
      if (changed) {
        seedAmbient();
        applyActCorona(currentAct);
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
