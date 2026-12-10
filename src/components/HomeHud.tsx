import React, { useEffect, useRef, useState } from 'react';
import type { HuntKind, MapId, QuestStepDef } from '../data/types.ts';
import type { PvpMode } from '../../shared/protocol.ts';
import type { PvpLobbyTab } from '../features/pvp/PvpArenaModal.tsx';
import type { StoryPlayerPhase } from '../features/story/StoryEpisodePlayer.tsx';
import { audio } from '../engine/audio.ts';
import { assetUrl } from '../utils/assetUrl.ts';
import { MailAlertEnvelopeButton, UI_ICONS } from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import type { HomeWorkshopTab } from './HomeWorkshopModal.tsx';
import type { ShopAndCostumeTab } from './ShopAndCostumeModal.tsx';
import type { BattleCenterMode } from './BattleCenterModal.tsx';
import type { ActivityHubTab } from './V3DailyModals.tsx';

export type ActiveModal =
  | null
  | { kind: 'world_map' }
  | { kind: 'party'; initialSelectedUid?: string; initialTab?: 'info' | 'stats' | 'skills' | 'items' }
  | { kind: 'pokedex'; tab?: 'wiki' | 'archive' | 'helper' }
  | { kind: 'home'; tab: HomeWorkshopTab }
  | { kind: 'shop'; tab: ShopAndCostumeTab }
  | { kind: 'battle_center'; mode: BattleCenterMode }
  | { kind: 'quiz' }
  | { kind: 'heal_machine' }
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
  | { kind: 'activities_hub'; initialTab: ActivityHubTab }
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
  | { kind: 'trainer_card'; quwanId: string; nickname: string }
  | { kind: 'friends'; visitQuwanId?: string; visitNickname?: string }
  | { kind: 'leaderboard' };

export interface HomeHudProps {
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
  onOpenWorldChat?: () => void;
  onOpenModal: (modal: ActiveModal) => void;
  onTravelToMap: (mapId: MapId) => void;
  onGoQuest: () => void;
  onShowToast: (msg: string, durationMs?: number) => void;
}

export const HomeHud: React.FC<HomeHudProps> = ({
  tutorialStep,
  activeQuest,
  currentTutDef,
  dialogueOpen,
  hideMode,
  onCycleHideMode,
  onlineHereCount: _onlineHereCount,
  mpConnected,
  authUser,
  syncStatus,
  onRetrySync,
  muted,
  onToggleMute,
  isFullscreen,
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
  onOpenWorldChat,
  onOpenModal,
  onTravelToMap,
  onGoQuest,
  onShowToast,
}) => {
  const [toolboxOpen, setToolboxOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const satchelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (tutorialStep < 6 || dialogueOpen) {
      setToolboxOpen(false);
    }
  }, [tutorialStep, dialogueOpen]);

  useEffect(() => {
    if (!toolboxOpen) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        audio.playSfx('uiClose');
        setToolboxOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (drawerRef.current?.contains(target) || satchelBtnRef.current?.contains(target)) return;
      audio.playSfx('uiClose');
      setToolboxOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [toolboxOpen]);

  const toolboxBadgeCount =
    (hasClaimableActivityChest ? 1 : 0) +
    (claimableGoals > 0 ? 1 : 0) +
    (unreadMailCount > 0 ? 1 : 0) +
    (quwanTimesUnread ? 1 : 0) +
    (incomingFriendCount > 0 ? 1 : 0) +
    (unreadWorldChatCount > 0 ? 1 : 0);

  const openFromToolbox = (fn: () => void) => {
    audio.playSfx('cardSnap');
    setToolboxOpen(false);
    fn();
  };

  return (
    <>
      {/* SHARED TOP-CENTER: Cedar-Wood & Brass Place Pill + Hand-Painted Satellites */}
      <div className="hud-map-center">
        <div className="h13-map-row">
          <div className="hud-map-pill home-hd-map-pill">
            <button
              type="button"
              className="hud-circle-btn home-hd-circle-btn"
              onClick={() => {
                audio.playSfx('cardSnap');
                onCycleHideMode();
              }}
              aria-label="切换显示模式"
              title={
                mpConnected
                  ? '当前小屋为私密空间 · 点击切换视野显示'
                  : '切换视野显示'
              }
            >
              <HandPaintedIcon
                name={hideMode === 0 ? 'eyeAll' : hideMode === 1 ? 'eyeSelf' : 'eyeNone'}
                size={14}
              />
            </button>

            <span className="h13-map-name home-hd-map-name" title="我的小屋">
              小屋
            </span>

            {authUser && (syncStatus === 'offline' || syncStatus === 'conflict') && (
              <button
                type="button"
                className="hud-sync-warn-btn"
                onClick={() => {
                  audio.playSfx('click');
                  onRetrySync();
                }}
                aria-label={syncStatus === 'conflict' ? '存档保存提醒' : '暂未联网保存'}
                title={
                  syncStatus === 'conflict'
                    ? '冒险进度在另一处有更新，点这里重新保存'
                    : '网络有点波动，点这里重新保存进度'
                }
              >
                <HandPaintedIcon name="cloudSync" size={13} color="#FCD34D" />
              </button>
            )}

            <button
              type="button"
              className="hud-circle-btn home-hd-circle-btn"
              onClick={onToggleMute}
              aria-label={muted ? '开启声音' : '静音'}
              title={muted ? '点击开启音乐与音效' : '点击静音'}
            >
              <HandPaintedIcon
                name={muted ? 'soundOff' : 'soundOn'}
                size={14}
                color={muted ? '#475569' : '#1E0B03'}
              />
            </button>
          </div>

          <div className="h13-pill-sats">
            <button
              type="button"
              className="h13-pill-sat home-hd-pill-sat home-hd-pill-sat--updates"
              onClick={() => {
                audio.playSfx('click');
                onOpenModal({ kind: 'updates' });
              }}
              aria-label="更新公告"
              title="更新公告 · 查看最新冒险资讯"
            >
              <HandPaintedIcon name="megaphone" size={16} color="#FFFDF2" />
            </button>
            <button
              type="button"
              className="h13-pill-sat home-hd-pill-sat home-hd-pill-sat--feedback"
              onClick={() => {
                audio.playSfx('click');
                onOpenModal({ kind: 'feedback' });
              }}
              aria-label="意见信箱"
              title="意见信箱 · 写建议/报问题"
            >
              <HandPaintedIcon name="feedbackQuill" size={16} color="#FFFDF2" />
            </button>
            <button
              type="button"
              className="h13-pill-sat is-gear"
              onClick={() => {
                audio.playSfx('click');
                onOpenModal({ kind: 'settings' });
              }}
              aria-label="游戏设置"
              title="游戏设置"
            >
              <img src={assetUrl(UI_ICONS.gearBronze)} alt="设置" draggable={false} />
            </button>
            {isFullscreen && (
              <button
                type="button"
                className="h13-pill-sat home-hd-pill-sat"
                onClick={onToggleFullscreen}
                aria-label="退出全屏"
                title="退出全屏"
              >
                <HandPaintedIcon name="fullscreenExit" size={14} color="#FFFDF2" />
              </button>
            )}
          </div>
        </div>
      </div>

      {tutorialStep < 6 ? (
        <>
          {/* FTUE Home: 100% compliant with verify-ftue-bbox.mjs */}
          {!dialogueOpen && (
            <button
              type="button"
              className="hud-upcoming-box is-room"
              onClick={() => {
                audio.playSfx('click');
                onShowToast(currentTutDef.hint, 3600);
              }}
              title={currentTutDef.hint}
            >
              <div
                style={{
                  fontSize: 11.5,
                  fontWeight: 800,
                  color: '#F2D28B',
                  lineHeight: 1.2,
                  letterSpacing: '0.06em',
                }}
              >
                即将开启
              </div>
              <div className="hud-upcoming-divider" aria-hidden="true" />
              <div
                style={{
                  fontSize: 12.5,
                  fontWeight: 900,
                  color: '#38BDF8',
                  lineHeight: 1.25,
                  textShadow: '0 0 8px rgba(56, 189, 248, 0.55), 0 1px 0 rgba(0, 0, 0, 0.85)',
                  whiteSpace: 'nowrap',
                }}
              >
                {currentTutDef.upcomingLabel}
              </div>
              <img
                src={assetUrl(UI_ICONS.heli)}
                alt=""
                width={26}
                height={26}
                draggable={false}
                className="hud-upcoming-heli"
              />
            </button>
          )}

          <div className="hud-top-right-icons">
            {tutorialStep >= 1 && (
              <button
                type="button"
                className="hud-float-icon-btn"
                onClick={() => {
                  audio.playSfx('click');
                  onOpenModal({ kind: 'goals' });
                }}
                title="训练师目标"
              >
                {claimableGoals > 0 && (
                  <span className="flash-new-sticker tabular">{claimableGoals}</span>
                )}
                <img src={assetUrl(UI_ICONS.goal)} alt="目标" draggable={false} />
                <span className="flash-icon-label">目标</span>
              </button>
            )}
            <button
              type="button"
              className="hud-float-icon-btn"
              onClick={() => {
                audio.playSfx('click');
                onOpenModal({ kind: 'home', tab: 'daily' });
              }}
              title="每日签到与温度计福利"
            >
              <img src={assetUrl(UI_ICONS.signin)} alt="福利" draggable={false} />
              <span className="flash-icon-label">福利</span>
            </button>
          </div>

          {!dialogueOpen && unlockedSet.has('bag_sprite') && (
            <button
              type="button"
              className="hud-float-icon-btn h13-room-manor-btn home-hd-manor-btn"
              onClick={() => openLockedOrModal('bag_sprite', () => onOpenModal({ kind: 'party' }))}
              title="精灵背包 (P)"
              aria-label="精灵背包"
            >
              {isFreshBadge('bag_sprite') && <span className="flash-new-sticker">NEW</span>}
              <img src={assetUrl(UI_ICONS.party)} alt="精灵" draggable={false} />
              <span className="flash-icon-label">精灵</span>
            </button>
          )}

          {!dialogueOpen && (
            <div className="hud-go-cluster is-room">
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <img
                  src={assetUrl('./assets/npcs/xiaowu.png')}
                  alt="小武"
                  draggable={false}
                  className="h13-xiaowu-bust"
                />
                <button
                  type="button"
                  className="go-quest-arrow"
                  onClick={onGoQuest}
                  title={activeQuest ? activeQuest.objective : '继续主线冒险'}
                >
                  <span>GO 剧情</span>
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Post-FTUE Top-Right High-Frequency Quick Dock (Feedback #37-4: surface daily/social/PVP out of deep toolbox!) */}
          {!dialogueOpen && (
            <div className="home-hd-tr-quick" aria-label="小屋常用入口">
              <button
                type="button"
                className="hud-float-icon-btn home-hd-quick-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => {
                  audio.playSfx('click');
                  onOpenModal({ kind: 'daily_activity', initialTab: 'activity' });
                }}
                title={`每日活跃度（当前 ${activityScore}/100）与荣誉 VIP`}
              >
                {hasClaimableActivityChest && (
                  <span className="flash-new-sticker tabular">{activityScore}</span>
                )}
                <img src={assetUrl(UI_ICONS.blessingStar)} alt="活跃" draggable={false} />
                <span className="flash-icon-label">活跃</span>
              </button>
              <button
                type="button"
                className="hud-float-icon-btn home-hd-quick-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => {
                  audio.playSfx('click');
                  onOpenModal({ kind: 'home', tab: 'daily' });
                }}
                title="温度计每日签到与福利"
              >
                <img src={assetUrl(UI_ICONS.signin)} alt="签到" draggable={false} />
                <span className="flash-icon-label">签到</span>
              </button>
              <button
                type="button"
                className="hud-float-icon-btn home-hd-quick-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => {
                  audio.playSfx('click');
                  onOpenModal({ kind: 'pvp' });
                }}
                title="趣丸竞技场 · 在线对战"
              >
                <img src={assetUrl(UI_ICONS.challenge)} alt="竞技" draggable={false} />
                <span className="flash-icon-label">竞技</span>
              </button>
              <button
                type="button"
                className="hud-float-icon-btn home-hd-quick-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => {
                  audio.playSfx('click');
                  onOpenModal({ kind: 'friends' });
                }}
                title="好友列表与小屋串门"
              >
                {incomingFriendCount > 0 && (
                  <span className="flash-new-sticker tabular">
                    {incomingFriendCount > 9 ? '9+' : incomingFriendCount}
                  </span>
                )}
                <img src={assetUrl(UI_ICONS.home)} alt="好友" draggable={false} />
                <span className="flash-icon-label">好友</span>
              </button>
              <button
                type="button"
                className="hud-float-icon-btn home-hd-quick-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => {
                  audio.playSfx('click');
                  onOpenModal({ kind: 'mailbox' });
                }}
                title={unreadMailCount > 0 ? `精灵邮箱（${unreadMailCount} 封未读）` : '精灵邮箱'}
              >
                {unreadMailCount > 0 && (
                  <span className="flash-new-sticker tabular">
                    {unreadMailCount > 99 ? '99+' : unreadMailCount}
                  </span>
                )}
                <img src={assetUrl(UI_ICONS.mailbox)} alt="邮箱" draggable={false} />
                <span className="flash-icon-label">邮箱</span>
              </button>
            </div>
          )}

          {/* Post-FTUE Consolidated Home HUD */}
          {!dialogueOpen && unreadMailCount > 0 && (
            <MailAlertEnvelopeButton
              unreadCount={unreadMailCount}
              placement="home"
              onClick={() => {
                audio.playSfx('click');
                onOpenModal({ kind: 'mailbox' });
              }}
            />
          )}
          {!dialogueOpen && unlockedSet.has('zhuangyuan') && (
            <button
              type="button"
              className="hud-float-icon-btn h13-room-manor-btn home-hd-manor-btn"
              onMouseEnter={() => audio.playSfx('uiHover')}
              onClick={() => openLockedOrModal('zhuangyuan', () => onTravelToMap('manor'))}
              aria-label="前往精灵庄园（每日召唤）"
              title="前往精灵庄园（召唤阵 / 果园 / 烹饪）"
            >
              {(isFreshBadge('zhuangyuan') || hasDailySummonReady) && (
                <span className="flash-new-sticker">NEW</span>
              )}
              <img src={assetUrl(UI_ICONS.manor)} alt="庄园" draggable={false} />
              <span className="flash-icon-label">庄园</span>
            </button>
          )}

          {!dialogueOpen && (
            <div className="h13-room-br home-hd-br-tray" aria-label="小屋快捷栏">
              <button
                type="button"
                className="hud-float-icon-btn home-hd-dock-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => openLockedOrModal('world_map', () => onOpenModal({ kind: 'world_map' }))}
                aria-label="打开大地图"
                title="打开大地图 (M)"
              >
                <img src={assetUrl(UI_ICONS.compass)} alt="地图" draggable={false} />
                <span className="flash-icon-label">地图</span>
              </button>
              <button
                type="button"
                className="hud-float-icon-btn home-hd-dock-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => {
                  audio.playSfx('click');
                  onOpenModal({ kind: 'shop', tab: 'bag' });
                }}
                aria-label="我的背包"
                title="我的背包 (B)"
              >
                <img src={assetUrl(UI_ICONS.bag)} alt="背包" draggable={false} />
                <span className="flash-icon-label">背包</span>
              </button>
              <button
                type="button"
                className="hud-float-icon-btn home-hd-dock-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => openLockedOrModal('bag_sprite', () => onOpenModal({ kind: 'party' }))}
                aria-label="精灵背包"
                title="精灵背包 (P)"
              >
                <img src={assetUrl(UI_ICONS.party)} alt="精灵" draggable={false} />
                <span className="flash-icon-label">精灵</span>
              </button>
              <button
                type="button"
                className="hud-float-icon-btn home-hd-dock-btn"
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => openLockedOrModal('shop', () => onOpenModal({ kind: 'shop', tab: 'shop' }))}
                aria-label="道具商城"
                title="道具商城"
              >
                <span className="h13-shop-tag" aria-hidden="true">SHOP</span>
                <img src={assetUrl(UI_ICONS.shop)} alt="商城" draggable={false} />
                <span className="flash-icon-label">商城</span>
              </button>

              <span className="home-hd-br-divider" aria-hidden="true" />

              <button
                ref={satchelBtnRef}
                type="button"
                className={`hud-float-icon-btn home-hd-satchel-btn${toolboxOpen ? ' is-open' : ''}`}
                onMouseEnter={() => audio.playSfx('uiHover')}
                onClick={() => {
                  setToolboxOpen((prev) => {
                    const next = !prev;
                    audio.playSfx(next ? 'uiOpen' : 'uiClose');
                    return next;
                  });
                }}
                aria-label="小屋百宝箱"
                aria-expanded={toolboxOpen}
                title="小屋百宝箱 · 日常福利与精灵培养"
              >
                {toolboxBadgeCount > 0 && (
                  <span className="flash-new-sticker tabular">{toolboxBadgeCount}</span>
                )}
                <img src={assetUrl(UI_ICONS.decoBlocks)} alt="百宝箱" draggable={false} />
                <span className="flash-icon-label">百宝箱</span>
              </button>
            </div>
          )}

          {/* Collapsible 小屋百宝箱 Cedar-Wood Spring Popover Drawer */}
          {!dialogueOpen && toolboxOpen && (
            <div
              ref={drawerRef}
              className="home-hd-toolbox-drawer"
              role="region"
              aria-label="小屋百宝箱"
            >
              <span className="home-hd-rivet home-hd-rivet--tl" aria-hidden="true" />
              <span className="home-hd-rivet home-hd-rivet--tr" aria-hidden="true" />
              <span className="home-hd-rivet home-hd-rivet--bl" aria-hidden="true" />
              <span className="home-hd-rivet home-hd-rivet--br" aria-hidden="true" />

              <div className="home-hd-toolbox-header">
                <span className="home-hd-toolbox-title">
                  <HandPaintedIcon name="drawerHome" size={17} />
                  <span>小屋百宝箱</span>
                </span>
                <button
                  type="button"
                  className="home-hd-toolbox-close"
                  onClick={() => {
                    audio.playSfx('uiClose');
                    setToolboxOpen(false);
                  }}
                  aria-label="收起百宝箱"
                >
                  <HandPaintedIcon name="close" size={12} color="#1E0B03" />
                </button>
              </div>

              <div className="home-hd-toolbox-group">
                <div className="home-hd-toolbox-group-label">精灵培养</div>
                <div className="home-hd-toolbox-grid">
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="iv"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'home', tab: 'iv' }))}
                  >
                    <img src={assetUrl(UI_ICONS.ivHeart)} alt="" draggable={false} />
                    <span>天赋强化</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="nature"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'home', tab: 'nature' }))}
                  >
                    <img src={assetUrl(UI_ICONS.natureHeart)} alt="" draggable={false} />
                    <span>性格培育</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="effort"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'home', tab: 'wheel' }))}
                  >
                    <img src={assetUrl(UI_ICONS.wheel)} alt="" draggable={false} />
                    <span>努力转盘</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="workshop"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'ev_allocator' }))}
                  >
                    <img src={assetUrl(UI_ICONS.decoBlocks)} alt="" draggable={false} />
                    <span>努力工坊</span>
                  </button>
                  {unlockedSet.has('breeding') && (
                    <button
                      type="button"
                      className="home-hd-toolbox-item"
                      data-home-shortcut="breed"
                      onMouseEnter={() => audio.playSfx('uiHover')}
                      onClick={() => openFromToolbox(() => onOpenModal({ kind: 'egg_hatchery' }))}
                    >
                      <img src={assetUrl(UI_ICONS.egg)} alt="" draggable={false} />
                      <span>孵蛋繁殖</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="pvp"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'pvp' }))}
                  >
                    <img src={assetUrl(UI_ICONS.challenge)} alt="" draggable={false} />
                    <span>竞技场</span>
                    <span className="home-hd-toolbox-badge">NEW</span>
                  </button>
                </div>
              </div>

              <div className="home-hd-toolbox-group">
                <div className="home-hd-toolbox-group-label">日常福利</div>
                <div className="home-hd-toolbox-grid">
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="activity"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() =>
                      openFromToolbox(() => onOpenModal({ kind: 'daily_activity', initialTab: 'activity' }))
                    }
                  >
                    <img src={assetUrl(UI_ICONS.blessingStar)} alt="" draggable={false} />
                    <span>每日活跃</span>
                    {hasClaimableActivityChest && (
                      <span className="home-hd-toolbox-badge tabular">{activityScore}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="thermo"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'home', tab: 'daily' }))}
                  >
                    <img src={assetUrl(UI_ICONS.thermo)} alt="" draggable={false} />
                    <span>温度计签到</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="feast"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() =>
                      openFromToolbox(() => onOpenModal({ kind: 'hunt_3tier', initialKind: 'feast' }))
                    }
                  >
                    <img src={assetUrl(UI_ICONS.feast)} alt="" draggable={false} />
                    <span>小屋大餐</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="constellation"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'constellation' }))}
                  >
                    <img src={assetUrl(UI_ICONS.constellation)} alt="" draggable={false} />
                    <span>星座祝福</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="mailbox"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'mailbox' }))}
                  >
                    <img src={assetUrl(UI_ICONS.mailbox)} alt="" draggable={false} />
                    <span>精灵邮箱</span>
                    {unreadMailCount > 0 && (
                      <span className="home-hd-toolbox-badge tabular">{unreadMailCount}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="island_calendar"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'island_calendar' }))}
                  >
                    <img src={assetUrl(UI_ICONS.signin)} alt="" draggable={false} />
                    <span>岛屿日历</span>
                  </button>
                </div>
              </div>

              <div className="home-hd-toolbox-group">
                <div className="home-hd-toolbox-group-label">社交与图鉴</div>
                <div className="home-hd-toolbox-grid">
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="friends"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'friends' }))}
                  >
                    <img src={assetUrl(UI_ICONS.home)} alt="" draggable={false} />
                    <span>好友串门</span>
                    {incomingFriendCount > 0 && (
                      <span className="home-hd-toolbox-badge tabular">{incomingFriendCount}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="leaderboard"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'leaderboard' }))}
                  >
                    <img src={assetUrl(UI_ICONS.blessingStar)} alt="" draggable={false} />
                    <span>全服榜单</span>
                  </button>
                  {authUser && onOpenWorldChat && (
                    <button
                      type="button"
                      className="home-hd-toolbox-item"
                      data-home-shortcut="world_chat"
                      onMouseEnter={() => audio.playSfx('uiHover')}
                      onClick={() => openFromToolbox(onOpenWorldChat)}
                    >
                      <img src={assetUrl(UI_ICONS.chatSmile)} alt="" draggable={false} />
                      <span>世界聊天</span>
                      {unreadWorldChatCount > 0 && (
                        <span className="home-hd-toolbox-badge tabular">
                          {unreadWorldChatCount > 9 ? '9+' : unreadWorldChatCount}
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="story"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'story' }))}
                  >
                    <img src={assetUrl(UI_ICONS.guide)} alt="" draggable={false} />
                    <span>冒险故事</span>
                    <span className="home-hd-toolbox-badge">NEW</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="goal"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'goals' }))}
                  >
                    <img src={assetUrl(UI_ICONS.goal)} alt="" draggable={false} />
                    <span>训练师目标</span>
                    {claimableGoals > 0 && (
                      <span className="home-hd-toolbox-badge tabular">{claimableGoals}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="pokedex"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() =>
                      openFromToolbox(() =>
                        openLockedOrModal('pokedex', () => onOpenModal({ kind: 'pokedex' })),
                      )
                    }
                  >
                    <img src={assetUrl(UI_ICONS.pokedex)} alt="" draggable={false} />
                    <span>精灵图鉴</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="costume"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() =>
                      openFromToolbox(() =>
                        openLockedOrModal('costume_person', () =>
                          onOpenModal({ kind: 'shop', tab: 'costume' }),
                        ),
                      )
                    }
                  >
                    <img src={assetUrl(UI_ICONS.costume)} alt="" draggable={false} />
                    <span>服装换装</span>
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="times"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() => openFromToolbox(() => onOpenModal({ kind: 'quwan_times' }))}
                  >
                    <img src={assetUrl(UI_ICONS.times)} alt="" draggable={false} />
                    <span>趣丸时报</span>
                    {quwanTimesUnread && <span className="home-hd-toolbox-badge">NEW</span>}
                  </button>
                  <button
                    type="button"
                    className="home-hd-toolbox-item"
                    data-home-shortcut="events"
                    onMouseEnter={() => audio.playSfx('uiHover')}
                    onClick={() =>
                      openFromToolbox(() =>
                        onOpenModal({ kind: 'activities_hub', initialTab: 'meicaolu' }),
                      )
                    }
                  >
                    <img src={assetUrl(UI_ICONS.challenge)} alt="" draggable={false} />
                    <span>精彩活动</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
};
