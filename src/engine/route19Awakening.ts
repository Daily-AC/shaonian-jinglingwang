import type { SaveSlot, SpeciesDef, SpriteInstance } from '../data/types.ts';
import { AWAKENINGS } from '../data/exp1Species.ts';
import { TOUR_BADGES, tourRank } from '../data/exp1World.ts';
import { getSpecies, PLAYABLE_SPECIES, SPECIES } from '../data/sprites.ts';
import { GYMS_24_ARCHIVE } from '../data/world.ts';
import {
  eligible,
  ROUTE19_AWAKENING_FRIENDSHIP,
  ROUTE19_AWAKENING_LEVEL,
} from './islandTour.ts';

export { ROUTE19_AWAKENING_FRIENDSHIP, ROUTE19_AWAKENING_LEVEL };

export interface Route19AwakeningInfo {
  readonly index: number;
  readonly gymOrder: number;
  readonly gymName: string;
  readonly badgeId: string;
  readonly badgeName: string;
  readonly baseSpeciesId: string;
  readonly baseName: string;
  readonly megaSpeciesId: string;
  readonly megaName: string;
  readonly alsoSupportsMegaCore: boolean;
}

export interface Route19PetGap {
  readonly uid: string;
  readonly level: number;
  readonly friendship: number;
  readonly levelGap: number;
  readonly friendshipGap: number;
  readonly meetsLevel: boolean;
  readonly meetsFriendship: boolean;
  readonly meetsGrowth: boolean;
}

export interface Route19PoolSummary {
  readonly count: number;
  readonly minLevelGap: number | null;
  readonly minFriendshipGap: number | null;
  readonly bestLevel: number | null;
  readonly bestFriendship: number | null;
  readonly anyMeetsGrowth: boolean;
  readonly bestReadyUid: string | null;
}

export type Route19AwakeningStatus =
  | 'ready'
  | 'already_awakened'
  | 'missing_badge'
  | 'in_storage'
  | 'missing_species'
  | 'missing_growth';

export interface Route19AwakeningEvaluation {
  readonly info: Route19AwakeningInfo;
  readonly status: Route19AwakeningStatus;
  readonly rank: number;
  readonly requiredRank: number;
  readonly badgeMet: boolean;
  readonly hasTargetBadgeDirectly: boolean;
  readonly missingBadgeCount: number;
  readonly nextBlockingBadgeName: string | null;
  readonly awakenedBitSet: boolean;
  readonly ownsMegaInParty: boolean;
  readonly ownsMegaInStorage: boolean;
  readonly hasAwakenedBefore: boolean;
  readonly partner: SpriteInstance | null;
  readonly partnerGap: Route19PetGap | null;
  readonly partyPool: Route19PoolSummary;
  readonly storagePool: Route19PoolSummary;
  readonly storageHasReadyCandidate: boolean;
  readonly storageHasCloserCandidate: boolean;
}

export interface Route19PokedexGuide {
  readonly role: 'base' | 'mega';
  readonly info: Route19AwakeningInfo;
  readonly badgeLabel: string;
  readonly text: string;
  readonly replaceBaseObtainTip: boolean;
}

export interface Route19PartyGuide {
  readonly role: 'base' | 'mega';
  readonly info: Route19AwakeningInfo;
  readonly tone: 'ready' | 'guide' | 'awakened';
  readonly badgeLabel: string;
  readonly text: string;
}

export const ROUTE19_AWAKENINGS: readonly Route19AwakeningInfo[] = AWAKENINGS.map(
  ([baseSpeciesId, megaSpeciesId], index) => {
    const gymOrder = index + 1;
    const archive = GYMS_24_ARCHIVE[index];
    const badgeId = TOUR_BADGES[index] ?? `badge_${gymOrder}`;
    const base = getSpecies(baseSpeciesId);
    const mega = getSpecies(megaSpeciesId);
    return {
      index,
      gymOrder,
      gymName: archive?.gymName ?? `第 ${gymOrder} 馆`,
      badgeId,
      badgeName: archive?.badgeName ?? `第 ${gymOrder} 馆勋章`,
      baseSpeciesId,
      baseName: base.name,
      megaSpeciesId,
      megaName: mega.name,
      alsoSupportsMegaCore: base.megaTo === megaSpeciesId,
    };
  },
);

const BY_BASE = new Map<string, Route19AwakeningInfo>(
  ROUTE19_AWAKENINGS.map((info) => [info.baseSpeciesId, info]),
);

const BY_MEGA = new Map<string, Route19AwakeningInfo>(
  ROUTE19_AWAKENINGS.map((info) => [info.megaSpeciesId, info]),
);

export function getRoute19AwakeningByIndex(index: number): Route19AwakeningInfo | null {
  if (!Number.isInteger(index) || index < 0 || index >= ROUTE19_AWAKENINGS.length) {
    return null;
  }
  return ROUTE19_AWAKENINGS[index] ?? null;
}

export function getRoute19AwakeningForBase(speciesId: string): Route19AwakeningInfo | null {
  return BY_BASE.get(speciesId) ?? null;
}

export function getRoute19AwakeningForMega(speciesId: string): Route19AwakeningInfo | null {
  return BY_MEGA.get(speciesId) ?? null;
}

export function getRoute19AwakeningForSpecies(
  speciesId: string,
): { role: 'base' | 'mega'; info: Route19AwakeningInfo } | null {
  const asBase = BY_BASE.get(speciesId);
  if (asBase) return { role: 'base', info: asBase };
  const asMega = BY_MEGA.get(speciesId);
  if (asMega) return { role: 'mega', info: asMega };
  return null;
}

function normalizeWholeStat(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

export function computeRoute19PetGap(
  pet: Pick<SpriteInstance, 'uid' | 'level' | 'friendship'>,
): Route19PetGap {
  const level = normalizeWholeStat(pet.level);
  const friendship = normalizeWholeStat(pet.friendship ?? 0);
  const levelGap = Math.max(0, ROUTE19_AWAKENING_LEVEL - level);
  const friendshipGap = Math.max(0, ROUTE19_AWAKENING_FRIENDSHIP - friendship);
  const meetsLevel = level >= ROUTE19_AWAKENING_LEVEL;
  const meetsFriendship = friendship >= ROUTE19_AWAKENING_FRIENDSHIP;
  return {
    uid: pet.uid,
    level,
    friendship,
    levelGap,
    friendshipGap,
    meetsLevel,
    meetsFriendship,
    meetsGrowth: meetsLevel || meetsFriendship,
  };
}

export function summarizeRoute19Candidates(
  pets: readonly SpriteInstance[],
  baseSpeciesId: string,
): Route19PoolSummary {
  const matches = pets.filter((p) => p.speciesId === baseSpeciesId);
  if (matches.length === 0) {
    return {
      count: 0,
      minLevelGap: null,
      minFriendshipGap: null,
      bestLevel: null,
      bestFriendship: null,
      anyMeetsGrowth: false,
      bestReadyUid: null,
    };
  }
  let minLevelGap = ROUTE19_AWAKENING_LEVEL;
  let minFriendshipGap = ROUTE19_AWAKENING_FRIENDSHIP;
  let bestLevel = 0;
  let bestFriendship = 0;
  let bestReadyUid: string | null = null;

  for (const pet of matches) {
    const gap = computeRoute19PetGap(pet);
    if (gap.levelGap < minLevelGap) minLevelGap = gap.levelGap;
    if (gap.friendshipGap < minFriendshipGap) minFriendshipGap = gap.friendshipGap;
    if (gap.level > bestLevel) bestLevel = gap.level;
    if (gap.friendship > bestFriendship) bestFriendship = gap.friendship;
    if (gap.meetsGrowth && bestReadyUid === null) {
      bestReadyUid = pet.uid;
    }
  }

  return {
    count: matches.length,
    minLevelGap,
    minFriendshipGap,
    bestLevel,
    bestFriendship,
    anyMeetsGrowth: bestReadyUid !== null,
    bestReadyUid,
  };
}

export function evaluateRoute19Awakening(
  save: SaveSlot,
  rawIndex: number,
): Route19AwakeningEvaluation {
  const count = ROUTE19_AWAKENINGS.length;
  const index = ((Math.trunc(rawIndex) % count) + count) % count;
  const info = ROUTE19_AWAKENINGS[index]!;
  const badges = Array.isArray(save.badges) ? save.badges : [];
  const party = Array.isArray(save.party) ? save.party : [];
  const storage = Array.isArray(save.storage) ? save.storage : [];

  const rank = tourRank(badges);
  const requiredRank = index + 1;
  const badgeMet = rank > index;
  const hasTargetBadgeDirectly = badges.includes(info.badgeId);
  const missingBadgeCount = Math.max(0, requiredRank - rank);
  const nextBlockingBadgeName = badgeMet
    ? null
    : (GYMS_24_ARCHIVE[rank]?.badgeName ?? info.badgeName);

  const awakenedMask = save.v4?.island?.awakened ?? 0;
  const awakenedBitSet = (awakenedMask & (1 << index)) !== 0;
  const ownsMegaInParty = party.some((p) => p.speciesId === info.megaSpeciesId);
  const ownsMegaInStorage = storage.some((p) => p.speciesId === info.megaSpeciesId);
  const hasAwakenedBefore =
    awakenedBitSet || (badgeMet && (ownsMegaInParty || ownsMegaInStorage));

  // Co-sourced 1:1 with islandTour.eligible() so UI readiness can never disagree with action unlock.
  const partner = party.find((p) => eligible(save, p.uid) === index) ?? null;
  const partnerGap = partner ? computeRoute19PetGap(partner) : null;

  const partyPool = summarizeRoute19Candidates(party, info.baseSpeciesId);
  const storagePool = summarizeRoute19Candidates(storage, info.baseSpeciesId);

  const storageHasReadyCandidate = storagePool.anyMeetsGrowth;
  const storageHasCloserCandidate =
    storagePool.count > 0 &&
    partyPool.count > 0 &&
    (storagePool.anyMeetsGrowth ||
      (storagePool.minLevelGap !== null &&
        partyPool.minLevelGap !== null &&
        storagePool.minLevelGap < partyPool.minLevelGap) ||
      (storagePool.minFriendshipGap !== null &&
        partyPool.minFriendshipGap !== null &&
        storagePool.minFriendshipGap < partyPool.minFriendshipGap));

  let status: Route19AwakeningStatus;
  if (partner !== null) {
    status = 'ready';
  } else if (partyPool.count === 0 && hasAwakenedBefore) {
    status = 'already_awakened';
  } else if (!badgeMet) {
    status = 'missing_badge';
  } else if (partyPool.count === 0 && storagePool.count > 0) {
    status = 'in_storage';
  } else if (partyPool.count === 0) {
    status = 'missing_species';
  } else {
    status = 'missing_growth';
  }

  return {
    info,
    status,
    rank,
    requiredRank,
    badgeMet,
    hasTargetBadgeDirectly,
    missingBadgeCount,
    nextBlockingBadgeName,
    awakenedBitSet,
    ownsMegaInParty,
    ownsMegaInStorage,
    hasAwakenedBefore,
    partner,
    partnerGap,
    partyPool,
    storagePool,
    storageHasReadyCandidate,
    storageHasCloserCandidate,
  };
}

export function pickInitialRoute19AwakeningIndex(save: SaveSlot): number {
  const party = Array.isArray(save.party) ? save.party : [];
  let bestEligible = -1;
  for (const p of party) {
    const idx = eligible(save, p.uid);
    if (idx > bestEligible) bestEligible = idx;
  }
  if (bestEligible >= 0) return bestEligible;

  for (const p of party) {
    const baseInfo = getRoute19AwakeningForBase(p.speciesId);
    if (baseInfo) return baseInfo.index;
  }
  for (const p of party) {
    const megaInfo = getRoute19AwakeningForMega(p.speciesId);
    if (megaInfo) return megaInfo.index;
  }
  return 0;
}

export function formatRoute19ConditionShort(info: Route19AwakeningInfo): string {
  return `第 ${info.gymOrder} 馆${info.badgeName} + Lv.${ROUTE19_AWAKENING_LEVEL} 或亲密≥${ROUTE19_AWAKENING_FRIENDSHIP}`;
}

export function formatRoute19PetMetReason(gap: Route19PetGap): string {
  if (gap.meetsLevel && gap.meetsFriendship) {
    return `Lv.${gap.level} · 亲密 ${gap.friendship}`;
  }
  if (gap.meetsLevel) {
    return `Lv.${gap.level} 满级`;
  }
  return `亲密 ${gap.friendship}/${ROUTE19_AWAKENING_FRIENDSHIP}`;
}

export function formatRoute19PokedexGuide(speciesId: string): Route19PokedexGuide | null {
  const found = getRoute19AwakeningForSpecies(speciesId);
  if (!found) return null;
  const { role, info } = found;
  const cond = formatRoute19ConditionShort(info);

  if (role === 'base') {
    return {
      role,
      info,
      badgeLabel: '19号公路 · 免费觉醒',
      text: `找张博士免费觉醒为${info.megaName}（无需晶核）：需${cond}。`,
      replaceBaseObtainTip: false,
    };
  }

  const rawTip = getSpecies(speciesId).obtainTip;
  const replaceBaseObtainTip =
    !info.alsoSupportsMegaCore && rawTip.includes('19号公路') && rawTip.includes('张博士');
  return {
    role,
    info,
    badgeLabel: '19号公路 · 免费觉醒',
    text: `携带${info.baseName}找张博士免费觉醒（无需晶核）：需${cond}。`,
    replaceBaseObtainTip,
  };
}

export function formatRoute19PartyGuide(
  save: Pick<SaveSlot, 'badges'>,
  pet: SpriteInstance,
): Route19PartyGuide | null {
  const found = getRoute19AwakeningForSpecies(pet.speciesId);
  if (!found) return null;
  const { role, info } = found;
  const badges = Array.isArray(save.badges) ? save.badges : [];

  if (role === 'mega') {
    return {
      role,
      info,
      tone: 'awakened',
      badgeLabel: '19号公路觉醒',
      text: `由${info.baseName}在 19 号公路找张博士免费觉醒（${formatRoute19ConditionShort(info)}，无需晶核）。`,
    };
  }

  const rank = tourRank(badges);
  const badgeMet = rank > info.index;
  const gap = computeRoute19PetGap(pet);

  if (badgeMet && gap.meetsGrowth) {
    return {
      role,
      info,
      tone: 'ready',
      badgeLabel: '可免费觉醒',
      text: `19号公路找张博士免费觉醒 → ${info.megaName}（无需晶核${info.alsoSupportsMegaCore ? '，也可用晶核' : ''}）`,
    };
  }

  if (!badgeMet) {
    const partnerNote = gap.meetsGrowth
      ? '伙伴已达标'
      : `差 ${gap.levelGap} 级达 Lv.${ROUTE19_AWAKENING_LEVEL} 或亲密差 ${gap.friendshipGap} 级`;
    return {
      role,
      info,
      tone: 'guide',
      badgeLabel: '19号公路觉醒',
      text: `找张博士免费觉醒 → ${info.megaName}（无需晶核）：缺第 ${info.gymOrder} 馆${info.badgeName}，${partnerNote}`,
    };
  }

  return {
    role,
    info,
    tone: 'guide',
    badgeLabel: '19号公路觉醒',
    text: `找张博士免费觉醒 → ${info.megaName}（无需晶核）：还差 ${gap.levelGap} 级达 Lv.${ROUTE19_AWAKENING_LEVEL}，或亲密差 ${gap.friendshipGap} 级`,
  };
}

export function formatRoute19StorageHint(
  save: Pick<SaveSlot, 'badges'>,
  pet: SpriteInstance,
  zone: 'party' | 'storage',
): string | null {
  const info = getRoute19AwakeningForBase(pet.speciesId);
  if (!info) return null;
  const badges = Array.isArray(save.badges) ? save.badges : [];
  const badgeMet = tourRank(badges) > info.index;
  const gap = computeRoute19PetGap(pet);

  if (zone === 'storage') {
    if (badgeMet && gap.meetsGrowth) {
      return `19号公路免费觉醒 → ${info.megaName}（已达标，取出入队即可，无需晶核）`;
    }
    if (!badgeMet) {
      return `19号公路免费觉醒 → ${info.megaName}（缺第 ${info.gymOrder} 馆${info.badgeName}，无需晶核）`;
    }
    return `19号公路免费觉醒 → ${info.megaName}（需入队；差 ${gap.levelGap} 级或亲密差 ${gap.friendshipGap} 级，无需晶核）`;
  }

  if (badgeMet && gap.meetsGrowth) {
    return `19号公路免费觉醒 → ${info.megaName}（条件已齐，无需晶核）`;
  }
  if (!badgeMet) {
    return `19号公路免费觉醒 → ${info.megaName}（缺第 ${info.gymOrder} 馆${info.badgeName}，无需晶核）`;
  }
  return `19号公路免费觉醒 → ${info.megaName}（差 ${gap.levelGap} 级或亲密差 ${gap.friendshipGap} 级，无需晶核）`;
}

// Build ordered evolution + Route-19 awakening chain for PokedexV2 without mutating SpeciesDef.baseStageId.
const EVO_GRAPH: {
  readonly childrenOf: ReadonlyMap<string, readonly string[]>;
  readonly parentsOf: ReadonlyMap<string, readonly string[]>;
} = (() => {
  const children = new Map<string, string[]>();
  const parents = new Map<string, string[]>();
  const link = (from: string, to?: string) => {
    if (!to || from === to || !SPECIES[from] || !SPECIES[to]) return;
    const cList = children.get(from) ?? [];
    if (!cList.includes(to)) cList.push(to);
    children.set(from, cList);
    const pList = parents.get(to) ?? [];
    if (!pList.includes(from)) pList.push(from);
    parents.set(to, pList);
  };
  for (const s of PLAYABLE_SPECIES) {
    link(s.id, s.evolvesTo);
    link(s.id, s.megaTo);
  }
  for (const [base, mega] of AWAKENINGS) {
    link(base, mega);
  }
  return { childrenOf: children, parentsOf: parents };
})();

export function buildSpeciesEvoChain(sp: SpeciesDef): SpeciesDef[] {
  const hasEdge =
    (EVO_GRAPH.childrenOf.get(sp.id)?.length ?? 0) > 0 ||
    (EVO_GRAPH.parentsOf.get(sp.id)?.length ?? 0) > 0;

  if (!hasEdge) {
    const group = PLAYABLE_SPECIES.filter((s) => s.baseStageId === sp.baseStageId);
    return group.length > 1 ? group : [sp];
  }

  // Collect connected component & roots (ancestors with no incoming edges)
  const component = new Set<string>();
  const stack = [sp.id];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (component.has(cur)) continue;
    component.add(cur);
    for (const p of EVO_GRAPH.parentsOf.get(cur) ?? []) stack.push(p);
    for (const c of EVO_GRAPH.childrenOf.get(cur) ?? []) stack.push(c);
  }

  const roots = [...component].filter((id) => (EVO_GRAPH.parentsOf.get(id)?.length ?? 0) === 0);
  if (roots.length === 0) roots.push(sp.baseStageId && component.has(sp.baseStageId) ? sp.baseStageId : sp.id);

  const out: SpeciesDef[] = [];
  const visited = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const def = SPECIES[cur];
    if (def) out.push(def);
    for (const child of EVO_GRAPH.childrenOf.get(cur) ?? []) {
      if (!visited.has(child)) queue.push(child);
    }
  }
  for (const id of component) {
    if (!visited.has(id) && SPECIES[id]) out.push(SPECIES[id]!);
  }
  return out;
}
