import React, { useEffect, useRef, useState } from 'react';
import type { GymDef, SaveSlot } from '../../data/types.ts';
import { MAPS, TOUR_GYMS } from '../../data/world.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { islandBadge } from '../../data/exp1Assets.ts';
import { arena, ROAD_NAMES } from '../../data/exp1World.ts';
import { actionTour, type AuthoritativeActionBridge } from '../../engine/api.ts';
import {
  applyTour,
  dayAt,
  dreamAt,
  progressAt,
  rareAt,
  type TourCommand,
  type TourResult,
  weekAt,
} from '../../engine/islandTour.ts';
import { createSpriteInstance } from '../../engine/core.ts';
import type { BattleConfig } from '../../components/battle/types.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { lazyComponent } from '../../utils/lazyComponent.tsx';
import { ActionPlateButton, ElementOrbBadge, getSunnyTile9SliceStyle } from '../../v2/postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch, useV2FocusTrap } from '../../v2/runtime/interactionGuards.ts';
import '../../v2/island/Island.css';

const Dream = lazyComponent(() => import('../../v2/island/DreamSpaceV2.tsx'), (m) => m.DreamSpaceV2, {
  prefetchMode: 'ondemand',
});
const Lab = lazyComponent(() => import('../../v2/island/MegaAwakeningV2.tsx'), (m) => m.MegaAwakeningV2, {
  prefetchMode: 'ondemand',
});
const Road = lazyComponent(() => import('../../v2/island/RouteSpecialV2.tsx'), (m) => m.RouteSpecialV2, {
  prefetchMode: 'ondemand',
});

import type { TourPanel } from '../../v2/island/panels.ts';
interface HostProps {
  save: SaveSlot;
  now: number;
  mode: 'dream' | 'site' | null;
  actions: AuthoritativeActionBridge;
  update: (fn: (s: SaveSlot) => SaveSlot) => void;
  open: (mode: 'dream' | 'site' | null) => void;
  startGym: (gym: GymDef) => void;
  startBattle: (config: BattleConfig, nextDuel?: BattleConfig) => void;
  startDream: (opts: { speciesId: string; level: number; weakenRatio: number }) => void;
  canBattle: () => boolean;
  toast: (s: string) => void;
}

const greetings: Record<string, string> = {
  xiying: '听见雷声了吗？出招要比闪电更快！',
  gym_wave: '别和浪头硬碰。等潮水退去的那一刻！',
  kongzhi: '我把风向写进了招式里，你读得懂吗？',
  gym_fighter: '拳头有多重，要看你能守住什么。',
  gym_bug: '仔细听，林子里每一片叶子都是我的眼睛。',
  feixue: '脚下是薄冰，沉着一点，别乱了节奏。',
  longdong: '走到最后一馆了。穿过毒雾，让我看见你的决心！',
};

function Gym({ gym, start, won }: { gym: GymDef; start: () => void; won: boolean }) {
  return (
    <div className='tour-split'>
      <div className='tour-portrait' style={{ backgroundImage: 'url(' + assetUrl(MAPS[gym.mapId].bgImage) + ')' }}>
        <img src={assetUrl('./assets/npcs/' + gym.npcKey + '.png')} alt={gym.leaderName} />
        <strong>{gym.leaderName} · {gym.element}系馆主</strong>
      </div>
      <div className='tour-detail'>
        <div className='tour-prize'>
          <img src={assetUrl(islandBadge(gym.badgeId))} alt='' />
          <div>
            {gym.badgeName}
            <small>{won ? '已点亮' : '首胜点亮'} · 全队攻击与特攻 +1%</small>
          </div>
        </div>
        <p>「{greetings[gym.mapId] ?? gym.quote}」</p>
        <div className='tour-team'>
          {gym.team.map((p) => (
            <div key={p.speciesId}>
              <img src={assetUrl(getSpriteAssetPath(p.speciesId))} alt={getSpecies(p.speciesId).name} />
              <b>Lv.{p.level}</b>
            </div>
          ))}
        </div>
        <ActionPlateButton tone='gold' label={won ? '再次切磋' : '挑战馆主'} onClick={start} />
      </div>
    </div>
  );
}

export function IslandHost(
  { save, now, mode, open, actions, update, startGym, startBattle, startDream, canBattle, toast }: HostProps,
) {
  const root = useRef<HTMLDivElement>(null);
  const processing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [at] = useState(now);
  const map = save.mapId;
  const gym = TOUR_GYMS.find((g) => g.mapId === map);
  const dream = dreamAt(mode ? at : now);
  const isDream = mode === 'dream';
  const title = isDream ? '幻梦空间' : gym ? '第 ' + gym.order + ' 馆 · ' + gym.name : ROAD_NAMES[map];
  const close = () => {
    if (!processing.current) open(null);
  };
  useV2FocusTrap(root, !!mode);
  useV2EscapeHatch('tour', !!mode, close, 80);
  useEffect(()=>{
    if (isDream && map!==dream.map) {
      open(null);
      toast('红圈刚刚换了城镇，请从活动大厅重新进入。');
    }
  },[isDream,map,dream.map,open,toast]);
  if (!mode) {
    return (
      <>
        {dream.map === map && progressAt(save, now).dream < 3 &&
          <button className='tour-ring' data-town={map} onClick={() => open('dream')}>幻梦空间</button>}
        {map === 'route18' && progressAt(save, now).week < weekAt(now) &&
          (
            <button
              className='tour-weekly'
              onClick={() => open('site')}
            >
              <img src={assetUrl(getSpriteAssetPath(rareAt(now)))} alt='' />
              <span>{getSpecies(rareAt(now)).name} · Lv.48</span>
            </button>
          )}
        {title && (
          <button className='tour-beacon' onClick={() => open('site')}>
            {gym && <ElementOrbBadge element={gym.element} size={28} />}
            {title}
          </button>
        )}
      </>
    );
  }
  if (!title || (isDream && map !== dream.map)) return null;
  const submit: TourPanel['submit'] = async (uid, sequence) => {
    if (processing.current || (map !== 'route14' && map !== 'route19' && !canBattle())) return null;
    processing.current = true;
    setBusy(true);
    try {
      const cmd: TourCommand = { map, uid, sequence, period: isDream ? dream.step : dayAt(at) };
      if (actions.enabled) {
        const response = await actions.run((ctx) => actionTour({ ...ctx, ...cmd }));
        return response?.result ?? null;
      }
      let result: TourResult | null = null;
      update((prev) => {
        const copy = structuredClone(prev);
        result = applyTour(copy, cmd, now);
        return result ? copy : prev;
      });
      if (!result) toast('请核对地点、伙伴和今天的剩余次数。');
      return result;
    } finally {
      processing.current = false;
      setBusy(false);
    }
  };
  const fight = (r: TourResult) => {
    if (!r.species || !r.level) return;
    const scene = MAPS[map];
    const config: BattleConfig = {
      mode: r.bounty ? 'trainer' : 'wild',
      title: r.bounty ? '悬赏 · 第一战' : r.message,
      enemyTeam: [createSpriteInstance(r.species, r.level)],
      canCatch: !r.bounty,
      canEscape: !r.bounty,
      bgImage: arena(scene),
      terrain: scene.terrain,
      weather: scene.weather,
      ...(r.bounty ? { enemyTrainerName: '流氓阿七', rewardPearls: 0, enemyNpcKey: 'rock' } : {}),
    };
    startBattle(
      config,
      r.bounty
        ? {
          ...config,
          title: '悬赏 · 决胜战',
          enemyTrainerName: '流氓阿九',
          enemyNpcKey: 'sean',
          enemyTeam: [createSpriteInstance('wushitanglang', 56)],
          rewardPearls: 2200,
        }
        : undefined,
    );
  };
  const panel = { save, now: at, busy, submit, fight };
  return (
    <div className='tour-cover' ref={root} role='dialog' aria-modal='true' aria-label={title}>
      <section className='tour-panel' style={getSunnyTile9SliceStyle(35, 22)}>
        <h2>{title}</h2>
        <button type='button' className='tour-close' aria-label='关闭巡礼' disabled={busy} onClick={close}>
          <img src={assetUrl('./assets/v2/overworld/btn_close_round.png')} alt='' />
        </button>
        {isDream
          ? <Dream {...panel} startDream={startDream} />
          : gym
          ? <Gym gym={gym} start={() => startGym(gym)} won={save.badges.includes(gym.badgeId)} />
          : map === 'route19'
          ? <Lab {...panel} />
          : <Road {...panel} />}
      </section>
    </div>
  );
}
