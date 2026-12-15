/**
 * V2 1.3 Full Multi-Stage Sprite Capture Choreography (`battle_wild` / `battle_boss`).
 *
 * Benchmarked against Palworld's kinetic tension curve & 2014 《少年精灵王》 continuous
 * single-camera language:
 *   Beat 1: Parabolic Pokéball throw arc + hand-painted comet streak (`cap_trail_comet.png`)
 *           targeting the wild sprite's EXACT optical center (`spriteAnchors.json`).
 *   Beat 2: Optical-center impact hit-stop + high-altitude hang-open (`ballOpen` SFX) as
 *           single camera smoothly pans & zooms (`1.0× -> 1.36×`) onto the real pedestal.
 *   Beat 3: Custom PixiJS v8 GLSL + WGSL `CaptureDissolveFilter` + `cap_beam_funnel.png`
 *           converging plasma vortex sucking the dissolving sprite cleanly into the sphere.
 *   Beat 4: Gravity drop & 3-stage damped physical bounce onto the pedestal surface.
 *   Beat 5: Palworld-style progressive suspension checks (`1..3` pulses) with rotating
 *           `cap_seal_ring.png` containment halo, live glowing radial gauge, creeping tension
 *           camera zoom (`1.36× -> 1.54×`), and bitmap comic `%` readout (`d_0..9` + `cap_percent_glyph`).
 *   Beat 6A/B: Golden 5-star crown lock burst (`cap_star_burst.png`) OR crimson shatter
 *           breakout (`cap_break_burst.png`) with exact sprite re-materialization onto anchor.
 *   Beat 7: Clean fast-forward skip support (Escape Hatch) + low-tier/reduced-motion fallback.
 */

import gsap from 'gsap';
import {
  ColorMatrixFilter,
  Container,
  Filter,
  GlProgram,
  GpuProgram,
  Graphics,
  Sprite,
  Text,
  TextStyle,
  UniformGroup,
  type Texture,
} from 'pixi.js';
import { audio } from '../../engine/audio.ts';
import type { V2QualityState } from '../runtime/qualityManager.ts';
import type { FighterVisualRef, V2BattleVfxAtlas } from './battleVfxPixi.ts';

const STAGE_W = 1280;
const STAGE_H = 720;

export interface V2CaptureAtlas {
  beamFunnel: Texture | null;
  sealRing: Texture | null;
  starBurst: Texture | null;
  breakBurst: Texture | null;
  percentGlyph: Texture | null;
  trailComet: Texture | null;
}

export interface V2CaptureCue {
  ballItemId: string;
  ballName: string;
  ballAssetPath: string;
  accentHex: string;
  catchChance: number;
  caught: boolean;
  shakes: 1 | 2 | 3;
  guaranteed: boolean;
  targetName: string;
}

export interface BattleCaptureContext {
  cameraRig: Container;
  cameraRoot: Container;
  cinemaLayer: Container;
  groundVfxLayer: Container;
  vfxLayer: Container;
  popupLayer: Container;
  calloutLayer: Container;
  vfxAtlas: V2BattleVfxAtlas;
  captureAtlas: V2CaptureAtlas;
  quality: V2QualityState;
  actionTimeline: (vars: gsap.TimelineVars) => gsap.core.Timeline;
  getDefender: () => FighterVisualRef | null;
  loadBallTexture: (path: string) => Promise<Texture | null>;
  onTimelineReady?: (skipFn: () => void) => void;
  signal: AbortSignal;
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

function createPureWhiteFilter(): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  f.matrix = [0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0];
  return f;
}

function createGoldTintFilter(): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  f.hue(22, false);
  f.brightness(1.16, true);
  return f;
}

function createCrimsonFailFilter(): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  f.matrix = [1.5, 0, 0, 0, 0.35, 0, 0.28, 0, 0, 0, 0, 0, 0.28, 0, 0, 0, 0, 0, 1, 0];
  return f;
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
  cameraRoot: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  mag: number,
  reduced: boolean,
): void {
  if (reduced || mag <= 0) return;
  for (let i = 0; i < 6; i += 1) {
    const decay = 1 - i / 6;
    tl.to(
      cameraRoot,
      {
        x: (i % 2 === 0 ? 1 : -1) * mag * decay,
        y: (i % 3 === 0 ? -0.65 : 0.55) * mag * decay,
        duration: 0.026,
        ease: 'none',
      },
      atSec + i * 0.026,
    );
  }
  tl.to(cameraRoot, { x: 0, y: 0, duration: 0.04 }, atSec + 6 * 0.026);
}

function renderBitmapPercentRow(
  container: Container,
  digits: Record<string, Texture | null>,
  percentGlyph: Texture | null,
  pctValue: number,
  targetDigitH: number,
  tintMode: 'charge' | 'gold' | 'fail',
): void {
  container.removeChildren();
  const str = `${Math.max(0, Math.min(100, Math.round(pctValue)))}%`;
  const scale = targetDigitH / 156;
  const filter =
    tintMode === 'gold'
      ? createGoldTintFilter()
      : tintMode === 'fail'
        ? createCrimsonFailFilter()
        : null;

  const row = new Container();
  let cursorX = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i]!;
    const tex = ch === '%' ? percentGlyph : (digits[ch] ?? null);
    if (!tex || tex.destroyed) continue;
    const sp = new Sprite(tex);
    sp.anchor.set(0.5, 0.5);
    const drawW = tex.width * scale;
    sp.scale.set(scale);
    sp.position.set(cursorX + drawW / 2, ch === '%' ? 2 : 0);
    if (filter) sp.filters = [filter];
    row.addChild(sp);
    cursorX += drawW * (ch === '%' ? 0.92 : 0.86);
  }
  if (row.children.length === 0) {
    const fallbackPct = new Text({
      text: str,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: Math.max(24, Math.round(targetDigitH * 0.72)),
        fontWeight: '900',
        fontStyle: 'italic',
        fill: tintMode === 'gold' ? '#FFE55C' : tintMode === 'fail' ? '#FCA5A5' : '#FFFFFF',
        stroke: { color: '#241004', width: 7, join: 'round' },
      }),
    });
    fallbackPct.anchor.set(0, 0.5);
    row.addChild(fallbackPct);
    cursorX = fallbackPct.width;
  }
  row.position.set(-cursorX / 2, 0);
  container.addChild(row);
}

function computePalworldStepPercentages(cue: V2CaptureCue): number[] {
  if (cue.guaranteed) {
    return [52, 86, 100];
  }
  const basePct = Math.round(cue.catchChance * 100);
  const s1 = Math.max(16, Math.min(68, Math.round(basePct * 0.64)));
  const s2 = Math.max(s1 + 14, Math.min(91, Math.round(basePct * 0.86 + 16)));
  if (cue.caught) {
    return [s1, s2, 100];
  }
  const s3 = Math.min(96, Math.max(s2 + 6, Math.round(basePct * 0.95 + 12)));
  return [s1, s2, s3].slice(0, cue.shakes);
}

function spawnCalloutRibbon(
  layer: Container,
  tl: gsap.core.Timeline,
  labelText: string,
  accentHex: string,
  accentColor: number,
  atSec: number,
  holdDur: number,
  reduced: boolean,
): void {
  const group = new Container();
  group.position.set(reduced ? 360 : -220, 204);
  group.alpha = 0;
  layer.addChild(group);

  const ribbon = new Graphics();
  ribbon
    .poly([-168, -22, 180, -22, 164, 22, -184, 22])
    .fill({ color: 0x120a06, alpha: 0.88 })
    .stroke({ width: 3, color: accentColor, alpha: 0.95 });
  ribbon
    .poly([-172, 16, 166, 16, 162, 21, -176, 21])
    .fill({ color: 0xffe484, alpha: 0.92 });
  group.addChild(ribbon);

  const label = new Text({
    text: labelText,
    style: new TextStyle({
      fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
      fontSize: 25,
      fontWeight: '900',
      fontStyle: 'italic',
      fill: '#FFF9E6',
      stroke: { color: '#260E04', width: 6, join: 'round' },
      dropShadow: { color: accentHex, alpha: 0.78, blur: 8, distance: 0 },
    }),
  });
  label.anchor.set(0.5, 0.5);
  group.addChild(label);

  tl.to(group, { x: 360, alpha: 1, duration: reduced ? 0.06 : 0.14, ease: 'back.out(1.4)' }, atSec);
  tl.to(group, { x: 460, alpha: 0, duration: 0.16, ease: 'power2.in' }, atSec + holdDur);
}

function spawnRadialMotes(
  layer: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  cx: number,
  cy: number,
  color: number,
  count: number,
  radius: number,
  inward: boolean,
  useAddBlend: boolean,
): void {
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (i % 3) * 0.21;
    const dist = radius * (0.65 + (i % 4) * 0.18);
    const px = cx + Math.cos(angle) * dist;
    const py = cy + Math.sin(angle) * dist * 0.85;
    const mote = new Graphics();
    const r = 2.6 + (i % 3) * 1.4;
    mote.circle(0, 0, r).fill({ color: i % 3 === 0 ? 0xffffff : color, alpha: 0.95 });
    if (useAddBlend) mote.blendMode = 'add';
    mote.position.set(inward ? px : cx, inward ? py : cy);
    mote.alpha = 0;
    layer.addChild(mote);

    const t = atSec + (i % 5) * 0.022;
    tl.set(mote, { alpha: 1 }, t);
    tl.to(
      mote,
      {
        x: inward ? cx : px,
        y: inward ? cy : py,
        alpha: 0,
        duration: inward ? 0.34 : 0.42,
        ease: inward ? 'power2.in' : 'power2.out',
      },
      t,
    );
  }
}

export async function playBattleCaptureChoreography(
  ctx: BattleCaptureContext,
  cue: V2CaptureCue,
): Promise<void> {
  const defender = ctx.getDefender();
  const ballTex = await ctx.loadBallTexture(cue.ballAssetPath);
  if (ctx.signal.aborted || !defender || !ballTex) return;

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
  const stepPcts = computePalworldStepPercentages(cue);

  const clearLayers = () => {
    for (const layer of [ctx.cinemaLayer, ctx.groundVfxLayer, ctx.vfxLayer, ctx.popupLayer, ctx.calloutLayer]) {
      for (const ch of layer.children) {
        gsap.killTweensOf([ch, ch.scale]);
      }
      layer.removeChildren();
    }
  };

  await new Promise<void>((resolve) => {
    const cancel = () => {
      tl.kill();
      resolve();
    };
    const tl = ctx.actionTimeline({
      onComplete: () => {
        ctx.signal.removeEventListener('abort', cancel);
        clearLayers();
        ctx.cameraRig.scale.set(1);
        ctx.cameraRig.position.set(STAGE_W / 2, STAGE_H / 2);
        ctx.cameraRoot.position.set(0, 0);
        defender.sprite.filters = paletteFilters;
        defender.visualWrap.position.set(0, 0);
        defender.visualWrap.rotation = 0;
        defender.visualWrap.scale.set(1, 1);
        if (cue.caught) {
          defender.visualWrap.alpha = 0;
          defender.shadow.alpha = 0;
        } else {
          defender.visualWrap.alpha = 1;
          defender.shadow.scale.set(1, 1);
          defender.shadow.alpha = 0.46;
        }
        resolve();
      },
    });

    // Nested tweens must stop before the retiring renderer destroys their targets.
    ctx.signal.addEventListener('abort', cancel, { once: true });

    // Expose clean skip/fast-forward Escape Hatch to React host
    ctx.onTimelineReady?.(() => {
      if (tl.isActive()) {
        tl.progress(0.99);
      }
    });

    // Atmospheric cinema dim (overscanned for 1.54× pan-zoom!)
    const dim = new Graphics();
    dim.rect(-460, -280, STAGE_W + 920, STAGE_H + 560).fill({ color: 0x050914, alpha: 1 });
    dim.alpha = 0;
    ctx.cinemaLayer.addChild(dim);
    tl.to(dim, { alpha: 0.42, duration: 0.18, ease: 'power2.out' }, 0);

    spawnCalloutRibbon(
      ctx.calloutLayer,
      tl,
      cue.guaranteed ? `投掷【${cue.ballName}】· 100% 必中！` : `投掷【${cue.ballName}】！`,
      cue.accentHex,
      palette.hex,
      0.02,
      0.56,
      reduced,
    );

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
    tl.add(() => audio.playSfx('ballThrow'), 0.02);
    tl.set(ballWrap, { alpha: 1 }, 0.02);
    if (comet) tl.set(comet, { alpha: 0.92 }, 0.04);

    const arcState = { t: 0 };
    const ctrlX = (startX + ox) * 0.48;
    const ctrlY = Math.min(startY, oy) - 255;

    tl.to(
      arcState,
      {
        t: 1,
        duration: reduced ? 0.2 : 0.42,
        ease: 'power1.inOut',
        onUpdate: () => {
          const u = arcState.t;
          const inv = 1 - u;
          const bx = inv * inv * startX + 2 * inv * u * ctrlX + u * u * ox;
          const by = inv * inv * startY + 2 * inv * u * ctrlY + u * u * oy;
          ballWrap.position.set(bx, by);
          ballSprite.rotation = u * Math.PI * 3.8;
          // Perspective arc scale: slightly larger mid-air, crisp on impact
          const pScale = 1 + Math.sin(u * Math.PI) * 0.24;
          ballWrap.scale.set(pScale);

          if (comet) {
            const dx = 2 * inv * (ctrlX - startX) + 2 * u * (ox - ctrlX);
            const dy = 2 * inv * (ctrlY - startY) + 2 * u * (oy - ctrlY);
            comet.position.set(bx, by);
            comet.rotation = Math.atan2(dy, dx);
          }
        },
      },
      0.02,
    );

    const hitAt = reduced ? 0.22 : 0.44;
    if (comet) tl.to(comet, { alpha: 0, duration: 0.08 }, hitAt - 0.02);

    // Smooth continuous camera pan & zoom tracking the ball onto the defender's real pedestal!
    panCameraToTarget(ctx.cameraRig, tl, 0.14, baseX, 1.36, reduced ? 0.12 : 0.34, reduced);

    // =========================================================================
    // Beat 2 (0.44s -> 0.72s): Optical-Center Hit-Stop + High Hang-Open Bounce
    // =========================================================================
    const whiteFlash = createPureWhiteFilter();
    tl.add(() => {
      audio.playSfx('hit');
      defender.sprite.filters = [whiteFlash];
    }, hitAt);
    tl.add(() => {
      if (!dissolve) defender.sprite.filters = paletteFilters;
    }, hitAt + 0.07);
    addShake(ctx.cameraRoot, tl, hitAt, 9, reduced);

    if (ctx.vfxAtlas.chargeStar) {
      const impactStar = new Sprite(ctx.vfxAtlas.chargeStar);
      impactStar.anchor.set(0.5, 0.5);
      impactStar.position.set(ox, oy);
      impactStar.tint = palette.hex;
      impactStar.scale.set(0.18);
      impactStar.alpha = 0;
      if (useAddBlend) impactStar.blendMode = 'add';
      ctx.vfxLayer.addChild(impactStar);
      tl.set(impactStar, { alpha: 1 }, hitAt);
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
    tl.add(() => audio.playSfx('ballOpen'), openAt);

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
      ctx.vfxLayer,
      tl,
      openAt + 0.04,
      hoverX,
      hoverY,
      palette.hex,
      Math.max(10, Math.round(22 * particleScale)),
      165,
      true,
      useAddBlend,
    );

    // Custom PixiJS v8 GLSL/WGSL dissolve filter + physical stretch-suction into `(hoverX, hoverY)`
    const dissolveState = { p: 0, time: 0 };
    if (dissolve) {
      tl.add(() => {
        defender.sprite.filters = [...paletteFilters, dissolve.filter];
      }, openAt + 0.02);
      tl.to(
        dissolveState,
        {
          p: 1,
          time: 1.4,
          duration: 0.44,
          ease: 'power2.in',
          onUpdate: () => dissolve.setProgress(dissolveState.p, dissolveState.time),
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
    tl.add(() => audio.playSfx('click'), sealedAt);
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
    tl.add(() => audio.playSfx('hit'), land1);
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
    // Beat 5: Palworld-Style Progressive Capture Ring & Rising `%` Checks (1..3)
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

    // Live hand-painted bitmap comic `%` counter hovering cleanly right above the containment ring!
    const pctHolder = new Container();
    pctHolder.position.set(restX, restY - 102);
    pctHolder.alpha = 0;
    ctx.popupLayer.addChild(pctHolder);
    tl.to(pctHolder, { alpha: 1, duration: 0.14 }, gaugeStart);

    const pulseInterval = reduced ? 0.34 : 0.64;
    let cursor = gaugeStart + 0.06;

    for (let s = 0; s < cue.shakes; s += 1) {
      const targetPct = stepPcts[s] ?? 100;
      const pulseZoom = 1.41 + s * 0.065; // Progressive Palworld tension creep: 1.41 -> 1.475 -> 1.54!
      const isFinalSuccessStep = cue.caught && s === cue.shakes - 1;
      const dirSign = s % 2 === 0 ? -1 : 1;

      tl.add(() => {
        audio.playSfx('ballShake');
        renderBitmapPercentRow(
          pctHolder,
          ctx.vfxAtlas.digits,
          ctx.captureAtlas.percentGlyph,
          targetPct,
          64 / pulseZoom,
          isFinalSuccessStep ? 'gold' : 'charge',
        );
      }, cursor);

      // Pop the percentage readout cleanly on each jump!
      tl.fromTo(
        pctHolder.scale,
        { x: 1.42, y: 1.42 },
        { x: 1, y: 1, duration: 0.18, ease: 'back.out(2.2)' },
        cursor,
      );

      // Sweep radial fill arc smoothly up to targetPct
      tl.to(
        arcProg,
        {
          pct: targetPct,
          duration: 0.26,
          ease: 'power2.out',
          onUpdate: drawGaugeArc,
        },
        cursor,
      );

      // Creeping camera tension zoom!
      panCameraToTarget(ctx.cameraRig, tl, cursor, baseX, pulseZoom, 0.26, reduced);

      // Physical sphere rock + squash + contracting energy halo pulse
      if (!reduced) {
        tl.to(ballSprite, { rotation: Math.PI * 4 + dirSign * 0.44, duration: 0.09, ease: 'power2.out' }, cursor);
        tl.to(ballWrap, { x: restX + dirSign * 9, duration: 0.09, ease: 'power2.out' }, cursor);
        tl.to(ballWrap.scale, { x: 1.12, y: 0.89, duration: 0.07 }, cursor);

        tl.to(ballSprite, { rotation: Math.PI * 4 - dirSign * 0.3, duration: 0.11, ease: 'sine.inOut' }, cursor + 0.09);
        tl.to(ballWrap, { x: restX - dirSign * 6, duration: 0.11, ease: 'sine.inOut' }, cursor + 0.09);
        tl.to(ballWrap.scale, { x: 0.94, y: 1.07, duration: 0.09 }, cursor + 0.09);

        tl.to(ballSprite, { rotation: Math.PI * 4, duration: 0.14, ease: 'elastic.out(1, 0.5)' }, cursor + 0.2);
        tl.to(ballWrap, { x: restX, duration: 0.14, ease: 'power2.out' }, cursor + 0.2);
        tl.to(ballWrap.scale, { x: 1, y: 1, duration: 0.14 }, cursor + 0.2);
      }

      if (sealRing) {
        tl.to(sealRing, { rotation: (s + 1) * Math.PI * 0.68, duration: 0.34, ease: 'power2.out' }, cursor);
        tl.fromTo(
          sealRing.scale,
          { x: 0.56, y: 0.56 },
          { x: 0.41, y: 0.41, duration: 0.24, ease: 'power2.out' },
          cursor,
        );
      }

      spawnRadialMotes(
        ctx.vfxLayer,
        tl,
        cursor + 0.02,
        restX,
        restY,
        palette.hex,
        Math.max(6, Math.round(10 * particleScale)),
        76,
        true,
        useAddBlend,
      );

      cursor += pulseInterval;
    }

    // Dramatic breath-hold stillness right before verdict!
    const verdictAt = cursor + (reduced ? 0.08 : 0.24);

    // =========================================================================
    // Beat 6A: SUCCESS / LOCKED VERDICT (`caught === true`)
    // =========================================================================
    if (cue.caught) {
      if (!reduced) {
        const strobe = new Graphics();
        strobe.rect(-460, -280, STAGE_W + 920, STAGE_H + 560).fill({ color: 0xfffbeb, alpha: 0.72 });
        if (useAddBlend) strobe.blendMode = 'add';
        strobe.alpha = 0;
        ctx.cinemaLayer.addChild(strobe);
        tl.set(strobe, { alpha: 1 }, verdictAt);
        tl.to(strobe, { alpha: 0, duration: 0.12, ease: 'power2.out' }, verdictAt + 0.03);
      }

      tl.add(() => {
        audio.playSfx('catchSuccess');
        arcProg.color = 0xfacc15;
        arcProg.pct = 100;
        drawGaugeArc();
        renderBitmapPercentRow(
          pctHolder,
          ctx.vfxAtlas.digits,
          ctx.captureAtlas.percentGlyph,
          100,
          72 / 1.48,
          'gold',
        );
      }, verdictAt);

      // Lock ball with celebratory pop + golden 5-star crown burst (`cap_star_burst.png`)!
      tl.to(ballWrap.scale, { x: 1.24, y: 1.24, duration: 0.09, ease: 'back.out(2.2)' }, verdictAt);
      tl.to(ballWrap.scale, { x: 1.04, y: 1.04, duration: 0.14 }, verdictAt + 0.09);

      if (ctx.captureAtlas.starBurst) {
        const stars = new Sprite(ctx.captureAtlas.starBurst);
        stars.anchor.set(0.5, 0.88);
        stars.position.set(restX, restY - 14);
        stars.scale.set(0.18);
        stars.alpha = 0;
        ctx.vfxLayer.addChild(stars);
        tl.set(stars, { alpha: 1 }, verdictAt);
        tl.to(stars.scale, { x: 0.78, y: 0.78, duration: 0.24, ease: 'back.out(2.1)' }, verdictAt);
        tl.to(stars, { y: restY - 26, duration: 0.56, ease: 'power1.out' }, verdictAt + 0.18);
        tl.to(stars, { alpha: 0, duration: 0.28 }, verdictAt + 0.76);
      }

      if (sealRing) {
        tl.to(sealRing.scale, { x: 0.62, y: 0.62, duration: 0.32, ease: 'power2.out' }, verdictAt);
        tl.to(sealRing, { alpha: 0, duration: 0.3 }, verdictAt + 0.32);
      }
      tl.to(arcGfx, { alpha: 0, duration: 0.26 }, verdictAt + 0.34);

      spawnRadialMotes(
        ctx.vfxLayer,
        tl,
        verdictAt,
        restX,
        restY - 12,
        0xfde047,
        Math.max(12, Math.round(26 * particleScale)),
        155,
        false,
        useAddBlend,
      );

      // Crisp `收服成功！` calligraphy banner above stars
      const winStamp = new Text({
        text: `收服成功！`,
        style: new TextStyle({
          fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
          fontSize: 44,
          fontWeight: '900',
          fontStyle: 'italic',
          fill: '#FFE55C',
          stroke: { color: '#5E1A04', width: 9, join: 'round' },
          dropShadow: { color: '#000000', alpha: 0.85, blur: 6, distance: 4 },
        }),
      });
      winStamp.anchor.set(0.5, 0.5);
      winStamp.position.set(restX, restY - 166);
      winStamp.scale.set(0.4);
      winStamp.alpha = 0;
      ctx.popupLayer.addChild(winStamp);
      tl.set(winStamp, { alpha: 1 }, verdictAt + 0.04);
      tl.to(winStamp.scale, { x: 0.78, y: 0.78, duration: 0.2, ease: 'back.out(2.2)' }, verdictAt + 0.04);
      tl.to(pctHolder, { y: restY - 116, alpha: 0, duration: 0.26 }, verdictAt + 0.78);
      tl.to(winStamp, { alpha: 0, duration: 0.24 }, verdictAt + 0.86);

      // Gentle camera settle pull-back before handing to captured celebration overlay
      tl.to(ctx.cameraRig.scale, { x: 1, y: 1, duration: 0.34, ease: 'power2.inOut' }, verdictAt + 0.82);
      tl.to(ctx.cameraRig, { x: STAGE_W / 2, y: STAGE_H / 2, duration: 0.34, ease: 'power2.inOut' }, verdictAt + 0.82);
      tl.to(dim, { alpha: 0, duration: 0.28 }, verdictAt + 0.84);
    }

    // =========================================================================
    // Beat 6B: BREAKOUT / ESCAPE VERDICT (`caught === false`)
    // =========================================================================
    else {
      tl.add(() => {
        audio.playSfx('hitstopBoom');
        arcProg.color = 0xef4444;
        drawGaugeArc();
        renderBitmapPercentRow(
          pctHolder,
          ctx.vfxAtlas.digits,
          ctx.captureAtlas.percentGlyph,
          stepPcts[stepPcts.length - 1] ?? 50,
          64 / 1.48,
          'fail',
        );
      }, verdictAt);
      addShake(ctx.cameraRoot, tl, verdictAt, 14, reduced);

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
        sealRing.tint = 0xef4444;
        tl.to(sealRing.scale, { x: 0.72, y: 0.72, duration: 0.18 }, verdictAt);
        tl.to(sealRing, { alpha: 0, duration: 0.16 }, verdictAt + 0.04);
      }
      tl.to([arcGfx, ballWrap, ballShadow], { alpha: 0, duration: 0.1 }, verdictAt);
      tl.to(pctHolder, { y: restY - 72, alpha: 0, duration: 0.24 }, verdictAt + 0.14);

      spawnRadialMotes(
        ctx.vfxLayer,
        tl,
        verdictAt,
        restX,
        restY,
        0xef4444,
        Math.max(10, Math.round(22 * particleScale)),
        160,
        false,
        useAddBlend,
      );

      // Re-materialize wild sprite explosively right back onto its exact pedestal anchor!
      const rematState = { p: 0.85, time: 0 };
      tl.add(() => {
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
            onUpdate: () => dissolve.setProgress(rematState.p, rematState.time),
            onComplete: () => {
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
