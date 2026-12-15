import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, click } from '../dom.mjs';
import { ShopAndCostumeModal } from '../../../src/components/ShopAndCostumeModal.tsx';
import { button, choose, demo, findButton, game, norm, quota, text } from './kit.mjs';
import { actions, settle } from './actions.mjs';
import { readyQuota } from './quota.mjs';

function card(name) {
  const row = all('.w24-shop-card, .flash-subcard').find(el => norm(el.textContent).startsWith(name));
  assert.ok(row, 'Missing offer ' + name);
  return row;
}

test('partial stacks charge for the space left and prevent further purchases at capacity', async t => {
  const start = demo();
  start.items.ball_normal = 997;
  start.pearls = 1000;
  const b = game(t, start);
  b.open(ShopAndCostumeModal, { initialTab:'shop' });
  await choose('×5');
  await choose('买×5', card('普通精灵球'));
  assert.equal(b.save.pearls, 600);
  assert.equal(b.save.items.ball_normal, 999);
  assert.match(b.toasts.at(-1), /×2.*-400/);
  assert.equal(button('已满', card('普通精灵球')).disabled, true);
  assert.equal(button('买×5', card('高级精灵球')).disabled, true);
  await choose('×1');
  await choose('买×1', card('高级精灵球'));
  assert.equal(b.save.items.ball_great, start.items.ball_great + 1);
  assert.equal(b.save.pearls, 0);
  assert.equal(b.changes, 2);
});

test('the rare purchase and sell prompts are cancellable, with inventory and pearls settled once', async t => {
  const b = game(t);
  const start = b.save;
  b.open(ShopAndCostumeModal, { initialTab:'shop' });
  await choose('买×1', card('大师精灵球'));
  assert.match(text(), /确认花费 28,000 珍珠购买 1 个【大师精灵球】/);
  await choose('取消');
  assert.equal(b.changes, 0);
  await choose('买×1', card('大师精灵球'));
  await choose('确认');
  assert.equal(b.save.pearls, start.pearls - 28000);
  assert.equal(b.save.items.ball_master, 4);
  assert.ok(!findButton('确认'));
  await choose(/^卖出回收/);
  await choose('全卖', card('大师精灵球'));
  assert.match(text(), /确认回收 4 个珍贵道具【大师精灵球】.*56,000/);
  await choose('取消');
  assert.equal(b.changes, 1);
  await choose('全卖', card('大师精灵球'));
  await choose('确认');
  assert.equal(b.save.items.ball_master, 0);
  assert.equal(b.save.pearls, start.pearls + 28000);
  assert.equal(b.changes, 2);
  await choose('关闭');
  assert.deepEqual(b.events, [['close']]);
});

test('the sell bridge receives only the selected item and does not debit the local save', async t => {
  const b = game(t);
  b.open(ShopAndCostumeModal, { initialTab:'shop', onSellItem:b.action('sell') });
  await choose(/^培育与特产/);
  await choose('买×1', card('小甜甜圈'));
  assert.equal(b.save.items.donut_small, 13);
  const before = b.save.pearls;
  await choose(/^卖出回收/);
  await choose('×5');
  await choose('卖×5', card('小甜甜圈'));
  assert.deepEqual(b.events, [['sell','donut_small',5]]);
  assert.equal(b.save.pearls, before);
  assert.equal(b.save.items.donut_small, 13);
});

for (const [currency, cost] of [['pearls',19500], ['stamps',10]]) {
  test('changing out of a new costume and back spends ' + currency + ' only once', async t => {
    const start = demo();
    start.pearls = currency === 'pearls' ? cost : 0;
    start.stamps = 10;
    const b = game(t, start);
    b.open(ShopAndCostumeModal);
    await choose(currency === 'pearls' ? '19,500 购买' : '10 邮票兑换');
    const owned = b.save.equippedCostumeId;
    assert.ok(!start.ownedCostumes.includes(owned));
    assert.deepEqual(b.save.ownedCostumes, [...start.ownedCostumes, owned]);
    assert.equal(b.save[currency], 0);
    assert.equal(b.save.stamps, currency === 'stamps' ? 0 : 10);
    assert.match(text(), /当前穿戴：冰雪企鹅披风/);
    await choose('换上这件');
    assert.equal(b.save.equippedCostumeId, 'starter_cap');
    const offers = all('button').filter(el => norm(el.textContent) === '换上这件');
    await click(offers.at(-1));
    assert.equal(b.save.equippedCostumeId, owned);
    assert.equal(b.save[currency], 0);
    assert.equal(b.save.ownedCostumes.length, 5);
    assert.equal(button('✓ 已穿戴').disabled, true);
  });
}

test('stamp exchanges grant exact quantities, and an exhausted balance cannot pay for a draw', async t => {
  const b = game(t);
  const start = b.save;
  b.open(ShopAndCostumeModal, { initialTab:'stamp' });
  await choose('兑换', card('品质胶囊'));
  assert.equal(b.save.items.quality_capsule, start.items.quality_capsule + 1);
  assert.equal(b.save.stamps, 18);
  assert.equal(button('抽奖 20').disabled, true);
  await choose('兑换', card('大甜甜圈'));
  assert.equal(b.save.items.donut_large, start.items.donut_large + 2);
  await choose('兑换', card('攻战神炽印'));
  assert.equal(b.save.charmInventory.length, start.charmInventory.length + 1);
  assert.equal(b.save.stamps, 2);
  assert.equal(b.changes, 3);
});

test('free blessings wait for sync, retry offline and obey the server day and exhausted quota', async t => {
  const b = game(t);
  const patch = b.open(ShopAndCostumeModal, { initialTab:'stamp', quota:quota('loading') });
  assert.equal(button('读取状态中…').disabled, true);
  patch({ quota:quota('offline', { refresh:b.action('retry') }) });
  await settle('重试');
  assert.deepEqual(b.events, [['retry']]);
  patch({ quota:readyQuota({ bill_blessing:0 }) });
  assert.ok(findButton('✓ 今日已领取祝福'));
  assert.equal(b.changes, 0);
  const api = readyQuota({ bill_blessing:1 });
  const consume = t.mock.fn(async () => null);
  patch({ quota:{...api, consume} });
  await settle('免费领取祝福');
  assert.match(b.toasts.at(-1), /已经领过/);
  assert.equal(b.changes, 0);
  consume.mock.mockImplementation(async () => ({ ok:true, serverDate:'2023-03-29' }));
  await settle('免费领取祝福');
  assert.deepEqual(consume.mock.calls.map(c => c.arguments), [['bill_blessing',1],['bill_blessing',1]]);
  assert.equal(b.save.v3.billBlessingDay, '2023-03-29');
  assert.equal(b.changes, 1);
  assert.equal(b.transport.mock.callCount(), 0);
});

test('a local draw awards one full prize and blocks the next spin below twenty stamps', async t => {
  const b = game(t);
  const start = b.save;
  b.open(ShopAndCostumeModal, { initialTab:'stamp' });
  t.mock.method(Math, 'random', () => 0.999);
  await choose('抽奖 20');
  assert.equal(b.save.items.donut_large, start.items.donut_large + 4);
  assert.equal(b.save.stamps, 18);
  assert.equal(button('抽奖 20').disabled, true);
  assert.match(b.toasts.at(-1), /大甜甜圈 ×4/);
  assert.equal(b.changes, 1);
});

test('the item, outfit, draw and exchange paths send versioned requests and display server prizes', async t => {
  const b = game(t);
  const server = actions(b,
    { itemId:'ball_normal', itemName:'普通精灵球', count:5, unitPrice:200, totalCost:1000, remainingPearls:119000, ownedCount:30 },
    { costumeId:'ice_penguin', costumeName:'冰雪企鹅披风', currency:'pearls', cost:19500, remainingPearls:100500, remainingStamps:38 },
    { action:'draw', mode:'single', stampsSpent:20, remainingStamps:18, prizes:[{ itemId:'egg_gold', label:'黄金蛋奖励', count:1 }] },
    { action:'exchange', kind:'item', offerId:'st_capsule', targetId:'quality_capsule', name:'兑换奖励', count:1, stampsSpent:20, remainingStamps:18 },
  );
  const patch = b.open(ShopAndCostumeModal, { initialTab:'shop', authoritativeAction:server.bridge });
  await choose('×5');
  await settle('买×5', card('普通精灵球'));
  assert.match(b.toasts.at(-1), /普通精灵球.*×5.*1,000/);
  patch({ initialTab:'costume' });
  await settle('19,500 购买');
  assert.match(b.toasts.at(-1), /冰雪企鹅披风/);
  patch({ initialTab:'stamp' });
  await settle('抽奖 20');
  assert.match(b.toasts.at(-1), /黄金蛋奖励/);
  await settle('兑换', card('品质胶囊'));
  assert.match(b.toasts.at(-1), /兑换奖励/);
  const base = { slotIndex:1, expectedVersion:3 };
  assert.deepEqual(server.calls, [
    ['/api/actions/shop/buy-item', 'POST', { ...base, itemId:'ball_normal', count:5 }],
    ['/api/actions/shop/buy-costume', 'POST', { ...base, costumeId:'ice_penguin' }],
    ['/api/actions/shop/stamp-draw', 'POST', { ...base, action:'draw', mode:'single' }],
    ['/api/actions/shop/stamp-draw', 'POST', { ...base, action:'exchange', offerId:'st_capsule' }],
  ]);
  assert.equal(b.changes, 0);
});

test('a version conflict unlocks the controls without local rewards or false success', async t => {
  const b = game(t);
  const server = actions(b);
  const patch = b.open(ShopAndCostumeModal, { initialTab:'shop', authoritativeAction:server.bridge });
  await choose('买×1', card('大师精灵球'));
  await settle('确认');
  assert.ok(!findButton('确认'));
  assert.equal(button('买×1', card('大师精灵球')).disabled, false);
  patch({ initialTab:'costume' });
  await settle('19,500 购买');
  assert.equal(button('19,500 购买').disabled, false);
  patch({ initialTab:'stamp' });
  await settle('抽奖 20');
  await settle('兑换', card('品质胶囊'));
  assert.equal(button('抽奖 20').disabled, false);
  assert.deepEqual(server.errors, Array(4).fill('VERSION_CONFLICT'));
  assert.deepEqual(b.toasts, []);
  assert.equal(b.changes, 0);
});
