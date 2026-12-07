/**
 * L1：在私人地图（没有联机连接）里的玩家也要知道换了新版本。
 * 每个接口响应带服务器当前的前端版本号，和页面自己的不同就通知一次。
 */

import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { onServerBuildChanged, setClientBuildIdForTest, fetchSaves } from '../../src/engine/api.ts';

describe('L1 接口响应里的版本号', () => {
  let origFetch: typeof fetch;
  let serverBuild = 'index-OLD.js';

  beforeEach(() => {
    origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ slots: [null, null, null] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-Build-Id': serverBuild },
      })) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    setClientBuildIdForTest(null);
  });

  test('版本相同不通知；服务器换了版本通知一次', async () => {
    setClientBuildIdForTest('index-OLD.js');
    let notified = 0;
    const off = onServerBuildChanged(() => {
      notified += 1;
    });
    serverBuild = 'index-OLD.js';
    await fetchSaves();
    assert.equal(notified, 0);
    serverBuild = 'index-NEW.js';
    await fetchSaves();
    await fetchSaves();
    assert.equal(notified, 1);
    off();
  });
});
