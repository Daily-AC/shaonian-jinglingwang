import type {
  ElementType,
  SkillCategory,
  SkillDef,
  SpriteInstance,
  StatStages,
  Stats,
  StatusEffect,
  WeatherType,
} from '../../src/data/types.ts';
import type {
  PvpBotDifficulty,
  PvpMode,
  PvpPetSnapshot,
  PvpShieldSnapshot,
} from '../../shared/protocol.ts';
import type { PvpBattleState, PvpSide, SubmittedAction } from './battleResolver.ts';
import { getOpponentSide, getSide } from './battleResolver.ts';
import {
  calcDamage,
  calcStats,
  createDefaultStages,
  getEffectiveSpeed,
  getSkill,
  getSpecies,
  getTypeEffectiveness,
  getWeatherTypeMult,
  isImmuneToStatus,
  pickAiSkill,
} from './engineBridge.ts';

/**
 * Sanitized public battlefield view passed to `choosePvpAiAction`.
 *
 * HARD FAIRNESS INVARIANT (physical anti-input-reading isolation):
 * - NEVER contains the human opponent's `pendingAction`.
 * - NEVER contains the battle settlement RNG seed or function.
 * - NEVER contains the opponent's unrevealed moves, PP, IVs, EVs, or nature.
 * Only mirrors information a real human player can legitimately observe.
 */
export interface PvpAiPublicView {
  readonly mode: PvpMode;
  readonly turn: number;
  readonly weather: WeatherType;
  readonly consecutiveSwitches: number;
  readonly self: {
    readonly activeIndex: number;
    readonly mustSwitch: boolean;
    readonly stages: StatStages;
    readonly shield: PvpShieldSnapshot | null;
    readonly status: StatusEffect;
    readonly statusTurns: number;
    readonly lastTakenDamage: number;
    readonly lastTakenCategory: SkillCategory | null;
    readonly party: readonly SpriteInstance[];
    readonly statuses: readonly StatusEffect[];
  };
  readonly opponent: {
    readonly activeIndex: number;
    readonly stages: StatStages;
    readonly shield: PvpShieldSnapshot | null;
    readonly status: StatusEffect;
    readonly statusTurns: number;
    readonly party: readonly PvpPetSnapshot[];
  };
}

interface DifficultyProfile {
  /** Random score jitter amplitude applied to candidate moves. */
  moveNoise: number;
  /** Probability of choosing the 2nd-best reasonable move when close (novice imperfection). */
  suboptimalPickChance: number;
  /** Minimum matchup improvement score required to trigger a voluntary switch. */
  switchAdvantageThreshold: number;
  /** Base probability of executing a voluntary switch when threshold is met. */
  switchTriggerChance: number;
  /** Random jitter on forced-switch replacement scores. */
  replacementNoise: number;
  /** Bonus weight for guaranteed/expected KO finishes. */
  koBonus: number;
  /** Bonus weight for priority finishing moves against low-HP opponents. */
  priorityKoBonus: number;
  /** Willingness multiplier for stat-boost setup windows. */
  setupWeight: number;
  /** Weight of defensive typing awareness when picking replacements. */
  defenseWeight: number;
}

const DIFFICULTY_PROFILES: Record<PvpBotDifficulty, DifficultyProfile> = {
  novice: {
    moveNoise: 28,
    suboptimalPickChance: 0.24,
    switchAdvantageThreshold: 46,
    switchTriggerChance: 0.2,
    replacementNoise: 18,
    koBonus: 72,
    priorityKoBonus: 18,
    setupWeight: 0.65,
    defenseWeight: 0.75,
  },
  standard: {
    moveNoise: 12,
    suboptimalPickChance: 0.05,
    switchAdvantageThreshold: 28,
    switchTriggerChance: 0.56,
    replacementNoise: 6,
    koBonus: 112,
    priorityKoBonus: 32,
    setupWeight: 1.0,
    defenseWeight: 1.0,
  },
  veteran: {
    moveNoise: 3,
    suboptimalPickChance: 0,
    switchAdvantageThreshold: 20,
    switchTriggerChance: 0.84,
    replacementNoise: 1.5,
    koBonus: 145,
    priorityKoBonus: 48,
    setupWeight: 1.3,
    defenseWeight: 1.25,
  },
};

/**
 * Map a player's Elo rating to one of the three fair AI tiers.
 * Also reused by Phase 2 town mirror sparring.
 */
export function selectBotDifficultyForRating(rating: number): PvpBotDifficulty {
  if (rating < 1050) return 'novice';
  if (rating < 1250) return 'standard';
  return 'veteran';
}

function cloneSpriteForAi(pet: SpriteInstance): SpriteInstance {
  return {
    ...pet,
    ivs: { ...pet.ivs },
    evs: { ...pet.evs },
    skillIds: [...pet.skillIds],
    skillPps: { ...pet.skillPps },
    learnedSkillIds: [...pet.learnedSkillIds],
    charms: [...pet.charms],
  };
}

function toPublicPetSnapshot(pet: SpriteInstance, status: StatusEffect): PvpPetSnapshot {
  const sp = getSpecies(pet.speciesId);
  const maxHp = calcStats(pet).hp;
  return {
    uid: pet.uid,
    speciesId: pet.speciesId,
    ...(pet.displaySpeciesId ? { displaySpeciesId: pet.displaySpeciesId } : {}),
    ...(pet.nickname ? { nickname: pet.nickname } : {}),
    level: pet.level,
    gender: pet.gender,
    isShiny: pet.isShiny,
    crownGrade: pet.crownGrade,
    hp: Math.max(0, Math.min(maxHp, pet.hp)),
    maxHp,
    fainted: pet.hp <= 0,
    status: pet.hp <= 0 ? 'none' : status,
    types: sp.types,
  };
}

/**
 * Extract a strictly public battlefield view for `botSide` from authoritative `PvpBattleState`.
 * Intentionally drops opponent's `pendingAction`, hidden moves/PP, EVs/IVs/nature, and RNG.
 */
export function buildAiPublicView(
  state: PvpBattleState,
  botSide: PvpSide,
  options?: { consecutiveSwitches?: number },
): PvpAiPublicView {
  const self = getSide(state, botSide);
  const opp = getSide(state, getOpponentSide(botSide));

  return {
    mode: state.mode,
    turn: state.turn,
    weather: state.weather,
    consecutiveSwitches: Math.max(0, Math.floor(options?.consecutiveSwitches ?? 0)),
    self: {
      activeIndex: self.active.activeIndex,
      mustSwitch: self.mustSwitch,
      stages: { ...self.active.stages },
      shield: self.active.shield ? { ...self.active.shield } : null,
      status: self.statuses[self.active.activeIndex] ?? 'none',
      statusTurns: self.active.statusTurns,
      lastTakenDamage: self.active.lastTakenDamage,
      lastTakenCategory: self.active.lastTakenCategory,
      party: self.party.map(cloneSpriteForAi),
      statuses: [...self.statuses],
    },
    opponent: {
      activeIndex: opp.active.activeIndex,
      stages: { ...opp.active.stages },
      shield: opp.active.shield ? { ...opp.active.shield } : null,
      status: opp.statuses[opp.active.activeIndex] ?? 'none',
      statusTurns: opp.active.statusTurns,
      party: opp.party.map((pet, idx) => toPublicPetSnapshot(pet, opp.statuses[idx] ?? 'none')),
    },
  };
}

/**
 * Construct a neutral public-only opponent `SpriteInstance` from visible snapshot data
 * so `calcDamage` estimates expected damage without peeking at opponent hidden IV/EV/nature.
 */
function estimatePublicOpponentSprite(opp: PvpPetSnapshot, mode: PvpMode): SpriteInstance {
  const ivVal =
    mode === 'ranked_fair'
      ? 31
      : opp.crownGrade >= 5
        ? 30
        : opp.crownGrade === 4
          ? 26
          : opp.crownGrade === 3
            ? 22
            : opp.crownGrade === 2
              ? 16
              : 10;
  const evVal = mode === 'ranked_fair' ? 85 : 0;
  const ivs: Stats = { hp: ivVal, atk: ivVal, def: ivVal, spatk: ivVal, spdef: ivVal, spd: ivVal };
  const evs: Stats = { hp: evVal, atk: evVal, def: evVal, spatk: evVal, spdef: evVal, spd: evVal };
  return {
    uid: opp.uid,
    speciesId: opp.speciesId,
    level: opp.level,
    exp: 0,
    gender: opp.gender,
    hp: Math.max(1, opp.hp),
    ivs,
    evs,
    nature: '平常',
    crownGrade: opp.crownGrade,
    isShiny: opp.isShiny,
    skillIds: [],
    skillPps: {},
    learnedSkillIds: [],
    charms: [null, null, null, null, null, null],
  };
}

const DETERMINISTIC_MID_RNG = (): number => 0.5;

function getUsableSkillIndices(pet: SpriteInstance): number[] {
  const usable: number[] = [];
  for (let i = 0; i < pet.skillIds.length; i++) {
    const sid = pet.skillIds[i];
    if (!sid) continue;
    const pp = pet.skillPps[sid] ?? getSkill(sid).pp;
    if (pp > 0) usable.push(i);
  }
  return usable;
}

function estimateSkillDamage(
  attacker: SpriteInstance,
  defender: SpriteInstance,
  skill: SkillDef,
  weather: WeatherType,
  atkStages: StatStages,
  defStages: StatStages,
  opts: {
    attackerStatus: StatusEffect;
    defenderStatus: StatusEffect;
    defenderShield: PvpShieldSnapshot | null;
    lastTakenDamage: number;
    lastTakenCategory: SkillCategory | null;
  },
): { expectedDamage: number; rawDamage: number; immune: boolean; effMult: number; accFactor: number } {
  const accFactor = skill.accuracy >= 999 ? 1 : Math.max(0.1, Math.min(1, skill.accuracy / 100));
  const res = calcDamage(attacker, defender, skill, weather, atkStages, defStages, {
    rng: DETERMINISTIC_MID_RNG,
    forceNoCrit: true,
    attackerStatus: opts.attackerStatus,
    defenderStatus: opts.defenderStatus,
    defenderShieldReduce: opts.defenderShield?.reduceRatio,
    lastTakenDamage: opts.lastTakenDamage,
    lastTakenCategory: opts.lastTakenCategory,
  });
  return {
    expectedDamage: res.immune ? 1 : res.damage * accFactor,
    rawDamage: res.damage,
    immune: res.immune,
    effMult: res.effectiveness,
    accFactor,
  };
}

interface MatchupSummary {
  bestOffensePctHp: number;
  bestOffensePctMaxHp: number;
  bestEffMult: number;
  canReliableKo: boolean;
  hasPriorityKo: boolean;
  oppThreatMult: number;
  isFaster: boolean;
  compositeScore: number;
}

function evaluatePetMatchup(
  pet: SpriteInstance,
  petStatus: StatusEffect,
  petStages: StatStages,
  oppSnap: PvpPetSnapshot,
  oppEst: SpriteInstance,
  oppStages: StatStages,
  oppShield: PvpShieldSnapshot | null,
  weather: WeatherType,
  defenseWeight: number,
  lastTakenDamage = 0,
  lastTakenCategory: SkillCategory | null = null,
): MatchupSummary {
  const selfSp = getSpecies(pet.speciesId);
  const selfMaxHp = Math.max(1, calcStats(pet).hp);
  const selfHpRatio = Math.max(0, Math.min(1, pet.hp / selfMaxHp));

  let oppThreatMult = 1;
  for (const oppType of oppSnap.types) {
    const eff = getTypeEffectiveness(oppType, selfSp.types);
    if (eff.mult > oppThreatMult) {
      oppThreatMult = eff.mult;
    }
  }
  // If opponent is double-resisted across all its STAB types, measure the max resistance cleanly.
  if (oppSnap.types.length > 0) {
    oppThreatMult = Math.max(
      ...oppSnap.types.map((t: ElementType) => getTypeEffectiveness(t, selfSp.types).mult),
    );
  }

  const usable = getUsableSkillIndices(pet);
  let bestOffensePctHp = 0;
  let bestOffensePctMaxHp = 0;
  let bestEffMult = 0;
  let canReliableKo = false;
  let hasPriorityKo = false;

  for (const idx of usable) {
    const sid = pet.skillIds[idx];
    if (!sid) continue;
    const sk = getSkill(sid);
    if (sk.category === '变化' && !sk.halfHp && !sk.fixedDamage) continue;

    const est = estimateSkillDamage(pet, oppEst, sk, weather, petStages, oppStages, {
      attackerStatus: petStatus,
      defenderStatus: oppSnap.status,
      defenderShield: oppShield,
      lastTakenDamage,
      lastTakenCategory,
    });
    if (est.immune) continue;

    const pctHp = est.expectedDamage / Math.max(1, oppSnap.hp);
    const pctMax = est.expectedDamage / Math.max(1, oppSnap.maxHp);
    if (pctHp > bestOffensePctHp) bestOffensePctHp = pctHp;
    if (pctMax > bestOffensePctMaxHp) bestOffensePctMaxHp = pctMax;
    if (est.effMult > bestEffMult) bestEffMult = est.effMult;

    if (est.rawDamage >= oppSnap.hp && est.accFactor >= 0.7) {
      canReliableKo = true;
      if ((sk.priority ?? 0) > 0) {
        hasPriorityKo = true;
      }
    }
  }

  const selfSpeed = getEffectiveSpeed(pet, petStages, petStatus);
  const oppSpeed = getEffectiveSpeed(oppEst, oppStages, oppSnap.status);
  const isFaster = selfSpeed >= oppSpeed;

  // Offense component (0..95)
  let score = Math.min(95, bestOffensePctMaxHp * 75 + bestOffensePctHp * 22);
  if (bestEffMult >= 2) score += 16;
  else if (bestEffMult <= 0.5 && bestEffMult > 0) score -= 18;
  else if (bestEffMult === 0) score -= 32;

  // Safe KO bonus (revenge-kill value)
  if (hasPriorityKo) {
    score += 42;
  } else if (canReliableKo && isFaster) {
    score += 36;
  } else if (canReliableKo) {
    score += 18;
  }

  // Defense typing component
  let defScore = 0;
  if (oppThreatMult === 0) defScore = 36;
  else if (oppThreatMult <= 0.25) defScore = 30;
  else if (oppThreatMult <= 0.5) defScore = 22;
  else if (oppThreatMult >= 4) defScore = -50;
  else if (oppThreatMult >= 2) defScore = -30;
  score += defScore * defenseWeight;

  // Remaining HP & speed & status health
  score += selfHpRatio * 22;
  if (isFaster) score += 8;
  if (petStatus === 'sleep' || petStatus === 'freeze') score -= 24;
  else if (petStatus === 'paralyze' || petStatus === 'burn' || petStatus === 'poison') score -= 10;

  return {
    bestOffensePctHp,
    bestOffensePctMaxHp,
    bestEffMult,
    canReliableKo,
    hasPriorityKo,
    oppThreatMult,
    isFaster,
    compositeScore: score,
  };
}

function getAliveBenchIndices(party: readonly SpriteInstance[], activeIndex: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < party.length; i++) {
    if (i === activeIndex) continue;
    const pet = party[i];
    if (pet && pet.hp > 0) out.push(i);
  }
  return out;
}

function pickBestBenchSwitch(
  view: PvpAiPublicView,
  oppSnap: PvpPetSnapshot,
  oppEst: SpriteInstance,
  profile: DifficultyProfile,
  rng: () => number,
): { index: number; score: number; summary: MatchupSummary } | null {
  const bench = getAliveBenchIndices(view.self.party, view.self.activeIndex);
  if (bench.length === 0) return null;

  const freshStages = createDefaultStages();
  let best: { index: number; score: number; summary: MatchupSummary } | null = null;

  for (const idx of bench) {
    const pet = view.self.party[idx];
    if (!pet) continue;
    const status = view.self.statuses[idx] ?? 'none';
    const summary = evaluatePetMatchup(
      pet,
      status,
      freshStages,
      oppSnap,
      oppEst,
      view.opponent.stages,
      view.opponent.shield,
      view.weather,
      profile.defenseWeight,
    );
    const noisyScore = summary.compositeScore + (rng() - 0.5) * 2 * profile.replacementNoise;
    if (!best || noisyScore > best.score) {
      best = { index: idx, score: noisyScore, summary };
    }
  }
  return best;
}

function hasUsableCategoryMove(pet: SpriteInstance, category: SkillCategory): boolean {
  for (const idx of getUsableSkillIndices(pet)) {
    const sid = pet.skillIds[idx];
    if (!sid) continue;
    const sk = getSkill(sid);
    if (sk.category === category && sk.power > 0) return true;
  }
  return false;
}

function scoreSingleSkill(
  pet: SpriteInstance,
  skill: SkillDef,
  view: PvpAiPublicView,
  oppSnap: PvpPetSnapshot,
  oppEst: SpriteInstance,
  currentMatchup: MatchupSummary,
  profile: DifficultyProfile,
  difficulty: PvpBotDifficulty,
  legacyPreferredId: string,
): number {
  const selfMaxHp = Math.max(1, calcStats(pet).hp);
  const selfHpRatio = Math.max(0, Math.min(1, pet.hp / selfMaxHp));
  const oppHpRatio = Math.max(0, Math.min(1, oppSnap.hp / Math.max(1, oppSnap.maxHp)));
  const selfStages = view.self.stages;
  const selfStatus = view.self.status;

  if (skill.category === '变化' && !skill.halfHp && !skill.fixedDamage) {
    // 1. Counter moves
    if (skill.counter) {
      if (selfHpRatio < 0.35) return 10;
      const recentlyHit =
        view.self.lastTakenDamage > 0 &&
        (skill.counter === 'any' || view.self.lastTakenCategory === '物理');
      return recentlyHit ? 78 : 40;
    }

    // 2. Self healing
    if (skill.healRatio) {
      if (selfHpRatio >= 0.78) return -55;
      if (currentMatchup.canReliableKo && currentMatchup.isFaster) return -25;
      const bruisePenalty = selfStatus === 'bruise' ? 0.65 : 1;
      if (selfHpRatio < 0.36 && oppHpRatio > 0.22) return 185 * bruisePenalty;
      if (selfHpRatio < 0.5) return 128 * bruisePenalty;
      if (selfHpRatio < 0.68) return 44 * bruisePenalty;
      return -20;
    }

    // 3. Cleanse debilitating status
    if (skill.cleanseSelf) {
      if (selfStatus === 'none') return -55;
      const severe =
        selfStatus === 'burn' ||
        selfStatus === 'paralyze' ||
        selfStatus === 'poison' ||
        selfStatus === 'bruise' ||
        selfStatus === 'mad';
      return severe ? 105 : 70;
    }

    // 4. Protective shield / guard
    if (skill.shield) {
      if (view.self.shield && view.self.shield.turnsLeft > 0) return -45;
      if (currentMatchup.canReliableKo && currentMatchup.isFaster) return 15;
      if (selfHpRatio < 0.52 || currentMatchup.oppThreatMult >= 2) {
        return difficulty === 'veteran' ? 96 : 82;
      }
      return 34;
    }

    // 5. Status infliction on opponent
    if (skill.status && skill.status.target !== 'self') {
      if (oppSnap.status !== 'none' || isImmuneToStatus(oppSnap.types, skill.status.effect)) {
        return -95;
      }
      if (oppHpRatio < 0.22) return 12;
      const highValue =
        skill.status.effect === 'sleep' ||
        skill.status.effect === 'freeze' ||
        skill.status.effect === 'paralyze' ||
        skill.status.effect === 'poison' ||
        skill.status.effect === 'burn';
      const baseStatus = highValue ? 86 : 64;
      const accScale = skill.accuracy >= 999 ? 1 : skill.accuracy / 100;
      return baseStatus * accScale * (difficulty === 'veteran' ? 1.15 : 1.0);
    }

    // 6. Stat stage boosts / debuffs
    if (skill.statChanges?.length) {
      const selfBoosts = skill.statChanges.filter((c) => c.target === 'self' && c.stages > 0);
      if (selfBoosts.length > 0) {
        const alreadyHigh = selfBoosts.some((c) => selfStages[c.stat] >= 3);
        if (alreadyHigh) return -35;
        if (oppHpRatio < 0.28 || currentMatchup.canReliableKo) return 5;

        // Avoid boosting attack stat that doesn't match equipped attacking moves
        const relevantBoost = selfBoosts.some((c) => {
          if (c.stat === 'atk') return hasUsableCategoryMove(pet, '物理');
          if (c.stat === 'spatk') return hasUsableCategoryMove(pet, '特殊');
          return true;
        });
        if (!relevantBoost) return -25;

        const safeWindow = selfHpRatio >= 0.62 && currentMatchup.oppThreatMult <= 1;
        const baseSetup = safeWindow ? 88 : selfHpRatio >= 0.48 ? 46 : 10;
        return baseSetup * profile.setupWeight;
      }
      // Opponent debuff
      return oppHpRatio > 0.4 ? 48 : 15;
    }

    // 7. Weather change
    if (skill.weather) {
      if (skill.weather === view.weather) return -65;
      let synergy = 0;
      for (const sid of pet.skillIds) {
        const other = getSkill(sid);
        if (other.power > 0 && getWeatherTypeMult(skill.weather, other.type) > 1) {
          synergy += 22;
        }
      }
      return 38 + synergy;
    }

    return 20;
  }

  // Damaging / halfHp / fixedDamage / equalizeHp skills
  const est = estimateSkillDamage(pet, oppEst, skill, view.weather, selfStages, view.opponent.stages, {
    attackerStatus: selfStatus,
    defenderStatus: oppSnap.status,
    defenderShield: view.opponent.shield,
    lastTakenDamage: view.self.lastTakenDamage,
    lastTakenCategory: view.self.lastTakenCategory,
  });

  if (est.immune) {
    return -120;
  }

  const pctRemaining = est.expectedDamage / Math.max(1, oppSnap.hp);
  const pctMax = est.expectedDamage / Math.max(1, oppSnap.maxHp);
  let score = Math.min(130, pctRemaining * 72 + pctMax * 58);

  // Lethal / execute priority
  const expectedKo = est.rawDamage >= oppSnap.hp && est.accFactor >= 0.65;
  if (expectedKo) {
    score += profile.koBonus * est.accFactor;
    if ((skill.priority ?? 0) > 0) {
      // Priority execute shines especially when slower or facing a dangerous opponent
      const urgency = currentMatchup.isFaster ? 0.55 : 1.0;
      score += profile.priorityKoBonus * urgency;
    }
    // Prefer safe finishing moves over recoil when either KOs
    if (skill.recoil && skill.recoil > 0) {
      score -= 16;
    }
  } else if ((skill.priority ?? 0) > 0 && oppHpRatio < 0.25) {
    score += profile.priorityKoBonus * 0.5;
  }

  // Drain sustainability when injured
  if (skill.drain && selfHpRatio < 0.62) {
    score += 18 * (1 - selfHpRatio);
  }

  // Recoil caution when low HP and not securing a KO
  if (skill.recoil && !expectedKo && selfHpRatio < 0.35) {
    score -= 24;
  }

  // Secondary status / stat boost rider value
  if (skill.status && skill.status.target !== 'self' && oppSnap.status === 'none') {
    if (!isImmuneToStatus(oppSnap.types, skill.status.effect)) {
      score += 14 * (skill.status.chance ?? 0.3);
    }
  }
  if (skill.statChanges?.some((c) => c.target === 'self' && c.stages > 0)) {
    score += 10;
  }

  // Gentle compatibility tie-in with `pickAiSkill` baseline for novice / close ties
  if (skill.id === legacyPreferredId) {
    score += difficulty === 'novice' ? 10 : 3;
  }

  return score;
}

/**
 * Pure three-tier fair PvP AI decision engine.
 *
 * Reads ONLY `PvpAiPublicView` (no opponent pendingAction, no battle settlement RNG).
 * Deterministic when given a seeded `rng`.
 */
export function choosePvpAiAction(
  publicView: PvpAiPublicView,
  difficulty: PvpBotDifficulty = 'standard',
  rng: () => number = Math.random,
): SubmittedAction {
  const profile = DIFFICULTY_PROFILES[difficulty] ?? DIFFICULTY_PROFILES.standard;
  const activePet = publicView.self.party[publicView.self.activeIndex];
  const oppSnap =
    publicView.opponent.party[publicView.opponent.activeIndex] ?? publicView.opponent.party[0];

  if (!activePet || !oppSnap) {
    return { action: 'forfeit', index: 0 };
  }

  const oppEst = estimatePublicOpponentSprite(oppSnap, publicView.mode);

  // 1. Forced replacement after fainting: choose optimal counter/finisher from bench
  if (publicView.self.mustSwitch || activePet.hp <= 0) {
    const bestBench = pickBestBenchSwitch(publicView, oppSnap, oppEst, profile, rng);
    if (bestBench) {
      return { action: 'switch', index: bestBench.index };
    }
    return { action: 'forfeit', index: 0 };
  }

  // Evaluate current active matchup
  const currentMatchup = evaluatePetMatchup(
    activePet,
    publicView.self.status,
    publicView.self.stages,
    oppSnap,
    oppEst,
    publicView.opponent.stages,
    publicView.opponent.shield,
    publicView.weather,
    profile.defenseWeight,
    publicView.self.lastTakenDamage,
    publicView.self.lastTakenCategory,
  );

  // 2. Voluntary tactical switch when severely disadvantaged and a strong bench answer exists
  // Built-in anti-loop decay: consecutiveSwitches >= 2 completely blocks voluntary switch.
  const selfMaxHp = Math.max(1, calcStats(activePet).hp);
  const selfHpRatio = activePet.hp / selfMaxHp;
  const heavilyBoosted =
    publicView.self.stages.atk >= 2 || publicView.self.stages.spatk >= 2;
  const canFinishNow =
    currentMatchup.hasPriorityKo || (currentMatchup.canReliableKo && currentMatchup.isFaster);

  if (
    publicView.consecutiveSwitches < 2 &&
    !canFinishNow &&
    selfHpRatio >= 0.16 &&
    (!heavilyBoosted || (currentMatchup.oppThreatMult >= 4 && selfHpRatio < 0.45))
  ) {
    const severelyDisadvantaged =
      currentMatchup.oppThreatMult >= 2 ||
      (currentMatchup.bestEffMult <= 0.5 && currentMatchup.oppThreatMult >= 1);

    if (severelyDisadvantaged) {
      const bestBench = pickBestBenchSwitch(publicView, oppSnap, oppEst, profile, rng);
      if (bestBench) {
        const decayThresholdBoost = publicView.consecutiveSwitches === 1 ? 18 : 0;
        const decayChanceMult = publicView.consecutiveSwitches === 1 ? 0.45 : 1.0;
        const advantage = bestBench.summary.compositeScore - currentMatchup.compositeScore;
        const benchSafe = bestBench.summary.oppThreatMult <= 1;

        if (
          benchSafe &&
          advantage >= profile.switchAdvantageThreshold + decayThresholdBoost &&
          rng() < profile.switchTriggerChance * decayChanceMult
        ) {
          return { action: 'switch', index: bestBench.index };
        }
      }
    }
  }

  // 3. Skill evaluation with expected `calcDamage` + tactical status/heal/setup awareness
  const usableIndices = getUsableSkillIndices(activePet);
  if (usableIndices.length === 0) {
    // All PP exhausted: index 0 triggers legal virtual Struggle in battleResolver
    return { action: 'skill', index: 0 };
  }
  if (usableIndices.length === 1) {
    return { action: 'skill', index: usableIndices[0]! };
  }

  // Reuse core.ts `pickAiSkill` on public-only estimated defender as a baseline signal
  const legacyPreferredId = pickAiSkill(activePet, oppEst, publicView.weather, {
    enemyStatus: publicView.self.status,
    playerStatus: oppSnap.status,
    enemyStages: publicView.self.stages,
    playerStages: publicView.opponent.stages,
    rng: DETERMINISTIC_MID_RNG,
  });

  const scored: Array<{ index: number; score: number; rawScore: number }> = [];
  for (const idx of usableIndices) {
    const sid = activePet.skillIds[idx];
    if (!sid) continue;
    const sk = getSkill(sid);
    const rawScore = scoreSingleSkill(
      activePet,
      sk,
      publicView,
      oppSnap,
      oppEst,
      currentMatchup,
      profile,
      difficulty,
      legacyPreferredId,
    );
    const noisyScore = rawScore + rng() * profile.moveNoise;
    scored.push({ index: idx, score: noisyScore, rawScore });
  }

  scored.sort((a, b) => b.score - a.score);

  // Novice imperfection: occasionally pick the 2nd-best non-immune reasonable move
  if (
    profile.suboptimalPickChance > 0 &&
    scored.length >= 2 &&
    scored[1]!.rawScore > 0 &&
    scored[0]!.rawScore - scored[1]!.rawScore <= 48 &&
    rng() < profile.suboptimalPickChance
  ) {
    return { action: 'skill', index: scored[1]!.index };
  }

  return { action: 'skill', index: scored[0]!.index };
}
