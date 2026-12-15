import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { act } from '../dom.mjs';
import { game, fresh } from '../menus/kit.mjs';
import { QuotaStore } from '../../../server/quota/store.ts';
import { useQuotaState } from '../../../src/features/quota/useQuotaState.ts';
import {
  getAuthoritativeIslandClock,
  setAuthoritativeIslandClock,
} from '../../../src/features/quota/quotaMeta.ts';

async function calendar(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => {
    setAuthoritativeIslandClock(null);
    db.close();
  });
  const g = game(t, fresh());
  const start = Date.UTC(2027, 0, 1, 15, 59, 58);
  t.mock.timers.setTime(start);
  const store = new QuotaStore(db);
  const dates = [],
    calls = [];
  for (let i = 0; i < 3; i++) store.consumeQuota(18, 'illusion');
  let response = null;
  g.transport.mock.mockImplementation(async (path, init) => {
    calls.push(path);
    if (response) return response();
    if (path === '/api/quota/state') return Response.json(store.getQuotaState(18));
    if (path === '/api/quota/catchup-mail') return Response.json(store.getCatchupMail(18));
    if (path === '/api/quota/consume') {
      const req = JSON.parse(init.body);
      const result = store.consumeQuota(18, req.activityKey, req.count);
      return Response.json({ ...result, serverTime: Date.now(), isWeekend: true });
    }
    throw new Error('not a local fixture endpoint');
  });
  let visible, render;
  function Screen({ enabled }) {
    visible = useQuotaState({ enabled, onRollover: (a, b) => dates.push([a, b]) });
    return null;
  }
  await act(async () => {
    render = g.open(Screen, { enabled: true });
  });
  const tick = (ms) =>
    act(async () => {
      t.mock.timers.tick(ms);
    });
  return {
    get q() {
      return visible;
    },
    set override(fn) {
      response = fn;
    },
    tick,
    render,
    calls,
    dates,
    start,
  };
}

test('one midnight refresh grants the next calendar day and preserves the authoritative account clock', async (t) => {
  const s = await calendar(t);
  assert.equal(s.q.status, 'ready');
  assert.equal(s.q.displayDate, '2027-01-01');
  assert.equal(s.q.state.activities.illusion.remaining, 0);
  assert.ok(s.q.catchupMail);
  await s.tick(1000);
  assert.equal(s.q.displayResetInMs, 1000);
  assert.equal(s.q.displayNowMs, s.start + 1000);
  await s.tick(1000);
  await s.tick(399);
  assert.equal(s.q.displayResetInMs, 0);
  assert.equal(s.calls.length, 2);
  await s.tick(1);
  assert.equal(s.q.displayDate, '2027-01-02');
  assert.equal(s.q.state.activities.illusion.remaining, 3);
  assert.deepEqual(s.dates, [['2027-01-01', '2027-01-02']]);
  assert.equal(getAuthoritativeIslandClock().serverDate, '2027-01-02');
  await s.tick(1000);
  assert.equal(s.calls.length, 4);
});

test('logout before the midnight refresh cancels the old timer and falls back to a read-only local clock', async (t) => {
  const s = await calendar(t);
  await s.tick(2000);
  assert.equal(s.q.displayResetInMs, 0);
  s.render({ enabled: false });
  await s.tick(1000);
  assert.equal(s.calls.length, 2);
  assert.equal(s.q.status, 'guest');
  assert.equal(s.q.displayDate, '2027-01-02');
  assert.equal(s.q.state, null);
  assert.equal(s.q.catchupMail, null);
  assert.equal(getAuthoritativeIslandClock().authoritative, false);
  assert.deepEqual(s.dates, []);
});

test('a debit made just after midnight can be the first signal of the new day', async (t) => {
  const s = await calendar(t);
  await s.tick(2000);
  await act(async () => {
    const receipt = await s.q.consume('illusion');
    assert.equal(receipt.activity.remaining, 2);
  });
  assert.equal(s.q.displayDate, '2027-01-02');
  assert.equal(s.q.displayNowMs, s.start + 2000);
  await s.tick(400);
  assert.equal(s.q.state.activities.illusion.remaining, 2);
  assert.deepEqual(s.dates, [['2027-01-01', '2027-01-02']]);
});

test('expired authorization on either a current read or a challenge invalidates the account clock', async (t) => {
  const s = await calendar(t);
  s.override = () => Response.json({ error: 'UNAUTHORIZED', message: '登录失效' }, { status: 401 });
  await act(async () => {
    assert.equal(await s.q.consume('illusion'), null);
  });
  assert.equal(s.q.status, 'guest');
  assert.equal(s.q.busyActivity, null);
  assert.equal(getAuthoritativeIslandClock().authoritative, false);
  await act(async () => {
    await s.q.refresh();
  });
  assert.equal(s.q.status, 'guest');
  assert.equal(s.q.state, null);
  assert.equal(s.q.catchupMail, null);
  assert.equal(s.q.errorMessage, null);
  s.override = null;
  await act(async () => {
    await s.q.refresh();
  });
  assert.equal(s.q.status, 'ready');
  assert.equal(s.q.state.activities.illusion.remaining, 0);
});
