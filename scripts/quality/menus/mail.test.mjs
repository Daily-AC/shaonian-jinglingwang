import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MailBoxModal } from '../../../src/components/MailBoxModal.tsx';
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
  assert.match(text(), /张博士/);
  assert.equal(b.save.pearls, start.pearls);
  await settle('开心收下');
  assert.equal(b.save.pearls, start.pearls + 1500);
  assert.equal(b.save.items.donut_mid, (start.items.donut_mid ?? 0) + 1);
  assert.equal(b.save.v3.mailbox[0].rewardClaimed, true);
  assert.match(text(), /已领取/);
  b.open(MailBoxModal);
  assert.match(text(), /已领取/);
  assert.ok(!findButton('开心收下'));
  await choose(/^信件列表/);
  assert.ok(!findButton(/^一键领附件/));
});

test('an online welcome replaces the local gift and never credits a second local payout', async t => {
  const b = game(t, fresh());
  const gift = notice({ kind:'welcome', refKey:'welcome_yuanshen' });
  const patch = b.open(MailBoxModal, {
    serverMails:[gift], onReadServerMail:b.action('read'), onClaimServerMail:b.action('claim'),
  });
  assert.match(text(), /纸灯/);
  assert.doesNotMatch(text(), /张博士/);
  assert.match(text(), /90/);
  await settle('开心收下');
  assert.deepEqual(b.events, [['read',gift], ['claim',gift]]);
  patch({ serverMails:[{ ...gift, readAt:gift.createdAt, claimedAt:gift.createdAt }] });
  assert.ok(!findButton('开心收下'));
  assert.match(text(), /已领取/);
  assert.equal(b.changes, 0);
});

test('collect all awards local items once and routes only outstanding server rewards', async t => {
  const b = game(t, fresh());
  const start = structuredClone(b.save);
  const pending = notice({ rewardPearls:0, rewardStamps:0 });
  const done = notice({ id:902, title:'已领取的礼物', readAt:pending.createdAt, claimedAt:pending.createdAt });
  const plain = notice({ id:903, title:'练习公告', rewardVouchers:0, rewardPearls:0, rewardStamps:0 });
  const claim = t.mock.fn(async () => ({ pearls: 0, stamps: 0, vouchers: 2 }));
  b.open(MailBoxModal, { serverMails:[done,pending,plain], onClaimServerMail:claim });
  await choose(/^信件列表/);
  await settle('一键领附件 (2)');
  assert.deepEqual(claim.mock.calls.map(c => c.arguments), [[pending]]);
  assert.equal(b.save.pearls, start.pearls + 1500);
  assert.equal(b.save.items.donut_mid, (start.items.donut_mid ?? 0) + 1);
  assert.equal(b.save.stamps, start.stamps);
  assert.equal(b.transport.mock.callCount(), 0);
});
