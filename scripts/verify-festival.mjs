#!/usr/bin/env node
// Run after npm run build. FESTIVAL_PREVIOUS may point to a trusted old build
// to exercise upgrade with its own HTTP-created party instead of a static JSON.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAppServer } from '../dist-server/server/app.js';
import {
  festivalProgress,
  phrase,
  replyTo,
  FESTIVAL_FLAG,
  scoreSong,
  isFestivalPlay,
} from '../dist-server/shared/festival.js';
import { lanternWatch } from '../dist-server/shared/lanternGame.js';
import { createSpriteInstance } from '../dist-server/src/engine/core.js';

const dir = mkdtempSync(join(tmpdir(), 'island-festival-'));
let app;
let url;
async function start(create) {
  app = create({
    dbPath: join(dir, 'test.sqlite'),
    distDir: dir,
    assetArchiveDir: null,
    rateLimitMax: 250,
  });
  ({ url } = await app.listen(0, '127.0.0.1'));
}
const identity = () => ({
  username: 'isle_' + randomBytes(4).toString('hex'),
  password: randomBytes(16).toString('hex'),
});
const draft = { playerName: '小雨点', gender: 'F', starterId: 'huoxintu' };
async function login(data, register = false) {
  const path = register ? 'register' : 'login';
  const response = await fetch(url + '/api/auth/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(register ? data : { identifier: data.username, password: data.password }),
  });
  assert.ok(response.ok, path);
  const { user } = await response.json();
  const headers = {
    Cookie: response.headers.get('set-cookie').split(';')[0],
    'X-Page-Account': String(user.id),
    'Content-Type': 'application/json',
  };
  return async (path, method = 'GET', data, status = 200, more = {}) => {
    const r = await fetch(url + '/api/' + path, {
      method,
      body: JSON.stringify(data),
      headers: { ...headers, ...more },
    });
    const out = await r.json();
    assert.equal(r.status, status, method + ' ' + path + ' ' + r.status + ' ' + (out.error ?? ''));
    return out;
  };
}

function song(uid, street = 0, variation = 0) {
  return {
    kind: 'song',
    petUid: uid,
    street,
    variation,
    rounds: [0, 1, 2].map((n) => replyTo(street, phrase(street, n, variation))),
  };
}
function watch(uid, variation = 13) {
  const turns = [];
  for (let i = 0; i < 3; i++) {
    const { wind } = lanternWatch(variation, turns);
    turns.push([(wind + 1) % 3, wind]);
  }
  return { kind: 'watch', petUid: uid, variation, turns };
}
try {
  for (let seed = 0; seed < 10000; seed++) {
    for (const street of [0, 1, 2]) {
      const play = song('test', street, seed);
      assert.ok(isFestivalPlay(play));
      assert.equal(scoreSong(play), 3);
      assert.ok(play.rounds.every((r) => r.every((n, i) => n !== r[i - 1])));
      play.rounds[0].unshift((play.rounds[0][0] + 1) % 3);
      assert.equal(scoreSong(play), 2);
      play.rounds[2].pop();
      assert.equal(scoreSong(play), 0);
    }
    assert.equal(lanternWatch(seed, watch('test', seed).turns).stars, 3);
    assert.equal(lanternWatch(seed, Array(5).fill([0, 0])).outcome, 'lost');
  }
  console.log('PASS: all 10,000 scores for each street, wrong notes, perfect watches and failed watches');
  const legacy = process.env.FESTIVAL_PREVIOUS;
  const factory = legacy
    ? (await import(pathToFileURL(resolve(legacy, 'dist-server/server/app.js')).href)).createAppServer
    : createAppServer;
  await start(factory);
  const account = identity();
  const previous = await login(account, true);
  const base = await previous('save/0/create', 'POST', draft, 201);
  const alt = await previous('save/1/create', 'POST', draft, 201);
  const blank = await previous('save/2/create', 'POST', draft, 201);
  const offered = await previous('actions/gacha/summon-roll', 'POST', {
    slotIndex: 0,
    expectedVersion: base.version,
  });
  const taken = await previous('actions/gacha/summon-catch', 'POST', {
    slotIndex: 0,
    expectedVersion: offered.version,
    action: 'contract',
  });
  const initial = await previous('save/0');
  assert.equal(initial.save.party.length, 2);
  assert.equal(initial.save.stats.wildCaught, 1);
  assert.equal(initial.version, taken.version);
  await app.close();
  await start(createAppServer);
  const client = await login(account);
  assert.deepEqual((await client('save/0')).save, initial.save);
  assert.deepEqual((await client('save/1')).save, alt.save);
  assert.deepEqual((await client('save/2')).save, blank.save);
  const post = (version, play, status = 200, slotIndex = 0) =>
    client('actions/festival/play', 'POST', { slotIndex, expectedVersion: version, play }, status);
  const uid = initial.save.party[0].uid;
  const first = song(uid);
  const v = initial.version;
  await post(undefined, first, 400);
  const attempt = { slotIndex: 0, expectedVersion: v, play: first };
  await client('actions/festival/play', 'POST', attempt, 401, { 'X-Page-Account': '0' });
  for (const play of [
    { ...first, street: 5 },
    { ...first, variation: -1 },
    { ...first, rounds: [] },
    { ...first, rounds: [[9], [1], [2]] },
    { ...first, rounds: [[0], [1], [2]] },
  ]) {
    await post(v, play, 400);
  }
  await post(alt.version, song(alt.save.party[0].uid), 409, 1);
  await post(v, song(alt.save.party[0].uid), 409);
  await post(v, song(uid, 1), 409);
  await post(v, watch(uid), 409);
  assert.equal((await client('save/0')).version, v);
  const one = await post(v, first);
  const already = initial.save.party.some((p) => ['dianmiemie', 'jingdianlingyang'].includes(p.speciesId));
  assert.equal(one.result.first, true);
  assert.equal(one.result.joined, already ? undefined : 'party');
  assert.deepEqual(one.save.party.slice(0, 2), initial.save.party);
  assert.equal(one.save.party.length, already ? 2 : 3);
  assert.equal(one.save.stats.wildCaught, 1);
  assert.equal(one.save.pearls, initial.save.pearls);
  assert.deepEqual(festivalProgress(one.save).songs, [3, 0, 0]);
  await post(v, first, 409);
  const replay = await post(one.version, first);
  assert.equal(replay.result.first, false);
  assert.equal(replay.result.joined, undefined);
  assert.deepEqual(replay.save.party, one.save.party);
  const stale = structuredClone(replay.save);
  delete stale.flags[FESTIVAL_FLAG];
  const saved = await client('save/0', 'PUT', { expectedVersion: replay.version, save: stale });
  assert.deepEqual(festivalProgress((await client('save/0')).save).songs, [3, 0, 0]);
  const forged = structuredClone(replay.save);
  forged.flags[FESTIVAL_FLAG] = '{"songs":[3,3,3],"watch":3,"companions":[]}';
  const forgedRes = await client('save/0', 'PUT', { expectedVersion: saved.version, save: forged });
  assert.deepEqual(festivalProgress((await client('save/0')).save).songs, [3, 0, 0]);
  const worse = song(uid);
  worse.rounds[0].unshift(1, 1);
  const retry = await post(forgedRes.version, worse);
  assert.equal(retry.result.stars, 1);
  assert.equal(retry.result.best, 3);
  const second = await post(retry.version, song(uid, 1, 365));
  const third = await post(second.version, song(one.save.party[1].uid, 2, 9999));
  const bad = watch(uid);
  bad.turns[0][1] = (bad.turns[0][1] + 1) % 3;
  await post(third.version, bad, 400);
  const victory = await post(third.version, watch(uid));
  assert.deepEqual(festivalProgress(victory.save).songs, [3, 3, 3]);
  assert.equal(festivalProgress(victory.save).watch, 3);
  assert.equal(festivalProgress(victory.save).companions.length, 2);
  assert.deepEqual((await client('save/1')).save, alt.save);
  console.log(
    'PASS: old server slots, re-login, locked streets, stale role, incomplete and invalid submissions, best score, one grant and replay',
  );
  for (const [index, slot, petId] of [
    [1, alt, 'mianmianqiu'],
    [2, blank, 'jingdianlingyang'],
  ]) {
    const full = structuredClone(slot.save);
    full.stats.wildCaught = 5;
    for (let i = 1; i < 6; i++) full.party.push(createSpriteInstance(i === 1 ? petId : 'bobo', 10));
    const put = await client('save/' + index, 'PUT', { expectedVersion: slot.version, save: full });
    const persisted = (await client('save/' + index)).save;
    assert.deepEqual(persisted.party, JSON.parse(JSON.stringify(full.party)));
    const complete = await post(put.version, song(full.party[5].uid), 200, index);
    assert.deepEqual(complete.save.party, persisted.party);
    assert.equal(complete.result.joined, index === 1 ? 'storage' : undefined);
    assert.equal(complete.save.storage.length, index === 1 ? 1 : 0);
  }
  const rejoin = await login(account);
  await post(victory.version, first, 401);
  assert.deepEqual((await rejoin('save/0')).save, victory.save);
  const { slots } = await rejoin('saves');
  await rejoin('save/0', 'DELETE', undefined, 200, { 'If-Match': slots[0].deleteTag });
  const replacement = await rejoin('save/0/create', 'POST', draft, 201);
  await rejoin(
    'actions/festival/play',
    'POST',
    { expectedVersion: victory.version, slotIndex: 0, play: first },
    412,
  );
  assert.deepEqual((await rejoin('save/0')).save, replacement.save);
  assert.equal(replacement.save.flags[FESTIVAL_FLAG], undefined);
  console.log(
    'PASS: six-member party, storage, existing evolution, account change, retired role and new role',
  );
} finally {
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
}
