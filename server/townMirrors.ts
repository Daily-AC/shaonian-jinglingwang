import type { MapId } from '../src/data/types.ts';
import type { TownMirrorSnapshot, TownMirrorsResponse } from '../shared/protocol.ts';
import {
  TOWN_MIRROR_MAX_MIRRORS,
  TOWN_MIRROR_TARGET_TOTAL,
  isPrivateSoloMap,
  isTownMirrorAllowedMap,
} from '../shared/protocol.ts';
import type { AppDatabase, TownMirrorCandidateRecord } from './db.ts';

export const MIRROR_BUCKET_WINDOW_MS = 5 * 60_000;
export const TOWN_MIRROR_CACHE_TTL_MS = MIRROR_BUCKET_WINDOW_MS;
const MAX_DIRTY_USERS_BEFORE_FULL_REFRESH = 16;
const MAX_TRACKED_DIRTY_USERS = 512;

function hashString32(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export interface TownMirrorPoolOptions {
  db: Pick<AppDatabase, 'listTownMirrorCandidates'> &
    Partial<Pick<AppDatabase, 'getTownMirrorCandidateForUser' | 'getTownMirrorPrefsRevision'>>;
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
  private readonly db: TownMirrorPoolOptions['db'];
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  private readonly targetTotal: number;
  private readonly maxPoolSize: number;

  private cachedAtMs = -Infinity;
  private cachedBucket = Number.NaN;
  private seenPrefsRevision = 0;
  private candidates: TownMirrorCandidateRecord[] = [];
  private readonly optedOutImmediate = new Set<number>();
  private readonly dirtyUsers = new Set<number>();

  constructor(options: TownMirrorPoolOptions) {
    this.db = options.db;
    this.now = options.now ?? Date.now;
    this.cacheTtlMs = Math.max(1_000, Math.floor(options.cacheTtlMs ?? TOWN_MIRROR_CACHE_TTL_MS));
    this.targetTotal = Math.max(2, Math.min(6, Math.floor(options.targetTotal ?? TOWN_MIRROR_TARGET_TOTAL)));
    this.maxPoolSize = Math.max(16, Math.min(200, Math.floor(options.maxPoolSize ?? 120)));
  }

  /** Immediately reflect a user's privacy switch change without waiting for the cache TTL. */
  notifyPrivacyChanged(userId: number, allowTownMirror: boolean): void {
    const dbPrefsRev = this.db.getTownMirrorPrefsRevision?.();
    if (dbPrefsRev !== undefined && dbPrefsRev === this.seenPrefsRevision + 1) {
      this.seenPrefsRevision = dbPrefsRev;
    }
    if (!allowTownMirror) {
      this.optedOutImmediate.add(userId);
      this.dirtyUsers.delete(userId);
      this.candidates = this.candidates.filter((c) => c.userId !== userId);
    } else {
      this.optedOutImmediate.delete(userId);
      if (this.cachedAtMs !== -Infinity && this.db.getTownMirrorCandidateForUser) {
        this.dirtyUsers.add(userId);
        if (this.dirtyUsers.size >= MAX_TRACKED_DIRTY_USERS) {
          this.invalidate();
        }
      } else {
        this.invalidate();
      }
    }
  }

  /**
   * Mark a user's save/appearance as updated so the next offline mirror read refreshes
   * only that user via PK lookup once they are offline, without busting the full pool cache.
   */
  notifyUserSaveChanged(userId: number): void {
    if (this.cachedAtMs === -Infinity) return;
    if (this.optedOutImmediate.has(userId)) return;
    if (!this.db.getTownMirrorCandidateForUser) return;
    this.dirtyUsers.add(userId);
    if (this.dirtyUsers.size >= MAX_TRACKED_DIRTY_USERS) {
      this.invalidate();
    }
  }

  /** Force next read to refresh from SQLite. */
  invalidate(): void {
    this.cachedAtMs = -Infinity;
    this.cachedBucket = Number.NaN;
    this.dirtyUsers.clear();
  }

  private refreshFullPool(nowMs: number, bucket: number, dbPrefsRev: number | undefined): TownMirrorCandidateRecord[] {
    this.candidates = this.db.listTownMirrorCandidates(this.maxPoolSize);
    this.optedOutImmediate.clear();
    this.dirtyUsers.clear();
    this.cachedAtMs = nowMs;
    this.cachedBucket = bucket;
    if (dbPrefsRev !== undefined) {
      this.seenPrefsRevision = dbPrefsRev;
    }
    return this.candidates;
  }

  private ensureFreshCandidates(
    nowMs: number,
    bucket: number,
    viewerUserId: number,
    onlineUserIds: ReadonlySet<number>,
  ): TownMirrorCandidateRecord[] {
    const dbPrefsRev = this.db.getTownMirrorPrefsRevision?.();
    const prefsDrifted =
      this.cachedAtMs !== -Infinity && dbPrefsRev !== undefined && dbPrefsRev !== this.seenPrefsRevision;
    const ttlExpired = nowMs - this.cachedAtMs >= this.cacheTtlMs;
    const bucketRotated = this.cacheTtlMs === MIRROR_BUCKET_WINDOW_MS && bucket !== this.cachedBucket;

    if (prefsDrifted || ttlExpired || bucketRotated) {
      return this.refreshFullPool(nowMs, bucket, dbPrefsRev);
    }

    if (this.dirtyUsers.size > 0 && this.db.getTownMirrorCandidateForUser) {
      const offlineDirty: number[] = [];
      for (const uid of this.dirtyUsers) {
        if (uid === viewerUserId) continue;
        if (onlineUserIds.has(uid)) continue;
        offlineDirty.push(uid);
      }
      if (offlineDirty.length > MAX_DIRTY_USERS_BEFORE_FULL_REFRESH) {
        return this.refreshFullPool(nowMs, bucket, dbPrefsRev);
      }
      if (offlineDirty.length > 0) {
        let addedOrUpdated = false;
        for (const uid of offlineDirty) {
          this.dirtyUsers.delete(uid);
          if (this.optedOutImmediate.has(uid)) continue;
          const fresh = this.db.getTownMirrorCandidateForUser(uid);
          const idx = this.candidates.findIndex((c) => c.userId === uid);
          if (idx >= 0) {
            this.candidates.splice(idx, 1);
          }
          if (fresh) {
            this.candidates.push(fresh);
            addedOrUpdated = true;
          }
        }
        if (addedOrUpdated) {
          this.candidates.sort((a, b) => {
            if (a.lastActiveAt === b.lastActiveAt) return a.userId - b.userId;
            return a.lastActiveAt > b.lastActiveAt ? -1 : 1;
          });
          if (this.candidates.length > this.maxPoolSize) {
            this.candidates.length = this.maxPoolSize;
          }
        }
      }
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

    const bucket = Math.floor(nowMs / MIRROR_BUCKET_WINDOW_MS);
    const pool = this.ensureFreshCandidates(nowMs, bucket, params.viewerUserId, params.onlineUserIds);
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
