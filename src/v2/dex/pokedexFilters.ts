/**
 * Pure filtering & missing-shiny state classification helpers for `PokedexV2`.
 *
 * Keeps all collection deduplication, 3-state missing-shiny hold classification,
 * combined ownership/tier/type/search filtering, and count summaries deterministic
 * and directly unit-testable without DOM or save mutations.
 */

import type { ElementType, SpriteInstance } from '../../data/types.ts';
import { isSpriteShiny } from '../../engine/core.ts';

export type DexScopeMode = 'playable' | 'archive';
export type DexOwnershipFilter = 'all' | 'unowned' | 'shiny' | 'unshiny';
export type DexTierFilter = 'all' | 'gold' | 'silver' | 'bronze';

/**
 * Holding status for playable species that do NOT yet own a 5-crown shiny:
 * - `held_non_shiny`: currently held in party or storage (ready to upgrade to 5-crown)
 * - `caught_not_held`: recorded in dex (`caughtSpecies`), not in party/storage, no 5-crown shiny
 * - `uncaught`: never caught (not in `caughtSpecies`, `party`, or `storage`)
 */
export type MissingShinyHoldState = 'held_non_shiny' | 'caught_not_held' | 'uncaught';

export type HeldLocation = 'party' | 'storage' | 'both' | null;

export interface DexSaveSlice {
  caughtSpecies: readonly string[];
  party: readonly Pick<SpriteInstance, 'speciesId' | 'isShiny' | 'crownGrade'>[];
  storage: readonly Pick<SpriteInstance, 'speciesId' | 'isShiny' | 'crownGrade'>[];
  flags: Readonly<Record<string, unknown>>;
}

export interface DexFilterableEntry {
  key: string;
  dexId: number;
  name: string;
  types: readonly ElementType[];
  metal: 'bronze' | 'silver' | 'gold';
  archiveNote: string;
  species?: { id: string };
}

export interface DexCollectionSets {
  ownedSpeciesSet: ReadonlySet<string>;
  ownedShinySpeciesSet: ReadonlySet<string>;
  partySpeciesSet: ReadonlySet<string>;
  storageSpeciesSet: ReadonlySet<string>;
  heldSpeciesSet: ReadonlySet<string>;
}

export interface MissingShinySummary {
  totalMissing: number;
  heldNonShiny: number;
  caughtNotHeld: number;
  uncaught: number;
}

export interface DexFilterCriteria {
  ownershipFilter: DexOwnershipFilter;
  tierFilter: DexTierFilter;
  typeFilter: ElementType | 'ALL';
  query: string;
}

export interface MissingShinyHoldCopy {
  slotBadge: string;
  statusTag: string;
  detailHint: string;
}

export function buildDexCollectionSets(
  save: DexSaveSlice,
  validSpeciesIds: ReadonlySet<string>,
): DexCollectionSets {
  const ownedSpeciesSet = new Set<string>();
  const ownedShinySpeciesSet = new Set<string>();
  const partySpeciesSet = new Set<string>();
  const storageSpeciesSet = new Set<string>();
  const heldSpeciesSet = new Set<string>();

  for (const id of save.caughtSpecies) {
    if (validSpeciesIds.has(id)) ownedSpeciesSet.add(id);
  }

  for (const inst of save.party) {
    if (!validSpeciesIds.has(inst.speciesId)) continue;
    ownedSpeciesSet.add(inst.speciesId);
    partySpeciesSet.add(inst.speciesId);
    heldSpeciesSet.add(inst.speciesId);
    if (isSpriteShiny(inst)) ownedShinySpeciesSet.add(inst.speciesId);
  }

  for (const inst of save.storage) {
    if (!validSpeciesIds.has(inst.speciesId)) continue;
    ownedSpeciesSet.add(inst.speciesId);
    storageSpeciesSet.add(inst.speciesId);
    heldSpeciesSet.add(inst.speciesId);
    if (isSpriteShiny(inst)) ownedShinySpeciesSet.add(inst.speciesId);
  }

  for (const [flagKey, flagVal] of Object.entries(save.flags)) {
    if (!flagVal) continue;
    if (flagKey.startsWith('shiny_caught_') || flagKey.startsWith('dex_shiny_')) {
      const spId = flagKey.replace(/^(?:shiny_caught_|dex_shiny_)/, '');
      if (validSpeciesIds.has(spId)) ownedShinySpeciesSet.add(spId);
    }
  }

  return {
    ownedSpeciesSet,
    ownedShinySpeciesSet,
    partySpeciesSet,
    storageSpeciesSet,
    heldSpeciesSet,
  };
}

export function getMissingShinyHoldState(
  speciesId: string,
  sets: DexCollectionSets,
): MissingShinyHoldState | null {
  if (sets.ownedShinySpeciesSet.has(speciesId)) return null;
  if (sets.heldSpeciesSet.has(speciesId)) return 'held_non_shiny';
  if (sets.ownedSpeciesSet.has(speciesId)) return 'caught_not_held';
  return 'uncaught';
}

export function getHeldLocation(
  speciesId: string,
  sets: DexCollectionSets,
): HeldLocation {
  const inParty = sets.partySpeciesSet.has(speciesId);
  const inStorage = sets.storageSpeciesSet.has(speciesId);
  if (inParty && inStorage) return 'both';
  if (inParty) return 'party';
  if (inStorage) return 'storage';
  return null;
}

export function summarizeMissingShinyCounts(
  playableSpeciesIds: readonly string[],
  sets: DexCollectionSets,
): MissingShinySummary {
  let heldNonShiny = 0;
  let caughtNotHeld = 0;
  let uncaught = 0;

  for (const id of playableSpeciesIds) {
    const state = getMissingShinyHoldState(id, sets);
    if (state === 'held_non_shiny') heldNonShiny += 1;
    else if (state === 'caught_not_held') caughtNotHeld += 1;
    else if (state === 'uncaught') uncaught += 1;
  }

  return {
    totalMissing: heldNonShiny + caughtNotHeld + uncaught,
    heldNonShiny,
    caughtNotHeld,
    uncaught,
  };
}

export function filterDexEntries<T extends DexFilterableEntry>(
  entries: readonly T[],
  criteria: DexFilterCriteria,
  sets: DexCollectionSets,
): T[] {
  const q = criteria.query.trim().toLowerCase();

  return entries.filter((entry) => {
    if (criteria.typeFilter !== 'ALL' && !entry.types.includes(criteria.typeFilter)) {
      return false;
    }
    if (criteria.tierFilter !== 'all' && entry.metal !== criteria.tierFilter) {
      return false;
    }

    if (criteria.ownershipFilter === 'unowned') {
      const isOwned = entry.species ? sets.ownedSpeciesSet.has(entry.species.id) : false;
      if (isOwned) return false;
    } else if (criteria.ownershipFilter === 'shiny') {
      const isShinyOwned = entry.species ? sets.ownedShinySpeciesSet.has(entry.species.id) : false;
      if (!isShinyOwned) return false;
    } else if (criteria.ownershipFilter === 'unshiny') {
      if (!entry.species) return false;
      if (sets.ownedShinySpeciesSet.has(entry.species.id)) return false;
    }

    if (q) {
      const numStr = String(entry.dexId);
      const padStr = numStr.padStart(3, '0');
      if (
        !entry.name.toLowerCase().includes(q) &&
        !numStr.includes(q) &&
        !padStr.includes(q) &&
        !entry.archiveNote.toLowerCase().includes(q)
      ) {
        return false;
      }
    }

    return true;
  });
}

export interface DexDisplaySummary {
  standardTotal: number;
  ownedStandardCount: number;
  ownedLimitedCount: number;
  ownedTotalCount: number;
  visiblePlayableIds: readonly string[];
  missingShinySummary: MissingShinySummary;
  counterText: string;
}

/** 未拥有的活动限定物种对普通玩家隐藏，绝不拉高图鉴总分母或污染缺异色清单 */
export function isHiddenLimitedSpecies(
  speciesId: string,
  sets: DexCollectionSets,
  limitedSpeciesIds: ReadonlySet<string>,
): boolean {
  return limitedSpeciesIds.has(speciesId) && !sets.ownedSpeciesSet.has(speciesId);
}

/** 过滤掉玩家尚未拥有的限时活动限定条目 */
export function filterVisibleDexEntries<T extends DexFilterableEntry>(
  entries: readonly T[],
  sets: DexCollectionSets,
  limitedSpeciesIds: ReadonlySet<string>,
): T[] {
  if (limitedSpeciesIds.size === 0) return [...entries];
  return entries.filter((entry) => {
    if (!entry.species) return true;
    return !isHiddenLimitedSpecies(entry.species.id, sets, limitedSpeciesIds);
  });
}

/**
 * 计算图鉴分母与纪念收录摘要：
 * - 常规分母恒定为非限定可玩总数（206），绝不因限定活动宠变成 207；
 * - 未拥有活动限定宠时，缺五品异色清单也不计入该宠；
 * - 已拥有活动限定宠时，展示自然清晰的「X / 206 + N 限定」纪念统计。
 */
export function computeDexDisplaySummary(
  playableSpeciesIds: readonly string[],
  sets: DexCollectionSets,
  limitedSpeciesIds: ReadonlySet<string>,
): DexDisplaySummary {
  let standardTotal = 0;
  let ownedStandardCount = 0;
  let ownedLimitedCount = 0;
  const visiblePlayableIds: string[] = [];

  for (const id of playableSpeciesIds) {
    const isLimited = limitedSpeciesIds.has(id);
    const isOwned = sets.ownedSpeciesSet.has(id);
    if (isLimited) {
      if (isOwned) {
        ownedLimitedCount += 1;
        visiblePlayableIds.push(id);
      }
    } else {
      standardTotal += 1;
      if (isOwned) ownedStandardCount += 1;
      visiblePlayableIds.push(id);
    }
  }

  const ownedTotalCount = ownedStandardCount + ownedLimitedCount;
  const missingShinySummary = summarizeMissingShinyCounts(visiblePlayableIds, sets);
  const counterText =
    ownedLimitedCount > 0
      ? `${ownedStandardCount} / ${standardTotal} + ${ownedLimitedCount} 限定`
      : `${ownedStandardCount} / ${standardTotal} 可玩`;

  return {
    standardTotal,
    ownedStandardCount,
    ownedLimitedCount,
    ownedTotalCount,
    visiblePlayableIds,
    missingShinySummary,
    counterText,
  };
}

export function getMissingShinyHoldCopy(
  state: MissingShinyHoldState,
  heldLocation: HeldLocation = null,
): MissingShinyHoldCopy {
  if (state === 'held_non_shiny') {
    const locLabel =
      heldLocation === 'party'
        ? '随身队伍'
        : heldLocation === 'storage'
          ? '精灵仓库'
          : heldLocation === 'both'
            ? '队伍与仓库'
            : '背包或仓库';
    return {
      slotBadge: '在库',
      statusTag: '在库待升五品',
      detailHint: `在${locLabel}，用品质胶囊可升五品`,
    };
  }
  if (state === 'caught_not_held') {
    return {
      slotBadge: '未在库',
      statusTag: '图鉴已录（未在库）',
      detailHint: '已离队，需重新收服后再升五品',
    };
  }
  return {
    slotBadge: '未收服',
    statusTag: '尚未收服',
    detailHint: '未入图鉴，可按下方途径收服',
  };
}
