import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { album, idOf, localFestival, score, songPath } from './fixture.mjs';

test('only an active companion on an unlocked street can settle a complete performance', async (t) => {
  const { user, db } = await localFestival(t);
  const a = user();
  const starter = await a.create();
  assert.deepEqual(await a.play(starter, score(idOf(starter)), 409), {
    error: 'FESTIVAL_LOCKED', message: '先去 11 号公路收服一只伙伴，再一起来逛灯会吧。',
  });
  assert.deepEqual((await a.read()).save, starter.save);
  const role = await a.unlock(1);
  const uid = idOf(role);
  const wrongPartner = { error: 'PARTNER_CHANGED', message: '这位伙伴不在随身队伍里了，重新选一位吧。' };
  const locked = { error: 'STREET_LOCKED', message: '先点亮前面的街道吧。' };
  const watch = { kind: 'watch', petUid: uid, variation: 0, turns: [[1, 0], [2, 1], [0, 2]] };
  assert.deepEqual(await a.play(role, score(idOf(starter)), 409), wrongPartner);
  assert.deepEqual(await a.play(role, score(uid, 1), 409), locked);
  assert.deepEqual(await a.play(role, score(uid, 2), 409), locked);
  assert.deepEqual(await a.play(role, watch, 409), locked);
  assert.deepEqual(await a.play(role, { ...score(uid), rounds: [[0], [1], [2]] }, 400), {
    error: 'INCOMPLETE_FESTIVAL', message: '灯火还没连起来，再试一次吧。',
  });
  assert.deepEqual(await a.read(1), role);
  db.getRawDb().exec(
    "UPDATE saves SET payload_json=json_set(payload_json,'$.party[0].speciesId','toString') WHERE slot_index=1",
  );
  assert.deepEqual(await a.play(role, score(uid), 409), wrongPartner);
  assert.equal((await a.read(1)).version, role.version);
});

test('two submissions with the same version grant one friend, atomically, across restart and role reuse', async (t) => {
  const f = await localFestival(t, true);
  const a = f.user();
  const b = f.user(2);
  const other = await b.unlock();
  const role = await a.unlock();
  const uid = idOf(role);

  // Fail the final database write, after the reward has been computed.
  f.db.getRawDb().exec(
    "CREATE TEMP TRIGGER stop_write BEFORE UPDATE ON saves BEGIN SELECT RAISE(ABORT, 'local write fault'); END",
  );
  assert.equal((await a.play(role, score(uid), 500)).error, 'INTERNAL_ERROR');
  assert.deepEqual(await a.read(), role);
  f.db.getRawDb().exec('DROP TRIGGER stop_write');

  const body = { play: score(uid), slotIndex: 0, expectedVersion: role.version };
  const replies = await Promise.all([
    a.request(songPath, body, [200, 409]), a.request(songPath, body, [200, 409]),
  ]);
  const win = replies.find((reply) => reply.ok);
  const duplicate = replies.find((reply) => reply.error);
  assert.ok(win && duplicate);
  assert.equal(win.version, role.version + 1);
  assert.equal(win.slotIndex, 0);
  assert.deepEqual(win.result, { first: true, newPortrait: true, best: 3, stars: 3, joined: 'party' });
  assert.deepEqual(duplicate, {
    error: 'VERSION_CONFLICT', serverVersion: win.version, updatedAt: win.updatedAt, save: win.save,
  });
  assert.deepEqual(album(win), { songs: [3, 0, 0], watch: 0, companions: ['huoxintu'] });
  const guest = win.save.party[1];
  assert.deepEqual(win.save.party.slice(0, 1), role.save.party);
  assert.equal(win.save.party.length, 2);
  assert.equal(guest.speciesId, 'dianmiemie');
  assert.equal(guest.level, 8);
  assert.equal(guest.crownGrade, 3);
  assert.equal(guest.caughtMap, '春雷市 · 风铃街');
  assert.equal(guest.caughtDate, '2025-01-01');
  assert.deepEqual(win.save.caughtSpecies, [...role.save.caughtSpecies, 'dianmiemie']);
  assert.deepEqual(win.save.seenSpecies, [...role.save.seenSpecies, 'dianmiemie']);
  for (const field of ['pearls', 'stamps', 'stamina', 'stats', 'items', 'storage', 'completedQuests']) {
    assert.deepEqual(win.save[field], role.save[field], field);
  }
  assert.deepEqual(await b.read(), other);
  await f.restart();
  assert.deepEqual((await a.read()).save, win.save);
  const replay = await a.play(win);
  assert.deepEqual(replay.result, { first: false, newPortrait: false, stars: 3, best: 3 });
  assert.deepEqual(replay.save.party, win.save.party);
  assert.deepEqual(album(replay), album(win));
  const { slots } = await a.request('saves');
  await a.request('save/0', undefined, 200, { method: 'DELETE', headers: { 'If-Match': slots[0].deleteTag } });
  const replacement = await a.create();
  assert.equal((await a.play(replay, score(uid), 412)).error, 'SLOT_RETIRED');
  assert.equal((await a.room(replay, { action: 'sync' }, 412)).error, 'SLOT_RETIRED');
  assert.deepEqual((await a.read()).save, replacement.save);
  assert.equal(replacement.save.flags.windchimeFestival, undefined);
});

test('an older client cannot forge progress, erase a grant or re-arm a reward', async (t) => {
  const { user } = await localFestival(t);
  const a = user();
  const fresh = await a.unlock(2);
  const local = structuredClone(fresh.save);
  local.flags.windchimeFestival = JSON.stringify({ songs: [3, 3, 3], watch: 3, companions: ['fake'] });
  local.flags.storySideQuest = true;
  await a.put(fresh, local);
  const genuine = await a.read(2);
  assert.equal(genuine.save.flags.storySideQuest, true);
  assert.equal(genuine.save.flags.windchimeFestival, undefined);

  const awarded = await a.play(genuine);
  const edited = structuredClone(awarded.save);
  // Release the guest from this fixture. A later replay still must not grant another.
  edited.party.pop();
  delete edited.flags.windchimeFestival;
  edited.flags.storySideQuest = false;
  await a.put(awarded, edited);
  const saved = await a.read(2);
  assert.equal(saved.save.flags.storySideQuest, false);
  assert.deepEqual(album(saved), album(awarded));
  const replay = await a.play(saved);
  assert.equal(replay.result.first, false);
  assert.equal(replay.result.joined, undefined);
  assert.equal(replay.save.party.length, 1);
  assert.equal(replay.save.storage.length, 0);
  assert.deepEqual(replay.save.caughtSpecies, awarded.save.caughtSpecies);

  // A stray street field from the song screen must not turn practice into a first visit.
  const uid = idOf(replay);
  const practice = await a.play(replay, {
    kind: 'watch', variation: 0, petUid: uid, street: 0, turns: [[1, 0], [2, 1], [0, 2]],
  });
  assert.deepEqual(practice.result, { best: 3, stars: 3, first: true, newPortrait: false });
  assert.deepEqual(practice.save.party, replay.save.party);
  const second = await a.play(practice, score(uid, 1));
  assert.deepEqual(second.result, { best: 3, stars: 3, first: true, newPortrait: false });
  assert.deepEqual(second.save.party, replay.save.party);
  assert.deepEqual(album(second).songs, [3, 3, 0]);
});

test('an older payload with no flags stays unchanged while forged albums are stripped', async (t) => {
  const { db, user } = await localFestival(t);
  const a = user();
  const fresh = await a.create();
  const old = structuredClone(fresh.save);
  delete old.flags;
  const first = db.upsertSaveSlot(1, 0, old, fresh.version);
  assert.equal(first.ok, true);
  assert.deepEqual(db.getSaveSlot(1, 0).save, old);
  const forged = { ...old, flags: { windchimeFestival: 'fake-first-grant', visited: true } };
  const second = db.upsertSaveSlot(1, 0, forged, first.version);
  assert.equal(second.ok, true);
  assert.deepEqual(db.getSaveSlot(1, 0).save.flags, { visited: true });
  assert.equal(forged.flags.windchimeFestival, 'fake-first-grant');
});

test('the album remembers personal bests and unique companions for songs and practice', async (t) => {
  const { user } = await localFestival(t);
  const a = user();
  const initial = await a.unlock();
  const lead = idOf(initial);
  const easy = score(lead);
  easy.rounds[0].unshift(1, 2);
  const one = await a.play(initial, easy);
  assert.deepEqual(one.result, { best: 1, stars: 1, first: true, newPortrait: true, joined: 'party' });
  const practice = (turns) => ({ kind: 'watch', petUid: one.save.party[1].uid, variation: 0, turns });
  assert.equal((await a.play(one, practice([[0, 0]]), 400)).error, 'INCOMPLETE_FESTIVAL');
  const improved = await a.play(one);
  assert.deepEqual(improved.result, { best: 3, stars: 3, first: false, newPortrait: false });
  const weaker = await a.play(improved, easy);
  assert.deepEqual(weaker.result, { best: 3, stars: 1, first: false, newPortrait: false });
  const sheep = one.save.party[1].uid;
  const bridge = await a.play(weaker, score(sheep, 1));
  assert.deepEqual(bridge.result, { best: 3, stars: 3, first: true, newPortrait: true });
  const summit = await a.play(bridge, score(lead, 2));
  assert.deepEqual(summit.result, { best: 3, stars: 3, first: true, newPortrait: false });
  const slow = practice([[0, 0], [2, 1], [0, 2], [1, 0]]);
  const first = await a.play(summit, slow);
  assert.deepEqual(first.result, { best: 2, stars: 2, first: true, newPortrait: false });
  const better = await a.play(first, practice([[1, 0], [2, 1], [0, 2]]));
  const last = await a.play(better, slow);
  assert.deepEqual(last.result, { best: 3, stars: 2, first: false, newPortrait: false });
  assert.deepEqual(album(await a.read()), { songs: [3, 3, 3], watch: 3, companions: ['huoxintu', 'dianmiemie'] });
  assert.deepEqual(last.save.party, one.save.party);
});

test('a full roster sends the guest to storage, existing sheep and evolutions stay untouched', async (t) => {
  const { user } = await localFestival(t);
  for (const [index, already, location] of [
    [1, null, null], [2, 'dianmiemie', 'party'], [3, 'jingdianlingyang', 'storage'],
  ]) {
    const a = user(index);
    const role = await a.create();
    const save = role.save;
    save.badges = ['badge_victory'];
    if (already) save[location].push(createSpriteInstance(already, 31));
    else while (save.party.length < 6) save.party.push(createSpriteInstance('bobo', 8));
    await a.put(role);
    const before = await a.read();
    const next = await a.play(before);
    assert.equal(next.result.joined, already ? undefined : 'storage');
    assert.equal(next.result.first, true);
    assert.equal(next.save.stats.wildCaught, 0);
    assert.deepEqual(next.save.party, before.save.party);
    if (already) assert.deepEqual(next.save.storage, before.save.storage);
    else {
      assert.equal(next.save.storage.length, 1);
      assert.equal(next.save.storage[0].speciesId, 'dianmiemie');
    }
  }
});

test('ordinary contracts still count as catches', async (t) => {
  const { user } = await localFestival(t);
  const a = user();
  const first = await a.create();
  const offer = await a.request('actions/gacha/summon-roll', { slotIndex: 0, expectedVersion: first.version });
  const caught = await a.request('actions/gacha/summon-catch', {
    slotIndex: 0, expectedVersion: offer.version, action: 'contract',
  });
  assert.equal(caught.save.stats.wildCaught, first.save.stats.wildCaught + 1);
  assert.equal(caught.save.party.length, 2);
});
