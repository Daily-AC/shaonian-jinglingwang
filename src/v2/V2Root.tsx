/**
 * Clean-Room V2 Application Root (`?v2=1`).
 *
 * Strictly isolated from V1 UI components and V1 CSS (enforced by ESLint).
 * Default entry opens the current active V2 milestone cleanly with zero dev chrome
 * overlaid on the game screen; closing via ESC / close button reveals the V2
 * milestone launcher & QA state controls (quality tiers, reduced motion, locked/error states).
 */

import { HARBOR_SCENE } from '../data/scenery.ts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Container, Graphics, Sprite } from 'pixi.js';
import type { MapId, ServerDef, SpriteInstance } from '../data/types.ts';
import type { StarterId } from '../data/sprites.ts';
import { getStoryEpisode, STORY_EPISODES } from '../data/storyEpisodes.ts';
import { MAIN_QUESTS, MAPS } from '../data/world.ts';
import { SaveSyncManager } from '../engine/saveSync.ts';
import { bindPageAccount } from '../engine/pageAccount.ts';
import { exportSaveJson } from '../engine/save.ts';
import { onSessionReplaced } from '../engine/api.ts';
import { isStoryBattleWon, markStoryBattleWon, recordStoryChoice } from '../engine/storyProgress.ts';
import { readSlotStory, writeSlotStory } from '../engine/storySave.ts';
import { assetUrl } from '../utils/assetUrl.ts';
import {
  createV2PixiStage,
  getV2TextureCacheSize,
  loadV2Texture,
  type V2PixiStageHandle,
  type V2RendererBackend,
} from './runtime/pixiApp.ts';
import {
  isOverworldSceneWarm,
  prewarmOverworldScene,
} from './runtime/scenePrewarmer.ts';
import { prewarmWorldMapTextures } from './screens/worldMapStage.ts';
import {
  createV2Timeline,
  getV2QualityState,
  initV2QualityManager,
  setV2QualityPreference,
  setV2ReducedMotionPref,
  subscribeV2Quality,
  type V2QualityPreference,
  type V2QualityState,
} from './runtime/qualityManager.ts';
import {
  getAnchorCatalogCount,
  resolveSpritePlacement,
} from './runtime/spriteAnchors.ts';
import { BattleV2 } from './battle/BattleV2.tsx';
import {
  V2_BATTLE_PRESETS,
  V2_BATTLE_PRESET_BY_ID,
  type V2BattleCompleteResult,
  type V2BattleMode,
  type V2BattlePreset,
} from './battle/battleTypes.ts';
import type { AuthResponse, SaveSlotSummary, SaveSlotsTuple } from '../../shared/protocol.ts';
import { AuthHallV2 } from './onboarding/AuthHallV2.tsx';
import {
  buildDemoCharSlots,
  CharSelectV2,
  type NewTrainerDraft,
} from './onboarding/CharSelectV2.tsx';
import { LoadingV2, type LoadingV2PresetState } from './onboarding/LoadingV2.tsx';
import { ServerSelectV2 } from './onboarding/ServerSelectV2.tsx';
import { SplashV2, type SplashInfoOverlayKey } from './onboarding/SplashV2.tsx';
import { PrologueV2 } from './ceremony/PrologueV2.tsx';
import { StarterSelectV2 } from './ceremony/StarterSelectV2.tsx';
import { OverworldV2 } from './overworld/OverworldV2.tsx';
import {
  RewardCelebrationV2,
  type RewardCelebrationPayload,
} from './overworld/RewardCelebrationV2.tsx';
import {
  StoryEpisodePlayerV2,
  type StoryPlayerEntryMode,
} from './overworld/StoryEpisodePlayerV2.tsx';
import {
  buildStoryBattlePreset,
  completeV2StoryEpisode,
  type V2StoryCompletionResult,
  type V2StoryState,
} from './overworld/storyRuntime.ts';
import {
  BattleDefeatPlate,
  BattleVictoryPlate,
} from './postbattle/BattleSettlementV2.tsx';
import { EvAllocatorV2 } from './postbattle/EvAllocatorV2.tsx';
import { MegaEvoV2 } from './postbattle/MegaEvoV2.tsx';
import {
  buildDemoDefeatSummary,
  buildDemoEvParty,
  buildDemoVictorySummary,
} from './postbattle/postBattleTypes.ts';
import { WorldMapV2 } from './screens/WorldMapV2.tsx';
import { WORLD_MAP_LANDMARK_BY_ID } from './screens/worldMapData.ts';
import { PartyV2, type PartyV2Tab } from './party/PartyV2.tsx';
import { PokedexV2, type PokedexV2Tab } from './dex/PokedexV2.tsx';
import { GoalsV2, GuideV2, MuseumV2 } from './dex/GoalsAndGuideV2.tsx';
import { HomeWorkshopV2, type HomeWorkshopV2Tab } from './workshop/HomeWorkshopV2.tsx';
import { EggHatcheryV2, HealMachineV2 } from './workshop/HealAndHatcheryV2.tsx';
import { BagV2, BillStampShopV2, ItemShopV2 } from './shop/BagAndShopV2.tsx';
import { CostumeRoomV2 } from './shop/CostumeRoomV2.tsx';
import { SummonCircleV2 } from './manor/SummonCircleV2.tsx';
import { ManorCookV2, ManorFarmV2 } from './manor/ManorFarmCookV2.tsx';
import { ManorFlipCardV2 } from './manor/ManorFlipCardV2.tsx';
import {
  BrawlArenaV2,
  DreamTowerV2,
  IllusionSpaceV2,
  KingBattleV2,
  TianjiRaceV2,
  type BattleCenterLaunchPayload,
  type BattleCenterModeId,
} from './arena/BattleCenterV2.tsx';
import { getDreamTowerFloorBonusExp } from './arena/battleCenterPresets.ts';
import {
  createV2ActiveSave,
  getV2FollowSpeciesId,
  type V2SaveState,
} from './runtime/v2SaveKernel.ts';
import {
  alignPartyUpdate,
  applyV2BattleResultToSave,
  buildLiveWildBattlePreset,
  createV2CloudStarterSlot,
  loadV2CloudSlot,
  probeV2CloudSession,
  refreshV2CloudSlots,
} from './runtime/v2CloudBridge.ts';
import { V2SystemGuards, type V2SystemGuardState } from './system/V2SystemGuards.tsx';
import './v2-base.css';

const STAGE_W = 1280;
const STAGE_H = 720;

type V2ScreenMode =
  | 'splash'
  | 'login'
  | 'register'
  | 'char_select'
  | 'server_select'
  | 'prologue'
  | 'starter_select'
  | 'loading'
  | 'world_hud'
  | 'home_hud'
  | 'story_player'
  | 'battle'
  | 'world_map'
  | 'victory'
  | 'defeat'
  | 'ev_allocator'
  | 'mega_evo'
  | 'hub'
  | 'phase0';

function isProdLockdown(): boolean {
  return import.meta.env.VITE_PROD_LOCKDOWN === '1';
}

function isLabPublic(): boolean {
  return !isProdLockdown() && import.meta.env.VITE_LAB_PUBLIC === '1';
}

function readInitialV2Mode(): V2ScreenMode {
  if (typeof window === 'undefined') return 'battle';
  if (isProdLockdown()) return 'splash';
  const raw = new URLSearchParams(window.location.search).get('screen');
  if (raw === 'splash') return 'splash';
  if (raw === 'login') return 'login';
  if (raw === 'register') return 'register';
  if (raw === 'char_select') return 'char_select';
  if (raw === 'server_select') return 'server_select';
  if (raw === 'prologue') return 'prologue';
  if (raw === 'starter_select') return 'starter_select';
  if (raw === 'loading') return 'loading';
  if (raw === 'world_hud') return 'world_hud';
  if (raw === 'home_hud') return 'home_hud';
  if (
    raw === 'party' ||
    raw === 'storage' ||
    raw === 'skill_awaken' ||
    raw === 'pokedex' ||
    raw === 'goals' ||
    raw === 'guide' ||
    raw === 'museum' ||
    raw === 'workshop' ||
    raw === 'heal' ||
    raw === 'hatchery' ||
    raw === 'bag' ||
    raw === 'shop' ||
    raw === 'stamp_shop' ||
    raw === 'costume'
  ) {
    return 'home_hud';
  }
  if (
    raw === 'summon_circle' ||
    raw === 'manor_farm' ||
    raw === 'manor_cook' ||
    raw === 'manor_flip' ||
    raw === 'dream_tower' ||
    raw === 'king_war' ||
    raw === 'tianji' ||
    raw === 'illusion' ||
    raw === 'brawl'
  ) {
    return 'world_hud';
  }
  if (raw === 'story_player') return 'story_player';
  if (raw === 'phase0') return 'phase0';
  if (raw === 'hub') return 'hub';
  if (raw === 'world_map') return 'world_map';
  if (raw === 'victory') return 'victory';
  if (raw === 'defeat') return 'defeat';
  if (raw === 'ev_allocator') return 'ev_allocator';
  if (raw === 'mega_evo') return 'mega_evo';
  if (raw === 'battle') return 'battle';
  return isLabPublic() ? 'hub' : 'splash';
}

function readIsQaMode(): boolean {
  if (typeof window === 'undefined' || isProdLockdown()) return false;
  if (isLabPublic()) return true;
  const params = new URLSearchParams(window.location.search);
  const screen = params.get('screen');
  return params.get('qa') === '1' || screen === 'hub' || screen === 'phase0';
}

function readInitialPartyOverlay(): {
  open: boolean;
  view: 'party' | 'storage' | 'skill_awaken';
  tab: PartyV2Tab;
} {
  if (typeof window === 'undefined' || isProdLockdown()) return { open: false, view: 'party', tab: 'info' };
  const params = new URLSearchParams(window.location.search);
  const rawScreen = params.get('screen');
  const rawTab = params.get('tab');
  const tab: PartyV2Tab =
    rawTab === 'stats' || rawTab === 'skills' || rawTab === 'items' ? rawTab : 'info';
  if (rawScreen === 'party') return { open: true, view: 'party', tab };
  if (rawScreen === 'storage') return { open: true, view: 'storage', tab };
  if (rawScreen === 'skill_awaken') return { open: true, view: 'skill_awaken', tab: 'skills' };
  return { open: false, view: 'party', tab: 'info' };
}

function readInitialDexOverlay(): {
  kind: 'none' | 'pokedex' | 'goals' | 'guide' | 'museum';
  tab: PokedexV2Tab;
} {
  if (typeof window === 'undefined' || isProdLockdown()) return { kind: 'none', tab: 'wiki' };
  const params = new URLSearchParams(window.location.search);
  const rawScreen = params.get('screen');
  const rawTab = params.get('tab');
  const tab: PokedexV2Tab =
    rawTab === 'archive' || rawTab === 'helper' || rawTab === 'milestones' ? rawTab : 'wiki';
  if (rawScreen === 'pokedex') return { kind: 'pokedex', tab };
  if (rawScreen === 'goals') return { kind: 'goals', tab: 'wiki' };
  if (rawScreen === 'guide') return { kind: 'guide', tab: 'wiki' };
  if (rawScreen === 'museum') return { kind: 'museum', tab: 'wiki' };
  return { kind: 'none', tab: 'wiki' };
}

function readInitialWorkshopOverlay(): {
  kind: 'none' | 'workshop' | 'heal' | 'hatchery';
  tab: HomeWorkshopV2Tab;
} {
  if (typeof window === 'undefined' || isProdLockdown()) return { kind: 'none', tab: 'wheel' };
  const params = new URLSearchParams(window.location.search);
  const rawScreen = params.get('screen');
  const rawTab = params.get('tab');
  const tab: HomeWorkshopV2Tab =
    rawTab === 'iv' ||
    rawTab === 'nature' ||
    rawTab === 'charm' ||
    rawTab === 'breed' ||
    rawTab === 'badges' ||
    rawTab === 'daily'
      ? rawTab
      : 'wheel';
  if (rawScreen === 'workshop') return { kind: 'workshop', tab };
  if (rawScreen === 'heal') return { kind: 'heal', tab: 'wheel' };
  if (rawScreen === 'hatchery') return { kind: 'hatchery', tab: 'wheel' };
  return { kind: 'none', tab: 'wheel' };
}

function readInitialShopOverlay(): {
  kind: 'none' | 'bag' | 'shop' | 'stamp_shop' | 'costume';
  shopTab: 'supply' | 'growth' | 'sell';
  costumePreviewId?: string;
} {
  if (typeof window === 'undefined' || isProdLockdown()) return { kind: 'none', shopTab: 'supply' };
  const params = new URLSearchParams(window.location.search);
  const rawScreen = params.get('screen');
  const rawTab = params.get('tab');
  const shopTab: 'supply' | 'growth' | 'sell' =
    rawTab === 'growth' || rawTab === 'sell' ? rawTab : 'supply';
  const preview = params.get('preview') ?? undefined;
  if (rawScreen === 'bag') return { kind: 'bag', shopTab };
  if (rawScreen === 'shop') return { kind: 'shop', shopTab };
  if (rawScreen === 'stamp_shop') return { kind: 'stamp_shop', shopTab };
  if (rawScreen === 'costume') return { kind: 'costume', shopTab, costumePreviewId: preview };
  return { kind: 'none', shopTab: 'supply' };
}

type ManorOverlayKind = 'none' | 'summon' | 'farm' | 'cook' | 'flip';
type ArenaOverlayKind = 'none' | BattleCenterModeId;

function readInitialManorOverlay(): ManorOverlayKind {
  if (typeof window === 'undefined' || isProdLockdown()) return 'none';
  const raw = new URLSearchParams(window.location.search).get('screen');
  if (raw === 'summon_circle') return 'summon';
  if (raw === 'manor_farm') return 'farm';
  if (raw === 'manor_cook') return 'cook';
  if (raw === 'manor_flip') return 'flip';
  return 'none';
}

function readInitialArenaOverlay(): ArenaOverlayKind {
  if (typeof window === 'undefined' || isProdLockdown()) return 'none';
  const raw = new URLSearchParams(window.location.search).get('screen');
  if (
    raw === 'dream_tower' ||
    raw === 'king_war' ||
    raw === 'tianji' ||
    raw === 'illusion' ||
    raw === 'brawl'
  ) {
    return raw;
  }
  return 'none';
}

function readInitialMapId(mode: V2ScreenMode): MapId {
  if (mode === 'home_hud') return 'home';
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('map');
    if (raw && raw in MAPS) return raw as MapId;
    if (!isProdLockdown()) {
      const sc = params.get('screen');
      if (sc === 'summon_circle' || sc === 'manor_farm' || sc === 'manor_cook' || sc === 'manor_flip') {
        return 'manor';
      }
      if (sc === 'dream_tower' || sc === 'king_war' || sc === 'tianji' || sc === 'illusion' || sc === 'brawl') {
        return 'battle_center';
      }
    }
  }
  return mode === 'world_hud' ? 'shanbei' : 'shanbei';
}

function readInitialPrologueAct(): 0 | 1 | 2 | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('act');
  if (raw === '0') return 0;
  if (raw === '1') return 1;
  if (raw === '2') return 2;
  return null;
}

function readInitialStarterId(): StarterId {
  if (typeof window === 'undefined') return 'huoxintu';
  const raw = new URLSearchParams(window.location.search).get('starter');
  if (raw === 'huoxintu' || raw === 'boboxiong' || raw === 'youyalu') return raw;
  return 'huoxintu';
}

function readInitialSplashInfo(): SplashInfoOverlayKey | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('info');
  if (raw === 'fav' || raw === 'desktop' || raw === 'parents') return raw;
  return null;
}

function readInitialLoadingPreset(): LoadingV2PresetState {
  if (typeof window === 'undefined') return 'loading';
  const raw = new URLSearchParams(window.location.search).get('state');
  if (raw === 'mid' || raw === 'complete' || raw === 'error' || raw === 'live') return raw;
  return 'loading';
}

function readInitialLoadingProgress(): number {
  if (typeof window === 'undefined') return 64;
  const raw = Number(new URLSearchParams(window.location.search).get('progress'));
  return Number.isFinite(raw) && raw > 0 ? Math.max(5, Math.min(95, raw)) : 64;
}

function readInitialLoadingBackdrop(): string {
  if (typeof window === 'undefined') return './assets/maps/splash_cover.jpg';
  const raw = new URLSearchParams(window.location.search).get('backdrop');
  if (raw === 'map') return './assets/maps/story_ch1_gymtour_ghibli.jpg';
  return './assets/maps/splash_cover.jpg';
}

function readInitialBattlePreset(): V2BattleMode {
  if (typeof window === 'undefined') return 'wild';
  const raw = new URLSearchParams(window.location.search).get('mode');
  if (raw === 'gym' || raw === 'boss' || raw === 'pvp' || raw === 'wild') return raw;
  return 'wild';
}

function readInitialStoryEpisodeId(): string {
  if (typeof window !== 'undefined') {
    const raw = new URLSearchParams(window.location.search).get('ep');
    if (raw && getStoryEpisode(raw)) return raw;
  }
  return STORY_EPISODES[0]?.id ?? 'ep-01';
}

const SHOWCASE_SPRITES: ReadonlyArray<{ id: string; label: string; path: string; flipX?: boolean }> = [
  { id: 'huobaotu_shiny', label: '火爆兔（异色）', path: './assets/sprites/huobaotu_shiny.png' },
  { id: 'caojingshou', label: '草晶兽', path: './assets/sprites/caojingshou.png' },
  { id: 'xialulu', label: '夏鲁鲁（飞行）', path: './assets/sprites/xialulu.png', flipX: true },
  { id: 'mandouxiongmao', label: '蛮斗熊猫', path: './assets/sprites/mandouxiongmao.png', flipX: true },
];

export const V2Root: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [stageScale, setStageScale] = useState(1);
  const [stageInsetX, setStageInsetX] = useState(0);
  const [stageInsetY, setStageInsetY] = useState(0);
  const [loadingTitle, setLoadingTitle] = useState<string | undefined>(undefined);
  const [loadingTargetMap, setLoadingTargetMap] = useState<MapId | null>(null);
  const [screenMode, setScreenMode] = useState<V2ScreenMode>(() => readInitialV2Mode());
  const [backend, setBackend] = useState<V2RendererBackend>('webgl');
  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [showOverlayGuides, setShowOverlayGuides] = useState(true);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [guard, setGuard] = useState<V2SystemGuardState>({ kind: 'none' });
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [lazyMsg, setLazyMsg] = useState<string | null>(null);
  const [duelVisible, setDuelVisible] = useState(false);

  // 2.1 Splash Cover & Auxiliary Popovers preview state
  const [splashInfoOpen, setSplashInfoOpen] = useState<SplashInfoOverlayKey | null>(() =>
    readInitialSplashInfo(),
  );

  // 2.2 Unified 9-Ball Loading Screen preview state
  const [loadingPreset, setLoadingPreset] = useState<LoadingV2PresetState>(() =>
    readInitialLoadingPreset(),
  );
  const [loadingProgress] = useState<number>(() => readInitialLoadingProgress());
  const [loadingBackdrop, setLoadingBackdrop] = useState<string>(() =>
    readInitialLoadingBackdrop(),
  );
  const [loadingAutoProceed, setLoadingAutoProceed] = useState(
    () => readInitialLoadingPreset() !== 'complete',
  );

  // 2.3 Auth, 3-Pedestal Character Select & Server Select state
  const [authDraftUsername, setAuthDraftUsername] = useState('');
  const [authUserLabel, setAuthUserLabel] = useState('趣丸号 100086 · 演示账号');
  const [isRealAuth, setIsRealAuth] = useState(false);
  const [loadingRole, setLoadingRole] = useState(false);
  const [leavingRole, setLeavingRole] = useState(false);
  const [rosterUnavailable, setRosterUnavailable] = useState(false);
  const accountId = useRef<number | null>(null);
  const initialProbeActive = useRef(true);
  const [charSlots, setCharSlots] = useState<SaveSlotsTuple>(() => {
    const qState =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('state')
        : null;
    return qState === 'empty' ? [null, null, null] : buildDemoCharSlots();
  });
  const [activeTrainer, setActiveTrainer] = useState<SaveSlotSummary | null>(
    () => buildDemoCharSlots()[0],
  );
  const [selectedServerLabel, setSelectedServerLabel] = useState('0004 赛番市');
  const [selectedServerCode, setSelectedServerCode] = useState('0004');
  const [charPreviewMode] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('state')
      : null,
  );
  // 2.4 Prologue & 3-Starter Ceremony state
  const [prologuePinnedAct, setProloguePinnedAct] = useState<0 | 1 | 2 | null>(() =>
    readInitialPrologueAct(),
  );
  const [starterChoice, setStarterChoice] = useState<StarterId>(() => readInitialStarterId());
  const [pendingStarterCeremony, setPendingStarterCeremony] = useState(false);

  // 1.2 Battle Core Stage & live overworld encounter state
  const [battleMode, setBattleMode] = useState<V2BattleMode>(() => readInitialBattlePreset());
  const [battleRunSeq, setBattleRunSeq] = useState(0);
  const [liveBattlePreset, setLiveBattlePreset] = useState<V2BattlePreset | null>(null);
  const [battleReturnScreen, setBattleReturnScreen] = useState<'world_hud' | 'home_hud'>('world_hud');
  const isQaMode = useMemo(() => readIsQaMode(), []);
  const labPublic = useMemo(() => isLabPublic(), []);

  // 1.4 Post-Battle Settlement, EV Allocator & Mega Evolution preview state
  const demoVictorySummary = useMemo(() => buildDemoVictorySummary(), []);
  const demoDefeatSummary = useMemo(() => buildDemoDefeatSummary(), []);
  const [evParty, setEvParty] = useState<SpriteInstance[]>(() => buildDemoEvParty());
  const [evPool, setEvPool] = useState<number>(120);
  const [megaCandidateId, setMegaCandidateId] = useState<string | undefined>(undefined);

  // ADR-002 Cloud-Authoritative SaveSyncManager + live V2 SaveSlot kernel
  const syncMgrRef = useRef<SaveSyncManager | null>(null);
  if (!syncMgrRef.current) {
    syncMgrRef.current = new SaveSyncManager();
  }
  const [v2Save, setV2SaveRaw] = useState<V2SaveState>(() => createV2ActiveSave());
  const v2SaveRef = useRef<V2SaveState>(v2Save);
  v2SaveRef.current = v2Save;
  const isRealAuthRef = useRef(isRealAuth);
  isRealAuthRef.current = isRealAuth;

  const setV2Save = useCallback(
    (updater: React.SetStateAction<V2SaveState>) => {
      // A dialogue choice and its final reward can arrive in the same event.
      // Update the snapshot immediately and schedule exactly one write per
      // mutation, outside React's replayable state updater.
      const prev = v2SaveRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next === prev) return;
      const snapshot = { ...next, updatedAt: new Date().toISOString() };
      v2SaveRef.current = snapshot;
      setV2SaveRaw(snapshot);
      if (isRealAuthRef.current && !snapshot.isDemoMemory) {
        syncMgrRef.current?.scheduleSave(snapshot);
      }
    },
    [],
  );

  const resetRole = useCallback(() => {
    syncMgrRef.current?.reset();
    const empty = createV2ActiveSave();
    v2SaveRef.current = empty;
    setV2SaveRaw(empty);
    setActiveTrainer(null);
    setOfflineMsg(null);
    setRosterUnavailable(false);
    setPendingStarterCeremony(false);
    setLastOutdoorMapId('route11');
    setClaimedSpots(new Set());
    setActiveArenaBattle(null);
    setLiveBattlePreset(null);
    setStoryBattleEpisodeId(null);
    setPendingStoryPearlBurst(false);
    setActiveReward(null);
    setPartyOverlay({ open: false, view: 'party', tab: 'info' });
    setDexOverlay({ kind: 'none', tab: 'wiki' });
    setWorkshopOverlay({ kind: 'none', tab: 'wheel' });
    setShopOverlay({ kind: 'none', shopTab: 'supply' });
    setArenaOverlay('none');
    setManorOverlay('none');
    setWorldMapOverlayOpen(false);
    setCurrentMapId('home');
  }, []);

  // Probe active cloud session on boot + subscribe to SaveSyncManager offline/conflict guards
  useEffect(() => {
    const syncMgr = syncMgrRef.current;
    if (!syncMgr) return undefined;
    let cancelled = false;
    const requireReload = (message: string) => {
      setOfflineMsg(null);
      setGuard({ kind: 'role_changed', message });
    };
    const onExpired = () => {
      if (!isRealAuthRef.current) return;
      syncMgr.freeze();
      requireReload('登录状态变了，请重新进入游戏。');
    };
    syncMgr.setUnauthorizedHandler(onExpired);
    const unsubscribeSession = onSessionReplaced(onExpired);
    const unsubSync = syncMgr.subscribe((snap) => {
      if (snap.retiredSlot !== undefined) {
        requireReload('这个角色已经被删除或替换，请重新选择训练师。');
        return;
      }
      if (snap.status === 'offline' && snap.lastError) {
        setOfflineMsg('进度还没保存，请保持页面打开，恢复连接后再试。');
      } else if (snap.status === 'synced') {
        setRosterUnavailable(false);
        setOfflineMsg(null);
      }
      if (snap.status === 'conflict' && snap.conflict) {
        const conflict = snap.conflict;
        setOfflineMsg(null);
        setGuard({
          kind: 'sync_conflict',
          onUseServer: () => {
            // Discard the obsolete UI as well as the outdated save. An open
            // battle or workshop must not write back after a conflict.
            syncMgr.freeze();
            window.location.reload();
          },
          onExportBackup: () => {
            const data = new Blob([exportSaveJson(conflict.localSave)], { type: 'application/json' });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(data);
            link.download = 'adventure-backup.json';
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          },
        });
      }
    });
    const detachLifecycle = syncMgr.attachLifecycleFlush(
      () =>
        isRealAuthRef.current && !v2SaveRef.current.isDemoMemory ? v2SaveRef.current : null,
      () => isRealAuthRef.current && !v2SaveRef.current.isDemoMemory,
    );

    const hasExplicitPreviewScreen =
      typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('screen');
    if (!hasExplicitPreviewScreen && !isLabPublic()) {
      void probeV2CloudSession().then((me) => {
        if (cancelled || !initialProbeActive.current || !me?.user) return;
        bindPageAccount(me.user.id);
        syncMgr.setAccountId(me.user.id);
        accountId.current = me.user.id;
        const normalizedSlots: SaveSlotsTuple = [
          me.slots[0] ?? null,
          me.slots[1] ?? null,
          me.slots[2] ?? null,
        ];
        setIsRealAuth(true);
        setAuthUserLabel(`趣丸号 ${me.user.quwanId} · ${me.user.username}`);
        setCharSlots(normalizedSlots);
        syncMgr.seedSlotVersions(normalizedSlots);
        syncMgr.setEnabled(true);
      });
    }

    return () => {
      cancelled = true;
      syncMgr.setUnauthorizedHandler(undefined);
      syncMgr.destroy();
      unsubscribeSession();
      unsubSync();
      detachLifecycle();
    };
  }, []);

  const [partyOverlay, setPartyOverlay] = useState(() => readInitialPartyOverlay());
  const [dexOverlay, setDexOverlay] = useState(() => readInitialDexOverlay());
  const [workshopOverlay, setWorkshopOverlay] = useState(() => readInitialWorkshopOverlay());
  const [shopOverlay, setShopOverlay] = useState(() => readInitialShopOverlay());
  const [manorOverlay, setManorOverlay] = useState<ManorOverlayKind>(() => readInitialManorOverlay());
  const [arenaOverlay, setArenaOverlay] = useState<ArenaOverlayKind>(() => readInitialArenaOverlay());
  const [activeArenaBattle, setActiveArenaBattle] = useState<BattleCenterLaunchPayload | null>(null);
  const [v2ToastMsg, setV2ToastMsg] = useState<string | null>(null);
  const [activeReward, setActiveReward] = useState<RewardCelebrationPayload | null>(null);
  const v2ToastTimerRef = useRef<number | null>(null);

  const showV2Toast = useCallback((msg: string) => {
    // Route major acquisition / hatch / unlock notifications into the unified sunny RewardCelebrationV2
    if (
      msg.includes('咔嚓破壳') ||
      msg.includes('领取奖励') ||
      msg.includes('已领取') ||
      msg.includes('兑换成功') ||
      msg.includes('签到成功') ||
      msg.includes('购买装扮')
    ) {
      const heading = msg.includes('咔嚓破壳')
        ? '精灵蛋破壳成功！'
        : msg.includes('签到')
          ? '每日签到奖励'
          : msg.includes('兑换')
            ? '比尔邮票兑换成功'
            : msg.includes('装扮')
              ? '获得全新装扮！'
              : '收获冒险好礼！';
      const iconKind = msg.includes('咔嚓破壳')
        ? 'egg'
        : msg.includes('邮票')
          ? 'stamp'
          : msg.includes('珍珠')
            ? 'pearl'
            : 'gift';
      setActiveReward({
        heading,
        subtitle: msg,
        items: [{ kind: iconKind, label: heading, amountText: '已收录' }],
      });
      return;
    }
    setV2ToastMsg(msg);
    if (v2ToastTimerRef.current !== null) window.clearTimeout(v2ToastTimerRef.current);
    v2ToastTimerRef.current = window.setTimeout(() => setV2ToastMsg(null), 3000);
  }, []);
  useEffect(() => {
    return () => {
      if (v2ToastTimerRef.current !== null) window.clearTimeout(v2ToastTimerRef.current);
    };
  }, []);

  // 1.1 World Map & 3.1/3.2/3.3 Overworld, Home & 90-Episode Story Theater state
  const [currentMapId, setCurrentMapId] = useState<MapId>(() => readInitialMapId(readInitialV2Mode()));
  const [lastOutdoorMapId, setLastOutdoorMapId] = useState<MapId>(() => {
    const initial = readInitialMapId(readInitialV2Mode());
    return initial === 'home' ? 'route11' : initial;
  });
  const [worldMapOverlayOpen, setWorldMapOverlayOpen] = useState(false);
  const [pendingStoryPearlBurst, setPendingStoryPearlBurst] = useState(false);
  const [claimedSpots, setClaimedSpots] = useState<ReadonlySet<string>>(() => new Set());
  const [playerGender, setPlayerGender] = useState<'boy' | 'girl'>('boy');
  const [simulateMapError, setSimulateMapError] = useState<string | null>(null);
  const [loadedLandmarks, setLoadedLandmarks] = useState(0);
  const storyState = useMemo<V2StoryState>(() => ({
    progress: readSlotStory(v2Save),
    earnedBadges: v2Save.badges,
  }), [v2Save]);
  const leaveRole = useCallback(async () => {
    const manager = syncMgrRef.current;
    if (leavingRole || guard.kind !== 'none' || !manager) return;
    if (!isRealAuthRef.current) {
      setScreenMode(isQaMode ? 'hub' : 'char_select');
      return;
    }
    setLeavingRole(true);
    const current = v2SaveRef.current;
    try {
      if (!await manager.flushIfDirty(current)) return;
      // Do not discard a newer edit made while the request was in flight.
      if (current !== v2SaveRef.current) return;
      const me = await probeV2CloudSession();
      if (!me) {
        if (manager.isFrozen()) return;
        setRosterUnavailable(true);
        setOfflineMsg('没能读取角色列表，请检查网络再试。');
        return;
      }
      if (!me.authenticated || me.user?.id !== accountId.current || me.slots.length !== 3) {
        manager.freeze();
        setGuard({ kind: 'role_changed', message: '登录状态变了，请重新进入游戏。' });
        return;
      }
      if (current !== v2SaveRef.current || manager.isFrozen() || manager.hasConflict()) return;
      resetRole();
      setCharSlots(me.slots);
      manager.seedSlotVersions(me.slots);
      manager.setEnabled(true);
      setScreenMode('char_select');
    } finally {
      setLeavingRole(false);
    }
  }, [guard.kind, isQaMode, leavingRole, resetRole]);

  const [activeStoryEpisodeId, setActiveStoryEpisodeId] = useState<string>(() =>
    readInitialStoryEpisodeId(),
  );
  const [storyPlayerEntryMode, setStoryPlayerEntryMode] =
    useState<StoryPlayerEntryMode>('start');
  const [storyPlayerSeq, setStoryPlayerSeq] = useState(0);
  const [storyReturnScreen, setStoryReturnScreen] = useState<'world_hud' | 'home_hud'>(() =>
    readInitialMapId(readInitialV2Mode()) === 'home' ? 'home_hud' : 'world_hud',
  );
  const [storyBattleEpisodeId, setStoryBattleEpisodeId] = useState<string | null>(null);

  const openStoryEpisode = useCallback(
    (episodeId: string, entryMode: StoryPlayerEntryMode = 'start') => {
      if (screenMode === 'home_hud' || screenMode === 'world_hud') {
        setStoryReturnScreen(screenMode);
      }
      setActiveStoryEpisodeId(episodeId);
      setStoryPlayerEntryMode(entryMode);
      setStoryPlayerSeq((n) => n + 1);
      setScreenMode('story_player');
    },
    [screenMode],
  );

  const handleRecordStoryChoice = useCallback((flag: string, value: string) => {
    setV2Save((prev) => {
      const progress = recordStoryChoice(readSlotStory(prev), flag, value, new Date().toISOString());
      return writeSlotStory(prev, progress);
    });
  }, [setV2Save]);

  const handleCompleteStoryEpisode = useCallback(
    (episodeId: string): V2StoryCompletionResult => {
      const { nextSave, result } = completeV2StoryEpisode(v2SaveRef.current, episodeId);
      setV2Save(nextSave);
      if (result.grantedPearls > 0) setPendingStoryPearlBurst(true);
      return result;
    },
    [setV2Save],
  );

  const closeStoryPlayerToOverworld = useCallback(() => {
    setStoryBattleEpisodeId(null);
    setScreenMode(storyReturnScreen);
  }, [storyReturnScreen]);

  const handleConsumePearlBurst = useCallback(() => {
    setPendingStoryPearlBurst(false);
  }, []);

  const activeStoryEpisode = useMemo(
    () => getStoryEpisode(activeStoryEpisodeId) ?? STORY_EPISODES[0]!,
    [activeStoryEpisodeId],
  );

  const activeStoryBattleEpisode = useMemo(
    () => (storyBattleEpisodeId ? getStoryEpisode(storyBattleEpisodeId) ?? null : null),
    [storyBattleEpisodeId],
  );

  const activeStoryBattlePreset = useMemo(
    () =>
      activeStoryBattleEpisode
        ? buildStoryBattlePreset(activeStoryBattleEpisode, starterChoice, v2Save.items)
        : null,
    [activeStoryBattleEpisode, starterChoice, v2Save.items],
  );

  const followSpeciesId = getV2FollowSpeciesId(v2Save);

  // Tier 1 & 2 Load-Before-Switch: while boot LoadingV2 plays, warm target Overworld + WorldMap into Pixi GPU cache
  useEffect(() => {
    if (screenMode !== 'loading') return;
    if (!loadingTargetMap) {
      void prewarmOverworldScene(currentMapId, playerGender, followSpeciesId);
    }
    void prewarmWorldMapTextures(playerGender);
  }, [screenMode, loadingTargetMap, currentMapId, playerGender, followSpeciesId]);

  const ownedBadges = v2Save.badges;
  const activeQuestTargetMapId: MapId =
    MAIN_QUESTS[v2Save.questIndex]?.targetMap ?? 'shanbei';
  const anchorCount = useMemo(() => getAnchorCatalogCount(), []);

  useEffect(() => {
    initV2QualityManager();
    return subscribeV2Quality(setQuality);
  }, []);

  // Responsive viewport scaling: desktop 4:3..16:9 (e.g. MacBook 16:10) uses full-bleed cover (insetY === 0);
  // mobile (portrait & landscape like 844x390), ultrawide, and workbench always use contain so top/bottom NEVER clip.
  const isFullBleedScreen = screenMode !== 'hub' && screenMode !== 'phase0';

  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth || STAGE_W;
      const vh = window.innerHeight || STAGE_H;
      const containScale = Math.min(vw / STAGE_W, vh / STAGE_H);
      const coverScale = Math.max(vw / STAGE_W, vh / STAGE_H);
      const aspect = vw / Math.max(1, vh);
      const isMobileViewport =
        (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
        Math.min(vw, vh) <= 768;
      const useCover = !isMobileViewport && isFullBleedScreen && aspect >= 1.32 && aspect <= 1.79;
      const nextScale = Math.max(0.2, useCover ? coverScale : containScale);
      setStageScale(nextScale);
      if (useCover) {
        setStageInsetX(Math.max(0, (STAGE_W - vw / nextScale) / 2));
        setStageInsetY(Math.max(0, (STAGE_H - vh / nextScale) / 2));
      } else {
        setStageInsetX(0);
        setStageInsetY(0);
      }
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [isFullBleedScreen]);

  // Smart map switcher: warm/cached maps switch instantaneously; cold uncached maps reuse 2.2
  // 9-ball LoadingV2 with real texture+Rig2D progress so zero half-rendered scene ever flashes!
  const navigateOverworldMap = useCallback(
    (nextMapId: MapId) => {
      if (nextMapId !== 'home') {
        setLastOutdoorMapId(nextMapId);
      }
      setCurrentMapId(nextMapId);
      if (isOverworldSceneWarm(nextMapId, playerGender, followSpeciesId)) {
        setLoadingTargetMap(null);
        setScreenMode(nextMapId === 'home' ? 'home_hud' : 'world_hud');
        return;
      }
      const nextDef = MAPS[nextMapId];
      setLoadingPreset('live');
      setLoadingBackdrop(nextDef?.bgImage ?? HARBOR_SCENE);
      setLoadingTitle(`正在前往【${nextDef?.name ?? nextMapId}】……`);
      setLoadingAutoProceed(true);
      setLoadingTargetMap(nextMapId);
      setScreenMode('loading');
    },
    [playerGender, followSpeciesId],
  );

  // Keep global diagnostics synced across all V2 modes
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__SNJLW_V2__ = {
      phase:
        screenMode === 'story_player'
          ? '3.3'
          : screenMode === 'world_hud' || screenMode === 'home_hud'
            ? '3.2'
          : screenMode === 'prologue' || screenMode === 'starter_select'
            ? '2.4'
            : screenMode === 'login' ||
                screenMode === 'register' ||
                screenMode === 'char_select' ||
                screenMode === 'server_select'
              ? '2.3'
              : screenMode === 'loading'
                ? '2.2'
                : screenMode === 'splash'
                  ? '2.1'
                  : screenMode === 'phase0'
                    ? '0'
                    : screenMode === 'world_map'
                      ? '1.1'
                      : screenMode === 'battle'
                        ? '1.3'
                        : '1.4',
      screen: screenMode,
      battleMode,
      backend,
      anchorCount,
      loadedLandmarks,
      currentMapId,
      textureCacheSize: getV2TextureCacheSize(),
      quality,
    };
  }, [screenMode, battleMode, backend, anchorCount, loadedLandmarks, currentMapId, quality]);

  // Mount Phase 0 PixiJS optical-anchor workbench ONLY when `screenMode === 'phase0'`
  useEffect(() => {
    if (screenMode !== 'phase0') return undefined;
    const host = hostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    let stageHandle: V2PixiStageHandle | null = null;
    const timelines: Array<gsap.core.Timeline> = [];

    const boot = async () => {
      const handle = await createV2PixiStage(host, {
        width: STAGE_W,
        height: STAGE_H,
        backgroundColor: 0x0f1626,
        backgroundAlpha: 1,
      });
      if (cancelled) {
        handle.destroy();
        return;
      }
      stageHandle = handle;
      setBackend(handle.backend);

      const app = handle.app;
      if (!app) return;

      const root = new Container();
      app.stage.addChild(root);

      const bg = new Graphics();
      const groundY = 472;
      bg.rect(0, 0, STAGE_W, STAGE_H).fill(0x0f1626);
      bg.rect(0, groundY, STAGE_W, STAGE_H - groundY).fill(0x141d31);
      bg.moveTo(48, groundY).lineTo(STAGE_W - 48, groundY).stroke({ width: 2, color: 0x3b82f6, alpha: 0.45 });
      root.addChild(bg);

      const xSlots = [220, 500, 790, 1060];

      for (let i = 0; i < SHOWCASE_SPRITES.length; i += 1) {
        const spec = SHOWCASE_SPRITES[i]!;
        const gx = xSlots[i]!;
        const tex = await loadV2Texture(spec.path);
        if (cancelled || !tex) continue;

        const placement = resolveSpritePlacement(spec.path, gx, groundY, 210, Boolean(spec.flipX));

        const shadow = new Graphics();
        shadow.ellipse(gx, groundY, placement.shadowRx, placement.shadowRy).fill({
          color: 0x03060c,
          alpha: 0.58,
        });
        if (showOverlayGuides) {
          shadow.ellipse(gx, groundY, placement.shadowRx, placement.shadowRy).stroke({
            width: 1.5,
            color: 0x4ade80,
            alpha: 0.85,
          });
        }
        root.addChild(shadow);

        const sprite = new Sprite(tex);
        sprite.anchor.set(placement.pixiFeetAnchorX, placement.pixiFeetAnchorY);
        sprite.position.set(gx, groundY);
        const scaleX = (placement.drawWidth / Math.max(1, tex.width)) * (spec.flipX ? -1 : 1);
        const scaleY = placement.drawHeight / Math.max(1, tex.height);
        sprite.scale.set(scaleX, scaleY);
        root.addChild(sprite);

        const breathTl = createV2Timeline({ repeat: -1, yoyo: true });
        breathTl.to(sprite.scale, {
          y: scaleY * 1.028,
          x: scaleX * 0.985,
          duration: 1.45 + i * 0.14,
          ease: 'sine.inOut',
        });
        timelines.push(breathTl);

        if (showOverlayGuides) {
          const guide = new Graphics();
          guide.circle(gx, groundY, 4.5).fill(0x4ade80).stroke({ width: 1.5, color: 0x051a0d });
          const ox = placement.opticalX;
          const oy = placement.opticalY;
          guide
            .moveTo(ox - 12, oy)
            .lineTo(ox + 12, oy)
            .moveTo(ox, oy - 12)
            .lineTo(ox, oy + 12)
            .stroke({ width: 2, color: 0xfacc15, alpha: 0.95 });
          guide.circle(ox, oy, 4.5).fill(0xef4444).stroke({ width: 1.5, color: 0xffffff });
          root.addChild(guide);

          if (pulseSeq > 0) {
            const ring = new Graphics();
            ring.circle(0, 0, 26).stroke({ width: 3, color: 0xfde047, alpha: 0.95 });
            ring.position.set(ox, oy);
            ring.scale.set(0.25);
            root.addChild(ring);

            const hitTl = createV2Timeline();
            hitTl
              .to(ring.scale, { x: 2.1, y: 2.1, duration: 0.36, ease: 'power2.out' }, 0)
              .to(ring, { alpha: 0, duration: 0.36, ease: 'power2.out' }, 0)
              .to(
                sprite,
                { x: gx + (spec.flipX ? 14 : -14), duration: 0.08, ease: 'power2.out', yoyo: true, repeat: 1 },
                0,
              );
            timelines.push(hitTl);
          }
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      for (const tl of timelines) tl.kill();
      stageHandle?.destroy();
    };
  }, [screenMode, quality.tier, quality.reducedMotionActive, showOverlayGuides, pulseSeq]);

  const handleWorldMapTravel = useCallback(
    (targetMapId: MapId) => {
      if (worldMapOverlayOpen) {
        setWorldMapOverlayOpen(false);
        navigateOverworldMap(targetMapId);
        return;
      }
      void prewarmOverworldScene(targetMapId, playerGender, followSpeciesId);
      setCurrentMapId(targetMapId);
    },
    [worldMapOverlayOpen, navigateOverworldMap, playerGender, followSpeciesId],
  );

  const handleWorldMapReady = useCallback(
    (info: { backend: string; loadedLandmarks: number }) => {
      if (info.backend === 'webgpu' || info.backend === 'webgl' || info.backend === 'canvas_fallback') {
        setBackend(info.backend);
      }
      setLoadedLandmarks(info.loadedLandmarks);
    },
    [],
  );

  const handleBattleReady = useCallback((info: { backend: string }) => {
    if (info.backend === 'webgpu' || info.backend === 'webgl' || info.backend === 'canvas_fallback') {
      setBackend(info.backend);
    }
  }, []);

  const qualityOptions: ReadonlyArray<{ id: V2QualityPreference; label: string }> = [
    { id: 'auto', label: '自动画质' },
    { id: 'high', label: '高配' },
    { id: 'medium', label: '中配' },
    { id: 'low', label: '低配省电' },
  ];

  const currentMapName = WORLD_MAP_LANDMARK_BY_ID[currentMapId]?.shortName ?? currentMapId;

  const safeFitScale = Math.min(
    (STAGE_W - 2 * stageInsetX) / STAGE_W,
    (STAGE_H - 2 * stageInsetY) / STAGE_H,
  );

  return (
    <div className="v2-viewport" data-v2-root="1">
      <div
        className="v2-stage"
        inert={leavingRole && guard.kind === 'none'}
        style={
          {
            transform: `scale(${stageScale})`,
            '--v2-inset-x': `${stageInsetX.toFixed(1)}px`,
            '--v2-inset-y': `${stageInsetY.toFixed(1)}px`,
            '--v2-safe-fit': safeFitScale.toFixed(4),
          } as React.CSSProperties
        }
        aria-label={labPublic ? '少年精灵王开发进度实验台' : '少年精灵王 V2 纯净舞台'}
      >
        {screenMode === 'splash' && (
          <SplashV2
            initialInfoOpen={splashInfoOpen}
            onStart={() => {
              setSplashInfoOpen(null);
              setScreenMode(isRealAuth ? 'char_select' : 'login');
            }}
            onRegister={() => {
              setSplashInfoOpen(null);
              setScreenMode('register');
            }}
            onExitToHub={() => {
              setSplashInfoOpen(null);
              if (isQaMode) {
                setScreenMode('hub');
              } else {
                window.location.href = '/';
              }
            }}
          />
        )}

        {(screenMode === 'login' || screenMode === 'register') && (
          <AuthHallV2
            mode={screenMode}
            draftUsername={authDraftUsername}
            onDraftUsernameChange={setAuthDraftUsername}
            onSwitchMode={(next) => setScreenMode(next)}
            onAuthSuccess={(auth: AuthResponse) => {
              resetRole();
              initialProbeActive.current = false;
              syncMgrRef.current?.reset();
              syncMgrRef.current?.setAccountId(auth.user.id);
              bindPageAccount(auth.user.id);
              accountId.current = auth.user.id;
              setIsRealAuth(true);
              setAuthUserLabel(`趣丸号 ${auth.user.quwanId} · ${auth.user.username}`);
              setCharSlots(auth.slots);
              syncMgrRef.current?.seedSlotVersions(auth.slots);
              syncMgrRef.current?.setEnabled(true);
              setScreenMode('char_select');
            }}
            onGuestContinue={() => {
              resetRole();
              initialProbeActive.current = false;
              syncMgrRef.current?.reset();
              syncMgrRef.current?.setAccountId(null);
              bindPageAccount(null);
              accountId.current = null;
              setIsRealAuth(false);
              setAuthUserLabel('趣丸号 100086 · 演示账号');
              setCharSlots(buildDemoCharSlots());
              syncMgrRef.current?.setEnabled(false);
              setScreenMode('char_select');
            }}
            onBackToSplash={() => setScreenMode('splash')}
            onStageReady={handleBattleReady}
          />
        )}

        {screenMode === 'char_select' && (
          <CharSelectV2
            accountLabel={authUserLabel}
            slots={charSlots}
            authenticated={isRealAuth}
            loadingSlots={loadingRole || charPreviewMode === 'loading'}
            loadError={charPreviewMode === 'error' ? '角色列表读取超时，请检查网络后重试。' : null}
            onRetryLoad={() => {
              if (isRealAuth && syncMgrRef.current) {
                void refreshV2CloudSlots(syncMgrRef.current)
                  .then((slots) => setCharSlots(slots))
                  .catch(() => showV2Toast('角色列表刷新失败，请稍后重试'));
              } else {
                setScreenMode('char_select');
              }
            }}
            onEnterSlot={(slot) => {
              setPendingStarterCeremony(false);
              setActiveTrainer(slot);
              setPlayerGender(slot.gender === 'F' ? 'girl' : 'boy');
              const code = slot.serverName.slice(0, 4);
              if (/^\d{4}$/.test(code)) setSelectedServerCode(code);
              if (isRealAuth && syncMgrRef.current) {
                setLoadingRole(true);
                void loadV2CloudSlot(slot.slotIndex, syncMgrRef.current)
                  .then((loaded) => {
                    setV2SaveRaw(loaded);
                    v2SaveRef.current = loaded;
                    setStarterChoice(loaded.starterId);
                    setPlayerGender(loaded.gender === 'F' ? 'girl' : 'boy');
                    const targetMap = loaded.mapId in MAPS ? loaded.mapId : 'home';
                    setCurrentMapId(targetMap);
                    if (targetMap !== 'home') setLastOutdoorMapId(targetMap);
                    setScreenMode('server_select');
                  })
                  .catch(() => {
                    if (!syncMgrRef.current?.isFrozen()) {
                      showV2Toast('冒险进度读取失败，请检查网络后重试。');
                    }
                  })
                  .finally(() => setLoadingRole(false));
              } else {
                setV2SaveRaw((prev) => ({
                  ...prev,
                  playerName: slot.playerName,
                  gender: slot.gender === 'F' ? 'F' : 'M',
                }));
                setScreenMode('server_select');
              }
            }}
            onCreateTrainer={(draft: NewTrainerDraft) => {
              const newSummary: SaveSlotSummary = {
                slotIndex: draft.slotIndex,
                version: 1,
                playerName: draft.playerName,
                serverName: selectedServerLabel,
                mapId: 'home',
                starterId: 'huoxintu',
                pearls: 2000,
                badgeCount: 0,
                updatedAt: new Date().toISOString(),
                gender: draft.gender,
                partyPreview: [
                  { uid: `new-starter-${draft.slotIndex}`, speciesId: 'huoxintu', level: 5, isShiny: false },
                ],
              };
              setActiveTrainer(newSummary);
              setPlayerGender(draft.gender === 'F' ? 'girl' : 'boy');
              setPendingStarterCeremony(true);
              setScreenMode('server_select');
            }}
            onDeleteSlotLocal={(slotIdx) => {
              setCharSlots((prev) => {
                const next: SaveSlotsTuple = [prev[0], prev[1], prev[2]];
                next[slotIdx] = null;
                return next;
              });
            }}
            onSwitchAccount={() => {
              if (loadingRole) return;
              resetRole();
              initialProbeActive.current = false;
              syncMgrRef.current?.reset();
              syncMgrRef.current?.setAccountId(null);
              bindPageAccount(null);
              accountId.current = null;
              setIsRealAuth(false);
              setCharSlots([null, null, null]);
              setScreenMode('login');
            }}
            onStageReady={handleBattleReady}
          />
        )}

        {screenMode === 'server_select' && (
          <ServerSelectV2
            trainerName={activeTrainer?.playerName ?? '星焰少年'}
            playerGender={playerGender}
            initialServerCode={selectedServerCode}
            onSelectAndEnter={(srv: ServerDef) => {
              setSelectedServerCode(srv.code);
              setSelectedServerLabel(`${srv.code} ${srv.name}`);
              if (pendingStarterCeremony) {
                setProloguePinnedAct(null);
                setScreenMode('prologue');
                return;
              }
              setLoadingPreset('live');
              setLoadingTargetMap(currentMapId);
              setLoadingBackdrop(MAPS[currentMapId]?.bgImage ?? './assets/maps/story_ch1_gymtour_ghibli.jpg');
              setLoadingAutoProceed(true);
              setScreenMode('loading');
            }}
            onBackToCharSelect={() => setScreenMode('char_select')}
            onStageReady={handleBattleReady}
          />
        )}

        {screenMode === 'prologue' && (
          <PrologueV2
            pinnedAct={prologuePinnedAct}
            onComplete={() => {
              setProloguePinnedAct(null);
              setScreenMode('starter_select');
            }}
            onStageReady={handleBattleReady}
          />
        )}

        {screenMode === 'starter_select' && (
          <StarterSelectV2
            trainerName={activeTrainer?.playerName ?? '星焰少年'}
            initialStarter={starterChoice}
            onConfirmStarter={async (pickedId) => {
              const syncMgr = syncMgrRef.current;
              if (!syncMgr || !activeTrainer) return;
              const { slotIndex, playerName } = activeTrainer;
              let created: V2SaveState;
              try {
                created = await createV2CloudStarterSlot({
                  slotIndex,
                  playerName,
                  gender: playerGender === 'girl' ? 'F' : 'M',
                  serverName: selectedServerLabel,
                  starterId: pickedId,
                  authenticated: isRealAuth,
                  syncMgr,
                });
              } catch {
                // The server may have created the slot before the reply was lost.
                // Never enter the world with a demo save or overwrite that slot.
                const slots = isRealAuth
                  ? await refreshV2CloudSlots(syncMgr).catch(() => null)
                  : null;
                if (slots?.[slotIndex]) {
                  setCharSlots(slots);
                  setPendingStarterCeremony(false);
                  setScreenMode('char_select');
                  showV2Toast('这里已有训练师，请选择角色继续冒险。');
                } else {
                  showV2Toast('还没能确认结伴，请稍后再试。');
                }
                return;
              }
              setV2SaveRaw(created);
              v2SaveRef.current = created;
              setStarterChoice(pickedId);
              setPendingStarterCeremony(false);
              setCurrentMapId('home');
              const trainer: SaveSlotSummary = {
                ...activeTrainer,
                serverName: created.serverName,
                starterId: pickedId,
                pearls: created.pearls,
                updatedAt: created.updatedAt,
                partyPreview: created.party.map(({ uid, speciesId, level, isShiny }) => ({
                  uid, speciesId, level, isShiny,
                })),
              };
              setActiveTrainer(trainer);
              setCharSlots((prev) => {
                const next: SaveSlotsTuple = [prev[0], prev[1], prev[2]];
                next[slotIndex] = trainer;
                return next;
              });
              setLoadingPreset('live');
              setLoadingTargetMap('home');
              setLoadingBackdrop('./assets/maps/map_home_ghibli.jpg');
              setLoadingAutoProceed(true);
              setScreenMode('loading');
            }}
            onBackToPrologue={() => {
              setProloguePinnedAct(null);
              setScreenMode('prologue');
            }}
            onStageReady={handleBattleReady}
          />
        )}

        {screenMode === 'loading' && (
          <LoadingV2
            presetState={loadingPreset}
            initialProgress={loadingProgress}
            backdropPath={loadingBackdrop}
            statusHeading={loadingTitle}
            customLoader={
              loadingPreset === 'live' || loadingTargetMap
                ? (onProg) =>
                    prewarmOverworldScene(
                      loadingTargetMap ?? currentMapId,
                      playerGender,
                      followSpeciesId,
                      (done, total) => {
                        const pct = total > 0 ? Math.round((done / total) * 100) : 100;
                        onProg(pct, `已载入场景资源 ${done} / ${total} 项`);
                      },
                    )
                : undefined
            }
            autoProceedOnComplete={loadingAutoProceed}
            onComplete={() => {
              setLoadingTargetMap(null);
              setLoadingTitle(undefined);
              setScreenMode(currentMapId === 'home' ? 'home_hud' : 'world_hud');
            }}
            onExit={() => {
              void leaveRole();
            }}
            onStageReady={handleBattleReady}
          />
        )}

        {(screenMode === 'world_hud' || screenMode === 'home_hud') && (
          <OverworldV2
            mapId={currentMapId}
            lastOutdoorMapId={lastOutdoorMapId}
            playerName={activeTrainer?.playerName ?? v2Save.playerName}
            playerGender={playerGender}
            followSpeciesId={followSpeciesId}
            equippedCostumeId={v2Save.equippedCostumeId}
            pearls={v2Save.pearls}
            badgeCount={ownedBadges.length}
            storyState={storyState}
            pendingPearlBurst={pendingStoryPearlBurst}
            onConsumePearlBurst={handleConsumePearlBurst}
            claimedSpots={claimedSpots}
            onClaimSpot={(spotId) =>
              setClaimedSpots((prev) => {
                if (prev.has(spotId)) return prev;
                const next = new Set(prev);
                next.add(spotId);
                return next;
              })
            }
            onPlayStoryEpisode={(episodeId) => openStoryEpisode(episodeId, 'start')}
            onMapChange={navigateOverworldMap}
            onOpenWorldMap={() => {
              setSimulateMapError(null);
              setWorldMapOverlayOpen(true);
            }}
            onOpenParty={() => setPartyOverlay({ open: true, view: 'party', tab: 'info' })}
            onOpenPokedex={() => setDexOverlay({ kind: 'pokedex', tab: 'wiki' })}
            onOpenGoals={() => setDexOverlay({ kind: 'goals', tab: 'wiki' })}
            onOpenGuide={() => setDexOverlay({ kind: 'guide', tab: 'wiki' })}
            onOpenMuseum={() => setDexOverlay({ kind: 'museum', tab: 'wiki' })}
            hideHud={
              partyOverlay.open ||
              dexOverlay.kind !== 'none' ||
              workshopOverlay.kind !== 'none' ||
              shopOverlay.kind !== 'none' ||
              manorOverlay !== 'none' ||
              arenaOverlay !== 'none' ||
              worldMapOverlayOpen
            }
            onStartWildBattle={(enc) => {
              setStoryBattleEpisodeId(null);
              setActiveArenaBattle(null);
              setBattleReturnScreen(screenMode === 'home_hud' ? 'home_hud' : 'world_hud');
              setLiveBattlePreset(buildLiveWildBattlePreset(v2SaveRef.current, currentMapId, enc));
              setBattleMode('wild');
              setBattleRunSeq((n) => n + 1);
              setScreenMode('battle');
            }}
            onOpenEvWorkshop={() => setWorkshopOverlay({ kind: 'workshop', tab: 'wheel' })}
            onOpenHomeFeature={(feature) => {
              if (feature === 'hatchery') {
                setWorkshopOverlay({ kind: 'hatchery', tab: 'wheel' });
              } else {
                setWorkshopOverlay({ kind: 'workshop', tab: feature });
              }
            }}
            onOpenManorFeature={(feature) => setManorOverlay(feature)}
            onOpenBattleCenter={(mode) => setArenaOverlay(mode)}
            onOpenHealMachine={() => setWorkshopOverlay({ kind: 'heal', tab: 'wheel' })}
            onOpenHatchery={() => setWorkshopOverlay({ kind: 'hatchery', tab: 'wheel' })}
            onOpenDailyRewards={() => setWorkshopOverlay({ kind: 'workshop', tab: 'daily' })}
            onOpenBag={() => setShopOverlay({ kind: 'bag', shopTab: 'supply' })}
            onOpenShop={() => setShopOverlay({ kind: 'shop', shopTab: 'supply' })}
            onOpenCostume={() => setShopOverlay({ kind: 'costume', shopTab: 'supply' })}
            onOpenStampShop={() => setShopOverlay({ kind: 'stamp_shop', shopTab: 'supply' })}
            onGainPearls={(amt) => setV2Save((prev) => ({ ...prev, pearls: prev.pearls + amt }))}
            onGainStamps={(amt) => setV2Save((prev) => ({ ...prev, stamps: prev.stamps + amt }))}
            onExitToHub={() => void leaveRole()}
            onStageReady={handleBattleReady}
          />
        )}

        {screenMode === 'story_player' && (
          <StoryEpisodePlayerV2
            key={`${activeStoryEpisode.id}-${storyPlayerSeq}`}
            episode={activeStoryEpisode}
            playerName={activeTrainer?.playerName ?? '星焰少年'}
            playerGender={playerGender}
            starterId={starterChoice}
            reducedMotion={quality.reducedMotionActive}
            battleAlreadyWon={
              activeStoryEpisode.battleHook
                ? isStoryBattleWon(storyState.progress, activeStoryEpisode.id)
                : false
            }
            entryMode={storyPlayerEntryMode}
            onRecordChoice={handleRecordStoryChoice}
            onStartStoryBattle={(ep) => {
              setStoryBattleEpisodeId(ep.id);
              setBattleRunSeq((n) => n + 1);
              setScreenMode('battle');
            }}
            onCompleteEpisode={handleCompleteStoryEpisode}
            onSelectEpisode={(nextEpId) => openStoryEpisode(nextEpId, 'start')}
            onClose={closeStoryPlayerToOverworld}
          />
        )}

        {screenMode === 'battle' && (
          <BattleV2
            key={`${storyBattleEpisodeId ?? liveBattlePreset?.id ?? battleMode}-${battleRunSeq}`}
            preset={activeStoryBattlePreset ?? liveBattlePreset ?? V2_BATTLE_PRESET_BY_ID[battleMode]}
            onComplete={(res: V2BattleCompleteResult) => {
              const isStory = Boolean(activeStoryBattleEpisode);
              const isLiveOverworld = Boolean(liveBattlePreset);
              if (isStory || isLiveOverworld) {
                const settlement = applyV2BattleResultToSave(v2SaveRef.current, res, {
                  isStoryBattle: isStory,
                  isOverrideTeam: Boolean((activeStoryBattlePreset ?? liveBattlePreset)?.isOverrideTeam),
                });
                if (!settlement) {
                  setActiveArenaBattle(null);
                  setLiveBattlePreset(null);
                  setStoryBattleEpisodeId(null);
                  setScreenMode(battleReturnScreen);
                  showV2Toast('冒险进度有变化，已保留你原来的伙伴和道具。');
                  return false;
                }
                const { nextSave, caughtToStorage } = settlement;
                let finalSave = nextSave;
                const wonArena = Boolean(activeArenaBattle) && (res.outcome === 'win' || res.outcome === 'caught');
                if (wonArena && activeArenaBattle) {
                  const meta = activeArenaBattle.meta;
                  const nextFlags = { ...finalSave.flags };
                  let extraPearls = meta.bonusPearls ?? 0;
                  let extraRep = meta.bonusReputation ?? 0;
                  const extraEv = meta.bonusEvPool ?? 0;

                  if (activeArenaBattle.modeId === 'king_war' && meta.kingRound !== undefined) {
                    if (meta.kingRound >= 3) {
                      nextFlags.v2KingRound = 0;
                      nextFlags.v2KingTitles = Number(nextFlags.v2KingTitles ?? 0) + 1;
                      extraPearls += 30000;
                      extraRep += 200;
                      setActiveReward({
                        heading: '王者之战 · 世界总冠军！',
                        subtitle: '恭喜登上趣丸岛世界总冠军宝座！',
                        items: [
                          { kind: 'pearl', label: '冠军奖金珍珠', amountText: '+30,000' },
                          { kind: 'gift', label: '王者声望', amountText: '+200' },
                        ],
                      });
                    } else {
                      nextFlags.v2KingRound = meta.kingRound + 1;
                      showV2Toast('晋级成功！已闯入下一轮王者之战！');
                    }
                  } else if (activeArenaBattle.modeId === 'dream_tower' && meta.towerFloor !== undefined) {
                    const gainedFloorExp = getDreamTowerFloorBonusExp(meta.towerFloor);
                    const nextBank = Number(nextFlags.v2DreamTowerBankExp ?? 0) + gainedFloorExp;
                    if (meta.towerFloor >= 7) {
                      nextFlags.v2DreamTowerFloor = 1;
                      nextFlags.v2DreamTowerClears = Number(nextFlags.v2DreamTowerClears ?? 0) + 1;
                      nextFlags.v2DreamTowerBankExp = nextBank + 25000;
                      extraPearls += 8000;
                      setActiveReward({
                        heading: '梦幻之塔 · 七层通关！',
                        subtitle: '已斩获塔顶终极经验池与 8,000 珍珠，回塔内即可一键领走！',
                        items: [
                          { kind: 'pearl', label: '塔顶珍珠奖', amountText: '+8,000' },
                          { kind: 'gift', label: '累计塔池经验', amountText: `+${(nextBank + 25000).toLocaleString()}` },
                        ],
                      });
                    } else {
                      nextFlags.v2DreamTowerFloor = meta.towerFloor + 1;
                      nextFlags.v2DreamTowerBankExp = nextBank;
                      showV2Toast(`第 ${meta.towerFloor} 层已通过！累计经验 +${gainedFloorExp.toLocaleString()}！`);
                    }
                  } else if (activeArenaBattle.modeId === 'brawl' && extraEv > 0) {
                    showV2Toast(`精灵大乱斗大获全胜！获得 +${extraEv} 努力值池与 +${extraPearls.toLocaleString()} 珍珠！`);
                  }

                  finalSave = {
                    ...finalSave,
                    pearls: finalSave.pearls + extraPearls,
                    reputation: finalSave.reputation + extraRep,
                    flags: nextFlags,
                    v3: {
                      ...finalSave.v3,
                      evPool: finalSave.v3.evPool + extraEv,
                    },
                  };
                }
                if (activeStoryBattleEpisode && (res.outcome === 'win' || res.outcome === 'caught')) {
                  finalSave = writeSlotStory(finalSave, markStoryBattleWon(
                    readSlotStory(finalSave), activeStoryBattleEpisode.id, undefined, new Date().toISOString(),
                  ));
                }
                setV2Save(finalSave);
                if (res.outcome === 'caught' && caughtToStorage) {
                  showV2Toast('随身背包已满，新收服的精灵已安全送入精灵仓库！');
                }
              }
              if (activeStoryBattleEpisode) {
                const won = res.outcome === 'win' || res.outcome === 'caught';
                if (won) {
                  const returnEpId = activeStoryBattleEpisode.id;
                  setStoryBattleEpisodeId(null);
                  openStoryEpisode(returnEpId, 'after_battle_victory');
                  return;
                }
                const returnEpId = activeStoryBattleEpisode.id;
                setStoryBattleEpisodeId(null);
                openStoryEpisode(returnEpId, 'battle_prompt');
                return;
              }
              const returnArenaMode = activeArenaBattle?.modeId ?? null;
              setActiveArenaBattle(null);
              setLiveBattlePreset(null);
              setScreenMode(isLiveOverworld || !isQaMode ? battleReturnScreen : 'hub');
              if (returnArenaMode) {
                setArenaOverlay(returnArenaMode);
              }
            }}
            onExit={() => {
              if (activeStoryBattleEpisode) {
                const returnEpId = activeStoryBattleEpisode.id;
                setStoryBattleEpisodeId(null);
                openStoryEpisode(returnEpId, 'battle_prompt');
                return;
              }
              const wasLive = Boolean(liveBattlePreset);
              const returnArenaMode = activeArenaBattle?.modeId ?? null;
              setActiveArenaBattle(null);
              setLiveBattlePreset(null);
              setScreenMode(wasLive || !isQaMode ? battleReturnScreen : 'hub');
              if (returnArenaMode) {
                setArenaOverlay(returnArenaMode);
              }
            }}
            onRetry={() => setBattleRunSeq((n) => n + 1)}
            onOpenEvAllocator={activeStoryBattleEpisode ? undefined : () => {
              setArenaOverlay('none');
              setScreenMode('ev_allocator');
            }}
            onOpenMegaEvo={activeStoryBattleEpisode || liveBattlePreset?.isOverrideTeam ? undefined : (candId) => {
              setArenaOverlay('none');
              setMegaCandidateId(candId);
              setScreenMode('mega_evo');
            }}
            onStageReady={handleBattleReady}
          />
        )}

        {screenMode === 'victory' && (
          <BattleVictoryPlate
            summary={demoVictorySummary}
            standalone
            onContinue={() => setScreenMode('hub')}
            onOpenEvAllocator={() => setScreenMode('ev_allocator')}
            onOpenMegaEvo={() => {
              setMegaCandidateId('huobaotu_mega');
              setScreenMode('mega_evo');
            }}
          />
        )}

        {screenMode === 'defeat' && (
          <BattleDefeatPlate
            summary={demoDefeatSummary}
            standalone
            onReturn={() => setScreenMode('hub')}
            onRetry={() => {
              setBattleRunSeq((n) => n + 1);
              setScreenMode('battle');
            }}
            onOpenEvAllocator={() => setScreenMode('ev_allocator')}
          />
        )}

        {screenMode === 'ev_allocator' && (
          <EvAllocatorV2
            party={isRealAuth ? v2Save.party : evParty}
            initialEvPool={isRealAuth ? v2Save.v3.evPool : evPool}
            standalone
            onClose={() => setScreenMode(isQaMode ? 'hub' : battleReturnScreen)}
            onCommit={(updatedParty, remainingPool) => {
              const party = alignPartyUpdate(v2SaveRef.current.party, updatedParty);
              if (!party && isRealAuth) {
                showV2Toast('队伍已变化，请重新选择伙伴。');
                return;
              }
              setEvParty(updatedParty);
              setEvPool(remainingPool);
              if (party) {
                setV2Save((prev) => ({
                  ...prev,
                  party,
                  v3: { ...prev.v3, evPool: remainingPool },
                }));
              }
            }}
          />
        )}

        {screenMode === 'mega_evo' && (
          <MegaEvoV2
            initialCandidateId={megaCandidateId}
            onExit={() => setScreenMode(isQaMode ? 'hub' : battleReturnScreen)}
            onStageReady={handleBattleReady}
          />
        )}

        {(screenMode === 'world_map' || worldMapOverlayOpen) && (
          <WorldMapV2
            currentMapId={currentMapId}
            serverLabel={selectedServerLabel}
            ownedBadges={ownedBadges}
            activeQuestTargetMapId={activeQuestTargetMapId}
            playerGender={playerGender}
            simulateError={simulateMapError}
            onTravel={handleWorldMapTravel}
            onClose={() => {
              setSimulateMapError(null);
              if (worldMapOverlayOpen) {
                setWorldMapOverlayOpen(false);
              } else {
                setScreenMode('hub');
              }
            }}
            onStageReady={handleWorldMapReady}
          />
        )}

        {partyOverlay.open && (
          <PartyV2
            key={`${partyOverlay.view}-${partyOverlay.tab}`}
            save={v2Save}
            initialTab={partyOverlay.tab}
            initialView={partyOverlay.view}
            onUpdateSave={setV2Save}
            onOpenEvAllocator={() => {
              setPartyOverlay((p) => ({ ...p, open: false }));
              setEvParty(v2Save.party);
              setEvPool(v2Save.v3.evPool);
              setScreenMode('ev_allocator');
            }}
            onToast={showV2Toast}
            onClose={() => setPartyOverlay((p) => ({ ...p, open: false }))}
          />
        )}

        {dexOverlay.kind === 'pokedex' && (
          <PokedexV2
            key={`dex-${dexOverlay.tab}`}
            save={v2Save}
            initialTab={dexOverlay.tab}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onClose={() => setDexOverlay({ kind: 'none', tab: 'wiki' })}
          />
        )}

        {dexOverlay.kind === 'goals' && (
          <GoalsV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onClose={() => setDexOverlay({ kind: 'none', tab: 'wiki' })}
          />
        )}

        {dexOverlay.kind === 'guide' && (
          <GuideV2 onClose={() => setDexOverlay({ kind: 'none', tab: 'wiki' })} />
        )}

        {dexOverlay.kind === 'museum' && (
          <MuseumV2
            onReplayPrologue={() => {
              setDexOverlay({ kind: 'none', tab: 'wiki' });
              setProloguePinnedAct(null);
              setScreenMode('prologue');
            }}
            onClose={() => setDexOverlay({ kind: 'none', tab: 'wiki' })}
          />
        )}

        {workshopOverlay.kind === 'workshop' && (
          <HomeWorkshopV2
            key={`wk-${workshopOverlay.tab}`}
            save={v2Save}
            initialTab={workshopOverlay.tab}
            onUpdateSave={setV2Save}
            onOpenEvAllocator={() => {
              setWorkshopOverlay({ kind: 'none', tab: 'wheel' });
              setEvParty(v2Save.party);
              setEvPool(v2Save.v3.evPool);
              setScreenMode('ev_allocator');
            }}
            onOpenHatchery={() => setWorkshopOverlay({ kind: 'hatchery', tab: 'wheel' })}
            onToast={showV2Toast}
            onClose={() => setWorkshopOverlay({ kind: 'none', tab: 'wheel' })}
          />
        )}

        {workshopOverlay.kind === 'heal' && (
          <HealMachineV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onClose={() => setWorkshopOverlay({ kind: 'none', tab: 'wheel' })}
          />
        )}

        {workshopOverlay.kind === 'hatchery' && (
          <EggHatcheryV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onOpenBreeding={() => setWorkshopOverlay({ kind: 'workshop', tab: 'breed' })}
            onToast={showV2Toast}
            onClose={() => setWorkshopOverlay({ kind: 'none', tab: 'wheel' })}
          />
        )}

        {shopOverlay.kind === 'bag' && (
          <BagV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onOpenParty={() => {
              setShopOverlay({ kind: 'none', shopTab: 'supply' });
              setPartyOverlay({ open: true, view: 'party', tab: 'info' });
            }}
            onOpenHatchery={() => {
              setShopOverlay({ kind: 'none', shopTab: 'supply' });
              setWorkshopOverlay({ kind: 'hatchery', tab: 'wheel' });
            }}
            onToast={showV2Toast}
            onClose={() => setShopOverlay({ kind: 'none', shopTab: 'supply' })}
          />
        )}

        {shopOverlay.kind === 'shop' && (
          <ItemShopV2
            key={`shop-${shopOverlay.shopTab}`}
            save={v2Save}
            initialTab={shopOverlay.shopTab}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onClose={() => setShopOverlay({ kind: 'none', shopTab: 'supply' })}
          />
        )}

        {shopOverlay.kind === 'stamp_shop' && (
          <BillStampShopV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onClose={() => setShopOverlay({ kind: 'none', shopTab: 'supply' })}
          />
        )}

        {shopOverlay.kind === 'costume' && (
          <CostumeRoomV2
            save={v2Save}
            initialPreviewId={shopOverlay.costumePreviewId}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onClose={() => setShopOverlay({ kind: 'none', shopTab: 'supply' })}
          />
        )}

        {manorOverlay === 'summon' && (
          <SummonCircleV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onClose={() => setManorOverlay('none')}
          />
        )}

        {manorOverlay === 'farm' && (
          <ManorFarmV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onClose={() => setManorOverlay('none')}
          />
        )}

        {manorOverlay === 'cook' && (
          <ManorCookV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onClose={() => setManorOverlay('none')}
          />
        )}

        {manorOverlay === 'flip' && (
          <ManorFlipCardV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onClose={() => setManorOverlay('none')}
          />
        )}

        {arenaOverlay === 'dream_tower' && (
          <DreamTowerV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onLaunchBattle={(payload) => {
              setArenaOverlay('none');
              setStoryBattleEpisodeId(null);
              setActiveArenaBattle(payload);
              setBattleReturnScreen('world_hud');
              setLiveBattlePreset(payload.preset);
              setBattleMode(payload.preset.mode);
              setBattleRunSeq((n) => n + 1);
              setScreenMode('battle');
            }}
            onClose={() => setArenaOverlay('none')}
          />
        )}

        {arenaOverlay === 'king_war' && (
          <KingBattleV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onLaunchBattle={(payload) => {
              setArenaOverlay('none');
              setStoryBattleEpisodeId(null);
              setActiveArenaBattle(payload);
              setBattleReturnScreen('world_hud');
              setLiveBattlePreset(payload.preset);
              setBattleMode(payload.preset.mode);
              setBattleRunSeq((n) => n + 1);
              setScreenMode('battle');
            }}
            onClose={() => setArenaOverlay('none')}
          />
        )}

        {arenaOverlay === 'tianji' && (
          <TianjiRaceV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onLaunchBattle={(payload) => {
              setArenaOverlay('none');
              setStoryBattleEpisodeId(null);
              setActiveArenaBattle(payload);
              setBattleReturnScreen('world_hud');
              setLiveBattlePreset(payload.preset);
              setBattleMode(payload.preset.mode);
              setBattleRunSeq((n) => n + 1);
              setScreenMode('battle');
            }}
            onClose={() => setArenaOverlay('none')}
          />
        )}

        {arenaOverlay === 'illusion' && (
          <IllusionSpaceV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onLaunchBattle={(payload) => {
              setArenaOverlay('none');
              setStoryBattleEpisodeId(null);
              setActiveArenaBattle(payload);
              setBattleReturnScreen('world_hud');
              setLiveBattlePreset(payload.preset);
              setBattleMode(payload.preset.mode);
              setBattleRunSeq((n) => n + 1);
              setScreenMode('battle');
            }}
            onClose={() => setArenaOverlay('none')}
          />
        )}

        {arenaOverlay === 'brawl' && (
          <BrawlArenaV2
            save={v2Save}
            onUpdateSave={setV2Save}
            onToast={showV2Toast}
            onRewardCelebration={setActiveReward}
            onLaunchBattle={(payload) => {
              setArenaOverlay('none');
              setStoryBattleEpisodeId(null);
              setActiveArenaBattle(payload);
              setBattleReturnScreen('world_hud');
              setLiveBattlePreset(payload.preset);
              setBattleMode(payload.preset.mode);
              setBattleRunSeq((n) => n + 1);
              setScreenMode('battle');
            }}
            onClose={() => setArenaOverlay('none')}
          />
        )}

        {activeReward && (
          <RewardCelebrationV2
            reward={activeReward}
            reducedMotion={quality.reducedMotionActive}
            variant="sunny"
            onDismiss={() => setActiveReward(null)}
          />
        )}

        {guard.kind === 'none' && v2ToastMsg && (
          <div
            className={`v2-pt-toast${
              screenMode === 'char_select' || screenMode === 'starter_select'
                ? ' v2-pt-toast--selection'
                : partyOverlay.open ||
                  dexOverlay.kind !== 'none' ||
                  workshopOverlay.kind !== 'none' ||
                  shopOverlay.kind !== 'none' ||
                  manorOverlay !== 'none' ||
                  arenaOverlay !== 'none' ||
                  worldMapOverlayOpen
                    ? ''
                    : ' v2-pt-toast--overworld'
            }`}
            role="status"
            aria-live="polite"
          >
            <img
              src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')}
              alt=""
              className="v2-pt-toast-cap"
              aria-hidden="true"
            />
            <img
              src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')}
              alt=""
              className="v2-pt-toast-mid"
              aria-hidden="true"
            />
            <img
              src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')}
              alt=""
              className="v2-pt-toast-cap"
              aria-hidden="true"
            />
            <span className="v2-pt-toast-txt">{v2ToastMsg}</span>
          </div>
        )}

        {screenMode === 'hub' && (
          <div className="v2-hub-shell" data-v2-screen="hub" data-v2-lab-public={labPublic ? '1' : '0'}>
            <div className="v2-hub-panel">
              {labPublic ? (
                <div className="v2-hub-lab-chip" data-v2-lab-chip="1">
                  少年精灵王 · 开发进度实验台（独立演示沙箱，不影响正式服存档）
                </div>
              ) : (
                <div className="v2-guard-kicker">V2 Clean-Room 验收台</div>
              )}
              <h1 className="v2-guard-title">
                {labPublic ? '新版本模块实机体验' : '已交付模块与预设验收'}
              </h1>
              <p className="v2-guard-body">
                {labPublic
                  ? '点击下方任意编号进入纯净全屏体验；按 ESC（或点击退出/返回）可随时回到这里切换模块、画质与动效档位。'
                  : '点击下方任意场景进入纯净全屏实机验收；按 ESC（或点击退出）可随时返回这里切换模式、画质与动效档位。'}
              </p>

              <div className="v2-hub-actions">
                <button
                  type="button"
                  className="v2-btn v2-btn--primary"
                  onClick={() => {
                    setWorldMapOverlayOpen(false);
                    navigateOverworldMap('shanbei');
                  }}
                >
                  3.1 大世界舞台（扇贝镇）
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--primary"
                  onClick={() => {
                    setWorldMapOverlayOpen(false);
                    navigateOverworldMap('route11');
                  }}
                >
                  3.1 野外明雷（11号公路）
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--primary"
                  onClick={() => {
                    setWorldMapOverlayOpen(false);
                    navigateOverworldMap('home');
                  }}
                >
                  3.2 我的小屋舞台
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--primary"
                  onClick={() => {
                    setWorldMapOverlayOpen(false);
                    navigateOverworldMap('manor');
                  }}
                >
                  3.2 庄园 · 召唤阵/果园/料理/翻牌
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--primary"
                  onClick={() => {
                    setWorldMapOverlayOpen(false);
                    navigateOverworldMap('battle_center');
                  }}
                >
                  3.2 对战中心 · 梦幻之塔/王者之战/田忌赛马/幻象/大乱斗
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--primary"
                  onClick={() => {
                    setWorldMapOverlayOpen(false);
                    setCurrentMapId('home');
                    setScreenMode('home_hud');
                    setWorkshopOverlay({ kind: 'workshop', tab: 'badges' });
                  }}
                >
                  3.2 勋章墙
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--primary"
                  onClick={() => openStoryEpisode(storyState.progress.activeEpisodeId ?? 'ep-01', 'start')}
                >
                  3.3 主线 90 集剧情剧场
                </button>
              </div>

              <div className="v2-hub-actions">
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => {
                    setSplashInfoOpen(null);
                    setScreenMode('splash');
                  }}
                >
                  2.1 封面页与三枚浮层
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => {
                    setLoadingPreset('loading');
                    setLoadingBackdrop('./assets/maps/splash_cover.jpg');
                    setLoadingAutoProceed(true);
                    setScreenMode('loading');
                  }}
                >
                  2.2 一体化加载屏
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => setScreenMode('login')}
                >
                  2.3 账号登录
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => setScreenMode('register')}
                >
                  2.3 注册趣丸号
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => setScreenMode('char_select')}
                >
                  2.3 三底座选角舞台
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => setScreenMode('server_select')}
                >
                  2.3 选择服务器
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => {
                    setProloguePinnedAct(null);
                    setScreenMode('prologue');
                  }}
                >
                  2.4 开场世界观剧情
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => setScreenMode('starter_select')}
                >
                  2.4 三主宠仪式
                </button>
              </div>

              <div className="v2-hub-actions">
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => {
                    setSimulateMapError(null);
                    setScreenMode('world_map');
                  }}
                >
                  1.1 世界大地图（当前：{currentMapName}）
                </button>
                {V2_BATTLE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`v2-btn ${p.id === battleMode ? 'v2-btn--primary' : 'v2-btn--secondary'}`}
                    onClick={() => {
                      setStoryBattleEpisodeId(null);
                      setLiveBattlePreset(null);
                      setActiveArenaBattle(null);
                      setBattleMode(p.mode);
                      setBattleRunSeq((n) => n + 1);
                      setScreenMode('battle');
                    }}
                  >
                    1.2 战斗 · {p.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => setScreenMode('victory')}
                >
                  1.4 战后胜利与升级结算
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => setScreenMode('defeat')}
                >
                  1.4 战败战术分析
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => setScreenMode('ev_allocator')}
                >
                  1.4 努力值分配仪
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn--secondary"
                  onClick={() => {
                    setMegaCandidateId('huobaotu_mega');
                    setScreenMode('mega_evo');
                  }}
                >
                  1.4 超进化觉醒仪式
                </button>
                {!labPublic && (
                  <>
                    <button
                      type="button"
                      className="v2-btn v2-btn--secondary"
                      onClick={() => {
                        setSimulateMapError('模拟网络中断：世界地图纹理载入失败');
                        setScreenMode('world_map');
                      }}
                    >
                      1.1 测错误重试态
                    </button>
                    <button
                      type="button"
                      className="v2-btn v2-btn--secondary"
                      onClick={() => setScreenMode('phase0')}
                    >
                      Phase 0 光学锚点底座
                    </button>
                  </>
                )}
              </div>

              <div className="v2-hub-controls">
                <div className="v2-bench-group" role="group" aria-label="画质与降级切换">
                  {qualityOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`v2-bench-pill${quality.preference === opt.id ? ' v2-bench-pill--active' : ''}`}
                      onClick={() => setV2QualityPreference(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`v2-bench-pill${quality.reducedMotionActive ? ' v2-bench-pill--active' : ''}`}
                    onClick={() =>
                      setV2ReducedMotionPref(quality.reducedMotionActive ? 'off' : 'on')
                    }
                  >
                    减少动效: {quality.reducedMotionActive ? '开' : '关'}
                  </button>
                  <button
                    type="button"
                    className="v2-bench-pill"
                    onClick={() => setPlayerGender((g) => (g === 'boy' ? 'girl' : 'boy'))}
                  >
                    主角形象: {playerGender === 'boy' ? '男主角' : '女主角'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {screenMode === 'phase0' && (
          <>
            <div ref={hostRef} className="v2-pixi-host" />
            <div className="v2-bench-bar">
              <div className="v2-bench-chip">
                <span>V2 Clean-Room 底座（Phase 0）</span>
                <span className="v2-bench-metrics">
                  渲染: {backend.toUpperCase()} · 光学锚点: {anchorCount} 张 · 档位: {quality.tier.toUpperCase()}
                </span>
              </div>
              <div className="v2-bench-chip">
                <button
                  type="button"
                  className="v2-bench-pill"
                  onClick={() => setScreenMode('world_map')}
                >
                  切到 1.1 世界大地图
                </button>
                <button
                  type="button"
                  className={`v2-bench-pill${showOverlayGuides ? ' v2-bench-pill--active' : ''}`}
                  onClick={() => setShowOverlayGuides((v) => !v)}
                >
                  {showOverlayGuides ? '隐藏光学标线' : '显示光学标线'}
                </button>
                <button
                  type="button"
                  className="v2-bench-pill"
                  onClick={() => setPulseSeq((n) => n + 1)}
                >
                  测试光学受击波
                </button>
              </div>
            </div>

            <div className="v2-bench-dock">
              <div className="v2-bench-group" role="group" aria-label="画质与降级切换">
                {qualityOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`v2-bench-pill${quality.preference === opt.id ? ' v2-bench-pill--active' : ''}`}
                    onClick={() => setV2QualityPreference(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`v2-bench-pill${quality.reducedMotionActive ? ' v2-bench-pill--active' : ''}`}
                  onClick={() =>
                    setV2ReducedMotionPref(quality.reducedMotionActive ? 'off' : 'on')
                  }
                >
                  减少动效: {quality.reducedMotionActive ? '开' : '关'}
                </button>
              </div>

              <div className="v2-bench-group" role="group" aria-label="系统守卫抽检">
                <button
                  type="button"
                  className="v2-bench-pill"
                  onClick={() =>
                    setGuard({
                      kind: 'sync_conflict',
                      onUseServer: () => setGuard({ kind: 'none' }),
                      onExportBackup: () => setGuard({ kind: 'none' }),
                    })
                  }
                >
                  测冲突窗
                </button>
                <button
                  type="button"
                  className="v2-bench-pill"
                  onClick={() =>
                    setGuard({
                      kind: 'reward_celebration',
                      title: '测试奖励（ESC 可关）',
                      items: [
                        { label: '超级精灵球', count: 5 },
                        { label: '珍珠', count: 2000 },
                      ],
                      onDismiss: () => setGuard({ kind: 'none' }),
                    })
                  }
                >
                  测奖励/ESC
                </button>
                <button
                  type="button"
                  className="v2-bench-pill"
                  onClick={() => setOfflineMsg((m) => (m ? null : '网络连接暂时中断，已切为本地暂存模式'))}
                >
                  测断网条
                </button>
                <button
                  type="button"
                  className="v2-bench-pill"
                  onClick={() => setDuelVisible((v) => !v)}
                >
                  测约战条
                </button>
                <button
                  type="button"
                  className="v2-bench-pill"
                  onClick={() => setLazyMsg((m) => (m ? null : '正在载入场景纹理…'))}
                >
                  测加载态
                </button>
              </div>
            </div>
          </>
        )}

        <V2SystemGuards
          offlineMessage={guard.kind === 'none' ? offlineMsg : null}
          onRetryOnline={() => {
            if (rosterUnavailable) {
              void leaveRole();
              return;
            }
            if (!isRealAuthRef.current) {
              setOfflineMsg(null);
              return;
            }
            void syncMgrRef.current?.flushIfDirty(v2SaveRef.current).then((ok) => {
              if (ok) setOfflineMsg(null);
            });
          }}
          duelInvite={
            duelVisible
              ? {
                  fromNickname: '龙脉之骑士',
                  roomCode: 'A7K9M2',
                  onAccept: () => setDuelVisible(false),
                  onDismiss: () => setDuelVisible(false),
                }
              : null
          }
          lazyLoadingLabel={guard.kind !== 'none' ? null : leavingRole ? '正在保存冒险进度…' : lazyMsg}
          guard={guard}
        />
      </div>
    </div>
  );
};
