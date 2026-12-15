import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createAppServer } from '../../../server/app.ts';
import { SaveSyncManager } from '../../../src/engine/saveSync.ts';
import { createFreshSave, getRealTodayKey } from '../../../src/engine/save.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { MAPS } from '../../../src/data/world.ts';
import { pet } from '../engine/fixtures.mjs';
import {
  getV2BillBlessingStages,
  probeV2CloudSession,
  refreshV2CloudSlots,
  loadV2CloudSlot,
  createV2CloudStarterSlot,
  buildLiveWildBattlePreset,
  alignPartyUpdate,
  applyV2BattleResultToSave,
} from '../../../src/v2/runtime/v2CloudBridge.ts';

const fresh = () => createFreshSave(1, '云端测试', 'F', '测试岛', 'youyalu', '00000005');
const normal = { isStoryBattle: false, isOverrideTeam: false };
const borrowed = { ...normal, isOverrideTeam: true };
const story = { ...normal, isStoryBattle: true };
const reward = (save, patch = {}) => ({
  outcome: 'win',
  consumedItems: { potion_small: 1 },
  earnedPearls: 123,
  earnedStamps: 4,
  earnedItems: [{ itemId: 'donut_small', count: 3 }],
  updatedParty: structuredClone(save.party),
  ...patch,
});

test('guest creation does not touch cloud slots and an offline session probe resolves quietly', async (t) => {
  const transport = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('disconnected');
  });
  const syncMgr = new SaveSyncManager();
  const role = await createV2CloudStarterSlot({
    slotIndex: 2,
    playerName: '样例伙伴',
    gender: 'F',
    serverName: '测试岛',
    starterId: 'boboxiong',
    authenticated: false,
    syncMgr,
  });
  assert.equal(role.slotIndex, 2);
  assert.equal(role.playerName, '样例伙伴');
  assert.equal(role.gender, 'F');
  assert.equal(role.serverName, '测试岛');
  assert.equal(role.party[0].speciesId, 'boboxiong');
  assert.deepEqual(syncMgr.getSnapshot().versions, {});
  assert.equal(transport.mock.callCount(), 0);
  assert.equal(await probeV2CloudSession(), null);
  assert.equal(transport.mock.callCount(), 1);
});

test('authenticated V2 starter creation, a battle and subsequent read use the real SQLite save and versioned HTTP routes', async (t) => {
  const server = createAppServer({ dbPath: ':memory:', host: '127.0.0.1', port: 0 });
  const network = globalThis.fetch.bind(globalThis);
  const syncMgr = new SaveSyncManager();
  try {
    const { url } = await server.listen(0, '127.0.0.1');
    assert.equal(new URL(url).hostname, '127.0.0.1');
    const account = await network(url + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'hero_' + randomBytes(5).toString('hex'),
        password: randomBytes(14).toString('hex'),
      }),
    });
    assert.equal(account.status, 201);
    const id = (await account.json()).user.id;
    bindPageAccount(id);
    const cookie = account.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (path, init) => {
      assert.ok(path.startsWith('/api/'));
      calls.push([init.method, path]);
      return network(url + path, { ...init, headers: { ...init.headers, cookie } });
    });
    assert.equal((await probeV2CloudSession()).authenticated, true);
    assert.deepEqual(await refreshV2CloudSlots(syncMgr), [null, null, null]);
    const role = await createV2CloudStarterSlot({
      slotIndex: 1,
      playerName: '小流星',
      gender: 'M',
      serverName: '测试岛',
      starterId: 'huoxintu',
      authenticated: true,
      syncMgr,
    });
    assert.equal(role.party[0].speciesId, 'huoxintu');
    assert.deepEqual(syncMgr.getSnapshot().versions, { 1: 1 });
    assert.equal(await syncMgr.flushIfDirty(role), true);
    const mutation = applyV2BattleResultToSave(role, reward(role, { consumedItems: {} }), normal);
    assert.equal(await syncMgr.flushSaveNow(mutation.nextSave), true);
    syncMgr.reset();
    const slots = await refreshV2CloudSlots(syncMgr);
    assert.equal(slots[1].version, 2);
    assert.deepEqual(syncMgr.getSnapshot().versions, { 1: 2 });
    const reread = await loadV2CloudSlot(1, syncMgr);
    assert.equal(reread.pearls, role.pearls + 123);
    assert.equal(reread.stamps, role.stamps + 4);
    assert.equal(reread.v3.evPool, role.v3.evPool + 20);
    assert.equal(reread.party[0].uid, role.party[0].uid);
    assert.equal(await syncMgr.flushIfDirty(reread), true);
    assert.equal(await syncMgr.flushSaveNow({ ...reread, pearls: reread.pearls + 2 }), true);
    assert.equal(server.db.getSaveSlot(id, 1).version, 3);
    assert.deepEqual(calls, [
      ['GET', '/api/auth/me'],
      ['GET', '/api/saves'],
      ['POST', '/api/save/1/create'],
      ['PUT', '/api/save/1'],
      ['GET', '/api/saves'],
      ['GET', '/api/save/1'],
      ['PUT', '/api/save/1'],
    ]);
  } finally {
    syncMgr.reset();
    bindPageAccount(null);
    await server.close();
  }
});

test('today’s blessing, arena terrain, bag order and shiny identity reach the wild encounter without mutating a party', () => {
  const save = fresh();
  assert.equal(getV2BillBlessingStages(save), 0);
  save.v3.billBlessingDay = '2000-01-01';
  assert.equal(getV2BillBlessingStages(save), 0);
  save.v3.billBlessingDay = getRealTodayKey();
  for (const [vip, stages] of [
    [0, 1],
    [1, 2],
    [2, 3],
    [7, 3],
  ]) {
    save.v3.honorVip.level = vip;
    assert.equal(getV2BillBlessingStages(save), stages);
  }
  assert.equal(getV2BillBlessingStages({ ...save, v3: { ...save.v3, honorVip: undefined } }), 1);
  save.items = {
    potion_small: 2.4,
    ball_great: 2,
    pp_elixir: 0,
    ball_master: 1,
    ball_normal: 3.8,
    potion_mid: -1,
    status_cure: 7,
    donut_small: 18,
  };
  const before = structuredClone(save);
  const encounter = { speciesId: 'bobo', name: '波波', level: 18, isShiny: true };
  const live = buildLiveWildBattlePreset(save, 'route11', encounter);
  assert.deepEqual(
    [live.id, live.label, live.title, live.subtitle],
    ['v2_wild_route11_bobo_18', '野外遭遇 · 波波', MAPS.route11.name + ' · 遭遇【波波】', 'Lv.18 · 五品异色'],
  );
  assert.deepEqual(
    [live.mode, live.battleKind, live.canCatch, live.forbidItems, live.forbidRun, live.turnTimerSec],
    ['wild', 'wild', true, false, false, null],
  );
  assert.deepEqual(
    [live.weather, live.bgImage, live.billBlessingStages],
    [MAPS.route11.weather, MAPS.route11.bgImage, 3],
  );
  assert.deepEqual(live.initialBag, [
    { itemId: 'ball_normal', count: 3 },
    { itemId: 'ball_great', count: 2 },
    { itemId: 'ball_master', count: 1 },
    { itemId: 'potion_small', count: 2 },
    { itemId: 'status_cure', count: 7 },
  ]);
  const p = live.buildPlayerParty()[0];
  p.hp = 0;
  p.ivs.hp = 31;
  p.evs.atk = 99;
  p.skillIds.length = 0;
  p.charms[0] = 'sample';
  p.skillPps = {};
  assert.deepEqual(save, before);
  const [enemy] = live.buildEnemyParty();
  assert.equal(enemy.crownGrade, 5);
  assert.equal(enemy.caughtMap, MAPS.route11.name);
  const fallback = buildLiveWildBattlePreset(save, 'retired', { ...encounter, isShiny: false });
  assert.equal(fallback.title, '野外 · 遭遇【波波】');
  assert.equal(fallback.subtitle, 'Lv.18');
  assert.equal(fallback.weather, 'clear');
  assert.equal(fallback.bgImage, './assets/maps/map_route11.jpg');
  assert.equal(fallback.buildEnemyParty()[0].caughtMap, 'retired');
});

test('reordered health updates return to original slots, rejecting stale, duplicate, partial and changed-species results', () => {
  const save = fresh();
  save.party.push(pet('bobo', 10));
  save.items.potion_small = 1;
  const [first, other] = save.party;
  const recent = [
    { ...other, hp: 4 },
    { ...first, hp: 0 },
  ];
  const aligned = alignPartyUpdate(save.party, recent);
  assert.deepEqual(
    aligned.map((p) => p.hp),
    [0, 4],
  );
  assert.equal(alignPartyUpdate([], []), null);
  for (const invalid of [
    [other],
    [first, other, other],
    [other, other],
    [{ ...first, speciesId: 'huoxintu' }, other],
    [first, { ...other, uid: 'switched' }],
  ]) {
    assert.equal(alignPartyUpdate(save.party, invalid), null);
    assert.equal(applyV2BattleResultToSave(save, reward(save, { updatedParty: invalid }), normal), null);
  }
  save.items.donut_small = 5;
  const before = structuredClone(save);
  const result = applyV2BattleResultToSave(
    save,
    reward(save, {
      updatedParty: recent,
      earnedItems: [
        { itemId: 'donut_small', count: 3 },
        { itemId: 'absent', count: 0 },
        { itemId: 'ball_ultra', count: 2 },
      ],
    }),
    normal,
  );
  const next = result.nextSave;
  assert.equal(result.caughtToStorage, false);
  assert.deepEqual(
    next.party.map((p) => p.hp),
    [0, 4],
  );
  assert.equal(next.items.donut_small, 8);
  assert.equal(next.items.potion_small, 0);
  assert.equal(next.items.ball_ultra, 2);
  assert.ok(!('absent' in next.items));
  assert.deepEqual(
    [next.stats.battlesWon, next.stats.wildCaught, next.reputation, next.v3.evPool],
    [1, 0, save.reputation + 15, 20],
  );
  next.party[0].skillPps[first.skillIds[0]] = 0;
  assert.deepEqual(save, before);
  assert.equal(
    applyV2BattleResultToSave(save, reward(save, { consumedItems: { potion_small: 2 } }), normal),
    null,
  );
});

test('a borrowed team cannot replace a player’s partners or spend anything other than a story capture ball', () => {
  const save = fresh();
  save.items = { ball_normal: 2, potion_small: 1 };
  for (const outcome of ['lose', 'escape', 'win']) {
    const data = reward(save, {
      outcome,
      earnedItems: [],
      earnedStamps: 0,
      earnedPearls: outcome === 'win' ? 100 : 0,
      updatedParty: [pet('xialulu')],
      consumedItems: { potion_small: 2, other: 3 },
    });
    const { nextSave: next } = applyV2BattleResultToSave(save, data, borrowed);
    assert.deepEqual(next.party, save.party);
    assert.deepEqual(next.items, save.items);
    assert.equal(next.stats.battlesWon, outcome === 'win' ? 1 : 0);
    assert.equal(next.v3.evPool, outcome === 'win' ? 20 : 0);
  }
  const caught = pet('bobo');
  const result = reward(save, {
    outcome: 'caught',
    caughtSprite: caught,
    caughtBallId: 'ball_normal',
    consumedItems: { potion_small: 2, ball_normal: 1 },
    updatedParty: [pet('huobaotu')],
  });
  assert.equal(applyV2BattleResultToSave(save, result, borrowed), null);
  const { nextSave: storyNext, caughtToStorage } = applyV2BattleResultToSave(save, result, story);
  assert.equal(caughtToStorage, false);
  assert.deepEqual(storyNext.items.potion_small, 1);
  assert.equal(storyNext.items.ball_normal, 1);
  assert.equal(storyNext.v3.evPool, 30);
  assert.equal(storyNext.stats.wildCaught, 1);
  assert.deepEqual(
    storyNext.party.map((p) => p.uid),
    [save.party[0].uid, caught.uid],
  );
  assert.ok(storyNext.seenSpecies.includes(caught.speciesId));
  assert.ok(storyNext.caughtSpecies.includes(caught.speciesId));
});

test('a catch is atomic: require paid ball, available quantity, fresh UID and storage overflow handling', () => {
  const save = fresh();
  save.items = { ball_normal: 2, potion_small: 1 };
  save.storage = [pet('huobaotu')];
  const caught = pet('bobo');
  const data = reward(save, {
    outcome: 'caught',
    caughtSprite: caught,
    caughtBallId: 'ball_normal',
    consumedItems: { ball_normal: 1 },
  });
  for (const bad of [
    { caughtSprite: undefined },
    { caughtSprite: save.party[0] },
    { caughtSprite: save.storage[0] },
    { caughtBallId: undefined },
    { caughtBallId: 'deleted' },
    { caughtBallId: 'potion_small' },
    { consumedItems: { ball_normal: 0 } },
    { consumedItems: { ball_normal: 3 } },
    { consumedItems: { lost: 1 } },
  ]) {
    assert.equal(applyV2BattleResultToSave(save, { ...data, ...bad }, normal), null);
  }
  save.party.push(...['bobo', 'huoxintu', 'shuiyuehu', 'diaodenggui', 'mandouxiongmao'].map((id) => pet(id)));
  save.seenSpecies.push('bobo');
  save.caughtSpecies.push('bobo');
  const base = structuredClone(save);
  const { nextSave: next, caughtToStorage } = applyV2BattleResultToSave(
    save,
    { ...data, updatedParty: save.party },
    normal,
  );
  assert.equal(caughtToStorage, true);
  assert.equal(next.storage.length, 2);
  assert.equal(next.storage[1].uid, caught.uid);
  assert.equal(next.party.length, 6);
  for (const list of [next.seenSpecies, next.caughtSpecies])
    assert.equal(list.filter((id) => id === 'bobo').length, 1);
  assert.deepEqual(save, base);
});
