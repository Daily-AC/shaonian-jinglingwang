#!/usr/bin/env node
// Run after npm run build. This only starts a temporary loopback server.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAppServer } from '../dist-server/server/app.js';
import { refreshDailyIfNeeded, refreshSummonDay } from '../src/engine/save.ts';
import { V3_ROUTE_ENCOUNTER_POOLS } from '../dist-server/src/data/spritesV3Imported.js';

const dir = mkdtempSync(join(tmpdir(), 'island-discovery-'));
const app = createAppServer({ dbPath: join(dir, 'local.sqlite'), distDir: dir, assetArchiveDir: null, rateLimitMax: 250 });
const bronze = V3_ROUTE_ENCOUNTER_POOLS.manor_summon_lv1;
const target = 'dianmiemie';
const draft = { playerName: '小雨点', gender: 'F', starterId: 'youyalu' };
try {
  const { url } = await app.listen(0, '127.0.0.1');
  const registration = await fetch(url + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'qa_' + randomBytes(5).toString('hex'), password: randomBytes(12).toString('hex') }),
  });
  assert.equal(registration.status, 201);
  const { user } = await registration.json();
  const headers = {
    'Content-Type': 'application/json', 'X-Page-Account': String(user.id),
    Cookie: registration.headers.get('set-cookie').split(';')[0],
  };
  const req = async (method, path, status, data) => {
    const response = await fetch(url + '/api/' + path, { method, headers, body: JSON.stringify(data) });
    const json = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' expected ' + status + ', got ' + response.status + ' ' + (json.error ?? ''));
    return json;
  };
  const read = (slot = 0) => req('GET', 'save/' + slot, 200);
  const roll = (expectedVersion, args = {}, code = 200, slotIndex = 0) =>
    req('POST', 'actions/gacha/summon-roll', code, { slotIndex, expectedVersion, ...args });
  const contract = (expectedVersion, code = 200, slotIndex = 0) =>
    req('POST', 'actions/gacha/summon-catch', code, { slotIndex, expectedVersion, action: 'contract' });
  const create = (i) => req('POST', 'save/' + i + '/create', 201, draft);
  const first = await create(0);
  const other = await create(1);
  const regular = await roll(first.version);
  assert.equal(regular.result.mode, 'free');
  const used = r => r.quotaState.activities.summon_free.usedCount;
  assert.equal(used(regular), 1);
  // An already-paid offer survives real midnight, including a page reopened
  // after midnight. A completed or declined offer no longer occupies the circle.
  const previous = structuredClone(regular.save);
  previous.daily.dateKey = '2025-01-01';
  previous.v3.summonCircle.lastSummonDay = previous.daily.dateKey;
  const pending = previous.v3.summonCircle;
  assert.deepEqual(refreshDailyIfNeeded(previous).v3.summonCircle, pending);
  assert.deepEqual(refreshSummonDay(pending, '2025-01-02'), pending);
  for (const flag of ['claimed', 'abandoned']) {
    const finished = { ...pending, todayOffer: { ...pending.todayOffer, [flag]: true } };
    assert.equal(refreshSummonDay(finished, '2025-01-02').todayOffer, null);
  }
  assert.equal((await roll(regular.version, {}, 409)).error, 'OFFER_PENDING');
  assert.equal((await roll(regular.version, { tier: 'pearl' }, 409)).error, 'OFFER_PENDING');
  assert.deepEqual((await read()).save.v3.summonCircle.todayOffer, regular.result.offer);
  const taken = await contract(regular.version);
  assert.equal(used(taken), 1);
  const discovery = { action: 'discover', tier: 'free' };
  assert.equal((await roll(taken.version, discovery, 409)).error, 'DISCOVERY_LOCKED');
  const fixture = structuredClone(taken.save);
  fixture.v3.summonCircle.level = 12;
  fixture.caughtSpecies = [...new Set(['youyalu', ...bronze.filter(id => id !== target)])];
  fixture.seenSpecies = [...fixture.caughtSpecies, target];
  const before = await req('PUT', 'save/0', 200, { save: fixture, expectedVersion: taken.version });
  await roll(before.version, { action: 'discover', tier: 'pearl' }, 400);
  const [a, b] = await Promise.all([0, 1].map(() => fetch(url + '/api/actions/gacha/summon-roll', {
    method: 'POST', headers, body: JSON.stringify({ ...discovery, slotIndex: 0, expectedVersion: before.version }),
  })));
  assert.deepEqual([a.status,b.status].sort(), [200,409]);
  const next = await (a.ok ? a : b).json();
  assert.equal(next.result.offer.speciesId, target);
  assert.equal(used(next), 2);
  assert.equal(next.save.pearls, fixture.pearls);
  assert.deepEqual((await read()).save.v3.summonCircle.todayOffer, next.result.offer);
  const done = await contract(next.version);
  assert.equal(done.save.caughtSpecies.filter(x => x === target).length, 1);
  assert.equal(done.save.v3.summonCircle.totalContracted, taken.save.v3.summonCircle.totalContracted + 1);
  await contract(next.version, 409);
  assert.equal((await roll(done.version, discovery, 409)).error, 'DISCOVERY_COMPLETE');
  assert.deepEqual((await read()).save, done.save);
  assert.deepEqual((await read(1)).save, other.save);
  const normalAgain = await roll(done.version);
  assert.equal(used(normalAgain), 3);
  // Both choices draw from the same account quota, even on different slots.
  const extra = structuredClone(other.save);
  extra.v3.summonCircle.level = 2;
  const opened = await req('PUT', 'save/1', 200, { save: extra, expectedVersion: other.version });
  let version = opened.version;
  let left = normalAgain.quotaState.activities.summon_free.remaining;
  assert.ok(left > 0 && left <= 10);
  while (left > 0) {
    const r = await roll(version, discovery, 200, 1);
    assert.equal(r.quotaState.activities.summon_free.remaining, --left);
    assert.ok(bronze.includes(r.result.offer.speciesId));
    version = (await contract(r.version, 200, 1)).version;
  }
  assert.equal((await roll(version, discovery, 409, 1)).error, 'QUOTA_EXCEEDED');
  assert.equal((await read(1)).version, version);
  const paid = await roll(version, { tier: 'pearl' }, 200, 1);
  assert.equal(paid.save.pearls, extra.pearls - 1500);
  assert.equal(used(paid), used(normalAgain) + normalAgain.quotaState.activities.summon_free.remaining);
  assert.deepEqual((await read()).save, normalAgain.save);
  console.log('PASS: pending offer, cost, locked level, last missing species, concurrent draws, claim once, complete dex, regular draw, slot isolation.');
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
}
