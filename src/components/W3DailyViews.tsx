import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { HuntKind, QuwanTimesIssueDef, ZodiacSignDef, ZodiacStarNode } from '../data/types.ts';
import type { ActivityHubTab } from './V3DailyModals.tsx';
import { ACTIVITY_HALL_TABS } from './scenes/ActivityHallBar.tsx';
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

function captureActivityHubOpener(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!active || active === document.body || active === document.documentElement) return null;
  if (active.closest('[data-modal="activities_hub"]')) return null;
  if (active.closest('#home-toolbox')) {
    return document.querySelector<HTMLElement>('button[aria-label="小屋百宝箱"]');
  }
  if (active.closest('#world-menu')) {
    return document.querySelector<HTMLElement>('button[aria-label="冒险菜单"]');
  }
  return active;
}

function canRestoreActivityHubFocus(el: HTMLElement | null): el is HTMLElement {
  if (!el || typeof document === 'undefined') return false;
  if (!document.contains(el) || el.hasAttribute('disabled') || el.closest('[inert]')) return false;
  if (document.querySelector('[role="dialog"], .v2-bat-root')) return false;
  return true;
}

export function W3ActivityHubView({
  openerEl, tab, onTabChange, quota, onClose, onOpenNewYearModal, meicaolu, dragon, weather, flip, dream, kingRoad,
}: DailyProps & {
  openerEl?: HTMLElement | null;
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
  // Capture the external trigger synchronously on first render (preferring the opener captured
  // by App before React.lazy suspends and HomeHud turns inert, falling back to activeElement).
  const openerRef = useRef<HTMLElement | null | undefined>(undefined);
  if (openerRef.current === undefined) {
    openerRef.current = openerEl ?? captureActivityHubOpener();
  }

  useEffect(() => {
    const opener = openerRef.current ?? null;
    return () => {
      if (!opener) return;
      const restoreIfLost = () => {
        const active = document.activeElement;
        if ((!active || active === document.body || active === document.documentElement) && canRestoreActivityHubFocus(opener)) {
          opener.focus({ preventScroll: true });
        }
      };
      if (canRestoreActivityHubFocus(opener)) {
        opener.focus({ preventScroll: true });
      }
      queueMicrotask(() => {
        restoreIfLost();
        if (typeof requestAnimationFrame === 'function' && document.activeElement !== opener) {
          requestAnimationFrame(restoreIfLost);
        }
      });
    };
  }, []);

  const sceneProps = { activities: ACTIVITY_HALL_TABS, select: onTabChange, onClose, onOpenNewYearModal };
  if (tab === 'meicaolu') {
    return <MeicaoluScene event={meicaolu} {...sceneProps} />;
  }
  if (tab === 'flip') {
    return <ExpFlipScene event={flip} {...sceneProps} />;
  }
  if (tab === 'dream') {
    return <DreamPortalScene event={dream} quota={quota} {...sceneProps} />;
  }
  if (tab === 'dragon') {
    return <SevenStarDragonScene event={dragon} {...sceneProps} />;
  }
  if (tab === 'king_road') {
    return <KingRoadScene event={kingRoad} {...sceneProps} />;
  }
  return <WeatherObservatoryScene event={weather} {...sceneProps} />;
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
