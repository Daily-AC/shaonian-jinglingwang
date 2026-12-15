import assert from 'node:assert/strict';
import { test } from 'node:test';
import { island } from './island.mjs';

async function neighbors(t) {
  const f = await island(t, { persistent: true });
  const host = f.user(1);
  const visitor = f.user(2);
  const { save } = await host.create();
  const route = 'visit/' + save.quwanId;
  const visit = async () => (await visitor.request(route)).visit;
  const bless = (action, status = 200, slotIndex, version) =>
    visitor.request(route + '/bless', { action, slotIndex }, status, { version });
  return { f, host, visitor, visit, bless, hostId: save.quwanId };
}

test('a visitor without a character keeps the daily reward until a legacy request has a destination', async (t) => {
  const { f, host, visitor, visit, bless } = await neighbors(t);
  const before = await host.read();
  for (const [action, slot] of [['like_home', undefined], ['water_farm', null]]) {
    assert.deepEqual(await bless(action, 409, slot), {
      error: 'SLOT_EMPTY', message: '请先创建训练师，再来好友家浇水或点赞。',
    });
    const snapshot = await visit();
    assert.equal(snapshot.alreadyBlessedToday, false);
    assert.deepEqual(snapshot.visitorLogs, []);
  }
  const old = await visitor.create(1);
  f.tick(3);
  const latest = await visitor.create(2);
  const paid = await bless('water_farm');
  assert.equal(paid.newlyBlessed, true);
  assert.equal(paid.rewardPearls, 300);
  assert.deepEqual(paid.updatedSlot, { slotIndex: 2, version: latest.version + 1,
    pearls: latest.save.pearls + 300, stamps: latest.save.stamps });
  assert.deepEqual({ ok: true, ...await visitor.read(1) }, old);
  const saved = await visitor.read(2);
  assert.equal(saved.save.pearls, latest.save.pearls + 300);
  assert.equal(saved.version, latest.version + 1);
  await f.restart();
  const retry = await bless('like_home', 200, 1, old.version);
  assert.deepEqual(retry, { ok: true, newlyBlessed: false, rewardPearls: 0, log: paid.log, updatedSlot: null });
  assert.deepEqual((await visit()).visitorLogs, [paid.log]);
  assert.deepEqual(await visitor.read(2), saved);
  assert.deepEqual(await host.read(), before);
});

test('a deleted role cannot spend a visit on a replacement or another slot', async (t) => {
  const { f, visitor, visit, bless } = await neighbors(t);
  const first = await visitor.create();
  const kept = await visitor.create(1);
  const tag = (await visitor.request('saves')).slots[0].deleteTag;
  await visitor.request('save/0', undefined, 200, { method: 'DELETE', headers: { 'If-Match': tag } });
  assert.equal((await bless('like_home', 412)).error, 'SLOT_RETIRED');
  f.tick(2);
  const fresh = await visitor.create();
  for (const [index, version] of [[0, first.version], [0, undefined], [undefined, undefined], [undefined, fresh.version]]) {
    assert.equal((await bless('like_home', 412, index, version)).error, 'SLOT_RETIRED');
  }
  assert.equal((await visit()).alreadyBlessedToday, false);
  const paid = await bless('like_home', 200, 0, fresh.version);
  assert.equal(paid.rewardPearls, 300);
  assert.equal((await visitor.read()).save.pearls, fresh.save.pearls + 300);
  assert.deepEqual({ ok: true, ...await visitor.read(1) }, kept);
});

test('an ignored visit write cannot consume the reward or credit pearls without a visit record', async (t) => {
  const { f, visitor, visit, bless, hostId } = await neighbors(t);
  const { version, save } = await visitor.create();
  const before = await visitor.read();
  const sql = f.db.getRawDb();
  const tryVisit = () => f.db.blessFriendHome(hostId, 2, save.quwanId, 0, 'like_home', '2025-01-01', version);
  for (const [event, reason] of [['UPDATE ON saves', /Visit save credit was not applied/],
    ['INSERT ON friend_visit_logs', /Visit was not recorded/]]) {
    sql.exec('CREATE TEMP TRIGGER ignored BEFORE ' + event + ' BEGIN SELECT RAISE(IGNORE); END');
    assert.throws(tryVisit, reason);
    assert.equal((await bless('like_home', 500, 0, version)).error, 'INTERNAL_ERROR');
    sql.exec('DROP TRIGGER ignored');
    assert.deepEqual(await visitor.read(), before);
    assert.deepEqual((await visit()).visitorLogs, []);
  }
  assert.equal((await bless('like_home', 200, 0, version)).rewardPearls, 300);
  assert.equal((await bless('like_home', 200, 0, version)).rewardPearls, 0);
  assert.equal((await visitor.read()).save.pearls, before.save.pearls + 300);
});
