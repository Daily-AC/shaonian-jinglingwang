import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MailBoxModal } from '../../../src/components/V3DailyModals.tsx';
import { button, choose, findButton, fresh, game, text } from './kit.mjs';
import { settle } from './actions.mjs';

function notice(overrides = {}) {
  return {
    id:901, kind:'notice', refFeedbackId:null, refKey:null, sender:'练习广播',
    title:'纸灯', body:'小屋门口见', rewardPearls:90, rewardStamps:1, rewardVouchers:2,
    createdAt:'2023-03-28T10:40:00.000Z', readAt:null, claimedAt:null, ...overrides,
  };
}

test('the welcome package can be read and claimed only once, even after reopening mail', async t => {
  const b = game(t, fresh());
  const start = structuredClone(b.save);
  b.open(MailBoxModal, { onPickupToast:b.action('pickup') });
  await choose(/^来自张博士/);
  assert.match(text(), /未读 0/);
  assert.equal(b.save.pearls, start.pearls);
  await choose('领取附件');
  assert.equal(b.save.pearls, start.pearls + 1500);
  assert.equal(b.save.items.donut_mid, (start.items.donut_mid ?? 0) + 1);
  assert.equal(b.save.v3.mailbox[0].rewardClaimed, true);
  assert.equal(b.events[0][0], 'pickup');
  b.open(MailBoxModal);
  assert.ok(button('✓ 已领取附件').disabled);
  assert.ok(!findButton(/^一键领附件/));
});

test('an online welcome replaces the local gift and never credits a second local payout', async t => {
  const b = game(t, fresh());
  const gift = notice({ kind:'welcome', refKey:'welcome_yuanshen' });
  const patch = b.open(MailBoxModal, {
    serverMails:[gift], onReadServerMail:b.action('read'), onClaimServerMail:b.action('claim'),
  });
  assert.match(text(), /未读 1 \/ 共 1 封/);
  assert.ok(!findButton(/^来自张博士/));
  assert.match(text(), /90 珍珠1 邮票2 重置券/);
  await settle('领取贺礼');
  assert.deepEqual(b.events, [['read',gift], ['claim',gift]]);
  patch({ serverMails:[{ ...gift, readAt:gift.createdAt, claimedAt:gift.createdAt }] });
  assert.ok(!findButton('领取贺礼'));
  assert.ok(!findButton(/^一键领附件/));
  assert.equal(b.changes, 0);
});

test('collect all awards local items once and routes only outstanding server rewards', async t => {
  const b = game(t, fresh());
  const start = structuredClone(b.save);
  const pending = notice({ rewardPearls:0, rewardStamps:0 });
  const done = notice({ id:902, title:'已领取的礼物', readAt:pending.createdAt, claimedAt:pending.createdAt });
  const plain = notice({ id:903, title:'练习公告', rewardVouchers:0, rewardPearls:0, rewardStamps:0 });
  const claim = t.mock.fn(async () => true);
  b.open(MailBoxModal, { serverMails:[done,pending,plain], onClaimServerMail:claim });
  await settle('一键领附件 (2)');
  assert.deepEqual(claim.mock.calls.map(c => c.arguments), [[pending]]);
  assert.equal(b.save.pearls, start.pearls + 1500);
  assert.equal(b.save.items.donut_mid, (start.items.donut_mid ?? 0) + 1);
  assert.equal(b.save.stamps, start.stamps);
  assert.equal(b.transport.mock.callCount(), 0);
});
