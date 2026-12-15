import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localFestival } from '../festival-server/fixture.mjs';

const thanks = { pearls: 1000, stamps: 5, vouchers: 2 };
const none = { pearls: 0, stamps: 0, vouchers: 0 };
const day = '2024-12-31T16:00:00.000Z';
const reward = async (f, owner) => {
  const report = await owner.request('feedback', { category: 'bug', message: '本地测试回信' }, 201);
  const mail = f.db.updateFeedbackStatus(report.id, 'closed').mail;
  return { mail, path: 'mails/' + mail.id + '/claim' };
};
const wallet = (f, id = 1) => {
  const row = f.db.getRawDb().prepare(
    'SELECT voucher_balance, double_growth_until, updated_at FROM user_quota_wallets WHERE user_id=?',
  ).get(id);
  return row ? { ...row } : null;
};
const letter = async (owner, id) => (await owner.request('mails')).mails.find((m) => m.id === id);

test('without a character a mixed reward stays unread and unclaimed, then goes to the new role in full', async (t) => {
  const f = await localFestival(t);
  const owner = f.user();
  const other = f.user(2);
  await other.create();
  const { path, mail } = await reward(f, owner);
  assert.equal((await other.request(path, { slotIndex: 0 }, 404)).error, 'NOT_FOUND');
  assert.equal((await owner.request(path, {}, 401, { authenticated: false })).error, 'UNAUTHORIZED');
  assert.deepEqual(await owner.request(path, {}, 409), {
    error: 'SLOT_EMPTY', message: '请先创建训练师，再来领取这封信的奖励。',
  });
  assert.deepEqual(await letter(owner, mail.id), mail);
  assert.equal(wallet(f), null);
  assert.equal(wallet(f, 2), null);
  const created = await owner.create(2);
  const paid = await owner.request(path, {});
  assert.equal(paid.newlyClaimed, true);
  assert.deepEqual(paid.granted, thanks);
  assert.deepEqual(paid.updatedSlot, { slotIndex: 2, version: created.version + 1,
    pearls: created.save.pearls + 1000, stamps: created.save.stamps + 5 });
  assert.equal(paid.voucherBalance, 2);
  assert.deepEqual(wallet(f), { voucher_balance: 2, double_growth_until: null, updated_at: day });
});

test('account-only vouchers can be collected without a character, stamps and pearls require one', async (t) => {
  const f = await localFestival(t);
  const owner = f.user();
  const sql = f.db.getRawDb();
  const update = sql.prepare('UPDATE player_mails SET reward_pearls=?,reward_stamps=?,reward_vouchers=? WHERE id=?');
  for (const [pearls, stamps] of [[1, 0], [0, 1]]) {
    const { path, mail } = await reward(f, owner);
    update.run(pearls, stamps, 0, mail.id);
    assert.equal((await owner.request(path, { slotIndex: null }, 409)).error, 'SLOT_EMPTY');
    assert.equal((await letter(owner, mail.id)).claimedAt, null);
  }
  const { path, mail } = await reward(f, owner);
  update.run(0, 0, 1, mail.id);
  assert.equal((await owner.request(path, { slotIndex: 0 }, 412, { version: 1 })).error, 'SLOT_RETIRED');
  assert.equal(wallet(f), null);
  const first = await owner.request(path, {});
  assert.deepEqual(first.granted, { ...none, vouchers: 1 });
  assert.equal(first.newlyClaimed, true);
  assert.equal(first.updatedSlot, null);
  assert.equal(first.voucherBalance, 1);
  const again = await owner.request(path, {});
  assert.equal(again.newlyClaimed, false);
  assert.deepEqual(again.granted, none);
  assert.equal(again.voucherBalance, 1);
  assert.equal(wallet(f).voucher_balance, 1);
  const plain = await reward(f, owner);
  update.run(0, 0, 0, plain.mail.id);
  const opened = await owner.request(plain.path, {});
  assert.equal(opened.newlyClaimed, true);
  assert.deepEqual(opened.granted, none);
  assert.equal(opened.voucherBalance, 1);
});

test('a failed wallet update rolls back the mail and character, then one concurrent retry survives re-login', async (t) => {
  const f = await localFestival(t, true);
  const a = f.user();
  const other = f.user(2);
  await a.create(1);
  await other.create();
  const before = await a.read(1);
  const peer = await other.read();
  const { path, mail } = await reward(f, a);
  const sql = f.db.getRawDb();
  sql.exec("INSERT INTO user_quota_wallets VALUES (1,7,'2025-03-01T00:00:00Z','before'),(2,42,NULL,'peer')");
  const ownWallet = wallet(f);
  const peerWallet = wallet(f, 2);
  const data = { slotIndex: 1 };
  const options = { version: before.version };
  sql.exec("CREATE TEMP TRIGGER refuse_wallet BEFORE UPDATE ON user_quota_wallets BEGIN SELECT RAISE(ABORT,'blocked'); END");
  assert.equal((await a.request(path, data, 500, options)).error, 'INTERNAL_ERROR');
  sql.exec('DROP TRIGGER refuse_wallet');
  assert.deepEqual(wallet(f), ownWallet);
  assert.deepEqual(await a.read(1), before);
  assert.deepEqual(await letter(a, mail.id), mail);
  f.tick(5);
  await f.restart();
  const b = f.user();
  assert.deepEqual(await b.read(1), before);
  assert.deepEqual(await letter(b, mail.id), mail);
  const results = await Promise.all([b.request(path, data, 200, options), b.request(path, data, 200, options)]);
  const first = results.find((r) => r.newlyClaimed);
  const retry = results.find((r) => !r.newlyClaimed);
  assert.deepEqual(first.granted, thanks);
  assert.deepEqual(retry.granted, none);
  assert.equal(retry.updatedSlot, null);
  assert.equal(first.voucherBalance, 9);
  assert.equal(retry.voucherBalance, 9);
  assert.deepEqual(retry.mail, first.mail);
  const at = '2024-12-31T16:00:00.005Z';
  assert.equal(first.mail.claimedAt, at);
  assert.equal(first.mail.readAt, at);
  assert.deepEqual(wallet(f), { ...ownWallet, voucher_balance: 9, updated_at: at });
  const paid = await b.read(1);
  assert.deepEqual(paid, { ...before, version: before.version + 1, updatedAt: at,
    save: { ...before.save, updatedAt: at, pearls: before.save.pearls + 1000, stamps: before.save.stamps + 5 } });
  await f.restart();
  const c = f.user();
  assert.deepEqual(await c.read(1), paid);
  assert.deepEqual(await c.request(path, data, 200, options), retry);
  assert.deepEqual(wallet(f, 2), peerWallet);
  assert.deepEqual(await other.read(), peer);
});

test('failed or ignored account and role writes keep a read letter claimable and preserve both balances', async (t) => {
  const f = await localFestival(t);
  const owner = f.user();
  await owner.create();
  const before = await owner.read();
  const { path, mail } = await reward(f, owner);
  const opened = await owner.request('mails/' + mail.id + '/read', {});
  const db = f.db.getRawDb();
  f.tick(5);
  for (const [trigger, reason] of [
    ["BEFORE INSERT ON user_quota_wallets BEGIN SELECT RAISE(ABORT,'unavailable'); END", /unavailable/],
    ['BEFORE INSERT ON user_quota_wallets BEGIN SELECT RAISE(IGNORE); END', /Voucher credit was not applied/],
    ['BEFORE UPDATE ON saves BEGIN SELECT RAISE(IGNORE); END', /Mail save credit was not applied/],
  ]) {
    db.exec('CREATE TEMP TRIGGER refused ' + trigger);
    assert.throws(() => f.db.claimPlayerMailWithSaveCredit(mail.id, 1, null, 0), reason);
    assert.equal((await owner.request(path, { slotIndex: 0 }, 500)).error, 'INTERNAL_ERROR');
    db.exec('DROP TRIGGER refused');
    assert.deepEqual(await owner.read(), before);
    assert.equal(wallet(f), null);
    assert.deepEqual(await letter(owner, mail.id), opened.mail);
  }
  const got = await owner.request(path, { slotIndex: 0 });
  assert.equal(got.mail.readAt, opened.mail.readAt);
  assert.equal(got.mail.claimedAt, '2024-12-31T16:00:00.005Z');
  assert.deepEqual(got.granted, thanks);
  assert.equal(wallet(f).voucher_balance, 2);
});
