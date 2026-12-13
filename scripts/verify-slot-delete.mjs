#!/usr/bin/env node
// Run after npm run build. All requests go to this process's disposable slot database.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createAppServer } from '../dist-server/server/app.js';

const app = createAppServer({
  dbPath: ':memory:',
  assetArchiveDir: null,
  // Two different roles may share the same display name and timestamp.
  now: () => Date.parse('2026-01-01T00:00:00Z'),
});

try {
  const { url } = await app.listen(0, '127.0.0.1');
  const register = await fetch(url + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'slot' + randomBytes(6).toString('hex'),
      password: randomBytes(12).toString('hex'),
    }),
  });
  assert.equal(register.status, 201);
  const cookie = register.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  await register.arrayBuffer();

  async function request(method, path, status, body, headers) {
    const response = await fetch(url + path, {
      method,
      headers: { Cookie: cookie, Origin: url, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status, `${method} ${path}: expected ${status}, got ${response.status}`);
    return response.json();
  }

  const create = () => request('POST', '/api/save/0/create', 201, {
    playerName: '测试伙伴',
    gender: 'F',
    starterId: 'youyalu',
  });
  const roster = async () => (await request('GET', '/api/saves', 200)).slots[0];
  const remove = (tag, status) =>
    request('DELETE', '/api/save/0', status, undefined, { 'If-Match': tag });
  const timers = async (version) => (await request('GET', '/api/timers?slotIndex=0', 200, undefined, {
    'X-Slot-Version': String(version),
  })).timers;

  await create();
  const first = await roster();
  assert.ok(first.deleteTag);
  await remove(first.deleteTag, 200);
  const replacement = await create();
  await request('POST', '/api/timers/start', 200, {
    slotIndex: 0, kind: 'farm_plot', refKey: 'plot_0', durationMs: 60_000,
  }, { 'X-Slot-Version': String(replacement.version) });

  // Reading the replacement in tab B must not renew tab A's confirmation.
  const current = await roster();
  assert.equal(current.playerName, first.playerName);
  assert.equal(current.updatedAt, first.updatedAt);
  assert.ok(current.deleteTag && current.deleteTag !== first.deleteTag);
  await request('GET', '/api/save/0', 200);
  await remove(first.deleteTag, 412);
  await request('DELETE', '/api/save/0', 428);
  await remove('*', 412);
  const preserved = await request('GET', '/api/save/0', 200);
  assert.deepEqual(preserved.save, replacement.save);
  assert.equal((await timers(replacement.version)).length, 1);

  // A write invalidates even an otherwise identical snapshot of the same role.
  await request('PUT', '/api/save/0', 200, {
    expectedVersion: current.version,
    save: preserved.save,
  });
  await remove(current.deleteTag, 412);
  assert.equal((await timers(replacement.version)).length, 1);
  await remove((await roster()).deleteTag, 200);
  await request('GET', '/api/save/0', 404);
  const fresh = await create();
  assert.equal((await timers(fresh.version)).length, 0);
  console.log('PASS  slot delete: stale confirmation, slot reuse, timer isolation, and fresh retry');
} finally {
  await app.close();
}
