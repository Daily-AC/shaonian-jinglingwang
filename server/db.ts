import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SaveSlot } from '../src/data/types.ts';
import type {
  AuthUser,
  FeedbackAttachmentMeta,
  FeedbackCategory,
  FeedbackItemRecord as BaseFeedbackItemRecord,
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

export type SessionState =
  | { status: 'active'; user: AuthUser }
  | { status: 'replaced' }
  | { status: 'missing' };

export interface ClaimedMailSaveSlotCredit {
  slotIndex: 0 | 1 | 2;
  version: number;
  pearls: number;
  stamps: number;
}

export interface ClaimPlayerMailWithSaveCreditResult {
  mail: PlayerMailRecord;
  newlyClaimed: boolean;
  updatedSlot: ClaimedMailSaveSlotCredit | null;
}

export type UpsertSaveResult =
  | { ok: true; slotIndex: 0 | 1 | 2; version: number; updatedAt: string }
  | { ok: false; conflict: SaveConflictResponse };

export type FeedbackStatus = 'open' | 'closed';

export type FeedbackStatusFilter = FeedbackStatus | 'all';

export interface FeedbackItemRecord extends BaseFeedbackItemRecord {
  status: FeedbackStatus;
  closedAt: string | null;
  resolutionNote: string | null;
}

export interface PlayerMailRecord {
  id: number;
  userId: number | null;
  quwanId: string | null;
  kind: string;
  refFeedbackId: number | null;
  sender: string;
  title: string;
  body: string;
  rewardPearls: number;
  rewardStamps: number;
  rewardVouchers: number;
  createdAt: string;
  readAt: string | null;
  claimedAt: string | null;
}

export interface UpdateFeedbackStatusOptions {
  sendThankYouMail?: boolean;
}

export interface UpdateFeedbackStatusResult {
  item: FeedbackItemRecord;
  thankYouMailSent: boolean;
  mail: PlayerMailRecord | null;
}

const FEEDBACK_THANKS_SENDER = '冒险协会 · 意见回音箱';
const FEEDBACK_THANKS_TITLE = '感谢你的反馈！你的建议已处理';
const FEEDBACK_THANKS_REWARD_PEARLS = 1000;
const FEEDBACK_THANKS_REWARD_STAMPS = 5;
const FEEDBACK_THANKS_REWARD_VOUCHERS = 2;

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
  closed_at?: string | null;
  resolution_note?: string | null;
}

interface PlayerMailRow {
  id: number;
  user_id: number | null;
  quwan_id: string | null;
  kind: string;
  ref_feedback_id: number | null;
  sender: string;
  title: string;
  body: string;
  reward_pearls: number;
  reward_stamps: number;
  reward_vouchers: number;
  created_at: string;
  read_at: string | null;
  claimed_at: string | null;
}

function buildFeedbackSnippet(raw: string, maxChars = 60): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return `${chars.slice(0, maxChars).join('')}…`;
}

function buildFeedbackThanksBody(message: string, note: string | null): string {
  const snippet = buildFeedbackSnippet(message, 60);
  const noteSentence = note
    ? `我们的处理说明：${note}。`
    : '我们已认真核实并完成处理！';
  return `亲爱的训练师，感谢你此前通过「意见信箱」反馈：「${snippet}」。${noteSentence}为了感谢你帮助趣丸岛变得更好，冒险协会特别奉上一点小小谢礼，祝你冒险愉快！`;
}

function sanitizeFeedbackResolutionNote(raw: string | null): string | null {
  if (raw === null) return null;
  let cleaned = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += ' ';
    } else if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  const trimmed = cleaned.replace(/\s+/g, ' ').trim().slice(0, 300);
  return trimmed.length > 0 ? trimmed : null;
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
        expires_at TEXT NOT NULL,
        replaced_at TEXT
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
        status TEXT NOT NULL DEFAULT 'open',
        closed_at TEXT,
        resolution_note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback_items(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback_items(status, created_at DESC);

      CREATE TABLE IF NOT EXISTS player_mails (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        quwan_id TEXT,
        kind TEXT NOT NULL DEFAULT 'feedback_thanks',
        ref_feedback_id INTEGER,
        sender TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        reward_pearls INTEGER NOT NULL DEFAULT 0,
        reward_stamps INTEGER NOT NULL DEFAULT 0,
        reward_vouchers INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        read_at TEXT,
        claimed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_player_mails_user ON player_mails(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_player_mails_quwan ON player_mails(quwan_id, created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_player_mails_feedback_unique
        ON player_mails(ref_feedback_id) WHERE ref_feedback_id IS NOT NULL;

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

    // Idempotent online migration for existing databases created before screenshot attachments / status closure metadata
    const fbCols = this.db.prepare('PRAGMA table_info(feedback_items)').all() as Array<{ name: string }>;
    if (!fbCols.some((c) => c.name === 'attachments_json')) {
      this.db.exec("ALTER TABLE feedback_items ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'");
    }
    if (!fbCols.some((c) => c.name === 'closed_at')) {
      this.db.exec('ALTER TABLE feedback_items ADD COLUMN closed_at TEXT');
    }
    if (!fbCols.some((c) => c.name === 'resolution_note')) {
      this.db.exec('ALTER TABLE feedback_items ADD COLUMN resolution_note TEXT');
    }

    // Idempotent online migration for single-active-session tracking
    const sessionCols = this.db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
    if (!sessionCols.some((c) => c.name === 'replaced_at')) {
      this.db.exec('ALTER TABLE sessions ADD COLUMN replaced_at TEXT');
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

  findUserByQuwanId(
    quwanId: string,
  ): { id: number; quwanId: string; username: string; displayName: string } | null {
    if (typeof quwanId !== 'string') {
      return null;
    }
    const clean = quwanId.trim();
    if (!clean) {
      return null;
    }
    const row = this.db
      .prepare(
        'SELECT id, quwan_id, username, display_name FROM users WHERE quwan_id = ? LIMIT 1',
      )
      .get(clean) as
      | { id: number; quwan_id: string; username: string; display_name: string }
      | undefined;

    if (!row) {
      return null;
    }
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

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          'UPDATE sessions SET replaced_at = ? WHERE user_id = ? AND replaced_at IS NULL',
        )
        .run(createdAt, userId);

      this.db
        .prepare(
          'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, replaced_at) VALUES (?, ?, ?, ?, NULL)',
        )
        .run(tokenHash, userId, createdAt, expiresAt);

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    return { token, expiresAt };
  }

  getSessionState(rawToken: string | null | undefined): SessionState {
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) {
      return { status: 'missing' };
    }
    const tokenHash = hashSessionToken(rawToken);
    const row = this.db
      .prepare(
        `
        SELECT u.id, u.quwan_id, u.username, u.display_name, s.expires_at, s.replaced_at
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
          replaced_at: string | null;
        }
      | undefined;

    if (!row) {
      return { status: 'missing' };
    }

    if (Date.parse(row.expires_at) <= this.now()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return { status: 'missing' };
    }

    if (row.replaced_at !== null) {
      return { status: 'replaced' };
    }

    return {
      status: 'active',
      user: {
        id: row.id,
        quwanId: row.quwan_id,
        username: row.username,
        displayName: row.display_name,
      },
    };
  }

  getSessionUser(rawToken: string | null | undefined): AuthUser | null {
    const state = this.getSessionState(rawToken);
    return state.status === 'active' ? state.user : null;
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

  getPreferredOrLatestSaveSlot(
    userId: number,
    preferredSlotIndex?: 0 | 1 | 2,
  ): { slotIndex: 0 | 1 | 2; version: number; updatedAt: string; save: SaveSlot } | null {
    if (preferredSlotIndex !== undefined) {
      const preferred = this.getSaveSlot(userId, preferredSlotIndex);
      if (preferred) {
        return preferred;
      }
    }
    const row = this.db
      .prepare(
        'SELECT slot_index, version, updated_at, payload_json FROM saves WHERE user_id = ? ORDER BY updated_at DESC, slot_index ASC LIMIT 1',
      )
      .get(userId) as (SaveFullRow & { slot_index: number }) | undefined;

    if (!row) {
      return null;
    }
    const idx = parseSlotIndex(row.slot_index);
    if (idx === null) {
      return null;
    }
    return {
      slotIndex: idx,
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

      if (existing && (expectedVersion === undefined || existing.version !== expectedVersion)) {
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

  private mapFeedbackRow(row: FeedbackRow): FeedbackItemRecord {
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
          attachments = parsed
            .filter(
              (v): v is FeedbackAttachmentMeta =>
                typeof v === 'object' &&
                v !== null &&
                typeof (v as FeedbackAttachmentMeta).filename === 'string' &&
                typeof (v as FeedbackAttachmentMeta).mimeType === 'string' &&
                typeof (v as FeedbackAttachmentMeta).sizeBytes === 'number',
            )
            .slice(0, 3);
        }
      } catch {
        attachments = [];
      }
    }
    const status: FeedbackStatus = row.status === 'closed' ? 'closed' : 'open';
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
      status,
      closedAt: row.closed_at ?? null,
      resolutionNote: row.resolution_note ?? null,
    };
  }

  listFeedback(limit = 50, status: FeedbackStatusFilter = 'all'): FeedbackItemRecord[] {
    const clampedLimit = Math.max(1, Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 50)));
    const baseSelect = `
      SELECT
        id, created_at, user_id, quwan_id, nickname, category, message,
        map_id, tutorial_step, viewport, user_agent, recent_errors,
        attachments_json, status, closed_at, resolution_note
      FROM feedback_items
    `;
    const rows =
      status === 'open' || status === 'closed'
        ? (this.db
            .prepare(`${baseSelect} WHERE status = ? ORDER BY id DESC LIMIT ?`)
            .all(status, clampedLimit) as unknown as FeedbackRow[])
        : (this.db
            .prepare(`${baseSelect} ORDER BY id DESC LIMIT ?`)
            .all(clampedLimit) as unknown as FeedbackRow[]);

    return rows.map((row) => this.mapFeedbackRow(row));
  }

  getFeedbackById(id: number): FeedbackItemRecord | null {
    if (!Number.isInteger(id) || id <= 0) {
      return null;
    }
    const row = this.db
      .prepare(
        `
        SELECT
          id, created_at, user_id, quwan_id, nickname, category, message,
          map_id, tutorial_step, viewport, user_agent, recent_errors,
          attachments_json, status, closed_at, resolution_note
        FROM feedback_items
        WHERE id = ?
        LIMIT 1
      `,
      )
      .get(id) as FeedbackRow | undefined;

    return row ? this.mapFeedbackRow(row) : null;
  }

  private mapPlayerMailRow(row: PlayerMailRow): PlayerMailRecord {
    return {
      id: Number(row.id),
      userId: row.user_id === null ? null : Number(row.user_id),
      quwanId: row.quwan_id ?? null,
      kind: row.kind,
      refFeedbackId: row.ref_feedback_id === null ? null : Number(row.ref_feedback_id),
      sender: row.sender,
      title: row.title,
      body: row.body,
      rewardPearls: Number(row.reward_pearls ?? 0),
      rewardStamps: Number(row.reward_stamps ?? 0),
      rewardVouchers: Number(row.reward_vouchers ?? 0),
      createdAt: row.created_at,
      readAt: row.read_at ?? null,
      claimedAt: row.claimed_at ?? null,
    };
  }

  updateFeedbackStatus(
    id: number,
    status: FeedbackStatus,
    resolutionNote?: string | null,
    options?: UpdateFeedbackStatusOptions,
  ): UpdateFeedbackStatusResult | null {
    const existing = this.getFeedbackById(id);
    if (!existing) {
      return null;
    }
    const nowIso = new Date(this.now()).toISOString();
    const closedAt = status === 'closed' ? nowIso : null;
    const nextNote =
      resolutionNote !== undefined
        ? sanitizeFeedbackResolutionNote(resolutionNote)
        : status === 'closed'
          ? existing.resolutionNote
          : null;
    const sendThankYouMail = options?.sendThankYouMail ?? true;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `
          UPDATE feedback_items
          SET status = ?, closed_at = ?, resolution_note = ?
          WHERE id = ?
        `,
        )
        .run(status, closedAt, nextNote, id);

      let thankYouMailSent = false;
      let mail: PlayerMailRecord | null = null;
      const cleanQuwanId =
        typeof existing.quwanId === 'string' && existing.quwanId.trim().length > 0
          ? existing.quwanId.trim()
          : null;

      if (status === 'closed' && sendThankYouMail && (existing.userId !== null || cleanQuwanId !== null)) {
        const body = buildFeedbackThanksBody(existing.message, nextNote);
        const mailInfo = this.db
          .prepare(
            `
            INSERT OR IGNORE INTO player_mails (
              user_id, quwan_id, kind, ref_feedback_id, sender, title, body,
              reward_pearls, reward_stamps, reward_vouchers, created_at
            ) VALUES (?, ?, 'feedback_thanks', ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          )
          .run(
            existing.userId,
            cleanQuwanId,
            existing.id,
            FEEDBACK_THANKS_SENDER,
            FEEDBACK_THANKS_TITLE,
            body,
            FEEDBACK_THANKS_REWARD_PEARLS,
            FEEDBACK_THANKS_REWARD_STAMPS,
            FEEDBACK_THANKS_REWARD_VOUCHERS,
            nowIso,
          );
        thankYouMailSent = Number(mailInfo.changes) > 0;
        if (thankYouMailSent) {
          const mailRow = this.db
            .prepare(
              `
              SELECT
                id, user_id, quwan_id, kind, ref_feedback_id, sender, title, body,
                reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
              FROM player_mails
              WHERE id = ?
              LIMIT 1
            `,
            )
            .get(Number(mailInfo.lastInsertRowid)) as PlayerMailRow | undefined;
          mail = mailRow ? this.mapPlayerMailRow(mailRow) : null;
        }
      }

      const item = this.getFeedbackById(id);
      this.db.exec('COMMIT');
      if (!item) {
        return null;
      }
      return { item, thankYouMailSent, mail };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  listPlayerMails(userId: number, quwanId: string | null, limit = 50): PlayerMailRecord[] {
    if (!Number.isInteger(userId) || userId <= 0) {
      return [];
    }
    const clampedLimit = Math.max(1, Math.min(200, Math.floor(Number.isFinite(limit) ? limit : 50)));
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;
    const rows = this.db
      .prepare(
        `
        SELECT
          id, user_id, quwan_id, kind, ref_feedback_id, sender, title, body,
          reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
        FROM player_mails
        WHERE user_id = ? OR (? IS NOT NULL AND quwan_id = ?)
        ORDER BY id DESC
        LIMIT ?
      `,
      )
      .all(userId, cleanQuwanId, cleanQuwanId, clampedLimit) as unknown as PlayerMailRow[];

    return rows.map((row) => this.mapPlayerMailRow(row));
  }

  markPlayerMailRead(
    mailId: number,
    userId: number,
    quwanId: string | null,
  ): PlayerMailRecord | null {
    if (!Number.isInteger(mailId) || mailId <= 0 || !Number.isInteger(userId) || userId <= 0) {
      return null;
    }
    const nowIso = new Date(this.now()).toISOString();
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;
    this.db
      .prepare(
        `
        UPDATE player_mails
        SET read_at = COALESCE(read_at, ?)
        WHERE id = ? AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
      `,
      )
      .run(nowIso, mailId, userId, cleanQuwanId, cleanQuwanId);

    const row = this.db
      .prepare(
        `
        SELECT
          id, user_id, quwan_id, kind, ref_feedback_id, sender, title, body,
          reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
        FROM player_mails
        WHERE id = ? AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
        LIMIT 1
      `,
      )
      .get(mailId, userId, cleanQuwanId, cleanQuwanId) as PlayerMailRow | undefined;

    return row ? this.mapPlayerMailRow(row) : null;
  }

  claimPlayerMail(
    mailId: number,
    userId: number,
    quwanId: string | null,
  ): { mail: PlayerMailRecord; newlyClaimed: boolean } | null {
    if (!Number.isInteger(mailId) || mailId <= 0 || !Number.isInteger(userId) || userId <= 0) {
      return null;
    }
    const nowIso = new Date(this.now()).toISOString();
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const info = this.db
        .prepare(
          `
          UPDATE player_mails
          SET claimed_at = ?, read_at = COALESCE(read_at, ?)
          WHERE id = ?
            AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
            AND claimed_at IS NULL
        `,
        )
        .run(nowIso, nowIso, mailId, userId, cleanQuwanId, cleanQuwanId);

      const row = this.db
        .prepare(
          `
          SELECT
            id, user_id, quwan_id, kind, ref_feedback_id, sender, title, body,
            reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
          FROM player_mails
          WHERE id = ? AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
          LIMIT 1
        `,
        )
        .get(mailId, userId, cleanQuwanId, cleanQuwanId) as PlayerMailRow | undefined;

      this.db.exec('COMMIT');
      if (!row) {
        return null;
      }
      return {
        mail: this.mapPlayerMailRow(row),
        newlyClaimed: Number(info.changes) > 0,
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

  claimPlayerMailWithSaveCredit(
    mailId: number,
    userId: number,
    quwanId: string | null,
    preferredSlotIndex?: 0 | 1 | 2,
  ): ClaimPlayerMailWithSaveCreditResult | null {
    if (!Number.isInteger(mailId) || mailId <= 0 || !Number.isInteger(userId) || userId <= 0) {
      return null;
    }
    const nowIso = new Date(this.now()).toISOString();
    const cleanQuwanId = quwanId && quwanId.trim().length > 0 ? quwanId.trim() : null;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const info = this.db
        .prepare(
          `
          UPDATE player_mails
          SET claimed_at = ?, read_at = COALESCE(read_at, ?)
          WHERE id = ?
            AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
            AND claimed_at IS NULL
        `,
        )
        .run(nowIso, nowIso, mailId, userId, cleanQuwanId, cleanQuwanId);

      const row = this.db
        .prepare(
          `
          SELECT
            id, user_id, quwan_id, kind, ref_feedback_id, sender, title, body,
            reward_pearls, reward_stamps, reward_vouchers, created_at, read_at, claimed_at
          FROM player_mails
          WHERE id = ? AND (user_id = ? OR (? IS NOT NULL AND quwan_id = ?))
          LIMIT 1
        `,
        )
        .get(mailId, userId, cleanQuwanId, cleanQuwanId) as PlayerMailRow | undefined;

      if (!row) {
        this.db.exec('COMMIT');
        return null;
      }

      const mail = this.mapPlayerMailRow(row);
      const newlyClaimed = Number(info.changes) > 0;
      let updatedSlot: ClaimedMailSaveSlotCredit | null = null;

      if (newlyClaimed && (mail.rewardPearls > 0 || mail.rewardStamps > 0)) {
        let saveRow: (SaveFullRow & { slot_index: number }) | undefined;
        if (preferredSlotIndex !== undefined) {
          saveRow = this.db
            .prepare(
              'SELECT slot_index, version, updated_at, payload_json FROM saves WHERE user_id = ? AND slot_index = ? LIMIT 1',
            )
            .get(userId, preferredSlotIndex) as (SaveFullRow & { slot_index: number }) | undefined;
        }
        if (!saveRow) {
          saveRow = this.db
            .prepare(
              'SELECT slot_index, version, updated_at, payload_json FROM saves WHERE user_id = ? ORDER BY updated_at DESC, slot_index ASC LIMIT 1',
            )
            .get(userId) as (SaveFullRow & { slot_index: number }) | undefined;
        }

        if (saveRow) {
          const targetSlotIndex = parseSlotIndex(saveRow.slot_index);
          if (targetSlotIndex !== null) {
            const parsedSave = JSON.parse(saveRow.payload_json) as SaveSlot;
            const curPearls =
              typeof parsedSave.pearls === 'number' && Number.isFinite(parsedSave.pearls)
                ? Math.max(0, Math.floor(parsedSave.pearls))
                : 0;
            const curStamps =
              typeof parsedSave.stamps === 'number' && Number.isFinite(parsedSave.stamps)
                ? Math.max(0, Math.floor(parsedSave.stamps))
                : 0;
            const nextPearls = curPearls + Math.max(0, Math.floor(mail.rewardPearls));
            const nextStamps = curStamps + Math.max(0, Math.floor(mail.rewardStamps));
            const nextVersion = saveRow.version + 1;

            parsedSave.pearls = nextPearls;
            parsedSave.stamps = nextStamps;
            parsedSave.updatedAt = nowIso;

            this.db
              .prepare(
                `
                UPDATE saves
                SET version = ?,
                    pearls = ?,
                    updated_at = ?,
                    payload_json = ?
                WHERE user_id = ? AND slot_index = ?
              `,
              )
              .run(
                nextVersion,
                nextPearls,
                nowIso,
                JSON.stringify(parsedSave),
                userId,
                targetSlotIndex,
              );

            updatedSlot = {
              slotIndex: targetSlotIndex,
              version: nextVersion,
              pearls: nextPearls,
              stamps: nextStamps,
            };
          }
        }
      }

      this.db.exec('COMMIT');
      return {
        mail,
        newlyClaimed,
        updatedSlot,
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
