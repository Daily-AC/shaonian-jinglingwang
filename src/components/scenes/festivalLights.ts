import type { FestivalProgress } from '../../../shared/festival.ts';
import { FESTIVAL_EVOLUTION, FESTIVAL_REWARD } from '../../../shared/festival.ts';
import type { SaveSlot } from '../../data/types.ts';

type ImageEntry = { img: HTMLImageElement; status: string };
type GetImage = (src: string) => ImageEntry;
const STOPS = [159, 319, 478, 640, 800, 958, 1117] as const;

// A string of lanterns high above the walkable plaza. Each lamp remembers
// the footstep that lit it, then fades back into the afternoon sky.
export function makeStreetLights() {
  const light = new Float32Array(STOPS.length);
  let lastMap = '';
  let spiritX = 640;
  return (
    ctx: CanvasRenderingContext2D,
    save: SaveSlot,
    book: FestivalProgress | null | undefined,
    px: number,
    py: number,
    time: number,
    dt: number,
    reduced: boolean,
    get: GetImage,
  ) => {
    if (lastMap !== save.mapId) {
      lastMap = save.mapId;
      light.fill(0);
      spiritX = px;
    }
    if (!book?.songs[0] || save.mapId !== 'chunlei') return;
    const lanterns = get('./assets/sprites/festival-lanterns.webp');
    if (lanterns.status !== 'loaded') return;
    const electric = save.party.some(
      (p) => p.speciesId === FESTIVAL_REWARD || p.speciesId === FESTIVAL_EVOLUTION,
    );
    const sprite = lanterns.img;
    const cell = sprite.naturalWidth / 3;
    const anchorY = (x: number) => 134 + 47 * (1 - Math.pow((x - 640) / 620, 2));
    ctx.save();
    ctx.strokeStyle = '#613726';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(20, anchorY(20));
    ctx.quadraticCurveTo(640, 228, 1260, anchorY(1260));
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#ffcb66';
    ctx.stroke();
    for (let i = 0; i < STOPS.length; i++) {
      const x = STOPS[i];
      const y = anchorY(x);
      const distance = Math.abs(x - px);
      const close = electric && distance < 115;
      const power = (light[i] = close ? 1 : Math.max(0, light[i] - dt * 0.36));
      const style = (i + Math.floor(book.watch)) % 3;
      if (power > 0) {
        const glow = ctx.createRadialGradient(x, y + 30, 3, x, y + 30, 73);
        glow.addColorStop(0, 'rgba(255,245,150,0.99)');
        glow.addColorStop(1, 'rgba(255,178,32,0)');
        ctx.globalAlpha = power;
        ctx.fillStyle = glow;
        ctx.fillRect(x - 73, y - 43, 146, 146);
      }
      ctx.save();
      ctx.translate(x, y);
      if (!reduced) ctx.rotate(Math.sin(time * 1.6 + i * 1.8) * (0.065 + 0.07 * power));
      ctx.globalAlpha = 0.66 + 0.34 * power;
      const size = 62 + power * 11;
      ctx.drawImage(sprite, cell * style, 0, cell, sprite.naturalHeight, -size / 2, 0, size, size);
      ctx.restore();
      ctx.globalAlpha = 1;
      if (close && !reduced) {
        ctx.fillStyle = '#fff6ad';
        for (let j = 0; j < 5; j++) {
          const f = (time * 0.67 + j / 5) % 1;
          ctx.globalAlpha = Math.sin(f * Math.PI) * 0.9;
          ctx.beginPath();
          ctx.arc(
            px + (x - px) * f + Math.sin(f * 8 + j) * 13,
            py - 14 + (y + 30 - py) * f,
            2.4,
            0,
            2 * Math.PI,
          );
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
    }
    if (book.songs[2]) {
      const cloud = get('./assets/sprites/festival-cloud.webp');
      if (cloud.status === 'loaded') {
        const target = Math.min(1020, Math.max(266, px + 110));
        spiritX = reduced ? target : spiritX + (target - spiritX) * (1 - Math.exp(-dt * 2.6));
        const frame = cloud.img.naturalWidth / 2;
        const atLamp = light.some((n) => n > 0.85);
        const y = anchorY(spiritX) + 50 + (reduced ? 0 : Math.sin(time * 2.3) * 6);
        ctx.drawImage(
          cloud.img,
          atLamp ? frame : 0,
          atLamp ? frame : 0,
          frame,
          frame,
          spiritX - 42,
          y,
          84,
          84,
        );
      }
    }
    ctx.restore();
  };
}
