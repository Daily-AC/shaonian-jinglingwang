import assert from 'node:assert/strict';
import { createSpriteInstance } from '../../../src/engine/core.ts';

export const six = value => ({
  hp: value, atk: value, def: value, spatk: value, spdef: value, spd: value,
});

export function pet(speciesId = 'youyalu', level = 100, options = {}) {
  return createSpriteInstance(speciesId, level, {
    ivs: six(0), gender: 'F', rng: () => 0.5, ...options,
  });
}

// Combat, summoning and hunt rolls are sequenced. A skipped draw can alter
// the next reward even when the current reward happens to look correct.
export function usingRolls(values, action) {
  let i = 0;
  const result = action(() => {
    assert.ok(i < values.length, 'unexpected random draw');
    return values[i++];
  });
  assert.equal(i, values.length, 'the next action should start on the next roll');
  return result;
}

// Simulate a missing or new catalog entry without modifying the shipped data.
export function withEntry(catalog, key, item, check) {
  const previous = Object.getOwnPropertyDescriptor(catalog, key);
  try {
    if (item === undefined) delete catalog[key];
    else catalog[key] = item;
    return check();
  } finally {
    if (previous) Object.defineProperty(catalog, key, previous);
    else delete catalog[key];
  }
}
