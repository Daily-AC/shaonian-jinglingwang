import { useState } from 'react';
import { Dumbbell, Plus, Sparkle, Swords } from 'lucide-react';
import { Art } from '../../components/scenes/Scene.tsx';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { getSpriteAnchor } from '../../v2/runtime/spriteAnchors.ts';
import type { PvpFairBuildEntry } from '../../../shared/protocol.ts';

export function BuilderPet({ id, shiny = false, flip = false }: { id: string; shiny?: boolean; flip?: boolean }) {
  const [failed, setFailed] = useState('');
  const fallback = failed === id && shiny;
  const path = getSpriteAssetPath(id, shiny && !fallback);
  const { bbox, feetAnchor, width, height } = getSpriteAnchor(path);
  const ratio = bbox.w * width / (bbox.h * height);
  const feet = (feetAnchor.x - bbox.x) / bbox.w;
  return <span className="fb-pet">
    <span style={{ aspectRatio: ratio, width: `min(100%, ${ratio * 100}cqh)`, scale: flip ? '-1 1' : undefined }}>
      <i style={{ left: feet * 100 + '%' }} />
      <img src={assetUrl(path)} draggable={false} loading="lazy" alt={getSpecies(id).name}
        onError={e => {
          if (!applyLocalAssetFallback(e.currentTarget) && shiny && !fallback) setFailed(id);
        }}
        style={{
          width: 100 / bbox.w + '%', height: 100 / bbox.h + '%',
          left: -100 * bbox.x / bbox.w + '%', top: -100 * bbox.y / bbox.h + '%',
          filter: getSpriteShinyFilter(id, shiny, fallback),
        }} />
    </span>
  </span>;
}

// Centers and footprint limits on the 1280 × 720 painting, ordered by battle position.
const PLACES = [
  [132, 486, 210, 295, 170, 563], [638, 535, 321, 190, 639, 581], [1151, 481, 192, 290, 1106, 563],
  [335, 281, 192, 174, 331, 319], [645, 280, 240, 185, 644, 317], [957, 279, 184, 172, 964, 319],
];

export type Sheet = 'pick' | 'skills' | 'effort' | 'details';

export function FairBuilderStage({ team, slot, opened, open, quick, save, start }: {
  team: PvpFairBuildEntry[]; slot: number; opened: boolean; open: (slot: number, sheet: Sheet) => void;
  quick: () => void; save: () => void; start?: () => void;
}) {
  return <div className="fb-stage" inert={opened} data-pan={opened && (slot === 2 || slot === 5)}>
    <Art className="fb-arena" path="./assets/v3-scenes/b2-builder-stage.webp" />
    <h2>公平配队</h2>
    {PLACES.map(([x, y, w, h, plateX, plateY], i) => {
      const entry = team[i];
      const name = entry ? entry.nickname || getSpecies(entry.speciesId).name : '空位';
      const label = '第 ' + (i + 1) + ' 位' + name;
      const selected = opened && i === slot;
      return <div key={i} className="fb-spot" data-slot={i + 1} data-selected={selected}>
        <button type="button" className="fb-actor" aria-label={entry
          ? label + (entry.isShiny ? ' 异色' : '') + (entry.gender === 'F' ? ' 雌' : ' 雄') + '，招式与培育'
          : '添加第 ' + (i + 1) + ' 位伙伴'}
          title={entry ? '招式与培育' : '选择精灵'}
          onClick={() => open(i, entry ? 'skills' : 'pick')}
          style={{ left: x / 12.8 + '%', bottom: (720 - y) / 7.2 + '%', width: w / 12.8 + '%', height: h / 7.2 + '%' }}>
          {entry ? <BuilderPet id={entry.speciesId} shiny={entry.isShiny} flip={i === 5} /> : <Plus strokeWidth={3} />}
          {selected && <Sparkle className="sc-glint" />}
        </button>
        <button type="button" className="fb-wing" aria-label={label + '，' + (entry ? '替换精灵' : '选择精灵')}
          title={entry ? '替换精灵' : '选择精灵'} onClick={() => open(i, 'pick')}
          style={{ left: plateX / 12.8 + '%', top: plateY / 7.2 + '%' }}>
          <Art path="./assets/v3-scenes/b2-builder-wing.webp" />
          <Art path="./assets/v3-scenes/b2-builder-medal.webp" />
          <b>{i + 1}</b><span style={{ fontSize: name.length > 4 ? '0.8em' : undefined }}>{name}</span>
        </button>
      </div>;
    })}
    {!opened && <>
      {[[78,295,11],[225,380,11],[527,392,11],[745,439,10],[435,218,11],[1043,122,14],[1184,365,12]].map(([x,y,size]) =>
        <Sparkle aria-hidden key={x} size={size} className="sc-glint"
          style={{ left: x / 12.8 + '%', top: y / 7.2 + '%', pointerEvents: 'none' }} />)}
      <div className="fb-tools">
        <button type="button" className="fb-badge" onClick={quick}>
          <Art path="./assets/v2/overworld/mini_friends.png" />一键配队
        </button>
      </div>
      <button type="button" className="fb-shortcut" aria-label={'第 ' + (slot + 1) + ' 位努力分配'}
        onClick={() => open(slot, 'effort')}><Dumbbell />努力分配</button>
      <button type="button" className="fb-save-action" data-plate="match" onClick={save}>
        <Art path="./assets/v3-scenes/match.webp" />
        <span>保存队伍</span>
        <Sparkle aria-hidden size={19} /><Sparkle aria-hidden size={13} /><Sparkle aria-hidden size={9} />
      </button>
      {start && <button type="button" className="fb-shortcut fb-start" onClick={start}><Swords />去开战</button>}
    </>}
  </div>;
}
