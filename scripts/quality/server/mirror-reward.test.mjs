import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { on, once } from 'node:events';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { island } from './island.mjs';

const profile = { playerName: '湖蓝', gender: 'M', starterId: 'huoxintu' };
const asRows = (db, id) => db.getRawDb().prepare(
  'SELECT * FROM saves WHERE user_id = ? ORDER BY slot_index',
).all(id);
const rewards = (db) => db.getRawDb().prepare(
  'SELECT count(*) AS n FROM town_mirror_spar_rewards',
).get().n;

// Exercise the real upgrade, room and settlement routes. The fixture clock is
// fixed, so re-creating the same name also reuses the original createdAt.
async function play(t, change, rule = 'original') {
  const env = await island(t);
  const target = env.user(2);
  const { save: opponent } = await target.create(1, { ...profile, playerName: '朝露', starterId: 'youyalu' });
  const peer = env.user(3);
  await peer.create(0);
  await peer.create(1);
  const otherSaves = [asRows(env.db, 2), asRows(env.db, 3)];
  const username = 'mirror_' + randomBytes(6).toString('hex');
  const password = randomBytes(12).toString('hex');
  let cookie;
  async function request(path, body, status = 200, method = body ? 'POST' : 'GET', headers = {}) {
    const res = await fetch(env.url + '/api/' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    assert.ok([status].flat().includes(res.status), method + ' ' + path + ' returned ' + res.status);
    const issued = res.headers.get('set-cookie');
    if (issued) cookie = issued.split(';')[0];
    return res.json();
  }
  const { user } = await request('auth/register', { username, password }, 201);
  const read = (i) => request('save/' + i);
  const create = (i, draft = profile) => request('save/' + i + '/create', draft, 201);
  const put = (slot, status) => request('save/' + slot.slotIndex,
    { expectedVersion: slot.version, save: slot.save }, status, 'PUT');
  const remove = async (i) => {
    const { slots } = await request('saves');
    await request('save/' + i, undefined, 200, 'DELETE', { 'If-Match': slots[i].deleteTag });
  };
  await create(0, { ...profile, playerName: '青竹' });
  const first = await create(1);
  const pet = createSpriteInstance('yanjingtu', 60, { isStarter: true, nature: '平常' });
  pet.uid = first.save.party[0].uid;
  first.save.party = [pet];
  await put(first);
  const starting = await read(1);
  const ws = new WebSocket(env.url.replace('http:', 'ws:') + '/ws', 'snjlw.account.' + user.id,
    { headers: { Cookie: cookie }, handshakeTimeout: 5000 });
  const inbox = on(ws, 'message', { signal: AbortSignal.timeout(35000), close: ['close'] });
  const send = (msg) => ws.send(JSON.stringify(msg));
  const next = async (...types) => {
    for (;;) {
      const { done, value } = await inbox.next();
      assert.equal(done, false, 'socket closed during mirror battle');
      const message = JSON.parse(value[0].toString());
      assert.notEqual(message.type, 'pvp_error', message.code);
      if (types.includes(message.type)) return message;
    }
  };
  try {
    await once(ws, 'open');
    send({ type: 'pvp_mirror_spar', rule, targetQuwanId: opponent.quwanId,
      slotIndex: 1, party: starting.save.party });
    const found = await next('pvp_match_found');
    assert.equal(found.snapshot.p1.nickname, profile.playerName);
    assert.equal(found.snapshot.yourParty[0].level, rule === 'original' ? 60 : 100);
    assert.ok(found.snapshot.p2.userId < 0);
    assert.equal(found.snapshot.mirrorTargetQuwanId, opponent.quwanId);

    const eligible = await change({ starting, read, remove, create, put, env });
    const before = asRows(env.db, user.id);
    let event = found;
    while (event.type !== 'pvp_match_end') {
      const { turn, yourParty, phase } = event.snapshot;
      if (phase === 'active') {
        const skills = yourParty[0].skills;
        const power = Math.max(...skills.map(s => s.pp > 0 ? s.power : 0));
        const index = skills.findIndex(s => s.power === power && s.pp > 0);
        send({ type: 'pvp_action', roomId: found.roomId, turn, action: 'skill', index: Math.max(index, 0) });
      }
      event = await next('pvp_turn_resolved', 'pvp_match_end');
    }
    assert.ok(['ko', 'draw'].includes(event.reason));
    assert.equal(event.ratingDelta, 0);
    assert.equal(event.ratingNote, 'town_mirror');
    const credit = event.townMirrorReward;
    assert.equal(credit.pearlsGranted, eligible ? 120 : 0);
    assert.equal(credit.dailyRewardedCount, eligible ? 1 : 0);
    assert.equal(credit.dailyRewardLimit, 3);
    assert.equal(credit.dailyCapReached, false);
    assert.equal(credit.targetAlreadyRewarded, false);
    assert.equal(rewards(env.db), eligible ? 1 : 0);
    assert.equal(env.db.getRawDb().prepare('SELECT count(*) n FROM pvp_ratings').get().n, 0);
    const login = await request('auth/login', { identifier: username, password });
    assert.equal(login.user.id, user.id);
    assert.deepEqual([asRows(env.db, 2), asRows(env.db, 3)], otherSaves);
    const after = asRows(env.db, user.id);
    assert.equal(after.length, before.length);
    assert.equal(login.slots.filter(Boolean).length, before.length);
    if (!eligible) {
      assert.equal(credit.updatedSlot, null);
      assert.deepEqual(after, before);
    }
    for (const [idx, row] of before.entries()) {
      const slot = row.slot_index;
      const expected = JSON.parse(row.payload_json);
      const paid = eligible && slot === 1;
      const version = row.version + (paid ? 1 : 0);
      const record = await read(slot);
      if (paid) {
        expected.pearls += 120;
        expected.updatedAt = record.updatedAt;
        assert.deepEqual(credit.updatedSlot, { slotIndex: slot, version, pearls: expected.pearls, stamps: expected.stamps });
      } else {
        assert.deepEqual(after[idx], row);
      }
      assert.equal(login.slots[slot].version, version);
      assert.equal(login.slots[slot].pearls, expected.pearls);
      assert.equal(record.version, version);
      assert.deepEqual(record.save, expected);
    }
  } finally {
    await inbox.return();
    ws.terminate();
  }
}

test('a completed spar pays the selected character exactly 120 pearls', t => play(t, () => true));

test('deleting the fighter never credits a surviving slot', t => play(t, async ({ remove }) => {
  await remove(1);
  return false;
}));

test('reusing a slot with the same name and timestamp does not inherit a battle', t =>
  play(t, async ({ remove, create, starting, put }) => {
    await remove(1);
    const replacement = await create(1);
    assert.equal(replacement.save.createdAt, starting.save.createdAt);
    assert.equal(replacement.save.quwanId, starting.save.quwanId);
    assert.notEqual(replacement.save.party[0].uid, starting.save.party[0].uid);
    assert.equal(replacement.version, starting.version + 1);
    assert.equal((await put(starting, 412)).error, 'SLOT_RETIRED');
    return false;
  }));

test('deleting every character preserves the reward quota', t => play(t, async ({ remove }) => {
  await remove(1);
  await remove(0);
  return false;
}));

test('concurrent saves and switching away and back keep the reward with the latest revision of the fighter', t =>
  play(t, async ({ starting, put, read, env }) => {
    const responses = await Promise.all([16, 27].map(playSeconds =>
      put({ ...starting, save: { ...starting.save, playSeconds } }, [200, 409])));
    assert.equal(responses.filter(r => r.ok).length, 1);
    const conflict = responses.find(r => r.error === 'VERSION_CONFLICT');
    assert.equal(conflict.serverVersion, starting.version + 1);
    env.tick(5);
    await put(await read(0));
    const current = await read(1);
    assert.equal(current.version, starting.version + 1);
    assert.equal(current.save.playSeconds, conflict.save.playSeconds);
    assert.ok([16, 27].includes(current.save.playSeconds));
    return true;
  }));

test('a fair spar cannot pay a replacement even after the replacement saves again', t =>
  play(t, async ({ remove, create, put }) => {
    await remove(1);
    const fresh = await create(1, { ...profile, playerName: '落叶' });
    await put(fresh);
    return false;
  }, 'fair_100'));

test('only the account and slot selected at entry can spend a daily reward', async t => {
  const { db, user } = await island(t);
  const alice = user(1);
  const bob = user(2);
  await alice.create(0);
  await alice.create(1);
  await bob.create(1);
  const before = [asRows(db, 1), asRows(db, 2)];
  const selected = db.getPvpSavedRoster(1, 1).selectedSlot;
  assert.deepEqual(selected, { userId: 1, slotIndex: 1, version: 1 });
  assert.equal(db.getPvpSavedRoster(1).selectedSlot, null);
  assert.equal(db.getPvpSavedRoster(1, 2).selectedSlot, null);
  const settle = challengerSlot => db.claimTownMirrorSparReward({
    challengerUserId: 1, targetUserId: 2, matchId: 'mirror-a', rewardDate: '2025-01-01', challengerSlot,
  });
  for (const invalid of [
    null, undefined, db.getPvpSavedRoster(2, 1).selectedSlot,
    { ...selected, slotIndex: 2 }, { ...selected, slotIndex: -1 }, { ...selected, slotIndex: null },
    ...[undefined, null, '1', 0, -1, 1.2, NaN, 2].map(version => ({ ...selected, version })),
  ]) {
    const denied = settle(invalid);
    assert.equal(denied.pearlsGranted, 0);
    assert.equal(denied.updatedSlot, null);
    assert.equal(denied.dailyRewardedCount, 0);
    assert.equal(rewards(db), 0);
    assert.deepEqual([asRows(db, 1), asRows(db, 2)], before);
  }
  assert.equal(settle(selected).pearlsGranted, 120);
  const paid = asRows(db, 1);
  for (const slot of [selected, db.getPvpSavedRoster(1, 0).selectedSlot]) {
    const duplicate = settle(slot);
    assert.equal(duplicate.pearlsGranted, 0);
    assert.equal(duplicate.targetAlreadyRewarded, true);
    assert.equal(duplicate.dailyRewardedCount, 1);
    assert.equal(duplicate.updatedSlot, null);
  }
  assert.deepEqual(asRows(db, 1), paid);
  assert.deepEqual(paid[0], before[0][0]);
  assert.deepEqual(asRows(db, 2), before[1]);
  assert.equal(rewards(db), 1);
});

test('failed writes roll back both the slot and the quota, then the same opponent can pay once', async t => {
  const { db, user } = await island(t);
  const actor = user(1);
  await actor.create(1);
  await user(2).create();
  const sql = db.getRawDb();
  const challengerSlot = db.getPvpSavedRoster(1, 1).selectedSlot;
  const settle = () => db.claimTownMirrorSparReward({
    challengerUserId: 1, targetUserId: 2, matchId: 'retry', rewardDate: '2025-01-01', challengerSlot,
  });
  const before = asRows(db, 1);
  for (const event of ['INSERT ON town_mirror_spar_rewards', 'UPDATE ON saves']) {
    sql.exec('CREATE TEMP TRIGGER refuse BEFORE ' + event + ' BEGIN SELECT RAISE(IGNORE); END');
    const result = settle();
    assert.equal(result.pearlsGranted, 0);
    assert.equal(result.dailyRewardedCount, 0);
    assert.equal(result.updatedSlot, null);
    sql.exec('DROP TRIGGER refuse');
    assert.equal(rewards(db), 0);
    assert.deepEqual(asRows(db, 1), before);
  }
  assert.equal(settle().pearlsGranted, 120);
  assert.equal(rewards(db), 1);
  assert.equal((await actor.read(1)).save.pearls, 2120);
});
