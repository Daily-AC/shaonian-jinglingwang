import React from 'react';
import { MapPin, Timer } from 'lucide-react';
import { hasIslandFile, type IslandId } from '../../data/exp1Assets.ts';
import { canVisit, isIsland, SITES, tourRank } from '../../data/exp1World.ts';
import type { MapId, SaveSlot } from '../../data/types.ts';
import { MAPS } from '../../data/world.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { DREAM_MS, dreamAt, progressAt } from '../../engine/islandTour.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton, getSunnyTile9SliceStyle } from '../postbattle/OpticalSprite.tsx';
import layout from '../data/islandChart.json';
import './DreamPortal.css';

export function DreamPortal({ save, now, travel, onRoutes, onClassic }: {
  save: SaveSlot;
  now: number;
  travel: (id: MapId) => void;
  onRoutes: (target: IslandId) => void;
  onClassic: () => void;
}) {
  const { map, species } = dreamAt(now);
  const target = MAPS[map];
  const open = tourRank(save.badges) >= 5 && canVisit(map, save.badges);
  const required = isIsland(map) ? SITES[map][1] : 5;
  const remaining = 3 - progressAt(save, now).dream;
  const place = isIsland(map) && hasIslandFile('v2/world-map/island_tour_scroll_base.jpg')
    ? (layout as Partial<Record<IslandId, { x: number; y: number }>>)[map]
    : null;

  return (
    <section className='red-ring-hub' aria-label='幻梦空间'>
      <div className='red-ring-feature' style={getSunnyTile9SliceStyle(18, 12)}>
        <div className='red-ring-town' style={{ backgroundImage: 'url(' + assetUrl(target.bgImage) + ')' }}>
          <div>
            <img src={assetUrl(getSpriteAssetPath(species))} alt={getSpecies(species).name} />
          </div>
          <strong>{getSpecies(species).name}</strong>
        </div>
        <div className='red-ring-intro'>
          <h3>
            <MapPin size={20} />当小时红圈城镇 · {target.name}
          </h3>
          {place && (
            <div className='red-ring-map'>
              <img src={assetUrl('./assets/v2/world-map/island_tour_scroll_base.jpg')} alt='环岛巡礼路线' />
              <i style={{ left: place.x / 12.8 + '%', top: place.y / 7.2 + '%' }} />
            </div>
          )}
          <p>
            <Timer size={18} />
            {DREAM_MS / 1000} 秒对抗 · 今日剩余 {remaining}/3 次
          </p>
          <small>
            {open ? '点按或按空格削弱精灵，再进入捕捉战。' : '集齐前 ' + required + ' 馆勋章后可直达。'}
          </small>
          <ActionPlateButton
            tone='gold'
            label={!open ? '查看解锁路线' : remaining ? '直达' + target.name : '今日已完成'}
            disabled={open && !remaining}
            onClick={() => open ? travel(map) : onRoutes(isIsland(map) ? map : 'saifan')}
          />
        </div>
      </div>
      <div className='red-ring-classic'>
        <div>
          怀旧幻梦试炼（独立额度）<small>停住指针，收服精灵。无需环岛勋章。</small>
        </div>
        <button type='button' className='flash-btn-secondary' onClick={onClassic}>进入怀旧试炼</button>
      </div>
    </section>
  );
}
