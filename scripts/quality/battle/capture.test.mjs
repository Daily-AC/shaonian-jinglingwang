import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, all, key, one } from '../dom.mjs';
import { environment, launch, display, press } from './fixture.mjs';
import { ITEMS } from '../../../src/data/world.ts';

const bag = '[data-v2-hex=bag]';
const ball = '[data-v2-bag-item=ball_normal]';
const narration = () => one('.v2-bat-narration-text').textContent;
const focus = async (selector) =>
  act(async () => {
    one(selector).focus();
  });

test('an HD throw waits for its receipt, then honors a skip during timeline initialization exactly once', async (t) => {
  const { until } = environment(t, 0.3);
  const receipt = Promise.withResolvers();
  let submitted,
    dismissed = 0;
  const { target, result } = await launch({
    foeHp: 1,
    props: {
      confirmCapture: async (r) => {
        submitted = r;
        return receipt.promise;
      },
    },
  });
  await press('[data-wild-choice=balls]');
  await press(ball);
  assert.equal(display.captures.length, 0);
  assert.equal(narration(), '正在记录新伙伴，请稍等…');
  assert.deepEqual(submitted.consumedItems, { ball_normal: 1 });
  assert.equal(submitted.caughtSprite.uid, target.uid);
  assert.ok(!document.querySelector('[data-v2-outcome]'));
  await act(async () => {
    receipt.resolve({
      dismiss() {
        dismissed++;
      },
      updatePet() {},
    });
  });
  const shot = display.captures[0];
  assert.deepEqual(
    [shot.cue.ballItemId, shot.cue.ballAssetPath, shot.cue.caught, shot.cue.shakes],
    ['ball_normal', './assets/items/ball_normal.png', true, 3],
  );
  assert.equal(narration(), '投出了【普通精灵球】，尝试收服【棉棉球】…');
  await press('[data-v2-capture-skip]');
  assert.equal(shot.skips, 0);
  await act(async () => {
    shot.ready();
  });
  await until(() => document.querySelector('[data-v2-outcome=captured]'));
  assert.equal(shot.skips, 1);
  assert.equal(dismissed, 0);
  assert.equal(key('Escape'), true);
  assert.equal(dismissed, 1);
  assert.equal(result(), undefined);
});

test('the welcome happens after the throw and the normal animation can finish without skipping', async (t) => {
  const { until } = environment(t, 0.25);
  const { target, result } = await launch({ lead: 'youyalu', foe: 'bobo', foeHp: 1 });
  await press('[data-wild-choice=balls]');
  await press(ball);
  const shot = display.captures[0];
  assert.equal(shot.cue.caught, true);
  await act(async () => {
    shot.ready();
    shot.cue.onWelcome();
  });
  assert.equal(shot.skips, 0);
  assert.equal(narration(), '幼芽鹿跳起来迎接波波！');
  await act(async () => {
    shot.finish();
  });
  await until(() => document.querySelector('[data-v2-outcome=captured]'));
  assert.equal(key('Escape'), true);
  assert.equal(result().outcome, 'caught');
  assert.deepEqual(result().consumedItems, { ball_normal: 1 });
  assert.equal(result().caughtBallId, 'ball_normal');
  assert.equal(result().caughtSprite.uid, target.uid);
  assert.equal(result().caughtSprite.speciesId, 'bobo');
});

test('the lesson badge and actual roll agree at and beyond the 65% threshold, even with missing icon metadata', async (t) => {
  const { until } = environment(t, 0.98);
  const source = ITEMS.ball_normal;
  t.after(() => {
    ITEMS.ball_normal = source;
  });
  for (const [hp, lesson, successful] of [
    [13, true, true],
    [14, true, false],
    [13, false, false],
  ]) {
    if (hp === 14) ITEMS.ball_normal = { ...source, iconPath: undefined, catchBonus: undefined };
    else ITEMS.ball_normal = source;
    await launch({ foeHp: hp, props: { tutorialMode: lesson ? 'capture' : undefined } });
    await press(bag);
    const before = Math.random.mock.callCount();
    await focus(ball);
    const tooltip = one('.v2-bat-skill-tip-cat').textContent;
    assert.equal(tooltip, successful ? '100% 必中' : hp === 13 ? '预计 54%' : '预计 51%');
    assert.equal(Math.random.mock.callCount(), before, 'hovering must not consume a catch roll');
    await press(ball);
    const shot = display.captures[0];
    assert.equal(shot.cue.caught, successful);
    assert.equal(shot.cue.ballAssetPath, './assets/items/ball_normal.png');
    assert.equal(shot.cue.shakes, successful ? 3 : 2);
    await act(async () => {
      shot.ready();
    });
    assert.equal(shot.skips, 0);
    await act(async () => {
      key(' ', { code: 'Space' });
    });
    assert.equal(shot.skips, 1);
    if (successful) {
      one('[data-v2-outcome=captured]');
    } else {
      await until(
        () => document.querySelector('[data-v2-turn="2"] [data-v2-bag-item=ball_normal]:enabled'),
        'failed catch turn stays on ball bag',
      );
      assert.equal(display.attacks.length, 1);
      assert.equal(display.attacks[0].attackerSide, 'enemy');
      assert.ok(!document.querySelector('[data-v2-outcome]'));
    }
  }
});

test('the classic bag still lets the opponent answer an unsuccessful throw', async (t) => {
  const { until } = environment(t, 0.98);
  await launch({ classic: true, foeHp: 1 });
  await press('[data-wild-choice=balls]');
  await press('.battle-hd-item-card');
  await until(
    () => document.body.textContent.includes('第 2 回合') && document.querySelector('.battle-hd-item-card'),
    'wild reply stays on ball bag',
  );
  assert.ok(Number(one('.battle-hd-hp-val').textContent.split('/')[0]) < 247);
});

test('a classic heavy hit uses a short dim flash only when shaking is enabled', async (t) => {
  const { tick } = environment(t);
  for (const enabled of [true, false]) {
    const { update } = await launch({ classic: true, props: { screenShakeEnabled: !enabled } });
    await act(async () => {
      update({ screenShakeEnabled: enabled });
    });
    const seen = new Set(),
      dialogue = [];
    await press('[data-wild-choice=gentle]');
    await press('.battle-hd-skill-card');
    for (let i = 0; i < 45; i++) {
      const overlay = all('div').find(
        (el) => el.style.background === 'rgb(255, 247, 219)' && el.style.pointerEvents === 'none',
      );
      if (overlay) {
        assert.equal(overlay.style.position, 'absolute');
        seen.add(overlay.style.opacity);
      }
      dialogue.push(document.body.textContent);
      if (document.querySelector('[data-wild-choice=balls]')) break;
      await tick(480);
    }
    assert.deepEqual([...seen], enabled ? ['0.12'] : []);
    assert.ok(dialogue.some((text) => text.includes('稳稳留住了 1 点体力方便收服')));
  }
});

test('a healthy actor taking confusion damage is not forced to zero or one', async (t) => {
  const { until } = environment(t, 0.3);
  await launch({ classic: true, skill: 'xunxin', foeHp: 8 });
  await press('[data-wild-choice=gentle]');
  await press('.battle-hd-skill-card');
  await until(
    () =>
      document.body.textContent.includes('第 2 回合') && document.querySelector('[data-wild-choice=gentle]'),
  );
  assert.equal(one('.hp-bar-slant-right .hp-fill').style.width, '30%');
});

test('regular leech never overheals a full party member', async (t) => {
  const { until } = environment(t);
  await launch({ classic: true, skill: 'jisheng_zhongzi', foe: 'xiaoshun', foeHp: 12, foeSkill: 'xuqi' });
  await press('.battle-hd-skill-card');
  await until(
    () =>
      document.body.textContent.includes('第 2 回合') && document.querySelector('[data-wild-choice=gentle]'),
  );
  assert.equal(one('.battle-hd-hp-val').textContent, '247/247');
});
