import assert from 'node:assert/strict';
import { test } from 'node:test';
import { island } from './island.mjs';

const milestone = 'mails/milestone';
const legend = 'legend_clear_meicaolu';
const welcome = 'welcome_yuanshen';
const weather = ['weather_wins_3', 'weather_wins_6', 'weather_wins_9'];

test('a trainer receives one welcome across slots and can claim it into the latest character once', async (t) => {
  const f = await island(t);
  const owner = f.user();
  await owner.create();
  const original = await owner.read();
  f.tick(5);
  const latest = await owner.create(2);
  const inbox = await owner.request('mails');
  assert.equal(inbox.mails.length, 1);
  assert.equal(inbox.unreadCount, 1);
  const [mail] = inbox.mails;
  assert.equal(mail.kind, 'welcome');
  assert.equal(mail.refKey, welcome);
  assert.equal(mail.rewardPearls, 1500);
  assert.equal(mail.readAt, null);
  assert.equal(mail.claimedAt, null);
  const attempt = await owner.request(milestone, { refKey: welcome, body: 'ignored', title: 'ignored' });
  assert.deepEqual(attempt, { ok: true, newlyCreated: false, mail });
  const path = 'mails/' + mail.id;
  const opened = await owner.request(path + '/read', {});
  f.tick(1);
  assert.deepEqual(await owner.request(path + '/read', {}), opened);
  for (const data of [{ slotIndex: 1 }, { slotIndex: 2 }, {}]) {
    assert.equal((await owner.request(path + '/claim', data, 412, { version: 99 })).error, 'SLOT_RETIRED');
  }
  const pair = await Promise.all([owner.request(path + '/claim', {}), owner.request(path + '/claim', { slotIndex: null })]);
  const first = pair.find((r) => r.newlyClaimed);
  const retry = pair.find((r) => !r.newlyClaimed);
  assert.deepEqual(first.granted, { pearls: 1500, stamps: 0, vouchers: 0 });
  assert.deepEqual(first.updatedSlot, { slotIndex: 2, version: latest.version + 1, stamps: latest.save.stamps, pearls: latest.save.pearls + 1500 });
  assert.equal(first.mail.readAt, opened.mail.readAt);
  assert.equal(first.mail.claimedAt, '2024-12-31T16:00:00.006Z');
  assert.deepEqual(retry.granted, { pearls: 0, stamps: 0, vouchers: 0 });
  assert.equal(retry.updatedSlot, null);
  assert.deepEqual(retry.mail, first.mail);
  assert.deepEqual(await owner.read(), original);
  assert.equal((await owner.read(2)).save.pearls, latest.save.pearls + 1500);
  assert.equal((await owner.request('mails')).unreadCount, 0);
});

test('only the legend milestone uses custom copy and its Unicode caps do not split an emoji', async (t) => {
  const f = await island(t);
  const owner = f.user();
  await owner.create();
  const deliver = (refKey, body, title) => f.db.deliverMilestoneMail(1, null, refKey, { body, title });
  const long = '🌌'.repeat(350);
  const first = deliver(legend, ' 独\n特\t\u007f ' + long, '  新 \r\n\n' + long);
  assert.equal(first.newlyCreated, true);
  assert.equal(first.mail.title, '新 ' + '🌌'.repeat(78));
  assert.equal(first.mail.body, '独 特 ' + '🌌'.repeat(316));
  assert.equal(first.mail.rewardPearls, 3000);
  assert.equal(first.mail.kind, 'milestone');
  assert.deepEqual(deliver(legend, '', ''), { mail: first.mail, newlyCreated: false });
  for (const [i, refKey] of weather.entries()) {
    const delivered = deliver(refKey, 'skip', 'skip');
    assert.equal(delivered.mail.rewardPearls, (i + 1) * 3000);
    assert.equal(delivered.mail.title, '气象馆达成 ' + (i + 1) * 3 + ' 胜里程碑！');
    assert.ok(delivered.mail.body.includes('活动大厅'));
    assert.equal(delivered.mail.rewardStamps, 0);
    assert.equal(delivered.mail.rewardVouchers, 0);
  }
  const other = f.user(2);
  await other.create();
  const letter = await other.request(milestone, { refKey: legend, title: ' 题 ', body: ' 正文 ' });
  assert.equal(letter.mail.title, '题');
  assert.equal(letter.mail.body, '正文');
  const fallback = f.user(3);
  await fallback.create();
  const standard = f.db.deliverMilestoneMail(3, '  ', legend, { body: false, title: ' \n\t' });
  assert.equal(standard.mail.title, 'S 级评价迎回【美草鹿】！');
  assert.ok(standard.mail.body.includes('3,000'));
  const limited = await owner.request('mails?limit=2.99');
  assert.equal(limited.unreadCount, 2);
  assert.deepEqual(limited.mails.map((m) => m.refKey), [weather[2], weather[1]]);
  assert.equal(f.db.listPlayerMails(1, null, NaN).length, 5);
  assert.equal(f.db.listPlayerMails(1, ' ', 0).length, 1);
});

test('invalid mail and feedback administration requests cannot write or read private mail', async (t) => {
  const f = await island(t, { configured: true });
  const a = f.user();
  for (const [path, body] of [['mails'], [milestone, {}], ['mails/1/read', {}], ['mails/1/claim', {}]]) {
    assert.equal((await a.request(path, body, 401, f.guest)).error, 'UNAUTHORIZED');
  }
  for (const action of ['read', 'claim']) {
    for (const id of ['0', '9007199254740992']) {
      assert.equal((await a.request('mails/' + id + '/' + action, {}, 400)).error, 'INVALID_MAIL_ID');
    }
  }
  for (const [id, status, error] of [['0', 400, 'INVALID_FEEDBACK_ID'], ['123', 404, 'NOT_FOUND']]) {
    const opts = { ...f.admin, method: 'PATCH' };
    assert.equal((await a.request('admin/feedback/' + id, { status: 'open' }, status, opts)).error, error);
  }
  assert.equal((await a.request(milestone, { refKey: 'other' }, 400)).error, 'INVALID_MILESTONE_KEY');
  for (const invalid of [{ title: [] }, { body: 0 }]) {
    assert.equal((await a.request(milestone, { refKey: legend, ...invalid }, 400)).error, 'INVALID_MAIL_COPY');
  }
  for (const id of [0, 0.5]) {
    assert.deepEqual(f.db.listPlayerMails(id, null), []);
    for (const method of ['markPlayerMailRead', 'claimPlayerMail', 'claimPlayerMailWithSaveCredit']) {
      assert.equal(f.db[method](id, 1, null), null);
      assert.equal(f.db[method](1, id, null), null);
    }
  }
  assert.equal((await a.request('mails')).mails.length, 0);
});

test('mail claims and delivery recover cleanly after SQLite refuses a write', async (t) => {
  const f = await island(t);
  const a = f.user();
  await a.create();
  const before = await a.read();
  const db = f.db;
  const sql = db.getRawDb();
  const [welcomeMail] = db.listPlayerMails(1, null);
  sql.exec("CREATE TEMP TRIGGER stop_save BEFORE UPDATE ON saves BEGIN SELECT RAISE(ABORT,'simulated'); END");
  assert.throws(() => db.claimPlayerMailWithSaveCredit(welcomeMail.id, 1, null, 0), /simulated/);
  sql.exec('DROP TRIGGER stop_save');
  assert.deepEqual(await a.read(), before);
  assert.deepEqual(db.listPlayerMails(1, null), [welcomeMail]);
  assert.equal(db.claimPlayerMailWithSaveCredit(welcomeMail.id, 1, null, 0).newlyClaimed, true);
  assert.equal((await a.read()).save.pearls, before.save.pearls + 1500);
  sql.exec('CREATE TEMP TRIGGER stop_delivery BEFORE INSERT ON player_mails BEGIN SELECT RAISE(IGNORE); END');
  assert.throws(() => db.deliverMilestoneMail(1, null, legend), /Failed to persist milestone mail/);
  sql.exec('DROP TRIGGER stop_delivery');
  const { mail } = db.deliverMilestoneMail(1, null, legend);
  assert.equal(db.claimPlayerMail(mail.id, 2, null), null);
  const read = db.markPlayerMailRead(mail.id, 1, null);
  assert.ok(read.readAt);
  sql.exec("CREATE TEMP TRIGGER stop_claim BEFORE UPDATE ON player_mails BEGIN SELECT RAISE(ABORT,'simulated'); END");
  assert.throws(() => db.claimPlayerMail(mail.id, 1, null), /simulated/);
  sql.exec('DROP TRIGGER stop_claim');
  assert.equal(db.claimPlayerMail(mail.id, 1, before.save.quwanId).newlyClaimed, true);
  assert.equal(db.claimPlayerMail(mail.id, 1, null).newlyClaimed, false);
});

test('a failed feedback thank-you insert keeps the report open and the retry sends just one letter', async (t) => {
  const f = await island(t);
  const a = f.user();
  await a.create();
  const db = f.db;
  const sql = db.getRawDb();
  const { id } = await a.request('feedback', { category: 'bug', message: '合成\n' + '例'.repeat(78) }, 201);
  sql.exec("CREATE TEMP TRIGGER stop_reply BEFORE INSERT ON player_mails BEGIN SELECT RAISE(ABORT,'simulated'); END");
  assert.throws(() => db.updateFeedbackStatus(id, 'closed'), /simulated/);
  sql.exec('DROP TRIGGER stop_reply');
  assert.equal(db.getFeedbackById(id).status, 'open');
  assert.equal(db.listPlayerMails(1, null).length, 1);
  const result = db.updateFeedbackStatus(id, 'closed', '  \r  ');
  assert.equal(result.item.resolutionNote, null);
  assert.ok(result.mail.body.includes('…'));
  assert.equal(result.thankYouMailSent, true);
  assert.equal(db.updateFeedbackStatus(id, 'closed').thankYouMailSent, false);
  assert.equal(db.listPlayerMails(1, null).length, 2);
});
