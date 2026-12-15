import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, one } from '../dom.mjs';
import { button, choose, findButton, text } from '../menus/kit.mjs';
import { arena, roster } from './arena.mjs';
import { calcStats, expForLevel } from '../../../src/engine/core.ts';
import { COSTUMES_BY_ID } from '../../../src/data/world.ts';
import { SKILLS } from '../../../src/data/skills.ts';
import { getSpecies } from '../../../src/data/sprites.ts';

const lever = /^拉下拉杆/;
const challenge = '迎战守卫！';
const cape = '领取王者金冠披风';
// Sample each outcome via the real lever and let the existing wheel settle.
const draws = {
  pearls: 0.01,
  stamps: 0.14,
  guard: 0.28,
  skip: 0.4,
  exp: 0.51,
  elite: 0.64,
  chest: 0.76,
  heal: 0.89,
};

function spin(t, board, kind, prize = 0.5) {
  board.random.mock.mockImplementation(() => prize);
  board.random.mock.mockImplementationOnce(() => draws[kind]);
  const winCount = board.g.effects.filter((x) => x === 'rouletteWin').length;
  choose(lever);
  assert.equal(button(/^旋转中/).disabled, true);
  act(() => {
    for (let i = 0; i < 31; i++) t.mock.timers.tick(300);
  });
  assert.equal(button(lever).disabled, false);
  assert.equal(board.g.effects.filter((x) => x === 'rouletteWin').length, winCount + 1);
}

test('leaving during a spin cancels its pending award and a second press cannot spend or claim anything', (t) => {
  const save = roster(10);
  save.flags.towerFloor = 4;
  const { g, matches, original } = arena(t, 'tower', { save, roll: draws.pearls });
  choose(lever);
  assert.equal(button('回 1 层').disabled, true);
  choose('回 1 层');
  choose(/^旋转中/);
  g.advance(60);
  assert.equal(g.effects.filter((x) => x === 'rouletteTick').length, 1);
  choose('关闭');
  g.close();
  act(() => {
    for (let n = 0; n < 32; n++) t.mock.timers.tick(350);
  });
  assert.deepEqual(g.events, [['close']]);
  assert.ok(!g.effects.includes('rouletteWin'));
  assert.deepEqual(g.save, original);
  assert.equal(g.changes, 0);
  assert.deepEqual(g.toasts, []);
  assert.deepEqual(matches, []);
});

test('the wheel awards pearls, stamps and an individual chest item exactly once without touching unrelated balances', (t) => {
  const save = roster(32);
  save.flags.towerFloor = 4;
  save.stamina = 0;
  save.items.ball_ultra = 6;
  delete save.items.iv_stone;
  delete save.items.donut_mid;
  const board = arena(t, 'tower', { save });
  const { g, original, matches } = board;
  assert.equal(all('.w56-tower-floor--done').length, 3);
  assert.match(one('.w56-tower-floor--cur').textContent, /4F/);
  const expected = structuredClone(save);
  spin(t, board, 'pearls');
  expected.pearls += 7300;
  assert.match(g.toasts.at(-1), /珍珠大奖/);
  assert.deepEqual(g.save, expected);
  spin(t, board, 'stamps');
  expected.stamps += 2;
  assert.deepEqual(g.save, expected);
  for (const [roll, item, count] of [
    [0.05, 'ball_ultra', 2],
    [0.41, 'donut_mid', 2],
    [0.99, 'iv_stone', 1],
  ]) {
    spin(t, board, 'chest', roll);
    expected.items[item] = (expected.items[item] ?? 0) + count;
    assert.match(g.toasts.at(-1), /神秘宝箱/);
    assert.deepEqual(g.save, expected);
  }
  assert.deepEqual(save, original);
  assert.equal(g.changes, 5);
  assert.deepEqual(matches, []);
  assert.ok(!findButton(challenge));
});

test('tower healing restores fainted partners and depleted skills; team experience respects the level cap and roster order', (t) => {
  const save = roster(5, 47, 100);
  for (const pet of save.party) {
    pet.hp = 0;
    for (const id of pet.learnedSkillIds) pet.skillPps[id] = 0;
  }
  const board = arena(t, 'tower', { save });
  const { g, original } = board;
  spin(t, board, 'heal');
  for (const pet of g.save.party) {
    assert.equal(pet.hp, calcStats(pet, COSTUMES_BY_ID[save.equippedCostumeId].bonus).hp);
    for (const id of pet.learnedSkillIds) assert.equal(pet.skillPps[id], SKILLS[id].pp);
  }
  assert.deepEqual(save, original);
  const healed = structuredClone(g.save);
  const total = (pet) =>
    Array.from({ length: pet.level - 1 }, (_, idx) => expForLevel(idx + 1)).reduce((a, v) => a + v, pet.exp);
  spin(t, board, 'exp');
  assert.deepEqual(
    g.save.party.map((p) => p.uid),
    original.party.map((p) => p.uid),
  );
  assert.deepEqual(
    g.save.party.map((p, i) => total(p) - total(healed.party[i])),
    [2700, 2700, 0],
  );
  assert.ok(g.save.party[0].level > 5);
  assert.equal(g.save.party[2].level, 100);
  assert.deepEqual({ ...g.save, party: [] }, { ...original, party: [] });
  assert.deepEqual(save, original);
});

test('a portal advances one floor, the final portal pays the summit reward and reset keeps the earned record', (t) => {
  const save = roster(52);
  save.flags.towerFloor = 6;
  save.stats.towerBestFloor = 6;
  const board = arena(t, 'tower', { save });
  const { g, original, matches } = board;
  spin(t, board, 'skip');
  assert.deepEqual([g.save.flags.towerFloor, g.save.stats.towerBestFloor], [7, 6]);
  assert.deepEqual([g.save.pearls - original.pearls, g.save.stamps - original.stamps], [2000, 1]);
  spin(t, board, 'skip');
  assert.deepEqual([g.save.flags.towerFloor, g.save.stats.towerBestFloor], [1, 7]);
  assert.deepEqual([g.save.pearls - original.pearls, g.save.stamps - original.stamps], [28000, 6]);
  assert.match(g.toasts.at(-1), /登顶 7 层/);
  assert.ok(!findButton('回 1 层'));
  spin(t, board, 'skip');
  assert.equal(g.save.stats.towerBestFloor, 7);
  const beforeReset = structuredClone(g.save);
  choose('回 1 层');
  beforeReset.flags.towerFloor = 1;
  assert.deepEqual(g.save, beforeReset);
  assert.deepEqual(matches, []);
});

test('all seven tower floors hand combat the displayed reward and never advance on a refused launch', (t) => {
  const save = roster(20, 30, 40, 70);
  const board = arena(t, 'tower', { save, launch: () => false });
  const { g, matches } = board;
  for (const [i, [payout, stamps, level]] of [
    [4500, 1, 44],
    [6000, 1, 46],
    [8000, 2, 47],
    [10000, 2, 48],
    [13000, 3, 49],
    [17000, 3, 50],
    [26000, 5, 52],
  ].entries()) {
    const floor = i + 1;
    g.update((prev) => ({ ...prev, flags: { ...prev.flags, towerFloor: floor } }));
    const before = structuredClone(g.save);
    spin(t, board, 'guard');
    assert.match(text(), /强敌挑战/);
    choose(challenge);
    const result = matches.at(-1);
    assert.equal(result.mode, 'tower');
    assert.equal(result.enemyNpcKey, 'allen');
    assert.deepEqual(result.meta, {
      subMode: 'tower',
      towerFloor: floor,
      nextFloor: floor === 7 ? 1 : floor + 1,
      clearsTower: floor === 7,
    });
    assert.deepEqual([result.rewardPearls, result.rewardStamps, result.rewardExpMult], [payout, stamps, 1.25]);
    assert.deepEqual(
      result.enemyTeam.map((p) => p.level),
      floor < 5 ? [level] : [level, level - 1],
    );
    assert.deepEqual(g.save, before);
  }
});

test('elite guards use a two-member team, increase both rewards and become shiny only on late floors', (t) => {
  const save = roster(25);
  const board = arena(t, 'tower', { save });
  for (const [floor, prize, stamps, lead] of [
    [1, 7500, 2, 24],
    [6, 20000, 6, 30],
  ]) {
    board.g.update((prev) => ({ ...prev, flags: { ...prev.flags, towerFloor: floor } }));
    const before = structuredClone(board.g.save);
    spin(t, board, 'elite');
    assert.match(text(), /击败它即可晋级/);
    choose(challenge);
    const match = board.matches.at(-1);
    assert.deepEqual([match.rewardPearls, match.rewardStamps, match.rewardExpMult], [prize, stamps, 1.5]);
    assert.deepEqual(
      match.enemyTeam.map((p) => p.level),
      [lead, lead - 1],
    );
    assert.equal(match.enemyTeam[0].isShiny, floor === 6);
    assert.deepEqual(board.g.save, before);
  }
});

test('the four tournament matchups launch their previewed opponents and defer every payout to actual settlement', (t) => {
  const save = roster(35);
  const { g, matches } = arena(t, 'king', { save, launch: () => false });
  for (const [i, [coach, count, level, pearls, stamps]] of [
    ['xiaowu', 3, 33, 15000, 2],
    ['emily', 3, 35, 30000, 3],
    ['drj', 4, 37, 60000, 5],
    ['nicola', 4, 39, 300000, 12],
  ].entries()) {
    g.update((prev) => ({ ...prev, flags: { ...prev.flags, kingRound: i } }));
    assert.equal((text().match(/已晋级/g) || []).length, i);
    const preview = all('img[src*="/sprites/"]').map((n) => n.alt);
    const before = structuredClone(g.save);
    choose(/^出战 /);
    const result = matches.at(-1);
    assert.equal(result.mode, 'king');
    assert.equal(result.enemyNpcKey, coach);
    assert.deepEqual(
      result.enemyTeam.map((p) => getSpecies(p.speciesId).name),
      preview,
    );
    assert.equal(result.enemyTeam.length, count);
    assert.deepEqual(
      result.enemyTeam.map((p) => p.level),
      Array(count - 1)
        .fill(level)
        .concat(level + 1),
    );
    assert.deepEqual(
      [result.rewardPearls, result.rewardStamps, result.rewardExpMult],
      [pearls, stamps, i === 3 ? 2 : 1.4],
    );
    assert.deepEqual(result.meta, { subMode: 'king', nextKingRound: (i + 1) % 4, isKingFinal: i === 3 });
    assert.equal(result.enemyTeam.at(-1).isShiny, i === 3);
    assert.deepEqual(g.save, before);
    assert.ok(!findButton(cape));
  }
});

for (const honor of ['flag', 'win']) {
  test(
    'a previous tournament ' + honor + ' unlocks the cape once and equips it without spending resources',
    (t) => {
      const save = roster(30);
      if (honor === 'flag') save.flags.kingCrownHonor = true;
      else save.stats.kingWarTitles = 1;
      const { g, original } = arena(t, 'king', { save });
      const claim = button(cape);
      click(claim);
      assert.ok(!findButton(cape));
      assert.deepEqual(g.save, {
        ...original,
        ownedCostumes: [...original.ownedCostumes, 'king_crown'],
        equippedCostumeId: 'king_crown',
      });
      click(claim);
      assert.equal(g.save.ownedCostumes.filter((id) => id === 'king_crown').length, 1);
      assert.equal(g.changes, 1);
      assert.equal(g.toasts.length, 1);
      assert.deepEqual(save, original);
    },
  );
}
