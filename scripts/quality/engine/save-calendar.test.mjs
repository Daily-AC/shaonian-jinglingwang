import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceVirtualDay,
  calcHonorVipLevel,
  createDefaultV3State,
  createFreshSave,
  ensureV3State,
  getRealTodayKey,
  getVirtualDayKey,
  grantHonorPoints,
  recordDailyTask,
  refreshDailyIfNeeded,
  refreshSummonDay,
  resolveDailyActivityState,
} from '../../../src/engine/save.ts';
import { setAuthoritativeIslandClock } from '../../../src/features/quota/quotaMeta.ts';

const fresh = () => createFreshSave(1, '日历样例', 'M', '测试岛', 'huoxintu', '00000002');
function atDate(t, year, month, day) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(year, month - 1, day, 12).getTime() });
  return (year, month, day) => t.mock.timers.setTime(new Date(year, month - 1, day, 12).getTime());
}

test('the real calendar remains fixed when a simulated leap day is added, including a noon month boundary', (t) => {
  atDate(t, 2028, 2, 28);
  const initial = fresh();
  assert.equal(getRealTodayKey(), '2028-02-28');
  assert.equal(getVirtualDayKey(), '2028-02-28');
  assert.equal(getVirtualDayKey({ v3: { simDayOffset: -4 } }), '2028-02-28');
  assert.equal(getVirtualDayKey({ v3: { simDayOffset: 1.94 } }), '2028-02-29');
  const leap = advanceVirtualDay(initial);
  assert.equal(leap.daily.dateKey, '2028-02-29');
  assert.equal(getVirtualDayKey(advanceVirtualDay(leap)), '2028-03-01');
  assert.equal(getRealTodayKey(), '2028-02-28');
  assert.equal(initial.v3.simDayOffset, 0);
  assert.equal(createDefaultV3State().dailyActivity.day, '2028-02-28');
  assert.equal(createDefaultV3State('2021-01-03').honorVip.weekKey, '2020-W53');
  assert.equal(createDefaultV3State('2021-01-04').honorVip.weekKey, '2021-W01');
  assert.equal(createDefaultV3State('0000-00-00').honorVip.weekKey, '2026-W01');
});

test('a server date overrides local time, aligns an old future entry without paying twice and clears only prior days', (t) => {
  atDate(t, 2025, 8, 30);
  const day = '2025-08-31';
  setAuthoritativeIslandClock({ serverDate: day, serverTime: Date.now() });
  t.after(() => setAuthoritativeIslandClock(null));
  const empty = { day, score: 0, completedIds: [], claimedChests: [] };
  assert.deepEqual(resolveDailyActivityState({}), empty);
  assert.deepEqual(resolveDailyActivityState({}, 'wrong-date'), empty);
  const save = fresh();
  const active = save.v3.dailyActivity;
  Object.assign(active, {
    day: '2025-09-01',
    score: 35,
    completedIds: ['act_signin', 'act_summon'],
    claimedChests: [25],
  });
  const before = structuredClone(save);
  const normalized = resolveDailyActivityState(save, null);
  assert.deepEqual(normalized, { ...active, day });
  assert.notEqual(normalized.completedIds, active.completedIds);
  assert.notEqual(normalized.claimedChests, active.claimedChests);
  assert.equal(resolveDailyActivityState(save, '2025-09-01'), active);
  assert.deepEqual(resolveDailyActivityState(save, '2025-09-02'), { ...empty, day: '2025-09-02' });
  const repeat = recordDailyTask(save, 'act_signin');
  assert.equal(repeat.alreadyCompleted, true);
  assert.equal(repeat.addedPoints, 0);
  assert.equal(repeat.honorLeveledUp, false);
  assert.equal(repeat.save.v3.honorVip.points, save.v3.honorVip.points);
  assert.deepEqual(repeat.save.v3.dailyActivity, normalized);
  const newTask = recordDailyTask(repeat.save, 'act_catch', day);
  assert.equal(newTask.addedPoints, 10);
  assert.equal(newTask.alreadyCompleted, false);
  assert.deepEqual(newTask.save.v3.dailyActivity, {
    ...normalized,
    score: 45,
    completedIds: ['act_signin', 'act_summon', 'act_catch'],
  });
  assert.equal(newTask.save.v3.honorVip.points, 20);
  const again = recordDailyTask(newTask.save, 'act_catch', day);
  assert.equal(again.alreadyCompleted, true);
  assert.deepEqual(again.save.v3, newTask.save.v3);
  const unknown = recordDailyTask(again.save, 'retired_fixture', day);
  assert.equal(unknown.alreadyCompleted, false);
  assert.equal(unknown.addedPoints, 0);
  assert.deepEqual(unknown.save.v3, again.save.v3);
  assert.deepEqual(save, before);
  active.day = '';
  assert.deepEqual(resolveDailyActivityState(save), empty);
});

test('an actual new month and week rotate the newspaper once, replenish quota and preserve an unclaimed paid offer', (t) => {
  const setDate = atDate(t, 2025, 8, 31);
  const save = fresh();
  save.stamina = 21;
  save.daily.signedIn = true;
  save.daily.guaranteedCatchesLeft = 0;
  save.v3.honorVip.level = 7;
  save.v3.honorVip.points = 820;
  save.v3.honorVip.weeklyGuaranteedCatchLeft = 0;
  Object.assign(save.v3.quwanTimes, { issueNo: 11, claimedP2: true, teasedP1: true });
  Object.assign(save.v3.hotSpring, { monthlyRemaining: 2, monkeyCaughtToday: 1 });
  save.v3.farmPlots[0] = { plotId: 0, cropId: 'fixture_crop', plantedAt: 9000, readyAt: 12000 };
  for (const hunt of Object.values(save.v3.hunts)) Object.assign(hunt, { todayTries: 3, totalExp: 461 });
  const offer = { day: '2025-08-31', speciesId: 'youyalu', claimed: false, abandoned: false };
  Object.assign(save.v3.summonCircle, { lastSummonDay: offer.day, todayOffer: offer });
  const before = structuredClone(save);
  setDate(2025, 9, 1);
  const moved = refreshDailyIfNeeded(save);
  assert.equal(moved.stamina, 71);
  assert.equal(moved.daily.dateKey, '2025-09-01');
  assert.equal(moved.daily.signedIn, false);
  assert.equal(moved.daily.guaranteedCatchesLeft, 9);
  assert.equal(moved.v3.honorVip.weeklyGuaranteedCatchLeft, 9);
  assert.equal(moved.v3.honorVip.weekKey, '2025-W36');
  assert.equal(moved.v3.hotSpring.monthlyRemaining, 30);
  assert.equal(moved.v3.hotSpring.monkeyCaughtToday, 0);
  assert.equal(moved.v3.hotSpring.monthKey, '2025-09');
  assert.equal(moved.v3.constellation.todayFreeLeft, 4);
  assert.equal(moved.v3.flipCard.todayLeft, 4);
  assert.deepEqual(moved.v3.quwanTimes, {
    weekKey: '2025-W36',
    teasedP1: false,
    claimedP2: false,
    featuredSpeciesId: 'nanguawawa',
    issueNo: 1,
  });
  assert.equal(moved.v3.farmPlots[0].readyAt, 12000);
  assert.deepEqual(moved.v3.summonCircle.todayOffer, offer);
  for (const hunt of Object.values(moved.v3.hunts))
    assert.deepEqual([hunt.todayTries, hunt.totalExp, hunt.lastDay], [0, 461, '2025-09-01']);
  assert.deepEqual(save, before);
  assert.deepEqual(refreshDailyIfNeeded(moved), moved);
  moved.v3.hotSpring.monthlyRemaining = 17;
  moved.v3.honorVip.weeklyGuaranteedCatchLeft = 3;
  moved.daily.guaranteedCatchesLeft = 3;
  const rested = advanceVirtualDay(moved);
  assert.equal(rested.stamina, 100);
  assert.equal(rested.v3.farmPlots[0].readyAt, 0);
  assert.equal(rested.v3.summonCircle.todayOffer, null);
  assert.equal(rested.v3.hotSpring.monthlyRemaining, 17);
  assert.equal(rested.v3.honorVip.weeklyGuaranteedCatchLeft, 3);
  assert.equal(rested.daily.guaranteedCatchesLeft, 3);
  assert.deepEqual(rested.v3.quwanTimes, moved.v3.quwanTimes);
});

test('a new summon day clears only consumed or abandoned offers and keeps unrelated progress', () => {
  const yesterday = '2025-08-31',
    today = '2025-09-01';
  for (const offer of [null, { claimed: true }, { abandoned: true }, { claimed: false, abandoned: false }]) {
    const circle = { todayOffer: offer, lastSummonDay: yesterday, totalContracted: 14, level: 8 };
    assert.equal(refreshSummonDay(circle, yesterday), circle);
    const changed = refreshSummonDay(circle, today);
    if (offer && !offer.claimed && !offer.abandoned) assert.equal(changed, circle);
    else assert.deepEqual(changed, { ...circle, todayOffer: null, lastSummonDay: '' });
  }
});

test('honor boundaries use whole points, cap at the top tier and replenish only newly unlocked catches', () => {
  assert.equal(calcHonorVipLevel(-1), 0);
  for (const [grade, threshold] of [
    [1, 40],
    [2, 100],
    [3, 180],
    [4, 290],
    [5, 430],
    [6, 600],
    [7, 820],
    [8, 1080],
    [9, 1400],
  ]) {
    assert.equal(calcHonorVipLevel(threshold - 0.01), grade - 1);
    assert.equal(calcHonorVipLevel(threshold), grade);
  }
  assert.equal(calcHonorVipLevel(999999), 9);
  const save = fresh();
  Object.assign(save.v3.honorVip, { level: 5, points: 599, weeklyGuaranteedCatchLeft: 1 });
  save.daily.guaranteedCatchesLeft = 1;
  const promoted = grantHonorPoints(save, 1.99);
  assert.deepEqual([promoted.leveledUp, promoted.prevLevel, promoted.newLevel], [true, 5, 6]);
  assert.equal(promoted.save.v3.honorVip.points, 600);
  assert.equal(promoted.save.v3.honorVip.weeklyGuaranteedCatchLeft, 2);
  assert.equal(promoted.save.daily.guaranteedCatchesLeft, 2);
  assert.deepEqual(grantHonorPoints(promoted.save, -1000).save, promoted.save);
  assert.equal(save.v3.honorVip.points, 599);
});

test('legacy counters and damaged collections are repaired once without losing valid currencies or companions', () => {
  const legacy = {
    maxStamina: 0,
    stamina: null,
    daily: { dateKey: '  ', illusionLeft: -1.6, ivAttemptsLeft: 3.6, natureAttemptsLeft: Infinity },
    stats: { battlesWon: 3.9, wildCaught: -2, towerBestFloor: 14.99, hotSpringTicks: -0.1 },
    v3: {
      simDayOffset: -9,
      shells: 12.9,
      evPool: -3.5,
      releasedCount: 7.2,
      dragonOrbClaimedCount: -1,
      farmPlots: [{}],
      legendPity: { grove: 15 },
      hunts: { charm: { totalExp: 37, tempBox: 'damaged' } },
      mailbox: 'damaged',
    },
  };
  const save = ensureV3State(legacy);
  assert.deepEqual([save.maxStamina, save.stamina], [100, 100]);
  assert.deepEqual(
    [save.daily.illusionLeft, save.daily.ivAttemptsLeft, save.daily.natureAttemptsLeft],
    [0, 3, 5],
  );
  assert.deepEqual(
    [save.stats.battlesWon, save.stats.wildCaught, save.stats.towerBestFloor, save.stats.hotSpringTicks],
    [3, 0, 14, 0],
  );
  assert.deepEqual(
    [
      save.v3.simDayOffset,
      save.v3.shells,
      save.v3.evPool,
      save.v3.releasedCount,
      save.v3.dragonOrbClaimedCount,
    ],
    [0, 12, 0, 7, 0],
  );
  assert.equal(save.v3.hunts.charm.totalExp, 37);
  assert.deepEqual(save.v3.hunts.charm.tempBox, []);
  assert.deepEqual(save.v3.legendPity, { grove: 15 });
  assert.deepEqual(
    save.v3.farmPlots.map((p) => p.plotId),
    [0, 1, 2, 3, 4, 5],
  );
  assert.ok(save.v3.mailbox.length);
  assert.deepEqual(ensureV3State(save), save);
});

test('restoring a stale day marker does not refresh hunts already used on the current day', (t) => {
  atDate(t, 2025, 8, 31);
  const saved = fresh();
  saved.daily.dateKey = '2025-08-30';
  for (const hunt of Object.values(saved.v3.hunts)) hunt.todayTries = 2;
  const result = refreshDailyIfNeeded(saved);
  assert.deepEqual(
    Object.values(result.v3.hunts).map((h) => h.todayTries),
    [2, 2, 2, 2],
  );
  assert.equal(result.daily.dateKey, '2025-08-31');
});
