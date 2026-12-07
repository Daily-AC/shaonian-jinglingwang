import type { MapId, SaveSlot } from '../src/data/types.ts';

export const STAGE_WIDTH = 960;
export const STAGE_HEIGHT = 560;

export const VALID_MAP_IDS: ReadonlySet<MapId> = new Set<MapId>([
  'home',
  'manor',
  'route11',
  'shanbei',
  'gym_victory',
  'lanxing',
  'qijie',
  'chunlei',
  'gym_forest',
  'route15',
  'eco_bamboo',
  'eco_ice',
  'battle_center',
  'gym_steel',
  'shenshou',
]);

// ==================== Auth & Save REST DTOs ====================

export interface AuthUser {
  id: number;
  quwanId: string;
  username: string;
  displayName: string;
}

export interface SaveSlotSummary {
  slotIndex: 0 | 1 | 2;
  version: number;
  playerName: string;
  serverName: string;
  mapId: string;
  starterId: string;
  pearls: number;
  badgeCount: number;
  updatedAt: string;
}

export type SaveSlotsTuple = [
  SaveSlotSummary | null,
  SaveSlotSummary | null,
  SaveSlotSummary | null,
];

export interface RegisterRequest {
  username: string;
  password: string;
  preferredQuwanId?: string;
}

export interface LoginRequest {
  identifier: string;
  password: string;
}

export interface AuthResponse {
  user: AuthUser;
  slots: SaveSlotsTuple;
  token?: string;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user: AuthUser | null;
  slots: SaveSlotsTuple | [];
}

export interface GetSavesResponse {
  slots: SaveSlotsTuple;
}

export interface GetSaveResponse {
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
  save: SaveSlot;
}

export interface PutSaveRequest {
  save: SaveSlot;
  expectedVersion?: number;
}

export interface PutSaveResponse {
  ok: true;
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
}

export interface SaveConflictResponse {
  error: 'VERSION_CONFLICT';
  serverVersion: number;
  updatedAt: string;
  save: SaveSlot;
}

export interface ApiErrorResponse {
  error: string;
  message?: string;
}

// ==================== Feedback & Telemetry REST DTOs ====================

export type FeedbackCategory = 'ui' | 'bug' | 'suggestion' | 'praise';

export const VALID_FEEDBACK_CATEGORIES: ReadonlySet<FeedbackCategory> = new Set<FeedbackCategory>([
  'ui',
  'bug',
  'suggestion',
  'praise',
]);

export interface FeedbackAttachmentInput {
  dataUrl: string;
  name?: string | null;
}

export interface FeedbackAttachmentMeta {
  filename: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  originalName?: string | null;
}

export const FEEDBACK_MAX_IMAGES = 3;
export const FEEDBACK_MAX_IMAGE_BYTES = 800 * 1024;

export interface FeedbackSubmitRequest {
  category: FeedbackCategory;
  message: string;
  mapId?: string | null;
  tutorialStep?: number | null;
  viewport?: string | null;
  nickname?: string | null;
  quwanId?: string | null;
  recentErrors?: string[];
  images?: FeedbackAttachmentInput[];
}

export interface FeedbackSubmitResponse {
  ok: true;
  id: number;
  attachmentCount?: number;
}

export interface FeedbackItemRecord {
  id: number;
  createdAt: string;
  userId: number | null;
  quwanId: string | null;
  nickname: string | null;
  category: FeedbackCategory;
  message: string;
  mapId: string | null;
  tutorialStep: number | null;
  viewport: string | null;
  userAgent: string | null;
  recentErrors: string[];
  attachments: FeedbackAttachmentMeta[];
  status: string;
}

export type TelemetryEventName =
  | 'splash_view'
  | 'register_ok'
  | 'login_ok'
  | 'starter_pick'
  | 'ftue_step'
  | 'battle_start'
  | 'battle_win'
  | 'battle_catch'
  | 'battle_defeat'
  | 'map_enter'
  | 'summon_use'
  | 'hotspring_start'
  | 'hotspring_done'
  | 'hunt_roll'
  | 'client_error'
  | 'feedback_open';

export const VALID_TELEMETRY_EVENTS: ReadonlySet<TelemetryEventName> = new Set<TelemetryEventName>([
  'splash_view',
  'register_ok',
  'login_ok',
  'starter_pick',
  'ftue_step',
  'battle_start',
  'battle_win',
  'battle_catch',
  'battle_defeat',
  'map_enter',
  'summon_use',
  'hotspring_start',
  'hotspring_done',
  'hunt_roll',
  'client_error',
  'feedback_open',
]);

export const TELEMETRY_FUNNEL_STEPS: readonly TelemetryEventName[] = [
  'splash_view',
  'register_ok',
  'login_ok',
  'starter_pick',
  'ftue_step',
  'map_enter',
  'battle_start',
  'battle_win',
  'battle_catch',
];

export interface TelemetryEventInput {
  eventName: TelemetryEventName;
  mapId?: string | null;
  tutorialStep?: number | null;
  meta?: Record<string, unknown> | null;
}

export interface TelemetryBatchRequest {
  sessionId: string;
  events: TelemetryEventInput[];
}

export interface TelemetryBatchResponse {
  ok: true;
  accepted: number;
}

export interface TelemetryEventStat {
  eventName: string;
  count: number;
  uniqueSessions: number;
  last24hCount: number;
}

export interface TelemetryClientErrorSample {
  id: number;
  createdAt: string;
  sessionId: string;
  quwanId: string | null;
  mapId: string | null;
  tutorialStep: number | null;
  meta: unknown;
}

export interface TelemetrySummaryData {
  days: number;
  since: string;
  totalEvents: number;
  totalLast24h: number;
  uniqueSessions: number;
  byEvent: TelemetryEventStat[];
  funnel: TelemetryEventStat[];
  recentClientErrors: TelemetryClientErrorSample[];
}

export function isFeedbackCategory(raw: unknown): raw is FeedbackCategory {
  return typeof raw === 'string' && VALID_FEEDBACK_CATEGORIES.has(raw as FeedbackCategory);
}

export function isTelemetryEventName(raw: unknown): raw is TelemetryEventName {
  return typeof raw === 'string' && VALID_TELEMETRY_EVENTS.has(raw as TelemetryEventName);
}

// ==================== WebSocket Multiplayer Phase 1 ====================

export interface RemoteAvatar {
  gender: 'M' | 'F';
  costumeId: string;
  followerSpeciesId?: string | null;
  followerShiny?: boolean;
}

export interface RemotePlayerState {
  playerId: string;
  quwanId: string;
  nickname: string;
  mapId: MapId;
  x: number;
  y: number;
  facing: 'left' | 'right';
  dirY: 'f' | 'b';
  moving: boolean;
  avatar: RemoteAvatar;
  seq: number;
  updatedAt: number;
}

export type ClientWsMessage =
  | {
      type: 'join_map';
      mapId: MapId;
      x: number;
      y: number;
      facing: 'left' | 'right';
      dirY: 'f' | 'b';
      moving: boolean;
      nickname: string;
      avatar: RemoteAvatar;
    }
  | {
      type: 'move';
      mapId: MapId;
      x: number;
      y: number;
      facing: 'left' | 'right';
      dirY: 'f' | 'b';
      moving: boolean;
      seq: number;
    }
  | {
      type: 'update_avatar';
      nickname: string;
      avatar: RemoteAvatar;
    }
  | {
      type: 'leave_map';
      mapId: MapId;
    }
  | {
      type: 'ping';
      ts: number;
    };

export type ServerWsMessage =
  | {
      type: 'welcome';
      playerId: string;
      serverTime: number;
      /** 服务器正在用的前端版本（入口脚本文件名）；玩家重连后对比自己的，判断是否换了新版本 */
      buildId?: string | null;
    }
  | {
      /** 服务器马上重启换新版本 */
      type: 'server_updating';
    }
  | {
      type: 'map_snapshot';
      mapId: MapId;
      players: RemotePlayerState[];
    }
  | {
      type: 'player_joined';
      mapId: MapId;
      player: RemotePlayerState;
    }
  | {
      type: 'player_moved';
      mapId: MapId;
      playerId: string;
      x: number;
      y: number;
      facing: 'left' | 'right';
      dirY: 'f' | 'b';
      moving: boolean;
      seq: number;
      serverTs: number;
    }
  | {
      type: 'player_updated';
      mapId: MapId;
      player: RemotePlayerState;
    }
  | {
      type: 'player_left';
      mapId: MapId;
      playerId: string;
    }
  | {
      type: 'pong';
      ts: number;
      serverTime: number;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    };

// ==================== Validators & Sanitizers ====================

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const USERNAME_RE = /^[a-zA-Z0-9_\u4e00-\u9fa5-]{3,24}$/;
const QUWAN_ID_RE = /^[1-9]\d{7}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;

export function validateUsername(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: '账号名必须为字符串' };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 24) {
    return { ok: false, error: '账号名长度需为 3~24 个字符' };
  }
  if (!USERNAME_RE.test(trimmed)) {
    return { ok: false, error: '账号名仅支持中文、字母、数字、下划线或连字符' };
  }
  return { ok: true, value: trimmed };
}

export function validateQuwanId(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: '趣丸号必须为 8 位数字字符串' };
  }
  const trimmed = raw.trim();
  if (!QUWAN_ID_RE.test(trimmed)) {
    return { ok: false, error: '趣丸号需为 10000000~99999999 的 8 位数字' };
  }
  return { ok: true, value: trimmed };
}

export function validatePassword(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: '密码必须为字符串' };
  }
  if (raw.length < 6 || raw.length > 128) {
    return { ok: false, error: '密码长度需为 6~128 个字符' };
  }
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return { ok: false, error: '密码包含非法控制字符' };
    }
  }
  return { ok: true, value: raw };
}

export function clampCoord(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  if (value <= 0) return 0;
  if (value >= max) return max;
  return Math.round(value * 100) / 100;
}

export function sanitizeNickname(raw: unknown, fallback = '小精灵师'): string {
  if (typeof raw !== 'string') return fallback;
  let cleaned = '';
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += ch;
    }
  }
  const trimmed = cleaned.replace(/\s+/g, ' ').trim();
  if (!trimmed) return fallback;
  return Array.from(trimmed).slice(0, 12).join('');
}

export function sanitizeMapId(raw: unknown): MapId | null {
  if (typeof raw !== 'string') return null;
  if (VALID_MAP_IDS.has(raw as MapId)) {
    return raw as MapId;
  }
  return null;
}

export function sanitizeAvatar(raw: unknown): RemoteAvatar {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      gender: 'M',
      costumeId: 'starter_cap',
      followerSpeciesId: null,
      followerShiny: false,
    };
  }
  const obj = raw as Record<string, unknown>;
  const gender: 'M' | 'F' = obj.gender === 'F' ? 'F' : 'M';
  const costumeId =
    typeof obj.costumeId === 'string' && SAFE_ID_RE.test(obj.costumeId)
      ? obj.costumeId
      : 'starter_cap';
  const followerSpeciesId =
    typeof obj.followerSpeciesId === 'string' && SAFE_ID_RE.test(obj.followerSpeciesId)
      ? obj.followerSpeciesId
      : null;
  const followerShiny = Boolean(obj.followerShiny);
  return {
    gender,
    costumeId,
    followerSpeciesId,
    followerShiny,
  };
}

const MAX_WS_FRAME_BYTES = 16 * 1024;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function parseClientWsMessage(raw: string | Uint8Array): ClientWsMessage | null {
  const text = typeof raw === 'string' ? raw : textDecoder.decode(raw);

  if (text.length === 0 || textEncoder.encode(text).byteLength > MAX_WS_FRAME_BYTES) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const msg = parsed as Record<string, unknown>;
  const type = msg.type;

  if (type === 'join_map') {
    const mapId = sanitizeMapId(msg.mapId);
    if (!mapId) return null;
    const facing: 'left' | 'right' = msg.facing === 'left' ? 'left' : 'right';
    const dirY: 'f' | 'b' = msg.dirY === 'b' ? 'b' : 'f';
    return {
      type: 'join_map',
      mapId,
      x: clampCoord(msg.x, STAGE_WIDTH),
      y: clampCoord(msg.y, STAGE_HEIGHT),
      facing,
      dirY,
      moving: Boolean(msg.moving),
      nickname: sanitizeNickname(msg.nickname),
      avatar: sanitizeAvatar(msg.avatar),
    };
  }

  if (type === 'move') {
    const mapId = sanitizeMapId(msg.mapId);
    if (!mapId) return null;
    if (typeof msg.seq !== 'number' || !Number.isFinite(msg.seq) || msg.seq < 0) {
      return null;
    }
    const facing: 'left' | 'right' = msg.facing === 'left' ? 'left' : 'right';
    const dirY: 'f' | 'b' = msg.dirY === 'b' ? 'b' : 'f';
    return {
      type: 'move',
      mapId,
      x: clampCoord(msg.x, STAGE_WIDTH),
      y: clampCoord(msg.y, STAGE_HEIGHT),
      facing,
      dirY,
      moving: Boolean(msg.moving),
      seq: Math.floor(msg.seq),
    };
  }

  if (type === 'update_avatar') {
    return {
      type: 'update_avatar',
      nickname: sanitizeNickname(msg.nickname),
      avatar: sanitizeAvatar(msg.avatar),
    };
  }

  if (type === 'leave_map') {
    const mapId = sanitizeMapId(msg.mapId);
    if (!mapId) return null;
    return {
      type: 'leave_map',
      mapId,
    };
  }

  if (type === 'ping') {
    if (typeof msg.ts !== 'number' || !Number.isFinite(msg.ts)) {
      return null;
    }
    return {
      type: 'ping',
      ts: msg.ts,
    };
  }

  return null;
}

function isFiniteNonNeg(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

export function parseSlotIndex(raw: unknown): 0 | 1 | 2 | null {
  if (raw === 0 || raw === '0') return 0;
  if (raw === 1 || raw === '1') return 1;
  if (raw === 2 || raw === '2') return 2;
  return null;
}

export function validateSaveSlotPayload(
  raw: unknown,
  expectedSlotIndex: 0 | 1 | 2,
): { ok: true; save: SaveSlot } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: '存档结构必须为对象' };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.slotIndex !== expectedSlotIndex) {
    return { ok: false, error: '存档槽位编号不匹配' };
  }

  const playerName = typeof obj.playerName === 'string' ? obj.playerName.trim() : '';
  if (!playerName || playerName.length > 24) {
    return { ok: false, error: '训练师名称无效' };
  }

  const mapId = sanitizeMapId(obj.mapId);
  if (!mapId) {
    return { ok: false, error: '存档所在地图无效' };
  }

  if (
    typeof obj.pos !== 'object' ||
    obj.pos === null ||
    typeof (obj.pos as Record<string, unknown>).x !== 'number' ||
    !Number.isFinite((obj.pos as Record<string, unknown>).x) ||
    typeof (obj.pos as Record<string, unknown>).y !== 'number' ||
    !Number.isFinite((obj.pos as Record<string, unknown>).y)
  ) {
    return { ok: false, error: '角色坐标无效' };
  }

  if (!Array.isArray(obj.party) || obj.party.length < 1 || obj.party.length > 6) {
    return { ok: false, error: '随身精灵队伍必须包含 1~6 只精灵' };
  }

  for (const pet of obj.party) {
    if (typeof pet !== 'object' || pet === null) {
      return { ok: false, error: '队伍中包含无效精灵数据' };
    }
    const p = pet as Record<string, unknown>;
    if (
      typeof p.uid !== 'string' ||
      !p.uid ||
      typeof p.speciesId !== 'string' ||
      !p.speciesId ||
      typeof p.level !== 'number' ||
      !Number.isFinite(p.level) ||
      p.level < 1 ||
      p.level > 100 ||
      !isFiniteNonNeg(p.hp)
    ) {
      return { ok: false, error: '精灵等级或体力数值越界' };
    }
  }

  if (
    !isFiniteNonNeg(obj.pearls) ||
    !isFiniteNonNeg(obj.stamps) ||
    !isFiniteNonNeg(obj.stamina) ||
    !isFiniteNonNeg(obj.maxStamina) ||
    !isFiniteNonNeg(obj.honor) ||
    !isFiniteNonNeg(obj.reputation)
  ) {
    return { ok: false, error: '角色资源数值非法' };
  }

  if (!Array.isArray(obj.badges) || !obj.badges.every((b) => typeof b === 'string')) {
    return { ok: false, error: '徽章列表格式无效' };
  }

  if (typeof obj.items !== 'object' || obj.items === null || Array.isArray(obj.items)) {
    return { ok: false, error: '道具背包格式无效' };
  }

  for (const [, count] of Object.entries(obj.items as Record<string, unknown>)) {
    if (!isFiniteNonNeg(count)) {
      return { ok: false, error: '道具数量必须为非负有限数字' };
    }
  }

  if (typeof obj.starterId !== 'string' || !obj.starterId) {
    return { ok: false, error: '初始主宠信息缺失' };
  }

  if (!Array.isArray(obj.storage)) {
    return { ok: false, error: '精灵仓库列表格式无效' };
  }

  if (!Array.isArray(obj.seenSpecies) || !obj.seenSpecies.every((s) => typeof s === 'string')) {
    return { ok: false, error: '已见图鉴列表格式无效' };
  }

  if (!Array.isArray(obj.caughtSpecies) || !obj.caughtSpecies.every((s) => typeof s === 'string')) {
    return { ok: false, error: '已捕获图鉴列表格式无效' };
  }

  if (typeof obj.daily !== 'object' || obj.daily === null || Array.isArray(obj.daily)) {
    return { ok: false, error: '日常记录字段缺失或无效' };
  }
  const dailyObj = obj.daily as Record<string, unknown>;
  if (typeof dailyObj.dateKey !== 'string' || dailyObj.dateKey.trim().length === 0) {
    return { ok: false, error: '日常记录日期字段无效' };
  }

  if (typeof obj.stats !== 'object' || obj.stats === null || Array.isArray(obj.stats)) {
    return { ok: false, error: '战绩统计字段缺失或无效' };
  }

  return { ok: true, save: raw as SaveSlot };
}
