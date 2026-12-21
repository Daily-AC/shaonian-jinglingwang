/**
 * Clean-Room V2 Shared Live Save Kernel (`v2SaveKernel.ts`).
 *
 * Powers Batch A–F V2 game screens (Overworld, Party, Storage, Skill Awaken,
 * Pokedex, Home Workshop, Bag, Shop, Costume, Arena, Manor) with a real,
 * engine-canonical `SaveSlot` state backed exclusively by `src/engine/core.ts`
 * and `src/engine/save.ts`. Designed for a clean 1-line handoff to
 * `SaveSyncManager` in Batch G (7.1 cloud cutover).
 */

import type {
  CostumeBonus,
  ElementType,
  ItemDef,
  LevelUpGain,
  SaveSlot,
  SpriteInstance,
  StatKey,
  V3SaveExtension,
} from '../../data/types.ts';
import { getSkill } from '../../data/skills.ts';
import { getSpecies } from '../../data/sprites.ts';
import { ALL_TYPES, getTypeEffectiveness } from '../../data/typeChart.ts';
import {
  ADVANCED_NATURES_T2,
  ADVANCED_NATURES_T3,
  BASIC_NATURES_12,
  COSTUMES_BY_ID,
  ITEMS,
} from '../../data/world.ts';
import {
  addExp,
  applyEv,
  calcStats,
  canUseItemOnPet,
  createSpriteInstance,
  evolveSprite,
  expForLevel,
  getDisplaySpeciesId,
  getTotalEvs,
  isMaxIvs,
  isSpriteShiny,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
  MAX_LEVEL,
  MAX_PARTY_SIZE,
  resetEvsToPool,
  toggleDisplayStage,
  upgradeIv,
  useLevelUpDish,
  useQualityCapsule,
} from '../../engine/core.ts';
import { createDemoMemorySave, ensureV3State } from '../../engine/save.ts';

export type V2SaveState = SaveSlot & { v3: V3SaveExtension };

export const V2_STAT_META: ReadonlyArray<{ key: StatKey; label: string; short: string }> = [
  { key: 'hp', label: '体力', short: '体' },
  { key: 'atk', label: '攻击', short: '攻' },
  { key: 'def', label: '防御', short: '防' },
  { key: 'spatk', label: '特攻', short: '特攻' },
  { key: 'spdef', label: '特防', short: '特防' },
  { key: 'spd', label: '速度', short: '速' },
];

export function cloneV2Save(save: V2SaveState): V2SaveState {
  return ensureV3State(JSON.parse(JSON.stringify(save)) as SaveSlot);
}

export function getV2CostumeBonus(save: Pick<SaveSlot, 'equippedCostumeId'>): CostumeBonus | undefined {
  return COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
}

export function getV2PetName(inst: SpriteInstance): string {
  return inst.nickname?.trim() || getSpecies(inst.speciesId).name;
}

export function getV2FollowPet(save: Pick<SaveSlot, 'party' | 'followUid'>): SpriteInstance | null {
  if (save.party.length === 0) return null;
  if (save.followUid) {
    const found = save.party.find((p) => p.uid === save.followUid);
    if (found) return found;
  }
  return save.party[0] ?? null;
}

export function getV2FollowSpeciesId(save: Pick<SaveSlot, 'party' | 'followUid'>): string {
  const pet = getV2FollowPet(save);
  return pet ? getDisplaySpeciesId(pet) : 'huobaotu';
}

export function isV2HighValuePet(inst: SpriteInstance): boolean {
  return Boolean(
    inst.isStarter ||
      inst.level >= MAX_LEVEL ||
      inst.crownGrade >= 5 ||
      isSpriteShiny(inst),
  );
}

export function resolveV2PedestalPath(primaryType: ElementType): string {
  switch (primaryType) {
    case '冰':
    case '水':
      return './assets/v2/battle/pedestal_ice.png';
    case '草':
    case '虫':
    case '毒':
      return './assets/v2/battle/pedestal_grass.png';
    case '地':
    case '火':
    case '斗':
      return './assets/v2/battle/pedestal_sand.png';
    case '超':
    case '鬼':
    case '龙':
    case '圣':
    case '飞':
      return './assets/v2/battle/pedestal_lotus.png';
    default:
      return './assets/v2/battle/pedestal_tech.png';
  }
}

export type V2SkillPlateFamily = 'fire' | 'water' | 'grass' | 'gold' | 'arcane' | 'earth';

export function resolveV2SkillPlateFamily(el: ElementType): V2SkillPlateFamily {
  switch (el) {
    case '火':
    case '斗':
    case '龙':
      return 'fire';
    case '水':
      return 'water';
    case '草':
    case '虫':
    case '毒':
      return 'grass';
    case '电':
    case '圣':
      return 'gold';
    case '冰':
    case '超':
    case '鬼':
    case '恶':
    case '飞':
      return 'arcane';
    default:
      return 'earth';
  }
}

export interface SixStarCriterion {
  key: string;
  label: string;
  met: boolean;
  detail: string;
}

/** 2014 canonical 6-star rating rule breakdown (`modal_01_pet_bag_hd_243021.png`). */
export function computeV2SixStarChecklist(inst: SpriteInstance): {
  achieved: number;
  items: SixStarCriterion[];
} {
  const sp = getSpecies(inst.speciesId);
  const totalEv = getTotalEvs(inst.evs);
  const equippedCharms = inst.charms.filter(Boolean).length;
  const isGoldTier = sp.starTier.metal === 'gold';
  const isAdvancedNature =
    inst.nature.includes('Ⅱ') || inst.nature.includes('Ⅲ') || inst.nature !== '平常';

  const items: SixStarCriterion[] = [
    {
      key: 'level',
      label: '等级',
      met: inst.level >= 40,
      detail: inst.level >= MAX_LEVEL ? '已满级达成满星' : `当前 Lv.${inst.level}（Lv.40 起点亮）`,
    },
    {
      key: 'star',
      label: '星级',
      met: isGoldTier || inst.crownGrade >= 4,
      detail: `${sp.starTier.label} · ${inst.crownGrade}品皇冠`,
    },
    {
      key: 'iv',
      label: '个体',
      met: isMaxIvs(inst.ivs) || inst.crownGrade >= 5,
      detail: isMaxIvs(inst.ivs) ? '全项满 31 个体' : '满个体或 5 品达成',
    },
    {
      key: 'ev',
      label: '努力值',
      met: totalEv >= 255,
      detail: `已分配 ${totalEv} / ${MAX_EV_TOTAL}（≥255 达标）`,
    },
    {
      key: 'charm',
      label: '护符',
      met: equippedCharms >= 6,
      detail: equippedCharms >= 6 ? '已装满 6 枚护符' : `已装备 ${equippedCharms} / 6 枚（满 6 枚点亮）`,
    },
    {
      key: 'nature',
      label: '性格',
      met: isAdvancedNature,
      detail: `当前性格【${inst.nature}】`,
    },
  ];
  return { achieved: items.filter((i) => i.met).length, items };
}

export function getV2FriendshipLabel(friendship = 3): string {
  if (friendship >= 5) return '同心';
  if (friendship >= 4) return '信赖';
  if (friendship >= 3) return '友好';
  if (friendship >= 2) return '熟悉';
  return '初遇';
}

export function formatV2CaughtDate(raw?: string): string {
  if (!raw) return '趣丸历 214-03-01';
  if (/^\d{3}-\d{2}-\d{2}$/.test(raw)) return `趣丸历 ${raw}`;
  return raw;
}

export function getV2MoveTypeMatchups(attackType: ElementType): {
  strongAgainst: ElementType[];
  weakAgainst: ElementType[];
} {
  const strongAgainst: ElementType[] = [];
  const weakAgainst: ElementType[] = [];
  for (const el of ALL_TYPES) {
    const res = getTypeEffectiveness(attackType, [el]);
    if (res.mult > 1) strongAgainst.push(el);
    else if (res.mult < 1 || res.immune) weakAgainst.push(el);
  }
  return { strongAgainst, weakAgainst };
}

export function getNextUpgradedNature(currentNature: string): string | null {
  if (currentNature.endsWith('Ⅲ')) return null;
  if (currentNature.endsWith('Ⅱ')) {
    const base = currentNature.slice(0, -1);
    const t3 = ADVANCED_NATURES_T3.find((n) => n.name === `${base}Ⅲ`);
    return t3 ? t3.name : null;
  }
  const t2 = ADVANCED_NATURES_T2.find((n) => n.name === `${currentNature}Ⅱ`);
  return t2 ? t2.name : null;
}

export const V2_PRESET_NATURES: ReadonlyArray<string> = [
  ...BASIC_NATURES_12.map((n) => n.name),
  ...ADVANCED_NATURES_T2.map((n) => n.name),
];

export interface PetItemApplyResult {
  nextSave: V2SaveState;
  ok: boolean;
  message: string;
  levelUpGain?: LevelUpGain;
  shinyUnlocked?: boolean;
  feedbackBadge?: string;
}

export function computeMaxUsableQty(
  item: ItemDef,
  pet: SpriteInstance,
  owned: number,
  evStat: StatKey,
  costumeBonus?: CostumeBonus,
): number {
  if (owned <= 0) return 0;
  if (item.evBoost) {
    const leftSingle = Math.max(0, MAX_EV_SINGLE - pet.evs[evStat]);
    const leftTotal = Math.max(0, MAX_EV_TOTAL - getTotalEvs(pet.evs));
    const cap = Math.min(leftSingle, leftTotal);
    return Math.min(owned, Math.max(0, Math.ceil(cap / item.evBoost)));
  }
  if (item.levelUpOne) {
    return Math.min(owned, Math.max(0, MAX_LEVEL - pet.level));
  }
  if (item.healHp || item.healRatio) {
    const maxHp = calcStats(pet, costumeBonus).hp;
    const missing = Math.max(0, maxHp - pet.hp);
    if (missing <= 0 || pet.hp <= 0) return 0;
    const per = item.healRatio ? Math.max(1, Math.round(maxHp * item.healRatio)) : item.healHp!;
    return Math.min(owned, Math.max(1, Math.ceil(missing / per)));
  }
  if (item.expAmount) {
    if (pet.level >= MAX_LEVEL) return 0;
    let remainingExp = 0;
    let level = pet.level;
    let progress = Math.max(0, pet.exp);
    while (level < MAX_LEVEL) {
      const need = expForLevel(level);
      remainingExp += Math.max(0, need - progress);
      progress = 0;
      level += 1;
    }
    return Math.min(owned, Math.max(1, Math.ceil(remainingExp / item.expAmount)));
  }
  return 1;
}

/**
 * Applies any usable pet item from `ITEMS` to a party sprite using canonical `src/engine/core.ts` rules.
 */
export function applyPetItemToV2Save(
  prev: V2SaveState,
  petUid: string,
  itemId: string,
  opts: {
    qty?: number;
    evStat?: StatKey;
    targetNature?: string;
  } = {},
): PetItemApplyResult {
  const item = ITEMS[itemId];
  const index = prev.party.findIndex((p) => p.uid === petUid);
  const pet = prev.party[index];
  if (!item || !pet) {
    return { nextSave: prev, ok: false, message: '未找到目标精灵或道具。' };
  }
  const owned = prev.items[itemId] ?? 0;
  if (owned <= 0) {
    return { nextSave: prev, ok: false, message: `背包里没有「${item.name}」了。` };
  }
  const bonus = getV2CostumeBonus(prev);
  const evStat = opts.evStat ?? 'atk';
  const check = canUseItemOnPet(itemId, pet, 'bag', {
    enforceDonutLv61: false,
    targetStat: evStat,
    costumeBonus: bonus,
  });
  if (!check.ok) {
    return { nextSave: prev, ok: false, message: check.reason };
  }

  const nm = getV2PetName(pet);
  const next = cloneV2Save(prev);
  // Cloning normalizes the entries without reordering the roster.
  const target = next.party[index];

  if (item.id === 'restore_card') {
    const sp = getSpecies(target.speciesId);
    if (sp.id === sp.baseStageId) {
      return { nextSave: prev, ok: false, message: `「${nm}」当前已是初始形态。` };
    }
    toggleDisplayStage(target);
    next.items[itemId] = Math.max(0, owned - 1);
    const showingBase = getDisplaySpeciesId(target) === sp.baseStageId;
    return {
      nextSave: next,
      ok: true,
      message: showingBase
        ? `已将「${nm}」外观切换为「${getSpecies(sp.baseStageId).name}」幼体萌态！`
        : `已恢复「${nm}」最高形态！`,
      feedbackBadge: showingBase ? '幼体萌态！' : '最高形态！',
    };
  }

  const maxUse = computeMaxUsableQty(item, target, owned, evStat, bonus);
  const useCount = Math.max(1, Math.min(opts.qty ?? 1, maxUse || 1, owned));

  if (item.expAmount) {
    const totalExp = item.expAmount * useCount;
    const gain = addExp(target, totalExp, bonus) ?? undefined;
    next.items[itemId] = Math.max(0, owned - useCount);
    return {
      nextSave: next,
      ok: true,
      levelUpGain: gain,
      message: gain
        ? `「${nm}」吃下 ${item.name} ×${useCount}，升至 Lv.${gain.toLevel}！`
        : `「${nm}」吃下 ${item.name} ×${useCount}，经验 +${totalExp.toLocaleString()}！`,
      feedbackBadge: gain ? `升至 Lv.${gain.toLevel}！` : `EXP +${totalExp.toLocaleString()}`,
    };
  }

  if (item.levelUpOne) {
    let used = 0;
    let firstFrom = target.level;
    let lastGain: LevelUpGain | null = null;
    for (let i = 0; i < useCount; i += 1) {
      const g = useLevelUpDish(target, bonus);
      if (!g) break;
      if (used === 0) firstFrom = g.fromLevel;
      used += 1;
      lastGain = g;
    }
    if (used <= 0 || !lastGain) {
      return { nextSave: prev, ok: false, message: `「${nm}」已经满级啦！` };
    }
    next.items[itemId] = Math.max(0, owned - used);
    const mergedGain: LevelUpGain = {
      ...lastGain,
      fromLevel: firstFrom,
    };
    return {
      nextSave: next,
      ok: true,
      levelUpGain: mergedGain,
      message: `「${nm}」享用 ${item.name} ×${used}，直升 Lv.${mergedGain.toLevel}！`,
      feedbackBadge: `直升 Lv.${mergedGain.toLevel}！`,
    };
  }

  if (item.healHp || item.healRatio) {
    const maxHp = calcStats(target, bonus).hp;
    if (target.hp <= 0) {
      return { nextSave: prev, ok: false, message: `「${nm}」体力耗尽，请先前往治疗仪恢复！` };
    }
    const per = item.healRatio ? Math.round(maxHp * item.healRatio) : item.healHp!;
    const healed = Math.min(maxHp - target.hp, per * useCount);
    if (healed <= 0) {
      return { nextSave: prev, ok: false, message: `「${nm}」当前体力已满。` };
    }
    target.hp = Math.min(maxHp, target.hp + healed);
    next.items[itemId] = Math.max(0, owned - useCount);
    return {
      nextSave: next,
      ok: true,
      message: `「${nm}」恢复了 ${healed} 点体力！`,
      feedbackBadge: `体力 +${healed}`,
    };
  }

  if (item.restorePp) {
    const addPp = item.restorePp;
    for (const sid of target.skillIds) {
      const sk = getSkill(sid);
      target.skillPps[sid] = Math.min(sk.pp, (target.skillPps[sid] ?? sk.pp) + addPp);
    }
    next.items[itemId] = Math.max(0, owned - 1);
    return {
      nextSave: next,
      ok: true,
      message: `「${nm}」全部招式 PP 已回复 +${addPp}！`,
      feedbackBadge: `PP +${addPp}`,
    };
  }

  if (item.evBoost) {
    const statLabel = V2_STAT_META.find((s) => s.key === evStat)?.label ?? '能力';
    // applyEv already adjusts the HP of conscious partners using the equipped costume.
    const added = applyEv(target, evStat, item.evBoost * useCount, bonus);
    if (added <= 0) {
      return { nextSave: prev, ok: false, message: `${statLabel}或总努力值已达上限！` };
    }
    next.items[itemId] = Math.max(0, owned - useCount);
    return {
      nextSave: next,
      ok: true,
      message: `「${nm}」${statLabel}努力值 +${added}（现为 ${target.evs[evStat]}）！`,
      feedbackBadge: `${statLabel}努力 +${added}`,
    };
  }

  if (item.resetEvToPool) {
    const res = resetEvsToPool(target, bonus);
    if (res.refunded <= 0) {
      return { nextSave: prev, ok: false, message: `「${nm}」当前没有可回收的努力值。` };
    }
    next.v3.evPool += res.refunded;
    next.items[itemId] = Math.max(0, owned - 1);
    return {
      nextSave: next,
      ok: true,
      message: `已将 ${res.refunded} 点努力值回收至努力值池！`,
      feedbackBadge: `回收 ${res.refunded} EV`,
    };
  }

  if (item.ivBoost) {
    const beforeHp = calcStats(target, bonus).hp;
    for (const sm of V2_STAT_META) {
      upgradeIv(target, sm.key, item.ivBoost);
    }
    const afterHp = calcStats(target, bonus).hp;
    if (afterHp > beforeHp) target.hp = Math.min(afterHp, target.hp + (afterHp - beforeHp));
    next.items[itemId] = Math.max(0, owned - 1);
    return {
      nextSave: next,
      ok: true,
      message: `「${nm}」全六维个体天赋提升 +${item.ivBoost}！`,
      feedbackBadge: `全天赋 +${item.ivBoost}`,
    };
  }

  if (item.qualityUpgrade) {
    const res = useQualityCapsule(target, bonus);
    if (!res.ok) {
      return { nextSave: prev, ok: false, message: res.message };
    }
    next.items[itemId] = Math.max(0, owned - 1);
    return {
      nextSave: next,
      ok: true,
      shinyUnlocked: res.unlockedShiny,
      message: res.message,
      feedbackBadge: res.unlockedShiny ? '五品异色觉醒！' : `${res.newCrown}品皇冠！`,
    };
  }

  if (item.natureTonic) {
    const chosen = opts.targetNature || getNextUpgradedNature(target.nature) || '固执Ⅱ';
    target.nature = chosen;
    next.items[itemId] = Math.max(0, owned - 1);
    return {
      nextSave: next,
      ok: true,
      message: `「${nm}」性格已培育为【${chosen}】！`,
      feedbackBadge: `性格 → ${chosen}`,
    };
  }

  return { nextSave: prev, ok: false, message: '该道具暂不支持在精灵背包直接使用。' };
}

export interface ChunkedPetItemApplyResult {
  nextSave: V2SaveState;
  totalUsed: number;
  startLevel: number;
  finalLevel: number;
  anyLevelUp: boolean;
  lastError: string;
}

/**
 * Chunked pet item application (e.g. >20 donuts or multi-IV stones) operating purely on `prev`
 * so deferred/queued `onUpdateSave((prev) => ...)` never clobbers concurrent authoritative updates.
 */
export function applyPetItemChunkedToV2Save(
  prev: V2SaveState,
  petUid: string,
  itemId: string,
  requestedQty: number,
  opts: {
    evStat?: StatKey;
    targetNature?: string;
  } = {},
): ChunkedPetItemApplyResult {
  const item = ITEMS[itemId];
  const initialPet = prev.party.find((p) => p.uid === petUid);
  if (!item || !initialPet || requestedQty <= 0) {
    return {
      nextSave: prev,
      totalUsed: 0,
      startLevel: initialPet?.level ?? 1,
      finalLevel: initialPet?.level ?? 1,
      anyLevelUp: false,
      lastError: '当前无法使用该道具。',
    };
  }
  let curSave = prev;
  let remaining = Math.max(1, Math.floor(requestedQty));
  let totalUsed = 0;
  const startLevel = initialPet.level;
  let anyLevelUp = false;
  let lastError = '';

  while (remaining > 0) {
    const chunk = item.expAmount ? Math.min(remaining, 20) : 1;
    const beforeOwned = curSave.items[itemId] ?? 0;
    const res = applyPetItemToV2Save(curSave, petUid, itemId, {
      qty: chunk,
      evStat: opts.evStat,
      targetNature: opts.targetNature,
    });
    if (!res.ok) {
      lastError = res.message;
      break;
    }
    const afterOwned = res.nextSave.items[itemId] ?? 0;
    const consumed = Math.max(1, beforeOwned - afterOwned);
    curSave = res.nextSave;
    totalUsed += consumed;
    remaining -= consumed;
    if (res.levelUpGain) anyLevelUp = true;
    const updatedPet = curSave.party.find((p) => p.uid === petUid);
    if (!updatedPet || (item.expAmount && updatedPet.level >= MAX_LEVEL)) break;
    if (item.ivBoost && isMaxIvs(updatedPet.ivs)) break;
  }

  const finalPet = curSave.party.find((p) => p.uid === petUid);
  return {
    nextSave: totalUsed > 0 ? curSave : prev,
    totalUsed,
    startLevel,
    finalLevel: finalPet?.level ?? startLevel,
    anyLevelUp,
    lastError,
  };
}

export function evolvePetInV2Save(
  prev: V2SaveState,
  petUid: string,
): { nextSave: V2SaveState; ok: boolean; message: string; nextName?: string } {
  const index = prev.party.findIndex((p) => p.uid === petUid);
  const pet = prev.party[index];
  if (!pet) return { nextSave: prev, ok: false, message: '未找到精灵。' };
  const sp = getSpecies(pet.speciesId);
  if (!sp.evolvesTo || pet.level < (sp.evolveLevel ?? 999)) {
    return { nextSave: prev, ok: false, message: '尚未达到进化等级。' };
  }
  const nextSp = getSpecies(sp.evolvesTo);
  const next = cloneV2Save(prev);
  const target = next.party[index];
  evolveSprite(target, sp.evolvesTo, getV2CostumeBonus(next));
  if (!next.seenSpecies.includes(nextSp.id)) next.seenSpecies.push(nextSp.id);
  if (!next.caughtSpecies.includes(nextSp.id)) next.caughtSpecies.push(nextSp.id);
  return {
    nextSave: next,
    ok: true,
    nextName: nextSp.name,
    message: `恭喜！「${sp.name}」成功进化为【${nextSp.name}】！`,
  };
}

/**
 * Inserts a newly hatched or acquired sprite into the party (if `< 6`) or storage,
 * and marks the species as both seen and caught in the Pokedex.
 */
export function addV2SpriteToSave(
  prev: V2SaveState,
  newborn: SpriteInstance,
): { nextSave: V2SaveState; destination: 'party' | 'storage' } {
  const next = cloneV2Save(prev);
  const destination: 'party' | 'storage' = next.party.length < MAX_PARTY_SIZE ? 'party' : 'storage';
  if (destination === 'party') {
    next.party.push(newborn);
  } else {
    next.storage.push(newborn);
  }
  if (!next.seenSpecies.includes(newborn.speciesId)) next.seenSpecies.push(newborn.speciesId);
  if (!next.caughtSpecies.includes(newborn.speciesId)) next.caughtSpecies.push(newborn.speciesId);
  next.stats.wildCaught += 1;
  return { nextSave: next, destination };
}

/**
 * Builds the default live V2 `SaveSlot` so Party, Storage, Pokedex, Workshop,
 * Bag, Shop, Costume, and Overworld all operate on one cohesive real save.
 */
export function createV2ActiveSave(): V2SaveState {
  const base = ensureV3State(createDemoMemorySave(0));
  base.playerName = '星焰少年';
  base.mapId = 'home';

  // The demo already supplies the starter, four charms and training materials.
  base.items = {
    ...base.items,
    restore_card: 2,
    ev_reset_tonic: 2,
    dish_levelup: 3,
    hotspring_egg_red: 3,
    hotspring_egg_white: 4,
    egg_silver: 2,
    egg_gold: 1,
    dragon_orb: 1,
  };

  // Keep training headroom for the preview's starter.
  base.party[0] = {
    ...base.party[0],
    evs: { hp: 80, atk: 180, def: 40, spatk: 0, spdef: 20, spd: 60 },
  };

  // Enrich storage with diverse classic pets (incl. Lv.100 legend & Lv.22 same-family breeding partner)
  const extraStorage: SpriteInstance[] = [
    createSpriteInstance('xialulu', 100, {
      gender: 'M',
      nature: '固执Ⅲ',
      isShiny: true,
      ivs: { hp: 31, atk: 31, def: 31, spatk: 31, spdef: 31, spd: 31 },
      evs: { hp: 60, atk: 255, def: 45, spatk: 0, spdef: 30, spd: 120 },
      friendship: 5,
      caughtMap: '神兽山巅',
      caughtDate: '214-03-01',
    }),
    createSpriteInstance('shuiyuehu', 38, {
      gender: 'F',
      nature: '保守',
      crownTarget: 4,
      friendship: 4,
      caughtMap: '蓝星镇湖畔',
      caughtDate: '214-02-11',
    }),
    createSpriteInstance('caojingshou', 42, {
      gender: 'M',
      nature: '大胆',
      crownTarget: 4,
      friendship: 4,
      caughtMap: '11 号公路',
      caughtDate: '214-02-05',
    }),
    createSpriteInstance('huoxintu', 22, {
      gender: 'M',
      nature: '开朗',
      crownTarget: 3,
      friendship: 3,
      caughtMap: '源深镇',
      caughtDate: '214-02-18',
    }),
    createSpriteInstance('boboxiong', 16, {
      gender: 'F',
      nature: '淘气',
      crownTarget: 3,
      friendship: 3,
      caughtMap: '精灵庄园',
      caughtDate: '214-02-19',
    }),
  ];

  base.storage = [...base.storage, ...extraStorage];
  for (const s of extraStorage) {
    if (!base.seenSpecies.includes(s.speciesId)) base.seenSpecies.push(s.speciesId);
    if (!base.caughtSpecies.includes(s.speciesId)) base.caughtSpecies.push(s.speciesId);
  }

  // Provide 2 live eggs for Batch C Egg Hatchery and 60 EV pool for EV Allocator
  base.eggs = [
    {
      uid: 'egg_v2_01',
      recipeId: 'breed_kele',
      speciesId: 'kele',
      label: '冰晶灵蛋',
      progress: 80,
      maxProgress: 100,
      minIvFloor: 20,
      createdAt: '214-03-01',
    },
    {
      uid: 'egg_v2_02',
      recipeId: 'breed_dragon',
      speciesId: 'baoshilong',
      label: '璀璨龙蛋',
      progress: 35,
      maxProgress: 100,
      guaranteedShiny: true,
      minIvFloor: 26,
      createdAt: '214-03-02',
    },
  ];
  base.v3.evPool = 60;

  return base;
}

export interface ReleaseProtectionInfo {
  protected: boolean;
  unlockable: boolean;
  kind: 'starter' | 'max_level' | 'shiny_or_five_crown' | null;
  reason: string | null;
  tags: string[];
}

/**
 * Evaluates release-protection policy for a storage sprite (#96):
 * - Starter companions (`isStarter`) are permanently non-releasable.
 * - Lv.100 and 5-crown / shiny sprites stay protected by default (and skipped in bulk release),
 *   but may be explicitly unlocked via a high-risk confirmation modal in the storage inspector.
 */
export function evaluateReleaseProtection(inst: SpriteInstance): ReleaseProtectionInfo {
  if (inst.isStarter) {
    return {
      protected: true,
      unlockable: false,
      kind: 'starter',
      reason: '伴生主宠受保护，不可放生',
      tags: ['伴生主宠'],
    };
  }
  const isMaxLv = inst.level >= MAX_LEVEL;
  const isRareShiny = inst.crownGrade >= 5 || isSpriteShiny(inst);
  if (isMaxLv || isRareShiny) {
    const tags: string[] = [];
    if (isMaxLv) tags.push('Lv.100 满级');
    if (isSpriteShiny(inst)) tags.push('五品异色');
    else if (inst.crownGrade >= 5) tags.push('五品皇冠');
    return {
      protected: true,
      unlockable: true,
      kind: isMaxLv ? 'max_level' : 'shiny_or_five_crown',
      reason: isMaxLv
        ? 'Lv.100 满级精灵受保护（可在详情解锁放生）'
        : '五品异色珍稀精灵受保护（可在详情解锁放生）',
      tags,
    };
  }
  return { protected: false, unlockable: false, kind: null, reason: null, tags: [] };
}
