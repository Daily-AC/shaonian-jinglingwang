import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all } from '../dom.mjs';
import { HomeWorkshopModal } from '../../../src/components/HomeWorkshopModal.tsx';
import { button, choose, demo, findButton, fresh, game, quota, text } from './kit.mjs';
import { settle } from './actions.mjs';
import { frames } from './frames.mjs';
import { readyQuota } from './quota.mjs';

const dailyLimits = { ev_wheel:1, iv_upgrade:1, nature_roll:1, daily_signin:1, thermometer:1 };

for (const [initialTab, controls] of [
  ['wheel', [['ev_wheel', /^转动转盘/]]],
  ['iv', [['iv_upgrade', /^洗炼强化天赋/]]],
  ['nature', [['nature_roll', /^随机培育/]]],
  ['daily', [['thermometer', /^注满/], ['daily_signin', /^领取第/]]],
]) {
  test(initialTab + ': loading, offline retry, exhaustion and rejected quota cannot debit a new save', async t => {
    const b = game(t, fresh());
    const start = structuredClone(b.save);
    const patch = b.open(HomeWorkshopModal, { initialTab, quota:quota('loading') });
    const blocked = pattern => all('button').filter(btn => pattern.test(btn.textContent) && btn.disabled);
    assert.equal(blocked(/读取次数中/).length, controls.length);
    patch({ quota:quota('offline', { refresh:b.action('retry') }) });
    assert.equal(blocked(/请先点重试/).length, controls.length);
    await settle('重试');
    assert.deepEqual(b.events, [['retry']]);
    patch({ quota:readyQuota(Object.fromEntries(controls.map(([name]) => [name,0]))) });
    assert.equal(blocked(/今日次数已用完|今日已领取|今日已签到/).length, controls.length);
    const consume = t.mock.fn(async () => null);
    patch({ quota:readyQuota(dailyLimits, { consume }) });
    for (const [,label] of controls) await settle(label);
    assert.deepEqual(consume.mock.calls.map(c => c.arguments), controls.map(([name]) => [name,1]));
    assert.equal(b.toasts.length, controls.length);
    assert.ok(b.toasts.every(s => /次数不足|已经领过/.test(s)));
    assert.deepEqual(b.save, start);
    assert.equal(b.transport.mock.callCount(), 0);
  });
}

test('wheel awards land on the final frame and only the third spin costs pearls', async t => {
  const b = game(t, fresh());
  const frame = frames(t);
  t.mock.method(Math, 'random', () => 0);
  b.open(HomeWorkshopModal);
  for (const [index, price] of ['今日免费 2','今日免费 1','1,200 珍珠'].entries()) {
    await settle('转动转盘（' + price + '）');
    assert.ok(button('转动中…').disabled);
    frame(1800);
    assert.equal(b.save.party[0].evs.hp, index * 24);
    assert.equal(b.save.stats.evWheelSpins, index);
    frame(50);
    assert.equal(b.save.party[0].evs.hp, (index + 1) * 24);
    assert.equal(b.save.stats.evWheelSpins, index + 1);
    assert.equal(b.save.pearls, index === 2 ? 800 : 2000);
  }
  assert.equal(b.effects.filter(name => name === 'rouletteWin').length, 3);
  const before = b.changes;
  await settle(/^转动转盘/);
  assert.equal(b.changes, before);
});

test('a stone, capsule and tonic target the same companion across tabs, without charging pearls', async t => {
  const b = game(t);
  const start = structuredClone(b.save);
  b.open(HomeWorkshopModal, {
    initialTab:'iv', initialSpriteUid:start.party[2].uid, onSwitchWorkshop:b.action('switch'),
  });
  await settle(/^洗炼强化/);
  assert.equal(b.save.items.iv_stone, start.items.iv_stone - 1);
  assert.equal(b.save.daily.ivAttemptsLeft, start.daily.ivAttemptsLeft - 1);
  assert.deepEqual(Object.values(b.save.party[2].ivs), Object.values(start.party[2].ivs).map(v => v + 2));
  assert.equal(b.save.party[2].isShiny, true);
  await choose(/^品质胶囊/);
  assert.ok(Object.values(b.save.party[2].ivs).every(v => v === 31));
  assert.equal(b.save.items.quality_capsule, start.items.quality_capsule - 1);
  await choose('性格');
  await choose(/^预览 Ⅲ/);
  assert.ok(findButton(/^查看 12 基础/));
  await choose(/^查看 12 基础/);
  await settle(/^进阶性格/);
  assert.equal(b.save.items.nature_tonic, start.items.nature_tonic - 1);
  assert.equal(b.save.party[2].nature, '固执Ⅱ');
  assert.equal(b.save.pearls, start.pearls);
  assert.deepEqual(b.save.party[0], start.party[0]);
  assert.deepEqual(b.events, [['switch','nature']]);
});

test('a guest pays for one IV and nature roll, then can inspect badges without another debit', async t => {
  const b = game(t, fresh());
  const before = structuredClone(b.save);
  b.open(HomeWorkshopModal);
  await choose('个体');
  await settle(/^洗炼强化/);
  assert.equal(b.save.pearls, before.pearls - 800);
  assert.equal(b.save.daily.ivAttemptsLeft, 4);
  assert.notDeepEqual(b.save.party[0].ivs, before.party[0].ivs);
  await choose('性格');
  await settle(/^随机培育/);
  assert.equal(b.save.pearls, before.pearls - 1200);
  assert.equal(b.save.daily.natureAttemptsLeft, 4);
  await choose('徽章墙');
  await choose(/^展开全部 24/);
  assert.ok(findButton(/^收起全部 24/));
  await choose(/^收起全部 24/);
  assert.equal(b.changes, 2);
  await choose('关闭');
  assert.deepEqual(b.events, [['close']]);
});

test('a charm leaves the bag on equip, returns exactly once on removal and links to the hunt', async t => {
  const start = fresh();
  start.pearls = 2400;
  const b = game(t, start);
  const before = [...b.save.charmInventory].sort();
  b.open(HomeWorkshopModal, { initialTab:'charm', onOpenCharmHunt:b.action('hunt') });
  await choose('镶嵌');
  assert.equal(b.save.party[0].charms[0], 'charm_hp_1');
  assert.deepEqual(b.save.charmInventory, ['charm_atk_1']);
  await choose('卸下');
  assert.deepEqual([...b.save.charmInventory].sort(), before);
  assert.ok(b.save.party[0].charms.every(charm => charm === null));
  await choose('1,200');
  assert.equal(b.save.pearls, 1200);
  assert.equal(b.save.party[0].charms.filter(Boolean).length, 1);
  assert.equal(b.save.charmInventory.length, 2);
  await choose('1,200');
  assert.equal(b.save.pearls, 0);
  assert.equal(b.save.charmInventory.length, 3);
  await choose(/^前往护符三阶探险/);
  assert.ok(b.events.some(([name]) => name === 'hunt'));
});

test('day one grants both rewards once and free rest still restores an injured party', async t => {
  const start = fresh();
  const fullHp = start.party[0].hp;
  start.party[0].hp = 0;
  const b = game(t, start);
  b.open(HomeWorkshopModal, { initialTab:'daily' });
  assert.ok(button(/^第 2 天/).disabled);
  await settle('领取第 1 天好礼');
  assert.equal(b.save.pearls, start.pearls + 8000);
  assert.equal(b.save.items.ball_great, (start.items.ball_great ?? 0) + 3);
  assert.equal(b.save.daily.signedIn, true);
  assert.ok(button('今日已签到').disabled);
  await settle('注满阳光领取');
  assert.equal(b.save.pearls, start.pearls + 9500);
  assert.equal(b.save.party[0].hp, fullHp);
  assert.equal(b.save.daily.thermometerClaimed, true);
  assert.ok(button('今日已领取').disabled);
  await b.update(s => ({ ...s, party:[{ ...s.party[0], hp:1 }] }));
  await choose('小屋免费回血');
  assert.equal(b.save.party[0].hp, fullHp);
  assert.equal(b.save.pearls, start.pearls + 9500);
});

for (const full of [true,false]) {
  test('a locally incubated egg hatches into ' + (full ? 'storage' : 'the party') + ' with both parents intact', async t => {
    const start = demo();
    const parent = start.party[0];
    if (!full) start.party.pop();
    start.storage.push({ ...parent, uid:'other-parent', nickname:'小白兔', isStarter:false });
    const b = game(t, start);
    b.open(HomeWorkshopModal, { initialTab:'breed' });
    assert.ok(button('共鸣产蛋').disabled);
    await choose(/左树桩/);
    await choose(/^火爆兔/);
    await choose(/右树桩/);
    assert.ok(button(/已上桩/).disabled);
    await choose(/^小白兔/);
    await settle('共鸣产蛋');
    assert.equal(b.save.pearls, start.pearls - 3000);
    assert.equal(b.save.eggs[0].speciesId, 'huoxintu');
    assert.ok(!findButton('破壳而出！'));
    b.advance(12000);
    await settle('破壳而出！');
    assert.equal(b.save.eggs.length, 0);
    const baby = (full ? b.save.storage : b.save.party).at(-1);
    assert.equal(baby.speciesId, 'huoxintu');
    assert.equal(baby.level, 5);
    assert.notEqual(baby.uid, parent.uid);
    assert.ok(b.save.party.some(p => p.uid === parent.uid));
    assert.ok(b.save.storage.some(p => p.uid === 'other-parent'));
    assert.match(text(), /火芯兔/);
    assert.equal(b.transport.mock.callCount(), 0);
  });
}

test('successful quota responses replace local attempts and anchor both daily rewards to the server date', async t => {
  const b = game(t, fresh());
  const api = readyQuota({ ...dailyLimits, iv_upgrade:2, nature_roll:2 });
  const consume = t.mock.fn(async key => ({
    ok:true, activityKey:key, serverDate:'2023-03-29',
    activity:{ ...api.state.activities[key], remaining:key === 'nature_roll' ? 1 : 0 },
  }));
  const patch = b.open(HomeWorkshopModal, { initialTab:'iv', quota:{ ...api, consume } });
  await settle(/^洗炼/);
  assert.equal(b.save.daily.ivAttemptsLeft, 0);
  await choose('性格');
  await settle(/^随机培育/);
  assert.equal(b.save.daily.natureAttemptsLeft, 1);
  patch({ initialTab:'daily' });
  await settle(/^领取第/);
  await settle(/^注满/);
  assert.equal(b.save.daily.dateKey, '2023-03-29');
  assert.equal(b.save.pearls, 10300);
  assert.deepEqual(consume.mock.calls.map(c => c.arguments), [
    ['iv_upgrade',1], ['nature_roll',1], ['daily_signin',1], ['thermometer',1],
  ]);
});
