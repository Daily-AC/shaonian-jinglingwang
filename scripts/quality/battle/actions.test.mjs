import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, label, key, one } from '../dom.mjs';
import { environment, launch, display, press } from './fixture.mjs';
import { ITEMS } from '../../../src/data/world.ts';

const gentle = '[data-wild-choice=gentle]';
const balls = '[data-wild-choice=balls]';
const commands = (classic) => (classic ? '.battle-hd-skill-card' : '[data-v2-skill]');
const turn2 = (classic) =>
  classic
    ? document.body.textContent.includes('第 2 回合') && document.querySelector('.battle-hd-skill-card:enabled')
    : document.querySelector('[data-v2-turn="2"] [data-v2-skill]:enabled');

test('an HD enemy counter retains its normal impact even when protected against recoil', async (t) => {
  const { until } = environment(t);
  await launch({ foeSkill: 'fangqi_zhiliao', foeHp: 6 });
  await press(gentle);
  await press(commands(false));
  await until(() => turn2(false), 'HD controlled strike and reply');
  assert.deepEqual(
    display.attacks.map((cue) => [cue.defenderSide, cue.gentle]),
    [
      ['enemy', true],
      ['player', false],
    ],
  );
  assert.equal(one('[data-v2-hp=enemy]').textContent, '1 / 20');
  one(balls);
  await launch({ skill: 'xuqi', foeSkill: 'xuqi' });
  await press(commands(false));
  await until(() => turn2(false), 'HD ordinary strike and reply');
  assert.deepEqual(
    display.attacks.map((cue) => cue.gentle),
    [false, false],
  );
});

test('the HD field never offers a second route to a disabled item bag', async (t) => {
  environment(t);
  for (const config of [{ hideItems: true }, { forbidItemsAndRun: true }]) {
    await launch({ config, props: { inventory: { ball_normal: 2 } } });
    assert.equal(one('[data-v2-hex=bag]').disabled, true);
    assert.ok(!document.querySelector('[data-wild-choice]'));
  }
});

for (const classic of [true, false]) {
  test(
    (classic ? 'Classic' : 'HD') +
      ' tutorial protection limits the target without discounting the voluntary recoil cost of an ordinary attack',
    async (t) => {
      const { until } = environment(t);
      await launch({
        classic,
        props: { tutorialMode: 'capture' },
        level: 10,
        hp: 31,
        foeHp: 5,
        skill: 'fangqi_zhiliao',
        foeSkill: 'xuqi',
      });
      assert.ok(!document.querySelector(gentle));
      await press(commands(classic));
      await until(() => turn2(classic), 'lesson recoil');
      // At this roll a normal hit deals 30 at 25% recoil. Only explicit gentle
      // mode would scale that seven-point cost down to one.
      const hp = one(classic ? '.battle-hd-hp-val' : '[data-v2-hp=player]').textContent;
      assert.equal(Number(hp.split('/')[0]), 24);
    },
  );
}

test('an incoming tutorial save uses the guide message, never the outward capture prompt', async (t) => {
  const { tick } = environment(t);
  await launch({
    classic: true,
    props: { tutorialMode: 'capture' },
    skill: 'xuqi',
    foeSkill: 'zhuangji',
    hp: 1,
  });
  await press(commands(true));
  const notices = [];
  for (let i = 0; i < 44 && !turn2(true); i++) {
    notices.push(document.body.textContent);
    await tick(350);
  }
  assert.ok(turn2(true));
  assert.ok(notices.some((text) => text.includes('【小武护航】')));
  assert.ok(notices.every((text) => !text.includes('稳稳留住了 1 点体力方便收服')));
});

test('canceling a pending choice does not consume Escape after the trainer has already submitted a retreat', async (t) => {
  const { until } = environment(t);
  const { result } = await launch({ classic: true });
  await press(gentle);
  const leave = label('逃跑');
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => {
    leave.click();
    window.dispatchEvent(event);
  });
  assert.equal(event.defaultPrevented, false);
  assert.ok(!document.querySelector('[data-wild-choice]'));
  await until(() => Boolean(result()), 'retreat');
  assert.equal(result().outcome, 'escape');
});

test('the ball shortcut returns to the first page even with an expanded seasonal catalog', async (t) => {
  environment(t);
  for (const id of ['fixture_blue', 'fixture_green']) {
    ITEMS[id] = { ...ITEMS.ball_normal, id, name: id };
    t.after(() => {
      delete ITEMS[id];
    });
  }
  await launch({ classic: true, foeHp: 1 });
  await press('.battle-hd-hex-btn');
  click(label('下一页道具'));
  assert.equal(label('上一页道具').disabled, false);
  assert.equal(key('Escape'), true);
  await press(balls);
  assert.equal(label('上一页道具').disabled, true);
  assert.match(one('.battle-hd-item-card').textContent, /普通精灵球/);
});
