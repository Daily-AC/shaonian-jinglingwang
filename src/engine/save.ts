/**
 * 《少年精灵王 · 重逢版》3 槽角色存档系统 (`snjlw_save_v1`)
 *
 * 致敬 2013 原版登录界面的 **3 个角色存档槽位** + 自动保存 + JSON 导入/导出备份，
 * 并内置「回忆直通车」体验存档（`龙脉之骑士` · 趣丸号 `33377160`）。
 */

import type {
  FarmPlotState,
  HuntKind,
  HuntModuleState,
  SaveSlot,
  SpriteInstance,
  V3SaveExtension,
} from '../data/types.ts';
import { SPECIES, type StarterId } from '../data/sprites.ts';
import {
  DAILY_ACTIVITY_TASKS,
  HONOR_VIP_TIERS,
  QUWAN_TIMES_ISSUES,
} from '../data/world.ts';
import { getAuthoritativeIslandClock } from '../features/quota/quotaMeta.ts';
import { createSpriteInstance } from './core.ts';
import { clearPendingSync } from './pendingSync.ts';

export const SAVE_STORAGE_KEY = 'snjlw_save_v1';
export const SAVE_VERSION = 1;
export const SLOT_COUNT = 3;

export interface SaveStore {
  version: number;
  lastSlotIndex: 0 | 1 | 2 | null;
  slots: [SaveSlot | null, SaveSlot | null, SaveSlot | null];
}

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function todayKey(offsetDays = 0): string {
  const now = new Date();
  if (offsetDays !== 0) {
    now.setDate(now.getDate() + Math.trunc(offsetDays));
  }
  return formatDateKey(now);
}

/** 获取真实自然日键（YYYY-MM-DD，不受单机 simDayOffset 影响，避免与服务端每日活跃度冲突） */
export function getRealTodayKey(): string {
  return todayKey(0);
}

/** 获取当前存档对应的虚拟日期键（YYYY-MM-DD，支持「休息到明天」simDayOffset） */
export function getVirtualDayKey(save?: Pick<SaveSlot, 'v3'> | null): string {
  const offset = Math.max(0, Math.floor(save?.v3?.simDayOffset ?? 0));
  return todayKey(offset);
}

/**
 * 归一化读取每日活跃度状态：
 * - 优先使用指定日期，其余任务跟随服务器日期，未同步时按趣丸岛 UTC+8 计算。
 * - 对历史存档中因 `simDayOffset` 写入未来日期的当日活跃进度做无损迁移，绝不清空玩家已完成任务。
 */
export function resolveDailyActivityState(
  save: Pick<SaveSlot, 'v3'>,
  canonicalDay?: string | null,
): V3SaveExtension['dailyActivity'] {
  const targetDay = (canonicalDay && /^\d{4}-\d{2}-\d{2}$/.test(canonicalDay))
    ? canonicalDay
    : getAuthoritativeIslandClock().serverDate;
  const raw = save.v3?.dailyActivity;
  if (!raw) {
    return { day: targetDay, score: 0, completedIds: [], claimedChests: [] };
  }
  if (raw.day === targetDay) {
    return raw;
  }
  // 历史虚拟超前日期（例如 simDayOffset > 0 造成的未来 YYYY-MM-DD）：保留已完成任务与分数并对齐至真实当日
  if (raw.day && raw.day > targetDay) {
    return {
      day: targetDay,
      score: raw.score,
      completedIds: [...raw.completedIds],
      claimedChests: [...raw.claimedChests],
    };
  }
  return { day: targetDay, score: 0, completedIds: [], claimedChests: [] };
}

function monthKeyFromDay(dayKey: string): string {
  return dayKey.slice(0, 7);
}

function weekKeyFromDay(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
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

function makeDefaultFarmPlots(): FarmPlotState[] {
  return [0, 1, 2, 3, 4, 5].map((plotId) => ({
    plotId,
    cropId: null,
    plantedAt: 0,
    readyAt: 0,
  }));
}

/** 根据累计荣誉积分计算免费 VIP 等级（0~9） */
export function calcHonorVipLevel(points: number): number {
  const pts = Math.max(0, Math.floor(points));
  let level = 0;
  for (const tier of HONOR_VIP_TIERS) {
    if (pts >= tier.requiredPoints) {
      level = tier.level;
    }
  }
  return level;
}

/** 获取指定 VIP 等级对应的每周必中捕捉次数 */
function weeklyCatchesForVip(vipLevel: number): number {
  const tier = HONOR_VIP_TIERS.find((t) => t.level === vipLevel);
  return tier ? tier.weeklyGuaranteedCatches : 5;
}

/** 构建全新 V3 扩展状态默认值 */
export function createDefaultV3State(dayKey = todayKey()): V3SaveExtension {
  const monthKey = monthKeyFromDay(dayKey);
  const weekKey = weekKeyFromDay(dayKey);
  const firstIssue = QUWAN_TIMES_ISSUES[0];
  return {
    simDayOffset: 0,
    shells: 0,
    evPool: 0,
    releasedCount: 0,
    hunts: {
      charm: makeDefaultHunt(dayKey),
      pick: makeDefaultHunt(dayKey),
      train: makeDefaultHunt(dayKey),
      feast: makeDefaultHunt(dayKey),
    },
    summonCircle: {
      level: 1,
      exp: 0,
      lastSummonDay: '',
      todayOffer: null,
      totalContracted: 0,
    },
    hotSpring: {
      lastSoakDay: '',
      monthlyRemaining: 30,
      monthKey,
      totalSoaks: 0,
      speedMode: 'fast30s',
      monkeyCaughtToday: 0,
    },
    farmPlots: makeDefaultFarmPlots(),
    constellation: {
      signIndex: 0,
      litStars: [],
      lastDay: dayKey,
      todayFreeLeft: 3,
    },
    quwanTimes: {
      weekKey,
      teasedP1: false,
      claimedP2: false,
      featuredSpeciesId: firstIssue.featuredSpeciesId,
      issueNo: firstIssue.issueNo,
    },
    dreamSpace: {
      lastDay: dayKey,
      triesLeft: 3,
      featuredSpeciesId: 'shuiyuehu',
    },
    legendPity: {},
    weatherHall: {
      wins: 0,
      claimedMilestones: [],
      featuredIndex: 0,
      currentWeather: 'sunny',
    },
    flipCard: {
      lastDay: dayKey,
      todayLeft: 3,
      totalLeft: 30,
      flipped: [],
      revealedValues: [],
      earnedExp: 0,
    },
    dailyActivity: {
      day: dayKey,
      score: 0,
      completedIds: [],
      claimedChests: [],
    },
    honorVip: {
      level: 0,
      points: 0,
      lastSignDay: '',
      totalSignDays: 0,
      weeklyGuaranteedCatchLeft: 5,
      weekKey,
    },
    mailbox: [
      {
        id: 'mail_welcome_yuanshen',
        title: '来自张博士的启程贺信',
        date: '趣丸历 214-03-03',
        body: '欢迎成为源深镇的新晋精灵训练师！小屋左下角已为你开通前往「精灵庄园」的木门，记得每天去精灵召唤阵看看新伙伴，也别忘了去 15 号公路泡温泉哦！',
        read: false,
        itemIcon: 'donut_mid',
        rewardPearls: 1500,
        rewardClaimed: false,
      },
    ],
    gymRanks: {},
    calendarMode: 'quwan',
    dragonOrbClaimedCount: 0,
  };
}

/**
 * 幂等修复存档内精灵的 `isStarter` 标记：
 * 1. 允许伴生主宠在随身队伍 (`party`) 或精灵仓库 (`storage`) 任一侧合法保留 `isStarter: true`，
 *    绝不在主宠入库或读档清洗时剥离其不可放生保护。
 * 2. 跨 `party + storage` 全池最多只保留 1 只 `isStarter: true` 精灵：
 *    当全池存在多只带 `isStarter` 标记的精灵时，优先保留基础形态匹配 `starterId` 的第一只（队伍优先于仓库）；
 *    若无匹配则保留第一只（队伍优先于仓库），仅剥离其余重复标记。
 */
export function sanitizeStarterFlags(
  party: SpriteInstance[],
  storage: SpriteInstance[],
  starterId?: string | null,
): { party: SpriteInstance[]; storage: SpriteInstance[]; changed: boolean } {
  const flagged: Array<{ pool: 'party' | 'storage'; idx: number; pet: SpriteInstance }> = [];
  for (let i = 0; i < party.length; i += 1) {
    const pet = party[i];
    if (pet?.isStarter) {
      flagged.push({ pool: 'party', idx: i, pet });
    }
  }
  for (let i = 0; i < storage.length; i += 1) {
    const pet = storage[i];
    if (pet?.isStarter) {
      flagged.push({ pool: 'storage', idx: i, pet });
    }
  }

  if (flagged.length <= 1) {
    return { party, storage, changed: false };
  }

  const starterBase =
    typeof starterId === 'string' && starterId.length > 0
      ? (SPECIES[starterId]?.baseStageId ?? starterId)
      : '';

  let keep = flagged[0]!;
  if (starterBase) {
    const matched = flagged.find(({ pet }) => {
      const baseId = SPECIES[pet.speciesId]?.baseStageId ?? pet.speciesId;
      return baseId === starterBase;
    });
    if (matched) {
      keep = matched;
    }
  }

  let partyChanged = false;
  const nextParty = party.map((pet, idx) => {
    if (!pet || !pet.isStarter || (keep.pool === 'party' && idx === keep.idx)) return pet;
    partyChanged = true;
    const { isStarter: _removed, ...rest } = pet;
    return rest;
  });

  let storageChanged = false;
  const nextStorage = storage.map((pet, idx) => {
    if (!pet || !pet.isStarter || (keep.pool === 'storage' && idx === keep.idx)) return pet;
    storageChanged = true;
    const { isStarter: _removed, ...rest } = pet;
    return rest;
  });

  return {
    party: partyChanged ? nextParty : party,
    storage: storageChanged ? nextStorage : storage,
    changed: partyChanged || storageChanged,
  };
}

/**
 * 惰性补全旧版 v1/v2 存档中的 V3 扩展字段，绝不破坏任何既有数据！
 */
export function ensureV3State(save: SaveSlot): SaveSlot & { v3: V3SaveExtension } {
  const raw = save.v3;
  const offset = Math.max(0, Math.floor(raw?.simDayOffset ?? 0));
  const day = todayKey(offset);
  const def = createDefaultV3State(day);

  const rawDaily = save.daily;
  const safeDaily: SaveSlot['daily'] = {
    dateKey:
      typeof rawDaily?.dateKey === 'string' && rawDaily.dateKey.trim().length > 0
        ? rawDaily.dateKey
        : day,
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
    quizAnsweredIds: Array.isArray(rawDaily?.quizAnsweredIds) ? rawDaily.quizAnsweredIds : [],
  };

  const rawStats = save.stats;
  const safeStats: SaveSlot['stats'] = {
    battlesWon: Number.isFinite(rawStats?.battlesWon) ? Math.max(0, Math.floor(rawStats.battlesWon)) : 0,
    wildCaught: Number.isFinite(rawStats?.wildCaught) ? Math.max(0, Math.floor(rawStats.wildCaught)) : 0,
    bossesDefeated: Array.isArray(rawStats?.bossesDefeated) ? rawStats.bossesDefeated : [],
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

  const mergedHunts: Record<HuntKind, HuntModuleState> = {
    charm: { ...def.hunts.charm, ...(raw?.hunts?.charm ?? {}), tempBox: Array.isArray(raw?.hunts?.charm?.tempBox) ? raw.hunts.charm.tempBox : [] },
    pick: { ...def.hunts.pick, ...(raw?.hunts?.pick ?? {}), tempBox: Array.isArray(raw?.hunts?.pick?.tempBox) ? raw.hunts.pick.tempBox : [] },
    train: { ...def.hunts.train, ...(raw?.hunts?.train ?? {}), tempBox: Array.isArray(raw?.hunts?.train?.tempBox) ? raw.hunts.train.tempBox : [] },
    feast: { ...def.hunts.feast, ...(raw?.hunts?.feast ?? {}), tempBox: Array.isArray(raw?.hunts?.feast?.tempBox) ? raw.hunts.feast.tempBox : [] },
  };

  const mergedFarm =
    Array.isArray(raw?.farmPlots) && raw.farmPlots.length >= 6
      ? raw.farmPlots
      : makeDefaultFarmPlots();

  const mergedV3: V3SaveExtension = {
    ...def,
    ...(raw ?? {}),
    simDayOffset: offset,
    shells: Math.max(0, Math.floor(raw?.shells ?? def.shells)),
    evPool: Math.max(0, Math.floor(raw?.evPool ?? def.evPool)),
    releasedCount: Math.max(0, Math.floor(raw?.releasedCount ?? def.releasedCount)),
    hunts: mergedHunts,
    summonCircle: { ...def.summonCircle, ...(raw?.summonCircle ?? {}) },
    hotSpring: { ...def.hotSpring, ...(raw?.hotSpring ?? {}) },
    farmPlots: mergedFarm,
    constellation: {
      ...def.constellation,
      ...(raw?.constellation ?? {}),
      litStars: Array.isArray(raw?.constellation?.litStars) ? raw.constellation.litStars : [],
    },
    quwanTimes: { ...def.quwanTimes, ...(raw?.quwanTimes ?? {}) },
    dreamSpace: { ...def.dreamSpace, ...(raw?.dreamSpace ?? {}) },
    legendPity: { ...(raw?.legendPity ?? {}) },
    weatherHall: {
      ...def.weatherHall,
      ...(raw?.weatherHall ?? {}),
      claimedMilestones: Array.isArray(raw?.weatherHall?.claimedMilestones)
        ? raw.weatherHall.claimedMilestones
        : [],
    },
    flipCard: {
      ...def.flipCard,
      ...(raw?.flipCard ?? {}),
      flipped: Array.isArray(raw?.flipCard?.flipped) ? raw.flipCard.flipped : [],
      revealedValues: Array.isArray(raw?.flipCard?.revealedValues)
        ? raw.flipCard.revealedValues
        : [],
    },
    dailyActivity: {
      ...def.dailyActivity,
      ...(raw?.dailyActivity ?? {}),
      completedIds: Array.isArray(raw?.dailyActivity?.completedIds)
        ? raw.dailyActivity.completedIds
        : [],
      claimedChests: Array.isArray(raw?.dailyActivity?.claimedChests)
        ? raw.dailyActivity.claimedChests
        : [],
    },
    honorVip: { ...def.honorVip, ...(raw?.honorVip ?? {}) },
    mailbox: Array.isArray(raw?.mailbox) ? raw.mailbox : def.mailbox,
    gymRanks: { ...(raw?.gymRanks ?? {}) },
    calendarMode: raw?.calendarMode ?? 'quwan',
    dragonOrbClaimedCount: Math.max(0, Math.floor(raw?.dragonOrbClaimedCount ?? 0)),
  };

  const rawParty = Array.isArray(save.party) ? save.party : [];
  const rawStorage = Array.isArray(save.storage) ? save.storage : [];
  const { party: starterSafeParty, storage: starterSafeStorage } = sanitizeStarterFlags(
    rawParty,
    rawStorage,
    save.starterId,
  );
  // Guarantee 5-crown sprites always carry isShiny=true (heals legacy saves for Feedback #51)
  const syncCrownShiny = (p: SpriteInstance): SpriteInstance =>
    p.crownGrade >= 5 && !p.isShiny ? { ...p, isShiny: true } : p;
  const safeParty = starterSafeParty.map(syncCrownShiny);
  const safeStorage = starterSafeStorage.map(syncCrownShiny);

  return {
    ...save,
    maxStamina:
      typeof save.maxStamina === 'number' && Number.isFinite(save.maxStamina) && save.maxStamina > 0
        ? save.maxStamina
        : 100,
    stamina:
      typeof save.stamina === 'number' && Number.isFinite(save.stamina)
        ? Math.max(0, save.stamina)
        : 100,
    party: safeParty,
    storage: safeStorage,
    seenSpecies: Array.isArray(save.seenSpecies) ? save.seenSpecies : [],
    caughtSpecies: Array.isArray(save.caughtSpecies) ? save.caughtSpecies : [],
    items: save.items && typeof save.items === 'object' ? save.items : {},
    charmInventory: Array.isArray(save.charmInventory) ? save.charmInventory : [],
    ownedCostumes:
      Array.isArray(save.ownedCostumes) && save.ownedCostumes.length > 0
        ? save.ownedCostumes
        : ['starter_cap'],
    badges: Array.isArray(save.badges) ? save.badges : [],
    completedQuests: Array.isArray(save.completedQuests) ? save.completedQuests : [],
    flags: save.flags && typeof save.flags === 'object' ? save.flags : {},
    foundEasterEggs: Array.isArray(save.foundEasterEggs) ? save.foundEasterEggs : [],
    eggs: Array.isArray(save.eggs) ? save.eggs : [],
    daily: safeDaily,
    stats: safeStats,
    v3: mergedV3,
  };
}

/** 兼容别名：迁移旧档至最新 V3 结构 */
export const migrateSave = ensureV3State;

// The server already debited this offer. A real calendar boundary must
// refresh today's quota without replacing a pending partner from yesterday.
export function refreshSummonDay(circle: V3SaveExtension['summonCircle'], nextDay: string) {
  const offer = circle.todayOffer;
  if (circle.lastSummonDay === nextDay || (offer && !offer.claimed && !offer.abandoned)) return circle;
  return { ...circle, todayOffer: null, lastSummonDay: '' };
}

/** 将每日/每周/每月配额同步到目标虚拟日期 */
function resetQuotasForDay(
  base: SaveSlot & { v3: V3SaveExtension },
  nextDay: string,
  forceSleepReset: boolean,
): SaveSlot & { v3: V3SaveExtension } {
  const v3 = base.v3;
  const nextMonth = monthKeyFromDay(nextDay);
  const nextWeek = weekKeyFromDay(nextDay);
  const vipLv = v3.honorVip.level;
  const weekChanged = v3.honorVip.weekKey !== nextWeek;
  const monthChanged = v3.hotSpring.monthKey !== nextMonth;

  const hunts: Record<HuntKind, HuntModuleState> = {
    charm:
      forceSleepReset || v3.hunts.charm.lastDay !== nextDay
        ? { ...v3.hunts.charm, todayTries: 0, lastDay: nextDay }
        : v3.hunts.charm,
    pick:
      forceSleepReset || v3.hunts.pick.lastDay !== nextDay
        ? { ...v3.hunts.pick, todayTries: 0, lastDay: nextDay }
        : v3.hunts.pick,
    train:
      forceSleepReset || v3.hunts.train.lastDay !== nextDay
        ? { ...v3.hunts.train, todayTries: 0, lastDay: nextDay }
        : v3.hunts.train,
    feast:
      forceSleepReset || v3.hunts.feast.lastDay !== nextDay
        ? { ...v3.hunts.feast, todayTries: 0, lastDay: nextDay }
        : v3.hunts.feast,
  };

  const freeStars = 3 + (vipLv >= 5 ? 1 : 0);
  const freeFlips = 3 + (vipLv >= 7 ? 1 : 0);

  let nextTimes = v3.quwanTimes;
  if (v3.quwanTimes.weekKey !== nextWeek) {
    const nextIdx = v3.quwanTimes.issueNo % QUWAN_TIMES_ISSUES.length;
    const issue = QUWAN_TIMES_ISSUES[nextIdx];
    nextTimes = {
      weekKey: nextWeek,
      teasedP1: false,
      claimedP2: false,
      featuredSpeciesId: issue.featuredSpeciesId,
      issueNo: issue.issueNo,
    };
  }

  const nextWeeklyCatches = weekChanged
    ? weeklyCatchesForVip(vipLv)
    : v3.honorVip.weeklyGuaranteedCatchLeft;

  const nextFarm = forceSleepReset
    ? v3.farmPlots.map((p) => (p.cropId ? { ...p, readyAt: 0 } : p))
    : v3.farmPlots;

  return {
    ...base,
    stamina: Math.min(base.maxStamina, base.stamina + 50),
    daily: {
      ...base.daily,
      dateKey: nextDay,
      signedIn: false,
      thermometerClaimed: false,
      constellationStars: 0,
      illusionLeft: 3,
      ivAttemptsLeft: 5,
      natureAttemptsLeft: 5,
      guaranteedCatchesLeft: weekChanged ? nextWeeklyCatches : base.daily.guaranteedCatchesLeft,
    },
    v3: {
      ...v3,
      hunts,
      summonCircle: forceSleepReset
        ? { ...v3.summonCircle, todayOffer: null, lastSummonDay: '' }
        : refreshSummonDay(v3.summonCircle, nextDay),
      hotSpring: {
        ...v3.hotSpring,
        monthKey: nextMonth,
        monthlyRemaining: monthChanged ? 30 : v3.hotSpring.monthlyRemaining,
        monkeyCaughtToday: 0,
      },
      farmPlots: nextFarm,
      constellation: {
        ...v3.constellation,
        lastDay: nextDay,
        todayFreeLeft: freeStars,
      },
      quwanTimes: nextTimes,
      dreamSpace: {
        ...v3.dreamSpace,
        lastDay: nextDay,
        triesLeft: 3,
      },
      flipCard: {
        ...v3.flipCard,
        lastDay: nextDay,
        todayLeft: freeFlips,
        flipped: [],
        revealedValues: [],
      },
      dailyActivity:
        !forceSleepReset && v3.dailyActivity.day >= nextDay
          ? v3.dailyActivity
          : {
              day: nextDay,
              score: 0,
              completedIds: [],
              claimedChests: [],
            },
      honorVip: {
        ...v3.honorVip,
        weekKey: nextWeek,
        weeklyGuaranteedCatchLeft: nextWeeklyCatches,
      },
    },
  };
}

/**
 * 单机「休息到明天」：虚拟天数 +1，平滑刷新召唤阵、温泉、猎命次数、星座免费星、每日活跃度、翻牌、幻梦空间与果园作物！
 */
export function advanceVirtualDay(save: SaveSlot): SaveSlot & { v3: V3SaveExtension } {
  const hydrated = ensureV3State(save);
  const nextOffset = hydrated.v3.simDayOffset + 1;
  const nextDay = todayKey(nextOffset);
  const bumped: SaveSlot & { v3: V3SaveExtension } = {
    ...hydrated,
    v3: {
      ...hydrated.v3,
      simDayOffset: nextOffset,
    },
  };
  return resetQuotasForDay(bumped, nextDay, true);
}

/**
 * 发放免费荣誉 VIP 积分并自动晋升 VIP 1–9（零氪全靠游玩累积！）。
 */
export function grantHonorPoints(
  save: SaveSlot,
  delta: number,
): {
  save: SaveSlot & { v3: V3SaveExtension };
  leveledUp: boolean;
  prevLevel: number;
  newLevel: number;
} {
  const hydrated = ensureV3State(save);
  const add = Math.max(0, Math.floor(delta));
  const prevLevel = hydrated.v3.honorVip.level;
  const nextPoints = hydrated.v3.honorVip.points + add;
  const newLevel = Math.max(prevLevel, calcHonorVipLevel(nextPoints));
  const leveledUp = newLevel > prevLevel;

  const prevCap = weeklyCatchesForVip(prevLevel);
  const newCap = weeklyCatchesForVip(newLevel);
  const extraCatches = leveledUp ? Math.max(0, newCap - prevCap) : 0;
  const nextWeekly = hydrated.v3.honorVip.weeklyGuaranteedCatchLeft + extraCatches;

  return {
    save: {
      ...hydrated,
      daily: {
        ...hydrated.daily,
        guaranteedCatchesLeft: hydrated.daily.guaranteedCatchesLeft + extraCatches,
      },
      v3: {
        ...hydrated.v3,
        honorVip: {
          ...hydrated.v3.honorVip,
          points: nextPoints,
          level: newLevel,
          weeklyGuaranteedCatchLeft: nextWeekly,
        },
      },
    },
    leveledUp,
    prevLevel,
    newLevel,
  };
}

/**
 * 记录每日活跃度任务完成（同日幂等），同步发放活跃度分数与荣誉 VIP 积分！
 */
export function recordDailyTask(
  save: SaveSlot,
  taskId: string,
  canonicalDay?: string | null,
): {
  save: SaveSlot & { v3: V3SaveExtension };
  addedPoints: number;
  alreadyCompleted: boolean;
  honorLeveledUp: boolean;
} {
  const hydrated = ensureV3State(save);
  const curAct = resolveDailyActivityState(hydrated, canonicalDay);

  const task = DAILY_ACTIVITY_TASKS.find((t) => t.id === taskId);
  if (!task) {
    return { save: hydrated, addedPoints: 0, alreadyCompleted: false, honorLeveledUp: false };
  }
  if (curAct.completedIds.includes(taskId)) {
    const normalizedSave: SaveSlot & { v3: V3SaveExtension } =
      hydrated.v3.dailyActivity.day === curAct.day
        ? hydrated
        : {
            ...hydrated,
            v3: { ...hydrated.v3, dailyActivity: curAct },
          };
    return { save: normalizedSave, addedPoints: 0, alreadyCompleted: true, honorLeveledUp: false };
  }

  const withActivity: SaveSlot & { v3: V3SaveExtension } = {
    ...hydrated,
    v3: {
      ...hydrated.v3,
      dailyActivity: {
        ...curAct,
        score: curAct.score + task.points,
        completedIds: [...curAct.completedIds, taskId],
      },
    },
  };
  const honorRes = grantHonorPoints(withActivity, task.honorPoints);
  return {
    save: honorRes.save,
    addedPoints: task.points,
    alreadyCompleted: false,
    honorLeveledUp: honorRes.leveledUp,
  };
}

/** 生成 8 位趣丸号（若玩家未填写） */
export function generateQuwanId(): string {
  const n = 10000000 + Math.floor(Math.random() * 89999999);
  return String(n);
}

/** 安全访问 localStorage（兼容 Node 单测与隐私模式） */
function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // 隐私模式或 Node 环境无 localStorage
  }
  return null;
}

const memoryFallback = new Map<string, string>();

export function getUserSaveStorageKey(userId?: number | null): string {
  return typeof userId === 'number' && Number.isInteger(userId) && userId > 0
    ? `${SAVE_STORAGE_KEY}:u_${userId}`
    : SAVE_STORAGE_KEY;
}

function readRaw(key: string): string | null {
  const ls = getStorage();
  if (ls) {
    try {
      return ls.getItem(key);
    } catch {
      return memoryFallback.get(key) ?? null;
    }
  }
  return memoryFallback.get(key) ?? null;
}

function writeRaw(key: string, val: string): void {
  const ls = getStorage();
  if (ls) {
    try {
      ls.setItem(key, val);
      return;
    } catch {
      // quota exceeded fallback
    }
  }
  memoryFallback.set(key, val);
}

function removeRaw(key: string): void {
  const ls = getStorage();
  if (ls) {
    try {
      ls.removeItem(key);
    } catch {
      // ignore storage error
    }
  }
  memoryFallback.delete(key);
}

function parseSaveStoreRaw(raw: string | null): SaveStore {
  if (!raw) {
    return { version: SAVE_VERSION, lastSlotIndex: null, slots: [null, null, null] };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SaveStore>;
    const rawSlots = Array.isArray(parsed.slots) ? parsed.slots : [null, null, null];
    const slots: [SaveSlot | null, SaveSlot | null, SaveSlot | null] = [
      rawSlots[0] ? ensureV3State(rawSlots[0]) : null,
      rawSlots[1] ? ensureV3State(rawSlots[1]) : null,
      rawSlots[2] ? ensureV3State(rawSlots[2]) : null,
    ];
    const last =
      parsed.lastSlotIndex === 0 || parsed.lastSlotIndex === 1 || parsed.lastSlotIndex === 2
        ? parsed.lastSlotIndex
        : null;
    return { version: SAVE_VERSION, lastSlotIndex: last, slots };
  } catch {
    return { version: SAVE_VERSION, lastSlotIndex: null, slots: [null, null, null] };
  }
}

/** 读取 3 槽位存档容器（传入 userId 时隔离到对应用户缓存键） */
export function loadSaveStore(userId?: number | null): SaveStore {
  return parseSaveStoreRaw(readRaw(getUserSaveStorageKey(userId)));
}

/** 写入单个存档槽并刷新时间戳 */
export function saveSlot(slot: SaveSlot, userId?: number | null): SaveStore {
  const key = getUserSaveStorageKey(userId);
  const store = parseSaveStoreRaw(readRaw(key));
  const { party, storage } = sanitizeStarterFlags(
    Array.isArray(slot.party) ? slot.party : [],
    Array.isArray(slot.storage) ? slot.storage : [],
    slot.starterId,
  );
  const updated: SaveSlot = {
    ...slot,
    party,
    storage,
    version: SAVE_VERSION,
    updatedAt: new Date().toISOString(),
  };
  store.slots[slot.slotIndex] = updated;
  store.lastSlotIndex = slot.slotIndex;
  writeRaw(key, JSON.stringify(store));
  return store;
}

/** 删除指定槽位存档 */
export function deleteSlot(slotIndex: 0 | 1 | 2, userId?: number | null): SaveStore {
  const key = getUserSaveStorageKey(userId);
  const store = parseSaveStoreRaw(readRaw(key));
  store.slots[slotIndex] = null;
  if (store.lastSlotIndex === slotIndex) {
    store.lastSlotIndex =
      store.slots[0] ? 0 : store.slots[1] ? 1 : store.slots[2] ? 2 : null;
  }
  writeRaw(key, JSON.stringify(store));
  return store;
}

/** 登出或切换账号时清理用户作用域本地缓存（绝不误删旧版 snjlw_save_v1） */
export function clearUserLocalCache(userId?: number | null): void {
  clearPendingSync(userId);
  if (typeof userId === 'number' && Number.isInteger(userId) && userId > 0) {
    removeRaw(getUserSaveStorageKey(userId));
    return;
  }
  const prefix = `${SAVE_STORAGE_KEY}:u_`;
  const ls = getStorage();
  if (ls) {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < ls.length; i += 1) {
        const k = ls.key(i);
        if (k && k.startsWith(prefix)) toRemove.push(k);
      }
      for (const k of toRemove) ls.removeItem(k);
    } catch {
      // ignore storage error
    }
  }
  for (const k of Array.from(memoryFallback.keys())) {
    if (k.startsWith(prefix)) memoryFallback.delete(k);
  }
}

export interface LegacySaveCandidate {
  slotIndex: 0 | 1 | 2;
  save: SaveSlot;
}

/** 无损检查旧版未隔离 localStorage (`snjlw_save_v1`) 中存在的可迁移角色存档 */
export function inspectLegacyLocalSaves(): LegacySaveCandidate[] {
  const store = parseSaveStoreRaw(readRaw(SAVE_STORAGE_KEY));
  const out: LegacySaveCandidate[] = [];
  ([0, 1, 2] as const).forEach((idx) => {
    const cand = store.slots[idx];
    if (
      cand &&
      typeof cand.playerName === 'string' &&
      cand.playerName.trim().length > 0 &&
      Array.isArray(cand.party) &&
      cand.party.length > 0 &&
      typeof cand.mapId === 'string'
    ) {
      out.push({
        slotIndex: idx,
        save: ensureV3State({ ...cand, slotIndex: idx }),
      });
    }
  });
  return out;
}

/** 跨日刷新每日次数（行动力恢复 +50 至上限 100，幻象 3 次，同步 V3 日常/周常配额） */
export function refreshDailyIfNeeded(slot: SaveSlot): SaveSlot {
  const hydrated = ensureV3State(slot);
  const key = getVirtualDayKey(hydrated);
  if (hydrated.daily.dateKey === key) return hydrated;
  return resetQuotasForDay(hydrated, key, false);
}

/** 导出单个存档槽为可读 JSON 字符串 */
export function exportSaveJson(slot: SaveSlot): string {
  return JSON.stringify(
    {
      format: 'snjlw_reunion_backup',
      version: SAVE_VERSION,
      exportedAt: new Date().toISOString(),
      slot,
    },
    null,
    2,
  );
}

/** 校验并导入 JSON 备份到指定槽位 */
export function importSaveJson(
  jsonText: string,
  targetSlotIndex: 0 | 1 | 2,
  userId?: number | null,
): { ok: true; slot: SaveSlot } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    const candidate = (parsed.slot ?? parsed) as Partial<SaveSlot>;
    if (
      !candidate ||
      typeof candidate.playerName !== 'string' ||
      !Array.isArray(candidate.party) ||
      candidate.party.length === 0 ||
      typeof candidate.mapId !== 'string'
    ) {
      return { ok: false, error: '备份文件格式无效：缺少训练师信息或随身精灵队伍。' };
    }
    const restored: SaveSlot = ensureV3State({
      ...(candidate as SaveSlot),
      version: SAVE_VERSION,
      slotIndex: targetSlotIndex,
      updatedAt: new Date().toISOString(),
    });
    saveSlot(restored, userId);
    return { ok: true, slot: restored };
  } catch {
    return { ok: false, error: '无法解析存档文件，请确认备份内容完整。' };
  }
}

/**
 * 创建全新开局存档（10 岁离开源深镇，携带 Lv.5 三品三星初始主宠）
 */
export function createFreshSave(
  slotIndex: 0 | 1 | 2,
  name: string,
  gender: 'M' | 'F',
  serverName: string,
  starterId: StarterId,
  quwanId?: string,
): SaveSlot {
  const cleanName = name.trim().slice(0, 12) || '小精灵师';
  const cleanId = (quwanId ?? '').replace(/\D/g, '').slice(0, 8) || generateQuwanId();
  const now = new Date().toISOString();

  // 新手主宠为三品（个体 11~19），默认性格「平常」，锁定不可入库
  const starter = createSpriteInstance(starterId, 5, {
    crownTarget: 3,
    nature: '平常',
    isStarter: true,
    caughtMap: '源深镇',
    caughtDate: '214-03-03',
  });

  return {
    version: SAVE_VERSION,
    slotIndex,
    quwanId: cleanId,
    playerName: cleanName,
    gender,
    serverName: serverName || '0001 源深镇',
    createdAt: now,
    updatedAt: now,
    playSeconds: 0,
    isDemoMemory: false,

    mapId: 'home',
    pos: { x: 470, y: 390 },

    stamina: 100,
    maxStamina: 100,
    pearls: 2000,
    stamps: 0,
    honor: 120,
    reputation: 60,

    party: [starter],
    storage: [],
    followUid: starter.uid,
    starterId,

    seenSpecies: [starterId],
    caughtSpecies: [starterId],

    items: {
      ball_normal: 5,
      potion_small: 3,
      donut_small: 1,
    },
    charmInventory: ['charm_hp_1', 'charm_atk_1'],

    ownedCostumes: ['starter_cap'],
    equippedCostumeId: 'starter_cap',

    badges: [],
    questIndex: 0,
    completedQuests: [],
    flags: {
      tutorialStep: 0,
    },
    foundEasterEggs: [],

    eggs: [],

    daily: {
      dateKey: todayKey(),
      signedIn: false,
      thermometerClaimed: false,
      constellationStars: 0,
      illusionLeft: 3,
      ivAttemptsLeft: 5,
      natureAttemptsLeft: 5,
      guaranteedCatchesLeft: 5,
      quizAnsweredIds: [],
    },

    stats: {
      battlesWon: 0,
      wildCaught: 0,
      bossesDefeated: [],
      towerBestFloor: 0,
      tianjiCleared: 0,
      kingWarTitles: 0,
      hotSpringTicks: 0,
      evWheelSpins: 0,
      megaEvolutions: 0,
    },

    v3: createDefaultV3State(todayKey()),
  };
}

/**
 * @internal 仅保留供引擎单测与开发验证使用的预设高阶存档（绝不在 UI 展示）
 */
export function createDemoMemorySave(slotIndex: 0 | 1 | 2): SaveSlot {
  const now = new Date().toISOString();

  const huobaotu = createSpriteInstance('huobaotu', 48, {
    gender: 'M',
    nature: '固执Ⅱ',
    isShiny: true,
    isStarter: true,
    ivs: { hp: 31, atk: 31, def: 31, spatk: 28, spdef: 31, spd: 31 },
    evs: { hp: 120, atk: 240, def: 60, spatk: 0, spdef: 30, spd: 60 },
    customSkills: ['diyu_zhanche', 'baolie_nuyan', 'huoyan_youhuo', 'lieyan_chongfeng'],
    charms: ['charm_atk_3', 'charm_hp_3', null, null, null, null],
    friendship: 5,
    caughtMap: '源深镇',
    caughtDate: '213-04-15',
  });

  const kelebing = createSpriteInstance('kelebing', 46, {
    gender: 'M',
    nature: '谨慎',
    isShiny: true,
    ivs: { hp: 29, atk: 27, def: 28, spatk: 31, spdef: 30, spd: 31 },
    evs: { hp: 80, atk: 0, def: 40, spatk: 220, spdef: 50, spd: 120 },
    customSkills: ['xuanbing_sanjie', 'bingshuang_zhiwu', 'xuanbing_jinghua', 'lingbing_huan'],
    charms: ['charm_spatk_3', 'charm_spd_2', null, null, null, null],
    friendship: 5,
    caughtMap: '生态区二 · 冰雪洞穴',
    caughtDate: '213-06-09',
  });

  const panda = createSpriteInstance('mandouxiongmao', 45, {
    gender: 'F',
    nature: '固执',
    crownTarget: 4,
    ivs: { hp: 25, atk: 25, def: 24, spatk: 22, spdef: 23, spd: 25 },
    evs: { hp: 100, atk: 255, def: 60, spatk: 0, spdef: 45, spd: 50 },
    customSkills: ['da_wuxianggong', 'geshan_daniu', 'zhongquan_yushang', 'xinghong_baofu'],
    charms: ['charm_atk_1', null, null, null, null, null],
    friendship: 4,
    caughtMap: '生态区一 · 绿竹林',
    caughtDate: '213-06-16',
  });

  const huaguanlu = createSpriteInstance('huaguanlu', 44, {
    gender: 'F',
    nature: '谨慎',
    crownTarget: 4,
    ivs: { hp: 24, atk: 21, def: 23, spatk: 25, spdef: 25, spd: 25 },
    evs: { hp: 60, atk: 0, def: 40, spatk: 200, spdef: 60, spd: 150 },
    customSkills: ['zhicai', 'daoren', 'jisheng_zhongzi', 'guanghe_zuoyong'],
    friendship: 4,
    caughtMap: '源深镇 · 孵蛋室',
    caughtDate: '213-09-01',
  });

  const liebowang = createSpriteInstance('liebowang', 42, {
    gender: 'M',
    nature: '大胆',
    crownTarget: 4,
    ivs: { hp: 25, atk: 23, def: 25, spatk: 24, spdef: 24, spd: 22 },
    evs: { hp: 180, atk: 40, def: 180, spatk: 80, spdef: 30, spd: 0 },
    customSkills: ['fuchou_yizhi', 'haixiao', 'liushui_zhili', 'gaoya_shuipao'],
    friendship: 5,
    caughtMap: '蓝星镇（第2章第7节赠宠）',
    caughtDate: '213-07-12',
  });

  const ailuosi = createSpriteInstance('ailuosi', 45, {
    gender: 'M',
    nature: '固执',
    isShiny: false,
    ivs: { hp: 25, atk: 25, def: 25, spatk: 23, spdef: 24, spd: 25 },
    evs: { hp: 40, atk: 220, def: 60, spatk: 0, spdef: 40, spd: 150 },
    customSkills: ['wanshi_leijie', 'mabi_dianzhan', 'dianguang_shihuo', 'ezai'],
    charms: ['charm_spd_3', null, null, null, null, null],
    friendship: 5,
    caughtMap: '春雷市 · 幻梦空间',
    caughtDate: '214-01-18',
  });

  // 仓库经典人气收藏（全部带原版透明 RGBA + 异色图！）
  const yitenuosi = createSpriteInstance('yitenuosi', 46, {
    gender: 'M',
    nature: '固执',
    isShiny: true,
    customSkills: ['molong_jupao', 'longzhi_bihu', 'jiguang_jianong', 'julong_haojiao'],
    caughtMap: '七节镇 · 宝石龙觉醒',
    caughtDate: '214-02-14',
  });
  const diaodenggui = createSpriteInstance('diaodenggui', 40, {
    gender: 'F',
    nature: '谨慎',
    crownTarget: 4,
    customSkills: ['emo_diyu', 'linghun_zhaohuan', 'siwang_tuoyan', 'dandan_youshang'],
    caughtMap: '七节镇',
    caughtDate: '214-02-02',
  });
  const pengke = createSpriteInstance('pengkesanbao', 40, {
    gender: 'M',
    nature: '固执',
    isShiny: true,
    customSkills: ['xiadaole', 'zouni', 'cong_wanli_chuqu', 'nani'],
    caughtMap: '蓝星镇 · 幻梦空间',
    caughtDate: '214-02-20',
  });
  const jiqiao = createSpriteInstance('jiqiaomoling', 42, {
    gender: 'M',
    nature: '谨慎',
    crownTarget: 4,
    customSkills: ['fatiao_memeda', 'suolun_shexian', 'tongsheng_gongsi', 'xuruo_shexian'],
    caughtMap: '赛番市',
    caughtDate: '214-02-25',
  });

  const caughtSpecies = [
    'huoxintu', 'huoweitu', 'huobaotu',
    'boboxiong', 'bonaxiong', 'liebowang',
    'youyalu', 'nenyelu', 'huaguanlu',
    'kele', 'kelebing',
    'haodouxiong', 'mandouxiongmao',
    'boli', 'woli', 'ailuosi',
    'baoshilong', 'yitenuosi',
    'xiaofatiao_alt', 'jiqiaomoling',
    'diaodenggui', 'pengkesanbao',
    'xiaoshun', 'mianmianqiu', 'zuandishu', 'nuanyingwu',
  ];

  const seenSpecies = Array.from(
    new Set([
      ...caughtSpecies,
      'feifeitouling', 'juanjuanmao', 'jianjiashou', 'nainaihua',
      'cilijuxie', 'wushitanglang', 'xueweishi', 'shuiyuehu', 'xialulu',
    ]),
  );

  return {
    version: SAVE_VERSION,
    slotIndex,
    quwanId: '33377160',
    playerName: '龙脉之骑士',
    gender: 'M',
    serverName: '0002 扇贝镇',
    createdAt: '2013-04-15T09:30:00.000Z',
    updatedAt: now,
    playSeconds: 46820,
    isDemoMemory: true,

    mapId: 'shanbei',
    pos: { x: 430, y: 405 },

    stamina: 100,
    maxStamina: 100,
    pearls: 120000,
    stamps: 38,
    honor: 1850,
    reputation: 1380,

    party: [huobaotu, kelebing, panda, huaguanlu, liebowang, ailuosi],
    storage: [yitenuosi, diaodenggui, pengke, jiqiao],
    followUid: huobaotu.uid,
    starterId: 'huoxintu',

    seenSpecies,
    caughtSpecies,

    items: {
      ball_normal: 25,
      ball_great: 18,
      ball_ultra: 15,
      ball_master: 3,
      potion_small: 15,
      potion_mid: 12,
      potion_high: 10,
      pp_elixir: 8,
      status_cure: 10,
      donut_small: 12,
      donut_mid: 15,
      donut_large: 6,
      quality_capsule: 4,
      nature_tonic: 5,
      mega_core: 3,
      iv_stone: 6,
      ev_fruit: 10,
    },
    charmInventory: ['charm_hp_1', 'charm_def_1', 'charm_spdef_2', 'charm_spatk_1'],

    ownedCostumes: ['starter_cap', 'cute_duck', 'cool_guy', 'sprite_knight'],
    equippedCostumeId: 'cool_guy',

    badges: ['badge_victory', 'badge_flame', 'badge_earth', 'badge_forest'],
    questIndex: 5, // 直接站在第 5 章：超进化试炼 → 极英团尼古拉哲学抉择 → 神兽夏鲁鲁！
    completedQuests: [
      'q1_depart',
      'q2_victory_gym',
      'q3_flame_earth',
      'q4_second_starter',
      'q5_forest_gym',
    ],
    flags: {
      secondStarterClaimed: true,
    },
    foundEasterEggs: [],

    eggs: [],

    daily: {
      dateKey: todayKey(),
      signedIn: false,
      thermometerClaimed: false,
      constellationStars: 0,
      illusionLeft: 3,
      ivAttemptsLeft: 3,
      natureAttemptsLeft: 3,
      guaranteedCatchesLeft: 5,
      quizAnsweredIds: [],
    },

    stats: {
      battlesWon: 84,
      wildCaught: 26,
      bossesDefeated: [],
      towerBestFloor: 4,
      tianjiCleared: 3,
      kingWarTitles: 0,
      hotSpringTicks: 12,
      evWheelSpins: 5,
      megaEvolutions: 0,
    },

    v3: createDefaultV3State(todayKey()),
  };
}
