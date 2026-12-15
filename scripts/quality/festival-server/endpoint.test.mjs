import assert from 'node:assert/strict';
import { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { LanternRooms } from '../../../server/lantern/rooms.ts';
import { game, localFestival } from './fixture.mjs';

test('room actions finish their response after body delivery, including errors, and shutdown releases rooms', async (t) => {
  const close = t.mock.method(LanternRooms.prototype, 'dispose');
  const f = await localFestival(t);
  const role = await f.user().unlock();
  const account = f.db.createSession(1);

  // Deliver complete requests directly so an accidentally omitted reply fails
  // deterministically, without waiting for an HTTP client to disconnect.
  for (const [action, status] of [['sync', 200], ['bad-action', 400]]) {
    const req = Readable.from([Buffer.from(JSON.stringify({ slotIndex: 0, action }))]);
    Object.assign(req, {
      method: 'POST', url: '/api/' + game,
      headers: { authorization: 'Bearer ' + account.token, 'x-page-account': '1', 'x-slot-version': String(role.version) },
    });
    const res = new ServerResponse(req);
    f.http.emit('request', req, res);
    await setImmediate();
    assert.equal(req.readableEnded, true);
    assert.equal(res.writableEnded, true);
    assert.equal(res.statusCode, status);
  }
  await f.restart();
  assert.equal(close.mock.callCount(), 1);
});
