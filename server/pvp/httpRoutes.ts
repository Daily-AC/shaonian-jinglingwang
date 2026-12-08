import type http from 'node:http';
import type { PvpMode } from '../../shared/protocol.ts';
import { VALID_PVP_MODES } from '../../shared/protocol.ts';
import type { PvpRoomManager } from './roomManager.ts';
import { PVP_DEFAULT_SEASON, type PvpStore } from './store.ts';

export interface PvpHttpRouteOptions {
  roomManager?: PvpRoomManager;
  resolveCurrentUserId?: (req: http.IncomingMessage) => number | null;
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
 */
export function handlePvpHttpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  store: PvpStore,
  options?: PvpHttpRouteOptions,
): boolean {
  if (!pathname.startsWith('/api/pvp/')) return false;

  if (req.method !== 'GET') {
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
