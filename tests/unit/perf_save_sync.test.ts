/**
 * L1：云存档少发、发小。
 * - 只是走路改了位置（lazy）的存档，不按 1.2 秒防抖上传，攒到 SAVE_SYNC_LAZY_MS 再传；
 * - 期间有真正的进度变化（普通 scheduleSave）就按原防抖上传最新一份，lazy 计时作废；
 * - 关页面时未上传的 lazy 改动立即用 keepalive 发出；
 * - 大存档上传时 gzip 压缩请求体，小存档与 keepalive 请求保持原文 JSON。
 */

import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import type { SaveSlot } from '../../src/data/types.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import { putSaveSlot } from '../../src/engine/api.ts';
import {
  SAVE_SYNC_DEBOUNCE_MS,
  SAVE_SYNC_LAZY_MS,
  SaveSyncManager,
} from '../../src/engine/saveSync.ts';

interface Captured {
  url: string;
  method: string;
  keepalive: boolean;
  contentEncoding: string | null;
  json: { save: SaveSlot; expectedVersion?: number };
}

async function decodeBody(init: RequestInit | undefined): Promise<{ enc: string | null; text: string }> {
  const headers = new Headers(init?.headers ?? {});
  const enc = headers.get('content-encoding');
  const raw = init?.body;
  if (raw === undefined || raw === null) return { enc, text: '' };
  if (typeof raw === 'string') return { enc, text: raw };
  const buf = Buffer.from(await new Response(raw as BodyInit).arrayBuffer());
  return { enc, text: enc === 'gzip' ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8') };
}

function installFetch(calls: Captured[]): () => void {
  const origFetch = globalThis.fetch;
  let version = 1;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { enc, text } = await decodeBody(init);
    calls.push({
      url: typeof input === 'string' ? input : input.toString(),
      method: init?.method ?? 'GET',
      keepalive: Boolean(init?.keepalive),
      contentEncoding: enc,
      json: JSON.parse(text),
    });
    version += 1;
    return new Response(JSON.stringify({ ok: true, version, updatedAt: '2026-12-07T14:00:00.000Z' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = origFetch;
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await new Promise<void>((r) => setImmediate(r));
  }
}

function walkedSave(x: number, y: number): SaveSlot {
  const s = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
  s.mapId = 'shanbei';
  s.pos = { x, y };
  return s;
}

describe('L1 云存档：走路位置懒上传', () => {
  let calls: Captured[];
  let restoreFetch: () => void;
  const g = globalThis as unknown as { window?: unknown };
  let hadWindow = false;

  beforeEach(() => {
    calls = [];
    restoreFetch = installFetch(calls);
    hadWindow = 'window' in g;
    if (!hadWindow) g.window = globalThis;
    mock.timers.enable({ apis: ['setTimeout'] });
  });

  afterEach(() => {
    mock.timers.reset();
    if (!hadWindow) delete g.window;
    restoreFetch();
  });

  test('只改位置：防抖时间到了不上传，懒上传时间到了上传一次', async () => {
    assert.ok(SAVE_SYNC_LAZY_MS >= 10 * SAVE_SYNC_DEBOUNCE_MS, '懒上传间隔应远长于普通防抖');
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);

    sync.scheduleSave(walkedSave(100, 200), { lazy: true });
    sync.scheduleSave(walkedSave(110, 210), { lazy: true });
    mock.timers.tick(SAVE_SYNC_DEBOUNCE_MS + 100);
    await settle();
    assert.equal(calls.length, 0);

    mock.timers.tick(SAVE_SYNC_LAZY_MS);
    await settle();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.json.save.pos, { x: 110, y: 210 });
  });

  test('懒上传等待中出现真正的进度变化：按普通防抖上传最新一份，之后不再补传', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);

    sync.scheduleSave(walkedSave(100, 200), { lazy: true });
    const progressed = walkedSave(120, 220);
    progressed.pearls += 50;
    sync.scheduleSave(progressed);
    mock.timers.tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    await settle();
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.json.save.pearls, progressed.pearls);

    mock.timers.tick(SAVE_SYNC_LAZY_MS * 2);
    await settle();
    assert.equal(calls.length, 1);
  });

  test('普通防抖等待中又走了几步：仍在防抖到点时上传，带上最新位置', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);

    const progressed = walkedSave(100, 200);
    progressed.pearls += 10;
    sync.scheduleSave(progressed);
    sync.scheduleSave({ ...progressed, pos: { x: 140, y: 240 } }, { lazy: true });
    mock.timers.tick(SAVE_SYNC_DEBOUNCE_MS + 10);
    await settle();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.json.save.pos, { x: 140, y: 240 });
  });

  test('关页面时：未上传的懒改动立即以 keepalive 发出', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 1);

    const latest = walkedSave(300, 400);
    sync.scheduleSave(latest, { lazy: true });
    assert.equal(sync.flushOnUnload(latest), true);
    await settle();
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.keepalive, true);
    assert.deepEqual(calls[0]?.json.save.pos, { x: 300, y: 400 });

    mock.timers.tick(SAVE_SYNC_LAZY_MS * 2);
    await settle();
    assert.equal(calls.length, 1);
  });
});

describe('L1 云存档：大存档压缩上传', () => {
  let calls: Captured[];
  let restoreFetch: () => void;

  beforeEach(() => {
    calls = [];
    restoreFetch = installFetch(calls);
  });

  afterEach(() => {
    restoreFetch();
  });

  test('大存档 gzip 上传且内容不变；小存档与 keepalive 请求发原文 JSON', async () => {
    const big = walkedSave(10, 20);
    const lead = big.party[0];
    assert.ok(lead);
    big.storage = Array.from({ length: 240 }, (_, i) => ({ ...lead, uid: `store_${i}`, isStarter: false }));
    assert.ok(JSON.stringify(big).length > 64 * 1024);

    await putSaveSlot(0, { save: big, expectedVersion: 3 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.contentEncoding, 'gzip');
    assert.equal(calls[0]?.json.expectedVersion, 3);
    assert.equal(calls[0]?.json.save.storage.length, 240);

    const small = walkedSave(30, 40);
    await putSaveSlot(0, { save: small, expectedVersion: 4 });
    assert.equal(calls[1]?.contentEncoding, null);
    assert.deepEqual(calls[1]?.json.save.pos, { x: 30, y: 40 });

    await putSaveSlot(0, { save: big, expectedVersion: 5 }, { keepalive: true });
    assert.equal(calls[2]?.contentEncoding, null);
    assert.equal(calls[2]?.keepalive, true);
  });
});
