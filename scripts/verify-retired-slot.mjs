#!/usr/bin/env node
// Run after npm run build. Exercise the real HTTP and SQLite boundary, including
// a restart between deletion and reuse. No existing database or session is used.
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../dist-server/server/app.js';

const dir = mkdtempSync(join(tmpdir(), 'snjlw-retired-'));
const dbPath = join(dir, 'test.sqlite');
const slot = '/api/save/0';
const draft = { playerName: '同名训练师', gender: 'F', starterId: 'youyalu' };
const now = Date.now();
let app;
let url;

async function restart() {
  await app?.close();
  app = createAppServer({ dbPath, distDir: dir, assetArchiveDir: null, now: () => now, rateLimitMax: 200 });
  ({ url } = await app.listen(0, '127.0.0.1'));
}

async function register() {
  const res = await fetch(url + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'qa_' + randomBytes(5).toString('hex'),
      password: randomBytes(16).toString('hex'),
    }),
  });
  assert.equal(res.status, 201);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  await res.body.cancel();
  const request = async (method, path, status, body, headers = {}) => {
    const response = await fetch(url + path, {
      method,
      headers: { Cookie: cookie, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${method} ${path}: expected ${status}, received ${response.status}`);
    if (status === 412) {
      assert.equal(data.error, 'SLOT_RETIRED');
      assert.ok(!('save' in data) && !('serverVersion' in data), 'must not suggest overwriting a different trainer');
    }
    return data;
  };
  request.connectAs = (id) => new Promise((resolve, reject) => {
    const ws = new WebSocket(url.replace('http:', 'ws:') + '/ws', 'snjlw.account.' + id, {
      headers: { Cookie: cookie }, handshakeTimeout: 4000,
    });
    ws.once('error', reject);
    ws.once('open', () => {
      ws.close();
      resolve(101);
    });
    ws.once('unexpected-response', (req, res) => {
      res.resume();
      req.destroy();
      resolve(res.statusCode);
    });
  });
  return request;
}

try {
  await restart();
  const a = await register();
  const b = await register();
  const create = (client) => client('POST', slot + '/create', 201, draft);
  const read = (client) => client('GET', slot, 200);
  const remove = async () => {
    const { slots } = await a('GET', '/api/saves', 200);
    await a('DELETE', slot, 200, undefined, { 'If-Match': slots[0].deleteTag });
  };
  const buy = (expectedVersion, status) =>
    a('POST', '/api/actions/shop/buy-item', status, { slotIndex: 0, itemId: 'potion_small', expectedVersion });

  const first = await create(a);
  const other = await create(b);
  assert.equal(first.version, 1);
  assert.equal(first.save.createdAt, other.save.createdAt);
  assert.notEqual(first.save.quwanId, other.save.quwanId);

  // Another tab has changed the browser cookie while this page still shows A.
  const aId = (await a('GET', '/api/auth/me', 200)).user.id;
  const bId = (await b('GET', '/api/auth/me', 200)).user.id;
  const stalePage = { 'X-Page-Account': String(aId) };
  for (const [method, path, body] of [
    ['GET', slot], ['GET', '/api/saves'], ['GET', '/api/auth/me'],
    ['POST', '/api/actions/shop/buy-item', { slotIndex: 0, itemId: 'potion_small', expectedVersion: 1 }],
    ['POST', '/api/auth/logout'],
  ]) {
    const error = await b(method, path, 401, body, stalePage);
    assert.equal(error.error, 'SESSION_REPLACED');
    assert.ok(!('save' in error) && !('slots' in error));
  }
  assert.equal(await b.connectAs(aId), 401);
  assert.equal(await b.connectAs(bId), 101);
  assert.equal((await b('GET', slot, 200, undefined, { 'X-Page-Account': String(bId) })).version, 1);

  // Simulate a background tab sending its old save with a newly shared cookie.
  for (const expectedVersion of [1, 2]) {
    await b('PUT', slot, 412, { save: first.save, expectedVersion });
  }
  assert.deepEqual((await read(b)).save, other.save);
  const changed = { ...first.save, pearls: first.save.pearls + 1 };
  const updated = await a('PUT', slot, 200, { save: changed, expectedVersion: first.version });
  assert.equal(updated.version, 2);
  await remove();
  await restart();

  for (const expectedVersion of [undefined, 0, 1, 2, 3]) {
    await a('PUT', slot, 412, { save: changed, expectedVersion });
  }
  await buy(updated.version, 412);
  await a('GET', slot, 404);

  const replacement = await create(a);
  assert.equal(replacement.version, updated.version + 1);
  assert.equal(replacement.save.createdAt, first.save.createdAt);
  assert.notEqual(replacement.save.party[0].uid, first.save.party[0].uid);
  await restart();
  for (const expectedVersion of [undefined, 0, 1, 2]) {
    await a('PUT', slot, 412, { save: changed, expectedVersion });
    await buy(expectedVersion, 412);
  }
  assert.deepEqual((await read(a)).save, replacement.save);

  // Same-character conflicts still need the ordinary server snapshot.
  const purchased = await buy(replacement.version, 200);
  const stale = await a('PUT', slot, 409, { save: replacement.save, expectedVersion: replacement.version });
  assert.equal(stale.error, 'VERSION_CONFLICT');
  assert.equal(stale.serverVersion, purchased.version);
  assert.deepEqual(stale.save, purchased.save);
  const staleAction = await buy(replacement.version, 409);
  assert.equal(staleAction.error, 'VERSION_CONFLICT');
  const current = await a('PUT', slot, 200, { save: purchased.save, expectedVersion: purchased.version });
  await remove();
  const third = await create(a);
  assert.equal(third.version, current.version + 1);
  await a('PUT', slot, 412, { save: purchased.save, expectedVersion: current.version });
  assert.deepEqual((await read(a)).save, third.save);
  assert.equal((await read(b)).version, 1);
  console.log('PASS  retired slots: delayed saves and actions, reuse, restart, account switches, normal conflicts');
} finally {
  await app?.close();
  rmSync(dir, { recursive: true, maxRetries: 3 });
}
