import { test } from 'node:test';
import assert from 'node:assert/strict';
import { one, key, click, label } from '../dom.mjs';
import { environment, launch, display, press } from './fixture.mjs';

const gentle = '[data-wild-choice=gentle]';
const skill = (classic) => (classic ? '.battle-hd-skill-card' : '[data-v2-skill]');
const next = (classic) =>
  classic
    ? document.body.textContent.includes('第 2 回合') && document.querySelector('.battle-hd-skill-card:enabled')
    : document.querySelector('[data-v2-turn="2"] [data-v2-skill]:enabled');
const outcome = (classic, won) =>
  classic
    ? won
      ? '[data-testid=battle-result-win]'
      : '[data-testid=battle-result-lose]'
    : won
      ? '[data-v2-outcome=victory]'
      : '[data-v2-outcome=defeat]';
const hp = (classic) =>
  Number(one(classic ? '.battle-hd-hp-val' : '[data-v2-hp=player]').textContent.split('/')[0]);
const enemyGauge = () => one('.hp-bar-slant-right .hp-fill').style.width;

for (const classic of [false, true]) {
  const mode = classic ? 'Classic' : 'HD';

  test(mode + ' the player can still lose to direct damage and recoil on a gentle turn', async (t) => {
    const { until } = environment(t);
    for (const [move, foe] of [
      ['xuqi', 'zhuangji'],
      ['fangqi_zhiliao', 'xuqi'],
    ]) {
      await launch({ classic, hp: 1, foeHp: 5, skill: move, foeSkill: foe });
      await press(gentle);
      await press(skill(classic));
      await until(() => document.querySelector(outcome(classic, false)), move + ' knockout');
      assert.ok(!document.querySelector(gentle));
      if (classic) assert.equal(hp(true), 0);
      else assert.ok(display.fainted.includes('player'));
    }
  });

  test(
    mode + ' normal recoil can finish the opponent and small protected recoil costs only its actual amount',
    async (t) => {
      const { until } = environment(t);
      await launch({ classic, skill: 'xuqi', foeSkill: 'fangqi_zhiliao', foeHp: 1 });
      await press(skill(classic));
      await until(() => document.querySelector(outcome(classic, true)), 'ordinary opponent recoil');
      await launch({ classic, skill: 'xuqi', foeSkill: 'fangqi_zhiliao', foeHp: 10 });
      await press(gentle);
      await press(skill(classic));
      await until(() => next(classic), 'partial opponent recoil');
      if (classic) assert.equal(enemyGauge(), '45%');
      else assert.equal(one('[data-v2-hp=enemy]').textContent, '9 / 20');
    },
  );

  test(mode + ' the drain heal follows only the four points removed by a controlled strike', async (t) => {
    const { until } = environment(t);
    await launch({ classic, skill: 'xiaoye_xiqu', foeSkill: 'xuqi', hp: 22, foeHp: 5 });
    await press(gentle);
    await press(skill(classic));
    await until(() => next(classic), 'controlled drain');
    assert.equal(hp(classic), 24);
    if (!classic) assert.equal(display.attacks[0].healAmount, 2);
    await launch({ classic, skill: 'xiaoye_xiqu', foeSkill: 'xuqi', hp: 22, foeHp: 5 });
    await press(skill(classic));
    await until(() => document.querySelector(outcome(classic, true)), 'ordinary drain');
    assert.ok(hp(classic) > 24);
  });

  test(
    mode + ' a capture lesson limits enemy drain to actual loss and protects against a poison tick',
    async (t) => {
      const { until } = environment(t);
      const props = { tutorialMode: 'capture' };
      await launch({ classic, props, skill: 'xuqi', foeSkill: 'xiaoye_xiqu', hp: 1, foeHp: 2 });
      await press(skill(classic));
      await until(() => next(classic), 'lesson opponent drain');
      assert.equal(hp(classic), 1);
      if (classic) assert.equal(enemyGauge(), '10%');
      else assert.equal(one('[data-v2-hp=enemy]').textContent, '2 / 20');
      await launch({ classic, props, skill: 'xuqi', foeSkill: 'judu', hp: 2 });
      await press(skill(classic));
      await until(() => next(classic), 'poison in capture lesson');
      assert.equal(hp(classic), 1);
    },
  );

  test(mode + ' an item leaves the rival free to knock itself out with recoil', async (t) => {
    const { until } = environment(t);
    await launch({
      classic,
      foeSkill: 'fangqi_zhiliao',
      foeHp: 1,
      hp: 50,
      props: { inventory: { potion_small: 1, ball_normal: 1 } },
    });
    if (classic) {
      await press('.battle-hd-hex-btn');
      click(label('药水'));
      await press('.battle-hd-item-card:not(.is-empty)');
      await press('[data-target-valid=true]');
    } else {
      await press('[data-v2-hex=bag]');
      await press('[data-v2-bag-item=potion_small]');
    }
    await until(() => document.querySelector(outcome(classic, true)), 'rival recoil on item reply');
  });

  test(
    mode + ' a one-HP opponent left poisoned may faint on the turn following a guarded strike',
    async (t) => {
      const { until } = environment(t);
      await launch({
        classic,
        skill: 'judu',
        foeSkill: 'xuqi',
        foeHp: 2,
        hp: 50,
        props: { inventory: { potion_small: 1, ball_normal: 1 } },
      });
      await press(gentle);
      await press(skill(classic));
      await until(() => next(classic), 'poison with a protected floor');
      await press('[data-wild-choice=balls]');
      if (classic) {
        click(label('药水'));
        await press('.battle-hd-item-card:not(.is-empty)');
        await press('[data-target-valid=true]');
      } else await press('[data-v2-bag-item=potion_small]');
      await until(() => document.querySelector(outcome(classic, true)), 'ordinary poison during item turn');
    },
  );
}

test('classic leech caps at the recipient’s own maximum including only the trainer costume', async (t) => {
  const { until } = environment(t);
  const props = { costumeBonus: { hpPct: 0.5 } };
  await launch({
    classic: true,
    props,
    skill: 'jisheng_zhongzi',
    foe: 'xiaoshun',
    foeHp: 12,
    foeSkill: 'xuqi',
    hp: 246,
  });
  await press(skill(true));
  await until(() => next(true), 'trainer costume heal');
  assert.equal(one('.battle-hd-hp-val').textContent, '248/370');
  await launch({
    classic: true,
    props,
    skill: 'xuqi',
    altSkill: 'zhicai',
    foe: 'xiaoshun',
    foeHp: 19,
    foeSkill: 'jisheng_zhongzi',
    hp: 246,
  });
  await press(skill(true));
  await until(() => next(true), 'opponent leech');
  assert.equal(enemyGauge(), '100%');
  assert.equal(key('2'), true);
  await until(() => enemyGauge() !== '100%', 'reveal half the opponent’s full HP');
  assert.equal(enemyGauge(), '50%');
});

test('classic only announces a capture save if the attack actually needed a cap', async (t) => {
  const { tick } = environment(t);
  for (const [move, foeHp] of [
    ['zhicai', 2],
    ['zhicai', 16],
  ]) {
    await launch({ classic: true, skill: move, foeHp, foeSkill: 'xuqi' });
    await press(gentle);
    await press(skill(true));
    const notices = [];
    for (let i = 0; i < 45 && !next(true); i++) {
      notices.push(document.body.textContent);
      await tick(320);
    }
    assert.ok(next(true));
    assert.equal(enemyGauge(), foeHp === 2 ? '5%' : '40%');
    assert.equal(
      notices.some((text) => text.includes('稳稳留住了')),
      false,
    );
  }
});
