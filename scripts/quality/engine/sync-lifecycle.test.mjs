import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloud, settle, success, conflict, refusal, retirement } from './sync-fixture.mjs';

test('retry delays double up to thirty seconds and never erase newer progress', async (t) => {
  const { sync, replies, sent, save, tick, pending } = cloud(t);
  const delays = [2000, 4000, 8000, 16000, 30000, 30000];
  replies.push('offline', refusal(408), refusal(429), refusal(500), refusal(503), refusal(504), success(5));
  assert.equal(await sync.flushSaveNow(save(11)), false);
  for (const [i, wait] of delays.entries()) {
    assert.equal(sync.getSnapshot().status, 'offline');
    assert.deepEqual(pending(), { 0: { base: 4 } });
    if (i === 2) sync.scheduleSave(save(62), { lazy: true });
    await tick(wait - 1);
    assert.equal(sent.length, i + 1);
    await tick(1);
    assert.equal(sent.length, i + 2);
  }
  assert.deepEqual(
    sent.map((c) => c.save.pearls),
    [11, 11, 11, 62, 62, 62, 62],
  );
  assert.deepEqual(pending(), {});
  assert.equal(sync.getSnapshot().status, 'synced');
  await tick(120000);
  assert.equal(sent.length, 7);
});

test('a retry preempts a lazy walk but does not postpone an earlier regular update', async (t) => {
  const { sync, replies, sent, save, tick } = cloud(t);
  const gate = Promise.withResolvers();
  replies.push(gate.promise, success(5));
  const first = sync.flushSaveNow(save(10));
  sync.scheduleSave(save(11), { lazy: true });
  gate.resolve('offline');
  assert.equal(await first, false);
  await tick(1999);
  assert.equal(sent.length, 1);
  await tick(1);
  assert.equal(sent[1].save.pearls, 11);
  const second = Promise.withResolvers();
  replies.push(second.promise, success(6));
  const pending = sync.flushSaveNow(save(12));
  await tick(4100);
  sync.scheduleSave(save(13));
  second.resolve('offline');
  assert.equal(await pending, false);
  await tick(1199);
  assert.equal(sent.length, 3);
  await tick(1);
  assert.equal(sent[3].save.pearls, 13);
});

test('movement, real progress and online recovery use the latest snapshot with the last confirmed version', async (t) => {
  const { sync, replies, sent, save, tick } = cloud(t);
  sync.markOnlineRecovered();
  sync.retryNow();
  const clean = save(10);
  sync.markLoadedClean(clean);
  assert.equal(sync.flushOnUnload(clean), false);
  assert.equal(await sync.flushSaveNow(clean), true);
  const first = save(20);
  sync.scheduleSave(first, { lazy: true });
  sync.markLoadedClean(first);
  await tick(500);
  sync.scheduleSave(save(21));
  sync.scheduleSave(save(22));
  sync.scheduleSave(save(23), { lazy: true });
  replies.push('offline', success(5), success(6));
  await tick(1199);
  assert.equal(sent.length, 0);
  await tick(1);
  assert.equal(sent[0].save.pearls, 23);
  sync.markOnlineRecovered();
  await settle();
  assert.equal(sync.getSnapshot().status, 'synced');
  sync.scheduleSave(save(24));
  await tick(4999);
  assert.equal(sent.length, 2);
  await tick(1);
  assert.deepEqual(
    sent.map((c) => [c.expected, c.save.pearls]),
    [
      [4, 23],
      [4, 23],
      [5, 24],
    ],
  );
  await tick(60000);
  assert.equal(sent.length, 3);
});

test('loss of account authority rejects queued saves, cancels timers and keeps a pending marker before re-login', async (t) => {
  const { sync, replies, sent, save, tick, pending } = cloud(t);
  const gate = Promise.withResolvers();
  replies.push(gate.promise);
  let expired = 0;
  sync.setUnauthorizedHandler(() => expired++);
  const first = sync.flushSaveNow(save(2));
  sync.scheduleSave(save(3));
  const waiting = sync.flushSaveNow(save(4));
  gate.resolve(refusal(401));
  assert.deepEqual(await Promise.all([first, waiting]), [false, false]);
  assert.equal(expired, 1);
  assert.deepEqual(pending(), { 0: { base: 4 } });
  sync.scheduleSave(save(10));
  sync.retryNow();
  sync.markOnlineRecovered();
  await tick(120000);
  assert.equal(sent.length, 1);
  assert.equal(sync.getSnapshot().status, 'offline');
  sync.setEnabled(true);
  sync.markOnlineRecovered();
  assert.equal(sync.getSnapshot().status, 'idle');
  assert.equal(sync.getSnapshot().lastError, null);
  assert.equal(await sync.flushIfDirty(), true);
  assert.equal(sent.length, 1);
});

test('hidden-tab and page-exit handlers send a single keepalive and detach without leaking callbacks', async (t) => {
  const { sync, save, win, doc, replies, sent, pending } = cloud(t);
  let latest = save(17),
    allowed = false,
    reads = 0;
  const off = sync.attachLifecycleFlush(
    () => {
      reads++;
      return latest;
    },
    () => allowed,
  );
  for (const [target, event] of [
    [doc, 'visibilitychange'],
    [win, 'pagehide'],
    [win, 'beforeunload'],
  ])
    assert.equal(target.count(event), 1);
  doc.dispatch('visibilitychange');
  win.dispatch('beforeunload');
  assert.equal(reads, 0);
  allowed = true;
  doc.dispatch('visibilitychange');
  assert.equal(reads, 0);
  const gate = Promise.withResolvers();
  replies.push(gate.promise);
  doc.visibilityState = 'hidden';
  doc.dispatch('visibilitychange');
  win.dispatch('pagehide');
  win.dispatch('beforeunload');
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].keepalive, true);
  assert.deepEqual(pending(), { 0: { base: 4 } });
  gate.resolve(success(5));
  await settle();
  assert.equal(sync.getSnapshot().versions[0], 5);
  win.dispatch('pagehide');
  await settle();
  assert.equal(sent.length, 1);
  latest = save(18);
  replies.push(success(6));
  win.dispatch('beforeunload');
  await settle();
  assert.deepEqual(
    sent.map((c) => [c.expected, c.keepalive, c.save.pearls]),
    [
      [4, true, 17],
      [5, true, 18],
    ],
  );
  assert.deepEqual(pending(), {});
  off();
  latest = save(19);
  for (const [target, event] of [
    [doc, 'visibilitychange'],
    [win, 'pagehide'],
    [win, 'beforeunload'],
  ]) {
    assert.equal(target.count(event), 0);
    target.dispatch(event);
  }
  assert.equal(sent.length, 2);
});

test('a pending keepalive cannot displace a newer snapshot created while a tab is closing', async (t) => {
  const { sync, replies, sent, save, pending, tick } = cloud(t);
  const gate = Promise.withResolvers();
  replies.push(gate.promise, success(6));
  sync.scheduleSave(save(44), { lazy: true });
  assert.equal(sync.flushOnUnload(), true);
  await settle();
  sync.scheduleSave(save(45));
  sync.flushOnUnload();
  await settle();
  assert.equal(sent.length, 1);
  gate.resolve(success(5));
  await settle();
  assert.deepEqual(pending(), { 0: { base: 5 } });
  await tick(1200);
  assert.deepEqual(
    sent.map((c) => [c.expected, c.keepalive, c.save.pearls]),
    [
      [4, true, 44],
      [5, false, 45],
    ],
  );
});

for (const response of ['offline', 'conflict', 'expired', 'retired', 'freeze', 'reset', 'reset-failure']) {
  test(
    'page-exit write survives ' + response + ' without claiming another session’s acknowledgement',
    async (t) => {
      const { sync, save, replies, sent, pending, tick } = cloud(t);
      const gate = Promise.withResolvers();
      replies.push(gate.promise);
      let expired = 0;
      sync.setUnauthorizedHandler(() => expired++);
      const complete = sync.flushSave(save(10), { keepalive: true });
      if (response === 'freeze') sync.freeze();
      if (response.startsWith('reset')) sync.reset();
      gate.resolve(
        {
          offline: 'offline',
          conflict: conflict(save(42), 12),
          expired: refusal(401),
          retired: retirement,
          freeze: success(5),
          reset: success(5),
          'reset-failure': 'offline',
        }[response],
      );
      assert.equal(await complete, false);
      assert.equal(sync.hasConflict(), response === 'conflict');
      assert.equal(sync.isFrozen(), response === 'retired' || response === 'freeze');
      assert.equal(expired, response === 'expired' ? 1 : 0);
      if (response === 'offline') {
        assert.deepEqual(pending(), { 0: { base: 4 } });
        replies.push(success(5));
      }
      await tick(60000);
      assert.equal(sent.length, response === 'offline' ? 2 : 1);
      if (response === 'offline') assert.equal(sent[1].keepalive, false);
      else assert.notEqual(sync.getSnapshot().versions[0], 5);
    },
  );
}

test('a save credit and ordinary updates are serialized, with a confirmed balance uploaded next', async (t) => {
  const { sync, replies, sent, save, tick } = cloud(t);
  const gate = Promise.withResolvers();
  const observed = [];
  const first = sync.runSlotCredit(
    () => gate.promise,
    (reward) => {
      const next = save(30 + reward);
      observed.push(sync.adoptServerVersion(0, 5, next));
    },
  );
  sync.scheduleSave(save(30));
  await tick(1200);
  assert.equal(sent.length, 0);
  await assert.rejects(sync.runSlotCredit(assert.fail, assert.fail), /稍后再试/);
  replies.push(success(6));
  gate.resolve(18);
  assert.equal(await first, 18);
  await settle();
  assert.deepEqual(observed, [true]);
  assert.deepEqual(
    sent.map((c) => [c.expected, c.save.pearls]),
    [[5, 48]],
  );
  await tick(5000);
  assert.equal(sent.length, 1);
});

test('a timed-out credit cannot apply late and the next request may succeed', async (t) => {
  const { sync, tick } = cloud(t);
  const gate = Promise.withResolvers(),
    applied = [];
  const pending = sync.runSlotCredit(
    () => gate.promise,
    (x) => applied.push(x),
  );
  const rejected = assert.rejects(pending, /超时/);
  await tick(14999);
  assert.deepEqual(applied, []);
  await tick(1);
  await rejected;
  gate.resolve(51);
  await settle();
  assert.deepEqual(applied, []);
  assert.equal(
    await sync.runSlotCredit(
      async () => 18,
      (n) => applied.push(n),
    ),
    18,
  );
  assert.deepEqual(applied, [18]);
});

for (const moment of ['before', 'after']) {
  test('session reset ' + moment + ' sending the credit makes the old receipt unusable', async (t) => {
    const { sync } = cloud(t);
    const gate = Promise.withResolvers();
    let calls = 0;
    const pending = sync.runSlotCredit(() => {
      calls++;
      return gate.promise;
    }, assert.fail);
    const rejected = assert.rejects(pending, /切换/);
    if (moment === 'after') await settle();
    sync.reset();
    sync.setEnabled(true);
    gate.resolve(42);
    await rejected;
    assert.equal(calls, moment === 'before' ? 0 : 1);
  });
}

test('non-browser callers retain their dirty save and may retry explicitly without lifecycle hooks', async (t) => {
  const { sync, save, replies, sent, tick } = cloud(t, { browser: false });
  sync.attachLifecycleFlush(assert.fail, assert.fail)();
  sync.scheduleSave(save(42));
  await tick(60000);
  assert.equal(sent.length, 0);
  replies.push('offline', success(5));
  assert.equal(await sync.flushSaveNow(), false);
  await tick(60000);
  assert.equal(sent.length, 1);
  sync.retryNow();
  await settle();
  assert.equal(sync.getSnapshot().versions[0], 5);
});
