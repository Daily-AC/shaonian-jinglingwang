import type { MapId } from '../src/data/types.ts';
import type { TownMirrorSnapshot, TownMirrorsResponse } from '../shared/protocol.ts';
import {
  TOWN_MIRROR_MAX_MIRRORS,
  TOWN_MIRROR_TARGET_TOTAL,
  isPrivateSoloMap,
  isTownMirrorAllowedMap,
} from '../shared/protocol.ts';
import type { AppDatabase, TownMirrorCandidateRecord } from './db.ts';

export const TOWN_MIRROR_CACHE_TTL_MS = 90_000;
const MIRROR_BUCKET_WINDOW_MS = 5 * 60_000;

function hashString32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export interface TownMirrorPoolOptions {
  db: Pick<AppDatabase, 'listTownMirrorCandidates'>;
  now?: () => number;
  cacheTtlMs?: number;
  targetTotal?: number;
  maxPoolSize?: number;
}

/**
 * Lightweight cached sampling pool of opted-in offline players for public town patrol.
 *
 * Hard isolation invariants:
 * - Strictly returns `[]` for private solo maps (`home`, `manor`) and single-player gyms/sanctuaries.
 * - Never registers mirrors into `WorldPresenceHub.clients` or any online counter.
 * - Always excludes the viewer (`viewerUserId`), every currently online real user (`onlineUserIds`),
 *   and any user who opted out via `allow_town_mirror = 0` (with immediate invalidation).
 * - Fills dynamic slots up to `targetTotal` (default 4, capped at `TOWN_MIRROR_MAX_MIRRORS = 3` mirrors)
 *   with live players strictly prioritized (>= targetTotal live humans yields 0 offline mirrors).
 */
export class TownMirrorPool {
  private readonly db: Pick<AppDatabase, 'listTownMirrorCandidates'>;
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly targetTotal: number;
  private readonly maxPoolSize: number;

  private cachedAtMs = -Infinity;
  private candidates: TownMirrorCandidateRecord[] = [];
  private readonly optedOutImmediate = new Set<number>();

  constructor(options: TownMirrorPoolOptions) {
    this.db = options.db;
    this.now = options.now ?? Date.now;
    this.cacheTtlMs = Math.max(1_000, Math.floor(options.cacheTtlMs ?? TOWN_MIRROR_CACHE_TTL_MS));
    this.targetTotal = Math.max(2, Math.min(6, Math.floor(options.targetTotal ?? TOWN_MIRROR_TARGET_TOTAL)));
    this.maxPoolSize = Math.max(16, Math.min(200, Math.floor(options.maxPoolSize ?? 120)));
  }

  /** Immediately reflect a user's privacy switch change without waiting for the cache TTL. */
  notifyPrivacyChanged(userId: number, allowTownMirror: boolean): void {
    if (!allowTownMirror) {
      this.optedOutImmediate.add(userId);
      this.candidates = this.candidates.filter((c) => c.userId !== userId);
    } else {
      this.optedOutImmediate.delete(userId);
      this.invalidate();
    }
  }

  /** Force next read to refresh from SQLite. */
  invalidate(): void {
    this.cachedAtMs = -Infinity;
  }

  private ensureFreshCandidates(nowMs: number): TownMirrorCandidateRecord[] {
    if (nowMs - this.cachedAtMs >= this.cacheTtlMs) {
      this.candidates = this.db.listTownMirrorCandidates(this.maxPoolSize);
      this.optedOutImmediate.clear();
      this.cachedAtMs = nowMs;
    }
    return this.candidates;
  }

  sampleForMap(params: {
    mapId: MapId;
    viewerUserId: number;
    /** All currently online real user IDs across the server (never show an online human as an offline mirror). */
    onlineUserIds: ReadonlySet<number>;
    /** Number of live real players currently visible on `mapId` (including the viewer). */
    onlineCountInMap: number;
  }): TownMirrorsResponse {
    const nowMs = this.now();
    const realOnlineInMap = Math.max(1, Math.floor(params.onlineCountInMap));

    if (isPrivateSoloMap(params.mapId) || !isTownMirrorAllowedMap(params.mapId)) {
      return {
        ok: true,
        mapId: params.mapId,
        targetTotal: this.targetTotal,
        onlineCount: realOnlineInMap,
        mirrors: [],
        serverTime: nowMs,
      };
    }

    const slotsNeeded = Math.min(
      TOWN_MIRROR_MAX_MIRRORS,
      Math.max(0, this.targetTotal - realOnlineInMap),
    );
    if (slotsNeeded <= 0) {
      return {
        ok: true,
        mapId: params.mapId,
        targetTotal: this.targetTotal,
        onlineCount: realOnlineInMap,
        mirrors: [],
        serverTime: nowMs,
      };
    }

    const pool = this.ensureFreshCandidates(nowMs);
    const eligible: TownMirrorCandidateRecord[] = [];
    for (const c of pool) {
      if (c.userId === params.viewerUserId) continue;
      if (this.optedOutImmediate.has(c.userId)) continue;
      if (params.onlineUserIds.has(c.userId)) continue;
      eligible.push(c);
    }

    if (eligible.length === 0) {
      return {
        ok: true,
        mapId: params.mapId,
        targetTotal: this.targetTotal,
        onlineCount: realOnlineInMap,
        mirrors: [],
        serverTime: nowMs,
      };
    }

    const bucket = Math.floor(nowMs / MIRROR_BUCKET_WINDOW_MS);
    const ranked = eligible
      .map((candidate) => ({
        candidate,
        sameMap: candidate.mapId === params.mapId ? 0 : 1,
        orderHash: hashString32(`${params.mapId}:${bucket}:${candidate.quwanId}`),
      }))
      .sort((a, b) => {
        if (a.sameMap !== b.sameMap) return a.sameMap - b.sameMap;
        return a.orderHash - b.orderHash;
      })
      .slice(0, slotsNeeded);

    const mirrors: TownMirrorSnapshot[] = ranked.map(({ candidate }) => ({
      mirrorId: `mirror_${candidate.quwanId}`,
      quwanId: candidate.quwanId,
      nickname: candidate.nickname,
      mapId: params.mapId,
      avatar: { ...candidate.avatar },
      lastActiveAt: candidate.lastActiveAt,
      totalPower: candidate.totalPower,
      badgeCount: candidate.badgeCount,
      seed: hashString32(`patrol:${params.mapId}:${candidate.quwanId}:${bucket}`),
    }));

    return {
      ok: true,
      mapId: params.mapId,
      targetTotal: this.targetTotal,
      onlineCount: realOnlineInMap,
      mirrors,
      serverTime: nowMs,
    };
  }
}
