/** One combat timeline owns approach, contact, HP application and recovery.
 * Temporary effects never replace a partner's permanent shiny palette.
 */
import type gsap from 'gsap';
import {
  Container,
  Graphics,
  Sprite,
  Text,
  TextStyle,
  type Texture,
} from 'pixi.js';
import type { V2QualityState } from '../runtime/qualityManager.ts';
import { disposeTimeline, killNodeTreeTweens, killTargetTweens } from './battleGsapLifecycle.ts';
import { resolveDamageTier, type BattleJuiceController } from './battleJuice.ts';
import { battleJuiceAudio } from './battleJuiceAudio.ts';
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
  sigNianshouBurst: Texture | null;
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
  atlas: V2BattleVfxAtlas;
  signal: AbortSignal;
  slotSignal?: AbortSignal;
  quality: V2QualityState;
  shake: boolean;
  gentle: boolean;
  juice?: BattleJuiceController;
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

/** Pure GPU vertex tint for bitmap damage digits — zero per-digit ColorMatrixFilter FBO switches. */
function resolveDigitTint(opts: {
  isHeal: boolean;
  isCrit: boolean;
  isStrong: boolean;
  isWeak: boolean;
  tierId?: number;
}): number {
  if (opts.isHeal) return 0x6ee7b7;
  if (opts.isWeak) return 0x93c5fd;
  if ((opts.tierId ?? 1) >= 4) return 0xf0abfc;
  if (opts.isCrit) return 0xffe03d;
  if (opts.isStrong) return 0xffd166;
  return 0xffffff;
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

function resetFighterVisual(fighter: FighterVisualRef | null | undefined, resetFilters = false): void {
  if (!isFighterAlive(fighter)) return;
  killTargetTweens(
    fighter.visualWrap,
    fighter.visualWrap.scale,
    fighter.shadow,
    fighter.shadow.scale,
  );
  fighter.visualWrap.position.set(0, 0);
  fighter.visualWrap.rotation = 0;
  fighter.visualWrap.scale.set(1, 1);
  fighter.shadow.x = 0;
  fighter.shadow.scale.set(1, 1);
  fighter.shadow.alpha = 0.46;
  fighter.sprite.scale.set(fighter.baseScaleX, fighter.baseScaleY);
  if (resetFilters) {
    fighter.visualWrap.filters = [];
  }
}

function resetCameraStage(ctx: BattleVfxContext): void {
  if (!ctx.cameraRig.destroyed) {
    killTargetTweens(ctx.cameraRig, ctx.cameraRig.scale);
    ctx.cameraRig.scale.set(1);
    ctx.cameraRig.position.set(STAGE_W / 2, STAGE_H / 2);
  }
  if (!ctx.cameraRoot.destroyed) {
    killTargetTweens(ctx.cameraRoot);
    ctx.cameraRoot.position.set(0, 0);
  }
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
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  atSec: number,
  traumaAmount: number,
  reducedMotion: boolean,
  cubic = false,
): void {
  if (reducedMotion || traumaAmount <= 0) return;
  if (ctx.juice) {
    tl.add(() => {
      if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
      ctx.juice?.addTrauma(traumaAmount, cubic);
    }, atSec);
    return;
  }
  const magnitude = Math.max(2, Math.round(traumaAmount * 10));
  const steps = 6;
  const stepDur = 0.028;
  for (let i = 0; i < steps; i += 1) {
    const decay = Math.pow(1 - i / steps, 1.5);
    const sx = (i % 2 === 0 ? 1 : -1) * magnitude * decay;
    const sy = (i % 3 === 0 ? -0.72 : 0.65) * magnitude * decay;
    tl.to(ctx.cameraRoot, { x: sx, y: sy, duration: stepDur, ease: 'none' }, atSec + i * stepDur);
  }
  tl.to(ctx.cameraRoot, { x: 0, y: 0, duration: 0.05, ease: 'power2.out' }, atSec + steps * stepDur);
}

// Only close-ups and signature attacks reach this point. Both require full motion and additive blending.
function spawnAnimeSpeedlines(
  layer: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  cx: number,
  cy: number,
  color: number,
  duration: number,
): void {
  const lines = new Graphics();
  const rays = 16;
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
      .fill({ color: i % 3 === 0 ? 0xffffff : color, alpha: 0.23 });
  }
  lines.blendMode = 'add';
  lines.alpha = 0;
  layer.addChild(lines);

  tl.to(lines, { alpha: 0.94, duration: 0.05, ease: 'power2.out' }, atSec);
  tl.to(lines, { alpha: 0, duration: Math.max(0.18, duration - 0.05), ease: 'power2.in' }, atSec + 0.08);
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
  if (reduced || !isFighterAlive(attacker) || attacker.sprite.texture.destroyed) return;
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
    tl.set(ghost, { alpha: 0.32 - idx * 0.07 }, t);
    tl.to(ghost, { alpha: 0, duration: 0.2, ease: 'power2.out' }, t + 0.02);
  });
}

/** Zero-allocation pooled particle burst (replaces per-hit `new Graphics()` leak). */
function spawnEmberParticles(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  atSec: number,
  x: number,
  y: number,
  colors: { core: number; mid: number; glow: number },
  count: number,
  spread: number,
  useAddBlend: boolean,
): void {
  if (!ctx.juice || count <= 0) return;
  tl.add(() => {
    if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
    ctx.juice?.particles.spawnBurst({
      x,
      y,
      count,
      spread,
      coreColor: colors.core,
      midColor: colors.mid,
      additive: useAddBlend,
    });
  }, atSec);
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
  if (!opts.amount && !opts.statSummary) return;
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
    if (reduced) {
      tl.to(popupGroup, { alpha: 0, duration: 0.2 }, atSec + 0.58);
      return;
    }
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
    ? 46
    : isCrit
      ? 78
      : isStrong
        ? 70
        : isHeal
          ? 66
          : isWeak
            ? 49
            : 62;

  // 1. Iconic 2014 backdrop splash behind Crit (`vfx_impact_cyan_splash`) & Super-Effective (`vfx_impact_gold_boom`)
  if (!opts.compactCombo) {
    if (isCrit && ctx.atlas.impactCyanSplash) {
      const splash = new Sprite(ctx.atlas.impactCyanSplash);
      splash.anchor.set(0.5, 0.5);
      splash.scale.set(0.86, 0.59);
      splash.alpha = 0.82;
      splash.position.set(-18, -2);
      popupGroup.addChild(splash);
    } else if (isStrong && ctx.atlas.impactGoldBoom) {
      const splash = new Sprite(ctx.atlas.impactGoldBoom);
      splash.anchor.set(0.5, 0.5);
      splash.scale.set(0.75, 0.52);
      splash.alpha = 0.8;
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

  // Hand-painted bitmap digits (`d_minus` / `d_plus` + `d_0..9`) tinted via GPU vertex tint (0 FBO switches!)
  const digitStr = `${opts.sign}${Math.max(0, Math.round(opts.amount))}`;
  const digitSprites: Sprite[] = [];
  const glyphScale = digitTargetH / 160;
  const tierSpec = resolveDamageTier({
    tag: opts.tag,
    isCrit: opts.isCrit,
    comboCount: ctx.juice?.comboCount,
  });
  const digitTint = resolveDigitTint({
    isHeal,
    isCrit,
    isStrong,
    isWeak,
    tierId: tierSpec.id,
  });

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
      if (digitTint !== 0xffffff) sp.tint = digitTint;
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
    // Compact overshoot keeps the number clear of the opposing HP bar.
    const slamStart = (isCrit ? 1.25 : isStrong ? 1.2 : 1.12) * baseScale;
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
    if (isCrit && ctx.shake && !ctx.gentle) {
      for (let m = 0; m < 4; m += 1) {
        tl.to(
          popupGroup,
          { x: x + (m % 2 === 0 ? 4 : -4) * baseScale, duration: 0.03, ease: 'none' },
          atSec + 0.12 + m * 0.03,
        );
      }
      tl.to(popupGroup, { x, duration: 0.04 }, atSec + 0.24);
    }

    const holdEnd = opts.compactCombo ? atSec + 0.25 : isCrit ? atSec + 0.49 : atSec + 0.38;
    tl.to(popupGroup, { y: y - 42 * baseScale, alpha: 0, duration: 0.22, ease: 'power2.in' }, holdEnd);
  }
}

/** Local recoil: an optional hurt pose, a short hold, then an arc back to the feet. */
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
    comboTap?: boolean;
  },
): void {
  const reduced = ctx.quality.reducedMotionActive;
  const light = ctx.gentle || opts.isWeak || opts.comboTap;
  const heavy = !light && (opts.isCrit || opts.isStrong || opts.isUltimate);
  const hold = light ? 0.026 : heavy ? 0.075 : 0.045;
  const wrap = target.visualWrap;
  const tag: 'strong' | 'weak' | 'immune' | 'normal' = opts.isWeak
    ? 'weak'
    : opts.isStrong
      ? 'strong'
      : 'normal';
  tl.add(() => {
    if (ctx.signal.aborted || ctx.slotSignal?.aborted || !isFighterAlive(target)) return;
    ctx.swapFighterToHurt(defenderSide, hurtTex, hurtPath ?? null);
    if (!reduced && ctx.juice) {
      const tier = resolveDamageTier({
        tag,
        isCrit: opts.isCrit,
        isUltimate: opts.isUltimate,
        comboCount: ctx.juice.comboCount + 1,
      });
      if (!light && tier.hitstopMs > 0) {
        ctx.juice.triggerHitstop(tier.hitstopMs, tier.id >= 3 ? 0.04 : 0.08);
      }
      if (!light && tier.flashAlpha > 0) {
        ctx.juice.triggerFlash(tier.flashAlpha, tier.tintHex);
      }
      ctx.juice.comboCount = Math.min(99, ctx.juice.comboCount + 1);
    }
  }, impactAt);
  if (reduced) return;

  if (ctx.shake && !light) {
    addCameraTraumaShake(ctx, tl, impactAt, heavy ? 0.62 : 0.28, reduced, opts.isCrit && opts.isUltimate);
  }
  const contact = light ? 0.05 : heavy ? 0.15 : 0.1;
  tl.to(wrap.scale, { x: 1 - contact, y: 1 + contact * 0.55, duration: 0.04, ease: 'power2.out' }, impactAt);

  const launch = impactAt + hold;
  const duration = opts.comboTap ? 0.13 : light ? 0.22 : heavy ? 0.39 : 0.29;
  const distance = light ? 14 : heavy ? 56 : 31;
  const lift = light ? 4 : heavy ? 43 : 17;
  const flight = { t: 0 };
  tl.to(flight, {
    t: 1, duration, ease: 'none',
    onUpdate() {
      if (ctx.signal.aborted || ctx.slotSignal?.aborted || !isFighterAlive(target)) return;
      const t = flight.t;
      const height = 4 * t * (1 - t);
      const lean = Math.sin(Math.PI * Math.sqrt(t));
      wrap.position.set(dir * distance * lean, -lift * height);
      wrap.rotation = dir * contact * lean;
      target.shadow.position.x = dir * distance * lean;
      target.shadow.scale.set(1 - contact * 2.4 * height);
      target.shadow.alpha = 0.46 - contact * height;
    },
  }, launch);
  tl.to(wrap.scale, { x: 1, y: 1, duration: duration * 0.58, ease: 'sine.out' }, launch);
  const land = launch + duration;
  tl.to(wrap.scale, { x: 1 + contact * 0.65, y: 1 - contact, duration: 0.055 }, land - 0.04);
  tl.to(wrap.scale, { x: 1, y: 1, duration: 0.12, ease: 'power2.out' }, land + 0.015);
  if (heavy) spawnPedestalShock(ctx, tl, land, target.baseX, target.baseY, 0.65, 0xffefc2);
}

/** Ally and opponent stay in a shared world. Measure the approach from the
 * optical centers, so a tiny starter and a large evolution both make contact. */
function animateRush(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  attacker: FighterVisualRef,
  defender: FighterVisualRef,
  impactAt: number,
  dir: number,
  tint: number,
  quick: boolean,
): void {
  const wrap = attacker.visualWrap;
  const shadow = attacker.shadow;
  const gap = Math.min(242, Math.max(164, (attacker.sprite.width + defender.sprite.width) * 0.36));
  const reach = defender.opticalX - attacker.opticalX - dir * gap;
  const height = Math.min(12, Math.max(-48, defender.opticalY - attacker.opticalY));
  const launch = impactAt * 0.42;
  const windup = quick ? 15 : 27;
  const follow = ctx.gentle ? 0.025 : quick ? 0.04 : 0.064;
  const travel = { t: 0 };
  const place = (progress: number, lift: number, tilt: number) => {
    if (ctx.signal.aborted || ctx.slotSignal?.aborted || !isFighterAlive(attacker)) return;
    const x = reach * progress;
    wrap.position.set(x, height * progress - lift);
    wrap.rotation = tilt * dir;
    shadow.x = x;
    shadow.scale.set(1 - Math.max(0, lift) * 0.005);
    shadow.alpha = 0.46 - Math.max(0, lift) * 0.003;
  };

  tl.to(wrap, { x: -windup * dir, y: 6, duration: launch, ease: 'sine.inOut' }, 0);
  tl.to(wrap.scale, { x: 1.08, y: 0.89, duration: launch, ease: 'sine.inOut' }, 0);
  if (ctx.quality.tier !== 'low' && !ctx.gentle) {
    spawnAfterimages(ctx, tl, attacker, launch + 0.055, reach, height, tint, false, true);
  }
  tl.to(travel, {
    t: 1, duration: impactAt - launch, ease: 'power1.in',
    onUpdate() {
      const t = travel.t;
      place(t - (1 - t) * windup / Math.abs(reach), Math.sin(Math.PI * t) * (quick ? 12 : 31), t * 0.09);
    },
  }, launch);
  tl.to(wrap.scale, { x: 1.04, y: 0.97, duration: 0.09, ease: 'sine.out' }, launch);
  tl.to(wrap.scale, { x: 0.94, y: 1.03, duration: follow, ease: 'power1.out' }, impactAt);
  const returnAt = impactAt + follow;
  const duration = quick ? 0.21 : 0.28;
  tl.to(travel, {
    t: 0, duration, ease: 'power1.out',
    onUpdate() {
      const t = travel.t;
      place(t, Math.sin(Math.PI * t) * 31, 0.09 * t - 0.12 * Math.sin(Math.PI * t));
    },
  }, returnAt);
  tl.to(wrap.scale, { x: 1.08, y: 0.92, duration: 0.065 }, returnAt + duration - 0.055);
  tl.to(wrap.scale, { x: 1, y: 1, duration: 0.1, ease: 'sine.out' }, returnAt + duration + 0.01);
}

/** The arc grows from the caster to the target. No brightness strobe. */
function arcDischarge(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  x: number,
  y: number,
  dx: number,
  dy: number,
  impactAt: number,
): void {
  const bolt = new Graphics();
  const bends = [0, -14, -7, -27, 7, -8, 18, -7, 0];
  const trace = (width: number, color: number, alpha: number) => {
    bolt.moveTo(0, 0);
    for (let i = 1; i < bends.length; i++) {
      const t = i / (bends.length - 1);
      bolt.lineTo((dx - x) * t, (dy - y) * t + bends[i]!);
    }
    bolt.stroke({ color, width, alpha, join: 'round', cap: 'round' });
  };
  trace(20, 0x783b19, 0.42);
  trace(12, 0xffbd19, 1);
  trace(5, 0xfff9c1, 1);
  bolt.position.set(x, y);
  bolt.scale.x = 0;
  ctx.vfxLayer.addChild(bolt);
  tl.to(bolt.scale, { x: 1, duration: 0.105, ease: 'power2.in' }, impactAt - 0.105);
  tl.to(bolt, { alpha: 0, duration: 0.17, ease: 'power2.out' }, impactAt + 0.02);
}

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
    animSprite.tint = 0xd946ef;
  }
  ctx.vfxLayer.addChild(animSprite);

  tl.set(animSprite, { alpha: 1 }, startAt);
  for (let f = startFrame; f <= endFrame; f += 1) {
    const tex = frames[f];
    if (!tex) continue;
    const t = startAt + (f - startFrame) * frameDur;
    tl.add(() => {
      if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
      if (!animSprite.destroyed && !tex.destroyed) animSprite.texture = tex;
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
  ];
  for (const layer of layers) {
    if (layer.destroyed) continue;
    const removed = layer.removeChildren();
    for (const child of removed) {
      killNodeTreeTweens(child);
      if (!child.destroyed) {
        // Destroy temporary Graphics/Text/Container geometries without touching shared Sprite textures
        child.destroy({ children: true, texture: false, textureSource: false });
      }
    }
  }
}

/** Signature Ultimate Registry (pluggable per `skill.id`) */
export type SignatureUltimateKind =
  | 'hell_chariot'
  | 'panda_combo'
  | 'xialulu_beam'
  | 'sanction_sigil'
  | 'nianshou_roar';

export const SIGNATURE_VFX_REGISTRY: Readonly<Record<string, SignatureUltimateKind>> = {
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
  suiyan_shenpao: 'nianshou_roar',
};

// Killing tweens on individual sprites leaves the timeline's callbacks and
// proxy-object animations alive. Stop the entire sequence before Pixi tears
// down the display tree (stage destroy or slot replacement), and release the
// pending turn cleanly so callers never hang.
function attackTimeline(
  ctx: BattleVfxContext,
  resolve: () => void,
  complete: () => void,
  watchedFighters: ReadonlyArray<FighterVisualRef> = [],
  onSlotAbort?: () => void,
) {
  let settled = false;
  const cleanupListeners = () => {
    ctx.signal.removeEventListener('abort', cancelStage);
    ctx.slotSignal?.removeEventListener('abort', cancelSlot);
    for (const f of watchedFighters) {
      if (!f.root.destroyed) {
        f.root.off('destroyed', cancelSlot);
      }
    }
  };
  const cancelStage = () => {
    if (settled) return;
    settled = true;
    cleanupListeners();
    disposeTimeline(tl);
    resolve();
  };
  const cancelSlot = () => {
    if (settled) return;
    settled = true;
    cleanupListeners();
    disposeTimeline(tl);
    try {
      if (!ctx.signal.aborted) {
        onSlotAbort?.();
      }
    } finally {
      resolve();
    }
  };
  const tl = ctx.actionTimeline({
    onComplete() {
      if (settled) return;
      settled = true;
      cleanupListeners();
      // Kill & clear `tl` before `complete()` destroys temporary VFX display objects.
      disposeTimeline(tl);
      try {
        if (!ctx.signal.aborted) {
          complete();
        }
      } finally {
        resolve();
      }
    },
  });
  ctx.signal.addEventListener('abort', cancelStage, { once: true });
  ctx.slotSignal?.addEventListener('abort', cancelSlot, { once: true });
  for (const f of watchedFighters) {
    if (f.root.destroyed) {
      cancelSlot();
      return tl;
    }
    f.root.once('destroyed', cancelSlot);
  }
  if (ctx.signal.aborted) {
    cancelStage();
  } else if (ctx.slotSignal?.aborted) {
    cancelSlot();
  }
  return tl;
}

export async function playBattleAttackChoreography(
  ctx: BattleVfxContext,
  cue: V2BattleAttackCue,
): Promise<void> {
  if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
  const attacker = ctx.getFighter(cue.attackerSide);
  const defender = ctx.getFighter(cue.defenderSide);
  if (!isFighterAlive(attacker) || !isFighterAlive(defender)) {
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
  const isUltimate = !cue.gentle && (cue.skill.power >= 100 || Boolean(SIGNATURE_VFX_REGISTRY[cue.skill.id]));

  // Reduced motion keeps the result and narration without travel, flash or zoom.
  if (reduced) {
    await new Promise<void>((resolve) => {
      const finishReduced = () => clearAllVfxLayers(ctx);
      const tl = attackTimeline(ctx, resolve, finishReduced, [attacker, defender], finishReduced);
      const healing = cue.healAmount > 0 && cue.damage <= 0;
      const anchor = healing ? attacker : defender;
      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
        ctx.onImpactApplyHp();
      }, 0.24);
      spawnArtDamagePopup(ctx, tl, 0.24, anchor.opticalX, anchor.opticalY - 95, {
        amount: healing ? cue.healAmount : cue.damage,
        sign: healing ? '+' : '-',
        isCrit: cue.isCrit,
        tag: cue.effectivenessTag,
        statSummary: cue.statDeltaSummary,
        dir,
      });
      tl.to(ctx.popupLayer, { alpha: 1, duration: 1.05 }, 0);
    });
    return;
  }

  // Preload defender's transient `*_hurt.png` pain-pose texture cleanly before timeline starts
  const hurtTex = cue.damage > 0 ? await ctx.loadHurtTexture(cue.defenderHurtAssetPath) : null;
  if (
    ctx.signal.aborted ||
    ctx.slotSignal?.aborted ||
    ctx.cameraRig.destroyed ||
    ctx.cameraRoot.destroyed ||
    ctx.vfxLayer.destroyed ||
    !isFighterAlive(attacker) ||
    !isFighterAlive(defender)
  ) {
    return;
  }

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
      const cleanupSupport = () => {
        clearAllVfxLayers(ctx);
        resetCameraStage(ctx);
        if (isFighterAlive(attacker)) {
          attacker.visualWrap.position.set(0, 0);
          attacker.visualWrap.rotation = 0;
        }
      };
      const tl = attackTimeline(ctx, resolve, cleanupSupport, [attacker, defender], cleanupSupport);

      const dim = new Graphics();
      dim.rect(-420, -260, STAGE_W + 840, STAGE_H + 520).fill({ color: 0x050914, alpha: 1 });
      dim.alpha = 0;
      ctx.cinemaLayer.addChild(dim);
      tl.to(dim, { alpha: 0.34, duration: 0.14 }, 0);
      tl.to(dim, { alpha: 0, duration: 0.24 }, 0.72);

      addCameraFocus(ctx.cameraRig, tl, 0, target.opticalX, target.opticalY, 1.07, 0.22, reduced);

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
        ctx,
        tl,
        0.18,
        target.opticalX,
        target.opticalY,
        cue.healAmount > 0 ? FAMILY_COLORS.grass : colors,
        Math.max(5, Math.round(12 * particleScale)),
        95,
        useAddBlend,
      );

      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
        ctx.onImpactApplyHp();
      }, 0.28);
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
  // Move in for strong contact. Keep both partners visible for projectiles.
  // =========================================================================
  const signature = cue.gentle || !useAddBlend ? null : SIGNATURE_VFX_REGISTRY[cue.skill.id] ?? null;
  const usePanZoomCloseUp = !cue.gentle && useAddBlend &&
    (Boolean(signature) || cue.isCrit || cue.effectivenessTag === 'strong' || cue.skill.power >= 90);
  const activeZoom = usePanZoomCloseUp ? (signature ? 1.27 : 1.13) : 1;
  const contact = !signature && cue.skill.category === '物理';
  const quick = (cue.skill.priority ?? 0) > 0 || cue.skill.vfx === 'slash';
  const standardImpact = quick ? 0.28 : family === 'electric' ? 0.33 :
    contact ? (usePanZoomCloseUp ? 0.44 : 0.36) : (usePanZoomCloseUp ? 0.48 : 0.43);
  const heavyHudHit =
    cue.isCrit ||
    cue.effectivenessTag === 'strong' ||
    (cue.defenderMaxHp ? cue.damage / Math.max(1, cue.defenderMaxHp) >= 0.3 : false);

  await new Promise<void>((resolve) => {
    const cleanupOffensive = () => {
      clearAllVfxLayers(ctx);
      resetCameraStage(ctx);
      resetFighterVisual(attacker, false);
      resetFighterVisual(defender, true);
    };
    const tl = attackTimeline(ctx, resolve, cleanupOffensive, [attacker, defender], cleanupOffensive);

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
    const dimPeak = cue.gentle ? 0.08 : usePanZoomCloseUp ? 0.29 : 0.15;
    tl.to(dim, { alpha: dimPeak, duration: 0.12, ease: 'power2.out' }, 0);

    addCameraFocus(ctx.cameraRig, tl, 0, ax, ay, usePanZoomCloseUp ? 1.1 : 1.04, 0.16, reduced);

    if (!contact) {
      tl.to(attacker.visualWrap, { x: -dir * 26, y: 6, duration: 0.13, ease: 'power2.out' }, 0.02);
      tl.to(attacker.visualWrap.scale, { x: 1.09, y: 0.89, duration: 0.13, ease: 'power2.out' }, 0.02);
    }
    if (!cue.gentle) spawnPedestalShock(ctx, tl, 0.04, attacker.baseX, attacker.baseY, 0.56, colors.mid);

    const chargeGlint = !contact && makeSprite(ctx.atlas.chargeStar, ax + dir * 102, ay + 20, 0.5, 0.5);
    if (chargeGlint) {
      chargeGlint.tint = colors.core;
      chargeGlint.scale.set(0.14);
      chargeGlint.alpha = 0;
      if (useAddBlend) chargeGlint.blendMode = 'add';
      ctx.vfxLayer.addChild(chargeGlint);
      tl.to(chargeGlint, { alpha: 0.95, rotation: dir * Math.PI * 0.45, duration: 0.16 }, 0.02);
      tl.to(chargeGlint.scale, { x: 0.38, y: 0.38, duration: 0.16, ease: 'back.out(2)' }, 0.02);
      tl.to(chargeGlint, { alpha: 0, duration: 0.09 }, 0.2);
    }

    // Attacker forward cast / lunge motion + smooth return to its own pedestal while impact plays
    const lungeX =
      signature === 'hell_chariot' || signature === 'panda_combo' || cue.skill.category === '物理'
        ? dir * 168
        : dir * 40;
    const lungeY = cue.skill.category === '物理' ? -16 : -6;
    if (contact) {
      animateRush(ctx, tl, attacker, defender, standardImpact, dir, colors.mid, quick);
    } else {
      if (useAddBlend && (signature === 'hell_chariot' || signature === 'panda_combo')) {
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
    //   Ignites around attacker -> rockets across entire arena as the camera follows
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
        if (isShinyPurpleFire) wheel.tint = 0xd946ef;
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
      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, impactAt - 0.02, dx, dy, colors.mid, 0.48);
      spawnPedestalShock(ctx, tl, impactAt, dbX, dbY, 1.14, colors.mid);
      spawnEmberParticles(ctx, tl, impactAt, dx, dy, colors, Math.max(10, Math.round(28 * particleScale)), 180, useAddBlend);

      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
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
    //   Opening fiery fist rockets from attacker -> defender as the camera follows
    //   -> 3 rapid alternating punches + Twin Red/Blue Cross Smash Finisher!
    // -----------------------------------------------------------------------
    else if (signature === 'panda_combo') {
      const hit1 = 0.44;
      const hit2 = 0.64;
      const hit3 = 0.86;
      const dmg1 = Math.round(cue.damage * 0.26);
      const dmg2 = Math.round(cue.damage * 0.28);
      const dmg3 = cue.damage - dmg1 - dmg2;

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
        comboTap: true,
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
        comboTap: true,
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
        tl.set(finR, { alpha: 1 }, hit3 - 0.09);
        tl.set(finB, { alpha: 1 }, hit3 - 0.09);
        tl.to(finR, { x: dx - 20, duration: 0.09, ease: 'power3.in' }, hit3 - 0.09);
        tl.to(finB, { x: dx + 20, duration: 0.09, ease: 'power3.in' }, hit3 - 0.09);
        tl.to(finR, { alpha: 0, duration: 0.24 }, hit3 + 0.24);
        tl.to(finB, { alpha: 0, duration: 0.24 }, hit3 + 0.24);
      }
      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, hit3 - 0.02, dx, dy, 0xf97316, 0.48);
      spawnPedestalShock(ctx, tl, hit3, dbX, dbY, 1.16, 0xf97316);
      spawnEmberParticles(ctx, tl, hit3, dx, dy, colors, Math.max(10, Math.round(24 * particleScale)), 165, useAddBlend);

      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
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

      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, impactAt - 0.02, dx, dy, 0x38bdf8, 0.52);
      spawnPedestalShock(ctx, tl, impactAt, dbX, dbY, 1.16, 0x38bdf8);
      spawnEmberParticles(ctx, tl, impactAt, dx, dy, FAMILY_COLORS.ice, Math.max(10, Math.round(26 * particleScale)), 185, useAddBlend);

      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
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

      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, impactAt - 0.02, dx, dy, 0x4ade80, 0.48);
      spawnEmberParticles(ctx, tl, impactAt, dx, dy, FAMILY_COLORS.grass, Math.max(10, Math.round(22 * particleScale)), 165, useAddBlend);

      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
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
    // Signature Ultimate #5: `年兽 · 岁焰神咆` Gold-Crimson New Year Roar Burst!
    //   1.27× camera zoom + acoustic roar rings + gold-crimson speedlines + trauma shake
    //   + `sig_nianshou_burst.png` blast (graceful pure-Pixi starburst fallback when absent!)
    // -----------------------------------------------------------------------
    else if (signature === 'nianshou_roar') {
      const impactAt = 0.48;
      const nianshouPalette = { core: 0xfff8d6, mid: 0xffc83b, glow: 0xdc2626, hex: '#F59E0B' };

      // Expanding twin crimson-gold acoustic roar rings around attacker
      for (let r = 0; r < 2; r += 1) {
        const ring = new Graphics();
        ring.circle(0, 0, 56).stroke({
          width: r === 0 ? 7 : 4,
          color: r === 0 ? 0xffd166 : 0xef4444,
          alpha: 0.92,
        });
        ring.position.set(ax, ay - 6);
        ring.scale.set(0.32);
        ring.alpha = 0;
        if (useAddBlend) ring.blendMode = 'add';
        ctx.vfxLayer.addChild(ring);
        const startAt = 0.05 + r * 0.07;
        tl.to(ring, { alpha: 0.95, duration: 0.05 }, startAt);
        tl.to(ring.scale, { x: 2.45 + r * 0.4, y: 2.45 + r * 0.4, duration: 0.28, ease: 'power2.out' }, startAt);
        tl.to(ring, { alpha: 0, duration: 0.16, ease: 'power2.in' }, startAt + 0.16);
      }

      // Blazing gold-crimson comet lance surging across the stage into defender
      const surge = new Graphics();
      surge
        .ellipse(0, 0, 58, 22)
        .fill({ color: 0xdc2626, alpha: 0.84 })
        .ellipse(6, 0, 38, 12)
        .fill({ color: 0xffd166, alpha: 0.95 })
        .ellipse(12, 0, 18, 6)
        .fill({ color: 0xffffff, alpha: 0.98 });
      surge.position.set(ax + dir * 24, ay);
      surge.scale.set(dir * 0.72, 0.72);
      surge.alpha = 0;
      if (useAddBlend) surge.blendMode = 'add';
      ctx.vfxLayer.addChild(surge);
      tl.set(surge, { alpha: 1 }, 0.19);
      tl.to(surge, { x: dx, y: dy - 6, duration: 0.26, ease: 'power3.in' }, 0.19);
      tl.to(surge.scale, { x: dir * 1.32, y: 1.08, duration: 0.24 }, 0.19);
      tl.to(surge, { alpha: 0, duration: 0.06 }, impactAt);

      // 1.27× dramatic camera push-in onto defender
      panCameraToDefender(ctx.cameraRig, tl, 0.2, defender, cue.defenderSide, activeZoom, 0.26, reduced);

      // Festive gong + firecracker Web Audio burst synchronized to detonation
      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
        battleJuiceAudio.play('nianshouUltimate', {
          pan: cue.defenderSide === 'enemy' ? 0.28 : -0.28,
          skillId: cue.skill.id,
          speciesId: attacker.speciesId,
        });
      }, impactAt - 0.02);

      // Dedicated texture burst when loaded, with full pure-Pixi starburst fallback when absent
      const sigBurst = makeSprite(ctx.atlas.sigNianshouBurst, dx, dy - 8, 0.5, 0.5);
      if (sigBurst && sigBurst.texture.width > 4 && sigBurst.texture.height > 4) {
        sigBurst.scale.set(0.32);
        sigBurst.alpha = 0;
        if (useAddBlend) sigBurst.blendMode = 'add';
        ctx.vfxLayer.addChild(sigBurst);
        tl.to(sigBurst, { alpha: 1, duration: 0.06, ease: 'power2.out' }, impactAt - 0.02);
        tl.to(sigBurst.scale, { x: 1.34, y: 1.34, duration: 0.2, ease: 'back.out(1.5)' }, impactAt - 0.02);
        tl.to(sigBurst, { rotation: dir * 0.16, alpha: 0, duration: 0.34, ease: 'power2.in' }, impactAt + 0.18);
      } else {
        if (sigBurst) sigBurst.destroy({ texture: false, textureSource: false });
        // Pure-Pixi multi-ray golden-crimson flare fallback (zero crash even without PNG)
        const flare = new Graphics();
        const spikes = 10;
        const pts: number[] = [];
        for (let s = 0; s < spikes * 2; s += 1) {
          const ang = (Math.PI * s) / spikes;
          const rad = s % 2 === 0 ? 148 : 54;
          pts.push(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        flare.poly(pts).fill({ color: 0xdc2626, alpha: 0.86 });
        flare.circle(0, 0, 72).fill({ color: 0xffc83b, alpha: 0.92 });
        flare.circle(0, 0, 34).fill({ color: 0xfff8d6, alpha: 0.98 });
        flare.position.set(dx, dy - 8);
        flare.scale.set(0.24);
        flare.alpha = 0;
        if (useAddBlend) flare.blendMode = 'add';
        ctx.vfxLayer.addChild(flare);
        tl.to(flare, { alpha: 1, duration: 0.05 }, impactAt - 0.02);
        tl.to(flare.scale, { x: 1.38, y: 1.38, duration: 0.18, ease: 'back.out(1.6)' }, impactAt - 0.02);
        tl.to(flare, { rotation: dir * 0.35, alpha: 0, duration: 0.34, ease: 'power2.in' }, impactAt + 0.16);
      }

      // Layered molten shockwave ring + gold-crimson anime speedlines + heavy trauma shake
      const blastRing = new Graphics();
      blastRing.circle(0, 0, 74).stroke({ width: 9, color: 0xffc83b, alpha: 0.94 });
      blastRing.circle(0, 0, 96).stroke({ width: 4, color: 0xef4444, alpha: 0.85 });
      blastRing.position.set(dx, dy - 6);
      blastRing.scale.set(0.22);
      blastRing.alpha = 0;
      if (useAddBlend) blastRing.blendMode = 'add';
      ctx.vfxLayer.addChild(blastRing);
      tl.to(blastRing, { alpha: 1, duration: 0.04 }, impactAt);
      tl.to(blastRing.scale, { x: 1.92, y: 1.92, duration: 0.32, ease: 'power2.out' }, impactAt);
      tl.to(blastRing, { alpha: 0, duration: 0.22, ease: 'power2.in' }, impactAt + 0.16);

      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, impactAt - 0.02, dx, dy, 0xef4444, 0.5);
      spawnAnimeSpeedlines(ctx.cinemaLayer, tl, impactAt + 0.02, dx, dy, 0xffd166, 0.44);
      addCameraTraumaShake(ctx, tl, impactAt, 0.88, reduced, true);
      spawnPedestalShock(ctx, tl, impactAt, dbX, dbY, 1.24, 0xffc83b);
      spawnEmberParticles(
        ctx,
        tl,
        impactAt,
        dx,
        dy,
        nianshouPalette,
        Math.max(12, Math.round(30 * particleScale)),
        205,
        useAddBlend,
      );
      spawnEmberParticles(
        ctx,
        tl,
        impactAt + 0.12,
        dx,
        dy - 14,
        FAMILY_COLORS.fire,
        Math.max(8, Math.round(16 * particleScale)),
        165,
        useAddBlend,
      );

      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
        ctx.onImpactApplyHp();
        ctx.onImpactHudShake?.(cue.defenderSide, true);
      }, impactAt);

      applyHitReaction(ctx, tl, impactAt, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, dir, {
        isCrit: cue.isCrit,
        isStrong: cue.effectivenessTag === 'strong',
        isUltimate: true,
        isWeak: cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune',
      });

      spawnArtDamagePopup(ctx, tl, impactAt + 0.03, dx, dy - 82, {
        amount: cue.damage,
        sign: '-',
        isCrit: cue.isCrit,
        tag: cue.effectivenessTag,
        dir,
        cameraZoom: activeZoom,
      });
      pullBackAt = impactAt + 0.78;
    }

    // -----------------------------------------------------------------------
    // Standard Offensive Skills:
    //   - Always fly visibly from attacker -> defender across the battlefield!
    //   - A physical hit closes the gap between the partners.
    //   - Ranged casts travel with a distinct arc per element.
    // -----------------------------------------------------------------------
    else {
      const impactAt = standardImpact;
      const travelDur = impactAt - 0.18;
      const isFlying = cue.skill.type === '飞';
      const vfxScale = cue.gentle ? 0.52 : usePanZoomCloseUp ? 0.86 : 0.82;

      if (usePanZoomCloseUp && contact) {
        panCameraToDefender(ctx.cameraRig, tl, 0.14, defender, cue.defenderSide, activeZoom, impactAt - 0.14, reduced);
      } else {
        // Subtle wide two-shot impact punch without pushing attacker out of frame!
        addCameraFocus(ctx.cameraRig, tl, impactAt - 0.1, dx, dy, usePanZoomCloseUp ? activeZoom : 1.055, 0.14, reduced);
      }

      if (contact && cue.skill.vfx === 'impact') {
        const mark = makeSprite(ctx.atlas.impactGoldBoom, dx - dir * 100, dy + 28, 0.5, 0.5);
        if (mark) {
          mark.alpha = 0;
          mark.scale.set(0.08);
          mark.tint = cue.gentle ? 0x76f4c1 : 0xffefa0;
          ctx.vfxLayer.addChild(mark);
          const size = cue.gentle ? 0.28 : 0.5;
          tl.to(mark, { alpha: 0.92, duration: 0.045 }, impactAt);
          tl.to(mark.scale, { x: size, y: size, duration: 0.17, ease: 'power2.out' }, impactAt);
          tl.to(mark, { alpha: 0, duration: 0.16 }, impactAt + 0.065);
        }
      } else if (family === 'fire') {
        const fb = makeSprite(ctx.atlas.fireBurst, ax + dir * 117, ay + 18, 0.65, 0.5);
        if (fb) {
          fb.scale.set(dir * 0.36 * vfxScale, 0.36 * vfxScale);
          fb.alpha = 0;
          if (isShinyPurpleFire) fb.tint = 0xd946ef;
          ctx.vfxLayer.addChild(fb);
          tl.to(fb, { alpha: 1, duration: 0.045 }, 0.18);
          tl.to(fb.scale, { x: dir * 0.82 * vfxScale, y: 0.82 * vfxScale, duration: travelDur }, 0.18);
          tl.to(fb, { x: dx + dir * 18, duration: travelDur, ease: 'power1.in' }, 0.18);
          tl.to(fb, { y: Math.min(ay, dy) - 52, duration: travelDur * 0.48, ease: 'power1.out' }, 0.18);
          tl.to(fb, { y: dy, duration: travelDur * 0.52, ease: 'power1.in' }, 0.18 + travelDur * 0.48);
          tl.to(fb.scale, { x: dir * 1.05 * vfxScale, y: 1.05 * vfxScale, duration: 0.16, ease: 'power2.out' }, impactAt);
          tl.to(fb, { alpha: 0, duration: 0.22 }, impactAt + 0.12);
        }
      } else if (family === 'electric') {
        arcDischarge(ctx, tl, ax + dir * 96, ay - 14, dx - dir * 38, dy + 10, impactAt);
        const bolt = makeSprite(ctx.atlas.lightningBolt, dx, dy + 56, 0.5, 0.92);
        if (bolt) {
          bolt.scale.set(0.65 * vfxScale, 0.08);
          bolt.alpha = 0;
          ctx.vfxLayer.addChild(bolt);
          tl.to(bolt, { alpha: 0.96, duration: 0.06 }, impactAt - 0.01);
          tl.to(bolt.scale, { y: vfxScale, duration: 0.095, ease: 'power2.out' }, impactAt - 0.01);
          tl.to(bolt, { alpha: 0, duration: 0.22, ease: 'power2.out' }, impactAt + 0.07);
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
        const wave = makeSprite(ctx.atlas.waterWave, ax + dir * 108, ay + 31, 0.5, 0.55);
        if (wave) {
          wave.scale.set(dir * 0.68 * vfxScale, 0.68 * vfxScale);
          wave.alpha = 0;
          ctx.vfxLayer.addChild(wave);
          tl.set(wave, { alpha: 1 }, 0.18);
          tl.to(wave, { x: dx, duration: travelDur, ease: 'sine.in' }, 0.18);
          tl.to(wave, { y: dbY - 32, duration: travelDur * 0.5, ease: 'sine.in' }, 0.18);
          tl.to(wave, { y: dy + 6, duration: travelDur * 0.5, ease: 'sine.out' }, 0.18 + travelDur * 0.5);
          tl.to(wave.scale, { x: dir * 1.28 * vfxScale, y: 1.2 * vfxScale, duration: 0.22 }, impactAt);
          tl.to(wave, { alpha: 0, duration: 0.22 }, impactAt + 0.14);
        }
      } else if (family === 'grass') {
        const whirl = makeSprite(ctx.atlas.leafWhirl, ax + dir * 98, ay + 16, 0.5, 0.5);
        if (whirl) {
          whirl.scale.set(0.45 * vfxScale);
          whirl.alpha = 0;
          ctx.vfxLayer.addChild(whirl);
          tl.set(whirl, { alpha: 1 }, 0.18);
          tl.to(whirl, { x: dx, rotation: dir * Math.PI * 1.15, duration: travelDur, ease: 'sine.inOut' }, 0.18);
          tl.to(whirl, { y: Math.min(ay, dy) - 75, duration: travelDur * 0.46, ease: 'sine.out' }, 0.18);
          tl.to(whirl, { y: dy, duration: travelDur * 0.54, ease: 'sine.in' }, 0.18 + travelDur * 0.46);
          tl.to(whirl.scale, { x: 1.24 * vfxScale, y: 1.24 * vfxScale, duration: 0.2, ease: 'power2.out' }, impactAt);
          tl.to(whirl, { rotation: dir * Math.PI * 1.72, alpha: 0, duration: 0.3 }, impactAt + 0.06);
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
          tl.to(vortex, { rotation: dir * Math.PI * 1.72, alpha: 0, duration: 0.28 }, impactAt + 0.08);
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
        );
      }

      spawnPedestalShock(ctx, tl, impactAt, dbX, dbY, cue.gentle ? 0.4 : cue.isCrit ? 1 : 0.75, colors.mid);
      spawnEmberParticles(
        ctx,
        tl,
        impactAt,
        contact ? dx - dir * 100 : dx,
        contact ? dy + 28 : dy,
        colors,
        Math.max(3, Math.round((cue.gentle ? 6 : cue.isCrit ? 20 : 14) * particleScale)),
        cue.gentle ? 52 : cue.isCrit ? 155 : 120,
        useAddBlend,
      );

      tl.add(() => {
        if (ctx.signal.aborted || ctx.slotSignal?.aborted) return;
        ctx.onImpactApplyHp();
        ctx.onImpactHudShake?.(cue.defenderSide, heavyHudHit);
      }, impactAt);

      applyHitReaction(ctx, tl, impactAt, defender, cue.defenderSide, hurtTex, cue.defenderHurtAssetPath, dir, {
        isCrit: cue.isCrit,
        isStrong: cue.effectivenessTag === 'strong',
        isUltimate,
        isWeak: cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune',
      });

      spawnArtDamagePopup(ctx, tl, impactAt + 0.075, dx - dir * 60, Math.max(227, dy - 106), {
        amount: cue.damage,
        sign: '-',
        isCrit: cue.isCrit,
        tag: cue.effectivenessTag,
        dir,
        cameraZoom: activeZoom,
      });
      pullBackAt = impactAt + (usePanZoomCloseUp ? 0.53 : 0.46);
    }

    // Settle back to the two-shot before accepting the next choice.
    pullCameraBackToWide(ctx.cameraRig, tl, pullBackAt, usePanZoomCloseUp ? 0.28 : 0.2, reduced);
    tl.to(dim, { alpha: 0, duration: 0.24, ease: 'power2.out' }, pullBackAt);
  });
}
