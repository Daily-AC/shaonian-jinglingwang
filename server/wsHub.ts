import type { MapId } from '../src/data/types.ts';
import { SPECIES } from '../src/data/sprites.ts';
import { COSTUMES_BY_ID } from '../src/data/world.ts';
import type {
  ChatMessagePayload,
  ClientWsMessage,
  RemoteAvatar,
  RemotePlayerState,
  ServerWsMessage,
} from '../shared/protocol.ts';
import {
  isPrivateSoloMap,
  parseClientWsMessage,
  sanitizeAvatar,
  sanitizeChatText,
  sanitizeNickname,
  sanitizeServerName,
} from '../shared/protocol.ts';

export const WS_CLOSE_HEARTBEAT_TIMEOUT = 4000;
export const WS_CLOSE_REPLACED_BY_NEW_SESSION = 4001;

const DEFAULT_SERVER_NAME = '0001 源深镇';
const CHAT_COOLDOWN_MS = 1800;
const WORLD_CHAT_HISTORY_LIMIT = 40;
const MAP_CHAT_HISTORY_LIMIT = 25;

export interface WsTransport {
  send(msg: ServerWsMessage): void;
  close(code?: number, reason?: string): void;
}

export interface HubUserIdentity {
  userId: number;
  quwanId: string;
  displayName: string;
}

export interface VerifiedWsProfile {
  nickname: string;
  avatar: RemoteAvatar;
  serverName?: string;
}

interface ClientRecord {
  connId: string;
  userId: number;
  playerId: string;
  quwanId: string;
  nickname: string;
  avatar: RemoteAvatar;
  hasLiveAvatar: boolean;
  serverName: string | null;
  slotIndex: 0 | 1 | 2 | undefined;
  lastChatAt: number;
  mapId: MapId | null;
  state: RemotePlayerState | null;
  lastSeq: number;
  lastSeenAt: number;
  transport: WsTransport;
}

function clonePlayerState(state: RemotePlayerState): RemotePlayerState {
  return {
    ...state,
    avatar: { ...state.avatar },
  };
}

export class WorldPresenceHub {
  private readonly now: () => number;
  private readonly buildId: string | null;
  private readonly enforcePrivateSoloMaps: boolean;
  private readonly resolveVerifiedProfile?: (
    userId: number,
    slotIndex?: 0 | 1 | 2,
  ) => VerifiedWsProfile | null;
  private readonly clients = new Map<string, ClientRecord>();
  private readonly userToConn = new Map<number, string>();
  private readonly rooms = new Map<MapId, Set<string>>();
  private readonly worldChatHistory: ChatMessagePayload[] = [];
  private readonly mapChatHistory = new Map<MapId, ChatMessagePayload[]>();
  private chatSeq = 0;

  constructor(options?: {
    now?: () => number;
    buildId?: string | null;
    enforcePrivateSoloMaps?: boolean;
    resolveVerifiedProfile?: (userId: number, slotIndex?: 0 | 1 | 2) => VerifiedWsProfile | null;
  }) {
    this.now = options?.now ?? Date.now;
    this.buildId = options?.buildId ?? null;
    this.enforcePrivateSoloMaps = Boolean(options?.enforcePrivateSoloMaps);
    this.resolveVerifiedProfile = options?.resolveVerifiedProfile;
  }

  private isBlockedPrivateMap(mapId: MapId | null | undefined): boolean {
    return this.enforcePrivateSoloMaps && isPrivateSoloMap(mapId);
  }

  /** 关机换版本前告诉所有在线玩家 */
  announceShutdown(): void {
    for (const client of this.clients.values()) {
      this.safeSend(client, { type: 'server_updating' });
    }
  }

  getOnlineCount(): number {
    return this.clients.size;
  }

  /** Snapshot of all real online user IDs (read-only; offline mirrors are never registered here). */
  getOnlineUserIds(): Set<number> {
    return new Set<number>(this.userToConn.keys());
  }

  /** Snapshot of real online user IDs currently inside `mapId`. */
  getMapOnlineUserIds(mapId: MapId): Set<number> {
    const out = new Set<number>();
    if (this.isBlockedPrivateMap(mapId)) return out;
    const room = this.rooms.get(mapId);
    if (!room) return out;
    for (const connId of room) {
      const client = this.clients.get(connId);
      if (client?.state && client.mapId === mapId) {
        out.add(client.userId);
      }
    }
    return out;
  }

  getChannelOnlineCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const client of this.clients.values()) {
      const ch = client.serverName || DEFAULT_SERVER_NAME;
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
    return counts;
  }

  getOnlineUserIdsByChannel(): Map<string, Set<number>> {
    const byChannel = new Map<string, Set<number>>();
    for (const client of this.clients.values()) {
      const ch = client.serverName || DEFAULT_SERVER_NAME;
      let set = byChannel.get(ch);
      if (!set) {
        set = new Set<number>();
        byChannel.set(ch, set);
      }
      set.add(client.userId);
    }
    return byChannel;
  }

  getClientSlotIndex(connId: string): 0 | 1 | 2 | undefined {
    return this.clients.get(connId)?.slotIndex;
  }

  getUserPresence(userId: number): {
    online: boolean;
    mapId: MapId | null;
    serverName: string | null;
  } {
    const connId = this.userToConn.get(userId);
    if (!connId) {
      return { online: false, mapId: null, serverName: null };
    }
    const client = this.clients.get(connId);
    if (!client) {
      return { online: false, mapId: null, serverName: null };
    }
    return {
      online: true,
      mapId: client.mapId,
      serverName: client.serverName,
    };
  }

  sendToUser(userId: number, msg: ServerWsMessage): boolean {
    const connId = this.userToConn.get(userId);
    if (!connId) return false;
    const client = this.clients.get(connId);
    if (!client) return false;
    try {
      client.transport.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  private lookupVerifiedProfile(
    userId: number,
    slotIndex?: 0 | 1 | 2,
  ): VerifiedWsProfile | null {
    if (!this.resolveVerifiedProfile) return null;
    try {
      return this.resolveVerifiedProfile(userId, slotIndex);
    } catch {
      return null;
    }
  }

  private mergeEffectiveAvatar(
    verified: VerifiedWsProfile | null,
    incoming?: RemoteAvatar,
    current?: RemoteAvatar,
  ): RemoteAvatar {
    const base = verified
      ? sanitizeAvatar(verified.avatar)
      : current
        ? sanitizeAvatar(current)
        : sanitizeAvatar(incoming);

    if (!incoming) {
      return base;
    }

    const sanitizedIncoming = sanitizeAvatar(incoming);
    // Keep verified gender from DB when available so core identity fields cannot be spoofed
    const gender: 'M' | 'F' = verified ? base.gender : sanitizedIncoming.gender;

    // Allow freshly switched valid costume immediately without waiting for debounced DB save
    const incomingCostume =
      typeof incoming.costumeId === 'string' && COSTUMES_BY_ID[incoming.costumeId]
        ? incoming.costumeId
        : null;
    const costumeId = incomingCostume ?? base.costumeId;

    // Allow freshly switched valid follower species (or explicit null to hide follower)
    let followerSpeciesId: string | null = base.followerSpeciesId ?? null;
    let followerShiny = Boolean(base.followerShiny);
    if (incoming.followerSpeciesId === null) {
      followerSpeciesId = null;
      followerShiny = false;
    } else if (typeof incoming.followerSpeciesId === 'string') {
      if (SPECIES[incoming.followerSpeciesId]) {
        followerSpeciesId = incoming.followerSpeciesId;
        followerShiny =
          typeof incoming.followerShiny === 'boolean'
            ? incoming.followerShiny
            : Boolean(base.followerShiny);
      }
    } else if (
      incoming.followerSpeciesId === undefined &&
      typeof incoming.followerShiny === 'boolean' &&
      followerSpeciesId !== null
    ) {
      followerShiny = incoming.followerShiny;
    }

    return {
      gender,
      costumeId,
      followerSpeciesId,
      followerShiny: followerSpeciesId !== null ? followerShiny : false,
    };
  }

  getActiveConnIdForUser(userId: number): string | null {
    return this.userToConn.get(userId) ?? null;
  }

  getMapPlayers(mapId: MapId): RemotePlayerState[] {
    if (this.isBlockedPrivateMap(mapId)) return [];
    const room = this.rooms.get(mapId);
    if (!room) return [];
    const out: RemotePlayerState[] = [];
    for (const connId of room) {
      const client = this.clients.get(connId);
      if (client?.state && client.mapId === mapId) {
        out.push(clonePlayerState(client.state));
      }
    }
    return out;
  }

  evictUser(userId: number): boolean {
    const existingConnId = this.userToConn.get(userId);
    if (!existingConnId) return false;
    const oldClient = this.clients.get(existingConnId);
    this.removeClient(existingConnId);
    if (oldClient) {
      try {
        oldClient.transport.close(
          WS_CLOSE_REPLACED_BY_NEW_SESSION,
          'REPLACED_BY_NEW_SESSION',
        );
      } catch {
        // ignore transport close error on already-dead socket
      }
    }
    return true;
  }

  registerClient(connId: string, user: HubUserIdentity, transport: WsTransport): void {
    const existingConnId = this.userToConn.get(user.userId);
    if (existingConnId && existingConnId !== connId) {
      this.evictUser(user.userId);
    }

    // If the same connId is somehow re-registered, clean up any prior presence first
    if (this.clients.has(connId)) {
      this.removeClient(connId);
    }

    const nowMs = this.now();
    const verified = this.lookupVerifiedProfile(user.userId);
    const initialNickname = verified
      ? sanitizeNickname(verified.nickname)
      : sanitizeNickname(user.displayName);
    const initialAvatar: RemoteAvatar = verified
      ? sanitizeAvatar(verified.avatar)
      : {
          gender: 'M',
          costumeId: 'starter_cap',
          followerSpeciesId: null,
          followerShiny: false,
        };
    const initialServerName = verified?.serverName
      ? sanitizeServerName(verified.serverName)
      : null;

    const client: ClientRecord = {
      connId,
      userId: user.userId,
      playerId: `u_${user.userId}`,
      quwanId: user.quwanId,
      nickname: initialNickname,
      avatar: initialAvatar,
      hasLiveAvatar: false,
      serverName: initialServerName,
      slotIndex: undefined,
      lastChatAt: -Infinity,
      mapId: null,
      state: null,
      lastSeq: 0,
      lastSeenAt: nowMs,
      transport,
    };

    this.clients.set(connId, client);
    this.userToConn.set(user.userId, connId);
    this.safeSend(client, {
      type: 'welcome',
      playerId: client.playerId,
      serverTime: nowMs,
      buildId: this.buildId,
    });
  }

  touchActivity(connId: string): void {
    const client = this.clients.get(connId);
    if (!client) return;
    client.lastSeenAt = this.now();
  }

  handleMessage(connId: string, raw: string | Uint8Array | ClientWsMessage): void {
    const client = this.clients.get(connId);
    if (!client) return;

    const nowMs = this.now();
    client.lastSeenAt = nowMs;

    const msg: ClientWsMessage | null =
      typeof raw === 'string' || raw instanceof Uint8Array
        ? parseClientWsMessage(raw)
        : raw;

    if (!msg) {
      this.safeSend(client, {
        type: 'error',
        code: 'BAD_MESSAGE',
        message: '无效的联机消息格式',
      });
      return;
    }

    switch (msg.type) {
      case 'ping': {
        this.safeSend(client, {
          type: 'pong',
          ts: msg.ts,
          serverTime: nowMs,
        });
        return;
      }

      case 'join_map': {
        const prevMapId = client.mapId;
        const slotChanged = msg.slotIndex !== undefined && msg.slotIndex !== client.slotIndex;
        if (msg.slotIndex !== undefined) {
          client.slotIndex = msg.slotIndex;
        }
        const verified = this.lookupVerifiedProfile(client.userId, client.slotIndex);
        const effectiveNickname = verified
          ? sanitizeNickname(verified.nickname)
          : sanitizeNickname(msg.nickname);
        const effectiveAvatar = this.mergeEffectiveAvatar(
          verified,
          msg.avatar,
          slotChanged ? undefined : client.avatar,
        );
        const verifiedServer = verified?.serverName
          ? sanitizeServerName(verified.serverName)
          : null;
        const msgServer = msg.serverName ? sanitizeServerName(msg.serverName) : null;
        if (verifiedServer) {
          client.serverName = verifiedServer;
        } else if (msgServer) {
          client.serverName = msgServer;
        }

        client.nickname = effectiveNickname;
        client.avatar = { ...effectiveAvatar };
        client.hasLiveAvatar = true;

        // Optional strict solo-map isolation mode (home / manor)
        if (this.isBlockedPrivateMap(msg.mapId)) {
          if (prevMapId !== null) {
            this.leaveRoomOnly(client, prevMapId);
          }
          client.mapId = null;
          client.state = null;
          client.lastSeq = 0;

          this.safeSend(client, {
            type: 'map_snapshot',
            mapId: msg.mapId,
            players: [],
          });
          if (this.worldChatHistory.length > 0) {
            this.safeSend(client, {
              type: 'chat_history',
              channel: 'world',
              mapId: null,
              messages: this.worldChatHistory.map((m) => ({ ...m })),
            });
          }
          return;
        }

        const switchingMap = prevMapId !== null && prevMapId !== msg.mapId;
        const alreadyInTargetMap = prevMapId === msg.mapId && client.state !== null;

        if (switchingMap && prevMapId !== null) {
          this.leaveRoomOnly(client, prevMapId);
        }

        client.mapId = msg.mapId;
        client.lastSeq = 0;

        const nextState: RemotePlayerState = {
          playerId: client.playerId,
          quwanId: client.quwanId,
          nickname: effectiveNickname,
          mapId: msg.mapId,
          x: msg.x,
          y: msg.y,
          facing: msg.facing,
          dirY: msg.dirY,
          moving: msg.moving,
          avatar: { ...effectiveAvatar },
          seq: 0,
          updatedAt: nowMs,
        };
        client.state = nextState;

        let room = this.rooms.get(msg.mapId);
        if (!room) {
          room = new Set<string>();
          this.rooms.set(msg.mapId, room);
        }
        room.add(connId);

        // Send snapshot of all OTHER players in the target map
        const peers: RemotePlayerState[] = [];
        for (const peerConnId of room) {
          if (peerConnId === connId) continue;
          const peer = this.clients.get(peerConnId);
          if (peer?.state && peer.mapId === msg.mapId) {
            peers.push(clonePlayerState(peer.state));
          }
        }
        this.safeSend(client, {
          type: 'map_snapshot',
          mapId: msg.mapId,
          players: peers,
        });

        const mapHistory = this.mapChatHistory.get(msg.mapId);
        if (mapHistory && mapHistory.length > 0) {
          this.safeSend(client, {
            type: 'chat_history',
            channel: 'map',
            mapId: msg.mapId,
            messages: mapHistory.map((m) => ({ ...m })),
          });
        }
        if (this.worldChatHistory.length > 0) {
          this.safeSend(client, {
            type: 'chat_history',
            channel: 'world',
            mapId: null,
            messages: this.worldChatHistory.map((m) => ({ ...m })),
          });
        }

        // Notify peers in the target map
        if (alreadyInTargetMap) {
          this.broadcastToRoom(
            msg.mapId,
            connId,
            {
              type: 'player_updated',
              mapId: msg.mapId,
              player: clonePlayerState(nextState),
            },
          );
        } else {
          this.broadcastToRoom(
            msg.mapId,
            connId,
            {
              type: 'player_joined',
              mapId: msg.mapId,
              player: clonePlayerState(nextState),
            },
          );
        }
        return;
      }

      case 'move': {
        if (
          client.mapId === null ||
          this.isBlockedPrivateMap(client.mapId) ||
          this.isBlockedPrivateMap(msg.mapId) ||
          client.mapId !== msg.mapId ||
          !client.state
        ) {
          return;
        }
        if (msg.seq <= client.lastSeq) {
          return;
        }
        client.lastSeq = msg.seq;
        client.state.x = msg.x;
        client.state.y = msg.y;
        client.state.facing = msg.facing;
        client.state.dirY = msg.dirY;
        client.state.moving = msg.moving;
        client.state.seq = msg.seq;
        client.state.updatedAt = nowMs;

        this.broadcastToRoom(msg.mapId, connId, {
          type: 'player_moved',
          mapId: msg.mapId,
          playerId: client.playerId,
          x: msg.x,
          y: msg.y,
          facing: msg.facing,
          dirY: msg.dirY,
          moving: msg.moving,
          seq: msg.seq,
          serverTs: nowMs,
        });
        return;
      }

      case 'update_avatar': {
        const slotChanged = msg.slotIndex !== undefined && msg.slotIndex !== client.slotIndex;
        if (msg.slotIndex !== undefined) {
          client.slotIndex = msg.slotIndex;
        }
        const verified = this.lookupVerifiedProfile(client.userId, client.slotIndex);
        const effectiveNickname = verified
          ? sanitizeNickname(verified.nickname)
          : sanitizeNickname(msg.nickname);
        const effectiveAvatar = this.mergeEffectiveAvatar(
          verified,
          msg.avatar,
          slotChanged ? undefined : client.avatar,
        );
        const verifiedServer = verified?.serverName
          ? sanitizeServerName(verified.serverName)
          : null;
        const msgServer = msg.serverName ? sanitizeServerName(msg.serverName) : null;
        if (verifiedServer) {
          client.serverName = verifiedServer;
        } else if (msgServer) {
          client.serverName = msgServer;
        }

        client.nickname = effectiveNickname;
        client.avatar = { ...effectiveAvatar };
        client.hasLiveAvatar = true;
        if (client.mapId && !this.isBlockedPrivateMap(client.mapId) && client.state) {
          client.state.nickname = effectiveNickname;
          client.state.avatar = { ...effectiveAvatar };
          client.state.updatedAt = nowMs;
          this.broadcastToRoom(client.mapId, connId, {
            type: 'player_updated',
            mapId: client.mapId,
            player: clonePlayerState(client.state),
          });
        }
        return;
      }

      case 'leave_map': {
        if (client.mapId === msg.mapId) {
          this.leaveRoomOnly(client, msg.mapId);
          client.mapId = null;
          client.state = null;
          client.lastSeq = 0;
        }
        return;
      }

      case 'set_presence': {
        const slotChanged = msg.slotIndex !== undefined && msg.slotIndex !== client.slotIndex;
        if (msg.slotIndex !== undefined) {
          client.slotIndex = msg.slotIndex;
        }
        const verified = this.lookupVerifiedProfile(client.userId, client.slotIndex);
        if (verified) {
          client.nickname = sanitizeNickname(verified.nickname);
          if (slotChanged || !client.hasLiveAvatar) {
            client.avatar = sanitizeAvatar(verified.avatar);
            client.hasLiveAvatar = false;
          }
        }
        const verifiedServer = verified?.serverName
          ? sanitizeServerName(verified.serverName)
          : null;
        const msgServer = msg.serverName ? sanitizeServerName(msg.serverName) : null;
        if (verifiedServer) {
          client.serverName = verifiedServer;
        } else if (msgServer) {
          client.serverName = msgServer;
        }
        if (this.worldChatHistory.length > 0) {
          this.safeSend(client, {
            type: 'chat_history',
            channel: 'world',
            mapId: null,
            messages: this.worldChatHistory.map((m) => ({ ...m })),
          });
        }
        return;
      }

      case 'chat_send': {
        const sanitizedText = sanitizeChatText(msg.text);
        if (!sanitizedText) {
          this.safeSend(client, {
            type: 'error',
            code: 'EMPTY_CHAT',
            message: '说点什么再发送吧～',
          });
          return;
        }
        if (nowMs - client.lastChatAt < CHAT_COOLDOWN_MS) {
          this.safeSend(client, {
            type: 'error',
            code: 'CHAT_RATE_LIMITED',
            message: '发言太快啦，稍等 2 秒再说吧～',
          });
          return;
        }
        if (msg.channel === 'map' && (client.mapId === null || this.isBlockedPrivateMap(client.mapId))) {
          this.safeSend(client, {
            type: 'error',
            code: 'NOT_IN_MAP',
            message: '进入公共场景后才能在当前地图发言哦～',
          });
          return;
        }

        client.lastChatAt = nowMs;
        this.chatSeq += 1;
        const payload: ChatMessagePayload = {
          id: `chat_${nowMs}_${this.chatSeq}`,
          channel: msg.channel,
          mapId: msg.channel === 'map' ? client.mapId : null,
          senderPlayerId: client.playerId,
          senderQuwanId: client.quwanId,
          senderNickname: client.nickname,
          text: sanitizedText,
          sentAt: nowMs,
        };

        if (msg.channel === 'world') {
          this.worldChatHistory.push(payload);
          if (this.worldChatHistory.length > WORLD_CHAT_HISTORY_LIMIT) {
            this.worldChatHistory.shift();
          }
          const serverMsg: ServerWsMessage = { type: 'chat_message', message: payload };
          for (const peer of this.clients.values()) {
            this.safeSend(peer, serverMsg);
          }
        } else if (client.mapId !== null && !this.isBlockedPrivateMap(client.mapId)) {
          let hist = this.mapChatHistory.get(client.mapId);
          if (!hist) {
            hist = [];
            this.mapChatHistory.set(client.mapId, hist);
          }
          hist.push(payload);
          if (hist.length > MAP_CHAT_HISTORY_LIMIT) {
            hist.shift();
          }
          const serverMsg: ServerWsMessage = { type: 'chat_message', message: payload };
          const room = this.rooms.get(client.mapId);
          if (room) {
            for (const peerConnId of room) {
              const peer = this.clients.get(peerConnId);
              if (peer) {
                this.safeSend(peer, serverMsg);
              }
            }
          }
        }
        return;
      }
    }
  }

  removeClient(connId: string): boolean {
    const client = this.clients.get(connId);
    if (!client) return false;

    this.clients.delete(connId);
    if (this.userToConn.get(client.userId) === connId) {
      this.userToConn.delete(client.userId);
    }

    if (client.mapId !== null) {
      this.leaveRoomOnly(client, client.mapId);
      client.mapId = null;
      client.state = null;
    }

    return true;
  }

  evictTimedOut(heartbeatTimeoutMs: number): string[] {
    const nowMs = this.now();
    const evicted: string[] = [];
    for (const client of Array.from(this.clients.values())) {
      if (nowMs - client.lastSeenAt >= heartbeatTimeoutMs) {
        const connId = client.connId;
        this.removeClient(connId);
        evicted.push(connId);
        try {
          client.transport.close(WS_CLOSE_HEARTBEAT_TIMEOUT, 'HEARTBEAT_TIMEOUT');
        } catch {
          // ignore close errors
        }
      }
    }
    return evicted;
  }

  private leaveRoomOnly(client: ClientRecord, mapId: MapId): void {
    const room = this.rooms.get(mapId);
    if (!room) return;
    const removed = room.delete(client.connId);
    if (room.size === 0) {
      this.rooms.delete(mapId);
    }
    if (removed) {
      this.broadcastToRoom(mapId, client.connId, {
        type: 'player_left',
        mapId,
        playerId: client.playerId,
      });
    }
  }

  private broadcastToRoom(
    mapId: MapId,
    excludeConnId: string,
    message: ServerWsMessage,
  ): void {
    const room = this.rooms.get(mapId);
    if (!room) return;
    for (const peerConnId of room) {
      if (peerConnId === excludeConnId) continue;
      const peer = this.clients.get(peerConnId);
      if (peer) {
        this.safeSend(peer, message);
      }
    }
  }

  private safeSend(client: ClientRecord, message: ServerWsMessage): void {
    try {
      client.transport.send(message);
    } catch {
      // Transport failure will trigger close/error cleanup
    }
  }
}
