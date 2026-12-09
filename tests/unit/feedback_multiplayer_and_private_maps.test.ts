/**
 * 《少年精灵王》反馈箱全量修复回归测试 — 私密空间隔离、远端跟随外观同步、远端平滑移动插值
 * 覆盖 Feedback #2 与 #21 及举一反三项。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isPrivateSoloMap,
  PRIVATE_SOLO_MAPS,
  type ServerWsMessage,
} from '../../shared/protocol.ts';
import { WorldPresenceHub, type WsTransport } from '../../server/wsHub.ts';
import {
  pushRemoteSample,
  REMOTE_INTERP_DELAY_MS,
  REMOTE_MAX_EXTRAPOLATE_PX,
  REMOTE_TELEPORT_SNAP_PX,
  sampleRemotePosition,
  type RemotePositionSample,
} from '../../src/engine/multiplayer.ts';

function makeMockTransport(inbox: ServerWsMessage[]): WsTransport {
  return {
    send(msg) {
      inbox.push(msg);
    },
    close() {
      // noop
    },
  };
}

describe('Feedback #2 — 小屋与庄园私密单人空间隔离', () => {
  test('PRIVATE_SOLO_MAPS 统一包含 home 与 manor，且公共场景为 false', () => {
    assert.equal(PRIVATE_SOLO_MAPS.has('home'), true);
    assert.equal(PRIVATE_SOLO_MAPS.has('manor'), true);
    assert.equal(isPrivateSoloMap('home'), true);
    assert.equal(isPrivateSoloMap('manor'), true);
    assert.equal(isPrivateSoloMap('shanbei'), false);
    assert.equal(isPrivateSoloMap('route11'), false);
    assert.equal(isPrivateSoloMap('eco_ice'), false);
    assert.equal(isPrivateSoloMap(null), false);
  });

  test('WorldPresenceHub 开启 enforcePrivateSoloMaps 时，home 与 manor 严格互不可见且保持世界聊天在线', () => {
    let nowMs = 10_000;
    const hub = new WorldPresenceHub({
      now: () => nowMs,
      enforcePrivateSoloMaps: true,
    });

    const inboxA: ServerWsMessage[] = [];
    const inboxB: ServerWsMessage[] = [];
    hub.registerClient('cA', { userId: 1, quwanId: '10000001', displayName: '甲' }, makeMockTransport(inboxA));
    hub.registerClient('cB', { userId: 2, quwanId: '10000002', displayName: '乙' }, makeMockTransport(inboxB));
    inboxA.length = 0;
    inboxB.length = 0;

    // 两人同时尝试进入 home 和 manor，均应获得空快照且互不广播 player_joined / player_moved
    for (const privMap of ['home', 'manor'] as const) {
      inboxA.length = 0;
      inboxB.length = 0;
      hub.handleMessage('cA', {
        type: 'join_map',
        mapId: privMap,
        x: 200,
        y: 300,
        facing: 'right',
        dirY: 'f',
        moving: false,
        nickname: '甲',
        avatar: { gender: 'M', costumeId: 'starter_cap', followerSpeciesId: 'huobaotu', followerShiny: true },
      });
      hub.handleMessage('cB', {
        type: 'join_map',
        mapId: privMap,
        x: 240,
        y: 300,
        facing: 'left',
        dirY: 'f',
        moving: false,
        nickname: '乙',
        avatar: { gender: 'F', costumeId: 'starter_cap', followerSpeciesId: 'youyalu', followerShiny: false },
      });

      const snapA = inboxA.find((m) => m.type === 'map_snapshot');
      const snapB = inboxB.find((m) => m.type === 'map_snapshot');
      assert.ok(snapA && snapA.type === 'map_snapshot');
      assert.ok(snapB && snapB.type === 'map_snapshot');
      assert.equal(snapA.players.length, 0);
      assert.equal(snapB.players.length, 0);
      assert.equal(inboxA.some((m) => m.type === 'player_joined'), false);
      assert.equal(inboxB.some((m) => m.type === 'player_joined'), false);
      assert.equal(hub.getMapPlayers(privMap).length, 0);
    }

    // 甲从公共扇贝镇回到庄园 -> 乙在扇贝镇收到 player_left，甲仍在线收发世界聊天
    hub.handleMessage('cA', {
      type: 'join_map',
      mapId: 'shanbei',
      x: 300,
      y: 360,
      facing: 'right',
      dirY: 'f',
      moving: false,
      nickname: '甲',
      avatar: { gender: 'M', costumeId: 'starter_cap' },
    });
    hub.handleMessage('cB', {
      type: 'join_map',
      mapId: 'shanbei',
      x: 340,
      y: 360,
      facing: 'left',
      dirY: 'f',
      moving: false,
      nickname: '乙',
      avatar: { gender: 'F', costumeId: 'starter_cap' },
    });
    inboxB.length = 0;

    hub.handleMessage('cA', {
      type: 'join_map',
      mapId: 'manor',
      x: 200,
      y: 300,
      facing: 'right',
      dirY: 'f',
      moving: false,
      nickname: '甲',
      avatar: { gender: 'M', costumeId: 'starter_cap' },
    });
    assert.ok(inboxB.some((m) => m.type === 'player_left' && m.playerId === 'u_1'));

    nowMs += 3000;
    inboxB.length = 0;
    hub.handleMessage('cA', { type: 'chat_send', channel: 'world', text: '在庄园也能发世界消息' });
    assert.ok(inboxB.some((m) => m.type === 'chat_message' && m.message.channel === 'world'));
  });
});

describe('Feedback #21 — 远端跟随宠物实时同步与防伪造 + 快照平滑插值', () => {
  test('update_avatar 立即广播有效的新跟随精灵/异色/服装，不被陈旧 DB 覆盖，同时拦截非法物种/服装 ID', () => {
    const hub = new WorldPresenceHub({
      resolveVerifiedProfile: (userId) => ({
        nickname: userId === 1 ? '认证甲' : '认证乙',
        serverName: '0001 源深镇',
        avatar: {
          gender: 'M',
          costumeId: 'starter_cap',
          followerSpeciesId: 'youyalu',
          followerShiny: false,
        },
      }),
    });

    const inboxA: ServerWsMessage[] = [];
    const inboxB: ServerWsMessage[] = [];
    hub.registerClient('cA', { userId: 1, quwanId: '10000001', displayName: '甲' }, makeMockTransport(inboxA));
    hub.registerClient('cB', { userId: 2, quwanId: '10000002', displayName: '乙' }, makeMockTransport(inboxB));

    hub.handleMessage('cA', {
      type: 'join_map',
      mapId: 'shanbei',
      x: 300,
      y: 360,
      facing: 'right',
      dirY: 'f',
      moving: false,
      nickname: '伪造名',
      avatar: { gender: 'F', costumeId: 'starter_cap', followerSpeciesId: 'youyalu', followerShiny: false },
    });
    hub.handleMessage('cB', {
      type: 'join_map',
      mapId: 'shanbei',
      x: 360,
      y: 360,
      facing: 'left',
      dirY: 'f',
      moving: false,
      nickname: '乙',
      avatar: { gender: 'F', costumeId: 'starter_cap', followerSpeciesId: null, followerShiny: false },
    });
    inboxB.length = 0;

    // 甲立即切换成异色炎晶兔 + 服装，此时 DB 尚未防抖落盘（resolveVerifiedProfile 仍返回旧的 youyalu）
    hub.handleMessage('cA', {
      type: 'update_avatar',
      nickname: '伪造名2',
      avatar: {
        gender: 'F', // 应保持 DB 认证性别 'M'
        costumeId: 'cool_guy',
        followerSpeciesId: 'yanjingtu',
        followerShiny: true,
      },
    });

    const updated = inboxB.find((m) => m.type === 'player_updated');
    assert.ok(updated && updated.type === 'player_updated');
    assert.equal(updated.player.nickname, '认证甲');
    assert.equal(updated.player.avatar.gender, 'M');
    assert.equal(updated.player.avatar.costumeId, 'cool_guy');
    assert.equal(updated.player.avatar.followerSpeciesId, 'yanjingtu');
    assert.equal(updated.player.avatar.followerShiny, true);

    // 传入非法物种和非法服装应安全回退至已验证值
    inboxB.length = 0;
    hub.handleMessage('cA', {
      type: 'update_avatar',
      nickname: '认证甲',
      avatar: {
        gender: 'M',
        costumeId: 'nonexistent_costume_xyz',
        followerSpeciesId: 'nonexistent_species_xyz',
        followerShiny: true,
      },
    });
    const sanitized = inboxB.find((m) => m.type === 'player_updated');
    assert.ok(sanitized && sanitized.type === 'player_updated');
    assert.equal(sanitized.player.avatar.costumeId, 'starter_cap');
    assert.equal(sanitized.player.avatar.followerSpeciesId, 'youyalu');
  });

  test('pushRemoteSample / sampleRemotePosition：连续单调平滑插值、受控外推、瞬移捕捉', () => {
    const buf: RemotePositionSample[] = [];
    // 模拟 200 px/s 匀速移动，抖动发包间隔 65ms / 95ms / 120ms
    pushRemoteSample(buf, { t: 1000, x: 100, y: 200, facing: 'right', dirY: 'f', moving: true, seq: 1 });
    pushRemoteSample(buf, { t: 1065, x: 113, y: 200, facing: 'right', dirY: 'f', moving: true, seq: 2 });
    pushRemoteSample(buf, { t: 1160, x: 132, y: 200, facing: 'right', dirY: 'f', moving: true, seq: 3 });
    pushRemoteSample(buf, { t: 1280, x: 156, y: 200, facing: 'right', dirY: 'f', moving: true, seq: 4 });

    let prevX = -Infinity;
    for (let now = 1000 + REMOTE_INTERP_DELAY_MS; now <= 1280 + REMOTE_INTERP_DELAY_MS; now += 16) {
      const pose = sampleRemotePosition(buf, now);
      assert.ok(pose !== null);
      assert.ok(pose.x >= prevX - 1e-6, `插值发生倒退: ${pose.x} < ${prevX} at t=${now}`);
      prevX = pose.x;
    }
    assert.ok(prevX >= 154 && prevX <= 158, `终点位置偏差过大: ${prevX}`);

    // 稍微丢包延迟时外推受控不超过 REMOTE_MAX_EXTRAPOLATE_PX
    const extrap = sampleRemotePosition(buf, 1280 + REMOTE_INTERP_DELAY_MS + 500);
    assert.ok(extrap !== null);
    assert.ok(extrap.x - 156 <= REMOTE_MAX_EXTRAPOLATE_PX + 0.1);

    // 超过 REMOTE_TELEPORT_SNAP_PX 的跨屏瞬移直接清空缓冲瞬移到位
    const snapped = pushRemoteSample(buf, {
      t: 1400,
      x: 156 + REMOTE_TELEPORT_SNAP_PX + 80,
      y: 200,
      facing: 'right',
      dirY: 'f',
      moving: false,
      seq: 5,
    });
    assert.equal(snapped, true);
    assert.equal(buf.length, 1);
  });
});
