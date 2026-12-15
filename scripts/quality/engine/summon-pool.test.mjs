import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSummonPoolForLevel, missingBronzeSpecies } from '../../../src/engine/summonPool.ts';
import { V3_ROUTE_ENCOUNTER_POOLS as pools } from '../../../src/data/spritesV3Imported.ts';

test('each expansion retains the existing roster in order and unlocks the intended next species', () => {
  const first = buildSummonPoolForLevel(1);
  const second = buildSummonPoolForLevel(2);
  const third = buildSummonPoolForLevel(3);
  const fourth = buildSummonPoolForLevel(4);
  assert.deepEqual([first.length, second.length, third.length, fourth.length], [35, 54, 88, 94]);
  assert.deepEqual(first.slice(-6), ['kongka', 'caihongma', 'ciligange', 'heizichong', 'caiqichong', 'tingjianjing']);
  assert.deepEqual(second.slice(0, 35), first);
  assert.deepEqual(third.slice(0, 54), second);
  assert.deepEqual(third.slice(-4), ['xiakuku', 'kawadi', 'fukongyi', 'gangchilongyu']);
  assert.deepEqual(fourth.slice(0, 88), third);
  assert.deepEqual(fourth.slice(-6), ['dusuhaibao', 'meicaolu', 'keruika', 'caolongshou', 'zhugeliang', 'simayi']);
  assert.deepEqual(buildSummonPoolForLevel(12), fourth);
  assert.equal(new Set(fourth).size, fourth.length);
});

test('bronze discovery consults lifetime species once per catalog entry', () => {
  const all = missingBronzeSpecies([]);
  assert.equal(all.length, 29);
  assert.equal(new Set(all).size, 29);
  assert.deepEqual(missingBronzeSpecies(all), []);
  const caught = Object.freeze([...all.filter(id => id !== 'dianmiemie'), 'baibaicao', 'missing', 'youyalu']);
  assert.deepEqual(missingBronzeSpecies(caught), ['dianmiemie']);
});

test('partial catalogs tolerate duplicates, non-bronze entries and missing definitions', () => {
  const fields = ['manor_summon_lv1', 'manor_summon_lv2', 'manor_summon_lv3', 'manor_summon_legend'];
  const original = fields.map(field => pools[field]);
  try {
    for (const field of fields) delete pools[field];
    assert.deepEqual(buildSummonPoolForLevel(4), ['xiaoxiaoya', 'dukuoyu', 'akuyao', 'dianmiemie']);
    assert.deepEqual(missingBronzeSpecies([]), []);
    pools.manor_summon_lv1 = ['bad', 'dianmiemie', 'youyalu', 'kele', 'baibaicao', 'dianmiemie'];
    pools.manor_summon_lv2 = ['kele', 'huoxintu', 'bad'];
    assert.deepEqual(buildSummonPoolForLevel(2), ['dianmiemie', 'youyalu', 'kele', 'baibaicao', 'huoxintu']);
    assert.deepEqual(missingBronzeSpecies(['dianmiemie']), ['baibaicao']);
    assert.deepEqual(missingBronzeSpecies([]), ['dianmiemie', 'baibaicao']);
  } finally {
    fields.forEach((field, i) => { pools[field] = original[i]; });
  }
});
