import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, key, label, one, unmount } from '../dom.mjs';
import { display, environment, launch, press } from './fixture.mjs';
import { ITEMS } from '../../../src/data/world.ts';

const attack = '[data-v2-skill]:enabled';
const outcome = (kind) => '[data-v2-outcome=' + kind + ']';

test('a lost canvas can be retried once and an explicit exit keeps the party and inventory intact', async (t) => {
  environment(t);
  const { result, party } = await launch({ props: { onFallbackClassic: undefined } });
  const initial = structuredClone(party);
  const old = display;
  act(() => {
    old.options.onError('绘制失败');
    old.options.onError('重复错误');
  });
  const dialog = one('[role=alertdialog]');
  assert.match(dialog.textContent, /绘制失败/);
  assert.doesNotMatch(dialog.textContent, /重复错误/);
  await act(async () => {
    label('重试渲染').click();
  });
  assert.equal(old.destroyed, true);
  assert.ok(display !== old);
  assert.ok(!document.querySelector('[role=alertdialog]'));
  act(() => old.options.onError('已结束的舞台'));
  one(attack);
  act(() => display.options.onError('绘制失败'));
  click(label('退出战斗'));
  const exit = result();
  assert.equal(exit.outcome, 'escape');
  assert.deepEqual(exit.updatedParty, initial);
  assert.notEqual(exit.updatedParty, party);
  assert.notEqual(exit.updatedParty[0].skillPps, party[0].skillPps);
  assert.deepEqual(exit.consumedItems, {});
  assert.deepEqual([exit.earnedPearls, exit.earnedStamps, exit.earnedExp, exit.playerDeaths], [0, 0, 0, 0]);
});

test('the live stage hands rendering failure back to classic once and ignores retired callbacks', async (t) => {
  environment(t);
  const failures = [];
  await launch({ props: { onFallbackClassic: (r) => failures.push(r) } });
  const { options } = display;
  act(() => {
    options.onError('图形上下文丢失');
    options.onError('重复');
    options.onReady({ backend: 'late' });
  });
  assert.deepEqual(failures, ['图形上下文丢失']);
  assert.ok(!document.querySelector('[role=alertdialog]'));
  unmount();
  act(() => {
    options.onError('迟到');
    options.onProgress(75, '迟到');
    options.onImpactHudShake('player', true);
  });
  assert.deepEqual(failures, ['图形上下文丢失']);
});

test('an unusable empty legacy roster triggers the render boundary instead of recording a battle loss', async (t) => {
  environment(t);
  const reported = [];
  const log = console.error.bind(console);
  t.mock.method(console, 'error', (...args) => {
    const error = args.find((value) => value instanceof TypeError);
    if (!error) return log(...args);
    reported.push(error.name);
  });
  let fallbacks = 0;
  const { result } = await launch({ props: { party: [], onFallbackClassic: () => fallbacks++ } });
  assert.equal(fallbacks, 1);
  assert.equal(result(), undefined);
  assert.ok(!document.querySelector('[data-v2-battle-bridge]'));
  assert.ok(reported.includes('TypeError'));
});

test('an expanded inventory lists each usable ball and remedy once, dropping stale IDs, empty stacks and non-battle goods', async (t) => {
  environment(t);
  ITEMS.ball_fixture = { ...ITEMS.ball_normal, id: 'ball_fixture', name: '样例精灵球' };
  t.after(() => {
    delete ITEMS.ball_fixture;
  });
  const inventory = {
    ball_great: 3,
    ball_normal: 2.9,
    ball_ultra: -1,
    potion_small: 0,
    potion_high: 2,
    pp_elixir: 1,
    donut_small: 2,
    ball_fixture: 4,
    retired_fixture: 5,
    fixture_missing: null,
  };
  await launch({ config: { canCatch: undefined, weather: undefined, bgImage: '' }, props: { inventory } });
  assert.equal(display.options.weather, 'clear');
  await press('[data-v2-hex=bag]');
  const stacks = () =>
    all('[data-v2-bag-item]').map((item) => [
      item.dataset.v2BagItem,
      item.querySelector('.v2-bat-item-count').textContent,
    ]);
  assert.deepEqual(stacks(), [
    ['ball_normal', '×2'],
    ['ball_great', '×3'],
    ['ball_fixture', '×4'],
    ['pp_elixir', '×1'],
    ['potion_high', '×2'],
  ]);
  await launch({ config: { mode: 'trainer', canCatch: false }, props: { inventory } });
  await press('[data-v2-hex=bag]');
  assert.deepEqual(stacks(), [
    ['pp_elixir', '×1'],
    ['potion_high', '×2'],
  ]);
});

test('first-gym defeats offer one relevant next action based on level, inventory and team capacity', async (t) => {
  const { until } = environment(t);
  const config = { mode: 'gym', gymId: 'gym_victory', canEscape: false, canCatch: false };
  for (const [level, inventory, text] of [
    [8, { donut_small: 2 }, '练到 9 级'],
    [9, { donut_small: 2 }, '小甜甜圈'],
    [9, { retired_fixture: 2, ball_great: 2 }, '收服新伙伴'],
    [10, { potion_high: 1 }, '轮流让伙伴出战练级'],
  ]) {
    const { result } = await launch({
      level,
      hp: 1,
      foeLevel: 40,
      foe: 'feifeitouling',
      skill: 'xuqi',
      foeSkill: 'linghun_ganshe',
      config,
      props: { inventory, gymBadgeCount: 0 },
    });
    assert.equal(one('[data-v2-hex=run]').disabled, true);
    await press(attack);
    await until(() => document.querySelector(outcome('defeat')), 'gym result');
    assert.ok(one(outcome('defeat')).textContent.includes(text), text);
    assert.equal(key('Escape'), true);
    assert.equal(result().outcome, 'lose');
    assert.equal(result().playerDeaths, 1);
    assert.equal(result().earnedExp, 0);
    assert.deepEqual(result().consumedItems, {});
  }
});

test('gym and legendary settlements map earned goods and ranks without applying an outcome twice', async (t) => {
  const { until } = environment(t);
  for (const mode of ['gym', 'legend', 'tianji']) {
    const rewardItems = [{ itemId: 'potion_small', count: 2 }];
    const { result, party } = await launch({
      config: { mode, canCatch: false, rewardPearls: 132, rewardStamps: 3, rewardItems },
    });
    const pre = structuredClone(party);
    await press(attack);
    await until(() => document.querySelector(outcome('victory')), 'settlement');
    assert.equal(key('Escape'), true);
    const won = result();
    assert.equal(won.outcome, 'win');
    assert.deepEqual([won.turns, won.turnsPlayed, won.earnedPearls, won.earnedStamps], [1, 1, 132, 3]);
    assert.deepEqual(won.earnedItems, rewardItems);
    assert.notEqual(won.earnedItems[0], rewardItems[0]);
    assert.equal(won.gymRank, mode === 'gym' ? '3A' : undefined);
    assert.equal(won.legendRank, mode === 'legend' ? 'S' : undefined);
    assert.deepEqual(party, pre);
    assert.equal(key('Escape'), true);
    assert.ok(result() === won);
  }
});

test('player and enemy wing feedback expires independently, renews a heavy hit and does not outlive the stage', async (t) => {
  const { tick } = environment(t);
  await launch();
  const [player, enemy] = all('.v2-bat-wing-frame');
  const hit = 'v2-bat-wing-frame--hit',
    heavy = hit + '-heavy';
  act(() => {
    display.options.onImpactHudShake('player', false);
    display.options.onImpactHudShake('enemy', true);
  });
  assert.ok(player.classList.contains(hit));
  assert.ok(enemy.classList.contains(heavy));
  await tick(200);
  act(() => display.options.onImpactHudShake('player', true));
  assert.equal(player.classList.contains(hit), false);
  assert.ok(player.classList.contains(heavy));
  await tick(180);
  assert.equal(enemy.classList.contains(heavy), false);
  assert.ok(player.classList.contains(heavy));
  await tick(200);
  assert.equal(player.classList.contains(heavy), false);
  act(() => {
    display.options.onImpactHudShake('player', true);
    display.options.onImpactHudShake('enemy', false);
  });
  const retired = display;
  unmount();
  await tick(1000);
  assert.equal(retired.destroyed, true);
});

test('doubling animation speed never shortens the twenty-second choice or dispatches the pending strike twice', async (t) => {
  const { tick, until } = environment(t);
  await launch({ config: { forcedTimerEnabled: true }, foeSkill: 'xuqi' });
  assert.equal(one('.v2-bat-pvp-numeral').textContent, '20');
  if (display.options.getPlaybackSpeed() === 1) await press('.v2-bat-speed');
  assert.equal(display.options.getPlaybackSpeed(), 2);
  await press('[data-wild-choice=gentle]');
  for (let second = 1; second < 20; second++) await tick(1000);
  assert.equal(one('.v2-bat-pvp-numeral').textContent, '1');
  assert.equal(display.attacks.length, 0);
  await tick(1000);
  await tick(1);
  await until(() => document.querySelector('[data-v2-turn="2"] [data-v2-skill]:enabled'), 'timeout turn');
  assert.deepEqual(
    display.attacks.map((a) => [a.attackerSide, a.gentle, a.damage]),
    [
      ['player', true, 19],
      ['enemy', false, 0],
    ],
  );
  assert.equal(one('.v2-bat-pvp-numeral').textContent, '20');
  await press('.v2-bat-speed');
  assert.equal(display.options.getPlaybackSpeed(), 4);
  await press('.v2-bat-speed');
  assert.equal(display.options.getPlaybackSpeed(), 1);
});

test('a forced replacement hides the clock until a living partner enters and never costs an extra turn', async (t) => {
  const { tick, until } = environment(t);
  await launch({ backup: true, hp: 1, skill: 'xuqi', props: { timerEnabled: true } });
  await press('[data-v2-skill]:enabled');
  const active = '[data-v2-switch-idx="1"]:enabled';
  await until(() => document.querySelector(active), 'replacement prompt');
  assert.equal(one('[data-v2-switch-idx="0"]').disabled, true);
  assert.equal(display.attacks.length, 2);
  assert.ok(!document.querySelector('.v2-bat-pvp-numeral'));
  assert.equal(key('Escape'), true);
  assert.ok(document.activeElement === one(active));
  await tick(30000);
  assert.equal(display.attacks.length, 2);
  await press(active);
  await until(
    () => document.querySelector('[data-v2-turn="2"] [data-v2-skill]:enabled'),
    'replacement finished',
  );
  assert.equal(display.attacks.length, 2);
  assert.equal(display.syncs.at(-1).side, 'player');
  assert.equal(display.syncs.at(-1).animate, true);
  assert.equal(one('.v2-bat-pvp-numeral').textContent, '20');
});

test('a voluntary partner change gives the opponent its single reply and the result keeps the changed HP', async (t) => {
  const { until } = environment(t);
  const { party, result } = await launch({ backup: true });
  await press('[data-v2-hex=party]');
  assert.equal(one('[data-v2-switch-idx="0"]').disabled, true);
  await press('[data-v2-switch-idx="1"]');
  await until(() => document.querySelector('[data-v2-turn="2"] [data-v2-skill]:enabled'), 'ordinary switch');
  assert.deepEqual(
    display.attacks.map((a) => a.attackerSide),
    ['enemy'],
  );
  await press('[data-v2-hex=run]');
  click(label('继续战斗'));
  assert.equal(result(), undefined);
  await press('[data-v2-hex=run]');
  click(label('确认离开'));
  assert.equal(result().outcome, 'escape');
  assert.equal(result().turns, 2);
  assert.equal(result().updatedParty[0].hp, party[0].hp);
  assert.ok(result().updatedParty[1].hp < party[1].hp);
});
