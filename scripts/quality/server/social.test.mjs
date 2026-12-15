import assert from 'node:assert/strict';
import { test } from 'node:test';
import { island } from './island.mjs';

const invite = 'friends/request';
const respond = 'friends/respond';
const duel = 'friends/duel-invite';
const unknown = '70008888';
const empty = { ok: true, friends: [], incoming: [], outgoing: [] };
const remove = { method: 'DELETE' };
const profile = (name) => ({ playerName: name, gender: 'F', starterId: 'huoxintu' });

async function pair(t) {
  const f = await island(t);
  const a = f.user(1);
  const b = f.user(2);
  const self = await a.create(0, profile('夏日'));
  const peer = await b.create(0, profile('星河'));
  return { f, a, b, self, peer, alice: self.save.quwanId, bob: peer.save.quwanId };
}

// Legacy saves can contain old/missing fields. Seed only the serialized payload
// in this empty test database so the app can read them through the live routes.
function legacy(f, userId, save, slot = 0) {
  const update = f.db.getRawDb().prepare('UPDATE saves SET payload_json = ? WHERE user_id = ? AND slot_index = ?');
  assert.equal(update.run(JSON.stringify(save), userId, slot).changes, 1);
}

test('friend requests handle rejection, reciprocal acceptance, stale actions and removal atomically', async (t) => {
  const { f, a, b, alice, bob } = await pair(t);
  const card = async (viewer, target) => (await viewer.request('trainer/' + target)).card;
  assert.deepEqual(await a.request('friends'), empty);
  assert.equal((await card(a, alice)).friendshipStatus, 'self');
  assert.equal((await card(a, bob)).friendshipStatus, 'none');
  assert.equal((await a.request(invite, { quwanId: bob })).status, 'pending');
  assert.equal((await card(a, bob)).friendshipStatus, 'pending_out');
  assert.equal((await card(b, alice)).friendshipStatus, 'pending_in');
  const [sent] = (await a.request('friends')).outgoing;
  const [received] = (await b.request('friends')).incoming;
  assert.equal(sent.nickname, '星河');
  assert.equal(received.nickname, '夏日');
  assert.equal(sent.quwanId, bob);
  assert.equal(received.quwanId, alice);
  assert.equal((await a.request(invite, { quwanId: bob }, 409)).error, 'REQUEST_ALREADY_SENT');
  assert.equal((await a.request(respond, { quwanId: bob, accept: true }, 404)).error, 'REQUEST_NOT_FOUND');
  assert.deepEqual(await b.request(respond, { quwanId: alice, accept: false }), { ok: true, status: 'declined' });
  assert.deepEqual(await a.request('friends'), empty);
  assert.deepEqual(await b.request('friends'), empty);
  await b.request(invite, { quwanId: alice });
  assert.deepEqual(await a.request(invite, { quwanId: bob }), { ok: true, status: 'accepted' });
  assert.equal((await a.request(invite, { quwanId: bob }, 409)).error, 'ALREADY_FRIENDS');
  assert.equal((await a.request(respond, { quwanId: bob, accept: true }, 404)).error, 'REQUEST_NOT_FOUND');
  assert.equal((await card(b, alice)).friendshipStatus, 'friends');
  assert.deepEqual(f.db.getAcceptedFriendIds(1), new Set([2]));
  assert.deepEqual(f.db.getAcceptedFriendIds(2), new Set([1]));
  const [friend] = (await a.request('friends')).friends;
  assert.equal(friend.nickname, '星河');
  assert.equal(friend.online, false);
  assert.equal(friend.currentMapId, null);
  assert.equal(friend.serverName, '0001 源深镇');
  assert.deepEqual(await b.request('friends/' + alice, undefined, 200, remove), { ok: true });
  assert.deepEqual(await a.request('friends'), empty);
  assert.equal(f.db.removeFriend(1, bob).removed, false);
  await a.request(invite, { quwanId: bob });
  assert.deepEqual(await b.request(respond, { quwanId: alice, accept: true }), { ok: true, status: 'accepted' });
  assert.deepEqual(await b.request(duel, { quwanId: alice, roomCode: ' abc_12- ' }), { ok: true, delivered: false });
  const state = await a.request('channels/stats');
  assert.equal(state.totalOnline, 0);
  assert.ok(state.channels.length > 0);
  assert.ok(state.channels.every((item) => item.friendOnlineCount === 0 && item.onlineCount === 0 &&
    item.fullName === item.code + ' ' + item.name));
  assert.deepEqual(await b.request('channels/stats', undefined, 200, f.guest), state);
});

test('trainer, friend, duel and visit endpoints reject missing auth, unknown IDs and invalid actions', async (t) => {
  const { f, a, bob, alice } = await pair(t);
  for (const [path, data, options] of [['trainer/' + bob], ['friends'], [invite, {}], [respond, {}], [duel, {}],
    ['friends/' + bob, undefined, remove], ['visit/' + bob], ['visit/' + bob + '/bless', {}]]) {
    assert.equal((await a.request(path, data, 401, { ...f.guest, ...options })).error, 'UNAUTHORIZED');
  }
  for (const raw of ['%zz', 'short']) {
    for (const [path, data, options] of [['trainer/' + raw], ['visit/' + raw], ['visit/' + raw + '/bless', {}],
      ['friends/' + raw, undefined, remove]]) {
      assert.equal((await a.request(path, data, 400, options)).error, 'INVALID_QUWAN_ID');
    }
  }
  for (const quwanId of [false, '123']) {
    for (const path of [invite, respond, duel]) {
      assert.equal((await a.request(path, { quwanId, accept: true }, 400)).error, 'INVALID_QUWAN_ID');
    }
  }
  for (const [path, data, options] of [['trainer/' + unknown], [invite, { quwanId: unknown }],
    [duel, { quwanId: unknown, roomCode: 'abc' }], ['friends/' + unknown, undefined, remove],
    ['visit/' + unknown], ['visit/' + unknown + '/bless', { action: 'like_home' }]]) {
    assert.equal((await a.request(path, data, 404, options)).error, 'TRAINER_NOT_FOUND');
  }
  assert.equal((await a.request(invite, { quwanId: alice }, 400)).error, 'CANNOT_ADD_SELF');
  assert.equal((await a.request(respond, { quwanId: bob }, 400)).error, 'INVALID_ACCEPT');
  assert.equal((await a.request(respond, { quwanId: unknown, accept: true }, 404)).error, 'REQUEST_NOT_FOUND');
  assert.equal((await a.request(duel, { quwanId: alice, roomCode: 'abc' }, 400)).error, 'CANNOT_INVITE_SELF');
  for (const roomCode of [0, 'aa', 'a'.repeat(25), 'bad.']) {
    assert.equal((await a.request(duel, { quwanId: bob, roomCode }, 400)).error, 'INVALID_ROOM_CODE');
  }
  const water = { action: 'water_farm' };
  assert.equal((await a.request('visit/' + alice + '/bless', water, 400)).error, 'CANNOT_BLESS_SELF');
  assert.equal((await a.request('visit/' + bob + '/bless', {}, 400)).error, 'INVALID_BLESS_ACTION');
  assert.equal((await a.request('visit/' + bob + '/bless', { ...water, slotIndex: 3 }, 400)).error, 'INVALID_SLOT');
  assert.equal(f.db.blessFriendHome('bad', 1, alice, 0, 'like_home', '2025-01-01').error, 'INVALID_QUWAN_ID');
  assert.equal(f.db.getFriendVisitSnapshot(unknown, 1, '2025-01-01', () => ({})), null);
  assert.deepEqual(await a.request('friends'), empty);
});

test('the fiftieth friend is allowed, overflow is rejected for both parties and a failed acceptance keeps the request', async (t) => {
  const { f, alice, bob } = await pair(t);
  const db = f.db;
  const first = db.requestFriend(1, bob);
  assert.equal(first.status, 'pending');
  f.user(53);
  assert.equal(db.requestFriend(53, alice).status, 'pending');
  for (let i = 3; i <= 52; i++) {
    f.user(i);
    f.tick(1);
    assert.equal(db.requestFriend(i, alice).status, 'pending');
    assert.equal(db.respondFriendRequest(1, String(70000000 + i), true).status, 'accepted');
  }
  assert.equal(db.getAcceptedFriendIds(1).size, 50);
  const missing = db.getVerifiedWsProfile(3);
  assert.equal(missing, null);
  f.user(54);
  for (const result of [db.requestFriend(1, '70000054'), db.requestFriend(1, '70000053'), db.requestFriend(2, alice),
    db.respondFriendRequest(1, '70000053', true), db.respondFriendRequest(2, alice, true)]) {
    assert.equal(result.status, 409);
    assert.equal(result.error, 'FRIEND_LIMIT_REACHED');
  }
  const list = db.listFriends(1, (id) => id === 3 ? { online: true, mapId: 'route11', serverName: 'Test' } : { online: false });
  assert.equal(list.friends.length, 50);
  assert.equal(list.friends[0].quwanId, '70000003');
  assert.equal(list.friends[0].serverName, 'Test');
  assert.equal(list.friends[0].currentMapId, 'route11');
  assert.equal(list.friends[1].quwanId, '70000052');
  assert.equal(list.friends.at(-1).quwanId, '70000004');
  assert.equal(list.incoming.length, 1);
  assert.equal(list.outgoing.length, 1);
  assert.equal(db.removeFriend(1, '70000004').removed, true);
  assert.equal(db.respondFriendRequest(2, alice, true).status, 'accepted');
  assert.equal(db.listFriends(1, () => ({ online: false })).friends[0].quwanId, bob);
  assert.equal(db.getAcceptedFriendIds(1).size, 50);
});

test('daily home visits use Shanghai midnight, credit only the visitor and never consume a second reward on a retry', async (t) => {
  const { f, a, b, self, peer, bob, alice } = await pair(t);
  const alt = await a.create(1, profile('青萤'));
  const route = 'visit/' + bob;
  const visit = async () => (await a.request(route)).visit;
  const bless = (action, slotIndex, status = 200, version) =>
    a.request(route + '/bless', { action, slotIndex }, status, { version });
  const fresh = await visit();
  assert.equal(fresh.host.nickname, '星河');
  assert.deepEqual(fresh.visitorLogs, []);
  assert.equal(fresh.alreadyBlessedToday, false);
  assert.equal(fresh.blessRewardPearls, 300);
  assert.equal((await bless('like_home', 1, 412, 2)).error, 'SLOT_RETIRED');
  const water = await bless('water_farm', 1, 200, alt.version);
  assert.equal(water.newlyBlessed, true);
  assert.equal(water.rewardPearls, 300);
  assert.deepEqual(water.updatedSlot, { slotIndex: 1, version: alt.version + 1, pearls: alt.save.pearls + 300, stamps: alt.save.stamps });
  assert.deepEqual(water.log, { id: 1, visitorQuwanId: alice, visitorNickname: '青萤', action: 'water_farm',
    visitDate: '2025-01-01', createdAt: '2024-12-31T16:00:00.000Z' });
  assert.deepEqual({ ok: true, ...await a.read(0) }, self);
  const paid = await a.read(1);
  assert.equal(paid.save.pearls, alt.save.pearls + 300);
  assert.equal((await visit()).alreadyBlessedToday, true);
  f.tick(86400000 - 1);
  assert.deepEqual(await bless('like_home', 0), { ok: true, newlyBlessed: false, rewardPearls: 0, log: water.log, updatedSlot: null });
  assert.deepEqual(await a.read(1), paid);
  assert.deepEqual({ ok: true, ...await a.read(0) }, self);
  f.tick(1);
  assert.equal((await visit()).alreadyBlessedToday, false);
  const like = await bless('like_home', 0);
  assert.equal(like.log.visitDate, '2025-01-02');
  assert.equal(like.updatedSlot.pearls, self.save.pearls + 300);
  assert.equal((await bless('water_farm', null)).rewardPearls, 0);
  assert.deepEqual((await visit()).visitorLogs, [like.log, water.log]);
  assert.deepEqual({ ok: true, ...await b.read() }, peer);
  f.tick(86400000);
  const auto = await bless('like_home');
  assert.equal(auto.updatedSlot.slotIndex, 0);
  assert.equal(auto.updatedSlot.pearls, self.save.pearls + 600);
  assert.equal((await a.read(0)).version, self.version + 2);
});

test('farm previews prefer the server clock and never expose a private save to guests', async (t) => {
  const { f, a, b, peer, bob } = await pair(t);
  const farms = [{ plotId: 0, cropId: 'berry_exp', readyAt: 0 }, { plotId: 1, cropId: 'shiny_herb', readyAt: 0 },
    { plotId: 2, cropId: 'pearl_melon', readyAt: 9999999999999 }, { plotId: 3, cropId: ' ' }];
  legacy(f, 2, { ...peer.save, v3: { farmPlots: farms } });
  await b.request('timers/start', { slotIndex: 0, kind: 'farm_plot', refKey: 'plot_0', meta: { cropId: 'berry_exp' } });
  const read = () => a.request('visit/' + bob).then((r) => r.visit);
  const snapshot = await read();
  assert.deepEqual(snapshot.farmPlots, Array.from({ length: 9 }, (_, plotId) =>
    ({ plotId, cropId: plotId < 3 ? farms[plotId].cropId : null, mature: plotId === 1 })));
  for (const field of ['party', 'storage', 'inventory', 'flags', 'pearls', 'stamps', 'userId']) {
    assert.equal(field in snapshot.host, false);
  }
  f.tick(15000);
  assert.equal((await read()).farmPlots[0].mature, true);
  assert.deepEqual((await read()).visitorLogs, []);
});

test('trainer cards present legacy saves safely and show live presence without leaking the account', async (t) => {
  const { f, a, bob } = await pair(t);
  const read = async () => (await a.request('trainer/' + bob)).card;
  const db = f.db;
  f.user(3);
  const blank = db.getTrainerPublicCard('70000003', null, () => ({ online: true, serverName: 'Blue', mapId: 'route11' })).card;
  assert.equal(blank.nickname, 'Test');
  assert.equal(blank.serverName, 'Blue');
  assert.equal(blank.currentMapId, 'route11');
  assert.equal(blank.followerSpeciesId, null);
  assert.equal(blank.friendshipStatus, 'none');
  assert.equal(blank.totalPower, 0);
  assert.deepEqual(blank.partyPreview, []);
  assert.equal(db.getUserDisplayNickname(3, '  Name  '), 'Name');
  legacy(f, 2, { party: [null, 9] });
  assert.equal((await read()).totalPower, 0);
  legacy(f, 2, {});
  assert.equal((await read()).totalPower, 0);
  assert.equal(db.getVerifiedWsProfile(2).avatar.followerSpeciesId, null);
  const members = [{ uid: 'lead', speciesId: 'huoxintu', nickname: '  云 ', level: 110, crownGrade: 9,
    nature: '平常', gender: 'F', charms: [], displaySpeciesId: 'youyalu', isShiny: true },
  { level: -5, crownGrade: -1, speciesId: 'missing' }, { level: 'bad' }, {}, {}, {}, { level: 7 }];
  legacy(f, 2, { playerName: '夏', party: members, storage: [{ level: 9 }, null], followUid: 'lead',
    caughtSpecies: ['one', '', false, 'one', 'two'], badges: ['a', 'b'],
    stats: { towerBestFloor: 'bad' }, flags: { dreamTowerBest: 'bad' }, v3: { dreamTowerBest: 'bad' } });
  const card = await read();
  assert.equal(card.partyPreview.length, 6);
  assert.deepEqual(card.partyPreview[0], { speciesId: 'huoxintu', nickname: '云', level: 100, crownGrade: 5, isShiny: true });
  assert.deepEqual(card.partyPreview[1], { speciesId: 'missing', nickname: '精灵', level: 1, crownGrade: 1, isShiny: false });
  assert.equal(card.partyPreview[2].crownGrade, 3);
  assert.equal(card.partyPreview[2].speciesId, 'youyalu');
  assert.equal(card.followerSpeciesId, 'youyalu');
  assert.equal(card.followerShiny, true);
  assert.equal(card.highestLevel, 100);
  assert.equal(card.badgeCount, 2);
  assert.equal(card.caughtCount, 2);
  assert.equal(card.dreamTowerFloor, 0);
  assert.equal(db.getVerifiedWsProfile(2).avatar.followerSpeciesId, 'youyalu');
});

test('leaderboards select one best role per account, use stable ties and refresh at 20 seconds', async (t) => {
  const { f, a, b, self, peer } = await pair(t);
  const third = f.user(3);
  const fourth = f.user(4);
  await third.create();
  await a.create(1);
  await a.create(2);
  await fourth.create();
  legacy(f, 1, { ...self.save, playerName: 'One', badges: [], honor: 12, caughtSpecies: ['a', 'b'] });
  legacy(f, 1, { ...self.save, playerName: 'Two', badges: ['a'], honor: 12, caughtSpecies: ['a', 'a'],
    stats: { towerBestFloor: 5 }, flags: { dreamTowerBest: 7 }, v3: { dreamTowerBest: 6 } }, 1);
  legacy(f, 1, { ...self.save, playerName: 'Three', badges: ['a'], honor: 12, caughtSpecies: ['a'],
    party: [{ ...self.save.party[0], level: 99 }] }, 2);
  legacy(f, 2, { ...peer.save, playerName: 'B', badges: [], honor: 10, v3: { honorVip: { points: 2, level: 3 } } });
  legacy(f, 3, { ...peer.save, playerName: 'C', badges: [], honor: 12 });
  f.db.getRawDb().exec("UPDATE saves SET payload_json='{' WHERE user_id=4");
  const path = 'leaderboards?kind=honor';
  const board = await b.request(path);
  assert.deepEqual(board.entries.map((r) => [r.nickname, r.rank, r.score]), [['Three', 1, 12], ['B', 2, 12], ['C', 3, 12]]);
  assert.deepEqual(board.myRank, board.entries[1]);
  assert.equal(board.myRank.honorLevel, 3);
  assert.equal((await fourth.request(path)).myRank, null);
  assert.equal((await fourth.request(path, undefined, 200, f.guest)).myRank, null);
  assert.equal((await third.request(path + '&limit=1')).myRank.rank, 3);
  assert.equal((await a.request(path + '&limit=1')).entries.length, 1);
  assert.equal((await a.request('leaderboards?kind=missing', undefined, 400)).error, 'INVALID_LEADERBOARD_KIND');
  const power = await a.request('leaderboards');
  assert.equal(power.kind, 'power');
  assert.equal(power.myRank.score, power.myRank.totalPower);
  assert.equal(power.myRank.nickname, 'Three');
  const caught = await a.request('leaderboards?kind=pokedex');
  assert.equal(caught.myRank.nickname, 'One');
  assert.equal(caught.myRank.score, 2);
  const tower = await a.request('leaderboards?kind=tower');
  assert.equal(tower.myRank.nickname, 'Two');
  assert.equal(tower.myRank.score, 7);
  legacy(f, 3, { ...peer.save, playerName: 'C', honor: 50 });
  f.tick(19999);
  assert.deepEqual(await b.request(path), board);
  f.tick(1);
  assert.equal((await b.request(path)).entries[0].score, 50);
  const recent = f.db.getGlobalLeaderboards('honor', 1, 1, (id) => id === 1);
  assert.equal(recent.entries.length, 1);
  assert.equal(recent.entries[0].online, false);
  assert.equal(recent.myRank.online, true);
  assert.equal(recent.myRank.rank, 2);
  assert.equal(f.db.getGlobalLeaderboards('honor').myRank, null);
  assert.equal(f.db.getGlobalLeaderboards('honor', NaN, 4).myRank, null);
});

test('rejected friend and visit writes roll back cleanly and keep the action available for retry', async (t) => {
  const { f, a, bob, alice } = await pair(t);
  const db = f.db;
  const sql = db.getRawDb();
  sql.exec("CREATE TEMP TRIGGER deny_new BEFORE INSERT ON friendships BEGIN SELECT RAISE(ABORT,'unavailable'); END");
  assert.throws(() => db.requestFriend(1, bob), /unavailable/);
  sql.exec('DROP TRIGGER deny_new');
  assert.equal(db.requestFriend(1, bob).status, 'pending');
  sql.exec("CREATE TEMP TRIGGER deny_accept BEFORE UPDATE ON friendships BEGIN SELECT RAISE(ABORT,'unavailable'); END");
  assert.throws(() => db.respondFriendRequest(2, alice, true), /unavailable/);
  sql.exec('DROP TRIGGER deny_accept');
  assert.equal(db.getFriendshipStatus(1, 2), 'pending_out');
  assert.equal(db.respondFriendRequest(2, alice, true).status, 'accepted');
  const before = await a.read(0);
  const water = () => db.blessFriendHome(bob, 1, alice, 0, 'water_farm', '2025-01-01', before.version);
  sql.exec("CREATE TEMP TRIGGER deny_credit BEFORE UPDATE ON saves BEGIN SELECT RAISE(ABORT,'unavailable'); END");
  assert.throws(water, /unavailable/);
  sql.exec('DROP TRIGGER deny_credit');
  assert.deepEqual(await a.read(0), before);
  assert.equal((await a.request('visit/' + bob)).visit.visitorLogs.length, 0);
  assert.equal(water().rewardPearls, 300);
  assert.equal(water().rewardPearls, 0);
});
