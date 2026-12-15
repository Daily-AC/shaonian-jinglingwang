import crypto from 'node:crypto';
import type http from 'node:http';

export interface QuotaAdminAuthOptions {
  /**
   * Optional explicit expected token for deterministic tests.
   * When omitted, reads `process.env.SNJLW_ADMIN_TOKEN`.
   */
  expectedToken?: string | null;
}

/**
 * Fail-closed admin authentication check matching `server/app.ts` convention:
 * - Unset, empty, or whitespace-only `SNJLW_ADMIN_TOKEN` ALWAYS returns `false` (403).
 * - Accepts `Authorization: Bearer <token>` or `x-admin-token: <token>`.
 * - Compares SHA-256 digests using `crypto.timingSafeEqual`.
 * - Never logs or exposes plaintext tokens.
 */
export function isAuthorizedQuotaAdmin(
  req: http.IncomingMessage,
  options?: QuotaAdminAuthOptions,
): boolean {
  const expected =
    options && 'expectedToken' in options
      ? options.expectedToken
      : process.env.SNJLW_ADMIN_TOKEN;

  if (typeof expected !== 'string' || expected.trim().length === 0) {
    return false;
  }

  const authHeader = req.headers.authorization;
  // Trim the whole header first. The capture requires a nonempty value;
  // a nonempty but incorrect bearer must not fall back to another header.
  let candidate = typeof authHeader === 'string'
    ? /^Bearer\s+(.+)$/i.exec(authHeader.trim())?.[1]
    : undefined;
  if (!candidate) {
    const tokenHeader = req.headers['x-admin-token'];
    if (typeof tokenHeader === 'string') candidate = tokenHeader.trim();
  }

  if (!candidate) {
    return false;
  }

  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, candidateDigest);
}
