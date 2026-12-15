import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLamp, LAMP_CAPACITY, LAMP_NAMES, lanternWatch, WATCH_LIMIT } from '../../../shared/lanternGame.ts';
import { scoreWatch } from '../../../shared/festival.ts';

test('the lamps are ordered by the three keyboard shortcuts', () => {
  assert.deepEqual(LAMP_NAMES, ['星灯', '叶灯', '月灯']);
  assert.equal(LAMP_CAPACITY, 3);
  assert.equal(WATCH_LIMIT, 5);
  for (const tone of [0, 1, 2]) assert.equal(isLamp(tone), true);
  for (const bad of [-1, 3, 1.5, false, true, null, undefined, NaN, Infinity, '0', [], {}]) {
    assert.equal(isLamp(bad), false);
    for (const pair of [[bad, 0], [0, bad]]) {
      assert.throws(() => lanternWatch(12, [pair]), { message: 'Invalid lamp' });
    }
  }
});

test('the same seed replays the same wind at every turn, including after a reconnect', () => {
  // These opening and late winds are part of the wire contract between two clients.
  for (const [seed, sequence] of [
    [0, '012010'], [1, '120111'], [2, '012012'], [10, '021001'],
    [27, '102122'], [42, '120122'], [555, '201110'], [9999, '201020'], [0xffff_ffff, '021120'],
  ]) {
    const recorded = [];
    for (const expected of sequence) {
      assert.equal(lanternWatch(seed, recorded).wind, Number(expected));
      recorded.push([0, 0]);
    }
  }
});

test('two touches on one lamp count once, and wind cannot reduce an empty lamp below zero', () => {
  assert.deepEqual(lanternWatch(0, []), {
    charge: [1, 1, 1], turn: 0, wind: 0, outcome: 'playing', stars: 0, collisions: 0, blownOut: 0,
  });
  assert.deepEqual(lanternWatch(0, [[0, 0]]), {
    charge: [2, 1, 1], turn: 1, wind: 1, outcome: 'playing', stars: 0, collisions: 1, blownOut: 0,
  });
  assert.deepEqual(lanternWatch(0, [[1, 1]]), {
    charge: [0, 2, 1], turn: 1, wind: 1, outcome: 'playing', stars: 0, collisions: 1, blownOut: 1,
  });
  assert.deepEqual(lanternWatch(0, Array(4).fill([2, 2])), {
    charge: [0, 0, 3], turn: 4, wind: 1, outcome: 'playing', stars: 0, collisions: 4, blownOut: 2,
  });
  assert.deepEqual(lanternWatch(0, Array(5).fill([0, 0])), {
    charge: [3, 0, 0], turn: 5, wind: 0, outcome: 'lost', stars: 0, collisions: 5, blownOut: 2,
  });
  assert.throws(() => lanternWatch(0, Array(6).fill([0, 0])), { message: 'Watch already ended' });
});

test('a win on the last turn counts; swapping seats never changes the result', () => {
  for (const [turns, stars, collisions] of [
    [[[1, 0], [2, 1], [0, 2]], 3, 0],
    [[[0, 0], [2, 1], [0, 2], [1, 0]], 2, 1],
    [[[0, 0], [1, 1], [2, 2], [0, 0], [2, 1]], 1, 4],
  ]) {
    const visible = {
      charge: [3, 3, 3], turn: turns.length, wind: stars === 2 ? 1 : 0,
      outcome: 'won', stars, collisions, blownOut: 0,
    };
    assert.deepEqual(lanternWatch(0, turns), visible);
    assert.deepEqual(lanternWatch(0, turns.map(([a, b]) => [b, a])), visible);
    assert.throws(() => lanternWatch(0, [...turns, [1, 2]]), { message: 'Watch already ended' });
    const round = { kind: 'watch', variation: 0, petUid: 'lead', turns };
    assert.equal(scoreWatch(round), stars);
    assert.equal(scoreWatch({ ...round, turns: turns.slice(0, -1) }), 0);
    assert.equal(scoreWatch({ ...round, turns: [...turns, [0, visible.wind]] }), 0);
  }
});

test('a solo score needs a real partner response and the correct wind sequence', () => {
  const solo = { kind: 'watch', variation: 0, petUid: 'lead', turns: [[1, 0], [2, 1], [0, 2]] };
  const exchanged = solo.turns.map(([user, partner]) => [partner, user]);
  assert.equal(lanternWatch(0, exchanged).stars, 3);
  assert.equal(scoreWatch({ ...solo, turns: exchanged }), 0);
  assert.equal(scoreWatch({ ...solo, variation: 1 }), 0);
  assert.equal(scoreWatch({ ...solo, variation: 1, turns: [[2, 1], [0, 2], [1, 0]] }), 3);
  assert.equal(scoreWatch({ ...solo, turns: [[0, 0], [0, 1], [0, 2], [0, 0], [0, 1]] }), 0);
});
