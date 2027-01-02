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

export interface Route19MissingBadge {
  readonly index: number;
  readonly gymOrder: number;
  readonly badgeId: string;
  readonly badgeName: string;
}

export interface Route19BadgeProgress {
  readonly rank: number;
  readonly requiredRank: number;
  readonly ownedInRequiredCount: number;
  readonly badgeMet: boolean;
  readonly hasTargetBadgeDirectly: boolean;
  readonly missingBadges: readonly Route19MissingBadge[];
  readonly missingPredecessorBadges: readonly Route19MissingBadge[];
  readonly missingBadgeCount: number;
  readonly nextBlockingBadge: Route19MissingBadge | null;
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
  readonly badgeProgress: Route19BadgeProgress;
  readonly rank: number;
  readonly requiredRank: number;
  readonly ownedInRequiredCount: number;
  readonly badgeMet: boolean;
  readonly hasTargetBadgeDirectly: boolean;
  readonly missingBadgeCount: number;
  readonly missingBadges: readonly Route19MissingBadge[];
  readonly missingPredecessorBadges: readonly Route19MissingBadge[];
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

export interface Route19StorageGuide {
  readonly info: Route19AwakeningInfo;
  readonly headline: string;
  readonly detail: string;
  readonly text: string;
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

export function summarizeRoute19Badges(
  badges: readonly string[],
  info: Route19AwakeningInfo,
): Route19BadgeProgress {
  const requiredRank = info.index + 1;
  const rank = tourRank(badges);
  const badgeMet = rank > info.index;
  const hasTargetBadgeDirectly = badges.includes(info.badgeId);
  const missingBadges: Route19MissingBadge[] = [];
  const missingPredecessorBadges: Route19MissingBadge[] = [];
  let ownedInRequiredCount = 0;

  for (let i = 0; i < requiredRank; i++) {
    const target = ROUTE19_AWAKENINGS[i]!;
    if (badges.includes(target.badgeId)) {
      ownedInRequiredCount += 1;
    } else {
      const entry: Route19MissingBadge = {
        index: i,
        gymOrder: target.gymOrder,
        badgeId: target.badgeId,
        badgeName: target.badgeName,
      };
      missingBadges.push(entry);
      if (i < info.index) {
        missingPredecessorBadges.push(entry);
      }
    }
  }

  return {
    rank,
    requiredRank,
    ownedInRequiredCount,
    badgeMet,
    hasTargetBadgeDirectly,
    missingBadges,
    missingPredecessorBadges,
    missingBadgeCount: missingBadges.length,
    nextBlockingBadge: missingBadges[0] ?? null,
  };
}

export function formatRoute19MissingBadgeSummary(
  badgeProgress: Route19BadgeProgress,
  info: Route19AwakeningInfo,
  style: 'lab' | 'party' | 'storage',
): string {
  const { requiredRank, ownedInRequiredCount, hasTargetBadgeDirectly, missingPredecessorBadges } =
    badgeProgress;
  const predCount = missingPredecessorBadges.length;
  const firstPred = missingPredecessorBadges[0];

  if (hasTargetBadgeDirectly && firstPred) {
    if (predCount === 1) {
      if (style === 'lab') {
        return `已获「${info.badgeName}」，缺前置第 ${firstPred.gymOrder} 馆「${firstPred.badgeName}」（前 ${requiredRank} 馆已集齐 ${ownedInRequiredCount}/${requiredRank}）`;
      }
      if (style === 'party') {
        return `缺前置第 ${firstPred.gymOrder} 馆${firstPred.badgeName}`;
      }
      return `缺前置第${firstPred.gymOrder}馆${firstPred.badgeName}`;
    }
    if (style === 'lab') {
      return `已获「${info.badgeName}」，缺前置 ${predCount} 馆（首缺第 ${firstPred.gymOrder} 馆「${firstPred.badgeName}」，前 ${requiredRank} 馆 ${ownedInRequiredCount}/${requiredRank}）`;
    }
    if (style === 'party') {
      return `缺前置 ${predCount} 馆（首缺第 ${firstPred.gymOrder} 馆${firstPred.badgeName}）`;
    }
    return `缺前置${predCount}馆·先补${firstPred.badgeName}`;
  }

  if (predCount === 0 || !firstPred) {
    if (style === 'lab') {
      return `缺少第 ${info.gymOrder} 馆「${info.badgeName}」（前 ${requiredRank} 馆已集齐 ${ownedInRequiredCount}/${requiredRank}）`;
    }
    if (style === 'party') {
      return `缺第 ${info.gymOrder} 馆${info.badgeName}`;
    }
    return `缺第${info.gymOrder}馆${info.badgeName}`;
  }

  if (predCount === 1) {
    if (style === 'lab') {
      return `缺少第 ${info.gymOrder} 馆「${info.badgeName}」及前置第 ${firstPred.gymOrder} 馆「${firstPred.badgeName}」（前 ${requiredRank} 馆 ${ownedInRequiredCount}/${requiredRank}）`;
    }
    if (style === 'party') {
      return `缺第 ${firstPred.gymOrder} 馆${firstPred.badgeName}与第 ${info.gymOrder} 馆${info.badgeName}`;
    }
    return `缺${firstPred.badgeName}与${info.badgeName}`;
  }

  if (style === 'lab') {
    return `缺少第 ${info.gymOrder} 馆「${info.badgeName}」及前置 ${predCount} 馆（首缺第 ${firstPred.gymOrder} 馆「${firstPred.badgeName}」，前 ${requiredRank} 馆 ${ownedInRequiredCount}/${requiredRank}）`;
  }
  if (style === 'party') {
    return `缺第 ${info.gymOrder} 馆${info.badgeName}及前置 ${predCount} 馆（首缺第 ${firstPred.gymOrder} 馆${firstPred.badgeName}）`;
  }
  return `缺${info.badgeName}及前置${predCount}馆`;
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

  const badgeProgress = summarizeRoute19Badges(badges, info);
  const {
    rank,
    requiredRank,
    ownedInRequiredCount,
    badgeMet,
    hasTargetBadgeDirectly,
    missingBadges,
    missingPredecessorBadges,
    missingBadgeCount,
    nextBlockingBadge,
  } = badgeProgress;
  const nextBlockingBadgeName = nextBlockingBadge?.badgeName ?? null;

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
    badgeProgress,
    rank,
    requiredRank,
    ownedInRequiredCount,
    badgeMet,
    hasTargetBadgeDirectly,
    missingBadgeCount,
    missingBadges,
    missingPredecessorBadges,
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
  const coreTag = info.alsoSupportsMegaCore ? '无需晶核，也可用晶核' : '无需晶核';

  if (role === 'mega') {
    return {
      role,
      info,
      tone: 'awakened',
      badgeLabel: '19号公路觉醒',
      text: `由${info.baseName}找张博士免费觉醒（${formatRoute19ConditionShort(info)}，无需晶核）。`,
    };
  }

  const badgeProgress = summarizeRoute19Badges(badges, info);
  const gap = computeRoute19PetGap(pet);

  if (badgeProgress.badgeMet && gap.meetsGrowth) {
    return {
      role,
      info,
      tone: 'ready',
      badgeLabel: '可免费觉醒',
      text: `19号公路找张博士 → ${info.megaName}（${coreTag}）`,
    };
  }

  if (!badgeProgress.badgeMet) {
    const missingBadgeText = formatRoute19MissingBadgeSummary(badgeProgress, info, 'party');
    const partnerNote = gap.meetsGrowth
      ? '伙伴已达标'
      : `差 ${gap.levelGap} 级或亲密差 ${gap.friendshipGap} 级`;
    return {
      role,
      info,
      tone: 'guide',
      badgeLabel: '19号公路觉醒',
      text: `找张博士免费觉醒 → ${info.megaName}（${coreTag}）：${missingBadgeText}，${partnerNote}`,
    };
  }

  return {
    role,
    info,
    tone: 'guide',
    badgeLabel: '19号公路觉醒',
    text: `找张博士免费觉醒 → ${info.megaName}（${coreTag}）：还差 ${gap.levelGap} 级达 Lv.${ROUTE19_AWAKENING_LEVEL}，或亲密差 ${gap.friendshipGap} 级`,
  };
}

export function formatRoute19StorageGuide(
  save: Pick<SaveSlot, 'badges'>,
  pet: SpriteInstance,
  zone: 'party' | 'storage',
): Route19StorageGuide | null {
  const info = getRoute19AwakeningForBase(pet.speciesId);
  if (!info) return null;
  const badges = Array.isArray(save.badges) ? save.badges : [];
  const badgeProgress = summarizeRoute19Badges(badges, info);
  const gap = computeRoute19PetGap(pet);
  const headline = `19号公路免费觉醒 → ${info.megaName}`;

  let detail: string;
  if (!badgeProgress.badgeMet) {
    detail = `${formatRoute19MissingBadgeSummary(badgeProgress, info, 'storage')}（无需晶核）`;
  } else if (gap.meetsGrowth) {
    detail =
      zone === 'storage' ? '已达标，取出入队即可（无需晶核）' : '条件已齐，无需晶核';
  } else {
    detail =
      zone === 'storage'
        ? `需入队·差${gap.levelGap}级或亲密差${gap.friendshipGap}级·无需晶核`
        : `差${gap.levelGap}级或亲密差${gap.friendshipGap}级（无需晶核）`;
  }

  return {
    info,
    headline,
    detail,
    text: `${headline}（${detail}）`,
  };
}

export function formatRoute19StorageHint(
  save: Pick<SaveSlot, 'badges'>,
  pet: SpriteInstance,
  zone: 'party' | 'storage',
): string | null {
  return formatRoute19StorageGuide(save, pet, zone)?.text ?? null;
}

// Ordered evolution + Route 19 awakening chains for the 12 gym-ace families ONLY.
// Non-Route-19 species intentionally stay on the exact baseline algorithm so shared megaTo hubs
// (e.g. yagusi -> zhenyagusi <- zhenyaqi) never cross-merge separate lineages.
const ROUTE19_EVO_CHAINS: ReadonlyMap<string, readonly SpeciesDef[]> = (() => {
  const evoParents = new Map<string, string[]>();
  for (const s of PLAYABLE_SPECIES) {
    if (s.evolvesTo && SPECIES[s.evolvesTo]) {
      const list = evoParents.get(s.evolvesTo) ?? [];
      if (!list.includes(s.id)) list.push(s.id);
      evoParents.set(s.evolvesTo, list);
    }
  }

  const byId = new Map<string, readonly SpeciesDef[]>();
  for (const [baseId, megaId] of AWAKENINGS) {
    const chainIds: string[] = [];
    const seen = new Set<string>();

    const collectPre = (id: string) => {
      if (seen.has(id)) return;
      for (const parentId of evoParents.get(id) ?? []) {
        collectPre(parentId);
      }
      if (!seen.has(id) && SPECIES[id]) {
        seen.add(id);
        chainIds.push(id);
      }
    };
    collectPre(baseId);

    const walkDown = (id: string) => {
      const def = SPECIES[id];
      if (!def) return;
      if (def.evolvesTo && SPECIES[def.evolvesTo] && !seen.has(def.evolvesTo)) {
        seen.add(def.evolvesTo);
        chainIds.push(def.evolvesTo);
        walkDown(def.evolvesTo);
      }
      if (def.megaTo && SPECIES[def.megaTo] && !seen.has(def.megaTo)) {
        seen.add(def.megaTo);
        chainIds.push(def.megaTo);
        walkDown(def.megaTo);
      }
    };
    walkDown(baseId);

    if (!seen.has(megaId) && SPECIES[megaId]) {
      seen.add(megaId);
      chainIds.push(megaId);
    }

    const defs = chainIds.map((id) => SPECIES[id]!);
    for (const id of chainIds) {
      byId.set(id, defs);
    }
  }

  return byId;
})();

export function buildSpeciesEvoChain(sp: SpeciesDef): SpeciesDef[] {
  const route19Chain = ROUTE19_EVO_CHAINS.get(sp.id);
  if (route19Chain) return [...route19Chain];

  const group = PLAYABLE_SPECIES.filter((s) => s.baseStageId === sp.baseStageId);
  if (group.length <= 1) return [sp];
  const out: SpeciesDef[] = [];
  const seen = new Set<string>();
  const walk = (node: SpeciesDef | undefined) => {
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    out.push(node);
    if (node.evolvesTo && SPECIES[node.evolvesTo]) walk(SPECIES[node.evolvesTo]);
    if (node.megaTo && SPECIES[node.megaTo]) walk(SPECIES[node.megaTo]);
  };
  walk(SPECIES[sp.baseStageId] ?? group[0]);
  for (const r of group) if (!seen.has(r.id)) out.push(r);
  return out;
}
