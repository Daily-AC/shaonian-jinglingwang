/**
 * PixiJS v8 + GSAP Unified Battle Stage Controller (V2 1.2 — PVE & PVP shared kernel).
 *
 * Manages:
 *   - Overscanned atmospheric background scene (`1.34×` bleed) + subtle cinema vignette
 *     so continuous 2014-authentic pan-and-zoom cinematography (`1.0× -> 1.40×`) never reveals edges
 *   - Quality-aware weather particle layer (`sunny`, `rain`, `snow`, `sand`, `moon`)
 *   - Single continuous battlefield stage (ZERO hard jump-cuts or duplicate pedestals):
 *       `bg -> weather -> cinema -> pedestals -> groundVfx -> afterimage -> fighters -> vfx -> popups`
 *   - Race-free in-place transient `*_hurt.png` pain-pose swap & recovery
 *   - Preloaded 16-texture anime VFX atlas + 8-frame sequential `地狱战车` strip +
 *     12-glyph hand-painted comic damage bitmap font + 3 signature ultimate hero cutouts
 */

import type gsap from 'gsap';
import {
  ColorMatrixFilter,
  Container,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  TextStyle,
  Texture,
  type Application,
} from 'pixi.js';
import type { CostumeBonus, SpriteInstance, WeatherType } from '../../data/types.ts';
import { getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import type { BattleSpeed } from '../../engine/battleSetup.ts';
import { calcStats, getDisplaySpeciesId, isSpriteShiny } from '../../engine/core.ts';
import { createV2PixiStage, loadV2Texture, type V2PixiStageHandle } from '../runtime/pixiApp.ts';
import { createV2Timeline, getV2QualityState, type V2QualityState } from '../runtime/qualityManager.ts';
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';
import {
  disposeTimeline,
  isLiveActionTimeline,
  killNodeTreeTweens,
  killTargetTweens,
} from './battleGsapLifecycle.ts';
import { BattleJuiceController } from './battleJuice.ts';
import { battleJuiceAudio } from './battleJuiceAudio.ts';
import battleVfxAtlasManifest from './battleVfxAtlasManifest.json';
import {
  resolveBattleSpriteFlip,
  resolveSafeV2HurtAssetPath,
  type V2BattleAttackCue,
  type V2BattleTerrain,
} from './battleTypes.ts';
import {
  playBattleCaptureChoreography,
  type V2CaptureAtlas,
  type V2CaptureCue,
} from './battleCapturePixi.ts';
import {
  playBattleAttackChoreography,
  type FighterVisualRef,
  type V2BattleVfxAtlas,
} from './battleVfxPixi.ts';

const STAGE_W = 1280;
const STAGE_H = 720;

const PLAYER_BASE_X = 336;
const ENEMY_BASE_X = 944;
const FIGHTER_FEET_Y = 486;
const PEDESTAL_CENTER_Y = 488;
const PEDESTAL_TARGET_W = 368;
const FIGHTER_TARGET_H = 248;

export interface BattleStageMountProps {
  hostEl: HTMLElement;
  bgImage: string;
  terrain: V2BattleTerrain;
  weather: WeatherType;
  player: SpriteInstance;
  enemy: SpriteInstance;
  playerCostumeBonus?: CostumeBonus;
  playerMaxHpOverride?: number;
  enemyMaxHpOverride?: number;
  getPlaybackSpeed: () => BattleSpeed;
  getScreenShake: () => boolean;
  hologramEnemy?: boolean;
  onReady: (info: { backend: string }) => void;
  onProgress?: (percent: number, label: string) => void;
  onError: (reason: string) => void;
  onImpactHudShake?: (side: 'player' | 'enemy', heavy: boolean) => void;
}

export interface BattleStageController {
  syncFighter: (
    side: 'player' | 'enemy',
    inst: SpriteInstance,
    animateSwitchIn?: boolean,
    maxHpOverride?: number,
  ) => Promise<void>;
  playFaint: (side: 'player' | 'enemy') => Promise<void>;
  playTurnBanner: (text: string) => void;
  playAttack: (cue: V2BattleAttackCue, onImpactApplyHp: () => void) => Promise<void>;
  playCapture: (cue: V2CaptureCue, onTimelineReady?: (skipFn: () => void) => void) => Promise<void>;
  applyQuality: (q: V2QualityState) => void;
  getDiagnostics: () => {
    backend: string;
    playerOptical: { x: number; y: number } | null;
    enemyOptical: { x: number; y: number } | null;
  };
  destroy: () => void;
}

interface ActiveSlotRuntime {
  side: 'player' | 'enemy';
  uid: string;
  assetPath: string;
  latestInst: SpriteInstance;
  maxHpOverride?: number;
  visual: FighterVisualRef;
  breathTl: gsap.core.Timeline | null;
  lifetime: AbortController;
}

function createLinkedAbort(signals: ReadonlyArray<AbortSignal | undefined>): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const active = signals.filter((s): s is AbortSignal => Boolean(s));
  if (active.some((s) => s.aborted)) {
    controller.abort();
    return { signal: controller.signal, cleanup: () => {} };
  }
  const onAbort = () => {
    cleanup();
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };
  const cleanup = () => {
    for (const s of active) {
      s.removeEventListener('abort', onAbort);
    }
  };
  for (const s of active) {
    s.addEventListener('abort', onAbort, { once: true });
  }
  return { signal: controller.signal, cleanup };
}

function resolveBattleAsset(
  inst: SpriteInstance,
  costumeBonus?: CostumeBonus,
  maxHpOverride?: number,
): string {
  const displayId = getDisplaySpeciesId(inst);
  const shiny = isSpriteShiny(inst);
  const maxHp = Math.max(1, maxHpOverride ?? calcStats(inst, costumeBonus).hp);
  const lowHp = inst.hp / maxHp <= 0.3;
  if (lowHp) {
    const hurtPath = resolveSafeV2HurtAssetPath(displayId, shiny);
    if (hurtPath) return hurtPath;
  }
  return getSpriteAssetPath(displayId, shiny);
}

// Special poses and dedicated shiny art are optional. A missing image must
// not leave a blank slot, which would also bypass the entire damage sequence.
async function loadFighterArt(inst: SpriteInstance, preferred: string) {
  const displayId = getDisplaySpeciesId(inst);
  const speciesId = inst.speciesId;
  const shiny = isSpriteShiny(inst);
  const paths = new Set([
    preferred,
    getSpriteAssetPath(displayId, shiny),
    getSpriteAssetPath(displayId),
    resolveSafeV2HurtAssetPath(displayId, shiny),
    // Juvenile/mega display aliases can lack a dedicated asset. Keep the
    // canonical species art as a visible fallback.
    getSpriteAssetPath(speciesId, shiny),
    getSpriteAssetPath(speciesId),
    resolveSafeV2HurtAssetPath(speciesId, shiny),
  ]);
  for (const assetPath of paths) {
    if (!assetPath) continue;
    const texture = await loadV2Texture(assetPath);
    if (texture) return { texture, assetPath };
  }
  return null;
}

function buildPixiShinyFilter(inst: SpriteInstance, assetPath: string): ColorMatrixFilter | null {
  if (!isSpriteShiny(inst)) return null;
  const displayId = getDisplaySpeciesId(inst);
  // Dedicated normal/shiny art carries its own palette. Hurt art usually has
  // only the normal pose, so keep the shiny filter active during the reaction.
  const dedicatedShinyArt =
    assetPath.endsWith('_shiny.png') || assetPath.endsWith('_shiny_hurt.png');
  const cssFilter = getSpriteShinyFilter(displayId, true, !dedicatedShinyArt);
  if (!cssFilter) return null;
  const hueMatch = cssFilter.match(/hue-rotate\(\s*(-?\d+(?:\.\d+)?)deg\s*\)/i);
  const deg = hueMatch ? Number(hueMatch[1]) : 180;
  const cm = new ColorMatrixFilter();
  cm.hue(deg, false);
  cm.saturate(0.26, true);
  return cm;
}

export async function mountBattleStage(
  props: BattleStageMountProps,
): Promise<BattleStageController> {
  let destroyed = false;
  const lifetime = new AbortController();
  let qualityState: V2QualityState = getV2QualityState();
  const juice = new BattleJuiceController(
    {
      shakeStrength: props.getScreenShake() ? 0.85 : 0,
      reduceFlash: qualityState.reducedMotionActive,
      reduceMotion: qualityState.reducedMotionActive,
    },
    160,
  );
  const activeActionTimelines = new Set<gsap.core.Timeline>();
  const activeActionBaseScales = new WeakMap<gsap.core.Timeline, number>();
  const disposedActionTimelines = new WeakSet<gsap.core.Timeline>();
  let activeChoreographyAbort: AbortController | null = null;
  const untrackActionTimeline = (timeline: gsap.core.Timeline) => {
    disposedActionTimelines.add(timeline);
    activeActionTimelines.delete(timeline);
  };
  const beginChoreography = () => {
    if (activeChoreographyAbort && !activeChoreographyAbort.signal.aborted) {
      activeChoreographyAbort.abort();
    }
    const controller = new AbortController();
    activeChoreographyAbort = controller;
    return {
      signal: controller.signal,
      release: () => {
        if (activeChoreographyAbort === controller) {
          activeChoreographyAbort = null;
        }
      },
    };
  };
  // Apply playback speed & generational hitstop simTimeScale to active combat actions.
  // Real-time decision clock, idle breathing and other scenes keep their own pace.
  const actionTimeline = (vars: gsap.TimelineVars) => {
    const userOnComplete = vars.onComplete;
    const userOnInterrupt = vars.onInterrupt;
    const timeline = createV2Timeline({
      ...vars,
      onComplete(...args: unknown[]) {
        untrackActionTimeline(timeline);
        if (typeof userOnComplete === 'function') {
          userOnComplete.apply(this, args);
        }
      },
      onInterrupt(...args: unknown[]) {
        untrackActionTimeline(timeline);
        if (typeof userOnInterrupt === 'function') {
          userOnInterrupt.apply(this, args);
        }
      },
    });
    const origKill = timeline.kill.bind(timeline);
    timeline.kill = ((...args: Parameters<gsap.core.Timeline['kill']>) => {
      untrackActionTimeline(timeline);
      const result = origKill(...args);
      if (args.length === 0) {
        timeline.clear();
      }
      return result;
    }) as gsap.core.Timeline['kill'];
    activeActionTimelines.add(timeline);
    const baseScale = timeline.timeScale();
    activeActionBaseScales.set(timeline, baseScale);
    return timeline.timeScale(baseScale * props.getPlaybackSpeed() * juice.getSimTimeScale());
  };
  // Tie transient stage timelines (switch-in, faint) to `lifetime.signal` and any
  // slot-scoped signals so `destroy()` or `disposeSlot()` stops GSAP before Pixi
  // nulls `container._position` (prevents `get x` / `position.set` null crashes).
  const runAbortableTimeline = (
    build: (tl: gsap.core.Timeline) => void,
    onCleanup?: () => void,
    extraSignals: ReadonlyArray<AbortSignal | undefined> = [],
  ): Promise<void> => {
    const linked = createLinkedAbort([lifetime.signal, ...extraSignals]);
    if (destroyed || linked.signal.aborted) {
      linked.cleanup();
      onCleanup?.();
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        linked.signal.removeEventListener('abort', onAbort);
        linked.cleanup();
        untrackActionTimeline(tl);
        disposeTimeline(tl, activeActionTimelines);
        try {
          onCleanup?.();
        } finally {
          resolve();
        }
      };
      const onAbort = () => finish();
      const tl = actionTimeline({ onComplete: () => finish() });
      linked.signal.addEventListener('abort', onAbort, { once: true });
      build(tl);
    });
  };
  props.onProgress?.(12, '正在初始化战斗舞台…');

  const stageHandle: V2PixiStageHandle = await createV2PixiStage(props.hostEl, {
    width: STAGE_W,
    height: STAGE_H,
    backgroundColor: 0x0b101d,
    backgroundAlpha: 1,
    onContextLost: () => {
      if (!destroyed) {
        props.onError('图形上下文丢失');
      }
    },
  });

  if (destroyed) {
    stageHandle.destroy();
    return createNoopBattleController();
  }

  const app: Application | null = stageHandle.app;
  if (!app) {
    props.onError('战斗画布图形上下文初始化失败，请重试。');
    return createNoopBattleController();
  }

  // Camera rig handles smooth anime zoom/pan cut-ins around stage center,
  // while cameraRoot inside receives independent trauma shake without fighting pivot!
  const cameraRig = new Container();
  cameraRig.pivot.set(STAGE_W / 2, STAGE_H / 2);
  cameraRig.position.set(STAGE_W / 2, STAGE_H / 2);
  app.stage.addChild(cameraRig);

  const cameraRoot = new Container();
  cameraRig.addChild(cameraRoot);

  // Keep the opening banner independent of battlefield zoom.
  const bannerLayer = new Container();
  app.stage.addChild(bannerLayer);

  const pedestalPath = `./assets/v2/battle/pedestal_${props.terrain}.png`;
  props.onProgress?.(36, '正在加载战场场景与擂台…');
  // Non-blocking first frame: only await background + pedestal (plus 2 fighters below);
  // the VFX / chariot / signature / comic-digit / capture textures stream in-place after onReady.
  const [bgTex, pedestalTex] = await Promise.all([
    loadV2Texture(props.bgImage),
    loadV2Texture(pedestalPath),
  ]);
  props.onProgress?.(68, '正在召唤出战精灵…');

  const captureAtlas: V2CaptureAtlas = {
    beamFunnel: null,
    sealRing: null,
    starBurst: null,
    breakBurst: null,
    trailComet: null,
  };

  const vfxAtlas: V2BattleVfxAtlas = {
    fireBurst: null,
    waterWave: null,
    leafWhirl: null,
    lightningBolt: null,
    iceShards: null,
    slashArc: null,
    rockEruption: null,
    energyFist: null,
    impactCyanSplash: null,
    impactGoldBoom: null,
    arcaneVortex: null,
    windCyclone: null,
    buffPillar: null,
    healPetals: null,
    groundShock: null,
    chargeStar: null,
    chariotFrames: [null, null, null, null, null, null, null, null],
    sigPandaFistBlue: null,
    sigSanctionSigil: null,
    sigXialuluBeam: null,
    sigNianshouBurst: null,
    digits: {
      '0': null,
      '1': null,
      '2': null,
      '3': null,
      '4': null,
      '5': null,
      '6': null,
      '7': null,
      '8': null,
      '9': null,
      minus: null,
      plus: null,
    },
  };

  if (destroyed) {
    stageHandle.destroy();
    return createNoopBattleController();
  }

  // L0: Overscanned atmospheric battle background (`1.34×` bleed prevents black edges at 1.40× pan-zoom!)
  const bgLayer = new Container();
  cameraRoot.addChild(bgLayer);

  if (bgTex) {
    const bgSprite = new Sprite(bgTex);
    const coverScale = Math.max(STAGE_W / Math.max(1, bgTex.width), STAGE_H / Math.max(1, bgTex.height));
    const overscanScale = coverScale * 1.34;
    bgSprite.scale.set(overscanScale);
    bgSprite.position.set(
      (STAGE_W - bgTex.width * overscanScale) / 2,
      (STAGE_H - bgTex.height * overscanScale) / 2,
    );
    bgLayer.addChild(bgSprite);
  }

  // Subtle sunlit daytime atmospheric glaze (zero dark navy veil or horizontal ceiling bar!)
  const atmosShade = new Graphics();
  atmosShade.rect(-360, -220, STAGE_W + 720, STAGE_H + 440).fill({ color: 0xfff8e2, alpha: 0.06 });
  bgLayer.addChild(atmosShade);

  // L1: Weather motes
  const weatherLayer = new Container();
  cameraRoot.addChild(weatherLayer);

  interface WeatherMote {
    g: Graphics;
    vx: number;
    vy: number;
  }
  const weatherMotes: WeatherMote[] = [];
  const spawnWeatherParticles = () => {
    if (destroyed || weatherLayer.destroyed) return;
    const oldMotes = weatherLayer.removeChildren();
    for (const mote of oldMotes) {
      if (!mote.destroyed) mote.destroy();
    }
    weatherMotes.length = 0;
    if (props.weather === 'clear') return;
    const baseCount = props.weather === 'rain' ? 38 : props.weather === 'snow' ? 32 : 20;
    const count = Math.max(6, Math.round(baseCount * qualityState.particleDensity));
    for (let i = 0; i < count; i += 1) {
      const g = new Graphics();
      let vx: number;
      let vy: number;
      if (props.weather === 'snow') {
        g.circle(0, 0, 2.2 + (i % 3) * 1.1).fill({ color: 0xe6fbff, alpha: 0.72 });
        vx = -18 - (i % 4) * 6;
        vy = 36 + (i % 5) * 10;
      } else if (props.weather === 'rain') {
        g.moveTo(0, 0).lineTo(-7, 22).stroke({ width: 1.8, color: 0x93c5fd, alpha: 0.48 });
        vx = -110;
        vy = 340 + (i % 4) * 40;
      } else if (props.weather === 'sand') {
        g.circle(0, 0, 2 + (i % 3)).fill({ color: 0xfde68a, alpha: 0.45 });
        vx = 135 + (i % 4) * 25;
        vy = 12 + (i % 3) * 6;
      } else if (props.weather === 'sunny') {
        g.circle(0, 0, 3 + (i % 3) * 1.4).fill({ color: 0xfff3b0, alpha: 0.34 });
        vx = 10;
        vy = -14 - (i % 3) * 5;
      } else {
        g.circle(0, 0, 2.6 + (i % 3)).fill({ color: 0xc4b5fd, alpha: 0.45 });
        vx = -8;
        vy = -12 - (i % 3) * 6;
      }
      g.position.set((i * 97) % STAGE_W, (i * 61) % 540);
      weatherLayer.addChild(g);
      weatherMotes.push({ g, vx, vy });
    }
  };
  spawnWeatherParticles();

  // L1.5: Cinema dim & radial anime speedlines behind pedestals/fighters
  const cinemaLayer = new Container();
  cameraRoot.addChild(cinemaLayer);

  // L2: Single continuous battlefield stage (pedestals -> groundVfx -> afterimage -> fighters -> vfx -> popups)
  const pedestalLayer = new Container();
  cameraRoot.addChild(pedestalLayer);

  const mountPedestal = (parent: Container, cx: number, cy: number, targetW: number, flip: boolean) => {
    if (!pedestalTex) return;
    const sp = new Sprite(pedestalTex);
    sp.anchor.set(0.5, 0.56);
    const sc = targetW / Math.max(1, pedestalTex.width);
    sp.scale.set(flip ? -sc : sc, sc);
    sp.position.set(cx, cy);
    parent.addChild(sp);
  };
  mountPedestal(pedestalLayer, PLAYER_BASE_X, PEDESTAL_CENTER_Y, PEDESTAL_TARGET_W, false);
  mountPedestal(pedestalLayer, ENEMY_BASE_X, PEDESTAL_CENTER_Y, PEDESTAL_TARGET_W, true);

  // Ground VFX (magic circles & pedestal shockwaves) sit cleanly ON pedestals and UNDER fighters' feet!
  const groundVfxLayer = new Container();
  const afterimageLayer = new Container();
  const fighterLayer = new Container();
  const vfxLayer = new Container();
  const particlePoolLayer = new Container();
  const popupLayer = new Container();
  cameraRoot.addChild(groundVfxLayer);
  cameraRoot.addChild(afterimageLayer);
  cameraRoot.addChild(fighterLayer);
  cameraRoot.addChild(vfxLayer);
  cameraRoot.addChild(particlePoolLayer);
  cameraRoot.addChild(popupLayer);

  // Pre-allocated single-texture particle Sprite pool (0 per-hit Graphics allocations!)
  let sharedSparkTex: Texture | null = null;
  const pooledSprites: Sprite[] = [];
  try {
    const sparkGfx = new Graphics();
    sparkGfx.ellipse(12, 6, 11, 4.5).fill({ color: 0xffffff, alpha: 0.98 });
    sharedSparkTex = app.renderer.generateTexture(sparkGfx);
    sparkGfx.destroy();
    for (let i = 0; i < juice.particles.capacity; i += 1) {
      const sp = new Sprite(sharedSparkTex);
      sp.anchor.set(0.5, 0.5);
      sp.visible = false;
      particlePoolLayer.addChild(sp);
      pooledSprites.push(sp);
    }
  } catch {
    sharedSparkTex = null;
  }

  // Reusable WCAG 2.3.1-guarded full-stage flash overlay (<= 3 bright flashes / 1000ms)
  const flashOverlay = new Graphics();
  flashOverlay.rect(0, 0, STAGE_W, STAGE_H).fill({ color: 0xffffff, alpha: 1 });
  flashOverlay.alpha = 0;
  flashOverlay.visible = false;
  app.stage.addChild(flashOverlay);

  let playerSlot: ActiveSlotRuntime | null = null;
  let enemySlot: ActiveSlotRuntime | null = null;
  const transientHurtSides = new Set<'player' | 'enemy'>();
  const latestSync = new Map<'player' | 'enemy', symbol>();

  const rebuildBreathTimeline = (slot: ActiveSlotRuntime) => {
    disposeTimeline(slot.breathTl);
    slot.breathTl = null;
    if (destroyed || slot.visual.root.destroyed || slot.visual.sprite.destroyed) return;
    slot.visual.sprite.scale.set(slot.visual.baseScaleX, slot.visual.baseScaleY);
    const breathTl = createV2Timeline({ repeat: -1, yoyo: true });
    breathTl.to(slot.visual.sprite.scale, {
      y: slot.visual.baseScaleY * 1.028,
      x: slot.visual.baseScaleX * 0.985,
      duration: slot.side === 'player' ? 1.32 : 1.46,
      ease: 'sine.inOut',
    });
    if (qualityState.reducedMotionActive) {
      breathTl.pause(0);
    }
    slot.breathTl = breathTl;
  };

  const applySlotTextureInPlace = (slot: ActiveSlotRuntime, tex: Texture, assetPath: string) => {
    if (destroyed || slot.visual.root.destroyed || slot.visual.sprite.destroyed || tex.destroyed) return;
    const placement = resolveSpritePlacement(
      assetPath,
      slot.visual.baseX,
      slot.visual.baseY,
      FIGHTER_TARGET_H,
      slot.visual.flipX,
    );
    slot.visual.sprite.texture = tex;
    const shiny = buildPixiShinyFilter(slot.latestInst, assetPath);
    slot.visual.sprite.filters = shiny ? [shiny] : [];
    slot.visual.sprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
    const nextScaleX = (placement.drawWidth / Math.max(1, tex.width)) * (slot.visual.flipX ? -1 : 1);
    const nextScaleY = placement.drawHeight / Math.max(1, tex.height);
    slot.visual.baseScaleX = nextScaleX;
    slot.visual.baseScaleY = nextScaleY;
    slot.visual.sprite.scale.set(nextScaleX, nextScaleY);
    slot.visual.opticalX = placement.opticalX;
    slot.visual.opticalY = placement.opticalY;
    slot.visual.assetPath = assetPath;
    slot.assetPath = assetPath;
  };

  const swapFighterToHurt = (
    side: 'player' | 'enemy',
    hurtTex: Texture | null,
    hurtPath: string | null,
    expectedSlot?: ActiveSlotRuntime | null,
  ) => {
    const slot = side === 'player' ? playerSlot : enemySlot;
    if (
      destroyed ||
      !slot ||
      (expectedSlot && slot !== expectedSlot) ||
      !hurtTex ||
      hurtTex.destroyed ||
      !hurtPath ||
      slot.visual.root.destroyed ||
      slot.visual.sprite.destroyed
    ) {
      return;
    }
    transientHurtSides.add(side);
    slot.breathTl?.pause();
    applySlotTextureInPlace(slot, hurtTex, hurtPath);
  };

  const releaseTransientHurt = async (
    side: 'player' | 'enemy',
    expectedSlot?: ActiveSlotRuntime | null,
  ) => {
    const currentSlot = side === 'player' ? playerSlot : enemySlot;
    if (expectedSlot && currentSlot !== expectedSlot) return;
    transientHurtSides.delete(side);
    const slot = currentSlot;
    if (!slot || destroyed || slot.visual.root.destroyed || slot.visual.sprite.destroyed) return;
    const expectedPath = resolveBattleAsset(
      slot.latestInst,
      side === 'player' ? props.playerCostumeBonus : undefined,
      slot.maxHpOverride,
    );
    if (slot.assetPath !== expectedPath) {
      const sync = latestSync.get(side);
      const art = await loadFighterArt(slot.latestInst, expectedPath);
      if (
        !destroyed &&
        art &&
        latestSync.get(side) === sync &&
        (side === 'player' ? playerSlot : enemySlot) === slot &&
        !slot.visual.root.destroyed
      ) {
        applySlotTextureInPlace(slot, art.texture, art.assetPath);
      }
    }
    if (!destroyed && (side === 'player' ? playerSlot : enemySlot) === slot && !slot.visual.root.destroyed) {
      rebuildBreathTimeline(slot);
    }
  };

  const disposeSlot = (slot: ActiveSlotRuntime | null) => {
    if (!slot) return;
    // Synchronously cancel any active attack/capture/faint/switch-in timelines referencing
    // this slot BEFORE destroying its Pixi display subtree (which nulls `_position`/`effects`).
    if (!slot.lifetime.signal.aborted) {
      slot.lifetime.abort();
    }
    disposeTimeline(slot.breathTl);
    slot.breathTl = null;
    const { root, visualWrap, sprite, shadow } = slot.visual;
    killTargetTweens(
      root,
      visualWrap,
      !visualWrap.destroyed ? visualWrap.scale : null,
      sprite,
      !sprite.destroyed ? sprite.scale : null,
      shadow,
      !shadow.destroyed ? shadow.scale : null,
    );
    if (!root.destroyed) {
      if (root.parent && !root.parent.destroyed) {
        root.removeFromParent();
      }
      root.destroy({ children: true });
    }
  };

  const mountOrUpdateFighter = async (
    side: 'player' | 'enemy',
    inst: SpriteInstance,
    animateSwitchIn = false,
    maxHpOverride?: number,
  ): Promise<void> => {
    if (destroyed) return;
    // A restored fighter may already have the right texture. Even that
    // synchronous update supersedes a pending low-HP image or switch.
    const sync = Symbol();
    latestSync.set(side, sync);
    const prev = side === 'player' ? playerSlot : enemySlot;
    const effectiveMaxHpOverride =
      maxHpOverride ?? (prev && prev.uid === inst.uid ? prev.maxHpOverride : undefined);
    const preferred = resolveBattleAsset(
      inst,
      side === 'player' ? props.playerCostumeBonus : undefined,
      effectiveMaxHpOverride,
    );
    if (prev && prev.uid === inst.uid) {
      prev.latestInst = inst;
      prev.maxHpOverride = effectiveMaxHpOverride;
      // Preserve transient pain pose while hit-reaction animation holds it
      if (transientHurtSides.has(side) && !animateSwitchIn) {
        return;
      }
      if (prev.assetPath === preferred && !animateSwitchIn) {
        return;
      }
    }

    const art = await loadFighterArt(inst, preferred);
    if (destroyed || latestSync.get(side) !== sync || fighterLayer.destroyed || vfxLayer.destroyed) return;
    if (!art) {
      if (prev?.uid !== inst.uid) props.onError('精灵图片加载失败，请重试。');
      return;
    }
    const { texture: tex, assetPath } = art;

    const baseX = side === 'player' ? PLAYER_BASE_X : ENEMY_BASE_X;
    const baseY = FIGHTER_FEET_Y;
    const flipX = resolveBattleSpriteFlip(getDisplaySpeciesId(inst), side);
    const placement = resolveSpritePlacement(assetPath, baseX, baseY, FIGHTER_TARGET_H, flipX);

    // In-place texture swap when the SAME fighter swaps normal <-> low-HP hurt sprite
    const latest = side === 'player' ? playerSlot : enemySlot;
    if (latest && latest.uid === inst.uid && !animateSwitchIn) {
      latest.latestInst = inst;
      if (transientHurtSides.has(side)) return;
      applySlotTextureInPlace(latest, tex, assetPath);
      rebuildBreathTimeline(latest);
      return;
    }

    transientHurtSides.delete(side);
    disposeSlot(latest);

    const root = new Container();
    root.position.set(baseX, baseY);
    fighterLayer.addChild(root);

    const shadow = new Graphics();
    shadow
      .ellipse(0, 2, placement.shadowRx, placement.shadowRy)
      .fill({ color: 0x050912, alpha: 0.46 });
    root.addChild(shadow);

    const visualWrap = new Container();
    root.addChild(visualWrap);

    const sprite = new Sprite(tex);
    sprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
    const baseScaleX = (placement.drawWidth / Math.max(1, tex.width)) * (flipX ? -1 : 1);
    const baseScaleY = placement.drawHeight / Math.max(1, tex.height);
    sprite.scale.set(baseScaleX, baseScaleY);
    const shinyCm = buildPixiShinyFilter(inst, assetPath);
    if (shinyCm) {
      sprite.filters = [shinyCm];
    }
    if (props.hologramEnemy && side === 'enemy') {
      sprite.tint = 0x7dd3fc;
      sprite.alpha = 0.88;
    }
    visualWrap.addChild(sprite);

    const visual: FighterVisualRef = {
      root,
      visualWrap,
      sprite,
      shadow,
      baseX,
      baseY,
      baseScaleX,
      baseScaleY,
      opticalX: placement.opticalX,
      opticalY: placement.opticalY,
      speciesId: inst.speciesId,
      assetPath,
      flipX,
    };

    const runtime: ActiveSlotRuntime = {
      side,
      uid: inst.uid,
      assetPath,
      latestInst: inst,
      maxHpOverride: effectiveMaxHpOverride,
      visual,
      breathTl: null,
      lifetime: new AbortController(),
    };
    rebuildBreathTimeline(runtime);

    if (side === 'player') playerSlot = runtime;
    else enemySlot = runtime;

    if (animateSwitchIn) {
      battleJuiceAudio.play('speciesCry', {
        speciesId: inst.speciesId,
        pan: side === 'player' ? -0.35 : 0.35,
      });
    }

    if (animateSwitchIn && !qualityState.reducedMotionActive) {
      visualWrap.scale.set(0.18);
      visualWrap.alpha = 0;
      const burst = new Graphics();
      burst.circle(0, 0, 52).fill({ color: 0xfff8d6, alpha: 0.72 });
      burst.circle(0, 0, 74).stroke({ width: 5, color: 0x38bdf8, alpha: 0.9 });
      if (qualityState.tier !== 'low') burst.blendMode = 'add';
      burst.position.set(placement.opticalX, placement.opticalY);
      burst.scale.set(0.25);
      vfxLayer.addChild(burst);

      await runAbortableTimeline(
        (tl) => {
          tl.to(burst.scale, { x: 1.65, y: 1.65, duration: 0.28, ease: 'power2.out' }, 0);
          tl.to(burst, { alpha: 0, duration: 0.24, ease: 'power2.out' }, 0.08);
          tl.to(visualWrap, { alpha: 1, duration: 0.14 }, 0.04);
          tl.to(visualWrap.scale, { x: 1, y: 1, duration: 0.28, ease: 'back.out(1.75)' }, 0.04);
        },
        () => {
          if (!burst.destroyed) {
            killTargetTweens(burst, burst.scale);
            if (burst.parent && !burst.parent.destroyed) {
              burst.removeFromParent();
            }
            burst.destroy();
          }
        },
        [runtime.lifetime.signal],
      );
    }
  };

  await Promise.all([
    mountOrUpdateFighter('player', props.player, true, props.playerMaxHpOverride),
    mountOrUpdateFighter('enemy', props.enemy, true, props.enemyMaxHpOverride),
  ]);
  if (destroyed || !playerSlot || !enemySlot) {
    disposeSlot(playerSlot);
    disposeSlot(enemySlot);
    stageHandle.destroy();
    return createNoopBattleController();
  }

  props.onProgress?.(96, '战斗准备就绪…');
  let turnBannerTl: gsap.core.Timeline | null = null;
  const clearBannerLayer = () => {
    if (bannerLayer.destroyed) return;
    const oldChildren = bannerLayer.removeChildren();
    for (const child of oldChildren) {
      killNodeTreeTweens(child);
      if (!child.destroyed) {
        child.destroy({ children: true, texture: true, textureSource: true });
      }
    }
  };
  const playTurnBanner = (label: string) => {
    if (destroyed) return;
    disposeTimeline(turnBannerTl);
    turnBannerTl = null;
    clearBannerLayer();

    const banner = new Text({
      text: label,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: 48,
        fontWeight: '900',
        fontStyle: 'italic',
        fill: '#FFE55C',
        stroke: { color: '#7A160C', width: 9, join: 'round' },
        dropShadow: { color: '#000000', alpha: 0.8, blur: 6, distance: 4, angle: Math.PI / 2 },
      }),
    });
    banner.anchor.set(0.5, 0.5);
    banner.position.set(STAGE_W / 2, 266);
    banner.scale.set(qualityState.reducedMotionActive ? 1 : 0.45);
    banner.alpha = 0;
    bannerLayer.addChild(banner);

    const bannerTl = createV2Timeline({
      onComplete: () => {
        if (destroyed) return;
        if (turnBannerTl === bannerTl) {
          turnBannerTl = null;
        }
        disposeTimeline(bannerTl);
        clearBannerLayer();
      },
    });
    turnBannerTl = bannerTl;
    bannerTl.to(banner, { alpha: 1, duration: 0.1 }, 0);
    if (!qualityState.reducedMotionActive) {
      bannerTl.to(banner.scale, { x: 1.06, y: 1.06, duration: 0.18, ease: 'back.out(2.2)' }, 0);
      bannerTl.to(banner.scale, { x: 1, y: 1, duration: 0.1 }, 0.18);
    }
    bannerTl.to(banner, { alpha: 0, y: 244, duration: 0.22, ease: 'power2.in' }, 0.62);
  };

  const onTick = (ticker: { deltaMS: number }) => {
    if (destroyed || cameraRoot.destroyed) return;

    // 1. Update Juice kernel in decoupled real-time / sim-time domains
    juice.setAccessibility({
      shakeStrength: props.getScreenShake() && !qualityState.reducedMotionActive ? 0.85 : 0,
      reduceFlash: qualityState.reducedMotionActive || qualityState.tier === 'low',
      reduceMotion: qualityState.reducedMotionActive,
    });
    const frame = juice.update(ticker.deltaMS);

    // 2. Apply Trauma²/³ shake & roll (exact 0,0,0 rest convergence)
    cameraRoot.position.set(frame.cameraX, frame.cameraY);
    cameraRoot.rotation = frame.cameraRoll;

    // 3. Modulate active battle timelines with generational hitstop simTimeScale × playback speed.
    // Never call `tl.timeScale(...)` on a detached/killed timeline: GSAP's `isActive()` still
    // returns `true` via `this._dp` and `timeScale()` re-attaches killed timelines onto globalTimeline.
    const desiredSpeed = props.getPlaybackSpeed() * frame.simTimeScale;
    for (const tl of Array.from(activeActionTimelines)) {
      if (disposedActionTimelines.has(tl) || !isLiveActionTimeline(tl)) {
        activeActionTimelines.delete(tl);
        continue;
      }
      const desiredScale = (activeActionBaseScales.get(tl) ?? 1) * desiredSpeed;
      if (tl.timeScale() !== desiredScale) {
        tl.timeScale(desiredScale);
      }
    }

    // 4. Sync pre-allocated particle pool sprites (0 allocations per frame!)
    const pool = juice.particles;
    if (pooledSprites.length > 0) {
      for (let i = 0; i < pooledSprites.length; i += 1) {
        const sp = pooledSprites[i]!;
        if (sp.destroyed) continue;
        if (pool.active[i] === 0) {
          if (sp.visible) sp.visible = false;
          continue;
        }
        const progress = pool.life[i]! / Math.max(0.001, pool.maxLife[i]!);
        const fade = Math.max(0, 1 - progress);
        sp.visible = true;
        sp.position.set(pool.x[i]!, pool.y[i]!);
        sp.rotation = pool.rot[i]!;
        sp.scale.set(
          pool.scaleX[i]! * (0.25 + 0.75 * fade),
          pool.scaleY[i]! * (0.25 + 0.75 * fade),
        );
        sp.tint = pool.colorHex[i]!;
        sp.alpha = fade;
        sp.blendMode = pool.blendAdd[i] === 1 && qualityState.tier !== 'low' ? 'add' : 'normal';
      }
    }

    // 5. WCAG 2.3.1-guarded flash overlay
    if (!flashOverlay.destroyed) {
      if (frame.flashAlpha > 0.004) {
        flashOverlay.visible = true;
        flashOverlay.tint = frame.flashColor;
        flashOverlay.alpha = frame.flashMode === 'vignette' ? Math.min(0.12, frame.flashAlpha) : frame.flashAlpha;
      } else if (flashOverlay.visible) {
        flashOverlay.visible = false;
        flashOverlay.alpha = 0;
      }
    }

    // 6. Weather motes (respects simTimeScale during hitstop!)
    const active = !qualityState.reducedMotionActive && qualityState.tier !== 'low';
    if (!weatherLayer.destroyed) {
      weatherLayer.visible = active && weatherMotes.length > 0;
    }
    if (!active) return;

    const dt = Math.min(0.05, frame.simDtMs / 1000);
    for (const m of weatherMotes) {
      if (m.g.destroyed) continue;
      m.g.x += m.vx * dt;
      m.g.y += m.vy * dt;
      if (m.g.x < -20) m.g.x = STAGE_W + 16;
      if (m.g.x > STAGE_W + 20) m.g.x = -16;
      if (m.g.y > 560) m.g.y = -12;
      if (m.g.y < -20) m.g.y = 550;
    }
  };
  app.ticker.add(onTick);

  // Reduced-motion mode omits the entry tween. The first ticker frame may
  // still be pending, particularly at 30 fps. Do not uncover an empty canvas.
  app.render();
  props.onReady({ backend: stageHandle.backend });

  // Stream the 44 battle VFX / chariot / signature / comic-digit / capture textures
  // via the 44-to-1 WebP atlas first (1 HTTP request), falling back cleanly to PNGs if needed.
  const slicedAtlasTextures: Texture[] = [];
  const loadSlot = (path: string, assign: (tex: Texture) => void): Promise<void> =>
    loadV2Texture(path).then((tex) => {
      if (!destroyed && tex && !tex.destroyed) {
        assign(tex);
      }
    });

  const atlasFrameEntries = (
    battleVfxAtlasManifest as {
      frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }>;
    }
  ).frames;

  const hydrateFromPackedAtlas = async (): Promise<boolean> => {
    const sheetTex = await loadV2Texture('./assets/v2/battle/atlases/battle_vfx_atlas_0.q90.webp');
    if (destroyed || !sheetTex || sheetTex.destroyed || !sheetTex.source) return false;
    const slice = (key: string): Texture | null => {
      const def = atlasFrameEntries[key];
      if (!def) return null;
      const { x, y, w, h } = def.frame;
      const sub = new Texture({ source: sheetTex.source, frame: new Rectangle(x, y, w, h) });
      slicedAtlasTextures.push(sub);
      return sub;
    };
    vfxAtlas.fireBurst = slice('vfx_fire_burst');
    vfxAtlas.waterWave = slice('vfx_water_wave');
    vfxAtlas.leafWhirl = slice('vfx_leaf_whirl');
    vfxAtlas.lightningBolt = slice('vfx_lightning_bolt');
    vfxAtlas.iceShards = slice('vfx_ice_shards');
    vfxAtlas.slashArc = slice('vfx_slash_arc');
    vfxAtlas.rockEruption = slice('vfx_rock_eruption');
    vfxAtlas.energyFist = slice('vfx_energy_fist');
    vfxAtlas.impactCyanSplash = slice('vfx_impact_cyan_splash');
    vfxAtlas.impactGoldBoom = slice('vfx_impact_gold_boom');
    vfxAtlas.arcaneVortex = slice('vfx_arcane_vortex');
    vfxAtlas.windCyclone = slice('vfx_wind_cyclone');
    vfxAtlas.buffPillar = slice('vfx_buff_pillar');
    vfxAtlas.healPetals = slice('vfx_heal_petals');
    vfxAtlas.groundShock = slice('vfx_ground_shock');
    vfxAtlas.chargeStar = slice('vfx_charge_star');
    for (let f = 0; f < 8; f += 1) {
      vfxAtlas.chariotFrames[f] = slice(`vfx_chariot_f${f}`);
    }
    vfxAtlas.sigPandaFistBlue = slice('sig_panda_fist_blue');
    vfxAtlas.sigSanctionSigil = slice('sig_sanction_sigil');
    vfxAtlas.sigXialuluBeam = slice('sig_xialulu_beam');
    for (let d = 0; d <= 9; d += 1) {
      vfxAtlas.digits[String(d)] = slice(`d_${d}`);
    }
    vfxAtlas.digits.minus = slice('d_minus');
    vfxAtlas.digits.plus = slice('d_plus');
    captureAtlas.beamFunnel = slice('cap_beam_funnel');
    captureAtlas.sealRing = slice('cap_seal_ring');
    captureAtlas.starBurst = slice('cap_star_burst');
    captureAtlas.breakBurst = slice('cap_break_burst');
    captureAtlas.trailComet = slice('cap_trail_comet');
    return true;
  };

  void loadSlot('./assets/v2/battle/vfx/sig_nianshou_burst.png', (t) => {
    vfxAtlas.sigNianshouBurst = t;
  });

  void hydrateFromPackedAtlas().then((packedOk) => {
    if (packedOk || destroyed) return;
    void Promise.allSettled([
      loadSlot('./assets/v2/battle/vfx/vfx_fire_burst.png', (t) => { vfxAtlas.fireBurst = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_water_wave.png', (t) => { vfxAtlas.waterWave = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_leaf_whirl.png', (t) => { vfxAtlas.leafWhirl = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_lightning_bolt.png', (t) => { vfxAtlas.lightningBolt = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_ice_shards.png', (t) => { vfxAtlas.iceShards = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_slash_arc.png', (t) => { vfxAtlas.slashArc = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_rock_eruption.png', (t) => { vfxAtlas.rockEruption = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_energy_fist.png', (t) => { vfxAtlas.energyFist = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_impact_cyan_splash.png', (t) => { vfxAtlas.impactCyanSplash = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_impact_gold_boom.png', (t) => { vfxAtlas.impactGoldBoom = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_arcane_vortex.png', (t) => { vfxAtlas.arcaneVortex = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_wind_cyclone.png', (t) => { vfxAtlas.windCyclone = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_buff_pillar.png', (t) => { vfxAtlas.buffPillar = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_heal_petals.png', (t) => { vfxAtlas.healPetals = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_ground_shock.png', (t) => { vfxAtlas.groundShock = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_charge_star.png', (t) => { vfxAtlas.chargeStar = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_chariot_f0.png', (t) => { vfxAtlas.chariotFrames[0] = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_chariot_f1.png', (t) => { vfxAtlas.chariotFrames[1] = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_chariot_f2.png', (t) => { vfxAtlas.chariotFrames[2] = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_chariot_f3.png', (t) => { vfxAtlas.chariotFrames[3] = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_chariot_f4.png', (t) => { vfxAtlas.chariotFrames[4] = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_chariot_f5.png', (t) => { vfxAtlas.chariotFrames[5] = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_chariot_f6.png', (t) => { vfxAtlas.chariotFrames[6] = t; }),
      loadSlot('./assets/v2/battle/vfx/vfx_chariot_f7.png', (t) => { vfxAtlas.chariotFrames[7] = t; }),
      loadSlot('./assets/v2/battle/vfx/sig_panda_fist_blue.png', (t) => { vfxAtlas.sigPandaFistBlue = t; }),
      loadSlot('./assets/v2/battle/vfx/sig_sanction_sigil.png', (t) => { vfxAtlas.sigSanctionSigil = t; }),
      loadSlot('./assets/v2/battle/vfx/sig_xialulu_beam.png', (t) => { vfxAtlas.sigXialuluBeam = t; }),
      loadSlot('./assets/v2/battle/digits/d_0.png', (t) => { vfxAtlas.digits['0'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_1.png', (t) => { vfxAtlas.digits['1'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_2.png', (t) => { vfxAtlas.digits['2'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_3.png', (t) => { vfxAtlas.digits['3'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_4.png', (t) => { vfxAtlas.digits['4'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_5.png', (t) => { vfxAtlas.digits['5'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_6.png', (t) => { vfxAtlas.digits['6'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_7.png', (t) => { vfxAtlas.digits['7'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_8.png', (t) => { vfxAtlas.digits['8'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_9.png', (t) => { vfxAtlas.digits['9'] = t; }),
      loadSlot('./assets/v2/battle/digits/d_minus.png', (t) => { vfxAtlas.digits.minus = t; }),
      loadSlot('./assets/v2/battle/digits/d_plus.png', (t) => { vfxAtlas.digits.plus = t; }),
      loadSlot('./assets/v2/capture/cap_beam_funnel.png', (t) => { captureAtlas.beamFunnel = t; }),
      loadSlot('./assets/v2/capture/cap_seal_ring.png', (t) => { captureAtlas.sealRing = t; }),
      loadSlot('./assets/v2/capture/cap_star_burst.png', (t) => { captureAtlas.starBurst = t; }),
      loadSlot('./assets/v2/capture/cap_break_burst.png', (t) => { captureAtlas.breakBurst = t; }),
      loadSlot('./assets/v2/capture/cap_trail_comet.png', (t) => { captureAtlas.trailComet = t; }),
    ]);
  });

  return {
    syncFighter: mountOrUpdateFighter,
    async playFaint(side) {
      if (destroyed) return;
      const slot = side === 'player' ? playerSlot : enemySlot;
      if (
        !slot ||
        slot.visual.root.destroyed ||
        slot.visual.visualWrap.destroyed ||
        slot.visual.shadow.destroyed
      ) {
        return;
      }
      slot.breathTl?.pause();
      if (qualityState.reducedMotionActive) {
        slot.visual.visualWrap.alpha = 0;
        return;
      }
      await runAbortableTimeline(
        (tl) => {
          tl.to(slot.visual.visualWrap, { y: 44, alpha: 0, duration: 0.34, ease: 'power2.in' }, 0);
          tl.to(slot.visual.shadow, { alpha: 0, duration: 0.28 }, 0.04);
        },
        undefined,
        [slot.lifetime.signal],
      );
    },
    playTurnBanner,
    async playAttack(cue, onImpactApplyHp) {
      if (destroyed) {
        onImpactApplyHp();
        return;
      }
      const startPlayerSlot = playerSlot;
      const startEnemySlot = enemySlot;
      const attackerSlot = cue.attackerSide === 'player' ? startPlayerSlot : startEnemySlot;
      const defenderSlot = cue.defenderSide === 'player' ? startPlayerSlot : startEnemySlot;
      if (
        !attackerSlot ||
        !defenderSlot ||
        attackerSlot.visual.root.destroyed ||
        defenderSlot.visual.root.destroyed
      ) {
        onImpactApplyHp();
        return;
      }
      const choreo = beginChoreography();
      const slotLink = createLinkedAbort([
        attackerSlot.lifetime.signal,
        defenderSlot.lifetime.signal,
        choreo.signal,
      ]);
      startPlayerSlot?.breathTl?.pause();
      startEnemySlot?.breathTl?.pause();
      try {
        await playBattleAttackChoreography(
          {
            cameraRig,
            cameraRoot,
            cinemaLayer,
            groundVfxLayer,
            afterimageLayer,
            vfxLayer,
            popupLayer,
            atlas: vfxAtlas,
            signal: lifetime.signal,
            slotSignal: slotLink.signal,
            quality: qualityState,
            shake: props.getScreenShake() && !qualityState.reducedMotionActive,
            juice,
            actionTimeline,
            gentle: Boolean(cue.gentle),
            getFighter: (s) => (s === 'player' ? startPlayerSlot?.visual ?? null : startEnemySlot?.visual ?? null),
            loadHurtTexture: (path) => (path ? loadV2Texture(path) : Promise.resolve(null)),
            swapFighterToHurt: (side, hurtTex, hurtPath) =>
              swapFighterToHurt(side, hurtTex, hurtPath, side === 'player' ? startPlayerSlot : startEnemySlot),
            onImpactApplyHp,
            onImpactHudShake: props.getScreenShake() && !cue.gentle && !qualityState.reducedMotionActive
              ? props.onImpactHudShake : undefined,
          },
          cue,
        );
      } finally {
        slotLink.cleanup();
        choreo.release();
        if (!choreo.signal.aborted) {
          await Promise.all([
            releaseTransientHurt('player', startPlayerSlot),
            releaseTransientHurt('enemy', startEnemySlot),
          ]);
        }
      }
    },
    async playCapture(cue, onTimelineReady) {
      if (destroyed) return;
      const startPlayerSlot = playerSlot;
      const startEnemySlot = enemySlot;
      if (!startEnemySlot || startEnemySlot.visual.root.destroyed) return;
      const choreo = beginChoreography();
      const slotLink = createLinkedAbort([
        startEnemySlot.lifetime.signal,
        startPlayerSlot?.lifetime.signal,
        choreo.signal,
      ]);
      startPlayerSlot?.breathTl?.pause();
      startEnemySlot.breathTl?.pause();
      try {
        await playBattleCaptureChoreography(
          {
            cameraRig,
            cameraRoot,
            cinemaLayer,
            groundVfxLayer,
            vfxLayer,
            popupLayer,
            vfxAtlas,
            captureAtlas,
            signal: lifetime.signal,
            slotSignal: slotLink.signal,
            quality: qualityState,
            shake: props.getScreenShake() && !qualityState.reducedMotionActive,
            juice,
            actionTimeline,
            getDefender: () => startEnemySlot.visual,
            getPartner: () =>
              startPlayerSlot && !startPlayerSlot.visual.root.destroyed ? startPlayerSlot.visual : null,
            loadBallTexture: (p) => loadV2Texture(p),
            onTimelineReady,
          },
          cue,
        );
      } finally {
        slotLink.cleanup();
        choreo.release();
        if (!destroyed && !qualityState.reducedMotionActive && !choreo.signal.aborted) {
          if (playerSlot && !playerSlot.visual.root.destroyed) {
            playerSlot.breathTl?.resume();
          }
          if (!cue.caught && enemySlot && !enemySlot.visual.root.destroyed) {
            enemySlot.breathTl?.resume();
          }
        }
      }
    },
    applyQuality(q) {
      qualityState = q;
      if (destroyed) return;
      if (app) app.ticker.maxFPS = q.targetFps;
      spawnWeatherParticles();
      if (q.reducedMotionActive) {
        playerSlot?.breathTl?.pause(0);
        enemySlot?.breathTl?.pause(0);
      } else {
        playerSlot?.breathTl?.resume();
        enemySlot?.breathTl?.resume();
      }
    },
    getDiagnostics() {
      return {
        backend: stageHandle.backend,
        playerOptical: playerSlot ? { x: playerSlot.visual.opticalX, y: playerSlot.visual.opticalY } : null,
        enemyOptical: enemySlot ? { x: enemySlot.visual.opticalX, y: enemySlot.visual.opticalY } : null,
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (activeChoreographyAbort && !activeChoreographyAbort.signal.aborted) {
        activeChoreographyAbort.abort();
      }
      activeChoreographyAbort = null;
      lifetime.abort();
      for (const tl of Array.from(activeActionTimelines)) {
        untrackActionTimeline(tl);
        disposeTimeline(tl, activeActionTimelines);
      }
      activeActionTimelines.clear();
      juice.reset();
      transientHurtSides.clear();
      disposeTimeline(turnBannerTl);
      turnBannerTl = null;
      clearBannerLayer();
      if (!cameraRig.destroyed) {
        killTargetTweens(cameraRig, cameraRig.scale);
      } else {
        killTargetTweens(cameraRig);
      }
      killTargetTweens(cameraRoot);
      for (const layer of [
        cinemaLayer,
        groundVfxLayer,
        afterimageLayer,
        vfxLayer,
        particlePoolLayer,
        popupLayer,
        bannerLayer,
      ]) {
        killNodeTreeTweens(layer);
      }
      for (const sub of slicedAtlasTextures) {
        if (!sub.destroyed) sub.destroy(false);
      }
      slicedAtlasTextures.length = 0;
      if (sharedSparkTex && !sharedSparkTex.destroyed) {
        sharedSparkTex.destroy(true);
      }
      sharedSparkTex = null;
      if (!flashOverlay.destroyed) {
        flashOverlay.destroy();
      }
      disposeSlot(playerSlot);
      disposeSlot(enemySlot);
      playerSlot = null;
      enemySlot = null;
      try {
        app.ticker.remove(onTick);
      } catch {
        // Ignore teardown race
      }
      stageHandle.destroy();
    },
  };
}

function createNoopBattleController(): BattleStageController {
  return {
    syncFighter: async () => {},
    playFaint: async () => {},
    playTurnBanner: () => {},
    playAttack: async (_cue, cb) => cb(),
    playCapture: async () => {},
    applyQuality: () => {},
    getDiagnostics: () => ({ backend: 'canvas_fallback', playerOptical: null, enemyOptical: null }),
    destroy: () => {},
  };
}
