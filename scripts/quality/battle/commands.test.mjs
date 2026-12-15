import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, key, label, mount, one } from '../dom.mjs';
import { display, environment, fixture, launch, press, BattleV2 } from './fixture.mjs';
import { V2_BATTLE_PRESET_BY_ID } from '../../../src/v2/battle/battleTypes.ts';

const choose = '[data-wild-choice]',
  gentle = '[data-wild-choice=gentle]',
  cancel = '[data-wild-choice=cancel]';
const bagButton = (classic) => (classic ? '.battle-hd-hex-btn' : '[data-v2-hex=bag]');
const skill = (classic) => (classic ? '.battle-hd-skill-card' : '[data-v2-skill]');

for (const classic of [false, true]) {
  const tag = classic ? 'Classic' : 'HD';
  test(tag + ' Escape backs out of the open bag before canceling the pending gentle strike', async (t) => {
    environment(t);
    await launch({ classic });
    if (!classic) {
      assert.equal(display.options.getScreenShake(), true);
      assert.equal(key('Escape'), true);
      one('[role=dialog][aria-label="确认离开战斗"]');
      assert.ok(!document.querySelector(choose));
      assert.equal(key('Escape'), true);
    } else assert.equal(key('Escape'), false);
    await press(gentle);
    assert.equal(key('Shift'), false);
    one(cancel);
    await press(bagButton(classic));
    assert.ok(!document.querySelector(choose));
    assert.equal(key('Escape'), true);
    one(cancel);
    assert.equal(key('Escape'), true);
    one(gentle);
    assert.ok(!document.querySelector('[role=dialog]'));
  });

  test(tag + ' the one-HP shortcut clears the focused skill and opens a real ball inventory', async (t) => {
    environment(t);
    await launch({ classic, foeHp: 1 });
    const tip = classic ? '[data-testid=battle-skill-tooltip]' : '.v2-bat-skill-tip';
    act(() => one(skill(classic)).focus());
    one(tip);
    await press('[data-wild-choice=balls]');
    if (classic) assert.equal(one('.battle-hd-item-tab.is-active').textContent, '精灵球');
    else one('[data-v2-hex=bag].v2-bat-hex-btn--active');
    assert.equal(key('Escape'), true);
    assert.ok(!document.querySelector(tip));
    one('[data-wild-choice=balls]');
  });

  test(tag + ' an item consumes this turn and clears pending gentle mode before the next choice', async (t) => {
    const { until } = environment(t);
    await launch({
      classic,
      hp: 25,
      foeSkill: 'xuqi',
      props: { inventory: { potion_small: 1, ball_normal: 1 } },
    });
    await press(gentle);
    await press(bagButton(classic));
    if (classic) {
      click(label('药水'));
      await press('.battle-hd-item-card:not(.is-empty)');
      await press('[data-target-valid=true]');
    } else await press('[data-v2-bag-item=potion_small]');
    assert.ok(!document.querySelector(choose));
    await until(() => document.querySelector(choose), 'return after healing');
    const hp = one(classic ? '.battle-hd-hp-val' : '[data-v2-hp=player]').textContent;
    assert.equal(Number(hp.split('/')[0]), 70);
    one(gentle);
  });
}

test('classic Escape dismisses a target picker first and hotkeys do not consume an unrelated key', async (t) => {
  const { until } = environment(t);
  await launch({
    classic: true,
    hp: 50,
    foeSkill: 'xuqi',
    props: { inventory: { potion_small: 1, ball_normal: 1 } },
  });
  await press(gentle);
  await press(bagButton(true));
  click(label('药水'));
  await press('.battle-hd-item-card:not(.is-empty)');
  one('[data-target-slot]');
  assert.equal(key('Escape'), true);
  one('.battle-hd-item-tab.is-active');
  assert.ok(!document.querySelector('[data-target-slot]'));
  assert.equal(key('Escape'), true);
  one(cancel);
  assert.equal(key('1'), true);
  assert.ok(!document.querySelector(choose));
  await until(() => document.querySelector('[data-wild-choice=balls]'), 'shortcut to throw');
});

async function standalone(initialBag, extra = {}) {
  const { party, target } = fixture({ skill: 'xuqi', foeSkill: 'xuqi' });
  const preset = {
    ...V2_BATTLE_PRESET_BY_ID.wild,
    canCatch: true,
    allowGentleStrike: true,
    initialBag,
    buildPlayerParty: () => party,
    buildEnemyParty: () => [target],
    turnTimerSec: null,
    ...extra,
  };
  let update;
  await act(async () => {
    update = mount(BattleV2, { preset, onExit() {} });
  });
  return { preset, update };
}
test('standalone HD battles tolerate retired item IDs and require an available ball among mixed slots', async (t) => {
  environment(t);
  const missing = { itemId: 'removed_fixture_item', count: 1 },
    empty = { itemId: 'ball_normal', count: 0 },
    potion = { itemId: 'potion_small', count: 1 },
    ball = { itemId: 'ball_great', count: 1 };
  for (const [slots, allowed] of [
    [[missing], false],
    [[empty], false],
    [[potion, empty], false],
    [[potion, ball], true],
    [[missing, empty, ball], true],
  ]) {
    await standalone(slots);
    assert.equal(Boolean(document.querySelector(choose)), allowed);
    assert.equal(display.options.getScreenShake(), true);
    await press('[data-v2-hex=bag]');
    assert.equal(Boolean(document.querySelector('[data-v2-bag-item=ball_great]:enabled')), allowed);
    assert.ok(!document.querySelector('[data-v2-bag-item=ball_normal]:enabled'));
  }
});
test('the next HD turn resets to the current decision time after a preset change', async (t) => {
  const { until } = environment(t);
  const { preset, update } = await standalone([{ itemId: 'ball_great', count: 1 }]);
  assert.ok(!document.querySelector('.v2-bat-pvp-numeral'));
  await act(async () => {
    update({ preset: { ...preset, turnTimerSec: 18 } });
  });
  const first = Promise.withResolvers();
  const play = display.playAttack.bind(display);
  display.playAttack = async (cue, impact) => {
    await first.promise;
    await play(cue, impact);
  };
  await press('[data-v2-skill]');
  assert.ok(!document.querySelector(choose));
  await act(async () => {
    first.resolve();
  });
  await until(
    () => document.querySelector('[data-v2-turn="2"] [data-v2-skill]:enabled'),
    'updated decision timer',
  );
  assert.equal(one('.v2-bat-pvp-numeral').textContent, '18');
});
