/**
 * PixiJS v8 + GSAP Unified Battle Stage Controller (V2 1.2 — PVE & PVP shared kernel).
 *
 * Manages:
 *   - Atmospheric darkened background scene + subtle cinema vignette
 *   - Quality-aware weather particle layer (`sunny`, `rain`, `snow`, `sand`, `moon`)
 *   - Dual-mode battlefield camera:
 *       * `duelLayer`: Wide two-shot left/right sculpted pedestals & optically anchored fighters
 *       * `soloCutLayer`: Original 2014 《少年精灵王》 1.46× centered Solo Hit-Cut Stage
 *         with giant single pedestal + transient `*_hurt.png` pain-pose swap
 *   - Preloaded 16-texture anime VFX atlas + 8-frame sequential `地狱战车` strip +
 *     12-glyph hand-painted comic damage bitmap font + 3 signature ultimate hero cutouts
 */

import gsap from 'gsap';
import { Container, Graphics, Sprite, Text, TextStyle, type Application, type Texture } from 'pixi.js';
import type { SpriteInstance, WeatherType } from '../../data/types.ts';
import { getHurtSpriteAssetPath, getSpriteAssetPath } from '../../data/sprites.ts';
import { calcStats, isSpriteShiny } from '../../engine/core.ts';
import { createV2PixiStage, loadV2Texture, type V2PixiStageHandle } from '../runtime/pixiApp.ts';
import { createV2Timeline, getV2QualityState, type V2QualityState } from '../runtime/qualityManager.ts';
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';
import {
  resolveBattleSpriteFlip,
  type V2BattleAttackCue,
  type V2BattleTerrain,
} from './battleTypes.ts';
import {
  playBattleAttackChoreography,
  type FighterVisualRef,
  type SoloCutRig,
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

// Original 2014 Solo Hit-Cut centered close-up geometry (`battle_07/08/09/10/26`)
const SOLO_CENTER_X = 640;
const SOLO_FEET_Y = 514;
const SOLO_PEDESTAL_Y = 518;
const SOLO_PEDESTAL_W = 524;
const SOLO_FIGHTER_H = 358;

export interface BattleStageMountProps {
  hostEl: HTMLElement;
  bgImage: string;
  terrain: V2BattleTerrain;
  weather: WeatherType;
  player: SpriteInstance;
  enemy: SpriteInstance;
  onReady: (info: { backend: string }) => void;
  onError: (reason: string) => void;
  onImpactHudShake?: (side: 'player' | 'enemy', heavy: boolean) => void;
}

export interface BattleStageController {
  syncFighter: (side: 'player' | 'enemy', inst: SpriteInstance, animateSwitchIn?: boolean) => Promise<void>;
  playFaint: (side: 'player' | 'enemy') => Promise<void>;
  playTurnBanner: (text: string) => void;
  playAttack: (cue: V2BattleAttackCue, onImpactApplyHp: () => void) => Promise<void>;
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
  visual: FighterVisualRef;
  breathTl: gsap.core.Timeline | null;
}

function resolveBattleAsset(inst: SpriteInstance): string {
  const shiny = isSpriteShiny(inst);
  const maxHp = Math.max(1, calcStats(inst).hp);
  const lowHp = inst.hp > 0 && inst.hp / maxHp <= 0.3;
  if (lowHp) {
    const hurtPath = getHurtSpriteAssetPath(inst.speciesId, shiny);
    if (hurtPath) return hurtPath;
  }
  return getSpriteAssetPath(inst.speciesId, shiny);
}

export async function mountBattleStage(
  props: BattleStageMountProps,
): Promise<BattleStageController> {
  let destroyed = false;
  let qualityState: V2QualityState = getV2QualityState();

  const stageHandle: V2PixiStageHandle = await createV2PixiStage(props.hostEl, {
    width: STAGE_W,
    height: STAGE_H,
    backgroundColor: 0x0b101d,
    backgroundAlpha: 1,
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

  // Unzoomed screen-space skill callout & banner layers
  const calloutLayer = new Container();
  const bannerLayer = new Container();
  app.stage.addChild(calloutLayer);
  app.stage.addChild(bannerLayer);

  const pedestalPath = `./assets/v2/battle/pedestal_${props.terrain}.png`;
  const [
    bgTex,
    pedestalTex,
    fireBurst,
    waterWave,
    leafWhirl,
    lightningBolt,
    iceShards,
    slashArc,
    rockEruption,
    energyFist,
    impactCyanSplash,
    impactGoldBoom,
    arcaneVortex,
    windCyclone,
    buffPillar,
    healPetals,
    groundShock,
    chargeStar,
    chariot0,
    chariot1,
    chariot2,
    chariot3,
    chariot4,
    chariot5,
    chariot6,
    chariot7,
    sigPandaFistBlue,
    sigSanctionSigil,
    sigXialuluBeam,
    d0,
    d1,
    d2,
    d3,
    d4,
    d5,
    d6,
    d7,
    d8,
    d9,
    dMinus,
    dPlus,
  ] = await Promise.all([
    loadV2Texture(props.bgImage),
    loadV2Texture(pedestalPath),
    loadV2Texture('./assets/v2/battle/vfx/vfx_fire_burst.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_water_wave.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_leaf_whirl.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_lightning_bolt.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_ice_shards.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_slash_arc.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_rock_eruption.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_energy_fist.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_impact_cyan_splash.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_impact_gold_boom.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_arcane_vortex.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_wind_cyclone.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_buff_pillar.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_heal_petals.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_ground_shock.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_charge_star.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_chariot_f0.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_chariot_f1.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_chariot_f2.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_chariot_f3.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_chariot_f4.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_chariot_f5.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_chariot_f6.png'),
    loadV2Texture('./assets/v2/battle/vfx/vfx_chariot_f7.png'),
    loadV2Texture('./assets/v2/battle/vfx/sig_panda_fist_blue.png'),
    loadV2Texture('./assets/v2/battle/vfx/sig_sanction_sigil.png'),
    loadV2Texture('./assets/v2/battle/vfx/sig_xialulu_beam.png'),
    loadV2Texture('./assets/v2/battle/digits/d_0.png'),
    loadV2Texture('./assets/v2/battle/digits/d_1.png'),
    loadV2Texture('./assets/v2/battle/digits/d_2.png'),
    loadV2Texture('./assets/v2/battle/digits/d_3.png'),
    loadV2Texture('./assets/v2/battle/digits/d_4.png'),
    loadV2Texture('./assets/v2/battle/digits/d_5.png'),
    loadV2Texture('./assets/v2/battle/digits/d_6.png'),
    loadV2Texture('./assets/v2/battle/digits/d_7.png'),
    loadV2Texture('./assets/v2/battle/digits/d_8.png'),
    loadV2Texture('./assets/v2/battle/digits/d_9.png'),
    loadV2Texture('./assets/v2/battle/digits/d_minus.png'),
    loadV2Texture('./assets/v2/battle/digits/d_plus.png'),
  ]);

  const vfxAtlas: V2BattleVfxAtlas = {
    fireBurst,
    waterWave,
    leafWhirl,
    lightningBolt,
    iceShards,
    slashArc,
    rockEruption,
    energyFist,
    impactCyanSplash,
    impactGoldBoom,
    arcaneVortex,
    windCyclone,
    buffPillar,
    healPetals,
    groundShock,
    chargeStar,
    chariotFrames: [chariot0, chariot1, chariot2, chariot3, chariot4, chariot5, chariot6, chariot7],
    sigPandaFistBlue,
    sigSanctionSigil,
    sigXialuluBeam,
    digits: {
      '0': d0,
      '1': d1,
      '2': d2,
      '3': d3,
      '4': d4,
      '5': d5,
      '6': d6,
      '7': d7,
      '8': d8,
      '9': d9,
      minus: dMinus,
      plus: dPlus,
    },
  };

  if (destroyed) {
    stageHandle.destroy();
    return createNoopBattleController();
  }

  // L0: Atmospheric battle background
  const bgLayer = new Container();
  cameraRoot.addChild(bgLayer);

  if (bgTex) {
    const bgSprite = new Sprite(bgTex);
    const scale = Math.max(STAGE_W / Math.max(1, bgTex.width), STAGE_H / Math.max(1, bgTex.height));
    bgSprite.scale.set(scale);
    bgSprite.position.set(
      (STAGE_W - bgTex.width * scale) / 2,
      (STAGE_H - bgTex.height * scale) / 2,
    );
    bgLayer.addChild(bgSprite);
  }

  const atmosShade = new Graphics();
  atmosShade.rect(0, 0, STAGE_W, STAGE_H).fill({ color: 0x090f1d, alpha: 0.4 });
  atmosShade.rect(0, 0, STAGE_W, 118).fill({ color: 0x050811, alpha: 0.42 });
  atmosShade.rect(0, 560, STAGE_W, 160).fill({ color: 0x050811, alpha: 0.62 });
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
    weatherLayer.removeChildren();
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

  // L2: Dual-mode stage containers (`duelLayer` wide two-shot vs `soloCutLayer` 1.46× centered close-up!)
  const duelLayer = new Container();
  cameraRoot.addChild(duelLayer);

  const pedestalLayer = new Container();
  duelLayer.addChild(pedestalLayer);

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

  // Ground VFX & afterimage layers sit cleanly between pedestals and fighters!
  const soloCutLayer = new Container();
  soloCutLayer.visible = false;
  cameraRoot.addChild(soloCutLayer);
  mountPedestal(soloCutLayer, SOLO_CENTER_X, SOLO_PEDESTAL_Y, SOLO_PEDESTAL_W, false);

  const groundVfxLayer = new Container();
  const afterimageLayer = new Container();
  cameraRoot.addChild(groundVfxLayer);
  cameraRoot.addChild(afterimageLayer);

  // Fighter layers (duel fighters live inside `duelLayer` so hiding `duelLayer` switches cleanly!)
  const fighterLayer = new Container();
  duelLayer.addChild(fighterLayer);

  // Dedicated Solo Hit-Cut centered defender actor container (mounted above groundVfxLayer!)
  const soloFighterHost = new Container();
  soloFighterHost.visible = false;
  cameraRoot.addChild(soloFighterHost);

  // L4: Foreground anime VFX + L5: Hand-painted bitmap comic damage popups
  const vfxLayer = new Container();
  const popupLayer = new Container();
  cameraRoot.addChild(vfxLayer);
  cameraRoot.addChild(popupLayer);

  let playerSlot: ActiveSlotRuntime | null = null;
  let enemySlot: ActiveSlotRuntime | null = null;

  // Solo Hit-Cut persistent visual rig
  let soloActiveRef: FighterVisualRef | null = null;
  let soloPendingHurtTex: Texture | null = null;
  let soloHurtPath: string | null = null;

  const disposeSoloRig = () => {
    if (soloActiveRef) {
      gsap.killTweensOf([
        soloActiveRef.root,
        soloActiveRef.visualWrap,
        soloActiveRef.visualWrap.scale,
        soloActiveRef.sprite,
        soloActiveRef.sprite.scale,
        soloActiveRef.shadow,
        soloActiveRef.shadow.scale,
      ]);
      soloActiveRef.root.removeFromParent();
      soloActiveRef.root.destroy({ children: true });
      soloActiveRef = null;
    }
    soloPendingHurtTex = null;
    soloHurtPath = null;
    soloCutLayer.visible = false;
    soloFighterHost.visible = false;
    duelLayer.visible = true;
  };

  const soloCut: SoloCutRig = {
    prepare(defender, hurtTex) {
      disposeSoloRig();
      // Build centered Solo Cut rig offscreen while wide two-shot remains visible until `show()`
      duelLayer.visible = true;
      soloCutLayer.visible = false;
      soloFighterHost.visible = false;

      const placement = resolveSpritePlacement(
        defender.assetPath,
        SOLO_CENTER_X,
        SOLO_FEET_Y,
        SOLO_FIGHTER_H,
        defender.flipX,
      );

      const root = new Container();
      root.position.set(SOLO_CENTER_X, SOLO_FEET_Y);
      soloFighterHost.addChild(root);

      const shadow = new Graphics();
      shadow
        .ellipse(0, 4, placement.shadowRx * 1.08, placement.shadowRy * 1.08)
        .fill({ color: 0x050912, alpha: 0.46 });
      root.addChild(shadow);

      const visualWrap = new Container();
      root.addChild(visualWrap);

      const tex = defender.sprite.texture;
      const sprite = new Sprite(tex);
      sprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
      const baseScaleX = (placement.drawWidth / Math.max(1, tex.width)) * (defender.flipX ? -1 : 1);
      const baseScaleY = placement.drawHeight / Math.max(1, tex.height);
      sprite.scale.set(baseScaleX, baseScaleY);
      visualWrap.addChild(sprite);

      soloPendingHurtTex = hurtTex;
      soloHurtPath = getHurtSpriteAssetPath(defender.speciesId, defender.assetPath.includes('_shiny')) ?? null;

      soloActiveRef = {
        root,
        visualWrap,
        sprite,
        shadow,
        baseX: SOLO_CENTER_X,
        baseY: SOLO_FEET_Y,
        baseScaleX,
        baseScaleY,
        opticalX: placement.opticalX,
        opticalY: placement.opticalY,
        speciesId: defender.speciesId,
        assetPath: defender.assetPath,
        flipX: defender.flipX,
      };
      return soloActiveRef;
    },
    show() {
      if (!soloActiveRef) return;
      duelLayer.visible = false;
      soloCutLayer.visible = true;
      soloFighterHost.visible = true;
    },
    swapToHurt() {
      if (!soloActiveRef || !soloPendingHurtTex || soloActiveRef.sprite.destroyed) return;
      const hurtPlacement = resolveSpritePlacement(
        soloHurtPath ?? soloActiveRef.assetPath,
        SOLO_CENTER_X,
        SOLO_FEET_Y,
        SOLO_FIGHTER_H,
        soloActiveRef.flipX,
      );
      soloActiveRef.sprite.texture = soloPendingHurtTex;
      soloActiveRef.sprite.anchor.set(hurtPlacement.pixiFeetAnchorX, hurtPlacement.pixiFeetAnchorY);
      const nextScaleX =
        (hurtPlacement.drawWidth / Math.max(1, soloPendingHurtTex.width)) *
        (soloActiveRef.flipX ? -1 : 1);
      const nextScaleY = hurtPlacement.drawHeight / Math.max(1, soloPendingHurtTex.height);
      soloActiveRef.baseScaleX = nextScaleX;
      soloActiveRef.baseScaleY = nextScaleY;
      soloActiveRef.sprite.scale.set(nextScaleX, nextScaleY);
    },
    exit() {
      disposeSoloRig();
    },
  };

  const disposeSlot = (slot: ActiveSlotRuntime | null) => {
    if (!slot) return;
    slot.breathTl?.kill();
    gsap.killTweensOf([
      slot.visual.root,
      slot.visual.visualWrap,
      slot.visual.visualWrap.scale,
      slot.visual.sprite,
      slot.visual.sprite.scale,
      slot.visual.shadow,
      slot.visual.shadow.scale,
    ]);
    slot.visual.root.removeFromParent();
    slot.visual.root.destroy({ children: true });
  };

  const mountOrUpdateFighter = async (
    side: 'player' | 'enemy',
    inst: SpriteInstance,
    animateSwitchIn = false,
  ): Promise<void> => {
    if (destroyed) return;
    const assetPath = resolveBattleAsset(inst);
    const prev = side === 'player' ? playerSlot : enemySlot;

    if (prev && prev.uid === inst.uid && prev.assetPath === assetPath && !animateSwitchIn) {
      return;
    }

    const tex: Texture | null = await loadV2Texture(assetPath);
    if (destroyed || !tex) return;

    const baseX = side === 'player' ? PLAYER_BASE_X : ENEMY_BASE_X;
    const baseY = FIGHTER_FEET_Y;
    const flipX = resolveBattleSpriteFlip(inst.speciesId, side);
    const placement = resolveSpritePlacement(assetPath, baseX, baseY, FIGHTER_TARGET_H, flipX);

    // In-place texture swap when the SAME fighter swaps normal <-> low-HP hurt sprite
    const latest = side === 'player' ? playerSlot : enemySlot;
    if (latest && latest.uid === inst.uid && !animateSwitchIn) {
      latest.visual.sprite.texture = tex;
      latest.visual.sprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
      const nextScaleX = (placement.drawWidth / Math.max(1, tex.width)) * (flipX ? -1 : 1);
      const nextScaleY = placement.drawHeight / Math.max(1, tex.height);
      latest.visual.baseScaleX = nextScaleX;
      latest.visual.baseScaleY = nextScaleY;
      latest.visual.sprite.scale.set(nextScaleX, nextScaleY);
      latest.visual.opticalX = placement.opticalX;
      latest.visual.opticalY = placement.opticalY;
      latest.visual.assetPath = assetPath;
      latest.assetPath = assetPath;
      return;
    }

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

    const breathTl = createV2Timeline({ repeat: -1, yoyo: true });
    breathTl.to(sprite.scale, {
      y: baseScaleY * 1.028,
      x: baseScaleX * 0.985,
      duration: side === 'player' ? 1.32 : 1.46,
      ease: 'sine.inOut',
    });
    if (qualityState.reducedMotionActive) {
      breathTl.pause(0);
    }

    const runtime: ActiveSlotRuntime = {
      side,
      uid: inst.uid,
      assetPath,
      visual,
      breathTl,
    };

    if (side === 'player') playerSlot = runtime;
    else enemySlot = runtime;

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

      await new Promise<void>((resolve) => {
        const tl = createV2Timeline({
          onComplete: () => {
            burst.removeFromParent();
            burst.destroy();
            resolve();
          },
        });
        tl.to(burst.scale, { x: 1.65, y: 1.65, duration: 0.28, ease: 'power2.out' }, 0);
        tl.to(burst, { alpha: 0, duration: 0.24, ease: 'power2.out' }, 0.08);
        tl.to(visualWrap, { alpha: 1, duration: 0.14 }, 0.04);
        tl.to(visualWrap.scale, { x: 1, y: 1, duration: 0.28, ease: 'back.out(1.75)' }, 0.04);
      });
    }
  };

  await Promise.all([
    mountOrUpdateFighter('player', props.player, true),
    mountOrUpdateFighter('enemy', props.enemy, true),
  ]);

  if (destroyed) {
    stageHandle.destroy();
    return createNoopBattleController();
  }

  let turnBannerTl: gsap.core.Timeline | null = null;
  const playTurnBanner = (label: string) => {
    if (destroyed) return;
    turnBannerTl?.kill();
    bannerLayer.removeChildren();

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

    turnBannerTl = createV2Timeline({
      onComplete: () => {
        bannerLayer.removeChildren();
      },
    });
    turnBannerTl.to(banner, { alpha: 1, duration: 0.1 }, 0);
    if (!qualityState.reducedMotionActive) {
      turnBannerTl.to(banner.scale, { x: 1.06, y: 1.06, duration: 0.18, ease: 'back.out(2.2)' }, 0);
      turnBannerTl.to(banner.scale, { x: 1, y: 1, duration: 0.1 }, 0.18);
    }
    turnBannerTl.to(banner, { alpha: 0, y: 244, duration: 0.22, ease: 'power2.in' }, 0.62);
  };

  const onTick = (ticker: { deltaMS: number }) => {
    if (destroyed) return;
    const active = !qualityState.reducedMotionActive && qualityState.tier !== 'low';
    weatherLayer.visible = active && weatherMotes.length > 0;
    if (!active) return;

    const dt = Math.min(0.05, ticker.deltaMS / 1000);
    for (const m of weatherMotes) {
      m.g.x += m.vx * dt;
      m.g.y += m.vy * dt;
      if (m.g.x < -20) m.g.x = STAGE_W + 16;
      if (m.g.x > STAGE_W + 20) m.g.x = -16;
      if (m.g.y > 560) m.g.y = -12;
      if (m.g.y < -20) m.g.y = 550;
    }
  };
  app.ticker.add(onTick);

  props.onReady({ backend: stageHandle.backend });

  return {
    syncFighter: mountOrUpdateFighter,
    async playFaint(side) {
      if (destroyed) return;
      const slot = side === 'player' ? playerSlot : enemySlot;
      if (!slot) return;
      slot.breathTl?.pause();
      if (qualityState.reducedMotionActive) {
        slot.visual.visualWrap.alpha = 0;
        return;
      }
      await new Promise<void>((resolve) => {
        const tl = createV2Timeline({ onComplete: resolve });
        tl.to(slot.visual.visualWrap, { y: 44, alpha: 0, duration: 0.34, ease: 'power2.in' }, 0);
        tl.to(slot.visual.shadow, { alpha: 0, duration: 0.28 }, 0.04);
      });
    },
    playTurnBanner,
    async playAttack(cue, onImpactApplyHp) {
      if (destroyed) {
        onImpactApplyHp();
        return;
      }
      await playBattleAttackChoreography(
        {
          cameraRig,
          cameraRoot,
          cinemaLayer,
          groundVfxLayer,
          afterimageLayer,
          vfxLayer,
          popupLayer,
          calloutLayer,
          atlas: vfxAtlas,
          quality: qualityState,
          getFighter: (s) => (s === 'player' ? playerSlot?.visual ?? null : enemySlot?.visual ?? null),
          soloCut,
          loadHurtTexture: (path) => (path ? loadV2Texture(path) : Promise.resolve(null)),
          onImpactApplyHp,
          onImpactHudShake: props.onImpactHudShake,
        },
        cue,
      );
    },
    applyQuality(q) {
      qualityState = q;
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
      turnBannerTl?.kill();
      disposeSoloRig();
      gsap.killTweensOf([cameraRig, cameraRig.scale, cameraRoot]);
      for (const child of [
        ...cinemaLayer.children,
        ...groundVfxLayer.children,
        ...afterimageLayer.children,
        ...vfxLayer.children,
        ...popupLayer.children,
        ...calloutLayer.children,
        ...bannerLayer.children,
      ]) {
        gsap.killTweensOf([child, child.scale]);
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
    applyQuality: () => {},
    getDiagnostics: () => ({ backend: 'canvas_fallback', playerOptical: null, enemyOptical: null }),
    destroy: () => {},
  };
}
