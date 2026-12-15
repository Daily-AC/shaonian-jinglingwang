import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindPageAccount, pageAccountHeaders, openPageSocket } from '../../../src/engine/pageAccount.ts';
import { selectSlotForEffects, withSlotVersion } from '../../../src/engine/slotEffects.ts';
import {
  clearPendingSync,
  createPendingSyncStore,
  decideSlotLoad,
  readPendingSync,
} from '../../../src/engine/pendingSync.ts';

function install(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

test('HTTP and socket account hints follow the selected account, invalidating only a replaced role', async (t) => {
  t.after(() => bindPageAccount(null));
  install(
    t,
    'WebSocket',
    class {
      constructor(...args) {
        this.args = args;
      }
    },
  );
  const address = 'ws://127.0.0.1/world';
  assert.deepEqual(pageAccountHeaders(), {});
  assert.deepEqual(openPageSocket(address).args, [address]);
  bindPageAccount(37);
  await selectSlotForEffects(0, Promise.resolve({ slotIndex: 0, version: 4 }));
  bindPageAccount(37);
  assert.deepEqual(pageAccountHeaders(), { 'X-Page-Account': '37' });
  assert.deepEqual(openPageSocket(address).args, [address, 'snjlw.account.37']);
  assert.deepEqual(await withSlotVersion(0, async (h) => h), { 'X-Slot-Version': '4' });
  bindPageAccount(38);
  await assert.rejects(withSlotVersion(0, assert.fail), /请重新选择训练师/);
  assert.deepEqual(pageAccountHeaders(), { 'X-Page-Account': '38' });
  bindPageAccount(null);
  assert.deepEqual(pageAccountHeaders(), {});
  assert.deepEqual(openPageSocket(address).args, [address]);
});

function memoryStorage(t) {
  const data = new Map();
  const writes = [];
  const storage = {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem(key, value) {
      writes.push(key);
      data.set(key, value);
    },
    removeItem(key) {
      writes.push(key);
      data.delete(key);
    },
  };
  install(t, 'window', { localStorage: storage });
  return { data, writes, storage };
}

test('pending metadata tracks only the base version per slot, including a role not yet created', (t) => {
  const { data, writes } = memoryStorage(t);
  const store = createPendingSyncStore(21);
  assert.deepEqual(readPendingSync(21), {});
  store.clear(0);
  assert.deepEqual(writes, []);
  store.mark(2, null);
  store.mark(2, null);
  assert.deepEqual(writes, ['snjlw_pending_sync:u_21']);
  assert.deepEqual(readPendingSync(21), { 2: { base: null } });
  store.mark(1, 7);
  store.mark(2, 8);
  store.mark(1, 7);
  assert.equal(writes.length, 3);
  assert.deepEqual(readPendingSync(21), { 1: { base: 7 }, 2: { base: 8 } });
  assert.deepEqual(readPendingSync(22), {});
  store.clear(1);
  assert.deepEqual(readPendingSync(21), { 2: { base: 8 } });
  store.clear(2);
  assert.equal(data.size, 0);
  assert.equal(writes.length, 5);
});

test('selection cannot mistake a missing local role or a foreign cloud version for a queued save', () => {
  for (const [pending, hasLocal, expected] of [
    [undefined, true, 'cloud'],
    [{ base: 3 }, false, 'cloud'],
    [{ base: 3 }, true, 'local'],
    [{ base: 2 }, true, 'conflict'],
    [{ base: null }, true, 'conflict'],
  ])
    assert.equal(decideSlotLoad({ cloudVersion: 3, pending, hasLocal }), expected);
});

test('account cleanup keeps other users; a full cleanup removes adjacent pending keys without shifting past one', (t) => {
  const { data, writes, storage } = memoryStorage(t);
  data.set('other', 'value');
  for (const id of [1, 2, 3]) createPendingSyncStore(id).mark(0, id);
  clearPendingSync(2);
  assert.equal(data.has('snjlw_pending_sync:u_2'), false);
  assert.equal(data.size, 3);
  assert.deepEqual(readPendingSync(1), { 0: { base: 1 } });
  const oldKey = storage.key;
  const reads = [];
  storage.key = (i) => {
    reads.push(i);
    return i === 0 ? null : oldKey(i);
  };
  data.set('prefix_snjlw_pending_sync:u_3', 'untouched');
  writes.length = 0;
  clearPendingSync();
  assert.deepEqual(reads, [0, 1, 2, 3]);
  assert.deepEqual(writes, ['snjlw_pending_sync:u_1', 'snjlw_pending_sync:u_3']);
  assert.deepEqual(
    [...data],
    [
      ['other', 'value'],
      ['prefix_snjlw_pending_sync:u_3', 'untouched'],
    ],
  );
  for (const invalid of [0, -1, 1.1, NaN, '1']) {
    createPendingSyncStore(3).mark(0, 1);
    clearPendingSync(invalid);
    assert.equal(data.size, 2);
  }
});

test('corrupt or inaccessible storage never blocks a player at login or logout', (t) => {
  const store = createPendingSyncStore(1);
  const tryAll = () => {
    assert.deepEqual(readPendingSync(1), {});
    store.mark(1, 55);
    store.clear(2);
    clearPendingSync(1);
  };
  tryAll();
  const { data } = memoryStorage(t);
  for (const raw of ['{', 'false', '"string"', 'null', '0']) {
    data.set('snjlw_pending_sync:u_1', raw);
    assert.deepEqual(readPendingSync(1), {});
  }
  const fail = () => {
    throw new Error('permission denied');
  };
  globalThis.window = { localStorage: { getItem: fail, setItem: fail, removeItem: fail } };
  tryAll();
  globalThis.window = {
    get localStorage() {
      return fail();
    },
  };
  tryAll();
});

test('accessing browser storage acquires a single handle per pending lookup', (t) => {
  let count = 0;
  const store = { getItem: () => '{"0":{"base":12}}' };
  install(t, 'window', {
    get localStorage() {
      count++;
      return store;
    },
  });
  assert.deepEqual(readPendingSync(1), { 0: { base: 12 } });
  assert.equal(count, 1);
});
