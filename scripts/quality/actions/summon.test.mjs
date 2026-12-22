import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missingBronzeSpecies } from '../../../src/engine/summonPool.ts';
import { day, draws, fraction, game, refuses } from './fixture.mjs';

test('six paid expansions unlock discovery but do not reroll or spend free summon attempts', (t) => {
  const { send, get, edit } = game(t, (s) => { s.pearls = 199; });
  const draw = draws(t);
  const roll = (args) => send('gachaSummonRoll', args);
  const expand = () => roll({ action: 'expand' });
  const discover = () => roll({ action: 'discover' });
  refuses(() => roll({ action: 'fake' }), 'INVALID_ACTION');
  refuses(() => roll({ tier: 'gold' }), 'INVALID_TIER');
  refuses(() => roll({ action: 'discover', tier: 'pearl' }), 'INVALID_TIER');
  refuses(() => roll({ action: 'discover', useVoucher: true }), 'INVALID_TIER');
  refuses(expand, 'INSUFFICIENT_PEARLS', 409);
  refuses(discover, 'DISCOVERY_LOCKED', 409);
  edit((save) => { save.pearls = 1200; });
  for (let i = 1; i <= 6; i++) {
    const { save, result, quotaState } = expand();
    assert.deepEqual(result, {
      mode: 'expand', offer: null, pearlsSpent: 200, level: i < 6 ? 1 : 2,
      exp: i < 6 ? i * 15 : 0, cap: i < 6 ? 90 : 135, leveledUp: i === 6,
    });
    assert.equal(save.pearls, 1200 - i * 200);
    assert.equal(quotaState.activities.summon_free.usedCount, 0);
  }
  const bronze = missingBronzeSpecies([]);
  assert.equal(bronze.length, 29);
  edit((s) => { s.caughtSpecies = bronze.filter((id) => id !== 'baibaicao'); s.seenSpecies = [...bronze]; });
  draw(fraction(300000), fraction(60000), fraction(490000));
  const special = discover();
  assert.deepEqual(special.result, {
    mode: 'free', pearlsSpent: 0, speciesName: '百百草', level: 2, exp: 0, cap: 135,
    offer: {
      speciesId: 'baibaicao', quality: 5, isShiny: true, gender: 'male', natureId: '平常', claimed: false, abandoned: false,
    },
  });
  assert.equal(special.save.v3.summonCircle.lastSummonDay, day);
  assert.equal(special.quotaState.activities.summon_free.remaining, 9);
  const before = get();
  for (const args of [{ action: 'discover' }, { tier: 'free' }, { tier: 'pearl' }]) {
    refuses(() => roll(args), 'OFFER_PENDING', 409);
  }
  assert.deepEqual(get(), before);
  const joined = send('gachaSummonCatch', { action: 'contract' });
  assert.equal(joined.result.caught, true);
  assert.equal(joined.result.sprite.level, 12);
  assert.equal(joined.result.sprite.gender, 'M');
  assert.equal(joined.result.sprite.caughtDate, day);
  assert.equal(joined.result.sprite.caughtMap, '精灵庄园 · 召唤阵');
  assert.equal(joined.result.ballUsed, 'free_heart');
  assert.equal(joined.result.isShiny, true);
  assert.equal(joined.save.v3.summonCircle.totalContracted, 1);
  assert.equal(joined.save.stats.wildCaught, 1);
  assert.equal(joined.save.items.ball_normal, 5);
  assert.equal(joined.save.caughtSpecies.length, 29);
  assert.equal(joined.save.seenSpecies.length, 29);
  assert.deepEqual(joined.save.v3.dailyActivity.completedIds, ['act_summon', 'act_catch']);
  assert.equal(joined.quotaState.activities.summon_free.usedCount, 1);
  refuses(discover, 'DISCOVERY_COMPLETE', 409);
  refuses(() => roll({ tier: 'pearl' }), 'INSUFFICIENT_PEARLS', 409);
  refuses(() => send('gachaSummonCatch'), 'NO_PENDING_OFFER', 409);
  edit((save) => { save.v3.summonCircle.level = 12; });
  refuses(expand, 'MAX_LEVEL', 409);
});

test('normal summons retain the offer until a valid contract, failure or explicit release', (t) => {
  const { send, get, edit, tick } = game(t, (s) => { s.pearls = 1500; });
  draws(t, 0.93);
  const meet = (options) => send('gachaSummonRoll', options);
  const accept = (options) => send('gachaSummonCatch', options);
  refuses(() => accept({ action: 'unknown' }), 'INVALID_ACTION');
  for (const ballId of ['unknown', 'iv_stone']) refuses(() => accept({ ballId }), 'INVALID_BALL');
  refuses(() => accept(), 'NO_PENDING_OFFER', 409);
  const paid = meet({ action: 'roll', tier: 'pearl' });
  assert.equal(paid.result.mode, 'pearl');
  assert.equal(paid.result.pearlsSpent, 1500);
  assert.equal(paid.save.pearls, 0);
  assert.equal(paid.quotaState.activities.summon_free.usedCount, 0);
  const before = get();
  refuses(() => accept({ ballId: 'ball_master' }), 'INSUFFICIENT_ITEMS', 409);
  assert.deepEqual(get(), before);
  tick(86_400_000);
  refuses(() => meet(), 'OFFER_PENDING', 409);
  const release = accept({ action: 'abandon', ballId: 'ignored' });
  assert.deepEqual(release.result, {
    caught: false, abandoned: true, speciesName: paid.result.speciesName,
    isShiny: paid.result.offer.isShiny, expGained: 15, circleLevel: 1, circleLeveledUp: false,
  });
  refuses(() => accept(), 'NO_PENDING_OFFER', 409);
  const second = meet();
  const breakout = accept({ ballId: ' ball_normal ' });
  assert.deepEqual(breakout.result, {
    caught: false, fled: true, speciesName: second.result.speciesName,
    isShiny: second.result.offer.isShiny, ballUsed: 'ball_normal',
  });
  assert.equal(breakout.save.items.ball_normal, 4);
  assert.equal(breakout.save.party.length, 1);
  assert.equal(breakout.save.v3.summonCircle.todayOffer.abandoned, true);
  edit((s) => { s.items.ball_master = 1; s.v3.summonCircle.level = 12; });
  meet();
  const caught = accept({ action: 'catch', ballId: 'ball_master' });
  assert.equal(caught.result.caught, true);
  assert.equal(caught.result.sprite.gender, 'F');
  assert.equal(caught.result.sprite.level, 25);
  assert.equal(caught.save.items.ball_master, 0);
  assert.equal(caught.save.party.length, 2);
  assert.equal(caught.save.v3.summonCircle.todayOffer.claimed, true);
  assert.equal(caught.save.v3.summonCircle.totalContracted, 1);
  meet();
  assert.equal(accept({ ballId: '  ' }).result.ballUsed, 'free_heart');
});

test('partial historic saves acquire independent daily modules without discarding valid counters', (t) => {
  const { sql, engine, get } = game(t);
  const starterParty = get().save.party;
  sql.prepare('UPDATE saves SET payload_json=? WHERE user_id=1').run(JSON.stringify({
    slotIndex: 0, playerName: '历史样例', mapId: 'home', pos: { x: 0, y: 0 }, starterId: 'huoxintu',
    party: starterParty, badges: [],
    pearls: -2, stamps: 'bad', stamina: 100, maxStamina: 100, honor: 0, reputation: 0,
    equippedCostumeId: 'starter_cap',
    daily: { dateKey: ' ', signedIn: true, constellationStars: 3.7 },
    stats: { battlesWon: 2.2, bossesDefeated: ['stage-a'] },
  }));
  const { save } = engine.setFestivalPhoto(1, 0, 1, null);
  assert.deepEqual(save.daily, {
    dateKey: day, signedIn: true, thermometerClaimed: false, constellationStars: 3, illusionLeft: 3,
    ivAttemptsLeft: 5, natureAttemptsLeft: 5, guaranteedCatchesLeft: 5, quizAnsweredIds: [],
  });
  assert.deepEqual(save.stats, {
    battlesWon: 2, wildCaught: 0, bossesDefeated: ['stage-a'], towerBestFloor: 0, tianjiCleared: 0,
    kingWarTitles: 0, hotSpringTicks: 0, evWheelSpins: 0, megaEvolutions: 0,
  });
  assert.equal(save.pearls, 0);
  assert.equal(save.stamps, 0);
  for (const item of ['storage', 'seenSpecies', 'caughtSpecies', 'charmInventory', 'completedQuests', 'foundEasterEggs', 'eggs']) {
    assert.deepEqual(save[item], [], item);
  }
  assert.equal(save.party.length, 1);
  assert.deepEqual(save.items, {});
  assert.deepEqual(save.ownedCostumes, ['starter_cap']);
  const v = save.v3;
  assert.equal(v.calendarMode, 'quwan');
  assert.equal(v.hotSpring.monthKey, '2025-02');
  assert.equal(v.hotSpring.monthlyRemaining, 30);
  assert.equal(v.hotSpring.speedMode, 'fast30s');
  assert.equal(v.honorVip.weekKey, '2025-W05');
  assert.equal(v.honorVip.weeklyGuaranteedCatchLeft, 5);
  assert.equal(v.dreamSpace.featuredSpeciesId, 'shuiyuehu');
  assert.equal(v.weatherHall.currentWeather, 'sunny');
  assert.deepEqual(v.summonCircle, { level: 1, exp: 0, lastSummonDay: '', todayOffer: null, totalContracted: 0 });
  assert.deepEqual(v.constellation, { signIndex: 0, lastDay: day, todayFreeLeft: 3, litStars: [] });
  assert.deepEqual(v.flipCard, { flipped: [], revealedValues: [], lastDay: day, todayLeft: 3, totalLeft: 30, earnedExp: 0 });
  assert.deepEqual(v.farmPlots, Array.from({ length: 6 }, (_, plotId) => ({ plotId, plantedAt: 0, readyAt: 0, cropId: null })));
  for (const key of ['charm', 'pick', 'train', 'feast']) {
    assert.deepEqual(v.hunts[key], { tier: 1, round: 1, todayTries: 0, lastDay: day, tempBox: [], totalExp: 0, chefPityReady: false });
  }
  assert.equal(get().version, 2);
  assert.deepEqual(get().save, JSON.parse(JSON.stringify(save)));
});

test('missing role fields and unavailable daily definitions use the legacy defaults without phantom tasks', async (t) => {
  const { DAILY_ACTIVITY_TASKS, QUWAN_TIMES_ISSUES } = await import('../../../src/data/world.ts');
  const previous = [...DAILY_ACTIVITY_TASKS];
  const issues = [...QUWAN_TIMES_ISSUES];
  const { sql, send, get } = game(t);
  try {
    DAILY_ACTIVITY_TASKS.length = 0;
    QUWAN_TIMES_ISSUES.length = 0;
    const starterParty = get().save.party;
    sql.prepare('UPDATE saves SET payload_json=? WHERE user_id=1').run(JSON.stringify({
      slotIndex: 0, playerName: '历史空档', mapId: 'home', pos: { x: 0, y: 0 }, starterId: 'huoxintu',
      party: starterParty, badges: [],
      stamina: 100, maxStamina: 100, honor: 0, reputation: 0,
    }));
    draws(t);
    const { save } = send('gachaFlipCard', { cardIndex: 10 });
    assert.deepEqual(save.v3.quwanTimes, {
      weekKey: '2025-W05', teasedP1: false, claimedP2: false, featuredSpeciesId: 'nanguawawa', issueNo: 1,
    });
    assert.deepEqual(save.v3.dailyActivity, { day, score: 0, completedIds: [], claimedChests: [] });
    assert.equal(save.party.length, 1);
    assert.equal(save.pearls, 0);
    assert.equal(save.daily.constellationStars, 0);
    assert.equal(save.stats.battlesWon, 0);
    assert.deepEqual(save.stats.bossesDefeated, []);
    assert.equal(get().version, 2);
  } finally {
    DAILY_ACTIVITY_TASKS.splice(0, DAILY_ACTIVITY_TASKS.length, ...previous);
    QUWAN_TIMES_ISSUES.splice(0, QUWAN_TIMES_ISSUES.length, ...issues);
  }
});
