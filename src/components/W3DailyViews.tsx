import React, { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { HuntKind, QuwanTimesIssueDef, ZodiacSignDef, ZodiacStarNode } from '../data/types.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { ItemSpriteIcon } from './FlashChrome.tsx';
import { V2GameButton, V2ModalFrame, V2PaperCard, V2QuotaStrip, V2TabsBar } from '../v2/kit/V2SurfaceKit.tsx';
import type { ActivityHubTab } from './V3DailyModals.tsx';
import { MeicaoluScene, type DeerEvent } from './scenes/MeicaoluScene.tsx';
import { ExpFlipScene, type FlipEvent } from './scenes/ExpFlipScene.tsx';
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

type Activity = {
  hero: ReactNode;
  caption: string;
  progress: number | null;
  max?: number;
  extra?: ReactNode;
  action: { label: string; onClick: () => void; disabled?: boolean };
  details: ReactNode;
};

const activityTabs = [
  { id: 'meicaolu', label: '美草鹿', title: '美草鹿传说', hint: '挑战 20 次可领取美草鹿', progress: '幸运蓄力', max: 20 },
  { id: 'dream', label: '幻梦', title: '幻梦空间', hint: '绿色削弱，金色直接收服', progress: '今日剩余试炼', max: 3 },
  { id: 'dragon', label: '龙珠', title: '七星神龙', hint: '集齐 7 颗龙珠即可召唤', progress: '龙珠收集', max: 7 },
  { id: 'king_road', label: '王之路', title: '精灵王之路', hint: '连胜四轮赢取王者金冠披风', progress: '本周剩余历练', max: 3 },
  { id: 'flip', label: '翻翻乐', title: '经验翻翻乐', hint: '翻开星光球，为首宠增加经验', progress: '今日剩余翻牌', max: 3 },
  { id: 'weather', label: '气象馆', title: '绝版气象馆', hint: '赢得 9 场对战可领取当期精灵', progress: '胜场进度', max: 9 },
] as const;

export function W3ActivityHubView({
  tab, onTabChange, quota, onClose, meicaolu, dragon, weather, flip, dream, kingRoad,
}: DailyProps & {
  tab: ActivityHubTab;
  onTabChange: (tab: ActivityHubTab) => void;
  meicaolu: DeerEvent;
  dragon: Activity;
  weather: Activity;
  flip: FlipEvent;
  dream: Activity & { portal?: ReactNode };
  kingRoad: Activity;
}) {
  if (tab === 'meicaolu') {
    return <MeicaoluScene event={meicaolu} activities={activityTabs} select={onTabChange} onClose={onClose} />;
  }
  if (tab === 'flip') {
    return <ExpFlipScene event={flip} activities={activityTabs} select={onTabChange} onClose={onClose} />;
  }
  const current = { dragon, weather, dream, king_road: kingRoad }[tab];
  const { action, progress, max } = current;
  const info = activityTabs.find((item) => item.id === tab)!;
  return (
    <V2ModalFrame modalId="activities_hub" heading={info.title} width={980} height={600} onClose={onClose}>
      <V2TabsBar label="活动页签" tabs={activityTabs} value={tab} onChange={onTabChange} dataAttr="data-activity-tab" />
      {quota}
      {tab === 'dream' && dream.portal ? dream.portal : (
        <div className="w3-daily-layout" key={tab}>
          <V2PaperCard heading={current.caption} meta={[info.hint]} illustration={<Pedestal>{current.hero}</Pedestal>} />
          <section className="w3-daily-control" aria-label={info.title + '操作'}>
            {progress === null ? <strong>等待读取次数</strong> : Number.isFinite(progress)
              ? <V2QuotaStrip label={info.progress} value={progress} max={max ?? info.max} />
              : <strong>不限次数</strong>}
            {current.extra}
            <V2GameButton onClick={action.onClick} disabled={action.disabled}>{action.label}</V2GameButton>
            <W3Disclosure>{current.details}</W3Disclosure>
          </section>
        </div>
      )}
    </V2ModalFrame>
  );
}

export function W3HotSpringView({
  monthlyRemaining, pearls, expectedExp, totalSoaks, redEggCount, whiteEggCount, speedMode, entering,
  quota, blockedLabel, onEnter, onSpeed, onExchange, onClose,
}: DailyProps & {
  monthlyRemaining: number;
  pearls: number;
  expectedExp: number;
  totalSoaks: number;
  redEggCount: number;
  whiteEggCount: number;
  speedMode: 'fast30s' | 'classic10m';
  entering: boolean;
  blockedLabel?: string;
  onEnter: () => void;
  onSpeed: (mode: 'fast30s' | 'classic10m') => void;
  onExchange: (id: 'hotspring_egg_red' | 'hotspring_egg_white', all?: boolean) => void;
}) {
  const eggs = [
    { id: 'hotspring_egg_red', name: '温泉红蛋', count: redEggCount, price: '2,500' },
    { id: 'hotspring_egg_white', name: '温泉白蛋', count: whiteEggCount, price: '1,200' },
  ] as const;
  return (
    <V2ModalFrame modalId="hotspring_sign" heading="15 号公路温泉" width={940} height={600} onClose={onClose}>
      <V2TabsBar label="泡汤节奏" tabs={[
        { id: 'fast30s', label: '快速 30 秒', disabled: entering },
        { id: 'classic10m', label: '悠闲 10 分钟', disabled: entering },
      ]} value={speedMode} onChange={onSpeed} />
      {quota}
      <div className="w3-daily-layout">
        <V2PaperCard heading="温泉小黄鸭" meta={[`累计泡汤 ${totalSoaks} 次`]}
          illustration={<Pedestal><Art src="./assets/npcs/yellow_duck.png" alt="小黄鸭" size={122} /></Pedestal>} />
        <section className="w3-daily-control">
          <h3>预计经验 +{expectedExp.toLocaleString()}</h3>
          <p>本月剩余 {monthlyRemaining} 次 · 珍珠 {pearls.toLocaleString()}</p>
          <V2GameButton onClick={onEnter} disabled={entering || !!blockedLabel}>
            {entering ? '进入中…' : blockedLabel ?? '进入温泉'}
          </V2GameButton>
          <W3Disclosure label="泡汤说明与温泉蛋兑换">
            <p>泡汤时有机会获得水果篮、珍珠和温泉蛋。提前离开也会消耗次数。</p>
            {eggs.map((egg) => (
              <div key={egg.id} className="w3-daily-egg">
                <ItemSpriteIcon itemId={egg.id} size={42} alt="" />
                <span>{egg.name} ×{egg.count}<br />每枚 {egg.price} 珍珠</span>
                <button className="w3-daily-inline-button" type="button" onClick={() => onExchange(egg.id)} disabled={!egg.count}>换一枚</button>
                {egg.count > 1 && <button className="w3-daily-inline-button" type="button" onClick={() => onExchange(egg.id, true)}>全换</button>}
              </div>
            ))}
          </W3Disclosure>
        </section>
      </div>
    </V2ModalFrame>
  );
}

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

export function W3ConstellationView({
  sign, signs, lit, nextStar, cost, blockedLabel, isLocked, isCompleted, allLit, hasNext,
  lighting, quota, pearls, onSign, onLight, onAdvance, onClose,
}: DailyProps & {
  sign: ZodiacSignDef;
  signs: readonly ZodiacSignDef[];
  lit: ReadonlySet<number>;
  nextStar: ZodiacStarNode | null;
  cost: number;
  blockedLabel?: string;
  isLocked: boolean;
  isCompleted: boolean;
  allLit: boolean;
  hasNext: boolean;
  lighting: boolean;
  pearls: number;
  onSign: (index: number) => void;
  onLight: () => void;
  onAdvance: () => void;
}) {
  const tabs = signs.map((item) => ({ id: item.id, label: item.name }));
  return (
    <V2ModalFrame modalId="constellation" heading="小屋 · 十二星座" width={940} height={600} onClose={onClose}>
      <V2TabsBar label="星宫选择" tabs={tabs} value={sign.id} onChange={(id) => onSign(signs.findIndex((item) => item.id === id))} />
      {quota}
      <div className="w3-daily-layout" key={sign.id}>
        <V2PaperCard heading={sign.name + '星图'} meta={[`圆满奖励 · 全队战力 +${sign.bonusCpComplete}`]}
          illustration={<StarMap sign={sign} lit={lit} next={nextStar?.index} />} />
        <section className="w3-daily-control">
          <V2QuotaStrip label="星宫进度" value={lit.size} max={sign.stars.length} />
          {isLocked ? <h3>请先点亮上一座星宫</h3>
            : isCompleted || (allLit && !hasNext) ? <h3>本星宫已圆满</h3>
              : allLit ? <V2GameButton onClick={onAdvance} disabled={lighting || !!blockedLabel}>{blockedLabel ?? (lighting ? '开启中…' : '开启下一星宫')}</V2GameButton>
                : nextStar && <>
                  <p>全队战力 +{nextStar.bonusCp} · 持有 {pearls.toLocaleString()} 珍珠</p>
                  <V2GameButton onClick={onLight} disabled={lighting || !!blockedLabel || pearls < cost}>
                    {blockedLabel ?? (lighting ? '点亮中…' : `点亮${nextStar.label}（${cost ? cost + ' 珍珠' : '免费'}）`)}
                  </V2GameButton>
                </>}
          <W3Disclosure><p>{sign.description}</p><p>按星脉顺序点亮星辰，全部点亮后可开启下一星宫。</p></W3Disclosure>
        </section>
      </div>
    </V2ModalFrame>
  );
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
