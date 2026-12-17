import React from 'react';
import { ISLAND_IDS, type IslandId } from '../../data/exp1Assets.ts';
import { canVisit, isIsland, LINKS, SITES, tourRank } from '../../data/exp1World.ts';
import type { MapId } from '../../data/types.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { dreamAt } from '../../engine/islandTour.ts';
import './IslandChart.css';

export function IslandChart({ badges, current, travel, now }: {
  badges: readonly string[];
  current: MapId;
  travel: (id: IslandId) => void;
  now: number;
}) {
  const rank = tourRank(badges);
  const dream = dreamAt(now).map;
  const point = (id: IslandId) => ({ x: SITES[id][3], y: SITES[id][4] });
  return (
    <div className='tour-chart' style={{ backgroundImage: 'url(' + assetUrl('./assets/v2/world-map/scroll_base.png') + ')' }}>
      <svg viewBox='0 0 1280 720' aria-hidden='true'>
        {LINKS.map(([a, b]) =>
          isIsland(a) && isIsland(b) &&
          (
            <line
              key={a + b}
              x1={point(a).x * 12.8}
              y1={point(a).y * 7.2}
              x2={point(b).x * 12.8}
              y2={point(b).y * 7.2}
              stroke={canVisit(b, badges) ? '#ad4d13' : '#987c57'}
              strokeDasharray='3 11'
              strokeWidth='6'
              strokeLinecap='round'
            />
          )
        )}
      </svg>
      <div className='tour-caption'>
        <strong>环岛巡礼</strong>
        <span>光照会 · 已点亮 {rank} / 12 馆</span>
      </div>
      {ISLAND_IDS.map((id) => {
        const [name, required, , , , fallback] = SITES[id];
        const road = id.startsWith('route');
        const locked = !canVisit(id, badges);
        const art = id.startsWith('gym_') ? 'gym_steel' : fallback;
        return (
          <button
            key={id}
            type='button'
            className={'tour-pin' + (road ? ' tour-road' : '')}
            style={{ left: point(id).x + '%', top: point(id).y + '%' }}
            disabled={locked}
            data-tour={id}
            aria-current={id === current ? 'location' : undefined}
            aria-label={locked ? name + '，需要前 ' + required + ' 馆勋章' : name}
            onClick={() => travel(id)}
          >
            {!road && <img src={assetUrl('./assets/v2/world-map/landmarks/' + art + '.png')} alt='' />}
            <b>{name}</b>
            {locked ? <small>第 {required} 馆后</small> : dream === id ? <small className='tour-dream-pin'>幻梦</small> : null}
          </button>
        );
      })}
    </div>
  );
}
