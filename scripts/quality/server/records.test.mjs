import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { AppDatabase, hashPassword, hashSessionToken, verifyPassword } from '../../../server/db.ts';
import { game } from '../actions/fixture.mjs';

test('a platform crypto provider returning a shortened result fails closed', t => {
  const password = crypto.randomBytes(10).toString('hex');
  const stored = hashPassword(password);
  t.mock.method(crypto, 'scryptSync', () => Buffer.alloc(4));
  assert.equal(verifyPassword(password, stored), false);
});

test('older tables open twice without dropping reports, mail, sessions or a valid slot next to malformed data', t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'island-database-'));
  const path = join(dir, 'legacy.sqlite');
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const old = new DatabaseSync(path);
  old.exec(
    "CREATE TABLE feedback_items (id INTEGER PRIMARY KEY,created_at TEXT,user_id INTEGER,quwan_id TEXT,nickname TEXT," +
    "category TEXT,message TEXT,map_id TEXT,tutorial_step INTEGER,viewport TEXT,user_agent TEXT,recent_errors TEXT,status TEXT);" +
    "INSERT INTO feedback_items (id,message,category,status) VALUES (9,'saved','bug','open');" +
    "CREATE TABLE sessions (token_hash TEXT PRIMARY KEY,user_id INTEGER,created_at TEXT,expires_at TEXT);" +
    "CREATE TABLE player_mails (id INTEGER PRIMARY KEY,user_id INTEGER,quwan_id TEXT,kind TEXT,ref_feedback_id INTEGER," +
    "sender TEXT,title TEXT,body TEXT,reward_pearls INTEGER,reward_stamps INTEGER,reward_vouchers INTEGER," +
    "created_at TEXT,read_at TEXT,claimed_at TEXT);" +
    "INSERT INTO player_mails (id,user_id,kind,sender,title,body,created_at) VALUES (15,1,'welcome','test','welcome','hello','2024-01-01');" +
    "CREATE TABLE saves (user_id INTEGER,slot_index INTEGER,version INTEGER,player_name TEXT,server_name TEXT,map_id TEXT," +
    "starter_id TEXT,pearls INTEGER,badge_count INTEGER,updated_at TEXT,payload_json TEXT,PRIMARY KEY(user_id,slot_index));" +
    "INSERT INTO saves VALUES (1,8,3,'broken','local','home','huoxintu',0,0,'2025-04-01','{}');" +
    "INSERT INTO saves VALUES (1,0,1,'old','local','home','huoxintu',0,0,'2025-01-01','{}');" +
    "CREATE TABLE user_timers (id INTEGER PRIMARY KEY,user_id INTEGER,slot_index INTEGER,kind TEXT,ref_key TEXT," +
    "started_at_ms INTEGER,ready_at_ms INTEGER,meta_json TEXT,claimed_at TEXT,updated_at TEXT,UNIQUE(user_id,slot_index,kind,ref_key));" +
    "INSERT INTO user_timers VALUES(1,1,8,'egg_hatch','old',0,30,'{}',NULL,'');",
  );
  old.close();
  const db = new AppDatabase(path);
  let session;
  try {
    db.getRawDb().exec("INSERT INTO users VALUES(1,'74000001','demo1','first','','',NULL),(2,'74000002','demo2','other','','',NULL)");
    assert.equal(db.getFeedbackById(9).message, 'saved');
    const report = db.getFeedbackById(9);
    assert.deepEqual(report.attachments, []);
    assert.equal(report.closedAt, null);
    assert.equal(report.resolutionNote, null);
    const [mail] = db.listPlayerMails(1, null);
    assert.equal(mail.id, 15);
    assert.equal(mail.refKey, null);
    assert.deepEqual([mail.rewardPearls, mail.rewardStamps, mail.rewardVouchers], [0, 0, 0]);
    const summaries = db.listSaveSlots(1);
    assert.equal(summaries.length, 3);
    assert.equal(summaries[0].playerName, 'old');
    assert.equal(summaries[1], null);
    assert.equal(summaries[2], null);
    assert.equal(db.getPreferredOrLatestSaveSlot(1), null);
    assert.equal(db.getPreferredOrLatestSaveSlot(1, 0).version, 1);
    const [legacyTimer] = db.listUserTimers(1, 8);
    assert.equal(legacyTimer.slotIndex, 0);
    assert.equal(legacyTimer.refKey, 'old');
    const { mail: grant } = db.deliverMilestoneMail(1, null, 'weather_wins_3');
    assert.deepEqual(db.claimPlayerMailWithSaveCredit(grant.id, 1, null), { error: 'SLOT_EMPTY' });
    assert.equal(db.listPlayerMails(1, null)[0].claimedAt, null);
    const bless = db.blessFriendHome('74000002', 1, '74000001', undefined, 'like_home', '2025-01-01');
    assert.equal(bless.error, 'SLOT_EMPTY');
    assert.equal(db.getRawDb().prepare('SELECT COUNT(*) n FROM friend_visit_logs').get().n, 0);
    session = db.createSession(1);
  } finally { db.close(); }
  const reopened = new AppDatabase(path);
  try {
    assert.equal(reopened.getSessionState(session.token).status, 'active');
    assert.equal(reopened.getFeedbackById(9).message, 'saved');
    assert.equal(reopened.deliverMilestoneMail(1, null, 'weather_wins_3').newlyCreated, false);
    assert.equal(reopened.listPlayerMails(1, null).length, 2);
    assert.equal(reopened.listSaveSlots(1)[0].playerName, 'old');
  } finally { reopened.close(); }
});

test('slot previews independently tolerate missing, partial and damaged legacy party metadata', t => {
  const { db, sql } = game(t);
  const change = sql.prepare('UPDATE saves SET payload_json = ? WHERE user_id=1 AND slot_index=0');
  const summary = () => db.listSaveSlots(1)[0];
  for (const bad of ['{', '', '{}', '{"party":[]}', '{"party":[0,{},null],"followUid":"","equippedCostumeId":""}']) {
    change.run(bad);
    const view = summary();
    assert.equal(view.playerName, '旅人');
    assert.equal(view.slotIndex, 0);
    assert.equal(view.pearls, 100000);
    assert.equal(view.version, 1);
    for (const key of ['gender', 'partyPreview', 'followUid', 'equippedCostumeId']) assert.equal(key in view, false);
  }
  const good = { uid: 'pet', speciesId: 'huoxintu', displaySpeciesId: 'huobaotu', level: 8.9, nickname: '  小星  ', isShiny: true };
  change.run(JSON.stringify({ gender: 'M', followUid: 'pet', equippedCostumeId: 'cool_guy',
    party: [null, { uid: 'only' }, good, { uid: 'b', speciesId: 'youyalu', level: '?', nickname: '  ', displaySpeciesId: '' },
      { uid: 'c', speciesId: 'boboxiong', level: -1 }, 9, { ...good, uid: 'not shown' }] }));
  const view = summary();
  assert.equal(view.gender, 'M');
  assert.equal(view.followUid, 'pet');
  assert.equal(view.equippedCostumeId, 'cool_guy');
  assert.deepEqual(view.partyPreview, [
    { ...good, level: 8, nickname: '小星' }, { uid: 'b', speciesId: 'youyalu', level: 1 },
    { uid: 'c', speciesId: 'boboxiong', level: 1 },
  ]);
});

test('malformed legacy resource and party fields fall back safely during public preview and reward credit', t => {
  const { db, sql, create } = game(t);
  const original = create(2);
  assert.equal(db.getVerifiedWsProfile(2).avatar.gender, 'F');
  const legacy = { playerName: '星星', gender: 'M', party: [{ speciesId: 'huoxintu', level: 8 }],
    v3: { releasedCount: 'bad', farmPlots: [{ plotId: 1, cropId: 'berry_exp' }] } };
  const patch = sql.prepare('UPDATE saves SET payload_json=? WHERE user_id=1');
  const presence = () => ({ online: false });
  patch.run(JSON.stringify(legacy));
  assert.equal(db.getVerifiedWsProfile(1).avatar.gender, 'M');
  assert.equal(db.getVerifiedWsProfile(1).avatar.followerSpeciesId, 'huoxintu');
  const preview = db.getTrainerPublicCard('71000001', 2, presence).card;
  assert.equal(preview.totalPower, 281);
  const home = db.getFriendVisitSnapshot('71000001', 2, '2025-01-01', presence);
  assert.equal(home.farmPlots[1].mature, false);
  const visit = db.blessFriendHome(original.quwanId, 1, '71000001', 0, 'like_home', '2025-01-01');
  assert.deepEqual(visit.updatedSlot, { slotIndex: 0, version: 2, pearls: 300, stamps: 0 });
  patch.run(JSON.stringify(legacy));
  const { mail } = db.deliverMilestoneMail(1, null, 'welcome_yuanshen');
  assert.deepEqual(db.claimPlayerMailWithSaveCredit(mail.id, 1, null).updatedSlot,
    { slotIndex: 0, version: 3, pearls: 1500, stamps: 0 });
  sql.exec("INSERT INTO users VALUES(3,'71000003','demo3','empty','','',NULL)");
  const vacant = db.getFriendVisitSnapshot('71000003', 1, '2025-01-01', presence);
  assert.equal(vacant.farmPlots.length, 9);
  assert.ok(vacant.farmPlots.every(plot => !plot.mature && plot.cropId === null));
});

test('initial imports, cloud conflicts and stale delete tags never overwrite another character', t => {
  const { db, get, initial, tick } = game(t);
  assert.equal(db.getSaveSlot(1, 2), null);
  const before = get();
  assert.deepEqual(db.getPreferredOrLatestSaveSlot(1, 2), before);
  const importSlot = { ...initial, playerName: '   ', serverName: '', slotIndex: 1 };
  assert.deepEqual(db.upsertSaveSlot(1, 1, importSlot, 1), { ok: false, error: 'SLOT_RETIRED' });
  assert.equal(db.upsertSaveSlot(1, 1, importSlot).ok, true);
  const [current, imported] = db.listSaveSlots(1);
  assert.equal(imported.playerName, '小精灵师');
  assert.equal(imported.serverName, '0001 源深镇');
  assert.equal(db.deleteSaveSlot(1, 0, { ifMatch: imported.deleteTag }), false);
  assert.deepEqual(db.upsertSaveSlot(1, 0, { ...initial, quwanId: '71000002' }, 1), { ok: false, error: 'SLOT_RETIRED' });
  assert.deepEqual(db.upsertSaveSlot(1, 0, { ...initial, createdAt: 'another role' }, 1), { ok: false, error: 'SLOT_RETIRED' });
  const rejected = { ok: false, conflict: { error: 'VERSION_CONFLICT', serverVersion: 1, save: before.save, updatedAt: before.updatedAt } };
  assert.deepEqual(db.upsertSaveSlot(1, 0, initial, 0), rejected);
  assert.deepEqual(db.upsertSaveSlot(1, 0, initial, 1, 'create'), rejected);
  assert.deepEqual(get(), before);
  const old = db.createSession(1);
  assert.equal(db.deleteSaveSlot(1, 0, { legacySessionHash: hashSessionToken(old.token) }), false);
  assert.equal(db.deleteSaveSlot(1, 0, { ifMatch: current.deleteTag }), true);
  assert.deepEqual(db.upsertSaveSlot(1, 0, initial), { ok: false, error: 'SLOT_RETIRED' });
  const fresh = db.upsertSaveSlot(1, 0, initial, 0, 'create');
  assert.equal(fresh.version, 2);
  assert.equal(db.deleteSaveSlot(1, 0, { ifMatch: current.deleteTag }), false);
  assert.deepEqual(db.upsertSaveSlot(1, 0, initial, 1), { ok: false, error: 'SLOT_RETIRED' });
  tick(1);
  const active = db.createSession(1);
  assert.equal(db.deleteSaveSlot(1, 0, { legacySessionHash: hashSessionToken(old.token) }), false);
  assert.equal(db.deleteSaveSlot(1, 0, { legacySessionHash: hashSessionToken(active.token) }), true);
  assert.equal(db.getSaveSlot(1, 1).version, 1);
});

test('a rejected write rolls back the complete transaction including retired-version markers and active timers', t => {
  const { db, sql, get, initial } = game(t);
  const before = get();
  const [summary] = db.listSaveSlots(1);
  const item = { kind: 'farm_plot', refKey: 'plot_1' };
  const { timers } = db.startUserTimers(1, 0, [item]);
  sql.exec("CREATE TEMP TRIGGER deny_save BEFORE UPDATE ON saves BEGIN SELECT RAISE(ABORT,'simulated'); END");
  assert.throws(() => db.upsertSaveSlot(1, 0, { ...initial, pearls: 9 }, 1), /simulated/);
  sql.exec('DROP TRIGGER deny_save');
  sql.exec("CREATE TEMP TRIGGER deny_delete BEFORE DELETE ON user_timers BEGIN SELECT RAISE(ABORT,'simulated'); END");
  assert.throws(() => db.deleteSaveSlot(1, 0, { ifMatch: summary.deleteTag }), /simulated/);
  sql.exec('DROP TRIGGER deny_delete');
  assert.deepEqual(db.listUserTimers(1, 0), timers);
  assert.equal(sql.prepare('SELECT count(*) AS size FROM retired_save_slots').get().size, 0);
  assert.deepEqual(get(), before);
  assert.equal(db.deleteSaveSlot(1, 0, { ifMatch: summary.deleteTag }), true);
  assert.equal(sql.prepare('SELECT count(*) AS size FROM user_timers').get().size, 0);
});

test('post-write cleanup of completed timers leaves receipts available and prevents duplicate credits', t => {
  const { db, quotas, sql, tick } = game(t);
  const egg = { kind: 'egg_hatch', refKey: 'egg' };
  sql.exec('CREATE TEMP TRIGGER removed AFTER INSERT ON user_timers BEGIN DELETE FROM user_timers WHERE id=NEW.id; END');
  assert.deepEqual(db.startUserTimers(1, 0, [egg]).timers, []);
  sql.exec('DROP TRIGGER removed');
  const start = () => db.startUserTimers(1, 0, [egg]).timers[0];
  const first = start();
  sql.exec('CREATE TEMP TRIGGER archived AFTER UPDATE OF claimed_at ON user_timers BEGIN DELETE FROM user_timers WHERE id=NEW.id; END');
  tick(12000);
  const claim = () => db.claimUserTimer(1, 0, egg.kind, egg.refKey);
  const receipt = claim();
  assert.deepEqual(receipt.timer, { ...first, claimedAt: new Date(receipt.serverTime).toISOString() });
  assert.equal(claim().error, 'TIMER_NOT_FOUND');
  const second = start();
  tick(12000);
  const batch = db.batchClaimUserTimers(1, 0, [egg]);
  assert.deepEqual(batch.timers, [{ ...second, claimedAt: new Date(batch.serverTime).toISOString() }]);
  assert.equal(claim().error, 'TIMER_NOT_FOUND');
  sql.exec('DROP TRIGGER archived');
  const third = start();
  quotas.grantVouchers(1, 1);
  sql.exec('CREATE TEMP TRIGGER purge_empty AFTER UPDATE OF ready_at_ms ON user_timers BEGIN ' +
    'DELETE FROM user_timers WHERE id=NEW.id; DELETE FROM user_quota_wallets WHERE user_id=NEW.user_id AND voucher_balance=0; END');
  tick(2);
  const sped = db.speedupUserTimer(1, 0, egg.kind, egg.refKey);
  assert.equal(sped.voucherBalance, 0);
  assert.deepEqual(sped.timer, { ...third, readyAtMs: sped.serverTime });
  assert.equal(claim().error, 'TIMER_NOT_FOUND');
});

test('invalid feedback metadata, missing users and cleanup hooks do not leak stale records', t => {
  const { db, sql } = game(t);
  const report = () => db.insertFeedback({ userId: 1, category: 'ui', message: '  反馈  ' }).id;
  const id = report();
  assert.equal(db.listFeedback(NaN).length, 1);
  assert.equal(db.getFeedbackById(id).message, '反馈');
  assert.equal(db.getFeedbackById(-1), null);
  assert.equal(db.getFeedbackById(0.5), null);
  for (const value of [null, '', '{}']) {
    sql.prepare('UPDATE feedback_items SET attachments_json=?, recent_errors=? WHERE id=?').run(value ?? '', value, id);
    const item = db.getFeedbackById(id);
    assert.deepEqual(item.attachments, []);
    assert.deepEqual(item.recentErrors, []);
  }
  sql.exec('CREATE TEMP TRIGGER drop_letter AFTER INSERT ON player_mails BEGIN DELETE FROM player_mails WHERE id=NEW.id; END');
  const reply = db.updateFeedbackStatus(id, 'closed', '  好\u0000了\u007f\t 谢谢  ');
  assert.equal(reply.item.resolutionNote, '好了 谢谢');
  assert.equal(reply.mail, null);
  sql.exec('DROP TRIGGER drop_letter');
  const next = report();
  sql.exec('CREATE TEMP TRIGGER close_archive AFTER UPDATE ON feedback_items BEGIN DELETE FROM feedback_items WHERE id=NEW.id; END');
  assert.equal(db.updateFeedbackStatus(next, 'closed', null, { sendThankYouMail: false }), null);
  assert.equal(db.getFeedbackById(next), null);
  assert.throws(() => db.requestFriend(9, '71000001'), /FOREIGN KEY/);
  assert.equal(db.respondFriendRequest(9, '71000001', true).error, 'REQUEST_NOT_FOUND');
  assert.throws(() => db.blessFriendHome('71000001', 9, '71000009', undefined, 'like_home', '2025-01-01'), /FOREIGN KEY/);
  assert.equal(db.getAcceptedFriendIds(1).size, 0);
});

test('online friends appear first regardless of the order in which SQLite lists them', t => {
  const { db, create, tick } = game(t);
  for (const i of [2, 3, 4]) {
    create(i);
    tick(1);
    assert.equal(db.requestFriend(i, '71000001').status, 'pending');
    assert.equal(db.respondFriendRequest(1, String(71000000 + i), true).status, 'accepted');
  }
  for (const online of [2, 3, 4]) {
    const list = db.listFriends(1, id => ({ online: id === online }));
    assert.equal(list.friends[0].quwanId, String(71000000 + online));
    assert.equal(list.friends[0].online, true);
    assert.equal(list.friends[1].online, false);
  }
});
