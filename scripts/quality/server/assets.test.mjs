import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { createAppServer } from '../../../server/app.ts';

const index = '<!doctype html><title>Test</title><script src="/assets/index-v1_Test.js"></script>';
const generated = 'x'.repeat(1024);
const options = { dbPath: ':memory:', heartbeatIntervalMs: 0 };
const root = 'public, max-age=3600';
const immutable = 'public, max-age=31536000, immutable';

async function site(t, prepare, settings) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'island-static-'));
  const distDir = join(dir, 'public');
  const archive = join(dir, 'history');
  const file = (relative, value) => fs.writeFileSync(join(distDir, relative), value);
  fs.mkdirSync(join(distDir, 'assets'), { recursive: true });
  fs.mkdirSync(archive);
  prepare?.({ dir, archive, distDir, file });
  const app = createAppServer({ ...options, assetArchiveDir: archive, distDir, ...settings });
  t.after(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { port } = await app.listen(0, '127.0.0.1');
  const send = (path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers, agent: false }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(2500, () => req.destroy(Error('loopback timeout')));
    req.end();
  });
  return { app, port, archive, distDir, send, file };
}

function check(reply, code, text, type, cache) {
  assert.equal(reply.status, code);
  assert.equal(reply.body.toString(), text);
  if (type) assert.equal(reply.headers['content-type'], type);
  if (cache) assert.equal(reply.headers['cache-control'], cache);
}

test('fresh clients load the entry and nested pages, receive build identity and keep assets with distinct cache policies', async t => {
  const files = {
    'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
    'assets-manifest.json': 'application/json; charset=utf-8', 'sw.js': 'application/javascript; charset=utf-8',
    'assets/index-v1_Test.js': 'application/javascript; charset=utf-8', 'assets/sheet.css': 'text/css; charset=utf-8',
    'assets/probe.png': 'image/png', 'assets/probe.webp': 'image/webp',
    'asset.jpg': 'image/jpeg', 'image.JPEG': 'image/jpeg', 'image.gif': 'image/gif', 'logo.svg': 'image/svg+xml',
    'tune.mp3': 'audio/mpeg', 'tune.m4a': 'audio/mp4', 'movie.mp4': 'video/mp4',
    'icon.ico': 'image/x-icon', 'module.mjs': 'application/javascript; charset=utf-8', 'type.woff2': 'font/woff2', 'hello.txt': 'text/plain; charset=utf-8',
    'data.bin': 'application/octet-stream',
  };
  const { send } = await site(t, ({ distDir, file, dir }) => {
    file('index.html', index);
    fs.mkdirSync(join(distDir, 'help'));
    file('help/index.html', 'Help');
    for (const name of Object.keys(files)) file(name, name);
    fs.writeFileSync(join(dir, 'private.txt'), 'local decoy');
  });
  for (const route of ['/', '/index.html', '/missing', '/a/new/page?from=game', '/.']) {
    check(await send(route), 200, index, 'text/html; charset=utf-8', 'no-cache');
  }
  check(await send('/help'), 200, 'Help', 'text/html; charset=utf-8', 'no-cache');
  for (const [name, type] of Object.entries(files)) {
    const policy = name.startsWith('assets/probe.') ? 'no-store' : name.startsWith('assets/') ? immutable
      : ['sw.js', 'assets-manifest.json'].includes(name) ? 'no-cache' : root;
    const response = await send('/' + name);
    check(response, 200, name, type, policy);
    assert.equal(Number(response.headers['content-length']), Buffer.byteLength(name));
    assert.equal(response.headers['accept-ranges'], 'bytes');
  }
  check(await send('/help/../assets/sheet.css'), 200, 'assets/sheet.css', files['assets/sheet.css'], immutable);
  check(await send('/assets/missing.css'), 404, 'Not Found', 'text/plain; charset=utf-8');
  check(await send('/missing.png'), 404, 'Not Found');
  check(await send('/%zz'), 400, 'Bad Request');
  check(await send('/%2e%2e/private.txt'), 403, 'Forbidden');
  const unsupported = await send('/', {}, 'POST');
  assert.equal(unsupported.status, 405);
  assert.deepEqual(JSON.parse(unsupported.body), { error: 'METHOD_NOT_ALLOWED' });
  const health = await send('/api/health');
  assert.equal(health.headers['x-build-id'], 'index-v1_Test.js');
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal(JSON.parse(health.body).ok, true);
  assert.equal((await send('/api/missing')).status, 404);
});

test('deployment retains current JS and CSS, serves archived bundles and removes only old retired files', async t => {
  const { send, archive } = await site(t, ({ archive, file }) => {
    file('assets/new.js', 'live');
    file('assets/a.css', 'css');
    file('assets/image.png', 'img');
    for (const [name, body] of [['old.js', 'old'], ['new.js', 'archived'], ['kept.css', 'previous']]) {
      const path = join(archive, name);
      fs.writeFileSync(path, body);
      if (name !== 'kept.css') fs.utimesSync(path, 1, 1);
    }
    fs.mkdirSync(join(archive, 'folder.css'));
  });
  assert.deepEqual(fs.readdirSync(archive).sort(), ['a.css', 'folder.css', 'kept.css', 'new.js']);
  assert.equal(fs.readFileSync(join(archive, 'new.js'), 'utf8'), 'archived');
  assert.equal(fs.readFileSync(join(archive, 'a.css'), 'utf8'), 'css');
  check(await send('/assets/new.js'), 200, 'live', 'application/javascript; charset=utf-8', immutable);
  check(await send('/assets/kept.css'), 200, 'previous', 'text/css; charset=utf-8', immutable);
  check(await send('/assets/folder.css'), 404, 'Not Found');
  check(await send('/assets/old.js'), 404, 'Not Found');
  check(await send('/assets/some/kept.css'), 404, 'Not Found');
  check(await send('/missing'), 404, 'Not Found');
  const health = await send('/api/health');
  assert.equal(health.headers['x-build-id'], undefined);
});

test('gzip and Brotli use real encoded bytes, honor quality zero, invalidate on size changes and preserve range semantics', async t => {
  const { file, send } = await site(t, ({ file }) => {
    file('index.html', index);
    file('assets/big.js', generated);
    file('small.css', 'a'.repeat(1023));
    file('tiny.bin', '123456789');
    file('empty.txt', '');
  });
  const big = '/assets/big.js';
  const request = (value, path = big, method) => send(path, { 'accept-encoding': value }, method);
  const compressed = await request('gzip, br');
  assert.equal(compressed.headers['content-encoding'], 'br');
  assert.equal(compressed.headers.vary, 'Accept-Encoding');
  assert.equal(compressed.headers['cache-control'], immutable);
  assert.equal(+compressed.headers['content-length'], compressed.body.length);
  assert.equal(zlib.brotliDecompressSync(compressed.body).toString(), generated);
  assert.deepEqual((await request('br;q=0.25')).body, compressed.body);
  const gzip = await request('br;q=0, gzip; q=0.8');
  assert.equal(gzip.headers['content-encoding'], 'gzip');
  assert.equal(zlib.gunzipSync(gzip.body).toString(), generated);
  for (const types of ['br;q=0,gzip;q=0', 'deflate', 'gzip;q=bad', 'gzip2']) {
    const reply = await request(types);
    assert.equal(reply.headers['content-encoding'], undefined);
    assert.equal(reply.headers.vary, 'Accept-Encoding');
    assert.equal(reply.body.toString(), generated);
  }
  const head = await request('br', big, 'HEAD');
  assert.equal(head.body.length, 0);
  assert.equal(head.headers['content-length'], compressed.headers['content-length']);
  assert.equal(head.headers['content-encoding'], 'br');
  const small = await request('gzip', '/small.css');
  assert.equal(small.headers['content-encoding'], undefined);
  assert.equal(small.headers.vary, undefined);
  assert.equal(small.body.length, 1023);
  file('assets/big.js', generated + '!');
  assert.equal(zlib.gunzipSync((await request('gzip')).body).length, 1025);
  const range = await send(big, { range: 'bytes=1022-1040', 'accept-encoding': 'gzip' });
  check(range, 206, 'xx!', 'application/javascript; charset=utf-8', immutable);
  assert.equal(range.headers['content-encoding'], undefined);
  assert.equal(range.headers['content-range'], 'bytes 1022-1024/1025');
  assert.equal(range.headers['content-length'], '3');
  assert.equal(range.headers['accept-ranges'], 'bytes');
  const tail = await send('/tiny.bin', { range: 'bytes=3-' });
  check(tail, 206, '456789');
  assert.equal(tail.headers['content-range'], 'bytes 3-8/9');
  const probe = await send('/tiny.bin', { range: 'bytes=4-4' }, 'HEAD');
  assert.equal(probe.status, 206);
  assert.equal(probe.headers['content-range'], 'bytes 4-4/9');
  assert.equal(probe.body.length, 0);
  check(await send('/tiny.bin', { range: 'bytes=5-2' }), 200, '123456789');
  check(await send('/tiny.bin', { range: 'not-a-range' }), 200, '123456789');
  check(await send('/tiny.bin', { range: 'bytes=1-2,4-9' }), 200, '123456789');
  check(await send('/empty.txt', { range: 'bytes=0-1' }), 200, '');
  assert.equal((await send('/tiny.bin', {}, 'HEAD')).body.length, 0);
});

test('a transient compression or stream failure affects only the requested file', async t => {
  const { send, distDir } = await site(t, ({ file }) => file('assets/fail.js', generated));
  const read = fs.promises.readFile;
  let failures = 2;
  t.mock.method(fs.promises, 'readFile', async (path, ...args) => {
    if (path === join(distDir, 'assets/fail.js') && failures > 0) {
      failures--;
      throw Error('injected read fault');
    }
    return await read(path, ...args);
  });
  const headers = { 'accept-encoding': 'gzip' };
  const head = await send('/assets/fail.js', headers, 'HEAD');
  assert.equal(head.body.length, 0);
  assert.equal(head.headers['content-length'], '1024');
  assert.equal(head.headers['content-encoding'], undefined);
  const retry = await send('/assets/fail.js', headers);
  check(retry, 200, generated);
  assert.equal(retry.headers.vary, 'Accept-Encoding');
  assert.equal(retry.headers['content-encoding'], undefined);
  const compressed = await send('/assets/fail.js', headers);
  assert.equal(compressed.headers['content-encoding'], 'gzip');
  assert.equal(zlib.gunzipSync(compressed.body).toString(), generated);
  t.mock.method(fs, 'createReadStream', () => new Readable({
    read() { this.destroy(Error('simulated stream fault')); },
  }), { times: 1 });
  await assert.rejects(send('/assets/fail.js'), error => error.code === 'ECONNRESET');
  assert.equal((await send('/api/health')).status, 200);
});

test('the public HTML and JSON announcements support HEAD and independent compression policies', async t => {
  const { send } = await site(t);
  const plain = await send('/updates');
  assert.equal(plain.status, 200);
  assert.equal(plain.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(plain.headers['x-content-type-options'], 'nosniff');
  assert.equal(plain.headers['cache-control'], 'no-cache');
  assert.equal(plain.headers.vary, 'Accept-Encoding');
  assert.match(plain.body.toString(), /<h1>少年精灵王 · 更新公告<\/h1>/);
  for (const [type, decode] of [['br', zlib.brotliDecompressSync], ['gzip', zlib.gunzipSync]]) {
    const headers = { 'accept-encoding': type };
    const result = await send('/updates/', headers);
    assert.equal(result.headers['content-encoding'], type);
    assert.deepEqual(decode(result.body), plain.body);
    const head = await send('/updates/', headers, 'HEAD');
    assert.equal(head.body.length, 0);
    assert.equal(head.headers['content-length'], String(result.body.length));
  }
  const data = await send('/api/changelog', { 'accept-encoding': 'gzip' });
  assert.equal(data.headers['cache-control'], 'public, max-age=60');
  assert.equal(data.headers['content-encoding'], 'gzip');
  assert.equal(data.headers.vary, 'Accept-Encoding');
  const doc = JSON.parse(zlib.gunzipSync(data.body));
  assert.ok(doc.ok);
  assert.ok(doc.releases.length > 0);
  assert.equal(doc.latestVersion, doc.releases[0].version);
  assert.ok(plain.body.includes(doc.latestVersion));
});
