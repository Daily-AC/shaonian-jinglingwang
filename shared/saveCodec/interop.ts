/**
 * CanonicalJSON Day-1 Cross-Language Interop (`flags bit3 = 0x08`) for `SNJW`/`SNJD` v2.
 * Isomorphic (zero Node `Buffer` dependency).
 */

import type { SaveSlot } from '../../src/data/types.ts';
import {
  SNJW_FLAG_DEFLATE,
  SNJW_FLAG_JSON_BODY,
  SNJW_FORMAT_VERSION,
  SNJW_HEADER_BYTES,
  SNJW_MAGIC,
  computeRoleFingerprintBytes,
  decodeSnapshot,
} from './codec.ts';
import { canonicalEquals, safeClone } from './tlv.ts';
import {
  MAX_UNCOMPRESSED_BYTES,
  MalformedFrameError,
  assertSafeKey,
  bytesToHex,
  compareKeys,
  crc32,
  deflateRaw,
  hasSyncDeflateRuntime,
  hexToBytes,
  normZero,
  randomWriteIdBytes,
  sha256First8,
} from './wire.ts';

const textEncoder = new TextEncoder();

export interface GoDeltaPatchOp {
  op: 'set' | 'del' | 'merge';
  path: string;
  value?: unknown;
}

function writeGoCanonical(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  switch (typeof val) {
    case 'boolean':
      return val ? 'true' : 'false';
    case 'number': {
      if (!Number.isFinite(val)) return 'null';
      const n = normZero(val);
      return n === 0 ? '0' : JSON.stringify(n);
    }
    case 'string':
      return JSON.stringify(val);
    case 'object': {
      if (Array.isArray(val)) {
        let out = '[';
        for (let i = 0; i < val.length; i++) {
          if (i > 0) out += ',';
          out += writeGoCanonical(val[i]);
        }
        return `${out}]`;
      }
      const obj = val as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort(compareKeys);
      let out = '{';
      for (let i = 0; i < keys.length; i++) {
        const k = assertSafeKey(keys[i]!);
        if (i > 0) out += ',';
        out += `${JSON.stringify(k)}:${writeGoCanonical(obj[k])}`;
      }
      return `${out}}`;
    }
    default:
      return 'null';
  }
}

export function canonicalJsonBytes(value: unknown): Uint8Array {
  return textEncoder.encode(writeGoCanonical(value));
}

export function computeGoCanonicalStateHashBytes(value: unknown): Uint8Array {
  return sha256First8(canonicalJsonBytes(value));
}

export function computeGoCanonicalStateHashHex(value: unknown): string {
  return bytesToHex(computeGoCanonicalStateHashBytes(value));
}

/** Encode `SNJW` v2 frame with `flags bit3 = 0x08` (CanonicalJSON body). */
export function encodeGoInteropSNJW(
  save: SaveSlot,
  opts: { compress?: boolean; dictEpoch?: number } = {},
): { frame: Uint8Array; stateHashHex: string; uncompressedLen: number; compressed: boolean } {
  const canon = canonicalJsonBytes(save);
  if (canon.length > MAX_UNCOMPRESSED_BYTES) {
    throw new MalformedFrameError('SNAPSHOT_TOO_LARGE', `Canonical JSON ${canon.length} > 2MiB`, 400);
  }
  const stateHashHex = bytesToHex(sha256First8(canon));
  const wantCompress = opts.compress ?? (hasSyncDeflateRuntime() && canon.length >= 512);
  let wireBody = canon;
  let compressed = false;
  if (wantCompress && hasSyncDeflateRuntime()) {
    const deflated = deflateRaw(canon, 6);
    if (deflated.length < canon.length) {
      wireBody = deflated;
      compressed = true;
    }
  }
  const flags = (compressed ? SNJW_FLAG_DEFLATE : 0) | SNJW_FLAG_JSON_BODY;
  const frame = new Uint8Array(SNJW_HEADER_BYTES + wireBody.length);
  const dv = new DataView(frame.buffer);
  frame[0] = SNJW_MAGIC[0];
  frame[1] = SNJW_MAGIC[1];
  frame[2] = SNJW_MAGIC[2];
  frame[3] = SNJW_MAGIC[3];
  dv.setUint16(4, SNJW_FORMAT_VERSION, true);
  dv.setUint16(6, flags, true);
  dv.setUint32(8, (opts.dictEpoch ?? 1) >>> 0, true);
  dv.setUint32(12, canon.length >>> 0, true);
  dv.setUint32(16, crc32(wireBody), true);
  dv.setUint32(20, 0, true);
  frame.set(wireBody, SNJW_HEADER_BYTES);
  return { frame, stateHashHex, uncompressedLen: canon.length, compressed };
}

export function decodeGoInteropSNJW(frame: Uint8Array) {
  return decodeSnapshot(frame);
}

/** Compute minimal dot-path `GoDeltaPatchOp[]` (`set | del | merge`). */
export function diffToGoJsonOps(base: SaveSlot, next: SaveSlot): GoDeltaPatchOp[] {
  const ops: GoDeltaPatchOp[] = [];
  const IMMUTABLE_ROOT = new Set(['quwanId', 'createdAt', 'slotIndex']);

  const walk = (prefix: string, a: Record<string, unknown>, b: Record<string, unknown>, depth: number) => {
    const allKeys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort(compareKeys);
    for (const k of allKeys) {
      assertSafeKey(k);
      if (depth === 0 && IMMUTABLE_ROOT.has(k)) continue;
      const p = prefix ? `${prefix}.${k}` : k;
      const av = a[k];
      const bv = b[k];
      if (canonicalEquals(av, bv)) continue;

      if (bv === undefined) {
        ops.push({ op: 'del', path: p });
      } else if (
        depth < 3 &&
        av !== null &&
        bv !== null &&
        typeof av === 'object' &&
        typeof bv === 'object' &&
        !Array.isArray(av) &&
        !Array.isArray(bv) &&
        !k.includes('.')
      ) {
        walk(p, av as Record<string, unknown>, bv as Record<string, unknown>, depth + 1);
      } else {
        ops.push({ op: 'set', path: p, value: bv });
      }
    }
  };

  walk('', base as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>, 0);
  return ops;
}

/** Apply `GoDeltaPatchOp[]` immutably with prototype-pollution protection. */
export function applyGoJsonDeltaOps(base: SaveSlot, ops: readonly GoDeltaPatchOp[]): SaveSlot {
  const root = safeClone(base) as unknown as Record<string, unknown>;
  for (const item of ops) {
    if (!item || typeof item !== 'object' || typeof item.path !== 'string' || !item.path) {
      throw new MalformedFrameError('INVALID_JSON_DELTA_OP', 'Invalid JSON delta op entry', 400);
    }
    const parts = item.path.split('.');
    if (parts.length === 0 || parts.length > 8) {
      throw new MalformedFrameError('INVALID_JSON_DELTA_PATH', `Invalid path ${item.path}`, 400);
    }
    for (const seg of parts) {
      if (!seg) throw new MalformedFrameError('INVALID_JSON_DELTA_PATH', `Empty segment in ${item.path}`, 400);
      assertSafeKey(seg);
    }
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i]!;
      const existing = cur[seg];
      if (existing === undefined || existing === null || typeof existing !== 'object' || Array.isArray(existing)) {
        if (item.op === 'del') {
          cur = {};
          break;
        }
        const created: Record<string, unknown> = {};
        Object.defineProperty(cur, seg, {
          value: created,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        cur = created;
      } else {
        cur = existing as Record<string, unknown>;
      }
    }
    const leaf = parts[parts.length - 1]!;
    if (item.op === 'del') {
      delete cur[leaf];
    } else if (item.op === 'set') {
      Object.defineProperty(cur, leaf, {
        value: safeClone(item.value),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else if (item.op === 'merge') {
      const incoming = safeClone(item.value);
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw new MalformedFrameError('INVALID_MERGE_VALUE', 'Merge op requires object value', 400);
      }
      const prev = cur[leaf];
      const merged: Record<string, unknown> =
        prev && typeof prev === 'object' && !Array.isArray(prev)
          ? { ...(prev as Record<string, unknown>) }
          : {};
      for (const [k, v] of Object.entries(incoming as Record<string, unknown>)) {
        assertSafeKey(k);
        if (v === undefined) delete merged[k];
        else {
          Object.defineProperty(merged, k, {
            value: v,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
      }
      Object.defineProperty(cur, leaf, {
        value: merged,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      throw new MalformedFrameError('UNKNOWN_JSON_DELTA_OP', `Unknown JSON delta op ${String(item.op)}`, 400);
    }
  }
  return root as unknown as SaveSlot;
}

const SNJD_MAGIC_BYTES = [0x53, 0x4e, 0x4a, 0x44] as const;
const SNJD_VER = 2;
const SNJD_HDR_LEN = 64;
const SNJD_BIT_DEFLATE = 1 << 0;
const SNJD_BIT_JSON = 1 << 3;

/** Encode `SNJD` v2 frame with `flags bit3 = 0x08` (CanonicalJSON `GoDeltaPatchOp[]` body). */
export function encodeGoInteropSNJD(
  base: SaveSlot,
  next: SaveSlot,
  opts: {
    expectedVersion: number;
    compress?: boolean;
    clientWriteId?: Uint8Array;
    baseHashHex?: string;
  },
): {
  frame: Uint8Array;
  ops: GoDeltaPatchOp[];
  baseHashHex: string;
  targetHashHex: string;
  roleFingerprintHex: string;
  clientWriteIdBytes: Uint8Array;
  clientWriteIdHex: string;
} {
  const ops = diffToGoJsonOps(base, next);
  const opsBytes = textEncoder.encode(JSON.stringify(ops));
  const baseHashBytes = opts.baseHashHex
    ? hexToBytes(opts.baseHashHex, 8)
    : computeGoCanonicalStateHashBytes(base);
  const targetHashBytes = computeGoCanonicalStateHashBytes(next);
  const roleFingerprintBytes = computeRoleFingerprintBytes(next.quwanId, next.createdAt);
  const clientWriteIdBytes = opts.clientWriteId ?? randomWriteIdBytes();

  const wantCompress = opts.compress ?? (hasSyncDeflateRuntime() && opsBytes.length >= 1024);
  let wireOps: Uint8Array = opsBytes;
  let compressed = false;
  if (wantCompress && hasSyncDeflateRuntime()) {
    const deflated = deflateRaw(opsBytes, 6);
    if (deflated.length < opsBytes.length) {
      wireOps = deflated;
      compressed = true;
    }
  }

  const frame = new Uint8Array(SNJD_HDR_LEN + wireOps.length);
  const dv = new DataView(frame.buffer);
  frame[0] = SNJD_MAGIC_BYTES[0];
  frame[1] = SNJD_MAGIC_BYTES[1];
  frame[2] = SNJD_MAGIC_BYTES[2];
  frame[3] = SNJD_MAGIC_BYTES[3];
  dv.setUint16(4, SNJD_VER, true);
  dv.setUint16(6, (compressed ? SNJD_BIT_DEFLATE : 0) | SNJD_BIT_JSON, true);
  frame[8] = next.slotIndex & 0xff;
  frame[9] = 0;
  dv.setUint16(10, ops.length, true);
  dv.setUint32(12, opts.expectedVersion >>> 0, true);
  frame.set(baseHashBytes, 16);
  frame.set(targetHashBytes, 24);
  frame.set(roleFingerprintBytes, 32);
  frame.set(clientWriteIdBytes, 40);
  dv.setUint32(56, opsBytes.length >>> 0, true);
  dv.setUint32(60, crc32(wireOps), true);
  frame.set(wireOps, SNJD_HDR_LEN);

  return {
    frame,
    ops,
    baseHashHex: bytesToHex(baseHashBytes),
    targetHashHex: bytesToHex(targetHashBytes),
    roleFingerprintHex: bytesToHex(roleFingerprintBytes),
    clientWriteIdBytes,
    clientWriteIdHex: bytesToHex(clientWriteIdBytes),
  };
}
