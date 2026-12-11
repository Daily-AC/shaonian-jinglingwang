/**
 * Clean-Room V2 1.4 PixiJS v8 + GSAP Mega Evolution Cinema Stage (`mega_evo`).
 *
 * Full-screen 1280×720 animated ritual:
 * - Ancient sky sanctuary backdrop (`map_shenshou.jpg`) with overscan camera dolly & tremor
 * - Lotus altar pedestal (`pedestal_lotus.png`) + perspective arcane rune circle (`mega_rune_circle.png`)
 * - 3D-elliptical orbiting energy stars (`cap_star_burst.png`)
 * - Descending winged prism relic (`mega_crystal_core.png`) -> sky-piercing prismatic light pillar (`mega_light_pillar.png`)
 * - Pure-white `ColorMatrixFilter` spirit silhouette morph (`Base <-> Mega`) -> supernova shockwave (`cap_seal_ring.png`)
 * - Full-color optically-anchored Mega Form reveal + rainbow 5-grade aura when full friendship
 */

import { ColorMatrixFilter, Container, Graphics, Sprite, type Texture } from 'pixi.js';
import { audio } from '../../engine/audio.ts';
import {
  createV2PixiStage,
  loadV2Texture,
  type V2PixiStageHandle,
} from '../runtime/pixiApp.ts';
import {
  createV2Timeline,
  getV2QualityState,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import { resolveSpritePlacement } from '../runtime/spriteAnchors.ts';

const STAGE_W = 1280;
const STAGE_H = 720;
const ALTAR_CENTER_X = 640;
const ALTAR_REVEALED_X = 368;
const ALTAR_GROUND_Y = 528;

export type MegaRitualPhase = 'loading' | 'charging' | 'morphing' | 'revealed' | 'complete';

export interface MegaEvoStageOptions {
  hostEl: HTMLElement;
  fromSpritePath: string;
  toSpritePath: string;
  accentColor: number;
  shiny5P: boolean;
  onPhaseChange: (phase: MegaRitualPhase) => void;
  onReady?: (backend: string) => void;
  onError?: (reason: string) => void;
}

export interface MegaEvoStageController {
  skipToReveal: () => void;
  replay: () => void;
  applyQuality: (q: V2QualityState) => void;
  destroy: () => void;
}

function makePureWhiteFilter(): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  // Map any opaque RGB pixel to pure incandescent white while keeping exact alpha silhouette
  f.matrix = [
    0, 0, 0, 0, 1,
    0, 0, 0, 0, 1,
    0, 0, 0, 0, 1,
    0, 0, 0, 1, 0,
  ];
  return f;
}

export async function mountMegaEvoStage(
  options: MegaEvoStageOptions,
): Promise<MegaEvoStageController> {
  let destroyed = false;
  let stageHandle: V2PixiStageHandle | null = null;
  let activeTl: gsap.core.Timeline | null = null;
  let currentQuality = getV2QualityState();
  let tickPhase = 0;

  const noopCtrl: MegaEvoStageController = {
    skipToReveal: () => {},
    replay: () => {},
    applyQuality: (q) => {
      currentQuality = q;
    },
    destroy: () => {
      destroyed = true;
    },
  };

  try {
    stageHandle = await createV2PixiStage(options.hostEl, {
      width: STAGE_W,
      height: STAGE_H,
      backgroundColor: 0x090b18,
      backgroundAlpha: 1,
    });
  } catch (err) {
    options.onError?.(err instanceof Error ? err.message : '超进化画布初始化失败');
    return noopCtrl;
  }

  if (destroyed || !stageHandle.app) {
    stageHandle.destroy();
    return noopCtrl;
  }

  const app = stageHandle.app;
  options.onReady?.(stageHandle.backend);

  // Preload all verified hand-painted RGBA textures & sanctuary backdrop in parallel
  const [
    bgTex,
    pedestalTex,
    runeTex,
    pillarTex,
    crystalTex,
    starTex,
    sealTex,
    cometTex,
    fromTex,
    toTex,
  ] = await Promise.all([
    loadV2Texture('./assets/maps/map_shenshou.jpg'),
    loadV2Texture('./assets/v2/battle/pedestal_lotus.png'),
    loadV2Texture('./assets/v2/postbattle/mega_rune_circle.png'),
    loadV2Texture('./assets/v2/postbattle/mega_light_pillar.png'),
    loadV2Texture('./assets/v2/postbattle/mega_crystal_core.png'),
    loadV2Texture('./assets/v2/capture/cap_star_burst.png'),
    loadV2Texture('./assets/v2/capture/cap_seal_ring.png'),
    loadV2Texture('./assets/v2/capture/cap_trail_comet.png'),
    loadV2Texture(options.fromSpritePath),
    loadV2Texture(options.toSpritePath),
  ]);

  if (destroyed || !fromTex || !toTex) {
    stageHandle.destroy();
    if (!destroyed) options.onError?.('超进化精灵贴图载入失败');
    return noopCtrl;
  }

  // Camera root centered at (640, 360) for seamless dolly zoom & shake
  const cameraLayer = new Container();
  cameraLayer.position.set(STAGE_W / 2, STAGE_H / 2);
  cameraLayer.pivot.set(STAGE_W / 2, STAGE_H / 2);
  app.stage.addChild(cameraLayer);

  // 1. Sanctuary background (1.28x overscan prevents black edges during dolly zoom/tremor)
  if (bgTex) {
    const bgSprite = new Sprite(bgTex);
    const coverScale = Math.max(STAGE_W / Math.max(1, bgTex.width), STAGE_H / Math.max(1, bgTex.height)) * 1.26;
    bgSprite.anchor.set(0.5);
    bgSprite.position.set(STAGE_W / 2, STAGE_H / 2);
    bgSprite.scale.set(coverScale);
    cameraLayer.addChild(bgSprite);
  }

  // 2. Subtle airy twilight tint to frame ritual light without blacking out the sky sanctuary
  const darkenOverlay = new Graphics();
  darkenOverlay.rect(-120, -120, STAGE_W + 240, STAGE_H + 240).fill(0x13244a);
  darkenOverlay.alpha = 0.16;
  cameraLayer.addChild(darkenOverlay);

  // 3. Altar assembly (moves smoothly from center x=640 -> left x=368 after reveal)
  const altarGroup = new Container();
  altarGroup.position.set(ALTAR_CENTER_X, ALTAR_GROUND_Y);
  cameraLayer.addChild(altarGroup);

  // Pedestal base (subtle cool-lavender tint preserves rune circle & light pillar color saturation!)
  const pedSprite = pedestalTex ? new Sprite(pedestalTex) : null;
  if (pedSprite && pedestalTex) {
    pedSprite.anchor.set(0.5, 0.58);
    const pw = 452;
    const pScale = pw / Math.max(1, pedestalTex.width);
    pedSprite.scale.set(pScale);
    pedSprite.position.set(0, 14);
    pedSprite.tint = 0xbfd4f5;
    altarGroup.addChild(pedSprite);
  }

  // Perspective arcane rune circle on altar floor (normal blend keeps gold runes & lavender filigree razor-sharp!)
  const runeSprite = runeTex ? new Sprite(runeTex) : null;
  if (runeSprite && runeTex) {
    runeSprite.anchor.set(0.5, 0.52);
    const rw = 516;
    const rScale = rw / Math.max(1, runeTex.width);
    runeSprite.scale.set(rScale);
    runeSprite.position.set(0, -6);
    runeSprite.blendMode = 'normal';
    runeSprite.alpha = 0;
    altarGroup.addChild(runeSprite);
  }

  // Rainbow 5-grade sanctuary halo behind Mega Hero (when full friendship is active)
  const rainbowHalo = sealTex ? new Sprite(sealTex) : null;
  if (rainbowHalo && sealTex) {
    rainbowHalo.anchor.set(0.5);
    rainbowHalo.position.set(0, -148);
    const hs = 338 / Math.max(1, sealTex.width);
    rainbowHalo.scale.set(hs);
    rainbowHalo.blendMode = currentQuality.tier === 'low' ? 'normal' : 'screen';
    rainbowHalo.alpha = 0;
    altarGroup.addChild(rainbowHalo);
  }

  // Soft proportional ground contact shadow beneath optical feet
  const groundShadow = new Graphics();
  groundShadow.ellipse(0, -5, 74, 17).fill({ color: 0x2a1b44, alpha: 0.34 });
  altarGroup.addChild(groundShadow);

  // Sky-piercing prismatic light pillar BEHIND the creature so the sprite never washes out!
  const pillarSprite = pillarTex ? new Sprite(pillarTex) : null;
  let pillarBaseScaleX = 1;
  let pillarBaseScaleY = 1;
  if (pillarSprite && pillarTex) {
    pillarSprite.anchor.set(0.5, 0.87);
    pillarSprite.position.set(0, 14);
    pillarBaseScaleY = 640 / Math.max(1, pillarTex.height);
    pillarBaseScaleX = 250 / Math.max(1, pillarTex.width);
    pillarSprite.scale.set(pillarBaseScaleX * 0.14, pillarBaseScaleY);
    pillarSprite.blendMode = 'screen';
    pillarSprite.alpha = 0;
    altarGroup.addChild(pillarSprite);
  }

  // Optical-aligned Pre-Evolution & Mega-Evolution sprites + incandescent white spirit silhouettes
  const fromPlace = resolveSpritePlacement(options.fromSpritePath, 0, -6, 232, false);
  const toPlace = resolveSpritePlacement(options.toSpritePath, 0, -6, 266, false);

  const buildGroundedSprite = (tex: Texture, place: ReturnType<typeof resolveSpritePlacement>) => {
    const sp = new Sprite(tex);
    sp.anchor.set(place.pixiFeetAnchorX, place.pixiFeetAnchorY);
    sp.position.set(0, -6);
    const sx = place.drawWidth / Math.max(1, tex.width);
    const sy = place.drawHeight / Math.max(1, tex.height);
    sp.scale.set(sx, sy);
    return { sp, sx, sy };
  };

  const fromBase = buildGroundedSprite(fromTex, fromPlace);
  const fromGlow = buildGroundedSprite(fromTex, fromPlace);
  fromGlow.sp.filters = [makePureWhiteFilter()];
  fromGlow.sp.alpha = 0;

  const toBase = buildGroundedSprite(toTex, toPlace);
  toBase.sp.alpha = 0;
  const toGlow = buildGroundedSprite(toTex, toPlace);
  toGlow.sp.filters = [makePureWhiteFilter()];
  toGlow.sp.alpha = 0;

  altarGroup.addChild(fromBase.sp, fromGlow.sp, toBase.sp, toGlow.sp);

  // Descending winged prism relic crystal (crowns cleanly above creature's head)
  const crystalSprite = crystalTex ? new Sprite(crystalTex) : null;
  let crystalBaseScale = 0.52;
  if (crystalSprite && crystalTex) {
    crystalSprite.anchor.set(0.5);
    crystalBaseScale = 164 / Math.max(1, crystalTex.width);
    crystalSprite.scale.set(crystalBaseScale);
    crystalSprite.position.set(0, -450);
    crystalSprite.alpha = 0;
    altarGroup.addChild(crystalSprite);
  }

  // Elliptical orbiting energy stars hugging the 3/4 arcane circle
  interface OrbitStar {
    sp: Sprite;
    angleOffset: number;
    speed: number;
    rx: number;
    ry: number;
    baseScale: number;
  }
  const orbitStars: OrbitStar[] = [];
  if (starTex) {
    const count = currentQuality.tier === 'low' ? 4 : 10;
    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(starTex);
      sp.anchor.set(0.5);
      const bs = (26 + (i % 3) * 10) / Math.max(1, starTex.width);
      sp.scale.set(bs);
      sp.tint = i % 2 === 0 ? 0xfff1a8 : options.accentColor;
      sp.blendMode = currentQuality.tier === 'low' ? 'normal' : 'add';
      sp.alpha = 0;
      altarGroup.addChild(sp);
      orbitStars.push({
        sp,
        angleOffset: (Math.PI * 2 * i) / count,
        speed: 0.9 + (i % 3) * 0.22,
        rx: 204 + (i % 2) * 24,
        ry: 56 + (i % 2) * 10,
        baseScale: bs,
      });
    }
  }

  // Rising prismatic helix particles along the pillar
  interface HelixSpark {
    sp: Sprite;
    phase: number;
    radius: number;
    riseSpeed: number;
    yStart: number;
    yEnd: number;
  }
  const helixSparks: HelixSpark[] = [];
  const sparkTex = cometTex ?? starTex;
  if (sparkTex) {
    const count = currentQuality.tier === 'low' ? 5 : 14;
    for (let i = 0; i < count; i += 1) {
      const sp = new Sprite(sparkTex);
      sp.anchor.set(0.5);
      const bs = (24 + (i % 4) * 9) / Math.max(1, sparkTex.width);
      sp.scale.set(bs);
      sp.tint = i % 3 === 0 ? 0xffffff : i % 3 === 1 ? 0xffe066 : options.accentColor;
      sp.blendMode = currentQuality.tier === 'low' ? 'normal' : 'add';
      sp.alpha = 0;
      altarGroup.addChild(sp);
      helixSparks.push({
        sp,
        phase: (Math.PI * 2 * i) / count,
        radius: 68 + (i % 4) * 22,
        riseSpeed: 0.75 + (i % 3) * 0.25,
        yStart: 12,
        yEnd: -440,
      });
    }
  }

  // Supernova shockwave ring + radial burst stars
  const shockRing = sealTex ? new Sprite(sealTex) : null;
  if (shockRing && sealTex) {
    shockRing.anchor.set(0.5);
    shockRing.position.set(0, -144);
    shockRing.blendMode = currentQuality.tier === 'low' ? 'normal' : 'add';
    shockRing.alpha = 0;
    altarGroup.addChild(shockRing);
  }

  interface BurstStar {
    sp: Sprite;
    vx: number;
    vy: number;
    baseScale: number;
  }
  const burstStars: BurstStar[] = [];
  if (starTex) {
    const burstCount = currentQuality.tier === 'low' ? 6 : 16;
    for (let i = 0; i < burstCount; i += 1) {
      const sp = new Sprite(starTex);
      sp.anchor.set(0.5);
      const bs = (30 + (i % 3) * 14) / Math.max(1, starTex.width);
      sp.scale.set(bs);
      const angle = (Math.PI * 2 * i) / burstCount;
      const dist = 190 + (i % 3) * 85;
      sp.tint = i % 2 === 0 ? 0xfff5b0 : options.accentColor;
      sp.blendMode = currentQuality.tier === 'low' ? 'normal' : 'add';
      sp.alpha = 0;
      altarGroup.addChild(sp);
      burstStars.push({
        sp,
        vx: Math.cos(angle) * dist,
        vy: Math.sin(angle) * dist * 0.78,
        baseScale: bs,
      });
    }
  }

  // Full-screen supernova flash veil
  const flashOverlay = new Graphics();
  flashOverlay.rect(0, 0, STAGE_W, STAGE_H).fill(0xfffbe6);
  flashOverlay.alpha = 0;
  app.stage.addChild(flashOverlay);

  // Reactive animation intensity state driven by GSAP timeline & consumed by ticker
  const animState = {
    orbitAlpha: 0,
    helixAlpha: 0,
    revealIdle: 0,
    tremor: 0,
  };

  const tickerFn = (ticker: { deltaMS: number }) => {
    if (destroyed) return;
    const dt = Math.min(0.05, ticker.deltaMS / 1000);
    tickPhase += dt;

    // Orbit stars around 3/4 arcane floor circle
    for (const st of orbitStars) {
      const ang = tickPhase * st.speed + st.angleOffset;
      st.sp.position.set(Math.cos(ang) * st.rx, -8 + Math.sin(ang) * st.ry);
      const depthScale = 0.78 + 0.34 * ((Math.sin(ang) + 1) * 0.5);
      st.sp.scale.set(st.baseScale * depthScale);
      st.sp.rotation = tickPhase * 1.4;
      st.sp.alpha = animState.orbitAlpha * (0.55 + 0.45 * Math.sin(tickPhase * 4 + st.angleOffset));
    }

    // Rising helical energy sparks
    for (const hs of helixSparks) {
      const progress = (tickPhase * hs.riseSpeed + hs.phase / (Math.PI * 2)) % 1;
      const y = hs.yStart + (hs.yEnd - hs.yStart) * progress;
      const x = Math.sin(progress * Math.PI * 4 + hs.phase) * hs.radius * (1 - progress * 0.35);
      hs.sp.position.set(x, y);
      const env = Math.sin(progress * Math.PI);
      hs.sp.alpha = animState.helixAlpha * env;
      hs.sp.rotation = Math.atan2(-1, Math.cos(progress * Math.PI * 4 + hs.phase) * 0.4);
    }

    // Subtle breathing idle + prismatic 5-grade halo rotation after reveal
    if (animState.revealIdle > 0.01) {
      const breath = 1 + Math.sin(tickPhase * 2.6) * 0.022 * animState.revealIdle;
      toBase.sp.scale.set(toBase.sx * (2 - breath) * 0.5 + toBase.sx * 0.5, toBase.sy * breath);
      if (runeSprite) {
        runeSprite.alpha = 0.42 + Math.sin(tickPhase * 2.1) * 0.14;
      }
      if (rainbowHalo && options.shiny5P) {
        rainbowHalo.rotation = tickPhase * 0.55;
        const hueCycle = [0xff77c8, 0xffd166, 0x6ee7b7, 0x60a5fa, 0xc084fc];
        const idx = Math.floor(tickPhase * 2.4) % hueCycle.length;
        rainbowHalo.tint = hueCycle[idx]!;
      }
    }

    // Resonance camera micro-tremor during morph peak
    if (animState.tremor > 0.01 && !currentQuality.reducedMotionActive) {
      const amp = animState.tremor * 5.5;
      cameraLayer.position.set(
        STAGE_W / 2 + Math.sin(tickPhase * 52) * amp,
        STAGE_H / 2 + Math.cos(tickPhase * 47) * amp * 0.7,
      );
    } else {
      cameraLayer.position.set(STAGE_W / 2, STAGE_H / 2);
    }
  };
  app.ticker.add(tickerFn);

  const resetVisualState = () => {
    cameraLayer.scale.set(1);
    cameraLayer.position.set(STAGE_W / 2, STAGE_H / 2);
    darkenOverlay.alpha = 0.16;
    altarGroup.position.set(ALTAR_CENTER_X, ALTAR_GROUND_Y);
    fromBase.sp.alpha = 1;
    fromBase.sp.scale.set(fromBase.sx, fromBase.sy);
    fromGlow.sp.alpha = 0;
    toBase.sp.alpha = 0;
    toBase.sp.scale.set(toBase.sx, toBase.sy);
    toGlow.sp.alpha = 0;
    flashOverlay.alpha = 0;
    animState.orbitAlpha = 0;
    animState.helixAlpha = 0;
    animState.revealIdle = 0;
    animState.tremor = 0;
    if (runeSprite && runeTex) {
      const rScale = 520 / Math.max(1, runeTex.width);
      runeSprite.scale.set(rScale * 0.18);
      runeSprite.alpha = 0;
    }
    if (pillarSprite) {
      pillarSprite.scale.set(pillarBaseScaleX * 0.12, pillarBaseScaleY);
      pillarSprite.alpha = 0;
    }
    if (crystalSprite) {
      crystalSprite.position.set(0, -450);
      crystalSprite.scale.set(crystalBaseScale);
      crystalSprite.alpha = 0;
    }
    if (rainbowHalo) {
      rainbowHalo.alpha = 0;
    }
    if (shockRing) {
      shockRing.alpha = 0;
      shockRing.scale.set(0.2);
    }
    for (const bs of burstStars) {
      bs.sp.alpha = 0;
      bs.sp.position.set(0, -148);
    }
  };

  const applyInstantFinalPose = () => {
    activeTl?.kill();
    activeTl = null;
    resetVisualState();
    cameraLayer.scale.set(1.02);
    darkenOverlay.alpha = 0.12;
    altarGroup.position.set(ALTAR_REVEALED_X, ALTAR_GROUND_Y);
    fromBase.sp.alpha = 0;
    toBase.sp.alpha = 1;
    toBase.sp.scale.set(toBase.sx, toBase.sy);
    animState.orbitAlpha = 0.72;
    animState.helixAlpha = 0.22;
    animState.revealIdle = 1;
    if (runeSprite && runeTex) {
      const rScale = 520 / Math.max(1, runeTex.width);
      runeSprite.scale.set(rScale);
      runeSprite.alpha = 0.48;
    }
    if (pillarSprite) {
      pillarSprite.scale.set(pillarBaseScaleX * 0.72, pillarBaseScaleY);
      pillarSprite.alpha = 0.16;
    }
    if (rainbowHalo && options.shiny5P) {
      rainbowHalo.alpha = 0.56;
    }
    options.onPhaseChange('complete');
  };

  const playRitual = () => {
    if (destroyed) return;
    activeTl?.kill();
    activeTl = null;

    if (currentQuality.reducedMotionActive) {
      applyInstantFinalPose();
      return;
    }

    resetVisualState();
    options.onPhaseChange('charging');
    audio.playSfx('ultimateCharge');

    const tl = createV2Timeline();
    activeTl = tl;

    const rScaleFull = runeTex ? 520 / Math.max(1, runeTex.width) : 1;

    // PHASE 1 (0.00 - 0.70s): Sanctuary dims softly, rune circle blooms, winged prism relic crowns above
    tl.to(darkenOverlay, { alpha: 0.42, duration: 0.62, ease: 'power2.out' }, 0)
      .to(cameraLayer.scale, { x: 1.11, y: 1.11, duration: 0.72, ease: 'power2.inOut' }, 0)
      .to(animState, { orbitAlpha: 0.92, duration: 0.55, ease: 'power2.out' }, 0.12);

    if (runeSprite) {
      tl.to(runeSprite, { alpha: 0.92, duration: 0.45, ease: 'power2.out' }, 0.06)
        .to(runeSprite.scale, { x: rScaleFull * 1.04, y: rScaleFull * 1.04, duration: 0.58, ease: 'back.out(1.4)' }, 0.06);
    }
    if (crystalSprite) {
      tl.to(crystalSprite, { alpha: 1, y: -332, duration: 0.62, ease: 'power3.out' }, 0.05)
        .to(crystalSprite.scale, { x: crystalBaseScale * 1.18, y: crystalBaseScale * 1.18, duration: 0.34, ease: 'sine.inOut' }, 0.72)
        .to(crystalSprite, { alpha: 0, y: -308, duration: 0.28, ease: 'power2.in' }, 1.26);
    }

    // PHASE 2 (0.72 - 1.72s): Sky-piercing prismatic light pillar behind hero + spirit silhouette ignition
    tl.call(() => {
      if (!destroyed) audio.playSfx('evolve');
    }, undefined, 0.74);

    if (pillarSprite) {
      tl.to(pillarSprite, { alpha: 0.56, duration: 0.24, ease: 'power2.out' }, 0.74)
        .to(pillarSprite.scale, { x: pillarBaseScaleX * 1.04, duration: 0.36, ease: 'expo.out' }, 0.74)
        .to(pillarSprite.scale, { x: pillarBaseScaleX * 0.88, duration: 0.55, ease: 'sine.inOut' }, 1.12);
    }

    tl.to(animState, { helixAlpha: 1, tremor: 0.45, duration: 0.45, ease: 'power2.out' }, 0.78)
      .to(cameraLayer.scale, { x: 1.18, y: 1.18, duration: 0.95, ease: 'power2.inOut' }, 0.78)
      .to(fromGlow.sp, { alpha: 1, duration: 0.46, ease: 'power2.in' }, 0.95)
      .to(fromBase.sp, { alpha: 0, duration: 0.2, ease: 'none' }, 1.35);

    // PHASE 3 (1.72 - 2.74s): Accelerating heartbeat silhouette morph (Base <-> Mega)
    tl.call(() => {
      if (!destroyed) options.onPhaseChange('morphing');
    }, undefined, 1.72);
    tl.to(animState, { tremor: 1, duration: 0.85, ease: 'power2.in' }, 1.72);

    const swapDurs = [0.2, 0.16, 0.14, 0.11, 0.09, 0.07, 0.06, 0.05];
    let tCursor = 1.74;
    swapDurs.forEach((dur, idx) => {
      const showMega = idx % 2 === 0;
      tl.set(fromGlow.sp, { alpha: showMega ? 0 : 1 }, tCursor)
        .set(toGlow.sp, { alpha: showMega ? 1 : 0 }, tCursor);
      if (pillarSprite) {
        tl.to(
          pillarSprite.scale,
          { x: pillarBaseScaleX * (showMega ? 1.14 : 0.86), duration: dur * 0.8, ease: 'power2.out' },
          tCursor,
        );
      }
      tCursor += dur;
    });

    // PHASE 4 (2.76 - 3.40s): Supernova flash + shockwave + full-color Mega Reveal!
    const burstAt = 2.76;
    tl.call(() => {
      if (!destroyed) {
        audio.playSfx('ultimateRelease');
        audio.playSfx('hitstopBoom');
      }
    }, undefined, burstAt)
      .to(flashOverlay, { alpha: 0.96, duration: 0.12, ease: 'power3.out' }, burstAt)
      .set(fromGlow.sp, { alpha: 0 }, burstAt + 0.12)
      .set(toGlow.sp, { alpha: 0 }, burstAt + 0.12)
      .set(toBase.sp, { alpha: 1 }, burstAt + 0.12)
      .fromTo(
        toBase.sp.scale,
        { x: toBase.sx * 1.18, y: toBase.sy * 1.18 },
        { x: toBase.sx, y: toBase.sy, duration: 0.45, ease: 'back.out(1.6)' },
        burstAt + 0.12,
      )
      .to(flashOverlay, { alpha: 0, duration: 0.42, ease: 'power2.out' }, burstAt + 0.14)
      .to(animState, { tremor: 0, helixAlpha: 0.28, revealIdle: 1, duration: 0.45, ease: 'power2.out' }, burstAt + 0.14)
      .to(darkenOverlay, { alpha: 0.12, duration: 0.55, ease: 'power2.out' }, burstAt + 0.14)
      .to(cameraLayer.scale, { x: 1.02, y: 1.02, duration: 0.62, ease: 'power3.out' }, burstAt + 0.14);

    if (pillarSprite) {
      tl.to(pillarSprite, { alpha: 0.14, duration: 0.52, ease: 'power2.out' }, burstAt + 0.14)
        .to(pillarSprite.scale, { x: pillarBaseScaleX * 0.66, duration: 0.52, ease: 'power2.out' }, burstAt + 0.14);
    }

    if (rainbowHalo && options.shiny5P) {
      tl.to(rainbowHalo, { alpha: 0.58, duration: 0.55, ease: 'power2.out' }, burstAt + 0.16);
    }

    if (shockRing && sealTex) {
      const s0 = 140 / Math.max(1, sealTex.width);
      const s1 = 960 / Math.max(1, sealTex.width);
      tl.fromTo(
        shockRing,
        { alpha: 0.95 },
        { alpha: 0, duration: 0.58, ease: 'power2.out', immediateRender: false },
        burstAt + 0.04,
      ).fromTo(
        shockRing.scale,
        { x: s0, y: s0 },
        { x: s1, y: s1, duration: 0.58, ease: 'expo.out', immediateRender: false },
        burstAt + 0.04,
      );
    }

    for (const bs of burstStars) {
      tl.fromTo(
        bs.sp,
        { x: 0, y: -148, alpha: 1 },
        { x: bs.vx, y: -148 + bs.vy, alpha: 0, duration: 0.62, ease: 'power3.out', immediateRender: false },
        burstAt + 0.06,
      );
    }

    tl.call(() => {
      if (!destroyed) options.onPhaseChange('revealed');
    }, undefined, burstAt + 0.22);

    // PHASE 5 (3.42 - 4.08s): Smoothly shift Mega Hero leftward to frame the right-side Stat Leap Plaque
    tl.to(
      altarGroup,
      { x: ALTAR_REVEALED_X, duration: 0.64, ease: 'power3.inOut' },
      3.42,
    ).call(() => {
      if (!destroyed) options.onPhaseChange('complete');
    }, undefined, 3.74);
  };

  playRitual();

  return {
    skipToReveal: () => {
      if (destroyed) return;
      applyInstantFinalPose();
    },
    replay: () => {
      if (destroyed) return;
      playRitual();
    },
    applyQuality: (q) => {
      currentQuality = q;
      const bm = q.tier === 'low' ? 'normal' : 'screen';
      if (rainbowHalo) rainbowHalo.blendMode = bm;
      if (shockRing) shockRing.blendMode = q.tier === 'low' ? 'normal' : 'add';
    },
    destroy: () => {
      destroyed = true;
      activeTl?.kill();
      activeTl = null;
      app.ticker.remove(tickerFn);
      stageHandle?.destroy();
      stageHandle = null;
    },
  };
}
