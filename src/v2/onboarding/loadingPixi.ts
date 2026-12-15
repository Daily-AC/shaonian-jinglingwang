/**
 * V2 Unified 9-Ball Loading Stage — PixiJS v8 + GSAP Interactive Renderer (2.2).
 *
 * Restores the iconic 2014 《少年精灵王》 9 discrete crimson-gold emblem orbs
 * with optical-anchored starter companion hopping along each charged orb,
 * tactile orb/sky starlight bursts, golden completion domino wave, and clean
 * 3-tier / reduced-motion degradation.
 */

import gsap from 'gsap';
import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { createV2PixiStage, loadV2Texture, type V2PixiStageHandle, type V2RendererBackend } from '../runtime/pixiApp.ts';
import type { V2QualityState } from '../runtime/qualityManager.ts';
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';

export const LOADING_BALL_COUNT = 9;
export const LOADING_STAGE_W = 1280;
export const LOADING_STAGE_H = 720;

const ORB_SIZE = 78;
const ORB_GAP = 16;
const ORB_STEP = ORB_SIZE + ORB_GAP; // 94px
const ROW_WIDTH = LOADING_BALL_COUNT * ORB_SIZE + (LOADING_BALL_COUNT - 1) * ORB_GAP; // 830px
const FIRST_ORB_X = (LOADING_STAGE_W - ROW_WIDTH) / 2 + ORB_SIZE / 2; // 264px
const ORB_Y = 382;
const CORONA_SCALE_RATIO = 1.683; // Empirically matched in v2_22_loading_assets_qa.png
const COMPANION_GROUND_OFFSET_Y = -40; // Perched optically atop orb rim
const COMPANION_VISIBLE_HEIGHT = 104;

export const LOADING_COMPANIONS = [
  { id: 'huoxintu', name: '火心兔', path: './assets/sprites/huoxintu.png', tint: 0xffb36b },
  { id: 'youyalu', name: '幼芽鹿', path: './assets/sprites/youyalu.png', tint: 0x8ef09c },
  { id: 'boboxiong', name: '波波熊', path: './assets/sprites/boboxiong.png', tint: 0x7fd8ff },
] as const;

export type LoadingStageStatus = 'loading' | 'complete' | 'error';

export interface LoadingInteractEvent {
  kind: 'orb' | 'companion' | 'sky';
  orbIndex?: number;
  companionName?: string;
  starCount: number;
}

interface OrbNode {
  index: number;
  x: number;
  y: number;
  root: Container;
  dormant: Sprite;
  lit: Sprite;
  corona: Sprite;
  wasLit: boolean;
  hoverScale: number;
}

interface SparkParticle {
  sprite: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  baseScale: number;
  spin: number;
  homing: boolean;
  targetX: number;
  targetY: number;
  ambient: boolean;
}

export interface LoadingPixiController {
  readonly backend: V2RendererBackend;
  setProgress: (percent: number, status: LoadingStageStatus) => void;
  setQuality: (quality: V2QualityState) => void;
  triggerCompanionCheer: () => void;
  triggerOrbBurst: (index: number) => void;
  reset: () => void;
  destroy: () => void;
}

export interface MountLoadingPixiOptions {
  host: HTMLElement;
  initialPercent: number;
  initialStatus: LoadingStageStatus;
  quality: V2QualityState;
  onInteract?: (ev: LoadingInteractEvent) => void;
  onBackendReady?: (backend: V2RendererBackend) => void;
  onContentReady?: () => void;
}

const ASSET_DORMANT = './assets/v2/loading/ball_dormant.png';
const ASSET_LIT = './assets/v2/loading/ball_lit.png';
const ASSET_CORONA = './assets/v2/loading/ball_corona.png';
const ASSET_SPARK = './assets/v2/loading/loading_spark_star.png';

export function getLoadingOrbX(index: number): number {
  const clamped = Math.max(0, Math.min(LOADING_BALL_COUNT - 1, index));
  return FIRST_ORB_X + clamped * ORB_STEP;
}

export async function mountLoadingPixiStage(
  opts: MountLoadingPixiOptions,
): Promise<LoadingPixiController> {
  let destroyed = false;
  let stageHandle: V2PixiStageHandle | null = null;
  let quality = opts.quality;
  let currentPercent = Math.max(0, Math.min(100, opts.initialPercent));
  let currentStatus: LoadingStageStatus = opts.initialStatus;
  let celebratedComplete = currentStatus === 'complete' || currentPercent >= 100;
  let starCount = 0;
  let companionIdx = 0;
  let companionTaps = 0;
  let companionOrbIdx = Math.min(
    LOADING_BALL_COUNT - 1,
    Math.floor((currentPercent / 100) * LOADING_BALL_COUNT),
  );
  let companionHopY = 0;
  let companionHopX = getLoadingOrbX(companionOrbIdx);
  let companionBaseScaleX = 1;
  let companionBaseScaleY = 1;
  let activeHopTween: gsap.core.Tween | null = null;
  let activeCheerTween: gsap.core.Tween | null = null;
  let elapsed = 0;

  const orbs: OrbNode[] = [];
  const particles: SparkParticle[] = [];
  const activeTweens: gsap.core.Tween[] = [];

  stageHandle = await createV2PixiStage(opts.host, {
    width: LOADING_STAGE_W,
    height: LOADING_STAGE_H,
    backgroundAlpha: 0,
  });

  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setProgress: () => {},
      setQuality: () => {},
      triggerCompanionCheer: () => {},
      triggerOrbBurst: () => {},
      reset: () => {},
      destroy: () => {},
    };
  }

  opts.onBackendReady?.(stageHandle.backend);

  const app = stageHandle.app;
  if (!app) {
    return {
      backend: 'canvas_fallback',
      setProgress: () => {},
      setQuality: () => {},
      triggerCompanionCheer: () => {},
      triggerOrbBurst: () => {},
      reset: () => {},
      destroy: () => stageHandle?.destroy(),
    };
  }

  // Load hand-painted 2.2 RGBA assets + all 3 starter companion sprites in parallel
  const [texDormant, texLit, texCorona, texSpark, ...companionTextures] = await Promise.all([
    loadV2Texture(ASSET_DORMANT),
    loadV2Texture(ASSET_LIT),
    loadV2Texture(ASSET_CORONA),
    loadV2Texture(ASSET_SPARK),
    ...LOADING_COMPANIONS.map((c) => loadV2Texture(c.path)),
  ]);

  if (destroyed) {
    stageHandle.destroy();
    return {
      backend: stageHandle.backend,
      setProgress: () => {},
      setQuality: () => {},
      triggerCompanionCheer: () => {},
      triggerOrbBurst: () => {},
      reset: () => {},
      destroy: () => {},
    };
  }

  const root = new Container();
  app.stage.addChild(root);

  // Subtle horizontal velvety horizon ribbon & hairline energy filament (zero boxy borders)
  const railLayer = new Container();
  const railBg = new Graphics();
  const railFill = new Graphics();
  railLayer.addChild(railBg, railFill);

  const coronaLayer = new Container();
  const orbLayer = new Container();
  const companionLayer = new Container();
  const particleLayer = new Container();

  root.addChild(railLayer, coronaLayer, orbLayer, companionLayer, particleLayer);

  // Interactive sky hit layer behind orbs
  app.stage.eventMode = 'static';
  app.stage.hitArea = app.screen;

  const trackTween = (tw: gsap.core.Tween): gsap.core.Tween => {
    activeTweens.push(tw);
    const onComplete = tw.eventCallback('onComplete');
    tw.eventCallback('onComplete', () => {
      const idx = activeTweens.indexOf(tw);
      if (idx >= 0) activeTweens.splice(idx, 1);
      if (typeof onComplete === 'function') onComplete();
    });
    return tw;
  };

  const drawRail = (pct: number, status: LoadingStageStatus): void => {
    railBg.clear();
    railFill.clear();

    const lineLeft = FIRST_ORB_X;
    const lineSpan = getLoadingOrbX(LOADING_BALL_COUNT - 1) - FIRST_ORB_X;

    // Soft sunlit cream cloud halo behind the 9 orbs (zero dark blackout band)
    const cx = LOADING_STAGE_W / 2;
    railBg.ellipse(cx, ORB_Y + 4, lineSpan * 0.64, 62).fill({ color: 0xfff8e6, alpha: 0.34 });
    railBg.ellipse(cx, ORB_Y + 2, lineSpan * 0.56, 44).fill({ color: 0xfffaf0, alpha: 0.38 });

    // Warm honey-bronze filament connecting all 9 orb centers
    railBg
      .rect(lineLeft, ORB_Y - 2.5, lineSpan, 5)
      .fill({ color: 0xc4954a, alpha: 0.62 });

    // Luminous charged filament from orb 0 up to current progress
    const fillW = lineSpan * Math.max(0, Math.min(1, pct / 100));
    if (fillW > 2) {
      const fillColor = status === 'error' ? 0xf97316 : 0xffb72b;
      railFill
        .rect(lineLeft, ORB_Y - 3, fillW, 6)
        .fill({ color: fillColor, alpha: 0.94 });
      railFill
        .rect(lineLeft, ORB_Y - 6, fillW, 12)
        .fill({ color: fillColor, alpha: 0.28 });
    }
  };

  const spawnBurst = (
    cx: number,
    cy: number,
    count: number,
    options?: { tint?: number; homingToOrb?: number; speed?: number },
  ): void => {
    if (!texSpark || quality.reducedMotionActive) return;
    const cap = quality.tier === 'low' ? 12 : quality.tier === 'medium' ? 32 : 68;
    const actualCount = quality.tier === 'low' ? Math.min(2, count) : quality.tier === 'medium' ? Math.ceil(count * 0.65) : count;

    for (let i = 0; i < actualCount; i += 1) {
      if (particles.length >= cap) break;
      const sp = new Sprite(texSpark);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
      sp.x = cx;
      sp.y = cy;
      sp.tint = options?.tint ?? 0xffe49a;
      const angle = (Math.PI * 2 * i) / actualCount + (Math.random() - 0.5) * 0.6;
      const speed = (options?.speed ?? 120) * (0.65 + Math.random() * 0.65);
      const baseScale = 0.16 + Math.random() * 0.18;
      sp.scale.set(baseScale);
      particleLayer.addChild(sp);

      const homing = typeof options?.homingToOrb === 'number';
      particles.push({
        sprite: sp,
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (homing ? 20 : 45),
        age: 0,
        life: homing ? 0.72 + Math.random() * 0.28 : 0.55 + Math.random() * 0.35,
        baseScale,
        spin: (Math.random() - 0.5) * 4.5,
        homing,
        targetX: homing ? getLoadingOrbX(options?.homingToOrb ?? 0) : cx,
        targetY: ORB_Y,
        ambient: false,
      });
    }
  };

  const seedAmbientFireflies = (): void => {
    // Clear existing ambient motes before reseeding
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      if (particles[i].ambient) {
        particles[i].sprite.destroy();
        particles.splice(i, 1);
      }
    }
    if (!texSpark || quality.reducedMotionActive || quality.tier === 'low') return;
    const count = quality.tier === 'high' ? 16 : 8;
    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(texSpark);
      sp.anchor.set(0.5);
      sp.blendMode = 'add';
      sp.tint = i % 3 === 0 ? 0xfff1c2 : 0xffcf6c;
      const x = 110 + Math.random() * (LOADING_STAGE_W - 220);
      const y = 120 + Math.random() * 480;
      const baseScale = 0.08 + Math.random() * 0.12;
      sp.x = x;
      sp.y = y;
      sp.scale.set(baseScale);
      sp.alpha = 0.25 + Math.random() * 0.35;
      particleLayer.addChild(sp);

      particles.push({
        sprite: sp,
        x,
        y,
        vx: (Math.random() - 0.5) * 14,
        vy: -(8 + Math.random() * 14),
        age: Math.random() * 4,
        life: 4 + Math.random() * 4,
        baseScale,
        spin: (Math.random() - 0.5) * 0.9,
        homing: false,
        targetX: x,
        targetY: y,
        ambient: true,
      });
    }
  };

  // Build the 9 discrete iconic 《少年精灵王》 emblem orbs
  for (let i = 0; i < LOADING_BALL_COUNT; i += 1) {
    const x = getLoadingOrbX(i);

    const corona = new Sprite(texCorona ?? Texture.EMPTY);
    corona.anchor.set(0.5);
    corona.blendMode = 'add';
    corona.x = x;
    corona.y = ORB_Y;
    const coronaSize = ORB_SIZE * CORONA_SCALE_RATIO;
    corona.width = coronaSize;
    corona.height = coronaSize;
    corona.alpha = 0;
    coronaLayer.addChild(corona);

    const orbRoot = new Container();
    orbRoot.x = x;
    orbRoot.y = ORB_Y;
    orbRoot.eventMode = 'static';
    orbRoot.cursor = 'pointer';

    const dormant = new Sprite(texDormant ?? Texture.EMPTY);
    dormant.anchor.set(0.5);
    dormant.width = ORB_SIZE;
    dormant.height = ORB_SIZE;

    const lit = new Sprite(texLit ?? Texture.EMPTY);
    lit.anchor.set(0.5);
    lit.width = ORB_SIZE;
    lit.height = ORB_SIZE;
    lit.alpha = 0;

    orbRoot.addChild(dormant, lit);
    orbLayer.addChild(orbRoot);

    const node: OrbNode = {
      index: i,
      x,
      y: ORB_Y,
      root: orbRoot,
      dormant,
      lit,
      corona,
      wasLit: false,
      hoverScale: 1,
    };
    orbs.push(node);

    orbRoot.on('pointerover', () => {
      node.hoverScale = 1.09;
      if (!quality.reducedMotionActive) {
        trackTween(
          gsap.to(node.root.scale, {
            x: 1.09,
            y: 1.09,
            duration: 0.18,
            ease: 'power2.out',
            overwrite: 'auto',
          }),
        );
      } else {
        node.root.scale.set(1.06);
      }
    });

    orbRoot.on('pointerout', () => {
      node.hoverScale = 1;
      if (!quality.reducedMotionActive) {
        trackTween(
          gsap.to(node.root.scale, {
            x: 1,
            y: 1,
            duration: 0.22,
            ease: 'power2.out',
            overwrite: 'auto',
          }),
        );
      } else {
        node.root.scale.set(1);
      }
    });

    orbRoot.on('pointertap', (ev) => {
      ev.stopPropagation();
      pulseOrb(i, true);
    });
  }

  // Build optically anchored starter companion perched on the active orb crown
  const companionShadow = new Graphics();
  const companionSprite = new Sprite(companionTextures[0] ?? Texture.EMPTY);
  companionSprite.eventMode = 'static';
  companionSprite.cursor = 'pointer';
  companionLayer.addChild(companionShadow, companionSprite);

  const applyCompanionSkin = (idx: number): void => {
    const def = LOADING_COMPANIONS[idx % LOADING_COMPANIONS.length];
    const tex = companionTextures[idx % companionTextures.length];
    if (tex) {
      companionSprite.texture = tex;
    }
    const placement = resolveSpritePlacement(def.path, companionHopX, ORB_Y + COMPANION_GROUND_OFFSET_Y, COMPANION_VISIBLE_HEIGHT);
    companionSprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
    companionSprite.width = placement.drawWidth;
    companionSprite.height = placement.drawHeight;
    companionBaseScaleX = Math.abs(companionSprite.scale.x);
    companionBaseScaleY = Math.abs(companionSprite.scale.y);

    companionShadow.clear();
    companionShadow
      .ellipse(0, 0, Math.min(28, placement.shadowRx * 0.62), Math.max(4, placement.shadowRy * 0.58))
      .fill({ color: 0x4a2a12, alpha: 0.34 });
  };

  applyCompanionSkin(companionIdx);

  const positionCompanion = (): void => {
    const baseY = ORB_Y + COMPANION_GROUND_OFFSET_Y;
    companionSprite.x = companionHopX;
    companionSprite.y = baseY + companionHopY;
    companionShadow.x = companionHopX;
    companionShadow.y = baseY + 2;
    const heightNorm = Math.max(0.42, 1 - Math.abs(companionHopY) / 96);
    companionShadow.scale.set(heightNorm);
    companionShadow.alpha = 0.55 * heightNorm;
  };
  positionCompanion();

  const hopCompanionToOrb = (targetIdx: number): void => {
    const clamped = Math.max(0, Math.min(LOADING_BALL_COUNT - 1, targetIdx));
    const targetX = getLoadingOrbX(clamped);
    const prevIdx = companionOrbIdx;
    companionOrbIdx = clamped;

    if (quality.reducedMotionActive || Math.abs(targetX - companionHopX) < 1) {
      companionHopX = targetX;
      companionHopY = 0;
      positionCompanion();
      return;
    }

    if (activeHopTween) {
      activeHopTween.kill();
      activeHopTween = null;
    }

    const hopState = { t: 0 };
    const startX = companionHopX;
    const dir = targetX >= startX ? 1 : -1;
    const arcHeight = Math.min(62, 34 + Math.abs(clamped - prevIdx) * 8);

    // Subtle takeoff squash then parabolic hop + soft landing squash
    activeHopTween = trackTween(
      gsap.to(hopState, {
        t: 1,
        duration: 0.36,
        ease: 'power2.inOut',
        onUpdate: () => {
          const p = hopState.t;
          companionHopX = startX + (targetX - startX) * p;
          companionHopY = -Math.sin(p * Math.PI) * arcHeight;
          const stretch = Math.sin(p * Math.PI) * 0.08;
          companionSprite.scale.set(
            companionBaseScaleX * (1 - stretch * 0.55) * (dir < 0 ? -1 : 1),
            companionBaseScaleY * (1 + stretch),
          );
          positionCompanion();
        },
        onComplete: () => {
          activeHopTween = null;
          companionHopX = targetX;
          companionHopY = 0;
          companionSprite.scale.set(companionBaseScaleX, companionBaseScaleY);
          positionCompanion();
          spawnBurst(targetX, ORB_Y + COMPANION_GROUND_OFFSET_Y, 4, {
            tint: LOADING_COMPANIONS[companionIdx].tint,
            speed: 85,
          });
        },
      }),
    );
  };

  const cheerCompanion = (fromUserTap: boolean): void => {
    const def = LOADING_COMPANIONS[companionIdx];
    if (fromUserTap) {
      starCount += 1;
      companionTaps += 1;
      // Every 3 taps playfully cycles starter companion with a magical sparkle puff
      if (companionTaps % 3 === 0) {
        companionIdx = (companionIdx + 1) % LOADING_COMPANIONS.length;
        applyCompanionSkin(companionIdx);
      }
      opts.onInteract?.({
        kind: 'companion',
        companionName: LOADING_COMPANIONS[companionIdx].name,
        starCount,
      });
    }

    spawnBurst(companionHopX, ORB_Y + COMPANION_GROUND_OFFSET_Y - 34, 8, {
      tint: def.tint,
      speed: 135,
    });

    if (quality.reducedMotionActive) return;

    if (activeCheerTween) {
      activeCheerTween.kill();
      activeCheerTween = null;
    }
    const jump = { p: 0 };
    activeCheerTween = trackTween(
      gsap.to(jump, {
        p: 1,
        duration: 0.44,
        ease: 'power2.out',
        onUpdate: () => {
          companionHopY = -Math.sin(jump.p * Math.PI) * 44;
          positionCompanion();
        },
        onComplete: () => {
          activeCheerTween = null;
          companionHopY = 0;
          positionCompanion();
        },
      }),
    );
  };

  companionSprite.on('pointertap', (ev) => {
    ev.stopPropagation();
    cheerCompanion(true);
  });

  const pulseOrb = (index: number, fromUserTap: boolean): void => {
    const node = orbs[index];
    if (!node) return;
    if (fromUserTap) {
      starCount += 1;
      opts.onInteract?.({
        kind: 'orb',
        orbIndex: index,
        starCount,
      });
    }

    spawnBurst(node.x, node.y, fromUserTap ? 7 : 9, {
      tint: index < Math.floor((currentPercent / 100) * LOADING_BALL_COUNT) ? 0xffe484 : 0xffc66d,
      speed: fromUserTap ? 130 : 155,
    });

    if (quality.reducedMotionActive) return;

    trackTween(
      gsap.fromTo(
        node.root.scale,
        { x: 0.85, y: 0.85 },
        {
          x: node.hoverScale,
          y: node.hoverScale,
          duration: 0.42,
          ease: 'back.out(2.6)',
          overwrite: 'auto',
        },
      ),
    );
    trackTween(
      gsap.fromTo(
        node.corona.scale,
        {
          x: (ORB_SIZE * CORONA_SCALE_RATIO) / Math.max(1, node.corona.texture.width) * 0.9,
          y: (ORB_SIZE * CORONA_SCALE_RATIO) / Math.max(1, node.corona.texture.height) * 0.9,
        },
        {
          x: (ORB_SIZE * CORONA_SCALE_RATIO) / Math.max(1, node.corona.texture.width) * 1.12,
          y: (ORB_SIZE * CORONA_SCALE_RATIO) / Math.max(1, node.corona.texture.height) * 1.12,
          duration: 0.28,
          yoyo: true,
          repeat: 1,
          ease: 'sine.out',
          overwrite: 'auto',
        },
      ),
    );
  };

  // Clicking open sky spawns starlight fireflies that curve gently into the active charging orb
  app.stage.on('pointertap', (ev) => {
    const pt = ev.global;
    const activeIdx = Math.min(
      LOADING_BALL_COUNT - 1,
      Math.floor((currentPercent / 100) * LOADING_BALL_COUNT),
    );
    starCount += 1;
    spawnBurst(pt.x, pt.y, 6, {
      tint: 0xffe69c,
      homingToOrb: activeIdx,
      speed: 110,
    });
    opts.onInteract?.({ kind: 'sky', orbIndex: activeIdx, starCount });
  });

  const runCompleteWave = (): void => {
    if (quality.reducedMotionActive) return;
    orbs.forEach((node, idx) => {
      gsap.delayedCall(idx * 0.055, () => {
        if (!destroyed) pulseOrb(idx, false);
      });
    });
    gsap.delayedCall(0.32, () => {
      if (!destroyed) cheerCompanion(false);
    });
  };

  const syncProgressVisuals = (pct: number, status: LoadingStageStatus, immediate = false): void => {
    const clamped = Math.max(0, Math.min(100, pct));
    currentPercent = clamped;
    currentStatus = status;

    drawRail(clamped, status);

    const exactProgress = (clamped / 100) * LOADING_BALL_COUNT;
    const litCount = clamped >= 100 ? LOADING_BALL_COUNT : Math.floor(exactProgress);
    const activeIdx = Math.min(LOADING_BALL_COUNT - 1, litCount);
    const subFill = Math.max(0, Math.min(1, exactProgress - litCount));

    orbs.forEach((node, idx) => {
      if (idx < litCount) {
        node.lit.alpha = 1;
        node.dormant.alpha = 0;
        node.corona.tint = 0xffffff;
        if (!node.wasLit) {
          node.wasLit = true;
          if (!immediate) pulseOrb(idx, false);
        }
      } else if (idx === activeIdx && clamped < 100) {
        node.wasLit = false;
        node.dormant.alpha = 1;
        node.lit.alpha = status === 'error' ? 0.35 : 0.14 + subFill * 0.78;
        node.corona.tint = status === 'error' ? 0xff7040 : 0xffdf80;
      } else {
        node.wasLit = false;
        node.dormant.alpha = 1;
        node.lit.alpha = 0;
        node.corona.alpha = 0;
      }
    });

    const targetCompanionOrb = clamped >= 100 ? LOADING_BALL_COUNT - 1 : activeIdx;
    if (immediate) {
      companionOrbIdx = targetCompanionOrb;
      companionHopX = getLoadingOrbX(targetCompanionOrb);
      companionHopY = 0;
      positionCompanion();
    } else if (targetCompanionOrb !== companionOrbIdx) {
      hopCompanionToOrb(targetCompanionOrb);
    }

    if ((status === 'complete' || clamped >= 100) && !celebratedComplete) {
      celebratedComplete = true;
      if (!immediate) runCompleteWave();
    }
  };

  seedAmbientFireflies();
  syncProgressVisuals(currentPercent, currentStatus, true);
  opts.onContentReady?.();

  // Per-frame 60fps calm breathing loop (4.4s rhythm aligned with 2.1 cover)
  const onTick = (ticker: { deltaMS: number }): void => {
    if (destroyed) return;
    const dt = Math.min(0.05, ticker.deltaMS / 1000);
    elapsed += dt;

    const exactProgress = (currentPercent / 100) * LOADING_BALL_COUNT;
    const litCount = currentPercent >= 100 ? LOADING_BALL_COUNT : Math.floor(exactProgress);
    const activeIdx = Math.min(LOADING_BALL_COUNT - 1, litCount);
    const breatheFreq = (Math.PI * 2) / 4.4;

    orbs.forEach((node, idx) => {
      if (idx < litCount) {
        const wave = quality.reducedMotionActive
          ? 0.5
          : 0.5 + 0.5 * Math.sin(elapsed * breatheFreq - idx * 0.42);
        node.corona.alpha = 0.58 + wave * 0.30;
        if (!quality.reducedMotionActive) {
          node.corona.rotation += dt * 0.16;
          node.root.y = ORB_Y + Math.sin(elapsed * breatheFreq - idx * 0.42) * 2.2;
          node.corona.y = node.root.y;
        }
      } else if (idx === activeIdx && currentPercent < 100) {
        const pulse = quality.reducedMotionActive
          ? 0.65
          : 0.42 + 0.42 * (0.5 + 0.5 * Math.sin(elapsed * 4.2));
        node.corona.alpha = currentStatus === 'error' ? 0.45 + 0.25 * Math.sin(elapsed * 3.0) : pulse;
        if (!quality.reducedMotionActive) {
          node.corona.rotation -= dt * 0.42;
        }
      } else {
        node.corona.alpha = 0;
        node.root.y = ORB_Y;
        node.corona.y = ORB_Y;
      }
    });

    // Subtle idle companion breathing bob when perched on orb
    if (!quality.reducedMotionActive && companionHopY === 0) {
      const bob = Math.sin(elapsed * 3.1) * 2.4;
      companionSprite.y = ORB_Y + COMPANION_GROUND_OFFSET_Y + bob;
    }

    // Update ambient + burst/homing particles
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += dt;

      if (p.ambient) {
        p.x += p.vx * dt + Math.sin(elapsed * 0.9 + i) * 6 * dt;
        p.y += p.vy * dt;
        if (p.y < 80) {
          p.y = 620;
          p.x = 120 + Math.random() * (LOADING_STAGE_W - 240);
        }
        const twinkle = 0.22 + 0.36 * (0.5 + 0.5 * Math.sin(elapsed * 2.2 + i * 1.7));
        p.sprite.x = p.x;
        p.sprite.y = p.y;
        p.sprite.alpha = twinkle;
        p.sprite.rotation += p.spin * dt;
        continue;
      }

      if (p.age >= p.life) {
        p.sprite.destroy();
        particles.splice(i, 1);
        continue;
      }

      const norm = p.age / p.life;
      if (p.homing && norm > 0.24) {
        const pull = 6.8 * dt;
        p.vx += (p.targetX - p.x) * pull * 3.2;
        p.vy += (p.targetY - p.y) * pull * 3.2;
        p.vx *= 0.90;
        p.vy *= 0.90;
      } else {
        p.vx *= 0.95;
        p.vy = p.vy * 0.95 + 48 * dt;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.sprite.x = p.x;
      p.sprite.y = p.y;
      p.sprite.rotation += p.spin * dt;
      p.sprite.alpha = norm < 0.15 ? norm / 0.15 : Math.max(0, 1 - (norm - 0.15) / 0.85);
      const sc = p.baseScale * (1 - norm * 0.45);
      p.sprite.scale.set(Math.max(0.03, sc));
    }
  };

  app.ticker.add(onTick);

  return {
    backend: stageHandle.backend,
    setProgress: (percent, status) => {
      if (destroyed) return;
      syncProgressVisuals(percent, status, false);
    },
    setQuality: (next) => {
      if (destroyed) return;
      const tierChanged =
        next.tier !== quality.tier || next.reducedMotionActive !== quality.reducedMotionActive;
      quality = next;
      if (tierChanged) seedAmbientFireflies();
    },
    triggerCompanionCheer: () => {
      if (!destroyed) cheerCompanion(true);
    },
    triggerOrbBurst: (index) => {
      if (!destroyed) pulseOrb(index, true);
    },
    reset: () => {
      if (destroyed) return;
      celebratedComplete = false;
      orbs.forEach((o) => {
        o.wasLit = false;
      });
      syncProgressVisuals(0, 'loading', true);
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      for (const tw of activeTweens) {
        tw.kill();
      }
      activeTweens.length = 0;
      try {
        app.ticker.remove(onTick);
      } catch {
        // Ignore teardown race
      }
      stageHandle?.destroy();
    },
  };
}
