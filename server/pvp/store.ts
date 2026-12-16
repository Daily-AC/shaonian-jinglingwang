import type { DatabaseSync } from 'node:sqlite';
import type {
  PvpFairBuildEntry,
  PvpMatchRecord,
  PvpMode,
  PvpRatingRecord,
} from '../../shared/protocol.ts';

export const PVP_DEFAULT_SEASON = 'S0';
export const PVP_DEFAULT_RATING = 1000;
export const PVP_MIN_RATING = 100;
export const PVP_DEFAULT_ELO_K = 32;

export interface PvpLeaderboardEntry extends PvpRatingRecord {
  rank: number;
  nickname: string;
  quwanId: string;
  winRate: number;
}

export interface PvpMatchHistoryEntry extends PvpMatchRecord {
  p1Nickname: string;
  p2Nickname: string;
  p1QuwanId: string;
  p2QuwanId: string;
}

export interface PvpFairTeamRecord {
  builds: PvpFairBuildEntry[];
  updatedAt: string | null;
}

export interface RecordMatchInput {
  id: string;
  mode: PvpMode;
  season?: string;
  p1UserId: number;
  p2UserId: number;
  winnerUserId: number | null;
  turns: number;
  durationMs: number;
  createdAt?: string;
}

export interface RecordMatchResult {
  match: PvpMatchRecord;
  p1Before: number;
  p1After: number;
  p1Delta: number;
  p2Before: number;
  p2After: number;
  p2Delta: number;
}

/**
 * Compute standard Elo rating update for a head-to-head match.
 * `scoreA`: `1` = A wins, `0.5` = draw, `0` = B wins.
 */
export function computeEloDelta(
  ratingA: number,
  ratingB: number,
  scoreA: 1 | 0.5 | 0,
  kFactor = PVP_DEFAULT_ELO_K,
): { nextA: number; nextB: number; deltaA: number; deltaB: number } {
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  const expectedB = 1 - expectedA;
  const scoreB = 1 - scoreA;

  const rawDeltaA = Math.round(kFactor * (scoreA - expectedA));
  const rawDeltaB = Math.round(kFactor * (scoreB - expectedB));

  const nextA = Math.max(PVP_MIN_RATING, ratingA + rawDeltaA);
  const nextB = Math.max(PVP_MIN_RATING, ratingB + rawDeltaB);

  return {
    nextA,
    nextB,
    deltaA: nextA - ratingA,
    deltaB: nextB - ratingB,
  };
}

/**
 * Initialize authoritative PVP SQLite tables idempotently on an existing `DatabaseSync`.
 */
export function initPvpSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pvp_matches (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      p1_user_id INTEGER NOT NULL,
      p2_user_id INTEGER NOT NULL,
      winner_user_id INTEGER,
      turns INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pvp_matches_created ON pvp_matches(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pvp_matches_mode_created ON pvp_matches(mode, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pvp_matches_p1 ON pvp_matches(p1_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pvp_matches_p2 ON pvp_matches(p2_user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS pvp_ratings (
      user_id INTEGER NOT NULL,
      season TEXT NOT NULL,
      mode TEXT NOT NULL,
      rating INTEGER NOT NULL DEFAULT 1000,
      wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, season, mode)
    );
    CREATE INDEX IF NOT EXISTS idx_pvp_ratings_rank
      ON pvp_ratings(season, mode, rating DESC, wins DESC, losses ASC);

    CREATE TABLE IF NOT EXISTS pvp_fair_teams (
      user_id INTEGER PRIMARY KEY,
      builds_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

interface RawRatingRow {
  user_id: number;
  season: string;
  mode: string;
  rating: number;
  wins: number;
  losses: number;
  updated_at: string;
}

interface RawLeaderboardRow extends RawRatingRow {
  display_name?: string | null;
  quwan_id?: string | null;
}

interface RawMatchRow {
  id: string;
  mode: string;
  p1_user_id: number;
  p2_user_id: number;
  winner_user_id: number | null;
  turns: number;
  duration_ms: number;
  created_at: string;
  p1_name?: string | null;
  p2_name?: string | null;
  p1_quwan?: string | null;
  p2_quwan?: string | null;
}

export class PvpStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(db: DatabaseSync, options?: { now?: () => number }) {
    this.db = db;
    this.now = options?.now ?? Date.now;
    initPvpSchema(this.db);
  }

  private hasUsersTable(): boolean {
    const row = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
      .get() as { name?: string } | undefined;
    return row?.name === 'users';
  }

  getRating(
    userId: number,
    mode: PvpMode,
    season = PVP_DEFAULT_SEASON,
  ): PvpRatingRecord {
    const row = this.db
      .prepare(
        `SELECT user_id, season, mode, rating, wins, losses, updated_at
         FROM pvp_ratings
         WHERE user_id = ? AND season = ? AND mode = ?`,
      )
      .get(userId, season, mode) as RawRatingRow | undefined;

    if (!row) {
      return {
        userId,
        season,
        mode,
        rating: PVP_DEFAULT_RATING,
        wins: 0,
        losses: 0,
        updatedAt: new Date(this.now()).toISOString(),
      };
    }

    return {
      userId: row.user_id,
      season: row.season,
      mode: row.mode === 'casual_free' ? 'casual_free' : 'ranked_fair',
      rating: row.rating,
      wins: row.wins,
      losses: row.losses,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Persist completed match and atomically update both players' `pvp_ratings` rows.
   * Elo rating changes apply to `ranked_fair`; `casual_free` tracks wins/losses at steady rating.
   */
  recordMatchAndUpdateRatings(input: RecordMatchInput): RecordMatchResult {
    const season = input.season ?? PVP_DEFAULT_SEASON;
    const createdAt = input.createdAt ?? new Date(this.now()).toISOString();
    const turns = Math.max(0, Math.floor(input.turns));
    const durationMs = Math.max(0, Math.floor(input.durationMs));

    const selectRating = this.db.prepare(
      `SELECT rating, wins, losses FROM pvp_ratings WHERE user_id = ? AND season = ? AND mode = ?`,
    );
    const upsertRating = this.db.prepare(
      `INSERT INTO pvp_ratings (user_id, season, mode, rating, wins, losses, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, season, mode) DO UPDATE SET
         rating = excluded.rating,
         wins = excluded.wins,
         losses = excluded.losses,
         updated_at = excluded.updated_at`,
    );
    const insertMatch = this.db.prepare(
      `INSERT INTO pvp_matches (id, mode, p1_user_id, p2_user_id, winner_user_id, turns, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r1 = selectRating.get(input.p1UserId, season, input.mode) as
        | { rating: number; wins: number; losses: number }
        | undefined;
      const r2 = selectRating.get(input.p2UserId, season, input.mode) as
        | { rating: number; wins: number; losses: number }
        | undefined;

      const p1Before = r1?.rating ?? PVP_DEFAULT_RATING;
      const p2Before = r2?.rating ?? PVP_DEFAULT_RATING;

      const score1: 1 | 0.5 | 0 =
        input.winnerUserId === null
          ? 0.5
          : input.winnerUserId === input.p1UserId
            ? 1
            : 0;

      const elo =
        input.mode === 'ranked_fair'
          ? computeEloDelta(p1Before, p2Before, score1)
          : { nextA: p1Before, nextB: p2Before, deltaA: 0, deltaB: 0 };

      const p1Wins = (r1?.wins ?? 0) + (score1 === 1 ? 1 : 0);
      const p1Losses = (r1?.losses ?? 0) + (score1 === 0 ? 1 : 0);
      const p2Wins = (r2?.wins ?? 0) + (score1 === 0 ? 1 : 0);
      const p2Losses = (r2?.losses ?? 0) + (score1 === 1 ? 1 : 0);

      insertMatch.run(
        input.id,
        input.mode,
        input.p1UserId,
        input.p2UserId,
        input.winnerUserId,
        turns,
        durationMs,
        createdAt,
      );

      upsertRating.run(
        input.p1UserId,
        season,
        input.mode,
        elo.nextA,
        p1Wins,
        p1Losses,
        createdAt,
      );

      if (input.p2UserId !== input.p1UserId) {
        upsertRating.run(
          input.p2UserId,
          season,
          input.mode,
          elo.nextB,
          p2Wins,
          p2Losses,
          createdAt,
        );
      }

      this.db.exec('COMMIT');

      return {
        match: {
          id: input.id,
          mode: input.mode,
          p1UserId: input.p1UserId,
          p2UserId: input.p2UserId,
          winnerUserId: input.winnerUserId,
          turns,
          durationMs,
          createdAt,
        },
        p1Before,
        p1After: elo.nextA,
        p1Delta: elo.deltaA,
        p2Before,
        p2After: elo.nextB,
        p2Delta: elo.deltaB,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  getLeaderboard(
    mode: PvpMode,
    options?: { season?: string; limit?: number },
  ): PvpLeaderboardEntry[] {
    const season = options?.season ?? PVP_DEFAULT_SEASON;
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 50)));
    const joinUsers = this.hasUsersTable();

    const sql = joinUsers
      ? `SELECT r.user_id, r.season, r.mode, r.rating, r.wins, r.losses, r.updated_at,
                u.display_name, u.quwan_id
         FROM pvp_ratings r
         LEFT JOIN users u ON u.id = r.user_id
         WHERE r.season = ? AND r.mode = ?
         ORDER BY r.rating DESC, r.wins DESC, r.losses ASC, r.user_id ASC
         LIMIT ?`
      : `SELECT user_id, season, mode, rating, wins, losses, updated_at
         FROM pvp_ratings
         WHERE season = ? AND mode = ?
         ORDER BY rating DESC, wins DESC, losses ASC, user_id ASC
         LIMIT ?`;

    const rows = this.db.prepare(sql).all(season, mode, limit) as unknown as RawLeaderboardRow[];
    return rows.map((row, idx) => {
      const total = row.wins + row.losses;
      return {
        rank: idx + 1,
        userId: row.user_id,
        season: row.season,
        mode: row.mode === 'casual_free' ? 'casual_free' : 'ranked_fair',
        rating: row.rating,
        wins: row.wins,
        losses: row.losses,
        updatedAt: row.updated_at,
        nickname: row.display_name?.trim() || `训练师 #${row.user_id}`,
        quwanId: row.quwan_id?.trim() || String(row.user_id),
        winRate: total > 0 ? Math.round((row.wins / total) * 1000) / 10 : 0,
      };
    });
  }

  getRecentMatches(options?: {
    userId?: number;
    mode?: PvpMode;
    limit?: number;
  }): PvpMatchHistoryEntry[] {
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 30)));
    const joinUsers = this.hasUsersTable();

    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (options?.mode) {
      clauses.push('m.mode = ?');
      params.push(options.mode);
    }
    if (typeof options?.userId === 'number' && Number.isInteger(options.userId)) {
      clauses.push('(m.p1_user_id = ? OR m.p2_user_id = ?)');
      params.push(options.userId, options.userId);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);

    const sql = joinUsers
      ? `SELECT m.id, m.mode, m.p1_user_id, m.p2_user_id, m.winner_user_id,
                m.turns, m.duration_ms, m.created_at,
                u1.display_name AS p1_name, u1.quwan_id AS p1_quwan,
                u2.display_name AS p2_name, u2.quwan_id AS p2_quwan
         FROM pvp_matches m
         LEFT JOIN users u1 ON u1.id = m.p1_user_id
         LEFT JOIN users u2 ON u2.id = m.p2_user_id
         ${whereSql}
         ORDER BY m.created_at DESC, m.rowid DESC
         LIMIT ?`
      : `SELECT m.id, m.mode, m.p1_user_id, m.p2_user_id, m.winner_user_id,
                m.turns, m.duration_ms, m.created_at
         FROM pvp_matches m
         ${whereSql}
         ORDER BY m.created_at DESC, m.rowid DESC
         LIMIT ?`;

    const rows = this.db.prepare(sql).all(...params) as unknown as RawMatchRow[];
    return rows.map((row) => ({
      id: row.id,
      mode: row.mode === 'casual_free' ? 'casual_free' : 'ranked_fair',
      p1UserId: row.p1_user_id,
      p2UserId: row.p2_user_id,
      winnerUserId: row.winner_user_id,
      turns: row.turns,
      durationMs: row.duration_ms,
      createdAt: row.created_at,
      p1Nickname: row.p1_name?.trim() || `训练师 #${row.p1_user_id}`,
      p2Nickname: row.p2_name?.trim() || `训练师 #${row.p2_user_id}`,
      p1QuwanId: row.p1_quwan?.trim() || String(row.p1_user_id),
      p2QuwanId: row.p2_quwan?.trim() || String(row.p2_user_id),
    }));
  }

  getFairTeam(userId: number): PvpFairTeamRecord {
    const row = this.db
      .prepare('SELECT builds_json, updated_at FROM pvp_fair_teams WHERE user_id = ? LIMIT 1')
      .get(userId) as { builds_json: string; updated_at: string } | undefined;

    if (!row) {
      return { builds: [], updatedAt: null };
    }

    try {
      const parsed = JSON.parse(row.builds_json) as unknown;
      if (Array.isArray(parsed)) {
        return {
          builds: parsed as PvpFairBuildEntry[],
          updatedAt: row.updated_at,
        };
      }
    } catch {
      // fall through to empty default if JSON is somehow malformed
    }
    return { builds: [], updatedAt: null };
  }

  saveFairTeam(
    userId: number,
    builds: PvpFairBuildEntry[],
    nowIso?: string,
    opts?: { assertSessionActive?: () => void },
  ): { builds: PvpFairBuildEntry[]; updatedAt: string } {
    const updatedAt = nowIso ?? new Date(this.now()).toISOString();
    const buildsJson = JSON.stringify(builds);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      opts?.assertSessionActive?.();
      this.db
        .prepare(
          `INSERT INTO pvp_fair_teams (user_id, builds_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             builds_json = excluded.builds_json,
             updated_at = excluded.updated_at`,
        )
        .run(userId, buildsJson, updatedAt);
      this.db.exec('COMMIT');
      return { builds, updatedAt };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw err;
    }
  }
}
