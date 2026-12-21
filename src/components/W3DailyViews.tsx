import React, { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { HuntKind, QuwanTimesIssueDef, ZodiacSignDef, ZodiacStarNode } from '../data/types.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { ItemSpriteIcon } from './FlashChrome.tsx';
import { V2GameButton, V2ModalFrame, V2PaperCard, V2QuotaStrip, V2TabsBar } from '../v2/kit/V2SurfaceKit.tsx';
import type { ActivityHubTab } from './V3DailyModals.tsx';
import { MeicaoluScene, type DeerEvent } from './scenes/MeicaoluScene.tsx';
import { ExpFlipScene, type FlipEvent } from './scenes/ExpFlipScene.tsx';
import { DreamPortalScene, type DreamEvent } from './scenes/DreamPortalScene.tsx';
import { SevenStarDragonScene, type DragonEvent } from './scenes/SevenStarDragonScene.tsx';
import { KingRoadScene, type KingRoadEvent } from './scenes/KingRoadScene.tsx';
import { WeatherObservatoryScene, type WeatherEvent } from './scenes/WeatherObservatoryScene.tsx';
import './W3DailyViews.css';

type DailyProps = { quota?: ReactNode; onClose: () => void };

function Art({ src, alt, size = 144 }: { src: string; alt: string; size?: number }) {
  return (
    <img className="w3-daily-art" src={assetUrl(src)} alt={alt} width={size} height={size}
      draggable={false} onError={(e) => applyLocalAssetFallback(e.currentTarget)} />
  );
}

function Pedestal({ children }: { children: ReactNode }) {
  return (
    <div className="w3-daily-pedestal">
      <Art src="./assets/v2/onboarding/sunny_pedestal_active.png" alt="" size={180} />
      {children}
    </div>
  );
}

export function W3Disclosure({ children, label = '玩法说明', refill = false }: {
  children: ReactNode;
  label?: string;
  refill?: boolean;
}) {
  // Mount secondary controls on demand so closed panels do no layout work.
  const [open, setOpen] = useState(false);
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <div className={refill ? 'w3-daily-refill' : 'w3-daily-details'}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon size={17} aria-hidden="true" />{label}
      </button>
      {open && <div className="w3-daily-details-body">{children}</div>}
    </div>
  );
}

const activityTabs = [
  { id: 'meicaolu', title: '美草鹿传说' },
  { id: 'dream', title: '幻梦空间' },
  { id: 'dragon', title: '七星神龙' },
  { id: 'king_road', title: '精灵王之路' },
  { id: 'flip', title: '经验翻翻乐' },
  { id: 'weather', title: '绝版气象馆' },
] as const;

export function W3ActivityHubView({
  tab, onTabChange, quota, onClose, meicaolu, dragon, weather, flip, dream, kingRoad,
}: DailyProps & {
  tab: ActivityHubTab;
  onTabChange: (tab: ActivityHubTab) => void;
  meicaolu: DeerEvent;
  dragon: DragonEvent;
  weather: WeatherEvent;
  flip: FlipEvent;
  dream: DreamEvent;
  kingRoad: KingRoadEvent;
}) {
  if (tab === 'meicaolu') {
    return <MeicaoluScene event={meicaolu} activities={activityTabs} select={onTabChange} onClose={onClose} />;
  }
  if (tab === 'flip') {
    return <ExpFlipScene event={flip} activities={activityTabs} select={onTabChange} onClose={onClose} />;
  }
  if (tab === 'dream') {
    return <DreamPortalScene event={dream} quota={quota} activities={activityTabs} select={onTabChange} onClose={onClose} />;
  }
  if (tab === 'dragon') {
    return <SevenStarDragonScene event={dragon} activities={activityTabs} select={onTabChange} onClose={onClose} />;
  }
  if (tab === 'king_road') {
    return <KingRoadScene event={kingRoad} activities={activityTabs} select={onTabChange} onClose={onClose} />;
  }
  return <WeatherObservatoryScene event={weather} activities={activityTabs} select={onTabChange} onClose={onClose} />;
}

export { HotSpringScene as W3HotSpringView } from './scenes/HotSpringScene.tsx';

import { FeastHuntScene, type FeastHuntEvent } from './scenes/FeastHuntScene.tsx';

export function W3HuntView(props: DailyProps & FeastHuntEvent & {
  activeKind: HuntKind;
  onKindChange: (kind: HuntKind) => void;
}) {
  return <FeastHuntScene {...props} />;
}

function StarMap({ sign, lit, next }: { sign: ZodiacSignDef; lit: ReadonlySet<number>; next?: number }) {
  return (
    <div className="w3-star-map" aria-label={sign.name + '星图'}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {sign.edges.map(([a, b]) => (
          <line key={a + '-' + b} x1={sign.stars[a].x} y1={sign.stars[a].y} x2={sign.stars[b].x} y2={sign.stars[b].y}
            stroke={lit.has(a) && lit.has(b) ? '#ffe490' : '#9cb8eb'} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      {sign.stars.map((star) => (
        <span key={star.index} style={{ left: star.x + '%', top: star.y + '%' }} aria-label={star.label}
          className={lit.has(star.index) ? 'is-lit' : star.index === next ? 'is-next' : ''} />
      ))}
    </div>
  );
}

import { ConstellationScene, type ConstellationProps } from './scenes/ConstellationScene.tsx';

export function W3ConstellationView(props: ConstellationProps & {
  sign: ZodiacSignDef;
  nextStar: ZodiacStarNode | null;
}) {
  return <ConstellationScene {...props} emblem={
    <StarMap sign={props.sign} lit={props.lit} next={props.nextStar?.index} />
  } />;
}

import { QuwanTimesScene, type TimesEvent } from './scenes/QuwanTimesScene.tsx';

export function W3QuwanTimesView(props: DailyProps & TimesEvent & {
  issue: QuwanTimesIssueDef;
  issues: readonly QuwanTimesIssueDef[];
}) {
  return <QuwanTimesScene {...props} />;
}

export function W3DailyActivityView({
  tab, onTabChange, quota, score, chests, tasks, signedToday, signing, signBlocked, chestBlocked,
  onSign, onClaimChest, onTask, onClose, vip, onCopyId, copiedId,
}: DailyProps & {
  tab: 'activity' | 'vip';
  onTabChange: (tab: 'activity' | 'vip') => void;
  score: number;
  chests: readonly { threshold: number; label: string; ready: boolean; claimed: boolean; claiming?: boolean }[];
  tasks: readonly { id: string; title: string; description: string; points: number; done: boolean; signIn?: boolean }[];
  signedToday: boolean;
  signing: boolean;
  signBlocked: boolean;
  chestBlocked?: string;
  onSign: () => void;
  onClaimChest: (threshold: number) => void;
  onTask: (id: string) => void;
  onCopyId: () => void;
  copiedId: boolean;
  vip: {
    level: number;
    points: number;
    nextPoints?: number;
    selected: number;
    tiers: readonly { level: number; title: string; requiredPoints: number; perks: readonly string[] }[];
    onSelect: (level: number) => void;
  };
}) {
  const tabs = [{ id: 'activity', label: '每日活跃' }, { id: 'vip', label: '荣誉 VIP' }] as const;
  const tier = vip.tiers.find((item) => item.level === vip.selected);
  const claiming = chests.some((item) => item.claiming);
  const signLabel = signing ? '签到中…' : signedToday ? '已签到' : '签到';
  return (
    <V2ModalFrame modalId="daily_activity" heading="每日活动" width={1060} height={600} onClose={onClose}>
      <V2TabsBar label="每日页签" tabs={tabs} value={tab} onChange={onTabChange} />
      {quota}
      {tab === 'activity' ? (
        <div className="w3-daily-stack">
          <V2QuotaStrip label="今日活跃度" value={score} max={100} />
          <div className="w3-daily-chests">
            {chests.map((chest) => (
              <section key={chest.threshold} data-chest={chest.threshold} data-ready={chest.ready}>
                <h3><Art src="./assets/v2/overworld/icon_top_events.png" size={36} alt="" />{chest.threshold} 分</h3>
                <span>{chest.label}</span>
                <V2GameButton tone={chest.ready ? 'gold' : 'wood'} disabled={!chest.ready || claiming}
                  onClick={() => onClaimChest(chest.threshold)}>
                  {chest.claiming ? '领取中…' : chest.claimed ? '已领取' : chestBlocked ?? (chest.ready ? '领取宝箱' : '还差 ' + (chest.threshold - score) + ' 分')}
                </V2GameButton>
              </section>
            ))}
          </div>
          <div className="w3-daily-tasks" aria-label="今日任务">
            {tasks.map((task) => (
              <div key={task.id} data-task={task.id}>
                <strong>{task.title}</strong>
                <span>+{task.points} 分</span>
                <span>{task.done ? '1/1' : '0/1'}</span>
                {task.done ? <b>已完成</b> : (
                  <V2GameButton tone={task.signIn ? 'gold' : 'wood'} disabled={task.signIn && (signBlocked || signedToday || signing)}
                    aria-description={task.description} onClick={task.signIn ? onSign : () => onTask(task.id)}>
                    {task.signIn ? signLabel : '前往'}
                  </V2GameButton>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="w3-daily-layout">
          <V2PaperCard heading={`荣誉 VIP ${vip.level}`}
            meta={[`当前积分 ${vip.points}`, vip.nextPoints ? `下一阶需要 ${vip.nextPoints}` : '已达最高等级']}
            illustration={<Pedestal><Art src="./assets/ui/hud_blessing_star.png" alt="荣誉徽章" size={126} /></Pedestal>}
            action={<V2GameButton onClick={onSign} disabled={signedToday || signing || signBlocked}>{signing || signedToday ? signLabel : '每日签到 +30 积分'}</V2GameButton>} />
          <section className="w3-daily-control">
            <div className="w3-daily-vip-tabs" role="group" aria-label="查看荣誉等级">
              {vip.tiers.map((item) => (
                <V2GameButton key={item.level} tone={item.level === vip.selected ? 'gold' : 'wood'}
                  aria-pressed={item.level === vip.selected} onClick={() => vip.onSelect(item.level)}>VIP {item.level}</V2GameButton>
              ))}
            </div>
            {tier && <div className="w3-daily-perks">
              <h3>{tier.title} · {tier.requiredPoints} 积分</h3>
              {tier.perks.map((perk) => <p key={perk}>{perk}</p>)}
            </div>}
            <button type="button" className="w3-daily-copy" onClick={onCopyId}>{copiedId ? '已复制' : '复制趣丸号'}</button>
          </section>
        </div>
      )}
    </V2ModalFrame>
  );
}
