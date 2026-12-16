/**
 * Bi-directional static & extensible ID dictionary (`SaveDictionary`) for `SNJW`/`SNJD` v2.
 *
 * Guarantees:
 * - Single 256-byte dense bitmap domain (`bitIndex = numId - 1` for `numId` 1..2048):
 *   - `1..1000`: Original 488 dex + post-488 species (`#522 zhugeliang`, `#523 simayi`, etc.)
 *   - `1001..2048`: 1000 cross-domain species (`#1001..#2000` + headroom)
 * - `dictId = 0` ALWAYS means "inline UTF-8 string follows" -> 100% lossless
 *   preservation of unknown or historical string IDs.
 */

import { buildEpoch1DictionaryData, type DictionaryDataJson } from './dictionaryData.ts';
import {
  BinReader,
  BinWriter,
  MAX_BITMAP_BYTES,
  MAX_CONTAINER_ITEMS,
  MalformedFrameError,
  compareKeys,
} from './wire.ts';

export type { DictionaryDataJson };

/** Symmetric byte cap for inline unknown species/dex overflow string IDs (encode & decode). */
export const MAX_OVERFLOW_ID_BYTES = 128;
/** Default symmetric byte cap for inline unknown dictionary strings (encode & decode). */
export const MAX_DICT_INLINE_STR_BYTES = 256;

class BiTable {
  private readonly strToId = new Map<string, number>();
  private readonly idToStr: string[] = ['']; // index 0 reserved for inline UTF-8 fallback
  private readonly maxStrBytes: number;

  constructor(entries: readonly string[], maxStrBytes = MAX_DICT_INLINE_STR_BYTES) {
    this.maxStrBytes = maxStrBytes;
    for (const s of entries) {
      if (!this.strToId.has(s)) {
        const id = this.idToStr.length;
        this.idToStr.push(s);
        this.strToId.set(s, id);
      }
    }
  }

  encode(w: BinWriter, val: string, maxStrBytes = this.maxStrBytes): void {
    const id = this.strToId.get(val);
    if (id !== undefined) {
      w.uvarint(id);
    } else {
      w.uvarint(0);
      w.str(val, maxStrBytes);
    }
  }

  decode(r: BinReader, maxStrBytes = this.maxStrBytes): string {
    const id = r.uvarint(65535);
    if (id === 0) {
      return r.str(maxStrBytes);
    }
    const found = this.idToStr[id];
    if (found === undefined) {
      throw new MalformedFrameError('UNKNOWN_DICT_ID', `Dictionary ID ${id} out of range`, 400);
    }
    return found;
  }

  has(val: string): boolean {
    return this.strToId.has(val);
  }

  get size(): number {
    return this.idToStr.length - 1;
  }
}

export class SaveDictionary {
  readonly epoch: number;
  readonly dexBitmapBits: number;

  private readonly speciesStrToNum = new Map<string, number>();
  private readonly speciesNumToStr = new Map<number, string>();

  readonly skills: BiTable;
  readonly items: BiTable;
  readonly charms: BiTable;
  readonly costumes: BiTable;
  readonly natures: BiTable;
  readonly maps: BiTable;
  readonly huntKinds: BiTable;
  readonly crops: BiTable;
  readonly weathers: BiTable;
  readonly gymRanks: BiTable;
  readonly domains: BiTable;
  readonly caughtMaps: BiTable;

  constructor(data: DictionaryDataJson) {
    this.epoch = data.dictEpoch;
    this.dexBitmapBits = data.dexBitmapBits;

    for (const [k, slug] of Object.entries(data.speciesByNum)) {
      const numId = Number(k);
      if (
        Number.isInteger(numId) &&
        numId >= 1 &&
        numId <= this.dexBitmapBits &&
        typeof slug === 'string' &&
        slug
      ) {
        this.speciesNumToStr.set(numId, slug);
        this.speciesStrToNum.set(slug, numId);
      }
    }

    this.skills = new BiTable(data.skills, 128);
    this.items = new BiTable(data.items, 128);
    this.charms = new BiTable(data.charms, 128);
    this.costumes = new BiTable(data.costumes, 128);
    this.natures = new BiTable(data.natures, 64);
    this.maps = new BiTable(data.maps, 64);
    this.huntKinds = new BiTable(data.huntKinds, 32);
    this.crops = new BiTable(data.crops, 64);
    this.weathers = new BiTable(data.weathers, 32);
    this.gymRanks = new BiTable(data.gymRanks, 16);
    this.domains = new BiTable(data.domains, 32);
    this.caughtMaps = new BiTable(data.caughtMaps ?? [], 128);
  }

  registerSpecies(numId: number, speciesId: string): void {
    if (!Number.isInteger(numId) || numId < 1 || numId > this.dexBitmapBits) {
      throw new RangeError(`numId ${numId} outside bitmap range 1..${this.dexBitmapBits}`);
    }
    const prev = this.speciesNumToStr.get(numId);
    if (prev) this.speciesStrToNum.delete(prev);
    this.speciesNumToStr.set(numId, speciesId);
    this.speciesStrToNum.set(speciesId, numId);
  }

  speciesToNumId(speciesId: string): number | undefined {
    return this.speciesStrToNum.get(speciesId);
  }

  numIdToSpecies(numId: number): string | undefined {
    return this.speciesNumToStr.get(numId);
  }

  encodeSpecies(w: BinWriter, speciesId: string): void {
    const numId = this.speciesStrToNum.get(speciesId);
    if (numId !== undefined) {
      w.uvarint(numId);
    } else {
      w.uvarint(0);
      w.str(speciesId, MAX_OVERFLOW_ID_BYTES);
    }
  }

  decodeSpecies(r: BinReader): string {
    const numId = r.uvarint(65535);
    if (numId === 0) {
      return r.str(MAX_OVERFLOW_ID_BYTES);
    }
    const found = this.speciesNumToStr.get(numId);
    if (found === undefined) {
      throw new MalformedFrameError('UNKNOWN_SPECIES_ID', `Unknown species numeric ID ${numId}`, 400);
    }
    return found;
  }

  /**
   * Encode `seenSpecies` / `caughtSpecies` as:
   * - Trailing-zero-trimmed 2048-bit bitmap (<= 256 bytes)
   * - Deduplicated, sorted UTF-8 overflow table for any unmapped/historical string IDs
   */
  encodeDexBitmap(w: BinWriter, speciesIds: readonly string[]): void {
    const maxBytes = Math.ceil(this.dexBitmapBits / 8);
    const bits = new Uint8Array(maxBytes);
    let highestByte = -1;
    const overflowSet = new Set<string>();

    for (let i = 0; i < speciesIds.length; i++) {
      const id = speciesIds[i]!;
      const numId = this.speciesStrToNum.get(id);
      if (numId !== undefined && numId >= 1 && numId <= this.dexBitmapBits) {
        const bitIdx = numId - 1;
        const byteIdx = bitIdx >> 3;
        bits[byteIdx] = (bits[byteIdx] ?? 0) | (1 << (bitIdx & 7));
        if (byteIdx > highestByte) highestByte = byteIdx;
      } else {
        overflowSet.add(id);
      }
    }

    const bitmapLen = highestByte + 1;
    w.uvarint(bitmapLen);
    if (bitmapLen > 0) {
      w.rawBytes(bits.subarray(0, bitmapLen));
    }

    const overflow = Array.from(overflowSet).sort(compareKeys);
    w.uvarint(overflow.length, MAX_CONTAINER_ITEMS);
    for (const s of overflow) {
      w.str(s, MAX_OVERFLOW_ID_BYTES);
    }
  }

  decodeDexBitmap(r: BinReader): string[] {
    const maxAllowedBytes = Math.min(MAX_BITMAP_BYTES, Math.ceil(this.dexBitmapBits / 8));
    const bitmapLen = r.uvarint(maxAllowedBytes);
    const bitmap = bitmapLen > 0 ? r.rawBytes(bitmapLen) : new Uint8Array(0);
    const out: string[] = [];

    for (let byteIdx = 0; byteIdx < bitmap.length; byteIdx++) {
      const b = bitmap[byteIdx]!;
      if (b === 0) continue;
      for (let bit = 0; bit < 8; bit++) {
        if ((b & (1 << bit)) !== 0) {
          const numId = byteIdx * 8 + bit + 1;
          const speciesId = this.speciesNumToStr.get(numId);
          if (speciesId === undefined) {
            throw new MalformedFrameError(
              'UNMAPPED_DEX_BIT',
              `Bitmap bit for numId ${numId} has no dictionary mapping`,
              400,
            );
          }
          out.push(speciesId);
        }
      }
    }

    const overflowLen = r.uvarint(MAX_CONTAINER_ITEMS);
    for (let i = 0; i < overflowLen; i++) {
      out.push(r.str(MAX_OVERFLOW_ID_BYTES));
    }
    return out;
  }

  /** Canonical deduplicated representation matching bitmap + sorted overflow. */
  canonicalizeDexList(speciesIds: readonly string[]): string[] {
    const inBitmap: number[] = [];
    const seenNum = new Set<number>();
    const overflowSet = new Set<string>();
    for (const id of speciesIds) {
      const numId = this.speciesStrToNum.get(id);
      if (numId !== undefined && numId >= 1 && numId <= this.dexBitmapBits) {
        if (!seenNum.has(numId)) {
          seenNum.add(numId);
          inBitmap.push(numId);
        }
      } else {
        overflowSet.add(id);
      }
    }
    inBitmap.sort((a, b) => a - b);
    const out = inBitmap.map((n) => this.speciesNumToStr.get(n)!);
    const overflow = Array.from(overflowSet).sort(compareKeys);
    for (const s of overflow) out.push(s);
    return out;
  }
}

let cachedDefaultDict: SaveDictionary | null = null;

export function getDefaultDictionary(): SaveDictionary {
  if (!cachedDefaultDict) {
    cachedDefaultDict = new SaveDictionary(buildEpoch1DictionaryData());
  }
  return cachedDefaultDict;
}
