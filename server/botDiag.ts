import type http from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { SKILLS } from '../src/data/skills.ts';
import { ALL_SPECIES, SPECIES } from '../src/data/sprites.ts';
import {
  V3_BONUS_SHINY_PATCH,
  V3_ROUTE_ENCOUNTER_POOLS,
  V3_V2_MEGA_LINK_PATCH,
} from '../src/data/spritesV3Imported.ts';
import type { MapId, SaveSlot, SpeciesDef, SpriteInstance, Stats } from '../src/data/types.ts';
import { MAPS } from '../src/data/world.ts';
import { loadChangelog } from './changelog.ts';
import { readCount } from './db.ts';
import type { SpoolPlayerEventRecord, SpoolPlayerEventsResult } from './ops/index.ts';

const QUWAN_ID_RE = /^\d{8}$/;
const MAX_MISSING_LIST = 30;
const MAX_PET_RESULTS = 15;
const MAX_ERROR_EVENTS = 15;
const MAX_RECENT_EVENTS = 50;
const DEFAULT_RECENT_EVENTS = 30;
const MAX_GAME_MATCHES = 10;
const MAX_SQLITE_WINDOW_SCAN_ROWS = 20_000;

const SUMMON_POOL_LABELS: Record<string, string> = {
  manor_summon_lv1: '召唤阵 Lv.1+',
  manor_summon_lv2: '召唤阵 Lv.2+',
  manor_summon_lv3: '召唤阵 Lv.3+',
  manor_summon_legend: '召唤阵传说池',
};

const EVOLVES_FROM_MAP = new Map<string, { id: string; name: string; dexId: number; evolveLevel?: number }>();
const MEGA_FROM_MAP = new Map<string, { id: string; name: string; dexId: number }>();
const WILD_MAPS_BY_SPECIES = new Map<string, string[]>();
const SUMMON_POOLS_BY_SPECIES = new Map<string, string[]>();

function pushUnique(map: Map<string, string[]>, key: string, value: string): void {
  const arr = map.get(key);
  if (!arr) {
    map.set(key, [value]);
    return;
  }
  if (!arr.includes(value)) arr.push(value);
}

for (const sp of ALL_SPECIES) {
  if (sp.evolvesTo) {
    EVOLVES_FROM_MAP.set(sp.evolvesTo, {
      id: sp.id,
      name: sp.name,
      dexId: sp.dexId,
      evolveLevel: sp.evolveLevel,
    });
  }
  if (sp.megaTo) {
    MEGA_FROM_MAP.set(sp.megaTo, { id: sp.id, name: sp.name, dexId: sp.dexId });
  }
}

for (const [sourceId, patch] of Object.entries(V3_V2_MEGA_LINK_PATCH)) {
  if (!MEGA_FROM_MAP.has(patch.megaTo)) {
    const src = SPECIES[sourceId];
    if (src) {
      MEGA_FROM_MAP.set(patch.megaTo, { id: src.id, name: src.name, dexId: src.dexId });
    }
  }
}

for (const mapDef of Object.values(MAPS)) {
  for (const spawn of mapDef.wildSpawns) {
    pushUnique(WILD_MAPS_BY_SPECIES, spawn.speciesId, mapDef.name);
  }
  for (const disp of mapDef.displaySprites ?? []) {
    pushUnique(WILD_MAPS_BY_SPECIES, disp.speciesId, `${mapDef.name}（定点）`);
  }
}

for (const [poolKey, speciesIds] of Object.entries(V3_ROUTE_ENCOUNTER_POOLS)) {
  const summonLabel = SUMMON_POOL_LABELS[poolKey];
  if (summonLabel) {
    for (const sid of speciesIds) {
      pushUnique(SUMMON_POOLS_BY_SPECIES, sid, summonLabel);
    }
    continue;
  }
  const mapDef = MAPS[poolKey as MapId];
  const mapLabel = mapDef ? mapDef.name : poolKey;
  for (const sid of speciesIds) {
    pushUnique(WILD_MAPS_BY_SPECIES, sid, mapLabel);
  }
}

function hasRealShinyArt(sp: SpeciesDef): boolean {
  return Boolean(sp.hasShinyAsset || V3_BONUS_SHINY_PATCH[sp.id]);
}

function isEffectiveShiny(inst: Pick<SpriteInstance, 'isShiny' | 'crownGrade'>): boolean {
  return Boolean(inst.isShiny || (typeof inst.crownGrade === 'number' && inst.crownGrade >= 5));
}

function cleanSingleLine(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  let out = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code === 0x09 || code === 0x0a || code === 0x0d) out += ' ';
    else if (code >= 0x20 && code !== 0x7f) out += ch;
  }
  const trimmed = out.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return Array.from(trimmed).slice(0, maxLen).join('');
}

function sanitizeErrorText(raw: unknown, maxLen = 140): string {
  const cleaned = cleanSingleLine(raw, maxLen * 2);
  if (!cleaned) return '(no detail)';
  const stripped = cleaned
    .replace(/\b(Bearer|token|password|secret|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[redacted]');
  return Array.from(stripped).slice(0, maxLen).join('');
}

function mapNameOf(mapId: string | null | undefined): string {
  if (!mapId) return '-';
  const def = MAPS[mapId as MapId];
  return def ? def.name : mapId;
}

function parseSlotParam(raw: string | null): { ok: true; slot: 0 | 1 | 2 | null } | { ok: false } {
  if (raw === null || raw === '') return { ok: true, slot: null };
  if (raw === '0' || raw === '1' || raw === '2') {
    return { ok: true, slot: Number(raw) as 0 | 1 | 2 };
  }
  return { ok: false };
}

function clampInt(raw: string | null, min: number, max: number, fallback: number): number {
  if (raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function safeParseSavePayload(rawJson: string): Partial<SaveSlot> | null {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Partial<SaveSlot>;
  } catch {
    return null;
  }
}

function safeStats(raw: unknown): Stats {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const n = (k: string): number => {
    const v = Number(obj[k]);
    return Number.isFinite(v) ? Math.trunc(v) : 0;
  };
  return {
    hp: n('hp'),
    atk: n('atk'),
    def: n('def'),
    spatk: n('spatk'),
    spdef: n('spdef'),
    spd: n('spd'),
  };
}

function statsSum(s: Stats): number {
  return s.hp + s.atk + s.def + s.spatk + s.spdef + s.spd;
}

function statsMinMax(s: Stats): { min: number; max: number } {
  const vals = [s.hp, s.atk, s.def, s.spatk, s.spdef, s.spd];
  return { min: Math.min(...vals), max: Math.max(...vals) };
}

function normalizePetsArray(raw: unknown): SpriteInstance[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is SpriteInstance =>
      Boolean(item) && typeof item === 'object' && typeof (item as SpriteInstance).speciesId === 'string',
  );
}

interface IndexedPet {
  pet: SpriteInstance;
  location: 'party' | 'storage';
  slotPos: number;
}

function collectIndexedPets(payload: Partial<SaveSlot>): IndexedPet[] {
  const party = normalizePetsArray(payload.party);
  const storage = normalizePetsArray(payload.storage);
  const out: IndexedPet[] = [];
  party.forEach((pet, i) => out.push({ pet, location: 'party', slotPos: i + 1 }));
  storage.forEach((pet, i) => out.push({ pet, location: 'storage', slotPos: i + 1 }));
  return out;
}

interface UserRowPublic {
  id: number;
  quwan_id: string;
  created_at: string;
  last_login_at: string | null;
}

interface SaveRowDb {
  slot_index: number;
  version: number;
  player_name: string;
  server_name: string;
  map_id: string;
  starter_id: string;
  pearls: number;
  badge_count: number;
  updated_at: string;
  payload_json: string;
}

function findUserPublicByQuwanId(rawDb: DatabaseSync, quwanId: string): UserRowPublic | null {
  const row = rawDb
    .prepare('SELECT id, quwan_id, created_at, last_login_at FROM users WHERE quwan_id = ? LIMIT 1')
    .get(quwanId) as UserRowPublic | undefined;
  return row ?? null;
}

function listSavesForUser(rawDb: DatabaseSync, userId: number): SaveRowDb[] {
  return rawDb
    .prepare(
      `SELECT slot_index, version, player_name, server_name, map_id, starter_id,
              pearls, badge_count, updated_at, payload_json
       FROM saves
       WHERE user_id = ?
       ORDER BY slot_index ASC`,
    )
    .all(userId) as unknown as SaveRowDb[];
}

function pickTargetSave(saves: SaveRowDb[], requestedSlot: 0 | 1 | 2 | null): SaveRowDb | null {
  if (saves.length === 0) return null;
  if (requestedSlot !== null) {
    return saves.find((s) => s.slot_index === requestedSlot) ?? null;
  }
  return saves.reduce((latest, cur) => (cur.updated_at > latest.updated_at ? cur : latest), saves[0]!);
}

function buildPlayerDiagResponse(
  rawDb: DatabaseSync,
  user: UserRowPublic,
  saves: SaveRowDb[],
  requestedSlot: 0 | 1 | 2 | null,
) {
  const slotSummaries = saves.map((s) => {
    const payload = safeParseSavePayload(s.payload_json);
    const party = normalizePetsArray(payload?.party);
    const storage = normalizePetsArray(payload?.storage);
    const caughtArr = Array.isArray(payload?.caughtSpecies) ? payload.caughtSpecies : [];
    const caughtValid = new Set(caughtArr.filter((id): id is string => typeof id === 'string' && Boolean(SPECIES[id])));
    return {
      slotIndex: s.slot_index,
      playerName: cleanSingleLine(s.player_name, 32) ?? '未命名训练师',
      serverName: cleanSingleLine(s.server_name, 32) ?? '-',
      mapId: s.map_id,
      mapName: mapNameOf(s.map_id),
      version: s.version,
      updatedAt: s.updated_at,
      pearls: s.pearls,
      badgeCount: s.badge_count,
      partyCount: party.length,
      storageCount: storage.length,
      caughtCount: caughtValid.size,
    };
  });

  const targetRow = pickTargetSave(saves, requestedSlot);
  let overview: Record<string, unknown> | null = null;
  let dex: Record<string, unknown> | null = null;

  if (targetRow) {
    const payload = safeParseSavePayload(targetRow.payload_json) ?? {};
    const indexedPets = collectIndexedPets(payload);
    const partyCount = normalizePetsArray(payload.party).length;
    const storageCount = normalizePetsArray(payload.storage).length;
    const flags = payload.flags && typeof payload.flags === 'object' ? (payload.flags as Record<string, unknown>) : {};
    const v3 = payload.v3 && typeof payload.v3 === 'object' ? (payload.v3 as unknown as Record<string, unknown>) : null;
    const stats = payload.stats && typeof payload.stats === 'object' ? (payload.stats as unknown as Record<string, unknown>) : null;
    const dailyActivity =
      v3?.dailyActivity && typeof v3.dailyActivity === 'object'
        ? (v3.dailyActivity as Record<string, unknown>)
        : null;
    const summonCircle =
      v3?.summonCircle && typeof v3.summonCircle === 'object'
        ? (v3.summonCircle as Record<string, unknown>)
        : null;
    const hotSpring =
      v3?.hotSpring && typeof v3.hotSpring === 'object' ? (v3.hotSpring as Record<string, unknown>) : null;
    const honorVip =
      v3?.honorVip && typeof v3.honorVip === 'object' ? (v3.honorVip as Record<string, unknown>) : null;

    overview = {
      slotIndex: targetRow.slot_index,
      playerName: cleanSingleLine(targetRow.player_name, 32) ?? '未命名训练师',
      serverName: cleanSingleLine(targetRow.server_name, 32) ?? '-',
      mapId: targetRow.map_id,
      mapName: mapNameOf(targetRow.map_id),
      version: targetRow.version,
      updatedAt: targetRow.updated_at,
      playSeconds: typeof payload.playSeconds === 'number' ? Math.trunc(payload.playSeconds) : 0,
      pearls: typeof payload.pearls === 'number' ? payload.pearls : targetRow.pearls,
      stamps: typeof payload.stamps === 'number' ? payload.stamps : 0,
      honor: typeof payload.honor === 'number' ? payload.honor : 0,
      reputation: typeof payload.reputation === 'number' ? payload.reputation : 0,
      stamina: typeof payload.stamina === 'number' ? payload.stamina : null,
      maxStamina: typeof payload.maxStamina === 'number' ? payload.maxStamina : null,
      tutorialStep: typeof flags.tutorialStep === 'number' ? flags.tutorialStep : null,
      questIndex: typeof payload.questIndex === 'number' ? payload.questIndex : null,
      completedQuestsCount: Array.isArray(payload.completedQuests) ? payload.completedQuests.length : 0,
      badgeCount: Array.isArray(payload.badges) ? payload.badges.length : targetRow.badge_count,
      partyCount,
      storageCount,
      eggsCount: Array.isArray(payload.eggs) ? payload.eggs.length : 0,
      releasedCount: typeof v3?.releasedCount === 'number' ? v3.releasedCount : 0,
      dailyActivity: dailyActivity
        ? {
            day: typeof dailyActivity.day === 'string' ? dailyActivity.day : null,
            score: typeof dailyActivity.score === 'number' ? dailyActivity.score : 0,
            completedCount: Array.isArray(dailyActivity.completedIds) ? dailyActivity.completedIds.length : 0,
            claimedChestsCount: Array.isArray(dailyActivity.claimedChests) ? dailyActivity.claimedChests.length : 0,
          }
        : null,
      summonCircle: summonCircle
        ? {
            level: typeof summonCircle.level === 'number' ? summonCircle.level : 1,
            totalContracted: typeof summonCircle.totalContracted === 'number' ? summonCircle.totalContracted : 0,
            lastSummonDay: typeof summonCircle.lastSummonDay === 'string' ? summonCircle.lastSummonDay : null,
          }
        : null,
      hotSpring: hotSpring
        ? {
            lastSoakDay: typeof hotSpring.lastSoakDay === 'string' ? hotSpring.lastSoakDay : null,
            monthlyRemaining: typeof hotSpring.monthlyRemaining === 'number' ? hotSpring.monthlyRemaining : null,
            totalSoaks: typeof hotSpring.totalSoaks === 'number' ? hotSpring.totalSoaks : 0,
          }
        : null,
      honorVip: honorVip
        ? {
            level: typeof honorVip.level === 'number' ? honorVip.level : 0,
            points: typeof honorVip.points === 'number' ? honorVip.points : 0,
          }
        : null,
      stats: stats
        ? {
            battlesWon: typeof stats.battlesWon === 'number' ? stats.battlesWon : 0,
            wildCaught: typeof stats.wildCaught === 'number' ? stats.wildCaught : 0,
            towerBestFloor: typeof stats.towerBestFloor === 'number' ? stats.towerBestFloor : 0,
            tianjiCleared: typeof stats.tianjiCleared === 'number' ? stats.tianjiCleared : 0,
            kingWarTitles: typeof stats.kingWarTitles === 'number' ? stats.kingWarTitles : 0,
            megaEvolutions: typeof stats.megaEvolutions === 'number' ? stats.megaEvolutions : 0,
            evWheelSpins: typeof stats.evWheelSpins === 'number' ? stats.evWheelSpins : 0,
          }
        : null,
    };

    // Exact frontend dex & shiny counting logic (mirrors src/App.tsx + PokedexModal.tsx)
    const seenSet = new Set(
      (Array.isArray(payload.seenSpecies) ? payload.seenSpecies : []).filter(
        (id): id is string => typeof id === 'string' && Boolean(SPECIES[id]),
      ),
    );
    const caughtSet = new Set(
      (Array.isArray(payload.caughtSpecies) ? payload.caughtSpecies : []).filter(
        (id): id is string => typeof id === 'string' && Boolean(SPECIES[id]),
      ),
    );

    const petsBySpecies = new Map<string, IndexedPet[]>();
    const ownedShinySet = new Set<string>();
    const rawOwnedShinySet = new Set<string>();

    for (const item of indexedPets) {
      const sid = item.pet.speciesId;
      const list = petsBySpecies.get(sid);
      if (list) list.push(item);
      else petsBySpecies.set(sid, [item]);
      if (isEffectiveShiny(item.pet)) {
        rawOwnedShinySet.add(sid);
        if (SPECIES[sid]) ownedShinySet.add(sid);
      }
    }

    const sortedAll = [...ALL_SPECIES].sort((a, b) => a.dexId - b.dexId);
    const missingCaughtAll = sortedAll.filter((sp) => !caughtSet.has(sp.id));

    const missingShinyOwnedNonShiny: Array<Record<string, unknown>> = [];
    const missingShinyNotOwned: Array<Record<string, unknown>> = [];

    for (const sp of sortedAll) {
      if (ownedShinySet.has(sp.id)) continue;
      const owned = petsBySpecies.get(sp.id);
      if (owned && owned.length > 0) {
        // Pick the highest crownGrade / highest level instance as the most relevant one
        const best = [...owned].sort((a, b) => {
          const cgDiff = (b.pet.crownGrade ?? 1) - (a.pet.crownGrade ?? 1);
          if (cgDiff !== 0) return cgDiff;
          return (b.pet.level ?? 1) - (a.pet.level ?? 1);
        })[0]!;
        const ivRange = statsMinMax(safeStats(best.pet.ivs));
        missingShinyOwnedNonShiny.push({
          dexId: sp.dexId,
          id: sp.id,
          name: sp.name,
          ownedCount: owned.length,
          location: best.location,
          slotPos: best.slotPos,
          level: best.pet.level ?? 1,
          crownGrade: best.pet.crownGrade ?? 1,
          isShiny: Boolean(best.pet.isShiny),
          ivsMin: ivRange.min,
          ivsMax: ivRange.max,
          caughtMap: cleanSingleLine(best.pet.caughtMap, 40),
          caughtDate: cleanSingleLine(best.pet.caughtDate, 20),
          hasRealShinyArt: hasRealShinyArt(sp),
        });
      } else {
        missingShinyNotOwned.push({
          dexId: sp.dexId,
          id: sp.id,
          name: sp.name,
          caughtInDex: caughtSet.has(sp.id),
        });
      }
    }

    const claimedShinyBonusCount = Number(flags.claimedShinyBonusCount ?? 0);
    const safeClaimedShiny = Number.isFinite(claimedShinyBonusCount) ? Math.max(0, Math.trunc(claimedShinyBonusCount)) : 0;
    const claimedMilestones =
      typeof flags.pokedexMilestones === 'string' && flags.pokedexMilestones.trim()
        ? flags.pokedexMilestones
            .split(',')
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isFinite(n))
        : [];

    dex = {
      totalSpecies: ALL_SPECIES.length,
      seenCount: seenSet.size,
      caughtCount: caughtSet.size,
      missingCaughtCount: missingCaughtAll.length,
      missingCaught: missingCaughtAll.slice(0, MAX_MISSING_LIST).map((sp) => ({
        dexId: sp.dexId,
        id: sp.id,
        name: sp.name,
      })),
      missingCaughtTruncated: missingCaughtAll.length > MAX_MISSING_LIST,
      ownedShinyCount: ownedShinySet.size,
      rawOwnedShinyCount: rawOwnedShinySet.size,
      claimedShinyBonusCount: safeClaimedShiny,
      unclaimedShinyCount: Math.max(0, ownedShinySet.size - safeClaimedShiny),
      claimedMilestones,
      missingShinyCount: sortedAll.length - ownedShinySet.size,
      missingShinyOwnedNonShinyCount: missingShinyOwnedNonShiny.length,
      missingShinyOwnedNonShiny: missingShinyOwnedNonShiny.slice(0, MAX_MISSING_LIST),
      missingShinyOwnedNonShinyTruncated: missingShinyOwnedNonShiny.length > MAX_MISSING_LIST,
      missingShinyNotOwnedCount: missingShinyNotOwned.length,
      missingShinyNotOwned: missingShinyNotOwned.slice(0, MAX_MISSING_LIST),
      missingShinyNotOwnedTruncated: missingShinyNotOwned.length > MAX_MISSING_LIST,
      shinyCountRuleNote: '当前版本极品收集五品异色计数按背包+仓库现存精灵实时去重统计，放生会减少当前计数。',
    };
  }

  // Recent feedback tickets for this player (metadata + resolution only, no raw user message/UA)
  const fbRows = rawDb
    .prepare(
      `SELECT id, status, category, created_at, closed_at, resolution_note
       FROM feedback_items
       WHERE user_id = ? OR quwan_id = ?
       ORDER BY id DESC
       LIMIT 5`,
    )
    .all(user.id, user.quwan_id) as Array<{
    id: number;
    status: string;
    category: string;
    created_at: string;
    closed_at: string | null;
    resolution_note: string | null;
  }>;

  const recentFeedback = fbRows.map((r) => ({
    id: r.id,
    status: r.status === 'closed' ? 'closed' : 'open',
    category: r.category,
    createdAt: r.created_at,
    closedAt: r.closed_at,
    resolutionNote: cleanSingleLine(r.resolution_note, 200),
  }));

  // Player mail delivery / claim status (zero raw private body)
  const mailCounts = rawDb
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread_c,
         SUM(CASE WHEN claimed_at IS NULL AND (reward_pearls > 0 OR reward_stamps > 0 OR reward_vouchers > 0) THEN 1 ELSE 0 END) AS unclaimed_c
       FROM player_mails
       WHERE user_id = ? OR quwan_id = ?`,
    )
    .get(user.id, user.quwan_id) as
    | { total: number; unread_c: number | null; unclaimed_c: number | null }
    | undefined;

  const mailRows = rawDb
    .prepare(
      `SELECT id, kind, ref_feedback_id, title, reward_pearls, reward_stamps, reward_vouchers,
              created_at, read_at, claimed_at
       FROM player_mails
       WHERE user_id = ? OR quwan_id = ?
       ORDER BY id DESC
       LIMIT 5`,
    )
    .all(user.id, user.quwan_id) as Array<{
    id: number;
    kind: string;
    ref_feedback_id: number | null;
    title: string;
    reward_pearls: number;
    reward_stamps: number;
    reward_vouchers: number;
    created_at: string;
    read_at: string | null;
    claimed_at: string | null;
  }>;

  return {
    ok: true,
    account: {
      quwanId: user.quwan_id,
      createdAt: user.created_at,
      lastLoginAt: user.last_login_at,
      slotCount: slotSummaries.length,
    },
    slots: slotSummaries,
    activeSlot: overview,
    dex,
    recentFeedback,
    mails: {
      total: readCount(mailCounts?.total),
      unreadCount: readCount(mailCounts?.unread_c),
      unclaimedCount: readCount(mailCounts?.unclaimed_c),
      recent: mailRows.map((m) => ({
        id: m.id,
        kind: m.kind,
        refFeedbackId: m.ref_feedback_id,
        title: cleanSingleLine(m.title, 60),
        rewardPearls: m.reward_pearls,
        rewardStamps: m.reward_stamps,
        rewardVouchers: m.reward_vouchers,
        createdAt: m.created_at,
        readAt: m.read_at,
        claimedAt: m.claimed_at,
      })),
    },
  };
}

function buildPetsDiagResponse(
  user: UserRowPublic,
  targetRow: SaveRowDb,
  opts: {
    query: string;
    location: 'all' | 'party' | 'storage';
    onlyNonShiny: boolean;
    limit: number;
  },
) {
  const payload = safeParseSavePayload(targetRow.payload_json) ?? {};
  const indexedPets = collectIndexedPets(payload);
  const qNorm = opts.query.trim().toLowerCase();
  const qDigits = qNorm.replace(/^#/, '');
  const isNumericQuery = /^\d+$/.test(qDigits);
  const targetDexId = isNumericQuery ? Number(qDigits) : null;

  const matched = indexedPets.filter(({ pet, location }) => {
    if (opts.location !== 'all' && location !== opts.location) return false;
    if (opts.onlyNonShiny && isEffectiveShiny(pet)) return false;
    if (!qNorm) return true;
    const sp = SPECIES[pet.speciesId];
    if (targetDexId !== null && sp && sp.dexId === targetDexId) return true;
    if (pet.speciesId.toLowerCase().includes(qNorm)) return true;
    if (sp && sp.name.toLowerCase().includes(qNorm)) return true;
    if (typeof pet.nickname === 'string' && pet.nickname.toLowerCase().includes(qNorm)) return true;
    return false;
  });

  const sliced = matched.slice(0, opts.limit).map(({ pet, location, slotPos }) => {
    const sp = SPECIES[pet.speciesId];
    const ivs = safeStats(pet.ivs);
    const evs = safeStats(pet.evs);
    const realShiny = sp ? hasRealShinyArt(sp) : false;
    const effectiveShiny = isEffectiveShiny(pet);
    return {
      location,
      slotPos,
      dexId: sp?.dexId ?? null,
      speciesId: pet.speciesId,
      speciesName: sp?.name ?? pet.speciesId,
      nickname: cleanSingleLine(pet.nickname, 24),
      level: pet.level ?? 1,
      gender: pet.gender ?? null,
      nature: cleanSingleLine(pet.nature, 16) ?? '平常',
      crownGrade: pet.crownGrade ?? 1,
      isShiny: Boolean(pet.isShiny),
      effectiveShiny,
      friendship: typeof pet.friendship === 'number' ? pet.friendship : 0,
      isStarter: Boolean(pet.isStarter),
      ivs,
      isMaxIvs: statsMinMax(ivs).min >= 31,
      evs,
      evTotal: statsSum(evs),
      skills: (Array.isArray(pet.skillIds) ? pet.skillIds : []).slice(0, 4).map((sid) => SKILLS[sid]?.name ?? sid),
      charmsEquipped: Array.isArray(pet.charms) ? pet.charms.filter(Boolean).length : 0,
      caughtMap: cleanSingleLine(pet.caughtMap, 40),
      caughtDate: cleanSingleLine(pet.caughtDate, 20),
      hasRealShinyArt: realShiny,
      shinyArtNote: realShiny
        ? '有独立五品异色立绘'
        : '无独立异色PNG（五品异色采用动态色相滤镜着色，部分界面外观可能接近原色）',
    };
  });

  return {
    ok: true,
    quwanId: user.quwan_id,
    slotIndex: targetRow.slot_index,
    playerName: cleanSingleLine(targetRow.player_name, 32) ?? '未命名训练师',
    updatedAt: targetRow.updated_at,
    totalOwned: indexedPets.length,
    totalMatched: matched.length,
    truncated: matched.length > sliced.length,
    pets: sliced,
  };
}

function summarizeEventMeta(
  eventName: string,
  rawMeta: string | null,
  extra?: { i1?: number; i2?: number },
): string | null {
  const isV2ReliabilityEvent =
    eventName === 'white_screen_detected' ||
    eventName === 'render_freeze' ||
    eventName === 'save_sync_anomaly' ||
    eventName === 'asset_load_error_burst';

  if (!rawMeta) {
    if (isV2ReliabilityEvent && extra && (extra.i1 || extra.i2)) {
      return `code=${eventName}, i1=${extra.i1}, i2=${extra.i2}`;
    }
    return null;
  }
  try {
    const parsed = JSON.parse(rawMeta) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (eventName === 'client_error') {
      const kind = cleanSingleLine(parsed.kind, 24);
      const rawMsg = parsed.message !== undefined ? parsed.message : parsed.msg;
      const msg = sanitizeErrorText(rawMsg);
      if (kind) return `[${kind}] ${msg}`;
      if (parsed.message === undefined && parsed.msg !== undefined) {
        const errName = cleanSingleLine(parsed.name, 24);
        if (errName) return `[${errName}] ${msg}`;
      }
      return msg;
    }
    if (isV2ReliabilityEvent) {
      const rawMsg = parsed.message !== undefined ? parsed.message : parsed.msg;
      if (rawMsg !== undefined) {
        return `[${eventName}] ${sanitizeErrorText(rawMsg)}`;
      }
      const parts: string[] = [];
      for (const key of ['kind', 'reason', 'status', 'route', 'fp', 'source'] as const) {
        const val = cleanSingleLine(parsed[key] !== undefined && parsed[key] !== null ? String(parsed[key]) : null, 32);
        if (val) parts.push(`${key}=${val}`);
      }
      if (extra?.i1) parts.push(`i1=${extra.i1}`);
      if (extra?.i2) parts.push(`i2=${extra.i2}`);
      return parts.length > 0 ? `[${eventName}] ${sanitizeErrorText(parts.join(', '))}` : `[${eventName}]`;
    }
    const parts: string[] = [];
    for (const key of ['mode', 'modalKind', 'tab', 'reason', 'quotaKey', 'key', 'mirrorId', 'source'] as const) {
      const rawVal = cleanSingleLine(parsed[key], 64);
      if (rawVal) parts.push(`${key}=${sanitizeErrorText(rawVal, 32)}`);
    }
    return parts.length > 0 ? parts.join(', ') : null;
  } catch {
    if (eventName === 'client_error') return sanitizeErrorText(rawMeta);
    if (isV2ReliabilityEvent) return `[${eventName}] ${sanitizeErrorText(rawMeta)}`;
    return null;
  }
}

/**
 * O(log N) lookup of the latest `created_at` in `telemetry_events` using `idx_telemetry_created_at`.
 * Verified via `EXPLAIN QUERY PLAN` to use `SEARCH telemetry_events USING COVERING INDEX idx_telemetry_created_at`.
 */
function getLatestTelemetryCreatedAt(rawDb: DatabaseSync): string | null {
  const row = rawDb
    .prepare('SELECT MAX(created_at) AS latest FROM telemetry_events')
    .get() as { latest: string | null } | undefined;
  return typeof row?.latest === 'string' && row.latest.length > 0 ? row.latest : null;
}

interface SqlitePlayerEventRow {
  id: number;
  created_at: string;
  session_id: string;
  event_name: string;
  map_id: string | null;
  tutorial_step: number | null;
  meta_json: string | null;
}

interface NormalizedClientErrorItem {
  ts: number;
  rank: number;
  createdAt: string;
  mapId: string | null;
  mapName: string;
  tutorialStep: number | null;
  detail: string | null;
}

interface NormalizedRecentEventItem {
  ts: number;
  rank: number;
  createdAt: string;
  eventName: string;
  mapId: string | null;
  mapName: string;
  tutorialStep: number | null;
  summary: string | null;
}

interface SqlitePlayerEventsSlice {
  shortCircuited: boolean;
  truncated: boolean;
  totalEvents: number;
  distinctSessions: number;
  eventCounts: Record<string, number>;
  clientErrors: NormalizedClientErrorItem[];
  recentEvents: NormalizedRecentEventItem[];
}

function querySqlitePlayerEvents(
  rawDb: DatabaseSync,
  quwanId: string,
  sinceIso: string,
  limit: number,
): SqlitePlayerEventsSlice {
  const latest = getLatestTelemetryCreatedAt(rawDb);
  if (!latest || latest < sinceIso) {
    return {
      shortCircuited: true,
      truncated: false,
      totalEvents: 0,
      distinctSessions: 0,
      eventCounts: {},
      clientErrors: [],
      recentEvents: [],
    };
  }

  // Single bounded range scan on `idx_telemetry_created_at (created_at >= ?)`.
  // Never uses `ORDER BY id DESC` or `GROUP BY event_name` on the full table, so SQLite
  // stays strictly on `SEARCH telemetry_events USING INDEX idx_telemetry_created_at` even on historical windows.
  const rows = rawDb
    .prepare(
      `SELECT id, created_at, session_id, event_name, map_id, tutorial_step, meta_json
       FROM (
         SELECT id, created_at, session_id, quwan_id, event_name, map_id, tutorial_step, meta_json
         FROM telemetry_events
         WHERE created_at >= ?
         ORDER BY created_at DESC
         LIMIT ?
       )
       WHERE quwan_id = ?`,
    )
    .all(sinceIso, MAX_SQLITE_WINDOW_SCAN_ROWS, quwanId) as unknown as SqlitePlayerEventRow[];

  // Preserve exact recency order (newest created_at, tie-broken by highest id).
  rows.sort((a, b) => {
    if (a.created_at !== b.created_at) return a.created_at > b.created_at ? -1 : 1;
    return b.id - a.id;
  });

  const sessions = new Set<string>();
  const counts = new Map<string, number>();
  const clientErrors: NormalizedClientErrorItem[] = [];
  const recentEvents: NormalizedRecentEventItem[] = [];

  for (const r of rows) {
    sessions.add(r.session_id);
    counts.set(r.event_name, (counts.get(r.event_name) ?? 0) + 1);
    const ts = Date.parse(r.created_at);
    const safeTs = Number.isFinite(ts) ? ts : 0;

    if (r.event_name === 'client_error' && clientErrors.length < MAX_ERROR_EVENTS) {
      clientErrors.push({
        ts: safeTs,
        rank: r.id,
        createdAt: r.created_at,
        mapId: r.map_id,
        mapName: mapNameOf(r.map_id),
        tutorialStep: r.tutorial_step,
        detail: summarizeEventMeta('client_error', r.meta_json),
      });
    }
    if (recentEvents.length < limit) {
      recentEvents.push({
        ts: safeTs,
        rank: r.id,
        createdAt: r.created_at,
        eventName: r.event_name,
        mapId: r.map_id,
        mapName: mapNameOf(r.map_id),
        tutorialStep: r.tutorial_step,
        summary: summarizeEventMeta(r.event_name, r.meta_json),
      });
    }
  }

  // Detect whether the historical window exceeded our scan cap via covering-index seek (O(cap) index-only, no table lookup).
  const overflowProbe = rawDb
    .prepare(
      `SELECT 1 AS over
       FROM telemetry_events
       WHERE created_at >= ?
       ORDER BY created_at DESC
       LIMIT 1 OFFSET ?`,
    )
    .get(sinceIso, MAX_SQLITE_WINDOW_SCAN_ROWS) as { over?: number } | undefined;

  const sortedCounts = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 20);

  return {
    shortCircuited: false,
    truncated: Boolean(overflowProbe?.over),
    totalEvents: rows.length,
    distinctSessions: sessions.size,
    eventCounts: Object.fromEntries(sortedCounts),
    clientErrors,
    recentEvents,
  };
}

function mapSpoolRecordToError(r: SpoolPlayerEventRecord): NormalizedClientErrorItem {
  return {
    ts: r.ts,
    rank: r.fileRank * 1_000_000 + r.lineNo,
    createdAt: r.createdAt,
    mapId: r.mapId,
    mapName: mapNameOf(r.mapId),
    tutorialStep: r.tutorialStep,
    detail: summarizeEventMeta(r.eventName, r.metaJson, { i1: r.i1, i2: r.i2 }),
  };
}

function mapSpoolRecordToRecent(r: SpoolPlayerEventRecord): NormalizedRecentEventItem {
  return {
    ts: r.ts,
    rank: r.fileRank * 1_000_000 + r.lineNo,
    createdAt: r.createdAt,
    eventName: r.eventName,
    mapId: r.mapId,
    mapName: mapNameOf(r.mapId),
    tutorialStep: r.tutorialStep,
    summary: summarizeEventMeta(r.eventName, r.metaJson, { i1: r.i1, i2: r.i2 }),
  };
}

function formatPlayerEventsPayload(
  quwanId: string,
  hours: number,
  sinceIso: string,
  limit: number,
  sqliteSlice: SqlitePlayerEventsSlice,
  spoolResult: SpoolPlayerEventsResult | null,
  spoolErrorNote?: string,
) {
  const spoolHasData = Boolean(spoolResult && spoolResult.totalEvents > 0);
  const sqliteHasData = sqliteSlice.totalEvents > 0;

  const mergedCounts = new Map<string, number>();
  for (const [k, v] of Object.entries(sqliteSlice.eventCounts)) {
    mergedCounts.set(k, (mergedCounts.get(k) ?? 0) + v);
  }
  if (spoolResult) {
    for (const [k, v] of Object.entries(spoolResult.eventCounts)) {
      mergedCounts.set(k, (mergedCounts.get(k) ?? 0) + v);
    }
  }
  const topCounts = [...mergedCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 20);

  const mergedErrors: NormalizedClientErrorItem[] = [
    ...sqliteSlice.clientErrors,
    ...(spoolResult ? spoolResult.clientErrors.map(mapSpoolRecordToError) : []),
  ]
    .sort((a, b) => b.ts - a.ts || b.rank - a.rank)
    .slice(0, MAX_ERROR_EVENTS);

  const mergedRecent: NormalizedRecentEventItem[] = [
    ...sqliteSlice.recentEvents,
    ...(spoolResult ? spoolResult.recentEvents.map(mapSpoolRecordToRecent) : []),
  ]
    .sort((a, b) => b.ts - a.ts || b.rank - a.rank)
    .slice(0, limit);

  let source: 'spool' | 'sqlite' | 'mixed' | 'none';
  if (spoolHasData && sqliteHasData) source = 'mixed';
  else if (spoolHasData) source = 'spool';
  else if (sqliteHasData) source = 'sqlite';
  else if (spoolResult?.available) source = 'spool';
  else if (!sqliteSlice.shortCircuited) source = 'sqlite';
  else source = 'none';

  const notes: string[] = [];
  if (spoolErrorNote) notes.push(spoolErrorNote);
  if (spoolResult?.degradedReason === 'dir_missing') notes.push('obs-spool 目录不存在，已安全降级');
  if (spoolResult?.degradedReason === 'dir_unreadable') notes.push('obs-spool 目录不可读，已安全降级');
  if (spoolResult?.truncated) notes.push(`obs-spool 扫描已达预算上限(${spoolResult.truncatedReason})，返回近期已收集事件`);
  if (spoolResult && spoolResult.corruptFiles > 0) {
    notes.push(`已跳过 ${spoolResult.corruptFiles} 个损坏 spool 文件`);
  }
  if (sqliteSlice.truncated) {
    notes.push(`历史 SQLite 时间窗扫描已达上限(${MAX_SQLITE_WINDOW_SCAN_ROWS} 行)，返回窗口内最新部分`);
  }

  return {
    ok: true,
    quwanId,
    windowHours: hours,
    since: sinceIso,
    totalEvents: sqliteSlice.totalEvents + (spoolResult?.totalEvents ?? 0),
    distinctSessions: sqliteSlice.distinctSessions + (spoolResult?.distinctSessions ?? 0),
    eventCounts: Object.fromEntries(topCounts),
    clientErrors: mergedErrors.map(({ createdAt, mapId, mapName, tutorialStep, detail }) => ({
      createdAt,
      mapId,
      mapName,
      tutorialStep,
      detail,
    })),
    recentEvents: mergedRecent.map(({ createdAt, eventName, mapId, mapName, tutorialStep, summary }) => ({
      createdAt,
      eventName,
      mapId,
      mapName,
      tutorialStep,
      summary,
    })),
    source,
    sourceMeta: {
      spoolActive: Boolean(spoolResult?.available),
      spoolFilesScanned: spoolResult?.filesScanned ?? 0,
      spoolFilesSkipped: spoolResult?.filesSkipped ?? 0,
      spoolCorruptFiles: spoolResult?.corruptFiles ?? 0,
      spoolTruncated: Boolean(spoolResult?.truncated),
      sqliteShortCircuited: sqliteSlice.shortCircuited,
      sqliteTruncated: sqliteSlice.truncated,
      ...(notes.length > 0 ? { note: notes.join('；') } : {}),
    },
  };
}

function buildPlayerEventsResponse(
  rawDb: DatabaseSync,
  quwanId: string,
  hours: number,
  limit: number,
  nowMs: number,
) {
  const sinceIso = new Date(nowMs - hours * 3_600_000).toISOString();
  const sqliteSlice = querySqlitePlayerEvents(rawDb, quwanId, sinceIso, limit);
  return formatPlayerEventsPayload(quwanId, hours, sinceIso, limit, sqliteSlice, null);
}

function buildGameLookupResponse(
  rawDb: DatabaseSync,
  query: string,
  deps: {
    startedAtMs: number;
    now: () => number;
    getWsOnlineCount: () => number;
    getBuildId: () => string | null;
    getSpoolRecentErrors15m?: (nowMs: number) => { count: number; affectedSessions: number };
  },
) {
  const nowMs = deps.now();
  const changelog = loadChangelog();
  const since15m = new Date(nowMs - 15 * 60_000).toISOString();
  const latestTelemetryAt = getLatestTelemetryCreatedAt(rawDb);
  let sqliteErrCount = 0;
  let sqliteAffectedSessions = 0;
  if (latestTelemetryAt !== null && latestTelemetryAt >= since15m) {
    const errRow = rawDb
      .prepare(
        `SELECT COUNT(*) AS err_count, COUNT(DISTINCT session_id) AS affected_sessions
         FROM telemetry_events
         WHERE event_name = 'client_error' AND created_at >= ?`,
      )
      .get(since15m) as { err_count: number; affected_sessions: number } | undefined;
    sqliteErrCount = readCount(errRow?.err_count);
    sqliteAffectedSessions = readCount(errRow?.affected_sessions);
  }
  const spoolErr = deps.getSpoolRecentErrors15m ? deps.getSpoolRecentErrors15m(nowMs) : null;
  const recentErrCount = sqliteErrCount + (spoolErr?.count ?? 0);
  const recentAffectedSessions = sqliteAffectedSessions + (spoolErr?.affectedSessions ?? 0);

  const qNorm = query.trim().toLowerCase();
  let speciesMatches: Array<Record<string, unknown>> = [];
  let totalSpeciesMatches = 0;

  if (qNorm) {
    const qDigits = qNorm.replace(/^#/, '');
    const targetDexId = /^\d+$/.test(qDigits) ? Number(qDigits) : null;
    const matched = ALL_SPECIES.filter((sp) => {
      if (targetDexId !== null && sp.dexId === targetDexId) return true;
      if (sp.id.toLowerCase().includes(qNorm)) return true;
      if (sp.name.toLowerCase().includes(qNorm)) return true;
      return false;
    }).sort((a, b) => {
      const aExact = a.name.toLowerCase() === qNorm || a.id.toLowerCase() === qNorm || a.dexId === targetDexId ? 0 : 1;
      const bExact = b.name.toLowerCase() === qNorm || b.id.toLowerCase() === qNorm || b.dexId === targetDexId ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return a.dexId - b.dexId;
    });

    totalSpeciesMatches = matched.length;
    speciesMatches = matched.slice(0, MAX_GAME_MATCHES).map((sp) => {
      const evoTo = sp.evolvesTo ? SPECIES[sp.evolvesTo] : undefined;
      const evoFrom = EVOLVES_FROM_MAP.get(sp.id) ?? null;
      const megaToId = sp.megaTo ?? V3_V2_MEGA_LINK_PATCH[sp.id]?.megaTo;
      const megaTo = megaToId ? SPECIES[megaToId] : undefined;
      const megaFrom = MEGA_FROM_MAP.get(sp.id) ?? null;
      return {
        dexId: sp.dexId,
        id: sp.id,
        name: sp.name,
        types: sp.types,
        starTier: sp.starTier.label,
        isLegendary: Boolean(sp.isLegendary),
        isMega: Boolean(sp.isMega),
        evolvesFrom: evoFrom ? { dexId: evoFrom.dexId, id: evoFrom.id, name: evoFrom.name, level: evoFrom.evolveLevel ?? null } : null,
        evolvesTo: evoTo ? { dexId: evoTo.dexId, id: evoTo.id, name: evoTo.name, level: sp.evolveLevel ?? null } : null,
        megaFrom: megaFrom ? { dexId: megaFrom.dexId, id: megaFrom.id, name: megaFrom.name } : null,
        megaTo: megaTo ? { dexId: megaTo.dexId, id: megaTo.id, name: megaTo.name } : null,
        hasRealShinyArt: hasRealShinyArt(sp),
        shinyNote: sp.shinyNote ?? null,
        obtainTip: sp.obtainTip,
        wildMaps: WILD_MAPS_BY_SPECIES.get(sp.id) ?? [],
        summonPools: SUMMON_POOLS_BY_SPECIES.get(sp.id) ?? [],
      };
    });
  }

  return {
    ok: true,
    server: {
      version: changelog.latestVersion,
      buildId: deps.getBuildId(),
      uptimeSec: Math.max(0, Math.floor((nowMs - deps.startedAtMs) / 1000)),
      wsOnlineCount: deps.getWsOnlineCount(),
      totalPlayableSpecies: ALL_SPECIES.length,
    },
    recentErrors15m: {
      count: recentErrCount,
      affectedSessions: recentAffectedSessions,
    },
    recentReleases: changelog.releases.slice(0, 5).map((r) => ({
      version: r.version,
      date: r.date,
      title: r.title,
      summary: r.summary.slice(0, 6),
    })),
    query: qNorm || null,
    totalSpeciesMatches,
    species: speciesMatches,
  };
}

export interface BotDiagHandlerDeps {
  rawDb: DatabaseSync;
  isAuthorized: (req: http.IncomingMessage) => boolean;
  consumeRateLimit: (req: http.IncomingMessage) => { allowed: boolean; retryAfterSec?: number };
  sendJson: (
    res: http.ServerResponse,
    status: number,
    payload: unknown,
    extraHeaders?: Record<string, string>,
  ) => void;
  startedAtMs: number;
  now: () => number;
  getWsOnlineCount: () => number;
  getBuildId: () => string | null;
  /** Optional bounded async obs-spool reader for `/api/bot/diag/player/:quwanId/events`. */
  readPlayerSpoolEvents?: (opts: {
    userId: number;
    quwanId: string;
    sinceMs: number;
    untilMs: number;
    limit: number;
  }) => Promise<SpoolPlayerEventsResult | null>;
  /** Optional in-memory 15m client_error counter from active obs-spooler. */
  getSpoolRecentErrors15m?: (nowMs: number) => { count: number; affectedSessions: number };
}

export function createBotDiagRouteHandler(deps: BotDiagHandlerDeps) {
  return function handleBotDiagRoute(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    method: string,
    pathname: string,
    searchParams: URLSearchParams,
  ): boolean | Promise<boolean> {
    if (!pathname.startsWith('/api/bot/diag/')) {
      return false;
    }

    if (method !== 'GET') {
      deps.sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '诊断接口仅支持只读 GET 请求' }, { Allow: 'GET' });
      return true;
    }

    if (!deps.isAuthorized(req)) {
      deps.sendJson(res, 403, { error: 'forbidden' });
      return true;
    }

    const limit = deps.consumeRateLimit(req);
    if (!limit.allowed) {
      deps.sendJson(
        res,
        429,
        { error: 'RATE_LIMITED', message: '诊断查询过于频繁，请稍后再试' },
        { 'Retry-After': String(limit.retryAfterSec ?? 1) },
      );
      return true;
    }

    const noStoreHeaders = { 'Cache-Control': 'no-store' };

    // 1. GET /api/bot/diag/game
    if (pathname === '/api/bot/diag/game') {
      const q = (searchParams.get('q') ?? '').trim().slice(0, 40);
      const data = buildGameLookupResponse(deps.rawDb, q, {
        startedAtMs: deps.startedAtMs,
        now: deps.now,
        getWsOnlineCount: deps.getWsOnlineCount,
        getBuildId: deps.getBuildId,
        getSpoolRecentErrors15m: deps.getSpoolRecentErrors15m,
      });
      deps.sendJson(res, 200, data, noStoreHeaders);
      return true;
    }

    // 2. GET /api/bot/diag/player/:quwanId
    const playerMatch = /^\/api\/bot\/diag\/player\/([^/]+)$/.exec(pathname);
    if (playerMatch?.[1]) {
      const quwanId = decodeURIComponent(playerMatch[1]).trim();
      if (!QUWAN_ID_RE.test(quwanId)) {
        deps.sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号必须为 8 位数字' }, noStoreHeaders);
        return true;
      }
      const slotParsed = parseSlotParam(searchParams.get('slot'));
      if (!slotParsed.ok) {
        deps.sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' }, noStoreHeaders);
        return true;
      }
      const user = findUserPublicByQuwanId(deps.rawDb, quwanId);
      if (!user) {
        deps.sendJson(res, 404, { error: 'PLAYER_NOT_FOUND', message: '未找到该趣丸号对应的账号' }, noStoreHeaders);
        return true;
      }
      const saves = listSavesForUser(deps.rawDb, user.id);
      if (slotParsed.slot !== null && !saves.some((s) => s.slot_index === slotParsed.slot)) {
        deps.sendJson(res, 404, { error: 'SLOT_NOT_FOUND', message: `该账号的 ${slotParsed.slot} 号存档槽为空` }, noStoreHeaders);
        return true;
      }
      deps.sendJson(res, 200, buildPlayerDiagResponse(deps.rawDb, user, saves, slotParsed.slot), noStoreHeaders);
      return true;
    }

    // 3. GET /api/bot/diag/player/:quwanId/pets
    const petsMatch = /^\/api\/bot\/diag\/player\/([^/]+)\/pets$/.exec(pathname);
    if (petsMatch?.[1]) {
      const quwanId = decodeURIComponent(petsMatch[1]).trim();
      if (!QUWAN_ID_RE.test(quwanId)) {
        deps.sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号必须为 8 位数字' }, noStoreHeaders);
        return true;
      }
      const slotParsed = parseSlotParam(searchParams.get('slot'));
      if (!slotParsed.ok) {
        deps.sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' }, noStoreHeaders);
        return true;
      }
      const rawLoc = (searchParams.get('location') ?? 'all').trim().toLowerCase();
      if (rawLoc !== 'all' && rawLoc !== 'party' && rawLoc !== 'storage') {
        deps.sendJson(res, 400, { error: 'INVALID_LOCATION', message: 'location 仅支持 all / party / storage' }, noStoreHeaders);
        return true;
      }
      const onlyNonShiny = searchParams.get('nonShiny') === '1' || searchParams.get('nonShiny') === 'true';
      const q = (searchParams.get('q') ?? '').trim().slice(0, 40);
      const maxItems = clampInt(searchParams.get('limit'), 1, MAX_PET_RESULTS, MAX_PET_RESULTS);

      const user = findUserPublicByQuwanId(deps.rawDb, quwanId);
      if (!user) {
        deps.sendJson(res, 404, { error: 'PLAYER_NOT_FOUND', message: '未找到该趣丸号对应的账号' }, noStoreHeaders);
        return true;
      }
      const saves = listSavesForUser(deps.rawDb, user.id);
      const targetRow = pickTargetSave(saves, slotParsed.slot);
      if (!targetRow) {
        deps.sendJson(res, 404, { error: 'SLOT_NOT_FOUND', message: '该账号尚无云端存档' }, noStoreHeaders);
        return true;
      }
      deps.sendJson(
        res,
        200,
        buildPetsDiagResponse(user, targetRow, {
          query: q,
          location: rawLoc,
          onlyNonShiny,
          limit: maxItems,
        }),
        noStoreHeaders,
      );
      return true;
    }

    // 4. GET /api/bot/diag/player/:quwanId/events
    const eventsMatch = /^\/api\/bot\/diag\/player\/([^/]+)\/events$/.exec(pathname);
    if (eventsMatch?.[1]) {
      const quwanId = decodeURIComponent(eventsMatch[1]).trim();
      if (!QUWAN_ID_RE.test(quwanId)) {
        deps.sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号必须为 8 位数字' }, noStoreHeaders);
        return true;
      }
      const hours = clampInt(searchParams.get('hours'), 1, 72, 24);
      const maxEvents = clampInt(searchParams.get('limit'), 1, MAX_RECENT_EVENTS, DEFAULT_RECENT_EVENTS);
      const user = findUserPublicByQuwanId(deps.rawDb, quwanId);
      if (!user) {
        deps.sendJson(res, 404, { error: 'PLAYER_NOT_FOUND', message: '未找到该趣丸号对应的账号' }, noStoreHeaders);
        return true;
      }
      const nowMs = deps.now();
      const spoolReader = deps.readPlayerSpoolEvents;
      if (!spoolReader) {
        deps.sendJson(
          res,
          200,
          buildPlayerEventsResponse(deps.rawDb, user.quwan_id, hours, maxEvents, nowMs),
          noStoreHeaders,
        );
        return true;
      }
      const sinceMs = nowMs - hours * 3_600_000;
      const sinceIso = new Date(sinceMs).toISOString();
      const sqliteSlice = querySqlitePlayerEvents(deps.rawDb, user.quwan_id, sinceIso, maxEvents);
      return spoolReader({
        userId: user.id,
        quwanId: user.quwan_id,
        sinceMs,
        untilMs: nowMs,
        limit: maxEvents,
      }).then(
        (spoolResult) => {
          deps.sendJson(
            res,
            200,
            formatPlayerEventsPayload(user.quwan_id, hours, sinceIso, maxEvents, sqliteSlice, spoolResult),
            noStoreHeaders,
          );
          return true;
        },
        () => {
          deps.sendJson(
            res,
            200,
            formatPlayerEventsPayload(
              user.quwan_id,
              hours,
              sinceIso,
              maxEvents,
              sqliteSlice,
              null,
              'obs-spool 读取异常，已安全降级返回',
            ),
            noStoreHeaders,
          );
          return true;
        },
      );
    }

    deps.sendJson(res, 404, { error: 'NOT_FOUND', message: '未知的诊断接口路径' }, noStoreHeaders);
    return true;
  };
}
