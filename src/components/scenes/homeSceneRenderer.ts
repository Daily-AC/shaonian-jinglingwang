import { audio } from '../../engine/audio.ts';
import { ENTITY_SCALE, HD_HEIGHT, HD_WIDTH, worldToHd } from '../../engine/stageScale.ts';
import type { SceneHooks, SceneRenderContext } from './types.ts';

interface HomeDustMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
  depth: number;
  twinkleSpeed: number;
}

const HOME_SHORTCUT_POINTS: ReadonlyArray<{
  id: string;
  x: number;
  y: number;
  color: string;
}> = [
  { id: 'wheel', x: 112, y: 344, color: '#FFE14D' },
  { id: 'feast', x: 196, y: 300, color: '#FFB84D' },
  { id: 'costume', x: 338, y: 262, color: '#FF9CE0' },
  { id: 'iv', x: 512, y: 226, color: '#FF7A9E' },
  { id: 'breed', x: 626, y: 250, color: '#8CE83A' },
  { id: 'hatch', x: 814, y: 306, color: '#7CEEFF' },
];

function createMotes(count: number): HomeDustMote[] {
  return Array.from({ length: count }, (_, i) => {
    const layer = i % 3; // 0: far, 1: mid, 2: near
    const depth = layer === 0 ? 0.55 : layer === 1 ? 0.95 : 1.45;
    return {
      x: (i * 89) % HD_WIDTH,
      y: (i * 53) % HD_HEIGHT,
      vx: -4.5 + (i % 5) * 1.4,
      vy: -5.5 - (i % 4) * 1.8,
      r: (layer === 0 ? 1.4 : layer === 1 ? 2.1 : 2.9) + (i % 2) * 0.45,
      phase: i * 0.67,
      depth,
      twinkleSpeed: 1.5 + (i % 5) * 0.42,
    };
  });
}

function drawFourPointSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  fill: string,
  alpha = 1,
): void {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const ang = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : r * 0.32;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

export function createHomeSceneRenderer(): SceneHooks {
  const motes = createMotes(36);
  let lastFootstepTime = -1;

  return {
    drawBackgroundAndLight(rc: SceneRenderContext): void {
      const { ctx, bgImg, time, playerX, playerY } = rc;
      const s = ENTITY_SCALE;

      if (bgImg) {
        ctx.drawImage(bgImg, 0, 0, HD_WIDTH, HD_HEIGHT);
      } else {
        const grad = ctx.createLinearGradient(0, 0, 0, HD_HEIGHT);
        grad.addColorStop(0, '#FFE7B2');
        grad.addColorStop(1, '#CE8240');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, HD_WIDTH, HD_HEIGHT);
      }

      // Ambient Motion #1: Volumetric diagonal sunlit shafts + warm golden bloom
      const beamBreathA = 0.76 + 0.24 * Math.sin(time * 0.7);
      const beamBreathB = 0.74 + 0.26 * Math.sin(time * 0.7 + 1.15);
      const swayX = Math.sin(time * 0.45) * 14 * s;

      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      // Left-upper morning garden sunlight streaming diagonally across tables & cozy rug
      const leftShaft = ctx.createLinearGradient(60, 20, 660 + swayX, 580);
      leftShaft.addColorStop(0, `rgba(255, 248, 204, ${0.18 * beamBreathA})`);
      leftShaft.addColorStop(0.5, `rgba(255, 232, 158, ${0.09 * beamBreathA})`);
      leftShaft.addColorStop(1, 'rgba(255, 232, 158, 0)');
      ctx.fillStyle = leftShaft;
      ctx.beginPath();
      ctx.moveTo(32, 0);
      ctx.lineTo(270, 0);
      ctx.lineTo(720 + swayX, 600);
      ctx.lineTo(280 + swayX * 0.6, 600);
      ctx.closePath();
      ctx.fill();

      // Secondary crisp shaft from the curtained window down-left onto the central rug
      const winShaft = ctx.createLinearGradient(880, 45, 440 - swayX * 0.5, 560);
      winShaft.addColorStop(0, `rgba(255, 250, 214, ${0.22 * beamBreathB})`);
      winShaft.addColorStop(0.55, `rgba(255, 235, 168, ${0.1 * beamBreathB})`);
      winShaft.addColorStop(1, 'rgba(255, 235, 168, 0)');
      ctx.fillStyle = winShaft;
      ctx.beginPath();
      ctx.moveTo(785, 24);
      ctx.lineTo(965, 92);
      ctx.lineTo(665 - swayX * 0.5, 575);
      ctx.lineTo(355 - swayX * 0.35, 515);
      ctx.closePath();
      ctx.fill();

      // Warm golden window bloom halo around the curtained window
      const bloomGrad = ctx.createRadialGradient(875, 108, 12, 875, 108, 220 * s);
      bloomGrad.addColorStop(0, `rgba(255, 249, 210, ${0.24 * beamBreathB})`);
      bloomGrad.addColorStop(0.5, `rgba(255, 230, 154, ${0.09 * beamBreathB})`);
      bloomGrad.addColorStop(1, 'rgba(255, 230, 154, 0)');
      ctx.fillStyle = bloomGrad;
      ctx.beginPath();
      ctx.arc(875, 108, 220 * s, 0, Math.PI * 2);
      ctx.fill();

      // Ambient Motion #3: Warm polished floor specular reflection + dappled curtain/plant light sway
      const floorPulse = 0.5 + 0.5 * Math.sin(time * 1.1);
      const rugCenter = worldToHd(468, 395);
      const floorSheen = ctx.createRadialGradient(
        rugCenter.x + swayX * 0.3,
        rugCenter.y + 18 * s,
        18 * s,
        rugCenter.x,
        rugCenter.y + 18 * s,
        245 * s,
      );
      floorSheen.addColorStop(0, `rgba(255, 245, 200, ${0.14 + 0.06 * floorPulse})`);
      floorSheen.addColorStop(0.6, `rgba(255, 226, 150, ${0.06 + 0.03 * floorPulse})`);
      floorSheen.addColorStop(1, 'rgba(255, 226, 150, 0)');
      ctx.fillStyle = floorSheen;
      ctx.beginPath();
      ctx.ellipse(rugCenter.x, rugCenter.y + 18 * s, 245 * s, 96 * s, -0.18, 0, Math.PI * 2);
      ctx.fill();

      // Dappled curtain & sunlit leaf patches swaying softly on tabletops and floor
      const dapples = [
        { wx: 138, wy: 342, rx: 42, ry: 18, rot: -0.24, phase: 0.2 },
        { wx: 215, wy: 306, rx: 36, ry: 16, rot: -0.24, phase: 1.4 },
        { wx: 420, wy: 382, rx: 58, ry: 24, rot: -0.18, phase: 2.3 },
        { wx: 552, wy: 418, rx: 64, ry: 26, rot: -0.18, phase: 3.5 },
      ];
      for (const dp of dapples) {
        const pt = worldToHd(dp.wx, dp.wy);
        const driftX = Math.sin(time * 1.15 + dp.phase) * 7 * s;
        const driftY = Math.cos(time * 0.9 + dp.phase) * 3 * s;
        const alpha = 0.09 + 0.05 * Math.sin(time * 1.45 + dp.phase);
        const dGrad = ctx.createRadialGradient(
          pt.x + driftX,
          pt.y + driftY,
          2,
          pt.x + driftX,
          pt.y + driftY,
          dp.rx * s,
        );
        dGrad.addColorStop(0, `rgba(255, 250, 212, ${alpha})`);
        dGrad.addColorStop(1, 'rgba(255, 250, 212, 0)');
        ctx.fillStyle = dGrad;
        ctx.beginPath();
        ctx.ellipse(
          pt.x + driftX,
          pt.y + driftY,
          dp.rx * s,
          dp.ry * s,
          dp.rot,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }

      // Ambient Motion #4: Warm hearth/companion cozy ground glow pulse
      const playerHd = worldToHd(playerX, playerY);
      const hearthPulse = 0.72 + 0.28 * Math.sin(time * 1.8);
      const hearthGrad = ctx.createRadialGradient(
        playerHd.x,
        playerHd.y - 10 * s,
        8 * s,
        playerHd.x,
        playerHd.y - 10 * s,
        125 * s,
      );
      hearthGrad.addColorStop(0, `rgba(255, 232, 164, ${0.11 * hearthPulse})`);
      hearthGrad.addColorStop(1, 'rgba(255, 232, 164, 0)');
      ctx.fillStyle = hearthGrad;
      ctx.beginPath();
      ctx.ellipse(playerHd.x, playerHd.y - 6 * s, 125 * s, 68 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    },

    drawForegroundAtmosphere(rc: SceneRenderContext): void {
      const { ctx, dt, time, hoverKind, hoverId, tutorialStep } = rc;
      const s = ENTITY_SCALE;

      // Ambient Motion #2: 36 multi-depth floating golden dust motes drifting across sunbeams
      ctx.save();
      for (const m of motes) {
        m.x += (m.vx + Math.sin(time * 0.75 + m.phase) * 3.5) * m.depth * dt;
        m.y += (m.vy + Math.cos(time * 1.1 + m.phase) * 3.2) * m.depth * dt;
        if (m.x < 0) m.x = HD_WIDTH;
        if (m.x > HD_WIDTH) m.x = 0;
        if (m.y < 0) m.y = HD_HEIGHT;
        if (m.y > HD_HEIGHT) m.y = 0;

        const twinkle = 0.5 + 0.5 * Math.sin(time * m.twinkleSpeed + m.phase);
        const alpha = 0.22 + 0.62 * twinkle * Math.min(1, 0.55 + m.depth * 0.35);
        const radius = m.r * s * (0.88 + 0.24 * twinkle);

        // Soft warm outer bloom
        ctx.globalAlpha = alpha * 0.28;
        ctx.fillStyle = '#FFE484';
        ctx.beginPath();
        ctx.arc(m.x, m.y, radius * 2.4, 0, Math.PI * 2);
        ctx.fill();

        // Crisp luminous core
        ctx.globalAlpha = Math.min(0.92, alpha);
        ctx.fillStyle = '#FFFCE0';
        ctx.beginPath();
        ctx.arc(m.x, m.y, radius, 0, Math.PI * 2);
        ctx.fill();

        // Subtle 4-point star glint on bright foreground motes
        if (m.depth > 1.2 && twinkle > 0.78) {
          drawFourPointSparkle(ctx, m.x, m.y, radius * 2.2, '#FFFDF2', (twinkle - 0.78) * 3.2);
        }
      }
      ctx.restore();

      // Ambient Motion #4 (interactive): Subtle warm glint + hover sparkle halo on HOME_SHORTCUTS
      if (tutorialStep >= 6) {
        for (let i = 0; i < HOME_SHORTCUT_POINTS.length; i += 1) {
          const sc = HOME_SHORTCUT_POINTS[i];
          const pt = worldToHd(sc.x, sc.y);
          const isHovered = hoverKind === 'shortcut' && hoverId === sc.id;
          const idlePulse = 0.5 + 0.5 * Math.sin(time * 2.4 + i * 1.1);

          if (isHovered) {
            const haloR = (26 + 4 * Math.sin(time * 5.2)) * s;
            ctx.save();
            const halo = ctx.createRadialGradient(pt.x, pt.y, 4 * s, pt.x, pt.y, haloR * 1.45);
            halo.addColorStop(0, 'rgba(255, 248, 184, 0.45)');
            halo.addColorStop(0.58, 'rgba(255, 214, 72, 0.24)');
            halo.addColorStop(1, 'rgba(255, 214, 72, 0)');
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, haloR * 1.45, 0, Math.PI * 2);
            ctx.fill();

            ctx.beginPath();
            ctx.ellipse(pt.x, pt.y + 4 * s, haloR, haloR * 0.52, 0, 0, Math.PI * 2);
            ctx.strokeStyle = '#FFF3A8';
            ctx.lineWidth = 2.4 * s;
            ctx.stroke();

            for (let k = 0; k < 4; k += 1) {
              const ang = time * 2.6 + (k * Math.PI) / 2;
              const sx = pt.x + Math.cos(ang) * haloR * 0.92;
              const sy = pt.y + Math.sin(ang) * haloR * 0.52;
              drawFourPointSparkle(
                ctx,
                sx,
                sy,
                (5.2 + Math.sin(time * 6 + k) * 1.2) * s,
                k % 2 === 0 ? '#FFFDF2' : sc.color,
                0.95,
              );
            }
            ctx.restore();
          } else {
            // Gentle ambient glint inviting exploration without visual noise
            drawFourPointSparkle(
              ctx,
              pt.x + Math.sin(time * 1.2 + i) * 2.5 * s,
              pt.y - 2 * s,
              (4.2 + idlePulse * 1.8) * s,
              sc.color,
              0.22 + idlePulse * 0.28,
            );
          }
        }
      }
    },

    onFootstep(rc: SceneRenderContext): void {
      if (!rc.playerMoving) {
        lastFootstepTime = -1;
        return;
      }
      if (lastFootstepTime < 0 || rc.time < lastFootstepTime || rc.time - lastFootstepTime >= 0.29) {
        lastFootstepTime = rc.time;
        audio.playSfx('footstepWood');
      }
    },

    getAmbientMotionCount(): number {
      return 4;
    },
  };
}
