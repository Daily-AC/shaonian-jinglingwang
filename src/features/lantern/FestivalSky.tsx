import React, { useEffect, useRef } from 'react';
import type { Street } from '../../../shared/festival.ts';
import type { Lamp } from '../../../shared/lanternGame.ts';

// Particles are rendered in stage coordinates. Movement is time based and
// stops with the hidden tab. No per-frame React state or decoded image copies.
export interface Spark {
  lamp: Lamp;
  serial: number;
}
export function FestivalSky({
  street,
  bright,
  spark,
}: {
  street: Street;
  bright: boolean;
  spark: Spark | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const current = useRef({ bright, spark });
  current.current = { bright, spark };
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!ctx || !c) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const colours = ['#ffeaa0', '#96ffcf', '#ffc8ff'];
    const dots = Array.from({ length: 62 }, (_, i) => ({
      x: Math.random() * 1280,
      y: Math.random() * 650,
      r: 0.7 + Math.random() * 2.2,
      phi: i * 1.7,
      v: 6 + Math.random() * 12,
    }));
    const motes: { x: number; y: number; vx: number; vy: number; life: number; colour: string }[] = [];
    let frame = 0,
      last = 0,
      t = 0,
      seen = -1,
      wasBright = false;
    const burst = (x: number, y: number, n: number, colour: string) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI;
        const v = 45 + Math.random() * 138;
        motes.push({
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - 60,
          life: 0.5 + Math.random() * 0.48,
          colour,
        });
      }
    };
    const draw = (stamp: number) => {
      if (!motion.matches) frame = requestAnimationFrame(draw);
      if (document.hidden || stamp - last < 1000 / 38) return;
      const dt = Math.min(0.06, (stamp - last) / 1000);
      last = stamp;
      t += dt;
      ctx.clearRect(0, 0, 1280, 720);
      const state = current.current;
      if (state.spark && state.spark.serial !== seen) {
        seen = state.spark.serial;
        burst(640 + (state.spark.lamp - 1) * 240, 245, 24, colours[state.spark.lamp]);
      }
      if (state.bright && !wasBright) {
        for (let i = 0; i < 3; i++) burst(240 + 400 * i, i === 1 ? 106 : 202, 50, colours[i]);
      }
      wasBright = state.bright;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (state.bright && street === 2) {
        const u = (t * 0.35) % 2.6;
        if (u < 1) {
          const x = 1120 - u * 980,
            y = 15 + u * 258;
          const g = ctx.createLinearGradient(x, y, x + 135, y - 34);
          g.addColorStop(0, '#ffe5ff');
          g.addColorStop(1, '#bbacff00');
          ctx.strokeStyle = g;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 135, y - 34);
          ctx.stroke();
        }
      }
      ctx.fillStyle = street === 1 ? '#eaff95' : '#ffcf70';
      for (const f of dots) {
        const x = f.x + Math.sin(t * 0.6 + f.phi) * 18;
        const y = 645 - ((f.y + t * f.v) % 705);
        ctx.globalAlpha = (0.46 + 0.38 * Math.sin(t * 2.8 + f.phi)) * (state.bright ? 1 : 0.64);
        ctx.beginPath();
        ctx.arc(x, y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = motes.length - 1; i >= 0; i--) {
        const f = motes[i];
        f.life -= dt;
        if (f.life <= 0) {
          motes.splice(i, 1);
          continue;
        }
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.vy += 245 * dt;
        ctx.globalAlpha = f.life;
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = f.colour;
        ctx.beginPath();
        ctx.moveTo(f.x, f.y);
        ctx.lineTo(f.x - f.vx * 0.041, f.y - f.vy * 0.041);
        ctx.stroke();
      }
      ctx.restore();
    };
    const update = () => {
      cancelAnimationFrame(frame);
      if (!motion.matches) frame = requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, c.width, c.height);
    };
    update();
    motion.addEventListener?.('change', update);
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener?.('change', update);
    };
  }, [street]);
  return <canvas width={1280} height={720} className="lf-sky" aria-hidden="true" ref={canvas} />;
}
