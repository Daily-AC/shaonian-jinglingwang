/**
 * Clean-Room V2 3.1 Overworld & Home Bedroom Live Stage + Permanent HUD (`world_hud`, `home_hud`).
 *
 * Honors the iconic 2014 《少年精灵王》 HUD silhouette (`world_03_town_hud_201402_234780.png` &
 * `world_10_home_bedroom_clean_1120p_234774.png`) in our bright sunlit shonen art language:
 *   - 82%+ unobstructed sunlit town / bedroom vista powered by PixiJS v8 (`overworldStage.ts`)
 *   - Top-Left: Winged Trainer Avatar Crest (`hud_avatar_bar.png`) + collapsible 1-line quest ribbon
 *   - Top-Center: Curved Location Scroll (`sunny_name_ribbon.png`, click to open World Map)
 *   - Top-Right: Strict progressive disclosure (just Daily + More drawer — zero 12-icon spam!)
 *   - Bottom-Left: Compact 3-Slice Chat & Quick-Emote Pill (pops live PixiJS bubble over hero!)
 *   - Bottom-Center-Left: Iconic Circular `世界地图` Nautical Compass (`hud_world_compass.png`)
 *   - Bottom-Right: Winged Sunlit Dock (`hud_dock_rail.png`) adapting seamlessly between
 *     World Mode (`精灵/背包/小屋/图鉴/装扮/商城`) and Home Mode (`出门/治疗/工坊/精灵/签到`)
 *   - Zero-flash Load-Before-Switch portal transitions + Tier-3 idle World Map prefetch
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MapId, NpcDef, PortalDef } from '../../data/types.ts';
import { MAIN_QUESTS, MAPS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import {
  getV2QualityState,
  subscribeV2Quality,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import { scheduleIdleWorldPrefetch } from '../runtime/scenePrewarmer.ts';
import {
  mountOverworldStage,
  type OverworldSpotInteraction,
  type OverworldStageController,
  type WildOverworldEncounter,
} from './overworldStage.ts';
import './OverworldV2.css';

export interface OverworldV2Props {
  mapId: MapId;
  playerName: string;
  playerGender: 'boy' | 'girl';
  followSpeciesId: string;
  pearls: number;
  badgeCount: number;
  onMapChange: (nextMapId: MapId) => void;
  onOpenWorldMap: () => void;
  onStartWildBattle: (enc: WildOverworldEncounter) => void;
  onOpenEvWorkshop: () => void;
  onGainPearls?: (amount: number) => void;
  onExitToHub: () => void;
  onStageReady?: (info: { backend: V2RendererBackend }) => void;
}

interface DockItemSpec {
  readonly id: string;
  readonly label: string;
  readonly iconPath: string;
  /** Wrap non-circular icon inside circular gold medallion ring to match siblings */
  readonly ringed?: boolean;
  readonly testId: string;
  readonly onClick: () => void;
}

const QUICK_CHEERS: readonly string[] = [
  '向着王者之战出发！',
  '伙伴状态满满！',
  '今天运气超棒！',
  '一起来冒险吧！',
] as const;

export const OverworldV2: React.FC<OverworldV2Props> = ({
  mapId,
  playerName,
  playerGender,
  followSpeciesId,
  pearls,
  badgeCount,
  onMapChange,
  onOpenWorldMap,
  onStartWildBattle,
  onOpenEvWorkshop,
  onGainPearls,
  onExitToHub,
  onStageReady,
}) => {
  const isHome = mapId === 'home';
  const mapDef = MAPS[mapId] ?? MAPS.home;

  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const stageCtrlRef = useRef<OverworldStageController | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastOutdoorMapRef = useRef<MapId>(mapId === 'home' ? 'route11' : mapId);

  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [stageReady, setStageReady] = useState(false);
  const [questCollapsed, setQuestCollapsed] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [cheerIdx, setCheerIdx] = useState(0);
  const [claimedEggs, setClaimedEggs] = useState<ReadonlySet<string>>(() => new Set());
  const [dailyClaimed, setDailyClaimed] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => subscribeV2Quality(setQuality), []);

  useEffect(() => {
    if (mapId !== 'home') {
      lastOutdoorMapRef.current = mapId;
    }
  }, [mapId]);

  const showToast = useCallback((msg: string, durationMs = 3400) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Gentle BGM matching current scene (idempotent)
  useEffect(() => {
    try {
      audio.playBgm(mapDef.musicTrack, 0.45);
    } catch {
      // Ignore autoplay restriction
    }
  }, [mapDef.musicTrack]);

  // Tier 3 Idle Background Prefetch: warms World Map + adjacent portals silently
  useEffect(() => {
    return scheduleIdleWorldPrefetch(mapId, playerGender);
  }, [mapId, playerGender]);

  // ESC closes expanded More drawer first, else returns to V2 Hub
  useV2EscapeHatch(
    'v2-ow-more-esc',
    moreOpen,
    () => setMoreOpen(false),
    55,
  );
  useV2EscapeHatch(
    'v2-ow-exit-esc',
    !moreOpen,
    onExitToHub,
    36,
  );

  // Latest callbacks in refs so PixiJS stage doesn't remount unnecessarily
  const callbacksRef = useRef({
    onMapChange,
    onStartWildBattle,
    onOpenEvWorkshop,
    onGainPearls,
    showToast,
    claimedEggs,
  });
  callbacksRef.current = {
    onMapChange,
    onStartWildBattle,
    onOpenEvWorkshop,
    onGainPearls,
    showToast,
    claimedEggs,
  };

  // Mount live PixiJS Overworld Stage once per gender/player identity
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;
    let cancelled = false;

    void mountOverworldStage({
      hostEl: host,
      initialMapId: mapId,
      playerGender,
      playerName,
      followSpeciesId,
      quality: getV2QualityState(),
      onEnterPortal: (portal: PortalDef) => {
        try {
          audio.playSfx('warp');
        } catch {
          // ignore
        }
        callbacksRef.current.showToast(`传送前往【${portal.label}】……`, 2000);
        callbacksRef.current.onMapChange(portal.targetMap);
      },
      onInteractNpc: (npc: NpcDef) => {
        try {
          audio.playSfx('click');
        } catch {
          // ignore
        }
        const line = npc.lines[0]?.text ?? npc.quote;
        callbacksRef.current.showToast(`${npc.name}：${line}`, 4200);
      },
      onEncounterWild: (enc: WildOverworldEncounter) => {
        try {
          audio.playSfx('badge');
        } catch {
          // ignore
        }
        callbacksRef.current.showToast(`遭遇野生【${enc.name} Lv.${enc.level}】！准备对战！`, 1800);
        callbacksRef.current.onStartWildBattle(enc);
      },
      onInteractSpot: (spot: OverworldSpotInteraction) => {
        try {
          audio.playSfx('badge');
        } catch {
          // ignore
        }
        if (spot.kind === 'easter_egg' && spot.rewardPearls) {
          if (!callbacksRef.current.claimedEggs.has(spot.id)) {
            setClaimedEggs((prev) => new Set(prev).add(spot.id));
            callbacksRef.current.onGainPearls?.(spot.rewardPearls);
            stageCtrlRef.current?.playHealSparkle();
            callbacksRef.current.showToast(`${spot.title}：+${spot.rewardPearls} 珍珠！`, 4000);
            return;
          }
        }
        callbacksRef.current.showToast(`${spot.title} · ${spot.description}`, 3800);
      },
      onReady: ({ backend }) => {
        if (cancelled) return;
        setStageReady(true);
        onStageReady?.({ backend });
      },
    }).then((ctrl) => {
      if (cancelled) {
        ctrl.destroy();
        return;
      }
      stageCtrlRef.current = ctrl;
    });

    return () => {
      cancelled = true;
      stageCtrlRef.current?.destroy();
      stageCtrlRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerGender, playerName]);

  // Load-Before-Switch seamless map updates without remounting PixiJS!
  const prevMapIdRef = useRef<MapId>(mapId);
  useEffect(() => {
    if (prevMapIdRef.current === mapId) return;
    prevMapIdRef.current = mapId;
    void stageCtrlRef.current?.setMap(mapId);
  }, [mapId]);

  useEffect(() => {
    void stageCtrlRef.current?.setFollowPet(followSpeciesId);
  }, [followSpeciesId]);

  useEffect(() => {
    stageCtrlRef.current?.setQuality(quality);
  }, [quality]);

  const activeQuest = useMemo(() => MAIN_QUESTS[0]!, []);

  const handleSendChat = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = chatInput.trim();
      if (!trimmed) {
        const nextLine = QUICK_CHEERS[cheerIdx % QUICK_CHEERS.length]!;
        setCheerIdx((n) => n + 1);
        stageCtrlRef.current?.showSpeechBubble(nextLine);
        try {
          audio.playSfx('click');
        } catch {
          // ignore
        }
        return;
      }
      stageCtrlRef.current?.showSpeechBubble(trimmed);
      setChatInput('');
      try {
        audio.playSfx('click');
      } catch {
        // ignore
      }
    },
    [chatInput, cheerIdx],
  );

  const handleHomeHeal = useCallback(() => {
    try {
      audio.playSfx('badge');
    } catch {
      // ignore
    }
    stageCtrlRef.current?.playHealSparkle();
    stageCtrlRef.current?.showSpeechBubble('全队活力满满！');
    showToast('精灵体力与技能 PP 已全部恢复至满状态！');
  }, [showToast]);

  const handleClaimDaily = useCallback(() => {
    try {
      audio.playSfx('badge');
    } catch {
      // ignore
    }
    if (dailyClaimed) {
      showToast('今日源深镇阳光签到已领取，明天记得再来哦！');
      return;
    }
    setDailyClaimed(true);
    onGainPearls?.(500);
    stageCtrlRef.current?.playHealSparkle();
    showToast('每日签到成功！收获 500 珍珠奖励！');
  }, [dailyClaimed, onGainPearls, showToast]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        audio.setMuted(next);
      } catch {
        // ignore
      }
      showToast(next ? '已开启静音模式' : '已恢复背景音乐与音效', 1800);
      return next;
    });
  }, [showToast]);

  const dockItems: readonly DockItemSpec[] = useMemo(() => {
    if (isHome) {
      return [
        {
          id: 'exit_home',
          label: '出门冒险',
          iconPath: './assets/v2/onboarding/sunny_quick_chevrons.png',
          ringed: true,
          testId: 'v2-ow-dock-exit-home',
          onClick: () => {
            try {
              audio.playSfx('warp');
            } catch {
              // ignore
            }
            const target = lastOutdoorMapRef.current === 'home' ? 'route11' : lastOutdoorMapRef.current;
            onMapChange(target);
          },
        },
        {
          id: 'heal',
          label: '治疗',
          iconPath: './assets/v2/overworld/icon_hud_heal.png',
          testId: 'v2-ow-dock-heal',
          onClick: handleHomeHeal,
        },
        {
          id: 'workshop',
          label: '工坊',
          iconPath: './assets/v2/overworld/icon_hud_workshop.png',
          testId: 'v2-ow-dock-workshop',
          onClick: () => {
            try {
              audio.playSfx('click');
            } catch {
              // ignore
            }
            onOpenEvWorkshop();
          },
        },
        {
          id: 'party',
          label: '精灵',
          iconPath: './assets/v2/overworld/icon_hud_party.png',
          testId: 'v2-ow-dock-party',
          onClick: () => showToast('4.1 精灵背包即将接入——当前可点「工坊」调配努力值！'),
        },
        {
          id: 'daily',
          label: dailyClaimed ? '已签到' : '签到',
          iconPath: './assets/v2/overworld/icon_hud_daily.png',
          testId: 'v2-ow-dock-daily',
          onClick: handleClaimDaily,
        },
      ];
    }

    return [
      {
        id: 'party',
        label: '精灵',
        iconPath: './assets/v2/overworld/icon_hud_party.png',
        testId: 'v2-ow-dock-party',
        onClick: () => showToast('4.1 精灵背包即将接入——当前可点「小屋 → 工坊」分配努力值！'),
      },
      {
        id: 'bag',
        label: '背包',
        iconPath: './assets/v2/overworld/icon_hud_bag.png',
        testId: 'v2-ow-dock-bag',
        onClick: () => showToast('随身背包将在 5.1 道具商城模块开放。'),
      },
      {
        id: 'home',
        label: '小屋',
        iconPath: './assets/v2/overworld/icon_hud_home.png',
        testId: 'v2-ow-dock-home',
        onClick: () => {
          try {
            audio.playSfx('warp');
          } catch {
            // ignore
          }
          onMapChange('home');
        },
      },
      {
        id: 'dex',
        label: '图鉴',
        iconPath: './assets/v2/overworld/icon_hud_dex.png',
        testId: 'v2-ow-dock-dex',
        onClick: () => showToast('462 精灵宝典将在 4.2 图鉴模块开放。'),
      },
      {
        id: 'costume',
        label: '装扮',
        iconPath: './assets/v2/overworld/icon_hud_costume.png',
        testId: 'v2-ow-dock-costume',
        onClick: () => showToast('时尚制衣间将在 5.2 换装模块开放。'),
      },
      {
        id: 'shop',
        label: '商城',
        iconPath: './assets/v2/overworld/icon_hud_shop.png',
        testId: 'v2-ow-dock-shop',
        onClick: () => showToast('趣丸岛道具商城将在 5.1 模块开放。'),
      },
    ];
  }, [isHome, dailyClaimed, handleClaimDaily, handleHomeHeal, onMapChange, onOpenEvWorkshop, showToast]);

  const avatarSrc =
    playerGender === 'girl'
      ? './assets/v2/onboarding/trainer_girl_v2.png'
      : './assets/v2/onboarding/trainer_boy_v2.png';

  return (
    <div
      className={`v2-ow-root${isHome ? ' v2-ow-root--home' : ' v2-ow-root--world'}${quality.reducedMotionActive ? ' v2-ow-reduced' : ''}`}
      data-v2-screen={isHome ? 'home_hud' : 'world_hud'}
      data-v2-map-id={mapId}
      role="region"
      aria-label={mapDef.name}
    >
      {/* Seamless Scene Underlay — guarantees ZERO black-box flash even on first cold frame */}
      <img
        src={assetUrl(mapDef.bgImage)}
        alt=""
        className="v2-ow-underlay"
        aria-hidden="true"
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
      />

      {/* Live PixiJS v8 Walkable World & Home Stage */}
      <div
        ref={pixiHostRef}
        className={`v2-ow-pixi-host${stageReady ? ' v2-ow-pixi-host--ready' : ''}`}
      />

      {/* ==================== TOP HUD BAND (Zero Clutter, Strict Progressive Disclosure) ==================== */}
      <header className="v2-ow-top-band">
        {/* Top-Left: Winged Trainer Avatar Crest + Collapsible 1-Line Quest Ribbon */}
        <div className="v2-ow-top-left">
          <div className="v2-ow-avatar-bar" data-testid="v2-ow-trainer-bar">
            <img
              src={assetUrl('./assets/v2/overworld/hud_avatar_bar.png')}
              alt=""
              className="v2-ow-avatar-bar-bg"
              aria-hidden="true"
            />
            <span className="v2-ow-avatar-portrait" aria-hidden="true">
              <img
                src={assetUrl(avatarSrc)}
                alt=""
                className="v2-ow-avatar-img"
              />
            </span>
            <div className="v2-ow-avatar-meta">
              <span className="v2-ow-trainer-name">{playerName}</span>
              <span className="v2-ow-trainer-stats">
                {pearls.toLocaleString()} 珍珠 · {badgeCount} 徽章
              </span>
            </div>
          </div>

          {/* Collapsible Active Quest Tracker Pill */}
          <div className={`v2-ow-quest-row${questCollapsed ? ' v2-ow-quest-row--collapsed' : ''}`}>
            <button
              type="button"
              className="v2-ow-quest-pill"
              data-testid="v2-ow-quest-toggle"
              onClick={() => setQuestCollapsed((v) => !v)}
            >
              <div className="v2-ow-pill-art" aria-hidden="true">
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-ow-pill-cap" />
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-ow-pill-mid" />
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-ow-pill-cap" />
              </div>
              <span className="v2-ow-quest-text">
                <span className="v2-ow-quest-star" aria-hidden="true">✦</span>
                {questCollapsed ? '主线目标' : `${activeQuest.chapterCode}：${activeQuest.title}`}
              </span>
            </button>
          </div>
        </div>

        {/* Top-Center: Sleek Curved Map Name Scroll (click opens World Map!) */}
        <div className="v2-ow-top-center">
          <button
            type="button"
            className="v2-ow-loc-ribbon"
            data-testid="v2-ow-location-btn"
            onClick={() => {
              try {
                audio.playSfx('click');
              } catch {
                // ignore
              }
              onOpenWorldMap();
            }}
          >
            <img
              src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
              alt=""
              className="v2-ow-loc-ribbon-bg"
              aria-hidden="true"
            />
            <span className="v2-ow-loc-text">{mapDef.name}</span>
          </button>
        </div>

        {/* Top-Right: Compact 2-Medallion Cluster + Progressive-Disclosure Drawer */}
        <div className="v2-ow-top-right">
          {moreOpen && (
            <div className="v2-ow-more-drawer" data-testid="v2-ow-more-drawer" role="menu">
              <div className="v2-ow-pill-art" aria-hidden="true">
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-ow-pill-cap" />
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-ow-pill-mid" />
                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-ow-pill-cap" />
              </div>
              <div className="v2-ow-more-items">
                <button
                  type="button"
                  className="v2-ow-more-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    showToast('好友与小屋互访将在 7.1 社交模块开放。');
                  }}
                >
                  好友
                </button>
                <button
                  type="button"
                  className="v2-ow-more-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    showToast('趣丸岛精灵榜将在 7.1 榜单模块开放。');
                  }}
                >
                  榜单
                </button>
                <button
                  type="button"
                  className="v2-ow-more-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    handleToggleMute();
                  }}
                >
                  {muted ? '开声音' : '静音'}
                </button>
                <button
                  type="button"
                  className="v2-ow-more-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    onExitToHub();
                  }}
                >
                  验收台
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            className="v2-ow-top-medal"
            data-testid="v2-ow-top-daily"
            onClick={handleClaimDaily}
          >
            <img
              src={assetUrl('./assets/v2/overworld/icon_hud_daily.png')}
              alt=""
              className="v2-ow-top-medal-img"
              aria-hidden="true"
            />
            <span className="v2-ow-medal-label">{dailyClaimed ? '已领' : '每日'}</span>
          </button>

          <button
            type="button"
            className="v2-ow-top-medal"
            aria-expanded={moreOpen}
            data-testid="v2-ow-top-more"
            onClick={() => {
              try {
                audio.playSfx('click');
              } catch {
                // ignore
              }
              setMoreOpen((v) => !v);
            }}
          >
            <img
              src={assetUrl('./assets/v2/overworld/icon_hud_more.png')}
              alt=""
              className="v2-ow-top-medal-img"
              aria-hidden="true"
            />
            <span className="v2-ow-medal-label">{moreOpen ? '收起' : '更多'}</span>
          </button>
        </div>
      </header>

      {/* Non-Blocking Sunlit Interactive Toast */}
      {toastMsg && (
        <div className="v2-ow-toast" role="status" aria-live="polite" data-testid="v2-ow-toast">
          <div className="v2-ow-pill-art" aria-hidden="true">
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-ow-pill-cap" />
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-ow-pill-mid" />
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-ow-pill-cap" />
          </div>
          <span className="v2-ow-toast-text">{toastMsg}</span>
        </div>
      )}

      {/* ==================== BOTTOM HUD BAND (2014 Classic Compass + Winged Dock) ==================== */}
      <footer className="v2-ow-bottom-band">
        {/* Bottom-Left: Compact 3-Slice Chat & Quick-Emote Pill */}
        <form className="v2-ow-chat-pill" onSubmit={handleSendChat}>
          <div className="v2-ow-pill-art" aria-hidden="true">
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-ow-pill-cap" />
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-ow-pill-mid" />
            <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-ow-pill-cap" />
          </div>
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            maxLength={26}
            placeholder="说句话或点右侧喊话…"
            aria-label="城镇气泡发言"
            className="v2-ow-chat-input"
            data-testid="v2-ow-chat-input"
          />
          <button
            type="submit"
            className="v2-ow-chat-send"
            data-testid="v2-ow-chat-send"
          >
            {chatInput.trim() ? '发送' : '喊话'}
          </button>
        </form>

        {/* Bottom-Center-Left: THE ICONIC 2014 Circular World Map Nautical Compass */}
        <button
          type="button"
          className="v2-ow-compass-btn"
          data-testid="v2-ow-world-compass"
          onClick={() => {
            try {
              audio.playSfx('click');
            } catch {
              // ignore
            }
            onOpenWorldMap();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/hud_world_compass.png')}
            alt=""
            className="v2-ow-compass-img"
            aria-hidden="true"
          />
          <span className="v2-ow-compass-label">世界地图</span>
        </button>

        {/* Bottom-Right: Sweeping Winged Action Dock with High-Frequency Medallions */}
        <nav
          className={`v2-ow-dock${isHome ? ' v2-ow-dock--home' : ' v2-ow-dock--world'}`}
          aria-label={isHome ? '小屋功能栏' : '冒险功能栏'}
        >
          <img
            src={assetUrl('./assets/v2/overworld/hud_dock_rail.png')}
            alt=""
            className="v2-ow-dock-rail-bg"
            aria-hidden="true"
          />
          <div className="v2-ow-dock-items">
            {dockItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="v2-ow-dock-btn"
                data-testid={item.testId}
                onClick={item.onClick}
              >
                {item.ringed ? (
                  <span className="v2-ow-dock-ring-wrap" aria-hidden="true">
                    <img
                      src={assetUrl('./assets/v2/onboarding/sunny_pet_ring.png')}
                      alt=""
                      className="v2-ow-dock-ring-bg"
                    />
                    <img
                      src={assetUrl(item.iconPath)}
                      alt=""
                      className="v2-ow-dock-ring-glyph"
                    />
                  </span>
                ) : (
                  <img
                    src={assetUrl(item.iconPath)}
                    alt=""
                    className="v2-ow-dock-icon"
                    aria-hidden="true"
                  />
                )}
                <span className="v2-ow-dock-label">{item.label}</span>
              </button>
            ))}
          </div>
        </nav>
      </footer>
    </div>
  );
};

export default OverworldV2;
