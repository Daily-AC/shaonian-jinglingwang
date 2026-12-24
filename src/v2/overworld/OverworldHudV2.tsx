import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { assetUrl } from '../../utils/assetUrl.ts';
import './OverworldV2.css';

type TrainerStatsDensity = 'normal' | 'compact' | 'dense' | 'ultra';

const TRAINER_STATS_PULSE_HEADROOM = 1.035;

function formatTrainerPearls(pearls: number): { display: string; exact: string; compact: boolean } {
  const safe = Number.isFinite(pearls) ? Math.max(0, Math.floor(pearls)) : 0;
  const exact = safe.toLocaleString();
  if (safe >= 1_000_000_000) {
    const yi = (safe / 100_000_000).toFixed(2).replace(/\.?0+$/, '');
    return { display: `${yi}亿`, exact, compact: true };
  }
  return { display: exact, exact, compact: false };
}

function getTrainerStatsDensity(pearlDisplay: string, badgeCount: number, isCompactUnit: boolean): TrainerStatsDensity {
  const charLoad = pearlDisplay.length + (isCompactUnit ? 1 : 0) + String(badgeCount).length;
  if (charLoad <= 8) return 'normal';
  if (charLoad <= 11) return 'compact';
  if (charLoad === 12) return 'dense';
  return 'ultra';
}

function syncTrainerStatsFit(slotEl: HTMLElement | null, statsEl: HTMLElement | null): void {
  if (!slotEl || !statsEl) return;
  const availableWidth = slotEl.clientWidth;
  const naturalWidth = statsEl.offsetWidth;
  if (availableWidth <= 0 || naturalWidth <= 0) return;
  const maxNaturalWidth = availableWidth / TRAINER_STATS_PULSE_HEADROOM;
  if (naturalWidth > maxNaturalWidth) {
    const nextFit = Math.max(0.72, Math.floor((maxNaturalWidth / naturalWidth) * 1000) / 1000);
    statsEl.style.setProperty('--v2-stats-fit', String(nextFit));
  } else {
    statsEl.style.removeProperty('--v2-stats-fit');
  }
}

// Shared illustration layer only. The host owns its scene, progression, keys and menus.
export function ArrivalRibbon({ name, subtitle, fading, children }: {
  name: string;
  subtitle: string;
  fading?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={`v2-ow-arrival${fading ? ' v2-ow-arrival--fading' : ''}`}
      data-testid="v2-ow-arrival-banner"
      aria-live="polite"
    >
      <img src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')} alt="" className="v2-ow-arrival-bg" />
      <span className="v2-ow-arrival-title">{name}</span>
      {subtitle && <span className="v2-ow-arrival-sub">{subtitle}</span>}
      {children}
    </div>
  );
}

export function TrainerBar({ playerName, avatarSrc, pearls, badgeCount, pulse, onOpen }: {
  playerName: string;
  avatarSrc: string;
  pearls: number;
  badgeCount: number;
  pulse?: boolean;
  onOpen: () => void;
}) {
  const { display: pearlDisplay, exact: pearlExact, compact: isCompactUnit } = formatTrainerPearls(pearls);
  const statsDensity = getTrainerStatsDensity(pearlDisplay, badgeCount, isCompactUnit);
  const nameCompact = playerName.length >= 8;
  const statsSlotRef = useRef<HTMLSpanElement | null>(null);
  const statsRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    syncTrainerStatsFit(statsSlotRef.current, statsRef.current);
  }, [pearlDisplay, badgeCount, statsDensity]);

  useEffect(() => {
    let cancelled = false;
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts?.ready) {
      void fonts.ready.then(() => {
        if (!cancelled) syncTrainerStatsFit(statsSlotRef.current, statsRef.current);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [pearlDisplay, badgeCount, statsDensity]);

  return (
    <button type="button" className="v2-ow-avatar-bar" data-testid="v2-ow-trainer-bar"
      aria-label="查看训练师名片" onClick={onOpen}>
      <img src={assetUrl('./assets/v2/overworld/sunny_avatar_bar.png')} alt="" className="v2-ow-avatar-bar-bg" />
      <span className="v2-ow-avatar-portrait">
        <img src={assetUrl(avatarSrc)} alt="" className="v2-ow-avatar-img" />
      </span>
      <span className="v2-ow-avatar-meta">
        <span className={`v2-ow-trainer-name${nameCompact ? ' v2-ow-trainer-name--compact' : ''}`}>
          {playerName}
        </span>
        <span className="v2-ow-trainer-stats-slot" ref={statsSlotRef}>
          <span
            ref={statsRef}
            className={`v2-ow-trainer-stats${pulse ? ' v2-ow-trainer-stats--pulse' : ''}`}
            data-density={statsDensity}
            aria-label={`${pearlExact} 珍珠，${badgeCount} 徽章`}
          >
            <span className="v2-ow-trainer-metric">
              <span>{pearlDisplay}</span>
              <span>珍珠</span>
            </span>
            <span className="v2-ow-trainer-sep" aria-hidden="true">·</span>
            <span className="v2-ow-trainer-metric">
              <span>{badgeCount}</span>
              <span>徽章</span>
            </span>
          </span>
        </span>
      </span>
    </button>
  );
}

export function QuestPill({ children, onClick, label }: {
  children: ReactNode;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button type="button" className="v2-ow-quest-pill" data-testid="v2-ow-quest-guide"
      aria-label={label} onClick={onClick}>
      <img src={assetUrl('./assets/v2/overworld/sunny_quest_pill.png')} alt="" className="v2-ow-pill-bg" />
      <span className="v2-ow-quest-text">
        <span className="v2-ow-quest-star" aria-hidden="true">✦</span>
        {children}
        <span className="v2-ow-quest-arrow" aria-hidden="true">▸</span>
      </span>
    </button>
  );
}

export function StoryBadge({ onClick, hint }: { onClick: () => void; hint?: string }) {
  return (
    <button type="button" className="v2-ow-story-btn" data-testid="v2-ow-story-btn"
      aria-label={hint ?? '主线剧情手账'} onClick={onClick}>
      <img src={assetUrl('./assets/v2/overworld/sunny_story_badge.png')} alt="" className="v2-ow-story-bg" />
      <img src={assetUrl('./assets/v2/overworld/icon_story_scroll.png')} alt="" className="v2-ow-story-icon" />
      <span className="v2-ow-story-label">
        <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-ow-badge-pill-bg" />
        <span className="v2-ow-badge-pill-text">{hint ? '提示' : '手账'}</span>
      </span>
    </button>
  );
}

export function WorldCompass({ onClick, locked, children }: {
  onClick: () => void;
  locked?: boolean;
  children?: ReactNode;
}) {
  return (
    <button type="button" className={`v2-ow-compass-btn${locked === undefined ? '' : ' hud-compass-btn'}${locked ? ' is-locked' : ''}`}
      data-testid="v2-ow-world-compass" aria-label="世界地图" onClick={onClick}>
      <img src={assetUrl('./assets/v2/overworld/hud_world_compass.png')} alt="" className="v2-ow-compass-img" />
      <span className="v2-ow-compass-label">
        <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-ow-badge-pill-bg" />
        <span className="v2-ow-badge-pill-text">世界地图</span>
      </span>
      {children}
    </button>
  );
}

export interface DockItemSpec {
  id: string;
  label: string;
  iconPath: string;
  testId: string;
  onClick: () => void;
  ariaLabel?: string;
  badge?: ReactNode;
}

export function DockTray({ items, children, className = '', label = '冒险功能栏' }: {
  items: readonly DockItemSpec[];
  children?: ReactNode;
  className?: string;
  label?: string;
}) {
  const count = items.length + (children ? 1 : 0);
  return (
    <nav className={`v2-ow-dock ${className}`} aria-label={label} data-testid="v2-ow-dock"
      style={count < 6 ? { width: count === 1 ? 86 : 76 + count * 82 } : undefined}>
      <img src={assetUrl(count === 1
        ? './assets/v2/overworld/sunny_drawer_tile.png'
        : './assets/v2/overworld/sunny_dock_tray.png')} alt="" className="v2-ow-dock-rail-bg" />
      <div className="v2-ow-dock-items">
        {items.map((item) => (
          <button key={item.id} type="button" className="v2-ow-dock-btn"
            data-testid={item.testId} aria-label={item.ariaLabel} onClick={item.onClick}>
            <img src={assetUrl(item.iconPath)} alt="" className="v2-ow-dock-icon" />
            <span className="v2-ow-dock-label">{item.label}</span>
            {item.badge}
          </button>
        ))}
        {children}
      </div>
    </nav>
  );
}
