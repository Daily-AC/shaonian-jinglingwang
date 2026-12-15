import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  V2_BATTLE_PRESETS,
  V2_BATTLE_PRESET_BY_ID,
  createBattleFighter,
  resolveVfxFamily,
  resolveBattleSpriteFlip,
  mapDomainTerrainToV2,
  captureHpFloor,
} from '../../../src/v2/battle/battleTypes.ts';

test('battle presets provide fresh independent teams and retain restrictions in training and timed duels', () => {
  const expected = {
    wild: [1, false, false, null],
    gym: [3, true, true, null],
    boss: [1, false, false, null],
    pvp: [3, true, false, 15],
  };
  assert.deepEqual(
    V2_BATTLE_PRESETS.map((s) => s.mode),
    Object.keys(expected),
  );
  for (const p of V2_BATTLE_PRESETS) {
    assert.equal(V2_BATTLE_PRESET_BY_ID[p.mode], p);
    const opponents = p.buildEnemyParty();
    const party = p.buildPlayerParty();
    assert.deepEqual([opponents.length, p.forbidItems, p.forbidRun, p.turnTimerSec], expected[p.mode]);
    assert.equal(party.length, 6);
    assert.equal(party.filter((pet) => pet.isStarter).length, 1);
    assert.equal(party[0].crownGrade, 5);
    for (const sp of [...opponents, ...party]) {
      assert.ok(sp.hp > 0 && sp.skillIds.length && sp.skillIds.length <= 4);
      assert.ok(sp.skillIds.every((id) => sp.skillPps[id] > 0));
    }
    const fighter = createBattleFighter(party[0]);
    fighter.stages.atk = 2;
    const next = createBattleFighter(party[0]);
    assert.equal(next.stages.atk, 0);
    assert.equal(next.status, 'none');
    assert.deepEqual([next.lastTakenDamage, next.lastTakenCategory, next.shieldReduce], [0, null, 0]);
    party[0].hp = 0;
    opponents[0].hp = 0;
    assert.ok(p.buildPlayerParty()[0].hp > 0);
    assert.ok(p.buildEnemyParty()[0].hp > 0);
  }
});

test('domain terrain, element and facing preserve the visual contract for both sides', () => {
  for (const [surface, inputs] of Object.entries({
    ice: ['ice'],
    sand: ['sand', 'volcano'],
    tech: ['arena', 'tech'],
    lotus: ['lotus'],
    grass: ['grass', 'wood', undefined],
  })) {
    for (const domain of inputs) assert.equal(mapDomainTerrainToV2(domain), surface);
  }
  for (const [family, types] of Object.entries({
    fire: '火',
    water: '水',
    grass: '草虫',
    electric: '电',
    ice: '冰',
    earth: '地',
    steel: '钢',
    arcane: '超鬼恶龙毒圣',
    physical: '普斗飞',
  })) {
    for (const element of types) assert.equal(resolveVfxFamily(element), family);
  }
  for (const [species, left] of [
    ['bobo', false],
    ['zhenyagusi', false],
    ['huoxintu', false],
  ]) {
    assert.equal(resolveBattleSpriteFlip(species, 'player'), left);
    assert.equal(resolveBattleSpriteFlip(species, 'enemy'), !left);
  }
});

test('the lesson HP floor disappears immediately when the final usable ball is spent or throwing is forbidden', () => {
  const lesson = {
    ...V2_BATTLE_PRESET_BY_ID.wild,
    tutorialMode: 'capture',
    initialBag: [
      { itemId: 'retired', count: 9 },
      { itemId: 'potion_small', count: 3 },
      { itemId: 'ball_normal', count: 1 },
      { itemId: 'ball_great', count: 2 },
    ],
  };
  assert.equal(captureHpFloor(lesson, {}), 1);
  assert.equal(captureHpFloor(lesson, { ball_normal: 1, ball_great: 1 }), 1);
  assert.equal(captureHpFloor(lesson, { ball_normal: 1, ball_great: 2 }), 0);
  for (const changes of [
    { forbidItems: true },
    { mode: 'pvp' },
    { tutorialMode: 'xiaowu' },
    { canCatch: false },
  ]) {
    assert.equal(captureHpFloor({ ...lesson, ...changes }, {}), 0);
  }
  assert.equal(captureHpFloor({ ...lesson, mode: 'gym', canCatch: true }, {}), 1);
});
