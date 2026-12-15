import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DAY_MS, WEEK_MS, SHANGHAI_OFFSET_MS, getShanghaiDateParts, getShanghaiDateKey, getShanghaiWeekKey,
  getShanghaiDayStartMs, getNextShanghaiMidnightMs, getNextShanghaiWeekStartMs, getResetInMs, getPeriodKeyForMode,
} from '../../../server/quota/calendar.ts';

test('calendar keys belong to Shanghai midnight, even before the Unix epoch and on leap day', () => {
  assert.equal(SHANGHAI_OFFSET_MS, 28_800_000);
  assert.equal(DAY_MS, 86_400_000);
  assert.equal(WEEK_MS, 604_800_000);
  const midnight = Date.parse('2024-02-28T16:00:00.000Z');
  assert.equal(getShanghaiDateKey(midnight - 1), '2024-02-28');
  assert.equal(getShanghaiDateKey(midnight), '2024-02-29');
  assert.equal(getShanghaiDateKey(midnight + DAY_MS), '2024-03-01');
  assert.equal(getShanghaiDayStartMs(-1), -28_800_000);
  assert.equal(getShanghaiDayStartMs(-28_800_001), -115_200_000);
  assert.equal(getNextShanghaiMidnightMs(midnight - 1), midnight);
  assert.equal(getResetInMs(midnight - 1), 1);
  assert.equal(getResetInMs(midnight - 0.25), 1);
  assert.equal(getResetInMs(midnight), DAY_MS);
  assert.equal(getResetInMs(midnight + 1), DAY_MS - 1);
  assert.equal(getShanghaiDateKey(Date.parse('0892-01-05T00:00:00+08:00')), '0892-01-05');
});

test('ISO weeks cross the calendar-year boundary; only Monday midnight resets the weekly cap', () => {
  const monday = Date.parse('2021-01-03T16:00:00Z');
  assert.deepEqual(getShanghaiDateParts(monday - 1), {
    year: 2021, month: 1, day: 3, isoWeekday: 7, hour: 23, minute: 59, second: 59,
  });
  assert.deepEqual(getShanghaiDateParts(monday), {
    year: 2021, month: 1, day: 4, isoWeekday: 1, hour: 0, minute: 0, second: 0,
  });
  assert.equal(getNextShanghaiWeekStartMs(monday - 1), monday);
  assert.equal(getNextShanghaiWeekStartMs(monday), monday + WEEK_MS);
  assert.equal(getShanghaiWeekKey(monday - 1), '2020-W53');
  assert.equal(getShanghaiWeekKey(monday), '2021-W01');
  for (const [day, week] of [
    ['0892-01-05', '0892-W01'], ['2019-12-29', '2019-W52'], ['2019-12-30', '2020-W01'],
    ['2024-02-29', '2024-W09'], ['2024-06-14', '2024-W24'], ['2025-12-31', '2026-W01'],
  ]) {
    const t = Date.parse(day + 'T09:15:32+08:00');
    assert.equal(getPeriodKeyForMode('daily_cap', t), day);
    assert.equal(getPeriodKeyForMode('weekly_cap', t), week);
    assert.equal(getPeriodKeyForMode('unlimited', t), 'lifetime');
  }
});

test('all default clock paths agree on the exact same local period', (t) => {
  const time = Date.parse('2025-03-14T13:27:46.070+08:00');
  t.mock.method(Date, 'now', () => time);
  assert.deepEqual(getShanghaiDateParts(), {
    year: 2025, month: 3, day: 14, hour: 13, minute: 27, second: 46, isoWeekday: 5,
  });
  assert.equal(getShanghaiDateKey(), '2025-03-14');
  assert.equal(getShanghaiWeekKey(), '2025-W11');
  assert.equal(getPeriodKeyForMode('daily_cap'), '2025-03-14');
  assert.equal(getShanghaiDayStartMs(), Date.parse('2025-03-13T16:00:00Z'));
  assert.equal(getNextShanghaiMidnightMs(), Date.parse('2025-03-14T16:00:00Z'));
  assert.equal(getNextShanghaiWeekStartMs(), Date.parse('2025-03-16T16:00:00Z'));
  assert.equal(getResetInMs(), Date.parse('2025-03-14T16:00:00Z') - time);
});

test('invalid clocks fail before a quota can be associated with a malformed period', () => {
  for (const bad of [NaN, Infinity, -Infinity, '0', null]) {
    for (const read of [getShanghaiDateParts, getShanghaiDateKey, getShanghaiWeekKey, getShanghaiDayStartMs,
      getNextShanghaiMidnightMs, getNextShanghaiWeekStartMs, getResetInMs]) {
      assert.throws(() => read(bad), { name: 'RangeError', message: 'Invalid timestamp ms: ' + String(bad) });
    }
  }
});
