/**
 * Isomorphic `SNJW` v2 Binary Save Snapshot Codec, Canonical Hash,
 * Server-Owned Authoritative Field Guard & Legacy Hydration.
 */

import { FESTIVAL_FLAG } from '../festival.ts';
import type { AuthoritativeOverrides } from '../protocol.ts';
import { SPECIES } from '../../src/data/sprites.ts';
import type {
  EggInstance,
  FarmPlotState,
  GymRank,
  HuntKind,
  HuntModuleState,
  HuntTempLoot,
  LegendPityEntry,
  MailMessage,
  MapId,
  PetAffix,
  PetRogueFusionMeta,
  SaveSlot,
  SpriteInstance,
  StatKey,
  Stats,
  SummonOffer,
  V3SaveExtension,
  V4SaveExtension,
  WeatherType,
} from '../../src/data/types.ts';
import { SaveDictionary, getDefaultDictionary } from './dictionary.ts';
import { canonicalEquals, decodeTlv, encodeTlv, safeClone } from './tlv.ts';
import {
  BinReader,
  BinWriter,
  MAX_CONTAINER_ITEMS,
  MAX_UNCOMPRESSED_BYTES,
  MalformedFrameError,
  assertSafeKey,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  crc32,
  deflateRaw,
  deflateRawAsync,
  hasSyncDeflateRuntime,
  inflateRawBounded,
  inflateRawBoundedAsync,
  normZero,
  sha256First8,
  sortedKeys,
} from './wire.ts';

export type SlotIndex = 0 | 1 | 2;

export const SNJW_MAGIC = [0x53, 0x4e, 0x4a, 0x57] as const; // "SNJW"
export const SNJW_FORMAT_VERSION = 2;
export const SNJW_HEADER_BYTES = 24;

export const SNJW_FLAG_DEFLATE = 1 << 0;
export const SNJW_FLAG_HAS_V4 = 1 << 1;
export const SNJW_FLAG_HAS_UNKNOWN_ROOT = 1 << 2;
/** bit3 (0x08): 0 = CompactBin SPEC v2 (default); 1 = CanonicalJSON Day-1 TS<->Go interop body */
export const SNJW_FLAG_JSON_BODY = 1 << 3;
/** bit4 (0x10): 1 = Login Core Packet (omits storage[]; carries storageCount + storageHash) */
export const SNJW_FLAG_CORE_ONLY = 1 << 4;
const SNJW_KNOWN_FLAGS_MASK =
  SNJW_FLAG_DEFLATE |
  SNJW_FLAG_HAS_V4 |
  SNJW_FLAG_HAS_UNKNOWN_ROOT |
  SNJW_FLAG_JSON_BODY |
  SNJW_FLAG_CORE_ONLY;

export const STAT_KEYS: readonly StatKey[] = ['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'];
const HUNT_KINDS: readonly HuntKind[] = ['charm', 'pick', 'train', 'feast'];

export const KNOWN_ROOT_KEYS = new Set([
  'version', 'slotIndex', 'quwanId', 'playerName', 'gender', 'serverName',
  'createdAt', 'updatedAt', 'playSeconds', 'isDemoMemory', 'mapId', 'pos',
  'stamina', 'maxStamina', 'pearls', 'stamps', 'honor', 'reputation',
  'party', 'storage', 'followUid', 'starterId', 'seenSpecies', 'caughtSpecies',
  'items', 'charmInventory', 'ownedCostumes', 'equippedCostumeId', 'badges',
  'questIndex', 'completedQuests', 'flags', 'foundEasterEggs', 'eggs',
  'daily', 'stats', 'v3', 'v4',
]);

export const KNOWN_PET_KEYS = new Set([
  'uid', 'speciesId', 'nickname', 'level', 'exp', 'gender', 'hp',
  'ivs', 'evs', 'nature', 'crownGrade', 'isShiny', 'displaySpeciesId',
  'skillIds', 'skillPps', 'learnedSkillIds', 'charms', 'isStarter',
  'friendship', 'caughtMap', 'caughtDate', 'rf',
]);

const KNOWN_PET_RF_KEYS = new Set(['gen', 'pA', 'pB', 'passives', 'affixes', 'mut', 'awake']);
const KNOWN_EGG_KEYS = new Set([
  'uid', 'recipeId', 'speciesId', 'label', 'progress', 'maxProgress',
  'guaranteedShiny', 'minIvFloor', 'createdAt',
]);
const KNOWN_DAILY_KEYS = new Set([
  'dateKey', 'signedIn', 'thermometerClaimed', 'constellationStars',
  'illusionLeft', 'ivAttemptsLeft', 'natureAttemptsLeft',
  'guaranteedCatchesLeft', 'quizAnsweredIds',
]);
const KNOWN_STATS_KEYS = new Set([
  'battlesWon', 'wildCaught', 'bossesDefeated', 'towerBestFloor',
  'tianjiCleared', 'kingWarTitles', 'hotSpringTicks', 'evWheelSpins',
  'megaEvolutions',
]);
const KNOWN_V3_KEYS = new Set([
  'simDayOffset', 'shells', 'evPool', 'releasedCount', 'hunts',
  'summonCircle', 'hotSpring', 'farmPlots', 'constellation', 'quwanTimes',
  'dreamSpace', 'legendPity', 'weatherHall', 'flipCard', 'dailyActivity',
  'honorVip', 'mailbox', 'gymRanks', 'billBlessingDay', 'calendarMode',
  'dragonOrbClaimedCount',
]);
const KNOWN_V4_KEYS = new Set([
  'ver', 'essence', 'riftCoins', 'domainShards', 'fusion',
  'tower', 'chain', 'rift', 'qol',
]);

function asRec(obj: unknown): Record<string, unknown> {
  return obj as Record<string, unknown>;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function reqUInt(v: unknown, max: number, name: string, defaultVal?: number): number {
  if (v === undefined && defaultVal !== undefined) return defaultVal;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max) {
    throw new MalformedFrameError(
      'VALUE_OUT_OF_RANGE',
      `${name} requires integer 0..${max}, got ${String(v)}`,
      400,
    );
  }
  return normZero(v);
}

function reqFiniteNum(v: unknown, name: string, defaultVal?: number): number {
  if (v === undefined && defaultVal !== undefined) return defaultVal;
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new MalformedFrameError(
      'NON_FINITE_NUMBER',
      `${name} requires finite number, got ${String(v)}`,
      400,
    );
  }
  return normZero(v);
}

function reqArr<T>(v: unknown, max: number, name: string, allowUndefined = false): readonly T[] {
  if (v === undefined && allowUndefined) return [];
  if (!Array.isArray(v)) {
    throw new MalformedFrameError('INVALID_ARRAY', `${name} must be an array`, 400);
  }
  if (v.length > max) {
    throw new MalformedFrameError(
      'CONTAINER_LIMIT_EXCEEDED',
      `${name} length ${v.length} exceeds limit ${max}`,
      400,
    );
  }
  return v as readonly T[];
}

function reqObj(v: unknown, name: string): Record<string, unknown> {
  if (!isPlainObject(v)) {
    throw new MalformedFrameError('INVALID_OBJECT', `${name} must be an object`, 400);
  }
  return v;
}

function extractUnknownKeys(
  obj: unknown,
  known: ReadonlySet<string>,
): Record<string, unknown> | null {
  const rec = asRec(obj);
  let extras: Record<string, unknown> | null = null;
  for (const k of sortedKeys(rec)) {
    if (!known.has(k) && rec[k] !== undefined) {
      if (!extras) extras = {};
      extras[k] = rec[k];
    }
  }
  return extras;
}

function mergeUnknownKeys(target: unknown, extras: Record<string, unknown>): void {
  const rec = asRec(target);
  for (const k of Object.keys(extras)) {
    assertSafeKey(k);
    Object.defineProperty(rec, k, {
      value: extras[k],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
}

function encodeStringMap(w: BinWriter, map: Record<string, unknown>): void {
  const keys = sortedKeys(map).filter((k) => map[k] !== undefined);
  w.uvarint(keys.length, MAX_CONTAINER_ITEMS);
  for (const k of keys) {
    w.str(k, 1024);
    encodeTlv(w, map[k]);
  }
}

function decodeStringMap(r: BinReader): Record<string, unknown> {
  const len = r.uvarint(MAX_CONTAINER_ITEMS);
  const out: Record<string, unknown> = {};
  for (let i = 0; i < len; i++) {
    const k = assertSafeKey(r.str(1024));
    const v = decodeTlv(r);
    if (v !== undefined) {
      Object.defineProperty(out, k, {
        value: v,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return out;
}

// ==================== Compact Pet (`SpriteInstance`) Encoding ====================

export function encodePetRf(w: BinWriter, rf: PetRogueFusionMeta, dict: SaveDictionary): void {
  let mask = 0;
  if (rf.gen !== undefined) mask |= 1 << 0;
  if (rf.pA !== undefined) mask |= 1 << 1;
  if (rf.pB !== undefined) mask |= 1 << 2;
  if (rf.passives !== undefined) mask |= 1 << 3;
  if (rf.affixes !== undefined) mask |= 1 << 4;
  if (rf.mut !== undefined) mask |= 1 << 5;
  if (rf.awake !== undefined) mask |= 1 << 6;
  const extras = extractUnknownKeys(rf, KNOWN_PET_RF_KEYS);
  if (extras) mask |= 1 << 7;
  w.u8(mask);

  if (rf.gen !== undefined) w.u8(reqUInt(rf.gen, 255, 'pet.rf.gen'));
  if (rf.pA !== undefined) {
    if (typeof rf.pA === 'number' && Number.isSafeInteger(rf.pA) && rf.pA >= 0) {
      w.u8(0);
      w.uvarint(rf.pA);
    } else if (typeof rf.pA === 'string') {
      w.u8(1);
      dict.encodeSpecies(w, rf.pA);
    } else {
      throw new MalformedFrameError('VALUE_OUT_OF_RANGE', `Invalid pet.rf.pA: ${String(rf.pA)}`, 400);
    }
  }
  if (rf.pB !== undefined) {
    if (typeof rf.pB === 'number' && Number.isSafeInteger(rf.pB) && rf.pB >= 0) {
      w.u8(0);
      w.uvarint(rf.pB);
    } else if (typeof rf.pB === 'string') {
      w.u8(1);
      dict.encodeSpecies(w, rf.pB);
    } else {
      throw new MalformedFrameError('VALUE_OUT_OF_RANGE', `Invalid pet.rf.pB: ${String(rf.pB)}`, 400);
    }
  }
  if (rf.passives !== undefined) {
    const passives = reqArr<string>(rf.passives, 32, 'pet.rf.passives');
    w.uvarint(passives.length, 32);
    for (const p of passives) w.str(p, 128);
  }
  if (rf.affixes !== undefined) {
    const affixes = reqArr<PetAffix>(rf.affixes, 32, 'pet.rf.affixes');
    w.uvarint(affixes.length, 32);
    for (const af of affixes) {
      reqObj(af, 'pet.rf.affix');
      const afExtras = extractUnknownKeys(af, new Set(['id', 'lv']));
      w.u8(afExtras ? 1 : 0);
      w.str(af.id, 128);
      w.u8(reqUInt(af.lv, 255, 'pet.rf.affix.lv'));
      if (afExtras) encodeStringMap(w, afExtras);
    }
  }
  if (rf.mut !== undefined) w.u8(reqUInt(rf.mut, 255, 'pet.rf.mut'));
  if (rf.awake !== undefined) w.u8(reqUInt(rf.awake, 255, 'pet.rf.awake'));
  if (extras) encodeStringMap(w, extras);
}

export function decodePetRf(r: BinReader, dict: SaveDictionary): PetRogueFusionMeta {
  const mask = r.u8();
  const rf: PetRogueFusionMeta = {};
  if ((mask & (1 << 0)) !== 0) rf.gen = r.u8();
  if ((mask & (1 << 1)) !== 0) {
    const tag = r.u8();
    if (tag === 0) rf.pA = r.uvarint();
    else if (tag === 1) rf.pA = dict.decodeSpecies(r);
    else throw new MalformedFrameError('INVALID_RF_TAG', `Invalid rf.pA tag ${tag}`, 400);
  }
  if ((mask & (1 << 2)) !== 0) {
    const tag = r.u8();
    if (tag === 0) rf.pB = r.uvarint();
    else if (tag === 1) rf.pB = dict.decodeSpecies(r);
    else throw new MalformedFrameError('INVALID_RF_TAG', `Invalid rf.pB tag ${tag}`, 400);
  }
  if ((mask & (1 << 3)) !== 0) {
    const len = r.uvarint(32);
    const arr: string[] = [];
    for (let i = 0; i < len; i++) arr.push(r.str(128));
    rf.passives = arr;
  }
  if ((mask & (1 << 4)) !== 0) {
    const len = r.uvarint(32);
    const arr: PetAffix[] = [];
    for (let i = 0; i < len; i++) {
      const hasExtra = r.u8();
      const id = r.str(128);
      const lv = r.u8();
      const item: PetAffix = { id, lv };
      if (hasExtra === 1) mergeUnknownKeys(item, decodeStringMap(r));
      else if (hasExtra !== 0) {
        throw new MalformedFrameError('INVALID_AFFIX_FLAG', `Bad affix flag ${hasExtra}`, 400);
      }
      arr.push(item);
    }
    rf.affixes = arr;
  }
  if ((mask & (1 << 5)) !== 0) rf.mut = r.u8();
  if ((mask & (1 << 6)) !== 0) rf.awake = r.u8();
  if ((mask & (1 << 7)) !== 0) mergeUnknownKeys(rf, decodeStringMap(r));
  return rf;
}

function encodeCompactDate(w: BinWriter, dateStr: string): void {
  const m = /^(\d{3,4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (year <= 4095 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const pad4 = m[1]!.length === 4 ? 2 : 1;
      const packed = (year << 9) | (month << 5) | day;
      w.u8((pad4 << 5) | ((packed >>> 16) & 0x1f));
      w.u16(packed & 0xffff);
      return;
    }
  }
  w.u8(0);
  w.str(dateStr, 64);
}

function decodeCompactDate(r: BinReader): string {
  const first = r.u8();
  if (first === 0) return r.str(64);
  const padMode = first >>> 5;
  if (padMode !== 1 && padMode !== 2) {
    throw new MalformedFrameError('INVALID_DATE_TAG', `Invalid compact date header 0x${first.toString(16)}`, 400);
  }
  const hi = first & 0x1f;
  const lo = r.u16();
  const packed = (hi << 16) | lo;
  const year = packed >>> 9;
  const month = (packed >>> 5) & 0x0f;
  const day = packed & 0x1f;
  const yStr = String(year).padStart(padMode === 2 ? 4 : 3, '0');
  return `${yStr}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function encodeNonNegFast(w: BinWriter, v: number): void {
  const n = normZero(v);
  if (Number.isSafeInteger(n) && n >= 0) {
    w.uvarint(n + 1);
  } else {
    w.uvarint(0);
    w.f64(n);
  }
}

function decodeNonNegFast(r: BinReader): number {
  const v = r.uvarint();
  if (v === 0) return r.f64();
  return v - 1;
}

function encodeCompactUid(w: BinWriter, uid: string): void {
  if (uid.startsWith('store_')) {
    const rest = uid.slice(6);
    if (/^(0|[1-9]\d{0,9})$/.test(rest)) {
      w.u8(1);
      w.uvarint(Number(rest));
      return;
    }
  } else if (uid.startsWith('pet_')) {
    const m = /^pet_([0-2])_(0|[1-9]\d{0,9})$/.exec(uid);
    if (m) {
      w.u8(2 + Number(m[1]));
      w.uvarint(Number(m[2]));
      return;
    }
  }
  w.u8(0);
  w.str(uid, 128);
}

function decodeCompactUid(r: BinReader): string {
  const tag = r.u8();
  if (tag === 0) return r.str(128);
  if (tag === 1) return `store_${r.uvarint()}`;
  if (tag >= 2 && tag <= 4) return `pet_${tag - 2}_${r.uvarint()}`;
  throw new MalformedFrameError('INVALID_UID_TAG', `Invalid compact uid tag ${tag}`, 400);
}

export function encodePet(w: BinWriter, pet: SpriteInstance, dict: SaveDictionary): void {
  const skills = reqArr<string>(pet.skillIds, 64, 'pet.skillIds', true);
  const learned = reqArr<string>(pet.learnedSkillIds, 512, 'pet.learnedSkillIds', true);
  const charms =
    pet.charms === undefined
      ? [null, null, null, null, null, null]
      : reqArr<string | null>(pet.charms, 32, 'pet.charms');
  const pps = pet.skillPps && typeof pet.skillPps === 'object' ? pet.skillPps : {};

  const learnedDiffers =
    learned.length !== skills.length || learned.some((id, i) => id !== skills[i]);
  const hasNonNullCharm = charms.length !== 6 || charms.some((c) => c !== null);
  const extras = extractUnknownKeys(pet, KNOWN_PET_KEYS);

  let mask = 0;
  if (pet.nickname !== undefined) mask |= 1 << 0;
  if (pet.displaySpeciesId !== undefined) mask |= 1 << 1;
  if (pet.isStarter === false) mask |= 1 << 2;
  else if (pet.isStarter === true) mask |= 2 << 2;
  if (pet.friendship !== undefined) mask |= 1 << 4;
  if (pet.caughtMap !== undefined) mask |= 1 << 5;
  if (pet.caughtDate !== undefined) mask |= 1 << 6;
  if (hasNonNullCharm) mask |= 1 << 7;
  if (learnedDiffers) mask |= 1 << 8;
  if (pet.rf !== undefined) mask |= 1 << 9;
  if (extras) mask |= 1 << 10;
  if (pet.isShiny) mask |= 1 << 11;
  if (pet.gender === 'F') mask |= 1 << 12;
  const crown = reqUInt(pet.crownGrade, 7, 'pet.crownGrade', 1);
  mask |= (crown & 0x7) << 13;

  w.u16(mask);
  encodeCompactUid(w, pet.uid);
  dict.encodeSpecies(w, pet.speciesId);
  w.uvarint(reqUInt(pet.level, 10000, 'pet.level'), 10000);
  encodeNonNegFast(w, reqFiniteNum(pet.exp, 'pet.exp', 0));
  encodeNonNegFast(w, reqFiniteNum(pet.hp, 'pet.hp', 0));

  const ivs = pet.ivs;
  const ivVals = STAT_KEYS.map((k) => normZero(ivs?.[k] ?? 0));
  const ivsPackable = ivVals.every((v) => Number.isInteger(v) && v >= 0 && v <= 31);
  if (ivsPackable) {
    let packed = 0;
    for (let i = 0; i < 6; i++) {
      packed |= (ivVals[i]! & 0x1f) << (i * 5);
    }
    w.u32(packed >>> 0);
  } else {
    w.u32(1 << 30);
    for (const v of ivVals) w.num(v);
  }

  const evs = pet.evs;
  const evVals = STAT_KEYS.map((k) => normZero(evs?.[k] ?? 0));
  if (evVals.every((v) => v === 0)) {
    w.u8(1);
  } else if (evVals.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) {
    w.u8(0);
    for (const v of evVals) w.u8(v);
  } else {
    w.u8(2);
    for (const v of evVals) w.num(v);
  }

  dict.natures.encode(w, pet.nature);

  w.uvarint(skills.length, 64);
  for (const sid of skills) dict.skills.encode(w, sid);

  const ppKeys = sortedKeys(pps as Record<string, unknown>).filter((k) => pps[k] !== undefined);
  const skillSet = new Set(skills);
  const alignedPps =
    skills.length === skillSet.size &&
    ppKeys.length === skills.length &&
    skills.every((sid) => {
      const v = pps[sid];
      return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255;
    });
  if (alignedPps) {
    w.u8(0);
    for (const sid of skills) w.u8(pps[sid]!);
  } else {
    w.u8(1);
    w.uvarint(ppKeys.length, 256);
    for (const k of ppKeys) {
      dict.skills.encode(w, k);
      w.num(pps[k]!);
    }
  }

  if (learnedDiffers) {
    w.uvarint(learned.length, 512);
    for (const sid of learned) dict.skills.encode(w, sid);
  }

  if (hasNonNullCharm) {
    if (charms.length === 6) {
      let cMask = 0;
      for (let i = 0; i < 6; i++) {
        if (charms[i] !== null) cMask |= 1 << i;
      }
      w.u8(cMask);
      for (let i = 0; i < 6; i++) {
        if (charms[i] !== null) dict.charms.encode(w, charms[i]!);
      }
    } else {
      w.u8(1 << 6);
      w.uvarint(charms.length, 32);
      for (const c of charms) {
        if (c === null) {
          w.u8(0);
        } else {
          w.u8(1);
          dict.charms.encode(w, c);
        }
      }
    }
  }

  if (pet.nickname !== undefined) w.str(pet.nickname, 64);
  if (pet.displaySpeciesId !== undefined) dict.encodeSpecies(w, pet.displaySpeciesId);
  if (pet.friendship !== undefined) encodeNonNegFast(w, pet.friendship);
  if (pet.caughtMap !== undefined) dict.caughtMaps.encode(w, pet.caughtMap);
  if (pet.caughtDate !== undefined) encodeCompactDate(w, pet.caughtDate);
  if (pet.rf !== undefined) encodePetRf(w, pet.rf, dict);
  if (extras) encodeStringMap(w, extras);
}

export function decodePet(r: BinReader, dict: SaveDictionary): SpriteInstance {
  const mask = r.u16();
  const uid = decodeCompactUid(r);
  const speciesId = dict.decodeSpecies(r);
  const level = r.uvarint(10000);
  const exp = decodeNonNegFast(r);
  const hp = decodeNonNegFast(r);

  const ivWord = r.u32();
  const ivs: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
  if ((ivWord & (1 << 30)) === 0) {
    for (let i = 0; i < 6; i++) {
      ivs[STAT_KEYS[i]!] = (ivWord >>> (i * 5)) & 0x1f;
    }
  } else {
    for (const k of STAT_KEYS) ivs[k] = r.num();
  }

  const evMode = r.u8();
  const evs: Stats = { hp: 0, atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
  if (evMode === 0) {
    for (const k of STAT_KEYS) evs[k] = r.u8();
  } else if (evMode === 1) {
    // all zeros
  } else if (evMode === 2) {
    for (const k of STAT_KEYS) evs[k] = r.num();
  } else {
    throw new MalformedFrameError('INVALID_EV_MODE', `Invalid EV mode ${evMode}`, 400);
  }

  const nature = dict.natures.decode(r, 64);

  const skillLen = r.uvarint(64);
  const skillIds: string[] = [];
  for (let i = 0; i < skillLen; i++) skillIds.push(dict.skills.decode(r, 128));

  const ppMode = r.u8();
  const skillPps: Record<string, number> = {};
  if (ppMode === 0) {
    for (let i = 0; i < skillIds.length; i++) {
      skillPps[skillIds[i]!] = r.u8();
    }
  } else if (ppMode === 1) {
    const ppLen = r.uvarint(256);
    for (let i = 0; i < ppLen; i++) {
      const k = assertSafeKey(dict.skills.decode(r, 128));
      skillPps[k] = r.num();
    }
  } else {
    throw new MalformedFrameError('INVALID_PP_MODE', `Invalid PP mode ${ppMode}`, 400);
  }

  let learnedSkillIds: string[];
  if ((mask & (1 << 8)) !== 0) {
    const learnedLen = r.uvarint(512);
    learnedSkillIds = [];
    for (let i = 0; i < learnedLen; i++) learnedSkillIds.push(dict.skills.decode(r, 128));
  } else {
    learnedSkillIds = [...skillIds];
  }

  let charms: (string | null)[];
  if ((mask & (1 << 7)) !== 0) {
    const cFlag = r.u8();
    if ((cFlag & (1 << 6)) === 0) {
      charms = [null, null, null, null, null, null];
      for (let i = 0; i < 6; i++) {
        if ((cFlag & (1 << i)) !== 0) charms[i] = dict.charms.decode(r, 128);
      }
    } else {
      const cLen = r.uvarint(32);
      charms = [];
      for (let i = 0; i < cLen; i++) {
        const present = r.u8();
        if (present === 0) charms.push(null);
        else if (present === 1) charms.push(dict.charms.decode(r, 128));
        else throw new MalformedFrameError('INVALID_CHARM_FLAG', `Bad charm flag ${present}`, 400);
      }
    }
  } else {
    charms = [null, null, null, null, null, null];
  }

  const pet: SpriteInstance = {
    uid,
    speciesId,
    level,
    exp,
    gender: (mask & (1 << 12)) !== 0 ? 'F' : 'M',
    hp,
    ivs,
    evs,
    nature,
    crownGrade: ((mask >>> 13) & 0x7) as 1 | 2 | 3 | 4 | 5,
    isShiny: (mask & (1 << 11)) !== 0,
    skillIds,
    skillPps,
    learnedSkillIds,
    charms,
  };

  const starterBits = (mask >>> 2) & 0x3;
  if (starterBits === 1) pet.isStarter = false;
  else if (starterBits === 2) pet.isStarter = true;

  if ((mask & (1 << 0)) !== 0) pet.nickname = r.str(64);
  if ((mask & (1 << 1)) !== 0) pet.displaySpeciesId = dict.decodeSpecies(r);
  if ((mask & (1 << 4)) !== 0) pet.friendship = decodeNonNegFast(r);
  if ((mask & (1 << 5)) !== 0) pet.caughtMap = dict.caughtMaps.decode(r, 128);
  if ((mask & (1 << 6)) !== 0) pet.caughtDate = decodeCompactDate(r);
  if ((mask & (1 << 9)) !== 0) pet.rf = decodePetRf(r, dict);
  if ((mask & (1 << 10)) !== 0) mergeUnknownKeys(pet, decodeStringMap(r));

  return pet;
}

// ==================== Eggs, Daily, Stats, V3, V4 ====================

export function encodeEgg(w: BinWriter, egg: EggInstance, dict: SaveDictionary): void {
  const extras = extractUnknownKeys(egg, KNOWN_EGG_KEYS);
  let flag = 0;
  if (egg.guaranteedShiny === false) flag |= 1;
  else if (egg.guaranteedShiny === true) flag |= 2;
  if (extras) flag |= 4;
  w.u8(flag);
  w.str(egg.uid, 128);
  w.str(egg.recipeId, 128);
  dict.encodeSpecies(w, egg.speciesId);
  w.str(egg.label, 128);
  w.num(egg.progress);
  w.num(egg.maxProgress);
  w.num(egg.minIvFloor);
  w.isoTime(egg.createdAt);
  if (extras) encodeStringMap(w, extras);
}

export function decodeEgg(r: BinReader, dict: SaveDictionary): EggInstance {
  const flag = r.u8();
  const egg: EggInstance = {
    uid: r.str(128),
    recipeId: r.str(128),
    speciesId: dict.decodeSpecies(r),
    label: r.str(128),
    progress: r.num(),
    maxProgress: r.num(),
    minIvFloor: r.num(),
    createdAt: r.isoTime(),
  };
  if ((flag & 3) === 1) egg.guaranteedShiny = false;
  else if ((flag & 3) === 2) egg.guaranteedShiny = true;
  if ((flag & 4) !== 0) mergeUnknownKeys(egg, decodeStringMap(r));
  return egg;
}

export function encodeDaily(w: BinWriter, daily: SaveSlot['daily']): void {
  reqObj(daily, 'daily');
  const extras = extractUnknownKeys(daily, KNOWN_DAILY_KEYS);
  let flags = 0;
  if (daily.signedIn) flags |= 1 << 0;
  if (daily.thermometerClaimed) flags |= 1 << 1;
  if (extras) flags |= 1 << 2;
  w.u8(flags);
  w.str(daily.dateKey, 32);
  w.num(reqFiniteNum(daily.constellationStars, 'daily.constellationStars', 0));
  w.num(reqFiniteNum(daily.illusionLeft, 'daily.illusionLeft', 3));
  w.num(reqFiniteNum(daily.ivAttemptsLeft, 'daily.ivAttemptsLeft', 5));
  w.num(reqFiniteNum(daily.natureAttemptsLeft, 'daily.natureAttemptsLeft', 5));
  w.num(reqFiniteNum(daily.guaranteedCatchesLeft, 'daily.guaranteedCatchesLeft', 5));
  const quizIds = reqArr<string>(daily.quizAnsweredIds, MAX_CONTAINER_ITEMS, 'daily.quizAnsweredIds', true);
  w.uvarint(quizIds.length, MAX_CONTAINER_ITEMS);
  for (const id of quizIds) w.str(id, 128);
  if (extras) encodeStringMap(w, extras);
}

export function decodeDaily(r: BinReader): SaveSlot['daily'] {
  const flags = r.u8();
  const dateKey = r.str(32);
  const constellationStars = r.num();
  const illusionLeft = r.num();
  const ivAttemptsLeft = r.num();
  const natureAttemptsLeft = r.num();
  const guaranteedCatchesLeft = r.num();
  const qLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const quizAnsweredIds: string[] = [];
  for (let i = 0; i < qLen; i++) quizAnsweredIds.push(r.str(128));
  const daily: SaveSlot['daily'] = {
    dateKey,
    signedIn: (flags & (1 << 0)) !== 0,
    thermometerClaimed: (flags & (1 << 1)) !== 0,
    constellationStars,
    illusionLeft,
    ivAttemptsLeft,
    natureAttemptsLeft,
    guaranteedCatchesLeft,
    quizAnsweredIds,
  };
  if ((flags & (1 << 2)) !== 0) mergeUnknownKeys(daily, decodeStringMap(r));
  return daily;
}

export function encodeStats(w: BinWriter, stats: SaveSlot['stats']): void {
  reqObj(stats, 'stats');
  const extras = extractUnknownKeys(stats, KNOWN_STATS_KEYS);
  w.u8(extras ? 1 : 0);
  w.num(reqFiniteNum(stats.battlesWon, 'stats.battlesWon', 0));
  w.num(reqFiniteNum(stats.wildCaught, 'stats.wildCaught', 0));
  const bosses = reqArr<string>(stats.bossesDefeated, MAX_CONTAINER_ITEMS, 'stats.bossesDefeated', true);
  w.uvarint(bosses.length, MAX_CONTAINER_ITEMS);
  for (const b of bosses) w.str(b, 128);
  w.num(reqFiniteNum(stats.towerBestFloor, 'stats.towerBestFloor', 0));
  w.num(reqFiniteNum(stats.tianjiCleared, 'stats.tianjiCleared', 0));
  w.num(reqFiniteNum(stats.kingWarTitles, 'stats.kingWarTitles', 0));
  w.num(reqFiniteNum(stats.hotSpringTicks, 'stats.hotSpringTicks', 0));
  w.num(reqFiniteNum(stats.evWheelSpins, 'stats.evWheelSpins', 0));
  w.num(reqFiniteNum(stats.megaEvolutions, 'stats.megaEvolutions', 0));
  if (extras) encodeStringMap(w, extras);
}

export function decodeStats(r: BinReader): SaveSlot['stats'] {
  const hasExtra = r.u8();
  const battlesWon = r.num();
  const wildCaught = r.num();
  const bLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const bossesDefeated: string[] = [];
  for (let i = 0; i < bLen; i++) bossesDefeated.push(r.str(128));
  const stats: SaveSlot['stats'] = {
    battlesWon,
    wildCaught,
    bossesDefeated,
    towerBestFloor: r.num(),
    tianjiCleared: r.num(),
    kingWarTitles: r.num(),
    hotSpringTicks: r.num(),
    evWheelSpins: r.num(),
    megaEvolutions: r.num(),
  };
  if (hasExtra === 1) mergeUnknownKeys(stats, decodeStringMap(r));
  else if (hasExtra !== 0) {
    throw new MalformedFrameError('INVALID_STATS_FLAG', `Bad stats flag ${hasExtra}`, 400);
  }
  return stats;
}

function encodeHuntModule(w: BinWriter, h: HuntModuleState, dict: SaveDictionary): void {
  const extras = extractUnknownKeys(
    h,
    new Set(['tier', 'round', 'todayTries', 'lastDay', 'tempBox', 'totalExp', 'chefPityReady']),
  );
  let flags = h.chefPityReady ? 1 : 0;
  if (extras) flags |= 2;
  w.u8(flags);
  w.u8(reqUInt(h.tier, 255, 'v3.hunt.tier'));
  w.num(h.round);
  w.num(h.todayTries);
  w.str(h.lastDay, 32);
  w.num(h.totalExp);
  const tempBox = reqArr<HuntTempLoot>(h.tempBox, 256, 'v3.hunt.tempBox', true);
  w.uvarint(tempBox.length, 256);
  for (const loot of tempBox) {
    const lExtras = extractUnknownKeys(
      loot,
      new Set(['id', 'kind', 'label', 'subLabel', 'rarity', 'iconId', 'payload']),
    );
    const rar = loot.rarity === 'rare' ? 2 : loot.rarity === 'good' ? 1 : 0;
    w.u8(rar | (lExtras ? 4 : 0));
    w.str(loot.id, 128);
    dict.huntKinds.encode(w, loot.kind);
    w.str(loot.label, 128);
    w.str(loot.subLabel, 128);
    w.str(loot.iconId, 128);
    encodeStringMap(w, loot.payload);
    if (lExtras) encodeStringMap(w, lExtras);
  }
  if (extras) encodeStringMap(w, extras);
}

function decodeHuntModule(r: BinReader, dict: SaveDictionary): HuntModuleState {
  const flags = r.u8();
  const tier = r.u8() as 1 | 2 | 3;
  const round = r.num();
  const todayTries = r.num();
  const lastDay = r.str(32);
  const totalExp = r.num();
  const tbLen = r.uvarint(256);
  const tempBox: HuntTempLoot[] = [];
  for (let i = 0; i < tbLen; i++) {
    const lf = r.u8();
    const rarCode = lf & 3;
    const rarity: HuntTempLoot['rarity'] = rarCode === 2 ? 'rare' : rarCode === 1 ? 'good' : 'common';
    const item: HuntTempLoot = {
      id: r.str(128),
      kind: dict.huntKinds.decode(r, 32) as HuntKind,
      label: r.str(128),
      subLabel: r.str(128),
      rarity,
      iconId: r.str(128),
      payload: decodeStringMap(r) as Record<string, number | string>,
    };
    if ((lf & 4) !== 0) mergeUnknownKeys(item, decodeStringMap(r));
    tempBox.push(item);
  }
  const h: HuntModuleState = {
    tier,
    round,
    todayTries,
    lastDay,
    tempBox,
    totalExp,
    chefPityReady: (flags & 1) !== 0,
  };
  if ((flags & 2) !== 0) mergeUnknownKeys(h, decodeStringMap(r));
  return h;
}

export function encodeV3(w: BinWriter, v3: V3SaveExtension, dict: SaveDictionary): void {
  const extras = extractUnknownKeys(v3, KNOWN_V3_KEYS);
  let optMask = 0;
  if (v3.billBlessingDay !== undefined) optMask |= 1 << 0;
  if (v3.calendarMode !== undefined) optMask |= 1 << 1;
  if (v3.dragonOrbClaimedCount !== undefined) optMask |= 1 << 2;
  if (extras) optMask |= 1 << 3;
  w.u8(optMask);

  w.num(v3.simDayOffset);
  w.num(v3.shells);
  w.num(v3.evPool);
  w.num(v3.releasedCount);

  for (const kind of HUNT_KINDS) {
    encodeHuntModule(w, v3.hunts[kind], dict);
  }

  const sc = v3.summonCircle;
  const scExtras = extractUnknownKeys(
    sc,
    new Set(['level', 'exp', 'lastSummonDay', 'todayOffer', 'totalContracted']),
  );
  w.u8((sc.todayOffer ? 1 : 0) | (scExtras ? 2 : 0));
  w.num(sc.level);
  w.num(sc.exp);
  w.str(sc.lastSummonDay, 32);
  w.num(sc.totalContracted);
  if (sc.todayOffer) {
    const o = sc.todayOffer;
    const oExtras = extractUnknownKeys(
      o,
      new Set(['speciesId', 'gender', 'natureId', 'quality', 'isShiny', 'claimed', 'abandoned']),
    );
    const quality = reqUInt(o.quality, 7, 'v3.summonCircle.todayOffer.quality');
    const of =
      (o.gender === 'female' ? 1 : 0) |
      (o.isShiny ? 2 : 0) |
      (o.claimed ? 4 : 0) |
      (o.abandoned ? 8 : 0) |
      ((quality & 7) << 4) |
      (oExtras ? 128 : 0);
    w.u8(of);
    dict.encodeSpecies(w, o.speciesId);
    dict.natures.encode(w, o.natureId);
    if (oExtras) encodeStringMap(w, oExtras);
  }
  if (scExtras) encodeStringMap(w, scExtras);

  const hs = v3.hotSpring;
  const hsExtras = extractUnknownKeys(
    hs,
    new Set(['lastSoakDay', 'monthlyRemaining', 'monthKey', 'totalSoaks', 'speedMode', 'monkeyCaughtToday']),
  );
  w.u8((hs.speedMode === 'classic10m' ? 1 : 0) | (hsExtras ? 2 : 0));
  w.str(hs.lastSoakDay, 32);
  w.num(hs.monthlyRemaining);
  w.str(hs.monthKey, 32);
  w.num(hs.totalSoaks);
  w.num(hs.monkeyCaughtToday);
  if (hsExtras) encodeStringMap(w, hsExtras);

  w.uvarint(v3.farmPlots.length, 64);
  for (const fp of v3.farmPlots) {
    const fpExtras = extractUnknownKeys(fp, new Set(['plotId', 'cropId', 'plantedAt', 'readyAt']));
    w.u8((fp.cropId !== null ? 1 : 0) | (fpExtras ? 2 : 0));
    w.num(fp.plotId);
    if (fp.cropId !== null) dict.crops.encode(w, fp.cropId);
    w.num(fp.plantedAt);
    w.num(fp.readyAt);
    if (fpExtras) encodeStringMap(w, fpExtras);
  }

  const con = v3.constellation;
  const conExtras = extractUnknownKeys(con, new Set(['signIndex', 'litStars', 'lastDay', 'todayFreeLeft']));
  w.u8(conExtras ? 1 : 0);
  w.num(con.signIndex);
  w.uvarint(con.litStars.length, 128);
  for (const s of con.litStars) w.num(s);
  w.str(con.lastDay, 32);
  w.num(con.todayFreeLeft);
  if (conExtras) encodeStringMap(w, conExtras);

  const qt = v3.quwanTimes;
  const qtExtras = extractUnknownKeys(
    qt,
    new Set(['weekKey', 'teasedP1', 'claimedP2', 'featuredSpeciesId', 'issueNo']),
  );
  w.u8((qt.teasedP1 ? 1 : 0) | (qt.claimedP2 ? 2 : 0) | (qtExtras ? 4 : 0));
  w.str(qt.weekKey, 32);
  dict.encodeSpecies(w, qt.featuredSpeciesId);
  w.num(qt.issueNo);
  if (qtExtras) encodeStringMap(w, qtExtras);

  const ds = v3.dreamSpace;
  const dsExtras = extractUnknownKeys(ds, new Set(['lastDay', 'triesLeft', 'featuredSpeciesId']));
  w.u8(dsExtras ? 1 : 0);
  w.str(ds.lastDay, 32);
  w.num(ds.triesLeft);
  dict.encodeSpecies(w, ds.featuredSpeciesId);
  if (dsExtras) encodeStringMap(w, dsExtras);

  const lpKeys = sortedKeys(asRec(v3.legendPity));
  w.uvarint(lpKeys.length, MAX_CONTAINER_ITEMS);
  for (const k of lpKeys) {
    const e = v3.legendPity[k]!;
    const eExtras = extractUnknownKeys(e, new Set(['attempts', 'clearedS', 'claimed']));
    w.str(k, 128);
    w.u8((e.clearedS ? 1 : 0) | (e.claimed ? 2 : 0) | (eExtras ? 4 : 0));
    w.num(e.attempts);
    if (eExtras) encodeStringMap(w, eExtras);
  }

  const wh = v3.weatherHall;
  const whExtras = extractUnknownKeys(
    wh,
    new Set(['wins', 'claimedMilestones', 'featuredIndex', 'currentWeather']),
  );
  w.u8(whExtras ? 1 : 0);
  w.num(wh.wins);
  w.uvarint(wh.claimedMilestones.length, 256);
  for (const m of wh.claimedMilestones) w.num(m);
  w.num(wh.featuredIndex);
  dict.weathers.encode(w, wh.currentWeather);
  if (whExtras) encodeStringMap(w, whExtras);

  const fc = v3.flipCard;
  const fcExtras = extractUnknownKeys(
    fc,
    new Set(['lastDay', 'todayLeft', 'totalLeft', 'flipped', 'revealedValues', 'earnedExp']),
  );
  w.u8(fcExtras ? 1 : 0);
  w.str(fc.lastDay, 32);
  w.num(fc.todayLeft);
  w.num(fc.totalLeft);
  w.uvarint(fc.flipped.length, 256);
  for (const x of fc.flipped) w.num(x);
  w.uvarint(fc.revealedValues.length, 256);
  for (const x of fc.revealedValues) w.num(x);
  w.num(fc.earnedExp);
  if (fcExtras) encodeStringMap(w, fcExtras);

  const da = v3.dailyActivity;
  const daExtras = extractUnknownKeys(da, new Set(['day', 'score', 'completedIds', 'claimedChests']));
  w.u8(daExtras ? 1 : 0);
  w.str(da.day, 32);
  w.num(da.score);
  w.uvarint(da.completedIds.length, 256);
  for (const id of da.completedIds) w.str(id, 128);
  w.uvarint(da.claimedChests.length, 64);
  for (const c of da.claimedChests) w.num(c);
  if (daExtras) encodeStringMap(w, daExtras);

  const hv = v3.honorVip;
  const hvExtras = extractUnknownKeys(
    hv,
    new Set(['level', 'points', 'lastSignDay', 'totalSignDays', 'weeklyGuaranteedCatchLeft', 'weekKey']),
  );
  w.u8(hvExtras ? 1 : 0);
  w.num(hv.level);
  w.num(hv.points);
  w.str(hv.lastSignDay, 32);
  w.num(hv.totalSignDays);
  w.num(hv.weeklyGuaranteedCatchLeft);
  w.str(hv.weekKey, 32);
  if (hvExtras) encodeStringMap(w, hvExtras);

  w.uvarint(v3.mailbox.length, MAX_CONTAINER_ITEMS);
  for (const m of v3.mailbox) {
    const mExtras = extractUnknownKeys(
      m,
      new Set(['id', 'title', 'date', 'body', 'read', 'itemIcon', 'rewardPearls', 'rewardClaimed']),
    );
    let mf = m.read ? 1 : 0;
    if (m.itemIcon !== undefined) mf |= 2;
    if (m.rewardPearls !== undefined) mf |= 4;
    if (m.rewardClaimed === false) mf |= 8;
    else if (m.rewardClaimed === true) mf |= 16;
    if (mExtras) mf |= 32;
    w.u8(mf);
    w.str(m.id, 128);
    w.str(m.title, 256);
    w.str(m.date, 64);
    w.str(m.body, 8192);
    if (m.itemIcon !== undefined) w.str(m.itemIcon, 128);
    if (m.rewardPearls !== undefined) w.num(m.rewardPearls);
    if (mExtras) encodeStringMap(w, mExtras);
  }

  const grKeys = sortedKeys(asRec(v3.gymRanks));
  w.uvarint(grKeys.length, 256);
  for (const k of grKeys) {
    w.str(k, 128);
    dict.gymRanks.encode(w, v3.gymRanks[k]!);
  }

  if (v3.billBlessingDay !== undefined) w.str(v3.billBlessingDay, 32);
  if (v3.calendarMode !== undefined) w.u8(v3.calendarMode === 'gregorian' ? 1 : 0);
  if (v3.dragonOrbClaimedCount !== undefined) w.num(v3.dragonOrbClaimedCount);
  if (extras) encodeStringMap(w, extras);
}

export function decodeV3(r: BinReader, dict: SaveDictionary): V3SaveExtension {
  const optMask = r.u8();
  const simDayOffset = r.num();
  const shells = r.num();
  const evPool = r.num();
  const releasedCount = r.num();

  const hunts: Record<HuntKind, HuntModuleState> = {
    charm: decodeHuntModule(r, dict),
    pick: decodeHuntModule(r, dict),
    train: decodeHuntModule(r, dict),
    feast: decodeHuntModule(r, dict),
  };

  const scFlag = r.u8();
  const scLevel = r.num();
  const scExp = r.num();
  const scLastDay = r.str(32);
  const scTotal = r.num();
  let todayOffer: SummonOffer | null = null;
  if ((scFlag & 1) !== 0) {
    const of = r.u8();
    todayOffer = {
      speciesId: dict.decodeSpecies(r),
      gender: (of & 1) !== 0 ? 'female' : 'male',
      natureId: dict.natures.decode(r, 64),
      quality: ((of >>> 4) & 7) as 1 | 2 | 3 | 4 | 5,
      isShiny: (of & 2) !== 0,
      claimed: (of & 4) !== 0,
      abandoned: (of & 8) !== 0,
    };
    if ((of & 128) !== 0) mergeUnknownKeys(todayOffer, decodeStringMap(r));
  }
  const summonCircle = {
    level: scLevel,
    exp: scExp,
    lastSummonDay: scLastDay,
    todayOffer,
    totalContracted: scTotal,
  };
  if ((scFlag & 2) !== 0) mergeUnknownKeys(summonCircle, decodeStringMap(r));

  const hsFlag = r.u8();
  const hotSpring = {
    lastSoakDay: r.str(32),
    monthlyRemaining: r.num(),
    monthKey: r.str(32),
    totalSoaks: r.num(),
    speedMode: ((hsFlag & 1) !== 0 ? 'classic10m' : 'fast30s') as 'fast30s' | 'classic10m',
    monkeyCaughtToday: r.num(),
  };
  if ((hsFlag & 2) !== 0) mergeUnknownKeys(hotSpring, decodeStringMap(r));

  const fpLen = r.uvarint(64);
  const farmPlots: FarmPlotState[] = [];
  for (let i = 0; i < fpLen; i++) {
    const ff = r.u8();
    const plotId = r.num();
    const cropId = (ff & 1) !== 0 ? (dict.crops.decode(r, 64) as FarmPlotState['cropId']) : null;
    const fp: FarmPlotState = {
      plotId,
      cropId,
      plantedAt: r.num(),
      readyAt: r.num(),
    };
    if ((ff & 2) !== 0) mergeUnknownKeys(fp, decodeStringMap(r));
    farmPlots.push(fp);
  }

  const conFlag = r.u8();
  const conSign = r.num();
  const lsLen = r.uvarint(128);
  const litStars: number[] = [];
  for (let i = 0; i < lsLen; i++) litStars.push(r.num());
  const constellation = {
    signIndex: conSign,
    litStars,
    lastDay: r.str(32),
    todayFreeLeft: r.num(),
  };
  if (conFlag === 1) mergeUnknownKeys(constellation, decodeStringMap(r));

  const qtFlag = r.u8();
  const quwanTimes = {
    weekKey: r.str(32),
    teasedP1: (qtFlag & 1) !== 0,
    claimedP2: (qtFlag & 2) !== 0,
    featuredSpeciesId: dict.decodeSpecies(r),
    issueNo: r.num(),
  };
  if ((qtFlag & 4) !== 0) mergeUnknownKeys(quwanTimes, decodeStringMap(r));

  const dsFlag = r.u8();
  const dreamSpace = {
    lastDay: r.str(32),
    triesLeft: r.num(),
    featuredSpeciesId: dict.decodeSpecies(r),
  };
  if (dsFlag === 1) mergeUnknownKeys(dreamSpace, decodeStringMap(r));

  const lpLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const legendPity: Record<string, LegendPityEntry> = {};
  for (let i = 0; i < lpLen; i++) {
    const k = assertSafeKey(r.str(128));
    const ef = r.u8();
    const entry: LegendPityEntry = {
      attempts: r.num(),
      clearedS: (ef & 1) !== 0,
      claimed: (ef & 2) !== 0,
    };
    if ((ef & 4) !== 0) mergeUnknownKeys(entry, decodeStringMap(r));
    legendPity[k] = entry;
  }

  const whFlag = r.u8();
  const whWins = r.num();
  const wmLen = r.uvarint(256);
  const claimedMilestones: number[] = [];
  for (let i = 0; i < wmLen; i++) claimedMilestones.push(r.num());
  const weatherHall = {
    wins: whWins,
    claimedMilestones,
    featuredIndex: r.num(),
    currentWeather: dict.weathers.decode(r, 32) as WeatherType,
  };
  if (whFlag === 1) mergeUnknownKeys(weatherHall, decodeStringMap(r));

  const fcFlag = r.u8();
  const fcLastDay = r.str(32);
  const fcTodayLeft = r.num();
  const fcTotalLeft = r.num();
  const flLen = r.uvarint(256);
  const flipped: number[] = [];
  for (let i = 0; i < flLen; i++) flipped.push(r.num());
  const rvLen = r.uvarint(256);
  const revealedValues: number[] = [];
  for (let i = 0; i < rvLen; i++) revealedValues.push(r.num());
  const flipCard = {
    lastDay: fcLastDay,
    todayLeft: fcTodayLeft,
    totalLeft: fcTotalLeft,
    flipped,
    revealedValues,
    earnedExp: r.num(),
  };
  if (fcFlag === 1) mergeUnknownKeys(flipCard, decodeStringMap(r));

  const daFlag = r.u8();
  const daDay = r.str(32);
  const daScore = r.num();
  const ciLen = r.uvarint(256);
  const completedIds: string[] = [];
  for (let i = 0; i < ciLen; i++) completedIds.push(r.str(128));
  const ccLen = r.uvarint(64);
  const claimedChests: number[] = [];
  for (let i = 0; i < ccLen; i++) claimedChests.push(r.num());
  const dailyActivity = {
    day: daDay,
    score: daScore,
    completedIds,
    claimedChests,
  };
  if (daFlag === 1) mergeUnknownKeys(dailyActivity, decodeStringMap(r));

  const hvFlag = r.u8();
  const honorVip = {
    level: r.num(),
    points: r.num(),
    lastSignDay: r.str(32),
    totalSignDays: r.num(),
    weeklyGuaranteedCatchLeft: r.num(),
    weekKey: r.str(32),
  };
  if (hvFlag === 1) mergeUnknownKeys(honorVip, decodeStringMap(r));

  const mbLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const mailbox: MailMessage[] = [];
  for (let i = 0; i < mbLen; i++) {
    const mf = r.u8();
    const m: MailMessage = {
      id: r.str(128),
      title: r.str(256),
      date: r.str(64),
      body: r.str(8192),
      read: (mf & 1) !== 0,
    };
    if ((mf & 2) !== 0) m.itemIcon = r.str(128);
    if ((mf & 4) !== 0) m.rewardPearls = r.num();
    if ((mf & 24) === 8) m.rewardClaimed = false;
    else if ((mf & 24) === 16) m.rewardClaimed = true;
    if ((mf & 32) !== 0) mergeUnknownKeys(m, decodeStringMap(r));
    mailbox.push(m);
  }

  const grLen = r.uvarint(256);
  const gymRanks: Record<string, GymRank> = {};
  for (let i = 0; i < grLen; i++) {
    const k = assertSafeKey(r.str(128));
    gymRanks[k] = dict.gymRanks.decode(r, 16) as GymRank;
  }

  const v3: V3SaveExtension = {
    simDayOffset,
    shells,
    evPool,
    releasedCount,
    hunts,
    summonCircle,
    hotSpring,
    farmPlots,
    constellation,
    quwanTimes,
    dreamSpace,
    legendPity,
    weatherHall,
    flipCard,
    dailyActivity,
    honorVip,
    mailbox,
    gymRanks,
  };
  if ((optMask & (1 << 0)) !== 0) v3.billBlessingDay = r.str(32);
  if ((optMask & (1 << 1)) !== 0) v3.calendarMode = r.u8() === 1 ? 'gregorian' : 'quwan';
  if ((optMask & (1 << 2)) !== 0) v3.dragonOrbClaimedCount = r.num();
  if ((optMask & (1 << 3)) !== 0) mergeUnknownKeys(v3, decodeStringMap(r));
  return v3;
}

export function encodeV4(w: BinWriter, v4: V4SaveExtension, dict: SaveDictionary): void {
  reqObj(v4, 'v4');
  const extras = extractUnknownKeys(v4, KNOWN_V4_KEYS);
  w.u8(extras ? 1 : 0);
  w.uvarint(reqUInt(v4.ver, 65535, 'v4.ver', 1), 65535);
  w.uvarint(reqUInt(v4.essence, Number.MAX_SAFE_INTEGER, 'v4.essence', 0));
  w.uvarint(reqUInt(v4.riftCoins, Number.MAX_SAFE_INTEGER, 'v4.riftCoins', 0));

  const domainShardsRec = v4.domainShards === undefined ? {} : reqObj(v4.domainShards, 'v4.domainShards');
  const dsKeys = sortedKeys(domainShardsRec);
  w.uvarint(dsKeys.length, 256);
  for (const k of dsKeys) {
    dict.domains.encode(w, k);
    w.uvarint(reqUInt(domainShardsRec[k], Number.MAX_SAFE_INTEGER, `v4.domainShards.${k}`, 0));
  }

  reqObj(v4.fusion, 'v4.fusion');
  const fu = v4.fusion;
  const fuExtras = extractUnknownKeys(fu, new Set(['count', 'pity', 'unlockedBitset', 'recent']));
  w.u8(fuExtras ? 1 : 0);
  w.uvarint(reqUInt(fu.count, Number.MAX_SAFE_INTEGER, 'v4.fusion.count', 0));
  w.u8(reqUInt(fu.pity, 255, 'v4.fusion.pity', 0));
  const b64 = fu.unlockedBitset ?? '';
  if (typeof b64 !== 'string') {
    throw new MalformedFrameError('INVALID_V4_BITSET', 'v4.fusion.unlockedBitset must be a string', 400);
  }
  const decodedRaw = b64.length > 0 ? base64ToBytes(b64) : null;
  if (decodedRaw && bytesToBase64(decodedRaw) === b64) {
    w.u8(1);
    w.bytes(decodedRaw, 4096);
  } else {
    w.u8(0);
    w.str(b64, 8192);
  }
  const recent = reqArr<[number, number, number]>(fu.recent, 64, 'v4.fusion.recent', true);
  w.uvarint(recent.length, 64);
  for (const entry of recent) {
    if (!Array.isArray(entry) || entry.length !== 3) {
      throw new MalformedFrameError('INVALID_V4_RECENT', 'v4.fusion.recent entries must be 3-tuples', 400);
    }
    w.uvarint(reqUInt(entry[0], Number.MAX_SAFE_INTEGER, 'v4.fusion.recent[0]'));
    w.uvarint(reqUInt(entry[1], Number.MAX_SAFE_INTEGER, 'v4.fusion.recent[1]'));
    w.uvarint(reqUInt(entry[2], Number.MAX_SAFE_INTEGER, 'v4.fusion.recent[2]'));
  }
  if (fuExtras) encodeStringMap(w, fuExtras);

  reqObj(v4.tower, 'v4.tower');
  const tw = v4.tower;
  const twExtras = extractUnknownKeys(tw, new Set(['bestFloor', 'bestScore', 'meta', 'run']));
  const hasRun = tw.run !== null && tw.run !== undefined;
  w.u8((hasRun ? 1 : 0) | (twExtras ? 2 : 0));
  w.uvarint(reqUInt(tw.bestFloor, Number.MAX_SAFE_INTEGER, 'v4.tower.bestFloor', 0));
  w.uvarint(reqUInt(tw.bestScore, Number.MAX_SAFE_INTEGER, 'v4.tower.bestScore', 0));
  const metaRec = tw.meta === undefined ? {} : reqObj(tw.meta, 'v4.tower.meta');
  const metaKeys = sortedKeys(metaRec);
  w.uvarint(metaKeys.length, 256);
  for (const k of metaKeys) {
    w.str(k, 128);
    w.u8(reqUInt(metaRec[k], 255, `v4.tower.meta.${k}`, 0));
  }
  if (hasRun) encodeTlv(w, tw.run);
  if (twExtras) encodeStringMap(w, twExtras);

  reqObj(v4.chain, 'v4.chain');
  const ch = v4.chain;
  const chExtras = extractUnknownKeys(ch, new Set(['target', 'streak', 'best', 'anomalies']));
  w.u8(chExtras ? 1 : 0);
  dict.encodeSpecies(w, ch.target ?? '');
  w.uvarint(reqUInt(ch.streak, Number.MAX_SAFE_INTEGER, 'v4.chain.streak', 0));
  w.uvarint(reqUInt(ch.best, Number.MAX_SAFE_INTEGER, 'v4.chain.best', 0));
  w.uvarint(reqUInt(ch.anomalies, Number.MAX_SAFE_INTEGER, 'v4.chain.anomalies', 0));
  if (chExtras) encodeStringMap(w, chExtras);

  reqObj(v4.rift, 'v4.rift');
  const ri = v4.rift;
  if (typeof ri.seasonId !== 'string') {
    throw new MalformedFrameError('INVALID_STRING', `v4.rift.seasonId must be string, got ${String(ri.seasonId)}`, 400);
  }
  if (typeof ri.bossId !== 'string') {
    throw new MalformedFrameError('INVALID_STRING', `v4.rift.bossId must be string, got ${String(ri.bossId)}`, 400);
  }
  const riExtras = extractUnknownKeys(ri, new Set(['seasonId', 'bossId', 'dmg', 'hits', 'claimedMask']));
  w.u8(riExtras ? 1 : 0);
  w.str(ri.seasonId, 64);
  dict.encodeSpecies(w, ri.bossId);
  w.uvarint(reqUInt(ri.dmg, Number.MAX_SAFE_INTEGER, 'v4.rift.dmg'));
  w.u8(reqUInt(ri.hits, 255, 'v4.rift.hits'));
  w.u16(reqUInt(ri.claimedMask, 65535, 'v4.rift.claimedMask'));
  if (riExtras) encodeStringMap(w, riExtras);

  reqObj(v4.qol, 'v4.qol');
  const ql = v4.qol;
  reqObj(ql.camp, 'v4.qol.camp');
  const qlExtras = extractUnknownKeys(ql, new Set(['speed', 'autoSkill', 'camp']));
  const rawSpeed = ql.speed === undefined ? 1 : ql.speed;
  if (rawSpeed !== 1 && rawSpeed !== 2 && rawSpeed !== 4 && rawSpeed !== 8) {
    throw new MalformedFrameError('VALUE_OUT_OF_RANGE', `v4.qol.speed must be 1|2|4|8, got ${String(rawSpeed)}`, 400);
  }
  const speedCode = rawSpeed === 8 ? 3 : rawSpeed === 4 ? 2 : rawSpeed === 2 ? 1 : 0;
  const campExtras = extractUnknownKeys(ql.camp, new Set(['lastClaimAt', 'petUids', 'lv']));
  w.u8(speedCode | (ql.autoSkill ? 4 : 0) | (qlExtras ? 8 : 0) | (campExtras ? 16 : 0));
  w.uvarint(reqUInt(ql.camp.lastClaimAt, Number.MAX_SAFE_INTEGER, 'v4.qol.camp.lastClaimAt'));
  const petUids = reqArr<string>(ql.camp.petUids, 32, 'v4.qol.camp.petUids', false);
  w.uvarint(petUids.length, 32);
  for (const uid of petUids) {
    if (typeof uid !== 'string') {
      throw new MalformedFrameError('INVALID_STRING', `v4.qol.camp.petUids element must be string, got ${String(uid)}`, 400);
    }
    w.str(uid, 128);
  }
  w.u8(reqUInt(ql.camp.lv, 255, 'v4.qol.camp.lv'));
  if (campExtras) encodeStringMap(w, campExtras);
  if (qlExtras) encodeStringMap(w, qlExtras);

  if (extras) encodeStringMap(w, extras);
}

export function decodeV4(r: BinReader, dict: SaveDictionary): V4SaveExtension {
  const hasExtra = r.u8();
  const ver = r.uvarint(65535);
  const essence = r.uvarint();
  const riftCoins = r.uvarint();

  const dsLen = r.uvarint(256);
  const domainShards: Record<string, number> = {};
  for (let i = 0; i < dsLen; i++) {
    const k = assertSafeKey(dict.domains.decode(r, 32));
    domainShards[k] = r.uvarint();
  }

  const fuFlag = r.u8();
  const fuCount = r.uvarint();
  const fuPity = r.u8();
  const b64Tag = r.u8();
  let unlockedBitset: string;
  if (b64Tag === 1) {
    unlockedBitset = bytesToBase64(r.bytes(4096));
  } else if (b64Tag === 0) {
    unlockedBitset = r.str(8192);
  } else {
    throw new MalformedFrameError('INVALID_V4_B64_TAG', `Invalid fusion bitset tag ${b64Tag}`, 400);
  }
  const recLen = r.uvarint(64);
  const recent: Array<[number, number, number]> = [];
  for (let i = 0; i < recLen; i++) {
    recent.push([r.uvarint(), r.uvarint(), r.uvarint()]);
  }
  const fusion = { count: fuCount, pity: fuPity, unlockedBitset, recent };
  if (fuFlag === 1) mergeUnknownKeys(fusion, decodeStringMap(r));

  const twFlag = r.u8();
  const bestFloor = r.uvarint();
  const bestScore = r.uvarint();
  const metaLen = r.uvarint(256);
  const meta: Record<string, number> = {};
  for (let i = 0; i < metaLen; i++) {
    const k = assertSafeKey(r.str(128));
    meta[k] = r.u8();
  }
  const run = (twFlag & 1) !== 0 ? (decodeTlv(r) as Record<string, unknown>) : null;
  const tower = { bestFloor, bestScore, meta, run };
  if ((twFlag & 2) !== 0) mergeUnknownKeys(tower, decodeStringMap(r));

  const chFlag = r.u8();
  const chain = {
    target: dict.decodeSpecies(r),
    streak: r.uvarint(),
    best: r.uvarint(),
    anomalies: r.uvarint(),
  };
  if (chFlag === 1) mergeUnknownKeys(chain, decodeStringMap(r));

  const riFlag = r.u8();
  const rift = {
    seasonId: r.str(64),
    bossId: dict.decodeSpecies(r),
    dmg: r.uvarint(),
    hits: r.u8(),
    claimedMask: r.u16(),
  };
  if (riFlag === 1) mergeUnknownKeys(rift, decodeStringMap(r));

  const qlFlag = r.u8();
  const speeds: readonly (1 | 2 | 4 | 8)[] = [1, 2, 4, 8];
  const speed = speeds[qlFlag & 3]!;
  const autoSkill = (qlFlag & 4) !== 0;
  const lastClaimAt = r.uvarint();
  const uidLen = r.uvarint(32);
  const petUids: string[] = [];
  for (let i = 0; i < uidLen; i++) petUids.push(r.str(128));
  const campLv = r.u8();
  const camp = { lastClaimAt, petUids, lv: campLv };
  if ((qlFlag & 16) !== 0) mergeUnknownKeys(camp, decodeStringMap(r));
  const qol = { speed, autoSkill, camp };
  if ((qlFlag & 8) !== 0) mergeUnknownKeys(qol, decodeStringMap(r));

  const v4: V4SaveExtension = {
    ver,
    essence,
    riftCoins,
    domainShards,
    fusion,
    tower,
    chain,
    rift,
    qol,
  };
  if (hasExtra === 1) mergeUnknownKeys(v4, decodeStringMap(r));
  return v4;
}

// ==================== Full `SNJW` Snapshot Encode / Decode ====================

export type PetByteCache = WeakMap<SpriteInstance, Uint8Array>;

function encodePetCached(
  w: BinWriter,
  pet: SpriteInstance,
  dict: SaveDictionary,
  petCache?: PetByteCache,
): void {
  if (!petCache) {
    encodePet(w, pet, dict);
    return;
  }
  let cached = petCache.get(pet);
  if (!cached) {
    const pw = new BinWriter(64);
    encodePet(pw, pet, dict);
    cached = pw.finish();
    petCache.set(pet, cached);
  }
  w.rawBytes(cached);
}

export function encodeSnapshotBody(
  save: SaveSlot,
  dict = getDefaultDictionary(),
  petCache?: PetByteCache,
): Uint8Array {
  const estSize = 512 + (save.party.length + save.storage.length) * 44;
  const w = new BinWriter(Math.min(estSize, 256 * 1024));

  const rootExtras = extractUnknownKeys(save, KNOWN_ROOT_KEYS);
  let rootMask = 0;
  if (save.gender === 'F') rootMask |= 1 << 0;
  if (save.isDemoMemory === false) rootMask |= 1 << 1;
  else if (save.isDemoMemory === true) rootMask |= 2 << 1;
  if (save.v3 !== undefined) rootMask |= 1 << 3;
  if (save.v4 !== undefined) rootMask |= 1 << 4;
  if (rootExtras) rootMask |= 1 << 5;
  w.u8(rootMask);

  w.uvarint(reqUInt(save.version, 65535, 'version', 1), 65535);
  w.u8(reqUInt(save.slotIndex, 2, 'slotIndex'));

  const quwanId = save.quwanId ?? '';
  if (/^[1-9]\d{7}$/.test(quwanId)) {
    w.u8(1);
    w.u32(Number(quwanId));
  } else {
    w.u8(0);
    w.str(quwanId, 64);
  }

  w.str(save.playerName, 128);
  w.str(save.serverName ?? '', 128);
  w.isoTime(save.createdAt ?? '');
  w.isoTime(save.updatedAt ?? '');
  w.num(reqFiniteNum(save.playSeconds, 'playSeconds', 0));

  dict.maps.encode(w, save.mapId);
  w.coord(reqFiniteNum(save.pos?.x, 'pos.x'));
  w.coord(reqFiniteNum(save.pos?.y, 'pos.y'));

  w.num(reqFiniteNum(save.stamina, 'stamina', 0));
  w.num(reqFiniteNum(save.maxStamina, 'maxStamina', 0));
  w.num(reqFiniteNum(save.pearls, 'pearls', 0));
  w.num(reqFiniteNum(save.stamps, 'stamps', 0));
  w.num(reqFiniteNum(save.honor, 'honor', 0));
  w.num(reqFiniteNum(save.reputation, 'reputation', 0));

  const party = reqArr<SpriteInstance>(save.party, 64, 'party');
  w.uvarint(party.length, 64);
  for (const p of party) encodePetCached(w, p, dict, petCache);

  const storage = reqArr<SpriteInstance>(save.storage, MAX_CONTAINER_ITEMS, 'storage', true);
  w.uvarint(storage.length, MAX_CONTAINER_ITEMS);
  for (const p of storage) encodePetCached(w, p, dict, petCache);

  w.str(save.followUid ?? '', 128);
  dict.encodeSpecies(w, save.starterId);

  const seenSpecies = reqArr<string>(save.seenSpecies, MAX_CONTAINER_ITEMS, 'seenSpecies', true);
  const caughtSpecies = reqArr<string>(save.caughtSpecies, MAX_CONTAINER_ITEMS, 'caughtSpecies', true);
  dict.encodeDexBitmap(w, seenSpecies);
  dict.encodeDexBitmap(w, caughtSpecies);

  const itemsRec = save.items === undefined ? {} : reqObj(save.items, 'items');
  const itemKeys = sortedKeys(itemsRec).filter((k) => itemsRec[k] !== undefined);
  w.uvarint(itemKeys.length, MAX_CONTAINER_ITEMS);
  for (const k of itemKeys) {
    dict.items.encode(w, k);
    w.num(reqFiniteNum(itemsRec[k], `items.${k}`));
  }

  const charmInv = reqArr<string>(save.charmInventory, MAX_CONTAINER_ITEMS, 'charmInventory', true);
  w.uvarint(charmInv.length, MAX_CONTAINER_ITEMS);
  for (const c of charmInv) dict.charms.encode(w, c);

  const ownedCostumes = reqArr<string>(save.ownedCostumes, MAX_CONTAINER_ITEMS, 'ownedCostumes', true);
  w.uvarint(ownedCostumes.length, MAX_CONTAINER_ITEMS);
  for (const c of ownedCostumes) dict.costumes.encode(w, c);
  dict.costumes.encode(w, save.equippedCostumeId ?? '');

  const badges = reqArr<string>(save.badges, MAX_CONTAINER_ITEMS, 'badges', true);
  w.uvarint(badges.length, MAX_CONTAINER_ITEMS);
  for (const b of badges) w.str(b, 128);
  w.num(reqFiniteNum(save.questIndex, 'questIndex', 0));
  const completedQuests = reqArr<string>(save.completedQuests, MAX_CONTAINER_ITEMS, 'completedQuests', true);
  w.uvarint(completedQuests.length, MAX_CONTAINER_ITEMS);
  for (const q of completedQuests) w.str(q, 128);

  const flagsRec = save.flags === undefined ? {} : reqObj(save.flags, 'flags');
  encodeStringMap(w, flagsRec);

  const foundEasterEggs = reqArr<string>(save.foundEasterEggs, MAX_CONTAINER_ITEMS, 'foundEasterEggs', true);
  w.uvarint(foundEasterEggs.length, MAX_CONTAINER_ITEMS);
  for (const e of foundEasterEggs) w.str(e, 128);

  const eggs = reqArr<EggInstance>(save.eggs, MAX_CONTAINER_ITEMS, 'eggs', true);
  w.uvarint(eggs.length, MAX_CONTAINER_ITEMS);
  for (const egg of eggs) encodeEgg(w, egg, dict);

  encodeDaily(w, save.daily);
  encodeStats(w, save.stats);

  if (save.v3 !== undefined) encodeV3(w, save.v3, dict);
  if (save.v4 !== undefined) encodeV4(w, save.v4, dict);
  if (rootExtras) encodeStringMap(w, rootExtras);

  return w.finish();
}

export function decodeSnapshotBody(body: Uint8Array, dict = getDefaultDictionary()): SaveSlot {
  const r = new BinReader(body);
  const rootMask = r.u8();

  const version = r.uvarint(65535);
  const rawSlot = r.u8();
  if (rawSlot !== 0 && rawSlot !== 1 && rawSlot !== 2) {
    throw new MalformedFrameError('INVALID_SLOT_INDEX', `Invalid slotIndex ${rawSlot}`, 400);
  }
  const slotIndex = rawSlot as SlotIndex;

  const qTag = r.u8();
  let quwanId: string;
  if (qTag === 1) quwanId = String(r.u32());
  else if (qTag === 0) quwanId = r.str(64);
  else throw new MalformedFrameError('INVALID_QUWAN_TAG', `Invalid quwanId tag ${qTag}`, 400);

  const playerName = r.str(128);
  const serverName = r.str(128);
  const createdAt = r.isoTime();
  const updatedAt = r.isoTime();
  const playSeconds = r.num();

  const mapId = dict.maps.decode(r, 64) as MapId;
  const pos = { x: r.coord(), y: r.coord() };

  const stamina = r.num();
  const maxStamina = r.num();
  const pearls = r.num();
  const stamps = r.num();
  const honor = r.num();
  const reputation = r.num();

  const partyLen = r.uvarint(64);
  const party: SpriteInstance[] = [];
  for (let i = 0; i < partyLen; i++) party.push(decodePet(r, dict));

  const storageLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const storage: SpriteInstance[] = [];
  for (let i = 0; i < storageLen; i++) storage.push(decodePet(r, dict));

  const followUid = r.str(128);
  const starterId = dict.decodeSpecies(r) as SaveSlot['starterId'];

  const seenSpecies = dict.decodeDexBitmap(r);
  const caughtSpecies = dict.decodeDexBitmap(r);

  const itemLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const items: Record<string, number> = {};
  for (let i = 0; i < itemLen; i++) {
    const k = assertSafeKey(dict.items.decode(r, 128));
    items[k] = r.num();
  }

  const charmInvLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const charmInventory: string[] = [];
  for (let i = 0; i < charmInvLen; i++) charmInventory.push(dict.charms.decode(r, 128));

  const costLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const ownedCostumes: string[] = [];
  for (let i = 0; i < costLen; i++) ownedCostumes.push(dict.costumes.decode(r, 128));
  const equippedCostumeId = dict.costumes.decode(r, 128);

  const badgeLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const badges: string[] = [];
  for (let i = 0; i < badgeLen; i++) badges.push(r.str(128));

  const questIndex = r.num();
  const questLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const completedQuests: string[] = [];
  for (let i = 0; i < questLen; i++) completedQuests.push(r.str(128));

  const flags = decodeStringMap(r) as Record<string, string | boolean | number>;

  const eggFoundLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const foundEasterEggs: string[] = [];
  for (let i = 0; i < eggFoundLen; i++) foundEasterEggs.push(r.str(128));

  const eggsLen = r.uvarint(MAX_CONTAINER_ITEMS);
  const eggs: EggInstance[] = [];
  for (let i = 0; i < eggsLen; i++) eggs.push(decodeEgg(r, dict));

  const daily = decodeDaily(r);
  const stats = decodeStats(r);

  const save: SaveSlot = {
    version,
    slotIndex,
    quwanId,
    playerName,
    gender: (rootMask & (1 << 0)) !== 0 ? 'F' : 'M',
    serverName,
    createdAt,
    updatedAt,
    playSeconds,
    mapId,
    pos,
    stamina,
    maxStamina,
    pearls,
    stamps,
    honor,
    reputation,
    party,
    storage,
    followUid,
    starterId,
    seenSpecies,
    caughtSpecies,
    items,
    charmInventory,
    ownedCostumes,
    equippedCostumeId,
    badges,
    questIndex,
    completedQuests,
    flags,
    foundEasterEggs,
    eggs,
    daily,
    stats,
  };

  const demoBits = (rootMask >>> 1) & 3;
  if (demoBits === 1) save.isDemoMemory = false;
  else if (demoBits === 2) save.isDemoMemory = true;

  if ((rootMask & (1 << 3)) !== 0) save.v3 = decodeV3(r, dict);
  if ((rootMask & (1 << 4)) !== 0) save.v4 = decodeV4(r, dict);
  if ((rootMask & (1 << 5)) !== 0) mergeUnknownKeys(save, decodeStringMap(r));

  r.assertEnd();
  return save;
}

export interface EncodeSnapshotOptions {
  dict?: SaveDictionary;
  compress?: boolean;
  deflateLevel?: number;
}

export interface EncodedSnapshotResult {
  frame: Uint8Array;
  uncompressedBody: Uint8Array;
  stateHashBytes: Uint8Array;
  stateHashHex: string;
  compressed: boolean;
}

function packSnapshotFrame(
  save: SaveSlot,
  uncompressedBody: Uint8Array,
  wireBody: Uint8Array,
  compressed: boolean,
  dictEpoch: number,
  extraFlags = 0,
): Uint8Array {
  let flags = extraFlags | (compressed ? SNJW_FLAG_DEFLATE : 0);
  if (save.v4 !== undefined) flags |= SNJW_FLAG_HAS_V4;
  if (extractUnknownKeys(save, KNOWN_ROOT_KEYS) !== null) flags |= SNJW_FLAG_HAS_UNKNOWN_ROOT;

  const frame = new Uint8Array(SNJW_HEADER_BYTES + wireBody.length);
  const dv = new DataView(frame.buffer);
  frame[0] = SNJW_MAGIC[0];
  frame[1] = SNJW_MAGIC[1];
  frame[2] = SNJW_MAGIC[2];
  frame[3] = SNJW_MAGIC[3];
  dv.setUint16(4, SNJW_FORMAT_VERSION, true);
  dv.setUint16(6, flags, true);
  dv.setUint32(8, dictEpoch >>> 0, true);
  dv.setUint32(12, uncompressedBody.length >>> 0, true);
  dv.setUint32(16, crc32(wireBody), true);
  dv.setUint32(20, 0, true);
  frame.set(wireBody, SNJW_HEADER_BYTES);
  return frame;
}

export function encodeSnapshot(
  save: SaveSlot,
  opts: EncodeSnapshotOptions = {},
): EncodedSnapshotResult {
  const dict = opts.dict ?? getDefaultDictionary();
  const uncompressedBody = encodeSnapshotBody(save, dict);
  if (uncompressedBody.length > MAX_UNCOMPRESSED_BYTES) {
    throw new MalformedFrameError(
      'SNAPSHOT_TOO_LARGE',
      `Snapshot body ${uncompressedBody.length} exceeds ${MAX_UNCOMPRESSED_BYTES}`,
      400,
    );
  }
  const stateHashBytes = sha256First8(uncompressedBody);
  const stateHashHex = bytesToHex(stateHashBytes);

  const wantCompress = opts.compress ?? (hasSyncDeflateRuntime() && uncompressedBody.length >= 512);
  let wireBody = uncompressedBody;
  let compressed = false;
  if (wantCompress && hasSyncDeflateRuntime()) {
    const deflated = deflateRaw(uncompressedBody, opts.deflateLevel ?? 6);
    if (deflated.length < uncompressedBody.length) {
      wireBody = deflated;
      compressed = true;
    }
  }

  const frame = packSnapshotFrame(save, uncompressedBody, wireBody, compressed, dict.epoch);
  return { frame, uncompressedBody, stateHashBytes, stateHashHex, compressed };
}

export async function encodeSnapshotAsync(
  save: SaveSlot,
  opts: EncodeSnapshotOptions = {},
): Promise<EncodedSnapshotResult> {
  const dict = opts.dict ?? getDefaultDictionary();
  const uncompressedBody = encodeSnapshotBody(save, dict);
  if (uncompressedBody.length > MAX_UNCOMPRESSED_BYTES) {
    throw new MalformedFrameError(
      'SNAPSHOT_TOO_LARGE',
      `Snapshot body ${uncompressedBody.length} exceeds ${MAX_UNCOMPRESSED_BYTES}`,
      400,
    );
  }
  const stateHashBytes = sha256First8(uncompressedBody);
  const stateHashHex = bytesToHex(stateHashBytes);

  const wantCompress = opts.compress ?? uncompressedBody.length >= 512;
  let wireBody = uncompressedBody;
  let compressed = false;
  if (wantCompress) {
    const deflated = await deflateRawAsync(uncompressedBody, opts.deflateLevel ?? 6);
    if (deflated && deflated.length < uncompressedBody.length) {
      wireBody = deflated;
      compressed = true;
    }
  }

  const frame = packSnapshotFrame(save, uncompressedBody, wireBody, compressed, dict.epoch);
  return { frame, uncompressedBody, stateHashBytes, stateHashHex, compressed };
}

export interface DecodedSnapshotResult {
  save: SaveSlot;
  dictEpoch: number;
  flags: number;
  uncompressedLen: number;
  stateHashBytes: Uint8Array;
  stateHashHex: string;
}

interface ParsedSnjwHeader {
  dictEpoch: number;
  flags: number;
  uncompressedLen: number;
  wireBody: Uint8Array;
}

function inspectSnapshotFrameHeader(frame: Uint8Array): ParsedSnjwHeader {
  if (!(frame instanceof Uint8Array) || frame.length < SNJW_HEADER_BYTES) {
    throw new MalformedFrameError('TRUNCATED_HEADER', 'SNJW frame shorter than 24-byte header', 400);
  }
  if (
    frame[0] !== SNJW_MAGIC[0] ||
    frame[1] !== SNJW_MAGIC[1] ||
    frame[2] !== SNJW_MAGIC[2] ||
    frame[3] !== SNJW_MAGIC[3]
  ) {
    throw new MalformedFrameError('BAD_MAGIC', 'Invalid SNJW magic bytes', 400);
  }
  const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const formatVersion = dv.getUint16(4, true);
  if (formatVersion !== SNJW_FORMAT_VERSION) {
    throw new MalformedFrameError('UNSUPPORTED_VERSION', `Unsupported SNJW version ${formatVersion}`, 400);
  }
  const flags = dv.getUint16(6, true);
  if ((flags & ~SNJW_KNOWN_FLAGS_MASK) !== 0) {
    throw new MalformedFrameError('UNKNOWN_FLAGS', `Unknown SNJW flags 0x${flags.toString(16)}`, 400);
  }
  const dictEpoch = dv.getUint32(8, true);
  const uncompressedLen = dv.getUint32(12, true);
  if (uncompressedLen > MAX_UNCOMPRESSED_BYTES) {
    throw new MalformedFrameError(
      'UNCOMPRESSED_LIMIT_EXCEEDED',
      `SNJW uncompressedLen ${uncompressedLen} > ${MAX_UNCOMPRESSED_BYTES}`,
      400,
    );
  }
  const expectedCrc = dv.getUint32(16, true);
  const reserved = dv.getUint32(20, true);
  if (reserved !== 0) {
    throw new MalformedFrameError('BAD_RESERVED', `Non-zero SNJW reserved field ${reserved}`, 400);
  }

  const wireBody = frame.subarray(SNJW_HEADER_BYTES);
  const actualCrc = crc32(wireBody);
  if (actualCrc !== expectedCrc) {
    throw new MalformedFrameError(
      'CRC_MISMATCH',
      `SNJW CRC32 mismatch: expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`,
      400,
    );
  }
  return { dictEpoch, flags, uncompressedLen, wireBody };
}

function decodeSnjwBodyPayload(
  body: Uint8Array,
  header: ParsedSnjwHeader,
  dict: SaveDictionary,
): DecodedSnapshotResult {
  const stateHashBytes = sha256First8(body);
  let save: SaveSlot;
  if ((header.flags & SNJW_FLAG_JSON_BODY) === 0) {
    save = decodeSnapshotBody(body, dict);
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    } catch {
      throw new MalformedFrameError('INVALID_JSON_BODY', 'SNJW JSON body is not valid UTF-8 JSON', 400);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new MalformedFrameError('INVALID_JSON_BODY', 'SNJW JSON body must be an object', 400);
    }
    save = safeClone(parsed as SaveSlot);
  }
  return {
    save,
    dictEpoch: header.dictEpoch,
    flags: header.flags,
    uncompressedLen: header.uncompressedLen,
    stateHashBytes,
    stateHashHex: bytesToHex(stateHashBytes),
  };
}

export function decodeSnapshot(
  frame: Uint8Array,
  dict = getDefaultDictionary(),
): DecodedSnapshotResult {
  const header = inspectSnapshotFrameHeader(frame);
  let body: Uint8Array;
  if ((header.flags & SNJW_FLAG_DEFLATE) !== 0) {
    body = inflateRawBounded(header.wireBody, header.uncompressedLen, MAX_UNCOMPRESSED_BYTES);
  } else {
    if (header.wireBody.length !== header.uncompressedLen) {
      throw new MalformedFrameError(
        'LENGTH_MISMATCH',
        `Raw SNJW body length ${header.wireBody.length} != declared ${header.uncompressedLen}`,
        400,
      );
    }
    body = header.wireBody;
  }
  return decodeSnjwBodyPayload(body, header, dict);
}

export async function decodeSnapshotAsync(
  frame: Uint8Array,
  dict = getDefaultDictionary(),
): Promise<DecodedSnapshotResult> {
  const header = inspectSnapshotFrameHeader(frame);
  let body: Uint8Array;
  if ((header.flags & SNJW_FLAG_DEFLATE) !== 0) {
    body = await inflateRawBoundedAsync(header.wireBody, header.uncompressedLen, MAX_UNCOMPRESSED_BYTES);
  } else {
    if (header.wireBody.length !== header.uncompressedLen) {
      throw new MalformedFrameError(
        'LENGTH_MISMATCH',
        `Raw SNJW body length ${header.wireBody.length} != declared ${header.uncompressedLen}`,
        400,
      );
    }
    body = header.wireBody;
  }
  return decodeSnjwBodyPayload(body, header, dict);
}

export function encodeLoginCoreSnapshot(
  save: SaveSlot,
  opts: EncodeSnapshotOptions = {},
): { frame: Uint8Array; uncompressedLen: number; storageCount: number; storageHashHex: string } {
  const dict = opts.dict ?? getDefaultDictionary();
  const sw = new BinWriter(Math.max(64, save.storage.length * 40));
  sw.uvarint(save.storage.length);
  for (const p of save.storage) encodePet(sw, p, dict);
  const storageHashBytes = sha256First8(sw.finish());
  const storageHashHex = bytesToHex(storageHashBytes);

  const coreSave: SaveSlot = { ...save, storage: [] };
  const coreBody = encodeSnapshotBody(coreSave, dict);
  const fullCoreBody = new Uint8Array(12 + coreBody.length);
  const cdv = new DataView(fullCoreBody.buffer);
  cdv.setUint32(0, save.storage.length >>> 0, true);
  fullCoreBody.set(storageHashBytes, 4);
  fullCoreBody.set(coreBody, 12);

  const wantCompress = opts.compress ?? hasSyncDeflateRuntime();
  let wireBody: Uint8Array = fullCoreBody;
  let compressed = false;
  if (wantCompress && hasSyncDeflateRuntime()) {
    const deflated = deflateRaw(fullCoreBody, opts.deflateLevel ?? 6);
    if (deflated.length < fullCoreBody.length) {
      wireBody = deflated;
      compressed = true;
    }
  }

  const frame = packSnapshotFrame(
    save,
    fullCoreBody,
    wireBody,
    compressed,
    dict.epoch,
    SNJW_FLAG_CORE_ONLY,
  );
  return { frame, uncompressedLen: fullCoreBody.length, storageCount: save.storage.length, storageHashHex };
}

export function decodeLoginCoreSnapshot(
  frame: Uint8Array,
  dict = getDefaultDictionary(),
): { coreSave: SaveSlot; storageCount: number; storageHashHex: string } {
  const header = inspectSnapshotFrameHeader(frame);
  if ((header.flags & SNJW_FLAG_CORE_ONLY) === 0 || (header.flags & SNJW_FLAG_JSON_BODY) !== 0) {
    throw new MalformedFrameError('NOT_CORE_FRAME', 'Expected SNJW_FLAG_CORE_ONLY with CompactBin body', 400);
  }
  const body =
    (header.flags & SNJW_FLAG_DEFLATE) !== 0
      ? inflateRawBounded(header.wireBody, header.uncompressedLen, MAX_UNCOMPRESSED_BYTES)
      : header.wireBody;
  if (body.length < 12) {
    throw new MalformedFrameError('TRUNCATED_CORE_BODY', 'SNJW core body < 12 bytes', 400);
  }
  const bdv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const storageCount = bdv.getUint32(0, true);
  const storageHashHex = bytesToHex(body.subarray(4, 12));
  const coreSave = decodeSnapshotBody(body.subarray(12), dict);
  return { coreSave, storageCount, storageHashHex };
}

export function computeStateHashBytes(
  save: SaveSlot,
  dict = getDefaultDictionary(),
  petCache?: PetByteCache,
): Uint8Array {
  return sha256First8(encodeSnapshotBody(save, dict, petCache));
}

export function computeStateHashHex(
  save: SaveSlot,
  dict = getDefaultDictionary(),
  petCache?: PetByteCache,
): string {
  return bytesToHex(computeStateHashBytes(save, dict, petCache));
}

const textEncoder = new TextEncoder();

export function computeRoleFingerprintBytes(quwanId: string, createdAt: string): Uint8Array {
  return sha256First8(textEncoder.encode(`${quwanId}\0${createdAt}`));
}

export function computeRoleFingerprintHex(quwanId: string, createdAt: string): string {
  return bytesToHex(computeRoleFingerprintBytes(quwanId, createdAt));
}

// ==================== Domain Sanitization & Server-Owned Field Guards ====================

function pickCanonicalStarterLoc(
  party: readonly SpriteInstance[],
  storage: readonly SpriteInstance[],
  starterId?: string | null,
): { pool: 'party' | 'storage'; idx: number; uid: string } | null {
  const starterLocs: Array<{ pool: 'party' | 'storage'; idx: number; pet: SpriteInstance }> = [];
  for (let i = 0; i < party.length; i++) {
    const pet = party[i];
    if (pet?.isStarter) starterLocs.push({ pool: 'party', idx: i, pet });
  }
  for (let i = 0; i < storage.length; i++) {
    const pet = storage[i];
    if (pet?.isStarter) starterLocs.push({ pool: 'storage', idx: i, pet });
  }
  if (starterLocs.length === 0) return null;
  let keep = starterLocs[0]!;
  if (starterLocs.length > 1 && typeof starterId === 'string' && starterId.length > 0) {
    const starterBase = SPECIES[starterId]?.baseStageId ?? starterId;
    const matched = starterLocs.find(({ pet }) => {
      const baseId = SPECIES[pet.speciesId]?.baseStageId ?? pet.speciesId;
      return baseId === starterBase;
    });
    if (matched) keep = matched;
  }
  return { pool: keep.pool, idx: keep.idx, uid: keep.pet.uid };
}

/**
 * Returns the cloud starter pet UID if `stored` already holds an `isStarter === true` companion
 * that was completely removed from `candidate.party` + `candidate.storage` (e.g. a legacy client
 * releasing a deposited low-level starter). Normal save writes MUST reject this with 409.
 */
export function findDeletedStoredStarterUid(
  candidate: SaveSlot,
  stored: SaveSlot | null,
): string | null {
  if (!stored || !Array.isArray(stored.party) || !Array.isArray(stored.storage)) return null;
  const storedStarter = pickCanonicalStarterLoc(stored.party, stored.storage, stored.starterId);
  if (!storedStarter) return null;
  const stillPresent =
    (Array.isArray(candidate.party) && candidate.party.some((p) => p?.uid === storedStarter.uid)) ||
    (Array.isArray(candidate.storage) && candidate.storage.some((p) => p?.uid === storedStarter.uid));
  return stillPresent ? null : storedStarter.uid;
}

export function sanitizePetInvariants(save: SaveSlot): { save: SaveSlot; changed: boolean } {
  let changed = false;

  // Preserve a single unique starter (`isStarter: true`) across party + storage combined
  // using the exact same `starterId` base-stage priority as `sanitizeStarterFlags` so depositing
  // or evolving a starter never strips its permanent release protection.
  const keep = pickCanonicalStarterLoc(save.party, save.storage, save.starterId);

  const nextStorage = save.storage.map((pet, idx) => {
    let p = pet;
    if (p.isStarter && !(keep?.pool === 'storage' && keep.idx === idx)) {
      changed = true;
      const { isStarter: _drop, ...rest } = p;
      p = rest as SpriteInstance;
    }
    if (p.crownGrade >= 5 && !p.isShiny) {
      changed = true;
      p = { ...p, isShiny: true };
    }
    return p;
  });

  const nextParty = save.party.map((pet, idx) => {
    let p = pet;
    if (p.isStarter && !(keep?.pool === 'party' && keep.idx === idx)) {
      changed = true;
      const { isStarter: _drop, ...rest } = p;
      p = rest as SpriteInstance;
    }
    if (p.crownGrade >= 5 && !p.isShiny) {
      changed = true;
      p = { ...p, isShiny: true };
    }
    return p;
  });

  if (!changed) return { save, changed: false };
  return { save: { ...save, party: nextParty, storage: nextStorage }, changed: true };
}

/**
 * Server-owned authoritative field guard:
 * Prevents client PUT/PATCH from tampering with or wiping server-authoritative fields:
 * - `flags.windchimeFestival`
 * - `v4.rift.claimedMask`
 * - `v4.qol.camp.lastClaimAt`
 */
export function enforceServerOwnedFields(
  candidate: SaveSlot,
  stored: SaveSlot | null,
): { save: SaveSlot; restored: boolean; overrides: AuthoritativeOverrides } {
  let next = candidate;
  let restored = false;
  const overrides: AuthoritativeOverrides = {};

  const storedFest = stored?.flags?.[FESTIVAL_FLAG];
  const candFest = next.flags?.[FESTIVAL_FLAG];
  if (candFest !== storedFest) {
    const flags = { ...next.flags };
    if (storedFest === undefined) {
      delete flags[FESTIVAL_FLAG];
      overrides.windchimeFestival = null;
    } else {
      flags[FESTIVAL_FLAG] = storedFest;
      overrides.windchimeFestival = storedFest;
    }
    next = { ...next, flags };
    restored = true;
  }

  // Server-authoritative starter identity guard:
  // If the stored cloud save already has an `isStarter: true` pet (in party OR storage) and that
  // exact UID still exists in the candidate save, never allow a stale/legacy client PUT/PATCH to
  // strip its `isStarter` flag or reassign `isStarter` to another pet.
  if (stored && Array.isArray(stored.party) && Array.isArray(stored.storage)) {
    const storedStarter = pickCanonicalStarterLoc(stored.party, stored.storage, stored.starterId);
    if (storedStarter && Array.isArray(next.party) && Array.isArray(next.storage)) {
      const targetUid = storedStarter.uid;
      const existsInCandidate =
        next.party.some((p) => p?.uid === targetUid) ||
        next.storage.some((p) => p?.uid === targetUid);
      if (existsInCandidate) {
        const needsStarterRestore =
          next.party.some((p) => (p?.uid === targetUid ? !p.isStarter : Boolean(p?.isStarter))) ||
          next.storage.some((p) => (p?.uid === targetUid ? !p.isStarter : Boolean(p?.isStarter)));
        if (needsStarterRestore) {
          const fixList = (list: SpriteInstance[]) =>
            list.map((p) => {
              if (!p) return p;
              if (p.uid === targetUid) {
                return p.isStarter ? p : { ...p, isStarter: true };
              }
              if (p.isStarter) {
                const { isStarter: _drop, ...rest } = p;
                return rest as SpriteInstance;
              }
              return p;
            });
          next = {
            ...next,
            party: fixList(next.party),
            storage: fixList(next.storage),
          };
          overrides.starterUid = targetUid;
          restored = true;
        }
      }
    }
  }

  if (isPlainObject(next.v4)) {
    const storedMask = stored?.v4?.rift?.claimedMask ?? 0;
    const storedCampTs = stored?.v4?.qol?.camp?.lastClaimAt ?? 0;
    let v4Changed = false;
    let nextV4 = next.v4 as V4SaveExtension;

    // Keep the optional subtree in the existing SNJW/SNJD extras channel.
    // Only a versioned island action may change counters, including across older clients.
    if (!canonicalEquals(nextV4.island, stored?.v4?.island)) {
      nextV4 = { ...nextV4 };
      if (stored?.v4?.island) nextV4.island = { ...stored.v4.island };
      else delete nextV4.island;
      overrides.island = nextV4.island ?? null;
      v4Changed = true;
    }

    if (!isPlainObject(nextV4.rift)) {
      if (isPlainObject(stored?.v4?.rift)) {
        const restoredRift = safeClone(stored!.v4!.rift);
        nextV4 = { ...nextV4, rift: restoredRift };
        overrides.v4Rift = safeClone(restoredRift);
        overrides.v4RiftClaimedMask = storedMask;
        v4Changed = true;
      } else if (storedMask !== 0) {
        const restoredRift = { seasonId: '', bossId: '', dmg: 0, hits: 0, claimedMask: storedMask };
        nextV4 = { ...nextV4, rift: restoredRift };
        overrides.v4Rift = safeClone(restoredRift);
        overrides.v4RiftClaimedMask = storedMask;
        v4Changed = true;
      }
    } else {
      const storedRift = isPlainObject(stored?.v4?.rift) ? stored!.v4!.rift : null;
      const curRift = nextV4.rift;
      const missingRiftField =
        storedRift !== null &&
        (curRift.seasonId === undefined ||
          curRift.bossId === undefined ||
          curRift.dmg === undefined ||
          curRift.hits === undefined ||
          curRift.claimedMask === undefined);
      if (missingRiftField) {
        const mergedRift: V4SaveExtension['rift'] = {
          ...curRift,
          seasonId: curRift.seasonId === undefined ? storedRift.seasonId : curRift.seasonId,
          bossId: curRift.bossId === undefined ? storedRift.bossId : curRift.bossId,
          dmg: curRift.dmg === undefined ? storedRift.dmg : curRift.dmg,
          hits: curRift.hits === undefined ? storedRift.hits : curRift.hits,
          claimedMask: storedMask,
        };
        nextV4 = { ...nextV4, rift: mergedRift };
        overrides.v4Rift = safeClone(mergedRift);
        overrides.v4RiftClaimedMask = storedMask;
        v4Changed = true;
      } else if (curRift.claimedMask !== storedMask) {
        nextV4 = { ...nextV4, rift: { ...curRift, claimedMask: storedMask } };
        overrides.v4RiftClaimedMask = storedMask;
        v4Changed = true;
      }
    }

    if (!isPlainObject(nextV4.qol)) {
      if (isPlainObject(stored?.v4?.qol)) {
        const restoredQol = safeClone(stored!.v4!.qol);
        nextV4 = { ...nextV4, qol: restoredQol };
        overrides.v4Qol = safeClone(restoredQol);
        overrides.v4QolCampLastClaimAt = storedCampTs;
        v4Changed = true;
      } else if (storedCampTs !== 0) {
        const restoredQol = {
          speed: 1 as const,
          autoSkill: false,
          camp: { lastClaimAt: storedCampTs, petUids: [] as string[], lv: 0 },
        };
        nextV4 = { ...nextV4, qol: restoredQol };
        overrides.v4Qol = safeClone(restoredQol);
        overrides.v4QolCampLastClaimAt = storedCampTs;
        v4Changed = true;
      }
    } else if (!isPlainObject(nextV4.qol.camp)) {
      if (isPlainObject(stored?.v4?.qol?.camp)) {
        const restoredCamp = safeClone(stored!.v4!.qol!.camp);
        nextV4 = {
          ...nextV4,
          qol: { ...nextV4.qol, camp: restoredCamp },
        };
        overrides.v4QolCamp = safeClone(restoredCamp);
        overrides.v4QolCampLastClaimAt = storedCampTs;
        v4Changed = true;
      } else if (storedCampTs !== 0) {
        const restoredCamp = { lastClaimAt: storedCampTs, petUids: [] as string[], lv: 0 };
        nextV4 = {
          ...nextV4,
          qol: { ...nextV4.qol, camp: restoredCamp },
        };
        overrides.v4QolCamp = safeClone(restoredCamp);
        overrides.v4QolCampLastClaimAt = storedCampTs;
        v4Changed = true;
      }
    } else {
      const storedCamp = isPlainObject(stored?.v4?.qol?.camp) ? stored!.v4!.qol!.camp : null;
      const curCamp = nextV4.qol.camp;
      const missingCampField =
        storedCamp !== null &&
        (curCamp.lastClaimAt === undefined ||
          curCamp.petUids === undefined ||
          curCamp.lv === undefined);
      if (missingCampField) {
        const mergedCamp: V4SaveExtension['qol']['camp'] = {
          ...curCamp,
          lastClaimAt: storedCampTs,
          petUids: curCamp.petUids === undefined ? safeClone(storedCamp.petUids) : curCamp.petUids,
          lv: curCamp.lv === undefined ? storedCamp.lv : curCamp.lv,
        };
        nextV4 = {
          ...nextV4,
          qol: { ...nextV4.qol, camp: mergedCamp },
        };
        overrides.v4QolCamp = safeClone(mergedCamp);
        overrides.v4QolCampLastClaimAt = storedCampTs;
        v4Changed = true;
      } else if (curCamp.lastClaimAt !== storedCampTs) {
        nextV4 = {
          ...nextV4,
          qol: { ...nextV4.qol, camp: { ...curCamp, lastClaimAt: storedCampTs } },
        };
        overrides.v4QolCampLastClaimAt = storedCampTs;
        v4Changed = true;
      }
    }

    if (v4Changed) {
      next = { ...next, v4: nextV4 };
      restored = true;
    }
  } else if (stored?.v4) {
    const restoredV4 = safeClone(stored.v4);
    next = { ...next, v4: restoredV4 };
    overrides.v4 = safeClone(restoredV4);
    overrides.v4RiftClaimedMask = stored.v4.rift?.claimedMask ?? 0;
    overrides.v4QolCampLastClaimAt = stored.v4.qol?.camp?.lastClaimAt ?? 0;
    restored = true;
  }

  return { save: next, restored, overrides };
}

/** Apply server-returned authoritative overrides onto client's in-memory save. */
export function applyAuthoritativeOverrides(
  save: SaveSlot,
  overrides: AuthoritativeOverrides | undefined,
): SaveSlot {
  if (!overrides) return save;
  let next = save;
  if ('windchimeFestival' in overrides) {
    const flags = { ...next.flags };
    if (overrides.windchimeFestival === null || overrides.windchimeFestival === undefined) {
      delete flags[FESTIVAL_FLAG];
    } else {
      flags[FESTIVAL_FLAG] = overrides.windchimeFestival;
    }
    next = { ...next, flags };
  }

  if (typeof overrides.starterUid === 'string' && overrides.starterUid.length > 0) {
    const targetUid = overrides.starterUid;
    const hasTarget =
      next.party.some((p) => p?.uid === targetUid) ||
      next.storage.some((p) => p?.uid === targetUid);
    if (hasTarget) {
      const fixList = (list: SpriteInstance[]) =>
        list.map((p) => {
          if (!p) return p;
          if (p.uid === targetUid) return p.isStarter ? p : { ...p, isStarter: true };
          if (p.isStarter) {
            const { isStarter: _drop, ...rest } = p;
            return rest as SpriteInstance;
          }
          return p;
        });
      next = { ...next, party: fixList(next.party), storage: fixList(next.storage) };
    }
  }

  if (next.v4 && overrides.island !== undefined) {
    const v4 = { ...next.v4 };
    if (overrides.island) v4.island = { ...overrides.island };
    else delete v4.island;
    next = { ...next, v4 };
  }
  if (isPlainObject(overrides.v4) && !isPlainObject(next.v4)) {
    next = { ...next, v4: safeClone(overrides.v4) };
  }

  if (
    isPlainObject(next.v4) &&
    (isPlainObject(overrides.v4) ||
      isPlainObject(overrides.v4Rift) ||
      isPlainObject(overrides.v4Qol) ||
      isPlainObject(overrides.v4QolCamp) ||
      overrides.v4RiftClaimedMask !== undefined ||
      overrides.v4QolCampLastClaimAt !== undefined)
  ) {
    let nextV4 = next.v4 as V4SaveExtension;
    const restoredRift = isPlainObject(overrides.v4Rift)
      ? overrides.v4Rift
      : isPlainObject(overrides.v4) && isPlainObject(overrides.v4.rift)
        ? overrides.v4.rift
        : null;
    if (restoredRift) {
      if (!isPlainObject(nextV4.rift)) {
        nextV4 = { ...nextV4, rift: safeClone(restoredRift) };
      } else {
        const curRift = nextV4.rift;
        const baseRift = safeClone(restoredRift);
        const mergedMask = overrides.v4RiftClaimedMask ?? baseRift.claimedMask;
        nextV4 = {
          ...nextV4,
          rift: {
            ...baseRift,
            ...curRift,
            seasonId: curRift.seasonId === undefined ? baseRift.seasonId : curRift.seasonId,
            bossId: curRift.bossId === undefined ? baseRift.bossId : curRift.bossId,
            dmg: curRift.dmg === undefined ? baseRift.dmg : curRift.dmg,
            hits: curRift.hits === undefined ? baseRift.hits : curRift.hits,
            claimedMask: mergedMask,
          },
        };
      }
    } else if (overrides.v4RiftClaimedMask !== undefined && isPlainObject(nextV4.rift)) {
      nextV4 = { ...nextV4, rift: { ...nextV4.rift, claimedMask: overrides.v4RiftClaimedMask } };
    }

    const restoredQol = isPlainObject(overrides.v4Qol)
      ? overrides.v4Qol
      : isPlainObject(overrides.v4) && isPlainObject(overrides.v4.qol)
        ? overrides.v4.qol
        : null;
    const restoredCamp = isPlainObject(overrides.v4QolCamp)
      ? overrides.v4QolCamp
      : restoredQol && isPlainObject(restoredQol.camp)
        ? restoredQol.camp
        : null;

    if (restoredQol && !isPlainObject(nextV4.qol)) {
      nextV4 = { ...nextV4, qol: safeClone(restoredQol) };
    } else if (isPlainObject(nextV4.qol)) {
      if (restoredCamp) {
        if (!isPlainObject(nextV4.qol.camp)) {
          nextV4 = { ...nextV4, qol: { ...nextV4.qol, camp: safeClone(restoredCamp) } };
        } else {
          const curCamp = nextV4.qol.camp;
          const baseCamp = safeClone(restoredCamp);
          const mergedTs = overrides.v4QolCampLastClaimAt ?? baseCamp.lastClaimAt;
          nextV4 = {
            ...nextV4,
            qol: {
              ...nextV4.qol,
              camp: {
                ...baseCamp,
                ...curCamp,
                lastClaimAt: mergedTs,
                petUids: curCamp.petUids === undefined ? baseCamp.petUids : curCamp.petUids,
                lv: curCamp.lv === undefined ? baseCamp.lv : curCamp.lv,
              },
            },
          };
        }
      } else if (overrides.v4QolCampLastClaimAt !== undefined && isPlainObject(nextV4.qol.camp)) {
        nextV4 = {
          ...nextV4,
          qol: {
            ...nextV4.qol,
            camp: { ...nextV4.qol.camp, lastClaimAt: overrides.v4QolCampLastClaimAt },
          },
        };
      }
    }

    next = { ...next, v4: nextV4 };
  }
  return next;
}

/** Lossless legacy JSON hydrator preserving all unknown keys. */
export function hydrateLegacySave(
  raw: Partial<SaveSlot>,
  todayDateKey = new Date().toISOString().slice(0, 10),
): SaveSlot {
  const offset = Math.max(0, Math.floor(raw.v3?.simDayOffset ?? 0));
  const baseDate = new Date(`${todayDateKey}T00:00:00.000Z`);
  if (offset > 0) baseDate.setUTCDate(baseDate.getUTCDate() + offset);
  const vDay = baseDate.toISOString().slice(0, 10);
  const monthKey = vDay.slice(0, 7);
  const weekKey = `${vDay.slice(0, 4)}-W01`;

  const makeHunt = (h?: Partial<HuntModuleState>): HuntModuleState => ({
    tier: h?.tier ?? 1,
    round: h?.round ?? 1,
    todayTries: h?.todayTries ?? 0,
    lastDay: h?.lastDay ?? vDay,
    tempBox: Array.isArray(h?.tempBox) ? h.tempBox : [],
    totalExp: h?.totalExp ?? 0,
    chefPityReady: Boolean(h?.chefPityReady),
    ...(h
      ? (extractUnknownKeys(
          h,
          new Set(['tier', 'round', 'todayTries', 'lastDay', 'tempBox', 'totalExp', 'chefPityReady']),
        ) ?? {})
      : {}),
  });

  const rawV3 = raw.v3;
  const v3: V3SaveExtension = {
    ...(rawV3 ?? {}),
    simDayOffset: offset,
    shells: Math.max(0, Math.floor(rawV3?.shells ?? 0)),
    evPool: Math.max(0, Math.floor(rawV3?.evPool ?? 0)),
    releasedCount: Math.max(0, Math.floor(rawV3?.releasedCount ?? 0)),
    hunts: {
      charm: makeHunt(rawV3?.hunts?.charm),
      pick: makeHunt(rawV3?.hunts?.pick),
      train: makeHunt(rawV3?.hunts?.train),
      feast: makeHunt(rawV3?.hunts?.feast),
    },
    summonCircle: {
      level: 1,
      exp: 0,
      lastSummonDay: '',
      todayOffer: null,
      totalContracted: 0,
      ...(rawV3?.summonCircle ?? {}),
    },
    hotSpring: {
      lastSoakDay: '',
      monthlyRemaining: 30,
      monthKey,
      totalSoaks: 0,
      speedMode: 'fast30s',
      monkeyCaughtToday: 0,
      ...(rawV3?.hotSpring ?? {}),
    },
    farmPlots:
      Array.isArray(rawV3?.farmPlots) && rawV3.farmPlots.length >= 6
        ? rawV3.farmPlots
        : [0, 1, 2, 3, 4, 5].map((plotId) => ({ plotId, cropId: null, plantedAt: 0, readyAt: 0 })),
    constellation: {
      signIndex: 0,
      lastDay: vDay,
      todayFreeLeft: 3,
      ...(rawV3?.constellation ?? {}),
      litStars: Array.isArray(rawV3?.constellation?.litStars) ? rawV3.constellation.litStars : [],
    },
    quwanTimes: {
      weekKey,
      teasedP1: false,
      claimedP2: false,
      featuredSpeciesId: 'huoxintu',
      issueNo: 1,
      ...(rawV3?.quwanTimes ?? {}),
    },
    dreamSpace: {
      lastDay: vDay,
      triesLeft: 3,
      featuredSpeciesId: 'shuiyuehu',
      ...(rawV3?.dreamSpace ?? {}),
    },
    legendPity: { ...(rawV3?.legendPity ?? {}) },
    weatherHall: {
      wins: 0,
      featuredIndex: 0,
      currentWeather: 'sunny',
      ...(rawV3?.weatherHall ?? {}),
      claimedMilestones: Array.isArray(rawV3?.weatherHall?.claimedMilestones)
        ? rawV3.weatherHall.claimedMilestones
        : [],
    },
    flipCard: {
      lastDay: vDay,
      todayLeft: 3,
      totalLeft: 30,
      earnedExp: 0,
      ...(rawV3?.flipCard ?? {}),
      flipped: Array.isArray(rawV3?.flipCard?.flipped) ? rawV3.flipCard.flipped : [],
      revealedValues: Array.isArray(rawV3?.flipCard?.revealedValues) ? rawV3.flipCard.revealedValues : [],
    },
    dailyActivity: {
      day: vDay,
      score: 0,
      ...(rawV3?.dailyActivity ?? {}),
      completedIds: Array.isArray(rawV3?.dailyActivity?.completedIds) ? rawV3.dailyActivity.completedIds : [],
      claimedChests: Array.isArray(rawV3?.dailyActivity?.claimedChests) ? rawV3.dailyActivity.claimedChests : [],
    },
    honorVip: {
      level: 0,
      points: 0,
      lastSignDay: '',
      totalSignDays: 0,
      weeklyGuaranteedCatchLeft: 5,
      weekKey,
      ...(rawV3?.honorVip ?? {}),
    },
    mailbox: Array.isArray(rawV3?.mailbox) ? rawV3.mailbox : [],
    gymRanks: { ...(rawV3?.gymRanks ?? {}) },
    calendarMode: rawV3?.calendarMode ?? 'quwan',
    dragonOrbClaimedCount: Math.max(0, Math.floor(rawV3?.dragonOrbClaimedCount ?? 0)),
  };

  const rawDaily = raw.daily;
  const daily: SaveSlot['daily'] = {
    ...(rawDaily ?? {}),
    dateKey: typeof rawDaily?.dateKey === 'string' && rawDaily.dateKey.trim() ? rawDaily.dateKey : vDay,
    signedIn: Boolean(rawDaily?.signedIn),
    thermometerClaimed: Boolean(rawDaily?.thermometerClaimed),
    constellationStars: Number.isFinite(rawDaily?.constellationStars)
      ? Math.max(0, Math.floor(rawDaily!.constellationStars))
      : 0,
    illusionLeft: Number.isFinite(rawDaily?.illusionLeft)
      ? Math.max(0, Math.floor(rawDaily!.illusionLeft))
      : 3,
    ivAttemptsLeft: Number.isFinite(rawDaily?.ivAttemptsLeft)
      ? Math.max(0, Math.floor(rawDaily!.ivAttemptsLeft))
      : 5,
    natureAttemptsLeft: Number.isFinite(rawDaily?.natureAttemptsLeft)
      ? Math.max(0, Math.floor(rawDaily!.natureAttemptsLeft))
      : 5,
    guaranteedCatchesLeft: Number.isFinite(rawDaily?.guaranteedCatchesLeft)
      ? Math.max(0, Math.floor(rawDaily!.guaranteedCatchesLeft))
      : 5,
    quizAnsweredIds: Array.isArray(rawDaily?.quizAnsweredIds) ? rawDaily.quizAnsweredIds : [],
  };

  const rawStats = raw.stats;
  const stats: SaveSlot['stats'] = {
    ...(rawStats ?? {}),
    battlesWon: Number.isFinite(rawStats?.battlesWon) ? Math.max(0, Math.floor(rawStats!.battlesWon)) : 0,
    wildCaught: Number.isFinite(rawStats?.wildCaught) ? Math.max(0, Math.floor(rawStats!.wildCaught)) : 0,
    bossesDefeated: Array.isArray(rawStats?.bossesDefeated) ? rawStats.bossesDefeated : [],
    towerBestFloor: Number.isFinite(rawStats?.towerBestFloor)
      ? Math.max(0, Math.floor(rawStats!.towerBestFloor))
      : 0,
    tianjiCleared: Number.isFinite(rawStats?.tianjiCleared)
      ? Math.max(0, Math.floor(rawStats!.tianjiCleared))
      : 0,
    kingWarTitles: Number.isFinite(rawStats?.kingWarTitles)
      ? Math.max(0, Math.floor(rawStats!.kingWarTitles))
      : 0,
    hotSpringTicks: Number.isFinite(rawStats?.hotSpringTicks)
      ? Math.max(0, Math.floor(rawStats!.hotSpringTicks))
      : 0,
    evWheelSpins: Number.isFinite(rawStats?.evWheelSpins)
      ? Math.max(0, Math.floor(rawStats!.evWheelSpins))
      : 0,
    megaEvolutions: Number.isFinite(rawStats?.megaEvolutions)
      ? Math.max(0, Math.floor(rawStats!.megaEvolutions))
      : 0,
  };

  const hydrated: SaveSlot = {
    ...(raw as SaveSlot),
    version: raw.version ?? 1,
    slotIndex: (raw.slotIndex ?? 0) as SlotIndex,
    quwanId: raw.quwanId ?? '10000001',
    playerName: raw.playerName ?? '小精灵师',
    gender: raw.gender === 'F' ? 'F' : 'M',
    serverName: raw.serverName ?? '0001 源深镇',
    createdAt: raw.createdAt ?? new Date().toISOString(),
    updatedAt: raw.updatedAt ?? new Date().toISOString(),
    playSeconds: Number.isFinite(raw.playSeconds) ? raw.playSeconds! : 0,
    mapId: (raw.mapId ?? 'home') as MapId,
    pos: raw.pos ?? { x: 470, y: 390 },
    stamina: typeof raw.stamina === 'number' && Number.isFinite(raw.stamina) ? Math.max(0, raw.stamina) : 100,
    maxStamina:
      typeof raw.maxStamina === 'number' && Number.isFinite(raw.maxStamina) && raw.maxStamina > 0
        ? raw.maxStamina
        : 100,
    pearls: Number.isFinite(raw.pearls) ? raw.pearls! : 0,
    stamps: Number.isFinite(raw.stamps) ? raw.stamps! : 0,
    honor: Number.isFinite(raw.honor) ? raw.honor! : 0,
    reputation: Number.isFinite(raw.reputation) ? raw.reputation! : 0,
    party: Array.isArray(raw.party) ? raw.party : [],
    storage: Array.isArray(raw.storage) ? raw.storage : [],
    followUid: raw.followUid ?? raw.party?.[0]?.uid ?? '',
    starterId: (raw.starterId ?? 'huoxintu') as SaveSlot['starterId'],
    seenSpecies: Array.isArray(raw.seenSpecies) ? raw.seenSpecies : [],
    caughtSpecies: Array.isArray(raw.caughtSpecies) ? raw.caughtSpecies : [],
    items: raw.items && typeof raw.items === 'object' ? raw.items : {},
    charmInventory: Array.isArray(raw.charmInventory) ? raw.charmInventory : [],
    ownedCostumes:
      Array.isArray(raw.ownedCostumes) && raw.ownedCostumes.length > 0
        ? raw.ownedCostumes
        : ['starter_cap'],
    equippedCostumeId: raw.equippedCostumeId ?? 'starter_cap',
    badges: Array.isArray(raw.badges) ? raw.badges : [],
    questIndex: Number.isFinite(raw.questIndex) ? raw.questIndex! : 0,
    completedQuests: Array.isArray(raw.completedQuests) ? raw.completedQuests : [],
    flags: raw.flags && typeof raw.flags === 'object' ? raw.flags : {},
    foundEasterEggs: Array.isArray(raw.foundEasterEggs) ? raw.foundEasterEggs : [],
    eggs: Array.isArray(raw.eggs) ? raw.eggs : [],
    daily,
    stats,
    v3,
  };

  return sanitizePetInvariants(hydrated).save;
}
