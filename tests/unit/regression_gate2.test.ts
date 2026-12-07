/**
 * 《少年精灵王》Gate 2 回归单元测试（L1）：
 * 1. validateSaveSlotPayload 拒绝缺少 daily / stats / storage / seenSpecies / caughtSpecies 的残缺存档。
 * 2. WorldPresenceHub 在 join_map 后拒绝 seq: 0 的 move 包，仅放行 seq >= 1。
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { validateSaveSlotPayload } from '../../shared/protocol.ts';
import type { ServerWsMessage } from '../../shared/protocol.ts';
import { WorldPresenceHub } from '../../server/wsHub.ts';
import { createFreshSave } from '../../src/engine/save.ts';

describe('Gate 2 回归 L1：残缺存档校验 & WS seq=0 拒绝', () => {
  test('validateSaveSlotPayload 拒绝缺少 daily / stats / storage / seenSpecies / caughtSpecies 的残缺存档', () => {
    const valid = createFreshSave(0, '小星', 'F', '0001 源深镇', 'youyalu', '10082014');
    assert.equal(validateSaveSlotPayload(valid, 0).ok, true);

    const omit = (key: keyof typeof valid): Record<string, unknown> => {
      const clone: Record<string, unknown> = { ...valid };
      delete clone[key];
      return clone;
    };

    for (const missingKey of ['daily', 'stats', 'storage', 'seenSpecies', 'caughtSpecies'] as const) {
      const res = validateSaveSlotPayload(omit(missingKey), 0);
      assert.equal(res.ok, false, `缺少 ${missingKey} 时必须被拒绝`);
    }

    const badDateKey = {
      ...valid,
      daily: { ...valid.daily, dateKey: '' },
    };
    assert.equal(validateSaveSlotPayload(badDateKey, 0).ok, false);

    const badSpeciesArray = {
      ...valid,
      seenSpecies: [123],
    };
    assert.equal(validateSaveSlotPayload(badSpeciesArray, 0).ok, false);
  });

  test('WorldPresenceHub：join_map 初始化 lastSeq=0，拒绝 seq: 0 移动包并放行 seq: 1', () => {
    let nowMs = 1_000_000;
    const hub = new WorldPresenceHub({ now: () => nowMs });
    const inboxA: ServerWsMessage[] = [];
    const inboxB: ServerWsMessage[] = [];

    hub.registerClient(
      'cA',
      { userId: 1, quwanId: '10000001', displayName: '甲' },
      { send: (m) => inboxA.push(m), close: () => {} },
    );
    hub.registerClient(
      'cB',
      { userId: 2, quwanId: '10000002', displayName: '乙' },
      { send: (m) => inboxB.push(m), close: () => {} },
    );

    hub.handleMessage('cA', {
      type: 'join_map',
      mapId: 'shanbei',
      x: 200,
      y: 300,
      facing: 'right',
      dirY: 'f',
      moving: false,
      nickname: '甲',
      avatar: { gender: 'M', costumeId: 'starter_cap' },
    });
    hub.handleMessage('cB', {
      type: 'join_map',
      mapId: 'shanbei',
      x: 400,
      y: 320,
      facing: 'left',
      dirY: 'f',
      moving: false,
      nickname: '乙',
      avatar: { gender: 'F', costumeId: 'cute_duck' },
    });

    inboxB.length = 0;
    nowMs += 100;

    // seq: 0 必须被视为乱序/初始帧序号并被丢弃
    hub.handleMessage('cA', {
      type: 'move',
      mapId: 'shanbei',
      x: 250,
      y: 310,
      facing: 'right',
      dirY: 'f',
      moving: true,
      seq: 0,
    });

    assert.equal(
      inboxB.some((m) => m.type === 'player_moved'),
      false,
      'seq=0 不得广播 player_moved',
    );
    const stateAfterZero = hub.getMapPlayers('shanbei').find((p) => p.playerId === 'u_1');
    assert.equal(stateAfterZero?.x, 200);
    assert.equal(stateAfterZero?.seq, 0);

    // seq: 1 必须正常推进状态并广播
    nowMs += 100;
    hub.handleMessage('cA', {
      type: 'move',
      mapId: 'shanbei',
      x: 260,
      y: 315,
      facing: 'right',
      dirY: 'f',
      moving: true,
      seq: 1,
    });

    const moved = inboxB.filter((m) => m.type === 'player_moved');
    assert.equal(moved.length, 1);
    assert.equal(moved[0]?.seq, 1);
    assert.equal(moved[0]?.x, 260);
  });
});
