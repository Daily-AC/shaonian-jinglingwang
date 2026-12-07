/**
 * L2 契约测试：经过慢隧道的字节要尽量少。
 * 1. 静态文本资源按 Accept-Encoding 压缩下发（br 优先、其次 gzip），不支持压缩的客户端拿原文。
 * 2. 大于 1KB 的 JSON 接口响应在客户端接受 gzip 时压缩下发。
 * 3. 存档上传接受 Content-Encoding: gzip 的请求体；解压后超限返回 413，坏数据返回 400。
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { createAppServer, type AppServerInstance } from '../../server/app.ts';
import { createFreshSave } from '../../src/engine/save.ts';

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function rawRequest(
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: Buffer } = {},
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      { method: opts.method ?? 'GET', headers: opts.headers ?? {} },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
        );
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function makeBigScript(): string {
  const lines: string[] = [];
  for (let i = 0; i < 2000; i++) {
    lines.push(`export const sprite_${i} = { id: ${i}, name: "精灵_${i}", hp: ${(i * 7) % 255} };`);
  }
  return lines.join('\n');
}

describe('L2 性能契约：压缩下发与压缩上传', () => {
  let tmpDir: string;
  let app: AppServerInstance;
  let baseUrl: string;
  let bigScript: string;
  let cookie = '';

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-perf-'));
    const distDir = path.join(tmpDir, 'dist');
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>SNJLW</body></html>');
    bigScript = makeBigScript();
    fs.writeFileSync(path.join(distDir, 'assets', 'index-abc123.js'), bigScript);

    app = createAppServer({
      dbPath: path.join(tmpDir, 'perf.sqlite'),
      distDir,
      port: 0,
      host: '127.0.0.1',
      rateLimitMax: 100,
      heartbeatIntervalMs: 0,
    });
    const info = await app.listen(0, '127.0.0.1');
    baseUrl = info.url;

    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'PerfTrainer', password: 'PerfPass_2026' }),
    });
    assert.equal(reg.status, 201);
    const setCookie = reg.headers.get('set-cookie');
    assert.ok(setCookie);
    cookie = setCookie.split(';')[0] ?? '';
  });

  after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('静态 JS：br 优先、gzip 次之、无 Accept-Encoding 时原文，缓存头不变', async () => {
    const url = `${baseUrl}/assets/index-abc123.js`;

    const br = await rawRequest(url, { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
    assert.equal(br.status, 200);
    assert.equal(br.headers['content-encoding'], 'br');
    assert.match(String(br.headers.vary ?? ''), /accept-encoding/i);
    assert.equal(br.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.ok(br.body.length < bigScript.length / 4, `br 体积 ${br.body.length} 应远小于原文 ${bigScript.length}`);
    assert.equal(zlib.brotliDecompressSync(br.body).toString('utf8'), bigScript);

    const gz = await rawRequest(url, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(gz.status, 200);
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.equal(zlib.gunzipSync(gz.body).toString('utf8'), bigScript);

    const plain = await rawRequest(url);
    assert.equal(plain.status, 200);
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.body.toString('utf8'), bigScript);
  });

  test('上传 gzip 压缩的存档请求体：保存成功，读回一致；读存档响应按 gzip 压缩', async () => {
    const save = createFreshSave(0, '小智', 'M', '0001 源深镇', 'huoxintu', '10082014');
    save.mapId = 'shanbei';
    save.pos = { x: 321, y: 432 };
    const body = zlib.gzipSync(Buffer.from(JSON.stringify({ save }), 'utf8'));

    const put = await rawRequest(`${baseUrl}/api/save/0`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Content-Encoding': 'gzip',
        'Content-Length': String(body.length),
        Cookie: cookie,
      },
      body,
    });
    assert.equal(put.status, 200, put.body.toString('utf8'));

    const got = await rawRequest(`${baseUrl}/api/save/0`, {
      headers: { Cookie: cookie, 'Accept-Encoding': 'gzip' },
    });
    assert.equal(got.status, 200);
    assert.equal(got.headers['content-encoding'], 'gzip');
    const parsed = JSON.parse(zlib.gunzipSync(got.body).toString('utf8')) as { save: { pos: unknown } };
    assert.deepEqual(parsed.save.pos, { x: 321, y: 432 });
  });

  test('gzip 请求体解压后超过存档上限返回 413，服务继续可用', async () => {
    const huge = Buffer.concat([
      Buffer.from('{"save":', 'utf8'),
      Buffer.alloc(3 * 1024 * 1024, 0x20),
      Buffer.from('null}', 'utf8'),
    ]);
    const bomb = zlib.gzipSync(huge);
    assert.ok(bomb.length < 64 * 1024);

    const res = await rawRequest(`${baseUrl}/api/save/1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Content-Encoding': 'gzip',
        'Content-Length': String(bomb.length),
        Cookie: cookie,
      },
      body: bomb,
    });
    assert.equal(res.status, 413);

    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
  });

  test('声明 gzip 但内容不是 gzip：返回 400', async () => {
    const res = await rawRequest(`${baseUrl}/api/save/1`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Content-Encoding': 'gzip',
        Cookie: cookie,
      },
      body: Buffer.from('{"save":null}', 'utf8'),
    });
    assert.equal(res.status, 400);
  });
});
