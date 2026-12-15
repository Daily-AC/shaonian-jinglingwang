import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RetiredSlotError } from '../../../server/slotVersions.ts';
import { IDLE, choose, finish, fixture, leave, rejects, vote } from './rooms.mjs';

const portraits = [
  { speciesId: 'huobaotu', displaySpeciesId: 'huoxintu', isShiny: true },
  { speciesId: 'youyalu', isShiny: false },
];

test('one move per seat per turn, with pending and confirmed replies both safe to retry', (t) => {
  const { duo, sql } = fixture(t);
  const { a, b, room } = duo();
  const before = sql.prepare('SELECT * FROM saves ORDER BY user_id').all();
  const hostTurn = choose(room, 0);
  const guestTurn = choose(room, 2);
  rejects(() => a.send(choose(room, 0, 1)), 'LANTERN_CHANGED');
  rejects(() => a.send(vote(room)), 'LANTERN_CHANGED');
  assert.equal(a.won(room), false);
  assert.equal(a.pair(room), null);
  const first = b.send(guestTurn);
  assert.deepEqual(first, { ...room, pending: [null, 2] });
  assert.deepEqual(b.send(guestTurn), first);
  rejects(() => b.send(choose(room, 0)), 'LANTERN_CHANGED');
  assert.deepEqual(a.send(), { ...first, side: 0 });
  const settled = a.send(hostTurn);
  assert.deepEqual(settled, { ...room, side: 0, moves: [[0, 2]] });
  assert.deepEqual(a.send(hostTurn), settled);
  assert.deepEqual(b.send(guestTurn), { ...settled, side: 1 });
  rejects(() => b.send(choose(room, 1)), 'LANTERN_CHANGED');
  rejects(() => a.send(choose(room, 1)), 'LANTERN_CHANGED');

  const next = a.send(choose(settled, 1));
  assert.deepEqual(next.pending, [1, null]);
  assert.deepEqual(a.send(choose(settled, 1)), next);
  assert.deepEqual(b.send(choose(settled, 1)).moves, [[0, 2], [1, 1]]);
  assert.deepEqual(sql.prepare('SELECT * FROM saves ORDER BY user_id').all(), before);
});

test('a returned snapshot, including nested choices and portraits, cannot edit the live room', (t) => {
  const duo = fixture(t).duo();
  const { a, b } = duo;
  const win = finish(duo);
  const original = structuredClone(win);
  assert.deepEqual(win.members, portraits);
  win.members[0].speciesId = 'edited';
  win.members[1].isShiny = true;
  win.moves[0][0] = -1;
  win.moves.pop();
  win.pending[0] = 2;
  win.rematchReady[1] = true;
  assert.deepEqual(b.send(), original);
  assert.deepEqual(a.send(), { ...original, side: 0 });
  const frame = a.pair(original);
  assert.deepEqual(frame, portraits);
  frame[0].speciesId = 'not-my-species';
  frame[1].isShiny = true;
  assert.deepEqual(b.pair(original), portraits);
});

test('only the winning session and slot can keep their own photo, even after ordinary saves', (t) => {
  const { duo, trainer, sql, rooms } = fixture(t);
  const match = duo();
  const { a, b } = match;
  const game = finish(match);
  const stranger = trainer(3);
  const alt = trainer(1, { slotIndex: 1 });
  const secondSession = trainer(1, { sessionHash: 'other-live-session' });
  for (const other of [stranger, alt, secondSession]) {
    assert.equal(other.won(game), false);
    assert.equal(other.pair(game), null);
  }
  assert.equal(a.won({ gameId: 'an earlier game' }), false);
  assert.equal(rooms.hasWon({ ...a.actor, version: 99 }, game.gameId), false);
  sql.exec('UPDATE saves SET version = 4');
  assert.equal(rooms.hasWon({ ...a.actor, version: 4 }, game.gameId), true);
  assert.deepEqual(a.pair(game), portraits);
  assert.deepEqual(b.pair(game), portraits);

  // A fresh slot can have a valid version while the actor in the old photo is retired.
  sql.exec('INSERT INTO retired_save_slots VALUES (1, 0, 2)');
  assert.equal(a.won(game), false);
  assert.equal(rooms.winningPair({ ...a.actor, version: 4 }, game.gameId), null);
  assert.throws(() => a.send(), RetiredSlotError);
  assert.equal(b.send().peerLeft, true);
  assert.deepEqual(b.pair(game), portraits);
  assert.equal(rooms.handle({ ...a.actor, version: 4 }, { action: 'sync' }), null);
});

test('two distinct votes start one new game; late moves and earlier game IDs stay stale', (t) => {
  const match = fixture(t).duo();
  const { a, b } = match;
  const old = finish(match);
  const ready = b.send(vote(old));
  assert.deepEqual(ready, { ...old, rematchReady: [false, true] });
  assert.deepEqual(b.send(vote(old)), ready);
  assert.equal(a.send().phase, 'won');
  const next = a.send(vote(old));
  assert.notEqual(next.gameId, old.gameId);
  assert.deepEqual(next, {
    code: old.code, gameId: next.gameId, seed: next.seed, side: 0, members: portraits,
    moves: [], pending: [null, null], phase: 'playing', rematchReady: [false, false],
  });
  assert.equal(a.pair(old), null);
  assert.equal(b.won(next), false);
  assert.deepEqual(b.send(vote(old)), { ...next, side: 1 });
  for (const cmd of [leave(old), choose(old, 1), vote({ gameId: 'x'.repeat(36) })]) {
    rejects(() => a.send(cmd), 'LANTERN_CHANGED');
  }
  assert.deepEqual(a.send(), next);

  const loss = finish({ a, b, room: next }, 'lost');
  assert.equal(a.pair(loss), null);
  assert.equal(b.won(loss), false);
  assert.deepEqual(b.send(choose(loss, 0, 4)), loss);
  rejects(() => b.send(choose(loss, 1, 4)), 'LANTERN_CHANGED');
  assert.deepEqual(a.send(vote(loss)).rematchReady, [true, false]);
  const third = b.send(vote(loss));
  assert.notEqual(third.gameId, next.gameId);
  assert.equal(third.phase, 'playing');
  rejects(() => b.send(vote(old)), 'LANTERN_CHANGED');
});

for (const result of ['won', 'lost']) {
  test('the last result survives partner departure after ' + result, (t) => {
    const match = fixture(t).duo();
    const { a, b } = match;
    const end = finish(match, result);
    a.send(vote(end));
    assert.equal(b.send(leave(end)), null);
    assert.equal(b.send(leave(end)), null);
    assert.equal(b.pair(end), null);
    assert.equal(b.send(), null);
    assert.deepEqual(a.send(), { ...end, side: 0, peerLeft: true });
    assert.deepEqual(a.pair(end), result === 'won' ? portraits : null);
    rejects(() => a.send(vote(end)), 'LANTERN_CHANGED');
    const host = a.host('replacement-1');
    assert.equal(host.phase, 'waiting');
    assert.notEqual(host.gameId, end.gameId);
    assert.deepEqual(host.members, [portraits[0], null]);
    assert.equal(b.enter(host, 'visit-again-1').phase, 'playing');
  });
}

test('a player leaving mid-round clears pending moves and can open a new room safely', (t) => {
  const { duo, trainer } = fixture(t);
  const { a, b, room } = duo();
  a.send(choose(room, 1));
  assert.equal(b.send(leave(room)), null);
  assert.equal(b.enter(room), null);
  assert.deepEqual(a.send(), { ...room, phase: 'left', side: 0 });
  rejects(() => a.send(choose(room, 2)), 'LANTERN_CHANGED');
  const latest = b.host();
  assert.notEqual(latest.code, room.code);
  rejects(() => trainer(3).enter(room), 'LANTERN_UNAVAILABLE');
  const together = a.enter(latest);
  assert.equal(together.gameId, latest.gameId);
  assert.equal(together.side, 1);
  assert.deepEqual(b.send(), { ...together, side: 0 });
  assert.equal(a.send(leave(together)), null);
  assert.equal(b.send(leave(together)), null);
  assert.equal(a.host(), null);
  assert.equal(b.host(), null);
});

test('a replaced or expired session cannot continue, and an invalidated player cannot reappear', (t) => {
  const { duo, sql, trainer, now } = fixture(t);
  const { a, b, room } = duo();
  sql.prepare('UPDATE sessions SET replaced_at=? WHERE user_id=1').run(new Date(now()).toISOString());
  assert.equal(a.send(), null);
  assert.equal(b.send().phase, 'left');
  assert.equal(a.send(leave(room)), null);
  const replacement = trainer(1, { sessionHash: 'replaced-by-current' });
  const created = replacement.host();
  assert.equal(created.phase, 'waiting');
  assert.equal(b.send().phase, 'left');
  assert.equal(b.send(leave(room)), null);
  assert.deepEqual(replacement.send(), created);
  sql.prepare('UPDATE sessions SET expires_at=? WHERE user_id=1').run(new Date(now()).toISOString());
  assert.equal(replacement.send(), null);
  rejects(() => trainer(3).enter(created), 'LANTERN_UNAVAILABLE');
});

test('deleting mid-game evicts the old slot while newer autosaves remain valid', (t) => {
  const { duo, sql, trainer } = fixture(t);
  const { a, b, room } = duo();
  sql.exec('UPDATE saves SET version = 2 WHERE user_id = 1');
  assert.equal(a.send().gameId, room.gameId);
  sql.exec('DELETE FROM saves WHERE user_id=1; INSERT INTO retired_save_slots VALUES (1,0,2)');
  assert.throws(() => a.send(choose(room, 0)), RetiredSlotError);
  const replacement = trainer(1, { version: 3 });
  assert.equal(replacement.send(), null);
  assert.equal(b.send().phase, 'left');
  const fresh = replacement.host('fresh-seat-01');
  assert.equal(fresh.phase, 'waiting');
  assert.notEqual(fresh.gameId, room.gameId);
  assert.equal(b.enter(fresh, 'fresh-join-01').phase, 'playing');
  assert.throws(() => a.send(), RetiredSlotError);
});

test('unexpected persistence errors propagate without revoking a valid victory', (t) => {
  const { duo, db } = fixture(t);
  const match = duo();
  const game = finish(match);
  const fault = new Error('Local SQLite read failed');
  t.mock.method(db, 'getRawDb', () => { throw fault; }, { times: 1 });
  assert.throws(() => match.a.won(game), (e) => e === fault);
  assert.equal(match.a.won(game), true);
});

test('a victory can be framed up to but excluding the exact idle cutoff', (t) => {
  const { duo, tick } = fixture(t);
  const match = duo();
  const game = finish(match);
  tick(IDLE - 1);
  assert.deepEqual(match.b.pair(game), portraits);
  tick(1);
  assert.equal(match.b.pair(game), null);
  assert.equal(match.a.won(game), false);
  assert.equal(match.a.send(), null);
  assert.equal(match.b.send(), null);
});
