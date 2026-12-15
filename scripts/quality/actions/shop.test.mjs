import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ActionVersionConflictError, DRAGON_ORB_COST, EGG_GOLD_PRICE, EGG_SILVER_PRICE,
  EXTRA_STAR_COST_PEARLS, IV_NUDGE_COST, MEGA_MIN_LEVEL, NATURE_ROLL_COST,
  NATURE_T2_COST, STAMP_LOTTERY_COST, SUMMON_MAX_LEVEL, SUMMON_PEARL_ROLL_COST,
} from '../../../server/actions/index.ts';
import { draws, game, refuses } from './fixture.mjs';

test('economy prices and progression thresholds stay aligned with the published actions', () => {
  assert.deepEqual([EGG_SILVER_PRICE, EGG_GOLD_PRICE, DRAGON_ORB_COST, EXTRA_STAR_COST_PEARLS], [12000, 28000, 1500, 400]);
  assert.deepEqual([IV_NUDGE_COST, NATURE_ROLL_COST, NATURE_T2_COST, MEGA_MIN_LEVEL], [800, 400, 4500, 40]);
  assert.deepEqual([STAMP_LOTTERY_COST, SUMMON_PEARL_ROLL_COST, SUMMON_MAX_LEVEL], [20, 1500, 12]);
});

test('purchases charge the actual stack increase and reject stale or invalid requests atomically', (t) => {
  const { engine, send, get, edit, create } = game(t);
  const buy = (itemId, count) => send('shopBuyItem', { itemId, count });
  const other = create(2);
  const first = get();
  for (const id of [undefined, 5, ' ']) refuses(() => buy(id), 'INVALID_ITEM', 400, '请选择要购买的道具哦！');
  for (const id of ['unknown', 'toString']) refuses(() => buy(id), 'INVALID_ITEM', 400, '商店里没有售卖这件道具哦！');
  for (const count of [0, 100, '1', 3.1]) {
    refuses(() => buy('ball_normal', count), 'INVALID_COUNT', 400, '每次购买数量需在 1 到 99 个之间哦！');
  }
  assert.deepEqual(get(), first);
  const one = buy(' ball_normal ');
  assert.deepEqual(one.result, {
    itemId: 'ball_normal', itemName: '普通精灵球', count: 1, unitPrice: 200,
    totalCost: 200, remainingPearls: 99800, ownedCount: 6,
  });
  assert.equal(one.version, first.version + 1);
  assert.equal(one.doubleGrowthActive, false);
  assert.equal('quotaState' in one, false);
  assert.deepEqual(get().save, JSON.parse(JSON.stringify(one.save)));
  assert.deepEqual(get(2).save, JSON.parse(JSON.stringify(other)));
  assert.throws(() => engine.shopBuyItem(1, { itemId: 'ball_normal', slotIndex: 0, expectedVersion: first.version }),
    (err) => err instanceof ActionVersionConflictError && err.message === 'VERSION_CONFLICT' &&
      err.name === 'ActionVersionConflictError' && err.conflict.serverVersion === one.version);
  refuses(() => engine.shopBuyItem(1, { itemId: 'ball_normal', slotIndex: 1 }), 'SLOT_EMPTY', 404);
  edit((save) => { save.items.ball_normal = 997; save.pearls = 400; });
  assert.equal(buy('ball_normal', 99).result.count, 2);
  assert.equal(get().save.pearls, 0);
  assert.equal(get().save.items.ball_normal, 999);
  refuses(() => buy('ball_normal'), 'STACK_LIMIT_REACHED', 409, '【普通精灵球】已经装满背包啦（最多可带 999 个）！');
  refuses(() => buy('ball_master', 1), 'INSUFFICIENT_PEARLS', 409,
    '珍珠不太够哦！购买 1 个【大师精灵球】需要 ' + (28000).toLocaleString() + ' 珍珠。');
  assert.equal(get().save.pearls, 0);
});

test('a costume chooses pearls by default, uses stamps only when available and can only be owned once', (t) => {
  const { send, get, edit } = game(t);
  const buy = (costumeId, currency) => send('shopBuyCostume', { costumeId, currency });
  for (const id of [undefined, 2, ' ']) refuses(() => buy(id), 'INVALID_COSTUME', 400, '请选择喜欢的装扮哦！');
  refuses(() => buy('missing'), 'INVALID_COSTUME', 400, '制衣间里没有找到这套服装哦！');
  refuses(() => buy('cute_duck', 'credits'), 'INVALID_CURRENCY', 400, '请选择正确的兑换方式哦！');
  refuses(() => buy('cute_duck', 'stamps'), 'INVALID_CURRENCY', 400, '这套服装只能用珍珠购买哦！');
  const pearl = buy(' cute_duck ', 'pearls');
  assert.deepEqual(pearl.result, {
    costumeId: 'cute_duck', costumeName: '超萌鸭鸭装', cost: 4800, currency: 'pearls',
    remainingPearls: 95200, remainingStamps: 200,
  });
  assert.equal(get().save.equippedCostumeId, 'cute_duck');
  assert.ok(get().save.ownedCostumes.includes('cute_duck'));
  refuses(() => buy('cute_duck'), 'ALREADY_OWNED', 409, '这件【超萌鸭鸭装】已经在你的衣柜里啦！');
  const reset = (pearls, stamps) => edit((save) => {
    save.ownedCostumes = ['cute_duck']; save.pearls = pearls; save.stamps = stamps;
  });
  reset(16000, 8);
  assert.equal(buy('starter_cap').result.cost, 0);
  assert.equal(buy('sprite_knight').result.currency, 'pearls');
  assert.equal(get().save.stamps, 8);
  reset(15999, 8);
  assert.equal(buy('sprite_knight').result.currency, 'stamps');
  assert.equal(get().save.stamps, 0);
  reset(16000, 8);
  assert.deepEqual(buy('sprite_knight', 'stamps').result, {
    costumeId: 'sprite_knight', costumeName: '精灵骑士装', cost: 8, currency: 'stamps',
    remainingPearls: 16000, remainingStamps: 0,
  });
  reset(0, 7);
  refuses(() => buy('sprite_knight', 'stamps'), 'INSUFFICIENT_STAMPS', 409, '邮票还不够哦！兑换【精灵骑士装】需要 8 张邮票。');
  refuses(() => buy('sprite_knight', 'pearls'), 'INSUFFICIENT_PEARLS', 409,
    '珍珠不太够哦！购买【精灵骑士装】需要 ' + (16000).toLocaleString() + ' 珍珠。');
  refuses(() => buy('sprite_knight'), 'INSUFFICIENT_PEARLS', 409,
    '珍珠不太够哦！购买【精灵骑士装】需要 ' + (16000).toLocaleString() + ' 珍珠（或 8 张邮票）。');
  refuses(() => buy('cool_guy'), 'INSUFFICIENT_PEARLS', 409,
    '珍珠不太够哦！购买【潇洒帅哥装】需要 ' + (8800).toLocaleString() + ' 珍珠。');
});

test('all eight stamp offers charge their advertised prices and put exactly one reward in its destination', (t) => {
  const { send, get, edit } = game(t);
  const exchange = (offerId, action) => send('shopStampDraw', { offerId, action });
  for (const [offerId, kind, targetId, name, count, stampsSpent] of [
    ['st_capsule', 'item', 'quality_capsule', '品质胶囊', 1, 20],
    ['st_mega', 'item', 'mega_core', '超进化晶核', 1, 12],
    ['st_master', 'item', 'ball_master', '大师精灵球', 1, 15],
    ['st_donut', 'item', 'donut_large', '大甜甜圈 ×2', 2, 6],
    ['st_nature', 'item', 'nature_tonic', '性格培育药剂', 1, 5],
    ['st_charm_atk', 'charm', 'charm_atk_3', '战神炽印', 1, 10],
    ['st_charm_spatk', 'charm', 'charm_spatk_3', '玄冰星印', 1, 10],
    ['st_charm_spd', 'charm', 'charm_spd_3', '雷羽神印', 1, 10],
  ]) {
    const before = get().save;
    const response = exchange(' ' + offerId + ' ', kind === 'item' ? undefined : 'exchange');
    assert.deepEqual(response.result, {
      action: 'exchange', offerId, kind, targetId, name, count, stampsSpent, remainingStamps: before.stamps - stampsSpent,
    });
    assert.equal(response.save.stamps, before.stamps - stampsSpent);
    if (kind === 'item') assert.equal(response.save.items[targetId], count);
    else assert.deepEqual(response.save.charmInventory, [...before.charmInventory, targetId]);
  }
  assert.equal(exchange('st_donut', 'exchange').save.items.donut_large, 4);
  edit((save) => { save.stamps = 20; });
  assert.equal(exchange('st_capsule', 'exchange').save.stamps, 0);
  refuses(() => exchange('st_capsule', 'exchange'), 'INSUFFICIENT_STAMPS', 409, '邮票不够哦！兑换【品质胶囊】需要 20 张邮票。');
  refuses(() => exchange('bad', 'exchange'), 'INVALID_OFFER', 400, '邮票屋里没有这件兑换好礼哦！');
  refuses(() => exchange(null, 'exchange'), 'INVALID_OFFER');
  refuses(() => exchange('st_master', 'bad'), 'INVALID_ACTION', 400, '请选择兑换奖品或幸运抽奖哦！');
  refuses(() => send('shopStampDraw', { mode: 'ten' }), 'INVALID_MODE', 400, '抽奖方式仅支持单抽或五连抽哦！');
  refuses(() => send('shopStampDraw', {}), 'INSUFFICIENT_STAMPS', 409, '邮票不够哦！比尔幸运抽奖需要 20 张邮票。');
});

test('the 100 lottery tickets preserve prize weights, rare labels and five-draw accounting', (t) => {
  const { send, get, edit } = game(t, (s) => { s.stamps = 2000; });
  const roll = draws(t);
  const prizes = [
    [22, 'quality_capsule', 1, '品质胶囊 ×1', true], [16, 'egg_gold', 1, '黄金精灵蛋 ×1', true],
    [18, 'ball_master', 1, '大师精灵球 ×1', true], [16, 'mega_core', 1, '超进化晶核 ×1', true],
    [15, 'dish_levelup', 2, '秘制升级大餐 ×2', false], [13, 'donut_large', 4, '大甜甜圈 ×4', false],
  ];
  let ticket = 0;
  for (const [weight, itemId, count, label, rare] of prizes) {
    const expected = { itemId, count, label, ...(rare ? { rare } : {}) };
    for (let n = 0; n < weight; n++) {
      roll([0, 100, ticket++]);
      const receipt = send('shopStampDraw', n ? { action: 'draw', mode: 'single' } : {});
      assert.deepEqual(receipt.result, {
        action: 'draw', mode: 'single', stampsSpent: 20, remainingStamps: 2000 - ticket * 20,
        prize: expected, prizes: [expected],
      });
    }
    assert.equal(get().save.items[itemId], weight * count);
  }
  assert.equal(ticket, 100);
  assert.equal(get().save.stamps, 0);
  edit((save) => { save.stamps = 100; });
  roll(...[0, 22, 38, 56, 87].map((k) => [0, 100, k]));
  const batch = send('shopStampDraw', { mode: 'five' });
  assert.equal(batch.result.mode, 'five');
  assert.equal(batch.result.stampsSpent, 100);
  assert.equal(batch.result.remainingStamps, 0);
  assert.deepEqual(batch.result.prizes.map((v) => v.itemId), [
    'quality_capsule', 'egg_gold', 'ball_master', 'mega_core', 'donut_large',
  ]);
  assert.deepEqual(batch.result.prize, batch.result.prizes[0]);
});

test('legacy inventory entries obey old stack limits and default capacities', async (t) => {
  const { ITEMS } = await import('../../../src/data/world.ts');
  const { send, edit } = game(t);
  const ball = ITEMS.ball_normal;
  const egg = ITEMS.egg_silver;
  try {
    ITEMS.ball_normal = { ...ball, stackCap: undefined, stackLimit: 6 };
    assert.equal(send('shopBuyItem', { itemId: 'ball_normal', count: 8 }).result.ownedCount, 6);
    ITEMS.ball_normal = { ...ball, stackCap: undefined, stackLimit: undefined };
    edit((s) => { s.items.ball_normal = 998; s.items.egg_silver = 50; });
    assert.equal(send('shopBuyItem', { itemId: 'ball_normal', count: 2 }).result.ownedCount, 999);
    ITEMS.egg_silver = { ...egg, stackCap: undefined };
    refuses(() => send('gachaEggShop', { action: 'buy', tier: 'silver' }), 'STACK_LIMIT_REACHED', 409);
  } finally {
    ITEMS.ball_normal = ball;
    ITEMS.egg_silver = egg;
  }
});
