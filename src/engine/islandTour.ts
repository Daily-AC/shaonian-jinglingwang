import type { IslandProgress, MapId, SaveSlot, V4SaveExtension } from '../data/types.ts';
import { AWAKENINGS } from '../data/exp1Species.ts';
import { canVisit, tourRank } from '../data/exp1World.ts';
import { evolveSprite } from './core.ts';

const DAY = 86400000;
export const DREAM_TOWNS: MapId[] = [
  'shanbei',
  'lanxing',
  'qijie',
  'chunlei',
  'saifan',
  'xiying',
  'baijin',
  'kongzhi',
  'yuandu',
  'shenyang',
  'feixue',
  'longdong',
];
export const DREAM_MS = 39000;
export const DREAM_DAILY_FREE = 3;
export const DREAM_MAX_BONUS = 999;

export interface DreamSessionGuardInput {
  isDream: boolean;
  map: MapId;
  now: number;
  lockedNow: number | null;
  submitting: boolean;
  runActive: boolean;
}

export interface DreamSessionGuardResult {
  effectiveNow: number;
  locked: boolean;
  shouldCloseOnHourSwitch: boolean;
}

/**
 * Computes whether an open Dream Space modal should stay pinned to the submitted hour
 * or auto-close on top-of-hour town rotation.
 * Once a player clicks submit (especially when deducting a voucher) or enters the 39s countdown,
 * the modal MUST remain pinned and NEVER unmount across an hour boundary.
 */
export function resolveDreamSessionGuard(input: DreamSessionGuardInput): DreamSessionGuardResult {
  const locked = Boolean(input.isDream && (input.submitting || input.runActive || input.lockedNow !== null));
  const effectiveNow = locked && input.lockedNow !== null ? input.lockedNow : input.now;
  const shouldCloseOnHourSwitch = Boolean(
    input.isDream && !locked && input.map !== dreamAt(effectiveNow).map,
  );
  return { effectiveNow, locked, shouldCloseOnHourSwitch };
}
export function dreamAt(now: number) {
  const step = Math.floor(now / 3600000);
  return {
    map: DREAM_TOWNS[step % 12]!,
    species: ['orig_161', 'orig_162', 'orig_400', 'orig_410', 'orig_411'][step % 5]!,
    step,
  };
}
export const dayAt = (ms: number) => Math.floor((ms + 8 * 3600000) / DAY);
export const weekAt = (ms: number) => Math.floor((dayAt(ms) + 3) / 7);
const signs = ['摩羯', '水瓶', '双鱼', '白羊', '金牛', '双子', '巨蟹', '狮子', '处女', '天秤', '天蝎', '射手'];
export function constellation(now: number) {
  const date = new Date(dayAt(now) * DAY);
  const m = date.getUTCMonth();
  const i = (m + Number(date.getUTCDate() >= [20, 19, 21, 20, 21, 22, 23, 23, 23, 24, 23, 22][m]!)) % 12;
  return {
    name: signs[i] + '座',
    species: [
      'jianjiashou',
      'bobo',
      'jiejieta',
      'huofuxiong',
      'haodouxiong',
      'kelebing',
      'cilijuxie',
      'liehunshou',
      'nainaihua',
      'fukongyi',
      'jixiewuduxie',
      'shandianliequan',
    ][i]!,
  };
}
export const rareAt = (ms: number) => ['xiannvlong', 'caihongma', 'baoshilong', 'shuiyuehu'][weekAt(ms) % 4]!;
export function dreamCap(p: IslandProgress): number {
  return DREAM_DAILY_FREE + Math.max(0, Math.floor(p.dreamBonus ?? 0));
}
export function dreamRemaining(p: IslandProgress): number {
  return Math.max(0, dreamCap(p) - p.dream);
}
export function progressAt(save: SaveSlot, ms: number): IslandProgress {
  const old = save.v4?.island;
  const day = dayAt(ms);
  return old && old.day >= day ? { ...old } : {
    day,
    tree: 0,
    stars: 0,
    digs: 0,
    bounty: 0,
    dream: 0,
    week: old?.week ?? 0,
    fossils: old?.fossils ?? 0,
    awakened: old?.awakened ?? 0,
  };
}
function emptyV4(): V4SaveExtension {
  return {
    ver: 1,
    essence: 0,
    riftCoins: 0,
    domainShards: {},
    fusion: { count: 0, pity: 0, unlockedBitset: '', recent: [] },
    tower: { bestFloor: 0, bestScore: 0, meta: {}, run: null },
    chain: { target: '', streak: 0, best: 0, anomalies: 0 },
    rift: { seasonId: '', bossId: '', dmg: 0, hits: 0, claimedMask: 0 },
    qol: { speed: 1, autoSkill: false, camp: { lastClaimAt: 0, petUids: [], lv: 0 } },
  };
}

export type TourCommand = {
  map: MapId;
  period: number;
  uid?: string;
  sequence?: string;
  useVoucher?: boolean;
  refillDream?: boolean;
};
export type TourResult = {
  message: string;
  species?: string;
  level?: number;
  bounty?: boolean;
  dream?: boolean;
  dreamRefilled?: boolean;
  vouchersSpent?: number;
  evolved?: string;
};
export const ROUTE19_AWAKENING_LEVEL = 100;
export const ROUTE19_AWAKENING_FRIENDSHIP = 5;

export const sequenceFor = (i: number) => [i % 3, (i + 1) % 3, (i + 2) % 3, (i + 1) % 3].join('');
export function eligible(save: SaveSlot, uid: string) {
  const p = save.party.find((p) => p.uid === uid);
  const i = AWAKENINGS.findIndex(([base]) => base === p?.speciesId);
  return p && i >= 0 && tourRank(save.badges) > i &&
      (p.level >= ROUTE19_AWAKENING_LEVEL || (p.friendship ?? 0) >= ROUTE19_AWAKENING_FRIENDSHIP)
    ? i
    : -1;
}
export function roadRemaining(map: MapId, p: IslandProgress, now: number) {
  switch (map) {
    case 'route14':
      return 3 - p.tree;
    case 'route16':
      return 1 - p.stars;
    case 'route18':
      return Number(p.week < weekAt(now));
    case 'route20':
      return 1 - p.bounty;
    case 'route21':
      return 3 - p.digs;
    case 'route22':
      return Infinity;
    default:
      return dreamRemaining(p);
  }
}

/**
 * Authoritative helper invoked by the server ONLY after atomically deducting 1 activity reset voucher.
 * Grants +1 daily red-ring Dream Space attempt for the current day without mutating any client-supplied numbers.
 */
export function applyDreamRefill(save: SaveSlot, cmd: TourCommand, now: number): TourResult | null {
  if (tourRank(save.badges) < 5) return null;
  const dream = dreamAt(now);
  if (cmd.map !== dream.map || cmd.period !== dream.step) return null;
  if (!canVisit(dream.map, save.badges)) return null;
  const p = progressAt(save, now);
  if (p.day !== dayAt(now)) return null;
  const nextBonus = Math.max(0, Math.floor(p.dreamBonus ?? 0)) + 1;
  if (nextBonus > DREAM_MAX_BONUS || p.dream >= DREAM_DAILY_FREE + DREAM_MAX_BONUS) return null;
  p.dreamBonus = nextBonus;
  save.v4 = { ...(save.v4 ?? emptyV4()), island: p };
  return { message: '已消耗 1 张活动重置券，幻梦空间今日次数 +1！', dreamRefilled: true, vouchersSpent: 1 };
}
// Operate only on a private transaction copy. No amounts, species or clocks from the client.
export function applyTour(save: SaveSlot, cmd: TourCommand, now: number): TourResult | null {
  const map = save.mapId;
  if (map !== cmd.map || tourRank(save.badges) < 5 || !canVisit(map, save.badges)) return null;
  const p = progressAt(save, now);
  const dream = dreamAt(now);
  if (p.day !== dayAt(now) || cmd.period !== (map === dream.map ? dream.step : p.day)) return null;
  if (map !== 'route19' && !roadRemaining(map, p, now)) return null;
  if (map !== 'route14' && map !== 'route19' && !save.party.some((s) => s.hp > 0)) return null;
  let result: TourResult;
  switch (map) {
    case 'route14':
      if (save.pearls > Number.MAX_SAFE_INTEGER - 120) return null;
      p.tree++;
      save.pearls += 120;
      result = { message: '树梢落下了 120 颗珍珠！' };
      break;
    case 'route16':
      p.stars++;
      result = { message: constellation(now).name, species: constellation(now).species, level: 44 };
      break;
    case 'route18':
      p.week = weekAt(now);
      result = { message: '本周访客', species: rareAt(now), level: 48 };
      break;
    case 'route19': {
      const i = eligible(save, cmd.uid ?? '');
      const pet = save.party.find((s) => s.uid === cmd.uid);
      if (!pet || i < 0 || cmd.sequence !== sequenceFor(i)) return null;
      const mega = AWAKENINGS[i]![1];
      if (!evolveSprite(pet, mega).ok) return null;
      pet.displaySpeciesId = undefined;
      save.stats.megaEvolutions++;
      for (const dex of [save.seenSpecies, save.caughtSpecies]) if (!dex.includes(mega)) dex.push(mega);
      p.awakened |= 1 << i;
      result = { message: '心意相通，觉醒成功！', evolved: mega };
      break;
    }
    case 'route20':
      p.bounty++;
      result = { message: '双人悬赏', species: 'mandouxiongmao', level: 54, bounty: true };
      break;
    case 'route21':
      if (p.digs === 0) {
        if (save.charmInventory.length >= 16384) return null;
        save.charmInventory.push('charm_def_1');
        result = { message: '出土了一枚铁壁护符！' };
      } else if (p.digs === 1) {
        if (p.fossils >= 9999) return null;
        p.fossils++;
        result = { message: '挖到了冰层化石！' };
      } else {
        result = { message: '化石中的访客', species: 'baoshilong', level: 56 };
      }
      p.digs++;
      break;
    case 'route22':
      result = { message: '巅峰特训', species: 'orig_081', level: 62 };
      break;
    default:
      if (map !== dream.map) return null;
      p.dream++;
      result = { message: '幻梦空间', species: dream.species, level: 48, dream: true };
  }
  save.v4 = { ...(save.v4 ?? emptyV4()), island: p };
  return result;
}
