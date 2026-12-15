import assert from 'node:assert/strict';
import { test } from 'node:test';
import { day, draws, game, refuses } from './fixture.mjs';

test('all four hunt keys consume one shared allowance and credit the right item, charm, EXP or EV', (t) => {
  const { send, get } = game(t);
  draws(t);
  const expected = [
    ['feast', '小屋大餐 ×3', 300, { expGained: 15000, evGained: 0, items: { donut_small: 2, donut_mid: 1 }, charms: [] }],
    ['charm', '护符探险 ×3', 450, { expGained: 0, evGained: 0, items: {}, charms: Array(3).fill('charm_def_1') }],
    ['pick', '上古之树采摘 ×3', 450, { expGained: 0, evGained: 0, items: { iv_stone: 3 }, charms: [] }],
    ['train', '精灵修炼 ×3', 450, { expGained: 0, evGained: 18, items: {}, charms: [] }],
  ];
  let used = 0;
  for (const [kind, label, cost, rewards] of expected) {
    const before = get().save;
    const { result, save, quotaState } = send('gachaHuntDraw', { kind, tier: 1, count: 3 });
    assert.equal(result.kind, kind);
    assert.equal(result.action, 'draw');
    assert.equal(result.rolledCount, 3);
    assert.equal(result.tier, 1);
    assert.equal(result.nextTier, 1);
    assert.equal(result.promoted, false);
    assert.equal(result.triggeredPity, kind === 'feast');
    assert.equal(result.rewardLabel, label);
    assert.equal(result.costPearls, cost);
    assert.deepEqual(result.rewards, rewards);
    assert.equal(result.loots.length, 3);
    assert.equal(save.pearls, before.pearls - cost);
    assert.equal(save.v3.hunts[kind].todayTries, 3);
    assert.equal(save.v3.hunts[kind].totalExp, rewards.expGained);
    assert.equal(save.v3.hunts[kind].tempBox.length, 0);
    assert.equal(quotaState.activities.hunt_feast.usedCount, used += 3);
    for (const [id, count] of Object.entries(rewards.items)) {
      assert.equal(save.items[id], (before.items[id] ?? 0) + count);
    }
    assert.deepEqual(save.charmInventory, [...before.charmInventory, ...rewards.charms]);
    assert.equal(save.v3.evPool, before.v3.evPool + rewards.evGained);
    assert.deepEqual(save.v3.dailyActivity.completedIds, ['act_hunt']);
  }
});

test('a single pickup collects mixed loot exactly once and applies the blessing at most once per reward', (t) => {
  const { send, get, quotas, edit } = game(t);
  draws(t);
  const pickUp = (kind) => send('gachaHuntDraw', { kind, action: 'pickup' });
  const draw = (kind) => send('gachaHuntDraw', { kind, depositToBox: true });
  refuses(() => pickUp('feast'), 'EMPTY_TEMP_BOX', 409);
  draw('feast');
  draw('train');
  quotas.claimCatchupMail(1);
  const next = draw('feast');
  assert.equal(next.result.rewards.expGained, 10000);
  assert.equal(next.result.doubleGrowthApplied, true);
  assert.equal(next.result.loots[0].payload.doubleGrowthApplied, 1);
  const double = draw('train');
  assert.equal(double.result.rewards.evGained, 12);
  assert.equal(double.result.loots[0].subLabel, '努力值池 +12（双倍祝福）');
  assert.equal(double.save.v3.evPool, 0);
  assert.equal(double.save.items.donut_small, 1);
  const feast = pickUp('feast');
  assert.equal(feast.result.rewards.expGained, 20000);
  assert.equal(feast.result.action, 'pickup');
  assert.equal(feast.result.rolledCount, 0);
  assert.equal(feast.result.costPearls, 0);
  assert.equal(feast.result.rewardLabel, '一键拾取 2 件战利品');
  assert.equal(feast.result.doubleGrowthApplied, true);
  assert.equal(feast.save.v3.hunts.feast.tempBox.length, 0);
  assert.equal(pickUp('train').save.v3.evPool, 24);
  refuses(() => pickUp('train'), 'EMPTY_TEMP_BOX', 409);
  draw('charm');
  assert.deepEqual(pickUp('charm').result.rewards.charms, ['charm_def_1']);
  edit((s) => { s.v3.hunts.pick.tempBox = [{ payload: { itemId: 'iv_stone' } }, { payload: { itemId: 'iv_stone' } }]; });
  assert.deepEqual(pickUp('pick').result.rewards.items, { iv_stone: 2 });
  assert.equal(get().save.items.iv_stone, 2);
  assert.equal(quotas.getQuotaState(1).activities.hunt_feast.usedCount, 5);
});

test('invalid requests and exhausted quotas cannot partially mutate pearl or inventory balances', (t) => {
  const { send, get, edit, quotas } = game(t);
  draws(t, 0.1);
  const draw = (opts = {}) => send('gachaHuntDraw', { kind: 'feast', ...opts });
  const initial = get();
  for (const kind of ['other', null, 1]) refuses(() => draw({ kind }), 'INVALID_HUNT_KIND');
  for (const count of [-1, 0, 1.5, 17, '1']) refuses(() => draw({ count }), 'INVALID_COUNT');
  refuses(() => draw({ action: 'skip' }), 'INVALID_ACTION');
  refuses(() => draw({ tier: 4 }), 'INVALID_TIER');
  assert.deepEqual(get(), initial);
  edit((s) => { s.pearls = 99; s.v3.hunts.feast.lastDay = '2024-01-01'; s.v3.hunts.feast.todayTries = 50; });
  refuses(draw, 'INSUFFICIENT_PEARLS', 409);
  edit((s) => { s.pearls = 100; });
  const partial = draw({ tier: 1, count: 16 });
  assert.equal(partial.result.rolledCount, 1);
  assert.equal(partial.result.promoted, true);
  assert.equal(partial.result.nextTier, 2);
  assert.equal(partial.result.rewardLabel, partial.result.loots[0].label);
  assert.equal(partial.save.v3.hunts.feast.todayTries, 1);
  assert.equal(partial.save.v3.hunts.feast.lastDay, day);
  edit((s) => { s.pearls = 1_000_000; });
  quotas.updateQuotaConfig({ hunt_feast: { mode: 'daily_cap', limit: 2 } });
  const limited = draw({ count: 10, tier: 2 });
  assert.equal(limited.result.rolledCount, 1);
  assert.equal(limited.result.nextTier, 3);
  assert.equal(limited.quotaState.activities.hunt_feast.remaining, 0);
  refuses(draw, 'QUOTA_EXCEEDED', 409);
  const before = get();
  refuses(() => draw({ useVoucher: true, count: 2, tier: 3 }), 'INSUFFICIENT_VOUCHERS', 409);
  assert.deepEqual(get(), before);
  quotas.grantVouchers(1, 2);
  assert.equal(draw({ useVoucher: true, count: 2, tier: 3 }).quotaState.voucherBalance, 0);
});

test('the box stops at sixteen but does not block immediate collection; prior-day doubles cannot be multiplied again', (t) => {
  const { send, edit, quotas, tick, get } = game(t);
  draws(t);
  quotas.updateQuotaConfig({ hunt_feast: { mode: 'unlimited', limit: 0 } });
  const draw = (count) => send('gachaHuntDraw', { count, kind: 'pick', depositToBox: true });
  draw(15);
  const last = draw(16);
  assert.equal(last.result.rolledCount, 1);
  assert.equal(last.save.v3.hunts.pick.tempBox.length, 16);
  refuses(() => draw(1), 'TEMP_BOX_FULL', 409);
  const raw = send('gachaHuntDraw', { kind: 'pick' });
  assert.equal(raw.save.items.iv_stone, 1);
  assert.equal(raw.save.v3.hunts.pick.tempBox.length, 16);
  assert.equal(send('gachaHuntDraw', { kind: 'pick', action: 'pickup' }).save.items.iv_stone, 17);
  edit((s) => {
    s.v3.hunts.train.tempBox = [
      { payload: { evPool: 5, exp: 6 } }, { payload: { evPool: 14, exp: 8, doubleGrowthApplied: 1 } },
    ];
  });
  tick(86_400_000);
  const receipt = send('gachaHuntDraw', { kind: 'train', action: 'pickup' });
  assert.equal(receipt.result.rewards.evGained, 19);
  assert.equal(receipt.result.rewards.expGained, 14);
  assert.equal(receipt.result.doubleGrowthApplied, true);
  assert.equal(get().save.v3.evPool, 19);
});
