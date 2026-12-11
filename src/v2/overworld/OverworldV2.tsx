/**
 * Clean-Room V2 3.1 Overworld & Home Live Stage + Player-First HUD (`world_hud`, `home_hud`).
 *
 * Player-first 4-corner visual hierarchy honoring authentic 2013 《少年精灵王》
 * (`ui_2013_qijie_hud.png` + `npc_小武特训_201309_1.jpg` + `trainer_boy_v2.png`):
 *   - 85%+ open sunlit town / cozy bedroom vista powered by PixiJS v8 (`overworldStage.ts`)
 *   - Top-Center: 100% OPEN by default; graceful 2.2s Transient Arrival Title on map entry that
 *     fades cleanly out to 0 opacity (zero permanent banner, zero lingering warp toast!)
 *   - Top-Left: Sleek non-winged metallic Trainer Identity Bar (`hud_avatar_clean.png`) +
 *     truly actionable Quest Guide pill that auto-walks to the portal / wild encounter on click!
 *   - Top-Right: Pure minimal system corner — ONLY 1 quiet standalone brushed-gold Sound toggle
 *     (zero dev labels, zero fake menu mashups, zero duplicate gift buttons!)
 *   - Bottom-Left: Quiet matching 3-slice beveled metallic Chat & Quick-Cheer bar
 *   - Bottom-Center-Left: Iconic Circular `世界地图` Nautical Compass (`hud_world_compass.png`)
 *   - Bottom-Right: Sleek low-profile metallic Dock Rail (`hud_dock_clean.png`) with 6 bold
 *     freestanding 3D-cel-shaded silhouette icons in FIXED muscle-memory order
 *     (`精灵 / 背包 / 图鉴 / 装扮 / 商城 / 小屋↔出门`)
 *   - Home Bedroom exclusive interactions live directly in the furniture (`波波熊小床` full heal +
 *     pearls, `猫头鹰衣柜` wardrobe pearls, `精灵工坊` bunny armchair -> `EvAllocatorV2`)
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
  readonly testId: string;
  readonly onClick: () => void;
}

const QUICK_CHEERS: readonly string[] = [
  '向着王者之战出发！',
  '伙伴状态满满！',
  '今天运气超棒！',
  '一起来冒险吧！',
] as const;

const ARRIVAL_HOLD_MS = 2200;
const ARRIVAL_FADE_MS = 550;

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
  const arrivalHoldRef = useRef<number | null>(null);
  const arrivalUnmountRef = useRef<number | null>(null);
  const lastOutdoorMapRef = useRef<MapId>(mapId === 'home' ? 'route11' : mapId);

  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [stageReady, setStageReady] = useState(false);
  const [muted, setMuted] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [cheerIdx, setCheerIdx] = useState(0);
  const [claimedEggs, setClaimedEggs] = useState<ReadonlySet<string>>(() => new Set());
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Graceful 2.2s Transient Arrival Title: appears ONLY on map arrival, then fades completely out!
  const [arrivalBanner, setArrivalBanner] = useState<{
    name: string;
    subtitle: string;
    phase: 'visible' | 'fading';
  } | null>(null);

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

  // Trigger graceful 2.2s transient arrival title whenever entering or switching maps
  useEffect(() => {
    if (arrivalHoldRef.current !== null) window.clearTimeout(arrivalHoldRef.current);
    if (arrivalUnmountRef.current !== null) window.clearTimeout(arrivalUnmountRef.current);

    setArrivalBanner({
      name: mapDef.name,
      subtitle: mapDef.subtitle,
      phase: 'visible',
    });

    arrivalHoldRef.current = window.setTimeout(() => {
      setArrivalBanner((prev) => (prev ? { ...prev, phase: 'fading' } : null));
      arrivalUnmountRef.current = window.setTimeout(() => {
        setArrivalBanner(null);
      }, ARRIVAL_FADE_MS);
    }, ARRIVAL_HOLD_MS);

    return () => {
      if (arrivalHoldRef.current !== null) window.clearTimeout(arrivalHoldRef.current);
      if (arrivalUnmountRef.current !== null) window.clearTimeout(arrivalUnmountRef.current);
    };
  }, [mapId, mapDef.name, mapDef.subtitle]);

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

  // ESC escape hatch returns to dev hub cleanly without cluttering player HUD with any dev button
  useV2EscapeHatch('v2-ow-exit-esc', true, onExitToHub, 36);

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
        // Zero lingering "正在传送..." toast — target map seamlessly swaps & shows 2.2s Arrival Title!
        setToastMsg(null);
        callbacksRef.current.onMapChange(portal.targetMap);
      },
      onInteractNpc: (npc: NpcDef) => {
        try {
          audio.playSfx('click');
        } catch {
          // ignore
        }
        if (npc.action === 'heal') {
          stageCtrlRef.current?.playHealSparkle();
          stageCtrlRef.current?.showSpeechBubble('全队活力满满！');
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
        setToastMsg(null);
        callbacksRef.current.onStartWildBattle(enc);
      },
      onInteractSpot: (spot: OverworldSpotInteraction) => {
        try {
          audio.playSfx('badge');
        } catch {
          // ignore
        }
        // Home bedroom bunny armchair -> opens live V2 EV Workshop
        if (spot.action === 'ev_workshop') {
          callbacksRef.current.onOpenEvWorkshop();
          return;
        }
        // Home bedroom Bobo Bear Bed -> full team heal + sparkles (+ first-time Mom's pearls!)
        if (spot.id === 'egg_home_bed') {
          stageCtrlRef.current?.playHealSparkle();
          stageCtrlRef.current?.showSpeechBubble('睡个好觉，全队体力回满！');
          if (!callbacksRef.current.claimedEggs.has(spot.id) && spot.rewardPearls) {
            setClaimedEggs((prev) => new Set(prev).add(spot.id));
            callbacksRef.current.onGainPearls?.(spot.rewardPearls);
            callbacksRef.current.showToast(
              `波波熊小床 · 全队恢复满状态！枕下收到妈妈留的 +${spot.rewardPearls} 珍珠！`,
              4200,
            );
            return;
          }
          callbacksRef.current.showToast('波波熊小床 · 精灵体力与技能 PP 已全部恢复！', 3400);
          return;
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
  const questTargetMapName = MAPS[activeQuest.targetMap]?.name ?? '11 号公路';

  // Truly actionable Quest Guide: walks hero straight to target portal or nearest wild spirit!
  const handleQuestGuideClick = useCallback(() => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    const ctrl = stageCtrlRef.current;
    if (!ctrl) return;

    if (mapId === activeQuest.targetMap) {
      const walked = ctrl.walkToNearestWild();
      ctrl.showSpeechBubble(walked ? '去收服新伙伴吧！' : '看看周围的精灵！');
      if (!walked) {
        showToast('点击路上的野生精灵即可开始对战并捕捉！', 2800);
      }
      return;
    }

    // Try walking smoothly to a direct portal leading to activeQuest.targetMap (works from home & shanbei!)
    if (ctrl.walkToPortal(activeQuest.targetMap)) {
      ctrl.showSpeechBubble(`出发前往${questTargetMapName}！`);
      return;
    }

    // Distant map without direct portal -> open World Map directly!
    onOpenWorldMap();
  }, [activeQuest.targetMap, mapId, onOpenWorldMap, questTargetMapName, showToast]);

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

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        audio.setMuted(next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // FIXED MUSCLE-MEMORY 6-SLOT DOCK: slots 1-5 NEVER move! Slot 6 flips in-place (`小屋` <-> `出门`).
  const dockItems: readonly DockItemSpec[] = useMemo(() => {
    const slot6: DockItemSpec = isHome
      ? {
          id: 'exit_home',
          label: '出门',
          iconPath: './assets/v2/overworld/dock_exit.png',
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
        }
      : {
          id: 'home',
          label: '小屋',
          iconPath: './assets/v2/overworld/dock_home.png',
          testId: 'v2-ow-dock-home',
          onClick: () => {
            try {
              audio.playSfx('warp');
            } catch {
              // ignore
            }
            onMapChange('home');
          },
        };

    return [
      {
        id: 'party',
        label: '精灵',
        iconPath: './assets/v2/overworld/dock_party.png',
        testId: 'v2-ow-dock-party',
        onClick: () =>
          showToast(
            isHome
              ? '4.1 精灵背包即将接入——点屋里兔兔沙发「精灵工坊」可先分配努力值！'
              : '4.1 精灵背包即将接入——回小屋点「精灵工坊」可先调配努力值！',
          ),
      },
      {
        id: 'bag',
        label: '背包',
        iconPath: './assets/v2/overworld/dock_bag.png',
        testId: 'v2-ow-dock-bag',
        onClick: () => showToast('随身背包将在 5.1 道具商城模块开放。'),
      },
      {
        id: 'dex',
        label: '图鉴',
        iconPath: './assets/v2/overworld/dock_dex.png',
        testId: 'v2-ow-dock-dex',
        onClick: () => showToast('462 精灵宝典将在 4.2 图鉴模块开放。'),
      },
      {
        id: 'costume',
        label: '装扮',
        iconPath: './assets/v2/overworld/dock_costume.png',
        testId: 'v2-ow-dock-costume',
        onClick: () => showToast('时尚制衣间将在 5.2 换装模块开放。'),
      },
      {
        id: 'shop',
        label: '商城',
        iconPath: './assets/v2/overworld/dock_shop.png',
        testId: 'v2-ow-dock-shop',
        onClick: () => showToast('趣丸岛道具商城将在 5.1 模块开放。'),
      },
      slot6,
    ];
  }, [isHome, onMapChange, showToast]);

  const avatarSrc =
    playerGender === 'girl'
      ? './assets/v2/onboarding/trainer_girl_v2.png'
      : './assets/v2/onboarding/trainer_boy_v2.png';

  const questLabel =
    mapId === activeQuest.targetMap
      ? `${activeQuest.chapterCode}：收服 1 只野生伙伴`
      : `${activeQuest.chapterCode}：前往 ${questTargetMapName}`;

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

      {/* ==================== TOP-CENTER: TRANSIENT 2.2s ARRIVAL TITLE (100% OPEN AT REST!) ==================== */}
      {arrivalBanner && (
        <div
          className={`v2-ow-arrival${arrivalBanner.phase === 'fading' ? ' v2-ow-arrival--fading' : ''}`}
          data-testid="v2-ow-arrival-banner"
          aria-live="polite"
        >
          <span className="v2-ow-arrival-title">{arrivalBanner.name}</span>
          <span className="v2-ow-arrival-sub">✦ {arrivalBanner.subtitle} ✦</span>
        </div>
      )}

      {/* ==================== TOP-LEFT: CLEAN IDENTITY BAR + ACTIONABLE QUEST GUIDE ==================== */}
      <div className="v2-ow-top-left">
        <div className="v2-ow-avatar-bar" data-testid="v2-ow-trainer-bar">
          <img
            src={assetUrl('./assets/v2/overworld/hud_avatar_clean.png')}
            alt=""
            className="v2-ow-avatar-bar-bg"
            aria-hidden="true"
          />
          <span className="v2-ow-avatar-portrait" aria-hidden="true">
            <img src={assetUrl(avatarSrc)} alt="" className="v2-ow-avatar-img" />
          </span>
          <div className="v2-ow-avatar-meta">
            <span className="v2-ow-trainer-name">{playerName}</span>
            <span className="v2-ow-trainer-stats">
              {pearls.toLocaleString()} 珍珠 · {badgeCount} 徽章
            </span>
          </div>
        </div>

        {/* Truly Actionable Active Quest Guide — clicking walks directly to portal / objective! */}
        <div className="v2-ow-quest-row">
          <button
            type="button"
            className="v2-ow-quest-pill"
            data-testid="v2-ow-quest-guide"
            onClick={handleQuestGuideClick}
          >
            <div className="v2-ow-bar-art" aria-hidden="true">
              <img src={assetUrl('./assets/v2/overworld/hud_bar_l.png')} alt="" className="v2-ow-bar-cap" />
              <img src={assetUrl('./assets/v2/overworld/hud_bar_m.png')} alt="" className="v2-ow-bar-mid" />
              <img src={assetUrl('./assets/v2/overworld/hud_bar_r.png')} alt="" className="v2-ow-bar-cap" />
            </div>
            <span className="v2-ow-quest-text">
              <span className="v2-ow-quest-star" aria-hidden="true">✦</span>
              <span>{questLabel}</span>
              <span className="v2-ow-quest-arrow" aria-hidden="true">▸</span>
            </span>
          </button>
        </div>
      </div>

      {/* ==================== TOP-RIGHT: PURE MINIMAL SOUND TOGGLE ONLY ==================== */}
      <div className="v2-ow-top-right">
        <button
          type="button"
          className="v2-ow-sound-btn"
          data-testid="v2-ow-sound-toggle"
          aria-pressed={muted}
          aria-label={muted ? '开启声音' : '静音'}
          onClick={handleToggleMute}
        >
          <img
            src={assetUrl(
              muted
                ? './assets/v2/overworld/icon_sound_muted.png'
                : './assets/v2/overworld/icon_sound_on.png',
            )}
            alt=""
            className="v2-ow-sound-img"
            aria-hidden="true"
          />
        </button>
      </div>

      {/* ==================== NON-BLOCKING DIALOGUE / REWARD TOAST (LOWER BAND, NEVER BLOCKS SKY!) ==================== */}
      {toastMsg && (
        <div className="v2-ow-toast" role="status" aria-live="polite" data-testid="v2-ow-toast">
          <div className="v2-ow-bar-art" aria-hidden="true">
            <img src={assetUrl('./assets/v2/overworld/hud_bar_l.png')} alt="" className="v2-ow-bar-cap" />
            <img src={assetUrl('./assets/v2/overworld/hud_bar_m.png')} alt="" className="v2-ow-bar-mid" />
            <img src={assetUrl('./assets/v2/overworld/hud_bar_r.png')} alt="" className="v2-ow-bar-cap" />
          </div>
          <span className="v2-ow-toast-text">{toastMsg}</span>
        </div>
      )}

      {/* ==================== BOTTOM HUD BAND (QUIET CHAT + COMPASS + FIXED FREESTANDING DOCK) ==================== */}
      <footer className="v2-ow-bottom-band">
        {/* Bottom-Left: Quiet Matching Beveled Chat & Quick-Cheer Bar */}
        <form className="v2-ow-chat-bar" onSubmit={handleSendChat}>
          <div className="v2-ow-bar-art" aria-hidden="true">
            <img src={assetUrl('./assets/v2/overworld/hud_bar_l.png')} alt="" className="v2-ow-bar-cap" />
            <img src={assetUrl('./assets/v2/overworld/hud_bar_m.png')} alt="" className="v2-ow-bar-mid" />
            <img src={assetUrl('./assets/v2/overworld/hud_bar_r.png')} alt="" className="v2-ow-bar-cap" />
          </div>
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            maxLength={26}
            placeholder="说句话或喊话…"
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

        {/* Bottom-Center-Left: Iconic Circular World Map Nautical Compass */}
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

        {/* Bottom-Right: Sleek Low-Profile Dock Rail with 6 Fixed Freestanding Silhouette Icons */}
        <nav
          className="v2-ow-dock"
          aria-label="冒险功能栏"
          data-testid="v2-ow-dock"
        >
          <img
            src={assetUrl('./assets/v2/overworld/hud_dock_clean.png')}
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
                <img
                  src={assetUrl(item.iconPath)}
                  alt=""
                  className="v2-ow-dock-icon"
                  aria-hidden="true"
                />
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
