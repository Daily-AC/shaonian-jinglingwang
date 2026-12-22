import type { SpriteInstance, Stats } from '../../src/data/types.ts';
import type {
  PvpBotDifficulty,
  PvpFairBuildEntry,
  PvpMode,
  TownMirrorSparRule,
} from '../../shared/protocol.ts';
import { PVP_MAX_EV_SINGLE, PVP_MAX_EV_TOTAL } from '../../shared/protocol.ts';
import { selectBotDifficultyForRating } from './aiPolicy.ts';
import {
  ALL_SPECIES,
  MAX_LEVEL,
  NATURES,
  SKILLS,
  SPECIES,
  calcCrownGrade,
  calcStats,
  getSkill,
  getSpecies,
} from './engineBridge.ts';
import {
  buildDefaultFairTeam,
  getLegalSkillPool,
  validateFairBuilds,
  validateRoster,
} from './roster.ts';
import type { PvpStore } from './store.ts';

export const FALLBACK_BOT_NICKNAME = '【镜像AI】联盟守门员';

export interface MirrorBotRosterResult {
  party: SpriteInstance[];
  nickname: string;
  botSourceNickname?: string;
  difficulty: PvpBotDifficulty;
}

/**
 * Curated fallback species trios (verified against `SPECIES` at runtime) used only when
 * no real player team is available in `pvp_fair_teams` / `saves`.
 */
const CURATED_SPECIES_TRIOS: ReadonlyArray<readonly string[]> = [
  ['caojingshou', 'yanjingtu', 'shuijingxiong'],
  ['caojingshou', 'shuijingxiong', 'huobaotu'],
  ['yanjingtu', 'feifeitouling', 'shuijingxiong'],
  ['huobaotu', 'youyalu', 'caojingshou'],
];

function pickSmartMovesForSpecies(speciesId: string, level: number): string[] {
  const pool = getLegalSkillPool(speciesId, level);
  if (pool.length <= 4) return pool;
  const sp = getSpecies(speciesId);
  const preferPhys = sp.baseStats.atk >= sp.baseStats.spatk;

  // Score moves to pick a strong, diverse 4-move kit (STAB + coverage + optional utility)
  const scored = pool.map((id) => {
    const sk = getSkill(id);
    let score: number;
    if (sk.category === '变化') {
      if (sk.healRatio) score = 78;
      else if (sk.shield) score = 72;
      else if (sk.statChanges?.some((c) => c.target === 'self' && c.stages > 0)) score = 74;
      else if (sk.status && sk.status.target !== 'self') score = 68;
      else score = 20;
    } else {
      const stab = sp.types.includes(sk.type) ? 1.45 : 1.0;
      const catMatch =
        (preferPhys && sk.category === '物理') || (!preferPhys && sk.category === '特殊')
          ? 1.2
          : 0.82;
      const acc = sk.accuracy >= 999 ? 1 : sk.accuracy / 100;
      score = (sk.power || 50) * stab * catMatch * acc;
      if ((sk.priority ?? 0) > 0) score += 16;
    }
    return { id, sk, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const chosen: string[] = [];
  const usedTypes = new Set<string>();
  let statusCount = 0;

  for (const item of scored) {
    if (chosen.length >= 4) break;
    if (item.sk.category === '变化') {
      if (statusCount >= 1) continue;
      statusCount += 1;
      chosen.push(item.id);
      continue;
    }
    // Encourage type diversity after picking best STAB move
    if (usedTypes.has(item.sk.type) && chosen.length >= 2) continue;
    usedTypes.add(item.sk.type);
    chosen.push(item.id);
  }

  for (const item of scored) {
    if (chosen.length >= 4) break;
    if (!chosen.includes(item.id)) {
      chosen.push(item.id);
    }
  }

  return chosen.length > 0 ? chosen : pool.slice(-4);
}

function buildCuratedFairEntries(rng: () => number): PvpFairBuildEntry[] {
  const validTrios = CURATED_SPECIES_TRIOS.filter((trio) => trio.every((id) => Boolean(SPECIES[id])));
  const chosenIds =
    validTrios.length > 0
      ? validTrios[Math.floor(rng() * validTrios.length)]!
      : ALL_SPECIES.slice(0, 3).map((s) => s.id);

  const entries: PvpFairBuildEntry[] = [];
  for (const speciesId of chosenIds) {
    const sp = getSpecies(speciesId);
    const isPhys = sp.baseStats.atk >= sp.baseStats.spatk;
    const nature = NATURES[sp.recommendedNature] ? sp.recommendedNature : isPhys ? '固执' : '谨慎';
    const skillIds = pickSmartMovesForSpecies(speciesId, MAX_LEVEL).filter((id) => Boolean(SKILLS[id]));
    if (skillIds.length === 0) continue;
    entries.push({
      speciesId,
      gender: 'M',
      nature,
      evs: isPhys
        ? { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 }
        : { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
      skillIds,
      isShiny: false,
    });
  }

  return entries.length > 0 ? entries : buildDefaultFairTeam();
}

function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function formatMirrorNickname(sourceNickname: string): string {
  const clean = sourceNickname.trim().slice(0, 12);
  if (!clean) return FALLBACK_BOT_NICKNAME;
  return `【镜像AI】复制自 ${clean} 的阵容`;
}

function partyLevelStats(party: readonly SpriteInstance[]): {
  avgLevel: number;
  maxLevel: number;
  size: number;
} {
  if (party.length === 0) return { avgLevel: 20, maxLevel: 20, size: 1 };
  let sum = 0;
  let maxLv = 1;
  for (const p of party) {
    sum += p.level;
    if (p.level > maxLv) maxLv = p.level;
  }
  return {
    avgLevel: Math.round(sum / party.length),
    maxLevel: maxLv,
    size: party.length,
  };
}

function buildScaledCasualPet(
  speciesId: string,
  targetLevel: number,
  slotIndex: number,
  rng: () => number,
): SpriteInstance {
  const sp = getSpecies(speciesId);
  const level = Math.max(1, Math.min(MAX_LEVEL, Math.round(targetLevel)));
  const isPhys = sp.baseStats.atk >= sp.baseStats.spatk;
  const nature = NATURES[sp.recommendedNature] ? sp.recommendedNature : isPhys ? '固执' : '谨慎';

  // Smoothly scale IVs/EVs with level band so low-level casual fights feel fair and authentic
  const baseIv = Math.max(12, Math.min(28, Math.round(12 + (level / 100) * 16)));
  const ivs: Stats = {
    hp: baseIv,
    atk: baseIv,
    def: baseIv,
    spatk: baseIv,
    spdef: baseIv,
    spd: baseIv,
  };
  const evPerStat = Math.max(0, Math.min(200, Math.floor((level / 100) * 180)));
  const evs: Stats = isPhys
    ? { hp: 0, atk: evPerStat, def: 0, spatk: 0, spdef: 0, spd: evPerStat }
    : { hp: 0, atk: 0, def: 0, spatk: evPerStat, spdef: 0, spd: evPerStat };

  const skillIds = pickSmartMovesForSpecies(speciesId, level);
  const skillPps: Record<string, number> = {};
  for (const sid of skillIds) {
    skillPps[sid] = getSkill(sid).pp;
  }

  const pet: SpriteInstance = {
    uid: `bot_casual_${slotIndex}_${speciesId}_${Math.floor(rng() * 10000)}`,
    speciesId: sp.id,
    level,
    exp: 0,
    gender: rng() < 0.5 ? 'M' : 'F',
    hp: 1,
    ivs,
    evs,
    nature,
    crownGrade: calcCrownGrade(ivs),
    isShiny: false,
    skillIds,
    skillPps,
    learnedSkillIds: [...skillIds],
    charms: [null, null, null, null, null, null],
  };
  pet.hp = calcStats(pet).hp;
  return pet;
}

/**
 * Generate a 100% legal, explicitly labeled mirror-AI roster for either `ranked_fair` or `casual_free`.
 *
 * - `ranked_fair`: prefers cloning a recent real player's `pvp_fair_teams` build (never self),
 *   falling back to curated Lv.100 templates (`【镜像AI】联盟守门员`).
 * - `casual_free`: matches the human player's average level band (`±12` levels, never Lv.25 vs Lv.100),
 *   using real offline player saves when in-band, or mirroring species scaled cleanly to the player's level.
 */
export function generateMirrorBotRoster(params: {
  mode: PvpMode;
  humanUserId: number;
  humanRating: number;
  humanParty: readonly SpriteInstance[];
  store: PvpStore | null;
  rng: () => number;
}): MirrorBotRosterResult {
  const { mode, humanUserId, humanRating, humanParty, store, rng } = params;
  const difficulty = selectBotDifficultyForRating(humanRating);

  if (mode === 'ranked_fair') {
    if (store) {
      const samples = shuffleWithRng(store.sampleFairTeamSnapshots(humanUserId, 20), rng);
      for (const sample of samples) {
        const check = validateFairBuilds(sample.builds);
        if (check.ok && check.normalizedParty.length > 0) {
          return {
            party: check.normalizedParty,
            nickname: formatMirrorNickname(sample.nickname),
            botSourceNickname: sample.nickname,
            difficulty,
          };
        }
      }
    }

    const fallbackEntries = buildCuratedFairEntries(rng);
    const validated = validateFairBuilds(fallbackEntries);
    if (validated.ok) {
      return {
        party: validated.normalizedParty,
        nickname: FALLBACK_BOT_NICKNAME,
        difficulty,
      };
    }

    const defaultCheck = validateFairBuilds(buildDefaultFairTeam());
    return {
      party: defaultCheck.ok ? defaultCheck.normalizedParty : [...humanParty],
      nickname: FALLBACK_BOT_NICKNAME,
      difficulty,
    };
  }

  // casual_free: enforce level-band parity to prevent Lv.25 vs Lv.100 mismatches
  const humanStats = partyLevelStats(humanParty);
  const maxAllowedPartySize = Math.max(1, Math.min(6, humanStats.size));

  if (store) {
    const saveSamples = shuffleWithRng(store.sampleCasualSaveParties(humanUserId, 24), rng);

    // Pass 1: find an offline real player's party naturally within ±12 average levels and <= +10 max level
    for (const sample of saveSamples) {
      const check = validateRoster(sample.party, 'casual_free');
      if (!check.ok || check.normalizedParty.length === 0) continue;

      const trimmed = check.normalizedParty.slice(0, maxAllowedPartySize);
      const sampleStats = partyLevelStats(trimmed);
      const avgDiff = Math.abs(sampleStats.avgLevel - humanStats.avgLevel);
      const maxTooHigh = sampleStats.maxLevel > humanStats.maxLevel + 10;

      if (avgDiff <= 12 && !maxTooHigh) {
        return {
          party: trimmed,
          nickname: formatMirrorNickname(sample.nickname),
          botSourceNickname: sample.nickname,
          difficulty,
        };
      }
    }

    // Pass 2: clone a real player's species lineup scaled cleanly to the human's level band
    for (const sample of saveSamples) {
      const validSpecies = sample.party
        .map((p) => p?.speciesId)
        .filter((id): id is string => typeof id === 'string' && Boolean(SPECIES[id]))
        .slice(0, maxAllowedPartySize);
      if (validSpecies.length === 0) continue;

      const scaled = validSpecies.map((sid, idx) => {
        const jitter = Math.floor((rng() - 0.5) * 4); // -2..+1
        return buildScaledCasualPet(sid, humanStats.avgLevel + jitter, idx, rng);
      });
      const check = validateRoster(scaled, 'casual_free');
      if (check.ok) {
        return {
          party: check.normalizedParty,
          nickname: formatMirrorNickname(sample.nickname),
          botSourceNickname: sample.nickname,
          difficulty,
        };
      }
    }
  }

  // Pass 3: curated template scaled to human player's level and party size
  const curatedEntries = buildCuratedFairEntries(rng);
  const targetCount = Math.max(1, Math.min(curatedEntries.length, maxAllowedPartySize));
  const scaledFallback: SpriteInstance[] = [];
  for (let i = 0; i < targetCount; i++) {
    const entry = curatedEntries[i]!;
    const jitter = Math.floor((rng() - 0.5) * 4);
    scaledFallback.push(
      buildScaledCasualPet(entry.speciesId, humanStats.avgLevel + jitter, i, rng),
    );
  }
  const check = validateRoster(scaledFallback, 'casual_free');
  return {
    party: check.ok ? check.normalizedParty : scaledFallback,
    nickname: FALLBACK_BOT_NICKNAME,
    difficulty,
  };
}

export function formatTownMirrorNickname(sourceNickname: string): string {
  const clean = sourceNickname.trim().slice(0, 12);
  if (!clean) return '【城镇留影】路过训练师 的镜像';
  return `【城镇留影】${clean} 的镜像`;
}

/**
 * Convert a trainer's saved backpack party into 100% legal Lv.100 `PvpFairBuildEntry[]`
 * (preserving species, gender, shiny, nickname, nature, clamped EVs, and legal moves).
 */
export function convertPartyToFairBuilds(party: readonly SpriteInstance[]): PvpFairBuildEntry[] {
  const out: PvpFairBuildEntry[] = [];
  for (const pet of party.slice(0, 6)) {
    if (!pet || typeof pet.speciesId !== 'string' || !SPECIES[pet.speciesId]) continue;
    const sp = getSpecies(pet.speciesId);
    const isPhys = sp.baseStats.atk >= sp.baseStats.spatk;
    const nature =
      typeof pet.nature === 'string' && NATURES[pet.nature]
        ? pet.nature
        : NATURES[sp.recommendedNature]
          ? sp.recommendedNature
          : isPhys
            ? '固执'
            : '谨慎';

    const clampEv = (v: unknown): number =>
      typeof v === 'number' && Number.isFinite(v)
        ? Math.max(0, Math.min(PVP_MAX_EV_SINGLE, Math.floor(v)))
        : 0;
    const evs: Stats = {
      hp: clampEv(pet.evs?.hp),
      atk: clampEv(pet.evs?.atk),
      def: clampEv(pet.evs?.def),
      spatk: clampEv(pet.evs?.spatk),
      spdef: clampEv(pet.evs?.spdef),
      spd: clampEv(pet.evs?.spd),
    };
    const evSum = evs.hp + evs.atk + evs.def + evs.spatk + evs.spdef + evs.spd;
    if (evSum === 0) {
      if (isPhys) {
        evs.atk = 255;
        evs.spd = 255;
      } else {
        evs.spatk = 255;
        evs.spd = 255;
      }
    } else if (evSum > PVP_MAX_EV_TOTAL) {
      let over = evSum - PVP_MAX_EV_TOTAL;
      for (const k of ['spd', 'spdef', 'spatk', 'def', 'atk', 'hp'] as const) {
        if (over <= 0) break;
        const drop = Math.min(evs[k], over);
        evs[k] -= drop;
        over -= drop;
      }
    }

    const legalPool = new Set(getLegalSkillPool(pet.speciesId, MAX_LEVEL));
    const existingLegal = Array.isArray(pet.skillIds)
      ? Array.from(
          new Set(
            pet.skillIds.filter(
              (id): id is string => typeof id === 'string' && Boolean(SKILLS[id]) && legalPool.has(id),
            ),
          ),
        ).slice(0, 4)
      : [];
    const smart = pickSmartMovesForSpecies(pet.speciesId, MAX_LEVEL).filter((id) => Boolean(SKILLS[id]));
    const skillIds = [...existingLegal];
    for (const sid of smart) {
      if (skillIds.length >= 4) break;
      if (!skillIds.includes(sid)) skillIds.push(sid);
    }
    if (skillIds.length === 0) continue;

    out.push({
      speciesId: pet.speciesId,
      ...(typeof pet.displaySpeciesId === 'string' && SPECIES[pet.displaySpeciesId]
        ? { displaySpeciesId: pet.displaySpeciesId }
        : {}),
      ...(typeof pet.nickname === 'string' && pet.nickname.trim()
        ? { nickname: pet.nickname.trim().slice(0, 14) }
        : {}),
      gender: pet.gender === 'F' ? 'F' : 'M',
      nature,
      evs,
      skillIds,
      isShiny: Boolean(pet.isShiny),
    });
  }
  return out;
}

function sanitizeCasualPetForMirror(
  pet: SpriteInstance,
  slotIndex: number,
  rng: () => number,
): SpriteInstance | null {
  if (!pet || typeof pet.speciesId !== 'string' || !SPECIES[pet.speciesId]) return null;
  const level =
    typeof pet.level === 'number' && Number.isFinite(pet.level)
      ? Math.max(1, Math.min(MAX_LEVEL, Math.floor(pet.level)))
      : 10;
  const sp = getSpecies(pet.speciesId);
  const isPhys = sp.baseStats.atk >= sp.baseStats.spatk;
  const nature =
    typeof pet.nature === 'string' && NATURES[pet.nature]
      ? pet.nature
      : NATURES[sp.recommendedNature]
        ? sp.recommendedNature
        : isPhys
          ? '固执'
          : '谨慎';
  const clampIv = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(31, Math.floor(v))) : 18;
  const clampEv = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.max(0, Math.min(PVP_MAX_EV_SINGLE, Math.floor(v)))
      : 0;
  const ivs: Stats = {
    hp: clampIv(pet.ivs?.hp),
    atk: clampIv(pet.ivs?.atk),
    def: clampIv(pet.ivs?.def),
    spatk: clampIv(pet.ivs?.spatk),
    spdef: clampIv(pet.ivs?.spdef),
    spd: clampIv(pet.ivs?.spd),
  };
  const evs: Stats = {
    hp: clampEv(pet.evs?.hp),
    atk: clampEv(pet.evs?.atk),
    def: clampEv(pet.evs?.def),
    spatk: clampEv(pet.evs?.spatk),
    spdef: clampEv(pet.evs?.spdef),
    spd: clampEv(pet.evs?.spd),
  };
  let over = evs.hp + evs.atk + evs.def + evs.spatk + evs.spdef + evs.spd - PVP_MAX_EV_TOTAL;
  if (over > 0) {
    for (const k of ['spd', 'spdef', 'spatk', 'def', 'atk', 'hp'] as const) {
      if (over <= 0) break;
      const drop = Math.min(evs[k], over);
      evs[k] -= drop;
      over -= drop;
    }
  }
  const legalPool = new Set(getLegalSkillPool(pet.speciesId, level));
  let skillIds = Array.isArray(pet.skillIds)
    ? Array.from(
        new Set(
          pet.skillIds.filter(
            (id): id is string => typeof id === 'string' && Boolean(SKILLS[id]) && legalPool.has(id),
          ),
        ),
      ).slice(0, 4)
    : [];
  if (skillIds.length === 0) {
    skillIds = pickSmartMovesForSpecies(pet.speciesId, level).filter((id) => Boolean(SKILLS[id]));
  }
  const skillPps: Record<string, number> = {};
  for (const sid of skillIds) {
    skillPps[sid] = getSkill(sid).pp;
  }
  const copy: SpriteInstance = {
    uid: `mirror_pet_${slotIndex}_${pet.speciesId}_${Math.floor(rng() * 10000)}`,
    speciesId: pet.speciesId,
    ...(typeof pet.displaySpeciesId === 'string' && SPECIES[pet.displaySpeciesId]
      ? { displaySpeciesId: pet.displaySpeciesId }
      : {}),
    ...(typeof pet.nickname === 'string' && pet.nickname.trim()
      ? { nickname: pet.nickname.trim().slice(0, 14) }
      : {}),
    level,
    exp: 0,
    gender: pet.gender === 'F' ? 'F' : 'M',
    hp: 1,
    ivs,
    evs,
    nature,
    crownGrade: calcCrownGrade(ivs),
    isShiny: Boolean(pet.isShiny),
    skillIds,
    skillPps,
    learnedSkillIds: [...skillIds],
    charms: Array.isArray(pet.charms) ? pet.charms.slice(0, 6) : [null, null, null, null, null, null],
  };
  copy.hp = calcStats(copy).hp;
  return copy;
}

/**
 * Build a validated opponent roster for sparring against a specific town offline mirror.
 * Supports both `'original'` (target's real saved levels/stats) and `'fair_100'` (synced Lv.100).
 */
export function buildTownMirrorSparParty(params: {
  targetParty: readonly SpriteInstance[];
  targetNickname: string;
  rule: TownMirrorSparRule;
  humanRating: number;
  rng: () => number;
}): MirrorBotRosterResult {
  const { targetParty, targetNickname, rule, humanRating, rng } = params;
  const difficulty = selectBotDifficultyForRating(humanRating);
  const nickname = formatTownMirrorNickname(targetNickname);

  if (rule === 'fair_100') {
    const converted = convertPartyToFairBuilds(targetParty);
    if (converted.length > 0) {
      const check = validateFairBuilds(converted);
      if (check.ok && check.normalizedParty.length > 0) {
        return {
          party: check.normalizedParty,
          nickname,
          botSourceNickname: targetNickname,
          difficulty,
        };
      }
    }
    const fallback = validateFairBuilds(buildCuratedFairEntries(rng));
    const defaultCheck = validateFairBuilds(buildDefaultFairTeam());
    return {
      party: fallback.ok
        ? fallback.normalizedParty
        : defaultCheck.ok
          ? defaultCheck.normalizedParty
          : [],
      nickname,
      botSourceNickname: targetNickname,
      difficulty,
    };
  }

  // 'original': preserve real levels & build, sanitizing any legacy/overflow data safely
  const directCheck = validateRoster(targetParty, 'casual_free');
  if (directCheck.ok && directCheck.normalizedParty.length > 0) {
    return {
      party: directCheck.normalizedParty,
      nickname,
      botSourceNickname: targetNickname,
      difficulty,
    };
  }

  const sanitized = targetParty
    .slice(0, 6)
    .map((pet, idx) => sanitizeCasualPetForMirror(pet, idx, rng))
    .filter((p): p is SpriteInstance => p !== null);
  if (sanitized.length > 0) {
    const recheck = validateRoster(sanitized, 'casual_free');
    if (recheck.ok && recheck.normalizedParty.length > 0) {
      return {
        party: recheck.normalizedParty,
        nickname,
        botSourceNickname: targetNickname,
        difficulty,
      };
    }
  }

  const curated = buildCuratedFairEntries(rng).slice(0, 3);
  const fallbackPets = curated.map((entry, idx) =>
    buildScaledCasualPet(entry.speciesId, 20, idx, rng),
  );
  const fbCheck = validateRoster(fallbackPets, 'casual_free');
  return {
    party: fbCheck.ok ? fbCheck.normalizedParty : fallbackPets,
    nickname,
    botSourceNickname: targetNickname,
    difficulty,
  };
}
