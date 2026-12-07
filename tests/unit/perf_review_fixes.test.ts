/**
 * L1：Codex 评审挡下的存档时序问题。
 * - 「有没有没上传的进度」按服务器最后确认的那份存档判断，不靠可能被旧请求清掉的脏标记；
 * - 关页面时最新一份和服务器确认的不同就补发；
 * - 服务器不认 gzip 请求体（回滚到旧后端）时，自动改发原文。
 */

import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import { putSaveSlot } from '../../src/engine/api.ts';
import { SaveSyncManager } from '../../src/engine/saveSync.ts';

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

describe('L1 云存档：以服务器确认的那份为准', () => {
  let calls: Array<{ keepalive: boolean; enc: string | null; pos: unknown }>;
  let origFetch: typeof fetch;

  beforeEach(() => {
    calls = [];
    origFetch = globalThis.fetch;
    let version = 1;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const enc = new Headers(init?.headers ?? {}).get('content-encoding');
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { save?: SaveSlot }) : {};
      calls.push({ keepalive: Boolean(init?.keepalive), enc, pos: body.save?.pos });
      version += 1;
      return new Response(JSON.stringify({ ok: true, version, updatedAt: '2026-12-07T15:00:00.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  test('最新一份不是服务器确认过的：即使脏标记已被清掉，flushIfDirty 也要上传它', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    const acked = makeSave(100);
    sync.scheduleSave(acked);
    assert.equal(await sync.flushSaveNow(), true);
    assert.equal(calls.length, 1);

    const newer = makeSave(220);
    assert.equal(await sync.flushIfDirty(newer), true);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1]?.pos, { x: 220, y: 300 });

    assert.equal(await sync.flushIfDirty(newer), true);
    assert.equal(calls.length, 2, '确认过的同一份不再重传');
  });

  test('关页面：最新一份和服务器确认的不同就以 keepalive 补发', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);
    const acked = makeSave(100);
    sync.scheduleSave(acked);
    await sync.flushSaveNow();
    assert.equal(calls.length, 1);

    const newer = makeSave(333);
    assert.equal(sync.flushOnUnload(newer), true);
    await settle();
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.keepalive, true);
    assert.deepEqual(calls[1]?.pos, { x: 333, y: 300 });
  });
});

describe('L1 云存档：服务器不认 gzip 时改发原文', () => {
  let origFetch: typeof fetch;

  beforeEach(() => {
    origFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  test('gzip 请求体被 400 INVALID_JSON 拒绝：同一请求以原文 JSON 重发一次并成功', async () => {
    const seen: Array<string | null> = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const enc = new Headers(init?.headers ?? {}).get('content-encoding');
      seen.push(enc);
      if (enc === 'gzip') {
        return new Response(JSON.stringify({ error: 'INVALID_JSON', message: '请求体 JSON 格式无效' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, version: 9, updatedAt: '2026-12-07T15:00:00.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const big = makeSave(10);
    const lead = big.party[0];
    assert.ok(lead);
    big.storage = Array.from({ length: 240 }, (_, i) => ({ ...lead, uid: `store_${i}`, isStarter: false }));

    const res = await putSaveSlot(0, { save: big, expectedVersion: 8 });
    assert.equal(res.version, 9);
    assert.deepEqual(seen, ['gzip', null]);
  });
});
