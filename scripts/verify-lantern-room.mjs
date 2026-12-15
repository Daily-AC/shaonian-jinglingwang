#!/usr/bin/env node
/**
 * Local HTTP contract exercise for the two-player street lights.
 * npm run build && node --experimental-strip-types scripts/verify-lantern-room.mjs
 * Real registrations, isolated slots and seeded progression, not a new-player run.
 */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../dist-server/server/app.js';
import { lanternWatch, WATCH_LIMIT } from '../dist-server/shared/lanternGame.js';
import { fetchSaveSlot, requestLanternRoom } from '../src/engine/api.ts';
import { bindPageAccount } from '../src/engine/pageAccount.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'snjlw-room-'));
const endpoint = '/api/lantern/room';
const nativeFetch = globalThis.fetch;
let time = Date.now();
const app = createAppServer({
  dbPath: path.join(temp, 'test.sqlite'),
  assetArchiveDir: null,
  heartbeatIntervalMs: 0,
  now: () => time,
});
const { url } = await app.listen(Number(process.env.LANTERN_PORT ?? 45446), '127.0.0.1');
const sync = { action: 'sync' };
const checks = [];
const check = (name, ok) => {
  assert(ok, name);
  checks.push(name);
  console.log('PASS ', name);
};

async function signup() {
  const username = 'lamp' + randomBytes(5).toString('hex');
  const password = randomBytes(12).toString('hex');

  async function login(create = false) {
    const res = await nativeFetch(url + (create ? '/api/auth/register' : '/api/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(create ? { username, password } : { identifier: username, password }),
    });
    assert.equal(res.status, create ? 201 : 200);
    const { user } = await res.json();
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const send = (path, init = {}) =>
      nativeFetch(new URL(path, url), {
        ...init,
        headers: { ...init.headers, cookie },
      });
    const request = async (path, body, status = 200, extra = {}, method = body ? 'POST' : 'GET') => {
      const response = await send(path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Page-Account': String(user.id), ...extra },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      assert.equal(response.status, status, method + ' ' + path);
      const data = await response.json();
      if (status === 429) assert(Number(response.headers.get('retry-after')) > 0);
      return data;
    };
    return { request, send, login, userId: user.id };
  }
  return login(true);
}

async function trainer(account, slotIndex = 0, progress = 'captured') {
  const route = '/api/save/' + slotIndex;
  const created = await account.request(
    route + '/create',
    {
      playerName: '灯下旅人',
      starterId: 'huoxintu',
      gender: 'F',
    },
    201,
  );
  const { save, version } = created;
  const uid = save.party[0].uid;
  const play = async (command = sync, status = 200, headers = {}) => {
    const reply = await account.request(endpoint, { slotIndex, ...command }, status, {
      'X-Slot-Version': String(version),
      ...headers,
    });
    if (status === 200) {
      assert(reply.ok);
      if (reply.room) {
        const allowed = [
          'code',
          'gameId',
          'seed',
          'phase',
          'side',
          'members',
          'moves',
          'pending',
          'rematchReady',
          'peerLeft',
        ];
        assert(
          Object.keys(reply.room).every((k) => allowed.includes(k)),
          'Only public room fields',
        );
        for (const member of reply.room.members) {
          if (member)
            assert(
              Object.keys(member).every((k) => ['speciesId', 'displaySpeciesId', 'isShiny'].includes(k)),
              'No player data in room snapshot',
            );
        }
      }
      return reply.room;
    }
    return reply.error;
  };
  const create = () => ({ action: 'create', uid, requestId: randomUUID() });
  const join = (code) => ({ action: 'join', uid, requestId: randomUUID(), code });
  const read = () => account.request(route);
  const write = (save, expectedVersion) =>
    account.request(route, { save, expectedVersion }, 200, {}, 'PUT');
  const fingerprint = async () =>
    createHash('sha256')
      .update(JSON.stringify(await read()))
      .digest('hex');
  const remove = async () => {
    const { slots } = await account.request('/api/saves');
    await account.request(route, null, 200, { 'If-Match': slots[slotIndex].deleteTag }, 'DELETE');
  };
  if (progress === 'captured') {
    check('untrained characters cannot create', (await play(create(), 403)) === 'LANTERN_LOCKED');
    save.stats.wildCaught = 1;
    save.party[0].speciesId = 'huobaotu';
    save.party[0].displaySpeciesId = 'huoxintu';
    save.party[0].crownGrade = 5;
    save.party[0].isShiny = false;
  } else {
    save.badges = ['badge_victory'];
  }
  save.party[0].nickname = '不公开';
  // This ordinary save also advances the version beyond the selected one.
  await write(save, version);
  return { play, create, join, read, write, fingerprint, remove };
}

const choose = (game, lamp) => ({ action: 'choose', gameId: game.gameId, turn: game.moves.length, lamp });
const leave = (game) => ({ action: 'leave', gameId: game.gameId });
const rematch = (game) => ({ action: 'rematch', gameId: game.gameId });

try {
  const first = await signup();
  const second = await signup();
  const outsider = await signup();
  const a = await trainer(first);
  const b = await trainer(second, 1, 'badge');
  const c = await trainer(outsider, 0, 'badge');
  const alt = await trainer(first, 2, 'badge');
  const unauthed = await nativeFetch(url + endpoint, { method: 'POST', body: JSON.stringify(sync) });
  check('room endpoint requires authentication', unauthed.status === 401);
  await unauthed.body.cancel();
  const unbound = await first.send(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Slot-Version': '1' },
    body: JSON.stringify({ action: 'sync', slotIndex: 0 }),
  });
  check('page identity is required even with a live session', unbound.status === 412);
  await unbound.body.cancel();
  check(
    'switched account rejected',
    (await a.play(sync, 401, { 'X-Page-Account': String(second.userId) })) === 'SESSION_REPLACED',
  );
  check(
    'missing selected version rejected',
    (await first.request(endpoint, { action: 'sync', slotIndex: 0 }, 412)).error === 'SLOT_RETIRED',
  );
  check(
    'future version rejected',
    (await a.play(sync, 412, { 'X-Slot-Version': '9999' })) === 'SLOT_RETIRED',
  );
  check(
    'cannot submit a companion from another account',
    (await a.play({ ...a.create(), uid: b.create().uid }, 400)) === 'INVALID_MEMBER',
  );
  check(
    'slot cannot silently fall back to a different trainer',
    (await a.play({ ...sync, slotIndex: 1 }, 412)) === 'SLOT_RETIRED',
  );
  const original = await Promise.all([a.fingerprint(), b.fingerprint()]);
  const entry = a.create();
  const host = await a.play({ ...entry, speciesId: 'untrusted', phase: 'won' });
  check(
    'server issues a safe public member and six-digit code',
    host.phase === 'waiting' &&
      host.side === 0 &&
      /^[1-9]\d{5}$/.test(host.code) &&
      Number.isSafeInteger(host.seed) &&
      host.seed > 0 &&
      host.members[1] === null &&
      host.members[0].speciesId === 'huobaotu' &&
      host.members[0].displaySpeciesId === 'huoxintu' &&
      host.members[0].isShiny,
  );
  assert.deepEqual(await a.play(entry), host);
  check(
    'own duplicate create returns the existing room',
    (await a.play(a.create())).gameId === host.gameId,
  );
  check(
    'one account cannot occupy both seats',
    (await a.play(a.join(host.code), 409)) === 'ALREADY_SEATED',
  );
  check(
    'different role cannot see or enter the existing room',
    (await alt.play()) === null && (await alt.play(alt.join(host.code), 409)) === 'LANTERN_OTHER_ROLE',
  );
  check('actions rejected while waiting', (await a.play(choose(host, 0), 409)) === 'LANTERN_CHANGED');
  const ticket = b.join(host.code);
  const guest = await b.play(ticket);
  check(
    'second trained account joins',
    guest.side === 1 &&
      guest.phase === 'playing' &&
      guest.members[1].speciesId === 'huoxintu' &&
      guest.gameId === host.gameId,
  );
  assert.deepEqual(await b.play(ticket), guest);
  check(
    'full rooms reveal no members to outsiders',
    (await c.play(c.join(host.code), 404)) === 'LANTERN_UNAVAILABLE' && (await c.play()) === null,
  );
  check(
    'third party cannot play with only a game id',
    (await c.play(choose(host, 1), 409)) === 'LANTERN_CHANGED',
  );
  check('invalid lamp rejected', (await a.play(choose(host, 3), 400)) === 'INVALID_LANTERN_ACTION');

  // Also exercise the browser request wrapper with the real temporary account.
  bindPageAccount(first.userId);
  globalThis.fetch = first.send;
  await fetchSaveSlot(0);
  const browserReply = await requestLanternRoom(0, sync);
  check('page account and slot headers round trip', browserReply.room?.gameId === host.gameId);
  bindPageAccount(null);
  await assert.rejects(requestLanternRoom(0, sync));
  globalThis.fetch = nativeFetch;
  let game = await a.play();
  for (let i = 0; i < 3; i++) {
    const wind = lanternWatch(game.seed, game.moves).wind;
    const move = choose(game, wind);
    const other = choose(game, (wind + 1) % 3);
    const pending = await a.play(move);
    assert.deepEqual(await a.play(move), pending);
    assert.equal(await a.play(other, 409), 'LANTERN_CHANGED');
    const resumed = await b.play();
    assert.deepEqual(resumed.pending, [wind, null]);
    assert.equal(resumed.moves.length, i);
    game = await b.play(other);
    assert.equal(game.moves.length, i + 1);
    assert.deepEqual(game.pending, [null, null]);
    assert.deepEqual(await b.play(other), game);
    assert.deepEqual((await a.play(move)).moves, game.moves);
  }
  check(
    'both players see the same win after three paired confirmations',
    game.phase === 'won' && (await a.play()).phase === 'won',
  );
  const ready = await a.play(rematch(game));
  assert.deepEqual(ready.rematchReady, [true, false]);
  assert.deepEqual(await a.play(rematch(game)), ready);
  const restart = await b.play(rematch(game));
  check(
    'restart requires two votes, replaces the game id and clears moves',
    restart.gameId !== game.gameId &&
      restart.code === game.code &&
      !restart.moves.length &&
      restart.phase === 'playing',
  );
  assert.deepEqual(await b.play(rematch(game)), restart);
  check(
    'stale choose or leave cannot alter the next game',
    (await a.play(choose(game, 0), 409)) === 'LANTERN_CHANGED' &&
      (await b.play(leave(game), 409)) === 'LANTERN_CHANGED',
  );
  game = restart;
  for (let i = 0; i < WATCH_LIMIT; i++) {
    await Promise.all([a.play(choose(game, 0)), b.play(choose(game, 0))]);
    game = await a.play();
    assert.equal(game.moves.length, i + 1);
  }
  check('simultaneous turns resolve once, including a five-turn loss', game.phase === 'lost');
  assert.deepEqual(await Promise.all([a.fingerprint(), b.fingerprint()]), original);
  check(
    'leave is idempotent and the other participant sees the departure',
    (await a.play(leave(game))) === null &&
      (await a.play(leave(game))) === null &&
      (await b.play()).peerLeft === true &&
      (await b.play()).phase === 'lost' &&
      (await a.play(entry)) === null,
  );
  await b.play(leave(game));

  time += 61_000;
  const secondHost = await a.play(a.create());
  await b.play(b.join(secondHost.code));
  await a.remove();
  const newSlot = await trainer(first, 0, 'badge');
  check(
    'a recreated character never inherits a pending room or stale action',
    (await a.play(choose(secondHost, 1), 412)) === 'SLOT_RETIRED' &&
      (await newSlot.play()) === null &&
      (await b.play()).phase === 'left',
  );
  const replacement = await newSlot.play(newSlot.create());
  await b.play(b.join(replacement.code));
  const freshAccount = await first.login();
  check(
    'replaced session leaves the partner and never takes over',
    (await newSlot.play(sync, 401)) === 'SESSION_REPLACED' &&
      (await b.play()).phase === 'left' &&
      (
        await freshAccount.request(endpoint, { action: 'sync', slotIndex: 0 }, 200, {
          'X-Slot-Version': String((await freshAccount.request('/api/save/0')).version),
        })
      ).room === null,
  );

  const waiting = await b.play(b.create());
  time += 9 * 60_000;
  assert.equal((await b.play()).gameId, waiting.gameId);
  time += 61_000;
  check(
    'polling does not extend idle rooms',
    (await b.play()) === null && (await c.play(c.join(waiting.code), 404)) === 'LANTERN_UNAVAILABLE',
  );
  for (let i = 0; i < 11; i++) await c.play(c.join('000000'), 400);
  check(
    'entry limit leaves normal sync available',
    (await c.play(c.join('000000'), 429)) === 'RATE_LIMITED' && (await c.play()) === null,
  );

  // The second player closes at the exact instant the board lights up.
  // The first must still recover the celebration even if it missed that poll.
  time += 61_000;
  const nextRoom = await b.play(b.create());
  let final = await c.play(c.join(nextRoom.code));
  for (let n = 0; n < 3; n++) {
    const wind = lanternWatch(final.seed, final.moves).wind;
    await b.play(choose(final, wind));
    final = await c.play(choose(final, (wind + 1) % 3));
  }
  assert.equal(final.phase, 'won');
  await c.play(leave(final));
  const lastPhoto = await b.play();
  check(
    'last confirmation survives a partner leaving before the next poll',
    lastPhoto.phase === 'won' && lastPhoto.peerLeft === true && lastPhoto.moves.length === 3,
  );
  const frame = '/api/actions/festival/photo';
  const earlier = await b.read();
  const otherView = await c.fingerprint();
  const hang = {
    action: 'hang',
    street: 0,
    slotIndex: 1,
    expectedVersion: earlier.version,
    gameId: final.gameId,
    pair: [{ speciesId: 'untrusted' }],
  };
  check(
    'stale winner cannot pin someone else’s victory',
    (await second.request(frame, { ...hang, gameId: nextRoom.gameId + '-old' }, 409)).error ===
      'PHOTO_EXPIRED',
  );
  const guestSlot = await c.read();
  check(
    'someone who left the room cannot attach a new photo',
    (await outsider.request(frame, { ...hang, slotIndex: 0, expectedVersion: guestSlot.version }, 409))
      .error === 'PHOTO_EXPIRED',
  );
  const pinned = await second.request(frame, hang);
  const actualPhoto = JSON.parse((await b.read()).save.flags.windchimeFestival).photo;
  assert.deepEqual(actualPhoto, { street: 0, pair: lastPhoto.members });
  assert.ok(!JSON.stringify(actualPhoto).includes(final.gameId));
  assert.ok(!JSON.stringify(actualPhoto).includes(lastPhoto.code));
  assert.deepEqual(pinned.save.party, earlier.save.party);
  check(
    'pin uses the server portraits only and leaves the partner’s save alone',
    (await c.fingerprint()) === otherView,
  );
  await second.request(frame, hang, 409);
  // An older page may save ordinary movement with an old or absent album.
  const legacy = { ...pinned.save, flags: { ...pinned.save.flags } };
  delete legacy.flags.windchimeFestival;
  const moved = await b.write(legacy, pinned.version);
  assert.deepEqual(JSON.parse((await b.read()).save.flags.windchimeFestival).photo, actualPhoto);
  const removed = await second.request(frame, {
    action: 'remove',
    slotIndex: 1,
    expectedVersion: moved.version,
  });
  check(
    'taking down a picture never removes companions',
    !JSON.parse(removed.save.flags.windchimeFestival).photo &&
      removed.save.party.length === pinned.save.party.length,
  );
  check(
    'a departed partner cannot be voted into a new game',
    (await b.play(rematch(final), 409)) === 'LANTERN_CHANGED',
  );
  await b.play(leave(final));
  const nextHost = await c.play(c.create());
  const active = await b.play(b.join(nextHost.code));
  check('remaining player can leave the photo and enter a new room', active.phase === 'playing');
  await c.play(leave(active));
  check('partner leaving mid-round ends play', (await b.play()).phase === 'left');
  await b.play(leave(active));
  console.log(
    'PASS  ' +
      checks.length +
      ' groups. All ordinary rounds preserved both saves; only an explicit pin changed the wall.',
  );
} finally {
  globalThis.fetch = nativeFetch;
  bindPageAccount(null);
  await app.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
