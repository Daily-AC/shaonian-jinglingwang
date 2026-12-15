import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanternWatch } from '../../../shared/lanternGame.ts';
import { album, idOf, localFestival } from './fixture.mjs';

test('hanging a photo needs a live victory, an unlocked background and an explicit action per trainer', async (t) => {
  const f = await localFestival(t, true);
  const a = f.user();
  const b = f.user(2);
  const stranger = f.user(3);
  const original = await a.unlock(1);
  const alternate = await a.unlock(2);
  const guest = await b.unlock(0, { playerName: '小月', gender: 'M', starterId: 'youyalu' });
  const bystander = await stranger.unlock();
  const { room } = await a.room(original, { action: 'create', uid: idOf(original), requestId: 'photo-host-001' });
  const entry = { action: 'join', uid: idOf(guest), requestId: 'photo-join-001', code: room.code };
  const hang = { action: 'hang', street: 0, gameId: room.gameId, pair: [{ speciesId: 'fake' }] };
  let board = (await b.room(guest, entry)).room;
  assert.equal((await a.frame(original, hang, 409)).error, 'PHOTO_EXPIRED');

  for (let turn = 0; turn < 3; turn++) {
    const { wind } = lanternWatch(board.seed, board.moves);
    const choice = { action: 'choose', gameId: room.gameId, turn, lamp: wind };
    assert.deepEqual((await a.room(original, choice)).room.pending, [wind, null]);
    board = (await b.room(guest, { ...choice, lamp: (wind + 1) % 3 })).room;
  }
  assert.equal(board.phase, 'won');
  assert.equal((await a.frame(alternate, hang, 409)).error, 'PHOTO_EXPIRED');
  assert.equal((await stranger.frame(bystander, hang, 409)).error, 'PHOTO_EXPIRED');
  assert.deepEqual(await a.frame(original, { ...hang, street: 1 }, 409), {
    error: 'STREET_LOCKED', message: '先点亮前面的街道吧。',
  });
  assert.deepEqual(await a.read(1), original);
  assert.deepEqual(await a.read(2), alternate);
  await b.room(guest, { action: 'leave', gameId: room.gameId });
  assert.equal((await b.frame(guest, hang, 409)).error, 'PHOTO_EXPIRED');
  const first = await a.frame(original, hang);
  assert.deepEqual(first.result, { hung: true });
  const photo = {
    street: 0,
    pair: [
      { speciesId: 'huoxintu', isShiny: false },
      { speciesId: 'youyalu', isShiny: false },
    ],
  };
  assert.deepEqual(album(first), { songs: [0, 0, 0], watch: 0, companions: [], photo });
  assert.equal((await a.frame(original, hang, 409)).error, 'VERSION_CONFLICT');
  assert.deepEqual(await b.read(), guest);
  assert.deepEqual(await stranger.read(), bystander);
  const won = await a.play(first);
  assert.equal(won.result.joined, 'party');
  assert.deepEqual(album(won).photo, photo);
  const second = await a.frame(won, { ...hang, street: 1 });
  assert.deepEqual(album(second).photo, { ...photo, street: 1 });

  await f.restart();
  assert.deepEqual((await a.read(1)).save, second.save);
  assert.equal((await a.frame(second, hang, 409)).error, 'PHOTO_EXPIRED');
  const latest = await a.frame(second, { action: 'remove' });
  assert.deepEqual(latest.result, { hung: false });
  assert.deepEqual(album(latest), { songs: [3, 0, 0], watch: 0, companions: ['huoxintu'] });
  assert.deepEqual(latest.save.party, won.save.party);
  assert.deepEqual((await a.read(1)).save, latest.save);
});
