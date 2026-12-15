import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pet, withEntry } from '../engine/fixtures.mjs';
import { createFreshSave } from '../../../src/engine/save.ts';
import { calcStats } from '../../../src/engine/core.ts';
import {
  cloneBattleSprite,
  getAlivePartySprites,
  getArenaBaseLevel,
  buildThreeMemberPlayerTeam,
  getDreamTowerFloorBonusExp,
  buildDreamTowerBattlePayload,
  DREAM_TOWER_FLOOR_NAMES,
  DREAM_TOWER_WEDGES,
  buildKingWarBattlePayload,
  buildTianjiOpponentLineup,
  buildTianjiBattlePayload,
  buildIllusionBattlePayload,
  rollBrawlMatchup,
  buildBrawlBattlePayload,
} from '../../../src/v2/arena/battleCenterPresets.ts';

function role() {
  const save = createFreshSave(1, '擂台样例', 'M', '测试岛', 'huoxintu', '00000003');
  save.party = [
    { ...pet('boboxiong', 100), hp: 0 },
    pet('huobaotu', 36),
    pet('shuiyuehu', 24),
    pet('youyalu', 31),
    pet('bobo', 14),
  ];
  return save;
}

function rules(preset, kind, mode, borrowed) {
  assert.deepEqual([preset.mode, preset.battleKind, preset.isOverrideTeam], [mode, kind, borrowed]);
  assert.deepEqual(
    [preset.forbidItems, preset.canCatch, preset.forbidRun, preset.initialBag],
    [true, false, false, []],
  );
  assert.equal(preset.turnTimerSec, kind === 'king' ? 20 : null);
  assert.equal(preset.terrain, 'tech');
  assert.equal(preset.weather, 'clear');
  assert.equal(
    preset.bgImage,
    mode === 'gym' ? './assets/maps/map_battle_center.jpg' : './assets/maps/battle_pvp_arena_ghibli.jpg',
  );
  const one = preset.buildPlayerParty(),
    before = structuredClone(one);
  if (!borrowed)
    assert.deepEqual(
      one.map((x) => x.level),
      [36, 24, 31, 14, 100],
    );
  one[0].hp = 0;
  one[0].ivs.hp = 9;
  one[0].evs.atk = 98;
  one[0].skillPps[firstKey(one[0])] = 0;
  one[0].charms[0] = 'fixture';
  assert.deepEqual(preset.buildPlayerParty(), before);
}
const firstKey = (p) => p.skillIds[0];

test('the arena ranks conscious partners first and loans only the missing entries for short rosters', () => {
  const save = role();
  const original = structuredClone(save);
  assert.deepEqual(
    getAlivePartySprites(save).map((p) => p.level),
    [36, 24, 31, 14],
  );
  assert.equal(getArenaBaseLevel(save), 30);
  assert.equal(getArenaBaseLevel({ party: [] }), 35);
  assert.equal(getArenaBaseLevel({ party: [save.party[0]] }), 96);
  assert.equal(getArenaBaseLevel({ party: [pet('bobo', 3)] }), 12);
  for (let size = 0; size <= 4; size++) {
    const { team, paddedCount } = buildThreeMemberPlayerTeam(
      getAlivePartySprites(save).slice(0, size),
      28,
      'sim',
    );
    assert.equal(team.length, 3);
    assert.equal(paddedCount, Math.max(0, 3 - size));
    assert.equal(new Set(team.map((p) => p.speciesId)).size, 3);
    for (const actor of team.slice(size)) {
      assert.equal(actor.level, 28);
      assert.equal(actor.crownGrade, 3);
      assert.match(actor.uid, /^sim_rental_\d_/);
      assert.match(actor.nickname, /·助阵$/);
    }
  }
  const copy = cloneBattleSprite(save.party[1], 'different');
  assert.equal(copy.uid, 'different');
  for (const key of ['ivs', 'evs', 'skillPps', 'skillIds', 'charms'])
    assert.notEqual(copy[key], save.party[1][key]);
  assert.deepEqual(save, original);
});

test('tower floors clamp at both ends and apply the promised rewards to the correct matchup', () => {
  const save = role();
  for (const [floor, expectLevel, pearls, rep, exp, grade] of [
    [-3, 29, 1850, 20, 18500, 3],
    [4.9, 35, 3200, 35, 38000, 4],
    [6, 39, 4100, 45, 51000, 5],
    [90, 41, 4550, 50, 57500, 5],
  ]) {
    const wedge = DREAM_TOWER_WEDGES[2];
    const { preset, modeId, meta } = buildDreamTowerBattlePayload(save, floor, wedge);
    rules(preset, 'tower', 'gym', false);
    assert.equal(modeId, 'dream_tower');
    assert.equal(getDreamTowerFloorBonusExp(floor), exp);
    const bounded = Math.min(7, Math.max(1, Math.floor(floor)));
    assert.deepEqual(meta, { towerFloor: bounded, bonusPearls: pearls, bonusReputation: rep });
    assert.equal(preset.rewardPearls, pearls);
    assert.ok(Math.abs(preset.rewardExpMult - (1.65 + 0.12 * bounded)) < 1e-6);
    assert.match(preset.title, /水龙试炼/);
    assert.equal(preset.id, 'v2_bc_dream_tower_f' + bounded + '_' + wedge.id);
    assert.deepEqual(
      preset.buildEnemyParty().map((p) => [p.speciesId, p.level, p.crownGrade]),
      [
        ['baoshilong', expectLevel, grade],
        ['shuiyuehu', expectLevel + 2, grade],
      ],
    );
  }
  withEntry(DREAM_TOWER_FLOOR_NAMES, 0, undefined, () => {
    const backup = buildDreamTowerBattlePayload(save, 1, DREAM_TOWER_WEDGES[0]).preset;
    assert.equal(backup.title, '梦幻之塔 第1层 · 守塔精锐');
    assert.deepEqual(
      backup.buildEnemyParty().map((p) => p.speciesId),
      ['baoshilong', 'kelebing'],
    );
  });
  const old = { ...DREAM_TOWER_WEDGES[3], previewSpecies: ['retired_fixture'] };
  assert.equal(buildDreamTowerBattlePayload(save, 1, old).preset.buildEnemyParty()[0].speciesId, 'huobaotu');
  const high = buildDreamTowerBattlePayload({ ...save, party: [pet('bobo')] }, 7, DREAM_TOWER_WEDGES[2]);
  assert.deepEqual(
    high.preset.buildEnemyParty().map((p) => p.level),
    [100, 100],
  );
});

test('four king-war rounds keep the current player order, enforce the decision clock and raise opponent strength', () => {
  const save = role();
  for (const [i, [level, pearls, rep, grade, name]] of [
    [29, 3000, 30, 3, '16 强淘汰赛'],
    [31, 5500, 50, 4, '8 强晋级赛'],
    [33, 9000, 85, 4, '四强半决赛'],
    [35, 30000, 200, 5, '世界总决赛'],
  ].entries()) {
    const { modeId, preset, meta } = buildKingWarBattlePayload(save, [-5, 1.9, 2, 12][i]);
    rules(preset, 'king', 'pvp', false);
    assert.equal(modeId, 'king_war');
    assert.deepEqual(meta, { kingRound: i, bonusPearls: pearls, bonusReputation: rep });
    assert.equal(preset.rewardPearls, pearls);
    assert.equal(preset.title, '王者之战 · ' + name);
    assert.equal(preset.id, 'v2_bc_king_round_' + i);
    assert.deepEqual(
      preset.buildEnemyParty().map((s) => [s.level, s.crownGrade]),
      [
        [level, grade],
        [level + 1, grade],
        [level + 2, grade],
      ],
    );
  }
});

test('a race borrows three distinct battle copies while the mirror restores the first three living pets to full health', () => {
  const save = role();
  save.party[1].hp = 1;
  const living = getAlivePartySprites(save),
    base = structuredClone(save);
  const enemy = buildTianjiOpponentLineup(30);
  assert.deepEqual(
    enemy.map((o) => [o.tier, o.tierLabel, o.sprite.speciesId, o.sprite.level, o.sprite.crownGrade]),
    [
      ['strong', '上等马', 'baoshilong', 34, 5],
      ['mid', '中等马', 'shuiyuehu', 30, 4],
      ['weak', '下等马', 'shandianliequan', 26, 3],
    ],
  );
  assert.deepEqual(
    buildTianjiOpponentLineup(8, -3).map((o) => o.sprite.level),
    [12, 10, 8],
  );
  assert.deepEqual(
    buildTianjiOpponentLineup(99, 3).map((o) => o.sprite.level),
    [100, 99, 95],
  );
  const first = buildTianjiBattlePayload(save, [living[2], living[0], living[1]], enemy);
  assert.equal(first.modeId, 'tianji');
  rules(first.preset, 'tianji', 'pvp', true);
  assert.deepEqual(first.meta, { bonusPearls: 3000, bonusReputation: 30 });
  assert.deepEqual(
    first.preset.buildPlayerParty().map((p) => p.speciesId),
    ['youyalu', 'huobaotu', 'shuiyuehu'],
  );
  assert.ok(first.preset.buildPlayerParty().every((p) => p.uid.startsWith('bc_tj_p_')));
  assert.ok(first.preset.buildEnemyParty().every((p) => p.uid.startsWith('bc_tj_e_')));
  const mirror = buildIllusionBattlePayload(save, living);
  rules(mirror.preset, 'illusion', 'gym', false);
  assert.equal(mirror.modeId, 'illusion');
  assert.equal(mirror.preset.hologramEnemy, true);
  const copies = mirror.preset.buildEnemyParty();
  assert.equal(copies.length, 3);
  for (const [i, p] of copies.entries()) {
    assert.equal(p.speciesId, living[i].speciesId);
    assert.equal(p.hp, calcStats(living[i]).hp);
    assert.equal(p.uid, 'bc_mirror_' + i + '_' + living[i].uid);
  }
  assert.deepEqual(save, base);
});

test('brawl rerolls are reproducible, split six entrants without duplicates and conserve the original party', () => {
  const save = role(),
    original = structuredClone(save);
  const expected = new Map([
    [0, 'cilijuxie,shandianliequan,feifeiwang,youyalu,shuiyuehu,huobaotu'],
    [7, 'xueweishi,shuiyuehu,youyalu,huobaotu,baoshilong,kelebing'],
    [2.8, 'youyalu,shandianliequan,shuiyuehu,wushitanglang,huobaotu,yanxiaohu'],
  ]);
  for (const seed of [0, 7, -7, 2.8, ...Array.from({ length: 32 }, (_, i) => i + 10)]) {
    const draw = rollBrawlMatchup(save, seed);
    assert.equal(draw.seed, seed);
    assert.equal(draw.entries.length, 6);
    assert.equal(new Set(draw.entries.map((e) => e.sprite.uid)).size, 6);
    assert.deepEqual(
      draw.entries.map((e) => e.assignedSide),
      ['player', 'player', 'player', 'enemy', 'enemy', 'enemy'],
    );
    const rivals = draw.entries.filter((p) => p.origin === 'sean').map((e) => e.sprite);
    assert.equal(rivals.length, 3);
    assert.deepEqual(rivals.map((p) => p.level).sort(), [29, 30, 31]);
    assert.ok(rivals.every((p) => p.crownGrade === 4));
    const idList = draw.entries.map((e) => e.sprite.speciesId);
    if (expected.has(Math.abs(seed))) assert.equal(idList.join(','), expected.get(Math.abs(seed)));
    const { preset, meta, modeId } = buildBrawlBattlePayload(save, draw);
    rules(preset, 'brawl', 'pvp', true);
    assert.equal(modeId, 'brawl');
    assert.deepEqual(meta, { bonusEvPool: 9, bonusPearls: 2500, bonusReputation: 25 });
    assert.deepEqual(
      [...preset.buildPlayerParty(), ...preset.buildEnemyParty()].map((p) => p.speciesId),
      idList,
    );
  }
  assert.deepEqual(save, original);
});
