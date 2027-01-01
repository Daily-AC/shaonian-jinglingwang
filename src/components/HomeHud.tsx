import React, { useEffect, useRef, useState } from 'react';
import type { HuntKind, MapId, QuestStepDef } from '../data/types.ts';
import type { PvpMode, TownMirrorSparRule } from '../../shared/protocol.ts';
import type { PvpLobbyTab } from '../features/pvp/PvpArenaModal.tsx';
import type {
  BattleCenterMode,
  HomeWorkshopTab,
  ShopAndCostumeTab,
  StoryPlayerPhase,
} from '../data/uiTypes.ts';
import { audio } from '../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { MAPS, tutorialCallout } from '../data/world.ts';
import {
  ArrivalRibbon, DockTray, QuestPill, StoryBadge, TrainerBar, WorldCompass,
} from '../v2/overworld/OverworldHudV2.tsx';
import { UI_ICONS } from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import type { ActivityHubTab } from './V3DailyModals.tsx';

export type ActivityPage = { kind: 'activities_hub'; initialTab: ActivityHubTab; classicDream?: boolean };

export type ActiveModal =
  | null
  | { kind: 'world_map'; preview?: import('../data/exp1Assets.ts').IslandId }
  | { kind: 'party'; initialSelectedUid?: string; initialTab?: 'info' | 'stats' | 'skills' | 'items' }
  | { kind: 'pokedex'; tab?: 'wiki' | 'archive' | 'helper' }
  | { kind: 'home'; tab: HomeWorkshopTab; initialSpriteUid?: string }
  | { kind: 'shop'; tab: ShopAndCostumeTab }
  | { kind: 'battle_center'; mode: BattleCenterMode }
  | { kind: 'quiz' }
  | { kind: 'heal_machine'; returnTo?: ActivityPage }
  | { kind: 'goals' }
  | { kind: 'guide' }
  | { kind: 'manor' }
  | { kind: 'settings' }
  | { kind: 'museum' }
  | { kind: 'summon_circle' }
  | { kind: 'hotspring_sign' }
  | { kind: 'hunt_3tier'; initialKind: HuntKind }
  | { kind: 'ev_allocator'; initialSpriteUid?: string }
  | { kind: 'manor_farm_cook'; initialTab: 'farm' | 'cook' }
  | { kind: 'constellation' }
  | { kind: 'quwan_times' }
  | ActivityPage
  | { kind: 'daily_activity'; initialTab: 'activity' | 'vip' }
  | { kind: 'egg_hatchery' }
  | { kind: 'mailbox' }
  | { kind: 'feedback' }
  | { kind: 'updates' }
  | {
      kind: 'pvp';
      initialMode?: PvpMode;
      initialTab?: PvpLobbyTab;
      autoJoinRoomCode?: string;
      autoCreateFriendTarget?: { quwanId: string; nickname: string };
      autoMirrorSparTarget?: { quwanId: string; nickname: string; rule: TownMirrorSparRule };
    }
  | {
      kind: 'story';
      chapter?: number;
      episodeId?: string;
      replayMode?: boolean;
      initialPhase?: StoryPlayerPhase;
    }
  | { kind: 'island_calendar' }
  | { kind: 's0_catchup' }
  | { kind: 'newyear_nianshou' }
  | { kind: 'trainer_card'; quwanId: string; nickname: string }
  | { kind: 'friends'; visitQuwanId?: string; visitNickname?: string }
  | { kind: 'leaderboard' };

export interface HomeHudProps {
  mapId: MapId;
  mapName: string;
  mapSubtitle: string;
  playerName: string;
  avatarSrc: string;
  trainerId: string;
  pearls: number;
  badgeCount: number;
  stamina: number;
  maxStamina: number;
  trainerCp: number;
  calendar: string;
  eventText: string;
  goBubbleText: string;
  spotlight: boolean;
  blocked: boolean;
  tutorialStep: number;
  guidesSkipped: boolean;
  activeQuest: QuestStepDef | null;
  currentTutDef: { upcomingLabel: string; hint: string };
  dialogueOpen: boolean;
  hideMode: 0 | 1 | 2;
  onCycleHideMode: () => void;
  onlineHereCount: number;
  mpConnected: boolean;
  authUser: boolean;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'offline' | 'conflict';
  onRetrySync: () => void;
  muted: boolean;
  onToggleMute: () => void;
  isFullscreen: boolean;
  mobileFullscreen?: boolean;
  onToggleFullscreen: () => void;
  unlockedSet: Set<string>;
  isFreshBadge: (key: string) => boolean;
  openLockedOrModal: (gate: string, openFn: () => void) => void;
  claimableGoals: number;
  activityScore: number;
  hasClaimableActivityChest: boolean;
  unreadMailCount: number;
  hasDailySummonReady: boolean;
  quwanTimesUnread: boolean;
  incomingFriendCount?: number;
  unreadWorldChatCount?: number;
  newYearNianshouEligible?: boolean;
  onOpenWorldChat?: () => void;
  onOpenModal: (modal: ActiveModal) => void;
  onTravelToMap: (mapId: MapId) => void;
  onGoQuest: () => void;
  onShowToast: (msg: string, durationMs?: number) => void;
}

// Illustration assets only. Progress, visibility and actions belong to the live client.
const illustration = (name: string) => `./assets/v2/overworld/${name}.png`;
const labelArt = './assets/v2/story/story_episode_ticket.png';

function Art({ src, className }: { src: string; className?: string }) {
  return (
    <img
      src={assetUrl(src)}
      className={className}
      draggable={false}
      alt=""
      onError={(event) => applyLocalAssetFallback(event.currentTarget)}
    />
  );
}

type HomeLink = {
  id: string;
  label: string;
  image: string;
  title?: string;
  ariaLabel?: string;
  open: () => void;
  gate?: string;
  badge?: string | number;
};

function Notice({ value }: { value?: string | number }) {
  if (!value) return null;
  return <span className="home-hd-badge tabular" aria-hidden="true">{value}</span>;
}

function Ticket({ children }: { children: React.ReactNode }) {
  return (
    <span className="home-hd-ticket">
      <Art src={labelArt} />
      <span>{children}</span>
    </span>
  );
}

export const HomeHud: React.FC<HomeHudProps> = ({
  mapId, mapName, mapSubtitle, playerName, avatarSrc, trainerId,
  pearls, badgeCount, stamina, maxStamina, trainerCp, calendar, eventText,
  goBubbleText, spotlight, blocked, guidesSkipped,
  tutorialStep,
  activeQuest,
  currentTutDef,
  dialogueOpen,
  hideMode,
  onCycleHideMode,
  onlineHereCount,
  mpConnected,
  authUser,
  syncStatus,
  onRetrySync,
  muted,
  onToggleMute,
  isFullscreen,
  mobileFullscreen = false,
  onToggleFullscreen,
  unlockedSet,
  isFreshBadge,
  openLockedOrModal,
  claimableGoals,
  activityScore,
  hasClaimableActivityChest,
  unreadMailCount,
  hasDailySummonReady,
  quwanTimesUnread,
  incomingFriendCount = 0,
  unreadWorldChatCount = 0,
  newYearNianshouEligible = false,
  onOpenWorldChat,
  onOpenModal,
  onTravelToMap,
  onGoQuest,
  onShowToast,
}) => {
  const [toolboxOpen, setToolboxOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const satchelBtnRef = useRef<HTMLButtonElement | null>(null);

  const isHome = mapId === 'home';
  const early = tutorialStep < 6;
  const showTools = isHome && tutorialStep >= 3;
  const warning = authUser && (syncStatus === 'offline' || syncStatus === 'conflict');
  const hint = tutorialStep === 0
    ? '点小武来一场热身对战，之后再出发去 11 号公路。'
    : currentTutDef.hint;
  const callout = tutorialCallout(tutorialStep, currentTutDef.upcomingLabel);
  const targetParts = activeQuest ? MAPS[activeQuest.targetMap].name.split(' · ') : null;
  const target = targetParts ? targetParts[targetParts.length - 1] : null;
  const destination = tutorialStep === 0 ? '和小武热身' : target ? `去${target}` : '继续冒险';

  const closeToolbox = () => {
    audio.playSfx('uiClose');
    setToolboxOpen(false);
    satchelBtnRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    setToolboxOpen(false);
  }, [mapId, early, showTools, dialogueOpen, blocked]);

  useEffect(() => {
    if (!toolboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeToolbox();
      } else if (['m', 'k', 'p', 'b', 'h'].includes(event.key?.toLowerCase())) {
        setToolboxOpen(false);
      }
    };
    const onPointerDown = ({ target }: PointerEvent) => {
      if (!(target instanceof Node)) return;
      if (drawerRef.current?.contains(target) || satchelBtnRef.current?.contains(target)) return;
      setToolboxOpen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [toolboxOpen]);

  const modal = (value: NonNullable<ActiveModal>) => () => onOpenModal(value);
  const enter = (entry: HomeLink) => {
    setToolboxOpen(false);
    if (entry.gate) openLockedOrModal(entry.gate, entry.open);
    else {
      audio.playSfx('click');
      entry.open();
    }
  };

  const book: HomeLink = {
    id: 'pokedex', label: '图鉴', image: illustration('dock_dex'),
    title: '精灵图鉴 (K)', ariaLabel: '精灵图鉴', gate: 'pokedex', open: modal({ kind: 'pokedex' }),
  };
  const goal: HomeLink = {
    id: 'goal', label: '目标', image: illustration('mini_rank'),
    title: '训练师目标', open: modal({ kind: 'goals' }), badge: claimableGoals,
  };
  const daily: HomeLink = {
    id: 'thermo', label: early ? '福利' : '签到', image: illustration('icon_top_events'),
    title: '每日签到与温度计福利', open: modal({ kind: 'home', tab: 'daily' }),
  };
  const activity: HomeLink = {
    id: 'activity', label: '活跃', image: UI_ICONS.blessingStar,
    title: `每日活跃度（当前 ${activityScore}/100）与荣誉 VIP`,
    open: modal({ kind: 'daily_activity', initialTab: 'activity' }),
    badge: hasClaimableActivityChest ? activityScore : undefined,
  };
  const arena: HomeLink = {
    id: 'pvp', label: '竞技', image: UI_ICONS.challenge,
    title: '趣丸竞技场 · 在线对战', open: modal({ kind: 'pvp' }),
  };
  const friends: HomeLink = {
    id: 'friends', label: '好友', image: illustration('mini_friends'),
    title: '好友列表与小屋串门', open: modal({ kind: 'friends' }),
    badge: incomingFriendCount > 9 ? '9+' : incomingFriendCount,
  };
  const mail: HomeLink = {
    id: 'mailbox', label: unreadMailCount ? '新信' : '邮箱', image: illustration('mini_mail'),
    title: unreadMailCount ? `精灵邮箱（${unreadMailCount} 封未读）` : '精灵邮箱',
    ariaLabel: unreadMailCount ? `精灵信箱，有 ${unreadMailCount} 封未读新信` : '精灵邮箱',
    badge: unreadMailCount > 99 ? '99+' : unreadMailCount, open: modal({ kind: 'mailbox' }),
  };
  const events: HomeLink = {
    id: 'events', label: '活动', image: illustration('icon_top_events'),
    open: modal({ kind: 'activities_hub', initialTab: 'meicaolu' }),
  };
  const newYearNianshou: HomeLink | null =
    newYearNianshouEligible
      ? {
          id: 'newyear_nianshou',
          label: '年兽',
          image: './assets/sprites/nianshou_shiny.png',
          ariaLabel: '2027 元旦限定满配神兽年兽领取',
          badge: '领',
          open: modal({ kind: 'newyear_nianshou' }),
        }
      : null;
  const quickLinks = early
    ? (tutorialStep > 0 ? [goal, daily] : [daily])
    : isHome ? [activity, daily, arena, friends, mail] : [events];
  if (!isHome && (early || unreadMailCount)) quickLinks.push(mail);
  const party: HomeLink = {
    id: 'party', label: '精灵', image: illustration('dock_party'),
    title: '精灵背包 (P)', ariaLabel: '精灵背包', gate: 'bag_sprite', open: modal({ kind: 'party' }),
  };
  const dock: HomeLink[] = [];
  if (unlockedSet.has('bag_sprite')) dock.push(party);
  if ((!isHome || tutorialStep >= 2) && unlockedSet.has('bag_sprite')) {
    dock.push({
      id: 'bag', label: '背包', image: illustration('dock_bag'),
      title: '我的背包 (B)', ariaLabel: '我的背包', open: modal({ kind: 'shop', tab: 'bag' }),
    });
  }
  if ((!isHome || tutorialStep >= 2) && unlockedSet.has('pokedex')) dock.push(book);
  if (unlockedSet.has('shop')) {
    dock.push({
      id: 'shop', label: '商城', image: illustration('dock_shop'),
      title: '道具商城', ariaLabel: '道具商城', gate: 'shop', open: modal({ kind: 'shop', tab: 'shop' }),
    });
  }

  if (unlockedSet.has('costume_person')) {
    dock.push({
      id: 'costume', label: '服装', image: illustration('dock_costume'), gate: 'costume_person',
      ariaLabel: '人物换装', open: modal({ kind: 'shop', tab: 'costume' }),
    });
  }
  if (!isHome && unlockedSet.has('home_workshop')) {
    dock.push({
      id: 'home', label: '小屋', image: illustration('dock_home'), gate: 'home_workshop',
      ariaLabel: '我的小屋', open: () => onTravelToMap('home'),
    });
  }
  const guide: HomeLink = {
    id: 'guide', label: '新手指引', image: illustration('icon_story_scroll'),
    gate: 'guide_scroll', open: modal({ kind: 'guide' }),
  };
  // Keep the restart action directly accessible after skipping the capture tutorial.
  const guideInDock = !isHome && !unlockedSet.has('home_workshop');
  if (guideInDock) dock.unshift(guide);
  if (isHome && early && guidesSkipped) quickLinks.push(guide);
  const charm: HomeLink = {
    id: 'charm', gate: 'charm_board', label: '护符盘', image: UI_ICONS.blessingStar,
    open: modal({ kind: 'home', tab: 'charm' }),
  };
  const townLinks: HomeLink[] = guideInDock ? [] : [guide];
  if (unlockedSet.has('quiz')) townLinks.push({
    id: 'quiz', label: '答题', image: illustration('mini_quiz'), gate: 'quiz', open: modal({ kind: 'quiz' }),
  });
  if (unlockedSet.has('battle_center')) townLinks.push({
    id: 'challenge', label: '对战中心', image: illustration('spot_play'), gate: 'battle_center', open: () => onTravelToMap('battle_center'),
  });
  if (unlockedSet.has('charm_board')) townLinks.push(charm);
  if (unlockedSet.has('zhuangyuan')) townLinks.push({
    id: 'manor', label: '精灵庄园', image: illustration('spot_summon'), gate: 'zhuangyuan',
    badge: hasDailySummonReady ? '新' : undefined, open: () => onTravelToMap('manor'),
  });
  if (newYearNianshou) townLinks.unshift(newYearNianshou);
  if (!early) {
    townLinks.push(activity, daily, goal, friends,
      { id: 'times', label: '趣丸时报', image: illustration('mini_news'), open: modal({ kind: 'quwan_times' }), badge: quwanTimesUnread ? '新' : undefined },
      { id: 'leaderboard', label: '榜单', image: illustration('mini_rank'), open: modal({ kind: 'leaderboard' }) });
    if (!unreadMailCount) townLinks.push(mail);
  }

  const tools: { name: string; entries: HomeLink[] }[] = isHome && toolboxOpen ? [
    {
      name: '伙伴',
      entries: [
        { id: 'iv', gate:'iv_nature', label: '天赋强化', image: './assets/items/iv_stone.png', open: modal({ kind: 'home', tab: 'iv' }) },
        { id: 'nature', gate:'iv_nature', label: '性格培育', image: './assets/items/nature_tonic.png', open: modal({ kind: 'home', tab: 'nature' }) },
        { id: 'effort', label: '努力转盘', image: UI_ICONS.wheel, open: modal({ kind: 'home', tab: 'wheel' }) },
        { id: 'workshop', label: '努力工坊', image: illustration('spot_workshop'), open: modal({ kind: 'ev_allocator' }) },
        ...(unlockedSet.has('charm_board') ? [charm] : []),
        ...(unlockedSet.has('breeding') ? [
          { id: 'breed', label: '孵蛋繁殖', image: './assets/items/egg_gold.png', open: modal({ kind: 'egg_hatchery' }) },
        ] : []),
        { id: 'constellation', label: '星座祝福', image: UI_ICONS.constellation, open: modal({ kind: 'constellation' }) },
        { ...book, label: '精灵图鉴' },
      ],
    },
    {
      name: '日常',
      entries: [
        { ...activity, label: '每日活跃' },
        { ...daily, label: '每日签到', image: UI_ICONS.thermo },
        { id: 'feast', label: '小屋大餐', image: UI_ICONS.feast, open: modal({ kind: 'hunt_3tier', initialKind: 'feast' }) },
        { ...goal, label: '成长目标' },
        { id: 'island_calendar', label: '岛屿日历', image: illustration('mini_daily'), open: modal({ kind: 'island_calendar' }) },
        { id: 'times', label: '趣丸时报', image: illustration('mini_news'), open: modal({ kind: 'quwan_times' }), badge: quwanTimesUnread ? '新' : undefined },
        { id: 'events', label: '精彩活动', image: illustration('icon_top_events'), open: modal({ kind: 'activities_hub', initialTab: 'meicaolu' }) },
        ...(newYearNianshou ? [newYearNianshou] : []),
      ],
    },
    {
      name: '冒险',
      entries: [
        { id: 'story', label: '冒险故事', image: illustration('icon_story_scroll'), open: modal({ kind: 'story' }) },
        { id: 'costume', label: '服装换装', image: illustration('dock_costume'), gate: 'costume_person', open: modal({ kind: 'shop', tab: 'costume' }) },
        { ...arena, label: '竞技场' },
        { id: 'leaderboard', label: '全服榜单', image: UI_ICONS.goal, open: modal({ kind: 'leaderboard' }) },
        { ...mail, label: '精灵邮箱' },
        { ...friends, label: '好友串门' },
        ...(authUser && onOpenWorldChat ? [{
          id: 'world_chat', label: '世界聊天', image: illustration('icon_chat_emote'), open: onOpenWorldChat,
          badge: unreadWorldChatCount > 9 ? '9+' : unreadWorldChatCount,
        }] : []),
      ],
    },
  ] : [];
  const toolboxNotices = [activity.badge, goal.badge, mail.badge, quwanTimesUnread, friends.badge,
    newYearNianshou?.badge,
    authUser && onOpenWorldChat && unreadWorldChatCount].filter(Boolean).length;

  const tile = (entry: HomeLink, variant: 'quick' | 'tool') => (
    <button
      type="button"
      key={entry.id}
      className={variant === 'tool'
        ? 'home-hd-toolbox-item'
        : 'hud-float-icon-btn home-hd-quick-btn'}
      data-home-shortcut={isHome && variant === 'tool' ? entry.id : undefined}
      aria-label={entry.ariaLabel ?? entry.label}
      title={entry.title ?? entry.label}
      aria-description={entry.badge ? `提醒 ${entry.badge}` : undefined}
      onMouseEnter={() => audio.playSfx('uiHover')}
      onClick={() => enter(entry)}
    >
      {variant === 'tool' && <Art src={illustration('sunny_drawer_tile')} className="home-hd-tile-bg" />}
      <Art src={entry.image} className="home-hd-link-art" />
      {variant === 'quick' ? <Ticket>{entry.label}</Ticket> : <span className="home-hd-link-name">{entry.label}</span>}
      <Notice value={entry.badge || (!isHome && entry.gate && isFreshBadge(entry.gate) ? '新' : undefined)} />
    </button>
  );

  const toolboxButton = (
    <button
      ref={satchelBtnRef}
      type="button"
      className="hud-float-icon-btn home-hd-dock-btn"
      aria-label="小屋百宝箱"
      aria-expanded={toolboxOpen}
      aria-controls={toolboxOpen ? 'home-toolbox' : undefined}
      title="小屋百宝箱 · 日常福利与精灵培养"
      onMouseEnter={() => audio.playSfx('uiHover')}
      onClick={() => {
        audio.playSfx(toolboxOpen ? 'uiClose' : 'uiOpen');
        setToolboxOpen(!toolboxOpen);
      }}
    >
      <Art className="home-hd-link-art" src={illustration(toolboxOpen ? 'btn_close_round' : 'icon_top_menu')} />
      <span className="home-hd-link-name">{toolboxOpen ? '收起' : '百宝箱'}</span>
      {!toolboxOpen && <Notice value={toolboxNotices} />}
    </button>
  );
  const tray = (
    <DockTray
      className={`hud-dock-right-content v2-ow-live-tray${isHome ? ' home-hd-tray' : ''}`}
      label={isHome ? '小屋快捷栏' : '冒险功能栏'}
      items={dock.map((entry) => ({
        id: entry.id,
        testId: `v2-ow-dock-${entry.id}`,
        iconPath: entry.image,
        label: entry.label,
        ariaLabel: entry.ariaLabel,
        badge: entry.gate && isFreshBadge(entry.gate)
          ? <span className="flash-new-sticker">新</span> : null,
        onClick: () => enter(entry),
      }))}
    >
      {isHome && !early && toolboxButton}
    </DockTray>
  );

  const questLabel = tutorialStep === 0 || ((early || isHome) && activeQuest?.targetMap !== mapId)
    ? destination : goBubbleText;
  const townNotices = townLinks.filter((link) => link.badge || (link.gate && isFreshBadge(link.gate))).length;
  return (
    <div className="v2-ow-live" data-map={mapId} inert={blocked || dialogueOpen}>
      <ArrivalRibbon name={mapName} subtitle={spotlight ? '' : mapSubtitle.replace(/^\d{4}\s*/, '').trim()}>
        <div className="hud-map-pill home-hd-controls v2-ow-live-controls">
          <button
            type="button"
            className="home-hd-orb"
            aria-label="切换显示模式"
            title={mpConnected ? `同图在线 ${onlineHereCount} 位训练师 · 点击切换视野显示` : '切换视野显示'}
            onClick={() => {
              audio.playSfx('cardSnap');
              onCycleHideMode();
            }}
          >
            <Art src={illustration('sunny_story_badge')} />
            <HandPaintedIcon
              name={hideMode === 0 ? 'eyeAll' : hideMode === 1 ? 'eyeSelf' : 'eyeNone'}
              size={21}
              color="var(--gh-parch-hi)"
            />
            {mpConnected && <Notice value={onlineHereCount} />}
          </button>
          {warning && (
            <button
              type="button"
              className="hud-sync-warn-btn home-hd-sync"
              aria-label={syncStatus === 'conflict' ? '存档保存提醒' : '暂未联网保存'}
              title={syncStatus === 'conflict' ? '冒险进度在另一处有更新，点这里重新保存' : '网络有点波动，点这里重新保存进度'}
              onClick={() => {
                audio.playSfx('click');
                onRetrySync();
              }}
            >
              <HandPaintedIcon name="cloudSync" size={19} color="var(--gh-brass-hi)" />
            </button>
          )}
          <button
            type="button"
            className="home-hd-orb"
            onClick={onToggleMute}
            aria-label={muted ? '开启声音' : '静音'}
            title={muted ? '点击开启音乐与音效' : '点击静音'}
          >
            <Art src={illustration(muted ? 'icon_sound_muted' : 'icon_sound_on')} />
          </button>
        </div>
      </ArrivalRibbon>
      {!dialogueOpen && <>
        <div className="home-hd-controls v2-ow-services">
          <div className="h13-pill-sats home-hd-services">
            {([
              ['updates', '更新公告', 'mini_news'],
              ['feedback', '意见信箱', 'mini_feedback'],
              ['settings', '游戏设置', 'mini_settings'],
            ] as const).map(([kind, label, image]) => (
              <button
                key={kind}
                type="button"
                className="home-hd-service"
                onClick={() => {
                  audio.playSfx('click');
                  onOpenModal({ kind });
                }}
                aria-label={label}
                title={label}
              >
                <Art src={illustration(image)} />
              </button>
            ))}
            {(isFullscreen || mobileFullscreen) && (
              <button
                type="button"
                className="home-hd-service"
                onClick={onToggleFullscreen}
                aria-label={isFullscreen ? '退出全屏' : '全屏游玩'}
                title={isFullscreen ? '退出全屏' : '全屏游玩'}
              >
                <HandPaintedIcon name={isFullscreen ? 'fullscreenExit' : 'fullscreenEnter'} size={23} color="var(--gh-parch-ink)" />
              </button>
            )}
          </div>
        </div>
        <div className="v2-ow-top-left">
          <div className="hud-avatar-wrap v2-ow-identity">
            <TrainerBar playerName={playerName} avatarSrc={avatarSrc} pearls={pearls} badgeCount={badgeCount}
              onOpen={() => {
                audio.playSfx('click');
                onOpenModal({ kind: 'trainer_card', quwanId: trainerId, nickname: playerName });
              }} />
            {!isHome && (
              <button type="button" className="h13-cp-ribbon v2-ow-energy" title={calendar}
                onClick={() => onOpenModal({ kind: 'daily_activity', initialTab: 'vip' })}>
                <Art src={labelArt} className="home-hd-plate" />
                <span className="hud-stamina-strip v2-ow-energy-strip">
                  <span className="h13-stamina-row">行动力 {stamina}/{maxStamina}</span>
                </span>
                战斗力 {trainerCp.toLocaleString()}
              </button>
            )}
          </div>
          <div className="v2-ow-quest-row">
            <div className="hud-go-cluster v2-ow-live-quest">
              <QuestPill onClick={onGoQuest} label={`继续主线冒险，${questLabel}`}>
                <span className={!early && !isHome ? 'hud-xiaowu-bubble v2-ow-live-target' : undefined}>
                  {questLabel}
                </span>
              </QuestPill>
            </div>
            <div className={early ? 'hud-upcoming-box v2-ow-live-hint' : undefined}>
              <StoryBadge hint={early ? `${callout.heading} · ${callout.title}` : undefined}
                onClick={() => {
                  audio.playSfx('click');
                  if (early) onShowToast(guidesSkipped ? hint : `${callout.heading} · ${callout.title}  ${hint}`, 3600);
                  else onOpenModal({ kind: 'story' });
                }} />
            </div>
          </div>
        </div>

        <div className="hud-top-right-icons home-hd-quick v2-ow-live-links" aria-label={isHome ? '小屋常用入口' : '冒险常用入口'}>
          {quickLinks.map((entry) => tile(entry, 'quick'))}
          {!isHome && townLinks.length > 0 && (
            <button type="button" ref={satchelBtnRef} className="hud-float-icon-btn home-hd-quick-btn"
              aria-label="冒险菜单" aria-expanded={toolboxOpen} aria-controls={toolboxOpen ? 'world-menu' : undefined}
              onClick={() => setToolboxOpen(!toolboxOpen)}>
              <Art src={illustration(toolboxOpen ? 'btn_close_round' : 'icon_top_menu')} className="home-hd-link-art" />
              <Ticket>菜单</Ticket>
              {!toolboxOpen && <Notice value={townNotices} />}
            </button>
          )}
        </div>

        {!isHome && toolboxOpen && (
          <div ref={drawerRef} id="world-menu" className="hud-daily-links v2-ow-live-menu" role="region" aria-label="冒险菜单">
            <div className="home-hd-drawer-skin" aria-hidden="true">
              <Art src={illustration('sunny_drawer_top')} />
              <Art src={illustration('sunny_drawer_mid')} />
              <Art src={illustration('sunny_drawer_bot')} />
            </div>
            <div className="home-hd-toolbox-title">冒险菜单</div>
            {townLinks.map((link) => tile(link, 'tool'))}
            {!early && <div className="hud-event-ticker">{eventText}</div>}
          </div>
        )}

        {(!isHome || unlockedSet.has('world_map')) && (
          <WorldCompass locked={!unlockedSet.has('world_map')}
            onClick={() => openLockedOrModal('world_map', modal({ kind: 'world_map' }))}>
            {isFreshBadge('world_map') && <span className="flash-new-sticker">新</span>}
          </WorldCompass>
        )}

        {isHome && !early && unlockedSet.has('zhuangyuan') && (
          <button
            type="button"
            className="hud-float-icon-btn h13-room-manor-btn home-hd-manor-btn"
            onMouseEnter={() => audio.playSfx('uiHover')}
            onClick={() => openLockedOrModal('zhuangyuan', () => onTravelToMap('manor'))}
            aria-label="前往精灵庄园（每日召唤）"
            title="前往精灵庄园（召唤阵 / 果园 / 烹饪）"
          >
            <Art src={illustration('spot_summon')} className="home-hd-link-art" />
            <Ticket>庄园</Ticket>
            <Notice value={hasDailySummonReady || isFreshBadge('zhuangyuan') ? '新' : undefined} />
          </button>
        )}

        {dock.length > 0 && (early && showTools ? (
          <div className="home-hd-first-badge v2-ow-early-tray">
            {tray}
            {toolboxButton}
          </div>
        ) : tray)}

        {showTools && toolboxOpen && (
          <div
            id="home-toolbox"
            ref={drawerRef}
            className="home-hd-toolbox-drawer"
            role="region"
            aria-label="小屋百宝箱"
          >
            <div className="home-hd-drawer-skin" aria-hidden="true">
              <Art src={illustration('sunny_drawer_top')} />
              <Art src={illustration('sunny_drawer_mid')} />
              <Art src={illustration('sunny_drawer_bot')} />
            </div>
            <div className="home-hd-toolbox-title">小屋百宝箱</div>
            <button
              type="button"
              className="home-hd-toolbox-close"
              onClick={closeToolbox}
              aria-label="收起百宝箱"
            >
              <Art src={illustration('btn_close_round')} />
            </button>
            {tools.map(({ name, entries }) => (
              <div key={name} className="home-hd-toolbox-group" role="group" aria-label={name}>
                <span className="home-hd-group-name">{name}</span>
                {entries.map((entry) => tile(entry, 'tool'))}
              </div>
            ))}
          </div>
        )}
      </>}
    </div>
  );
};
