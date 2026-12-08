import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SaveSlot } from '../src/data/types.ts';
import type {
  AuthUser,
  FeedbackAttachmentMeta,
  FeedbackCategory,
  FeedbackItemRecord,
  SaveConflictResponse,
  SaveSlotSummary,
  SaveSlotsTuple,
  TelemetryClientErrorSample,
  TelemetryEventName,
  TelemetryEventStat,
  TelemetrySummaryData,
} from '../shared/protocol.ts';
import {
  TELEMETRY_FUNNEL_STEPS,
  parseSlotIndex,
  validatePassword,
  validateQuwanId,
  validateUsername,
} from '../shared/protocol.ts';
import { initOpsSchema } from './ops/schema.ts';
import { initPvpSchema } from './pvp/store.ts';
import { initQuotaSchema } from './quota/store.ts';

const SCRYPT_KEY_LEN = 64;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LEN);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const saltHex = parts[1];
  const keyHex = parts[2];
  if (!saltHex || !keyHex) return false;
  if (!/^[0-9a-f]{32}$/i.test(saltHex) || !/^[0-9a-f]{128}$/i.test(keyHex)) {
    return false;
  }
  const salt = Buffer.from(saltHex, 'hex');
  const expectedKey = Buffer.from(keyHex, 'hex');
  const actualKey = crypto.scryptSync(password, salt, SCRYPT_KEY_LEN);
  if (actualKey.length !== expectedKey.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualKey, expectedKey);
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export type CreateUserResult =
  | { ok: true; user: AuthUser }
  | { ok: false; status: 400 | 409; error: string; message: string };

export type UpsertSaveResult =
  | { ok: true; slotIndex: 0 | 1 | 2; version: number; updatedAt: string }
  | { ok: false; conflict: SaveConflictResponse };

export interface InsertFeedbackInput {
  userId?: number | null;
  quwanId?: string | null;
  nickname?: string | null;
  category: FeedbackCategory;
  message: string;
  mapId?: string | null;
  tutorialStep?: number | null;
  viewport?: string | null;
  userAgent?: string | null;
  recentErrors?: string[];
  attachments?: FeedbackAttachmentMeta[];
}

export interface TelemetryBatchItem {
  eventName: TelemetryEventName;
  mapId?: string | null;
  tutorialStep?: number | null;
  metaJson?: string | null;
}

export interface InsertTelemetryBatchInput {
  sessionId: string;
  userId?: number | null;
  quwanId?: string | null;
  events: TelemetryBatchItem[];
}

interface FeedbackRow {
  id: number;
  created_at: string;
  user_id: number | null;
  quwan_id: string | null;
  nickname: string | null;
  category: string;
  message: string;
  map_id: string | null;
  tutorial_step: number | null;
  viewport: string | null;
  user_agent: string | null;
  recent_errors: string | null;
  attachments_json?: string | null;
  status: string;
}

interface TelemetryEventStatRow {
  event_name: string;
  count: number;
  unique_sessions: number;
  last_24h_count: number | null;
}

interface TelemetryTotalsRow {
  total_events: number;
  total_last_24h: number | null;
  unique_sessions: number;
}

interface TelemetryErrorRow {
  id: number;
  created_at: string;
  session_id: string;
  quwan_id: string | null;
  map_id: string | null;
  tutorial_step: number | null;
  meta_json: string | null;
}

interface UserRow {
  id: number;
  quwan_id: string;
  username: string;
  display_name: string;
  password_hash: string;
}

interface SaveMetaRow {
  slot_index: number;
  version: number;
  player_name: string;
  server_name: string;
  map_id: string;
  starter_id: string;
  pearls: number;
  badge_count: number;
  updated_at: string;
}

interface SaveFullRow {
  version: number;
  updated_at: string;
  payload_json: string;
}

export class AppDatabase {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  constructor(dbPath: string, now: () => number = Date.now) {
    this.now = now;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath, { timeout: 5000 });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
    `);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quwan_id TEXT NOT NULL UNIQUE,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS saves (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        slot_index INTEGER NOT NULL CHECK (slot_index IN (0, 1, 2)),
        version INTEGER NOT NULL DEFAULT 1,
        player_name TEXT NOT NULL,
        server_name TEXT NOT NULL,
        map_id TEXT NOT NULL,
        starter_id TEXT NOT NULL,
        pearls INTEGER NOT NULL DEFAULT 0,
        badge_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (user_id, slot_index)
      );

      CREATE TABLE IF NOT EXISTS feedback_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        user_id INTEGER,
        quwan_id TEXT,
        nickname TEXT,
        category TEXT NOT NULL CHECK (category IN ('ui', 'bug', 'suggestion', 'praise')),
        message TEXT NOT NULL,
        map_id TEXT,
        tutorial_step INTEGER,
        viewport TEXT,
        user_agent TEXT,
        recent_errors TEXT,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'open'
      );
      CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback_items(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback_items(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS telemetry_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        session_id TEXT NOT NULL,
        user_id INTEGER,
        quwan_id TEXT,
        event_name TEXT NOT NULL,
        map_id TEXT,
        tutorial_step INTEGER,
        meta_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_telemetry_created_at ON telemetry_events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_telemetry_event_created ON telemetry_events(event_name, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_telemetry_session ON telemetry_events(session_id);
    `);

    // Idempotent online migration for existing databases created before screenshot attachments
    const fbCols = this.db.prepare('PRAGMA table_info(feedback_items)').all() as Array<{ name: string }>;
    if (!fbCols.some((c) => c.name === 'attachments_json')) {
      this.db.exec("ALTER TABLE feedback_items ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'");
    }

    // v0.4 feature schemas (idempotent CREATE TABLE IF NOT EXISTS)
    initPvpSchema(this.db);
    initQuotaSchema(this.db);
    initOpsSchema(this.db);
  }

  getRawDb(): DatabaseSync {
    return this.db;
  }

  close(): void {
    this.db.close();
  }

  private generateUniqueQuwanId(): string {
    const stmt = this.db.prepare('SELECT 1 FROM users WHERE quwan_id = ? OR username = ?');
    for (let attempt = 0; attempt < 64; attempt++) {
      const candidate = String(crypto.randomInt(10_000_000, 100_000_000));
      const existing = stmt.get(candidate, candidate);
      if (!existing) {
        return candidate;
      }
    }
    throw new Error('Failed to allocate unique 8-digit quwanId');
  }

  createUser(input: {
    username: unknown;
    password: unknown;
    preferredQuwanId?: unknown;
  }): CreateUserResult {
    const usernameRes = validateUsername(input.username);
    if (!usernameRes.ok) {
      return { ok: false, status: 400, error: 'INVALID_USERNAME', message: usernameRes.error };
    }
    const passwordRes = validatePassword(input.password);
    if (!passwordRes.ok) {
      return { ok: false, status: 400, error: 'INVALID_PASSWORD', message: passwordRes.error };
    }

    const username = usernameRes.value;
    let quwanId: string;

    if (input.preferredQuwanId !== undefined && input.preferredQuwanId !== '') {
      const qidRes = validateQuwanId(input.preferredQuwanId);
      if (!qidRes.ok) {
        return { ok: false, status: 400, error: 'INVALID_QUWAN_ID', message: qidRes.error };
      }
      quwanId = qidRes.value;
    } else {
      quwanId = this.generateUniqueQuwanId();
    }

    const passwordHash = hashPassword(passwordRes.value);
    const createdAt = new Date(this.now()).toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const dupUser = this.db
        .prepare('SELECT id, username, quwan_id FROM users WHERE username = ? OR quwan_id = ?')
        .get(username, username);
      if (dupUser) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'USERNAME_TAKEN',
          message: '该账号名已被注册，请更换后再试',
        };
      }

      const dupQid = this.db
        .prepare('SELECT id FROM users WHERE quwan_id = ? OR (username = ? AND ? != ?)')
        .get(quwanId, quwanId, username, quwanId);
      if (dupQid) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error: 'QUWAN_ID_TAKEN',
          message: '该趣丸号已被占用',
        };
      }

      const insert = this.db.prepare(`
        INSERT INTO users (quwan_id, username, display_name, password_hash, created_at, last_login_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const info = insert.run(quwanId, username, username, passwordHash, createdAt, createdAt);
      this.db.exec('COMMIT');

      const id = Number(info.lastInsertRowid);
      return {
        ok: true,
        user: {
          id,
          quwanId,
          username,
          displayName: username,
        },
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
        return {
          ok: false,
          status: 409,
          error: 'ACCOUNT_EXISTS',
          message: '账号或趣丸号已存在',
        };
      }
      throw err;
    }
  }

  verifyLogin(identifierRaw: unknown, passwordRaw: unknown): AuthUser | null {
    if (typeof identifierRaw !== 'string' || typeof passwordRaw !== 'string') {
      return null;
    }
    const identifier = identifierRaw.trim();
    if (!identifier || passwordRaw.length === 0 || passwordRaw.length > 128) {
      return null;
    }

    const row = this.db
      .prepare(
        'SELECT id, quwan_id, username, display_name, password_hash FROM users WHERE username = ? OR quwan_id = ? LIMIT 1',
      )
      .get(identifier, identifier) as UserRow | undefined;

    if (!row) {
      return null;
    }

    if (!verifyPassword(passwordRaw, row.password_hash)) {
      return null;
    }

    const loginAt = new Date(this.now()).toISOString();
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(loginAt, row.id);

    return {
      id: row.id,
      quwanId: row.quwan_id,
      username: row.username,
      displayName: row.display_name,
    };
  }

  createSession(userId: number): { token: string; expiresAt: string } {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(token);
    const createdMs = this.now();
    const createdAt = new Date(createdMs).toISOString();
    const expiresAt = new Date(createdMs + SESSION_TTL_MS).toISOString();

    this.db
      .prepare(
        'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      )
      .run(tokenHash, userId, createdAt, expiresAt);

    return { token, expiresAt };
  }

  getSessionUser(rawToken: string | null | undefined): AuthUser | null {
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
      return null;
    }
    const tokenHash = hashSessionToken(rawToken);
    const row = this.db
      .prepare(
        `
        SELECT u.id, u.quwan_id, u.username, u.display_name, s.expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
        LIMIT 1
      `,
      )
      .get(tokenHash) as
      | {
          id: number;
          quwan_id: string;
          username: string;
          display_name: string;
          expires_at: string;
        }
      | undefined;

    if (!row) {
      return null;
    }

    if (Date.parse(row.expires_at) <= this.now()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }

    return {
      id: row.id,
      quwanId: row.quwan_id,
      username: row.username,
      displayName: row.display_name,
    };
  }

  deleteSession(rawToken: string | null | undefined): void {
    if (!rawToken) return;
    const tokenHash = hashSessionToken(rawToken);
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  listSaveSlots(userId: number): SaveSlotsTuple {
    const rows = this.db
      .prepare(
        `
        SELECT slot_index, version, player_name, server_name, map_id, starter_id, pearls, badge_count, updated_at
        FROM saves
        WHERE user_id = ?
        ORDER BY slot_index ASC
      `,
      )
      .all(userId) as unknown as SaveMetaRow[];

    const tuple: SaveSlotsTuple = [null, null, null];
    for (const row of rows) {
      const idx = parseSlotIndex(row.slot_index);
      if (idx === null) continue;
      const summary: SaveSlotSummary = {
        slotIndex: idx,
        version: row.version,
        playerName: row.player_name,
        serverName: row.server_name,
        mapId: row.map_id,
        starterId: row.starter_id,
        pearls: row.pearls,
        badgeCount: row.badge_count,
        updatedAt: row.updated_at,
      };
      tuple[idx] = summary;
    }
    return tuple;
  }

  getSaveSlot(
    userId: number,
    slotIndex: 0 | 1 | 2,
  ): { slotIndex: 0 | 1 | 2; version: number; updatedAt: string; save: SaveSlot } | null {
    const row = this.db
      .prepare(
        'SELECT version, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
      )
      .get(userId, slotIndex) as SaveFullRow | undefined;

    if (!row) {
      return null;
    }

    return {
      slotIndex,
      version: row.version,
      updatedAt: row.updated_at,
      save: JSON.parse(row.payload_json) as SaveSlot,
    };
  }

  upsertSaveSlot(
    userId: number,
    slotIndex: 0 | 1 | 2,
    save: SaveSlot,
    expectedVersion?: number,
  ): UpsertSaveResult {
    const updatedAt = new Date(this.now()).toISOString();
    const payloadJson = JSON.stringify(save);
    const playerName = save.playerName.trim().slice(0, 24) || '小精灵师';
    const serverName = (save.serverName || '0001 源深镇').slice(0, 40);
    const mapId = save.mapId;
    const starterId = save.starterId;
    const pearls = Math.max(0, Math.floor(save.pearls));
    const badgeCount = save.badges.length;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db
        .prepare(
          'SELECT version, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
        )
        .get(userId, slotIndex) as SaveFullRow | undefined;

      if (existing && expectedVersion !== undefined && existing.version !== expectedVersion) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          conflict: {
            error: 'VERSION_CONFLICT',
            serverVersion: existing.version,
            updatedAt: existing.updated_at,
            save: JSON.parse(existing.payload_json) as SaveSlot,
          },
        };
      }

      const nextVersion = existing ? existing.version + 1 : 1;

      if (existing) {
        this.db
          .prepare(
            `
            UPDATE saves
            SET version = ?,
                player_name = ?,
                server_name = ?,
                map_id = ?,
                starter_id = ?,
                pearls = ?,
                badge_count = ?,
                updated_at = ?,
                payload_json = ?
            WHERE user_id = ? AND slot_index = ?
          `,
          )
          .run(
            nextVersion,
            playerName,
            serverName,
            mapId,
            starterId,
            pearls,
            badgeCount,
            updatedAt,
            payloadJson,
            userId,
            slotIndex,
          );
      } else {
        this.db
          .prepare(
            `
            INSERT INTO saves (
              user_id, slot_index, version, player_name, server_name, map_id, starter_id,
              pearls, badge_count, updated_at, payload_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            userId,
            slotIndex,
            nextVersion,
            playerName,
            serverName,
            mapId,
            starterId,
            pearls,
            badgeCount,
            updatedAt,
            payloadJson,
          );
      }

      this.db.exec('COMMIT');
      return {
        ok: true,
        slotIndex,
        version: nextVersion,
        updatedAt,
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

  deleteSaveSlot(userId: number, slotIndex: 0 | 1 | 2): boolean {
    const info = this.db
      .prepare('DELETE FROM saves WHERE user_id = ? AND slot_index = ?')
      .run(userId, slotIndex);
    return Number(info.changes) > 0;
  }

  insertFeedback(input: InsertFeedbackInput): { id: number; createdAt: string } {
    const createdAt = new Date(this.now()).toISOString();
    const safeErrors = (input.recentErrors ?? [])
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim().slice(0, 300))
      .filter((entry) => entry.length > 0)
      .slice(0, 5);
    const recentErrorsJson = JSON.stringify(safeErrors);
    const safeAttachments = (input.attachments ?? []).slice(0, 3);
    const attachmentsJson = JSON.stringify(safeAttachments);

    const info = this.db
      .prepare(
        `
        INSERT INTO feedback_items (
          created_at, user_id, quwan_id, nickname, category, message,
          map_id, tutorial_step, viewport, user_agent, recent_errors, attachments_json, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')
      `,
      )
      .run(
        createdAt,
        input.userId ?? null,
        input.quwanId ?? null,
        input.nickname ?? null,
        input.category,
        input.message.trim().slice(0, 1000),
        input.mapId ?? null,
        input.tutorialStep ?? null,
        input.viewport ?? null,
        input.userAgent ?? null,
        recentErrorsJson,
        attachmentsJson,
      );

    return {
      id: Number(info.lastInsertRowid),
      createdAt,
    };
  }

  listFeedback(limit = 50): FeedbackItemRecord[] {
    const clampedLimit = Math.max(1, Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 50)));
    const rows = this.db
      .prepare(
        `
        SELECT
          id, created_at, user_id, quwan_id, nickname, category, message,
          map_id, tutorial_step, viewport, user_agent, recent_errors, attachments_json, status
        FROM feedback_items
        ORDER BY id DESC
        LIMIT ?
      `,
      )
      .all(clampedLimit) as unknown as FeedbackRow[];

    return rows.map((row) => {
      let recentErrors: string[] = [];
      if (row.recent_errors) {
        try {
          const parsed = JSON.parse(row.recent_errors) as unknown;
          if (Array.isArray(parsed)) {
            recentErrors = parsed.filter((v): v is string => typeof v === 'string').slice(0, 5);
          }
        } catch {
          recentErrors = [];
        }
      }
      let attachments: FeedbackAttachmentMeta[] = [];
      if (row.attachments_json) {
        try {
          const parsed = JSON.parse(row.attachments_json) as unknown;
          if (Array.isArray(parsed)) {
            attachments = parsed.filter(
              (v): v is FeedbackAttachmentMeta =>
                typeof v === 'object' &&
                v !== null &&
                typeof (v as FeedbackAttachmentMeta).filename === 'string' &&
                typeof (v as FeedbackAttachmentMeta).mimeType === 'string' &&
                typeof (v as FeedbackAttachmentMeta).sizeBytes === 'number',
            ).slice(0, 3);
          }
        } catch {
          attachments = [];
        }
      }
      return {
        id: row.id,
        createdAt: row.created_at,
        userId: row.user_id,
        quwanId: row.quwan_id,
        nickname: row.nickname,
        category: row.category as FeedbackCategory,
        message: row.message,
        mapId: row.map_id,
        tutorialStep: row.tutorial_step,
        viewport: row.viewport,
        userAgent: row.user_agent,
        recentErrors,
        attachments,
        status: row.status,
      };
    });
  }

  insertTelemetryBatch(input: InsertTelemetryBatchInput): number {
    if (input.events.length === 0) {
      return 0;
    }
    const createdAt = new Date(this.now()).toISOString();
    const sessionId = input.sessionId.slice(0, 64);
    const userId = input.userId ?? null;
    const quwanId = input.quwanId ?? null;
    const stmt = this.db.prepare(
      `
      INSERT INTO telemetry_events (
        created_at, session_id, user_id, quwan_id, event_name,
        map_id, tutorial_step, meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      let inserted = 0;
      for (const evt of input.events) {
        const metaCap = evt.eventName === 'client_error' ? 4096 : 512;
        const metaJson =
          typeof evt.metaJson === 'string' && evt.metaJson.length > 0
            ? evt.metaJson.slice(0, metaCap)
            : null;
        stmt.run(
          createdAt,
          sessionId,
          userId,
          quwanId,
          evt.eventName,
          evt.mapId ?? null,
          evt.tutorialStep ?? null,
          metaJson,
        );
        inserted += 1;
      }
      this.db.exec('COMMIT');
      return inserted;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  getTelemetrySummary(days = 7, errorSampleLimit = 10): TelemetrySummaryData {
    const clampedDays = Math.max(1, Math.min(90, Math.floor(Number.isFinite(days) ? days : 7)));
    const clampedErrLimit = Math.max(
      1,
      Math.min(50, Math.floor(Number.isFinite(errorSampleLimit) ? errorSampleLimit : 10)),
    );
    const nowMs = this.now();
    const sinceIso = new Date(nowMs - clampedDays * 86_400_000).toISOString();
    const since24hIso = new Date(nowMs - 86_400_000).toISOString();

    const totalsRow = this.db
      .prepare(
        `
        SELECT
          COUNT(*) AS total_events,
          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS total_last_24h,
          COUNT(DISTINCT session_id) AS unique_sessions
        FROM telemetry_events
        WHERE created_at >= ?
      `,
      )
      .get(since24hIso, sinceIso) as TelemetryTotalsRow | undefined;

    const eventRows = this.db
      .prepare(
        `
        SELECT
          event_name,
          COUNT(*) AS count,
          COUNT(DISTINCT session_id) AS unique_sessions,
          SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS last_24h_count
        FROM telemetry_events
        WHERE created_at >= ?
        GROUP BY event_name
        ORDER BY count DESC, event_name ASC
      `,
      )
      .all(since24hIso, sinceIso) as unknown as TelemetryEventStatRow[];

    const byEventMap = new Map<string, TelemetryEventStat>();
    const byEvent: TelemetryEventStat[] = eventRows.map((row) => {
      const stat: TelemetryEventStat = {
        eventName: row.event_name,
        count: Number(row.count),
        uniqueSessions: Number(row.unique_sessions),
        last24hCount: Number(row.last_24h_count ?? 0),
      };
      byEventMap.set(stat.eventName, stat);
      return stat;
    });

    const funnel: TelemetryEventStat[] = TELEMETRY_FUNNEL_STEPS.map((step) => {
      const existing = byEventMap.get(step);
      return (
        existing ?? {
          eventName: step,
          count: 0,
          uniqueSessions: 0,
          last24hCount: 0,
        }
      );
    });

    const errorRows = this.db
      .prepare(
        `
        SELECT id, created_at, session_id, quwan_id, map_id, tutorial_step, meta_json
        FROM telemetry_events
        WHERE event_name = 'client_error' AND created_at >= ?
        ORDER BY id DESC
        LIMIT ?
      `,
      )
      .all(sinceIso, clampedErrLimit) as unknown as TelemetryErrorRow[];

    const recentClientErrors: TelemetryClientErrorSample[] = errorRows.map((row) => {
      let meta: unknown = null;
      if (row.meta_json) {
        try {
          meta = JSON.parse(row.meta_json) as unknown;
        } catch {
          meta = row.meta_json;
        }
      }
      return {
        id: row.id,
        createdAt: row.created_at,
        sessionId: row.session_id,
        quwanId: row.quwan_id,
        mapId: row.map_id,
        tutorialStep: row.tutorial_step,
        meta,
      };
    });

    return {
      days: clampedDays,
      since: sinceIso,
      totalEvents: Number(totalsRow?.total_events ?? 0),
      totalLast24h: Number(totalsRow?.total_last_24h ?? 0),
      uniqueSessions: Number(totalsRow?.unique_sessions ?? 0),
      byEvent,
      funnel,
      recentClientErrors,
    };
  }
}
