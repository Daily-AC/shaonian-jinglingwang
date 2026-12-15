/**
 * 2014 《少年精灵王》 Continuous Pan-and-Zoom Anime Combat-Feel Engine (V2 1.2).
 *
 * Implements (verified frame-by-frame against original 2014 gameplay video):
 *   1. Single-Camera Continuous Pan & Zoom (`1.0× -> 1.40× -> 1.0×`):
 *        - Light/normal moves stay in wide two-shot with full cross-stage projectile/rush arcs.
 *        - Heavy hits / Crits / Super-Effective / 4 Signature Ultimates perform Attacker
 *          Telegraph -> Visible Cross-Stage Launch -> Continuous Camera Glide & Zoom onto the
 *          real defender's own pedestal (ZERO hard jump-cuts, ZERO duplicate pedestals!) ->
 *          Smooth Pull-Back to wide two-shot.
 *   2. Hand-Painted Bitmap Comic Damage Numerals (`digits/d_0..9, d_minus, d_plus`) with
 *      zoom-compensated crisp scaling, 3× tier hierarchy (`暴击` / `克制` / `普通` / `微弱`),
 *      staggered per-digit overshoot slam, and ZERO explanatory subtitle text in the air.
 *   3. 2D Paper-Sprite Hit-Reaction Four-Piece Suite on the REAL defender sprite:
 *        - 1–2 frame high-contrast Impact Frame on Crits & Signature Ultimates
 *        - True 100% pure-white silhouette flash (`ColorMatrixFilter`) -> crimson hit flash
 *        - Race-free in-place transient `*_hurt.png` pain-pose swap on every hit
 *        - Hit-Stop high-frequency vibration + squash + airborne launch + detached ground shadow
 *   4. Pluggable `SIGNATURE_VFX_REGISTRY` (4 Signature Ultimates: 8-frame sequential
 *      `地狱战车` with 5th-grade Shiny Dark-Purple Hellfire recolor, `熊猫流星拳` Red+Blue
 *      3-hit combo barrage, `夏鲁鲁 · 粒子冲击` full-viewport prismatic beam, and
 *      `草晶兽 · 制裁` botanical judgment rune circle + sky pillar).
 */

import gsap from 'gsap';
import {
  ColorMatrixFilter,
  Container,
  Graphics,
  Sprite,
  Text,
  TextStyle,
  type Texture,
} from 'pixi.js';
import type { V2QualityState } from '../runtime/qualityManager.ts';
import { resolveVfxFamily, type V2BattleAttackCue, type V2ElementVfxFamily } from './battleTypes.ts';

const STAGE_W = 1280;
const STAGE_H = 720;

export interface FighterVisualRef {
  root: Container;
  visualWrap: Container;
  sprite: Sprite;
  shadow: Graphics;
  baseX: number;
  baseY: number;
  baseScaleX: number;
  baseScaleY: number;
  opticalX: number;
  opticalY: number;
  speciesId: string;
  assetPath: string;
  flipX: boolean;
}

export interface V2BattleVfxAtlas {
  fireBurst: Texture | null;
  waterWave: Texture | null;
  leafWhirl: Texture | null;
  lightningBolt: Texture | null;
  iceShards: Texture | null;
  slashArc: Texture | null;
  rockEruption: Texture | null;
  energyFist: Texture | null;
  impactCyanSplash: Texture | null;
  impactGoldBoom: Texture | null;
  arcaneVortex: Texture | null;
  windCyclone: Texture | null;
  buffPillar: Texture | null;
  healPetals: Texture | null;
  groundShock: Texture | null;
  chargeStar: Texture | null;
  chariotFrames: Array<Texture | null>;
  sigPandaFistBlue: Texture | null;
  sigSanctionSigil: Texture | null;
  sigXialuluBeam: Texture | null;
  digits: Record<string, Texture | null>;
}

export interface BattleVfxContext {
  cameraRig: Container;
  cameraRoot: Container;
  cinemaLayer: Container;
  groundVfxLayer: Container;
  afterimageLayer: Container;
  vfxLayer: Container;
  popupLayer: Container;
  calloutLayer: Container;
  atlas: V2BattleVfxAtlas;
  quality: V2QualityState;
  actionTimeline: (vars: gsap.TimelineVars) => gsap.core.Timeline;
  getFighter: (side: 'player' | 'enemy') => FighterVisualRef | null;
  loadHurtTexture: (path: string | null | undefined) => Promise<Texture | null>;
  swapFighterToHurt: (side: 'player' | 'enemy', hurtTex: Texture | null, hurtPath: string | null) => void;
  onImpactApplyHp: () => void;
  onImpactHudShake?: (side: 'player' | 'enemy', heavy: boolean) => void;
}

const FAMILY_COLORS: Record<V2ElementVfxFamily, { core: number; mid: number; glow: number; hex: string }> = {
  fire: { core: 0xfff5c2, mid: 0xff7b1c, glow: 0xd9261c, hex: '#FF7B1C' },
  water: { core: 0xe6fbff, mid: 0x38bdf8, glow: 0x0284c7, hex: '#38BDF8' },
  grass: { core: 0xecfccb, mid: 0x4ade80, glow: 0x15803d, hex: '#4ADE80' },
  electric: { core: 0xffffff, mid: 0xfef08a, glow: 0xeab308, hex: '#FDE047' },
  ice: { core: 0xffffff, mid: 0x67e8f9, glow: 0x0ea5e9, hex: '#67E8F9' },
  earth: { core: 0xfef3c7, mid: 0xd97706, glow: 0x78350f, hex: '#F59E0B' },
  steel: { core: 0xffffff, mid: 0xbae6fd, glow: 0x475569, hex: '#CBD5E1' },
  arcane: { core: 0xf5d0fe, mid: 0xc084fc, glow: 0x6d28d9, hex: '#C084FC' },
  physical: { core: 0xffffff, mid: 0xfde047, glow: 0xf97316, hex: '#FACC15' },
};

const SHINY_PURPLE_FIRE = {
  core: 0xf8d8ff,
  mid: 0xc026d3,
  glow: 0x6b21a8,
  hex: '#D946EF',
};

function createWhiteSilhouetteFilter(): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  f.matrix = [0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0];
  return f;
}

function createHitRedFilter(): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  f.matrix = [1.45, 0, 0, 0, 0.42, 0, 0.35, 0, 0, 0, 0, 0, 0.35, 0, 0, 0, 0, 0, 1, 0];
  return f;
}

function createPurpleHellfireFilter(): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  f.hue(-96, false);
  f.saturate(0.45, true);
  return f;
}

function createDigitTierFilter(mode: 'normal' | 'weak' | 'heal'): ColorMatrixFilter {
  const f = new ColorMatrixFilter();
  if (mode === 'weak') {
    f.hue(96, false);
    f.saturate(0.15, true);
    f.brightness(1.04, true);
  } else if (mode === 'heal') {
    f.hue(102, false);
    f.brightness(1.14, true);
  } else {
    f.saturate(-0.55, false);
    f.brightness(1.18, true);
  }
  return f;
}

function makeSprite(
  tex: Texture | null,
  x: number,
  y: number,
  anchorX = 0.5,
  anchorY = 0.5,
): Sprite | null {
  if (!tex || tex.destroyed) return null;
  const sp = new Sprite(tex);
  sp.anchor.set(anchorX, anchorY);
  sp.position.set(x, y);
  return sp;
}

function addCameraFocus(
  cameraRig: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  focusX: number,
  focusY: number,
  zoom: number,
  duration: number,
  reduced: boolean,
): void {
  if (reduced) return;
  const tx = STAGE_W / 2 + (STAGE_W / 2 - focusX) * (zoom - 1) * 0.72;
  const ty = STAGE_H / 2 + (STAGE_H / 2 - focusY) * (zoom - 1) * 0.48;
  tl.to(cameraRig.scale, { x: zoom, y: zoom, duration, ease: 'power2.out' }, atSec);
  tl.to(cameraRig, { x: tx, y: ty, duration, ease: 'power2.out' }, atSec);
}

function panCameraToDefender(
  cameraRig: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  defender: FighterVisualRef,
  defenderSide: 'player' | 'enemy',
  zoom: number,
  duration: number,
  reduced: boolean,
): void {
  if (reduced) return;
  const targetScreenX = defenderSide === 'player' ? 612 : 668;
  const targetScreenY = 366;
  const focusY = 388;
  const tx = targetScreenX - (defender.baseX - STAGE_W / 2) * zoom;
  const ty = targetScreenY - (focusY - STAGE_H / 2) * zoom;
  tl.to(cameraRig.scale, { x: zoom, y: zoom, duration, ease: 'power2.inOut' }, atSec);
  tl.to(cameraRig, { x: tx, y: ty, duration, ease: 'power2.inOut' }, atSec);
}

function pullCameraBackToWide(
  cameraRig: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  duration: number,
  reduced: boolean,
): void {
  if (reduced) return;
  tl.to(cameraRig.scale, { x: 1, y: 1, duration, ease: 'power2.inOut' }, atSec);
  tl.to(cameraRig, { x: STAGE_W / 2, y: STAGE_H / 2, duration, ease: 'power2.inOut' }, atSec);
}

function addCameraTraumaShake(
  cameraRoot: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  magnitude: number,
  reducedMotion: boolean,
): void {
  if (reducedMotion || magnitude <= 0) return;
  const steps = 9;
  const stepDur = 0.028;
  for (let i = 0; i < steps; i += 1) {
    const decay = Math.pow(1 - i / steps, 1.15);
    const sx = (i % 2 === 0 ? 1 : -1) * magnitude * decay;
    const sy = (i % 3 === 0 ? -0.72 : 0.65) * magnitude * decay;
    tl.to(cameraRoot, { x: sx, y: sy, duration: stepDur, ease: 'none' }, atSec + i * stepDur);
  }
  tl.to(cameraRoot, { x: 0, y: 0, duration: 0.05, ease: 'power2.out' }, atSec + steps * stepDur);
}

function spawnAnimeSpeedlines(
  layer: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  cx: number,
  cy: number,
  color: number,
  duration: number,
  reduced: boolean,
  useAddBlend: boolean,
): void {
  if (reduced) return;
  const lines = new Graphics();
  const rays = 30;
  for (let i = 0; i < rays; i += 1) {
    const angle = (Math.PI * 2 * i) / rays + (i % 2 === 0 ? 0.03 : -0.02);
    const innerR = 215 + (i % 3) * 52;
    const outerR = 920;
    const spread = 0.022 + (i % 2) * 0.015;
    lines
      .poly([
        cx + Math.cos(angle) * innerR,
        cy + Math.sin(angle) * innerR,
        cx + Math.cos(angle - spread) * outerR,
        cy + Math.sin(angle - spread) * outerR,
        cx + Math.cos(angle + spread) * outerR,
        cy + Math.sin(angle + spread) * outerR,
      ])
      .fill({ color: i % 3 === 0 ? 0xffffff : color, alpha: 0.36 });
  }
  if (useAddBlend) lines.blendMode = 'add';
  lines.alpha = 0;
  layer.addChild(lines);

  tl.to(lines, { alpha: 0.94, duration: 0.05, ease: 'power2.out' }, atSec);
  tl.to(lines, { alpha: 0, duration: Math.max(0.18, duration - 0.05), ease: 'power2.in' }, atSec + 0.08);
}

function spawnSkillCallout(
  layer: Container,
  tl: gsap.core.Timeline,
  attackerSide: 'player' | 'enemy',
  skillName: string,
  accentHex: string,
  accentColor: number,
  reduced: boolean,
): void {
  const group = new Container();
  const startX = attackerSide === 'player' ? -220 : STAGE_W + 220;
  const targetX = attackerSide === 'player' ? 355 : STAGE_W - 355;
  const exitX = attackerSide === 'player' ? 465 : STAGE_W - 465;
  group.position.set(reduced ? targetX : startX, 152);
  group.alpha = 0;
  layer.addChild(group);

  const ribbon = new Graphics();
  ribbon
    .poly([-148, -22, 160, -22, 144, 22, -164, 22])
    .fill({ color: 0x120a06, alpha: 0.86 })
    .stroke({ width: 3, color: accentColor, alpha: 0.95 });
  ribbon
    .poly([-152, 16, 146, 16, 142, 21, -156, 21])
    .fill({ color: 0xffe484, alpha: 0.9 });
  group.addChild(ribbon);

  const label = new Text({
    text: `${skillName}！`,
    style: new TextStyle({
      fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
      fontSize: 27,
      fontWeight: '900',
      fontStyle: 'italic',
      fill: '#FFF9E6',
      stroke: { color: '#260E04', width: 6, join: 'round' },
      dropShadow: { color: accentHex, alpha: 0.75, blur: 8, distance: 0 },
    }),
  });
  label.anchor.set(0.5, 0.5);
  group.addChild(label);

  tl.to(group, { x: targetX, alpha: 1, duration: reduced ? 0.06 : 0.13, ease: 'back.out(1.45)' }, 0.01);
  tl.to(group, { x: exitX, alpha: 0, duration: 0.14, ease: 'power2.in' }, 0.34);
}

function spawnPedestalShock(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  atSec: number,
  x: number,
  y: number,
  scaleEnd: number,
  tintColor?: number,
): Sprite | null {
  const shock = makeSprite(ctx.atlas.groundShock, x, y + 6, 0.5, 0.55);
  if (!shock) return null;
  if (tintColor !== undefined) shock.tint = tintColor;
  shock.scale.set(scaleEnd * 0.25);
  shock.alpha = 0;
  ctx.groundVfxLayer.addChild(shock);

  tl.set(shock, { alpha: 0.96 }, atSec);
  tl.to(shock.scale, { x: scaleEnd, y: scaleEnd, duration: 0.24, ease: 'power2.out' }, atSec);
  tl.to(shock, { alpha: 0, duration: 0.22, ease: 'power2.in' }, atSec + 0.1);
  return shock;
}

function spawnAfterimages(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  attacker: FighterVisualRef,
  startAt: number,
  rushDx: number,
  rushDy: number,
  tintColor: number,
  reduced: boolean,
  useAddBlend: boolean,
): void {
  if (reduced) return;
  const fractions = [0.22, 0.52, 0.8];
  fractions.forEach((f, idx) => {
    const ghost = new Sprite(attacker.sprite.texture);
    ghost.anchor.set(attacker.sprite.anchor.x, attacker.sprite.anchor.y);
    ghost.scale.set(attacker.baseScaleX, attacker.baseScaleY);
    ghost.position.set(
      attacker.baseX + rushDx * f,
      attacker.baseY + rushDy * f - Math.sin(f * Math.PI) * 34,
    );
    ghost.tint = tintColor;
    if (useAddBlend) ghost.blendMode = 'add';
    ghost.alpha = 0;
    ctx.afterimageLayer.addChild(ghost);

    const t = startAt + idx * 0.038;
    tl.set(ghost, { alpha: 0.66 - idx * 0.12 }, t);
    tl.to(ghost, { alpha: 0, duration: 0.2, ease: 'power2.out' }, t + 0.02);
  });
}

function spawnEmberParticles(
  layer: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  x: number,
  y: number,
  colors: { core: number; mid: number; glow: number },
  count: number,
  spread: number,
  useAddBlend: boolean,
): void {
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + ((i * 19) % 10) * 0.04;
    const dist = spread * (0.48 + ((i * 37) % 10) / 14);
    const rx = 7 + (i % 4) * 3;
    const ry = 2.6 + (i % 3) * 1.2;
    const p = new Graphics();
    p.ellipse(0, 0, rx, ry).fill({ color: i % 2 === 0 ? colors.core : colors.mid, alpha: 0.96 });
    if (useAddBlend) p.blendMode = 'add';
    p.position.set(x, y);
    p.rotation = angle;
    p.alpha = 0;
    layer.addChild(p);

    tl.set(p, { alpha: 1 }, atSec);
    tl.to(
      p,
      {
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist - 16,
        alpha: 0,
        duration: 0.36 + (i % 3) * 0.05,
        ease: 'power2.out',
      },
      atSec,
    );
    tl.to(p.scale, { x: 0.18, y: 0.18, duration: 0.36, ease: 'power2.in' }, atSec);
  }
}

/**
 * Hand-Painted Bitmap Comic Damage Number Renderer (`battle_07` / `08` / `10` authentic!).
 * ZERO explanatory subtitle text beneath numbers — pure high-impact comic art typography!
 */
function spawnArtDamagePopup(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  atSec: number,
  x: number,
  y: number,
  opts: {
    amount: number;
    sign: '-' | '+';
    isCrit: boolean;
    tag: 'strong' | 'weak' | 'immune' | 'normal';
    statSummary?: string;
    dir: number;
    compactCombo?: boolean;
    cameraZoom?: number;
  },
): void {
  const popupGroup = new Container();
  popupGroup.position.set(x, y);
  popupGroup.alpha = 0;
  ctx.popupLayer.addChild(popupGroup);

  const reduced = ctx.quality.reducedMotionActive;
  // Compensate world-space popup scale when camera is zoomed in so on-screen typography stays 1:1 crisp
  const baseScale = 1 / Math.max(1, opts.cameraZoom ?? 1);

  // Stat-only text callout (status moves with 0 damage & 0 heal)
  if (opts.amount <= 0 && opts.statSummary) {
    const statText = new Text({
      text: opts.statSummary,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: 32,
        fontWeight: '900',
        fontStyle: 'italic',
        fill: '#FFE57A',
        stroke: { color: '#241004', width: 7, join: 'round' },
        dropShadow: { color: '#000000', alpha: 0.8, blur: 5, distance: 3 },
      }),
    });
    statText.anchor.set(0.5, 0.5);
    popupGroup.addChild(statText);
    tl.set(popupGroup, { alpha: 1 }, atSec);
    tl.fromTo(popupGroup.scale, { x: 0.5, y: 0.5 }, { x: 1.08, y: 1.08, duration: 0.15, ease: 'back.out(2.2)' }, atSec);
    tl.to(popupGroup, { y: y - 58, duration: 0.65, ease: 'power1.out' }, atSec + 0.1);
    tl.to(popupGroup, { alpha: 0, duration: 0.22 }, atSec + 0.52);
    return;
  }

  const isHeal = opts.sign === '+';
  const isCrit = !isHeal && opts.isCrit;
  const isStrong = !isHeal && !isCrit && opts.tag === 'strong';
  const isWeak = !isHeal && !isCrit && (opts.tag === 'weak' || opts.tag === 'immune');

  // Target digit display height (3x tier hierarchy!)
  const digitTargetH = opts.compactCombo
    ? 60
    : isCrit
      ? 104
      : isStrong
        ? 86
        : isHeal
          ? 66
          : isWeak
            ? 54
            : 70;

  // 1. Iconic 2014 backdrop splash behind Crit (`vfx_impact_cyan_splash`) & Super-Effective (`vfx_impact_gold_boom`)
  if (!opts.compactCombo) {
    if (isCrit && ctx.atlas.impactCyanSplash) {
      const splash = new Sprite(ctx.atlas.impactCyanSplash);
      splash.anchor.set(0.5, 0.5);
      splash.scale.set(1.48, 1.15);
      splash.position.set(-18, -2);
      popupGroup.addChild(splash);
    } else if (isStrong && ctx.atlas.impactGoldBoom) {
      const splash = new Sprite(ctx.atlas.impactGoldBoom);
      splash.anchor.set(0.5, 0.5);
      splash.scale.set(1.22, 0.96);
      splash.position.set(-10, -2);
      popupGroup.addChild(splash);
    }
  }

  // 2. Assemble horizontal stamp (`暴击` / `克制` / `微弱` / `无效`) + hand-painted bitmap digits (`0-9`, `-`, `+`)
  const row = new Container();
  popupGroup.addChild(row);

  let cursorX = 0;

  // Nested calligraphy stamp matching `battle_07` (`暴击`), `battle_08` (`克制`), `battle_10` (`微弱`)
  if (!isHeal && !opts.compactCombo && (isCrit || isStrong || isWeak)) {
    const stampWrap = new Container();
    const firstChar = isCrit ? '暴' : isStrong ? '克' : opts.tag === 'immune' ? '无' : '微';
    const secondChar = isCrit ? '击' : isStrong ? '制' : opts.tag === 'immune' ? '效' : '弱';
    const stampFill = isCrit
      ? '#FF521B'
      : isStrong
        ? '#FFB319'
        : '#4ADE80';
    const stampStroke = isCrit ? '#140402' : isStrong ? '#260E03' : '#062B19';

    const bigC = new Text({
      text: firstChar,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: isCrit ? 76 : isStrong ? 62 : 44,
        fontWeight: '900',
        fontStyle: 'italic',
        fill: stampFill,
        stroke: { color: stampStroke, width: isCrit ? 11 : 9, join: 'round' },
        dropShadow: { color: '#FFFFFF', alpha: 0.92, blur: 0, distance: 3, angle: Math.PI / 4 },
      }),
    });
    bigC.anchor.set(0, 0.54);
    bigC.position.set(0, -4);
    stampWrap.addChild(bigC);

    const smallC = new Text({
      text: secondChar,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: isCrit ? 52 : isStrong ? 44 : 36,
        fontWeight: '900',
        fontStyle: 'italic',
        fill: isCrit ? '#FFE03D' : isStrong ? '#FFF085' : '#A7F3D0',
        stroke: { color: stampStroke, width: isCrit ? 9 : 7, join: 'round' },
      }),
    });
    smallC.anchor.set(0, 0.45);
    smallC.position.set(bigC.width * 0.84, 10);
    stampWrap.addChild(smallC);

    stampWrap.position.set(cursorX, 0);
    row.addChild(stampWrap);
    cursorX += bigC.width * 0.84 + smallC.width + 6;
  }

  // Hand-painted bitmap digits (`d_minus` / `d_plus` + `d_0..9`)
  const digitStr = `${opts.sign}${Math.max(0, Math.round(opts.amount))}`;
  const digitSprites: Sprite[] = [];
  const glyphScale = digitTargetH / 160;
  const digitFilter = isHeal
    ? createDigitTierFilter('heal')
    : isWeak
      ? createDigitTierFilter('weak')
      : !isCrit && !isStrong
        ? createDigitTierFilter('normal')
        : null;

  // Render the complete value or use text for the entire number. Never
  // show just a sign or a truncated amount while the atlas is streaming.
  const glyphs = Array.from(digitStr, (ch) =>
    ctx.atlas.digits[ch === '-' ? 'minus' : ch === '+' ? 'plus' : ch],
  );
  if (glyphs.every((tex): tex is Texture => !!tex && !tex.destroyed)) {
    glyphs.forEach((tex, i) => {
      const ch = digitStr[i]!;
      const sp = new Sprite(tex);
      sp.anchor.set(0.5, 0.5);
      const drawW = tex.width * glyphScale;
      sp.scale.set(glyphScale);
      sp.position.set(cursorX + drawW / 2, ch === '-' ? 4 : 0);
      if (digitFilter) sp.filters = [digitFilter];
      row.addChild(sp);
      digitSprites.push(sp);
      // Tight comic kerning
      cursorX += drawW * (ch === '-' ? 0.94 : 0.86);
    });
  } else {
    const fallbackNum = new Text({
      text: digitStr,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: Math.round(digitTargetH * 0.72),
        fontWeight: '900',
        fontStyle: 'italic',
        fill: isHeal ? '#4ADE80' : isCrit ? '#FFE03D' : isStrong ? '#FFB319' : isWeak ? '#93C5FD' : '#FFFFFF',
        stroke: { color: '#241004', width: 8, join: 'round' },
        dropShadow: { color: '#000000', alpha: 0.8, blur: 5, distance: 3 },
      }),
    });
    fallbackNum.anchor.set(0, 0.5);
    fallbackNum.position.set(cursorX, 0);
    row.addChild(fallbackNum);
    cursorX += fallbackNum.width;
  }

  // Center the assembled stamp+digits row horizontally around (0, 0)
  row.position.set(-cursorX / 2, 0);

  // 3. Dramatic tier-specific physics animation (Slam-In Overshoot vs. Armor Glance Bounce!)
  tl.set(popupGroup, { alpha: 1 }, atSec);
  if (reduced) {
    popupGroup.scale.set(baseScale);
    tl.to(popupGroup, { alpha: 0, duration: 0.2 }, atSec + 0.58);
    return;
  }

  if (isWeak) {
    // Weak/Immune glancing ricochet bounce off armor!
    popupGroup.scale.set(0.6 * baseScale);
    tl.to(
      popupGroup.scale,
      { x: 1.05 * baseScale, y: 1.05 * baseScale, duration: 0.1, ease: 'back.out(2)' },
      atSec,
    );
    tl.to(
      popupGroup,
      { x: x + opts.dir * 34 * baseScale, y: y - 22 * baseScale, rotation: opts.dir * 0.08, duration: 0.18, ease: 'power2.out' },
      atSec,
    );
    tl.to(
      popupGroup,
      { x: x + opts.dir * 54 * baseScale, y: y + 24 * baseScale, rotation: opts.dir * 0.22, alpha: 0, duration: 0.36, ease: 'power2.in' },
      atSec + 0.22,
    );
  } else {
    // Heavy Slam-In Overshoot (`2.1x -> 0.90x -> 1.06x`) + staggered per-digit pop wave!
    const slamStart = (isCrit ? 2.15 : isStrong ? 1.85 : 1.45) * baseScale;
    popupGroup.scale.set(slamStart);
    tl.to(popupGroup.scale, { x: 0.92 * baseScale, y: 0.92 * baseScale, duration: 0.11, ease: 'power3.in' }, atSec);
    tl.to(popupGroup.scale, { x: 1.06 * baseScale, y: 1.06 * baseScale, duration: 0.09, ease: 'back.out(2.2)' }, atSec + 0.11);
    tl.to(popupGroup.scale, { x: baseScale, y: baseScale, duration: 0.08, ease: 'power2.out' }, atSec + 0.2);

    // Per-digit wave kick
    digitSprites.forEach((ds, idx) => {
      const baseY = ds.y;
      const dt = atSec + idx * 0.022;
      tl.fromTo(ds, { y: baseY - 22 }, { y: baseY, duration: 0.14, ease: 'back.out(2.5)' }, dt);
    });

    // Crit micro-tremor during readable hold
    if (isCrit) {
      for (let m = 0; m < 4; m += 1) {
        tl.to(
          popupGroup,
          { x: x + (m % 2 === 0 ? 4 : -4) * baseScale, duration: 0.03, ease: 'none' },
          atSec + 0.12 + m * 0.03,
        );
      }
      tl.to(popupGroup, { x, duration: 0.04 }, atSec + 0.24);
    }

    const holdEnd = opts.compactCombo ? atSec + 0.32 : isCrit ? atSec + 0.56 : atSec + 0.46;
    tl.to(popupGroup, { y: y - 42 * baseScale, alpha: 0, duration: 0.22, ease: 'power2.in' }, holdEnd);
  }
}

/**
 * 2D Paper-Sprite Hit-Reaction Four-Piece Suite:
 *   1. High-contrast Impact Frame (Crits / Ultimates)
 *   2. True 100% Pure-White Silhouette Flash -> Hit-Red Flash (`ColorMatrixFilter`)
 *   3. Race-free In-Place Transient `*_hurt.png` Pain-Pose Swap on the REAL defender
 *   4. Hit-Stop High-Frequency Vibration + Squash + Airborne Launch + Ground Shadow Detach
 */
function applyHitReaction(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  impactAt: number,
  target: FighterVisualRef,
  defenderSide: 'player' | 'enemy',
  hurtTex: Texture | null,
  hurtPath: string | null | undefined,
  dir: number,
  opts: {
    isCrit: boolean;
    isStrong: boolean;
    isUltimate: boolean;
    isWeak: boolean;
    skipImpactFrame?: boolean;
  },
): void {
  const reduced = ctx.quality.reducedMotionActive;
  const useAddBlend = ctx.quality.tier !== 'low';
  const hitStop = reduced ? 0 : opts.isCrit ? 0.11 : opts.isStrong || opts.isUltimate ? 0.085 : 0.05;
  const shakeMag = opts.isCrit
    ? 16
    : opts.isStrong || opts.isUltimate
      ? 11
      : opts.isWeak
        ? 4
        : 7;

  // 1. High-contrast 2-frame Impact Frame strobe on Crit / Signature Ultimate (overscanned for 1.40× zoom!)
  if (!reduced && !opts.skipImpactFrame && (opts.isCrit || opts.isUltimate)) {
    const strobe = new Graphics();
    strobe
      .rect(-420, -260, STAGE_W + 840, STAGE_H + 520)
      .fill({ color: opts.isCrit ? 0xe0f8ff : 0xffffff, alpha: 0.72 });
    if (useAddBlend) strobe.blendMode = 'add';
    strobe.alpha = 0;
    ctx.cinemaLayer.addChild(strobe);
    tl.set(strobe, { alpha: 1 }, impactAt);
    tl.to(strobe, { alpha: 0, duration: 0.065, ease: 'power2.out' }, impactAt + 0.032);
  }

  // 2. True 100% Pure-White Silhouette Flash -> Crimson Hit Flash + Instant Hurt-Pose Swap
  // Flash on the wrapper so clearing it preserves the sprite's permanent shiny palette.
  const whiteFilter = createWhiteSilhouetteFilter();
  const redFilter = createHitRedFilter();
  tl.add(() => {
    ctx.swapFighterToHurt(defenderSide, hurtTex, hurtPath ?? null);
    target.visualWrap.filters = [whiteFilter];
  }, impactAt);
  tl.add(() => {
    target.visualWrap.filters = [redFilter];
  }, impactAt + 0.045);
  tl.add(() => {
    target.visualWrap.filters = [];
  }, impactAt + 0.105);

  // 3. Camera trauma shake
  addCameraTraumaShake(ctx.cameraRoot, tl, impactAt, shakeMag, reduced);

  if (reduced) return;

  // 4. Hit-Stop High-Frequency Vibration (`±7px` micro-shake while squashed!)
  //    Tween `visualWrap.scale` (neutral 1,1) so `swapToHurt()` texture aspect changes never distort!
  const vibSteps = opts.isCrit ? 4 : 3;
  const vibDur = Math.max(0.018, hitStop / vibSteps);
  tl.to(
    target.visualWrap.scale,
    { x: 0.84, y: 1.15, duration: 0.03, ease: 'power2.out' },
    impactAt,
  );
  for (let v = 0; v < vibSteps; v += 1) {
    tl.to(
      target.visualWrap,
      { x: (v % 2 === 0 ? 1 : -1) * (opts.isCrit ? 9 : 6), duration: vibDur, ease: 'none' },
      impactAt + v * vibDur,
    );
  }

  // 5. Airborne Launch + Ground Shadow Detach (shadow stays on pedestal & shrinks while sprite flies!)
  const launchAt = impactAt + hitStop;
  const kbDist = opts.isCrit ? 76 : opts.isStrong || opts.isUltimate ? 58 : opts.isWeak ? 18 : 38;
  const kbLift = opts.isCrit ? -66 : opts.isStrong || opts.isUltimate ? -46 : opts.isWeak ? -8 : -26;
  const tilt = opts.isWeak ? dir * 0.04 : dir * (opts.isCrit ? 0.18 : 0.13);

  tl.to(
    target.visualWrap,
    { x: dir * kbDist, y: kbLift, rotation: tilt, duration: 0.12, ease: 'power2.out' },
    launchAt,
  );
  tl.to(
    target.shadow.scale,
    { x: opts.isWeak ? 0.92 : 0.56, y: opts.isWeak ? 0.92 : 0.56, duration: 0.12, ease: 'power2.out' },
    launchAt,
  );
  tl.to(target.shadow, { alpha: opts.isWeak ? 0.4 : 0.18, duration: 0.12 }, launchAt);

  // Slam back onto pedestal with landing squash + dust puff!
  const landAt = launchAt + 0.12;
  tl.to(
    target.visualWrap,
    { x: 0, y: 0, rotation: 0, duration: 0.24, ease: 'power2.in' },
    landAt,
  );
  tl.to(target.shadow.scale, { x: 1, y: 1, duration: 0.22, ease: 'power2.in' }, landAt);
  tl.to(target.shadow, { alpha: 0.46, duration: 0.22 }, landAt);
  tl.to(
    target.visualWrap.scale,
    { x: 1.13, y: 0.86, duration: 0.06, ease: 'power2.out' },
    landAt + 0.21,
  );
  tl.to(
    target.visualWrap.scale,
    { x: 1, y: 1, duration: 0.16, ease: 'elastic.out(1, 0.55)' },
    landAt + 0.27,
  );

  if (!opts.isWeak) {
    spawnPedestalShock(ctx, tl, landAt + 0.2, target.baseX, target.baseY, 0.95);
  }
}

/** Play our 8-frame sequential `地狱战车` animation strip cleanly at `(x, y)` */
function spawnChariot8FrameBurst(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  startAt: number,
  x: number,
  y: number,
  scaleMult: number,
  isShinyPurple: boolean,
  startFrame = 0,
  endFrame = 7,
  frameDur = 0.062,
): Sprite | null {
  const frames = ctx.atlas.chariotFrames;
  const firstTex = frames[startFrame];
  if (!firstTex) return null;

  const animSprite = new Sprite(firstTex);
  animSprite.anchor.set(0.5, 0.5);
  animSprite.position.set(x, y);
  animSprite.scale.set(scaleMult);
  animSprite.alpha = 0;
  if (isShinyPurple) {
    animSprite.filters = [createPurpleHellfireFilter()];
  }
  ctx.vfxLayer.addChild(animSprite);

  tl.set(animSprite, { alpha: 1 }, startAt);
  for (let f = startFrame; f <= endFrame; f += 1) {
    const tex = frames[f];
    if (!tex) continue;
    const t = startAt + (f - startFrame) * frameDur;
    tl.add(() => {
      if (!animSprite.destroyed) animSprite.texture = tex;
    }, t);
  }
  const totalDur = (endFrame - startFrame + 1) * frameDur;
  tl.to(animSprite, { alpha: 0, duration: 0.1 }, startAt + Math.max(0.05, totalDur - 0.06));
  return animSprite;
}

function clearAllVfxLayers(ctx: BattleVfxContext): void {
  const layers = [
    ctx.cinemaLayer,
    ctx.groundVfxLayer,
    ctx.afterimageLayer,
    ctx.vfxLayer,
    ctx.popupLayer,
    ctx.calloutLayer,
  ];
  for (const layer of layers) {
    for (const child of layer.children) {
      gsap.killTweensOf([child, child.scale]);
    }
    layer.removeChildren();
  }
}

/** Signature Ultimate Registry (pluggable per `skill.id`) */
type SignatureUltimateKind = 'hell_chariot' | 'panda_combo' | 'xialulu_beam' | 'sanction_sigil';

const SIGNATURE_VFX_REGISTRY: Readonly<Record<string, SignatureUltimateKind>> = {
  diyu_zhanche: 'hell_chariot',
  fentian_lieyan: 'hell_chariot',
  baolie_nuyan: 'hell_chariot',
  geshan_daniu: 'panda_combo',
  xinghong_baofu: 'panda_combo',
  qiankun_po: 'panda_combo',
  zhongquan_yushang: 'panda_combo',
  shanggou_quan: 'panda_combo',
  lizi_chongji: 'xialulu_beam',
  fengbao_qinxi: 'xialulu_beam',
  zhicai: 'sanction_sigil',
  ziran_laolong: 'sanction_sigil',
};

/**
 * Play full 2014 《少年精灵王》 combat choreography:
 *   - Status/Heal/Weather stays in wide two-shot.
 *   - Offensive Attacks perform Attacker Wind-Up -> Solo Hit-Cut Stage (1.46× centered
 *     defender!) -> Signature/Elemental full-stage VFX -> 2D Hit-Reaction Four-Piece Suite
 *     -> Hand-Painted Bitmap Comic Damage Numerals -> Snap back to wide two-shot.
 */
export async function playBattleAttackChoreography(
  ctx: BattleVfxContext,
  cue: V2BattleAttackCue,
): Promise<void> {
  const attacker = ctx.getFighter(cue.attackerSide);
  const defender = ctx.getFighter(cue.defenderSide);
  if (!attacker || !defender) {
    ctx.onImpactApplyHp();
    return;
  }

  const family = resolveVfxFamily(cue.skill.type);
  const isShinyPurpleFire = family === 'fire' && Boolean(cue.attackerIsShiny);
  const colors = isShinyPurpleFire ? SHINY_PURPLE_FIRE : FAMILY_COLORS[family];
  const reduced = ctx.quality.reducedMotionActive;
  const particleScale = ctx.quality.particleDensity;
  const useAddBlend = ctx.quality.tier !== 'low';
  const dir = cue.attackerSide === 'player' ? 1 : -1;
  const isUltimate = cue.skill.power >= 100 || Boolean(SIGNATURE_VFX_REGISTRY[cue.skill.id]);

  // Preload defender's transient `*_hurt.png` pain-pose texture cleanly before timeline starts
  const hurtTex = cue.damage > 0 ? await ctx.loadHurtTexture(cue.defenderHurtAssetPath) : null;

  // =========================================================================
  // Branch A: Status / Heal / Stat-Buff / Weather (Stays in Wide Two-Shot)
  // =========================================================================
  if (cue.skill.category === '变化' && cue.damage <= 0) {
    const targetsSelf =
      cue.healAmount > 0 ||
      Boolean(cue.skill.weather) ||
      Boolean(cue.skill.shield) ||
      Boolean(cue.skill.cleanseSelf) ||
      Boolean(cue.skill.statChanges?.some((c) => c.target === 'self'));
    const target = targetsSelf ? attacker : defender;

    await new Promise<void>((resolve) => {
      const tl = ctx.actionTimeline({
        onComplete: () => {
          clearAllVfxLayers(ctx);
          ctx.cameraRig.scale.set(1);
          ctx.cameraRig.position.set(STAGE_W / 2, STAGE_H / 2);
          ctx.cameraRoot.position.set(0, 0);
          attacker.visualWrap.position.set(0, 0);
          attacker.visualWrap.rotation = 0;
          resolve();
        },
      });

      const dim = new Graphics();
      dim.rect(-420, -260, STAGE_W + 840, STAGE_H + 520).fill({ color: 0x050914, alpha: 1 });
      dim.alpha = 0;
      ctx.cinemaLayer.addChild(dim);
      tl.to(dim, { alpha: 0.34, duration: 0.14 }, 0);
      tl.to(dim, { alpha: 0, duration: 0.24 }, 0.72);

      spawnSkillCallout(ctx.calloutLayer, tl, cue.attackerSide, cue.skill.name, colors.hex, colors.mid, reduced);
      addCameraFocus(ctx.cameraRig, tl, 0, target.opticalX, target.opticalY, 1.1, 0.22, reduced);

      if (cue.skill.weather) {
        const sunTint = cue.skill.weather === 'sunny' ? 0xffc83b : cue.skill.weather === 'snow' ? 0x7dd3fc : colors.mid;
        const flood = new Graphics();
        flood.rect(-420, -260, STAGE_W + 840, STAGE_H + 520).fill({ color: sunTint, alpha: 0.24 });
        if (useAddBlend) flood.blendMode = 'add';
        flood.alpha = 0;
        ctx.cinemaLayer.addChild(flood);
        tl.to(flood, { alpha: 1, duration: 0.24 }, 0.14);
        tl.to(flood, { alpha: 0, duration: 0.42 }, 0.56);

        const star = makeSprite(ctx.atlas.chargeStar, STAGE_W / 2, 232, 0.5, 0.5);
        if (star) {
          star.tint = sunTint;
          star.scale.set(0.18);
          star.alpha = 0;
          if (useAddBlend) star.blendMode = 'add';
          ctx.vfxLayer.addChild(star);
          tl.to(star, { alpha: 0.78, rotation: Math.PI * 0.65, duration: 0.3, ease: 'power2.out' }, 0.12);
          tl.to(star.scale, { x: 0.72, y: 0.72, duration: 0.3, ease: 'back.out(1.4)' }, 0.12);
          tl.to(star, { alpha: 0, duration: 0.28, ease: 'power2.in' }, 0.5);
        }
      }

      spawnPedestalShock(ctx, tl, 0.12, target.baseX, target.baseY, 0.92, colors.mid);

      const auraTex = cue.healAmount > 0 ? ctx.atlas.healPetals : ctx.atlas.buffPillar;
      const aura = makeSprite(auraTex, target.baseX, target.baseY + 8, 0.5, 0.92);
      if (aura) {
        if (cue.healAmount <= 0 && !targetsSelf) aura.tint = 0xe879f9;
        else if (cue.healAmount <= 0 && isShinyPurpleFire) aura.tint = 0xd946ef;
        else if (cue.healAmount <= 0 && family === 'fire') aura.tint = 0xffb347;
        aura.scale.set(0.55, 0.2);
        aura.alpha = 0;
        ctx.vfxLayer.addChild(aura);
        tl.to(aura, { alpha: 0.96, duration: 0.14 }, 0.12);
        tl.to(aura.scale, { x: 1.05, y: 1.08, duration: 0.34, ease: 'back.out(1.4)' }, 0.12);
        tl.to(aura, { y: target.baseY - 18, alpha: 0, duration: 0.32, ease: 'power2.in' }, 0.54);
      }

      spawnEmberParticles(
        ctx.vfxLayer,
        tl,
        0.18,
        target.opticalX,
        target.opticalY,
        cue.healAmount > 0 ? FAMILY_COLORS.grass : colors,
        Math.max(5, Math.round(12 * particleScale)),
        95,
        useAddBlend,
      );

      tl.add(() => ctx.onImpactApplyHp(), 0.28);
      spawnArtDamagePopup(ctx, tl, 0.26, target.opticalX, target.opticalY - 24, {
        amount: cue.healAmount,
        sign: '+',
        isCrit: false,
        tag: 'normal',
        statSummary: cue.statDeltaSummary,
        dir,
      });

      tl.to(ctx.cameraRig.scale, { x: 1, y: 1, duration: 0.24, ease: 'power2.inOut' }, 0.68);
      tl.to(ctx.cameraRig, { x: STAGE_W / 2, y: STAGE_H / 2, duration: 0.24, ease: 'power2.inOut' }, 0.68);
    });
    return;
  }

  // =========================================================================
  // Branch B: Offensive Attack — Authentic 2014 Single-Camera Cinematography
  //   - Light/normal moves stay in wide two-shot with full cross-stage arcs.
  //   - Heavy/Crit/Strong/Signature Ultimates pan & zoom smoothly (`1.0× -> 1.40× -> 1.0×`)
  //     along the live projectile/rush trajectory straight onto the REAL defender!
  // =========================================================================
  const signature = SIGNATURE_VFX_REGISTRY[cue.skill.id] ?? null;
  const usePanZoomCloseUp =
    Boolean(signature) ||
    cue.isCrit ||
    cue.effectivenessTag === 'strong' ||
    cue.skill.power >= 90;
  const activeZoom = usePanZoomCloseUp && !reduced ? 1.4 : 1;
  const heavyHudHit =
    cue.isCrit ||
    cue.effectivenessTag === 'strong' ||
    (cue.defenderMaxHp ? cue.damage / Math.max(1, cue.defenderMaxHp) >= 0.3 : false);

  await new Promise<void>((resolve) => {
    const tl = ctx.actionTimeline({
      onComplete: () => {
        clearAllVfxLayers(ctx);
        ctx.cameraRig.scale.set(1);
        ctx.cameraRig.position.set(STAGE_W / 2, STAGE_H / 2);
        ctx.cameraRoot.position.set(0, 0);
        attacker.visualWrap.position.set(0, 0);
        attacker.visualWrap.rotation = 0;
        attacker.visualWrap.scale.set(1, 1);
        attacker.sprite.scale.set(attacker.baseScaleX, attacker.baseScaleY);
        defender.visualWrap.position.set(0, 0);
        defender.visualWrap.rotation = 0;
        defender.visualWrap.scale.set(1, 1);
        defender.visualWrap.filters = [];
        defender.sprite.scale.set(defender.baseScaleX, defender.baseScaleY);
        defender.shadow.scale.set(1, 1);
        defender.shadow.alpha = 0.46;
        resolve();
      },
    });

    const ax = attacker.opticalX;
    const ay = attacker.opticalY;
    const dx = defender.opticalX;
    const dy = defender.opticalY;
    const dbX = defender.baseX;
    const dbY = defender.baseY;

    // ---- Beat 1 (0.00s -> 0.24s): Wide Two-Shot Attacker Telegraph & Charge ----
    const dim = new Graphics();
    dim.rect(-420, -260, STAGE_W + 840, STAGE_H + 520).fill({ color: 0x050914, alpha: 1 });
    dim.alpha = 0;
    ctx.cinemaLayer.addChild(dim);
    const dimPeak = usePanZoomCloseUp
      ? isUltimate || family === 'electric' || cue.isCrit
        ? 0.48
        : 0.36
      : 0.24;
    tl.to(dim, { alpha: dimPeak, duration: 0.12, ease: 'power2.out' }, 0);

    spawnSkillCallout(ctx.calloutLayer, tl, cue.attackerSide, cue.skill.name, colors.hex, colors.mid, reduced);
    addCameraFocus(ctx.cameraRig, tl, 0, ax, ay, usePanZoomCloseUp ? 1.1 : 1.04, 0.16, reduced);

    if (!reduced) {
      tl.to(attacker.visualWrap, { x: -dir * 26, y: 6, duration: 0.13, ease: 'power2.out' }, 0.02);
      tl.to(attacker.visualWrap.scale, { x: 1.09, y: 0.89, duration: 0.13, ease: 'power2.out' }, 0.02);
    }
    spawnPedestalShock(ctx, tl, 0.04, attacker.baseX, attacker.baseY, 0.72, colors.mid);

    const chargeGlint = makeSprite(ctx.atlas.chargeStar, ax, ay, 0.5, 0.5);
    if (chargeGlint) {
      chargeGlint.tint = colors.core;
      chargeGlint.scale.set(0.14);
      chargeGlint.alpha = 0;
      if (useAddBlend) chargeGlint.blendMode = 'add';
      ctx.vfxLayer.addChild(chargeGlint);
      tl.to(chargeGlint, { alpha: 0.95, rotation: dir * Math.PI * 0.45, duration: 0.16 }, 0.02);
      tl.to(chargeGlint.scale, { x: 0.82, y: 0.82, duration: 0.16, ease: 'back.out(2)' }, 0.02);
      tl.to(chargeGlint, { alpha: 0, duration: 0.09 }, 0.2);
    }

    // Attacker forward cast / lunge motion + smooth return to its own pedestal while impact plays
    const lungeX =
      signature === 'hell_chariot' || signature === 'panda_combo' || cue.skill.category === '物理'
        ? dir * 168
        : dir * 40;
    const lungeY = cue.skill.category === '物理' ? -16 : -6;
    if (!reduced) {
      if (signature === 'hell_chariot' || signature === 'panda_combo' || cue.skill.category === '物理') {
        spawnAfterimages(ctx, tl, attacker, 0.18, lungeX, lungeY, colors.mid, reduced, useAddBlend);
      }
      tl.to(attacker.visualWrap, { x: lungeX, y: lungeY, duration: 0.15, ease: 'power3.in' }, 0.17);
      tl.to(attacker.visualWrap.scale, { x: 0.93, y: 1.08, duration: 0.12, ease: 'power2.out' }, 0.17);
      // Smoothly return attacker to pedestal before wide pull-back completes
      tl.to(attacker.visualWrap, { x: 0, y: 0, duration: 0.26, ease: 'power2.out' }, 0.56);
      tl.to(attacker.visualWrap.scale, { x: 1, y: 1, duration: 0.22, ease: 'power2.out' }, 0.56);
    }

    let pullBackAt: number;

    // -----------------------------------------------------------------------
    // Signature Ultimate #1: 8-Frame Sequential `地狱战车` (+ Shiny Purple Hellfire!)
    //   Ignites around attacker -> rockets across entire arena as camera glides `1.10× -> 1.40×`
    //   -> detonates frames 3..7 directly on real defender!
    // -----------------------------------------------------------------------
    if (signature === 'hell_chariot') {
      const impactAt = 0.48;
      // Ignite spiral frames 0..2 right on attacker
      spawnChariot8FrameBurst(ctx, tl, 0.04, ax, ay, 0.88, isShinyPurpleFire, 0, 2, 0.068);

      // Continuous cross-stage blazing flame wheel (`ax -> dx`) tracked smoothly by camera!
      const wheel = makeSprite(ctx.atlas.chariotFrames[2] ?? ctx.atlas.fireBurst, ax, ay, 0.5, 0.5);
      if (wheel) {
        wheel.scale.set(0.92);
        wheel.alpha = 0;
        if (isShinyPurpleFire) wheel.filters = [createPurpleHellfireFilter()];
        ctx.vfxLayer.addChild(wheel);
        tl.set(wheel, { alpha: 1 }, 0.22);
        tl.to(
          wheel,
          { x: dx, y: dy, rotation: dir * Math.PI * 2.1, duration: 0.26, ease: 'power2.in' },
          0.22,
        );
        tl.to(wheel.scale, { x: 1.18, y: 1.18, duration: 0.24, ease: 'power1.in' }, 0.22);
        tl.to(wheel, { alpha: 0, duration: 0.04 }, impactAt);
      }

      // Smooth continuous camera pan & zoom along the chariot trajectory!
      panCameraToDefender(ctx.cameraRig, tl, 0.22, defender, cue.defenderSide, activeZoom, 0.25, reduced);

      // Colossal 5-frame nuclear inferno detonation sequence (Frames 3..7) right on real defender
      spawnChariot8FrameBurst(ctx, tl, impactAt, dx, dy - 12, 1.56, isShinyPurpleFire, 3, 7, 0.086);
      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, impactAt - 0.02, dx, dy, colors.mid, 0.48, reduced, useAddBlend);
      spawnPedestalShock(ctx, tl, impactAt, dbX, dbY, 1.14, colors.mid);
      spawnEmberParticles(ctx.vfxLayer, tl, impactAt, dx, dy, colors, Math.max(10, Math.round(28 * particleScale)), 180, useAddBlend);

      tl.add(() => {
        ctx.onImpactApplyHp();
        ctx.onImpactHudShake?.(cue.defenderSide, true);
      }, impactAt);

      applyHitReaction(ctx, tl, impactAt, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, dir, {
        isCrit: cue.isCrit,
        isStrong: cue.effectivenessTag === 'strong',
        isUltimate: true,
        isWeak: cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune',
      });

      spawnArtDamagePopup(ctx, tl, impactAt + 0.03, dx, dy - 78, {
        amount: cue.damage,
        sign: '-',
        isCrit: cue.isCrit,
        tag: cue.effectivenessTag,
        dir,
        cameraZoom: activeZoom,
      });
      pullBackAt = impactAt + 0.72;
    }

    // -----------------------------------------------------------------------
    // Signature Ultimate #2: `蛮斗熊猫` Red + Blue Dual Meteor Fist 3-Hit Combo (`battle_26`!)
    //   Opening fiery fist rockets from attacker -> defender as camera glides `1.10× -> 1.40×`
    //   -> 3 rapid alternating punches + Twin Red/Blue Cross Smash Finisher!
    // -----------------------------------------------------------------------
    else if (signature === 'panda_combo') {
      const hit1 = 0.44;
      const hit2 = 0.64;
      const hit3 = 0.86;
      const dmg1 = Math.max(1, Math.round(cue.damage * 0.26));
      const dmg2 = Math.max(1, Math.round(cue.damage * 0.28));
      const dmg3 = Math.max(1, cue.damage - dmg1 - dmg2);

      // Punch 1: Cross-stage Crimson Meteor Fist (`ax -> dx`) guiding the camera straight in!
      const fistRed = makeSprite(ctx.atlas.energyFist, ax + dir * 40, ay - 12, 0.62, 0.5);
      if (fistRed) {
        fistRed.scale.set(dir * 0.72, 0.72);
        fistRed.alpha = 0;
        ctx.vfxLayer.addChild(fistRed);
        tl.set(fistRed, { alpha: 1 }, 0.2);
        tl.to(fistRed, { x: dx - dir * 18, y: dy - 8, duration: 0.24, ease: 'power2.in' }, 0.2);
        tl.to(fistRed.scale, { x: dir * 0.98, y: 0.98, duration: 0.14 }, hit1 - 0.04);
        tl.to(fistRed, { alpha: 0, duration: 0.14 }, hit1 + 0.08);
      }

      panCameraToDefender(ctx.cameraRig, tl, 0.2, defender, cue.defenderSide, activeZoom, 0.24, reduced);

      applyHitReaction(ctx, tl, hit1, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, dir, {
        isCrit: false,
        isStrong: false,
        isUltimate: false,
        isWeak: false,
        skipImpactFrame: true,
      });
      spawnArtDamagePopup(ctx, tl, hit1 + 0.02, dx - 68, dy - 64, {
        amount: dmg1,
        sign: '-',
        isCrit: false,
        tag: 'normal',
        dir: 1,
        compactCombo: true,
        cameraZoom: activeZoom,
      });

      // Punch 2: Electric Cyan-Blue Fist from Opposite Side
      const fistBlue = makeSprite(ctx.atlas.sigPandaFistBlue, dx + dir * 240, dy + 8, 0.62, 0.5);
      if (fistBlue) {
        fistBlue.scale.set(-dir * 0.72, 0.72);
        fistBlue.alpha = 0;
        ctx.vfxLayer.addChild(fistBlue);
        tl.set(fistBlue, { alpha: 1 }, hit2 - 0.09);
        tl.to(fistBlue, { x: dx + dir * 18, y: dy + 4, duration: 0.09, ease: 'power3.in' }, hit2 - 0.09);
        tl.to(fistBlue.scale, { x: -dir * 0.98, y: 0.98, duration: 0.1 }, hit2);
        tl.to(fistBlue, { alpha: 0, duration: 0.14 }, hit2 + 0.08);
      }
      applyHitReaction(ctx, tl, hit2, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, -dir, {
        isCrit: false,
        isStrong: false,
        isUltimate: false,
        isWeak: false,
        skipImpactFrame: true,
      });
      spawnArtDamagePopup(ctx, tl, hit2 + 0.02, dx + 72, dy - 56, {
        amount: dmg2,
        sign: '-',
        isCrit: false,
        tag: 'normal',
        dir: -1,
        compactCombo: true,
        cameraZoom: activeZoom,
      });

      // Punch 3: TWIN RED + BLUE CROSS SMASH FINISHER!
      const finR = makeSprite(ctx.atlas.energyFist, dx - 260, dy, 0.62, 0.5);
      const finB = makeSprite(ctx.atlas.sigPandaFistBlue, dx + 260, dy, 0.62, 0.5);
      if (finR && finB) {
        finR.scale.set(0.96);
        finB.scale.set(-0.96, 0.96);
        finR.alpha = 0;
        finB.alpha = 0;
        ctx.vfxLayer.addChild(finR, finB);
        tl.set([finR, finB], { alpha: 1 }, hit3 - 0.09);
        tl.to(finR, { x: dx - 20, duration: 0.09, ease: 'power3.in' }, hit3 - 0.09);
        tl.to(finB, { x: dx + 20, duration: 0.09, ease: 'power3.in' }, hit3 - 0.09);
        tl.to([finR, finB], { alpha: 0, duration: 0.24 }, hit3 + 0.24);
      }
      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, hit3 - 0.02, dx, dy, 0xf97316, 0.48, reduced, useAddBlend);
      spawnPedestalShock(ctx, tl, hit3, dbX, dbY, 1.16, 0xf97316);
      spawnEmberParticles(ctx.vfxLayer, tl, hit3, dx, dy, colors, Math.max(10, Math.round(24 * particleScale)), 165, useAddBlend);

      tl.add(() => {
        ctx.onImpactApplyHp();
        ctx.onImpactHudShake?.(cue.defenderSide, true);
      }, hit3);

      applyHitReaction(ctx, tl, hit3, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, dir, {
        isCrit: cue.isCrit,
        isStrong: cue.effectivenessTag === 'strong',
        isUltimate: true,
        isWeak: cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune',
      });

      spawnArtDamagePopup(ctx, tl, hit3 + 0.03, dx, dy - 76, {
        amount: dmg3,
        sign: '-',
        isCrit: cue.isCrit,
        tag: cue.effectivenessTag,
        dir,
        cameraZoom: activeZoom,
      });
      pullBackAt = hit3 + 0.68;
    }

    // -----------------------------------------------------------------------
    // Signature Ultimate #3: `夏鲁鲁 · 粒子冲击` Full-Viewport Sweeping Beam (`battle_09`!)
    //   Leading beam lance fires from attacker -> defender as camera tracks down the torrent!
    // -----------------------------------------------------------------------
    else if (signature === 'xialulu_beam') {
      const impactAt = 0.44;
      // Leading energy bolt flying cleanly across arena from attacker into defender
      const leadBolt = makeSprite(ctx.atlas.sigXialuluBeam, ax + dir * 48, ay, 0.5, 0.5);
      if (leadBolt) {
        leadBolt.scale.set(dir * 0.48, 0.26);
        leadBolt.alpha = 0;
        ctx.vfxLayer.addChild(leadBolt);
        tl.set(leadBolt, { alpha: 0.96 }, 0.18);
        tl.to(leadBolt, { x: dx, y: dy, duration: 0.24, ease: 'power2.in' }, 0.18);
        tl.to(leadBolt, { alpha: 0, duration: 0.05 }, impactAt);
      }

      panCameraToDefender(ctx.cameraRig, tl, 0.2, defender, cue.defenderSide, activeZoom, 0.24, reduced);

      // Full-screen sweeping prismatic beam centered over defender (`STAGE_W * 1.18 / activeZoom` fills 1280px!)
      const beam = makeSprite(ctx.atlas.sigXialuluBeam, dx, dy - 4, 0.5, 0.5);
      if (beam) {
        const stretchX = (STAGE_W * 1.18) / Math.max(1, beam.texture.width * activeZoom);
        const peakY = 1.48 / activeZoom;
        beam.scale.set(dir * stretchX, 0.12);
        beam.alpha = 0;
        ctx.vfxLayer.addChild(beam);
        tl.set(beam, { alpha: 1 }, impactAt - 0.04);
        tl.to(beam.scale, { y: peakY, duration: 0.1, ease: 'back.out(1.6)' }, impactAt - 0.04);
        tl.to(beam.scale, { y: peakY * 0.82, duration: 0.1 }, impactAt + 0.08);
        tl.to(beam.scale, { y: peakY * 0.98, duration: 0.1 }, impactAt + 0.18);
        tl.to(beam.scale, { y: peakY * 0.86, duration: 0.12 }, impactAt + 0.28);
        tl.to(beam.scale, { y: 0.08, duration: 0.18, ease: 'power2.in' }, impactAt + 0.4);
        tl.to(beam, { alpha: 0, duration: 0.16 }, impactAt + 0.42);
      }

      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, impactAt - 0.02, dx, dy, 0x38bdf8, 0.52, reduced, useAddBlend);
      spawnPedestalShock(ctx, tl, impactAt, dbX, dbY, 1.16, 0x38bdf8);
      spawnEmberParticles(ctx.vfxLayer, tl, impactAt, dx, dy, FAMILY_COLORS.ice, Math.max(10, Math.round(26 * particleScale)), 185, useAddBlend);

      tl.add(() => {
        ctx.onImpactApplyHp();
        ctx.onImpactHudShake?.(cue.defenderSide, true);
      }, impactAt);

      applyHitReaction(ctx, tl, impactAt, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, dir, {
        isCrit: cue.isCrit,
        isStrong: cue.effectivenessTag === 'strong',
        isUltimate: true,
        isWeak: cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune',
      });

      spawnArtDamagePopup(ctx, tl, impactAt + 0.04, dx, dy - 82, {
        amount: cue.damage,
        sign: '-',
        isCrit: cue.isCrit,
        tag: cue.effectivenessTag,
        dir,
        cameraZoom: activeZoom,
      });
      pullBackAt = impactAt + 0.74;
    }

    // -----------------------------------------------------------------------
    // Signature Ultimate #4: `草晶兽 · 制裁` Botanical Judgment Magic Circle + Sky Pillar!
    //   Emerald leaf-vortex arcs from attacker -> defender's real pedestal as camera glides in
    //   -> 3/4 judgment magic circle opens directly ON defender's pedestal -> sky pillar erupts!
    // -----------------------------------------------------------------------
    else if (signature === 'sanction_sigil') {
      const impactAt = 0.5;

      // Cross-stage emerald seed-vortex guiding the camera onto defender's pedestal
      const seed = makeSprite(ctx.atlas.leafWhirl, ax, ay, 0.5, 0.5);
      if (seed) {
        seed.scale.set(0.42);
        seed.alpha = 0;
        ctx.vfxLayer.addChild(seed);
        tl.set(seed, { alpha: 0.96 }, 0.16);
        tl.to(seed, { x: dbX, y: dbY - 24, rotation: dir * Math.PI * 2.2, duration: 0.24, ease: 'power2.in' }, 0.16);
        tl.to(seed, { alpha: 0, duration: 0.08 }, 0.38);
      }

      panCameraToDefender(ctx.cameraRig, tl, 0.2, defender, cue.defenderSide, activeZoom, 0.24, reduced);

      // Glowing 3/4 perspective magic circle locks onto defender's REAL pedestal under its feet!
      const sigil = makeSprite(ctx.atlas.sigSanctionSigil, dbX, dbY + 8, 0.5, 0.55);
      if (sigil) {
        sigil.scale.set(0.2);
        sigil.alpha = 0;
        ctx.groundVfxLayer.addChild(sigil);
        tl.to(sigil, { alpha: 1, duration: 0.1 }, 0.36);
        tl.to(sigil.scale, { x: 0.92, y: 0.92, duration: 0.18, ease: 'back.out(1.6)' }, 0.36);
        tl.to(sigil, { alpha: 0, duration: 0.28, ease: 'power2.in' }, impactAt + 0.42);
      }

      // Sky-piercing emerald light pillar + swirling razor-leaf vortex
      const pillar = makeSprite(ctx.atlas.buffPillar, dbX, dbY + 8, 0.5, 0.92);
      if (pillar) {
        pillar.tint = 0x4ade80;
        pillar.scale.set(0.95, 0.14);
        pillar.alpha = 0;
        ctx.vfxLayer.addChild(pillar);
        tl.set(pillar, { alpha: 0.96 }, impactAt - 0.04);
        tl.to(pillar.scale, { x: 1.15, y: 1.42, duration: 0.18, ease: 'back.out(1.5)' }, impactAt - 0.04);
        tl.to(pillar, { alpha: 0, duration: 0.28, ease: 'power2.in' }, impactAt + 0.3);
      }
      const whirl = makeSprite(ctx.atlas.leafWhirl, dx, dy, 0.5, 0.5);
      if (whirl) {
        whirl.scale.set(0.42);
        whirl.alpha = 0;
        ctx.vfxLayer.addChild(whirl);
        tl.set(whirl, { alpha: 1 }, impactAt - 0.06);
        tl.to(whirl.scale, { x: 1.24, y: 1.24, duration: 0.24, ease: 'power2.out' }, impactAt - 0.06);
        tl.to(whirl, { rotation: dir * Math.PI * 2.8, alpha: 0, duration: 0.4, ease: 'power2.out' }, impactAt + 0.08);
      }

      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, impactAt - 0.02, dx, dy, 0x4ade80, 0.48, reduced, useAddBlend);
      spawnEmberParticles(ctx.vfxLayer, tl, impactAt, dx, dy, FAMILY_COLORS.grass, Math.max(10, Math.round(22 * particleScale)), 165, useAddBlend);

      tl.add(() => {
        ctx.onImpactApplyHp();
        ctx.onImpactHudShake?.(cue.defenderSide, heavyHudHit);
      }, impactAt);

      applyHitReaction(ctx, tl, impactAt, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, dir, {
        isCrit: cue.isCrit,
        isStrong: cue.effectivenessTag === 'strong',
        isUltimate: true,
        isWeak: cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune',
      });

      spawnArtDamagePopup(ctx, tl, impactAt + 0.03, dx, dy - 78, {
        amount: cue.damage,
        sign: '-',
        isCrit: cue.isCrit,
        tag: cue.effectivenessTag,
        dir,
        cameraZoom: activeZoom,
      });
      pullBackAt = impactAt + 0.72;
    }

    // -----------------------------------------------------------------------
    // Standard Offensive Skills:
    //   - Always fly visibly from attacker -> defender across the battlefield!
    //   - Heavy/Crit/Strong smoothly pan-zoom (`1.10× -> 1.40×`) into real defender.
    //   - Light/Normal stay comfortably in Wide Two-Shot (`1.0×` + `1.07×` micro-kick)!
    // -----------------------------------------------------------------------
    else {
      const impactAt = usePanZoomCloseUp ? 0.46 : 0.42;
      const travelDur = impactAt - 0.18;
      const isFlying = cue.skill.type === '飞';
      const vfxScale = usePanZoomCloseUp ? 1.0 : 1.15;

      if (usePanZoomCloseUp) {
        panCameraToDefender(ctx.cameraRig, tl, 0.2, defender, cue.defenderSide, activeZoom, 0.24, reduced);
      } else {
        // Subtle wide two-shot impact punch without pushing attacker out of frame!
        addCameraFocus(ctx.cameraRig, tl, impactAt - 0.04, dx, dy, 1.07, 0.14, reduced);
      }

      if (family === 'fire') {
        const fb = makeSprite(ctx.atlas.fireBurst, ax + dir * 32, ay, 0.65, 0.5);
        if (fb) {
          fb.scale.set(dir * 0.78 * vfxScale, 0.78 * vfxScale);
          fb.alpha = 0;
          if (isShinyPurpleFire) fb.filters = [createPurpleHellfireFilter()];
          ctx.vfxLayer.addChild(fb);
          tl.set(fb, { alpha: 1 }, 0.18);
          tl.to(fb, { x: dx + dir * 18, y: dy, duration: travelDur, ease: 'power2.in' }, 0.18);
          tl.to(fb.scale, { x: dir * 1.28 * vfxScale, y: 1.28 * vfxScale, duration: 0.16, ease: 'power2.out' }, impactAt);
          tl.to(fb, { alpha: 0, duration: 0.22 }, impactAt + 0.12);
        }
      } else if (family === 'electric') {
        // Leading spark orb from attacker -> defender before twin sky thunderbolts drop
        const orb = makeSprite(ctx.atlas.chargeStar, ax, ay, 0.5, 0.5);
        if (orb) {
          orb.tint = 0xfef08a;
          orb.scale.set(0.45);
          orb.alpha = 0;
          if (useAddBlend) orb.blendMode = 'add';
          ctx.vfxLayer.addChild(orb);
          tl.set(orb, { alpha: 1 }, 0.18);
          tl.to(orb, { x: dx, y: dy - 80, rotation: Math.PI, duration: travelDur * 0.8, ease: 'power2.in' }, 0.18);
          tl.to(orb, { alpha: 0, duration: 0.06 }, impactAt - 0.04);
        }
        for (let b = 0; b < 2; b += 1) {
          const bolt = makeSprite(ctx.atlas.lightningBolt, dx + (b === 0 ? 0 : dir * 24), dbY - 10, 0.5, 0.92);
          if (!bolt) continue;
          bolt.scale.set((b === 0 ? 1.05 : -0.82) * vfxScale, 1.48 * vfxScale);
          bolt.alpha = 0;
          ctx.vfxLayer.addChild(bolt);
          const bt = impactAt - 0.04 + b * 0.05;
          tl.to(bolt, { alpha: 1, duration: 0.03 }, bt);
          tl.to(bolt, { alpha: 0.22, duration: 0.03 }, bt + 0.04);
          tl.to(bolt, { alpha: 1, duration: 0.03 }, bt + 0.08);
          tl.to(bolt, { alpha: 0, duration: 0.2 }, bt + 0.16);
        }
      } else if (family === 'ice') {
        const offsets = [
          { ox: -44, sc: 0.76, rot: -0.22, dt: -0.06 },
          { ox: 36, sc: 0.88, rot: 0.18, dt: -0.02 },
          { ox: 0, sc: 1.08, rot: 0, dt: 0.02 },
        ];
        for (const s of offsets) {
          const ice = makeSprite(ctx.atlas.iceShards, dbX + s.ox, dbY + 6, 0.5, 0.85);
          if (!ice) continue;
          ice.scale.set(dir * s.sc * vfxScale * 0.2, s.sc * vfxScale * 0.2);
          ice.rotation = s.rot;
          ice.alpha = 0;
          ctx.vfxLayer.addChild(ice);
          tl.set(ice, { alpha: 1 }, impactAt + s.dt);
          tl.to(ice.scale, { x: dir * s.sc * vfxScale, y: s.sc * vfxScale, duration: 0.14, ease: 'back.out(1.9)' }, impactAt + s.dt);
          tl.to(ice, { alpha: 0, duration: 0.24 }, impactAt + 0.22);
        }
      } else if (family === 'earth') {
        const rocks = makeSprite(ctx.atlas.rockEruption, dbX, dbY + 12, 0.5, 0.9);
        if (rocks) {
          rocks.scale.set(1.06 * vfxScale, 0.1);
          rocks.alpha = 0;
          ctx.vfxLayer.addChild(rocks);
          tl.set(rocks, { alpha: 1 }, impactAt - 0.06);
          tl.to(rocks.scale, { x: 1.15 * vfxScale, y: 1.15 * vfxScale, duration: 0.14, ease: 'back.out(2.1)' }, impactAt - 0.06);
          tl.to(rocks, { alpha: 0, duration: 0.26 }, impactAt + 0.22);
        }
      } else if (family === 'water') {
        const wave = makeSprite(ctx.atlas.waterWave, ax + dir * 36, ay + 12, 0.5, 0.55);
        if (wave) {
          wave.scale.set(dir * 0.68 * vfxScale, 0.68 * vfxScale);
          wave.alpha = 0;
          ctx.vfxLayer.addChild(wave);
          tl.set(wave, { alpha: 1 }, 0.18);
          tl.to(wave, { x: dx, y: dy + 6, duration: travelDur, ease: 'power2.in' }, 0.18);
          tl.to(wave.scale, { x: dir * 1.28 * vfxScale, y: 1.2 * vfxScale, duration: 0.22 }, impactAt);
          tl.to(wave, { alpha: 0, duration: 0.22 }, impactAt + 0.14);
        }
      } else if (family === 'grass') {
        const whirl = makeSprite(ctx.atlas.leafWhirl, ax + dir * 24, ay, 0.5, 0.5);
        if (whirl) {
          whirl.scale.set(0.45 * vfxScale);
          whirl.alpha = 0;
          ctx.vfxLayer.addChild(whirl);
          tl.set(whirl, { alpha: 1 }, 0.18);
          tl.to(whirl, { x: dx, y: dy, rotation: dir * Math.PI * 1.8, duration: travelDur, ease: 'power2.in' }, 0.18);
          tl.to(whirl.scale, { x: 1.24 * vfxScale, y: 1.24 * vfxScale, duration: 0.2, ease: 'power2.out' }, impactAt);
          tl.to(whirl, { rotation: dir * Math.PI * 3.8, alpha: 0, duration: 0.3 }, impactAt + 0.06);
        }
      } else if (isFlying) {
        const cyc = makeSprite(ctx.atlas.windCyclone, ax + dir * 36, attacker.baseY - 26, 0.5, 0.75);
        if (cyc) {
          cyc.scale.set(0.58 * vfxScale);
          cyc.alpha = 0;
          ctx.vfxLayer.addChild(cyc);
          tl.set(cyc, { alpha: 0.96 }, 0.18);
          tl.to(cyc, { x: dbX, y: dbY - 18, duration: travelDur, ease: 'power2.in' }, 0.18);
          tl.to(cyc.scale, { x: 1.24 * vfxScale, y: 1.28 * vfxScale, duration: 0.2 }, impactAt);
          tl.to(cyc, { alpha: 0, y: dbY - 104, duration: 0.26 }, impactAt + 0.14);
        }
      } else if (family === 'steel' || cue.skill.category === '物理') {
        for (let s = 0; s < 2; s += 1) {
          const slash = makeSprite(ctx.atlas.slashArc, dx, dy, 0.5, 0.5);
          if (!slash) continue;
          slash.scale.set(s === 0 ? dir * 0.4 : -dir * 0.4, 0.4);
          slash.rotation = s === 0 ? -0.25 : 0.42;
          slash.alpha = 0;
          ctx.vfxLayer.addChild(slash);
          const t = impactAt - 0.04 + s * 0.065;
          tl.set(slash, { alpha: 1 }, t);
          tl.to(slash.scale, { x: (s === 0 ? dir : -dir) * 1.18 * vfxScale, y: 1.18 * vfxScale, duration: 0.16, ease: 'power3.out' }, t);
          tl.to(slash, { alpha: 0, duration: 0.2 }, t + 0.11);
        }
      } else {
        const vortex = makeSprite(ctx.atlas.arcaneVortex, ax + dir * 30, ay, 0.5, 0.5);
        if (vortex) {
          vortex.scale.set(0.4 * vfxScale);
          vortex.alpha = 0;
          ctx.vfxLayer.addChild(vortex);
          tl.set(vortex, { alpha: 1 }, 0.18);
          tl.to(vortex, { x: dx, y: dy, rotation: dir * Math.PI * 1.6, duration: travelDur, ease: 'power2.in' }, 0.18);
          tl.to(vortex.scale, { x: 1.32 * vfxScale, y: 1.32 * vfxScale, duration: 0.2, ease: 'power2.out' }, impactAt);
          tl.to(vortex, { rotation: dir * Math.PI * 3.8, alpha: 0, duration: 0.28 }, impactAt + 0.08);
        }
      }

      if (usePanZoomCloseUp) {
        spawnAnimeSpeedlines(
          ctx.cinemaLayer,
          tl,
          impactAt - 0.02,
          dx,
          dy,
          cue.isCrit ? 0x38bdf8 : colors.mid,
          0.42,
          reduced,
          useAddBlend,
        );
      }

      spawnPedestalShock(ctx, tl, impactAt, dbX, dbY, cue.isCrit ? 1.16 : 0.96, colors.mid);
      spawnEmberParticles(
        ctx.vfxLayer,
        tl,
        impactAt,
        dx,
        dy,
        colors,
        Math.max(8, Math.round((cue.isCrit ? 24 : 15) * particleScale)),
        cue.isCrit ? 170 : 130,
        useAddBlend,
      );

      tl.add(() => {
        ctx.onImpactApplyHp();
        ctx.onImpactHudShake?.(cue.defenderSide, heavyHudHit);
      }, impactAt);

      applyHitReaction(ctx, tl, impactAt, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, dir, {
        isCrit: cue.isCrit,
        isStrong: cue.effectivenessTag === 'strong',
        isUltimate,
        isWeak: cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune',
      });

      spawnArtDamagePopup(ctx, tl, impactAt + 0.03, dx, dy - (usePanZoomCloseUp ? 78 : 88), {
        amount: cue.damage,
        sign: '-',
        isCrit: cue.isCrit,
        tag: cue.effectivenessTag,
        dir,
        cameraZoom: activeZoom,
      });
      pullBackAt = impactAt + (usePanZoomCloseUp ? 0.66 : 0.56);
    }

    // ---- Beat 4: Smooth Camera Pull-Back (`1.40× -> 1.00×`) & Cinema Dim Fade ----
    pullCameraBackToWide(ctx.cameraRig, tl, pullBackAt, usePanZoomCloseUp ? 0.28 : 0.2, reduced);
    tl.to(dim, { alpha: 0, duration: 0.24, ease: 'power2.out' }, pullBackAt);
  });
}
