import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createActionsRouteHandler } from '../../../server/actions/routes.ts';
import { framePath, score, songPath } from './fixture.mjs';

test('the action dispatcher rejects a changed user even if the new page hint matches', async () => {
  const payload = JSON.stringify({ slotIndex: 0, expectedVersion: 1, play: score('starter') });
  const req = Readable.from([payload]);
  req.method = 'POST';
  req.headers = { 'x-page-account': '2' };
  const ids = [1, 2];
  const sent = [];
  const handle = createActionsRouteHandler({
    engine: {
      withSessionTokenHash: (_hash, fn) => fn(),
      completeFestivalPlay: () => assert.fail('must not commit under a new user'),
    },
    requireAuthUser: () => ({ id: ids.shift() }),
    sendJson: (_response, status, body) => sent.push([status, body.error]),
  });
  assert.equal(await handle(req, {}, '/api/' + songPath), true);
  assert.deepEqual(sent, [[401, 'SESSION_REPLACED']]);
});

test('both authenticated actions claim their route once and send a single response', async () => {
  const keep = { speciesId: 'huoxintu', isShiny: false };
  const receipt = { ok: true };
  const song = score('partner');
  const photo = { action: 'hang', gameId: 'victory', street: 0 };
  for (const [path, body] of [[songPath, { play: song }], [framePath, photo]]) {
    for (const revoked of [false, true]) {
      const req = Readable.from([Buffer.from(JSON.stringify({ slotIndex: 2, expectedVersion: 3, ...body }))]);
      req.method = 'POST';
      req.headers = { 'x-page-account': '7' };
      let checked = false;
      const calls = [];
      const dispatch = createActionsRouteHandler({
        engine: {
          withSessionTokenHash: (_hash, fn) => fn(),
          completeFestivalPlay: (...args) => { calls.push(['song', ...args]); return receipt; },
          setFestivalPhoto: (...args) => { calls.push(['photo', ...args]); return receipt; },
        },
        winningPair: (_, ...args) => { calls.push(['pair', ...args]); return [keep, keep]; },
        requireAuthUser: () => {
          if (checked && revoked) {
            calls.push(['sent', 401]);
            return null;
          }
          checked = true;
          return { id: 7 };
        },
        sendJson: (_res, status, result) => calls.push(['sent', status, result]),
      });
      assert.equal(await dispatch(req, {}, '/api/' + path), true);
      const expected = path === songPath
        ? [['song', 7, 2, 3, song]]
        : [['pair', 7, 2, 3, 'victory'], ['photo', 7, 2, 3, { pair: [keep, keep], street: 0 }]];
      assert.deepEqual(calls, revoked ? [['sent', 401]] : [...expected, ['sent', 200, receipt]]);
    }
  }
});
