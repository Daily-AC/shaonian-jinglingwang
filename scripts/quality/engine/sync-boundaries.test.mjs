import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloud, settle, success, conflict, refusal } from './sync-fixture.mjs';

for (const method of ['save', 'create', 'resolve']) {
  test('an empty successful reply does not acknowledge a ' + method + ' request', async (t) => {
    const { sync, replies, sent, save, pending } = cloud(t);
    const slot = save(9);
    replies.push({ status: 200, body: null });
    if (method === 'save') assert.equal(await sync.flushSaveNow(slot), false);
    if (method === 'create') {
      const result = await sync.syncCreateSlot(0, slot);
      assert.equal(result.ok, false);
      assert.match(result.error, /创建角色失败/);
    }
    if (method === 'resolve') {
      sync.raiseConflict({
        slotIndex: 0,
        serverVersion: 6,
        updatedAt: save().updatedAt,
        serverSave: save(),
        localSave: slot,
      });
      assert.equal(await sync.resolveConflictOverwriteServer(slot), null);
      assert.equal(sync.hasConflict(0), true);
      assert.match(sync.getSnapshot().lastError, /保存进度失败/);
    } else assert.deepEqual(pending(), { 0: { base: method === 'create' ? 0 : 4 } });
    assert.equal(sync.getSnapshot().status, 'offline');
    assert.equal(sync.getSnapshot().lastSyncedAt, null);
    assert.equal(sent.length, 1);
  });
}

for (const kind of ['ordinary', 'exit']) {
  for (const status of ['success', 'conflict']) {
    test('a delayed ' + kind + ' ' + status + ' cannot replace newly loaded slot metadata', async (t) => {
      const { sync, replies, sent, save } = cloud(t);
      const gate = Promise.withResolvers();
      replies.push(gate.promise);
      const attempt = sync.flushSave(save(21), { keepalive: kind === 'exit' });
      sync.setSlotVersion(0, 42);
      gate.resolve(status === 'success' ? success(5) : conflict(save(30), 8));
      assert.equal(await attempt, false);
      assert.equal(sync.hasConflict(), false);
      assert.equal(sync.getSnapshot().versions[0], 42);
      assert.equal(sync.getSnapshot().lastSyncedAt, null);
      assert.equal(sent[0].expected, 4);
    });
  }
}

test('an old snapshot retains its own base after a reload and can never take the new revision', async (t) => {
  const { sync, save, replies, sent, pending } = cloud(t);
  const old = save(21);
  sync.scheduleSave(old);
  sync.setSlotVersion(0, 25);
  replies.push(conflict(save(62), 25));
  assert.equal(await sync.flushIfDirty(), false);
  assert.equal(sent[0].expected, 4);
  assert.equal(sync.getSnapshot().conflict.localBaseVersion, 4);
  assert.deepEqual(pending(), { 0: { base: 4 } });
});

test('a forced flush selects its requested slot and still follows up progress from a different one', async (t) => {
  const { sync, replies, save, sent, tick } = cloud(t);
  sync.setSlotVersion(1, 12);
  const pending = save(30, 1);
  sync.scheduleSave(pending);
  replies.push(success(5), success(13));
  assert.equal(await sync.flushIfDirty(save(18)), true);
  assert.equal(sent[0].save.slotIndex, 0);
  await tick(5000);
  assert.deepEqual(
    sent.map((c) => [c.url, c.expected, c.save.pearls]),
    [
      ['/api/save/0', 4, 18],
      ['/api/save/1', 12, 30],
    ],
  );
});

test('two confirmation attempts for one snapshot share the receipt; stale work cannot enqueue a second save', async (t) => {
  const { sync, replies, save, sent, tick } = cloud(t);
  const gate = Promise.withResolvers();
  replies.push(gate.promise);
  const slot = save(12);
  const first = sync.flushSaveNow(slot);
  const second = sync.flushSaveNow(slot);
  gate.resolve(success(5));
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  await tick(75000);
  assert.equal(sent.length, 1);
  assert.equal(await sync.flushSaveNow(), true);
});

test('an already acknowledged offline snapshot is not resubmitted after the next cloud response', async (t) => {
  const { sync, save, replies, sent } = cloud(t, { browser: false });
  const old = save(11);
  sync.markLoadedClean(old);
  const gate = Promise.withResolvers();
  replies.push(gate.promise);
  const next = sync.flushSaveNow(save(15));
  sync.scheduleSave(old);
  gate.resolve(success(5));
  assert.equal(await next, true);
  assert.equal(sync.flushOnUnload(), false);
  assert.equal(sent.length, 1);
});

test('an outdated keepalive avoids a false user-facing conflict only when serverWriteId + hash match this tab', async (t) => {
  const { sync, replies, save, sent } = cloud(t);
  // Plain JSON conflict with matching updatedAt alone MUST raise a user-facing conflict (Blocker 3)
  const slotA = save(21);
  replies.push(conflict(slotA, 5));
  assert.equal(await sync.flushSave(slotA, { keepalive: true }), false);
  assert.equal(sync.hasConflict(), true);
  sync.dismissConflict();

  // Binary keepalive whose (serverWriteId, serverWriteHash) strictly matches this tab avoids false conflict
  sync.setBinaryProtocolEnabled(true);
  const slot = save(22);
  let capturedWriteId = '';
  let capturedHash = '';
  let wrappedCalls = 0;
  const firstBinarySent = Promise.withResolvers();
  const retryDone = Promise.withResolvers();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const callNum = ++wrappedCalls;
    const h = new Headers(init.headers);
    if (h.get('x-client-write-id')) capturedWriteId = h.get('x-client-write-id');
    if (h.get('x-state-hash')) capturedHash = h.get('x-state-hash');
    if (callNum === 1) firstBinarySent.resolve();
    try {
      return await origFetch(url, init);
    } finally {
      if (callNum === 2) retryDone.resolve();
    }
  };
  const reply1 = Promise.withResolvers();
  replies.push(reply1.promise);
  const p1 = sync.flushSave(slot, { keepalive: true });
  await firstBinarySent.promise;
  reply1.resolve(conflict(slot, 5, { serverWriteId: capturedWriteId, serverWriteHash: capturedHash }));
  assert.equal(await p1, false);
  assert.equal(sync.hasConflict(), false);
  replies.push(success(6));
  sync.retryNow();
  await retryDone.promise;
  await settle();
  assert.deepEqual(
    sent.map((c) => c.expected),
    [4, 4, 5],
  );
  assert.equal(sync.getSnapshot().versions[0], 6);
});

test('a new local slot has no borrowed expected version until its first valid receipt', async (t) => {
  const { sync, save, replies, sent, pending } = cloud(t, { seed: null });
  const local = save(24);
  replies.push(conflict(save(31), 5));
  assert.equal(await sync.flushSave(local, { keepalive: true }), false);
  assert.equal(sent[0].expected, undefined);
  assert.equal(sync.getSnapshot().conflict.localBaseVersion, null);
  assert.deepEqual(pending(), { 0: { base: null } });
});

test('an account reset during a failed normal write cannot mark the new page offline', async (t) => {
  const { sync, replies, save } = cloud(t);
  const gate = Promise.withResolvers();
  replies.push(gate.promise);
  const result = sync.flushSaveNow(save());
  sync.reset();
  gate.resolve(refusal(401));
  assert.equal(await result, false);
  assert.equal(sync.getSnapshot().status, 'idle');
  assert.equal(sync.getSnapshot().lastError, null);
});

test('a denied create for a fresh role does not claim another trainer’s pending save during selection', async (t) => {
  const { sync, save, sent, replies } = cloud(t, { seed: null });
  const local = { ...save(111, 1), updatedAt: undefined };
  replies.push(conflict(save(87, 1), 2));
  assert.equal((await sync.syncCreateSlot(1, local)).ok, false);
  sync.dismissConflict();
  const next = save(192, 2);
  sync.raiseConflict({
    slotIndex: 2,
    serverVersion: 9,
    updatedAt: next.updatedAt,
    localSave: next,
    serverSave: save(55, 2),
  });
  sync.scheduleSave(save(66, 0));
  replies.push(success(10));
  assert.equal((await sync.resolveConflictOverwriteServer()).pearls, 192);
  assert.equal(sent.at(-1).save.slotIndex, 2);
  assert.equal(sent.at(-1).expected, 9);
});

test('a role marked offline without pending writes recovers its prior synced state after reactivation', async (t) => {
  const { sync, save, replies } = cloud(t);
  replies.push(success(5), refusal(401));
  assert.equal(await sync.flushSaveNow(save(25)), true);
  assert.equal(await sync.flushSaveNow(save(26)), false);
  assert.equal(sync.getSnapshot().status, 'offline');
  sync.setEnabled(true);
  sync.markOnlineRecovered();
  assert.equal(sync.getSnapshot().status, 'synced');
  assert.equal(sync.getSnapshot().lastError, null);
});
