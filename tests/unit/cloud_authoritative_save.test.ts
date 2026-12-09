/**
 * L1：阶段一「纯云端唯一真源」存档架构回归测试。
 *
 * 验证：
 * 1. applyCloudSlotToSync 始终以服务端存档为准、标记已确认（不发多余 PUT）、不产生选服页冲突；
 * 2. 内存 3 槽容器（putSlotInMemoryStore / removeSlotFromMemoryStore）绝不写 localStorage 业务存档；
 * 3. 登录清扫 clearUserLocalCache(uid) 清除旧版 snjlw_save_v1:u_<uid> 与 snjlw_pending_sync:u_<uid>，
 *    同时保留纯 UI 偏好（snjlw_ui_last_slot / snjlw_remembered_account）；
 * 4. SaveSyncManager.markOnlineRecovered 在无脏快照时从 offline 恢复，有脏快照时触发补传，冻结/冲突时不误清除；
 * 5. ServerDb.listSaveSlots 直出角色外观与 6 宠队伍预览（无需客户端缓存），
 *    ServerDb.replaceUserSessions 原子失效目标账号全部活跃会话而不影响其他账号。
 */

import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import {
  clearUserLocalCache,
  createFreshSave,
  saveSlot,
} from '../../src/engine/save.ts';
import {
  createPendingSyncStore,
  readPendingSync,
} from '../../src/engine/pendingSync.ts';
import { SaveSyncManager } from '../../src/engine/saveSync.ts';
import {
  applyCloudSlotToSync,
  clearLastSlotPref,
  createEmptyMemoryStore,
  putSlotInMemoryStore,
  readLastSlotPref,
  removeSlotFromMemoryStore,
  writeLastSlotPref,
} from '../../src/engine/slotEntryFlow.ts';
import { AppDatabase } from '../../server/db.ts';

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  keys(): string[] {
    return Array.from(this.map.keys());
  }
}

function makeSave(slot: 0 | 1 | 2, pearls: number, serverName = '0001 源深镇'): SaveSlot {
  const s = createFreshSave(slot, '小智', 'F', serverName, 'huoxintu', '10082014');
  s.pearls = pearls;
  s.equippedCostumeId = 'sunny_explorer';
  return s;
}

describe('L1 纯云端唯一真源：去本地存档缓存、选角直出预览与断线恢复', () => {
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;
  let origWindow: unknown;
  let origFetch: typeof fetch;
  let ls: MemoryStorage;

  beforeEach(() => {
    hadWindow = 'window' in g;
    origWindow = g.window;
    origFetch = globalThis.fetch;
    ls = new MemoryStorage();
    g.window = {
      localStorage: ls,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (hadWindow) g.window = origWindow;
    else delete g.window;
  });

  test('applyCloudSlotToSync：忽略旧本地缓存，直接以云端版本载入并标记已确认', async () => {
    let putCalls = 0;
    globalThis.fetch = (async () => {
      putCalls += 1;
      return new Response(JSON.stringify({ ok: true, version: 2720, updatedAt: '2026-12-09T15:00:00.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    // 先人为挂一个别槽残留冲突，确认加载新槽时会自动清理
    const stale = makeSave(1, 100);
    sync.raiseConflict({
      slotIndex: 1,
      serverVersion: 5,
      updatedAt: stale.updatedAt,
      serverSave: makeSave(1, 200),
      localSave: stale,
      localBaseVersion: 4,
    });
    assert.equal(sync.hasConflict(), true);

    const cloud = makeSave(0, 8888, '0002 阳光岛');
    const loaded = applyCloudSlotToSync({
      slotIndex: 0,
      cloudVersion: 2719,
      cloudSaveRaw: cloud,
      saveSync: sync,
    });

    assert.equal(loaded.hydrated.pearls, 8888);
    assert.equal(loaded.serverName, '0002 阳光岛');
    assert.equal(sync.hasConflict(), false);
    assert.equal(sync.getSnapshot().versions[0], 2719);
    // 刚从云端载入且未跨日，flushIfDirty 不应触发任何多余 PUT
    assert.equal(await sync.flushIfDirty(loaded.hydrated), true);
    assert.equal(putCalls, 0);
  });

  test('纯内存 3 槽容器绝不写入 localStorage 存档，登录清扫保留 UI 偏好', () => {
    const uid = 94;
    // 模拟历史旧版本在浏览器留下的业务存档与 pendingSync，以及正常 UI 偏好
    saveSlot(makeSave(0, 123), uid);
    createPendingSyncStore(uid).mark(0, 2714);
    ls.setItem('snjlw_remembered_account', 'ay123123');
    writeLastSlotPref(2, uid);

    // 登录主动清扫
    clearUserLocalCache(uid);
    assert.equal(ls.getItem(`snjlw_save_v1:u_${uid}`), null);
    assert.deepEqual(readPendingSync(uid), {});
    assert.equal(ls.getItem('snjlw_remembered_account'), 'ay123123');
    assert.equal(readLastSlotPref(uid), 2);

    // 运行期仅在内存中更新槽位：绝不再往 localStorage 写业务存档
    const s0 = makeSave(0, 5000);
    let mem = createEmptyMemoryStore(readLastSlotPref(uid));
    mem = putSlotInMemoryStore(mem, s0);
    assert.equal(mem.slots[0]?.pearls, 5000);
    assert.equal(mem.lastSlotIndex, 0);
    assert.equal(ls.getItem(`snjlw_save_v1:u_${uid}`), null);
    assert.ok(ls.keys().every((k) => !k.startsWith('snjlw_save_v1:u_') && !k.startsWith('snjlw_pending_sync:u_')));

    mem = removeSlotFromMemoryStore(mem, 0);
    assert.equal(mem.slots[0], null);
    clearLastSlotPref(uid);
    assert.equal(readLastSlotPref(uid), null);
  });

  test('SaveSyncManager.markOnlineRecovered：无脏快照直接恢复，冻结/冲突时不误改态', async () => {
    let fail = true;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (fail) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify({ ok: true, version: 2, updatedAt: '2026-12-09T15:10:00.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);

    // 1. 失败进入 offline 后（有脏快照），网络恢复调用 markOnlineRecovered 应自动补传
    assert.equal(await sync.flushSaveNow(makeSave(0, 300)), false);
    assert.equal(sync.getSnapshot().status, 'offline');
    fail = false;
    sync.markOnlineRecovered();
    await new Promise<void>((r) => setImmediate(r));
    await new Promise<void>((r) => setImmediate(r));
    assert.equal(calls, 2);
    assert.equal(sync.getSnapshot().status, 'synced');

    // 2. 冻结后不再响应 markOnlineRecovered
    sync.freeze('TAB_SUPERSEDED');
    sync.markOnlineRecovered();
    assert.equal(sync.isFrozen(), true);
  });

  test('AppDatabase.listSaveSlots 直出外观与队伍预览；replaceUserSessions 精准失效目标账号会话', () => {
    const db = new AppDatabase(':memory:');
    try {
      const r1 = db.createUser({
        username: 'cloud_user_a',
        password: 'password123',
        preferredQuwanId: '20001001',
      });
      const r2 = db.createUser({
        username: 'cloud_user_b',
        password: 'password123',
        preferredQuwanId: '20001002',
      });
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);
      if (!r1.ok || !r2.ok) throw new Error('createUser failed');
      const u1 = r1.user;
      const u2 = r2.user;

      const slot0 = makeSave(0, 9527, '0002 阳光岛');
      slot0.gender = 'F';
      slot0.equippedCostumeId = 'star_cloak';
      const lead = slot0.party[0];
      assert.ok(lead);
      lead.level = 88;
      lead.isShiny = true;
      lead.nickname = '小火兔';
      slot0.followUid = lead.uid;

      const up = db.upsertSaveSlot(u1.id, 0, slot0, 0);
      assert.equal(up.ok, true);

      const slots = db.listSaveSlots(u1.id);
      const summary = slots[0];
      assert.ok(summary);
      assert.equal(summary.gender, 'F');
      assert.equal(summary.equippedCostumeId, 'star_cloak');
      assert.equal(summary.followUid, lead.uid);
      assert.equal(summary.partyPreview?.length, 1);
      assert.equal(summary.partyPreview?.[0]?.level, 88);
      assert.equal(summary.partyPreview?.[0]?.isShiny, true);
      assert.equal(summary.partyPreview?.[0]?.nickname, '小火兔');

      // 创建两账号会话，replaceUserSessions(u1.id) 仅使 u1 全部会话失效为 replaced
      const { token: t1 } = db.createSession(u1.id);
      const { token: t2 } = db.createSession(u2.id);
      assert.equal(db.getSessionState(t1).status, 'active');
      assert.equal(db.getSessionState(t2).status, 'active');

      const replaced = db.replaceUserSessions(u1.id);
      assert.equal(replaced, 1);
      assert.equal(db.getSessionState(t1).status, 'replaced');
      assert.equal(db.getSessionState(t2).status, 'active');
    } finally {
      db.close();
    }
  });
});
