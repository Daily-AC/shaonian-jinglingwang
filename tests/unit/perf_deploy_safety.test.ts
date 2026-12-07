/**
 * L1：上线时让玩家无感。
 * - 服务器关机前告诉每个在线玩家「在更新」；
 * - 欢迎帧带上当前版本号，玩家重连后能知道是不是换了新版本；
 * - 存档槽被重新载入后，之前还在路上的旧请求回来，不能把新版本号安到刚载入的旧内容上。
 */

import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { SaveSlot } from '../../src/data/types.ts';
import type { ServerWsMessage } from '../../shared/protocol.ts';
import { createFreshSave } from '../../src/engine/save.ts';
import { SaveSyncManager } from '../../src/engine/saveSync.ts';
import { WorldPresenceHub, type WsTransport } from '../../server/wsHub.ts';

function inboxTransport(inbox: ServerWsMessage[]): WsTransport {
  return {
    send: (msg) => inbox.push(msg),
    close: () => {},
  };
}

describe('L1 上线通知：关机广播与版本号', () => {
  test('announceShutdown：每个在线玩家都收到 server_updating', () => {
    const hub = new WorldPresenceHub({ now: () => 1_000 });
    const a: ServerWsMessage[] = [];
    const b: ServerWsMessage[] = [];
    hub.registerClient('cA', { userId: 1, quwanId: '10000001', displayName: '甲' }, inboxTransport(a));
    hub.registerClient('cB', { userId: 2, quwanId: '10000002', displayName: '乙' }, inboxTransport(b));
    hub.announceShutdown();
    assert.ok(a.some((m) => m.type === 'server_updating'));
    assert.ok(b.some((m) => m.type === 'server_updating'));
  });

  test('欢迎帧带当前版本号', () => {
    const hub = new WorldPresenceHub({ now: () => 1_000, buildId: 'index-NEW123.js' });
    const inbox: ServerWsMessage[] = [];
    hub.registerClient('cA', { userId: 1, quwanId: '10000001', displayName: '甲' }, inboxTransport(inbox));
    const welcome = inbox.find((m) => m.type === 'welcome');
    assert.ok(welcome && welcome.type === 'welcome');
    assert.equal(welcome.buildId, 'index-NEW123.js');
  });
});

describe('L1 云存档：槽位重新载入后旧回执作废', () => {
  let origFetch: typeof fetch;
  let releaseFirst: (() => void) | null;
  let sent: Array<{ expectedVersion?: number; pearls?: number }>;

  beforeEach(() => {
    origFetch = globalThis.fetch;
    sent = [];
    releaseFirst = null;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { expectedVersion?: number; save?: SaveSlot };
      sent.push({ expectedVersion: body.expectedVersion, pearls: body.save?.pearls });
      if (sent.length === 1) {
        await new Promise<void>((r) => {
          releaseFirst = r;
        });
        return new Response(JSON.stringify({ ok: true, version: 7, updatedAt: '2026-12-07T15:00:00.000Z' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true, version: 99, updatedAt: '2026-12-07T15:00:01.000Z' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  test('上传途中槽位被重新载入（版本 5）：旧请求回来的版本 7 不生效，下一次上传仍带 5', async () => {
    const sync = new SaveSyncManager();
    sync.setEnabled(true);
    sync.setSlotVersion(0, 6);

    const progressed = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
    progressed.pearls = 500;
    const inflight = sync.flushSaveNow(progressed);
    await new Promise<void>((r) => setImmediate(r));
    assert.equal(sent.length, 1);

    // 玩家离开世界又重进同一槽，读到的是旧内容和版本 5
    sync.setSlotVersion(0, 5);
    releaseFirst?.();
    await inflight;

    const reloaded = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
    reloaded.pearls = 0;
    await sync.flushSaveNow(reloaded);
    assert.equal(sent.length, 2);
    assert.equal(sent[1]?.expectedVersion, 5);
  });
});
