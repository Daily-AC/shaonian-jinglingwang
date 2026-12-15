import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZODIAC_SIGNS } from '../../../src/data/world.ts';
import { day, draws, epoch, game, refuses } from './fixture.mjs';

test('all nine flip rewards are awarded once per card, with exact bonus and reset accounting', (t) => {
  const { send, get, quotas, tick } = game(t);
  const value = draws(t);
  const flip = (cardIndex, action) => send('gachaFlipCard', { cardIndex, action });
  for (const index of [-1, 12, 0.5, '0', undefined]) refuses(() => flip(index), 'INVALID_CARD_INDEX');
  refuses(() => flip(0, 'reroll'), 'INVALID_ACTION');
  quotas.updateQuotaConfig({ flip_card: { mode: 'unlimited', limit: 0 } });
  const rates = [1500, 2000, 2500, 3000, 3500, 4200, 5000, 6000, 8000];
  const face = Array(12).fill(0);
  for (let i = 0; i < 12; i++) {
    const index = i % 9;
    const points = rates[index];
    value([0, 9, index]);
    const { save, result, quotaState } = flip(i);
    face[i] = points;
    assert.deepEqual(result, {
      action: 'flip', cardIndex: i, baseExp: points, expReward: points, doubleGrowthApplied: false,
      bonusItems: { donut_mid: Number(i === 2), donut_large: Number(i === 5) }, boardReset: false, flippedCount: i + 1,
    });
    assert.deepEqual(save.v3.flipCard.revealedValues, face);
    assert.equal(save.v3.flipCard.earnedExp, face.reduce((sum, n) => sum + n));
    assert.equal(save.v3.flipCard.totalLeft, 29 - i);
    assert.equal(save.v3.flipCard.todayLeft, 99);
    assert.equal(quotaState.activities.flip_card.usedCount, i + 1);
    assert.deepEqual(save.v3.dailyActivity.completedIds, ['act_flipcard']);
    if (i === 0) refuses(() => flip(0), 'CARD_ALREADY_FLIPPED', 409);
  }
  assert.equal(get().save.items.donut_mid, 1);
  assert.equal(get().save.items.donut_large, 1);
  assert.equal(flip(11).result.boardReset, true);
  assert.deepEqual(get().save.v3.flipCard.flipped, [11]);
  tick(86_400_000);
  assert.equal(flip(11).result.boardReset, true);
  const before = get().save.v3.flipCard;
  const reset = flip(undefined, 'reset');
  assert.deepEqual(reset.result, {
    action: 'reset', baseExp: 0, expReward: 0, doubleGrowthApplied: false,
    bonusItems: { donut_mid: 0, donut_large: 0 }, boardReset: true, flippedCount: 0,
  });
  assert.deepEqual(reset.save.v3.flipCard, { ...before, flipped: [], revealedValues: [] });
});

test('daily task migration keeps advanced offline progress, awards new honor once, and clears expired days', (t) => {
  const { send, get, edit, quotas } = game(t, (s) => {
    s.v3.dailyActivity = { day: '2025-02-04', score: 10, completedIds: ['act_other'], claimedChests: [1] };
    Object.assign(s.v3.honorVip, { points: 280, level: 3, weeklyGuaranteedCatchLeft: 2 });
    s.daily.guaranteedCatchesLeft = 2;
  });
  draws(t, 0.5);
  quotas.claimCatchupMail(1);
  const first = send('gachaFlipCard', { cardIndex: 2 });
  assert.equal(first.doubleGrowthActive, true);
  assert.equal(first.result.doubleGrowthApplied, true);
  assert.equal(first.result.expReward, 7000);
  assert.equal(first.result.baseExp, 3500);
  assert.equal(first.save.v3.flipCard.todayLeft, 3);
  assert.deepEqual(first.save.v3.dailyActivity,
    { day, score: 20, completedIds: ['act_other', 'act_flipcard'], claimedChests: [1] });
  assert.equal(first.save.v3.honorVip.level, 4);
  assert.equal(first.save.v3.honorVip.points, 295);
  assert.equal(first.save.v3.honorVip.weeklyGuaranteedCatchLeft, 3);
  assert.equal(first.save.daily.guaranteedCatchesLeft, 3);
  send('gachaFlipCard', { cardIndex: 1 });
  assert.deepEqual(get().save.v3.honorVip, first.save.v3.honorVip);
  edit((s) => { s.v3.dailyActivity.day = '2025-01-30'; });
  const old = send('gachaFlipCard', { cardIndex: 5 });
  assert.deepEqual(old.save.v3.dailyActivity, { day, score: 10, completedIds: ['act_flipcard'], claimedChests: [] });
});

test('constellations advance only in order; paid stars do not consume free draws', (t) => {
  const { get, send, quotas, edit } = game(t);
  const star = (opts = {}) => send('gachaConstellationDraw', opts);
  for (const signIndex of [4, -1, '0', 0.5]) refuses(() => star({ signIndex }), 'INVALID_SIGN_INDEX');
  for (const starIndex of [31, -1, '1', 0.5]) refuses(() => star({ starIndex }), 'INVALID_STAR_INDEX');
  refuses(() => star({ action: 'buy' }), 'INVALID_ACTION');
  refuses(() => star({ action: 'advance' }), 'SIGN_INCOMPLETE', 409);
  refuses(() => star({ signIndex: 1 }), 'WRONG_CONSTELLATION', 409);
  for (const index of [1, 30]) refuses(() => star({ starIndex: index }), 'INVALID_STAR_ORDER');
  assert.deepEqual(star().result, {
    action: 'light', signIndex: 0, signName: '白羊座', starIndex: 0, starLabel: '娄宿一',
    bonusCp: 12, completedSign: false, signCompleteBonusCp: 0, usedFree: true, pearlsSpent: 0,
  });
  assert.equal(star({ signIndex: 0, starIndex: 1 }).save.v3.constellation.todayFreeLeft, 1);
  assert.equal(star().save.v3.constellation.todayFreeLeft, 0);
  refuses(() => star(), 'QUOTA_EXCEEDED', 409, '今日免费星光已经用完啦！可以花 400 珍珠继续点亮，或者使用活动重置券哦！');
  refuses(() => star({ useVoucher: true }), 'INSUFFICIENT_VOUCHERS', 409);
  edit((s) => { s.pearls = 399; });
  refuses(() => star({ usePearls: true }), 'INSUFFICIENT_PEARLS', 409);
  edit((s) => { s.pearls = 400; });
  const paid = star({ usePearls: true });
  assert.equal(paid.save.pearls, 0);
  assert.equal(paid.result.usedFree, false);
  assert.equal(paid.result.pearlsSpent, 400);
  assert.equal(paid.quotaState.activities.constellation.usedCount, 3);
  quotas.grantVouchers(1, 1);
  assert.equal(star({ useVoucher: true }).quotaState.voucherBalance, 0);
  quotas.updateQuotaConfig({ constellation: { mode: 'unlimited', limit: 0 } });
  for (let i = 5; i < 10; i++) {
    const { result } = star({ action: 'light', starIndex: i });
    assert.equal(result.completedSign, i === 9);
    assert.equal(result.signCompleteBonusCp, i === 9 ? 180 : 0);
  }
  assert.equal(get().save.daily.constellationStars, 10);
  refuses(() => star(), 'SIGN_ALREADY_COMPLETE', 409);
  const next = star({ action: 'advance' });
  assert.deepEqual(next.result, {
    action: 'advance', signIndex: 1, signName: '金牛座', bonusCp: 0,
    completedSign: false, signCompleteBonusCp: 0, usedFree: false, pearlsSpent: 0,
  });
  assert.deepEqual(next.save.v3.constellation.litStars, []);
  edit((s) => {
    s.v3.constellation.signIndex = ZODIAC_SIGNS.length - 1;
    s.v3.constellation.litStars = ZODIAC_SIGNS.at(-1).stars.map((v) => v.index);
  });
  refuses(() => star({ action: 'advance' }), 'ALL_SIGNS_COMPLETE', 409);
});

test('when additional attempts require a voucher, only a successful atomic action may spend it', (t) => {
  const { quotas, send, get, sql } = game(t);
  draws(t);
  const attempt = () => send('gachaFlipCard', { cardIndex: 1, useVoucher: true });
  const disabled = { mode: 'weekly_cap', limit: 0, allowVoucher: false };
  quotas.updateQuotaConfig({ flip_card: disabled });
  refuses(() => send('gachaFlipCard', { cardIndex: 1 }), 'QUOTA_EXCEEDED', 409);
  refuses(attempt, 'VOUCHER_DISABLED', 400);
  quotas.updateQuotaConfig({ flip_card: { ...disabled, allowVoucher: true, voucherCost: 2 } });
  quotas.grantVouchers(1, 1);
  refuses(attempt, 'INSUFFICIENT_VOUCHERS', 409, '活动重置券不太够哦（需要 2 张）。');
  quotas.grantVouchers(1, 1);
  const initial = get();
  sql.exec("CREATE TRIGGER fail_card BEFORE UPDATE ON saves BEGIN SELECT RAISE(ROLLBACK,'rejected card');END");
  assert.throws(attempt, /rejected card/);
  assert.deepEqual(get(), initial);
  assert.equal(quotas.getQuotaState(1).voucherBalance, 2);
  assert.equal(quotas.getQuotaState(1).activities.flip_card.usedCount, 0);
  sql.exec('DROP TRIGGER fail_card');
  const receipt = attempt();
  assert.equal(receipt.quotaState.voucherBalance, 0);
  assert.equal(receipt.quotaState.activities.flip_card.usedCount, 1);
  assert.equal(receipt.quotaState.activities.flip_card.voucherUsed, 2);
  assert.equal(receipt.quotaState.activities.flip_card.remaining, 0);
  assert.equal(receipt.updatedAt, new Date(epoch).toISOString());
});
