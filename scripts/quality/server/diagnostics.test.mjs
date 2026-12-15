import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBotDiagRouteHandler } from '../../../server/botDiag.ts';
import { ALL_SPECIES } from '../../../src/data/sprites.ts';
import { game, epoch, stats } from '../actions/fixture.mjs';
import { island } from './island.mjs';

const route = 'bot/diag/';
const player = 'player/71000001';
const noStore = { 'Cache-Control': 'no-store' };
const iso = time => new Date(time).toISOString();

function booth(t, factory = createBotDiagRouteHandler) {
  const g = game(t);
  let now = epoch;
  let limit = { allowed: true };
  const handle = factory({
    rawDb: g.sql, isAuthorized: req => req.local === true, consumeRateLimit: () => limit,
    sendJson: (res, status, body, headers) => Object.assign(res, { status, body, headers }),
    startedAtMs: epoch - 12345, now: () => now, getWsOnlineCount: () => 2, getBuildId: () => 'ui-sample',
  });
  const get = (path, status = 200) => {
    const url = new URL('/api/' + route + path, 'http://127.0.0.1');
    const res = {};
    assert.equal(handle({ local: true }, res, 'GET', url.pathname, url.searchParams), true);
    assert.equal(res.status, status, path);
    assert.deepEqual(res.headers, noStore);
    return res.body;
  };
  const set = g.sql.prepare('UPDATE saves SET payload_json = ? WHERE user_id = 1 AND slot_index = ?');
  const payload = (data, slot = 0) => set.run(typeof data === 'string' ? data : JSON.stringify(data), slot);
  return { ...g, handle, get, payload, quota: next => { limit = next; }, advance: ms => { now += ms; g.tick(ms); } };
}

test('the diagnostics endpoint is read-only, closed until configured and independently throttled', async t => {
  const f = await island(t);
  const a = f.user();
  const path = route + 'game';
  assert.equal((await a.request(path, undefined, 403, f.diagnostic)).error, 'forbidden');
  f.setup();
  for (const access of [f.guest, { ...f.guest, headers: { 'x-bot-token': 'invalid' } },
    { ...f.guest, headers: { ...f.diagnostic.headers, Authorization: 'Bearer wrong' } }]) {
    assert.equal((await a.request(path, undefined, 403, access)).error, 'forbidden');
  }
  assert.equal((await a.request(path, {}, 405, f.diagnostic)).error, 'METHOD_NOT_ALLOWED');
  const packet = await fetch(f.url + '/api/' + path, { headers: f.diagnostic.headers });
  assert.equal(packet.headers.get('cache-control'), 'no-store');
  const game = await packet.json();
  assert.equal(game.ok, true);
  assert.equal(game.server.uptimeSec, 0);
  assert.equal(game.server.wsOnlineCount, 0);
  for (const access of [f.inbox, f.bearer, f.botBearer]) {
    assert.equal((await a.request(path, undefined, 200, access)).ok, true);
  }
  assert.equal((await a.request('admin/feedback', undefined, 403, f.diagnostic)).error, 'forbidden');
  assert.equal((await a.request('bot/feedback', {}, 403, f.diagnostic)).error, 'forbidden');
  for (let i = 4; i < 60; i++) assert.equal((await a.request(route + 'missing', undefined, 404, f.diagnostic)).error, 'NOT_FOUND');
  assert.equal((await a.request(path, undefined, 429, { ...f.diagnostic, retry: 60 })).error, 'RATE_LIMITED');
  f.tick(60000);
  assert.equal((await a.request(path, undefined, 200, f.diagnostic)).server.uptimeSec, 60);
});

test('unsupported queries fail without disclosing private data, and a missing retry interval is conservative', t => {
  const { get, handle, quota, sql } = booth(t);
  const params = new URLSearchParams();
  const path = '/api/bot/diag/game';
  const res = {};
  assert.equal(handle({}, res, 'GET', '/api/other', params), false);
  assert.deepEqual(res, {});
  assert.equal(handle({}, res, 'POST', path, params), true);
  assert.deepEqual(res.headers, { Allow: 'GET' });
  assert.equal(res.status, 405);
  assert.equal(res.body.error, 'METHOD_NOT_ALLOWED');
  assert.equal(handle({}, res, 'GET', path, params), true);
  assert.deepEqual(res.body, { error: 'forbidden' });
  assert.equal(res.status, 403);
  for (const retryAfterSec of [undefined, 17]) {
    quota({ allowed: false, retryAfterSec });
    handle({ local: true }, res, 'GET', path, params);
    assert.equal(res.status, 429);
    assert.equal(res.body.error, 'RATE_LIMITED');
    assert.deepEqual(res.headers, { 'Retry-After': String(retryAfterSec ?? 1) });
  }
  quota({ allowed: true });
  sql.exec("INSERT INTO users VALUES(3,'71000003','empty','test','','',NULL)");
  for (const suffix of ['', '/pets', '/events']) {
    for (const id of ['123', '123456789', 'a12345678', '12345678b', 'abcdefgh']) {
      assert.equal(get('player/' + id + suffix, 400).error, 'INVALID_QUWAN_ID');
    }
    assert.equal(get('player/71000002' + suffix, 404).error, 'PLAYER_NOT_FOUND');
  }
  for (const suffix of ['', '/pets']) {
    assert.equal(get(player + suffix + '?slot=01', 400).error, 'INVALID_SLOT');
    assert.equal(get(player + suffix + '?slot=2', 404).error, 'SLOT_NOT_FOUND');
  }
  assert.equal(get(player + '/pets?location=other', 400).error, 'INVALID_LOCATION');
  const vacant = get('player/71000003');
  assert.equal(vacant.activeSlot, null);
  assert.equal(vacant.dex, null);
  assert.deepEqual(vacant.slots, []);
  assert.deepEqual(vacant.mails, { total: 0, unreadCount: 0, unclaimedCount: 0, recent: [] });
  assert.equal(get('player/71000003/pets', 404).error, 'SLOT_NOT_FOUND');
  assert.equal(get('missing', 404).error, 'NOT_FOUND');
});

test('a diagnostic summary chooses the newest role unless explicitly requested and omits raw ticket text and mail bodies', t => {
  const { get, db, create, advance, payload } = booth(t);
  advance(11);
  create(1, 2, s => { s.playerName = '新角色'; });
  advance(4);
  create(1, 1, s => { s.playerName = '最新'; });
  const profile = get(player + '?slot=');
  assert.equal(profile.account.slotCount, 3);
  assert.equal(profile.activeSlot.slotIndex, 1);
  assert.equal(profile.activeSlot.playerName, '最新');
  assert.deepEqual(profile.slots.map(view => view.slotIndex), [0, 1, 2]);
  assert.equal(get(player + '?slot=2').activeSlot.playerName, '新角色');
  assert.equal(get(player + '/pets?slot=0').slotIndex, 0);
  assert.equal(get(player + '/pets?slot=2').slotIndex, 2);
  assert.equal(get(player + '/pets').slotIndex, 1);
  const stats = { battlesWon: 12, wildCaught: 6, towerBestFloor: 4, tianjiCleared: 3, kingWarTitles: 2, megaEvolutions: 1, evWheelSpins: 11 };
  const dailyActivity = { day: '2025-01-01', score: 60, completedIds: ['one', 'two'], claimedChests: [20] };
  const summonCircle = { level: 4, totalContracted: 73, lastSummonDay: '2025-01-01' };
  const hotSpring = { lastSoakDay: '2024-12-31', monthlyRemaining: 3, totalSoaks: 14 };
  const honorVip = { level: 3, points: 44 };
  payload({
    playSeconds: 91.98, pearls: 110, stamps: 9, honor: 8, reputation: 7, stamina: 31, maxStamina: 99,
    questIndex: 3, completedQuests: ['first'], eggs: [1, 2], badges: ['badge'], flags: { tutorialStep: 5 },
    v3: { dailyActivity, summonCircle, hotSpring, honorVip, releasedCount: 16 }, stats,
    party: [{ speciesId: 'huoxintu' }], storage: [], seenSpecies: ['huoxintu'], caughtSpecies: ['huoxintu'],
  });
  for (let i = 0; i < 6; i++) {
    const result = db.insertFeedback({ userId: 1, category: 'bug', message: 'private text', userAgent: 'private agent' });
    if (i !== 5) db.updateFeedbackStatus(result.id, 'closed', '  好\n了  ');
  }
  const [letter] = db.listPlayerMails(1, null);
  db.markPlayerMailRead(letter.id, 1, null);
  const data = get(player + '?slot=0');
  assert.deepEqual(data.activeSlot, {
    slotIndex: 0, playerName: '旅人', serverName: 'Local', mapId: 'home', mapName: data.slots[0].mapName,
    version: 1, updatedAt: iso(epoch), playSeconds: 91, pearls: 110, stamps: 9, honor: 8, reputation: 7,
    stamina: 31, maxStamina: 99, tutorialStep: 5, questIndex: 3, completedQuestsCount: 1, badgeCount: 1,
    partyCount: 1, storageCount: 0, eggsCount: 2, releasedCount: 16,
    dailyActivity: { day: '2025-01-01', score: 60, completedCount: 2, claimedChestsCount: 1 },
    summonCircle, hotSpring, honorVip, stats,
  });
  assert.equal(data.recentFeedback.length, 5);
  assert.deepEqual(data.recentFeedback.map(f => f.status), ['open', 'closed', 'closed', 'closed', 'closed']);
  assert.equal(data.recentFeedback[1].resolutionNote, '好 了');
  assert.equal(data.mails.total, 5);
  assert.equal(data.mails.unreadCount, 4);
  assert.equal(data.mails.unclaimedCount, 5);
  assert.equal(data.mails.recent.length, 5);
  assert.deepEqual(data.mails.recent[0], { id: 5, kind: 'feedback_thanks', refFeedbackId: 5, title: '感谢你的反馈！你的建议已处理',
    rewardPearls: 1000, rewardStamps: 5, rewardVouchers: 2, createdAt: iso(epoch + 15), readAt: iso(epoch + 15), claimedAt: null });
  assert.equal(JSON.stringify(data).includes('private'), false);
  assert.ok(data.recentFeedback.every(row => !('message' in row) && !('userAgent' in row)));
  assert.ok(data.mails.recent.every(row => !('body' in row)));
  assert.ok(!('username' in data.account));
});

test('older, partial or malformed cloud saves produce bounded summaries, never invented progression', t => {
  const { get, payload, sql } = booth(t);
  sql.exec("UPDATE saves SET player_name='  ',server_name='', map_id='unknown' WHERE user_id=1");
  for (const sample of ['{', 'null', '[]', '1', { flags: 1, stats: 'x', v3: false, storage: {}, party: null }]) {
    payload(sample);
    const report = get(player);
    assert.equal(report.slots[0].playerName, '未命名训练师');
    assert.equal(report.slots[0].serverName, '-');
    assert.equal(report.slots[0].mapName, 'unknown');
    assert.equal(report.activeSlot.playerName, '未命名训练师');
    assert.equal(report.activeSlot.serverName, '-');
    assert.equal(report.activeSlot.pearls, 100000);
    assert.equal(report.activeSlot.badgeCount, 0);
    assert.equal(report.activeSlot.stamps, 0);
    assert.equal(report.activeSlot.questIndex, null);
    assert.equal(report.activeSlot.honorVip, null);
    assert.equal(report.activeSlot.stats, null);
    assert.equal(report.dex.ownedShinyCount, 0);
    const pets = get(player + '/pets');
    assert.equal(pets.playerName, '未命名训练师');
    assert.equal(pets.totalOwned, 0);
  }
  payload({ flags: { claimedShinyBonusCount: 'NaN', pokedexMilestones: ' ' }, stats: {},
    v3: { dailyActivity: {}, summonCircle: {}, hotSpring: {}, honorVip: {} } });
  const empty = get(player);
  assert.deepEqual(empty.activeSlot.dailyActivity, { day: null, score: 0, completedCount: 0, claimedChestsCount: 0 });
  assert.deepEqual(empty.activeSlot.summonCircle, { level: 1, totalContracted: 0, lastSummonDay: null });
  assert.deepEqual(empty.activeSlot.hotSpring, { lastSoakDay: null, monthlyRemaining: null, totalSoaks: 0 });
  assert.deepEqual(empty.activeSlot.honorVip, { level: 0, points: 0 });
  assert.deepEqual(empty.activeSlot.stats, { battlesWon: 0, wildCaught: 0, towerBestFloor: 0, tianjiCleared: 0, kingWarTitles: 0, megaEvolutions: 0, evWheelSpins: 0 });
  assert.deepEqual(empty.dex.claimedMilestones, []);
  assert.equal(empty.dex.claimedShinyBonusCount, 0);
});

test('pet and dex diagnostics deduplicate valid species, separate legacy unknowns and rank candidate upgrades by grade then level', t => {
  const { get, payload } = booth(t);
  const selected = { speciesId: 'huoxintu', gender: 'F', nature: '谨慎', nickname: ' 星\t\n兔\r\u0000\u007f ', level: 27,
    friendship: 33, crownGrade: 4, ivs: stats(31), evs: { hp: 1, atk: 3, def: 5, spatk: 7, spdef: 11, spd: 13 },
    skillIds: ['zhuanao', 'missing', 'huohua', 'xuqi', 'huomiao'], charms: [1, null, 2, false], caughtMap: '岛', caughtDate: '2025-01-01' };
  const basic = { speciesId: 'huoxintu' };
  payload({ flags: { claimedShinyBonusCount: '1.9', pokedexMilestones: ' 1, 2, bad, 4' },
    party: [null, 2, false, {}, { speciesId: 7 }, { ...basic, level: 99, crownGrade: 1 },
      { ...basic, level: 8, crownGrade: 4 }, { speciesId: 'future', isShiny: true }],
    storage: [selected, { speciesId: 'youyalu', crownGrade: 5 }, { speciesId: 'boboxiong', isShiny: true },
      { speciesId: 'boboxiong', isShiny: true }, { speciesId: 'huoweitu' }],
    seenSpecies: ['huoxintu', 'youyalu', 'huoxintu', 2, 'future'], caughtSpecies: [false, 'youyalu', 'boboxiong', 'future'],
  });
  const { dex } = get(player);
  assert.deepEqual([dex.totalSpecies, dex.seenCount, dex.caughtCount], [166, 2, 2]);
  assert.deepEqual([dex.ownedShinyCount, dex.rawOwnedShinyCount, dex.claimedShinyBonusCount, dex.unclaimedShinyCount], [2, 3, 1, 1]);
  assert.deepEqual(dex.claimedMilestones, [1, 2, 4]);
  assert.equal(dex.missingCaughtCount, 164);
  assert.equal(dex.missingCaught.length, 30);
  assert.equal(dex.missingCaughtTruncated, true);
  assert.equal(dex.missingShinyCount, 164);
  assert.equal(dex.missingShinyOwnedNonShinyCount, 2);
  assert.equal(dex.missingShinyNotOwnedCount, 162);
  assert.equal(dex.missingShinyNotOwnedTruncated, true);
  assert.deepEqual(dex.missingShinyOwnedNonShiny[0], {
    dexId: 4, id: 'huoxintu', name: '火芯兔', ownedCount: 3, location: 'storage', slotPos: 1, level: 27, crownGrade: 4,
    isShiny: false, ivsMin: 31, ivsMax: 31, caughtMap: '岛', caughtDate: '2025-01-01', hasRealShinyArt: true,
  });
  const plain = get(player + '/pets?location=storage&nonShiny=true');
  assert.equal(plain.totalOwned, 8);
  assert.equal(plain.totalMatched, 2);
  const [matched, other] = plain.pets;
  assert.deepEqual(matched, {
    location: 'storage', slotPos: 1, dexId: 4, speciesId: 'huoxintu', speciesName: '火芯兔',
    nickname: '星 兔', level: 27, gender: 'F', nature: '谨慎', crownGrade: 4, friendship: 33, isStarter: false,
    isShiny: false, effectiveShiny: false, ivs: stats(31), isMaxIvs: true, evs: selected.evs, evTotal: 40,
    skills: ['抓挠', 'missing', '火花', '蓄气'], charmsEquipped: 2, caughtMap: '岛', caughtDate: '2025-01-01',
    hasRealShinyArt: true, shinyArtNote: '有独立五品异色立绘',
  });
  assert.equal(other.hasRealShinyArt, false);
  assert.match(other.shinyArtNote, /无独立异色PNG/);
  assert.deepEqual([other.gender, other.level, other.crownGrade, other.nature, other.friendship], [null, 1, 1, '平常', 0]);
  assert.equal(get(player + '/pets?q=%234').totalMatched, 3);
  assert.equal(get(player + '/pets?q=HuOXin').totalMatched, 3);
  assert.equal(get(player + '/pets?q=芯兔').totalMatched, 3);
  assert.equal(get(player + '/pets?q=星').totalMatched, 1);
  assert.equal(get(player + '/pets?location=PARTY&nonShiny=1').totalMatched, 2);
  const unknown = get(player + '/pets?q=future').pets[0];
  assert.equal(unknown.dexId, null);
  assert.equal(unknown.speciesName, 'future');
  assert.equal(unknown.hasRealShinyArt, false);
  assert.equal(unknown.effectiveShiny, true);
  assert.equal(get(player + '/pets?q=not-present').totalMatched, 0);
  const capped = get(player + '/pets?limit=0');
  assert.equal(capped.pets.length, 1);
  assert.equal(capped.truncated, true);
  const roster = ALL_SPECIES.map(sp => ({ speciesId: sp.id }));
  payload({ storage: [...roster, roster[0], { ...roster[0], level: 3, crownGrade: 1 }], caughtSpecies: roster.map(pet => pet.speciesId) });
  const full = get(player).dex;
  assert.equal(full.missingShinyOwnedNonShiny.length, 30);
  assert.equal(full.missingShinyOwnedNonShinyTruncated, true);
  assert.equal(full.missingShinyNotOwnedCount, 0);
  assert.equal(full.missingCaughtTruncated, false);
  assert.equal(get(player + '/pets?limit=500').pets.length, 15);
  assert.equal(get(player + '/pets?limit=bad').pets.length, 15);
  assert.equal(get(player + '/pets?limit=').pets.length, 15);
});

test('event summaries honor exact time windows, counts, privacy and bounded error and event lists', t => {
  const { get, db, advance } = booth(t);
  const send = (sessionId, events, quwanId = '71000001') => db.insertTelemetryBatch({ quwanId, userId: 1, sessionId, events });
  const error = (metaJson, mapId, tutorialStep) => ({ eventName: 'client_error', metaJson, mapId, tutorialStep });
  const modal = value => ({ eventName: 'modal_open', metaJson: value });
  send('first', [error('{"kind":"script","message":"broken"}', 'route11', 2)]);
  send('other', [error('{"message":"other"}')], '71000009');
  advance(3600000);
  assert.equal(get(player + '/events?hours=1').totalEvents, 1);
  advance(1);
  assert.equal(get(player + '/events?hours=1').totalEvents, 0);
  send('second', [error('{'), error('null'), error('[]'), error('false'), error('{"message":"  "}'), error(null),
    error('{"message":"password=sample token=sample https://local.invalid/img?query=sample"}', 'unknown', 1)]);
  send('third', [modal('bad'), modal('{}'), modal(null), modal(JSON.stringify({
    mode: 'ranked_fair', modalKind: 'arena', tab: 'match', reason: 'visit', quotaKey: 'daily', key: 'demo',
    mirrorId: 'origin', source: 'hub', hidden: 'omitted',
  }))]);
  const events = get(player + '/events?hours=2.8');
  assert.equal(events.windowHours, 2);
  assert.equal(events.since, iso(epoch - 3600000 + 1));
  assert.equal(events.distinctSessions, 3);
  assert.equal(events.totalEvents, 12);
  assert.deepEqual(events.eventCounts, { client_error: 8, modal_open: 4 });
  assert.equal(events.recentEvents[0].summary, 'mode=ranked_fair, modalKind=arena, tab=match, reason=visit, quotaKey=daily, key=demo, mirrorId=origin, source=hub');
  assert.deepEqual(events.recentEvents.slice(1, 4).map(x => x.summary), [null, null, null]);
  const [bad] = events.clientErrors;
  assert.equal(bad.detail, 'password=[redacted] token=[redacted] https://local.invalid/img?[redacted]');
  assert.equal(bad.mapName, 'unknown');
  assert.equal(bad.tutorialStep, 1);
  assert.equal(events.clientErrors[1].mapName, '-');
  assert.equal(events.clientErrors[2].detail, '(no detail)');
  assert.equal(events.clientErrors[6].detail, '{');
  assert.equal(events.clientErrors.at(-1).detail, '[script] broken');
  assert.equal(events.clientErrors.at(-1).mapName, '11 号公路');
  send('fourth', Array.from({ length: 55 }, () => error('{"message":"next"}')));
  assert.equal(get(player + '/events?hours=0&limit=0').windowHours, 1);
  assert.equal(get(player + '/events?limit=0').recentEvents.length, 1);
  assert.equal(get(player + '/events?hours=900').windowHours, 72);
  assert.equal(get(player + '/events?hours=bad').windowHours, 24);
  assert.equal(get(player + '/events?limit=999').recentEvents.length, 50);
  assert.equal(get(player + '/events').recentEvents.length, 30);
  assert.equal(get(player + '/events').clientErrors.length, 15);
});

test('game diagnostics report live build state, a fifteen minute error window, dex links, and bounded search results', t => {
  const { get, db, advance } = booth(t);
  const summary = get('game');
  assert.equal(summary.server.uptimeSec, 12);
  assert.equal(summary.server.wsOnlineCount, 2);
  assert.equal(summary.server.buildId, 'ui-sample');
  assert.equal(summary.server.totalPlayableSpecies, 166);
  assert.equal(summary.recentReleases.length, 5);
  assert.equal(summary.recentReleases[0].version, summary.server.version);
  assert.ok(summary.recentReleases.every(r => r.summary.length <= 6));
  assert.equal(summary.query, null);
  assert.deepEqual(summary.species, []);
  assert.equal(summary.totalSpeciesMatches, 0);
  assert.deepEqual(summary.recentErrors15m, { count: 0, affectedSessions: 0 });
  db.insertTelemetryBatch({ sessionId: 'fixture', events: [{ eventName: 'client_error' }, { eventName: 'client_error' }] });
  advance(900000);
  assert.deepEqual(get('game').recentErrors15m, { count: 2, affectedSessions: 1 });
  advance(1);
  assert.deepEqual(get('game').recentErrors15m, { count: 0, affectedSessions: 0 });
  const [pet] = get('game?q=%234').species;
  assert.equal(pet.id, 'huoxintu');
  assert.equal(pet.name, '火芯兔');
  assert.equal(pet.dexId, 4);
  assert.equal(pet.starTier, '黄金1星');
  assert.deepEqual(pet.types, ['火']);
  assert.equal(pet.evolvesFrom, null);
  assert.deepEqual(pet.evolvesTo, { dexId: 5, id: 'huoweitu', name: '火尾兔', level: 16 });
  assert.equal(pet.hasRealShinyArt, true);
  assert.deepEqual(get('game?q=huoweitu').species[0].evolvesFrom, { dexId: 4, id: 'huoxintu', name: '火芯兔', level: 16 });
  assert.deepEqual(get('game?q=火爆兔').species[0].megaTo, { dexId: 272, id: 'yanjingtu', name: '炎晶兔' });
  assert.deepEqual(get('game?q=YANJINGTU').species[0].megaFrom, { dexId: 6, id: 'huobaotu', name: '火爆兔' });
  const broad = get('game?q=a');
  assert.equal(broad.species.length, 10);
  assert.ok(broad.totalSpeciesMatches > 10);
  assert.deepEqual(broad.species.map(s => s.dexId), broad.species.map(s => s.dexId).sort((a,b) => a-b));
  assert.equal(get('game?q=NoSuchSpecies').totalSpeciesMatches, 0);
  assert.equal(get('game?q=' + 'A'.repeat(41)).query, 'a'.repeat(40));
});

test('a partial catalog keeps link direction, exact-match priority and unique map and summoning hints', async t => {
  const { registerHooks } = await import('node:module');
  const target = new URL('../../../server/botDiag.ts?catalog=partial', import.meta.url).href;
  const fixture = new URL('./diagnostic-catalog.mjs', import.meta.url).href;
  const replaced = new Set(['../src/data/sprites.ts', '../src/data/spritesV3Imported.ts', '../src/data/world.ts']);
  const hook = registerHooks({ resolve(id, context, next) {
    if (context.parentURL === target && replaced.has(id)) return { shortCircuit: true, url: fixture };
    return next(id, context);
  } });
  t.after(() => hook.deregister());
  const { createBotDiagRouteHandler: withCatalog } = await import(target);
  const { get } = booth(t, withCatalog);
  for (const query of ['星', 'star']) {
    const response = get('game?q=' + encodeURIComponent(query));
    const [first, second, third] = response.species;
    assert.equal(response.server.totalPlayableSpecies, 4);
    assert.equal(response.totalSpeciesMatches, query === '星' ? 4 : 3);
    assert.equal(first.id, 'star');
    assert.equal(second.id, 'starlight');
    assert.equal(third.id, 'starling');
    assert.deepEqual(first.evolvesFrom, { id: 'starling', dexId: 3, name: '小星', level: null });
    assert.deepEqual(third.evolvesTo, { id: 'star', dexId: 5, name: '星', level: null });
    assert.deepEqual(first.megaTo, { id: 'starlight', dexId: 1, name: '星光' });
    assert.deepEqual(second.megaFrom, { id: 'star', dexId: 5, name: '星' });
    assert.equal(first.hasRealShinyArt, true);
    assert.equal(second.shinyNote, '试色');
    assert.equal(second.isLegendary, true);
    assert.equal(second.isMega, true);
    assert.deepEqual(first.wildMaps, ['岛屿', 'unlisted']);
    assert.deepEqual(first.summonPools, ['召唤阵 Lv.1+', '召唤阵 Lv.2+', '召唤阵 Lv.3+', '召唤阵传说池']);
    assert.deepEqual(third.wildMaps, ['岛屿（定点）', '岛屿']);
    assert.deepEqual(second.wildMaps, []);
    assert.deepEqual(second.summonPools, []);
  }
});
