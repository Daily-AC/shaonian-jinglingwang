import crypto from 'node:crypto';
import {
  canVisitFestival, festivalProgress, scoreSong, scoreWatch, streetOpen,
  FESTIVAL_FLAG, FESTIVAL_EVOLUTION, FESTIVAL_REWARD,
  type FestivalPlay, type FestivalResult, type FestivalPhoto,
} from '../../shared/festival.ts';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { prepareSaveDualWriteArtifacts, syncLeaderboardScoreRow } from '../db.ts';
import {
  assertSlotEffect,
  RETIRED_SLOT_MESSAGE,
  RetiredSlotError,
  retiredSlotVersion,
} from '../slotVersions.ts';
import {
  buildMaxedNianshouInstance,
  computeSaveTutorialStep,
  getNewYearNianshouPhase,
  isWithinNewYearQualifyWindow,
  NEW_YEAR_2027_EVENT_KEY,
  type ClaimNewYearNianshouRequest,
  type ClaimNewYearNianshouResult,
} from '../../shared/newYearNianshou.ts';
import {
  ALL_SPECIES,
  SPECIES,
  getSpecies,
} from '../../src/data/sprites.ts';
import { buildSummonPoolForLevel, missingBronzeSpecies } from '../../src/engine/summonPool.ts';
import type {
  HuntKind,
  HuntModuleState,
  HuntTempLoot,
  SaveSlot,
  SpriteInstance,
  StatKey,
  Stats,
  V3SaveExtension,
} from '../../src/data/types.ts';
import {
  BASIC_NATURES_12,
  COSTUMES_BY_ID,
  DAILY_ACTIVITY_TASKS,
  HONOR_VIP_TIERS,
  ITEMS,
  QUWAN_TIMES_ISSUES,
  ZODIAC_SIGNS,
  getNature,
} from '../../src/data/world.ts';
import {
  HUNT_TEMP_BOX_CAP,
  HUNT_TIERS,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  MAX_IV,
  MAX_PARTY_SIZE,
  SUMMON_ABANDON_EXP_GAIN,
  SUMMON_EXPAND_COST_PEARLS,
  SUMMON_EXPAND_EXP_GAIN,
  addExp,
  addSummonCircleExp,
  applyEv,
  calcCatchChance,
  calcCrownGrade,
  calcStats,
  createSpriteInstance,
  evolveSprite,
  getTotalEvs,
  isMaxIvs,
  resetEvsToPool,
  rollDailySummonOffer,
  rollHunt3Tier,
  summonCircleExpCap,
} from '../../src/engine/core.ts';
import { MAX_SAVE_CONTAINER_ITEMS, validateSaveSlotPayload } from '../../shared/protocol.ts';
import type {
  AuthoritativeActionResponse,
  GachaConstellationDrawRequest,
  GachaConstellationDrawResult,
  GachaDragonOrbRequest,
  GachaDragonOrbResult,
  GachaEggShopRequest,
  GachaEggShopResult,
  GachaFlipCardRequest,
  GachaFlipCardResult,
  GachaHuntDrawRequest,
  GachaHuntDrawResult,
  GachaSummonCatchRequest,
  GachaSummonCatchResult,
  GachaSummonRollRequest,
  GachaSummonRollResult,
  PetEvAllocateRequest,
  PetEvAllocateResult,
  PetIvWashRequest,
  PetIvWashResult,
  PetMegaEvolveRequest,
  PetMegaEvolveResult,
  PetNatureRollRequest,
  PetNatureRollResult,
  PetNatureUpgradeRequest,
  PetNatureUpgradeResult,
  QuotaActivityKey,
  QuotaConfigMap,
  SaveConflictResponse,
  ShopBuyCostumeRequest,
  ShopBuyCostumeResult,
  ShopBuyItemRequest,
  ShopBuyItemResult,
  ShopStampDrawRequest,
  ShopStampDrawResult,
  StampLotteryPrizeResult,
} from '../../shared/protocol.ts';
import {
  QUOTA_RUNTIME_CONFIG_KEY,
  type QuotaStore,
  cloneDefaultQuotaConfig,
  getPeriodKeyForMode,
  getShanghaiDateKey,
  getShanghaiWeekKey,
  mergeStoredQuotaConfig,
  normalizeQuotaRule,
} from '../quota/index.ts';

// ==================== Constants (100% Aligned with Gameplay Tables) ====================

const ALL_STAT_KEYS: readonly StatKey[] = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
const VALID_STAT_KEYS: ReadonlySet<StatKey> = new Set<StatKey>(ALL_STAT_KEYS);
const VALID_HUNT_KINDS: ReadonlySet<HuntKind> = new Set<HuntKind>(['feast', 'charm', 'pick', 'train']);

export const STAMP_LOTTERY_COST = 20;
export const SUMMON_PEARL_ROLL_COST = 1500;
export const SUMMON_MAX_LEVEL = 12;
export const EGG_SILVER_PRICE = 12000;
export const EGG_GOLD_PRICE = 28000;
export const DRAGON_ORB_COST = 1500;
export const EXTRA_STAR_COST_PEARLS = 400;
export const IV_NUDGE_COST = 800;
export const NATURE_ROLL_COST = 400;
export const NATURE_T2_COST = 4500;
export const MEGA_MIN_LEVEL = 40;

const FLIP_ORB_REWARDS = [1500, 2000, 2500, 3000, 3500, 4200, 5000, 6000, 8000] as const;

interface BillStampOffer {
  id: string;
  kind: 'item' | 'charm';
  targetId: string;
  name: string;
  count: number;
  stamps: number;
}

const BILL_STAMP_OFFERS: readonly BillStampOffer[] = [
  { id: 'st_capsule', kind: 'item', targetId: 'quality_capsule', name: '品质胶囊', count: 1, stamps: 20 },
  { id: 'st_mega', kind: 'item', targetId: 'mega_core', name: '超进化晶核', count: 1, stamps: 12 },
  { id: 'st_master', kind: 'item', targetId: 'ball_master', name: '大师精灵球', count: 1, stamps: 15 },
  { id: 'st_donut', kind: 'item', targetId: 'donut_large', name: '大甜甜圈 ×2', count: 2, stamps: 6 },
  { id: 'st_nature', kind: 'item', targetId: 'nature_tonic', name: '性格培育药剂', count: 1, stamps: 5 },
  { id: 'st_charm_atk', kind: 'charm', targetId: 'charm_atk_3', name: '战神炽印', count: 1, stamps: 10 },
  { id: 'st_charm_spatk', kind: 'charm', targetId: 'charm_spatk_3', name: '玄冰星印', count: 1, stamps: 10 },
  { id: 'st_charm_spd', kind: 'charm', targetId: 'charm_spd_3', name: '雷羽神印', count: 1, stamps: 10 },
];

const BILL_STAMP_OFFERS_BY_ID: ReadonlyMap<string, BillStampOffer> = new Map(
  BILL_STAMP_OFFERS.map((offer) => [offer.id, offer]),
);

interface StampLotteryEntry extends StampLotteryPrizeResult {
  weight: number;
}

const STAMP_LOTTERY_POOL: readonly StampLotteryEntry[] = [
  { itemId: 'quality_capsule', count: 1, label: '品质胶囊 ×1', weight: 22, rare: true },
  { itemId: 'egg_gold', count: 1, label: '黄金精灵蛋 ×1', weight: 16, rare: true },
  { itemId: 'ball_master', count: 1, label: '大师精灵球 ×1', weight: 18, rare: true },
  { itemId: 'mega_core', count: 1, label: '超进化晶核 ×1', weight: 16, rare: true },
  { itemId: 'dish_levelup', count: 2, label: '秘制升级大餐 ×2', weight: 15 },
  { itemId: 'donut_large', count: 4, label: '大甜甜圈 ×4', weight: 13 },
];

const STAMP_LOTTERY_TOTAL_WEIGHT = STAMP_LOTTERY_POOL.reduce((acc, p) => acc + p.weight, 0);

const SILVER_EGG_POOL = (() => {
  const list = ALL_SPECIES.filter(
    (s) => s.starTier.metal === 'silver' && !s.isMega && !s.isLegendary,
  );
  return list.length > 0 ? list : ALL_SPECIES.slice(0, 20);
})();

const GOLD_EGG_POOL = (() => {
  const list = ALL_SPECIES.filter((s) => s.starTier.metal === 'gold' && !s.isMega);
  return list.length > 0 ? list : ALL_SPECIES.slice(0, 20);
})();

// ==================== Error Types ====================

export class ActionError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ActionError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export class ActionVersionConflictError extends Error {
  readonly conflict: SaveConflictResponse;

  constructor(conflict: SaveConflictResponse) {
    super('VERSION_CONFLICT');
    this.name = 'ActionVersionConflictError';
    this.conflict = conflict;
  }
}

// ==================== Cryptographic RNG & Helpers ====================

const RNG_SCALE = 1_000_000_000;

/** Cryptographically uniform float in [0, 1) backed by `crypto.randomInt`. */
function cryptoRng(): number {
  return crypto.randomInt(0, RNG_SCALE) / RNG_SCALE;
}

function cloneSprite(s: SpriteInstance): SpriteInstance {
  return {
    ...s,
    ivs: { ...s.ivs },
    evs: { ...s.evs },
    skillIds: [...s.skillIds],
    learnedSkillIds: [...s.learnedSkillIds],
    skillPps: { ...s.skillPps },
    charms: [...s.charms],
  };
}

function addUnique(list: readonly string[], id: string): string[] {
  return list.includes(id) ? [...list] : [...list, id];
}

function isDoubleGrowthActive(untilIso: string | null, nowMs: number): boolean {
  if (!untilIso) return false;
  const parsed = Date.parse(untilIso);
  return Number.isFinite(parsed) && parsed > nowMs;
}

function calcHonorVipLevel(points: number): number {
  const pts = Math.max(0, Math.floor(points));
  let level = 0;
  for (const tier of HONOR_VIP_TIERS) {
    if (pts >= tier.requiredPoints) {
      level = tier.level;
    }
  }
  return level;
}

function weeklyCatchesForVip(vipLevel: number): number {
  const tier = HONOR_VIP_TIERS.find((t) => t.level === vipLevel);
  return tier ? tier.weeklyGuaranteedCatches : 5;
}

function makeDefaultHunt(day: string): HuntModuleState {
  return {
    tier: 1,
    round: 1,
    todayTries: 0,
    lastDay: day,
    tempBox: [],
    totalExp: 0,
    chefPityReady: false,
  };
}

function hydrateSaveForServer(
  rawSave: SaveSlot,
  serverDate: string,
  serverWeek: string,
): SaveSlot & { v3: V3SaveExtension } {
  const monthKey = serverDate.slice(0, 7);
  const firstIssue = QUWAN_TIMES_ISSUES[0];
  const raw = rawSave.v3;

  const mergedHunts: Record<HuntKind, HuntModuleState> = {
    charm: {
      ...makeDefaultHunt(serverDate),
      ...(raw?.hunts?.charm ?? {}),
      tempBox: Array.isArray(raw?.hunts?.charm?.tempBox) ? [...raw.hunts.charm.tempBox] : [],
    },
    pick: {
      ...makeDefaultHunt(serverDate),
      ...(raw?.hunts?.pick ?? {}),
      tempBox: Array.isArray(raw?.hunts?.pick?.tempBox) ? [...raw.hunts.pick.tempBox] : [],
    },
    train: {
      ...makeDefaultHunt(serverDate),
      ...(raw?.hunts?.train ?? {}),
      tempBox: Array.isArray(raw?.hunts?.train?.tempBox) ? [...raw.hunts.train.tempBox] : [],
    },
    feast: {
      ...makeDefaultHunt(serverDate),
      ...(raw?.hunts?.feast ?? {}),
      tempBox: Array.isArray(raw?.hunts?.feast?.tempBox) ? [...raw.hunts.feast.tempBox] : [],
    },
  };

  const mergedV3: V3SaveExtension = {
    simDayOffset: Math.max(0, Math.floor(raw?.simDayOffset ?? 0)),
    shells: Math.max(0, Math.floor(raw?.shells ?? 0)),
    evPool: Math.max(0, Math.floor(raw?.evPool ?? 0)),
    releasedCount: Math.max(0, Math.floor(raw?.releasedCount ?? 0)),
    hunts: mergedHunts,
    summonCircle: {
      level: 1,
      exp: 0,
      lastSummonDay: '',
      todayOffer: null,
      totalContracted: 0,
      ...(raw?.summonCircle ?? {}),
    },
    hotSpring: {
      lastSoakDay: '',
      monthlyRemaining: 30,
      monthKey,
      totalSoaks: 0,
      speedMode: 'fast30s',
      monkeyCaughtToday: 0,
      ...(raw?.hotSpring ?? {}),
    },
    farmPlots:
      Array.isArray(raw?.farmPlots) && raw.farmPlots.length >= 6
        ? raw.farmPlots.map((p) => ({ ...p }))
        : [0, 1, 2, 3, 4, 5].map((plotId) => ({
            plotId,
            cropId: null,
            plantedAt: 0,
            readyAt: 0,
          })),
    constellation: {
      signIndex: 0,
      lastDay: serverDate,
      todayFreeLeft: 3,
      ...(raw?.constellation ?? {}),
      litStars: Array.isArray(raw?.constellation?.litStars) ? [...raw.constellation.litStars] : [],
    },
    quwanTimes: {
      weekKey: serverWeek,
      teasedP1: false,
      claimedP2: false,
      featuredSpeciesId: firstIssue?.featuredSpeciesId ?? 'nanguawawa',
      issueNo: firstIssue?.issueNo ?? 1,
      ...(raw?.quwanTimes ?? {}),
    },
    dreamSpace: {
      lastDay: serverDate,
      triesLeft: 3,
      featuredSpeciesId: 'shuiyuehu',
      ...(raw?.dreamSpace ?? {}),
    },
    legendPity: { ...(raw?.legendPity ?? {}) },
    weatherHall: {
      wins: 0,
      featuredIndex: 0,
      currentWeather: 'sunny',
      ...(raw?.weatherHall ?? {}),
      claimedMilestones: Array.isArray(raw?.weatherHall?.claimedMilestones)
        ? [...raw.weatherHall.claimedMilestones]
        : [],
    },
    flipCard: {
      lastDay: serverDate,
      todayLeft: 3,
      totalLeft: 30,
      earnedExp: 0,
      ...(raw?.flipCard ?? {}),
      flipped: Array.isArray(raw?.flipCard?.flipped) ? [...raw.flipCard.flipped] : [],
      revealedValues: Array.isArray(raw?.flipCard?.revealedValues)
        ? [...raw.flipCard.revealedValues]
        : [],
    },
    dailyActivity: {
      day: serverDate,
      score: 0,
      ...(raw?.dailyActivity ?? {}),
      completedIds: Array.isArray(raw?.dailyActivity?.completedIds)
        ? [...raw.dailyActivity.completedIds]
        : [],
      claimedChests: Array.isArray(raw?.dailyActivity?.claimedChests)
        ? [...raw.dailyActivity.claimedChests]
        : [],
    },
    honorVip: {
      level: 0,
      points: 0,
      lastSignDay: '',
      totalSignDays: 0,
      weeklyGuaranteedCatchLeft: 5,
      weekKey: serverWeek,
      ...(raw?.honorVip ?? {}),
    },
    mailbox: Array.isArray(raw?.mailbox) ? [...raw.mailbox] : [],
    gymRanks: { ...(raw?.gymRanks ?? {}) },
    billBlessingDay: raw?.billBlessingDay,
    calendarMode: raw?.calendarMode ?? 'quwan',
    dragonOrbClaimedCount: Math.max(0, Math.floor(raw?.dragonOrbClaimedCount ?? 0)),
  };

  const rawDaily = rawSave.daily;
  const safeDaily: SaveSlot['daily'] = {
    dateKey:
      typeof rawDaily?.dateKey === 'string' && rawDaily.dateKey.trim().length > 0
        ? rawDaily.dateKey
        : serverDate,
    signedIn: Boolean(rawDaily?.signedIn),
    thermometerClaimed: Boolean(rawDaily?.thermometerClaimed),
    constellationStars: Number.isFinite(rawDaily?.constellationStars)
      ? Math.max(0, Math.floor(rawDaily.constellationStars))
      : 0,
    illusionLeft: Number.isFinite(rawDaily?.illusionLeft)
      ? Math.max(0, Math.floor(rawDaily.illusionLeft))
      : 3,
    ivAttemptsLeft: Number.isFinite(rawDaily?.ivAttemptsLeft)
      ? Math.max(0, Math.floor(rawDaily.ivAttemptsLeft))
      : 5,
    natureAttemptsLeft: Number.isFinite(rawDaily?.natureAttemptsLeft)
      ? Math.max(0, Math.floor(rawDaily.natureAttemptsLeft))
      : 5,
    guaranteedCatchesLeft: Number.isFinite(rawDaily?.guaranteedCatchesLeft)
      ? Math.max(0, Math.floor(rawDaily.guaranteedCatchesLeft))
      : 5,
    quizAnsweredIds: Array.isArray(rawDaily?.quizAnsweredIds) ? [...rawDaily.quizAnsweredIds] : [],
  };

  const rawStats = rawSave.stats;
  const safeStats: SaveSlot['stats'] = {
    battlesWon: Number.isFinite(rawStats?.battlesWon) ? Math.max(0, Math.floor(rawStats.battlesWon)) : 0,
    wildCaught: Number.isFinite(rawStats?.wildCaught) ? Math.max(0, Math.floor(rawStats.wildCaught)) : 0,
    bossesDefeated: Array.isArray(rawStats?.bossesDefeated) ? [...rawStats.bossesDefeated] : [],
    towerBestFloor: Number.isFinite(rawStats?.towerBestFloor)
      ? Math.max(0, Math.floor(rawStats.towerBestFloor))
      : 0,
    tianjiCleared: Number.isFinite(rawStats?.tianjiCleared)
      ? Math.max(0, Math.floor(rawStats.tianjiCleared))
      : 0,
    kingWarTitles: Number.isFinite(rawStats?.kingWarTitles)
      ? Math.max(0, Math.floor(rawStats.kingWarTitles))
      : 0,
    hotSpringTicks: Number.isFinite(rawStats?.hotSpringTicks)
      ? Math.max(0, Math.floor(rawStats.hotSpringTicks))
      : 0,
    evWheelSpins: Number.isFinite(rawStats?.evWheelSpins)
      ? Math.max(0, Math.floor(rawStats.evWheelSpins))
      : 0,
    megaEvolutions: Number.isFinite(rawStats?.megaEvolutions)
      ? Math.max(0, Math.floor(rawStats.megaEvolutions))
      : 0,
  };

  return {
    ...rawSave,
    pearls: Number.isFinite(rawSave.pearls) ? Math.max(0, Math.floor(rawSave.pearls)) : 0,
    stamps: Number.isFinite(rawSave.stamps) ? Math.max(0, Math.floor(rawSave.stamps)) : 0,
    party: Array.isArray(rawSave.party) ? rawSave.party.map(cloneSprite) : [],
    storage: Array.isArray(rawSave.storage) ? rawSave.storage.map(cloneSprite) : [],
    seenSpecies: Array.isArray(rawSave.seenSpecies) ? [...rawSave.seenSpecies] : [],
    caughtSpecies: Array.isArray(rawSave.caughtSpecies) ? [...rawSave.caughtSpecies] : [],
    items:
      rawSave.items && typeof rawSave.items === 'object' && !Array.isArray(rawSave.items)
        ? { ...rawSave.items }
        : {},
    charmInventory: Array.isArray(rawSave.charmInventory) ? [...rawSave.charmInventory] : [],
    ownedCostumes:
      Array.isArray(rawSave.ownedCostumes) && rawSave.ownedCostumes.length > 0
        ? [...rawSave.ownedCostumes]
        : ['starter_cap'],
    badges: Array.isArray(rawSave.badges) ? [...rawSave.badges] : [],
    completedQuests: Array.isArray(rawSave.completedQuests) ? [...rawSave.completedQuests] : [],
    flags:
      rawSave.flags && typeof rawSave.flags === 'object' && !Array.isArray(rawSave.flags)
        ? { ...rawSave.flags }
        : {},
    foundEasterEggs: Array.isArray(rawSave.foundEasterEggs) ? [...rawSave.foundEasterEggs] : [],
    eggs: Array.isArray(rawSave.eggs) ? [...rawSave.eggs] : [],
    daily: safeDaily,
    stats: safeStats,
    v3: mergedV3,
  };
}

function addSpriteToSave(
  save: SaveSlot & { v3: V3SaveExtension },
  inst: SpriteInstance,
  countCatch = true,
): { destination: 'party' | 'storage' } {
  const destination: 'party' | 'storage' =
    save.party.length < MAX_PARTY_SIZE ? 'party' : 'storage';
  if (destination === 'party') {
    save.party.push(inst);
  } else {
    save.storage.push(inst);
  }
  save.seenSpecies = addUnique(save.seenSpecies, inst.speciesId);
  save.caughtSpecies = addUnique(save.caughtSpecies, inst.speciesId);
  if (countCatch) save.stats.wildCaught += 1;
  return { destination };
}

function recordDailyTaskInPlace(
  save: SaveSlot & { v3: V3SaveExtension },
  taskId: string,
  serverDate: string,
): void {
  const task = DAILY_ACTIVITY_TASKS.find((t) => t.id === taskId);
  if (!task) return;

  if (save.v3.dailyActivity.day !== serverDate) {
    if (save.v3.dailyActivity.day && save.v3.dailyActivity.day > serverDate) {
      // Migrate legacy future virtual-day progress (from offline simDayOffset) onto serverDate instead of wiping!
      save.v3.dailyActivity = {
        day: serverDate,
        score: save.v3.dailyActivity.score,
        completedIds: [...save.v3.dailyActivity.completedIds],
        claimedChests: [...save.v3.dailyActivity.claimedChests],
      };
    } else {
      save.v3.dailyActivity = {
        day: serverDate,
        score: 0,
        completedIds: [],
        claimedChests: [],
      };
    }
  }
  if (save.v3.dailyActivity.completedIds.includes(taskId)) {
    return;
  }

  save.v3.dailyActivity.score += task.points;
  save.v3.dailyActivity.completedIds.push(taskId);

  const prevLevel = save.v3.honorVip.level;
  const nextPoints = save.v3.honorVip.points + Math.max(0, Math.floor(task.honorPoints));
  const newLevel = Math.max(prevLevel, calcHonorVipLevel(nextPoints));
  save.v3.honorVip.points = nextPoints;
  save.v3.honorVip.level = newLevel;
  if (newLevel > prevLevel) {
    const extraCatches = Math.max(
      0,
      weeklyCatchesForVip(newLevel) - weeklyCatchesForVip(prevLevel),
    );
    if (extraCatches > 0) {
      save.v3.honorVip.weeklyGuaranteedCatchLeft += extraCatches;
      save.daily.guaranteedCatchesLeft += extraCatches;
    }
  }
}

// ==================== DB Row Interfaces ====================

interface SaveRow {
  version: number;
  updated_at: string;
  payload_json: string;
}

interface RuntimeConfigRow {
  value_json: string;
}

interface QuotaUsageRow {
  used_count: number;
  voucher_used: number;
  bonus_plays: number;
}

interface WalletRow {
  voucher_balance: number;
  double_growth_until: string | null;
}

interface TxContext {
  userId: number;
  slotIndex: 0 | 1 | 2;
  nowMs: number;
  nowIso: string;
  serverDate: string;
  serverWeek: string;
  save: SaveSlot & { v3: V3SaveExtension };
  doubleGrowthActive: boolean;
  /** Atomically checks & consumes `count` plays of `activityKey` inside the current `BEGIN IMMEDIATE` transaction. */
  consumeQuotaInTx: (
    activityKey: QuotaActivityKey,
    count: number,
    useVoucher?: boolean,
    customExhaustedMessage?: string,
  ) => {
    remainingAfter: number | null;
    vouchersSpent: number;
    mode: 'unlimited' | 'daily_cap' | 'weekly_cap';
  };
  /** Reads current remaining plays for `activityKey` inside the transaction without consuming. */
  peekQuotaRemainingInTx: (activityKey: QuotaActivityKey) => {
    remaining: number | null;
    mode: 'unlimited' | 'daily_cap' | 'weekly_cap';
  };
}

export interface ActionsEngineDeps {
  rawDb: DatabaseSync;
  quotaStore: QuotaStore;
  now?: () => number;
  eventNow?: () => number;
}

// ==================== Authoritative Actions Engine ====================

import {
  applyDreamRefill,
  applyTour,
  dayAt,
  DREAM_DAILY_FREE,
  DREAM_MAX_BONUS,
  dreamAt,
  dreamRemaining,
  progressAt,
  type TourCommand,
} from '../../src/engine/islandTour.ts';
import { canVisit, tourRank } from '../../src/data/exp1World.ts';
export class AuthoritativeActionsEngine {
  private readonly rawDb: DatabaseSync;
  private readonly quotaStore: QuotaStore;
  private readonly now: () => number;
  private readonly eventNow: () => number;
  private activeSessionTokenHash: string | undefined = undefined;

  private readonly stmtGetSave: StatementSync;
  private readonly stmtUpdateSave: StatementSync;
  private readonly stmtGetConfig: StatementSync;
  private readonly stmtGetWallet: StatementSync;
  private readonly stmtGetUsage: StatementSync;
  private readonly stmtAddUsage: StatementSync;
  private readonly stmtDeductWalletVouchers: StatementSync;

  constructor(deps: ActionsEngineDeps) {
    this.rawDb = deps.rawDb;
    this.quotaStore = deps.quotaStore;
    this.now = deps.now ?? Date.now;
    this.eventNow = deps.eventNow ?? this.now;

    this.stmtGetSave = this.rawDb.prepare(
      'SELECT version, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
    );
    this.stmtUpdateSave = this.rawDb.prepare(`
      UPDATE saves
      SET version = ?,
          pearls = ?,
          badge_count = ?,
          updated_at = ?,
          payload_json = ?,
          payload_bin = ?,
          state_hash = ?,
          last_write_id = NULL,
          last_write_hash = NULL,
          last_write_overrides = NULL,
          summary_json = ?,
          dual_write_gen = dual_write_gen + 1,
          row_rev = row_rev + 1
      WHERE user_id = ? AND slot_index = ?
    `);
    this.stmtGetConfig = this.rawDb.prepare(
      'SELECT value_json FROM runtime_config WHERE key = ?',
    );
    this.stmtGetWallet = this.rawDb.prepare(
      'SELECT voucher_balance, double_growth_until FROM user_quota_wallets WHERE user_id = ?',
    );
    this.stmtGetUsage = this.rawDb.prepare(`
      SELECT used_count, voucher_used, bonus_plays
      FROM user_quota_usage
      WHERE user_id = ? AND activity_key = ? AND period_key = ?
    `);
    this.stmtAddUsage = this.rawDb.prepare(`
      INSERT INTO user_quota_usage (
        user_id, activity_key, period_key, used_count, voucher_used, bonus_plays, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, activity_key, period_key) DO UPDATE SET
        used_count = user_quota_usage.used_count + excluded.used_count,
        voucher_used = user_quota_usage.voucher_used + excluded.voucher_used,
        bonus_plays = user_quota_usage.bonus_plays + excluded.bonus_plays,
        updated_at = excluded.updated_at
    `);
    this.stmtDeductWalletVouchers = this.rawDb.prepare(`
      UPDATE user_quota_wallets
      SET voucher_balance = voucher_balance - ?, updated_at = ?
      WHERE user_id = ? AND voucher_balance >= ?
    `);
  }

  withSessionTokenHash<T>(tokenHash: string | undefined, fn: () => T): T {
    const prev = this.activeSessionTokenHash;
    this.activeSessionTokenHash = tokenHash;
    try {
      return fn();
    } finally {
      this.activeSessionTokenHash = prev;
    }
  }

  private assertSessionActiveInTx(userId: number, nowMs: number): void {
    const tokenHash = this.activeSessionTokenHash;
    if (!tokenHash) return;
    const row = this.rawDb
      .prepare('SELECT user_id, expires_at, replaced_at FROM sessions WHERE token_hash = ? LIMIT 1')
      .get(tokenHash) as
      | { user_id: number; expires_at: string; replaced_at: string | null }
      | undefined;
    if (!row || Date.parse(row.expires_at) <= nowMs) {
      throw new ActionError(401, 'UNAUTHORIZED', '请先登录账号');
    }
    if (row.replaced_at !== null || row.user_id !== userId) {
      throw new ActionError(401, 'SESSION_REPLACED', '你的账号已在另一处登录，当前连接已断开');
    }
  }

  private readQuotasInTx(): QuotaConfigMap {
    const row = this.stmtGetConfig.get(QUOTA_RUNTIME_CONFIG_KEY) as RuntimeConfigRow | undefined;
    if (!row) return cloneDefaultQuotaConfig();
    return mergeStoredQuotaConfig(row.value_json);
  }

  private readWalletInTx(userId: number): WalletRow {
    const row = this.stmtGetWallet.get(userId) as WalletRow | undefined;
    return row ?? { voucher_balance: 0, double_growth_until: null };
  }

  private readUsageInTx(
    userId: number,
    activityKey: QuotaActivityKey,
    periodKey: string,
  ): QuotaUsageRow {
    const row = this.stmtGetUsage.get(userId, activityKey, periodKey) as QuotaUsageRow | undefined;
    return row ?? { used_count: 0, voucher_used: 0, bonus_plays: 0 };
  }

  /**
   * Executes a single authoritative action inside ONE SQLite `BEGIN IMMEDIATE` transaction
   * (zero nested transactions):
   * 1. Loads & validates save slot + `expectedVersion` (409 VERSION_CONFLICT if stale).
   * 2. Hydrates save & reads authoritative `doubleGrowthActive` from `user_quota_wallets`.
   * 3. Runs `mutate(ctx)` which validates prerequisites BEFORE consuming quota.
   * 4. Persists updated `saves` row (`version = version + 1`) and `COMMIT`s atomically.
   * 5. Fetches fresh read-only `quotaState` if requested.
   */
  private executeTransactional<TResult>(
    userId: number,
    slotIndex: 0 | 1 | 2,
    expectedVersion: number | undefined,
    options: { includeQuotaState?: boolean },
    mutate: (ctx: TxContext) => TResult,
  ): AuthoritativeActionResponse<TResult> {
    let nowMs!: number;
    let nowIso!: string;
    let nextVersion!: number;
    let savedCopy!: SaveSlot;
    let actionResult!: TResult;
    let doubleGrowthActive!: boolean;
    let quotaState: AuthoritativeActionResponse<TResult>['quotaState'];

    this.rawDb.exec('BEGIN IMMEDIATE');
    try {
      // Sample authoritative wall-clock AFTER acquiring SQLite's write lock so midnight/hour
      // boundaries are evaluated strictly at the transaction execution instant.
      nowMs = this.now();
      nowIso = new Date(nowMs).toISOString();
      const serverDate = getShanghaiDateKey(nowMs);
      const serverWeek = getShanghaiWeekKey(nowMs);

      this.assertSessionActiveInTx(userId, nowMs);
      const row = this.stmtGetSave.get(userId, slotIndex) as SaveRow | undefined;
      const retired = retiredSlotVersion(this.rawDb, userId, slotIndex);
      if (retired > 0 && (!row || (expectedVersion ?? 0) <= retired)) {
        throw new ActionError(412, 'SLOT_RETIRED', RETIRED_SLOT_MESSAGE);
      }
      if (!row) {
        throw new ActionError(404, 'SLOT_EMPTY', '这个冒险存档还是空的，请先创建角色哦！');
      }

      const parsed = JSON.parse(row.payload_json) as SaveSlot;
      if (expectedVersion !== undefined && row.version !== expectedVersion) {
        throw new ActionVersionConflictError({
          error: 'VERSION_CONFLICT',
          serverVersion: row.version,
          updatedAt: row.updated_at,
          save: parsed,
        });
      }

      const save = hydrateSaveForServer(parsed, serverDate, serverWeek);
      const wallet = this.readWalletInTx(userId);
      doubleGrowthActive = isDoubleGrowthActive(wallet.double_growth_until, nowMs);

      let cachedQuotas: QuotaConfigMap | null = null;
      const getQuotas = (): QuotaConfigMap => {
        if (!cachedQuotas) {
          cachedQuotas = this.readQuotasInTx();
        }
        return cachedQuotas;
      };

      const peekQuotaRemainingInTx: TxContext['peekQuotaRemainingInTx'] = (activityKey) => {
        const quotas = getQuotas();
        const rule = normalizeQuotaRule(activityKey, quotas[activityKey]);
        if (rule.mode === 'unlimited') {
          return { remaining: null, mode: rule.mode };
        }
        const periodKey = getPeriodKeyForMode(rule.mode, nowMs);
        const usage = this.readUsageInTx(userId, activityKey, periodKey);
        const remaining = Math.max(0, rule.limit + usage.bonus_plays - usage.used_count);
        return { remaining, mode: rule.mode };
      };

      const consumeQuotaInTx: TxContext['consumeQuotaInTx'] = (
        activityKey,
        count,
        useVoucher = false,
        customExhaustedMessage,
      ) => {
        if (!Number.isInteger(count) || count <= 0) {
          throw new ActionError(400, 'INVALID_COUNT', '操作次数必须是正整数哦！');
        }
        const quotas = getQuotas();
        const rule = normalizeQuotaRule(activityKey, quotas[activityKey]);
        const periodKey = getPeriodKeyForMode(rule.mode, nowMs);
        const usage = this.readUsageInTx(userId, activityKey, periodKey);

        if (rule.mode === 'unlimited') {
          this.stmtAddUsage.run(userId, activityKey, periodKey, count, 0, 0, nowIso);
          return { remainingAfter: null, vouchersSpent: 0, mode: rule.mode };
        }

        const available = Math.max(0, rule.limit + usage.bonus_plays - usage.used_count);
        const usedFree = Math.min(available, count);
        const shortfall = count - usedFree;
        let vouchersSpent = 0;

        if (shortfall > 0) {
          if (!useVoucher) {
            const resetHint = rule.mode === 'weekly_cap' ? '下周一零点刷新' : '明天零点刷新';
            const periodLabel = rule.mode === 'weekly_cap' ? '本周' : '今天';
            const fallbackMsg = rule.allowVoucher
              ? `${periodLabel}的次数已经用完啦，可以用活动重置券补充次数，或者等${resetHint}哦！`
              : `${periodLabel}的次数已经用完啦，请等${resetHint}再来哦！`;
            throw new ActionError(
              409,
              'QUOTA_EXCEEDED',
              customExhaustedMessage ?? fallbackMsg,
            );
          }
          if (!rule.allowVoucher) {
            throw new ActionError(400, 'VOUCHER_DISABLED', '这个活动暂不支持使用活动重置券哦！');
          }
          vouchersSpent = shortfall * rule.voucherCost;
          const deducted = this.stmtDeductWalletVouchers.run(
            vouchersSpent,
            nowIso,
            userId,
            vouchersSpent,
          );
          if (Number(deducted.changes) !== 1) {
            throw new ActionError(
              409,
              'INSUFFICIENT_VOUCHERS',
              `活动重置券不太够哦（需要 ${vouchersSpent} 张）。`,
            );
          }
        }

        this.stmtAddUsage.run(
          userId,
          activityKey,
          periodKey,
          count,
          vouchersSpent,
          shortfall,
          nowIso,
        );

        const remainingAfter = Math.max(
          0,
          rule.limit + usage.bonus_plays + shortfall - (usage.used_count + count),
        );
        return { remainingAfter, vouchersSpent, mode: rule.mode };
      };

      const ctx: TxContext = {
        userId,
        slotIndex,
        nowMs,
        nowIso,
        serverDate,
        serverWeek,
        save,
        doubleGrowthActive,
        consumeQuotaInTx,
        peekQuotaRemainingInTx,
      };

      actionResult = mutate(ctx);

      save.updatedAt = nowIso;
      const validated = validateSaveSlotPayload(save, slotIndex);
      if (!validated.ok) {
        throw new ActionError(400, 'INVALID_SAVE', validated.error);
      }

      nextVersion = row.version + 1;
      const pearls = Math.max(0, Math.floor(save.pearls));
      const badgeCount = Array.isArray(save.badges) ? save.badges.length : 0;
      const payloadJson = JSON.stringify(save);
      const artifacts = prepareSaveDualWriteArtifacts(
        userId,
        slotIndex,
        nextVersion,
        nowIso,
        save,
        payloadJson,
      );

      this.stmtUpdateSave.run(
        nextVersion,
        pearls,
        badgeCount,
        nowIso,
        payloadJson,
        artifacts.payloadBin,
        artifacts.stateHash,
        artifacts.summaryJson,
        userId,
        slotIndex,
      );
      syncLeaderboardScoreRow(this.rawDb, userId, slotIndex, nextVersion, save, nowIso);

      // Read quotaState inside the same transaction BEFORE COMMIT so any read failure
      // rolls back voucher/save mutations atomically (zero partial commit on 500).
      if (options.includeQuotaState) {
        quotaState = this.quotaStore.getQuotaState(userId, nowMs);
        doubleGrowthActive = quotaState.doubleGrowthActive;
      }

      this.rawDb.exec('COMMIT');
      savedCopy = save;
    } catch (err) {
      try {
        this.rawDb.exec('ROLLBACK');
      } catch {
        // Ignore rollback error if SQLite already aborted
      }
      throw err;
    }

    const response: AuthoritativeActionResponse<TResult> = {
      ok: true,
      slotIndex,
      version: nextVersion,
      updatedAt: nowIso,
      save: savedCopy,
      result: actionResult,
      doubleGrowthActive,
      ...(quotaState ? { quotaState } : {}),
    };

    return response;
  }

  // ==================== Group A: Shop, Costume & Stamp Lottery ====================

  /** 1. POST /api/actions/shop/buy-item */
  shopBuyItem(
    userId: number,
    req: ShopBuyItemRequest,
  ): AuthoritativeActionResponse<ShopBuyItemResult> {
    if (typeof req.itemId !== 'string' || !req.itemId.trim()) {
      throw new ActionError(400, 'INVALID_ITEM', '请选择要购买的道具哦！');
    }
    const itemId = req.itemId.trim();
    const item = ITEMS[itemId];
    if (!item || !Number.isFinite(item.pricePearls) || item.pricePearls <= 0) {
      throw new ActionError(400, 'INVALID_ITEM', '商店里没有售卖这件道具哦！');
    }

    let count = 1;
    if (req.count !== undefined) {
      if (
        typeof req.count !== 'number' ||
        !Number.isInteger(req.count) ||
        req.count < 1 ||
        req.count > 99
      ) {
        throw new ActionError(400, 'INVALID_COUNT', '每次购买数量需在 1 到 99 个之间哦！');
      }
      count = req.count;
    }

    return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
      const cap = item.stackCap ?? item.stackLimit ?? 999;
      const owned = Math.max(0, Math.floor(save.items[itemId] ?? 0));
      if (owned >= cap) {
        throw new ActionError(
          409,
          'STACK_LIMIT_REACHED',
          `【${item.name}】已经装满背包啦（最多可带 ${cap} 个）！`,
        );
      }

      const actual = Math.min(count, cap - owned);
      const totalCost = item.pricePearls * actual;
      if (save.pearls < totalCost) {
        throw new ActionError(
          409,
          'INSUFFICIENT_PEARLS',
          `珍珠不太够哦！购买 ${actual} 个【${item.name}】需要 ${totalCost.toLocaleString()} 珍珠。`,
        );
      }

      save.pearls -= totalCost;
      save.items[itemId] = owned + actual;

      return {
        itemId,
        itemName: item.name,
        count: actual,
        unitPrice: item.pricePearls,
        totalCost,
        remainingPearls: save.pearls,
        ownedCount: owned + actual,
      };
    });
  }

  /** 2. POST /api/actions/shop/buy-costume */
  shopBuyCostume(
    userId: number,
    req: ShopBuyCostumeRequest,
  ): AuthoritativeActionResponse<ShopBuyCostumeResult> {
    if (typeof req.costumeId !== 'string' || !req.costumeId.trim()) {
      throw new ActionError(400, 'INVALID_COSTUME', '请选择喜欢的装扮哦！');
    }
    const costumeId = req.costumeId.trim();
    const costume = COSTUMES_BY_ID[costumeId];
    if (!costume) {
      throw new ActionError(400, 'INVALID_COSTUME', '制衣间里没有找到这套服装哦！');
    }
    if (
      req.currency !== undefined &&
      req.currency !== 'pearls' &&
      req.currency !== 'stamps'
    ) {
      throw new ActionError(400, 'INVALID_CURRENCY', '请选择正确的兑换方式哦！');
    }

    return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
      if (save.ownedCostumes.includes(costumeId)) {
        throw new ActionError(
          409,
          'ALREADY_OWNED',
          `这件【${costume.name}】已经在你的衣柜里啦！`,
        );
      }

      let currency: 'pearls' | 'stamps';
      let cost: number;

      if (costume.pricePearls === 0) {
        currency = 'pearls';
        cost = 0;
      } else if (req.currency === 'stamps') {
        if (!costume.priceStamps || costume.priceStamps <= 0) {
          throw new ActionError(400, 'INVALID_CURRENCY', '这套服装只能用珍珠购买哦！');
        }
        if (save.stamps < costume.priceStamps) {
          throw new ActionError(
            409,
            'INSUFFICIENT_STAMPS',
            `邮票还不够哦！兑换【${costume.name}】需要 ${costume.priceStamps} 张邮票。`,
          );
        }
        currency = 'stamps';
        cost = costume.priceStamps;
        save.stamps -= cost;
      } else if (req.currency === 'pearls') {
        if (save.pearls < costume.pricePearls) {
          throw new ActionError(
            409,
            'INSUFFICIENT_PEARLS',
            `珍珠不太够哦！购买【${costume.name}】需要 ${costume.pricePearls.toLocaleString()} 珍珠。`,
          );
        }
        currency = 'pearls';
        cost = costume.pricePearls;
        save.pearls -= cost;
      } else {
        // Match CostumeRoomModal exact fallback: pearls first, then stamps if supported
        if (save.pearls >= costume.pricePearls) {
          currency = 'pearls';
          cost = costume.pricePearls;
          save.pearls -= cost;
        } else if (
          costume.priceStamps &&
          costume.priceStamps > 0 &&
          save.stamps >= costume.priceStamps
        ) {
          currency = 'stamps';
          cost = costume.priceStamps;
          save.stamps -= cost;
        } else {
          const stampHint =
            costume.priceStamps && costume.priceStamps > 0
              ? `（或 ${costume.priceStamps} 张邮票）`
              : '';
          throw new ActionError(
            409,
            'INSUFFICIENT_PEARLS',
            `珍珠不太够哦！购买【${costume.name}】需要 ${costume.pricePearls.toLocaleString()} 珍珠${stampHint}。`,
          );
        }
      }

      save.ownedCostumes.push(costumeId);
      save.equippedCostumeId = costumeId;

      return {
        costumeId,
        costumeName: costume.name,
        cost,
        currency,
        remainingPearls: save.pearls,
        remainingStamps: save.stamps,
      };
    });
  }

  /** 3. POST /api/actions/shop/stamp-draw */
  shopStampDraw(
    userId: number,
    req: ShopStampDrawRequest,
  ): AuthoritativeActionResponse<ShopStampDrawResult> {
    const action: 'draw' | 'exchange' =
      req.action === 'exchange' || (req.action === undefined && typeof req.offerId === 'string')
        ? 'exchange'
        : req.action === undefined || req.action === 'draw'
          ? 'draw'
          : (() => {
              throw new ActionError(400, 'INVALID_ACTION', '请选择兑换奖品或幸运抽奖哦！');
            })();

    if (action === 'exchange') {
      const offerId = typeof req.offerId === 'string' ? req.offerId.trim() : '';
      const offer = BILL_STAMP_OFFERS_BY_ID.get(offerId);
      if (!offer) {
        throw new ActionError(400, 'INVALID_OFFER', '邮票屋里没有这件兑换好礼哦！');
      }

      return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
        if (save.stamps < offer.stamps) {
          throw new ActionError(
            409,
            'INSUFFICIENT_STAMPS',
            `邮票不够哦！兑换【${offer.name}】需要 ${offer.stamps} 张邮票。`,
          );
        }

        if (offer.kind === 'charm') {
          if (save.charmInventory.length >= MAX_SAVE_CONTAINER_ITEMS) {
            throw new ActionError(
              400,
              'CHARM_INVENTORY_FULL',
              '护符背包已经满啦，请先清理后再兑换哦！',
            );
          }
          save.stamps -= offer.stamps;
          save.charmInventory.push(offer.targetId);
        } else {
          save.stamps -= offer.stamps;
          save.items[offer.targetId] = (save.items[offer.targetId] ?? 0) + offer.count;
        }

        return {
          action: 'exchange',
          offerId: offer.id,
          kind: offer.kind,
          targetId: offer.targetId,
          name: offer.name,
          count: offer.count,
          stampsSpent: offer.stamps,
          remainingStamps: save.stamps,
        };
      });
    }

    const mode: 'single' | 'five' =
      req.mode === undefined || req.mode === 'single'
        ? 'single'
        : req.mode === 'five'
          ? 'five'
          : (() => {
              throw new ActionError(400, 'INVALID_MODE', '抽奖方式仅支持单抽或五连抽哦！');
            })();

    const draws = mode === 'five' ? 5 : 1;
    const totalCost = draws * STAMP_LOTTERY_COST;

    return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
      if (save.stamps < totalCost) {
        throw new ActionError(
          409,
          'INSUFFICIENT_STAMPS',
          `邮票不够哦！比尔幸运抽奖需要 ${totalCost} 张邮票。`,
        );
      }

      save.stamps -= totalCost;
      const prizes: StampLotteryPrizeResult[] = [];
      for (let i = 0; i < draws; i += 1) {
        let roll = crypto.randomInt(0, STAMP_LOTTERY_TOTAL_WEIGHT);
        let picked = STAMP_LOTTERY_POOL[0]!;
        for (const entry of STAMP_LOTTERY_POOL) {
          roll -= entry.weight;
          if (roll < 0) {
            picked = entry;
            break;
          }
        }
        save.items[picked.itemId] = (save.items[picked.itemId] ?? 0) + picked.count;
        prizes.push({
          itemId: picked.itemId,
          count: picked.count,
          label: picked.label,
          ...(picked.rare ? { rare: true } : {}),
        });
      }

      return {
        action: 'draw',
        mode,
        stampsSpent: totalCost,
        remainingStamps: save.stamps,
        prize: prizes[0],
        prizes,
      };
    });
  }

  // ==================== Group B: Gacha & Activity RNG ====================

  setFestivalPhoto(
    userId: number,
    slotIndex: 0 | 1 | 2,
    version: number,
    photo: FestivalPhoto | null,
  ): AuthoritativeActionResponse<{ hung: boolean }> {
    return this.executeTransactional(userId, slotIndex, version, {}, ({ save }) => {
      const book = festivalProgress(save);
      if (photo) {
        if (!streetOpen(book, photo.street)) {
          throw new ActionError(409, 'STREET_LOCKED', '先点亮前面的街道吧。');
        }
        book.photo = photo;
      } else {
        delete book.photo;
      }
      save.flags[FESTIVAL_FLAG] = JSON.stringify(book);
      return { hung: Boolean(photo) };
    });
  }

  completeFestivalPlay(
    userId: number,
    slotIndex: 0 | 1 | 2,
    version: number,
    play: FestivalPlay,
  ): AuthoritativeActionResponse<FestivalResult> {
    return this.executeTransactional(userId, slotIndex, version, {}, ({ save, serverDate }) => {
      if (!canVisitFestival(save)) {
        throw new ActionError(409, 'FESTIVAL_LOCKED', '先去 11 号公路收服一只伙伴，再一起来逛灯会吧。');
      }
      const partner = save.party.find(pet => pet.uid === play.petUid);
      if (!partner || !Object.hasOwn(SPECIES, partner.speciesId)) {
        throw new ActionError(409, 'PARTNER_CHANGED', '这位伙伴不在随身队伍里了，重新选一位吧。');
      }
      const book = festivalProgress(save);
      if (play.kind === 'song' ? !streetOpen(book, play.street) : !book.songs[0]) {
        throw new ActionError(409, 'STREET_LOCKED', '先点亮前面的街道吧。');
      }
      const stars = play.kind === 'song' ? scoreSong(play) : scoreWatch(play);
      if (!stars) throw new ActionError(400, 'INCOMPLETE_FESTIVAL', '灯火还没连起来，再试一次吧。');

      const best = play.kind === 'song' ? book.songs[play.street] : book.watch;
      const result: FestivalResult = {
        first: best === 0, best: Math.max(best, stars), stars,
        newPortrait: !book.companions.includes(partner.speciesId),
      };
      if (result.newPortrait) book.companions.push(partner.speciesId);
      if (play.kind === 'watch') book.watch = result.best;
      else book.songs[play.street] = result.best;

      // Never replace a trained companion, hand out another on replay or
      // count a festival friendship as a wild capture. Keep all old slots valid.
      if (play.kind === 'song' && play.street === 0 && result.first &&
          ![...save.party, ...save.storage].some(p =>
            p.speciesId === FESTIVAL_REWARD || p.speciesId === FESTIVAL_EVOLUTION)) {
        const guest = createSpriteInstance(FESTIVAL_REWARD, 8, {
          crownTarget: 3, caughtMap: '春雷市 · 风铃街', caughtDate: serverDate, rng: cryptoRng,
        });
        result.joined = addSpriteToSave(save, guest, false).destination;
      }
      save.flags[FESTIVAL_FLAG] = JSON.stringify(book);
      return result;
    });
  }

  /** 4. POST /api/actions/gacha/summon-roll */
  gachaSummonRoll(
    userId: number,
    req: GachaSummonRollRequest,
  ): AuthoritativeActionResponse<GachaSummonRollResult> {
    const action = req.action ?? 'roll';
    if (action !== 'roll' && action !== 'expand' && action !== 'discover') {
      throw new ActionError(400, 'INVALID_ACTION', '召唤阵操作方式无效哦！');
    }

    if (action === 'expand') {
      return this.executeTransactional(
        userId,
        req.slotIndex,
        req.expectedVersion,
        { includeQuotaState: true },
        ({ save }) => {
          const circle = save.v3.summonCircle;
          if (circle.level >= SUMMON_MAX_LEVEL) {
            throw new ActionError(409, 'MAX_LEVEL', '召唤阵已经升到满级 Lv.12 啦！');
          }
          if (save.pearls < SUMMON_EXPAND_COST_PEARLS) {
            throw new ActionError(
              409,
              'INSUFFICIENT_PEARLS',
              `珍珠不太够哦！扩建召唤阵需要 ${SUMMON_EXPAND_COST_PEARLS} 珍珠。`,
            );
          }

          const res = addSummonCircleExp(circle, SUMMON_EXPAND_EXP_GAIN, SUMMON_MAX_LEVEL);
          save.pearls -= SUMMON_EXPAND_COST_PEARLS;
          save.v3.summonCircle = res.state;

          return {
            mode: 'expand',
            offer: res.state.todayOffer,
            pearlsSpent: SUMMON_EXPAND_COST_PEARLS,
            level: res.state.level,
            exp: res.state.exp,
            cap: res.cap,
            leveledUp: res.leveledUp,
          };
        },
      );
    }

    const tier = req.tier ?? 'free';
    if (tier !== 'free' && tier !== 'pearl') {
      throw new ActionError(400, 'INVALID_TIER', '召唤方式仅支持免费召唤或珍珠召唤哦！');
    }
    const useVoucher = req.useVoucher === true;

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      { includeQuotaState: true },
      ({ save, serverDate, consumeQuotaInTx }) => {
        const circle = save.v3.summonCircle;
        const pending = circle.todayOffer;
        if (pending && !pending.claimed && !pending.abandoned) {
          throw new ActionError(409, 'OFFER_PENDING', '还有伙伴在等你，先缔结契约或挥别它吧！');
        }

        let pool: string[];
        if (action === 'discover') {
          if (tier !== 'free' || useVoucher) {
            throw new ActionError(400, 'INVALID_TIER', '青铜寻踪只使用现有的免费召唤次数。');
          }
          if (circle.level < 2) {
            throw new ActionError(409, 'DISCOVERY_LOCKED', '把召唤阵升到 2 级，就能寻找青铜伙伴了。');
          }
          pool = missingBronzeSpecies(save.caughtSpecies);
          if (!pool.length) {
            throw new ActionError(409, 'DISCOVERY_COMPLETE', '召唤阵里的青铜伙伴都收服过啦！');
          }
        } else {
          pool = buildSummonPoolForLevel(circle.level);
        }
        let pearlsSpent = 0;

        if (tier === 'pearl') {
          if (save.pearls < SUMMON_PEARL_ROLL_COST) {
            throw new ActionError(
              409,
              'INSUFFICIENT_PEARLS',
              `珍珠不太够哦！珍珠召唤需要 ${SUMMON_PEARL_ROLL_COST.toLocaleString()} 珍珠。`,
            );
          }
          save.pearls -= SUMMON_PEARL_ROLL_COST;
          pearlsSpent = SUMMON_PEARL_ROLL_COST;
        } else {
          // Atomically consume summon_free quota BEFORE rolling the offer (closes peek-before-consume)
          consumeQuotaInTx(
            'summon_free',
            1,
            useVoucher,
            '今日免费召唤次数已经用完啦，可以用活动重置券加次，或者明天零点再来哦！',
          );
        }

        const offer = rollDailySummonOffer(circle.level, pool, cryptoRng);
        const sp = getSpecies(offer.speciesId);

        save.v3.summonCircle = {
          ...circle,
          lastSummonDay: serverDate,
          todayOffer: offer,
        };
        save.seenSpecies = addUnique(save.seenSpecies, offer.speciesId);

        return {
          mode: tier,
          offer,
          pearlsSpent,
          speciesName: sp.name,
          level: circle.level,
          exp: circle.exp,
          cap: summonCircleExpCap(circle.level),
        };
      },
    );
  }

  /** 5. POST /api/actions/gacha/summon-catch */
  gachaSummonCatch(
    userId: number,
    req: GachaSummonCatchRequest,
  ): AuthoritativeActionResponse<GachaSummonCatchResult> {
    const action = req.action ?? 'catch';
    if (action !== 'catch' && action !== 'contract' && action !== 'abandon') {
      throw new ActionError(400, 'INVALID_ACTION', '召唤阵交互方式无效哦！');
    }

    const ballId = typeof req.ballId === 'string' && req.ballId.trim() ? req.ballId.trim() : 'free_heart';
    if (action !== 'abandon' && ballId !== 'free_heart') {
      const ballDef = ITEMS[ballId];
      if (!ballDef || ballDef.category !== 'ball') {
        throw new ActionError(400, 'INVALID_BALL', '请选择有效的精灵球或契约方式哦！');
      }
    }

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      { includeQuotaState: true },
      ({ save, serverDate }) => {
        const circle = save.v3.summonCircle;
        const offer = circle.todayOffer;
        if (!offer || offer.claimed || offer.abandoned) {
          throw new ActionError(
            409,
            'NO_PENDING_OFFER',
            '召唤阵里现在还没有等待契约的精灵伙伴哦，先启动一次召唤吧！',
          );
        }

        const sp = getSpecies(offer.speciesId);

        if (action === 'abandon') {
          const res = addSummonCircleExp(
            {
              ...circle,
              todayOffer: { ...offer, abandoned: true },
            },
            SUMMON_ABANDON_EXP_GAIN,
            SUMMON_MAX_LEVEL,
          );
          save.v3.summonCircle = res.state;
          recordDailyTaskInPlace(save, 'act_summon', serverDate);

          return {
            caught: false,
            abandoned: true,
            speciesName: sp.name,
            isShiny: offer.isShiny,
            expGained: SUMMON_ABANDON_EXP_GAIN,
            circleLevel: res.state.level,
            circleLeveledUp: res.leveledUp,
          };
        }

        const level = 10 + Math.min(15, (circle.level - 1) * 2);
        const candidate = createSpriteInstance(offer.speciesId, level, {
          crownTarget: offer.quality,
          isShiny: offer.isShiny,
          gender: offer.gender === 'male' ? 'M' : 'F',
          nature: offer.natureId,
          caughtMap: '精灵庄园 · 召唤阵',
          caughtDate: serverDate,
          rng: cryptoRng,
        });

        let caught = true;
        if (ballId !== 'free_heart') {
          const ballDef = ITEMS[ballId]!;
          const ownedBalls = Math.max(0, Math.floor(save.items[ballId] ?? 0));
          if (ownedBalls <= 0) {
            throw new ActionError(
              409,
              'INSUFFICIENT_ITEMS',
              `背包里没有【${ballDef.name}】啦，先去商店补货吧！`,
            );
          }
          save.items[ballId] = ownedBalls - 1;
          const roll = calcCatchChance(candidate, ballDef.catchBonus ?? 1.0, {
            guaranteed: Boolean(ballDef.guaranteedCatch),
            rng: cryptoRng,
          });
          caught = roll.caught;
        }

        if (!caught) {
          save.v3.summonCircle = {
            ...circle,
            todayOffer: { ...offer, abandoned: true },
          };
          recordDailyTaskInPlace(save, 'act_summon', serverDate);

          return {
            caught: false,
            fled: true,
            speciesName: sp.name,
            isShiny: offer.isShiny,
            ballUsed: ballId,
          };
        }

        const { destination } = addSpriteToSave(save, candidate);
        save.v3.summonCircle = {
          ...circle,
          todayOffer: { ...offer, claimed: true },
          totalContracted: circle.totalContracted + 1,
        };
        recordDailyTaskInPlace(save, 'act_summon', serverDate);
        recordDailyTaskInPlace(save, 'act_catch', serverDate);

        return {
          caught: true,
          sprite: candidate,
          destination,
          speciesName: sp.name,
          isShiny: candidate.isShiny,
          ballUsed: ballId,
        };
      },
    );
  }

  /** 6. POST /api/actions/gacha/hunt-draw */
  gachaHuntDraw(
    userId: number,
    req: GachaHuntDrawRequest,
  ): AuthoritativeActionResponse<GachaHuntDrawResult> {
    if (typeof req.kind !== 'string' || !VALID_HUNT_KINDS.has(req.kind as HuntKind)) {
      throw new ActionError(400, 'INVALID_HUNT_KIND', '请选择正确的小屋养成玩法哦！');
    }
    const kind = req.kind as HuntKind;

    const action = req.action ?? 'draw';
    if (action !== 'draw' && action !== 'pickup') {
      throw new ActionError(400, 'INVALID_ACTION', '小屋养成操作方式无效哦！');
    }

    if (action === 'pickup') {
      return this.executeTransactional(
        userId,
        req.slotIndex,
        req.expectedVersion,
        { includeQuotaState: true },
        ({ save, doubleGrowthActive }) => {
          const mod = save.v3.hunts[kind];
          if (mod.tempBox.length === 0) {
            throw new ActionError(409, 'EMPTY_TEMP_BOX', '暂存箱还是空的，先来一轮吧！');
          }

          const loots = [...mod.tempBox];
          const rewardItems: Record<string, number> = {};
          const rewardCharms: string[] = [];
          let expGained = 0;
          let evGained = 0;
          let doubleApplied = false;

          for (const entry of loots) {
            const p = entry.payload;
            const alreadyDoubled = p.doubleGrowthApplied === 1;
            if (typeof p.itemId === 'string') {
              const addCount = typeof p.count === 'number' ? p.count : 1;
              save.items[p.itemId] = (save.items[p.itemId] ?? 0) + addCount;
              rewardItems[p.itemId] = (rewardItems[p.itemId] ?? 0) + addCount;
            }
            if (typeof p.charmId === 'string') {
              save.charmInventory.push(p.charmId);
              rewardCharms.push(p.charmId);
            }
            if (typeof p.evPool === 'number') {
              const evVal = !alreadyDoubled && doubleGrowthActive ? p.evPool * 2 : p.evPool;
              if (alreadyDoubled || doubleGrowthActive) doubleApplied = true;
              evGained += evVal;
            }
            if (typeof p.exp === 'number') {
              const expVal = !alreadyDoubled && doubleGrowthActive ? p.exp * 2 : p.exp;
              if (alreadyDoubled || doubleGrowthActive) doubleApplied = true;
              expGained += expVal;
            }
          }

          save.v3.evPool += evGained;
          if (expGained > 0 && save.party[0]) {
            const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
            addExp(save.party[0], expGained, costumeBonus);
          }
          save.v3.hunts[kind] = { ...mod, tempBox: [] };

          return {
            action: 'pickup',
            kind,
            tier: mod.tier,
            nextTier: mod.tier,
            doubleGrowthApplied: doubleApplied,
            costPearls: 0,
            rolledCount: 0,
            promoted: false,
            triggeredPity: false,
            rewardLabel: `一键拾取 ${loots.length} 件战利品`,
            rewards: {
              expGained,
              evGained,
              items: rewardItems,
              charms: rewardCharms,
            },
            loots,
          };
        },
      );
    }

    let requestedTier: 1 | 2 | 3 | undefined;
    if (req.tier !== undefined) {
      if (req.tier !== 1 && req.tier !== 2 && req.tier !== 3) {
        throw new ActionError(400, 'INVALID_TIER', '档位只能选择第 1、2 或 3 阶哦！');
      }
      requestedTier = req.tier;
    }

    let count = 1;
    if (req.count !== undefined) {
      if (
        typeof req.count !== 'number' ||
        !Number.isInteger(req.count) ||
        req.count < 1 ||
        req.count > HUNT_TEMP_BOX_CAP
      ) {
        throw new ActionError(400, 'INVALID_COUNT', '单次连抽次数需在 1 到 16 次之间哦！');
      }
      count = req.count;
    }

    const depositToBox = req.depositToBox === true;
    const useVoucher = req.useVoucher === true;

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      { includeQuotaState: true },
      ({ save, serverDate, doubleGrowthActive, consumeQuotaInTx, peekQuotaRemainingInTx }) => {
        const mod = save.v3.hunts[kind];
        const baseState: HuntModuleState =
          mod.lastDay !== serverDate
            ? { ...mod, todayTries: 0, lastDay: serverDate }
            : { ...mod, tempBox: [...mod.tempBox] };

        const firstTier: 1 | 2 | 3 = requestedTier ?? baseState.tier;
        if (depositToBox && baseState.tempBox.length >= HUNT_TEMP_BOX_CAP) {
          throw new ActionError(409, 'TEMP_BOX_FULL', '暂存箱已经装满啦（16/16），先一键拾取吧！');
        }

        const firstStepCost = HUNT_TIERS[kind].tiers[firstTier - 1]!.cost;
        if (save.pearls < firstStepCost) {
          throw new ActionError(
            409,
            'INSUFFICIENT_PEARLS',
            `珍珠不太够哦！本轮需要 ${firstStepCost.toLocaleString()} 珍珠。`,
          );
        }

        // Check how many rolls quota allows before rolling (so we never exceed quota or burn pearls on failure)
        const peek = peekQuotaRemainingInTx('hunt_feast');
        if (peek.mode !== 'unlimited' && (peek.remaining ?? 0) <= 0 && !useVoucher) {
          throw new ActionError(
            409,
            'QUOTA_EXCEEDED',
            '今日小屋大餐与探险次数已经用完啦，可以用活动重置券加次，或者明天零点再来哦！',
          );
        }

        const maxAllowed =
          peek.mode === 'unlimited' || useVoucher
            ? count
            : Math.min(count, Math.max(0, peek.remaining ?? 0));

        let curState: HuntModuleState = { ...baseState, tier: firstTier };
        let curPearls = save.pearls;
        let rolledCount = 0;
        let promotedAny = false;
        let pityAny = false;
        let totalCost = 0;
        let totalExpGained = 0;
        let totalEvGained = 0;
        let doubleGrowthApplied = false;
        const rewardItems: Record<string, number> = {};
        const rewardCharms: string[] = [];
        const loots: HuntTempLoot[] = [];

        for (let i = 0; i < maxAllowed; i += 1) {
          const stepTier: 1 | 2 | 3 = i === 0 ? firstTier : curState.tier;
          const stepStateForRoll: HuntModuleState = {
            ...curState,
            tier: stepTier,
            // If collecting immediately (not depositing to box), allow rollHunt3Tier even if an old box is full
            tempBox: depositToBox ? curState.tempBox : [],
          };
          const stepCost = HUNT_TIERS[kind].tiers[stepTier - 1]!.cost;
          if (curPearls < stepCost) break;
          if (depositToBox && curState.tempBox.length >= HUNT_TEMP_BOX_CAP) break;

          const roll = rollHunt3Tier(kind, stepStateForRoll, cryptoRng);
          if (!roll.ok || !roll.loot) break;

          const lootCopy: HuntTempLoot = {
            ...roll.loot,
            payload: { ...roll.loot.payload },
          };

          // Apply server-authoritative 2× doubleGrowthActive to EXP (feast) and EV (train)
          let stepExp = roll.expGained;
          if (typeof lootCopy.payload.exp === 'number' && lootCopy.payload.exp > 0) {
            if (doubleGrowthActive) {
              stepExp = lootCopy.payload.exp * 2;
              lootCopy.payload.exp = stepExp;
              lootCopy.payload.doubleGrowthApplied = 1;
              doubleGrowthApplied = true;
            } else {
              stepExp = lootCopy.payload.exp;
            }
          }

          let stepEv = 0;
          if (typeof lootCopy.payload.evPool === 'number' && lootCopy.payload.evPool > 0) {
            if (doubleGrowthActive) {
              stepEv = lootCopy.payload.evPool * 2;
              lootCopy.payload.evPool = stepEv;
              lootCopy.payload.doubleGrowthApplied = 1;
              lootCopy.subLabel = `努力值池 +${stepEv}（双倍祝福）`;
              doubleGrowthApplied = true;
            } else {
              stepEv = lootCopy.payload.evPool;
            }
          }

          curPearls -= roll.costPearls;
          totalCost += roll.costPearls;
          totalExpGained += stepExp;
          totalEvGained += stepEv;
          rolledCount += 1;
          if (roll.promoted) promotedAny = true;
          if (roll.triggeredPity) pityAny = true;

          if (typeof lootCopy.payload.itemId === 'string') {
            const addCount =
              typeof lootCopy.payload.count === 'number' ? lootCopy.payload.count : 1;
            rewardItems[lootCopy.payload.itemId] =
              (rewardItems[lootCopy.payload.itemId] ?? 0) + addCount;
          }
          if (typeof lootCopy.payload.charmId === 'string') {
            rewardCharms.push(lootCopy.payload.charmId);
          }

          loots.push(lootCopy);
          curState = {
            ...roll.nextState,
            lastDay: serverDate,
            totalExp: curState.totalExp + stepExp,
            tempBox: depositToBox ? [...curState.tempBox, lootCopy] : curState.tempBox,
          };
        }

        if (rolledCount === 0) {
          throw new ActionError(409, 'HUNT_BLOCKED', '暂时无法继续本轮探索，请检查珍珠或暂存箱空间哦！');
        }

        // Atomically consume exact rolledCount from hunt_feast server quota
        consumeQuotaInTx(
          'hunt_feast',
          rolledCount,
          useVoucher,
          '今日小屋大餐与探险次数已经用完啦，可以用活动重置券加次，或者明天零点再来哦！',
        );

        save.pearls = curPearls;
        save.v3.hunts[kind] = curState;

        if (!depositToBox) {
          for (const [itemId, addCount] of Object.entries(rewardItems)) {
            save.items[itemId] = (save.items[itemId] ?? 0) + addCount;
          }
          for (const charmId of rewardCharms) {
            save.charmInventory.push(charmId);
          }
          if (totalEvGained > 0) {
            save.v3.evPool += totalEvGained;
          }
          if (totalExpGained > 0 && save.party[0]) {
            const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
            addExp(save.party[0], totalExpGained, costumeBonus);
          }
        }

        recordDailyTaskInPlace(save, 'act_hunt', serverDate);

        const lastLoot = loots[loots.length - 1];
        const rewardLabel =
          rolledCount === 1
            ? (lastLoot?.label ?? '丰厚战利品')
            : `${HUNT_TIERS[kind].title} ×${rolledCount}`;

        return {
          action: 'draw',
          kind,
          tier: firstTier,
          nextTier: curState.tier,
          doubleGrowthApplied,
          costPearls: totalCost,
          rolledCount,
          promoted: promotedAny,
          triggeredPity: pityAny,
          rewardLabel,
          rewards: {
            expGained: totalExpGained,
            evGained: totalEvGained,
            items: rewardItems,
            charms: rewardCharms,
          },
          loots,
        };
      },
    );
  }

  /** 7. POST /api/actions/gacha/egg-shop */
  gachaEggShop(
    userId: number,
    req: GachaEggShopRequest,
  ): AuthoritativeActionResponse<GachaEggShopResult> {
    if (req.action !== 'buy' && req.action !== 'hatch') {
      throw new ActionError(400, 'INVALID_ACTION', '请选择购买精灵蛋或孵化精灵蛋哦！');
    }
    if (req.tier !== 'silver' && req.tier !== 'gold') {
      throw new ActionError(400, 'INVALID_TIER', '精灵蛋仅支持白银精灵蛋或黄金精灵蛋哦！');
    }

    const tier = req.tier;
    const itemId: 'egg_silver' | 'egg_gold' = tier === 'silver' ? 'egg_silver' : 'egg_gold';
    const label = tier === 'silver' ? '白银精灵蛋' : '黄金精灵蛋';
    const price = tier === 'silver' ? EGG_SILVER_PRICE : EGG_GOLD_PRICE;

    if (req.action === 'buy') {
      return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
        const cap = ITEMS[itemId]?.stackCap ?? 50;
        const owned = Math.max(0, Math.floor(save.items[itemId] ?? 0));
        if (owned >= cap) {
          throw new ActionError(409, 'STACK_LIMIT_REACHED', `【${label}】已经装满啦（上限 ${cap} 颗）！`);
        }
        if (save.pearls < price) {
          throw new ActionError(
            409,
            'INSUFFICIENT_PEARLS',
            `珍珠不太够哦！购买【${label}】需要 ${price.toLocaleString()} 珍珠。`,
          );
        }

        save.pearls -= price;
        save.items[itemId] = owned + 1;

        return {
          action: 'buy',
          tier,
          itemId,
          costPearls: price,
          remainingPearls: save.pearls,
          eggCount: owned + 1,
        };
      });
    }

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      {},
      ({ save, serverDate }) => {
        const owned = Math.max(0, Math.floor(save.items[itemId] ?? 0));
        if (owned <= 0) {
          throw new ActionError(
            409,
            'INSUFFICIENT_ITEMS',
            `背包里还没有【${label}】哦，先购买一颗再孵化吧！`,
          );
        }

        const pool = tier === 'silver' ? SILVER_EGG_POOL : GOLD_EGG_POOL;
        const picked = pool[crypto.randomInt(0, pool.length)]!;
        const shinyChance = tier === 'gold' ? 0.18 : 0.08;
        const isShiny = cryptoRng() < shinyChance;
        const crown: 1 | 2 | 3 | 4 | 5 = isShiny
          ? 5
          : tier === 'gold'
            ? cryptoRng() < 0.6
              ? 4
              : 3
            : cryptoRng() < 0.4
              ? 4
              : cryptoRng() < 0.75
                ? 3
                : 2;

        const newborn = createSpriteInstance(picked.id, tier === 'gold' ? 15 : 10, {
          crownTarget: crown,
          isShiny,
          caughtMap: '孵蛋室',
          caughtDate: serverDate,
          rng: cryptoRng,
        });

        save.items[itemId] = owned - 1;
        const { destination } = addSpriteToSave(save, newborn);
        recordDailyTaskInPlace(save, 'act_catch', serverDate);

        return {
          action: 'hatch',
          tier,
          itemId,
          eggCount: owned - 1,
          sprite: newborn,
          destination,
          speciesName: picked.name,
          isShiny: newborn.isShiny,
          crownGrade: newborn.crownGrade,
        };
      },
    );
  }

  /** 8. POST /api/actions/gacha/dragon-orb */
  gachaDragonOrb(
    userId: number,
    req: GachaDragonOrbRequest,
  ): AuthoritativeActionResponse<GachaDragonOrbResult> {
    const action = req.action ?? 'summon';
    if (action !== 'collect' && action !== 'summon') {
      throw new ActionError(400, 'INVALID_ACTION', '七星龙珠操作方式无效哦！');
    }

    if (action === 'collect') {
      return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
        if (save.pearls < DRAGON_ORB_COST) {
          throw new ActionError(
            409,
            'INSUFFICIENT_PEARLS',
            `珍珠不太够哦！寻珠一次需要 ${DRAGON_ORB_COST.toLocaleString()} 珍珠。`,
          );
        }

        const misses = Math.max(0, Math.floor(Number(save.flags.dragonOrbMiss ?? 0)));
        const guaranteed = misses >= 2;
        const hit = guaranteed || cryptoRng() < 0.64;

        if (hit) {
          save.pearls -= DRAGON_ORB_COST;
          save.items.dragon_orb = (save.items.dragon_orb ?? 0) + 1;
          save.flags.dragonOrbMiss = 0;

          return {
            action: 'collect',
            hit: true,
            guaranteed,
            pearlsSpent: DRAGON_ORB_COST,
            consolationPearls: 0,
            bonusDonuts: 0,
            dragonOrbs: save.items.dragon_orb,
            missCount: 0,
          };
        }

        save.pearls = save.pearls - DRAGON_ORB_COST + 500;
        save.items.donut_small = (save.items.donut_small ?? 0) + 2;
        save.flags.dragonOrbMiss = misses + 1;

        return {
          action: 'collect',
          hit: false,
          guaranteed: false,
          pearlsSpent: DRAGON_ORB_COST,
          consolationPearls: 500,
          bonusDonuts: 2,
          dragonOrbs: save.items.dragon_orb ?? 0,
          missCount: misses + 1,
        };
      });
    }

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      {},
      ({ save, serverDate }) => {
        const orbs = Math.max(0, Math.floor(save.items.dragon_orb ?? 0));
        if (orbs < 7) {
          throw new ActionError(
            409,
            'INSUFFICIENT_ORBS',
            `还需要集齐 7 颗七星龙珠才能召唤仙女龙哦（当前 ${orbs}/7 颗）！`,
          );
        }

        const isShiny = cryptoRng() < 0.16;
        const pet = createSpriteInstance('xiannvlong', 40, {
          crownTarget: isShiny ? 5 : 4,
          isShiny,
          caughtMap: '七星神龙许愿坛',
          caughtDate: serverDate,
          rng: cryptoRng,
        });

        save.items.dragon_orb = orbs - 7;
        const { destination } = addSpriteToSave(save, pet);
        save.v3.dragonOrbClaimedCount = (save.v3.dragonOrbClaimedCount ?? 0) + 1;
        recordDailyTaskInPlace(save, 'act_catch', serverDate);

        return {
          action: 'summon',
          dragonOrbs: save.items.dragon_orb,
          claimedCount: save.v3.dragonOrbClaimedCount,
          sprite: pet,
          destination,
          speciesName: getSpecies('xiannvlong').name,
          isShiny: pet.isShiny,
          crownGrade: pet.crownGrade,
        };
      },
    );
  }

  /** 9. POST /api/actions/gacha/constellation-draw */
  gachaConstellationDraw(
    userId: number,
    req: GachaConstellationDrawRequest,
  ): AuthoritativeActionResponse<GachaConstellationDrawResult> {
    const action = req.action ?? 'light';
    if (action !== 'light' && action !== 'advance') {
      throw new ActionError(400, 'INVALID_ACTION', '星座操作方式无效哦！');
    }

    if (req.signIndex !== undefined) {
      if (
        typeof req.signIndex !== 'number' ||
        !Number.isInteger(req.signIndex) ||
        req.signIndex < 0 ||
        req.signIndex >= ZODIAC_SIGNS.length
      ) {
        throw new ActionError(400, 'INVALID_SIGN_INDEX', '请选择有效的星座哦！');
      }
    }
    if (req.starIndex !== undefined) {
      if (
        typeof req.starIndex !== 'number' ||
        !Number.isInteger(req.starIndex) ||
        req.starIndex < 0 ||
        req.starIndex > 30
      ) {
        throw new ActionError(400, 'INVALID_STAR_INDEX', '星辰序号无效哦！');
      }
    }

    const usePearls = req.usePearls === true;
    const useVoucher = req.useVoucher === true;

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      { includeQuotaState: true },
      ({ save, serverDate, consumeQuotaInTx }) => {
        const cons = save.v3.constellation;
        const clampedSignIdx = Math.max(0, Math.min(ZODIAC_SIGNS.length - 1, cons.signIndex));
        const curSign = ZODIAC_SIGNS[clampedSignIdx]!;

        if (action === 'advance') {
          const litSet = new Set(cons.litStars);
          if (litSet.size < curSign.stars.length) {
            throw new ActionError(
              409,
              'SIGN_INCOMPLETE',
              `请先把【${curSign.name}】的所有星辰点亮，再开启下一座星宫哦！`,
            );
          }
          if (clampedSignIdx >= ZODIAC_SIGNS.length - 1) {
            throw new ActionError(409, 'ALL_SIGNS_COMPLETE', '十二星座已经全部点亮圆满啦！');
          }
          const nextIndex = clampedSignIdx + 1;
          const nextSign = ZODIAC_SIGNS[nextIndex]!;
          save.v3.constellation = {
            ...cons,
            signIndex: nextIndex,
            litStars: [],
            lastDay: serverDate,
          };

          return {
            action: 'advance',
            signIndex: nextIndex,
            signName: nextSign.name,
            bonusCp: 0,
            completedSign: false,
            signCompleteBonusCp: 0,
            usedFree: false,
            pearlsSpent: 0,
          };
        }

        if (req.signIndex !== undefined && req.signIndex !== clampedSignIdx) {
          throw new ActionError(
            409,
            'WRONG_CONSTELLATION',
            `请按顺序先点亮当前的【${curSign.name}】哦！`,
          );
        }

        const litSet = new Set(cons.litStars);
        const nextStar = curSign.stars.find((s) => !litSet.has(s.index));
        if (!nextStar) {
          throw new ActionError(
            409,
            'SIGN_ALREADY_COMPLETE',
            `【${curSign.name}】的星辰已经全部点亮啦，点击开启下一座星座吧！`,
          );
        }

        if (req.starIndex !== undefined && req.starIndex !== nextStar.index) {
          throw new ActionError(
            400,
            'INVALID_STAR_ORDER',
            `请按星脉顺序点亮下一颗星：【${nextStar.label}】！`,
          );
        }

        let pearlsSpent = 0;
        let usedFree = false;
        let nextFreeLeft = cons.todayFreeLeft;

        if (usePearls) {
          if (save.pearls < EXTRA_STAR_COST_PEARLS) {
            throw new ActionError(
              409,
              'INSUFFICIENT_PEARLS',
              `珍珠不太够哦！用珍珠点亮星辰需要 ${EXTRA_STAR_COST_PEARLS} 珍珠。`,
            );
          }
          save.pearls -= EXTRA_STAR_COST_PEARLS;
          pearlsSpent = EXTRA_STAR_COST_PEARLS;
        } else {
          const q = consumeQuotaInTx(
            'constellation',
            1,
            useVoucher,
            `今日免费星光已经用完啦！可以花 ${EXTRA_STAR_COST_PEARLS} 珍珠继续点亮，或者使用活动重置券哦！`,
          );
          usedFree = true;
          if (q.remainingAfter !== null) {
            nextFreeLeft = Math.max(0, q.remainingAfter);
          }
        }

        const nextLit = [...cons.litStars, nextStar.index];
        const completedSign = nextLit.length >= curSign.stars.length;

        save.daily.constellationStars += 1;
        save.v3.constellation = {
          ...cons,
          signIndex: clampedSignIdx,
          litStars: nextLit,
          lastDay: serverDate,
          todayFreeLeft: nextFreeLeft,
        };
        recordDailyTaskInPlace(save, 'act_constellation', serverDate);

        return {
          action: 'light',
          signIndex: clampedSignIdx,
          signName: curSign.name,
          starIndex: nextStar.index,
          starLabel: nextStar.label,
          bonusCp: nextStar.bonusCp,
          completedSign,
          signCompleteBonusCp: completedSign ? curSign.bonusCpComplete : 0,
          usedFree,
          pearlsSpent,
        };
      },
    );
  }

  /** 10. POST /api/actions/gacha/flip-card */
  gachaFlipCard(
    userId: number,
    req: GachaFlipCardRequest,
  ): AuthoritativeActionResponse<GachaFlipCardResult> {
    const action = req.action ?? 'flip';
    if (action !== 'flip' && action !== 'reset') {
      throw new ActionError(400, 'INVALID_ACTION', '幸运翻牌操作方式无效哦！');
    }

    if (action === 'reset') {
      return this.executeTransactional(
        userId,
        req.slotIndex,
        req.expectedVersion,
        { includeQuotaState: true },
        ({ save, serverDate }) => {
          save.v3.flipCard = {
            ...save.v3.flipCard,
            lastDay: serverDate,
            flipped: [],
            revealedValues: [],
          };
          return {
            action: 'reset',
            baseExp: 0,
            expReward: 0,
            doubleGrowthApplied: false,
            bonusItems: { donut_mid: 0, donut_large: 0 },
            boardReset: true,
            flippedCount: 0,
          };
        },
      );
    }

    if (
      typeof req.cardIndex !== 'number' ||
      !Number.isInteger(req.cardIndex) ||
      req.cardIndex < 0 ||
      req.cardIndex > 11
    ) {
      throw new ActionError(400, 'INVALID_CARD_INDEX', '请选择 0 到 11 号星光牌哦！');
    }
    const cardIndex = req.cardIndex;
    const useVoucher = req.useVoucher === true;

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      { includeQuotaState: true },
      ({ save, serverDate, doubleGrowthActive, consumeQuotaInTx }) => {
        const cur = save.v3.flipCard;
        const boardReset = cur.lastDay !== serverDate || cur.flipped.length >= 12;
        const flipped = boardReset ? [] : [...cur.flipped];
        const revealedValues = boardReset
          ? Array.from({ length: 12 }, () => 0)
          : Array.from({ length: 12 }, (_, i) => cur.revealedValues[i] ?? 0);

        if (flipped.includes(cardIndex)) {
          throw new ActionError(
            409,
            'CARD_ALREADY_FLIPPED',
            '这张星光牌已经翻开过啦，换一张试试吧！',
          );
        }

        const q = consumeQuotaInTx(
          'flip_card',
          1,
          useVoucher,
          '今日幸运翻牌次数已经用完啦，可以用活动重置券加次，或者明天零点再来哦！',
        );

        const baseExp = FLIP_ORB_REWARDS[crypto.randomInt(0, FLIP_ORB_REWARDS.length)]!;
        const expReward = doubleGrowthActive ? baseExp * 2 : baseExp;
        flipped.push(cardIndex);
        revealedValues[cardIndex] = expReward;

        const nextFlippedCount = flipped.length;
        const bonusMid = nextFlippedCount === 3 ? 1 : 0;
        const bonusLarge = nextFlippedCount === 6 ? 1 : 0;

        if (save.party[0]) {
          const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
          addExp(save.party[0], expReward, costumeBonus);
        }
        if (bonusMid > 0) {
          save.items.donut_mid = (save.items.donut_mid ?? 0) + bonusMid;
        }
        if (bonusLarge > 0) {
          save.items.donut_large = (save.items.donut_large ?? 0) + bonusLarge;
        }

        save.v3.flipCard = {
          ...cur,
          lastDay: serverDate,
          todayLeft: q.remainingAfter === null ? 99 : Math.max(0, q.remainingAfter),
          totalLeft: Math.max(0, cur.totalLeft - 1),
          flipped,
          revealedValues,
          earnedExp: cur.earnedExp + expReward,
        };
        recordDailyTaskInPlace(save, 'act_flipcard', serverDate);

        return {
          action: 'flip',
          cardIndex,
          baseExp,
          expReward,
          doubleGrowthApplied: doubleGrowthActive,
          bonusItems: {
            donut_mid: bonusMid,
            donut_large: bonusLarge,
          },
          boardReset,
          flippedCount: nextFlippedCount,
        };
      },
    );
  }

  // ==================== Group C: Pet Upgrades & Evolution ====================

  /** 11. POST /api/actions/pet/iv-wash */
  petIvWash(
    userId: number,
    req: PetIvWashRequest,
  ): AuthoritativeActionResponse<PetIvWashResult> {
    if (typeof req.spriteUid !== 'string' || !req.spriteUid.trim()) {
      throw new ActionError(400, 'INVALID_SPRITE_UID', '请选择要强化的精灵伙伴哦！');
    }
    const spriteUid = req.spriteUid.trim();
    const useVoucher = req.useVoucher === true;

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      { includeQuotaState: true },
      ({ save, consumeQuotaInTx }) => {
        const sprite = save.party.find((p) => p.uid === spriteUid);
        if (!sprite) {
          throw new ActionError(404, 'SPRITE_NOT_FOUND', '在随身队伍里没有找到这只精灵哦！');
        }
        if (isMaxIvs(sprite.ivs)) {
          throw new ActionError(409, 'ALREADY_MAX_IV', '这只精灵已经是全六维 31 满天赋啦！');
        }

        const stoneCount = Math.max(0, Math.floor(save.items.iv_stone ?? 0));
        const useStone = stoneCount > 0;
        const allAtLeast25 = ALL_STAT_KEYS.every((k) => sprite.ivs[k] >= 25);

        if (!useStone && allAtLeast25) {
          throw new ActionError(
            409,
            'IV_CAP_NEEDS_STONE',
            '常规强化已达 25 上限！需要「个体修炼石」或「品质胶囊」才能继续突破至 31 满值哦！',
          );
        }
        if (!useStone && save.pearls < IV_NUDGE_COST) {
          throw new ActionError(
            409,
            'INSUFFICIENT_PEARLS',
            `珍珠不太够哦！天赋强化需要 ${IV_NUDGE_COST} 珍珠或 1 颗个体修炼石。`,
          );
        }

        // Prerequisites validated first -> now atomically consume iv_upgrade quota!
        const q = consumeQuotaInTx(
          'iv_upgrade',
          1,
          useVoucher,
          '今日天赋强化次数已经用完啦，可以用活动重置券补充次数，或者明天零点再来哦！',
        );

        const nextIvs: Stats = { ...sprite.ivs };
        const gains: Partial<Record<StatKey, number>> = {};

        if (useStone) {
          for (const key of ALL_STAT_KEYS) {
            const cur = nextIvs[key];
            const next = Math.min(MAX_IV, cur + 2);
            if (next > cur) {
              nextIvs[key] = next;
              gains[key] = next - cur;
            }
          }
          save.items.iv_stone = stoneCount - 1;
        } else {
          const candidates = ALL_STAT_KEYS.filter((k) => nextIvs[k] < 25).sort(
            (a, b) => nextIvs[a] - nextIvs[b],
          );
          const pickCount = Math.min(candidates.length, 3 + (cryptoRng() < 0.4 ? 1 : 0));
          for (let i = 0; i < pickCount; i += 1) {
            const key = candidates[i]!;
            const bump = crypto.randomInt(1, 4); // +1 ~ +3
            const next = Math.min(25, nextIvs[key] + bump);
            if (next > nextIvs[key]) {
              gains[key] = next - nextIvs[key];
              nextIvs[key] = next;
            }
          }
          save.pearls -= IV_NUDGE_COST;
        }

        const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
        const beforeHp = calcStats(sprite, costumeBonus).hp;
        const prevCrown = sprite.crownGrade;
        const wasShiny = sprite.isShiny;

        sprite.ivs = nextIvs;
        const newCrownGrade = calcCrownGrade(nextIvs);
        const nextShiny = wasShiny || newCrownGrade === 5;
        sprite.crownGrade = newCrownGrade;
        sprite.isShiny = nextShiny;

        const afterHp = calcStats(sprite, costumeBonus).hp;
        if (sprite.hp > 0) {
          sprite.hp = Math.min(afterHp, sprite.hp + Math.max(0, afterHp - beforeHp));
        }

        if (q.remainingAfter !== null) {
          save.daily.ivAttemptsLeft = Math.max(0, q.remainingAfter);
        }

        return {
          spriteUid,
          gains,
          newCrownGrade,
          crownedUp: newCrownGrade > prevCrown,
          unlockedShiny: !wasShiny && nextShiny,
          usedStone: useStone,
          pearlsSpent: useStone ? 0 : IV_NUDGE_COST,
        };
      },
    );
  }

  /** 12. POST /api/actions/pet/nature-roll */
  petNatureRoll(
    userId: number,
    req: PetNatureRollRequest,
  ): AuthoritativeActionResponse<PetNatureRollResult> {
    if (typeof req.spriteUid !== 'string' || !req.spriteUid.trim()) {
      throw new ActionError(400, 'INVALID_SPRITE_UID', '请选择要重塑性格的精灵伙伴哦！');
    }
    const spriteUid = req.spriteUid.trim();
    const useVoucher = req.useVoucher === true;

    return this.executeTransactional(
      userId,
      req.slotIndex,
      req.expectedVersion,
      { includeQuotaState: true },
      ({ save, consumeQuotaInTx }) => {
        const sprite = save.party.find((p) => p.uid === spriteUid);
        if (!sprite) {
          throw new ActionError(404, 'SPRITE_NOT_FOUND', '在随身队伍里没有找到这只精灵哦！');
        }
        if (save.pearls < NATURE_ROLL_COST) {
          throw new ActionError(
            409,
            'INSUFFICIENT_PEARLS',
            `珍珠不太够哦！随机培育性格需要 ${NATURE_ROLL_COST} 珍珠。`,
          );
        }

        const q = consumeQuotaInTx(
          'nature_roll',
          1,
          useVoucher,
          '今日性格随机培育次数已经用完啦，可以用活动重置券补充次数，或者明天零点再来哦！',
        );

        const oldNature = sprite.nature;
        const curNature = getNature(oldNature);
        const baseName = curNature.name.replace(/[ⅡⅢ]/g, '');
        const pool = BASIC_NATURES_12.filter((n) => n.plus !== null && n.name !== baseName);
        const picked = pool[crypto.randomInt(0, pool.length)]!;

        save.pearls -= NATURE_ROLL_COST;
        sprite.nature = picked.name;

        if (q.remainingAfter !== null) {
          save.daily.natureAttemptsLeft = Math.max(0, q.remainingAfter);
        }

        return {
          spriteUid,
          oldNature,
          newNature: picked.name,
          cost: NATURE_ROLL_COST,
          remainingPearls: save.pearls,
        };
      },
    );
  }

  /** 13. POST /api/actions/pet/nature-upgrade */
  petNatureUpgrade(
    userId: number,
    req: PetNatureUpgradeRequest,
  ): AuthoritativeActionResponse<PetNatureUpgradeResult> {
    if (typeof req.spriteUid !== 'string' || !req.spriteUid.trim()) {
      throw new ActionError(400, 'INVALID_SPRITE_UID', '请选择要进阶性格的精灵伙伴哦！');
    }
    const spriteUid = req.spriteUid.trim();

    return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
      const sprite = save.party.find((p) => p.uid === spriteUid);
      if (!sprite) {
        throw new ActionError(404, 'SPRITE_NOT_FOUND', '在随身队伍里没有找到这只精灵哦！');
      }

      const oldNature = sprite.nature;
      const curNature = getNature(oldNature);
      if (curNature.tier >= 2) {
        throw new ActionError(
          409,
          'ALREADY_UPGRADED',
          `这只精灵已经是高阶性格【${curNature.name}】啦！`,
        );
      }

      const tonicCount = Math.max(0, Math.floor(save.items.nature_tonic ?? 0));
      const useTonic = tonicCount > 0;
      if (!useTonic && save.pearls < NATURE_T2_COST) {
        throw new ActionError(
          409,
          'INSUFFICIENT_PEARLS',
          `需要 1 瓶性格培育药剂或 ${NATURE_T2_COST.toLocaleString()} 珍珠才能进阶性格哦！`,
        );
      }

      const def = getSpecies(sprite.speciesId);
      const chosenBase =
        curNature.plus !== null
          ? curNature.name
          : def.recommendedNature.replace(/[ⅡⅢ]/g, '') || '固执';
      const newNature = `${chosenBase}Ⅱ`;

      if (useTonic) {
        save.items.nature_tonic = tonicCount - 1;
      } else {
        save.pearls -= NATURE_T2_COST;
      }
      sprite.nature = newNature;

      return {
        spriteUid,
        oldNature,
        newNature,
        usedTonic: useTonic,
        cost: useTonic ? 0 : NATURE_T2_COST,
        remainingPearls: save.pearls,
      };
    });
  }

  /** 14. POST /api/actions/pet/ev-allocate */
  petEvAllocate(
    userId: number,
    req: PetEvAllocateRequest,
  ): AuthoritativeActionResponse<PetEvAllocateResult> {
    if (typeof req.spriteUid !== 'string' || !req.spriteUid.trim()) {
      throw new ActionError(400, 'INVALID_SPRITE_UID', '请选择要分配努力值的精灵伙伴哦！');
    }
    const spriteUid = req.spriteUid.trim();

    if (req.reset === true) {
      return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
        const sprite = save.party.find((p) => p.uid === spriteUid);
        if (!sprite) {
          throw new ActionError(404, 'SPRITE_NOT_FOUND', '在随身队伍里没有找到这只精灵哦！');
        }
        const totalEv = getTotalEvs(sprite.evs);
        if (totalEv <= 0) {
          throw new ActionError(409, 'NO_EV_TO_RESET', '这只精灵还没有可回收的努力值哦！');
        }
        const tonicCount = Math.max(0, Math.floor(save.items.ev_reset_tonic ?? 0));
        if (tonicCount <= 0) {
          throw new ActionError(
            409,
            'INSUFFICIENT_ITEMS',
            '背包里还没有「努力值重置药剂」哦，可以先去商店购买！',
          );
        }

        const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
        const { refunded } = resetEvsToPool(sprite, costumeBonus);
        save.items.ev_reset_tonic = tonicCount - 1;
        save.v3.evPool += refunded;

        return {
          spriteUid,
          reset: true,
          allocated: 0,
          refunded,
          remainingEvPool: save.v3.evPool,
          totalEv: 0,
        };
      });
    }

    if (typeof req.stat !== 'string' || !VALID_STAT_KEYS.has(req.stat as StatKey)) {
      throw new ActionError(400, 'INVALID_STAT', '请选择要提升的能力项目哦！');
    }
    const stat = req.stat as StatKey;

    if (
      typeof req.amount !== 'number' ||
      !Number.isInteger(req.amount) ||
      req.amount < 1 ||
      req.amount > MAX_EV_TOTAL
    ) {
      throw new ActionError(400, 'INVALID_AMOUNT', '分配的努力值数量需为 1 到 510 之间的整数哦！');
    }
    const amount = req.amount;

    return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
      const sprite = save.party.find((p) => p.uid === spriteUid);
      if (!sprite) {
        throw new ActionError(404, 'SPRITE_NOT_FOUND', '在随身队伍里没有找到这只精灵哦！');
      }

      if (save.v3.evPool < amount) {
        throw new ActionError(
          409,
          'INSUFFICIENT_EV_POOL',
          `努力值池点数不太够哦（当前可用 ${save.v3.evPool} 点）。`,
        );
      }

      const totalEv = getTotalEvs(sprite.evs);
      const roomTotal = Math.max(0, MAX_EV_TOTAL - totalEv);
      if (roomTotal <= 0) {
        throw new ActionError(
          409,
          'EV_TOTAL_LIMIT',
          `这只精灵的总努力值已经达到 ${MAX_EV_TOTAL} 上限啦！`,
        );
      }

      const roomStat = Math.max(0, MAX_EV_SINGLE - sprite.evs[stat]);
      if (roomStat <= 0) {
        throw new ActionError(
          409,
          'EV_STAT_LIMIT',
          `这项能力的努力值已经达到 ${MAX_EV_SINGLE} 上限啦！`,
        );
      }

      const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
      const allocated = applyEv(sprite, stat, amount, costumeBonus);
      if (allocated <= 0) {
        throw new ActionError(409, 'EV_LIMIT_REACHED', '努力值已经达到上限，无法继续分配啦！');
      }

      save.v3.evPool = Math.max(0, save.v3.evPool - allocated);

      return {
        spriteUid,
        stat,
        allocated,
        remainingEvPool: save.v3.evPool,
        newStatEv: sprite.evs[stat],
        totalEv: getTotalEvs(sprite.evs),
      };
    });
  }

  playIsland(userId: number, slot: 0 | 1 | 2, version: number, command: TourCommand) {
    const wantsVoucher = Boolean(command.useVoucher || command.refillDream);
    return this.executeTransactional(
      userId,
      slot,
      version,
      { includeQuotaState: wantsVoucher },
      ({ save, nowMs, nowIso }) => {
        const dream = dreamAt(nowMs);
        if (command.refillDream) {
          if (!command.useVoucher) {
            throw new ActionError(400, 'INVALID_ISLAND', '请使用活动重置券补充幻梦空间次数哦！');
          }
          if (tourRank(save.badges) < 5 || !canVisit(dream.map, save.badges)) {
            throw new ActionError(409, 'ISLAND_CLOSED', '集齐对应道馆勋章后才能进入当小时红圈城镇哦！');
          }
          if (command.map !== dream.map || command.period !== dream.step) {
            throw new ActionError(409, 'ISLAND_CLOSED', '红圈城镇刚刚切换，请刷新后再使用重置券哦！');
          }
          if (!save.party.some((s) => s.hp > 0)) {
            throw new ActionError(409, 'PARTY_FAINTED', '先用精灵治疗仪恢复伙伴体力再来挑战吧！');
          }
          const p = progressAt(save, nowMs);
          const curBonus = Math.max(0, Math.floor(p.dreamBonus ?? 0));
          if (p.day !== dayAt(nowMs) || curBonus >= DREAM_MAX_BONUS || p.dream >= DREAM_DAILY_FREE + DREAM_MAX_BONUS) {
            throw new ActionError(409, 'QUOTA_EXCEEDED', '今日幻梦空间补充次数已达上限，明天再来吧！');
          }
          const deducted = this.stmtDeductWalletVouchers.run(1, nowIso, userId, 1);
          if (Number(deducted.changes) !== 1) {
            throw new ActionError(409, 'INSUFFICIENT_VOUCHERS', '活动重置券不太够哦（需要 1 张）。');
          }
          const refilled = applyDreamRefill(save, command, nowMs);
          if (!refilled) {
            throw new ActionError(409, 'ISLAND_CLOSED', '请核对红圈城镇状态后再试。');
          }
          return refilled;
        }

        const isDreamAttempt = save.mapId === command.map && save.mapId === dream.map;
        let vouchersSpent = 0;
        if (isDreamAttempt) {
          const p = progressAt(save, nowMs);
          if (dreamRemaining(p) <= 0) {
            if (!command.useVoucher) {
              throw new ActionError(
                409,
                'QUOTA_EXCEEDED',
                '今日幻梦空间免费次数已用完，可用活动重置券加次或明天零点再来哦！',
              );
            }
            if (
              tourRank(save.badges) < 5 ||
              !canVisit(save.mapId, save.badges) ||
              p.day !== dayAt(nowMs) ||
              command.period !== dream.step
            ) {
              throw new ActionError(409, 'ISLAND_CLOSED', '红圈城镇刚刚切换，请重新进入幻梦空间。');
            }
            if (!save.party.some((s) => s.hp > 0)) {
              throw new ActionError(409, 'PARTY_FAINTED', '先用精灵治疗仪恢复伙伴体力再来挑战吧！');
            }
            const curBonus = Math.max(0, Math.floor(p.dreamBonus ?? 0));
            if (curBonus >= DREAM_MAX_BONUS || p.dream >= DREAM_DAILY_FREE + DREAM_MAX_BONUS) {
              throw new ActionError(409, 'QUOTA_EXCEEDED', '今日幻梦空间补充次数已达上限，明天再来吧！');
            }
            const deducted = this.stmtDeductWalletVouchers.run(1, nowIso, userId, 1);
            if (Number(deducted.changes) !== 1) {
              throw new ActionError(409, 'INSUFFICIENT_VOUCHERS', '活动重置券不太够哦（需要 1 张）。');
            }
            const refilled = applyDreamRefill(save, command, nowMs);
            if (!refilled) {
              throw new ActionError(409, 'ISLAND_CLOSED', '请核对地点、伙伴和今天的剩余次数。');
            }
            vouchersSpent = 1;
          }
        }

        const result = applyTour(save, command, nowMs);
        if (!result) throw new ActionError(409, 'ISLAND_CLOSED', '请核对地点、伙伴和今天的剩余次数。');
        return vouchersSpent > 0 ? { ...result, vouchersSpent } : result;
      },
    );
  }

  /** 15. POST /api/actions/pet/mega-evolve */
  petMegaEvolve(
    userId: number,
    req: PetMegaEvolveRequest,
  ): AuthoritativeActionResponse<PetMegaEvolveResult> {
    if (typeof req.spriteUid !== 'string' || !req.spriteUid.trim()) {
      throw new ActionError(400, 'INVALID_SPRITE_UID', '请选择要超进化的精灵伙伴哦！');
    }
    const spriteUid = req.spriteUid.trim();

    return this.executeTransactional(userId, req.slotIndex, req.expectedVersion, {}, ({ save }) => {
      const sprite = save.party.find((p) => p.uid === spriteUid);
      if (!sprite) {
        throw new ActionError(404, 'SPRITE_NOT_FOUND', '在随身队伍里没有找到这只精灵哦！');
      }

      const fromSpeciesId = sprite.speciesId;
      const sp = getSpecies(fromSpeciesId);
      if (!sp.megaTo || !SPECIES[sp.megaTo]) {
        throw new ActionError(
          409,
          'CANNOT_MEGA_EVOLVE',
          '这只精灵暂时没有可觉醒的超进化形态哦！',
        );
      }
      if (sp.evolvesTo && sp.evolveLevel && sprite.level >= sp.evolveLevel) {
        throw new ActionError(
          409,
          'NEEDS_REGULAR_EVOLVE',
          '请先让伙伴完成常规进化，再来觉醒超进化吧！',
        );
      }
      if (sprite.level < MEGA_MIN_LEVEL) {
        throw new ActionError(
          409,
          'LEVEL_TOO_LOW',
          `需要升到 Lv.${MEGA_MIN_LEVEL} 才能觉醒超进化哦！`,
        );
      }

      const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
      const evoRes = evolveSprite(sprite, sp.megaTo, costumeBonus);
      if (!evoRes.ok) {
        throw new ActionError(409, 'CANNOT_MEGA_EVOLVE', '暂时无法触发超进化哦！');
      }

      // Full heal to new max HP (matches App.tsx handleRequestMegaEvo)
      sprite.hp = calcStats(sprite, costumeBonus).hp;

      const statDelta: Stats = {
        hp: evoRes.after.hp - evoRes.before.hp,
        atk: evoRes.after.atk - evoRes.before.atk,
        def: evoRes.after.def - evoRes.before.def,
        spatk: evoRes.after.spatk - evoRes.before.spatk,
        spdef: evoRes.after.spdef - evoRes.before.spdef,
        spd: evoRes.after.spd - evoRes.before.spd,
      };

      save.seenSpecies = addUnique(save.seenSpecies, sp.megaTo);
      save.caughtSpecies = addUnique(save.caughtSpecies, sp.megaTo);
      save.stats.megaEvolutions += 1;

      return {
        spriteUid,
        fromSpeciesId,
        toSpeciesId: sp.megaTo,
        fromName: evoRes.fromName,
        toName: evoRes.toName,
        upgradedToShiny: Boolean(evoRes.promotedToShiny5P),
        isShiny: sprite.isShiny,
        newCrownGrade: sprite.crownGrade,
        statDelta,
        newSkills: evoRes.newSkills,
      };
    });
  }

  /**
   * 2027 元旦限定神兽「年兽」权威直发端点：`POST /api/actions/event/claim-nianshou`
   *
   * 原子校验与防刷保障（单次 BEGIN IMMEDIATE 事务，绝不触碰 player_mails）：
   * 1. 会话有效 + 目标槽位存在并通过 assertSlotEffect（防已删/替换槽位写入）。
   * 2. 若账号已领取（holiday_event_grants.claimed_at IS NOT NULL），直接幂等返回
   *    alreadyClaimed: true 且不修改存档、不重复发宠（含删角重建场景）。
   * 3. 校验资格已锁定且未超宽限截止时间（2027-01-10 23:59:59.999+08:00）。
   * 4. 校验目标角色 tutorialStep >= 2 且精灵仓库未达容器上限。
   * 5. 服务端纯权威构建最高配五品异色年兽，未满 6 入队、满 6 自动入仓，不虚增 wildCaught。
   */
  eventClaimNianshou(
    userId: number,
    req: ClaimNewYearNianshouRequest,
    selectedSlotVersion?: number,
  ): AuthoritativeActionResponse<ClaimNewYearNianshouResult> {
    const { slotIndex, expectedVersion } = req;

    this.rawDb.exec('BEGIN IMMEDIATE');
    try {
      const saveNowMs = this.now();
      const eventNowMs = this.eventNow();
      const nowIso = new Date(saveNowMs).toISOString();
      const serverDate = getShanghaiDateKey(saveNowMs);
      const serverWeek = getShanghaiWeekKey(saveNowMs);

      this.assertSessionActiveInTx(userId, saveNowMs);

      const row = this.stmtGetSave.get(userId, slotIndex) as SaveRow | undefined;
      const retired = retiredSlotVersion(this.rawDb, userId, slotIndex);
      if (selectedSlotVersion !== undefined) {
        try {
          assertSlotEffect(this.rawDb, userId, slotIndex, selectedSlotVersion);
        } catch (err) {
          if (err instanceof RetiredSlotError) {
            throw new ActionError(412, 'SLOT_RETIRED', RETIRED_SLOT_MESSAGE);
          }
          throw err;
        }
      } else if (!row) {
        if (retired > 0) {
          throw new ActionError(412, 'SLOT_RETIRED', RETIRED_SLOT_MESSAGE);
        }
        throw new ActionError(404, 'SLOT_EMPTY', '这个冒险存档还是空的，请先创建角色哦！');
      } else {
        try {
          assertSlotEffect(
            this.rawDb,
            userId,
            slotIndex,
            retired > 0 ? expectedVersion : undefined,
          );
        } catch (err) {
          if (err instanceof RetiredSlotError) {
            throw new ActionError(412, 'SLOT_RETIRED', RETIRED_SLOT_MESSAGE);
          }
          throw err;
        }
      }

      if (!row) {
        throw new ActionError(404, 'SLOT_EMPTY', '这个冒险存档还是空的，请先创建角色哦！');
      }

      if (isWithinNewYearQualifyWindow(eventNowMs)) {
        this.rawDb
          .prepare(
            `INSERT OR IGNORE INTO holiday_event_grants (user_id, event_key, qualified_at)
             VALUES (?, ?, ?)`,
          )
          .run(userId, NEW_YEAR_2027_EVENT_KEY, Math.floor(eventNowMs));
      }

      const grant = this.rawDb
        .prepare(
          `SELECT qualified_at, claimed_at, claimed_slot_index, claimed_pet_uid
           FROM holiday_event_grants
           WHERE user_id = ? AND event_key = ?
           LIMIT 1`,
        )
        .get(userId, NEW_YEAR_2027_EVENT_KEY) as
        | {
            qualified_at: number;
            claimed_at: number | null;
            claimed_slot_index: number | null;
            claimed_pet_uid: string | null;
          }
        | undefined;

      const parsed = JSON.parse(row.payload_json) as SaveSlot;
      const wallet = this.readWalletInTx(userId);
      const doubleGrowthActive = isDoubleGrowthActive(wallet.double_growth_until, saveNowMs);

      if (grant && grant.claimed_at !== null) {
        const existingPet = grant.claimed_pet_uid
          ? [...parsed.party, ...parsed.storage].find((p) => p.uid === grant.claimed_pet_uid) ?? null
          : null;
        const claimedSlot: 0 | 1 | 2 =
          grant.claimed_slot_index === 0 ||
          grant.claimed_slot_index === 1 ||
          grant.claimed_slot_index === 2
            ? grant.claimed_slot_index
            : slotIndex;
        this.rawDb.exec('COMMIT');
        return {
          ok: true,
          slotIndex,
          version: row.version,
          updatedAt: row.updated_at,
          save: parsed,
          result: {
            eventKey: NEW_YEAR_2027_EVENT_KEY,
            alreadyClaimed: true,
            destination: null,
            pet: existingPet,
            claimedAt: grant.claimed_at,
            claimedSlotIndex: claimedSlot,
            claimedPetUid: grant.claimed_pet_uid,
          },
          doubleGrowthActive,
        };
      }

      const phase = getNewYearNianshouPhase(eventNowMs);
      if (phase === 'before') {
        throw new ActionError(
          403,
          'EVENT_NOT_STARTED',
          '2027 元旦盛典尚未开启，请于 2027 年 1 月 1 日再来迎回神兽年兽哦！',
        );
      }
      if (!grant) {
        throw new ActionError(
          403,
          'EVENT_NOT_QUALIFIED',
          '未在 2027 元旦期间（1 月 1 日至 1 月 3 日）登录锁定资格，无法领取本次限定年兽。',
        );
      }
      if (phase === 'ended') {
        throw new ActionError(
          410,
          'EVENT_ENDED',
          '2027 元旦限定年兽补领期已于 1 月 10 日结束，期待下次庆典再会！',
        );
      }

      if (expectedVersion !== undefined && row.version !== expectedVersion) {
        throw new ActionVersionConflictError({
          error: 'VERSION_CONFLICT',
          serverVersion: row.version,
          updatedAt: row.updated_at,
          save: parsed,
        });
      }

      const save = hydrateSaveForServer(parsed, serverDate, serverWeek);
      if (computeSaveTutorialStep(save) < 2) {
        throw new ActionError(
          409,
          'TUTORIAL_INCOMPLETE',
          '请先完成首抓教学，再来迎回满配神兽年兽哦！',
        );
      }
      if (save.party.length >= 6 && save.storage.length >= MAX_SAVE_CONTAINER_ITEMS) {
        throw new ActionError(
          409,
          'STORAGE_FULL',
          '随身队伍和精灵仓库都已经满啦，请先腾出一个空位再来迎回年兽哦！',
        );
      }

      const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
      const pet = buildMaxedNianshouInstance({ nowMs: eventNowMs, costumeBonus });
      const { destination } = addSpriteToSave(save, pet, false);

      const claimedAtMs = Math.floor(eventNowMs);
      const claimUpdate = this.rawDb
        .prepare(
          `UPDATE holiday_event_grants
           SET claimed_at = ?, claimed_slot_index = ?, claimed_pet_uid = ?
           WHERE user_id = ? AND event_key = ? AND claimed_at IS NULL`,
        )
        .run(claimedAtMs, slotIndex, pet.uid, userId, NEW_YEAR_2027_EVENT_KEY);
      if (Number(claimUpdate.changes) !== 1) {
        throw new ActionError(409, 'ALREADY_CLAIMED', '该账号已经迎回过 2027 元旦限定年兽啦！');
      }

      save.updatedAt = nowIso;
      const validated = validateSaveSlotPayload(save, slotIndex);
      if (!validated.ok) {
        throw new ActionError(400, 'INVALID_SAVE', validated.error);
      }

      const nextVersion = row.version + 1;
      const pearls = Math.max(0, Math.floor(save.pearls));
      const badgeCount = Array.isArray(save.badges) ? save.badges.length : 0;
      const payloadJson = JSON.stringify(save);
      const artifacts = prepareSaveDualWriteArtifacts(
        userId,
        slotIndex,
        nextVersion,
        nowIso,
        save,
        payloadJson,
      );

      this.stmtUpdateSave.run(
        nextVersion,
        pearls,
        badgeCount,
        nowIso,
        payloadJson,
        artifacts.payloadBin,
        artifacts.stateHash,
        artifacts.summaryJson,
        userId,
        slotIndex,
      );
      syncLeaderboardScoreRow(this.rawDb, userId, slotIndex, nextVersion, save, nowIso);
      this.rawDb.exec('COMMIT');

      return {
        ok: true,
        slotIndex,
        version: nextVersion,
        updatedAt: nowIso,
        save,
        result: {
          eventKey: NEW_YEAR_2027_EVENT_KEY,
          alreadyClaimed: false,
          destination,
          pet,
          claimedAt: claimedAtMs,
          claimedSlotIndex: slotIndex,
          claimedPetUid: pet.uid,
        },
        doubleGrowthActive,
      };
    } catch (err) {
      try {
        this.rawDb.exec('ROLLBACK');
      } catch {
        // Ignore rollback error if SQLite already aborted
      }
      throw err;
    }
  }
}
