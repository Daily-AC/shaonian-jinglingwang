/**
 * 《少年精灵王》L4 确定性仿真测试（DST, Deterministic Simulation Testing）
 * 使用确定性虚拟时钟 + mulberry32 伪随机数生成器，单线程模拟 WorldPresenceHub 生命周期与极端交错时序。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { MapId } from '../../src/data/types.ts';
import type { RemotePlayerState, ServerWsMessage } from '../../shared/protocol.ts';
import { VALID_MAP_IDS } from '../../shared/protocol.ts';
import {
  WorldPresenceHub,
  WS_CLOSE_HEARTBEAT_TIMEOUT,
  WS_CLOSE_REPLACED_BY_NEW_SESSION,
  type WsTransport,
} from '../../server/wsHub.ts';

const ALL_MAPS_ARR: MapId[] = Array.from(VALID_MAP_IDS);

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SimClient {
  connId: string;
  userId: number;
  playerId: string;
  quwanId: string;
  displayName: string;
  costumeId: string;
  mapId: MapId | null;
  seq: number;
  lastHeartbeatAt: number;
  silent: boolean;
  closed: boolean;
  closeCode: number | null;
  inbox: ServerWsMessage[];
  peers: Map<string, RemotePlayerState>;
  leftCountOnCurrentMap: Map<string, number>;
}

function deliverMessages(clients: Map<string, SimClient>): void {
  for (const client of clients.values()) {
    if (client.closed) {
      client.inbox.length = 0;
      continue;
    }
    while (client.inbox.length > 0) {
      const msg = client.inbox.shift();
      if (!msg) continue;
      switch (msg.type) {
        case 'welcome':
          assert.equal(msg.playerId, client.playerId);
          break;
        case 'map_snapshot':
          if (client.mapId === msg.mapId) {
            client.peers.clear();
            client.leftCountOnCurrentMap.clear();
            for (const p of msg.players) {
              assert.notEqual(p.playerId, client.playerId, 'map_snapshot 不得包含自己');
              assert.equal(client.peers.has(p.playerId), false, 'map_snapshot 存在重复玩家');
              client.peers.set(p.playerId, p);
            }
          }
          break;
        case 'player_joined':
          if (client.mapId === msg.mapId) {
            assert.notEqual(msg.player.playerId, client.playerId);
            client.peers.set(msg.player.playerId, msg.player);
            client.leftCountOnCurrentMap.delete(msg.player.playerId);
          }
          break;
        case 'player_moved':
          if (client.mapId === msg.mapId) {
            const peer = client.peers.get(msg.playerId);
            assert.ok(peer, `收到未知同图玩家移动消息: ${msg.playerId}`);
            peer.x = msg.x;
            peer.y = msg.y;
            peer.facing = msg.facing;
            peer.dirY = msg.dirY;
            peer.moving = msg.moving;
            peer.seq = msg.seq;
          }
          break;
        case 'player_updated':
          if (client.mapId === msg.mapId) {
            client.peers.set(msg.player.playerId, msg.player);
          }
          break;
        case 'player_left':
          if (client.mapId === msg.mapId) {
            const prevLeftCount = client.leftCountOnCurrentMap.get(msg.playerId) ?? 0;
            assert.equal(prevLeftCount, 0, `${msg.playerId} 在同图重复收到 player_left`);
            assert.equal(
              client.peers.has(msg.playerId),
              true,
              `${msg.playerId} 未在本地视野却收到 player_left`,
            );
            client.leftCountOnCurrentMap.set(msg.playerId, prevLeftCount + 1);
            client.peers.delete(msg.playerId);
          }
          break;
        case 'pong':
        case 'error':
          break;
      }
    }
  }
}

function assertHubInvariants(
  hub: WorldPresenceHub,
  simClients: Map<string, SimClient>,
): void {
  const activeClients = Array.from(simClients.values()).filter((c) => !c.closed);
  assert.equal(hub.getOnlineCount(), activeClients.length, '在线连接总数与仿真状态一致');

  // 不变量 1 & 2：每个用户最多 1 个活跃连接；每张地图无重复玩家或幽灵玩家
  const seenUsers = new Set<number>();
  for (const c of activeClients) {
    assert.equal(seenUsers.has(c.userId), false, `用户 ${c.userId} 存在双活连接`);
    seenUsers.add(c.userId);
    assert.equal(hub.getActiveConnIdForUser(c.userId), c.connId);
  }

  for (const mapId of ALL_MAPS_ARR) {
    const players = hub.getMapPlayers(mapId);
    const seenPlayerIds = new Set<string>();
    for (const p of players) {
      assert.equal(seenPlayerIds.has(p.playerId), false, `地图 ${mapId} 存在重复玩家 ${p.playerId}`);
      seenPlayerIds.add(p.playerId);
      const owner = activeClients.find((c) => c.playerId === p.playerId);
      assert.ok(owner, `地图 ${mapId} 存在已断线幽灵 ${p.playerId}`);
      assert.equal(owner.mapId, mapId, `玩家 ${p.playerId} 跨图幽灵残留`);
    }
  }

  // 不变量 3：每个活跃客户端的本地同图视野严格等于 Hub 地面真值
  for (const c of activeClients) {
    if (!c.mapId) continue;
    const expectedPeers = hub
      .getMapPlayers(c.mapId)
      .filter((p) => p.playerId !== c.playerId);

    assert.equal(
      c.peers.size,
      expectedPeers.length,
      `客户端 ${c.connId} (${c.mapId}) 视野人数=${c.peers.size}，Hub 真值=${expectedPeers.length}`,
    );

    for (const exp of expectedPeers) {
      const got = c.peers.get(exp.playerId);
      assert.ok(got, `客户端 ${c.connId} 缺少同图玩家 ${exp.playerId}`);
      assert.equal(got.x, exp.x);
      assert.equal(got.y, exp.y);
      assert.equal(got.facing, exp.facing);
      assert.equal(got.dirY, exp.dirY);
      assert.equal(got.moving, exp.moving);
      assert.equal(got.nickname, exp.nickname);
      assert.equal(got.avatar.costumeId, exp.avatar.costumeId);
    }
  }
}

describe('L4 DST：WorldPresenceHub 确定性仿真与核心不变量', () => {
  const HEARTBEAT_TIMEOUT_MS = 45_000;
  const SEEDS = [20130415, 20140904, 33377160, 10082014, 99887766];

  for (const seed of SEEDS) {
    test(`确定性仿真（seed=${seed}，500 ticks）：零重影、零幽灵、全量同图状态一致`, () => {
      const rng = mulberry32(seed);
      let nowMs = 1_000_000;
      let connSeq = 0;

      const hub = new WorldPresenceHub({ now: () => nowMs });
      const clients = new Map<string, SimClient>();
      const userPoolSize = 12;

      const openConnection = (userId: number): SimClient => {
        connSeq += 1;
        const connId = `c_${connSeq}`;
        const client: SimClient = {
          connId,
          userId,
          playerId: `u_${userId}`,
          quwanId: String(10000000 + userId),
          displayName: `玩家${userId}`,
          costumeId: userId % 2 === 0 ? 'starter_cap' : 'cute_duck',
          mapId: null,
          seq: 0,
          lastHeartbeatAt: nowMs,
          silent: false,
          closed: false,
          closeCode: null,
          inbox: [],
          peers: new Map(),
          leftCountOnCurrentMap: new Map(),
        };

        const transport: WsTransport = {
          send: (msg) => {
            if (!client.closed) {
              client.inbox.push(msg);
            }
          },
          close: (code) => {
            client.closed = true;
            client.closeCode = code ?? 1000;
          },
        };

        // 如果该用户已有连接，旧连接将被 hub 以 4001 顶号
        const prevActive = Array.from(clients.values()).find(
          (c) => !c.closed && c.userId === userId,
        );
        clients.set(connId, client);
        hub.registerClient(
          connId,
          { userId, quwanId: client.quwanId, displayName: client.displayName },
          transport,
        );
        if (prevActive) {
          assert.equal(prevActive.closed, true);
          assert.equal(prevActive.closeCode, WS_CLOSE_REPLACED_BY_NEW_SESSION);
          clients.delete(prevActive.connId);
        }
        return client;
      };

      for (let tick = 0; tick < 500; tick++) {
        // 每 tick 推进确定性虚拟时间 100ms~4000ms
        nowMs += 100 + Math.floor(rng() * 3900);

        // 非静默连接定期发心跳 ping，模拟正常在线心跳
        for (const c of clients.values()) {
          if (!c.closed && !c.silent && nowMs - c.lastHeartbeatAt >= 15_000) {
            c.lastHeartbeatAt = nowMs;
            hub.handleMessage(c.connId, { type: 'ping', ts: nowMs });
          }
        }

        // 执行随机动作：上线/顶号重连/入图/移动/切图/换装/静默掉心跳/下线
        const op = rng();
        const activeList = Array.from(clients.values()).filter((c) => !c.closed);

        if (op < 0.16 || activeList.length === 0) {
          const userId = 1 + Math.floor(rng() * userPoolSize);
          const client = openConnection(userId);
          const targetMap = ALL_MAPS_ARR[Math.floor(rng() * 4)] ?? 'home';
          client.mapId = targetMap;
          client.lastHeartbeatAt = nowMs;
          hub.handleMessage(client.connId, {
            type: 'join_map',
            mapId: targetMap,
            x: Math.floor(rng() * 960),
            y: Math.floor(rng() * 560),
            facing: rng() < 0.5 ? 'left' : 'right',
            dirY: rng() < 0.5 ? 'f' : 'b',
            moving: false,
            nickname: client.displayName,
            avatar: { gender: userId % 2 === 0 ? 'M' : 'F', costumeId: client.costumeId },
          });
        } else if (op < 0.52) {
          const c = activeList[Math.floor(rng() * activeList.length)];
          if (c && c.mapId && !c.silent) {
            c.seq += 1;
            c.lastHeartbeatAt = nowMs;
            hub.handleMessage(c.connId, {
              type: 'move',
              mapId: c.mapId,
              x: Math.floor(rng() * 1200) - 100, // 含越界坐标测试夹紧
              y: Math.floor(rng() * 800) - 100,
              facing: rng() < 0.5 ? 'left' : 'right',
              dirY: rng() < 0.5 ? 'f' : 'b',
              moving: rng() < 0.7,
              seq: c.seq,
            });
          }
        } else if (op < 0.68) {
          const c = activeList[Math.floor(rng() * activeList.length)];
          if (c && !c.silent) {
            const nextMap = ALL_MAPS_ARR[Math.floor(rng() * 4)] ?? 'shanbei';
            c.mapId = nextMap;
            c.peers.clear();
            c.leftCountOnCurrentMap.clear();
            c.lastHeartbeatAt = nowMs;
            hub.handleMessage(c.connId, {
              type: 'join_map',
              mapId: nextMap,
              x: Math.floor(rng() * 960),
              y: Math.floor(rng() * 560),
              facing: 'right',
              dirY: 'f',
              moving: false,
              nickname: c.displayName,
              avatar: { gender: 'M', costumeId: c.costumeId },
            });
          }
        } else if (op < 0.78) {
          const c = activeList[Math.floor(rng() * activeList.length)];
          if (c && !c.silent) {
            c.costumeId = c.costumeId === 'cool_guy' ? 'sprite_knight' : 'cool_guy';
            c.lastHeartbeatAt = nowMs;
            hub.handleMessage(c.connId, {
              type: 'update_avatar',
              nickname: `${c.displayName}_新`,
              avatar: { gender: 'M', costumeId: c.costumeId },
            });
          }
        } else if (op < 0.88) {
          // 模拟突然失联（停止心跳）
          const c = activeList[Math.floor(rng() * activeList.length)];
          if (c) {
            c.silent = true;
          }
        } else {
          // 正常断开连接
          const c = activeList[Math.floor(rng() * activeList.length)];
          if (c) {
            hub.removeClient(c.connId);
            c.closed = true;
            c.closeCode = 1000;
            clients.delete(c.connId);
          }
        }

        // 执行心跳超时清扫
        const evicted = hub.evictTimedOut(HEARTBEAT_TIMEOUT_MS);
        for (const evId of evicted) {
          const ev = clients.get(evId);
          if (ev) {
            assert.equal(ev.closed, true);
            assert.equal(ev.closeCode, WS_CLOSE_HEARTBEAT_TIMEOUT);
            clients.delete(evId);
          }
        }

        deliverMessages(clients);
        assertHubInvariants(hub, clients);
      }
    });
  }

  test('乱序 seq、跨图伪造移动与心跳超时精确单次 player_left 边界验证', () => {
    let nowMs = 500_000;
    const hub = new WorldPresenceHub({ now: () => nowMs });
    const inboxA: ServerWsMessage[] = [];
    const inboxB: ServerWsMessage[] = [];
    let closedB: number | null = null;

    hub.registerClient(
      'cA',
      { userId: 1, quwanId: '10000001', displayName: '甲' },
      { send: (m) => inboxA.push(m), close: () => {} },
    );
    hub.registerClient(
      'cB',
      { userId: 2, quwanId: '10000002', displayName: '乙' },
      {
        send: (m) => inboxB.push(m),
        close: (code) => {
          closedB = code ?? 1000;
        },
      },
    );

    hub.handleMessage('cA', {
      type: 'join_map',
      mapId: 'home',
      x: 100,
      y: 200,
      facing: 'right',
      dirY: 'f',
      moving: false,
      nickname: '甲',
      avatar: { gender: 'M', costumeId: 'starter_cap' },
    });
    hub.handleMessage('cB', {
      type: 'join_map',
      mapId: 'home',
      x: 300,
      y: 200,
      facing: 'left',
      dirY: 'f',
      moving: false,
      nickname: '乙',
      avatar: { gender: 'F', costumeId: 'cute_duck' },
    });
    inboxA.length = 0;

    // 乱序 seq（10 -> 8 -> 10）与错误 mapId（shanbei）必须被忽略
    hub.handleMessage('cB', {
      type: 'move',
      mapId: 'home',
      x: 310,
      y: 210,
      facing: 'right',
      dirY: 'f',
      moving: true,
      seq: 10,
    });
    hub.handleMessage('cB', {
      type: 'move',
      mapId: 'home',
      x: 999,
      y: 999,
      facing: 'left',
      dirY: 'b',
      moving: false,
      seq: 8,
    });
    hub.handleMessage('cB', {
      type: 'move',
      mapId: 'home',
      x: 888,
      y: 888,
      facing: 'left',
      dirY: 'b',
      moving: false,
      seq: 10,
    });
    hub.handleMessage('cB', {
      type: 'move',
      mapId: 'shanbei',
      x: 123,
      y: 123,
      facing: 'left',
      dirY: 'f',
      moving: true,
      seq: 11,
    });

    const movedEvents = inboxA.filter((m) => m.type === 'player_moved');
    assert.equal(movedEvents.length, 1);
    assert.equal(movedEvents[0]?.x, 310);

    // 仅甲续命心跳，乙超时 45_000ms -> 乙被驱逐且甲恰好收到 1 次 player_left
    nowMs += 30_000;
    hub.handleMessage('cA', { type: 'ping', ts: nowMs });
    assert.deepEqual(hub.evictTimedOut(45_000), []);

    nowMs += 15_000;
    inboxA.length = 0;
    const evicted = hub.evictTimedOut(45_000);
    assert.deepEqual(evicted, ['cB']);
    assert.equal(closedB, WS_CLOSE_HEARTBEAT_TIMEOUT);
    assert.equal(hub.getMapPlayers('home').length, 1);

    const leftEvents = inboxA.filter((m) => m.type === 'player_left');
    assert.deepEqual(leftEvents, [{ type: 'player_left', mapId: 'home', playerId: 'u_2' }]);

    // 再次调用 evictTimedOut 与 removeClient 均不得产生重复事件
    assert.deepEqual(hub.evictTimedOut(45_000), []);
    assert.equal(hub.removeClient('cB'), false);
  });
});
