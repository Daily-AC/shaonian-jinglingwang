/**
 * Clean-Room V2 2.1 Splash Live Canvas FX Engine (`splashLiveFx.ts`).
 *
 * Preserves the exact user-approved 2013 Flash splash animation cadence:
 * - 4.4s calm breathing cycle shared 1:1 across Start Orb corona, hero cast & electric halo
 * - 9fps cel-animated golden/white electric rings at rest -> ramps to 16fps + spark burst on hover/click
 * - Right-side rotating pop-art golden sunburst beams (clipped strictly behind characters)
 * - Glove glint, logo jewel twinkle, fire-fox head flame embers & drifting 4-point anime sparkles
 * - Automatically adapts particle density to `V2QualityState` (`high` / `medium` / `low`) & `reducedMotionActive`
 */

import { SPLASH_PSD_START_WIDGET } from '../../data/splashPsdManifest.ts';
import type { V2QualityState } from '../runtime/qualityManager.ts';

const STAGE_W = 1280;
const STAGE_H = 720;

const ORB_BOX = SPLASH_PSD_START_WIDGET;
const ORB_CX = ((ORB_BOX.leftPct + ORB_BOX.widthPct / 2) / 100) * STAGE_W;
const ORB_CY = ((ORB_BOX.topPct + ORB_BOX.heightPct / 2) / 100) * STAGE_H;
const ORB_R = ((ORB_BOX.widthPct / 100) * STAGE_W) / 2;
const ORB_BREATHE_PERIOD = 4.4;

const GLOVE_X = 0.9265 * STAGE_W;
const GLOVE_Y = 0.4118 * STAGE_H;
const FOX_FLAME_X = 0.8119 * STAGE_W;
const FOX_FLAME_Y = 0.2631 * STAGE_H;
const LOGO_JEWEL_X = 0.4972 * STAGE_W;
const LOGO_JEWEL_Y = 0.0326 * STAGE_H;
const SUNBURST_CX = 0.708 * STAGE_W;
const SUNBURST_CY = 0.615 * STAGE_H;

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  hue: 'white' | 'gold';
}

function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outerR: number,
  innerR: number,
  rotation: number,
  fill: string,
  alpha: number,
): void {
  if (alpha <= 0.01 || outerR <= 0.5) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 4;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

const AMBIENT_MOTES = Array.from({ length: 14 }, (_, i) => ({
  baseX: (0.06 + hash01(i * 11 + 3) * 0.88) * STAGE_W,
  baseY: (0.12 + hash01(i * 17 + 7) * 0.68) * STAGE_H,
  driftSpeed: 8 + hash01(i * 23 + 5) * 9,
  swayAmp: 5 + hash01(i * 29 + 2) * 8,
  swayFreq: 0.45 + hash01(i * 31 + 9) * 0.55,
  phase: hash01(i * 37 + 1) * Math.PI * 2,
  twinkleFreq: 0.85 + hash01(i * 41 + 4) * 0.95,
  maxR: 4.2 + hash01(i * 43 + 8) * 5.8,
  color: i % 3 === 0 ? '#FFFFFF' : i % 3 === 1 ? '#FFF48A' : '#CCF2FF',
}));

const EMBER_MOTES = Array.from({ length: 7 }, (_, i) => ({
  offsetX: (hash01(i * 19 + 2) - 0.5) * 34,
  phase: hash01(i * 7 + 1) * 1.8,
  size: 2.0 + hash01(i * 29 + 3) * 2.5,
}));

const ORB_STARS = Array.from({ length: 20 }, (_, i) => ({
  baseAngle: (i / 20) * Math.PI * 2,
  radialOffset: 4.5 + (i % 3) * 4.8 + (i % 2) * 2.4,
  size: i % 3 === 0 ? 10.2 : i % 2 === 0 ? 7.4 : 5.2,
  twinkleFreq: 1.15 + (i % 5) * 0.34,
  phase: i * 0.73,
  isWhite: i % 2 === 0,
}));

export interface SplashFxController {
  setOrbHovered: (hovered: boolean) => void;
  triggerBurst: () => void;
  setQuality: (q: V2QualityState) => void;
  destroy: () => void;
}

export function mountSplashLiveFx(
  sunCanvas: HTMLCanvasElement,
  orbCanvas: HTMLCanvasElement,
  fgCanvas: HTMLCanvasElement,
  initialQuality: V2QualityState,
): SplashFxController {
  const sunCtx = sunCanvas.getContext('2d');
  const orbCtx = orbCanvas.getContext('2d');
  const fgCtx = fgCanvas.getContext('2d');
  if (!sunCtx || !orbCtx || !fgCtx) {
    return {
      setOrbHovered: () => {},
      triggerBurst: () => {},
      setQuality: () => {},
      destroy: () => {},
    };
  }

  let quality = initialQuality;
  let hovered = false;
  let alive = true;
  let rafId = 0;
  let lastTs = performance.now();
  const startTs = lastTs;
  let hoverSparkCooldown = 0;
  const sparks: SparkParticle[] = [];

  const syncCanvasDpr = () => {
    const dpr = Math.min(quality.tier === 'low' ? 1 : 2, Math.max(1, window.devicePixelRatio || 1));
    for (const c of [sunCanvas, orbCanvas, fgCanvas]) {
      const tw = Math.round(STAGE_W * dpr);
      const th = Math.round(STAGE_H * dpr);
      if (c.width !== tw || c.height !== th) {
        c.width = tw;
        c.height = th;
      }
    }
    return dpr;
  };

  const renderFrame = (now: number) => {
    const dpr = syncCanvasDpr();
    const reduced = quality.reducedMotionActive;
    const isLow = quality.tier === 'low';
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    const t = reduced ? 0.42 : (now - startTs) / 1000;

    // PASS 1: Right-side rotating comic sunburst beams
    sunCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sunCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    if (!reduced) {
      sunCtx.save();
      sunCtx.beginPath();
      sunCtx.moveTo(STAGE_W * 0.548, STAGE_H * 0.06);
      sunCtx.lineTo(STAGE_W, STAGE_H * 0.06);
      sunCtx.lineTo(STAGE_W, STAGE_H);
      sunCtx.lineTo(STAGE_W * 0.478, STAGE_H);
      sunCtx.closePath();
      sunCtx.clip();

      sunCtx.translate(SUNBURST_CX, SUNBURST_CY);
      const beamAngle = t * 0.095;
      const beamCount = isLow ? 8 : 14;
      const maxRad = 780;
      for (let i = 0; i < beamCount; i += 1) {
        const a0 = beamAngle + (i / beamCount) * Math.PI * 2;
        const halfW = (Math.PI / beamCount) * 0.44;
        const grad = sunCtx.createRadialGradient(0, 0, 20, 0, 0, maxRad);
        grad.addColorStop(0, 'rgba(255, 254, 232, 0.22)');
        grad.addColorStop(0.55, 'rgba(255, 240, 146, 0.11)');
        grad.addColorStop(1, 'rgba(255, 224, 96, 0)');
        sunCtx.beginPath();
        sunCtx.moveTo(0, 0);
        sunCtx.arc(0, 0, maxRad, a0 - halfW, a0 + halfW);
        sunCtx.closePath();
        sunCtx.fillStyle = grad;
        sunCtx.fill();
      }
      sunCtx.restore();
    }

    // PASS 2: Central Start Orb electric lightning & cross-stars (synchronized 4.4s cycle)
    orbCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    orbCtx.clearRect(0, 0, STAGE_W, STAGE_H);

    const breathe = reduced
      ? 0.35
      : 0.5 - 0.5 * Math.cos((t / ORB_BREATHE_PERIOD) * Math.PI * 2);
    const hoverBoost = hovered ? 1 : 0;
    const auraScale = 0.992 + breathe * 0.044 + hoverBoost * 0.055;

    const coronaR = (ORB_R + 36) * auraScale;
    const coronaGrad = orbCtx.createRadialGradient(
      ORB_CX,
      ORB_CY,
      ORB_R * 0.72,
      ORB_CX,
      ORB_CY,
      coronaR,
    );
    coronaGrad.addColorStop(0, 'rgba(255, 253, 210, 0.95)');
    coronaGrad.addColorStop(0.56, `rgba(255, 232, 74, ${0.72 + breathe * 0.12 + hoverBoost * 0.14})`);
    coronaGrad.addColorStop(0.82, `rgba(255, 192, 18, ${0.3 + breathe * 0.12})`);
    coronaGrad.addColorStop(1, 'rgba(255, 152, 0, 0)');
    orbCtx.fillStyle = coronaGrad;
    orbCtx.beginPath();
    orbCtx.arc(ORB_CX, ORB_CY, coronaR, 0, Math.PI * 2);
    orbCtx.fill();

    const celTick = Math.floor(t * (hovered ? 16 : 9));
    const rotOuter = t * (hovered ? 0.85 : 0.24);
    const rotInner = -t * (hovered ? 1.05 : 0.32);

    const drawElectricRing = (
      steps: number,
      baseR: number,
      spikeAmp: number,
      rot: number,
      seedOffset: number,
      stroke: string,
      lineWidth: number,
      glowColor: string,
      glowBlur: number,
    ) => {
      orbCtx.save();
      orbCtx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const idx = i % steps;
        const a = rot + (idx / steps) * Math.PI * 2;
        const rnd = hash01(celTick * 53 + idx * 17 + seedOffset);
        const jagged =
          idx % 2 === 0 ? (0.35 + rnd * 0.9) * spikeAmp : -(0.12 + rnd * 0.4) * spikeAmp;
        const bottomTuck = Math.max(0, Math.sin(a)) * 2.5;
        const r = (baseR + jagged - bottomTuck) * auraScale;
        const px = ORB_CX + Math.cos(a) * r;
        const py = ORB_CY + Math.sin(a) * r;
        if (i === 0) orbCtx.moveTo(px, py);
        else orbCtx.lineTo(px, py);
      }
      orbCtx.closePath();
      orbCtx.lineJoin = 'miter';
      orbCtx.miterLimit = 6;
      orbCtx.strokeStyle = stroke;
      orbCtx.lineWidth = lineWidth;
      orbCtx.shadowColor = glowColor;
      orbCtx.shadowBlur = isLow ? 0 : glowBlur;
      orbCtx.stroke();
      orbCtx.restore();
    };

    drawElectricRing(
      48,
      ORB_R + 7.5,
      8.2 + hoverBoost * 3.8,
      rotOuter,
      101,
      '#FFF164',
      2.8,
      'rgba(255, 208, 24, 0.95)',
      9,
    );
    drawElectricRing(
      42,
      ORB_R + 4.8,
      6.2 + hoverBoost * 2.8,
      rotInner,
      307,
      '#FFFFFF',
      1.75,
      'rgba(255, 248, 160, 0.9)',
      5,
    );
    if (!isLow) {
      drawElectricRing(
        32,
        ORB_R + 10.0,
        9.0 + hoverBoost * 4.0,
        rotOuter * 0.55 + 0.3,
        619,
        'rgba(255, 244, 128, 0.68)',
        1.4,
        'rgba(255, 212, 48, 0.8)',
        5,
      );
    }

    const starOrbit = t * (hovered ? 0.48 : 0.12);
    const starStep = isLow ? 2 : 1;
    for (let i = 0; i < ORB_STARS.length; i += starStep) {
      const st = ORB_STARS[i]!;
      const a = st.baseAngle + starOrbit * (i % 2 === 0 ? 1 : -0.75);
      const tw = reduced ? 0.85 : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * st.twinkleFreq + st.phase));
      const bottomTuck = Math.max(0, Math.sin(a)) * 2.0;
      const r = (ORB_R + st.radialOffset - bottomTuck + (tw - 0.5) * 3.0) * auraScale;
      const sx = ORB_CX + Math.cos(a) * r;
      const sy = ORB_CY + Math.sin(a) * r;
      const size = st.size * (0.68 + tw * 0.48 + hoverBoost * 0.16);
      drawFourPointStar(
        orbCtx,
        sx,
        sy,
        size,
        size * 0.2,
        0,
        st.isWhite ? '#FFFFFF' : '#FFF796',
        0.52 + tw * 0.46,
      );
    }

    if (!reduced && hovered) {
      hoverSparkCooldown -= dt;
      if (hoverSparkCooldown <= 0) {
        hoverSparkCooldown = 0.055;
        const a = Math.random() * Math.PI * 2;
        const spd = 48 + Math.random() * 64;
        sparks.push({
          x: ORB_CX + Math.cos(a) * (ORB_R + 8),
          y: ORB_CY + Math.sin(a) * (ORB_R + 8),
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          life: 0,
          maxLife: 0.38 + Math.random() * 0.2,
          size: 4.5 + Math.random() * 5,
          hue: Math.random() > 0.45 ? 'white' : 'gold',
        });
      }
    }

    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const p = sparks[i]!;
      p.life += dt;
      if (p.life >= p.maxLife) {
        sparks.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const prog = p.life / p.maxLife;
      drawFourPointStar(
        orbCtx,
        p.x,
        p.y,
        p.size * (1 - prog * 0.45),
        p.size * 0.22,
        prog * 1.4,
        p.hue === 'white' ? '#FFFFFF' : '#FFE866',
        (1 - prog) * 0.95,
      );
    }

    // PASS 3: Foreground glints & ambient anime sparkles
    fgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fgCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    if (!reduced) {
      const gloveCycle = (t % 4.4) / 4.4;
      const gloveFlare = Math.exp(-Math.pow((gloveCycle - 0.35) / 0.12, 2));
      if (gloveFlare > 0.04) {
        drawFourPointStar(
          fgCtx,
          GLOVE_X,
          GLOVE_Y,
          9 + gloveFlare * 14,
          2.0 + gloveFlare * 2.0,
          t * 0.45,
          '#FFFFFF',
          0.3 + gloveFlare * 0.65,
        );
        drawFourPointStar(
          fgCtx,
          GLOVE_X,
          GLOVE_Y,
          5.5 + gloveFlare * 7.5,
          1.5,
          Math.PI / 4 + t * 0.45,
          '#FFF39A',
          gloveFlare * 0.8,
        );
      }

      const logoCycle = ((t + 1.6) % 5.0) / 5.0;
      const logoFlare = Math.exp(-Math.pow((logoCycle - 0.42) / 0.11, 2));
      if (logoFlare > 0.05) {
        drawFourPointStar(
          fgCtx,
          LOGO_JEWEL_X,
          LOGO_JEWEL_Y,
          5 + logoFlare * 12,
          1.5 + logoFlare * 1.7,
          t * 0.38,
          '#FFFFFF',
          logoFlare * 0.92,
        );
      }

      for (let i = 0; i < EMBER_MOTES.length; i += 1) {
        const em = EMBER_MOTES[i]!;
        const prog = (t * 0.42 + em.phase) % 1.0;
        const ex = FOX_FLAME_X + em.offsetX + Math.sin(t * 2.2 + i * 1.9) * 4.5;
        const ey = FOX_FLAME_Y - prog * 40;
        const alpha = Math.sin(prog * Math.PI) * 0.8;
        fgCtx.save();
        fgCtx.globalAlpha = alpha;
        fgCtx.fillStyle = i % 2 === 0 ? '#FFF27A' : '#FF8A2B';
        fgCtx.beginPath();
        fgCtx.arc(ex, ey, em.size * (1 - prog * 0.45), 0, Math.PI * 2);
        fgCtx.fill();
        fgCtx.restore();
      }

      const moteLimit = isLow ? 6 : AMBIENT_MOTES.length;
      for (let i = 0; i < moteLimit; i += 1) {
        const m = AMBIENT_MOTES[i]!;
        const ySpan = STAGE_H * 0.72;
        const rawY = m.baseY - ((t * m.driftSpeed) % ySpan);
        const my = rawY < STAGE_H * 0.08 ? rawY + ySpan : rawY;
        const mx = m.baseX + Math.sin(t * m.swayFreq + m.phase) * m.swayAmp;
        const tw = 0.5 + 0.5 * Math.sin(t * m.twinkleFreq + m.phase * 2.1);
        const edgeFade = Math.min(1, (my - STAGE_H * 0.08) / 48, (STAGE_H * 0.8 - my) / 56);
        const alpha = Math.max(0, edgeFade) * (0.22 + tw * 0.72);
        const r = m.maxR * (0.55 + tw * 0.5);
        drawFourPointStar(fgCtx, mx, my, r, r * 0.22, 0, m.color, alpha);
      }
    }
  };

  const loop = (now: number) => {
    if (!alive) return;
    renderFrame(now);
    if (!quality.reducedMotionActive) {
      rafId = window.requestAnimationFrame(loop);
    } else {
      rafId = 0;
    }
  };

  renderFrame(performance.now());
  if (!quality.reducedMotionActive) {
    rafId = window.requestAnimationFrame(loop);
  }

  return {
    setOrbHovered: (h) => {
      hovered = h;
    },
    triggerBurst: () => {
      if (quality.reducedMotionActive) return;
      for (let i = 0; i < 18; i += 1) {
        const a = (i / 18) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
        const spd = 75 + Math.random() * 110;
        sparks.push({
          x: ORB_CX + Math.cos(a) * (ORB_R + 4),
          y: ORB_CY + Math.sin(a) * (ORB_R + 4),
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          life: 0,
          maxLife: 0.42 + Math.random() * 0.24,
          size: 5 + Math.random() * 6,
          hue: i % 2 === 0 ? 'white' : 'gold',
        });
      }
    },
    setQuality: (nextQ) => {
      const wasReduced = quality.reducedMotionActive;
      quality = nextQ;
      renderFrame(performance.now());
      if (wasReduced && !nextQ.reducedMotionActive && !rafId && alive) {
        lastTs = performance.now();
        rafId = window.requestAnimationFrame(loop);
      }
    },
    destroy: () => {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = 0;
    },
  };
}
