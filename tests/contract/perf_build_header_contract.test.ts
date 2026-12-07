/**
 * L2：接口响应带 X-Build-Id（入口脚本文件名）。
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createAppServer, type AppServerInstance } from '../../server/app.ts';

describe('L2 接口响应带版本号', () => {
  let tmpDir: string;
  let app: AppServerInstance;
  let baseUrl: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-build-'));
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(distDir, 'index.html'),
      '<!doctype html><html><head><script type="module" crossorigin src="./assets/index-ABC987.js"></script></head></html>',
    );
    fs.writeFileSync(path.join(distDir, 'assets', 'index-ABC987.js'), 'console.log(1);');
    app = createAppServer({ dbPath: ':memory:', distDir, port: 0, host: '127.0.0.1', heartbeatIntervalMs: 0 });
    const info = await app.listen(0, '127.0.0.1');
    baseUrl = info.url;
  });

  after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('健康检查和未登录的接口都带 X-Build-Id', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.headers.get('x-build-id'), 'index-ABC987.js');
    const me = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(me.headers.get('x-build-id'), 'index-ABC987.js');
  });
});
