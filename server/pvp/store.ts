import type { DatabaseSync } from 'node:sqlite';
import type { SpriteInstance } from '../../src/data/types.ts';
import type {
  PvpFairBuildEntry,
  PvpMatchRecord,
  PvpMode,
  PvpRatingNote,
  PvpRatingRecord,
} from '../../shared/protocol.ts';
import {
  PVP_BOT_DAILY_RATED_LIMIT,
  PVP_BOT_RATING_CAP,
  sanitizeNickname,
} from '../../shared/protocol.ts';

export const PVP_DEFAULT_SEASON = 'S0';
export const PVP_DEFAULT_RATING = 1000;
export const PVP_MIN_RATING = 100;
export const PVP_DEFAULT_ELO_K = 32;
export { PVP_BOT_RATING_CAP, PVP_BOT_DAILY_RATED_LIMIT };

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const CASUAL_MIRROR_CACHE_TTL_MS = 60_000;

/** Virtual bot accounts strictly use negative integer IDs (`< 0`). */
export function isBotUserId(userId: number): boolean {
  return Number.isInteger(userId) && userId < 0;
}

/**
 * Compute Beijing (UTC+8) natural day boundaries as ISO-8601 UTC strings
 * for deterministic daily rated-bot-match counting regardless of host OS timezone.
 */
export function getBeijingDayRangeIso(nowMs: number): {
  dayKey: string;
  startIso: string;
  endIso: string;
} {
  const bj = new Date(nowMs + BEIJING_OFFSET_MS);
  const y = bj.getUTCFullYear();
  const m = bj.getUTCMonth();
  const d = bj.getUTCDate();
  const startUtcMs = Date.UTC(y, m, d) - BEIJING_OFFSET_MS;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  const dayKey = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return {
    dayKey,
    startIso: new Date(startUtcMs).toISOString(),
    endIso: new Date(endUtcMs).toISOString(),
  };
}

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

export interface PvpMirrorFairSample {
  userId: number;
  nickname: string;
  builds: PvpFairBuildEntry[];
  updatedAt: string;
}

export interface PvpMirrorCasualSample {
  userId: number;
  nickname: string;
  party: SpriteInstance[];
  updatedAt: string;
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
  /** True when the opponent is a server mirror AI (p2UserId < 0). */
  isBot?: boolean;
  /** True when the match is a zero-rating town offline mirror spar. */
  isTownMirror?: boolean;
  /** True when the match was played in a private friend room (`roomCode !== null`). */
  isFriendRoom?: boolean;
  /** Explicit display name of the AI opponent for match history clarity. */
  botNickname?: string;
  /** Virtual rating of the AI opponent for Elo calculation (defaults to human rating). */
  botRating?: number;
}

export interface RecordMatchResult {
  match: PvpMatchRecord;
  p1Before: number;
  p1After: number;
  p1Delta: number;
  p2Before: number;
  p2After: number;
  p2Delta: number;
  ratingNote?: PvpRatingNote;
  dailyBotRatedUsed?: number;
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
 * Compute halved Elo adjustment for a low/mid-tier (`< 1300`) rated mirror-AI match:
 * - Win: `Math.max(1, Math.round(rawDelta * 0.5))`, capped at `PVP_BOT_RATING_CAP` (1300) without overflow.
 * - Loss: halved negative delta (`Math.min(-1, Math.round(rawDelta * 0.5))`), floored at `PVP_MIN_RATING`.
 * - Draw: `Math.round(rawDelta * 0.5)`, clamped to `[PVP_MIN_RATING, PVP_BOT_RATING_CAP]`.
 */
export function computeHalfBotElo(
  humanRating: number,
  botRating: number,
  scoreHuman: 1 | 0.5 | 0,
  kFactor = PVP_DEFAULT_ELO_K,
): { next: number; delta: number } {
  const expected = 1 / (1 + Math.pow(10, (botRating - humanRating) / 400));
  const rawDelta = Math.round(kFactor * (scoreHuman - expected));

  let adjusted: number;
  if (scoreHuman === 1) {
    adjusted = Math.max(1, Math.round(rawDelta * 0.5));
  } else if (scoreHuman === 0) {
    adjusted = Math.min(-1, Math.round(rawDelta * 0.5));
  } else {
    adjusted = Math.round(rawDelta * 0.5);
  }

  let next = humanRating + adjusted;
  if (scoreHuman === 1 || adjusted > 0) {
    next = Math.min(PVP_BOT_RATING_CAP, next);
  }
  next = Math.max(PVP_MIN_RATING, next);

  return {
    next,
    delta: next - humanRating,
  };
}

function getTableColumns(db: DatabaseSync, tableName: string): Set<string> {
  const rows = db.prepare(`PRAGMA main.table_info(${tableName})`).all() as Array<{ name?: string }>;
  const cols = new Set<string>();
  for (const r of rows) {
    if (typeof r.name === 'string') cols.add(r.name);
  }
  return cols;
}

/**
 * Initialize authoritative PVP SQLite tables idempotently on an existing `DatabaseSync`,
 * safely migrating legacy `pvp_matches` tables in-place without losing rows.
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
      created_at TEXT NOT NULL,
      is_bot INTEGER NOT NULL DEFAULT 0,
      bot_rated INTEGER NOT NULL DEFAULT 0,
      is_friend_room INTEGER NOT NULL DEFAULT 0,
      is_town_mirror INTEGER NOT NULL DEFAULT 0,
      bot_nickname TEXT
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

  // Idempotent column migration for existing databases created prior to mirror-AI support
  const cols = getTableColumns(db, 'pvp_matches');
  if (!cols.has('is_bot')) {
    db.exec('ALTER TABLE pvp_matches ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.has('bot_rated')) {
    db.exec('ALTER TABLE pvp_matches ADD COLUMN bot_rated INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.has('is_friend_room')) {
    db.exec('ALTER TABLE main.pvp_matches ADD COLUMN is_friend_room INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.has('is_town_mirror')) {
    db.exec('ALTER TABLE main.pvp_matches ADD COLUMN is_town_mirror INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.has('bot_nickname')) {
    db.exec('ALTER TABLE main.pvp_matches ADD COLUMN bot_nickname TEXT');
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_pvp_matches_bot_day
      ON pvp_matches(p1_user_id, is_bot, bot_rated, mode, created_at DESC);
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
  is_bot?: number | null;
  is_friend_room?: number | null;
  is_town_mirror?: number | null;
  bot_nickname?: string | null;
  p1_name?: string | null;
  p2_name?: string | null;
  p1_quwan?: string | null;
  p2_quwan?: string | null;
}

export class PvpStore {
  private readonly db: DatabaseSync;
  private readonly now: () => number;
  private casualSampleCache: { expiresAt: number; items: PvpMirrorCasualSample[] } | null = null;

  constructor(db: DatabaseSync, options?: { now?: () => number }) {
    this.db = db;
    this.now = options?.now ?? Date.now;
    initPvpSchema(this.db);
  }

  private hasTable(name: string): boolean {
    const row = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) as { name?: string } | undefined;
    return row?.name === name;
  }

  private hasUsersTable(): boolean {
    return this.hasTable('users');
  }

  /** At most three slots, no save payload. Version 0 identifies a deleted, still-empty slot. */
  getMirrorSlots(userId: number): ReadonlyMap<number, { version: number; retired: number }> {
    const rows = this.db.prepare(`
      SELECT slot_index, MAX(version) AS version, MAX(retired) AS retired FROM (
        SELECT slot_index, version, 0 AS retired FROM saves WHERE user_id = ?
        UNION ALL
        SELECT slot_index, 0, last_version FROM retired_save_slots WHERE user_id = ?
      ) GROUP BY slot_index
    `).all(userId, userId) as Array<{ slot_index: number; version: number; retired: number }>;
    return new Map(rows.map(row => [row.slot_index, { version: row.version, retired: row.retired }]));
  }

  getRating(
    userId: number,
    mode: PvpMode,
    season = PVP_DEFAULT_SEASON,
  ): PvpRatingRecord {
    if (isBotUserId(userId)) {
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

  /** Count how many rated mirror-AI `ranked_fair` matches `userId` has played on the Beijing calendar day of `nowMs`. */
  getDailyBotRatedCount(userId: number, nowMs = this.now()): number {
    if (isBotUserId(userId)) return 0;
    const { startIso, endIso } = getBeijingDayRangeIso(nowMs);
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM pvp_matches
         WHERE (p1_user_id = ? OR p2_user_id = ?)
           AND is_bot = 1
           AND bot_rated = 1
           AND mode = 'ranked_fair'
           AND created_at >= ?
           AND created_at < ?`,
      )
      .get(userId, userId, startIso, endIso) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  getDailyBotRatedRemaining(userId: number, nowMs = this.now()): number {
    return Math.max(0, PVP_BOT_DAILY_RATED_LIMIT - this.getDailyBotRatedCount(userId, nowMs));
  }

  /**
   * Persist completed match and atomically update eligible players' `pvp_ratings` rows.
   *
   * Isolation & scoring iron laws:
   * - Virtual bot IDs (`userId < 0`) are NEVER written to `pvp_ratings`.
   * - Private friend rooms (`isFriendRoom === true`) NEVER mutate `pvp_ratings` (`delta = 0`),
   *   even under `ranked_fair` rules.
   * - `casual_free` keeps `delta = 0` (tracks human wins/losses only).
   * - `ranked_fair` vs mirror AI:
   *   - Player Elo `>= 1300`: practice only (`delta = 0`, `ratingNote: 'bot_cap_1300'`).
   *   - Player Elo `< 1300`: first 3 rated AI games per Beijing day apply halved Elo
   *     (win capped at 1300, loss floored at 100); 4th+ game is practice only (`delta = 0`).
   */
  recordMatchAndUpdateRatings(input: RecordMatchInput): RecordMatchResult {
    const season = input.season ?? PVP_DEFAULT_SEASON;
    const createdAtMs = input.createdAt ? Date.parse(input.createdAt) : this.now();
    const effectiveNowMs = Number.isFinite(createdAtMs) ? createdAtMs : this.now();
    const createdAt = input.createdAt ?? new Date(effectiveNowMs).toISOString();
    const turns = Math.max(0, Math.floor(input.turns));
    const durationMs = Math.max(0, Math.floor(input.durationMs));
    const isBot = Boolean(input.isBot) || isBotUserId(input.p1UserId) || isBotUserId(input.p2UserId);
    const isTownMirror = Boolean(input.isTownMirror);
    const isFriendRoom = Boolean(input.isFriendRoom);
    const botNickname = isBot && input.botNickname ? input.botNickname.trim() : null;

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
      `INSERT INTO pvp_matches (
         id, mode, p1_user_id, p2_user_id, winner_user_id, turns, duration_ms, created_at,
         is_bot, bot_rated, is_friend_room, is_town_mirror, bot_nickname
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r1 = !isBotUserId(input.p1UserId)
        ? (selectRating.get(input.p1UserId, season, input.mode) as
            | { rating: number; wins: number; losses: number }
            | undefined)
        : undefined;
      const r2 = !isBotUserId(input.p2UserId)
        ? (selectRating.get(input.p2UserId, season, input.mode) as
            | { rating: number; wins: number; losses: number }
            | undefined)
        : undefined;

      const p1Before = isBotUserId(input.p1UserId)
        ? (input.botRating ?? PVP_DEFAULT_RATING)
        : (r1?.rating ?? PVP_DEFAULT_RATING);
      const p2Before = isBotUserId(input.p2UserId)
        ? (input.botRating ?? p1Before)
        : (r2?.rating ?? PVP_DEFAULT_RATING);

      const score1: 1 | 0.5 | 0 =
        input.winnerUserId === null
          ? 0.5
          : input.winnerUserId === input.p1UserId
            ? 1
            : 0;

      let p1After = p1Before;
      let p1Delta = 0;
      let p2After = p2Before;
      let p2Delta = 0;
      let botRated = 0;
      let ratingNote: PvpRatingNote | undefined;
      let dailyBotRatedUsed: number | undefined;
      let shouldUpsertP1 = false;
      let shouldUpsertP2 = false;

      if (isTownMirror) {
        // HARD ISOLATION: town offline mirror spars NEVER mutate `pvp_ratings` (delta = 0)
        // and NEVER consume daily ranked-AI rated quota.
        ratingNote = 'town_mirror';
        shouldUpsertP1 = false;
        shouldUpsertP2 = false;
      } else if (isFriendRoom) {
        // Private friend duels NEVER alter ladder Elo (`delta = 0`);
        // casual_free friend rooms still record friendly wins/losses at steady rating.
        ratingNote = 'friend_room';
        if (input.mode === 'casual_free') {
          shouldUpsertP1 = true;
          shouldUpsertP2 = input.p2UserId !== input.p1UserId;
        }
      } else if (isBot) {
        // Identify which seat is human (standard bot matches place human in p1, bot in p2)
        const humanIsP1 = !isBotUserId(input.p1UserId);
        const humanUserId = humanIsP1 ? input.p1UserId : input.p2UserId;
        const humanBefore = humanIsP1 ? p1Before : p2Before;
        const botRating = input.botRating ?? humanBefore;
        const scoreHuman: 1 | 0.5 | 0 = humanIsP1 ? score1 : (1 - score1) as 1 | 0.5 | 0;

        if (input.mode === 'casual_free') {
          ratingNote = 'casual_free';
          shouldUpsertP1 = humanIsP1;
          shouldUpsertP2 = !humanIsP1;
        } else if (humanBefore >= PVP_BOT_RATING_CAP) {
          // High-rank practice only: zero Elo change, zero daily rated consumption
          ratingNote = 'bot_cap_1300';
          dailyBotRatedUsed = this.getDailyBotRatedCount(humanUserId, effectiveNowMs);
        } else {
          const usedToday = this.getDailyBotRatedCount(humanUserId, effectiveNowMs);
          if (usedToday >= PVP_BOT_DAILY_RATED_LIMIT) {
            ratingNote = 'bot_daily_limit';
            dailyBotRatedUsed = usedToday;
          } else {
            const half = computeHalfBotElo(humanBefore, botRating, scoreHuman);
            botRated = 1;
            ratingNote = 'bot_half';
            dailyBotRatedUsed = usedToday + 1;
            if (humanIsP1) {
              p1After = half.next;
              p1Delta = half.delta;
              shouldUpsertP1 = true;
            } else {
              p2After = half.next;
              p2Delta = half.delta;
              shouldUpsertP2 = true;
            }
          }
        }
      } else {
        // Standard human-vs-human match
        const elo =
          input.mode === 'ranked_fair'
            ? computeEloDelta(p1Before, p2Before, score1)
            : { nextA: p1Before, nextB: p2Before, deltaA: 0, deltaB: 0 };
        p1After = elo.nextA;
        p1Delta = elo.deltaA;
        p2After = elo.nextB;
        p2Delta = elo.deltaB;
        shouldUpsertP1 = true;
        shouldUpsertP2 = input.p2UserId !== input.p1UserId;
      }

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
        isBot ? 1 : 0,
        botRated,
        isFriendRoom ? 1 : 0,
        isTownMirror ? 1 : 0,
        botNickname,
      );

      if (shouldUpsertP1 && !isBotUserId(input.p1UserId)) {
        upsertRating.run(
          input.p1UserId,
          season,
          input.mode,
          p1After,
          p1Wins,
          p1Losses,
          createdAt,
        );
      }

      if (shouldUpsertP2 && !isBotUserId(input.p2UserId)) {
        upsertRating.run(
          input.p2UserId,
          season,
          input.mode,
          p2After,
          p2Wins,
          p2Losses,
          createdAt,
        );
      }

      this.db.exec('COMMIT');

      const match: PvpMatchRecord = {
        id: input.id,
        mode: input.mode,
        p1UserId: input.p1UserId,
        p2UserId: input.p2UserId,
        winnerUserId: input.winnerUserId,
        turns,
        durationMs,
        createdAt,
        ...(isBot ? { isBot: true } : {}),
        ...(isTownMirror ? { isTownMirror: true } : {}),
        ...(isFriendRoom ? { isFriendRoom: true } : {}),
        ...(botNickname ? { botNickname } : {}),
      };

      return {
        match,
        p1Before,
        p1After,
        p1Delta,
        p2Before,
        p2After,
        p2Delta,
        ...(ratingNote ? { ratingNote } : {}),
        ...(dailyBotRatedUsed !== undefined ? { dailyBotRatedUsed } : {}),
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
         WHERE r.season = ? AND r.mode = ? AND r.user_id > 0
         ORDER BY r.rating DESC, r.wins DESC, r.losses ASC, r.user_id ASC
         LIMIT ?`
      : `SELECT user_id, season, mode, rating, wins, losses, updated_at
         FROM pvp_ratings
         WHERE season = ? AND mode = ? AND user_id > 0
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
                m.is_bot, m.is_friend_room, m.is_town_mirror, m.bot_nickname,
                u1.display_name AS p1_name, u1.quwan_id AS p1_quwan,
                u2.display_name AS p2_name, u2.quwan_id AS p2_quwan
         FROM pvp_matches m
         LEFT JOIN users u1 ON u1.id = m.p1_user_id
         LEFT JOIN users u2 ON u2.id = m.p2_user_id
         ${whereSql}
         ORDER BY m.created_at DESC, m.rowid DESC
         LIMIT ?`
      : `SELECT m.id, m.mode, m.p1_user_id, m.p2_user_id, m.winner_user_id,
                m.turns, m.duration_ms, m.created_at,
                m.is_bot, m.is_friend_room, m.is_town_mirror, m.bot_nickname
         FROM pvp_matches m
         ${whereSql}
         ORDER BY m.created_at DESC, m.rowid DESC
         LIMIT ?`;

    const rows = this.db.prepare(sql).all(...params) as unknown as RawMatchRow[];
    return rows.map((row) => {
      const isBot = row.is_bot === 1 || isBotUserId(row.p1_user_id) || isBotUserId(row.p2_user_id);
      const isFriendRoom = row.is_friend_room === 1;
      const isTownMirror = row.is_town_mirror === 1;
      const storedBotName = row.bot_nickname?.trim() || undefined;
      const p1IsBot = isBotUserId(row.p1_user_id);
      const p2IsBot = isBotUserId(row.p2_user_id) || (isBot && !p1IsBot);

      return {
        id: row.id,
        mode: row.mode === 'casual_free' ? 'casual_free' : 'ranked_fair',
        p1UserId: row.p1_user_id,
        p2UserId: row.p2_user_id,
        winnerUserId: row.winner_user_id,
        turns: row.turns,
        durationMs: row.duration_ms,
        createdAt: row.created_at,
        ...(isBot ? { isBot: true } : {}),
        ...(isTownMirror ? { isTownMirror: true } : {}),
        ...(isFriendRoom ? { isFriendRoom: true } : {}),
        ...(storedBotName ? { botNickname: storedBotName } : {}),
        p1Nickname: p1IsBot
          ? (storedBotName ?? '【镜像AI】联盟守门员')
          : (row.p1_name?.trim() || `训练师 #${row.p1_user_id}`),
        p2Nickname: p2IsBot
          ? (storedBotName ?? '【镜像AI】联盟守门员')
          : (row.p2_name?.trim() || `训练师 #${row.p2_user_id}`),
        p1QuwanId: p1IsBot ? 'AI' : (row.p1_quwan?.trim() || String(row.p1_user_id)),
        p2QuwanId: p2IsBot ? 'AI' : (row.p2_quwan?.trim() || String(row.p2_user_id)),
      };
    });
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

  /** Sample recent real players' `ranked_fair` teams for mirror-AI roster cloning (excluding `excludeUserId`). */
  sampleFairTeamSnapshots(excludeUserId: number, limit = 20): PvpMirrorFairSample[] {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const joinUsers = this.hasUsersTable();
    const sql = joinUsers
      ? `SELECT ft.user_id, ft.builds_json, ft.updated_at, u.display_name
         FROM pvp_fair_teams ft
         LEFT JOIN users u ON u.id = ft.user_id
         WHERE ft.user_id != ? AND ft.user_id > 0
         ORDER BY ft.updated_at DESC
         LIMIT ?`
      : `SELECT user_id, builds_json, updated_at
         FROM pvp_fair_teams
         WHERE user_id != ? AND user_id > 0
         ORDER BY updated_at DESC
         LIMIT ?`;

    const rows = this.db.prepare(sql).all(excludeUserId, safeLimit) as Array<{
      user_id: number;
      builds_json: string;
      updated_at: string;
      display_name?: string | null;
    }>;

    const out: PvpMirrorFairSample[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.builds_json) as unknown;
        if (!Array.isArray(parsed) || parsed.length === 0) continue;
        const nickname = sanitizeNickname(
          row.display_name?.trim() || `训练师#${row.user_id}`,
          `训练师#${row.user_id}`,
        );
        out.push({
          userId: row.user_id,
          nickname,
          builds: parsed as PvpFairBuildEntry[],
          updatedAt: row.updated_at,
        });
      } catch {
        // skip malformed rows safely
      }
    }
    return out;
  }

  /**
   * Sample recent real players' `saves.party` snapshots for `casual_free` mirror matching.
   * Uses a short 60s in-memory cache to avoid repeated full-table JSON parsing under SQLite.
   */
  sampleCasualSaveParties(excludeUserId: number, limit = 24): PvpMirrorCasualSample[] {
    if (!this.hasTable('saves')) return [];
    const nowMs = this.now();
    if (!this.casualSampleCache || this.casualSampleCache.expiresAt <= nowMs) {
      const rows = this.db
        .prepare(
          `SELECT s.user_id, s.player_name, s.payload_json, s.updated_at
           FROM saves s
           WHERE s.user_id > 0
           ORDER BY s.updated_at DESC
           LIMIT 48`,
        )
        .all() as Array<{
          user_id: number;
          player_name: string;
          payload_json: string;
          updated_at: string;
        }>;

      const dedupByUser = new Map<number, PvpMirrorCasualSample>();
      for (const row of rows) {
        if (dedupByUser.has(row.user_id)) continue;
        try {
          const parsed = JSON.parse(row.payload_json) as { party?: unknown };
          if (!Array.isArray(parsed?.party) || parsed.party.length === 0) continue;
          const nickname = sanitizeNickname(row.player_name, `训练师#${row.user_id}`);
          dedupByUser.set(row.user_id, {
            userId: row.user_id,
            nickname,
            party: parsed.party as SpriteInstance[],
            updatedAt: row.updated_at,
          });
        } catch {
          // skip corrupt save JSON safely
        }
      }
      this.casualSampleCache = {
        expiresAt: nowMs + CASUAL_MIRROR_CACHE_TTL_MS,
        items: Array.from(dedupByUser.values()),
      };
    }

    const safeLimit = Math.max(1, Math.min(48, Math.floor(limit)));
    return this.casualSampleCache.items
      .filter((item) => item.userId !== excludeUserId)
      .slice(0, safeLimit);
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
