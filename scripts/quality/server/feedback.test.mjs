import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { AppDatabase } from '../../../server/db.ts';
import { island } from './island.mjs';

const report = { category: 'bug', message: '测试反馈' };
const feedback = 'admin/feedback';
const bot = 'bot/feedback';
const attachment = 'admin/feedback/attachments/';
const picture = (bytes, mime = 'png', name) => ({ dataUrl: 'data:image/' + mime + ';base64,' + Buffer.from(bytes).toString('base64'), name });
const png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0];
const jpeg = [255, 216, 255, 224];
const webp = Buffer.from('RIFF....WEBP');

test('only the local admin can reopen and close feedback and the contributor can claim its letter once', async (t) => {
  const f = await island(t);
  const a = f.user(1);
  const other = f.user(2);
  const slot = await a.create(1);
  const submit = { ...report, category: 'suggestion', message: '  选伙伴\r\n找灯笼\u0000\u007f  ',
    nickname: '  星\t\n 星 ', quwanId: '123456', tutorialStep: 2, viewport: '844x390', mapId: 'route11',
    recentErrors: ['first', '', false, 'next', 'x'.repeat(400), '4', '5', 'ignored'] };
  const created = await a.request('feedback', submit, 201);
  assert.equal(created.ok, true);
  assert.equal(created.attachmentCount, 0);
  const route = feedback + '/' + created.id;
  const patch = (data, status = 200) => a.request(route, data, status, { ...f.admin, method: 'PATCH' });
  assert.equal((await a.request(feedback, undefined, 403, f.admin)).error, 'forbidden');
  assert.equal((await patch({ status: 'closed' }, 403)).error, 'forbidden');
  f.setup();
  for (const opts of [f.guest, f.inbox, { ...f.guest, headers: { 'x-admin-token': 'not-authorized' } }]) {
    assert.deepEqual(await a.request(feedback, undefined, 403, opts), { error: 'forbidden' });
  }
  const listed = await a.request(feedback + '?status=open&limit=1', undefined, 200, f.bearer);
  assert.equal(listed.items.length, 1);
  const [item] = listed.items;
  assert.equal(item.id, created.id);
  assert.equal(item.userId, 1);
  assert.equal(item.quwanId, slot.save.quwanId);
  assert.equal(item.nickname, '星 星');
  assert.equal(item.message, '选伙伴\n找灯笼');
  assert.equal(item.category, 'suggestion');
  assert.equal(item.mapId, 'route11');
  assert.equal(item.tutorialStep, 2);
  assert.equal(item.status, 'open');
  assert.equal(item.closedAt, null);
  assert.deepEqual(item.attachments, []);
  assert.deepEqual(item.recentErrors, ['first', 'next', 'x'.repeat(300), '4', '5']);
  assert.equal((await a.request(feedback + '?status=unknown', undefined, 400, f.admin)).error, 'INVALID_STATUS');
  assert.equal((await patch({ status: 'pending' }, 400)).error, 'INVALID_STATUS');
  assert.equal((await patch({ status: 'closed', note: 3 }, 400)).error, 'INVALID_NOTE');
  assert.equal((await patch({ status: 'closed', sendMail: 'false' }, 400)).error, 'INVALID_SEND_MAIL');
  const edited = await patch({ status: 'closed', note: '  好了\n  谢谢  ', sendMail: false });
  assert.equal(edited.item.resolutionNote, '好了 谢谢');
  assert.equal(edited.thankYouMailSent, false);
  assert.equal((await patch({ status: 'open', note: null })).item.closedAt, null);
  const first = await patch({ status: 'closed', note: '已修复' });
  assert.equal(first.thankYouMailSent, true);
  assert.equal(first.item.status, 'closed');
  assert.ok(first.item.closedAt);
  const duplicate = await patch({ status: 'closed' });
  assert.equal(duplicate.item.resolutionNote, '已修复');
  assert.equal(duplicate.thankYouMailSent, false);
  assert.equal((await a.request(feedback + '?status=open', undefined, 200, f.admin)).items.length, 0);
  assert.equal((await a.request(feedback + '?status=closed', undefined, 200, f.admin)).items.length, 1);
  assert.equal((await a.request(feedback + '?limit=bad', undefined, 200, f.admin)).items.length, 1);
  const received = await a.request('mails');
  const mail = received.mails.find((m) => m.kind === 'feedback_thanks');
  assert.ok(mail.body.includes('已修复'));
  assert.equal(received.mails.length, 2);
  assert.equal(received.unreadCount, 2);
  assert.equal((await other.request('mails')).mails.length, 0);
  const path = 'mails/' + mail.id;
  assert.equal((await other.request(path + '/read', {}, 404)).error, 'NOT_FOUND');
  assert.equal((await other.request(path + '/claim', {}, 404)).error, 'NOT_FOUND');
  assert.ok((await a.request(path + '/read', {})).mail.readAt);
  assert.equal((await a.request('mails')).unreadCount, 1);
  assert.equal((await a.request(path + '/claim', { slotIndex: 4 }, 400)).error, 'INVALID_SLOT');
  const credit = await a.request(path + '/claim', { slotIndex: 1 }, 200, { version: slot.version });
  assert.equal(credit.newlyClaimed, true);
  assert.deepEqual(credit.granted, { pearls: 1000, stamps: 5, vouchers: 2 });
  assert.equal(credit.voucherBalance, 2);
  const paid = await a.read(1);
  assert.equal(paid.save.pearls, slot.save.pearls + 1000);
  assert.equal(paid.save.stamps, slot.save.stamps + 5);
  assert.equal(paid.version, slot.version + 1);
  const retry = await a.request(path + '/claim', { slotIndex: 1 }, 200, { version: paid.version });
  assert.equal(retry.newlyClaimed, false);
  assert.deepEqual(retry.granted, { pearls: 0, stamps: 0, vouchers: 0 });
  assert.equal(retry.voucherBalance, 2);
  assert.deepEqual(await a.read(1), paid);
});

test('feedback accepts bounded text and guest reports while malformed image submissions leave no records', async (t) => {
  const f = await island(t, { configured: true });
  const { request } = f.user();
  const submit = (input, status = 400) => request('feedback', input, status, f.guest);
  assert.equal((await submit({ category: 'other' })).error, 'INVALID_CATEGORY');
  for (const message of [null, ' ', 'a', 'x'.repeat(1001)]) {
    assert.equal((await submit({ ...report, message })).error, 'INVALID_MESSAGE');
  }
  const tooLarge = picture(Buffer.alloc(819201));
  for (const images of ['x', [null], [1], [[]], [{}], [{ dataUrl: 'wrong' }], [picture([1, 2, 3])], [tooLarge],
    [picture(Buffer.alloc(820001))], Array(4).fill(picture(png))]) {
    f.tick(600_000);
    assert.equal((await submit({ ...report, images })).error, 'INVALID_IMAGE');
  }
  assert.equal(f.db.listFeedback().length, 0);
  await submit({ ...report, category: 'praise', message: 'a'.repeat(1000), tutorialStep: 999, quwanId: ' 100000 ' }, 201);
  await submit({ ...report, message: 'xx', tutorialStep: 1000, quwanId: 'bad' }, 201);
  await submit({ ...report, message: '', images: [picture(png)] }, 201);
  assert.equal(f.db.listFeedback().length, 3);
  const [first, second, third] = [1, 2, 3].map((i) => f.db.getFeedbackById(i));
  assert.equal(first.tutorialStep, 999);
  assert.equal(first.quwanId, '100000');
  assert.equal(first.userId, null);
  assert.equal(first.nickname, null);
  assert.equal(second.tutorialStep, null);
  assert.equal(second.quwanId, null);
  assert.equal(third.message, '（附图反馈）');
  assert.equal(third.attachments.length, 1);
  const file = third.attachments[0].filename;
  assert.equal((await request(attachment + file, undefined, 404, f.admin)).error, 'NOT_FOUND');
  assert.equal(f.db.updateFeedbackStatus(second.id, 'closed').thankYouMailSent, false);
  assert.equal(f.db.updateFeedbackStatus(first.id, 'closed').thankYouMailSent, true);
  assert.equal(f.db.updateFeedbackStatus(first.id, 'open').item.resolutionNote, null);
  assert.equal(f.db.updateFeedbackStatus(9000, 'closed'), null);
  assert.equal(f.db.getFeedbackById(9000), null);
  f.db.getRawDb().exec("UPDATE feedback_items SET recent_errors='[false,1]', attachments_json='[null,{}]' WHERE id=1;" +
    "UPDATE feedback_items SET recent_errors='{', attachments_json='{' WHERE id=2");
  assert.deepEqual(f.db.getFeedbackById(1).attachments, []);
  assert.deepEqual(f.db.getFeedbackById(2).recentErrors, []);
});

test('private attachments are validated by content, require admin permission and persist as local files only', async (t) => {
  const f = await island(t, { configured: true, persistent: true });
  const a = f.user();
  const files = [picture(png, 'png', '../capture\n.png'), picture(jpeg, 'jpeg'), picture(webp, 'webp')];
  const uploaded = await a.request('feedback', { ...report, images: files }, 201);
  assert.equal(uploaded.attachmentCount, 3);
  const saved = f.db.getFeedbackById(uploaded.id);
  assert.equal(saved.attachments[0].originalName, '..capture.png');
  assert.equal(saved.attachments[1].originalName, null);
  assert.deepEqual(saved.attachments.map((p) => p.mimeType), ['image/png', 'image/jpeg', 'image/webp']);
  for (const [i, info] of saved.attachments.entries()) {
    const route = attachment + info.filename;
    assert.equal((await a.request(route, undefined, 403, f.guest)).error, 'forbidden');
    const image = await fetch(f.url + '/api/' + route, { headers: f.admin.headers });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), info.mimeType);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from([png, jpeg, webp][i]));
  }
  assert.equal((await a.request(attachment + 'wrong', undefined, 400, f.admin)).error, 'INVALID_FILENAME');
  const missing = '1000000000000_' + '0'.repeat(16) + '.png';
  assert.equal((await a.request(attachment + missing, undefined, 404, f.admin)).error, 'NOT_FOUND');
  t.mock.method(f.db, 'insertFeedback', () => { throw Error('local storage fault'); }, { times: 1 });
  assert.equal((await a.request('feedback', { ...report, images: files }, 500)).error, 'INTERNAL_ERROR');
  assert.equal(f.db.listFeedback().length, 1);
});

test('a bot can report and check status but cannot read the full inbox or grant an arbitrary reward', async (t) => {
  const f = await island(t, { persistent: true });
  const a = f.user();
  const role = await a.create();
  const send = (body, status = 400) => a.request(bot, body, status, f.inbox);
  assert.deepEqual(await send(report, 403), { error: 'forbidden' });
  f.setup();
  assert.deepEqual(await a.request(bot, report, 403, f.guest), { error: 'forbidden' });
  assert.equal((await send({ category: 'invalid' })).error, 'INVALID_CATEGORY');
  assert.equal((await send({ ...report, message: 'x' })).error, 'INVALID_MESSAGE');
  assert.equal((await send({ ...report, images: [{}] })).error, 'INVALID_IMAGE');
  for (const quwanId of [5, '123', 'bad']) assert.equal((await send({ ...report, quwanId })).error, 'INVALID_QUWAN_ID');
  for (const qqUserId of [5, 'bad', '1'.repeat(33)]) {
    assert.equal((await send({ ...report, qqUserId })).error, 'INVALID_QQ_USER_ID');
  }
  const registered = await send({ ...report, quwanId: role.save.quwanId, qqUserId: ' 1000 ', source: 'local', nickname: '模拟' }, 201);
  assert.equal(registered.linkedAccount, true);
  const attached = await a.request(bot, { ...report, message: ' ', quwanId: ' ', qqUserId: '', images: [picture(png)] }, 201, f.botBearer);
  assert.equal(attached.linkedAccount, false);
  assert.equal(attached.attachmentCount, 1);
  const status = bot + '/' + registered.id;
  assert.equal((await a.request(status, undefined, 403, f.guest)).error, 'forbidden');
  assert.equal((await a.request(bot + '/0', undefined, 400, f.inbox)).error, 'INVALID_FEEDBACK_ID');
  assert.equal((await a.request(bot + '/999', undefined, 404, f.inbox)).error, 'NOT_FOUND');
  const receipt = await a.request(status, undefined, 200, f.inbox);
  assert.deepEqual(receipt.item, {
    id: registered.id, status: 'open', category: 'bug', createdAt: receipt.item.createdAt,
    closedAt: null, resolutionNote: null, hasQuwanId: true,
  });
  assert.deepEqual(await a.request(feedback, undefined, 403, f.inbox), { error: 'forbidden' });
  t.mock.method(f.db, 'insertFeedback', () => { throw Error('local fault'); }, { times: 1 });
  assert.equal((await send({ ...report, images: [picture(png)] }, 500)).error, 'INTERNAL_ERROR');
});

test('anonymous report volume is rate limited per time window', async (t) => {
  const f = await island(t, { configured: true });
  const a = f.user();
  for (const [path, max, auth, retry] of [['feedback', 10, f.guest, 600], [bot, 30, f.inbox, 300]]) {
    for (let i = 0; i < max; i++) assert.equal((await a.request(path, {}, 400, auth)).error, 'INVALID_CATEGORY');
    assert.equal((await a.request(path, {}, 429, { ...auth, retry })).error, 'RATE_LIMITED');
    f.tick(retry * 1000);
    assert.equal((await a.request(path, report, 201, auth)).ok, true);
  }
});

test('archaeology submissions preserve source links and multi-image attachments while invalid categories stay blocked', async (t) => {
  const f = await island(t, { configured: true, persistent: true });
  const a = f.user(1);
  const slot = await a.create(0);
  const bad = await a.request('feedback', { category: 'fanmade_pet', message: '原创魔改精灵' }, 400, f.guest);
  assert.equal(bad.error, 'INVALID_CATEGORY');

  const sourceLink = 'https://tieba.baidu.com/p/1234567890';
  const msg = `原版馆主木目子技能表截图与来源：${sourceLink}`;
  const files = [picture(png, 'png', 'mumu_1.png'), picture(jpeg, 'jpeg', 'mumu_2.jpg')];
  const created = await a.request('feedback', { category: 'archaeology', message: msg, images: files, mapId: 'home' }, 201);
  assert.equal(created.ok, true);
  assert.equal(created.attachmentCount, 2);

  // Guest submission with optional quwanId + nickname also persists cleanly
  const guestCreated = await a.request(
    'feedback',
    { category: 'archaeology', message: `邦加拉帝贴吧资料 ${sourceLink}`, quwanId: '70008888', nickname: '老零' },
    201,
    f.guest,
  );
  assert.equal(guestCreated.ok, true);

  // Guest submission without account info is NOT blocked
  const anonCreated = await a.request(
    'feedback',
    { category: 'archaeology', message: '原版立绘补充', images: [picture(webp, 'webp', 'sprite.webp')] },
    201,
    f.guest,
  );
  assert.equal(anonCreated.ok, true);

  const listed = await a.request(feedback + '?status=open&limit=10', undefined, 200, f.admin);
  const archItems = listed.items.filter((it) => it.category === 'archaeology');
  assert.equal(archItems.length, 3);
  const signedItem = archItems.find((it) => it.id === created.id);
  assert.equal(signedItem.quwanId, slot.save.quwanId);
  assert.equal(signedItem.message, msg);
  assert.equal(signedItem.attachments.length, 2);
  const guestItem = archItems.find((it) => it.id === guestCreated.id);
  assert.equal(guestItem.quwanId, '70008888');
  assert.equal(guestItem.nickname, '老零');
  const anonItem = archItems.find((it) => it.id === anonCreated.id);
  assert.equal(anonItem.quwanId, null);
  assert.equal(anonItem.attachments.length, 1);

  // Closing an archaeology submission sends tailored thank-you reward mail
  const closed = await a.request(
    feedback + '/' + created.id,
    { status: 'closed', note: '已收录进考据档案' },
    200,
    { ...f.admin, method: 'PATCH' },
  );
  assert.equal(closed.thankYouMailSent, true);
  const mails = await a.request('mails');
  const thanks = mails.mails.find((m) => m.refFeedbackId === created.id);
  assert.ok(thanks.body.includes('考古素材投稿'));
  assert.ok(thanks.body.includes('已收录进考据档案'));
});

test('existing databases with legacy 4-category feedback_items CHECK constraint migrate cleanly to allow archaeology', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'snjlw-arch-mig-'));
  const dbPath = join(dir, 'legacy-check.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const raw = new DatabaseSync(dbPath);
  raw.exec(`
    CREATE TABLE feedback_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      user_id INTEGER,
      quwan_id TEXT,
      nickname TEXT,
      category TEXT NOT NULL CHECK (category IN ('ui', 'bug', 'suggestion', 'praise')),
      message TEXT NOT NULL,
      map_id TEXT,
      tutorial_step INTEGER,
      viewport TEXT,
      user_agent TEXT,
      recent_errors TEXT,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'open',
      closed_at TEXT,
      resolution_note TEXT
    );
    INSERT INTO feedback_items (id, created_at, quwan_id, nickname, category, message, status)
    VALUES (42, '2026-12-20T00:00:00Z', '70000042', '老玩家', 'bug', '历史反馈记录', 'open');
  `);
  raw.close();

  const db1 = new AppDatabase(dbPath);
  try {
    const oldItem = db1.getFeedbackById(42);
    assert.equal(oldItem.message, '历史反馈记录');
    assert.equal(oldItem.category, 'bug');

    const inserted = db1.insertFeedback({
      category: 'archaeology',
      message: '原版岩甲龟技能表截图 https://tieba.baidu.com/p/999',
      quwanId: '70000042',
      nickname: '老玩家',
    });
    assert.ok(inserted.id > 42);
    assert.equal(db1.getFeedbackById(inserted.id).category, 'archaeology');
  } finally {
    db1.close();
  }

  // Reopening stays idempotent and keeps both rows
  const db2 = new AppDatabase(dbPath);
  try {
    assert.equal(db2.listFeedback(10).length, 2);
    assert.equal(db2.getFeedbackById(42).message, '历史反馈记录');
  } finally {
    db2.close();
  }
});

const legacyFeedbackTableSql = `
  CREATE TABLE feedback_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    user_id INTEGER,
    quwan_id TEXT,
    nickname TEXT,
    category TEXT NOT NULL CHECK (category IN ('ui', 'bug', 'suggestion', 'praise')),
    message TEXT NOT NULL,
    map_id TEXT,
    tutorial_step INTEGER,
    viewport TEXT,
    user_agent TEXT,
    recent_errors TEXT,
    attachments_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'open',
    closed_at TEXT,
    resolution_note TEXT
  );
`;

test('legacy feedback_items migration preserves main.sqlite_sequence high-water mark after tail deletions and stays idempotent', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'snjlw-arch-mig-tail-'));
  const dbPath = join(dir, 'legacy-tail-delete.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const raw = new DatabaseSync(dbPath);
  raw.exec(`
    ${legacyFeedbackTableSql}
    INSERT INTO feedback_items (id, created_at, quwan_id, nickname, category, message, status)
    VALUES
      (25, '2026-12-19T00:00:00Z', '70000025', '老玩家A', 'bug', '保留的历史反馈', 'open'),
      (50, '2026-12-20T00:00:00Z', '70000050', '老玩家B', 'suggestion', '被删除的尾部反馈', 'closed');
    DELETE FROM feedback_items WHERE id > 25;
  `);
  const preSeq = raw.prepare("SELECT seq FROM main.sqlite_sequence WHERE name = 'feedback_items'").get();
  assert.equal(preSeq.seq, 50);
  raw.close();

  const db1 = new AppDatabase(dbPath);
  try {
    assert.equal(db1.getRawDb().prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.deepEqual(db1.getRawDb().prepare('PRAGMA main.foreign_key_check').all(), []);
    const postSeq = db1.getRawDb().prepare("SELECT seq FROM main.sqlite_sequence WHERE name = 'feedback_items'").get();
    assert.equal(postSeq.seq, 50);

    const inserted = db1.insertFeedback({
      category: 'archaeology',
      message: '原版木目子技能表截图',
      quwanId: '70000051',
      nickname: '考据玩家',
    });
    assert.equal(inserted.id, 51);
    assert.equal(db1.getFeedbackById(25).message, '保留的历史反馈');
    assert.equal(db1.getFeedbackById(51).category, 'archaeology');
  } finally {
    db1.close();
  }

  // Repeated AppDatabase initialization remains idempotent and monotonic
  for (const expectedId of [52, 53]) {
    const reopened = new AppDatabase(dbPath);
    try {
      assert.equal(reopened.getRawDb().prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
      const seqBefore = reopened.getRawDb()
        .prepare("SELECT seq FROM main.sqlite_sequence WHERE name = 'feedback_items'")
        .get();
      assert.equal(seqBefore.seq, expectedId - 1);
      const next = reopened.insertFeedback({
        category: 'archaeology',
        message: `二次初始化后的投稿 #${expectedId}`,
      });
      assert.equal(next.id, expectedId);
    } finally {
      reopened.close();
    }
  }
});

test('legacy feedback_items migration preserves high-water mark on an emptied table and handles explicit foreign keys safely', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'snjlw-arch-mig-empty-'));
  const emptyDbPath = join(dir, 'legacy-empty.sqlite');
  const fkDbPath = join(dir, 'legacy-fk.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const rawEmpty = new DatabaseSync(emptyDbPath);
  rawEmpty.exec(`
    ${legacyFeedbackTableSql}
    INSERT INTO feedback_items (id, created_at, category, message, status)
    VALUES (99, '2026-12-20T00:00:00Z', 'praise', '曾存在的第 99 条反馈', 'closed');
    DELETE FROM feedback_items;
  `);
  assert.equal(rawEmpty.prepare("SELECT seq FROM main.sqlite_sequence WHERE name = 'feedback_items'").get().seq, 99);
  rawEmpty.close();

  const dbEmpty1 = new AppDatabase(emptyDbPath);
  try {
    assert.equal(dbEmpty1.listFeedback(10).length, 0);
    assert.equal(
      dbEmpty1.getRawDb().prepare("SELECT seq FROM main.sqlite_sequence WHERE name = 'feedback_items'").get().seq,
      99,
    );
  } finally {
    dbEmpty1.close();
  }

  // Second init before any insert still preserves seq = 99, then next insert must get id = 100
  const dbEmpty2 = new AppDatabase(emptyDbPath);
  try {
    assert.equal(
      dbEmpty2.getRawDb().prepare("SELECT seq FROM main.sqlite_sequence WHERE name = 'feedback_items'").get().seq,
      99,
    );
    const inserted = dbEmpty2.insertFeedback({
      category: 'archaeology',
      message: '清空旧表后的首条考古投稿',
    });
    assert.equal(inserted.id, 100);
    assert.equal(dbEmpty2.getFeedbackById(100).category, 'archaeology');
  } finally {
    dbEmpty2.close();
  }

  // Explicit child FK referencing feedback_items(id) survives table rebuild and stays enforced afterwards
  const rawFk = new DatabaseSync(fkDbPath);
  rawFk.exec(`
    PRAGMA foreign_keys = ON;
    ${legacyFeedbackTableSql}
    CREATE TABLE feedback_ext_ref (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      feedback_id INTEGER NOT NULL REFERENCES feedback_items(id)
    );
    INSERT INTO feedback_items (id, created_at, category, message, status)
    VALUES (10, '2026-12-20T00:00:00Z', 'bug', '带外键引用的历史反馈', 'open');
    INSERT INTO feedback_ext_ref (feedback_id) VALUES (10);
  `);
  rawFk.close();

  const dbFk = new AppDatabase(fkDbPath);
  try {
    const raw = dbFk.getRawDb();
    assert.equal(raw.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.deepEqual(raw.prepare('PRAGMA main.foreign_key_check').all(), []);
    assert.equal(raw.prepare('SELECT feedback_id FROM feedback_ext_ref').get().feedback_id, 10);
    assert.throws(
      () => raw.prepare('INSERT INTO feedback_ext_ref (feedback_id) VALUES (?)').run(999),
      /FOREIGN KEY constraint failed/,
    );
    const inserted = dbFk.insertFeedback({ category: 'archaeology', message: '外键库迁移后投稿' });
    assert.equal(inserted.id, 11);
  } finally {
    dbFk.close();
  }
});
