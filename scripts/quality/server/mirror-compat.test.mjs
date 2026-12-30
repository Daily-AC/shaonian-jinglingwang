import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppDatabase } from '../../../server/db.ts';
import { createVirtualScheduler, PvpRoomManager, PvpStore } from '../../../server/pvp/index.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { createFreshSave } from '../../../src/engine/save.ts';

// One local player. Start after the role was legitimately recreated and saved.
// The legacy arena includes its party and does not send a selection version.
for (const legacy of [true, false]) {
  test((legacy ? 'legacy' : 'current') + ' mirror on a reused slot survives saves, return, quota and midnight', t => {
    const midnight = Date.UTC(2026, 11, 21, 16);
    const scheduler = createVirtualScheduler(midnight - 3_600_000);
    const db = new AppDatabase(':memory:', scheduler.now);
    const sql = db.getRawDb();
    const players = ['拾光', '夏至', '冬青', '晚风', '春雨'];
    const qid = id => String(71000000 + id);
    const add = sql.prepare(`INSERT INTO users (id, quwan_id, username, display_name, password_hash, created_at)
      VALUES (?, ?, ?, ?, '', ?)`);
    for (const [i, name] of players.entries()) {
      add.run(i + 1, qid(i + 1), 'local' + i, name, new Date(scheduler.now()).toISOString());
      const save = createFreshSave(0, name, 'M', '0001 源深镇', 'youyalu', qid(i + 1));
      assert(db.upsertSaveSlot(i + 1, 0, save).ok);
    }
    const create = () => {
      const save = createFreshSave(1, players[0], 'M', '0001 源深镇', 'huoxintu', qid(1));
      save.party = [createSpriteInstance('yanjingtu', 78, { isStarter: true })];
      save.followUid = save.party[0].uid;
      assert(db.upsertSaveSlot(1, 1, save, undefined, 'create').ok);
    };
    const read = () => db.getSaveSlot(1, 1);
    const advance = () => {
      const entry = read();
      entry.save.playSeconds++;
      assert(db.upsertSaveSlot(1, 1, entry.save, entry.version).ok);
    };
    create();
    advance();
    advance();
    assert(db.deleteSaveSlot(1, 1, { ifMatch: db.listSaveSlots(1)[1].deleteTag }));
    create();
    const selected = read();
    assert.equal(selected.version, 4);
    const selection = legacy ? {} : { selectedVersion: selected.version, slotIndex: 1 };
    const others = () => sql.prepare('SELECT * FROM saves WHERE slot_index = 0 ORDER BY user_id').all();
    const initial = others();
    const arena = new PvpRoomManager({
      store: new PvpStore(sql, { now: scheduler.now }), scheduler, seedFactory: () => 17,
      resolveUserSave: (id, slot) => db.getPvpSavedRoster(id, slot),
      resolveTownMirrorTarget: id => db.getTownMirrorSparTarget(id),
      claimTownMirrorReward: request => db.claimTownMirrorSparReward(request),
    });
    t.after(() => { arena.dispose(); db.close(); });
    const events = [];
    const enter = () => arena.registerConnection('solo',
      { userId: 1, quwanId: qid(1), displayName: players[0] }, { send: event => events.push(event) });
    const send = msg => arena.handleMessage('solo', msg);
    enter();
    for (let i = 0; i < 3; i++) advance();
    assert.equal(read().version, 7);
    const play = (opponent, rule, amount, count, resume = false) => {
      events.length = 0;
      send({ type: 'pvp_mirror_spar', rule, slotIndex: 1, ...selection, targetQuwanId: qid(opponent), party: read().save.party });
      const found = events.at(-1);
      assert.equal(found.type, 'pvp_match_found');
      assert.equal(found.snapshot.yourParty[0].level, rule === 'original' ? 78 : 100);
      if (resume) {
        arena.handleDisconnect('solo');
        advance();
        enter();
        send({ type: 'pvp_reconnect', roomId: found.roomId, ...selection });
        assert.equal(events.at(-1).type, 'pvp_snapshot');
        assert.equal(events.at(-1).snapshot.roomId, found.roomId);
      }
      const before = read();
      for (let i = 0; i < 100 && events.at(-1).type !== 'pvp_match_end'; i++) scheduler.advanceToNextTimer();
      const end = events.at(-1);
      assert.equal(end.type, 'pvp_match_end');
      assert.equal(end.ratingDelta, 0);
      assert.equal(end.townMirrorReward.pearlsGranted, amount);
      assert.equal(end.townMirrorReward.dailyRewardedCount, count);
      assert.equal(end.townMirrorReward.dailyRewardLimit, 3);
      assert.equal(read().save.pearls, before.save.pearls + amount);
      assert.equal(read().version, before.version + Number(amount > 0));
    };
    play(2, 'fair_100', 120, 1, true);
    play(2, 'original', 0, 1);
    play(3, 'original', 120, 2);
    play(4, 'original', 120, 3);
    play(5, 'original', 0, 3);
    assert(scheduler.now() < midnight);
    scheduler.advanceBy(midnight - scheduler.now());
    play(2, 'original', 120, 1);
    assert.equal(read().save.pearls, selected.save.pearls + 480);
    assert.deepEqual(others(), initial);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM pvp_ratings').get().n, 0);
  });
}
