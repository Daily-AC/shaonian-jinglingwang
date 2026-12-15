import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create, join, leave, choose, rejects, vote, fixture } from './rooms.mjs';

test('commands require a known action, bounded game ID, integer turn and actual lamp', (t) => {
  const { trainer } = fixture(t);
  const a = trainer(1);
  const absent = { gameId: 'g'.repeat(36), moves: [] };
  assert.equal(a.send(), null);
  assert.equal(a.send(leave(absent)), null);
  for (const cmd of [vote(absent), choose(absent, 0), choose(absent, 2, 4)]) {
    rejects(() => a.send(cmd), 'LANTERN_CHANGED');
  }
  for (const cmd of [
    {}, { action: 'not-known' }, { ...choose(absent, 0), action: '' }, { action: 'choose' },
    ...['', 'x'.repeat(35), 'x'.repeat(37), null, 0, Array(36)].map((gameId) => leave({ gameId })),
    ...[null, {}, -1, 5, 6, 1.5, '0', NaN].map((turn) => choose(absent, 0, turn)),
    ...[undefined, 3, -1, '1', false, null].map((lamp) => choose(absent, lamp)),
  ]) rejects(() => a.send(cmd), 'INVALID_LANTERN_ACTION');
  assert.equal(a.send(), null);
});

test('request IDs, companion IDs and six-digit join codes have independent bounds', (t) => {
  const { trainer } = fixture(t);
  const a = trainer(1, { uid: 'u'.repeat(128) });
  for (const cmd of [create(a.uid), join(a.uid, '234567')]) {
    for (const uid of ['', null, undefined, 2, true, {}, 'x'.repeat(129)]) {
      rejects(() => a.send({ ...cmd, uid }), 'INVALID_MEMBER');
    }
    for (const requestId of [
      undefined, false, Array(12).fill('x'), 123456789012, 'a'.repeat(11), 'A'.repeat(65),
      'invalid:hint', '!' + 'a'.repeat(12), 'b'.repeat(12) + '!', 'a aaaaaaaaaa',
    ]) rejects(() => a.send({ ...cmd, requestId }), 'INVALID_MEMBER');
  }
  for (const code of [null, true, 123456, '012345', '99999', '000000', '9999999', '10000A', ' 123456', '123456 ', 'x123456', '123456x']) {
    rejects(() => a.send(join(a.uid, code)), 'INVALID_CODE');
  }
  for (const code of ['100000', '999999']) {
    rejects(() => a.send(join(a.uid, code)), 'LANTERN_UNAVAILABLE');
  }
  const accepted = a.host('aAzZ09_-bByY');
  assert.equal(accepted.phase, 'waiting');
  assert.match(accepted.code, /^[1-9]\d{5}$/);
  assert.match(accepted.gameId, /^[0-9a-f-]{36}$/);
  assert.ok(Number.isSafeInteger(accepted.seed) && accepted.seed >= 1 && accepted.seed <= 0xffff_ffff);
  assert.equal(trainer(2).enter(accepted, 'Z'.repeat(64)).phase, 'playing');
});

test('only a real unlocked slot and its own legal party member may take a seat', (t) => {
  const { trainer, db } = fixture(t);
  for (const save of [
    { isDemoMemory: true }, { stats: null }, { stats: {} },
    ...[0, -1, 1.25, '1', true, null, Number.MAX_SAFE_INTEGER + 1].map((wildCaught) => ({ stats: { wildCaught } })),
  ]) rejects(() => trainer(1, { save }).host(), 'LANTERN_LOCKED');

  const memberChanged = '随身伙伴变了，重新选一只吧。';
  const a = trainer(2);
  rejects(() => a.send(create('another-users-pet')), 'INVALID_MEMBER', memberChanged);
  for (const speciesId of ['toString', '__proto__', 'not_a_species']) {
    rejects(() => trainer(3, { pet: { speciesId } }).host(), 'INVALID_MEMBER', memberChanged);
  }
  // The trainer was deleted between validating the version and loading the party.
  t.mock.method(db, 'getSaveSlot', () => null, { times: 1 });
  rejects(() => a.host(), 'LANTERN_LOCKED');
  assert.equal(a.host().phase, 'waiting');
  assert.equal(trainer(4, { save: { stats: undefined, badges: ['badge_victory'] } }).host().phase, 'waiting');
});

test('the server derives appearance from the selected pet and never reflects private fields', (t) => {
  const { trainer } = fixture(t);
  const a = trainer(1, { save: {
    party: [
      { uid: 'ordinary', speciesId: 'huoxintu', crownGrade: 2 },
      { uid: 'special', speciesId: 'huobaotu', displaySpeciesId: 'huoxintu', crownGrade: 5, isShiny: false, nickname: 'private' },
    ],
  } });
  const room = a.send({
    ...create('special'), phase: 'won', seed: -1, moves: [[0, 0]], speciesId: 'untrusted',
    members: [{ speciesId: 'unknown', isShiny: true }], side: 1, code: 'not-a-code',
  });
  assert.deepEqual(room, {
    gameId: room.gameId, code: room.code, seed: room.seed, side: 0, phase: 'waiting',
    members: [{ speciesId: 'huobaotu', displaySpeciesId: 'huoxintu', isShiny: true }, null],
    moves: [], pending: [null, null], rematchReady: [false, false],
  });
  assert.ok(room.seed > 0);
  assert.match(room.code, /^[1-9]\d{5}$/);
  for (const [index, displaySpeciesId] of [null, 1, ['huoxintu'], 'youyalu', 'missing', 'toString'].entries()) {
    const guest = trainer(index + 2, { pet: { displaySpeciesId, isShiny: true } });
    assert.deepEqual(guest.host().members, [{ speciesId: 'huoxintu', isShiny: true }, null]);
  }
});

test('retrying entry is idempotent, while another slot, session or third player cannot join', (t) => {
  const { trainer } = fixture(t);
  const a = trainer(1);
  const alt = trainer(1, { slotIndex: 2 });
  const otherSession = trainer(1, { sessionHash: 'different-test-session' });
  const b = trainer(2);
  const outsider = trainer(3);
  const room = a.host();
  assert.deepEqual(a.host('new-request-002'), room);
  rejects(() => a.enter(room), 'ALREADY_SEATED');
  rejects(() => a.send(vote(room)), 'LANTERN_CHANGED');
  rejects(() => a.send(choose(room, 1)), 'LANTERN_CHANGED');
  for (const other of [alt, otherSession]) {
    assert.equal(other.send(), null);
    rejects(() => other.host(), 'LANTERN_OTHER_ROLE');
    rejects(() => other.enter(room), 'LANTERN_OTHER_ROLE');
    rejects(() => other.send(leave(room)), 'LANTERN_OTHER_ROLE');
  }
  const guest = b.enter(room);
  assert.deepEqual(b.enter(room, 'new-request-003'), guest);
  assert.deepEqual(a.send(), { ...guest, side: 0 });
  assert.equal(guest.side, 1);
  assert.equal(guest.phase, 'playing');
  assert.equal(guest.gameId, room.gameId);
  assert.equal(guest.code, room.code);
  rejects(() => a.enter(room), 'ALREADY_SEATED');
  rejects(() => b.host(), 'ALREADY_SEATED');
  rejects(() => b.enter({ code: room.code === '123456' ? '123457' : '123456' }), 'ALREADY_SEATED');
  rejects(() => outsider.enter(room), 'LANTERN_UNAVAILABLE');
  rejects(() => outsider.send(choose(room, 1)), 'LANTERN_CHANGED');
  assert.equal(outsider.send(), null);
  assert.equal(outsider.pair(room), null);
  assert.equal(outsider.won(room), false);
  assert.deepEqual(b.send(), guest);
});
