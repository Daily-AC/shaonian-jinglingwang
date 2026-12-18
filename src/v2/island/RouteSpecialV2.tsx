import React, { useState } from 'react';
import { constellation, progressAt, rareAt, roadRemaining } from '../../engine/islandTour.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { V2PaperCard, V2QuotaStrip } from '../kit/V2SurfaceKit.tsx';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import type { TourPanel } from './panels.ts';
import './RouteSpecialV2.css';

interface RouteCard {
  species: string;
  heading: string;
  meta: readonly [string, string];
  quotaLabel: string;
  max: number;
  action: string;
  unlimited?: boolean;
}

export function RouteSpecialV2({ save, now, busy, submit, fight }: TourPanel) {
  const [notice, setNotice] = useState('');
  const map = save.mapId;
  const p = progressAt(save, now);
  const left = roadRemaining(map, p, now);
  const sign = constellation(now);
  const cards: Record<string, RouteCard> = {
    route14: {
      species: 'nainaihua',
      heading: '摇钱树',
      meta: ['每日三次机会', '每次摇落 120 颗珍珠'],
      quotaLabel: '今日剩余',
      max: 3,
      action: '摇一摇',
    },
    route16: {
      species: sign.species,
      heading: '星座秘境',
      meta: [`今日${sign.name}守护星`, '战胜守护星赢取奖励'],
      quotaLabel: '今日剩余',
      max: 1,
      action: '追寻星光',
    },
    route18: {
      species: rareAt(now),
      heading: '本周访客',
      meta: ['每周轮换一位稀有精灵', '本周只可挑战一次'],
      quotaLabel: '本周剩余',
      max: 1,
      action: '靠近访客',
    },
    route20: {
      species: 'mandouxiongmao',
      heading: '双人悬赏',
      meta: ['连续战胜两名对手', '两场全胜后领取 2200 珍珠'],
      quotaLabel: '今日剩余',
      max: 1,
      action: '接受悬赏',
    },
    route21: {
      species: 'baoshilong',
      heading: '考古营地',
      meta: ['三次挖掘机会', `已收藏 ${p.fossils} 枚化石`],
      quotaLabel: '今日剩余',
      max: 3,
      action: '开始挖掘',
    },
    route22: {
      species: 'orig_081',
      heading: '巅峰特训',
      meta: ['野生精灵等级 55–62', '不限次数，随时切磋'],
      quotaLabel: '挑战机会',
      max: 0,
      action: '开始特训',
      unlimited: true,
    },
  };
  const card = cards[map]!;
  const speciesName = getSpecies(card.species).name;
  const quotaValue = Number.isFinite(left) ? Math.max(0, left) : 0;
  const quotaClass = card.unlimited
    ? 'tour-count v2-w5-route-quota v2-w5-route-quota--unlimited'
    : 'tour-count v2-w5-route-quota';

  return (
    <div className='tour-split v2-w5-route-layout'>
      <div className='v2-w5-route-card-shell'>
        <V2PaperCard
          illustration={(
            <div className='v2-w5-route-hero'>
              <span className='v2-w5-route-pedestal' aria-hidden='true' />
              <img
                key={card.species}
                className='v2-w5-route-hero-art'
                src={assetUrl(getSpriteAssetPath(card.species))}
                alt={speciesName}
                draggable={false}
              />
            </div>
          )}
          heading={card.heading}
          meta={card.meta}
        />
      </div>
      <div className='tour-detail v2-w5-route-detail'>
        <div className={quotaClass}>
          <V2QuotaStrip label={card.quotaLabel} value={quotaValue} max={card.max} />
          {card.unlimited && <span className='v2-w5-route-unlimited-label'>不限次数</span>}
        </div>
        <p className='v2-w5-route-notice' aria-live='polite'>{notice}</p>
        <ActionPlateButton
          tone='gold'
          className='v2-w5-route-action'
          label={left === 0 ? '已完成' : busy ? '请稍候' : card.action}
          disabled={busy || left === 0}
          onClick={async () => {
            setNotice('');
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
