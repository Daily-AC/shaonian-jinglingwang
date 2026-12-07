/**
 * L1：断线重连后进度一定能补上云。
 * - 上传失败（断网、服务器重启）后自己退避重试，不用等玩家再有新动作；
 * - 网络恢复、回到前台、联机重连时可以立刻重试（retryNow）；
 * - 真冲突（别处玩过）等玩家选择，不自动重试；退出登录后不再重试；
 * - 排队的保存只有自己那份（或更新的一份）真的上传成功才报成功，排队期间的新改动不会被吞；
 * - 建角那一下没传上去，之后补传仍按「这个槽必须是空的」来传，不会盖掉别处建的角色。
 */

import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import {
  SAVE_SYNC_DEBOUNCE_MS,
  SAVE_SYNC_RETRY_BASE_MS,
  SaveSyncManager,
} from '../../src/engine/saveSync.ts';

type Reply = 'ok' | 'network' | 'conflict' | (() => Promise<'ok' | 'network'>);

interface Sent {
  expectedVersion?: number;
  pearls?: number;
}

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

describe('L1 断线重连：存档补传', () => {
  let sent: Sent[];
  let replies: Reply[];
  let origFetch: typeof fetch;
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;
  let version = 1;

  beforeEach(() => {
    sent = [];
    replies = [];
    version = 1;
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { expectedVersion?: number; save?: SaveSlot };
      sent.push({ expectedVersion: body.expectedVersion, pearls: body.save?.pearls });
      let reply = replies.shift() ?? 'ok';
      if (typeof reply === 'function') reply = await reply();
      if (reply === 'network') throw new TypeError('Failed to fetch');
      if (reply === 'conflict') {
        const other = makeSave(12345);
        other.updatedAt = '2026-12-01T00:00:00.000Z';
        return new Response(
          JSON.stringify({ error: 'VERSION_CONFLICT', serverVersion: 42, updatedAt: other.updatedAt, save: other }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      version += 1;
      return new Response(JSON.stringify({ ok: true, version, updatedAt: '2026-12-07T15:00:00.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
    hadWindow = 'window' in g;
    if (!hadWindow) g.window = globalThis;
    mock.timers.enable({ apis: ['setTimeout'] });
  });

  afterEach(() => {
    mock.timers.reset();
    if (!hadWindow) delete g.window;
    globalThis.fetch = origFetch;
  });

  async function tick(ms: number): Promise<void> {
    mock.timers.tick(ms);
    await settle();
  }

  test('断网两次后自动退避重试，第三次传上去', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    replies = ['network', 'network', 'ok'];
    sync.scheduleSave(makeSave(10));
    await tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    assert.equal(sent.length, 1);
    await tick(SAVE_SYNC_RETRY_BASE_MS * 1.5);
    assert.equal(sent.length, 2);
    await tick(SAVE_SYNC_RETRY_BASE_MS * 3);
    assert.equal(sent.length, 3);
    assert.equal(sync.getSnapshot().status, 'synced');
    await tick(SAVE_SYNC_RETRY_BASE_MS * 20);
    assert.equal(sent.length, 3, '传上去之后不再重试');
  });

  test('retryNow：网络恢复时立刻补传，不等退避', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    replies = ['network', 'ok'];
    sync.scheduleSave(makeSave(20));
    await tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    assert.equal(sent.length, 1);
    sync.retryNow();
    await settle();
    assert.equal(sent.length, 2);
    assert.equal(sync.getSnapshot().status, 'synced');
  });

  test('真冲突等玩家选择，不自动重试', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    replies = ['conflict'];
    sync.scheduleSave(makeSave(30));
    await tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    assert.equal(sync.getSnapshot().status, 'conflict');
    await tick(SAVE_SYNC_RETRY_BASE_MS * 50);
    sync.retryNow();
    await settle();
    assert.equal(sent.length, 1);
  });

  test('退出登录（reset）后不再重试', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    replies = ['network', 'ok'];
    sync.scheduleSave(makeSave(40));
    await tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    sync.reset();
    await tick(SAVE_SYNC_RETRY_BASE_MS * 50);
    assert.equal(sent.length, 1);
  });

  test('排队的保存：前一个成功、自己这个失败时，等待方拿到的是失败', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    const gate: { release: (() => void) | null } = { release: null };
    replies = [
      () =>
        new Promise<'ok'>((r) => {
          gate.release = () => r('ok');
        }),
      'network',
    ];
    const a = sync.flushSaveNow(makeSave(1));
    await settle();
    assert.equal(sent.length, 1);
    const b = sync.flushSaveNow(makeSave(2));
    await settle();
    gate.release?.();
    assert.equal(await a, true);
    assert.equal(await b, false);
  });

  test('排队期间又有新改动：最后传上去的是最新那份', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    const gate: { release: (() => void) | null } = { release: null };
    replies = [
      () =>
        new Promise<'ok'>((r) => {
          gate.release = () => r('ok');
        }),
    ];
    void sync.flushSaveNow(makeSave(1));
    await settle();
    const queued = sync.flushSaveNow(makeSave(2));
    await settle();
    sync.scheduleSave(makeSave(3));
    gate.release?.();
    await queued;
    await tick(SAVE_SYNC_DEBOUNCE_MS + SAVE_SYNC_RETRY_BASE_MS * 4);
    assert.equal(sent[sent.length - 1]?.pearls, 3);
    assert.equal(await sync.flushIfDirty(), true);
  });

  test('建角没传上去：之后补传带 expectedVersion 0', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    replies = ['network', 'ok'];
    const fresh = makeSave(0);
    const res = await sync.syncCreateSlot(0, fresh);
    assert.equal(res.ok, false);
    assert.equal(sent[0]?.expectedVersion, 0);
    await tick(SAVE_SYNC_RETRY_BASE_MS * 3);
    assert.equal(sent.length, 2);
    assert.equal(sent[1]?.expectedVersion, 0);
    assert.equal(sync.getSnapshot().status, 'synced');
  });
});
