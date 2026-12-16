/**
 * Isomorphic `SNJD` v2 Keyed Structural Binary Delta Engine:
 * - Fixed 64-byte cache-line header (byte-aligned with SPEC v2)
 * - Keyed `uid`-based pet diffing (`PET_PATCH`, `PET_ADD`, `PET_REMOVE`, `PET_MOVE`, `PET_REORDER`)
 * - Single-bit/species dex diffs (`DEX_SEEN_PATCH`, `DEX_CAUGHT_PATCH`)
 * - Sub-section diffs for `v3`, `v4`, `flags`, `items`, `eggs`, `daily`, `stats`, unknown root keys
 * - Full support for both CompactBin (`flags bit3=0`) and CanonicalJSON (`flags bit3=0x08`) bodies
 * - Cryptographic `baseHash` & `targetHash` self-verification + server-owned field preservation
 */

import type { AuthoritativeOverrides } from '../protocol.ts';
import type {
  MapId,
  SaveSlot,
  SpriteInstance,
  Stats,
} from '../../src/data/types.ts';
import {
  KNOWN_PET_KEYS,
  KNOWN_ROOT_KEYS,
  type PetByteCache,
  type SlotIndex,
  STAT_KEYS,
  computeRoleFingerprintBytes,
  computeStateHashBytes,
  decodeDaily,
  decodeEgg,
  decodePet,
  decodePetRf,
  decodeStats,
  decodeV3,
  decodeV4,
  encodeDaily,
  encodeEgg,
  encodePet,
  encodePetRf,
  encodeStats,
  encodeV3,
  encodeV4,
  enforceServerOwnedFields,
  sanitizePetInvariants,
} from './codec.ts';
import { SaveDictionary, getDefaultDictionary } from './dictionary.ts';
import {
  type GoDeltaPatchOp,
  applyGoJsonDeltaOps,
  computeGoCanonicalStateHashBytes,
} from './interop.ts';
import { canonicalEquals, decodeTlv, encodeTlv } from './tlv.ts';
import {
  BinReader,
  BinWriter,
  MAX_CONTAINER_ITEMS,
  MAX_DELTA_OPS,
  MAX_UNCOMPRESSED_BYTES,
  MalformedFrameError,
  assertSafeKey,
  bytesEqual,
  bytesToHex,
  compareKeys,
  crc32,
  deflateRaw,
  deflateRawAsync,
  hasSyncDeflateRuntime,
  inflateRawBounded,
  inflateRawBoundedAsync,
  normZero,
  randomWriteIdBytes,
  sortedKeys,
} from './wire.ts';

export const SNJD_MAGIC = [0x53, 0x4e, 0x4a, 0x44] as const; // "SNJD"
export const SNJD_FORMAT_VERSION = 2;
export const SNJD_HEADER_BYTES = 64;
export const SNJD_FLAG_DEFLATE = 1 << 0;
/** bit3 (0x08): 0 = CompactBin SPEC v2 opcodes (0x01..0x14); 1 = CanonicalJSON GoDeltaPatchOp[] */
export const SNJD_FLAG_JSON_BODY = 1 << 3;
const SNJD_KNOWN_FLAGS_MASK = SNJD_FLAG_DEFLATE | SNJD_FLAG_JSON_BODY;

// Delta OpCodes (aligned with SPEC.md)
export const OP_SET_POS = 0x01;
export const OP_SET_TIMESTAMPS = 0x02;
export const OP_SET_RESOURCES = 0x03;
export const OP_SET_META = 0x04;
export const OP_DEX_SEEN_PATCH = 0x05;
export const OP_DEX_CAUGHT_PATCH = 0x06;
export const OP_ITEMS_PATCH = 0x07;
export const OP_PET_PATCH = 0x08;
export const OP_PET_ADD = 0x09;
export const OP_PET_REMOVE = 0x0a;
export const OP_PET_MOVE = 0x0b;
export const OP_PET_REORDER = 0x0c;
export const OP_STRING_ARRAY_PATCH = 0x0d;
export const OP_FLAGS_PATCH = 0x0e;
export const OP_EGGS_PATCH = 0x0f;
export const OP_DAILY_PATCH = 0x10;
export const OP_STATS_PATCH = 0x11;
export const OP_V3_SUB_PATCH = 0x12;
export const OP_V4_SUB_PATCH = 0x13;
export const OP_UNKNOWN_ROOT_PATCH = 0x14;

// Meta field IDs
const META_PLAYER_NAME = 0;
const META_GENDER = 1;
const META_SERVER_NAME = 2;
const META_FOLLOW_UID = 3;
const META_STARTER_ID = 4;
const META_EQUIPPED_COSTUME = 5;
const META_QUEST_INDEX = 6;
const META_IS_DEMO_MEMORY = 7;
const META_VERSION = 8;
const META_QUWAN_ID = 9;
const META_CREATED_AT = 10;

// String array field IDs
const ARR_CHARM_INVENTORY = 0;
const ARR_OWNED_COSTUMES = 1;
const ARR_BADGES = 2;
const ARR_COMPLETED_QUESTS = 3;
const ARR_FOUND_EASTER_EGGS = 4;

// Pet patch bitmask bits (u32)
const PET_BIT_SPECIES = 1 << 0;
const PET_BIT_NICKNAME = 1 << 1;
const PET_BIT_LEVEL = 1 << 2;
const PET_BIT_EXP = 1 << 3;
const PET_BIT_GENDER = 1 << 4;
const PET_BIT_HP = 1 << 5;
const PET_BIT_IVS = 1 << 6;
const PET_BIT_EVS = 1 << 7;
const PET_BIT_NATURE = 1 << 8;
const PET_BIT_CROWN = 1 << 9;
const PET_BIT_SHINY = 1 << 10;
const PET_BIT_DISPLAY_SPECIES = 1 << 11;
const PET_BIT_SKILL_IDS = 1 << 12;
const PET_BIT_SKILL_PPS = 1 << 13;
const PET_BIT_LEARNED_SKILLS = 1 << 14;
const PET_BIT_CHARMS = 1 << 15;
const PET_BIT_IS_STARTER = 1 << 16;
const PET_BIT_FRIENDSHIP = 1 << 17;
const PET_BIT_CAUGHT_MAP = 1 << 18;
const PET_BIT_CAUGHT_DATE = 1 << 19;
const PET_BIT_RF = 1 << 20;
const PET_BIT_EXTRAS = 1 << 21;

const V3_SECTION_KEYS = [
  'simDayOffset', 'shells', 'evPool', 'releasedCount', 'hunts',
  'summonCircle', 'hotSpring', 'farmPlots', 'constellation', 'quwanTimes',
  'dreamSpace', 'legendPity', 'weatherHall', 'flipCard', 'dailyActivity',
  'honorVip', 'mailbox', 'gymRanks', 'billBlessingDay', 'calendarMode',
  'dragonOrbClaimedCount',
] as const;

const V4_SECTION_KEYS = [
  'ver', 'essence', 'riftCoins', 'domainShards', 'fusion',
  'tower', 'chain', 'rift', 'qol',
] as const;

const V3_SECTION_SET = new Set<string>(V3_SECTION_KEYS);
const V4_SECTION_SET = new Set<string>(V4_SECTION_KEYS);
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function asRec(obj: unknown): Record<string, unknown> {
  return obj as Record<string, unknown>;
}

export interface DeltaHeader {
  formatVersion: number;
  flags: number;
  slotIndex: SlotIndex;
  opCount: number;
  expectedVersion: number;
  baseHashBytes: Uint8Array;
  baseHashHex: string;
  targetHashBytes: Uint8Array;
  targetHashHex: string;
  roleFingerprintBytes: Uint8Array;
  roleFingerprintHex: string;
  clientWriteIdBytes: Uint8Array;
  clientWriteIdHex: string;
  uncompressedLen: number;
  bodyCrc32: number;
}

/** O(1) header inspector: validates magic, version, flags, bounds, and CRC32 without decompressing opsBody. */
export function inspectDeltaHeader(frame: Uint8Array): DeltaHeader {
  if (!(frame instanceof Uint8Array) || frame.length < SNJD_HEADER_BYTES) {
    throw new MalformedFrameError('TRUNCATED_DELTA_HEADER', 'SNJD frame shorter than 64 bytes', 400);
  }
  if (
    frame[0] !== SNJD_MAGIC[0] ||
    frame[1] !== SNJD_MAGIC[1] ||
    frame[2] !== SNJD_MAGIC[2] ||
    frame[3] !== SNJD_MAGIC[3]
  ) {
    throw new MalformedFrameError('BAD_DELTA_MAGIC', 'Invalid SNJD magic bytes', 400);
  }
  const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const formatVersion = dv.getUint16(4, true);
  if (formatVersion !== SNJD_FORMAT_VERSION) {
    throw new MalformedFrameError('UNSUPPORTED_DELTA_VERSION', `Unsupported SNJD version ${formatVersion}`, 400);
  }
  const flags = dv.getUint16(6, true);
  if ((flags & ~SNJD_KNOWN_FLAGS_MASK) !== 0) {
    throw new MalformedFrameError('UNKNOWN_DELTA_FLAGS', `Unknown SNJD flags 0x${flags.toString(16)}`, 400);
  }
  const rawSlot = frame[8]!;
  if (rawSlot !== 0 && rawSlot !== 1 && rawSlot !== 2) {
    throw new MalformedFrameError('INVALID_DELTA_SLOT', `Invalid slotIndex ${rawSlot}`, 400);
  }
  if (frame[9] !== 0) {
    throw new MalformedFrameError('BAD_DELTA_RESERVED', `Non-zero reserved byte ${frame[9]}`, 400);
  }
  const opCount = dv.getUint16(10, true);
  if (opCount > MAX_DELTA_OPS) {
    throw new MalformedFrameError('TOO_MANY_OPS', `Delta opCount ${opCount} > ${MAX_DELTA_OPS}`, 400);
  }
  const expectedVersion = dv.getUint32(12, true);
  const baseHashBytes = frame.slice(16, 24);
  const targetHashBytes = frame.slice(24, 32);
  const roleFingerprintBytes = frame.slice(32, 40);
  const clientWriteIdBytes = frame.slice(40, 56);
  const uncompressedLen = dv.getUint32(56, true);
  if (uncompressedLen > MAX_UNCOMPRESSED_BYTES) {
    throw new MalformedFrameError(
      'DELTA_UNCOMPRESSED_LIMIT',
      `SNJD uncompressedLen ${uncompressedLen} > ${MAX_UNCOMPRESSED_BYTES}`,
      400,
    );
  }
  const bodyCrc32 = dv.getUint32(60, true);

  const wireBody = frame.subarray(SNJD_HEADER_BYTES);
  const actualCrc = crc32(wireBody);
  if (actualCrc !== bodyCrc32) {
    throw new MalformedFrameError(
      'DELTA_CRC_MISMATCH',
      `SNJD CRC32 mismatch: expected 0x${bodyCrc32.toString(16)}, got 0x${actualCrc.toString(16)}`,
      400,
    );
  }

  return {
    formatVersion,
    flags,
    slotIndex: rawSlot as SlotIndex,
    opCount,
    expectedVersion,
    baseHashBytes,
    baseHashHex: bytesToHex(baseHashBytes),
    targetHashBytes,
    targetHashHex: bytesToHex(targetHashBytes),
    roleFingerprintBytes,
    roleFingerprintHex: bytesToHex(roleFingerprintBytes),
    clientWriteIdBytes,
    clientWriteIdHex: bytesToHex(clientWriteIdBytes),
    uncompressedLen,
    bodyCrc32,
  };
}

function getExtraObj(obj: unknown, known: ReadonlySet<string>): Record<string, unknown> {
  const rec = asRec(obj);
  const out: Record<string, unknown> = {};
  for (const k of sortedKeys(rec)) {
    if (!known.has(k) && rec[k] !== undefined) out[k] = rec[k];
  }
  return out;
}

function encodeStatsVal(w: BinWriter, s: Stats): void {
  for (const k of STAT_KEYS) w.num(s[k] ?? 0);
}

function decodeStatsVal(r: BinReader): Stats {
  const out: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
  for (const k of STAT_KEYS) out[k] = r.num();
  return out;
}

function computePetPatchMask(base: SpriteInstance, next: SpriteInstance): number {
  let mask = 0;
  if (base.speciesId !== next.speciesId) mask |= PET_BIT_SPECIES;
  if (base.nickname !== next.nickname) mask |= PET_BIT_NICKNAME;
  if (normZero(base.level) !== normZero(next.level)) mask |= PET_BIT_LEVEL;
  if (normZero(base.exp) !== normZero(next.exp)) mask |= PET_BIT_EXP;
  if (base.gender !== next.gender) mask |= PET_BIT_GENDER;
  if (normZero(base.hp) !== normZero(next.hp)) mask |= PET_BIT_HP;
  if (!canonicalEquals(base.ivs, next.ivs)) mask |= PET_BIT_IVS;
  if (!canonicalEquals(base.evs, next.evs)) mask |= PET_BIT_EVS;
  if (base.nature !== next.nature) mask |= PET_BIT_NATURE;
  if (base.crownGrade !== next.crownGrade) mask |= PET_BIT_CROWN;
  if (base.isShiny !== next.isShiny) mask |= PET_BIT_SHINY;
  if (base.displaySpeciesId !== next.displaySpeciesId) mask |= PET_BIT_DISPLAY_SPECIES;
  if (!canonicalEquals(base.skillIds, next.skillIds)) mask |= PET_BIT_SKILL_IDS;
  if (!canonicalEquals(base.skillPps, next.skillPps)) mask |= PET_BIT_SKILL_PPS;
  if (!canonicalEquals(base.learnedSkillIds, next.learnedSkillIds)) mask |= PET_BIT_LEARNED_SKILLS;
  if (!canonicalEquals(base.charms, next.charms)) mask |= PET_BIT_CHARMS;
  if (base.isStarter !== next.isStarter) mask |= PET_BIT_IS_STARTER;
  if (base.friendship !== next.friendship) mask |= PET_BIT_FRIENDSHIP;
  if (base.caughtMap !== next.caughtMap) mask |= PET_BIT_CAUGHT_MAP;
  if (base.caughtDate !== next.caughtDate) mask |= PET_BIT_CAUGHT_DATE;
  if (!canonicalEquals(base.rf, next.rf)) mask |= PET_BIT_RF;
  if (!canonicalEquals(getExtraObj(base, KNOWN_PET_KEYS), getExtraObj(next, KNOWN_PET_KEYS))) {
    mask |= PET_BIT_EXTRAS;
  }
  return mask;
}

function writePetPatchFields(w: BinWriter, mask: number, next: SpriteInstance, dict: SaveDictionary): void {
  w.u32(mask >>> 0);
  if ((mask & PET_BIT_SPECIES) !== 0) dict.encodeSpecies(w, next.speciesId);
  if ((mask & PET_BIT_NICKNAME) !== 0) {
    if (next.nickname === undefined) w.u8(0);
    else {
      w.u8(1);
      w.str(next.nickname, 64);
    }
  }
  if ((mask & PET_BIT_LEVEL) !== 0) w.uvarint(normZero(next.level), 10000);
  if ((mask & PET_BIT_EXP) !== 0) w.num(next.exp);
  if ((mask & PET_BIT_GENDER) !== 0) w.u8(next.gender === 'F' ? 1 : 0);
  if ((mask & PET_BIT_HP) !== 0) w.num(next.hp);
  if ((mask & PET_BIT_IVS) !== 0) encodeStatsVal(w, next.ivs);
  if ((mask & PET_BIT_EVS) !== 0) encodeStatsVal(w, next.evs);
  if ((mask & PET_BIT_NATURE) !== 0) dict.natures.encode(w, next.nature);
  if ((mask & PET_BIT_CROWN) !== 0) {
    if (!Number.isInteger(next.crownGrade) || next.crownGrade < 0 || next.crownGrade > 7) {
      throw new MalformedFrameError('VALUE_OUT_OF_RANGE', `pet.crownGrade out of range 0..7: ${String(next.crownGrade)}`, 400);
    }
    w.u8(next.crownGrade);
  }
  if ((mask & PET_BIT_SHINY) !== 0) w.u8(next.isShiny ? 1 : 0);
  if ((mask & PET_BIT_DISPLAY_SPECIES) !== 0) {
    if (next.displaySpeciesId === undefined) w.u8(0);
    else {
      w.u8(1);
      dict.encodeSpecies(w, next.displaySpeciesId);
    }
  }
  if ((mask & PET_BIT_SKILL_IDS) !== 0) {
    w.uvarint(next.skillIds.length, 64);
    for (const s of next.skillIds) dict.skills.encode(w, s);
  }
  if ((mask & PET_BIT_SKILL_PPS) !== 0) {
    const keys = sortedKeys(next.skillPps as Record<string, unknown>).filter((k) => next.skillPps[k] !== undefined);
    w.uvarint(keys.length, 256);
    for (const k of keys) {
      dict.skills.encode(w, k);
      w.num(next.skillPps[k]!);
    }
  }
  if ((mask & PET_BIT_LEARNED_SKILLS) !== 0) {
    w.uvarint(next.learnedSkillIds.length, 512);
    for (const s of next.learnedSkillIds) dict.skills.encode(w, s);
  }
  if ((mask & PET_BIT_CHARMS) !== 0) {
    w.uvarint(next.charms.length, 32);
    for (const c of next.charms) {
      if (c === null) w.u8(0);
      else {
        w.u8(1);
        dict.charms.encode(w, c);
      }
    }
  }
  if ((mask & PET_BIT_IS_STARTER) !== 0) {
    w.u8(next.isStarter === undefined ? 0 : next.isStarter ? 2 : 1);
  }
  if ((mask & PET_BIT_FRIENDSHIP) !== 0) {
    if (next.friendship === undefined) w.u8(0);
    else {
      w.u8(1);
      w.num(next.friendship);
    }
  }
  if ((mask & PET_BIT_CAUGHT_MAP) !== 0) {
    if (next.caughtMap === undefined) w.u8(0);
    else {
      w.u8(1);
      w.str(next.caughtMap, 128);
    }
  }
  if ((mask & PET_BIT_CAUGHT_DATE) !== 0) {
    if (next.caughtDate === undefined) w.u8(0);
    else {
      w.u8(1);
      w.str(next.caughtDate, 64);
    }
  }
  if ((mask & PET_BIT_RF) !== 0) {
    if (next.rf === undefined) w.u8(0);
    else {
      w.u8(1);
      encodePetRf(w, next.rf, dict);
    }
  }
  if ((mask & PET_BIT_EXTRAS) !== 0) {
    encodeTlv(w, getExtraObj(next, KNOWN_PET_KEYS));
  }
}

function applyPetPatchFields(r: BinReader, base: SpriteInstance, dict: SaveDictionary): SpriteInstance {
  const mask = r.u32();
  const pet: SpriteInstance = { ...base };
  const petRec = asRec(pet);
  if ((mask & PET_BIT_SPECIES) !== 0) pet.speciesId = dict.decodeSpecies(r);
  if ((mask & PET_BIT_NICKNAME) !== 0) {
    const p = r.u8();
    if (p === 0) delete pet.nickname;
    else if (p === 1) pet.nickname = r.str(64);
    else throw new MalformedFrameError('BAD_OPT_TAG', 'Bad optional nickname tag', 400);
  }
  if ((mask & PET_BIT_LEVEL) !== 0) pet.level = r.uvarint(10000);
  if ((mask & PET_BIT_EXP) !== 0) pet.exp = r.num();
  if ((mask & PET_BIT_GENDER) !== 0) pet.gender = r.u8() === 1 ? 'F' : 'M';
  if ((mask & PET_BIT_HP) !== 0) pet.hp = r.num();
  if ((mask & PET_BIT_IVS) !== 0) pet.ivs = decodeStatsVal(r);
  if ((mask & PET_BIT_EVS) !== 0) pet.evs = decodeStatsVal(r);
  if ((mask & PET_BIT_NATURE) !== 0) pet.nature = dict.natures.decode(r, 64);
  if ((mask & PET_BIT_CROWN) !== 0) {
    const crown = r.u8();
    if (crown > 7) {
      throw new MalformedFrameError('VALUE_OUT_OF_RANGE', `pet.crownGrade out of range 0..7: ${crown}`, 400);
    }
    pet.crownGrade = crown as 1 | 2 | 3 | 4 | 5;
  }
  if ((mask & PET_BIT_SHINY) !== 0) pet.isShiny = r.u8() !== 0;
  if ((mask & PET_BIT_DISPLAY_SPECIES) !== 0) {
    const p = r.u8();
    if (p === 0) delete pet.displaySpeciesId;
    else if (p === 1) pet.displaySpeciesId = dict.decodeSpecies(r);
    else throw new MalformedFrameError('BAD_OPT_TAG', 'Bad displaySpeciesId tag', 400);
  }
  if ((mask & PET_BIT_SKILL_IDS) !== 0) {
    const len = r.uvarint(64);
    pet.skillIds = [];
    for (let i = 0; i < len; i++) pet.skillIds.push(dict.skills.decode(r, 128));
  }
  if ((mask & PET_BIT_SKILL_PPS) !== 0) {
    const len = r.uvarint(256);
    const pps: Record<string, number> = {};
    for (let i = 0; i < len; i++) {
      const k = assertSafeKey(dict.skills.decode(r, 128));
      pps[k] = r.num();
    }
    pet.skillPps = pps;
  }
  if ((mask & PET_BIT_LEARNED_SKILLS) !== 0) {
    const len = r.uvarint(512);
    pet.learnedSkillIds = [];
    for (let i = 0; i < len; i++) pet.learnedSkillIds.push(dict.skills.decode(r, 128));
  }
  if ((mask & PET_BIT_CHARMS) !== 0) {
    const len = r.uvarint(32);
    pet.charms = [];
    for (let i = 0; i < len; i++) {
      const p = r.u8();
      if (p === 0) pet.charms.push(null);
      else if (p === 1) pet.charms.push(dict.charms.decode(r, 128));
      else throw new MalformedFrameError('BAD_OPT_TAG', 'Bad charm tag', 400);
    }
  }
  if ((mask & PET_BIT_IS_STARTER) !== 0) {
    const t = r.u8();
    if (t === 0) delete pet.isStarter;
    else if (t === 1) pet.isStarter = false;
    else if (t === 2) pet.isStarter = true;
    else throw new MalformedFrameError('BAD_OPT_TAG', 'Bad isStarter tag', 400);
  }
  if ((mask & PET_BIT_FRIENDSHIP) !== 0) {
    const p = r.u8();
    if (p === 0) delete pet.friendship;
    else if (p === 1) pet.friendship = r.num();
    else throw new MalformedFrameError('BAD_OPT_TAG', 'Bad friendship tag', 400);
  }
  if ((mask & PET_BIT_CAUGHT_MAP) !== 0) {
    const p = r.u8();
    if (p === 0) delete pet.caughtMap;
    else if (p === 1) pet.caughtMap = r.str(128);
    else throw new MalformedFrameError('BAD_OPT_TAG', 'Bad caughtMap tag', 400);
  }
  if ((mask & PET_BIT_CAUGHT_DATE) !== 0) {
    const p = r.u8();
    if (p === 0) delete pet.caughtDate;
    else if (p === 1) pet.caughtDate = r.str(64);
    else throw new MalformedFrameError('BAD_OPT_TAG', 'Bad caughtDate tag', 400);
  }
  if ((mask & PET_BIT_RF) !== 0) {
    const p = r.u8();
    if (p === 0) delete pet.rf;
    else if (p === 1) pet.rf = decodePetRf(r, dict);
    else throw new MalformedFrameError('BAD_OPT_TAG', 'Bad rf tag', 400);
  }
  if ((mask & PET_BIT_EXTRAS) !== 0) {
    for (const k of Object.keys(petRec)) {
      if (!KNOWN_PET_KEYS.has(k)) delete petRec[k];
    }
    const extras = decodeTlv(r);
    if (extras && typeof extras === 'object' && !Array.isArray(extras)) {
      for (const [k, v] of Object.entries(extras as Record<string, unknown>)) {
        assertSafeKey(k);
        if (!KNOWN_PET_KEYS.has(k)) {
          Object.defineProperty(petRec, k, {
            value: v,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
      }
    }
  }
  return pet;
}

export interface EncodeDeltaOptions {
  expectedVersion: number;
  dict?: SaveDictionary;
  /** Default false for keepalive/small deltas; true if opsBody >= 1024 bytes */
  compress?: boolean;
  /** Optional deterministic 16-byte clientWriteId (for retries); generated if omitted */
  clientWriteId?: Uint8Array;
  /** Optional precomputed baseHashBytes (8B) to avoid recomputing on client */
  baseHashBytes?: Uint8Array;
  /** Optional precomputed targetHashBytes (8B) */
  targetHashBytes?: Uint8Array;
  /** Optional scoped cache of immutable pet canonical bytes for O(changed) hashing */
  petCache?: PetByteCache;
}

export interface EncodedDeltaResult {
  frame: Uint8Array;
  opCount: number;
  baseHashHex: string;
  targetHashHex: string;
  clientWriteIdBytes: Uint8Array;
  clientWriteIdHex: string;
  roleFingerprintHex: string;
  compressed: boolean;
}

function buildDeltaOpsPayload(
  base: SaveSlot,
  next: SaveSlot,
  dict: SaveDictionary,
): { rawOps: Uint8Array; opCount: number } {
  const w = new BinWriter(128);
  let opCount = 0;

  // 1. Position / Map
  if (
    base.mapId !== next.mapId ||
    normZero(base.pos.x) !== normZero(next.pos.x) ||
    normZero(base.pos.y) !== normZero(next.pos.y)
  ) {
    w.u8(OP_SET_POS);
    dict.maps.encode(w, next.mapId);
    w.coord(next.pos.x);
    w.coord(next.pos.y);
    opCount++;
  }

  // 2. Timestamps & playSeconds
  const updChg = base.updatedAt !== next.updatedAt;
  const playChg = normZero(base.playSeconds) !== normZero(next.playSeconds);
  if (updChg || playChg) {
    w.u8(OP_SET_TIMESTAMPS);
    w.u8((updChg ? 1 : 0) | (playChg ? 2 : 0));
    if (updChg) w.isoTime(next.updatedAt);
    if (playChg) w.num(next.playSeconds);
    opCount++;
  }

  // 3. Resources
  let resMask = 0;
  if (normZero(base.stamina) !== normZero(next.stamina)) resMask |= 1 << 0;
  if (normZero(base.maxStamina) !== normZero(next.maxStamina)) resMask |= 1 << 1;
  if (normZero(base.pearls) !== normZero(next.pearls)) resMask |= 1 << 2;
  if (normZero(base.stamps) !== normZero(next.stamps)) resMask |= 1 << 3;
  if (normZero(base.honor) !== normZero(next.honor)) resMask |= 1 << 4;
  if (normZero(base.reputation) !== normZero(next.reputation)) resMask |= 1 << 5;
  if (resMask !== 0) {
    w.u8(OP_SET_RESOURCES);
    w.u8(resMask);
    if ((resMask & (1 << 0)) !== 0) w.num(next.stamina);
    if ((resMask & (1 << 1)) !== 0) w.num(next.maxStamina);
    if ((resMask & (1 << 2)) !== 0) w.num(next.pearls);
    if ((resMask & (1 << 3)) !== 0) w.num(next.stamps);
    if ((resMask & (1 << 4)) !== 0) w.num(next.honor);
    if ((resMask & (1 << 5)) !== 0) w.num(next.reputation);
    opCount++;
  }

  // 4. Scalar meta fields
  const emitMeta = (fieldId: number, writeVal: () => void) => {
    w.u8(OP_SET_META);
    w.u8(fieldId);
    writeVal();
    opCount++;
  };
  if (base.playerName !== next.playerName) emitMeta(META_PLAYER_NAME, () => w.str(next.playerName, 128));
  if (base.gender !== next.gender) emitMeta(META_GENDER, () => w.u8(next.gender === 'F' ? 1 : 0));
  if (base.serverName !== next.serverName) emitMeta(META_SERVER_NAME, () => w.str(next.serverName, 128));
  if (base.followUid !== next.followUid) emitMeta(META_FOLLOW_UID, () => w.str(next.followUid, 128));
  if (base.starterId !== next.starterId) emitMeta(META_STARTER_ID, () => dict.encodeSpecies(w, next.starterId));
  if (base.equippedCostumeId !== next.equippedCostumeId) {
    emitMeta(META_EQUIPPED_COSTUME, () => dict.costumes.encode(w, next.equippedCostumeId));
  }
  if (normZero(base.questIndex) !== normZero(next.questIndex)) {
    emitMeta(META_QUEST_INDEX, () => w.num(next.questIndex));
  }
  if (base.isDemoMemory !== next.isDemoMemory) {
    emitMeta(META_IS_DEMO_MEMORY, () => w.u8(next.isDemoMemory === undefined ? 0 : next.isDemoMemory ? 2 : 1));
  }
  if (normZero(base.version) !== normZero(next.version)) {
    emitMeta(META_VERSION, () => w.uvarint(normZero(next.version), 65535));
  }
  if (base.quwanId !== next.quwanId) emitMeta(META_QUWAN_ID, () => w.str(next.quwanId, 64));
  if (base.createdAt !== next.createdAt) emitMeta(META_CREATED_AT, () => w.isoTime(next.createdAt));

  // 5 & 6. Dex sets
  const diffDex = (opCode: number, a: readonly string[], b: readonly string[]) => {
    if (a === b) return;
    const setA = new Set(a);
    const setB = new Set(b);
    const added: string[] = [];
    const removed: string[] = [];
    for (const s of setB) if (!setA.has(s)) added.push(s);
    for (const s of setA) if (!setB.has(s)) removed.push(s);
    if (added.length > 0 || removed.length > 0) {
      added.sort(compareKeys);
      removed.sort(compareKeys);
      w.u8(opCode);
      w.uvarint(added.length);
      for (const s of added) dict.encodeSpecies(w, s);
      w.uvarint(removed.length);
      for (const s of removed) dict.encodeSpecies(w, s);
      opCount++;
    }
  };
  diffDex(OP_DEX_SEEN_PATCH, base.seenSpecies, next.seenSpecies);
  diffDex(OP_DEX_CAUGHT_PATCH, base.caughtSpecies, next.caughtSpecies);

  // 7. Items map diff
  if (base.items !== next.items) {
    const setEntries: Array<[string, number]> = [];
    const delKeys: string[] = [];
    for (const k of sortedKeys(next.items as Record<string, unknown>)) {
      const nv = next.items[k];
      if (nv === undefined) continue;
      if (base.items[k] === undefined || normZero(base.items[k]!) !== normZero(nv)) {
        setEntries.push([k, nv]);
      }
    }
    for (const k of sortedKeys(base.items as Record<string, unknown>)) {
      if (base.items[k] !== undefined && next.items[k] === undefined) delKeys.push(k);
    }
    if (setEntries.length > 0 || delKeys.length > 0) {
      w.u8(OP_ITEMS_PATCH);
      w.uvarint(setEntries.length);
      for (const [k, v] of setEntries) {
        dict.items.encode(w, k);
        w.num(v);
      }
      w.uvarint(delKeys.length);
      for (const k of delKeys) dict.items.encode(w, k);
      opCount++;
    }
  }

  // 8. Party & Storage keyed by `uid`
  if (base.party !== next.party || base.storage !== next.storage) {
    const basePartyMap = new Map<string, SpriteInstance>();
    const baseStorageMap = new Map<string, SpriteInstance>();
    for (const p of base.party) basePartyMap.set(p.uid, p);
    for (const p of base.storage) baseStorageMap.set(p.uid, p);

    const nextPartyUids = new Set(next.party.map((p) => p.uid));
    const nextStorageUids = new Set(next.storage.map((p) => p.uid));

    const simParty = base.party.map((p) => p.uid);
    const simStorage = base.storage.map((p) => p.uid);

    // 8a. Removals
    for (const p of base.party) {
      if (!nextPartyUids.has(p.uid) && !nextStorageUids.has(p.uid)) {
        w.u8(OP_PET_REMOVE);
        w.u8(0);
        w.str(p.uid, 128);
        opCount++;
        const idx = simParty.indexOf(p.uid);
        if (idx >= 0) simParty.splice(idx, 1);
      }
    }
    for (const p of base.storage) {
      if (!nextPartyUids.has(p.uid) && !nextStorageUids.has(p.uid)) {
        w.u8(OP_PET_REMOVE);
        w.u8(1);
        w.str(p.uid, 128);
        opCount++;
        const idx = simStorage.indexOf(p.uid);
        if (idx >= 0) simStorage.splice(idx, 1);
      }
    }

    // 8b. Cross-collection moves
    const movedUids = new Set<string>();
    for (let i = 0; i < next.party.length; i++) {
      const p = next.party[i]!;
      const oldFromStorage = baseStorageMap.get(p.uid);
      if (oldFromStorage && !basePartyMap.has(p.uid)) {
        const patchMask = computePetPatchMask(oldFromStorage, p);
        w.u8(OP_PET_MOVE);
        w.u8(1);
        w.u8(0);
        w.str(p.uid, 128);
        w.uvarint(i);
        writePetPatchFields(w, patchMask, p, dict);
        opCount++;
        movedUids.add(p.uid);
        const sIdx = simStorage.indexOf(p.uid);
        if (sIdx >= 0) simStorage.splice(sIdx, 1);
        simParty.splice(Math.min(i, simParty.length), 0, p.uid);
      }
    }
    for (let i = 0; i < next.storage.length; i++) {
      const p = next.storage[i]!;
      const oldFromParty = basePartyMap.get(p.uid);
      if (oldFromParty && !baseStorageMap.has(p.uid)) {
        const patchMask = computePetPatchMask(oldFromParty, p);
        w.u8(OP_PET_MOVE);
        w.u8(0);
        w.u8(1);
        w.str(p.uid, 128);
        w.uvarint(i);
        writePetPatchFields(w, patchMask, p, dict);
        opCount++;
        movedUids.add(p.uid);
        const pIdx = simParty.indexOf(p.uid);
        if (pIdx >= 0) simParty.splice(pIdx, 1);
        simStorage.splice(Math.min(i, simStorage.length), 0, p.uid);
      }
    }

    // 8c. In-place patches & additions per collection
    const diffCol = (
      colId: 0 | 1,
      baseMap: Map<string, SpriteInstance>,
      nextList: readonly SpriteInstance[],
      simUids: string[],
    ) => {
      for (let i = 0; i < nextList.length; i++) {
        const np = nextList[i]!;
        if (movedUids.has(np.uid)) continue;
        const bp = baseMap.get(np.uid);
        if (!bp) {
          w.u8(OP_PET_ADD);
          w.u8(colId);
          w.uvarint(i);
          encodePet(w, np, dict);
          opCount++;
          simUids.splice(Math.min(i, simUids.length), 0, np.uid);
        } else if (bp !== np) {
          const patchMask = computePetPatchMask(bp, np);
          if (patchMask !== 0) {
            w.u8(OP_PET_PATCH);
            w.u8(colId);
            w.str(np.uid, 128);
            writePetPatchFields(w, patchMask, np, dict);
            opCount++;
          }
        }
      }
      const needsReorder =
        simUids.length !== nextList.length ||
        nextList.some((p, idx) => simUids[idx] !== p.uid);
      if (needsReorder) {
        w.u8(OP_PET_REORDER);
        w.u8(colId);
        w.uvarint(nextList.length);
        for (const p of nextList) w.str(p.uid, 128);
        opCount++;
      }
    };
    diffCol(0, basePartyMap, next.party, simParty);
    diffCol(1, baseStorageMap, next.storage, simStorage);
  }

  // 9. String arrays
  const diffStrArr = (
    fieldId: number,
    a: readonly string[],
    b: readonly string[],
    encItem: (s: string) => void,
  ) => {
    if (canonicalEquals(a, b)) return;
    if (b.length > MAX_CONTAINER_ITEMS) {
      throw new MalformedFrameError(
        'CONTAINER_LIMIT_EXCEEDED',
        `String array field ${fieldId} length ${b.length} > ${MAX_CONTAINER_ITEMS}`,
        400,
      );
    }
    const isAppend = b.length > a.length && a.every((v, i) => v === b[i]);
    w.u8(OP_STRING_ARRAY_PATCH);
    w.u8(fieldId);
    if (isAppend) {
      w.u8(0);
      w.uvarint(b.length - a.length, MAX_CONTAINER_ITEMS);
      for (let i = a.length; i < b.length; i++) encItem(b[i]!);
    } else {
      w.u8(1);
      w.uvarint(b.length, MAX_CONTAINER_ITEMS);
      for (const s of b) encItem(s);
    }
    opCount++;
  };
  diffStrArr(ARR_CHARM_INVENTORY, base.charmInventory, next.charmInventory, (s) => dict.charms.encode(w, s));
  diffStrArr(ARR_OWNED_COSTUMES, base.ownedCostumes, next.ownedCostumes, (s) => dict.costumes.encode(w, s));
  diffStrArr(ARR_BADGES, base.badges, next.badges, (s) => w.str(s, 128));
  diffStrArr(ARR_COMPLETED_QUESTS, base.completedQuests, next.completedQuests, (s) => w.str(s, 128));
  diffStrArr(ARR_FOUND_EASTER_EGGS, base.foundEasterEggs, next.foundEasterEggs, (s) => w.str(s, 128));

  // 10. Flags keyed map diff
  if (base.flags !== next.flags) {
    const setEntries: Array<[string, unknown]> = [];
    const delKeys: string[] = [];
    for (const k of sortedKeys(next.flags as Record<string, unknown>)) {
      const nv = next.flags[k];
      if (nv === undefined) continue;
      if (!canonicalEquals(base.flags[k], nv)) setEntries.push([k, nv]);
    }
    for (const k of sortedKeys(base.flags as Record<string, unknown>)) {
      if (base.flags[k] !== undefined && next.flags[k] === undefined) delKeys.push(k);
    }
    if (setEntries.length > 0 || delKeys.length > 0) {
      w.u8(OP_FLAGS_PATCH);
      w.uvarint(setEntries.length);
      for (const [k, v] of setEntries) {
        w.str(k, 256);
        encodeTlv(w, v);
      }
      w.uvarint(delKeys.length);
      for (const k of delKeys) w.str(k, 256);
      opCount++;
    }
  }

  // 11. Eggs
  if (!canonicalEquals(base.eggs, next.eggs)) {
    w.u8(OP_EGGS_PATCH);
    w.u8(0);
    w.uvarint(next.eggs.length, MAX_CONTAINER_ITEMS);
    for (const egg of next.eggs) encodeEgg(w, egg, dict);
    opCount++;
  }

  // 12. Daily
  if (!canonicalEquals(base.daily, next.daily)) {
    w.u8(OP_DAILY_PATCH);
    encodeDaily(w, next.daily);
    opCount++;
  }

  // 13. Stats
  if (!canonicalEquals(base.stats, next.stats)) {
    w.u8(OP_STATS_PATCH);
    encodeStats(w, next.stats);
    opCount++;
  }

  // 14. V3 sub-section diff
  if (!canonicalEquals(base.v3, next.v3)) {
    if (next.v3 === undefined) {
      w.u8(OP_V3_SUB_PATCH);
      w.u8(0xff);
      opCount++;
    } else if (base.v3 === undefined) {
      w.u8(OP_V3_SUB_PATCH);
      w.u8(0xfe);
      encodeV3(w, next.v3, dict);
      opCount++;
    } else {
      for (let i = 0; i < V3_SECTION_KEYS.length; i++) {
        const key = V3_SECTION_KEYS[i]!;
        if (!canonicalEquals(base.v3[key], next.v3[key])) {
          w.u8(OP_V3_SUB_PATCH);
          w.u8(i);
          encodeTlv(w, next.v3[key]);
          opCount++;
        }
      }
      const bV3Extra = getExtraObj(base.v3, V3_SECTION_SET);
      const nV3Extra = getExtraObj(next.v3, V3_SECTION_SET);
      if (!canonicalEquals(bV3Extra, nV3Extra)) {
        w.u8(OP_V3_SUB_PATCH);
        w.u8(0xfd);
        encodeTlv(w, nV3Extra);
        opCount++;
      }
    }
  }

  // 15. V4 sub-section diff
  if (!canonicalEquals(base.v4, next.v4)) {
    if (next.v4 === undefined) {
      w.u8(OP_V4_SUB_PATCH);
      w.u8(0xff);
      opCount++;
    } else if (base.v4 === undefined) {
      w.u8(OP_V4_SUB_PATCH);
      w.u8(0xfe);
      encodeV4(w, next.v4, dict);
      opCount++;
    } else {
      for (let i = 0; i < V4_SECTION_KEYS.length; i++) {
        const key = V4_SECTION_KEYS[i]!;
        if (!canonicalEquals(base.v4[key], next.v4[key])) {
          w.u8(OP_V4_SUB_PATCH);
          w.u8(i);
          encodeTlv(w, next.v4[key]);
          opCount++;
        }
      }
      const bV4Extra = getExtraObj(base.v4, V4_SECTION_SET);
      const nV4Extra = getExtraObj(next.v4, V4_SECTION_SET);
      if (!canonicalEquals(bV4Extra, nV4Extra)) {
        w.u8(OP_V4_SUB_PATCH);
        w.u8(0xfd);
        encodeTlv(w, nV4Extra);
        opCount++;
      }
    }
  }

  // 16. Unknown root keys diff
  {
    const bRoot = getExtraObj(base, KNOWN_ROOT_KEYS);
    const nRoot = getExtraObj(next, KNOWN_ROOT_KEYS);
    const setEntries: Array<[string, unknown]> = [];
    const delKeys: string[] = [];
    for (const k of sortedKeys(nRoot)) {
      if (!canonicalEquals(bRoot[k], nRoot[k])) setEntries.push([k, nRoot[k]]);
    }
    for (const k of sortedKeys(bRoot)) {
      if (!(k in nRoot)) delKeys.push(k);
    }
    if (setEntries.length > 0 || delKeys.length > 0) {
      w.u8(OP_UNKNOWN_ROOT_PATCH);
      w.uvarint(setEntries.length);
      for (const [k, v] of setEntries) {
        w.str(k, 256);
        encodeTlv(w, v);
      }
      w.uvarint(delKeys.length);
      for (const k of delKeys) w.str(k, 256);
      opCount++;
    }
  }

  if (opCount > MAX_DELTA_OPS) {
    throw new MalformedFrameError('TOO_MANY_OPS', `Generated ${opCount} ops > ${MAX_DELTA_OPS}`, 400);
  }
  return { rawOps: w.finish(), opCount };
}

function packDeltaFrame(
  slotIndex: number,
  opCount: number,
  expectedVersion: number,
  baseHashBytes: Uint8Array,
  targetHashBytes: Uint8Array,
  roleFingerprintBytes: Uint8Array,
  clientWriteIdBytes: Uint8Array,
  rawOpsLen: number,
  wireOps: Uint8Array,
  compressed: boolean,
): Uint8Array {
  const frame = new Uint8Array(SNJD_HEADER_BYTES + wireOps.length);
  const dv = new DataView(frame.buffer);
  frame[0] = SNJD_MAGIC[0];
  frame[1] = SNJD_MAGIC[1];
  frame[2] = SNJD_MAGIC[2];
  frame[3] = SNJD_MAGIC[3];
  dv.setUint16(4, SNJD_FORMAT_VERSION, true);
  dv.setUint16(6, compressed ? SNJD_FLAG_DEFLATE : 0, true);
  frame[8] = slotIndex & 0xff;
  frame[9] = 0;
  dv.setUint16(10, opCount, true);
  dv.setUint32(12, expectedVersion >>> 0, true);
  frame.set(baseHashBytes, 16);
  frame.set(targetHashBytes, 24);
  frame.set(roleFingerprintBytes, 32);
  frame.set(clientWriteIdBytes, 40);
  dv.setUint32(56, rawOpsLen >>> 0, true);
  dv.setUint32(60, crc32(wireOps), true);
  frame.set(wireOps, SNJD_HEADER_BYTES);
  return frame;
}

/**
 * Compute minimal binary delta `SNJD` frame transforming `base` -> `next`.
 * Synchronous (< 1 ms), safe for `fetch(..., { keepalive: true })` unload sync.
 */
export function encodeDelta(
  base: SaveSlot,
  next: SaveSlot,
  opts: EncodeDeltaOptions,
): EncodedDeltaResult {
  const dict = opts.dict ?? getDefaultDictionary();
  const baseHashBytes = opts.baseHashBytes ?? computeStateHashBytes(base, dict, opts.petCache);
  const targetHashBytes = opts.targetHashBytes ?? computeStateHashBytes(next, dict, opts.petCache);
  const roleFingerprintBytes = computeRoleFingerprintBytes(next.quwanId, next.createdAt);
  const clientWriteIdBytes = opts.clientWriteId ?? randomWriteIdBytes();
  if (clientWriteIdBytes.length !== 16) {
    throw new Error('clientWriteId must be 16 bytes');
  }

  const { rawOps, opCount } = buildDeltaOpsPayload(base, next, dict);
  const wantCompress = opts.compress ?? (hasSyncDeflateRuntime() && rawOps.length >= 1024);
  let wireOps = rawOps;
  let compressed = false;
  if (wantCompress && hasSyncDeflateRuntime()) {
    const deflated = deflateRaw(rawOps, 6);
    if (deflated.length < rawOps.length) {
      wireOps = deflated;
      compressed = true;
    }
  }

  const frame = packDeltaFrame(
    next.slotIndex,
    opCount,
    opts.expectedVersion,
    baseHashBytes,
    targetHashBytes,
    roleFingerprintBytes,
    clientWriteIdBytes,
    rawOps.length,
    wireOps,
    compressed,
  );

  return {
    frame,
    opCount,
    baseHashHex: bytesToHex(baseHashBytes),
    targetHashHex: bytesToHex(targetHashBytes),
    clientWriteIdBytes,
    clientWriteIdHex: bytesToHex(clientWriteIdBytes),
    roleFingerprintHex: bytesToHex(roleFingerprintBytes),
    compressed,
  };
}

/** Async variant using Web CompressionStream for large deltas (>= 1 KiB) in browser. */
export async function encodeDeltaAsync(
  base: SaveSlot,
  next: SaveSlot,
  opts: EncodeDeltaOptions,
): Promise<EncodedDeltaResult> {
  const dict = opts.dict ?? getDefaultDictionary();
  const baseHashBytes = opts.baseHashBytes ?? computeStateHashBytes(base, dict, opts.petCache);
  const targetHashBytes = opts.targetHashBytes ?? computeStateHashBytes(next, dict, opts.petCache);
  const roleFingerprintBytes = computeRoleFingerprintBytes(next.quwanId, next.createdAt);
  const clientWriteIdBytes = opts.clientWriteId ?? randomWriteIdBytes();
  if (clientWriteIdBytes.length !== 16) {
    throw new Error('clientWriteId must be 16 bytes');
  }

  const { rawOps, opCount } = buildDeltaOpsPayload(base, next, dict);
  const wantCompress = opts.compress ?? rawOps.length >= 1024;
  let wireOps = rawOps;
  let compressed = false;
  if (wantCompress) {
    const deflated = await deflateRawAsync(rawOps, 6);
    if (deflated && deflated.length < rawOps.length) {
      wireOps = deflated;
      compressed = true;
    }
  }

  const frame = packDeltaFrame(
    next.slotIndex,
    opCount,
    opts.expectedVersion,
    baseHashBytes,
    targetHashBytes,
    roleFingerprintBytes,
    clientWriteIdBytes,
    rawOps.length,
    wireOps,
    compressed,
  );

  return {
    frame,
    opCount,
    baseHashHex: bytesToHex(baseHashBytes),
    targetHashHex: bytesToHex(targetHashBytes),
    clientWriteIdBytes,
    clientWriteIdHex: bytesToHex(clientWriteIdBytes),
    roleFingerprintHex: bytesToHex(roleFingerprintBytes),
    compressed,
  };
}

export interface ApplyDeltaOptions {
  dict?: SaveDictionary;
  /** Verify `baseHash` before applying (default true) */
  verifyBaseHash?: boolean;
  /** Verify `targetHash` after applying, before restoring server-owned fields (default true) */
  verifyTargetHash?: boolean;
  /** Restore server-owned authoritative fields (`windchimeFestival`, `v4.rift.claimedMask`, `v4.qol.camp.lastClaimAt`) */
  enforceServerOwned?: boolean;
  /** Run starter/5-crown sanitization after apply (default false for pure codec verify, true on server store) */
  sanitizePets?: boolean;
  /** Optional precomputed baseHashBytes */
  baseHashBytes?: Uint8Array;
  /** Optional scoped cache of immutable pet canonical bytes */
  petCache?: PetByteCache;
}

export interface ApplyDeltaResult {
  header: DeltaHeader;
  save: SaveSlot;
  rawTargetHashHex: string;
  authoritativeHashHex: string;
  serverOwnedRestored: boolean;
  authoritativeOverrides: AuthoritativeOverrides;
}

function applyDecodedDeltaOps(
  baseSave: SaveSlot,
  header: DeltaHeader,
  rawOps: Uint8Array,
  opts: ApplyDeltaOptions,
  dict: SaveDictionary,
): ApplyDeltaResult {
  const isJsonBody = (header.flags & SNJD_FLAG_JSON_BODY) !== 0;

  let next: SaveSlot;
  let rawTargetHashHex: string;

  if (isJsonBody) {
    let parsedOps: unknown;
    try {
      parsedOps = JSON.parse(utf8Decoder.decode(rawOps));
    } catch {
      throw new MalformedFrameError('INVALID_JSON_DELTA', 'SNJD JSON delta body is not valid UTF-8 JSON', 400);
    }
    if (!Array.isArray(parsedOps)) {
      throw new MalformedFrameError('INVALID_JSON_DELTA', 'SNJD JSON delta body must be an array', 400);
    }
    if (parsedOps.length !== header.opCount || parsedOps.length > MAX_DELTA_OPS) {
      throw new MalformedFrameError(
        'DELTA_OPCOUNT_MISMATCH',
        `SNJD JSON op count ${parsedOps.length} != header ${header.opCount}`,
        400,
      );
    }
    next = applyGoJsonDeltaOps(baseSave, parsedOps as GoDeltaPatchOp[]);
    const rawTargetHashBytes = computeGoCanonicalStateHashBytes(next);
    rawTargetHashHex = bytesToHex(rawTargetHashBytes);
    if (opts.verifyTargetHash !== false && !bytesEqual(rawTargetHashBytes, header.targetHashBytes)) {
      throw new MalformedFrameError(
        'PATCH_VERIFY_FAILED',
        `Delta target hash mismatch: computed=${rawTargetHashHex}, expected=${header.targetHashHex}`,
        422,
      );
    }
  } else {
    // Copy-on-write structural sharing: baseSave and all untouched pets keep their exact object refs.
    next = { ...baseSave };
    const nextRec = asRec(next);
    let partyCloned = false;
    let storageCloned = false;
    let itemsCloned = false;
    let flagsCloned = false;
    let v3Cloned = false;
    let v4Cloned = false;
    const r = new BinReader(rawOps);

    const getCol = (colId: number): SpriteInstance[] => {
      if (colId === 0) {
        if (!partyCloned) {
          next.party = [...next.party];
          partyCloned = true;
        }
        return next.party;
      }
      if (colId === 1) {
        if (!storageCloned) {
          next.storage = [...next.storage];
          storageCloned = true;
        }
        return next.storage;
      }
      throw new MalformedFrameError('INVALID_COLLECTION', `Invalid pet collection ${colId}`, 400);
    };
    const ensureItems = () => {
      if (!itemsCloned) {
        next.items = { ...next.items };
        itemsCloned = true;
      }
      return next.items;
    };
    const ensureFlags = () => {
      if (!flagsCloned) {
        next.flags = { ...next.flags };
        flagsCloned = true;
      }
      return next.flags;
    };
    const ensureV3Mutable = () => {
      if (!next.v3) throw new MalformedFrameError('V3_MISSING', 'Cannot patch v3 subsection on missing v3', 422);
      if (!v3Cloned) {
        next.v3 = { ...next.v3 };
        v3Cloned = true;
      }
      return next.v3;
    };
    const ensureV4Mutable = () => {
      if (!next.v4) throw new MalformedFrameError('V4_MISSING', 'Cannot patch v4 subsection on missing v4', 422);
      if (!v4Cloned) {
        next.v4 = { ...next.v4 };
        v4Cloned = true;
      }
      return next.v4;
    };

    for (let opIdx = 0; opIdx < header.opCount; opIdx++) {
      const op = r.u8();
      switch (op) {
        case OP_SET_POS: {
          next.mapId = dict.maps.decode(r, 64) as MapId;
          next.pos = { x: r.coord(), y: r.coord() };
          break;
        }
        case OP_SET_TIMESTAMPS: {
          const m = r.u8();
          if ((m & 1) !== 0) next.updatedAt = r.isoTime();
          if ((m & 2) !== 0) next.playSeconds = r.num();
          break;
        }
        case OP_SET_RESOURCES: {
          const m = r.u8();
          if ((m & (1 << 0)) !== 0) next.stamina = r.num();
          if ((m & (1 << 1)) !== 0) next.maxStamina = r.num();
          if ((m & (1 << 2)) !== 0) next.pearls = r.num();
          if ((m & (1 << 3)) !== 0) next.stamps = r.num();
          if ((m & (1 << 4)) !== 0) next.honor = r.num();
          if ((m & (1 << 5)) !== 0) next.reputation = r.num();
          break;
        }
        case OP_SET_META: {
          const fid = r.u8();
          switch (fid) {
            case META_PLAYER_NAME: next.playerName = r.str(128); break;
            case META_GENDER: next.gender = r.u8() === 1 ? 'F' : 'M'; break;
            case META_SERVER_NAME: next.serverName = r.str(128); break;
            case META_FOLLOW_UID: next.followUid = r.str(128); break;
            case META_STARTER_ID: next.starterId = dict.decodeSpecies(r) as SaveSlot['starterId']; break;
            case META_EQUIPPED_COSTUME: next.equippedCostumeId = dict.costumes.decode(r, 128); break;
            case META_QUEST_INDEX: next.questIndex = r.num(); break;
            case META_IS_DEMO_MEMORY: {
              const t = r.u8();
              if (t === 0) delete next.isDemoMemory;
              else if (t === 1) next.isDemoMemory = false;
              else if (t === 2) next.isDemoMemory = true;
              else throw new MalformedFrameError('BAD_DEMO_TAG', `Invalid isDemoMemory tag ${t}`, 400);
              break;
            }
            case META_VERSION: next.version = r.uvarint(65535); break;
            case META_QUWAN_ID: next.quwanId = r.str(64); break;
            case META_CREATED_AT: next.createdAt = r.isoTime(); break;
            default:
              throw new MalformedFrameError('UNKNOWN_META_FIELD', `Unknown meta field ${fid}`, 400);
          }
          break;
        }
        case OP_DEX_SEEN_PATCH:
        case OP_DEX_CAUGHT_PATCH: {
          const addLen = r.uvarint(MAX_CONTAINER_ITEMS);
          const set = new Set(op === OP_DEX_SEEN_PATCH ? next.seenSpecies : next.caughtSpecies);
          for (let i = 0; i < addLen; i++) set.add(dict.decodeSpecies(r));
          const delLen = r.uvarint(MAX_CONTAINER_ITEMS);
          for (let i = 0; i < delLen; i++) set.delete(dict.decodeSpecies(r));
          if (set.size > MAX_CONTAINER_ITEMS) {
            throw new MalformedFrameError(
              'CONTAINER_LIMIT_EXCEEDED',
              `Dex list size ${set.size} exceeds limit ${MAX_CONTAINER_ITEMS}`,
              400,
            );
          }
          const arr = dict.canonicalizeDexList(Array.from(set));
          if (op === OP_DEX_SEEN_PATCH) next.seenSpecies = arr;
          else next.caughtSpecies = arr;
          break;
        }
        case OP_ITEMS_PATCH: {
          const items = ensureItems();
          const setLen = r.uvarint(MAX_CONTAINER_ITEMS);
          for (let i = 0; i < setLen; i++) {
            const k = assertSafeKey(dict.items.decode(r, 128));
            items[k] = r.num();
          }
          const delLen = r.uvarint(MAX_CONTAINER_ITEMS);
          for (let i = 0; i < delLen; i++) {
            const k = assertSafeKey(dict.items.decode(r, 128));
            delete items[k];
          }
          if (Object.keys(items).length > MAX_CONTAINER_ITEMS) {
            throw new MalformedFrameError(
              'CONTAINER_LIMIT_EXCEEDED',
              `Items count ${Object.keys(items).length} exceeds limit ${MAX_CONTAINER_ITEMS}`,
              400,
            );
          }
          break;
        }
        case OP_PET_PATCH: {
          const col = getCol(r.u8());
          const uid = r.str(128);
          const idx = col.findIndex((p) => p.uid === uid);
          if (idx < 0) {
            throw new MalformedFrameError('PET_NOT_FOUND', `PET_PATCH target uid ${uid} not found`, 422);
          }
          col[idx] = applyPetPatchFields(r, col[idx]!, dict);
          break;
        }
        case OP_PET_ADD: {
          const colId = r.u8();
          const col = getCol(colId);
          const maxColLen = colId === 0 ? 64 : MAX_CONTAINER_ITEMS;
          if (col.length + 1 > maxColLen) {
            throw new MalformedFrameError(
              'CONTAINER_LIMIT_EXCEEDED',
              `Pet collection ${colId} length ${col.length + 1} exceeds limit ${maxColLen}`,
              400,
            );
          }
          const index = r.uvarint(MAX_CONTAINER_ITEMS);
          const pet = decodePet(r, dict);
          const pos = Math.min(index, col.length);
          col.splice(pos, 0, pet);
          break;
        }
        case OP_PET_REMOVE: {
          const col = getCol(r.u8());
          const uid = r.str(128);
          const idx = col.findIndex((p) => p.uid === uid);
          if (idx < 0) {
            throw new MalformedFrameError('PET_NOT_FOUND', `PET_REMOVE target uid ${uid} not found`, 422);
          }
          col.splice(idx, 1);
          break;
        }
        case OP_PET_MOVE: {
          const fromColId = r.u8();
          const toColId = r.u8();
          const fromCol = getCol(fromColId);
          const toCol = getCol(toColId);
          const uid = r.str(128);
          const toIndex = r.uvarint(MAX_CONTAINER_ITEMS);
          const idx = fromCol.findIndex((p) => p.uid === uid);
          if (idx < 0) {
            throw new MalformedFrameError('PET_NOT_FOUND', `PET_MOVE source uid ${uid} not found`, 422);
          }
          const maxToLen = toColId === 0 ? 64 : MAX_CONTAINER_ITEMS;
          if (fromColId !== toColId && toCol.length + 1 > maxToLen) {
            throw new MalformedFrameError(
              'CONTAINER_LIMIT_EXCEEDED',
              `Pet collection ${toColId} length ${toCol.length + 1} exceeds limit ${maxToLen}`,
              400,
            );
          }
          const [pet] = fromCol.splice(idx, 1);
          const patched = applyPetPatchFields(r, pet!, dict);
          toCol.splice(Math.min(toIndex, toCol.length), 0, patched);
          break;
        }
        case OP_PET_REORDER: {
          const colId = r.u8();
          const col = getCol(colId);
          const count = r.uvarint(MAX_CONTAINER_ITEMS);
          if (count !== col.length) {
            throw new MalformedFrameError('REORDER_LEN_MISMATCH', `PET_REORDER count ${count} != ${col.length}`, 422);
          }
          const byUid = new Map<string, SpriteInstance>();
          for (const p of col) byUid.set(p.uid, p);
          const reordered: SpriteInstance[] = [];
          for (let i = 0; i < count; i++) {
            const uid = r.str(128);
            const found = byUid.get(uid);
            if (!found) {
              throw new MalformedFrameError('REORDER_UNKNOWN_UID', `PET_REORDER uid ${uid} not found`, 422);
            }
            byUid.delete(uid);
            reordered.push(found);
          }
          if (colId === 0) next.party = reordered;
          else next.storage = reordered;
          break;
        }
        case OP_STRING_ARRAY_PATCH: {
          const fieldId = r.u8();
          const mode = r.u8();
          const len = r.uvarint(MAX_CONTAINER_ITEMS);
          const items: string[] = [];
          const dec = (): string => {
            if (fieldId === ARR_CHARM_INVENTORY) return dict.charms.decode(r, 128);
            if (fieldId === ARR_OWNED_COSTUMES) return dict.costumes.decode(r, 128);
            return r.str(128);
          };
          for (let i = 0; i < len; i++) items.push(dec());
          const applyArr = (cur: string[]): string[] => {
            if (mode === 0) {
              if (cur.length + items.length > MAX_CONTAINER_ITEMS) {
                throw new MalformedFrameError(
                  'CONTAINER_LIMIT_EXCEEDED',
                  `String array field ${fieldId} resulting length ${cur.length + items.length} > ${MAX_CONTAINER_ITEMS}`,
                  400,
                );
              }
              return [...cur, ...items];
            }
            if (mode === 1) return items;
            throw new MalformedFrameError('INVALID_ARR_MODE', `Invalid array mode ${mode}`, 400);
          };
          switch (fieldId) {
            case ARR_CHARM_INVENTORY: next.charmInventory = applyArr(next.charmInventory); break;
            case ARR_OWNED_COSTUMES: next.ownedCostumes = applyArr(next.ownedCostumes); break;
            case ARR_BADGES: next.badges = applyArr(next.badges); break;
            case ARR_COMPLETED_QUESTS: next.completedQuests = applyArr(next.completedQuests); break;
            case ARR_FOUND_EASTER_EGGS: next.foundEasterEggs = applyArr(next.foundEasterEggs); break;
            default:
              throw new MalformedFrameError('UNKNOWN_ARR_FIELD', `Unknown array field ${fieldId}`, 400);
          }
          break;
        }
        case OP_FLAGS_PATCH: {
          const flags = ensureFlags();
          const setLen = r.uvarint(MAX_CONTAINER_ITEMS);
          for (let i = 0; i < setLen; i++) {
            const k = assertSafeKey(r.str(256));
            const v = decodeTlv(r);
            if (v === undefined) delete flags[k];
            else flags[k] = v as string | boolean | number;
          }
          const delLen = r.uvarint(MAX_CONTAINER_ITEMS);
          for (let i = 0; i < delLen; i++) {
            const k = assertSafeKey(r.str(256));
            delete flags[k];
          }
          if (Object.keys(flags).length > MAX_CONTAINER_ITEMS) {
            throw new MalformedFrameError(
              'CONTAINER_LIMIT_EXCEEDED',
              `Flags count ${Object.keys(flags).length} exceeds limit ${MAX_CONTAINER_ITEMS}`,
              400,
            );
          }
          break;
        }
        case OP_EGGS_PATCH: {
          const mode = r.u8();
          if (mode !== 0) throw new MalformedFrameError('INVALID_EGGS_MODE', `Invalid eggs mode ${mode}`, 400);
          const len = r.uvarint(MAX_CONTAINER_ITEMS);
          next.eggs = [];
          for (let i = 0; i < len; i++) next.eggs.push(decodeEgg(r, dict));
          break;
        }
        case OP_DAILY_PATCH: {
          next.daily = decodeDaily(r);
          break;
        }
        case OP_STATS_PATCH: {
          next.stats = decodeStats(r);
          break;
        }
        case OP_V3_SUB_PATCH: {
          const subId = r.u8();
          if (subId === 0xff) {
            delete next.v3;
            v3Cloned = true;
          } else if (subId === 0xfe) {
            next.v3 = decodeV3(r, dict);
            v3Cloned = true;
          } else if (subId === 0xfd) {
            const v3Rec = asRec(ensureV3Mutable());
            for (const k of Object.keys(v3Rec)) if (!V3_SECTION_SET.has(k)) delete v3Rec[k];
            const extras = decodeTlv(r);
            if (extras && typeof extras === 'object' && !Array.isArray(extras)) {
              for (const [k, v] of Object.entries(extras as Record<string, unknown>)) {
                assertSafeKey(k);
                if (!V3_SECTION_SET.has(k)) v3Rec[k] = v;
              }
            }
          } else if (subId < V3_SECTION_KEYS.length) {
            const v3Rec = asRec(ensureV3Mutable());
            const key = V3_SECTION_KEYS[subId]!;
            const val = decodeTlv(r);
            if (val === undefined) delete v3Rec[key];
            else v3Rec[key] = val;
          } else {
            throw new MalformedFrameError('UNKNOWN_V3_SUB', `Unknown v3 subsection ${subId}`, 400);
          }
          break;
        }
        case OP_V4_SUB_PATCH: {
          const subId = r.u8();
          if (subId === 0xff) {
            delete next.v4;
            v4Cloned = true;
          } else if (subId === 0xfe) {
            next.v4 = decodeV4(r, dict);
            v4Cloned = true;
          } else if (subId === 0xfd) {
            const v4Rec = asRec(ensureV4Mutable());
            for (const k of Object.keys(v4Rec)) if (!V4_SECTION_SET.has(k)) delete v4Rec[k];
            const extras = decodeTlv(r);
            if (extras && typeof extras === 'object' && !Array.isArray(extras)) {
              for (const [k, v] of Object.entries(extras as Record<string, unknown>)) {
                assertSafeKey(k);
                if (!V4_SECTION_SET.has(k)) v4Rec[k] = v;
              }
            }
          } else if (subId < V4_SECTION_KEYS.length) {
            const v4Rec = asRec(ensureV4Mutable());
            const key = V4_SECTION_KEYS[subId]!;
            const val = decodeTlv(r);
            if (val === undefined) delete v4Rec[key];
            else v4Rec[key] = val;
          } else {
            throw new MalformedFrameError('UNKNOWN_V4_SUB', `Unknown v4 subsection ${subId}`, 400);
          }
          break;
        }
        case OP_UNKNOWN_ROOT_PATCH: {
          const setLen = r.uvarint(MAX_CONTAINER_ITEMS);
          for (let i = 0; i < setLen; i++) {
            const k = assertSafeKey(r.str(256));
            if (KNOWN_ROOT_KEYS.has(k)) {
              throw new MalformedFrameError('ROOT_PATCH_KNOWN_KEY', `Key ${k} not allowed in UNKNOWN_ROOT_PATCH`, 400);
            }
            const v = decodeTlv(r);
            if (v === undefined) delete nextRec[k];
            else {
              Object.defineProperty(nextRec, k, {
                value: v,
                enumerable: true,
                writable: true,
                configurable: true,
              });
            }
          }
          const delLen = r.uvarint(MAX_CONTAINER_ITEMS);
          for (let i = 0; i < delLen; i++) {
            const k = assertSafeKey(r.str(256));
            if (!KNOWN_ROOT_KEYS.has(k)) delete nextRec[k];
          }
          break;
        }
        default:
          throw new MalformedFrameError('UNKNOWN_DELTA_OP', `Unknown delta opcode 0x${op.toString(16)}`, 400);
      }
    }

    r.assertEnd();

    // Verify targetHash BEFORE restoring server-owned fields
    const rawTargetHashBytes = computeStateHashBytes(next, dict, opts.petCache);
    rawTargetHashHex = bytesToHex(rawTargetHashBytes);
    if (opts.verifyTargetHash !== false && !bytesEqual(rawTargetHashBytes, header.targetHashBytes)) {
      throw new MalformedFrameError(
        'PATCH_VERIFY_FAILED',
        `Delta target hash mismatch: computed=${rawTargetHashHex}, expected=${header.targetHashHex}`,
        422,
      );
    }
  }

  let finalSave = next;
  let serverOwnedRestored = false;
  let authoritativeOverrides: AuthoritativeOverrides = {};

  if (opts.enforceServerOwned) {
    const enforced = enforceServerOwnedFields(finalSave, baseSave);
    finalSave = enforced.save;
    serverOwnedRestored = enforced.restored;
    authoritativeOverrides = enforced.overrides;
  }

  let sanitizedChanged = false;
  if (opts.sanitizePets) {
    const san = sanitizePetInvariants(finalSave);
    finalSave = san.save;
    sanitizedChanged = san.changed;
  }

  // Always compute CompactBin authoritative hash for unified server storage; for JSON body with
  // no overrides we still return the stored CompactBin hash so server `state_hash` stays canonical.
  const authoritativeHashHex =
    isJsonBody || serverOwnedRestored || sanitizedChanged
      ? bytesToHex(computeStateHashBytes(finalSave, dict, opts.petCache))
      : rawTargetHashHex;

  return {
    header,
    save: finalSave,
    rawTargetHashHex,
    authoritativeHashHex,
    serverOwnedRestored,
    authoritativeOverrides,
  };
}

function checkDeltaBaseHash(
  baseSave: SaveSlot,
  header: DeltaHeader,
  opts: ApplyDeltaOptions,
  dict: SaveDictionary,
): void {
  if (opts.verifyBaseHash === false) return;
  const isJsonBody = (header.flags & SNJD_FLAG_JSON_BODY) !== 0;
  if (isJsonBody) {
    const goBaseHash = computeGoCanonicalStateHashBytes(baseSave);
    if (bytesEqual(goBaseHash, header.baseHashBytes)) return;
    const binBaseHash = opts.baseHashBytes ?? computeStateHashBytes(baseSave, dict, opts.petCache);
    if (bytesEqual(binBaseHash, header.baseHashBytes)) return;
    throw new MalformedFrameError(
      'BASE_HASH_MISMATCH',
      `Base hash mismatch: server=${bytesToHex(goBaseHash)}, delta=${header.baseHashHex}`,
      422,
    );
  }
  const actualBaseHash = opts.baseHashBytes ?? computeStateHashBytes(baseSave, dict, opts.petCache);
  if (!bytesEqual(actualBaseHash, header.baseHashBytes)) {
    throw new MalformedFrameError(
      'BASE_HASH_MISMATCH',
      `Base hash mismatch: server=${bytesToHex(actualBaseHash)}, delta=${header.baseHashHex}`,
      422,
    );
  }
}

/**
 * Pure, immutable binary delta application with cryptographic self-verification.
 * Supports both CompactBin (`bit3=0`) and CanonicalJSON (`bit3=0x08`) frames.
 */
export function applyDelta(
  baseSave: SaveSlot,
  deltaFrame: Uint8Array,
  opts: ApplyDeltaOptions = {},
): ApplyDeltaResult {
  const dict = opts.dict ?? getDefaultDictionary();
  const header = inspectDeltaHeader(deltaFrame);
  checkDeltaBaseHash(baseSave, header, opts, dict);

  const wireOps = deltaFrame.subarray(SNJD_HEADER_BYTES);
  let rawOps: Uint8Array;
  if ((header.flags & SNJD_FLAG_DEFLATE) !== 0) {
    rawOps = inflateRawBounded(wireOps, header.uncompressedLen, MAX_UNCOMPRESSED_BYTES);
  } else {
    if (wireOps.length !== header.uncompressedLen) {
      throw new MalformedFrameError(
        'DELTA_LENGTH_MISMATCH',
        `Raw ops length ${wireOps.length} != declared ${header.uncompressedLen}`,
        400,
      );
    }
    rawOps = wireOps;
  }

  return applyDecodedDeltaOps(baseSave, header, rawOps, opts, dict);
}

export interface PreDecompressedDelta {
  header: DeltaHeader;
  rawOps: Uint8Array;
}

/**
 * Inspects the 64-byte `SNJD` header and decompresses its body asynchronously
 * (off the Node event loop via libuv thread pool / Web DecompressionStream).
 */
export async function decompressDeltaFrameAsync(deltaFrame: Uint8Array): Promise<PreDecompressedDelta> {
  const header = inspectDeltaHeader(deltaFrame);
  const wireOps = deltaFrame.subarray(SNJD_HEADER_BYTES);
  let rawOps: Uint8Array;
  if ((header.flags & SNJD_FLAG_DEFLATE) !== 0) {
    rawOps = await inflateRawBoundedAsync(wireOps, header.uncompressedLen, MAX_UNCOMPRESSED_BYTES);
  } else {
    if (wireOps.length !== header.uncompressedLen) {
      throw new MalformedFrameError(
        'DELTA_LENGTH_MISMATCH',
        `Raw ops length ${wireOps.length} != declared ${header.uncompressedLen}`,
        400,
      );
    }
    rawOps = wireOps;
  }
  return { header, rawOps };
}

/** Apply an already-decompressed `SNJD` delta synchronously inside a transaction lock. */
export function applyPreDecompressedDelta(
  baseSave: SaveSlot,
  pre: PreDecompressedDelta,
  opts: ApplyDeltaOptions = {},
): ApplyDeltaResult {
  const dict = opts.dict ?? getDefaultDictionary();
  checkDeltaBaseHash(baseSave, pre.header, opts, dict);
  return applyDecodedDeltaOps(baseSave, pre.header, pre.rawOps, opts, dict);
}

/** Async variant for browser decompression via DecompressionStream('deflate-raw'). */
export async function applyDeltaAsync(
  baseSave: SaveSlot,
  deltaFrame: Uint8Array,
  opts: ApplyDeltaOptions = {},
): Promise<ApplyDeltaResult> {
  const pre = await decompressDeltaFrameAsync(deltaFrame);
  return applyPreDecompressedDelta(baseSave, pre, opts);
}
