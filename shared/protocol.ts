import type {
  ElementType,
  HuntKind,
  HuntTempLoot,
  MapId,
  NpcKey,
  SaveSlot,
  SkillCategory,
  SpriteInstance,
  StatKey,
  Stats,
  StatStages,
  StatusEffect,
  SummonOffer,
  V4SaveExtension,
  WeatherType,
} from '../src/data/types.ts';

import { ISLAND_IDS } from '../src/data/exp1Assets.ts';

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
  ...ISLAND_IDS,
]);

/** Personal solo maps where other players are never shown (home & manor). */
export const PRIVATE_SOLO_MAPS: ReadonlySet<MapId> = new Set<MapId>(['home', 'manor']);

export function isPrivateSoloMap(mapId: string | null | undefined): boolean {
  return typeof mapId === 'string' && PRIVATE_SOLO_MAPS.has(mapId as MapId);
}

/** Single-player challenge / sanctuary maps where offline town mirrors are never spawned. */
export const TOWN_MIRROR_EXCLUDED_MAPS: ReadonlySet<MapId> = new Set<MapId>([
  'home',
  'manor',
  'gym_victory',
  'gym_forest',
  'gym_steel',
  'gym_wave',
  'gym_fighter',
  'gym_bug',
  'shenshou',
  'longdong',
]);

export function isTownMirrorAllowedMap(mapId: string | null | undefined): mapId is MapId {
  return (
    typeof mapId === 'string' &&
    VALID_MAP_IDS.has(mapId as MapId) &&
    !TOWN_MIRROR_EXCLUDED_MAPS.has(mapId as MapId)
  );
}

export const TOWN_MIRROR_TARGET_TOTAL = 4;
export const TOWN_MIRROR_MAX_MIRRORS = 3;
export const TOWN_MIRROR_DAILY_REWARD_LIMIT = 3;
export const TOWN_MIRROR_REWARD_PEARLS = 120;

export type TownMirrorSparRule = 'original' | 'fair_100';

export const VALID_TOWN_MIRROR_SPAR_RULES: ReadonlySet<TownMirrorSparRule> = new Set([
  'original',
  'fair_100',
]);

// ==================== Auth & Save REST DTOs ====================

export interface AuthUser {
  id: number;
  quwanId: string;
  username: string;
  displayName: string;
  /** Whether this trainer allows their offline mirror to patrol public towns (default true). */
  allowTownMirror?: boolean;
}

export interface SaveSlotPartyPreviewItem {
  uid: string;
  speciesId: string;
  displaySpeciesId?: string;
  nickname?: string;
  level: number;
  isShiny?: boolean;
}

export interface SaveSlotSummary {
  slotIndex: 0 | 1 | 2;
  /** Opaque If-Match value for deleting this exact roster entry. Absent on local previews. */
  deleteTag?: string;
  version: number;
  playerName: string;
  serverName: string;
  mapId: string;
  starterId: string;
  pearls: number;
  badgeCount: number;
  updatedAt: string;
  /** 服务端直出角色外观与随身队伍预览，彻底消除选角页对 localStorage 缓存的依赖 */
  gender?: 'M' | 'F';
  equippedCostumeId?: string;
  followUid?: string;
  partyPreview?: SaveSlotPartyPreviewItem[];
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

export const CONTENT_TYPE_SNAPSHOT_BIN = 'application/vnd.snjlw.save+bin';
export const CONTENT_TYPE_DELTA_BIN = 'application/vnd.snjlw.delta+bin';

export interface AuthoritativeOverrides {
  windchimeFestival?: string | boolean | number | null;
  island?: V4SaveExtension['island'] | null;
  /** Server-preserved starter pet UID when a legacy client strips `isStarter` from a stored starter */
  starterUid?: string;
  v4RiftClaimedMask?: number;
  v4QolCampLastClaimAt?: number;
  /** Full restored subtrees when client submitted missing/partial v4/rift/qol/camp structures */
  v4?: V4SaveExtension;
  v4Rift?: V4SaveExtension['rift'];
  v4Qol?: V4SaveExtension['qol'];
  v4QolCamp?: V4SaveExtension['qol']['camp'];
}

export interface GetSaveResponse {
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
  stateHash?: string;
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
  stateHash?: string;
  deduped?: boolean;
  serverOwnedRestored?: boolean;
  authoritativeOverrides?: AuthoritativeOverrides;
}

export type StarterSpeciesId = 'youyalu' | 'huoxintu' | 'boboxiong';

export interface CreateSaveRequest {
  playerName: string;
  gender: 'M' | 'F';
  serverName?: string;
  starterId: StarterSpeciesId;
}

export interface CreateSaveResponse {
  ok: true;
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
  stateHash?: string;
  save: SaveSlot;
}

export interface SaveConflictResponse {
  error: 'VERSION_CONFLICT' | 'BASE_HASH_MISMATCH' | 'IDEMPOTENCY_CONFLICT' | 'STARTER_PROTECTED';
  serverVersion: number;
  updatedAt: string;
  serverHash?: string;
  serverWriteId?: string;
  serverWriteHash?: string;
  save: SaveSlot;
}

export interface ApiErrorResponse {
  error: string;
  message?: string;
}

// ==================== Feedback & Telemetry REST DTOs ====================

export type FeedbackCategory = 'ui' | 'bug' | 'suggestion' | 'praise' | 'archaeology';

export const VALID_FEEDBACK_CATEGORIES: ReadonlySet<FeedbackCategory> = new Set<FeedbackCategory>([
  'ui',
  'bug',
  'suggestion',
  'praise',
  'archaeology',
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
  | 'feedback_open'
  | 'modal_open'
  | 'modal_close'
  | 'pvp_queue'
  | 'pvp_match_end'
  | 'pvp_disconnect'
  | 'quota_hit'
  | 'asset_cdn_pick'
  | 'asset_fallback'
  | 'perf_sample';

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
  'modal_open',
  'modal_close',
  'pvp_queue',
  'pvp_match_end',
  'pvp_disconnect',
  'quota_hit',
  'asset_cdn_pick',
  'asset_fallback',
  'perf_sample',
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
  buildId?: string | null;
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
  /** True only for client-local offline mirror patrols (never present on live WS peers). */
  isOfflineMirror?: boolean;
  lastActiveAt?: string;
  totalPower?: number;
  badgeCount?: number;
}

export interface TownMirrorSnapshot {
  /** Virtual identifier prefixed with `mirror_` (never collides with live `u_<id>`). */
  mirrorId: string;
  quwanId: string;
  nickname: string;
  mapId: MapId;
  avatar: RemoteAvatar;
  lastActiveAt: string;
  totalPower: number;
  badgeCount: number;
  /** Deterministic seed for client-local A* patrol pacing and spawn slot selection. */
  seed: number;
}

export interface TownMirrorsResponse {
  ok: true;
  mapId: MapId;
  targetTotal: number;
  onlineCount: number;
  mirrors: TownMirrorSnapshot[];
  serverTime: number;
}

export interface TownMirrorSettingsResponse {
  ok: true;
  allowTownMirror: boolean;
}

export interface TownMirrorSettingsUpdateRequest {
  allowTownMirror: boolean;
}

export interface TownMirrorSparRewardInfo {
  pearlsGranted: number;
  dailyRewardedCount: number;
  dailyRewardLimit: number;
  targetAlreadyRewarded: boolean;
  dailyCapReached: boolean;
  updatedSlot?: {
    slotIndex: 0 | 1 | 2;
    version: number;
    pearls: number;
    stamps: number;
  } | null;
}

export type ChatChannel = 'map' | 'world';

export interface ChatMessagePayload {
  id: string;
  channel: ChatChannel;
  mapId: MapId | null;
  senderPlayerId: string;
  senderQuwanId: string;
  senderNickname: string;
  text: string;
  sentAt: number;
}

export interface FriendRealtimeEvent {
  kind: 'request_received' | 'request_accepted' | 'home_blessed' | 'duel_invite';
  fromQuwanId: string;
  fromNickname: string;
  roomCode?: string;
  message: string;
  sentAt: number;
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
      slotIndex?: 0 | 1 | 2;
      serverName?: string;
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
      slotIndex?: 0 | 1 | 2;
      serverName?: string;
    }
  | {
      type: 'leave_map';
      mapId: MapId;
    }
  | {
      type: 'chat_send';
      channel: ChatChannel;
      text: string;
    }
  | {
      type: 'set_presence';
      serverName?: string;
      slotIndex?: 0 | 1 | 2;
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
      type: 'chat_message';
      message: ChatMessagePayload;
    }
  | {
      type: 'chat_history';
      channel: ChatChannel;
      mapId: MapId | null;
      messages: ChatMessagePayload[];
    }
  | {
      type: 'social_event';
      event: FriendRealtimeEvent;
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

export function sanitizeServerName(raw: unknown): string | null {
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
  const trimmed = cleaned.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return Array.from(trimmed).slice(0, 40).join('');
}

// Avoid RegExp negative lookbehind which throws SyntaxError on iOS Safari < 16.4
// during top-level module evaluation and stalls `#boot` before React mounts.
const CHAT_PROFANITY_SB_RE = /(^|[^a-z])sb(?![a-z])/gi;
const CHAT_PROFANITY_RE =
  /nmsl|fuck|shit|操你|傻逼|他妈|妈的|去死|废物|滚蛋/gi;

export function sanitizeChatText(raw: unknown): string | null {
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
  const trimmed = cleaned.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  const capped = Array.from(trimmed).slice(0, 80).join('');
  return capped
    .replace(CHAT_PROFANITY_SB_RE, '$1***')
    .replace(CHAT_PROFANITY_RE, '***');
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
    const out: Extract<ClientWsMessage, { type: 'join_map' }> = {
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
    if (msg.slotIndex !== undefined && msg.slotIndex !== null) {
      const parsedSlot = parseSlotIndex(msg.slotIndex);
      if (parsedSlot !== null) {
        out.slotIndex = parsedSlot;
      }
    }
    if (msg.serverName !== undefined && msg.serverName !== null) {
      const cleanServer = sanitizeServerName(msg.serverName);
      if (cleanServer) {
        out.serverName = cleanServer;
      }
    }
    return out;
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
    const out: Extract<ClientWsMessage, { type: 'update_avatar' }> = {
      type: 'update_avatar',
      nickname: sanitizeNickname(msg.nickname),
      avatar: sanitizeAvatar(msg.avatar),
    };
    if (msg.slotIndex !== undefined && msg.slotIndex !== null) {
      const parsedSlot = parseSlotIndex(msg.slotIndex);
      if (parsedSlot !== null) {
        out.slotIndex = parsedSlot;
      }
    }
    if (msg.serverName !== undefined && msg.serverName !== null) {
      const cleanServer = sanitizeServerName(msg.serverName);
      if (cleanServer) {
        out.serverName = cleanServer;
      }
    }
    return out;
  }

  if (type === 'leave_map') {
    const mapId = sanitizeMapId(msg.mapId);
    if (!mapId) return null;
    return {
      type: 'leave_map',
      mapId,
    };
  }

  if (type === 'chat_send') {
    if (msg.channel !== 'map' && msg.channel !== 'world') {
      return null;
    }
    const text = sanitizeChatText(msg.text);
    if (!text) return null;
    return {
      type: 'chat_send',
      channel: msg.channel,
      text,
    };
  }

  if (type === 'set_presence') {
    const out: Extract<ClientWsMessage, { type: 'set_presence' }> = {
      type: 'set_presence',
    };
    if (msg.slotIndex !== undefined && msg.slotIndex !== null) {
      const parsedSlot = parseSlotIndex(msg.slotIndex);
      if (parsedSlot !== null) {
        out.slotIndex = parsedSlot;
      }
    }
    if (msg.serverName !== undefined && msg.serverName !== null) {
      const cleanServer = sanitizeServerName(msg.serverName);
      if (cleanServer) {
        out.serverName = cleanServer;
      }
    }
    return out;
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

export const MAX_SAVE_CONTAINER_ITEMS = 16_384;

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
}

function validatePetRfField(rf: unknown): string | null {
  if (rf === undefined) return null;
  if (!isPlainRecord(rf)) return '精灵融合扩展字段格式无效';
  if (rf.gen !== undefined && !isIntInRange(rf.gen, 0, 255)) return '精灵融合代次数值越界';
  if (rf.mut !== undefined && !isIntInRange(rf.mut, 0, 255)) return '精灵融合变异数值越界';
  if (rf.awake !== undefined && !isIntInRange(rf.awake, 0, 255)) return '精灵融合觉醒数值越界';
  if (rf.passives !== undefined) {
    if (!Array.isArray(rf.passives) || rf.passives.length > 32 || !rf.passives.every((x) => typeof x === 'string')) {
      return '精灵融合被动列表越界或格式无效';
    }
  }
  if (rf.affixes !== undefined) {
    if (!Array.isArray(rf.affixes) || rf.affixes.length > 32) {
      return '精灵融合词条列表越界或格式无效';
    }
    for (const af of rf.affixes) {
      if (!isPlainRecord(af) || typeof af.id !== 'string' || !isIntInRange(af.lv, 0, 255)) {
        return '精灵融合词条等级越界或格式无效';
      }
    }
  }
  return null;
}

function validateV4Extension(v4: unknown): string | null {
  if (v4 === undefined) return null;
  if (!isPlainRecord(v4)) return 'v4 扩展存档结构无效';

  if (v4.island !== undefined) {
    if (!isPlainRecord(v4.island)) return '环岛巡礼存档无效';
    const limits = { day: 1000000, week: 1000000, tree: 3, stars: 1, dream: 1002, digs: 3, bounty: 1, fossils: 9999, awakened: 4095 };
    for (const [key, max] of Object.entries(limits)) {
      if (!isIntInRange(v4.island[key], 0, max)) return '环岛巡礼进度越界';
    }
    if (v4.island.dreamBonus !== undefined && !isIntInRange(v4.island.dreamBonus, 0, 999)) {
      return '环岛巡礼进度越界';
    }
  }
  if (v4.ver !== undefined && !isIntInRange(v4.ver, 0, 65535)) return 'v4 版本号数值越界';
  if (v4.essence !== undefined && !isIntInRange(v4.essence, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4 精华数值越界';
  }
  if (v4.riftCoins !== undefined && !isIntInRange(v4.riftCoins, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4 裂隙币数值越界';
  }

  if (v4.domainShards !== undefined) {
    if (!isPlainRecord(v4.domainShards)) return 'v4 领域碎片结构无效';
    const dsKeys = Object.keys(v4.domainShards);
    if (dsKeys.length > 256) return 'v4 领域碎片条目数超限';
    for (const k of dsKeys) {
      if (!isIntInRange(v4.domainShards[k], 0, Number.MAX_SAFE_INTEGER)) {
        return 'v4 领域碎片数值越界';
      }
    }
  }

  if (!isPlainRecord(v4.fusion)) return 'v4.fusion 缺失或结构无效';
  if (v4.fusion.count !== undefined && !isIntInRange(v4.fusion.count, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4.fusion.count 数值越界';
  }
  if (v4.fusion.pity !== undefined && !isIntInRange(v4.fusion.pity, 0, 255)) {
    return 'v4.fusion.pity 数值越界';
  }
  if (v4.fusion.unlockedBitset !== undefined && typeof v4.fusion.unlockedBitset !== 'string') {
    return 'v4.fusion.unlockedBitset 格式无效';
  }
  if (v4.fusion.recent !== undefined) {
    if (!Array.isArray(v4.fusion.recent) || v4.fusion.recent.length > 64) {
      return 'v4.fusion.recent 超限或格式无效';
    }
    for (const item of v4.fusion.recent) {
      if (
        !Array.isArray(item) ||
        item.length !== 3 ||
        !isIntInRange(item[0], 0, Number.MAX_SAFE_INTEGER) ||
        !isIntInRange(item[1], 0, Number.MAX_SAFE_INTEGER) ||
        !isIntInRange(item[2], 0, Number.MAX_SAFE_INTEGER)
      ) {
        return 'v4.fusion.recent 条目数值越界';
      }
    }
  }

  if (!isPlainRecord(v4.tower)) return 'v4.tower 缺失或结构无效';
  if (v4.tower.bestFloor !== undefined && !isIntInRange(v4.tower.bestFloor, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4.tower.bestFloor 数值越界';
  }
  if (v4.tower.bestScore !== undefined && !isIntInRange(v4.tower.bestScore, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4.tower.bestScore 数值越界';
  }
  if (v4.tower.meta !== undefined) {
    if (!isPlainRecord(v4.tower.meta)) return 'v4.tower.meta 格式无效';
    const metaKeys = Object.keys(v4.tower.meta);
    if (metaKeys.length > 256) return 'v4.tower.meta 条目数超限';
    for (const k of metaKeys) {
      if (!isIntInRange(v4.tower.meta[k], 0, 255)) return 'v4.tower.meta 数值越界';
    }
  }

  if (!isPlainRecord(v4.chain)) return 'v4.chain 缺失或结构无效';
  if (v4.chain.streak !== undefined && !isIntInRange(v4.chain.streak, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4.chain.streak 数值越界';
  }
  if (v4.chain.best !== undefined && !isIntInRange(v4.chain.best, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4.chain.best 数值越界';
  }
  if (v4.chain.anomalies !== undefined && !isIntInRange(v4.chain.anomalies, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4.chain.anomalies 数值越界';
  }

  if (!isPlainRecord(v4.rift)) return 'v4.rift 缺失或结构无效';
  if (typeof v4.rift.seasonId !== 'string' || v4.rift.seasonId.length > 64) {
    return 'v4.rift.seasonId 缺失或格式无效';
  }
  if (typeof v4.rift.bossId !== 'string' || v4.rift.bossId.length > 128) {
    return 'v4.rift.bossId 缺失或格式无效';
  }
  if (!isIntInRange(v4.rift.dmg, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4.rift.dmg 缺失或数值越界';
  }
  if (!isIntInRange(v4.rift.hits, 0, 255)) {
    return 'v4.rift.hits 缺失或数值越界';
  }
  if (!isIntInRange(v4.rift.claimedMask, 0, 65535)) {
    return 'v4.rift.claimedMask 缺失或数值越界';
  }

  if (!isPlainRecord(v4.qol)) return 'v4.qol 缺失或结构无效';
  if (
    v4.qol.speed !== undefined &&
    v4.qol.speed !== 1 &&
    v4.qol.speed !== 2 &&
    v4.qol.speed !== 4 &&
    v4.qol.speed !== 8
  ) {
    return 'v4.qol.speed 数值无效';
  }
  if (!isPlainRecord(v4.qol.camp)) return 'v4.qol.camp 缺失或结构无效';
  if (!isIntInRange(v4.qol.camp.lastClaimAt, 0, Number.MAX_SAFE_INTEGER)) {
    return 'v4.qol.camp.lastClaimAt 缺失或数值越界';
  }
  if (
    !Array.isArray(v4.qol.camp.petUids) ||
    v4.qol.camp.petUids.length > 32 ||
    !v4.qol.camp.petUids.every((u) => typeof u === 'string' && u.length <= 128)
  ) {
    return 'v4.qol.camp.petUids 缺失、超限或格式无效';
  }
  if (!isIntInRange(v4.qol.camp.lv, 0, 255)) {
    return 'v4.qol.camp.lv 缺失或数值越界';
  }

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
  if (obj.version !== undefined && !isIntInRange(obj.version, 0, 65535)) {
    return { ok: false, error: '存档结构版本号无效' };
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
    if (p.exp !== undefined && !isFiniteNonNeg(p.exp)) {
      return { ok: false, error: '精灵经验数值越界' };
    }
    if (p.crownGrade !== undefined && !isIntInRange(p.crownGrade, 0, 7)) {
      return { ok: false, error: '精灵品质数值越界' };
    }
    if (Array.isArray(p.skillIds) && p.skillIds.length > 64) {
      return { ok: false, error: '精灵技能列表数量超限' };
    }
    if (Array.isArray(p.learnedSkillIds) && p.learnedSkillIds.length > 512) {
      return { ok: false, error: '精灵已学技能列表数量超限' };
    }
    if (Array.isArray(p.charms) && p.charms.length > 32) {
      return { ok: false, error: '精灵护符槽数量超限' };
    }
    const rfErr = validatePetRfField(p.rf);
    if (rfErr) return { ok: false, error: rfErr };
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
  if (obj.playSeconds !== undefined && !isFiniteNonNeg(obj.playSeconds)) {
    return { ok: false, error: '游玩时长数值非法' };
  }
  if (obj.questIndex !== undefined && (typeof obj.questIndex !== 'number' || !Number.isFinite(obj.questIndex))) {
    return { ok: false, error: '任务进度数值非法' };
  }

  if (
    !Array.isArray(obj.badges) ||
    obj.badges.length > MAX_SAVE_CONTAINER_ITEMS ||
    !obj.badges.every((b) => typeof b === 'string')
  ) {
    return { ok: false, error: '徽章列表格式无效或数量超限' };
  }

  if (typeof obj.items !== 'object' || obj.items === null || Array.isArray(obj.items)) {
    return { ok: false, error: '道具背包格式无效' };
  }

  const itemEntries = Object.entries(obj.items as Record<string, unknown>);
  if (itemEntries.length > MAX_SAVE_CONTAINER_ITEMS) {
    return { ok: false, error: '道具背包条目数量超限' };
  }
  for (const [, count] of itemEntries) {
    if (!isFiniteNonNeg(count)) {
      return { ok: false, error: '道具数量必须为非负有限数字' };
    }
  }

  if (obj.charmInventory !== undefined) {
    if (
      !Array.isArray(obj.charmInventory) ||
      obj.charmInventory.length > MAX_SAVE_CONTAINER_ITEMS ||
      !obj.charmInventory.every((c) => typeof c === 'string')
    ) {
      return { ok: false, error: '护符背包格式无效或数量超限' };
    }
  }

  if (obj.ownedCostumes !== undefined) {
    if (
      !Array.isArray(obj.ownedCostumes) ||
      obj.ownedCostumes.length > MAX_SAVE_CONTAINER_ITEMS ||
      !obj.ownedCostumes.every((c) => typeof c === 'string')
    ) {
      return { ok: false, error: '时装列表格式无效或数量超限' };
    }
  }

  if (obj.completedQuests !== undefined) {
    if (
      !Array.isArray(obj.completedQuests) ||
      obj.completedQuests.length > MAX_SAVE_CONTAINER_ITEMS ||
      !obj.completedQuests.every((q) => typeof q === 'string')
    ) {
      return { ok: false, error: '已完成任务列表格式无效或数量超限' };
    }
  }

  if (obj.foundEasterEggs !== undefined) {
    if (
      !Array.isArray(obj.foundEasterEggs) ||
      obj.foundEasterEggs.length > MAX_SAVE_CONTAINER_ITEMS ||
      !obj.foundEasterEggs.every((e) => typeof e === 'string')
    ) {
      return { ok: false, error: '彩蛋记录列表格式无效或数量超限' };
    }
  }

  if (obj.eggs !== undefined) {
    if (!Array.isArray(obj.eggs) || obj.eggs.length > MAX_SAVE_CONTAINER_ITEMS) {
      return { ok: false, error: '精灵蛋列表格式无效或数量超限' };
    }
  }

  if (obj.flags !== undefined) {
    if (!isPlainRecord(obj.flags)) {
      return { ok: false, error: '标记位字段格式无效' };
    }
    const flagEntries = Object.entries(obj.flags);
    if (flagEntries.length > MAX_SAVE_CONTAINER_ITEMS) {
      return { ok: false, error: '标记位字段数量超限' };
    }
    for (const [, val] of flagEntries) {
      if (typeof val === 'number' && !Number.isFinite(val)) {
        return { ok: false, error: '标记位包含非有限数字' };
      }
    }
  }

  if (typeof obj.starterId !== 'string' || !obj.starterId) {
    return { ok: false, error: '初始主宠信息缺失' };
  }

  if (!Array.isArray(obj.storage) || obj.storage.length > MAX_SAVE_CONTAINER_ITEMS) {
    return { ok: false, error: '精灵仓库列表格式无效或数量超限' };
  }
  for (const pet of obj.storage) {
    if (!isPlainRecord(pet)) {
      return { ok: false, error: '仓库中包含无效精灵数据' };
    }
    if (pet.level !== undefined && (!isFiniteNonNeg(pet.level) || pet.level > 10000)) {
      return { ok: false, error: '仓库精灵等级数值越界' };
    }
    if (pet.hp !== undefined && !isFiniteNonNeg(pet.hp)) {
      return { ok: false, error: '仓库精灵体力数值越界' };
    }
    if (pet.exp !== undefined && !isFiniteNonNeg(pet.exp)) {
      return { ok: false, error: '仓库精灵经验数值越界' };
    }
    if (pet.crownGrade !== undefined && !isIntInRange(pet.crownGrade, 0, 7)) {
      return { ok: false, error: '仓库精灵品质数值越界' };
    }
    const rfErr = validatePetRfField(pet.rf);
    if (rfErr) return { ok: false, error: rfErr };
  }

  if (
    !Array.isArray(obj.seenSpecies) ||
    obj.seenSpecies.length > MAX_SAVE_CONTAINER_ITEMS ||
    !obj.seenSpecies.every((s) => typeof s === 'string')
  ) {
    return { ok: false, error: '已见图鉴列表格式无效或数量超限' };
  }

  if (
    !Array.isArray(obj.caughtSpecies) ||
    obj.caughtSpecies.length > MAX_SAVE_CONTAINER_ITEMS ||
    !obj.caughtSpecies.every((s) => typeof s === 'string')
  ) {
    return { ok: false, error: '已捕获图鉴列表格式无效或数量超限' };
  }

  if (typeof obj.daily !== 'object' || obj.daily === null || Array.isArray(obj.daily)) {
    return { ok: false, error: '日常记录字段缺失或无效' };
  }
  const dailyObj = obj.daily as Record<string, unknown>;
  if (typeof dailyObj.dateKey !== 'string' || dailyObj.dateKey.trim().length === 0) {
    return { ok: false, error: '日常记录日期字段无效' };
  }
  if (dailyObj.quizAnsweredIds !== undefined) {
    if (
      !Array.isArray(dailyObj.quizAnsweredIds) ||
      dailyObj.quizAnsweredIds.length > MAX_SAVE_CONTAINER_ITEMS ||
      !dailyObj.quizAnsweredIds.every((id) => typeof id === 'string')
    ) {
      return { ok: false, error: '日常问答记录格式无效或数量超限' };
    }
  }

  if (typeof obj.stats !== 'object' || obj.stats === null || Array.isArray(obj.stats)) {
    return { ok: false, error: '战绩统计字段缺失或无效' };
  }
  const statsObj = obj.stats as Record<string, unknown>;
  if (statsObj.bossesDefeated !== undefined) {
    if (
      !Array.isArray(statsObj.bossesDefeated) ||
      statsObj.bossesDefeated.length > MAX_SAVE_CONTAINER_ITEMS ||
      !statsObj.bossesDefeated.every((b) => typeof b === 'string')
    ) {
      return { ok: false, error: '首领击败记录格式无效或数量超限' };
    }
  }

  const v4Err = validateV4Extension(obj.v4);
  if (v4Err) {
    return { ok: false, error: v4Err };
  }

  return { ok: true, save: raw as SaveSlot };
}

// ==================== v0.4 Lane A: Authoritative PVP ====================

export type PvpMode = 'ranked_fair' | 'casual_free';

export const VALID_PVP_MODES: ReadonlySet<PvpMode> = new Set<PvpMode>([
  'ranked_fair',
  'casual_free',
]);

export type PvpActionKind = 'skill' | 'switch' | 'forfeit';

export type PvpRoomPhase = 'waiting' | 'active' | 'ended';

export type PvpMatchEndReason =
  | 'ko'
  | 'forfeit'
  | 'disconnect_timeout'
  | 'draw'
  | 'cancelled';

export const PVP_TURN_TIMEOUT_MS = 20_000;
export const PVP_RECONNECT_GRACE_MS = 30_000;
export const PVP_BOT_OFFER_DELAY_MS = 40_000;
export const PVP_BOT_RATING_CAP = 1300;
export const PVP_BOT_DAILY_RATED_LIMIT = 3;
export const PVP_MAX_IV = 31;
export const PVP_MAX_EV_SINGLE = 255;
export const PVP_MAX_EV_TOTAL = 510;

export type PvpBotDifficulty = 'novice' | 'standard' | 'veteran';

export type PvpRatingNote =
  | 'normal'
  | 'casual_free'
  | 'friend_room'
  | 'town_mirror'
  | 'bot_half'
  | 'bot_cap_1300'
  | 'bot_daily_limit';

/** Fair-build entry for `ranked_fair` (Lv.100, IV 31, EV each 0..255 & total <= 510). */
export interface PvpFairBuildEntry {
  speciesId: string;
  nickname?: string;
  gender?: 'M' | 'F';
  evs: Stats;
  nature: string;
  skillIds: string[];
  isShiny?: boolean;
  displaySpeciesId?: string;
}

export interface PvpRosterValidationIssue {
  slotIndex: number;
  field: 'party' | 'speciesId' | 'level' | 'ivs' | 'evs' | 'nature' | 'skillIds';
  code: string;
  message: string;
}

export type PvpRosterValidationResult =
  | { ok: true; mode: PvpMode; normalizedParty: SpriteInstance[] }
  | { ok: false; mode: PvpMode; errors: PvpRosterValidationIssue[] };

export interface PvpSkillSnapshot {
  id: string;
  name: string;
  type: ElementType;
  category: SkillCategory;
  power: number;
  pp: number;
  maxPp: number;
  priority: number;
}

export interface PvpShieldSnapshot {
  kind: 'guard' | 'holy' | 'focus' | 'charge';
  turnsLeft: number;
  reduceRatio: number;
}

/** Public pet snapshot visible to both players (hides unrevealed opponent moves/PP/stats). */
export interface PvpPetSnapshot {
  uid: string;
  speciesId: string;
  displaySpeciesId?: string;
  nickname?: string;
  level: number;
  gender: 'M' | 'F';
  isShiny: boolean;
  crownGrade: 1 | 2 | 3 | 4 | 5;
  hp: number;
  maxHp: number;
  fainted: boolean;
  status: StatusEffect;
  types: [ElementType] | [ElementType, ElementType];
}

/** Private pet snapshot sent only for the viewer's own party. */
export interface PvpSelfPetSnapshot extends PvpPetSnapshot {
  stats: Stats;
  nature: string;
  skills: PvpSkillSnapshot[];
}

export interface PvpActiveSlotState {
  activeIndex: number;
  stages: StatStages;
  shield: PvpShieldSnapshot | null;
  statusTurns: number;
  lastTakenDamage: number;
  lastTakenCategory: SkillCategory | null;
}

export interface PvpPlayerSnapshot {
  userId: number;
  quwanId: string;
  nickname: string;
  rating: number;
  connected: boolean;
  submittedAction: boolean;
  active: PvpActiveSlotState;
  party: PvpPetSnapshot[];
  isBot?: boolean;
  isTownMirror?: boolean;
  botSourceNickname?: string;
  botDifficulty?: PvpBotDifficulty;
}

export interface PvpBattleSnapshot {
  roomId: string;
  roomCode?: string | null;
  mode: PvpMode;
  season: string;
  phase: PvpRoomPhase;
  turn: number;
  weather: WeatherType;
  tieToggle: boolean;
  turnDeadlineAt: number;
  serverTime: number;
  yourSide: 'p1' | 'p2';
  p1: PvpPlayerSnapshot;
  p2: PvpPlayerSnapshot;
  yourParty: PvpSelfPetSnapshot[];
  mustSwitch: boolean;
  opponentDisconnectedUntil?: number | null;
  winnerUserId?: number | null;
  endReason?: PvpMatchEndReason | null;
  isBotMatch?: boolean;
  isTownMirror?: boolean;
  mirrorTargetQuwanId?: string;
  mirrorRule?: TownMirrorSparRule;
  botSourceNickname?: string;
  botDifficulty?: PvpBotDifficulty;
}

export type PvpTurnEventKind =
  | 'switch'
  | 'status_check'
  | 'skill_use'
  | 'damage'
  | 'miss'
  | 'heal'
  | 'status_apply'
  | 'status_clear'
  | 'stage_change'
  | 'shield_apply'
  | 'weather_change'
  | 'end_of_turn_status'
  | 'faint'
  | 'timeout_auto'
  | 'forfeit';

export interface PvpTurnEvent {
  kind: PvpTurnEventKind;
  side: 'p1' | 'p2';
  text: string;
  skillId?: string;
  damage?: number;
  heal?: number;
  effectiveness?: number;
  effectivenessTag?: 'strong' | 'weak' | 'immune' | 'normal';
  isCrit?: boolean;
  hits?: number;
  status?: StatusEffect;
  petIndex?: number;
}

export type PvpClientWsMessage =
  | {
      type: 'pvp_queue_join';
      mode: PvpMode;
      party?: SpriteInstance[];
      fairBuilds?: PvpFairBuildEntry[];
      nickname?: string;
      slotIndex?: 0 | 1 | 2;
    }
  | {
      type: 'pvp_queue_leave';
    }
  | {
      type: 'pvp_accept_bot_offer';
    }
  | {
      type: 'pvp_decline_bot_offer';
    }
  | {
      type: 'pvp_room_create';
      mode: PvpMode;
      party?: SpriteInstance[];
      fairBuilds?: PvpFairBuildEntry[];
      nickname?: string;
      slotIndex?: 0 | 1 | 2;
    }
  | {
      type: 'pvp_room_join';
      roomCode: string;
      party?: SpriteInstance[];
      fairBuilds?: PvpFairBuildEntry[];
      nickname?: string;
      slotIndex?: 0 | 1 | 2;
    }
  | {
      type: 'pvp_room_leave';
      roomId: string;
    }
  | {
      type: 'pvp_action';
      roomId: string;
      turn: number;
      action: PvpActionKind;
      index: number;
    }
  | {
      type: 'pvp_reconnect';
      roomId?: string;
      slotIndex?: 0 | 1 | 2;
      selectedVersion?: number;
    }
  | {
      type: 'pvp_mirror_spar';
      targetQuwanId: string;
      rule: TownMirrorSparRule;
      /** Cloud save version observed on entering this role, before any pre-battle flush. */
      selectedVersion?: number;
      party?: SpriteInstance[];
      fairBuilds?: PvpFairBuildEntry[];
      nickname?: string;
      slotIndex?: 0 | 1 | 2;
    };

export type PvpServerWsMessage =
  | {
      type: 'pvp_queued';
      mode: PvpMode;
      queueSize: number;
      activeMatchCount?: number;
      queuedAt: number;
    }
  | {
      type: 'pvp_queue_status';
      mode: PvpMode;
      queueSize: number;
      activeMatchCount: number;
    }
  | {
      type: 'pvp_bot_offer';
      mode: PvpMode;
      waitedMs: number;
      dailyRatedRemaining: number;
      dailyRatedLimit: number;
      ratingCap: number;
      isAboveRatingCap: boolean;
      ratedEligible: boolean;
      difficulty: PvpBotDifficulty;
      hintText: string;
    }
  | {
      type: 'pvp_bot_offer_revoked';
      reason: 'matched_human' | 'user_declined' | 'queue_left';
    }
  | {
      type: 'pvp_queue_left';
      reason?: 'user' | 'matched' | 'cancelled';
    }
  | {
      type: 'pvp_room_created';
      roomId: string;
      roomCode: string;
      mode: PvpMode;
      expiresAt: number;
    }
  | {
      type: 'pvp_match_found';
      roomId: string;
      mode: PvpMode;
      snapshot: PvpBattleSnapshot;
    }
  | {
      type: 'pvp_snapshot';
      snapshot: PvpBattleSnapshot;
    }
  | {
      type: 'pvp_action_ack';
      roomId: string;
      turn: number;
      action: PvpActionKind;
      index: number;
    }
  | {
      type: 'pvp_turn_resolved';
      roomId: string;
      turn: number;
      order: ['p1' | 'p2', 'p1' | 'p2'] | ['p1' | 'p2'];
      wasSpeedTie: boolean;
      events: PvpTurnEvent[];
      snapshot: PvpBattleSnapshot;
    }
  | {
      type: 'pvp_opponent_status';
      roomId: string;
      connected: boolean;
      reconnectDeadlineAt?: number | null;
    }
  | {
      type: 'pvp_match_end';
      roomId: string;
      mode: PvpMode;
      season: string;
      winnerUserId: number | null;
      reason: PvpMatchEndReason;
      turns: number;
      durationMs: number;
      ratingBefore: number;
      ratingAfter: number;
      ratingDelta: number;
      ratingNote?: PvpRatingNote;
      isBotMatch?: boolean;
      isTownMirror?: boolean;
      mirrorTargetQuwanId?: string;
      mirrorRule?: TownMirrorSparRule;
      townMirrorReward?: TownMirrorSparRewardInfo;
      botSourceNickname?: string;
      botDifficulty?: PvpBotDifficulty;
      isFriendRoom?: boolean;
      dailyBotRatedUsed?: number;
      dailyBotRatedLimit?: number;
      snapshot: PvpBattleSnapshot;
    }
  | {
      type: 'pvp_error';
      code: string;
      message: string;
      roomId?: string;
      issues?: PvpRosterValidationIssue[];
    };

export type AnyClientWsMessage = ClientWsMessage | PvpClientWsMessage;
export type AnyServerWsMessage = ServerWsMessage | PvpServerWsMessage;

export interface PvpMatchRecord {
  id: string;
  mode: PvpMode;
  p1UserId: number;
  p2UserId: number;
  winnerUserId: number | null;
  turns: number;
  durationMs: number;
  createdAt: string;
  isBot?: boolean;
  isTownMirror?: boolean;
  isFriendRoom?: boolean;
  botNickname?: string;
}

export interface PvpRatingRecord {
  userId: number;
  season: string;
  mode: PvpMode;
  rating: number;
  wins: number;
  losses: number;
  updatedAt: string;
}

export interface PvpFairTeamResponse {
  ok: true;
  builds: PvpFairBuildEntry[];
  updatedAt: string | null;
}

export interface PvpFairTeamUpdateRequest {
  builds: PvpFairBuildEntry[];
}

// ==================== v0.4 Lane B: Economy Quota & Calendar ====================

export type QuotaPolicyMode = 'unlimited' | 'daily_cap' | 'weekly_cap';

export const VALID_QUOTA_POLICY_MODES: ReadonlySet<QuotaPolicyMode> = new Set<QuotaPolicyMode>([
  'unlimited',
  'daily_cap',
  'weekly_cap',
]);

export type QuotaActivityKey =
  | 'summon_free'
  | 'hunt_feast'
  | 'ev_wheel'
  | 'hotspring'
  | 'king_road_300k'
  | 'constellation'
  | 'daily_signin'
  | 'thermometer'
  | 'illusion'
  | 'iv_upgrade'
  | 'nature_roll'
  | 'quiz_round'
  | 'bill_blessing'
  | 'flip_card'
  | 'dream_space'
  | 'monkey_gift'
  | 'daily_activity_chest'
  | 'honor_vip_sign'
  | 'quwan_times_star';

export const VALID_QUOTA_ACTIVITY_KEYS: ReadonlySet<QuotaActivityKey> = new Set<QuotaActivityKey>([
  'summon_free',
  'hunt_feast',
  'ev_wheel',
  'hotspring',
  'king_road_300k',
  'constellation',
  'daily_signin',
  'thermometer',
  'illusion',
  'iv_upgrade',
  'nature_roll',
  'quiz_round',
  'bill_blessing',
  'flip_card',
  'dream_space',
  'monkey_gift',
  'daily_activity_chest',
  'honor_vip_sign',
  'quwan_times_star',
]);

export type QuotaBatchCount = 1 | 10 | 50;

export interface QuotaRuleConfig {
  mode: QuotaPolicyMode;
  limit: number;
  label?: string;
  allowVoucher?: boolean;
  voucherCost?: number;
}

export type QuotaConfigMap = Record<QuotaActivityKey, QuotaRuleConfig>;

export interface QuotaActivityState {
  activityKey: QuotaActivityKey;
  mode: QuotaPolicyMode;
  /** Period key in UTC+8 calendar: e.g. '2026-12-08' | '2026-W50' | 'lifetime' */
  periodKey: string;
  /** null when mode is 'unlimited' */
  limit: number | null;
  usedCount: number;
  /** null when mode is 'unlimited' */
  remaining: number | null;
  voucherUsed: number;
  allowVoucher: boolean;
  voucherCost: number;
}

export interface QuotaStateResponse {
  /** Authoritative Asia/Shanghai (UTC+8) natural date `YYYY-MM-DD`. */
  serverDate: string;
  /** ISO week key in UTC+8, e.g. `2026-W50`. */
  serverWeek: string;
  /** Whether the current Asia/Shanghai (UTC+8) calendar date is Saturday or Sunday. */
  isWeekend?: boolean;
  serverTime: number;
  /** ISO timestamp of next UTC+8 00:00 reset. */
  nextResetAt: string;
  resetInMs: number;
  doubleGrowthUntil: string | null;
  doubleGrowthActive: boolean;
  voucherBalance: number;
  activities: Record<QuotaActivityKey, QuotaActivityState>;
}

export interface QuotaConsumeRequest {
  activityKey: QuotaActivityKey;
  count?: QuotaBatchCount;
  useVoucher?: boolean;
}

export interface QuotaConsumeResponse {
  ok: true;
  activityKey: QuotaActivityKey;
  consumed: number;
  usedFree: number;
  vouchersSpent: number;
  voucherBalance: number;
  activity: QuotaActivityState;
  serverDate: string;
  nextResetAt: string;
  resetInMs: number;
}

export interface QuotaBatchVoucherRequest {
  activityKey: QuotaActivityKey;
  count: QuotaBatchCount;
}

export interface QuotaBatchVoucherResponse {
  ok: true;
  activityKey: QuotaActivityKey;
  grantedPlays: number;
  vouchersSpent: number;
  voucherBalance: number;
  activity: QuotaActivityState;
}

export interface S0CatchupMailPayload {
  mailId: string;
  season: 'S0';
  title: string;
  date: string;
  body: string;
  voucherCount: number;
  doubleGrowthDays: number;
  doubleGrowthUntil: string | null;
  boundaryNote: string;
  claimed: boolean;
  claimedAt?: string | null;
}

export interface S0CatchupClaimResponse {
  ok: true;
  alreadyClaimed: boolean;
  mail: S0CatchupMailPayload;
  voucherBalance: number;
  doubleGrowthUntil: string | null;
}

export interface AdminQuotaConfigResponse {
  ok: true;
  quotas: QuotaConfigMap;
  updatedAt: string | null;
}

export interface AdminQuotaConfigUpdateRequest {
  quotas: Partial<QuotaConfigMap>;
}

export interface AdminQuotaConfigUpdateResponse {
  ok: true;
  quotas: QuotaConfigMap;
  updatedAt: string;
}

// ==================== v0.4 Lane C: 9-Chapter Story Player ====================

export type StoryConfidence = 'confirmed' | 'partial' | 'title_only';

export type StoryArc = '光照会' | '极英团' | '传说';

export interface StoryDialogueChoice {
  id: string;
  label: string;
  sublabel?: string;
  flag?: string;
  value?: string;
  replyLines?: StoryDialogueLine[];
}

export interface StoryDialogueLine {
  speaker: string;
  speakerTitle?: string;
  npcKey?: NpcKey | 'player' | 'narrator';
  text: string;
  mood?: 'normal' | 'happy' | 'serious' | 'excited' | 'shock';
  choices?: StoryDialogueChoice[];
}

export interface StoryBattleHook {
  id: string;
  kind: 'gym' | 'boss' | 'rival' | 'wild';
  label: string;
  opponentName: string;
  npcKey?: NpcKey;
  gymId?: string;
  mapId?: MapId;
  team: Array<{
    speciesId: string;
    level: number;
    isShiny?: boolean;
    customSkills?: string[];
  }>;
  forbidItemsAndRun?: boolean;
  recommendedLevel?: number;
}

export interface StoryReward {
  pearls?: number;
  stamps?: number;
  expAll?: number;
  badgeId?: string;
  badgeName?: string;
  title?: string;
  items?: Array<{ itemId: string; count: number }>;
  grantCounterStarter?: boolean;
  notes?: string[];
}

export interface StoryEpisode {
  /** Stable unique identifier (disambiguates duplicate episode numbers such as Ch.6 #5). */
  id: string;
  /** 1-based canonical order across all 90 episodes. */
  seq: number;
  /** 0 for 引子/序章, 1..9 for chapters 1-9. */
  chapter: number;
  episode: number;
  code: string;
  label: string;
  title: string;
  arc: StoryArc;
  playable: boolean;
  confidence: StoryConfidence;
  summary: string;
  mapId?: MapId;
  locations: string[];
  keyNpcs: string[];
  badgeAwarded: string | null;
  unlocks: string[];
  dialogue: StoryDialogueLine[];
  battleHook?: StoryBattleHook | null;
  postBattleDialogue?: StoryDialogueLine[];
  reward?: StoryReward | null;
  prevEpisodeId?: string | null;
  legacyQuestId?: string | null;
}

export interface StoryChapter {
  chapter: number;
  code: string;
  title: string;
  subtitle?: string;
  arc: StoryArc;
  episodeIds: string[];
  episodeCount: number;
  playableCount: number;
  badges: string[];
}

export interface StoryProgressState {
  completedEpisodeIds: string[];
  claimedRewardEpisodeIds: string[];
  unlockedEpisodeIds: string[];
  activeEpisodeId: string | null;
  lastViewedChapter: number;
  choices: Record<string, string>;
  updatedAt?: string;
}

// ==================== v0.4 Lane D: Telemetry & Ops Observability ====================

export interface ErrorBreadcrumb {
  ts: number;
  kind: 'action' | 'modal' | 'map' | 'network' | 'battle' | 'ws' | 'console' | 'custom';
  message: string;
  data?: Record<string, string | number | boolean | null>;
}

export interface ClientErrorMeta {
  message: string;
  name?: string;
  stack?: string;
  source?: string;
  lineno?: number;
  colno?: number;
  buildId: string | null;
  fingerprint: string;
  breadcrumbs: ErrorBreadcrumb[];
  kind?: 'error' | 'unhandledrejection' | 'react_boundary' | 'manual';
}

export interface PerfMetric1mRow {
  /** Minute bucket in ISO-like UTC format, e.g. `2026-12-08T07:10`. */
  bucketMinute: string;
  route: string;
  reqCount: number;
  err5xx: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export interface SlowQueryRow {
  id: number;
  createdAt: string;
  label: string;
  durationMs: number;
}

export interface OpsRoutePerfSummary {
  route: string;
  reqCount: number;
  err5xx: number;
  err5xxRate: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export interface OpsErrorFingerprintSummary {
  fingerprint: string;
  count: number;
  uniqueSessions: number;
  firstSeenAt: string;
  lastSeenAt: string;
  sampleMessage: string;
  sampleBuildId: string | null;
  sampleStack?: string | null;
  sampleBreadcrumbs?: ErrorBreadcrumb[];
  isNew?: boolean;
}

export interface OpsModalStat {
  modalKind: string;
  openCount: number;
  closeCount: number;
  uniqueSessions: number;
  avgDurationMs: number | null;
}

export interface OpsFtueStepStat {
  step: number;
  count: number;
  uniqueSessions: number;
  dropoffRate: number | null;
}

export interface OpsQuotaHitStat {
  activityKey: string;
  count: number;
  uniqueSessions: number;
}

export interface OpsCdnHostStat {
  host: string;
  pickCount: number;
  fallbackCount: number;
  hitRate: number;
  avgLatencyMs: number | null;
}

export interface OpsDailyRollupRow {
  day: string;
  eventName: string;
  count: number;
  uniqueSessions: number;
}

export interface OpsDailyStats {
  date: string;
  dau: number;
  uniqueSessions: number;
  totalEvents: number;
  topModals: OpsModalStat[];
  zeroClickModals: string[];
  ftueFunnel: OpsFtueStepStat[];
  quotaHits: OpsQuotaHitStat[];
  cdnStats: OpsCdnHostStat[];
}

export interface OpsHealthSummary {
  ok: boolean;
  status: 'healthy' | 'degraded' | 'critical';
  uptimeSec: number;
  wsOnlineCount: number;
  buildId: string | null;
  nodeVersion: string;
  rssMb: number;
  heapUsedMb: number;
  dbSizeBytes: number;
  telemetryRowCount: number;
  lastPrunedAt: string | null;
}

export interface OpsSummaryResponse {
  ok: true;
  generatedAt: string;
  windowMinutes: number;
  health: OpsHealthSummary;
  rssMb: number;
  dbSizeBytes: number;
  routePerf: OpsRoutePerfSummary[];
  recentBuckets?: PerfMetric1mRow[];
  slowQueries: SlowQueryRow[];
  errorFingerprints: OpsErrorFingerprintSummary[];
  dailyStats: OpsDailyStats;
}

// ==================== v0.4.4 Authoritative Timers & Milestone Mails ====================

export type ServerTimerKind = 'farm_plot' | 'egg_hatch' | 'hotspring_soak';

export const VALID_SERVER_TIMER_KINDS: ReadonlySet<ServerTimerKind> = new Set<ServerTimerKind>([
  'farm_plot',
  'egg_hatch',
  'hotspring_soak',
]);

const TIMER_REF_KEY_RE = /^[a-zA-Z0-9_:-]{1,64}$/;

export function isServerTimerKind(raw: unknown): raw is ServerTimerKind {
  return typeof raw === 'string' && VALID_SERVER_TIMER_KINDS.has(raw as ServerTimerKind);
}

export function sanitizeTimerRefKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return TIMER_REF_KEY_RE.test(trimmed) ? trimmed : null;
}

export interface ServerTimerRecord {
  id: number;
  slotIndex: 0 | 1 | 2;
  kind: ServerTimerKind;
  refKey: string;
  startedAtMs: number;
  readyAtMs: number;
  meta: Record<string, unknown>;
  claimedAt: string | null;
}

export interface TimersListResponse {
  ok: true;
  serverTime: number;
  timers: ServerTimerRecord[];
}

export interface TimerStartRequest {
  slotIndex: 0 | 1 | 2;
  kind: ServerTimerKind;
  refKey: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

export interface TimerStartResponse {
  ok: true;
  serverTime: number;
  timer: ServerTimerRecord;
}

export interface TimerBatchStartRequest {
  slotIndex: 0 | 1 | 2;
  items: Array<{
    kind: ServerTimerKind;
    refKey: string;
    durationMs?: number;
    meta?: Record<string, unknown>;
  }>;
}

export interface TimerBatchStartResponse {
  ok: true;
  serverTime: number;
  timers: ServerTimerRecord[];
}

export interface TimerClaimRequest {
  slotIndex: 0 | 1 | 2;
  kind: ServerTimerKind;
  refKey: string;
}

export interface TimerClaimResponse {
  ok: true;
  serverTime: number;
  timer: ServerTimerRecord;
}

export interface TimerBatchClaimRequest {
  slotIndex: 0 | 1 | 2;
  items: Array<{ kind: ServerTimerKind; refKey: string }>;
}

export interface TimerBatchClaimResponse {
  ok: true;
  serverTime: number;
  timers: ServerTimerRecord[];
  skipped: Array<{
    kind: ServerTimerKind;
    refKey: string;
    reason: 'NOT_FOUND' | 'ALREADY_CLAIMED' | 'NOT_READY';
    remainingMs?: number;
  }>;
}

export interface TimerSpeedupRequest {
  slotIndex: 0 | 1 | 2;
  kind: 'farm_plot' | 'egg_hatch';
  refKey: string;
}

export interface TimerSpeedupResponse {
  ok: true;
  serverTime: number;
  timer: ServerTimerRecord;
  voucherBalance: number;
  vouchersSpent: number;
}

export type MilestoneMailRefKey =
  | 'welcome_yuanshen'
  | 'legend_clear_meicaolu'
  | 'weather_wins_3'
  | 'weather_wins_6'
  | 'weather_wins_9';

export const VALID_MILESTONE_MAIL_KEYS: ReadonlySet<MilestoneMailRefKey> =
  new Set<MilestoneMailRefKey>([
    'welcome_yuanshen',
    'legend_clear_meicaolu',
    'weather_wins_3',
    'weather_wins_6',
    'weather_wins_9',
  ]);

export function isMilestoneMailRefKey(raw: unknown): raw is MilestoneMailRefKey {
  return typeof raw === 'string' && VALID_MILESTONE_MAIL_KEYS.has(raw as MilestoneMailRefKey);
}

// ==================== v0.4.5 Phase 3A: Social, Friends, Visit, Channel & Leaderboards ====================

export interface ServerChannelStat {
  code: string;
  name: string;
  fullName: string;
  onlineCount: number;
  friendOnlineCount: number;
}

export interface ChannelStatsResponse {
  ok: true;
  totalOnline: number;
  channels: ServerChannelStat[];
}

export interface TrainerPartyPreview {
  speciesId: string;
  nickname: string;
  level: number;
  crownGrade: number;
  isShiny: boolean;
}

export interface TrainerPublicCard {
  quwanId: string;
  nickname: string;
  gender: 'M' | 'F';
  costumeId: string;
  starterId: string;
  followerSpeciesId: string | null;
  followerShiny: boolean;
  badgeCount: number;
  caughtCount: number;
  totalPower: number;
  highestLevel: number;
  dreamTowerFloor: number;
  honorLevel: number;
  honorPoints: number;
  serverName: string;
  online: boolean;
  currentMapId: MapId | null;
  lastActiveAt?: string | null;
  allowTownMirror?: boolean;
  friendshipStatus: 'self' | 'none' | 'friends' | 'pending_out' | 'pending_in';
  partyPreview: TrainerPartyPreview[];
}

export interface FriendListItem {
  quwanId: string;
  nickname: string;
  gender: 'M' | 'F';
  costumeId: string;
  followerSpeciesId: string | null;
  followerShiny: boolean;
  badgeCount: number;
  caughtCount: number;
  totalPower: number;
  serverName: string;
  online: boolean;
  currentMapId: MapId | null;
  since: string;
}

export interface FriendRequestItem {
  quwanId: string;
  nickname: string;
  gender: 'M' | 'F';
  costumeId: string;
  badgeCount: number;
  createdAt: string;
}

export interface FriendsListResponse {
  ok: true;
  friends: FriendListItem[];
  incoming: FriendRequestItem[];
  outgoing: FriendRequestItem[];
}

export interface VisitFarmPlotPreview {
  plotId: number;
  cropId: string | null;
  mature: boolean;
}

export interface HomeVisitLogEntry {
  id: number;
  visitorQuwanId: string;
  visitorNickname: string;
  action: 'water_farm' | 'like_home';
  visitDate: string;
  createdAt: string;
}

export interface FriendVisitSnapshot {
  host: TrainerPublicCard;
  farmPlots: VisitFarmPlotPreview[];
  visitorLogs: HomeVisitLogEntry[];
  alreadyBlessedToday: boolean;
  blessRewardPearls: number;
}

export interface BlessFriendHomeResponse {
  ok: true;
  newlyBlessed: boolean;
  rewardPearls: number;
  log: HomeVisitLogEntry;
  updatedSlot: { slotIndex: 0 | 1 | 2; version: number; pearls: number; stamps: number } | null;
}

export type LeaderboardKind = 'power' | 'pokedex' | 'tower' | 'honor';

export const VALID_LEADERBOARD_KINDS: ReadonlySet<LeaderboardKind> = new Set<LeaderboardKind>([
  'power',
  'pokedex',
  'tower',
  'honor',
]);

export function isLeaderboardKind(raw: unknown): raw is LeaderboardKind {
  return typeof raw === 'string' && VALID_LEADERBOARD_KINDS.has(raw as LeaderboardKind);
}

export interface LeaderboardEntry {
  rank: number;
  quwanId: string;
  nickname: string;
  gender: 'M' | 'F';
  costumeId: string;
  starterId: string;
  score: number;
  badgeCount: number;
  caughtCount: number;
  totalPower: number;
  dreamTowerFloor: number;
  honorPoints: number;
  honorLevel: number;
  online: boolean;
}

export interface GlobalLeaderboardResponse {
  ok: true;
  kind: LeaderboardKind;
  updatedAt: string;
  entries: LeaderboardEntry[];
  myRank: LeaderboardEntry | null;
}

/**
 * Canonical outer `ORDER BY` keys for `GET /api/leaderboards?kind=pokedex`
 * after per-account best-slot deduplication in `AppDatabase.getGlobalLeaderboardSnapshot`.
 */
export const POKEDEX_LEADERBOARD_RANK_KEYS = [
  'caught_count DESC',
  'badge_count DESC',
  'user_id ASC',
] as const;

/**
 * Player-facing plain-language explanation of the exact tie-break order on the
 * global Pokedex leaderboard (`caught_count DESC, badge_count DESC, user_id ASC`).
 */
export const POKEDEX_LEADERBOARD_TIEBREAK_COPY =
  '同分规则：图鉴数相同时，徽章多的靠前；徽章也相同，较早注册的训练师靠前。';

// ==================== v0.4.6 Phase 3B: Authoritative Economy, Gacha & Pet Actions ====================

export interface AuthoritativeActionRequestBase {
  slotIndex: 0 | 1 | 2;
  expectedVersion?: number;
}

export interface AuthoritativeActionResponse<TResult = Record<string, unknown>> {
  ok: true;
  slotIndex: 0 | 1 | 2;
  version: number;
  updatedAt: string;
  save: SaveSlot;
  result: TResult;
  quotaState?: QuotaStateResponse;
  doubleGrowthActive?: boolean;
}

// ---- Group A: Shop, Costume & Stamp Lottery ----

export interface ShopBuyItemRequest extends AuthoritativeActionRequestBase {
  itemId: string;
  count?: number;
}

export interface ShopBuyItemResult {
  itemId: string;
  itemName: string;
  count: number;
  unitPrice: number;
  totalCost: number;
  remainingPearls: number;
  ownedCount: number;
}

export interface ShopBuyCostumeRequest extends AuthoritativeActionRequestBase {
  costumeId: string;
  currency?: 'pearls' | 'stamps';
}

export interface ShopBuyCostumeResult {
  costumeId: string;
  costumeName: string;
  cost: number;
  currency: 'pearls' | 'stamps';
  remainingPearls: number;
  remainingStamps: number;
}

export interface StampLotteryPrizeResult {
  itemId: string;
  count: number;
  label: string;
  rare?: boolean;
}

export interface ShopStampDrawRequest extends AuthoritativeActionRequestBase {
  action?: 'draw' | 'exchange';
  mode?: 'single' | 'five';
  offerId?: string;
}

export interface ShopStampDrawResult {
  action: 'draw' | 'exchange';
  mode?: 'single' | 'five';
  offerId?: string;
  kind?: 'item' | 'charm';
  targetId?: string;
  name?: string;
  count?: number;
  stampsSpent: number;
  remainingStamps: number;
  prize?: StampLotteryPrizeResult;
  prizes?: StampLotteryPrizeResult[];
}

// ---- Group B: Gacha & Activity RNG ----

export interface GachaSummonRollRequest extends AuthoritativeActionRequestBase {
  tier?: 'free' | 'pearl';
  action?: 'roll' | 'expand' | 'discover';
  useVoucher?: boolean;
}

export interface GachaSummonRollResult {
  mode: 'free' | 'pearl' | 'expand';
  offer: SummonOffer | null;
  pearlsSpent: number;
  speciesName?: string;
  level: number;
  exp: number;
  cap: number;
  leveledUp?: boolean;
}

export interface GachaSummonCatchRequest extends AuthoritativeActionRequestBase {
  ballId?: string;
  action?: 'catch' | 'contract' | 'abandon';
}

export interface GachaSummonCatchResult {
  caught: boolean;
  abandoned?: boolean;
  fled?: boolean;
  sprite?: SpriteInstance;
  destination?: 'party' | 'storage';
  speciesName: string;
  isShiny: boolean;
  ballUsed?: string;
  expGained?: number;
  circleLevel?: number;
  circleLeveledUp?: boolean;
}

export interface GachaHuntDrawRequest extends AuthoritativeActionRequestBase {
  kind: HuntKind;
  tier?: 1 | 2 | 3;
  action?: 'draw' | 'pickup';
  count?: number;
  depositToBox?: boolean;
  useVoucher?: boolean;
}

export interface GachaHuntDrawResult {
  action: 'draw' | 'pickup';
  kind: HuntKind;
  tier: 1 | 2 | 3;
  nextTier: 1 | 2 | 3;
  doubleGrowthApplied: boolean;
  costPearls: number;
  rolledCount: number;
  promoted: boolean;
  triggeredPity: boolean;
  rewardLabel: string;
  rewards: {
    expGained: number;
    evGained: number;
    items: Record<string, number>;
    charms: string[];
  };
  loots: HuntTempLoot[];
}

export interface GachaEggShopRequest extends AuthoritativeActionRequestBase {
  action: 'buy' | 'hatch';
  tier: 'silver' | 'gold';
}

export interface GachaEggShopResult {
  action: 'buy' | 'hatch';
  tier: 'silver' | 'gold';
  itemId: 'egg_silver' | 'egg_gold';
  costPearls?: number;
  remainingPearls?: number;
  eggCount: number;
  sprite?: SpriteInstance;
  destination?: 'party' | 'storage';
  speciesName?: string;
  isShiny?: boolean;
  crownGrade?: 1 | 2 | 3 | 4 | 5;
}

export interface GachaDragonOrbRequest extends AuthoritativeActionRequestBase {
  action?: 'collect' | 'summon';
}

export interface GachaDragonOrbResult {
  action: 'collect' | 'summon';
  hit?: boolean;
  guaranteed?: boolean;
  pearlsSpent?: number;
  consolationPearls?: number;
  bonusDonuts?: number;
  dragonOrbs: number;
  missCount?: number;
  claimedCount?: number;
  sprite?: SpriteInstance;
  destination?: 'party' | 'storage';
  speciesName?: string;
  isShiny?: boolean;
  crownGrade?: 1 | 2 | 3 | 4 | 5;
}

export interface GachaConstellationDrawRequest extends AuthoritativeActionRequestBase {
  action?: 'light' | 'advance';
  signIndex?: number;
  starIndex?: number;
  usePearls?: boolean;
  useVoucher?: boolean;
}

export interface GachaConstellationDrawResult {
  action: 'light' | 'advance';
  signIndex: number;
  signName: string;
  starIndex?: number;
  starLabel?: string;
  bonusCp: number;
  completedSign: boolean;
  signCompleteBonusCp: number;
  usedFree: boolean;
  pearlsSpent: number;
}

export interface GachaFlipCardRequest extends AuthoritativeActionRequestBase {
  cardIndex?: number;
  action?: 'flip' | 'reset';
  useVoucher?: boolean;
}

export interface GachaFlipCardResult {
  action: 'flip' | 'reset';
  cardIndex?: number;
  baseExp: number;
  expReward: number;
  doubleGrowthApplied: boolean;
  bonusItems: {
    donut_mid: number;
    donut_large: number;
  };
  boardReset: boolean;
  flippedCount: number;
}

// ---- Group C: Pet Upgrades & Evolution ----

export interface PetIvWashRequest extends AuthoritativeActionRequestBase {
  spriteUid: string;
  useVoucher?: boolean;
}

export interface PetIvWashResult {
  spriteUid: string;
  gains: Partial<Record<StatKey, number>>;
  newCrownGrade: 1 | 2 | 3 | 4 | 5;
  crownedUp: boolean;
  unlockedShiny: boolean;
  usedStone: boolean;
  pearlsSpent: number;
}

export interface PetNatureRollRequest extends AuthoritativeActionRequestBase {
  spriteUid: string;
  useVoucher?: boolean;
}

export interface PetNatureRollResult {
  spriteUid: string;
  oldNature: string;
  newNature: string;
  cost: number;
  remainingPearls: number;
}

export interface PetNatureUpgradeRequest extends AuthoritativeActionRequestBase {
  spriteUid: string;
}

export interface PetNatureUpgradeResult {
  spriteUid: string;
  oldNature: string;
  newNature: string;
  usedTonic: boolean;
  cost: number;
  remainingPearls: number;
}

export interface PetEvAllocateRequest extends AuthoritativeActionRequestBase {
  spriteUid: string;
  stat?: StatKey;
  amount?: number;
  reset?: boolean;
}

export interface PetEvAllocateResult {
  spriteUid: string;
  stat?: StatKey;
  reset?: boolean;
  allocated: number;
  refunded?: number;
  remainingEvPool: number;
  newStatEv?: number;
  totalEv: number;
}

export interface PetMegaEvolveRequest extends AuthoritativeActionRequestBase {
  spriteUid: string;
}

export interface PetMegaEvolveResult {
  spriteUid: string;
  fromSpeciesId: string;
  toSpeciesId: string;
  fromName: string;
  toName: string;
  upgradedToShiny: boolean;
  isShiny: boolean;
  newCrownGrade: 1 | 2 | 3 | 4 | 5;
  statDelta: Stats;
  newSkills: string[];
}
