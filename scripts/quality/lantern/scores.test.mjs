import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeScore, encodeScore, MAX_BEATS, MIN_BEATS } from '../../../src/features/lantern/scoreCode.ts';

const knownScores = [
  ['000', 'FL-AAAP5'],
  ['111', 'FL-AAA4S'],
  ['222', 'FL-AABHM'],
  ['0021', 'FL-AABR5'],
  ['020101', 'FL-AAS28'],
  ['012012012012', 'FL-MHKS3'],
  ['000000000000', 'FL-JDR2B'],
  ['222222222222', 'FL-2LRJM'],
];

test('shared scores stay compatible across releases, preserving leading and repeated notes', () => {
  assert.equal(MIN_BEATS, 3);
  assert.equal(MAX_BEATS, 12);
  for (const [pattern, code] of knownScores) {
    const notes = Object.freeze([...pattern].map(Number));
    assert.equal(encodeScore(notes), code);
    assert.deepEqual(decodeScore(code), notes);
  }
  for (let length = 3; length <= 12; length++) {
    const notes = Array.from({ length }, (_, i) => (i * 2 + length) % 3);
    assert.deepEqual(decodeScore(encodeScore(notes)), notes);
  }
});

test('a score accepts pasted full-width text, optional hyphen and bounded whitespace', () => {
  for (const code of ['  fl-aabr5\n', '\tFLaabr5', 'ＦＬ－ＡＡＢＲ５', 'FL-AABR5'.padStart(24)]) {
    assert.deepEqual(decodeScore(code), [0, 0, 2, 1]);
  }
  for (const input of [
    '', 'FL-', '543219', 'FL--AABR5', 'FL-AABR5.'.toLowerCase(), 'aFL-AABR5',
    'FL-AABR5\nFL-AABR5', 'FL-I1O00', 'FL-AABR5'.padEnd(25), 'FL AA BR5',
    // Valid checksums, but these bodies represent zero, one, two or thirteen beats.
    'FL-AAAAB', 'FL-AAABD', 'FL-AAAN3', 'FL-2LRKK', 'FL-9999N',
  ]) assert.equal(decodeScore(input), null, input);
});

test('invalid length and invalid lamps have distinct errors', () => {
  for (const length of [0, 1, 2, 13, 14]) {
    assert.throws(() => encodeScore(Array(length).fill(1)), {
      name: 'RangeError', message: 'Invalid chime phrase',
    });
  }
  for (const note of [-1, 3, 0.5, undefined, NaN, false, true, {}, '1']) {
    assert.throws(() => encodeScore([0, 2, note]), {
      name: 'RangeError', message: 'Invalid chime note',
    });
  }
});

test('every one-character typo and adjacent transposition in the fixtures is rejected', () => {
  for (const [, code] of knownScores) {
    for (let i = 3; i < code.length; i++) {
      for (const symbol of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-') {
        if (symbol === code[i]) continue;
        const typo = code.slice(0, i) + symbol + code.slice(i + 1);
        assert.equal(decodeScore(typo), null, typo);
      }
      if (code[i - 1] !== code[i]) {
        const swap = code.slice(0, i - 1) + code[i] + code[i - 1] + code.slice(i + 1);
        assert.equal(decodeScore(swap), null, swap);
      }
    }
  }
});
