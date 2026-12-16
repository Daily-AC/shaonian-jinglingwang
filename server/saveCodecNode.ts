/**
 * Registers Node.js native `crypto` and bounded `zlib` raw-deflate providers
 * for `shared/saveCodec` so server-side binary save operations run synchronously
 * at native speed with hard 2 MiB decompression-bomb enforcement.
 */

import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { MalformedFrameError, registerCodecRuntime } from '../shared/saveCodec/wire.ts';

let registered = false;

export function ensureNodeSaveCodecRuntime(): void {
  if (registered) return;
  registered = true;
  registerCodecRuntime({
    sha256(data: Uint8Array): Uint8Array {
      const buf = crypto.createHash('sha256').update(data).digest();
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    randomBytes16(): Uint8Array {
      const buf = crypto.randomBytes(16);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    deflateRawSync(data: Uint8Array, level: number): Uint8Array {
      const buf = zlib.deflateRawSync(data, { level });
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    inflateRawBoundedSync(
      compressed: Uint8Array,
      declaredUncompressedLen: number,
      maxBytes: number,
    ): Uint8Array {
      try {
        const cap = Math.min(maxBytes, Math.max(declaredUncompressedLen, 1));
        const buf = zlib.inflateRawSync(compressed, { maxOutputLength: cap });
        if (buf.byteLength !== declaredUncompressedLen) {
          throw new MalformedFrameError(
            'UNCOMPRESSED_LEN_MISMATCH',
            `Expected ${declaredUncompressedLen} uncompressed bytes, got ${buf.byteLength}`,
            400,
          );
        }
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      } catch (err) {
        if (err instanceof MalformedFrameError) throw err;
        const errnoCode = (err as NodeJS.ErrnoException | undefined)?.code;
        if (err instanceof RangeError || errnoCode === 'ERR_BUFFER_TOO_LARGE') {
          throw new MalformedFrameError(
            'UNCOMPRESSED_LIMIT_EXCEEDED',
            `Decompressed output exceeded limit ${maxBytes}`,
            400,
          );
        }
        throw new MalformedFrameError(
          'DECOMPRESS_FAILED',
          `Raw-deflate decompression rejected: ${(err as Error).message}`,
          400,
        );
      }
    },
    inflateRawBoundedAsync(
      compressed: Uint8Array,
      declaredUncompressedLen: number,
      maxBytes: number,
    ): Promise<Uint8Array> {
      const cap = Math.min(maxBytes, Math.max(declaredUncompressedLen, 1));
      return new Promise<Uint8Array>((resolve, reject) => {
        zlib.inflateRaw(compressed, { maxOutputLength: cap }, (err, buf) => {
          if (err) {
            const errnoCode = (err as NodeJS.ErrnoException | undefined)?.code;
            if (err instanceof RangeError || errnoCode === 'ERR_BUFFER_TOO_LARGE') {
              reject(
                new MalformedFrameError(
                  'UNCOMPRESSED_LIMIT_EXCEEDED',
                  `Decompressed output exceeded limit ${maxBytes}`,
                  400,
                ),
              );
              return;
            }
            reject(
              new MalformedFrameError(
                'DECOMPRESS_FAILED',
                `Raw-deflate decompression rejected: ${err.message}`,
                400,
              ),
            );
            return;
          }
          if (buf.byteLength !== declaredUncompressedLen) {
            reject(
              new MalformedFrameError(
                'UNCOMPRESSED_LEN_MISMATCH',
                `Expected ${declaredUncompressedLen} uncompressed bytes, got ${buf.byteLength}`,
                400,
              ),
            );
            return;
          }
          resolve(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        });
      });
    },
  });
}

ensureNodeSaveCodecRuntime();
