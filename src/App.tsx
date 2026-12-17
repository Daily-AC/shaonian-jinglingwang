import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './styles/session-guards-ghibli.css';

declare global {
  interface ImportMeta {
    readonly env: {
      readonly VITE_PROD_LOCKDOWN?: string;
      readonly [key: string]: string | boolean | undefined;
    };
  }
}
import { HandPaintedIcon } from './components/Icons.tsx';
import { HomeHud, type ActiveModal } from './components/HomeHud.tsx';
import type { Invitation } from './features/lantern/trail.ts';
import type { FeedbackDraftSnapshot } from './components/FeedbackModal.tsx';
import { canVisitFestival, festivalProgress } from '../shared/festival.ts';
import { HD_HEIGHT, HD_WIDTH, computeStageScale } from './engine/stageScale.ts';
import {
  PRIVATE_SOLO_MAPS,
  sanitizeChatText,
  type AuthUser,
  type ChatChannel,
  type FriendRealtimeEvent,
  type RemoteAvatar,
  type RemotePlayerState,
  type SaveSlotsTuple,
} from '../shared/protocol.ts';
import type {
  BgmSource,
  CaptureReceipt,
  DialogueChoice,
  DialogueLine,
  FeatureGateKey,
  GymDef,
  GymRank,
  HuntKind,
  MailMessage,
  MapDisplaySprite,
  MapEasterEggDef,
  MapId,
  NpcDef,
  QuestStepDef,
  SaveSlot,
  SpriteInstance,
  StatKey,
  Stats,
  WeatherType,
} from './data/types.ts';
import { assetUrl, getMirrorHealthSummary } from './utils/assetUrl.ts';
import {
  createReviewDemoAuthUser,
  createReviewDemoSave,
  createReviewDemoSlots,
  isLocalReviewHost,
  readReviewNodeParam,
} from './utils/reviewSandbox.ts';
import {
  getAssetCacheSignal,
  getMapAssetPaths,
  isPackMarkedReady,
  loadAssetManifest,
  preloadAssets,
  startIdleMultiplayerWarmup,
  type AssetPreloadSnapshot,
  type PreloadPackKind,
} from './engine/assetPreloader.ts';
import {
  detectIsMobileDevice,
  detectScreenOrientation,
  setCurrentStageScale,
  subscribePerfProfile,
} from './engine/perfProfile.ts';
import {
  calcHotSpringSoakExp,
  calcKingWarRewardPearls,
  HOT_SPRING_PEARL_REWARD,
} from './data/economyConfig.ts';
import { getSpecies, getSpriteAssetPath, SPECIES, type StarterId } from './data/sprites.ts';
import {
  COSTUMES_BY_ID,
  DAILY_ACTIVITY_CHESTS,
  FEATURE_UNLOCK_META,
  GYMS,
  ITEMS,
  MAIN_QUESTS,
  MAPS,
  PLAYER_GOALS,
  TUTORIAL_STEPS,
  tutorialCallout,
} from './data/world.ts';
import {
  addExp,
  applyEv,
  calcPearlReward,
  calcStats,
  calcTrainerCp,
  createSpriteInstance,
  evaluateGymRank,
  evaluateLegendRank,
  evolveSprite,
  getDisplaySpeciesId,
  getStarterCounter,
  healParty,
  isSpriteShiny,
  MAX_PARTY_SIZE,
  shouldAutoHealAfterBattle,
} from './engine/core.ts';
import { resolveBillBlessingStages } from './engine/battleSetup.ts';
import {
  clearUserLocalCache,
  createDemoMemorySave,
  createFreshSave,
  ensureV3State,
  exportSaveJson,
  getRealTodayKey,
  getVirtualDayKey,
  grantHonorPoints,
  recordDailyTask,
  refreshDailyIfNeeded,
  refreshSummonDay,
  resolveDailyActivityState,
  type SaveStore,
} from './engine/save.ts';
import {
  getAssetCacheStats,
  getPerfSnapshot,
  predecodeBatch,
  startPerfMonitor,
} from './engine/assetCache.ts';
import {
  actionPetMegaEvolve,
  blessFriendHomeApi,
  cancelServerTimer,
  claimServerMail,
  claimServerTimer,
  createServerSaveSlot,
  deliverMilestoneMail,
  fetchFriends,
  fetchMe,
  fetchPlayerMails,
  fetchSaveSlotBinary,
  fetchSaves,
  isApiError,
  logoutAccount,
  markServerMailRead,
  onServerBuildChanged,
  onSessionReplaced,
  startServerTimer,
  type AuthoritativeActionBridge,
  type ClaimServerMailResponse,
  type ClaimServerMailUpdatedSlot,
  type ServerPlayerMail,
} from './engine/api.ts';
import { bindPageAccount, getBoundPageAccount, getPageAccountEpoch } from './engine/pageAccount.ts';
import { creditReceipt, mergeSlotCredit, type SlotCredit } from './engine/slotCredit.ts';
import { SaveSyncManager, type SaveSyncSnapshot } from './engine/saveSync.ts';
import {
  applyCloudSlotToSync,
  applyConflictResolutionUseServer,
  clearLastSlotPref,
  createEmptyMemoryStore,
  finalizeServerConfirmOnReady,
  prepareServerConfirmSave,
  putSlotInMemoryStore,
  readLastSlotPref,
  removeSlotFromMemoryStore,
  writeLastSlotPref,
} from './engine/slotEntryFlow.ts';
import { WorldMultiplayerClient, type MultiplayerSnapshot } from './engine/multiplayer.ts';
import { createTabLock, type TabLockController } from './engine/tabLock.ts';
import type {
  BlessFriendHomeResponse,
  MilestoneMailRefKey,
  PvpMatchEndReason,
  PvpMode,
  PvpRoomPhase,
  S0CatchupMailPayload,
  StoryBattleHook,
  StoryEpisode,
  StoryProgressState,
} from '../shared/protocol.ts';
import { applyAuthoritativeOverrides } from '../shared/saveCodec/codec.ts';
import { TELEMETRY_CODES, TELEMETRY_FLAGS } from '../shared/telemetryTaxonomy.ts';
import {
  emitTelemetryV2,
  initTelemetryErrorCapture,
  opsBreadcrumbs,
  trackEvent,
} from './engine/telemetry.ts';
import {
  ModalTelemetryTracker,
  trackPvpDisconnect,
  trackPvpMatchEnd,
  trackPvpQueue,
  trackQuotaHit,
} from './features/ops/trackers.ts';
import { PvpClientController, isPvpServerMessage } from './features/pvp/pvpClient.ts';
import type { PvpLobbyTab } from './features/pvp/PvpArenaModal.tsx';
import { useQuotaState } from './features/quota/useQuotaState.ts';
import { getAuthoritativeIslandClock } from './features/quota/quotaMeta.ts';
import { audio } from './engine/audio.ts';
import {
  BagPickupToast,
  MailAlertEnvelopeButton,
  PearlDot,
  resolveHeroCostumeSprite,
  StampBadge,
  UI_ICONS,
  UiIcon,
  UnifiedModal,
  type UiIconKey,
} from './components/FlashChrome.tsx';
import {
  LoadingBarOverlay,
  LoginScreen,
  ServerSelectScreen,
  SplashScreen,
  StarterSelectScreen,
} from './components/EntryScreens.tsx';
import {
  warmWorldImageCache,
  WorldStage,
  type HomeFeatureId,
  type HomeShortcutKind,
  type ManorHotspotId,
  type WildEncounterPayload,
  type WorldStageHandle,
} from './components/WorldStage.tsx';
import { AssetLoadingScreen, MobilePortraitBar } from './components/AssetLoadingScreen.tsx';
import { DialogueOverlay } from './components/DialogueOverlay.tsx';
import { TutorialSpotlight, type SpotlightTarget } from './components/TutorialSpotlight.tsx';
import type { BattleConfig, BattleDebugHandle, BattleResult } from './components/BattleStage.tsx';
import type {
  BattleCenterLaunchPayload,
  BattleCenterMode,
  HomeWorkshopTab,
  ShopAndCostumeTab,
  TianjiMatchState,
} from './data/uiTypes.ts';
import type { AudioSettingsPatch } from './components/QuizAndMuseumModals.tsx';
import type { ActivityHubTab, QuotaController, V3PickupToastPayload } from './components/V3DailyModals.tsx';
import type { V2SaveState } from './v2/runtime/v2SaveKernel.ts';
import { lazyComponent, prefetchLazyComponents, registerPrefetcher } from './utils/lazyComponent.tsx';
import { readClientBuildId } from './utils/buildId.ts';
import { LazyModalLoadingOverlay } from './components/InlineSpinner.tsx';
import {
  parseRewardToastText,
  type RewardCelebrationEntry,
  type RewardCelebrationPayload,
} from './engine/rewardParser.ts';

// 首屏（启动页、登录、选服、选宠、大地图）之外的界面按需加载，进世界后低并发空闲预取轻型弹窗；重型战斗/竞技/日常模块严格按需加载
const HomePhoto = lazyComponent(
  () => import('./features/lantern/HomePhoto.tsx').then(m => m.HomePhoto),
  { overlay: false, prefetchMode: 'ondemand' },
);
const Festival = lazyComponent(
  () => import('./features/lantern/Festival.tsx').then(m => m.Festival),
  { label: '正在前往春雷灯会', sublabel: '电咩咩在桥边等你', prefetchMode: 'ondemand' },
);
const loadBattleStage = () => import('./components/BattleStage.tsx');
const loadBattleV2Adapter = () => import('./components/BattleV2Adapter.tsx');
const loadV2Base = () => import('./components/V2LiveModals.tsx');
const withV2Base = <M,>(load: () => Promise<M>) => () =>
  Promise.all([loadV2Base(), load()]).then(([, mod]) => mod);
const loadGoalsAndGuideV2 = withV2Base(() => import('./v2/dex/GoalsAndGuideV2.tsx'));
const loadHealAndHatcheryV2 = withV2Base(() => import('./v2/workshop/HealAndHatcheryV2.tsx'));
const loadBagAndShopV2 = withV2Base(() => import('./v2/shop/BagAndShopV2.tsx'));
const loadQuizAndMuseum = () => import('./components/QuizAndMuseumModals.tsx');
const loadV3Daily = () => import('./components/V3DailyModals.tsx');
const loadFeedback = () => import('./components/FeedbackModal.tsx');
const loadUpdates = () => import('./components/UpdatesModal.tsx');
const loadPvpArena = () => import('./features/pvp/PvpArenaModal.tsx');
let storyFeatureModPromise: Promise<typeof import('./features/story/index.ts')> | null = null;
const loadStoryFeature = () => {
  if (!storyFeatureModPromise) {
    storyFeatureModPromise = import('./features/story/index.ts').catch((err) => {
      storyFeatureModPromise = null;
      throw err;
    });
  }
  return storyFeatureModPromise;
};
registerPrefetcher(loadStoryFeature);
const loadQuotaUi = () => import('./features/quota/index.ts');

const BattleStage = lazyComponent(loadBattleStage, (m) => m.BattleStage, { prefetchMode: 'ondemand' });
const BattleV2Adapter = lazyComponent(loadBattleV2Adapter, (m) => m.BattleV2Adapter, { prefetchMode: 'ondemand' });
import { arena, canVisit, isIsland, tourRank } from './data/exp1World.ts';
const IslandHost = lazyComponent(() => import('./components/v2hosts/IslandHost.tsx'), m => m.IslandHost, { prefetchMode:'ondemand', overlay:false });
const V2WorldMapHost = lazyComponent(() => import('./components/v2hosts/V2WorldMapHost.tsx'), (m) => m.V2WorldMapHost, { prefetchMode: 'ondemand' });
const V2MegaEvoHost = lazyComponent(() => import('./components/v2hosts/V2MegaEvoHost.tsx'), (m) => m.V2MegaEvoHost, { prefetchMode: 'ondemand' });
const V2RewardCelebrationHost = lazyComponent(
  () => import('./components/v2hosts/V2RewardCelebrationHost.tsx'),
  (m) => m.V2RewardCelebrationHost,
  { overlay: false, prefetchMode: 'ondemand' },
);
const V2ManorFarmCookHost = lazyComponent(() => import('./components/v2hosts/V2ManorFarmCookHost.tsx'), (m) => m.V2ManorFarmCookHost, { prefetchMode: 'ondemand' });
const V2BattleCenterHost = lazyComponent(() => import('./components/v2hosts/V2BattleCenterHost.tsx'), (m) => m.V2BattleCenterHost, { prefetchMode: 'ondemand' });
const V2StoryHost = lazyComponent(() => import('./components/v2hosts/V2StoryHost.tsx'), (m) => m.V2StoryHost, { prefetchMode: 'ondemand' });
const PartyV2 = lazyComponent(withV2Base(() => import('./v2/party/PartyV2.tsx')), (m) => m.PartyV2, { prefetchMode: 'ondemand' });
const PokedexV2 = lazyComponent(withV2Base(() => import('./v2/dex/PokedexV2.tsx')), (m) => m.PokedexV2, { prefetchMode: 'ondemand' });
const GoalsV2 = lazyComponent(loadGoalsAndGuideV2, (m) => m.GoalsV2, { prefetchMode: 'ondemand' });
const GuideV2 = lazyComponent(loadGoalsAndGuideV2, (m) => m.GuideV2, { prefetchMode: 'ondemand' });
const MuseumV2 = lazyComponent(loadGoalsAndGuideV2, (m) => m.MuseumV2, { prefetchMode: 'ondemand' });
const HomeWorkshopV2 = lazyComponent(withV2Base(() => import('./v2/workshop/HomeWorkshopV2.tsx')), (m) => m.HomeWorkshopV2, { prefetchMode: 'ondemand' });
const EggHatcheryV2 = lazyComponent(loadHealAndHatcheryV2, (m) => m.EggHatcheryV2, { prefetchMode: 'ondemand' });
const HealMachineV2 = lazyComponent(loadHealAndHatcheryV2, (m) => m.HealMachineV2, { prefetchMode: 'ondemand' });
const BagV2 = lazyComponent(loadBagAndShopV2, (m) => m.BagV2, { prefetchMode: 'ondemand' });
const BillStampShopV2 = lazyComponent(loadBagAndShopV2, (m) => m.BillStampShopV2, { prefetchMode: 'ondemand' });
const CostumeRoomV2 = lazyComponent(withV2Base(() => import('./v2/shop/CostumeRoomV2.tsx')), (m) => m.CostumeRoomV2, { prefetchMode: 'ondemand' });
const ItemShopV2 = lazyComponent(loadBagAndShopV2, (m) => m.ItemShopV2, { prefetchMode: 'ondemand' });
const SummonCircleV2 = lazyComponent(withV2Base(() => import('./v2/manor/SummonCircleV2.tsx')), (m) => m.SummonCircleV2, { prefetchMode: 'ondemand' });
const ManorFlipCardV2 = lazyComponent(withV2Base(() => import('./v2/manor/ManorFlipCardV2.tsx')), (m) => m.ManorFlipCardV2, { prefetchMode: 'ondemand' });
const EvAllocatorV2 = lazyComponent(withV2Base(() => import('./v2/postbattle/EvAllocatorV2.tsx')), (m) => m.EvAllocatorV2, { prefetchMode: 'ondemand' });
const PrologueV2 = lazyComponent(withV2Base(() => import('./v2/ceremony/PrologueV2.tsx')), (m) => m.PrologueV2, { prefetchMode: 'ondemand' });
const PvpArenaModal = lazyComponent(loadPvpArena, (m) => m.PvpArenaModal, { prefetchMode: 'ondemand' });
const IslandCalendarWidget = lazyComponent(loadQuotaUi, (m) => m.IslandCalendarWidget);
const S0CatchupMailModal = lazyComponent(loadQuotaUi, (m) => m.S0CatchupMailModal);
const QuizModal = lazyComponent(loadQuizAndMuseum, (m) => m.QuizModal, { prefetchMode: 'ondemand' });
const SettingsModal = lazyComponent(loadQuizAndMuseum, (m) => m.SettingsModal, { prefetchMode: 'ondemand' });
const ActivitiesHubModal = lazyComponent(loadV3Daily, (m) => m.ActivitiesHubModal, { prefetchMode: 'ondemand' });
const ConstellationModal = lazyComponent(loadV3Daily, (m) => m.ConstellationModal, { prefetchMode: 'ondemand' });
const DailyActivityAndVipModal = lazyComponent(loadV3Daily, (m) => m.DailyActivityAndVipModal, { prefetchMode: 'ondemand' });
const HotSpringSignModal = lazyComponent(loadV3Daily, (m) => m.HotSpringSignModal, { prefetchMode: 'ondemand' });
const Hunt3TierModal = lazyComponent(loadV3Daily, (m) => m.Hunt3TierModal, { prefetchMode: 'ondemand' });
const MailBoxModal = lazyComponent(loadV3Daily, (m) => m.MailBoxModal, { prefetchMode: 'ondemand' });
const QuwanTimesModal = lazyComponent(loadV3Daily, (m) => m.QuwanTimesModal, { prefetchMode: 'ondemand' });
const FeedbackModal = lazyComponent(loadFeedback, (m) => m.FeedbackModal);
const UpdatesModal = lazyComponent(loadUpdates, (m) => m.UpdatesModal);
const loadSocialModals = () => import('./components/SocialModals.tsx');
const OnlineTrainerCardModal = lazyComponent(loadSocialModals, (m) => m.OnlineTrainerCardModal, { prefetchMode: 'ondemand' });
const FriendsAndVisitModal = lazyComponent(loadSocialModals, (m) => m.FriendsAndVisitModal, { prefetchMode: 'ondemand' });
const GlobalLeaderboardModal = lazyComponent(loadSocialModals, (m) => m.GlobalLeaderboardModal, { prefetchMode: 'ondemand' });
const LiveChatDrawer = lazyComponent(loadSocialModals, (m) => m.LiveChatDrawer, { prefetchMode: 'ondemand' });

type ScreenMode = 'splash' | 'prologue' | 'login' | 'server' | 'starter' | 'world';

interface PendingDialogue {
  lines: DialogueLine[];
  onDone?: () => void;
  onChoice?: (choice: DialogueChoice, index: number) => void;
}

interface PendingMegaCinema {
  uid: string;
  fromSpeciesId: string;
  toSpeciesId: string;
  spriteName: string;
  isShiny: boolean;
  level?: number;
  statDelta: Stats;
}

interface ActiveBattleWrap {
  nextDuel?: BattleConfig;
  config: BattleConfig;
  gym?: GymDef;
  bossSpeciesId?: string;
  tutorialMode?: 'xiaowu' | 'capture';
  centerMeta?: Record<string, unknown>;
  v3Activity?:
    | { kind: 'legend'; speciesId: string; weakened: boolean }
    | { kind: 'weather'; speciesId: string; weather: WeatherType }
    | { kind: 'dream'; speciesId: string };
  storyBattle?: {
    episodeId: string;
    hookId: string;
    feature: typeof import('./features/story/index.ts');
  };
}

interface PickupToastState extends V3PickupToastPayload {
  id: number;
}

interface HotSpringTimerState {
  active: boolean;
  elapsedSec: number;
  totalSec: number;
}

const GYM_RANK_ORDER: Record<GymRank, number> = { A: 1, '2A': 2, '3A': 3 };
const MONKEY_DAILY_CAP = 10;

function isLocalMailSupersededByServer(
  localMail: MailMessage,
  serverRefKeys: ReadonlySet<string>,
): boolean {
  if (serverRefKeys.size === 0) return false;
  if (localMail.id === 'mail_welcome_yuanshen' && serverRefKeys.has('welcome_yuanshen')) {
    return true;
  }
  if (
    localMail.id.startsWith('mail_legend_meicaolu_') &&
    serverRefKeys.has('legend_clear_meicaolu')
  ) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_3_') && serverRefKeys.has('weather_wins_3')) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_6_') && serverRefKeys.has('weather_wins_6')) {
    return true;
  }
  if (localMail.id.startsWith('mail_weather_9_') && serverRefKeys.has('weather_wins_9')) {
    return true;
  }
  return false;
}

interface LootToastState {
  id: number;
  icon: UiIconKey;
  text: string;
}

const PREF_STORAGE_KEY = 'snjlw_ui_prefs_v2';

function loadUiPrefs(): {
  theaterMode: boolean;
  timerEnabled: boolean;
  shakeEnabled: boolean;
  retroDateEgg: boolean;
  autoHealAfterBattle: boolean;
  v2BattleEnabled: boolean;
} {
  try {
    const raw = localStorage.getItem(PREF_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<{
        theaterMode: boolean;
        timerEnabled: boolean;
        shakeEnabled: boolean;
        retroDateEgg: boolean;
        autoHealAfterBattle: boolean;
        v2BattleEnabled: boolean;
      }>;
      return {
        theaterMode: Boolean(p.theaterMode),
        timerEnabled: p.timerEnabled !== false,
        shakeEnabled: p.shakeEnabled !== false,
        retroDateEgg: Boolean(p.retroDateEgg),
        autoHealAfterBattle: Boolean(p.autoHealAfterBattle),
        v2BattleEnabled: p.v2BattleEnabled !== false,
      };
    }
  } catch {
    // ignore storage read error
  }
  return {
    theaterMode: false,
    timerEnabled: true,
    shakeEnabled: true,
    retroDateEgg: false,
    autoHealAfterBattle: false,
    v2BattleEnabled: true,
  };
}

function addUnique(list: string[], id: string): string[] {
  return list.includes(id) ? list : [...list, id];
}

function buildGymTeam(gym: GymDef): SpriteInstance[] {
  return gym.team.map((t) =>
    createSpriteInstance(t.speciesId, t.level, {
      crownTarget: t.isShiny ? 5 : 4,
      isShiny: Boolean(t.isShiny),
      nature: getSpecies(t.speciesId).recommendedNature ?? '平常',
    }),
  );
}

function addItemsToInventory(
  inv: Record<string, number>,
  items?: Array<{ itemId: string; count: number }>,
): Record<string, number> {
  if (!items || items.length === 0) return inv;
  const next = { ...inv };
  for (const it of items) {
    next[it.itemId] = (next[it.itemId] ?? 0) + it.count;
  }
  return next;
}

function toV2SaveState(slot: SaveSlot): V2SaveState {
  return ensureV3State(slot) as V2SaveState;
}

/** 反向克制映射：返回被玩家主宠克制的主宠，用于小武教学战爽快体验 2x 「强」标 */
function getStarterWeakTarget(starterId: StarterId): StarterId {
  if (starterId === 'huoxintu') return 'youyalu';
  if (starterId === 'youyalu') return 'boboxiong';
  return 'huoxintu';
}

/** 根据存档真实进度推导当前最低渐进解锁阶梯 (0..6) */
function computeTutorialStep(save: SaveSlot | null): number {
  if (!save) return 0;
  const raw = typeof save.flags.tutorialStep === 'number' ? save.flags.tutorialStep : 0;
  let derived = raw;
  if (save.flags.xiaowuWarmupDone || save.stats.battlesWon >= 1) derived = Math.max(derived, 1);
  if (save.stats.wildCaught >= 1 || save.caughtSpecies.length >= 2 || save.mapId === 'shanbei') {
    derived = Math.max(derived, 2);
  }
  if (save.badges.includes('badge_victory') || save.badges.length >= 1) derived = Math.max(derived, 3);
  if (save.badges.includes('badge_flame') || save.badges.length >= 2) derived = Math.max(derived, 4);
  if (save.badges.includes('badge_forest') || save.badges.length >= 4) derived = Math.max(derived, 5);
  if (save.badges.includes('badge_steel') || save.badges.length >= 5) derived = Math.max(derived, 6);
  return Math.max(0, Math.min(6, derived));
}

function getUnlockedFeatures(step: number): Set<FeatureGateKey> {
  const def = TUTORIAL_STEPS[Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, step))];
  return new Set(def.unlocks);
}

function readSeenBadges(flags: SaveSlot['flags']): Set<string> {
  const raw = flags.seenFeatureBadges;
  if (typeof raw !== 'string' || !raw) return new Set();
  return new Set(raw.split(',').filter(Boolean));
}

/** 计算当前可领取的训练师目标数量（用于顶栏「目标」小红点/NEW） */
function countClaimableGoals(save: SaveSlot | null): number {
  if (!save) return 0;
  let count = 0;
  for (const g of PLAYER_GOALS) {
    if (save.flags[`goal_claimed_${g.id}`]) continue;
    let cur = 0;
    switch (g.metric) {
      case 'battlesWon':
        cur = save.stats.battlesWon;
        break;
      case 'wildCaught':
        cur = save.stats.wildCaught;
        break;
      case 'caughtSpecies':
        cur = save.caughtSpecies.length;
        break;
      case 'badges':
        cur = save.badges.length;
        break;
      case 'shinyOwned':
        cur = [...save.party, ...save.storage].filter((p) => p.isShiny || p.crownGrade === 5).length;
        break;
      case 'towerBestFloor':
        cur = save.stats.towerBestFloor;
        break;
      case 'tianjiCleared':
        cur = save.stats.tianjiCleared;
        break;
      case 'kingWarTitles':
        cur = save.stats.kingWarTitles;
        break;
      case 'hotSpringTicks':
        cur = save.stats.hotSpringTicks;
        break;
      case 'evWheelSpins':
        cur = save.stats.evWheelSpins;
        break;
      case 'megaEvolutions':
        cur = save.stats.megaEvolutions;
        break;
    }
    if (cur >= g.target) count += 1;
  }
  return count;
}

/** 统一格式化顶部历法日期（默认「趣丸历 214年X月X日」，支持切换现实公历与虚拟天数偏移） */
function formatQuwanDate(
  retro213: boolean,
  calendarMode: 'quwan' | 'gregorian' = 'quwan',
  simDayOffset = 0,
): string {
  const d = new Date();
  if (simDayOffset !== 0) {
    d.setDate(d.getDate() + simDayOffset);
  }
  if (calendarMode === 'gregorian') {
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  }
  const year = retro213 ? 213 : 214;
  return `趣丸历 ${year}年${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 本周生态区/趣味答题轻快播报（优先按服务端权威日期 YYYY-MM-DD 计算星期） */
function getTodayEventText(serverDate?: string): string {
  let day: number;
  const match = serverDate?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  } else {
    day = new Date().getDay();
  }
  if (day === 0 || day === 6) return '周末生态区开放 · 异色概率 3 倍';
  return '趣味答题开放中';
}

interface SessionLockState {
  kind: 'account_replaced' | 'tab_superseded' | 'slot_retired' | 'unconfirmed';
  message: string;
}

const QUICK_CHAT_PHRASES: ReadonlyArray<string> = [
  '你好呀！',
  '加油！',
  '一起抓宠！',
  '切磋吗？',
  '哈哈哈~',
  '太帅啦！',
];

type SocialActiveModal =
  | { kind: 'trainer_card'; quwanId: string; nickname: string }
  | { kind: 'friends'; visitQuwanId?: string; visitNickname?: string }
  | { kind: 'leaderboard' };

type AppActiveModal = { kind:'island'; mode:'site'|'dream' } | ActiveModal | SocialActiveModal | { kind: 'lantern' } | { kind: 'festival_photo' };

/** App 只关心联机状态、同图人数与聊天消息流变化；别人走路的位置变化不重渲染整棵树 */
function isSameMultiplayerShape(a: MultiplayerSnapshot, b: MultiplayerSnapshot): boolean {
  if (a.status !== b.status || a.selfPlayerId !== b.selfPlayerId || a.evictionMessage !== b.evictionMessage) {
    return false;
  }
  if (a.serverUpdating !== b.serverUpdating || a.newVersionReady !== b.newVersionReady) return false;
  if (a.remotePlayers.length !== b.remotePlayers.length) return false;
  for (let i = 0; i < a.remotePlayers.length; i++) {
    const pa = a.remotePlayers[i];
    const pb = b.remotePlayers[i];
    if (!pa || !pb || pa.playerId !== pb.playerId || pa.mapId !== pb.mapId) return false;
  }
  if (a.mapChatMessages.length !== b.mapChatMessages.length) return false;
  if (a.mapChatMessages.length > 0) {
    if (
      a.mapChatMessages[0]?.id !== b.mapChatMessages[0]?.id ||
      a.mapChatMessages[a.mapChatMessages.length - 1]?.id !==
        b.mapChatMessages[b.mapChatMessages.length - 1]?.id
    ) {
      return false;
    }
  }
  if (a.worldChatMessages.length !== b.worldChatMessages.length) return false;
  if (a.worldChatMessages.length > 0) {
    if (
      a.worldChatMessages[0]?.id !== b.worldChatMessages[0]?.id ||
      a.worldChatMessages[a.worldChatMessages.length - 1]?.id !==
        b.worldChatMessages[b.worldChatMessages.length - 1]?.id
    ) {
      return false;
    }
  }
  return true;
}

function buildRemoteAvatar(save: SaveSlot): RemoteAvatar {
  const lead = save.party.find((p) => p.uid === save.followUid) ?? save.party[0];
  return {
    gender: save.gender === 'F' ? 'F' : 'M',
    costumeId: save.equippedCostumeId || 'starter_cap',
    followerSpeciesId: lead ? getDisplaySpeciesId(lead) : null,
    followerShiny: Boolean(lead?.isShiny),
  };
}

function grantQuestRewards(prev: SaveSlot, quest: QuestStepDef): { save: SaveSlot; giftedName: string | null } {
  if (prev.completedQuests.includes(quest.id)) return { save: prev, giftedName: null };
  let giftedName: string | null = null;
  let nextParty = prev.party.map((p) => ({ ...p }));
  const nextStorage = prev.storage.map((p) => ({ ...p }));
  let nextSeen = [...prev.seenSpecies];
  let nextCaught = [...prev.caughtSpecies];

  if (quest.rewards.expAll && quest.rewards.expAll > 0) {
    nextParty = nextParty.map((p) => {
      const copy = { ...p, skillIds: [...p.skillIds], learnedSkillIds: [...p.learnedSkillIds], skillPps: { ...p.skillPps } };
      addExp(copy, quest.rewards.expAll!);
      return copy;
    });
  }

  if (quest.rewards.grantCounterStarter && !prev.flags.counterStarterGranted) {
    const counterId = getStarterCounter(prev.starterId);
    const counterDef = getSpecies(counterId);
    giftedName = counterDef.name;
    const secondStarter = createSpriteInstance(counterId, 12, {
      crownTarget: 4,
      nature: '平常',
      caughtMap: '蓝星镇·协会嘉奖',
      caughtDate: formatQuwanDate(false),
    });
    if (nextParty.length < MAX_PARTY_SIZE) {
      nextParty.push(secondStarter);
    } else {
      nextStorage.push(secondStarter);
    }
    nextSeen = addUnique(nextSeen, counterId);
    nextCaught = addUnique(nextCaught, counterId);
  }

  const nextFlags: SaveSlot['flags'] = {
    ...prev.flags,
    ...(quest.rewards.grantCounterStarter ? { counterStarterGranted: true } : {}),
  };

  const save = {
    ...prev,
    pearls: prev.pearls + quest.rewards.pearls,
    stamps: prev.stamps + (quest.rewards.stamps ?? 0),
    items: addItemsToInventory(prev.items, quest.rewards.items),
    party: nextParty,
    storage: nextStorage,
    seenSpecies: nextSeen,
    caughtSpecies: nextCaught,
    completedQuests: [...prev.completedQuests, quest.id],
    questIndex: Math.min(MAIN_QUESTS.length, prev.questIndex + 1),
    flags: nextFlags,
  };
  return { save, giftedName };
}

export default function App() {
  const initialPrefs = useMemo(() => loadUiPrefs(), []);

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const authUserRef = useRef<AuthUser | null>(null);
  authUserRef.current = authUser;
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [serverSlots, setServerSlots] = useState<SaveSlotsTuple>([null, null, null]);
  const [loginInitialMode, setLoginInitialMode] = useState<'login' | 'register'>('login');

  const [store, setStore] = useState<SaveStore>(() => createEmptyMemoryStore());
  const storeRef = useRef<SaveStore>(store);
  storeRef.current = store;
  const putMemorySlot = useCallback((slot: SaveSlot) => {
    setStore((prev) => putSlotInMemoryStore(prev, slot));
  }, []);
  const [screen, setScreen] = useState<ScreenMode>('splash');
  const screenRef = useRef<ScreenMode>('splash');
  screenRef.current = screen;
  const [pendingSlotIdx, setPendingSlotIdx] = useState<0 | 1 | 2>(0);
  const pendingSlotIdxRef = useRef<0 | 1 | 2>(0);
  pendingSlotIdxRef.current = pendingSlotIdx;
  const [pendingQuwanId, setPendingQuwanId] = useState<string>('10082014');
  const [pendingServer, setPendingServer] = useState<string>('0001 源深镇');
  const [pendingIsNew, setPendingIsNew] = useState<boolean>(false);
  const pendingIsNewRef = useRef<boolean>(false);
  pendingIsNewRef.current = pendingIsNew;
  const pendingLoadedSaveRef = useRef<SaveSlot | null>(null);
  const slotEntryEpochRef = useRef<number>(0);
  const returningToRosterRef = useRef(false);
  const [starterSubmitting, setStarterSubmitting] = useState<boolean>(false);
  const [starterInitialStep, setStarterInitialStep] = useState<'register' | 'starter'>('register');
  const [globalFeedbackOpen, setGlobalFeedbackOpen] = useState<boolean>(false);
  // Retain a draft only while the same person is using this page. A late
  // submission may clear its own ref but cannot touch the next login's draft.
  const feedbackOwner = authUser?.id;
  const feedbackDraft = useMemo(() => React.createRef<FeedbackDraftSnapshot>(), [feedbackOwner]);

  useEffect(() => {
    if (screen !== 'starter') {
      setStarterSubmitting(false);
    }
  }, [screen]);

  const [activeSlotIdx, setActiveSlotIdx] = useState<0 | 1 | 2>(0);
  const [save, setSave] = useState<SaveSlot | null>(null);
  const saveRef = useRef<SaveSlot | null>(null);
  saveRef.current = save;

  const saveSyncRef = useRef<SaveSyncManager | null>(null);
  if (!saveSyncRef.current) {
    saveSyncRef.current = new SaveSyncManager();
  }
  const saveSync = saveSyncRef.current;
  const actionInFlightRef = useRef<symbol | null>(null);

  const mpClientRef = useRef<WorldMultiplayerClient | null>(null);
  if (!mpClientRef.current) {
    mpClientRef.current = new WorldMultiplayerClient();
  }
  const mpClient = mpClientRef.current;

  const [syncSnap, setSyncSnap] = useState<SaveSyncSnapshot>(() => saveSync.getSnapshot());
  const [mpSnap, setMpSnap] = useState<MultiplayerSnapshot>(() => mpClient.getSnapshot());
  const [serverNewBuild, setServerNewBuild] = useState(false);
  useEffect(() => onServerBuildChanged(() => setServerNewBuild(true)), []);
  const [sessionLock, setSessionLock] = useState<SessionLockState | null>(null);
  const sessionLockRef = useRef<SessionLockState | null>(null);
  sessionLockRef.current = sessionLock;
  const tabLockRef = useRef<TabLockController | null>(null);
  const [updateReloading, setUpdateReloading] = useState(false);
  const updateAutoFlushedRef = useRef(false);
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  );
  const [connectionLost, setConnectionLost] = useState(false);
  const connectionLostRef = useRef<boolean>(false);
  connectionLostRef.current = connectionLost;
  const [reconnectingNow, setReconnectingNow] = useState(false);
  const [reviewSandboxActive, setReviewSandboxActive] = useState<boolean>(() => Boolean(readReviewNodeParam()));
  const reviewSandboxActiveRef = useRef<boolean>(reviewSandboxActive);
  reviewSandboxActiveRef.current = reviewSandboxActive;
  const [reviewSplashInfo, setReviewSplashInfo] = useState<'fav' | 'desktop' | 'parents' | null>(null);
  const reviewBattleTimerRef = useRef<number | null>(null);

  // 纯云端在线守卫：断网、同步失败或公共地图联机持续断开时暂停离线操作并提示重连（短暂抖动与滚动更新不打扰）
  const linkDown =
    !reviewSandboxActive &&
    screen === 'world' &&
    Boolean(authUser) &&
    !sessionLock &&
    !mpSnap.serverUpdating &&
    (!browserOnline ||
      syncSnap.status === 'offline' ||
      (mpSnap.status !== 'connected' &&
        mpSnap.status !== 'evicted' &&
        save !== null &&
        !PRIVATE_SOLO_MAPS.has(save.mapId)));
  useEffect(() => {
    if (!linkDown) return undefined;
    const delayMs = !browserOnline ? 1200 : 4000;
    const timer = window.setTimeout(() => setConnectionLost(true), delayMs);
    return () => {
      window.clearTimeout(timer);
      setConnectionLost(false);
    };
  }, [linkDown, browserOnline]);

  const handleManualReconnect = useCallback(() => {
    if (reconnectingNow || sessionLockRef.current) return;
    setReconnectingNow(true);
    audio.playSfx('click');
    if (typeof navigator !== 'undefined') {
      setBrowserOnline(navigator.onLine !== false);
    }
    saveSync.retryNow();
    mpClient.reconnectNow();
    void fetch('/api/health', { cache: 'no-store' })
      .then((res) => {
        if (res.ok && !sessionLockRef.current) {
          setBrowserOnline(true);
          saveSync.markOnlineRecovered();
        }
      })
      .catch(() => {
        // Still offline; automatic retry continues
      })
      .finally(() => {
        window.setTimeout(() => setReconnectingNow(false), 600);
      });
  }, [mpClient, reconnectingNow, saveSync]);
  const motionRef = useRef<{ facing: 'left' | 'right'; dirY: 'f' | 'b'; moving: boolean }>({
    facing: 'right',
    dirY: 'f',
    moving: false,
  });

  const mapPage = useRef<{epoch:number; tour:boolean} | null>(null);
  const [activeModal, setActiveModal] = useState<AppActiveModal>(null);
  const [invitation, setInvitation] = useState<{ guest: Invitation; epoch: number } | null>(null);
  const finishInvite = useCallback(() => setInvitation(null), []);
  const [dialogue, setDialogue] = useState<PendingDialogue | null>(null);
  const [battle, setBattle] = useState<ActiveBattleWrap | null>(null);
  const battleRef = useRef<ActiveBattleWrap | null>(null);
  battleRef.current = battle;
  const captures = useRef(new WeakMap<ActiveBattleWrap, Promise<CaptureReceipt | undefined>>());
  const [megaCinema, setMegaCinema] = useState<PendingMegaCinema | null>(null);
  const [rewardQueue, setRewardQueue] = useState<RewardCelebrationPayload[]>([]);
  const activeReward = rewardQueue[0] ?? null;
  const [loadingState, setLoadingState] = useState<{ progress?: number; message: string } | null>(null);
  const [assetLoading, setAssetLoading] = useState<{
    snap: AssetPreloadSnapshot;
    subtitle?: string;
    isMultiplayerGate: boolean;
    awaitingAction: boolean;
  } | null>(null);
  const preloadAbortRef = useRef<AbortController | null>(null);
  const preloadActionRef = useRef<{
    retry: () => void;
    continueAnyway: () => void;
  } | null>(null);
  const [unlockBanner, setUnlockBanner] = useState<string | null>(null);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [lootToast, setLootToast] = useState<LootToastState | null>(null);
  const [pickupToast, setPickupToast] = useState<PickupToastState | null>(null);
  const [hotSpringSoak, setHotSpringSoak] = useState<HotSpringTimerState>({
    active: false,
    elapsedSec: 0,
    totalSec: 30,
  });
  const soakStateRef = useRef<HotSpringTimerState>(hotSpringSoak);
  soakStateRef.current = hotSpringSoak;
  const soakReadyAtMsRef = useRef<number | null>(null);
  const soakStartedAtMsRef = useRef<number | null>(null);
  const soakServerOffsetRef = useRef<{ serverTime: number; perfNow: number } | null>(null);
  const soakClaimInFlightRef = useRef(false);
  const soakStartInFlightRef = useRef(false);
  const monkeyGiftBusyRef = useRef(false);
  const [hideMode, setHideMode] = useState<0 | 1 | 2>(0);
  const [chatDraft, setChatDraft] = useState<string>('');
  const [chatBubbleText, setChatBubbleText] = useState<string | null>(null);
  const [showEmoteMenu, setShowEmoteMenu] = useState<boolean>(false);
  const [chatChannel, setChatChannel] = useState<ChatChannel>('map');
  const [showChatDrawer, setShowChatDrawer] = useState<boolean>(false);
  const showChatDrawerRef = useRef<boolean>(false);
  showChatDrawerRef.current = showChatDrawer;
  const [unreadWorldChatCount, setUnreadWorldChatCount] = useState<number>(0);
  const seenWorldChatIdsRef = useRef<Set<string>>(new Set());
  const worldChatHydratedRef = useRef<boolean>(false);
  const [incomingFriendCount, setIncomingFriendCount] = useState<number>(0);
  const [selectedRemoteTrainer, setSelectedRemoteTrainer] = useState<{
    quwanId: string;
    nickname: string;
  } | null>(null);
  const [pendingDuelInvite, setPendingDuelInvite] = useState<FriendRealtimeEvent | null>(null);
  const prevJoinedPublicMapRef = useRef<MapId | null>(null);
  const chatWrapRef = useRef<HTMLDivElement | null>(null);
  const [, setTianjiMatch] = useState<TianjiMatchState | null>(null);
  const [evolvePromptUid, setEvolvePromptUid] = useState<string | null>(null);
  const [isReplayPrologue, setIsReplayPrologue] = useState<boolean>(false);

  // Persistent visual & UX preferences
  const [theaterMode, setTheaterMode] = useState<boolean>(initialPrefs.theaterMode);
  const [timerEnabled, setTimerEnabled] = useState<boolean>(initialPrefs.timerEnabled);
  const [shakeEnabled, setShakeEnabled] = useState<boolean>(initialPrefs.shakeEnabled);
  const [retroDateEgg, setRetroDateEgg] = useState<boolean>(initialPrefs.retroDateEgg);
  const [autoHealAfterBattle, setAutoHealAfterBattle] = useState<boolean>(
    initialPrefs.autoHealAfterBattle,
  );
  const [v2BattleEnabled, setV2BattleEnabled] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('battle');
      if (q === 'classic') return false;
      if (q === 'v2') return true;
    }
    return initialPrefs.v2BattleEnabled;
  });
  const autoHealAfterBattleRef = useRef<boolean>(autoHealAfterBattle);
  autoHealAfterBattleRef.current = autoHealAfterBattle;
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [stageScale, setStageScale] = useState<number>(1);
  const [hasOuterRightMargin, setHasOuterRightMargin] = useState<boolean>(false);
  const [isMobileDevice, setIsMobileDevice] = useState<boolean>(() => detectIsMobileDevice());
  const [isPortrait, setIsPortrait] = useState<boolean>(() => detectScreenOrientation() === 'portrait');
  const [portraitBarDismissed, setPortraitBarDismissed] = useState<boolean>(false);

  // Audio state mirrors singleton AudioEngine
  const initAudio = useMemo(() => audio.getState(), []);
  const [muted, setMuted] = useState<boolean>(initAudio.muted);
  const [bgmVol, setBgmVol] = useState<number>(initAudio.bgmVolume);
  const [sfxVol, setSfxVol] = useState<number>(initAudio.sfxVolume);
  const [bgmSource, setBgmSource] = useState<BgmSource>(initAudio.bgmSource);

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<WorldStageHandle | null>(null);
  const battleDebugRef = useRef<BattleDebugHandle | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lootTimerRef = useRef<number | null>(null);
  const pickupTimerRef = useRef<number | null>(null);
  const bannerTimerRef = useRef<number | null>(null);
  const loadingTimerRef = useRef<number | null>(null);
  const chatTimerRef = useRef<number | null>(null);
  const lootSeqRef = useRef<number>(1);
  const pickupSeqRef = useRef<number>(1);

  const handleSubmitChat = useCallback(
    (overrideText?: string) => {
      const clean = sanitizeChatText(overrideText ?? chatDraft);
      if (!clean) return;
      audio.playSfx('click');

      const curSave = saveRef.current;
      const isPrivateMap = Boolean(curSave && PRIVATE_SOLO_MAPS.has(curSave.mapId));
      const effectiveChannel: ChatChannel = isPrivateMap ? 'world' : chatChannel;
      if (authUserRef.current && mpClient.getSnapshot().status === 'connected') {
        if (isPrivateMap && chatChannel !== 'world') {
          setChatChannel('world');
        }
        mpClient.sendChat(effectiveChannel, clean);
      }

      setChatBubbleText(clean);
      if (overrideText === undefined) setChatDraft('');
      setShowEmoteMenu(false);
      if (chatTimerRef.current !== null) window.clearTimeout(chatTimerRef.current);
      chatTimerRef.current = window.setTimeout(() => {
        setChatBubbleText(null);
        chatTimerRef.current = null;
      }, 4200);
    },
    [chatDraft, chatChannel, mpClient],
  );

  useEffect(() => {
    if (!showChatDrawer) return;
    setUnreadWorldChatCount(0);
    for (const msg of mpClient.getSnapshot().worldChatMessages) {
      seenWorldChatIdsRef.current.add(msg.id);
    }
    worldChatHydratedRef.current = true;
  }, [showChatDrawer, mpClient]);

  useEffect(() => {
    if (!authUser || screen !== 'world') {
      setShowChatDrawer(false);
      setUnreadWorldChatCount(0);
      setPendingDuelInvite(null);
      if (!authUser) {
        setIncomingFriendCount(0);
        setSelectedRemoteTrainer(null);
        seenWorldChatIdsRef.current.clear();
        worldChatHydratedRef.current = false;
      }
    }
  }, [authUser, screen]);

  useEffect(() => {
    return () => {
      if (chatTimerRef.current !== null) window.clearTimeout(chatTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setShowEmoteMenu(false);
  }, [save?.mapId, activeModal]);

  useEffect(() => {
    setChatBubbleText(null);
    if (chatTimerRef.current !== null) {
      window.clearTimeout(chatTimerRef.current);
      chatTimerRef.current = null;
    }
  }, [save?.mapId]);

  // Save UI prefs silently
  useEffect(() => {
    try {
      localStorage.setItem(
        PREF_STORAGE_KEY,
        JSON.stringify({
          theaterMode,
          timerEnabled,
          shakeEnabled,
          retroDateEgg,
          autoHealAfterBattle,
          v2BattleEnabled,
        }),
      );
    } catch {
      // ignore
    }
  }, [theaterMode, timerEnabled, shakeEnabled, retroDateEgg, autoHealAfterBattle, v2BattleEnabled]);

  // Responsive full-bleed scaling (native 1280x720 HD stage + mobile safe-area / visualViewport)
  useEffect(() => {
    const compute = () => {
      const vv = window.visualViewport;
      const vw = Math.round(vv?.width ?? window.innerWidth);
      const vh = Math.round(vv?.height ?? window.innerHeight);
      const fs = Boolean(document.fullscreenElement);
      const mobile = detectIsMobileDevice();
      const portrait = vh > vw;
      // Reserve small bottom space for the non-blocking portrait rotate hint only when tall enough
      const availH = mobile && portrait && !portraitBarDismissed && vh - (vw * HD_HEIGHT) / HD_WIDTH > 88
        ? vh - 68
        : vh;
      const pad = fs || mobile || reviewSandboxActiveRef.current || vw <= HD_WIDTH || vh <= HD_HEIGHT ? 0 : 16;
      const clamped = computeStageScale(vw, availH, pad);
      setCurrentStageScale(clamped);
      setStageScale(clamped);
      setIsMobileDevice(mobile);
      setIsPortrait(portrait);
      setHasOuterRightMargin(
        !fs && !mobile && !reviewSandboxActiveRef.current && (vw - HD_WIDTH * clamped) / 2 >= 84,
      );
    };
    compute();
    window.addEventListener('resize', compute);
    window.addEventListener('orientationchange', compute);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', compute);
    const unsubPerf = subscribePerfProfile(() => compute());
    const onFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      compute();
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('resize', compute);
      window.removeEventListener('orientationchange', compute);
      vv?.removeEventListener('resize', compute);
      unsubPerf();
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, [portraitBarDismissed, reviewSandboxActive]);

  // Unlock browser Web Audio / HTMLAudio on user gesture; keep listening until playback is actually unlocked
  // (iOS/Safari often denies HTMLAudio on the first pointerdown and requires click/touchend).
  useEffect(() => {
    const events: ReadonlyArray<keyof WindowEventMap> = ['pointerdown', 'click', 'touchend', 'keydown'];
    const unlock = () => {
      audio.unlock();
      if (!audio.needsGestureUnlock()) {
        for (const ev of events) window.removeEventListener(ev, unlock);
      }
    };
    for (const ev of events) window.addEventListener(ev, unlock, { passive: true });
    return () => {
      for (const ev of events) window.removeEventListener(ev, unlock);
    };
  }, []);

  // Sync authentic BGM tracks with screen / map / battle
  useEffect(() => {
    if (sessionLock) {
      audio.stopBgm(0.15);
      return;
    }
    if (screen === 'prologue' || megaCinema) {
      audio.setBgmVolume(0.06);
      return;
    }
    audio.setBgmVolume(bgmVol);
    if (battle) {
      const track =
        battle.config.mode === 'boss' ||
        battle.config.mode === 'king' ||
        battle.config.mode === 'legend'
          ? 'boss'
          : 'battle';
      audio.playBgm(track);
      return;
    }
    if (screen === 'splash') {
      audio.queueBgmUntilGesture('splash');
      return;
    }
    if (screen === 'login' || screen === 'server' || screen === 'starter') {
      audio.playBgm('splash');
      return;
    }
    if (screen === 'world' && save) {
      const m = MAPS[save.mapId];
      audio.playBgm(m?.musicTrack ?? 'town');
    }
  }, [screen, save?.mapId, battle, megaCinema, bgmVol, sessionLock]);

  const triggerSessionLock = useCallback(
    (kind: SessionLockState['kind'], message: string) => {
      slotEntryEpochRef.current += 1;
      preloadAbortRef.current?.abort();
      const reason =
        kind === 'account_replaced' ? 'SESSION_REPLACED' :
        kind === 'unconfirmed' ? 'SAVE_UNCONFIRMED' :
        kind === 'slot_retired' ? 'SLOT_RETIRED' : 'TAB_SUPERSEDED';
      if (kind !== 'slot_retired') saveSync.freeze(reason);
      mpClient.disconnect(1000, reason);
      audio.stopBgm(0.15);
      if (kind !== 'tab_superseded') {
        tabLockRef.current?.release();
      }
      setSessionLock((prev) => {
        if (prev && (prev.kind === 'account_replaced' || prev.kind === kind)) {
          return prev;
        }
        const next: SessionLockState = { kind, message };
        sessionLockRef.current = next;
        return next;
      });
    },
    [mpClient, saveSync],
  );

  const handleReloginFromLock = useCallback(() => {
    audio.playSfx('click');
    slotEntryEpochRef.current += 1;
    preloadAbortRef.current?.abort();
    tabLockRef.current?.release();
    mpClient.disconnect(1000, 'RELOGIN_FROM_LOCK');
    saveSync.reset();
    saveSync.setAccountId(null);
    bindPageAccount(null);
    saveSync.unfreeze();
    actionInFlightRef.current = null;
    setTianjiMatch(null);
    setAuthUser(null);
    setServerSlots([null, null, null]);
    saveRef.current = null;
    setSave(null);
    pendingLoadedSaveRef.current = null;
    setActiveModal(null);
    setDialogue(null);
    setBattle(null);
    setMegaCinema(null);
    setSessionLock(null);
    sessionLockRef.current = null;
    setLoginInitialMode('login');
    setScreen('login');
  }, [mpClient, saveSync]);

  const reselectFromServer = useCallback(async () => {
    const epoch = ++slotEntryEpochRef.current;
    const me = await fetchMe().catch(() => null);
    if (epoch !== slotEntryEpochRef.current || !sessionLockRef.current) return;
    handleReloginFromLock();
    setStore(createEmptyMemoryStore());
    if (!me?.authenticated || !me.user) return;
    bindPageAccount(me.user.id);
    saveSync.setAccountId(me.user.id);
    setAuthUser(me.user);
    setServerSlots(me.slots as SaveSlotsTuple);
    saveSync.setEnabled(true);
    saveSync.seedSlotVersions(me.slots as SaveSlotsTuple);
  }, [handleReloginFromLock, saveSync]);

  // Same-browser multi-tab single-active lock (New-Kicks-Old)
  useEffect(() => {
    const lock = createTabLock({
      onSuperseded: () => {
        if (reviewSandboxActiveRef.current) return;
        if (screenRef.current === 'world' || screenRef.current === 'server') {
          triggerSessionLock(
            'tab_superseded',
            '你已在另一个浏览器标签页打开了《少年精灵王》。为了防止存档冲突，当前页面已暂停保存。',
          );
        }
      },
    });
    tabLockRef.current = lock;
    return () => {
      lock.dispose();
      if (tabLockRef.current === lock) {
        tabLockRef.current = null;
      }
    };
  }, [triggerSessionLock]);

  useEffect(() => {
    const lock = tabLockRef.current;
    if (!lock) return;
    if (reviewSandboxActive) {
      lock.release();
      return;
    }
    if (authUser && screen === 'world' && !sessionLock) {
      lock.claim(String(authUser.id));
    } else if (!authUser || screen === 'splash' || screen === 'login') {
      lock.release();
    }
  }, [authUser?.id, screen, sessionLock, reviewSandboxActive]);

  const prevBattleOpenRef = useRef<boolean>(false);
  const lastTrackedMapRef = useRef<string | null>(null);
  const lastTrackedStepRef = useRef<number | null>(null);

  useEffect(() => {
    initTelemetryErrorCapture(readClientBuildId);
    trackEvent('splash_view');
  }, []);

  // 仅在玩家登录后进入大世界，再以低并发(<=2)闲时分批预取轻型模块，严禁在登录前首屏引发预取风暴
  useEffect(() => {
    if (screen !== 'world') return undefined;
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(() => prefetchLazyComponents(), { timeout: 4000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(prefetchLazyComponents, 2500);
    return () => clearTimeout(timer);
  }, [screen]);

  // Subscribe to SaveSyncManager & WorldMultiplayerClient and bootstrap session via GET /api/auth/me
  useEffect(() => {
    const unsubSync = saveSync.subscribe((snap) => {
      setSyncSnap(snap);
      if (snap.retiredSlot !== undefined && !sessionLockRef.current) {
        triggerSessionLock('slot_retired', '原来的角色已删除或替换，本页已暂停保存。');
      }
    });
    const unsubSessionReplaced = onSessionReplaced((msg, ctx) => {
      if (ctx) {
        if (ctx.accountEpoch !== getPageAccountEpoch()) return;
        const activeAccountId = getBoundPageAccount() ?? authUserRef.current?.id ?? null;
        if (ctx.accountId !== activeAccountId) return;
      }
      triggerSessionLock('account_replaced', msg);
    });
    let prevMpStatus = mpClient.getSnapshot().status;
    const unsubMp = mpClient.subscribe((nextMp) => {
      // 联机重连上了，说明网络和服务器都回来了：没传上去的进度马上补传
      if (nextMp.status === 'connected' && prevMpStatus !== 'connected' && !sessionLockRef.current) {
        saveSync.retryNow();
      }
      prevMpStatus = nextMp.status;
      // 远端玩家每走一步都会推一次快照；位置由 WorldStage 直接订阅，这里只在人数、状态或聊天变化时才重渲染
      setMpSnap((prevMp) => (isSameMultiplayerShape(prevMp, nextMp) ? prevMp : nextMp));
      if (nextMp.worldChatMessages.length > 0) {
        if (!worldChatHydratedRef.current) {
          for (const m of nextMp.worldChatMessages) {
            seenWorldChatIdsRef.current.add(m.id);
          }
          worldChatHydratedRef.current = true;
        } else {
          let newlyAdded = 0;
          for (const m of nextMp.worldChatMessages) {
            if (!seenWorldChatIdsRef.current.has(m.id)) {
              seenWorldChatIdsRef.current.add(m.id);
              if (m.senderPlayerId !== nextMp.selfPlayerId && !showChatDrawerRef.current) {
                newlyAdded += 1;
              }
            }
          }
          if (newlyAdded > 0) {
            setUnreadWorldChatCount((c) => c + newlyAdded);
          }
        }
      }
      if (nextMp.status === 'evicted') {
        triggerSessionLock(
          'account_replaced',
          nextMp.evictionMessage ||
            '你的账号刚刚在另一台设备登录，当前连接已自动断开，以保护你的冒险进度不被覆盖。',
        );
      }
    });

    saveSync.setUnauthorizedHandler(() => {
      if (sessionLockRef.current) return;
      handleReloginFromLock();
      setToastMsg('离开太久啦，请重新登录继续冒险哦！');
    });

    saveSync.setAuthoritativeUpdateHandler((slotIdx, overrides) => {
      if (saveRef.current?.slotIndex === slotIdx) {
        const updatedRef = applyAuthoritativeOverrides(saveRef.current, overrides);
        if (updatedRef !== saveRef.current) {
          saveRef.current = updatedRef;
        }
      }
      setSave((prevSave) => {
        if (!prevSave || prevSave.slotIndex !== slotIdx) return prevSave;
        const updated = applyAuthoritativeOverrides(prevSave, overrides);
        if (updated === prevSave) return prevSave;
        if (saveRef.current === prevSave) {
          saveRef.current = updated;
        }
        return updated;
      });
      if (pendingLoadedSaveRef.current?.slotIndex === slotIdx) {
        pendingLoadedSaveRef.current = applyAuthoritativeOverrides(
          pendingLoadedSaveRef.current,
          overrides,
        );
      }
      setStore((prev) => {
        const existing = prev.slots[slotIdx];
        if (!existing) return prev;
        const updated = applyAuthoritativeOverrides(existing, overrides);
        if (updated === existing) return prev;
        return putSlotInMemoryStore(prev, updated);
      });
    });

    saveSync.setSyncTelemetryHandlers({
      onPerf: (sample) => {
        const modeNum = sample.mode === 'delta' ? 1 : sample.mode === 'snapshot' ? 2 : 3;
        emitTelemetryV2(
          TELEMETRY_CODES.save_sync_perf,
          modeNum | (sample.status << 4),
          sample.bytes,
          sample.rttMs,
          {
            slot: sample.slotIndex,
            ...(sample.fallbackReason ? { fallbackReason: sample.fallbackReason } : {}),
          },
        );
      },
      onAnomaly: (sample) => {
        emitTelemetryV2(
          TELEMETRY_CODES.save_sync_anomaly,
          sample.kind,
          sample.httpStatus,
          sample.payloadBytes,
          { slot: sample.slotIndex, msg: sample.message },
          TELEMETRY_FLAGS.PRIORITY_IMMEDIATE,
        );
      },
    });

    let cancelled = false;
    if (reviewSandboxActiveRef.current) {
      setAuthLoading(false);
    } else {
      const authEpoch = slotEntryEpochRef.current;
      void fetchMe()
        .then((res) => {
          if (cancelled || reviewSandboxActiveRef.current || authEpoch !== slotEntryEpochRef.current) return;
          if (res.authenticated && res.user) {
            // 主动清扫历史单机版本遗留在浏览器的 localStorage 存档与 pendingSync 缓存
            clearUserLocalCache(res.user.id);
            bindPageAccount(res.user.id);
            saveSync.setAccountId(res.user.id);
            setAuthUser(res.user);
            setServerSlots(res.slots as SaveSlotsTuple);
            saveSync.setEnabled(true);
            saveSync.seedSlotVersions(res.slots as SaveSlotsTuple);
            setStore(createEmptyMemoryStore(readLastSlotPref(res.user.id)));
          } else {
            setAuthUser(null);
            setServerSlots([null, null, null]);
            if (!sessionLockRef.current) {
              saveSync.reset();
              saveSync.setAccountId(null);
              bindPageAccount(null);
            }
            setStore(createEmptyMemoryStore());
          }
        })
        .catch(() => {
          if (cancelled || reviewSandboxActiveRef.current || authEpoch !== slotEntryEpochRef.current) return;
          setAuthUser(null);
          setServerSlots([null, null, null]);
        })
        .finally(() => {
          if (!cancelled) setAuthLoading(false);
        });
    }

    const detachLifecycle = saveSync.attachLifecycleFlush(
      () => saveRef.current,
      () =>
        Boolean(
          !sessionLockRef.current && authUserRef.current && screenRef.current === 'world' && saveRef.current,
        ),
    );

    const onHidden = () => {
      if (sessionLockRef.current) return;
      if (document.visibilityState !== 'hidden') {
        saveSync.retryNow();
        mpClient.reconnectNow();
      }
    };
    const onOnline = () => {
      setBrowserOnline(true);
      if (sessionLockRef.current) return;
      saveSync.retryNow();
      mpClient.reconnectNow();
      void fetch('/api/health', { cache: 'no-store' })
        .then((res) => {
          if (res.ok && !sessionLockRef.current) {
            saveSync.markOnlineRecovered();
          }
        })
        .catch(() => {});
    };
    const onOffline = () => {
      setBrowserOnline(false);
    };
    const onUnload = () => {
      mpClient.disconnect(1000, 'PAGE_UNLOAD');
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onHidden);

    return () => {
      cancelled = true;
      unsubSync();
      unsubSessionReplaced();
      unsubMp();
      detachLifecycle();
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onHidden);
      mpClient.disconnect(1000, 'APP_UNMOUNT');
    };
  }, [saveSync, mpClient, triggerSessionLock, handleReloginFromLock]);

  // Multiplayer lifecycle: keep WS presence alive across public maps and private 'home' (for World Chat & live social notices)
  // On private solo maps ('home'), leave any public map room and call setPresence so friends see you online without showing strangers in your room.
  // Never connect presence while foreground asset loading is in progress so peers never pull uncached sprites live.
  const isAssetGateBusy = Boolean(assetLoading || loadingState);
  useEffect(() => {
    const curSave = saveRef.current;
    if (screen === 'world' && !sessionLock && !isAssetGateBusy && !reviewSandboxActive && curSave && authUser) {
      if (!PRIVATE_SOLO_MAPS.has(curSave.mapId)) {
        prevJoinedPublicMapRef.current = curSave.mapId;
        mpClient.connect({
          mapId: curSave.mapId,
          x: curSave.pos?.x ?? MAPS[curSave.mapId].spawnPoint.x,
          y: curSave.pos?.y ?? MAPS[curSave.mapId].spawnPoint.y,
          facing: motionRef.current.facing,
          dirY: motionRef.current.dirY,
          moving: false,
          nickname: curSave.playerName,
          avatar: buildRemoteAvatar(curSave),
          slotIndex: curSave.slotIndex,
          serverName: curSave.serverName,
        });
      } else {
        const prevMap = prevJoinedPublicMapRef.current;
        if (prevMap && !PRIVATE_SOLO_MAPS.has(prevMap)) {
          mpClient.leaveMap(prevMap);
        }
        prevJoinedPublicMapRef.current = null;
        mpClient.setPresence({
          slotIndex: curSave.slotIndex,
          serverName: curSave.serverName,
        });
      }
    } else if (!isAssetGateBusy) {
      prevJoinedPublicMapRef.current = null;
      mpClient.disconnect(1000, sessionLock ? 'SESSION_LOCKED' : 'EXIT_WORLD');
    }
  }, [
    screen,
    sessionLock,
    isAssetGateBusy,
    authUser?.id,
    save?.mapId,
    save?.slotIndex,
    save?.serverName,
    mpClient,
  ]);

  // Gently pre-cache the multiplayer pack in the background while resting inside private 'home'
  useEffect(() => {
    if (screen !== 'world' || save?.mapId !== 'home' || isAssetGateBusy || battle) return undefined;
    // Closing a cancelled manual download must not immediately refill the cache.
    if (preloadAbortRef.current?.signal.aborted) return undefined;
    if (isPackMarkedReady('multiplayer')) return undefined;
    let cancelWarmup: (() => void) | null = null;
    const startTimer = window.setTimeout(() => {
      cancelWarmup = startIdleMultiplayerWarmup({ concurrency: 2 });
    }, 1800);
    return () => {
      window.clearTimeout(startTimer);
      cancelWarmup?.();
    };
  }, [screen, save?.mapId, isAssetGateBusy, battle]);

  // Sync avatar/costume/follower/name updates to same-map peers (skip private solo maps)
  const resolvedFollowerPet = save
    ? (save.party.find((p) => p.uid === save.followUid) ?? save.party[0] ?? null)
    : null;
  const resolvedFollowerSpeciesId = resolvedFollowerPet
    ? getDisplaySpeciesId(resolvedFollowerPet)
    : null;
  const resolvedFollowerShiny = Boolean(resolvedFollowerPet?.isShiny);

  useEffect(() => {
    const curSave = saveRef.current;
    if (screen === 'world' && curSave && authUser && !PRIVATE_SOLO_MAPS.has(curSave.mapId)) {
      mpClient.updateAvatar(curSave.playerName, buildRemoteAvatar(curSave), {
        slotIndex: curSave.slotIndex,
        serverName: curSave.serverName,
      });
    }
  }, [
    screen,
    authUser?.id,
    save?.mapId,
    save?.slotIndex,
    save?.serverName,
    save?.playerName,
    save?.gender,
    save?.equippedCostumeId,
    save?.followUid,
    resolvedFollowerSpeciesId,
    resolvedFollowerShiny,
    mpClient,
  ]);

  // Silent 10s playtime persistence (side-effect free outside setSave updater!)
  useEffect(() => {
    if (screen !== 'world' || sessionLock || connectionLost || !saveRef.current) return;
    const id = window.setInterval(() => {
      if (
        sessionLockRef.current ||
        connectionLostRef.current ||
        saveSync.hasConflict() ||
        returningToRosterRef.current ||
        actionInFlightRef.current
      ) {
        return;
      }
      const prev = saveRef.current;
      if (!prev) return;
      const next: SaveSlot = {
        ...prev,
        playSeconds: prev.playSeconds + 10,
        updatedAt: new Date().toISOString(),
      };
      saveRef.current = next;
      setSave(next);
      putMemorySlot(next);
      if (authUserRef.current) {
        // 游玩时长不急着上云：搭下一次真正的进度存档，或最多攒一分钟
        saveSync.scheduleSave(next, { lazy: true });
      }
    }, 10000);
    return () => window.clearInterval(id);
  }, [screen, activeSlotIdx, sessionLock, connectionLost, saveSync, putMemorySlot]);

  const enqueueRewardCelebration = useCallback((payload: RewardCelebrationPayload) => {
    if (!payload.entries.length) return;
    setRewardQueue((prev) => [...prev.slice(-3), payload]);
  }, []);

  const dismissRewardCelebration = useCallback(() => {
    audio.playSfx('click');
    setRewardQueue((prev) => prev.slice(1));
  }, []);

  const showToast = useCallback(
    (msg: string, ms = 2800) => {
      if (
        screenRef.current === 'world' &&
        !battleRef.current &&
        !soakStateRef.current.active &&
        computeTutorialStep(saveRef.current) >= 6
      ) {
        const parsed = parseRewardToastText(msg);
        if (parsed) {
          audio.playSfx('badge');
          enqueueRewardCelebration(parsed);
          return;
        }
      }
      setToastMsg(msg);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToastMsg(null), ms);
    },
    [enqueueRewardCelebration],
  );

  const showLootToast = useCallback((text: string, icon: UiIconKey = 'bag', ms = 3200) => {
    const id = lootSeqRef.current++;
    setLootToast({ id, icon, text });
    if (lootTimerRef.current) window.clearTimeout(lootTimerRef.current);
    lootTimerRef.current = window.setTimeout(() => setLootToast(null), ms);
  }, []);

  const showPickupToast = useCallback((payload: V3PickupToastPayload, ms = 2600) => {
    const id = pickupSeqRef.current++;
    setPickupToast({ ...payload, id });
    audio.playSfx('pickupSweep');
    if (pickupTimerRef.current) window.clearTimeout(pickupTimerRef.current);
    pickupTimerRef.current = window.setTimeout(() => setPickupToast(null), ms);
  }, []);

  const showUnlockBanner = useCallback((text: string, ms = 2600) => {
    setUnlockBanner(text);
    audio.playSfx('questUnlock');
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = window.setTimeout(() => setUnlockBanner(null), ms);
  }, []);

  const flushSaveNow = useCallback(
    async (explicit?: SaveSlot | null): Promise<boolean> => {
      if (sessionLockRef.current || !authUserRef.current) return false;
      if (explicit) return await saveSync.flushSave(explicit);
      // 只是打开看看再关上的弹窗不重传整份存档
      return await saveSync.flushIfDirty(saveRef.current);
    },
    [saveSync],
  );

  // 4399-style mandatory version update trigger (defers while in battle, auto-flushes save immediately on show)
  const hasNewVersion = mpSnap.newVersionReady || serverNewBuild;
  const showMandatoryUpdateModal =
    screen === 'world' && hasNewVersion && !battle && !sessionLock;
  const showBattleDeferredUpdatePill =
    screen === 'world' && hasNewVersion && Boolean(battle) && !sessionLock;
  const showReconnectOverlay =
    screen === 'world' &&
    Boolean(authUser) &&
    connectionLost &&
    !sessionLock &&
    !showMandatoryUpdateModal &&
    !mpSnap.serverUpdating;

  useEffect(() => {
    if (!showMandatoryUpdateModal) {
      updateAutoFlushedRef.current = false;
      return;
    }
    if (updateAutoFlushedRef.current) return;
    updateAutoFlushedRef.current = true;
    void flushSaveNow();
  }, [showMandatoryUpdateModal, flushSaveNow]);

  const handleConfirmMandatoryUpdate = useCallback(() => {
    if (updateReloading || sessionLockRef.current) return;
    setUpdateReloading(true);
    audio.playSfx('click');
    let timerId: number | null = null;
    const flushPromise = flushSaveNow().catch(() => false);
    const timeoutPromise = new Promise<boolean>((resolve) => {
      timerId = window.setTimeout(() => resolve(false), 8000);
    });
    void Promise.race([flushPromise, timeoutPromise]).then((saved) => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      if (saved && !saveSync.hasConflict() && !sessionLockRef.current) {
        window.location.reload();
        return;
      }
      setUpdateReloading(false);
      if (!sessionLockRef.current && !saveSync.hasConflict()) {
        showToast('进度还没保存成功，请等保存完成后再刷新哦', 3500);
      }
    });
  }, [flushSaveNow, saveSync, showToast, updateReloading]);

  // Block Escape dismissal while any mandatory blocking overlay is active
  useEffect(() => {
    if (!sessionLock && !showMandatoryUpdateModal && !showReconnectOverlay) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [sessionLock, showMandatoryUpdateModal, showReconnectOverlay]);

  // Flush dirty save immediately whenever a modal closes (shop/gacha/egg/costume/EV/etc.)
  const prevModalRef = useRef<AppActiveModal>(null);
  useEffect(() => {
    if (prevModalRef.current !== null && activeModal === null) {
      flushSaveNow();
    }
    prevModalRef.current = activeModal;
  }, [activeModal, flushSaveNow]);

  const updateSave = useCallback(
    (updater: (prev: SaveSlot) => SaveSlot, opts?: { lazy?: boolean }) => {
      if (sessionLockRef.current || connectionLostRef.current) return;
      const prev = saveRef.current;
      if (!prev) return;
      const updated = updater(prev);
      if (updated === prev) return;
      const next: SaveSlot = { ...updated, updatedAt: new Date().toISOString() };
      saveRef.current = next;
      setSave(next);
      putMemorySlot(next);
      if (authUserRef.current) {
        saveSync.scheduleSave(next, opts);
      }
    },
    [saveSync, putMemorySlot],
  );

  const persistPlayerPosition = useCallback(
    (pos: { x: number; y: number }, syncReactState: boolean) => {
      if (sessionLockRef.current || connectionLostRef.current) return;
      const prev = saveRef.current;
      if (!prev) return;
      const samePos = prev.pos?.x === pos.x && prev.pos?.y === pos.y;
      if (samePos && !syncReactState) return;
      const next: SaveSlot = samePos
        ? prev
        : { ...prev, pos, updatedAt: new Date().toISOString() };
      if (!samePos) {
        saveRef.current = next;
        if (authUserRef.current) {
          saveSync.scheduleSave(next, { lazy: true });
        }
      }
      if (syncReactState) {
        setSave(next);
        putMemorySlot(next);
      }
    },
    [saveSync, putMemorySlot],
  );

  // Smooth 9-ball quick transition (used ONLY when required assets are already cached locally)
  const runLoadingTransition = useCallback(
    (message: string, onReady: () => void, durationMs = 220, signal?: AbortSignal) => {
      if (loadingTimerRef.current) window.clearInterval(loadingTimerRef.current);
      if (signal?.aborted) {
        setLoadingState(null);
        return;
      }
      const start = performance.now();
      setLoadingState({ progress: 12, message });
      const clearCurrent = () => {
        if (loadingTimerRef.current) {
          window.clearInterval(loadingTimerRef.current);
          loadingTimerRef.current = null;
        }
      };
      const onAbort = () => {
        clearCurrent();
        setLoadingState(null);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      loadingTimerRef.current = window.setInterval(() => {
        if (signal?.aborted) {
          onAbort();
          return;
        }
        const elapsed = performance.now() - start;
        const pct = Math.min(100, Math.round(12 + (elapsed / durationMs) * 88));
        setLoadingState({ progress: pct, message });
        if (elapsed >= durationMs) {
          clearCurrent();
          signal?.removeEventListener('abort', onAbort);
          if (!signal?.aborted) {
            onReady();
          }
          window.setTimeout(() => setLoadingState(null), 60);
        }
      }, 32);
    },
    [],
  );

  // Collect canonical image paths for the active party/costume so they warm into Canvas memory right away
  const collectSaveWarmPaths = useCallback((slot: SaveSlot | null, targetMapId?: MapId): string[] => {
    const out: string[] = [];
    const mapId = targetMapId ?? slot?.mapId;
    if (mapId && MAPS[mapId]) {
      out.push(...getMapAssetPaths(MAPS[mapId]));
    }
    if (slot) {
      const genderKey: 'boy' | 'girl' = slot.gender === 'F' ? 'girl' : 'boy';
      out.push(resolveHeroCostumeSprite(genderKey, slot.equippedCostumeId));
      for (const pet of slot.party.slice(0, 6)) {
        out.push(getSpriteAssetPath(getDisplaySpeciesId(pet), pet.isShiny));
      }
    }
    return out;
  }, []);

  // Real persistent local-first resource preloader (pulls uncached pack into Cache Storage before entering!)
  const runRealPreload = useCallback(
    (opts: {
      pack: PreloadPackKind;
      title: string;
      subtitle?: string;
      extraPaths?: string[];
      isMultiplayerGate?: boolean;
      forceOverlay?: boolean;
      onReady: () => void;
    }) => {
      const {
        pack,
        title,
        subtitle,
        extraPaths = [],
        isMultiplayerGate = false,
        forceOverlay = false,
        onReady,
      } = opts;

      // Cancel any prior in-flight preload cleanly
      preloadAbortRef.current?.abort();
      const ctrl = new AbortController();
      preloadAbortRef.current = ctrl;

      // Clearing the cache cancels an explicit download, never a map transition.
      const cacheSignal = getAssetCacheSignal();
      const cancelDownload = () => {
        ctrl.abort();
        preloadActionRef.current = null;
        setAssetLoading(null);
      };
      if (forceOverlay) cacheSignal.addEventListener('abort', cancelDownload, { signal: ctrl.signal });

      const health = getMirrorHealthSummary();
      const initialSnap: AssetPreloadSnapshot = {
        active: true,
        pack,
        title,
        totalFiles: 0,
        doneFiles: 0,
        cachedHits: 0,
        failedFiles: 0,
        totalBytes: 0,
        downloadedBytes: 0,
        networkBytes: 0,
        speedBps: 0,
        percent: 4,
        mirrorLabel: health.activeLabel,
        originOnly: health.originOnly,
        currentFile: '',
        failedPaths: [],
      };

      const finishAndEnter = async () => {
        if (ctrl.signal.aborted) return;
        if (extraPaths.length > 0) {
          await warmWorldImageCache(extraPaths);
        }
        if (ctrl.signal.aborted) return;
        cacheSignal.removeEventListener('abort', cancelDownload);
        preloadActionRef.current = null;
        setAssetLoading(null);
        onReady();
      };

      // Instant fast-path if already marked cached in this build version (verified offline-ready)
      const alreadyMarked =
        !forceOverlay &&
        ((pack === 'boot' && isPackMarkedReady('boot')) ||
          (pack === 'multiplayer' && isPackMarkedReady('multiplayer')) ||
          (pack === 'all' && isPackMarkedReady('boot') && isPackMarkedReady('multiplayer')));
      if (alreadyMarked) {
        void warmWorldImageCache(extraPaths);
        runLoadingTransition(title, onReady, 180, ctrl.signal);
        return;
      }

      setAssetLoading({
        snap: initialSnap,
        subtitle,
        isMultiplayerGate,
        awaitingAction: false,
      });

      const execute = async (pathsOnly?: string[]) => {
        try {
          await loadAssetManifest();
          if (ctrl.signal.aborted) return;
          const finalSnap = await preloadAssets({
            pack: pathsOnly ? 'map' : pack,
            extraPaths: pathsOnly ?? extraPaths,
            title,
            signal: ctrl.signal,
            onProgress: (snap) => {
              if (ctrl.signal.aborted) return;
              setAssetLoading((cur) =>
                cur
                  ? { ...cur, snap, awaitingAction: false }
                  : { snap, subtitle, isMultiplayerGate, awaitingAction: false },
              );
            },
          });
          if (ctrl.signal.aborted) return;
          // If a handful of non-critical files failed after mirror fallback, let player retry or continue safely
          if (finalSnap.failedFiles > 0 && finalSnap.failedPaths.length > 0 && finalSnap.doneFiles < finalSnap.totalFiles) {
            preloadActionRef.current = {
              retry: () => {
                void execute(finalSnap.failedPaths);
              },
              continueAnyway: () => {
                void finishAndEnter();
              },
            };
            setAssetLoading({
              snap: { ...finalSnap, active: false },
              subtitle: `有 ${finalSnap.failedFiles} 个资源下载失败，可以点重试或先进入游戏哦~`,
              isMultiplayerGate,
              awaitingAction: true,
            });
            return;
          }
          setAssetLoading({
            snap: { ...finalSnap, percent: 100, active: false },
            subtitle:
              finalSnap.networkBytes === 0 && finalSnap.cachedHits > 0
                ? '全部资源已在本地，马上出发！'
                : '资源已保存到本地，下次打开秒进哦！',
            isMultiplayerGate,
            awaitingAction: false,
          });
          window.setTimeout(() => {
            void finishAndEnter();
          }, finalSnap.networkBytes === 0 ? 120 : 220);
        } catch {
          if (!ctrl.signal.aborted) {
            void finishAndEnter();
          }
        }
      };

      void execute();
    },
    [runLoadingTransition],
  );

  useEffect(() => {
    return () => {
      preloadAbortRef.current?.abort();
    };
  }, []);

  const hydratedSave = useMemo(() => (save ? ensureV3State(save) : null), [save]);
  const v3 = hydratedSave?.v3 ?? null;
  const virtualDay = useMemo(
    () => (hydratedSave ? getVirtualDayKey(hydratedSave) : getVirtualDayKey()),
    [hydratedSave],
  );
  const trainerCp = useMemo(() => (hydratedSave ? calcTrainerCp(hydratedSave) : 0), [hydratedSave]);
  const calendarMode: 'quwan' | 'gregorian' = v3?.calendarMode ?? 'quwan';
  const simDayOffset = v3?.simDayOffset ?? 0;

  // Start lightweight 60-frame FPS/jank telemetry once on mount
  useEffect(() => {
    startPerfMonitor();
  }, []);

  // Background pre-decode active map + party sprites into LRU memory cache (Feedback #37-2)
  useEffect(() => {
    if (screen !== 'world' || !save) return;
    const warmPaths = collectSaveWarmPaths(save, save.mapId);
    if (warmPaths.length > 0) {
      void predecodeBatch(warmPaths, 4);
    }
  }, [screen, save?.mapId, save?.equippedCostumeId, save?.party.length, collectSaveWarmPaths]);

  const [serverMails, setServerMails] = useState<ServerPlayerMail[]>([]);
  const serverMailsRef = useRef<ServerPlayerMail[]>([]);
  serverMailsRef.current = serverMails;
  const serverMailReadInFlightRef = useRef<Set<number>>(new Set());

  const unreadServerMailCount = useMemo(
    () =>
      serverMails.filter(
        (m) =>
          !m.readAt ||
          (!m.claimedAt && (m.rewardPearls > 0 || m.rewardStamps > 0 || m.rewardVouchers > 0)),
      ).length,
    [serverMails],
  );

  const serverMailRefKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const m of serverMails) {
      if (m.refKey) keys.add(m.refKey);
    }
    return keys;
  }, [serverMails]);

  const unreadMailCount = useMemo(
    () =>
      (v3
        ? v3.mailbox.filter((m) => !m.read && !isLocalMailSupersededByServer(m, serverMailRefKeys))
            .length
        : 0) + unreadServerMailCount,
    [v3, serverMailRefKeys, unreadServerMailCount],
  );

  const canSoakHotSpringToday = useMemo(() => {
    if (!v3) return false;
    return v3.hotSpring.lastSoakDay !== virtualDay && v3.hotSpring.monthlyRemaining > 0;
  }, [v3, virtualDay]);

  const claimedShinyCount = Number(save?.flags.claimedShinyBonusCount ?? 0);

  const sendOpsTelemetry = useCallback(
    (eventName: Parameters<typeof trackEvent>[0], meta: Record<string, unknown>) => {
      trackEvent(eventName, {
        mapId: saveRef.current?.mapId ?? null,
        tutorialStep: saveRef.current ? computeTutorialStep(saveRef.current) : null,
        meta,
      });
    },
    [],
  );

  const modalTrackerRef = useRef<ModalTelemetryTracker | null>(null);
  useEffect(() => {
    const tracker = new ModalTelemetryTracker(sendOpsTelemetry, {
      breadcrumbs: opsBreadcrumbs,
    });
    modalTrackerRef.current = tracker;
    return () => {
      tracker.dispose();
      modalTrackerRef.current = null;
    };
  }, [sendOpsTelemetry]);

  useEffect(() => {
    const tracker = modalTrackerRef.current;
    if (!tracker) return;
    if (!activeModal) {
      tracker.sync(null);
      return;
    }
    const tab =
      'tab' in activeModal && typeof activeModal.tab === 'string'
        ? activeModal.tab
        : 'initialTab' in activeModal && typeof activeModal.initialTab === 'string'
          ? activeModal.initialTab
          : 'mode' in activeModal && typeof activeModal.mode === 'string'
            ? activeModal.mode
            : 'initialKind' in activeModal && typeof activeModal.initialKind === 'string'
              ? activeModal.initialKind
              : undefined;
    tracker.sync({ kind: activeModal.kind, ...(tab ? { tab } : {}) });
  }, [activeModal]);

  const pvpControllerRef = useRef<PvpClientController | null>(null);
  if (!pvpControllerRef.current) {
    pvpControllerRef.current = new PvpClientController({
      onTelemetry: (event, meta) => {
        const m = meta ?? {};
        const mode: PvpMode = m.mode === 'casual_free' ? 'casual_free' : 'ranked_fair';
        if (event === 'pvp_queue') {
          const action =
            m.action === 'cancel' ||
            m.action === 'matched' ||
            m.action === 'create_room' ||
            m.action === 'join_room'
              ? m.action
              : 'join';
          trackPvpQueue(
            sendOpsTelemetry,
            {
              action,
              mode,
              waitMs: typeof m.waitMs === 'number' ? m.waitMs : undefined,
              roomId: typeof m.roomId === 'string' ? m.roomId : undefined,
            },
            opsBreadcrumbs,
          );
        } else if (event === 'pvp_match_end') {
          const reason: PvpMatchEndReason =
            m.reason === 'forfeit' ||
            m.reason === 'disconnect_timeout' ||
            m.reason === 'draw' ||
            m.reason === 'cancelled'
              ? m.reason
              : 'ko';
          const result =
            m.result === 'win' || m.result === 'loss' || m.result === 'cancelled'
              ? m.result
              : 'draw';
          trackPvpMatchEnd(
            sendOpsTelemetry,
            {
              mode,
              reason,
              result,
              turns: typeof m.turns === 'number' ? m.turns : 0,
              durationMs: typeof m.durationMs === 'number' ? m.durationMs : 0,
              ratingDelta: typeof m.ratingDelta === 'number' ? m.ratingDelta : undefined,
            },
            opsBreadcrumbs,
          );
        } else if (event === 'pvp_disconnect') {
          const phase: PvpRoomPhase =
            m.phase === 'waiting' || m.phase === 'ended' ? m.phase : 'active';
          trackPvpDisconnect(
            sendOpsTelemetry,
            {
              mode,
              phase,
              turn: typeof m.turn === 'number' ? m.turn : undefined,
              reconnected: typeof m.reconnected === 'boolean' ? m.reconnected : undefined,
            },
            opsBreadcrumbs,
          );
        }
      },
    });
  }
  const pvpController = pvpControllerRef.current;

  useEffect(() => {
    pvpController.attachSender({
      send: (msg) => mpClient.sendRawJson(msg),
    });
    const unsubCustom = mpClient.subscribeCustomMessages((msg) => {
      if (isPvpServerMessage(msg)) {
        pvpController.handleServerMessage(msg);
      }
    });
    return () => {
      unsubCustom();
      pvpController.attachSender(null);
    };
  }, [mpClient, pvpController]);

  // Subscribe to live social notifications & chat rate-limit notices
  useEffect(() => {
    const unsubChatErr = mpClient.subscribeChatErrors((msg) => {
      showToast(msg, 2400);
    });
    const unsubSocial = mpClient.subscribeSocialEvents((evt) => {
      if (evt.kind === 'request_received') {
        audio.playSfx('pickupSweep');
        setIncomingFriendCount((c) => c + 1);
        showToast(evt.message || `「${evt.fromNickname}」想加你为好友，快去好友列表看看吧！`, 3600);
      } else if (evt.kind === 'request_accepted') {
        audio.playSfx('badge');
        showToast(evt.message || `你和「${evt.fromNickname}」成为好友啦！`, 3400);
      } else if (evt.kind === 'home_blessed') {
        audio.playSfx('heartPop');
        showToast(evt.message || `「${evt.fromNickname}」来参观你的小屋并送上了祝福！`, 3400);
      } else if (evt.kind === 'duel_invite') {
        audio.playSfx('turnBanner');
        setPendingDuelInvite(evt);
      }
    });
    return () => {
      unsubChatErr();
      unsubSocial();
    };
  }, [mpClient, showToast]);

  // Initialize incoming friend request badge once when entering world while logged in
  useEffect(() => {
    if (screen !== 'world' || !authUser || sessionLock) return undefined;
    let cancelled = false;
    void fetchFriends()
      .then((res) => {
        if (!cancelled) {
          setIncomingFriendCount(res.incoming.length);
        }
      })
      .catch(() => {
        // Ignore transient network errors on initial friend badge load
      });
    return () => {
      cancelled = true;
    };
  }, [screen, authUser?.id, sessionLock]);

  const handleClickRemotePlayer = useCallback(
    (player: RemotePlayerState) => {
      if (!authUserRef.current) {
        showToast('登录后就能查看小伙伴的训练师名片并互加好友哦！', 2400);
        return;
      }
      setDialogue(null);
      setSelectedRemoteTrainer({ quwanId: player.quwanId, nickname: player.nickname });
      setActiveModal({
        kind: 'trainer_card',
        quwanId: player.quwanId,
        nickname: player.nickname,
      });
    },
    [showToast],
  );

  const handleVisitFriendHome = useCallback((quwanId: string, nickname: string) => {
    audio.playSfx('click');
    setSelectedRemoteTrainer({ quwanId, nickname });
    setActiveModal({ kind: 'friends', visitQuwanId: quwanId, visitNickname: nickname });
  }, []);

  const handleChallengeFriendDuel = useCallback(
    (quwanId: string, nickname: string) => {
      audio.playSfx('click');
      setDialogue(null);
      const openArena = () => {
        setActiveModal({
          kind: 'pvp',
          initialTab: 'friend',
          autoCreateFriendTarget: { quwanId, nickname },
        });
      };
      if (!isPackMarkedReady('multiplayer')) {
        runRealPreload({
          pack: 'all',
          title: '正在准备趣丸竞技场资源…',
          subtitle: '先把全部 166 只精灵和竞技场画面存到本地，联机对战零卡顿！',
          extraPaths: ['./assets/maps/battle_pvp_arena_ghibli.jpg'],
          isMultiplayerGate: true,
          onReady: openArena,
        });
        return;
      }
      openArena();
    },
    [runRealPreload],
  );

  const handleSlotPearlsCredited = useCallback(
    (receipt: ClaimServerMailUpdatedSlot, award: SlotCredit) => {
      const cur = saveRef.current;
      if (!cur || !award || sessionLockRef.current) return;
      const next = mergeSlotCredit(saveSync, cur, receipt, award);
      if (!next) return;
      saveRef.current = next;
      setSave(next);
      putMemorySlot(next);
    },
    [saveSync, putMemorySlot],
  );

  const runCredit = useCallback(
    async <T extends ClaimServerMailResponse | BlessFriendHomeResponse>(
      request: (index: SaveSlot['slotIndex']) => Promise<T>,
    ): Promise<T | null> => {
      const start = saveRef.current;
      if (!start || !authUserRef.current || sessionLockRef.current || connectionLostRef.current) return null;
      if (actionInFlightRef.current || returningToRosterRef.current || saveSync.hasConflict()) {
        showToast('请稍等一下，再试一次。', 2200);
        return null;
      }
      const epoch = slotEntryEpochRef.current;
      const stillActive = () => !sessionLockRef.current && epoch === slotEntryEpochRef.current &&
        saveRef.current?.slotIndex === start.slotIndex;
      const action = Symbol();
      actionInFlightRef.current = action;
      try {
        if (!(await saveSync.flushIfDirty(start))) {
          if (stillActive()) showToast('进度还没保存好，请稍后再试。', 2600);
          return null;
        }
        if (!stillActive()) return null;
        const { result, receipt } = await saveSync.runSlotCredit(async () => {
          const reply = await request(start.slotIndex);
          return { result: reply, ...await creditReceipt(reply, start) };
        }, (credit) => {
          if (stillActive() && credit.receipt && credit.award) {
            handleSlotPearlsCredited(credit.receipt, credit.award);
          }
        });
        const current = saveRef.current;
        if (!current || !stillActive()) return null;
        const known = saveSync.getSnapshot().versions[current.slotIndex];
        if (receipt && known !== undefined && receipt.version > known) {
          // A version was missed: use the regular version-checked save path,
          // even if this local snapshot had previously been acknowledged.
          await saveSync.flushSave({ ...current });
          return null;
        }
        await saveSync.flushIfDirty(current);
        return stillActive() ? result : null;
      } finally {
        if (actionInFlightRef.current === action) actionInFlightRef.current = null;
      }
    },
    [handleSlotPearlsCredited, saveSync, showToast],
  );

  useEffect(() => {
    if (mpSnap.status === 'connected') pvpController.setConnectionStatus('connected');
    else if (mpSnap.status === 'connecting') pvpController.setConnectionStatus('connecting');
    else pvpController.setConnectionStatus('disconnected');
  }, [mpSnap.status, pvpController]);

  const handleQuotaHitTelemetry = useCallback(
    (payload: {
      activityKey: string;
      reason: string;
      requestedCount: number;
      remaining: number | null;
      voucherBalance: number;
    }) => {
      trackQuotaHit(
        sendOpsTelemetry,
        {
          activityKey: payload.activityKey,
          usedCount: 0,
          limit: payload.remaining ?? 0,
          batchCount: payload.requestedCount,
          source: payload.reason,
        },
        opsBreadcrumbs,
      );
    },
    [sendOpsTelemetry],
  );

  const handleQuotaRollover = useCallback(
    (_prevDate: string, nextDate: string) => {
      updateSave((prev) => {
        const refreshed = ensureV3State(refreshDailyIfNeeded(prev));
        if (refreshed.daily.dateKey === nextDate) return refreshed;
        const vipLv = refreshed.v3.honorVip.level;
        const freeStars = 3 + (vipLv >= 5 ? 1 : 0);
        const freeFlips = 3 + (vipLv >= 7 ? 1 : 0);
        return {
          ...refreshed,
          stamina: Math.min(refreshed.maxStamina, refreshed.stamina + 50),
          daily: {
            ...refreshed.daily,
            dateKey: nextDate,
            signedIn: false,
            thermometerClaimed: false,
            constellationStars: 0,
            illusionLeft: 3,
            ivAttemptsLeft: 5,
            natureAttemptsLeft: 5,
          },
          v3: {
            ...refreshed.v3,
            hunts: {
              charm: { ...refreshed.v3.hunts.charm, todayTries: 0, lastDay: nextDate },
              pick: { ...refreshed.v3.hunts.pick, todayTries: 0, lastDay: nextDate },
              train: { ...refreshed.v3.hunts.train, todayTries: 0, lastDay: nextDate },
              feast: { ...refreshed.v3.hunts.feast, todayTries: 0, lastDay: nextDate },
            },
            summonCircle: refreshSummonDay(refreshed.v3.summonCircle, nextDate),
            hotSpring: {
              ...refreshed.v3.hotSpring,
              monkeyCaughtToday: 0,
            },
            constellation: {
              ...refreshed.v3.constellation,
              lastDay: nextDate,
              todayFreeLeft: freeStars,
            },
            dreamSpace: {
              ...refreshed.v3.dreamSpace,
              lastDay: nextDate,
              triesLeft: 3,
            },
            flipCard: {
              ...refreshed.v3.flipCard,
              lastDay: nextDate,
              todayLeft: freeFlips,
              flipped: [],
              revealedValues: [],
            },
            dailyActivity:
              refreshed.v3.dailyActivity.day >= nextDate
                ? refreshed.v3.dailyActivity
                : {
                    day: nextDate,
                    score: 0,
                    completedIds: [],
                    claimedChests: [],
                  },
          },
        };
      });
      audio.playSfx('heal');
      showToast('趣丸岛新的一天开启啦！每日活动次数已刷新', 3600);
    },
    [showToast, updateSave],
  );

  const quotaHook = useQuotaState({
    enabled: Boolean(authUser) && screen === 'world' && !sessionLock,
    loadCatchupMail: Boolean(authUser) && screen === 'world' && !sessionLock,
    onQuotaHit: handleQuotaHitTelemetry,
    onRollover: handleQuotaRollover,
  });
  const summonQuota = quotaHook.state?.activities.summon_free;
  const summonOffer = v3?.summonCircle.todayOffer;
  const hasDailySummonReady = Boolean(v3 && (
    (summonOffer && !summonOffer.claimed && !summonOffer.abandoned) ||
    (authUser
      ? quotaHook.status === 'ready' && summonQuota &&
        (summonQuota.remaining === null || summonQuota.remaining > 0)
      : v3.summonCircle.lastSummonDay !== virtualDay || !summonOffer)
  ));
  const quotaHookRef = useRef(quotaHook);
  quotaHookRef.current = quotaHook;

  const doubleGrowthActive = Boolean(quotaHook.state?.doubleGrowthActive);
  const doubleGrowthActiveRef = useRef(doubleGrowthActive);
  doubleGrowthActiveRef.current = doubleGrowthActive;

  // Canonical real calendar day for Daily Activity (never drifts with offline simDayOffset — fixes #43)
  const canonicalActivityDay = quotaHook.displayDate || getRealTodayKey();
  const canonicalActivityDayRef = useRef(canonicalActivityDay);
  canonicalActivityDayRef.current = canonicalActivityDay;

  const resolvedDailyActivity = useMemo(
    () => (hydratedSave ? resolveDailyActivityState(hydratedSave, canonicalActivityDay) : null),
    [hydratedSave, canonicalActivityDay],
  );

  const activityScore = resolvedDailyActivity?.score ?? 0;

  const hasClaimableActivityChest = useMemo(() => {
    if (!resolvedDailyActivity) return false;
    return DAILY_ACTIVITY_CHESTS.some(
      (c) =>
        resolvedDailyActivity.score >= c.threshold &&
        !resolvedDailyActivity.claimedChests.includes(c.threshold),
    );
  }, [resolvedDailyActivity]);

  const quotaController = useMemo<QuotaController>(
    () => ({
      status: quotaHook.status,
      state: quotaHook.state,
      displayDate: quotaHook.displayDate,
      displayResetInMs: quotaHook.displayResetInMs,
      busyActivity: quotaHook.busyActivity,
      refresh: quotaHook.refresh,
      consume: quotaHook.consume,
      useVoucherBatch: quotaHook.useVoucherBatch,
      onQuotaHit: handleQuotaHitTelemetry,
    }),
    [
      quotaHook.status,
      quotaHook.state,
      quotaHook.displayDate,
      quotaHook.displayResetInMs,
      quotaHook.busyActivity,
      quotaHook.refresh,
      quotaHook.consume,
      quotaHook.useVoucherBatch,
      handleQuotaHitTelemetry,
    ],
  );

  const authoritativeAction = useMemo<AuthoritativeActionBridge>(() => {
    const enabled = Boolean(authUser && !sessionLock);
    return {
      enabled,
      run: async (exec) => {
        if (!authUserRef.current || sessionLockRef.current || connectionLostRef.current || !saveRef.current) {
          return null;
        }
        if (actionInFlightRef.current || battleRef.current?.config.canCatch) {
          return null;
        }
        const beforeSnap = saveSync.getSnapshot();
        if (beforeSnap.status === 'conflict' || saveSync.hasConflict(saveRef.current.slotIndex)) {
          audio.playSfx('errorBuzz');
          showToast('进度正在核对中，请先处理上方提示后再继续操作哦！', 3000);
          return null;
        }

        const action = Symbol();
        actionInFlightRef.current = action;
        const start = saveRef.current;
        const owner = authUserRef.current.id;
        const epoch = slotEntryEpochRef.current;
        const stillActive = () => !sessionLockRef.current && actionInFlightRef.current === action &&
          authUserRef.current?.id === owner && epoch === slotEntryEpochRef.current &&
          saveRef.current?.slotIndex === start.slotIndex && saveRef.current.createdAt === start.createdAt;
        let actionSlotSave: SaveSlot | null = null;
        let actionExpectedVersion: number | undefined;
        try {
          // Bound only the wait for the previous save. Never abandon a PUT or
          // let a late receipt start a purchase or photo after the player leaves.
          let timer: number | undefined;
          const deadline = new Promise<false>((resolve) => {
            timer = window.setTimeout(() => resolve(false), 10_000);
          });
          const flushed = await Promise.race([saveSync.flushIfDirty(start), deadline])
            .finally(() => window.clearTimeout(timer));
          if (!stillActive() || !saveRef.current) {
            return null;
          }
          if (!flushed) {
            const afterFlushSnap = saveSync.getSnapshot();
            if (
              afterFlushSnap.status === 'conflict' ||
              saveSync.hasConflict(saveRef.current.slotIndex)
            ) {
              audio.playSfx('errorBuzz');
              showToast('进度正在核对中，请先处理上方提示后再继续操作哦！', 3000);
            } else {
              audio.playSfx('errorBuzz');
              showToast('网络开小差啦，当前进度还没保存好，请稍后再试！', 2800);
            }
            return null;
          }

          const cur = saveRef.current;
          const expectedVersion = saveSync.getSnapshot().versions[cur.slotIndex];
          actionSlotSave = cur;
          actionExpectedVersion = expectedVersion;

          const res = await exec({ slotIndex: cur.slotIndex, expectedVersion });
          if (!stillActive() || res.slotIndex !== cur.slotIndex || res.save.createdAt !== cur.createdAt) {
            return null;
          }

          const nextSave = ensureV3State(res.save);
          if (!saveSync.adoptServerVersion(res.slotIndex, res.version, nextSave)) return null;
          saveRef.current = nextSave;
          setSave(nextSave);
          putMemorySlot(nextSave);
          if (res.quotaState) {
            quotaHookRef.current.adoptSnapshot(res.quotaState);
          }
          return res;
        } catch (err) {
          if (!stillActive()) {
            return null;
          }
          if (isApiError(err)) {
            if (err.code === 'SESSION_REPLACED') {
              return null;
            }
            if (err.code === 'SLOT_RETIRED' && actionSlotSave) {
              if (saveRef.current?.slotIndex === actionSlotSave.slotIndex &&
                  saveSync.getSnapshot().versions[actionSlotSave.slotIndex] === actionExpectedVersion) {
                saveSync.handleRetiredSlot(err, actionSlotSave.slotIndex);
              }
              return null;
            }
            if (err.status === 409 && err.conflict) {
              const conflictLocalSave = actionSlotSave ?? saveRef.current;
              if (conflictLocalSave) {
                saveSync.raiseConflict({
                  slotIndex: conflictLocalSave.slotIndex,
                  serverVersion: err.conflict.serverVersion,
                  updatedAt: err.conflict.updatedAt,
                  serverSave: ensureV3State(err.conflict.save),
                  localSave: conflictLocalSave,
                  localBaseVersion: actionExpectedVersion ?? null,
                });
              }
              audio.playSfx('errorBuzz');
              showToast('冒险进度在别处有更新，已为你拉取最新进度！', 3200);
              return null;
            }
            if (
              err.code === 'QUOTA_EXCEEDED' ||
              err.code === 'INSUFFICIENT_VOUCHERS' ||
              err.code === 'VOUCHER_DISABLED'
            ) {
              void quotaHookRef.current.refresh();
            }
            audio.playSfx('errorBuzz');
            showToast(err.message, 2800);
            return null;
          }
          audio.playSfx('errorBuzz');
          showToast('网络开小差啦，请稍后再试！', 2600);
          return null;
        } finally {
          if (actionInFlightRef.current === action) actionInFlightRef.current = null;
        }
      },
    };
  }, [authUser, sessionLock, saveSync, showToast, putMemorySlot]);

  const effectiveBattleConfig = useMemo<BattleConfig | null>(() => {
    if (!battle) return null;
    if (!doubleGrowthActive) return battle.config;
    return {
      ...battle.config,
      rewardExpMult: (battle.config.rewardExpMult ?? 1) * 2,
    };
  }, [battle, doubleGrowthActive]);

  const [catchupStatusMsg, setCatchupStatusMsg] = useState<string | null>(null);

  const refreshServerMails = useCallback(async () => {
    const activeAuth = authUserRef.current;
    if (!activeAuth) {
      setServerMails([]);
      return;
    }
    const expectedUserId = activeAuth.id;
    try {
      const res = await fetchPlayerMails(50);
      if (authUserRef.current?.id === expectedUserId) {
        setServerMails(res.mails);
      }
    } catch {
      // Non-fatal: keep existing server mails on transient network errors
    }
  }, []);

  useEffect(() => {
    if (!authUser) {
      setServerMails([]);
      return;
    }
    if (screen !== 'world' || sessionLock) return;
    void refreshServerMails();
    const timer = window.setInterval(() => {
      void refreshServerMails();
    }, 90_000);
    return () => window.clearInterval(timer);
  }, [authUser, screen, sessionLock, refreshServerMails]);

  useEffect(() => {
    if (activeModal?.kind === 'mailbox' && authUser && !sessionLock) {
      void refreshServerMails();
    }
  }, [activeModal?.kind, authUser, sessionLock, refreshServerMails]);

  const handleReadServerMail = useCallback(async (mail: ServerPlayerMail) => {
    if (mail.readAt || !authUserRef.current || sessionLockRef.current) return;
    if (serverMailReadInFlightRef.current.has(mail.id)) return;
    serverMailReadInFlightRef.current.add(mail.id);
    try {
      const res = await markServerMailRead(mail.id);
      setServerMails((prev) => prev.map((m) => (m.id === res.mail.id ? res.mail : m)));
    } catch {
      // Ignore transient mark-read failure; will retry on next view
    } finally {
      serverMailReadInFlightRef.current.delete(mail.id);
    }
  }, []);

  const handleClaimServerMail = useCallback(
    async (mail: ServerPlayerMail): Promise<boolean> => {
      if (!authUserRef.current) {
        showToast('请先登录账号后再领取官方回信谢礼哦！', 2600);
        return false;
      }
      if (sessionLockRef.current || connectionLostRef.current) {
        return false;
      }
      if (saveSync.hasConflict()) {
        showToast('请先点击上方「加载最新进度」后再领取邮件哦！', 2800);
        return false;
      }
      try {
        const res = await runCredit((index) => claimServerMail(mail.id, index));
        if (!res) {
          return false;
        }
        setServerMails((prev) => prev.map((m) => (m.id === res.mail.id ? res.mail : m)));
        if (res.newlyClaimed) {
          const { pearls, stamps, vouchers } = res.granted;
          if (!res.updatedSlot && (pearls > 0 || stamps > 0)) {
            updateSave((prev) => ({
              ...prev,
              pearls: prev.pearls + pearls,
              stamps: prev.stamps + stamps,
            }));
            if (saveRef.current) {
              void saveSync.flushSave(saveRef.current);
            }
          }
          audio.playSfx('badge');
          if (vouchers > 0) {
            void quotaHook.refresh();
          }
          const rewardEntries: RewardCelebrationEntry[] = [];
          if (pearls > 0) {
            rewardEntries.push({
              kind: 'pearls',
              label: '珍珠',
              amount: pearls,
              rarity: pearls >= 5000 ? 'rare' : 'normal',
            });
          }
          if (stamps > 0) {
            rewardEntries.push({
              kind: 'stamps',
              label: '比尔邮票',
              amount: stamps,
              rarity: stamps >= 5 ? 'rare' : 'normal',
            });
          }
          if (vouchers > 0) {
            rewardEntries.push({
              kind: 'vouchers',
              label: '活动重置券',
              amount: vouchers,
              rarity: 'rare',
            });
          }
          if (rewardEntries.length > 0) {
            enqueueRewardCelebration({
              title: mail.kind === 'feedback_thanks' ? '感谢回信谢礼！' : '收到邮件贺礼！',
              subtitle: mail.title,
              entries: rewardEntries,
              ctaLabel: '开心收下！',
            });
          } else {
            showToast('已领取邮件贺礼！', 3200);
          }
          return true;
        }
        showToast('这份谢礼已经领取过啦！', 2200);
        return false;
      } catch (err) {
        showToast(isApiError(err) ? err.message : '领取谢礼失败，请稍后再试', 2800);
        return false;
      }
    },
    [enqueueRewardCelebration, quotaHook, runCredit, saveSync, showToast, updateSave],
  );
  const [storyFeatureMod, setStoryFeatureMod] = useState<
    typeof import('./features/story/index.ts') | null
  >(null);
  const [storyLoadError, setStoryLoadError] = useState<boolean>(false);
  const [storyLoadRetrySeq, setStoryLoadRetrySeq] = useState<number>(0);

  useEffect(() => {
    if (activeModal?.kind !== 'story' || storyFeatureMod) return;
    let cancelled = false;
    setStoryLoadError(false);
    void loadStoryFeature()
      .then((mod) => {
        setStoryFeatureMod(mod);
      })
      .catch(() => {
        if (!cancelled) {
          setStoryLoadError(true);
          showToast('冒险故事画卷加载有点慢，点一下再试试吧！', 3200);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeModal?.kind, storyFeatureMod, storyLoadRetrySeq, showToast]);

  // An outstanding full-save response must not overwrite a new encounter.
  const canEnterCapture = useCallback(() => {
    if (battleRef.current || sessionLockRef.current || connectionLostRef.current || saveSync.hasConflict()) return false;
    if (!actionInFlightRef.current && !returningToRosterRef.current) return true;
    showToast('正在保存进度，请稍后再试。', 2200);
    return false;
  }, [saveSync, showToast]);

  const handleTriggerStoryBattle = useCallback(
    (hook: StoryBattleHook, episode: StoryEpisode) => {
      const cur = saveRef.current;
      if (!cur || !storyFeatureMod || (hook.kind === 'wild' && !canEnterCapture())) return;
      if (!cur.party.some((p) => p.hp > 0)) {
        showToast('先恢复伙伴体力再来挑战剧情对手吧！');
        setActiveModal({ kind: 'heal_machine' });
        return;
      }
      const targetMapId = hook.mapId && MAPS[hook.mapId] ? hook.mapId : cur.mapId;
      const m = MAPS[targetMapId];
      const enemyTeam = hook.team.map((member) => {
        const sp = getSpecies(member.speciesId);
        return createSpriteInstance(member.speciesId, member.level, {
          isShiny: Boolean(member.isShiny),
          crownTarget: member.isShiny ? 5 : 4,
          nature: sp.recommendedNature ?? '平常',
          customSkills: member.customSkills,
        });
      });
      const linkedGym = hook.gymId ? GYMS[hook.gymId] : undefined;
      const battleMode: BattleConfig['mode'] =
        hook.kind === 'gym'
          ? 'gym'
          : hook.kind === 'boss'
            ? 'boss'
            : hook.kind === 'wild'
              ? 'wild'
              : 'trainer';
      const config: BattleConfig = {
        mode: battleMode,
        gymId: linkedGym?.id,
        title: `${episode.label} · ${hook.label}`,
        enemyTrainerName: hook.opponentName,
        enemyNpcKey: hook.npcKey,
        enemyTeam,
        terrain: m.terrain,
        weather: m.weather,
        bgImage: arena(m),
        canCatch: hook.kind === 'wild',
        canEscape: !hook.forbidItemsAndRun,
        forbidItemsAndRun: Boolean(hook.forbidItemsAndRun),
        rewardPearls: Math.max(150, (hook.recommendedLevel ?? 10) * 35),
        rewardStamps: hook.kind === 'gym' || hook.kind === 'boss' ? 2 : 0,
      };
      setActiveModal(null);
      setDialogue(null);
      setBattle({
        config,
        gym: linkedGym,
        storyBattle: { episodeId: episode.id, hookId: hook.id, feature: storyFeatureMod },
      });
    },
    [canEnterCapture, showToast, storyFeatureMod],
  );

  const map = save ? MAPS[save.mapId] : MAPS.home;
  const tourOpen = !!save && tourRank(save.badges) >= 5;
  const currentMap = useMemo(() => {
    if (tourOpen) return map;
    if (map.id === 'gym_steel') return {
      ...map, portals: map.portals.map(p => p.targetMap === 'saifan'
        ? {...p, lockedHint:'集齐前 5 枚勋章解锁'} : p),
    };
    if (map.id === 'shenshou') return {...map, portals: map.portals.filter(p => !isIsland(p.targetMap))};
    return map;
  }, [map, tourOpen]);
  const festivalRecord = useMemo(() => save ? festivalProgress(save) : null, [save]);

  const tutorialStep = useMemo(() => computeTutorialStep(save), [save]);
  const unlockedSet = useMemo(() => getUnlockedFeatures(tutorialStep), [tutorialStep]);
  const seenBadges = useMemo(() => (save ? readSeenBadges(save.flags) : new Set<string>()), [save]);
  const guidesSkipped = Boolean(save?.flags.skipGuides);
  const captureGuideSpeciesId =
    !guidesSkipped && tutorialStep === 1 && save?.mapId === 'route11' && save.stats.wildCaught === 0
      ? 'mianmianqiu'
      : undefined;
  const claimableGoals = useMemo(() => countClaimableGoals(save), [save]);

  const activeQuest: QuestStepDef | null = useMemo(() => {
    if (!save || save.questIndex >= MAIN_QUESTS.length) return null;
    return MAIN_QUESTS[save.questIndex] ?? null;
  }, [save]);

  const activeCostumeBonus = useMemo(() => {
    if (!save) return undefined;
    const costume = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
    const bonus = Math.max(0,tourRank(save.badges)-5)/100;
    return bonus ? {...costume, atkPct:(costume?.atkPct??0)+bonus, spatkPct:(costume?.spatkPct??0)+bonus} : costume;
  }, [save]);

  const activeBillBlessingStages = useMemo(() => {
    if (!save) return 0;
    const v3State = ensureV3State(save);
    const todayKey =
      quotaHook.status === 'ready'
        ? quotaHook.displayDate
        : v3State.v3.simDayOffset > 0
          ? getVirtualDayKey(v3State)
          : canonicalActivityDayRef.current || getRealTodayKey();
    const billQuota =
      quotaHook.status === 'ready' ? quotaHook.state?.activities.bill_blessing ?? null : null;
    return resolveBillBlessingStages(v3State, todayKey, billQuota);
  }, [save, quotaHook.status, quotaHook.displayDate, quotaHook.state]);

  const markFeatureSeen = useCallback(
    (key: FeatureGateKey) => {
      const cur = saveRef.current;
      if (!cur) return;
      const seen = readSeenBadges(cur.flags);
      if (seen.has(key)) return;
      seen.add(key);
      updateSave((prev) => ({
        ...prev,
        flags: { ...prev.flags, seenFeatureBadges: Array.from(seen).join(',') },
      }));
    },
    [updateSave],
  );

  const isFreshBadge = useCallback(
    (key: FeatureGateKey): boolean => {
      if (!unlockedSet.has(key)) return false;
      if (tutorialStep >= 6 && key !== 'mega_evo') return false;
      const meta = FEATURE_UNLOCK_META[key];
      if (!meta || meta.requiredStep === 0) return false;
      return !seenBadges.has(key);
    },
    [unlockedSet, seenBadges, tutorialStep],
  );

  const handleSkipGuides = useCallback(() => {
    updateSave((prev) => ({
      ...prev,
      flags: { ...prev.flags, skipGuides: true },
    }));
    audio.playSfx('click');
    showToast('已收起小武提示，随时可点底栏「新手指引」重新打开。', 2600);
  }, [updateSave, showToast]);

  const handleRestartGuides = useCallback(() => {
    updateSave((prev) => ({
      ...prev,
      flags: { ...prev.flags, skipGuides: false },
    }));
    audio.playSfx('click');
    showToast('已重新开启教学指引！', 2000);
  }, [updateSave, showToast]);

  // Complete a main quest step & grant authentic rewards (incl. Ch.2-7 counter starter!)
  const completeQuestStep = useCallback(
    (quest: QuestStepDef, rewards: 'pending' | 'granted' = 'pending') => {
      const applyRewards = () => {
        let giftedName: string | null = null;
        if (rewards === 'pending') {
          updateSave((prev) => {
            const grant = grantQuestRewards(prev, quest);
            giftedName = grant.giftedName;
            return grant.save;
          });
        }
        audio.playSfx('badge');
        const bonusTxt = giftedName ? ` · 获赠克制副主宠【${giftedName}】Lv.12！` : '';
        showToast(`主线完成「${quest.title}」${bonusTxt}`, 4000);
        showLootToast(
          `+${quest.rewards.pearls.toLocaleString()} 珍珠${quest.rewards.stamps ? ` · +${quest.rewards.stamps} 邮票` : ''} 已放入背包！`,
          'bag',
          3600,
        );
      };

      if (quest.completeDialogue.length > 0) {
        setDialogue({
          lines: quest.completeDialogue,
          onDone: applyRewards,
        });
      } else {
        applyRewards();
      }
    },
    [updateSave, showToast, showLootToast],
  );

  const checkAutoQuest = useCallback(
    (cur: SaveSlot) => {
      const q = MAIN_QUESTS[cur.questIndex];
      if (!q || cur.completedQuests.includes(q.id)) return;
      const cond = q.condition;
      let ok = false;
      if (cond.type === 'visit' && cur.mapId === cond.mapId) ok = true;
      if (cond.type === 'catch_count' && cur.caughtSpecies.length >= cond.count) ok = true;
      if (cond.type === 'badge' && cur.badges.includes(cond.badgeId)) ok = true;
      if (cond.type === 'mega_evolve' && cur.stats.megaEvolutions > 0) ok = true;
      if (cond.type === 'defeat_boss' && cur.stats.bossesDefeated.includes(cond.speciesId)) ok = true;
      if (cond.type === 'choice' && Boolean(cur.flags[cond.flag])) ok = true;
      if (ok) completeQuestStep(q);
    },
    [completeQuestStep],
  );

  // Map travel with smooth 9-ball continuous clip-mask loading overlay
  const travelToMap = useCallback(
    (targetMap: MapId, targetX?: number, targetY?: number, fast = false, openDream = false) => {
      const epoch = slotEntryEpochRef.current;
      const dest = MAPS[targetMap];
      if (!dest) return;
      if (!canVisit(targetMap,saveRef.current?.badges??[])) {
        showToast('先按顺序点亮前一馆的勋章，再来这里吧！');
        return;
      }
      const prevStep = computeTutorialStep(saveRef.current);
      const applyMove = () => {
        if (sessionLockRef.current || connectionLostRef.current || screenRef.current !== 'world') return;
        const prev = saveRef.current;
        if (!prev || slotEntryEpochRef.current!==epoch || !canVisit(targetMap,prev.badges)) return;
        if (openDream && tourRank(prev.badges)<5) return;
        setActiveModal(openDream ? {kind:'island',mode:'dream'} : null);
        setDialogue(null);
        const nextFlags = { ...prev.flags };
        let announced = '';
        if (targetMap === 'shanbei' && prevStep < 2) {
          nextFlags.tutorialStep = 2;
          announced = '抵达扇贝镇！解锁【道具商城】【趣味答题】！';
        }
        const updated: SaveSlot = {
          ...prev,
          mapId: targetMap,
          pos: { x: targetX ?? dest.spawnPoint.x, y: targetY ?? dest.spawnPoint.y },
          flags: nextFlags,
          updatedAt: new Date().toISOString(),
        };
        saveRef.current = updated;
        setSave(updated);
        putMemorySlot(updated);
        flushSaveNow(updated);
        window.setTimeout(() => {
          if (announced) showUnlockBanner(announced);
          if (!openDream && slotEntryEpochRef.current===epoch) checkAutoQuest(updated);
        }, 120);
      };

      if (fast) {
        preloadAbortRef.current?.abort();
        preloadActionRef.current = null;
        setAssetLoading(null);
        applyMove();
      } else {
        audio.playSfx('warp');
        const enteringPublicMp = !PRIVATE_SOLO_MAPS.has(targetMap);
        const needMpPack = enteringPublicMp && !isPackMarkedReady('multiplayer');
        const warmPaths = collectSaveWarmPaths(saveRef.current, targetMap);
        if (needMpPack) {
          runRealPreload({
            pack: 'all',
            title: `正在准备多人地图 · ${dest.name}`,
            subtitle: '先把全部精灵、服装和地图存到本地，遇到小伙伴零卡顿！',
            extraPaths: warmPaths,
            isMultiplayerGate: true,
            onReady: applyMove,
          });
        } else {
          runRealPreload({
            pack: 'map',
            title: `正在前往 ${dest.name}…`,
            subtitle: '正在检查本地资源缓存…',
            extraPaths: warmPaths,
            isMultiplayerGate: false,
            onReady: applyMove,
          });
        }
      }
    },
    [runRealPreload, collectSaveWarmPaths, checkAutoQuest, showUnlockBanner, flushSaveNow, showToast],
  );

  // Launch Xiaowu's friendly 1v1 FTUE warm-up battle (Step 0)
  const launchXiaowuWarmupBattle = useCallback(() => {
    const cur = saveRef.current;
    if (!cur) return;
    const weakId = getStarterWeakTarget(cur.starterId);
    const enemy = createSpriteInstance(weakId, 4, {
      crownTarget: 2,
      nature: '平常',
    });
    // Keep only gentle basic moves so a 9-year-old always enjoys a confident first win
    enemy.skillIds = enemy.skillIds.slice(0, 1);
    const config: BattleConfig = {
      mode: 'trainer',
      title: '新人热身切磋 · 小武',
      enemyTrainerName: '小武',
      enemyNpcKey: 'xiaowu',
      enemyTeam: [enemy],
      terrain: MAPS.home.terrain,
      weather: 'clear',
      bgImage: MAPS.home.bgImage,
      canCatch: false,
      canEscape: false,
      forbidItemsAndRun: true,
      rewardPearls: 300,
      introLine: '天才是不会输的！先点右下角【战斗】，选带「强」字的技能试试吧！',
      winLine: '哇，居然真的输给你了！你超有训练师天赋！',
    };
    setDialogue(null);
    setBattle({ config, tutorialMode: 'xiaowu' });
  }, []);

  // Prompt Step 0 welcome cutscene right after creating a brand-new trainer!
  const triggerBedroomWelcome = useCallback(
    (playerName: string, starterName: string) => {
      setDialogue({
        lines: [
          {
            speaker: '小武',
            speakerTitle: '邻居好友',
            npcKey: 'xiaowu',
            text: `太帅了，${playerName}！你和【${starterName}】站在一起真有精灵大师的架势！`,
            mood: 'happy',
          },
          {
            speaker: '小武',
            speakerTitle: '邻居好友',
            npcKey: 'xiaowu',
            text: '光看着怎么行！先来和我切磋一场热热身吧，我会顺便教你认识属性「强」标哦！',
            choices: [
              { label: '立刻切磋热身！', sublabel: '小武 Lv.4 · 教学对战', value: 'warmup_fight' },
              { label: '先在小屋转转', sublabel: '随时找小武开启切磋', value: 'later' },
            ],
          },
        ],
        onChoice: (ch) => {
          if (ch.value === 'warmup_fight') {
            launchXiaowuWarmupBattle();
          } else {
            setDialogue(null);
          }
        },
      });
    },
    [launchXiaowuWarmupBattle],
  );

  // Wild encounter handler (auto-enables safe 1-HP capture tutorial on first wild encounter!)
  const handleEngageWild = useCallback(
    (payload: WildEncounterPayload) => {
      const cur = saveRef.current;
      if (!cur || !canEnterCapture()) return;
      const alive = cur.party.some((p) => p.hp > 0);
      if (!alive) {
        showToast('队伍体力耗尽啦，先打开治疗仪休息一下吧！');
        setActiveModal({ kind: 'heal_machine' });
        return;
      }
      const isCaptureTutorial = cur.stats.wildCaught === 0 && cur.mapId === 'route11';
      const hasStaminaBoost = !isCaptureTutorial && cur.stamina >= 4;
      if (hasStaminaBoost) {
        updateSave((prev) => ({ ...prev, stamina: Math.max(0, prev.stamina - 4) }));
      } else if (!isCaptureTutorial && cur.stamina < 4) {
        showToast('行动力不足，继续以常规 1× 收益探索野外！', 2200);
      }
      const m = MAPS[cur.mapId];
      const sp = getSpecies(payload.speciesId);
      const enemy = createSpriteInstance(payload.speciesId, payload.level, {
        crownTarget: payload.isShiny ? 5 : undefined,
        isShiny: Boolean(payload.isShiny),
      });
      const config: BattleConfig = {
        mode: 'wild',
        title: isCaptureTutorial ? `捕捉教学 · ${sp.name}` : `野生遭遇 · ${payload.isShiny ? `闪光·${sp.name}` : sp.name}`,
        enemyTeam: [enemy],
        terrain: m.terrain,
        weather: m.weather,
        bgImage: arena(m),
        canCatch: true,
        allowGentleStrike: !isCaptureTutorial,
        canEscape: !isCaptureTutorial,
        ...(hasStaminaBoost
          ? {
              rewardExpMult: 1.3,
              rewardPearls: Math.round(calcPearlReward(payload.level, false) * 1.3),
            }
          : {}),
      };
      setActiveModal(null);
      setDialogue(null);
      setBattle({ config, tutorialMode: isCaptureTutorial ? 'capture' : undefined });
    },
    [canEnterCapture, showToast, updateSave],
  );

  const launchGymBattle = useCallback((gym: GymDef) => {
    const cur = saveRef.current;
    if (!cur) return;
    if (!cur.party.some((p) => p.hp > 0)) {
      showToast('先用精灵治疗仪把伙伴治好再来挑战道馆吧！');
      setActiveModal({ kind: 'heal_machine' });
      return;
    }
    const m = MAPS[cur.mapId];
    if (isIsland(gym.mapId) && (gym.mapId!==cur.mapId || !canVisit(gym.mapId,cur.badges))) return;
    const repeat = isIsland(gym.mapId) && cur.badges.includes(gym.badgeId);
    const config: BattleConfig = {
      mode: 'gym',
      gymId: gym.id,
      title: `${gym.name} · ${gym.leaderName}`,
      enemyTrainerName: gym.leaderName,
      enemyNpcKey: gym.npcKey,
      enemyTeam: buildGymTeam(gym),
      terrain: m.terrain,
      weather: m.weather,
      bgImage: arena(m),
      canCatch: false,
      canEscape: false,
      forbidItemsAndRun: gym.forbidItemsAndRun !== false,
      rewardPearls: repeat ? 0 : gym.rewardPearls,
      rewardStamps: repeat ? 0 : gym.rewardStamps,
      rewardItems: gym.rewardItems,
      introLine: gym.quote,
    };
    setActiveModal(null);
    setDialogue(null);
    setBattle({ config, gym });
  }, [showToast]);

  const launchBossBattle = useCallback(
    (speciesId: string, level: number, label?: string, isShiny = false) => {
      const cur = saveRef.current;
      if (!cur || !canEnterCapture()) return;
      if (!cur.party.some((p) => p.hp > 0)) {
        showToast('先恢复全队体力再挑战传说精灵吧！');
        setActiveModal({ kind: 'heal_machine' });
        return;
      }
      const m = MAPS[cur.mapId];
      const sp = getSpecies(speciesId);
      const boss = createSpriteInstance(speciesId, level, {
        crownTarget: isShiny ? 5 : 4,
        isShiny,
        nature: sp.recommendedNature ?? '谨慎',
      });
      const config: BattleConfig = {
        mode: 'boss',
        title: `传说决战 · ${label ?? sp.name}`,
        enemyTrainerName: label ?? sp.name,
        enemyTeam: [boss],
        terrain: m.terrain,
        weather: m.weather,
        bgImage: arena(m),
        canCatch: true,
        canEscape: true,
        rewardPearls: 6000,
        rewardStamps: 3,
        rewardItems: [{ itemId: 'quality_capsule', count: 1 }],
      };
      setActiveModal(null);
      setDialogue(null);
      setBattle({ config, bossSpeciesId: speciesId });
    },
    [canEnterCapture, showToast],
  );

  // Direct click on hovering legendary displaySprites on Shenshou altar!
  const handleClickDisplaySprite = useCallback(
    (ds: MapDisplaySprite) => {
      const sp = getSpecies(ds.speciesId);
      audio.playSfx('dialogue');
      setDialogue({
        lines: [
          {
            speaker: ds.label,
            speakerTitle: `${sp.starTier.label} · 传说精灵`,
            npcKey: 'narrator',
            text: `【${sp.name}】（Lv.${ds.level}）静静悬浮在神兽祭坛上空，向你投来威严而澄澈的目光！`,
            choices: [
              {
                label: `发起挑战（Lv.${ds.level}）`,
                sublabel: '可压血收服 · 胜出赠品质胶囊',
                value: 'fight_boss',
              },
              { label: '暂不挑战', value: 'cancel' },
            ],
          },
        ],
        onChoice: (ch) => {
          setDialogue(null);
          if (ch.value === 'fight_boss') {
            launchBossBattle(ds.speciesId, ds.level, ds.label, Boolean(ds.isShiny));
          }
        },
      });
    },
    [launchBossBattle],
  );

  // Battle Center coach launch handler (returns false when blocked so callers skip daily-count deduction)
  const handleLaunchCenterMatch = useCallback(
    (payload: BattleCenterLaunchPayload): boolean => {
      if (battleRef.current || sessionLockRef.current) return false;
      const hasOverride = Boolean(payload.playerOverrideTeam?.length);
      const cur = saveRef.current;
      const hasAlive = hasOverride
        ? Boolean(payload.playerOverrideTeam?.some((p) => p.hp > 0))
        : Boolean(cur?.party.some((p) => p.hp > 0));
      if (!hasAlive) {
        showToast('队伍体力耗尽啦，先打开治疗仪恢复体力再来挑战吧！');
        setActiveModal({ kind: 'heal_machine' });
        return false;
      }
      setActiveModal(null);
      setDialogue(null);
      const m = MAPS.battle_center;
      const config: BattleConfig = {
        mode: payload.mode,
        title: payload.title,
        bgImage: arena(m),
        terrain: m.terrain,
        weather: m.weather,
        enemyTeam: payload.enemyTeam,
        playerOverrideTeam: payload.playerOverrideTeam,
        enemyTrainerName: payload.enemyTrainerName,
        enemyNpcKey: payload.enemyNpcKey,
        canCatch: false,
        canEscape: false,
        forbidItemsAndRun: true,
        rewardPearls: payload.rewardPearls,
        rewardStamps: payload.rewardStamps,
        rewardExpMult: payload.rewardExpMult,
        rewardItems: payload.rewardItems,
        hologramEnemy: payload.hologramEnemy,
      };
      setBattle({
        config,
        centerMeta: payload.meta,
      });
      return true;
    },
    [showToast],
  );

  // V3 Activities Hub battle launchers (#339 美草鹿传说 / 绝版精灵气象馆 / 幻梦空间)
  const handleStartLegendBattle = useCallback(
    (opts: { speciesId: string; level: number; weakened: boolean; weather: WeatherType }) => {
      const cur = saveRef.current;
      if (!cur) return;
      if (!cur.party.some((p) => p.hp > 0)) {
        showToast('队伍体力耗尽啦，先打开治疗仪休息一下再来挑战传说精灵！');
        setActiveModal({ kind: 'heal_machine' });
        return;
      }
      const sp = getSpecies(opts.speciesId);
      const boss = createSpriteInstance(opts.speciesId, opts.level, {
        crownTarget: opts.weakened ? 3 : 5,
        nature: sp.recommendedNature ?? '温和',
      });
      if (opts.weakened) {
        const fullHp = calcStats(boss).hp;
        boss.hp = Math.max(1, Math.round(fullHp * 0.72));
      }
      const config: BattleConfig = {
        mode: 'legend',
        title: opts.weakened
          ? `传说挑战 · ${sp.name}（已削弱）`
          : `传说挑战 · ${sp.name}`,
        enemyTrainerName: sp.name,
        enemyTeam: [boss],
        terrain: MAPS.shenshou.terrain,
        weather: opts.weather,
        bgImage: MAPS.shenshou.bgImage,
        canCatch: false,
        canEscape: true,
        forbidItemsAndRun: false,
        hideItems: true,
        isLegendChallenge: true,
        rewardPearls: 5000,
        rewardStamps: 2,
        introLine: opts.weakened
          ? `【${sp.name}】的力量已被邮票祝福削弱！12 回合内且阵亡 ≤ 4 只即可斩获 S 级评价！`
          : `【${sp.name}】散发着耀眼的传说光辉！禁用道具，冲击 S 级评价迎回伙伴！`,
      };
      setActiveModal(null);
      setDialogue(null);
      setBattle({
        config,
        bossSpeciesId: opts.speciesId,
        v3Activity: { kind: 'legend', speciesId: opts.speciesId, weakened: opts.weakened },
      });
    },
    [showToast],
  );

  const handleStartWeatherBattle = useCallback(
    (opts: { speciesId: string; level: number; weather: WeatherType }) => {
      const cur = saveRef.current;
      if (!cur) return;
      if (!cur.party.some((p) => p.hp > 0)) {
        showToast('先恢复全队体力再来气象馆试炼吧！');
        setActiveModal({ kind: 'heal_machine' });
        return;
      }
      const sp = getSpecies(opts.speciesId);
      const enemy = createSpriteInstance(opts.speciesId, opts.level, {
        crownTarget: 4,
        nature: sp.recommendedNature ?? '平常',
      });
      const config: BattleConfig = {
        mode: 'boss',
        title: `气象馆试炼 · ${sp.name}`,
        enemyTrainerName: sp.name,
        enemyTeam: [enemy],
        terrain: MAPS.route15.terrain,
        weather: opts.weather,
        bgImage: MAPS.route15.bgImage,
        canCatch: false,
        canEscape: true,
        rewardPearls: 2600,
        rewardStamps: 1,
        introLine: `气象馆天气切换完毕！击败【${sp.name}】累积 3 / 6 / 9 胜即可迎回绝版精灵！`,
      };
      setActiveModal(null);
      setDialogue(null);
      setBattle({
        config,
        v3Activity: { kind: 'weather', speciesId: opts.speciesId, weather: opts.weather },
      });
    },
    [showToast],
  );

  const handleStartDreamBattle = useCallback(
    (opts: { speciesId: string; level: number; weakenRatio: number; classic?: boolean }) => {
      const cur = saveRef.current;
      if (!cur || !canEnterCapture()) return;
      if (!cur.party.some((p) => p.hp > 0)) {
        showToast('先用治疗仪恢复伙伴体力再进入幻梦空间吧！');
        setActiveModal({ kind: 'heal_machine' });
        return;
      }
      const sp = getSpecies(opts.speciesId);
      const isShiny = Math.random() < 0.08;
      const enemy = createSpriteInstance(opts.speciesId, opts.level, {
        crownTarget: isShiny ? 5 : Math.random() < 0.3 ? 4 : undefined,
        isShiny,
      });
      const maxHp = calcStats(enemy).hp;
      enemy.hp = Math.max(1, Math.round(maxHp * Math.max(0.05, Math.min(1, opts.weakenRatio))));
      const config: BattleConfig = {
        mode: 'wild',
        title: `${opts.classic ? '怀旧幻梦试炼' : '幻梦空间'} · ${isShiny ? `闪光·${sp.name}` : sp.name}`,
        enemyTeam: [enemy],
        terrain: MAPS.manor.terrain,
        weather: 'moon',
        bgImage: MAPS.manor.bgImage,
        canCatch: true,
        canEscape: true,
        rewardPearls: 1500,
        introLine: `幻梦空间里的【${sp.name}】已经处于虚弱状态，直接投掷精灵球试试吧！`,
      };
      setActiveModal(null);
      setDialogue(null);
      setBattle({
        config,
        v3Activity: { kind: 'dream', speciesId: opts.speciesId },
      });
    },
    [canEnterCapture, showToast],
  );

  const handleStartKingRoadBattle = useCallback(
    (stageIndex: number) => {
      if (battleRef.current || sessionLockRef.current) return;
      const cur = saveRef.current;
      if (!cur) return;
      if (!cur.party.some((p) => p.hp > 0)) {
        showToast('队伍体力耗尽啦，先打开治疗仪恢复体力再来挑战精灵王之路吧！');
        setActiveModal({ kind: 'heal_machine' });
        return;
      }
      const clamped = Math.max(0, Math.min(3, Math.floor(stageIndex)));
      const stageSpecs: ReadonlyArray<{
        label: string;
        trainer: string;
        level: number;
        species: readonly string[];
        pearls: number;
        stamps: number;
        isFinal: boolean;
      }> = [
        {
          label: '12 强淘汰赛',
          trainer: '精英训练师 · 晨风',
          level: 36,
          species: ['huoyantu', 'shuiyuehu'],
          pearls: 15000,
          stamps: 2,
          isFinal: false,
        },
        {
          label: '6 强精英赛',
          trainer: '精英训练师 · 星岚',
          level: 44,
          species: ['chongfenglu', 'dukuoyu', 'dianmiemie'],
          pearls: 25000,
          stamps: 2,
          isFinal: false,
        },
        {
          label: '巅峰半决赛',
          trainer: '精灵王候补 · 凌霄',
          level: 52,
          species: ['huobaotu', 'liebowang', 'feifeitouling'],
          pearls: 45000,
          stamps: 3,
          isFinal: false,
        },
        {
          label: '30万珍珠总决赛',
          trainer: '卫冕精灵王 · 罗克',
          level: 60,
          species: ['huaguanlu', 'cilijuxie', 'yagusi'],
          pearls: 300000,
          stamps: 8,
          isFinal: true,
        },
      ];
      const spec = stageSpecs[clamped] ?? stageSpecs[0];
      const stagePearls = calcKingWarRewardPearls(clamped, cur.stats.kingWarTitles);
      const leadLv = cur.party[0]?.level ?? 30;
      const scaledLv = Math.max(20, Math.min(spec.level, Math.max(spec.level - 8, leadLv + 2)));
      const enemyTeam = spec.species.map((sid) => {
        const sp = getSpecies(sid);
        return createSpriteInstance(sid, scaledLv, {
          crownTarget: spec.isFinal ? 5 : 4,
          nature: sp.recommendedNature ?? '平常',
        });
      });
      const m = MAPS.battle_center;
      const config: BattleConfig = {
        mode: 'trainer',
        title: `精灵王之路 · ${spec.label}`,
        enemyTrainerName: spec.trainer,
        enemyNpcKey: 'rock',
        enemyTeam,
        terrain: m.terrain,
        weather: m.weather,
        bgImage: arena(m),
        canCatch: false,
        canEscape: false,
        forbidItemsAndRun: true,
        rewardPearls: stagePearls,
        rewardStamps: spec.stamps,
        rewardExpMult: 1.5,
        introLine: `欢迎踏上精灵王之路「${spec.label}」！战胜强敌即可赢取 ${stagePearls.toLocaleString()} 珍珠与荣耀晋级！`,
      };
      setActiveModal(null);
      setDialogue(null);
      setBattle({
        config,
        centerMeta: {
          subMode: 'king',
          nextKingRound: spec.isFinal ? 0 : clamped + 1,
          isKingFinal: spec.isFinal,
        },
      });
    },
    [showToast],
  );

  // Battle finish handler — pure state computation, ALL side effects outside setSave!
  // Also fixes V2 bug: never unconditionally blasts levelUp SFX on battle exit.
  const handleBattleFinish = useCallback(
    (result: BattleResult, confirmCapture = false) => {
      const wrap = battle;
      if (!wrap || battleRef.current !== wrap || sessionLockRef.current || captures.current.has(wrap)) return;
      if (confirmCapture && (!authUserRef.current || !result.caughtSprite || saveSync.isFrozen() || saveSync.hasConflict())) return;

      const prev = saveRef.current;
      if (!prev) return;
      const hydratedPrev = ensureV3State(prev);

      const won = result.outcome === 'win' || result.outcome === 'caught';
      const usedOverride = Boolean(wrap.config.playerOverrideTeam);
      const prevStep = computeTutorialStep(hydratedPrev);
      if (result.outcome === 'caught' && !confirmCapture) {
        trackEvent('battle_catch', {
          mapId: hydratedPrev.mapId,
          tutorialStep: prevStep,
          meta: { mode: wrap.config.mode },
        });
      } else if (result.outcome === 'win') {
        trackEvent('battle_win', {
          mapId: hydratedPrev.mapId,
          tutorialStep: prevStep,
          meta: { mode: wrap.config.mode },
        });
      } else if (result.outcome === 'lose') {
        trackEvent('battle_defeat', {
          mapId: hydratedPrev.mapId,
          tutorialStep: prevStep,
          meta: { mode: wrap.config.mode },
        });
      }
      const todayDateLabel = formatQuwanDate(
        retroDateEgg,
        hydratedPrev.v3.calendarMode ?? 'quwan',
        hydratedPrev.v3.simDayOffset,
      );

      let newBadgeEarned: GymDef | null = null;
      let extraToast = '';
      let unlockMsg = '';
      let completedWarmup = false;
      let nextTianjiMatch: TianjiMatchState | null | undefined;
      let pendingPickup: V3PickupToastPayload | null = null;
      let playBadgeSfx = false;
      let overrideLeveledUp = false;

      const nextItems = { ...hydratedPrev.items };
      for (const [k, used] of Object.entries(result.consumedItems)) {
        nextItems[k] = Math.max(0, (nextItems[k] ?? 0) - used);
      }
      const withRewards = addItemsToInventory(nextItems, result.earnedItems);

      const nextParty = usedOverride
        ? hydratedPrev.party.map((p) => ({ ...p }))
        : result.updatedParty.map((p) => ({ ...p }));
      const nextStorage = hydratedPrev.storage.map((p) => ({ ...p }));

      if (usedOverride && won && result.earnedExp > 0) {
        const share = Math.max(10, Math.round(result.earnedExp / Math.max(1, Math.min(3, nextParty.length))));
        for (let i = 0; i < Math.min(3, nextParty.length); i++) {
          const lvBefore = nextParty[i].level;
          addExp(nextParty[i], share);
          if (nextParty[i].level > lvBefore) overrideLeveledUp = true;
        }
      }

      // Warm kid-friendly recovery on defeat, Xiaowu warmup, or opt-in post-battle auto-heal!
      if (
        shouldAutoHealAfterBattle({
          enabled: autoHealAfterBattleRef.current,
          outcome: result.outcome,
          tutorialMode: wrap.tutorialMode,
          centerSubMode:
            typeof wrap.centerMeta?.subMode === 'string' ? wrap.centerMeta.subMode : undefined,
        })
      ) {
        healParty(nextParty, COSTUMES_BY_ID[hydratedPrev.equippedCostumeId]?.bonus);
      }

      let nextSeen = [...hydratedPrev.seenSpecies];
      let nextCaught = [...hydratedPrev.caughtSpecies];
      for (const e of wrap.config.enemyTeam) {
        nextSeen = addUnique(nextSeen, e.speciesId);
      }
      for (const p of nextParty) {
        nextSeen = addUnique(nextSeen, p.speciesId);
        nextCaught = addUnique(nextCaught, p.speciesId);
      }

      if (result.caughtSprite) {
        const mapLabel =
          wrap.v3Activity?.kind === 'dream' ? '幻梦空间' : MAPS[hydratedPrev.mapId].name;
        const caught: SpriteInstance = {
          ...result.caughtSprite,
          caughtMap: mapLabel,
          caughtDate: todayDateLabel,
        };
        const spName = getSpecies(caught.speciesId).name;
        const displayName = caught.isShiny ? `闪光·${spName}` : spName;
        const dest: 'bag' | 'warehouse' = nextParty.length < MAX_PARTY_SIZE ? 'bag' : 'warehouse';
        if (dest === 'bag') {
          nextParty.push(caught);
          extraToast = `收服成功！【${displayName}】已加入随身队伍！`;
        } else {
          nextStorage.push(caught);
          extraToast = `队伍已满 6 只，【${displayName}】已安全送入精灵仓库！`;
        }
        nextSeen = addUnique(nextSeen, caught.speciesId);
        nextCaught = addUnique(nextCaught, caught.speciesId);
        pendingPickup = {
          itemName: displayName,
          destination: dest,
          iconSrc: getSpriteAssetPath(caught.speciesId, Boolean(caught.isShiny)),
          message:
            dest === 'warehouse'
              ? `收服成功！已送入精灵仓库`
              : `收服成功！已加入随身队伍`,
        };
      }

      const nextBadges = [...hydratedPrev.badges];
      if (won && wrap.gym && !nextBadges.includes(wrap.gym.badgeId)) {
        nextBadges.push(wrap.gym.badgeId);
        newBadgeEarned = wrap.gym;
      }

      const nextStats = {
        ...hydratedPrev.stats,
        battlesWon: hydratedPrev.stats.battlesWon + (won ? 1 : 0),
        wildCaught: hydratedPrev.stats.wildCaught + (result.caughtSprite ? 1 : 0),
        bossesDefeated:
          won && wrap.bossSpeciesId && !hydratedPrev.stats.bossesDefeated.includes(wrap.bossSpeciesId)
            ? [...hydratedPrev.stats.bossesDefeated, wrap.bossSpeciesId]
            : hydratedPrev.stats.bossesDefeated,
      };

      const nextFlags: SaveSlot['flags'] = { ...hydratedPrev.flags };

      // FTUE Step Milestones
      if (wrap.tutorialMode === 'xiaowu' && won && !nextFlags.xiaowuWarmupDone) {
        nextFlags.xiaowuWarmupDone = true;
        nextFlags.tutorialStep = Math.max(Number(nextFlags.tutorialStep ?? 0), 1);
        completedWarmup = true;
        unlockMsg = '热身大胜！即将前往 11 号公路体验【精灵捕捉】！';
      }
      if (result.caughtSprite && prevStep < 2) {
        nextFlags.tutorialStep = Math.max(Number(nextFlags.tutorialStep ?? 0), 1);
        if (hydratedPrev.stats.wildCaught === 0) {
          unlockMsg = '首次收服成功！解锁【精灵背包】与【精灵图鉴】！';
        }
      }
      if (newBadgeEarned) {
        if (newBadgeEarned.badgeId === 'badge_victory') {
          nextFlags.tutorialStep = Math.max(Number(nextFlags.tutorialStep ?? 0), 3);
          unlockMsg = '解锁【世界地图罗盘】【我的小屋】【时尚制衣间】！';
        } else if (newBadgeEarned.badgeId === 'badge_flame') {
          nextFlags.tutorialStep = Math.max(Number(nextFlags.tutorialStep ?? 0), 4);
          unlockMsg = '解锁【对战中心】【精灵庄园】【天赋与性格】！';
        } else if (newBadgeEarned.badgeId === 'badge_forest') {
          nextFlags.tutorialStep = Math.max(Number(nextFlags.tutorialStep ?? 0), 5);
          unlockMsg = '解锁【六芒星护符盘】【精灵孵蛋室】！';
        } else if (newBadgeEarned.badgeId === 'badge_steel') {
          nextFlags.tutorialStep = Math.max(Number(nextFlags.tutorialStep ?? 0), 6);
          unlockMsg = '全功能开启！解锁【主宠超进化晶核觉醒】！';
        } else if (isIsland(newBadgeEarned.mapId)) {
          unlockMsg = newBadgeEarned.order===12 ? '十二馆点亮，环岛巡礼完成！' : '新路开放，全队攻击与特攻提升了！';
        }
      }

      // Battle Center multi-round state updates (pure computation!)
      const meta = wrap.centerMeta;
      if (meta && typeof meta.subMode === 'string') {
        if (meta.subMode === 'brawl' && won && nextParty[0]) {
          const evStat = (meta.evStat as StatKey) || 'atk';
          const evAmt = Number(meta.evReward ?? 9);
          applyEv(nextParty[0], evStat, evAmt);
          extraToast = `精灵大乱斗胜利！${getSpecies(nextParty[0].speciesId).name} 努力值 +${evAmt}！`;
        } else if (meta.subMode === 'tower' && won) {
          const nextFloor = Number(meta.nextFloor ?? 1);
          const curFloor = Number(meta.towerFloor ?? 1);
          nextFlags.towerFloor = nextFloor;
          nextFlags.v2DreamTowerFloor = nextFloor;
          nextStats.towerBestFloor = Math.max(nextStats.towerBestFloor, curFloor);
          extraToast = meta.clearsTower
            ? '恭喜登顶梦幻之塔第 7 层！丰厚奖励已放入背包！'
            : `突破梦幻之塔第 ${curFloor} 层，晋级第 ${nextFloor} 层！`;
        } else if (meta.subMode === 'king' && won) {
          const nextRound = Number(meta.nextKingRound ?? 0);
          nextFlags.kingRound = nextRound;
          nextFlags.v2KingRound = nextRound;
          if (meta.isKingFinal) {
            nextStats.kingWarTitles += 1;
            nextFlags.v2KingTitles = nextStats.kingWarTitles;
            nextFlags.kingCrownHonor = true;
            extraToast = '加冕「王者之战」总冠军！300,000 珍珠已入账！';
          } else {
            extraToast = '王者之战晋级成功！下一轮挑战已开启！';
          }
        } else if (meta.subMode === 'tianji') {
          const tm = meta.tianjiMatch as TianjiMatchState | undefined;
          const rIdx = Number(meta.roundIndex ?? 0);
          if (tm) {
            const results = [...tm.results];
            results[rIdx] = won ? 'win' : 'lose';
            const playerWins = results.filter((r) => r === 'win').length;
            const enemyWins = results.filter((r) => r === 'lose').length;
            nextTianjiMatch = { ...tm, results, round: rIdx + 1, playerWins, enemyWins };
            if (playerWins >= 2 && rIdx >= 1) {
              nextStats.tianjiCleared += 1;
              extraToast = `田忌赛马 ${playerWins}:${enemyWins} 胜出！马克赠予邮票与甜甜圈！`;
            }
          } else if (won) {
            nextStats.tianjiCleared += 1;
            extraToast = '田忌赛马策略获胜！马克赠予丰厚奖励与声望！';
          }
        }
      }

      // V3 extensions: Gym rank (3A > 2A > A), Legend pity & S-rank #339 美草鹿, Weather Hall milestones
      let nextV3 = { ...hydratedPrev.v3 };
      let honorDelta = 0;
      let grantedLegendPet = false;
      const newMails: MailMessage[] = [];
      const pendingMilestoneMails: Array<{
        refKey: MilestoneMailRefKey;
        title?: string;
        body?: string;
      }> = [];
      const isLoggedInUser = Boolean(authUserRef.current);

      if (won && wrap.gym) {
        const turns = result.turns ?? result.turnsPlayed;
        const deaths = result.playerDeaths ?? 0;
        const rank: GymRank = result.gymRank ?? evaluateGymRank(turns, deaths);
        const oldRank = nextV3.gymRanks[wrap.gym.id];
        if (!oldRank || GYM_RANK_ORDER[rank] > GYM_RANK_ORDER[oldRank]) {
          nextV3 = {
            ...nextV3,
            gymRanks: { ...nextV3.gymRanks, [wrap.gym.id]: rank },
          };
        }
        honorDelta += 40;
        if (!newBadgeEarned && !extraToast) {
          extraToast = `道馆切磋胜利！评级【${rank}】· 荣誉 VIP 积分 +40！`;
        }
      }

      if (won && wrap.v3Activity?.kind === 'legend') {
        const spId = wrap.v3Activity.speciesId;
        const spDef = getSpecies(spId);
        const turns = result.turns ?? result.turnsPlayed;
        const deaths = result.playerDeaths ?? 0;
        const lRank = result.legendRank ?? evaluateLegendRank(turns, deaths);
        const prevPity = nextV3.legendPity[spId] ?? { attempts: 0, clearedS: false, claimed: false };

        if (lRank === 'S') {
          const isShiny = Math.random() < 0.05;
          const displayName = isShiny ? `闪光·${spDef.name}` : spDef.name;
          const rewardPet = createSpriteInstance(spId, 36, {
            crownTarget: isShiny ? 5 : 4,
            isShiny,
            nature: spDef.recommendedNature ?? '温和',
            caughtMap: '传说挑战 · S 级首胜',
            caughtDate: todayDateLabel,
          });
          const dest: 'bag' | 'warehouse' = nextParty.length < MAX_PARTY_SIZE ? 'bag' : 'warehouse';
          if (dest === 'bag') nextParty.push(rewardPet);
          else nextStorage.push(rewardPet);
          nextSeen = addUnique(nextSeen, spId);
          nextCaught = addUnique(nextCaught, spId);
          grantedLegendPet = true;
          playBadgeSfx = true;
          honorDelta += 60;

          nextV3 = {
            ...nextV3,
            legendPity: {
              ...nextV3.legendPity,
              [spId]: {
                attempts: Math.min(20, prevPity.attempts + 1),
                clearedS: true,
                claimed: true,
              },
            },
          };

          const legendMailTitle = isShiny
            ? `新消息：五品异色【${spDef.name}】降临！`
            : `新消息：S 级评价迎回【${spDef.name}】！`;
          const legendMailBody = `恭喜你在传说挑战中斩获 S 级评价（${turns} 回合 / 阵亡 ${deaths} 只）！#339【${displayName}】已被你的实力打动，送入${dest === 'warehouse' ? '精灵仓库' : '随身队伍'}。附赠 3,000 珍珠贺礼！`;
          if (isLoggedInUser && spId === 'meicaolu') {
            pendingMilestoneMails.push({
              refKey: 'legend_clear_meicaolu',
              title: legendMailTitle,
              body: legendMailBody,
            });
          } else {
            newMails.push({
              id: `mail_legend_${spId}_${Date.now()}`,
              title: legendMailTitle,
              date: todayDateLabel,
              body: legendMailBody,
              read: false,
              itemIcon: getSpriteAssetPath(spId, isShiny),
              rewardPearls: 3000,
              rewardClaimed: false,
            });
          }

          pendingPickup = {
            itemName: displayName,
            destination: dest,
            iconSrc: getSpriteAssetPath(spId, isShiny),
            message: `S 级传说首胜！已送入${dest === 'warehouse' ? '精灵仓库' : '随身队伍'}`,
          };
          unlockMsg = `S 级传说通关！获得 #339【${displayName}】！`;
          extraToast = `传说挑战 S 级评价！【${displayName}】已加入并发送新消息到邮箱！`;
        } else {
          const nextAttempts = Math.min(20, prevPity.attempts + 1);
          honorDelta += 20;
          nextV3 = {
            ...nextV3,
            legendPity: {
              ...nextV3.legendPity,
              [spId]: {
                ...prevPity,
                attempts: nextAttempts,
              },
            },
          };
          extraToast = `传说挑战获评【${lRank}】级！幸运蓄力 ${nextAttempts}/20（S 级或满 20 次必得${spDef.name}）`;
        }
      }

      if (won && wrap.v3Activity?.kind === 'weather') {
        const nextWins = nextV3.weatherHall.wins + 1;
        honorDelta += 25;
        nextV3 = {
          ...nextV3,
          weatherHall: {
            ...nextV3.weatherHall,
            wins: nextWins,
          },
        };
        if (nextWins === 3 || nextWins === 6 || nextWins === 9) {
          playBadgeSfx = true;
          const bonusPearls = nextWins * 1000;
          if (isLoggedInUser) {
            pendingMilestoneMails.push({
              refKey: `weather_wins_${nextWins}` as MilestoneMailRefKey,
            });
          } else {
            newMails.push({
              id: `mail_weather_${nextWins}_${Date.now()}`,
              title: `新消息：气象馆达成 ${nextWins} 胜里程碑！`,
              date: todayDateLabel,
              body: `太厉害啦！你在绝版精灵气象馆已累计获胜 ${nextWins} 场！快前往「活动大厅 → 气象馆」领取阶段好礼，这里先送上 ${bonusPearls.toLocaleString()} 珍珠贺礼！`,
              read: false,
              rewardPearls: bonusPearls,
              rewardClaimed: false,
            });
          }
          pendingPickup = {
            itemId: 'donut_mid',
            itemName: `气象馆 ${nextWins} 胜里程碑`,
            destination: 'bag',
            message: `新消息已送达邮箱 · 可领气象馆好礼！`,
          };
          extraToast = `气象馆达成 ${nextWins} 胜里程碑！贺礼邮件已寄往邮箱！`;
        } else {
          extraToast = `气象馆试炼胜利！累计胜场 ${nextWins} / 9！`;
        }
      }

      if (won && wrap.v3Activity?.kind === 'dream') {
        honorDelta += 15;
        if (!result.caughtSprite && !extraToast) {
          extraToast = '幻梦空间对战胜利！下次记得趁虚弱直接投掷精灵球哦！';
        }
      }

      if (newMails.length > 0) {
        nextV3 = {
          ...nextV3,
          mailbox: [...newMails, ...nextV3.mailbox].slice(0, 40),
        };
      }

      let updated: SaveSlot = {
        ...hydratedPrev,
        pearls: hydratedPrev.pearls + result.earnedPearls,
        stamps: hydratedPrev.stamps + result.earnedStamps,
        reputation: hydratedPrev.reputation + (won ? 15 : 0),
        party: nextParty,
        storage: nextStorage,
        items: withRewards,
        seenSpecies: nextSeen,
        caughtSpecies: nextCaught,
        badges: nextBadges,
        stats: nextStats,
        flags: nextFlags,
        v3: nextV3,
        updatedAt: new Date().toISOString(),
      };

      let vipLeveledTo: number | null = null;
      const actDay = canonicalActivityDayRef.current;
      if (won) {
        const resBattle = recordDailyTask(updated, 'act_battle', actDay);
        updated = resBattle.save;
        if (resBattle.honorLeveledUp) vipLeveledTo = resBattle.save.v3.honorVip.level;
      }
      if (result.caughtSprite || grantedLegendPet) {
        const resCatch = recordDailyTask(updated, 'act_catch', actDay);
        updated = resCatch.save;
        if (resCatch.honorLeveledUp) vipLeveledTo = resCatch.save.v3.honorVip.level;
      }
      if (honorDelta > 0) {
        const resHonor = grantHonorPoints(updated, honorDelta);
        updated = resHonor.save;
        if (resHonor.leveledUp) vipLeveledTo = resHonor.newLevel;
      }

      // Store the battle marker with the team, even if the player refreshes on the
      // result card. Episode completion and rewards still belong to the story player.
      const storyWin = won ? wrap.storyBattle : undefined;
      if (storyWin) {
        const { feature, episodeId, hookId } = storyWin;
        const progress = feature.readSlotStory(updated);
        if (!feature.isStoryBattleWon(progress, episodeId, hookId)) {
          updated = feature.writeSlotStory(updated,
            feature.markStoryBattleWon(progress, episodeId, hookId, updated.updatedAt));
        }
      }

      // The catch, ball use, first quest and rewards belong to the same save.
      // Nothing about this transaction depends on dismissing a card or a line of dialogue.
      const quest = MAIN_QUESTS[updated.questIndex];
      const firstQuest = result.caughtSprite && quest?.id === 'q1_depart' &&
        quest.condition.type === 'catch_count' && updated.caughtSpecies.length >= quest.condition.count &&
        !updated.completedQuests.includes(quest.id) ? quest : null;
      if (firstQuest) updated = grantQuestRewards(updated, firstQuest).save;

      saveRef.current = updated;
      setSave(updated);
      putMemorySlot(updated);
      const account = authUserRef.current?.id;
      const epoch = slotEntryEpochRef.current;
      const sameCharacter = () => !sessionLockRef.current && slotEntryEpochRef.current === epoch &&
        authUserRef.current?.id === account && saveRef.current?.createdAt === updated.createdAt &&
        saveRef.current?.slotIndex === updated.slotIndex;
      let closed = false;
      const canFinish = () => !closed && battleRef.current === wrap && sameCharacter() && !saveSync.hasConflict();
      const dismiss = (pendingEvolutions = result.pendingEvolveUids) => {
        if (!canFinish()) return;
        closed = true;
        if (won && wrap.nextDuel) {
          setBattle({config:wrap.nextDuel});
          return;
        }
        setBattle(null);

        if (pendingMilestoneMails.length > 0 && authUserRef.current && !sessionLockRef.current) {
          void Promise.allSettled(
            pendingMilestoneMails.map((m) =>
              deliverMilestoneMail(m.refKey, {
                ...(m.title ? { title: m.title } : {}),
                ...(m.body ? { body: m.body } : {}),
              }),
            ),
          )
            .then(() => refreshServerMails())
            .catch(() => {});
        }

        if (nextTianjiMatch !== undefined) {
          setTianjiMatch(nextTianjiMatch);
        }

        // Play levelUp ONLY for override battles where BattleStage didn't level the real party
        // (fixes V2 bug where levelUp always blasted unconditionally on battle exit!).
        if (won && usedOverride && overrideLeveledUp) {
          audio.playSfx('levelUp');
        }
        if (playBadgeSfx) {
          audio.playSfx('badge');
        }

        if (!pendingPickup && won && result.earnedItems.length > 0) {
          const firstDrop = result.earnedItems[0];
          pendingPickup = {
            itemId: firstDrop.itemId,
            itemName: ITEMS[firstDrop.itemId]?.name ?? firstDrop.itemId,
            count: firstDrop.count,
            destination: 'bag',
          };
        }

        if (pendingPickup) {
          showPickupToast(pendingPickup, 2600);
        } else if (result.earnedPearls > 0 || result.earnedStamps > 0) {
          showLootToast(
            `${result.earnedPearls > 0 ? `+${result.earnedPearls.toLocaleString()} 珍珠` : ''}${result.earnedStamps > 0 ? ` · +${result.earnedStamps} 邮票` : ''} 已放入背包！`,
            'bag',
            3200,
          );
        }

        if (unlockMsg) {
          showUnlockBanner(unlockMsg, 3200);
        } else if (vipLeveledTo !== null) {
          showUnlockBanner(`荣誉特权晋升至 VIP ${vipLeveledTo}！`, 3000);
        }

        if (won && doubleGrowthActiveRef.current && result.earnedExp > 0) {
          const dgNote = `双倍成长祝福生效（战斗经验 ×2，共 +${result.earnedExp.toLocaleString()} EXP）！`;
          extraToast = extraToast ? `${extraToast} · ${dgNote}` : dgNote;
        }

        if (extraToast) {
          showToast(extraToast, 3600);
        } else if (result.outcome === 'lose') {
          showToast('伙伴们已经免费休整完毕，整装再战吧！', 3000);
        } else if (result.outcome === 'escape') {
          showToast('顺利撤离战斗。', 1700);
        }

        window.setTimeout(() => {
          if (!sameCharacter() || battleRef.current) return;
          if (completedWarmup) {
            setDialogue({
              lines: [
                {
                  speaker: '小武',
                  speakerTitle: '邻居好友',
                  npcKey: 'xiaowu',
                  text: '哇，居然真的输给你了！我已经帮你的伙伴回满体力啦！',
                  mood: 'happy',
                },
                {
                  speaker: '小武',
                  speakerTitle: '邻居好友',
                  npcKey: 'xiaowu',
                  text: '快踩右下角的传送阵走出小屋，去 11 号公路收服你的第一只野生精灵吧！',
                },
              ],
              onDone: () => checkAutoQuest(updated),
            });
          } else if (newBadgeEarned) {
            const g = newBadgeEarned;
            audio.playSfx('badge');
            setDialogue({
              lines: g.victoryLines,
              onDone: () => {
                showToast(`获得【${g.badgeName}】！已挂上小屋勋章墙！`, 3800);
                checkAutoQuest(updated);
              },
            });
          } else if (firstQuest) {
            completeQuestStep(firstQuest, 'granted');
          } else {
            checkAutoQuest(updated);
          }

          if (pendingEvolutions.length > 0 && !usedOverride) {
            setEvolvePromptUid(pendingEvolutions[0]);
          }
        }, 120);

        if (wrap.centerMeta && typeof wrap.centerMeta.subMode === 'string') {
          const sub = wrap.centerMeta.subMode as BattleCenterMode;
          if (sub === 'tianji' || sub === 'tower' || sub === 'king') {
            window.setTimeout(() => {
              if (sameCharacter() && !battleRef.current) setActiveModal({ kind: 'battle_center', mode: sub });
            }, 240);
          }
        }

        if (wrap.storyBattle) {
          const { episodeId } = wrap.storyBattle;
          if (won) {
            setActiveModal({ kind: 'story', episodeId, initialPhase: 'post_battle' });
          } else {
            window.setTimeout(() => {
              if (!sameCharacter() || battleRef.current) return;
              setActiveModal({
                kind: 'story',
                episodeId,
                initialPhase: 'battle',
              });
            }, 260);
          }
        }
      };

      if (!confirmCapture) {
        void flushSaveNow(updated);
        dismiss();
        return;
      }

      const uid = result.caughtSprite!.uid;
      const hasCapture = (slot: SaveSlot) => slot.createdAt === updated.createdAt &&
        slot.stats.wildCaught >= updated.stats.wildCaught &&
        (slot.party.some(p => p.uid === uid) || slot.storage.some(p => p.uid === uid)) &&
        (!firstQuest || slot.completedQuests.includes(firstQuest.id)) &&
        (!storyWin || storyWin.feature.isStoryBattleWon(
          storyWin.feature.readSlotStory(slot), storyWin.episodeId, storyWin.hookId,
        ));
      return saveSync.confirmCheckpoint(updated, hasCapture).then(ok => {
        if (!sameCharacter() || battleRef.current !== wrap || saveSync.hasConflict() || saveSync.isFrozen()) return;
        if (!ok || !saveRef.current || !hasCapture(saveRef.current)) {
          triggerSessionLock('unconfirmed', '收服还没确认，请重新选择训练师查看进度。');
          return;
        }
        trackEvent('battle_catch', {
          mapId: updated.mapId, tutorialStep: prevStep, meta: { mode: wrap.config.mode },
        });
        const updatePet: CaptureReceipt['updatePet'] = (petUid, change) => {
          if (!canFinish()) return;
          updateSave(prev => {
            const index = prev.party.findIndex(pet => pet.uid === petUid);
            if (index < 0) return prev;
            const party = [...prev.party];
            const pet = structuredClone(party[index]);
            change(pet);
            party[index] = pet;
            return {
              ...prev, party,
              seenSpecies: addUnique(prev.seenSpecies, pet.speciesId),
              caughtSpecies: addUnique(prev.caughtSpecies, pet.speciesId),
            };
          });
          void flushSaveNow();
        };
        return {
          dismiss, updatePet,
          destination: updated.party.some(pet => pet.uid === uid) ? 'party' : 'storage',
        } satisfies CaptureReceipt;
      });
    },
    [
      battle,
      retroDateEgg,
      showToast,
      showLootToast,
      showPickupToast,
      showUnlockBanner,
      checkAutoQuest,
      completeQuestStep,
      saveSync,
      flushSaveNow,
      putMemorySlot,
      updateSave,
      triggerSessionLock,
      refreshServerMails,
    ],
  );

  const confirmBattleCapture = battle?.config.canCatch && authUser && !reviewSandboxActive
    ? (result: BattleResult) => {
        const pending = captures.current.get(battle);
        if (pending) return pending;
        const checkpoint = handleBattleFinish(result, true) ?? Promise.resolve(undefined);
        captures.current.set(battle, checkpoint);
        return checkpoint;
      }
    : undefined;

  // Trigger Mega Evolution Cinema with TRUE signed stat deltas (zero fake Math.max(1)!)
  const handleRequestMegaEvo = useCallback(
    (inst: SpriteInstance) => {
      const sp = getSpecies(inst.speciesId);
      if (!sp.megaTo) return;
      if (authoritativeAction.enabled) {
        void (async () => {
          const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
            actionPetMegaEvolve({
              slotIndex,
              expectedVersion,
              spriteUid: inst.uid,
            }),
          );
          if (!res) return;
          const r = res.result;
          const toDef = getSpecies(r.toSpeciesId);
          setActiveModal(null);
          audio.playSfx('evolve');
          setMegaCinema({
            uid: r.spriteUid,
            fromSpeciesId: r.fromSpeciesId,
            toSpeciesId: r.toSpeciesId,
            spriteName: inst.nickname || r.toName || toDef.name,
            isShiny: r.isShiny,
            level: inst.level,
            statDelta: r.statDelta,
          });
          showToast(
            r.upgradedToShiny
              ? `超进化觉醒！【${r.fromName}】蜕变为五品异色【${r.toName}】！`
              : `超进化觉醒！【${r.fromName}】成功进化为【${r.toName}】！`,
            3600,
          );
        })();
        return;
      }
      const toDef = getSpecies(sp.megaTo);
      const before = calcStats(inst, activeCostumeBonus);
      const preview = { ...inst };
      evolveSprite(preview, sp.megaTo);
      const after = calcStats(preview, activeCostumeBonus);
      const delta: Stats = {
        hp: after.hp - before.hp,
        atk: after.atk - before.atk,
        def: after.def - before.def,
        spatk: after.spatk - before.spatk,
        spdef: after.spdef - before.spdef,
        spd: after.spd - before.spd,
      };

      updateSave((prev) => {
        const party = prev.party.map((p) => {
          if (p.uid !== inst.uid) return p;
          const copy = { ...p };
          evolveSprite(copy, sp.megaTo!);
          copy.hp = calcStats(copy, COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus).hp;
          return copy;
        });
        return {
          ...prev,
          party,
          seenSpecies: addUnique(prev.seenSpecies, sp.megaTo!),
          caughtSpecies: addUnique(prev.caughtSpecies, sp.megaTo!),
          stats: { ...prev.stats, megaEvolutions: prev.stats.megaEvolutions + 1 },
        };
      });

      setActiveModal(null);
      audio.playSfx('evolve');
      setMegaCinema({
        uid: inst.uid,
        fromSpeciesId: inst.speciesId,
        toSpeciesId: toDef.id,
        spriteName: inst.nickname || toDef.name,
        isShiny: inst.isShiny,
        level: inst.level,
        statDelta: delta,
      });
    },
    [activeCostumeBonus, authoritativeAction, showToast, updateSave],
  );

  // NPC Interaction dispatcher (with deduplicated Shenshou bosses + cancel button + Nicola Ch.8 choice!)
  const handleTalkNpc = useCallback(
    (npc: NpcDef) => {
      const cur = saveRef.current;
      if (!cur) return;
      audio.playSfx('dialogue');

      // Step 0 FTUE: Xiaowu inside home invites first warm-up battle!
      if (cur.mapId === 'home' && npc.npcKey === 'xiaowu' && !cur.flags.xiaowuWarmupDone) {
        triggerBedroomWelcome(cur.playerName, getSpecies(cur.party[0]?.speciesId ?? cur.starterId).name);
        return;
      }

      // 1. Check active main quest on this NPC
      const q = MAIN_QUESTS[cur.questIndex];
      if (q && q.targetNpcId === npc.id) {
        if (q.condition.type === 'talk' && q.condition.npcId === npc.id) {
          setDialogue({
            lines: q.introDialogue,
            onDone: () => completeQuestStep(q),
          });
          return;
        }
        if (q.condition.type === 'choice') {
          const flagName = q.condition.flag;
          setDialogue({
            lines: q.introDialogue,
            onChoice: (ch) => {
              const targetFlag = ch.flag ?? flagName;
              updateSave((prev) => ({
                ...prev,
                items: addItemsToInventory(prev.items, ch.rewardItems),
                flags: {
                  ...prev.flags,
                  [targetFlag]: ch.value,
                  ...(ch.titleReward ? { philosophyTitle: ch.titleReward } : {}),
                },
              }));
              if (ch.titleReward) {
                showToast(`获得专属称号【${ch.titleReward}】！`, 3400);
              }
              if (ch.replyLines && ch.replyLines.length > 0) {
                setDialogue({
                  lines: ch.replyLines,
                  onDone: () => completeQuestStep(q),
                });
              } else {
                setDialogue(null);
                completeQuestStep(q);
              }
            },
          });
          return;
        }
      }

      // 2. Standard NPC actions (each Battle Center coach opens ONLY their single-purpose modal!)
      switch (npc.action) {
        case 'island':
          setActiveModal({kind:'island',mode:'site'});
          return;
        case 'gym': {
          if (isIsland(cur.mapId)) {
            setActiveModal({kind:'island',mode:'site'});
            return;
          }
          const gym = npc.gymId ? GYMS[npc.gymId] : undefined;
          if (!gym) {
            setDialogue({ lines: npc.lines });
            return;
          }
          const already = cur.badges.includes(gym.badgeId);
          const lastIntro = gym.introLines[gym.introLines.length - 1] ?? {
            speaker: gym.leaderName,
            speakerTitle: gym.leaderTitle,
            npcKey: gym.npcKey,
            text: gym.quote,
          };
          const lines: DialogueLine[] = [
            ...gym.introLines.slice(0, Math.max(0, gym.introLines.length - 1)),
            {
              ...lastIntro,
              choices: [
                {
                  label: already
                    ? `再次切磋（推荐 Lv.${gym.recommendedLevel}）`
                    : `发起道馆挑战（推荐 Lv.${gym.recommendedLevel}）`,
                  sublabel: already ? '已获勋章 · 赢取经验与珍珠' : `胜出获得【${gym.badgeName}】`,
                  value: 'fight_gym',
                },
                { label: '先整备队伍', value: 'cancel' },
              ],
            },
          ];
          setDialogue({
            lines,
            onChoice: (ch) => {
              setDialogue(null);
              if (ch.value === 'fight_gym') launchGymBattle(gym);
            },
          });
          return;
        }
        case 'boss_challenge': {
          // Deduplicate bosses AND ALWAYS include a '暂不挑战' exit choice (fixes V1 P0 soft-lock!)
          const catalog: Array<{ id: string; lv: number; sub: string }> = [
            { id: 'xialulu', lv: 50, sub: '天空霸主 · 可压血收服' },
            { id: 'liehunshou', lv: 48, sub: '暗影传说 · 可压血收服' },
            { id: 'huopushou', lv: 48, sub: '烈焰传说 · 可压血收服' },
            { id: 'yitenuosi', lv: 52, sub: '圣光龙兽 · 可压血收服' },
          ];
          const primaryId = npc.bossSpeciesId || 'xialulu';
          const primaryLv = npc.bossLevel || 50;
          const ordered = [
            { id: primaryId, lv: primaryLv, sub: '守护传说 · 胜出赠品质胶囊' },
            ...catalog.filter((c) => c.id !== primaryId),
          ];
          setDialogue({
            lines: [
              {
                speaker: npc.name,
                speakerTitle: npc.title,
                npcKey: npc.npcKey,
                text:
                  npc.lines[0]?.text ??
                  '祭坛上悬浮着四位传说精灵，你可以直接点击它们，或在这里挑选想要挑战的对手。',
                choices: [
                  ...ordered.slice(0, 3).map((b) => ({
                    label: `挑战【${getSpecies(b.id).name}】Lv.${b.lv}`,
                    sublabel: b.sub,
                    value: `boss:${b.id}:${b.lv}`,
                  })),
                  { label: '暂不挑战', sublabel: '稍后再来', value: 'cancel' },
                ],
              },
            ],
            onChoice: (ch) => {
              setDialogue(null);
              const val = ch.value ?? '';
              if (val.startsWith('boss:')) {
                const [, spId, lvStr] = val.split(':');
                launchBossBattle(spId, Number(lvStr) || 48);
              }
            },
          });
          return;
        }
        case 'tianji':
          setActiveModal({ kind: 'battle_center', mode: 'tianji' });
          return;
        case 'brawl':
          setActiveModal({ kind: 'battle_center', mode: 'brawl' });
          return;
        case 'illusion':
          setActiveModal({ kind: 'battle_center', mode: 'illusion' });
          return;
        case 'tower':
          setActiveModal({ kind: 'battle_center', mode: 'tower' });
          return;
        case 'king_war':
          setActiveModal({ kind: 'battle_center', mode: 'king' });
          return;
        case 'quiz':
          setActiveModal({ kind: 'quiz' });
          return;
        case 'shop':
          setActiveModal({ kind: 'shop', tab: 'shop' });
          return;
        case 'stamp_exchange': {
          const firstGift = !cur.flags.billFirstStamp;
          if (firstGift) {
            updateSave((prev) => ({
              ...prev,
              stamps: prev.stamps + 1,
              flags: { ...prev.flags, billFirstStamp: true },
            }));
            showLootToast('比尔赠予 +1 枚欢迎邮票！', 'goal', 3200);
          }
          setDialogue({
            lines: [
              {
                speaker: npc.name,
                speakerTitle: npc.title,
                npcKey: npc.npcKey,
                text: firstGift
                  ? '初次见面！这枚邮票送给你作见面礼，攒够 20 张就能在我这里换神奇的「品质胶囊」哦！'
                  : (npc.lines[0]?.text ?? npc.quote),
                choices: [
                  { label: '打开比尔邮票屋', sublabel: '兑换品质胶囊 / 晶核 / 大师球', value: 'open_stamp' },
                  { label: '下次再来', value: 'close' },
                ],
              },
            ],
            onChoice: (ch) => {
              setDialogue(null);
              if (ch.value === 'open_stamp') setActiveModal({ kind: 'shop', tab: 'stamp' });
            },
          });
          return;
        }
        case 'home_workshop':
          setActiveModal({ kind: 'home', tab: 'wheel' });
          return;
        case 'heal':
          setActiveModal({ kind: 'heal_machine' });
          return;
        case 'museum':
          setActiveModal({ kind: 'museum' });
          return;
        case 'mega_lab': {
          const giftClaimed = Boolean(cur.flags.drzhangMegaGift);
          setDialogue({
            lines: [
              ...npc.lines,
              {
                speaker: npc.name,
                speakerTitle: npc.title,
                npcKey: npc.npcKey,
                text: giftClaimed
                  ? '三阶主宠（花冠鹿 / 火爆兔 / 烈波王）或狒狒头领达到要求后，打开「精灵」即可使用超进化晶核觉醒！'
                  : '看你和伙伴的羁绊这么深，这颗「超进化晶核」送给你！打开「精灵」面板就能见证奇迹！',
                choices: [
                  {
                    label: giftClaimed ? '打开精灵背包' : '收下超进化晶核并打开精灵',
                    value: 'go_mega',
                  },
                  { label: '谢谢博士', value: 'ok' },
                ],
              },
            ],
            onChoice: (ch) => {
              if (!giftClaimed) {
                updateSave((prev) => ({
                  ...prev,
                  items: addItemsToInventory(prev.items, [{ itemId: 'mega_core', count: 1 }]),
                  flags: { ...prev.flags, drzhangMegaGift: true },
                }));
                showLootToast('获得【超进化晶核 ×1】！', 'bag', 3200);
              }
              setDialogue(null);
              if (ch.value === 'go_mega') setActiveModal({ kind: 'party' });
            },
          });
          return;
        }
        default:
          setDialogue({
            lines:
              npc.lines.length > 0
                ? npc.lines
                : [{ speaker: npc.name, speakerTitle: npc.title, npcKey: npc.npcKey, text: npc.quote }],
          });
      }
    },
    [
      triggerBedroomWelcome,
      completeQuestStep,
      launchGymBattle,
      launchBossBattle,
      updateSave,
      showToast,
      showLootToast,
    ],
  );

  // Floating bottom-right GO 剧情 golden arrow
  const handleGoQuest = useCallback(() => {
    const cur = saveRef.current;
    if (!cur) return;
    audio.playSfx('click');

    if (cur.mapId === 'home' && !cur.flags.xiaowuWarmupDone) {
      triggerBedroomWelcome(cur.playerName, getSpecies(cur.party[0]?.speciesId ?? cur.starterId).name);
      return;
    }

    const q = MAIN_QUESTS[cur.questIndex];
    if (!q) {
      showToast('全部主线已通关！去收集全图鉴、冲击王者之战与神兽山吧！', 3200);
      setActiveModal({ kind: 'world_map' });
      return;
    }
    if (cur.mapId !== q.targetMap) {
      travelToMap(q.targetMap);
      return;
    }
    const m = MAPS[cur.mapId];
    if (q.targetNpcId) {
      const target = m.npcs.find((n) => n.id === q.targetNpcId);
      if (target) {
        worldRef.current?.moveTo(target.x, Math.min(m.walkBounds.maxY, target.y + 42));
        handleTalkNpc(target);
        return;
      }
    }
    if (q.condition.type === 'catch_count') {
      const ok = worldRef.current?.triggerFirstWild();
      if (!ok) showToast(`目标：${q.objective}`);
      return;
    }
    if (q.condition.type === 'mega_evolve') {
      setActiveModal({ kind: 'party' });
      showToast('选中三阶主宠或狒狒头领点击「超进化」吧！', 3000);
      return;
    }
    if (q.introDialogue.length > 0) {
      setDialogue({ lines: q.introDialogue });
    } else {
      showToast(`当前目标：${q.objective}`);
    }
  }, [triggerBedroomWelcome, travelToMap, handleTalkNpc, showToast]);

  // Map Easter eggs & Shanbei Healing Machine!
  const handleEasterEgg = useCallback(
    (egg: MapEasterEggDef) => {
      const cur = saveRef.current;
      if (!cur) return;
      if (egg.id === 'egg_sb_heal_machine') {
        setActiveModal({ kind: 'heal_machine' });
        return;
      }
      const already = cur.foundEasterEggs.includes(egg.id);
      audio.playSfx('coin');
      setDialogue({
        lines: [
          {
            speaker: egg.title,
            npcKey: 'narrator',
            text:
              egg.text +
              (already
                ? '（这里已经仔细搜查过啦，没有遗落的宝贝了。）'
                : egg.rewardPearls || egg.rewardStamps
                  ? `（发现奖励：${egg.rewardPearls ? `+${egg.rewardPearls.toLocaleString()} 珍珠` : ''}${egg.rewardStamps ? ` +${egg.rewardStamps} 邮票` : ''}！）`
                  : ''),
          },
        ],
        onDone: () => {
          if (already) return;
          updateSave((prev) => ({
            ...prev,
            pearls: prev.pearls + (egg.rewardPearls ?? 0),
            stamps: prev.stamps + (egg.rewardStamps ?? 0),
            foundEasterEggs: addUnique(prev.foundEasterEggs, egg.id),
          }));
          if (egg.rewardPearls || egg.rewardStamps) {
            showLootToast(
              `${egg.rewardPearls ? `+${egg.rewardPearls.toLocaleString()} 珍珠` : ''}${egg.rewardStamps ? ` · +${egg.rewardStamps} 邮票` : ''} 已放入背包！`,
              'bag',
            );
          }
        },
      });
    },
    [updateSave, showLootToast],
  );

  // Home furniture direct hotspot routing
  const handleHomeShortcut = useCallback(
    (kind: HomeShortcutKind) => {
      audio.playSfx('furnitureBounce');
      if (kind === 'costume') {
        setActiveModal({ kind: 'shop', tab: 'costume' });
      } else if (kind === 'thermo') {
        setActiveModal({ kind: 'home', tab: 'daily' });
      } else {
        setActiveModal({ kind: 'home', tab: kind });
      }
    },
    [],
  );

  // V3 Home furniture feature hotspot routing
  const handleOpenHomeFeature = useCallback((feature: HomeFeatureId) => {
    audio.playSfx('furnitureBounce');
    switch (feature) {
      case 'wheel':
        setActiveModal({ kind: 'home', tab: 'wheel' });
        break;
      case 'hatch':
        setActiveModal({ kind: 'egg_hatchery' });
        break;
      case 'breed':
        setActiveModal({ kind: 'home', tab: 'breed' });
        break;
      case 'costume':
        setActiveModal({ kind: 'shop', tab: 'costume' });
        break;
      case 'iv':
        setActiveModal({ kind: 'home', tab: 'iv' });
        break;
      case 'feast':
        setActiveModal({ kind: 'hunt_3tier', initialKind: 'feast' });
        break;
    }
  }, []);

  // V3 Manor 4 painted hotspots routing
  const handleTriggerManorHotspot = useCallback((hotspotId: ManorHotspotId) => {
    audio.playSfx('click');
    switch (hotspotId) {
      case 'summon_altar':
        setActiveModal({ kind: 'summon_circle' });
        break;
      case 'manor_cook':
        setActiveModal({ kind: 'manor_farm_cook', initialTab: 'cook' });
        break;
      case 'manor_farm':
        setActiveModal({ kind: 'manor_farm_cook', initialTab: 'farm' });
        break;
      case 'manor_games':
        setActiveModal({ kind: 'manor' });
        break;
    }
  }, []);

  const readSoakAuthoritativeNowMs = useCallback((): number => {
    const anchor = soakServerOffsetRef.current;
    if (anchor) {
      const perf =
        typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
      return Math.round(anchor.serverTime + Math.max(0, perf - anchor.perfNow));
    }
    return getAuthoritativeIslandClock().serverTime;
  }, []);

  // V3 Route 15 Hot Spring full soak completion reward (60,000 EXP or 120,000 EXP for VIP3+!)
  const completeHotSpringSoak = useCallback(async () => {
    if (soakClaimInFlightRef.current || sessionLockRef.current || connectionLostRef.current) return;
    const cur = saveRef.current;
    if (!cur) return;

    if (authUserRef.current) {
      soakClaimInFlightRef.current = true;
      try {
        const claimRes = await claimServerTimer({
          slotIndex: cur.slotIndex,
          kind: 'hotspring_soak',
          refKey: 'default',
        });
        const perf =
          typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now();
        soakServerOffsetRef.current = { serverTime: claimRes.serverTime, perfNow: perf };
        soakReadyAtMsRef.current = null;
        soakStartedAtMsRef.current = null;
        const done: HotSpringTimerState = {
          active: false,
          elapsedSec: 0,
          totalSec: soakStateRef.current.totalSec,
        };
        soakStateRef.current = done;
        setHotSpringSoak(done);
      } catch (err) {
        if (isApiError(err) && err.code === 'TIMER_NOT_READY') {
          const remainMs = Math.max(1000, err.remainingMs ?? 1000);
          soakReadyAtMsRef.current = readSoakAuthoritativeNowMs() + remainMs;
          return;
        }
        if (
          isApiError(err) &&
          (err.code === 'TIMER_ALREADY_CLAIMED' ||
            err.code === 'TIMER_NOT_FOUND' ||
            err.code === 'NOT_FOUND')
        ) {
          soakReadyAtMsRef.current = null;
          soakStartedAtMsRef.current = null;
          const stopped: HotSpringTimerState = {
            active: false,
            elapsedSec: 0,
            totalSec: soakStateRef.current.totalSec,
          };
          soakStateRef.current = stopped;
          setHotSpringSoak(stopped);
          return;
        }
        // Transient network hiccup: retry in 3s without losing soak or granting unverified EXP
        soakReadyAtMsRef.current = readSoakAuthoritativeNowMs() + 3000;
        showToast('正在结算泡汤收益，网络稍慢请稍候片刻…', 2400);
        return;
      } finally {
        soakClaimInFlightRef.current = false;
      }
    }

    if (sessionLockRef.current) return;
    const latest = saveRef.current;
    if (!latest) return;
    const h = ensureV3State(latest);
    const day = authUserRef.current ? getAuthoritativeIslandClock().serverDate : getVirtualDayKey(h);
    const dgActive = doubleGrowthActiveRef.current;
    const leadLevel = h.party[0]?.level ?? 10;
    const totalExp = calcHotSpringSoakExp(leadLevel, h.v3.honorVip.level, dgActive);
    const eggId = Math.random() < 0.5 ? 'hotspring_egg_red' : 'hotspring_egg_white';
    const eggCount = Math.random() < 0.45 ? 2 : 1;
    const fruitId = Math.random() < 0.5 ? 'ev_fruit' : 'donut_mid';

    const nextParty = h.party.map((p) => ({ ...p }));
    if (nextParty.length === 1) {
      addExp(nextParty[0], totalExp);
    } else if (nextParty.length > 1) {
      const leadShare = Math.round(totalExp * 0.5);
      const otherShare = Math.max(100, Math.round((totalExp - leadShare) / (nextParty.length - 1)));
      addExp(nextParty[0], leadShare);
      for (let i = 1; i < nextParty.length; i++) {
        addExp(nextParty[i], otherShare);
      }
    }

    const withDrops = addItemsToInventory(h.items, [
      { itemId: eggId, count: eggCount },
      { itemId: fruitId, count: 1 },
    ]);

    const baseNext: SaveSlot = {
      ...h,
      pearls: h.pearls + HOT_SPRING_PEARL_REWARD,
      stamina: h.maxStamina,
      party: nextParty,
      items: withDrops,
      stats: { ...h.stats, hotSpringTicks: h.stats.hotSpringTicks + 1 },
      v3: {
        ...h.v3,
        hotSpring: {
          ...h.v3.hotSpring,
          lastSoakDay: day,
          monthlyRemaining: Math.max(0, h.v3.hotSpring.monthlyRemaining - 1),
          totalSoaks: h.v3.hotSpring.totalSoaks + 1,
        },
      },
      updatedAt: new Date().toISOString(),
    };

    const taskRes = recordDailyTask(baseNext, 'act_hotspring', canonicalActivityDayRef.current);
    saveRef.current = taskRes.save;
    setSave(taskRes.save);
    putMemorySlot(taskRes.save);
    flushSaveNow(taskRes.save);

    const eggName = ITEMS[eggId]?.name ?? '温泉蛋';
    const fruitName = ITEMS[fruitId]?.name ?? '努力果实';
    audio.playSfx('victoryFanfare');
    showPickupToast(
      {
        itemId: eggId,
        itemName: eggName,
        count: eggCount,
        destination: 'bag',
        message: `泡汤丰收！另得 ${fruitName}×1 与 1,800 珍珠`,
      },
      4600,
    );
    showToast(
      `泡汤圆满完成！全队共获 ${totalExp.toLocaleString()} EXP${h.v3.honorVip.level >= 3 ? '（VIP 双倍！）' : ''}${dgActive ? '（双倍成长祝福 ×2！）' : ''} · +1,800 珍珠 · ${eggName}×${eggCount}！`,
      4800,
    );
    trackEvent('hotspring_done', {
      mapId: 'route15',
      tutorialStep: computeTutorialStep(h),
      meta: { totalExp },
    });
  }, [readSoakAuthoritativeNowMs, showPickupToast, showToast]);

  const startHotSpringSoak = useCallback(
    async (speedMode: 'fast30s' | 'classic10m', opts?: { quotaConsumed?: boolean }) => {
      if (soakStartInFlightRef.current) return;
      const cur = saveRef.current;
      if (!cur) return;
      const h = ensureV3State(cur);
      const day = authUserRef.current
        ? getAuthoritativeIslandClock().serverDate
        : getVirtualDayKey(h);
      if (!opts?.quotaConsumed) {
        if (h.v3.hotSpring.lastSoakDay === day) {
          showToast('今天已经泡过温泉啦！可在温泉牌用重置券加次，或等每日 00:00 刷新。', 3000);
          return;
        }
        if (h.v3.hotSpring.monthlyRemaining <= 0) {
          showToast('本月 30 次温泉泡汤额度已全部泡完啦！', 2800);
          return;
        }
      }
      let totalSec = speedMode === 'fast30s' ? 30 : 600;
      if (authUserRef.current) {
        soakStartInFlightRef.current = true;
        try {
          const timerRes = await startServerTimer({
            slotIndex: cur.slotIndex,
            kind: 'hotspring_soak',
            refKey: 'default',
            durationMs: totalSec * 1000,
            meta: { speedMode },
          });
          const perf =
            typeof performance !== 'undefined' && typeof performance.now === 'function'
              ? performance.now()
              : Date.now();
          soakServerOffsetRef.current = { serverTime: timerRes.serverTime, perfNow: perf };
          soakStartedAtMsRef.current = timerRes.timer.startedAtMs;
          soakReadyAtMsRef.current = timerRes.timer.readyAtMs;
          totalSec = Math.max(
            1,
            Math.round((timerRes.timer.readyAtMs - timerRes.timer.startedAtMs) / 1000),
          );
        } catch (err) {
          audio.playSfx('errorBuzz');
          showToast(
            isApiError(err) ? err.message : '温泉计时暂未连通，请稍后再试入池哦！',
            3000,
          );
          return;
        } finally {
          soakStartInFlightRef.current = false;
        }
      } else {
        soakServerOffsetRef.current = null;
        soakStartedAtMsRef.current = null;
        soakReadyAtMsRef.current = null;
      }

      updateSave((prev) => {
        const ph = ensureV3State(prev);
        return {
          ...ph,
          v3: {
            ...ph.v3,
            hotSpring: { ...ph.v3.hotSpring, speedMode },
          },
        };
      });
      setActiveModal(null);
      const started: HotSpringTimerState = { active: true, elapsedSec: 0, totalSec };
      soakStateRef.current = started;
      setHotSpringSoak(started);
      worldRef.current?.enterHotSpring?.();
      audio.playSfx('splashDuck');
      trackEvent('hotspring_start', {
        mapId: 'route15',
        tutorialStep: computeTutorialStep(h),
        meta: { speedMode },
      });
      showToast(
        `戴上小黄鸭开始泡温泉！（${speedMode === 'fast30s' ? '快速泡汤 30 秒' : '悠闲泡汤 10 分钟'}，记得接住小猴礼物哦！）`,
        3200,
      );
    },
    [updateSave, showToast],
  );

  const cancelHotSpringSoak = useCallback(() => {
    soakReadyAtMsRef.current = null;
    soakStartedAtMsRef.current = null;
    soakServerOffsetRef.current = null;
    if (authUserRef.current && saveRef.current) {
      void cancelServerTimer({
        slotIndex: saveRef.current.slotIndex,
        kind: 'hotspring_soak',
        refKey: 'default',
      }).catch(() => {});
    }
    const stopped: HotSpringTimerState = {
      active: false,
      elapsedSec: 0,
      totalSec: soakStateRef.current.totalSec,
    };
    soakStateRef.current = stopped;
    setHotSpringSoak(stopped);
    updateSave((prev) => {
      const ph = ensureV3State(prev);
      return {
        ...ph,
        v3: {
          ...ph.v3,
          hotSpring: {
            ...ph.v3.hotSpring,
            lastSoakDay: authUserRef.current
              ? getAuthoritativeIslandClock().serverDate
              : getVirtualDayKey(ph),
          },
        },
      };
    });
    showToast('已提前离开温泉，今日泡汤资格已结算。', 2800);
  }, [updateSave, showToast]);

  // 1s Hot Spring countdown timer (pure — calls completeHotSpringSoak outside setState!)
  useEffect(() => {
    if (!hotSpringSoak.active || sessionLock) return;
    const id = window.setInterval(() => {
      if (sessionLockRef.current) return;
      const cur = soakStateRef.current;
      if (!cur.active) return;
      if (authUserRef.current && soakReadyAtMsRef.current !== null) {
        const nowServer = readSoakAuthoritativeNowMs();
        const remainingMs = Math.max(0, soakReadyAtMsRef.current - nowServer);
        if (remainingMs <= 0) {
          if (!soakClaimInFlightRef.current) {
            void completeHotSpringSoak();
          }
        } else {
          const remainingSec = Math.ceil(remainingMs / 1000);
          const nextElapsed = Math.max(0, Math.min(cur.totalSec - 1, cur.totalSec - remainingSec));
          if (nextElapsed !== cur.elapsedSec) {
            const ticked: HotSpringTimerState = { ...cur, elapsedSec: nextElapsed };
            soakStateRef.current = ticked;
            setHotSpringSoak(ticked);
          }
        }
        return;
      }
      const nextElapsed = cur.elapsedSec + 1;
      if (nextElapsed >= cur.totalSec) {
        const done: HotSpringTimerState = { active: false, elapsedSec: 0, totalSec: cur.totalSec };
        soakStateRef.current = done;
        setHotSpringSoak(done);
        void completeHotSpringSoak();
      } else {
        const ticked: HotSpringTimerState = { ...cur, elapsedSec: nextElapsed };
        soakStateRef.current = ticked;
        setHotSpringSoak(ticked);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [hotSpringSoak.active, sessionLock, completeHotSpringSoak, readSoakAuthoritativeNowMs]);

  // Auto-stop soak timer cleanly if player warps away from route15 or leaves world screen
  useEffect(() => {
    if (hotSpringSoak.active && (screen !== 'world' || save?.mapId !== 'route15')) {
      soakReadyAtMsRef.current = null;
      soakStartedAtMsRef.current = null;
      soakServerOffsetRef.current = null;
      if (authUserRef.current && saveRef.current && !sessionLockRef.current) {
        void cancelServerTimer({
          slotIndex: saveRef.current.slotIndex,
          kind: 'hotspring_soak',
          refKey: 'default',
        }).catch(() => {});
      }
      const stopped: HotSpringTimerState = {
        active: false,
        elapsedSec: 0,
        totalSec: hotSpringSoak.totalSec,
      };
      soakStateRef.current = stopped;
      setHotSpringSoak(stopped);
    }
  }, [hotSpringSoak.active, hotSpringSoak.totalSec, screen, save?.mapId]);

  // Poolside monkey thrown gift catcher (capped at 10/day!)
  const handleCatchMonkeyGift = useCallback(async () => {
    const cur = saveRef.current;
    if (!cur || monkeyGiftBusyRef.current) return;
    const h = ensureV3State(cur);
    const isLoggedIn = Boolean(authUserRef.current);
    const q = quotaHookRef.current;
    let monkeyCap = MONKEY_DAILY_CAP;
    let caughtNo = h.v3.hotSpring.monkeyCaughtToday + 1;

    if (isLoggedIn) {
      if (q.status === 'loading' || q.status === 'offline') {
        audio.playSfx('errorBuzz');
        showToast('正在核对今日小猴礼物次数，稍等一下再接礼物吧～', 2600);
        return;
      }
      if (q.status === 'ready') {
        const monkeyAct = q.state?.activities.monkey_gift ?? null;
        if (!monkeyAct) {
          audio.playSfx('errorBuzz');
          showToast('正在核对今日小猴礼物次数，稍等一下再接礼物吧～', 2600);
          return;
        }
        const isUnlimited = monkeyAct.mode === 'unlimited' || monkeyAct.remaining === null;
        if (!isUnlimited && (monkeyAct.remaining ?? 0) <= 0) {
          showToast('温泉小猴今天的 10 份礼物都送完啦，明天再来找它玩吧！', 2600);
          return;
        }
        monkeyGiftBusyRef.current = true;
        try {
          const res = await q.consume('monkey_gift', 1);
          if (!res) {
            showToast('温泉小猴今天的 10 份礼物都送完啦，明天再来找它玩吧！', 2600);
            return;
          }
          monkeyCap = res.activity.limit ?? MONKEY_DAILY_CAP;
          caughtNo =
            res.activity.mode === 'unlimited' || res.activity.remaining === null
              ? res.activity.usedCount
              : Math.min(monkeyCap, Math.max(1, monkeyCap - res.activity.remaining));
        } finally {
          monkeyGiftBusyRef.current = false;
        }
      }
    } else if (h.v3.hotSpring.monkeyCaughtToday >= MONKEY_DAILY_CAP) {
      showToast(`温泉小猴今天已经扔完 ${MONKEY_DAILY_CAP} 份礼物啦，明天再来找它玩吧！`, 2600);
      return;
    }

    const roll = Math.random();
    let pearlBonus = 0;
    let itemId: string | null = null;
    if (roll < 0.24) itemId = 'hotspring_egg_red';
    else if (roll < 0.48) itemId = 'hotspring_egg_white';
    else if (roll < 0.66) itemId = 'donut_small';
    else if (roll < 0.80) itemId = 'ev_fruit';
    else pearlBonus = 500 + Math.floor(Math.random() * 8) * 100;

    updateSave((prev) => {
      const ph = ensureV3State(prev);
      return {
        ...ph,
        pearls: ph.pearls + pearlBonus,
        items: itemId ? addItemsToInventory(ph.items, [{ itemId, count: 1 }]) : ph.items,
        v3: {
          ...ph.v3,
          hotSpring: {
            ...ph.v3.hotSpring,
            monkeyCaughtToday: isLoggedIn ? caughtNo : ph.v3.hotSpring.monkeyCaughtToday + 1,
          },
        },
      };
    });

    audio.playSfx('coin');
    if (itemId) {
      const nm = ITEMS[itemId]?.name ?? itemId;
      showPickupToast(
        {
          itemId,
          itemName: nm,
          count: 1,
          destination: 'bag',
          message: `接住小猴礼物！（今日 ${caughtNo}/${monkeyCap}）`,
        },
        3000,
      );
    } else {
      showPickupToast(
        {
          itemName: `${pearlBonus.toLocaleString()} 珍珠`,
          destination: 'bag',
          iconSrc: UI_ICONS.signin,
          message: `接住小猴抛出的珍珠！（今日 ${caughtNo}/${monkeyCap}）`,
        },
        3000,
      );
    }
  }, [updateSave, showPickupToast, showToast]);

  // Daily activity task smart navigation
  const handleNavigateDailyTask = useCallback(
    (taskId: string) => {
      const cur = saveRef.current;
      if (!cur) return;
      switch (taskId) {
        case 'act_signin':
          setActiveModal({ kind: 'home', tab: 'daily' });
          break;
        case 'act_summon':
          setActiveModal({ kind: 'summon_circle' });
          break;
        case 'act_hotspring':
          if (cur.mapId === 'route15') {
            setActiveModal({ kind: 'hotspring_sign' });
          } else {
            travelToMap('route15');
            window.setTimeout(() => setActiveModal({ kind: 'hotspring_sign' }), 700);
          }
          break;
        case 'act_constellation':
          setActiveModal({ kind: 'constellation' });
          break;
        case 'act_hunt':
          setActiveModal({ kind: 'hunt_3tier', initialKind: 'feast' });
          break;
        case 'act_battle':
          travelToMap(unlockedSet.has('battle_center') ? 'battle_center' : 'route11');
          break;
        case 'act_catch':
          setActiveModal({ kind: 'activities_hub', initialTab: 'dream' });
          break;
        case 'act_farm':
          setActiveModal({ kind: 'manor_farm_cook', initialTab: 'farm' });
          break;
        case 'act_flipcard':
          setActiveModal({ kind: 'activities_hub', initialTab: 'flip' });
          break;
        case 'act_quiz':
          setActiveModal({ kind: 'quiz' });
          break;
        default:
          setActiveModal({ kind: 'home', tab: 'wheel' });
      }
    },
    [travelToMap, unlockedSet],
  );

  // Route 15 Hot-Spring soak EXP tick (passive trickle when standing near water outside full timer)
  const handleHotSpringTick = useCallback(() => {
    const cur = saveRef.current;
    if (!cur || cur.party.length === 0 || soakStateRef.current.active) return;
    const dgActive = doubleGrowthActiveRef.current;
    const gain = (60 + cur.party[0].level * 8) * (dgActive ? 2 : 1);
    updateSave((prev) => {
      const nextParty = prev.party.map((p, idx) => {
        if (idx > 2) return p;
        const copy = { ...p };
        addExp(copy, idx === 0 ? gain : Math.round(gain * 0.5));
        return copy;
      });
      return {
        ...prev,
        party: nextParty,
        stamina: Math.min(prev.maxStamina, prev.stamina + 3),
        stats: { ...prev.stats, hotSpringTicks: prev.stats.hotSpringTicks + 1 },
      };
    }, { lazy: true }); // 站在温泉边每 3.5 秒涨一次，挂机时不必每次都上云
    showToast(
      `温泉暖气滋养：出战伙伴经验 +${gain}${dgActive ? '（双倍成长 ×2）' : ''} · 行动力 +3`,
      2000,
    );
  }, [updateSave, showToast]);

  const handleToggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    audio.setMuted(next);
  }, [muted]);

  const handleUpdateAudio = useCallback((patch: Partial<AudioSettingsPatch>) => {
    if (typeof patch.muted === 'boolean') {
      setMuted(patch.muted);
      audio.setMuted(patch.muted);
    }
    if (typeof patch.bgmVol === 'number') {
      setBgmVol(patch.bgmVol);
      audio.setBgmVolume(patch.bgmVol);
    }
    if (typeof patch.sfxVol === 'number') {
      setSfxVol(patch.sfxVol);
      audio.setSfxVolume(patch.sfxVol);
    }
    if (patch.bgmSource) {
      setBgmSource(patch.bgmSource);
      audio.setBgmSource(patch.bgmSource);
    }
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    const el = stageWrapRef.current ?? document.documentElement;
    try {
      const p = !document.fullscreenElement
        ? el.requestFullscreen?.()
        : document.exitFullscreen?.();
      if (p && typeof p.catch === 'function') {
        void p.catch(() => {});
      }
    } catch {
      // 忽略旧版浏览器/内置 WebView 全屏限制
    }
  }, []);

  const handleClaimShinyBonus = useCallback(() => {
    const cur = saveRef.current;
    if (!cur) return;
    const uniqueShiny = new Set<string>();
    for (const p of [...cur.party, ...cur.storage]) {
      if (isSpriteShiny(p) && Boolean(SPECIES[p.speciesId])) uniqueShiny.add(p.speciesId);
    }
    const already = Number(cur.flags.claimedShinyBonusCount ?? 0);
    const delta = uniqueShiny.size - already;
    if (delta <= 0) return;
    const pearlsGain = delta * 5000;
    updateSave((prev) => ({
      ...prev,
      pearls: prev.pearls + pearlsGain,
      flags: { ...prev.flags, claimedShinyBonusCount: uniqueShiny.size },
    }));
    showPickupToast({
      itemName: `${pearlsGain.toLocaleString()} 珍珠`,
      destination: 'bag',
      iconSrc: UI_ICONS.pokedex,
      message: `五品异色图鉴奖励（×${delta}）！`,
    });
    showToast(`领取五品异色收集奖励：+${pearlsGain.toLocaleString()} 珍珠！`, 3400);
  }, [updateSave, showPickupToast, showToast]);

  const handleExportSave = useCallback(() => {
    const cur = saveRef.current;
    if (!cur) return;
    const raw = exportSaveJson(cur);
    const blob = new Blob([raw], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sinomon_${cur.quwanId}_${cur.playerName}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('存档已导出到本地！');
  }, [showToast]);

  // Dismiss quick-emote menu on outside click or Escape
  useEffect(() => {
    if (!showEmoteMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (chatWrapRef.current && !chatWrapRef.current.contains(e.target as Node)) {
        setShowEmoteMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setShowEmoteMenu(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [showEmoteMenu]);

  // Global keyboard shortcuts inside world view
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sessionLock || showMandatoryUpdateModal || activeModal?.kind === 'lantern') return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (activeModal) {
          setActiveModal(null);
          audio.playSfx('click');
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (screen !== 'world' || battle || dialogue || megaCinema || loadingState || assetLoading) return;
      if (typeof e.key !== 'string') return;
      const k = e.key.toLowerCase();
      const tryShortcut = (gate: FeatureGateKey, toggleFn: () => void) => {
        if (!unlockedSet.has(gate)) {
          const meta = FEATURE_UNLOCK_META[gate];
          audio.playSfx('errorBuzz');
          showToast(
            meta ? `${meta.unlockCondition}即可开启「${meta.name}」哦！` : '继续新手引导即可解锁该功能！',
            2400,
          );
          return;
        }
        toggleFn();
      };
      if (k === 'm') {
        tryShortcut('world_map', () =>
          setActiveModal((cur) => (cur === null ? { kind: 'world_map' } : cur.kind === 'world_map' ? null : cur)),
        );
      } else if (k === 'p') {
        tryShortcut('bag_sprite', () =>
          setActiveModal((cur) => (cur === null ? { kind: 'party' } : cur.kind === 'party' ? null : cur)),
        );
      } else if (k === 'b') {
        tryShortcut('bag_sprite', () =>
          setActiveModal((cur) =>
            cur === null ? { kind: 'shop', tab: 'bag' } : cur.kind === 'shop' && cur.tab === 'bag' ? null : cur,
          ),
        );
      } else if (k === 'k') {
        tryShortcut('pokedex', () =>
          setActiveModal((cur) => (cur === null ? { kind: 'pokedex' } : cur.kind === 'pokedex' ? null : cur)),
        );
      } else if (k === 'h') {
        if (activeModal !== null || dialogue !== null || battle !== null || megaCinema !== null) return;
        travelToMap('home');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    screen,
    activeModal,
    battle,
    dialogue,
    megaCinema,
    loadingState,
    assetLoading,
    travelToMap,
    sessionLock,
    showMandatoryUpdateModal,
    unlockedSet,
    showToast,
  ]);

  // Invisible deterministic instrumentation handle for automated CDP QA (ZERO visible UI!)
  // Dead-code-eliminated entirely in production builds when VITE_PROD_LOCKDOWN=1
  useEffect(() => {
    if (import.meta.env.VITE_PROD_LOCKDOWN !== '1') {
      const api = {
      stats: () => {
        const imgs = Array.from(document.querySelectorAll('img'));
        const broken = imgs
          .filter((im) => im.complete && im.naturalWidth === 0)
          .map((im) => im.getAttribute('src'));
        const canvas = document.querySelector('canvas');
        return {
          screen,
          mapId: saveRef.current?.mapId ?? null,
          playerName: saveRef.current?.playerName ?? null,
          costumeId: saveRef.current?.equippedCostumeId ?? null,
          tutorialStep: computeTutorialStep(saveRef.current),
          pearls: saveRef.current?.pearls ?? 0,
          stamps: saveRef.current?.stamps ?? 0,
          badges: saveRef.current?.badges ?? [],
          partyCount: saveRef.current?.party.length ?? 0,
          questIndex: saveRef.current?.questIndex ?? 0,
          trainerCp: saveRef.current ? calcTrainerCp(saveRef.current) : 0,
          honorVipLevel: saveRef.current ? ensureV3State(saveRef.current).v3.honorVip.level : 0,
          activityScore: saveRef.current
            ? ensureV3State(saveRef.current).v3.dailyActivity.score
            : 0,
          unreadMail: (() => {
            const srvKeys = new Set<string>();
            for (const m of serverMailsRef.current) {
              if (m.refKey) srvKeys.add(m.refKey);
            }
            const localUnread = saveRef.current
              ? ensureV3State(saveRef.current).v3.mailbox.filter(
                  (m) => !m.read && !isLocalMailSupersededByServer(m, srvKeys),
                ).length
              : 0;
            const srvUnread = serverMailsRef.current.filter(
              (m) =>
                !m.readAt ||
                (!m.claimedAt && (m.rewardPearls > 0 || m.rewardStamps > 0 || m.rewardVouchers > 0)),
            ).length;
            return localUnread + srvUnread;
          })(),
          calendarMode: saveRef.current
            ? ensureV3State(saveRef.current).v3.calendarMode ?? 'quwan'
            : 'quwan',
          hotSpringSoak: soakStateRef.current,
          activeModal,
          inBattle: Boolean(battle),
          inDialogue: Boolean(dialogue),
          inMegaCinema: Boolean(megaCinema),
          playerPos: worldRef.current?.getPlayerPos() ?? null,
          followerPos: worldRef.current?.getFollowerPos() ?? null,
          walkState: worldRef.current?.getWalkState?.() ?? null,
          canvasWalkFrame: canvas?.dataset.walkFrame ?? null,
          fps: worldRef.current?.getFps() ?? 0,
          wildCount: worldRef.current?.getWildCount() ?? 0,
          audio: audio.getState(),
          totalImgs: imgs.length,
          brokenImages: broken,
          domNodes: document.querySelectorAll('*').length,
          battleSnapshot: battleDebugRef.current?.getSnapshot() ?? null,
          authUser: authUserRef.current
            ? { id: authUserRef.current.id, quwanId: authUserRef.current.quwanId, username: authUserRef.current.username }
            : null,
          sync: saveSync.getSnapshot(),
          multiplayer: mpClient.getSnapshot(),
          social: {
            chatChannel,
            showChatDrawer,
            unreadWorldChatCount,
            incomingFriendCount,
            selectedRemoteTrainer,
            pendingDuelInvite,
            duelInviteTarget: activeModal?.kind === 'pvp' ? activeModal.autoCreateFriendTarget ?? null : null,
          },
        };
      },
      getSave: () => saveRef.current,
      goScreen: (s: ScreenMode) => {
        setActiveModal(null);
        setDialogue(null);
        setBattle(null);
        setMegaCinema(null);
        setScreen(s);
      },
      loadDemoNow: () => {
        const demo = createDemoMemorySave(1);
        demo.flags.tutorialStep = 6;
        demo.flags.xiaowuWarmupDone = true;
        demo.flags.skipGuides = true;
        putMemorySlot(demo);
        setActiveSlotIdx(1);
        saveRef.current = demo;
        setSave(demo);
        setActiveModal(null);
        setDialogue(null);
        setBattle(null);
        setMegaCinema(null);
        setScreen('world');
        return true;
      },
      equipCostume: (costumeId: string) => {
        updateSave((prev) => ({
          ...prev,
          ownedCostumes: addUnique(prev.ownedCostumes, costumeId),
          equippedCostumeId: costumeId,
        }));
      },
      clearAllSaves: () => {
        const uid = authUserRef.current?.id;
        clearUserLocalCache(uid);
        clearLastSlotPref(uid);
        setStore(createEmptyMemoryStore());
        saveRef.current = null;
        setSave(null);
        setActiveModal(null);
        setDialogue(null);
        setBattle(null);
        setScreen('login');
      },
      gotoMap: (mapId: MapId) => travelToMap(mapId, undefined, undefined, true),
      moveTo: (x: number, y: number) => worldRef.current?.moveTo(x, y),
      walkTo: (x: number, y: number) => worldRef.current?.walkTo?.(x, y),
      interactNearest: () => worldRef.current?.interactNearest?.() ?? false,
      enterHotSpring: () => worldRef.current?.enterHotSpring() ?? false,
      openModal: (kind: NonNullable<AppActiveModal>['kind'] | 'manor_game', sub?: string) => {
        setDialogue(null);
        if (kind === 'home') setActiveModal({ kind: 'home', tab: (sub as HomeWorkshopTab) || 'wheel' });
        else if (kind === 'shop') setActiveModal({ kind: 'shop', tab: (sub as ShopAndCostumeTab) || 'costume' });
        else if (kind === 'battle_center')
          setActiveModal({ kind: 'battle_center', mode: (sub as BattleCenterMode) || 'tianji' });
        else if (kind === 'pokedex')
          setActiveModal({ kind: 'pokedex', tab: (sub as 'wiki' | 'archive' | 'helper') || 'wiki' });
        else if (kind === 'hunt_3tier')
          setActiveModal({ kind: 'hunt_3tier', initialKind: (sub as HuntKind) || 'feast' });
        else if (kind === 'manor_farm_cook')
          setActiveModal({ kind: 'manor_farm_cook', initialTab: sub === 'cook' ? 'cook' : 'farm' });
        else if (kind === 'activities_hub')
          setActiveModal({ kind: 'activities_hub', initialTab: (sub as ActivityHubTab) || 'meicaolu' });
        else if (kind === 'daily_activity')
          setActiveModal({ kind: 'daily_activity', initialTab: sub === 'vip' ? 'vip' : 'activity' });
        else if (kind === 'pvp')
          setActiveModal({ kind: 'pvp', initialTab: (sub as PvpLobbyTab) || 'match' });
        else if (kind === 'trainer_card') {
          const qid = sub || selectedRemoteTrainer?.quwanId || authUserRef.current?.quwanId || '';
          if (qid) {
            setActiveModal({
              kind: 'trainer_card',
              quwanId: qid,
              nickname: selectedRemoteTrainer?.nickname || '训练师',
            });
          }
        } else if (kind === 'friends')
          setActiveModal({
            kind: 'friends',
            ...(sub ? { visitQuwanId: sub } : {}),
          });
        else if (kind === 'leaderboard') setActiveModal({ kind: 'leaderboard' });
        else if (kind === 'story')
          setActiveModal(
            sub && sub.startsWith('ep-')
              ? { kind: 'story', episodeId: sub }
              : sub && /^\d+$/.test(sub)
                ? { kind: 'story', chapter: Number(sub) }
                : { kind: 'story' },
          );
        else if (kind === 'manor_game') setActiveModal({ kind: 'manor' });
        else setActiveModal({ kind } as AppActiveModal);
      },
      creditSlotPearls: handleSlotPearlsCredited,
      startHotSpringSoak: (speedMode: 'fast30s' | 'classic10m' = 'fast30s') =>
        startHotSpringSoak(speedMode),
      cancelHotSpringSoak: () => cancelHotSpringSoak(),
      catchMonkeyGift: () => handleCatchMonkeyGift(),
      startLegendBattle: (weakened = false) =>
        handleStartLegendBattle({
          speciesId: 'meicaolu',
          level: weakened ? 48 : 60,
          weakened,
          weather: 'sunny',
        }),
      startWeatherBattle: () =>
        handleStartWeatherBattle({ speciesId: 'mogudashi', level: 25, weather: 'rain' }),
      startDreamBattle: () =>
        handleStartDreamBattle({ speciesId: 'shuiyuehu', level: 18, weakenRatio: 0.35 }),
      triggerPickupToast: (itemId = 'hotspring_egg_red', itemName = '红心温泉蛋') =>
        showPickupToast({ itemId, itemName, count: 1, destination: 'bag' }),
      closeModal: () => setActiveModal(null),
      startSampleBattle: (speciesId = 'xialulu', level = 45, isShiny = false, mode?: 'xiaowu' | 'capture') => {
        setActiveModal(null);
        setDialogue(null);
        if (mode === 'xiaowu') {
          launchXiaowuWarmupBattle();
          return;
        }
        const cur = saveRef.current;
        if (!cur) return;
        const m = MAPS[cur.mapId];
        const enemy = createSpriteInstance(speciesId, level, {
          crownTarget: isShiny ? 5 : undefined,
          isShiny,
        });
        setBattle({
          config: {
            mode: 'wild',
            title: `野生遭遇 · ${getSpecies(speciesId).name}`,
            enemyTeam: [enemy],
            terrain: m.terrain,
            weather: m.weather,
            bgImage: arena(m),
            canCatch: true,
            canEscape: mode !== 'capture',
          },
          tutorialMode: mode,
        });
      },
      startGymBattle: (gymId: string) => {
        const g = GYMS[gymId];
        if (g) launchGymBattle(g);
      },
      skipBattleIntro: () => battleDebugRef.current?.skipIntro?.(),
      forceBattleLowHp: () => battleDebugRef.current?.forcePlayerLowHp(),
      forceEnemyLowHp: () => battleDebugRef.current?.forceEnemyLowHp?.(),
      triggerDefeat: () => battleDebugRef.current?.triggerDefeat?.(),
      endBattle: () => setBattle(null),
      showLoadingPreview: (pct = 62) => {
        setLoadingState(pct >= 0 ? { progress: pct, message: '正在连接 0001 源深镇...' } : null);
      },
      showAssetLoadingPreview: (pct = 64, isMp = true) => {
        if (pct < 0) {
          setAssetLoading(null);
          return;
        }
        const totalFiles = isMp ? 412 : 137;
        const doneFiles = Math.round((totalFiles * Math.min(100, pct)) / 100);
        const totalBytes = isMp ? 45_871_890 : 12_073_703;
        const downloadedBytes = Math.round((totalBytes * Math.min(100, pct)) / 100);
        setAssetLoading({
          snap: {
            active: pct < 100,
            pack: isMp ? 'all' : 'boot',
            title: isMp ? '正在下载多人世界资源…' : '正在准备冒险小岛…',
            totalFiles,
            doneFiles,
            cachedHits: Math.min(doneFiles, 137),
            failedFiles: 0,
            totalBytes,
            downloadedBytes,
            networkBytes: Math.max(0, downloadedBytes - 12_073_703),
            speedBps: 2_350_000,
            percent: Math.min(100, pct),
            mirrorLabel: '直连源',
            originOnly: true,
            currentFile: './assets/sprites/caojingshou.png',
            failedPaths: [],
          },
          subtitle: isMp
            ? '先把全部精灵、服装和地图存到本地，遇到小伙伴零卡顿！'
            : '第一次进图会先存到手机里，以后打开秒进不卡顿哦！',
          isMultiplayerGate: isMp,
          awaitingAction: false,
        });
      },
      triggerSampleDialogue: () => {
        setActiveModal(null);
        setDialogue({ lines: MAIN_QUESTS[0].introDialogue });
      },
      triggerSampleMega: () => {
        const cur = saveRef.current;
        if (!cur) return;
        const target = cur.party.find((p) => Boolean(getSpecies(p.speciesId).megaTo));
        if (target) handleRequestMegaEvo(target);
      },
      gotoReviewNode: (nodeId: string) => applyReviewNodeRef.current(nodeId),
      perf: () => getPerfSnapshot(),
      assetCache: () => getAssetCacheStats(),
    };
      const win = window as unknown as {
        __SNJLW__?: typeof api;
        __snjlwDebug?: typeof api;
      };
      win.__SNJLW__ = api;
      win.__snjlwDebug = api;
      return () => {
        delete win.__SNJLW__;
        delete win.__snjlwDebug;
      };
    }
    return undefined;
  }, [
    screen,
    activeModal,
    battle,
    dialogue,
    megaCinema,
    travelToMap,
    updateSave,
    launchXiaowuWarmupBattle,
    launchGymBattle,
    handleRequestMegaEvo,
    startHotSpringSoak,
    cancelHotSpringSoak,
    handleCatchMonkeyGift,
    handleStartLegendBattle,
    handleStartWeatherBattle,
    handleStartDreamBattle,
    showPickupToast,
    chatChannel,
    showChatDrawer,
    unreadWorldChatCount,
    incomingFriendCount,
    selectedRemoteTrainer,
    pendingDuelInvite,
    handleSlotPearlsCredited,
  ]);

  // Localhost-only Review Studio deep-link router (never active on production hosts)
  const applyReviewNode = useCallback(
    (nodeId: string) => {
      if (!isLocalReviewHost()) return false;
      if (reviewBattleTimerRef.current !== null) {
        window.clearInterval(reviewBattleTimerRef.current);
        reviewBattleTimerRef.current = null;
      }

      setReviewSandboxActive(true);
      reviewSandboxActiveRef.current = true;
      setSessionLock(null);
      sessionLockRef.current = null;
      setConnectionLost(false);
      setAuthLoading(false);
      saveSync.setEnabled(false);
      mpClient.disconnect(1000, 'REVIEW_SANDBOX');

      // Reset transient overlays before routing to target node
      setLoadingState(null);
      setAssetLoading(null);
      setActiveModal(null);
      setDialogue(null);
      setBattle(null);
      setMegaCinema(null);
      setShowChatDrawer(false);
      setShowEmoteMenu(false);
      setReviewSplashInfo(null);

      const ensureWorldDemo = (mapId: MapId = 'shanbei'): SaveSlot => {
        const demo = createReviewDemoSave();
        demo.mapId = mapId;
        demo.pos = {
          x: MAPS[mapId]?.spawnPoint.x ?? 430,
          y: MAPS[mapId]?.spawnPoint.y ?? 405,
        };
        const demoUser = createReviewDemoAuthUser();
        putMemorySlot(demo);
        setActiveSlotIdx(1);
        setAuthUser(demoUser);
        setServerSlots(createReviewDemoSlots(demo));
        saveRef.current = demo;
        setSave(demo);
        setScreen('world');
        return demo;
      };

      const scheduleBattleAction = (action: (h: BattleDebugHandle) => void) => {
        let attempts = 0;
        reviewBattleTimerRef.current = window.setInterval(() => {
          attempts += 1;
          const handle = battleDebugRef.current;
          if (handle) {
            if (reviewBattleTimerRef.current !== null) {
              window.clearInterval(reviewBattleTimerRef.current);
              reviewBattleTimerRef.current = null;
            }
            action(handle);
          } else if (attempts >= 50) {
            if (reviewBattleTimerRef.current !== null) {
              window.clearInterval(reviewBattleTimerRef.current);
              reviewBattleTimerRef.current = null;
            }
          }
        }, 60);
      };

      switch (nodeId) {
        // Wave 0 — Cover & popovers
        case 'splash':
          setAuthUser(null);
          setScreen('splash');
          break;
        case 'splash_fav':
          setAuthUser(null);
          setScreen('splash');
          setReviewSplashInfo('fav');
          break;
        case 'splash_desktop':
          setAuthUser(null);
          setScreen('splash');
          setReviewSplashInfo('desktop');
          break;
        case 'splash_parents':
          setAuthUser(null);
          setScreen('splash');
          setReviewSplashInfo('parents');
          break;

        // Wave 1 — Onboarding funnel
        case 'loading_9balls':
          setAuthUser(null);
          setScreen('splash');
          setLoadingState({ progress: 64, message: '正在连接 0001 源深镇...' });
          break;
        case 'loading_assets':
          setAuthUser(null);
          setScreen('splash');
          setAssetLoading({
            snap: {
              active: true,
              pack: 'all',
              title: '正在下载多人世界资源…',
              totalFiles: 412,
              doneFiles: 268,
              cachedHits: 137,
              failedFiles: 0,
              totalBytes: 45_871_890,
              downloadedBytes: 29_800_000,
              networkBytes: 17_700_000,
              speedBps: 2_450_000,
              percent: 65,
              mirrorLabel: '直连源',
              originOnly: true,
              currentFile: './assets/sprites/huoxintu.png',
              failedPaths: [],
            },
            subtitle: '先把全部精灵、服装和地图存到本地，遇到小伙伴零卡顿！',
            isMultiplayerGate: true,
            awaitingAction: false,
          });
          break;
        case 'login':
          setAuthUser(null);
          setServerSlots([null, null, null]);
          setLoginInitialMode('login');
          setScreen('login');
          break;
        case 'register':
          setAuthUser(null);
          setServerSlots([null, null, null]);
          setLoginInitialMode('register');
          setScreen('login');
          break;
        case 'char_select': {
          const demo = createReviewDemoSave();
          putMemorySlot(demo);
          setAuthUser(createReviewDemoAuthUser());
          setServerSlots(createReviewDemoSlots(demo));
          setLoginInitialMode('login');
          setScreen('login');
          break;
        }
        case 'server_select': {
          const demo = createReviewDemoSave();
          setAuthUser(createReviewDemoAuthUser());
          setServerSlots(createReviewDemoSlots(demo));
          setPendingQuwanId(demo.quwanId);
          setPendingServer(demo.serverName);
          setScreen('server');
          break;
        }
        case 'prologue':
          setIsReplayPrologue(false);
          setScreen('prologue');
          break;
        case 'starter_select': {
          const demo = createReviewDemoSave();
          setAuthUser(createReviewDemoAuthUser());
          setPendingQuwanId(demo.quwanId);
          setPendingServer('0001 源深镇');
          setStarterInitialStep('starter');
          setScreen('starter');
          break;
        }

        // Wave 2 — World HUD & Core Exploration
        case 'world_hud':
          ensureWorldDemo('shanbei');
          break;
        case 'world_map':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'world_map' });
          break;
        case 'dialogue':
          ensureWorldDemo('shanbei');
          setDialogue({ lines: MAIN_QUESTS[0].introDialogue });
          break;
        case 'heal_machine':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'heal_machine' });
          break;
        case 'chat_emotes':
          ensureWorldDemo('shanbei');
          setShowChatDrawer(true);
          break;
        case 'pickup_toast':
          ensureWorldDemo('route15');
          showPickupToast({
            itemId: 'hotspring_egg_red',
            itemName: '红心温泉蛋',
            count: 2,
            destination: 'bag',
          });
          break;

        // Wave 3 — Battle & Progression
        case 'battle_wild':
        case 'battle_items':
        case 'battle_switch':
        case 'battle_victory':
        case 'battle_defeat': {
          const demo = ensureWorldDemo('route11');
          const m = MAPS[demo.mapId];
          const enemy = createSpriteInstance('xialulu', 42, { crownTarget: 4 });
          setBattle({
            config: {
              mode: 'wild',
              title: `野生遭遇 · ${getSpecies('xialulu').name}`,
              enemyTeam: [enemy],
              terrain: m.terrain,
              weather: m.weather,
              bgImage: arena(m),
              canCatch: true,
              canEscape: true,
            },
          });
          scheduleBattleAction((h) => {
            h.skipIntro?.();
            if (nodeId === 'battle_items') {
              window.setTimeout(() => h.setDockMode?.('items'), 80);
            } else if (nodeId === 'battle_switch') {
              window.setTimeout(() => h.setDockMode?.('party'), 80);
            } else if (nodeId === 'battle_victory') {
              window.setTimeout(() => h.triggerVictory?.(), 100);
            } else if (nodeId === 'battle_defeat') {
              window.setTimeout(() => h.triggerDefeat?.(), 100);
            }
          });
          break;
        }
        case 'battle_gym': {
          ensureWorldDemo('gym_victory');
          const g = GYMS.gym_victory ?? Object.values(GYMS)[0];
          if (g) {
            launchGymBattle(g);
            scheduleBattleAction((h) => h.skipIntro?.());
          }
          break;
        }
        case 'battle_boss': {
          ensureWorldDemo('shenshou');
          handleStartLegendBattle({
            speciesId: 'meicaolu',
            level: 60,
            weakened: false,
            weather: 'sunny',
          });
          scheduleBattleAction((h) => h.skipIntro?.());
          break;
        }
        case 'ev_allocator': {
          const demo = ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'ev_allocator', initialSpriteUid: demo.party[0]?.uid });
          break;
        }
        case 'mega_evo': {
          const demo = ensureWorldDemo('shanbei');
          const target = demo.party.find((p) => Boolean(getSpecies(p.speciesId).megaTo)) ?? demo.party[0];
          if (target) {
            const sp = getSpecies(target.speciesId);
            if (sp.megaTo) {
              const before = calcStats(target, activeCostumeBonus);
              const preview = { ...target };
              evolveSprite(preview, sp.megaTo);
              const after = calcStats(preview, activeCostumeBonus);
              setMegaCinema({
                uid: target.uid,
                fromSpeciesId: target.speciesId,
                toSpeciesId: sp.megaTo,
                spriteName: target.nickname || getSpecies(sp.megaTo).name,
                isShiny: Boolean(target.isShiny),
                statDelta: {
                  hp: Math.max(8, after.hp - before.hp),
                  atk: Math.max(10, after.atk - before.atk),
                  def: Math.max(8, after.def - before.def),
                  spatk: Math.max(12, after.spatk - before.spatk),
                  spdef: Math.max(8, after.spdef - before.spdef),
                  spd: Math.max(10, after.spd - before.spd),
                },
              });
            }
          }
          break;
        }

        // Wave 4 — Party, Pokedex & Economy
        case 'party_info':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'party', initialTab: 'info' });
          break;
        case 'party_stats':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'party', initialTab: 'stats' });
          break;
        case 'party_skills':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'party', initialTab: 'skills' });
          break;
        case 'party_items':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'party', initialTab: 'items' });
          break;
        case 'pokedex':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'pokedex', tab: 'wiki' });
          break;
        case 'shop_items':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'shop', tab: 'shop' });
          break;
        case 'shop_costume':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'shop', tab: 'costume' });
          break;
        case 'shop_bag':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'shop', tab: 'bag' });
          break;
        case 'shop_stamp':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'shop', tab: 'stamp' });
          break;

        // Wave 5 — Challenges, Home, Manor & Daily Activities
        case 'battle_center_tianji':
          ensureWorldDemo('battle_center');
          setActiveModal({ kind: 'battle_center', mode: 'tianji' });
          break;
        case 'battle_center_tower':
          ensureWorldDemo('battle_center');
          setActiveModal({ kind: 'battle_center', mode: 'tower' });
          break;
        case 'pvp_lobby':
          ensureWorldDemo('battle_center');
          setActiveModal({ kind: 'pvp', initialTab: 'match' });
          break;
        case 'home_workshop':
          ensureWorldDemo('home');
          setActiveModal({ kind: 'home', tab: 'wheel' });
          break;
        case 'home_iv':
          ensureWorldDemo('home');
          setActiveModal({ kind: 'home', tab: 'iv' });
          break;
        case 'home_charm':
          ensureWorldDemo('home');
          setActiveModal({ kind: 'home', tab: 'charm' });
          break;
        case 'home_breed':
          ensureWorldDemo('home');
          setActiveModal({ kind: 'home', tab: 'breed' });
          break;
        case 'hunt_3tier':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'hunt_3tier', initialKind: 'feast' });
          break;
        case 'manor_games':
          ensureWorldDemo('manor');
          setActiveModal({ kind: 'manor' });
          break;
        case 'manor_farm_cook':
          ensureWorldDemo('manor');
          setActiveModal({ kind: 'manor_farm_cook', initialTab: 'farm' });
          break;
        case 'summon_circle':
          ensureWorldDemo('manor');
          setActiveModal({ kind: 'summon_circle' });
          break;
        case 'hotspring':
          ensureWorldDemo('route15');
          setActiveModal({ kind: 'hotspring_sign' });
          break;
        case 'constellation':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'constellation' });
          break;
        case 'egg_hatchery':
          ensureWorldDemo('home');
          setActiveModal({ kind: 'egg_hatchery' });
          break;
        case 'activities_hub':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'activities_hub', initialTab: 'meicaolu' });
          break;
        case 'daily_activity':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'daily_activity', initialTab: 'activity' });
          break;
        case 'quwan_times':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'quwan_times' });
          break;
        case 'quiz':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'quiz' });
          break;
        case 'museum':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'museum' });
          break;
        case 'goals':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'goals' });
          break;
        case 'guide':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'guide' });
          break;

        // Wave 6 — Social, System & Feedback
        case 'trainer_card': {
          const demo = ensureWorldDemo('shanbei');
          setActiveModal({
            kind: 'trainer_card',
            quwanId: demo.quwanId,
            nickname: demo.playerName,
          });
          break;
        }
        case 'friends':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'friends' });
          break;
        case 'leaderboard':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'leaderboard' });
          break;
        case 'mailbox':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'mailbox' });
          break;
        case 'story':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'story' });
          break;
        case 'feedback':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'feedback' });
          break;
        case 'updates':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'updates' });
          break;
        case 'settings':
          ensureWorldDemo('shanbei');
          setActiveModal({ kind: 'settings' });
          break;
        default:
          return false;
      }

      if (window.parent && window.parent !== window) {
        try {
          window.parent.postMessage({ type: 'snjlw-review-ready', nodeId }, '*');
        } catch {
          // ignore cross-origin postMessage restrictions
        }
      }
      return true;
    },
    [
      handleRequestMegaEvo,
      handleStartLegendBattle,
      launchGymBattle,
      mpClient,
      putMemorySlot,
      saveSync,
      showPickupToast,
    ],
  );

  const applyReviewNodeRef = useRef(applyReviewNode);
  applyReviewNodeRef.current = applyReviewNode;

  useEffect(() => {
    if (!isLocalReviewHost()) return undefined;
    const initialNode = readReviewNodeParam();
    if (initialNode) {
      applyReviewNodeRef.current(initialNode);
    }
    const onMsg = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; nodeId?: string } | null;
      if (!data || data.type !== 'snjlw-review-goto' || typeof data.nodeId !== 'string') return;
      applyReviewNodeRef.current(data.nodeId);
    };
    window.addEventListener('message', onMsg);
    return () => {
      window.removeEventListener('message', onMsg);
      if (reviewBattleTimerRef.current !== null) {
        window.clearInterval(reviewBattleTimerRef.current);
        reviewBattleTimerRef.current = null;
      }
    };
  }, []);

  // Lightweight funnel telemetry (deduped by ref)
  useEffect(() => {
    if (screen !== 'world' || !save) {
      lastTrackedMapRef.current = null;
      lastTrackedStepRef.current = null;
      return;
    }
    if (lastTrackedMapRef.current !== save.mapId) {
      lastTrackedMapRef.current = save.mapId;
      trackEvent('map_enter', { mapId: save.mapId, tutorialStep });
    }
    if (lastTrackedStepRef.current !== tutorialStep) {
      lastTrackedStepRef.current = tutorialStep;
      trackEvent('ftue_step', { mapId: save.mapId, tutorialStep });
    }
  }, [screen, save?.mapId, tutorialStep]);

  useEffect(() => {
    const isOpen = battle !== null;
    if (isOpen && !prevBattleOpenRef.current && battle) {
      trackEvent('battle_start', {
        mapId: saveRef.current?.mapId ?? null,
        tutorialStep: computeTutorialStep(saveRef.current),
        meta: { mode: battle.config.mode, tutorialMode: battle.tutorialMode ?? null },
      });
    }
    prevBattleOpenRef.current = isOpen;
  }, [battle]);

  // Context-aware non-blocking FTUE guide strip in world view (top-center, concise 1-line, zero dev stepper clutter)
  const worldSpotlight = useMemo<{
    target: SpotlightTarget | null;
    message: string;
  } | null>(() => {
    if (screen !== 'world' || !save || guidesSkipped || activeModal || dialogue || battle || megaCinema || loadingState || assetLoading) {
      return null;
    }
    if (tutorialStep === 0 && save.mapId === 'home' && !save.flags.xiaowuWarmupDone) {
      return {
        target: null,
        message: '点击屋里的小武，来一场热身对战吧！',
      };
    }
    if (tutorialStep === 1 && save.mapId === 'home') {
      return {
        target: null,
        message: '真棒！走到右下角蓝色传送阵，前往「11号公路」吧！',
      };
    }
    if (captureGuideSpeciesId) {
      return {
        target: null,
        message: '点击头顶「教学」的棉棉球，打到半血以下扔球收服！',
      };
    }
    if (tutorialStep === 2 && save.mapId === 'shanbei' && !save.badges.includes('badge_victory')) {
      return {
        target: null,
        message: '先点「精灵治疗仪」回血，再去挑战胜利道馆莫老师！',
      };
    }
    return null;
  }, [screen, save, guidesSkipped, activeModal, dialogue, battle, megaCinema, loadingState, tutorialStep, captureGuideSpeciesId]);

  const currentTutDef = TUTORIAL_STEPS[Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, tutorialStep))];
  const callout = tutorialCallout(tutorialStep, currentTutDef.upcomingLabel);

  const openLockedOrModal = useCallback(
    (gate: FeatureGateKey | string | null, action: () => void) => {
      audio.playSfx('click');
      const typedGate = gate as FeatureGateKey | null;
      if (typedGate && !unlockedSet.has(typedGate)) {
        const meta = FEATURE_UNLOCK_META[typedGate];
        if (meta) {
          showToast(`【${meta.name}】将在「${meta.unlockCondition}」后开启！`, 2600);
          return;
        }
      }
      if (typedGate) markFeatureSeen(typedGate);
      action();
    },
    [unlockedSet, markFeatureSeen, showToast],
  );

  // Short friendly Xiaowu hint bubble beside GO 剧情 arrow
  const goBubbleText = useMemo(() => {
    if (!save) return '出发冒险吧！';
    if (!save.flags.xiaowuWarmupDone) return '天才是不会输的！';
    if (save.stats.wildCaught === 0) return '去 11 号公路抓精灵！';
    if (!activeQuest) return '冲刺王者之战冠军！';
    return activeQuest.title.length <= 12 ? activeQuest.title : activeQuest.title.slice(0, 12);
  }, [save, activeQuest]);

  const heroGender: 'boy' | 'girl' = save?.gender === 'F' ? 'girl' : 'boy';
  const heroAvatarSrc = resolveHeroCostumeSprite(heroGender, save?.equippedCostumeId);

  const evolveTarget = useMemo(() => {
    if (!evolvePromptUid || !save) return null;
    return save.party.find((p) => p.uid === evolvePromptUid) ?? null;
  }, [evolvePromptUid, save]);

  const confirmPendingEvolution = useCallback(() => {
    if (!evolveTarget) return;
    const fromDef = getSpecies(evolveTarget.speciesId);
    if (!fromDef.evolvesTo) {
      setEvolvePromptUid(null);
      return;
    }
    const toDef = getSpecies(fromDef.evolvesTo);
    updateSave((prev) => ({
      ...prev,
      party: prev.party.map((p) => {
        if (p.uid !== evolveTarget.uid) return p;
        const copy = { ...p };
        evolveSprite(copy, toDef.id);
        copy.hp = calcStats(copy, COSTUMES_BY_ID[prev.equippedCostumeId]?.bonus).hp;
        return copy;
      }),
      seenSpecies: addUnique(prev.seenSpecies, toDef.id),
      caughtSpecies: addUnique(prev.caughtSpecies, toDef.id),
    }));
    audio.playSfx('evolve');
    setEvolvePromptUid(null);
    showUnlockBanner(`恭喜！【${fromDef.name}】成功进化为【${toDef.name}】！`, 3400);
  }, [evolveTarget, updateSave, showUnlockBanner]);

  // The game may shrink to a quarter of its design size. Keep reading and
  // recovery controls at viewport scale, behind mandatory notices.
  const readingHost = stageScale < 0.92 && !sessionLock && !showMandatoryUpdateModal && !showReconnectOverlay
    ? stageWrapRef.current
    : null;
  const bulletinHost = activeModal?.kind === 'updates' && !syncSnap.conflict ? readingHost : null;
  const recoveryPanel = (panel: React.ReactElement) => readingHost ? createPortal(panel, readingHost) : panel;
  const staminaPct = save ? Math.max(0, Math.min(100, Math.round((save.stamina / save.maxStamina) * 100))) : 100;
  const onlineHereCount = save
    ? 1 + mpSnap.remotePlayers.filter((rp) => rp.playerId !== mpSnap.selfPlayerId && rp.mapId === save.mapId).length
    : 1;

  return (
    <main
      ref={stageWrapRef}
      className={`viewport-shell${theaterMode ? ' is-theater' : ''}`}
    >
      {/* Only show 2 tiny outer corner buttons when genuine empty sky margin exists (zero stage overlap!) */}
      {!isFullscreen && hasOuterRightMargin && !battle && (
        <div className="viewport-corner-tools" aria-label="画面与声音按钮">
          <button
            type="button"
            className="viewport-tiny-btn"
            onClick={handleToggleMute}
            aria-label={muted ? '开启声音' : '静音'}
            title={muted ? '开启声音' : '静音'}
          >
            <HandPaintedIcon name={muted ? 'soundOff' : 'soundOn'} size={15} />
          </button>
          <button
            type="button"
            className="viewport-tiny-btn"
            onClick={handleToggleFullscreen}
            aria-label="全屏"
            title="全屏游玩"
          >
            <HandPaintedIcon name="fullscreenEnter" size={14} />
          </button>
        </div>
      )}

      <div
        className="stage-scaler"
        data-screen={screen}
        style={{ width: HD_WIDTH * stageScale, height: HD_HEIGHT * stageScale }}
      >
        {screen === 'splash' && !activeModal && (
          <div className="free-play-notice" role="note" aria-label="免费游玩声明">
            <strong>粉丝制作，完全免费</strong>
            <span>snjlw.z10.dev</span>
            <div>未授权代售。已付款可申请退款并举报。</div>
          </div>
        )}

        <div
          className={`game-stage${isFullscreen || isMobileDevice ? ' is-fullscreen' : ''}`}
          style={{ transform: `scale(${stageScale})` }}
        >
          {isMobileDevice && !isPortrait && !isFullscreen && !activeModal && !assetLoading &&
            (screen === 'server' || screen === 'login') && (
            <button className="entry-fullscreen" type="button" onClick={handleToggleFullscreen} aria-label="全屏游玩">
              <HandPaintedIcon name="fullscreenEnter" size={22} color="#FFF3A8" />全屏
            </button>
          )}

          {/* 1. SPLASH SCREEN */}
          {screen === 'splash' && (
            <SplashScreen
              onStart={() => {
                audio.playSfx('click');
                setActiveModal(null);
                setLoginInitialMode('login');
                setScreen('login');
              }}
              onRegister={() => {
                audio.playSfx('click');
                setActiveModal(null);
                setLoginInitialMode('register');
                setScreen('login');
              }}
              onReplayPrologue={() => {
                audio.playSfx('click');
                setActiveModal(null);
                setIsReplayPrologue(true);
                setScreen('prologue');
              }}
              onOpenUpdates={() => {
                audio.playSfx('click');
                setActiveModal({ kind: 'updates' });
              }}
              muted={muted}
              onToggleMute={handleToggleMute}
              isFullscreen={isFullscreen}
              onToggleFullscreen={handleToggleFullscreen}
              initialInfoOpen={reviewSplashInfo}
            />
          )}

          {screen === 'splash' && activeModal?.kind === 'updates' && (
            <UpdatesModal viewport={bulletinHost} onClose={() => setActiveModal(null)} />
          )}

          {/* 2. PROLOGUE CINEMA (V2) */}
          {screen === 'prologue' && (
            <PrologueV2
              onComplete={() => {
                if (isReplayPrologue) {
                  setIsReplayPrologue(false);
                  setScreen('splash');
                } else {
                  setScreen('starter');
                }
              }}
            />
          )}

          {/* 3. LOGIN SCREEN (Server-backed auth + 3 cloud slots) */}
          {screen === 'login' && (
            <LoginScreen
              authUser={authUser}
              authLoading={authLoading}
              initialMode={loginInitialMode}
              serverSlots={serverSlots}
              cachedStore={store}
              onAuthSuccess={(user, slots) => {
                slotEntryEpochRef.current += 1;
                preloadAbortRef.current?.abort();
                setSessionLock(null);
                sessionLockRef.current = null;
                // 主动清扫历史遗留的 localStorage 业务存档与 pendingSync，确立纯云端唯一真源
                clearUserLocalCache(user.id);
                saveSync.reset();
                saveSync.setAccountId(user.id);
                bindPageAccount(user.id);
                setAuthUser(user);
                setServerSlots(slots);
                saveSync.setEnabled(true);
                saveSync.seedSlotVersions(slots);
                saveRef.current = null;
                setSave(null);
                pendingLoadedSaveRef.current = null;
                setStore(createEmptyMemoryStore(readLastSlotPref(user.id)));
              }}
              onLogout={async () => {
                const uid = authUserRef.current?.id;
                if (!(await flushSaveNow())) {
                  showToast('网络有点慢，进度还没存好，等一会儿再退出吧', 3200);
                  return;
                }
                slotEntryEpochRef.current += 1;
                preloadAbortRef.current?.abort();
                tabLockRef.current?.release();
                mpClient.disconnect(1000, 'USER_LOGOUT');
                try {
                  await logoutAccount();
                } catch {
                  // ignore network error on logout
                }
                clearUserLocalCache(uid);
                clearLastSlotPref(uid);
                saveSync.reset();
                saveSync.setAccountId(null);
                bindPageAccount(null);
                setAuthUser(null);
                setServerSlots([null, null, null]);
                setStore(createEmptyMemoryStore());
                saveRef.current = null;
                setSave(null);
                pendingLoadedSaveRef.current = null;
                setLoginInitialMode('login');
                showToast('已退出登录。', 1800);
              }}
              onSelectSlot={async (idx) => {
                audio.playSfx('click');
                const uidBefore = authUserRef.current?.id;
                const entryEpoch = ++slotEntryEpochRef.current;
                // 先把还在路上、还没传上去的进度传完再读云端
                if (!(await saveSync.flushIfDirty())) {
                  if (!sessionLockRef.current) showToast('进度还没保存，请稍后再试。', 3000);
                  return;
                }
                if (
                  sessionLockRef.current ||
                  slotEntryEpochRef.current !== entryEpoch ||
                  authUserRef.current?.id !== uidBefore
                ) {
                  return;
                }
                const res = await fetchSaveSlotBinary(idx);
                const uid = authUserRef.current?.id;
                if (
                  sessionLockRef.current ||
                  slotEntryEpochRef.current !== entryEpoch ||
                  !uid ||
                  uid !== uidBefore
                ) {
                  return;
                }
                tabLockRef.current?.claim(String(uid));
                // 纯云端唯一真源：始终直接载入服务端最新存档，彻底忽略并清理旧浏览器缓存
                clearUserLocalCache(uid);
                writeLastSlotPref(idx, uid);
                const { hydrated, serverName } = applyCloudSlotToSync({
                  slotIndex: idx,
                  cloudVersion: res.version,
                  cloudSaveRaw: res.save,
                  cloudStateHash: res.stateHash,
                  saveSync,
                });
                putMemorySlot(hydrated);
                pendingLoadedSaveRef.current = hydrated;
                pendingSlotIdxRef.current = idx;
                pendingIsNewRef.current = false;
                setPendingSlotIdx(idx);
                setPendingServer(serverName);
                setPendingIsNew(false);
                setScreen('server');
              }}
              onCreateNew={(idx, quwanId) => {
                audio.playSfx('click');
                slotEntryEpochRef.current += 1;
                preloadAbortRef.current?.abort();
                saveSync.dismissConflict();
                pendingLoadedSaveRef.current = null;
                pendingSlotIdxRef.current = idx;
                pendingIsNewRef.current = true;
                setStarterInitialStep('register');
                setPendingSlotIdx(idx);
                setPendingQuwanId(authUserRef.current?.quwanId ?? quwanId);
                setPendingServer('0001 源深镇');
                setPendingIsNew(true);
                setScreen('server');
              }}
              onDeleteSlot={async (slot) => {
                const idx = slot.slotIndex;
                const uid = authUserRef.current?.id;
                if (!uid || !(await saveSync.syncDeleteSlot(idx, slot)) || uid !== authUserRef.current?.id) return;
                setStore((prev) => {
                  const next = removeSlotFromMemoryStore(prev, idx);
                  writeLastSlotPref(next.lastSlotIndex, uid);
                  return next;
                });
                setServerSlots((prev) => {
                  if (prev[idx] !== slot) return prev;
                  const next: SaveSlotsTuple = [...prev] as SaveSlotsTuple;
                  next[idx] = null;
                  return next;
                });
                audio.playSfx('click');
                showToast('角色已删除。', 1800);
              }}
              onBack={() => setScreen('splash')}
            />
          )}

          {/* 4. SERVER SELECT */}
          {screen === 'server' && (
            <ServerSelectScreen
              selectedServer={pendingServer}
              onBack={() => {
                slotEntryEpochRef.current += 1;
                preloadAbortRef.current?.abort();
                pendingLoadedSaveRef.current = null;
                tabLockRef.current?.release();
                saveSync.dismissConflict(pendingSlotIdx);
                setScreen('login');
              }}
              onConfirm={(serverName) => {
                if (sessionLockRef.current) return;
                audio.playSfx('click');
                setPendingServer(serverName);
                const entryEpoch = ++slotEntryEpochRef.current;
                if (pendingIsNew) {
                  runRealPreload({
                    pack: 'boot',
                    title: `正在准备冒险小岛 · ${serverName}`,
                    subtitle: '第一次进图会先存到本地，以后打开秒进不卡顿哦！',
                    isMultiplayerGate: false,
                    onReady: () => {
                      if (
                        sessionLockRef.current ||
                        screenRef.current !== 'server' ||
                        slotEntryEpochRef.current !== entryEpoch
                      ) {
                        return;
                      }
                      setIsReplayPrologue(false);
                      setScreen('prologue');
                    },
                  });
                } else {
                  const targetSlotIdx = pendingSlotIdx;
                  const prepared = prepareServerConfirmSave({
                    pendingLoadedSave: pendingLoadedSaveRef.current,
                    fallbackStoreSlot: storeRef.current.slots[targetSlotIdx],
                    serverName,
                    hasConflict: saveSync.hasConflict(targetSlotIdx),
                  });
                  if (!prepared) {
                    setScreen('login');
                    return;
                  }
                  const { updated, shouldPersistLocal, shouldFlushCloud } = prepared;
                  if (shouldPersistLocal) {
                    pendingLoadedSaveRef.current = updated;
                    putMemorySlot(updated);
                  }
                  if (shouldFlushCloud) {
                    void flushSaveNow(updated);
                  }
                  const enteringPublic = !PRIVATE_SOLO_MAPS.has(updated.mapId);
                  runRealPreload({
                    pack: enteringPublic ? 'all' : 'boot',
                    title: enteringPublic
                      ? `正在准备多人世界 · ${serverName}`
                      : `正在进入 ${serverName}…`,
                    subtitle: enteringPublic
                      ? '先把全部精灵、服装和地图存到本地，遇到小伙伴零卡顿！'
                      : '第一次进图会先存到本地，以后打开秒进不卡顿哦！',
                    extraPaths: collectSaveWarmPaths(updated),
                    isMultiplayerGate: enteringPublic,
                    onReady: () => {
                      const finalized = finalizeServerConfirmOnReady({
                        sessionLocked: Boolean(sessionLockRef.current),
                        currentScreen: screenRef.current,
                        currentEpoch: slotEntryEpochRef.current,
                        expectedEpoch: entryEpoch,
                        pendingLoadedSave: pendingLoadedSaveRef.current,
                        fallbackStoreSlot: storeRef.current.slots[targetSlotIdx],
                        serverName,
                        hasConflict: saveSync.hasConflict(targetSlotIdx),
                      });
                      if (!finalized) return;
                      const {
                        finalSave,
                        shouldPersistLocal: persistFinal,
                        shouldFlushCloud: flushFinal,
                      } = finalized;
                      if (persistFinal) {
                        putMemorySlot(finalSave);
                      }
                      if (flushFinal) {
                        void flushSaveNow(finalSave);
                      }
                      pendingLoadedSaveRef.current = finalSave;
                      saveRef.current = finalSave;
                      setActiveSlotIdx(targetSlotIdx);
                      setSave(finalSave);
                      setActiveModal(null);
                      setDialogue(null);
                      setBattle(null);
                      setTianjiMatch(null);
                      setScreen('world');
                    },
                  });
                }
              }}
            />
          )}

          {/* 5. CHARACTER REGISTER & STARTER 3-CHOICE */}
          {screen === 'starter' && (
            <StarterSelectScreen
              serverName={pendingServer}
              quwanId={authUserRef.current?.quwanId ?? pendingQuwanId}
              initialStep={starterInitialStep}
              submitting={starterSubmitting}
              onBack={() => {
                if (!starterSubmitting) {
                  setStarterInitialStep('register');
                  setScreen('server');
                }
              }}
              onConfirm={({ name, gender, starterId }) => {
                if (starterSubmitting || sessionLockRef.current) return;
                setStarterSubmitting(true);
                const entryEpoch = ++slotEntryEpochRef.current;
                const uid = authUserRef.current?.id;
                const qid = authUserRef.current?.quwanId ?? pendingQuwanId;
                const fresh = createFreshSave(
                  pendingSlotIdx,
                  name,
                  gender,
                  pendingServer,
                  starterId,
                  qid,
                );
                fresh.flags.tutorialStep = 0;
                fresh.flags.xiaowuWarmupDone = false;
                fresh.items = {
                  ...fresh.items,
                  ball_normal: Math.max(10, fresh.items.ball_normal ?? 0),
                  potion_small: Math.max(5, fresh.items.potion_small ?? 0),
                  donut_small: Math.max(2, fresh.items.donut_small ?? 0),
                  status_cure: Math.max(2, fresh.items.status_cure ?? 0),
                };
                setActiveSlotIdx(pendingSlotIdx);
                const starterName = getSpecies(starterId).name;
                trackEvent('starter_pick', {
                  mapId: 'home',
                  tutorialStep: 0,
                  meta: { starterId, gender },
                });

                void (async () => {
                  try {
                    let createdSave: SaveSlot = fresh;
                    if (authUserRef.current) {
                      try {
                        const createRes = await createServerSaveSlot(pendingSlotIdx, {
                          playerName: name,
                          gender,
                          serverName: pendingServer,
                          starterId,
                        });
                        if (sessionLockRef.current) {
                          setStarterSubmitting(false);
                          return;
                        }
                        const serverSave = refreshDailyIfNeeded(ensureV3State(createRes.save));
                        createdSave = serverSave;
                        saveSync.adoptServerVersion(
                          createRes.slotIndex,
                          createRes.version,
                          serverSave,
                          createRes.stateHash,
                        );
                        putMemorySlot(serverSave);
                        writeLastSlotPref(createRes.slotIndex, uid);
                        try {
                          const listRes = await fetchSaves();
                          setServerSlots(listRes.slots);
                        } catch {
                          // ignore summary refresh failure
                        }
                      } catch (err) {
                        if (
                          sessionLockRef.current ||
                          (isApiError(err) && err.status === 401 && err.code === 'SESSION_REPLACED')
                        ) {
                          setStarterSubmitting(false);
                          return;
                        }
                        const canFallbackPut =
                          isApiError(err) && (err.status === 404 || err.status === 405);
                        if (canFallbackPut) {
                          const syncRes = await saveSync.syncCreateSlot(pendingSlotIdx, fresh);
                          if (!syncRes.ok) {
                            setStarterSubmitting(false);
                            showToast(
                              syncRes.error || '网络有点慢，创建角色没成功，请稍后再试哦！',
                              3200,
                            );
                            return;
                          }
                          putMemorySlot(fresh);
                          writeLastSlotPref(pendingSlotIdx, uid);
                          try {
                            const listRes = await fetchSaves();
                            setServerSlots(listRes.slots);
                          } catch {
                            // ignore summary refresh failure
                          }
                        } else {
                          setStarterSubmitting(false);
                          showToast(
                            isApiError(err)
                              ? err.message || '创建角色失败，请稍后再试'
                              : '网络开小差啦，创建角色没成功，请检查网络后再试哦！',
                            3200,
                          );
                          return;
                        }
                      }
                    } else {
                      putMemorySlot(fresh);
                    }

                    if (sessionLockRef.current || slotEntryEpochRef.current !== entryEpoch) {
                      setStarterSubmitting(false);
                      return;
                    }
                    runRealPreload({
                      pack: 'boot',
                      title: `欢迎来到源深镇，${createdSave.playerName}！`,
                      subtitle: '正在把小屋和初始伙伴存到本地，马上出发！',
                      extraPaths: collectSaveWarmPaths(createdSave, 'home'),
                      isMultiplayerGate: false,
                      onReady: () => {
                        setStarterSubmitting(false);
                        if (
                          sessionLockRef.current ||
                          screenRef.current !== 'starter' ||
                          slotEntryEpochRef.current !== entryEpoch
                        ) {
                          return;
                        }
                        saveRef.current = createdSave;
                        setSave(createdSave);
                        setActiveModal(null);
                        setBattle(null);
                        setTianjiMatch(null);
                        setScreen('world');
                        showUnlockBanner(`获得初始伙伴【${starterName}】Lv.5！`, 2800);
                        showLootToast(
                          `新手补给：精灵球×${createdSave.items.ball_normal ?? 5} · 恢复药×${createdSave.items.potion_small ?? 3} · 2,000 珍珠！`,
                          'bag',
                          3800,
                        );
                        window.setTimeout(
                          () => triggerBedroomWelcome(createdSave.playerName, starterName),
                          420,
                        );
                      },
                    });
                  } catch {
                    setStarterSubmitting(false);
                  }
                })();
              }}
            />
          )}

          {/* 6. MAIN PLAYABLE WORLD + AUTHENTIC 2013 HUD */}
          {screen === 'world' && save && (
            <>
              <WorldStage
                festival={festivalRecord}
                invitation={invitation?.epoch === slotEntryEpochRef.current ? invitation.guest : undefined}
                onInvitationSettled={finishInvite}
                map={currentMap}
                save={save}
                activeQuest={activeQuest}
                hideMode={hideMode}
                tutorialStep={tutorialStep}
                captureGuideSpeciesId={captureGuideSpeciesId}
                remoteFeed={authUser && !PRIVATE_SOLO_MAPS.has(save.mapId) ? mpClient : undefined}
                selfPlayerId={mpSnap.selfPlayerId}
                onClickRemotePlayer={handleClickRemotePlayer}
                remoteChatBubbles={mpSnap.remoteChatBubbles}
                onPortal={p => p.lockedHint
                  ? setActiveModal({kind:'world_map',preview:'saifan'})
                  : travelToMap(p.targetMap, p.targetX, p.targetY)}
                onTalkNpc={handleTalkNpc}
                onEngageWild={handleEngageWild}
                onEasterEgg={handleEasterEgg}
                onHotSpringTick={handleHotSpringTick}
                hotSpringSoak={{
                  active: hotSpringSoak.active,
                  elapsedSec: hotSpringSoak.elapsedSec,
                  totalSec: hotSpringSoak.totalSec,
                  canSoakToday: canSoakHotSpringToday,
                  monthlyRemaining: v3?.hotSpring.monthlyRemaining ?? 30,
                }}
                onOpenHotSpringModal={() => {
                  audio.playSfx('click');
                  setActiveModal({ kind: 'hotspring_sign' });
                }}
                onCancelHotSpringSoak={cancelHotSpringSoak}
                onCatchMonkeyGift={handleCatchMonkeyGift}
                hasDailySummonReady={hasDailySummonReady}
                onTriggerManorHotspot={handleTriggerManorHotspot}
                onClickDisplaySprite={handleClickDisplaySprite}
                onPetFollower={(spName) => showToast(`【${spName}】开心地转了个圈，亲密度满满！`, 1900)}
                onHomeShortcut={handleHomeShortcut}
                onOpenHomeFeature={handleOpenHomeFeature}
                onToast={showToast}
                onPositionChange={(pos) => {
                  persistPlayerPosition(pos, false);
                }}
                onMotionChange={(motion) => {
                  motionRef.current = {
                    facing: motion.facing,
                    dirY: motion.dirY,
                    moving: motion.moving,
                  };
                  if (!motion.moving) {
                    persistPlayerPosition({ x: motion.x, y: motion.y }, true);
                  }
                  if (authUserRef.current && saveRef.current && !PRIVATE_SOLO_MAPS.has(saveRef.current.mapId)) {
                    mpClient.sendMove({
                      mapId: saveRef.current.mapId,
                      x: motion.x,
                      y: motion.y,
                      facing: motion.facing,
                      dirY: motion.dirY,
                      moving: motion.moving,
                    });
                  }
                }}
                playerChatBubble={chatBubbleText}
                disabled={Boolean(activeModal || dialogue || battle || megaCinema || loadingState || assetLoading)}
                handleRef={worldRef}
              />

              {!battle && !dialogue && !megaCinema && !assetLoading && !loadingState &&
                (!activeModal || activeModal.kind==='island') && tourOpen &&
                (isIsland(save.mapId) || currentMap.isTownDreamCatch) &&
                <IslandHost key={save.mapId+(activeModal?.mode??'')} save={save} now={quotaHook.displayNowMs}
                  mode={activeModal?.mode??null} actions={authoritativeAction} update={updateSave}
                  open={mode=>setActiveModal(mode?{kind:'island',mode}:null)}
                  startGym={launchGymBattle} startDream={handleStartDreamBattle} toast={showToast}
                  canBattle={()=> {
                    if (!save.party.some(p=>p.hp>0)) { showToast('先用治疗仪恢复伙伴体力吧！'); return false; }
                    return canEnterCapture();
                  }}
                  startBattle={(config,nextDuel)=>{setActiveModal(null);setBattle({config,nextDuel});}} />}
              {/* Authentic Sunny Ghibli HUD: Delegated HomeHud vs Cozy Manor vs Overworld */}
              {!battle && !megaCinema && (() => {
                if (save.mapId === 'home') {
                  return (
                    <>
                      <HomeHud
                        tutorialStep={tutorialStep}
                        guidesSkipped={guidesSkipped}
                        activeQuest={activeQuest}
                        currentTutDef={currentTutDef}
                        dialogueOpen={Boolean(dialogue)}
                        hideMode={hideMode}
                        onCycleHideMode={() => {
                          const next = ((hideMode + 1) % 3) as 0 | 1 | 2;
                          setHideMode(next);
                          showToast(
                            next === 0 ? '显示全部训练师' : next === 1 ? '仅显示自己与伙伴' : '隐藏其他训练师',
                            1500,
                          );
                        }}
                        onlineHereCount={onlineHereCount}
                        mpConnected={mpSnap.status === 'connected'}
                        authUser={Boolean(authUser)}
                        syncStatus={syncSnap.status}
                        onRetrySync={() => {
                          void saveSync.flushSave(saveRef.current).then((ok) => {
                            if (ok) showToast('进度已恢复保存！', 1800);
                          });
                        }}
                        muted={muted}
                        onToggleMute={handleToggleMute}
                        isFullscreen={isFullscreen}
                        mobileFullscreen={isMobileDevice && !isPortrait && !isFullscreen && !activeModal && !assetLoading}
                        onToggleFullscreen={handleToggleFullscreen}
                        unlockedSet={unlockedSet}
                        isFreshBadge={(key) => isFreshBadge(key as FeatureGateKey)}
                        openLockedOrModal={openLockedOrModal}
                        claimableGoals={claimableGoals}
                        activityScore={activityScore}
                        hasClaimableActivityChest={hasClaimableActivityChest}
                        unreadMailCount={unreadMailCount}
                        hasDailySummonReady={hasDailySummonReady}
                        quwanTimesUnread={Boolean(v3 && !v3.quwanTimes.claimedP2)}
                        incomingFriendCount={incomingFriendCount}
                        unreadWorldChatCount={unreadWorldChatCount}
                        onOpenWorldChat={() => {
                          setChatChannel('world');
                          setShowChatDrawer((v) => !v);
                        }}
                        onOpenModal={(modal) => {
                          if (modal?.kind === 'feedback') {
                            trackEvent('feedback_open', { mapId: save.mapId, tutorialStep });
                          }
                          setDialogue(null);
                          if (modal?.kind === 'pvp' && !isPackMarkedReady('multiplayer')) {
                            runRealPreload({
                              pack: 'all',
                              title: '正在准备趣丸竞技场资源…',
                              subtitle: '先把全部 166 只精灵和竞技场画面存到本地，联机对战零卡顿！',
                              extraPaths: ['./assets/maps/battle_pvp_arena_ghibli.jpg'],
                              isMultiplayerGate: true,
                              onReady: () => setActiveModal(modal),
                            });
                            return;
                          }
                          setActiveModal(modal);
                        }}
                        onTravelToMap={(mapId) => travelToMap(mapId)}
                        onGoQuest={handleGoQuest}
                        onShowToast={showToast}
                      />

                      {/* Non-blocking gentle FTUE guide strip */}
                      {worldSpotlight && (
                        <TutorialSpotlight
                          target={worldSpotlight.target}
                          message={worldSpotlight.message}
                          allowBackdropPassThrough
                          onSkipGuides={handleSkipGuides}
                        />
                      )}

                      {authUser && showChatDrawer && !dialogue && !activeModal && (
                        <LiveChatDrawer
                          open={showChatDrawer}
                          channel="world"
                          onChangeChannel={(ch) => setChatChannel(ch)}
                          mapName={currentMap.name}
                          isPrivateMap
                          mapMessages={mpSnap.mapChatMessages}
                          worldMessages={mpSnap.worldChatMessages}
                          selfQuwanId={authUser.quwanId}
                          cozyPlacement
                          onSendMessage={(text) => handleSubmitChat(text)}
                          onClose={() => setShowChatDrawer(false)}
                          onClickSender={(quwanId) => {
                            setShowChatDrawer(false);
                            setActiveModal({ kind: 'trainer_card', quwanId, nickname: '训练师' });
                          }}
                        />
                      )}
                    </>
                  );
                }

                const isCozyRoomHud = save.mapId === 'manor';
                const hudMapTitle = save.mapId === 'manor' ? '庄园' : currentMap.name;
                const compactDateText = formatQuwanDate(retroDateEgg, calendarMode, simDayOffset).replace(
                  /^趣丸历\s*/,
                  '',
                );
                const honorVipLv = v3?.honorVip.level ?? 0;

                return (
                  <>
                    {/* SHARED TOP-CENTER: Slim Map Bar + Round Endcaps */}
                    <div className="hud-map-center">
                      <div className="h13-map-row">
                        <div className="hud-map-pill">
                          <button
                            type="button"
                            className={
                              authUser && mpSnap.status === 'connected' && !PRIVATE_SOLO_MAPS.has(save.mapId)
                                ? 'hud-people-pill tabular'
                                : 'hud-circle-btn'
                            }
                            onClick={() => {
                              const next = ((hideMode + 1) % 3) as 0 | 1 | 2;
                              setHideMode(next);
                              audio.playSfx('click');
                              showToast(
                                next === 0 ? '显示全部训练师' : next === 1 ? '仅显示自己与伙伴' : '隐藏其他训练师',
                                1500,
                              );
                            }}
                            aria-label="切换显示模式"
                            title={
                              authUser && mpSnap.status === 'connected'
                                ? `同图在线 ${onlineHereCount} 位训练师 · 点击切换视野显示`
                                : '切换视野显示'
                            }
                          >
                            <HandPaintedIcon
                              name={hideMode === 0 ? 'eyeAll' : hideMode === 1 ? 'eyeSelf' : 'eyeNone'}
                              size={13}
                            />
                            {authUser && mpSnap.status === 'connected' && !PRIVATE_SOLO_MAPS.has(save.mapId) && (
                              <span>{onlineHereCount}</span>
                            )}
                          </button>

                          <span className="h13-map-name" title={currentMap.name}>
                            {hudMapTitle}
                          </span>

                          {authUser && (syncSnap.status === 'offline' || syncSnap.status === 'conflict') && (
                            <button
                              type="button"
                              className="hud-sync-warn-btn"
                              onClick={() => {
                                audio.playSfx('click');
                                void saveSync.flushSave(saveRef.current).then((ok) => {
                                  if (ok) showToast('进度已恢复保存！', 1800);
                                });
                              }}
                              aria-label={syncSnap.status === 'conflict' ? '存档保存提醒' : '暂未联网保存'}
                              title={
                                syncSnap.status === 'conflict'
                                  ? '冒险进度在另一处有更新，点这里重新保存'
                                  : '网络有点波动，点这里重新保存进度'
                              }
                            >
                              <HandPaintedIcon name="cloudSync" size={12.5} color="#FCD34D" />
                            </button>
                          )}

                          <button
                            type="button"
                            className="hud-circle-btn"
                            onClick={handleToggleMute}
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

                        {/* Radiant enamel satellite buttons beside the map capsule */}
                        <div className="h13-pill-sats">
                          <button
                            type="button"
                            className="h13-pill-sat h13-pill-sat--updates"
                            onClick={() => {
                              audio.playSfx('click');
                              setActiveModal({ kind: 'updates' });
                            }}
                            aria-label="更新公告"
                            title="更新公告 · 查看最新冒险资讯"
                          >
                            <HandPaintedIcon name="megaphone" size={16} color="#FFFDF2" />
                          </button>
                          <button
                            type="button"
                            className="h13-pill-sat h13-pill-sat--feedback"
                            onClick={() => {
                              audio.playSfx('click');
                              trackEvent('feedback_open', { mapId: save.mapId, tutorialStep });
                              setActiveModal({ kind: 'feedback' });
                            }}
                            aria-label="意见信箱"
                            title="意见信箱 · 写建议/报问题"
                          >
                            <HandPaintedIcon name="feedbackQuill" size={16} color="#FFFDF2" />
                          </button>
                          {isCozyRoomHud && authUser && tutorialStep >= 6 && (
                            <button
                              type="button"
                              className="h13-pill-sat"
                              onClick={() => {
                                audio.playSfx('click');
                                setChatChannel('world');
                                setShowChatDrawer((v) => !v);
                              }}
                              aria-label={showChatDrawer ? '收起世界聊天' : '打开世界聊天'}
                              title="世界聊天 · 和全岛训练师打招呼"
                              style={{
                                fontSize: 10.5,
                                fontWeight: 900,
                                color: '#2B1203',
                                position: 'relative',
                              }}
                            >
                              聊
                            </button>
                          )}
                          {isCozyRoomHud && (
                            <button
                              type="button"
                              className="h13-pill-sat is-gear"
                              onClick={() => {
                                audio.playSfx('click');
                                setActiveModal({ kind: 'settings' });
                              }}
                              aria-label="游戏设置"
                              title="游戏设置"
                            >
                              <img src={assetUrl(UI_ICONS.gearBronze)} alt="设置" draggable={false} />
                            </button>
                          )}
                          {(isFullscreen || (isMobileDevice && !isPortrait && !activeModal && !assetLoading)) && (
                            <button
                              type="button"
                              className="h13-pill-sat world-fullscreen"
                              onClick={handleToggleFullscreen}
                              aria-label={isFullscreen ? '退出全屏' : '全屏游玩'}
                              title={isFullscreen ? '退出全屏' : '全屏游玩'}
                            >
                              <HandPaintedIcon name={isFullscreen ? 'fullscreenExit' : 'fullscreenEnter'} size={21} color="#35200F" />
                            </button>
                          )}
                        </div>
                      </div>

                      {tutorialStep >= 6 && !isCozyRoomHud && (
                        <div className="hud-event-ticker">{getTodayEventText(quotaHook.displayDate)}</div>
                      )}
                    </div>

                    {isCozyRoomHud ? (
                      <>
                        {/* 精灵庄园 Frameless HUD */}
                          {!dialogue && (
                            <div className="h13-room-tl" aria-label="庄园日常入口">
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setActiveModal({ kind: 'daily_activity', initialTab: 'activity' });
                                }}
                                title="每日活跃度宝箱与荣誉 VIP"
                              >
                                {hasClaimableActivityChest && (
                                  <span className="h13-icon-dot" aria-label="有可领取活跃宝箱" />
                                )}
                                <img src={assetUrl(UI_ICONS.blessingStar)} alt="活跃" draggable={false} />
                                <span className="flash-icon-label">活跃</span>
                                <span className={`h13-sub-tag tabular${hasClaimableActivityChest ? ' is-ready' : ''}`}>
                                  {activityScore}/100
                                </span>
                              </button>
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setActiveModal({ kind: 'home', tab: 'daily' });
                                }}
                                title="每日温度计签到与福利"
                              >
                                <img src={assetUrl(UI_ICONS.thermo)} alt="温度计" draggable={false} />
                                <span className="flash-icon-label">温度计</span>
                                <span className="h13-sub-tag">签到</span>
                              </button>
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setActiveModal({ kind: 'quwan_times' });
                                }}
                                title="《趣丸时报》每周小明星"
                              >
                                {v3 && !v3.quwanTimes.claimedP2 && (
                                  <span className="flash-new-sticker">NEW</span>
                                )}
                                <img src={assetUrl(UI_ICONS.times)} alt="时报" draggable={false} />
                                <span className="flash-icon-label">时报</span>
                              </button>
                              {tutorialStep >= 6 && unreadMailCount > 0 && (
                                <MailAlertEnvelopeButton
                                  unreadCount={unreadMailCount}
                                  placement="manor"
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setActiveModal({ kind: 'mailbox' });
                                  }}
                                />
                              )}
                            </div>
                          )}

                          <div className="hud-top-right-icons">
                            <button
                              type="button"
                              className="hud-float-icon-btn"
                              onClick={() => {
                                audio.playSfx('click');
                                setActiveModal({ kind: 'goals' });
                              }}
                              title="训练师目标"
                            >
                              {claimableGoals > 0 && (
                                <span className="flash-new-sticker tabular">{claimableGoals}</span>
                              )}
                              <img src={assetUrl(UI_ICONS.goal)} alt="目标" draggable={false} />
                              <span className="flash-icon-label">目标</span>
                              {claimableGoals > 0 && <span className="h13-sub-tag is-ready">可领取</span>}
                            </button>
                            <button
                              type="button"
                              className="hud-float-icon-btn"
                              onClick={() => openLockedOrModal('pokedex', () => setActiveModal({ kind: 'pokedex' }))}
                              title="精灵图鉴 (K)"
                            >
                              <img src={assetUrl(UI_ICONS.pokedex)} alt="图鉴" draggable={false} />
                              <span className="flash-icon-label">图鉴</span>
                            </button>
                            <button
                              type="button"
                              className="hud-float-icon-btn"
                              onClick={() => {
                                audio.playSfx('click');
                                setActiveModal({ kind: 'home', tab: 'daily' });
                              }}
                              title="每日签到福利"
                            >
                              <img src={assetUrl(UI_ICONS.signin)} alt="福利" draggable={false} />
                              <span className="flash-icon-label">福利</span>
                            </button>
                          </div>

                          {!dialogue && (
                            <div className="h13-room-br" aria-label="庄园快捷栏">
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setActiveModal({ kind: 'summon_circle' });
                                }}
                                title="每日精灵召唤阵"
                              >
                                {hasDailySummonReady && <span className="flash-new-sticker">NEW</span>}
                                <img src={assetUrl(UI_ICONS.summon)} alt="召唤" draggable={false} />
                                <span className="flash-icon-label">召唤</span>
                              </button>
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => openLockedOrModal('world_map', () => setActiveModal({ kind: 'world_map' }))}
                                aria-label="打开大地图"
                                title="打开大地图 (M)"
                              >
                                <img src={assetUrl(UI_ICONS.compass)} alt="地图" draggable={false} />
                                <span className="flash-icon-label">地图</span>
                              </button>
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => openLockedOrModal('bag_sprite', () => setActiveModal({ kind: 'party' }))}
                                title="精灵背包 (P)"
                              >
                                <img src={assetUrl(UI_ICONS.party)} alt="精灵" draggable={false} />
                                <span className="flash-icon-label">精灵</span>
                              </button>
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setActiveModal({ kind: 'shop', tab: 'bag' });
                                }}
                                title="我的背包 (B)"
                              >
                                <img src={assetUrl(UI_ICONS.bag)} alt="背包" draggable={false} />
                                <span className="flash-icon-label">背包</span>
                              </button>
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => openLockedOrModal('shop', () => setActiveModal({ kind: 'shop', tab: 'shop' }))}
                                title="道具商城"
                              >
                                <span className="h13-shop-tag" aria-hidden="true">SHOP</span>
                                <img src={assetUrl(UI_ICONS.shop)} alt="商城" draggable={false} />
                                <span className="flash-icon-label">商城</span>
                              </button>
                            </div>
                          )}
                        </>
                    ) : (
                      /* ================================================================
                         BRANCH B: 1:1 2013 OVERWORLD HUD (城镇 / 野外 / 道馆)
                         Matches world_03_town_hud_201402_234780.png!
                         ================================================================ */
                      <>
                        {/* TOP-LEFT: 70px Round Avatar + 友 Badge + Bronze Gear + Slanted 行动力 + 战斗力 */}
                        <div className="hud-avatar-wrap">
                          <div className="h13-avatar-slot">
                            <button
                              type="button"
                              className="hud-avatar-ring"
                              onClick={() => {
                                audio.playSfx('click');
                                setActiveModal({
                                  kind: 'trainer_card',
                                  quwanId: authUser?.quwanId || save.quwanId,
                                  nickname: save.playerName,
                                });
                              }}
                              title={`${save.playerName} · 趣丸号 ${authUser?.quwanId || save.quwanId} · 点击查看训练师名片`}
                              aria-label="训练师头像"
                            >
                              <img
                                src={assetUrl(heroAvatarSrc)}
                                alt={save.playerName}
                                draggable={false}
                                style={{
                                  width: '122%',
                                  height: '122%',
                                  objectFit: 'cover',
                                  objectPosition: '50% 10%',
                                  marginLeft: '-11%',
                                  marginTop: '2px',
                                }}
                              />
                            </button>
                            {tutorialStep < 6 && (
                            <button
                              type="button"
                              className={`h13-avatar-friend${unreadMailCount > 0 ? ' is-unread' : ''}`}
                              onClick={() => {
                                audio.playSfx('click');
                                setActiveModal({ kind: 'mailbox' });
                              }}
                              aria-label={unreadMailCount > 0 ? `精灵信箱（${unreadMailCount} 封未读）` : '精灵信箱'}
                              title={unreadMailCount > 0 ? `精灵信箱（${unreadMailCount} 封未读）` : '精灵信箱'}
                            >
                              信
                              {unreadMailCount > 0 && (
                                <span className="h13-avatar-mail-badge tabular" aria-hidden="true">
                                  {unreadMailCount > 99 ? '99+' : unreadMailCount}
                                </span>
                              )}
                            </button>
                            )}
                            <button
                              type="button"
                              className="h13-avatar-gear"
                              onClick={() => {
                                audio.playSfx('click');
                                setActiveModal({ kind: 'settings' });
                              }}
                              aria-label="游戏设置"
                              title="游戏设置"
                            >
                              <img src={assetUrl(UI_ICONS.gearBronze)} alt="设置" draggable={false} />
                            </button>
                          </div>

                          <div style={{ display: 'flex', flexDirection: 'column', gap: 1, paddingTop: 2 }}>
                            <div className="h13-meta-row tabular">
                              <span className="h13-date-text">{compactDateText}</span>
                            </div>

                            <div className="hud-stamina-strip" title={`${save.playerName} · 当前行动力 ${save.stamina}/${save.maxStamina}`}>
                              <div className="h13-stamina-row">
                                <span className="h13-stamina-label">行动力</span>
                                <span className="h13-stamina-box tabular">
                                  {save.stamina}/{save.maxStamina}
                                </span>
                              </div>
                              <div className="h13-stamina-bar">
                                <div className="h13-stamina-fill" style={{ width: `${staminaPct}%` }} />
                              </div>
                            </div>

                            <button
                              type="button"
                              className="h13-cp-ribbon tabular"
                              onClick={() => {
                                audio.playSfx('click');
                                setActiveModal({ kind: 'daily_activity', initialTab: 'vip' });
                              }}
                              title="查看战斗力与荣誉 VIP"
                            >
                              战斗力: {trainerCp.toLocaleString()}
                            </button>
                          </div>
                        </div>

                        {/* TOP-LEFT BELOW AVATAR: FTUE "即将开启" OR Lightweight Green-Underlined 3-Line Strip */}
                        {!dialogue && (
                          tutorialStep < 6 ? (
                            <button
                              type="button"
                              className="hud-upcoming-box"
                              onClick={() => {
                                audio.playSfx('click');
                                showToast(currentTutDef.hint, 3600);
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
                                {callout.heading}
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
                                {callout.title}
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
                          ) : (
                            <>
                              {/* TOP-LEFT CURRENCY ONLY (Feedback #37-7: cleanly separated from daily/social tools!) */}
                              <div className="h13-curr-only-pill tabular" aria-label="持有货币">
                                <span className="h13-mini-curr" title="珍珠">
                                  <PearlDot size={12} />
                                  {save.pearls.toLocaleString()}
                                </span>
                                <span className="h13-curr-sep" aria-hidden="true" />
                                <span className="h13-mini-curr" title="邮票">
                                  <StampBadge size={12} />
                                  {save.stamps}
                                </span>
                              </div>
                              {/* TOP-RIGHT SECONDARY UTILITY STRIP: Daily Activity, Times, Mail, Friends, Leaderboard */}
                              <div className="h13-tr-util-strip" aria-label="日常与社交快捷栏">
                                <button
                                  type="button"
                                  className="h13-tr-util-pill tabular"
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setActiveModal({ kind: 'daily_activity', initialTab: 'activity' });
                                  }}
                                  title="每日活跃度宝箱与荣誉 VIP"
                                >
                                  <img src={assetUrl(UI_ICONS.blessingStar)} alt="" draggable={false} />
                                  <span>活跃 {activityScore}</span>
                                  {hasClaimableActivityChest && (
                                    <span className="h13-dot-green" aria-label="有可领取活跃宝箱" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="h13-tr-util-pill"
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setActiveModal({ kind: 'quwan_times' });
                                  }}
                                  title="《趣丸时报》每周小明星"
                                >
                                  <img src={assetUrl(UI_ICONS.times)} alt="" draggable={false} />
                                  <span>时报</span>
                                  {v3 && !v3.quwanTimes.claimedP2 && <span className="h13-tag-new">NEW</span>}
                                </button>
                                <button
                                  type="button"
                                  className={`h13-tr-util-pill${unreadMailCount > 0 ? ' is-mail-unread' : ''}`}
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setActiveModal({ kind: 'mailbox' });
                                  }}
                                  title="新消息 · 精灵邮箱"
                                >
                                  <img src={assetUrl(UI_ICONS.mailbox)} alt="" draggable={false} />
                                  <span>邮箱</span>
                                  {unreadMailCount > 0 && (
                                    <span className="h13-tag-mail tabular">
                                      {unreadMailCount > 99 ? '99+' : unreadMailCount}
                                    </span>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="h13-tr-util-pill"
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setActiveModal({ kind: 'friends' });
                                  }}
                                  title="好友列表与小屋串门"
                                >
                                  <span>好友</span>
                                  {incomingFriendCount > 0 && (
                                    <span className="h13-tag-mail tabular">
                                      {incomingFriendCount > 9 ? '9+' : incomingFriendCount}
                                    </span>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="h13-tr-util-pill"
                                  onClick={() => {
                                    audio.playSfx('click');
                                    setActiveModal({ kind: 'leaderboard' });
                                  }}
                                  title="趣丸岛全服荣誉榜"
                                >
                                  <span>榜单</span>
                                </button>
                              </div>
                            </>
                          )
                        )}

                        {/* TOP-RIGHT L-SHAPE: Horizontal Row */}
                        <div className="hud-top-right-icons">
                          {unlockedSet.has('battle_center') && (
                            <button
                              type="button"
                              className="hud-float-icon-btn"
                              onClick={() => openLockedOrModal('battle_center', () => travelToMap('battle_center'))}
                              title="前往对战中心"
                            >
                              {isFreshBadge('battle_center') && <span className="flash-new-sticker">NEW</span>}
                              <img src={assetUrl(UI_ICONS.challenge)} alt="挑战" draggable={false} />
                              <span className="flash-icon-label">挑战</span>
                            </button>
                          )}

                          {unlockedSet.has('quiz') && (
                            <button
                              type="button"
                              className="hud-float-icon-btn"
                              onClick={() => openLockedOrModal('quiz', () => setActiveModal({ kind: 'quiz' }))}
                              title="趣味答题"
                            >
                              {isFreshBadge('quiz') && <span className="flash-new-sticker">NEW</span>}
                              <img src={assetUrl(UI_ICONS.quiz)} alt="答题" draggable={false} />
                              <span className="flash-icon-label">答题</span>
                            </button>
                          )}

                          {tutorialStep >= 1 && (
                            <button
                              type="button"
                              className="hud-float-icon-btn"
                              onClick={() => {
                                audio.playSfx('click');
                                setActiveModal({ kind: 'goals' });
                              }}
                              title="训练师目标"
                            >
                              {claimableGoals > 0 && (
                                <span className="flash-new-sticker tabular">{claimableGoals}</span>
                              )}
                              <img src={assetUrl(UI_ICONS.goal)} alt="目标" draggable={false} />
                              <span className="flash-icon-label">目标</span>
                              {claimableGoals > 0 && tutorialStep >= 6 && (
                                <span className="h13-sub-tag is-ready">可领取</span>
                              )}
                            </button>
                          )}

                          <button
                            type="button"
                            className="hud-float-icon-btn"
                            onClick={() => {
                              audio.playSfx('click');
                              setActiveModal({ kind: 'home', tab: 'daily' });
                            }}
                            title="每日签到与温度计福利"
                          >
                            <img src={assetUrl(UI_ICONS.signin)} alt="福利" draggable={false} />
                            <span className="flash-icon-label">福利</span>
                            {tutorialStep >= 6 && <span className="h13-sub-tag">签到</span>}
                          </button>
                        </div>

                        {/* TOP-RIGHT L-SHAPE: Right-Edge Vertical Column (活动 / 背包 / 图鉴) */}
                        {!dialogue && (tutorialStep >= 6 || unlockedSet.has('bag_sprite') || unlockedSet.has('pokedex')) && (
                          <div
                            className={`h13-room-right-col${worldSpotlight ? ' has-skip-guide' : ''}`}
                            aria-label="右侧快捷入口"
                          >
                            {tutorialStep >= 6 && (
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setActiveModal({ kind: 'activities_hub', initialTab: 'meicaolu' });
                                }}
                                title="美草鹿传说 · 仙女龙 · 气象馆 · 翻翻乐 · 幻梦空间"
                              >
                                <img src={assetUrl(UI_ICONS.blessingStar)} alt="活动" draggable={false} />
                                <span className="flash-icon-label">活动</span>
                              </button>
                            )}
                            {unlockedSet.has('bag_sprite') && (
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setActiveModal({ kind: 'shop', tab: 'bag' });
                                }}
                                title="我的背包 (B)"
                              >
                                <img src={assetUrl(UI_ICONS.bag)} alt="背包" draggable={false} />
                                <span className="flash-icon-label">背包</span>
                              </button>
                            )}
                            {unlockedSet.has('pokedex') && (
                              <button
                                type="button"
                                className="hud-float-icon-btn"
                                onClick={() => openLockedOrModal('pokedex', () => setActiveModal({ kind: 'pokedex' }))}
                                title="精灵图鉴 (K)"
                              >
                                {isFreshBadge('pokedex') && <span className="flash-new-sticker">NEW</span>}
                                <img src={assetUrl(UI_ICONS.pokedex)} alt="图鉴" draggable={false} />
                                <span className="flash-icon-label">图鉴</span>
                              </button>
                            )}
                          </div>
                        )}

                        {/* BOTTOM-RIGHT: Frameless Xiaowu Bust + Warm Cream-Gold GO 剧情 Arrow */}
                        {!dialogue && (
                          <div className="hud-go-cluster">
                            {tutorialStep >= 6 && !worldSpotlight && (
                              <div className="hud-xiaowu-bubble">{goBubbleText}</div>
                            )}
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
                                onClick={handleGoQuest}
                                title={activeQuest ? activeQuest.objective : '查看世界地图'}
                              >
                                <span>GO 剧情</span>
                              </button>
                            </div>
                          </div>
                        )}

                        {/* BOTTOM OVERWORLD DOCK (hidden cleanly during active dialogue — zero clipped sliver below dialogue frame) */}
                        {!dialogue && (
                          <>
                        {/* BOTTOM-LEFT DOCK: 2013 Cool Charcoal-Silver Bar + VIP Tag + Pure White Chat Input */}
                        <div className="hud-dock-left" aria-hidden="true" />
                        <div className="hud-dock-left-content">
                          <button
                            type="button"
                            className="h13-vip-badge tabular"
                            onClick={() => {
                              audio.playSfx('click');
                              setActiveModal({ kind: 'daily_activity', initialTab: 'vip' });
                            }}
                            title="查看荣誉 VIP 与每日活跃奖励"
                          >
                            {honorVipLv > 0 ? `VIP${honorVipLv}` : 'VIP'}
                          </button>

                          <div className="h13-chat-wrap" ref={chatWrapRef}>
                            {authUser && (
                              <button
                                type="button"
                                className="h13-chat-channel-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setChatChannel((prev) => (prev === 'map' ? 'world' : 'map'));
                                }}
                                aria-label={
                                  chatChannel === 'world'
                                    ? '当前世界频道，点击切换同图频道'
                                    : '当前同图频道，点击切换世界频道'
                                }
                                title={
                                  chatChannel === 'world'
                                    ? '当前：世界频道（点击切换同图）'
                                    : '当前：同图频道（点击切换世界）'
                                }
                                style={{
                                  flexShrink: 0,
                                  height: 22,
                                  padding: '2px 5px',
                                  borderRadius: 9,
                                  border: '1.8px solid #1E0B03',
                                  background:
                                    chatChannel === 'world'
                                      ? 'linear-gradient(180deg, #FFE887 0%, #F2A827 100%)'
                                      : 'linear-gradient(180deg, #D9F7FF 0%, #8BD8F8 100%)',
                                  color: '#2B1203',
                                  fontSize: 10.5,
                                  fontWeight: 900,
                                  lineHeight: 1,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.78)',
                                }}
                              >
                                {chatChannel === 'world' ? '世界' : '同图'}
                              </button>
                            )}
                            <input
                              type="text"
                              className="h13-chat-input"
                              value={chatDraft}
                              maxLength={80}
                              placeholder={
                                authUser
                                  ? chatChannel === 'world'
                                    ? '世界喊话，回车发送...'
                                    : '同图聊天…'
                                  : '说点什么…'
                              }
                              aria-label="聊天输入框"
                              style={
                                authUser
                                  ? { flex: '1 1 0', minWidth: 0, width: 'auto', padding: '0 9px' }
                                  : undefined
                              }
                              onChange={(e) => setChatDraft(e.target.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') {
                                  if (e.nativeEvent.isComposing) return;
                                  e.preventDefault();
                                  handleSubmitChat();
                                } else if (e.key === 'Escape') {
                                  if (e.nativeEvent.isComposing) return;
                                  e.preventDefault();
                                  setShowEmoteMenu(false);
                                  e.currentTarget.blur();
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="h13-chat-send"
                              onClick={() => handleSubmitChat()}
                              aria-label="发送气泡消息"
                              title="发送头顶气泡"
                            >
                              <svg width={24} height={24} viewBox="0 0 24 24" aria-hidden="true">
                                <path
                                  d="M20.5 5.5v4.8c0 3.3-2.6 5.9-5.9 5.9h-4v3.4L3 13.7l7.6-5.9v3.4h3.9c.9 0 1.6-.7 1.6-1.6V5.5h4.4z"
                                  fill="#FFBE24"
                                  stroke="#1B0A02"
                                  strokeWidth="2.1"
                                  strokeLinejoin="round"
                                />
                                <path
                                  d="M18.4 7v2.7c0 2.1-1.7 3.8-3.8 3.8H9.2"
                                  fill="none"
                                  stroke="#FFF8C8"
                                  strokeWidth="1.6"
                                  strokeLinecap="round"
                                />
                              </svg>
                            </button>
                            <button
                              type="button"
                              className="h13-chat-smile"
                              onClick={() => {
                                audio.playSfx('click');
                                setShowEmoteMenu((v) => !v);
                              }}
                              aria-label="快捷短语"
                              title="快捷短语气泡"
                            >
                              <img src={assetUrl(UI_ICONS.chatSmile)} alt="表情" draggable={false} />
                            </button>
                            {authUser && tutorialStep >= 6 && (
                              <button
                                type="button"
                                className="h13-chat-log-btn"
                                onClick={() => {
                                  audio.playSfx('click');
                                  setShowChatDrawer((v) => !v);
                                }}
                                aria-label={
                                  unreadWorldChatCount > 0 && !showChatDrawer
                                    ? `展开聊天记录（${unreadWorldChatCount} 条世界新消息）`
                                    : showChatDrawer
                                      ? '收起聊天记录'
                                      : '展开聊天记录'
                                }
                                title={showChatDrawer ? '收起聊天记录' : '展开聊天记录'}
                                style={{
                                  position: 'relative',
                                  flexShrink: 0,
                                  width: 24,
                                  height: 24,
                                  padding: 0,
                                  borderRadius: '50%',
                                  border: '1.8px solid #1E0B03',
                                  background: showChatDrawer
                                    ? 'linear-gradient(180deg, #FFE887 0%, #F2A827 100%)'
                                    : 'linear-gradient(180deg, #FFFDF4 0%, #F5E1B0 100%)',
                                  color: '#2B1203',
                                  fontSize: 11,
                                  fontWeight: 900,
                                  lineHeight: 1,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  boxShadow:
                                    'inset 0 1px 0 rgba(255, 255, 255, 0.8), 0 1px 2px rgba(0, 0, 0, 0.45)',
                                }}
                              >
                                聊
                                {unreadWorldChatCount > 0 && !showChatDrawer && (
                                  <span
                                    aria-hidden="true"
                                    style={{
                                      position: 'absolute',
                                      top: -3,
                                      right: -3,
                                      minWidth: 12,
                                      height: 12,
                                      padding: '0 2px',
                                      borderRadius: 6,
                                      background: '#E53935',
                                      color: '#FFFFFF',
                                      fontSize: 8.5,
                                      fontWeight: 900,
                                      lineHeight: '12px',
                                      textAlign: 'center',
                                      border: '1px solid #FFF8E7',
                                      pointerEvents: 'none',
                                    }}
                                  >
                                    {unreadWorldChatCount > 9 ? '9+' : unreadWorldChatCount}
                                  </span>
                                )}
                              </button>
                            )}

                            {showEmoteMenu && (
                              <div className="h13-emote-pop" role="menu" aria-label="快捷短语列表">
                                {QUICK_CHAT_PHRASES.map((phrase) => (
                                  <button
                                    key={phrase}
                                    type="button"
                                    className="h13-emote-item"
                                    onClick={() => handleSubmitChat(phrase)}
                                  >
                                    {phrase}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* OVERSIZED BREAK-OUT WORLD MAP COMPASS AT x=392px WITH CURVED SVG ARC "世界地图" */}
                        <button
                          type="button"
                          className={`hud-compass-btn${unlockedSet.has('world_map') ? '' : ' is-locked'}`}
                          onClick={() => openLockedOrModal('world_map', () => setActiveModal({ kind: 'world_map' }))}
                          title={unlockedSet.has('world_map') ? '世界地图 (M)' : '击败莫老师后解锁世界地图'}
                          aria-label="世界地图"
                        >
                          {isFreshBadge('world_map') && (
                            <span className="flash-new-sticker" style={{ top: 2, right: 2 }}>
                              NEW
                            </span>
                          )}
                          <svg className="h13-compass-arc" viewBox="0 0 106 42" aria-hidden="true">
                            <defs>
                              <path id="h13CompassArc" d="M 8,38 A 46,46 0 0,1 98,38" />
                            </defs>
                            <text
                              fill="#FFFFFF"
                              stroke="#0D2C56"
                              strokeWidth="4.6"
                              strokeLinejoin="round"
                              paintOrder="stroke fill"
                              fontSize="13.5"
                              fontWeight="900"
                              letterSpacing="1.4"
                            >
                              <textPath href="#h13CompassArc" startOffset="50%" textAnchor="middle">
                                世界地图
                              </textPath>
                            </text>
                          </svg>
                          <img src={assetUrl(UI_ICONS.compass)} alt="世界地图" draggable={false} />
                          {!unlockedSet.has('world_map') && (
                            <span className="hud-compass-lock" aria-hidden="true">
                              <svg width={18} height={18} viewBox="0 0 20 20">
                                <path
                                  d="M6.2 9V6.8C6.2 4.6 7.9 3 10 3C12.1 3 13.8 4.6 13.8 6.8V9"
                                  fill="none"
                                  stroke="#1B0904"
                                  strokeWidth="3.8"
                                  strokeLinecap="round"
                                />
                                <path
                                  d="M6.2 9V6.8C6.2 4.6 7.9 3 10 3C12.1 3 13.8 4.6 13.8 6.8V9"
                                  fill="none"
                                  stroke="#FFE670"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                />
                                <rect
                                  x="3.6"
                                  y="8.4"
                                  width="12.8"
                                  height="9.2"
                                  rx="2.6"
                                  fill="#F7B32B"
                                  stroke="#1B0904"
                                  strokeWidth="2"
                                />
                                <rect x="5" y="9.6" width="10" height="2.4" rx="1" fill="#FFF3A8" opacity="0.82" />
                                <circle cx="10" cy="12.8" r="1.4" fill="#2B0F02" />
                                <rect x="9.3" y="13.4" width="1.4" height="2.2" rx="0.6" fill="#2B0F02" />
                              </svg>
                            </span>
                          )}
                        </button>

                        {/* RIGHT TRAPEZOID COOL CHARCOAL-SILVER DOCK: Authentic 2013 6 Break-Out Icons */}
                        <div className="hud-dock-right" aria-hidden="true" />
                        <div className="hud-dock-right-content">
                          <button
                            type="button"
                            className="hud-breakout-btn"
                            onClick={() => openLockedOrModal('guide_scroll', () => setActiveModal({ kind: 'guide' }))}
                            title="新手指引"
                          >
                            <img src={assetUrl(UI_ICONS.guide)} alt="新手指引" draggable={false} />
                            <span className="flash-icon-label-white">新手指引</span>
                          </button>

                          {unlockedSet.has('home_workshop') && (
                            <button
                              type="button"
                              className="hud-breakout-btn"
                              onClick={() => openLockedOrModal('home_workshop', () => travelToMap('home'))}
                              title="我的小屋 (H)"
                            >
                              {isFreshBadge('home_workshop') && <span className="flash-new-sticker">NEW</span>}
                              <img src={assetUrl(UI_ICONS.home)} alt="小屋" draggable={false} />
                              <span className="flash-icon-label-white">小屋</span>
                            </button>
                          )}

                          {unlockedSet.has('zhuangyuan') && (
                            <button
                              type="button"
                              className="hud-breakout-btn"
                              onClick={() => openLockedOrModal('zhuangyuan', () => travelToMap('manor'))}
                              title="前往精灵庄园（召唤阵 / 果园 / 烹饪）"
                            >
                              {(isFreshBadge('zhuangyuan') || (tutorialStep >= 6 && hasDailySummonReady)) && (
                                <span className="flash-new-sticker">NEW</span>
                              )}
                              <img src={assetUrl(UI_ICONS.manor)} alt="庄园" draggable={false} />
                              <span className="flash-icon-label-white">庄园</span>
                            </button>
                          )}

                          {unlockedSet.has('costume_person') && (
                            <button
                              type="button"
                              className="hud-breakout-btn"
                              onClick={() =>
                                openLockedOrModal('costume_person', () => setActiveModal({ kind: 'shop', tab: 'costume' }))
                              }
                              title="人物换装 · 时尚制衣间"
                            >
                              {isFreshBadge('costume_person') && <span className="flash-new-sticker">NEW</span>}
                              <img src={assetUrl(UI_ICONS.costume)} alt="服装" draggable={false} />
                              <span className="flash-icon-label-white">服装</span>
                            </button>
                          )}

                          {unlockedSet.has('bag_sprite') && (
                            <button
                              type="button"
                              className="hud-breakout-btn"
                              onClick={() => openLockedOrModal('bag_sprite', () => setActiveModal({ kind: 'party' }))}
                              title="精灵背包 (P)"
                            >
                              {isFreshBadge('bag_sprite') && <span className="flash-new-sticker">NEW</span>}
                              <img src={assetUrl(UI_ICONS.party)} alt="精灵" draggable={false} />
                              <span className="flash-icon-label-white">精灵</span>
                            </button>
                          )}

                          {unlockedSet.has('shop') && (
                            <button
                              type="button"
                              className="hud-breakout-btn"
                              onClick={() => openLockedOrModal('shop', () => setActiveModal({ kind: 'shop', tab: 'shop' }))}
                              title="道具商城"
                            >
                              {isFreshBadge('shop') ? (
                                <span className="flash-new-sticker">NEW</span>
                              ) : (
                                <span className="h13-shop-tag" aria-hidden="true">SHOP</span>
                              )}
                              <img src={assetUrl(UI_ICONS.shop)} alt="商城" draggable={false} />
                              <span className="flash-icon-label-white">商城</span>
                            </button>
                          )}
                        </div>
                          </>
                        )}
                      </>
                    )}

                    {authUser && showChatDrawer && !dialogue && !activeModal && (
                      <LiveChatDrawer
                        open={showChatDrawer}
                        channel={PRIVATE_SOLO_MAPS.has(save.mapId) ? 'world' : chatChannel}
                        onChangeChannel={(ch) => setChatChannel(ch)}
                        mapName={currentMap.name}
                        isPrivateMap={PRIVATE_SOLO_MAPS.has(save.mapId)}
                        mapMessages={mpSnap.mapChatMessages}
                        worldMessages={mpSnap.worldChatMessages}
                        selfQuwanId={authUser.quwanId}
                        cozyPlacement={isCozyRoomHud}
                        onSendMessage={
                          isCozyRoomHud ? (text) => handleSubmitChat(text) : undefined
                        }
                        onClose={() => setShowChatDrawer(false)}
                        onClickSender={(quwanId) => {
                          setShowChatDrawer(false);
                          setActiveModal({ kind: 'trainer_card', quwanId, nickname: '训练师' });
                        }}
                      />
                    )}

                    {/* Non-blocking gentle FTUE guide strip (top-center below slim map bar) */}
                    {worldSpotlight && (
                      <TutorialSpotlight
                        target={worldSpotlight.target}
                        message={worldSpotlight.message}
                        allowBackdropPassThrough
                        onSkipGuides={handleSkipGuides}
                      />
                    )}
                  </>
                );
              })()}

              {authUser && !sessionLock && !battle && !dialogue && !activeModal && !loadingState &&
                !assetLoading && !megaCinema && !showChatDrawer && !save.isDemoMemory && canVisitFestival(save) && (
                <button className="festival-door" type="button" aria-label="春雷灯会" title="和伙伴一起点亮春雷市"
                  onClick={() => { audio.playSfx('pageFlip'); setActiveModal({ kind: 'lantern' }); }}>
                  <span aria-hidden="true" data-lit={Boolean(festivalRecord?.songs[0])} style={{ backgroundImage: 'url(./assets/sprites/festival-lanterns.webp)' }} />
                  <b>春雷灯会</b>
                </button>
              )}

              {authUser && !sessionLock && !battle && !megaCinema && !dialogue && !loadingState && !assetLoading &&
                save.mapId === 'home' && festivalRecord?.photo &&
                (!activeModal || activeModal.kind === 'festival_photo') && (
                <HomePhoto
                  viewport={readingHost}
                  photo={festivalRecord.photo}
                  bridge={authoritativeAction}
                  expanded={activeModal?.kind === 'festival_photo'}
                  conflict={Boolean(syncSnap.conflict)}
                  onClose={() => setActiveModal(null)}
                  onOpen={() => setActiveModal({ kind: 'festival_photo' })}
                />
              )}
              {activeModal?.kind === 'lantern' && authUser && !sessionLock && canVisitFestival(save) && (
                <Festival key={save.createdAt + '-' + save.slotIndex} save={save}
                  version={syncSnap.versions[save.slotIndex]} bridge={authoritativeAction}
                  onSessionError={err => {
                    if (sessionLockRef.current || saveRef.current?.slotIndex !== save.slotIndex ||
                        saveRef.current?.createdAt !== save.createdAt) return;
                    if (!saveSync.handleRetiredSlot(err, save.slotIndex)) {
                      triggerSessionLock('account_replaced', '登录已失效，请先重新登录。');
                    }
                  }}
                  canTravel={unlockedSet.has('world_map')}
                  onMeet={guest => {
                    if (!festivalRecord?.songs[guest.street] || !canEnterCapture()) return;
                    if (guest.map !== save.mapId && !unlockedSet.has('world_map')) return;
                    setInvitation({ guest, epoch: slotEntryEpochRef.current });
                    setActiveModal(null);
                    if (guest.map !== save.mapId) travelToMap(guest.map);
                  }}
                  muted={muted} onToggleMute={handleToggleMute} onClose={() => setActiveModal(null)} />
              )}

              {/* HIGH-JUICE BATTLE STAGE (V2 PixiJS+GSAP unified upgrade across all 12 modes, with instant classic fallback) */}
              {battle && effectiveBattleConfig && (
                v2BattleEnabled ? (
                  <BattleV2Adapter
                    key={battle.config.title}
                    config={effectiveBattleConfig}
                    party={save.party}
                    inventory={save.items}
                    costumeBonus={activeCostumeBonus}
                    billBlessingStages={activeBillBlessingStages}
                    timerEnabled={timerEnabled}
                    battleTimerEnabled={timerEnabled}
                    screenShakeEnabled={shakeEnabled}
                    onToggleTimer={() => setTimerEnabled((v) => !v)}
                    tutorialMode={guidesSkipped ? undefined : battle.tutorialMode}
                    onSkipTutorial={handleSkipGuides}
                    heroCostumeId={save.equippedCostumeId}
                    heroGender={heroGender}
                    playerName={save.playerName}
                    storage={save.storage}
                    caughtSpecies={save.caughtSpecies}
                    gymBadgeCount={save.badges.length}
                    honorVipLevel={v3?.honorVip.level ?? 0}
                    battleMode={battle.config.mode}
                    hideItems={battle.config.hideItems}
                    onFinish={handleBattleFinish}
                    confirmCapture={confirmBattleCapture}
                    onFallbackClassic={() => {
                      if (battleRef.current !== battle || sessionLockRef.current) return;
                      const pending = captures.current.get(battle);
                      if (pending) {
                        // A context loss must not restart a battle already being saved.
                        void pending.then(receipt => {
                          if (!receipt || battleRef.current !== battle || sessionLockRef.current || saveSync.hasConflict()) return;
                          receipt.dismiss();
                          setV2BattleEnabled(false);
                        });
                        return;
                      }
                      // Retire the old view before letting classic handle this encounter.
                      battleRef.current = { ...battle };
                      setBattle(battleRef.current);
                      setV2BattleEnabled(false);
                      showToast('当前设备图形环境受限，已自动切回经典轻量战斗画面。', 2800);
                    }}
                  />
                ) : (
                  <BattleStage
                    key={battle.config.title}
                    config={effectiveBattleConfig}
                    party={save.party}
                    inventory={save.items}
                    costumeBonus={activeCostumeBonus}
                    billBlessingStages={activeBillBlessingStages}
                    timerEnabled={timerEnabled}
                    battleTimerEnabled={timerEnabled}
                    screenShakeEnabled={shakeEnabled}
                    onToggleTimer={() => setTimerEnabled((v) => !v)}
                    tutorialMode={guidesSkipped ? undefined : battle.tutorialMode}
                    onSkipTutorial={handleSkipGuides}
                    heroCostumeId={save.equippedCostumeId}
                    heroGender={heroGender}
                    playerName={save.playerName}
                    storage={save.storage}
                    caughtSpecies={save.caughtSpecies}
                    gymBadgeCount={save.badges.length}
                    honorVipLevel={v3?.honorVip.level ?? 0}
                    battleMode={battle.config.mode}
                    hideItems={battle.config.hideItems}
                    onFinish={handleBattleFinish}
                    confirmCapture={confirmBattleCapture}
                    battleDebugRef={
                      import.meta.env.VITE_PROD_LOCKDOWN !== '1' ? battleDebugRef : undefined
                    }
                  />
                )
              )}

              {/* DIALOGUE OVERLAY */}
              {dialogue && !battle && (
                <DialogueOverlay
                  lines={dialogue.lines}
                  playerGender={save.gender}
                  heroCostumeId={save.equippedCostumeId}
                  playerName={save.playerName}
                  onChoice={(ch, idx) => {
                    if (dialogue.onChoice) {
                      dialogue.onChoice(ch, idx);
                    } else {
                      setDialogue(null);
                    }
                  }}
                  onComplete={() => {
                    const fn = dialogue.onDone;
                    setDialogue(null);
                    fn?.();
                  }}
                />
              )}

              {/* SINGLE-PURPOSE, SUNLIT V2 MODALS */}
              {activeModal?.kind === 'world_map' && (
                <V2WorldMapHost now={quotaHook.displayNowMs}
                  initialTour={mapPage.current?.epoch===slotEntryEpochRef.current ? mapPage.current.tour : undefined}
                  rememberTour={tour=>{mapPage.current={epoch:slotEntryEpochRef.current,tour};}}
                  preview={activeModal.preview}
                  currentMapId={save.mapId}
                  earnedBadges={save.badges}
                  activeQuestMapId={activeQuest?.targetMap ?? null}
                  serverName={save.serverName}
                  playerGender={save.gender}
                  onTravel={(mapId) => travelToMap(mapId)}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'party' && (
                <PartyV2
                  key={`${activeModal.initialTab ?? 'info'}:${activeModal.initialSelectedUid ?? ''}`}
                  save={toV2SaveState(save)}
                  initialTab={activeModal.initialTab}
                  initialSelectedUid={activeModal.initialSelectedUid}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onRequestMegaEvo={handleRequestMegaEvo}
                  onOpenEvAllocator={(uid) =>
                    setActiveModal({ kind: 'ev_allocator', initialSpriteUid: uid })
                  }
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'pokedex' && (
                <PokedexV2
                  save={toV2SaveState(save)}
                  initialTab={activeModal.tab}
                  claimedShinyCount={claimedShinyCount}
                  onClaimShinyBonus={handleClaimShinyBonus}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'shop' && activeModal.tab === 'costume' && (
                <CostumeRoomV2
                  save={toV2SaveState(save)}
                  authoritativeAction={authoritativeAction}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}
              {activeModal?.kind === 'shop' && activeModal.tab === 'shop' && (
                <ItemShopV2
                  save={toV2SaveState(save)}
                  authoritativeAction={authoritativeAction}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}
              {activeModal?.kind === 'shop' && activeModal.tab === 'bag' && (
                <BagV2
                  save={toV2SaveState(save)}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onOpenParty={(uid) => setActiveModal({ kind: 'party', initialSelectedUid: uid })}
                  onOpenHatchery={() => setActiveModal({ kind: 'egg_hatchery' })}
                  onOpenActivities={() => setActiveModal({ kind: 'activities_hub', initialTab: 'dragon' })}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}
              {activeModal?.kind === 'shop' && activeModal.tab === 'stamp' && (
                <BillStampShopV2
                  save={toV2SaveState(save)}
                  quota={quotaController}
                  authoritativeAction={authoritativeAction}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'home' && (
                <HomeWorkshopV2
                  key={activeModal.tab}
                  save={toV2SaveState(save)}
                  initialTab={activeModal.tab}
                  quota={quotaController}
                  isAuthenticated={Boolean(authUser)}
                  authoritativeAction={authoritativeAction}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onOpenEvAllocator={() => setActiveModal({ kind: 'ev_allocator' })}
                  onOpenHatchery={() => setActiveModal({ kind: 'egg_hatchery' })}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {/* V3 DAILY & HOME / MANOR / ACTIVITIES MODALS */}
              {activeModal?.kind === 'summon_circle' && (
                <SummonCircleV2
                  save={toV2SaveState(save)}
                  quota={quotaController}
                  authoritativeAction={authoritativeAction}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'hotspring_sign' && (
                <HotSpringSignModal
                  save={save}
                  onUpdateSave={updateSave}
                  quota={quotaController}
                  onEnterHotSpring={startHotSpringSoak}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'hunt_3tier' && (
                <Hunt3TierModal
                  save={save}
                  initialKind={activeModal.initialKind}
                  onUpdateSave={updateSave}
                  quota={quotaController}
                  authoritativeAction={authoritativeAction}
                  onOpenEvAllocator={() => setActiveModal({ kind: 'ev_allocator' })}
                  onPickupToast={showPickupToast}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'ev_allocator' && (
                <EvAllocatorV2
                  party={save.party}
                  initialEvPool={v3?.evPool ?? 0}
                  initialPetIndex={Math.max(
                    0,
                    activeModal.initialSpriteUid
                      ? save.party.findIndex((p) => p.uid === activeModal.initialSpriteUid)
                      : 0,
                  )}
                  authoritativeAction={authoritativeAction}
                  onToast={showToast}
                  onCommit={(updatedParty, remainingPool) => {
                    updateSave((prev) => {
                      const h = ensureV3State(prev);
                      return {
                        ...h,
                        party: updatedParty,
                        v3: { ...h.v3, evPool: remainingPool },
                      };
                    });
                    showToast('努力值已写入精灵档案！', 2200);
                  }}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'manor_farm_cook' && (
                <V2ManorFarmCookHost
                  save={save}
                  initialTab={activeModal.initialTab}
                  isAuthenticated={Boolean(authUser)}
                  quota={quotaController}
                  onUpdateSave={updateSave}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'constellation' && (
                <ConstellationModal
                  save={save}
                  onUpdateSave={updateSave}
                  quota={quotaController}
                  authoritativeAction={authoritativeAction}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'quwan_times' && (
                <QuwanTimesModal
                  save={save}
                  onUpdateSave={updateSave}
                  quota={quotaController}
                  onPickupToast={showPickupToast}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'activities_hub' && (
                <ActivitiesHubModal
                  save={save}
                  initialTab={activeModal.initialTab}
                  onUpdateSave={updateSave}
                  quota={quotaController}
                  authoritativeAction={authoritativeAction}
                  onStartLegendBattle={handleStartLegendBattle}
                  onStartWeatherBattle={handleStartWeatherBattle}
                  now={quotaHook.displayNowMs}
                  onVisitDream={target=>travelToMap(target,undefined,undefined,false,true)}
                  onOpenTour={preview=>setActiveModal({kind:'world_map',preview})}
                  onStartDreamBattle={opts=>handleStartDreamBattle({...opts,classic:true})}
                  onStartKingRoadBattle={handleStartKingRoadBattle}
                  onPickupToast={showPickupToast}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'daily_activity' && (
                <DailyActivityAndVipModal
                  save={save}
                  quwanId={authUser?.quwanId || save.quwanId}
                  initialTab={activeModal.initialTab}
                  onUpdateSave={updateSave}
                  quota={quotaController}
                  onNavigateTask={handleNavigateDailyTask}
                  onPickupToast={showPickupToast}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'egg_hatchery' && (
                <EggHatcheryV2
                  save={toV2SaveState(save)}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onOpenBreeding={() => setActiveModal({ kind: 'home', tab: 'breed' })}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'mailbox' && (
                <MailBoxModal
                  save={save}
                  onUpdateSave={updateSave}
                  onPickupToast={showPickupToast}
                  onToast={showToast}
                  serverMails={serverMails}
                  onReadServerMail={handleReadServerMail}
                  onClaimServerMail={handleClaimServerMail}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'battle_center' && (
                <V2BattleCenterHost
                  save={save}
                  initialMode={activeModal.mode}
                  quota={quotaController}
                  onUpdateSave={updateSave}
                  onLaunchMatch={handleLaunchCenterMatch}
                  onRequireHeal={() => setActiveModal({ kind: 'heal_machine' })}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'quiz' && (
                <QuizModal
                  save={save}
                  quota={quotaController}
                  onUpdateSave={updateSave}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'heal_machine' && (
                <HealMachineV2
                  save={toV2SaveState(save)}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'goals' && (
                <GoalsV2
                  save={toV2SaveState(save)}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'guide' && (
                <GuideV2
                  tutorialSkipped={guidesSkipped}
                  onRestartTutorial={handleRestartGuides}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'manor' && (
                <ManorFlipCardV2
                  save={toV2SaveState(save)}
                  quota={quotaController}
                  authoritativeAction={authoritativeAction}
                  onUpdateSave={(fn) => updateSave((prev) => fn(toV2SaveState(prev)))}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'settings' && (
                <SettingsModal
                  muted={muted}
                  bgmVol={bgmVol}
                  sfxVol={sfxVol}
                  bgmSource={bgmSource}
                  theaterMode={theaterMode}
                  timerEnabled={timerEnabled}
                  isFullscreen={isFullscreen}
                  shakeEnabled={shakeEnabled}
                  guideHintsEnabled={!guidesSkipped}
                  retroDateEgg={retroDateEgg}
                  autoHealAfterBattle={autoHealAfterBattle}
                  v2BattleEnabled={v2BattleEnabled}
                  calendarMode={calendarMode}
                  onChangeCalendarMode={(mode) => {
                    updateSave((prev) => {
                      const ph = ensureV3State(prev);
                      return { ...ph, v3: { ...ph.v3, calendarMode: mode } };
                    });
                    showToast(
                      mode === 'quwan' ? '已切换为「趣丸历」显示！' : '已切换为普通日期显示！',
                      2000,
                    );
                  }}
                  hotSpringSpeedMode={v3?.hotSpring.speedMode ?? 'fast30s'}
                  onChangeHotSpringSpeedMode={(mode) => {
                    updateSave((prev) => {
                      const ph = ensureV3State(prev);
                      return {
                        ...ph,
                        v3: { ...ph.v3, hotSpring: { ...ph.v3.hotSpring, speedMode: mode } },
                      };
                    });
                    showToast(
                      mode === 'fast30s'
                        ? '温泉模式：快速泡汤（30 秒拿满经验！）'
                        : '温泉模式：悠闲泡汤（10 分钟沉浸泡汤）',
                      2200,
                    );
                  }}
                  quwanId={authUser?.quwanId || save.quwanId}
                  playerName={save.playerName}
                  accountUsername={authUser?.username ?? null}
                  quotaSummary={{
                    displayDate: quotaHook.displayDate,
                    resetInMs: quotaHook.displayResetInMs,
                    voucherBalance: quotaHook.state?.voucherBalance ?? 0,
                    doubleGrowthActive,
                  }}
                  onUpdateAudio={handleUpdateAudio}
                  onToggleTheater={() => setTheaterMode((v) => !v)}
                  onToggleTimer={() => setTimerEnabled((v) => !v)}
                  onToggleFullscreen={handleToggleFullscreen}
                  onToggleShake={() => setShakeEnabled((v) => !v)}
                  onToggleGuideHints={() => (guidesSkipped ? handleRestartGuides() : handleSkipGuides())}
                  onToggleRetroDateEgg={() => setRetroDateEgg((v) => !v)}
                  onToggleAutoHealAfterBattle={() => {
                    setAutoHealAfterBattle((prev) => {
                      const next = !prev;
                      showToast(
                        next
                          ? '已开启「战后自动回复」，冒险后伙伴会自动回满体力与 PP！'
                          : '已关闭「战后自动回复」，可随时在精灵治疗仪回复状态。',
                        2400,
                      );
                      return next;
                    });
                  }}
                  onToggleV2Battle={() => {
                    setV2BattleEnabled((prev) => {
                      const next = !prev;
                      showToast(
                        next
                          ? '已切换为「新版高清战斗演出」（技能特写、暴击顿帧与新版捕捉动效）！'
                          : '已切换为「经典轻量战斗画面」，可随时在设置中切回新版。',
                        2600,
                      );
                      return next;
                    });
                  }}
                  onExportSave={handleExportSave}
                  onReturnLogin={() => {
                    if (soakStateRef.current.active) {
                      soakReadyAtMsRef.current = null;
                      soakStartedAtMsRef.current = null;
                      soakServerOffsetRef.current = null;
                      if (authUserRef.current && saveRef.current) {
                        void cancelServerTimer({
                          slotIndex: saveRef.current.slotIndex,
                          kind: 'hotspring_soak',
                          refKey: 'default',
                        }).catch(() => {});
                      }
                      const stopped = {
                        active: false,
                        elapsedSec: 0,
                        totalSec: soakStateRef.current.totalSec,
                      };
                      soakStateRef.current = stopped;
                      setHotSpringSoak(stopped);
                    }
                    if (returningToRosterRef.current || actionInFlightRef.current) return;
                    void (async () => {
                      returningToRosterRef.current = true;
                      const current = saveRef.current;
                      const epoch = slotEntryEpochRef.current;
                      try {
                        if (!(await flushSaveNow())) {
                          showToast('网络有点慢，进度还没存好，等一会儿再回登录页吧', 3200);
                          return;
                        }
                        const roster = await fetchSaves();
                        if (sessionLockRef.current || epoch !== slotEntryEpochRef.current) return;
                        if (current !== saveRef.current || actionInFlightRef.current) {
                          showToast('冒险进度有变化，请再确认一次。', 3000);
                          return;
                        }
                        slotEntryEpochRef.current += 1;
                        preloadAbortRef.current?.abort();
                        tabLockRef.current?.release();
                        mpClient.disconnect(1000, 'RETURN_LOGIN');
                        setServerSlots(roster.slots);
                        pendingLoadedSaveRef.current = null;
                        saveRef.current = null;
                        setSave(null);
                        setActiveModal(null);
                        setDialogue(null);
                        setBattle(null);
                        setTianjiMatch(null);
                        setScreen('login');
                      } catch {
                        if (!sessionLockRef.current) showToast('没能读取角色列表，请稍后再试。', 3200);
                      } finally {
                        returningToRosterRef.current = false;
                      }
                    })();
                  }}
                  onOpenUpdates={() => setActiveModal({ kind: 'updates' })}
                  onDownloadAllAssets={() => {
                    runRealPreload({
                      pack: 'all',
                      title: '正在下载全量离线资源包…',
                      subtitle: '全部精灵、服装、地图与音乐都会存到本机，多人游玩丝滑不卡顿！',
                      isMultiplayerGate: true,
                      forceOverlay: true,
                      onReady: () => showToast('全部离线资源已保存到本地啦！', 2800),
                    });
                  }}
                  onOpenFeedback={() => {
                    trackEvent('feedback_open', { mapId: save.mapId, tutorialStep });
                    setActiveModal({ kind: 'feedback' });
                  }}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'updates' && (
                <UpdatesModal
                  viewport={bulletinHost}
                  onOpenFeedback={() => {
                    trackEvent('feedback_open', { mapId: save.mapId, tutorialStep });
                    setActiveModal({ kind: 'feedback' });
                  }}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'pvp' && (
                <PvpArenaModal
                  save={save}
                  currentUserId={authUser?.id ?? null}
                  controller={
                    !authUser || mpSnap.status === 'connected' ? pvpController : undefined
                  }
                  autoConnectStandalone={Boolean(authUser) && mpSnap.status !== 'connected'}
                  initialMode={activeModal.initialMode}
                  initialTab={activeModal.initialTab}
                  autoJoinRoomCode={activeModal.autoJoinRoomCode}
                  autoCreateFriendTarget={activeModal.autoCreateFriendTarget}
                  v2BattleEnabled={v2BattleEnabled}
                  screenShakeEnabled={shakeEnabled}
                  onFallbackClassic={() => setV2BattleEnabled(false)}
                  onFlushSaveBeforePvp={async () => {
                    if (authUser && saveRef.current) {
                      await saveSync.flushSave(saveRef.current).catch(() => false);
                    }
                  }}
                  onToast={showToast}
                  onClose={() => setActiveModal(null)}
                />
              )}

              {activeModal?.kind === 'island_calendar' && (
                <UnifiedModal
                  title="趣丸岛日历与补给"
                  icon="signin"
                  modalId="island_calendar"
                  variant="wood_parchment"
                  width={620}
                  onClose={() => setActiveModal(null)}
                  bodyStyle={{ padding: '14px 16px' }}
                >
                  <IslandCalendarWidget
                    serverDate={quotaHook.displayDate}
                    resetInMs={quotaHook.displayResetInMs}
                    doubleGrowthActive={Boolean(quotaHook.state?.doubleGrowthActive)}
                    doubleGrowthUntil={quotaHook.state?.doubleGrowthUntil ?? null}
                    nowMs={quotaHook.displayNowMs}
                    voucherBalance={quotaHook.state?.voucherBalance ?? 0}
                    hasUnclaimedCatchupMail={
                      !authUser
                        ? true
                        : Boolean(quotaHook.catchupMail && !quotaHook.catchupMail.claimed)
                    }
                    offlineHint={!authUser}
                    onOpenCatchupMail={() => {
                      setCatchupStatusMsg(null);
                      setActiveModal({ kind: 's0_catchup' });
                    }}
                  />
                </UnifiedModal>
              )}

              {activeModal?.kind === 's0_catchup' && (() => {
                const fallbackMail: S0CatchupMailPayload = {
                  mailId: 's0-preview',
                  season: 'S0',
                  title: '趣丸岛冒险补给礼盒',
                  date: quotaHook.displayDate,
                  body: '欢迎回到趣丸岛！这是送给你的冒险补给礼物~',
                  voucherCount: 20,
                  doubleGrowthDays: 14,
                  doubleGrowthUntil: null,
                  boundaryNote: '你以前的精灵、珍珠和背包道具全部完整保留，放心冒险吧！',
                  claimed: false,
                };
                const mailPayload = quotaHook.catchupMail ?? fallbackMail;
                return (
                  <S0CatchupMailModal
                    mail={mailPayload}
                    claiming={quotaHook.claimingMail}
                    nowMs={quotaHook.displayNowMs}
                    voucherBalance={quotaHook.state?.voucherBalance}
                    statusText={
                      catchupStatusMsg ??
                      (!authUser ? '登录后即可领取这份免费补给礼物哦！' : quotaHook.errorMessage)
                    }
                    onClaim={async () => {
                      if (!authUser) {
                        showToast('请先登录账号领取补给礼物哦！');
                        setCatchupStatusMsg('请先登录账号再领取哦！');
                        return;
                      }
                      const res = await quotaHook.claimCatchupMail();
                      if (res) {
                        audio.playSfx('pickupSweep');
                        setCatchupStatusMsg(
                          res.alreadyClaimed ? '这份礼物你已经领过啦！' : '太棒啦！补给礼物已放进背包！',
                        );
                        if (!res.alreadyClaimed) {
                          enqueueRewardCelebration({
                            title: '冒险补给到手！',
                            subtitle: '活动重置券已放进背包，快去开启更多冒险吧！',
                            entries: [
                              {
                                kind: 'vouchers',
                                label: '活动重置券',
                                amount: '已入账',
                                rarity: 'rare',
                              },
                            ],
                            ctaLabel: '开心收下！',
                          });
                        } else {
                          showToast('这份礼物你已经领过啦！', 2400);
                        }
                      }
                    }}
                    onClose={() => setActiveModal(null)}
                  />
                );
              })()}

              {activeModal?.kind === 'story' && !storyFeatureMod && (
                storyLoadError ? (
                  <div className="fux-lazy-backdrop" role="alertdialog" aria-modal="true" aria-label="冒险故事加载重试">
                    <div className="fux-lazy-card">
                      <div className="fux-lazy-copy">
                        <div className="fux-lazy-title">冒险故事画卷刚刚卡住啦</div>
                        <div className="fux-lazy-sub">点一下重新翻开就能继续阅读哦</div>
                      </div>
                      <button
                        type="button"
                        className="fux-lazy-cancel"
                        onClick={() => setStoryLoadRetrySeq((n) => n + 1)}
                      >
                        再试一次
                      </button>
                      <button
                        type="button"
                        className="fux-lazy-cancel"
                        onClick={() => setActiveModal(null)}
                      >
                        先逛逛
                      </button>
                    </div>
                  </div>
                ) : (
                  <LazyModalLoadingOverlay
                    label="正在翻开冒险画卷…"
                    sublabel="马上展开故事书哦"
                    delayMs={120}
                    onCancel={() => setActiveModal(null)}
                  />
                )
              )}

              {activeModal?.kind === 'story' && storyFeatureMod && (() => {
                const mod = storyFeatureMod;
                const readProg = mod.readSlotStory;
                const storyProgress = readProg(save);
                const activeEpisode = activeModal.episodeId
                  ? mod.getStoryEpisode(activeModal.episodeId)
                  : undefined;

                const persistStoryProgress = (
                  mutate: (cur: StoryProgressState, s: SaveSlot) => {
                    progress: StoryProgressState;
                    patch?: Partial<SaveSlot>;
                  },
                ) => {
                  updateSave((prevSave) => {
                    const curProg = readProg(prevSave);
                    const { progress: nextProg, patch } = mutate(curProg, prevSave);
                    return {
                      ...prevSave,
                      ...(patch ?? {}),
                      flags: {
                        ...prevSave.flags,
                        ...(patch?.flags ?? {}),
                        story_progress_v1: JSON.stringify(nextProg),
                      },
                    };
                  });
                };

                const battleWon =
                  activeEpisode && activeEpisode.battleHook
                    ? mod.isStoryBattleWon(
                        storyProgress,
                        activeEpisode.id,
                        activeEpisode.battleHook.id,
                      )
                    : false;

                return (
                  <V2StoryHost
                    save={save}
                    storyProgress={storyProgress}
                    activeEpisode={activeEpisode}
                    initialPhase={activeModal.initialPhase}
                    battleWon={battleWon}
                    onUpdateSave={updateSave}
                    onRecordChoice={(flag, value) => {
                      persistStoryProgress((curProg) => ({
                        progress: mod.recordStoryChoice(
                          curProg,
                          flag,
                          value,
                          new Date().toISOString(),
                        ),
                      }));
                    }}
                    onStartStoryBattle={(ep) => {
                      if (ep.battleHook) {
                        handleTriggerStoryBattle(ep.battleHook, ep);
                      }
                    }}
                    onNavigateMap={(targetMap) => {
                      setActiveModal(null);
                      travelToMap(targetMap);
                    }}
                    onOpenEpisode={(episodeId) =>
                      setActiveModal({ kind: 'story', episodeId })
                    }
                    onClose={() => setActiveModal(null)}
                  />
                );
              })()}

              {activeModal?.kind === 'museum' && (
                <MuseumV2
                  onClose={() => setActiveModal(null)}
                  onReplayPrologue={() => {
                    setActiveModal(null);
                    setIsReplayPrologue(true);
                    setScreen('prologue');
                  }}
                />
              )}

              {/* Phase 3A Social Modals: Online Trainer Card / Friends & Visit / Global Leaderboards */}
              {activeModal?.kind === 'trainer_card' && (
                <OnlineTrainerCardModal
                  targetQuwanId={activeModal.quwanId}
                  fallbackNickname={activeModal.nickname}
                  isAuthenticated={Boolean(authUser)}
                  localSaveFallback={save}
                  onOpenCostume={() =>
                    openLockedOrModal('costume_person', () => setActiveModal({ kind: 'shop', tab: 'costume' }))
                  }
                  onClose={() => setActiveModal(null)}
                  onToast={showToast}
                  onVisitHome={(quwanId) => handleVisitFriendHome(quwanId, activeModal.nickname)}
                  onChallengeDuel={handleChallengeFriendDuel}
                  onFriendsChanged={() => {
                    if (!authUser) return;
                    void fetchFriends()
                      .then((res) => setIncomingFriendCount(res.incoming.length))
                      .catch(() => {});
                  }}
                />
              )}

              {activeModal?.kind === 'friends' && (
                <FriendsAndVisitModal
                  isAuthenticated={Boolean(authUser)}
                  initialTab={activeModal.visitQuwanId ? 'visit' : incomingFriendCount > 0 ? 'requests' : 'friends'}
                  initialVisitQuwanId={activeModal.visitQuwanId ?? null}
                  onClose={() => setActiveModal(null)}
                  onToast={showToast}
                  onOpenTrainerCard={(quwanId) =>
                    setActiveModal({ kind: 'trainer_card', quwanId, nickname: '训练师' })
                  }
                  onChallengeDuel={handleChallengeFriendDuel}
                  onBlessHome={(friend, action) =>
                    runCredit((index) => blessFriendHomeApi(friend, action, index))
                  }
                  onPendingCountChange={(count) => setIncomingFriendCount(count)}
                />
              )}

              {activeModal?.kind === 'leaderboard' && (
                <GlobalLeaderboardModal
                  isAuthenticated={Boolean(authUser)}
                  onClose={() => setActiveModal(null)}
                  onToast={showToast}
                  onOpenTrainerCard={(quwanId) =>
                    setActiveModal({ kind: 'trainer_card', quwanId, nickname: '训练师' })
                  }
                />
              )}

              {/* Live duel invite notification banner (only shown when a friend sends a real-time duel invite) */}
              {pendingDuelInvite && !battle && !megaCinema && (
                <div
                  role="status"
                  aria-live="polite"
                  style={{
                    position: 'absolute',
                    top: 66,
                    left: '50%',
                    transform: 'translateX(-50%)',
                    zIndex: 42,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 14px',
                    borderRadius: 14,
                    background: 'linear-gradient(180deg, #FFFDF4 0%, #FCECC4 100%)',
                    border: '2px solid #8A4D18',
                    boxShadow: '0 6px 18px rgba(42, 18, 4, 0.34)',
                    color: '#2E1404',
                    fontSize: 13,
                    fontWeight: 800,
                    maxWidth: 520,
                  }}
                >
                  <span>
                    「{pendingDuelInvite.fromNickname}」邀请你切磋对战
                    {pendingDuelInvite.roomCode ? `（房号 ${pendingDuelInvite.roomCode}）` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      audio.playSfx('click');
                      const code = pendingDuelInvite.roomCode;
                      setPendingDuelInvite(null);
                      setActiveModal({
                        kind: 'pvp',
                        initialTab: 'friend',
                        ...(code ? { autoJoinRoomCode: code } : {}),
                      });
                    }}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 9,
                      border: '1.6px solid #1E0B03',
                      background: 'linear-gradient(180deg, #FFE887 0%, #F2A827 100%)',
                      color: '#2B1203',
                      fontSize: 12,
                      fontWeight: 900,
                      cursor: 'pointer',
                    }}
                  >
                    前往对战
                  </button>
                  <button
                    type="button"
                    aria-label="关闭约战提醒"
                    onClick={() => {
                      audio.playSfx('click');
                      setPendingDuelInvite(null);
                    }}
                    style={{
                      padding: '2px 6px',
                      borderRadius: 8,
                      border: '1.4px solid rgba(110, 62, 18, 0.45)',
                      background: '#FFF7E2',
                      color: '#5C3310',
                      fontSize: 12,
                      fontWeight: 900,
                      cursor: 'pointer',
                    }}
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Post-battle fallback evolution confirm card */}
              {evolveTarget && !battle && !activeModal && (() => {
                const fromDef = getSpecies(evolveTarget.speciesId);
                const toDef = fromDef.evolvesTo ? getSpecies(fromDef.evolvesTo) : null;
                if (!toDef) return null;
                return (
                  <UnifiedModal
                    title="进化之光闪耀！"
                    icon="sparkle"
                    modalId="evolve-confirm"
                    variant="wood_parchment"
                    width={460}
                    onClose={() => setEvolvePromptUid(null)}
                    bodyStyle={{
                      padding: '16px 20px',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      textAlign: 'center',
                      gap: 12,
                    }}
                  >
                    <div
                      className="ghibli-section"
                      style={{ width: '100%', padding: '14px 16px', alignItems: 'center', gap: 12 }}
                    >
                      <p style={{ margin: 0, fontSize: 15, fontWeight: 900, color: 'var(--gh-parch-ink)' }}>
                        【{fromDef.name}】已经准备好进化成【{toDef.name}】啦！
                      </p>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
                        <img
                          src={assetUrl(`./assets/sprites/${fromDef.spriteKey}.png`)}
                          alt={fromDef.name}
                          style={{ width: 108, height: 108, objectFit: 'contain' }}
                        />
                        <span style={{ fontSize: 24, fontWeight: 900, color: '#C26B10' }}>→</span>
                        <img
                          src={assetUrl(`./assets/sprites/${toDef.spriteKey}.png`)}
                          alt={toDef.name}
                          style={{ width: 124, height: 124, objectFit: 'contain' }}
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 12 }}>
                      <button type="button" className="ghibli-btn ghibli-btn--gold" onClick={confirmPendingEvolution}>
                        立即进化！
                      </button>
                      <button
                        type="button"
                        className="ghibli-btn ghibli-btn--wood"
                        onClick={() => setEvolvePromptUid(null)}
                      >
                        稍后再说
                      </button>
                    </div>
                  </UnifiedModal>
                );
              })()}

              {/* MEGA EVOLUTION CINEMA (V2 with WebGL fallback) */}
              {megaCinema && (
                <V2MegaEvoHost
                  fromSpeciesId={megaCinema.fromSpeciesId}
                  toSpeciesId={megaCinema.toSpeciesId}
                  spriteName={megaCinema.spriteName}
                  isShiny={megaCinema.isShiny}
                  level={megaCinema.level}
                  statDelta={megaCinema.statDelta}
                  muted={muted}
                  onClose={() => {
                    setMegaCinema(null);
                    const latest = saveRef.current;
                    if (latest) checkAutoQuest(latest);
                  }}
                />
              )}
            </>
          )}

          {/* CELEBRATORY GOLDEN UNLOCK RIBBON BANNER (2-layer unbroken ink outline) */}
          {unlockBanner && (
            <div className="sn-unlock-banner-wrap" role="status" aria-live="polite">
              <div className="sn-unlock-banner stroke-text">{unlockBanner}</div>
            </div>
          )}

          {/* REAL LOCAL-FIRST GHIBLI ASSET LOADING SCREEN */}
          {assetLoading && (
            <AssetLoadingScreen
              title={assetLoading.snap.title}
              subtitle={assetLoading.subtitle}
              percent={assetLoading.snap.percent}
              doneFiles={assetLoading.snap.doneFiles}
              totalFiles={assetLoading.snap.totalFiles}
              cachedHits={assetLoading.snap.cachedHits}
              downloadedBytes={assetLoading.snap.downloadedBytes}
              totalBytes={assetLoading.snap.totalBytes}
              speedBps={assetLoading.snap.speedBps}
              mirrorLabel={assetLoading.snap.mirrorLabel}
              originOnly={assetLoading.snap.originOnly}
              failedCount={assetLoading.snap.failedFiles}
              isMultiplayerGate={assetLoading.isMultiplayerGate}
              onRetry={assetLoading.awaitingAction ? () => preloadActionRef.current?.retry() : undefined}
              onContinueAnyway={
                assetLoading.awaitingAction ? () => preloadActionRef.current?.continueAnyway() : undefined
              }
            />
          )}

          {/* 9-BALL CONTINUOUS HORIZONTAL CLIP-MASK LOADING OVERLAY (cached instant transitions) */}
          {!assetLoading && loadingState && (
            <LoadingBarOverlay progress={loadingState.progress} message={loadingState.message} />
          )}

          {/* Safe 409 conflict resolution banner (authoritative server sync only; never overwrite cloud) */}
          {syncSnap.conflict && !sessionLock && !showMandatoryUpdateModal && recoveryPanel(
            <div
              role="alertdialog"
              aria-label="进度更新提醒"
              aria-describedby="sguard-conflict-message"
              className="sguard-gh-conflict"
              data-viewport={Boolean(readingHost)}
            >
              <div className="sguard-gh-conflict-msg">
                <HandPaintedIcon name="warningSign" size={16} color="#FCD34D" style={{ flexShrink: 0 }} />
                <span id="sguard-conflict-message">云端有新的冒险进度。加载后，未保存的操作需要重做。</span>
              </div>
              <button
                type="button"
                className="sguard-gh-conflict-btn"
                autoFocus={activeModal?.kind === 'festival_photo'}
                onClick={() => {
                  const resolved = applyConflictResolutionUseServer({
                    saveSync,
                    screen: screenRef.current,
                    pendingSlotIdx: pendingSlotIdxRef.current,
                    pendingIsNew: pendingIsNewRef.current,
                    activeSave: saveRef.current,
                  });
                  if (!resolved) return;
                  const {
                    hydrated,
                    serverName,
                    shouldUpdatePending,
                    shouldUpdateActiveSave,
                    shouldResetTransientWorldUi,
                  } = resolved;
                  putMemorySlot(hydrated);
                  if (shouldUpdatePending) {
                    pendingLoadedSaveRef.current = hydrated;
                    setPendingServer(serverName);
                  }
                  if (shouldUpdateActiveSave) {
                    saveRef.current = hydrated;
                    setActiveSlotIdx(hydrated.slotIndex);
                    setSave(hydrated);
                    // A lost action receipt can change both the role and account allowance.
                    void quotaHookRef.current.refresh();
                  }
                  if (shouldResetTransientWorldUi) {
                    setBattle(null);
                    setDialogue(null);
                    // A lost removal receipt can leave the frame open after the saved photo is gone.
                    if (activeModal?.kind === 'festival_photo') setActiveModal(null);
                  }
                  showToast('已切换为最新冒险进度！', 2400);
                }}
              >
                加载最新进度
              </button>
            </div>
          )}

          {/* Compact non-blocking status bar for rolling server update or in-battle deferred update */}
          {screen === 'world' &&
            !sessionLock &&
            !showMandatoryUpdateModal &&
            (mpSnap.serverUpdating || showBattleDeferredUpdatePill) && (
              <div role="status" aria-label="游戏状态提示" className="sguard-gh-pill">
                <span className="sguard-gh-pill-dot" aria-hidden="true" />
                <span>
                  {mpSnap.serverUpdating
                    ? '游戏正在更新，马上就好，先别关页面哦'
                    : '新版本已上线，本场战斗结束后将自动提醒你重新进入'}
                </span>
              </div>
            )}

          {/* Online Reconnect Guard Overlay (blocks offline mutations to prevent split-brain divergence) */}
          {showReconnectOverlay && (
            <div
              className="sguard-gh-scrim sguard-gh-scrim--reconnect"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="sguard-reconnect-title"
              aria-describedby="sguard-reconnect-desc"
            >
              <div className="sguard-gh-frame">
                <span className="sguard-gh-rivet sguard-gh-rivet--tl" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--tr" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--bl" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--br" aria-hidden="true" />

                <div className="sguard-gh-header sguard-gh-header--tab">
                  <span className="sguard-gh-emblem" aria-hidden="true">
                    <HandPaintedIcon name="cloudSync" size={19} color="#2B1002" />
                  </span>
                  <h2 id="sguard-reconnect-title" className="sguard-gh-title">
                    正在重新连接
                  </h2>
                </div>

                <div className="sguard-gh-parchment">
                  <p id="sguard-reconnect-desc" className="sguard-gh-body">
                    {battle && captures.current.has(battle)
                      ? '还在保存收服结果。先别关页面，连上后会自动重试。'
                      : '网络暂时断开了，已暂停冒险操作以保护你的进度不丢失。连接恢复后会自动回到游戏哦！'}
                  </p>
                  <div className="sguard-gh-note">
                    <span className="sguard-gh-note-dot sguard-gh-note-dot--guard" aria-hidden="true" />
                    <span>{reconnectingNow ? '正在重新连接趣丸岛…' : '正在自动尝试恢复连接…'}</span>
                  </div>
                  <div className="sguard-gh-actions">
                    <button
                      type="button"
                      className="sguard-gh-cta sguard-gh-cta--gold"
                      disabled={reconnectingNow}
                      onClick={handleManualReconnect}
                    >
                      <HandPaintedIcon name="refresh" size={18} color="#2B1002" />
                      <span>{reconnectingNow ? '正在连接…' : '立即重新连接'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 4399-Style Mandatory Version Update Full-Stage Blocking Modal (NO dismiss / NO Escape) */}
          {showMandatoryUpdateModal && (
            <div
              className="sguard-gh-scrim"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="sguard-update-title"
              aria-describedby="sguard-update-desc"
            >
              <div className="sguard-gh-frame">
                <span className="sguard-gh-rivet sguard-gh-rivet--tl" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--tr" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--bl" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--br" aria-hidden="true" />

                <div className="sguard-gh-header sguard-gh-header--update">
                  <span className="sguard-gh-emblem" aria-hidden="true">
                    <HandPaintedIcon name="sparkle" size={19} color="#2B1002" />
                  </span>
                  <h2 id="sguard-update-title" className="sguard-gh-title">
                    发现新版本
                  </h2>
                </div>

                <div className="sguard-gh-parchment">
                  <p id="sguard-update-desc" className="sguard-gh-body">
                    《少年精灵王》已更新到最新版本！你的冒险进度已经保存好啦，点击下方按钮即可重新进入趣丸岛。
                  </p>
                  <div className="sguard-gh-note">
                    <span className="sguard-gh-note-dot sguard-gh-note-dot--safe" aria-hidden="true" />
                    <span>
                      {syncSnap.status === 'syncing'
                        ? '正在保存最新冒险进度…'
                        : '冒险进度已安全保存'}
                    </span>
                  </div>
                  <div className="sguard-gh-actions">
                    <button
                      type="button"
                      className="sguard-gh-cta sguard-gh-cta--green"
                      disabled={updateReloading}
                      onClick={handleConfirmMandatoryUpdate}
                    >
                      <HandPaintedIcon name="refresh" size={18} color="#FFFDF5" />
                      <span>{updateReloading ? '正在重新进入…' : '确定并重新进入'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Single-Active Eviction & Multi-Tab Superseded Full-Stage Blocking Modal (NO dismiss / NO re-kick) */}
          {sessionLock && (
            <div
              className="sguard-gh-scrim sguard-gh-scrim--lock"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="sguard-lock-title"
              aria-describedby="sguard-lock-desc"
            >
              <div className="sguard-gh-frame">
                <span className="sguard-gh-rivet sguard-gh-rivet--tl" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--tr" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--bl" aria-hidden="true" />
                <span className="sguard-gh-rivet sguard-gh-rivet--br" aria-hidden="true" />

                <div
                  className={`sguard-gh-header ${
                    sessionLock.kind === 'account_replaced'
                      ? 'sguard-gh-header--replaced'
                      : 'sguard-gh-header--tab'
                  }`}
                >
                  <span className="sguard-gh-emblem" aria-hidden="true">
                    <HandPaintedIcon name="warningSign" size={19} color="#2B1002" />
                  </span>
                  <h2 id="sguard-lock-title" className="sguard-gh-title">
                    {sessionLock.kind === 'unconfirmed' ? '请核对冒险进度' : sessionLock.kind === 'slot_retired'
                      ? '角色已变更'
                      : sessionLock.kind === 'account_replaced' ? '账号已在别处登录' : '已在其他页面打开'}
                  </h2>
                </div>

                <div className="sguard-gh-parchment">
                  <p id="sguard-lock-desc" className="sguard-gh-body">
                    {sessionLock.kind === 'slot_retired' || sessionLock.kind === 'unconfirmed'
                      ? sessionLock.message
                      : sessionLock.kind === 'account_replaced'
                        ? '你的账号刚刚在另一台设备登录，当前连接已自动断开，以保护你的冒险进度不被覆盖。'
                        : '你已在另一个页面打开了《少年精灵王》。为了防止进度冲突，当前页面已暂停保存。'}
                  </p>
                  <div className="sguard-gh-actions">
                    {sessionLock.kind !== 'tab_superseded' ? (
                      <button
                        type="button"
                        className="sguard-gh-cta sguard-gh-cta--gold"
                        onClick={sessionLock.kind === 'account_replaced' ? handleReloginFromLock : reselectFromServer}
                      >
                        <HandPaintedIcon name="exitDoor" size={18} color="#2B1002" />
                        <span>{sessionLock.kind === 'account_replaced' ? '重新登录' : '重新选择训练师'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="sguard-gh-cta sguard-gh-cta--gold"
                        onClick={() => {
                          audio.playSfx('click');
                          window.location.reload();
                        }}
                      >
                        <HandPaintedIcon name="refresh" size={18} color="#2B1002" />
                        <span>切回此页并重新加载</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* GLOBAL FEEDBACK ACCESS ON NON-WORLD SCREENS (FB-9: Login / Server / Starter; hidden in live battle so corners stay 100% clear) */}
          {(screen === 'login' || screen === 'server' || screen === 'starter') &&
            !battle &&
            !loadingState &&
            !assetLoading &&
            !globalFeedbackOpen &&
            activeModal?.kind !== 'feedback' && (
              <button
                type="button"
                aria-label="意见信箱"
                title="意见信箱 · 遇到问题随时反馈"
                onClick={() => {
                  audio.playSfx('click');
                  trackEvent('feedback_open', {
                    mapId: save?.mapId ?? screen,
                    tutorialStep,
                  });
                  setGlobalFeedbackOpen(true);
                }}
                style={{
                  position: 'absolute',
                  right: screen === 'starter' ? 28 : 12,
                  top: screen === 'starter' ? 62 : 'auto',
                  bottom: screen === 'starter' ? 'auto' : battle ? 10 : 12,
                  zIndex: 72,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  height: 30,
                  padding: '0 11px',
                  borderRadius: 999,
                  border: '2px solid #1E0802',
                  background: 'linear-gradient(180deg, #FFE47A 0%, #E7961A 100%)',
                  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.85), 0 2px 6px rgba(14,4,1,0.55)',
                  color: '#2A0D03',
                  fontSize: 12,
                  fontWeight: 900,
                  cursor: 'pointer',
                }}
              >
                <HandPaintedIcon name="feedbackQuill" size={14} color="#2A0D03" />
                <span>意见反馈</span>
              </button>
            )}

          {/* GLOBAL FEEDBACK MODAL (Works across Login / Server / Starter / World / Battle — FB-9) */}
          {(globalFeedbackOpen || activeModal?.kind === 'feedback') && (
            <FeedbackModal
              key={feedbackOwner}
              draft={feedbackDraft}
              currentMapId={battle ? `battle:${save?.mapId ?? 'wild'}` : save?.mapId ?? screen}
              mapName={
                battle
                  ? `对战中 · ${currentMap.name}`
                  : screen === 'world' && save
                    ? currentMap.name
                    : screen === 'login'
                      ? '账号登录 / 选择角色'
                      : screen === 'server'
                        ? '选择服务器'
                        : screen === 'starter'
                          ? '选择初始伙伴'
                          : '趣丸岛'
              }
              tutorialStep={tutorialStep}
              quwanId={authUser?.quwanId}
              nickname={authUser ? save?.playerName || authUser.displayName || authUser.username : undefined}
              onClose={() => {
                setGlobalFeedbackOpen(false);
                if (activeModal?.kind === 'feedback') setActiveModal(null);
              }}
            />
          )}

          {/* CELEBRATORY REWARD ACQUISITION MODAL (V2 Sunny) */}
          {activeReward && (
            <V2RewardCelebrationHost reward={activeReward} onClose={dismissRewardCelebration} />
          )}

          {/* SAFE TOAST (clears bottom dock compass, hot-spring soak pill, BagPickupToast, dialogue & battle skill bar!) */}
          {toastMsg && !activeReward && (
            <div
              className="sn-toast"
              role="status"
              aria-live="polite"
              style={(() => {
                if (activeModal?.kind === 'pvp') return { top: 74, bottom: 'auto' };
                if (activeModal) return { bottom: 10 };
                if (battle) return { bottom: 104 };
                const hasLeftToast = Boolean(pickupToast || lootToast);
                const isPostFtue = tutorialStep >= 6;
                const isRoomMap = save?.mapId === 'home' || save?.mapId === 'manor';
                if (screen === 'world') {
                  if (save?.mapId === 'route15' && hotSpringSoak.active) {
                    return { top: 80, bottom: 'auto' };
                  }
                  if (hasLeftToast && isPostFtue) {
                    return { top: 80, bottom: 'auto' };
                  }
                }
                if (dialogue) {
                  return { bottom: hasLeftToast ? 250 : 186 };
                }
                if (screen === 'world') {
                  // During outdoor guidance the lower path contains wild
                  // nameplates and the map compass. Clear both top banners.
                  if (!isRoomMap && worldSpotlight) {
                    return { top: 152, bottom: 'auto' };
                  }
                  if (hasLeftToast) {
                    return { bottom: isRoomMap ? 156 : 132 };
                  }
                  return { bottom: isRoomMap ? 92 : 96 };
                }
                return { bottom: 12 };
              })()}
            >
              {toastMsg}
            </div>
          )}

          {/* AUTHENTIC 2013–2014 BOTTOM-LEFT ITEM PICKUP TOAST ([物品] >> [红黑背包/仓库]) */}
          {pickupToast && !battle && !activeReward && (
            <BagPickupToast
              key={pickupToast.id}
              itemId={pickupToast.itemId}
              itemName={pickupToast.itemName}
              count={pickupToast.count}
              destination={pickupToast.destination}
              iconSrc={pickupToast.iconSrc}
              message={pickupToast.message}
              style={{
                bottom: activeModal
                  ? 18
                  : dialogue
                    ? 186
                    : save?.mapId === 'home' || save?.mapId === 'manor'
                      ? 94
                      : 74,
              }}
            />
          )}

          {/* AUTHENTIC BOTTOM-LEFT PAIRED LOOT TOAST (clears frameless room 庄园/精灵+NEW icon!) */}
          {lootToast && !battle && (
            <div
              key={lootToast.id}
              className="sn-loot-toast"
              style={(() => {
                const isRoom = save?.mapId === 'home' || save?.mapId === 'manor';
                if (dialogue) return { bottom: pickupToast ? 244 : 186 };
                if (pickupToast) return { bottom: isRoom ? 152 : 126 };
                return { bottom: isRoom ? 94 : 66 };
              })()}
              role="status"
              aria-live="polite"
            >
              <UiIcon name={lootToast.icon} size={24} />
              <span>{lootToast.text}</span>
            </div>
          )}
        </div>
      </div>

      {/* Mobile landscape quick fullscreen corner pill (safe-area aware, desktop hidden) */}
      {isMobileDevice && !isPortrait && !isFullscreen && !battle && !activeModal && !assetLoading &&
        screen !== 'login' && screen !== 'server' && screen !== 'world' && (
        <div className="mob-gh-corner-tools" aria-label="手机全屏快捷栏">
          <button
            type="button"
            className="mob-gh-fs-pill"
            onClick={handleToggleFullscreen}
            aria-label="全屏游玩"
          >
            <HandPaintedIcon name="fullscreenEnter" size={14} color="#FFF3A8" />
            <span className="mob-gh-fs-pill-label">全屏</span>
          </button>
        </div>
      )}

      {/* Non-blocking Ghibli portrait hint banner on vertical phones */}
      {isMobileDevice && isPortrait && !portraitBarDismissed && (
        <MobilePortraitBar
          onEnterLandscapeFullscreen={() => {
            void (async () => {
              try {
                const el = document.documentElement;
                if (!document.fullscreenElement && el.requestFullscreen) {
                  await el.requestFullscreen();
                }
                const orient = window.screen?.orientation as
                  | (ScreenOrientation & { lock?: (o: string) => Promise<void> })
                  | undefined;
                if (orient?.lock) {
                  await orient.lock('landscape');
                }
              } catch {
                showToast('请打开手机自动旋转并横握屏幕，画面会大两倍哦~', 3200);
              }
            })();
          }}
          onDismiss={() => setPortraitBarDismissed(true)}
        />
      )}
    </main>
  );
}
