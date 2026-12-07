/**
 * L2：换版本后，还开着旧页面的玩家仍能拿到旧版本的代码分包。
 * 服务器启动时把当前版本的 JS/CSS 存进归档目录；/assets/ 下找不到的文件到归档里找。
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createAppServer, type AppServerInstance } from '../../server/app.ts';

describe('L2 旧版本分包归档', () => {
  let tmpDir: string;
  let archiveDir: string;
  let app: AppServerInstance;
  let baseUrl: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-archive-'));
    const distDir = path.join(tmpDir, 'dist');
    archiveDir = path.join(tmpDir, 'asset-archive');
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    fs.writeFileSync(
      path.join(distDir, 'index.html'),
      '<!doctype html><html><head><script type="module" crossorigin src="./assets/index-NEW111.js"></script></head><body></body></html>',
    );
    fs.writeFileSync(path.join(distDir, 'assets', 'index-NEW111.js'), 'console.log("new");');
    fs.writeFileSync(path.join(distDir, 'assets', 'BattleStage-NEW222.js'), 'export const b = "new";');
    fs.writeFileSync(path.join(archiveDir, 'BattleStage-OLD333.js'), 'export const b = "old";');
    fs.writeFileSync(path.join(tmpDir, 'secret.txt'), 'nope');

    app = createAppServer({
      dbPath: path.join(tmpDir, 'archive.sqlite'),
      distDir,
      assetArchiveDir: archiveDir,
      port: 0,
      host: '127.0.0.1',
      heartbeatIntervalMs: 0,
    });
    const info = await app.listen(0, '127.0.0.1');
    baseUrl = info.url;
  });

  after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('启动后当前版本的 JS 已进归档', () => {
    assert.ok(fs.existsSync(path.join(archiveDir, 'index-NEW111.js')));
    assert.ok(fs.existsSync(path.join(archiveDir, 'BattleStage-NEW222.js')));
  });

  test('旧版本分包从归档下发，长缓存；当前版本照常；不存在的 404；不能借归档读别处的文件', async () => {
    const old = await fetch(`${baseUrl}/assets/BattleStage-OLD333.js`);
    assert.equal(old.status, 200);
    assert.equal(await old.text(), 'export const b = "old";');
    assert.equal(old.headers.get('cache-control'), 'public, max-age=31536000, immutable');

    const cur = await fetch(`${baseUrl}/assets/BattleStage-NEW222.js`);
    assert.equal(cur.status, 200);
    assert.equal(await cur.text(), 'export const b = "new";');

    const missing = await fetch(`${baseUrl}/assets/BattleStage-GONE.js`);
    assert.equal(missing.status, 404);

    const sneaky = await fetch(`${baseUrl}/assets/..%2Fsecret.txt`);
    assert.notEqual(await sneaky.text(), 'nope');
  });
});
