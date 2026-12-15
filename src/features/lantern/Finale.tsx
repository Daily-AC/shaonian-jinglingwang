import React, { useEffect, useRef } from 'react';
import { ChevronsRight } from 'lucide-react';
import { audio } from '../../engine/audio.ts';
import { STREET_NAMES, type Street } from '../../../shared/festival.ts';
import { Friend, LANTERNS, Storm, type Portrait } from './FestivalArt.tsx';

const phrases = [
  '咩！原来电咩咩就躲在桥后。',
  '萤火虫把你的曲子带过了桥。',
  '咕噜把最后一颗星还给了夜空。',
];

// Draw the three planes of lanterns in flight. Horizontal gusts act on the
// silk; gravity and damping keep the tasselled bodies close to vertical.
export function Finale({
  street,
  pair,
  onDone,
}: {
  street: Street;
  pair: [Portrait, Portrait];
  onDone: () => void;
}) {
  const done = useRef(onDone);
  done.current = onDone;
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      done.current();
      return;
    }
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) {
      done.current();
      return;
    }
    const lights = new Image();
    lights.src = LANTERNS;
    const start = performance.now();
    let last = start;
    let frame = 0;
    let beat = -1;
    const flight = Array.from({ length: 46 }, (_, i) => {
      const layer = i < 20 ? 0 : i < 39 ? 1 : 2;
      const size = [35, 74, 141][layer]!;
      const side = i % 2 === 0 ? 1 : -1;
      return {
        x: 640 + side * (layer === 2 ? 450 + Math.random() * 195 : Math.random() * 620),
        y: [470, 585, 788][layer]! + Math.random() * 175,
        style: i % 3,
        size: size * (0.8 + Math.random() * 0.35),
        a: 0,
        w: 0,
        v: 0,
        delay: Math.random() * 1.65,
        layer,
        phase: Math.random() * 6.28,
      };
    });
    const draw = (now: number) => {
      const t = (now - start) / 1000;
      if (t > 3.6) {
        done.current();
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const bar = Math.floor(t / 0.46);
      if (bar !== beat && bar < 6) {
        beat = bar;
        audio.playChime(([0, 1, 2, 1, 2, 0] as const)[beat]!);
      }
      ctx.clearRect(0, 0, 1280, 720);
      const cell = lights.naturalWidth / 3;
      if (cell > 0) {
        for (const l of flight) {
          if (l.delay > t) continue;
          const wind = Math.sin(l.phase + t * 2.1) * 0.65 + Math.sin(t * 3.4) * 0.35;
          l.v += (90 + 70 * l.layer - l.v * 0.44) * dt;
          l.y -= l.v * dt;
          l.x += wind * (15 + l.layer * 24) * dt;
          l.w += (-14 * l.a - 3 * l.w + 1.6 * wind) * dt;
          l.a += l.w * dt;
          ctx.save();
          ctx.translate(l.x, l.y);
          ctx.rotate(l.a);
          ctx.globalAlpha =
            Math.min(1, (t - l.delay) * 3, Math.max(0, (3.6 - t) * 2)) * (l.layer === 0 ? 0.64 : 1);
          const g = ctx.createRadialGradient(0, 0, 1, 0, 0, l.size * 0.82);
          g.addColorStop(0, 'rgba(255,217,103,0.75)');
          g.addColorStop(1, 'rgba(255,194,70,0)');
          ctx.fillStyle = g;
          ctx.fillRect(-l.size, -l.size, l.size * 2, l.size * 2);
          ctx.drawImage(
            lights,
            cell * l.style,
            0,
            cell,
            lights.naturalHeight,
            -l.size / 2,
            -l.size / 2,
            l.size,
            l.size,
          );
          ctx.restore();
        }
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="lf-finale">
      <canvas width={1280} height={720} ref={canvas} aria-hidden="true" />
      <div className="lf-title">
        <h2>{STREET_NAMES[street]} · 放灯啦</h2>
        <span>{phrases[street]}</span>
      </div>
      <div className="lf-reunion">
        <div>
          <Friend pet={pair[0]} height={190} />
        </div>
        <div className="lf-float-cloud">
          <Storm pose={3} />
        </div>
        <div>
          <Friend pet={pair[1]} height={183} right />
        </div>
      </div>
      <button type="button" className="lf-link lf-skip" onClick={onDone}>
        继续
        <ChevronsRight />
      </button>
    </div>
  );
}
