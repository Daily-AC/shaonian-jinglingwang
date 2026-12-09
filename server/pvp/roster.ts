import type { SpriteInstance, StatKey, Stats } from '../../src/data/types.ts';
import type {
  PvpFairBuildEntry,
  PvpMode,
  PvpRosterValidationIssue,
  PvpRosterValidationResult,
} from '../../shared/protocol.ts';
import {
  PVP_MAX_EV_SINGLE,
  PVP_MAX_EV_TOTAL,
  PVP_MAX_IV,
  VALID_PVP_MODES,
  sanitizeNickname,
} from '../../shared/protocol.ts';
import {
  ALL_SPECIES,
  CHARMS_BY_ID,
  MAX_LEVEL,
  MAX_PARTY_SIZE,
  NATURES,
  SKILLS,
  SPECIES,
  calcCrownGrade,
  calcStats,
  getSkill,
  getSpecies,
  getTotalEvs,
} from './engineBridge.ts';

const STAT_KEYS: readonly StatKey[] = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
const STAT_LABELS: Record<StatKey, string> = {
  hp: '体力',
  atk: '攻击',
  def: '防御',
  spatk: '特攻',
  spdef: '特防',
  spd: '速度',
};

const MAX_EQUIPPED_SKILLS = 4;

/** Reverse lookup: speciesId -> list of direct pre-evolution speciesIds. */
const PRE_EVO_MAP = new Map<string, string[]>();
for (const sp of ALL_SPECIES) {
  if (sp.evolvesTo) {
    const list = PRE_EVO_MAP.get(sp.evolvesTo) ?? [];
    list.push(sp.id);
    PRE_EVO_MAP.set(sp.evolvesTo, list);
  }
  if (sp.megaTo) {
    const list = PRE_EVO_MAP.get(sp.megaTo) ?? [];
    list.push(sp.id);
    PRE_EVO_MAP.set(sp.megaTo, list);
  }
}

export interface ValidateRosterOptions {
  /** Legacy offline-imported save flag — explicitly ignored in `ranked_fair`. */
  offlineImported?: boolean;
  /** Demo memory save flag — explicitly ignored in `ranked_fair`. */
  isDemoMemory?: boolean;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

/**
 * Compute all legal skill IDs a species may know at `level`,
 * including moves retained from its pre-evolution forms (`evolvesTo` / `megaTo`).
 */
export function getLegalSkillPool(speciesId: string, level: number): string[] {
  const root = SPECIES[speciesId];
  if (!root) return [];
  const lv = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));

  const visited = new Set<string>();
  const stack: string[] = [speciesId];
  const pool = new Set<string>();

  while (stack.length > 0) {
    const curId = stack.pop();
    if (!curId || visited.has(curId)) continue;
    visited.add(curId);

    const sp = SPECIES[curId];
    if (!sp) continue;

    let addedForForm = false;
    for (const entry of sp.learnset) {
      if (entry.level <= lv && SKILLS[entry.skillId]) {
        pool.add(entry.skillId);
        addedForForm = true;
      }
    }
    if (!addedForForm && sp.learnset.length > 0) {
      const first = sp.learnset[0];
      if (first && SKILLS[first.skillId]) {
        pool.add(first.skillId);
      }
    }

    const prevs = PRE_EVO_MAP.get(curId);
    if (prevs) {
      for (const prevId of prevs) {
        if (!visited.has(prevId)) stack.push(prevId);
      }
    }
  }

  return Array.from(pool);
}

/** Whether `displaySpeciesId` belongs to the same evolution/mega family as `speciesId`. */
export function isLegalDisplaySpecies(speciesId: string, displaySpeciesId: string): boolean {
  const sp = SPECIES[speciesId];
  const disp = SPECIES[displaySpeciesId];
  if (!sp || !disp) return false;
  if (sp.baseStageId === disp.baseStageId) return true;

  // Also allow convergent pre-evolution / mega ancestors (e.g. yadi -> yagusi --mega--> zhenyagusi)
  const visited = new Set<string>();
  const stack: string[] = [speciesId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const curSp = SPECIES[cur];
    if (curSp && (cur === displaySpeciesId || curSp.baseStageId === disp.baseStageId)) {
      return true;
    }
    const prevs = PRE_EVO_MAP.get(cur);
    if (prevs) {
      for (const prevId of prevs) {
        if (!visited.has(prevId)) stack.push(prevId);
      }
    }
  }
  return false;
}

function parseOptionalPetNickname(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return sanitizeNickname(trimmed, '').slice(0, 14) || undefined;
}

function validateStatsBlock(
  raw: unknown,
  slotIndex: number,
  field: 'ivs' | 'evs',
  maxSingle: number,
  errors: PvpRosterValidationIssue[],
): Stats | null {
  if (!isPlainObject(raw)) {
    errors.push({
      slotIndex,
      field,
      code: field === 'ivs' ? 'INVALID_IVS' : 'INVALID_EVS',
      message: `第 ${slotIndex + 1} 只精灵的${field === 'ivs' ? '个体值' : '努力值'}数据无效`,
    });
    return null;
  }

  const out: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
  let ok = true;
  for (const key of STAT_KEYS) {
    const val = raw[key];
    if (!isIntInRange(val, 0, maxSingle)) {
      ok = false;
      errors.push({
        slotIndex,
        field,
        code: field === 'ivs' ? 'IV_OUT_OF_RANGE' : 'EV_OUT_OF_RANGE',
        message: `第 ${slotIndex + 1} 只精灵的${STAT_LABELS[key]}${
          field === 'ivs' ? '个体值' : '努力值'
        }须为 0~${maxSingle} 的整数`,
      });
    } else {
      out[key] = val;
    }
  }

  if (field === 'evs' && ok) {
    const total = getTotalEvs(out);
    if (total > PVP_MAX_EV_TOTAL) {
      ok = false;
      errors.push({
        slotIndex,
        field: 'evs',
        code: 'EV_TOTAL_EXCEEDED',
        message: `第 ${slotIndex + 1} 只精灵努力值总和为 ${total}，不能超过 ${PVP_MAX_EV_TOTAL}`,
      });
    }
  }

  return ok ? out : null;
}

function validateSkillsBlock(
  rawSkills: unknown,
  slotIndex: number,
  speciesId: string,
  level: number,
  errors: PvpRosterValidationIssue[],
): string[] | null {
  if (!Array.isArray(rawSkills) || rawSkills.length < 1 || rawSkills.length > MAX_EQUIPPED_SKILLS) {
    errors.push({
      slotIndex,
      field: 'skillIds',
      code: 'SKILL_COUNT_INVALID',
      message: `第 ${slotIndex + 1} 只精灵需要携带 1~${MAX_EQUIPPED_SKILLS} 个招式`,
    });
    return null;
  }

  const legalPool = new Set(getLegalSkillPool(speciesId, level));
  const seen = new Set<string>();
  const validIds: string[] = [];
  let ok = true;

  for (const item of rawSkills) {
    if (typeof item !== 'string' || !SKILLS[item]) {
      ok = false;
      errors.push({
        slotIndex,
        field: 'skillIds',
        code: 'SKILL_UNKNOWN',
        message: `第 ${slotIndex + 1} 只精灵包含未知招式`,
      });
      continue;
    }
    if (seen.has(item)) {
      ok = false;
      errors.push({
        slotIndex,
        field: 'skillIds',
        code: 'SKILL_DUPLICATE',
        message: `第 ${slotIndex + 1} 只精灵不能重复携带「${getSkill(item).name}」`,
      });
      continue;
    }
    if (!legalPool.has(item)) {
      ok = false;
      errors.push({
        slotIndex,
        field: 'skillIds',
        code: 'SKILL_ILLEGAL_FOR_SPECIES',
        message: `第 ${slotIndex + 1} 只精灵无法在当前等级学会「${getSkill(item).name}」`,
      });
      continue;
    }
    seen.add(item);
    validIds.push(item);
  }

  return ok ? validIds : null;
}

function sanitizeCharms(raw: unknown): (string | null)[] {
  const out: (string | null)[] = [null, null, null, null, null, null];
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < 6; i++) {
    const cid = raw[i];
    if (typeof cid === 'string' && CHARMS_BY_ID[cid]) {
      out[i] = cid;
    }
  }
  return out;
}

function buildFullSkillPps(skillIds: readonly string[]): Record<string, number> {
  const pps: Record<string, number> = {};
  for (const sid of skillIds) {
    pps[sid] = getSkill(sid).pp;
  }
  return pps;
}

const MAX_IV_STATS: Stats = {
  hp: PVP_MAX_IV,
  atk: PVP_MAX_IV,
  def: PVP_MAX_IV,
  spatk: PVP_MAX_IV,
  spdef: PVP_MAX_IV,
  spd: PVP_MAX_IV,
};

/**
 * Authoritative roster validator for both `ranked_fair` and `casual_free`.
 *
 * - Verifies party size (1..6), species existence, level (1..100), IVs (0..31),
 *   EVs (0..255 per stat & total <= 510), valid nature, and 1..4 distinct legal moves.
 * - In `ranked_fair`, normalizes every pet to Lv.100, all IVs = 31, strips charms,
 *   and explicitly ignores legacy offline-import flags, pearls, and rest days.
 * - In `casual_free`, preserves real level, IVs, charms, shiny flag, crown grade,
 *   and legal appearance form (`displaySpeciesId`).
 * - Both tracks start matches at full computed HP and full move PP.
 */
export function validateRoster(
  party: unknown,
  mode: PvpMode,
  _options?: ValidateRosterOptions,
): PvpRosterValidationResult {
  const safeMode: PvpMode = VALID_PVP_MODES.has(mode) ? mode : 'ranked_fair';
  const errors: PvpRosterValidationIssue[] = [];

  if (!VALID_PVP_MODES.has(mode)) {
    errors.push({
      slotIndex: -1,
      field: 'party',
      code: 'INVALID_MODE',
      message: '不支持的对战赛道',
    });
    return { ok: false, mode: safeMode, errors };
  }

  if (!Array.isArray(party) || party.length < 1 || party.length > MAX_PARTY_SIZE) {
    errors.push({
      slotIndex: -1,
      field: 'party',
      code: 'PARTY_SIZE_INVALID',
      message: `出战队伍需要 1~${MAX_PARTY_SIZE} 只精灵`,
    });
    return { ok: false, mode: safeMode, errors };
  }

  const normalizedParty: SpriteInstance[] = [];
  const isFair = safeMode === 'ranked_fair';

  for (let i = 0; i < party.length; i++) {
    const raw = party[i];
    if (!isPlainObject(raw)) {
      errors.push({
        slotIndex: i,
        field: 'party',
        code: 'PET_NOT_OBJECT',
        message: `第 ${i + 1} 只精灵数据格式无效`,
      });
      continue;
    }

    // Explicitly ignore any offline-import / demo / save-economy fields in ranked_fair
    // (e.g. offlineImported, importedFromOffline, isOfflineImport, isDemoMemory, pearls, simDayOffset).
    const speciesId = typeof raw['speciesId'] === 'string' ? raw['speciesId'].trim() : '';
    const sp = SPECIES[speciesId];
    if (!sp) {
      errors.push({
        slotIndex: i,
        field: 'speciesId',
        code: 'SPECIES_UNKNOWN',
        message: `第 ${i + 1} 只精灵物种不存在`,
      });
      continue;
    }

    const rawLevel = raw['level'];
    let validLevel = MAX_LEVEL;
    if (!isIntInRange(rawLevel, 1, MAX_LEVEL)) {
      errors.push({
        slotIndex: i,
        field: 'level',
        code: 'LEVEL_OUT_OF_RANGE',
        message: `第 ${i + 1} 只精灵等级须为 1~${MAX_LEVEL} 的整数`,
      });
    } else {
      validLevel = rawLevel;
    }

    const parsedIvs = validateStatsBlock(raw['ivs'], i, 'ivs', PVP_MAX_IV, errors);
    const parsedEvs = validateStatsBlock(raw['evs'], i, 'evs', PVP_MAX_EV_SINGLE, errors);

    const rawNature = raw['nature'];
    let validNature = '平常';
    if (typeof rawNature !== 'string' || !NATURES[rawNature]) {
      errors.push({
        slotIndex: i,
        field: 'nature',
        code: 'NATURE_UNKNOWN',
        message: `第 ${i + 1} 只精灵的性格无效`,
      });
    } else {
      validNature = rawNature;
    }

    const skillCheckLevel = isFair ? MAX_LEVEL : validLevel;
    const parsedSkills = validateSkillsBlock(
      raw['skillIds'],
      i,
      speciesId,
      skillCheckLevel,
      errors,
    );

    if (!parsedIvs || !parsedEvs || !parsedSkills) {
      continue;
    }

    const gender: 'M' | 'F' = raw['gender'] === 'F' ? 'F' : 'M';
    const rawDisplay =
      typeof raw['displaySpeciesId'] === 'string' ? raw['displaySpeciesId'].trim() : undefined;
    const displaySpeciesId =
      rawDisplay && isLegalDisplaySpecies(speciesId, rawDisplay) ? rawDisplay : undefined;
    const nickname = parseOptionalPetNickname(raw['nickname']);
    const rawUid = typeof raw['uid'] === 'string' && raw['uid'].trim()
      ? raw['uid'].trim().slice(0, 64)
      : `pvp_${i}_${speciesId}`;

    const finalIvs: Stats = isFair ? { ...MAX_IV_STATS } : { ...parsedIvs };
    const finalLevel = isFair ? MAX_LEVEL : validLevel;
    const crownGrade = isFair ? (5 as const) : calcCrownGrade(finalIvs);
    const isShiny = Boolean(raw['isShiny']);
    const charms = isFair
      ? [null, null, null, null, null, null]
      : sanitizeCharms(raw['charms']);

    const draft: SpriteInstance = {
      uid: rawUid,
      speciesId: sp.id,
      ...(nickname ? { nickname } : {}),
      level: finalLevel,
      exp: 0,
      gender,
      hp: 1,
      ivs: finalIvs,
      evs: { ...parsedEvs },
      nature: validNature,
      crownGrade,
      isShiny,
      ...(displaySpeciesId ? { displaySpeciesId } : {}),
      skillIds: [...parsedSkills],
      skillPps: buildFullSkillPps(parsedSkills),
      learnedSkillIds: [...parsedSkills],
      charms,
    };
    draft.hp = calcStats(draft).hp;
    normalizedParty.push(draft);
  }

  if (errors.length > 0) {
    return { ok: false, mode: safeMode, errors };
  }

  return { ok: true, mode: safeMode, normalizedParty };
}

/**
 * Validate `PvpFairBuildEntry[]` submitted directly by the `ranked_fair` Lv.100 team builder
 * and normalize each entry into a full-spec `SpriteInstance` (Lv.100, IV 31, EV 0..255, sum <= 510).
 */
export function validateFairBuilds(entries: unknown): PvpRosterValidationResult {
  const mode: PvpMode = 'ranked_fair';
  const errors: PvpRosterValidationIssue[] = [];

  if (!Array.isArray(entries) || entries.length < 1 || entries.length > MAX_PARTY_SIZE) {
    errors.push({
      slotIndex: -1,
      field: 'party',
      code: 'PARTY_SIZE_INVALID',
      message: `公平天梯队伍需要 1~${MAX_PARTY_SIZE} 只精灵`,
    });
    return { ok: false, mode, errors };
  }

  const normalizedParty: SpriteInstance[] = [];
  for (let i = 0; i < entries.length; i++) {
    const raw = entries[i];
    if (!isPlainObject(raw)) {
      errors.push({
        slotIndex: i,
        field: 'party',
        code: 'PET_NOT_OBJECT',
        message: `第 ${i + 1} 只精灵配置格式无效`,
      });
      continue;
    }

    const speciesId = typeof raw['speciesId'] === 'string' ? raw['speciesId'].trim() : '';
    const sp = SPECIES[speciesId];
    if (!sp) {
      errors.push({
        slotIndex: i,
        field: 'speciesId',
        code: 'SPECIES_UNKNOWN',
        message: `第 ${i + 1} 只精灵物种不存在`,
      });
      continue;
    }

    const parsedEvs = validateStatsBlock(raw['evs'], i, 'evs', PVP_MAX_EV_SINGLE, errors);

    const rawNature = raw['nature'];
    let validNature = '平常';
    if (typeof rawNature !== 'string' || !NATURES[rawNature]) {
      errors.push({
        slotIndex: i,
        field: 'nature',
        code: 'NATURE_UNKNOWN',
        message: `第 ${i + 1} 只精灵的性格无效`,
      });
    } else {
      validNature = rawNature;
    }

    const parsedSkills = validateSkillsBlock(raw['skillIds'], i, speciesId, MAX_LEVEL, errors);

    if (!parsedEvs || !parsedSkills) {
      continue;
    }

    const gender: 'M' | 'F' = raw['gender'] === 'F' ? 'F' : 'M';
    const rawDisplay =
      typeof raw['displaySpeciesId'] === 'string' ? raw['displaySpeciesId'].trim() : undefined;
    const displaySpeciesId =
      rawDisplay && isLegalDisplaySpecies(speciesId, rawDisplay) ? rawDisplay : undefined;
    const nickname = parseOptionalPetNickname(raw['nickname']);

    const draft: SpriteInstance = {
      uid: `fair_${i}_${sp.id}`,
      speciesId: sp.id,
      ...(nickname ? { nickname } : {}),
      level: MAX_LEVEL,
      exp: 0,
      gender,
      hp: 1,
      ivs: { ...MAX_IV_STATS },
      evs: { ...parsedEvs },
      nature: validNature,
      crownGrade: 5,
      isShiny: Boolean(raw['isShiny']),
      ...(displaySpeciesId ? { displaySpeciesId } : {}),
      skillIds: [...parsedSkills],
      skillPps: buildFullSkillPps(parsedSkills),
      learnedSkillIds: [...parsedSkills],
      charms: [null, null, null, null, null, null],
    };
    draft.hp = calcStats(draft).hp;
    normalizedParty.push(draft);
  }

  if (errors.length > 0) {
    return { ok: false, mode, errors };
  }

  return { ok: true, mode, normalizedParty };
}

/** Resolve either `fairBuilds` (ranked_fair) or `party` payload into validated `SpriteInstance[]`. */
export function validateSubmissionPayload(
  mode: PvpMode,
  payload: { party?: unknown; fairBuilds?: unknown; offlineImported?: boolean },
): PvpRosterValidationResult {
  if (mode === 'ranked_fair' && Array.isArray(payload.fairBuilds)) {
    return validateFairBuilds(payload.fairBuilds);
  }
  return validateRoster(payload.party, mode, {
    offlineImported: payload.offlineImported,
  });
}

/** Build a balanced 3-pet default `ranked_fair` team using verified game species & legal moves. */
export function buildDefaultFairTeam(): PvpFairBuildEntry[] {
  const candidates = ['caojingshou', 'yanjingtu', 'shuijingxiong'];
  const entries: PvpFairBuildEntry[] = [];
  for (const id of candidates) {
    if (!SPECIES[id]) continue;
    const sp = getSpecies(id);
    const legal = getLegalSkillPool(id, MAX_LEVEL);
    const skillIds = legal.slice(-4);
    const isPhys = sp.baseStats.atk >= sp.baseStats.spatk;
    const nature = NATURES[sp.recommendedNature] ? sp.recommendedNature : isPhys ? '固执' : '谨慎';
    entries.push({
      speciesId: id,
      gender: 'M',
      nature,
      evs: isPhys
        ? { hp: 0, atk: 255, def: 0, spatk: 0, spdef: 0, spd: 255 }
        : { hp: 0, atk: 0, def: 0, spatk: 255, spdef: 0, spd: 255 },
      skillIds,
      isShiny: false,
    });
  }
  return entries;
}
