import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../../../src/engine/api.ts';
import { cloud, conflict, refusal, retirement, settle, stamp, success } from './sync-fixture.mjs';

function caught(save) {
  const pet = { ...save.party[0], uid: 'fixture-captured', speciesId: 'bobo', isStarter: false };
  return { ...save, storage: [pet], stats: { ...save.stats, wildCaught: 1 } };
}
const includes = (save) => save.stats.wildCaught >= 1 && save.storage.some((p) => p.uid === 'fixture-captured');

test('a captured pet is not announced until its own receipt survives a lost connection and retry', async (t) => {
  const { sync, replies, sent, save, pending, tick } = cloud(t);
  const slot = caught(save());
  replies.push('offline', success(5));
  let answer;
  const result = sync.confirmCheckpoint(slot, includes).then((ok) => {
    answer = ok;
  });
  await settle();
  assert.equal(answer, undefined);
  assert.equal(sync.getSnapshot().status, 'offline');
  assert.deepEqual(pending(), { 0: { base: 4 } });
  await tick(1999);
  assert.equal(sent.length, 1);
  assert.equal(answer, undefined);
  await tick(1);
  await result;
  assert.equal(answer, true);
  assert.equal(sync.getSnapshot().lastSyncedAt, stamp(5));
  assert.equal(sync.getSnapshot().lastError, null);
  assert.deepEqual(
    sent.map((c) => [c.url, c.method, c.expected, c.keepalive, includes(c.save)]),
    [
      ['/api/save/0', 'PUT', 4, false, true],
      ['/api/save/0', 'PUT', 4, false, true],
    ],
  );
  assert.deepEqual(pending(), {});
  assert.equal(await sync.flushIfDirty(slot), true);
  assert.equal(sent.length, 2);
});

for (const hasPet of [true, false]) {
  test(
    'a newer queued snapshot ' +
      (hasPet ? 'including' : 'missing') +
      ' the pet must prove the receipt by content',
    async (t) => {
      const { sync, replies, save, sent } = cloud(t);
      const gate = Promise.withResolvers();
      replies.push(gate.promise, success(6));
      const inFlight = sync.flushSaveNow(save(8));
      const target = caught(save(9));
      const result = sync.confirmCheckpoint(target, includes);
      sync.scheduleSave(hasPet ? caught(save(13)) : save(13));
      gate.resolve(success(5));
      await settle();
      assert.equal(await inFlight, true);
      assert.equal(await result, hasPet);
      assert.deepEqual(
        sent.map((c) => [c.expected, c.save.pearls]),
        [
          [4, 8],
          [5, 13],
        ],
      );
      assert.equal(includes(sent[1].save), hasPet);
      assert.equal(sync.getSnapshot().versions[0], 6);
    },
  );
}

for (const reason of ['retired', 'denied', 'unauthorized', 'conflict']) {
  test(
    'pending capture closes on a permanent ' + reason + ' response without retrying the write',
    async (t) => {
      const { sync, replies, sent, save, tick } = cloud(t);
      let loggedOut = 0;
      sync.setUnauthorizedHandler(() => loggedOut++);
      const slot = caught(save(24));
      replies.push(
        {
          retired: retirement,
          denied: refusal(422),
          unauthorized: refusal(401),
          conflict: conflict(save(25), 8),
        }[reason],
      );
      assert.equal(await sync.confirmCheckpoint(slot, includes), false);
      assert.equal(sync.hasConflict(), reason === 'conflict');
      assert.equal(sync.isFrozen(), reason === 'retired');
      assert.equal(loggedOut, reason === 'unauthorized' ? 1 : 0);
      await tick(90000);
      assert.equal(sent.length, 1);
      if (reason === 'conflict' || reason === 'retired' || reason === 'unauthorized') {
        assert.equal(await sync.confirmCheckpoint(slot, includes), false);
        assert.equal(sent.length, 1);
      }
    },
  );
}

for (const transition of ['reset', 'freeze', 'disable', 'reload']) {
  test(
    'an unconfirmed capture cannot escape a ' + transition + ' while the first response is pending',
    async (t) => {
      const { sync, save, sent, replies } = cloud(t);
      const gate = Promise.withResolvers();
      replies.push(gate.promise);
      const target = caught(save());
      const result = sync.confirmCheckpoint(target, includes);
      const blocked = sync.flushSaveNow(save(9));
      await settle();
      assert.equal(sent.length, 1);
      if (transition === 'reset') sync.reset();
      if (transition === 'freeze') sync.freeze('another session');
      if (transition === 'reload') sync.setSlotVersion(0, 38);
      if (transition === 'disable') sync.setEnabled(false);
      assert.equal(await result, false);
      gate.resolve(success(5));
      await settle();
      assert.equal(await blocked, false);
      assert.equal(sent.length, 1);
      if (transition === 'reload') assert.equal(sync.getSnapshot().versions[0], 38);
      if (transition === 'reset') assert.deepEqual(sync.getSnapshot().versions, {});
    },
  );
}

test('a retired slot rejects later writes, credits and reactivation until a full account reset', async (t) => {
  const { sync, save, sent, replies, pending } = cloud(t);
  const retired = new ApiError({ status: 412, code: 'SLOT_RETIRED', message: 'fixture retired' });
  assert.equal(sync.handleRetiredSlot(new Error('network'), 0), false);
  assert.equal(
    sync.handleRetiredSlot(new ApiError({ status: 412, code: 'OTHER', message: 'fixture' }), 0),
    false,
  );
  assert.equal(sync.handleRetiredSlot(retired, 0), true);
  assert.equal(sync.getSnapshot().retiredSlot, 0);
  assert.equal(sync.getSnapshot().lastError, 'fixture retired');
  sync.unfreeze();
  sync.setEnabled(true);
  assert.equal(sync.isFrozen(), true);
  assert.equal(sync.handleRetiredSlot(retired, 1), true);
  assert.equal(sync.getSnapshot().retiredSlot, 0);
  const slot = save();
  sync.scheduleSave(slot);
  sync.markLoadedClean(slot);
  sync.raiseConflict({
    slotIndex: 0,
    serverVersion: 5,
    updatedAt: stamp(5),
    serverSave: save(),
    localSave: slot,
  });
  assert.equal(sync.hasConflict(), false);
  assert.equal(await sync.flushSaveNow(slot), false);
  assert.equal(await sync.flushIfDirty(slot), false);
  assert.equal(sync.flushOnUnload(slot), false);
  assert.equal(await sync.syncDeleteSlot(0), false);
  assert.deepEqual(await sync.syncCreateSlot(0, slot), { ok: false, error: 'fixture retired' });
  assert.equal(sync.adoptServerVersion(0, 5, slot), false);
  assert.equal(await sync.resolveConflictOverwriteServer(), null);
  await assert.rejects(sync.runSlotCredit(assert.fail, assert.fail), /稍后再试/);
  assert.deepEqual(sent, []);
  assert.deepEqual(pending(), {});
  sync.reset();
  sync.setEnabled(true);
  replies.push(success(1));
  assert.equal((await sync.syncCreateSlot(0, save(11))).ok, true);
  assert.equal(sync.getSnapshot().retiredSlot, undefined);
  assert.equal(sync.isFrozen(), false);
});

for (const mode of ['same', 'newer', 'empty']) {
  test('late slot retirement does not freeze a replacement with ' + mode + ' pending state', async (t) => {
    const { sync, replies, sent, pending, save, tick } = cloud(t);
    const gate = Promise.withResolvers();
    replies.push(gate.promise);
    const old = sync.flushSaveNow(save(23));
    await settle();
    assert.equal(sync.getSnapshot().status, 'syncing');
    if (mode === 'empty') sync.seedSlotVersions([null, null, null]);
    else sync.setSlotVersion(0, 15);
    if (mode === 'newer') sync.scheduleSave(save(24));
    gate.resolve(retirement);
    assert.equal(await old, false);
    assert.equal(sync.isFrozen(), false);
    assert.equal(sync.getSnapshot().retiredSlot, undefined);
    assert.equal(sync.getSnapshot().status, mode === 'empty' ? 'idle' : 'synced');
    assert.deepEqual(pending(), mode === 'newer' ? { 0: { base: 15 } } : {});
    if (mode === 'newer') replies.push(success(16));
    await tick(6000);
    assert.deepEqual(
      sent.map((s) => [s.expected, s.save.pearls]),
      mode === 'newer'
        ? [
            [4, 23],
            [15, 24],
          ]
        : [[4, 23]],
    );
  });
}

test('ordinary freeze, release and observer removal leave no background write or stale promise', async (t) => {
  const { sync, sent, replies, save, tick } = cloud(t);
  const states = [];
  const stop = sync.subscribe((snapshot) => states.push(snapshot.status));
  sync.scheduleSave(save());
  sync.freeze('  window took over  ');
  assert.equal(sync.getSnapshot().lastError, 'window took over');
  sync.retryNow();
  sync.markOnlineRecovered();
  await tick(60000);
  assert.deepEqual(sent, []);
  sync.unfreeze();
  sync.unfreeze();
  assert.equal(sync.isFrozen(), false);
  assert.equal(await sync.flushIfDirty(), true);
  const seen = states.length;
  stop();
  sync.freeze('   ');
  assert.deepEqual(await sync.syncCreateSlot(0, save()), { ok: false, error: 'SESSION_FROZEN' });
  sync.unfreeze();
  replies.push(success(5));
  assert.equal(await sync.flushSaveNow(save()), true);
  assert.equal(states.length, seen);
  assert.equal(sent.length, 1);
});

test('applyExternalSlotCredit reconciles Race A (WS arrives before in-flight HTTP 409) without raising conflict or losing pearls', async (t) => {
  const { sync, sent, replies, save } = cloud(t);
  const gate = Promise.withResolvers();
  replies.push(gate.promise, success(6));

  let current = { ...save(500), playSeconds: 90 };
  const conflictStatuses = [];
  sync.subscribe((snap) => {
    if (snap.status === 'conflict') conflictStatuses.push(snap.conflict);
  });

  // 1. Background save starts at expectedVersion=4 (simulating 10s playSeconds lazy flush)
  const inFlightSave = sync.flushSaveNow(current);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].expected, 4);

  // 2. Server commits town-mirror +120 pearls first (4 -> 5), and WS receipt arrives before HTTP 409 returns
  const creditPromise = sync.applyExternalSlotCredit(
    { slotIndex: 0, version: 5, pearls: 620, stamps: current.stamps },
    { pearls: 120, stamps: 0 },
    () => current,
    (next) => {
      current = next;
    },
  );

  // 3. In-flight HTTP save hits server and returns 409 VERSION_CONFLICT (serverVersion=5)
  gate.resolve(conflict({ ...save(620), playSeconds: 80 }, 5));
  assert.equal(await inFlightSave, false);
  assert.equal(await creditPromise, 'applied');
  await settle();

  // Zero conflict modal flashed, pearls merged, and follow-up save flushed cleanly at expectedVersion=5 -> 6
  assert.equal(conflictStatuses.length, 0);
  assert.equal(sync.hasConflict(), false);
  assert.equal(current.pearls, 620);
  assert.equal(current.playSeconds, 90);
  assert.equal(sync.getSnapshot().versions[0], 6);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].expected, 5);
  assert.equal(sent[1].save.pearls, 620);
  assert.equal(sent[1].save.playSeconds, 90);
});

test('applyExternalSlotCredit reconciles Race A reverse (HTTP 409 arrives before WS receipt) and auto-clears self-caused credit conflict', async (t) => {
  const { sync, sent, replies, save } = cloud(t);
  let current = { ...save(500), playSeconds: 120 };
  replies.push(conflict({ ...save(620), playSeconds: 110 }, 5), success(6));

  // 1. HTTP save fails with 409 (serverVersion=5) milliseconds before WS pvp_match_end arrives
  assert.equal(await sync.flushSaveNow(current), false);
  assert.equal(sync.hasConflict(), true);

  // 2. WS receipt arrives proving 4 -> 5 was solely this server-authored +120 pearl credit
  const outcome = await sync.applyExternalSlotCredit(
    { slotIndex: 0, version: 5, pearls: 620, stamps: current.stamps },
    { pearls: 120, stamps: 0 },
    () => current,
    (next) => {
      current = next;
    },
  );
  await settle();

  assert.equal(outcome, 'applied');
  assert.equal(sync.hasConflict(), false);
  assert.equal(current.pearls, 620);
  assert.equal(current.playSeconds, 120);
  assert.equal(sync.getSnapshot().versions[0], 6);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].expected, 5);
  assert.equal(sent[1].save.pearls, 620);
});

test('applyExternalSlotCredit reconciles Race B (HTTP 200 lands 4->5, WS version 6 arrives before HTTP 200 returns)', async (t) => {
  const { sync, sent, replies, save } = cloud(t);
  const gate = Promise.withResolvers();
  replies.push(gate.promise, success(7));

  let current = { ...save(500), playSeconds: 70 };
  const inFlightSave = sync.flushSaveNow(current);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].expected, 4);

  // WS arrives with version 6 BEFORE HTTP 200 (version 5) settles
  const creditPromise = sync.applyExternalSlotCredit(
    { slotIndex: 0, version: 6, pearls: 620, stamps: current.stamps },
    { pearls: 120, stamps: 0 },
    () => current,
    (next) => {
      current = next;
    },
  );

  // HTTP 200 returns version 5 -> queued credit wakes up, sees known=5 & receipt=6, adopts version 6!
  gate.resolve(success(5));
  assert.equal(await inFlightSave, true);
  assert.equal(await creditPromise, 'applied');

  assert.equal(sync.hasConflict(), false);
  assert.equal(current.pearls, 620);
  assert.equal(sync.getSnapshot().versions[0], 6);

  // Subsequent save cleanly uses expectedVersion=6 -> 7 with pearls preserved
  current = { ...current, playSeconds: 80 };
  assert.equal(await sync.flushSaveNow(current), true);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].expected, 6);
  assert.equal(sent[1].save.pearls, 620);
});

test('applyExternalSlotCredit never auto-clears a real cross-device 409 conflict when versions skipped', async (t) => {
  const { sync, replies, save } = cloud(t);
  let current = { ...save(500), playSeconds: 60 };
  // Another device bumped 4 -> 5, then a mirror reward bumped 5 -> 6
  replies.push(conflict({ ...save(999), playSeconds: 60 }, 5));
  assert.equal(await sync.flushSaveNow(current), false);
  assert.equal(sync.hasConflict(), true);

  const outcome = await sync.applyExternalSlotCredit(
    { slotIndex: 0, version: 6, pearls: 1119, stamps: current.stamps },
    { pearls: 120, stamps: 0 },
    () => current,
    (next) => {
      current = next;
    },
  );
  assert.equal(outcome, 'stale_or_mismatch');
  assert.equal(sync.hasConflict(), true, 'real cross-device conflict must remain intact');
  assert.equal(current.pearls, 500);
});
