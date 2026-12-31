import React, { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Sparkles } from 'lucide-react';
import type { HuntKind, QuwanTimesIssueDef, ZodiacSignDef, ZodiacStarNode } from '../data/types.ts';
import type { ActivityHubTab } from './V3DailyModals.tsx';
import { MeicaoluScene, type DeerEvent } from './scenes/MeicaoluScene.tsx';
import { ExpFlipScene, type FlipEvent } from './scenes/ExpFlipScene.tsx';
import { DreamPortalScene, type DreamEvent } from './scenes/DreamPortalScene.tsx';
import { SevenStarDragonScene, type DragonEvent } from './scenes/SevenStarDragonScene.tsx';
import { KingRoadScene, type KingRoadEvent } from './scenes/KingRoadScene.tsx';
import { WeatherObservatoryScene, type WeatherEvent } from './scenes/WeatherObservatoryScene.tsx';
import { FeastHuntScene, type FeastHuntEvent } from './scenes/FeastHuntScene.tsx';
import { ConstellationScene, type ConstellationProps } from './scenes/ConstellationScene.tsx';
import { QuwanTimesScene, type TimesEvent } from './scenes/QuwanTimesScene.tsx';
import { useV2ActionLock } from '../v2/runtime/interactionGuards.ts';
import { DailyActivityScene, type DailyActivityProps } from './scenes/DailyActivityScene.tsx';
import { HonorVipScene, type HonorVipProps } from './scenes/HonorVipScene.tsx';
import './W3DailyViews.css';

type DailyProps = { quota?: ReactNode; onClose: () => void };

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
  tab, onTabChange, quota, onClose, onOpenNewYearModal, meicaolu, dragon, weather, flip, dream, kingRoad,
}: DailyProps & {
  tab: ActivityHubTab;
  onTabChange: (tab: ActivityHubTab) => void;
  onOpenNewYearModal?: () => void;
  meicaolu: DeerEvent;
  dragon: DragonEvent;
  weather: WeatherEvent;
  flip: FlipEvent;
  dream: DreamEvent;
  kingRoad: KingRoadEvent;
}) {
  const sceneProps = { activities: activityTabs, select: onTabChange, onClose };
  let scene: ReactNode;
  if (tab === 'meicaolu') {
    scene = <MeicaoluScene event={meicaolu} {...sceneProps} />;
  } else if (tab === 'flip') {
    scene = <ExpFlipScene event={flip} {...sceneProps} />;
  } else if (tab === 'dream') {
    scene = <DreamPortalScene event={dream} quota={quota} {...sceneProps} />;
  } else if (tab === 'dragon') {
    scene = <SevenStarDragonScene event={dragon} {...sceneProps} />;
  } else if (tab === 'king_road') {
    scene = <KingRoadScene event={kingRoad} {...sceneProps} />;
  } else {
    scene = <WeatherObservatoryScene event={weather} {...sceneProps} />;
  }

  return (
    <>
      {scene}
      {onOpenNewYearModal && (
        <button
          type="button"
          className="w3-ny27-hub-pill"
          data-testid="hub-ny27-btn"
          onClick={onOpenNewYearModal}
        >
          <Sparkles size={16} aria-hidden="true" />
          <span>2027 元旦神兽年兽 · 点击迎回</span>
        </button>
      )}
    </>
  );
}

export { HotSpringScene as W3HotSpringView } from './scenes/HotSpringScene.tsx';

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

export function W3ConstellationView(props: ConstellationProps & {
  sign: ZodiacSignDef;
  nextStar: ZodiacStarNode | null;
}) {
  return <ConstellationScene {...props} emblem={
    <StarMap sign={props.sign} lit={props.lit} next={props.nextStar?.index} />
  } />;
}

export function W3QuwanTimesView(props: DailyProps & TimesEvent & {
  issue: QuwanTimesIssueDef;
  issues: readonly QuwanTimesIssueDef[];
}) {
  return <QuwanTimesScene {...props} />;
}

export function W3DailyActivityView({
  tab, onTabChange, onSign, onClaimChest, ...props
}: Omit<DailyActivityProps & HonorVipProps, 'onSwitch' | 'busy'> & {
  tab: 'activity' | 'vip';
  onTabChange: (tab: 'activity' | 'vip') => void;
}) {
  // Both screens spend the same daily sign-in. Keep the lock alive across a book switch.
  const { busy, runLocked } = useV2ActionLock();
  const sign = () => runLocked(onSign);
  return tab === 'vip'
    ? <HonorVipScene {...props} busy={busy} onSign={sign} onSwitch={() => onTabChange('activity')} />
    : <DailyActivityScene {...props} busy={busy} onSign={sign} onSwitch={() => onTabChange('vip')}
        onClaimChest={threshold => runLocked(() => onClaimChest(threshold))} />;
}
