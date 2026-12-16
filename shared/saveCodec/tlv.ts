/**
 * Canonical CBOR-inspired Tagged Binary Value (TLV) codec for arbitrary JSON
 * structures (`flags`, `legendPity`, `v4.tower.run`, unknown extension bags).
 */

import {
  BinReader,
  BinWriter,
  MAX_CONTAINER_ITEMS,
  MAX_TLV_DEPTH,
  MalformedFrameError,
  assertSafeKey,
  normZero,
  sortedKeys,
} from './wire.ts';

const TAG_NULL = 0;
const TAG_FALSE = 1;
const TAG_TRUE = 2;
const TAG_UINT = 3;
const TAG_NEGINT = 4;
const TAG_FLOAT64 = 5;
const TAG_STRING = 6;
const TAG_BYTES = 7;
const TAG_ARRAY = 8;
const TAG_MAP = 9;
const TAG_UNDEFINED = 10;

export function encodeTlv(w: BinWriter, val: unknown, depth = 0): void {
  if (depth > MAX_TLV_DEPTH) {
    throw new MalformedFrameError('TLV_DEPTH_EXCEEDED', `TLV nesting depth > ${MAX_TLV_DEPTH}`, 400);
  }
  if (val === null) {
    w.u8(TAG_NULL);
    return;
  }
  if (val === undefined) {
    w.u8(TAG_UNDEFINED);
    return;
  }
  switch (typeof val) {
    case 'boolean':
      w.u8(val ? TAG_TRUE : TAG_FALSE);
      return;
    case 'number': {
      if (!Number.isFinite(val)) {
        throw new MalformedFrameError('NON_FINITE_NUMBER', `TLV number must be finite, got ${String(val)}`, 400);
      }
      const n = normZero(val);
      if (Number.isSafeInteger(n)) {
        if (n >= 0) {
          w.u8(TAG_UINT);
          w.uvarint(n);
        } else {
          w.u8(TAG_NEGINT);
          w.uvarint(-n);
        }
      } else {
        w.u8(TAG_FLOAT64);
        w.f64(n);
      }
      return;
    }
    case 'string':
      w.u8(TAG_STRING);
      w.str(val);
      return;
    case 'object': {
      if (val instanceof Uint8Array) {
        w.u8(TAG_BYTES);
        w.bytes(val);
        return;
      }
      if (Array.isArray(val)) {
        if (val.length > MAX_CONTAINER_ITEMS) {
          throw new MalformedFrameError(
            'TLV_ARRAY_TOO_LARGE',
            `Array length ${val.length} > ${MAX_CONTAINER_ITEMS}`,
            400,
          );
        }
        w.u8(TAG_ARRAY);
        w.uvarint(val.length);
        for (let i = 0; i < val.length; i++) {
          encodeTlv(w, val[i], depth + 1);
        }
        return;
      }
      const rec = val as Record<string, unknown>;
      const keys = sortedKeys(rec).filter((k) => rec[k] !== undefined);
      if (keys.length > MAX_CONTAINER_ITEMS) {
        throw new MalformedFrameError(
          'TLV_MAP_TOO_LARGE',
          `Map size ${keys.length} > ${MAX_CONTAINER_ITEMS}`,
          400,
        );
      }
      w.u8(TAG_MAP);
      w.uvarint(keys.length);
      for (const k of keys) {
        w.str(k, 1024);
        encodeTlv(w, rec[k], depth + 1);
      }
      return;
    }
    default:
      throw new MalformedFrameError('UNSUPPORTED_TLV_TYPE', `Unsupported value type: ${typeof val}`, 400);
  }
}

export function decodeTlv(r: BinReader, depth = 0): unknown {
  if (depth > MAX_TLV_DEPTH) {
    throw new MalformedFrameError('TLV_DEPTH_EXCEEDED', `TLV nesting depth > ${MAX_TLV_DEPTH}`, 400);
  }
  const tag = r.u8();
  switch (tag) {
    case TAG_NULL:
      return null;
    case TAG_FALSE:
      return false;
    case TAG_TRUE:
      return true;
    case TAG_UINT:
      return r.uvarint();
    case TAG_NEGINT:
      return -r.uvarint();
    case TAG_FLOAT64:
      return r.f64();
    case TAG_STRING:
      return r.str();
    case TAG_BYTES:
      return r.bytes();
    case TAG_ARRAY: {
      const len = r.uvarint(MAX_CONTAINER_ITEMS);
      const arr = new Array<unknown>(len);
      for (let i = 0; i < len; i++) {
        arr[i] = decodeTlv(r, depth + 1);
      }
      return arr;
    }
    case TAG_MAP: {
      const len = r.uvarint(MAX_CONTAINER_ITEMS);
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < len; i++) {
        const k = assertSafeKey(r.str(1024));
        const v = decodeTlv(r, depth + 1);
        if (v !== undefined) {
          Object.defineProperty(obj, k, {
            value: v,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
      }
      return obj;
    }
    case TAG_UNDEFINED:
      return undefined;
    default:
      throw new MalformedFrameError('INVALID_TLV_TAG', `Unknown TLV tag ${tag}`, 400);
  }
}

/** Deterministic deep equality for JSON-like values (handles -0 and object key order). */
export function canonicalEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return normZero(a) === normZero(b);
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!canonicalEquals(a[i], b[i])) return false;
    }
    return true;
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(rb, k)) return false;
    if (!canonicalEquals(ra[k], rb[k])) return false;
  }
  return true;
}

/** Deep clone JSON-like structure safely while blocking prototype pollution keys. */
export function safeClone<T>(val: T, depth = 0): T {
  if (depth > MAX_TLV_DEPTH + 4) {
    throw new MalformedFrameError('CLONE_DEPTH_EXCEEDED', 'Clone nesting too deep', 400);
  }
  if (val === null || typeof val !== 'object') {
    if (typeof val === 'number') return normZero(val) as unknown as T;
    return val;
  }
  if (Array.isArray(val)) {
    return val.map((item) => safeClone(item, depth + 1)) as unknown as T;
  }
  const src = val as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(src)) {
    assertSafeKey(k);
    const v = src[k];
    if (v !== undefined) {
      Object.defineProperty(out, k, {
        value: safeClone(v, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return out as T;
}
