/**
 * L1：断线重连 Codex 第二轮仍挡下的两条存档写入路径。
 * - 切后台的 keepalive 收到 401 也要停掉自动上传并通知重新登录；
 * - 建角（expectedVersion 0）遇到 409 一律交给玩家选，不按「是不是自己写过」自动认领云端版本。
 */

import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import { SAVE_SYNC_RETRY_BASE_MS, SaveSyncManager } from '../../src/engine/saveSync.ts';

function makeSave(pearls: number, updatedAt?: string): SaveSlot {
  const s = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
  s.pearls = pearls;
  if (updatedAt) s.updatedAt = updatedAt;
  return s;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await new Promise<void>((r) => setImmediate(r));
  }
}

describe('L1 断线重连第三轮', () => {
  let sent: Array<{ expectedVersion?: number; pearls?: number; keepalive: boolean }>;
  let handler: (body: { expectedVersion?: number; save?: SaveSlot }, keepalive: boolean) => Response | 'network';
  let origFetch: typeof fetch;
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;

  beforeEach(() => {
    sent = [];
    origFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { expectedVersion?: number; save?: SaveSlot };
      sent.push({ expectedVersion: body.expectedVersion, pearls: body.save?.pearls, keepalive: Boolean(init?.keepalive) });
      const r = handler(body, Boolean(init?.keepalive));
      if (r === 'network') throw new TypeError('Failed to fetch');
      return r;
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

  const json = (status: number, obj: unknown) =>
    new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

  test('keepalive 收到 401：停掉自动上传，通知重新登录', async () => {
    const sync = new SaveSyncManager();
    let unauthorized = 0;
    sync.setUnauthorizedHandler(() => {
      unauthorized += 1;
    });
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    handler = () => json(401, { error: 'UNAUTHORIZED', message: '请重新登录' });
    const latest = makeSave(5);
    sync.scheduleSave(latest);
    sync.flushOnUnload(latest);
    await settle();
    assert.equal(unauthorized, 1);
    const before = sent.length;
    sync.retryNow();
    mock.timers.tick(SAVE_SYNC_RETRY_BASE_MS * 50);
    await settle();
    assert.equal(sent.length, before);
  });

  test('建角补传遇到 409：即使云端那份是这个页面以前写过的，也交给玩家选，不覆盖', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    const oldChar = makeSave(9000, '2026-12-07T15:00:00.000Z');
    // 先把旧角色 A 写进这个槽（这个页面写的，时间戳会被记住）
    handler = () => json(200, { ok: true, version: 1, updatedAt: oldChar.updatedAt });
    const created = await sync.syncCreateSlot(0, oldChar);
    assert.equal(created.ok, true);

    // 玩家以为槽是空的，在同槽建 B：第一次网络失败，补传时云端是 A
    let first = true;
    handler = (body) => {
      if (first) {
        first = false;
        return 'network';
      }
      if (body.expectedVersion === 0) {
        return json(409, { error: 'VERSION_CONFLICT', serverVersion: 1, updatedAt: oldChar.updatedAt, save: oldChar });
      }
      return json(200, { ok: true, version: 2, updatedAt: '2026-12-07T15:00:09.000Z' });
    };
    const fresh = makeSave(20, '2026-12-07T15:00:09.011Z');
    const res = await sync.syncCreateSlot(0, fresh);
    assert.equal(res.ok, false);
    mock.timers.tick(SAVE_SYNC_RETRY_BASE_MS * 3);
    await settle();
    assert.equal(sync.getSnapshot().status, 'conflict');
    assert.ok(sent.every((x) => x.expectedVersion !== 1), '不能拿云端 A 的版本号去写 B');
  });
});
