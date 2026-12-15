import assert from 'node:assert/strict';
import { test } from 'node:test';
import { island } from './island.mjs';

const plot = { kind: 'farm_plot', refKey: 'plot_2' };
const egg = { kind: 'egg_hatch', refKey: 'egg:AZ-09' };
const spa = { kind: 'hotspring_soak', refKey: 'pool' };
const start = Date.UTC(2024, 11, 31, 16);

async function garden(t, persistent = false) {
  const f = await island(t, { persistent });
  const owner = f.user();
  const slot = await owner.create();
  const post = (action, item, status = 200, options) =>
    owner.request('timers/' + action, { slotIndex: 0, ...item }, status, { version: slot.version, ...options });
  const list = (kind = '') => owner.request('timers?slotIndex=0&kind=' + kind, undefined, 200, { version: slot.version });
  return { f, owner, slot, post, list };
}

test('growth is server-timed by crop and soak mode and bounded for unknown crops, eggs and pools', async (t) => {
  const { post, list, f } = await garden(t);
  const crops = ['berry_exp', 'pearl_melon', 'iv_peach', 'shiny_herb'].map((cropId) =>
    ({ kind: plot.kind, refKey: cropId, durationMs: 1, meta: { cropId } }));
  const items = [...crops, { ...spa, meta: { speedMode: 'classic10m' }, durationMs: 1 },
    { ...spa, refKey: 'hot', meta: { speedMode: 'fast30s' }, durationMs: 500000 },
    { ...egg, durationMs: 7 }, { ...egg, refKey: 'other', durationMs: 200000 },
    { ...plot, durationMs: 140000 }, { ...plot, refKey: 'cold', durationMs: -1 },
    { ...plot, refKey: 'x', meta: { cropId: 'future' } }, { ...spa, refKey: 'y', durationMs: 99888.99 }];
  const got = await post('batch-start', { items });
  assert.equal(got.serverTime, start);
  assert.deepEqual(got.timers.map((timer) => timer.readyAtMs - start),
    [15000, 20000, 30000, 40000, 600000, 30000, 12000, 180000, 120000, 15000, 30000, 99888]);
  assert.deepEqual(got.timers.map(({ kind, refKey, meta, slotIndex, claimedAt, startedAtMs }) =>
    ({ kind, refKey, meta, slotIndex, claimedAt, startedAtMs })), items.map(({ kind, refKey, meta = {} }) =>
    ({ kind, refKey, meta, slotIndex: 0, claimedAt: null, startedAtMs: start })));
  assert.deepEqual((await list()).timers, got.timers);
  assert.deepEqual((await list(egg.kind)).timers, got.timers.slice(6, 8));
  f.tick(111);
  const replaced = await post('start', { ...egg, refKey: '  ' + egg.refKey + '  ', meta: null, durationMs: null });
  assert.deepEqual(replaced.timer, { ...got.timers[6], startedAtMs: start + 111, readyAtMs: start + 12111 });
  assert.equal((await list()).timers.length, 12);
});

test('claim at the exact millisecond succeeds once, a mixed batch reports skips and claims survive restart', async (t) => {
  const { f, post, owner, list } = await garden(t, true);
  const missing = { ...egg, refKey: 'missing' };
  const { timers } = await post('batch-start', { items: [egg, plot, spa] });
  assert.equal((await post('claim', missing, 404)).error, 'TIMER_NOT_FOUND');
  f.tick(11999);
  const early = await post('claim', egg, 409);
  assert.equal(early.error, 'TIMER_NOT_READY');
  assert.equal(early.remainingMs, 1);
  assert.equal(early.serverTime, start + 11999);
  f.tick(1);
  const [one, two] = await Promise.all([post('claim', egg, [200, 409]), post('claim', egg, [200, 409])]);
  assert.deepEqual([one, two].find((r) => r.ok)?.timer, { ...timers[0], claimedAt: new Date(start + 12000).toISOString() });
  assert.equal([one, two].find((r) => r.error)?.error, 'TIMER_ALREADY_CLAIMED');
  const batch = await post('batch-claim', { items: [egg, plot, missing] });
  assert.deepEqual(batch.skipped, [
    { ...egg, reason: 'ALREADY_CLAIMED' }, { ...plot, reason: 'NOT_READY', remainingMs: 18000 },
    { ...missing, reason: 'NOT_FOUND' },
  ]);
  assert.deepEqual(batch.timers, []);
  assert.deepEqual(await post('cancel', spa), { ok: true });
  assert.deepEqual(await post('cancel', egg), { ok: true });
  assert.deepEqual((await list()).timers, [timers[1]]);
  f.tick(18000);
  const result = await post('batch-claim', { items: [plot, spa, plot] });
  assert.deepEqual(result.timers, [{ ...timers[1], claimedAt: new Date(start + 30000).toISOString() }]);
  assert.deepEqual(result.skipped, [{ ...spa, reason: 'NOT_FOUND' }, { ...plot, reason: 'ALREADY_CLAIMED' }]);
  await f.restart();
  assert.deepEqual((await list()).timers, []);
  assert.equal((await post('claim', plot, 409)).error, 'TIMER_ALREADY_CLAIMED');
  assert.equal((await post('claim', egg, 409)).error, 'TIMER_ALREADY_CLAIMED');
  assert.equal((await post('claim', spa, 404)).error, 'TIMER_NOT_FOUND');
  assert.equal((await owner.read()).version, 1);
});

test('one voucher accelerates a growing item once and is restored if the clock update fails', async (t) => {
  const { f, post, list } = await garden(t);
  const db = f.db.getRawDb();
  assert.equal((await post('speedup', egg, 404)).error, 'TIMER_NOT_FOUND');
  const { timers } = await post('batch-start', { items: [egg, plot] });
  const denied = await post('speedup', egg, 409);
  assert.equal(denied.error, 'INSUFFICIENT_VOUCHERS');
  assert.equal(denied.voucherBalance, 0);
  db.exec("INSERT INTO user_quota_wallets(user_id,voucher_balance,updated_at) VALUES (1,1,'')");
  db.exec("CREATE TEMP TRIGGER fail_ready BEFORE UPDATE OF ready_at_ms ON user_timers BEGIN SELECT RAISE(ABORT, 'blocked'); END");
  assert.throws(() => f.db.speedupUserTimer(1, 0, egg.kind, egg.refKey, 1), /blocked/);
  db.exec('DROP TRIGGER fail_ready');
  assert.deepEqual((await list()).timers, timers);
  assert.equal(db.prepare('SELECT voucher_balance AS v FROM user_quota_wallets WHERE user_id=1').get().v, 1);
  f.tick(75);
  assert.deepEqual(await post('speedup', egg), { ok: true, timer: { ...timers[0], readyAtMs: start + 75 },
    serverTime: start + 75, vouchersSpent: 1, voucherBalance: 0 });
  assert.equal((await post('speedup', egg, 409)).error, 'TIMER_ALREADY_READY');
  assert.equal((await post('claim', egg)).timer.claimedAt, new Date(start + 75).toISOString());
  assert.equal((await post('speedup', egg, 409)).error, 'TIMER_ALREADY_CLAIMED');
  assert.equal((await post('speedup', plot, 409)).error, 'INSUFFICIENT_VOUCHERS');
  f.tick(29925);
  assert.equal((await post('speedup', plot, 409)).error, 'TIMER_ALREADY_READY');
  assert.deepEqual((await list()).timers, [timers[1]]);
});

test('a timer cannot be fetched or consumed by another account, slot or retired version', async (t) => {
  const { f, post, owner, list } = await garden(t);
  const second = f.user(2);
  await second.create();
  await owner.create(1);
  const { timer } = await post('start', plot);
  for (const [actor, slotIndex] of [[owner, 1], [second, 0]]) {
    assert.deepEqual((await actor.request('timers?slotIndex=' + slotIndex)).timers, []);
    assert.equal((await actor.request('timers/claim', { ...plot, slotIndex }, 404)).error, 'TIMER_NOT_FOUND');
    await actor.request('timers/cancel', { ...plot, slotIndex });
  }
  for (const path of ['start', 'batch-start', 'claim', 'batch-claim', 'speedup', 'cancel']) {
    assert.equal((await post(path, { ...plot, items: [plot] }, 412, { version: 2 })).error, 'SLOT_RETIRED');
    assert.equal((await post(path, { ...plot, items: [plot] }, 401, f.guest)).error, 'UNAUTHORIZED');
  }
  assert.deepEqual((await list()).timers, [timer]);
  assert.equal((await owner.request('timers?slotIndex=0', undefined, 401, f.guest)).error, 'UNAUTHORIZED');
  assert.equal((await owner.request('timers?slotIndex=0', undefined, 412, { version: 'bad' })).error, 'SLOT_RETIRED');
});

test('bad timer requests fail atomically and do not create a partial garden', async (t) => {
  const { post, owner, list } = await garden(t);
  assert.equal((await owner.request('timers', undefined, 400)).error, 'INVALID_SLOT');
  assert.equal((await owner.request('timers?slotIndex=0&kind=none', undefined, 400)).error, 'INVALID_TIMER_KIND');
  for (const path of ['start', 'batch-start', 'claim', 'batch-claim', 'speedup', 'cancel']) {
    assert.equal((await post(path, { slotIndex: 3 }, 400)).error, 'INVALID_SLOT');
    if (path.startsWith('batch-')) {
      for (const items of [undefined, [], Array(13).fill(egg)]) {
        assert.equal((await post(path, { items }, 400)).error, 'INVALID_ITEMS');
      }
      for (const value of [0, [], null]) {
        assert.equal((await post(path, { items: [egg, value] }, 400)).error, 'INVALID_TIMER_ITEM');
      }
    }
    for (const [bad, error] of [[{}, 'INVALID_TIMER_KIND'], [{ ...egg, refKey: ' ' }, 'INVALID_REF_KEY'],
      [{ ...plot, refKey: 0 }, 'INVALID_REF_KEY'], [{ ...spa, refKey: 'a'.repeat(65) }, 'INVALID_REF_KEY']]) {
      const item = path.startsWith('batch-') ? { items: [plot, bad] } : bad;
      const code = path === 'speedup' && bad.kind === spa.kind ? 'INVALID_TIMER_KIND' : error;
      assert.equal((await post(path, item, 400)).error, code);
    }
  }
  for (const meta of ['x', []]) assert.equal((await post('start', { ...plot, meta }, 400)).error, 'INVALID_META');
  assert.equal((await post('start', { ...egg, durationMs: '15000' }, 400)).error, 'INVALID_DURATION');
  assert.deepEqual((await list()).timers, []);
  assert.equal((await post('start', { ...plot, refKey: 'x'.repeat(64) })).timer.refKey.length, 64);
});

test('SQLite strips malformed metadata, enforces byte limits and rolls back a rejected second item', async (t) => {
  const { f } = await garden(t);
  const db = f.db;
  const startItems = (...items) => db.startUserTimers(1, 0, items, 1).timers;
  assert.deepEqual(startItems(), []);
  assert.throws(() => startItems(plot, { ...egg, refKey: '/' }), /Invalid timer refKey/);
  assert.deepEqual(db.listUserTimers(1, 0), []);
  const atLimit = { x: 'a'.repeat(504) };
  for (const meta of [{ x: 'a'.repeat(505) }, { x: '灯'.repeat(169) }, { x: 1n }, [], null,
    ...[undefined, false, [], null].map((value) => ({ toJSON: () => value }))]) {
    assert.deepEqual(startItems({ ...egg, meta })[0].meta, {});
  }
  const [kept] = startItems({ ...plot, meta: atLimit, durationMs: NaN });
  assert.deepEqual(kept.meta, atLimit);
  assert.equal(kept.readyAtMs, start + 30000);
  const row = db.getRawDb().prepare('UPDATE user_timers SET meta_json = ? WHERE id = ?');
  for (const invalid of ['{', '[]', 'null', '5', '']) {
    row.run(invalid, kept.id);
    assert.deepEqual(db.listUserTimers(1, 0, plot.kind)[0].meta, {});
  }
  assert.deepEqual(db.listUserTimers(-1, 0), []);
  assert.deepEqual(db.listUserTimers(1.5, 0), []);
  assert.equal(db.claimUserTimer(1, 0, egg.kind, '').error, 'TIMER_NOT_FOUND');
  assert.equal(db.speedupUserTimer(1, 0, plot.kind, '#').error, 'TIMER_NOT_FOUND');
  db.cancelUserTimer(1, 0, egg.kind, ' ');
  assert.deepEqual(db.batchClaimUserTimers(1, 0, [{ kind: egg.kind }, { ...egg, refKey: '?' }]).skipped,
    ['', '?'].map((refKey) => ({ kind: egg.kind, refKey, reason: 'NOT_FOUND' })));
  assert.equal(db.listUserTimers(1, 0).length, 2);
});

test('an ignored or rejected SQLite claim cannot be presented to the player as a harvest', async (t) => {
  const { f, post, list } = await garden(t);
  const { timers } = await post('batch-start', { items: [egg, plot] });
  f.tick(30000);
  const raw = f.db.getRawDb();
  raw.exec('CREATE TEMP TRIGGER ignored BEFORE UPDATE OF claimed_at ON user_timers BEGIN SELECT RAISE(IGNORE); END');
  assert.equal((await post('claim', egg, 409)).error, 'TIMER_ALREADY_CLAIMED');
  assert.deepEqual((await post('batch-claim', { items: [egg] })).skipped, [{ ...egg, reason: 'ALREADY_CLAIMED' }]);
  raw.exec('DROP TRIGGER ignored');
  raw.exec("CREATE TEMP TRIGGER fail_claim BEFORE UPDATE OF claimed_at ON user_timers WHEN OLD.kind='farm_plot' BEGIN SELECT RAISE(ABORT,'blocked'); END");
  assert.throws(() => f.db.batchClaimUserTimers(1, 0, [egg, plot]), /blocked/);
  assert.deepEqual((await list()).timers, timers);
});
