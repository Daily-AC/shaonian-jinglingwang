import crypto from 'node:crypto';
import type { SpriteInstance } from '../../src/data/types.ts';
import type { PvpSavedRoster, PvpSlotSelection } from '../db.ts';
import type {
  PvpBotDifficulty,
  PvpClientWsMessage,
  PvpFairBuildEntry,
  PvpMatchEndReason,
  PvpMode,
  PvpRatingNote,
  PvpServerWsMessage,
  TownMirrorSparRewardInfo,
  TownMirrorSparRule,
} from '../../shared/protocol.ts';
import {
  PVP_BOT_DAILY_RATED_LIMIT,
  PVP_BOT_OFFER_DELAY_MS,
  PVP_BOT_RATING_CAP,
  PVP_RECONNECT_GRACE_MS,
  PVP_TURN_TIMEOUT_MS,
  parseSlotIndex,
  sanitizeNickname,
} from '../../shared/protocol.ts';
import {
  buildAiPublicView,
  choosePvpAiAction,
  selectBotDifficultyForRating,
} from './aiPolicy.ts';
import {
  DEFAULT_MAX_PVP_TURNS,
  type PvpBattleState,
  type PvpSide,
  buildBattleSnapshot,
  createSeededRng,
  createSideState,
  getOpponentSide,
  getSide,
  isActionRequired,
  isTurnReadyToResolve,
  pickDefaultAction,
  resolveBattleStep,
  validatePlayerAction,
} from './battleResolver.ts';
import {
  buildTownMirrorSparParty,
  convertPartyToFairBuilds,
  generateMirrorBotRoster,
} from './mirrorRoster.ts';
import {
  isPvpClientMessageType,
  parsePvpClientMessage,
  peekIsPvpRawMessage,
} from './protocol.ts';
import { validateFairBuilds, validateRoster, validateSubmissionPayload } from './roster.ts';
import {
  PVP_DEFAULT_RATING,
  PVP_DEFAULT_SEASON,
  getBeijingDayRangeIso,
  isBotUserId,
  type PvpStore,
} from './store.ts';

export const PVP_WAITING_ROOM_TTL_MS = 10 * 60_000;
export const PVP_DEFAULT_BOT_THINK_RANGE_MS: readonly [number, number] = [900, 2200];
export { PVP_BOT_OFFER_DELAY_MS };
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;

function resolveDefaultBotOfferDelayMs(): number {
  const raw = process.env.SNJLW_PVP_BOT_OFFER_DELAY_MS;
  if (raw) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 500 && parsed <= 300_000) {
      return parsed;
    }
  }
  return PVP_BOT_OFFER_DELAY_MS;
}

export interface PvpUserIdentity {
  userId: number;
  quwanId: string;
  displayName: string;
}

export interface PvpTransport {
  send(msg: PvpServerWsMessage): void;
}

export type PvpTimerHandle = unknown;

export interface PvpScheduler {
  now(): number;
  setTimeout(fn: () => void, delayMs: number): PvpTimerHandle;
  clearTimeout(handle: PvpTimerHandle): void;
}

export type PvpTelemetryEvent = 'pvp_queue' | 'pvp_match_end' | 'pvp_disconnect';

export interface PvpRoomManagerOptions {
  store?: PvpStore | null;
  season?: string;
  scheduler?: PvpScheduler;
  maxTurns?: number;
  turnTimeoutMs?: number;
  reconnectGraceMs?: number;
  waitingRoomTtlMs?: number;
  /** Delay before pushing the non-blocking mirror-AI soft offer while keeping player in human queue (default 40s). */
  botOfferDelayMs?: number;
  /** Human-like bot decision latency range `[minMs, maxMs]` (default `[900, 2200]`). */
  botThinkDelayRangeMs?: readonly [number, number];
  seedFactory?: (roomId: string, p1UserId: number, p2UserId: number) => number;
  idFactory?: () => string;
  codeFactory?: () => string;
  resolveUserSave?: (userId: number, slotIndex?: 0 | 1 | 2) => PvpSavedRoster | null;
  resolveConnectionSlot?: (connId: string) => 0 | 1 | 2 | undefined;
  resolveTownMirrorTarget?: (quwanId: string) => {
    userId: number;
    quwanId: string;
    nickname: string;
    allowTownMirror: boolean;
    party: SpriteInstance[];
  } | null;
  claimTownMirrorReward?: (params: {
    challengerUserId: number;
    targetUserId: number;
    matchId: string;
    rewardDate: string;
    challengerSlot: PvpSlotSelection | null;
  }) => TownMirrorSparRewardInfo;
  onTelemetry?: (
    event: PvpTelemetryEvent,
    userId: number,
    meta: Record<string, unknown>,
  ) => void;
}

interface ConnectionRecord {
  connId: string;
  userId: number;
  quwanId: string;
  displayName: string;
  transport: PvpTransport;
  mirrorSlots?: ReturnType<PvpStore['getMirrorSlots']>;
}

interface QueueEntry {
  userId: number;
  quwanId: string;
  nickname: string;
  mode: PvpMode;
  rating: number;
  party: SpriteInstance[];
  queuedAt: number;
  botOfferTimer?: PvpTimerHandle | null;
  botOfferSent?: boolean;
  botOfferDeclined?: boolean;
  isBot?: boolean;
  isTownMirror?: boolean;
  botSourceNickname?: string;
  botDifficulty?: PvpBotDifficulty;
}

interface WaitingRoomRecord {
  roomId: string;
  roomCode: string;
  mode: PvpMode;
  host: QueueEntry;
  createdAt: number;
  expiresAt: number;
  expiryTimer: PvpTimerHandle | null;
}

interface ActiveRoomRecord {
  state: PvpBattleState;
  rng: () => number;
  turnTimer: PvpTimerHandle | null;
  disconnectTimers: Record<PvpSide, PvpTimerHandle | null>;
  botSide: PvpSide | null;
  botDifficulty: PvpBotDifficulty | null;
  botSourceNickname?: string;
  botTimer: PvpTimerHandle | null;
  /** Independent RNG isolated from battle settlement RNG. */
  botRng: (() => number) | null;
  botConsecutiveSwitches: number;
  isTownMirror?: boolean;
  mirrorTargetUserId?: number;
  mirrorTargetQuwanId?: string;
  mirrorRule?: TownMirrorSparRule;
  challengerSlot?: PvpSlotSelection | null;
}

export function createSystemScheduler(): PvpScheduler {
  return {
    now: () => Date.now(),
    setTimeout: (fn, delayMs) => setTimeout(fn, delayMs),
    clearTimeout: (handle) => {
      if (handle !== null && handle !== undefined) {
        clearTimeout(handle as ReturnType<typeof setTimeout>);
      }
    },
  };
}

/**
 * Deterministic manual virtual clock & timer queue for instant simulations and unit tests.
 */
export interface VirtualScheduler extends PvpScheduler {
  advanceBy(ms: number): number;
  advanceToNextTimer(): number | null;
  pendingCount(): number;
}

export function createVirtualScheduler(initialNowMs = 1_765_000_000_000): VirtualScheduler {
  let currentMs = initialNowMs;
  let nextId = 1;
  const tasks = new Map<number, { id: number; at: number; fn: () => void }>();

  const runDue = (targetMs: number): number => {
    let executed = 0;
    while (true) {
      let earliest: { id: number; at: number; fn: () => void } | null = null;
      for (const task of tasks.values()) {
        if (task.at <= targetMs) {
          if (!earliest || task.at < earliest.at || (task.at === earliest.at && task.id < earliest.id)) {
            earliest = task;
          }
        }
      }
      if (!earliest) break;
      tasks.delete(earliest.id);
      currentMs = Math.max(currentMs, earliest.at);
      earliest.fn();
      executed += 1;
    }
    currentMs = Math.max(currentMs, targetMs);
    return executed;
  };

  return {
    now: () => currentMs,
    setTimeout: (fn, delayMs) => {
      const id = nextId++;
      tasks.set(id, { id, at: currentMs + Math.max(0, delayMs), fn });
      return id;
    },
    clearTimeout: (handle) => {
      if (typeof handle === 'number') {
        tasks.delete(handle);
      }
    },
    advanceBy: (ms) => runDue(currentMs + Math.max(0, ms)),
    advanceToNextTimer: () => {
      let earliest: { id: number; at: number; fn: () => void } | null = null;
      for (const task of tasks.values()) {
        if (!earliest || task.at < earliest.at || (task.at === earliest.at && task.id < earliest.id)) {
          earliest = task;
        }
      }
      if (!earliest) return null;
      runDue(earliest.at);
      return earliest.at;
    },
    pendingCount: () => tasks.size,
  };
}

function defaultGenerateCode(): string {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const idx = crypto.randomInt(0, ROOM_CODE_ALPHABET.length);
    out += ROOM_CODE_ALPHABET[idx] ?? 'A';
  }
  return out;
}

const rawSlotDecoder = new TextDecoder('utf-8', { fatal: false });

function extractRawSlotIndex(raw: string | Uint8Array | PvpClientWsMessage): 0 | 1 | 2 | undefined {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return undefined;
    }
  } else if (raw instanceof Uint8Array) {
    try {
      obj = JSON.parse(rawSlotDecoder.decode(raw));
    } catch {
      return undefined;
    }
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    return undefined;
  }
  const slot = parseSlotIndex((obj as Record<string, unknown>)['slotIndex']);
  return slot === null ? undefined : slot;
}

/**
 * In-memory authoritative PVP matchmaking, friend-code rooms, turn timer, and reconnect manager.
 */
export class PvpRoomManager {
  private readonly store: PvpStore | null;
  private readonly season: string;
  private readonly scheduler: PvpScheduler;
  private readonly maxTurns: number;
  private readonly turnTimeoutMs: number;
  private readonly reconnectGraceMs: number;
  private readonly waitingRoomTtlMs: number;
  private readonly botOfferDelayMs: number;
  private readonly botThinkDelayRangeMs: readonly [number, number];
  private readonly seedFactory: (roomId: string, p1UserId: number, p2UserId: number) => number;
  private readonly idFactory: () => string;
  private readonly codeFactory: () => string;
  private readonly resolveUserSave?: PvpRoomManagerOptions['resolveUserSave'];
  private readonly resolveConnectionSlot?: PvpRoomManagerOptions['resolveConnectionSlot'];
  private readonly resolveTownMirrorTarget?: PvpRoomManagerOptions['resolveTownMirrorTarget'];
  private readonly claimTownMirrorReward?: PvpRoomManagerOptions['claimTownMirrorReward'];
  private readonly onTelemetry?: PvpRoomManagerOptions['onTelemetry'];
  private nextBotUserId = -1;

  private readonly conns = new Map<string, ConnectionRecord>();
  private readonly userToConn = new Map<number, string>();

  private readonly queues: Record<PvpMode, QueueEntry[]> = {
    ranked_fair: [],
    casual_free: [],
  };
  private readonly userQueuedMode = new Map<number, PvpMode>();

  private readonly waitingRoomsById = new Map<string, WaitingRoomRecord>();
  private readonly waitingRoomIdByCode = new Map<string, string>();
  private readonly userWaitingRoom = new Map<number, string>();

  private readonly activeRooms = new Map<string, ActiveRoomRecord>();
  private readonly userActiveRoom = new Map<number, string>();

  constructor(options: PvpRoomManagerOptions = {}) {
    this.store = options.store ?? null;
    this.season = options.season ?? PVP_DEFAULT_SEASON;
    this.scheduler = options.scheduler ?? createSystemScheduler();
    this.maxTurns = options.maxTurns ?? DEFAULT_MAX_PVP_TURNS;
    this.turnTimeoutMs = options.turnTimeoutMs ?? PVP_TURN_TIMEOUT_MS;
    this.reconnectGraceMs = options.reconnectGraceMs ?? PVP_RECONNECT_GRACE_MS;
    this.waitingRoomTtlMs = options.waitingRoomTtlMs ?? PVP_WAITING_ROOM_TTL_MS;
    this.botOfferDelayMs = Math.max(
      0,
      Math.floor(options.botOfferDelayMs ?? resolveDefaultBotOfferDelayMs()),
    );
    const rawMin = Math.max(0, Math.floor(options.botThinkDelayRangeMs?.[0] ?? PVP_DEFAULT_BOT_THINK_RANGE_MS[0]));
    const rawMax = Math.max(rawMin, Math.floor(options.botThinkDelayRangeMs?.[1] ?? PVP_DEFAULT_BOT_THINK_RANGE_MS[1]));
    this.botThinkDelayRangeMs = [rawMin, rawMax];
    this.seedFactory =
      options.seedFactory ??
      (() => crypto.randomBytes(4).readUInt32LE(0));
    this.idFactory = options.idFactory ?? (() => `pvp_${crypto.randomUUID()}`);
    this.codeFactory = options.codeFactory ?? defaultGenerateCode;
    this.resolveUserSave = options.resolveUserSave;
    this.resolveConnectionSlot = options.resolveConnectionSlot;
    this.resolveTownMirrorTarget = options.resolveTownMirrorTarget;
    this.claimTownMirrorReward = options.claimTownMirrorReward;
    this.onTelemetry = options.onTelemetry;
  }

  getStats(): {
    activeRooms: number;
    waitingRooms: number;
    queuedRankedFair: number;
    queuedCasualFree: number;
  } {
    return {
      activeRooms: this.activeRooms.size,
      waitingRooms: this.waitingRoomsById.size,
      queuedRankedFair: this.queues.ranked_fair.length,
      queuedCasualFree: this.queues.casual_free.length,
    };
  }

  getActiveRoomIdForUser(userId: number): string | null {
    return this.userActiveRoom.get(userId) ?? null;
  }

  getSnapshotForUser(userId: number, roomId?: string): ReturnType<typeof buildBattleSnapshot> | null {
    const rid = roomId ?? this.userActiveRoom.get(userId);
    if (!rid) return null;
    const room = this.activeRooms.get(rid);
    if (!room) return null;
    const side = this.findSide(room.state, userId);
    if (!side) return null;
    return buildBattleSnapshot(room.state, side, this.scheduler.now());
  }

  /** Register or re-attach a user's WebSocket connection without aborting active PVP state. */
  registerConnection(
    connId: string,
    user: PvpUserIdentity,
    transport: PvpTransport,
  ): void {
    const prevConnId = this.userToConn.get(user.userId);
    if (prevConnId && prevConnId !== connId) {
      this.conns.delete(prevConnId);
    }

    const rec: ConnectionRecord = {
      connId,
      userId: user.userId,
      quwanId: user.quwanId,
      displayName: sanitizeNickname(user.displayName),
      transport,
      // Legacy clients have no selection version in their challenge. Capture
      // the slot lifetimes here, before any messages can wait in transit.
      mirrorSlots: this.resolveTownMirrorTarget && this.resolveUserSave
        ? this.store?.getMirrorSlots(user.userId)
        : undefined,
    };
    this.conns.set(connId, rec);
    this.userToConn.set(user.userId, connId);

    // If the user is returning inside the 30s reconnect grace window, mark connected immediately.
    const activeRid = this.userActiveRoom.get(user.userId);
    if (activeRid) {
      const room = this.activeRooms.get(activeRid);
      if (room && room.state.phase === 'active') {
        const side = this.findSide(room.state, user.userId);
        if (side) {
          const self = getSide(room.state, side);
          if (!self.connected) {
            this.markReconnected(room, side);
          }
        }
      }
    }
  }

  /**
   * Handle socket close for `connId`.
   * Stale sockets replaced by a newer session are ignored safely.
   */
  handleDisconnect(connId: string): void {
    const rec = this.conns.get(connId);
    if (!rec) return;
    this.conns.delete(connId);

    if (this.userToConn.get(rec.userId) !== connId) {
      return;
    }
    this.userToConn.delete(rec.userId);

    // Cancel matchmaking queue if queued
    this.removeFromQueue(rec.userId, 'cancelled', false);

    // Cancel waiting private room if host disconnected before anyone joined
    const waitingRid = this.userWaitingRoom.get(rec.userId);
    if (waitingRid) {
      this.cancelWaitingRoom(waitingRid);
    }

    // Start 30s reconnect grace period for active room
    const activeRid = this.userActiveRoom.get(rec.userId);
    if (!activeRid) return;
    const room = this.activeRooms.get(activeRid);
    if (!room || room.state.phase !== 'active') return;
    const side = this.findSide(room.state, rec.userId);
    if (!side) return;

    const self = getSide(room.state, side);
    if (!self.connected) return;

    const nowMs = this.scheduler.now();
    const deadline = nowMs + this.reconnectGraceMs;
    self.connected = false;
    self.disconnectedUntil = deadline;

    const oppSide = getOpponentSide(side);
    const opp = getSide(room.state, oppSide);
    this.sendToUser(opp.userId, {
      type: 'pvp_opponent_status',
      roomId: room.state.roomId,
      connected: false,
      reconnectDeadlineAt: deadline,
    });

    this.emitTelemetry('pvp_disconnect', rec.userId, {
      roomId: room.state.roomId,
      mode: room.state.mode,
      turn: room.state.turn,
      graceMs: this.reconnectGraceMs,
    });

    this.clearDisconnectTimer(room, side);
    room.disconnectTimers[side] = this.scheduler.setTimeout(() => {
      this.onDisconnectGraceExpired(room.state.roomId, side);
    }, this.reconnectGraceMs);
  }

  /**
   * Route an inbound raw or parsed message.
   * Returns `true` if handled as a PVP message, `false` if it belongs to another hub.
   */
  handleMessage(
    connId: string,
    raw: string | Uint8Array | PvpClientWsMessage,
  ): boolean {
    const conn = this.conns.get(connId);
    if (!conn) return false;

    const parsedMsg = parsePvpClientMessage(raw);
    if (!parsedMsg) {
      const isPvpLike =
        typeof raw === 'string' || raw instanceof Uint8Array
          ? peekIsPvpRawMessage(raw)
          : typeof raw === 'object' &&
            raw !== null &&
            isPvpClientMessageType((raw as Record<string, unknown>)['type']);
      if (isPvpLike) {
        this.sendToUser(conn.userId, {
          type: 'pvp_error',
          code: 'BAD_MESSAGE',
          message: '无效的对战指令格式',
        });
        return true;
      }
      return false;
    }

    let msg: PvpClientWsMessage = parsedMsg;
    if (
      msg.type === 'pvp_queue_join' ||
      msg.type === 'pvp_room_create' ||
      msg.type === 'pvp_room_join'
    ) {
      const slotIndex = msg.slotIndex ?? extractRawSlotIndex(raw);
      if (slotIndex !== undefined) {
        msg = { ...msg, slotIndex };
      }
    }

    switch (msg.type) {
      case 'pvp_queue_join':
        this.onQueueJoin(conn, msg);
        return true;
      case 'pvp_queue_leave':
        this.removeFromQueue(conn.userId, 'user', true);
        return true;
      case 'pvp_accept_bot_offer':
        this.onAcceptBotOffer(conn);
        return true;
      case 'pvp_decline_bot_offer':
        this.onDeclineBotOffer(conn);
        return true;
      case 'pvp_room_create':
        this.onRoomCreate(conn, msg);
        return true;
      case 'pvp_room_join':
        this.onRoomJoin(conn, msg);
        return true;
      case 'pvp_room_leave':
        this.onRoomLeave(conn, msg.roomId);
        return true;
      case 'pvp_action':
        this.onAction(conn, msg);
        return true;
      case 'pvp_reconnect':
        this.onReconnect(conn, msg);
        return true;
      case 'pvp_mirror_spar':
        this.onMirrorSpar(conn, msg);
        return true;
    }
  }

  /** Clear all timers and in-memory rooms (for clean shutdown/test teardown). */
  dispose(): void {
    for (const waiting of this.waitingRoomsById.values()) {
      if (waiting.expiryTimer !== null) {
        this.scheduler.clearTimeout(waiting.expiryTimer);
      }
    }
    this.waitingRoomsById.clear();
    this.waitingRoomIdByCode.clear();
    this.userWaitingRoom.clear();

    for (const room of this.activeRooms.values()) {
      this.clearRoomTimers(room);
    }
    this.activeRooms.clear();
    this.userActiveRoom.clear();

    for (const mode of ['ranked_fair', 'casual_free'] as const) {
      for (const entry of this.queues[mode]) {
        this.clearQueueOfferTimer(entry);
      }
      this.queues[mode].length = 0;
    }
    this.userQueuedMode.clear();
    this.conns.clear();
    this.userToConn.clear();
  }

  private lookupRating(userId: number, mode: PvpMode): number {
    if (!this.store) return PVP_DEFAULT_RATING;
    return this.store.getRating(userId, mode, this.season).rating;
  }

  private ensureNotBusy(conn: ConnectionRecord): boolean {
    const activeId = this.userActiveRoom.get(conn.userId);
    if (activeId) {
      const active = this.activeRooms.get(activeId);
      if (active && !this.canReceiveMirror(conn, active.challengerSlot)) {
        this.sendToUser(conn.userId, {
          type: 'pvp_error',
          code: 'OTHER_ROLE_IN_BATTLE',
          message: '另一个角色的切磋还没结束，请稍后再试。',
        });
        return false;
      }
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'ALREADY_IN_BATTLE',
        message: '你当前正在一场对战中，请先完成或重连该对战',
        roomId: activeId,
      });
      return false;
    }
    if (this.userWaitingRoom.has(conn.userId)) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'ALREADY_HOSTING_ROOM',
        message: '你已创建好友对战房间，请先取消后再操作',
        roomId: this.userWaitingRoom.get(conn.userId),
      });
      return false;
    }
    return true;
  }

  private resolveValidatedEntryRoster(
    conn: ConnectionRecord,
    mode: PvpMode,
    msg: {
      party?: SpriteInstance[];
      fairBuilds?: PvpFairBuildEntry[];
      nickname?: string;
      slotIndex?: 0 | 1 | 2;
    },
    roomIdForError?: string,
    savedRoster?: PvpSavedRoster | null,
  ): { ok: true; party: SpriteInstance[]; nickname: string } | { ok: false } {
    const readRoster = () => savedRoster === undefined
      ? this.resolveUserSave?.(conn.userId, msg.slotIndex)
      : savedRoster;
    if (mode === 'casual_free' && this.resolveUserSave) {
      const save = readRoster();
      if (!save || !Array.isArray(save.party) || save.party.length === 0) {
        this.sendToUser(conn.userId, {
          type: 'pvp_error',
          code: 'NO_SAVE_ROSTER',
          message: '请先创建角色并准备好出战精灵后再参加自由赛',
          ...(roomIdForError ? { roomId: roomIdForError } : {}),
        });
        return { ok: false };
      }

      const validation = validateRoster(save.party, 'casual_free');
      if (!validation.ok) {
        this.sendToUser(conn.userId, {
          type: 'pvp_error',
          code: 'INVALID_ROSTER',
          message: validation.errors[0]?.message ?? '出战队伍校验未通过',
          issues: validation.errors,
          ...(roomIdForError ? { roomId: roomIdForError } : {}),
        });
        return { ok: false };
      }

      // A failed pre-match save can leave the cloud roster one allocation behind.
      // The client snapshot can veto a stale match, never supply combat stats.
      const expected = msg.party;
      if (expected && (expected.length !== save.party.length || save.party.some((pet, i) => {
        const local = expected[i];
        return local?.uid !== pet.uid || (['hp', 'atk', 'def', 'spatk', 'spdef', 'spd'] as const)
          .some(stat => local?.evs?.[stat] !== pet.evs[stat]);
      }))) {
        this.sendToUser(conn.userId, {
          type: 'pvp_error',
          code: 'INVALID_ROSTER',
          message: '队伍或努力值还没同步好，请稍后再试。',
          ...(roomIdForError ? { roomId: roomIdForError } : {}),
        });
        return { ok: false };
      }
      return {
        ok: true,
        party: validation.normalizedParty,
        nickname: sanitizeNickname(save.playerName, conn.displayName),
      };
    }

    const validation = validateSubmissionPayload(mode, {
      party: msg.party,
      fairBuilds: msg.fairBuilds,
    });
    if (!validation.ok) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'INVALID_ROSTER',
        message: validation.errors[0]?.message ?? '出战队伍校验未通过',
        issues: validation.errors,
        ...(roomIdForError ? { roomId: roomIdForError } : {}),
      });
      return { ok: false };
    }

    const resolvedSave = readRoster();
    const nickname = resolvedSave?.playerName?.trim()
      ? sanitizeNickname(resolvedSave.playerName, conn.displayName)
      : msg.nickname
        ? sanitizeNickname(msg.nickname)
        : conn.displayName;

    return {
      ok: true,
      party: validation.normalizedParty,
      nickname,
    };
  }

  private onQueueJoin(
    conn: ConnectionRecord,
    msg: Extract<PvpClientWsMessage, { type: 'pvp_queue_join' }>,
  ): void {
    if (!this.ensureNotBusy(conn)) return;

    // If already queued, leave old queue entry cleanly first
    if (this.userQueuedMode.has(conn.userId)) {
      this.removeFromQueue(conn.userId, 'cancelled', false);
    }

    const resolved = this.resolveValidatedEntryRoster(conn, msg.mode, msg);
    if (!resolved.ok) return;

    const nowMs = this.scheduler.now();
    const entry: QueueEntry = {
      userId: conn.userId,
      quwanId: conn.quwanId,
      nickname: resolved.nickname,
      mode: msg.mode,
      rating: this.lookupRating(conn.userId, msg.mode),
      party: resolved.party,
      queuedAt: nowMs,
    };

    const queue = this.queues[msg.mode];
    this.emitTelemetry('pvp_queue', conn.userId, {
      action: 'join',
      mode: msg.mode,
      partySize: entry.party.length,
    });

    // Pair immediately with closest-rating opponent waiting in the same track
    if (queue.length > 0) {
      let bestIdx = 0;
      let bestDiff = Number.POSITIVE_INFINITY;
      for (let i = 0; i < queue.length; i++) {
        const candidate = queue[i];
        if (!candidate || candidate.userId === entry.userId) continue;
        const diff = Math.abs(candidate.rating - entry.rating);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      const opponent = queue[bestIdx];
      if (opponent && opponent.userId !== entry.userId) {
        queue.splice(bestIdx, 1);
        this.clearQueueOfferTimer(opponent);
        this.userQueuedMode.delete(opponent.userId);
        if (opponent.botOfferSent) {
          opponent.botOfferSent = false;
          this.sendToUser(opponent.userId, {
            type: 'pvp_bot_offer_revoked',
            reason: 'matched_human',
          });
        }
        this.startActiveRoom(msg.mode, opponent, entry, null);
        this.broadcastQueueStatus();
        return;
      }
    }

    queue.push(entry);
    this.userQueuedMode.set(conn.userId, msg.mode);
    const activeMatchCount = this.countActiveHumanMatches();
    this.sendToUser(conn.userId, {
      type: 'pvp_queued',
      mode: msg.mode,
      queueSize: queue.length,
      activeMatchCount,
      queuedAt: nowMs,
    });
    this.scheduleBotOfferTimer(entry);
    this.broadcastQueueStatus(msg.mode, conn.userId);
  }

  private removeFromQueue(
    userId: number,
    reason: 'user' | 'matched' | 'cancelled',
    notify: boolean,
  ): boolean {
    const mode = this.userQueuedMode.get(userId);
    if (!mode) return false;
    this.userQueuedMode.delete(userId);
    const queue = this.queues[mode];
    const idx = queue.findIndex((e) => e.userId === userId);
    let removed: QueueEntry | undefined;
    if (idx >= 0) {
      removed = queue.splice(idx, 1)[0];
      if (removed) {
        this.clearQueueOfferTimer(removed);
      }
    }
    if (notify) {
      this.sendToUser(userId, { type: 'pvp_queue_left', reason });
    }
    this.broadcastQueueStatus(mode);
    return true;
  }

  private countActiveHumanMatches(): number {
    let count = 0;
    for (const room of this.activeRooms.values()) {
      if (room.botSide === null) count += 1;
    }
    return count;
  }

  private broadcastQueueStatus(targetMode?: PvpMode, excludeUserId?: number): void {
    const activeMatchCount = this.countActiveHumanMatches();
    const modes: readonly PvpMode[] = targetMode ? [targetMode] : ['ranked_fair', 'casual_free'];
    for (const mode of modes) {
      const queue = this.queues[mode];
      if (queue.length === 0) continue;
      for (const entry of queue) {
        if (excludeUserId !== undefined && entry.userId === excludeUserId) continue;
        this.sendToUser(entry.userId, {
          type: 'pvp_queue_status',
          mode,
          queueSize: queue.length,
          activeMatchCount,
        });
      }
    }
  }

  private clearQueueOfferTimer(entry: QueueEntry): void {
    if (entry.botOfferTimer !== null && entry.botOfferTimer !== undefined) {
      this.scheduler.clearTimeout(entry.botOfferTimer);
      entry.botOfferTimer = null;
    }
  }

  private scheduleBotOfferTimer(entry: QueueEntry): void {
    this.clearQueueOfferTimer(entry);
    const expectedQueuedAt = entry.queuedAt;
    entry.botOfferTimer = this.scheduler.setTimeout(() => {
      this.onBotOfferReady(entry.userId, entry.mode, expectedQueuedAt);
    }, this.botOfferDelayMs);
  }

  private onBotOfferReady(userId: number, mode: PvpMode, expectedQueuedAt: number): void {
    if (this.userQueuedMode.get(userId) !== mode) return;
    const entry = this.queues[mode].find((e) => e.userId === userId);
    if (!entry || entry.queuedAt !== expectedQueuedAt) return;
    entry.botOfferTimer = null;
    if (entry.botOfferDeclined || entry.botOfferSent) return;

    const nowMs = this.scheduler.now();
    const waitedMs = Math.max(0, nowMs - entry.queuedAt);
    const dailyRatedRemaining = this.store
      ? this.store.getDailyBotRatedRemaining(userId, nowMs)
      : PVP_BOT_DAILY_RATED_LIMIT;
    const isAboveRatingCap = mode === 'ranked_fair' && entry.rating >= PVP_BOT_RATING_CAP;
    const ratedEligible =
      mode === 'ranked_fair' && !isAboveRatingCap && dailyRatedRemaining > 0;
    const difficulty = selectBotDifficultyForRating(entry.rating);

    let hintText: string;
    if (mode === 'casual_free') {
      hintText =
        '当前暂无空闲真人，可立即挑战【镜像AI】热身切磋（不计排位分），或继续等待真人';
    } else if (isAboveRatingCap) {
      hintText = `当前暂无空闲真人，可立即挑战【镜像AI】（已达 ${PVP_BOT_RATING_CAP} 冲榜线，仅作练习不计排位分），或继续等待真人`;
    } else if (dailyRatedRemaining <= 0) {
      hintText =
        '当前暂无空闲真人，可立即挑战【镜像AI】（今日 AI 计分场次已用完，本局仅作练习），或继续等待真人';
    } else {
      hintText = `当前暂无空闲真人，可立即挑战【镜像AI】（胜约折半加分 · 今日剩余 ${dailyRatedRemaining}/${PVP_BOT_DAILY_RATED_LIMIT} 次），或继续等待真人`;
    }

    // Keep player inside the real human queue! Offer is strictly non-blocking.
    entry.botOfferSent = true;
    this.sendToUser(userId, {
      type: 'pvp_bot_offer',
      mode,
      waitedMs,
      dailyRatedRemaining,
      dailyRatedLimit: PVP_BOT_DAILY_RATED_LIMIT,
      ratingCap: PVP_BOT_RATING_CAP,
      isAboveRatingCap,
      ratedEligible,
      difficulty,
      hintText,
    });
  }

  private allocateBotUserId(): number {
    const id = this.nextBotUserId;
    this.nextBotUserId = id <= -1_000_000_000 ? -1 : id - 1;
    return id;
  }

  private onDeclineBotOffer(conn: ConnectionRecord): void {
    const mode = this.userQueuedMode.get(conn.userId);
    if (!mode) return;
    const entry = this.queues[mode].find((e) => e.userId === conn.userId);
    if (!entry) return;
    entry.botOfferDeclined = true;
    entry.botOfferSent = false;
    this.clearQueueOfferTimer(entry);
    this.sendToUser(conn.userId, {
      type: 'pvp_bot_offer_revoked',
      reason: 'user_declined',
    });
  }

  private onAcceptBotOffer(conn: ConnectionRecord): void {
    if (!this.ensureNotBusy(conn)) return;
    const mode = this.userQueuedMode.get(conn.userId);
    if (!mode) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'BOT_OFFER_UNAVAILABLE',
        message: '当前不在匹配队列中，无法开启镜像 AI 对局',
      });
      return;
    }

    const queue = this.queues[mode];
    const idx = queue.findIndex((e) => e.userId === conn.userId);
    const entry = idx >= 0 ? queue[idx] : undefined;
    if (!entry || !entry.botOfferSent) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'BOT_OFFER_UNAVAILABLE',
        message: '暂未收到镜像 AI 邀请，请继续耐心等待真人匹配',
      });
      return;
    }

    queue.splice(idx, 1);
    this.clearQueueOfferTimer(entry);
    this.userQueuedMode.delete(conn.userId);
    entry.botOfferSent = false;

    const botUserId = this.allocateBotUserId();
    const roomId = this.idFactory();
    const baseSeed = this.seedFactory(roomId, entry.userId, botUserId);
    const rosterRng = createSeededRng((baseSeed ^ 0x517cc1b7) >>> 0);
    const mirror = generateMirrorBotRoster({
      mode: entry.mode,
      humanUserId: entry.userId,
      humanRating: entry.rating,
      humanParty: entry.party,
      store: this.store,
      rng: rosterRng,
    });

    const botEntry: QueueEntry = {
      userId: botUserId,
      quwanId: 'AI',
      nickname: mirror.nickname,
      mode: entry.mode,
      rating: entry.rating,
      party: mirror.party,
      queuedAt: this.scheduler.now(),
      isBot: true,
      botSourceNickname: mirror.botSourceNickname,
      botDifficulty: mirror.difficulty,
    };

    this.startActiveRoom(entry.mode, entry, botEntry, null, roomId, {
      botSide: 'p2',
      difficulty: mirror.difficulty,
      sourceNickname: mirror.botSourceNickname,
    });
    this.broadcastQueueStatus(mode);
  }

  private canReceiveMirror(conn: ConnectionRecord, slot?: PvpSlotSelection | null): boolean {
    if (!slot) return true;
    const active = this.resolveConnectionSlot?.(conn.connId);
    const atOpen = conn.mirrorSlots?.get(slot.slotIndex);
    return slot.userId === conn.userId && (active === undefined || active === slot.slotIndex) &&
      !!atOpen && slot.version > atOpen.retired;
  }

  private canStartMirror(
    conn: ConnectionRecord,
    msg: Extract<PvpClientWsMessage, { type: 'pvp_mirror_spar' }>,
    roster: PvpSavedRoster | null,
  ): boolean {
    if (!this.resolveUserSave) return !this.claimTownMirrorReward;
    const { slotIndex, selectedVersion } = msg;
    if (slotIndex === undefined) return false;
    const atOpen = conn.mirrorSlots?.get(slotIndex);
    const current = this.store?.getMirrorSlots(conn.userId).get(slotIndex);
    // Keep the existing no-save practice path. It never binds a reward.
    if (!roster) return !current && !atOpen && selectedVersion === undefined;
    const selected = roster.selectedSlot;
    if (!selected || selected.slotIndex !== slotIndex || !this.canReceiveMirror(conn, selected) ||
        !current || !atOpen || atOpen.retired !== current.retired) return false;

    // The trusted connection, the page and the roster read must all belong
    // to the same character. Ordinary saves can advance the version.
    const inRange = (version: number) => Number.isSafeInteger(version) &&
      version > current.retired && version <= current.version;
    if (!inRange(atOpen.version) || !inRange(selected.version) ||
        (selectedVersion !== undefined && !inRange(selectedVersion))) return false;

    // After a replacement even a fresh socket can belong to an old page.
    // Legacy clients always include their party. Require a match with a
    // server-owned pet, never just the reused slot or an unrelated preset.
    if (selectedVersion === undefined && current.retired > 0) {
      if (!Array.isArray(roster.party) ||
          !msg.party?.some(local => local?.uid && roster.party.some(pet => pet?.uid === local.uid))) return false;
    }
    return true;
  }

  private onMirrorSpar(
    conn: ConnectionRecord,
    msg: Extract<PvpClientWsMessage, { type: 'pvp_mirror_spar' }>,
  ): void {
    if (!this.ensureNotBusy(conn)) return;

    if (!this.resolveTownMirrorTarget) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'MIRROR_UNAVAILABLE',
        message: '城镇留影切磋暂未开放',
      });
      return;
    }

    const target = this.resolveTownMirrorTarget(msg.targetQuwanId);
    if (!target) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'TRAINER_NOT_FOUND',
        message: '未找到这位训练师的留影档案',
      });
      return;
    }

    if (target.userId === conn.userId) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'CANNOT_SPAR_SELF',
        message: '不能与自己的留影切磋哦～',
      });
      return;
    }

    if (!target.allowTownMirror) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'MIRROR_DISABLED',
        message: '这位训练师已关闭城镇留影巡游与切磋',
      });
      return;
    }

    const save = this.resolveUserSave?.(conn.userId, msg.slotIndex) ?? null;
    if (!this.canStartMirror(conn, msg, save)) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'MIRROR_ROLE_CHANGED',
        message: '出战角色已变更，请重新选择训练师。',
      });
      return;
    }
    const mode: PvpMode = msg.rule === 'fair_100' ? 'ranked_fair' : 'casual_free';
    let challengerParty: SpriteInstance[];
    let challengerNickname: string;
    if (msg.rule === 'fair_100' && !msg.fairBuilds?.length) {
      const sourceParty = Array.isArray(save?.party) && save.party.length ? save.party : msg.party ?? [];
      const check = validateFairBuilds(convertPartyToFairBuilds(sourceParty));
      if (!check.ok || check.normalizedParty.length === 0) {
        this.sendToUser(conn.userId, {
          type: 'pvp_error',
          code: 'NO_SAVE_ROSTER',
          message: '请先准备好至少 1 只随身精灵再来切磋哦～',
        });
        return;
      }
      challengerParty = check.normalizedParty;
      challengerNickname = save?.playerName?.trim()
        ? sanitizeNickname(save.playerName, conn.displayName)
        : msg.nickname
          ? sanitizeNickname(msg.nickname)
          : conn.displayName;
    } else {
      const resolved = this.resolveValidatedEntryRoster(conn, mode, msg, undefined, save);
      if (!resolved.ok) return;
      challengerParty = resolved.party;
      challengerNickname = resolved.nickname;
    }

    if (this.userQueuedMode.has(conn.userId)) {
      this.removeFromQueue(conn.userId, 'cancelled', true);
    }

    const nowMs = this.scheduler.now();
    const humanRating = this.lookupRating(conn.userId, mode);
    const botUserId = this.allocateBotUserId();
    const roomId = this.idFactory();
    const baseSeed = this.seedFactory(roomId, conn.userId, botUserId);
    const rosterRng = createSeededRng((baseSeed ^ 0x6b2f93d1) >>> 0);

    const mirrorRoster = buildTownMirrorSparParty({
      targetParty: target.party,
      targetNickname: target.nickname,
      rule: msg.rule,
      humanRating,
      rng: rosterRng,
    });
    if (mirrorRoster.party.length === 0) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'MIRROR_ROSTER_EMPTY',
        message: '对方留影暂时没有可出战的精灵阵容',
      });
      return;
    }

    const humanEntry: QueueEntry = {
      userId: conn.userId,
      quwanId: conn.quwanId,
      nickname: challengerNickname,
      mode,
      rating: humanRating,
      party: challengerParty,
      queuedAt: nowMs,
    };

    // HARD ISOLATION: virtual negative botUserId is used for p2; target.userId is NEVER placed in userActiveRoom
    const mirrorEntry: QueueEntry = {
      userId: botUserId,
      quwanId: target.quwanId,
      nickname: mirrorRoster.nickname,
      mode,
      rating: humanRating,
      party: mirrorRoster.party,
      queuedAt: nowMs,
      isBot: true,
      isTownMirror: true,
      botSourceNickname: target.nickname,
      botDifficulty: mirrorRoster.difficulty,
    };

    this.startActiveRoom(mode, humanEntry, mirrorEntry, null, roomId, {
      botSide: 'p2',
      difficulty: mirrorRoster.difficulty,
      sourceNickname: target.nickname,
      isTownMirror: true,
      mirrorTargetUserId: target.userId,
      mirrorTargetQuwanId: target.quwanId,
      mirrorRule: msg.rule,
      challengerSlot: save?.selectedSlot ?? null,
    });
  }

  private allocateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 24; attempt++) {
      const code = this.codeFactory().toUpperCase();
      if (code.length >= 4 && !this.waitingRoomIdByCode.has(code)) {
        return code;
      }
    }
    return `R${(this.scheduler.now() % 1_000_000).toString(36).toUpperCase().padStart(5, '0')}`;
  }

  private onRoomCreate(
    conn: ConnectionRecord,
    msg: Extract<PvpClientWsMessage, { type: 'pvp_room_create' }>,
  ): void {
    if (!this.ensureNotBusy(conn)) return;
    if (this.userQueuedMode.has(conn.userId)) {
      this.removeFromQueue(conn.userId, 'cancelled', true);
    }

    const resolved = this.resolveValidatedEntryRoster(conn, msg.mode, msg);
    if (!resolved.ok) return;

    const nowMs = this.scheduler.now();
    const roomId = this.idFactory();
    const roomCode = this.allocateUniqueRoomCode();
    const expiresAt = nowMs + this.waitingRoomTtlMs;

    const host: QueueEntry = {
      userId: conn.userId,
      quwanId: conn.quwanId,
      nickname: resolved.nickname,
      mode: msg.mode,
      rating: this.lookupRating(conn.userId, msg.mode),
      party: resolved.party,
      queuedAt: nowMs,
    };

    const waiting: WaitingRoomRecord = {
      roomId,
      roomCode,
      mode: msg.mode,
      host,
      createdAt: nowMs,
      expiresAt,
      expiryTimer: null,
    };
    waiting.expiryTimer = this.scheduler.setTimeout(() => {
      if (this.waitingRoomsById.has(roomId)) {
        this.cancelWaitingRoom(roomId);
        this.sendToUser(host.userId, {
          type: 'pvp_error',
          code: 'ROOM_EXPIRED',
          message: '好友房间已超时关闭，请重新创建',
          roomId,
        });
      }
    }, this.waitingRoomTtlMs);

    this.waitingRoomsById.set(roomId, waiting);
    this.waitingRoomIdByCode.set(roomCode, roomId);
    this.userWaitingRoom.set(conn.userId, roomId);

    this.sendToUser(conn.userId, {
      type: 'pvp_room_created',
      roomId,
      roomCode,
      mode: msg.mode,
      expiresAt,
    });
  }

  private onRoomJoin(
    conn: ConnectionRecord,
    msg: Extract<PvpClientWsMessage, { type: 'pvp_room_join' }>,
  ): void {
    if (!this.ensureNotBusy(conn)) return;

    const roomId = this.waitingRoomIdByCode.get(msg.roomCode);
    const waiting = roomId ? this.waitingRoomsById.get(roomId) : undefined;
    if (!waiting) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'ROOM_NOT_FOUND',
        message: '未找到该房间号，请确认后重试',
      });
      return;
    }

    if (waiting.host.userId === conn.userId) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'CANNOT_JOIN_OWN_ROOM',
        message: '不能加入自己创建的对战房间',
        roomId: waiting.roomId,
      });
      return;
    }

    const resolved = this.resolveValidatedEntryRoster(conn, waiting.mode, msg, waiting.roomId);
    if (!resolved.ok) return;

    if (this.userQueuedMode.has(conn.userId)) {
      this.removeFromQueue(conn.userId, 'cancelled', true);
    }

    const guest: QueueEntry = {
      userId: conn.userId,
      quwanId: conn.quwanId,
      nickname: resolved.nickname,
      mode: waiting.mode,
      rating: this.lookupRating(conn.userId, waiting.mode),
      party: resolved.party,
      queuedAt: this.scheduler.now(),
    };

    const code = waiting.roomCode;
    const host = waiting.host;
    const mode = waiting.mode;
    const rid = waiting.roomId;
    this.cancelWaitingRoom(rid);

    this.startActiveRoom(mode, host, guest, code, rid);
    this.broadcastQueueStatus();
  }

  private cancelWaitingRoom(roomId: string): boolean {
    const waiting = this.waitingRoomsById.get(roomId);
    if (!waiting) return false;
    if (waiting.expiryTimer !== null) {
      this.scheduler.clearTimeout(waiting.expiryTimer);
      waiting.expiryTimer = null;
    }
    this.waitingRoomsById.delete(roomId);
    this.waitingRoomIdByCode.delete(waiting.roomCode);
    if (this.userWaitingRoom.get(waiting.host.userId) === roomId) {
      this.userWaitingRoom.delete(waiting.host.userId);
    }
    return true;
  }

  private onRoomLeave(conn: ConnectionRecord, roomId: string): void {
    const waiting = this.waitingRoomsById.get(roomId);
    if (waiting && waiting.host.userId === conn.userId) {
      this.cancelWaitingRoom(roomId);
      this.sendToUser(conn.userId, { type: 'pvp_queue_left', reason: 'user' });
      return;
    }

    const room = this.activeRooms.get(roomId);
    if (!room || room.state.phase !== 'active') return;
    const side = this.findSide(room.state, conn.userId);
    if (!side || !this.canReceiveMirror(conn, room.challengerSlot)) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'NOT_IN_ROOM',
        message: '你不在该对战房间内',
        roomId,
      });
      return;
    }

    const self = getSide(room.state, side);
    self.pendingAction = { action: 'forfeit', index: 0 };
    this.resolveAndBroadcastTurn(room);
  }

  private startActiveRoom(
    mode: PvpMode,
    p1Entry: QueueEntry,
    p2Entry: QueueEntry,
    roomCode: string | null,
    presetRoomId?: string,
    botConfig?: {
      botSide: PvpSide;
      difficulty: PvpBotDifficulty;
      sourceNickname?: string;
      isTownMirror?: boolean;
      mirrorTargetUserId?: number;
      mirrorTargetQuwanId?: string;
      mirrorRule?: TownMirrorSparRule;
      challengerSlot?: PvpSlotSelection | null;
    },
  ): void {
    const nowMs = this.scheduler.now();
    const roomId = presetRoomId ?? this.idFactory();
    const seed = this.seedFactory(roomId, p1Entry.userId, p2Entry.userId);

    const state: PvpBattleState = {
      roomId,
      roomCode,
      mode,
      season: this.season,
      phase: 'active',
      turn: 1,
      maxTurns: this.maxTurns,
      weather: 'clear',
      tieToggle: false,
      startedAt: nowMs,
      turnDeadlineAt: nowMs + this.turnTimeoutMs,
      p1: createSideState({
        side: 'p1',
        userId: p1Entry.userId,
        quwanId: p1Entry.quwanId,
        nickname: p1Entry.nickname,
        rating: p1Entry.rating,
        party: p1Entry.party,
        isBot: p1Entry.isBot,
        isTownMirror: p1Entry.isTownMirror,
        botSourceNickname: p1Entry.botSourceNickname,
        botDifficulty: p1Entry.botDifficulty,
      }),
      p2: createSideState({
        side: 'p2',
        userId: p2Entry.userId,
        quwanId: p2Entry.quwanId,
        nickname: p2Entry.nickname,
        rating: p2Entry.rating,
        party: p2Entry.party,
        isBot: p2Entry.isBot,
        isTownMirror: p2Entry.isTownMirror,
        botSourceNickname: p2Entry.botSourceNickname,
        botDifficulty: p2Entry.botDifficulty,
      }),
      winnerUserId: null,
      endReason: null,
      ...(botConfig?.isTownMirror ? { isTownMirror: true } : {}),
      ...(botConfig?.mirrorTargetQuwanId
        ? { mirrorTargetQuwanId: botConfig.mirrorTargetQuwanId }
        : {}),
      ...(botConfig?.mirrorRule ? { mirrorRule: botConfig.mirrorRule } : {}),
    };

    const room: ActiveRoomRecord = {
      state,
      rng: createSeededRng(seed),
      turnTimer: null,
      disconnectTimers: { p1: null, p2: null },
      botSide: botConfig?.botSide ?? null,
      botDifficulty: botConfig?.difficulty ?? null,
      ...(botConfig?.sourceNickname ? { botSourceNickname: botConfig.sourceNickname } : {}),
      botTimer: null,
      // Physically separate AI decision RNG from battle settlement RNG
      botRng: botConfig ? createSeededRng((seed ^ 0x9e3779b9) >>> 0) : null,
      botConsecutiveSwitches: 0,
      ...(botConfig?.isTownMirror ? { isTownMirror: true } : {}),
      ...(botConfig?.mirrorTargetUserId !== undefined
        ? { mirrorTargetUserId: botConfig.mirrorTargetUserId }
        : {}),
      ...(botConfig?.mirrorTargetQuwanId
        ? { mirrorTargetQuwanId: botConfig.mirrorTargetQuwanId }
        : {}),
      ...(botConfig?.mirrorRule ? { mirrorRule: botConfig.mirrorRule } : {}),
      challengerSlot: botConfig?.challengerSlot,
    };

    this.activeRooms.set(roomId, room);
    // HARD ISOLATION INVARIANT: never register virtual negative bot IDs in `userActiveRoom`
    if (!isBotUserId(p1Entry.userId)) {
      this.userActiveRoom.set(p1Entry.userId, roomId);
    }
    if (!isBotUserId(p2Entry.userId)) {
      this.userActiveRoom.set(p2Entry.userId, roomId);
    }

    this.sendToUser(state.p1.userId, {
      type: 'pvp_match_found',
      roomId,
      mode,
      snapshot: buildBattleSnapshot(state, 'p1', nowMs),
    });
    this.sendToUser(state.p2.userId, {
      type: 'pvp_match_found',
      roomId,
      mode,
      snapshot: buildBattleSnapshot(state, 'p2', nowMs),
    });

    this.scheduleTurnTimer(room);
    if (room.botSide !== null) {
      this.scheduleBotAction(room);
    }
  }

  private onAction(
    conn: ConnectionRecord,
    msg: Extract<PvpClientWsMessage, { type: 'pvp_action' }>,
  ): void {
    const room = this.activeRooms.get(msg.roomId);
    if (!room) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'ROOM_NOT_FOUND',
        message: '对战房间不存在或已结束',
        roomId: msg.roomId,
      });
      return;
    }

    const side = this.findSide(room.state, conn.userId);
    if (!side || !this.canReceiveMirror(conn, room.challengerSlot)) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'UNAUTHORIZED_ACTOR',
        message: '你不是该场对战的参赛训练师',
        roomId: msg.roomId,
      });
      return;
    }

    const check = validatePlayerAction(room.state, side, msg.turn, msg.action, msg.index);
    if (!check.ok) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: check.code,
        message: check.message,
        roomId: msg.roomId,
      });
      return;
    }

    const self = getSide(room.state, side);
    self.pendingAction = { action: msg.action, index: msg.index };

    this.sendToUser(conn.userId, {
      type: 'pvp_action_ack',
      roomId: msg.roomId,
      turn: msg.turn,
      action: msg.action,
      index: msg.index,
    });

    // Forfeit ends immediately without waiting for the opponent's action
    if (msg.action === 'forfeit' || isTurnReadyToResolve(room.state)) {
      this.resolveAndBroadcastTurn(room);
    }
  }

  private onReconnect(conn: ConnectionRecord, msg: Extract<PvpClientWsMessage, { type: 'pvp_reconnect' }>): void {
    const rid = msg.roomId ?? this.userActiveRoom.get(conn.userId);
    if (!rid) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'NO_ACTIVE_ROOM',
        message: '当前没有可重连的对战房间',
      });
      return;
    }

    const room = this.activeRooms.get(rid);
    if (!room || room.state.phase !== 'active') {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'ROOM_NOT_FOUND',
        message: '该对战已结束或不存在',
        roomId: rid,
      });
      return;
    }

    const side = this.findSide(room.state, conn.userId);
    const slot = room.challengerSlot;
    // Standalone PvP connections may not have sent world presence.
    const atOpen = slot && conn.mirrorSlots?.get(slot.slotIndex);
    const wrongRole = slot && (
      (msg.slotIndex !== undefined && msg.slotIndex !== slot.slotIndex) ||
      (msg.selectedVersion !== undefined && (!atOpen ||
        msg.selectedVersion <= atOpen.retired || msg.selectedVersion > atOpen.version))
    );
    if (!side || wrongRole || !this.canReceiveMirror(conn, slot)) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'UNAUTHORIZED_ACTOR',
        message: '你不是该场对战的参赛训练师',
        roomId: rid,
      });
      return;
    }

    const self = getSide(room.state, side);
    if (!self.connected) {
      this.markReconnected(room, side);
    }

    this.sendToUser(conn.userId, {
      type: 'pvp_snapshot',
      snapshot: buildBattleSnapshot(room.state, side, this.scheduler.now()),
    });
  }

  private markReconnected(room: ActiveRoomRecord, side: PvpSide): void {
    const self = getSide(room.state, side);
    self.connected = true;
    self.disconnectedUntil = null;
    this.clearDisconnectTimer(room, side);

    const opp = getSide(room.state, getOpponentSide(side));
    this.sendToUser(opp.userId, {
      type: 'pvp_opponent_status',
      roomId: room.state.roomId,
      connected: true,
      reconnectDeadlineAt: null,
    });
  }

  private scheduleTurnTimer(room: ActiveRoomRecord): void {
    this.clearTurnTimer(room);
    if (room.state.phase !== 'active') return;
    const expectedTurn = room.state.turn;
    const nowMs = this.scheduler.now();
    room.state.turnDeadlineAt = nowMs + this.turnTimeoutMs;

    room.turnTimer = this.scheduler.setTimeout(() => {
      this.onTurnTimeout(room.state.roomId, expectedTurn);
    }, this.turnTimeoutMs);
  }

  private onTurnTimeout(roomId: string, expectedTurn: number): void {
    const room = this.activeRooms.get(roomId);
    if (!room || room.state.phase !== 'active' || room.state.turn !== expectedTurn) {
      return;
    }
    room.turnTimer = null;

    if (isActionRequired(room.state, 'p1') && room.state.p1.pendingAction === null) {
      room.state.p1.pendingAction = pickDefaultAction(room.state, 'p1');
    }
    if (isActionRequired(room.state, 'p2') && room.state.p2.pendingAction === null) {
      room.state.p2.pendingAction = pickDefaultAction(room.state, 'p2');
    }

    this.resolveAndBroadcastTurn(room);
  }

  private onDisconnectGraceExpired(roomId: string, disconnectedSide: PvpSide): void {
    const room = this.activeRooms.get(roomId);
    if (!room || room.state.phase !== 'active') return;
    room.disconnectTimers[disconnectedSide] = null;

    const self = getSide(room.state, disconnectedSide);
    if (self.connected) return;

    const oppSide = getOpponentSide(disconnectedSide);
    const opp = getSide(room.state, oppSide);

    const bothExpired =
      !opp.connected &&
      opp.disconnectedUntil !== null &&
      opp.disconnectedUntil <= this.scheduler.now();

    room.state.phase = 'ended';
    room.state.winnerUserId = bothExpired ? null : opp.userId;
    room.state.endReason = bothExpired ? 'draw' : 'disconnect_timeout';

    this.finalizeMatch(room, room.state.endReason);
  }

  private scheduleBotAction(room: ActiveRoomRecord): void {
    this.clearBotTimer(room);
    if (room.state.phase !== 'active' || !room.botSide || !room.botDifficulty) return;
    if (!isActionRequired(room.state, room.botSide)) return;
    const bot = getSide(room.state, room.botSide);
    if (bot.pendingAction !== null) return;

    const expectedTurn = room.state.turn;
    const [minDelay, maxDelay] = this.botThinkDelayRangeMs;
    const span = Math.max(0, maxDelay - minDelay);
    const delayMs =
      minDelay + (span > 0 && room.botRng ? Math.floor(room.botRng() * (span + 1)) : 0);

    room.botTimer = this.scheduler.setTimeout(() => {
      this.onBotThinkComplete(room.state.roomId, expectedTurn);
    }, delayMs);
  }

  private onBotThinkComplete(roomId: string, expectedTurn: number): void {
    const room = this.activeRooms.get(roomId);
    if (
      !room ||
      room.state.phase !== 'active' ||
      room.state.turn !== expectedTurn ||
      !room.botSide ||
      !room.botDifficulty
    ) {
      return;
    }
    room.botTimer = null;

    if (!isActionRequired(room.state, room.botSide)) return;
    const bot = getSide(room.state, room.botSide);
    if (bot.pendingAction !== null) return;

    // Build strictly sanitized public view (zero access to human pendingAction or battle RNG)
    const publicView = buildAiPublicView(room.state, room.botSide, {
      consecutiveSwitches: room.botConsecutiveSwitches,
    });
    let chosen = choosePvpAiAction(publicView, room.botDifficulty, room.botRng ?? Math.random);

    const check = validatePlayerAction(
      room.state,
      room.botSide,
      room.state.turn,
      chosen.action,
      chosen.index,
    );
    if (!check.ok) {
      chosen = pickDefaultAction(room.state, room.botSide);
    }

    if (!bot.mustSwitch && chosen.action === 'switch') {
      room.botConsecutiveSwitches += 1;
    } else {
      room.botConsecutiveSwitches = 0;
    }

    bot.pendingAction = chosen;

    if (chosen.action === 'forfeit' || isTurnReadyToResolve(room.state)) {
      this.resolveAndBroadcastTurn(room);
    }
  }

  private resolveAndBroadcastTurn(room: ActiveRoomRecord): void {
    this.clearTurnTimer(room);
    this.clearBotTimer(room);
    const result = resolveBattleStep(room.state, room.rng);
    const nowMs = this.scheduler.now();

    if (!result.ended) {
      this.scheduleTurnTimer(room);
    }

    const snapP1 = buildBattleSnapshot(room.state, 'p1', nowMs);
    const snapP2 = buildBattleSnapshot(room.state, 'p2', nowMs);

    this.sendToUser(room.state.p1.userId, {
      type: 'pvp_turn_resolved',
      roomId: room.state.roomId,
      turn: result.turn,
      order: result.order,
      wasSpeedTie: result.wasSpeedTie,
      events: result.events,
      snapshot: snapP1,
    }, room.challengerSlot);
    this.sendToUser(room.state.p2.userId, {
      type: 'pvp_turn_resolved',
      roomId: room.state.roomId,
      turn: result.turn,
      order: result.order,
      wasSpeedTie: result.wasSpeedTie,
      events: result.events,
      snapshot: snapP2,
    });

    if (result.ended) {
      this.finalizeMatch(room, result.endReason ?? 'ko');
    } else if (room.botSide !== null) {
      this.scheduleBotAction(room);
    }
  }

  private finalizeMatch(room: ActiveRoomRecord, reason: PvpMatchEndReason): void {
    this.clearRoomTimers(room);
    const state = room.state;
    const nowMs = this.scheduler.now();
    const durationMs = Math.max(0, nowMs - state.startedAt);
    const isBotMatch = room.botSide !== null;
    const isTownMirror = Boolean(room.isTownMirror);
    const isFriendRoom = state.roomCode !== null;
    const botSideState = room.botSide ? getSide(state, room.botSide) : null;

    let p1Before = state.p1.rating;
    let p1After = state.p1.rating;
    let p1Delta = 0;
    let p2Before = state.p2.rating;
    let p2After = state.p2.rating;
    let p2Delta = 0;
    let ratingNote: PvpRatingNote | undefined = isTownMirror
      ? 'town_mirror'
      : isFriendRoom
        ? 'friend_room'
        : state.mode === 'casual_free'
          ? 'casual_free'
          : undefined;
    let dailyBotRatedUsed: number | undefined;
    let townMirrorReward: TownMirrorSparRewardInfo | undefined;

    if (this.store) {
      const saved = this.store.recordMatchAndUpdateRatings({
        id: state.roomId,
        mode: state.mode,
        season: state.season,
        p1UserId: state.p1.userId,
        p2UserId: state.p2.userId,
        winnerUserId: state.winnerUserId,
        turns: state.turn,
        durationMs,
        createdAt: new Date(nowMs).toISOString(),
        ...(isBotMatch ? { isBot: true } : {}),
        ...(isTownMirror ? { isTownMirror: true } : {}),
        ...(isFriendRoom ? { isFriendRoom: true } : {}),
        ...(botSideState ? { botNickname: botSideState.nickname, botRating: botSideState.rating } : {}),
      });
      p1Before = saved.p1Before;
      p1After = saved.p1After;
      p1Delta = saved.p1Delta;
      p2Before = saved.p2Before;
      p2After = saved.p2After;
      p2Delta = saved.p2Delta;
      if (saved.ratingNote) ratingNote = saved.ratingNote;
      if (saved.dailyBotRatedUsed !== undefined) dailyBotRatedUsed = saved.dailyBotRatedUsed;
      state.p1.rating = p1After;
      state.p2.rating = p2After;
    }

    // Light encouragement reward ONLY for genuinely completed town-mirror spars
    // (ko / draw with >= 1 turn while the challenger is still connected — never on
    // forfeit, cancel, disconnect_timeout, or background auto-timeout after disconnect).
    const isCompletedTownMirrorMatch =
      (reason === 'ko' || reason === 'draw') &&
      state.turn >= 1 &&
      state.p1.connected;
    if (
      isTownMirror &&
      room.mirrorTargetUserId !== undefined &&
      this.claimTownMirrorReward &&
      isCompletedTownMirrorMatch
    ) {
      try {
        const rewardDate = getBeijingDayRangeIso(nowMs).dayKey;
        townMirrorReward = this.claimTownMirrorReward({
          challengerUserId: state.p1.userId,
          targetUserId: room.mirrorTargetUserId,
          matchId: state.roomId,
          rewardDate,
          challengerSlot: room.challengerSlot ?? null,
        });
      } catch {
        // Never fail match finalization if reward credit hits a transient error
      }
    }

    const snapP1 = buildBattleSnapshot(state, 'p1', nowMs);
    const snapP2 = buildBattleSnapshot(state, 'p2', nowMs);

    this.activeRooms.delete(state.roomId);
    if (this.userActiveRoom.get(state.p1.userId) === state.roomId) {
      this.userActiveRoom.delete(state.p1.userId);
    }
    if (this.userActiveRoom.get(state.p2.userId) === state.roomId) {
      this.userActiveRoom.delete(state.p2.userId);
    }

    const extraEndFields = {
      ...(ratingNote ? { ratingNote } : {}),
      ...(isBotMatch ? { isBotMatch: true } : {}),
      ...(isTownMirror ? { isTownMirror: true } : {}),
      ...(room.mirrorTargetQuwanId ? { mirrorTargetQuwanId: room.mirrorTargetQuwanId } : {}),
      ...(room.mirrorRule ? { mirrorRule: room.mirrorRule } : {}),
      ...(townMirrorReward ? { townMirrorReward } : {}),
      ...(room.botSourceNickname ? { botSourceNickname: room.botSourceNickname } : {}),
      ...(room.botDifficulty ? { botDifficulty: room.botDifficulty } : {}),
      ...(isFriendRoom ? { isFriendRoom: true } : {}),
      ...(dailyBotRatedUsed !== undefined
        ? { dailyBotRatedUsed, dailyBotRatedLimit: PVP_BOT_DAILY_RATED_LIMIT }
        : {}),
    };

    this.sendToUser(state.p1.userId, {
      type: 'pvp_match_end',
      roomId: state.roomId,
      mode: state.mode,
      season: state.season,
      winnerUserId: state.winnerUserId,
      reason,
      turns: state.turn,
      durationMs,
      ratingBefore: p1Before,
      ratingAfter: p1After,
      ratingDelta: p1Delta,
      ...extraEndFields,
      snapshot: snapP1,
    }, room.challengerSlot);
    this.sendToUser(state.p2.userId, {
      type: 'pvp_match_end',
      roomId: state.roomId,
      mode: state.mode,
      season: state.season,
      winnerUserId: state.winnerUserId,
      reason,
      turns: state.turn,
      durationMs,
      ratingBefore: p2Before,
      ratingAfter: p2After,
      ratingDelta: p2Delta,
      ...extraEndFields,
      snapshot: snapP2,
    });

    if (!isBotMatch) {
      this.broadcastQueueStatus();
    }

    const telemetryUserId =
      state.winnerUserId !== null && !isBotUserId(state.winnerUserId)
        ? state.winnerUserId
        : state.p1.userId;
    this.emitTelemetry('pvp_match_end', telemetryUserId, {
      roomId: state.roomId,
      mode: state.mode,
      season: state.season,
      reason,
      turns: state.turn,
      durationMs,
      winnerUserId: state.winnerUserId,
      ...(isBotMatch ? { isBotMatch: true, botDifficulty: room.botDifficulty } : {}),
      ...(isFriendRoom ? { isFriendRoom: true } : {}),
    });
  }

  private findSide(state: PvpBattleState, userId: number): PvpSide | null {
    if (state.p1.userId === userId) return 'p1';
    if (state.p2.userId === userId) return 'p2';
    return null;
  }

  private clearTurnTimer(room: ActiveRoomRecord): void {
    if (room.turnTimer !== null) {
      this.scheduler.clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
  }

  private clearBotTimer(room: ActiveRoomRecord): void {
    if (room.botTimer !== null) {
      this.scheduler.clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  private clearDisconnectTimer(room: ActiveRoomRecord, side: PvpSide): void {
    const h = room.disconnectTimers[side];
    if (h !== null) {
      this.scheduler.clearTimeout(h);
      room.disconnectTimers[side] = null;
    }
  }

  private clearRoomTimers(room: ActiveRoomRecord): void {
    this.clearTurnTimer(room);
    this.clearBotTimer(room);
    this.clearDisconnectTimer(room, 'p1');
    this.clearDisconnectTimer(room, 'p2');
  }

  private sendToUser(userId: number, msg: PvpServerWsMessage, mirrorSlot?: PvpSlotSelection | null): void {
    const connId = this.userToConn.get(userId);
    if (!connId) return;
    const conn = this.conns.get(connId);
    if (!conn || !this.canReceiveMirror(conn, mirrorSlot)) return;
    try {
      conn.transport.send(msg);
    } catch {
      // Transport close handler cleans up dead sockets.
    }
  }

  private emitTelemetry(
    event: PvpTelemetryEvent,
    userId: number,
    meta: Record<string, unknown>,
  ): void {
    if (!this.onTelemetry) return;
    try {
      this.onTelemetry(event, userId, meta);
    } catch {
      // Telemetry failures never interrupt live PVP rooms.
    }
  }
}
