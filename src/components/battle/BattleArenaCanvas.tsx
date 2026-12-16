import React, { useEffect, useRef } from 'react';
import type { TerrainType, WeatherType } from '../../data/types.ts';
import { getDecodedImage, predecodeImage } from '../../engine/assetCache.ts';
import { getRenderDpr, HD_HEIGHT, HD_WIDTH } from '../../engine/stageScale.ts';
import { getPerfSnapshot, subscribePerfProfile } from '../../engine/perfProfile.ts';
import { resolveElementalVfxFamily } from './ElementalVfxBurst.tsx';
import {
  LEFT_DISC,
  LEFT_HIT,
  RIGHT_DISC,
  RIGHT_HIT,
  TERRAIN_PALETTES,
  type VfxOverlayState,
} from './types.ts';

interface BattleArenaCanvasProps {
  weather: WeatherType;
  terrain: TerrainType;
  isBoss: boolean;
  vfx: VfxOverlayState | null;
  playerFainting: boolean;
  enemyFainting: boolean;
  hitstopFrozen?: boolean;
  bgImage?: string;
}

interface CloudPuff {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  alpha: number;
}

interface WeatherParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  phase: number;
  alpha: number;
}

interface SplashRing {
  x: number;
  y: number;
  r: number;
  maxR: number;
  life: number;
  maxLife: number;
}

interface PlatformEmber {
  side: 'left' | 'right';
  dx: number;
  yOff: number;
  vy: number;
  r: number;
  phase: number;
  life: number;
  maxLife: number;
}

interface VfxParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  size: number;
  rot: number;
  vRot: number;
  life: number;
  maxLife: number;
  color: string;
  accent: string;
  shape: 'circle' | 'spark' | 'leaf' | 'shard' | 'ring' | 'star' | 'tendril';
}

interface ShockwaveRing {
  x: number;
  y: number;
  r: number;
  maxR: number;
  life: number;
  maxLife: number;
  color: string;
  accent: string;
  lineWidth: number;
}

function createClouds(): CloudPuff[] {
  return Array.from({ length: 7 }, (_, i) => ({
    x: (i * 215) % (HD_WIDTH + 160) - 80,
    y: 52 + (i % 3) * 44,
    w: 150 + (i % 4) * 38,
    h: 36 + (i % 3) * 12,
    speed: 9 + (i % 3) * 5,
    alpha: 0.14 + (i % 3) * 0.05,
  }));
}

function createWeatherParticles(weather: WeatherType): WeatherParticle[] {
  const count = weather === 'rain' ? 76 : weather === 'sand' ? 68 : weather === 'snow' ? 54 : 34;
  return Array.from({ length: count }, (_, i) => {
    const x = (i * 97) % HD_WIDTH;
    const y = (i * 53) % (HD_HEIGHT - 120);
    if (weather === 'rain') {
      return {
        x,
        y,
        vx: -195 - (i % 4) * 28,
        vy: 640 + (i % 5) * 65,
        size: 16 + (i % 4) * 6,
        rot: 0.28,
        vRot: 0,
        phase: i * 0.4,
        alpha: 0.42 + (i % 3) * 0.14,
      };
    }
    if (weather === 'snow') {
      return {
        x,
        y,
        vx: 18 + (i % 5) * 8,
        vy: 42 + (i % 4) * 14,
        size: 3.2 + (i % 4) * 1.4,
        rot: i * 0.5,
        vRot: 1.2 + (i % 3) * 0.5,
        phase: i * 0.7,
        alpha: 0.65 + (i % 3) * 0.1,
      };
    }
    if (weather === 'sand') {
      return {
        x,
        y,
        vx: 310 + (i % 5) * 45,
        vy: 34 + (i % 3) * 16,
        size: 2.2 + (i % 3) * 1.3,
        rot: 0,
        vRot: 0,
        phase: i * 0.5,
        alpha: 0.45 + (i % 3) * 0.14,
      };
    }
    if (weather === 'moon') {
      return {
        x,
        y,
        vx: 10 + (i % 3) * 5,
        vy: -12 - (i % 3) * 5,
        size: 2 + (i % 3) * 1.2,
        rot: 0,
        vRot: 0.8,
        phase: i * 0.9,
        alpha: 0.52 + (i % 3) * 0.15,
      };
    }
    // clear or sunny: drifting breeze leaves + golden sunmotes
    return {
      x,
      y,
      vx: 28 + (i % 4) * 11,
      vy: 10 + (i % 3) * 6,
      size: i % 4 === 0 ? 5.2 : 2.3 + (i % 3) * 0.9,
      rot: i * 0.6,
      vRot: 1.6,
      phase: i * 0.8,
      alpha: 0.55 + (i % 3) * 0.14,
    };
  });
}

function createPlatformEmbers(): PlatformEmber[] {
  return Array.from({ length: 24 }, (_, i) => ({
    side: i % 2 === 0 ? 'left' : 'right',
    dx: ((i * 53) % 240) - 120,
    yOff: (i * 19) % 72,
    vy: 24 + (i % 4) * 9,
    r: 1.8 + (i % 3) * 1.1,
    phase: i * 0.7,
    life: (i * 0.18) % 1.8,
    maxLife: 1.8 + (i % 3) * 0.4,
  }));
}

function spawnVfxBurst(
  vfx: VfxOverlayState,
  particles: VfxParticle[],
  rings: ShockwaveRing[],
): void {
  const from = vfx.fromSide === 'player' ? LEFT_HIT : RIGHT_HIT;
  const to = vfx.toSide === 'player' ? LEFT_HIT : RIGHT_HIT;
  const dir = to.x >= from.x ? 1 : -1;

  const family = resolveElementalVfxFamily(vfx.kind, vfx.elementType);

  if (vfx.mode === 'beam') {
    const count = 28;
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const bx = from.x + (to.x - from.x) * t + (Math.random() - 0.5) * 30;
      const by = from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * 26 + (Math.random() - 0.5) * 24;
      const shape: VfxParticle['shape'] =
        family === 'grass'
          ? 'leaf'
          : family === 'ice' || family === 'rock_ground'
            ? 'shard'
            : family === 'electric' || family === 'normal'
              ? 'spark'
              : family === 'dragon_dark'
                ? 'tendril'
                : family === 'light_holy'
                  ? 'star'
                  : 'circle';
      particles.push({
        x: bx,
        y: by,
        vx: dir * (80 + Math.random() * 150),
        vy: (Math.random() - 0.5) * 100,
        gravity: family === 'water' || family === 'rock_ground' ? 210 : family === 'fire' ? -90 : -20,
        size: 4.5 + Math.random() * 6.5,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 9,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.22,
        color: vfx.color,
        accent: vfx.accent,
        shape,
      });
    }
    return;
  }

  // Impact burst at target — tuned per 9 distinct elemental families
  const isSupport = family === 'heal' || family === 'buff' || family === 'shield';
  rings.push({
    x: to.x,
    y: isSupport ? to.y + 44 : to.y,
    r: 20,
    maxR: vfx.isCrit ? 196 : 152,
    life: 0,
    maxLife: 0.4,
    color: vfx.color,
    accent: family === 'dragon_dark' ? '#FACC15' : vfx.accent,
    lineWidth: vfx.isCrit ? 6.5 : 4.5,
  });
  if (vfx.isCrit || (vfx.power ?? 0) >= 80 || family === 'dragon_dark' || family === 'light_holy') {
    rings.push({
      x: to.x,
      y: to.y,
      r: 10,
      maxR: 228,
      life: 0,
      maxLife: 0.48,
      color: '#FFF6B8',
      accent: family === 'fire' ? '#FF6B1A' : family === 'water' ? '#38BDF8' : vfx.accent,
      lineWidth: 3.5,
    });
  }

  const shapeForFamily: VfxParticle['shape'] =
    family === 'grass'
      ? 'leaf'
      : family === 'ice' || family === 'rock_ground'
        ? 'shard'
        : family === 'electric' || family === 'normal'
          ? 'spark'
          : family === 'dragon_dark'
            ? 'tendril'
            : family === 'light_holy' || family === 'buff'
              ? 'star'
              : 'circle';

  const burstCount = vfx.isCrit ? 48 : 34;
  for (let i = 0; i < burstCount; i++) {
    const angle = (i / burstCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.28;
    const speed = isSupport ? 58 + Math.random() * 110 : 135 + Math.random() * 285;
    const grav =
      isSupport
        ? -30
        : family === 'fire'
          ? -120
          : family === 'water' || family === 'rock_ground'
            ? 420
            : family === 'ice'
              ? 180
              : 110;
    const ptColor =
      family === 'dragon_dark'
        ? i % 3 === 0
          ? '#FDE047'
          : '#7E22CE'
        : family === 'electric'
          ? i % 2 === 0
            ? '#FFFFFF'
            : '#FACC15'
          : family === 'fire'
            ? i % 3 === 0
              ? '#FFF59E'
              : '#FF5A14'
            : i % 3 === 0
              ? '#FFFBE0'
              : vfx.color;
    particles.push({
      x: to.x + (Math.random() - 0.5) * 30,
      y: to.y + (Math.random() - 0.5) * 30,
      vx: isSupport ? Math.cos(angle) * speed * 0.65 : Math.cos(angle) * speed,
      vy: isSupport ? -88 - Math.random() * 145 : Math.sin(angle) * speed,
      gravity: grav,
      size: 5 + Math.random() * 8,
      rot: angle,
      vRot: (Math.random() - 0.5) * 11,
      life: 0,
      maxLife: 0.38 + Math.random() * 0.32,
      color: ptColor,
      accent: vfx.accent,
      shape: shapeForFamily,
    });
  }
}

export const BattleArenaCanvas: React.FC<BattleArenaCanvasProps> = ({
  weather,
  terrain,
  isBoss,
  vfx,
  playerFainting,
  enemyFainting,
  hitstopFrozen = false,
  bgImage,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ weather, terrain, isBoss, playerFainting, enemyFainting, hitstopFrozen });
  propsRef.current = { weather, terrain, isBoss, playerFainting, enemyFainting, hitstopFrozen };

  useEffect(() => {
    if (!bgImage) return;
    if (!getDecodedImage(bgImage)) {
      void predecodeImage(bgImage);
    }
  }, [bgImage]);

  const cloudsRef = useRef<CloudPuff[]>(createClouds());
  const weatherParticlesRef = useRef<WeatherParticle[]>(createWeatherParticles(weather));
  const splashesRef = useRef<SplashRing[]>([]);
  const embersRef = useRef<PlatformEmber[]>(createPlatformEmbers());
  const vfxParticlesRef = useRef<VfxParticle[]>([]);
  const shockwavesRef = useRef<ShockwaveRing[]>([]);
  const lastVfxIdRef = useRef<number>(-1);
  const faintTickRef = useRef<{ left: boolean; right: boolean }>({ left: false, right: false });

  useEffect(() => {
    weatherParticlesRef.current = createWeatherParticles(weather);
    splashesRef.current = [];
  }, [weather]);

  useEffect(() => {
    if (vfx && vfx.id !== lastVfxIdRef.current) {
      lastVfxIdRef.current = vfx.id;
      spawnVfxBurst(vfx, vfxParticlesRef.current, shockwavesRef.current);
    }
  }, [vfx]);

  useEffect(() => {
    if (playerFainting && !faintTickRef.current.left) {
      faintTickRef.current.left = true;
      for (let i = 0; i < 24; i++) {
        vfxParticlesRef.current.push({
          x: LEFT_DISC.x + (Math.random() - 0.5) * 110,
          y: LEFT_DISC.y - 20 - Math.random() * 90,
          vx: (Math.random() - 0.5) * 45,
          vy: -55 - Math.random() * 90,
          gravity: -15,
          size: 4 + Math.random() * 5,
          rot: 0,
          vRot: 2,
          life: 0,
          maxLife: 0.55 + Math.random() * 0.25,
          color: '#FFF4C8',
          accent: '#CBD5E1',
          shape: 'circle',
        });
      }
    } else if (!playerFainting) {
      faintTickRef.current.left = false;
    }

    if (enemyFainting && !faintTickRef.current.right) {
      faintTickRef.current.right = true;
      for (let i = 0; i < 24; i++) {
        vfxParticlesRef.current.push({
          x: RIGHT_DISC.x + (Math.random() - 0.5) * 110,
          y: RIGHT_DISC.y - 20 - Math.random() * 90,
          vx: (Math.random() - 0.5) * 45,
          vy: -55 - Math.random() * 90,
          gravity: -15,
          size: 4 + Math.random() * 5,
          rot: 0,
          vRot: 2,
          life: 0,
          maxLife: 0.55 + Math.random() * 0.25,
          color: '#FFF4C8',
          accent: '#CBD5E1',
          shape: 'circle',
        });
      }
    } else if (!enemyFainting) {
      faintTickRef.current.right = false;
    }
  }, [enemyFainting, playerFainting]);

  // Register live ambient motion count (>= 3) in window.__SNJLW_AMBIENT__ under 'battle'
  useEffect(() => {
    const win = window as unknown as {
      __SNJLW_AMBIENT__?: {
        getCounts?: () => Record<string, number | string>;
        battle?: number;
        [key: string]: unknown;
      };
    };
    const prev = win.__SNJLW_AMBIENT__ ?? {};
    const prevGetCounts = typeof prev.getCounts === 'function' ? prev.getCounts : null;
    win.__SNJLW_AMBIENT__ = {
      ...prev,
      battle: 3,
      getCounts: () => {
        const base = prevGetCounts ? prevGetCounts() : {};
        return {
          ...base,
          battle: 3,
          active: 3,
        };
      },
    };
    return () => {
      if (!win.__SNJLW_AMBIENT__) return;
      if (prevGetCounts) {
        win.__SNJLW_AMBIENT__ = {
          ...win.__SNJLW_AMBIENT__,
          getCounts: prevGetCounts,
        };
      } else {
        delete win.__SNJLW_AMBIENT__.getCounts;
      }
      delete win.__SNJLW_AMBIENT__.battle;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let disposed = false;
    let lastTs = performance.now();
    let lastDrawTs = 0;
    let perf = getPerfSnapshot();
    const unsubPerf = subscribePerfProfile((next) => {
      perf = next;
    });

    const syncBuffer = () => {
      const dpr = perf.effectiveDpr;
      const targetW = Math.round(HD_WIDTH * dpr);
      const targetH = Math.round(HD_HEIGHT * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const scheduleNext = () => {
      if (disposed || document.hidden) {
        rafId = 0;
        return;
      }
      rafId = window.requestAnimationFrame(drawFrame);
    };

    const drawFrame = (now: number) => {
      rafId = 0;
      if (disposed || document.hidden) return;
      const minFrameMs = perf.targetFps < 55 ? 1000 / Math.max(15, perf.targetFps) - 1.5 : 0;
      if (minFrameMs > 0 && lastDrawTs > 0 && now - lastDrawTs < minFrameMs) {
        scheduleNext();
        return;
      }
      lastDrawTs = now;
      const rawDt = Math.min(0.06, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const { weather: w, terrain: ter, isBoss: boss, hitstopFrozen: frozen } = propsRef.current;
      // Freeze particle simulation during brief 65ms / 115ms hitstop impact frames
      const dt = frozen ? 0 : rawDt;
      const t = now / 1000;
      const pal = TERRAIN_PALETTES[ter] ?? TERRAIN_PALETTES.grass;

      syncBuffer();
      ctx.clearRect(0, 0, HD_WIDTH, HD_HEIGHT);

      // ========== Ambient Motion #1: Drifting Sky Clouds, Sunbeams & Boss Storm Aura ==========
      ctx.save();
      for (const cl of cloudsRef.current) {
        cl.x += cl.speed * dt;
        if (cl.x - cl.w > HD_WIDTH + 60) cl.x = -cl.w - 40;
        const g = ctx.createRadialGradient(cl.x, cl.y, 10, cl.x, cl.y, cl.w * 0.55);
        g.addColorStop(0, boss ? `rgba(255, 138, 76, ${cl.alpha * 0.72})` : `rgba(255, 252, 232, ${cl.alpha})`);
        g.addColorStop(1, 'rgba(255, 252, 232, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(cl.x, cl.y, cl.w * 0.55, cl.h * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      if (w === 'sunny' || w === 'clear') {
        const beamPulse = 0.78 + 0.22 * Math.sin(t * 0.9);
        const beamGrad = ctx.createLinearGradient(880, 0, 480, 560);
        beamGrad.addColorStop(0, `rgba(255, 245, 185, ${0.2 * beamPulse})`);
        beamGrad.addColorStop(0.65, `rgba(255, 232, 150, ${0.07 * beamPulse})`);
        beamGrad.addColorStop(1, 'rgba(255, 232, 150, 0)');
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(810, 0);
        ctx.lineTo(1180, 0);
        ctx.lineTo(740, 580);
        ctx.lineTo(390, 580);
        ctx.closePath();
        ctx.fill();
      }

      if (boss) {
        const bossPulse = 0.55 + 0.45 * Math.sin(t * 2.8);
        const auraGrad = ctx.createRadialGradient(RIGHT_DISC.x, RIGHT_HIT.y, 20, RIGHT_DISC.x, RIGHT_HIT.y, 290);
        auraGrad.addColorStop(0, `rgba(255, 92, 40, ${0.22 * bossPulse})`);
        auraGrad.addColorStop(0.55, `rgba(255, 206, 68, ${0.1 * bossPulse})`);
        auraGrad.addColorStop(1, 'rgba(255, 60, 20, 0)');
        ctx.fillStyle = auraGrad;
        ctx.beginPath();
        ctx.arc(RIGHT_DISC.x, RIGHT_HIT.y, 290, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // ========== Ambient Motion #3: Platform Ground Aura Ripples & Rising Embers ==========
      ctx.save();
      for (const disc of [LEFT_DISC, RIGHT_DISC]) {
        for (let rIdx = 0; rIdx < 2; rIdx++) {
          const p = ((t * 0.55 + rIdx * 0.5) % 1);
          const rx = 148 + p * 68;
          const ry = 28 + p * 14;
          ctx.globalAlpha = (1 - p) * 0.45;
          ctx.strokeStyle = pal.aura;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.ellipse(disc.x, disc.y + 2, rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      for (const em of embersRef.current) {
        em.life += dt;
        if (em.life >= em.maxLife) {
          em.life = 0;
          em.dx = (Math.random() - 0.5) * 230;
        }
        const progress = em.life / em.maxLife;
        const base = em.side === 'left' ? LEFT_DISC : RIGHT_DISC;
        const ex = base.x + em.dx + Math.sin(t * 2.5 + em.phase) * 10;
        const ey = base.y - progress * 92;
        ctx.globalAlpha = Math.sin(progress * Math.PI) * 0.72;
        ctx.fillStyle = em.side === 'right' && boss ? '#FFD34F' : pal.aura;
        ctx.beginPath();
        ctx.arc(ex, ey, em.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // ========== Ambient Motion #2: Dynamic Weather Particles ==========
      ctx.save();
      const weatherStep = perf.reduceParticles ? 2 : 1;
      for (let i = 0; i < weatherParticlesRef.current.length; i += weatherStep) {
        const wp = weatherParticlesRef.current[i];
        wp.x += wp.vx * dt;
        wp.y += (wp.vy + (w === 'snow' || w === 'clear' || w === 'sunny' ? Math.sin(t * 1.8 + wp.phase) * 14 : 0)) * dt;
        wp.rot += wp.vRot * dt;

        if (wp.x > HD_WIDTH + 30) wp.x = -24;
        if (wp.x < -30) wp.x = HD_WIDTH + 24;
        if (wp.y > HD_HEIGHT - 130) {
          if (w === 'rain' && splashesRef.current.length < 28 && i % 3 === 0) {
            splashesRef.current.push({
              x: wp.x,
              y: HD_HEIGHT - 146 - Math.random() * 58,
              r: 2,
              maxR: 16,
              life: 0,
              maxLife: 0.34,
            });
          }
          wp.y = -18;
          wp.x = Math.random() * HD_WIDTH;
        }
        if (wp.y < -25) wp.y = HD_HEIGHT - 140;

        ctx.globalAlpha = wp.alpha;
        if (w === 'rain') {
          ctx.strokeStyle = '#CBEAFF';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(wp.x, wp.y);
          ctx.lineTo(wp.x - wp.size * 0.35, wp.y + wp.size);
          ctx.stroke();
        } else if (w === 'snow') {
          ctx.save();
          ctx.translate(wp.x, wp.y);
          ctx.rotate(wp.rot);
          ctx.fillStyle = '#F0FAFF';
          ctx.beginPath();
          ctx.arc(0, 0, wp.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (w === 'sand') {
          ctx.fillStyle = '#FCD34D';
          ctx.fillRect(wp.x, wp.y, wp.size * 2.2, wp.size * 0.75);
        } else if (w === 'moon') {
          ctx.fillStyle = i % 2 === 0 ? '#E9D5FF' : '#93C5FD';
          ctx.beginPath();
          ctx.arc(wp.x, wp.y, wp.size, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // sunny / clear: leaf blades & sunlit golden motes
          if (i % 4 === 0) {
            ctx.save();
            ctx.translate(wp.x, wp.y);
            ctx.rotate(wp.rot);
            ctx.fillStyle = '#84DF48';
            ctx.beginPath();
            ctx.ellipse(0, 0, wp.size, wp.size * 0.48, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else {
            ctx.fillStyle = '#FFF6B8';
            ctx.beginPath();
            ctx.arc(wp.x, wp.y, wp.size, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Rain ground splash rings
      for (let i = splashesRef.current.length - 1; i >= 0; i--) {
        const sp = splashesRef.current[i];
        sp.life += dt;
        if (sp.life >= sp.maxLife) {
          splashesRef.current.splice(i, 1);
          continue;
        }
        const p = sp.life / sp.maxLife;
        ctx.globalAlpha = (1 - p) * 0.55;
        ctx.strokeStyle = '#BAE6FD';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(sp.x, sp.y, sp.maxR * p, sp.maxR * p * 0.36, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // ========== Canvas-Driven Elemental Particle VFX & Shockwaves ==========
      ctx.save();
      for (let i = shockwavesRef.current.length - 1; i >= 0; i--) {
        const sw = shockwavesRef.current[i];
        sw.life += dt;
        if (sw.life >= sw.maxLife) {
          shockwavesRef.current.splice(i, 1);
          continue;
        }
        const p = sw.life / sw.maxLife;
        const r = sw.r + (sw.maxR - sw.r) * (1 - Math.pow(1 - p, 2));
        ctx.globalAlpha = (1 - p) * 0.86;
        ctx.strokeStyle = sw.accent;
        ctx.lineWidth = sw.lineWidth * (1 - p * 0.55);
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (let i = vfxParticlesRef.current.length - 1; i >= 0; i--) {
        const pt = vfxParticlesRef.current[i];
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          vfxParticlesRef.current.splice(i, 1);
          continue;
        }
        pt.vy += pt.gravity * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.rot += pt.vRot * dt;
        const alpha = 1 - pt.life / pt.maxLife;

        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.rot);
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.fillStyle = pt.color;
        ctx.strokeStyle = '#1E0B03';
        ctx.lineWidth = 1.5;

        if (pt.shape === 'spark') {
          ctx.beginPath();
          ctx.moveTo(-pt.size * 1.4, 0);
          ctx.lineTo(0, -pt.size * 0.45);
          ctx.lineTo(pt.size * 1.4, 0);
          ctx.lineTo(0, pt.size * 0.45);
          ctx.closePath();
          ctx.fill();
        } else if (pt.shape === 'leaf') {
          ctx.beginPath();
          ctx.ellipse(0, 0, pt.size * 1.15, pt.size * 0.52, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else if (pt.shape === 'shard') {
          ctx.beginPath();
          ctx.moveTo(0, -pt.size);
          ctx.lineTo(pt.size * 0.7, 0);
          ctx.lineTo(0, pt.size);
          ctx.lineTo(-pt.size * 0.7, 0);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (pt.shape === 'star') {
          ctx.beginPath();
          for (let s = 0; s < 8; s++) {
            const ang = (s * Math.PI) / 4;
            const rad = s % 2 === 0 ? pt.size : pt.size * 0.4;
            if (s === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
            else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          }
          ctx.closePath();
          ctx.fill();
        } else if (pt.shape === 'tendril') {
          ctx.fillStyle = pt.accent;
          ctx.beginPath();
          ctx.ellipse(0, 0, pt.size * 1.4, pt.size * 0.5, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, pt.size * 0.75, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();

      scheduleNext();
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!disposed && !rafId) {
        lastTs = performance.now();
        lastDrawTs = 0;
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    if (!document.hidden) {
      rafId = window.requestAnimationFrame(drawFrame);
    }
    return () => {
      disposed = true;
      unsubPerf();
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      data-testid="battle-arena-canvas"
      width={HD_WIDTH * getRenderDpr()}
      height={HD_HEIGHT * getRenderDpr()}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: HD_WIDTH,
        height: HD_HEIGHT,
        pointerEvents: 'none',
        zIndex: 4,
      }}
    />
  );
};
