import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALL_SPECIES } from '../../../src/data/sprites.ts';

test('a reduced catalog without either medal tier falls back to the first twenty available partners', async (t) => {
  const original = [...ALL_SPECIES];
  const pool = original.filter((entry) => entry.starTier.metal === 'bronze').slice(0, 24);
  assert.equal(pool.length, 24);
  try {
    const excluded = [
      { ...pool[0], isMega: true, starTier: { metal: 'gold' } },
      { ...pool[1], isMega: true, starTier: { metal: 'silver' } },
      { ...pool[2], isLegendary: true, starTier: { metal: 'silver' } },
    ];
    ALL_SPECIES.splice(0, ALL_SPECIES.length, ...pool, ...excluded);
    const { game, draws } = await import('./fixture.mjs');
    const { send } = game(t, (s) => { s.items.egg_silver = 1; s.items.egg_gold = 1; });
    const draw = draws(t);
    for (const [tier, index] of [['silver', 0], ['gold', 19]]) {
      draw([0, 20, index]);
      const hatch = send('gachaEggShop', { action: 'hatch', tier });
      assert.equal(hatch.result.sprite.speciesId, pool[index].id);
    }
  } finally {
    ALL_SPECIES.splice(0, ALL_SPECIES.length, ...original);
  }
});
