import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { IDLE, choose, finish, fixture, leave, rejects, vote } from './rooms.mjs';

test('joining refreshes the deadline, but polling and duplicate requests cannot keep it alive', (t) => {
  const { trainer, tick } = fixture(t, { defaultClock: true });
  const a = trainer(1);
  const b = trainer(2);
  const room = a.host();
  tick(IDLE - 1);
  assert.deepEqual(a.send(), room);
  const guest = b.enter(room);
  tick(IDLE - 1);
  assert.deepEqual(b.enter(room), guest);
  tick(1);
  assert.equal(a.send(), null);
  assert.equal(b.send(), null);
  rejects(() => trainer(3).enter(room), 'LANTERN_UNAVAILABLE');
});

test('only a new choice refreshes the countdown, not a retry while waiting for the partner', (t) => {
  const { duo, tick } = fixture(t);
  const { a, b, room } = duo();
  tick(IDLE - 1);
  const pending = a.send(choose(room, 2));
  tick(IDLE - 1);
  assert.deepEqual(a.send(choose(room, 2)), pending);
  assert.deepEqual(b.send().pending, [2, null]);
  tick(1);
  rejects(() => b.send(choose(room, 1)), 'LANTERN_CHANGED');
  assert.equal(a.send(), null);
});

test('one rematch vote extends a completed game once and the exact deadline still applies', (t) => {
  const { duo, tick } = fixture(t);
  const match = duo();
  const done = finish(match);
  tick(IDLE - 1);
  const promised = match.b.send(vote(done));
  tick(IDLE - 1);
  assert.deepEqual(match.b.send(vote(done)), promised);
  assert.equal(match.a.won(done), true);
  tick(1);
  rejects(() => match.a.send(vote(done)), 'LANTERN_CHANGED');
  assert.equal(match.b.send(), null);
});

test('expired entry requests cannot resurrect an abandoned game before their timeout', (t) => {
  const { trainer, tick } = fixture(t);
  const a = trainer(1);
  const room = a.host();
  assert.equal(a.won(room), false);
  assert.equal(a.pair(room), null);
  assert.equal(a.send(leave(room)), null);
  assert.equal(a.host(), null);
  tick(IDLE - 1);
  assert.equal(a.host(), null);
  const alternate = trainer(1, { slotIndex: 1 });
  const differentRole = alternate.host();
  assert.equal(differentRole.phase, 'waiting');
  alternate.send(leave(differentRole));
  const second = trainer(1, { sessionHash: 'a-second-session' });
  const differentSession = second.host();
  assert.equal(differentSession.phase, 'waiting');
  second.send(leave(differentSession));
  tick(1);
  const fresh = a.host();
  assert.equal(fresh.phase, 'waiting');
  assert.notEqual(fresh.gameId, room.gameId);
});

function allowDraws(t, codes, seeds) {
  const draw = crypto.randomInt;
  t.after(() => {
    crypto.randomInt = draw;
    syncBuiltinESMExports();
  });
  crypto.randomInt = (min, max) => {
    if (min === 1) {
      assert.equal(max, 2 ** 32);
      assert.ok(seeds.length > 0);
      return seeds.shift();
    }
    assert.equal(min, 100000);
    assert.equal(max, 1000000);
    assert.ok(codes.length > 0, 'ran out of unreserved room codes');
    return codes.shift();
  };
  syncBuiltinESMExports();
}

test('a roll matching an existing code must redraw, with the entire published range reachable', (t) => {
  const { trainer } = fixture(t);
  const a = trainer(1);
  const b = trainer(2);
  allowDraws(t, [100000, 100000, 999999], [1, 0xffff_ffff]);
  const one = a.host();
  const two = b.host();
  assert.deepEqual([one.code, one.seed], ['100000', 1]);
  assert.deepEqual([two.code, two.seed], ['999999', 0xffff_ffff]);
  assert.deepEqual(a.send(), one);
  assert.deepEqual(b.send(), two);
});

test('expired codes are available immediately after the first poll, even without the periodic sweep', (t) => {
  const { trainer, tick } = fixture(t);
  const a = trainer(1);
  const b = trainer(2);
  allowDraws(t, [101010, 101010], [5, 6]);
  const first = a.host();
  tick(IDLE);
  assert.equal(a.send(), null);
  assert.equal(b.host().code, first.code);
});

test('a late poll after an automatic eviction cannot delete a new game that reused the code', (t) => {
  let sweep;
  t.mock.method(globalThis, 'setInterval', (callback) => {
    sweep = callback;
    return { unref() {} };
  });
  t.mock.method(globalThis, 'clearInterval', () => {});
  const { trainer, tick } = fixture(t);
  const a = trainer(1);
  const b = trainer(2);
  allowDraws(t, [202020, 202020], [10, 11]);
  const before = a.host();
  tick(IDLE);
  sweep();
  const now = b.host();
  assert.equal(now.code, before.code);
  assert.notEqual(now.gameId, before.gameId);
  assert.equal(a.send(), null);
  assert.deepEqual(b.send(), now);
});

test('after a partner leaves, starting over frees the old room and invalidates its moves', (t) => {
  const f = fixture(t);
  allowDraws(t, [303030, 303030], [12, 13]);
  const { a, b, room } = f.duo();
  assert.equal(b.send(leave(room)), null);
  const next = a.host('fresh-room-02');
  assert.equal(next.code, room.code);
  assert.notEqual(next.gameId, room.gameId);
  rejects(() => a.send(choose(room, 0)), 'LANTERN_CHANGED');
  assert.deepEqual(a.send(), next);
});

test('closing the service immediately revokes unexpired victory receipts', (t) => {
  const { rooms, duo } = fixture(t);
  const match = duo();
  const result = finish(match);
  assert.ok(match.a.won(result));
  rooms.dispose();
  assert.equal(match.a.won(result), false);
  assert.equal(match.b.pair(result), null);
});

test('full pools preserve live rooms, and a new request reclaims exactly expired seats', (t) => {
  const { trainer, tick } = fixture(t);
  const oldest = trainer(1);
  const firstRoom = oldest.host();
  tick(1);
  const almostOldest = trainer(2);
  const secondRoom = almostOldest.host();
  for (let id = 3; id <= 512; id++) assert.equal(trainer(id).host().phase, 'waiting');
  const late = trainer(513);
  rejects(() => late.host(), 'LANTERN_BUSY');
  assert.deepEqual(oldest.send(), firstRoom);
  tick(IDLE - 1);
  assert.equal(late.host().phase, 'waiting');
  assert.equal(oldest.send(), null);
  assert.deepEqual(almostOldest.send(), secondRoom);
  rejects(() => oldest.host('return-again'), 'LANTERN_BUSY');
});

test('the periodic sweep removes expired rooms and request records, and dispose cancels it', (t) => {
  const scheduled = [];
  const timer = { unref: t.mock.fn() };
  const cancel = t.mock.fn();
  t.mock.method(globalThis, 'setInterval', (callback, delay) => {
    scheduled.push({ callback, delay });
    return timer;
  });
  t.mock.method(globalThis, 'clearInterval', cancel);
  const { trainer, rooms, tick } = fixture(t);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].delay, 30_000);
  assert.equal(timer.unref.mock.callCount(), 1);

  const a = trainer(1);
  const b = trainer(2);
  const room = a.host();
  tick(1);
  const later = b.host();
  tick(IDLE - 1);
  scheduled[0].callback();
  assert.deepEqual(b.send(), later);
  const third = trainer(3);
  rejects(() => third.enter(room), 'LANTERN_UNAVAILABLE');
  rooms.dispose();
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(cancel.mock.calls[0].arguments[0], timer);
  assert.equal(b.send(), null);
  rejects(() => third.enter(later), 'LANTERN_UNAVAILABLE');
  assert.notEqual(b.host().gameId, later.gameId);
});

test('a burst of replay receipts is bounded and periodic cleanup makes room for fresh requests', (t) => {
  let sweep;
  t.mock.method(globalThis, 'setInterval', (callback) => {
    sweep = callback;
    return { unref() {} };
  });
  t.mock.method(globalThis, 'clearInterval', () => {});
  const { trainer, tick } = fixture(t);
  const a = trainer(1);
  const full = () => rejects(() => a.host('new-burst-001'), 'LANTERN_BUSY', '街灯太热闹了，稍后再来吧。');
  for (let i = 0; i < 8192; i++) {
    if (i === 1) tick(1);
    const room = a.host('receipt-number-' + i);
    assert.equal(room.phase, 'waiting');
    a.send(leave(room));
  }
  assert.equal(a.host('receipt-number-0'), null);
  full();
  tick(IDLE - 1);
  full();
  sweep();
  const fresh = a.host('replacement-1');
  assert.equal(fresh.phase, 'waiting');
  a.send(leave(fresh));
  full();
  tick(1);
  sweep();
  assert.equal(a.host('new-burst-001').phase, 'waiting');
});
