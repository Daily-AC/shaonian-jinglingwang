import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import type { RawData } from 'ws';
import { WebSocket, WebSocketServer } from 'ws';
import type { SaveSlot, V3SaveExtension } from '../src/data/types.ts';
import { QUWAN_TIMES_ISSUES, SERVERS } from '../src/data/world.ts';
import { createSpriteInstance } from '../src/engine/core.ts';
import {
  CONTENT_TYPE_DELTA_BIN,
  CONTENT_TYPE_SNAPSHOT_BIN,
  FEEDBACK_MAX_IMAGES,
  FEEDBACK_MAX_IMAGE_BYTES,
  isFeedbackCategory,
  isLeaderboardKind,
  isMilestoneMailRefKey,
  isServerTimerKind,
  isTelemetryEventName,
  parseSlotIndex,
  sanitizeMapId,
  sanitizeTimerRefKey,
  validateQuwanId,
  validateSaveSlotPayload,
  type AuthUser,
  type FeedbackAttachmentMeta,
  type LeaderboardEntry,
  type LeaderboardKind,
  type ServerChannelStat,
  type ServerTimerKind,
  type StarterSpeciesId,
} from '../shared/protocol.ts';
import {
  MalformedFrameError,
  decodeSnapshotAsync,
  decompressDeltaFrameAsync,
} from '../shared/saveCodec/index.ts';
import {
  AppDatabase,
  ScryptBusyError,
  SessionAuthError,
  hashSessionToken,
  type FeedbackStatus,
  type FeedbackStatusFilter,
  type RankedLeaderboardRow,
  type StartUserTimerInput,
  type TelemetryBatchItem,
} from './db.ts';
import { LanternError, LanternRooms } from './lantern/rooms.ts';
import { loadChangelog, renderUpdatesHtml } from './changelog.ts';
import { RETIRED_SLOT_MESSAGE, RetiredSlotError } from './slotVersions.ts';
import {
  OpsMetricsCollector,
  OpsTelemetrySpooler,
  createAdminOpsSummaryHandler,
  getOpsMeta,
  measureSql as measureSqlToSqlite,
  normalizeRoute,
  readPlayerSpoolEvents,
  resolveTelemetrySinkMode,
  startDailyTelemetryPruner,
  verifyInternalAlertsAuth,
  type TelemetrySinkMode,
} from './ops/index.ts';
import {
  PvpRoomManager,
  PvpStore,
  handlePvpHttpRequest,
  peekIsPvpRawMessage,
} from './pvp/index.ts';
import {
  QuotaStore,
  createQuotaRouteHandler,
  getShanghaiDateKey,
  getShanghaiWeekKey,
} from './quota/index.ts';
import { AuthoritativeActionsEngine, createActionsRouteHandler } from './actions/index.ts';
import { WorldPresenceHub, type WsTransport } from './wsHub.ts';
import { TownMirrorPool } from './townMirrors.ts';
import { createBotDiagRouteHandler } from './botDiag.ts';
import {
  getNewYearNianshouPhase,
  getNewYearNianshouSummary,
  isWithinNewYearClaimWindow,
  NEW_YEAR_2027_CLAIM_DEADLINE_MS,
  NEW_YEAR_2027_EVENT_KEY,
  NEW_YEAR_2027_QUALIFY_END_MS,
  NEW_YEAR_2027_QUALIFY_START_MS,
} from '../shared/newYearNianshou.ts';

const AUTH_BODY_LIMIT_BYTES = 64 * 1024;
const SAVE_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
const FEEDBACK_BODY_LIMIT_BYTES = Math.round(4.5 * 1024 * 1024);
const SAFE_ATTACHMENT_FILENAME_RE = /^[0-9]{13}_[a-f0-9]{16}\.(jpg|png|webp)$/;
const DATA_URL_IMAGE_RE = /^data:image\/(?:png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i;
const BOT_QUWAN_ID_RE = /^\d{8}$/;
const BOT_QQ_USER_ID_RE = /^\d{1,32}$/;
const TELEMETRY_BODY_LIMIT_BYTES = 64 * 1024;
// 经家里到香港的隧道很窄：大于这个体积的 JSON 响应和静态文本资源压缩后再发
const JSON_GZIP_MIN_BYTES = 1024;
const STATIC_COMPRESS_MIN_BYTES = 1024;
const STATIC_COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.txt', '.webmanifest']);
const TELEMETRY_MAX_EVENTS_PER_BATCH = 25;
const TELEMETRY_V2_MAX_EVENTS_PER_BATCH = 128;
const SAFE_CLIENT_WRITE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const SAFE_STATE_HASH_RE = /^[0-9a-f]{16}$/i;
const TELEMETRY_META_MAX_CHARS = 512;
const TELEMETRY_CLIENT_ERROR_META_MAX_CHARS = 4096;
const FEEDBACK_MAX_RECENT_ERRORS = 5;
const FEEDBACK_ERROR_MAX_CHARS = 300;
const SAFE_SESSION_ID_RE = /^[a-zA-Z0-9_.:-]{1,64}$/;
const SESSION_COOKIE_NAME = 'snjlw_sid';
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const VALID_STARTER_IDS: ReadonlySet<StarterSpeciesId> = new Set<StarterSpeciesId>([
  'youyalu',
  'huoxintu',
  'boboxiong',
]);

function validateCreatePlayerName(
  raw: unknown,
): { ok: true; value: string } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: '角色名称需为 1~12 个字符' };
  }
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return { ok: false, message: '角色名称包含非法控制字符' };
    }
  }
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  const charCount = Array.from(trimmed).length;
  if (charCount < 1 || charCount > 12) {
    return { ok: false, message: '角色名称需为 1~12 个字符' };
  }
  return { ok: true, value: trimmed };
}

function createAuthoritativeFreshSave(
  slotIndex: 0 | 1 | 2,
  playerName: string,
  gender: 'M' | 'F',
  serverName: string,
  starterId: StarterSpeciesId,
  quwanId: string,
  nowMs: number,
): SaveSlot {
  const nowIso = new Date(nowMs).toISOString();
  const dayKey = getShanghaiDateKey(nowMs);
  const monthKey = dayKey.slice(0, 7);
  const weekKey = getShanghaiWeekKey(nowMs);
  const firstIssue = QUWAN_TIMES_ISSUES[0];

  const starter = createSpriteInstance(starterId, 5, {
    crownTarget: 3,
    nature: '平常',
    isStarter: true,
    caughtMap: '源深镇',
    caughtDate: '214-03-03',
  });

  const makeHunt = () => ({
    tier: 1 as const,
    round: 1,
    todayTries: 0,
    lastDay: dayKey,
    tempBox: [],
    totalExp: 0,
    chefPityReady: false,
  });

  const v3: V3SaveExtension = {
    simDayOffset: 0,
    shells: 0,
    evPool: 0,
    releasedCount: 0,
    hunts: {
      charm: makeHunt(),
      pick: makeHunt(),
      train: makeHunt(),
      feast: makeHunt(),
    },
    summonCircle: {
      level: 1,
      exp: 0,
      lastSummonDay: '',
      todayOffer: null,
      totalContracted: 0,
    },
    hotSpring: {
      lastSoakDay: '',
      monthlyRemaining: 30,
      monthKey,
      totalSoaks: 0,
      speedMode: 'fast30s',
      monkeyCaughtToday: 0,
    },
    farmPlots: [0, 1, 2, 3, 4, 5].map((plotId) => ({
      plotId,
      cropId: null,
      plantedAt: 0,
      readyAt: 0,
    })),
    constellation: {
      signIndex: 0,
      litStars: [],
      lastDay: dayKey,
      todayFreeLeft: 3,
    },
    quwanTimes: {
      weekKey,
      teasedP1: false,
      claimedP2: false,
      featuredSpeciesId: firstIssue?.featuredSpeciesId ?? 'nanguawawa',
      issueNo: firstIssue?.issueNo ?? 1,
    },
    dreamSpace: {
      lastDay: dayKey,
      triesLeft: 3,
      featuredSpeciesId: 'shuiyuehu',
    },
    legendPity: {},
    weatherHall: {
      wins: 0,
      claimedMilestones: [],
      featuredIndex: 0,
      currentWeather: 'sunny',
    },
    flipCard: {
      lastDay: dayKey,
      todayLeft: 3,
      totalLeft: 30,
      flipped: [],
      revealedValues: [],
      earnedExp: 0,
    },
    dailyActivity: {
      day: dayKey,
      score: 0,
      completedIds: [],
      claimedChests: [],
    },
    honorVip: {
      level: 0,
      points: 0,
      lastSignDay: '',
      totalSignDays: 0,
      weeklyGuaranteedCatchLeft: 5,
      weekKey,
    },
    mailbox: [],
    gymRanks: {},
    calendarMode: 'quwan',
    dragonOrbClaimedCount: 0,
  };

  return {
    version: 1,
    slotIndex,
    quwanId,
    playerName,
    gender,
    serverName: serverName || '0001 源深镇',
    createdAt: nowIso,
    updatedAt: nowIso,
    playSeconds: 0,
    isDemoMemory: false,
    mapId: 'home',
    pos: { x: 470, y: 390 },
    stamina: 100,
    maxStamina: 100,
    pearls: 2000,
    stamps: 0,
    honor: 120,
    reputation: 60,
    party: [starter],
    storage: [],
    followUid: starter.uid,
    starterId,
    seenSpecies: [starterId],
    caughtSpecies: [starterId],
    items: {
      ball_normal: 5,
      potion_small: 3,
      donut_small: 1,
    },
    charmInventory: ['charm_hp_1', 'charm_atk_1'],
    ownedCostumes: ['starter_cap'],
    equippedCostumeId: 'starter_cap',
    badges: [],
    questIndex: 0,
    completedQuests: [],
    flags: {
      tutorialStep: 0,
    },
    foundEasterEggs: [],
    eggs: [],
    daily: {
      dateKey: dayKey,
      signedIn: false,
      thermometerClaimed: false,
      constellationStars: 0,
      illusionLeft: 3,
      ivAttemptsLeft: 5,
      natureAttemptsLeft: 5,
      guaranteedCatchesLeft: 5,
      quizAnsweredIds: [],
    },
    stats: {
      battlesWon: 0,
      wildCaught: 0,
      bossesDefeated: [],
      towerBestFloor: 0,
      tianjiCleared: 0,
      kingWarTitles: 0,
      hotSpringTicks: 0,
      evWheelSpins: 0,
      megaEvolutions: 0,
    },
    v3,
  };
}

export interface AppServerOptions {
  dbPath?: string;
  distDir?: string;
  /** 历代前端 JS/CSS 的归档目录：换版本后还开着旧页面的玩家仍能拿到旧分包 */
  assetArchiveDir?: string | null;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  feedbackRateLimitMax?: number;
  feedbackRateLimitWindowMs?: number;
  botFeedbackRateLimitMax?: number;
  botFeedbackRateLimitWindowMs?: number;
  botDiagRateLimitMax?: number;
  botDiagRateLimitWindowMs?: number;
  telemetryRateLimitMax?: number;
  telemetryRateLimitWindowMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  now?: () => number;
  port?: number;
  host?: string;
  /** Telemetry sink mode: `'spool'` (production default, zero main DB writes) or `'sqlite'` (local FTUE compat). */
  telemetrySink?: TelemetrySinkMode;
  /** Optional override for compressed spool directory (defaults to `<dirname(dbPath)>/obs-spool` in spool mode). */
  spoolDir?: string | null;
  /** Optional deterministic hash salt for obs-spool user/session buckets (defaults to persisted `ops_meta` salt). */
  spoolHashSalt?: string;
  /** Optional FIFO disk cap for spool directory in bytes (default 64 MiB). */
  maxSpoolBytes?: number;
  /** Optional Bearer token override for `GET /api/internal/alerts/poll`. */
  alertsToken?: string;
  /** Enforce strict server-side isolation on private solo maps (`home`/`manor`). Enabled in production `server/index.ts`. */
  enforcePrivateSoloMaps?: boolean;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('PAYLOAD_TOO_LARGE');
  }
}

class InvalidJsonError extends Error {
  constructor() {
    super('INVALID_JSON');
  }
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function extractAuthToken(req: http.IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] ?? null;
}

function isHttpsRequest(req: http.IncomingMessage): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === 'https') return true;
  return 'encrypted' in req.socket && Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

function formatSessionCookie(token: string, maxAgeSec: number, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function getClientIp(req: http.IncomingMessage): string {
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function timingSafeSecretMatch(expected: string, candidate: string): boolean {
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, candidateDigest);
}

function isAuthorizedAdmin(req: http.IncomingMessage): boolean {
  const expected = process.env.SNJLW_ADMIN_TOKEN;
  if (typeof expected !== 'string' || expected.trim().length === 0) {
    return false;
  }

  let candidate: string | null = null;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      candidate = match[1].trim();
    }
  }
  if (!candidate) {
    const tokenHeader = req.headers['x-admin-token'];
    if (typeof tokenHeader === 'string' && tokenHeader.trim().length > 0) {
      candidate = tokenHeader.trim();
    }
  }
  if (!candidate) {
    return false;
  }

  return timingSafeSecretMatch(expected, candidate);
}

function isAuthorizedDiagBot(req: http.IncomingMessage): boolean {
  const diagToken = process.env.SNJLW_DIAG_BOT_TOKEN;
  const botToken = process.env.SNJLW_FEEDBACK_BOT_TOKEN;
  const adminToken = process.env.SNJLW_ADMIN_TOKEN;
  const configuredSecrets: string[] = [];
  if (typeof diagToken === 'string' && diagToken.trim().length > 0) {
    configuredSecrets.push(diagToken);
  }
  if (typeof botToken === 'string' && botToken.trim().length > 0) {
    configuredSecrets.push(botToken);
  }
  if (typeof adminToken === 'string' && adminToken.trim().length > 0) {
    configuredSecrets.push(adminToken);
  }
  if (configuredSecrets.length === 0) {
    return false;
  }

  let candidate: string | null = null;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      candidate = match[1].trim();
    }
  }
  if (!candidate) {
    const tokenHeader = req.headers['x-bot-token'];
    if (typeof tokenHeader === 'string' && tokenHeader.trim().length > 0) {
      candidate = tokenHeader.trim();
    }
  }
  if (!candidate) {
    return false;
  }

  let matched = false;
  for (const secret of configuredSecrets) {
    if (timingSafeSecretMatch(secret, candidate)) {
      matched = true;
    }
  }
  return matched;
}

function isAuthorizedFeedbackBot(req: http.IncomingMessage): boolean {
  const botToken = process.env.SNJLW_FEEDBACK_BOT_TOKEN;
  const adminToken = process.env.SNJLW_ADMIN_TOKEN;
  const configuredSecrets: string[] = [];
  if (typeof botToken === 'string' && botToken.trim().length > 0) {
    configuredSecrets.push(botToken);
  }
  if (typeof adminToken === 'string' && adminToken.trim().length > 0) {
    configuredSecrets.push(adminToken);
  }
  if (configuredSecrets.length === 0) {
    return false;
  }

  let candidate: string | null = null;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      candidate = match[1].trim();
    }
  }
  if (!candidate) {
    const tokenHeader = req.headers['x-bot-token'];
    if (typeof tokenHeader === 'string' && tokenHeader.trim().length > 0) {
      candidate = tokenHeader.trim();
    }
  }
  if (!candidate) {
    return false;
  }

  let matched = false;
  for (const secret of configuredSecrets) {
    if (timingSafeSecretMatch(secret, candidate)) {
      matched = true;
    }
  }
  return matched;
}

function sanitizeSingleLine(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += ' ';
    } else if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  const normalized = cleaned.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  return normalized.slice(0, maxLen);
}

function stripFeedbackControlChars(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const unified = raw.replace(/\r\n?/g, '\n');
  let cleaned = '';
  for (const ch of unified) {
    const code = ch.charCodeAt(0);
    if (code === 0x0a || code === 0x09 || (code >= 0x20 && code !== 0x7f)) {
      cleaned += ch;
    }
  }
  return cleaned.trim();
}

function sanitizeFeedbackMessage(raw: unknown): string | null {
  const trimmed = stripFeedbackControlChars(raw);
  if (trimmed.length < 2 || trimmed.length > 1000) {
    return null;
  }
  return trimmed;
}

function sanitizeTutorialStep(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return null;
  if (raw < -1 || raw > 999) return null;
  return raw;
}

function sanitizeRecentErrors(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= FEEDBACK_MAX_RECENT_ERRORS) break;
    const text = sanitizeSingleLine(item, FEEDBACK_ERROR_MAX_CHARS);
    if (text) {
      out.push(text);
    }
  }
  return out;
}

function serializeCappedMetaJson(
  raw: unknown,
  maxChars: number = TELEMETRY_META_MAX_CHARS,
): string | null {
  if (raw === undefined || raw === null) return null;
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return null;
  }
  if (typeof serialized !== 'string' || serialized.length === 0) return null;
  if (serialized.length <= maxChars) {
    return serialized;
  }
  let take = Math.min(serialized.length, maxChars - 20);
  while (take > 0) {
    const wrapped = JSON.stringify({ _truncated: serialized.slice(0, take) });
    if (wrapped.length <= maxChars) {
      return wrapped;
    }
    take -= Math.max(16, wrapped.length - maxChars);
  }
  return '{"_truncated":true}';
}

function parsePositiveIntQuery(
  rawUrl: string | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!rawUrl) return fallback;
  const qIdx = rawUrl.indexOf('?');
  if (qIdx < 0) return fallback;
  const params = new URLSearchParams(rawUrl.slice(qIdx + 1));
  const raw = params.get(key);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function parseFeedbackStatusQuery(
  rawUrl: string | undefined,
): { ok: true; status: FeedbackStatusFilter } | { ok: false } {
  if (!rawUrl) return { ok: true, status: 'all' };
  const qIdx = rawUrl.indexOf('?');
  if (qIdx < 0) return { ok: true, status: 'all' };
  const params = new URLSearchParams(rawUrl.slice(qIdx + 1));
  if (!params.has('status')) return { ok: true, status: 'all' };
  const raw = params.get('status');
  if (raw === 'open' || raw === 'closed' || raw === 'all') {
    return { ok: true, status: raw };
  }
  return { ok: false };
}

function parseTimerStartItem(
  raw: unknown,
): { ok: true; item: StartUserTimerInput } | { ok: false; error: string; message: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'INVALID_TIMER_ITEM', message: '倒计时条目格式无效' };
  }
  const obj = raw as Record<string, unknown>;
  if (!isServerTimerKind(obj.kind)) {
    return { ok: false, error: 'INVALID_TIMER_KIND', message: '倒计时类型无效' };
  }
  const refKey = sanitizeTimerRefKey(obj.refKey);
  if (!refKey) {
    return { ok: false, error: 'INVALID_REF_KEY', message: '倒计时标识无效' };
  }
  let durationMs: number | undefined;
  if (obj.durationMs !== undefined && obj.durationMs !== null) {
    if (typeof obj.durationMs !== 'number' || !Number.isFinite(obj.durationMs)) {
      return { ok: false, error: 'INVALID_DURATION', message: '倒计时时长格式无效' };
    }
    durationMs = obj.durationMs;
  }
  let meta: Record<string, unknown> | undefined;
  if (obj.meta !== undefined && obj.meta !== null) {
    if (typeof obj.meta !== 'object' || Array.isArray(obj.meta)) {
      return { ok: false, error: 'INVALID_META', message: '倒计时附加信息格式无效' };
    }
    meta = obj.meta as Record<string, unknown>;
  }
  return {
    ok: true,
    item: { kind: obj.kind, refKey, durationMs, meta },
  };
}

async function readBinaryBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<Uint8Array> {
  const contentLengthHeader = req.headers['content-length'];
  if (typeof contentLengthHeader === 'string') {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      throw new PayloadTooLargeError();
    }
  }

  return await new Promise<Uint8Array>((resolve, reject) => {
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
        fail(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks);
      resolve(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    };

    const onError = (err: Error) => {
      fail(err);
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

function parseExpectedVersionHeader(
  raw: string | string[] | undefined,
): { ok: true; value: number | undefined } | { ok: false } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== 'string') return { ok: false };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  if (!/^\d+$/.test(trimmed)) return { ok: false };
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0) return { ok: false };
  return { ok: true, value: num };
}

function normalizeContentType(raw: string | string[] | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.split(';')[0]!.trim().toLowerCase();
}

async function readJsonBody(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const contentLengthHeader = req.headers['content-length'];
  if (typeof contentLengthHeader === 'string') {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      throw new PayloadTooLargeError();
    }
  }

  const contentEncoding = String(req.headers['content-encoding'] ?? 'identity').trim().toLowerCase();
  if (contentEncoding !== 'identity' && contentEncoding !== 'gzip') {
    req.resume();
    throw new InvalidJsonError();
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
        fail(new PayloadTooLargeError());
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
          reject(
            err instanceof RangeError || (err as NodeJS.ErrnoException)?.code === 'ERR_BUFFER_TOO_LARGE'
              ? new PayloadTooLargeError()
              : new InvalidJsonError(),
          );
          return;
        }
      }
      const text = raw.toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          reject(new InvalidJsonError());
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new InvalidJsonError());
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

interface DecodedFeedbackImage {
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
  originalName: string | null;
}

function detectImageMagic(
  buf: Buffer,
): { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; ext: 'jpg' | 'png' | 'webp' } | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  return null;
}

function parseFeedbackImages(
  raw: unknown,
): { ok: true; images: DecodedFeedbackImage[] } | { ok: false; message: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, images: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, message: '截图格式不正确，请重新添加。' };
  }
  if (raw.length > FEEDBACK_MAX_IMAGES) {
    return { ok: false, message: `最多只能附带 ${FEEDBACK_MAX_IMAGES} 张截图哦。` };
  }
  const out: DecodedFeedbackImage[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { ok: false, message: '截图格式不正确，请重新添加。' };
    }
    const obj = item as Record<string, unknown>;
    if (typeof obj.dataUrl !== 'string') {
      return { ok: false, message: '截图数据缺失，请重新添加。' };
    }
    const match = DATA_URL_IMAGE_RE.exec(obj.dataUrl.trim());
    if (!match?.[1]) {
      return { ok: false, message: '仅支持 PNG、JPG、WebP 格式的截图哦。' };
    }
    const b64 = match[1].replace(/\s+/g, '');
    if (b64.length > Math.ceil((FEEDBACK_MAX_IMAGE_BYTES * 4) / 3) + 8) {
      return { ok: false, message: '单张截图不能超过 800KB 哦。' };
    }
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0 || buf.length > FEEDBACK_MAX_IMAGE_BYTES) {
      return { ok: false, message: '单张截图不能超过 800KB 哦。' };
    }
    const detected = detectImageMagic(buf);
    if (!detected) {
      return { ok: false, message: '截图内容无法识别，请确认是 PNG / JPG / WebP 图片。' };
    }
    const rawName = typeof obj.name === 'string' ? obj.name.replace(/[\r\n/\\]/g, '').trim().slice(0, 64) : '';
    out.push({
      buffer: buf,
      mimeType: detected.mimeType,
      ext: detected.ext,
      originalName: rawName || null,
    });
  }
  return { ok: true, images: out };
}

function saveFeedbackImagesToDisk(
  images: DecodedFeedbackImage[],
  uploadsDir: string | null,
  nowFn: () => number,
): { attachments: FeedbackAttachmentMeta[]; writtenPaths: string[] } {
  const writtenPaths: string[] = [];
  const attachments: FeedbackAttachmentMeta[] = [];
  if (images.length === 0) {
    return { attachments, writtenPaths };
  }
  try {
    const ts = String(nowFn()).padStart(13, '0').slice(-13);
    if (uploadsDir) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }
    for (const img of images) {
      const filename = `${ts}_${crypto.randomBytes(8).toString('hex')}.${img.ext}`;
      if (uploadsDir) {
        const targetPath = path.join(uploadsDir, filename);
        fs.writeFileSync(targetPath, img.buffer, { mode: 0o640 });
        writtenPaths.push(targetPath);
      }
      attachments.push({
        filename,
        mimeType: img.mimeType,
        sizeBytes: img.buffer.length,
        originalName: img.originalName,
      });
    }
    return { attachments, writtenPaths };
  } catch (err) {
    for (const p of writtenPaths) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore cleanup failure
      }
    }
    throw err;
  }
}

function acceptsEncoding(acceptEncoding: string, name: 'br' | 'gzip'): boolean {
  for (const part of acceptEncoding.toLowerCase().split(',')) {
    const [token, ...params] = part.trim().split(';');
    if (token?.trim() !== name) continue;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    return q ? Number(q.slice(2)) > 0 : true;
  }
  return false;
}

/** 前端版本号取入口脚本的文件名（带内容哈希），换了构建就会变 */
function readBuildId(distDir: string): string | null {
  try {
    const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
    return /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)?.[1] ?? null;
  } catch {
    return null;
  }
}

const ARCHIVE_KEEP_MS = 30 * 24 * 3600 * 1000;

/** 启动时把当前版本的 JS/CSS 存进归档，并清掉 30 天前的；归档出错不影响启动 */
function archiveCurrentAssets(distDir: string, archiveDir: string | null): void {
  if (!archiveDir) return;
  try {
    fs.mkdirSync(archiveDir, { recursive: true });
    const assetsDir = path.join(distDir, 'assets');
    for (const name of fs.readdirSync(assetsDir)) {
      if (!/\.(js|css)$/.test(name)) continue;
      const dst = path.join(archiveDir, name);
      if (!fs.existsSync(dst)) fs.copyFileSync(path.join(assetsDir, name), dst);
    }
    const cutoff = Date.now() - ARCHIVE_KEEP_MS;
    for (const name of fs.readdirSync(archiveDir)) {
      const p = path.join(archiveDir, name);
      const st = fs.statSync(p);
      if (st.isFile() && st.mtimeMs < cutoff && !fs.existsSync(path.join(assetsDir, name))) fs.rmSync(p);
    }
  } catch {
    // 归档只是锦上添花
  }
}

function pickStaticEncoding(acceptEncoding: string): 'br' | 'gzip' | null {
  if (acceptsEncoding(acceptEncoding, 'br')) return 'br';
  if (acceptsEncoding(acceptEncoding, 'gzip')) return 'gzip';
  return null;
}

/** 文件读到一半出错时只断开这一个响应，不能让未处理的流错误把进程带走 */
function pipeFile(res: http.ServerResponse, filePath: string, range?: { start: number; end: number }): void {
  const stream = range ? fs.createReadStream(filePath, range) : fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string | string[]>,
): void {
  const body = JSON.stringify(payload);
  const headers: Record<string, string | number | string[]> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    ...(extraHeaders ?? {}),
  };
  const acceptEncoding = String(res.req?.headers['accept-encoding'] ?? '');
  if (body.length >= JSON_GZIP_MIN_BYTES && acceptsEncoding(acceptEncoding, 'gzip')) {
    const gz = zlib.gzipSync(Buffer.from(body, 'utf8'));
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = gz.byteLength;
    const prevVary = typeof headers.Vary === 'string' ? headers.Vary : '';
    headers.Vary = prevVary && !prevVary.toLowerCase().includes('accept-encoding')
      ? `${prevVary}, Accept-Encoding`
      : prevVary || 'Accept-Encoding';
    res.writeHead(status, headers);
    res.end(gz);
    return;
  }
  res.writeHead(status, headers);
  res.end(body);
}

function rawDataToBufferOrString(data: RawData): string | Uint8Array {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return new Uint8Array(data);
}

class SlidingWindowRateLimiter {
  private readonly max: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly hits = new Map<string, number[]>();

  constructor(max: number, windowMs: number, now: () => number) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
  }

  consume(key: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
    if (this.max <= 0) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(this.windowMs / 1000)) };
    }
    const nowMs = this.now();
    const cutoff = nowMs - this.windowMs;

    // Periodic bound check to prevent unbounded map growth
    if (this.hits.size > 2000) {
      for (const [k, list] of this.hits) {
        const fresh = list.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          this.hits.delete(k);
        } else {
          this.hits.set(k, fresh);
        }
      }
    }

    const existing = this.hits.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length >= this.max) {
      this.hits.set(key, active);
      const oldest = active[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      return { allowed: false, retryAfterSec };
    }

    active.push(nowMs);
    this.hits.set(key, active);
    return { allowed: true };
  }
}

export interface AppServerInstance {
  server: http.Server;
  db: AppDatabase;
  hub: WorldPresenceHub;
  townMirrors: TownMirrorPool;
  spooler: OpsTelemetrySpooler;
  listen: (port?: number, host?: string) => Promise<{ port: number; host: string; url: string }>;
  close: () => Promise<void>;
}

export function createAppServer(options: AppServerOptions = {}): AppServerInstance {
  const now = options.now ?? Date.now;
  const dbPath = options.dbPath ?? path.resolve('data/snjlw.sqlite');
  const distDir = path.resolve(options.distDir ?? 'dist');
  const rateLimitMax = options.rateLimitMax ?? 20;
  const rateLimitWindowMs = options.rateLimitWindowMs ?? 60_000;
  const feedbackRateLimitMax = options.feedbackRateLimitMax ?? 10;
  const feedbackRateLimitWindowMs = options.feedbackRateLimitWindowMs ?? 10 * 60_000;
  const botFeedbackRateLimitMax = options.botFeedbackRateLimitMax ?? 30;
  const botFeedbackRateLimitWindowMs = options.botFeedbackRateLimitWindowMs ?? 5 * 60_000;
  const botDiagRateLimitMax = options.botDiagRateLimitMax ?? 60;
  const botDiagRateLimitWindowMs = options.botDiagRateLimitWindowMs ?? 60_000;
  const telemetryRateLimitMax = options.telemetryRateLimitMax ?? 60;
  const telemetryRateLimitWindowMs = options.telemetryRateLimitWindowMs ?? 60_000;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 20_000;
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 45_000;
  const defaultPort = options.port ?? 8795;
  const defaultHost = options.host ?? '127.0.0.1';

  const db = new AppDatabase(dbPath, now);
  const feedbackUploadsDir =
    dbPath === ':memory:' ? null : path.resolve(path.dirname(dbPath), 'feedback_uploads');
  const assetArchiveDir =
    options.assetArchiveDir !== undefined
      ? options.assetArchiveDir
      : dbPath === ':memory:'
        ? null
        : path.resolve(path.dirname(dbPath), 'asset-archive');
  archiveCurrentAssets(distDir, assetArchiveDir);
  const buildId = readBuildId(distDir);
  const hub = new WorldPresenceHub({
    now,
    buildId,
    enforcePrivateSoloMaps:
      options.enforcePrivateSoloMaps ?? process.env.SNJLW_ENFORCE_PRIVATE_SOLO_MAPS === '1',
    resolveVerifiedProfile: (userId, slotIndex) => db.getVerifiedWsProfile(userId, slotIndex),
  });
  const townMirrors = new TownMirrorPool({ db, now });
  const LEADERBOARD_CACHE_TTL_MS = 20_000;
  const leaderboardCache = new Map<
    LeaderboardKind,
    { cachedAt: number; updatedAt: string; rows: RankedLeaderboardRow[] }
  >();
  const rateLimiter = new SlidingWindowRateLimiter(rateLimitMax, rateLimitWindowMs, now);
  const feedbackRateLimiter = new SlidingWindowRateLimiter(
    feedbackRateLimitMax,
    feedbackRateLimitWindowMs,
    now,
  );
  const botFeedbackRateLimiter = new SlidingWindowRateLimiter(
    botFeedbackRateLimitMax,
    botFeedbackRateLimitWindowMs,
    now,
  );
  const botDiagRateLimiter = new SlidingWindowRateLimiter(
    botDiagRateLimitMax,
    botDiagRateLimitWindowMs,
    now,
  );
  const telemetryRateLimiter = new SlidingWindowRateLimiter(
    telemetryRateLimitMax,
    telemetryRateLimitWindowMs,
    now,
  );
  const startedAtMs = now();

  const rawDb = db.getRawDb();
  const telemetrySink = resolveTelemetrySinkMode(options.telemetrySink);
  const envSpoolDir = (process.env.SNJLW_SPOOL_DIR ?? '').trim();
  const resolvedSpoolDir =
    options.spoolDir !== undefined
      ? options.spoolDir
      : telemetrySink === 'spool'
        ? envSpoolDir || (dbPath === ':memory:' ? null : path.resolve(path.dirname(dbPath), 'obs-spool'))
        : null;
  const envSpoolSalt = (process.env.SNJLW_SPOOL_HASH_SALT ?? '').trim();
  let resolvedSpoolHashSalt: string | undefined = options.spoolHashSalt || envSpoolSalt || undefined;
  if (!resolvedSpoolHashSalt && telemetrySink === 'spool' && resolvedSpoolDir) {
    try {
      const existingSalt = getOpsMeta(rawDb, 'spool_hash_salt');
      if (existingSalt && existingSalt.trim().length >= 16) {
        resolvedSpoolHashSalt = existingSalt.trim();
      } else {
        const candidateSalt = crypto.randomBytes(16).toString('hex');
        rawDb
          .prepare('INSERT OR IGNORE INTO ops_meta (key, value, updated_at) VALUES (?, ?, ?)')
          .run('spool_hash_salt', candidateSalt, new Date(now()).toISOString());
        resolvedSpoolHashSalt = getOpsMeta(rawDb, 'spool_hash_salt') || candidateSalt;
      }
    } catch {
      // Read-only or non-standard DB: fall back to ephemeral in-memory salt without blocking startup.
    }
  }
  const opsSpooler = new OpsTelemetrySpooler({
    sinkMode: telemetrySink,
    spoolDir: resolvedSpoolDir,
    maxSpoolBytes: options.maxSpoolBytes,
    hashSalt: resolvedSpoolHashSalt,
    liveBuildId: buildId,
    now,
  });
  const opsMetrics = new OpsMetricsCollector(rawDb, { now });
  const telemetryPruner =
    telemetrySink === 'sqlite' ? startDailyTelemetryPruner(rawDb, { now }) : null;
  let spoolRouteFlushTimer: ReturnType<typeof setInterval> | null = null;
  if (telemetrySink === 'sqlite') {
    opsMetrics.startPeriodicFlush();
  } else {
    spoolRouteFlushTimer = setInterval(() => {
      opsSpooler.flushRouteBucketsToSpool();
    }, 60_000);
    spoolRouteFlushTimer.unref();
  }
  const measureSql = <T>(
    targetDb: ReturnType<AppDatabase['getRawDb']>,
    label: string,
    fn: () => T,
    clock: () => number = now,
  ): T => {
    if (telemetrySink === 'sqlite') {
      return measureSqlToSqlite(targetDb, label, fn, clock);
    }
    const start = performance.now();
    let recordedBusy = false;
    try {
      return fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/SQLITE_BUSY|database is locked/i.test(msg)) {
        recordedBusy = true;
        opsSpooler.recordSqlSpan(label, performance.now() - start, true);
      }
      throw err;
    } finally {
      if (!recordedBusy) {
        const elapsed = performance.now() - start;
        if (elapsed > 50) {
          opsSpooler.recordSqlSpan(label, elapsed, false);
        }
      }
    }
  };
  const handleAdminOpsSummaryRoute = createAdminOpsSummaryHandler(rawDb, {
    startedAtMs,
    dbPath,
    collector: telemetrySink === 'sqlite' ? opsMetrics : undefined,
    flushPending: telemetrySink === 'sqlite',
    now,
    getWsOnlineCount: () => hub.getOnlineCount(),
    getBuildId: () => buildId,
  });

  const handleBotDiagRoute = createBotDiagRouteHandler({
    rawDb,
    isAuthorized: isAuthorizedDiagBot,
    consumeRateLimit: (req) => botDiagRateLimiter.consume(`bot-diag:${getClientIp(req)}`),
    sendJson,
    startedAtMs,
    now,
    getWsOnlineCount: () => hub.getOnlineCount(),
    getBuildId: () => buildId,
    readPlayerSpoolEvents:
      telemetrySink === 'spool'
        ? async ({ userId, sinceMs, untilMs, limit }) => {
            const snap = opsSpooler.getReadOnlySnapshot();
            const userBucket = opsSpooler.getUserBucket(userId);
            if (!userBucket) return null;
            return readPlayerSpoolEvents({
              spoolDir: snap.spoolDir,
              userBucket,
              sinceMs,
              untilMs,
              limit,
              pendingText: snap.pendingText,
              activeSegmentPath: snap.activeSegmentPath,
              activeSegmentBytes: snap.activeSegmentBytes,
            });
          }
        : undefined,
    getSpoolRecentErrors15m:
      telemetrySink === 'spool'
        ? (nowMs) => opsSpooler.getRecentClientErrors15m(nowMs)
        : undefined,
  });

  const quotaStore = new QuotaStore(rawDb, { now });
  const handleQuotaRoute = createQuotaRouteHandler({
    store: quotaStore,
    now,
    sendJson,
    isAdmin: isAuthorizedAdmin,
    getAuthUserId: (req) => db.getSessionUser(extractAuthToken(req))?.id ?? null,
    recheckAuth: (req, res, initialUserId) => Boolean(recheckActiveSession(req, res, initialUserId)),
    assertSessionInTx: (req, userId) => assertSessionActiveInTxForReq(req, userId),
  });

  const resolveEventNow = (): number => {
    if (options.now) return now();
    const rawMs = process.env.SNJLW_EVENT_NOW_MS;
    if (rawMs !== undefined && rawMs.trim() !== '') {
      const parsed = Number(rawMs);
      if (Number.isFinite(parsed)) return parsed;
    }
    const rawIso = process.env.SNJLW_EVENT_NOW_ISO;
    if (rawIso !== undefined && rawIso.trim() !== '') {
      const parsed = Date.parse(rawIso);
      if (Number.isFinite(parsed)) return parsed;
    }
    return now();
  };

  const actionsEngine = new AuthoritativeActionsEngine({
    rawDb,
    quotaStore,
    now,
    eventNow: resolveEventNow,
  });

  const lantern = new LanternRooms(db, now);
  const lanternPolls = new SlidingWindowRateLimiter(180, 60_000, now);
  const lanternEntries = new SlidingWindowRateLimiter(12, 60_000, now);

  const pvpStore = new PvpStore(rawDb, { now });
  const pvpRooms = new PvpRoomManager({
    store: pvpStore,
    resolveConnectionSlot: (connId) => hub.getClientSlotIndex(connId),
    resolveUserSave: (userId, slotIndex) => db.getPvpSavedRoster(userId, slotIndex),
    resolveTownMirrorTarget: (quwanId) => db.getTownMirrorSparTarget(quwanId),
    claimTownMirrorReward: (params) => db.claimTownMirrorSparReward(params),
    onTelemetry: (event, userId, meta) => {
      if (closed) return;
      try {
        const payloadItem = {
          eventName: event,
          mapId: 'battle_center',
          tutorialStep: null,
          metaJson: serializeCappedMetaJson(meta),
        };
        if (telemetrySink === 'sqlite') {
          db.insertTelemetryBatch({
            sessionId: `srv_pvp_${userId}`,
            userId,
            quwanId: null,
            events: [payloadItem],
          });
        } else {
          opsSpooler.ingestLegacyBatch({
            sessionId: `srv_pvp_${userId}`,
            userId,
            buildId,
            events: [payloadItem],
          });
        }
      } catch {
        // ignore telemetry persistence errors during disconnect/shutdown
      }
    },
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });
  const activeSockets = new Map<string, WebSocket>();
  let closed = false;

  const heartbeatTimer =
    heartbeatIntervalMs > 0
      ? setInterval(() => {
          if (closed) return;
          hub.evictTimedOut(heartbeatTimeoutMs);
          for (const [connId, ws] of activeSockets) {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.ping();
              } catch {
                activeSockets.delete(connId);
                hub.removeClient(connId);
                pvpRooms.handleDisconnect(connId);
              }
            }
          }
        }, heartbeatIntervalMs)
      : null;
  heartbeatTimer?.unref();

  // dist 在容器生命周期内不变：每个文本资源按编码只压一次，异步压缩不阻塞事件循环
  const compressedStatic = new Map<string, Promise<Buffer>>();
  const getCompressedStatic = (filePath: string, stat: fs.Stats, encoding: 'br' | 'gzip'): Promise<Buffer> => {
    const key = `${encoding}:${filePath}:${stat.size}:${stat.mtimeMs}`;
    const cached = compressedStatic.get(key);
    if (cached) return cached;
    const job = fs.promises.readFile(filePath).then(
      (raw) =>
        new Promise<Buffer>((resolve, reject) => {
          const done = (err: Error | null, out: Buffer) => (err ? reject(err) : resolve(out));
          if (encoding === 'br') {
            zlib.brotliCompress(
              raw,
              {
                params: {
                  [zlib.constants.BROTLI_PARAM_QUALITY]: 9,
                  [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
                },
              },
              done,
            );
          } else {
            zlib.gzip(raw, { level: 9 }, done);
          }
        }),
    );
    job.catch(() => compressedStatic.delete(key));
    compressedStatic.set(key, job);
    return job;
  };

  const serveStatic = (req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
      return;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const resolved = path.resolve(distDir, relPath);
    if (resolved !== distDir && !resolved.startsWith(distDir + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let filePath = resolved;
    let stat: fs.Stats | null;
    try {
      stat = fs.statSync(filePath);
      if (stat.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        stat = fs.statSync(filePath);
      }
    } catch {
      stat = null;
    }

    if ((!stat || !stat.isFile()) && assetArchiveDir && /^assets\/[A-Za-z0-9._-]+$/.test(relPath)) {
      const archived = path.join(assetArchiveDir, path.basename(relPath));
      try {
        const archivedStat = fs.statSync(archived);
        if (archivedStat.isFile()) {
          filePath = archived;
          stat = archivedStat;
        }
      } catch {
        // 归档里也没有
      }
    }

    if (!stat || !stat.isFile()) {
      const hasExt = path.extname(relPath).length > 0;
      if (hasExt) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      // SPA fallback for non-API routes without file extension
      const fallbackIndex = path.join(distDir, 'index.html');
      try {
        const indexStat = fs.statSync(fallbackIndex);
        if (indexStat.isFile()) {
          filePath = fallbackIndex;
          stat = indexStat;
        }
      } catch {
        stat = null;
      }
    }

    if (!stat || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const isHtml = ext === '.html';
    const isProbeAsset = decodedPath === '/assets/probe.png' || decodedPath === '/assets/probe.webp';
    const isNoCacheRootFile = decodedPath === '/sw.js' || decodedPath === '/assets-manifest.json';
    const isHashedAsset =
      decodedPath.startsWith('/assets/') ||
      path.relative(distDir, filePath).startsWith(`assets${path.sep}`);
    const cacheControl = isProbeAsset
      ? 'no-store'
      : isHtml || isNoCacheRootFile
        ? 'no-cache'
        : isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=3600';

    const rangeHeader = req.headers.range;
    const compressible = STATIC_COMPRESSIBLE_EXTS.has(ext) && stat.size >= STATIC_COMPRESS_MIN_BYTES;
    const encoding =
      compressible && typeof rangeHeader !== 'string'
        ? pickStaticEncoding(String(req.headers['accept-encoding'] ?? ''))
        : null;
    if (encoding) {
      const fileStat = stat;
      getCompressedStatic(filePath, fileStat, encoding).then(
        (buf) => {
          res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Encoding': encoding,
            'Content-Length': buf.byteLength,
            'Cache-Control': cacheControl,
            Vary: 'Accept-Encoding',
          });
          res.end(req.method === 'HEAD' ? undefined : buf);
        },
        () => {
          res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': fileStat.size,
            'Cache-Control': cacheControl,
            Vary: 'Accept-Encoding',
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          pipeFile(res, filePath);
        },
      );
      return;
    }

    if (typeof rangeHeader === 'string' && stat.size > 0) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < stat.size) {
          res.writeHead(206, {
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Cache-Control': cacheControl,
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          pipeFile(res, filePath, { start, end });
          return;
        }
      }
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
      ...(compressible ? { Vary: 'Accept-Encoding' } : {}),
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    pipeFile(res, filePath);
  };

  const requireActiveSession = (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): AuthUser | null => {
    const state = db.getSessionState(extractAuthToken(req));
    if (state.status === 'active') {
      return state.user;
    }
    if (state.status === 'replaced') {
      sendJson(res, 401, {
        error: 'SESSION_REPLACED',
        message: '你的账号已在另一处登录，当前连接已断开',
      });
      return null;
    }
    sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
    return null;
  };

  const recheckActiveSession = (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    initialUserId: number,
  ): AuthUser | null => {
    const current = requireActiveSession(req, res);
    if (!current) return null;
    const expectedAcct = req.headers['x-page-account'];
    if (
      current.id !== initialUserId ||
      (expectedAcct !== undefined && String(current.id) !== expectedAcct)
    ) {
      sendJson(res, 401, {
        error: 'SESSION_REPLACED',
        message: '这个窗口的账号已切换，请重新进入游戏。',
      });
      return null;
    }
    return current;
  };

  const sendAuthFailure = (
    res: http.ServerResponse,
    error: 'SESSION_REPLACED' | 'UNAUTHORIZED',
  ): void => {
    if (error === 'SESSION_REPLACED') {
      sendJson(res, 401, {
        error: 'SESSION_REPLACED',
        message: '你的账号已在另一处登录，当前连接已断开',
      });
    } else {
      sendJson(res, 401, { error: 'UNAUTHORIZED', message: '请先登录账号' });
    }
  };

  const extractSessionTokenHash = (req: http.IncomingMessage): string | undefined => {
    const rawToken = extractAuthToken(req);
    return rawToken ? hashSessionToken(rawToken) : undefined;
  };

  const assertSessionActiveInTxForReq = (req: http.IncomingMessage, userId: number): void => {
    const expectedAcct = req.headers['x-page-account'];
    if (expectedAcct !== undefined && String(userId) !== expectedAcct) {
      throw new SessionAuthError('SESSION_REPLACED');
    }
    const tokenHash = extractSessionTokenHash(req);
    if (!tokenHash) {
      throw new SessionAuthError('UNAUTHORIZED');
    }
    db.assertSessionHashActiveInTx(tokenHash, userId);
  };

  const handleActionsRoute = createActionsRouteHandler({
    winningPair: (req, userId, slotIndex, version, gameId) => lantern.winningPair({
      userId, sessionHash: hashSessionToken(extractAuthToken(req)!), slotIndex, version,
    }, gameId),
    engine: actionsEngine,
    requireAuthUser: requireActiveSession,
    recheckAuthUser: recheckActiveSession,
    getSessionTokenHash: extractSessionTokenHash,
    sendJson,
  });

  const handleApi = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();
    const slotHeader = req.headers['x-slot-version'];
    const selectedVersion = slotHeader === undefined
      ? undefined
      : typeof slotHeader === 'string' && /^[1-9]\d*$/.test(slotHeader) ? Number(slotHeader) : NaN;


    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        uptimeSec: Math.max(0, Math.floor((now() - startedAtMs) / 1000)),
        wsOnlineCount: hub.getOnlineCount(),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/changelog') {
      sendJson(res, 200, { ok: true, ...loadChangelog() }, { 'Cache-Control': 'public, max-age=60' });
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/register') {
      const ipLimit = rateLimiter.consume(`auth:ip:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        sendJson(
          res,
          429,
          { error: 'RATE_LIMITED', message: '操作过于频繁，请稍后再试' },
          { 'Retry-After': String(ipLimit.retryAfterSec) },
        );
        return;
      }

      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      if (typeof body.username === 'string' && body.username.trim()) {
        const acctLimit = rateLimiter.consume(`auth:reg:${body.username.trim().toLowerCase()}`);
        if (!acctLimit.allowed) {
          sendJson(
            res,
            429,
            { error: 'RATE_LIMITED', message: '该账号注册请求过于频繁，请稍后再试' },
            { 'Retry-After': String(acctLimit.retryAfterSec) },
          );
          return;
        }
      }

      const created = await db.createUserAsync({
        username: body.username,
        password: body.password,
        preferredQuwanId: body.preferredQuwanId,
      });

      if (!created.ok) {
        sendJson(res, created.status, { error: created.error, message: created.message });
        return;
      }

      const session = db.createSession(created.user.id);
      db.ensureHolidayEventQualified(created.user.id, NEW_YEAR_2027_EVENT_KEY, resolveEventNow());
      const cookie = formatSessionCookie(session.token, SESSION_MAX_AGE_SEC, isHttpsRequest(req));
      sendJson(
        res,
        201,
        {
          user: created.user,
          slots: [null, null, null],
          token: session.token,
        },
        { 'Set-Cookie': cookie },
      );
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const ipLimit = rateLimiter.consume(`auth:ip:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        sendJson(
          res,
          429,
          { error: 'RATE_LIMITED', message: '登录尝试过于频繁，请稍后再试' },
          { 'Retry-After': String(ipLimit.retryAfterSec) },
        );
        return;
      }

      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      if (typeof body.identifier === 'string' && body.identifier.trim()) {
        const acctLimit = rateLimiter.consume(`auth:acct:${body.identifier.trim().toLowerCase()}`);
        if (!acctLimit.allowed) {
          sendJson(
            res,
            429,
            { error: 'RATE_LIMITED', message: '该账号登录尝试过于频繁，请稍后再试' },
            { 'Retry-After': String(acctLimit.retryAfterSec) },
          );
          return;
        }
      }

      const user = await db.verifyLoginAsync(body.identifier, body.password);
      if (!user) {
        sendJson(res, 401, {
          error: 'INVALID_CREDENTIALS',
          message: '账号或密码错误',
        });
        return;
      }

      const session = db.createSession(user.id);
      db.ensureHolidayEventQualified(user.id, NEW_YEAR_2027_EVENT_KEY, resolveEventNow());
      hub.evictUser(user.id);
      const slots = db.listSaveSlots(user.id);
      const cookie = formatSessionCookie(session.token, SESSION_MAX_AGE_SEC, isHttpsRequest(req));
      sendJson(
        res,
        200,
        {
          user,
          slots,
          token: session.token,
        },
        { 'Set-Cookie': cookie },
      );
      return;
    }

    // A login in another tab changes cookies even on an old game's page.
    // Never use the hint for authentication or as a database lookup key.
    const expectedAccount = req.headers['x-page-account'];
    if (expectedAccount !== undefined && !pathname.startsWith('/api/admin/')) {
      const session = db.getSessionState(extractAuthToken(req));
      if (session.status === 'active' && String(session.user.id) !== expectedAccount) {
        sendJson(res, 401, {
          error: 'SESSION_REPLACED',
          message: '这个窗口的账号已切换，请重新进入游戏。',
        });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/lantern/room') {
      // Read first so even a session replaced mid-upload cannot act on the room.
      const body = await readJsonBody(req, 2048);
      const user = requireActiveSession(req, res);
      if (!user) return;
      const slotIndex = parseSlotIndex(body.slotIndex);
      if (expectedAccount !== String(user.id) || slotIndex === null || selectedVersion === undefined) {
        sendJson(res, 412, { error: 'SLOT_RETIRED', message: RETIRED_SLOT_MESSAGE });
        return;
      }
      const limits = body.action === 'create' || body.action === 'join' ? lanternEntries : lanternPolls;
      const limit = limits.consume(String(user.id));
      if (!limit.allowed) {
        sendJson(res, 429, { error: 'RATE_LIMITED', message: '先休息一会儿再试吧。' },
          { 'Retry-After': String(limit.retryAfterSec) });
        return;
      }
      try {
        const room = lantern.handle({
          userId: user.id, sessionHash: hashSessionToken(extractAuthToken(req)!),
          slotIndex, version: selectedVersion,
        }, body);
        sendJson(res, 200, { ok: true, room });
      } catch (error) {
        if (!(error instanceof LanternError)) throw error;
        sendJson(res, error.status, { error: error.code, message: error.message });
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const token = extractAuthToken(req);
      db.deleteSession(token);
      const clearCookie = formatSessionCookie('', 0, isHttpsRequest(req));
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
      return;
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const token = extractAuthToken(req);
      const state = db.getSessionState(token);
      if (state.status !== 'active') {
        const extraHeaders =
          state.status === 'replaced' ? { 'X-Session-Replaced': '1' } : undefined;
        sendJson(res, 200, { authenticated: false, user: null, slots: [] }, extraHeaders);
        return;
      }
      db.ensureHolidayEventQualified(state.user.id, NEW_YEAR_2027_EVENT_KEY, resolveEventNow());
      sendJson(res, 200, {
        authenticated: true,
        user: state.user,
        slots: db.listSaveSlots(state.user.id),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/saves') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      db.ensureHolidayEventQualified(user.id, NEW_YEAR_2027_EVENT_KEY, resolveEventNow());
      sendJson(
        res,
        200,
        { slots: db.listSaveSlots(user.id) },
        { 'X-Save-Protocol': 'snjlw-bin-v2' },
      );
      return;
    }

    if (method === 'GET' && pathname === '/api/events/newyear-nianshou') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const serverNowMs = resolveEventNow();
      db.ensureHolidayEventQualified(user.id, NEW_YEAR_2027_EVENT_KEY, serverNowMs);
      const grant = db.getHolidayEventGrant(user.id, NEW_YEAR_2027_EVENT_KEY);
      const phase = getNewYearNianshouPhase(serverNowMs);
      const qualified = Boolean(grant);
      const claimed = Boolean(grant && grant.claimedAt !== null);
      const canClaimNow = qualified && !claimed && isWithinNewYearClaimWindow(serverNowMs);
      sendJson(res, 200, {
        ok: true,
        eventKey: NEW_YEAR_2027_EVENT_KEY,
        phase,
        serverNowMs,
        qualified,
        claimed,
        canClaimNow,
        qualifiedAt: grant?.qualifiedAt ?? null,
        claimedAt: grant?.claimedAt ?? null,
        claimedSlotIndex: grant?.claimedSlotIndex ?? null,
        qualifyStartAt: NEW_YEAR_2027_QUALIFY_START_MS,
        qualifyEndAt: NEW_YEAR_2027_QUALIFY_END_MS,
        claimDeadlineAt: NEW_YEAR_2027_CLAIM_DEADLINE_MS,
        summary: getNewYearNianshouSummary(),
      });
      return;
    }

    const saveCreateMatch = /^\/api\/save\/([^/]+)\/create$/.exec(pathname);
    if (method === 'POST' && saveCreateMatch?.[1] !== undefined) {
      const user = requireActiveSession(req, res);
      if (!user) return;

      const slotIndex = parseSlotIndex(saveCreateMatch[1]);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }

      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      const nameCheck = validateCreatePlayerName(body.playerName);
      if (!nameCheck.ok) {
        sendJson(res, 400, { error: 'INVALID_PLAYER_NAME', message: nameCheck.message });
        return;
      }
      if (body.gender !== 'M' && body.gender !== 'F') {
        sendJson(res, 400, { error: 'INVALID_GENDER', message: '角色性别必须为 M 或 F' });
        return;
      }
      if (typeof body.starterId !== 'string' || !VALID_STARTER_IDS.has(body.starterId as StarterSpeciesId)) {
        sendJson(res, 400, {
          error: 'INVALID_STARTER',
          message: '初始主宠必须为 youyalu、huoxintu 或 boboxiong',
        });
        return;
      }
      if (body.serverName !== undefined && typeof body.serverName !== 'string') {
        sendJson(res, 400, { error: 'INVALID_SERVER_NAME', message: '服务器名称格式无效' });
        return;
      }
      const serverName = sanitizeSingleLine(body.serverName, 40) ?? '0001 源深镇';

      const freshSave = createAuthoritativeFreshSave(
        slotIndex,
        nameCheck.value,
        body.gender,
        serverName,
        body.starterId as StarterSpeciesId,
        activeUser.quwanId,
        now(),
      );
      const validated = validateSaveSlotPayload(freshSave, slotIndex);
      if (!validated.ok) {
        sendJson(res, 500, { error: 'CREATE_SAVE_FAILED', message: validated.error });
        return;
      }

      const rawToken = extractAuthToken(req);
      const sessionTokenHash = rawToken ? hashSessionToken(rawToken) : undefined;
      const result = db.upsertSaveSlot(activeUser.id, slotIndex, validated.save, 0, 'create', {
        sessionTokenHash,
      });
      if (!result.ok) {
        if ('status' in result && result.status === 401) {
          sendAuthFailure(res, result.error);
          return;
        }
        sendJson(res, 409, { error: 'SLOT_OCCUPIED', message: '该存档槽位已有角色' });
        return;
      }

      db.deliverMilestoneMail(activeUser.id, activeUser.quwanId, 'welcome_yuanshen');
      townMirrors.notifyUserSaveChanged(activeUser.id);

      sendJson(
        res,
        201,
        {
          ok: true,
          slotIndex,
          version: result.version,
          updatedAt: result.updatedAt,
          save: validated.save,
        },
        {
          'X-Save-Version': String(result.version),
          'X-Save-Updated-At': result.updatedAt,
          'X-Save-Protocol': 'snjlw-bin-v2',
          ...(result.stateHash ? { 'X-State-Hash': result.stateHash } : {}),
        },
      );
      return;
    }

    // Shared full-snapshot write handler used identically by `PUT /api/save/:slot`
    // and the compatibility fallback `POST /api/save/:slot/sync` (for gateways/browsers
    // such as iOS Quark that reject PATCH/PUT at HTTP/2 ingress with non-business 400).
    const handleFullSaveWrite = async (
      user: AuthUser,
      slotIndex: 0 | 1 | 2,
      opts?: { measureSlowSql?: boolean },
    ): Promise<void> => {
      const runSaveDb = <T>(label: string, fn: () => T): T =>
        opts?.measureSlowSql ? measureSql(rawDb, label, fn, now) : fn();
      const contentType = normalizeContentType(req.headers['content-type']);
      if (contentType === CONTENT_TYPE_SNAPSHOT_BIN) {
        const expectedRes = parseExpectedVersionHeader(req.headers['x-expected-version']);
        if (!expectedRes.ok) {
          sendJson(res, 400, { error: 'INVALID_EXPECTED_VERSION', message: '版本号格式无效' });
          return;
        }
        const rawWriteId = typeof req.headers['x-client-write-id'] === 'string'
          ? req.headers['x-client-write-id'].trim()
          : '';
        if (rawWriteId && !SAFE_CLIENT_WRITE_ID_RE.test(rawWriteId)) {
          sendJson(res, 400, { error: 'INVALID_WRITE_ID', message: '写入幂等标识格式无效' });
          return;
        }
        const rawStateHash = typeof req.headers['x-state-hash'] === 'string'
          ? req.headers['x-state-hash'].trim().toLowerCase()
          : '';
        if (rawStateHash && !SAFE_STATE_HASH_RE.test(rawStateHash)) {
          sendJson(res, 400, { error: 'INVALID_STATE_HASH', message: '存档状态哈希格式无效' });
          return;
        }

        const frame = await readBinaryBody(req, SAVE_BODY_LIMIT_BYTES);
        const preDecoded = await decodeSnapshotAsync(frame);
        const activeUser = recheckActiveSession(req, res, user.id);
        if (!activeUser) return;
        const rawToken = extractAuthToken(req);
        const sessionTokenHash = rawToken ? hashSessionToken(rawToken) : undefined;
        const result = runSaveDb('save.putBinarySnapshot', () =>
          db.putBinarySnapshot(activeUser.id, slotIndex, frame, {
            expectedVersion: expectedRes.value,
            clientWriteId: rawWriteId || undefined,
            expectedStateHash: rawStateHash || undefined,
            preDecoded,
            sessionTokenHash,
          }),
        );
        if (!result.ok) {
          if (result.status === 401) {
            sendAuthFailure(res, result.error);
          } else if (result.status === 412) {
            sendJson(res, 412, { error: result.error, message: RETIRED_SLOT_MESSAGE });
          } else if (result.status === 409) {
            sendJson(
              res,
              409,
              result.conflict,
              result.conflict.serverHash ? { 'X-State-Hash': result.conflict.serverHash } : undefined,
            );
          } else {
            sendJson(res, 400, { error: result.error, message: result.message });
          }
          return;
        }
        if (!result.deduped) {
          townMirrors.notifyUserSaveChanged(activeUser.id);
        }
        sendJson(res, 200, result, {
          'X-Save-Version': String(result.version),
          'X-Save-Updated-At': result.updatedAt,
          'X-State-Hash': result.stateHash,
          'X-Save-Protocol': 'snjlw-bin-v2',
        });
        return;
      }

      if (contentType !== '' && contentType !== 'application/json' && contentType !== 'text/plain') {
        sendJson(res, 415, { error: 'UNSUPPORTED_MEDIA_TYPE', message: '不支持的存档内容类型' });
        return;
      }

      const body = await readJsonBody(req, SAVE_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;

      const validated = validateSaveSlotPayload(body.save, slotIndex);
      if (!validated.ok) {
        sendJson(res, 400, { error: 'INVALID_SAVE', message: validated.error });
        return;
      }

      let expectedVersion: number | undefined;
      if (body.expectedVersion !== undefined) {
        if (
          typeof body.expectedVersion !== 'number' ||
          !Number.isInteger(body.expectedVersion) ||
          body.expectedVersion < 0
        ) {
          sendJson(res, 400, { error: 'INVALID_EXPECTED_VERSION', message: '版本号格式无效' });
          return;
        }
        expectedVersion = body.expectedVersion;
      }

      const rawToken = extractAuthToken(req);
      const sessionTokenHash = rawToken ? hashSessionToken(rawToken) : undefined;
      const result = runSaveDb('save.upsertSlot', () =>
        db.upsertSaveSlot(activeUser.id, slotIndex, validated.save, expectedVersion, 'put', {
          sessionTokenHash,
        }),
      );
      if (!result.ok) {
        if ('status' in result && result.status === 401) {
          sendAuthFailure(res, result.error);
        } else if ('error' in result) {
          sendJson(res, 412, { error: result.error, message: RETIRED_SLOT_MESSAGE });
        } else {
          sendJson(
            res,
            409,
            result.conflict,
            result.conflict.serverHash ? { 'X-State-Hash': result.conflict.serverHash } : undefined,
          );
        }
        return;
      }

      townMirrors.notifyUserSaveChanged(activeUser.id);
      sendJson(res, 200, result, {
        'X-Save-Version': String(result.version),
        'X-Save-Updated-At': result.updatedAt,
        'X-Save-Protocol': 'snjlw-bin-v2',
        ...(result.stateHash ? { 'X-State-Hash': result.stateHash } : {}),
      });
    };

    const saveSyncMatch = /^\/api\/save\/([^/]+)\/sync$/.exec(pathname);
    if (method === 'POST' && saveSyncMatch?.[1] !== undefined) {
      const user = requireActiveSession(req, res);
      if (!user) return;

      const slotIndex = parseSlotIndex(saveSyncMatch[1]);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }

      await handleFullSaveWrite(user, slotIndex, { measureSlowSql: true });
      return;
    }

    const saveMatch = /^\/api\/save\/([^/]+)$/.exec(pathname);
    if (saveMatch?.[1] !== undefined) {
      const user = requireActiveSession(req, res);
      if (!user) return;

      const slotIndex = parseSlotIndex(saveMatch[1]);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }

      if (method === 'GET') {
        const acceptHeader = String(req.headers.accept ?? '').toLowerCase();
        const wantsBinary = acceptHeader.includes(CONTENT_TYPE_SNAPSHOT_BIN);
        if (!wantsBinary) {
          const jsonRecord = db.getSaveSlotForJson(user.id, slotIndex);
          if (!jsonRecord) {
            sendJson(res, 404, { error: 'SLOT_EMPTY', message: '该存档槽位为空' });
            return;
          }
          sendJson(
            res,
            200,
            {
              slotIndex: jsonRecord.slotIndex,
              version: jsonRecord.version,
              updatedAt: jsonRecord.updatedAt,
              save: jsonRecord.save,
            },
            {
              'X-Save-Version': String(jsonRecord.version),
              'X-Save-Updated-At': jsonRecord.updatedAt,
              'X-Save-Protocol': 'snjlw-bin-v2',
              Vary: 'Accept, Accept-Encoding',
              ...(jsonRecord.stateHash ? { 'X-State-Hash': jsonRecord.stateHash } : {}),
            },
          );
          return;
        }

        const record = db.getSaveSlotWithBinary(user.id, slotIndex);
        if (!record) {
          sendJson(res, 404, { error: 'SLOT_EMPTY', message: '该存档槽位为空' });
          return;
        }
        const saveHeaders: Record<string, string> = {
          'X-Save-Version': String(record.version),
          'X-Save-Updated-At': record.updatedAt,
          'X-Save-Protocol': 'snjlw-bin-v2',
          Vary: 'Accept, Accept-Encoding',
          ...(record.stateHashHex ? { 'X-State-Hash': record.stateHashHex } : {}),
        };
        if (record.snapshotBin && record.stateHashHex) {
          res.writeHead(200, {
            'Content-Type': CONTENT_TYPE_SNAPSHOT_BIN,
            'Cache-Control': 'no-store',
            'Content-Length': record.snapshotBin.byteLength,
            ...saveHeaders,
          });
          res.end(record.snapshotBin);
          return;
        }
        sendJson(
          res,
          200,
          {
            slotIndex: record.slotIndex,
            version: record.version,
            updatedAt: record.updatedAt,
            save: record.save,
          },
          saveHeaders,
        );
        return;
      }

      if (method === 'PUT') {
        await handleFullSaveWrite(user, slotIndex);
        return;
      }

      if (method === 'PATCH') {
        const contentType = normalizeContentType(req.headers['content-type']);
        if (contentType !== CONTENT_TYPE_DELTA_BIN) {
          sendJson(res, 415, {
            error: 'UNSUPPORTED_MEDIA_TYPE',
            message: '增量存档仅支持 application/vnd.snjlw.delta+bin',
          });
          return;
        }
        const frame = await readBinaryBody(req, SAVE_BODY_LIMIT_BYTES);
        const preDecompressed = await decompressDeltaFrameAsync(frame);
        const activeUser = recheckActiveSession(req, res, user.id);
        if (!activeUser) return;
        const rawToken = extractAuthToken(req);
        const sessionTokenHash = rawToken ? hashSessionToken(rawToken) : undefined;
        const result = db.applyBinaryDelta(activeUser.id, slotIndex, frame, {
          preDecompressed,
          sessionTokenHash,
        });
        if (!result.ok) {
          if (result.status === 401) {
            sendAuthFailure(res, result.error);
          } else if (result.status === 412) {
            sendJson(res, 412, { error: result.error, message: RETIRED_SLOT_MESSAGE });
          } else if (result.status === 409) {
            sendJson(
              res,
              409,
              result.conflict,
              result.conflict.serverHash ? { 'X-State-Hash': result.conflict.serverHash } : undefined,
            );
          } else {
            sendJson(res, 400, { error: result.error, message: result.message });
          }
          return;
        }
        if (!result.deduped) {
          townMirrors.notifyUserSaveChanged(activeUser.id);
        }
        sendJson(res, 200, result, {
          'X-Save-Version': String(result.version),
          'X-Save-Updated-At': result.updatedAt,
          'X-State-Hash': result.stateHash,
          'X-Save-Protocol': 'snjlw-bin-v2',
        });
        return;
      }

      if (method === 'DELETE') {
        const ifMatch = req.headers['if-match'];
        // Browsers share session cookies across tabs. A fresh login in one tab
        // must not let an older page delete the current account's character.
        const browser = req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined;
        if (!ifMatch && (browser || ifMatch !== undefined)) {
          sendJson(res, 428, { error: 'SLOT_CHECK_REQUIRED', message: '请刷新页面，再选择要删除的角色。' });
          return;
        }
        const rawToken = extractAuthToken(req);
        const sessionTokenHash = rawToken ? hashSessionToken(rawToken) : undefined;
        const deleted = db.deleteSaveSlot(
          user.id,
          slotIndex,
          ifMatch
            ? { ifMatch }
            : { legacySessionHash: hashSessionToken(rawToken!) },
          { sessionTokenHash },
        );
        if (!deleted) {
          sendJson(res, 412, { error: 'SLOT_CHANGED', message: '角色有变化，未删除。请刷新后重试。' });
          return;
        }
        townMirrors.notifyUserSaveChanged(user.id);
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/feedback') {
      const ipLimit = feedbackRateLimiter.consume(`feedback:ip:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        sendJson(
          res,
          429,
          { error: 'RATE_LIMITED', message: '投递太快啦，请稍等一会儿再试哦' },
          { 'Retry-After': String(ipLimit.retryAfterSec) },
        );
        return;
      }

      const body = await readJsonBody(req, FEEDBACK_BODY_LIMIT_BYTES);
      if (!isFeedbackCategory(body.category)) {
        sendJson(res, 400, { error: 'INVALID_CATEGORY', message: '请选择有效的反馈分类' });
        return;
      }

      const parsedImages = parseFeedbackImages(body.images);
      if (!parsedImages.ok) {
        sendJson(res, 400, { error: 'INVALID_IMAGE', message: parsedImages.message });
        return;
      }

      const cleanedRaw = stripFeedbackControlChars(body.message);
      let message = sanitizeFeedbackMessage(body.message);
      if (!message) {
        if (parsedImages.images.length > 0 && cleanedRaw.length <= 1000) {
          message = cleanedRaw || '（附图反馈）';
        } else {
          sendJson(res, 400, { error: 'INVALID_MESSAGE', message: '内容长度需为 2~1000 个字' });
          return;
        }
      }

      const { attachments, writtenPaths } = saveFeedbackImagesToDisk(
        parsedImages.images,
        feedbackUploadsDir,
        now,
      );
      try {
        const sessionUser = db.getSessionUser(extractAuthToken(req));
        const bodyQuwanId =
          typeof body.quwanId === 'string' && /^\d{6,10}$/.test(body.quwanId.trim())
            ? body.quwanId.trim()
            : null;
        const nickname =
          sanitizeSingleLine(body.nickname, 24) ?? sessionUser?.displayName ?? null;
        const mapId = sanitizeSingleLine(body.mapId, 40);
        const tutorialStep = sanitizeTutorialStep(body.tutorialStep);
        const viewport = sanitizeSingleLine(body.viewport, 32);
        const userAgent = sanitizeSingleLine(req.headers['user-agent'], 256);
        const recentErrors = sanitizeRecentErrors(body.recentErrors);

        const inserted = db.insertFeedback({
          userId: sessionUser?.id ?? null,
          quwanId: sessionUser?.quwanId ?? bodyQuwanId,
          nickname,
          category: body.category,
          message,
          mapId,
          tutorialStep,
          viewport,
          userAgent,
          recentErrors,
          attachments,
        });

        sendJson(res, 201, { ok: true, id: inserted.id, attachmentCount: attachments.length });
      } catch (err) {
        for (const p of writtenPaths) {
          try {
            fs.unlinkSync(p);
          } catch {
            // ignore cleanup failure
          }
        }
        throw err;
      }
      return;
    }

    if (method === 'POST' && pathname === '/api/bot/feedback') {
      if (!isAuthorizedFeedbackBot(req)) {
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }

      const botLimit = botFeedbackRateLimiter.consume(`bot-feedback:${getClientIp(req)}`);
      if (!botLimit.allowed) {
        sendJson(
          res,
          429,
          { error: 'RATE_LIMITED', message: '机器人投递过于频繁，请稍后再试' },
          { 'Retry-After': String(botLimit.retryAfterSec) },
        );
        return;
      }

      const body = await readJsonBody(req, FEEDBACK_BODY_LIMIT_BYTES);
      if (!isFeedbackCategory(body.category)) {
        sendJson(res, 400, { error: 'INVALID_CATEGORY', message: '请选择有效的反馈分类' });
        return;
      }

      const parsedImages = parseFeedbackImages(body.images);
      if (!parsedImages.ok) {
        sendJson(res, 400, { error: 'INVALID_IMAGE', message: parsedImages.message });
        return;
      }

      const cleanedRaw = stripFeedbackControlChars(body.message);
      let message = sanitizeFeedbackMessage(body.message);
      if (!message) {
        if (parsedImages.images.length > 0 && cleanedRaw.length <= 1000) {
          message = cleanedRaw || '（附图反馈）';
        } else {
          sendJson(res, 400, { error: 'INVALID_MESSAGE', message: '内容长度需为 2~1000 个字' });
          return;
        }
      }

      let quwanId: string | null = null;
      if (body.quwanId !== undefined && body.quwanId !== null) {
        if (typeof body.quwanId !== 'string') {
          sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号应为 8 位数字' });
          return;
        }
        const trimmedQid = body.quwanId.trim();
        if (trimmedQid.length > 0) {
          if (!BOT_QUWAN_ID_RE.test(trimmedQid)) {
            sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号应为 8 位数字' });
            return;
          }
          quwanId = trimmedQid;
        }
      }

      let qqUserId: string | null = null;
      if (body.qqUserId !== undefined && body.qqUserId !== null) {
        if (typeof body.qqUserId !== 'string') {
          sendJson(res, 400, { error: 'INVALID_QQ_USER_ID', message: 'QQ 号应为 1~32 位数字' });
          return;
        }
        const trimmedQq = body.qqUserId.trim();
        if (trimmedQq.length > 0) {
          if (!BOT_QQ_USER_ID_RE.test(trimmedQq)) {
            sendJson(res, 400, { error: 'INVALID_QQ_USER_ID', message: 'QQ 号应为 1~32 位数字' });
            return;
          }
          qqUserId = trimmedQq;
        }
      }

      const nickname = sanitizeSingleLine(body.nickname, 24);
      const source = sanitizeSingleLine(body.source, 32) ?? 'shenxun_qq';
      const mapId = sanitizeSingleLine(body.mapId, 40);
      const matchedUser = quwanId ? db.findUserByQuwanId(quwanId) : null;
      const sanitizedBotTag = `bot:${source}${qqUserId ? ` qq:${qqUserId}` : ''}`;

      const { attachments, writtenPaths } = saveFeedbackImagesToDisk(
        parsedImages.images,
        feedbackUploadsDir,
        now,
      );
      try {
        const inserted = db.insertFeedback({
          userId: matchedUser?.id ?? null,
          quwanId,
          nickname: nickname ?? matchedUser?.displayName ?? null,
          category: body.category,
          message,
          mapId,
          tutorialStep: null,
          viewport: 'bot',
          userAgent: sanitizedBotTag,
          recentErrors: [],
          attachments,
        });

        sendJson(res, 201, {
          ok: true,
          id: inserted.id,
          status: 'open',
          quwanId,
          linkedAccount: Boolean(matchedUser),
          attachmentCount: attachments.length,
        });
      } catch (err) {
        for (const p of writtenPaths) {
          try {
            fs.unlinkSync(p);
          } catch {
            // ignore cleanup failure
          }
        }
        throw err;
      }
      return;
    }

    const botFeedbackGetMatch = /^\/api\/bot\/feedback\/(\d+)$/.exec(pathname);
    if (method === 'GET' && botFeedbackGetMatch?.[1]) {
      if (!isAuthorizedFeedbackBot(req)) {
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }
      const feedbackId = Number(botFeedbackGetMatch[1]);
      if (!Number.isSafeInteger(feedbackId) || feedbackId <= 0) {
        sendJson(res, 400, { error: 'INVALID_FEEDBACK_ID', message: '反馈编号无效' });
        return;
      }
      const item = measureSql(
        rawDb,
        'bot.getFeedbackById',
        () => db.getFeedbackById(feedbackId),
        now,
      );
      if (!item) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: '未找到对应反馈记录' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        item: {
          id: item.id,
          status: item.status,
          category: item.category,
          createdAt: item.createdAt,
          closedAt: item.closedAt,
          resolutionNote: item.resolutionNote,
          hasQuwanId: Boolean(item.quwanId),
        },
      });
      return;
    }

    if (pathname.startsWith('/api/bot/diag/')) {
      let searchParams: URLSearchParams;
      try {
        searchParams = new URL(req.url ?? pathname, 'http://localhost').searchParams;
      } catch {
        searchParams = new URLSearchParams();
      }
      if (await handleBotDiagRoute(req, res, method, pathname, searchParams)) {
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/t') {
      const ipLimit = telemetryRateLimiter.consume(`telemetry:ip:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        sendJson(
          res,
          429,
          { error: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' },
          {
            'Retry-After': String(ipLimit.retryAfterSec),
            'X-Telemetry-Cfg': opsSpooler.getControlHeader(),
          },
        );
        return;
      }

      // Accepts application/json, text/plain (sendBeacon), and Content-Encoding: gzip (<= 64 KiB)
      const body = await readJsonBody(req, TELEMETRY_BODY_LIMIT_BYTES);
      const rawSid = typeof body.sid === 'string' ? body.sid.trim() : '';
      if (body.v !== 2 || !SAFE_SESSION_ID_RE.test(rawSid) || !Array.isArray(body.ev)) {
        sendJson(
          res,
          400,
          { error: 'INVALID_V2_BATCH', message: '列式遥测格式无效' },
          { 'X-Telemetry-Cfg': opsSpooler.getControlHeader() },
        );
        return;
      }
      if (body.ev.length > TELEMETRY_V2_MAX_EVENTS_PER_BATCH) {
        sendJson(
          res,
          400,
          {
            error: 'TOO_MANY_EVENTS',
            message: `单次最多提交 ${TELEMETRY_V2_MAX_EVENTS_PER_BATCH} 条事件`,
          },
          { 'X-Telemetry-Cfg': opsSpooler.getControlHeader() },
        );
        return;
      }

      const sessionUser = db.getSessionUser(extractAuthToken(req));
      const ingest = opsSpooler.ingestV2Batch({
        sid: rawSid,
        bid: typeof body.bid === 'string' ? body.bid : null,
        t0: typeof body.t0 === 'number' ? body.t0 : undefined,
        tier: typeof body.tier === 'number' ? body.tier : undefined,
        mob: typeof body.mob === 'number' ? body.mob : undefined,
        userId: sessionUser?.id ?? null,
        ip: getClientIp(req),
        events: body.ev,
        collectLegacyMirror: telemetrySink === 'sqlite',
      });

      if (telemetrySink === 'sqlite' && ingest.legacyMirror.length > 0) {
        db.insertTelemetryBatch({
          sessionId: rawSid,
          userId: sessionUser?.id ?? null,
          quwanId: sessionUser?.quwanId ?? null,
          events: ingest.legacyMirror,
        });
      }

      sendJson(
        res,
        202,
        { ok: true, accepted: ingest.accepted },
        { 'X-Telemetry-Cfg': opsSpooler.getControlHeader() },
      );
      return;
    }

    if (method === 'POST' && pathname === '/api/telemetry') {
      const ipLimit = telemetryRateLimiter.consume(`telemetry:ip:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        sendJson(
          res,
          429,
          { error: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' },
          { 'Retry-After': String(ipLimit.retryAfterSec) },
        );
        return;
      }

      // Accepts both application/json and text/plain (navigator.sendBeacon)
      const body = await readJsonBody(req, TELEMETRY_BODY_LIMIT_BYTES);
      const rawSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      if (!SAFE_SESSION_ID_RE.test(rawSessionId)) {
        sendJson(res, 400, { error: 'INVALID_SESSION_ID', message: '会话标识无效' });
        return;
      }

      if (!Array.isArray(body.events)) {
        sendJson(res, 400, { error: 'INVALID_EVENTS', message: '事件列表格式无效' });
        return;
      }

      if (body.events.length > TELEMETRY_MAX_EVENTS_PER_BATCH) {
        sendJson(res, 400, {
          error: 'TOO_MANY_EVENTS',
          message: `单次最多提交 ${TELEMETRY_MAX_EVENTS_PER_BATCH} 条事件`,
        });
        return;
      }

      const validEvents: TelemetryBatchItem[] = [];
      for (const rawItem of body.events) {
        if (typeof rawItem !== 'object' || rawItem === null || Array.isArray(rawItem)) {
          continue;
        }
        const item = rawItem as Record<string, unknown>;
        const rawName = item.eventName ?? item.event_name;
        if (!isTelemetryEventName(rawName)) {
          continue;
        }
        validEvents.push({
          eventName: rawName,
          mapId: sanitizeSingleLine(item.mapId ?? item.map_id, 40),
          tutorialStep: sanitizeTutorialStep(item.tutorialStep ?? item.tutorial_step),
          metaJson: serializeCappedMetaJson(
            item.meta,
            rawName === 'client_error'
              ? TELEMETRY_CLIENT_ERROR_META_MAX_CHARS
              : TELEMETRY_META_MAX_CHARS,
          ),
        });
      }

      const sessionUser = db.getSessionUser(extractAuthToken(req));
      const clientBuildId = typeof body.buildId === 'string' ? body.buildId.trim().slice(0, 64) : null;
      let accepted = 0;
      if (validEvents.length > 0) {
        if (telemetrySink === 'sqlite') {
          accepted = db.insertTelemetryBatch({
            sessionId: rawSessionId,
            userId: sessionUser?.id ?? null,
            quwanId: sessionUser?.quwanId ?? null,
            events: validEvents,
          });
          // Observe client_error alert candidates in memory without writing a duplicate spool file.
          opsSpooler.ingestLegacyBatch({
            sessionId: rawSessionId,
            buildId: clientBuildId,
            userId: sessionUser?.id ?? null,
            ip: getClientIp(req),
            events: validEvents,
          });
        } else {
          accepted = opsSpooler.ingestLegacyBatch({
            sessionId: rawSessionId,
            buildId: clientBuildId,
            userId: sessionUser?.id ?? null,
            ip: getClientIp(req),
            events: validEvents,
          });
        }
      }

      sendJson(
        res,
        202,
        { ok: true, accepted },
        { 'X-Telemetry-Cfg': opsSpooler.getControlHeader() },
      );
      return;
    }

    if (method === 'GET' && pathname.startsWith('/api/admin/feedback/attachments/')) {
      if (!isAuthorizedAdmin(req)) {
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }
      if (!feedbackUploadsDir) {
        sendJson(res, 404, { error: 'NOT_FOUND' });
        return;
      }
      const filename = pathname.slice('/api/admin/feedback/attachments/'.length);
      if (!SAFE_ATTACHMENT_FILENAME_RE.test(filename)) {
        sendJson(res, 400, { error: 'INVALID_FILENAME' });
        return;
      }
      const fullPath = path.resolve(feedbackUploadsDir, filename);
      if (!fullPath.startsWith(feedbackUploadsDir + path.sep) || !fs.existsSync(fullPath)) {
        sendJson(res, 404, { error: 'NOT_FOUND' });
        return;
      }
      const ext = path.extname(filename).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const data = fs.readFileSync(fullPath);
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': data.length,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=3600',
      });
      res.end(data);
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/feedback') {
      if (!isAuthorizedAdmin(req)) {
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }
      const statusRes = parseFeedbackStatusQuery(req.url);
      if (!statusRes.ok) {
        sendJson(res, 400, {
          error: 'INVALID_STATUS',
          message: 'status 查询参数仅支持 open、closed 或 all',
        });
        return;
      }
      const limit = parsePositiveIntQuery(req.url, 'limit', 50, 1, 200);
      const items = measureSql(
        rawDb,
        'admin.listFeedback',
        () => db.listFeedback(limit, statusRes.status),
        now,
      );
      sendJson(res, 200, { ok: true, items });
      return;
    }

    const feedbackPatchMatch = /^\/api\/admin\/feedback\/(\d+)$/.exec(pathname);
    if (method === 'PATCH' && feedbackPatchMatch?.[1]) {
      if (!isAuthorizedAdmin(req)) {
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }
      const feedbackId = Number(feedbackPatchMatch[1]);
      if (!Number.isSafeInteger(feedbackId) || feedbackId <= 0) {
        sendJson(res, 400, { error: 'INVALID_FEEDBACK_ID', message: '反馈编号无效' });
        return;
      }
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      if (body.status !== 'open' && body.status !== 'closed') {
        sendJson(res, 400, { error: 'INVALID_STATUS', message: 'status 必须为 open 或 closed' });
        return;
      }
      let note: string | null | undefined;
      if (body.note !== undefined) {
        if (body.note === null) {
          note = null;
        } else if (typeof body.note === 'string') {
          note = sanitizeSingleLine(body.note, 300);
        } else {
          sendJson(res, 400, { error: 'INVALID_NOTE', message: 'note 必须为字符串或 null' });
          return;
        }
      }
      let sendThankYouMail = true;
      if (body.sendMail !== undefined) {
        if (typeof body.sendMail !== 'boolean') {
          sendJson(res, 400, { error: 'INVALID_SEND_MAIL', message: 'sendMail 必须为布尔值' });
          return;
        }
        sendThankYouMail = body.sendMail;
      }
      const status: FeedbackStatus = body.status;
      const updated = measureSql(
        rawDb,
        'admin.updateFeedbackStatus',
        () => db.updateFeedbackStatus(feedbackId, status, note, { sendThankYouMail }),
        now,
      );
      if (!updated) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: '未找到对应反馈记录' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        item: updated.item,
        thankYouMailSent: updated.thankYouMailSent,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/mails') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const limit = parsePositiveIntQuery(req.url, 'limit', 50, 1, 200);
      const mails = measureSql(
        rawDb,
        'mails.list',
        () => db.listPlayerMails(user.id, user.quwanId, limit),
        now,
      );
      const unreadCount = mails.reduce((acc, m) => acc + (m.readAt === null ? 1 : 0), 0);
      sendJson(res, 200, { ok: true, mails, unreadCount });
      return;
    }

    const mailReadMatch = /^\/api\/mails\/(\d+)\/read$/.exec(pathname);
    if (method === 'POST' && mailReadMatch?.[1]) {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const mailId = Number(mailReadMatch[1]);
      if (!Number.isSafeInteger(mailId) || mailId <= 0) {
        sendJson(res, 400, { error: 'INVALID_MAIL_ID', message: '邮件编号无效' });
        return;
      }
      const mail = measureSql(
        rawDb,
        'mails.read',
        () => db.markPlayerMailRead(mailId, user.id, user.quwanId),
        now,
      );
      if (!mail) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: '未找到对应邮件' });
        return;
      }
      sendJson(res, 200, { ok: true, mail });
      return;
    }

    const mailClaimMatch = /^\/api\/mails\/(\d+)\/claim$/.exec(pathname);
    if (method === 'POST' && mailClaimMatch?.[1]) {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const mailId = Number(mailClaimMatch[1]);
      if (!Number.isSafeInteger(mailId) || mailId <= 0) {
        sendJson(res, 400, { error: 'INVALID_MAIL_ID', message: '邮件编号无效' });
        return;
      }
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      let preferredSlotIndex: 0 | 1 | 2 | undefined;
      if (body.slotIndex !== undefined && body.slotIndex !== null) {
        const parsedSlot = parseSlotIndex(body.slotIndex);
        if (parsedSlot === null) {
          sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
          return;
        }
        preferredSlotIndex = parsedSlot;
      }
      const sessionTokenHash = extractSessionTokenHash(req);
      const claimRes = measureSql(
        rawDb,
        'mails.claim',
        () =>
          db.claimPlayerMailWithSaveCredit(
            mailId,
            activeUser.id,
            activeUser.quwanId,
            preferredSlotIndex,
            selectedVersion,
            { sessionTokenHash },
          ),
        now,
      );
      if (!claimRes) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: '未找到对应邮件' });
        return;
      }
      if ('error' in claimRes) {
        sendJson(res, 409, { error: claimRes.error, message: '请先创建训练师，再来领取这封信的奖励。' });
        return;
      }
      const { mail, newlyClaimed, updatedSlot, voucherBalance } = claimRes;
      const granted = newlyClaimed
        ? {
            pearls: mail.rewardPearls,
            stamps: mail.rewardStamps,
            vouchers: mail.rewardVouchers,
          }
        : { pearls: 0, stamps: 0, vouchers: 0 };
      sendJson(res, 200, {
        ok: true,
        mail,
        newlyClaimed,
        granted,
        voucherBalance,
        updatedSlot,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/mails/milestone') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      if (!isMilestoneMailRefKey(body.refKey)) {
        sendJson(res, 400, {
          error: 'INVALID_MILESTONE_KEY',
          message: '无效的里程碑邮件类型',
        });
        return;
      }
      if (body.title !== undefined && body.title !== null && typeof body.title !== 'string') {
        sendJson(res, 400, { error: 'INVALID_MAIL_COPY', message: '邮件文案格式无效' });
        return;
      }
      if (body.body !== undefined && body.body !== null && typeof body.body !== 'string') {
        sendJson(res, 400, { error: 'INVALID_MAIL_COPY', message: '邮件文案格式无效' });
        return;
      }
      const refKey = body.refKey;
      const customTitle = typeof body.title === 'string' ? body.title : undefined;
      const customBody = typeof body.body === 'string' ? body.body : undefined;
      const sessionTokenHash = extractSessionTokenHash(req);
      const delivered = measureSql(
        rawDb,
        'mails.milestone',
        () =>
          db.deliverMilestoneMail(activeUser.id, activeUser.quwanId, refKey, {
            title: customTitle,
            body: customBody,
            sessionTokenHash,
          }),
        now,
      );
      sendJson(res, 200, {
        ok: true,
        mail: delivered.mail,
        newlyCreated: delivered.newlyCreated,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/timers') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const rawUrl = req.url ?? '';
      const qIdx = rawUrl.indexOf('?');
      const params = qIdx >= 0 ? new URLSearchParams(rawUrl.slice(qIdx + 1)) : new URLSearchParams();
      const slotIndex = parseSlotIndex(params.get('slotIndex'));
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }
      let kind: ServerTimerKind | undefined;
      const rawKind = params.get('kind');
      if (rawKind !== null && rawKind !== '') {
        if (!isServerTimerKind(rawKind)) {
          sendJson(res, 400, { error: 'INVALID_TIMER_KIND', message: '倒计时类型无效' });
          return;
        }
        kind = rawKind;
      }
      const timers = measureSql(
        rawDb,
        'timers.list',
        () => db.listUserTimers(user.id, slotIndex, kind, selectedVersion),
        now,
      );
      sendJson(res, 200, { ok: true, serverTime: now(), timers });
      return;
    }

    if (method === 'POST' && pathname === '/api/timers/start') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      const slotIndex = parseSlotIndex(body.slotIndex);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }
      const parsed = parseTimerStartItem(body);
      if (!parsed.ok) {
        sendJson(res, 400, { error: parsed.error, message: parsed.message });
        return;
      }
      const sessionTokenHash = extractSessionTokenHash(req);
      const started = measureSql(
        rawDb,
        'timers.start',
        () => db.startUserTimers(activeUser.id, slotIndex, [parsed.item], selectedVersion, { sessionTokenHash }),
        now,
      );
      sendJson(res, 200, {
        ok: true,
        serverTime: started.serverTime,
        timer: started.timers[0],
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/timers/batch-start') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      const slotIndex = parseSlotIndex(body.slotIndex);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }
      if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 12) {
        sendJson(res, 400, { error: 'INVALID_ITEMS', message: '倒计时列表数量需为 1~12 条' });
        return;
      }
      const items: StartUserTimerInput[] = [];
      for (const rawItem of body.items) {
        const parsed = parseTimerStartItem(rawItem);
        if (!parsed.ok) {
          sendJson(res, 400, { error: parsed.error, message: parsed.message });
          return;
        }
        items.push(parsed.item);
      }
      const sessionTokenHash = extractSessionTokenHash(req);
      const started = measureSql(
        rawDb,
        'timers.batchStart',
        () => db.startUserTimers(activeUser.id, slotIndex, items, selectedVersion, { sessionTokenHash }),
        now,
      );
      sendJson(res, 200, {
        ok: true,
        serverTime: started.serverTime,
        timers: started.timers,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/timers/claim') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      const slotIndex = parseSlotIndex(body.slotIndex);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }
      if (!isServerTimerKind(body.kind)) {
        sendJson(res, 400, { error: 'INVALID_TIMER_KIND', message: '倒计时类型无效' });
        return;
      }
      const refKey = sanitizeTimerRefKey(body.refKey);
      if (!refKey) {
        sendJson(res, 400, { error: 'INVALID_REF_KEY', message: '倒计时标识无效' });
        return;
      }
      const kind = body.kind;
      const sessionTokenHash = extractSessionTokenHash(req);
      const claimed = measureSql(
        rawDb,
        'timers.claim',
        () => db.claimUserTimer(activeUser.id, slotIndex, kind, refKey, selectedVersion, { sessionTokenHash }),
        now,
      );
      if (!claimed.ok) {
        sendJson(res, claimed.status, {
          error: claimed.error,
          message: claimed.message,
          ...(claimed.remainingMs !== undefined ? { remainingMs: claimed.remainingMs } : {}),
          serverTime: claimed.serverTime,
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        serverTime: claimed.serverTime,
        timer: claimed.timer,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/timers/batch-claim') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      const slotIndex = parseSlotIndex(body.slotIndex);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }
      if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 12) {
        sendJson(res, 400, { error: 'INVALID_ITEMS', message: '倒计时列表数量需为 1~12 条' });
        return;
      }
      const items: Array<{ kind: ServerTimerKind; refKey: string }> = [];
      for (const rawItem of body.items) {
        if (typeof rawItem !== 'object' || rawItem === null || Array.isArray(rawItem)) {
          sendJson(res, 400, { error: 'INVALID_TIMER_ITEM', message: '倒计时条目格式无效' });
          return;
        }
        const obj = rawItem as Record<string, unknown>;
        if (!isServerTimerKind(obj.kind)) {
          sendJson(res, 400, { error: 'INVALID_TIMER_KIND', message: '倒计时类型无效' });
          return;
        }
        const refKey = sanitizeTimerRefKey(obj.refKey);
        if (!refKey) {
          sendJson(res, 400, { error: 'INVALID_REF_KEY', message: '倒计时标识无效' });
          return;
        }
        items.push({ kind: obj.kind, refKey });
      }
      const sessionTokenHash = extractSessionTokenHash(req);
      const claimed = measureSql(
        rawDb,
        'timers.batchClaim',
        () => db.batchClaimUserTimers(activeUser.id, slotIndex, items, selectedVersion, { sessionTokenHash }),
        now,
      );
      sendJson(res, 200, {
        ok: true,
        serverTime: claimed.serverTime,
        timers: claimed.timers,
        skipped: claimed.skipped,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/timers/speedup') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      const slotIndex = parseSlotIndex(body.slotIndex);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }
      if (body.kind !== 'farm_plot' && body.kind !== 'egg_hatch') {
        sendJson(res, 400, {
          error: 'INVALID_TIMER_KIND',
          message: '该倒计时暂不支持使用活动重置券加速',
        });
        return;
      }
      const refKey = sanitizeTimerRefKey(body.refKey);
      if (!refKey) {
        sendJson(res, 400, { error: 'INVALID_REF_KEY', message: '倒计时标识无效' });
        return;
      }
      const kind = body.kind;
      const sessionTokenHash = extractSessionTokenHash(req);
      const sped = measureSql(
        rawDb,
        'timers.speedup',
        () => db.speedupUserTimer(activeUser.id, slotIndex, kind, refKey, selectedVersion, { sessionTokenHash }),
        now,
      );
      if (!sped.ok) {
        sendJson(res, sped.status, {
          error: sped.error,
          message: sped.message,
          ...(sped.voucherBalance !== undefined ? { voucherBalance: sped.voucherBalance } : {}),
          serverTime: sped.serverTime,
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        serverTime: sped.serverTime,
        timer: sped.timer,
        voucherBalance: sped.voucherBalance,
        vouchersSpent: sped.vouchersSpent,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/timers/cancel') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      const slotIndex = parseSlotIndex(body.slotIndex);
      if (slotIndex === null) {
        sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
        return;
      }
      if (!isServerTimerKind(body.kind)) {
        sendJson(res, 400, { error: 'INVALID_TIMER_KIND', message: '倒计时类型无效' });
        return;
      }
      const refKey = sanitizeTimerRefKey(body.refKey);
      if (!refKey) {
        sendJson(res, 400, { error: 'INVALID_REF_KEY', message: '倒计时标识无效' });
        return;
      }
      const kind = body.kind;
      const sessionTokenHash = extractSessionTokenHash(req);
      measureSql(
        rawDb,
        'timers.cancel',
        () => db.cancelUserTimer(activeUser.id, slotIndex, kind, refKey, selectedVersion, { sessionTokenHash }),
        now,
      );
      sendJson(res, 200, { ok: true });
      return;
    }

    // ==================== v0.4.5 Phase 3A: Channels, Trainer Cards, Friends, Visits & Leaderboards ====================

    if (method === 'GET' && pathname === '/api/channels/stats') {
      const sessionUser = db.getSessionUser(extractAuthToken(req));
      const friendIds = sessionUser
        ? measureSql(rawDb, 'channels.friendIds', () => db.getAcceptedFriendIds(sessionUser.id), now)
        : new Set<number>();
      const onlineByChannel = hub.getOnlineUserIdsByChannel();
      const buckets: Set<number>[] = SERVERS.map(() => new Set<number>());

      for (const [rawChannel, userIds] of onlineByChannel.entries()) {
        let matchedIdx = 0;
        for (let i = 0; i < SERVERS.length; i += 1) {
          const srv = SERVERS[i];
          if (!srv) continue;
          const fullName = `${srv.code} ${srv.name}`;
          if (
            rawChannel === fullName ||
            rawChannel === srv.name ||
            rawChannel === srv.code ||
            rawChannel.startsWith(`${srv.code} `)
          ) {
            matchedIdx = i;
            break;
          }
        }
        const targetBucket = buckets[matchedIdx];
        if (targetBucket) {
          for (const uid of userIds) {
            targetBucket.add(uid);
          }
        }
      }

      const channels: ServerChannelStat[] = SERVERS.map((srv, idx) => {
        const bucket = buckets[idx] ?? new Set<number>();
        let friendOnlineCount = 0;
        if (friendIds.size > 0) {
          for (const uid of bucket) {
            if (friendIds.has(uid)) {
              friendOnlineCount += 1;
            }
          }
        }
        return {
          code: srv.code,
          name: srv.name,
          fullName: `${srv.code} ${srv.name}`,
          onlineCount: bucket.size,
          friendOnlineCount,
        };
      });

      const totalOnline = channels.reduce((sum, ch) => sum + ch.onlineCount, 0);
      sendJson(res, 200, { ok: true, totalOnline, channels });
      return;
    }

    if (method === 'GET' && pathname === '/api/world/mirrors') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      let mapIdRaw: string | null;
      try {
        mapIdRaw = new URL(req.url ?? pathname, 'http://localhost').searchParams.get('mapId');
      } catch {
        mapIdRaw = null;
      }
      const mapId = sanitizeMapId(mapIdRaw);
      if (!mapId) {
        sendJson(res, 400, { error: 'INVALID_MAP_ID', message: '无效的地图标识' });
        return;
      }
      const onlineUserIds = hub.getOnlineUserIds();
      const onlineInMap = hub.getMapOnlineUserIds(mapId);
      onlineInMap.add(user.id);
      const payload = measureSql(
        rawDb,
        'world.mirrors',
        () =>
          townMirrors.sampleForMap({
            mapId,
            viewerUserId: user.id,
            onlineUserIds,
            onlineCountInMap: onlineInMap.size,
          }),
        now,
      );
      sendJson(res, 200, payload);
      return;
    }

    if (method === 'GET' && pathname === '/api/settings/town-mirror') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const allowTownMirror = db.getUserAllowTownMirror(user.id);
      sendJson(res, 200, { ok: true, allowTownMirror });
      return;
    }

    if (method === 'POST' && pathname === '/api/settings/town-mirror') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      if (typeof body.allowTownMirror !== 'boolean') {
        sendJson(res, 400, { error: 'INVALID_PAYLOAD', message: '请提供有效的留影巡游开关状态' });
        return;
      }
      const updated = db.setUserAllowTownMirror(activeUser.id, body.allowTownMirror);
      townMirrors.notifyPrivacyChanged(activeUser.id, updated);
      sendJson(res, 200, { ok: true, allowTownMirror: updated });
      return;
    }

    const trainerCardMatch = /^\/api\/trainer\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && trainerCardMatch?.[1]) {
      const user = requireActiveSession(req, res);
      if (!user) return;
      let rawQuwanId: string;
      try {
        rawQuwanId = decodeURIComponent(trainerCardMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '请输入正确的 8 位趣丸号哦～' });
        return;
      }
      const qidCheck = validateQuwanId(rawQuwanId);
      if (!qidCheck.ok) {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '请输入正确的 8 位趣丸号哦～' });
        return;
      }
      const found = measureSql(
        rawDb,
        'social.trainerCard',
        () => db.getTrainerPublicCard(qidCheck.value, user.id, (uid) => hub.getUserPresence(uid)),
        now,
      );
      if (!found) {
        sendJson(res, 404, { error: 'TRAINER_NOT_FOUND', message: '没找到这位训练师哦～' });
        return;
      }
      sendJson(res, 200, { ok: true, card: found.card });
      return;
    }

    if (method === 'GET' && pathname === '/api/friends') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const list = measureSql(
        rawDb,
        'friends.list',
        () => db.listFriends(user.id, (uid) => hub.getUserPresence(uid)),
        now,
      );
      sendJson(res, 200, { ok: true, ...list });
      return;
    }

    if (method === 'POST' && pathname === '/api/friends/request') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      if (typeof body.quwanId !== 'string') {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '请输入正确的 8 位趣丸号哦～' });
        return;
      }
      const targetQuwanId = body.quwanId;
      const sessionTokenHash = extractSessionTokenHash(req);
      const result = measureSql(
        rawDb,
        'friends.request',
        () => db.requestFriend(activeUser.id, targetQuwanId, { sessionTokenHash }),
        now,
      );
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error, message: result.message });
        return;
      }
      if (result.status === 'accepted') {
        hub.sendToUser(result.targetUserId, {
          type: 'social_event',
          event: {
            kind: 'request_accepted',
            fromQuwanId: activeUser.quwanId,
            fromNickname: result.fromNickname,
            message: `${result.fromNickname} 也向你发出了好友申请，你们已经成为好朋友啦！`,
            sentAt: now(),
          },
        });
      } else {
        hub.sendToUser(result.targetUserId, {
          type: 'social_event',
          event: {
            kind: 'request_received',
            fromQuwanId: activeUser.quwanId,
            fromNickname: result.fromNickname,
            message: `${result.fromNickname} 想和你成为好友，快去好友列表看看吧！`,
            sentAt: now(),
          },
        });
      }
      sendJson(res, 200, { ok: true, status: result.status });
      return;
    }

    if (method === 'POST' && pathname === '/api/friends/respond') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      if (typeof body.quwanId !== 'string') {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号格式不正确哦～' });
        return;
      }
      if (typeof body.accept !== 'boolean') {
        sendJson(res, 400, { error: 'INVALID_ACCEPT', message: '请选择同意或婉拒好友申请哦～' });
        return;
      }
      const requesterQuwanId = body.quwanId;
      const accept = body.accept;
      const sessionTokenHash = extractSessionTokenHash(req);
      const result = measureSql(
        rawDb,
        'friends.respond',
        () => db.respondFriendRequest(activeUser.id, requesterQuwanId, accept, { sessionTokenHash }),
        now,
      );
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error, message: result.message });
        return;
      }
      if (result.status === 'accepted') {
        hub.sendToUser(result.requesterUserId, {
          type: 'social_event',
          event: {
            kind: 'request_accepted',
            fromQuwanId: activeUser.quwanId,
            fromNickname: result.responderNickname,
            message: `${result.responderNickname} 通过了你的好友申请，快一起去冒险吧！`,
            sentAt: now(),
          },
        });
      }
      sendJson(res, 200, { ok: true, status: result.status });
      return;
    }

    if (method === 'POST' && pathname === '/api/friends/duel-invite') {
      const user = requireActiveSession(req, res);
      if (!user) return;
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      const qidCheck = validateQuwanId(body.quwanId);
      if (!qidCheck.ok) {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '请输入正确的 8 位趣丸号哦～' });
        return;
      }
      const rawRoomCode = typeof body.roomCode === 'string' ? body.roomCode.trim() : '';
      if (!/^[A-Za-z0-9_-]{3,24}$/.test(rawRoomCode)) {
        sendJson(res, 400, { error: 'INVALID_ROOM_CODE', message: '切磋房间号格式不正确哦～' });
        return;
      }
      const target = db.findUserByQuwanId(qidCheck.value);
      if (!target) {
        sendJson(res, 404, { error: 'TRAINER_NOT_FOUND', message: '没找到这位训练师哦～' });
        return;
      }
      if (target.id === activeUser.id) {
        sendJson(res, 400, { error: 'CANNOT_INVITE_SELF', message: '不能向自己发送切磋邀请哦～' });
        return;
      }
      const fromNickname = db.getUserDisplayNickname(activeUser.id, activeUser.displayName);
      const delivered = hub.sendToUser(target.id, {
        type: 'social_event',
        event: {
          kind: 'duel_invite',
          fromQuwanId: activeUser.quwanId,
          fromNickname,
          roomCode: rawRoomCode,
          message: `${fromNickname} 邀请你来切磋对战（房间号 ${rawRoomCode}），快去对战中心应战吧！`,
          sentAt: now(),
        },
      });
      sendJson(res, 200, { ok: true, delivered });
      return;
    }

    const friendDeleteMatch = /^\/api\/friends\/([^/]+)$/.exec(pathname);
    if (method === 'DELETE' && friendDeleteMatch?.[1]) {
      const user = requireActiveSession(req, res);
      if (!user) return;
      let rawQuwanId: string;
      try {
        rawQuwanId = decodeURIComponent(friendDeleteMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号格式不正确哦～' });
        return;
      }
      const result = measureSql(
        rawDb,
        'friends.remove',
        () => db.removeFriend(user.id, rawQuwanId),
        now,
      );
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error, message: result.message });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    const visitBlessMatch = /^\/api\/visit\/([^/]+)\/bless$/.exec(pathname);
    if (method === 'POST' && visitBlessMatch?.[1]) {
      const user = requireActiveSession(req, res);
      if (!user) return;
      let rawQuwanId: string;
      try {
        rawQuwanId = decodeURIComponent(visitBlessMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号格式不正确哦～' });
        return;
      }
      const qidCheck = validateQuwanId(rawQuwanId);
      if (!qidCheck.ok) {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号格式不正确哦～' });
        return;
      }
      const body = await readJsonBody(req, AUTH_BODY_LIMIT_BYTES);
      const activeUser = recheckActiveSession(req, res, user.id);
      if (!activeUser) return;
      if (body.action !== 'water_farm' && body.action !== 'like_home') {
        sendJson(res, 400, { error: 'INVALID_BLESS_ACTION', message: '请选择浇水或点赞哦～' });
        return;
      }
      let slotIndex: 0 | 1 | 2 | undefined;
      if (body.slotIndex !== undefined && body.slotIndex !== null) {
        const parsedSlot = parseSlotIndex(body.slotIndex);
        if (parsedSlot === null) {
          sendJson(res, 400, { error: 'INVALID_SLOT', message: '存档槽位必须为 0、1 或 2' });
          return;
        }
        slotIndex = parsedSlot;
      }
      const action = body.action;
      const serverDate = getShanghaiDateKey(now());
      const sessionTokenHash = extractSessionTokenHash(req);
      const result = measureSql(
        rawDb,
        'visit.bless',
        () =>
          db.blessFriendHome(
            qidCheck.value,
            activeUser.id,
            activeUser.quwanId,
            slotIndex,
            action,
            serverDate,
            selectedVersion,
            { sessionTokenHash },
          ),
        now,
      );
      if (!result.ok) {
        sendJson(res, result.status, { error: result.error, message: result.message });
        return;
      }
      if (result.newlyBlessed) {
        const actionDesc =
          action === 'water_farm' ? '给你的庄园果园浇了水' : '给你的小屋点了赞';
        hub.sendToUser(result.hostUserId, {
          type: 'social_event',
          event: {
            kind: 'home_blessed',
            fromQuwanId: activeUser.quwanId,
            fromNickname: result.visitorNickname,
            message: `${result.visitorNickname} 来你家串门并${actionDesc}！`,
            sentAt: now(),
          },
        });
      }
      sendJson(res, 200, {
        ok: true,
        newlyBlessed: result.newlyBlessed,
        rewardPearls: result.rewardPearls,
        log: result.log,
        updatedSlot: result.updatedSlot,
      });
      return;
    }

    const visitGetMatch = /^\/api\/visit\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && visitGetMatch?.[1]) {
      const user = requireActiveSession(req, res);
      if (!user) return;
      let rawQuwanId: string;
      try {
        rawQuwanId = decodeURIComponent(visitGetMatch[1]);
      } catch {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号格式不正确哦～' });
        return;
      }
      const qidCheck = validateQuwanId(rawQuwanId);
      if (!qidCheck.ok) {
        sendJson(res, 400, { error: 'INVALID_QUWAN_ID', message: '趣丸号格式不正确哦～' });
        return;
      }
      const serverDate = getShanghaiDateKey(now());
      const visit = measureSql(
        rawDb,
        'visit.get',
        () =>
          db.getFriendVisitSnapshot(qidCheck.value, user.id, serverDate, (uid) =>
            hub.getUserPresence(uid),
          ),
        now,
      );
      if (!visit) {
        sendJson(res, 404, { error: 'TRAINER_NOT_FOUND', message: '没找到这位训练师的小屋哦～' });
        return;
      }
      sendJson(res, 200, { ok: true, visit });
      return;
    }

    if (method === 'GET' && pathname === '/api/leaderboards') {
      const rawUrl = req.url ?? '';
      const qIdx = rawUrl.indexOf('?');
      const params = qIdx >= 0 ? new URLSearchParams(rawUrl.slice(qIdx + 1)) : new URLSearchParams();
      const rawKind = params.get('kind') ?? 'power';
      if (!isLeaderboardKind(rawKind)) {
        sendJson(res, 400, { error: 'INVALID_LEADERBOARD_KIND', message: '排行榜类型无效哦～' });
        return;
      }
      const kind: LeaderboardKind = rawKind;
      const limit = parsePositiveIntQuery(req.url, 'limit', 30, 1, 50);
      const sessionUser = db.getSessionUser(extractAuthToken(req));
      const nowMs = now();

      let cached = leaderboardCache.get(kind);
      if (!cached || nowMs - cached.cachedAt >= LEADERBOARD_CACHE_TTL_MS) {
        const snap = measureSql(
          rawDb,
          `leaderboards.${kind}`,
          () => db.getGlobalLeaderboardSnapshot(kind),
          now,
        );
        cached = {
          cachedAt: nowMs,
          updatedAt: snap.updatedAt,
          rows: snap.rows,
        };
        leaderboardCache.set(kind, cached);
      }

      const entries: LeaderboardEntry[] = cached.rows.slice(0, limit).map((row) => ({
        ...row.entry,
        online: hub.getUserPresence(row.userId).online,
      }));
      let myRank: LeaderboardEntry | null = null;
      if (sessionUser) {
        const mine = cached.rows.find((row) => row.userId === sessionUser.id);
        if (mine) {
          myRank = {
            ...mine.entry,
            online: hub.getUserPresence(mine.userId).online,
          };
        }
      }

      sendJson(res, 200, {
        ok: true,
        kind,
        updatedAt: cached.updatedAt,
        entries,
        myRank,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/telemetry/summary') {
      if (!isAuthorizedAdmin(req)) {
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }
      const days = parsePositiveIntQuery(req.url, 'days', 7, 1, 90);
      const summary = measureSql(
        rawDb,
        'admin.getTelemetrySummary',
        () => db.getTelemetrySummary(days),
        now,
      );
      sendJson(res, 200, { ok: true, ...summary });
      return;
    }

    if (pathname === '/api/admin/ops/summary') {
      if (!isAuthorizedAdmin(req)) {
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }
      handleAdminOpsSummaryRoute(req, res);
      return;
    }

    if (pathname === '/api/internal/alerts/poll') {
      const authStatus = verifyInternalAlertsAuth(req, options.alertsToken);
      if (authStatus === 'forbidden') {
        sendJson(res, 403, { error: 'forbidden' });
        return;
      }
      if (authStatus === 'unauthorized') {
        sendJson(res, 401, { error: 'unauthorized' });
        return;
      }
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
        return;
      }
      const rawUrl = req.url ?? '';
      const qIdx = rawUrl.indexOf('?');
      const params = qIdx >= 0 ? new URLSearchParams(rawUrl.slice(qIdx + 1)) : new URLSearchParams();
      const sinceCursor = params.get('since') ?? '';
      const limit = parsePositiveIntQuery(req.url, 'limit', 50, 1, 100);
      const pollResult = opsSpooler.pollAlerts({
        sinceCursor,
        limit,
        wsOnlineCount: hub.getOnlineCount(),
      });
      sendJson(res, 200, pollResult, { 'Cache-Control': 'no-store' });
      return;
    }

    if (pathname.startsWith('/api/quota/')) {
      const state = db.getSessionState(extractAuthToken(req));
      if (state.status === 'replaced') {
        sendJson(res, 401, {
          error: 'SESSION_REPLACED',
          message: '你的账号已在另一处登录，当前连接已断开',
        });
        return;
      }
    }

    if (await handleQuotaRoute(req, res, pathname)) {
      return;
    }

    if (await handleActionsRoute(req, res, pathname)) {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const actionUser = db.getSessionUser(extractAuthToken(req));
        if (actionUser) {
          townMirrors.notifyUserSaveChanged(actionUser.id);
        }
      }
      return;
    }

    if (pathname.startsWith('/api/pvp/')) {
      const state = db.getSessionState(extractAuthToken(req));
      if (state.status === 'replaced') {
        sendJson(res, 401, {
          error: 'SESSION_REPLACED',
          message: '你的账号已在另一处登录，当前连接已断开',
        });
        return;
      }
    }

    if (
      await handlePvpHttpRequest(req, res, pathname, pvpStore, {
        roomManager: pvpRooms,
        resolveCurrentUserId: (r) => db.getSessionUser(extractAuthToken(r))?.id ?? null,
        recheckAuth: (r, s, initialUserId) => Boolean(recheckActiveSession(r, s, initialUserId)),
        assertSessionInTx: assertSessionActiveInTxForReq,
      })
    ) {
      return;
    }

    sendJson(res, 404, { error: 'NOT_FOUND', message: '接口不存在' });
  };

  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const qIdx = rawUrl.indexOf('?');
    const pathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;

    if (pathname.startsWith('/api/')) {
      if (telemetrySink === 'sqlite') {
        opsMetrics.trackRequest(req, res, pathname);
      } else {
        const reqStartMs = performance.now();
        const normalizedRoute = normalizeRoute(pathname, req.method ?? 'GET');
        res.once('finish', () => {
          opsSpooler.recordHttpSpan(
            normalizedRoute,
            performance.now() - reqStartMs,
            res.statusCode,
          );
        });
      }
      // 每个接口响应都带当前前端版本号：没连联机的玩家也能从存档、遥测请求里知道换了新版本
      if (buildId) res.setHeader('X-Build-Id', buildId);
      void handleApi(req, res, pathname).catch((err: unknown) => {
        if (err instanceof SessionAuthError) {
          if (!res.headersSent) sendAuthFailure(res, err.code);
          return;
        }
        if (err instanceof RetiredSlotError) {
          if (!res.headersSent) sendJson(res, 412, { error: 'SLOT_RETIRED', message: err.message });
          return;
        }
        if (err instanceof MalformedFrameError) {
          if (!res.headersSent) {
            sendJson(res, err.httpStatus, { error: err.code, message: err.message });
          }
          return;
        }
        if (err instanceof PayloadTooLargeError) {
          if (!res.headersSent) {
            sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE', message: '请求体大小超出限制' });
          }
          return;
        }
        if (err instanceof InvalidJsonError) {
          if (!res.headersSent) {
            sendJson(res, 400, { error: 'INVALID_JSON', message: '请求体 JSON 格式无效' });
          }
          return;
        }
        if (err instanceof ScryptBusyError) {
          if (!res.headersSent) {
            sendJson(
              res,
              503,
              { error: 'SERVER_BUSY', message: '当前登录人数较多，请稍后再试' },
              { 'Retry-After': '2' },
            );
          }
          return;
        }
        const routeLabel = `${req.method ?? 'GET'} ${pathname}`;
        const captured = opsSpooler.recordServer500(routeLabel, err);
        console.error(
          `[snjlw-500] route=${routeLabel} fp=${captured.fingerprint} msg=${captured.message}`,
        );
        if (!res.headersSent) {
          sendJson(res, 500, {
            error: 'INTERNAL_ERROR',
            message: '服务器内部错误',
            fingerprint: captured.fingerprint,
          });
        }
      });
      return;
    }

    if (
      (pathname === '/updates' || pathname === '/updates/') &&
      (req.method === 'GET' || req.method === 'HEAD')
    ) {
      const htmlBuf = Buffer.from(renderUpdatesHtml(), 'utf8');
      const encoding =
        htmlBuf.byteLength >= STATIC_COMPRESS_MIN_BYTES
          ? pickStaticEncoding(String(req.headers['accept-encoding'] ?? ''))
          : null;
      const body =
        encoding === 'br'
          ? zlib.brotliCompressSync(htmlBuf, {
              params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
            })
          : encoding === 'gzip'
            ? zlib.gzipSync(htmlBuf)
            : htmlBuf;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': body.byteLength,
        Vary: 'Accept-Encoding',
        ...(encoding ? { 'Content-Encoding': encoding } : {}),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    serveStatic(req, res, pathname);
  });

  server.on('upgrade', (req, socket, head) => {
    const rawUrl = req.url ?? '/';
    const qIdx = rawUrl.indexOf('?');
    const pathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;

    if (pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const token = extractAuthToken(req);
    const sessionState = db.getSessionState(token);
    const protocol = req.headers['sec-websocket-protocol'];
    const switched = sessionState.status === 'active' && protocol?.startsWith('snjlw.account.')
      && protocol !== 'snjlw.account.' + sessionState.user.id;
    if (sessionState.status !== 'active' || switched) {
      const errBody =
        switched || sessionState.status === 'replaced'
          ? '{"error":"SESSION_REPLACED"}'
          : '{"error":"UNAUTHORIZED"}';
      socket.write(
        `HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n${errBody}`,
      );
      socket.destroy();
      return;
    }
    const user = sessionState.user;

    wss.handleUpgrade(req, socket, head, (ws) => {
      const connId = crypto.randomUUID();
      activeSockets.set(connId, ws);

      const transport: WsTransport = {
        send: (msg) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(msg));
          }
        },
        close: (code, reason) => {
          try {
            ws.close(code, reason);
          } catch {
            ws.terminate();
          }
        },
      };

      hub.registerClient(
        connId,
        {
          userId: user.id,
          quwanId: user.quwanId,
          displayName: user.displayName,
        },
        transport,
      );

      pvpRooms.registerConnection(
        connId,
        {
          userId: user.id,
          quwanId: user.quwanId,
          displayName: user.displayName,
        },
        {
          send: (msg) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify(msg));
            }
          },
        },
      );

      ws.on('message', (data) => {
        const raw = rawDataToBufferOrString(data);
        if (peekIsPvpRawMessage(raw)) {
          hub.touchActivity(connId);
          pvpRooms.handleMessage(connId, raw);
          return;
        }
        hub.handleMessage(connId, raw);
      });

      ws.on('pong', () => {
        hub.touchActivity(connId);
      });

      ws.on('close', () => {
        activeSockets.delete(connId);
        hub.removeClient(connId);
        pvpRooms.handleDisconnect(connId);
      });

      ws.on('error', () => {
        activeSockets.delete(connId);
        hub.removeClient(connId);
        pvpRooms.handleDisconnect(connId);
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      });
    });
  });

  const listen = async (
    port: number = defaultPort,
    host: string = defaultHost,
  ): Promise<{ port: number; host: string; url: string }> => {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, host);
    });
    const addr = server.address() as AddressInfo | null;
    const boundPort = addr?.port ?? port;
    const boundHost = addr?.address ?? host;
    const displayHost = boundHost === '0.0.0.0' ? '127.0.0.1' : boundHost;
    return {
      port: boundPort,
      host: boundHost,
      url: `http://${displayHost}:${boundPort}`,
    };
  };

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
    hub.announceShutdown();
    pvpRooms.dispose();
    lantern.dispose();
    for (const [connId, ws] of activeSockets) {
      activeSockets.delete(connId);
      hub.removeClient(connId);
      try {
        ws.close(1001, 'SERVER_SHUTDOWN');
      } catch {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
    }
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
    if (server.listening) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    }
    if (spoolRouteFlushTimer) {
      clearInterval(spoolRouteFlushTimer);
      spoolRouteFlushTimer = null;
    }
    telemetryPruner?.stop();
    opsMetrics.stop(telemetrySink === 'sqlite');
    await opsSpooler.close();
    db.close();
  };

  return {
    server,
    db,
    hub,
    townMirrors,
    spooler: opsSpooler,
    listen,
    close,
  };
}
