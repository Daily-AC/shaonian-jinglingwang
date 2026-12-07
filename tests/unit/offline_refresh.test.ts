/**
 * L1：断网时玩到的进度只在这台电脑上，玩家刷新或关掉页面后再进来，不能被云端旧档盖掉。
 * - 有没传上去的进度时，按账号记下「这份本地进度基于云端哪个版本」，传上去后清掉；
 * - 再次选角时：云端还是那个版本 → 用本地这份并补传；云端已在别处变过 → 交给玩家选；没有待传记录 → 用云端。
 */

import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import { decideSlotLoad, type PendingSyncStore } from '../../src/engine/pendingSync.ts';
import { SAVE_SYNC_DEBOUNCE_MS, SAVE_SYNC_RETRY_BASE_MS, SaveSyncManager } from '../../src/engine/saveSync.ts';

function makeSave(pearls: number): SaveSlot {
  const s = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
  s.pearls = pearls;
  return s;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await new Promise<void>((r) => setImmediate(r));
  }
}

describe('L1 离线刷新：选角时对账', () => {
  test('没有待传记录用云端；云端仍是基于的版本用本地；云端变过交给玩家选；本地没有存档用云端', () => {
    assert.equal(decideSlotLoad({ cloudVersion: 7, pending: undefined, hasLocal: true }), 'cloud');
    assert.equal(decideSlotLoad({ cloudVersion: 7, pending: { base: 7 }, hasLocal: true }), 'local');
    assert.equal(decideSlotLoad({ cloudVersion: 9, pending: { base: 7 }, hasLocal: true }), 'conflict');
    assert.equal(decideSlotLoad({ cloudVersion: 7, pending: { base: 7 }, hasLocal: false }), 'cloud');
  });
});

describe('L1 离线刷新：待传记录随上传状态更新', () => {
  let origFetch: typeof fetch;
  let replies: Array<'ok' | 'network'>;
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;

  beforeEach(() => {
    replies = [];
    origFetch = globalThis.fetch;
    let version = 4;
    globalThis.fetch = (async () => {
      const reply = replies.shift() ?? 'ok';
      if (reply === 'network') throw new TypeError('Failed to fetch');
      version += 1;
      return new Response(JSON.stringify({ ok: true, version, updatedAt: '2026-12-07T15:00:00.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    hadWindow = 'window' in g;
    if (!hadWindow) g.window = globalThis;
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  });

  afterEach(() => {
    mock.timers.reset();
    if (!hadWindow) delete g.window;
    globalThis.fetch = origFetch;
  });

  test('传不上去时记下基于版本 4；传上去后清掉', async () => {
    const marks = new Map<number, number | null>();
    const store: PendingSyncStore = {
      mark: (slot, base) => {
        marks.set(slot, base);
      },
      clear: (slot) => {
        marks.delete(slot);
      },
    };
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setPendingStore(store);
    sync.setSlotVersion(0, 4);
    replies = ['network', 'ok'];
    sync.scheduleSave(makeSave(10));
    assert.equal(marks.get(0), 4);
    mock.timers.tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    await settle();
    assert.equal(marks.get(0), 4);
    mock.timers.tick(SAVE_SYNC_RETRY_BASE_MS * 3);
    await settle();
    assert.equal(sync.getSnapshot().status, 'synced');
    assert.equal(marks.has(0), false);
  });

  test('选角时发现云端变过：raiseConflict 进入冲突，等玩家选', () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    const local = makeSave(99);
    const cloud = makeSave(1);
    sync.raiseConflict({ slotIndex: 0, serverVersion: 9, updatedAt: cloud.updatedAt, serverSave: cloud, localSave: local });
    const snap = sync.getSnapshot();
    assert.equal(snap.status, 'conflict');
    assert.equal(snap.conflict?.localSave.pearls, 99);
    assert.equal(snap.conflict?.serverVersion, 9);
  });
});
