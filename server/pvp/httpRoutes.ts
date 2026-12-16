import type http from 'node:http';
import zlib from 'node:zlib';
import type { PvpFairBuildEntry, PvpMode } from '../../shared/protocol.ts';
import { VALID_PVP_MODES } from '../../shared/protocol.ts';
import type { PvpRoomManager } from './roomManager.ts';
import { validateFairBuilds } from './roster.ts';
import { PVP_DEFAULT_SEASON, type PvpStore } from './store.ts';

const PVP_FAIR_TEAM_MAX_BODY_BYTES = 32 * 1024;

export interface PvpHttpRouteOptions {
  roomManager?: PvpRoomManager;
  resolveCurrentUserId?: (req: http.IncomingMessage) => number | null;
  recheckAuth?: (req: http.IncomingMessage, res: http.ServerResponse, initialUserId: number) => boolean;
  assertSessionInTx?: (req: http.IncomingMessage, userId: number) => void;
}

class PvpPayloadTooLargeError extends Error {
  constructor() {
    super('PAYLOAD_TOO_LARGE');
  }
}

class PvpInvalidJsonError extends Error {
  constructor() {
    super('INVALID_JSON');
  }
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonObjectBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const contentLengthHeader = req.headers['content-length'];
  if (typeof contentLengthHeader === 'string') {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      throw new PvpPayloadTooLargeError();
    }
  }

  const contentEncoding = String(req.headers['content-encoding'] ?? 'identity')
    .trim()
    .toLowerCase();
  if (contentEncoding !== 'identity' && contentEncoding !== 'gzip') {
    req.resume();
    throw new PvpInvalidJsonError();
  }

  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      reject(err);
    };

    const onData = (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      total += buf.byteLength;
      if (total > maxBytes) {
        req.pause();
        fail(new PvpPayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      let raw = Buffer.concat(chunks);
      if (contentEncoding === 'gzip') {
        try {
          raw = zlib.gunzipSync(raw, { maxOutputLength: maxBytes });
        } catch (err) {
          const isTooLarge =
            err instanceof RangeError ||
            (err as NodeJS.ErrnoException | null)?.code === 'ERR_BUFFER_TOO_LARGE';
          reject(isTooLarge ? new PvpPayloadTooLargeError() : new PvpInvalidJsonError());
          return;
        }
      }
      const text = raw.toString('utf8').trim();
      if (!text) {
        reject(new PvpInvalidJsonError());
        return;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          reject(new PvpInvalidJsonError());
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new PvpInvalidJsonError());
      }
    };

    const onError = (err: Error) => {
      fail(err);
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

function parseLimit(raw: string | null, fallback: number, max: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, n);
}

function parseMode(raw: string | null, fallback: PvpMode): PvpMode | null {
  if (!raw) return fallback;
  return VALID_PVP_MODES.has(raw as PvpMode) ? (raw as PvpMode) : null;
}

function parseSeason(raw: string | null): string {
  if (!raw) return PVP_DEFAULT_SEASON;
  const cleaned = raw.trim().slice(0, 16);
  return /^[A-Za-z0-9_-]+$/.test(cleaned) ? cleaned : PVP_DEFAULT_SEASON;
}

/**
 * Lightweight Phase-2-ready HTTP route adapter for `server/app.ts`.
 * Returns `true` if the request was handled by `/api/pvp/*`, `false` otherwise.
 *
 * Routes:
 * - `GET /api/pvp/leaderboard?mode=ranked_fair&season=S0&limit=50`
 * - `GET /api/pvp/history?mode=ranked_fair&mine=1&userId=...&limit=30`
 * - `GET /api/pvp/stats`
 * - `GET /api/pvp/fair-team`
 * - `PUT /api/pvp/fair-team`
 */
export async function handlePvpHttpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  store: PvpStore,
  options?: PvpHttpRouteOptions,
): Promise<boolean> {
  if (!pathname.startsWith('/api/pvp/')) return false;

  const method = (req.method ?? 'GET').toUpperCase();

  if (pathname === '/api/pvp/fair-team') {
    if (method !== 'GET' && method !== 'PUT') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
      return true;
    }

    const userId = options?.resolveCurrentUserId?.(req) ?? null;
    if (userId === null) {
      sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
      return true;
    }

    if (method === 'GET') {
      const record = store.getFairTeam(userId);
      sendJson(res, 200, {
        ok: true,
        builds: record.builds,
        updatedAt: record.updatedAt,
      });
      return true;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonObjectBody(req, PVP_FAIR_TEAM_MAX_BODY_BYTES);
    } catch (err) {
      if (err instanceof PvpPayloadTooLargeError) {
        sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE', message: '请求体大小超出限制' });
        return true;
      }
      sendJson(res, 400, { error: 'INVALID_JSON', message: '请求体 JSON 格式无效' });
      return true;
    }

    if (options?.recheckAuth) {
      if (!options.recheckAuth(req, res, userId)) return true;
    } else if ((options?.resolveCurrentUserId?.(req) ?? null) !== userId) {
      sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
      return true;
    }

    const validation = validateFairBuilds(body.builds);
    if (!validation.ok) {
      sendJson(res, 400, {
        error: 'INVALID_FAIR_TEAM',
        message: validation.errors[0]?.message ?? '公平天梯队伍配置无效',
        issues: validation.errors,
      });
      return true;
    }

    const sanitizedBuilds: PvpFairBuildEntry[] = validation.normalizedParty.map((pet) => ({
      speciesId: pet.speciesId,
      ...(pet.nickname ? { nickname: pet.nickname } : {}),
      gender: pet.gender,
      evs: { ...pet.evs },
      nature: pet.nature,
      skillIds: [...pet.skillIds],
      isShiny: Boolean(pet.isShiny),
      ...(pet.displaySpeciesId ? { displaySpeciesId: pet.displaySpeciesId } : {}),
    }));

    let saved: { builds: PvpFairBuildEntry[]; updatedAt: string };
    try {
      saved = store.saveFairTeam(userId, sanitizedBuilds, undefined, {
        assertSessionActive: options?.assertSessionInTx
          ? () => options.assertSessionInTx!(req, userId)
          : undefined,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'SessionAuthError') {
        const code = (err as { code?: string }).code === 'SESSION_REPLACED' ? 'SESSION_REPLACED' : 'UNAUTHORIZED';
        sendJson(res, 401, {
          error: code,
          message:
            code === 'SESSION_REPLACED'
              ? '你的账号已在另一处登录，当前连接已断开'
              : '请先登录账号',
        });
        return true;
      }
      throw err;
    }
    sendJson(res, 200, {
      ok: true,
      builds: saved.builds,
      updatedAt: saved.updatedAt,
    });
    return true;
  }

  if (method !== 'GET') {
    sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
    return true;
  }

  const url = new URL(req.url ?? pathname, 'http://localhost');

  if (pathname === '/api/pvp/leaderboard') {
    const mode = parseMode(url.searchParams.get('mode'), 'ranked_fair');
    if (!mode) {
      sendJson(res, 400, { error: 'INVALID_MODE', message: '无效的对战赛道' });
      return true;
    }
    const season = parseSeason(url.searchParams.get('season'));
    const limit = parseLimit(url.searchParams.get('limit'), 50, 100);
    const entries = store.getLeaderboard(mode, { season, limit });

    const currentUserId = options?.resolveCurrentUserId?.(req) ?? null;
    const selfRating =
      currentUserId !== null ? store.getRating(currentUserId, mode, season) : null;

    sendJson(res, 200, {
      mode,
      season,
      entries,
      selfRating,
    });
    return true;
  }

  if (pathname === '/api/pvp/history') {
    const rawMode = url.searchParams.get('mode');
    const mode = rawMode ? parseMode(rawMode, 'ranked_fair') : undefined;
    if (mode === null) {
      sendJson(res, 400, { error: 'INVALID_MODE', message: '无效的对战赛道' });
      return true;
    }
    const limit = parseLimit(url.searchParams.get('limit'), 30, 100);
    const mine = url.searchParams.get('mine') === '1';
    const rawUserId = url.searchParams.get('userId');

    let userId: number | undefined;
    if (mine) {
      const cur = options?.resolveCurrentUserId?.(req) ?? null;
      if (cur === null) {
        sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录后查看个人战绩' });
        return true;
      }
      userId = cur;
    } else if (rawUserId) {
      const parsed = Number.parseInt(rawUserId, 10);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        sendJson(res, 400, { error: 'INVALID_USER_ID', message: '无效的训练师编号' });
        return true;
      }
      userId = parsed;
    }

    const matches = store.getRecentMatches({
      ...(mode ? { mode } : {}),
      ...(userId !== undefined ? { userId } : {}),
      limit,
    });
    sendJson(res, 200, {
      mode: mode ?? 'all',
      matches,
    });
    return true;
  }

  if (pathname === '/api/pvp/stats') {
    const stats = options?.roomManager?.getStats() ?? {
      activeRooms: 0,
      waitingRooms: 0,
      queuedRankedFair: 0,
      queuedCasualFree: 0,
    };
    sendJson(res, 200, { season: PVP_DEFAULT_SEASON, ...stats });
    return true;
  }

  sendJson(res, 404, { error: 'NOT_FOUND' });
  return true;
}
