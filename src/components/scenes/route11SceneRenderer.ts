import { getSpecies } from '../../data/sprites.ts';
import { TYPE_META } from '../../data/typeChart.ts';
import { audio } from '../../engine/audio.ts';
import {
  ENTITY_SCALE,
  HD_HEIGHT,
  HD_WIDTH,
  WORLD_WIDTH,
  worldToHd,
} from '../../engine/stageScale.ts';
import type { SceneHooks, SceneRenderContext, SceneWildEntity } from './types.ts';

interface PollenMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
  depth: number;
  tint: string;
}

interface MeadowButterfly {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  speed: number;
  phase: number;
  wingColor: string;
  trimColor: string;
}

interface GrassTuftDef {
  x: number;
  y: number;
  blades: number;
  height: number;
  spread: number;
  phase: number;
  tone: 'deep' | 'mid' | 'bright';
  hasFlower: boolean;
  flowerColor: string;
}

interface CloudPuffDef {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  alpha: number;
}

interface FootstepParticle {
  active: boolean;
  kind: 'dust' | 'grass';
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  rot: number;
  vRot: number;
  color: string;
}

interface WildAlertState {
  inRange: boolean;
  mode: 'none' | 'curious' | 'alert';
  popStart: number;
  lastChimeAt: number;
}

const ALERT_RANGE_WORLD = 155;
const ALERT_CLOSE_WORLD = 115;
const ALERT_HYSTERESIS_WORLD = 175;
const ALERT_CHIME_COOLDOWN_SEC = 2.4;
const MAX_FOOTSTEP_PARTICLES = 48;

const ROUTE11_GRASS_BANDS = [
  { x: 70, y: 250, w: 170, h: 55 },
  { x: 400, y: 375, w: 125, h: 65 },
  { x: 590, y: 365, w: 165, h: 75 },
  { x: 775, y: 375, w: 105, h: 65 },
] as const;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 255, g: 228, b: 122 };
  const n = Number.parseInt(clean, 16);
  if (Number.isNaN(n)) return { r: 255, g: 228, b: 122 };
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

function isNearRoadsideGrass(wx: number, wy: number): boolean {
  if (wy <= 296 || wy >= 398) return true;
  for (const band of ROUTE11_GRASS_BANDS) {
    if (
      wx >= band.x - 16 &&
      wx <= band.x + band.w + 16 &&
      wy >= band.y - 16 &&
      wy <= band.y + band.h + 16
    ) {
      return true;
    }
  }
  return false;
}

function buildMidgroundGrassTufts(): GrassTuftDef[] {
  const flowerColors = ['#FFF6C7', '#FF99AD', '#FFE169', '#FFFFFF'];
  const tufts: GrassTuftDef[] = [];
  // Upper-left stone wall & flower border (behind walking trail)
  const leftEdge: Array<[number, number]> = [
    [218, 326],
    [262, 318],
    [308, 308],
    [448, 286],
    [504, 274],
    [562, 260],
    [618, 245],
  ];
  leftEdge.forEach(([x, y], i) => {
    tufts.push({
      x,
      y,
      blades: 3,
      height: 18 + (i % 3) * 4,
      spread: 14,
      phase: x * 0.03,
      tone: i % 2 === 0 ? 'mid' : 'bright',
      hasFlower: i % 2 === 0,
      flowerColor: flowerColors[i % flowerColors.length],
    });
  });

  // Upper-right fence grass edge
  const rightEdge: Array<[number, number]> = [
    [960, 176],
    [1018, 198],
    [1078, 224],
    [1142, 250],
    [1208, 276],
  ];
  rightEdge.forEach(([x, y], i) => {
    tufts.push({
      x,
      y,
      blades: 3,
      height: 16 + (i % 2) * 5,
      spread: 13,
      phase: x * 0.03,
      tone: i % 2 === 0 ? 'deep' : 'mid',
      hasFlower: i % 3 === 1,
      flowerColor: flowerColors[(i + 1) % flowerColors.length],
    });
  });

  return tufts;
}

function buildForegroundGrassTufts(): GrassTuftDef[] {
  const flowerColors = ['#FFF7CC', '#FF8DA6', '#FFE259', '#F8FAFC'];
  const tufts: GrassTuftDef[] = [];

  // Lush left foreground meadow & bush silhouettes
  for (let i = 0; i < 11; i += 1) {
    const x = -12 + i * 44;
    const y = HD_HEIGHT + 4 - (i < 4 ? 14 - i * 2 : 0);
    tufts.push({
      x,
      y,
      blades: 4,
      height: 36 + (i % 3) * 10,
      spread: 24,
      phase: x * 0.03,
      tone: i % 3 === 0 ? 'deep' : i % 3 === 1 ? 'mid' : 'bright',
      hasFlower: i % 2 === 0,
      flowerColor: flowerColors[i % flowerColors.length],
    });
  }

  // Low subtle roadside blades along center-bottom edge (keeps trail & sign open)
  for (let i = 0; i < 7; i += 1) {
    const x = 472 + i * 58;
    const y = HD_HEIGHT + 6;
    tufts.push({
      x,
      y,
      blades: 3,
      height: 22 + (i % 2) * 7,
      spread: 18,
      phase: x * 0.03,
      tone: i % 2 === 0 ? 'mid' : 'bright',
      hasFlower: i === 1 || i === 4,
      flowerColor: flowerColors[(i + 2) % flowerColors.length],
    });
  }

  // Lush right foreground bush & fence grass silhouettes
  for (let i = 0; i < 10; i += 1) {
    const x = 882 + i * 44;
    const y = HD_HEIGHT + 4 - (i > 6 ? (i - 6) * 6 : 0);
    tufts.push({
      x,
      y,
      blades: 4,
      height: 34 + ((i + 1) % 3) * 11,
      spread: 24,
      phase: x * 0.03,
      tone: i % 3 === 0 ? 'bright' : i % 3 === 1 ? 'mid' : 'deep',
      hasFlower: i % 2 === 1,
      flowerColor: flowerColors[(i + 1) % flowerColors.length],
    });
  }

  return tufts;
}

function drawGouacheGrassTuft(
  ctx: CanvasRenderingContext2D,
  tuft: GrassTuftDef,
  offsetX: number,
  time: number,
  scale = 1,
): void {
  const baseX = tuft.x + offsetX;
  const baseY = tuft.y;
  const primaryFill =
    tuft.tone === 'deep'
      ? '#348E1D'
      : tuft.tone === 'mid'
        ? '#4FB828'
        : '#76D83C';
  const highlightFill = tuft.tone === 'deep' ? '#54B82E' : '#9BF054';

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (let b = 0; b < tuft.blades; b += 1) {
    const t = tuft.blades > 1 ? b / (tuft.blades - 1) - 0.5 : 0;
    const bx = baseX + t * tuft.spread * scale;
    const h = tuft.height * (1 - Math.abs(t) * 0.25) * scale;
    const lean = t * 13 * scale;
    const sway =
      (Math.sin(time * 2.1 + tuft.x * 0.03 + b * 0.45) * 6.5 +
        Math.sin(time * 3.5 + tuft.phase + b) * 1.8) *
      scale;
    const tipX = bx + lean + sway;
    const tipY = baseY - h;
    const width = (4.8 - Math.abs(t) * 1.2) * scale;

    ctx.beginPath();
    ctx.moveTo(bx - width, baseY + 2);
    ctx.quadraticCurveTo(bx + lean * 0.35 + sway * 0.45 - width * 0.3, baseY - h * 0.56, tipX, tipY);
    ctx.quadraticCurveTo(bx + lean * 0.5 + sway * 0.35 + width * 0.5, baseY - h * 0.48, bx + width, baseY + 2);
    ctx.closePath();

    ctx.fillStyle = b === Math.floor(tuft.blades / 2) ? highlightFill : primaryFill;
    ctx.fill();
    ctx.lineWidth = 1.9 * scale;
    ctx.strokeStyle = '#1E0B03';
    ctx.stroke();
  }

  if (tuft.hasFlower) {
    const stemSway = Math.sin(time * 2.1 + tuft.x * 0.03 + 0.7) * 5.2 * scale;
    const fx = baseX + 5 * scale + stemSway;
    const fy = baseY - tuft.height * 0.84 * scale;

    ctx.beginPath();
    ctx.moveTo(baseX + 2 * scale, baseY + 1);
    ctx.quadraticCurveTo(baseX + 3 * scale + stemSway * 0.45, baseY - tuft.height * 0.42 * scale, fx, fy);
    ctx.lineWidth = 1.8 * scale;
    ctx.strokeStyle = '#2E6E16';
    ctx.stroke();

    // 4-petal wildflower head
    for (let p = 0; p < 4; p += 1) {
      const ang = (p * Math.PI) / 2 + time * 0.3;
      const px = fx + Math.cos(ang) * 3.1 * scale;
      const py = fy + Math.sin(ang) * 3.1 * scale;
      ctx.beginPath();
      ctx.arc(px, py, 2.3 * scale, 0, Math.PI * 2);
      ctx.fillStyle = tuft.flowerColor;
      ctx.fill();
      ctx.lineWidth = 1.1 * scale;
      ctx.strokeStyle = '#1E0B03';
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(fx, fy, 2.0 * scale, 0, Math.PI * 2);
    ctx.fillStyle = '#F7B728';
    ctx.fill();
  }

  ctx.restore();
}

export function createRoute11SceneRenderer(): SceneHooks & {
  drawWildUnderlay(
    rc: SceneRenderContext,
    w: SceneWildEntity,
    distToPlayer: number,
  ): void;
} {
  let smoothParallax = 0;
  let prevPlayerX: number | null = null;
  let lastFootstepSfxAt = -10;
  let nextFootstepIdx = 0;

  const wildAlerts = new Map<string, WildAlertState>();
  const midgroundTufts = buildMidgroundGrassTufts();
  const foregroundTufts = buildForegroundGrassTufts();

  const farClouds: CloudPuffDef[] = [
    { x: 560, y: 42, w: 128, h: 32, speed: 4.5, alpha: 0.22 },
    { x: 860, y: 28, w: 146, h: 34, speed: 3.4, alpha: 0.2 },
    { x: 1120, y: 54, w: 118, h: 28, speed: 5.2, alpha: 0.18 },
  ];

  const pollen: PollenMote[] = Array.from({ length: 34 }, (_, i) => ({
    x: (i * 53) % HD_WIDTH,
    y: 70 + ((i * 41) % (HD_HEIGHT - 130)),
    vx: 11 + (i % 5) * 3.6,
    vy: 3 + Math.sin(i * 1.1) * 4.5,
    r: 1.4 + (i % 3) * 0.85,
    phase: i * 0.68,
    depth: 0.55 + (i % 4) * 0.22,
    tint: i % 3 === 0 ? '#FFF9C4' : i % 3 === 1 ? '#FFE985' : '#FFFFFF',
  }));

  const butterflies: MeadowButterfly[] = [
    { cx: 295, cy: 365, rx: 32, ry: 16, speed: 0.9, phase: 0.4, wingColor: '#FFF394', trimColor: '#F59E0B' },
    { cx: 640, cy: 265, rx: 38, ry: 18, speed: 0.78, phase: 2.1, wingColor: '#A7F3D0', trimColor: '#10B981' },
    { cx: 990, cy: 325, rx: 34, ry: 15, speed: 0.86, phase: 4.0, wingColor: '#FDE68A', trimColor: '#EA580C' },
    { cx: 1130, cy: 560, rx: 28, ry: 14, speed: 1.02, phase: 5.3, wingColor: '#BAE6FD', trimColor: '#0284C7' },
  ];

  const footstepParticles: FootstepParticle[] = Array.from(
    { length: MAX_FOOTSTEP_PARTICLES },
    (): FootstepParticle => ({
      active: false,
      kind: 'dust',
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0.45,
      size: 5,
      rot: 0,
      vRot: 0,
      color: '#E8C688',
    }),
  );

  function spawnFootstepParticle(partial: Omit<FootstepParticle, 'active'>): void {
    const slot = footstepParticles[nextFootstepIdx];
    slot.active = true;
    slot.kind = partial.kind;
    slot.x = partial.x;
    slot.y = partial.y;
    slot.vx = partial.vx;
    slot.vy = partial.vy;
    slot.life = partial.life;
    slot.maxLife = partial.maxLife;
    slot.size = partial.size;
    slot.rot = partial.rot;
    slot.vRot = partial.vRot;
    slot.color = partial.color;
    nextFootstepIdx = (nextFootstepIdx + 1) % MAX_FOOTSTEP_PARTICLES;
  }

  function emitFootstepBurst(wx: number, wy: number, moveDx: number): void {
    const onGrass = isNearRoadsideGrass(wx, wy);
    const trailDir = moveDx === 0 ? 0 : -Math.sign(moveDx);

    if (onGrass) {
      for (let i = 0; i < 4; i += 1) {
        const spread = (i - 1.5) * 0.45;
        spawnFootstepParticle({
          kind: 'grass',
          x: wx + (Math.random() - 0.5) * 14,
          y: wy - 2,
          vx: trailDir * (14 + Math.random() * 14) + spread * 24,
          vy: -22 - Math.random() * 20,
          life: 0.48 + Math.random() * 0.14,
          maxLife: 0.62,
          size: 4.5 + Math.random() * 2.2,
          rot: Math.random() * Math.PI,
          vRot: (Math.random() - 0.5) * 9,
          color: i % 2 === 0 ? '#7EE240' : '#43AA22',
        });
      }
    }

    // Warm trail dust puffs (#E8C688) on dirt path (plus 1 light puff on grass edges)
    const dustCount = onGrass ? 1 : 3;
    for (let i = 0; i < dustCount; i += 1) {
      spawnFootstepParticle({
        kind: 'dust',
        x: wx + (Math.random() - 0.5) * 12,
        y: wy - 1,
        vx: trailDir * (12 + Math.random() * 14) + (Math.random() - 0.5) * 20,
        vy: -10 - Math.random() * 14,
        life: 0.44 + Math.random() * 0.12,
        maxLife: 0.56,
        size: 5.2 + Math.random() * 3.4,
        rot: 0,
        vRot: 0,
        color: i % 2 === 0 ? '#E8C688' : '#F3DAA9',
      });
    }
  }

  function updateParallax(rc: SceneRenderContext): void {
    const targetNorm = clamp(rc.playerX / WORLD_WIDTH - 0.5, -0.5, 0.5);
    const lerp = 1 - Math.exp(-7.5 * clamp(rc.dt, 0.001, 0.05));
    smoothParallax += (targetNorm - smoothParallax) * lerp;
  }

  function drawSparkleStar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    fill: string,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.32, -r * 0.32);
    ctx.lineTo(r, 0);
    ctx.lineTo(r * 0.32, r * 0.32);
    ctx.lineTo(0, r);
    ctx.lineTo(-r * 0.32, r * 0.32);
    ctx.lineTo(-r, 0);
    ctx.lineTo(-r * 0.32, -r * 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawAlertBubble(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    symbol: '!' | '?',
    popScale: number,
    time: number,
  ): void {
    const s = ENTITY_SCALE;
    const isAlert = symbol === '!';
    const bob = Math.sin(time * 6.2) * 2.2 * s;

    ctx.save();
    ctx.translate(x, y + bob);
    ctx.scale(popScale, popScale);

    // Subtle soft aura behind bubble
    ctx.beginPath();
    ctx.arc(0, 0, 18 * s, 0, Math.PI * 2);
    ctx.fillStyle = isAlert ? 'rgba(255, 118, 87, 0.22)' : 'rgba(255, 222, 102, 0.22)';
    ctx.fill();

    // Hand-inked Ghibli parchment speech bubble
    const bw = 28 * s;
    const bh = 25 * s;
    ctx.beginPath();
    ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 8 * s);
    ctx.fillStyle = '#FFF8E1';
    ctx.fill();
    ctx.lineWidth = 2.4 * s;
    ctx.strokeStyle = '#1E0B03';
    ctx.stroke();

    // Pointer tail
    ctx.beginPath();
    ctx.moveTo(-4.5 * s, bh / 2 - 1);
    ctx.lineTo(0, bh / 2 + 6.5 * s);
    ctx.lineTo(4.5 * s, bh / 2 - 1);
    ctx.closePath();
    ctx.fillStyle = '#FFF8E1';
    ctx.fill();
    ctx.lineWidth = 2.2 * s;
    ctx.strokeStyle = '#1E0B03';
    ctx.stroke();

    // Cover inner seam
    ctx.beginPath();
    ctx.moveTo(-4 * s, bh / 2 - 1.5);
    ctx.lineTo(4 * s, bh / 2 - 1.5);
    ctx.lineWidth = 3 * s;
    ctx.strokeStyle = '#FFF8E1';
    ctx.stroke();

    // Glyph
    ctx.fillStyle = isAlert ? '#DC2626' : '#C26B10';
    ctx.font = `900 ${Math.round(16 * s)}px "PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(symbol, 0, 1);

    ctx.restore();
  }

  return {
    drawBackgroundAndLight(rc: SceneRenderContext): void {
      const { ctx, bgImg, time } = rc;
      updateParallax(rc);

      const farShiftX = -smoothParallax * 12; // ±6px parallax shift

      // 1. Midground map_route11.jpg drawn full-frame (0, 0, HD_WIDTH, HD_HEIGHT)
      //    so walkBounds, portals, egg_r11_milk, and wildSpawns stay 100% aligned with world.ts.
      if (bgImg) {
        ctx.drawImage(bgImg, 0, 0, HD_WIDTH, HD_HEIGHT);
      } else {
        const grad = ctx.createLinearGradient(0, 0, 0, HD_HEIGHT);
        grad.addColorStop(0, '#6BC0F2');
        grad.addColorStop(0.45, '#B2E4FF');
        grad.addColorStop(1, '#79C455');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, HD_WIDTH, HD_HEIGHT);
      }

      // 2. Far sky/horizon shimmer & gentle drifting clouds (±6px parallax)
      //    Clipped softly past the mushroom tree canopy so midground landmarks stay razor crisp.
      ctx.save();
      ctx.beginPath();
      ctx.rect(470, 0, HD_WIDTH - 470, 178);
      ctx.clip();

      const horizonShimmer = 0.08 + 0.04 * Math.sin(time * 0.9);
      const hazeGrad = ctx.createLinearGradient(0, 95, 0, 180);
      hazeGrad.addColorStop(0, 'rgba(255, 251, 224, 0)');
      hazeGrad.addColorStop(0.55, `rgba(255, 248, 205, ${horizonShimmer})`);
      hazeGrad.addColorStop(1, 'rgba(255, 248, 205, 0)');
      ctx.fillStyle = hazeGrad;
      ctx.fillRect(470 + farShiftX, 95, HD_WIDTH - 460, 85);

      for (const c of farClouds) {
        const span = 820;
        const cx = 490 + (((c.x - 490 + time * c.speed) % span) + span) % span + farShiftX;
        ctx.globalAlpha = c.alpha * (0.85 + 0.15 * Math.sin(time * 0.7 + c.x));
        ctx.fillStyle = '#FFFDF4';
        ctx.beginPath();
        ctx.ellipse(cx, c.y, c.w * 0.5, c.h * 0.5, 0, 0, Math.PI * 2);
        ctx.ellipse(cx - c.w * 0.24, c.y + 4, c.w * 0.32, c.h * 0.4, 0, 0, Math.PI * 2);
        ctx.ellipse(cx + c.w * 0.25, c.y + 5, c.w * 0.28, c.h * 0.36, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 3. Ambient Motion #2: Dappled canopy sunlight shafts & shifting warm pools across the dirt path
      ctx.save();
      const beamBreath = 0.78 + 0.22 * Math.sin(time * 0.72);
      const shaftSwing = Math.sin(time * 0.45) * 18;

      const shaft1 = ctx.createLinearGradient(160 + shaftSwing, 40, 720 + shaftSwing, 660);
      shaft1.addColorStop(0, `rgba(255, 246, 188, ${0.22 * beamBreath})`);
      shaft1.addColorStop(0.52, `rgba(255, 236, 162, ${0.1 * beamBreath})`);
      shaft1.addColorStop(1, 'rgba(255, 236, 162, 0)');
      ctx.fillStyle = shaft1;
      ctx.beginPath();
      ctx.moveTo(150 + shaftSwing, 0);
      ctx.lineTo(360 + shaftSwing, 0);
      ctx.lineTo(790 + shaftSwing * 0.6, HD_HEIGHT);
      ctx.lineTo(430 + shaftSwing * 0.6, HD_HEIGHT);
      ctx.closePath();
      ctx.fill();

      const shaft2 = ctx.createLinearGradient(340 - shaftSwing * 0.6, 0, 960 - shaftSwing * 0.6, 620);
      shaft2.addColorStop(0, `rgba(255, 249, 204, ${0.14 * beamBreath})`);
      shaft2.addColorStop(0.55, `rgba(255, 238, 174, ${0.06 * beamBreath})`);
      shaft2.addColorStop(1, 'rgba(255, 238, 174, 0)');
      ctx.fillStyle = shaft2;
      ctx.beginPath();
      ctx.moveTo(395 - shaftSwing * 0.5, 0);
      ctx.lineTo(525 - shaftSwing * 0.5, 0);
      ctx.lineTo(980 - shaftSwing * 0.3, HD_HEIGHT);
      ctx.lineTo(760 - shaftSwing * 0.3, HD_HEIGHT);
      ctx.closePath();
      ctx.fill();

      // Shifting warm dappled sunlight pools on the sandy trail
      const pools = [
        { x: 470, y: 450, rx: 145, ry: 48, phase: 0.2 },
        { x: 690, y: 410, rx: 120, ry: 40, phase: 1.8 },
        { x: 870, y: 340, rx: 98, ry: 32, phase: 3.1 },
      ];
      for (const p of pools) {
        const px = p.x + Math.sin(time * 0.68 + p.phase) * 20;
        const py = p.y + Math.cos(time * 0.52 + p.phase) * 7;
        const a = 0.1 + 0.05 * Math.sin(time * 1.1 + p.phase);
        const pg = ctx.createRadialGradient(px, py, 8, px, py, p.rx);
        pg.addColorStop(0, `rgba(255, 246, 186, ${a})`);
        pg.addColorStop(0.65, `rgba(255, 232, 150, ${a * 0.45})`);
        pg.addColorStop(1, 'rgba(255, 232, 150, 0)');
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.ellipse(px, py, p.rx, p.ry, -0.14, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 4. Midground swaying grass & wildflowers along trail edges (0px parallax, behind actors)
      for (const tuft of midgroundTufts) {
        drawGouacheGrassTuft(ctx, tuft, 0, time, 0.92);
      }
    },

    drawWildUnderlay(
      rc: SceneRenderContext,
      w: SceneWildEntity,
      _distToPlayer: number,
    ): void {
      const { ctx, time } = rc;
      const wHd = worldToHd(w.x, w.y);
      const s = ENTITY_SCALE;
      const species = getSpecies(w.speciesId);
      const primaryType = species.types[0] ?? '普';
      const meta = TYPE_META[primaryType];
      const rgb = hexToRgb(meta.highlight || meta.bg);

      // Ambient Motion #4A: Soft sunlit elemental ground aura ring + dynamic contact pulse
      const pulse = 0.88 + 0.12 * Math.sin(time * 3.4 + w.phase);
      const auraRx = (w.isShiny ? 34 : 28) * s * pulse;
      const auraRy = auraRx * 0.4;

      ctx.save();
      const auraGrad = ctx.createRadialGradient(
        wHd.x,
        wHd.y,
        4 * s,
        wHd.x,
        wHd.y,
        auraRx * 1.25,
      );
      auraGrad.addColorStop(
        0,
        `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${w.isShiny ? 0.34 : 0.24})`,
      );
      auraGrad.addColorStop(
        0.65,
        `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${w.isShiny ? 0.16 : 0.1})`,
      );
      auraGrad.addColorStop(1, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0)`);
      ctx.fillStyle = auraGrad;
      ctx.beginPath();
      ctx.ellipse(wHd.x, wHd.y, auraRx * 1.25, auraRy * 1.25, 0, 0, Math.PI * 2);
      ctx.fill();

      // Crisp inner breathing elemental halo ring
      ctx.beginPath();
      ctx.ellipse(wHd.x, wHd.y, auraRx * 0.92, auraRy * 0.92, 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${0.52 + 0.24 * Math.sin(time * 3.2 + w.phase)})`;
      ctx.lineWidth = 1.8 * s;
      ctx.stroke();

      // Ground sparkles orbiting the elemental aura ring under the sprite's feet
      const groundGlintCount = w.isShiny ? 3 : 1;
      for (let i = 0; i < groundGlintCount; i += 1) {
        const ang = time * (w.isShiny ? 2.2 : 1.35) + w.phase + (i * Math.PI * 2) / groundGlintCount;
        const gx = wHd.x + Math.cos(ang) * auraRx * 0.95;
        const gy = wHd.y + Math.sin(ang) * auraRy * 0.95;
        const gr = (w.isShiny ? 3.8 : 2.8) * (0.72 + 0.28 * Math.sin(time * 5 + i)) * s;
        drawSparkleStar(ctx, gx, gy, gr, w.isShiny ? '#FFF6A9' : meta.highlight);
      }
      ctx.restore();
    },

    drawWildOverlay(
      rc: SceneRenderContext,
      w: SceneWildEntity,
      distToPlayer: number,
    ): void {
      const { ctx, time } = rc;
      const wHd = worldToHd(w.x, w.y);
      const s = ENTITY_SCALE;
      const species = getSpecies(w.speciesId);
      const primaryType = species.types[0] ?? '普';
      const meta = TYPE_META[primaryType];

      // Elevated top sparkles above the sprite
      const glintCount = w.isShiny ? 3 : 1;
      for (let i = 0; i < glintCount; i += 1) {
        const ang = time * (w.isShiny ? 2.4 : 1.5) + w.phase + (i * Math.PI * 2) / glintCount;
        const gx = wHd.x + Math.cos(ang) * 20 * s;
        const gy = wHd.y - 58 * s + Math.sin(ang * 1.3) * 5 * s;
        const gr = (w.isShiny ? 4.2 : 3.0) * (0.72 + 0.28 * Math.sin(time * 5 + i)) * s;
        drawSparkleStar(ctx, gx, gy, gr, w.isShiny ? '#FFF6A9' : meta.highlight);
      }

      // Ambient Motion #4B: Reactive Alert Bubble ('!' or '?') within 155px world units
      let state = wildAlerts.get(w.id);
      if (!state) {
        state = {
          inRange: false,
          mode: 'none',
          popStart: -10,
          lastChimeAt: -10,
        };
        wildAlerts.set(w.id, state);
      }

      if (distToPlayer <= ALERT_RANGE_WORLD) {
        const nextMode: 'curious' | 'alert' =
          distToPlayer <= ALERT_CLOSE_WORLD ? 'alert' : 'curious';
        const justEntered = !state.inRange;
        const escalated = state.mode === 'curious' && nextMode === 'alert';
        state.inRange = true;
        state.mode = nextMode;

        if (justEntered || escalated) {
          state.popStart = time;
          if (time - state.lastChimeAt >= ALERT_CHIME_COOLDOWN_SEC) {
            state.lastChimeAt = time;
            audio.playSfx('alertChime');
          }
        }

        // Spring scale pop (0 -> 1.24 -> 0.94 -> 1.0)
        const elapsed = clamp(time - state.popStart, 0, 0.32);
        const t = elapsed / 0.32;
        const popScale =
          t < 1
            ? 1 - Math.pow(1 - t, 3) * (1 - Math.sin(t * Math.PI * 1.4) * 0.35)
            : 1;

        const hasTutBadge = rc.tutorialStep === 2 && w.speciesId === 'mianmianqiu';
        const bx = hasTutBadge ? wHd.x + 36 * s : wHd.x;
        const by = hasTutBadge ? wHd.y - 68 * s : wHd.y - 78 * s;

        drawAlertBubble(
          ctx,
          bx,
          by,
          state.mode === 'alert' ? '!' : '?',
          Math.max(0.25, popScale),
          time,
        );
      } else if (distToPlayer >= ALERT_HYSTERESIS_WORLD) {
        state.inRange = false;
        state.mode = 'none';
      } else if (state.inRange && state.mode !== 'none') {
        const hasTutBadge = rc.tutorialStep === 2 && w.speciesId === 'mianmianqiu';
        const bx = hasTutBadge ? wHd.x + 36 * s : wHd.x;
        const by = hasTutBadge ? wHd.y - 68 * s : wHd.y - 78 * s;
        drawAlertBubble(ctx, bx, by, state.mode === 'alert' ? '!' : '?', 1, time);
      }
    },

    onFootstep(rc: SceneRenderContext): void {
      if (!rc.playerMoving) {
        lastFootstepSfxAt = -10;
        return;
      }
      if (lastFootstepSfxAt < 0 || rc.time < lastFootstepSfxAt || rc.time - lastFootstepSfxAt >= 0.24) {
        lastFootstepSfxAt = rc.time;
        const moveDx = prevPlayerX !== null ? rc.playerX - prevPlayerX : 0;
        emitFootstepBurst(rc.playerX, rc.playerY, moveDx);
        audio.playSfx(
          isNearRoadsideGrass(rc.playerX, rc.playerY) ? 'footstepGrass' : 'footstepSand',
        );
      }
    },

    drawForegroundAtmosphere(rc: SceneRenderContext): void {
      const { ctx, dt, time } = rc;
      const safeDt = clamp(dt, 0.001, 0.05);
      const s = ENTITY_SCALE;
      const fgShiftX = smoothParallax * 28; // ∓14px foreground parallax shift

      prevPlayerX = rc.playerX;

      // Render Route 11 footstep dust puffs & scattered grass blades
      for (const pt of footstepParticles) {
        if (!pt.active) continue;
        pt.life -= safeDt;
        if (pt.life <= 0) {
          pt.active = false;
          continue;
        }
        pt.x += pt.vx * safeDt;
        pt.y += pt.vy * safeDt;
        pt.vy += (pt.kind === 'grass' ? 54 : -6) * safeDt;
        pt.vx *= 0.94;
        pt.rot += pt.vRot * safeDt;

        const ptHd = worldToHd(pt.x, pt.y);
        const alpha = clamp(pt.life / pt.maxLife, 0, 1);

        ctx.save();
        if (pt.kind === 'grass') {
          ctx.globalAlpha = alpha * 0.92;
          ctx.translate(ptHd.x, ptHd.y);
          ctx.rotate(pt.rot);
          ctx.fillStyle = pt.color;
          ctx.strokeStyle = '#1E0B03';
          ctx.lineWidth = 1.2 * s;
          ctx.beginPath();
          ctx.ellipse(0, 0, pt.size * s, pt.size * 0.36 * s, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.globalAlpha = alpha * 0.72;
          const r = pt.size * s * (1.28 - alpha * 0.38);
          ctx.fillStyle = pt.color;
          ctx.beginPath();
          ctx.arc(ptHd.x, ptHd.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Ambient Motion #3: Drifting golden pollen motes & tiny meadow butterflies
      ctx.save();
      for (const p of pollen) {
        p.x += p.vx * p.depth * safeDt;
        p.y += (p.vy + Math.sin(time * 1.9 + p.phase) * 7.5) * safeDt;
        if (p.x > HD_WIDTH + 16) p.x = -12;
        if (p.y > HD_HEIGHT - 24) p.y = 55;
        if (p.y < 36) p.y = HD_HEIGHT - 60;

        const alpha = 0.34 + 0.4 * Math.sin(time * 2.4 + p.phase);
        ctx.globalAlpha = clamp(alpha, 0.08, 0.82);
        ctx.fillStyle = p.tint;
        ctx.beginPath();
        ctx.arc(p.x + fgShiftX * (p.depth - 0.5) * 0.45, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const bf of butterflies) {
        const bx = bf.cx + Math.sin(time * bf.speed + bf.phase) * bf.rx + fgShiftX * 0.35;
        const by =
          bf.cy +
          Math.sin(time * bf.speed * 2 + bf.phase) * bf.ry +
          Math.cos(time * 3.1 + bf.phase) * 3;
        const flap = 0.28 + 0.72 * Math.abs(Math.sin(time * 11.5 + bf.phase));

        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(Math.cos(time * bf.speed + bf.phase) * 0.24);
        ctx.globalAlpha = 0.92;
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#1E0B03';

        // Left & right wings
        ctx.fillStyle = bf.wingColor;
        ctx.beginPath();
        ctx.ellipse(-4.5 * flap, -1, 5.2 * flap, 4.2, -0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.ellipse(4.5 * flap, -1, 5.2 * flap, 4.2, 0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Body & warm trim dot
        ctx.fillStyle = bf.trimColor;
        ctx.beginPath();
        ctx.ellipse(0, 0, 1.4, 3.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();

      // Ambient Motion #1 (Foreground Layer): Lush roadside grass silhouettes & wildflowers (∓14px parallax)
      for (const tuft of foregroundTufts) {
        drawGouacheGrassTuft(ctx, tuft, fgShiftX, time, 1);
      }

      // Foreground overhanging sunlit canopy leaves & leaf-shadow dapple at top-left corner (∓14px parallax)
      ctx.save();
      const canopyLeaves = [
        { x: 24, y: 12, rx: 34, ry: 14, baseRot: 0.36, color: '#4AB626' },
        { x: 92, y: 6, rx: 38, ry: 15, baseRot: 0.22, color: '#64CD34' },
        { x: 172, y: 8, rx: 32, ry: 13, baseRot: 0.14, color: '#3B9E1B' },
        { x: 248, y: 4, rx: 28, ry: 11, baseRot: 0.28, color: '#78DC44' },
      ];
      for (let i = 0; i < canopyLeaves.length; i += 1) {
        const lf = canopyLeaves[i];
        const swayRot = Math.sin(time * 1.9 + i * 0.85) * 0.08;
        ctx.save();
        ctx.translate(lf.x + fgShiftX * 0.85, lf.y);
        ctx.rotate(lf.baseRot + swayRot);
        ctx.fillStyle = lf.color;
        ctx.strokeStyle = '#1E0B03';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, lf.rx, lf.ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Soft warm sunlit canopy vignette framing without blur
      const vig = ctx.createRadialGradient(
        HD_WIDTH * 0.5 + fgShiftX * 0.5,
        HD_HEIGHT * 0.45,
        HD_WIDTH * 0.36,
        HD_WIDTH * 0.5 + fgShiftX * 0.5,
        HD_HEIGHT * 0.48,
        HD_WIDTH * 0.72,
      );
      vig.addColorStop(0, 'rgba(255, 245, 195, 0)');
      vig.addColorStop(1, 'rgba(38, 62, 18, 0.14)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, HD_WIDTH, HD_HEIGHT);
      ctx.restore();
    },

    getAmbientMotionCount(): number {
      return 4;
    },
  };
}
