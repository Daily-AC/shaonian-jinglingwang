/**
 * L1：断线重连 Codex 评审挡下的路径。
 * - 会话过期（401）后停止自动上传，不会在别的账号登录后用新 Cookie 补传；
 * - 槽位被重新载入后，载入前没传上去的那份仍按它原来基于的版本上传（冲突交给玩家），不拿新版本号盖云档；
 * - 两个槽位各算各的：槽 1 传上去不代表槽 0 的进度也传上去了；
 * - 处理冲突时的慢回包不吞掉等待期间的新进度；
 * - 切后台时有请求在途，不取消后续补传；
 * - 服务器明确拒收（400）不无限重试。
 */

import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import {
  SAVE_SYNC_DEBOUNCE_MS,
  SAVE_SYNC_MIN_INTERVAL_MS,
  SAVE_SYNC_RETRY_BASE_MS,
  SaveSyncManager,
} from '../../src/engine/saveSync.ts';

type Reply = 'ok' | 'network' | 'conflict' | 'unauthorized' | 'invalid' | (() => Promise<'ok'>);

function makeSave(slot: 0 | 1 | 2, pearls: number): SaveSlot {
  const s = createFreshSave(slot, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
  s.pearls = pearls;
  return s;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await new Promise<void>((r) => setImmediate(r));
  }
}

describe('L1 断线重连评审修复', () => {
  let sent: Array<{ url: string; expectedVersion?: number; pearls?: number; keepalive: boolean }>;
  let replies: Reply[];
  let origFetch: typeof fetch;
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;

  beforeEach(() => {
    sent = [];
    replies = [];
    origFetch = globalThis.fetch;
    let version = 10;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { expectedVersion?: number; save?: SaveSlot };
      sent.push({
        url: typeof input === 'string' ? input : input.toString(),
        expectedVersion: body.expectedVersion,
        pearls: body.save?.pearls,
        keepalive: Boolean(init?.keepalive),
      });
      let reply = replies.shift() ?? 'ok';
      if (typeof reply === 'function') reply = await reply();
      if (reply === 'network') throw new TypeError('Failed to fetch');
      const json = (status: number, obj: unknown) =>
        new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
      if (reply === 'unauthorized') return json(401, { error: 'UNAUTHORIZED', message: '请重新登录' });
      if (reply === 'invalid') return json(400, { error: 'INVALID_SAVE', message: '存档格式不对' });
      if (reply === 'conflict') {
        const other = makeSave(0, 777);
        other.updatedAt = '2026-12-01T00:00:00.000Z';
        return json(409, { error: 'VERSION_CONFLICT', serverVersion: 50, updatedAt: other.updatedAt, save: other });
      }
      version += 1;
      return json(200, { ok: true, version, updatedAt: '2026-12-07T15:00:00.000Z' });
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

  async function tick(ms: number): Promise<void> {
    mock.timers.tick(ms);
    await settle();
  }

  test('401 之后不再自动上传，回前台、网络恢复也不补传', async () => {
    const sync = new SaveSyncManager();
    let unauthorized = 0;
    sync.setUnauthorizedHandler(() => {
      unauthorized += 1;
    });
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    replies = ['unauthorized'];
    sync.scheduleSave(makeSave(0, 1));
    await tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    assert.equal(unauthorized, 1);
    sync.retryNow();
    await tick(SAVE_SYNC_RETRY_BASE_MS * 40);
    sync.scheduleSave(makeSave(0, 2));
    await tick(SAVE_SYNC_MIN_INTERVAL_MS * 2);
    assert.equal(sent.length, 1);
  });

  test('槽位重新载入后，之前没传上去的那份仍按原来的版本 3 上传', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 3);
    replies = ['network'];
    sync.scheduleSave(makeSave(0, 100));
    await tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    assert.equal(sent.length, 1);
    sync.setSlotVersion(0, 8);
    sync.retryNow();
    await settle();
    assert.equal(sent.length, 2);
    assert.equal(sent[1]?.expectedVersion, 3);
  });

  test('槽 1 传上去了，槽 0 没传上去的进度照样补传', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    sync.setSlotVersion(1, 1);
    replies = ['network', 'ok', 'ok'];
    const s0 = makeSave(0, 5);
    assert.equal(await sync.flushSaveNow(s0), false);
    const s1 = makeSave(1, 6);
    assert.equal(await sync.flushSaveNow(s1), true);
    assert.equal(await sync.flushIfDirty(s0), true);
    assert.ok(sent.some((x, i) => i >= 2 && x.url.endsWith('/api/save/0') && x.pearls === 5));
  });

  test('处理冲突的慢回包不吞掉等待期间的新进度', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    replies = ['conflict'];
    await sync.flushSaveNow(makeSave(0, 1));
    assert.equal(sync.getSnapshot().status, 'conflict');

    const gate: { release: (() => void) | null } = { release: null };
    replies = [
      () =>
        new Promise<'ok'>((r) => {
          gate.release = () => r('ok');
        }),
    ];
    const resolving = sync.resolveConflictOverwriteServer(makeSave(0, 2));
    await settle();
    sync.scheduleSave(makeSave(0, 3));
    gate.release?.();
    await resolving;
    await tick(SAVE_SYNC_MIN_INTERVAL_MS + SAVE_SYNC_DEBOUNCE_MS);
    assert.equal(sent[sent.length - 1]?.pearls, 3);
  });

  test('切后台时有请求在途：在途请求回来后照样补传新进度', async () => {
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
    void sync.flushSaveNow(makeSave(0, 1));
    await settle();
    const newer = makeSave(0, 2);
    sync.scheduleSave(newer);
    sync.flushOnUnload(newer);
    gate.release?.();
    await settle();
    await tick(SAVE_SYNC_MIN_INTERVAL_MS + SAVE_SYNC_DEBOUNCE_MS);
    assert.equal(sent[sent.length - 1]?.pearls, 2);
  });

  test('服务器明确拒收（400）不无限重试', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    replies = ['invalid', 'invalid', 'invalid', 'invalid'];
    sync.scheduleSave(makeSave(0, 1));
    await tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    await tick(SAVE_SYNC_RETRY_BASE_MS * 100);
    assert.equal(sent.length, 1);
  });
});
