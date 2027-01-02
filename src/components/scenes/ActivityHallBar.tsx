import { getSpriteAssetPath } from '../../data/sprites.ts';
import type { ActivityHubTab } from '../V3DailyModals.tsx';
import { Art } from './Scene.tsx';
import './ActivityHallBar.css';

export interface ActivityHallTabDef {
  readonly id: ActivityHubTab;
  readonly title: string;
  readonly art: string;
}

export const ACTIVITY_HALL_TABS: readonly ActivityHallTabDef[] = [
  { id: 'meicaolu', title: '美草鹿传说', art: getSpriteAssetPath('meicaolu') },
  { id: 'dream', title: '幻梦空间', art: getSpriteAssetPath('shuiyuehu') },
  { id: 'dragon', title: '七星神龙', art: getSpriteAssetPath('xiannvlong') },
  { id: 'king_road', title: '精灵王之路', art: './assets/v2/badges/badge_victory.png' },
  { id: 'flip', title: '经验翻翻乐', art: './assets/ui/hud_blessing_star.png' },
  { id: 'weather', title: '绝版气象馆', art: getSpriteAssetPath('mogudashi') },
] as const;

export const ACTIVITY_HALL_ART: Record<ActivityHubTab, string> = {
  meicaolu: ACTIVITY_HALL_TABS[0].art,
  dream: ACTIVITY_HALL_TABS[1].art,
  dragon: ACTIVITY_HALL_TABS[2].art,
  king_road: ACTIVITY_HALL_TABS[3].art,
  flip: ACTIVITY_HALL_TABS[4].art,
  weather: ACTIVITY_HALL_TABS[5].art,
};

export interface ActivityHallNavProps {
  activities: readonly { id: ActivityHubTab; title: string }[];
  current: ActivityHubTab;
  select: (id: ActivityHubTab) => void;
  onOpenNewYearModal?: () => void;
  disabled?: boolean;
}

export function ActivityHallBar({
  activities,
  current,
  select,
  onOpenNewYearModal,
  disabled = false,
}: ActivityHallNavProps) {
  return (
    <nav
      className="act-hall-nav"
      aria-label="活动大厅"
      data-activity-hall-nav="true"
      data-has-festival={onOpenNewYearModal ? 'true' : undefined}
    >
      <div className="act-hall-crest" aria-hidden="true">
        <Art path="./assets/v3-scenes/album.webp" className="act-hall-crest-img" />
        <span className="act-hall-crest-title">活动大厅</span>
      </div>
      <div className="act-hall-tabs" role="group" aria-label="活动大厅子活动">
        {onOpenNewYearModal && (
          <button
            type="button"
            className="act-hall-ny27"
            data-testid="hub-ny27-btn"
            data-activity-special="newyear_nianshou"
            aria-label="2027 元旦限定满配神兽年兽，立即迎回"
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              onOpenNewYearModal();
            }}
          >
            <span className="act-hall-ny27-orb" aria-hidden="true">
              <Art path="./assets/sprites/nianshou_shiny.png" />
            </span>
            <span className="act-hall-ny27-short">元旦年兽</span>
            <span className="act-hall-ny27-full">2027 元旦限定 · 满配神兽年兽</span>
            <span className="act-hall-ny27-pip" aria-hidden="true">领</span>
            <span className="act-hall-ny27-go" aria-hidden="true">立即迎回</span>
          </button>
        )}
        {activities.map(({ id, title }) => {
          const active = id === current;
          return (
            <button
              key={id}
              type="button"
              className="act-hall-tab"
              data-activity-tab={id}
              aria-pressed={active}
              disabled={disabled && !active}
              onClick={() => {
                if (active || disabled) return;
                select(id);
              }}
            >
              <span className="act-hall-icon" aria-hidden="true">
                <Art path={ACTIVITY_HALL_ART[id]} />
              </span>
              <span className="act-hall-label">{title}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
