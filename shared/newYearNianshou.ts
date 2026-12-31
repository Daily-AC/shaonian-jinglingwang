/**
 * 2027 元旦限定神兽「年兽」权威时间窗口、资格态判定与满配构建器。
 *
 * - 纯同构无 Node 依赖，供服务端权威发放与前端状态展示共享唯一真源。
 * - 严格保持东八区（UTC+8）权威时间窗：
 *   - 资格锁定窗：2027-01-01 00:00:00.000+08:00 ～ 2027-01-03 23:59:59.999+08:00
 *   - 节后补领宽限截止：2027-01-10 23:59:59.999+08:00（仅限已锁定资格的账号）
 */

import type { CostumeBonus, ElementType, SaveSlot, SpriteInstance, Stats } from '../src/data/types.ts';
import { getSkill } from '../src/data/skills.ts';
import { getSpecies } from '../src/data/sprites.ts';
import {
  calcPetCp,
  calcStats,
  getUnlockedSkillsAtLevel,
  makeUid,
  MAX_IV,
  MAX_LEVEL,
} from '../src/engine/core.ts';

export const NEW_YEAR_2027_EVENT_KEY = 'newyear_2027_nianshou' as const;
export const NIANSHOU_SPECIES_ID = 'nianshou' as const;
export const NIANSHOU_CAUGHT_MAP = '2027元旦盛典' as const;

/** 2027-01-01 00:00:00.000+08:00 */
export const NEW_YEAR_2027_QUALIFY_START_MS = Date.parse('2027-01-01T00:00:00.000+08:00');
/** 2027-01-03 23:59:59.999+08:00 */
export const NEW_YEAR_2027_QUALIFY_END_MS = Date.parse('2027-01-03T23:59:59.999+08:00');
/** 2027-01-10 23:59:59.999+08:00 */
export const NEW_YEAR_2027_CLAIM_DEADLINE_MS = Date.parse('2027-01-10T23:59:59.999+08:00');

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export type NewYearEventPhase = 'before' | 'qualify' | 'grace' | 'ended';

export function getNewYearNianshouPhase(nowMs: number): NewYearEventPhase {
  if (nowMs < NEW_YEAR_2027_QUALIFY_START_MS) return 'before';
  if (nowMs <= NEW_YEAR_2027_QUALIFY_END_MS) return 'qualify';
  if (nowMs <= NEW_YEAR_2027_CLAIM_DEADLINE_MS) return 'grace';
  return 'ended';
}

export function isWithinNewYearQualifyWindow(nowMs: number): boolean {
  return nowMs >= NEW_YEAR_2027_QUALIFY_START_MS && nowMs <= NEW_YEAR_2027_QUALIFY_END_MS;
}

export function isWithinNewYearClaimWindow(nowMs: number): boolean {
  return nowMs >= NEW_YEAR_2027_QUALIFY_START_MS && nowMs <= NEW_YEAR_2027_CLAIM_DEADLINE_MS;
}

/** 将时间戳格式化为东八区 YYYY-MM-DD 日期字符串 */
export function formatShanghaiDateString(nowMs: number): string {
  const shifted = new Date(nowMs + SHANGHAI_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 与前端 `App.tsx#computeTutorialStep` 保持严格一致的新手进度推导。
 * 用于服务端领取门槛校验（`tutorialStep >= 2`）避免绕过前端卡死首抓教学。
 */
export function computeSaveTutorialStep(save: SaveSlot | null | undefined): number {
  if (!save) return 0;
  const raw = typeof save.flags?.tutorialStep === 'number' ? save.flags.tutorialStep : 0;
  let derived = raw;
  if (save.flags?.xiaowuWarmupDone || (save.stats?.battlesWon ?? 0) >= 1) {
    derived = Math.max(derived, 1);
  }
  if (
    (save.stats?.wildCaught ?? 0) >= 1 ||
    (Array.isArray(save.caughtSpecies) && save.caughtSpecies.length >= 2) ||
    save.mapId === 'shanbei'
  ) {
    derived = Math.max(derived, 2);
  }
  const badges = Array.isArray(save.badges) ? save.badges : [];
  if (badges.includes('badge_victory') || badges.length >= 1) derived = Math.max(derived, 3);
  if (badges.includes('badge_flame') || badges.length >= 2) derived = Math.max(derived, 4);
  if (badges.includes('badge_forest') || badges.length >= 4) derived = Math.max(derived, 5);
  if (badges.includes('badge_steel') || badges.length >= 5) derived = Math.max(derived, 6);
  return Math.max(0, Math.min(6, derived));
}

export const NIANSHOU_MAX_NATURE = '固执Ⅲ' as const;

export const NIANSHOU_MAX_IVS: Readonly<Stats> = {
  hp: MAX_IV,
  atk: MAX_IV,
  def: MAX_IV,
  spatk: MAX_IV,
  spdef: MAX_IV,
  spd: MAX_IV,
};

export const NIANSHOU_MAX_EVS: Readonly<Stats> = {
  hp: 0,
  atk: 255,
  def: 0,
  spatk: 0,
  spdef: 0,
  spd: 255,
};

/** 6 槽全顶级「优秀」护符（2 战神炽印 + 2 雷羽神印 + 2 生命圣印，纯现有 CHARMS ID，零增删） */
export const NIANSHOU_MAX_CHARMS: readonly string[] = [
  'charm_atk_3',
  'charm_atk_3',
  'charm_spd_3',
  'charm_spd_3',
  'charm_hp_3',
  'charm_hp_3',
] as const;

/** 4 招满编招牌技能 */
export const NIANSHOU_EQUIPPED_SKILLS: readonly string[] = [
  'suiyan_shenpao',
  'ruiguang_dishi',
  'wanxiang_gengxin',
  'baozhu_jingsui',
] as const;

export interface BuildMaxedNianshouOptions {
  uid?: string;
  caughtDate?: string;
  nowMs?: number;
  costumeBonus?: CostumeBonus;
}

/**
 * 权威构建「最高配」元旦限定神兽年兽实例。
 * 绝不接收客户端传参，所有字段均由服务端常量确定性生成。
 */
export function buildMaxedNianshouInstance(
  opts: BuildMaxedNianshouOptions = {},
): SpriteInstance {
  const learnedSet = new Set<string>(getUnlockedSkillsAtLevel(NIANSHOU_SPECIES_ID, MAX_LEVEL));
  for (const sid of NIANSHOU_EQUIPPED_SKILLS) {
    learnedSet.add(sid);
  }
  const skillIds = [...NIANSHOU_EQUIPPED_SKILLS];
  const learnedSkillIds = Array.from(learnedSet);
  const skillPps: Record<string, number> = {};
  for (const sid of skillIds) {
    skillPps[sid] = getSkill(sid).pp;
  }

  const caughtDate =
    opts.caughtDate ?? formatShanghaiDateString(opts.nowMs ?? NEW_YEAR_2027_QUALIFY_START_MS);

  const draft: SpriteInstance = {
    uid: opts.uid ?? makeUid('ny27'),
    speciesId: NIANSHOU_SPECIES_ID,
    level: MAX_LEVEL,
    exp: 0,
    gender: 'M',
    hp: 1,
    ivs: { ...NIANSHOU_MAX_IVS },
    evs: { ...NIANSHOU_MAX_EVS },
    nature: NIANSHOU_MAX_NATURE,
    crownGrade: 5,
    isShiny: true,
    skillIds,
    skillPps,
    learnedSkillIds,
    charms: [...NIANSHOU_MAX_CHARMS],
    friendship: 5,
    caughtMap: NIANSHOU_CAUGHT_MAP,
    caughtDate,
  };

  draft.hp = calcStats(draft, opts.costumeBonus).hp;
  return draft;
}

export interface NewYearNianshouSummary {
  speciesId: typeof NIANSHOU_SPECIES_ID;
  dexId: number;
  name: string;
  types: readonly ElementType[];
  starLabel: string;
  bst: number;
  level: number;
  gender: 'M';
  nature: string;
  crownGrade: 5;
  isShiny: true;
  friendship: 5;
  ivs: Stats;
  evs: Stats;
  charms: string[];
  skillIds: string[];
  skillNames: string[];
  stats: Stats;
  cp: number;
}

let cachedSummary: NewYearNianshouSummary | null = null;

/** 返回只读满配年兽面板摘要，供活动接口与前端庆典弹窗展示 */
export function getNewYearNianshouSummary(): NewYearNianshouSummary {
  if (!cachedSummary) {
    const sp = getSpecies(NIANSHOU_SPECIES_ID);
    const sample = buildMaxedNianshouInstance({ uid: 'ny27_preview', caughtDate: '2027-01-01' });
    const stats = calcStats(sample);
    const bst =
      sp.baseStats.hp +
      sp.baseStats.atk +
      sp.baseStats.def +
      sp.baseStats.spatk +
      sp.baseStats.spdef +
      sp.baseStats.spd;
    cachedSummary = {
      speciesId: NIANSHOU_SPECIES_ID,
      dexId: sp.dexId,
      name: sp.name,
      types: [...sp.types],
      starLabel: sp.starTier.label,
      bst,
      level: sample.level,
      gender: 'M',
      nature: sample.nature,
      crownGrade: 5,
      isShiny: true,
      friendship: 5,
      ivs: { ...sample.ivs },
      evs: { ...sample.evs },
      charms: [...NIANSHOU_MAX_CHARMS],
      skillIds: [...NIANSHOU_EQUIPPED_SKILLS],
      skillNames: NIANSHOU_EQUIPPED_SKILLS.map((id) => getSkill(id).name),
      stats,
      cp: calcPetCp(sample),
    };
  }
  return cachedSummary;
}

export interface NewYearNianshouStatusResponse {
  ok: true;
  eventKey: typeof NEW_YEAR_2027_EVENT_KEY;
  phase: NewYearEventPhase;
  serverNowMs: number;
  qualified: boolean;
  claimed: boolean;
  canClaimNow: boolean;
  qualifiedAt: number | null;
  claimedAt: number | null;
  claimedSlotIndex: 0 | 1 | 2 | null;
  qualifyStartAt: number;
  qualifyEndAt: number;
  claimDeadlineAt: number;
  summary: NewYearNianshouSummary;
}

export interface ClaimNewYearNianshouRequest {
  slotIndex: 0 | 1 | 2;
  expectedVersion?: number;
}

export interface ClaimNewYearNianshouResult {
  eventKey: typeof NEW_YEAR_2027_EVENT_KEY;
  alreadyClaimed: boolean;
  destination: 'party' | 'storage' | null;
  pet: SpriteInstance | null;
  claimedAt: number;
  claimedSlotIndex: 0 | 1 | 2;
  claimedPetUid: string | null;
}
