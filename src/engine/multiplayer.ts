import type {
  ClientWsMessage,
  RemoteAvatar,
  RemotePlayerState,
  ServerWsMessage,
} from '../../shared/protocol.ts';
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
}


const BACKOFF_SCHEDULE_MS = [1000, 2000, 4000, 8000] as const;
const MOVE_THROTTLE_MS = 100;
const HEARTBEAT_INTERVAL_MS = 20_000;
const TERMINAL_CLOSE_NORMAL = 1000;
const TERMINAL_CLOSE_REPLACED = 4001;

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
  private lastMoveSentAt = 0;
  private pendingMove: MotionUpdate | null = null;
  private lastSentMotionSig = '';
  private moveSeq = 0;

  private currentJoin: JoinMapParams | null = null;
  private readonly players = new Map<string, RemotePlayerState>();
  private readonly listeners = new Set<(snap: MultiplayerSnapshot) => void>();
  private readonly customMessageListeners = new Set<(msg: unknown) => void>();
  private moveEmitPending = false;
  private serverUpdating = false;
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

  getSnapshot(): MultiplayerSnapshot {
    return {
      status: this.status,
      selfPlayerId: this.selfPlayerId,
      remotePlayers: Array.from(this.players.values()),
      evictionMessage: this.evictionMessage,
      serverUpdating: this.serverUpdating,
      newVersionReady: this.newVersionReady,
    };
  }

  private emit(): void {
    this.moveEmitPending = false;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  /** 同一帧里收到多条移动消息只通知一次 */
  private emitMoveCoalesced(): void {
    if (this.moveEmitPending) return;
    this.moveEmitPending = true;
    const run = () => {
      if (this.moveEmitPending) this.emit();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(run);
    } else {
      setTimeout(run, 16);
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

  connect(initialJoin: JoinMapParams): void {
    this.currentJoin = {
      ...initialJoin,
      avatar: { ...initialJoin.avatar },
    };
    this.intentionalClose = false;
    this.evictionMessage = null;

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.joinMap(this.currentJoin);
      }
      return;
    }

    this.reconnectAttempt = 0;
    this.openSocket();
  }

  private openSocket(): void {
    if (typeof WebSocket === 'undefined' || this.intentionalClose) return;
    this.clearTimers();

    this.status = 'connecting';
    this.emit();

    const socket = new WebSocket(this.buildWsUrl());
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

      if (this.currentJoin) {
        this.sendRaw({
          type: 'join_map',
          mapId: this.currentJoin.mapId,
          x: this.currentJoin.x,
          y: this.currentJoin.y,
          facing: this.currentJoin.facing,
          dirY: this.currentJoin.dirY,
          moving: this.currentJoin.moving,
          nickname: this.currentJoin.nickname,
          avatar: this.currentJoin.avatar,
        });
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

  private handleServerMessage(msg: ServerWsMessage): void {
    switch (msg.type) {
      case 'welcome': {
        this.selfPlayerId = msg.playerId;
        this.players.delete(msg.playerId);
        this.serverUpdating = false;
        if (msg.buildId && this.clientBuildId && msg.buildId !== this.clientBuildId) {
          this.newVersionReady = true;
        }
        this.emit();
        return;
      }
      case 'server_updating': {
        this.serverUpdating = true;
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
        if (this.players.delete(msg.playerId)) {
          this.emit();
        }
        return;
      }
      case 'pong':
      case 'error':
        return;
    }
  }

  joinMap(params: JoinMapParams): void {
    const mapChanged = this.currentJoin?.mapId !== params.mapId;
    this.currentJoin = {
      ...params,
      avatar: { ...params.avatar },
    };
    this.moveSeq = 0;
    this.pendingMove = null;
    if (this.moveThrottleTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.moveThrottleTimer);
      this.moveThrottleTimer = null;
    }
    this.lastSentMotionSig = `${params.mapId}:${Math.round(params.x)}:${Math.round(params.y)}:${params.facing}:${params.dirY}:${params.moving ? 1 : 0}`;
    if (mapChanged) {
      this.players.clear();
      this.emit();
    }
    this.sendRaw({
      type: 'join_map',
      mapId: params.mapId,
      x: params.x,
      y: params.y,
      facing: params.facing,
      dirY: params.dirY,
      moving: params.moving,
      nickname: params.nickname,
      avatar: params.avatar,
    });
  }

  sendMove(motion: MotionUpdate): void {
    if (!this.currentJoin || motion.mapId !== this.currentJoin.mapId) return;

    this.currentJoin.x = motion.x;
    this.currentJoin.y = motion.y;
    this.currentJoin.facing = motion.facing;
    this.currentJoin.dirY = motion.dirY;
    this.currentJoin.moving = motion.moving;

    const sig = `${motion.mapId}:${Math.round(motion.x)}:${Math.round(motion.y)}:${motion.facing}:${motion.dirY}:${motion.moving ? 1 : 0}`;
    if (sig === this.lastSentMotionSig) return;

    if (!motion.moving) {
      // Immediate stop frame so remote peers stop walking cleanly
      if (this.moveThrottleTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.moveThrottleTimer);
        this.moveThrottleTimer = null;
      }
      this.pendingMove = null;
      this.flushMove(motion, sig);
      return;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - this.lastMoveSentAt;
    if (elapsed >= MOVE_THROTTLE_MS) {
      if (this.moveThrottleTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.moveThrottleTimer);
        this.moveThrottleTimer = null;
      }
      this.pendingMove = null;
      this.flushMove(motion, sig);
      return;
    }

    this.pendingMove = motion;
    if (this.moveThrottleTimer === null && typeof window !== 'undefined') {
      const waitMs = Math.max(10, MOVE_THROTTLE_MS - elapsed);
      this.moveThrottleTimer = window.setTimeout(() => {
        this.moveThrottleTimer = null;
        const next = this.pendingMove;
        this.pendingMove = null;
        if (next && this.currentJoin && next.mapId === this.currentJoin.mapId) {
          const nextSig = `${next.mapId}:${Math.round(next.x)}:${Math.round(next.y)}:${next.facing}:${next.dirY}:${next.moving ? 1 : 0}`;
          if (nextSig !== this.lastSentMotionSig) {
            this.flushMove(next, nextSig);
          }
        }
      }, waitMs);
    }
  }

  private flushMove(motion: MotionUpdate, sig: string): void {
    this.lastMoveSentAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastSentMotionSig = sig;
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

  updateAvatar(nickname: string, avatar: RemoteAvatar): void {
    if (this.currentJoin) {
      this.currentJoin.nickname = nickname;
      this.currentJoin.avatar = { ...avatar };
    }
    this.sendRaw({
      type: 'update_avatar',
      nickname,
      avatar,
    });
  }

  leaveMap(mapId: MapId): void {
    this.players.clear();
    this.sendRaw({ type: 'leave_map', mapId });
    this.emit();
  }

  disconnect(code: number = TERMINAL_CLOSE_NORMAL, reason = 'CLIENT_CLOSE'): void {
    this.intentionalClose = true;
    this.clearTimers();
    if (this.currentJoin && this.ws?.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'leave_map', mapId: this.currentJoin.mapId });
    }
    this.players.clear();
    this.currentJoin = null;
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
