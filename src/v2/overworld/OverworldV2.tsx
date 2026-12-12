/**
 * Clean-Room V2 3.2 Overworld & Home Live Stage + Progressive-Disclosure HUD (`world_hud`, `home_hud`).
 *
 * Player-first 4-corner visual hierarchy honoring authentic 2013 《少年精灵王》:
 *   - Full-bleed zero-black-bar responsive layout using `--v2-inset-x` / `--v2-inset-y` safe insets
 *   - Top-Center: 100% OPEN by default; graceful 2.2s Transient Arrival Title on map entry
 *   - Top-Left: Interactive Trainer Identity Bar + actionable Quest Guide pill + compact Story Scroll
 *   - Top-Right: 2-icon Progressive Disclosure (`活动` + red dot & `菜单` Social/System drawers, ZERO dev junk)
 *   - Bottom-Left: Quiet 3-slice beveled metallic Chat Bar + Quick-Emote Popover (`chat_emotes`)
 *   - Bottom-Center-Left: Iconic Circular `世界地图` Nautical Compass
 *   - Bottom-Right: Fixed 6-slot freestanding silhouette Dock (`精灵 / 背包 / 图鉴 / 装扮 / 商城 / 小屋↔出门`)
 *   - Genuine RPG `DialogueTheaterV2` for all NPC interactions (dims surrounding HUD, polite 92px spacing)
 *   - Main Story Chapter Scroll Playback (`StoryJournalV2`) & strictly single-line `pickup_toast`
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MapId, NpcDef, PortalDef } from '../../data/types.ts';
import { MAPS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import type { V2RendererBackend } from '../runtime/pixiApp.ts';
import {
  getV2QualityState,
  setV2QualityPreference,
  subscribeV2Quality,
  type V2QualityPreference,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import { scheduleIdleWorldPrefetch } from '../runtime/scenePrewarmer.ts';
import { DialogueTheaterV2, type DialogueActionSpec } from './DialogueTheaterV2.tsx';
import { INDOOR_COMPACT_HUD_MAPS } from './mapLayoutSafeOffsets.ts';
import {
  mountOverworldStage,
  type OverworldSpotInteraction,
  type OverworldStageController,
  type WildOverworldEncounter,
} from './overworldStage.ts';
import {
  RewardCelebrationV2,
  type RewardCelebrationPayload,
  type RewardGrantItem,
} from './RewardCelebrationV2.tsx';
import { StoryJournalV2 } from './StoryJournalV2.tsx';
import { getV2NextPlayableEpisode, type V2StoryState } from './storyRuntime.ts';
import './OverworldV2.css';

export interface OverworldV2Props {
  mapId: MapId;
  lastOutdoorMapId?: MapId;
  playerName: string;
  playerGender: 'boy' | 'girl';
  followSpeciesId: string;
  equippedCostumeId?: string;
  pearls: number;
  badgeCount: number;
  storyState: V2StoryState;
  pendingPearlBurst?: boolean;
  onConsumePearlBurst?: () => void;
  claimedSpots?: ReadonlySet<string>;
  onClaimSpot?: (spotId: string) => void;
  onPlayStoryEpisode: (episodeId: string) => void;
  onMapChange: (nextMapId: MapId) => void;
  onOpenWorldMap: () => void;
  onOpenParty?: () => void;
  onOpenPokedex?: () => void;
  onOpenGoals?: () => void;
  onOpenGuide?: () => void;
  onOpenMuseum?: () => void;
  hideHud?: boolean;
  onStartWildBattle: (enc: WildOverworldEncounter) => void;
  onOpenEvWorkshop: () => void;
  onOpenHomeFeature?: (
    feature: 'wheel' | 'iv' | 'nature' | 'charm' | 'breed' | 'badges' | 'daily' | 'hatchery',
  ) => void;
  onOpenManorFeature?: (feature: 'summon' | 'farm' | 'cook' | 'flip') => void;
  onOpenBattleCenter?: (mode: 'king_war' | 'dream_tower' | 'tianji' | 'illusion' | 'brawl') => void;
  onOpenHealMachine?: () => void;
  onOpenHatchery?: () => void;
  onOpenDailyRewards?: () => void;
  onOpenBag?: () => void;
  onOpenShop?: () => void;
  onOpenCostume?: () => void;
  onOpenStampShop?: () => void;
  onGainPearls?: (amount: number) => void;
  onGainStamps?: (amount: number) => void;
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

interface DrawerTileSpec {
  readonly id: string;
  readonly label: string;
  readonly iconPath: string;
  readonly testId?: string;
  readonly highlight?: boolean;
  readonly onClick: () => void;
}

type TopDrawerKind = 'events' | 'menu' | null;

const QUICK_CHEERS: readonly string[] = [
  '向着王者之战出发！',
  '伙伴状态满满！',
  '今天运气超棒！',
  '一起来冒险吧！',
] as const;

const QUICK_EMOTES: ReadonlyArray<{ id: string; label: string; bubble: string }> = [
  { id: 'charge', label: '✦ 冲呀！', bubble: '向着王者之战出发！' },
  { id: 'ready', label: '✦ 状态满分', bubble: '全队状态满满！' },
  { id: 'spar', label: '✦ 来切磋吧', bubble: '有人想来切磋一场吗？' },
  { id: 'lucky', label: '✦ 好运气', bubble: '今天运气超棒！' },
  { id: 'thanks', label: '✦ 辛苦啦', bubble: '伙伴今天辛苦啦！' },
  { id: 'teamup', label: '✦ 一起冒险', bubble: '一起去探索趣丸岛吧！' },
] as const;

const QUALITY_CYCLE: readonly V2QualityPreference[] = ['auto', 'high', 'medium', 'low'];

const QUALITY_LABEL: Record<V2QualityPreference, string> = {
  auto: '自动画质',
  high: '高清画质',
  medium: '均衡画质',
  low: '省电画质',
};

const ARRIVAL_HOLD_MS = 2200;
const ARRIVAL_FADE_MS = 550;

export const OverworldV2: React.FC<OverworldV2Props> = ({
  mapId,
  lastOutdoorMapId = 'route11',
  playerName,
  playerGender,
  followSpeciesId,
  equippedCostumeId,
  pearls,
  badgeCount,
  storyState,
  pendingPearlBurst = false,
  onConsumePearlBurst,
  claimedSpots,
  onClaimSpot,
  onPlayStoryEpisode,
  onMapChange,
  onOpenWorldMap,
  onOpenParty,
  onOpenPokedex,
  onOpenGoals,
  onOpenGuide,
  onOpenMuseum,
  hideHud = false,
  onStartWildBattle,
  onOpenEvWorkshop,
  onOpenHomeFeature,
  onOpenManorFeature,
  onOpenBattleCenter,
  onOpenHealMachine,
  onOpenHatchery,
  onOpenDailyRewards,
  onOpenBag,
  onOpenShop,
  onOpenCostume,
  onOpenStampShop,
  onGainPearls,
  onGainStamps,
  onExitToHub,
  onStageReady,
}) => {
  const isHome = mapId === 'home';
  const isCompactIndoorHud = INDOOR_COMPACT_HUD_MAPS.has(mapId);
  const mapDef = MAPS[mapId] ?? MAPS.home;

  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const stageCtrlRef = useRef<OverworldStageController | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const arrivalHoldRef = useRef<number | null>(null);
  const arrivalUnmountRef = useRef<number | null>(null);
  const lastOutdoorMapRef = useRef<MapId>(
    mapId === 'home' ? (lastOutdoorMapId === 'home' ? 'route11' : lastOutdoorMapId) : mapId,
  );

  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [stageReady, setStageReady] = useState(false);
  const [muted, setMuted] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [cheerIdx, setCheerIdx] = useState(0);
  const [localClaimedEggs, setLocalClaimedEggs] = useState<ReadonlySet<string>>(() => new Set());
  const claimedEggs = claimedSpots ?? localClaimedEggs;
  const markSpotClaimed = useCallback(
    (spotId: string) => {
      if (onClaimSpot) {
        onClaimSpot(spotId);
        return;
      }
      setLocalClaimedEggs((prev) => new Set(prev).add(spotId));
    },
    [onClaimSpot],
  );
  const [dailyCheckedIn, setDailyCheckedIn] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // 3.2 Interactive overlays: Dialogue Theater (NPC or claimed landmark lore), Story Journal, Reward Celebration, Drawers, Emotes
  const [activeDialogueNpc, setActiveDialogueNpc] = useState<NpcDef | null>(null);
  const [dialoguePortraitOverride, setDialoguePortraitOverride] = useState<string | undefined>(undefined);
  const [storyOpen, setStoryOpen] = useState(false);
  const [activeReward, setActiveReward] = useState<RewardCelebrationPayload | null>(null);
  const [openDrawer, setOpenDrawer] = useState<TopDrawerKind>(null);
  const [emoteOpen, setEmoteOpen] = useState(false);

  // Smooth rolling pearl counter + subtle golden pulse when rewards arrive
  const [displayedPearls, setDisplayedPearls] = useState(pearls);
  const [pearlPulse, setPearlPulse] = useState(false);
  const displayedPearlsRef = useRef(pearls);
  displayedPearlsRef.current = displayedPearls;

  useEffect(() => {
    const startVal = displayedPearlsRef.current;
    if (startVal === pearls) return undefined;
    if (quality.reducedMotionActive) {
      setDisplayedPearls(pearls);
      return undefined;
    }
    setPearlPulse(true);
    const t0 = performance.now();
    const duration = 560;
    let rafId = 0;
    const step = (now: number): void => {
      const t = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayedPearls(Math.round(startVal + (pearls - startVal) * eased));
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      }
    };
    rafId = requestAnimationFrame(step);
    const pulseOff = window.setTimeout(() => setPearlPulse(false), 680);
    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(pulseOff);
    };
  }, [pearls, quality.reducedMotionActive]);

  // Graceful 2.2s Transient Arrival Title: appears ONLY on map arrival, then fades completely out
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
    setActiveDialogueNpc(null);
    setDialoguePortraitOverride(undefined);
    setOpenDrawer(null);
    setEmoteOpen(false);
  }, [mapId]);

  // Keep PixiJS spot badges synced with claimed state across all 15 maps
  useEffect(() => {
    stageCtrlRef.current?.setClaimedSpots(claimedEggs);
  }, [claimedEggs]);

  // Freeze background movement & hide scene markers / speaking NPC clone during Dialogue Theater or full-screen overlays
  const isDialogueOpen = activeDialogueNpc !== null;
  useEffect(() => {
    stageCtrlRef.current?.setDialogueActive(
      isDialogueOpen || storyOpen || activeReward !== null || hideHud,
      activeDialogueNpc?.id ?? null,
      hideHud,
    );
    if (isDialogueOpen || storyOpen || activeReward !== null || hideHud) {
      setOpenDrawer(null);
      setEmoteOpen(false);
    }
  }, [isDialogueOpen, activeDialogueNpc, storyOpen, activeReward, hideHud, stageReady]);

  const showToast = useCallback((msg: string, durationMs = 3200) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), durationMs);
  }, []);

  // Trigger graceful 2.2s transient arrival title ONLY once Pixi stage is ready (guarantees solid opacity=1 display!)
  useEffect(() => {
    if (!stageReady) return undefined;
    if (arrivalHoldRef.current !== null) window.clearTimeout(arrivalHoldRef.current);
    if (arrivalUnmountRef.current !== null) window.clearTimeout(arrivalUnmountRef.current);

    setArrivalBanner({
      name: mapDef.name,
      subtitle: mapDef.subtitle.replace(/^\d{4}\s*/, '').trim(),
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
  }, [mapId, mapDef.name, mapDef.subtitle, stageReady]);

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

  // LIFO ESC Stack: StoryJournal (82) > DialogueTheater (75) > Popovers (60) > Hub Exit (36)
  const hasPopoverOpen = openDrawer !== null || emoteOpen;
  const closePopovers = useCallback(() => {
    setOpenDrawer(null);
    setEmoteOpen(false);
  }, []);
  useV2EscapeHatch('v2-ow-popovers-esc', hasPopoverOpen, closePopovers, 60);
  useV2EscapeHatch('v2-ow-exit-esc', true, onExitToHub, 36);

  const costumeAvatarMap: Record<string, { boy: string; girl: string }> = {
    cute_duck: { boy: './assets/npcs/costumes/boy_duck.png', girl: './assets/npcs/costumes/girl_duck.png' },
    cool_guy: { boy: './assets/npcs/costumes/boy_cool.png', girl: './assets/npcs/costumes/girl_cool.png' },
    sprite_knight: { boy: './assets/npcs/costumes/boy_knight.png', girl: './assets/npcs/costumes/girl_knight.png' },
    ice_penguin: { boy: './assets/npcs/costumes/boy_penguin.png', girl: './assets/npcs/costumes/girl_penguin.png' },
    king_crown: { boy: './assets/npcs/costumes/boy_king.png', girl: './assets/npcs/costumes/girl_king.png' },
  };
  const customAvatarEntry = equippedCostumeId ? costumeAvatarMap[equippedCostumeId] : undefined;
  const avatarSrc = customAvatarEntry
    ? customAvatarEntry[playerGender]
    : playerGender === 'girl'
      ? './assets/v2/onboarding/trainer_girl_v2.png'
      : './assets/v2/onboarding/trainer_boy_v2.png';
  const equippedCostumeRef = useRef(equippedCostumeId);
  equippedCostumeRef.current = equippedCostumeId;

  // Latest callbacks in refs so PixiJS stage never remounts unnecessarily
  const callbacksRef = useRef({
    onMapChange,
    onStartWildBattle,
    onOpenEvWorkshop,
    onOpenManorFeature,
    onOpenBattleCenter,
    onOpenHealMachine,
    onOpenHatchery,
    onOpenDailyRewards,
    onOpenBag,
    onOpenShop,
    onOpenCostume,
    onOpenStampShop,
    onGainPearls,
    onGainStamps,
    showToast,
    claimedEggs,
    markSpotClaimed,
    avatarSrc,
  });
  callbacksRef.current = {
    onMapChange,
    onStartWildBattle,
    onOpenEvWorkshop,
    onOpenManorFeature,
    onOpenBattleCenter,
    onOpenHealMachine,
    onOpenHatchery,
    onOpenDailyRewards,
    onOpenBag,
    onOpenShop,
    onOpenCostume,
    onOpenStampShop,
    onGainPearls,
    onGainStamps,
    showToast,
    claimedEggs,
    markSpotClaimed,
    avatarSrc,
  };

  // Mount live PixiJS Overworld Stage once per gender/player identity
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;
    let cancelled = false;

    void mountOverworldStage({
      hostEl: host,
      initialMapId: mapId,
      initialClaimedSpots: callbacksRef.current.claimedEggs,
      playerGender,
      playerName,
      followSpeciesId,
      equippedCostumeId: equippedCostumeRef.current,
      quality: getV2QualityState(),
      onEnterPortal: (portal: PortalDef) => {
        try {
          audio.playSfx('warp');
        } catch {
          // ignore
        }
        setToastMsg(null);
        setActiveDialogueNpc(null);
        setDialoguePortraitOverride(undefined);
        callbacksRef.current.onMapChange(portal.targetMap);
      },
      onInteractNpc: (npc: NpcDef) => {
        try {
          audio.playSfx('click');
        } catch {
          // ignore
        }
        setToastMsg(null);
        setOpenDrawer(null);
        setEmoteOpen(false);
        setDialoguePortraitOverride(undefined);
        setActiveDialogueNpc(npc);
      },
      onEncounterWild: (enc: WildOverworldEncounter) => {
        try {
          audio.playSfx('badge');
        } catch {
          // ignore
        }
        setToastMsg(null);
        setActiveDialogueNpc(null);
        setDialoguePortraitOverride(undefined);
        callbacksRef.current.onStartWildBattle(enc);
      },
      onInteractSpot: (spot: OverworldSpotInteraction) => {
        try {
          audio.playSfx('badge');
        } catch {
          // ignore
        }
        if (spot.action === 'ev_workshop') {
          callbacksRef.current.onOpenEvWorkshop();
          return;
        }
        if (spot.action === 'summon_altar' && callbacksRef.current.onOpenManorFeature) {
          callbacksRef.current.onOpenManorFeature('summon');
          return;
        }
        if (spot.action === 'manor_farm' && callbacksRef.current.onOpenManorFeature) {
          callbacksRef.current.onOpenManorFeature('farm');
          return;
        }
        if (spot.action === 'manor_cook' && callbacksRef.current.onOpenManorFeature) {
          callbacksRef.current.onOpenManorFeature('cook');
          return;
        }
        if (spot.action === 'manor_games' && callbacksRef.current.onOpenManorFeature) {
          callbacksRef.current.onOpenManorFeature('flip');
          return;
        }
        const alreadyClaimed = callbacksRef.current.claimedEggs.has(spot.id);
        const hasRewards = Boolean((spot.rewardPearls ?? 0) > 0 || (spot.rewardStamps ?? 0) > 0);
        if (spot.id === 'egg_home_wardrobe' || spot.action === 'costume') {
          if (!alreadyClaimed && spot.rewardPearls && spot.rewardPearls > 0) {
            callbacksRef.current.markSpotClaimed(spot.id);
            callbacksRef.current.onGainPearls?.(spot.rewardPearls);
            stageCtrlRef.current?.playRewardFlyToHud(7);
          }
          if (callbacksRef.current.onOpenCostume) {
            callbacksRef.current.onOpenCostume();
            return;
          }
        }
        const isHealingFacility =
          spot.id === 'egg_home_bed' ||
          spot.id === 'egg_sb_heal_machine' ||
          spot.id === 'egg_r15_sign' ||
          spot.action === 'heal' ||
          spot.action === 'hotspring';

        // Unified healing feedback across ALL maps (Home Bed, Shanbei Heal Machine, Route 15 Hotspring)
        if (isHealingFacility) {
          stageCtrlRef.current?.playHealSparkle();
          if (!alreadyClaimed && hasRewards) {
            callbacksRef.current.markSpotClaimed(spot.id);
            if (spot.rewardPearls && spot.rewardPearls > 0) {
              callbacksRef.current.onGainPearls?.(spot.rewardPearls);
              stageCtrlRef.current?.playRewardFlyToHud(7);
            }
          }
          if (callbacksRef.current.onOpenHealMachine) {
            callbacksRef.current.onOpenHealMachine();
            return;
          }
          callbacksRef.current.showToast(`${spot.label} · 全队体力与 PP 已回满！`, 3000);
          return;
        }

        // First-time easter egg across ALL 15 maps: unified celebration with pearls AND stamps
        if (spot.kind === 'easter_egg' && !alreadyClaimed && hasRewards) {
          callbacksRef.current.markSpotClaimed(spot.id);
          const items: RewardGrantItem[] = [];
          if (spot.rewardPearls && spot.rewardPearls > 0) {
            callbacksRef.current.onGainPearls?.(spot.rewardPearls);
            stageCtrlRef.current?.playRewardFlyToHud(7);
            items.push({
              kind: 'pearl',
              label: '珍珠',
              amountText: `+${spot.rewardPearls.toLocaleString()}`,
            });
          }
          if (spot.rewardStamps && spot.rewardStamps > 0) {
            callbacksRef.current.onGainStamps?.(spot.rewardStamps);
            items.push({ kind: 'stamp', label: '邮票', amountText: `+${spot.rewardStamps}` });
          }
          setActiveReward({
            heading: '发现隐藏惊喜',
            subtitle: spot.title,
            items,
          });
          return;
        }

        // Long landmark / claimed easter-egg lore: display cleanly inside DialogueTheaterV2 (NEVER truncate in a toast!)
        setToastMsg(null);
        setOpenDrawer(null);
        setEmoteOpen(false);
        const loreNpc: NpcDef = {
          id: `lore_${spot.id}`,
          name: spot.label,
          title: alreadyClaimed ? '趣丸见闻 · 已领取' : '场景见闻',
          npcKey: 'xiaowu',
          x: 0,
          y: 0,
          facing: 'right',
          action: 'dialogue',
          quote: spot.description,
          lines: [
            {
              speaker: spot.label,
              speakerTitle: alreadyClaimed ? '趣丸见闻 · 已领取' : '场景见闻',
              npcKey: 'player',
              text: spot.description,
            },
          ],
        };
        setDialoguePortraitOverride(callbacksRef.current.avatarSrc);
        setActiveDialogueNpc(loreNpc);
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
      void ctrl.setHeroCostume(equippedCostumeRef.current);
    });

    return () => {
      cancelled = true;
      stageCtrlRef.current?.destroy();
      stageCtrlRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerGender, playerName]);

  // Load-Before-Switch seamless map updates without remounting PixiJS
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
    void stageCtrlRef.current?.setHeroCostume(equippedCostumeId);
  }, [equippedCostumeId]);

  useEffect(() => {
    stageCtrlRef.current?.setQuality(quality);
  }, [quality]);

  // Play golden flying pearls toward HUD badge once when returning from a first-clear story reward
  useEffect(() => {
    if (!stageReady || !pendingPearlBurst) return;
    stageCtrlRef.current?.playRewardFlyToHud(8);
    onConsumePearlBurst?.();
  }, [onConsumePearlBurst, pendingPearlBurst, stageReady]);

  const activeEpisode = useMemo(() => getV2NextPlayableEpisode(storyState), [storyState]);
  const activeEpisodeMapName = activeEpisode.mapId ? MAPS[activeEpisode.mapId]?.name : undefined;

  // Truly actionable Quest Guide: launches live story episode when on-scene, else guides toward its map
  const handleQuestGuideClick = useCallback(() => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    const targetMap = activeEpisode.mapId;
    if (!targetMap || mapId === targetMap) {
      onPlayStoryEpisode(activeEpisode.id);
      return;
    }

    const ctrl = stageCtrlRef.current;
    if (ctrl?.walkToPortal(targetMap)) {
      ctrl.showSpeechBubble(`出发前往${activeEpisodeMapName ?? '主线地点'}！`);
      return;
    }

    onOpenWorldMap();
  }, [activeEpisode.id, activeEpisode.mapId, activeEpisodeMapName, mapId, onOpenWorldMap, onPlayStoryEpisode]);

  const handleSendChat = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = chatInput.trim();
      setEmoteOpen(false);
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

  const handleSelectEmote = useCallback((bubble: string) => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    setEmoteOpen(false);
    stageCtrlRef.current?.showSpeechBubble(bubble);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        audio.setMuted(next);
      } catch {
        // ignore
      }
      showToast(next ? '游戏声音已静音' : '游戏声音已开启', 2200);
      return next;
    });
  }, [showToast]);

  const handleCycleQuality = useCallback(() => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    const idx = QUALITY_CYCLE.indexOf(quality.preference);
    const nextPref = QUALITY_CYCLE[(idx + 1) % QUALITY_CYCLE.length]!;
    setV2QualityPreference(nextPref);
    showToast(`画面质量已切换为：${QUALITY_LABEL[nextPref].replace('画质：', '')}`, 2400);
  }, [quality.preference, showToast]);

  const handleDailyCheckIn = useCallback(() => {
    setOpenDrawer(null);
    if (dailyCheckedIn) {
      showToast('今日已签到，明天记得再来领取 500 珍珠！', 2600);
      return;
    }
    try {
      audio.playSfx('badge');
    } catch {
      // ignore
    }
    setDailyCheckedIn(true);
    setToastMsg(null);
    onGainPearls?.(500);
    setActiveReward({
      heading: '每日签到奖励',
      subtitle: '今日打卡达成 · 冒险基金已入袋！',
      items: [{ kind: 'pearl', label: '珍珠', amountText: '+500' }],
    });
  }, [dailyCheckedIn, onGainPearls, showToast]);

  const handleOpenTrainerCard = useCallback(() => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    setOpenDrawer(null);
    stageCtrlRef.current?.showSpeechBubble('向着精灵大师前进！');
    showToast(
      `训练师 ${playerName} · ${pearls.toLocaleString()} 珍珠 · ${badgeCount} 枚徽章`,
      3000,
    );
  }, [badgeCount, pearls, playerName, showToast]);

  // Contextual RPG Dialogue Theater actions tailored to each NPC
  const dialogueActions: readonly DialogueActionSpec[] = useMemo(() => {
    if (!activeDialogueNpc) return [];
    const npc = activeDialogueNpc;
    const list: DialogueActionSpec[] = [];

    if (npc.action === 'heal') {
      list.push({
        id: 'heal',
        label: '启动精灵治疗仪',
        primary: true,
        onSelect: () => {
          setActiveDialogueNpc(null);
          stageCtrlRef.current?.setDialogueActive(false);
          if (onOpenHealMachine) {
            onOpenHealMachine();
          } else {
            stageCtrlRef.current?.playHealSparkle();
            stageCtrlRef.current?.showSpeechBubble('全队活力满满！');
            showToast('全队精灵体力与技能 PP 已完全恢复！', 3200);
          }
        },
      });
    }

    if (npc.action === 'stamp_exchange') {
      list.push({
        id: 'stamp_exchange',
        label: '邮票兑换所',
        primary: true,
        onSelect: () => {
          setActiveDialogueNpc(null);
          stageCtrlRef.current?.setDialogueActive(false);
          if (onOpenStampShop) {
            onOpenStampShop();
          } else {
            showToast('比尔邮票屋即将开放！', 3000);
          }
        },
      });
    }

    if (npc.action === 'quest' || npc.id.includes('xiaowu')) {
      list.push({
        id: 'story_play_current',
        label: `播放「${activeEpisode.label}」`,
        primary: true,
        onSelect: () => {
          setActiveDialogueNpc(null);
          stageCtrlRef.current?.setDialogueActive(false);
          onPlayStoryEpisode(activeEpisode.id);
        },
      });
      if (mapId === 'home') {
        list.push({
          id: 'go_route11',
          label: '前往 11 号公路',
          onSelect: () => {
            setActiveDialogueNpc(null);
            stageCtrlRef.current?.setDialogueActive(false);
            const ctrl = stageCtrlRef.current;
            if (ctrl?.walkToPortal('route11')) {
              ctrl.showSpeechBubble('走吧，去 11 号公路！');
            } else {
              onMapChange('route11');
            }
          },
        });
      }
      list.push({
        id: 'story_replay',
        label: '主线绘本',
        onSelect: () => {
          setActiveDialogueNpc(null);
          setStoryOpen(true);
        },
      });
    }

    if (npc.action === 'home_workshop') {
      list.push({
        id: 'ev_workshop',
        label: '打开精灵工坊',
        primary: true,
        onSelect: () => {
          setActiveDialogueNpc(null);
          stageCtrlRef.current?.setDialogueActive(false);
          onOpenEvWorkshop();
        },
      });
    }

    if (
      npc.action === 'king_war' ||
      npc.action === 'brawl' ||
      npc.action === 'tower' ||
      npc.action === 'tianji' ||
      npc.action === 'illusion'
    ) {
      const modeMap: Record<
        'king_war' | 'brawl' | 'tower' | 'tianji' | 'illusion',
        { mode: 'king_war' | 'dream_tower' | 'tianji' | 'illusion' | 'brawl'; label: string }
      > = {
        king_war: { mode: 'king_war', label: '进入王者之战' },
        tower: { mode: 'dream_tower', label: '进入梦幻之塔' },
        tianji: { mode: 'tianji', label: '进入田忌赛马' },
        illusion: { mode: 'illusion', label: '进入幻象大作战' },
        brawl: { mode: 'brawl', label: '进入精灵大乱斗' },
      };
      const target = modeMap[npc.action];
      list.push({
        id: `arena_${target.mode}`,
        label: target.label,
        primary: true,
        onSelect: () => {
          setActiveDialogueNpc(null);
          stageCtrlRef.current?.setDialogueActive(false);
          if (onOpenBattleCenter) {
            onOpenBattleCenter(target.mode);
          } else {
            showToast('对战中心挑战即将开启！', 2800);
          }
        },
      });
    } else if (npc.action === 'boss_challenge') {
      list.push({
        id: 'challenge',
        label: '挑战切磋',
        primary: true,
        onSelect: () => {
          setActiveDialogueNpc(null);
          stageCtrlRef.current?.setDialogueActive(false);
          if (onOpenBattleCenter) {
            onOpenBattleCenter('king_war');
          } else {
            showToast('强敌挑战即将开启！', 2800);
          }
        },
      });
    }

    list.push({
      id: 'close',
      label: npc.id.startsWith('lore_') ? '知道了' : '再见',
      primary: list.length === 0,
      onSelect: () => {
        setActiveDialogueNpc(null);
        setDialoguePortraitOverride(undefined);
      },
    });

    return list;
  }, [
    activeDialogueNpc,
    activeEpisode.id,
    activeEpisode.label,
    mapId,
    onMapChange,
    onOpenEvWorkshop,
    onOpenBattleCenter,
    onOpenHealMachine,
    onOpenStampShop,
    onPlayStoryEpisode,
    showToast,
  ]);

  // Top-Right Progressive Disclosure: Events Drawer tiles
  const eventsTiles: readonly DrawerTileSpec[] = useMemo(
    () => [
      {
        id: 'daily_checkin',
        label: dailyCheckedIn ? '每日福利' : '每日签到',
        iconPath: './assets/v2/overworld/mini_daily.png',
        testId: 'v2-ow-daily-checkin',
        highlight: !dailyCheckedIn,
        onClick: () => {
          if (onOpenDailyRewards) {
            setOpenDrawer(null);
            onOpenDailyRewards();
          } else {
            handleDailyCheckIn();
          }
        },
      },
      {
        id: 'daily_active',
        label: '训练师目标',
        iconPath: './assets/v2/overworld/icon_top_events.png',
        testId: 'v2-ow-open-goals',
        onClick: () => {
          setOpenDrawer(null);
          if (onOpenGoals) {
            onOpenGoals();
          } else {
            showToast('训练师目标即将开放！');
          }
        },
      },
      {
        id: 'event_center',
        label: '精灵孵蛋',
        iconPath: './assets/items/egg_gold.png',
        testId: 'v2-ow-open-hatchery',
        onClick: () => {
          setOpenDrawer(null);
          if (onOpenHatchery) {
            onOpenHatchery();
          } else {
            showToast('精灵孵蛋室即将开放！', 3000);
          }
        },
      },
      {
        id: 'quwan_news',
        label: '趣丸时报',
        iconPath: './assets/v2/overworld/mini_news.png',
        onClick: () => {
          setOpenDrawer(null);
          showToast('《趣丸时报》周刊将在 6.2 社区资讯开放！', 3000);
        },
      },
      {
        id: 'quiz',
        label: '百科答题',
        iconPath: './assets/v2/overworld/mini_quiz.png',
        onClick: () => {
          setOpenDrawer(null);
          showToast('精灵百科有奖问答将在 6.1 趣味玩法模块开放！', 3000);
        },
      },
    ],
    [dailyCheckedIn, handleDailyCheckIn, onOpenDailyRewards, onOpenGoals, onOpenHatchery, showToast],
  );

  // Top-Right Progressive Disclosure: Menu Drawer tiles (Social + System, ZERO dev jargon)
  const socialTiles: readonly DrawerTileSpec[] = useMemo(
    () => [
      {
        id: 'card',
        label: '训练师名片',
        iconPath: avatarSrc,
        onClick: handleOpenTrainerCard,
      },
      {
        id: 'friends',
        label: '伙伴好友',
        iconPath: './assets/v2/overworld/npc_xiaowu_v2.png',
        onClick: () => {
          setOpenDrawer(null);
          showToast('好友列表与拜访小屋将在 6.2 社交模块开放！', 3000);
        },
      },
      {
        id: 'rank',
        label: '排行榜',
        iconPath: './assets/v2/overworld/mini_rank.png',
        onClick: () => {
          setOpenDrawer(null);
          showToast('全服战力与图鉴排行榜将在 6.2 模块开放！', 3000);
        },
      },
      {
        id: 'mail',
        label: '信箱',
        iconPath: './assets/v2/overworld/mini_mail.png',
        onClick: () => {
          setOpenDrawer(null);
          showToast('训练师信箱暂无未读来信！', 2600);
        },
      },
    ],
    [avatarSrc, handleOpenTrainerCard, showToast],
  );

  const systemTiles: readonly DrawerTileSpec[] = useMemo(
    () => [
      {
        id: 'sound',
        label: muted ? '音效 关' : '音效 开',
        iconPath: muted
          ? './assets/v2/overworld/icon_sound_muted.png'
          : './assets/v2/overworld/icon_sound_on.png',
        testId: 'v2-ow-menu-sound',
        onClick: handleToggleMute,
      },
      {
        id: 'quality',
        label: QUALITY_LABEL[quality.preference],
        iconPath: './assets/v2/overworld/mini_settings.png',
        testId: 'v2-ow-menu-quality',
        onClick: handleCycleQuality,
      },
      {
        id: 'guide',
        label: '冒险指引',
        iconPath: './assets/v2/overworld/mini_quiz.png',
        testId: 'v2-ow-open-guide',
        onClick: () => {
          setOpenDrawer(null);
          if (onOpenGuide) {
            onOpenGuide();
          } else {
            showToast('冒险指引即将开放！');
          }
        },
      },
      {
        id: 'museum',
        label: '时光记忆',
        iconPath: './assets/v2/overworld/mini_news.png',
        testId: 'v2-ow-open-museum',
        onClick: () => {
          setOpenDrawer(null);
          if (onOpenMuseum) {
            onOpenMuseum();
          } else {
            showToast('时光记忆馆即将开放！');
          }
        },
      },
      {
        id: 'goals_sys',
        label: '成长目标',
        iconPath: './assets/v2/overworld/mini_rank.png',
        onClick: () => {
          setOpenDrawer(null);
          if (onOpenGoals) {
            onOpenGoals();
          } else {
            showToast('训练师目标即将开放！');
          }
        },
      },
      {
        id: 'feedback',
        label: '反馈箱',
        iconPath: './assets/v2/overworld/mini_feedback.png',
        onClick: () => {
          setOpenDrawer(null);
          showToast('反馈箱将在 6.3 系统设置中连通云端建议提交！', 3000);
        },
      },
    ],
    [
      handleCycleQuality,
      handleToggleMute,
      muted,
      onOpenGoals,
      onOpenGuide,
      onOpenMuseum,
      quality.preference,
      showToast,
    ],
  );

  // FIXED MUSCLE-MEMORY 6-SLOT DOCK: slots 1-5 NEVER move; Slot 6 flips in-place (`小屋` <-> `出门`)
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
        onClick: () => {
          if (onOpenParty) {
            onOpenParty();
          } else {
            showToast('精灵背包即将开放！');
          }
        },
      },
      {
        id: 'bag',
        label: '背包',
        iconPath: './assets/v2/overworld/dock_bag.png',
        testId: 'v2-ow-dock-bag',
        onClick: () => {
          if (onOpenBag) {
            onOpenBag();
          } else {
            showToast('随身背包即将开放！');
          }
        },
      },
      {
        id: 'dex',
        label: '图鉴',
        iconPath: './assets/v2/overworld/dock_dex.png',
        testId: 'v2-ow-dock-dex',
        onClick: () => {
          if (onOpenPokedex) {
            onOpenPokedex();
          } else {
            showToast('462 精灵宝典即将开放！');
          }
        },
      },
      {
        id: 'costume',
        label: '装扮',
        iconPath: './assets/v2/overworld/dock_costume.png',
        testId: 'v2-ow-dock-costume',
        onClick: () => {
          if (onOpenCostume) {
            onOpenCostume();
          } else {
            showToast('时尚制衣间即将开放！');
          }
        },
      },
      {
        id: 'shop',
        label: '商城',
        iconPath: './assets/v2/overworld/dock_shop.png',
        testId: 'v2-ow-dock-shop',
        onClick: () => {
          if (onOpenShop) {
            onOpenShop();
          } else {
            showToast('趣丸道具商城即将开放！');
          }
        },
      },
      slot6,
    ];
  }, [isHome, onMapChange, onOpenBag, onOpenCostume, onOpenParty, onOpenPokedex, onOpenShop, showToast]);

  const questTag = activeEpisode.chapter === 0 ? activeEpisode.label : activeEpisode.code;
  const questLabel =
    !activeEpisode.mapId || mapId === activeEpisode.mapId
      ? `${questTag}：${activeEpisode.title}`
      : `${questTag}：前往 ${activeEpisodeMapName ?? ''}`;

  const hudDimClass = isDialogueOpen ? ' v2-ow-hud--dimmed' : '';

  return (
    <div
      className={`v2-ow-root${isHome ? ' v2-ow-root--home' : ' v2-ow-root--world'}${quality.reducedMotionActive ? ' v2-ow-reduced' : ''}${hideHud ? ' v2-ow-root--hud-hidden' : ''}`}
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

      {/* Click-outside scrim when any Top-Right Drawer or Quick-Emote Popover is open */}
      {hasPopoverOpen && (
        <div
          className="v2-ow-popover-scrim"
          aria-hidden="true"
          onClick={closePopovers}
        />
      )}

      {/* ==================== TOP-CENTER: TRANSIENT 2.2s SUNLIT ARRIVAL RIBBON ==================== */}
      {arrivalBanner && !isDialogueOpen && !hasPopoverOpen && !storyOpen && !activeReward && (
        <div
          className={`v2-ow-arrival${arrivalBanner.phase === 'fading' ? ' v2-ow-arrival--fading' : ''}`}
          data-testid="v2-ow-arrival-banner"
          aria-live="polite"
        >
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-ow-arrival-bg"
            aria-hidden="true"
          />
          <span className="v2-ow-arrival-title">{arrivalBanner.name}</span>
          <span className="v2-ow-arrival-sub">{arrivalBanner.subtitle}</span>
        </div>
      )}

      {/* ==================== TOP-LEFT: SUNNY IDENTITY BAR + QUEST GUIDE + STORY BADGE ==================== */}
      <div className={`v2-ow-top-left${hudDimClass}`}>
        <button
          type="button"
          className="v2-ow-avatar-bar"
          data-testid="v2-ow-trainer-bar"
          aria-label="查看训练师名片"
          onClick={handleOpenTrainerCard}
        >
          <img
            src={assetUrl('./assets/v2/overworld/sunny_avatar_bar.png')}
            alt=""
            className="v2-ow-avatar-bar-bg"
            aria-hidden="true"
          />
          <span className="v2-ow-avatar-portrait" aria-hidden="true">
            <img src={assetUrl(avatarSrc)} alt="" className="v2-ow-avatar-img" />
          </span>
          <div className="v2-ow-avatar-meta">
            <span className="v2-ow-trainer-name">{playerName}</span>
            <span className={`v2-ow-trainer-stats${pearlPulse ? ' v2-ow-trainer-stats--pulse' : ''}`}>
              {displayedPearls.toLocaleString()} 珍珠 · {badgeCount} 徽章
            </span>
          </div>
        </button>

        <div className="v2-ow-quest-row">
          {!isCompactIndoorHud && (
            <button
              type="button"
              className="v2-ow-quest-pill"
              data-testid="v2-ow-quest-guide"
              onClick={handleQuestGuideClick}
            >
              <img
                src={assetUrl('./assets/v2/overworld/sunny_quest_pill.png')}
                alt=""
                className="v2-ow-pill-bg"
                aria-hidden="true"
              />
              <span className="v2-ow-quest-text">
                <span className="v2-ow-quest-star" aria-hidden="true">✦</span>
                <span>{questLabel}</span>
                <span className="v2-ow-quest-arrow" aria-hidden="true">▸</span>
              </span>
            </button>
          )}

          <button
            type="button"
            className="v2-ow-story-btn"
            data-testid="v2-ow-story-btn"
            aria-label="主线剧情手账"
            onClick={() => {
              try {
                audio.playSfx('click');
              } catch {
                // ignore
              }
              setOpenDrawer(null);
              setEmoteOpen(false);
              setStoryOpen(true);
            }}
          >
            <img
              src={assetUrl('./assets/v2/overworld/sunny_story_badge.png')}
              alt=""
              className="v2-ow-story-bg"
              aria-hidden="true"
            />
            <img
              src={assetUrl('./assets/v2/overworld/icon_story_scroll.png')}
              alt=""
              className="v2-ow-story-icon"
              aria-hidden="true"
            />
            <span className="v2-ow-story-label">
              <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-ow-badge-pill-bg" aria-hidden="true" />
              <span className="v2-ow-badge-pill-text">手账</span>
            </span>
          </button>
        </div>
      </div>

      {/* ==================== TOP-RIGHT: 2-ICON PROGRESSIVE DISCLOSURE (`活动` + `菜单`) ==================== */}
      <div className={`v2-ow-top-right${hudDimClass}`}>
        <div className="v2-ow-top-triggers">
          <button
            type="button"
            className={`v2-ow-top-btn${openDrawer === 'events' ? ' v2-ow-top-btn--open' : ''}`}
            data-testid="v2-ow-events-btn"
            aria-expanded={openDrawer === 'events'}
            onClick={() => {
              try {
                audio.playSfx('click');
              } catch {
                // ignore
              }
              stageCtrlRef.current?.clearTransientEffects();
              setEmoteOpen(false);
              setOpenDrawer((cur) => (cur === 'events' ? null : 'events'));
            }}
          >
            <span className="v2-ow-top-icon-wrap">
              <img
                src={assetUrl('./assets/v2/overworld/icon_top_events.png')}
                alt=""
                className="v2-ow-top-icon"
                aria-hidden="true"
              />
              {!dailyCheckedIn && (
                <span
                  className="v2-ow-top-dot"
                  data-testid="v2-ow-events-dot"
                  aria-label="有可领取签到奖励"
                />
              )}
            </span>
            <span className="v2-ow-top-label">
              <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-ow-badge-pill-bg" aria-hidden="true" />
              <span className="v2-ow-badge-pill-text">活动</span>
            </span>
          </button>

          <button
            type="button"
            className={`v2-ow-top-btn${openDrawer === 'menu' ? ' v2-ow-top-btn--open' : ''}`}
            data-testid="v2-ow-menu-btn"
            aria-expanded={openDrawer === 'menu'}
            onClick={() => {
              try {
                audio.playSfx('click');
              } catch {
                // ignore
              }
              stageCtrlRef.current?.clearTransientEffects();
              setEmoteOpen(false);
              setOpenDrawer((cur) => (cur === 'menu' ? null : 'menu'));
            }}
          >
            <span className="v2-ow-top-icon-wrap">
              <img
                src={assetUrl('./assets/v2/overworld/sunny_story_badge.png')}
                alt=""
                className="v2-ow-top-menu-plate"
                aria-hidden="true"
              />
              <img
                src={assetUrl('./assets/v2/overworld/icon_top_menu.png')}
                alt=""
                className="v2-ow-top-icon v2-ow-top-icon--bright"
                aria-hidden="true"
              />
            </span>
            <span className="v2-ow-top-label">
              <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-ow-badge-pill-bg" aria-hidden="true" />
              <span className="v2-ow-badge-pill-text">菜单</span>
            </span>
          </button>
        </div>

        {/* Sunny 3-Band Unstretched Events Drawer (Featured Daily Hero + 2×2 Tilted Stickers) */}
        {openDrawer === 'events' && (
          <div
            className="v2-ow-drawer v2-ow-drawer--events"
            role="menu"
            aria-label="活动与福利"
            data-testid="v2-ow-events-drawer"
          >
            <div className="v2-ow-drawer-chrome" aria-hidden="true">
              <img src={assetUrl('./assets/v2/overworld/sunny_drawer_top.png')} alt="" className="v2-ow-drawer-band-top" />
              <img src={assetUrl('./assets/v2/overworld/sunny_drawer_mid.png')} alt="" className="v2-ow-drawer-band-mid" />
              <img src={assetUrl('./assets/v2/overworld/sunny_drawer_bot.png')} alt="" className="v2-ow-drawer-band-bot" />
            </div>
            <div className="v2-ow-drawer-header">活动与福利</div>
            <div className="v2-ow-drawer-body">
              {eventsTiles[0] && (
                <div className="v2-ow-hero-tile-wrap">
                  <button
                    type="button"
                    role="menuitem"
                    className={`v2-ow-hero-tile${eventsTiles[0].highlight ? ' v2-ow-hero-tile--hot' : ''}`}
                    data-testid={eventsTiles[0].testId}
                    onClick={eventsTiles[0].onClick}
                  >
                    <img
                      src={assetUrl(
                        eventsTiles[0].highlight
                          ? './assets/v2/story/story_cta_amber.png'
                          : './assets/v2/overworld/sunny_drawer_tile.png',
                      )}
                      alt=""
                      className="v2-ow-hero-tile-bg"
                      aria-hidden="true"
                    />
                    <img
                      src={assetUrl(eventsTiles[0].iconPath)}
                      alt=""
                      className="v2-ow-hero-tile-icon"
                      aria-hidden="true"
                    />
                    <span className="v2-ow-hero-tile-label">{eventsTiles[0].label}</span>
                    {eventsTiles[0].highlight && (
                      <span className="v2-ow-hero-bonus">+500 珍珠</span>
                    )}
                    {eventsTiles[0].highlight && (
                      <span
                        className="v2-ow-tile-dot"
                        data-testid={`${eventsTiles[0].testId ?? 'daily'}-dot`}
                        aria-label="可领取"
                      />
                    )}
                  </button>
                </div>
              )}
              <div className="v2-ow-drawer-grid">
                {eventsTiles.slice(1).map((tile, idx) => (
                  <div
                    key={tile.id}
                    className={`v2-ow-tile-tilt ${idx % 2 === 0 ? 'v2-ow-tile-tilt--l' : 'v2-ow-tile-tilt--r'}`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className="v2-ow-drawer-tile"
                      data-testid={tile.testId}
                      onClick={tile.onClick}
                    >
                      <img
                        src={assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}
                        alt=""
                        className="v2-ow-tile-bg"
                        aria-hidden="true"
                      />
                      <img src={assetUrl(tile.iconPath)} alt="" className="v2-ow-tile-icon" aria-hidden="true" />
                      <span className="v2-ow-tile-label">{tile.label}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Sunny 3-Band Unstretched Menu Drawer (Painted Section Bookmarks + Lively Tilted Stickers) */}
        {openDrawer === 'menu' && (
          <div
            className="v2-ow-drawer v2-ow-drawer--menu"
            role="menu"
            aria-label="社交与系统菜单"
            data-testid="v2-ow-menu-drawer"
          >
            <div className="v2-ow-drawer-chrome" aria-hidden="true">
              <img src={assetUrl('./assets/v2/overworld/sunny_drawer_top.png')} alt="" className="v2-ow-drawer-band-top" />
              <img src={assetUrl('./assets/v2/overworld/sunny_drawer_mid.png')} alt="" className="v2-ow-drawer-band-mid" />
              <img src={assetUrl('./assets/v2/overworld/sunny_drawer_bot.png')} alt="" className="v2-ow-drawer-band-bot" />
            </div>
            <div className="v2-ow-drawer-header">社交与系统</div>
            <div className="v2-ow-drawer-body">
              <div className="v2-ow-section-tag">
                <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-ow-section-tag-bg" aria-hidden="true" />
                <span className="v2-ow-section-tag-text">社交广场</span>
              </div>
              {socialTiles[0] && (
                <div className="v2-ow-hero-tile-wrap">
                  <button
                    type="button"
                    role="menuitem"
                    className="v2-ow-hero-tile v2-ow-hero-tile--sky"
                    onClick={socialTiles[0].onClick}
                  >
                    <img
                      src={assetUrl('./assets/v2/story/story_choice_sky.png')}
                      alt=""
                      className="v2-ow-hero-tile-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-ow-menu-bust">
                      <img src={assetUrl(socialTiles[0].iconPath)} alt="" className="v2-ow-menu-bust-img" aria-hidden="true" />
                    </span>
                    <span className="v2-ow-hero-tile-label v2-ow-hero-tile-label--sky">{socialTiles[0].label}</span>
                    <span className="v2-ow-hero-bonus">{badgeCount} 徽章</span>
                  </button>
                </div>
              )}
              <div className="v2-ow-drawer-grid v2-ow-drawer-grid--three">
                {socialTiles.slice(1).map((tile, idx) => (
                  <div
                    key={tile.id}
                    className={`v2-ow-tile-tilt ${idx % 2 === 0 ? 'v2-ow-tile-tilt--l' : 'v2-ow-tile-tilt--r'}`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className="v2-ow-drawer-tile v2-ow-drawer-tile--compact"
                      data-testid={tile.testId}
                      onClick={tile.onClick}
                    >
                      <img
                        src={assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}
                        alt=""
                        className="v2-ow-tile-bg"
                        aria-hidden="true"
                      />
                      {tile.id === 'friends' ? (
                        <span className="v2-ow-mini-bust">
                          <img src={assetUrl(tile.iconPath)} alt="" className="v2-ow-mini-bust-img" aria-hidden="true" />
                        </span>
                      ) : (
                        <img src={assetUrl(tile.iconPath)} alt="" className="v2-ow-tile-icon" aria-hidden="true" />
                      )}
                      <span className="v2-ow-tile-label">{tile.label}</span>
                    </button>
                  </div>
                ))}
              </div>

              <div className="v2-ow-section-tag v2-ow-section-tag--gap">
                <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-ow-section-tag-bg" aria-hidden="true" />
                <span className="v2-ow-section-tag-text">冒险偏好</span>
              </div>
              <div className="v2-ow-drawer-grid">
                {systemTiles.map((tile, idx) => {
                  const isToggle = tile.id === 'sound' || tile.id === 'quality';
                  const toggleStateText =
                    tile.id === 'sound'
                      ? muted
                        ? '关'
                        : '开'
                      : tile.id === 'quality'
                        ? QUALITY_LABEL[quality.preference].replace('画质', '')
                        : null;
                  const displayLabel =
                    tile.id === 'sound' ? '音效' : tile.id === 'quality' ? '画质' : tile.label;
                  return (
                    <div
                      key={tile.id}
                      className={`v2-ow-tile-tilt ${idx % 2 === 0 ? 'v2-ow-tile-tilt--r' : 'v2-ow-tile-tilt--l'}`}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className={`v2-ow-drawer-tile${isToggle ? ' v2-ow-drawer-tile--toggle' : ''}`}
                        data-testid={tile.testId}
                        onClick={tile.onClick}
                      >
                        <img
                          src={assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}
                          alt=""
                          className="v2-ow-tile-bg"
                          aria-hidden="true"
                        />
                        <img src={assetUrl(tile.iconPath)} alt="" className="v2-ow-tile-icon" aria-hidden="true" />
                        <span className="v2-ow-tile-label">{displayLabel}</span>
                        {toggleStateText && (
                          <span
                            className={`v2-ow-toggle-badge${tile.id === 'sound' && muted ? ' v2-ow-toggle-badge--off' : ''}`}
                          >
                            <img
                              src={assetUrl(
                                tile.id === 'sound' && muted
                                  ? './assets/v2/story/tab_preview_amber.png'
                                  : './assets/v2/story/tab_idle_sky.png',
                              )}
                              alt=""
                              className="v2-ow-toggle-badge-bg"
                              aria-hidden="true"
                            />
                            <span className="v2-ow-toggle-badge-text">{toggleStateText}</span>
                          </span>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ==================== HOME RIGHT-EDGE SINGLE-PURPOSE ICON RAIL (2014 AUTHENTIC) ==================== */}
      {isHome && !hideHud && !isDialogueOpen && onOpenHomeFeature && (
        <aside
          className="v2-ow-home-rail"
          aria-label="我的小屋快捷设施"
          data-testid="v2-ow-home-rail"
        >
          {(
            [
              { key: 'wheel', label: '努力转', icon: './assets/items/ev_fruit.png' },
              { key: 'iv', label: '个体', icon: './assets/items/iv_stone.png' },
              { key: 'nature', label: '性格', icon: './assets/items/nature_tonic.png' },
              { key: 'charm', label: '护符', icon: './assets/items/quality_capsule.png' },
              { key: 'breed', label: '繁殖', icon: './assets/items/egg_silver.png' },
              { key: 'hatchery', label: '孵蛋', icon: './assets/items/egg_gold.png' },
              { key: 'badges', label: '勋章', icon: './assets/v2/overworld/icon_top_events.png' },
              { key: 'daily', label: '福利', icon: './assets/v2/overworld/icon_pearl_reward.png' },
            ] as const
          ).map((entry) => (
            <button
              key={entry.key}
              type="button"
              className="v2-ow-home-rail-btn"
              data-testid={`v2-ow-home-${entry.key}`}
              onClick={() => {
                try {
                  audio.playSfx('click');
                } catch {
                  // ignore
                }
                setOpenDrawer(null);
                onOpenHomeFeature(entry.key);
              }}
            >
              <img
                src={assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}
                alt=""
                className="v2-ow-home-rail-bg"
                aria-hidden="true"
              />
              <img src={assetUrl(entry.icon)} alt="" className="v2-ow-home-rail-icon" aria-hidden="true" />
              <span className="v2-ow-home-rail-label">{entry.label}</span>
            </button>
          ))}
        </aside>
      )}

      {/* ==================== MANOR RIGHT-EDGE SINGLE-PURPOSE ICON RAIL ==================== */}
      {mapId === 'manor' && !hideHud && !isDialogueOpen && onOpenManorFeature && (
        <aside
          className="v2-ow-home-rail v2-ow-home-rail--single"
          aria-label="精灵庄园快捷设施"
          data-testid="v2-ow-manor-rail"
        >
          {(
            [
              { key: 'summon', label: '召唤阵', icon: './assets/items/quality_capsule.png' },
              { key: 'farm', label: '种植田', icon: './assets/items/ev_fruit.png' },
              { key: 'cook', label: '厨房', icon: './assets/items/donut_mid.png' },
              { key: 'flip', label: '翻牌', icon: './assets/v2/overworld/icon_top_events.png' },
            ] as const
          ).map((entry) => (
            <button
              key={entry.key}
              type="button"
              className="v2-ow-home-rail-btn"
              data-testid={`v2-ow-manor-${entry.key}`}
              onClick={() => {
                try {
                  audio.playSfx('click');
                } catch {
                  // ignore
                }
                setOpenDrawer(null);
                onOpenManorFeature(entry.key);
              }}
            >
              <img
                src={assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}
                alt=""
                className="v2-ow-home-rail-bg"
                aria-hidden="true"
              />
              <img src={assetUrl(entry.icon)} alt="" className="v2-ow-home-rail-icon" aria-hidden="true" />
              <span className="v2-ow-home-rail-label">{entry.label}</span>
            </button>
          ))}
        </aside>
      )}

      {/* ==================== BATTLE CENTER RIGHT-EDGE SINGLE-PURPOSE ICON RAIL ==================== */}
      {mapId === 'battle_center' && !hideHud && !isDialogueOpen && onOpenBattleCenter && (
        <aside
          className="v2-ow-home-rail v2-ow-home-rail--single"
          aria-label="对战中心五大赛事"
          data-testid="v2-ow-arena-rail"
        >
          {(
            [
              { key: 'king_war', label: '王者战', icon: './assets/v2/badges/badge_victory.png' },
              { key: 'dream_tower', label: '梦幻塔', icon: './assets/v2/badges/badge_elite_earth.png' },
              { key: 'tianji', label: '田忌赛', icon: './assets/v2/badges/badge_earth.png' },
              { key: 'illusion', label: '幻象战', icon: './assets/v2/badges/badge_steel.png' },
              { key: 'brawl', label: '大乱斗', icon: './assets/v2/badges/badge_flame.png' },
            ] as const
          ).map((entry) => (
            <button
              key={entry.key}
              type="button"
              className="v2-ow-home-rail-btn"
              data-testid={`v2-ow-arena-${entry.key}`}
              onClick={() => {
                try {
                  audio.playSfx('click');
                } catch {
                  // ignore
                }
                setOpenDrawer(null);
                onOpenBattleCenter(entry.key);
              }}
            >
              <img
                src={assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}
                alt=""
                className="v2-ow-home-rail-bg"
                aria-hidden="true"
              />
              <img src={assetUrl(entry.icon)} alt="" className="v2-ow-home-rail-icon" aria-hidden="true" />
              <span className="v2-ow-home-rail-label">{entry.label}</span>
            </button>
          ))}
        </aside>
      )}

      {/* ==================== SINGLE-LINE PICKUP / STATUS TOAST (NEVER FOR NPC DIALOGUE) ==================== */}
      {toastMsg && !isDialogueOpen && (
        <div className="v2-ow-toast" role="status" aria-live="polite" data-testid="v2-ow-toast">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_quest_pill.png')}
            alt=""
            className="v2-ow-pill-bg"
            aria-hidden="true"
          />
          <span className="v2-ow-toast-text">{toastMsg}</span>
        </div>
      )}

      {/* ==================== BOTTOM HUD BAND (CHAT + EMOTES + COMPASS + FIXED 6-SLOT DOCK) ==================== */}
      <footer className={`v2-ow-bottom-band${hudDimClass}`}>
        <div className="v2-ow-chat-wrap">
          {emoteOpen && (
            <div
              className="v2-ow-emote-popover"
              role="menu"
              aria-label="快捷气泡表情"
              data-testid="v2-ow-emote-popover"
            >
              <div className="v2-ow-drawer-chrome" aria-hidden="true">
                <img src={assetUrl('./assets/v2/overworld/sunny_drawer_top.png')} alt="" className="v2-ow-drawer-band-top" />
                <img src={assetUrl('./assets/v2/overworld/sunny_drawer_mid.png')} alt="" className="v2-ow-drawer-band-mid" />
                <img src={assetUrl('./assets/v2/overworld/sunny_drawer_bot.png')} alt="" className="v2-ow-drawer-band-bot" />
              </div>
              <div className="v2-ow-drawer-header">快捷表情</div>
              <div className="v2-ow-emote-grid">
                {QUICK_EMOTES.map((em) => (
                  <button
                    key={em.id}
                    type="button"
                    role="menuitem"
                    className="v2-ow-emote-pill"
                    data-testid={`v2-ow-emote-${em.id}`}
                    onClick={() => handleSelectEmote(em.bubble)}
                  >
                    <img
                      src={assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}
                      alt=""
                      className="v2-ow-tile-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-ow-emote-text">{em.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <form className="v2-ow-chat-bar" onSubmit={handleSendChat}>
            <img
              src={assetUrl('./assets/v2/overworld/sunny_chat_bar.png')}
              alt=""
              className="v2-ow-chat-bg"
              aria-hidden="true"
            />
            <button
              type="button"
              className="v2-ow-emote-btn"
              data-testid="v2-ow-emote-toggle"
              aria-label="打开快捷表情"
              aria-expanded={emoteOpen}
              onClick={() => {
                try {
                  audio.playSfx('click');
                } catch {
                  // ignore
                }
                setOpenDrawer(null);
                setEmoteOpen((cur) => !cur);
              }}
            >
              <img
                src={assetUrl('./assets/v2/story/emote_sparkle.png')}
                alt=""
                className="v2-ow-emote-icon"
                aria-hidden="true"
              />
            </button>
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
        </div>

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
            closePopovers();
            onOpenWorldMap();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/hud_world_compass.png')}
            alt=""
            className="v2-ow-compass-img"
            aria-hidden="true"
          />
          <span className="v2-ow-compass-label">
            <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-ow-badge-pill-bg" aria-hidden="true" />
            <span className="v2-ow-badge-pill-text">世界地图</span>
          </span>
        </button>

        {/* Bottom-Right: Sunny Cream & Sky-Blue Dock Tray with 6 Fixed Freestanding Icons */}
        <nav
          className="v2-ow-dock"
          aria-label="冒险功能栏"
          data-testid="v2-ow-dock"
        >
          <img
            src={assetUrl('./assets/v2/overworld/sunny_dock_tray.png')}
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

      {/* ==================== 3.2 SUNNY DUAL-ACTOR RPG DIALOGUE THEATER ==================== */}
      {activeDialogueNpc && (
        <DialogueTheaterV2
          npc={activeDialogueNpc}
          playerGender={playerGender}
          followSpeciesId={followSpeciesId}
          portraitOverridePath={dialoguePortraitOverride}
          reducedMotion={quality.reducedMotionActive}
          actions={dialogueActions}
          onClose={() => {
            setActiveDialogueNpc(null);
            setDialoguePortraitOverride(undefined);
          }}
        />
      )}

      {/* ==================== 3.3 MAIN STORY 10-CHAPTER × 90-EPISODE JOURNAL ==================== */}
      {storyOpen && (
        <StoryJournalV2
          currentMapId={mapId}
          playerGender={playerGender}
          storyState={storyState}
          onPlayEpisode={onPlayStoryEpisode}
          onNavigateMap={onMapChange}
          onClose={() => setStoryOpen(false)}
        />
      )}

      {/* ==================== REUSABLE SUNNY REWARD CELEBRATION OVERLAY ==================== */}
      {activeReward && (
        <RewardCelebrationV2
          reward={activeReward}
          reducedMotion={quality.reducedMotionActive}
          variant="sunny"
          onDismiss={() => {
            if (activeReward.items.some((it) => it.kind === 'pearl')) {
              stageCtrlRef.current?.playRewardFlyToHud(8);
            }
            setActiveReward(null);
          }}
        />
      )}
    </div>
  );
};

export default OverworldV2;
