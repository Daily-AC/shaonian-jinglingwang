import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useV2EscapeHatch } from '../../v2/runtime/interactionGuards.ts';
import { Camera, Download, X } from 'lucide-react';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { resolveBattleSpriteFlip } from '../../v2/battle/battleTypes.ts';
import { resolveSpritePlacement } from '../../v2/runtime/spriteAnchors.ts';
import { STREET_NAMES, type Street } from '../../../shared/festival.ts';
import { BACKDROPS, CLOUD, LANTERNS, type Portrait } from './FestivalArt.tsx';

async function image(path: string) {
  const img = new Image();
  // Photos always use the same-origin copy. No nicknames, account or room IDs
  // go in the pixels, the filename or the network.
  img.src = path;
  await img.decode();
  return img;
}

export async function paintPhoto(
  street: Street,
  pair: [Portrait, Portrait],
  caption: string,
  width: 288 | 1920 = 1920,
) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = (width * 9) / 16;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Canvas unavailable');
  g.scale(width / 1280, width / 1280);
  const [back, mascot, lamps] = await Promise.all([
    image(BACKDROPS[street]),
    image(CLOUD),
    image(LANTERNS),
  ]);
  g.drawImage(back, 0, 0, 1280, 720);
  g.strokeStyle = '#fff1b9';
  g.lineWidth = 12;
  g.strokeRect(6, 6, 1268, 708);
  g.lineWidth = 2;
  g.strokeRect(20, 20, 1240, 680);
  for (const [i, p] of pair.entries()) {
    const id = p.displaySpeciesId || p.speciesId;
    const flip = resolveBattleSpriteFlip(id, i === 1 ? 'enemy' : 'player');
    let path = getSpriteAssetPath(id, p.isShiny);
    let sprite: HTMLImageElement;
    let fallback = false;
    try {
      sprite = await image(path);
    } catch {
      if (!p.isShiny) throw new Error('Missing photo');
      fallback = true;
      path = getSpriteAssetPath(id);
      sprite = await image(path);
    }
    const x = i === 0 ? 425 : 855;
    const pos = resolveSpritePlacement(path, x, 565, 212, flip);
    g.fillStyle = 'rgba(17,20,56,.43)';
    g.beginPath();
    g.ellipse(x, 568, Math.min(105, pos.shadowRx), 15, 0, 0, 2 * Math.PI);
    g.fill();
    g.save();
    g.translate(pos.topLeftX + (flip ? pos.drawWidth : 0), pos.topLeftY);
    if (flip) g.scale(-1, 1);
    // Use the same colour treatment as the live portrait.
    g.filter = getSpriteShinyFilter(id, p.isShiny, fallback) ?? 'none';
    g.drawImage(sprite, 0, 0, pos.drawWidth, pos.drawHeight);
    g.restore();
  }
  const sw = mascot.naturalWidth / 2,
    sh = mascot.naturalHeight / 2;
  g.drawImage(mascot, sw, sh, sw, sh, 525, 205, 230, 230);
  const w = lamps.naturalWidth / 3;
  for (const [i, x] of [142, 1108].entries()) {
    g.drawImage(lamps, 2 * i * w, 0, w, lamps.naturalHeight, x - 86, 36, 172, 172);
  }
  const title = (text: string, x: number, y: number, size: number, fill: string) => {
    g.save();
    g.textAlign = 'center';
    g.font = '900 ' + size + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    g.lineJoin = 'round';
    g.lineWidth = size * 0.18;
    g.strokeStyle = '#38234e';
    g.strokeText(text, x, y);
    g.fillStyle = fill;
    g.fillText(text, x, y);
    g.restore();
  };
  title('春雷灯会', 640, 108, 60, '#ffdf89');
  title(STREET_NAMES[street] + ' · ' + caption, 640, 154, 29, '#fff8e2');
  title(
    getSpecies(pair[0].speciesId).name + '   和   ' + getSpecies(pair[1].speciesId).name,
    640,
    652,
    31,
    '#fff4bd',
  );
  return canvas.toDataURL('image/png');
}

export function TakePhoto({
  street,
  pair,
  caption,
}: {
  street: Street;
  pair: [Portrait, Portrait];
  caption: string;
}) {
  const [data, setData] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useV2EscapeHatch('lantern-photo', Boolean(data), () => setData(null), 95);
  const stage = document.querySelector('.lf-world');
  const take = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      setData(await paintPhoto(street, pair, caption));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className="lf-action lf-secondary" onClick={take} disabled={busy}>
        <Camera />
        {busy ? '正在合影…' : failed ? '重新拍照' : '拍张合照'}
      </button>
      {data &&
        stage &&
        createPortal(
          <div className="lf-photo" role="dialog" aria-label="灯会合照" aria-modal="true">
            <img alt="灯火下的两位伙伴和雷云咕噜" src={data} />
            <div className="lf-actions">
              <button className="lf-action lf-secondary" onClick={() => setData(null)}>
                <X />
                返回
              </button>
              <a className="lf-action" href={data} download={'春雷灯会-' + STREET_NAMES[street] + '.png'}>
                <Download />
                保存合照
              </a>
            </div>
          </div>,
          stage,
        )}
    </>
  );
}
