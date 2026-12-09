import type {
  ChatChannel,
  ChatMessagePayload,
  ClientWsMessage,
  FriendRealtimeEvent,
  RemoteAvatar,
  RemotePlayerState,
  ServerWsMessage,
} from '../../shared/protocol.ts';
import { sanitizeChatText } from '../../shared/protocol.ts';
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


const BACKOFF_SCHEDULE_MS = [1000, 2000, 4000, 8000] as const;
const MOVE_THROTTLE_MS = 100;
const HEARTBEAT_INTERVAL_MS = 20_000;
const CHAT_BUBBLE_TTL_MS = 4500;
const MAX_MAP_CHAT_MESSAGES = 50;
const MAX_WORLD_CHAT_MESSAGES = 60;
const TERMINAL_CLOSE_NORMAL = 1000;
const TERMINAL_CLOSE_REPLACED = 4001;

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
  private lastMoveSentAt = 0;
  private pendingMove: MotionUpdate | null = null;
  private lastSentMotionSig = '';
  private moveSeq = 0;

  private currentJoin: JoinMapParams | null = null;
  private currentPresence: PresenceParams | null = null;
  private readonly players = new Map<string, RemotePlayerState>();
  private mapChatMessages: ChatMessagePayload[] = [];
  private worldChatMessages: ChatMessagePayload[] = [];
  private readonly remoteChatBubbles = new Map<string, { text: string; expiresAt: number }>();
  private bubbleExpiryTimer: number | null = null;
  private readonly listeners = new Set<(snap: MultiplayerSnapshot) => void>();
  private readonly customMessageListeners = new Set<(msg: unknown) => void>();
  private readonly socialEventListeners = new Set<(evt: FriendRealtimeEvent) => void>();
  private readonly chatErrorListeners = new Set<(msg: string) => void>();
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
    if (this.bubbleExpiryTimer !== null) {
      window.clearTimeout(this.bubbleExpiryTimer);
      this.bubbleExpiryTimer = null;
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

  connect(initialJoin: JoinMapParams): void {
    this.currentPresence = null;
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

  setPresence(params: PresenceParams): void {
    const prevMapId = this.currentJoin?.mapId ?? null;
    this.currentJoin = null;
    this.currentPresence = { ...params };
    this.intentionalClose = false;
    this.evictionMessage = null;

    if (prevMapId !== null) {
      this.players.clear();
      this.mapChatMessages = [];
      this.remoteChatBubbles.clear();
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
    const mapChanged = this.currentJoin?.mapId !== params.mapId;
    this.currentPresence = null;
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
      this.mapChatMessages = [];
      this.remoteChatBubbles.clear();
      this.emit();
    }
    this.sendRaw(this.buildJoinMapPayload(params));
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
    this.players.clear();
    this.mapChatMessages = [];
    this.remoteChatBubbles.clear();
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
    this.mapChatMessages = [];
    this.remoteChatBubbles.clear();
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
