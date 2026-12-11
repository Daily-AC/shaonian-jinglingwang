/**
 * Hand-Painted 2D Anime Skill VFX & 4-Stage Battle Camera Choreography Engine (V2 1.2).
 *
 * Uses 16 true-alpha cel-shaded VFX cutouts (`public/assets/v2/battle/vfx/*.png`) combined
 * with WebGL additive energy glow, dynamic anime camera cut-ins (`cameraRig`), attacker
 * afterimage trails, oblique comic skill callouts, airborne knockback arcs, and iconic
 * 2014 《少年精灵王》 cyan-ink `暴击` / golden-burst `克制` damage splashes.
 */

import gsap from 'gsap';
import { Container, Graphics, Sprite, Text, TextStyle, type Texture } from 'pixi.js';
import { createV2Timeline, type V2QualityState } from '../runtime/qualityManager.ts';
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
  getFighter: (side: 'player' | 'enemy') => FighterVisualRef | null;
  onImpactApplyHp: () => void;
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

function makeSprite(
  tex: Texture | null,
  x: number,
  y: number,
  anchorX = 0.5,
  anchorY = 0.5,
): Sprite | null {
  if (!tex) return null;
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
  const tx = STAGE_W / 2 + (STAGE_W / 2 - focusX) * (zoom - 1) * 0.78;
  const ty = STAGE_H / 2 + (STAGE_H / 2 - focusY) * (zoom - 1) * 0.52;
  tl.to(cameraRig.scale, { x: zoom, y: zoom, duration, ease: 'power2.out' }, atSec);
  tl.to(cameraRig, { x: tx, y: ty, duration, ease: 'power2.out' }, atSec);
}

function resetCameraFocus(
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
  const steps = 8;
  const stepDur = 0.032;
  for (let i = 0; i < steps; i += 1) {
    const decay = Math.pow(1 - i / steps, 1.2);
    const sx = (i % 2 === 0 ? 1 : -1) * magnitude * decay;
    const sy = (i % 3 === 0 ? -0.68 : 0.62) * magnitude * decay;
    tl.to(cameraRoot, { x: sx, y: sy, duration: stepDur, ease: 'none' }, atSec + i * stepDur);
  }
  tl.to(cameraRoot, { x: 0, y: 0, duration: 0.06, ease: 'power2.out' }, atSec + steps * stepDur);
}

/** Dramatic anime speedlines around screen edges focused on target optical core */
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
  const rays = 26;
  for (let i = 0; i < rays; i += 1) {
    const angle = (Math.PI * 2 * i) / rays + (i % 2 === 0 ? 0.03 : -0.02);
    const innerR = 230 + (i % 3) * 48;
    const outerR = 880;
    const spread = 0.022 + (i % 2) * 0.014;
    lines
      .poly([
        cx + Math.cos(angle) * innerR,
        cy + Math.sin(angle) * innerR,
        cx + Math.cos(angle - spread) * outerR,
        cy + Math.sin(angle - spread) * outerR,
        cx + Math.cos(angle + spread) * outerR,
        cy + Math.sin(angle + spread) * outerR,
      ])
      .fill({ color: i % 3 === 0 ? 0xffffff : color, alpha: 0.34 });
  }
  if (useAddBlend) lines.blendMode = 'add';
  lines.alpha = 0;
  layer.addChild(lines);

  tl.to(lines, { alpha: 0.9, duration: 0.06, ease: 'power2.out' }, atSec);
  tl.to(lines, { alpha: 0, duration: Math.max(0.16, duration - 0.06), ease: 'power2.in' }, atSec + 0.08);
}

/** Oblique anime skill callout ribbon sweeping across upper mid-stage */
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
  const exitX = attackerSide === 'player' ? 470 : STAGE_W - 470;
  group.position.set(reduced ? targetX : startX, 152);
  group.alpha = 0;
  layer.addChild(group);

  // Slanted metallic comic ribbon behind text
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

  tl.to(group, { x: targetX, alpha: 1, duration: reduced ? 0.08 : 0.14, ease: 'back.out(1.45)' }, 0.01);
  tl.to(group, { x: exitX, alpha: 0, duration: 0.14, ease: 'power2.in' }, 0.46);
}

/** Ground pedestal dust & shockwave crest (`vfx_ground_shock.png`) */
function spawnPedestalShock(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  atSec: number,
  x: number,
  y: number,
  scaleEnd: number,
  tintColor?: number,
): void {
  const shock = makeSprite(ctx.atlas.groundShock, x, y + 6, 0.5, 0.55);
  if (!shock) return;
  if (tintColor !== undefined) shock.tint = tintColor;
  shock.scale.set(scaleEnd * 0.25);
  shock.alpha = 0;
  ctx.groundVfxLayer.addChild(shock);

  tl.set(shock, { alpha: 0.95 }, atSec);
  tl.to(shock.scale, { x: scaleEnd, y: scaleEnd, duration: 0.24, ease: 'power2.out' }, atSec);
  tl.to(shock, { alpha: 0, duration: 0.22, ease: 'power2.in' }, atSec + 0.1);
}

/** Spawn glowing afterimage ghosts trailing attacker's rush */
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

    const t = startAt + idx * 0.042;
    tl.set(ghost, { alpha: 0.62 - idx * 0.1 }, t);
    tl.to(ghost, { alpha: 0, duration: 0.22, ease: 'power2.out' }, t + 0.02);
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
    const rx = 6 + (i % 4) * 2.8;
    const ry = 2.4 + (i % 3) * 1.1;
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
        y: y + Math.sin(angle) * dist - 14,
        alpha: 0,
        duration: 0.36 + (i % 3) * 0.05,
        ease: 'power2.out',
      },
      atSec,
    );
    tl.to(p.scale, { x: 0.18, y: 0.18, duration: 0.36, ease: 'power2.in' }, atSec);
  }
}

/** Iconic 2014 《少年精灵王》 comic cyan-ink `暴击` / golden-boom `克制` damage splash */
function spawnComicDamagePopup(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  atSec: number,
  x: number,
  y: number,
  cue: V2BattleAttackCue,
): void {
  const popupGroup = new Container();
  popupGroup.position.set(x, y - 24);
  popupGroup.alpha = 0;
  popupGroup.scale.set(0.32);
  ctx.popupLayer.addChild(popupGroup);

  if (cue.damage > 0) {
    // Iconic cyan ink splash on Crit (`battle_07` / `battle_14` / `battle_28`), golden starburst on Super-Effective (`battle_08`)
    const splashTex = cue.isCrit
      ? ctx.atlas.impactCyanSplash
      : cue.effectivenessTag === 'strong'
        ? ctx.atlas.impactGoldBoom
        : null;
    if (splashTex) {
      const splash = new Sprite(splashTex);
      splash.anchor.set(0.5, 0.5);
      splash.scale.set(cue.isCrit ? 1.12 : 0.96);
      popupGroup.addChild(splash);
    }

    const prefix = cue.isCrit
      ? '暴击 '
      : cue.effectivenessTag === 'strong'
        ? '克制 '
        : cue.effectivenessTag === 'immune'
          ? '无效 '
          : '';
    const fill = cue.isCrit
      ? '#FFE23B'
      : cue.effectivenessTag === 'strong'
        ? '#FFA826'
        : cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune'
          ? '#DCE5F2'
          : '#FFF8E1';

    const mainText = new Text({
      text: `${prefix}-${cue.damage}`,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: cue.isCrit ? 48 : cue.effectivenessTag === 'strong' ? 42 : 34,
        fontWeight: '900',
        fontStyle: 'italic',
        fill,
        stroke: { color: cue.isCrit ? '#6F0F0C' : '#240E04', width: 8, join: 'round' },
        dropShadow: { color: '#000000', alpha: 0.85, blur: 6, distance: 4, angle: Math.PI / 2 },
      }),
    });
    mainText.anchor.set(0.5, 0.5);
    popupGroup.addChild(mainText);

    if (cue.effectivenessLabel && cue.effectivenessTag !== 'immune') {
      const subText = new Text({
        text: cue.effectivenessLabel,
        style: new TextStyle({
          fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
          fontSize: 17,
          fontWeight: '900',
          fill: cue.effectivenessTag === 'strong' ? '#FFF094' : '#E2E8F0',
          stroke: { color: '#1C0D04', width: 5, join: 'round' },
        }),
      });
      subText.anchor.set(0.5, 0.5);
      subText.position.set(0, 34);
      popupGroup.addChild(subText);
    }
  } else if (cue.healAmount > 0) {
    const healText = new Text({
      text: `+${cue.healAmount} HP`,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: 36,
        fontWeight: '900',
        fontStyle: 'italic',
        fill: '#4ADE80',
        stroke: { color: '#063218', width: 7, join: 'round' },
      }),
    });
    healText.anchor.set(0.5, 0.5);
    popupGroup.addChild(healText);
  } else if (cue.statDeltaSummary) {
    const statText = new Text({
      text: cue.statDeltaSummary,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: 25,
        fontWeight: '900',
        fill: '#FFE57A',
        stroke: { color: '#241004', width: 6, join: 'round' },
      }),
    });
    statText.anchor.set(0.5, 0.5);
    popupGroup.addChild(statText);
  }

  tl.set(popupGroup, { alpha: 1 }, atSec);
  tl.to(popupGroup.scale, { x: 1.2, y: 1.2, duration: 0.13, ease: 'back.out(2.8)' }, atSec);
  tl.to(popupGroup.scale, { x: 1, y: 1, duration: 0.1, ease: 'power2.out' }, atSec + 0.13);
  tl.to(popupGroup, { y: y - 78, duration: 0.62, ease: 'power1.out' }, atSec + 0.14);
  tl.to(popupGroup, { alpha: 0, duration: 0.24, ease: 'power2.in' }, atSec + 0.54);
}

/** Cleanup all transient VFX layers and kill any dangling GSAP tweens on their children */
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

/**
 * Play full 4-stage 2014 anime RPG battle choreography with hand-painted VFX cutouts,
 * dynamic battle camera cut-ins, attacker afterimages, hit-stop, airborne knockback,
 * and comic damage splashes.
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
  const colors = FAMILY_COLORS[family];
  const reduced = ctx.quality.reducedMotionActive;
  const particleScale = ctx.quality.particleDensity;
  const useAddBlend = ctx.quality.tier !== 'low';
  const dir = cue.attackerSide === 'player' ? 1 : -1;
  const isUltimate = cue.skill.power >= 100;

  // =========================================================================
  // Branch A: Status / Heal / Stat-Buff / Weather Change Choreography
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
      const tl = createV2Timeline({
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

      // Dramatic spotlight veil + oblique skill callout
      const dim = new Graphics();
      dim.rect(0, 0, STAGE_W, STAGE_H).fill({ color: 0x050914, alpha: 1 });
      dim.alpha = 0;
      ctx.cinemaLayer.addChild(dim);
      tl.to(dim, { alpha: 0.36, duration: 0.14 }, 0);
      tl.to(dim, { alpha: 0, duration: 0.24 }, 0.72);

      spawnSkillCallout(ctx.calloutLayer, tl, cue.attackerSide, cue.skill.name, colors.hex, colors.mid, reduced);
      addCameraFocus(ctx.cameraRig, tl, 0, target.opticalX, target.opticalY, 1.12, 0.22, reduced);

      // Weather change surge (e.g. `烈日炎阳` floods the entire arena with golden sunbeams!)
      if (cue.skill.weather) {
        const sunTint = cue.skill.weather === 'sunny' ? 0xffc83b : cue.skill.weather === 'snow' ? 0x7dd3fc : colors.mid;
        const flood = new Graphics();
        flood.rect(0, 0, STAGE_W, STAGE_H).fill({ color: sunTint, alpha: 0.26 });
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

      // Pedestal shockwave + Hand-painted Aura Pillar / Healing Ribbons
      spawnPedestalShock(ctx, tl, 0.12, target.baseX, target.baseY, 0.92, colors.mid);

      const auraTex = cue.healAmount > 0 ? ctx.atlas.healPetals : ctx.atlas.buffPillar;
      const aura = makeSprite(auraTex, target.baseX, target.baseY + 8, 0.5, 0.92);
      if (aura) {
        if (cue.healAmount <= 0 && !targetsSelf) {
          aura.tint = 0xe879f9; // Debuff magenta-violet tint
        } else if (cue.healAmount <= 0 && family === 'fire') {
          aura.tint = 0xffb347;
        }
        aura.scale.set(0.55, 0.2);
        aura.alpha = 0;
        ctx.vfxLayer.addChild(aura);

        tl.to(aura, { alpha: 0.96, duration: 0.14 }, 0.12);
        tl.to(aura.scale, { x: 1.05, y: 1.08, duration: 0.34, ease: 'back.out(1.4)' }, 0.12);
        tl.to(aura, { y: target.baseY - 18, alpha: 0, duration: 0.32, ease: 'power2.in' }, 0.54);
      }

      // Concentration star flare on target (subtle warm glint, never blinding blowout)
      const glint = makeSprite(ctx.atlas.chargeStar, target.opticalX, target.opticalY, 0.5, 0.5);
      if (glint) {
        glint.tint = colors.core;
        glint.scale.set(0.15);
        glint.alpha = 0;
        if (useAddBlend) glint.blendMode = 'add';
        ctx.vfxLayer.addChild(glint);
        tl.to(glint, { alpha: 0.72, rotation: Math.PI * 0.5, duration: 0.24 }, 0.16);
        tl.to(glint.scale, { x: 0.56, y: 0.56, duration: 0.24, ease: 'power2.out' }, 0.16);
        tl.to(glint, { alpha: 0, duration: 0.24 }, 0.44);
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
      spawnComicDamagePopup(ctx, tl, 0.26, target.opticalX, target.opticalY, cue);
      resetCameraFocus(ctx.cameraRig, tl, 0.68, 0.26, reduced);
    });
    return;
  }

  // =========================================================================
  // Branch B: Offensive Attack 4-Stage Anime Choreography
  // =========================================================================
  await new Promise<void>((resolve) => {
    const tl = createV2Timeline({
      onComplete: () => {
        clearAllVfxLayers(ctx);
        ctx.cameraRig.scale.set(1);
        ctx.cameraRig.position.set(STAGE_W / 2, STAGE_H / 2);
        ctx.cameraRoot.position.set(0, 0);
        attacker.visualWrap.position.set(0, 0);
        attacker.visualWrap.rotation = 0;
        attacker.sprite.scale.set(attacker.baseScaleX, attacker.baseScaleY);
        defender.visualWrap.position.set(0, 0);
        defender.visualWrap.rotation = 0;
        defender.sprite.tint = 0xffffff;
        defender.sprite.scale.set(defender.baseScaleX, defender.baseScaleY);
        resolve();
      },
    });

    // Stage 0: Dramatic spotlight dim + Skill Callout Ribbon + Attacker Cut-In Zoom (0.00s -> 0.22s)
    const dim = new Graphics();
    dim.rect(0, 0, STAGE_W, STAGE_H).fill({ color: 0x050914, alpha: 1 });
    dim.alpha = 0;
    ctx.cinemaLayer.addChild(dim);
    const dimPeak = isUltimate || family === 'electric' || cue.isCrit ? 0.52 : 0.36;
    tl.to(dim, { alpha: dimPeak, duration: 0.14, ease: 'power2.out' }, 0);

    spawnSkillCallout(ctx.calloutLayer, tl, cue.attackerSide, cue.skill.name, colors.hex, colors.mid, reduced);
    addCameraFocus(ctx.cameraRig, tl, 0, attacker.opticalX, attacker.opticalY, 1.12, 0.18, reduced);

    // Stage 1: Anticipation crouch + Hand-Painted 8-Pointed Concentration Glint + Dust Kick
    if (!reduced) {
      tl.to(attacker.visualWrap, { x: -dir * 26, y: 6, duration: 0.14, ease: 'power2.out' }, 0.02);
      tl.to(
        attacker.sprite.scale,
        { x: attacker.baseScaleX * 1.1, y: attacker.baseScaleY * 0.88, duration: 0.14, ease: 'power2.out' },
        0.02,
      );
    }
    spawnPedestalShock(ctx, tl, 0.06, attacker.baseX, attacker.baseY, 0.72, colors.mid);

    const chargeGlint = makeSprite(ctx.atlas.chargeStar, attacker.opticalX, attacker.opticalY, 0.5, 0.5);
    if (chargeGlint) {
      chargeGlint.tint = colors.core;
      chargeGlint.scale.set(0.14);
      chargeGlint.alpha = 0;
      if (useAddBlend) chargeGlint.blendMode = 'add';
      ctx.vfxLayer.addChild(chargeGlint);
      tl.to(chargeGlint, { alpha: 1, rotation: dir * Math.PI * 0.45, duration: 0.16, ease: 'power2.out' }, 0.02);
      tl.to(chargeGlint.scale, { x: 0.92, y: 0.92, duration: 0.16, ease: 'back.out(2)' }, 0.02);
      tl.to(chargeGlint, { alpha: 0, duration: 0.12 }, 0.17);
    }

    // Determine exact signature choreography archetype
    const isFlying = cue.skill.type === '飞';
    const isFighting = cue.skill.type === '斗' || cue.skill.type === '普';
    const isMeleeRush =
      cue.skill.category === '物理' && family !== 'earth' && family !== 'electric' && !isFlying;

    let impactAt: number;

    // Stage 2: Hand-Painted Elemental & Kinetic Delivery
    if (isMeleeRush && family === 'fire') {
      // FLAME RUSH / HELL CHARIOT (`烈焰冲锋`, `地狱战车`):
      // Blazing fireball cloak + 3 crimson afterimages + parabolic slam + inferno burst!
      impactAt = 0.42;
      const rushDx = (defender.opticalX - attacker.opticalX) * 0.68;
      const rushDy = (defender.opticalY - attacker.opticalY) * 0.16;

      spawnAfterimages(ctx, tl, attacker, 0.2, rushDx, rushDy, colors.mid, reduced, useAddBlend);

      if (!reduced) {
        tl.to(attacker.visualWrap, { x: rushDx, y: rushDy - 24, duration: 0.12, ease: 'power2.in' }, 0.2);
        tl.to(attacker.visualWrap, { y: rushDy + 4, duration: 0.1, ease: 'power3.in' }, 0.32);
        tl.to(
          attacker.sprite.scale,
          { x: attacker.baseScaleX * 0.9, y: attacker.baseScaleY * 1.12, duration: 0.18 },
          0.2,
        );
      }

      // Roaring cel-shaded fireball cloaking the attacker into defender
      const fire = makeSprite(ctx.atlas.fireBurst, attacker.opticalX, attacker.opticalY, 0.65, 0.5);
      if (fire) {
        const baseS = isUltimate ? 1.08 : 0.88;
        fire.scale.set(dir * baseS * 0.4, baseS * 0.4);
        fire.alpha = 0;
        ctx.vfxLayer.addChild(fire);
        tl.to(fire, { alpha: 1, duration: 0.06 }, 0.18);
        tl.to(fire.scale, { x: dir * baseS, y: baseS, duration: 0.14, ease: 'power2.out' }, 0.18);
        tl.to(
          fire,
          { x: defender.opticalX + dir * 24, y: defender.opticalY, duration: 0.24, ease: 'power3.in' },
          0.19,
        );
        tl.to(fire.scale, { x: dir * baseS * 1.42, y: baseS * 1.42, duration: 0.14, ease: 'power2.out' }, impactAt);
        tl.to(fire, { alpha: 0, duration: 0.22, ease: 'power2.in' }, impactAt + 0.12);
      }

      // Secondary slash / detonation burst at impact
      const boom = makeSprite(ctx.atlas.impactGoldBoom, defender.opticalX, defender.opticalY, 0.5, 0.5);
      if (boom) {
        boom.scale.set(0.25);
        boom.alpha = 0;
        ctx.vfxLayer.addChild(boom);
        tl.set(boom, { alpha: 1 }, impactAt);
        tl.to(boom.scale, { x: isUltimate ? 1.38 : 1.05, y: isUltimate ? 1.38 : 1.05, duration: 0.18, ease: 'back.out(1.7)' }, impactAt);
        tl.to(boom, { alpha: 0, rotation: 0.25, duration: 0.22, ease: 'power2.in' }, impactAt + 0.12);
      }

      if (!reduced) {
        tl.to(attacker.visualWrap, { x: 0, y: 0, duration: 0.28, ease: 'power2.out' }, impactAt + 0.16);
        tl.to(
          attacker.sprite.scale,
          { x: attacker.baseScaleX, y: attacker.baseScaleY, duration: 0.24, ease: 'power2.out' },
          impactAt + 0.16,
        );
      }
    } else if (isMeleeRush && isFighting) {
      // METEOR ENERGY FIST (`蛮斗` / `流星拳` / `撞击`):
      // Afterimage dash + iconic blazing martial fist with concentric sonic rings (`battle_26`!)
      impactAt = 0.4;
      const rushDx = (defender.opticalX - attacker.opticalX) * 0.62;
      spawnAfterimages(ctx, tl, attacker, 0.2, rushDx, 0, 0xf97316, reduced, useAddBlend);
      if (!reduced) {
        tl.to(attacker.visualWrap, { x: rushDx, y: -10, duration: 0.18, ease: 'power3.in' }, 0.2);
      }

      const fist = makeSprite(ctx.atlas.energyFist, attacker.opticalX + dir * 40, attacker.opticalY, 0.65, 0.5);
      if (fist) {
        fist.scale.set(dir * 0.45, 0.45);
        fist.alpha = 0;
        ctx.vfxLayer.addChild(fist);
        tl.to(fist, { alpha: 1, duration: 0.05 }, 0.22);
        tl.to(fist, { x: defender.opticalX + dir * 18, y: defender.opticalY, duration: 0.18, ease: 'power3.in' }, 0.22);
        tl.to(fist.scale, { x: dir * 1.18, y: 1.18, duration: 0.18, ease: 'power2.out' }, 0.22);
        tl.to(fist.scale, { x: dir * 1.42, y: 1.42, duration: 0.14 }, impactAt);
        tl.to(fist, { alpha: 0, duration: 0.2 }, impactAt + 0.1);
      }

      if (!reduced) {
        tl.to(attacker.visualWrap, { x: 0, y: 0, duration: 0.28, ease: 'power2.out' }, impactAt + 0.15);
        tl.to(attacker.sprite.scale, { x: attacker.baseScaleX, y: attacker.baseScaleY, duration: 0.24 }, impactAt + 0.15);
      }
    } else if (isMeleeRush || family === 'steel') {
      // HIGH-SPEED TWIN CRESCENT SLASH (`铁爪` / `利爪` / Physical Cleave)
      impactAt = 0.4;
      const rushDx = (defender.opticalX - attacker.opticalX) * 0.6;
      if (isMeleeRush) {
        spawnAfterimages(ctx, tl, attacker, 0.2, rushDx, 0, colors.mid, reduced, useAddBlend);
        if (!reduced) {
          tl.to(attacker.visualWrap, { x: rushDx, y: -12, duration: 0.18, ease: 'power3.in' }, 0.2);
        }
      }

      // Dual crossed hand-painted crescent slashes
      for (let s = 0; s < 2; s += 1) {
        const slash = makeSprite(ctx.atlas.slashArc, defender.opticalX, defender.opticalY, 0.5, 0.5);
        if (!slash) continue;
        slash.scale.set(s === 0 ? dir * 0.35 : -dir * 0.35, 0.35);
        slash.rotation = s === 0 ? -0.25 : 0.42;
        slash.alpha = 0;
        ctx.vfxLayer.addChild(slash);
        const t = impactAt - 0.04 + s * 0.065;
        tl.set(slash, { alpha: 1 }, t);
        tl.to(slash.scale, { x: (s === 0 ? dir : -dir) * 1.15, y: 1.15, duration: 0.16, ease: 'power3.out' }, t);
        tl.to(slash, { alpha: 0, duration: 0.2, ease: 'power2.in' }, t + 0.11);
      }

      if (!reduced) {
        tl.to(attacker.visualWrap, { x: 0, y: 0, duration: 0.28, ease: 'power2.out' }, impactAt + 0.16);
        tl.to(attacker.sprite.scale, { x: attacker.baseScaleX, y: attacker.baseScaleY, duration: 0.24 }, impactAt + 0.16);
      }
    } else if (family === 'electric') {
      // SKY-SPLITTING PLASMA THUNDERBOLT COLUMN (`雷击` / `闪电`)
      impactAt = 0.38;
      for (let b = 0; b < 2; b += 1) {
        const bolt = makeSprite(
          ctx.atlas.lightningBolt,
          defender.opticalX + (b === 0 ? 0 : dir * 24),
          defender.baseY - 12,
          0.5,
          0.92,
        );
        if (!bolt) continue;
        bolt.scale.set(b === 0 ? 1.12 : -0.82, 1.55);
        bolt.alpha = 0;
        ctx.vfxLayer.addChild(bolt);
        const bt = impactAt - 0.06 + b * 0.05;
        tl.to(bolt, { alpha: 1, duration: 0.03 }, bt);
        tl.to(bolt, { alpha: 0.22, duration: 0.03 }, bt + 0.04);
        tl.to(bolt, { alpha: 1, duration: 0.03 }, bt + 0.08);
        tl.to(bolt, { alpha: 0, duration: 0.18, ease: 'power2.in' }, bt + 0.14);
      }
    } else if (family === 'earth') {
      // SEISMIC MAGMA-CRACKED ROCK ERUPTION (`地突` / `地震`)
      impactAt = 0.42;
      addCameraTraumaShake(ctx.cameraRoot, tl, 0.22, 4.5, reduced); // Pre-quake rumble!
      const rocks = makeSprite(ctx.atlas.rockEruption, defender.baseX, defender.baseY + 12, 0.5, 0.9);
      if (rocks) {
        rocks.scale.set(0.96, 0.08);
        rocks.alpha = 0;
        ctx.vfxLayer.addChild(rocks);
        tl.set(rocks, { alpha: 1 }, impactAt - 0.08);
        tl.to(rocks.scale, { x: 1.08, y: 1.08, duration: 0.14, ease: 'back.out(2.1)' }, impactAt - 0.08);
        tl.to(rocks, { alpha: 0, duration: 0.26, ease: 'power2.in' }, impactAt + 0.24);
      }
    } else if (family === 'ice') {
      // GLACIER ICE LANCES BARRAGE (`急冻寒流` / `冰雪`)
      impactAt = 0.42;
      const shardOffsets = [
        { ox: -36, oy: 6, sc: 0.72, rot: -0.22, dt: -0.08 },
        { ox: 26, oy: 10, sc: 0.86, rot: 0.18, dt: -0.04 },
        { ox: 0, oy: 0, sc: 1.08, rot: 0, dt: 0 },
      ];
      for (const s of shardOffsets) {
        const ice = makeSprite(ctx.atlas.iceShards, defender.baseX + s.ox, defender.baseY + s.oy, 0.5, 0.85);
        if (!ice) continue;
        ice.scale.set(dir * s.sc * 0.2, s.sc * 0.2);
        ice.rotation = s.rot;
        ice.alpha = 0;
        ctx.vfxLayer.addChild(ice);
        const t = impactAt + s.dt;
        tl.set(ice, { alpha: 1 }, t);
        tl.to(ice.scale, { x: dir * s.sc, y: s.sc, duration: 0.14, ease: 'back.out(1.9)' }, t);
        tl.to(ice, { alpha: 0, duration: 0.24, ease: 'power2.in' }, impactAt + 0.2);
      }
    } else if (isFlying) {
      // GALE WIND CYCLONE TORNADO (`夏鲁鲁` / `暴风` / Flying skills)
      impactAt = 0.44;
      const cyclone = makeSprite(ctx.atlas.windCyclone, attacker.opticalX, attacker.baseY - 40, 0.5, 0.75);
      if (cyclone) {
        cyclone.scale.set(0.35);
        cyclone.alpha = 0;
        ctx.vfxLayer.addChild(cyclone);
        tl.to(cyclone, { alpha: 0.96, duration: 0.08 }, 0.18);
        tl.to(cyclone, { x: defender.baseX, y: defender.baseY - 22, duration: 0.26, ease: 'power2.in' }, 0.18);
        tl.to(cyclone.scale, { x: 1.24, y: 1.28, duration: 0.26, ease: 'power2.out' }, 0.18);
        tl.to(cyclone, { alpha: 0, y: defender.baseY - 96, duration: 0.28, ease: 'power2.in' }, impactAt + 0.14);
      }
    } else if (family === 'water') {
      // SURGING HYDRO TORRENT WAVE (`水枪` / `潮汐`)
      impactAt = 0.44;
      const wave = makeSprite(ctx.atlas.waterWave, attacker.opticalX, attacker.opticalY + 12, 0.5, 0.55);
      if (wave) {
        wave.scale.set(dir * 0.42, 0.42);
        wave.alpha = 0;
        ctx.vfxLayer.addChild(wave);
        tl.to(wave, { alpha: 1, duration: 0.08 }, 0.18);
        tl.to(wave, { x: defender.opticalX, y: defender.opticalY + 8, duration: 0.26, ease: 'power2.in' }, 0.18);
        tl.to(wave.scale, { x: dir * 1.18, y: 1.18, duration: 0.26, ease: 'power2.out' }, 0.18);
        tl.to(wave.scale, { x: dir * 1.44, y: 1.32, duration: 0.18 }, impactAt);
        tl.to(wave, { alpha: 0, duration: 0.22, ease: 'power2.in' }, impactAt + 0.12);
      }
    } else if (family === 'grass') {
      // RAZOR LEAF CYCLONE + NATURE JUDGMENT PILLAR (`制裁` / `飞叶` / `草晶兽`)
      impactAt = 0.44;
      const whirl = makeSprite(ctx.atlas.leafWhirl, attacker.opticalX, attacker.opticalY, 0.5, 0.5);
      if (whirl) {
        whirl.scale.set(0.38);
        whirl.alpha = 0;
        ctx.vfxLayer.addChild(whirl);
        tl.to(whirl, { alpha: 1, duration: 0.08 }, 0.18);
        tl.to(
          whirl,
          { x: defender.opticalX, y: defender.opticalY, rotation: dir * Math.PI * 2.4, duration: 0.28, ease: 'power2.in' },
          0.18,
        );
        tl.to(whirl.scale, { x: 1.24, y: 1.24, duration: 0.28, ease: 'power2.out' }, 0.18);
        tl.to(whirl, { rotation: dir * Math.PI * 3.8, alpha: 0, duration: 0.28, ease: 'power2.out' }, impactAt + 0.06);
      }
      // Nature pillar erupting beneath defender on impact (especially dramatic for `制裁`!)
      const pillar = makeSprite(ctx.atlas.buffPillar, defender.baseX, defender.baseY + 8, 0.5, 0.92);
      if (pillar) {
        pillar.tint = 0x86efac;
        pillar.scale.set(0.7, 0.15);
        pillar.alpha = 0;
        ctx.vfxLayer.addChild(pillar);
        tl.set(pillar, { alpha: 0.92 }, impactAt - 0.03);
        tl.to(pillar.scale, { x: 1.05, y: 1.15, duration: 0.18, ease: 'back.out(1.5)' }, impactAt - 0.03);
        tl.to(pillar, { alpha: 0, duration: 0.26, ease: 'power2.in' }, impactAt + 0.16);
      }
    } else if (family === 'fire') {
      // SPECIAL FIREBALL VOLLEY (`喷射火焰` / `大字爆`)
      impactAt = 0.44;
      const fb = makeSprite(ctx.atlas.fireBurst, attacker.opticalX, attacker.opticalY, 0.65, 0.5);
      if (fb) {
        fb.scale.set(dir * 0.4, 0.4);
        fb.alpha = 0;
        ctx.vfxLayer.addChild(fb);
        tl.to(fb, { alpha: 1, duration: 0.06 }, 0.18);
        tl.to(fb, { x: defender.opticalX, y: defender.opticalY, duration: 0.26, ease: 'power2.in' }, 0.18);
        tl.to(fb.scale, { x: dir * 1.15, y: 1.15, duration: 0.26 }, 0.18);
        tl.to(fb.scale, { x: dir * 1.48, y: 1.48, duration: 0.14 }, impactAt);
        tl.to(fb, { alpha: 0, duration: 0.22 }, impactAt + 0.1);
      }
    } else {
      // ARCANE / DRAGON / GHOST / PSYCHIC COSMIC VORTEX BEAM
      impactAt = 0.44;
      const vortex = makeSprite(ctx.atlas.arcaneVortex, attacker.opticalX, attacker.opticalY, 0.5, 0.5);
      if (vortex) {
        vortex.scale.set(0.32);
        vortex.alpha = 0;
        ctx.vfxLayer.addChild(vortex);
        tl.to(vortex, { alpha: 1, duration: 0.08 }, 0.18);
        tl.to(
          vortex,
          { x: defender.opticalX, y: defender.opticalY, rotation: dir * Math.PI * 2.5, duration: 0.26, ease: 'power2.in' },
          0.18,
        );
        tl.to(vortex.scale, { x: 1.18, y: 1.18, duration: 0.26 }, 0.18);
        tl.to(vortex.scale, { x: 1.52, y: 1.52, duration: 0.14 }, impactAt);
        tl.to(vortex, { alpha: 0, rotation: dir * Math.PI * 4.0, duration: 0.24 }, impactAt + 0.1);
      }
    }

    // Restore attacker wind-up posture for non-melee casts
    if (!reduced && !isMeleeRush) {
      tl.to(attacker.visualWrap, { x: 0, y: 0, duration: 0.24, ease: 'power2.out' }, 0.24);
      tl.to(
        attacker.sprite.scale,
        { x: attacker.baseScaleX, y: attacker.baseScaleY, duration: 0.22, ease: 'power2.out' },
        0.24,
      );
    }

    // =========================================================================
    // Stage 3: Impact Close-Up Zoom + Hit-Stop + Speedlines + Airborne Recoil
    // =========================================================================
    const hitStop = reduced ? 0 : cue.isCrit ? 0.115 : cue.effectivenessTag === 'strong' ? 0.08 : 0.045;
    const shakeMag = cue.isCrit ? 14 : cue.effectivenessTag === 'strong' || isUltimate ? 9.5 : cue.effectivenessTag === 'immune' ? 2.5 : 5.5;

    // Dramatic close-up push on defender right at impact!
    addCameraFocus(
      ctx.cameraRig,
      tl,
      impactAt - 0.04,
      defender.opticalX,
      defender.opticalY,
      cue.isCrit || isUltimate ? 1.18 : 1.14,
      0.14,
      reduced,
    );

    // 2-frame crisp impact flash veil
    if (!reduced) {
      const flash = new Graphics();
      flash.rect(0, 0, STAGE_W, STAGE_H).fill({ color: cue.isCrit ? 0xe0f7ff : colors.core, alpha: 0.42 });
      if (useAddBlend) flash.blendMode = 'add';
      flash.alpha = 0;
      ctx.cinemaLayer.addChild(flash);
      tl.set(flash, { alpha: 1 }, impactAt);
      tl.to(flash, { alpha: 0, duration: 0.12, ease: 'power2.out' }, impactAt + 0.03);
    }

    // Radial anime speedlines on Crit / Super-Effective / Ultimate
    if (cue.isCrit || cue.effectivenessTag === 'strong' || isUltimate) {
      spawnAnimeSpeedlines(
        ctx.cinemaLayer,
        tl,
        impactAt - 0.02,
        defender.opticalX,
        defender.opticalY,
        cue.isCrit ? 0x38bdf8 : colors.mid,
        0.38,
        reduced,
        useAddBlend,
      );
    }

    // Hand-painted impact burst + pedestal ground shockwave + tapered ember streaks
    const hitBurstTex = cue.isCrit ? ctx.atlas.impactCyanSplash : ctx.atlas.impactGoldBoom;
    const hitBurst = makeSprite(hitBurstTex, defender.opticalX, defender.opticalY, 0.5, 0.5);
    if (hitBurst) {
      hitBurst.scale.set(0.24);
      hitBurst.alpha = 0;
      ctx.vfxLayer.addChild(hitBurst);
      tl.set(hitBurst, { alpha: 0.96 }, impactAt);
      tl.to(
        hitBurst.scale,
        { x: cue.isCrit ? 1.32 : 1.02, y: cue.isCrit ? 1.32 : 1.02, duration: 0.16, ease: 'back.out(1.8)' },
        impactAt,
      );
      tl.to(hitBurst, { alpha: 0, duration: 0.22, ease: 'power2.in' }, impactAt + 0.14);
    }

    spawnPedestalShock(ctx, tl, impactAt, defender.baseX, defender.baseY, cue.isCrit ? 1.18 : 0.92, colors.mid);

    const sparkCount = Math.max(6, Math.round((cue.isCrit || isUltimate ? 22 : 14) * particleScale));
    spawnEmberParticles(
      ctx.vfxLayer,
      tl,
      impactAt,
      defender.opticalX,
      defender.opticalY,
      colors,
      sparkCount,
      cue.isCrit || isUltimate ? 148 : 106,
      useAddBlend,
    );

    // Apply HP update right on the impact frame
    tl.add(() => ctx.onImpactApplyHp(), impactAt);

    // Defender hit-flash tint + damped camera trauma shake
    tl.set(defender.sprite, { tint: 0xffe4b5 }, impactAt);
    tl.set(defender.sprite, { tint: 0xffffff }, impactAt + Math.max(0.09, hitStop + 0.04));
    addCameraTraumaShake(ctx.cameraRoot, tl, impactAt, shakeMag, reduced);

    // Airborne knockback arc (`battle_07` / `battle_21` blast-up-and-back feel!)
    if (!reduced) {
      const kbAt = impactAt + hitStop;
      const kbDist = cue.isCrit ? 48 : cue.effectivenessTag === 'strong' || isUltimate ? 36 : 22;
      const kbLift = cue.isCrit ? -34 : cue.effectivenessTag === 'strong' || isUltimate ? -24 : -12;
      tl.to(
        defender.visualWrap,
        { x: dir * kbDist, y: kbLift, rotation: dir * 0.13, duration: 0.1, ease: 'power2.out' },
        kbAt,
      );
      tl.to(
        defender.sprite.scale,
        { x: defender.baseScaleX * 0.86, y: defender.baseScaleY * 1.12, duration: 0.1, ease: 'power2.out' },
        kbAt,
      );
      tl.to(
        defender.visualWrap,
        { x: 0, y: 0, rotation: 0, duration: 0.28, ease: 'elastic.out(1, 0.55)' },
        kbAt + 0.1,
      );
      tl.to(
        defender.sprite.scale,
        { x: defender.baseScaleX, y: defender.baseScaleY, duration: 0.24, ease: 'power2.out' },
        kbAt + 0.1,
      );
    }

    // Iconic 2014 comic damage splash
    spawnComicDamagePopup(ctx, tl, impactAt + 0.03, defender.opticalX, defender.opticalY, cue);

    // Stage 4: Smooth camera pull-back to wide two-shot + fade spotlight veil
    tl.to(dim, { alpha: 0, duration: 0.28, ease: 'power2.out' }, impactAt + 0.36);
    resetCameraFocus(ctx.cameraRig, tl, impactAt + 0.38, 0.28, reduced);
  });
}
