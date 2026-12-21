import type {
  ChatChannel,
  ChatMessagePayload,
  ClientWsMessage,
  FriendRealtimeEvent,
  RemoteAvatar,
  RemotePlayerState,
  ServerWsMessage,
} from '../../shared/protocol.ts';
import { isPrivateSoloMap, sanitizeChatText } from '../../shared/protocol.ts';
import { openPageSocket } from './pageAccount.ts';
import { readClientBuildId } from '../utils/buildId.ts';
import type { MapId } from '../data/types.ts';

export type MultiplayerStatus = 'disconnected' | 'connecting' | 'connected' | 'evicted';

export interface JoinMapParams {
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

export interface PresenceParams {
  serverName?: string;
  slotIndex?: 0 | 1 | 2;
}

export interface MotionUpdate {
  mapId: MapId;
  x: number;
  y: number;
  facing: 'left' | 'right';
  dirY: 'f' | 'b';
  moving: boolean;
}

export interface MultiplayerSnapshot {
  status: MultiplayerStatus;
  selfPlayerId: string | null;
  remotePlayers: RemotePlayerState[];
  evictionMessage: string | null;
  /** 服务器说要重启换版本，还没重连上 */
  serverUpdating: boolean;
  /** 重连后发现服务器已经是新版本，这个页面还是旧的 */
  newVersionReady: boolean;
  mapChatMessages: ChatMessagePayload[];
  worldChatMessages: ChatMessagePayload[];
  remoteChatBubbles: Record<string, { text: string; expiresAt: number }>;
}


export interface RemotePositionSample {
  t: number;
  x: number;
  y: number;
  facing: 'left' | 'right';
  dirY: 'f' | 'b';
  moving: boolean;
  seq?: number;
}

export interface RemoteSampledPose {
  x: number;
  y: number;
  facing: 'left' | 'right';
  dirY: 'f' | 'b';
  moving: boolean;
  vx: number;
  vy: number;
  snapped: boolean;
}

export interface RemoteMotionEvent {
  playerId: string;
  mapId: MapId;
  x: number;
  y: number;
  facing: 'left' | 'right';
  dirY: 'f' | 'b';
  moving: boolean;
  seq: number;
  receivedAt: number;
}

/** Minimum age of a CONNECTING socket before resume forceStale will tear it down (prevents duplicate handshakes). */
export const WS_STALE_CONNECTING_THRESHOLD_MS = 1_500;
/** Safety fallback timeout so `serverUpdating` never stays stuck true if `welcome` never arrives. */
export const WS_SERVER_UPDATING_TIMEOUT_MS = 30_000;

export const WS_ONLINE_GUARD_DELAY_MS = 8_000;
export const WS_OFFLINE_GUARD_DELAY_MS = 3_000;
export const WS_RESUME_SILENT_GRACE_MS = 12_000;

/**
 * Computes how long to wait before escalating a WS / network outage to the
 * blocking reconnect dialog. Returns `null` while the page is backgrounded so
 * mobile sleep/app-switching never trips the blocking modal off-screen.
 */
export function computeReconnectGuardDelayMs(params: {
  linkDown: boolean;
  pageHidden: boolean;
  browserOnline: boolean;
  nowMs: number;
  resumeGraceUntilMs: number;
}): number | null {
  if (!params.linkDown || params.pageHidden) return null;
  if (!params.browserOnline) return WS_OFFLINE_GUARD_DELAY_MS;
  const remainingGrace = params.resumeGraceUntilMs - params.nowMs;
  if (remainingGrace > 0) {
    return Math.max(WS_ONLINE_GUARD_DELAY_MS, remainingGrace);
  }
  return WS_ONLINE_GUARD_DELAY_MS;
}

const BACKOFF_SCHEDULE_MS = [1000, 2000, 4000, 8000] as const;
export const MOVE_THROTTLE_MS = 65;
export const STOP_DEBOUNCE_MS = 90;
export const REMOTE_INTERP_DELAY_MS = 115;
export const REMOTE_MAX_EXTRAPOLATE_MS = 160;
export const REMOTE_MAX_EXTRAPOLATE_PX = 32;
export const REMOTE_TELEPORT_SNAP_PX = 220;
export const REMOTE_SAMPLE_BUFFER_LIMIT = 8;
const REMOTE_IDLE_GAP_ANCHOR_MS = 200;
const REMOTE_MAX_EXTRAPOLATE_SPEED = 260;
const HEARTBEAT_INTERVAL_MS = 20_000;
const CHAT_BUBBLE_TTL_MS = 4500;
const MAX_MAP_CHAT_MESSAGES = 50;
const MAX_WORLD_CHAT_MESSAGES = 60;
const TERMINAL_CLOSE_NORMAL = 1000;
const TERMINAL_CLOSE_REPLACED = 4001;

function quantizeCoord(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatMotionSig(
  mapId: MapId,
  x: number,
  y: number,
  facing: 'left' | 'right',
  dirY: 'f' | 'b',
  moving: boolean,
): string {
  return `${mapId}:${x.toFixed(1)}:${y.toFixed(1)}:${facing}:${dirY}:${moving ? 1 : 0}`;
}

function nowMonotonicMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Push a timestamped position sample into a remote player's sorted interpolation ring buffer.
 * Returns `true` when a large teleport jump (> REMOTE_TELEPORT_SNAP_PX) resets the buffer.
 */
export function pushRemoteSample(
  buffer: RemotePositionSample[],
  sample: RemotePositionSample,
  maxSamples = REMOTE_SAMPLE_BUFFER_LIMIT,
): boolean {
  if (buffer.length === 0) {
    buffer.push({ ...sample });
    return false;
  }

  const last = buffer[buffer.length - 1];
  const isSeqReset = sample.seq === 0 && last.seq !== undefined && last.seq > 0;
  if (
    !isSeqReset &&
    sample.seq !== undefined &&
    last.seq !== undefined &&
    sample.seq <= last.seq
  ) {
    return false;
  }

  const jumpDist = Math.hypot(sample.x - last.x, sample.y - last.y);
  if (jumpDist > REMOTE_TELEPORT_SNAP_PX) {
    buffer.length = 0;
    buffer.push({ ...sample });
    return true;
  }

  // If the remote trainer stood idle for a while before starting to move again,
  // place a departure anchor one step before `sample.t` so playback accelerates
  // smoothly from the resting point instead of jumping across the idle gap.
  if (!last.moving && sample.moving && sample.t - last.t > REMOTE_IDLE_GAP_ANCHOR_MS) {
    const anchorTime = Math.max(last.t + 1, sample.t - MOVE_THROTTLE_MS);
    buffer.push({
      t: anchorTime,
      x: last.x,
      y: last.y,
      facing: sample.facing,
      dirY: sample.dirY,
      moving: true,
    });
  }

  const curLast = buffer[buffer.length - 1];
  if (sample.t <= curLast.t) {
    if (
      sample.x === curLast.x &&
      sample.y === curLast.y &&
      sample.facing === curLast.facing &&
      sample.dirY === curLast.dirY &&
      sample.moving === curLast.moving
    ) {
      if (sample.seq !== undefined) curLast.seq = sample.seq;
      return false;
    }
    buffer.push({ ...sample, t: curLast.t + 1 });
  } else {
    buffer.push({ ...sample });
  }

  if (buffer.length > maxSamples) {
    buffer.splice(0, buffer.length - maxSamples);
  }
  return false;
}

/**
 * Sample a continuous interpolated (or short-bounded extrapolated) pose from a
 * timestamped remote player buffer at `renderTime = now - delayMs`.
 */
export function sampleRemotePosition(
  buffer: readonly RemotePositionSample[],
  now: number,
  delayMs = REMOTE_INTERP_DELAY_MS,
): RemoteSampledPose | null {
  if (buffer.length === 0) return null;
  if (buffer.length === 1) {
    const only = buffer[0];
    return {
      x: only.x,
      y: only.y,
      facing: only.facing,
      dirY: only.dirY,
      moving: false,
      vx: 0,
      vy: 0,
      snapped: false,
    };
  }

  const renderTime = now - delayMs;
  const first = buffer[0];
  if (renderTime <= first.t) {
    return {
      x: first.x,
      y: first.y,
      facing: first.facing,
      dirY: first.dirY,
      moving: false,
      vx: 0,
      vy: 0,
      snapped: false,
    };
  }

  const last = buffer[buffer.length - 1];
  if (renderTime <= last.t) {
    let idx = buffer.length - 2;
    for (let i = 0; i < buffer.length - 1; i += 1) {
      if (buffer[i].t <= renderTime && renderTime <= buffer[i + 1].t) {
        idx = i;
        break;
      }
    }
    const s0 = buffer[idx];
    const s1 = buffer[idx + 1];
    const spanMs = Math.max(1, s1.t - s0.t);
    const alpha = Math.max(0, Math.min(1, (renderTime - s0.t) / spanMs));
    const x = s0.x + (s1.x - s0.x) * alpha;
    const y = s0.y + (s1.y - s0.y) * alpha;
    const rawVx = ((s1.x - s0.x) / spanMs) * 1000;
    const rawVy = ((s1.y - s0.y) / spanMs) * 1000;
    const settledAtStop = alpha >= 0.999 && !s1.moving;
    const vx = settledAtStop ? 0 : rawVx;
    const vy = settledAtStop ? 0 : rawVy;
    return {
      x,
      y,
      facing: s1.facing,
      dirY: s1.dirY,
      moving: !settledAtStop && Math.hypot(vx, vy) > 6,
      vx,
      vy,
      snapped: false,
    };
  }

  // renderTime > last.t: either stopped at rest, or packet is slightly late
  if (!last.moving) {
    return {
      x: last.x,
      y: last.y,
      facing: last.facing,
      dirY: last.dirY,
      moving: false,
      vx: 0,
      vy: 0,
      snapped: false,
    };
  }

  const prev = buffer[buffer.length - 2];
  const spanMs = Math.max(1, last.t - prev.t);
  let vx = ((last.x - prev.x) / spanMs) * 1000;
  let vy = ((last.y - prev.y) / spanMs) * 1000;
  const speed = Math.hypot(vx, vy);
  if (speed > REMOTE_MAX_EXTRAPOLATE_SPEED) {
    const scale = REMOTE_MAX_EXTRAPOLATE_SPEED / speed;
    vx *= scale;
    vy *= scale;
  }

  const extraMs = renderTime - last.t;
  const clampedMs = Math.min(extraMs, REMOTE_MAX_EXTRAPOLATE_MS);
  let dx = vx * (clampedMs / 1000);
  let dy = vy * (clampedMs / 1000);
  const rawDisp = Math.hypot(dx, dy);
  let hitDistCap = false;
  if (rawDisp > REMOTE_MAX_EXTRAPOLATE_PX) {
    const scale = REMOTE_MAX_EXTRAPOLATE_PX / rawDisp;
    dx *= scale;
    dy *= scale;
    hitDistCap = true;
  }

  const stillExtrapolating =
    extraMs <= REMOTE_MAX_EXTRAPOLATE_MS && !hitDistCap && Math.hypot(vx, vy) > 6;
  return {
    x: last.x + dx,
    y: last.y + dy,
    facing: last.facing,
    dirY: last.dirY,
    moving: stillExtrapolating,
    vx: stillExtrapolating ? vx : 0,
    vy: stillExtrapolating ? vy : 0,
    snapped: false,
  };
}

function mergeChatHistory(
  existing: ChatMessagePayload[],
  incoming: ChatMessagePayload[],
  limit: number,
): ChatMessagePayload[] {
  const byId = new Map<string, ChatMessagePayload>();
  for (const m of incoming) {
    byId.set(m.id, m);
  }
  for (const m of existing) {
    byId.set(m.id, m);
  }
  const merged = Array.from(byId.values()).sort((a, b) => a.sentAt - b.sentAt);
  return merged.length > limit ? merged.slice(merged.length - limit) : merged;
}

export class WorldMultiplayerClient {
  private ws: WebSocket | null = null;
  private status: MultiplayerStatus = 'disconnected';
  private selfPlayerId: string | null = null;
  private evictionMessage: string | null = null;
  private intentionalClose = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private moveThrottleTimer: number | null = null;
  private stopDebounceTimer: number | null = null;
  private lastMoveSentAt = 0;
  private pendingMove: MotionUpdate | null = null;
  private pendingStopMove: MotionUpdate | null = null;
  private lastSentMotionSig = '';
  private lastSentMoving = false;
  private moveSeq = 0;

  private currentJoin: JoinMapParams | null = null;
  private currentPresence: PresenceParams | null = null;
  private readonly players = new Map<string, RemotePlayerState>();
  private mapChatMessages: ChatMessagePayload[] = [];
  private worldChatMessages: ChatMessagePayload[] = [];
  private readonly remoteChatBubbles = new Map<string, { text: string; expiresAt: number }>();
  private bubbleExpiryTimer: number | null = null;
  private readonly listeners = new Set<(snap: MultiplayerSnapshot) => void>();
  private readonly remoteMotionListeners = new Set<(evt: RemoteMotionEvent) => void>();
  private readonly customMessageListeners = new Set<(msg: unknown) => void>();
  private readonly socialEventListeners = new Set<(evt: FriendRealtimeEvent) => void>();
  private readonly chatErrorListeners = new Set<(msg: string) => void>();
  private moveEmitPending = false;
  private serverUpdating = false;
  private serverUpdatingTimer: number | null = null;
  private connectStartedAt = 0;
  private newVersionReady = false;
  private readonly clientBuildId = readClientBuildId();

  getClientBuildId(): string | null {
    return this.clientBuildId;
  }

  subscribeCustomMessages(listener: (msg: unknown) => void): () => void {
    this.customMessageListeners.add(listener);
    return () => {
      this.customMessageListeners.delete(listener);
    };
  }

  subscribeSocialEvents(cb: (evt: FriendRealtimeEvent) => void): () => void {
    this.socialEventListeners.add(cb);
    return () => {
      this.socialEventListeners.delete(cb);
    };
  }

  subscribeChatErrors(cb: (msg: string) => void): () => void {
    this.chatErrorListeners.add(cb);
    return () => {
      this.chatErrorListeners.delete(cb);
    };
  }

  sendRawJson(payload: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  subscribe(listener: (snap: MultiplayerSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Direct zero-delay feed for incoming `player_moved` packets (used by Canvas interpolation). */
  subscribeRemoteMotion(listener: (evt: RemoteMotionEvent) => void): () => void {
    this.remoteMotionListeners.add(listener);
    return () => {
      this.remoteMotionListeners.delete(listener);
    };
  }

  private emitRemoteMotion(evt: RemoteMotionEvent): void {
    for (const listener of this.remoteMotionListeners) {
      listener(evt);
    }
  }

  getSnapshot(): MultiplayerSnapshot {
    const nowMs = Date.now();
    const bubbles: Record<string, { text: string; expiresAt: number }> = {};
    for (const [playerId, bubble] of this.remoteChatBubbles.entries()) {
      if (bubble.expiresAt > nowMs) {
        bubbles[playerId] = { ...bubble };
      } else {
        this.remoteChatBubbles.delete(playerId);
      }
    }
    return {
      status: this.status,
      selfPlayerId: this.selfPlayerId,
      remotePlayers: Array.from(this.players.values()),
      evictionMessage: this.evictionMessage,
      serverUpdating: this.serverUpdating,
      newVersionReady: this.newVersionReady,
      mapChatMessages: [...this.mapChatMessages],
      worldChatMessages: [...this.worldChatMessages],
      remoteChatBubbles: bubbles,
    };
  }

  private scheduleBubbleExpiryCheck(): void {
    if (typeof window === 'undefined') return;
    if (this.bubbleExpiryTimer !== null) {
      window.clearTimeout(this.bubbleExpiryTimer);
      this.bubbleExpiryTimer = null;
    }
    const nowMs = Date.now();
    let earliest = Infinity;
    for (const [playerId, bubble] of this.remoteChatBubbles.entries()) {
      if (bubble.expiresAt <= nowMs) {
        this.remoteChatBubbles.delete(playerId);
      } else if (bubble.expiresAt < earliest) {
        earliest = bubble.expiresAt;
      }
    }
    if (!Number.isFinite(earliest)) return;
    const delayMs = Math.max(50, earliest - nowMs + 20);
    this.bubbleExpiryTimer = window.setTimeout(() => {
      this.bubbleExpiryTimer = null;
      const curNow = Date.now();
      let pruned = false;
      for (const [playerId, bubble] of this.remoteChatBubbles.entries()) {
        if (bubble.expiresAt <= curNow) {
          this.remoteChatBubbles.delete(playerId);
          pruned = true;
        }
      }
      if (pruned) {
        this.emit();
      }
      this.scheduleBubbleExpiryCheck();
    }, delayMs);
  }

  private emit(): void {
    this.moveEmitPending = false;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  /** 同一微任务批次收到多条移动消息只通知一次，避免多余的 1 帧 rAF 延迟 */
  private emitMoveCoalesced(): void {
    if (this.moveEmitPending) return;
    this.moveEmitPending = true;
    const run = () => {
      if (this.moveEmitPending) this.emit();
    };
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(run);
    } else {
      void Promise.resolve().then(run);
    }
  }

  private clearTimers(): void {
    if (typeof window === 'undefined') return;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.moveThrottleTimer !== null) {
      window.clearTimeout(this.moveThrottleTimer);
      this.moveThrottleTimer = null;
    }
    if (this.stopDebounceTimer !== null) {
      window.clearTimeout(this.stopDebounceTimer);
      this.stopDebounceTimer = null;
    }
    if (this.bubbleExpiryTimer !== null) {
      window.clearTimeout(this.bubbleExpiryTimer);
      this.bubbleExpiryTimer = null;
    }
  }

  private clearServerUpdatingTimer(): void {
    if (this.serverUpdatingTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.serverUpdatingTimer);
      this.serverUpdatingTimer = null;
    }
  }

  private buildJoinMapPayload(params: JoinMapParams): Extract<ClientWsMessage, { type: 'join_map' }> {
    const msg: Extract<ClientWsMessage, { type: 'join_map' }> = {
      type: 'join_map',
      mapId: params.mapId,
      x: params.x,
      y: params.y,
      facing: params.facing,
      dirY: params.dirY,
      moving: params.moving,
      nickname: params.nickname,
      avatar: params.avatar,
    };
    if (params.slotIndex !== undefined) {
      msg.slotIndex = params.slotIndex;
    }
    if (params.serverName !== undefined) {
      msg.serverName = params.serverName;
    }
    return msg;
  }

  private buildSetPresencePayload(
    params: PresenceParams,
  ): Extract<ClientWsMessage, { type: 'set_presence' }> {
    const msg: Extract<ClientWsMessage, { type: 'set_presence' }> = {
      type: 'set_presence',
    };
    if (params.slotIndex !== undefined) {
      msg.slotIndex = params.slotIndex;
    }
    if (params.serverName !== undefined) {
      msg.serverName = params.serverName;
    }
    return msg;
  }

  private sendRaw(msg: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private buildWsUrl(): string {
    if (typeof window === 'undefined') return 'ws://127.0.0.1:8795/ws';
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${window.location.host}/ws`;
  }

  private clearRoom(): void {
    this.players.clear();
    this.mapChatMessages = [];
    this.remoteChatBubbles.clear();
  }

  connect(initialJoin: JoinMapParams): void {
    this.intentionalClose = false;
    this.evictionMessage = null;

    // joinMap needs the previous room to decide whether to discard its chat.
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      this.joinMap(initialJoin);
      return;
    }

    // A dropped connection keeps the history for a same-room retry only.
    if (this.currentJoin?.mapId !== initialJoin.mapId) this.clearRoom();
    this.currentPresence = null;
    this.currentJoin = {
      ...initialJoin,
      x: quantizeCoord(initialJoin.x),
      y: quantizeCoord(initialJoin.y),
      avatar: { ...initialJoin.avatar },
    };
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  setPresence(params: PresenceParams): void {
    const prevMapId = this.currentJoin?.mapId ?? null;
    this.currentJoin = null;
    this.currentPresence = { ...params };
    this.intentionalClose = false;
    this.evictionMessage = null;

    if (prevMapId !== null) {
      if (typeof window !== 'undefined') {
        if (this.moveThrottleTimer !== null) {
          window.clearTimeout(this.moveThrottleTimer);
          this.moveThrottleTimer = null;
        }
        if (this.stopDebounceTimer !== null) {
          window.clearTimeout(this.stopDebounceTimer);
          this.stopDebounceTimer = null;
        }
      }
      this.pendingMove = null;
      this.pendingStopMove = null;
      this.lastSentMoving = false;
      this.clearRoom();
    }

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      if (this.ws.readyState === WebSocket.OPEN) {
        if (prevMapId !== null) {
          this.sendRaw({ type: 'leave_map', mapId: prevMapId });
        }
        this.sendRaw(this.buildSetPresencePayload(this.currentPresence));
      }
      if (prevMapId !== null) {
        this.emit();
      }
      return;
    }

    this.reconnectAttempt = 0;
    this.openSocket();
  }

  sendChat(channel: ChatChannel, text: string): boolean {
    const sanitized = sanitizeChatText(text);
    if (!sanitized) return false;
    return this.sendRaw({
      type: 'chat_send',
      channel,
      text: sanitized,
    });
  }

  private openSocket(): void {
    if (typeof WebSocket === 'undefined' || this.intentionalClose) return;
    this.clearTimers();

    this.status = 'connecting';
    this.connectStartedAt = Date.now();
    this.emit();

    const socket = openPageSocket(this.buildWsUrl());
    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.ws !== socket || this.intentionalClose) {
        try {
          socket.close(TERMINAL_CLOSE_NORMAL, 'STALE_SOCKET');
        } catch {
          // ignore
        }
        return;
      }

      this.status = 'connected';
      this.reconnectAttempt = 0;
      this.evictionMessage = null;
      this.moveSeq = 0;
      this.lastSentMotionSig = '';
      this.lastSentMoving = false;
      this.pendingMove = null;
      this.pendingStopMove = null;

      if (this.currentJoin) {
        this.sendRaw(this.buildJoinMapPayload(this.currentJoin));
      } else if (this.currentPresence) {
        this.sendRaw(this.buildSetPresencePayload(this.currentPresence));
      }

      if (typeof window !== 'undefined') {
        this.heartbeatTimer = window.setInterval(() => {
          this.sendRaw({ type: 'ping', ts: Date.now() });
        }, HEARTBEAT_INTERVAL_MS);
      }

      this.emit();
    });

    socket.addEventListener('message', (ev) => {
      if (this.ws !== socket) return;
      if (typeof ev.data !== 'string') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        typeof (parsed as { type?: unknown }).type === 'string' &&
        ((parsed as { type: string }).type.startsWith('pvp_'))
      ) {
        for (const listener of this.customMessageListeners) {
          listener(parsed);
        }
        return;
      }
      this.handleServerMessage(parsed as ServerWsMessage);
    });

    socket.addEventListener('close', (ev) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.clearTimers();
      this.players.clear();
      this.remoteChatBubbles.clear();

      if (ev.code === TERMINAL_CLOSE_REPLACED) {
        this.intentionalClose = true;
        this.status = 'evicted';
        this.evictionMessage = '账号已在其他窗口登录，当前联机已断开';
        this.emit();
        return;
      }

      if (this.intentionalClose || ev.code === TERMINAL_CLOSE_NORMAL) {
        this.status = 'disconnected';
        this.emit();
        return;
      }

      this.status = 'disconnected';
      this.emit();
      this.scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      // Browser fires close immediately after error; reconnect is handled in close listener.
    });
  }

  private scheduleReconnect(): void {
    if (this.intentionalClose || this.status === 'evicted' || typeof window === 'undefined') {
      return;
    }
    const idx = Math.min(this.reconnectAttempt, BACKOFF_SCHEDULE_MS.length - 1);
    const delayMs = BACKOFF_SCHEDULE_MS[idx] ?? 8000;
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalClose && this.status !== 'evicted') {
        this.openSocket();
      }
    }, delayMs);
  }

  /** 网络恢复、切回前台或玩家手动点击重连时跳过退避计时立刻重连 */
  reconnectNow(opts?: { forceStale?: boolean }): void {
    if (typeof WebSocket === 'undefined') return;
    if (this.intentionalClose || this.status === 'evicted') return;
    if (!this.currentJoin && !this.currentPresence) return;
    if (this.ws?.readyState === WebSocket.OPEN) return;
    const isConnecting =
      this.status === 'connecting' || this.ws?.readyState === WebSocket.CONNECTING;
    if (isConnecting) {
      if (!opts?.forceStale) return;
      // Do not tear down a freshly opened CONNECTING handshake (e.g. back-to-back visibilitychange + pageshow).
      if (Date.now() - this.connectStartedAt < WS_STALE_CONNECTING_THRESHOLD_MS) return;
      // On mobile background->foreground resume, a pre-sleep CONNECTING socket can stall.
      const stale = this.ws;
      this.ws = null;
      if (stale) {
        try {
          stale.close(1000, 'RESUME_RETRY');
        } catch {
          // ignore
        }
      }
      this.status = 'disconnected';
    }
    if (this.reconnectTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  private handleServerMessage(msg: ServerWsMessage): void {
    switch (msg.type) {
      case 'welcome': {
        this.selfPlayerId = msg.playerId;
        this.players.delete(msg.playerId);
        this.serverUpdating = false;
        this.clearServerUpdatingTimer();
        if (msg.buildId && this.clientBuildId && msg.buildId !== this.clientBuildId) {
          this.newVersionReady = true;
        }
        this.emit();
        return;
      }
      case 'server_updating': {
        this.serverUpdating = true;
        this.clearServerUpdatingTimer();
        if (typeof window !== 'undefined') {
          this.serverUpdatingTimer = window.setTimeout(() => {
            this.serverUpdatingTimer = null;
            if (this.serverUpdating) {
              this.serverUpdating = false;
              this.emit();
            }
          }, WS_SERVER_UPDATING_TIMEOUT_MS);
        }
        this.emit();
        return;
      }
      case 'map_snapshot': {
        if (!this.currentJoin || msg.mapId !== this.currentJoin.mapId) return;
        this.players.clear();
        for (const p of msg.players) {
          if (p.playerId === this.selfPlayerId) continue;
          this.players.set(p.playerId, p);
        }
        this.emit();
        return;
      }
      case 'player_joined': {
        if (!this.currentJoin || msg.mapId !== this.currentJoin.mapId) return;
        if (msg.player.playerId === this.selfPlayerId) return;
        this.players.set(msg.player.playerId, msg.player);
        this.emit();
        return;
      }
      case 'player_moved': {
        if (!this.currentJoin || msg.mapId !== this.currentJoin.mapId) return;
        if (msg.playerId === this.selfPlayerId) return;
        const prev = this.players.get(msg.playerId);
        if (!prev) return;
        if (msg.seq <= prev.seq) return;
        const receivedAt = nowMonotonicMs();
        this.players.set(msg.playerId, {
          ...prev,
          x: msg.x,
          y: msg.y,
          facing: msg.facing,
          dirY: msg.dirY,
          moving: msg.moving,
          seq: msg.seq,
          updatedAt: msg.serverTs,
        });
        this.emitRemoteMotion({
          playerId: msg.playerId,
          mapId: msg.mapId,
          x: msg.x,
          y: msg.y,
          facing: msg.facing,
          dirY: msg.dirY,
          moving: msg.moving,
          seq: msg.seq,
          receivedAt,
        });
        this.emitMoveCoalesced();
        return;
      }
      case 'player_updated': {
        if (!this.currentJoin || msg.mapId !== this.currentJoin.mapId) return;
        if (msg.player.playerId === this.selfPlayerId) return;
        this.players.set(msg.player.playerId, msg.player);
        this.emit();
        return;
      }
      case 'player_left': {
        if (!this.currentJoin || msg.mapId !== this.currentJoin.mapId) return;
        const removedBubble = this.remoteChatBubbles.delete(msg.playerId);
        if (this.players.delete(msg.playerId) || removedBubble) {
          this.emit();
        }
        return;
      }
      case 'chat_history': {
        if (msg.channel === 'map') {
          if (!this.currentJoin || msg.mapId !== this.currentJoin.mapId) return;
          this.mapChatMessages = mergeChatHistory(
            this.mapChatMessages,
            msg.messages,
            MAX_MAP_CHAT_MESSAGES,
          );
          this.emit();
          return;
        }
        this.worldChatMessages = mergeChatHistory(
          this.worldChatMessages,
          msg.messages,
          MAX_WORLD_CHAT_MESSAGES,
        );
        this.emit();
        return;
      }
      case 'chat_message': {
        const chatMsg = msg.message;
        if (chatMsg.channel === 'map') {
          if (!this.currentJoin || chatMsg.mapId !== this.currentJoin.mapId) return;
          if (!this.mapChatMessages.some((m) => m.id === chatMsg.id)) {
            this.mapChatMessages = [...this.mapChatMessages, chatMsg].slice(-MAX_MAP_CHAT_MESSAGES);
          }
          this.remoteChatBubbles.set(chatMsg.senderPlayerId, {
            text: chatMsg.text,
            expiresAt: Date.now() + CHAT_BUBBLE_TTL_MS,
          });
          this.scheduleBubbleExpiryCheck();
          this.emit();
          return;
        }
        if (!this.worldChatMessages.some((m) => m.id === chatMsg.id)) {
          this.worldChatMessages = [...this.worldChatMessages, chatMsg].slice(
            -MAX_WORLD_CHAT_MESSAGES,
          );
          this.emit();
        }
        return;
      }
      case 'social_event': {
        for (const listener of this.socialEventListeners) {
          try {
            listener(msg.event);
          } catch {
            // Isolate listener failures
          }
        }
        return;
      }
      case 'error': {
        if (
          msg.code === 'CHAT_RATE_LIMITED' ||
          msg.code === 'NOT_IN_MAP' ||
          msg.code === 'EMPTY_CHAT'
        ) {
          for (const listener of this.chatErrorListeners) {
            try {
              listener(msg.message);
            } catch {
              // Isolate listener failures
            }
          }
        }
        return;
      }
      case 'pong':
        return;
    }
  }

  joinMap(params: JoinMapParams): void {
    // Defense-in-depth: never join a shared room for personal solo maps (home / manor).
    if (isPrivateSoloMap(params.mapId)) {
      if (this.currentJoin && !isPrivateSoloMap(this.currentJoin.mapId)) {
        this.leaveMap(this.currentJoin.mapId);
      }
      this.setPresence({
        slotIndex: params.slotIndex,
        serverName: params.serverName,
      });
      return;
    }
    const qx = quantizeCoord(params.x);
    const qy = quantizeCoord(params.y);
    const quantizedParams: JoinMapParams = {
      ...params,
      x: qx,
      y: qy,
      avatar: { ...params.avatar },
    };
    const mapChanged = this.currentJoin?.mapId !== params.mapId;
    this.currentPresence = null;
    this.currentJoin = quantizedParams;
    this.moveSeq = 0;
    this.pendingMove = null;
    this.pendingStopMove = null;
    this.lastSentMoving = params.moving;
    if (typeof window !== 'undefined') {
      if (this.moveThrottleTimer !== null) {
        window.clearTimeout(this.moveThrottleTimer);
        this.moveThrottleTimer = null;
      }
      if (this.stopDebounceTimer !== null) {
        window.clearTimeout(this.stopDebounceTimer);
        this.stopDebounceTimer = null;
      }
    }
    this.lastSentMotionSig = formatMotionSig(
      params.mapId,
      qx,
      qy,
      params.facing,
      params.dirY,
      params.moving,
    );
    if (mapChanged) {
      this.clearRoom();
      this.emit();
    }
    this.sendRaw(this.buildJoinMapPayload(quantizedParams));
  }

  sendMove(motion: MotionUpdate): void {
    if (isPrivateSoloMap(motion.mapId)) return;
    if (!this.currentJoin || motion.mapId !== this.currentJoin.mapId) return;

    const qx = quantizeCoord(motion.x);
    const qy = quantizeCoord(motion.y);
    const quantized: MotionUpdate = {
      ...motion,
      x: qx,
      y: qy,
    };

    this.currentJoin.x = qx;
    this.currentJoin.y = qy;
    this.currentJoin.facing = motion.facing;
    this.currentJoin.dirY = motion.dirY;
    this.currentJoin.moving = motion.moving;

    const sig = formatMotionSig(motion.mapId, qx, qy, motion.facing, motion.dirY, motion.moving);
    if (sig === this.lastSentMotionSig && !this.pendingStopMove) return;

    if (!motion.moving) {
      if (this.moveThrottleTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.moveThrottleTimer);
        this.moveThrottleTimer = null;
      }
      this.pendingMove = null;

      // Debounce transient 1-frame stop pauses (corner slides / key transitions)
      if (typeof window !== 'undefined' && this.lastSentMoving) {
        this.pendingStopMove = quantized;
        if (this.stopDebounceTimer === null) {
          this.stopDebounceTimer = window.setTimeout(() => {
            this.stopDebounceTimer = null;
            const nextStop = this.pendingStopMove;
            this.pendingStopMove = null;
            if (nextStop && this.currentJoin && nextStop.mapId === this.currentJoin.mapId) {
              const nextSig = formatMotionSig(
                nextStop.mapId,
                nextStop.x,
                nextStop.y,
                nextStop.facing,
                nextStop.dirY,
                nextStop.moving,
              );
              if (nextSig !== this.lastSentMotionSig) {
                this.flushMove(nextStop, nextSig);
              }
            }
          }, STOP_DEBOUNCE_MS);
        }
        return;
      }

      if (this.stopDebounceTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.stopDebounceTimer);
        this.stopDebounceTimer = null;
      }
      this.pendingStopMove = null;
      if (sig !== this.lastSentMotionSig) {
        this.flushMove(quantized, sig);
      }
      return;
    }

    // Resumed moving: cancel any pending stop debounce so observers never stutter
    if (this.stopDebounceTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.stopDebounceTimer);
      this.stopDebounceTimer = null;
    }
    this.pendingStopMove = null;

    if (sig === this.lastSentMotionSig) return;

    const now = nowMonotonicMs();
    const elapsed = now - this.lastMoveSentAt;
    if (elapsed >= MOVE_THROTTLE_MS) {
      if (this.moveThrottleTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.moveThrottleTimer);
        this.moveThrottleTimer = null;
      }
      this.pendingMove = null;
      this.flushMove(quantized, sig);
      return;
    }

    this.pendingMove = quantized;
    if (this.moveThrottleTimer === null && typeof window !== 'undefined') {
      const waitMs = Math.max(8, MOVE_THROTTLE_MS - elapsed);
      this.moveThrottleTimer = window.setTimeout(() => {
        this.moveThrottleTimer = null;
        const next = this.pendingMove;
        this.pendingMove = null;
        if (next && this.currentJoin && next.mapId === this.currentJoin.mapId) {
          const nextSig = formatMotionSig(
            next.mapId,
            next.x,
            next.y,
            next.facing,
            next.dirY,
            next.moving,
          );
          if (nextSig !== this.lastSentMotionSig) {
            this.flushMove(next, nextSig);
          }
        }
      }, waitMs);
    }
  }

  private flushMove(motion: MotionUpdate, sig: string): void {
    this.lastMoveSentAt = nowMonotonicMs();
    this.lastSentMotionSig = sig;
    this.lastSentMoving = motion.moving;
    this.moveSeq += 1;
    this.sendRaw({
      type: 'move',
      mapId: motion.mapId,
      x: motion.x,
      y: motion.y,
      facing: motion.facing,
      dirY: motion.dirY,
      moving: motion.moving,
      seq: this.moveSeq,
    });
  }

  updateAvatar(
    nickname: string,
    avatar: RemoteAvatar,
    opts?: { slotIndex?: 0 | 1 | 2; serverName?: string },
  ): void {
    if (this.currentJoin) {
      this.currentJoin.nickname = nickname;
      this.currentJoin.avatar = { ...avatar };
      if (opts?.slotIndex !== undefined) this.currentJoin.slotIndex = opts.slotIndex;
      if (opts?.serverName !== undefined) this.currentJoin.serverName = opts.serverName;
    }
    const payload: Extract<ClientWsMessage, { type: 'update_avatar' }> = {
      type: 'update_avatar',
      nickname,
      avatar,
    };
    if (opts?.slotIndex !== undefined) {
      payload.slotIndex = opts.slotIndex;
    }
    if (opts?.serverName !== undefined) {
      payload.serverName = opts.serverName;
    }
    this.sendRaw(payload);
  }

  leaveMap(mapId: MapId): void {
    if (this.currentJoin?.mapId === mapId) {
      this.currentJoin = null;
    }
    if (typeof window !== 'undefined') {
      if (this.moveThrottleTimer !== null) {
        window.clearTimeout(this.moveThrottleTimer);
        this.moveThrottleTimer = null;
      }
      if (this.stopDebounceTimer !== null) {
        window.clearTimeout(this.stopDebounceTimer);
        this.stopDebounceTimer = null;
      }
    }
    this.pendingMove = null;
    this.pendingStopMove = null;
    this.lastSentMoving = false;
    this.clearRoom();
    this.sendRaw({ type: 'leave_map', mapId });
    this.emit();
  }

  disconnect(code: number = TERMINAL_CLOSE_NORMAL, reason = 'CLIENT_CLOSE'): void {
    this.intentionalClose = true;
    this.clearTimers();
    this.clearServerUpdatingTimer();
    this.serverUpdating = false;
    this.pendingMove = null;
    this.pendingStopMove = null;
    this.lastSentMoving = false;
    if (this.currentJoin) {
      this.sendRaw({ type: 'leave_map', mapId: this.currentJoin.mapId });
    }
    this.clearRoom();
    this.currentJoin = null;
    this.currentPresence = null;
    const sock = this.ws;
    this.ws = null;
    if (sock) {
      try {
        sock.close(code, reason);
      } catch {
        // ignore
      }
    }
    this.status = 'disconnected';
    this.evictionMessage = null;
    this.emit();
  }
}
