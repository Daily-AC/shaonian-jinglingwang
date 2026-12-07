/**
 * L1：关弹窗时的「立即存档」只在真有未上传改动时才发请求。
 * 只是打开看看再关上（图鉴、地图），不该把整份存档再传一遍。
 */

import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import { SAVE_SYNC_LAZY_MS, SaveSyncManager } from '../../src/engine/saveSync.ts';

function makeSave(x: number): SaveSlot {
  const s = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
  s.pos = { x, y: 300 };
  return s;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise<void>((r) => setImmediate(r));
  }
}

describe('L1 云存档：没有改动就不重传', () => {
  let puts: Array<{ pos: unknown }>;
  let origFetch: typeof fetch;
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;

  beforeEach(() => {
    puts = [];
    origFetch = globalThis.fetch;
    let version = 1;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { save?: SaveSlot };
      puts.push({ pos: body.save?.pos });
      version += 1;
      return new Response(JSON.stringify({ ok: true, version, updatedAt: '2026-12-07T14:00:00.000Z' }), {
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

  test('已经上传过、之后没有改动：flushIfDirty 不发请求', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    const s = makeSave(100);
    sync.scheduleSave(s);
    assert.equal(await sync.flushSaveNow(), true);
    assert.equal(puts.length, 1);

    assert.equal(await sync.flushIfDirty(s), true);
    await settle();
    assert.equal(puts.length, 1);
  });

  test('有等着懒上传的改动：flushIfDirty 立即上传最新一份，懒计时作废', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    sync.scheduleSave(makeSave(100), { lazy: true });
    const latest = makeSave(180);
    assert.equal(await sync.flushIfDirty(latest), true);
    assert.equal(puts.length, 1);
    assert.deepEqual(puts[0]?.pos, { x: 180, y: 300 });

    mock.timers.tick(SAVE_SYNC_LAZY_MS * 2);
    await settle();
    assert.equal(puts.length, 1);
  });
});
