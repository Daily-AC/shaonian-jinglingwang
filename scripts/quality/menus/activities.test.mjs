import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all } from '../dom.mjs';
import { ActivitiesHubModal, DailyActivityAndVipModal } from '../../../src/components/V3DailyModals.tsx';
import { button, choose, findButton, game, text } from './kit.mjs';
import { settle } from './actions.mjs';
import { frames } from './frames.mjs';
import { readyQuota } from './quota.mjs';

test('legend, weather and road challenges route the corresponding opponent and stage', async t => {
  const b = game(t);
  b.open(ActivitiesHubModal, {
    onStartLegendBattle:b.action('legend'), onStartWeatherBattle:b.action('weather'),
    onStartKingRoadBattle:b.action('road'),
  });
  await choose('挑战美草鹿');
  await choose(/^绝版气象馆/);
  await choose('点击切换查看：浮空翼');
  await settle(/^挑战 浮空翼/);
  await choose(/^精灵王之路/);
  await settle('开启本周精灵王历练');
  assert.deepEqual(b.events, [
    ['legend', { speciesId:'meicaolu', level:60, weakened:false, weather:'sunny' }],
    ['weather', { speciesId:'fukongyi', level:46, weather:'rain' }],
    ['road', 0],
  ]);
  assert.ok(findButton(/^精灵王之路余2/));
});

test('the third distinct star ball grants a milestone once and prevents another free flip', async t => {
  const b = game(t);
  const start = structuredClone(b.save);
  b.open(ActivitiesHubModal);
  await choose(/^经验翻翻乐/);
  for (let i = 0; i < 3; ++i) {
    await settle('点我翻开');
    assert.equal(b.save.items.donut_mid, start.items.donut_mid + Number(i === 2));
  }
  const board = b.save.v3.flipCard;
  assert.deepEqual(board.flipped, [0,1,2]);
  assert.equal(board.todayLeft, 0);
  assert.equal(board.earnedExp, board.revealedValues.reduce((a,v) => a + v, 0));
  assert.ok(board.earnedExp > 0);
  assert.deepEqual(b.save.party.slice(1), start.party.slice(1));
  const previous = b.changes;
  const extra = findButton('点我翻开');
  if (extra) await settle('点我翻开');
  assert.equal(b.changes, previous);
});

function dream(t, quota) {
  const b = game(t);
  const frame = frames(t);
  b.open(ActivitiesHubModal, {
    initialTab:'dream', quota, onStartDreamBattle:b.action('battle'), onPickupToast:b.action('pickup'),
  });
  const stop = async count => {
    await settle('开始星光共鸣');
    for (let i = 0; i < count; ++i) frame(50);
    await settle('锁定星光！');
  };
  return { b, stop };
}

test('missing a dream pays consolation once, then a green hit carries the weakened opponent into battle', async t => {
  const { b, stop } = dream(t);
  const start = structuredClone(b.save);
  await stop(1);
  assert.equal(b.save.pearls, start.pearls + 300);
  assert.equal(b.save.items.donut_small, start.items.donut_small + 1);
  assert.equal(b.save.v3.dreamSpace.triesLeft, 2);
  assert.equal(b.save.storage.length, start.storage.length);
  await stop(6);
  assert.ok(findButton(/^直接免费捕捉/));
  await settle(/^进入虚弱对战/);
  const [[action, opponent]] = b.events;
  assert.equal(action, 'battle');
  assert.equal(opponent.level, 18);
  assert.equal(opponent.weakenRatio, 0.35);
  assert.equal(b.save.v3.dreamSpace.triesLeft, 1);
});

test('a gold hit stores one companion, with online quota consumed just once', async t => {
  const consume = t.mock.fn(async () => ({
    ok:true, serverDate:'2023-03-28', activity:{ mode:'daily_cap', remaining:1 },
  }));
  const { b, stop } = dream(t, readyQuota({ dream_space:2 }, { consume }));
  const before = structuredClone(b.save);
  await stop(7);
  assert.deepEqual(consume.mock.calls.map(c => c.arguments), [['dream_space',1]]);
  assert.equal(b.save.v3.dreamSpace.triesLeft, 1);
  assert.equal(b.save.storage.length, before.storage.length + 1);
  assert.equal(b.save.storage.at(-1).level, 18);
  assert.equal(b.save.storage.at(-1).caughtMap, '幻梦空间 · 完美共鸣');
  assert.equal(b.save.pearls, before.pearls);
  assert.equal(b.events[0][1].destination, 'warehouse');
  assert.match(b.toasts.at(-1), /完美金心共鸣/);
});

test('a blocked dream attempt leaves no running needle or local reward', async t => {
  const consume = t.mock.fn(async () => null);
  const { b } = dream(t, readyQuota({ dream_space:1 }, { consume }));
  await settle('开始星光共鸣');
  assert.ok(!findButton('锁定星光！'));
  assert.match(b.toasts.at(-1), /次数不足/);
  assert.equal(b.changes, 0);
  assert.equal(consume.mock.callCount(), 1);
});

test('signing in unlocks progress, and a bronze chest is claimable exactly once at 25 points', async t => {
  const b = game(t);
  const start = structuredClone(b.save);
  b.open(DailyActivityAndVipModal, { onNavigateTask:b.action('visit') });
  assert.ok(button(/^25 分/).disabled);
  await settle('立即签到');
  assert.equal(b.save.v3.dailyActivity.score, 10);
  assert.equal(b.save.v3.honorVip.totalSignDays, 1);
  assert.equal(b.save.v3.shells, 15);
  assert.equal(b.save.pearls, start.pearls + 1500);
  await choose('前往 →');
  assert.deepEqual(b.events, [['visit','act_summon']]);
  await b.update(s => ({ ...s, v3:{ ...s.v3, dailyActivity:{ ...s.v3.dailyActivity, score:25 } } }));
  await settle(/^25 分/);
  assert.deepEqual(b.save.v3.dailyActivity.claimedChests, [25]);
  assert.equal(b.save.pearls, start.pearls + 3500);
  assert.equal(b.save.stamps, start.stamps + 1);
  assert.equal(b.save.v3.shells, 25);
  assert.ok(button(/^25 分 · 已领/).disabled);
  await choose('荣誉 VIP');
  assert.ok(button('今日已签到').disabled);
  await choose(/^VIP 2/);
  assert.match(text(), /VIP 2/);
  assert.ok(all('button').some(btn => btn.textContent.includes('VIP 9')));
});
