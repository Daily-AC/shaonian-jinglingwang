import React, { useState } from 'react';
import { constellation, progressAt, rareAt, roadRemaining } from '../../engine/islandTour.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { MAPS } from '../../data/world.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import type { TourPanel } from './panels.ts';

export function RouteSpecialV2({ save, now, busy, submit, fight }: TourPanel) {
  const [notice, setNotice] = useState('');
  const map = save.mapId;
  const p = progressAt(save, now);
  const left = roadRemaining(map, p, now);
  const sign = constellation(now);
  const events: Record<string, [string, string, string]> = {
    route14: ['nainaihua', '每次落下 120 颗珍珠，每日可摇三次。', '摇一摇'],
    route16: [sign.species, sign.name + '的守护星亮了，赢得它的信任吧。', '追寻星光'],
    route18: [rareAt(now), '每周一轮换，只在这里停留七天。', '靠近访客'],
    route20: ['mandouxiongmao', '连胜两名流氓可领取 2200 颗珍珠，途中不能休息。', '接受悬赏'],
    route21: ['baoshilong', '挖出护符、化石和远古精灵。已收藏 ' + p.fossils + ' 枚化石。', '挖掘'],
    route22: ['orig_081', '野生精灵等级 55–62，向最强的对手发起挑战。', '开始特训'],
  };
  const [species, tip, cta] = events[map]!;
  return (
    <div className='tour-split'>
      <div className='tour-portrait' style={{ backgroundImage: 'url(' + assetUrl(MAPS[map].bgImage) + ')' }}>
        <img key={left} src={assetUrl(getSpriteAssetPath(species))} alt={getSpecies(species).name} />
        <strong>{getSpecies(species).name}</strong>
      </div>
      <div className='tour-detail'>
        <h3>{MAPS[map].name}</h3>
        <p>{tip}</p>
        <b className='tour-count'>
          {Number.isFinite(left) ? (map === 'route18' ? '本周' : '今日') + '剩余 ' + left + ' 次' : '不限次数'}
        </b>
        <p aria-live='polite'>{notice}</p>
        <ActionPlateButton
          tone='gold'
          label={!left ? '已完成' : busy ? '请稍候' : cta}
          disabled={busy || left === 0}
          onClick={async () => {
            const r = await submit();
            if (!r) return;
            if (r.species) fight(r);
            else setNotice(r.message);
          }}
        />
      </div>
    </div>
  );
}
