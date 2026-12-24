/** Capture choreography. The caller decides the outcome before playback.
 * The shake count drives the ring. A successful throw brings both partners
 * onto the same pedestal without touching the roster or save.
 */

import type gsap from 'gsap';
import {
  Container,
  Filter,
  GlProgram,
  GpuProgram,
  Graphics,
  Sprite,
  UniformGroup,
  type Texture,
} from 'pixi.js';
import { audio } from '../../engine/audio.ts';
import type { V2QualityState } from '../runtime/qualityManager.ts';
import { disposeTimeline, killNodeTreeTweens, killTargetTweens } from './battleGsapLifecycle.ts';
import type { BattleJuiceController } from './battleJuice.ts';
import { battleJuiceAudio } from './battleJuiceAudio.ts';
import type { FighterVisualRef, V2BattleVfxAtlas } from './battleVfxPixi.ts';

const STAGE_W = 1280;
const STAGE_H = 720;

export interface V2CaptureAtlas {
  beamFunnel: Texture | null;
  sealRing: Texture | null;
  starBurst: Texture | null;
  breakBurst: Texture | null;
  trailComet: Texture | null;
}

export interface V2CaptureCue {
  ballItemId: string;
  ballAssetPath: string;
  caught: boolean;
  isShiny?: boolean;
  onWelcome: () => void;
  shakes: 1 | 2 | 3;
}

export interface BattleCaptureContext {
  cameraRig: Container;
  cameraRoot: Container;
  cinemaLayer: Container;
  groundVfxLayer: Container;
  vfxLayer: Container;
  popupLayer: Container;
  vfxAtlas: V2BattleVfxAtlas;
  captureAtlas: V2CaptureAtlas;
  quality: V2QualityState;
  shake: boolean;
  juice?: BattleJuiceController;
  getPartner: () => FighterVisualRef | null;
  actionTimeline: (vars: gsap.TimelineVars) => gsap.core.Timeline;
  getDefender: () => FighterVisualRef | null;
  loadBallTexture: (path: string) => Promise<Texture | null>;
  onTimelineReady?: (skipFn: () => void) => void;
  signal: AbortSignal;
  slotSignal?: AbortSignal;
}

function isFighterAlive(fighter: FighterVisualRef | null | undefined): fighter is FighterVisualRef {
  return Boolean(
    fighter &&
    !fighter.root.destroyed &&
    !fighter.visualWrap.destroyed &&
    !fighter.sprite.destroyed &&
    !fighter.shadow.destroyed,
  );
}

// ============================================================================
// Dual-Backend PixiJS v8 Custom Shader: `CaptureDissolveFilter` (GLSL + WGSL)
// ============================================================================

const DISSOLVE_VERT_GL = `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord(void) {
  return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void) {
  gl_Position = filterVertexPosition();
  vTextureCoord = filterTextureCoord();
}
`;

const DISSOLVE_FRAG_GL = `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform float uProgress;
uniform float uTime;
uniform float uTintR;
uniform float uTintG;
uniform float uTintB;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main(void) {
  vec4 tex = texture(uTexture, vTextureCoord);
  if (tex.a <= 0.002) {
    finalColor = vec4(0.0);
    return;
  }

  // Un-premultiply alpha cleanly
  vec3 rgb = tex.rgb / tex.a;
  vec3 tint = vec3(uTintR, uTintG, uTintB);

  // Energy cell grid + upward streaming plasma scanlines
  vec2 cell = floor(vTextureCoord * 36.0);
  float n = hash21(cell) * 0.62;
  float scan = 0.5 + 0.5 * sin(vTextureCoord.y * 42.0 - uTime * 11.0);
  float field = clamp(n + scan * 0.24 + (1.0 - vTextureCoord.y) * 0.14, 0.0, 1.0);

  // Incandescent energy ignition before dissolve threshold crosses
  float glowMix = smoothstep(0.02, 0.42, uProgress);
  vec3 lit = mix(rgb, mix(tint, vec3(1.0, 0.98, 0.94), 0.42), glowMix);

  float cutoff = uProgress * 1.18 - 0.12;
  float mask = smoothstep(cutoff - 0.08, cutoff + 0.04, field);
  float edgeBand = smoothstep(cutoff - 0.16, cutoff, field) * (1.0 - smoothstep(cutoff, cutoff + 0.12, field));
  vec3 outRgb = mix(lit, vec3(1.0, 1.0, 1.0), clamp(edgeBand * 1.35 + uProgress * 0.35, 0.0, 1.0));
  float outA = tex.a * mask * (1.0 - smoothstep(0.88, 1.0, uProgress));

  finalColor = vec4(outRgb * outA, outA);
}
`;

const DISSOLVE_WGSL = `
struct GlobalFilterUniforms {
  uInputSize: vec4<f32>,
  uInputPixel: vec4<f32>,
  uInputClamp: vec4<f32>,
  uOutputFrame: vec4<f32>,
  uGlobalFrame: vec4<f32>,
  uOutputTexture: vec4<f32>,
};

struct CaptureUniforms {
  uProgress: f32,
  uTime: f32,
  uTintR: f32,
  uTintG: f32,
  uTintB: f32,
};

@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> cap: CaptureUniforms;

struct VSOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn mainVertex(@location(0) aPosition: vec2<f32>) -> VSOutput {
  var pos = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
  pos.x = pos.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
  pos.y = pos.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
  let uv = aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw);
  return VSOutput(vec4<f32>(pos, 0.0, 1.0), uv);
}

fn hash21(pIn: vec2<f32>) -> f32 {
  var p = fract(pIn * vec2<f32>(123.34, 456.21));
  p += dot(p, p + vec2<f32>(45.32, 45.32));
  return fract(p.x * p.y);
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tex = textureSample(uTexture, uSampler, uv);
  if (tex.a <= 0.002) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  let rgb = tex.rgb / tex.a;
  let tint = vec3<f32>(cap.uTintR, cap.uTintG, cap.uTintB);
  let cell = floor(uv * 36.0);
  let n = hash21(cell) * 0.62;
  let scan = 0.5 + 0.5 * sin(uv.y * 42.0 - cap.uTime * 11.0);
  let field = clamp(n + scan * 0.24 + (1.0 - uv.y) * 0.14, 0.0, 1.0);

  let glowMix = smoothstep(0.02, 0.42, cap.uProgress);
  let lit = mix(rgb, mix(tint, vec3<f32>(1.0, 0.98, 0.94), 0.42), glowMix);
  let cutoff = cap.uProgress * 1.18 - 0.12;
  let mask = smoothstep(cutoff - 0.08, cutoff + 0.04, field);
  let edgeBand = smoothstep(cutoff - 0.16, cutoff, field) * (1.0 - smoothstep(cutoff, cutoff + 0.12, field));
  let outRgb = mix(lit, vec3<f32>(1.0, 1.0, 1.0), clamp(edgeBand * 1.35 + cap.uProgress * 0.35, 0.0, 1.0));
  let outA = tex.a * mask * (1.0 - smoothstep(0.88, 1.0, cap.uProgress));
  return vec4<f32>(outRgb * outA, outA);
}
`;

interface CaptureDissolveHandle {
  filter: Filter;
  setProgress: (progress: number, time: number) => void;
}

function resolveBallEnergyPalette(ballItemId: string): {
  rgb: [number, number, number];
  hex: number;
  ringTint: number;
} {
  switch (ballItemId) {
    case 'ball_master':
      return { rgb: [0.78, 0.38, 1.0], hex: 0xc084fc, ringTint: 0xe879f9 };
    case 'ball_ultra':
      return { rgb: [1.0, 0.78, 0.2], hex: 0xfacc15, ringTint: 0xfde047 };
    case 'ball_great':
      return { rgb: [0.22, 0.78, 1.0], hex: 0x38bdf8, ringTint: 0x7dd3fc };
    default:
      return { rgb: [1.0, 0.4, 0.2], hex: 0xfb923c, ringTint: 0x67e8f9 };
  }
}

function tryCreateDissolveFilter(
  rgb: [number, number, number],
  lowTier: boolean,
): CaptureDissolveHandle | null {
  if (lowTier) return null;
  try {
    const captureUniforms = new UniformGroup({
      uProgress: { value: 0, type: 'f32' },
      uTime: { value: 0, type: 'f32' },
      uTintR: { value: rgb[0], type: 'f32' },
      uTintG: { value: rgb[1], type: 'f32' },
      uTintB: { value: rgb[2], type: 'f32' },
    });
    const glProgram = GlProgram.from({
      vertex: DISSOLVE_VERT_GL,
      fragment: DISSOLVE_FRAG_GL,
      name: 'v2-capture-dissolve-gl',
    });
    const gpuProgram = GpuProgram.from({
      vertex: { source: DISSOLVE_WGSL, entryPoint: 'mainVertex' },
      fragment: { source: DISSOLVE_WGSL, entryPoint: 'mainFragment' },
    });
    const filter = new Filter({
      glProgram,
      gpuProgram,
      resources: { captureUniforms },
      padding: 6,
    });
    return {
      filter,
      setProgress(progress: number, time: number) {
        captureUniforms.uniforms.uProgress = progress;
        captureUniforms.uniforms.uTime = time;
      },
    };
  } catch {
    return null;
  }
}

function panCameraToTarget(
  cameraRig: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  targetX: number,
  zoom: number,
  duration: number,
  reduced: boolean,
): void {
  if (reduced) return;
  const targetScreenX = 656;
  const targetScreenY = 374;
  const focusY = 390;
  const tx = targetScreenX - (targetX - STAGE_W / 2) * zoom;
  const ty = targetScreenY - (focusY - STAGE_H / 2) * zoom;
  tl.to(cameraRig.scale, { x: zoom, y: zoom, duration, ease: 'power2.inOut' }, atSec);
  tl.to(cameraRig, { x: tx, y: ty, duration, ease: 'power2.inOut' }, atSec);
}

function addShake(
  ctx: BattleCaptureContext,
  tl: gsap.core.Timeline,
  atSec: number,
  traumaAmount: number,
  reduced: boolean,
  isCancelled: () => boolean,
): void {
  if (reduced || traumaAmount <= 0) return;
  if (ctx.juice) {
    tl.add(() => {
      if (isCancelled()) return;
      ctx.juice?.addTrauma(traumaAmount, false);
    }, atSec);
    return;
  }
  const mag = Math.max(2, Math.round(traumaAmount * 9));
  for (let i = 0; i < 6; i += 1) {
    const decay = 1 - i / 6;
    tl.to(
      ctx.cameraRoot,
      {
        x: (i % 2 === 0 ? 1 : -1) * mag * decay,
        y: (i % 3 === 0 ? -0.65 : 0.55) * mag * decay,
        duration: 0.026,
        ease: 'none',
      },
      atSec + i * 0.026,
    );
  }
  tl.to(ctx.cameraRoot, { x: 0, y: 0, duration: 0.04 }, atSec + 6 * 0.026);
}

/** Zero-GC pooled particle burst for capture energy absorption, celebration & breakout. */
function spawnRadialMotes(
  ctx: BattleCaptureContext,
  tl: gsap.core.Timeline,
  atSec: number,
  cx: number,
  cy: number,
  color: number,
  count: number,
  radius: number,
  inward: boolean,
  useAddBlend: boolean,
  isCancelled: () => boolean,
): void {
  if (!ctx.juice || count <= 0) return;
  tl.add(() => {
    if (isCancelled()) return;
    ctx.juice?.particles.spawnBurst({
      x: cx,
      y: cy,
      count,
      spread: radius,
      coreColor: 0xffffff,
      midColor: color,
      additive: useAddBlend,
      inward,
      gravity: inward ? 0 : 120,
    });
  }, atSec);
}

/** The very same fighter bounds over to the player's side. This is a visual
 * hand-off only. The battle owner decides the destination of the new partner. */
function welcomePartner(
  ctx: BattleCaptureContext,
  tl: gsap.core.Timeline,
  at: number,
  newcomer: FighterVisualRef,
  paletteFilters: Filter[],
  isCancelled: () => boolean,
) {
  const friend = ctx.getPartner();
  if (!isFighterAlive(friend) || !isFighterAlive(newcomer)) return;
  const departure = at + 0.08;
  const travelTime = 0.66;
  const arrival = departure + travelTime;
  const landingX = friend.baseX + 88;
  const delta = landingX - newcomer.baseX;

  // Both sprites share a pedestal. Broader bodies need more breathing room.
  const scale = (pet: FighterVisualRef) => Math.min(0.78, 215 / Math.max(1, pet.sprite.width));
  const incomingScale = scale(newcomer);
  const friendScale = scale(friend);
  const guest = newcomer.visualWrap;
  const host = friend.visualWrap;
  const flight = { t: 0 };

  tl.add(() => {
    if (isCancelled() || !isFighterAlive(newcomer)) return;
    newcomer.sprite.filters = paletteFilters;
    guest.position.set(0, -24);
    guest.scale.set(0.1);
    guest.alpha = 0;
  }, departure);
  tl.to(guest, { alpha: 1, duration: 0.095 }, departure);
  tl.to(guest.scale, { x: incomingScale, y: incomingScale, duration: 0.32, ease: 'power2.out' }, departure);
  tl.to(flight, {
    t: 1, duration: travelTime, ease: 'sine.inOut',
    onUpdate() {
      if (isCancelled() || !isFighterAlive(newcomer)) return;
      const t = flight.t;
      const arc = 4 * t * (1 - t);
      guest.position.set(delta * t, -24 * (1 - t) - arc * 108);
      guest.rotation = (2 * t - 1) * arc * 0.32;
      newcomer.shadow.x = delta * t;
      newcomer.shadow.alpha = 0.46 * Math.max(0, t * 4 - 3);
      newcomer.shadow.scale.set(incomingScale * (1 - 0.4 * arc));
    },
  }, departure);

  // Follow the flight, then hold long enough to see the two faces together.
  panCameraToTarget(ctx.cameraRig, tl, departure, friend.baseX + 24, 1.24, travelTime, false);
  tl.to(host, { x: -88, duration: 0.32, ease: 'sine.inOut' }, departure + 0.18);
  tl.to(host.scale, { x: friendScale, y: friendScale, duration: 0.32 }, departure + 0.18);
  tl.to(friend.shadow, { x: -88, duration: 0.32, ease: 'sine.inOut' }, departure + 0.18);
  tl.to(friend.shadow.scale, { x: friendScale, y: friendScale, duration: 0.32 }, departure + 0.18);

  // Small reciprocal bow. Keep both feet planted during the compressions.
  tl.to(guest.scale, { x: incomingScale * 1.08, y: incomingScale * 0.86, duration: 0.07 }, arrival - 0.02);
  tl.to(guest.scale, { x: incomingScale, y: incomingScale, duration: 0.17, ease: 'back.out(2)' }, arrival + 0.05);
  tl.to(host, { y: -24, rotation: 0.06, duration: 0.13, ease: 'power2.out' }, arrival + 0.025);
  tl.to(host, { y: 0, rotation: 0, duration: 0.16, ease: 'power2.in' }, arrival + 0.155);
  tl.to(friend.shadow.scale, { x: friendScale * 0.84, y: friendScale * 0.84, duration: 0.13 }, arrival + 0.025);
  tl.to(friend.shadow.scale, { x: friendScale, y: friendScale, duration: 0.16 }, arrival + 0.155);

  if (ctx.captureAtlas.starBurst) {
    const stars = new Sprite(ctx.captureAtlas.starBurst);
    stars.anchor.set(0.5, 0.88);
    stars.position.set(friend.baseX, friend.baseY - 148);
    stars.scale.set(0.08);
    stars.alpha = 0;
    ctx.groundVfxLayer.addChild(stars);
    tl.to(stars, { alpha: 1, duration: 0.12 }, arrival - 0.06);
    tl.to(stars.scale, { x: 0.51, y: 0.51, duration: 0.24, ease: 'back.out(1.8)' }, arrival - 0.06);
    tl.to(stars, { y: friend.baseY - 165, duration: 0.42, ease: 'sine.out' }, arrival);
  }
  if (ctx.quality.tier !== 'low') {
    spawnRadialMotes(ctx, tl, arrival, friend.baseX, friend.baseY - 80,
      0xffcd56, Math.round(18 * ctx.quality.particleDensity), 195, false, true, isCancelled);
  }
}

export async function playBattleCaptureChoreography(
  ctx: BattleCaptureContext,
  cue: V2CaptureCue,
): Promise<void> {
  if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
  const defender = ctx.getDefender();
  const ballTex = await ctx.loadBallTexture(cue.ballAssetPath);
  if (
    ctx.signal.aborted ||
    ctx.slotSignal?.aborted ||
    ctx.cameraRig.destroyed ||
    ctx.cameraRoot.destroyed ||
    ctx.cinemaLayer.destroyed ||
    ctx.groundVfxLayer.destroyed ||
    ctx.vfxLayer.destroyed ||
    ctx.popupLayer.destroyed ||
    !isFighterAlive(defender) ||
    !ballTex ||
    ballTex.destroyed
  ) {
    return;
  }

  const reduced = ctx.quality.reducedMotionActive;
  const lowTier = ctx.quality.tier === 'low';
  const useAddBlend = !lowTier;
  const particleScale = ctx.quality.particleDensity;
  const palette = resolveBallEnergyPalette(cue.ballItemId);
  // A failed throw must return the same fighter, including filter-only shiny art.
  const paletteFilters = defender.sprite.filters?.slice() ?? [];
  const dissolve = tryCreateDissolveFilter(palette.rgb, lowTier || reduced);

  // Exact optical coordinates from `spriteAnchors.json`!
  const startX = 196;
  const startY = 508;
  const ox = defender.opticalX;
  const oy = defender.opticalY;
  const baseX = defender.baseX;
  const baseY = defender.baseY;
  const hoverX = baseX;
  const hoverY = Math.max(198, oy - 126);
  const restX = baseX;
  const restY = baseY - 24;

  const ballTargetPx = 56;
  const ballScale = ballTargetPx / Math.max(1, Math.max(ballTex.width, ballTex.height));
  const rawPartner = ctx.getPartner();
  const partner = isFighterAlive(rawPartner) ? rawPartner : null;
  const watchedFighters = partner ? [defender, partner] : [defender];

  const clearLayers = () => {
    for (const layer of [ctx.cinemaLayer, ctx.groundVfxLayer, ctx.vfxLayer, ctx.popupLayer]) {
      if (layer.destroyed) continue;
      const removed = layer.removeChildren();
      for (const ch of removed) {
        killNodeTreeTweens(ch);
        if (!ch.destroyed) {
          ch.destroy({ children: true, texture: false, textureSource: false });
        }
      }
    }
  };

  const resetStageAndFighters = () => {
    clearLayers();
    if (!ctx.cameraRig.destroyed) {
      killTargetTweens(ctx.cameraRig, ctx.cameraRig.scale);
      ctx.cameraRig.scale.set(1);
      ctx.cameraRig.position.set(STAGE_W / 2, STAGE_H / 2);
    }
    if (!ctx.cameraRoot.destroyed) {
      killTargetTweens(ctx.cameraRoot);
      ctx.cameraRoot.position.set(0, 0);
    }
    if (isFighterAlive(defender)) {
      defender.sprite.filters = paletteFilters;
    }
    for (const fighter of [defender, partner]) {
      if (!isFighterAlive(fighter)) continue;
      killTargetTweens(
        fighter.visualWrap,
        fighter.visualWrap.scale,
        fighter.shadow,
        fighter.shadow.scale,
      );
      fighter.visualWrap.position.set(0, 0);
      fighter.visualWrap.rotation = 0;
      fighter.visualWrap.scale.set(1);
      fighter.shadow.x = 0;
      fighter.shadow.scale.set(1);
      const hide = fighter === defender && cue.caught;
      fighter.visualWrap.alpha = hide ? 0 : 1;
      fighter.shadow.alpha = hide ? 0 : 0.46;
    }
  };

  await new Promise<void>((resolve) => {
    let done = false;
    const isCancelled = () => done || ctx.signal.aborted || Boolean(ctx.slotSignal?.aborted);
    const cleanupListeners = () => {
      ctx.signal.removeEventListener('abort', cancel);
      ctx.slotSignal?.removeEventListener('abort', cancelSlot);
      for (const f of watchedFighters) {
        if (!f.root.destroyed) {
          f.root.off('destroyed', cancelSlot);
        }
      }
    };
    const cancel = () => {
      if (done) return;
      done = true;
      cleanupListeners();
      disposeTimeline(tl);
      resolve();
    };
    const cancelSlot = () => {
      if (done) return;
      done = true;
      cleanupListeners();
      disposeTimeline(tl);
      try {
        if (!ctx.signal.aborted) {
          resetStageAndFighters();
        }
      } finally {
        resolve();
      }
    };
    const finish = () => {
      if (done) return;
      done = true;
      cleanupListeners();
      // Always kill & clear `tl` before `clearLayers()` destroys temporary Pixi display nodes.
      disposeTimeline(tl);
      try {
        if (!ctx.signal.aborted) {
          resetStageAndFighters();
        }
      } finally {
        resolve();
      }
    };
    const tl = ctx.actionTimeline({ onComplete: finish });
    ctx.signal.addEventListener('abort', cancel, { once: true });
    ctx.slotSignal?.addEventListener('abort', cancelSlot, { once: true });
    for (const f of watchedFighters) {
      if (f.root.destroyed) {
        cancelSlot();
        return;
      }
      f.root.once('destroyed', cancelSlot);
    }
    ctx.onTimelineReady?.(() => {
      if (done) return;
      // Seeking through the timeline would play throw, shakes and verdict at once.
      // `finish()` kills & clears `tl` before destroying layer children.
      finish();
    });
    if (done) return;

    if (reduced) {
      const still = new Sprite(ballTex);
      still.anchor.set(0.5);
      still.position.set(restX, oy);
      still.scale.set(ballScale);
      still.alpha = 0;
      ctx.vfxLayer.addChild(still);
      tl.to(defender.visualWrap, { alpha: 0.16, duration: 0.46 }, 0);
      tl.to(still, { alpha: 1, duration: 0.46 }, 0);
      tl.add(() => {
        if (isCancelled()) return;
        audio.playSfx(cue.caught ? 'catchSuccess' : 'ballShake');
      }, 0.72);
      tl.to(still, { alpha: 0, duration: 0.42 }, 1.12);
      return;
    }

    // Cover the entire viewport while the camera travels between pedestals.
    const dim = new Graphics();
    dim.rect(-460, -280, STAGE_W + 920, STAGE_H + 560).fill({ color: 0x050914, alpha: 1 });
    dim.alpha = 0;
    ctx.cinemaLayer.addChild(dim);
    tl.to(dim, { alpha: 0.25, duration: 0.18, ease: 'power2.out' }, 0);

    // Pedestal ball shadow (grows when ball lands on pedestal)
    const ballShadow = new Graphics();
    ballShadow.ellipse(0, 0, 30, 10).fill({ color: 0x050912, alpha: 0.56 });
    ballShadow.position.set(restX, baseY + 3);
    ballShadow.scale.set(0.15);
    ballShadow.alpha = 0;
    ctx.groundVfxLayer.addChild(ballShadow);

    // Comet streak trailing behind Pokéball along throw arc
    const comet = ctx.captureAtlas.trailComet ? new Sprite(ctx.captureAtlas.trailComet) : null;
    if (comet) {
      comet.anchor.set(0.86, 0.5);
      comet.scale.set(0.56, 0.42);
      comet.alpha = 0;
      if (cue.ballItemId === 'ball_master') comet.tint = 0xe879f9;
      else if (cue.ballItemId === 'ball_ultra') comet.tint = 0xfde047;
      if (useAddBlend) comet.blendMode = 'add';
      ctx.vfxLayer.addChild(comet);
    }

    // Main Pokéball container + sprite
    const ballWrap = new Container();
    ballWrap.position.set(startX, startY);
    ballWrap.alpha = 0;
    ctx.vfxLayer.addChild(ballWrap);

    const ballSprite = new Sprite(ballTex);
    ballSprite.anchor.set(0.5, 0.5);
    ballSprite.scale.set(ballScale);
    ballWrap.addChild(ballSprite);

    // =========================================================================
    // Beat 1 (0.00s -> 0.44s): Parabolic Throw Arc to Wild Sprite Optical Center
    // =========================================================================
    tl.add(() => {
      if (isCancelled()) return;
      audio.playSfx('ballThrow');
    }, 0.02);
    tl.set(ballWrap, { alpha: 1 }, 0.02);
    if (comet) tl.set(comet, { alpha: 0.92 }, 0.04);

    const arcState = { t: 0 };
    const ctrlX = (startX + ox) * 0.48;
    const ctrlY = Math.min(startY, oy) - 255;

    tl.to(
      arcState,
      {
        t: 1,
        duration: 0.42,
        ease: 'power1.inOut',
        onUpdate: () => {
          if (isCancelled() || ballWrap.destroyed || ballSprite.destroyed) return;
          const u = arcState.t;
          const inv = 1 - u;
          const bx = inv * inv * startX + 2 * inv * u * ctrlX + u * u * ox;
          const by = inv * inv * startY + 2 * inv * u * ctrlY + u * u * oy;
          ballWrap.position.set(bx, by);
          ballSprite.rotation = u * Math.PI * 3.8;
          // Perspective arc scale: slightly larger mid-air, crisp on impact
          const pScale = 1 + Math.sin(u * Math.PI) * 0.24;
          ballWrap.scale.set(pScale);

          if (comet && !comet.destroyed) {
            const dx = 2 * inv * (ctrlX - startX) + 2 * u * (ox - ctrlX);
            const dy = 2 * inv * (ctrlY - startY) + 2 * u * (oy - ctrlY);
            comet.position.set(bx, by);
            comet.rotation = Math.atan2(dy, dx);
          }
        },
      },
      0.02,
    );

    const hitAt = 0.44;
    if (comet) tl.to(comet, { alpha: 0, duration: 0.08 }, hitAt - 0.02);

    // Follow the throw to the wild partner's own pedestal.
    panCameraToTarget(ctx.cameraRig, tl, 0.14, baseX, 1.2, 0.34, reduced);

    // =========================================================================
    // Beat 2 (0.44s -> 0.72s): Optical-Center Hit-Stop + High Hang-Open Bounce
    // =========================================================================
    tl.add(() => {
      if (isCancelled()) return;
      audio.playSfx('hit');
    }, hitAt);
    tl.to(defender.visualWrap, { alpha: 0.78, duration: 0.055 }, hitAt);
    tl.to(defender.visualWrap, { alpha: 1, duration: 0.105 }, hitAt + 0.055);
    addShake(ctx, tl, hitAt, 0.34, !ctx.shake, isCancelled);

    if (ctx.vfxAtlas.chargeStar) {
      const impactStar = new Sprite(ctx.vfxAtlas.chargeStar);
      impactStar.anchor.set(0.5, 0.5);
      impactStar.position.set(ox, oy);
      impactStar.tint = palette.hex;
      impactStar.scale.set(0.18);
      impactStar.alpha = 0;
      if (useAddBlend) impactStar.blendMode = 'add';
      ctx.vfxLayer.addChild(impactStar);
      tl.to(impactStar, { alpha: 0.82, duration: 0.06 }, hitAt);
      tl.to(impactStar.scale, { x: 0.92, y: 0.92, duration: 0.16, ease: 'back.out(2)' }, hitAt);
      tl.to(impactStar, { rotation: Math.PI * 0.4, alpha: 0, duration: 0.16 }, hitAt + 0.08);
    }

    // Bounce cleanly upward to `hoverX, hoverY` above sprite's optical center & click open!
    const bounceStart = hitAt + 0.05;
    const openAt = bounceStart + 0.23;
    tl.to(
      ballWrap,
      { x: hoverX, y: hoverY, duration: 0.23, ease: 'power2.out' },
      bounceStart,
    );
    tl.to(ballSprite, { rotation: Math.PI * 4, duration: 0.23, ease: 'power2.out' }, bounceStart);
    tl.to(ballWrap.scale, { x: 1.18, y: 1.18, duration: 0.14, ease: 'back.out(2)' }, openAt - 0.04);
    tl.to(ballWrap.scale, { x: 1.06, y: 1.06, duration: 0.1 }, openAt + 0.1);
    tl.add(() => {
      if (isCancelled()) return;
      audio.playSfx('ballOpen');
      battleJuiceAudio.play('captureBeam', { isShiny: cue.isShiny, pan: 0.35 });
    }, openAt);

    // =========================================================================
    // Beat 3 (0.72s -> 1.24s): GLSL/WGSL Energy Dissolve + Vortex Funnel Absorption
    // =========================================================================
    const funnel = ctx.captureAtlas.beamFunnel ? new Sprite(ctx.captureAtlas.beamFunnel) : null;
    if (funnel) {
      // Top focal tip (`anchorY = 0.06`) locks optically into floating ball center (`hoverX, hoverY + 12`)
      // Base expands cleanly across wild sprite's optical center (`oy + 56`)!
      funnel.anchor.set(0.5, 0.06);
      funnel.position.set(hoverX, hoverY + 12);
      const neededH = Math.max(150, baseY - hoverY + 10);
      const sy = neededH / Math.max(1, funnel.texture.height);
      const sx = sy * 0.92;
      funnel.scale.set(sx * 0.18, sy * 0.25);
      funnel.alpha = 0;
      if (cue.ballItemId === 'ball_master') funnel.tint = 0xe879f9;
      else if (cue.ballItemId === 'ball_ultra') funnel.tint = 0xfef08a;
      else if (cue.ballItemId === 'ball_normal') funnel.tint = 0xfdba74;
      if (useAddBlend) funnel.blendMode = 'add';
      ctx.vfxLayer.addChildAt(funnel, 0);

      tl.set(funnel, { alpha: 0.96 }, openAt);
      tl.to(funnel.scale, { x: sx, y: sy, duration: 0.16, ease: 'back.out(1.4)' }, openAt);
      tl.to(funnel.scale, { x: sx * 0.22, y: sy * 0.92, duration: 0.16, ease: 'power3.in' }, openAt + 0.36);
      tl.to(funnel, { alpha: 0, duration: 0.1 }, openAt + 0.44);
    }

    // Converging plasma motes spiraling from wild sprite into floating ball!
    spawnRadialMotes(
      ctx,
      tl,
      openAt + 0.04,
      hoverX,
      hoverY,
      palette.hex,
      Math.max(3, Math.round(18 * particleScale)),
      165,
      true,
      useAddBlend,
      isCancelled,
    );

    // Custom PixiJS v8 GLSL/WGSL dissolve filter + physical stretch-suction into `(hoverX, hoverY)`
    const dissolveState = { p: 0, time: 0 };
    if (dissolve) {
      tl.add(() => {
        if (isCancelled() || !isFighterAlive(defender)) return;
        defender.sprite.filters = [...paletteFilters, dissolve.filter];
      }, openAt + 0.02);
      tl.to(
        dissolveState,
        {
          p: 1,
          time: 1.4,
          duration: 0.44,
          ease: 'power2.in',
          onUpdate: () => {
            if (isCancelled()) return;
            dissolve.setProgress(dissolveState.p, dissolveState.time);
          },
        },
        openAt + 0.02,
      );
    }

    // Pull sprite's visual center optically straight into the floating Pokéball latch!
    const pullDy = hoverY - oy;
    tl.to(
      defender.visualWrap,
      {
        x: hoverX - baseX,
        y: pullDy,
        duration: 0.42,
        ease: 'power2.in',
      },
      openAt + 0.04,
    );
    tl.to(
      defender.visualWrap.scale,
      { x: 0.08, y: 0.24, duration: 0.42, ease: 'power3.in' },
      openAt + 0.04,
    );
    tl.to(defender.visualWrap, { alpha: 0, duration: 0.14 }, openAt + 0.34);
    tl.to(defender.shadow.scale, { x: 0.15, y: 0.15, duration: 0.36, ease: 'power2.in' }, openAt + 0.06);
    tl.to(defender.shadow, { alpha: 0, duration: 0.28 }, openAt + 0.14);

    // Sphere seals shut with heavy mass pulse
    const sealedAt = openAt + 0.5;
    tl.add(() => {
      if (isCancelled()) return;
      audio.playSfx('click');
    }, sealedAt);
    tl.to(ballWrap.scale, { x: 1.24, y: 1.24, duration: 0.07, ease: 'power2.out' }, sealedAt);
    tl.to(ballWrap.scale, { x: 1, y: 1, duration: 0.09, ease: 'power2.in' }, sealedAt + 0.07);

    // =========================================================================
    // Beat 4 (1.24s -> 1.72s): Gravity Drop & 3-Stage Damped Physical Bounce
    // =========================================================================
    const dropAt = sealedAt + 0.06;
    const land1 = dropAt + 0.18;
    const peak1 = land1 + 0.11;
    const land2 = peak1 + 0.1;
    const peak2 = land2 + 0.065;
    const settleAt = peak2 + 0.065;

    tl.to(ballWrap, { x: restX, y: restY, duration: 0.18, ease: 'power2.in' }, dropAt);
    tl.to(ballShadow, { alpha: 0.54, duration: 0.16 }, dropAt + 0.02);
    tl.to(ballShadow.scale, { x: 1, y: 1, duration: 0.16, ease: 'power2.in' }, dropAt + 0.02);

    // Land 1 squash + pedestal dust shockwave (bound cleanly on `tl` for deterministic skip!)
    const landDust = ctx.vfxAtlas.groundShock ? new Sprite(ctx.vfxAtlas.groundShock) : null;
    if (landDust) {
      landDust.anchor.set(0.5, 0.55);
      landDust.position.set(restX, baseY + 6);
      landDust.tint = 0xe2e8f0;
      landDust.scale.set(0.24);
      landDust.alpha = 0;
      ctx.groundVfxLayer.addChild(landDust);
      tl.set(landDust, { alpha: 0.85 }, land1);
      tl.to(landDust.scale, { x: 0.72, y: 0.72, duration: 0.22, ease: 'power2.out' }, land1);
      tl.to(landDust, { alpha: 0, duration: 0.22, ease: 'power2.out' }, land1 + 0.04);
    }
    tl.add(() => {
      if (isCancelled()) return;
      audio.playSfx('hit');
    }, land1);
    tl.to(ballWrap.scale, { x: 1.26, y: 0.74, duration: 0.045, ease: 'power2.out' }, land1);
    tl.to(ballWrap.scale, { x: 0.92, y: 1.1, duration: 0.065, ease: 'power2.out' }, land1 + 0.045);
    tl.to(ballWrap, { y: restY - 50, duration: 0.11, ease: 'power2.out' }, land1);
    tl.to(ballShadow.scale, { x: 0.62, y: 0.62, duration: 0.11 }, land1);

    // Land 2 smaller bounce
    tl.to(ballWrap, { y: restY, duration: 0.1, ease: 'power2.in' }, peak1);
    tl.to(ballShadow.scale, { x: 1, y: 1, duration: 0.1 }, peak1);
    tl.to(ballWrap.scale, { x: 1.14, y: 0.86, duration: 0.035 }, land2);
    tl.to(ballWrap.scale, { x: 1, y: 1, duration: 0.06 }, land2 + 0.035);
    tl.to(ballWrap, { y: restY - 16, duration: 0.065, ease: 'power2.out' }, land2);
    tl.to(ballWrap, { y: restY, duration: 0.065, ease: 'power2.in' }, peak2);

    // =========================================================================
    // Beat 5: One light per shake
    // =========================================================================
    const gaugeStart = settleAt + 0.08;

    // Rotating hand-painted alchemy containment halo centered right around the resting sphere
    const sealRing = ctx.captureAtlas.sealRing ? new Sprite(ctx.captureAtlas.sealRing) : null;
    if (sealRing) {
      sealRing.anchor.set(0.5, 0.5);
      sealRing.position.set(restX, restY);
      sealRing.scale.set(0.22);
      sealRing.alpha = 0;
      sealRing.tint = palette.ringTint;
      ctx.vfxLayer.addChildAt(sealRing, 0);
      tl.to(sealRing, { alpha: 0.96, duration: 0.16 }, gaugeStart);
      tl.to(sealRing.scale, { x: 0.42, y: 0.42, duration: 0.2, ease: 'back.out(1.6)' }, gaugeStart);
    }

    // Dynamic glowing radial capture progress arc inside the seal ring!
    const arcGfx = new Graphics();
    arcGfx.position.set(restX, restY);
    arcGfx.alpha = 0;
    ctx.vfxLayer.addChild(arcGfx);
    const arcProg = { pct: 0, color: palette.hex };
    const drawGaugeArc = () => {
      if (isCancelled() || arcGfx.destroyed) return;
      arcGfx.clear();
      const frac = Math.max(0.01, Math.min(1, arcProg.pct / 100));
      const startAng = -Math.PI / 2;
      const endAng = startAng + Math.PI * 2 * frac;
      arcGfx
        .arc(0, 0, 56, startAng, endAng)
        .stroke({ width: 6, color: arcProg.color, alpha: 0.92, cap: 'round' });
      arcGfx
        .arc(0, 0, 56, startAng, endAng)
        .stroke({ width: 2.5, color: 0xffffff, alpha: 0.95, cap: 'round' });
    };
    tl.to(arcGfx, { alpha: 1, duration: 0.14 }, gaugeStart);

    // The ring and three small lights count shakes with escalating pitch & heartbeat tension.
    let cursor = gaugeStart + 0.06;
    for (let s = 0; s < cue.shakes; s++) {
      const dirSign = s % 2 === 0 ? -1 : 1;
      const stepNo = Math.min(3, s + 1) as 1 | 2 | 3;
      const pulseZoom = 1.22 + s * 0.05;
      const shakeShift = 10 + s * 4;
      tl.add(() => {
        if (isCancelled()) return;
        audio.playSfx('ballShake');
        battleJuiceAudio.play('captureShake', { step: stepNo, pan: 0.35 });
        if (ctx.shake && !reduced) {
          ctx.juice?.addTrauma(0.14 + s * 0.08, false);
        }
      }, cursor);
      if (ctx.vfxAtlas.chargeStar) {
        const light = new Sprite(ctx.vfxAtlas.chargeStar);
        light.anchor.set(0.5);
        light.position.set(restX + (s - 1) * 40, restY - 85 - (s === 1 ? 10 : 0));
        light.alpha = 0;
        light.scale.set(0.03);
        light.tint = 0xffd65e;
        ctx.popupLayer.addChild(light);
        tl.to(light, { alpha: 1, duration: 0.08 }, cursor);
        tl.to(light.scale, { x: 0.13, y: 0.13, duration: 0.18, ease: 'back.out(2)' }, cursor);
      }
      tl.to(arcProg, { pct: (s + 1) * 30, duration: 0.25, ease: 'power2.out', onUpdate: drawGaugeArc }, cursor);
      panCameraToTarget(ctx.cameraRig, tl, cursor, baseX, pulseZoom, 0.25, reduced);
      tl.to(ballSprite, { rotation: Math.PI * 4 + dirSign * (0.42 + s * 0.08), duration: 0.095, ease: 'power2.out' }, cursor);
      tl.to(ballWrap, { x: restX + dirSign * shakeShift, duration: 0.095, ease: 'power2.out' }, cursor);
      tl.to(ballWrap.scale, { x: 1.12, y: 0.9, duration: 0.07 }, cursor);
      tl.to(ballSprite, { rotation: Math.PI * 4 - dirSign * 0.22, duration: 0.11, ease: 'sine.inOut' }, cursor + 0.095);
      tl.to(ballWrap, { x: restX - dirSign * Math.round(shakeShift * 0.55), duration: 0.11, ease: 'sine.inOut' }, cursor + 0.095);
      tl.to(ballWrap.scale, { x: 0.95, y: 1.06, duration: 0.09 }, cursor + 0.095);
      tl.to(ballSprite, { rotation: Math.PI * 4, duration: 0.14, ease: 'power1.out' }, cursor + 0.205);
      tl.to(ballWrap, { x: restX, duration: 0.14, ease: 'power1.out' }, cursor + 0.205);
      tl.to(ballWrap.scale, { x: 1, y: 1, duration: 0.14 }, cursor + 0.205);
      if (sealRing) {
        tl.to(sealRing, { rotation: (s + 1) * Math.PI * 0.68, duration: 0.34, ease: 'power2.out' }, cursor);
        tl.fromTo(sealRing.scale, { x: 0.5, y: 0.5 },
          { x: 0.41, y: 0.41, duration: 0.24, ease: 'power2.out', immediateRender: false }, cursor);
      }
      cursor += 0.43 + s * 0.08;
    }
    const verdictAt = cursor + 0.09;
    if (ctx.popupLayer.children.length > 0) {
      for (const child of ctx.popupLayer.children.slice()) {
        tl.to(child, { alpha: 0, duration: 0.13 }, verdictAt);
      }
    }
    if (cue.caught) {
      tl.add(() => {
        if (isCancelled()) return;
        audio.playSfx('catchSuccess');
        battleJuiceAudio.play(cue.isShiny ? 'captureShinyBurst' : 'captureSuccess', {
          isShiny: cue.isShiny,
          pan: 0.35,
        });
        if (!reduced && ctx.juice) {
          ctx.juice.triggerFlash(cue.isShiny ? 0.48 : 0.28, cue.isShiny ? 0xfde047 : 0xfff8d6);
          ctx.juice.addTrauma(cue.isShiny ? 0.55 : 0.26, Boolean(cue.isShiny));
          ctx.juice.particles.spawnBurst({
            x: restX,
            y: restY - 14,
            count: Math.max(8, Math.round((cue.isShiny ? 48 : 26) * particleScale)),
            spread: cue.isShiny ? 220 : 160,
            coreColor: 0xffffff,
            midColor: cue.isShiny ? 0xf472b6 : 0xfacc15,
            additive: useAddBlend,
            gravity: 90,
          });
        }
        cue.onWelcome();
        arcProg.color = 0xfacc15;
        arcProg.pct = 100;
        drawGaugeArc();
      }, verdictAt);
      tl.to(ballWrap.scale, { x: 1.21, y: 1.21, duration: 0.085, ease: 'power2.out' }, verdictAt);
      for (const node of [ballWrap, ballShadow, arcGfx]) {
        tl.to(node, { alpha: 0, duration: 0.15 }, verdictAt + 0.09);
      }
      if (sealRing) {
        tl.to(sealRing.scale, { x: 0.62, y: 0.62, duration: 0.25, ease: 'power2.out' }, verdictAt);
        tl.to(sealRing, { alpha: 0, duration: 0.2 }, verdictAt + 0.1);
      }
      welcomePartner(ctx, tl, verdictAt, defender, paletteFilters, isCancelled);
      tl.to(dim, { alpha: 0, duration: 0.4, ease: 'power2.out' }, verdictAt + 1.01);
    } else {
      tl.add(() => {
        if (isCancelled()) return;
        audio.playSfx('hit');
        battleJuiceAudio.play('captureBreakout', { pan: 0.35 });
        arcProg.color = 0xef4444;
        drawGaugeArc();
        if (sealRing && !sealRing.destroyed) sealRing.tint = 0xef4444;
      }, verdictAt);
      addShake(ctx, tl, verdictAt, 0.46, !ctx.shake, isCancelled);

      // Shatter crimson breakout burst (`cap_break_burst.png`) right on pedestal!
      if (ctx.captureAtlas.breakBurst) {
        const boom = new Sprite(ctx.captureAtlas.breakBurst);
        boom.anchor.set(0.5, 0.5);
        boom.position.set(restX, restY - 8);
        boom.scale.set(0.24);
        boom.alpha = 0;
        ctx.vfxLayer.addChild(boom);
        tl.set(boom, { alpha: 1 }, verdictAt);
        tl.to(boom.scale, { x: 1.08, y: 1.08, duration: 0.18, ease: 'back.out(1.8)' }, verdictAt);
        tl.to(boom, { alpha: 0, duration: 0.24, ease: 'power2.in' }, verdictAt + 0.16);
      }

      if (sealRing) {
        tl.to(sealRing.scale, { x: 0.72, y: 0.72, duration: 0.18 }, verdictAt);
        tl.to(sealRing, { alpha: 0, duration: 0.16 }, verdictAt + 0.04);
      }
      for (const node of [arcGfx, ballWrap, ballShadow]) {
        tl.to(node, { alpha: 0, duration: 0.1 }, verdictAt);
      }


      spawnRadialMotes(
        ctx,
        tl,
        verdictAt,
        restX,
        restY,
        0xef4444,
        Math.max(3, Math.round(18 * particleScale)),
        160,
        false,
        useAddBlend,
        isCancelled,
      );

      // Re-materialize wild sprite explosively right back onto its exact pedestal anchor!
      const rematState = { p: 0.85, time: 0 };
      tl.add(() => {
        if (isCancelled() || !isFighterAlive(defender)) return;
        defender.visualWrap.position.set(0, 0);
        defender.visualWrap.scale.set(0.2, 0.2);
        defender.visualWrap.alpha = 1;
        if (dissolve) {
          defender.sprite.filters = [...paletteFilters, dissolve.filter];
          dissolve.setProgress(0.85, 0);
        }
      }, verdictAt + 0.04);
      if (dissolve) {
        tl.to(
          rematState,
          {
            p: 0,
            time: 1.0,
            duration: 0.26,
            ease: 'power2.out',
            onUpdate: () => {
              if (isCancelled()) return;
              dissolve.setProgress(rematState.p, rematState.time);
            },
            onComplete: () => {
              if (isCancelled() || !isFighterAlive(defender)) return;
              defender.sprite.filters = paletteFilters;
            },
          },
          verdictAt + 0.04,
        );
      }
      tl.to(
        defender.visualWrap.scale,
        { x: 1.12, y: 0.92, duration: 0.14, ease: 'back.out(2)' },
        verdictAt + 0.04,
      );
      tl.to(
        defender.visualWrap.scale,
        { x: 1, y: 1, duration: 0.16, ease: 'elastic.out(1, 0.55)' },
        verdictAt + 0.18,
      );
      tl.to(defender.shadow.scale, { x: 1, y: 1, duration: 0.2 }, verdictAt + 0.04);
      tl.to(defender.shadow, { alpha: 0.46, duration: 0.2 }, verdictAt + 0.04);

      // Smoothly pull camera back to wide two-shot for the wild sprite's counter-turn!
      tl.to(ctx.cameraRig.scale, { x: 1, y: 1, duration: 0.3, ease: 'power2.inOut' }, verdictAt + 0.36);
      tl.to(ctx.cameraRig, { x: STAGE_W / 2, y: STAGE_H / 2, duration: 0.3, ease: 'power2.inOut' }, verdictAt + 0.36);
      tl.to(dim, { alpha: 0, duration: 0.24 }, verdictAt + 0.38);
    }
  });
}
