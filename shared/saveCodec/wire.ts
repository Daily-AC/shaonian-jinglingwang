/**
 * Isomorphic low-level binary reader/writer, IEEE CRC32, synchronous SHA-256
 * (pure-JS browser/universal + pluggable Node native fast-path), bounded
 * raw-deflate compression/decompression (sync Node runtime + async Web Streams
 * browser runtime), and strict security guards (zip-bomb cap <= 2MiB, varint
 * overflow, prototype pollution).
 */

export const MAX_UNCOMPRESSED_BYTES = 2 * 1024 * 1024; // 2 MiB hard ceiling
export const MAX_CONTAINER_ITEMS = 16_384;
export const MAX_BITMAP_BYTES = 4096;
export const MAX_DELTA_OPS = 8192;
export const MAX_TLV_DEPTH = 16;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface CodecNativeRuntime {
  sha256?: (data: Uint8Array) => Uint8Array;
  randomBytes16?: () => Uint8Array;
  deflateRawSync?: (data: Uint8Array, level: number) => Uint8Array;
  inflateRawBoundedSync?: (
    compressed: Uint8Array,
    declaredUncompressedLen: number,
    maxBytes: number,
  ) => Uint8Array;
  inflateRawBoundedAsync?: (
    compressed: Uint8Array,
    declaredUncompressedLen: number,
    maxBytes: number,
  ) => Promise<Uint8Array>;
}

let nativeRuntime: CodecNativeRuntime = {};

/** Register Node-native crypto/zlib fast paths (called once by server entrypoints). */
export function registerCodecRuntime(runtime: CodecNativeRuntime): void {
  nativeRuntime = { ...nativeRuntime, ...runtime };
}

export function hasSyncDeflateRuntime(): boolean {
  return typeof nativeRuntime.deflateRawSync === 'function';
}

export function hasSyncInflateRuntime(): boolean {
  return typeof nativeRuntime.inflateRawBoundedSync === 'function';
}

export class MalformedFrameError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 422;

  constructor(code: string, message: string, httpStatus: 400 | 422 = 400) {
    super(message);
    this.name = 'MalformedFrameError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/** Assert object key cannot trigger prototype pollution. */
export function assertSafeKey(key: string): string {
  if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key)) {
    throw new MalformedFrameError('FORBIDDEN_KEY', `Forbidden object key: ${String(key)}`, 400);
  }
  return key;
}

/** Normalize -0 to +0 for deterministic canonical encoding & hashing. */
export function normZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

/** Canonical lexicographical sort by UTF-16 code unit order (locale-independent). */
export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Safe sorted keys excluding forbidden prototype keys. */
export function sortedKeys(obj: Record<string, unknown>): string[] {
  const keys = Object.keys(obj);
  for (const k of keys) {
    assertSafeKey(k);
  }
  keys.sort(compareKeys);
  return keys;
}

// ==================== IEEE CRC32 ====================

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : (c >>> 1) >>> 0;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// ==================== Synchronous SHA-256 (Pure-JS + Optional Native Fast-Path) ====================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Pure-JS synchronous SHA-256 for browser keepalive sync (zero async subtle-crypto delay). */
export function sha256PureJs(data: Uint8Array): Uint8Array {
  const len = data.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(data, 0);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const w2 = w[i - 2]!;
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, h0, false);
  outDv.setUint32(4, h1, false);
  outDv.setUint32(8, h2, false);
  outDv.setUint32(12, h3, false);
  outDv.setUint32(16, h4, false);
  outDv.setUint32(20, h5, false);
  outDv.setUint32(24, h6, false);
  outDv.setUint32(28, h7, false);
  return out;
}

export function sha256Bytes(data: Uint8Array, forcePureJs = false): Uint8Array {
  if (!forcePureJs && typeof nativeRuntime.sha256 === 'function') {
    return nativeRuntime.sha256(data);
  }
  return sha256PureJs(data);
}

export function sha256First8(data: Uint8Array, forcePureJs = false): Uint8Array {
  return sha256Bytes(data, forcePureJs).subarray(0, 8);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string, expectedBytes?: number): Uint8Array {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new MalformedFrameError('INVALID_HEX', 'Invalid hex string', 400);
  }
  const len = hex.length / 2;
  if (expectedBytes !== undefined && len !== expectedBytes) {
    throw new MalformedFrameError('INVALID_HEX_LEN', `Expected ${expectedBytes} bytes, got ${len}`, 400);
  }
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export function randomWriteIdBytes(): Uint8Array {
  if (typeof nativeRuntime.randomBytes16 === 'function') {
    return nativeRuntime.randomBytes16();
  }
  const out = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < 16; i++) {
    out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

// ==================== Pure-JS Base64 Helpers (No Node Buffer Dependency) ====================

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out +=
      B64_CHARS[(n >>> 18) & 63]! +
      B64_CHARS[(n >>> 12) & 63]! +
      B64_CHARS[(n >>> 6) & 63]! +
      B64_CHARS[n & 63]!;
  }
  if (i < len) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < len ? bytes[i + 1]! : 0;
    const n = (b0 << 16) | (b1 << 8);
    out += B64_CHARS[(n >>> 18) & 63]! + B64_CHARS[(n >>> 12) & 63]!;
    out += i + 1 < len ? B64_CHARS[(n >>> 6) & 63]! + '=' : '==';
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array | null {
  if (!b64 || b64.length % 4 !== 0) return null;
  let pad = 0;
  if (b64.endsWith('==')) pad = 2;
  else if (b64.endsWith('=')) pad = 1;
  const byteLen = (b64.length / 4) * 3 - pad;
  const out = new Uint8Array(byteLen);
  let outPos = 0;
  for (let i = 0; i < b64.length; i += 4) {
    const c0 = b64.charCodeAt(i);
    const c1 = b64.charCodeAt(i + 1);
    const c2 = b64.charCodeAt(i + 2);
    const c3 = b64.charCodeAt(i + 3);
    if (c0 > 127 || c1 > 127 || c2 > 127 || c3 > 127) return null;
    const v0 = B64_LOOKUP[c0]!;
    const v1 = B64_LOOKUP[c1]!;
    const v2 = c2 === 61 ? 0 : B64_LOOKUP[c2]!;
    const v3 = c3 === 61 ? 0 : B64_LOOKUP[c3]!;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outPos < byteLen) out[outPos++] = (n >>> 16) & 0xff;
    if (outPos < byteLen) out[outPos++] = (n >>> 8) & 0xff;
    if (outPos < byteLen) out[outPos++] = n & 0xff;
  }
  return out;
}

// ==================== Bounded Raw-Deflate (Sync Node + Async Browser/Node) ====================

export function deflateRaw(data: Uint8Array, level = 6): Uint8Array {
  if (typeof nativeRuntime.deflateRawSync === 'function') {
    return nativeRuntime.deflateRawSync(data, level);
  }
  throw new MalformedFrameError(
    'SYNC_DEFLATE_UNAVAILABLE',
    'Synchronous raw-deflate requires Node runtime; use async encode in browser',
    400,
  );
}

export function inflateRawBounded(
  compressed: Uint8Array,
  declaredUncompressedLen: number,
  maxBytes = MAX_UNCOMPRESSED_BYTES,
): Uint8Array {
  if (
    !Number.isInteger(declaredUncompressedLen) ||
    declaredUncompressedLen < 0 ||
    declaredUncompressedLen > maxBytes
  ) {
    throw new MalformedFrameError(
      'UNCOMPRESSED_LIMIT_EXCEEDED',
      `Declared uncompressed length ${declaredUncompressedLen} exceeds limit ${maxBytes}`,
      400,
    );
  }
  if (typeof nativeRuntime.inflateRawBoundedSync === 'function') {
    return nativeRuntime.inflateRawBoundedSync(compressed, declaredUncompressedLen, maxBytes);
  }
  throw new MalformedFrameError(
    'SYNC_INFLATE_UNAVAILABLE',
    'Synchronous raw-inflate requires Node runtime; use decodeSnapshotAsync in browser',
    400,
  );
}

export async function deflateRawAsync(data: Uint8Array, level = 6): Promise<Uint8Array | null> {
  if (typeof nativeRuntime.deflateRawSync === 'function') {
    return nativeRuntime.deflateRawSync(data, level);
  }
  if (typeof globalThis.CompressionStream !== 'function') {
    return null;
  }
  try {
    const cs = new globalThis.CompressionStream('deflate-raw');
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const stream = new Blob([copy]).stream().pipeThrough(cs);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  } catch {
    return null;
  }
}

export async function inflateRawBoundedAsync(
  compressed: Uint8Array,
  declaredUncompressedLen: number,
  maxBytes = MAX_UNCOMPRESSED_BYTES,
): Promise<Uint8Array> {
  if (
    !Number.isInteger(declaredUncompressedLen) ||
    declaredUncompressedLen < 0 ||
    declaredUncompressedLen > maxBytes
  ) {
    throw new MalformedFrameError(
      'UNCOMPRESSED_LIMIT_EXCEEDED',
      `Declared uncompressed length ${declaredUncompressedLen} exceeds limit ${maxBytes}`,
      400,
    );
  }
  if (typeof nativeRuntime.inflateRawBoundedAsync === 'function') {
    return nativeRuntime.inflateRawBoundedAsync(compressed, declaredUncompressedLen, maxBytes);
  }
  if (typeof nativeRuntime.inflateRawBoundedSync === 'function') {
    return nativeRuntime.inflateRawBoundedSync(compressed, declaredUncompressedLen, maxBytes);
  }
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new MalformedFrameError(
      'DECOMPRESS_UNAVAILABLE',
      'Browser lacks DecompressionStream(deflate-raw)',
      400,
    );
  }
  const cap = Math.min(maxBytes, Math.max(declaredUncompressedLen, 0));
  try {
    const ds = new globalThis.DecompressionStream('deflate-raw');
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const stream = new Blob([copy]).stream().pipeThrough(ds);
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > cap) {
          try {
            await reader.cancel();
          } catch {
            // ignore cancel error
          }
          throw new MalformedFrameError(
            'UNCOMPRESSED_LIMIT_EXCEEDED',
            `Decompressed stream exceeded declared cap ${cap}`,
            400,
          );
        }
        chunks.push(value);
      }
    }
    if (total !== declaredUncompressedLen) {
      throw new MalformedFrameError(
        'UNCOMPRESSED_LEN_MISMATCH',
        `Expected ${declaredUncompressedLen} uncompressed bytes, got ${total}`,
        400,
      );
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch (err) {
    if (err instanceof MalformedFrameError) throw err;
    throw new MalformedFrameError(
      'DECOMPRESS_FAILED',
      `Raw-deflate decompression rejected: ${(err as Error).message}`,
      400,
    );
  }
}

// ==================== BinWriter & BinReader ====================

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export class BinWriter {
  private buf: Uint8Array;
  private dv: DataView;
  private pos = 0;

  constructor(initialCapacity = 256) {
    this.buf = new Uint8Array(initialCapacity);
    this.dv = new DataView(this.buf.buffer);
  }

  get length(): number {
    return this.pos;
  }

  private ensure(extra: number): void {
    const need = this.pos + extra;
    if (need <= this.buf.length) return;
    let nextCap = this.buf.length * 2;
    while (nextCap < need) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.pos), 0);
    this.buf = next;
    this.dv = new DataView(this.buf.buffer);
  }

  u8(v: number): void {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 0xff) {
      throw new MalformedFrameError('VALUE_OUT_OF_RANGE', `u8 requires integer 0..255, got ${String(v)}`, 400);
    }
    this.ensure(1);
    this.buf[this.pos++] = v;
  }

  u16(v: number): void {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 0xffff) {
      throw new MalformedFrameError('VALUE_OUT_OF_RANGE', `u16 requires integer 0..65535, got ${String(v)}`, 400);
    }
    this.ensure(2);
    this.dv.setUint16(this.pos, v, true);
    this.pos += 2;
  }

  u32(v: number): void {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 0xffffffff) {
      throw new MalformedFrameError(
        'VALUE_OUT_OF_RANGE',
        `u32 requires integer 0..4294967295, got ${String(v)}`,
        400,
      );
    }
    this.ensure(4);
    this.dv.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
  }

  f64(v: number): void {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new MalformedFrameError('NON_FINITE_NUMBER', `f64 requires finite number, got ${String(v)}`, 400);
    }
    this.ensure(8);
    this.dv.setFloat64(this.pos, normZero(v), true);
    this.pos += 8;
  }

  /** Unsigned LEB128 varint for safe non-negative integers up to Number.MAX_SAFE_INTEGER (53-bit). */
  uvarint(v: number, maxVal = Number.MAX_SAFE_INTEGER): void {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > maxVal) {
      throw new MalformedFrameError(
        'VALUE_OUT_OF_RANGE',
        `uvarint requires integer 0..${maxVal}, got ${String(v)}`,
        400,
      );
    }
    this.ensure(10);
    let n = v;
    while (n >= 0x80) {
      this.buf[this.pos++] = (n & 0x7f) | 0x80;
      n = Math.floor(n / 128);
    }
    this.buf[this.pos++] = n & 0x7f;
  }

  /** Signed ZigZag varint for safe integers. */
  svarint(v: number): void {
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) {
      throw new MalformedFrameError('VALUE_OUT_OF_RANGE', `svarint requires safe integer, got ${String(v)}`, 400);
    }
    const n = normZero(v);
    const zigzag = n >= 0 ? n * 2 : -n * 2 - 1;
    this.uvarint(zigzag);
  }

  /** Smart number: encodes safe integers as compact tag+svarint, floats as tag+f64. */
  num(v: number): void {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new MalformedFrameError('NON_FINITE_NUMBER', `num requires finite number, got ${String(v)}`, 400);
    }
    const n = normZero(v);
    if (Number.isSafeInteger(n) && n >= -2_147_483_648 && n <= 2_147_483_647) {
      this.u8(0);
      this.svarint(n);
    } else {
      this.u8(1);
      this.f64(n);
    }
  }

  /** Compact coordinate: centi-pixel integer (0.01 precision) or exact f64 fallback. */
  coord(v: number): void {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new MalformedFrameError('NON_FINITE_NUMBER', `coord requires finite number, got ${String(v)}`, 400);
    }
    const n = normZero(v);
    const scaled = Math.round(n * 100);
    if (
      Number.isSafeInteger(scaled) &&
      Math.abs(scaled / 100 - n) === 0 &&
      Math.abs(scaled) <= 1_000_000_000
    ) {
      this.u8(0);
      this.svarint(scaled);
    } else {
      this.u8(1);
      this.f64(n);
    }
  }

  rawBytes(bytes: Uint8Array): void {
    this.ensure(bytes.length);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.length;
  }

  bytes(bytes: Uint8Array, maxLen = MAX_UNCOMPRESSED_BYTES): void {
    this.uvarint(bytes.length, maxLen);
    this.rawBytes(bytes);
  }

  str(s: string, maxBytes = 256 * 1024): void {
    if (typeof s !== 'string') {
      throw new MalformedFrameError('INVALID_STRING', `Expected string, got ${typeof s}`, 400);
    }
    const encoded = textEncoder.encode(s);
    this.uvarint(encoded.length, maxBytes);
    this.rawBytes(encoded);
  }

  /** Compact ISO-8601 timestamp (epoch ms varint if canonical `.toISOString()`, else UTF-8 fallback). */
  isoTime(s: string): void {
    if (s.length === 24 && s.endsWith('Z') && s[10] === 'T') {
      const ms = Date.parse(s);
      if (Number.isSafeInteger(ms) && ms >= 0 && new Date(ms).toISOString() === s) {
        this.u8(1);
        this.uvarint(ms);
        return;
      }
    }
    this.u8(0);
    this.str(s, 128);
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

export class BinReader {
  private readonly buf: Uint8Array;
  private readonly dv: DataView;
  private pos = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  get offset(): number {
    return this.pos;
  }

  get remaining(): number {
    return this.buf.length - this.pos;
  }

  private need(n: number): void {
    if (n < 0 || this.pos + n > this.buf.length) {
      throw new MalformedFrameError(
        'TRUNCATED_FRAME',
        `Unexpected EOF at offset ${this.pos} (need ${n}, remaining ${this.remaining})`,
        400,
      );
    }
  }

  u8(): number {
    this.need(1);
    return this.buf[this.pos++]!;
  }

  u16(): number {
    this.need(2);
    const v = this.dv.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  u32(): number {
    this.need(4);
    const v = this.dv.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  f64(): number {
    this.need(8);
    const v = this.dv.getFloat64(this.pos, true);
    this.pos += 8;
    if (!Number.isFinite(v)) {
      throw new MalformedFrameError('NON_FINITE_NUMBER', `Non-finite float64 in binary frame: ${String(v)}`, 400);
    }
    return normZero(v);
  }

  uvarint(maxVal = Number.MAX_SAFE_INTEGER): number {
    let result = 0;
    let mult = 1;
    for (let i = 0; i < 8; i++) {
      this.need(1);
      const b = this.buf[this.pos++]!;
      const low = b & 0x7f;
      if (i === 7 && low > 0x0f) {
        throw new MalformedFrameError('VARINT_OVERFLOW', 'Varint exceeds 53-bit safe integer', 400);
      }
      result += low * mult;
      if ((b & 0x80) === 0) {
        if (result > maxVal) {
          throw new MalformedFrameError(
            'VALUE_OUT_OF_RANGE',
            `Varint ${result} exceeds ceiling ${maxVal}`,
            400,
          );
        }
        return result;
      }
      mult *= 128;
    }
    throw new MalformedFrameError('VARINT_TOO_LONG', 'Unterminated varint (> 8 bytes)', 400);
  }

  svarint(): number {
    const z = this.uvarint();
    const v = z % 2 === 0 ? z / 2 : -((z + 1) / 2);
    return normZero(v);
  }

  num(): number {
    const tag = this.u8();
    if (tag === 0) return this.svarint();
    if (tag === 1) return this.f64();
    throw new MalformedFrameError('INVALID_NUM_TAG', `Invalid num tag ${tag}`, 400);
  }

  coord(): number {
    const tag = this.u8();
    if (tag === 0) return normZero(this.svarint() / 100);
    if (tag === 1) return this.f64();
    throw new MalformedFrameError('INVALID_COORD_TAG', `Invalid coord tag ${tag}`, 400);
  }

  rawBytes(len: number): Uint8Array {
    this.need(len);
    const slice = this.buf.slice(this.pos, this.pos + len);
    this.pos += len;
    return slice;
  }

  bytes(maxLen = MAX_UNCOMPRESSED_BYTES): Uint8Array {
    const len = this.uvarint(maxLen);
    return this.rawBytes(len);
  }

  str(maxBytes = 256 * 1024): string {
    const len = this.uvarint(maxBytes);
    this.need(len);
    const slice = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    try {
      return textDecoder.decode(slice);
    } catch {
      throw new MalformedFrameError('INVALID_UTF8', 'Malformed UTF-8 string in binary frame', 400);
    }
  }

  isoTime(): string {
    const tag = this.u8();
    if (tag === 1) {
      const ms = this.uvarint();
      const d = new Date(ms);
      if (Number.isNaN(d.getTime())) {
        throw new MalformedFrameError('INVALID_TIMESTAMP', `Invalid timestamp ms ${ms}`, 400);
      }
      return d.toISOString();
    }
    if (tag === 0) return this.str(128);
    throw new MalformedFrameError('INVALID_TIME_TAG', `Invalid isoTime tag ${tag}`, 400);
  }

  assertEnd(): void {
    if (this.pos !== this.buf.length) {
      throw new MalformedFrameError(
        'TRAILING_BYTES',
        `Trailing ${this.buf.length - this.pos} unexpected bytes at end of frame`,
        400,
      );
    }
  }
}
