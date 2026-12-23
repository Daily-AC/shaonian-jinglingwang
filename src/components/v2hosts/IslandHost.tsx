import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  dreamCap,
  dreamRemaining,
  progressAt,
  rareAt,
  resolveDreamSessionGuard,
  type TourCommand,
  type TourResult,
  weekAt,
} from '../../engine/islandTour.ts';
import { createSpriteInstance } from '../../engine/core.ts';
import type { BattleConfig } from '../../components/battle/types.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { getNpcAssetPath } from '../../utils/npcAssetPath.ts';
import { safeClone } from '../../utils/safeClone.ts';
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
  voucherBalance?: number | null;
  voucherEnabled?: boolean;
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
        <img src={assetUrl(getNpcAssetPath(gym.npcKey))} alt={gym.leaderName} />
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
  {
    save,
    now,
    mode,
    open,
    actions,
    update,
    startGym,
    startBattle,
    startDream,
    canBattle,
    toast,
    voucherBalance = null,
    voucherEnabled = false,
  }: HostProps,
) {
  const root = useRef<HTMLDivElement>(null);
  const processing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dreamRunActive, setDreamRunActive] = useState(false);
  // Pin the submitted hour from the instant submit() starts (including voucher deduction)
  // through the end of the 39s countdown/battle so an in-flight or active run NEVER unmounts on top-of-hour.
  const [dreamLockedNow, setDreamLockedNow] = useState<number | null>(null);
  const dreamLockedNowRef = useRef<number | null>(null);
  const dreamCommittedRef = useRef(false);
  const isDream = mode === 'dream';
  const sessionGuard = resolveDreamSessionGuard({
    isDream,
    map: save.mapId,
    now,
    lockedNow: dreamLockedNow ?? dreamLockedNowRef.current,
    submitting: busy || processing.current,
    runActive: dreamRunActive || dreamCommittedRef.current,
  });
  const effectiveNow = sessionGuard.effectiveNow;
  const map = save.mapId;
  const gym = TOUR_GYMS.find((g) => g.mapId === map);
  const dream = dreamAt(effectiveNow);
  const title = isDream ? '幻梦空间' : gym ? '第 ' + gym.order + ' 馆 · ' + gym.name : ROAD_NAMES[map];
  const close = () => {
    if (!processing.current) {
      dreamCommittedRef.current = false;
      dreamLockedNowRef.current = null;
      setDreamLockedNow(null);
      open(null);
    }
  };
  const handleRunActiveChange = useCallback((active: boolean) => {
    setDreamRunActive(active);
    if (active) {
      dreamCommittedRef.current = true;
      return;
    }
    if (!processing.current) {
      dreamCommittedRef.current = false;
      dreamLockedNowRef.current = null;
      setDreamLockedNow(null);
    }
  }, []);
  useV2FocusTrap(root, !!mode);
  useV2EscapeHatch('tour', !!mode, close, 80);
  useEffect(() => {
    if (sessionGuard.shouldCloseOnHourSwitch) {
      open(null);
      toast('红圈刚刚换了城镇，请从活动大厅重新进入。');
    }
  }, [sessionGuard.shouldCloseOnHourSwitch, open, toast]);
  if (!mode) {
    const prog = progressAt(save, now);
    const dreamLeft = dreamRemaining(prog);
    const dreamTotal = dreamCap(prog);
    return (
      <>
        {dream.map === map && (
          <button
            type='button'
            className={'tour-ring' + (dreamLeft <= 0 ? ' tour-ring--done' : '')}
            data-town={map}
            data-dream-remaining={String(dreamLeft)}
            onClick={() => open('dream')}
          >
            <span>幻梦空间</span>
            <small className='tour-ring-tag'>
              {dreamLeft > 0 ? `余 ${dreamLeft}/${dreamTotal}` : `今日 ${prog.dream}/${dreamTotal}`}
            </small>
          </button>
        )}
        {map === 'route18' && prog.week < weekAt(now) &&
          (
            <button
              type='button'
              className='tour-weekly'
              onClick={() => open('site')}
            >
              <img src={assetUrl(getSpriteAssetPath(rareAt(now)))} alt='' />
              <span>{getSpecies(rareAt(now)).name} · Lv.48</span>
            </button>
          )}
        {title && (
          <button type='button' className='tour-beacon' onClick={() => open('site')}>
            {gym && <ElementOrbBadge element={gym.element} size={28} />}
            {title}
          </button>
        )}
      </>
    );
  }
  if (!title || sessionGuard.shouldCloseOnHourSwitch) return null;
  const submit: TourPanel['submit'] = async (uid, sequence, opts) => {
    if (processing.current || (map !== 'route14' && map !== 'route19' && !canBattle())) return null;
    if (opts?.useVoucher && !actions.enabled) {
      toast('联网登录后可使用活动重置券补充幻梦空间次数哦！');
      return null;
    }
    const submitNow = dreamLockedNowRef.current ?? now;
    if (isDream) {
      dreamLockedNowRef.current = submitNow;
      setDreamLockedNow(submitNow);
    }
    processing.current = true;
    setBusy(true);
    let committedDream = false;
    try {
      const liveDream = dreamAt(submitNow);
      const cmd: TourCommand = {
        map,
        uid,
        sequence,
        period: isDream ? liveDream.step : dayAt(submitNow),
        ...(opts?.useVoucher ? { useVoucher: true } : {}),
      };
      if (actions.enabled) {
        const response = await actions.run((ctx) => actionTour({ ...ctx, ...cmd }));
        const res = response?.result ?? null;
        if (isDream && res?.dream) {
          committedDream = true;
          dreamCommittedRef.current = true;
          setDreamRunActive(true);
        }
        return res;
      }
      let result: TourResult | null = null;
      update((prev) => {
        const copy = safeClone(prev);
        result = applyTour(copy, cmd, submitNow);
        return result ? copy : prev;
      });
      if (!result) toast('请核对地点、伙伴和今天的剩余次数。');
      if (isDream && (result as TourResult | null)?.dream) {
        committedDream = true;
        dreamCommittedRef.current = true;
        setDreamRunActive(true);
      }
      return result;
    } finally {
      processing.current = false;
      if (isDream && !committedDream && !dreamCommittedRef.current) {
        dreamLockedNowRef.current = null;
        setDreamLockedNow(null);
      }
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
  const panel: TourPanel = {
    save,
    now: effectiveNow,
    busy,
    submit,
    fight,
    voucherBalance,
    voucherEnabled: actions.enabled && voucherEnabled,
    onRunActiveChange: handleRunActiveChange,
  };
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
