import React, { useEffect, useRef } from 'react';
import { SPLASH_PSD_WIDGETS } from '../../data/splashPsdManifest.ts';
import { HD_HEIGHT, HD_WIDTH } from '../../engine/stageScale.ts';

interface SplashLiveFxProps {
  orbHovered: boolean;
  burstSeq: number;
}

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

interface SplashFxStats {
  frames: number;
  fps: number;
  reducedMotion: boolean;
  orbHovered: boolean;
}

declare global {
  interface Window {
    __SNJLW_SPLASH_FX__?: {
      getStats: () => SplashFxStats;
    };
  }
}

const ORB_BOX = SPLASH_PSD_WIDGETS.start;
const ORB_CX = ((ORB_BOX.leftPct + ORB_BOX.widthPct / 2) / 100) * HD_WIDTH;
const ORB_CY = ((ORB_BOX.topPct + ORB_BOX.heightPct / 2) / 100) * HD_HEIGHT;
const ORB_R = ((ORB_BOX.widthPct / 100) * HD_WIDTH) / 2;

// Measured landmarks on 1344x756 canonical master mapped to 1280x720
const GLOVE_X = 0.9265 * HD_WIDTH;
const GLOVE_Y = 0.4118 * HD_HEIGHT;
const FOX_FLAME_X = 0.8119 * HD_WIDTH;
const FOX_FLAME_Y = 0.2631 * HD_HEIGHT;
const LOGO_JEWEL_X = 0.4972 * HD_WIDTH;
const LOGO_JEWEL_Y = 0.0326 * HD_HEIGHT;
const SUNBURST_CX = 0.708 * HD_WIDTH;
const SUNBURST_CY = 0.615 * HD_HEIGHT;

// Deterministic hash for crisp 15fps Flash cel-animated electric spikes (pure function of frame + index)
function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// Crisp 4-point 2013 anime star sprite (sharp concave diamonds, zero blurry blobs)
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
  for (let i = 0; i < 8; i++) {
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

// Pre-seeded ambient floating sparkle motes (pure function of elapsed time `t`)
const AMBIENT_MOTES = Array.from({ length: 16 }, (_, i) => ({
  baseX: (0.06 + hash01(i * 11 + 3) * 0.88) * HD_WIDTH,
  baseY: (0.12 + hash01(i * 17 + 7) * 0.68) * HD_HEIGHT,
  driftSpeed: 12 + hash01(i * 23 + 5) * 18,
  swayAmp: 6 + hash01(i * 29 + 2) * 12,
  swayFreq: 0.7 + hash01(i * 31 + 9) * 0.9,
  phase: hash01(i * 37 + 1) * Math.PI * 2,
  twinkleFreq: 1.4 + hash01(i * 41 + 4) * 1.8,
  maxR: 4.5 + hash01(i * 43 + 8) * 6.5,
  color: i % 3 === 0 ? '#FFFFFF' : i % 3 === 1 ? '#FFF48A' : '#CCF2FF',
}));

const EMBER_MOTES = Array.from({ length: 7 }, (_, i) => ({
  offsetX: (hash01(i * 19 + 2) - 0.5) * 38,
  speed: 24 + hash01(i * 13 + 5) * 26,
  phase: hash01(i * 7 + 1) * 1.8,
  size: 2.2 + hash01(i * 29 + 3) * 2.8,
}));

const ORB_STARS = Array.from({ length: 22 }, (_, i) => ({
  baseAngle: (i / 22) * Math.PI * 2,
  radialOffset: 6 + (i % 3) * 7.5 + (i % 2) * 3.5,
  size: i % 3 === 0 ? 11.5 : i % 2 === 0 ? 8.2 : 5.8,
  twinkleFreq: 2.6 + (i % 5) * 0.65,
  phase: i * 0.73,
  isWhite: i % 2 === 0,
}));

function isMotionReduced(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    if (document.documentElement.dataset.snjlwQuality === 'smooth') return true;
    return typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  } catch {
    return false;
  }
}

export const SplashLiveFx: React.FC<SplashLiveFxProps> = ({ orbHovered, burstSeq }) => {
  const sunburstRef = useRef<HTMLCanvasElement | null>(null);
  const orbFxRef = useRef<HTMLCanvasElement | null>(null);
  const fgFxRef = useRef<HTMLCanvasElement | null>(null);
  const hoveredRef = useRef(orbHovered);
  hoveredRef.current = orbHovered;

  const sparksRef = useRef<SparkParticle[]>([]);
  const prevBurstSeqRef = useRef(burstSeq);

  useEffect(() => {
    if (burstSeq === prevBurstSeqRef.current) return;
    prevBurstSeqRef.current = burstSeq;
    // Emit crisp golden electric burst sparks around the Start Orb on click/hover surge
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 75 + Math.random() * 110;
      sparksRef.current.push({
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
  }, [burstSeq]);

  useEffect(() => {
    const sunCanvas = sunburstRef.current;
    const orbCanvas = orbFxRef.current;
    const fgCanvas = fgFxRef.current;
    if (!sunCanvas || !orbCanvas || !fgCanvas) return;

    const sunCtx = sunCanvas.getContext('2d');
    const orbCtx = orbCanvas.getContext('2d');
    const fgCtx = fgCanvas.getContext('2d');
    if (!sunCtx || !orbCtx || !fgCtx) return;

    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    for (const c of [sunCanvas, orbCanvas, fgCanvas]) {
      c.width = Math.round(HD_WIDTH * dpr);
      c.height = Math.round(HD_HEIGHT * dpr);
    }

    let rafId = 0;
    let alive = true;
    let frameCount = 0;
    let lastTs = performance.now();
    let fpsAccumTime = 0;
    let fpsAccumFrames = 0;
    let measuredFps = 0;
    const startTs = lastTs;
    let hoverSparkCooldown = 0;

    const renderFrame = (now: number, reduced: boolean) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const t = reduced ? 0.42 : (now - startTs) / 1000;
      const hovered = hoveredRef.current;

      // ---------- PASS 1: Right-side Comic Sunburst Radiant Beams (z=1, behind characters) ----------
      sunCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sunCtx.clearRect(0, 0, HD_WIDTH, HD_HEIGHT);
      if (!reduced) {
        sunCtx.save();
        // Clip strictly to the right-side pop-art sunburst zone (right of the slanted green/coral panel border)
        sunCtx.beginPath();
        sunCtx.moveTo(HD_WIDTH * 0.548, HD_HEIGHT * 0.06);
        sunCtx.lineTo(HD_WIDTH, HD_HEIGHT * 0.06);
        sunCtx.lineTo(HD_WIDTH, HD_HEIGHT);
        sunCtx.lineTo(HD_WIDTH * 0.478, HD_HEIGHT);
        sunCtx.closePath();
        sunCtx.clip();

        sunCtx.translate(SUNBURST_CX, SUNBURST_CY);
        const beamAngle = t * 0.14;
        const beamCount = 14;
        const maxRad = 780;
        for (let i = 0; i < beamCount; i++) {
          const a0 = beamAngle + (i / beamCount) * Math.PI * 2;
          const halfW = (Math.PI / beamCount) * 0.44;
          const grad = sunCtx.createRadialGradient(0, 0, 20, 0, 0, maxRad);
          grad.addColorStop(0, 'rgba(255, 254, 232, 0.24)');
          grad.addColorStop(0.55, 'rgba(255, 240, 146, 0.12)');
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

      // ---------- PASS 2: Central Start Orb Live Crackling Electric Lightning + 22 Cross-Stars (z=7) ----------
      orbCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      orbCtx.clearRect(0, 0, HD_WIDTH, HD_HEIGHT);

      // Synchronized heartbeat factor matching CSS spsdOrbHeartbeat (1.55s cycle)
      const beatPhase = (t % 1.55) / 1.55;
      const beatPulse = reduced
        ? 0
        : Math.exp(-Math.pow((beatPhase - 0.18) / 0.12, 2)) * 1.0 +
          Math.exp(-Math.pow((beatPhase - 0.48) / 0.11, 2)) * 0.45;
      const hoverBoost = hovered ? 1.0 : 0.0;
      const auraScale = 1.0 + beatPulse * 0.045 + hoverBoost * 0.07;

      // 2a. Soft golden energy corona behind the orb
      const coronaR = (ORB_R + 48) * auraScale;
      const coronaGrad = orbCtx.createRadialGradient(ORB_CX, ORB_CY, ORB_R * 0.72, ORB_CX, ORB_CY, coronaR);
      coronaGrad.addColorStop(0, `rgba(255, 253, 210, ${0.95})`);
      coronaGrad.addColorStop(0.55, `rgba(255, 232, 74, ${0.78 + hoverBoost * 0.16})`);
      coronaGrad.addColorStop(0.8, `rgba(255, 192, 18, ${0.34 + beatPulse * 0.14})`);
      coronaGrad.addColorStop(1, 'rgba(255, 152, 0, 0)');
      orbCtx.fillStyle = coronaGrad;
      orbCtx.beginPath();
      orbCtx.arc(ORB_CX, ORB_CY, coronaR, 0, Math.PI * 2);
      orbCtx.fill();

      // 2b. Authentic 2013 Flash crackling golden & white zigzag lightning rings
      // Stepped at 16fps cel cadence so arcs crackle crisply like classic Flash MovieClips!
      const celTick = Math.floor(t * (hovered ? 22 : 16));
      const rotOuter = t * (hovered ? 1.45 : 0.62);
      const rotInner = -t * (hovered ? 1.85 : 0.85);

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
        for (let i = 0; i <= steps; i++) {
          const idx = i % steps;
          const a = rot + (idx / steps) * Math.PI * 2;
          const rnd = hash01(celTick * 53 + idx * 17 + seedOffset);
          const jagged = idx % 2 === 0 ? (0.35 + rnd * 0.95) * spikeAmp : -(0.15 + rnd * 0.45) * spikeAmp;
          const r = (baseR + jagged) * auraScale;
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
        orbCtx.shadowBlur = glowBlur;
        orbCtx.stroke();
        orbCtx.restore();
      };

      // Outer radiant amber-gold zigzag ring
      drawElectricRing(
        48,
        ORB_R + 11,
        11.5 + hoverBoost * 4.5,
        rotOuter,
        101,
        '#FFF164',
        3.1,
        'rgba(255, 208, 24, 0.95)',
        10,
      );
      // Mid bright lemon-white lightning ring
      drawElectricRing(
        42,
        ORB_R + 7.5,
        8.5 + hoverBoost * 3.5,
        rotInner,
        307,
        '#FFFFFF',
        1.9,
        'rgba(255, 248, 160, 0.9)',
        6,
      );
      // Secondary jagged outer sparks halo (matches the crisp zigzag spikes in 2013 official shots)
      drawElectricRing(
        32,
        ORB_R + 14.5,
        13.0 + hoverBoost * 5.0,
        rotOuter * 0.55 + 0.3,
        619,
        'rgba(255, 244, 128, 0.72)',
        1.5,
        'rgba(255, 212, 48, 0.8)',
        6,
      );

      // 2c. 22 crisp orbiting 4-point white-gold cross-stars along the electric perimeter
      const starOrbit = t * (hovered ? 0.72 : 0.28);
      for (let i = 0; i < ORB_STARS.length; i++) {
        const st = ORB_STARS[i];
        const a = st.baseAngle + starOrbit * (i % 2 === 0 ? 1 : -0.75);
        const tw = reduced ? 0.85 : 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(t * st.twinkleFreq + st.phase));
        const r = (ORB_R + st.radialOffset + (tw - 0.5) * 4.5) * auraScale;
        const sx = ORB_CX + Math.cos(a) * r;
        const sy = ORB_CY + Math.sin(a) * r;
        const size = st.size * (0.65 + tw * 0.55 + hoverBoost * 0.18);
        drawFourPointStar(
          orbCtx,
          sx,
          sy,
          size,
          size * 0.2,
          0,
          st.isWhite ? '#FFFFFF' : '#FFF796',
          0.55 + tw * 0.45,
        );
      }

      // 2d. Hover & Click burst spark particles shooting off the Start Orb
      if (!reduced && hovered) {
        hoverSparkCooldown -= dt;
        if (hoverSparkCooldown <= 0) {
          hoverSparkCooldown = 0.055;
          const a = Math.random() * Math.PI * 2;
          const spd = 48 + Math.random() * 64;
          sparksRef.current.push({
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

      const activeSparks = sparksRef.current;
      for (let i = activeSparks.length - 1; i >= 0; i--) {
        const p = activeSparks[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          activeSparks.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const prog = p.life / p.maxLife;
        const alpha = (1 - prog) * 0.95;
        drawFourPointStar(
          orbCtx,
          p.x,
          p.y,
          p.size * (1 - prog * 0.45),
          p.size * 0.22,
          prog * 1.4,
          p.hue === 'white' ? '#FFFFFF' : '#FFE866',
          alpha,
        );
      }

      // ---------- PASS 3: Foreground Character Glints & Floating Anime Sparkles (z=10) ----------
      fgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fgCtx.clearRect(0, 0, HD_WIDTH, HD_HEIGHT);
      if (!reduced) {
        // 3a. Boy's Pokéball glove sharp 4-point star glint (flares every ~2.4s)
        const gloveCycle = (t % 2.4) / 2.4;
        const gloveFlare = Math.exp(-Math.pow((gloveCycle - 0.35) / 0.14, 2));
        if (gloveFlare > 0.04) {
          drawFourPointStar(
            fgCtx,
            GLOVE_X,
            GLOVE_Y,
            10 + gloveFlare * 15,
            2.2 + gloveFlare * 2.2,
            t * 0.65,
            '#FFFFFF',
            0.35 + gloveFlare * 0.65,
          );
          drawFourPointStar(
            fgCtx,
            GLOVE_X,
            GLOVE_Y,
            6 + gloveFlare * 8,
            1.6,
            Math.PI / 4 + t * 0.65,
            '#FFF39A',
            gloveFlare * 0.85,
          );
        }

        // 3b. Game Logo top Pokéball jewel twinkle
        const logoCycle = ((t + 1.1) % 3.1) / 3.1;
        const logoFlare = Math.exp(-Math.pow((logoCycle - 0.4) / 0.13, 2));
        if (logoFlare > 0.05) {
          drawFourPointStar(
            fgCtx,
            LOGO_JEWEL_X,
            LOGO_JEWEL_Y,
            5 + logoFlare * 13,
            1.6 + logoFlare * 1.8,
            t * 0.5,
            '#FFFFFF',
            logoFlare * 0.95,
          );
        }

        // 3c. Tiny warm embers rising gently from Fire-fox's head flame crest
        for (let i = 0; i < EMBER_MOTES.length; i++) {
          const em = EMBER_MOTES[i];
          const prog = ((t * 0.65 + em.phase) % 1.0);
          const ex = FOX_FLAME_X + em.offsetX + Math.sin(t * 3.2 + i * 1.9) * 5;
          const ey = FOX_FLAME_Y - prog * 44;
          const alpha = Math.sin(prog * Math.PI) * 0.85;
          fgCtx.save();
          fgCtx.globalAlpha = alpha;
          fgCtx.fillStyle = i % 2 === 0 ? '#FFF27A' : '#FF8A2B';
          fgCtx.beginPath();
          fgCtx.arc(ex, ey, em.size * (1 - prog * 0.45), 0, Math.PI * 2);
          fgCtx.fill();
          fgCtx.restore();
        }

        // 3d. Ambient crisp 4-point anime sparkles drifting upward across stage
        for (let i = 0; i < AMBIENT_MOTES.length; i++) {
          const m = AMBIENT_MOTES[i];
          const ySpan = HD_HEIGHT * 0.72;
          const rawY = m.baseY - ((t * m.driftSpeed) % ySpan);
          const my = rawY < HD_HEIGHT * 0.08 ? rawY + ySpan : rawY;
          const mx = m.baseX + Math.sin(t * m.swayFreq + m.phase) * m.swayAmp;
          const tw = 0.5 + 0.5 * Math.sin(t * m.twinkleFreq + m.phase * 2.1);
          const edgeFade = Math.min(1, (my - HD_HEIGHT * 0.08) / 48, (HD_HEIGHT * 0.8 - my) / 56);
          const alpha = Math.max(0, edgeFade) * (0.22 + tw * 0.72);
          const r = m.maxR * (0.55 + tw * 0.5);
          drawFourPointStar(fgCtx, mx, my, r, r * 0.22, 0, m.color, alpha);
        }
      }

      frameCount += 1;
      fpsAccumFrames += 1;
      fpsAccumTime += dt;
      if (fpsAccumTime >= 0.5) {
        measuredFps = Math.round(fpsAccumFrames / fpsAccumTime);
        fpsAccumFrames = 0;
        fpsAccumTime = 0;
      }
    };

    const reduced = isMotionReduced();
    window.__SNJLW_SPLASH_FX__ = {
      getStats: () => ({
        frames: frameCount,
        fps: measuredFps,
        reducedMotion: isMotionReduced(),
        orbHovered: hoveredRef.current,
      }),
    };

    // Always draw at least one crisp frame immediately (even when reduced-motion is active!)
    renderFrame(performance.now(), reduced);

    if (!reduced) {
      const tick = (now: number) => {
        if (!alive) return;
        renderFrame(now, isMotionReduced());
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      delete window.__SNJLW_SPLASH_FX__;
    };
  }, []);

  return (
    <>
      <canvas
        ref={sunburstRef}
        aria-hidden="true"
        className="spsd-fx-canvas spsd-fx-sunburst"
      />
      <canvas
        ref={orbFxRef}
        aria-hidden="true"
        className="spsd-fx-canvas spsd-fx-orb-electric"
      />
      <canvas
        ref={fgFxRef}
        aria-hidden="true"
        className="spsd-fx-canvas spsd-fx-foreground"
      />
    </>
  );
};
