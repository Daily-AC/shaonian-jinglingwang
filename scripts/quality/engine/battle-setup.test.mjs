import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canChooseGentleStrike, gentleRecoil, getBattleHurtPath, initialBattleSpeed,
  rememberBattleSpeed, startingPlayerStages,
} from '../../../src/engine/battleSetup.ts';

test('each battle has fresh opening boosts limited to six stages and eligible teams', () => {
  const clean = { atk: 0, def: 0, spatk: 0, spdef: 0, spd: 0 };
  assert.deepEqual(startingPlayerStages(), clean);
  assert.deepEqual(startingPlayerStages(-1), clean);
  assert.deepEqual(startingPlayerStages(6, true), clean);
  const opening = startingPlayerStages(2);
  assert.deepEqual(opening, { ...clean, atk: 2, spatk: 2 });
  opening.atk = -4;
  assert.deepEqual(startingPlayerStages(2), { ...clean, atk: 2, spatk: 2 });
  assert.deepEqual(startingPlayerStages(7), { ...clean, atk: 6, spatk: 6 });
});

test('a missing shiny hurt pose never swaps in the ordinary palette', () => {
  assert.equal(getBattleHurtPath('huobaotu', true), './assets/sprites/huobaotu_shiny_hurt.png');
  assert.equal(getBattleHurtPath('huobaotu', false), './assets/sprites/huobaotu_hurt.png');
  assert.equal(getBattleHurtPath('youyalu', false), './assets/sprites/youyalu_hurt.png');
  assert.equal(getBattleHurtPath('youyalu', true), null);
  assert.equal(getBattleHurtPath('bobo', false), null);
});

test('saved speed survives blocked storage, changes persist when storage returns', () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    const key = 'snjlw_battle_speed_v1';
    const saved = new Map();
    globalThis.window = { localStorage: {
      getItem: name => saved.get(name) ?? null,
      setItem: (name, value) => saved.set(name, value),
    } };
    assert.equal(initialBattleSpeed(), 1);
    saved.set(key, '2');
    assert.equal(initialBattleSpeed(), 2);
    saved.set(key, 'bad');
    assert.equal(initialBattleSpeed(), 1);
    const playable = globalThis.window;
    globalThis.window = { get localStorage() { throw new Error('storage unavailable'); } };
    assert.equal(initialBattleSpeed(), 1);
    rememberBattleSpeed(2);
    assert.equal(initialBattleSpeed(), 2);
    globalThis.window = playable;
    assert.equal(initialBattleSpeed(), 2);
    rememberBattleSpeed(1);
    assert.deepEqual([...saved], [[key, '1']]);
    saved.clear();
    rememberBattleSpeed(2);
    assert.deepEqual([...saved], [[key, '2']]);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'window', prior);
    else delete globalThis.window;
  }
});

test('gentle strike requires an ordinary capturable wild opponent, a real party and a ball', () => {
  const encounter = { mode: 'wild', canCatch: true, allowGentleStrike: true };
  const options = { tutorial: false, temporary: false, opponents: 1, canThrow: true };
  assert.equal(canChooseGentleStrike(encounter, options), true);
  for (const change of [
    {mode: 'boss'}, {mode: 'trainer'}, {mode: 'gym'}, {canCatch: false}, {canCatch: undefined},
    {allowGentleStrike: false}, {allowGentleStrike: undefined},
  ]) assert.equal(canChooseGentleStrike({ ...encounter, ...change }, options), false);
  for (const change of [
    {tutorial: true}, {temporary: true}, {opponents: 2}, {opponents: 0}, {canThrow: false},
  ]) assert.equal(canChooseGentleStrike(encounter, { ...options, ...change }), false);
});

test('gentle recoil follows actual hit points lost, preserving unrelated fixed recoil', () => {
  for (const [recoil, ratio, damage, expected] of [
    [12, undefined, 5, 12], [12, 0, 5, 12], [0, 0.5, 10, 0], [12, 0.5, 0, 0],
    [12, 0.5, -2, 0], [12, 0.25, 1, 1], [12, 0.25, 11, 2], [12, 0.25, 60, 12],
  ]) assert.equal(gentleRecoil(recoil, ratio, damage), expected);
});
