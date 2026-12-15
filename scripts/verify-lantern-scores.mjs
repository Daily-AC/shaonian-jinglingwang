#!/usr/bin/env node
// node --experimental-strip-types scripts/verify-lantern-scores.mjs
import assert from 'node:assert/strict';
import { encodeScore, decodeScore } from '../src/features/lantern/scoreCode.ts';

const sample = [0, 0, 2, 1, 0];
const key = encodeScore(sample);
assert.match(key, /^FL-[A-HJ-NP-Z2-9]{5}$/);
assert.deepEqual(decodeScore('  ' + key.toLowerCase() + '  '), sample);
assert.deepEqual(decodeScore(key.replace('-', '')), sample);
assert.deepEqual(decodeScore(key.replace('-', '－')), sample);
for (const invalid of ['', '123456', 'FL-', 'FL-I1O00', key + 'x', 'prefix' + key, key + ' '.repeat(80)]) {
  assert.equal(decodeScore(invalid), null);
}
for (const invalid of [[], [2, 1], [1, 1, 3], [true, 0, 1], Array(3), Array(13).fill(0)]) {
  assert.throws(() => encodeScore(invalid), RangeError);
}

let checked = 0;
for (let n = 3; n <= 12; n++) {
  for (let i = 0; i < 3 ** n; i++) {
    const notes = i.toString(3).padStart(n, '0').split('').map(Number);
    const text = encodeScore(notes);
    assert.deepEqual(decodeScore(text), notes);
    checked++;
  }
}
assert.equal(checked, 797148);
for (const text of [key, encodeScore([0, 0, 0]), encodeScore(Array(12).fill(2))]) {
  for (let i = 3; i < text.length; ++i) {
    for (const c of 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') {
      if (text[i] !== c) assert.equal(decodeScore(text.slice(0, i) + c + text.slice(i + 1)), null);
    }
    if (i > 3 && text[i - 1] !== text[i]) {
      assert.equal(decodeScore(text.slice(0, i - 1) + text[i] + text[i - 1] + text.slice(i + 1)), null);
    }
  }
}
console.log('PASS ', checked, 'scores round-tripped, invalid lengths, room codes and typos rejected');
