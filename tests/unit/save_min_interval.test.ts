/**
 * L1：玩得很快时（每一两秒一个进度），存档最多每 SAVE_SYNC_MIN_INTERVAL_MS 传一次，每次带最新一份。
 * 关页面、切后台的补发不受这个间隔限制。
 */

import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import {
  SAVE_SYNC_DEBOUNCE_MS,
  SAVE_SYNC_MIN_INTERVAL_MS,
  SaveSyncManager,
} from '../../src/engine/saveSync.ts';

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

describe('L1 云存档：连续进度的上传间隔', () => {
  let sent: Array<{ pearls?: number; keepalive: boolean }>;
  let origFetch: typeof fetch;
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;

  beforeEach(() => {
    sent = [];
    origFetch = globalThis.fetch;
    let version = 1;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { save?: SaveSlot };
      sent.push({ pearls: body.save?.pearls, keepalive: Boolean(init?.keepalive) });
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

  test('每 2 秒一个进度、持续 10 秒：上传次数不超过 10 秒 / 间隔 + 1，最后一次是最新一份', async () => {
    assert.ok(SAVE_SYNC_MIN_INTERVAL_MS >= 3 * SAVE_SYNC_DEBOUNCE_MS);
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    for (let i = 1; i <= 5; i++) {
      sync.scheduleSave(makeSave(i * 10));
      mock.timers.tick(2000);
      await settle();
    }
    mock.timers.tick(SAVE_SYNC_MIN_INTERVAL_MS + SAVE_SYNC_DEBOUNCE_MS);
    await settle();
    assert.ok(sent.length <= Math.floor(10_000 / SAVE_SYNC_MIN_INTERVAL_MS) + 1, `上传了 ${sent.length} 次`);
    assert.equal(sent[sent.length - 1]?.pearls, 50);
  });

  test('间隔内关页面：立即以 keepalive 补发最新一份', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    sync.scheduleSave(makeSave(1));
    mock.timers.tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    await settle();
    assert.equal(sent.length, 1);
    const latest = makeSave(2);
    sync.scheduleSave(latest);
    mock.timers.tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    await settle();
    assert.equal(sync.flushOnUnload(latest), true);
    await settle();
    assert.equal(sent[sent.length - 1]?.pearls, 2);
    assert.equal(sent[sent.length - 1]?.keepalive, true);
  });
});
