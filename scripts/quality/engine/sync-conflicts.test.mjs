import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloud, stamp, success, conflict, refusal, retirement, settle, summary } from './sync-fixture.mjs';

const problem = (localSave, serverSave, serverVersion = 8, base = 4) => ({
  slotIndex: localSave.slotIndex,
  localSave,
  serverSave,
  serverVersion,
  updatedAt: stamp(serverVersion),
  localBaseVersion: base,
});

test('returning to role selection keeps the pending base and only dismisses the matching conflict', async (t) => {
  const { sync, save, pending, tracker, sent } = cloud(t, { track: false });
  const local = save();
  sync.scheduleSave(local);
  sync.setPendingStore(tracker);
  assert.deepEqual(pending(), { 0: { base: 4 } });
  sync.raiseConflict(problem(local, save(12)));
  assert.ok(sync.hasConflict());
  assert.equal(sync.hasConflict(1), false);
  assert.equal(sync.adoptServerVersion(0, 5), false);
  assert.equal(sync.adoptServerVersion(1, 7), true);
  sync.markLoadedClean(local);
  sync.dismissConflict(1);
  assert.equal(sync.hasConflict(0), true);
  assert.equal(await sync.flushSaveNow(local), false);
  assert.equal(sync.flushOnUnload(), false);
  sync.dismissConflict(0);
  assert.equal(sync.getSnapshot().status, 'idle');
  assert.deepEqual(pending(), { 0: { base: 4 } });
  sync.dismissConflict();
  assert.equal(sync.resolveConflictUseServer(), null);
  assert.equal(await sync.resolveConflictOverwriteServer(), null);
  assert.deepEqual(sent, []);
});

test('unexpectedly adopting the cloud generation never relabels an older local conflict as current', async (t) => {
  const { sync, save, tracker, pending } = cloud(t);
  const local = save(17);
  sync.setSlotVersion(0, 9);
  tracker.mark(0, 3);
  sync.raiseConflict(problem(local, save(10), 9, 9));
  sync.scheduleSave(local);
  assert.deepEqual(pending(), { 0: { base: 3 } });
  sync.dismissConflict();
  const unversioned = problem(local, save(15), 9);
  delete unversioned.localBaseVersion;
  sync.raiseConflict(unversioned);
  assert.equal(sync.getSnapshot().versions[0], undefined);
  sync.dismissConflict();
  sync.setSlotVersion(0, 9);
  sync.raiseConflict(problem(local, save(14), 11, null));
  assert.equal(sync.getSnapshot().versions[0], undefined);
  assert.equal(sync.getSnapshot().conflict.localBaseVersion, null);
});

test('choosing cloud retires older snapshots and prohibits their accidental resubmission at the newer version', async (t) => {
  const { sync, replies, save, sent, pending } = cloud(t);
  const remote = save(72),
    local = save(31),
    late = save(38);
  replies.push(conflict(remote, 7));
  assert.equal(await sync.flushSaveNow(local), false);
  const active = sync.getSnapshot().conflict;
  assert.deepEqual([active.slotIndex, active.serverVersion, active.localBaseVersion], [0, 7, 4]);
  sync.scheduleSave(late);
  assert.deepEqual(pending(), { 0: { base: 4 } });
  const adopted = sync.resolveConflictUseServer();
  assert.equal(adopted.pearls, 72);
  assert.equal(sync.getSnapshot().lastSyncedAt, stamp(7));
  assert.equal(sync.getSnapshot().versions[0], 7);
  assert.deepEqual(pending(), {});
  for (const stale of [local, late, adopted]) assert.equal(await sync.flushSaveNow(stale), true);
  assert.equal(sent.length, 1);
  sync.raiseConflict(problem(save(), remote, 8, 7));
  sync.dismissConflict();
  assert.equal(sync.getSnapshot().status, 'synced');
});

test('local conflict resolution writes only its own slot using the exact observed server version and follows up newer progress', async (t) => {
  const { sync, replies, save, sent, pending, tick } = cloud(t);
  sync.raiseConflict(problem(save(33), save(36)));
  sync.scheduleSave(save(65));
  const gate = Promise.withResolvers();
  replies.push(gate.promise, success(10));
  const resolution = sync.resolveConflictOverwriteServer(save(121, 1));
  assert.equal(sent[0].save.pearls, 65);
  sync.scheduleSave(save(71));
  gate.resolve(success(9));
  assert.equal((await resolution).pearls, 65);
  assert.deepEqual(pending(), { 0: { base: 9 } });
  await tick(1200);
  assert.deepEqual(
    sent.map((c) => [c.expected, c.save.slotIndex, c.save.pearls]),
    [
      [8, 0, 65],
      [9, 0, 71],
    ],
  );
  assert.equal(sync.getSnapshot().versions[0], 10);
  assert.deepEqual(pending(), {});
});

test('a second conflict needs a new choice and never reuses a stale receipt', async (t) => {
  const { sync, replies, save, sent } = cloud(t);
  sync.raiseConflict(problem(save(72), save(60)));
  const preferred = save(86);
  replies.push(conflict(save(105), 12), success(13));
  assert.equal(await sync.resolveConflictOverwriteServer(preferred), null);
  const fresh = sync.getSnapshot().conflict;
  assert.deepEqual(
    [fresh.serverVersion, fresh.localBaseVersion, fresh.localSave.pearls, fresh.serverSave.pearls],
    [12, 8, 86, 105],
  );
  assert.equal(sync.getSnapshot().status, 'conflict');
  assert.equal((await sync.resolveConflictOverwriteServer(preferred)).pearls, 86);
  assert.equal(sync.hasConflict(), false);
  assert.deepEqual(
    sent.map((c) => [c.expected, c.save.pearls]),
    [
      [8, 86],
      [12, 86],
    ],
  );
});

for (const result of ['401', 'retired', 'offline', 'reset', 'reset-failure']) {
  test('conflict resolution abandons late responses and handles ' + result, async (t) => {
    const { sync, save, replies } = cloud(t);
    const gate = Promise.withResolvers();
    sync.raiseConflict(problem(save(42), save(65)));
    let unauthorized = false;
    sync.setUnauthorizedHandler(() => (unauthorized = true));
    replies.push(gate.promise);
    const overwrite = sync.resolveConflictOverwriteServer();
    if (result.startsWith('reset')) sync.reset();
    gate.resolve(
      {
        401: refusal(401),
        retired: retirement,
        offline: 'offline',
        reset: success(9),
        'reset-failure': 'offline',
      }[result],
    );
    assert.equal(await overwrite, null);
    assert.equal(unauthorized, result === '401');
    assert.equal(sync.isFrozen(), result === 'retired');
    assert.equal(sync.hasConflict(), result === 'offline');
    if (result.startsWith('reset')) assert.deepEqual(sync.getSnapshot().versions, {});
    else assert.equal(sync.getSnapshot().versions[0], 4);
  });
}

test('a server credit advances a dirty save by one version, never skips progress and cannot overwrite a different slot', async (t) => {
  const { sync, save, replies, sent, tick, pending } = cloud(t, { seed: null });
  assert.equal(sync.adoptServerVersion(0, NaN), false);
  assert.equal(sync.adoptServerVersion(0, -1), false);
  assert.equal(sync.adoptServerVersion(0, 4), true);
  assert.equal(sync.getSnapshot().status, 'synced');
  assert.equal(sync.adoptServerVersion(0, 3), false);
  assert.equal(sync.getSnapshot().versions[0], 4);
  assert.equal(sync.adoptServerVersion(0, 6, save(200)), false);
  sync.scheduleSave(save(13));
  assert.equal(sync.adoptServerVersion(0, 5, save(33)), true);
  assert.deepEqual(pending(), { 0: { base: 5 } });
  assert.equal(sync.adoptServerVersion(2, 6, save(99, 1)), true);
  replies.push(success(6));
  await tick(1200);
  assert.deepEqual(
    sent.map((c) => [c.expected, c.save.pearls]),
    [[5, 33]],
  );
  assert.deepEqual(pending(), {});
  const clean = save(34);
  assert.equal(sync.adoptServerVersion(0, 7, clean), true);
  assert.equal(await sync.flushIfDirty(clean), true);
  assert.equal(sent.length, 1);
});

test('an old losing response only gets one automatic retry when serverWriteId + hash match this tab', async (t) => {
  const { sync, save, replies, sent } = cloud(t);
  // updatedAt match alone must NOT auto-claim
  const plain = save(13);
  replies.push(conflict(plain, 5));
  assert.equal(await sync.flushSaveNow(plain), false);
  assert.equal(sync.getSnapshot().status, 'conflict');
  assert.equal(sync.getSnapshot().conflict.localBaseVersion, 4);
  sync.resolveConflictUseServer();

  // Binary upload with matching (serverWriteId, serverWriteHash) gets at most one automatic retry
  sync.setBinaryProtocolEnabled(true);
  const step = save(14);
  const origFetch = globalThis.fetch;
  let dynamicMode = 'double-conflict';
  globalThis.fetch = async (url, init) => {
    const h = new Headers(init.headers);
    const id = h.get('x-client-write-id');
    const hash = h.get('x-state-hash');
    if (dynamicMode === 'double-conflict' && id && hash) {
      const nextVer = sent.length === 1 ? 6 : 7;
      replies.push(conflict(step, nextVer, { serverWriteId: id, serverWriteHash: hash }));
    } else if (dynamicMode === 'recover-once' && id && hash) {
      dynamicMode = 'pass';
      replies.push(conflict(recovered, 8, { serverWriteId: id, serverWriteHash: hash }), success(9));
    }
    return origFetch(url, init);
  };
  assert.equal(await sync.flushSaveNow(step), false);
  assert.equal(sync.getSnapshot().status, 'conflict');
  assert.equal(sync.getSnapshot().conflict.localBaseVersion, 6);
  assert.deepEqual(
    sent.map((c) => c.expected),
    [4, 5, 6],
  );
  sync.resolveConflictUseServer();
  const recovered = save(21);
  dynamicMode = 'recover-once';
  assert.equal(await sync.flushSaveNow(recovered), true);
  assert.deepEqual(
    sent.map((c) => c.expected),
    [4, 5, 6, 7, 8],
  );
  assert.equal(sync.getSnapshot().versions[0], 9);
});

test('recent-write recognition is bounded to 24 entries and evicts oldest writeIds', async (t) => {
  const { sync, save, replies, sent } = cloud(t);
  sync.setBinaryProtocolEnabled(true);
  const samples = Array.from({ length: 25 }, (_, i) => save(10 + i));
  for (const [i, slot] of samples.entries()) {
    replies.push(success(5 + i));
    assert.equal(await sync.flushSaveNow(slot), true);
  }
  // When save(36) is sent, recentTabWrites records its writeId (26th total), evicting #0 and #1 while keeping #2..#25
  const evictedCall = sent[0];
  const retainedCall = sent[2];
  replies.push(
    conflict(samples[2], 31, { serverWriteId: retainedCall.writeId, serverWriteHash: retainedCall.stateHash }),
    success(32),
    conflict(samples[0], 33, { serverWriteId: evictedCall.writeId, serverWriteHash: evictedCall.stateHash }),
  );
  assert.equal(await sync.flushSaveNow(save(36)), true);
  assert.equal(await sync.flushSaveNow(save(37)), false);
  assert.equal(sync.getSnapshot().conflict.serverVersion, 33);
  assert.equal(sent.length, 28);
});

test('a create collision never auto-adopts an occupied role even if the failed creation sent its timestamp', async (t) => {
  const { sync, replies, sent, save, pending } = cloud(t, { seed: null });
  const slot = save(7, 1);
  replies.push('offline', conflict(slot, 3));
  assert.equal((await sync.syncCreateSlot(1, slot)).ok, false);
  assert.deepEqual(pending(), { 1: { base: 0 } });
  assert.equal(await sync.flushSaveNow(slot), false);
  assert.equal(sync.hasConflict(1), true);
  assert.deepEqual(
    sent.map((c) => c.expected),
    [0, 0],
  );
});

for (const outcome of ['conflict', '401', 'retired', 'reset', 'reset-offline', 'disabled']) {
  test('creating a role handles ' + outcome + ' without uploading some other identity', async (t) => {
    const { sync, sent, save, replies, tick } = cloud(t, { seed: null });
    const gate = Promise.withResolvers();
    const role = save(28, 2);
    if (outcome === 'disabled') sync.setEnabled(false);
    let expired = 0;
    sync.setUnauthorizedHandler(() => expired++);
    replies.push(gate.promise);
    const created = sync.syncCreateSlot(2, role);
    if (outcome.startsWith('reset')) sync.reset();
    gate.resolve(
      {
        conflict: conflict(save(52, 2), 6),
        401: refusal(401),
        retired: retirement,
        reset: success(3),
        'reset-offline': 'offline',
        disabled: 'offline',
      }[outcome],
    );
    const result = await created;
    assert.equal(result.ok, false);
    assert.equal(expired, outcome === '401' ? 1 : 0);
    assert.equal(sync.isFrozen(), outcome === 'retired');
    assert.equal(sync.hasConflict(2), outcome === 'conflict');
    if (outcome === 'conflict') {
      assert.equal(result.conflict.localBaseVersion, 0);
      assert.equal(result.conflict.serverVersion, 6);
      assert.equal(sync.getSnapshot().versions[2], 0);
    }
    await tick(120000);
    assert.deepEqual(
      sent.map((c) => [c.expected, c.save.slotIndex]),
      [[0, 2]],
    );
  });
}

test('confirmed deletion clears only the chosen character and associated conflict metadata', async (t) => {
  const { sync, save, sent, replies, pending } = cloud(t);
  sync.seedSlotVersions([{ version: 4 }, { version: 9 }, null]);
  sync.scheduleSave(save(10));
  sync.raiseConflict(problem(save(10), save(75)));
  replies.push(success(5));
  assert.equal(await sync.syncDeleteSlot(0, summary(0)), true);
  assert.deepEqual(
    sent.map((c) => [c.method, c.url, c.match]),
    [['DELETE', '/api/save/0', '"fixture-delete-0"']],
  );
  assert.deepEqual(sync.getSnapshot().versions, { 1: 9 });
  assert.equal(sync.getSnapshot().status, 'synced');
  assert.equal(sync.hasConflict(), false);
  assert.deepEqual(pending(), {});
  assert.equal(await sync.flushIfDirty(), true);
});

for (const reason of ['freeze', 'reload', 'reset']) {
  test('deletion arriving after ' + reason + ' does not clear the replacement', async (t) => {
    const { sync, replies } = cloud(t);
    const gate = Promise.withResolvers();
    replies.push(gate.promise);
    const remove = sync.syncDeleteSlot(0, summary(0));
    if (reason === 'freeze') sync.freeze('replaced');
    if (reason === 'reload') sync.setSlotVersion(0, 41);
    if (reason === 'reset') sync.reset();
    gate.resolve(success(2));
    assert.equal(await remove, false);
    assert.deepEqual(
      sync.getSnapshot().versions,
      reason === 'reset' ? {} : { 0: reason === 'freeze' ? 4 : 41 },
    );
  });
}
