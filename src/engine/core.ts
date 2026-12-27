/**
 * 《少年精灵王 · 重逢版》纯函数战斗与养成核心引擎
 *
 * 严格还原 2013–2014 一手实证机制：
 * 1. 7 对属性无效固定造成 **1 点伤害**（非 0 点！）。
 * 2. **同速交替先手**（非纯 50/50 随机）。
 * 3. **雄性（♂）除速度外 5 项能力 +1**。
 * 4. **主宠 (`isStarter`) 不可放回仓库**，且随身至少保留 1 只精灵。
 * 5. **品阶皇冠 1~5**：`0~5→1, 6~10→2, 11~19→3, 20~25→4, 26~31→5`（5品解锁异色稀有形态！）。
 * 6. **第 2 章克制副主宠**：选草送火、选火送水、选水送草。
 * 7. **特色状态连携**：入魔→灵魂召唤 2×、瘀伤→腥红报复 2×、束缚→走你/复仇之翼 2×、冰冻→凌冰环 2×、麻痹→麻痹电斩 2×、中毒→毒上加毒 2×。
 * 8. **招牌神技**：波波熊「复仇意志」2 倍反伤（变化技固定 1 伤）、花冠鹿「制裁」扣半血、提斯坦「赎罪之境」留 1 血。
 */

import { getSkill, SKILLS, STRUGGLE_SKILL, STRUGGLE_SKILL_ID } from '../data/skills.ts';

export { STRUGGLE_SKILL, STRUGGLE_SKILL_ID };
import { COUNTER_STARTER, getSpecies, SPECIES, type StarterId } from '../data/sprites.ts';
import { getTypeEffectiveness, isImmuneToStatus } from '../data/typeChart.ts';
import {
  CHARMS,
  CHARMS_BY_ID,
  COMBO_BONUSES,
  COSTUMES,
  DAILY_ACTIVITY_CHESTS,
  getNature,
  ITEMS,
  ZODIAC_SIGNS,
} from '../data/world.ts';
import type {
  BattleStatKey,
  CostumeBonus,
  DamageResult,
  GymRank,
  HuntKind,
  HuntModuleState,
  HuntTempLoot,
  LegendRank,
  LevelUpGain,
  SaveSlot,
  SkillCategory,
  SkillDef,
  SpriteInstance,
  StatKey,
  Stats,
  StatStages,
  StatusEffect,
  SummonCircleState,
  SummonOffer,
  WeatherType,
} from '../data/types.ts';

export const MAX_LEVEL = 100;
export const MAX_IV = 31;
export const MAX_EV_SINGLE = 255;
export const MAX_EV_TOTAL = 510;
export const EV_STAT_DIVISOR = 5;
export const MEICAOLU_WEAKEN_STAMPS = 100;
export const MAX_PARTY_SIZE = 6;
export const HUNT_TEMP_BOX_CAP = 16;
export const SUMMON_EXPAND_COST_PEARLS = 200;
export const SUMMON_EXPAND_EXP_GAIN = 15;
export const SUMMON_ABANDON_EXP_GAIN = 15;

const ALL_STAT_KEYS: readonly StatKey[] = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
const BATTLE_STAT_KEYS: readonly BattleStatKey[] = ['atk', 'def', 'spatk', 'spdef', 'spd'];

let uidCounter = 0;

/** 生成唯一精灵实例 UID */
export function makeUid(prefix = 'sp'): string {
  uidCounter += 1;
  const rand = Math.floor(Math.random() * 0xfffff).toString(36);
  return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}_${rand}`;
}

/** 创建默认能力升降阶段（全 0） */
export function createDefaultStages(): StatStages {
  return { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
}

/**
 * 能力等级倍率（-6 ~ +6 标准阶数表；未见原版 SWF 明文，按 mechanics-and-ui.md 建议档位实现）
 */
export function getStatStageMult(stage: number): number {
  const s = Math.max(-6, Math.min(6, Math.trunc(stage)));
  return s >= 0 ? (2 + s) / 2 : 2 / (2 - s);
}

/** 调整能力阶段并返回实际变化量 */
export function applyStatStage(
  stages: StatStages,
  stat: BattleStatKey,
  delta: number,
): number {
  const prev = stages[stat];
  const next = Math.max(-6, Math.min(6, prev + delta));
  stages[stat] = next;
  return next - prev;
}

/**
 * 计算品阶皇冠（1~5 品）：
 * 按六项个体值平均值（向下取整）映射原版实证区间：
 * - `0 ~ 5`  → 1 品（1 冠）
 * - `6 ~ 10` → 2 品（2 冠）
 * - `11 ~ 19` → 3 品（3 冠，新手默认）
 * - `20 ~ 25` → 4 品（4 冠，左助常规强化上限）
 * - `26 ~ 31` → 5 品（4 金 + 1 彩冠，稀有异色形态！）
 */
export function calcCrownGrade(ivs: Stats): 1 | 2 | 3 | 4 | 5 {
  const avg = Math.floor(
    (ivs.hp + ivs.atk + ivs.def + ivs.spatk + ivs.spdef + ivs.spd) / 6,
  );
  if (avg >= 26) return 5;
  if (avg >= 20) return 4;
  if (avg >= 11) return 3;
  if (avg >= 6) return 2;
  return 1;
}

/** 判断精灵是否处于五品异色（显式异色标记或五品皇冠一律生效，防止历史存档异色不同步） */
export function isSpriteShiny(inst: Pick<SpriteInstance, 'isShiny' | 'crownGrade'>): boolean {
  return Boolean(inst.isShiny || inst.crownGrade >= 5);
}

/** 是否全六项满个体（31/31/31/31/31/31）——跟随时脚底亮起彩虹光圈！ */
export function isMaxIvs(ivs: Stats): boolean {
  return ALL_STAT_KEYS.every((k) => ivs[k] >= MAX_IV);
}

/** 皇冠区间的最低/最高个体值 */
export function getCrownIvRange(grade: 1 | 2 | 3 | 4 | 5): [number, number] {
  switch (grade) {
    case 1: return [0, 5];
    case 2: return [6, 10];
    case 3: return [11, 19];
    case 4: return [20, 25];
    case 5: return [26, 31];
  }
}

/** 计算当前努力值总和 */
export function getTotalEvs(evs: Stats): number {
  return evs.hp + evs.atk + evs.def + evs.spatk + evs.spdef + evs.spd;
}

/**
 * 计算精灵实时六维面板（锚定 Lv.100 实机截图数值）：
 * - 种族值 + 等级 + 个体(0~31) + 努力(0~255, 总≤510, 5 EV = 1 能力)
 * - 性格修正（初级 ±10%，Ⅱ阶 +14%/-8%，Ⅲ阶 +18%/-10%，平常无修正，12初级性格不含速度）
 * - 性别差：雄性（M）除速度外的 5 项能力各 +1 点！
 * - 护符 6 槽六芒星加成（固定值 + 百分比）
 * - 制衣间装扮实战百分比加成
 */
export function calcStats(
  inst: SpriteInstance,
  costumeBonus?: CostumeBonus,
): Stats {
  const sp = getSpecies(inst.speciesId);
  const lv = Math.max(1, Math.min(MAX_LEVEL, Math.floor(inst.level)));
  const nat = getNature(inst.nature);
  const isMale = inst.gender === 'M';

  const baseHp =
    Math.floor(
      ((2 * sp.baseStats.hp + inst.ivs.hp + Math.floor(inst.evs.hp / EV_STAT_DIVISOR)) * lv) / 100,
    ) +
    lv +
    10;

  const stats: Stats = {
    hp: baseHp + (isMale ? 1 : 0),
    atk: 1,
    def: 1,
    spatk: 1,
    spdef: 1,
    spd: 1,
  };

  for (const k of BATTLE_STAT_KEYS) {
    let v =
      Math.floor(
        ((2 * sp.baseStats[k] + inst.ivs[k] + Math.floor(inst.evs[k] / EV_STAT_DIVISOR)) * lv) / 100,
      ) +
      5;
    if (nat.plus === k) v = Math.floor(v * nat.plusMult);
    if (nat.minus === k) v = Math.floor(v * nat.minusMult);
    // 雄性除速度外 5 项比雌性 +1
    if (isMale && k !== 'spd') {
      v += 1;
    }
    stats[k] = Math.max(1, v);
  }

  // 六芒星护符加成
  if (inst.charms && inst.charms.length > 0) {
    const flat: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
    const pct: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
    for (const cid of inst.charms) {
      if (!cid) continue;
      const charm = CHARMS_BY_ID[cid];
      if (!charm) continue;
      flat[charm.stat] += charm.flatBonus;
      if (charm.pctBonus) pct[charm.stat] += charm.pctBonus;
    }
    for (const k of ALL_STAT_KEYS) {
      stats[k] = Math.floor(stats[k] * (1 + pct[k])) + flat[k];
    }
  }

  // 制衣间装扮实战加成
  if (costumeBonus) {
    if (costumeBonus.hpPct) stats.hp = Math.floor(stats.hp * (1 + costumeBonus.hpPct));
    if (costumeBonus.atkPct) stats.atk = Math.floor(stats.atk * (1 + costumeBonus.atkPct));
    if (costumeBonus.defPct) stats.def = Math.floor(stats.def * (1 + costumeBonus.defPct));
    if (costumeBonus.spatkPct) stats.spatk = Math.floor(stats.spatk * (1 + costumeBonus.spatkPct));
    if (costumeBonus.spdefPct) stats.spdef = Math.floor(stats.spdef * (1 + costumeBonus.spdefPct));
    if (costumeBonus.spdPct) stats.spd = Math.floor(stats.spd * (1 + costumeBonus.spdPct));
  }

  return stats;
}

const ZERO_EVS: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };

/**
 * 计算单只精灵综合战斗力（严格保证 1 点努力值 = 1 点战斗力！）：
 * - 基于零 EV 六维面板（含种族/等级/个体/性格/护符 6 槽/装扮）
 * - 加上 getTotalEvs(pet.evs)（精确 1 EV = 1 CP）
 * - 加上皇冠品质与异色加成
 */
export function calcPetCp(
  pet: SpriteInstance,
  costumeBonus?: CostumeBonus,
): number {
  const baseNoEv = calcStats({ ...pet, evs: ZERO_EVS }, costumeBonus);
  const baseSum = Math.round(
    baseNoEv.hp * 1.15 +
      baseNoEv.atk * 1.2 +
      baseNoEv.def * 1.05 +
      baseNoEv.spatk * 1.2 +
      baseNoEv.spdef * 1.05 +
      baseNoEv.spd * 1.15,
  );
  const evCp = getTotalEvs(pet.evs);
  const crownBonus = pet.crownGrade * 28 + (pet.isShiny ? 65 : 0);
  return baseSum + evCp + crownBonus;
}

/** 计算单只精灵综合战斗力（兼容旧调用名，与 calcPetCp 统一真源） */
export function calcCombatPower(
  inst: SpriteInstance,
  costumeBonus?: CostumeBonus,
): number {
  return calcPetCp(inst, costumeBonus);
}

/** 训练师全维度战斗力构成明细 */
export interface TrainerCpBreakdown {
  total: number;
  partyCp: number;
  comboCp: number;
  costumeCp: number;
  constellationCp: number;
  /** Legacy release credit for historical breakdowns only. Excluded from total. */
  releasedCp: number;
  activityCp: number;
}

/** 计算训练师全维度战斗力拆解（出战精灵 + 护符 + 组合 + 装扮 + 星座） */
export function calcTrainerCpBreakdown(save: SaveSlot): TrainerCpBreakdown {
  const equippedCostume = COSTUMES.find((c) => c.id === save.equippedCostumeId);
  const partyCp = save.party.reduce(
    (acc, pet) => acc + calcPetCp(pet, equippedCostume?.bonus),
    0,
  );

  // 已收录精灵组合羁绊加成
  const ownedSet = new Set<string>([
    ...save.caughtSpecies,
    ...save.party.map((p) => p.speciesId),
    ...save.storage.map((p) => p.speciesId),
  ]);
  let comboCp = 0;
  for (const cb of COMBO_BONUSES) {
    if (cb.memberIds.every((mid) => ownedSet.has(mid))) {
      comboCp += cb.bonusPower;
    }
  }

  // 人物装扮收集魅力折算战力（每 10 魅力 +2 战力）
  let charmTotal = 0;
  for (const cid of save.ownedCostumes) {
    const def = COSTUMES.find((c) => c.id === cid);
    if (def) charmTotal += def.charmValue;
  }
  const costumeCp = Math.floor(charmTotal * 0.2);

  // 星座连星战力
  let constellationCp = 0;
  const cons = save.v3?.constellation;
  if (cons) {
    for (let i = 0; i < cons.signIndex && i < ZODIAC_SIGNS.length; i++) {
      const sign = ZODIAC_SIGNS[i];
      if (!sign) continue;
      constellationCp += sign.stars.reduce((s, n) => s + n.bonusCp, 0) + sign.bonusCpComplete;
    }
    const curSign = ZODIAC_SIGNS[cons.signIndex];
    if (curSign) {
      const litSet = new Set(cons.litStars);
      for (const node of curSign.stars) {
        if (litSet.has(node.index)) constellationCp += node.bonusCp;
      }
      if (litSet.size >= curSign.stars.length) {
        constellationCp += curSign.bonusCpComplete;
      }
    }
  }

  // Keep the historical counter readable without rewarding repeated catches.
  const releasedCp = Math.max(0, Math.floor(save.v3?.releasedCount ?? 0));

  // 每日活跃度宝箱战力（每日零点清零，仅作当日活跃展示，不计入永久总战力，防止跨日登录总战力波动）
  let activityCp = 0;
  const claimed = save.v3?.dailyActivity?.claimedChests ?? [];
  for (const chest of DAILY_ACTIVITY_CHESTS) {
    if (claimed.includes(chest.threshold)) {
      activityCp += chest.bonusCp;
    }
  }

  const total = partyCp + comboCp + costumeCp + constellationCp;
  return { total, partyCp, comboCp, costumeCp, constellationCp, releasedCp, activityCp };
}

/** 计算训练师总战斗力 */
export function calcTrainerCp(save: SaveSlot): number {
  return calcTrainerCpBreakdown(save).total;
}

/** 获取指定等级应当已学会的全部技能 ID */
export function getUnlockedSkillsAtLevel(speciesId: string, level: number): string[] {
  const sp = getSpecies(speciesId);
  const unlocked = sp.learnset
    .filter((e) => e.level <= level && SKILLS[e.skillId])
    .map((e) => e.skillId);
  const dedup = Array.from(new Set(unlocked));
  // 「手下留情」 is a tutor-style capture move available across all three starter
  // evolution lines without mutating every historical species learnset row.
  const starterLine = sp.baseStageId === 'youyalu' ||
    sp.baseStageId === 'huoxintu' ||
    sp.baseStageId === 'boboxiong';
  if (starterLine && level >= 1 && SKILLS.shouxialiuqing && !dedup.includes('shouxialiuqing')) {
    dedup.push('shouxialiuqing');
  }

  const firstEntry = sp.learnset[0];
  if (dedup.length === 0 && firstEntry) {
    dedup.push(firstEntry.skillId);
  }
  return dedup;
}

export interface CreateSpriteOptions {
  nickname?: string;
  gender?: 'M' | 'F';
  nature?: string;
  isShiny?: boolean;
  crownTarget?: 1 | 2 | 3 | 4 | 5;
  minIv?: number;
  maxIv?: number;
  ivs?: Stats;
  evs?: Stats;
  isStarter?: boolean;
  caughtMap?: string;
  caughtDate?: string;
  customSkills?: string[];
  charms?: (string | null)[];
  displaySpeciesId?: string;
  friendship?: number;
  rng?: () => number;
}

function randInt(min: number, max: number, rng: () => number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/**
 * 创建一只全新精灵实例：
 * - 按原版规则，未显式传入性格时默认一律为 `'平常'`！
 * - 若 `isShiny: true`，强制个体值落入 `26~31`（5 品彩冠）！
 * - 自动装配最多 4 个当前等级已习得技能并灌满 PP。
 */
export function createSpriteInstance(
  speciesId: string,
  level: number,
  opts: CreateSpriteOptions = {},
): SpriteInstance {
  const rng = opts.rng ?? Math.random;
  const lv = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const sp = getSpecies(speciesId);

  let ivs: Stats;
  if (opts.ivs) {
    ivs = {
      hp: clampIv(opts.ivs.hp),
      atk: clampIv(opts.ivs.atk),
      def: clampIv(opts.ivs.def),
      spatk: clampIv(opts.ivs.spatk),
      spdef: clampIv(opts.ivs.spdef),
      spd: clampIv(opts.ivs.spd),
    };
  } else if (opts.isShiny) {
    ivs = {
      hp: randInt(26, 31, rng),
      atk: randInt(26, 31, rng),
      def: randInt(26, 31, rng),
      spatk: randInt(26, 31, rng),
      spdef: randInt(26, 31, rng),
      spd: randInt(26, 31, rng),
    };
  } else if (opts.crownTarget) {
    const [lo, hi] = getCrownIvRange(opts.crownTarget);
    ivs = {
      hp: randInt(lo, hi, rng),
      atk: randInt(lo, hi, rng),
      def: randInt(lo, hi, rng),
      spatk: randInt(lo, hi, rng),
      spdef: randInt(lo, hi, rng),
      spd: randInt(lo, hi, rng),
    };
  } else {
    const lo = clampIv(opts.minIv ?? 4);
    const hi = clampIv(opts.maxIv ?? 25);
    const min = Math.min(lo, hi);
    const max = Math.max(lo, hi);
    ivs = {
      hp: randInt(min, max, rng),
      atk: randInt(min, max, rng),
      def: randInt(min, max, rng),
      spatk: randInt(min, max, rng),
      spdef: randInt(min, max, rng),
      spd: randInt(min, max, rng),
    };
  }

  const evs: Stats = opts.evs
    ? { ...opts.evs }
    : { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };

  const crownGrade = calcCrownGrade(ivs);
  const isShiny = Boolean(opts.isShiny) || crownGrade >= 5;
  const gender: 'M' | 'F' = opts.gender ?? (rng() < 0.5 ? 'M' : 'F');
  const nature = opts.nature ?? '平常';

  const unlocked = getUnlockedSkillsAtLevel(sp.id, lv);
  const defaultEquipped = unlocked.filter((id) => id !== 'shouxialiuqing');
  const equipped = opts.customSkills?.length
    ? opts.customSkills.filter((id) => Boolean(SKILLS[id])).slice(0, 4)
    : defaultEquipped.slice(-4);
  const finalLearned = Array.from(new Set([...unlocked, ...equipped]));

  const skillPps: Record<string, number> = {};
  for (const sid of finalLearned) {
    skillPps[sid] = getSkill(sid).pp;
  }

  const charms: (string | null)[] = [null, null, null, null, null, null];
  if (opts.charms) {
    for (let i = 0; i < 6; i++) {
      charms[i] = opts.charms[i] ?? null;
    }
  }

  const inst: SpriteInstance = {
    uid: makeUid(sp.id),
    speciesId: sp.id,
    nickname: opts.nickname,
    level: lv,
    exp: 0,
    gender,
    hp: 1,
    ivs,
    evs,
    nature,
    crownGrade,
    isShiny,
    displaySpeciesId: opts.displaySpeciesId,
    skillIds: equipped.length > 0 ? equipped : ['zhuangji'],
    skillPps,
    learnedSkillIds: finalLearned.length > 0 ? finalLearned : ['zhuangji'],
    charms,
    isStarter: opts.isStarter,
    friendship: opts.friendship ?? (opts.isStarter ? 3 : 1),
    caughtMap: opts.caughtMap,
    caughtDate: opts.caughtDate ?? '214-03-03',
  };

  inst.hp = calcStats(inst).hp;
  return inst;
}

function clampIv(v: number): number {
  return Math.max(0, Math.min(MAX_IV, Math.round(v)));
}

function cloneNestedValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => cloneNestedValue(item)) as unknown as T;
  }
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    Object.defineProperty(out, key, {
      value: cloneNestedValue(src[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out as T;
}

/**
 * 深拷贝单只精灵实例，彻底隔离所有嵌套对象与数组（`ivs` / `evs` / `skillIds` /
 * `skillPps` / `learnedSkillIds` / `charms` / `rf` 及任何扩展嵌套字段），
 * 防止调用 `addExp` / `evolveSprite` / `healParty` / `applyEv` 等原地修改函数时
 * 反向污染原宠或 `saveSync` 基线引用。
 */
export function cloneSprite(inst: SpriteInstance): SpriteInstance {
  const cloned: SpriteInstance = {
    ...inst,
    ivs: { ...inst.ivs },
    evs: { ...inst.evs },
    skillIds: Array.isArray(inst.skillIds) ? [...inst.skillIds] : [],
    skillPps: inst.skillPps ? { ...inst.skillPps } : {},
    learnedSkillIds: Array.isArray(inst.learnedSkillIds) ? [...inst.learnedSkillIds] : [],
    charms: Array.isArray(inst.charms) ? [...inst.charms] : [null, null, null, null, null, null],
  };
  if (inst.rf !== undefined) {
    cloned.rf = cloneNestedValue(inst.rf);
  }
  const rec = cloned as unknown as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (
      key === 'ivs' ||
      key === 'evs' ||
      key === 'skillIds' ||
      key === 'skillPps' ||
      key === 'learnedSkillIds' ||
      key === 'charms' ||
      key === 'rf'
    ) {
      continue;
    }
    const v = rec[key];
    if (v !== null && typeof v === 'object') {
      rec[key] = cloneNestedValue(v);
    }
  }
  return cloned;
}

/** 升到下一级所需的经验值（Lv.100 满级返回 0；Lv.63+ 平滑长线坡度） */
export function expForLevel(lv: number): number {
  if (lv >= MAX_LEVEL) return 0;
  const clamped = Math.max(1, Math.floor(lv));
  const base = 20 + 12 * clamped + 3 * clamped * clamped;
  if (clamped <= 60) return base;
  if (clamped <= 62) {
    return Math.floor(base + 5 * Math.pow(clamped - 60, 2.2));
  }
  if (clamped <= 80) {
    return Math.floor(base + 22 + 165 * (clamped - 62));
  }
  return Math.floor(base + 2992 + 45 * (clamped - 80));
}

/** 后备存活精灵基础共享经验比例（35%，兼容单测与历史契约） */
export const BENCH_EXP_SHARE_RATIO = 0.35;

/** Wave 2B 实战后备存活精灵共享经验比例（65%，减少低级替换练级垃圾时间） */
export const WAVE2_BENCH_EXP_SHARE_RATIO = 0.65;

/** 队伍落后等级追赶经验倍率（落后队内最高等级 >=5 级起生效，上限 2.5×） */
export function calcCatchupExpMultiplier(petLevel: number, highestPartyLevel: number): number {
  const gap = Math.floor(highestPartyLevel) - Math.floor(petLevel);
  if (gap < 5) return 1.0;
  return Math.min(2.5, Number((1 + 0.12 * gap).toFixed(2)));
}

/**
 * 实战结算单只出战/后备精灵应得经验：
 * - 主战精灵 100%，后备存活精灵 65%
 * - 落后队内最高等级 >=5 级触发追赶加成（最高 2.5×）
 * - Lv.61~99 高段平滑提速 +25%
 * - 单宠满队且 Lv<=60 时严格返回原值（不改动新手教学数值）
 */
export function calcWave2BattleExpShare(
  earnedExp: number,
  petLevel: number,
  highestPartyLevel: number,
  isActive: boolean,
): number {
  if (earnedExp <= 0) return 0;
  const baseShare = isActive ? earnedExp : Math.max(1, Math.round(earnedExp * WAVE2_BENCH_EXP_SHARE_RATIO));
  const catchup = calcCatchupExpMultiplier(petLevel, highestPartyLevel);
  const highLevelAccel = petLevel >= 61 && petLevel < MAX_LEVEL ? 1.25 : 1.0;
  if (isActive && catchup === 1 && highLevelAccel === 1) {
    return earnedExp;
  }
  return Math.max(1, Math.round(baseShare * catchup * highLevelAccel));
}

/** 计算击败或收服一只敌方精灵可获得的经验值（捕捉同样给予 85% 经验） */
export function calcBattleExpReward(
  enemy: SpriteInstance,
  isTrainerOrGym = false,
  isCatch = false,
): number {
  const sp = getSpecies(enemy.speciesId);
  const raw = Math.floor((sp.expYield * (enemy.level + 2)) / 2.35);
  const mult = isTrainerOrGym ? 1.5 : isCatch ? 0.85 : 1.0;
  return Math.max(40, Math.floor(raw * mult));
}

/** 计算后备存活精灵可获得的 35% 共享经验 */
export function calcBenchExpShare(mainExp: number): number {
  if (mainExp <= 0) return 0;
  return Math.max(1, Math.floor(mainExp * BENCH_EXP_SHARE_RATIO));
}

/** 计算野生/训练师战斗掉落珍珠 */
export function calcPearlReward(enemyLevel: number, isTrainerOrGym = false): number {
  const base = 65 + Math.max(1, Math.floor(enemyLevel)) * 22;
  return Math.floor(base * (isTrainerOrGym ? 1.6 : 1.0));
}

/**
 * 为精灵增加经验并处理连升多级：
 * - 返回 `LevelUpGain`（含升级前后六维差值、新学会技能、是否可常规进化），供原版金条升级弹窗展示！
 * - 若未触发升级则返回 `null`。
 */
export function addExp(
  inst: SpriteInstance,
  amount: number,
  costumeBonus?: CostumeBonus,
): LevelUpGain | null {
  if (amount <= 0 || inst.level >= MAX_LEVEL) return null;

  const fromLevel = inst.level;
  const before = calcStats(inst, costumeBonus);
  inst.exp += Math.floor(amount);

  const newlyLearnedSkillIds: string[] = [];
  const sp = getSpecies(inst.speciesId);

  while (inst.level < MAX_LEVEL) {
    const need = expForLevel(inst.level);
    if (inst.exp < need) break;
    inst.exp -= need;
    inst.level += 1;

    for (const entry of sp.learnset) {
      if (entry.level === inst.level && SKILLS[entry.skillId]) {
        if (!inst.learnedSkillIds.includes(entry.skillId)) {
          inst.learnedSkillIds.push(entry.skillId);
          inst.skillPps[entry.skillId] = getSkill(entry.skillId).pp;
          newlyLearnedSkillIds.push(entry.skillId);
          if (inst.skillIds.length < 4 && !inst.skillIds.includes(entry.skillId)) {
            inst.skillIds.push(entry.skillId);
          }
        }
      }
    }
  }

  if (inst.level >= MAX_LEVEL) {
    inst.exp = 0;
  }

  if (inst.level === fromLevel) return null;

  const after = calcStats(inst, costumeBonus);
  const delta: Stats = {
    hp: after.hp - before.hp,
    atk: after.atk - before.atk,
    def: after.def - before.def,
    spatk: after.spatk - before.spatk,
    spdef: after.spdef - before.spdef,
    spd: after.spd - before.spd,
  };

  if (inst.hp > 0) {
    inst.hp = Math.min(after.hp, inst.hp + Math.max(0, delta.hp));
  }

  const canEvolveTo =
    sp.evolvesTo && sp.evolveLevel && inst.level >= sp.evolveLevel
      ? sp.evolvesTo
      : undefined;

  return {
    fromLevel,
    toLevel: inst.level,
    before,
    after,
    delta,
    newlyLearnedSkillIds,
    canEvolveTo,
  };
}

/**
 * 执行常规进化或超进化，保留个体/努力/性格/异色/主宠锁定，并同步补习新形态当前等级已解锁技能。
 * 若满亲密（friendship >= 5「同心」）触发超进化，直接晋升 5 品皇冠并觉醒异色稀有形态！
 */
export function evolveSprite(
  inst: SpriteInstance,
  targetSpeciesId?: string,
  costumeBonus?: CostumeBonus,
): {
  ok: boolean;
  fromName: string;
  toName: string;
  before: Stats;
  after: Stats;
  newSkills: string[];
  promotedToShiny5P?: boolean;
} {
  const cur = getSpecies(inst.speciesId);
  const nextId = targetSpeciesId ?? cur.evolvesTo ?? cur.megaTo;
  const before = calcStats(inst, costumeBonus);
  if (!nextId) {
    return {
      ok: false,
      fromName: cur.name,
      toName: cur.name,
      before,
      after: before,
      newSkills: [],
      promotedToShiny5P: false,
    };
  }
  const next = getSpecies(nextId);
  const wasDisplayingBase = inst.displaySpeciesId === cur.baseStageId;
  const isMegaTrigger = Boolean(next.isMega || (cur.megaTo && next.id === cur.megaTo));

  inst.speciesId = next.id;
  if (!wasDisplayingBase) {
    inst.displaySpeciesId = undefined;
  }

  let promotedToShiny5P = false;
  if (isMegaTrigger && (inst.friendship ?? 0) >= 5) {
    const wasAlready = inst.crownGrade >= 5 && inst.isShiny;
    for (const k of ALL_STAT_KEYS) {
      inst.ivs[k] = Math.max(inst.ivs[k], 28);
    }
    inst.crownGrade = 5;
    inst.isShiny = true;
    promotedToShiny5P = !wasAlready;
  }

  const newSkills: string[] = [];
  for (const entry of next.learnset) {
    if (entry.level <= inst.level && SKILLS[entry.skillId]) {
      if (!inst.learnedSkillIds.includes(entry.skillId)) {
        inst.learnedSkillIds.push(entry.skillId);
        inst.skillPps[entry.skillId] = getSkill(entry.skillId).pp;
        newSkills.push(entry.skillId);
        if (inst.skillIds.length < 4) {
          inst.skillIds.push(entry.skillId);
        }
      }
    }
  }

  const after = calcStats(inst, costumeBonus);
  if (inst.hp > 0) {
    inst.hp = Math.min(after.hp, inst.hp + Math.max(0, after.hp - before.hp));
  }
  return {
    ok: true,
    fromName: cur.name,
    toName: next.name,
    before,
    after,
    newSkills,
    promotedToShiny5P,
  };
}

/** 切换外观形态（幼体萌态 ↔ 当前最高形态，原版经典功能！） */
export function toggleDisplayStage(inst: SpriteInstance): string {
  const sp = getSpecies(inst.speciesId);
  if (sp.id === sp.baseStageId) {
    inst.displaySpeciesId = undefined;
    return sp.id;
  }
  if (inst.displaySpeciesId === sp.baseStageId) {
    inst.displaySpeciesId = undefined;
    return sp.id;
  }
  inst.displaySpeciesId = sp.baseStageId;
  return sp.baseStageId;
}

/** 获取实际渲染立绘的 speciesId */
export function getDisplaySpeciesId(inst: SpriteInstance): string {
  return inst.displaySpeciesId ?? inst.speciesId;
}

/** 完全恢复单只精灵的 HP 与所有技能 PP */
export function healSprite(inst: SpriteInstance, costumeBonus?: CostumeBonus): void {
  const max = calcStats(inst, costumeBonus).hp;
  inst.hp = max;
  for (const sid of inst.learnedSkillIds) {
    inst.skillPps[sid] = getSkill(sid).pp;
  }
  for (const sid of inst.skillIds) {
    inst.skillPps[sid] = getSkill(sid).pp;
  }
}

/** 完全恢复全队 */
export function healParty(party: SpriteInstance[], costumeBonus?: CostumeBonus): void {
  for (const p of party) {
    healSprite(p, costumeBonus);
  }
}

/** 获取第 2 章第 7 节赠送的克制副主宠 ID（选草送火、选火送水、选水送草） */
export function getStarterCounter(starterId: StarterId): StarterId {
  return COUNTER_STARTER[starterId];
}

/**
 * 校验精灵是否允许放回仓库：
 * - 原版核心铁律：主宠 (`isStarter`) 不可放回仓库！
 * - 随身背包至少保留 1 只精灵。
 */
export function canMoveToStorage(
  inst: SpriteInstance,
  party: readonly SpriteInstance[],
): { ok: true; reason?: never } | { ok: false; reason: string } {
  if (inst.isStarter) {
    return {
      ok: false,
      reason: '初始主宠是你最初的命定伙伴，舍不得离开你，不能放回仓库哦！',
    };
  }
  if (party.length <= 1) {
    return {
      ok: false,
      reason: '随身背包至少需要保留 1 只出战精灵！',
    };
  }
  return { ok: true };
}

/** Feedback #70: the storage UI uses this relaxed rule and still preserves one active party slot. */
export function canStoreInStorage(
  inst: SpriteInstance,
  party: readonly SpriteInstance[],
): { ok: true; reason?: never } | { ok: false; reason: string } {
  if (!party.some((p) => p.uid === inst.uid)) {
    return {
      ok: false,
      reason: '目标精灵不在随身队伍中。',
    };
  }
  if (party.length <= 1) {
    return {
      ok: false,
      reason: '随身背包至少需要保留 1 只出战精灵！',
    };
  }
  return { ok: true };
}

/** 提升单项个体值（如左助强化常规上限 25，修炼石可达 31） */
export function upgradeIv(
  inst: SpriteInstance,
  stat: StatKey,
  delta: number,
  cap = MAX_IV,
): { before: number; after: number; crownedUp: boolean; unlockedShiny: boolean } {
  const intDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  const intCap = Number.isFinite(cap) ? Math.trunc(cap) : MAX_IV;
  const before = Math.max(0, Math.min(MAX_IV, Math.trunc(inst.ivs[stat])));
  const prevCrown = inst.crownGrade;
  const wasShiny = inst.isShiny;
  const limit = Math.min(MAX_IV, Math.max(before, intCap));
  inst.ivs[stat] = Math.max(0, Math.min(limit, before + intDelta));
  inst.crownGrade = calcCrownGrade(inst.ivs);
  if (inst.crownGrade === 5) {
    inst.isShiny = true;
  }
  return {
    before,
    after: inst.ivs[stat],
    crownedUp: inst.crownGrade > prevCrown,
    unlockedShiny: !wasShiny && inst.isShiny,
  };
}

/**
 * 使用「品质胶囊」：直接提升品质 +1 冠（4→5 品突破至 26~31 个体并解锁异色稀有形态！）
 */
export function useQualityCapsule(
  inst: SpriteInstance,
  costumeBonus?: CostumeBonus,
): { ok: boolean; newCrown: 1 | 2 | 3 | 4 | 5; unlockedShiny: boolean; message: string } {
  const prev = inst.crownGrade;
  if (prev >= 5 && inst.isShiny && isMaxIvs(inst.ivs)) {
    return {
      ok: false,
      newCrown: 5,
      unlockedShiny: false,
      message: '这只精灵已经是五品全满 31 个体异色极品啦！',
    };
  }
  const target: 1 | 2 | 3 | 4 | 5 = prev >= 5 ? 5 : ((prev + 1) as 1 | 2 | 3 | 4 | 5);
  const floor = prev >= 5 ? (inst.isShiny ? 31 : 28) : target === 5 ? 28 : getCrownIvRange(target)[0] + 1;
  const beforeHp = calcStats(inst, costumeBonus).hp;
  for (const k of ALL_STAT_KEYS) {
    inst.ivs[k] = Math.max(inst.ivs[k], Math.min(MAX_IV, floor));
  }
  const wasShiny = inst.isShiny;
  inst.crownGrade = calcCrownGrade(inst.ivs);
  if (inst.crownGrade === 5) {
    inst.isShiny = true;
  }
  const afterHp = calcStats(inst, costumeBonus).hp;
  if (inst.hp > 0) {
    inst.hp = Math.min(afterHp, inst.hp + Math.max(0, afterHp - beforeHp));
  }
  const unlockedShiny = !wasShiny && inst.isShiny;
  return {
    ok: true,
    newCrown: inst.crownGrade,
    unlockedShiny,
    message: unlockedShiny
      ? '璀璨彩虹绽放！突破至【五品·4金1彩冠】，觉醒异色稀有形态！'
      : prev >= 5
      ? '六维个体全部突破至 31 满值！跟随时将绽放彩虹脚环！'
      : `品质成功提升至【${inst.crownGrade} 品皇冠】！`,
  };
}

/** 分配努力值（遵循单项 ≤255、总和 ≤510 规则） */
export function applyEv(
  inst: SpriteInstance,
  stat: StatKey,
  amount: number,
  costumeBonus?: CostumeBonus,
): number {
  const intAmount = Number.isFinite(amount) ? Math.trunc(amount) : 0;
  if (intAmount <= 0) return 0;
  const total = getTotalEvs(inst.evs);
  const roomTotal = Math.max(0, MAX_EV_TOTAL - total);
  const roomStat = Math.max(0, MAX_EV_SINGLE - Math.trunc(inst.evs[stat]));
  const added = Math.max(0, Math.min(intAmount, roomTotal, roomStat));
  if (added === 0) return 0;
  const beforeHp = calcStats(inst, costumeBonus).hp;
  inst.evs[stat] = Math.trunc(inst.evs[stat]) + added;
  const afterHp = calcStats(inst, costumeBonus).hp;
  if (stat === 'hp' && inst.hp > 0) {
    inst.hp = Math.min(afterHp, inst.hp + Math.max(0, afterHp - beforeHp));
  }
  return added;
}

/**
 * 清空单只精灵全部努力值并返回全额返还点数（供存入小屋努力值分配仪，零浪费！）。
 */
export function resetEvsToPool(
  inst: SpriteInstance,
  costumeBonus?: CostumeBonus,
): { refunded: number } {
  const refunded = getTotalEvs(inst.evs);
  if (refunded <= 0) return { refunded: 0 };
  inst.evs = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
  const maxHp = calcStats(inst, costumeBonus).hp;
  if (inst.hp > maxHp) inst.hp = maxHp;
  return { refunded };
}

/**
 * 使用「秘制升级大餐」：直接为精灵提升 1 级（无视 61 级甜甜圈限制，Lv.90+ 冲级神器）。
 */
export function useLevelUpDish(
  inst: SpriteInstance,
  costumeBonus?: CostumeBonus,
): LevelUpGain | null {
  if (inst.level >= MAX_LEVEL) return null;
  const need = Math.max(1, expForLevel(inst.level) - inst.exp);
  return addExp(inst, need, costumeBonus);
}

export interface CanUseItemOptions {
  /** 是否启用「61 级后仅主宠可用甜甜圈」规则（默认 true） */
  enforceDonutLv61?: boolean;
  /** 目标当前异常状态（战斗内由外部状态机传入） */
  status?: StatusEffect;
  /** 穿戴装扮加成（用于精确计算 maxHp） */
  costumeBonus?: CostumeBonus;
  /** 指定努力值强化项（用于检查单项 255 上限） */
  targetStat?: StatKey;
  /** 可选外部 maxHp 覆盖 */
  maxHp?: number;
  /** 可选外部当前体力覆盖 */
  currentHp?: number;
}

/**
 * 统一校验某道具是否可对指定精灵使用（背包 & 战斗双端共用，防浪费/防 0 血复活/防死胡同）。
 */
export function canUseItemOnPet(
  itemId: string,
  pet: SpriteInstance,
  context: 'bag' | 'battle',
  options?: CanUseItemOptions,
): { ok: true; reason?: never } | { ok: false; reason: string } {
  const item = ITEMS[itemId];
  if (!item) {
    return { ok: false, reason: '未知道具' };
  }

  const currentHp = options?.currentHp ?? pet.hp;
  const maxHp = options?.maxHp ?? calcStats(pet, options?.costumeBonus).hp;
  const status: StatusEffect = options?.status ?? 'none';

  // 精灵球仅限战斗投掷
  if (item.category === 'ball') {
    if (context === 'bag') {
      return { ok: false, reason: '仅野外战斗中使用' };
    }
    return { ok: true };
  }

  // 超进化晶核：引导至精灵面板专用按钮
  if (item.id === 'mega_core' || item.megaCore) {
    return { ok: false, reason: '请在精灵面板点击「超进化」' };
  }

  // 常规体力恢复药（不可复活 0 HP，不可满血浪费）
  if (item.healHp || item.healRatio) {
    if (currentHp <= 0) {
      return { ok: false, reason: '已倒下，请先去治疗仪' };
    }
    if (currentHp >= maxHp) {
      return { ok: false, reason: '体力已满' };
    }
    return { ok: true };
  }

  // PP 活力剂：所有已装备技能 PP 均满则拒绝
  if (item.restorePp) {
    const equipped = pet.skillIds.length > 0 ? pet.skillIds : [];
    const hasNeed = equipped.some((sid) => {
      const maxPp = getSkill(sid).pp;
      const curPp = pet.skillPps[sid] ?? maxPp;
      return curPp < maxPp;
    });
    if (!hasNeed) {
      return { ok: false, reason: '所有技能 PP 已满' };
    }
    return { ok: true };
  }

  // 异常解除剂
  if (item.cureStatus) {
    if (context === 'bag' && status === 'none') {
      return { ok: false, reason: '仅战斗中使用' };
    }
    if (status === 'none') {
      return { ok: false, reason: '当前无异常状态' };
    }
    return { ok: true };
  }

  // 以下成长/特殊道具不可在战斗中使用
  if (context === 'battle' && !item.usableInBattle) {
    return { ok: false, reason: '战斗中无法使用该道具' };
  }

  // 甜甜圈：满级拒绝 + 61 级后仅主宠可用
  if (item.expAmount && item.id.startsWith('donut_')) {
    if (pet.level >= MAX_LEVEL) {
      return { ok: false, reason: '已满级' };
    }
    const enforceLv61 = options?.enforceDonutLv61 ?? true;
    if (enforceLv61 && pet.level >= 61 && !pet.isStarter) {
      return { ok: false, reason: '61级后仅主宠可用甜甜圈（请用大餐/温泉）' };
    }
    return { ok: true };
  }

  // 秘制升级大餐：直接 +1 级（仅满级拒绝）
  if (item.levelUpOne) {
    if (pet.level >= MAX_LEVEL) {
      return { ok: false, reason: '已满级' };
    }
    return { ok: true };
  }

  // 努力值果实
  if (item.evBoost) {
    if (getTotalEvs(pet.evs) >= MAX_EV_TOTAL) {
      return { ok: false, reason: '努力值总和已达 510 上限' };
    }
    if (options?.targetStat && pet.evs[options.targetStat] >= MAX_EV_SINGLE) {
      return { ok: false, reason: '该项努力值已达 255 上限' };
    }
    return { ok: true };
  }

  // 努力值重置药剂
  if (item.resetEvToPool) {
    if (getTotalEvs(pet.evs) <= 0) {
      return { ok: false, reason: '暂无努力值可重置' };
    }
    return { ok: true };
  }

  // 个体修炼石
  if (item.ivBoost) {
    if (isMaxIvs(pet.ivs)) {
      return { ok: false, reason: '六维个体已全部满值' };
    }
    return { ok: true };
  }

  // 品质胶囊
  if (item.qualityUpgrade) {
    if (pet.crownGrade >= 5 && pet.isShiny) {
      return { ok: false, reason: '已达五品异色上限' };
    }
    return { ok: true };
  }

  // 精灵还原卡
  if (item.restoreBaseForm) {
    const sp = getSpecies(pet.speciesId);
    if (sp.id === sp.baseStageId) {
      return { ok: false, reason: '当前已是初始形态' };
    }
    return { ok: true };
  }

  // 七星龙珠
  if (item.dragonOrb) {
    return { ok: false, reason: '请在活动中心集齐 7 颗兑换仙女龙' };
  }

  return { ok: true };
}

/** 天气属性威力倍率 */
export function getWeatherTypeMult(weather: WeatherType, skillType: SkillDef['type']): number {
  switch (weather) {
    case 'sunny':
      if (skillType === '火') return 1.3;
      if (skillType === '水') return 0.8;
      return 1.0;
    case 'rain':
      if (skillType === '水') return 1.3;
      if (skillType === '火') return 0.8;
      return 1.0;
    case 'snow':
      return skillType === '冰' ? 1.25 : 1.0;
    case 'moon':
      return skillType === '鬼' || skillType === '恶' ? 1.25 : 1.0;
    case 'sand':
      return skillType === '地' || skillType === '钢' ? 1.2 : 1.0;
    case 'clear':
    default:
      return 1.0;
  }
}

export interface CalcDamageOptions {
  rng?: () => number;
  attackerStatus?: StatusEffect;
  defenderStatus?: StatusEffect;
  defenderShieldReduce?: number; // 0 ~ 0.8
  attackerChargeCrit?: boolean;
  lastTakenDamage?: number;
  lastTakenCategory?: SkillCategory | null;
  attackerCostume?: CostumeBonus;
  defenderCostume?: CostumeBonus;
  forceNoCrit?: boolean;
  /** The capture lesson caps actual HP loss after the damage roll. */
  protectLastHp?: boolean;
}

/**
 * 计算单次技能伤害：
 * - 支持第 7 参数直接传 `rng: () => number` 或完整 `CalcDamageOptions`。
 * - **原版核心铁律**：7 对攻击无效（`immune === true`）严格返回 **`damage: 1`（非 0！）**。
 */
export function calcDamage(
  attacker: SpriteInstance,
  defender: SpriteInstance,
  skill: SkillDef,
  weather: WeatherType,
  atkStages: StatStages,
  defStages: StatStages,
  rngOrOpts?: (() => number) | CalcDamageOptions,
): DamageResult {
  const opts: CalcDamageOptions =
    typeof rngOrOpts === 'function' ? { rng: rngOrOpts } : (rngOrOpts ?? {});
  const rng = opts.rng ?? Math.random;

  const atkSp = getSpecies(attacker.speciesId);
  const defSp = getSpecies(defender.speciesId);
  const eff = getTypeEffectiveness(skill.type, defSp.types);

  // 1. 双倍反击技（波波熊「复仇意志」 / 「汉莫拉比」）
  if (skill.counter) {
    const taken = Math.max(0, Math.floor(opts.lastTakenDamage ?? 0));
    const catOk =
      skill.counter === 'any'
        ? taken > 0 && opts.lastTakenCategory !== '变化'
        : taken > 0 && opts.lastTakenCategory === '物理';
    if (!catOk) {
      return {
        damage: 1,
        effectiveness: 1,
        immune: false,
        tag: 'normal',
        effectivenessLabel: '',
        isCrit: false,
        isStab: false,
        hits: 1,
        shieldBlocked: false,
        drainHeal: 0,
        recoilDamage: 0,
        note: '对手未造成对应伤害，反击固定造成 1 点伤害！',
      };
    }
    const counterDmg = Math.max(1, taken * 2);
    return {
      damage: counterDmg,
      effectiveness: 1,
      immune: false,
      tag: 'strong',
      effectivenessLabel: '双倍反击！',
      isCrit: false,
      isStab: false,
      hits: 1,
      shieldBlocked: false,
      drainHeal: 0,
      recoilDamage: 0,
      note: `以牙还牙！反弹 2 倍伤害（${counterDmg}）！`,
    };
  }

  // 2. 平分血量（「同生共死」）
  if (skill.equalizeHp) {
    const avg = Math.max(1, Math.floor((attacker.hp + defender.hp) / 2));
    const delta = Math.max(0, defender.hp - avg);
    return {
      damage: delta,
      effectiveness: 1,
      immune: false,
      tag: 'normal',
      effectivenessLabel: '',
      isCrit: false,
      isStab: false,
      hits: 1,
      shieldBlocked: false,
      drainHeal: Math.max(0, avg - attacker.hp),
      recoilDamage: Math.max(0, attacker.hp - avg),
      note: `双方体力平分为 ${avg}！`,
    };
  }

  // 3. 纯变化技（无伤害）
  if (skill.category === '变化' && !skill.halfHp && !skill.fixedDamage) {
    return {
      damage: 0,
      effectiveness: 1,
      immune: false,
      tag: 'normal',
      effectivenessLabel: '',
      isCrit: false,
      isStab: false,
      hits: 1,
      shieldBlocked: false,
      drainHeal: 0,
      recoilDamage: 0,
    };
  }

  // 4. 【原版核心规则】攻击无效 → 固定造成 1 点伤害（绝不为 0！）
  if (eff.immune) {
    return {
      damage: 1,
      effectiveness: 0,
      immune: true,
      tag: 'immune',
      effectivenessLabel: eff.label,
      isCrit: false,
      isStab: false,
      hits: 1,
      shieldBlocked: false,
      drainHeal: 0,
      recoilDamage: 0,
      note: '攻击无效！固定造成了 1 点伤害！',
    };
  }

  // 5. 花冠鹿招牌「制裁」：扣当前体力 50%（至少 1 点）
  if (skill.halfHp) {
    const dmg = Math.max(1, Math.floor(defender.hp / 2));
    return {
      damage: dmg,
      effectiveness: eff.mult,
      immune: false,
      tag: eff.tag,
      effectivenessLabel: '自然制裁（削减半血）',
      isCrit: false,
      isStab: atkSp.types.includes(skill.type),
      hits: 1,
      shieldBlocked: false,
      drainHeal: 0,
      recoilDamage: 0,
    };
  }

  // 6. 固定伤害技（如圣系「灵魂干涉」）
  if (skill.fixedDamage && skill.fixedDamage > 0) {
    return {
      damage: skill.fixedDamage,
      effectiveness: 1,
      immune: false,
      tag: 'normal',
      effectivenessLabel: '无视防御',
      isCrit: false,
      isStab: false,
      hits: 1,
      shieldBlocked: false,
      drainHeal: 0,
      recoilDamage: 0,
    };
  }

  // 7. 常规物理 / 特殊伤害公式
  const aStats = calcStats(attacker, opts.attackerCostume);
  const dStats = calcStats(defender, opts.defenderCostume);
  const isPhys = skill.category === '物理';

  const critStage = Math.min(
    2,
    (skill.critStage ?? 0) + (opts.attackerChargeCrit ? 1 : 0),
  );
  const critChance = critStage >= 2 ? 1.0 : critStage === 1 ? 0.25 : 0.0625;
  const isCrit = opts.forceNoCrit ? false : rng() < critChance;

  const rawAtkStage = isPhys ? atkStages.atk : atkStages.spatk;
  const rawDefStage = isPhys ? defStages.def : defStages.spdef;
  const effAtkStage = isCrit && rawAtkStage < 0 ? 0 : rawAtkStage;
  const effDefStage = isCrit && rawDefStage > 0 ? 0 : rawDefStage;

  let A = (isPhys ? aStats.atk : aStats.spatk) * getStatStageMult(effAtkStage);
  let D = Math.max(1, (isPhys ? dStats.def : dStats.spdef) * getStatStageMult(effDefStage));

  // 雨天实证规则：水 / 虫 / 钢系防御与特防翻倍（×2）
  if (
    weather === 'rain' &&
    defSp.types.some((t) => t === '水' || t === '虫' || t === '钢')
  ) {
    D *= 2;
  }

  // 烧伤令物攻减半
  if (isPhys && opts.attackerStatus === 'burn') {
    A *= 0.5;
  }

  // 威力动态修正（状态连携 2×、残血增伤）
  let power = Math.max(1, skill.power);
  let statusBonusTriggered: Exclude<StatusEffect, 'none'> | undefined;
  let extraDrain = 0;

  if (skill.bonusVsStatus && opts.defenderStatus === skill.bonusVsStatus.effect) {
    power *= skill.bonusVsStatus.mult;
    statusBonusTriggered = skill.bonusVsStatus.effect;
    if (skill.bonusVsStatus.drainOnBonus) {
      extraDrain = skill.bonusVsStatus.drainOnBonus;
    }
  }

  if (skill.lowHpBoost && aStats.hp > 0) {
    const missingRatio = Math.max(0, Math.min(1, 1 - attacker.hp / aStats.hp));
    power *= 1 + 0.8 * missingRatio;
  }

  const hits = skill.multiHit
    ? randInt(skill.multiHit[0], skill.multiHit[1], rng)
    : 1;

  const isStab = atkSp.types.includes(skill.type);
  const stabMult = isStab ? 1.5 : 1.0;
  const weatherMult = getWeatherTypeMult(weather, skill.type);
  const critMult = isCrit ? 1.5 : 1.0;
  const variance = 0.88 + rng() * 0.12;

  const core = ((2 * attacker.level) / 5 + 2) * power * (A / D) / 50 + 2;
  let dmg = Math.max(
    1,
    Math.floor(core * stabMult * eff.mult * weatherMult * critMult * variance) * hits,
  );

  // 护盾 / 圣盾减伤
  let shieldBlocked = false;
  if (opts.defenderShieldReduce && opts.defenderShieldReduce > 0) {
    const r = Math.max(0, Math.min(0.8, opts.defenderShieldReduce));
    dmg = Math.max(1, Math.floor(dmg * (1 - r)));
    shieldBlocked = true;
  }

  // 无法致死（「赎罪之境」抓宠神技，至少留 1 点 HP）
  if (skill.leaveOneHp && defender.hp > 0) {
    dmg = Math.min(dmg, Math.max(0, defender.hp - 1));
  }

  const totalDrainRatio = (skill.drain ?? 0) + extraDrain;
  const drainDamage = opts.protectLastHp ? Math.min(dmg, Math.max(0, defender.hp - 1)) : dmg;
  let drainHeal = totalDrainRatio > 0 && (!opts.protectLastHp || drainDamage > 0)
    ? Math.max(1, Math.floor(drainDamage * totalDrainRatio))
    : 0;
  // 【瘀伤】原版特色：削弱 50% 回复效果
  if (drainHeal > 0 && opts.attackerStatus === 'bruise') {
    drainHeal = Math.max(1, Math.floor(drainHeal * 0.5));
  }

  const recoilDamage = skill.recoil ? Math.max(1, Math.floor(dmg * skill.recoil)) : 0;

  return {
    damage: dmg,
    effectiveness: eff.mult,
    immune: false,
    tag: eff.tag,
    effectivenessLabel: eff.label,
    isCrit,
    isStab,
    hits,
    shieldBlocked,
    statusBonusTriggered,
    drainHeal,
    recoilDamage,
  };
}

/** 计算有效战斗速度（含能力阶数、麻痹 0.5×、拖延 0.65×） */
export function getEffectiveSpeed(
  inst: SpriteInstance,
  stages: StatStages,
  status: StatusEffect = 'none',
  costumeBonus?: CostumeBonus,
): number {
  let spd = calcStats(inst, costumeBonus).spd * getStatStageMult(stages.spd);
  if (status === 'paralyze') spd *= 0.5;
  if (status === 'delay') spd *= 0.65;
  return Math.max(1, Math.floor(spd));
}

/**
 * 判定回合出招先后手：
 * 1. 先比较技能 `priority`（高者先手）。
 * 2. 再比较有效速度（高者先手）。
 * 3. **【原版独特规则】同速交替先手**：不靠纯随机，依据 `tieToggle` 轮流交换先手并返回 `nextTieToggle`！
 */
export function resolveTurnOrder(
  aSpeed: number,
  aPrio: number,
  bSpeed: number,
  bPrio: number,
  tieToggle: boolean,
): { first: 'A' | 'B'; nextTieToggle: boolean; wasTie: boolean } {
  if (aPrio !== bPrio) {
    return { first: aPrio > bPrio ? 'A' : 'B', nextTieToggle: tieToggle, wasTie: false };
  }
  if (aSpeed !== bSpeed) {
    return { first: aSpeed > bSpeed ? 'A' : 'B', nextTieToggle: tieToggle, wasTie: false };
  }
  return {
    first: tieToggle ? 'B' : 'A',
    nextTieToggle: !tieToggle,
    wasTie: true,
  };
}

/** 按回合号判定的同速交替先手辅助函数（偶数回合 A 先，奇数回合 B 先） */
export function resolveTurnOrderByTurn(
  aSpeed: number,
  aPrio: number,
  bSpeed: number,
  bPrio: number,
  turn: number,
): { first: 'A' | 'B'; wasTie: boolean } {
  const res = resolveTurnOrder(aSpeed, aPrio, bSpeed, bPrio, Math.abs(Math.trunc(turn)) % 2 === 1);
  return { first: res.first, wasTie: res.wasTie };
}

/** 回合末异常状态结算（纯计算结果） */
export function calcEndOfTurnStatus(
  maxHp: number,
  status: StatusEffect,
): { damage: number; healOpponent: number; label: string } {
  switch (status) {
    case 'burn':
      return { damage: Math.max(1, Math.floor(maxHp / 12)), healOpponent: 0, label: '受到烧伤灼痛' };
    case 'poison':
      return { damage: Math.max(1, Math.floor(maxHp / 8)), healOpponent: 0, label: '毒素发作' };
    case 'leech': {
      const d = Math.max(1, Math.floor(maxHp / 8));
      return { damage: d, healOpponent: d, label: '寄生种子吸取了体力' };
    }
    case 'mad':
      return { damage: Math.max(1, Math.floor(maxHp / 12)), healOpponent: 0, label: '陷入入魔心魔反噬' };
    case 'bind':
      return { damage: Math.max(1, Math.floor(maxHp / 10)), healOpponent: 0, label: '被束缚紧勒受损' };
    default:
      return { damage: 0, healOpponent: 0, label: '' };
  }
}

/** 行动前异常状态检查（冰冻/麻痹/混乱/拖延/睡眠/眩晕） */
export function checkPreActionStatus(
  status: StatusEffect,
  maxHp: number,
  rng: () => number = Math.random,
  turnsElapsed?: number,
): {
  canAct: boolean;
  clearedStatus: boolean;
  selfDamage: number;
  message?: string;
} {
  switch (status) {
    case 'freeze':
      if (rng() < 0.28) {
        return { canAct: true, clearedStatus: true, selfDamage: 0, message: '挣脱了寒冰，解除冰冻！' };
      }
      return { canAct: false, clearedStatus: false, selfDamage: 0, message: '被牢牢冰冻住了，无法行动！' };
    case 'sleep':
      if (turnsElapsed !== undefined) {
        if (turnsElapsed >= 3) {
          return { canAct: true, clearedStatus: true, selfDamage: 0, message: '揉了揉眼睛，从睡眠中彻底苏醒了！' };
        }
        if (turnsElapsed >= 1) {
          const wakeChance = turnsElapsed === 2 ? 0.6 : 0.35;
          if (rng() < wakeChance) {
            return { canAct: true, clearedStatus: true, selfDamage: 0, message: '从睡眠中苏醒了！' };
          }
        }
        return { canAct: false, clearedStatus: false, selfDamage: 0, message: '正在呼呼大睡，无法行动！' };
      }
      if (rng() < 0.38) {
        return { canAct: true, clearedStatus: true, selfDamage: 0, message: '从睡眠中苏醒了！' };
      }
      return { canAct: false, clearedStatus: false, selfDamage: 0, message: '正在呼呼大睡，无法行动！' };
    case 'stun':
      return {
        canAct: false,
        clearedStatus: true,
        selfDamage: 0,
        message: '陷入眩晕跳过本回合，随后恢复了清醒！',
      };
    case 'paralyze':
      if (rng() < 0.25) {
        return { canAct: false, clearedStatus: false, selfDamage: 0, message: '全身麻痹，无法出招！' };
      }
      return { canAct: true, clearedStatus: false, selfDamage: 0 };
    case 'delay':
      if (rng() < 0.3) {
        return { canAct: false, clearedStatus: false, selfDamage: 0, message: '受【拖延】影响，行动延误了！' };
      }
      return { canAct: true, clearedStatus: false, selfDamage: 0 };
    case 'confuse':
      if (rng() < 0.25) {
        return { canAct: true, clearedStatus: true, selfDamage: 0, message: '晃了晃脑袋，摆脱了混乱！' };
      }
      if (rng() < 0.33) {
        return {
          canAct: false,
          clearedStatus: false,
          selfDamage: Math.max(1, Math.floor(maxHp * 0.12)),
          message: '在混乱中不小心撞伤了自己！',
        };
      }
      return { canAct: true, clearedStatus: false, selfDamage: 0 };
    default:
      return { canAct: true, clearedStatus: false, selfDamage: 0 };
  }
}

/** 单场战斗捕捉连败保底阈值（普通/白银 6 球必中，黄金/传说 10 球必中） */
export function getCapturePityThreshold(speciesId: string): number {
  const sp = getSpecies(speciesId);
  return sp.isLegendary || sp.starTier.metal === 'gold' ? 10 : 6;
}

/**
 * 捕捉成功率与摇晃次数计算：
 * - 大师精灵球（`ballBonus >= 999`）或必中次数（`guaranteed: true`）为 100% 必中！
 * - 压低目标 HP 与施加异常状态均显著提高捕捉率。
 * - 传入单场连败次数 `priorMisses > 0` 时启用递增加成（每失手一次 ×1.22），
 *   达到保底球数（普通 6 球 / 黄金或传说 10 球）直接触发 100% 锁扣必中。
 */
export function calcCatchChance(
  target: SpriteInstance,
  ballBonus: number,
  opts: {
    status?: StatusEffect;
    guaranteed?: boolean;
    maxHp?: number;
    priorMisses?: number;
    rng?: () => number;
  } = {},
): { chance: number; caught: boolean; shakes: 1 | 2 | 3 } {
  if (opts.guaranteed || ballBonus >= 999) {
    return { chance: 1, caught: true, shakes: 3 };
  }

  const priorMisses = Math.max(0, Math.floor(opts.priorMisses ?? 0));
  const pityThreshold = getCapturePityThreshold(target.speciesId);
  if (priorMisses > 0 && priorMisses + 1 >= pityThreshold) {
    return { chance: 1, caught: true, shakes: 3 };
  }

  const rng = opts.rng ?? Math.random;
  const sp = getSpecies(target.speciesId);
  const maxHp = opts.maxHp ?? calcStats(target).hp;
  const hpFactor = (3 * maxHp - 2 * Math.max(1, target.hp)) / (3 * Math.max(1, maxHp));

  let statusBonus = 1.0;
  if (opts.status && opts.status !== 'none') {
    statusBonus =
      opts.status === 'freeze' ||
      opts.status === 'sleep' ||
      opts.status === 'stun' ||
      opts.status === 'bind' ||
      opts.status === 'mad'
        ? 1.75
        : 1.4;
  }

  const pityMult = priorMisses > 0 ? Math.pow(1.22, priorMisses) : 1.0;
  const raw = (sp.catchRate / 255) * hpFactor * ballBonus * statusBonus * 1.15 * pityMult;
  const floor = priorMisses > 0 ? 0.08 : 0.06;
  const chance = Math.max(floor, Math.min(0.96, raw));
  const roll = rng();

  if (roll < chance) {
    return { chance, caught: true, shakes: 3 };
  }
  const closeness = chance / Math.max(0.01, roll);
  const shakes: 1 | 2 | 3 = closeness > 0.72 ? 3 : closeness > 0.42 ? 2 : 1;
  return { chance, caught: false, shakes };
}

/** 返回精灵某技能的当前剩余 PP（缺失键按旧档惯例取满值，结果下限为 0） */
export function getSkillRemainingPp(pet: SpriteInstance, skillId: string): number {
  return Math.max(0, pet.skillPps[skillId] ?? getSkill(skillId).pp);
}

/** 精灵是否至少还有一个剩余 PP > 0 的已装备技能 */
export function hasUsableSkillPp(pet: SpriteInstance): boolean {
  return pet.skillIds.some((sid) => getSkillRemainingPp(pet, sid) > 0);
}

/**
 * 校验并解析战斗中实际应施放的技能：
 * - 全部已装备技能均为 0 PP（或无已装备技能）时，统一执行虚拟招式 `STRUGGLE_SKILL`（全力挣扎）；
 * - 仍有可用 PP 时，拒绝未装备招式、0 PP 招式以及伪造的 `__struggle__`（返回 `null`）。
 */
export function resolveExecutableSkill(pet: SpriteInstance, skillId: string): SkillDef | null {
  if (!hasUsableSkillPp(pet)) {
    return STRUGGLE_SKILL;
  }
  if (skillId === STRUGGLE_SKILL_ID) {
    return null;
  }
  if (!pet.skillIds.includes(skillId)) {
    return null;
  }
  if (getSkillRemainingPp(pet, skillId) <= 0) {
    return null;
  }
  return getSkill(skillId);
}

/**
 * 聪明但公平的 AI 选招策略：
 * - 全部已装备技能均为 0 PP 时，统一返回 `STRUGGLE_SKILL_ID`（全力挣扎），绝不继续无限施放原招式；
 * - 优先避开免疫攻击（固定 1 伤）；
 * - 残血（< 42%）高权重考虑回复或护盾；
 * - 绝不对已中异常或天生免疫的目标重复施放纯状态技；
 * - 识别原版特色连携（入魔→灵魂召唤、瘀伤→腥红报复、束缚→走你、冰冻→凌冰环等）。
 */
export function pickAiSkill(
  enemy: SpriteInstance,
  player: SpriteInstance,
  weather: WeatherType,
  opts: {
    enemyStatus?: StatusEffect;
    playerStatus?: StatusEffect;
    enemyStages?: StatStages;
    playerStages?: StatStages;
    rng?: () => number;
  } = {},
): string {
  const rng = opts.rng ?? Math.random;
  const usable = enemy.skillIds.filter((id) => getSkillRemainingPp(enemy, id) > 0);
  if (usable.length === 0) return STRUGGLE_SKILL_ID;
  const firstPoolSkill = usable[0]!;
  if (usable.length === 1) return firstPoolSkill;
  const pool = usable;

  const eMaxHp = calcStats(enemy).hp;
  const eHpRatio = enemy.hp / Math.max(1, eMaxHp);
  const pSp = getSpecies(player.speciesId);
  const eSp = getSpecies(enemy.speciesId);
  const eStages = opts.enemyStages ?? createDefaultStages();
  const pStatus = opts.playerStatus ?? 'none';

  let bestId: string = firstPoolSkill;
  let bestScore = -9999;

  for (const sid of pool) {
    const sk = getSkill(sid);
    let score: number;

    if (sk.category === '变化') {
      if (sk.counter) {
        score = eHpRatio > 0.45 ? 48 : 20;
      } else if (sk.healRatio) {
        const pHpRatio = player.hp / Math.max(1, calcStats(player).hp);
        score =
          eHpRatio < 0.35 && pHpRatio > 0.2
            ? 210
            : eHpRatio < 0.45
            ? 135
            : eHpRatio < 0.65
            ? 32
            : -40;
      } else if (sk.cleanseSelf && opts.enemyStatus && opts.enemyStatus !== 'none') {
        score = 92;
      } else if (sk.shield) {
        score = eHpRatio < 0.48 ? 78 : 28;
      } else if (sk.status && sk.status.target !== 'self') {
        if (pStatus !== 'none' || isImmuneToStatus(pSp.types, sk.status.effect)) {
          score = -60;
        } else {
          score = 68;
        }
      } else if (sk.statChanges?.length) {
        const selfBoost = sk.statChanges.filter((c) => c.target === 'self' && c.stages > 0);
        const alreadyHigh = selfBoost.some((c) => eStages[c.stat] >= 3);
        score = alreadyHigh ? -20 : eHpRatio > 0.55 ? 58 : 15;
      } else if (sk.weather) {
        score = sk.weather === weather ? -50 : 44;
      } else {
        score = 20;
      }
    } else {
      const eff = getTypeEffectiveness(sk.type, pSp.types);
      if (eff.immune) {
        score = -80;
      } else if (sk.halfHp) {
        score = player.hp > calcStats(player).hp * 0.55 ? 102 : 42;
      } else if (sk.fixedDamage) {
        score = sk.fixedDamage * 0.9;
      } else {
        let p = sk.power;
        if (sk.bonusVsStatus && pStatus === sk.bonusVsStatus.effect) {
          p *= sk.bonusVsStatus.mult;
        }
        const stab = eSp.types.includes(sk.type) ? 1.5 : 1.0;
        const wMult = getWeatherTypeMult(weather, sk.type);
        score = p * stab * eff.mult * wMult * (sk.accuracy >= 999 ? 1 : sk.accuracy / 100);
        if (sk.drain && eHpRatio < 0.55) score *= 1.25;
        if (sk.priority && sk.priority > 0 && player.hp < calcStats(player).hp * 0.25) score *= 1.4;
      }
    }

    // 轻微随机扰动避免 AI 过于死板
    score += rng() * 14;
    if (score > bestScore) {
      bestScore = score;
      bestId = sid;
    }
  }

  return bestId;
}

// ==================== V3 评级、庄园召唤阵与三阶猎命引擎 ====================

/** 道馆挑战回合评级（≤13 回合且 ≤2 阵亡 → 3A；≤18 回合 → 2A；其余 → A） */
export function evaluateGymRank(turns: number, deaths: number): GymRank {
  if (turns <= 13 && deaths <= 2) return '3A';
  if (turns <= 18) return '2A';
  return 'A';
}

/** 传说精灵挑战评级（≤4 阵亡且 ≤12 回合 → S 直得！） */
export function evaluateLegendRank(turns: number, deaths: number): LegendRank {
  if (deaths <= 4 && turns <= 12) return 'S';
  if (deaths <= 5 && turns <= 18) return 'A';
  return 'B';
}

/** 庄园召唤阵升级所需经验（Lv.1 = 90, Lv.2 = 135, Lv.3 = 180, 每级 +45） */
export function summonCircleExpCap(level: number): number {
  const lv = Math.max(1, Math.floor(level));
  return lv * 45 + 45;
}

/** 为召唤阵注入经验（扩建 200 珍珠 = +15 EXP，放弃精灵 = +15 EXP），支持连升 */
export function addSummonCircleExp(
  circle: SummonCircleState,
  gain: number,
  maxLevel = 12,
): {
  state: SummonCircleState;
  leveledUp: boolean;
  levelsGained: number;
  cap: number;
} {
  let level = Math.max(1, Math.floor(circle.level));
  let exp = Math.max(0, Math.floor(circle.exp)) + Math.max(0, Math.floor(gain));
  let levelsGained = 0;

  while (level < maxLevel) {
    const cap = summonCircleExpCap(level);
    if (exp < cap) break;
    exp -= cap;
    level += 1;
    levelsGained += 1;
  }
  const cap = summonCircleExpCap(level);
  if (level >= maxLevel) {
    exp = Math.min(exp, cap);
  }
  return {
    state: {
      ...circle,
      level,
      exp,
    },
    leveledUp: levelsGained > 0,
    levelsGained,
    cap,
  };
}

/**
 * 抽取庄园召唤阵每日免费精灵（抓前即可见是否五品彩虹皇冠！）：
 * - 召唤阵等级越高，4 品/5 品异色概率与白银/黄金稀有精灵权重越高。
 */
export function rollDailySummonOffer(
  circleLevel: number,
  pool: readonly string[],
  rng: () => number = Math.random,
): SummonOffer {
  const lv = Math.max(1, Math.floor(circleLevel));
  const validPool = pool.filter((id) => Boolean(SPECIES[id]));
  const fallback = ['xiaoshun', 'mianmianqiu', 'bobo', 'kele'] as const;
  const candidates = validPool.length > 0 ? validPool : fallback;

  // 按召唤阵等级平滑提高稀有物种权重
  const weightOf = (id: string) => {
    const sp = SPECIES[id];
    if (!sp) return 10;
    if (sp.starTier.metal === 'gold') return Math.max(2, 3 + (lv - 1) * 3.5);
    if (sp.starTier.metal === 'silver') return 10 + (lv - 1) * 2.5;
    return Math.max(6, 22 - (lv - 1) * 1.5);
  };
  const choices = candidates.map((id) => ({ id, weight: weightOf(id) }));
  const totalWeight = choices.reduce((sum, choice) => sum + choice.weight, 0);
  let pickRoll = rng() * totalWeight;
  let speciesId = validPool[0] ?? fallback[0];
  for (const choice of choices) {
    pickRoll -= choice.weight;
    if (pickRoll <= 0) {
      speciesId = choice.id;
      break;
    }
  }

  // 品质概率（随召唤阵等级成长）
  const shinyChance = Math.min(0.28, 0.04 + (lv - 1) * 0.03);
  const q4Chance = Math.min(0.42, 0.16 + (lv - 1) * 0.04);
  const q3Chance = 0.34;
  const q2Chance = 0.22;
  const qRoll = rng();
  let quality: 1 | 2 | 3 | 4 | 5;
  if (qRoll < shinyChance) quality = 5;
  else if (qRoll < shinyChance + q4Chance) quality = 4;
  else if (qRoll < shinyChance + q4Chance + q3Chance) quality = 3;
  else if (qRoll < shinyChance + q4Chance + q3Chance + q2Chance) quality = 2;
  else quality = 1;

  return {
    speciesId,
    gender: rng() < 0.5 ? 'male' : 'female',
    natureId: '平常',
    quality,
    isShiny: quality === 5,
    claimed: false,
    abandoned: false,
  };
}

/** 小屋统一三阶猎命引擎配置元数据 */
export const HUNT_TIERS: Record<
  HuntKind,
  {
    title: string;
    buttonLabel: string;
    tiers: readonly [
      { level: 1; name: string; cost: number; hint: string },
      { level: 2; name: string; cost: number; hint: string },
      { level: 3; name: string; cost: number; hint: string },
    ];
  }
> = {
  charm: {
    title: '护符探险',
    buttonLabel: '探险',
    tiers: [
      { level: 1, name: '森林', cost: 150, hint: '产出普通/良好护符' },
      { level: 2, name: '矿洞', cost: 400, hint: '良好护符概率提升' },
      { level: 3, name: '五毒窟', cost: 950, hint: '稀有护符出现概率提升 3 倍！' },
    ],
  },
  pick: {
    title: '上古之树采摘',
    buttonLabel: '采摘',
    tiers: [
      { level: 1, name: '一阶上古之树', cost: 150, hint: '产出白/粉色个体果' },
      { level: 2, name: '二阶上古之树', cost: 380, hint: '产出黄/绿色高品果' },
      { level: 3, name: '三阶上古之树', cost: 900, hint: '高概率产出蓝色极品个体果' },
    ],
  },
  train: {
    title: '精灵修炼',
    buttonLabel: '修炼',
    tiers: [
      { level: 1, name: '初级修炼', cost: 150, hint: '产出 +3~6 努力值进分配仪' },
      { level: 2, name: '中级修炼', cost: 380, hint: '产出 +6~12 努力值进分配仪' },
      { level: 3, name: '高级修炼', cost: 900, hint: '产出 +14~24 努力值进分配仪' },
    ],
  },
  feast: {
    title: '小屋大餐',
    buttonLabel: '享受大餐',
    tiers: [
      { level: 1, name: '土耳其大餐', cost: 100, hint: '5,000 经验 + 小甜甜圈' },
      { level: 2, name: '法国大餐', cost: 300, hint: '12,000 经验 + 中甜甜圈' },
      { level: 3, name: '中国大餐', cost: 800, hint: '25,000 经验 + 中/大甜甜圈' },
    ],
  },
};

/** 计算当前轮次猎命珍珠消耗（大餐第 1 阶严格为 100 珍珠！） */
export function getHuntCostPearls(kind: HuntKind, state: HuntModuleState): number {
  const cfg = HUNT_TIERS[kind].tiers[state.tier - 1] ?? HUNT_TIERS[kind].tiers[0];
  return cfg.cost;
}

export interface HuntRollResult {
  ok: boolean;
  reason?: string;
  costPearls: number;
  loot?: HuntTempLoot;
  expGained: number;
  promoted: boolean;
  triggeredPity: boolean;
  nextState: HuntModuleState;
}

/**
 * 统一三阶递进猎命引擎（2×8=16 格暂存箱）：
 * - `feast`: 土耳其(100珍珠, 5000 EXP) → 法国 → 中国大餐，第 3 轮触发大厨馈赠保底中甜甜圈
 * - `charm`: 森林 → 矿洞 → 五毒窟（稀有护符概率 ×3）
 * - `pick`: 1/2/3 阶上古之树（五色个体果）
 * - `train`: 初/中/高级修炼（攻/特攻/防/特防努力值球）
 */
export function rollHunt3Tier(
  kind: HuntKind,
  state: HuntModuleState,
  rng: () => number = Math.random,
): HuntRollResult {
  if (state.tempBox.length >= HUNT_TEMP_BOX_CAP) {
    return {
      ok: false,
      reason: '暂存箱已满（16/16），请先一键拾取！',
      costPearls: 0,
      expGained: 0,
      promoted: false,
      triggeredPity: false,
      nextState: state,
    };
  }

  const costPearls = getHuntCostPearls(kind, state);
  const curTier = state.tier;
  const nextRound = state.round + 1;
  let expGained = 0;
  let triggeredPity = false;
  let loot: HuntTempLoot;

  if (kind === 'feast') {
    const isPityRound = state.chefPityReady || state.round % 3 === 0;
    if (curTier === 1) {
      expGained = 5000;
      if (isPityRound) {
        triggeredPity = true;
        loot = {
          id: makeUid('loot'),
          kind,
          label: '中甜甜圈（大厨馈赠）',
          subLabel: '经验 +2,200',
          rarity: 'good',
          iconId: 'donut_mid',
          payload: { itemId: 'donut_mid', count: 1, exp: expGained },
        };
      } else {
        loot = {
          id: makeUid('loot'),
          kind,
          label: '小甜甜圈',
          subLabel: '含 5,000 大餐经验',
          rarity: 'common',
          iconId: 'donut_small',
          payload: { itemId: 'donut_small', count: 1, exp: expGained },
        };
      }
    } else if (curTier === 2) {
      expGained = 12000;
      const gotTwo = isPityRound || rng() < 0.3;
      if (isPityRound) triggeredPity = true;
      loot = {
        id: makeUid('loot'),
        kind,
        label: gotTwo ? '中甜甜圈 ×2' : '中甜甜圈',
        subLabel: '含 12,000 法国大餐经验',
        rarity: 'good',
        iconId: 'donut_mid',
        payload: { itemId: 'donut_mid', count: gotTwo ? 2 : 1, exp: expGained },
      };
    } else {
      expGained = 25000;
      const isDish = rng() < 0.22;
      if (isPityRound) triggeredPity = true;
      loot = isDish
        ? {
            id: makeUid('loot'),
            kind,
            label: '秘制升级大餐',
            subLabel: '直接 +1 级！',
            rarity: 'rare',
            iconId: 'dish_levelup',
            payload: { itemId: 'dish_levelup', count: 1, exp: expGained },
          }
        : {
            id: makeUid('loot'),
            kind,
            label: '大甜甜圈',
            subLabel: '含 25,000 中国大餐经验',
            rarity: 'rare',
            iconId: 'donut_large',
            payload: { itemId: 'donut_large', count: 1, exp: expGained },
          };
    }
  } else if (kind === 'charm') {
    const commonCharms = CHARMS.filter((c) => c.rarity === '普通');
    const goodCharms = CHARMS.filter((c) => c.rarity === '良好');
    const rareCharms = CHARMS.filter((c) => c.rarity === '优秀');
    // 五毒窟稀有护符概率 ×3（基础 12% → 36%）
    const rareChance = curTier === 3 ? 0.36 : curTier === 2 ? 0.12 : 0.04;
    const goodChance = curTier === 3 ? 0.44 : curTier === 2 ? 0.42 : 0.24;
    const r = rng();
    const rarity: 'common' | 'good' | 'rare' =
      r < rareChance ? 'rare' : r < rareChance + goodChance ? 'good' : 'common';
    const bucket =
      rarity === 'rare' && rareCharms.length
        ? rareCharms
        : rarity === 'good' && goodCharms.length
        ? goodCharms
        : commonCharms;
    const picked = bucket[Math.floor(rng() * bucket.length)] ?? CHARMS[0];
    if (!picked) {
      throw new Error('Missing charm definition for hunt roll');
    }
    loot = {
      id: makeUid('loot'),
      kind,
      label: picked.name,
      subLabel: `${picked.rarity}护符 · +${picked.flatBonus}`,
      rarity,
      iconId: picked.id,
      payload: { charmId: picked.id },
    };
  } else if (kind === 'pick') {
    type Fruit = { name: string; count: number; rarity: 'common' | 'good' | 'rare'; ivBonus: number };
    const fruits: [Fruit, Fruit] =
      curTier === 1
        ? [
            { name: '白色个体果', count: 1, rarity: 'common', ivBonus: 1 },
            { name: '粉色个体果', count: 1, rarity: 'common', ivBonus: 1 },
          ]
        : curTier === 2
        ? [
            { name: '黄色个体果', count: 1, rarity: 'good', ivBonus: 2 },
            { name: '绿色个体果', count: 2, rarity: 'good', ivBonus: 2 },
          ]
        : [
            { name: '蓝色极品个体果', count: 2, rarity: 'rare', ivBonus: 4 },
            { name: '个体修炼石 ×2', count: 2, rarity: 'rare', ivBonus: 4 },
          ];
    const picked = fruits[Math.floor(rng() * fruits.length)] ?? fruits[0];
    loot = {
      id: makeUid('loot'),
      kind,
      label: picked.name,
      subLabel: `全个体 +${picked.ivBonus}`,
      rarity: picked.rarity,
      iconId: 'iv_stone',
      payload: { itemId: 'iv_stone', count: picked.count, ivBonus: picked.ivBonus },
    };
  } else {
    // train：攻/特攻/防/特防 努力值球（进分配仪）
    const labels = [
      { stat: 'atk', label: '攻击修炼球' },
      { stat: 'spatk', label: '特攻修炼球' },
      { stat: 'def', label: '防御修炼球' },
      { stat: 'spdef', label: '特防修炼球' },
    ] as const;
    const picked = labels[Math.floor(rng() * labels.length)] ?? labels[0];
    const mult = rng() < 0.2 ? 3 : rng() < 0.55 ? 2 : 1;
    const baseEv = curTier === 1 ? 3 : curTier === 2 ? 6 : 10;
    const evAmount = baseEv * mult;
    const rarity: 'common' | 'good' | 'rare' =
      curTier === 3 || mult === 3 ? 'rare' : curTier === 2 || mult === 2 ? 'good' : 'common';
    loot = {
      id: makeUid('loot'),
      kind,
      label: `${picked.label} ×${mult}`,
      subLabel: `努力值池 +${evAmount}`,
      rarity,
      iconId: 'ev_fruit',
      payload: { evPool: evAmount, stat: picked.stat },
    };
  }

  // 三阶递进跃迁逻辑（T1→T2 45%, T2→T3 35%, T3 结束后回到 T1）
  let nextTier: 1 | 2 | 3;
  let promoted = false;
  if (curTier === 1) {
    if (rng() < 0.45) {
      nextTier = 2;
      promoted = true;
    } else {
      nextTier = 1;
    }
  } else if (curTier === 2) {
    if (rng() < 0.35) {
      nextTier = 3;
      promoted = true;
    } else {
      nextTier = 1;
    }
  } else {
    nextTier = 1;
  }

  const nextState: HuntModuleState = {
    ...state,
    tier: nextTier,
    round: nextRound,
    todayTries: state.todayTries + 1,
    tempBox: [...state.tempBox, loot],
    totalExp: state.totalExp + expGained,
    chefPityReady: kind === 'feast' ? nextRound % 3 === 0 : false,
  };

  return {
    ok: true,
    costPearls,
    loot,
    expGained,
    promoted,
    triggeredPity,
    nextState,
  };
}

/**
 * Decide whether the player's party should automatically recover HP & PP after a PvE battle.
 * Always recovers on defeat or during the Xiaowu warmup tutorial.
 * When the opt-in `autoHealAfterBattle` setting is enabled, recovers after standard
 * wild/trainer/gym/story/daily fights while preserving endurance gauntlet rules (tower/king/tianji).
 */
export function shouldAutoHealAfterBattle(opts: {
  enabled: boolean;
  outcome: 'win' | 'lose' | 'caught' | 'escape';
  tutorialMode?: string;
  centerSubMode?: string;
}): boolean {
  if (opts.outcome === 'lose' || opts.tutorialMode === 'xiaowu') {
    return true;
  }
  if (!opts.enabled) return false;
  if (
    opts.centerSubMode === 'tower' ||
    opts.centerSubMode === 'king' ||
    opts.centerSubMode === 'tianji'
  ) {
    return false;
  }
  return true;
}
