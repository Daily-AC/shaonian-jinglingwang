import assert from 'node:assert/strict';
import { test } from 'node:test';
import { framePath, game, idOf, localFestival, score, songPath } from './fixture.mjs';

test('gameplay writes require both session identity and a positive server version', async (t) => {
  const f = await localFestival(t);
  const a = f.user();
  const record = await a.unlock();
  const body = { slotIndex: 0, expectedVersion: record.version, play: score(idOf(record)) };
  const invalid = { error: 'INVALID_FESTIVAL', message: '请重新进入灯会再试一次吧。' };
  for (const path of [songPath, framePath]) {
    assert.equal((await a.request(path, undefined, 405)).error, 'METHOD_NOT_ALLOWED');
    assert.equal((await a.request(path, body, 401, { authenticated: false })).error, 'UNAUTHORIZED');
    assert.equal((await a.request(path, body, 401, { account: 2 })).error, 'SESSION_REPLACED');
    assert.deepEqual(await a.request(path, body, 400, { account: null }), invalid);
    for (const expectedVersion of [undefined, 0]) {
      assert.deepEqual(await a.request(path, { ...body, expectedVersion }, 400), invalid);
    }
    assert.equal((await a.request(path, { ...body, slotIndex: 4 }, 400)).error, 'INVALID_SLOT');
    assert.equal((await a.request(path, { ...body, expectedVersion: -1 }, 400)).error, 'INVALID_EXPECTED_VERSION');
  }
  assert.deepEqual(await a.play(record, { kind: 'song' }, 400), {
    error: 'INVALID_FESTIVAL', message: '这段灯谱没记全，重新进入灯会再试一次吧。',
  });
  for (const choice of [
    {}, { action: 'other' }, { action: 'hang', street: 3, gameId: 'ok' },
    { action: 'hang', street: 0, gameId: 23 }, { action: 'hang', street: 0, gameId: 'z'.repeat(65) },
    { action: 'other', street: 1, gameId: 'not-a-game' }, { action: 'hang', street: 0, gameId: [] },
  ]) {
    assert.deepEqual(await a.frame(record, choice, 400), { error: 'INVALID_FESTIVAL', message: '请选择一张合照。' });
  }
  assert.deepEqual(await a.frame(record, { action: 'hang', street: 2, gameId: 'z'.repeat(64) }, 409), {
    error: 'PHOTO_EXPIRED', message: '这一场已散场，可以先把合照保存到本机。',
  });
  assert.deepEqual(await a.read(), record);

  // Force a second login after request headers have passed authentication but before body processing.
  f.http.prependOnceListener('request', (req) => {
    req.once('end', () => f.db.createSession(1));
  });
  assert.equal((await a.play(record, body.play, 401)).error, 'SESSION_REPLACED');
  assert.deepEqual(await f.user().read(), record);
});

test('the room endpoint validates account, live slot, selected version and the 2048-byte limit', async (t) => {
  const f = await localFestival(t);
  const a = f.user();
  const role = await a.create();
  const cmd = { action: 'sync', slotIndex: 0 };
  const options = { version: role.version };
  assert.equal((await a.request(game, undefined, 404, options)).error, 'NOT_FOUND');
  assert.equal((await a.request(game, cmd, 401, { authenticated: false })).error, 'UNAUTHORIZED');
  assert.equal((await a.request(game, cmd, 401, { ...options, account: 2 })).error, 'SESSION_REPLACED');
  for (const [payload, extra] of [
    [cmd, {}], [cmd, { ...options, account: null }], [cmd, { version: 'bad' }], [cmd, { version: 2 }],
    [{ ...cmd, slotIndex: 8 }, options], [{ ...cmd, slotIndex: 1 }, options],
  ]) {
    assert.deepEqual(await a.request(game, payload, 412, extra), {
      error: 'SLOT_RETIRED', message: '这个角色已被删除或替换，请重新选择训练师。',
    });
  }
  const pad = 2048 - Buffer.byteLength(JSON.stringify({ ...cmd, extra: '' }));
  assert.deepEqual(await a.request(game, { ...cmd, extra: '.'.repeat(pad) }, 200, options), { ok: true, room: null });
  assert.equal((await a.request(game, { ...cmd, extra: '.'.repeat(pad + 1) }, 413, options)).error, 'PAYLOAD_TOO_LARGE');
  const create = { action: 'create', uid: idOf(role), requestId: 'create-room-one' };
  assert.deepEqual(await a.room(role, create, 403), {
    error: 'LANTERN_LOCKED', message: '先去野外收服一只伙伴，再来一起守灯吧。',
  });
  const later = await a.unlock(1);
  f.http.prependOnceListener('request', (req) => {
    req.once('end', () => f.db.createSession(1));
  });
  assert.equal((await a.room(later, { ...create, uid: idOf(later) }, 401)).error, 'SESSION_REPLACED');
  assert.deepEqual(await f.user().room(later), { ok: true, room: null });
});

test('entry and turn budgets are separate per account, with an exact 60-second reset', async (t) => {
  const f = await localFestival(t);
  const a = f.user();
  const b = f.user(2);
  const role = await a.unlock();
  const other = await b.unlock();
  const create = { action: 'create', uid: idOf(role), requestId: 'limit-host-001' };
  // Requests with no valid slot never enter the admission queue.
  const badSlot = await a.room(role, { ...create, slotIndex: -1 }, 412);
  assert.equal(badSlot.error, 'SLOT_RETIRED');
  const { room } = await a.room(role, create);
  for (let i = 1; i < 12; i++) assert.equal((await a.room(role, create)).room.gameId, room.gameId);
  const busy = { error: 'RATE_LIMITED', message: '先休息一会儿再试吧。' };
  assert.deepEqual(await a.room(role, create, 429, { retry: 60 }), busy);
  const join = { action: 'join', code: room.code, uid: idOf(other), requestId: 'limit-join-001' };
  for (let i = 0; i < 12; i++) assert.equal((await b.room(other, join)).room.gameId, room.gameId);
  assert.deepEqual(await b.room(other, join, 429, { retry: 60 }), busy);
  const sync = { action: 'sync' };
  for (let i = 0; i < 180; i++) assert.equal((await a.room(role)).room.phase, 'playing');
  assert.deepEqual(await a.room(role, sync, 429, { retry: 60 }), busy);
  assert.equal((await b.room(other)).room.side, 1);
  f.tick(59_999);
  assert.deepEqual(await a.room(role, sync, 429, { retry: 1 }), busy);
  assert.deepEqual(await b.room(other, join, 429, { retry: 1 }), busy);
  f.tick(1);
  assert.equal((await a.room(role)).room.gameId, room.gameId);
  assert.equal((await b.room(other, join)).room.gameId, room.gameId);
});
