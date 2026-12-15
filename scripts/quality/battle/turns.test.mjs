import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, key, one } from '../dom.mjs';
import { environment, launch, display, press } from './fixture.mjs';
import { V2_BATTLE_PRESET_BY_ID } from '../../../src/v2/battle/battleTypes.ts';

const gentle = '[data-wild-choice=gentle]';
const cancel = '[data-wild-choice=cancel]';
const balls = '[data-wild-choice=balls]';
const hp = (classic) =>
  Number(one(classic ? '.battle-hd-hp-val' : '[data-v2-hp=player]').textContent.split('/')[0]);
const ready = (classic, turn = 2) =>
  classic
    ? document.body.textContent.includes('第 ' + turn + ' 回合') &&
      document.querySelector('.battle-hd-skill-card:enabled')
    : document.querySelector('[data-v2-turn="' + turn + '"] [data-v2-skill]:enabled');
const attack = (classic) => press(classic ? '.battle-hd-skill-card' : '[data-v2-skill]');

for (const classic of [false, true]) {
  const mode = classic ? 'Classic' : 'HD';
  test(mode + ' offers a gentle strike only when the encounter and inventory permit it', async (t) => {
    environment(t);
    for (const spec of [
      { config: { allowGentleStrike: false } },
      { config: { canCatch: false } },
      { config: { mode: 'boss' } },
      { config: { forbidItemsAndRun: true } },
      { props: { tutorialMode: 'capture' } },
      { temporary: true },
      { another: true },
      { props: { inventory: { potion_small: 1, ball_normal: 0 } } },
      { props: { inventory: {} } },
    ]) {
      await launch({ ...spec, classic });
      assert.equal(document.querySelector('[data-wild-choice]'), null, JSON.stringify(spec));
    }
  });

  test(
    mode + ' cancels with Escape, protects exactly one HP, permits a reply and routes to the ball tab',
    async (t) => {
      const { until } = environment(t);
      const { party, target, update } = await launch({ classic, props: { screenShakeEnabled: false } });
      assert.equal(V2_BATTLE_PRESET_BY_ID.wild.bgImage, './assets/maps/battle_route11_windmill.75d54a7f.jpg');
      if (classic) {
        assert.equal(one('.battle-hd-camera > img').getAttribute('src'), V2_BATTLE_PRESET_BY_ID.wild.bgImage);
      } else {
        assert.equal(display.options.bgImage, V2_BATTLE_PRESET_BY_ID.wild.bgImage);
        assert.equal(display.options.getScreenShake(), false);
        await act(async () => {
          update({ screenShakeEnabled: true });
        });
        assert.equal(display.options.getScreenShake(), true);
      }
      await press(gentle);
      assert.equal(key('Escape'), true);
      one(gentle);
      await press(gentle);
      one(cancel);
      await attack(classic);
      await until(() => document.querySelector(balls), 'ready to throw');
      assert.equal(hp(classic), party[0].hp - 2);
      assert.equal(target.hp, 20);
      if (!classic) {
        assert.deepEqual(
          display.attacks.map((a) => [a.attackerSide, a.gentle, a.damage]),
          [
            ['player', true, 19],
            ['enemy', false, 2],
          ],
        );
      }
      await press(balls);
      if (classic) {
        assert.equal(one('.battle-hd-item-tab.is-active').textContent, '精灵球');
        assert.match(one('.battle-hd-item-card').textContent, /普通精灵球/);
      } else one('[data-v2-bag-item=ball_normal]');
      assert.equal(document.querySelector('[data-wild-choice]'), null);
      assert.equal(key('Escape'), true);
      one(balls);
      await attack(classic);
      await until(
        () => document.querySelector(classic ? '[data-testid=battle-result-win]' : '[data-v2-outcome=victory]'),
        'ordinary finish',
      );
    },
  );

  test(
    mode + ' scales self recoil for the trainer and prevents the enemy reply from knocking itself out',
    async (t) => {
      const { until } = environment(t);
      await launch({ classic, skill: 'fangqi_zhiliao', foeSkill: 'xuqi', foeHp: 5, hp: 22 });
      await press(gentle);
      await attack(classic);
      await until(() => document.querySelector(balls), 'gentle recoil');
      assert.equal(hp(classic), 21);
      await launch({ classic, foeSkill: 'fangqi_zhiliao', foeHp: 6 });
      await press(gentle);
      await attack(classic);
      await until(() => document.querySelector(balls), 'opponent recoil');
      assert.ok(hp(classic) < 247);
    },
  );

  test(
    mode + ' accounts for confusion, leech and poison without giving the trainer a free damage shield',
    async (t) => {
      const { until } = environment(t);
      await launch({ classic, skill: 'xunxin', foeHp: 2 });
      await press(gentle);
      await attack(classic);
      await until(() => document.querySelector(balls), 'confused opponent');
      assert.equal(hp(classic), 247);
      await launch({ classic, skill: 'jisheng_zhongzi', foe: 'xiaoshun', foeHp: 2, foeSkill: 'xuqi', hp: 40 });
      await press(gentle);
      await attack(classic);
      await until(() => document.querySelector(balls), 'capped drain');
      assert.equal(hp(classic), 41);
      await launch({ classic, skill: 'jisheng_zhongzi', foe: 'xiaoshun', foeHp: 7, foeSkill: 'xuqi', hp: 40 });
      await attack(classic);
      await until(() => ready(classic), 'ordinary drain');
      assert.equal(hp(classic), 42);
      one(gentle);
      await launch({ classic, skill: 'xuqi', foeSkill: 'judu', hp: 1 });
      await press(gentle);
      await attack(classic);
      await until(
        () => document.querySelector(classic ? '[data-testid=battle-result-lose]' : '[data-v2-outcome=defeat]'),
        'trainer vulnerable',
      );
    },
  );

  test(
    mode + ' keeps the tutorial partner alive even with damaging recoil; normal turns do not repeat gentle',
    async (t) => {
      const { until } = environment(t);
      await launch({
        classic,
        props: { tutorialMode: 'capture' },
        skill: 'fangqi_zhiliao',
        foeSkill: 'xuqi',
        hp: 1,
      });
      await attack(classic);
      await until(() => ready(classic), 'capture lesson');
      assert.equal(hp(classic), 1);
      assert.equal(document.querySelector('[data-wild-choice]'), null);
      await launch({ classic, level: 5, foeLevel: 70, foeSkill: 'xuqi', skill: 'zhuangji' });
      await press(gentle);
      await attack(classic);
      await until(() => ready(classic), 'new command');
      one(gentle);
      assert.equal(document.querySelector(cancel), null);
    },
  );
}

for (const classic of [false, true])
  test(
    (classic ? 'Classic' : 'HD') + ' opponent leech drains the trainer and can refill only its own missing HP',
    async (t) => {
      const { until } = environment(t);
      await launch({ classic, skill: 'xuqi', foe: 'xiaoshun', foeSkill: 'jisheng_zhongzi', foeHp: 7, hp: 100 });
      await press(gentle);
      await attack(classic);
      await until(() => ready(classic), 'opponent leech');
      assert.equal(hp(classic), 70);
      if (classic) assert.equal(one('.hp-bar-slant-right .hp-fill').style.width, '100%');
      else assert.equal(one('[data-v2-hp=enemy]').textContent, '20 / 20');
    },
  );
