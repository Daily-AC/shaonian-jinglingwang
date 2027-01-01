import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { MapId, SaveSlot, SpriteInstance, Stats } from '../src/data/types.ts';
import { SPECIES } from '../src/data/sprites.ts';
import { calcTrainerCp } from '../src/engine/core.ts';
import './saveCodecNode.ts';
import type {
  AuthoritativeOverrides,
  AuthUser,
  FeedbackAttachmentMeta,
  FeedbackCategory,
  FeedbackItemRecord as BaseFeedbackItemRecord,
  FriendListItem,
  FriendRequestItem,
  FriendVisitSnapshot,
  HomeVisitLogEntry,
  LeaderboardEntry,
  LeaderboardKind,
  MilestoneMailRefKey,
  SaveConflictResponse,
  SaveSlotSummary,
  SaveSlotsTuple,
  ServerTimerKind,
  ServerTimerRecord,
  TelemetryClientErrorSample,
  TelemetryEventName,
  TelemetryEventStat,
  TelemetrySummaryData,
  TownMirrorSparRewardInfo,
  TrainerPartyPreview,
  TrainerPublicCard,
  VisitFarmPlotPreview,
} from '../shared/protocol.ts';
import {
  TELEMETRY_FUNNEL_STEPS,
  TOWN_MIRROR_DAILY_REWARD_LIMIT,
  TOWN_MIRROR_REWARD_PEARLS,
  parseSlotIndex,
  sanitizeAvatar,
  sanitizeMapId,
  sanitizeNickname,
  sanitizeServerName,
  sanitizeTimerRefKey,
  validatePassword,
  validateQuwanId,
  validateSaveSlotPayload,
  validateUsername,
} from '../shared/protocol.ts';
import {
  type DecodedSnapshotResult,
  type PreDecompressedDelta,
  MalformedFrameError,
  SNJD_FLAG_JSON_BODY,
  applyDelta,
  applyPreDecompressedDelta,
  bytesEqual,
  computeGoCanonicalStateHashBytes,
  computeRoleFingerprintBytes,
  computeStateHashHex,
  decodeSnapshot,
  encodeSnapshot,
  enforceServerOwnedFields,
  findDeletedStoredStarterUid,
  hexToBytes,
  inspectDeltaHeader,
  sanitizePetInvariants,
} from '../shared/saveCodec/index.ts';
import type { VerifiedWsProfile } from './wsHub.ts';
import { initOpsSchema } from './ops/schema.ts';
import { assertSlotEffect, retiredSlotVersion } from './slotVersions.ts';
import { initPvpSchema } from './pvp/store.ts';
import { creditVouchersInTransaction, initQuotaSchema } from './quota/store.ts';
import { isWithinNewYearQualifyWindow, NEW_YEAR_2027_EVENT_KEY } from '../shared/newYearNianshou.ts';

const SCRYPT_KEY_LEN = 64;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const parsedScryptCap = Number(process.env.SNJLW_MAX_CONCURRENT_SCRYPT ?? 2);
const MAX_CONCURRENT_SCRYPT =
  Number.isFinite(parsedScryptCap) && parsedScryptCap >= 1 ? Math.min(8, Math.floor(parsedScryptCap)) : 2;
const MAX_SCRYPT_QUEUE = 64;

let activeScryptCount = 0;
const scryptWaiters: Array<() => void> = [];

export class ScryptBusyError extends Error {
  constructor() {
    super('SCRYPT_QUEUE_FULL');
    this.name = 'ScryptBusyError';
  }
}

export class SessionAuthError extends Error {
  readonly code: 'SESSION_REPLACED' | 'UNAUTHORIZED';

  constructor(code: 'SESSION_REPLACED' | 'UNAUTHORIZED') {
    super(code);
    this.name = 'SessionAuthError';
    this.code = code;
  }
}

async function runScryptBounded(password: string, salt: Buffer): Promise<Buffer> {
  if (activeScryptCount >= MAX_CONCURRENT_SCRYPT) {
    if (scryptWaiters.length >= MAX_SCRYPT_QUEUE) {
      throw new ScryptBusyError();
    }
    await new Promise<void>((resolve) => {
      scryptWaiters.push(resolve);
    });
  }
  activeScryptCount += 1;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, SCRYPT_KEY_LEN, (err, derived) => {
        if (err) reject(err);
        else resolve(derived);
      });
    });
  } finally {
    activeScryptCount -= 1;
    const next = scryptWaiters.shift();
    if (next) next();
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LEN);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await runScryptBounded(password, salt);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function parseScryptHash(storedHash: string): { salt: Buffer; expectedKey: Buffer } | null {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return null;
  }
  const saltHex = parts[1];
  const keyHex = parts[2];
  if (!saltHex || !keyHex) return null;
  if (!/^[0-9a-f]{32}$/i.test(saltHex) || !/^[0-9a-f]{128}$/i.test(keyHex)) {
    return null;
  }
  return {
    salt: Buffer.from(saltHex, 'hex'),
    expectedKey: Buffer.from(keyHex, 'hex'),
  };
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parsed = parseScryptHash(storedHash);
  if (!parsed) return false;
  const actualKey = crypto.scryptSync(password, parsed.salt, SCRYPT_KEY_LEN);
  if (actualKey.length !== parsed.expectedKey.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualKey, parsed.expectedKey);
}

export async function verifyPasswordAsync(password: string, storedHash: string): Promise<boolean> {
  const parsed = parseScryptHash(storedHash);
  if (!parsed) return false;
  const actualKey = await runScryptBounded(password, parsed.salt);
  if (actualKey.length !== parsed.expectedKey.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualKey, parsed.expectedKey);
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export type CreateUserResult =
  | { ok: true; user: AuthUser }
  | { ok: false; status: 400 | 409; error: string; message: string };

export type SessionState =
  | { status: 'active'; user: AuthUser }
  | { status: 'replaced' }
  | { status: 'missing' };

export interface ClaimedMailSaveSlotCredit {
  slotIndex: 0 | 1 | 2;
  version: number;
  pearls: number;
  stamps: number;
}

export interface ClaimPlayerMailWithSaveCreditResult {
  mail: PlayerMailRecord;
  newlyClaimed: boolean;
  voucherBalance: number;
  updatedSlot: ClaimedMailSaveSlotCredit | null;
}

export type UpsertSaveResult =
  | {
      ok: true;
      slotIndex: 0 | 1 | 2;
      version: number;
      updatedAt: string;
      stateHash?: string;
      serverOwnedRestored?: boolean;
      authoritativeOverrides?: AuthoritativeOverrides;
    }
  | { ok: false; conflict: SaveConflictResponse }
  | { ok: false; error: 'SLOT_RETIRED' }
  | { ok: false; status: 401; error: 'SESSION_REPLACED' | 'UNAUTHORIZED' };

export type BinarySaveWriteResult =
  | {
      ok: true;
      slotIndex: 0 | 1 | 2;
      version: number;
      updatedAt: string;
      stateHash: string;
      deduped?: boolean;
      serverOwnedRestored?: boolean;
      authoritativeOverrides?: AuthoritativeOverrides;
    }
  | { ok: false; status: 400; error: string; message: string }
  | { ok: false; status: 401; error: 'SESSION_REPLACED' | 'UNAUTHORIZED' }
  | { ok: false; status: 409; conflict: SaveConflictResponse }
  | { ok: false; status: 412; error: 'SLOT_RETIRED' };

export interface SaveSlotBinaryRecord {
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
  save: SaveSlot;
  snapshotBin: Uint8Array | null;
  stateHashHex: string | null;
}

export interface SaveSlotJsonRecord {
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
  save: SaveSlot;
  stateHash?: string;
}

export type FeedbackStatus = 'open' | 'closed';

export type FeedbackStatusFilter = FeedbackStatus | 'all';

export interface FeedbackItemRecord extends BaseFeedbackItemRecord {
  status: FeedbackStatus;
  closedAt: string | null;
  resolutionNote: string | null;
}

export interface HolidayEventGrantRecord {
  userId: number;
  eventKey: string;
  qualifiedAt: number;
  claimedAt: number | null;
  claimedSlotIndex: 0 | 1 | 2 | null;
  claimedPetUid: string | null;
}

export interface PlayerMailRecord {
  id: number;
  userId: number | null;
  quwanId: string | null;
  kind: string;
  refFeedbackId: number | null;
  refKey: string | null;
  sender: string;
  title: string;
  body: string;
  rewardPearls: number;
  rewardStamps: number;
  rewardVouchers: number;
  createdAt: string;
  readAt: string | null;
  claimedAt: string | null;
}

export interface StartUserTimerInput {
  kind: ServerTimerKind;
  refKey: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

export type ClaimUserTimerResult =
  | { ok: true; serverTime: number; timer: ServerTimerRecord }
  | {
      ok: false;
      status: 404 | 409;
      error: 'TIMER_NOT_FOUND' | 'TIMER_ALREADY_CLAIMED' | 'TIMER_NOT_READY';
      message: string;
      remainingMs?: number;
      serverTime: number;
    };

export interface BatchClaimUserTimersResult {
  serverTime: number;
  timers: ServerTimerRecord[];
  skipped: Array<{
    kind: ServerTimerKind;
    refKey: string;
    reason: 'NOT_FOUND' | 'ALREADY_CLAIMED' | 'NOT_READY';
    remainingMs?: number;
  }>;
}

export type SpeedupUserTimerResult =
  | {
      ok: true;
      serverTime: number;
      timer: ServerTimerRecord;
      voucherBalance: number;
      vouchersSpent: number;
    }
  | {
      ok: false;
      status: 404 | 409;
      error:
        | 'TIMER_NOT_FOUND'
        | 'TIMER_ALREADY_CLAIMED'
        | 'TIMER_ALREADY_READY'
        | 'INSUFFICIENT_VOUCHERS';
      message: string;
      voucherBalance?: number;
      serverTime: number;
    };

export interface UpdateFeedbackStatusOptions {
  sendThankYouMail?: boolean;
}

export interface UpdateFeedbackStatusResult {
  item: FeedbackItemRecord;
  thankYouMailSent: boolean;
  mail: PlayerMailRecord | null;
}

export interface UserPresenceInfo {
  online: boolean;
  mapId: MapId | null;
  serverName: string | null;
}

export type FriendshipStatus = 'self' | 'none' | 'friends' | 'pending_out' | 'pending_in';

export type RequestFriendResult =
  | {
      ok: true;
      status: 'pending' | 'accepted';
      autoAccepted: boolean;
      targetUserId: number;
      fromNickname: string;
    }
  | {
      ok: false;
      status: 400 | 404 | 409;
      error: string;
      message: string;
    };

export type RespondFriendRequestResult =
  | {
      ok: true;
      status: 'accepted' | 'declined';
      requesterUserId: number;
      responderNickname: string;
    }
  | {
      ok: false;
      status: 400 | 404 | 409;
      error: string;
      message: string;
    };

export type RemoveFriendResult =
  | { ok: true; removed: boolean }
  | { ok: false; status: 400 | 404; error: string; message: string };

export type BlessFriendHomeResult =
  | {
      ok: true;
      newlyBlessed: boolean;
      rewardPearls: number;
      log: HomeVisitLogEntry;
      updatedSlot: ClaimedMailSaveSlotCredit | null;
      hostUserId: number;
      visitorNickname: string;
    }
  | {
      ok: false;
      status: 400 | 404 | 409;
      error: string;
      message: string;
    };

export interface RankedLeaderboardRow {
  userId: number;
  entry: Omit<LeaderboardEntry, 'online'>;
}

export interface GlobalLeaderboardResult {
  kind: LeaderboardKind;
  updatedAt: string;
  entries: LeaderboardEntry[];
  myRank: LeaderboardEntry | null;
}

const MAX_FRIENDS = 50;
const BLESS_REWARD_PEARLS = 300;
const DEFAULT_SERVER_NAME = '0001 源深镇';

function safeStats(raw: unknown): Stats {
  const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);
  return {
    hp: num(obj.hp),
    atk: num(obj.atk),
    def: num(obj.def),
    spatk: num(obj.spatk),
    spdef: num(obj.spdef),
    spd: num(obj.spd),
  };
}

function computeSaveCombatPower(save: SaveSlot): number {
  const rawParty = Array.isArray(save.party) ? save.party : [];
  if (rawParty.length === 0) return 0;

  const normalizedParty: SpriteInstance[] = rawParty
    .filter((p): p is SpriteInstance => typeof p === 'object' && p !== null)
    .slice(0, 6)
    .map((p) => {
      const level =
        typeof p.level === 'number' && Number.isFinite(p.level)
          ? Math.max(1, Math.min(100, Math.floor(p.level)))
          : 1;
      const crownRaw =
        typeof p.crownGrade === 'number' && Number.isFinite(p.crownGrade)
          ? Math.max(1, Math.min(5, Math.floor(p.crownGrade)))
          : 3;
      return {
        ...p,
        speciesId: typeof p.speciesId === 'string' && p.speciesId ? p.speciesId : 'youyalu',
        level,
        gender: p.gender === 'F' ? 'F' : 'M',
        nature: typeof p.nature === 'string' && p.nature ? p.nature : '平常',
        ivs: safeStats(p.ivs),
        evs: safeStats(p.evs),
        crownGrade: crownRaw as 1 | 2 | 3 | 4 | 5,
        isShiny: Boolean(p.isShiny || crownRaw >= 5),
        charms: Array.isArray(p.charms) ? p.charms : [],
      };
    });

  if (normalizedParty.length === 0) return 0;

  try {
    const safeSave: SaveSlot = {
      ...save,
      party: normalizedParty,
      storage: Array.isArray(save.storage) ? save.storage : [],
      caughtSpecies: Array.isArray(save.caughtSpecies) ? save.caughtSpecies : [],
      ownedCostumes: Array.isArray(save.ownedCostumes) ? save.ownedCostumes : [],
      equippedCostumeId:
        typeof save.equippedCostumeId === 'string' ? save.equippedCostumeId : 'starter_cap',
    };
    const cp = calcTrainerCp(safeSave);
    if (typeof cp === 'number' && Number.isFinite(cp) && cp >= 0) {
      return Math.floor(cp);
    }
  } catch {
    // Fallback below for malformed legacy saves
  }

  let fallback = 0;
  for (const p of normalizedParty) {
    const evTotal = p.evs.hp + p.evs.atk + p.evs.def + p.evs.spatk + p.evs.spdef + p.evs.spd;
    fallback += Math.round(
      p.level * 22 + p.crownGrade * 35 + (p.isShiny ? 60 : 0) + evTotal / 2,
    );
  }
  return Math.max(0, fallback);
}

interface ExtractedTrainerMetrics {
  nickname: string;
  gender: 'M' | 'F';
  costumeId: string;
  starterId: string;
  followerSpeciesId: string | null;
  followerShiny: boolean;
  badgeCount: number;
  caughtCount: number;
  totalPower: number;
  highestLevel: number;
  dreamTowerFloor: number;
  honorLevel: number;
  honorPoints: number;
  serverName: string;
  partyPreview: TrainerPartyPreview[];
}

interface SaveSummaryTrainerMetrics {
  /** Pre-sanitized non-empty `save.playerName`, or `''` when absent/blank so caller applies `fallbackDisplayName`. */
  playerName: string;
  gender: 'M' | 'F';
  costumeId: string;
  starterId: string;
  followerSpeciesId: string | null;
  followerShiny: boolean;
  badgeCount: number;
  caughtCount: number;
  totalPower: number;
  highestLevel: number;
  dreamTowerFloor: number;
  honorLevel: number;
  honorPoints: number;
  serverName: string;
  partyPreview: TrainerPartyPreview[];
}

function extractSaveSummaryTrainerMetrics(save: SaveSlot): SaveSummaryTrainerMetrics {
  const party = Array.isArray(save.party)
    ? save.party.filter((p): p is SpriteInstance => typeof p === 'object' && p !== null)
    : [];
  const storage = Array.isArray(save.storage)
    ? save.storage.filter((p): p is SpriteInstance => typeof p === 'object' && p !== null)
    : [];

  const lead = party.find((p) => p.uid === save.followUid) ?? party[0];
  const avatar = sanitizeAvatar({
    gender: save.gender === 'F' ? 'F' : 'M',
    costumeId: save.equippedCostumeId || 'starter_cap',
    followerSpeciesId: lead ? lead.displaySpeciesId || lead.speciesId : null,
    followerShiny: Boolean(lead?.isShiny),
  });

  const caughtSet = new Set<string>();
  if (Array.isArray(save.caughtSpecies)) {
    for (const sid of save.caughtSpecies) {
      if (typeof sid === 'string' && sid.trim().length > 0) {
        caughtSet.add(sid);
      }
    }
  }

  let highestLevel = 0;
  for (const pet of [...party, ...storage]) {
    if (typeof pet.level === 'number' && Number.isFinite(pet.level)) {
      const lv = Math.max(1, Math.min(100, Math.floor(pet.level)));
      if (lv > highestLevel) highestLevel = lv;
    }
  }

  const rawStatsTower = Number(save.stats?.towerBestFloor ?? 0);
  const rawFlagsTower = Number(save.flags?.dreamTowerBest ?? 0);
  const rawV3Tower = Number(
    (save.v3 as unknown as Record<string, unknown> | undefined)?.dreamTowerBest ?? 0,
  );
  const dreamTowerFloor = Math.max(
    0,
    Number.isFinite(rawStatsTower) ? Math.floor(rawStatsTower) : 0,
    Number.isFinite(rawFlagsTower) ? Math.floor(rawFlagsTower) : 0,
    Number.isFinite(rawV3Tower) ? Math.floor(rawV3Tower) : 0,
  );

  const baseHonor =
    typeof save.honor === 'number' && Number.isFinite(save.honor)
      ? Math.max(0, Math.floor(save.honor))
      : 0;
  const vipPoints =
    typeof save.v3?.honorVip?.points === 'number' && Number.isFinite(save.v3.honorVip.points)
      ? Math.max(0, Math.floor(save.v3.honorVip.points))
      : 0;
  const honorPoints = baseHonor + vipPoints;
  const honorLevel =
    typeof save.v3?.honorVip?.level === 'number' && Number.isFinite(save.v3.honorVip.level)
      ? Math.max(0, Math.floor(save.v3.honorVip.level))
      : 0;

  const partyPreview: TrainerPartyPreview[] = party.slice(0, 6).map((pet) => {
    const speciesId = typeof pet.speciesId === 'string' && pet.speciesId ? pet.speciesId : 'youyalu';
    const fallbackSpeciesName = SPECIES[speciesId]?.name ?? '精灵';
    const petNickname =
      typeof pet.nickname === 'string' && pet.nickname.trim().length > 0
        ? sanitizeNickname(pet.nickname, fallbackSpeciesName)
        : fallbackSpeciesName;
    const level =
      typeof pet.level === 'number' && Number.isFinite(pet.level)
        ? Math.max(1, Math.min(100, Math.floor(pet.level)))
        : 1;
    const crownGrade =
      typeof pet.crownGrade === 'number' && Number.isFinite(pet.crownGrade)
        ? Math.max(1, Math.min(5, Math.floor(pet.crownGrade)))
        : 3;
    return {
      speciesId,
      nickname: petNickname,
      level,
      crownGrade,
      isShiny: Boolean(pet.isShiny),
    };
  });

  return {
    playerName: sanitizeNickname(save.playerName, ''),
    gender: avatar.gender,
    costumeId: avatar.costumeId,
    starterId: typeof save.starterId === 'string' && save.starterId ? save.starterId : 'youyalu',
    followerSpeciesId: avatar.followerSpeciesId ?? null,
    followerShiny: Boolean(avatar.followerShiny),
    badgeCount: Array.isArray(save.badges) ? save.badges.length : 0,
    caughtCount: caughtSet.size,
    totalPower: computeSaveCombatPower(save),
    highestLevel,
    dreamTowerFloor,
    honorLevel,
    honorPoints,
    serverName: sanitizeServerName(save.serverName) ?? DEFAULT_SERVER_NAME,
    partyPreview,
  };
}

function materializeTrainerMetrics(
  trainer: SaveSummaryTrainerMetrics,
  fallbackDisplayName: string,
): ExtractedTrainerMetrics {
  const safeFallbackName = sanitizeNickname(fallbackDisplayName);
  return {
    nickname: trainer.playerName || safeFallbackName,
    gender: trainer.gender,
    costumeId: trainer.costumeId,
    starterId: trainer.starterId,
    followerSpeciesId: trainer.followerSpeciesId,
    followerShiny: trainer.followerShiny,
    badgeCount: trainer.badgeCount,
    caughtCount: trainer.caughtCount,
    totalPower: trainer.totalPower,
    highestLevel: trainer.highestLevel,
    dreamTowerFloor: trainer.dreamTowerFloor,
    honorLevel: trainer.honorLevel,
    honorPoints: trainer.honorPoints,
    serverName: trainer.serverName,
    partyPreview: trainer.partyPreview.map((pet) => ({ ...pet })),
  };
}

function extractTrainerMetrics(
  save: SaveSlot | null,
  fallbackDisplayName: string,
): ExtractedTrainerMetrics {
  const safeFallbackName = sanitizeNickname(fallbackDisplayName);
  if (!save || typeof save !== 'object') {
    return {
      nickname: safeFallbackName,
      gender: 'M',
      costumeId: 'starter_cap',
      starterId: 'youyalu',
      followerSpeciesId: null,
      followerShiny: false,
      badgeCount: 0,
      caughtCount: 0,
      totalPower: 0,
      highestLevel: 0,
      dreamTowerFloor: 0,
      honorLevel: 0,
      honorPoints: 0,
      serverName: DEFAULT_SERVER_NAME,
      partyPreview: [],
    };
  }
  return materializeTrainerMetrics(extractSaveSummaryTrainerMetrics(save), fallbackDisplayName);
}

/** Materialized CP formula version for `leaderboard_scores` (bump whenever `calcTrainerCp` changes). */
// v2 removed daily activity. v3 also removes release history, including already cached v2 scores.
export const LEADERBOARD_CP_FORMULA_VERSION = 3;

function upsertLeaderboardScoreInDb(
  rawDb: DatabaseSync,
  userId: number,
  slotIndex: number,
  saveVersion: number,
  quwanId: string,
  fallbackDisplayName: string,
  save: SaveSlot,
  updatedAtIso: string,
  maxDirtySeq?: number,
  opts?: { forceVersionSync?: boolean },
): void {
  if (slotIndex !== 0 && slotIndex !== 1 && slotIndex !== 2) return;
  const metrics = extractTrainerMetrics(save, fallbackDisplayName);
  const monotonicWhere = opts?.forceVersionSync
    ? ''
    : `
      WHERE excluded.save_version > leaderboard_scores.save_version
         OR (
           excluded.save_version = leaderboard_scores.save_version
           AND excluded.formula_version >= leaderboard_scores.formula_version
         )`;
  const upsertRes = rawDb
    .prepare(
      `
      INSERT INTO leaderboard_scores (
        user_id, slot_index, save_version, formula_version, quwan_id, nickname, gender, costume_id, starter_id,
        badge_count, caught_count, total_power, dream_tower_floor, honor_points, honor_level, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, slot_index) DO UPDATE SET
        save_version = excluded.save_version,
        formula_version = excluded.formula_version,
        quwan_id = excluded.quwan_id,
        nickname = excluded.nickname,
        gender = excluded.gender,
        costume_id = excluded.costume_id,
        starter_id = excluded.starter_id,
        badge_count = excluded.badge_count,
        caught_count = excluded.caught_count,
        total_power = excluded.total_power,
        dream_tower_floor = excluded.dream_tower_floor,
        honor_points = excluded.honor_points,
        honor_level = excluded.honor_level,
        updated_at = excluded.updated_at${monotonicWhere}
    `,
    )
    .run(
      userId,
      slotIndex,
      saveVersion,
      LEADERBOARD_CP_FORMULA_VERSION,
      quwanId,
      metrics.nickname,
      metrics.gender === 'F' ? 'F' : 'M',
      metrics.costumeId || 'starter_cap',
      metrics.starterId || 'youyalu',
      metrics.badgeCount,
      metrics.caughtCount,
      metrics.totalPower,
      metrics.dreamTowerFloor,
      metrics.honorPoints,
      metrics.honorLevel,
      updatedAtIso || '',
    );
  if (Number(upsertRes.changes) <= 0) {
    return;
  }
  try {
    if (maxDirtySeq !== undefined) {
      rawDb
        .prepare(
          'DELETE FROM leaderboard_dirty WHERE user_id = ? AND slot_index = ? AND dirty_seq <= ?',
        )
        .run(userId, slotIndex, maxDirtySeq);
    } else {
      rawDb
        .prepare('DELETE FROM leaderboard_dirty WHERE user_id = ? AND slot_index = ?')
        .run(userId, slotIndex);
    }
  } catch {
    // Ignore when called on a raw connection without leaderboard_dirty
  }
}

/**
 * Incrementally materialize a slot's leaderboard scores inside the caller's active transaction.
 * Safe to invoke from `AppDatabase` and `AuthoritativeActionsEngine` whenever `saves` updates.
 */
export function syncLeaderboardScoreRow(
  rawDb: DatabaseSync,
  userId: number,
  slotIndex: number,
  saveVersion: number,
  save: SaveSlot,
  updatedAtIso: string,
): void {
  const userRow = rawDb
    .prepare('SELECT quwan_id, display_name FROM users WHERE id = ? LIMIT 1')
    .get(userId) as { quwan_id: string; display_name: string } | undefined;
  if (!userRow) return;
  upsertLeaderboardScoreInDb(
    rawDb,
    userId,
    slotIndex,
    saveVersion,
    userRow.quwan_id,
    userRow.display_name,
    save,
    updatedAtIso,
  );
}

const FEEDBACK_THANKS_SENDER = '冒险协会 · 意见回音箱';
const FEEDBACK_THANKS_TITLE = '感谢你的反馈！你的建议已处理';
const FEEDBACK_THANKS_REWARD_PEARLS = 1000;
const FEEDBACK_THANKS_REWARD_STAMPS = 5;
const FEEDBACK_THANKS_REWARD_VOUCHERS = 2;

const MAX_TIMER_BATCH_ITEMS = 12;
const MAX_TIMER_META_BYTES = 512;

interface MilestoneMailTemplate {
  kind: 'welcome' | 'milestone';
  sender: string;
  title: string;
  body: string;
  rewardPearls: number;
  rewardStamps: number;
  rewardVouchers: number;
  allowCustomCopy?: boolean;
}

const MILESTONE_MAIL_TEMPLATES: Record<MilestoneMailRefKey, MilestoneMailTemplate> = {
  welcome_yuanshen: {
    kind: 'welcome',
    sender: '张博士 · 精灵研究所',
    title: '来自张博士的启程贺信',
    body: '欢迎成为源深镇的新晋精灵训练师！小屋左下角已为你开通前往「精灵庄园」的木门，记得每天去精灵召唤阵看看新伙伴，也别忘了去 15 号公路泡温泉哦！',
    rewardPearls: 1500,
    rewardStamps: 0,
    rewardVouchers: 0,
  },
  legend_clear_meicaolu: {
    kind: 'milestone',
    sender: '冒险协会 · 传说殿堂',
    title: 'S 级评价迎回【美草鹿】！',
    body: '恭喜你在传说挑战中斩获 S 级评价！#339【美草鹿】已被你的实力打动加入队伍，冒险协会特送上 3,000 珍珠贺礼！',
    rewardPearls: 3000,
    rewardStamps: 0,
    rewardVouchers: 0,
    allowCustomCopy: true,
  },
  weather_wins_3: {
    kind: 'milestone',
    sender: '冒险协会 · 气象馆',
    title: '气象馆达成 3 胜里程碑！',
    body: '太厉害啦！你在绝版精灵气象馆已累计获胜 3 场！快前往「活动大厅 → 气象馆」领取阶段好礼，这里先送上 3,000 珍珠贺礼！',
    rewardPearls: 3000,
    rewardStamps: 0,
    rewardVouchers: 0,
  },
  weather_wins_6: {
    kind: 'milestone',
    sender: '冒险协会 · 气象馆',
    title: '气象馆达成 6 胜里程碑！',
    body: '太厉害啦！你在绝版精灵气象馆已累计获胜 6 场！快前往「活动大厅 → 气象馆」领取阶段好礼，这里先送上 6,000 珍珠贺礼！',
    rewardPearls: 6000,
    rewardStamps: 0,
    rewardVouchers: 0,
  },
  weather_wins_9: {
    kind: 'milestone',
    sender: '冒险协会 · 气象馆',
    title: '气象馆达成 9 胜里程碑！',
    body: '太厉害啦！你在绝版精灵气象馆已累计获胜 9 场！快前往「活动大厅 → 气象馆」领取阶段好礼，这里先送上 9,000 珍珠贺礼！',
    rewardPearls: 9000,
    rewardStamps: 0,
    rewardVouchers: 0,
  },
};

function sanitizeMailCopy(raw: unknown, maxChars: number): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += ' ';
    } else if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  const trimmed = cleaned.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return Array.from(trimmed).slice(0, maxChars).join('');
}

function sanitizeTimerMeta(raw: unknown): { meta: Record<string, unknown>; metaJson: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { meta: {}, metaJson: '{}' };
  }
  try {
    const json = JSON.stringify(raw);
    if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_TIMER_META_BYTES) {
      return { meta: {}, metaJson: '{}' };
    }
    const reparsed = JSON.parse(json) as unknown;
    if (typeof reparsed !== 'object' || reparsed === null || Array.isArray(reparsed)) {
      return { meta: {}, metaJson: '{}' };
    }
    return { meta: reparsed as Record<string, unknown>, metaJson: json };
  } catch {
    return { meta: {}, metaJson: '{}' };
  }
}

function clampTimerDuration(
  raw: number | undefined,
  minMs: number,
  maxMs: number,
  fallbackMs: number,
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return fallbackMs;
  }
  return Math.max(minMs, Math.min(maxMs, Math.floor(raw)));
}

function resolveAuthoritativeTimerDurationMs(
  kind: ServerTimerKind,
  durationMs: number | undefined,
  meta: Record<string, unknown>,
): number {
  if (kind === 'farm_plot') {
    const cropId = typeof meta.cropId === 'string' ? meta.cropId : null;
    if (cropId === 'berry_exp') return 15_000;
    if (cropId === 'pearl_melon') return 20_000;
    if (cropId === 'iv_peach') return 30_000;
    if (cropId === 'shiny_herb') return 40_000;
    return clampTimerDuration(durationMs, 15_000, 120_000, 30_000);
  }
  if (kind === 'egg_hatch') {
    return clampTimerDuration(durationMs, 12_000, 180_000, 12_000);
  }
  const speedMode = typeof meta.speedMode === 'string' ? meta.speedMode : null;
  if (speedMode === 'classic10m') return 600_000;
  if (speedMode === 'fast30s') return 30_000;
  return clampTimerDuration(durationMs, 30_000, 600_000, 30_000);
}

export interface InsertFeedbackInput {
  userId?: number | null;
  quwanId?: string | null;
  nickname?: string | null;
  category: FeedbackCategory;
  message: string;
  mapId?: string | null;
  tutorialStep?: number | null;
  viewport?: string | null;
  userAgent?: string | null;
  recentErrors?: string[];
  attachments?: FeedbackAttachmentMeta[];
}

export interface TelemetryBatchItem {
  eventName: TelemetryEventName;
  mapId?: string | null;
  tutorialStep?: number | null;
  metaJson?: string | null;
}

export interface InsertTelemetryBatchInput {
  sessionId: string;
  userId?: number | null;
  quwanId?: string | null;
  events: TelemetryBatchItem[];
}

interface FeedbackRow {
  id: number;
  created_at: string;
  user_id: number | null;
  quwan_id: string | null;
  nickname: string | null;
  category: string;
  message: string;
  map_id: string | null;
  tutorial_step: number | null;
  viewport: string | null;
  user_agent: string | null;
  recent_errors: string | null;
  attachments_json?: string | null;
  status: string;
  closed_at?: string | null;
  resolution_note?: string | null;
}

interface PlayerMailRow {
  id: number;
  user_id: number | null;
  quwan_id: string | null;
  kind: string;
  ref_feedback_id: number | null;
  ref_key?: string | null;
  sender: string;
  title: string;
  body: string;
  reward_pearls: number;
  reward_stamps: number;
  reward_vouchers: number;
  created_at: string;
  read_at: string | null;
  claimed_at: string | null;
}

interface UserTimerRow {
  id: number;
  user_id: number;
  slot_index: number;
  kind: string;
  ref_key: string;
  started_at_ms: number;
  ready_at_ms: number;
  meta_json: string;
  claimed_at: string | null;
  updated_at: string;
}

// A SUM over no rows is NULL. Counts and change counts use the same
// conversion for SQLite numbers and bigints.
export function readCount(value: number | bigint | null | undefined): number {
  return Number(value ?? 0);
}

function buildFeedbackSnippet(raw: string, maxChars = 60): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return `${chars.slice(0, maxChars).join('')}…`;
}

function buildFeedbackThanksBody(
  message: string,
  note: string | null,
  category?: FeedbackCategory,
): string {
  const snippet = buildFeedbackSnippet(message);
  const noteSentence = note
    ? `我们的处理说明：${note}。`
    : '我们已认真核实并完成处理！';
  if (category === 'archaeology') {
    return `亲爱的训练师，感谢你通过「意见信箱 · 考古素材投稿」分享的考据资料：「${snippet}」。${noteSentence}为了感谢你帮助趣丸岛还原珍贵回忆，冒险协会特别奉上一点小小谢礼，祝你冒险愉快！`;
  }
  return `亲爱的训练师，感谢你此前通过「意见信箱」反馈：「${snippet}」。${noteSentence}为了感谢你帮助趣丸岛变得更好，冒险协会特别奉上一点小小谢礼，祝你冒险愉快！`;
}

function sanitizeFeedbackResolutionNote(raw: string | null): string | null {
  if (raw === null) return null;
  let cleaned = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += ' ';
    } else if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  const trimmed = cleaned.replace(/\s+/g, ' ').trim().slice(0, 300);
  return trimmed.length > 0 ? trimmed : null;
}

interface TelemetryEventStatRow {
  event_name: string;
  count: number;
  unique_sessions: number;
  last_24h_count: number | null;
}

interface TelemetryTotalsRow {
  total_events: number;
  total_last_24h: number | null;
  unique_sessions: number;
}

interface TelemetryErrorRow {
  id: number;
  created_at: string;
  session_id: string;
  quwan_id: string | null;
  map_id: string | null;
  tutorial_step: number | null;
  meta_json: string | null;
}

interface UserRow {
  id: number;
  quwan_id: string;
  username: string;
  display_name: string;
  password_hash: string;
}

export interface TownMirrorCandidateRecord {
  userId: number;
  quwanId: string;
  nickname: string;
  mapId: MapId;
  avatar: {
    gender: 'M' | 'F';
    costumeId: string;
    followerSpeciesId: string | null;
    followerShiny: boolean;
  };
  lastActiveAt: string;
  totalPower: number;
  badgeCount: number;
}

export interface TownMirrorSparTargetRecord {
  userId: number;
  quwanId: string;
  nickname: string;
  allowTownMirror: boolean;
  party: SpriteInstance[];
  lastActiveAt: string | null;
}

export interface PvpSlotSelection {
  readonly userId: number;
  readonly slotIndex: 0 | 1 | 2;
  readonly version: number;
}

export interface PvpSavedRoster {
  playerName: string;
  party: SpriteInstance[];
  selectedSlot: PvpSlotSelection | null;
}

interface SaveMetaRow {
  slot_index: number;
  version: number;
  player_name: string;
  server_name: string;
  map_id: string;
  starter_id: string;
  pearls: number;
  badge_count: number;
  updated_at: string;
}

interface SaveFullRow {
  version: number;
  updated_at: string;
  payload_json: string;
}

interface SaveBinaryRow extends SaveFullRow {
  payload_bin: Uint8Array | null;
  state_hash: string | null;
  last_write_id: string | null;
  last_write_hash: string | null;
  last_write_overrides: string | null;
  row_rev: number;
}

/** Schema version of `saves.summary_json` (v2 adds `cpFormulaVersion` + full `trainer` card/friend metrics). */
export const SAVE_SUMMARY_SCHEMA_VERSION = 2;

interface SaveSummaryCacheEntry {
  schemaVersion?: number;
  cpFormulaVersion?: number;
  version: number;
  updatedAt: string;
  deleteTag: string;
  gender?: 'M' | 'F';
  equippedCostumeId?: string;
  followUid?: string;
  partyPreview?: SaveSlotSummary['partyPreview'];
  trainer?: SaveSummaryTrainerMetrics;
}

interface HotSaveCacheEntry {
  version: number;
  rowRev: number;
  updatedAt: string;
  stateHashHex: string;
  payloadBin: Uint8Array;
  save: SaveSlot;
  estimatedBytes: number;
}

const SAVE_HOT_CACHE_CAP = 128;
const SAVE_HOT_CACHE_MAX_BYTES = 16 * 1024 * 1024; // 16 MiB memory ceiling for 384m container
const LEADERBOARD_BACKFILL_BATCH_SIZE = 50;
const SAVE_SUMMARY_BACKFILL_BATCH_SIZE = 50;
const SAVE_SUMMARY_SCAN_BATCH_SIZE = 200;
const SAVE_SUMMARY_METRICS_CACHE_CAP = 512;
const SAVE_SUMMARY_BATCH_QUERY_CHUNK_SIZE = 200;
const MIRROR_NULL_SUMMARY_CACHE_CAP = 512;
const SQLITE_CACHE_SIZE_KIB = -8000; // ~8 MiB SQLite page cache (+6 MiB over default 2 MiB; safe within 384 MiB container)
const TOWN_MIRROR_FIRST_BATCH_BUFFER = 24;
const TOWN_MIRROR_MAX_SCAN_MULTIPLIER = 3;

interface SaveSummaryIndexRow {
  user_id: number;
  slot_index: number;
  version: number;
  row_rev: number;
  updated_at: string;
  summary_json: string | null;
}

interface SaveSummaryMetricsCacheEntry {
  sig: string;
  rawSummaryJson: string | null;
  trainer: SaveSummaryTrainerMetrics | null;
}

interface TownMirrorSqlRow {
  user_id: number;
  slot_index: number;
  version: number;
  row_rev: number;
  quwan_id: string;
  player_name: string;
  map_id: string;
  badge_count: number;
  updated_at: string;
  summary_json: string | null;
  lb_total_power: number | null;
  lb_gender: string | null;
  lb_costume_id: string | null;
}

interface PendingSaveSummaryBackfill {
  userId: number;
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
  rowRev: number;
  expectedSummaryJson: string | null;
  summaryJson: string;
  trainer?: SaveSummaryTrainerMetrics;
}

interface MirrorNullSummaryCacheEntry {
  sig: string;
  hasParty: boolean;
  gender: 'M' | 'F';
  costumeId: string;
  followerSpeciesId: string | null;
  followerShiny: boolean;
  fallbackTotalPower: number;
}

function estimateHotSaveBytes(
  payloadBin: Uint8Array,
  save: SaveSlot,
  payloadJsonByteLen?: number,
): number {
  const objEstimate =
    payloadJsonByteLen !== undefined
      ? Math.max(payloadJsonByteLen * 2, 2048)
      : Math.max((save.party.length + save.storage.length) * 600 + 4096, payloadBin.byteLength * 4);
  return payloadBin.byteLength + objEstimate;
}

function parseStoredOverrides(raw: string | null | undefined): AuthoritativeOverrides | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as AuthoritativeOverrides;
    }
  } catch {
    // ignore corrupt stored override metadata
  }
  return undefined;
}

function toUint8Array(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return null;
}

function extractSavePreviewFields(parsed: Partial<SaveSlot>): {
  gender?: 'M' | 'F';
  equippedCostumeId?: string;
  followUid?: string;
  partyPreview?: SaveSlotSummary['partyPreview'];
} {
  let gender: 'M' | 'F' | undefined;
  let equippedCostumeId: string | undefined;
  let followUid: string | undefined;
  let partyPreview: SaveSlotSummary['partyPreview'];
  if (parsed.gender === 'M' || parsed.gender === 'F') {
    gender = parsed.gender;
  }
  if (typeof parsed.equippedCostumeId === 'string' && parsed.equippedCostumeId) {
    equippedCostumeId = parsed.equippedCostumeId;
  }
  if (typeof parsed.followUid === 'string' && parsed.followUid) {
    followUid = parsed.followUid;
  }
  if (Array.isArray(parsed.party) && parsed.party.length > 0) {
    const preview = parsed.party.slice(0, 6).flatMap((pet) => {
      if (!pet || typeof pet !== 'object') return [];
      if (typeof pet.uid !== 'string' || typeof pet.speciesId !== 'string') return [];
      const lv =
        typeof pet.level === 'number' && Number.isFinite(pet.level)
          ? Math.max(1, Math.floor(pet.level))
          : 1;
      return [
        {
          uid: pet.uid,
          speciesId: pet.speciesId,
          ...(typeof pet.displaySpeciesId === 'string' && pet.displaySpeciesId
            ? { displaySpeciesId: pet.displaySpeciesId }
            : {}),
          ...(typeof pet.nickname === 'string' && pet.nickname.trim()
            ? { nickname: pet.nickname.trim() }
            : {}),
          level: lv,
          ...(pet.isShiny ? { isShiny: true } : {}),
        },
      ];
    });
    if (preview.length > 0) {
      partyPreview = preview;
    }
  }
  return {
    ...(gender ? { gender } : {}),
    ...(equippedCostumeId ? { equippedCostumeId } : {}),
    ...(followUid ? { followUid } : {}),
    ...(partyPreview ? { partyPreview } : {}),
  };
}

function isNonNegSafeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isValidTrainerPartyPreview(raw: unknown): raw is TrainerPartyPreview[] {
  if (!Array.isArray(raw) || raw.length > 6) return false;
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const p = item as Record<string, unknown>;
    if (
      typeof p.speciesId !== 'string' ||
      p.speciesId.length === 0 ||
      typeof p.nickname !== 'string' ||
      p.nickname.length === 0 ||
      !isNonNegSafeInt(p.level) ||
      p.level < 1 ||
      p.level > 100 ||
      !isNonNegSafeInt(p.crownGrade) ||
      p.crownGrade < 1 ||
      p.crownGrade > 5 ||
      typeof p.isShiny !== 'boolean'
    ) {
      return false;
    }
  }
  return true;
}

function isValidSaveSummaryTrainerMetrics(raw: unknown): raw is SaveSummaryTrainerMetrics {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const t = raw as Record<string, unknown>;
  return (
    typeof t.playerName === 'string' &&
    (t.gender === 'M' || t.gender === 'F') &&
    typeof t.costumeId === 'string' &&
    t.costumeId.length > 0 &&
    typeof t.starterId === 'string' &&
    t.starterId.length > 0 &&
    (t.followerSpeciesId === null || typeof t.followerSpeciesId === 'string') &&
    typeof t.followerShiny === 'boolean' &&
    isNonNegSafeInt(t.badgeCount) &&
    isNonNegSafeInt(t.caughtCount) &&
    isNonNegSafeInt(t.totalPower) &&
    isNonNegSafeInt(t.highestLevel) &&
    t.highestLevel <= 100 &&
    isNonNegSafeInt(t.dreamTowerFloor) &&
    isNonNegSafeInt(t.honorLevel) &&
    isNonNegSafeInt(t.honorPoints) &&
    typeof t.serverName === 'string' &&
    t.serverName.length > 0 &&
    isValidTrainerPartyPreview(t.partyPreview)
  );
}

function parseCurrentSaveSummaryTrainer(
  summaryJson: string | null,
  expectedVersion: number,
  expectedUpdatedAt: string,
): SaveSummaryTrainerMetrics | null {
  if (typeof summaryJson !== 'string' || !summaryJson) return null;
  try {
    const parsed: unknown = JSON.parse(summaryJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const entry = parsed as Partial<SaveSummaryCacheEntry>;
    if (
      entry.schemaVersion !== SAVE_SUMMARY_SCHEMA_VERSION ||
      entry.cpFormulaVersion !== LEADERBOARD_CP_FORMULA_VERSION ||
      entry.version !== expectedVersion ||
      entry.updatedAt !== expectedUpdatedAt ||
      typeof entry.deleteTag !== 'string' ||
      entry.deleteTag.length <= 2 ||
      !isValidSaveSummaryTrainerMetrics(entry.trainer)
    ) {
      return null;
    }
    return entry.trainer;
  } catch {
    return null;
  }
}

export function buildSaveSummaryCacheJson(
  userId: number,
  slotIndex: 0 | 1 | 2,
  version: number,
  updatedAt: string,
  save: SaveSlot,
  payloadJson: string,
): string {
  const preview = extractSavePreviewFields(save);
  const trainer = extractSaveSummaryTrainerMetrics(save);
  const entry: SaveSummaryCacheEntry = {
    schemaVersion: SAVE_SUMMARY_SCHEMA_VERSION,
    cpFormulaVersion: LEADERBOARD_CP_FORMULA_VERSION,
    version,
    updatedAt,
    deleteTag: slotDeleteTag(userId, slotIndex, { version, updated_at: updatedAt, payload_json: payloadJson }),
    ...preview,
    trainer,
  };
  return JSON.stringify(entry);
}

/**
 * Prepare consistent dual-write columns (`payload_bin`, `state_hash`, `summary_json`) for any
 * server-authoritative `saves` UPDATE so `tr_saves_invalidate_on_external_update` does not clear
 * `summary_json` or binary snapshots when `dual_write_gen` increments.
 */
export function prepareSaveDualWriteArtifacts(
  userId: number,
  slotIndex: 0 | 1 | 2,
  version: number,
  updatedAt: string,
  save: SaveSlot,
  payloadJson: string,
): {
  payloadBin: Uint8Array | null;
  stateHash: string | null;
  summaryJson: string;
} {
  let payloadBin: Uint8Array | null;
  let stateHash: string | null;
  try {
    const encoded = encodeSnapshot(save);
    payloadBin = encoded.frame;
    stateHash = encoded.stateHashHex;
  } catch {
    // Synthetic partial saves in direct DB unit tests keep payload_bin NULL safely.
    payloadBin = null;
    stateHash = null;
  }
  const summaryJson = buildSaveSummaryCacheJson(
    userId,
    slotIndex,
    version,
    updatedAt,
    save,
    payloadJson,
  );
  return { payloadBin, stateHash, summaryJson };
}

// A slot index can be reused for another character. Include the exact
// stored payload (notably the starter UID) even when names and timestamps match.
function slotDeleteTag(userId: number, index: number, row: SaveFullRow): string {
  const digest = crypto.createHash('sha256')
    .update(`${userId}:${index}:${row.version}:${row.updated_at}:`)
    .update(row.payload_json)
    .digest('base64url');
  return `"${digest}"`;
}

export class AppDatabase {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private readonly summaryMetricsCache = new Map<string, SaveSummaryMetricsCacheEntry>();
  private readonly saveHotCache = new Map<string, HotSaveCacheEntry>();
  private readonly mirrorNullSummaryCache = new Map<string, MirrorNullSummaryCacheEntry>();
  private saveHotCacheBytes = 0;
  private townMirrorPrefsRevision = 0;

  constructor(dbPath: string, now: () => number = Date.now) {
    this.now = now;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath, { timeout: 5000 });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA cache_size = ${SQLITE_CACHE_SIZE_KIB};
      PRAGMA temp_store = MEMORY;
    `);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quwan_id TEXT NOT NULL UNIQUE,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        replaced_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS saves (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        slot_index INTEGER NOT NULL CHECK (slot_index IN (0, 1, 2)),
        version INTEGER NOT NULL DEFAULT 1,
        player_name TEXT NOT NULL,
        server_name TEXT NOT NULL,
        map_id TEXT NOT NULL,
        starter_id TEXT NOT NULL,
        pearls INTEGER NOT NULL DEFAULT 0,
        badge_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (user_id, slot_index)
      );

      CREATE TABLE IF NOT EXISTS leaderboard_dirty (
        user_id INTEGER NOT NULL,
        slot_index INTEGER NOT NULL,
        dirty_seq INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (user_id, slot_index)
      );

      CREATE TRIGGER IF NOT EXISTS tr_saves_lb_dirty_ins
      AFTER INSERT ON saves
      BEGIN
        INSERT INTO leaderboard_dirty (user_id, slot_index, dirty_seq)
        VALUES (NEW.user_id, NEW.slot_index, 1)
        ON CONFLICT(user_id, slot_index) DO UPDATE
          SET dirty_seq = leaderboard_dirty.dirty_seq + 1;
      END;

      CREATE TRIGGER IF NOT EXISTS tr_saves_lb_dirty_upd
      AFTER UPDATE OF payload_json, version, player_name, pearls, badge_count, updated_at ON saves
      BEGIN
        INSERT INTO leaderboard_dirty (user_id, slot_index, dirty_seq)
        VALUES (NEW.user_id, NEW.slot_index, 1)
        ON CONFLICT(user_id, slot_index) DO UPDATE
          SET dirty_seq = leaderboard_dirty.dirty_seq + 1;
      END;

      CREATE TRIGGER IF NOT EXISTS tr_saves_lb_dirty_del
      AFTER DELETE ON saves
      BEGIN
        INSERT INTO leaderboard_dirty (user_id, slot_index, dirty_seq)
        VALUES (OLD.user_id, OLD.slot_index, 1)
        ON CONFLICT(user_id, slot_index) DO UPDATE
          SET dirty_seq = leaderboard_dirty.dirty_seq + 1;
      END;

      CREATE TABLE IF NOT EXISTS leaderboard_scores (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        slot_index INTEGER NOT NULL CHECK (slot_index IN (0, 1, 2)),
        save_version INTEGER NOT NULL DEFAULT 0,
        formula_version INTEGER NOT NULL DEFAULT 1,
        quwan_id TEXT NOT NULL,
        nickname TEXT NOT NULL,
        gender TEXT NOT NULL CHECK (gender IN ('M', 'F')),
        costume_id TEXT NOT NULL,
        starter_id TEXT NOT NULL,
        badge_count INTEGER NOT NULL DEFAULT 0,
        caught_count INTEGER NOT NULL DEFAULT 0,
        total_power INTEGER NOT NULL DEFAULT 0,
        dream_tower_floor INTEGER NOT NULL DEFAULT 0,
        honor_points INTEGER NOT NULL DEFAULT 0,
        honor_level INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, slot_index)
      );
      CREATE INDEX IF NOT EXISTS idx_lb_power
        ON leaderboard_scores(total_power DESC, badge_count DESC, user_id ASC);
      CREATE INDEX IF NOT EXISTS idx_lb_pokedex
        ON leaderboard_scores(caught_count DESC, badge_count DESC, total_power DESC, user_id ASC);
      CREATE INDEX IF NOT EXISTS idx_lb_tower
        ON leaderboard_scores(dream_tower_floor DESC, badge_count DESC, total_power DESC, user_id ASC);
      CREATE INDEX IF NOT EXISTS idx_lb_honor
        ON leaderboard_scores(honor_points DESC, badge_count DESC, total_power DESC, user_id ASC);

      CREATE TABLE IF NOT EXISTS retired_save_slots (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        slot_index INTEGER NOT NULL CHECK (slot_index IN (0, 1, 2)),
        last_version INTEGER NOT NULL CHECK (last_version > 0),
        PRIMARY KEY (user_id, slot_index)
      );

      CREATE TABLE IF NOT EXISTS feedback_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        user_id INTEGER,
        quwan_id TEXT,
        nickname TEXT,
        category TEXT NOT NULL CHECK (category IN ('ui', 'bug', 'suggestion', 'praise', 'archaeology')),
        message TEXT NOT NULL,
        map_id TEXT,
        tutorial_step INTEGER,
        viewport TEXT,
        user_agent TEXT,
        recent_errors TEXT,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'open',
        closed_at TEXT,
        resolution_note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback_items(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback_items(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS player_mails (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        quwan_id TEXT,
        kind TEXT NOT NULL DEFAULT 'feedback_thanks',
        ref_feedback_id INTEGER,
        ref_key TEXT,
        sender TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        reward_pearls INTEGER NOT NULL DEFAULT 0,
        reward_stamps INTEGER NOT NULL DEFAULT 0,
        reward_vouchers INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        read_at TEXT,
        claimed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_player_mails_user ON player_mails(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_player_mails_quwan ON player_mails(quwan_id, created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_player_mails_feedback_unique
        ON player_mails(ref_feedback_id) WHERE ref_feedback_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS user_timers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        slot_index INTEGER NOT NULL CHECK (slot_index IN (0, 1, 2)),
        kind TEXT NOT NULL CHECK (kind IN ('farm_plot', 'egg_hatch', 'hotspring_soak')),
        ref_key TEXT NOT NULL,
        started_at_ms INTEGER NOT NULL,
        ready_at_ms INTEGER NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}',
        claimed_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, slot_index, kind, ref_key)
      );
      CREATE INDEX IF NOT EXISTS idx_user_timers_lookup
        ON user_timers(user_id, slot_index, kind);

      CREATE TABLE IF NOT EXISTS telemetry_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        session_id TEXT NOT NULL,
        user_id INTEGER,
        quwan_id TEXT,
        event_name TEXT NOT NULL,
        map_id TEXT,
        tutorial_step INTEGER,
        meta_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_telemetry_created_at ON telemetry_events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_telemetry_event_created ON telemetry_events(event_name, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_telemetry_session ON telemetry_events(session_id);

      CREATE TABLE IF NOT EXISTS friendships (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_low_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_high_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_low_id, user_high_id)
      );
      CREATE INDEX IF NOT EXISTS idx_friendships_low ON friendships(user_low_id, status);
      CREATE INDEX IF NOT EXISTS idx_friendships_high ON friendships(user_high_id, status);

      CREATE TABLE IF NOT EXISTS friend_visit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        host_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        visitor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        visitor_quwan_id TEXT NOT NULL,
        visitor_nickname TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('water_farm', 'like_home')),
        visit_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(host_user_id, visitor_user_id, visit_date)
      );
      CREATE INDEX IF NOT EXISTS idx_friend_visit_logs_host ON friend_visit_logs(host_user_id, id DESC);
    `);

    // Idempotent online migration for existing databases created before screenshot attachments / status closure metadata
    const fbCols = this.db.prepare('PRAGMA table_info(feedback_items)').all() as Array<{ name: string }>;
    if (!fbCols.some((c) => c.name === 'attachments_json')) {
      this.db.exec("ALTER TABLE feedback_items ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'");
    }
    if (!fbCols.some((c) => c.name === 'closed_at')) {
      this.db.exec('ALTER TABLE feedback_items ADD COLUMN closed_at TEXT');
    }
    if (!fbCols.some((c) => c.name === 'resolution_note')) {
      this.db.exec('ALTER TABLE feedback_items ADD COLUMN resolution_note TEXT');
    }

    // Idempotent online migration: widen feedback_items.category CHECK to allow 'archaeology'
    const fbSchemaRow = this.db
      .prepare("SELECT sql FROM main.sqlite_master WHERE type = 'table' AND name = 'feedback_items'")
      .get() as { sql?: string } | undefined;
    const fbSchemaSql = fbSchemaRow?.sql ?? '';
    if (fbSchemaSql && /CHECK\s*\(/i.test(fbSchemaSql) && !fbSchemaSql.includes("'archaeology'")) {
      const fkRow = this.db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
      const restoreForeignKeys = Number(fkRow?.foreign_keys ?? 1) !== 0;
      if (restoreForeignKeys) {
        this.db.exec('PRAGMA foreign_keys = OFF');
      }
      try {
        this.db.exec('BEGIN IMMEDIATE');
        try {
          let prevSeq = 0;
          const hasSeqTable = this.db
            .prepare("SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'")
            .get();
          if (hasSeqTable) {
            const seqRow = this.db
              .prepare("SELECT seq FROM main.sqlite_sequence WHERE name = 'feedback_items'")
              .get() as { seq?: number } | undefined;
            prevSeq = Number(seqRow?.seq ?? 0);
          }
          this.db.exec(`
            DROP TABLE IF EXISTS main.feedback_items_migrated;
            CREATE TABLE main.feedback_items_migrated (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              created_at TEXT NOT NULL,
              user_id INTEGER,
              quwan_id TEXT,
              nickname TEXT,
              category TEXT NOT NULL CHECK (category IN ('ui', 'bug', 'suggestion', 'praise', 'archaeology')),
              message TEXT NOT NULL,
              map_id TEXT,
              tutorial_step INTEGER,
              viewport TEXT,
              user_agent TEXT,
              recent_errors TEXT,
              attachments_json TEXT NOT NULL DEFAULT '[]',
              status TEXT NOT NULL DEFAULT 'open',
              closed_at TEXT,
              resolution_note TEXT
            );
            INSERT INTO main.feedback_items_migrated (
              id, created_at, user_id, quwan_id, nickname, category, message,
              map_id, tutorial_step, viewport, user_agent, recent_errors,
              attachments_json, status, closed_at, resolution_note
            )
            SELECT
              id, COALESCE(created_at, ''), user_id, quwan_id, nickname, category, message,
              map_id, tutorial_step, viewport, user_agent, recent_errors,
              COALESCE(attachments_json, '[]'), COALESCE(status, 'open'), closed_at, resolution_note
            FROM main.feedback_items;
            DROP TABLE main.feedback_items;
            ALTER TABLE main.feedback_items_migrated RENAME TO feedback_items;
            CREATE INDEX IF NOT EXISTS main.idx_feedback_created_at ON feedback_items(created_at DESC);
            CREATE INDEX IF NOT EXISTS main.idx_feedback_status ON feedback_items(status, created_at DESC);
          `);
          if (prevSeq > 0) {
            const seqAfter = this.db
              .prepare("SELECT seq FROM main.sqlite_sequence WHERE name = 'feedback_items'")
              .get() as { seq?: number } | undefined;
            if (!seqAfter) {
              this.db.prepare("INSERT INTO main.sqlite_sequence (name, seq) VALUES ('feedback_items', ?)").run(prevSeq);
            } else if (Number(seqAfter.seq ?? 0) < prevSeq) {
              this.db.prepare("UPDATE main.sqlite_sequence SET seq = ? WHERE name = 'feedback_items'").run(prevSeq);
            }
          }
          const fkViolations = this.db.prepare('PRAGMA main.foreign_key_check').all();
          if (fkViolations.length > 0) {
            throw new Error(
              `feedback_items migration foreign_key_check failed: ${JSON.stringify(fkViolations.slice(0, 5))}`,
            );
          }
          this.db.exec('COMMIT');
        } catch (err) {
          try {
            this.db.exec('ROLLBACK');
          } catch {
            // ignore rollback error if transaction already aborted
          }
          throw err;
        }
      } finally {
        if (restoreForeignKeys) {
          this.db.exec('PRAGMA foreign_keys = ON');
        }
      }
    }

    // Idempotent online migration for single-active-session tracking
    const sessionCols = this.db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
    if (!sessionCols.some((c) => c.name === 'replaced_at')) {
      this.db.exec('ALTER TABLE sessions ADD COLUMN replaced_at TEXT');
    }

    // Idempotent online migration for player_mails.ref_key + per-user milestone uniqueness
    const mailCols = this.db.prepare('PRAGMA table_info(player_mails)').all() as Array<{ name: string }>;
    if (!mailCols.some((c) => c.name === 'ref_key')) {
      this.db.exec('ALTER TABLE player_mails ADD COLUMN ref_key TEXT');
    }
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_player_mails_user_ref_key
        ON player_mails(user_id, ref_key) WHERE user_id IS NOT NULL AND ref_key IS NOT NULL;
    `);

    // Idempotent online migration for monotonic leaderboard_dirty.dirty_seq & UPSERT triggers
    const lbDirtyCols = this.db.prepare('PRAGMA table_info(leaderboard_dirty)').all() as Array<{ name: string }>;
    if (!lbDirtyCols.some((c) => c.name === 'dirty_seq')) {
      this.db.exec('ALTER TABLE leaderboard_dirty ADD COLUMN dirty_seq INTEGER NOT NULL DEFAULT 1');
    }
    this.db.exec(`
      DROP TRIGGER IF EXISTS tr_saves_lb_dirty_ins;
      DROP TRIGGER IF EXISTS tr_saves_lb_dirty_upd;
      DROP TRIGGER IF EXISTS tr_saves_lb_dirty_del;
      CREATE TRIGGER tr_saves_lb_dirty_ins
      AFTER INSERT ON saves
      BEGIN
        INSERT INTO leaderboard_dirty (user_id, slot_index, dirty_seq)
        VALUES (NEW.user_id, NEW.slot_index, 1)
        ON CONFLICT(user_id, slot_index) DO UPDATE
          SET dirty_seq = leaderboard_dirty.dirty_seq + 1;
      END;
      CREATE TRIGGER tr_saves_lb_dirty_upd
      AFTER UPDATE OF payload_json, version, player_name, pearls, badge_count, updated_at ON saves
      BEGIN
        INSERT INTO leaderboard_dirty (user_id, slot_index, dirty_seq)
        VALUES (NEW.user_id, NEW.slot_index, 1)
        ON CONFLICT(user_id, slot_index) DO UPDATE
          SET dirty_seq = leaderboard_dirty.dirty_seq + 1;
      END;
      CREATE TRIGGER tr_saves_lb_dirty_del
      AFTER DELETE ON saves
      BEGIN
        INSERT INTO leaderboard_dirty (user_id, slot_index, dirty_seq)
        VALUES (OLD.user_id, OLD.slot_index, 1)
        ON CONFLICT(user_id, slot_index) DO UPDATE
          SET dirty_seq = leaderboard_dirty.dirty_seq + 1;
      END;
    `);

    // Idempotent online migration for Wave 1B binary delta save dual-write columns + persistent invalidation trigger
    const saveCols = this.db.prepare('PRAGMA table_info(saves)').all() as Array<{ name: string }>;
    if (!saveCols.some((c) => c.name === 'payload_bin')) {
      this.db.exec('ALTER TABLE saves ADD COLUMN payload_bin BLOB');
    }
    if (!saveCols.some((c) => c.name === 'state_hash')) {
      this.db.exec('ALTER TABLE saves ADD COLUMN state_hash TEXT');
    }
    if (!saveCols.some((c) => c.name === 'last_write_id')) {
      this.db.exec('ALTER TABLE saves ADD COLUMN last_write_id TEXT');
    }
    if (!saveCols.some((c) => c.name === 'last_write_hash')) {
      this.db.exec('ALTER TABLE saves ADD COLUMN last_write_hash TEXT');
    }
    if (!saveCols.some((c) => c.name === 'last_write_overrides')) {
      this.db.exec('ALTER TABLE saves ADD COLUMN last_write_overrides TEXT');
    }
    if (!saveCols.some((c) => c.name === 'summary_json')) {
      this.db.exec('ALTER TABLE saves ADD COLUMN summary_json TEXT');
    }
    if (!saveCols.some((c) => c.name === 'dual_write_gen')) {
      this.db.exec('ALTER TABLE saves ADD COLUMN dual_write_gen INTEGER NOT NULL DEFAULT 0');
    }
    if (!saveCols.some((c) => c.name === 'row_rev')) {
      this.db.exec('ALTER TABLE saves ADD COLUMN row_rev INTEGER NOT NULL DEFAULT 0');
    }
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_saves_updated_at
        ON saves(updated_at DESC, user_id ASC, slot_index ASC, version, row_rev, player_name, map_id, badge_count, summary_json);
      CREATE INDEX IF NOT EXISTS idx_saves_user_summary
        ON saves(user_id ASC, updated_at DESC, slot_index ASC, version, row_rev, player_name, map_id, badge_count, summary_json);
    `);
    this.db.exec(`
      DROP TRIGGER IF EXISTS tr_saves_invalidate_bin_on_legacy_json_update;
      DROP TRIGGER IF EXISTS tr_saves_invalidate_on_external_update;
      CREATE TRIGGER tr_saves_invalidate_on_external_update
      AFTER UPDATE OF payload_json, payload_bin, version, updated_at, player_name, server_name, map_id, starter_id, pearls, badge_count ON saves
      WHEN NEW.dual_write_gen = OLD.dual_write_gen
       AND (
         NEW.payload_json IS NOT OLD.payload_json
         OR NEW.version IS NOT OLD.version
         OR NEW.updated_at IS NOT OLD.updated_at
         OR NEW.player_name IS NOT OLD.player_name
         OR NEW.server_name IS NOT OLD.server_name
         OR NEW.map_id IS NOT OLD.map_id
         OR NEW.starter_id IS NOT OLD.starter_id
         OR NEW.pearls IS NOT OLD.pearls
         OR NEW.badge_count IS NOT OLD.badge_count
         OR (NEW.payload_bin IS NULL AND (
              NEW.state_hash IS NOT NULL
           OR NEW.summary_json IS NOT NULL
           OR NEW.last_write_id IS NOT NULL
           OR NEW.last_write_hash IS NOT NULL
           OR NEW.last_write_overrides IS NOT NULL
         ))
         OR (NEW.payload_bin IS NOT OLD.payload_bin AND NEW.payload_bin IS NOT NULL)
       )
      BEGIN
        UPDATE saves
        SET payload_bin = NULL,
            state_hash = NULL,
            last_write_id = NULL,
            last_write_hash = NULL,
            last_write_overrides = NULL,
            summary_json = NULL,
            row_rev = OLD.row_rev + 1
        WHERE user_id = NEW.user_id AND slot_index = NEW.slot_index;
      END;
    `);

    // Dedicated per-user town offline mirror opt-in preferences (preserves legacy 7-column `users` table untouched)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS main.user_town_mirror_prefs (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        allow_town_mirror INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS main.town_mirror_spar_rewards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        challenger_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reward_date TEXT NOT NULL,
        match_id TEXT NOT NULL,
        pearls_granted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE (challenger_user_id, target_user_id, reward_date)
      );
      CREATE INDEX IF NOT EXISTS main.idx_town_mirror_rewards_day
        ON town_mirror_spar_rewards(challenger_user_id, reward_date);

      CREATE TABLE IF NOT EXISTS holiday_event_grants (
        user_id INTEGER NOT NULL,
        event_key TEXT NOT NULL,
        qualified_at INTEGER NOT NULL,
        claimed_at INTEGER,
        claimed_slot_index INTEGER,
        claimed_pet_uid TEXT,
        PRIMARY KEY (user_id, event_key)
      );
    `);

    // v0.4 feature schemas (idempotent CREATE TABLE IF NOT EXISTS)
    initPvpSchema(this.db);
    initQuotaSchema(this.db);
    initOpsSchema(this.db);

    // Idempotent online migration for leaderboard_scores.formula_version (CP formula bumps)
    const lbScoreCols = this.db.prepare('PRAGMA table_info(leaderboard_scores)').all() as Array<{ name: string }>;
    if (!lbScoreCols.some((c) => c.name === 'formula_version')) {
      this.db.exec('ALTER TABLE leaderboard_scores ADD COLUMN formula_version INTEGER NOT NULL DEFAULT 1');
    }

    // Invalidate leaderboard_scores.formula_version whenever saves is updated/inserted so that
    // even if the server rolls back to an older build (whose upsert omits formula_version),
    // any save written under the rollback leaves formula_version = 0 and is cleanly recomputed on re-upgrade.
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS tr_saves_lb_formula_ins
      AFTER INSERT ON saves
      BEGIN
        UPDATE leaderboard_scores
        SET formula_version = 0
        WHERE user_id = NEW.user_id AND slot_index = NEW.slot_index;
      END;

      CREATE TRIGGER IF NOT EXISTS tr_saves_lb_formula_upd
      AFTER UPDATE OF payload_json, version, player_name, pearls, badge_count, updated_at ON saves
      BEGIN
        UPDATE leaderboard_scores
        SET formula_version = 0
        WHERE user_id = NEW.user_id AND slot_index = NEW.slot_index;
      END;
    `);

    // Idempotent batched startup backfill for materialized leaderboard_scores (never mutates saves).
    this.backfillLeaderboardScores();

    // Idempotent batched startup backfill for legacy saves.summary_json (never mutates payload_json or updated_at).
    this.backfillSaveSummaries();
  }

  private backfillSaveSummaries(): void {
    // Walk covering index `idx_saves_user_summary` (zero payload_json reads for rows already at current v2 schema).
    const scanStmt = this.db.prepare(`
      SELECT
        s.user_id,
        s.slot_index,
        s.version,
        s.updated_at,
        s.row_rev,
        s.summary_json
      FROM saves s
      CROSS JOIN users u ON u.id = s.user_id
      WHERE s.user_id > ?
        AND +s.slot_index IN (0, 1, 2)
      ORDER BY s.user_id ASC, s.updated_at DESC, s.slot_index ASC
      LIMIT ?
    `);
    const freshRowStmt = this.db.prepare(`
      SELECT version, updated_at, row_rev, payload_json, summary_json
      FROM saves
      WHERE user_id = ? AND slot_index = ?
      LIMIT 1
    `);
    const updateStmt = this.db.prepare(`
      UPDATE saves
      SET summary_json = ?
      WHERE user_id = ?
        AND slot_index = ?
        AND version = ?
        AND updated_at = ?
        AND row_rev = ?
        AND summary_json IS ?
    `);

    const flushKeys = (keys: Array<{ userId: number; slotIndex: 0 | 1 | 2 }>): void => {
      if (keys.length === 0) return;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const key of keys) {
          const fresh = freshRowStmt.get(key.userId, key.slotIndex) as
            | {
                version: number;
                updated_at: string;
                row_rev: number;
                payload_json: string;
                summary_json: string | null;
              }
            | undefined;
          if (!fresh) continue;
          if (parseCurrentSaveSummaryTrainer(fresh.summary_json, fresh.version, fresh.updated_at) !== null) {
            continue;
          }
          let parsed: SaveSlot | null = null;
          try {
            const raw = JSON.parse(fresh.payload_json) as unknown;
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
              parsed = raw as SaveSlot;
            }
          } catch {
            parsed = null;
          }
          if (!parsed) continue;
          const summaryJson = buildSaveSummaryCacheJson(
            key.userId,
            key.slotIndex,
            fresh.version,
            fresh.updated_at,
            parsed,
            fresh.payload_json,
          );
          updateStmt.run(
            summaryJson,
            key.userId,
            key.slotIndex,
            fresh.version,
            fresh.updated_at,
            fresh.row_rev,
            fresh.summary_json,
          );
        }
        this.db.exec('COMMIT');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    };

    let lastUserId = -1;
    let pendingKeys: Array<{ userId: number; slotIndex: 0 | 1 | 2 }> = [];
    for (;;) {
      const scanned = scanStmt.all(
        lastUserId,
        SAVE_SUMMARY_SCAN_BATCH_SIZE,
      ) as unknown as SaveSummaryIndexRow[];
      if (scanned.length === 0) break;

      let effective = scanned;
      if (scanned.length === SAVE_SUMMARY_SCAN_BATCH_SIZE) {
        const tailUserId = scanned[scanned.length - 1]!.user_id;
        if (scanned[0]!.user_id < tailUserId) {
          let cut = scanned.length;
          while (cut > 0 && scanned[cut - 1]!.user_id === tailUserId) {
            cut -= 1;
          }
          effective = scanned.slice(0, cut);
        }
      }

      for (const row of effective) {
        lastUserId = row.user_id;
        const slotIdx = parseSlotIndex(row.slot_index);
        if (slotIdx === null) continue;
        if (parseCurrentSaveSummaryTrainer(row.summary_json, row.version, row.updated_at) !== null) {
          continue;
        }
        pendingKeys.push({ userId: row.user_id, slotIndex: slotIdx });
        if (pendingKeys.length >= SAVE_SUMMARY_BACKFILL_BATCH_SIZE) {
          flushKeys(pendingKeys);
          pendingKeys = [];
        }
      }

      if (scanned.length < SAVE_SUMMARY_SCAN_BATCH_SIZE) break;
    }

    if (pendingKeys.length > 0) {
      flushKeys(pendingKeys);
    }
  }

  private backfillLeaderboardScores(): void {
    const hasOrphans = this.db
      .prepare(
        `
        SELECT 1 FROM leaderboard_scores l
        WHERE NOT EXISTS (
          SELECT 1 FROM saves s WHERE s.user_id = l.user_id AND s.slot_index = l.slot_index
        )
        LIMIT 1
      `,
      )
      .get();

    if (hasOrphans) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(`
          DELETE FROM leaderboard_scores
          WHERE NOT EXISTS (
            SELECT 1 FROM saves s
            WHERE s.user_id = leaderboard_scores.user_id
              AND s.slot_index = leaderboard_scores.slot_index
          )
        `);
        this.db.exec('COMMIT');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    }

    const batchStmt = this.db.prepare(`
      SELECT
        s.user_id,
        s.slot_index
      FROM saves s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN leaderboard_scores l
        ON l.user_id = s.user_id AND l.slot_index = s.slot_index
      WHERE s.slot_index IN (0, 1, 2)
        AND (s.user_id > ? OR (s.user_id = ? AND s.slot_index > ?))
        AND (l.user_id IS NULL OR l.save_version != s.version OR l.formula_version != ?)
      ORDER BY s.user_id ASC, s.slot_index ASC
      LIMIT ?
    `);

    const freshRowStmt = this.db.prepare(`
      SELECT
        u.quwan_id,
        u.display_name,
        s.version,
        s.updated_at,
        s.payload_json,
        l.save_version AS lb_save_version,
        l.formula_version AS lb_formula_version,
        d.dirty_seq AS dirty_seq
      FROM saves s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN leaderboard_scores l
        ON l.user_id = s.user_id AND l.slot_index = s.slot_index
      LEFT JOIN leaderboard_dirty d
        ON d.user_id = s.user_id AND d.slot_index = s.slot_index
      WHERE s.user_id = ? AND s.slot_index = ?
      LIMIT 1
    `);

    let lastUserId = -1;
    let lastSlotIndex = -1;
    for (;;) {
      const batch = batchStmt.all(
        lastUserId,
        lastUserId,
        lastSlotIndex,
        LEADERBOARD_CP_FORMULA_VERSION,
        LEADERBOARD_BACKFILL_BATCH_SIZE,
      ) as Array<{
        user_id: number;
        slot_index: number;
      }>;
      if (batch.length === 0) break;

      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const key of batch) {
          lastUserId = key.user_id;
          lastSlotIndex = key.slot_index;
          // Re-read the live saves/leaderboard/dirty state INSIDE BEGIN IMMEDIATE so any concurrent
          // writer between the scan and lock acquisition is never overwritten with stale snapshot data.
          const fresh = freshRowStmt.get(key.user_id, key.slot_index) as
            | {
                quwan_id: string;
                display_name: string;
                version: number;
                updated_at: string;
                payload_json: string;
                lb_save_version: number | null;
                lb_formula_version: number | null;
                dirty_seq: number | null;
              }
            | undefined;
          if (!fresh) continue;
          if (
            fresh.lb_save_version === fresh.version &&
            fresh.lb_formula_version === LEADERBOARD_CP_FORMULA_VERSION
          ) {
            continue;
          }
          let parsed: SaveSlot | null = null;
          try {
            const raw = JSON.parse(fresh.payload_json) as unknown;
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
              parsed = raw as SaveSlot;
            }
          } catch {
            parsed = null;
          }
          if (!parsed) continue;
          upsertLeaderboardScoreInDb(
            this.db,
            key.user_id,
            key.slot_index,
            fresh.version,
            fresh.quwan_id,
            fresh.display_name,
            parsed,
            fresh.updated_at,
            fresh.dirty_seq ?? undefined,
            { forceVersionSync: true },
          );
        }
        this.db.exec('COMMIT');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }

      if (batch.length < LEADERBOARD_BACKFILL_BATCH_SIZE) break;
    }

    this.syncDirtyLeaderboardScores();
  }

  getRawDb(): DatabaseSync {
    return this.db;
  }

  close(): void {
    this.db.close();
  }

  private generateUniqueQuwanId(): string {
    const stmt = this.db.prepare('SELECT 1 FROM users WHERE quwan_id = ? OR username = ?');
    for (let attempt = 0; attempt < 64; attempt++) {
      const candidate = String(crypto.randomInt(10_000_000, 100_000_000));
      const existing = stmt.get(candidate, candidate);
      if (!existing) {
        return candidate;
      }
    }
    throw new Error('Failed to allocate unique 8-digit quwanId');
  }

  createUser(input: {
    username: unknown;
    password: unknown;
    preferredQuwanId?: unknown;
  }): CreateUserResult {
    const validated = this.validateNewUserInput(input);
    if (!validated.ok) return validated;
    const passwordHash = hashPassword(validated.password);
    return this.insertPreparedUser(validated.username, validated.quwanId, passwordHash);
  }

  async createUserAsync(input: {
    username: unknown;
    password: unknown;
    preferredQuwanId?: unknown;
  }): Promise<CreateUserResult> {
    const validated = this.validateNewUserInput(input);
    if (!validated.ok) return validated;
    // Hash password off the event loop and outside the SQLite write transaction.
    const passwordHash = await hashPasswordAsync(validated.password);
    return this.insertPreparedUser(validated.username, validated.quwanId, passwordHash);
  }

  private validateNewUserInput(input: {
    username: unknown;
    password: unknown;
    preferredQuwanId?: unknown;
  }):
    | { ok: true; username: string; password: string; quwanId: string }
    | { ok: false; status: 400 | 409; error: string; message: string } {
    const usernameRes = validateUsername(input.username);
    if (!usernameRes.ok) {
      return { ok: false, status: 400, error: 'INVALID_USERNAME', message: usernameRes.error };
    }
    const passwordRes = validatePassword(input.password);
    if (!passwordRes.ok) {
      return { ok: false, status: 400, error: 'INVALID_PASSWORD', message: passwordRes.error };
    }

    const username = usernameRes.value;
    let quwanId: string;

    if (input.preferredQuwanId !== undefined && input.preferredQuwanId !== '') {
      const qidRes = validateQuwanId(input.preferredQuwanId);
      if (!qidRes.ok) {
        return { ok: false, status: 400, error: 'INVALID_QUWAN_ID', message: qidRes.error };
      }
      quwanId = qidRes.value;
    } else {
      quwanId = this.generateUniqueQuwanId();
    }

    return { ok: true, username, password: passwordRes.value, quwanId };
  }

  private insertPreparedUser(
    username: string,
    quwanId: string,
    passwordHash: string,
  ): CreateUserResult {
    const createdAt = new Date(this.now()).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const dupUser = this.db
        .prepare('SELECT id, username, quwan_id FROM users WHERE username = ? OR quwan_id = ?')
        .get(username, username);
      if (dupUser) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'USERNAME_TAKEN',
          message: '该账号名已被注册，请更换后再试',
        };
      }

      const dupQid = this.db
        .prepare('SELECT id FROM users WHERE quwan_id = ? OR (username = ? AND ? != ?)')
        .get(quwanId, quwanId, username, quwanId);
      if (dupQid) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'QUWAN_ID_TAKEN',
          message: '该趣丸号已被占用',
        };
      }

      const insert = this.db.prepare(`
        INSERT INTO users (quwan_id, username, display_name, password_hash, created_at, last_login_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const info = insert.run(quwanId, username, username, passwordHash, createdAt, createdAt);
      this.db.exec('COMMIT');

      const id = Number(info.lastInsertRowid);
      return {
        ok: true,
        user: {
          id,
          quwanId,
          username,
          displayName: username,
          allowTownMirror: true,
        },
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
        return {
          ok: false,
          status: 409,
          error: 'ACCOUNT_EXISTS',
          message: '账号或趣丸号已存在',
        };
      }
      throw err;
    }
  }

  verifyLogin(identifierRaw: unknown, passwordRaw: unknown): AuthUser | null {
    if (typeof identifierRaw !== 'string' || typeof passwordRaw !== 'string') {
      return null;
    }
    const identifier = identifierRaw.trim();
    if (!identifier || passwordRaw.length === 0 || passwordRaw.length > 128) {
      return null;
    }

    const row = this.db
      .prepare(
        `SELECT u.id, u.quwan_id, u.username, u.display_name, u.password_hash,
                COALESCE(p.allow_town_mirror, 1) AS allow_town_mirror
         FROM users u
         LEFT JOIN user_town_mirror_prefs p ON p.user_id = u.id
         WHERE u.username = ? OR u.quwan_id = ?
         LIMIT 1`,
      )
      .get(identifier, identifier) as (UserRow & { allow_town_mirror?: number | null }) | undefined;

    if (!row) {
      return null;
    }

    if (!verifyPassword(passwordRaw, row.password_hash)) {
      return null;
    }

    const loginAt = new Date(this.now()).toISOString();
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(loginAt, row.id);

    return {
      id: row.id,
      quwanId: row.quwan_id,
      username: row.username,
      displayName: row.display_name,
      allowTownMirror: row.allow_town_mirror !== 0,
    };
  }

  async verifyLoginAsync(identifierRaw: unknown, passwordRaw: unknown): Promise<AuthUser | null> {
    if (typeof identifierRaw !== 'string' || typeof passwordRaw !== 'string') {
      return null;
    }
    const identifier = identifierRaw.trim();
    if (!identifier || passwordRaw.length === 0 || passwordRaw.length > 128) {
      return null;
    }

    const row = this.db
      .prepare(
        `SELECT u.id, u.quwan_id, u.username, u.display_name, u.password_hash,
                COALESCE(p.allow_town_mirror, 1) AS allow_town_mirror
         FROM users u
         LEFT JOIN user_town_mirror_prefs p ON p.user_id = u.id
         WHERE u.username = ? OR u.quwan_id = ?
         LIMIT 1`,
      )
      .get(identifier, identifier) as (UserRow & { allow_town_mirror?: number | null }) | undefined;

    if (!row) {
      return null;
    }

    const ok = await verifyPasswordAsync(passwordRaw, row.password_hash);
    if (!ok) {
      return null;
    }

    const loginAt = new Date(this.now()).toISOString();
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(loginAt, row.id);

    return {
      id: row.id,
      quwanId: row.quwan_id,
      username: row.username,
      displayName: row.display_name,
      allowTownMirror: row.allow_town_mirror !== 0,
    };
  }

  findUserByQuwanId(
    quwanId: string,
  ): {
    id: number;
    quwanId: string;
    username: string;
    displayName: string;
    allowTownMirror: boolean;
    lastLoginAt: string | null;
  } | null {
    if (typeof quwanId !== 'string') {
      return null;
    }
    const clean = quwanId.trim();
    if (!clean) {
      return null;
    }
    const row = this.db
      .prepare(
        `SELECT u.id, u.quwan_id, u.username, u.display_name, u.last_login_at,
                COALESCE(p.allow_town_mirror, 1) AS allow_town_mirror
         FROM users u
         LEFT JOIN user_town_mirror_prefs p ON p.user_id = u.id
         WHERE u.quwan_id = ?
         LIMIT 1`,
      )
      .get(clean) as
      | {
          id: number;
          quwan_id: string;
          username: string;
          display_name: string;
          allow_town_mirror?: number | null;
          last_login_at?: string | null;
        }
      | undefined;

    if (!row) {
      return null;
    }
    return {
      id: row.id,
      quwanId: row.quwan_id,
      username: row.username,
      displayName: row.display_name,
      allowTownMirror: row.allow_town_mirror !== 0,
      lastLoginAt: row.last_login_at ?? null,
    };
  }

  createSession(userId: number): { token: string; expiresAt: string } {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(token);
    const createdMs = this.now();
    const createdAt = new Date(createdMs).toISOString();
    const expiresAt = new Date(createdMs + SESSION_TTL_MS).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          'UPDATE sessions SET replaced_at = ? WHERE user_id = ? AND replaced_at IS NULL',
        )
        .run(createdAt, userId);

      this.db
        .prepare(
          'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, replaced_at) VALUES (?, ?, ?, ?, NULL)',
        )
        .run(tokenHash, userId, createdAt, expiresAt);

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    return { token, expiresAt };
  }

  getSessionState(rawToken: string | null | undefined): SessionState {
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
      return { status: 'missing' };
    }
    const tokenHash = hashSessionToken(rawToken);
    const row = this.db
      .prepare(
        `
        SELECT u.id, u.quwan_id, u.username, u.display_name,
               COALESCE(p.allow_town_mirror, 1) AS allow_town_mirror,
               s.expires_at, s.replaced_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        LEFT JOIN user_town_mirror_prefs p ON p.user_id = u.id
        WHERE s.token_hash = ?
        LIMIT 1
      `,
      )
      .get(tokenHash) as
      | {
          id: number;
          quwan_id: string;
          username: string;
          display_name: string;
          allow_town_mirror?: number | null;
          expires_at: string;
          replaced_at: string | null;
        }
      | undefined;

    if (!row) {
      return { status: 'missing' };
    }

    if (Date.parse(row.expires_at) <= this.now()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return { status: 'missing' };
    }

    if (row.replaced_at !== null) {
      return { status: 'replaced' };
    }

    return {
      status: 'active',
      user: {
        id: row.id,
        quwanId: row.quwan_id,
        username: row.username,
        displayName: row.display_name,
        allowTownMirror: row.allow_town_mirror !== 0,
      },
    };
  }

  getSessionUser(rawToken: string | null | undefined): AuthUser | null {
    const state = this.getSessionState(rawToken);
    return state.status === 'active' ? state.user : null;
  }

  deleteSession(rawToken: string | null | undefined): void {
    if (!rawToken) return;
    const tokenHash = hashSessionToken(rawToken);
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  /** 将指定账号的全部活跃会话标记为已顶替（供后台运维改库/补发后强制旧页面重登拿最新档） */
  replaceUserSessions(userId: number): number {
    const nowIso = new Date(this.now()).toISOString();
    const res = this.db
      .prepare('UPDATE sessions SET replaced_at = ? WHERE user_id = ? AND replaced_at IS NULL')
      .run(nowIso, userId);
    return readCount(res.changes);
  }

  private checkSessionHashInTx(
    tokenHash: string,
    userId: number,
  ): 'active' | 'replaced' | 'missing' {
    const row = this.db
      .prepare('SELECT user_id, expires_at, replaced_at FROM sessions WHERE token_hash = ? LIMIT 1')
      .get(tokenHash) as
      | { user_id: number; expires_at: string; replaced_at: string | null }
      | undefined;
    if (!row) return 'missing';
    if (Date.parse(row.expires_at) <= this.now()) return 'missing';
    if (row.replaced_at !== null || row.user_id !== userId) return 'replaced';
    return 'active';
  }

  assertSessionHashActiveInTx(tokenHash: string | undefined, userId: number): void {
    if (!tokenHash) return;
    const state = this.checkSessionHashInTx(tokenHash, userId);
    if (state !== 'active') {
      throw new SessionAuthError(state === 'replaced' ? 'SESSION_REPLACED' : 'UNAUTHORIZED');
    }
  }

  private hotCacheKey(userId: number, slotIndex: number): string {
    return `${userId}:${slotIndex}`;
  }

  private deleteHotSaveCache(key: string): void {
    const prev = this.saveHotCache.get(key);
    if (!prev) return;
    this.saveHotCache.delete(key);
    this.saveHotCacheBytes = Math.max(0, this.saveHotCacheBytes - prev.estimatedBytes);
  }

  getHotSaveCacheStats(): { entries: number; bytes: number; maxEntries: number; maxBytes: number } {
    return {
      entries: this.saveHotCache.size,
      bytes: this.saveHotCacheBytes,
      maxEntries: SAVE_HOT_CACHE_CAP,
      maxBytes: SAVE_HOT_CACHE_MAX_BYTES,
    };
  }

  private setHotSaveCache(userId: number, slotIndex: 0 | 1 | 2, entry: HotSaveCacheEntry): void {
    const key = this.hotCacheKey(userId, slotIndex);
    this.deleteHotSaveCache(key);
    if (entry.estimatedBytes > SAVE_HOT_CACHE_MAX_BYTES / 2) {
      return;
    }
    while (
      this.saveHotCache.size >= SAVE_HOT_CACHE_CAP ||
      (this.saveHotCache.size > 0 &&
        this.saveHotCacheBytes + entry.estimatedBytes > SAVE_HOT_CACHE_MAX_BYTES)
    ) {
      const oldest = this.saveHotCache.keys().next().value;
      if (oldest === undefined) break;
      this.deleteHotSaveCache(oldest);
    }
    this.saveHotCache.set(key, entry);
    this.saveHotCacheBytes += entry.estimatedBytes;
  }

  private getVerifiedHotSaveCache(
    userId: number,
    slotIndex: 0 | 1 | 2,
    meta: { version: number; row_rev: number; updated_at: string; state_hash: string | null; has_bin: number },
  ): HotSaveCacheEntry | null {
    if (meta.has_bin !== 1 || !meta.state_hash) return null;
    const key = this.hotCacheKey(userId, slotIndex);
    const cached = this.saveHotCache.get(key);
    if (!cached) return null;
    if (
      cached.version !== meta.version ||
      cached.rowRev !== meta.row_rev ||
      cached.stateHashHex !== meta.state_hash ||
      cached.updatedAt !== meta.updated_at
    ) {
      this.deleteHotSaveCache(key);
      return null;
    }
    // Refresh LRU recency
    this.saveHotCache.delete(key);
    this.saveHotCache.set(key, cached);
    return cached;
  }

  private tryLoadSlotMaterialized(
    userId: number,
    slotIndex: 0 | 1 | 2,
    meta: { version: number; row_rev: number; updated_at: string; state_hash: string | null; has_bin: number },
  ): {
    save: SaveSlot;
    snapshotBin: Uint8Array | null;
    stateHashHex: string | null;
    payloadJsonBytes?: number;
    estimatedBytes?: number;
    fromHotCache?: boolean;
  } {
    const hit = this.getVerifiedHotSaveCache(userId, slotIndex, meta);
    if (hit) {
      return {
        save: hit.save,
        snapshotBin: hit.payloadBin,
        stateHashHex: hit.stateHashHex,
        estimatedBytes: hit.estimatedBytes,
        fromHotCache: true,
      };
    }
    const row = this.db
      .prepare(
        'SELECT payload_json, payload_bin, state_hash FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
      )
      .get(userId, slotIndex) as
      | { payload_json: string; payload_bin: Uint8Array | null; state_hash: string | null }
      | undefined;
    if (!row) {
      throw new Error(`Save row disappeared for ${userId}:${slotIndex}`);
    }
    const payloadJsonBytes = Buffer.byteLength(row.payload_json, 'utf8');
    const bin = toUint8Array(row.payload_bin);
    if (bin && bin.byteLength > 0) {
      try {
        const decoded = decodeSnapshot(bin);
        const stateHashHex = row.state_hash || decoded.stateHashHex;
        return { save: decoded.save, snapshotBin: bin, stateHashHex, payloadJsonBytes };
      } catch (err) {
        const errCode = err instanceof MalformedFrameError ? err.code : 'DECODE_FAILED';
        console.warn(
          `[snjlw-save-bin-fallback] slot=${slotIndex} ver=${meta.version} code=${errCode} binBytes=${bin.byteLength}`,
        );
      }
    }
    const save = JSON.parse(row.payload_json) as SaveSlot;
    try {
      const encoded = encodeSnapshot(save);
      return {
        save,
        snapshotBin: encoded.frame,
        stateHashHex: encoded.stateHashHex,
        payloadJsonBytes,
      };
    } catch {
      return { save, snapshotBin: null, stateHashHex: null, payloadJsonBytes };
    }
  }

  private loadSlotMaterialized(
    userId: number,
    slotIndex: 0 | 1 | 2,
    meta: { version: number; row_rev: number; updated_at: string; state_hash: string | null; has_bin: number },
  ): { save: SaveSlot; snapshotBin: Uint8Array; stateHashHex: string } {
    const loaded = this.tryLoadSlotMaterialized(userId, slotIndex, meta);
    if (!loaded.snapshotBin || !loaded.stateHashHex) {
      const encoded = encodeSnapshot(loaded.save);
      return { save: loaded.save, snapshotBin: encoded.frame, stateHashHex: encoded.stateHashHex };
    }
    return {
      save: loaded.save,
      snapshotBin: loaded.snapshotBin,
      stateHashHex: loaded.stateHashHex,
    };
  }

  listSaveSlots(userId: number): SaveSlotsTuple {
    const rows = this.db
      .prepare(
        `
        SELECT
          slot_index, version, player_name, server_name, map_id, starter_id,
          pearls, badge_count, updated_at, summary_json,
          CASE WHEN summary_json IS NULL THEN payload_json ELSE NULL END AS payload_json
        FROM saves
        WHERE user_id = ?
        ORDER BY slot_index ASC
      `,
      )
      .all(userId) as unknown as Array<
      SaveMetaRow & { summary_json: string | null; payload_json: string | null }
    >;

    const tuple: SaveSlotsTuple = [null, null, null];
    for (const row of rows) {
      const idx = parseSlotIndex(row.slot_index);
      if (idx === null) continue;

      if (typeof row.summary_json === 'string' && row.summary_json) {
        try {
          const cached = JSON.parse(row.summary_json) as Partial<SaveSummaryCacheEntry>;
          if (
            cached &&
            cached.version === row.version &&
            cached.updatedAt === row.updated_at &&
            typeof cached.deleteTag === 'string' &&
            cached.deleteTag.length > 2
          ) {
            tuple[idx] = {
              slotIndex: idx,
              deleteTag: cached.deleteTag,
              version: row.version,
              playerName: row.player_name,
              serverName: row.server_name,
              mapId: row.map_id,
              starterId: row.starter_id,
              pearls: row.pearls,
              badgeCount: row.badge_count,
              updatedAt: row.updated_at,
              ...(cached.gender === 'M' || cached.gender === 'F' ? { gender: cached.gender } : {}),
              ...(typeof cached.equippedCostumeId === 'string' && cached.equippedCostumeId
                ? { equippedCostumeId: cached.equippedCostumeId }
                : {}),
              ...(typeof cached.followUid === 'string' && cached.followUid
                ? { followUid: cached.followUid }
                : {}),
              ...(Array.isArray(cached.partyPreview) && cached.partyPreview.length > 0
                ? { partyPreview: cached.partyPreview }
                : {}),
            };
            continue;
          }
        } catch {
          // Fall through to payload_json parse below
        }
      }

      let payloadJson = row.payload_json;
      if (payloadJson === null) {
        const fallbackRow = this.db
          .prepare('SELECT payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1')
          .get(userId, idx) as { payload_json: string } | undefined;
        payloadJson = fallbackRow?.payload_json ?? '';
      }

      let preview: ReturnType<typeof extractSavePreviewFields> = {};
      if (typeof payloadJson === 'string' && payloadJson) {
        try {
          const parsed = JSON.parse(payloadJson) as Partial<SaveSlot>;
          if (parsed && typeof parsed === 'object') {
            preview = extractSavePreviewFields(parsed);
          }
        } catch {
          // Ignore malformed payload preview; base metadata columns remain authoritative
        }
      }
      const summary: SaveSlotSummary = {
        slotIndex: idx,
        deleteTag: slotDeleteTag(userId, idx, {
          version: row.version,
          updated_at: row.updated_at,
          payload_json: payloadJson,
        }),
        version: row.version,
        playerName: row.player_name,
        serverName: row.server_name,
        mapId: row.map_id,
        starterId: row.starter_id,
        pearls: row.pearls,
        badgeCount: row.badge_count,
        updatedAt: row.updated_at,
        ...preview,
      };
      tuple[idx] = summary;
    }
    return tuple;
  }

  getSaveSlot(
    userId: number,
    slotIndex: 0 | 1 | 2,
  ): { slotIndex: 0 | 1 | 2; version: number; updatedAt: string; save: SaveSlot } | null {
    const row = this.db
      .prepare(
        'SELECT version, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
      )
      .get(userId, slotIndex) as SaveFullRow | undefined;

    if (!row) {
      return null;
    }

    return {
      slotIndex,
      version: row.version,
      updatedAt: row.updated_at,
      save: JSON.parse(row.payload_json) as SaveSlot,
    };
  }

  getSaveSlotForJson(
    userId: number,
    slotIndex: 0 | 1 | 2,
  ): SaveSlotJsonRecord | null {
    const row = this.db
      .prepare(
        `
        SELECT version, updated_at, payload_json, state_hash, payload_bin IS NOT NULL AS has_bin
        FROM saves
        WHERE user_id = ? AND slot_index = ?
        LIMIT 1
      `,
      )
      .get(userId, slotIndex) as
      | (SaveFullRow & { state_hash: string | null; has_bin: number })
      | undefined;

    if (!row) {
      return null;
    }

    const save = JSON.parse(row.payload_json) as SaveSlot;
    return {
      slotIndex,
      version: row.version,
      updatedAt: row.updated_at,
      save,
      ...(row.has_bin === 1 && row.state_hash ? { stateHash: row.state_hash } : {}),
    };
  }

  getSaveSlotWithBinary(userId: number, slotIndex: 0 | 1 | 2): SaveSlotBinaryRecord | null {
    const meta = this.db
      .prepare(
        `
        SELECT version, row_rev, updated_at, state_hash, payload_bin IS NOT NULL AS has_bin
        FROM saves
        WHERE user_id = ? AND slot_index = ?
        LIMIT 1
      `,
      )
      .get(userId, slotIndex) as
      | { version: number; row_rev: number; updated_at: string; state_hash: string | null; has_bin: number }
      | undefined;

    if (!meta) return null;

    const loaded = this.tryLoadSlotMaterialized(userId, slotIndex, meta);
    if (
      !loaded.fromHotCache &&
      meta.has_bin === 1 &&
      meta.state_hash &&
      loaded.snapshotBin &&
      loaded.stateHashHex &&
      loaded.stateHashHex === meta.state_hash
    ) {
      this.setHotSaveCache(userId, slotIndex, {
        version: meta.version,
        rowRev: meta.row_rev,
        updatedAt: meta.updated_at,
        stateHashHex: loaded.stateHashHex,
        payloadBin: loaded.snapshotBin,
        save: loaded.save,
        estimatedBytes:
          loaded.estimatedBytes ??
          estimateHotSaveBytes(loaded.snapshotBin, loaded.save, loaded.payloadJsonBytes),
      });
    }
    return {
      slotIndex,
      version: meta.version,
      updatedAt: meta.updated_at,
      save: loaded.save,
      snapshotBin: loaded.snapshotBin,
      stateHashHex: loaded.stateHashHex,
    };
  }

  getPreferredOrLatestSaveSlot(
    userId: number,
    preferredSlotIndex?: 0 | 1 | 2,
  ): { slotIndex: 0 | 1 | 2; version: number; updatedAt: string; save: SaveSlot } | null {
    if (preferredSlotIndex !== undefined) {
      const preferred = this.getSaveSlot(userId, preferredSlotIndex);
      if (preferred) {
        return preferred;
      }
    }
    const row = this.db
      .prepare(
        'SELECT slot_index, version, updated_at, payload_json FROM saves WHERE user_id = ? ORDER BY updated_at DESC, slot_index ASC LIMIT 1',
      )
      .get(userId) as (SaveFullRow & { slot_index: number }) | undefined;

    if (!row) {
      return null;
    }
    const idx = parseSlotIndex(row.slot_index);
    if (idx === null) {
      return null;
    }
    return {
      slotIndex: idx,
      version: row.version,
      updatedAt: row.updated_at,
      save: JSON.parse(row.payload_json) as SaveSlot,
    };
  }

  upsertSaveSlot(
    userId: number,
    slotIndex: 0 | 1 | 2,
    save: SaveSlot,
    expectedVersion?: number,
    operation: 'put' | 'create' = 'put',
    opts?: { sessionTokenHash?: string },
  ): UpsertSaveResult {
    const updatedAt = new Date(this.now()).toISOString();
    const playerName = save.playerName.trim().slice(0, 24) || '小精灵师';
    const serverName = (save.serverName || '0001 源深镇').slice(0, 40);
    const mapId = save.mapId;
    const starterId = save.starterId;
    const pearls = Math.max(0, Math.floor(save.pearls));
    const badgeCount = save.badges.length;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (opts?.sessionTokenHash) {
        const sessState = this.checkSessionHashInTx(opts.sessionTokenHash, userId);
        if (sessState !== 'active') {
          this.db.exec('ROLLBACK');
          return {
            ok: false,
            status: 401,
            error: sessState === 'replaced' ? 'SESSION_REPLACED' : 'UNAUTHORIZED',
          };
        }
      }

      const existing = this.db
        .prepare(
          `
          SELECT version, updated_at, payload_json, state_hash, last_write_id, last_write_hash, row_rev
          FROM saves
          WHERE user_id = ? AND slot_index = ?
          LIMIT 1
        `,
        )
        .get(userId, slotIndex) as
        | (SaveFullRow & {
            state_hash: string | null;
            last_write_id: string | null;
            last_write_hash: string | null;
            row_rev: number;
          })
        | undefined;

      const retired = retiredSlotVersion(this.db, userId, slotIndex);
      const stored = existing ? (JSON.parse(existing.payload_json) as SaveSlot) : null;
      if (operation === 'put') {
        // A different tab may have switched the shared session cookie. Check
        // immutable fields before returning any conflict snapshot. Old imports
        // retain their stored identity even if it predates the current account.
        const differentRole = stored &&
          (stored.quwanId !== save.quwanId || stored.createdAt !== save.createdAt);
        // Legacy first writes may omit the version or send 0. Only /create
        // may reuse a slot once it has been deleted.
        const version = expectedVersion ?? 0;
        if (differentRole || (!existing && version > 0) || (retired > 0 && version <= retired)) {
          this.db.exec('ROLLBACK');
          return { ok: false, error: 'SLOT_RETIRED' };
        }
      }

      if (existing && (operation === 'create' || existing.version !== expectedVersion)) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          conflict: {
            error: 'VERSION_CONFLICT',
            serverVersion: existing.version,
            updatedAt: existing.updated_at,
            ...(existing.last_write_id ? { serverWriteId: existing.last_write_id } : {}),
            ...(existing.last_write_hash ? { serverWriteHash: existing.last_write_hash } : {}),
            ...(existing.last_write_id && existing.state_hash ? { serverHash: existing.state_hash } : {}),
            save: stored!,
          },
        };
      }

      // Reject normal PUT writes that delete an existing cloud starter pet (e.g. legacy client releasing a stored starter).
      if (operation === 'put' && existing && stored && findDeletedStoredStarterUid(save, stored) !== null) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          conflict: {
            error: 'STARTER_PROTECTED',
            serverVersion: existing.version,
            updatedAt: existing.updated_at,
            ...(existing.state_hash ? { serverHash: existing.state_hash } : {}),
            ...(existing.last_write_id ? { serverWriteId: existing.last_write_id } : {}),
            ...(existing.last_write_hash ? { serverWriteHash: existing.last_write_hash } : {}),
            save: stored,
          },
        };
      }

      // Protect server-owned authoritative fields (`windchimeFestival`, `v4.rift.claimedMask`, `v4.qol.camp.lastClaimAt`, stored starter UID) + pet invariants.
      const enforced = enforceServerOwnedFields(save, stored);
      const sanitized = sanitizePetInvariants(enforced.save);
      const payload = sanitized.save;
      const payloadJson = JSON.stringify(payload);
      const nextVersion = (existing?.version ?? retired) + 1;
      const nextRowRev = (existing?.row_rev ?? 0) + 1;
      const { payloadBin, stateHash, summaryJson } = prepareSaveDualWriteArtifacts(
        userId,
        slotIndex,
        nextVersion,
        updatedAt,
        payload,
        payloadJson,
      );

      if (existing) {
        this.db
          .prepare(
            `
            UPDATE saves
            SET version = ?,
                player_name = ?,
                server_name = ?,
                map_id = ?,
                starter_id = ?,
                pearls = ?,
                badge_count = ?,
                updated_at = ?,
                payload_json = ?,
                payload_bin = ?,
                state_hash = ?,
                last_write_id = NULL,
                last_write_hash = NULL,
                last_write_overrides = NULL,
                summary_json = ?,
                dual_write_gen = dual_write_gen + 1,
                row_rev = ?
            WHERE user_id = ? AND slot_index = ?
          `,
          )
          .run(
            nextVersion,
            playerName,
            serverName,
            mapId,
            starterId,
            pearls,
            badgeCount,
            updatedAt,
            payloadJson,
            payloadBin,
            stateHash,
            summaryJson,
            nextRowRev,
            userId,
            slotIndex,
          );
      } else {
        this.db
          .prepare(
            `
            INSERT INTO saves (
              user_id, slot_index, version, player_name, server_name, map_id, starter_id,
              pearls, badge_count, updated_at, payload_json, payload_bin, state_hash,
              last_write_id, last_write_hash, last_write_overrides, summary_json, dual_write_gen, row_rev
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 1, 1)
          `,
          )
          .run(
            userId,
            slotIndex,
            nextVersion,
            playerName,
            serverName,
            mapId,
            starterId,
            pearls,
            badgeCount,
            updatedAt,
            payloadJson,
            payloadBin,
            stateHash,
            summaryJson,
          );
      }

      syncLeaderboardScoreRow(this.db, userId, slotIndex, nextVersion, payload, updatedAt);

      this.db.exec('COMMIT');
      if (payloadBin && stateHash) {
        this.setHotSaveCache(userId, slotIndex, {
          version: nextVersion,
          rowRev: nextRowRev,
          updatedAt,
          stateHashHex: stateHash,
          payloadBin,
          save: payload,
          estimatedBytes: estimateHotSaveBytes(payloadBin, payload, Buffer.byteLength(payloadJson, 'utf8')),
        });
      } else {
        this.deleteHotSaveCache(this.hotCacheKey(userId, slotIndex));
      }
      return {
        ok: true,
        slotIndex,
        version: nextVersion,
        updatedAt,
        ...(stateHash ? { stateHash } : {}),
        ...(enforced.restored
          ? { serverOwnedRestored: true, authoritativeOverrides: enforced.overrides }
          : {}),
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  /**
   * Binary `SNJW` v2 full-snapshot write (`PUT /api/save/:slot` with `application/vnd.snjlw.save+bin`).
   * Supports both CompactBin (`bit3=0`) and CanonicalJSON (`bit3=0x08`) frames with atomic dual-write.
   */
  putBinarySnapshot(
    userId: number,
    slotIndex: 0 | 1 | 2,
    frame: Uint8Array,
    opts: {
      expectedVersion?: number;
      clientWriteId?: string;
      expectedStateHash?: string;
      preDecoded?: DecodedSnapshotResult;
      sessionTokenHash?: string;
    } = {},
  ): BinarySaveWriteResult {
    const decoded = opts.preDecoded ?? decodeSnapshot(frame);
    const validatedRaw = validateSaveSlotPayload(decoded.save, slotIndex);
    if (!validatedRaw.ok) {
      return { ok: false, status: 400, error: 'INVALID_SAVE', message: validatedRaw.error };
    }
    const candidateSave = validatedRaw.save;
    const incomingCanonicalHash = computeStateHashHex(candidateSave);
    if (
      opts.expectedStateHash &&
      opts.expectedStateHash !== decoded.stateHashHex &&
      opts.expectedStateHash !== incomingCanonicalHash
    ) {
      return {
        ok: false,
        status: 400,
        error: 'STATE_HASH_MISMATCH',
        message: 'X-State-Hash header does not match decoded snapshot',
      };
    }

    const clientWriteId = opts.clientWriteId?.trim() || null;
    const updatedAt = new Date(this.now()).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (opts.sessionTokenHash) {
        const sessState = this.checkSessionHashInTx(opts.sessionTokenHash, userId);
        if (sessState !== 'active') {
          this.db.exec('ROLLBACK');
          return {
            ok: false,
            status: 401,
            error: sessState === 'replaced' ? 'SESSION_REPLACED' : 'UNAUTHORIZED',
          };
        }
      }

      const existing = this.db
        .prepare(
          `
          SELECT version, row_rev, updated_at, payload_json, payload_bin, state_hash,
                 last_write_id, last_write_hash, last_write_overrides
          FROM saves
          WHERE user_id = ? AND slot_index = ?
          LIMIT 1
        `,
        )
        .get(userId, slotIndex) as SaveBinaryRow | undefined;

      const retired = retiredSlotVersion(this.db, userId, slotIndex);
      let stored: SaveSlot | null = null;
      let storedHashHex = '';
      if (existing) {
        const loaded = this.tryLoadSlotMaterialized(userId, slotIndex, {
          version: existing.version,
          row_rev: existing.row_rev,
          updated_at: existing.updated_at,
          state_hash: existing.state_hash,
          has_bin: existing.payload_bin ? 1 : 0,
        });
        stored = loaded.save;
        storedHashHex = loaded.stateHashHex ?? '';
      }

      // 1. Check role identity & retired slot STRICTLY BEFORE idempotency and 409 (zero leak of new role!)
      const differentRole =
        stored !== null &&
        (stored.quwanId !== candidateSave.quwanId || stored.createdAt !== candidateSave.createdAt);
      const expectedVer = opts.expectedVersion ?? 0;
      if (differentRole || (!existing && expectedVer > 0) || (retired > 0 && expectedVer <= retired)) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 412, error: 'SLOT_RETIRED' };
      }

      // 2. Dual-match idempotency (clientWriteId + hash must BOTH match; forged payload with same ID -> 409)
      if (existing && clientWriteId && existing.last_write_id && existing.last_write_id === clientWriteId) {
        if (
          existing.last_write_hash === incomingCanonicalHash ||
          existing.last_write_hash === decoded.stateHashHex
        ) {
          const savedOverrides = parseStoredOverrides(existing.last_write_overrides);
          const dedupeEnforced = savedOverrides
            ? { restored: true, overrides: savedOverrides }
            : enforceServerOwnedFields(candidateSave, stored);
          this.db.exec('ROLLBACK');
          return {
            ok: true,
            slotIndex,
            version: existing.version,
            updatedAt: existing.updated_at,
            stateHash: storedHashHex,
            deduped: true,
            ...(dedupeEnforced.restored
              ? { serverOwnedRestored: true, authoritativeOverrides: dedupeEnforced.overrides }
              : {}),
          };
        }
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          conflict: {
            error: 'IDEMPOTENCY_CONFLICT',
            serverVersion: existing.version,
            updatedAt: existing.updated_at,
            ...(storedHashHex ? { serverHash: storedHashHex } : {}),
            ...(existing.last_write_id ? { serverWriteId: existing.last_write_id } : {}),
            ...(existing.last_write_hash ? { serverWriteHash: existing.last_write_hash } : {}),
            save: stored!,
          },
        };
      }

      // 3. Version CAS check
      if (existing && existing.version !== opts.expectedVersion) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          conflict: {
            error: 'VERSION_CONFLICT',
            serverVersion: existing.version,
            updatedAt: existing.updated_at,
            ...(storedHashHex ? { serverHash: storedHashHex } : {}),
            ...(existing.last_write_id ? { serverWriteId: existing.last_write_id } : {}),
            ...(existing.last_write_hash ? { serverWriteHash: existing.last_write_hash } : {}),
            save: stored!,
          },
        };
      }

      // 3b. Reject normal binary PUT writes that delete an existing cloud starter pet.
      if (existing && stored && findDeletedStoredStarterUid(candidateSave, stored) !== null) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          conflict: {
            error: 'STARTER_PROTECTED',
            serverVersion: existing.version,
            updatedAt: existing.updated_at,
            ...(storedHashHex ? { serverHash: storedHashHex } : {}),
            ...(existing.last_write_id ? { serverWriteId: existing.last_write_id } : {}),
            ...(existing.last_write_hash ? { serverWriteHash: existing.last_write_hash } : {}),
            save: stored,
          },
        };
      }

      // 4. Enforce server-owned authoritative fields + pet invariants
      const enforced = enforceServerOwnedFields(candidateSave, stored);
      const sanitized = sanitizePetInvariants(enforced.save);
      const validatedFinal = validateSaveSlotPayload(sanitized.save, slotIndex);
      if (!validatedFinal.ok) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 400, error: 'INVALID_SAVE', message: validatedFinal.error };
      }

      const finalSave = validatedFinal.save;
      const encoded = encodeSnapshot(finalSave);
      const finalStateHash = encoded.stateHashHex;
      const payloadJson = JSON.stringify(finalSave);
      const nextVersion = (existing?.version ?? retired) + 1;
      const nextRowRev = (existing?.row_rev ?? 0) + 1;
      const overridesJson = enforced.restored ? JSON.stringify(enforced.overrides) : null;
      const summaryJson = buildSaveSummaryCacheJson(
        userId,
        slotIndex,
        nextVersion,
        updatedAt,
        finalSave,
        payloadJson,
      );

      const playerName = finalSave.playerName.trim().slice(0, 24) || '小精灵师';
      const serverName = (finalSave.serverName || '0001 源深镇').slice(0, 40);
      const pearls = Math.max(0, Math.floor(finalSave.pearls));
      const badgeCount = finalSave.badges.length;

      if (existing) {
        this.db
          .prepare(
            `
            UPDATE saves
            SET version = ?,
                player_name = ?,
                server_name = ?,
                map_id = ?,
                starter_id = ?,
                pearls = ?,
                badge_count = ?,
                updated_at = ?,
                payload_json = ?,
                payload_bin = ?,
                state_hash = ?,
                last_write_id = ?,
                last_write_hash = ?,
                last_write_overrides = ?,
                summary_json = ?,
                dual_write_gen = dual_write_gen + 1,
                row_rev = ?
            WHERE user_id = ? AND slot_index = ?
          `,
          )
          .run(
            nextVersion,
            playerName,
            serverName,
            finalSave.mapId,
            finalSave.starterId,
            pearls,
            badgeCount,
            updatedAt,
            payloadJson,
            encoded.frame,
            finalStateHash,
            clientWriteId,
            clientWriteId ? incomingCanonicalHash : null,
            clientWriteId ? overridesJson : null,
            summaryJson,
            nextRowRev,
            userId,
            slotIndex,
          );
      } else {
        this.db
          .prepare(
            `
            INSERT INTO saves (
              user_id, slot_index, version, player_name, server_name, map_id, starter_id,
              pearls, badge_count, updated_at, payload_json, payload_bin, state_hash,
              last_write_id, last_write_hash, last_write_overrides, summary_json, dual_write_gen, row_rev
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
          `,
          )
          .run(
            userId,
            slotIndex,
            nextVersion,
            playerName,
            serverName,
            finalSave.mapId,
            finalSave.starterId,
            pearls,
            badgeCount,
            updatedAt,
            payloadJson,
            encoded.frame,
            finalStateHash,
            clientWriteId,
            clientWriteId ? incomingCanonicalHash : null,
            clientWriteId ? overridesJson : null,
            summaryJson,
          );
      }

      syncLeaderboardScoreRow(this.db, userId, slotIndex, nextVersion, finalSave, updatedAt);
      this.db.exec('COMMIT');

      this.setHotSaveCache(userId, slotIndex, {
        version: nextVersion,
        rowRev: nextRowRev,
        updatedAt,
        stateHashHex: finalStateHash,
        payloadBin: encoded.frame,
        save: finalSave,
        estimatedBytes: estimateHotSaveBytes(encoded.frame, finalSave, Buffer.byteLength(payloadJson, 'utf8')),
      });

      return {
        ok: true,
        slotIndex,
        version: nextVersion,
        updatedAt,
        stateHash: finalStateHash,
        ...(enforced.restored
          ? { serverOwnedRestored: true, authoritativeOverrides: enforced.overrides }
          : {}),
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  /**
   * Binary `SNJD` v2 delta patch (`PATCH /api/save/:slot` with `application/vnd.snjlw.delta+bin`).
   * Enforces all 9 red-team invariants inside `BEGIN IMMEDIATE` with atomic dual-write.
   */
  applyBinaryDelta(
    userId: number,
    slotIndex: 0 | 1 | 2,
    frame: Uint8Array,
    opts: { preDecompressed?: PreDecompressedDelta; sessionTokenHash?: string } = {},
  ): BinarySaveWriteResult {
    // 1. O(1) header & CRC32 validation outside SQLite write lock
    const header = opts.preDecompressed?.header ?? inspectDeltaHeader(frame);
    if (header.slotIndex !== slotIndex) {
      return {
        ok: false,
        status: 400,
        error: 'SLOT_INDEX_MISMATCH',
        message: `Delta header slot ${header.slotIndex} does not match URL slot ${slotIndex}`,
      };
    }

    const updatedAt = new Date(this.now()).toISOString();
    const isJsonBody = (header.flags & SNJD_FLAG_JSON_BODY) !== 0;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (opts.sessionTokenHash) {
        const sessState = this.checkSessionHashInTx(opts.sessionTokenHash, userId);
        if (sessState !== 'active') {
          this.db.exec('ROLLBACK');
          return {
            ok: false,
            status: 401,
            error: sessState === 'replaced' ? 'SESSION_REPLACED' : 'UNAUTHORIZED',
          };
        }
      }

      const meta = this.db
        .prepare(
          `
          SELECT version, row_rev, updated_at, state_hash, last_write_id, last_write_hash,
                 last_write_overrides, payload_bin IS NOT NULL AS has_bin
          FROM saves
          WHERE user_id = ? AND slot_index = ?
          LIMIT 1
        `,
        )
        .get(userId, slotIndex) as
        | {
            version: number;
            row_rev: number;
            updated_at: string;
            state_hash: string | null;
            last_write_id: string | null;
            last_write_hash: string | null;
            last_write_overrides: string | null;
            has_bin: number;
          }
        | undefined;

      const retired = retiredSlotVersion(this.db, userId, slotIndex);
      if (!meta) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 412, error: 'SLOT_RETIRED' };
      }

      const loaded = this.loadSlotMaterialized(userId, slotIndex, meta);
      const baseSave = loaded.save;
      const storedHashHex = loaded.stateHashHex;

      // 2. Role fingerprint & retired check STRICTLY BEFORE idempotency and 409
      const storedRoleFp = computeRoleFingerprintBytes(baseSave.quwanId, baseSave.createdAt);
      if (
        !bytesEqual(storedRoleFp, header.roleFingerprintBytes) ||
        (retired > 0 && header.expectedVersion <= retired)
      ) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 412, error: 'SLOT_RETIRED' };
      }

      // 3. Dual-match idempotency (clientWriteId + targetHash must BOTH match; forged payload -> 409)
      if (meta.last_write_id && meta.last_write_id === header.clientWriteIdHex) {
        if (meta.last_write_hash === header.targetHashHex) {
          const savedOverrides = parseStoredOverrides(meta.last_write_overrides);
          this.db.exec('ROLLBACK');
          return {
            ok: true,
            slotIndex,
            version: meta.version,
            updatedAt: meta.updated_at,
            stateHash: storedHashHex,
            deduped: true,
            ...(savedOverrides
              ? { serverOwnedRestored: true, authoritativeOverrides: savedOverrides }
              : {}),
          };
        }
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          conflict: {
            error: 'IDEMPOTENCY_CONFLICT',
            serverVersion: meta.version,
            updatedAt: meta.updated_at,
            serverHash: storedHashHex,
            ...(meta.last_write_id ? { serverWriteId: meta.last_write_id } : {}),
            ...(meta.last_write_hash ? { serverWriteHash: meta.last_write_hash } : {}),
            save: baseSave,
          },
        };
      }

      // 4. CAS version check
      if (meta.version !== header.expectedVersion) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          conflict: {
            error: 'VERSION_CONFLICT',
            serverVersion: meta.version,
            updatedAt: meta.updated_at,
            serverHash: storedHashHex,
            ...(meta.last_write_id ? { serverWriteId: meta.last_write_id } : {}),
            ...(meta.last_write_hash ? { serverWriteHash: meta.last_write_hash } : {}),
            save: baseSave,
          },
        };
      }

      // 5. Base hash check (supports CompactBin hash and Go CanonicalJSON hash for bit3=0x08)
      const storedHashBytes = hexToBytes(storedHashHex, 8);
      const baseHashOk = isJsonBody
        ? bytesEqual(computeGoCanonicalStateHashBytes(baseSave), header.baseHashBytes) ||
          bytesEqual(storedHashBytes, header.baseHashBytes)
        : bytesEqual(storedHashBytes, header.baseHashBytes);
      if (!baseHashOk) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          conflict: {
            error: 'BASE_HASH_MISMATCH',
            serverVersion: meta.version,
            updatedAt: meta.updated_at,
            serverHash: storedHashHex,
            ...(meta.last_write_id ? { serverWriteId: meta.last_write_id } : {}),
            ...(meta.last_write_hash ? { serverWriteHash: meta.last_write_hash } : {}),
            save: baseSave,
          },
        };
      }

      // 6. Apply delta ops + verify targetHash (throws 400 malformed/security or 422 PATCH_VERIFY_FAILED)
      const deltaOpts = {
        verifyBaseHash: false,
        verifyTargetHash: true,
        enforceServerOwned: true,
        sanitizePets: true,
        baseHashBytes: storedHashBytes,
      };
      const applied = opts.preDecompressed
        ? applyPreDecompressedDelta(baseSave, opts.preDecompressed, deltaOpts)
        : applyDelta(baseSave, frame, deltaOpts);

      // 7. Reject immutable role identity tampering via delta ops
      if (
        applied.save.quwanId !== baseSave.quwanId ||
        applied.save.createdAt !== baseSave.createdAt ||
        applied.save.slotIndex !== slotIndex
      ) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 400,
          error: 'IMMUTABLE_IDENTITY',
          message: 'Delta cannot mutate immutable role identity fields',
        };
      }

      // 7b. Reject delta patches that delete an existing cloud starter pet (e.g. legacy client releasing a stored starter).
      if (findDeletedStoredStarterUid(applied.save, baseSave) !== null) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          conflict: {
            error: 'STARTER_PROTECTED',
            serverVersion: meta.version,
            updatedAt: meta.updated_at,
            serverHash: storedHashHex,
            ...(meta.last_write_id ? { serverWriteId: meta.last_write_id } : {}),
            ...(meta.last_write_hash ? { serverWriteHash: meta.last_write_hash } : {}),
            save: baseSave,
          },
        };
      }

      // 8. Full schema validation
      const validated = validateSaveSlotPayload(applied.save, slotIndex);
      if (!validated.ok) {
        this.db.exec('ROLLBACK');
        return { ok: false, status: 400, error: 'INVALID_SAVE', message: validated.error };
      }

      // 9. Atomic dual-write (`payload_bin` + canonical `payload_json` + `state_hash` + `summary_json`)
      const finalSave = validated.save;
      const encoded = encodeSnapshot(finalSave);
      const finalStateHash = encoded.stateHashHex;
      const payloadJson = JSON.stringify(finalSave);
      const nextVersion = meta.version + 1;
      const nextRowRev = meta.row_rev + 1;
      const overridesJson = applied.serverOwnedRestored
        ? JSON.stringify(applied.authoritativeOverrides)
        : null;
      const summaryJson = buildSaveSummaryCacheJson(
        userId,
        slotIndex,
        nextVersion,
        updatedAt,
        finalSave,
        payloadJson,
      );

      const playerName = finalSave.playerName.trim().slice(0, 24) || '小精灵师';
      const serverName = (finalSave.serverName || '0001 源深镇').slice(0, 40);
      const pearls = Math.max(0, Math.floor(finalSave.pearls));
      const badgeCount = finalSave.badges.length;

      this.db
        .prepare(
          `
          UPDATE saves
          SET version = ?,
              player_name = ?,
              server_name = ?,
              map_id = ?,
              starter_id = ?,
              pearls = ?,
              badge_count = ?,
              updated_at = ?,
              payload_json = ?,
              payload_bin = ?,
              state_hash = ?,
              last_write_id = ?,
              last_write_hash = ?,
              last_write_overrides = ?,
              summary_json = ?,
              dual_write_gen = dual_write_gen + 1,
              row_rev = ?
          WHERE user_id = ? AND slot_index = ?
        `,
        )
        .run(
          nextVersion,
          playerName,
          serverName,
          finalSave.mapId,
          finalSave.starterId,
          pearls,
          badgeCount,
          updatedAt,
          payloadJson,
          encoded.frame,
          finalStateHash,
          header.clientWriteIdHex,
          header.targetHashHex,
          overridesJson,
          summaryJson,
          nextRowRev,
          userId,
          slotIndex,
        );

      syncLeaderboardScoreRow(this.db, userId, slotIndex, nextVersion, finalSave, updatedAt);
      this.db.exec('COMMIT');

      this.setHotSaveCache(userId, slotIndex, {
        version: nextVersion,
        rowRev: nextRowRev,
        updatedAt,
        stateHashHex: finalStateHash,
        payloadBin: encoded.frame,
        save: finalSave,
        estimatedBytes: estimateHotSaveBytes(encoded.frame, finalSave, Buffer.byteLength(payloadJson, 'utf8')),
      });

      return {
        ok: true,
        slotIndex,
        version: nextVersion,
        updatedAt,
        stateHash: finalStateHash,
        ...(applied.serverOwnedRestored
          ? { serverOwnedRestored: true, authoritativeOverrides: applied.authoritativeOverrides }
          : {}),
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  deleteSaveSlot(
    userId: number,
    slotIndex: 0 | 1 | 2,
    condition: { ifMatch: string } | { legacySessionHash: string },
    opts?: { sessionTokenHash?: string },
  ): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      const row = this.db
        .prepare('SELECT version, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = ?')
        .get(userId, slotIndex) as SaveFullRow | undefined;
      // Older direct API clients delete after signing in. Only accept the exact
      // login-era slot: a subsequent GET must never reauthorize a replacement.
      const matches = row && ('ifMatch' in condition
        ? slotDeleteTag(userId, slotIndex, row) === condition.ifMatch
        : this.db.prepare(`
            SELECT 1 FROM sessions
            WHERE token_hash = ? AND user_id = ? AND replaced_at IS NULL
              AND created_at > ? AND expires_at > ?
          `).get(condition.legacySessionHash, userId, row.updated_at, new Date(this.now()).toISOString()));
      if (!matches) {
        this.db.exec('ROLLBACK');
        return false;
      }
      // Retain only the retired version, never the deleted character's payload.
      this.db.prepare(`
        INSERT INTO retired_save_slots (user_id, slot_index, last_version)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id, slot_index) DO UPDATE
          SET last_version = MAX(last_version, excluded.last_version)
      `).run(userId, slotIndex, row.version);
      const info = this.db
        .prepare('DELETE FROM saves WHERE user_id = ? AND slot_index = ?')
        .run(userId, slotIndex);
      this.db
        .prepare('DELETE FROM leaderboard_scores WHERE user_id = ? AND slot_index = ?')
        .run(userId, slotIndex);
      this.db
        .prepare('DELETE FROM leaderboard_dirty WHERE user_id = ? AND slot_index = ?')
        .run(userId, slotIndex);
      this.db
        .prepare('DELETE FROM user_timers WHERE user_id = ? AND slot_index = ?')
        .run(userId, slotIndex);
      this.db.exec('COMMIT');
      const slotKey = this.hotCacheKey(userId, slotIndex);
      this.deleteHotSaveCache(slotKey);
      this.summaryMetricsCache.delete(slotKey);
      this.mirrorNullSummaryCache.delete(slotKey);
      return Number(info.changes) > 0;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  insertFeedback(input: InsertFeedbackInput): { id: number; createdAt: string } {
    const createdAt = new Date(this.now()).toISOString();
    const safeErrors = (input.recentErrors ?? [])
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim().slice(0, 300))
      .filter((entry) => entry.length > 0)
      .slice(0, 5);
    const recentErrorsJson = JSON.stringify(safeErrors);
    const safeAttachments = (input.attachments ?? []).slice(0, 3);
    const attachmentsJson = JSON.stringify(safeAttachments);

    const info = this.db
      .prepare(
        `
        INSERT INTO feedback_items (
          created_at, user_id, quwan_id, nickname, category, message,
          map_id, tutorial_step, viewport, user_agent, recent_errors, attachments_json, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')
      `,
      )
      .run(
        createdAt,
        input.userId ?? null,
        input.quwanId ?? null,
        input.nickname ?? null,
        input.category,
        input.message.trim().slice(0, 1000),
        input.mapId ?? null,
        input.tutorialStep ?? null,
        input.viewport ?? null,
        input.userAgent ?? null,
        recentErrorsJson,
        attachmentsJson,
      );

    return {
      id: Number(info.lastInsertRowid),
      createdAt,
    };
  }

  private mapFeedbackRow(row: FeedbackRow): FeedbackItemRecord {
    let recentErrors: string[] = [];
    if (row.recent_errors) {
      try {
        const parsed = JSON.parse(row.recent_errors) as unknown;
        if (Array.isArray(parsed)) {
          recentErrors = parsed.filter((v): v is string => typeof v === 'string').slice(0, 5);
        }
      } catch {
        recentErrors = [];
      }
    }
    let attachments: FeedbackAttachmentMeta[] = [];
    if (row.attachments_json) {
      try {
        const parsed = JSON.parse(row.attachments_json) as unknown;
        if (Array.isArray(parsed)) {
          attachments = parsed
            .filter(
              (v): v is FeedbackAttachmentMeta =>
                typeof v === 'object' &&
                v !== null &&
                typeof (v as FeedbackAttachmentMeta).filename === 'string' &&
                typeof (v as FeedbackAttachmentMeta).mimeType === 'string' &&
                typeof (v as FeedbackAttachmentMeta).sizeBytes === 'number',
            )
            .slice(0, 3);
        }
      } catch {
        attachments = [];
      }
    }
    const status: FeedbackStatus = row.status === 'closed' ? 'closed' : 'open';
    return {
      id: row.id,
      createdAt: row.created_at,
      userId: row.user_id,
      quwanId: row.quwan_id,
      nickname: row.nickname,
      category: row.category as FeedbackCategory,
      message: row.message,
      mapId: row.map_id,
      tutorialStep: row.tutorial_step,
      viewport: row.viewport,
      userAgent: row.user_agent,
      recentErrors,
      attachments,
      status,
      closedAt: row.closed_at ?? null,
      resolutionNote: row.resolution_note ?? null,
    };
  }

  listFeedback(limit = 50, status: FeedbackStatusFilter = 'all'): FeedbackItemRecord[] {
    const clampedLimit = Math.max(1, Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 50)));
    const baseSelect = `
      SELECT
        id, created_at, user_id, quwan_id, nickname, category, message,
        map_id, tutorial_step, viewport, user_agent, recent_errors,
        attachments_json, status, closed_at, resolution_note
      FROM feedback_items
    `;
    const rows =
      status === 'open' || status === 'closed'
        ? (this.db
            .prepare(`${baseSelect} WHERE status = ? ORDER BY id DESC LIMIT ?`)
            .all(status, clampedLimit) as unknown as FeedbackRow[])
        : (this.db
            .prepare(`${baseSelect} ORDER BY id DESC LIMIT ?`)
            .all(clampedLimit) as unknown as FeedbackRow[]);

    return rows.map((row) => this.mapFeedbackRow(row));
  }

  getFeedbackById(id: number): FeedbackItemRecord | null {
    if (!Number.isInteger(id) || id <= 0) {
      return null;
    }
    const row = this.db
      .prepare(
        `
        SELECT
          id, created_at, user_id, quwan_id, nickname, category, message,
          map_id, tutorial_step, viewport, user_agent, recent_errors,
          attachments_json, status, closed_at, resolution_note
        FROM feedback_items
        WHERE id = ?
        LIMIT 1
      `,
      )
      .get(id) as FeedbackRow | undefined;

    return row ? this.mapFeedbackRow(row) : null;
  }

  private mapPlayerMailRow(row: PlayerMailRow): PlayerMailRecord {
    return {
      id: Number(row.id),
      userId: row.user_id === null ? null : Number(row.user_id),
      quwanId: row.quwan_id ?? null,
      kind: row.kind,
      refFeedbackId: row.ref_feedback_id === null ? null : Number(row.ref_feedback_id),
      refKey: row.ref_key ?? null,
      sender: row.sender,
      title: row.title,
      body: row.body,
      rewardPearls: Number(row.reward_pearls ?? 0),
      rewardStamps: Number(row.reward_stamps ?? 0),
      rewardVouchers: Number(row.reward_vouchers ?? 0),
      createdAt: row.created_at,
      readAt: row.read_at ?? null,
      claimedAt: row.claimed_at ?? null,
    };
  }

  private mapUserTimerRow(row: UserTimerRow): ServerTimerRecord {
    const parsedSlot = parseSlotIndex(row.slot_index) ?? 0;
    let meta: Record<string, unknown> = {};
    if (row.meta_json) {
      try {
        const parsed = JSON.parse(row.meta_json) as unknown;
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          meta = parsed as Record<string, unknown>;
        }
      } catch {
        meta = {};
      }
    }
    return {
      id: Number(row.id),
      slotIndex: parsedSlot,
      kind: row.kind as ServerTimerKind,
      refKey: row.ref_key,
      startedAtMs: Number(row.started_at_ms),
      readyAtMs: Number(row.ready_at_ms),
      meta,
      claimedAt: row.claimed_at ?? null,
    };
  }

  updateFeedbackStatus(
    id: number,
    status: FeedbackStatus,
    resolutionNote?: string | null,
    options?: UpdateFeedbackStatusOptions,
  ): UpdateFeedbackStatusResult | null {
    const existing = this.getFeedbackById(id);
    if (!existing) {
      return null;
    }
    const nowIso = new Date(this.now()).toISOString();
    const closedAt = status === 'closed' ? nowIso : null;
    const nextNote =
      resolutionNote !== undefined
        ? sanitizeFeedbackResolutionNote(resolutionNote)
        : status === 'closed'
          ? existing.resolutionNote
          : null;
    const sendThankYouMail = options?.sendThankYouMail ?? true;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `
          UPDATE feedback_items
          SET status = ?, closed_at = ?, resolution_note = ?
          WHERE id = ?
        `,
        )
        .run(status, closedAt, nextNote, id);

      let thankYouMailSent = false;
      let mail: PlayerMailRecord | null = null;
      const cleanQuwanId =
        typeof existing.quwanId === 'string' && existing.quwanId.trim().length > 0
          ? existing.quwanId.trim()
          : null;

      if (status === 'closed' && sendThankYouMail && (existing.userId !== null || cleanQuwanId !== null)) {
        const body = buildFeedbackThanksBody(existing.message, nextNote, existing.category);
        const mailInfo = this.db
          .prepare(
            `
            INSERT OR IGNORE INTO player_mails (
              user_id, quwan_id, kind, ref_feedback_id, sender, title, body,
              reward_pearls, reward_stamps, reward_vouchers, created_at
            ) VALUES (?, ?, 'feedback_thanks', ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            existing.userId,
            cleanQuwanId,
            existing.id,
            FEEDBACK_THANKS_SENDER,
            FEEDBACK_THANKS_TITLE,
            body,
            FEEDBACK_THANKS_REWARD_PEARLS,
            FEEDBACK_THANKS_REWARD_STAMPS,
            FEEDBACK_THANKS_REWARD_VOUCHERS,
            nowIso,
          );
        thankYouMailSent = Number(mailInfo.changes) > 0;
        if (thankYouMailSent) {
          const mailRow = this.db
            .prepare(
              `
              SELECT
                id, user_id, quwan_id, kind, ref_feedback_id, ref_key, sender, title, body,
                reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
              FROM player_mails
              WHERE id = ?
              LIMIT 1
            `,
            )
            .get(Number(mailInfo.lastInsertRowid)) as PlayerMailRow | undefined;
          mail = mailRow ? this.mapPlayerMailRow(mailRow) : null;
        }
      }

      const item = this.getFeedbackById(id);
      this.db.exec('COMMIT');
      if (!item) {
        return null;
      }
      return { item, thankYouMailSent, mail };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  listPlayerMails(userId: number, quwanId: string | null, limit = 50): PlayerMailRecord[] {
    if (!Number.isInteger(userId) || userId <= 0) {
      return [];
    }
    const clampedLimit = Math.max(1, Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 50)));
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;
    const rows = this.db
      .prepare(
        `
        SELECT
          id, user_id, quwan_id, kind, ref_feedback_id, ref_key, sender, title, body,
          reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
        FROM player_mails
        WHERE user_id = ? OR (? IS NOT NULL AND quwan_id = ?)
        ORDER BY id DESC
        LIMIT ?
      `,
      )
      .all(userId, cleanQuwanId, cleanQuwanId, clampedLimit) as unknown as PlayerMailRow[];

    return rows.map((row) => this.mapPlayerMailRow(row));
  }

  markPlayerMailRead(
    mailId: number,
    userId: number,
    quwanId: string | null,
  ): PlayerMailRecord | null {
    if (!Number.isInteger(mailId) || mailId <= 0 || !Number.isInteger(userId) || userId <= 0) {
      return null;
    }
    const nowIso = new Date(this.now()).toISOString();
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;
    this.db
      .prepare(
        `
        UPDATE player_mails
        SET read_at = COALESCE(read_at, ?)
        WHERE id = ? AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
      `,
      )
      .run(nowIso, mailId, userId, cleanQuwanId, cleanQuwanId);

    const row = this.db
      .prepare(
        `
        SELECT
          id, user_id, quwan_id, kind, ref_feedback_id, ref_key, sender, title, body,
          reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
        FROM player_mails
        WHERE id = ? AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
        LIMIT 1
      `,
      )
      .get(mailId, userId, cleanQuwanId, cleanQuwanId) as PlayerMailRow | undefined;

    return row ? this.mapPlayerMailRow(row) : null;
  }

  claimPlayerMail(
    mailId: number,
    userId: number,
    quwanId: string | null,
  ): { mail: PlayerMailRecord; newlyClaimed: boolean } | null {
    if (!Number.isInteger(mailId) || mailId <= 0 || !Number.isInteger(userId) || userId <= 0) {
      return null;
    }
    const nowIso = new Date(this.now()).toISOString();
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const info = this.db
        .prepare(
          `
          UPDATE player_mails
          SET claimed_at = ?, read_at = COALESCE(read_at, ?)
          WHERE id = ?
            AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
            AND claimed_at IS NULL
        `,
        )
        .run(nowIso, nowIso, mailId, userId, cleanQuwanId, cleanQuwanId);

      const row = this.db
        .prepare(
          `
          SELECT
            id, user_id, quwan_id, kind, ref_feedback_id, ref_key, sender, title, body,
            reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
          FROM player_mails
          WHERE id = ? AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
          LIMIT 1
        `,
        )
        .get(mailId, userId, cleanQuwanId, cleanQuwanId) as PlayerMailRow | undefined;

      this.db.exec('COMMIT');
      if (!row) {
        return null;
      }
      return {
        mail: this.mapPlayerMailRow(row),
        newlyClaimed: Number(info.changes) > 0,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  claimPlayerMailWithSaveCredit(
    mailId: number,
    userId: number,
    quwanId: string | null,
    preferredSlotIndex?: 0 | 1 | 2,
    selectedVersion?: number,
    opts?: { sessionTokenHash?: string },
  ): ClaimPlayerMailWithSaveCreditResult | { error: 'SLOT_EMPTY' } | null {
    if (!Number.isInteger(mailId) || mailId <= 0 || !Number.isInteger(userId) || userId <= 0) {
      return null;
    }
    const nowIso = new Date(this.now()).toISOString();
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      assertSlotEffect(this.db, userId, preferredSlotIndex, selectedVersion);
      const info = this.db
        .prepare(
          `
          UPDATE player_mails
          SET claimed_at = ?, read_at = COALESCE(read_at, ?)
          WHERE id = ?
            AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
            AND claimed_at IS NULL
        `,
        )
        .run(nowIso, nowIso, mailId, userId, cleanQuwanId, cleanQuwanId);

      const row = this.db
        .prepare(
          `
          SELECT
            id, user_id, quwan_id, kind, ref_feedback_id, ref_key, sender, title, body,
            reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
          FROM player_mails
          WHERE id = ? AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
          LIMIT 1
        `,
        )
        .get(mailId, userId, cleanQuwanId, cleanQuwanId) as PlayerMailRow | undefined;

      if (!row) {
        this.db.exec('COMMIT');
        return null;
      }

      const mail = this.mapPlayerMailRow(row);
      const newlyClaimed = Number(info.changes) > 0;
      let updatedSlot: ClaimedMailSaveSlotCredit | null = null;

      if (newlyClaimed && (mail.rewardPearls > 0 || mail.rewardStamps > 0)) {
        let saveRow: (SaveFullRow & { slot_index: number }) | undefined;
        if (preferredSlotIndex !== undefined) {
          saveRow = this.db
            .prepare(
              'SELECT slot_index, version, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
            )
            .get(userId, preferredSlotIndex) as (SaveFullRow & { slot_index: number }) | undefined;
        }
        if (preferredSlotIndex === undefined) {
          saveRow = this.db
            .prepare(
              'SELECT slot_index, version, updated_at, payload_json FROM saves WHERE user_id = ? ORDER BY updated_at DESC, slot_index ASC LIMIT 1',
            )
            .get(userId) as (SaveFullRow & { slot_index: number }) | undefined;
        }

        if (saveRow) {
          const targetSlotIndex = parseSlotIndex(saveRow.slot_index);
          if (targetSlotIndex !== null) {
            const parsedSave = JSON.parse(saveRow.payload_json) as SaveSlot;
            const curPearls =
              typeof parsedSave.pearls === 'number' && Number.isFinite(parsedSave.pearls)
                ? Math.max(0, Math.floor(parsedSave.pearls))
                : 0;
            const curStamps =
              typeof parsedSave.stamps === 'number' && Number.isFinite(parsedSave.stamps)
                ? Math.max(0, Math.floor(parsedSave.stamps))
                : 0;
            const nextPearls = curPearls + Math.max(0, Math.floor(mail.rewardPearls));
            const nextStamps = curStamps + Math.max(0, Math.floor(mail.rewardStamps));
            const nextVersion = saveRow.version + 1;

            parsedSave.pearls = nextPearls;
            parsedSave.stamps = nextStamps;
            parsedSave.updatedAt = nowIso;
            const payloadJson = JSON.stringify(parsedSave);
            const artifacts = prepareSaveDualWriteArtifacts(
              userId,
              targetSlotIndex,
              nextVersion,
              nowIso,
              parsedSave,
              payloadJson,
            );

            const credit = this.db
              .prepare(
                `
                UPDATE saves
                SET version = ?,
                    pearls = ?,
                    updated_at = ?,
                    payload_json = ?,
                    payload_bin = ?,
                    state_hash = ?,
                    last_write_id = NULL,
                    last_write_hash = NULL,
                    last_write_overrides = NULL,
                    summary_json = ?,
                    dual_write_gen = dual_write_gen + 1,
                    row_rev = row_rev + 1
                WHERE user_id = ? AND slot_index = ?
              `,
              )
              .run(
                nextVersion,
                nextPearls,
                nowIso,
                payloadJson,
                artifacts.payloadBin,
                artifacts.stateHash,
                artifacts.summaryJson,
                userId,
                targetSlotIndex,
              );
            if (credit.changes !== 1) throw new Error('Mail save credit was not applied');
            syncLeaderboardScoreRow(this.db, userId, targetSlotIndex, nextVersion, parsedSave, nowIso);

            updatedSlot = {
              slotIndex: targetSlotIndex,
              version: nextVersion,
              pearls: nextPearls,
              stamps: nextStamps,
            };
          }
        }
        // Legacy clients may omit the slot. A character reward still needs a
        // destination, otherwise the mail must remain available for later.
        if (!updatedSlot) {
          this.db.exec('ROLLBACK');
          return { error: 'SLOT_EMPTY' };
        }
      }

      const voucherBalance = newlyClaimed && mail.rewardVouchers > 0
        ? creditVouchersInTransaction(this.db, userId, mail.rewardVouchers, nowIso)
        : (this.db.prepare('SELECT voucher_balance FROM user_quota_wallets WHERE user_id = ?')
            .get(userId) as { voucher_balance: number } | undefined)?.voucher_balance ?? 0;
      this.db.exec('COMMIT');
      if (updatedSlot) {
        this.deleteHotSaveCache(this.hotCacheKey(userId, updatedSlot.slotIndex));
      }
      return { mail, newlyClaimed, updatedSlot, voucherBalance };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  deliverMilestoneMail(
    userId: number,
    quwanId: string | null,
    refKey: MilestoneMailRefKey,
    opts?: { title?: string; body?: string; sessionTokenHash?: string },
  ): { mail: PlayerMailRecord; newlyCreated: boolean } {
    const tpl = MILESTONE_MAIL_TEMPLATES[refKey];
    const nowIso = new Date(this.now()).toISOString();
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;
    const title =
      tpl.allowCustomCopy && opts?.title !== undefined
        ? (sanitizeMailCopy(opts.title, 80) ?? tpl.title)
        : tpl.title;
    const body =
      tpl.allowCustomCopy && opts?.body !== undefined
        ? (sanitizeMailCopy(opts.body, 320) ?? tpl.body)
        : tpl.body;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      const info = this.db
        .prepare(
          `
          INSERT OR IGNORE INTO player_mails (
            user_id, quwan_id, kind, ref_feedback_id, ref_key, sender, title, body,
            reward_pearls, reward_stamps, reward_vouchers, created_at
          ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        )
        .run(
          userId,
          cleanQuwanId,
          tpl.kind,
          refKey,
          tpl.sender,
          title,
          body,
          tpl.rewardPearls,
          tpl.rewardStamps,
          tpl.rewardVouchers,
          nowIso,
        );

      const newlyCreated = Number(info.changes) > 0;
      const row = this.db
        .prepare(
          `
          SELECT
            id, user_id, quwan_id, kind, ref_feedback_id, ref_key, sender, title, body,
            reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
          FROM player_mails
          WHERE user_id = ? AND ref_key = ?
          LIMIT 1
        `,
        )
        .get(userId, refKey) as PlayerMailRow | undefined;

      this.db.exec('COMMIT');
      if (!row) {
        throw new Error(`Failed to persist milestone mail: ${refKey}`);
      }
      return {
        mail: this.mapPlayerMailRow(row),
        newlyCreated,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  listUserTimers(
    userId: number,
    slotIndex: 0 | 1 | 2,
    kind?: ServerTimerKind,
    selectedVersion?: number,
  ): ServerTimerRecord[] {
    if (!Number.isInteger(userId) || userId <= 0) {
      return [];
    }
    assertSlotEffect(this.db, userId, slotIndex, selectedVersion);
    const rows = kind
      ? (this.db
          .prepare(
            `
            SELECT id, user_id, slot_index, kind, ref_key, started_at_ms, ready_at_ms, meta_json, claimed_at, updated_at
            FROM user_timers
            WHERE user_id = ? AND slot_index = ? AND kind = ? AND claimed_at IS NULL
            ORDER BY id ASC
          `,
          )
          .all(userId, slotIndex, kind) as unknown as UserTimerRow[])
      : (this.db
          .prepare(
            `
            SELECT id, user_id, slot_index, kind, ref_key, started_at_ms, ready_at_ms, meta_json, claimed_at, updated_at
            FROM user_timers
            WHERE user_id = ? AND slot_index = ? AND claimed_at IS NULL
            ORDER BY id ASC
          `,
          )
          .all(userId, slotIndex) as unknown as UserTimerRow[]);
    return rows.map((row) => this.mapUserTimerRow(row));
  }

  startUserTimers(
    userId: number,
    slotIndex: 0 | 1 | 2,
    items: StartUserTimerInput[],
    selectedVersion?: number,
    opts?: { sessionTokenHash?: string },
  ): { serverTime: number; timers: ServerTimerRecord[] } {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const capped = items.slice(0, MAX_TIMER_BATCH_ITEMS);
    if (capped.length === 0) {
      return { serverTime: nowMs, timers: [] };
    }

    const upsertStmt = this.db.prepare(`
      INSERT INTO user_timers (
        user_id, slot_index, kind, ref_key, started_at_ms, ready_at_ms, meta_json, claimed_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
      ON CONFLICT(user_id, slot_index, kind, ref_key) DO UPDATE SET
        started_at_ms = excluded.started_at_ms,
        ready_at_ms = excluded.ready_at_ms,
        meta_json = excluded.meta_json,
        claimed_at = NULL,
        updated_at = excluded.updated_at
    `);
    const selectStmt = this.db.prepare(`
      SELECT id, user_id, slot_index, kind, ref_key, started_at_ms, ready_at_ms, meta_json, claimed_at, updated_at
      FROM user_timers
      WHERE user_id = ? AND slot_index = ? AND kind = ? AND ref_key = ?
      LIMIT 1
    `);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      assertSlotEffect(this.db, userId, slotIndex, selectedVersion);
      const timers: ServerTimerRecord[] = [];
      for (const item of capped) {
        const cleanRefKey = sanitizeTimerRefKey(item.refKey);
        if (!cleanRefKey) {
          throw new Error(`Invalid timer refKey: ${String(item.refKey)}`);
        }
        const { meta, metaJson } = sanitizeTimerMeta(item.meta);
        const durationMs = resolveAuthoritativeTimerDurationMs(item.kind, item.durationMs, meta);
        const readyAtMs = nowMs + durationMs;
        upsertStmt.run(userId, slotIndex, item.kind, cleanRefKey, nowMs, readyAtMs, metaJson, nowIso);
        const row = selectStmt.get(userId, slotIndex, item.kind, cleanRefKey) as
          | UserTimerRow
          | undefined;
        if (row) {
          timers.push(this.mapUserTimerRow(row));
        }
      }
      this.db.exec('COMMIT');
      return { serverTime: nowMs, timers };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  claimUserTimer(
    userId: number,
    slotIndex: 0 | 1 | 2,
    kind: ServerTimerKind,
    refKey: string,
    selectedVersion?: number,
    opts?: { sessionTokenHash?: string },
  ): ClaimUserTimerResult {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const cleanRefKey = sanitizeTimerRefKey(refKey);
    if (!cleanRefKey) {
      return {
        ok: false,
        status: 404,
        error: 'TIMER_NOT_FOUND',
        message: '没有找到对应的成长倒计时哦',
        serverTime: nowMs,
      };
    }

    const selectStmt = this.db.prepare(`
      SELECT id, user_id, slot_index, kind, ref_key, started_at_ms, ready_at_ms, meta_json, claimed_at, updated_at
      FROM user_timers
      WHERE user_id = ? AND slot_index = ? AND kind = ? AND ref_key = ?
      LIMIT 1
    `);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      assertSlotEffect(this.db, userId, slotIndex, selectedVersion);
      const row = selectStmt.get(userId, slotIndex, kind, cleanRefKey) as UserTimerRow | undefined;
      if (!row) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 404,
          error: 'TIMER_NOT_FOUND',
          message: '没有找到对应的成长倒计时哦',
          serverTime: nowMs,
        };
      }
      if (row.claimed_at !== null) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'TIMER_ALREADY_CLAIMED',
          message: '这份收获已经领取过啦',
          serverTime: nowMs,
        };
      }
      if (nowMs < Number(row.ready_at_ms)) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'TIMER_NOT_READY',
          message: '还在成长中，再耐心等一会儿哦',
          remainingMs: Number(row.ready_at_ms) - nowMs,
          serverTime: nowMs,
        };
      }

      const updated = this.db
        .prepare(
          `
          UPDATE user_timers
          SET claimed_at = ?, updated_at = ?
          WHERE id = ? AND claimed_at IS NULL AND ready_at_ms <= ?
        `,
        )
        .run(nowIso, nowIso, row.id, nowMs);

      if (Number(updated.changes) !== 1) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'TIMER_ALREADY_CLAIMED',
          message: '这份收获已经领取过啦',
          serverTime: nowMs,
        };
      }

      const afterRow = selectStmt.get(userId, slotIndex, kind, cleanRefKey) as
        | UserTimerRow
        | undefined;
      this.db.exec('COMMIT');
      return {
        ok: true,
        serverTime: nowMs,
        timer: this.mapUserTimerRow(afterRow ?? { ...row, claimed_at: nowIso, updated_at: nowIso }),
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  batchClaimUserTimers(
    userId: number,
    slotIndex: 0 | 1 | 2,
    items: Array<{ kind: ServerTimerKind; refKey: string }>,
    selectedVersion?: number,
    opts?: { sessionTokenHash?: string },
  ): BatchClaimUserTimersResult {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const capped = items.slice(0, MAX_TIMER_BATCH_ITEMS);
    const timers: ServerTimerRecord[] = [];
    const skipped: BatchClaimUserTimersResult['skipped'] = [];

    const selectStmt = this.db.prepare(`
      SELECT id, user_id, slot_index, kind, ref_key, started_at_ms, ready_at_ms, meta_json, claimed_at, updated_at
      FROM user_timers
      WHERE user_id = ? AND slot_index = ? AND kind = ? AND ref_key = ?
      LIMIT 1
    `);
    const updateStmt = this.db.prepare(`
      UPDATE user_timers
      SET claimed_at = ?, updated_at = ?
      WHERE id = ? AND claimed_at IS NULL AND ready_at_ms <= ?
    `);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      assertSlotEffect(this.db, userId, slotIndex, selectedVersion);
      for (const item of capped) {
        const cleanRefKey = sanitizeTimerRefKey(item.refKey);
        if (!cleanRefKey) {
          skipped.push({ kind: item.kind, refKey: String(item.refKey ?? ''), reason: 'NOT_FOUND' });
          continue;
        }
        const row = selectStmt.get(userId, slotIndex, item.kind, cleanRefKey) as
          | UserTimerRow
          | undefined;
        if (!row) {
          skipped.push({ kind: item.kind, refKey: cleanRefKey, reason: 'NOT_FOUND' });
          continue;
        }
        if (row.claimed_at !== null) {
          skipped.push({ kind: item.kind, refKey: cleanRefKey, reason: 'ALREADY_CLAIMED' });
          continue;
        }
        if (nowMs < Number(row.ready_at_ms)) {
          skipped.push({
            kind: item.kind,
            refKey: cleanRefKey,
            reason: 'NOT_READY',
            remainingMs: Number(row.ready_at_ms) - nowMs,
          });
          continue;
        }
        const updated = updateStmt.run(nowIso, nowIso, row.id, nowMs);
        if (Number(updated.changes) !== 1) {
          skipped.push({ kind: item.kind, refKey: cleanRefKey, reason: 'ALREADY_CLAIMED' });
          continue;
        }
        const afterRow = selectStmt.get(userId, slotIndex, item.kind, cleanRefKey) as
          | UserTimerRow
          | undefined;
        timers.push(
          this.mapUserTimerRow(afterRow ?? { ...row, claimed_at: nowIso, updated_at: nowIso }),
        );
      }
      this.db.exec('COMMIT');
      return { serverTime: nowMs, timers, skipped };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  speedupUserTimer(
    userId: number,
    slotIndex: 0 | 1 | 2,
    kind: 'farm_plot' | 'egg_hatch',
    refKey: string,
    selectedVersion?: number,
    opts?: { sessionTokenHash?: string },
  ): SpeedupUserTimerResult {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const cleanRefKey = sanitizeTimerRefKey(refKey);
    if (!cleanRefKey) {
      return {
        ok: false,
        status: 404,
        error: 'TIMER_NOT_FOUND',
        message: '没有找到对应的成长倒计时哦',
        serverTime: nowMs,
      };
    }

    const selectTimerStmt = this.db.prepare(`
      SELECT id, user_id, slot_index, kind, ref_key, started_at_ms, ready_at_ms, meta_json, claimed_at, updated_at
      FROM user_timers
      WHERE user_id = ? AND slot_index = ? AND kind = ? AND ref_key = ?
      LIMIT 1
    `);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      assertSlotEffect(this.db, userId, slotIndex, selectedVersion);
      const row = selectTimerStmt.get(userId, slotIndex, kind, cleanRefKey) as
        | UserTimerRow
        | undefined;
      if (!row) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 404,
          error: 'TIMER_NOT_FOUND',
          message: '没有找到对应的成长倒计时哦',
          serverTime: nowMs,
        };
      }
      if (row.claimed_at !== null) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'TIMER_ALREADY_CLAIMED',
          message: '这份收获已经领取过啦',
          serverTime: nowMs,
        };
      }
      if (Number(row.ready_at_ms) <= nowMs) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'TIMER_ALREADY_READY',
          message: '已经成熟可以收获啦，不用消耗重置券哦',
          serverTime: nowMs,
        };
      }

      const deducted = this.db
        .prepare(
          `
          UPDATE user_quota_wallets
          SET voucher_balance = voucher_balance - 1, updated_at = ?
          WHERE user_id = ? AND voucher_balance >= 1
        `,
        )
        .run(nowIso, userId);

      if (Number(deducted.changes) !== 1) {
        const walletRow = this.db
          .prepare('SELECT voucher_balance FROM user_quota_wallets WHERE user_id = ? LIMIT 1')
          .get(userId) as { voucher_balance: number } | undefined;
        const currentBalance = walletRow ? Number(walletRow.voucher_balance) : 0;
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'INSUFFICIENT_VOUCHERS',
          message: '活动重置券不足（加速成长需要 1 张）',
          voucherBalance: currentBalance,
          serverTime: nowMs,
        };
      }

      this.db
        .prepare('UPDATE user_timers SET ready_at_ms = ?, updated_at = ? WHERE id = ?')
        .run(nowMs, nowIso, row.id);

      const walletAfter = this.db
        .prepare('SELECT voucher_balance FROM user_quota_wallets WHERE user_id = ? LIMIT 1')
        .get(userId) as { voucher_balance: number } | undefined;
      const voucherBalance = walletAfter ? Number(walletAfter.voucher_balance) : 0;
      const timerAfter = selectTimerStmt.get(userId, slotIndex, kind, cleanRefKey) as
        | UserTimerRow
        | undefined;

      this.db.exec('COMMIT');
      return {
        ok: true,
        serverTime: nowMs,
        timer: this.mapUserTimerRow(timerAfter ?? { ...row, ready_at_ms: nowMs, updated_at: nowIso }),
        voucherBalance,
        vouchersSpent: 1,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  cancelUserTimer(
    userId: number,
    slotIndex: 0 | 1 | 2,
    kind: ServerTimerKind,
    refKey: string,
    selectedVersion?: number,
    opts?: { sessionTokenHash?: string },
  ): void {
    const cleanRefKey = sanitizeTimerRefKey(refKey);
    if (!cleanRefKey) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      assertSlotEffect(this.db, userId, slotIndex, selectedVersion);
      this.db.prepare(`
        DELETE FROM user_timers
        WHERE user_id = ? AND slot_index = ? AND kind = ? AND ref_key = ? AND claimed_at IS NULL
      `).run(userId, slotIndex, kind, cleanRefKey);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  insertTelemetryBatch(input: InsertTelemetryBatchInput): number {
    if (input.events.length === 0) {
      return 0;
    }
    const createdAt = new Date(this.now()).toISOString();
    const sessionId = input.sessionId.slice(0, 64);
    const userId = input.userId ?? null;
    const quwanId = input.quwanId ?? null;
    const stmt = this.db.prepare(
      `
      INSERT INTO telemetry_events (
        created_at, session_id, user_id, quwan_id, event_name,
        map_id, tutorial_step, meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      let inserted = 0;
      for (const evt of input.events) {
        const metaCap = evt.eventName === 'client_error' ? 4096 : 512;
        const metaJson =
          typeof evt.metaJson === 'string' && evt.metaJson.length > 0
            ? evt.metaJson.slice(0, metaCap)
            : null;
        stmt.run(
          createdAt,
          sessionId,
          userId,
          quwanId,
          evt.eventName,
          evt.mapId ?? null,
          evt.tutorialStep ?? null,
          metaJson,
        );
        inserted += 1;
      }
      this.db.exec('COMMIT');
      return inserted;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  getTelemetrySummary(days = 7, errorSampleLimit = 10): TelemetrySummaryData {
    const clampedDays = Math.max(1, Math.min(90, Math.floor(Number.isFinite(days) ? days : 7)));
    const clampedErrLimit = Math.max(
      1,
      Math.min(50, Math.floor(Number.isFinite(errorSampleLimit) ? errorSampleLimit : 10)),
    );
    const nowMs = this.now();
    const sinceIso = new Date(nowMs - clampedDays * 86_400_000).toISOString();
    const since24hIso = new Date(nowMs - 86_400_000).toISOString();

    // O(log N) covering-index check: short-circuit cleanly when telemetry_events is empty or frozen before window.
    const latestRow = this.db
      .prepare('SELECT MAX(created_at) AS latest FROM telemetry_events')
      .get() as { latest: string | null } | undefined;
    const latestCreatedAt =
      typeof latestRow?.latest === 'string' && latestRow.latest.length > 0
        ? latestRow.latest
        : null;
    if (!latestCreatedAt || latestCreatedAt < sinceIso) {
      return {
        days: clampedDays,
        since: sinceIso,
        totalEvents: 0,
        totalLast24h: 0,
        uniqueSessions: 0,
        byEvent: [],
        funnel: TELEMETRY_FUNNEL_STEPS.map((step) => ({
          eventName: step,
          count: 0,
          uniqueSessions: 0,
          last24hCount: 0,
        })),
        recentClientErrors: [],
      };
    }

    const totalsRow = this.db
      .prepare(
        `
        SELECT
          COUNT(*) AS total_events,
          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS total_last_24h,
          COUNT(DISTINCT session_id) AS unique_sessions
        FROM telemetry_events
        WHERE created_at >= ?
      `,
      )
      .get(since24hIso, sinceIso) as TelemetryTotalsRow | undefined;

    // `GROUP BY +event_name` prevents SQLite from scanning the entire `idx_telemetry_event_created`
    // index before ANALYZE; forces `SEARCH telemetry_events USING INDEX idx_telemetry_created_at (created_at>?)`.
    const eventRows = this.db
      .prepare(
        `
        SELECT
          event_name,
          COUNT(*) AS count,
          COUNT(DISTINCT session_id) AS unique_sessions,
          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS last_24h_count
        FROM telemetry_events
        WHERE created_at >= ?
        GROUP BY +event_name
        ORDER BY count DESC, event_name ASC
      `,
      )
      .all(since24hIso, sinceIso) as unknown as TelemetryEventStatRow[];

    const byEventMap = new Map<string, TelemetryEventStat>();
    const byEvent: TelemetryEventStat[] = eventRows.map((row) => {
      const stat: TelemetryEventStat = {
        eventName: row.event_name,
        count: Number(row.count),
        uniqueSessions: Number(row.unique_sessions),
        last24hCount: readCount(row.last_24h_count),
      };
      byEventMap.set(stat.eventName, stat);
      return stat;
    });

    const funnel: TelemetryEventStat[] = TELEMETRY_FUNNEL_STEPS.map((step) => {
      const existing = byEventMap.get(step);
      return (
        existing ?? {
          eventName: step,
          count: 0,
          uniqueSessions: 0,
          last24hCount: 0,
        }
      );
    });

    const errorRows = this.db
      .prepare(
        `
        SELECT id, created_at, session_id, quwan_id, map_id, tutorial_step, meta_json
        FROM telemetry_events
        WHERE event_name = 'client_error' AND created_at >= ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      `,
      )
      .all(sinceIso, clampedErrLimit) as unknown as TelemetryErrorRow[];

    const recentClientErrors: TelemetryClientErrorSample[] = errorRows.map((row) => {
      let meta: unknown = null;
      if (row.meta_json) {
        try {
          meta = JSON.parse(row.meta_json) as unknown;
        } catch {
          meta = row.meta_json;
        }
      }
      return {
        id: row.id,
        createdAt: row.created_at,
        sessionId: row.session_id,
        quwanId: row.quwan_id,
        mapId: row.map_id,
        tutorialStep: row.tutorial_step,
        meta,
      };
    });

    return {
      days: clampedDays,
      since: sinceIso,
      totalEvents: readCount(totalsRow?.total_events),
      totalLast24h: readCount(totalsRow?.total_last_24h),
      uniqueSessions: readCount(totalsRow?.unique_sessions),
      byEvent,
      funnel,
      recentClientErrors,
    };
  }

  // ==================== v0.4.5 Phase 3A: Social, Friends, Visits & Leaderboards ====================

  getUserDisplayNickname(
    userId: number,
    fallbackDisplayName: string,
    preferredSlotIndex?: 0 | 1 | 2,
  ): string {
    const safeFallback = sanitizeNickname(fallbackDisplayName);
    const summary = this.getPreferredOrLatestSaveSummary(userId, preferredSlotIndex);
    if (summary?.trainer) {
      return summary.trainer.playerName || safeFallback;
    }
    return safeFallback;
  }

  getVerifiedWsProfile(
    userId: number,
    preferredSlotIndex?: 0 | 1 | 2,
  ): VerifiedWsProfile | null {
    const summary = this.getPreferredOrLatestSaveSummary(userId, preferredSlotIndex);
    if (!summary?.trainer) {
      return null;
    }
    return {
      nickname: summary.trainer.playerName || '小精灵师',
      avatar: {
        gender: summary.trainer.gender,
        costumeId: summary.trainer.costumeId,
        followerSpeciesId: summary.trainer.followerSpeciesId,
        followerShiny: summary.trainer.followerShiny,
      },
      serverName: summary.trainer.serverName,
    };
  }

  getAcceptedFriendIds(userId: number): Set<number> {
    const rows = this.db
      .prepare(
        `
        SELECT user_low_id, user_high_id
        FROM friendships
        WHERE status = 'accepted' AND (user_low_id = ? OR user_high_id = ?)
      `,
      )
      .all(userId, userId) as Array<{ user_low_id: number; user_high_id: number }>;

    const out = new Set<number>();
    for (const row of rows) {
      const peerId = row.user_low_id === userId ? row.user_high_id : row.user_low_id;
      out.add(peerId);
    }
    return out;
  }

  getFriendshipStatus(viewerUserId: number, targetUserId: number): FriendshipStatus {
    if (viewerUserId === targetUserId) {
      return 'self';
    }
    const low = Math.min(viewerUserId, targetUserId);
    const high = Math.max(viewerUserId, targetUserId);
    const row = this.db
      .prepare(
        'SELECT requester_id, status FROM friendships WHERE user_low_id = ? AND user_high_id = ? LIMIT 1',
      )
      .get(low, high) as { requester_id: number; status: string } | undefined;

    if (!row) return 'none';
    if (row.status === 'accepted') return 'friends';
    return row.requester_id === viewerUserId ? 'pending_out' : 'pending_in';
  }

  getTrainerPublicCard(
    quwanId: string,
    viewerUserId: number | null,
    presenceLookup: (uid: number) => UserPresenceInfo,
  ): { userId: number; card: TrainerPublicCard } | null {
    const user = this.findUserByQuwanId(quwanId);
    if (!user) return null;

    const latestSummary = this.getPreferredOrLatestSaveSummary(user.id);
    const metrics = latestSummary?.trainer
      ? materializeTrainerMetrics(latestSummary.trainer, user.displayName)
      : extractTrainerMetrics(null, user.displayName);
    const presence = presenceLookup(user.id);
    const friendshipStatus: FriendshipStatus =
      viewerUserId === null ? 'none' : this.getFriendshipStatus(viewerUserId, user.id);

    const card: TrainerPublicCard = {
      quwanId: user.quwanId,
      nickname: metrics.nickname,
      gender: metrics.gender,
      costumeId: metrics.costumeId,
      starterId: metrics.starterId,
      followerSpeciesId: metrics.followerSpeciesId,
      followerShiny: metrics.followerShiny,
      badgeCount: metrics.badgeCount,
      caughtCount: metrics.caughtCount,
      totalPower: metrics.totalPower,
      highestLevel: metrics.highestLevel,
      dreamTowerFloor: metrics.dreamTowerFloor,
      honorLevel: metrics.honorLevel,
      honorPoints: metrics.honorPoints,
      serverName: presence.online && presence.serverName ? presence.serverName : metrics.serverName,
      online: presence.online,
      currentMapId: presence.online ? presence.mapId : null,
      lastActiveAt: latestSummary?.updatedAt ?? user.lastLoginAt ?? null,
      allowTownMirror: user.allowTownMirror,
      friendshipStatus,
      partyPreview: metrics.partyPreview,
    };

    return { userId: user.id, card };
  }

  listFriends(
    userId: number,
    presenceLookup: (uid: number) => UserPresenceInfo,
  ): {
    friends: FriendListItem[];
    incoming: FriendRequestItem[];
    outgoing: FriendRequestItem[];
  } {
    const rows = this.db
      .prepare(
        `
        SELECT
          f.requester_id,
          f.status,
          f.created_at,
          f.updated_at,
          u.id AS peer_id,
          u.quwan_id AS peer_quwan_id,
          u.display_name AS peer_display_name
        FROM friendships f
        JOIN users u ON u.id = CASE WHEN f.user_low_id = ? THEN f.user_high_id ELSE f.user_low_id END
        WHERE f.user_low_id = ? OR f.user_high_id = ?
        ORDER BY f.updated_at DESC, f.id DESC
      `,
      )
      .all(userId, userId, userId) as Array<{
      requester_id: number;
      status: string;
      created_at: string;
      updated_at: string;
      peer_id: number;
      peer_quwan_id: string;
      peer_display_name: string;
    }>;

    const friends: FriendListItem[] = [];
    const incoming: FriendRequestItem[] = [];
    const outgoing: FriendRequestItem[] = [];
    const summariesByUser = this.getLatestSaveSummariesForUsers(rows.map((r) => r.peer_id));

    for (const row of rows) {
      const trainer = summariesByUser.get(row.peer_id) ?? null;
      const metrics = trainer
        ? materializeTrainerMetrics(trainer, row.peer_display_name)
        : extractTrainerMetrics(null, row.peer_display_name);

      if (row.status === 'accepted') {
        const presence = presenceLookup(row.peer_id);
        friends.push({
          quwanId: row.peer_quwan_id,
          nickname: metrics.nickname,
          gender: metrics.gender,
          costumeId: metrics.costumeId,
          followerSpeciesId: metrics.followerSpeciesId,
          followerShiny: metrics.followerShiny,
          badgeCount: metrics.badgeCount,
          caughtCount: metrics.caughtCount,
          totalPower: metrics.totalPower,
          serverName:
            presence.online && presence.serverName ? presence.serverName : metrics.serverName,
          online: presence.online,
          currentMapId: presence.online ? presence.mapId : null,
          since: row.updated_at,
        });
      } else {
        const reqItem: FriendRequestItem = {
          quwanId: row.peer_quwan_id,
          nickname: metrics.nickname,
          gender: metrics.gender,
          costumeId: metrics.costumeId,
          badgeCount: metrics.badgeCount,
          createdAt: row.created_at,
        };
        if (row.requester_id === userId) {
          outgoing.push(reqItem);
        } else {
          incoming.push(reqItem);
        }
      }
    }

    friends.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (b.totalPower !== a.totalPower) return b.totalPower - a.totalPower;
      return b.since.localeCompare(a.since);
    });

    return { friends, incoming, outgoing };
  }

  private countAcceptedFriends(userId: number): number {
    const row = this.db
      .prepare(
        `
        SELECT COUNT(*) AS cnt
        FROM friendships
        WHERE status = 'accepted' AND (user_low_id = ? OR user_high_id = ?)
      `,
      )
      .get(userId, userId) as { cnt: number } | undefined;
    return readCount(row?.cnt);
  }

  requestFriend(
    fromUserId: number,
    targetQuwanId: string,
    opts?: { sessionTokenHash?: string },
  ): RequestFriendResult {
    const qidCheck = validateQuwanId(targetQuwanId);
    if (!qidCheck.ok) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_QUWAN_ID',
        message: '请输入正确的 8 位趣丸号哦～',
      };
    }

    const target = this.findUserByQuwanId(qidCheck.value);
    if (!target) {
      return {
        ok: false,
        status: 404,
        error: 'TRAINER_NOT_FOUND',
        message: '没找到这位训练师，再检查一下趣丸号吧～',
      };
    }

    if (target.id === fromUserId) {
      return {
        ok: false,
        status: 400,
        error: 'CANNOT_ADD_SELF',
        message: '不能添加自己为好友哦～',
      };
    }

    const fromUserRow = this.db
      .prepare('SELECT display_name FROM users WHERE id = ? LIMIT 1')
      .get(fromUserId) as { display_name: string } | undefined;
    const fromNickname = this.getUserDisplayNickname(
      fromUserId,
      fromUserRow?.display_name ?? '小精灵师',
    );

    const low = Math.min(fromUserId, target.id);
    const high = Math.max(fromUserId, target.id);
    const nowIso = new Date(this.now()).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, fromUserId);
      const existing = this.db
        .prepare(
          'SELECT id, requester_id, status FROM friendships WHERE user_low_id = ? AND user_high_id = ? LIMIT 1',
        )
        .get(low, high) as { id: number; requester_id: number; status: string } | undefined;

      if (existing) {
        if (existing.status === 'accepted') {
          this.db.exec('ROLLBACK');
          return {
            ok: false,
            status: 409,
            error: 'ALREADY_FRIENDS',
            message: '你们已经是好朋友啦～',
          };
        }
        if (existing.requester_id === fromUserId) {
          this.db.exec('ROLLBACK');
          return {
            ok: false,
            status: 409,
            error: 'REQUEST_ALREADY_SENT',
            message: '已经发过好友申请啦，耐心等对方通过哦～',
          };
        }
        // Reciprocal pending request exists: atomically accept!
        if (
          this.countAcceptedFriends(fromUserId) >= MAX_FRIENDS ||
          this.countAcceptedFriends(target.id) >= MAX_FRIENDS
        ) {
          this.db.exec('ROLLBACK');
          return {
            ok: false,
            status: 409,
            error: 'FRIEND_LIMIT_REACHED',
            message: '好友人数已满（最多 50 位）啦～',
          };
        }
        this.db
          .prepare("UPDATE friendships SET status = 'accepted', updated_at = ? WHERE id = ?")
          .run(nowIso, existing.id);
        this.db.exec('COMMIT');
        return {
          ok: true,
          status: 'accepted',
          autoAccepted: true,
          targetUserId: target.id,
          fromNickname,
        };
      }

      if (this.countAcceptedFriends(fromUserId) >= MAX_FRIENDS) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'FRIEND_LIMIT_REACHED',
          message: '你的好友人数已满（最多 50 位）啦～',
        };
      }

      this.db
        .prepare(
          `
          INSERT INTO friendships (
            user_low_id, user_high_id, requester_id, status, created_at, updated_at
          ) VALUES (?, ?, ?, 'pending', ?, ?)
        `,
        )
        .run(low, high, fromUserId, nowIso, nowIso);
      this.db.exec('COMMIT');
      return {
        ok: true,
        status: 'pending',
        autoAccepted: false,
        targetUserId: target.id,
        fromNickname,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  respondFriendRequest(
    userId: number,
    requesterQuwanId: string,
    accept: boolean,
    opts?: { sessionTokenHash?: string },
  ): RespondFriendRequestResult {
    const qidCheck = validateQuwanId(requesterQuwanId);
    if (!qidCheck.ok) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_QUWAN_ID',
        message: '趣丸号格式不正确哦～',
      };
    }

    const requester = this.findUserByQuwanId(qidCheck.value);
    if (!requester) {
      return {
        ok: false,
        status: 404,
        error: 'REQUEST_NOT_FOUND',
        message: '没找到这条好友申请哦～',
      };
    }

    const responderRow = this.db
      .prepare('SELECT display_name FROM users WHERE id = ? LIMIT 1')
      .get(userId) as { display_name: string } | undefined;
    const responderNickname = this.getUserDisplayNickname(
      userId,
      responderRow?.display_name ?? '小精灵师',
    );

    const low = Math.min(userId, requester.id);
    const high = Math.max(userId, requester.id);
    const nowIso = new Date(this.now()).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, userId);
      const existing = this.db
        .prepare(
          `
          SELECT id, requester_id, status
          FROM friendships
          WHERE user_low_id = ? AND user_high_id = ?
          LIMIT 1
        `,
        )
        .get(low, high) as { id: number; requester_id: number; status: string } | undefined;

      if (!existing || existing.status !== 'pending' || existing.requester_id !== requester.id) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 404,
          error: 'REQUEST_NOT_FOUND',
          message: '这条好友申请已经失效或处理过啦～',
        };
      }

      if (accept) {
        if (
          this.countAcceptedFriends(userId) >= MAX_FRIENDS ||
          this.countAcceptedFriends(requester.id) >= MAX_FRIENDS
        ) {
          this.db.exec('ROLLBACK');
          return {
            ok: false,
            status: 409,
            error: 'FRIEND_LIMIT_REACHED',
            message: '好友人数已达上限（最多 50 位）啦～',
          };
        }
        this.db
          .prepare("UPDATE friendships SET status = 'accepted', updated_at = ? WHERE id = ?")
          .run(nowIso, existing.id);
        this.db.exec('COMMIT');
        return {
          ok: true,
          status: 'accepted',
          requesterUserId: requester.id,
          responderNickname,
        };
      }

      this.db.prepare('DELETE FROM friendships WHERE id = ?').run(existing.id);
      this.db.exec('COMMIT');
      return {
        ok: true,
        status: 'declined',
        requesterUserId: requester.id,
        responderNickname,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  removeFriend(userId: number, targetQuwanId: string): RemoveFriendResult {
    const qidCheck = validateQuwanId(targetQuwanId);
    if (!qidCheck.ok) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_QUWAN_ID',
        message: '趣丸号格式不正确哦～',
      };
    }

    const target = this.findUserByQuwanId(qidCheck.value);
    if (!target) {
      return {
        ok: false,
        status: 404,
        error: 'TRAINER_NOT_FOUND',
        message: '没找到这位训练师哦～',
      };
    }

    const low = Math.min(userId, target.id);
    const high = Math.max(userId, target.id);
    const info = this.db
      .prepare('DELETE FROM friendships WHERE user_low_id = ? AND user_high_id = ?')
      .run(low, high);
    return {
      ok: true,
      removed: Number(info.changes) > 0,
    };
  }

  getFriendVisitSnapshot(
    hostQuwanId: string,
    viewerUserId: number,
    serverDate: string,
    presenceLookup: (uid: number) => UserPresenceInfo,
  ): FriendVisitSnapshot | null {
    const hostResult = this.getTrainerPublicCard(hostQuwanId, viewerUserId, presenceLookup);
    if (!hostResult) return null;

    const hostUserId = hostResult.userId;
    const latestSlot = this.getPreferredOrLatestSaveSlot(hostUserId);
    const nowMs = this.now();

    const timerReadyByKey = new Map<string, number>();
    if (latestSlot) {
      const timers = this.listUserTimers(hostUserId, latestSlot.slotIndex, 'farm_plot', latestSlot.version);
      for (const t of timers) {
        timerReadyByKey.set(t.refKey, t.readyAtMs);
      }
    }

    const rawPlots = Array.isArray(latestSlot?.save.v3?.farmPlots)
      ? latestSlot.save.v3.farmPlots
      : [];
    const farmPlots: VisitFarmPlotPreview[] = [];
    for (let plotId = 0; plotId < 9; plotId += 1) {
      const plot = rawPlots.find((p) => p && p.plotId === plotId) ?? rawPlots[plotId];
      const cropId =
        typeof plot?.cropId === 'string' && plot.cropId.trim().length > 0 ? plot.cropId : null;
      let mature = false;
      if (cropId) {
        const timerReady = timerReadyByKey.get(`plot_${plotId}`);
        if (timerReady !== undefined) {
          mature = nowMs >= timerReady;
        } else if (typeof plot?.readyAt === 'number' && Number.isFinite(plot.readyAt)) {
          mature = plot.readyAt <= nowMs;
        }
      }
      farmPlots.push({ plotId, cropId, mature });
    }

    const logRows = this.db
      .prepare(
        `
        SELECT id, visitor_quwan_id, visitor_nickname, action, visit_date, created_at
        FROM friend_visit_logs
        WHERE host_user_id = ?
        ORDER BY id DESC
        LIMIT 12
      `,
      )
      .all(hostUserId) as Array<{
      id: number;
      visitor_quwan_id: string;
      visitor_nickname: string;
      action: string;
      visit_date: string;
      created_at: string;
    }>;

    const visitorLogs: HomeVisitLogEntry[] = logRows.map((row) => ({
      id: Number(row.id),
      visitorQuwanId: row.visitor_quwan_id,
      visitorNickname: row.visitor_nickname,
      action: row.action === 'water_farm' ? 'water_farm' : 'like_home',
      visitDate: row.visit_date,
      createdAt: row.created_at,
    }));

    const blessedToday = this.db
      .prepare(
        `
        SELECT 1
        FROM friend_visit_logs
        WHERE host_user_id = ? AND visitor_user_id = ? AND visit_date = ?
        LIMIT 1
      `,
      )
      .get(hostUserId, viewerUserId, serverDate);

    return {
      host: hostResult.card,
      farmPlots,
      visitorLogs,
      alreadyBlessedToday: Boolean(blessedToday),
      blessRewardPearls: BLESS_REWARD_PEARLS,
    };
  }

  blessFriendHome(
    hostQuwanId: string,
    visitorUserId: number,
    visitorQuwanId: string,
    visitorSlotIndex: 0 | 1 | 2 | undefined,
    action: 'water_farm' | 'like_home',
    serverDate: string,
    selectedVersion?: number,
    opts?: { sessionTokenHash?: string },
  ): BlessFriendHomeResult {
    const qidCheck = validateQuwanId(hostQuwanId);
    if (!qidCheck.ok) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_QUWAN_ID',
        message: '趣丸号格式不正确哦～',
      };
    }

    const host = this.findUserByQuwanId(qidCheck.value);
    if (!host) {
      return {
        ok: false,
        status: 404,
        error: 'TRAINER_NOT_FOUND',
        message: '没找到这位训练师的小屋哦～',
      };
    }

    if (host.id === visitorUserId) {
      return {
        ok: false,
        status: 400,
        error: 'CANNOT_BLESS_SELF',
        message: '不能给自己家浇水点赞哦，去好友家串门吧～',
      };
    }

    const visitorUserRow = this.db
      .prepare('SELECT display_name FROM users WHERE id = ? LIMIT 1')
      .get(visitorUserId) as { display_name: string } | undefined;
    const visitorNickname = this.getUserDisplayNickname(
      visitorUserId,
      visitorUserRow?.display_name ?? '小精灵师',
      visitorSlotIndex,
    );

    const nowIso = new Date(this.now()).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.assertSessionHashActiveInTx(opts?.sessionTokenHash, visitorUserId);
      assertSlotEffect(this.db, visitorUserId, visitorSlotIndex, selectedVersion);
      const existing = this.db
        .prepare(
          `
          SELECT id, visitor_quwan_id, visitor_nickname, action, visit_date, created_at
          FROM friend_visit_logs
          WHERE host_user_id = ? AND visitor_user_id = ? AND visit_date = ?
          LIMIT 1
        `,
        )
        .get(host.id, visitorUserId, serverDate) as
        | {
            id: number;
            visitor_quwan_id: string;
            visitor_nickname: string;
            action: string;
            visit_date: string;
            created_at: string;
          }
        | undefined;

      if (existing) {
        this.db.exec('COMMIT');
        return {
          ok: true,
          newlyBlessed: false,
          rewardPearls: 0,
          log: {
            id: Number(existing.id),
            visitorQuwanId: existing.visitor_quwan_id,
            visitorNickname: existing.visitor_nickname,
            action: existing.action === 'water_farm' ? 'water_farm' : 'like_home',
            visitDate: existing.visit_date,
            createdAt: existing.created_at,
          },
          updatedSlot: null,
          hostUserId: host.id,
          visitorNickname,
        };
      }

      const info = this.db
        .prepare(
          `
          INSERT INTO friend_visit_logs (
            host_user_id, visitor_user_id, visitor_quwan_id, visitor_nickname,
            action, visit_date, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        )
        .run(
          host.id,
          visitorUserId,
          visitorQuwanId,
          visitorNickname,
          action,
          serverDate,
          nowIso,
        );

      if (info.changes !== 1) throw new Error('Visit was not recorded');
      const log: HomeVisitLogEntry = {
        id: Number(info.lastInsertRowid),
        visitorQuwanId,
        visitorNickname,
        action,
        visitDate: serverDate,
        createdAt: nowIso,
      };

      let saveRow: (SaveFullRow & { slot_index: number }) | undefined;
      if (visitorSlotIndex !== undefined) {
        saveRow = this.db
          .prepare(
            'SELECT slot_index, version, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
          )
          .get(visitorUserId, visitorSlotIndex) as (SaveFullRow & { slot_index: number }) | undefined;
      }
      if (visitorSlotIndex === undefined) {
        saveRow = this.db
          .prepare(
            'SELECT slot_index, version, updated_at, payload_json FROM saves WHERE user_id = ? ORDER BY updated_at DESC, slot_index ASC LIMIT 1',
          )
          .get(visitorUserId) as (SaveFullRow & { slot_index: number }) | undefined;
      }

      let updatedSlot: ClaimedMailSaveSlotCredit | null = null;
      if (saveRow) {
        const targetSlotIndex = parseSlotIndex(saveRow.slot_index);
        if (targetSlotIndex !== null) {
          const parsedSave = JSON.parse(saveRow.payload_json) as SaveSlot;
          const curPearls =
            typeof parsedSave.pearls === 'number' && Number.isFinite(parsedSave.pearls)
              ? Math.max(0, Math.floor(parsedSave.pearls))
              : 0;
          const curStamps =
            typeof parsedSave.stamps === 'number' && Number.isFinite(parsedSave.stamps)
              ? Math.max(0, Math.floor(parsedSave.stamps))
              : 0;
          const nextPearls = curPearls + BLESS_REWARD_PEARLS;
          const nextVersion = saveRow.version + 1;

          parsedSave.pearls = nextPearls;
          parsedSave.updatedAt = nowIso;
          const payloadJson = JSON.stringify(parsedSave);
          const artifacts = prepareSaveDualWriteArtifacts(
            visitorUserId,
            targetSlotIndex,
            nextVersion,
            nowIso,
            parsedSave,
            payloadJson,
          );

          const credit = this.db
            .prepare(
              `
              UPDATE saves
              SET version = ?,
                  pearls = ?,
                  updated_at = ?,
                  payload_json = ?,
                  payload_bin = ?,
                  state_hash = ?,
                  last_write_id = NULL,
                  last_write_hash = NULL,
                  last_write_overrides = NULL,
                  summary_json = ?,
                  dual_write_gen = dual_write_gen + 1,
                  row_rev = row_rev + 1
              WHERE user_id = ? AND slot_index = ?
            `,
            )
            .run(
              nextVersion,
              nextPearls,
              nowIso,
              payloadJson,
              artifacts.payloadBin,
              artifacts.stateHash,
              artifacts.summaryJson,
              visitorUserId,
              targetSlotIndex,
            );
          if (credit.changes !== 1) throw new Error('Visit save credit was not applied');
          syncLeaderboardScoreRow(
            this.db,
            visitorUserId,
            targetSlotIndex,
            nextVersion,
            parsedSave,
            nowIso,
          );

          updatedSlot = {
            slotIndex: targetSlotIndex,
            version: nextVersion,
            pearls: nextPearls,
            stamps: curStamps,
          };
        }
      }

      if (!updatedSlot) {
        // A legacy call without a slot must not consume the day's visit if
        // the account has no character to receive its pearls.
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'SLOT_EMPTY',
          message: '请先创建训练师，再来好友家浇水或点赞。',
        };
      }

      this.db.exec('COMMIT');
      this.deleteHotSaveCache(this.hotCacheKey(visitorUserId, updatedSlot.slotIndex));
      return {
        ok: true,
        newlyBlessed: true,
        rewardPearls: BLESS_REWARD_PEARLS,
        log,
        updatedSlot,
        hostUserId: host.id,
        visitorNickname,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  private setSummaryMetricsCache(key: string, entry: SaveSummaryMetricsCacheEntry): void {
    if (this.summaryMetricsCache.has(key)) {
      this.summaryMetricsCache.delete(key);
    } else if (this.summaryMetricsCache.size >= SAVE_SUMMARY_METRICS_CACHE_CAP) {
      const oldestKey = this.summaryMetricsCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.summaryMetricsCache.delete(oldestKey);
      }
    }
    this.summaryMetricsCache.set(key, entry);
  }

  private resolveTrainerSummaryFromRow(
    row: SaveSummaryIndexRow,
    pendingBackfills: PendingSaveSummaryBackfill[],
  ): SaveSummaryTrainerMetrics | null {
    const slotIdx = parseSlotIndex(row.slot_index);
    if (slotIdx === null) return null;

    const cacheKey = `${row.user_id}:${slotIdx}`;
    const sig = `${row.version}|${row.row_rev}|${row.updated_at}`;
    const cached = this.summaryMetricsCache.get(cacheKey);
    if (cached && cached.sig === sig && cached.rawSummaryJson === row.summary_json) {
      // Refresh LRU recency
      this.summaryMetricsCache.delete(cacheKey);
      this.summaryMetricsCache.set(cacheKey, cached);
      return cached.trainer;
    }

    const parsedFromSummary = parseCurrentSaveSummaryTrainer(
      row.summary_json,
      row.version,
      row.updated_at,
    );
    if (parsedFromSummary !== null) {
      this.setSummaryMetricsCache(cacheKey, {
        sig,
        rawSummaryJson: row.summary_json,
        trainer: parsedFromSummary,
      });
      return parsedFromSummary;
    }

    // Fallback when summary_json is NULL, legacy v1 (PR #30), outdated cpFormulaVersion, or malformed.
    const fallback = this.db
      .prepare(
        'SELECT version, updated_at, row_rev, payload_json, summary_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
      )
      .get(row.user_id, slotIdx) as
      | {
          version: number;
          updated_at: string;
          row_rev: number;
          payload_json: string;
          summary_json: string | null;
        }
      | undefined;

    if (!fallback) {
      this.summaryMetricsCache.delete(cacheKey);
      return null;
    }

    const freshSig = `${fallback.version}|${fallback.row_rev}|${fallback.updated_at}`;
    const freshParsed = parseCurrentSaveSummaryTrainer(
      fallback.summary_json,
      fallback.version,
      fallback.updated_at,
    );
    if (freshParsed !== null) {
      this.setSummaryMetricsCache(cacheKey, {
        sig: freshSig,
        rawSummaryJson: fallback.summary_json,
        trainer: freshParsed,
      });
      return freshParsed;
    }

    let parsedSave: SaveSlot | null = null;
    if (typeof fallback.payload_json === 'string' && fallback.payload_json) {
      try {
        const raw: unknown = JSON.parse(fallback.payload_json);
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
          parsedSave = raw as SaveSlot;
        }
      } catch {
        parsedSave = null;
      }
    }

    if (!parsedSave) {
      this.setSummaryMetricsCache(cacheKey, {
        sig: freshSig,
        rawSummaryJson: fallback.summary_json,
        trainer: null,
      });
      return null;
    }

    const trainer = extractSaveSummaryTrainerMetrics(parsedSave);
    const summaryJson = buildSaveSummaryCacheJson(
      row.user_id,
      slotIdx,
      fallback.version,
      fallback.updated_at,
      parsedSave,
      fallback.payload_json,
    );
    pendingBackfills.push({
      userId: row.user_id,
      slotIndex: slotIdx,
      version: fallback.version,
      updatedAt: fallback.updated_at,
      rowRev: fallback.row_rev,
      expectedSummaryJson: fallback.summary_json,
      summaryJson,
      trainer,
    });
    // Cache under the pre-backfill rawSummaryJson too so read-only SQLite connections don't re-parse.
    this.setSummaryMetricsCache(cacheKey, {
      sig: freshSig,
      rawSummaryJson: fallback.summary_json,
      trainer,
    });
    return trainer;
  }

  private getPreferredOrLatestSaveSummary(
    userId: number,
    preferredSlotIndex?: 0 | 1 | 2,
  ): {
    slotIndex: 0 | 1 | 2;
    version: number;
    updatedAt: string;
    trainer: SaveSummaryTrainerMetrics | null;
  } | null {
    let chosen: SaveSummaryIndexRow | undefined;
    if (preferredSlotIndex === undefined) {
      chosen = this.db
        .prepare(
          `
          SELECT user_id, slot_index, version, row_rev, updated_at, summary_json
          FROM saves
          WHERE user_id = ?
          ORDER BY updated_at DESC, slot_index ASC
          LIMIT 1
        `,
        )
        .get(userId) as SaveSummaryIndexRow | undefined;
    } else {
      const rows = this.db
        .prepare(
          `
          SELECT user_id, slot_index, version, row_rev, updated_at, summary_json
          FROM saves
          WHERE user_id = ?
          ORDER BY updated_at DESC, slot_index ASC
        `,
        )
        .all(userId) as unknown as SaveSummaryIndexRow[];
      chosen = rows.find((r) => r.slot_index === preferredSlotIndex) ?? rows[0];
    }

    if (!chosen) return null;
    const slotIdx = parseSlotIndex(chosen.slot_index);
    if (slotIdx === null) return null;

    const pendingBackfills: PendingSaveSummaryBackfill[] = [];
    const trainer = this.resolveTrainerSummaryFromRow(chosen, pendingBackfills);
    this.flushPendingSaveSummaryBackfills(pendingBackfills);
    return {
      slotIndex: slotIdx,
      version: chosen.version,
      updatedAt: chosen.updated_at,
      trainer,
    };
  }

  private getLatestSaveSummariesForUsers(
    userIds: number[],
  ): Map<number, SaveSummaryTrainerMetrics | null> {
    const out = new Map<number, SaveSummaryTrainerMetrics | null>();
    if (userIds.length === 0) return out;

    const uniqueIds = Array.from(new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (uniqueIds.length === 0) return out;

    const latestByUser = new Map<number, SaveSummaryIndexRow>();
    for (let offset = 0; offset < uniqueIds.length; offset += SAVE_SUMMARY_BATCH_QUERY_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(offset, offset + SAVE_SUMMARY_BATCH_QUERY_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = this.db
        .prepare(
          `
          SELECT user_id, slot_index, version, row_rev, updated_at, summary_json
          FROM saves
          WHERE user_id IN (${placeholders})
        `,
        )
        .all(...chunk) as unknown as SaveSummaryIndexRow[];

      for (const row of rows) {
        const prev = latestByUser.get(row.user_id);
        if (
          !prev ||
          row.updated_at > prev.updated_at ||
          (row.updated_at === prev.updated_at && row.slot_index < prev.slot_index)
        ) {
          latestByUser.set(row.user_id, row);
        }
      }
    }

    const pendingBackfills: PendingSaveSummaryBackfill[] = [];
    for (const [uid, row] of latestByUser) {
      out.set(uid, this.resolveTrainerSummaryFromRow(row, pendingBackfills));
    }
    this.flushPendingSaveSummaryBackfills(pendingBackfills);
    return out;
  }

  private syncDirtyLeaderboardScores(): void {
    const pickDirtyStmt = this.db.prepare(
      `
      SELECT user_id, slot_index, dirty_seq
      FROM leaderboard_dirty
      WHERE user_id > ? OR (user_id = ? AND slot_index > ?)
      ORDER BY user_id ASC, slot_index ASC
      LIMIT ?
    `,
    );
    const loadStmt = this.db.prepare(`
      SELECT
        u.quwan_id,
        u.display_name,
        s.version,
        s.updated_at,
        s.payload_json
      FROM saves s
      JOIN users u ON u.id = s.user_id
      WHERE s.user_id = ? AND s.slot_index = ?
      LIMIT 1
    `);
    const readSeqStmt = this.db.prepare(
      'SELECT dirty_seq FROM leaderboard_dirty WHERE user_id = ? AND slot_index = ? LIMIT 1',
    );
    const delLbStmt = this.db.prepare(
      'DELETE FROM leaderboard_scores WHERE user_id = ? AND slot_index = ?',
    );
    const clearDirtyStmt = this.db.prepare(
      'DELETE FROM leaderboard_dirty WHERE user_id = ? AND slot_index = ? AND dirty_seq <= ?',
    );

    let lastUserId = -1;
    let lastSlotIndex = -1;
    for (;;) {
      const dirty = pickDirtyStmt.all(
        lastUserId,
        lastUserId,
        lastSlotIndex,
        LEADERBOARD_BACKFILL_BATCH_SIZE,
      ) as Array<{
        user_id: number;
        slot_index: number;
        dirty_seq: number;
      }>;
      if (dirty.length === 0) return;

      for (const pair of dirty) {
        const { user_id: userId, slot_index: slotIndex, dirty_seq: dirtySeq } = pair;
        lastUserId = userId;
        lastSlotIndex = slotIndex;
        if (slotIndex !== 0 && slotIndex !== 1 && slotIndex !== 2) {
          delLbStmt.run(userId, slotIndex);
          clearDirtyStmt.run(userId, slotIndex, dirtySeq);
          continue;
        }
        const row = loadStmt.get(userId, slotIndex) as
          | {
              quwan_id: string;
              display_name: string;
              version: number;
              updated_at: string;
              payload_json: string;
            }
          | undefined;

        this.db.exec('BEGIN IMMEDIATE');
        try {
          const curDirty = readSeqStmt.get(userId, slotIndex) as { dirty_seq: number } | undefined;
          if (curDirty && curDirty.dirty_seq > dirtySeq) {
            // A concurrent writer updated saves after our snapshot read: preserve newer dirty_seq and never overwrite with stale data.
            this.db.exec('COMMIT');
            continue;
          }
          if (!row) {
            delLbStmt.run(userId, slotIndex);
            clearDirtyStmt.run(userId, slotIndex, dirtySeq);
            this.db.exec('COMMIT');
            continue;
          }
          let parsed: SaveSlot | null = null;
          try {
            const raw = JSON.parse(row.payload_json) as unknown;
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
              parsed = raw as SaveSlot;
            }
          } catch {
            parsed = null;
          }
          if (!parsed) {
            delLbStmt.run(userId, slotIndex);
            clearDirtyStmt.run(userId, slotIndex, dirtySeq);
            this.db.exec('COMMIT');
            continue;
          }
          upsertLeaderboardScoreInDb(
            this.db,
            userId,
            slotIndex,
            row.version,
            row.quwan_id,
            row.display_name,
            parsed,
            row.updated_at,
            dirtySeq,
          );
          this.db.exec('COMMIT');
        } catch (err) {
          try {
            this.db.exec('ROLLBACK');
          } catch {
            // ignore rollback error
          }
          throw err;
        }
      }

      if (dirty.length < LEADERBOARD_BACKFILL_BATCH_SIZE) return;
    }
  }

  getGlobalLeaderboardSnapshot(kind: LeaderboardKind): {
    updatedAt: string;
    rows: RankedLeaderboardRow[];
  } {
    this.syncDirtyLeaderboardScores();
    const scoreCol =
      kind === 'power'
        ? 'total_power'
        : kind === 'pokedex'
          ? 'caught_count'
          : kind === 'tower'
            ? 'dream_tower_floor'
            : 'honor_points';

    // Single covering SQL over materialized `leaderboard_scores` (0 JSON.parse, 1 SQL).
    const rows = this.db
      .prepare(
        `
        WITH ranked_slots AS (
          SELECT
            user_id,
            quwan_id,
            nickname,
            gender,
            costume_id,
            starter_id,
            ${scoreCol} AS score,
            badge_count,
            caught_count,
            total_power,
            dream_tower_floor,
            honor_points,
            honor_level,
            ROW_NUMBER() OVER (
              PARTITION BY user_id
              ORDER BY ${scoreCol} DESC, badge_count DESC, total_power DESC, slot_index ASC
            ) AS rn
          FROM leaderboard_scores
        )
        SELECT
          user_id,
          quwan_id,
          nickname,
          gender,
          costume_id,
          starter_id,
          score,
          badge_count,
          caught_count,
          total_power,
          dream_tower_floor,
          honor_points,
          honor_level
        FROM ranked_slots
        WHERE rn = 1
        ORDER BY score DESC, badge_count DESC, user_id ASC
      `,
      )
      .all() as Array<{
      user_id: number;
      quwan_id: string;
      nickname: string;
      gender: 'M' | 'F';
      costume_id: string;
      starter_id: string;
      score: number;
      badge_count: number;
      caught_count: number;
      total_power: number;
      dream_tower_floor: number;
      honor_points: number;
      honor_level: number;
    }>;

    const ranked: RankedLeaderboardRow[] = rows.map((item, idx) => ({
      userId: Number(item.user_id),
      entry: {
        rank: idx + 1,
        quwanId: item.quwan_id,
        nickname: item.nickname,
        gender: item.gender === 'F' ? 'F' : 'M',
        costumeId: item.costume_id,
        starterId: item.starter_id,
        score: Number(item.score),
        badgeCount: Number(item.badge_count),
        caughtCount: Number(item.caught_count),
        totalPower: Number(item.total_power),
        dreamTowerFloor: Number(item.dream_tower_floor),
        honorPoints: Number(item.honor_points),
        honorLevel: Number(item.honor_level),
      },
    }));

    return {
      updatedAt: new Date(this.now()).toISOString(),
      rows: ranked,
    };
  }

  getGlobalLeaderboards(
    kind: LeaderboardKind,
    limit = 30,
    viewerUserId: number | null = null,
    isOnlineLookup: (uid: number) => boolean = () => false,
  ): GlobalLeaderboardResult {
    const clampedLimit = Math.max(1, Math.min(50, Math.floor(Number.isFinite(limit) ? limit : 30)));
    const snap = this.getGlobalLeaderboardSnapshot(kind);
    const entries: LeaderboardEntry[] = snap.rows.slice(0, clampedLimit).map((r) => ({
      ...r.entry,
      online: isOnlineLookup(r.userId),
    }));

    let myRank: LeaderboardEntry | null = null;
    if (viewerUserId !== null) {
      const found = snap.rows.find((r) => r.userId === viewerUserId);
      if (found) {
        myRank = {
          ...found.entry,
          online: isOnlineLookup(found.userId),
        };
      }
    }

    return {
      kind,
      updatedAt: snap.updatedAt,
      entries,
      myRank,
    };
  }

  getUserAllowTownMirror(userId: number): boolean {
    const row = this.db
      .prepare('SELECT allow_town_mirror FROM user_town_mirror_prefs WHERE user_id = ? LIMIT 1')
      .get(userId) as { allow_town_mirror?: number | null } | undefined;
    if (!row) return true;
    return row.allow_town_mirror !== 0;
  }

  getTownMirrorPrefsRevision(): number {
    return this.townMirrorPrefsRevision;
  }

  setUserAllowTownMirror(userId: number, allowed: boolean): boolean {
    const val = allowed ? 1 : 0;
    const updatedAt = new Date(this.now()).toISOString();
    this.db
      .prepare(
        `INSERT INTO user_town_mirror_prefs (user_id, allow_town_mirror, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           allow_town_mirror = excluded.allow_town_mirror,
           updated_at = excluded.updated_at`,
      )
      .run(userId, val, updatedAt);
    this.townMirrorPrefsRevision += 1;
    return allowed;
  }

  private setMirrorNullSummaryCache(key: string, entry: MirrorNullSummaryCacheEntry): void {
    if (this.mirrorNullSummaryCache.has(key)) {
      this.mirrorNullSummaryCache.delete(key);
    } else if (this.mirrorNullSummaryCache.size >= MIRROR_NULL_SUMMARY_CACHE_CAP) {
      const oldestKey = this.mirrorNullSummaryCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.mirrorNullSummaryCache.delete(oldestKey);
      }
    }
    this.mirrorNullSummaryCache.set(key, entry);
  }

  private flushPendingSaveSummaryBackfills(pending: PendingSaveSummaryBackfill[]): void {
    if (pending.length === 0) return;
    const updateStmt = this.db.prepare(`
      UPDATE saves
      SET summary_json = ?
      WHERE user_id = ?
        AND slot_index = ?
        AND version = ?
        AND updated_at = ?
        AND row_rev = ?
        AND summary_json IS ?
    `);
    try {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const item of pending) {
          const res = updateStmt.run(
            item.summaryJson,
            item.userId,
            item.slotIndex,
            item.version,
            item.updatedAt,
            item.rowRev,
            item.expectedSummaryJson,
          );
          if (Number(res.changes) > 0) {
            const key = `${item.userId}:${item.slotIndex}`;
            this.mirrorNullSummaryCache.delete(key);
            if (item.trainer) {
              this.setSummaryMetricsCache(key, {
                sig: `${item.version}|${item.rowRev}|${item.updatedAt}`,
                rawSummaryJson: item.summaryJson,
                trainer: item.trainer,
              });
            } else {
              this.summaryMetricsCache.delete(key);
            }
          }
        }
        this.db.exec('COMMIT');
      } catch {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
      }
    } catch {
      // Ignore write failures (e.g. read-only SQLite connection); in-memory cache still prevents repeat parses.
    }
  }

  private resolveTownMirrorCandidateRow(
    row: TownMirrorSqlRow,
    slotIdx: 0 | 1 | 2,
    pendingBackfills: PendingSaveSummaryBackfill[],
  ): TownMirrorCandidateRecord | null {
    let gender: 'M' | 'F' = row.lb_gender === 'F' ? 'F' : 'M';
    let costumeId = typeof row.lb_costume_id === 'string' && row.lb_costume_id ? row.lb_costume_id : 'starter_cap';
    let followerSpeciesId: string | null = null;
    let followerShiny = false;
    let totalPower = typeof row.lb_total_power === 'number' && Number.isFinite(row.lb_total_power)
      ? Math.max(0, Math.floor(row.lb_total_power))
      : 0;
    let hasParty = false;
    let summaryValid = false;

    if (typeof row.summary_json === 'string' && row.summary_json) {
      try {
        const parsed: unknown = JSON.parse(row.summary_json);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const summary = parsed as Partial<SaveSummaryCacheEntry>;
          if (
            summary.version === row.version &&
            summary.updatedAt === row.updated_at &&
            typeof summary.deleteTag === 'string' &&
            summary.deleteTag.length > 2
          ) {
            summaryValid = true;
            if (summary.gender === 'M' || summary.gender === 'F') gender = summary.gender;
            if (typeof summary.equippedCostumeId === 'string' && summary.equippedCostumeId) {
              costumeId = summary.equippedCostumeId;
            }
            if (Array.isArray(summary.partyPreview) && summary.partyPreview.length > 0) {
              hasParty = true;
              const lead =
                (typeof summary.followUid === 'string'
                  ? summary.partyPreview.find((p) => p && p.uid === summary.followUid)
                  : undefined) ?? summary.partyPreview[0];
              if (lead) {
                const sid = lead.displaySpeciesId || lead.speciesId;
                if (typeof sid === 'string' && SPECIES[sid]) {
                  followerSpeciesId = sid;
                  followerShiny = Boolean(lead.isShiny);
                }
              }
            }
            if (
              totalPower === 0 &&
              summary.schemaVersion === SAVE_SUMMARY_SCHEMA_VERSION &&
              summary.cpFormulaVersion === LEADERBOARD_CP_FORMULA_VERSION &&
              summary.trainer &&
              typeof summary.trainer.totalPower === 'number' &&
              Number.isFinite(summary.trainer.totalPower) &&
              summary.trainer.totalPower > 0
            ) {
              totalPower = Math.floor(summary.trainer.totalPower);
            }
          }
        }
      } catch {
        // Malformed summary_json — fall back to payload_json below
      }
    }

    // Only inspect payload_json when summary_json is missing or invalid; never re-query for a valid empty party.
    if (!summaryValid) {
      const cacheKey = `${row.user_id}:${slotIdx}`;
      const sig = `${row.version}|${row.row_rev}|${row.updated_at}`;
      const cached = this.mirrorNullSummaryCache.get(cacheKey);
      if (cached && cached.sig === sig) {
        hasParty = cached.hasParty;
        gender = cached.gender;
        costumeId = cached.costumeId;
        followerSpeciesId = cached.followerSpeciesId;
        followerShiny = cached.followerShiny;
        if (totalPower === 0) {
          totalPower = cached.fallbackTotalPower;
        }
      } else {
        const fallback = this.db
          .prepare(
            'SELECT version, updated_at, row_rev, payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
          )
          .get(row.user_id, slotIdx) as
          | { version: number; updated_at: string; row_rev: number; payload_json: string }
          | undefined;
        let fallbackTotalPower = 0;
        if (fallback && typeof fallback.payload_json === 'string' && fallback.payload_json) {
          try {
            const raw: unknown = JSON.parse(fallback.payload_json);
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
              const save = raw as Partial<SaveSlot>;
              if (save.gender === 'M' || save.gender === 'F') gender = save.gender;
              if (typeof save.equippedCostumeId === 'string' && save.equippedCostumeId) {
                costumeId = save.equippedCostumeId;
              }
              const party = Array.isArray(save.party) ? save.party : [];
              if (party.length > 0) {
                hasParty = true;
                const lead = party.find((p) => p && p.uid === save.followUid) ?? party[0];
                if (lead) {
                  const sid = lead.displaySpeciesId || lead.speciesId;
                  if (typeof sid === 'string' && SPECIES[sid]) {
                    followerSpeciesId = sid;
                    followerShiny = Boolean(lead.isShiny);
                  }
                }
                if (totalPower === 0) {
                  fallbackTotalPower = computeSaveCombatPower(save as SaveSlot);
                  totalPower = fallbackTotalPower;
                }
              }
              if (row.summary_json === null) {
                const summaryJson = buildSaveSummaryCacheJson(
                  row.user_id,
                  slotIdx,
                  fallback.version,
                  fallback.updated_at,
                  save as SaveSlot,
                  fallback.payload_json,
                );
                pendingBackfills.push({
                  userId: row.user_id,
                  slotIndex: slotIdx,
                  version: fallback.version,
                  updatedAt: fallback.updated_at,
                  rowRev: fallback.row_rev,
                  expectedSummaryJson: null,
                  summaryJson,
                });
              }
            }
          } catch {
            // Skip malformed save JSON; cache negative result by sig so it is not re-parsed every refresh.
          }
        }
        this.setMirrorNullSummaryCache(cacheKey, {
          sig,
          hasParty,
          gender,
          costumeId,
          followerSpeciesId,
          followerShiny,
          fallbackTotalPower,
        });
      }
    }

    if (!hasParty) return null;
    const sanitizedAvatar = sanitizeAvatar({
      gender,
      costumeId,
      followerSpeciesId,
      followerShiny,
    });
    const safeMapId = sanitizeMapId(row.map_id) ?? 'shanbei';

    return {
      userId: row.user_id,
      quwanId: row.quwan_id,
      nickname: sanitizeNickname(row.player_name, `训练师#${row.user_id}`),
      mapId: safeMapId,
      avatar: {
        gender: sanitizedAvatar.gender,
        costumeId: sanitizedAvatar.costumeId,
        followerSpeciesId: sanitizedAvatar.followerSpeciesId ?? null,
        followerShiny: Boolean(sanitizedAvatar.followerShiny),
      },
      lastActiveAt: row.updated_at,
      totalPower,
      badgeCount: Math.max(0, Math.floor(Number(row.badge_count) || 0)),
    };
  }

  /**
   * Read lightweight active trainer snapshots eligible for town offline mirror patrol.
   * Walks covering index `idx_saves_updated_at` in `(updated_at DESC, user_id ASC, slot_index ASC)`
   * order (zero table scan, zero temp B-tree, zero `payload_json` projection) with a slim first
   * batch (`safeLimit + 24`, capped at `safeLimit * 3`) and covering-index keyset continuation
   * whenever multi-slot, empty-party, or invalid-summary rows leave fewer than `safeLimit`
   * distinct candidates. Lazily backfills missing `summary_json` without mutating `payload_json`
   * or `updated_at`.
   */
  listTownMirrorCandidates(limit = 120): TownMirrorCandidateRecord[] {
    const normalizedLimit = Number.isFinite(limit) ? Math.floor(limit) : 120;
    if (normalizedLimit <= 0) return [];
    const safeLimit = Math.min(200, normalizedLimit);
    const maxScanRows = safeLimit * TOWN_MIRROR_MAX_SCAN_MULTIPLIER;

    const selectFrom = `
      SELECT
        s.user_id,
        s.slot_index,
        s.version,
        s.row_rev,
        u.quwan_id,
        s.player_name,
        s.map_id,
        s.badge_count,
        s.updated_at,
        s.summary_json,
        l.total_power AS lb_total_power,
        l.gender AS lb_gender,
        l.costume_id AS lb_costume_id
      FROM saves s
      CROSS JOIN users u ON u.id = s.user_id
      LEFT JOIN user_town_mirror_prefs p ON p.user_id = s.user_id
      LEFT JOIN leaderboard_scores l
        ON l.user_id = s.user_id AND l.slot_index = s.slot_index
    `;

    const seenUsers = new Set<number>();
    const out: TownMirrorCandidateRecord[] = [];
    const pendingBackfills: PendingSaveSummaryBackfill[] = [];
    let cursorStmt: ReturnType<DatabaseSync['prepare']> | null = null;
    let cursor: { updatedAt: string; userId: number; slotIndex: number } | null = null;
    let scannedRows = 0;
    let batchLimit = Math.min(safeLimit + TOWN_MIRROR_FIRST_BATCH_BUFFER, maxScanRows);

    while (out.length < safeLimit && scannedRows < maxScanRows) {
      let rows: TownMirrorSqlRow[];
      if (cursor === null) {
        rows = this.db
          .prepare(
            `${selectFrom}
            WHERE +s.user_id > 0
              AND +s.slot_index IN (0, 1, 2)
              AND COALESCE(p.allow_town_mirror, 1) = 1
            ORDER BY s.updated_at DESC, s.user_id ASC, s.slot_index ASC
            LIMIT ?
          `,
          )
          .all(batchLimit) as unknown as TownMirrorSqlRow[];
      } else {
        if (cursorStmt === null) {
          cursorStmt = this.db.prepare(
            `${selectFrom}
            WHERE s.updated_at <= ?
              AND (
                +s.updated_at < ?
                OR (+s.updated_at = ? AND (+s.user_id > ? OR (+s.user_id = ? AND +s.slot_index > ?)))
              )
              AND +s.user_id > 0
              AND +s.slot_index IN (0, 1, 2)
              AND COALESCE(p.allow_town_mirror, 1) = 1
            ORDER BY s.updated_at DESC, s.user_id ASC, s.slot_index ASC
            LIMIT ?
          `,
          );
        }
        rows = cursorStmt.all(
          cursor.updatedAt,
          cursor.updatedAt,
          cursor.updatedAt,
          cursor.userId,
          cursor.userId,
          cursor.slotIndex,
          batchLimit,
        ) as unknown as TownMirrorSqlRow[];
      }

      if (rows.length === 0) break;
      scannedRows += rows.length;

      let batchAccepted = 0;
      for (const row of rows) {
        const slotIdx = parseSlotIndex(row.slot_index);
        if (slotIdx === null) continue;
        if (seenUsers.has(row.user_id)) continue;
        seenUsers.add(row.user_id);

        const candidate = this.resolveTownMirrorCandidateRow(row, slotIdx, pendingBackfills);
        if (!candidate) continue;
        out.push(candidate);
        batchAccepted += 1;

        if (out.length >= safeLimit) break;
      }

      if (out.length >= safeLimit) break;
      if (rows.length < batchLimit) break;
      if (scannedRows >= maxScanRows) break;

      const lastRow = rows[rows.length - 1]!;
      const nextCursor = {
        updatedAt: lastRow.updated_at,
        userId: lastRow.user_id,
        slotIndex: lastRow.slot_index,
      };
      if (
        cursor !== null &&
        (nextCursor.updatedAt > cursor.updatedAt ||
          (nextCursor.updatedAt === cursor.updatedAt &&
            (nextCursor.userId < cursor.userId ||
              (nextCursor.userId === cursor.userId && nextCursor.slotIndex <= cursor.slotIndex))))
      ) {
        break;
      }
      cursor = nextCursor;

      const remainingBudget = maxScanRows - scannedRows;
      const remainingNeeded = safeLimit - out.length;
      const estimatedNextRows =
        batchAccepted > 0
          ? Math.ceil((remainingNeeded * rows.length) / batchAccepted) + TOWN_MIRROR_FIRST_BATCH_BUFFER
          : remainingNeeded + TOWN_MIRROR_FIRST_BATCH_BUFFER;
      batchLimit = Math.min(remainingBudget, Math.max(remainingNeeded, estimatedNextRows));
    }

    this.flushPendingSaveSummaryBackfills(pendingBackfills);
    return out;
  }

  /**
   * Read a single opted-in user's latest town mirror candidate via PK lookup (<= 3 save slots).
   * Used by `TownMirrorPool` to reflect save/appearance/privacy updates immediately without busting the pool cache.
   */
  getTownMirrorCandidateForUser(userId: number): TownMirrorCandidateRecord | null {
    if (!Number.isInteger(userId) || userId <= 0) return null;
    const rows = this.db
      .prepare(
        `
        SELECT
          s.user_id,
          s.slot_index,
          s.version,
          s.row_rev,
          u.quwan_id,
          s.player_name,
          s.map_id,
          s.badge_count,
          s.updated_at,
          s.summary_json,
          l.total_power AS lb_total_power,
          l.gender AS lb_gender,
          l.costume_id AS lb_costume_id
        FROM saves s
        JOIN users u ON u.id = s.user_id
        LEFT JOIN user_town_mirror_prefs p ON p.user_id = s.user_id
        LEFT JOIN leaderboard_scores l
          ON l.user_id = s.user_id AND l.slot_index = s.slot_index
        WHERE s.user_id = ?
          AND +s.slot_index IN (0, 1, 2)
          AND COALESCE(p.allow_town_mirror, 1) = 1
      `,
      )
      .all(userId) as unknown as TownMirrorSqlRow[];

    if (rows.length === 0) return null;
    let latest: TownMirrorSqlRow | undefined;
    for (const row of rows) {
      if (
        !latest ||
        row.updated_at > latest.updated_at ||
        (row.updated_at === latest.updated_at && row.slot_index < latest.slot_index)
      ) {
        latest = row;
      }
    }
    if (!latest) return null;
    const slotIdx = parseSlotIndex(latest.slot_index);
    if (slotIdx === null) return null;

    const pendingBackfills: PendingSaveSummaryBackfill[] = [];
    const candidate = this.resolveTownMirrorCandidateRow(latest, slotIdx, pendingBackfills);
    this.flushPendingSaveSummaryBackfills(pendingBackfills);
    return candidate;
  }

  getPvpSavedRoster(userId: number, slotIndex?: 0 | 1 | 2): PvpSavedRoster | null {
    const row = this.getPreferredOrLatestSaveSlot(userId, slotIndex);
    if (!row) return null;
    // Keep the existing roster lookup for battle compatibility. Only an exact
    // selection can receive rewards. Use the version from the same SQL row.
    return {
      playerName: row.save.playerName,
      party: row.save.party,
      selectedSlot: row.slotIndex === slotIndex && row.save.slotIndex === slotIndex
        ? { userId, slotIndex, version: row.version }
        : null,
    };
  }

  /** Look up an offline player's latest party snapshot for town mirror sparring. */
  getTownMirrorSparTarget(quwanId: string): TownMirrorSparTargetRecord | null {
    const user = this.findUserByQuwanId(quwanId);
    if (!user) return null;
    const latestSlot = this.getPreferredOrLatestSaveSlot(user.id);
    const party = Array.isArray(latestSlot?.save?.party) ? latestSlot.save.party : [];
    const nickname = latestSlot?.save?.playerName
      ? sanitizeNickname(latestSlot.save.playerName, user.displayName)
      : sanitizeNickname(user.displayName);
    return {
      userId: user.id,
      quwanId: user.quwanId,
      nickname,
      allowTownMirror: user.allowTownMirror,
      party,
      lastActiveAt: latestSlot?.updatedAt ?? user.lastLoginAt ?? null,
    };
  }

  /**
   * Atomically evaluate and grant the daily light encouragement reward for a town-mirror spar:
   * - Up to `TOWN_MIRROR_DAILY_REWARD_LIMIT` (3) distinct targets per Beijing calendar day.
   * - At most 1 reward per `(challengerUserId, targetUserId)` per Beijing day.
   * - Never touches `pvp_ratings` or any target player resource.
   */
  claimTownMirrorSparReward(params: {
    challengerUserId: number;
    targetUserId: number;
    matchId: string;
    rewardDate: string;
    challengerSlot: PvpSlotSelection | null;
    pearls?: number;
  }): TownMirrorSparRewardInfo {
    const rewardPearls = Math.max(0, Math.floor(params.pearls ?? TOWN_MIRROR_REWARD_PEARLS));
    const limit = TOWN_MIRROR_DAILY_REWARD_LIMIT;
    const nowIso = new Date(this.now()).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existingTarget = this.db
        .prepare(
          `SELECT id FROM town_mirror_spar_rewards
           WHERE challenger_user_id = ? AND target_user_id = ? AND reward_date = ?
           LIMIT 1`,
        )
        .get(params.challengerUserId, params.targetUserId, params.rewardDate) as
        | { id: number }
        | undefined;

      const countRow = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM town_mirror_spar_rewards
           WHERE challenger_user_id = ? AND reward_date = ?`,
        )
        .get(params.challengerUserId, params.rewardDate) as { cnt?: number } | undefined;
      const usedCount = Number(countRow?.cnt ?? 0);

      const noReward: TownMirrorSparRewardInfo = {
        pearlsGranted: 0,
        dailyRewardedCount: usedCount,
        dailyRewardLimit: limit,
        targetAlreadyRewarded: Boolean(existingTarget),
        dailyCapReached: usedCount >= limit,
        updatedSlot: null,
      };
      if (existingTarget || usedCount >= limit) {
        this.db.exec('COMMIT');
        return noReward;
      }

      // Deletion retires the entire range of versions up to that point.
      // Autosaves can advance the same character; even a same-timestamp
      // replacement cannot inherit a match from a retired version.
      const selected = params.challengerSlot;
      if (
        !selected || selected.userId !== params.challengerUserId ||
        parseSlotIndex(selected.slotIndex) === null || !Number.isSafeInteger(selected.version)
      ) {
        this.db.exec('ROLLBACK');
        return noReward;
      }
      const current = this.getSaveSlot(params.challengerUserId, selected.slotIndex);
      if (
        !current ||
        current.save.slotIndex !== selected.slotIndex ||
        selected.version > current.version ||
        selected.version <= retiredSlotVersion(this.db, params.challengerUserId, selected.slotIndex)
      ) {
        this.db.exec('ROLLBACK');
        return noReward;
      }

      const ledger = this.db
        .prepare(
          `INSERT INTO town_mirror_spar_rewards (
             challenger_user_id, target_user_id, reward_date, match_id, pearls_granted, created_at
           ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.challengerUserId,
          params.targetUserId,
          params.rewardDate,
          params.matchId,
          rewardPearls,
          nowIso,
        );
      if (ledger.changes !== 1) {
        this.db.exec('ROLLBACK');
        return noReward;
      }
      const result: TownMirrorSparRewardInfo = {
        pearlsGranted: rewardPearls,
        dailyRewardedCount: usedCount + 1,
        dailyRewardLimit: limit,
        targetAlreadyRewarded: false,
        dailyCapReached: usedCount + 1 >= limit,
        updatedSlot: null,
      };
      if (rewardPearls === 0) {
        this.db.exec('COMMIT');
        return result;
      }

      const { slotIndex, save } = current;
      const pearls = Number.isFinite(save.pearls) ? Math.max(0, Math.floor(save.pearls)) : 0;
      const stamps = Number.isFinite(save.stamps) ? Math.max(0, Math.floor(save.stamps)) : 0;
      const nextVersion = current.version + 1;
      save.pearls = pearls + rewardPearls;
      save.updatedAt = nowIso;
      const payloadJson = JSON.stringify(save);
      const artifacts = prepareSaveDualWriteArtifacts(
        params.challengerUserId, slotIndex, nextVersion, nowIso, save, payloadJson,
      );
      const credit = this.db
        .prepare(
          `UPDATE saves
           SET version = ?,
               pearls = ?,
               updated_at = ?,
               payload_json = ?,
               payload_bin = ?,
               state_hash = ?,
               last_write_id = NULL,
               last_write_hash = NULL,
               last_write_overrides = NULL,
               summary_json = ?,
               dual_write_gen = dual_write_gen + 1,
               row_rev = row_rev + 1
           WHERE user_id = ? AND slot_index = ? AND version = ?`,
        )
        .run(
          nextVersion,
          save.pearls,
          nowIso,
          payloadJson,
          artifacts.payloadBin,
          artifacts.stateHash,
          artifacts.summaryJson,
          params.challengerUserId,
          slotIndex,
          current.version,
        );
      if (credit.changes !== 1) {
        this.db.exec('ROLLBACK');
        return noReward;
      }

      syncLeaderboardScoreRow(this.db, params.challengerUserId, slotIndex, nextVersion, save, nowIso);
      this.db.exec('COMMIT');
      this.deleteHotSaveCache(this.hotCacheKey(params.challengerUserId, slotIndex));
      result.updatedSlot = { slotIndex, version: nextVersion, pearls: save.pearls, stamps };
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  /**
   * 仅当服务端东八区时钟处于元旦资格窗内时，幂等锁定账号领取资格（绝不触碰 player_mails）。
   */
  ensureHolidayEventQualified(
    userId: number,
    eventKey: string = NEW_YEAR_2027_EVENT_KEY,
    nowMs: number = this.now(),
  ): boolean {
    if (eventKey === NEW_YEAR_2027_EVENT_KEY && !isWithinNewYearQualifyWindow(nowMs)) {
      return false;
    }
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO holiday_event_grants (user_id, event_key, qualified_at)
         VALUES (?, ?, ?)`,
      )
      .run(userId, eventKey, Math.floor(nowMs));
    return Number(res.changes) > 0;
  }

  getHolidayEventGrant(
    userId: number,
    eventKey: string = NEW_YEAR_2027_EVENT_KEY,
  ): HolidayEventGrantRecord | null {
    const row = this.db
      .prepare(
        `SELECT user_id, event_key, qualified_at, claimed_at, claimed_slot_index, claimed_pet_uid
         FROM holiday_event_grants
         WHERE user_id = ? AND event_key = ?
         LIMIT 1`,
      )
      .get(userId, eventKey) as
      | {
          user_id: number;
          event_key: string;
          qualified_at: number;
          claimed_at: number | null;
          claimed_slot_index: number | null;
          claimed_pet_uid: string | null;
        }
      | undefined;
    if (!row) return null;
    const slot =
      row.claimed_slot_index === 0 || row.claimed_slot_index === 1 || row.claimed_slot_index === 2
        ? row.claimed_slot_index
        : null;
    return {
      userId: row.user_id,
      eventKey: row.event_key,
      qualifiedAt: row.qualified_at,
      claimedAt: row.claimed_at,
      claimedSlotIndex: slot,
      claimedPetUid: row.claimed_pet_uid,
    };
  }
}
