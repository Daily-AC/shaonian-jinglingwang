import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canVisitFestival, CHIMES_PER_SONG, FESTIVAL_EVOLUTION, FESTIVAL_FLAG, FESTIVAL_REWARD,
  festivalProgress, isFestivalPlay, phrase, replyTo, scoreSong, STREETS, STREET_NAMES, streetOpen,
} from '../../../shared/festival.ts';

const empty = { songs: [0, 0, 0], watch: 0, companions: [] };
const history = { songs: [3, 2, 1], watch: 3, companions: ['huoxintu', 'youyalu'] };
const read = (saved) => festivalProgress({ flags: { windchimeFestival: JSON.stringify(saved) } });

test('wild catches or old badges open the festival; completing one street opens the next', () => {
  assert.equal(FESTIVAL_REWARD, 'dianmiemie');
  assert.equal(FESTIVAL_EVOLUTION, 'jingdianlingyang');
  assert.equal(FESTIVAL_FLAG, 'windchimeFestival');
  assert.deepEqual(STREET_NAMES, ['风铃街', '流萤桥', '摘星台']);
  assert.deepEqual(STREETS, [0, 1, 2]);
  assert.equal(CHIMES_PER_SONG, 3);
  for (const [wildCaught, badges, allowed] of [
    [0, [], false], [1, [], true], [0, ['badge_victory'], true], [2, ['badge_victory'], true],
  ]) {
    assert.equal(canVisitFestival({ stats: { wildCaught }, badges }), allowed);
  }
  for (const [songs, visible] of [
    [[0, 0, 0], [true, false, false]],
    [[1, 0, 0], [true, true, false]],
    [[3, 1, 0], [true, true, true]],
    [[0, 2, 1], [true, false, true]],
  ]) {
    assert.deepEqual(STREETS.map((street) => streetOpen({ ...history, songs }, street)), visible);
  }
});

test('unreadable history becomes a new, unshared album', () => {
  for (const flags of [undefined, {}, { windchimeFestival: '{' }, { windchimeFestival: 5 }]) {
    assert.deepEqual(festivalProgress({ flags }), empty);
  }
  for (const bad of [
    undefined, null, false, true, 0, 1, 'song', [], {},
    ...[undefined, '012', {}, [], [1, 2], [3, 2, 1, 0], [0, -1, 3], [4, 2, 1], [1, 2, 0.5], [1, 2, '0']]
      .map((songs) => ({ ...history, songs })),
    ...[undefined, null, '3', 1.1, -1, 4].map((watch) => ({ ...history, watch })),
    ...[undefined, 'one', {}, [1], [false], ['x'.repeat(81)]]
      .map((companions) => ({ ...history, companions })),
  ]) {
    assert.deepEqual(read(bad), empty, JSON.stringify(bad));
  }
  // JSON.parse would silently coerce an array with a single JSON string.
  assert.deepEqual(festivalProgress({ flags: { windchimeFestival: [JSON.stringify(history)] } }), empty);
  assert.deepEqual(read({ ...history, companions: ['huoxintu', []] }), empty);
  const a = read(undefined);
  a.companions.push('pet');
  a.songs[0] = 1;
  assert.deepEqual(read(undefined), empty);
});

test('reading an old record preserves best scores and first-visit order while removing duplicate species', () => {
  const first = { songs: [0, 1, 3], watch: 0, companions: ['x'.repeat(80)] };
  assert.deepEqual(read(first), first);
  assert.deepEqual(read({ ...history, companions: ['huoxintu', 'youyalu', 'huoxintu'] }), history);
  assert.deepEqual(read({ ...history, companions: [] }), { ...history, companions: [] });
  const one = read(history);
  one.companions.reverse();
  one.songs[0] = 0;
  assert.deepEqual(read(history), history);
});

test('the frame accepts a pair including shiny and juvenile appearances, without leaking the game identifier', () => {
  const guest = { speciesId: 'dianmiemie', isShiny: false };
  const first = { speciesId: 'jingdianlingyang', displaySpeciesId: 'dianmiemie', isShiny: true };
  for (const street of [0, 1, 2]) {
    const photo = { street, pair: [first, guest] };
    assert.deepEqual(read({ ...history, photo: { ...photo, gameId: 'old-game' } }), { ...history, photo });
  }
  const boundary = { speciesId: 'aZ_9'.repeat(20), displaySpeciesId: '0_Aa'.repeat(20), isShiny: true };
  const single = { speciesId: '_', displaySpeciesId: 'Z', isShiny: false };
  const photo = { street: 0, pair: [boundary, single] };
  assert.deepEqual(read({ ...history, photo }), { ...history, photo });
});

test('a corrupt frame is discarded independently of the rest of the album', () => {
  const pet = { speciesId: 'huoxintu', isShiny: true };
  const pair = [pet, pet];
  for (const photo of [
    null, true, 'old photo', {}, { pair }, { street: 1 }, { street: -1, pair }, { street: 3, pair },
    ...['xx', {}, [pet], [pet, pet, pet]].map((pair) => ({ pair, street: 0 })),
  ]) {
    assert.deepEqual(read({ ...history, photo }), history);
  }
  const invalid = [null, true, 'x', {}, { isShiny: true }, { speciesId: 'x' }, { ...pet, isShiny: 0 }];
  for (const id of ['', false, 2, {}, 'bad name', '$pet', 'pet#', 'x'.repeat(81)]) {
    invalid.push({ ...pet, speciesId: id }, { ...pet, displaySpeciesId: id });
  }
  for (const value of invalid) {
    for (const pair of [[pet, value], [value, pet]]) {
      assert.deepEqual(read({ ...history, photo: { street: 1, pair } }), history);
    }
  }
});

const song = { kind: 'song', variation: 0, petUid: 'lead', street: 0, rounds: [[0, 1], [1, 0, 1], [2, 1, 0, 1]] };
const watch = { kind: 'watch', variation: 9999, petUid: 'partner', turns: [[1, 2], [0, 1]] };

test('only complete festival requests with a bounded companion ID and valid variation reach the scorer', () => {
  assert.equal(isFestivalPlay(song), true);
  assert.equal(isFestivalPlay(watch), true);
  for (const invalid of [null, undefined, false, 0, 'yes', [], {}]) assert.equal(isFestivalPlay(invalid), false);
  for (const play of [song, watch]) {
    assert.equal(isFestivalPlay({ ...play, petUid: 'a'.repeat(128) }), true);
    for (const field of ['petUid', 'variation', 'kind']) {
      const missing = { ...play };
      delete missing[field];
      assert.equal(isFestivalPlay(missing), false);
    }
    for (const petUid of [null, 'a'.repeat(129), '', [], 8, true]) {
      assert.equal(isFestivalPlay({ ...play, petUid }), false);
    }
    for (const variation of [-1, 10000, '0', null, 6.5, NaN, Infinity]) {
      assert.equal(isFestivalPlay({ ...play, variation }), false);
    }
    for (const kind of ['', 'duet', 'watching', null]) assert.equal(isFestivalPlay({ ...play, kind }), false);
  }
});

test('song payloads require one real street and three nonempty phrases of at most 48 taps', () => {
  const { street: _street, ...noStreet } = song;
  const { rounds: _rounds, ...noRounds } = song;
  assert.equal(isFestivalPlay(noStreet), false);
  assert.equal(isFestivalPlay(noRounds), false);
  for (const street of [0, 1, 2]) {
    assert.equal(isFestivalPlay({ ...song, street, rounds: [[2], [1], Array(48).fill(0)] }), true);
  }
  for (const street of [3, -1, 0.5, false, '1']) {
    assert.equal(isFestivalPlay({ ...song, street }), false);
  }
  for (const rounds of [
    '012', {}, undefined, [], [[0], [1]], [[0], [1], [0], [1]], [[], [0], [1]],
    [[0], '1', [2]], [[0], [2], Array(49).fill(1)], [[0], [1], [2, -1]], [[3], [1], [0]],
  ]) assert.equal(isFestivalPlay({ ...song, rounds }), false);
});

test('a watch replay fits one to five turns and two legal choices per turn', () => {
  const { turns: _turns, ...noTurns } = watch;
  assert.equal(isFestivalPlay(noTurns), false);
  assert.equal(isFestivalPlay({ ...watch, turns: [[1, 2]] }), true);
  assert.equal(isFestivalPlay({ ...watch, turns: Array(5).fill([0, 1]) }), true);
  for (const turns of [
    undefined, '00', {}, [], [[1]], [[0, 1, 2]], [[0, 0], '01'], [[true, 1]], [[1, 3]],
    [[0, 1], [3, 0]], Array(6).fill([0, 0]),
  ]) assert.equal(isFestivalPlay({ ...watch, turns }), false);
});

test('opening and shared variation scores remain playable with the same notes on different devices', () => {
  const fixtures = [
    [0, 0, '01 101 2101'], [0, 1, '10 202 0101'], [0, 42, '10 212 0210'],
    [1, 0, '01 120 2012'], [1, 42, '02 120 2010'], [1, 9999, '21 010 1010'],
    [2, 0, '212 0102 10210'], [2, 42, '201 0101 10202'], [2, 9999, '121 2102 02120'],
  ];
  for (const [street, variation, music] of fixtures) {
    const actual = [0, 1, 2].map((round) => phrase(street, round, variation));
    assert.equal(actual.map((bar) => bar.join('')).join(' '), music);
    const rounds = actual.map((notes) => replyTo(street, notes));
    assert.equal(scoreSong({ ...song, street, variation, rounds }), 3);
  }
});

test('the bridge reverses the phrase, the summit swaps star and moon without reversing it', () => {
  const heard = Object.freeze([0, 1, 2, 2]);
  assert.deepEqual(replyTo(0, heard), [0, 1, 2, 2]);
  assert.notEqual(replyTo(0, heard), heard);
  assert.deepEqual(replyTo(1, heard), [2, 2, 1, 0]);
  assert.deepEqual(replyTo(2, heard), [2, 1, 0, 0]);
  assert.equal(scoreSong({ ...song, street: 1, rounds: [[1, 0], [0, 2, 1], [2, 1, 0, 2]] }), 3);
  assert.equal(scoreSong({ ...song, street: 2, rounds: [[0, 1, 0], [2, 1, 2, 0], [1, 2, 0, 1, 2]] }), 3);
});

test('a miss restarts only its phrase; missing and extra taps cannot be scored', () => {
  const [a, b, c] = song.rounds;
  assert.equal(scoreSong(song), 3);
  assert.equal(scoreSong({ ...song, rounds: [a, [1, 2, ...b], c] }), 2);
  assert.equal(scoreSong({ ...song, rounds: [[1, ...a], [1, 2, ...b], c] }), 1);
  assert.equal(scoreSong({ ...song, rounds: [[1, 1, 1, 1, ...a], b, c] }), 1);
  assert.equal(scoreSong({ ...song, rounds: [a, b, c.slice(0, -1)] }), 0);
  assert.equal(scoreSong({ ...song, rounds: [a, [1, 2, 0, 1], c] }), 0);
  assert.equal(scoreSong({ ...song, rounds: [[...a, 2], b, c] }), 0);
  assert.equal(scoreSong({ ...song, rounds: [[...a, 2, ...a], b, c] }), 0);
});
