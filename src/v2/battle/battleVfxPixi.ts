/**
 * 9-Element PixiJS v8 WebGL Additive VFX & GSAP Impact Choreography Engine (V2 1.2).
 *
 * Strictly uses optical anchors (`opticalX`, `opticalY`, `feetX`, `feetY`) from
 * `spriteAnchors.json` so every projectile, lightning bolt, steel cleave, earth eruption,
 * crit starburst, and comic damage popup lands dead-center on the target sprite's torso/feet.
 */

import gsap from 'gsap';
import { Container, Graphics, Sprite, Text, TextStyle, type Texture } from 'pixi.js';
import { createV2Timeline, type V2QualityState } from '../runtime/qualityManager.ts';
import { resolveVfxFamily, type V2BattleAttackCue, type V2ElementVfxFamily } from './battleTypes.ts';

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

export interface BattleVfxContext {
  cameraRoot: Container;
  vfxLayer: Container;
  popupLayer: Container;
  critSplashTex: Texture | null;
  quality: V2QualityState;
  getFighter: (side: 'player' | 'enemy') => FighterVisualRef | null;
  onImpactApplyHp: () => void;
}

const FAMILY_COLORS: Record<V2ElementVfxFamily, { core: number; mid: number; glow: number }> = {
  fire: { core: 0xfff5c2, mid: 0xff7b1c, glow: 0xd9261c },
  water: { core: 0xe6fbff, mid: 0x38bdf8, glow: 0x0284c7 },
  grass: { core: 0xecfccb, mid: 0x4ade80, glow: 0x15803d },
  electric: { core: 0xffffff, mid: 0xfef08a, glow: 0xeab308 },
  ice: { core: 0xffffff, mid: 0x67e8f9, glow: 0x0ea5e9 },
  earth: { core: 0xfef3c7, mid: 0xd97706, glow: 0x78350f },
  steel: { core: 0xffffff, mid: 0xbae6fd, glow: 0x475569 },
  arcane: { core: 0xf5d0fe, mid: 0xc084fc, glow: 0x6d28d9 },
  physical: { core: 0xffffff, mid: 0xfde047, glow: 0xf97316 },
};

function spawnBurstSparks(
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
    const angle = (Math.PI * 2 * i) / count + (i % 2 === 0 ? 0.14 : -0.11);
    const dist = spread * (0.55 + ((i * 37) % 10) / 16);
    const size = 4 + (i % 4) * 2.2;
    const p = new Graphics();
    p.circle(0, 0, size).fill({ color: i % 2 === 0 ? colors.core : colors.mid, alpha: 0.95 });
    if (useAddBlend) p.blendMode = 'add';
    p.position.set(x, y);
    p.alpha = 0;
    layer.addChild(p);

    tl.set(p, { alpha: 1 }, atSec);
    tl.to(
      p,
      {
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist,
        alpha: 0,
        duration: 0.34 + (i % 3) * 0.05,
        ease: 'power2.out',
      },
      atSec,
    );
    tl.to(p.scale, { x: 0.2, y: 0.2, duration: 0.34, ease: 'power2.in' }, atSec);
  }
}

function addCameraTraumaShake(
  cameraRoot: Container,
  tl: gsap.core.Timeline,
  atSec: number,
  magnitude: number,
  reducedMotion: boolean,
): void {
  if (reducedMotion || magnitude <= 0) return;
  const steps = 6;
  const stepDur = 0.036;
  for (let i = 0; i < steps; i += 1) {
    const decay = 1 - i / steps;
    const sx = (i % 2 === 0 ? 1 : -1) * magnitude * decay;
    const sy = (i % 3 === 0 ? -0.6 : 0.55) * magnitude * decay;
    tl.to(cameraRoot, { x: sx, y: sy, duration: stepDur, ease: 'none' }, atSec + i * stepDur);
  }
  tl.to(cameraRoot, { x: 0, y: 0, duration: 0.05, ease: 'power2.out' }, atSec + steps * stepDur);
}

function spawnComicDamagePopup(
  ctx: BattleVfxContext,
  tl: gsap.core.Timeline,
  atSec: number,
  x: number,
  y: number,
  cue: V2BattleAttackCue,
): void {
  const popupGroup = new Container();
  popupGroup.position.set(x, y - 22);
  popupGroup.alpha = 0;
  popupGroup.scale.set(0.42);
  ctx.popupLayer.addChild(popupGroup);

  if (cue.damage > 0) {
    // Hand-painted cyan-gold comic starburst behind critical hits (matching battle_07!)
    if (cue.isCrit && ctx.critSplashTex) {
      const splash = new Sprite(ctx.critSplashTex);
      splash.anchor.set(0.5, 0.5);
      splash.scale.set(0.95);
      popupGroup.addChild(splash);
    } else if (cue.effectivenessTag === 'strong') {
      const ring = new Graphics();
      ring.circle(0, 0, 48).fill({ color: 0xf97316, alpha: 0.26 });
      ring.circle(0, 0, 56).stroke({ width: 3.5, color: 0xfef08a, alpha: 0.88 });
      popupGroup.addChild(ring);
    }

    const prefix = cue.isCrit ? '暴击 ' : cue.effectivenessTag === 'immune' ? '无效 ' : '';
    const fill = cue.isCrit
      ? '#FFE047'
      : cue.effectivenessTag === 'strong'
        ? '#FF9E2C'
        : cue.effectivenessTag === 'weak' || cue.effectivenessTag === 'immune'
          ? '#CBD5E1'
          : '#FFF8E1';

    const mainText = new Text({
      text: `${prefix}-${cue.damage}`,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: cue.isCrit ? 42 : cue.effectivenessTag === 'strong' ? 36 : 31,
        fontWeight: '900',
        fontStyle: 'italic',
        fill,
        stroke: { color: cue.isCrit ? '#7F1D1D' : '#241004', width: 7, join: 'round' },
        dropShadow: { color: '#000000', alpha: 0.78, blur: 4, distance: 3, angle: Math.PI / 2 },
      }),
    });
    mainText.anchor.set(0.5, 0.5);
    popupGroup.addChild(mainText);

    if (cue.effectivenessLabel && cue.effectivenessTag !== 'immune') {
      const subText = new Text({
        text: cue.effectivenessLabel,
        style: new TextStyle({
          fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
          fontSize: 16,
          fontWeight: '900',
          fill: cue.effectivenessTag === 'strong' ? '#FEF08A' : '#E2E8F0',
          stroke: { color: '#1F0D04', width: 4.5, join: 'round' },
        }),
      });
      subText.anchor.set(0.5, 0);
      subText.position.set(0, cue.isCrit ? 24 : 20);
      popupGroup.addChild(subText);
    }
  } else if (cue.healAmount > 0) {
    const healText = new Text({
      text: `+${cue.healAmount}`,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: 34,
        fontWeight: '900',
        fill: '#4ADE80',
        stroke: { color: '#063B1B', width: 6, join: 'round' },
      }),
    });
    healText.anchor.set(0.5, 0.5);
    popupGroup.addChild(healText);
  } else if (cue.statDeltaSummary) {
    const buffText = new Text({
      text: cue.statDeltaSummary,
      style: new TextStyle({
        fontFamily: "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        fontSize: 22,
        fontWeight: '900',
        fill: '#FDE68A',
        stroke: { color: '#2B1404', width: 5, join: 'round' },
      }),
    });
    buffText.anchor.set(0.5, 0.5);
    popupGroup.addChild(buffText);
  }

  tl.to(popupGroup, { alpha: 1, duration: 0.08 }, atSec);
  tl.to(popupGroup.scale, { x: 1.12, y: 1.12, duration: 0.14, ease: 'back.out(2.8)' }, atSec);
  tl.to(popupGroup.scale, { x: 1, y: 1, duration: 0.1, ease: 'power2.out' }, atSec + 0.14);
  tl.to(popupGroup, { y: y - 64, duration: 0.58, ease: 'power2.out' }, atSec + 0.06);
  tl.to(popupGroup, { alpha: 0, duration: 0.22, ease: 'power2.in' }, atSec + 0.52);
}

/**
 * Play one complete 5-stage combat action (Anticipation -> Delivery -> Hitstop/Flash/Shake -> Knockback -> Popup).
 * Resolves cleanly when the action completes or is interrupted.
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

  // Status / self-buff / pure heal flow
  if (cue.skill.category === '变化' && cue.damage <= 0) {
    const targetsSelf =
      cue.healAmount > 0 ||
      Boolean(cue.skill.shield) ||
      Boolean(cue.skill.cleanseSelf) ||
      Boolean(cue.skill.statChanges?.some((c) => c.target === 'self'));
    const target = targetsSelf ? attacker : defender;

    await new Promise<void>((resolve) => {
      const tl = createV2Timeline({
        onComplete: () => {
          ctx.vfxLayer.removeChildren();
          ctx.popupLayer.removeChildren();
          resolve();
        },
      });

      const aura = new Graphics();
      aura.ellipse(0, 0, 74, 24).stroke({ width: 4, color: colors.mid, alpha: 0.9 });
      aura.ellipse(0, 0, 56, 18).fill({ color: colors.core, alpha: 0.25 });
      if (useAddBlend) aura.blendMode = 'add';
      aura.position.set(target.baseX, target.baseY - 6);
      aura.scale.set(0.4);
      ctx.vfxLayer.addChild(aura);

      tl.to(aura.scale, { x: 1.35, y: 1.35, duration: 0.34, ease: 'power2.out' }, 0);
      tl.to(aura, { y: target.baseY - 76, alpha: 0, duration: 0.44, ease: 'power2.out' }, 0.06);

      // Rising chevron arrows (matching battle_12_statup_arrows_247216.png)
      const arrowCount = Math.max(2, Math.round(5 * particleScale));
      for (let i = 0; i < arrowCount; i += 1) {
        const arr = new Graphics();
        arr
          .moveTo(-9, 6)
          .lineTo(0, -6)
          .lineTo(9, 6)
          .stroke({ width: 3.5, color: cue.healAmount > 0 ? 0x4ade80 : colors.mid, cap: 'round', join: 'round' });
        arr.position.set(target.opticalX + (i - (arrowCount - 1) / 2) * 26, target.baseY - 24);
        arr.alpha = 0;
        ctx.vfxLayer.addChild(arr);
        tl.to(arr, { alpha: 0.95, duration: 0.1 }, 0.04 + i * 0.04);
        tl.to(arr, { y: target.opticalY - 72, alpha: 0, duration: 0.44, ease: 'power2.out' }, 0.08 + i * 0.04);
      }

      tl.add(() => ctx.onImpactApplyHp(), 0.2);
      spawnComicDamagePopup(ctx, tl, 0.22, target.opticalX, target.opticalY, cue);
    });
    return;
  }

  // Offensive attack choreography (Physical rush OR 9-element Special WebGL VFX)
  await new Promise<void>((resolve) => {
    const tl = createV2Timeline({
      onComplete: () => {
        ctx.vfxLayer.removeChildren();
        ctx.popupLayer.removeChildren();
        ctx.cameraRoot.position.set(0, 0);
        attacker.visualWrap.position.set(0, 0);
        attacker.sprite.scale.set(attacker.baseScaleX, attacker.baseScaleY);
        defender.visualWrap.position.set(0, 0);
        defender.sprite.tint = 0xffffff;
        defender.sprite.scale.set(defender.baseScaleX, defender.baseScaleY);
        resolve();
      },
    });

    // Stage 1: Anticipation wind-up (0s -> 0.10s)
    if (!reduced) {
      tl.to(
        attacker.visualWrap,
        { x: -dir * 22, duration: 0.09, ease: 'power2.out' },
        0,
      );
      tl.to(
        attacker.sprite.scale,
        { x: attacker.baseScaleX * 1.07, y: attacker.baseScaleY * 0.92, duration: 0.09, ease: 'power2.out' },
        0,
      );
    }

    // Charge flash at attacker's optical core
    const charge = new Graphics();
    charge.circle(0, 0, 26).fill({ color: colors.mid, alpha: 0.45 }).stroke({ width: 3, color: colors.core, alpha: 0.95 });
    if (useAddBlend) charge.blendMode = 'add';
    charge.position.set(attacker.opticalX, attacker.opticalY);
    charge.scale.set(0.2);
    ctx.vfxLayer.addChild(charge);
    tl.to(charge.scale, { x: 1.25, y: 1.25, duration: 0.11, ease: 'power2.out' }, 0);
    tl.to(charge, { alpha: 0, duration: 0.12 }, 0.09);

    let impactAt: number;

    // Stage 2: Delivery (Melee lunge OR Element-specific WebGL projectile/beam/strike)
    if (cue.skill.category === '物理' && family !== 'earth' && family !== 'electric') {
      impactAt = 0.22;
      const rushDx = (defender.opticalX - attacker.opticalX) * 0.62;
      const rushDy = (defender.opticalY - attacker.opticalY) * 0.2;
      if (!reduced) {
        tl.to(
          attacker.visualWrap,
          { x: rushDx, y: rushDy, duration: 0.12, ease: 'power3.in' },
          0.1,
        );
        tl.to(
          attacker.sprite.scale,
          { x: attacker.baseScaleX * 0.94, y: attacker.baseScaleY * 1.06, duration: 0.12 },
          0.1,
        );
      }

      // Crisp diagonal comic slash arc across defender's optical core
      const slash = new Graphics();
      slash
        .moveTo(-58 * dir, -44)
        .quadraticCurveTo(10 * dir, -6, 56 * dir, 44)
        .stroke({ width: 9, color: colors.mid, alpha: 0.9, cap: 'round' });
      slash
        .moveTo(-50 * dir, -38)
        .quadraticCurveTo(8 * dir, -4, 48 * dir, 38)
        .stroke({ width: 4, color: colors.core, alpha: 1, cap: 'round' });
      if (useAddBlend) slash.blendMode = 'add';
      slash.position.set(defender.opticalX, defender.opticalY);
      slash.alpha = 0;
      slash.scale.set(0.5);
      ctx.vfxLayer.addChild(slash);

      tl.set(slash, { alpha: 1 }, impactAt);
      tl.to(slash.scale, { x: 1.28, y: 1.28, duration: 0.16, ease: 'power2.out' }, impactAt);
      tl.to(slash, { alpha: 0, duration: 0.18, ease: 'power2.in' }, impactAt + 0.09);

      // Return attacker smoothly to pedestal
      if (!reduced) {
        tl.to(attacker.visualWrap, { x: 0, y: 0, duration: 0.26, ease: 'power2.out' }, impactAt + 0.09);
        tl.to(
          attacker.sprite.scale,
          { x: attacker.baseScaleX, y: attacker.baseScaleY, duration: 0.22, ease: 'power2.out' },
          impactAt + 0.09,
        );
      }
    } else if (family === 'electric') {
      // Jagged lightning bolt striking down onto defender's optical center
      impactAt = 0.22;
      const bolt = new Graphics();
      const topY = Math.max(54, defender.opticalY - 220);
      bolt
        .moveTo(defender.opticalX - 18, topY)
        .lineTo(defender.opticalX + 20, topY + 62)
        .lineTo(defender.opticalX - 14, topY + 114)
        .lineTo(defender.opticalX + 18, topY + 166)
        .lineTo(defender.opticalX, defender.opticalY + 14)
        .stroke({ width: 12, color: colors.glow, alpha: 0.85, join: 'round', cap: 'round' });
      bolt
        .moveTo(defender.opticalX - 18, topY)
        .lineTo(defender.opticalX + 20, topY + 62)
        .lineTo(defender.opticalX - 14, topY + 114)
        .lineTo(defender.opticalX + 18, topY + 166)
        .lineTo(defender.opticalX, defender.opticalY + 14)
        .stroke({ width: 4.5, color: colors.core, alpha: 1, join: 'round', cap: 'round' });
      if (useAddBlend) bolt.blendMode = 'add';
      bolt.alpha = 0;
      ctx.vfxLayer.addChild(bolt);

      tl.to(bolt, { alpha: 1, duration: 0.04 }, impactAt - 0.05);
      tl.to(bolt, { alpha: 0.25, duration: 0.04 }, impactAt + 0.03);
      tl.to(bolt, { alpha: 1, duration: 0.04 }, impactAt + 0.07);
      tl.to(bolt, { alpha: 0, duration: 0.14 }, impactAt + 0.12);
    } else if (family === 'earth') {
      // Seismic rock spikes erupting upward right under defender's feetAnchor
      impactAt = 0.24;
      const spikes = new Container();
      spikes.position.set(defender.baseX, defender.baseY);
      const offsets = [-46, -16, 18, 48];
      offsets.forEach((ox, i) => {
        const sp = new Graphics();
        const h = 68 + (i % 2) * 28;
        sp.poly([ox - 16, 4, ox, -h, ox + 16, 4]).fill(colors.mid).stroke({ width: 3, color: colors.glow });
        spikes.addChild(sp);
      });
      spikes.scale.set(1, 0.05);
      spikes.alpha = 0;
      ctx.vfxLayer.addChild(spikes);

      tl.set(spikes, { alpha: 1 }, impactAt - 0.06);
      tl.to(spikes.scale, { y: 1.1, duration: 0.12, ease: 'back.out(1.8)' }, impactAt - 0.06);
      tl.to(spikes, { alpha: 0, duration: 0.22, ease: 'power2.in' }, impactAt + 0.14);
    } else if (family === 'steel') {
      // Crossed high-speed metallic X-cleave at defender optical center
      impactAt = 0.22;
      const cleave = new Graphics();
      cleave
        .moveTo(-64, -52).lineTo(64, 52)
        .moveTo(64, -52).lineTo(-64, 52)
        .stroke({ width: 10, color: colors.mid, alpha: 0.9, cap: 'round' });
      cleave
        .moveTo(-58, -46).lineTo(58, 46)
        .moveTo(58, -46).lineTo(-58, 46)
        .stroke({ width: 4, color: colors.core, alpha: 1, cap: 'round' });
      if (useAddBlend) cleave.blendMode = 'add';
      cleave.position.set(defender.opticalX, defender.opticalY);
      cleave.scale.set(0.3);
      cleave.alpha = 0;
      ctx.vfxLayer.addChild(cleave);

      tl.set(cleave, { alpha: 1 }, impactAt - 0.03);
      tl.to(cleave.scale, { x: 1.35, y: 1.35, duration: 0.14, ease: 'power3.out' }, impactAt - 0.03);
      tl.to(cleave, { alpha: 0, duration: 0.2 }, impactAt + 0.1);
    } else {
      // Fire / Water / Grass / Ice / Arcane / Physical Beam-Orb Projectile from attacker opticalCore -> defender opticalCore
      impactAt = 0.28;
      const proj = new Container();
      proj.position.set(attacker.opticalX, attacker.opticalY);
      if (family === 'ice') {
        // Faceted ice crystal spearhead
        const shard = new Graphics();
        shard.poly([-34 * dir, 0, 0, -16, 38 * dir, 0, 0, 16]).fill(colors.mid).stroke({ width: 3, color: colors.core });
        proj.addChild(shard);
      } else if (family === 'grass') {
        // Twin razor-leaf spinning blades
        const leaf = new Graphics();
        leaf.ellipse(0, -10, 22, 9).fill(colors.mid).stroke({ width: 2.5, color: colors.glow });
        leaf.ellipse(0, 10, 22, 9).fill(colors.core).stroke({ width: 2.5, color: colors.glow });
        proj.addChild(leaf);
        tl.to(proj, { rotation: dir * Math.PI * 3.5, duration: 0.22, ease: 'none' }, 0.08);
      } else {
        // Glowing elemental energy orb (Fire / Water / Arcane / Physical)
        const orb = new Graphics();
        orb.circle(0, 0, 28).fill({ color: colors.glow, alpha: 0.48 });
        orb.circle(0, 0, 18).fill({ color: colors.mid, alpha: 0.92 });
        orb.circle(0, 0, 9).fill(colors.core);
        proj.addChild(orb);
      }
      if (useAddBlend) proj.blendMode = 'add';
      proj.alpha = 0;
      ctx.vfxLayer.addChild(proj);

      tl.set(proj, { alpha: 1 }, 0.08);
      tl.to(
        proj,
        {
          x: defender.opticalX,
          y: defender.opticalY,
          duration: 0.2,
          ease: 'power2.in',
        },
        0.08,
      );
      tl.to(proj.scale, { x: 1.5, y: 1.5, duration: 0.06 }, impactAt - 0.03);
      tl.to(proj, { alpha: 0, duration: 0.08 }, impactAt);
    }

    // Restore attacker posture for non-melee attacks
    if (!reduced && !(cue.skill.category === '物理' && family !== 'earth' && family !== 'electric')) {
      tl.to(attacker.visualWrap, { x: 0, y: 0, duration: 0.22, ease: 'power2.out' }, 0.14);
      tl.to(
        attacker.sprite.scale,
        { x: attacker.baseScaleX, y: attacker.baseScaleY, duration: 0.2, ease: 'power2.out' },
        0.14,
      );
    }

    // Stage 3: Impact Flash + Shockwave + Hit-Stop + Camera Shake at defender's opticalCenter
    const hitStop = reduced ? 0 : cue.isCrit ? 0.105 : cue.effectivenessTag === 'strong' ? 0.07 : 0.035;
    const shakeMag = cue.isCrit ? 12 : cue.effectivenessTag === 'strong' ? 7.5 : cue.effectivenessTag === 'immune' ? 2 : 4.5;

    const ring = new Graphics();
    ring
      .circle(0, 0, 32)
      .fill({ color: colors.core, alpha: 0.35 })
      .stroke({ width: 5, color: colors.mid, alpha: 0.95 });
    if (useAddBlend) ring.blendMode = 'add';
    ring.position.set(defender.opticalX, defender.opticalY);
    ring.scale.set(0.25);
    ring.alpha = 0;
    ctx.vfxLayer.addChild(ring);

    tl.set(ring, { alpha: 1 }, impactAt);
    tl.to(ring.scale, { x: cue.isCrit ? 2.8 : 2.15, y: cue.isCrit ? 2.8 : 2.15, duration: 0.28, ease: 'power2.out' }, impactAt);
    tl.to(ring, { alpha: 0, duration: 0.24, ease: 'power2.out' }, impactAt + 0.06);

    // Elemental particle burst centered at opticalCenter
    const sparkCount = Math.max(4, Math.round((cue.isCrit ? 18 : 11) * particleScale));
    spawnBurstSparks(ctx.vfxLayer, tl, impactAt, defender.opticalX, defender.opticalY, colors, sparkCount, cue.isCrit ? 115 : 82, useAddBlend);

    // Apply HP bar update right on impact frame
    tl.add(() => ctx.onImpactApplyHp(), impactAt);

    // White impact flash tint + knockback after hitstop
    tl.set(defender.sprite, { tint: 0xffe4b5 }, impactAt);
    tl.set(defender.sprite, { tint: 0xffffff }, impactAt + Math.max(0.08, hitStop + 0.04));
    addCameraTraumaShake(ctx.cameraRoot, tl, impactAt, shakeMag, reduced);

    if (!reduced) {
      const kbAt = impactAt + hitStop;
      const kbDist = cue.isCrit ? 34 : cue.effectivenessTag === 'strong' ? 24 : 16;
      tl.to(
        defender.visualWrap,
        { x: dir * kbDist, duration: 0.08, ease: 'power2.out' },
        kbAt,
      );
      tl.to(
        defender.sprite.scale,
        { x: defender.baseScaleX * 0.88, y: defender.baseScaleY * 1.1, duration: 0.08, ease: 'power2.out' },
        kbAt,
      );
      tl.to(
        defender.visualWrap,
        { x: 0, duration: 0.24, ease: 'elastic.out(1, 0.5)' },
        kbAt + 0.08,
      );
      tl.to(
        defender.sprite.scale,
        { x: defender.baseScaleX, y: defender.baseScaleY, duration: 0.22, ease: 'power2.out' },
        kbAt + 0.08,
      );
    }

    // Stage 5: Bold comic damage popup right over opticalCenter
    spawnComicDamagePopup(ctx, tl, impactAt + 0.02, defender.opticalX, defender.opticalY, cue);
  });
}
