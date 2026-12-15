import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDemoMemorySave } from '../../../src/engine/save.ts';
import { calcStats } from '../../../src/engine/core.ts';
import { COSTUMES_BY_ID } from '../../../src/data/world.ts';
import { globals } from './globals.mjs';
import { configuredModule, moduleUrl } from './load-router.mjs';

const preview = (lock = '0', fixture = false) => configuredModule(
  moduleUrl('../../../src/utils/reviewSandbox.ts'), { VITE_PROD_LOCKDOWN: lock },
  fixture ? { '../engine/save.ts': './partial-party.mjs' } : undefined,
);

test('the review node is disabled outside loopback, when locked down or when the URL is unavailable', async t => {
  const r = await preview();
  assert.equal(r.isLocalReviewHost(), false);
  assert.equal(r.readReviewNodeParam(), null);
  const location = { hostname: '127.0.0.1', search: '?reviewNode=%20party%3A1%20' };
  globals(t, { window: { location } });
  const locked = await preview('1');
  for (const host of ['127.0.0.1', 'localhost']) {
    location.hostname = host;
    assert.equal(locked.isLocalReviewHost(), false);
    assert.equal(locked.readReviewNodeParam(), null);
    assert.equal(r.isLocalReviewHost(), true);
    assert.equal(r.readReviewNodeParam(), 'party:1');
  }
  for (const host of ['game.invalid', 'localhost.example.invalid', '127.0.0.2', '']) {
    location.hostname = host;
    assert.equal(r.isLocalReviewHost(), false);
    assert.equal(r.readReviewNodeParam(), null);
  }
  location.hostname = 'localhost';
  location.search = '?node=party';
  assert.equal(r.readReviewNodeParam(), null);
  location.search = '?reviewNode=';
  assert.equal(r.readReviewNodeParam(), null);
  Object.defineProperty(location, 'search', { get() { throw Error('No URL available'); } });
  assert.equal(r.readReviewNodeParam(), null);
});

test('review demo starts from a fresh offline role, with the second companion visibly injured', async () => {
  const r = await preview();
  assert.deepEqual(r.createReviewDemoAuthUser(), {
    id: 999901, quwanId: '33377160', username: 'review_knight', displayName: '龙脉之骑士',
  });
  const demo = r.createReviewDemoSave();
  assert.equal(demo.slotIndex, 1);
  assert.equal(demo.isDemoMemory, true);
  assert.equal(demo.flags.tutorialStep, 7);
  assert.equal(demo.flags.xiaowuWarmupDone, true);
  assert.equal(demo.flags.skipGuides, true);
  const max = calcStats(demo.party[1], COSTUMES_BY_ID[demo.equippedCostumeId].bonus).hp;
  assert.equal(demo.party[1].hp, Math.round(max * 0.48));
  const unmodified = createDemoMemorySave(1);
  assert.equal(unmodified.party[1].hp, max);
  assert.notEqual(unmodified.party[1].uid, demo.party[1].uid);
  for (const [index, pet] of demo.party.entries()) {
    if (index !== 1) assert.equal(pet.hp, unmodified.party[index].hp);
  }
});

test('review slots show distinct records without mutating a caller’s party or exposing storage', async () => {
  const r = await preview();
  const demo = r.createReviewDemoSave();
  demo.party[0].displaySpeciesId = 'huoxintu';
  demo.party[1].nickname = '雪糕';
  demo.party.push(demo.storage[0]);
  const before = structuredClone(demo);
  const slots = r.createReviewDemoSlots(demo);
  assert.deepEqual(demo, before);
  assert.equal(slots.length, 3);
  assert.equal(slots[2], null);
  const [first, second] = slots;
  assert.deepEqual(first, {
    slotIndex: 0, version: 1, playerName: '青叶芽芽', gender: 'F', serverName: '0001 源深镇',
    mapId: 'home', starterId: 'youyalu', pearls: 18600, badgeCount: 1,
    equippedCostumeId: 'cute_duck', followUid: first.followUid, updatedAt: first.updatedAt,
    partyPreview: [
      { uid: first.partyPreview[0].uid, speciesId: 'huobaotu', displaySpeciesId: 'huobaotu', nickname: undefined, level: 24, isShiny: true },
      { uid: first.partyPreview[1].uid, speciesId: 'kelebing', displaySpeciesId: 'kelebing', nickname: undefined, level: 24, isShiny: true },
      { uid: first.partyPreview[2].uid, speciesId: 'mandouxiongmao', displaySpeciesId: 'mandouxiongmao', nickname: undefined, level: 24, isShiny: false },
    ],
  });
  assert.equal(new Set([first.followUid, ...first.partyPreview.map(p => p.uid)]).size, 4);
  assert.ok(first.followUid && !demo.party.some(p => p.uid === first.followUid));
  assert.ok(Number.isFinite(Date.parse(first.updatedAt)));
  assert.deepEqual(second, {
    slotIndex: 1, version: demo.version, playerName: demo.playerName, serverName: demo.serverName,
    mapId: demo.mapId, starterId: demo.starterId, pearls: demo.pearls, badgeCount: demo.badges.length,
    updatedAt: demo.updatedAt, gender: demo.gender, equippedCostumeId: demo.equippedCostumeId,
    followUid: demo.followUid,
    partyPreview: before.party.slice(0, 6).map(p => ({
      uid: p.uid, speciesId: p.speciesId, displaySpeciesId: p.displaySpeciesId ?? p.speciesId,
      nickname: p.nickname, level: p.level, isShiny: p.isShiny,
    })),
  });
  demo.party[1].nickname = 'late rename';
  assert.equal(second.partyPreview[1].nickname, '雪糕');
});

test('a reduced demo party still permits review when an example save has no second member', async () => {
  const r = await preview('0', true);
  const demo = r.createReviewDemoSave();
  assert.equal(demo.party.length, 1);
  assert.equal(demo.party[0].hp, createDemoMemorySave(1).party[0].hp);
  assert.equal(demo.flags.skipGuides, true);
  const [alt, active] = r.createReviewDemoSlots(demo);
  assert.equal(alt.followUid, undefined);
  assert.equal(active.partyPreview.length, 1);
  assert.equal(alt.partyPreview.length, 1);
  assert.equal(alt.partyPreview[0].level, 7);
});
