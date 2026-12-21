import crypto from 'node:crypto';
import type { SaveSlot, SpriteInstance } from '../../src/data/types.ts';
import type {
  PvpClientWsMessage,
  PvpFairBuildEntry,
  PvpMatchEndReason,
  PvpMode,
  PvpServerWsMessage,
} from '../../shared/protocol.ts';
import {
  PVP_RECONNECT_GRACE_MS,
  PVP_TURN_TIMEOUT_MS,
  parseSlotIndex,
  sanitizeNickname,
} from '../../shared/protocol.ts';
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
  isPvpClientMessageType,
  parsePvpClientMessage,
  peekIsPvpRawMessage,
} from './protocol.ts';
import { validateRoster, validateSubmissionPayload } from './roster.ts';
import {
  PVP_DEFAULT_RATING,
  PVP_DEFAULT_SEASON,
  type PvpStore,
} from './store.ts';

export const PVP_WAITING_ROOM_TTL_MS = 10 * 60_000;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;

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
  seedFactory?: (roomId: string, p1UserId: number, p2UserId: number) => number;
  idFactory?: () => string;
  codeFactory?: () => string;
  resolveUserSave?: (userId: number, slotIndex?: 0 | 1 | 2) => SaveSlot | null;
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
}

interface QueueEntry {
  userId: number;
  quwanId: string;
  nickname: string;
  mode: PvpMode;
  rating: number;
  party: SpriteInstance[];
  queuedAt: number;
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
  private readonly seedFactory: (roomId: string, p1UserId: number, p2UserId: number) => number;
  private readonly idFactory: () => string;
  private readonly codeFactory: () => string;
  private readonly resolveUserSave?: (userId: number, slotIndex?: 0 | 1 | 2) => SaveSlot | null;
  private readonly onTelemetry?: PvpRoomManagerOptions['onTelemetry'];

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
    this.seedFactory =
      options.seedFactory ??
      (() => crypto.randomBytes(4).readUInt32LE(0));
    this.idFactory = options.idFactory ?? (() => `pvp_${crypto.randomUUID()}`);
    this.codeFactory = options.codeFactory ?? defaultGenerateCode;
    this.resolveUserSave = options.resolveUserSave;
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
        this.onReconnect(conn, msg.roomId);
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

    this.queues.ranked_fair.length = 0;
    this.queues.casual_free.length = 0;
    this.userQueuedMode.clear();
    this.conns.clear();
    this.userToConn.clear();
  }

  private lookupRating(userId: number, mode: PvpMode): number {
    if (!this.store) return PVP_DEFAULT_RATING;
    return this.store.getRating(userId, mode, this.season).rating;
  }

  private ensureNotBusy(conn: ConnectionRecord): boolean {
    if (this.userActiveRoom.has(conn.userId)) {
      this.sendToUser(conn.userId, {
        type: 'pvp_error',
        code: 'ALREADY_IN_BATTLE',
        message: '你当前正在一场对战中，请先完成或重连该对战',
        roomId: this.userActiveRoom.get(conn.userId),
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
  ): { ok: true; party: SpriteInstance[]; nickname: string } | { ok: false } {
    if (mode === 'casual_free' && this.resolveUserSave) {
      const save = this.resolveUserSave(conn.userId, msg.slotIndex);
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

    const resolvedSave = this.resolveUserSave
      ? this.resolveUserSave(conn.userId, msg.slotIndex)
      : null;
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
        this.userQueuedMode.delete(opponent.userId);
        this.startActiveRoom(msg.mode, opponent, entry, null);
        return;
      }
    }

    queue.push(entry);
    this.userQueuedMode.set(conn.userId, msg.mode);
    this.sendToUser(conn.userId, {
      type: 'pvp_queued',
      mode: msg.mode,
      queueSize: queue.length,
      queuedAt: nowMs,
    });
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
    if (idx >= 0) {
      queue.splice(idx, 1);
    }
    if (notify) {
      this.sendToUser(userId, { type: 'pvp_queue_left', reason });
    }
    return true;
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
    if (!side) {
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
      }),
      p2: createSideState({
        side: 'p2',
        userId: p2Entry.userId,
        quwanId: p2Entry.quwanId,
        nickname: p2Entry.nickname,
        rating: p2Entry.rating,
        party: p2Entry.party,
      }),
      winnerUserId: null,
      endReason: null,
    };

    const room: ActiveRoomRecord = {
      state,
      rng: createSeededRng(seed),
      turnTimer: null,
      disconnectTimers: { p1: null, p2: null },
    };

    this.activeRooms.set(roomId, room);
    this.userActiveRoom.set(p1Entry.userId, roomId);
    this.userActiveRoom.set(p2Entry.userId, roomId);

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
    if (!side) {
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

  private onReconnect(conn: ConnectionRecord, requestedRoomId?: string): void {
    const rid = requestedRoomId ?? this.userActiveRoom.get(conn.userId);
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
    if (!side) {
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

  private resolveAndBroadcastTurn(room: ActiveRoomRecord): void {
    this.clearTurnTimer(room);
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
    });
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
    }
  }

  private finalizeMatch(room: ActiveRoomRecord, reason: PvpMatchEndReason): void {
    this.clearRoomTimers(room);
    const state = room.state;
    const nowMs = this.scheduler.now();
    const durationMs = Math.max(0, nowMs - state.startedAt);

    let p1Before = state.p1.rating;
    let p1After = state.p1.rating;
    let p1Delta = 0;
    let p2Before = state.p2.rating;
    let p2After = state.p2.rating;
    let p2Delta = 0;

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
      });
      p1Before = saved.p1Before;
      p1After = saved.p1After;
      p1Delta = saved.p1Delta;
      p2Before = saved.p2Before;
      p2After = saved.p2After;
      p2Delta = saved.p2Delta;
      state.p1.rating = p1After;
      state.p2.rating = p2After;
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
      snapshot: snapP1,
    });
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
      snapshot: snapP2,
    });

    this.emitTelemetry('pvp_match_end', state.winnerUserId ?? state.p1.userId, {
      roomId: state.roomId,
      mode: state.mode,
      season: state.season,
      reason,
      turns: state.turn,
      durationMs,
      winnerUserId: state.winnerUserId,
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

  private clearDisconnectTimer(room: ActiveRoomRecord, side: PvpSide): void {
    const h = room.disconnectTimers[side];
    if (h !== null) {
      this.scheduler.clearTimeout(h);
      room.disconnectTimers[side] = null;
    }
  }

  private clearRoomTimers(room: ActiveRoomRecord): void {
    this.clearTurnTimer(room);
    this.clearDisconnectTimer(room, 'p1');
    this.clearDisconnectTimer(room, 'p2');
  }

  private sendToUser(userId: number, msg: PvpServerWsMessage): void {
    const connId = this.userToConn.get(userId);
    if (!connId) return;
    const conn = this.conns.get(connId);
    if (!conn) return;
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
