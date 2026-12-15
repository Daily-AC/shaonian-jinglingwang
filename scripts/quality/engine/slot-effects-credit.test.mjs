import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearSlotEffects, selectSlotForEffects, withSlotVersion } from '../../../src/engine/slotEffects.ts';
import { creditReceipt, mergeSlotCredit } from '../../../src/engine/slotCredit.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { createFreshSave } from '../../../src/engine/save.ts';

afterEach(() => {
  bindPageAccount(null);
  clearSlotEffects();
});

const choose = (slotIndex, version) => selectSlotForEffects(slotIndex, Promise.resolve({ slotIndex, version }));
const selectionLost = /请重新选择训练师/;
const selectionChanged = /训练师已切换/;

test('side effects require an acknowledged, positive safe slot version on the same page', async () => {
  const blocked = () => assert.fail('no request can leave an unbound slot');
  await assert.rejects(withSlotVersion(0, blocked), selectionLost);
  for (const invalid of [0, -1, NaN, Infinity, '2', 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await choose(0, 1);
    await assert.rejects(choose(0, invalid), selectionLost);
    await assert.rejects(withSlotVersion(0, blocked), selectionLost);
  }
  await assert.rejects(selectSlotForEffects(2, Promise.resolve({ slotIndex: 1, version: 1 })), selectionLost);
  const reply = { slotIndex: 1, version: 8, extra: true };
  assert.equal(await selectSlotForEffects(1, Promise.resolve(reply)), reply);
  await assert.rejects(withSlotVersion(2, blocked), selectionLost);
  await assert.rejects(withSlotVersion(undefined, blocked), selectionLost);
  const response = await withSlotVersion(1, async (headers) => {
    assert.deepEqual(headers, { 'X-Slot-Version': '8' });
    return 'ok';
  });
  assert.equal(response, 'ok');
  clearSlotEffects();
  await assert.rejects(withSlotVersion(1, blocked), selectionLost);
});

test('every new selection supersedes an older pending entry, even for the same slot', async () => {
  const late = Promise.withResolvers();
  const pending = selectSlotForEffects(0, late.promise);
  await choose(0, 5);
  late.resolve({ slotIndex: 0, version: 4 });
  await assert.rejects(pending, selectionLost);
  assert.deepEqual(await withSlotVersion(0, async (headers) => headers), { 'X-Slot-Version': '5' });
  await assert.rejects(selectSlotForEffects(1, Promise.reject(new Error('offline'))), /offline/);
  await assert.rejects(withSlotVersion(0, assert.fail), selectionLost);
});

test('switching role or account during a request discards the late response', async () => {
  bindPageAccount(1001);
  for (const switchPage of [() => choose(0, 1), () => choose(1, 2), () => bindPageAccount(1002)]) {
    await choose(0, 1);
    const late = Promise.withResolvers();
    const result = withSlotVersion(0, () => late.promise);
    await switchPage();
    late.resolve({ ok: true });
    await assert.rejects(result, selectionChanged);
  }
});

function makeSlot() {
  const created = createFreshSave(1, '小海风', 'F', '测试岸', 'huoxintu');
  return { ...created, pearls: 170, stamps: 30, updatedAt: '2023-02-01T00:00:00.000Z' };
}

test('first claims use the confirmed prize, separately handling mail and friend visits', async () => {
  const base = makeSlot();
  const receipt = { slotIndex: 1, version: 8, pearls: 192, stamps: 37 };
  const granted = { pearls: 22, stamps: 7, vouchers: 1 };
  assert.deepEqual(await creditReceipt({ newlyClaimed: true, granted, updatedSlot: receipt }, base), {
    receipt,
    award: granted,
  });
  const visit = { ...receipt, stamps: 30 };
  assert.deepEqual(await creditReceipt({ newlyBlessed: true, rewardPearls: 22, updatedSlot: visit }, base), {
    receipt: visit,
    award: { pearls: 22, stamps: 0 },
  });
});

test('a lost acknowledgement recovers only an isolated gain while keeping the existing selection', async (t) => {
  const base = makeSlot();
  const original = structuredClone(base);
  await choose(1, 7);
  let save;
  const reads = [];
  t.mock.method(globalThis, 'fetch', async (url, { method, headers, cache }) => {
    reads.push([url, method, headers['X-Slot-Version'], cache]);
    return Response.json({ slotIndex: 1, version: 8, updatedAt: save.updatedAt, save });
  });
  const updatedAt = '2023-02-01T01:00:00.000Z';
  const retryMail = { newlyClaimed: false, granted: { pearls: 0, stamps: 0, vouchers: 0 }, updatedSlot: null };
  const retryVisit = { newlyBlessed: false, rewardPearls: 0, updatedSlot: null };
  for (const [reply, delta, award] of [
    [retryMail, { pearls: 192, stamps: 37 }, { pearls: 22, stamps: 7 }],
    [retryVisit, { pearls: 180 }, { pearls: 10, stamps: 0 }],
    [retryMail, { stamps: 33 }, { pearls: 0, stamps: 3 }],
    [retryMail, {}, { pearls: 0, stamps: 0 }],
    [retryMail, { stamps: 29, pearls: 200 }, null],
    [retryVisit, { pearls: 169 }, null],
    [retryVisit, { playerName: '另一角色', pearls: 205 }, null],
    [retryMail, { items: { ...base.items, ball_normal: 999 } }, null],
  ]) {
    save = { ...base, ...delta, updatedAt };
    assert.deepEqual(await creditReceipt(reply, base), {
      receipt: { slotIndex: 1, version: 8, pearls: save.pearls, stamps: save.stamps },
      award,
    });
    assert.deepEqual(reads.shift(), ['/api/save/1', 'GET', '7', 'no-store']);
    assert.deepEqual(base, original);
  }
});

test('merging a credit preserves local spending, rejects stale, skipped or wrong-slot receipts, and requires adoption', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2025, 1, 3) });
  const pending = makeSlot();
  const server = { slotIndex: 1, version: 8, pearls: 500, stamps: 900 };
  const grant = { pearls: 21, stamps: 6 };
  const versions = [7, undefined, 7];
  const adopted = [];
  let accept = false;
  const sync = {
    getSnapshot: () => ({ versions }),
    adoptServerVersion(slot, version, next) {
      adopted.push([slot, version, next]);
      if (accept) versions[slot] = version;
      return accept;
    },
  };
  assert.equal(mergeSlotCredit(sync, pending, server, grant), null);
  versions[1] = 7;
  for (const invalid of [{ slotIndex: 0 }, { version: 6 }, { version: 7 }, { version: 9 }]) {
    assert.equal(mergeSlotCredit(sync, pending, { ...server, ...invalid }, grant), null);
  }
  assert.deepEqual(adopted, []);
  assert.equal(mergeSlotCredit(sync, pending, server, grant), null);
  assert.equal(adopted.length, 1);
  accept = true;
  const next = mergeSlotCredit(sync, pending, server, grant);
  assert.deepEqual(next, { ...pending, pearls: 191, stamps: 36, updatedAt: '2025-02-03T00:00:00.000Z' });
  assert.deepEqual(adopted[1], [1, 8, next]);
  assert.equal(adopted[1][2], next);
  assert.equal(pending.pearls, 170);
  assert.equal(pending.stamps, 30);
  assert.equal(mergeSlotCredit(sync, next, server, grant), null);
  assert.equal(adopted.length, 2);
});
