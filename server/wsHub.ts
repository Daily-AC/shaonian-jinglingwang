import type { MapId } from '../src/data/types.ts';
import type {
  ClientWsMessage,
  RemoteAvatar,
  RemotePlayerState,
  ServerWsMessage,
} from '../shared/protocol.ts';
import {
  parseClientWsMessage,
  sanitizeNickname,
} from '../shared/protocol.ts';

export const WS_CLOSE_HEARTBEAT_TIMEOUT = 4000;
export const WS_CLOSE_REPLACED_BY_NEW_SESSION = 4001;

export interface WsTransport {
  send(msg: ServerWsMessage): void;
  close(code?: number, reason?: string): void;
}

export interface HubUserIdentity {
  userId: number;
  quwanId: string;
  displayName: string;
}

interface ClientRecord {
  connId: string;
  userId: number;
  playerId: string;
  quwanId: string;
  nickname: string;
  avatar: RemoteAvatar;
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
  private readonly clients = new Map<string, ClientRecord>();
  private readonly userToConn = new Map<number, string>();
  private readonly rooms = new Map<MapId, Set<string>>();

  constructor(options?: { now?: () => number; buildId?: string | null }) {
    this.now = options?.now ?? Date.now;
    this.buildId = options?.buildId ?? null;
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

  getActiveConnIdForUser(userId: number): string | null {
    return this.userToConn.get(userId) ?? null;
  }

  getMapPlayers(mapId: MapId): RemotePlayerState[] {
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
    const client: ClientRecord = {
      connId,
      userId: user.userId,
      playerId: `u_${user.userId}`,
      quwanId: user.quwanId,
      nickname: sanitizeNickname(user.displayName),
      avatar: {
        gender: 'M',
        costumeId: 'starter_cap',
        followerSpeciesId: null,
        followerShiny: false,
      },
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
        const switchingMap = prevMapId !== null && prevMapId !== msg.mapId;
        const alreadyInTargetMap = prevMapId === msg.mapId && client.state !== null;

        if (switchingMap && prevMapId !== null) {
          this.leaveRoomOnly(client, prevMapId);
        }

        client.mapId = msg.mapId;
        client.nickname = msg.nickname;
        client.avatar = { ...msg.avatar };
        client.lastSeq = 0;

        const nextState: RemotePlayerState = {
          playerId: client.playerId,
          quwanId: client.quwanId,
          nickname: msg.nickname,
          mapId: msg.mapId,
          x: msg.x,
          y: msg.y,
          facing: msg.facing,
          dirY: msg.dirY,
          moving: msg.moving,
          avatar: { ...msg.avatar },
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
        if (client.mapId !== msg.mapId || !client.state) {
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
        client.nickname = msg.nickname;
        client.avatar = { ...msg.avatar };
        if (client.mapId && client.state) {
          client.state.nickname = msg.nickname;
          client.state.avatar = { ...msg.avatar };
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
