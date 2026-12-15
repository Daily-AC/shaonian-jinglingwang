import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFreshSave, getRealTodayKey } from '../../../src/engine/save.ts';
import {
  DEFAULT_SERVER_NAME,
  applyCloudSlotToSync,
  applyConflictResolutionUseServer,
  applyLoadedSlotToSync,
  clearLastSlotPref,
  createEmptyMemoryStore,
  finalizeServerConfirmOnReady,
  prepareServerConfirmSave,
  putSlotInMemoryStore,
  readLastSlotPref,
  removeSlotFromMemoryStore,
  writeLastSlotPref,
} from '../../../src/engine/slotEntryFlow.ts';

function localWindow(t, example) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'window');
  globalThis.window = example;
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'window', prior);
    else delete globalThis.window;
  });
}

function role(slotIndex, server = '测试岛') {
  return createFreshSave(slotIndex, '小鹿', 'M', server, 'youyalu');
}

function recorder(server) {
  const calls = [];
  const sync = {
    dismissConflict() {
      calls.push(['dismiss']);
    },
    setSlotVersion(slot, version) {
      calls.push(['bind', slot, version]);
    },
    scheduleSave(save) {
      calls.push(['write', save]);
    },
    markLoadedClean(save) {
      calls.push(['confirm', save]);
    },
    raiseConflict(info) {
      calls.push(['conflict', info]);
    },
    resolveConflictUseServer() {
      calls.push(['resolve']);
      return server;
    },
  };
  return { calls, sync };
}

test('login remembers only the slot index, isolates users and rejects invalid preferences', (t) => {
  assert.equal(readLastSlotPref(7), null);
  writeLastSlotPref(0, 7);
  const records = new Map();
  const operations = [];
  localWindow(t, {
    localStorage: {
      getItem(key) {
        operations.push(key);
        return records.get(key) ?? null;
      },
      setItem(key, value) {
        operations.push(key);
        records.set(key, value);
      },
      removeItem(key) {
        operations.push(key);
        records.delete(key);
      },
    },
  });
  for (const user of [undefined, null, 0, -4, '7', 0.5, NaN, Infinity]) {
    writeLastSlotPref(1, user);
    assert.equal(readLastSlotPref(user), null);
    clearLastSlotPref(user);
  }
  assert.equal(operations.length, 0);
  for (const index of [0, 1, 2]) {
    writeLastSlotPref(index, 7);
    assert.equal(readLastSlotPref(7), index);
    assert.equal(readLastSlotPref(8), null);
    assert.deepEqual([...records], [['snjlw_ui_last_slot:u_7', String(index)]]);
  }
  writeLastSlotPref(0, 8);
  clearLastSlotPref(7);
  assert.deepEqual([...records], [['snjlw_ui_last_slot:u_8', '0']]);
  for (const bad of ['03', '3', ' ', '-1', '[]']) {
    records.set('snjlw_ui_last_slot:u_8', bad);
    assert.equal(readLastSlotPref(8), null);
  }
});

test('storage disabled by the browser or blocked by quota cannot impede selection', (t) => {
  const blocked = () => {
    throw new Error('storage unavailable');
  };
  localWindow(t, {
    get localStorage() {
      return blocked();
    },
  });
  assert.equal(readLastSlotPref(7), null);
  writeLastSlotPref(2, 7);
  globalThis.window = { localStorage: { getItem: blocked, setItem: blocked, removeItem: blocked } };
  assert.equal(readLastSlotPref(7), null);
  writeLastSlotPref(2, 7);
  clearLastSlotPref(7);
});

test('a memory store is per session, keeps a single matching starter and never persists gameplay in UI storage', (t) => {
  let touched = false;
  localWindow(t, {
    get localStorage() {
      touched = true;
      return null;
    },
  });
  const store = createEmptyMemoryStore();
  assert.deepEqual(store, { version: 1, lastSlotIndex: null, slots: [null, null, null] });
  assert.equal(createEmptyMemoryStore(2).lastSlotIndex, 2);
  const selected = role(1);
  const untrusted = {
    ...selected,
    version: 0,
    party: [
      { speciesId: 'boboxiong', isStarter: true },
      { speciesId: 'nenyelu', isStarter: true },
    ],
    storage: [{ speciesId: 'huoxintu', isStarter: true }],
  };
  const inserted = putSlotInMemoryStore(store, untrusted);
  assert.deepEqual(inserted, {
    version: 1,
    lastSlotIndex: 1,
    slots: [
      null,
      {
        ...untrusted,
        version: 1,
        party: [{ speciesId: 'boboxiong' }, { speciesId: 'nenyelu', isStarter: true }],
        storage: [{ speciesId: 'huoxintu' }],
      },
      null,
    ],
  });
  assert.equal(untrusted.party[0].isStarter, true);
  assert.equal(untrusted.storage[0].isStarter, true);
  const broken = putSlotInMemoryStore(inserted, { ...role(2), party: undefined, storage: {} });
  assert.deepEqual(broken.slots[2].party, []);
  assert.deepEqual(broken.slots[2].storage, []);
  assert.equal(broken.slots[1], inserted.slots[1]);
  assert.deepEqual(store.slots, [null, null, null]);
  assert.equal(touched, false);
});

test('deletion selects the first remaining slot only if the chosen role was removed', () => {
  const slots = [role(0), role(1), role(2)];
  for (const [available, last, remove, expected] of [
    [[0, 1, 2], 1, 1, 0],
    [[1, 2], 2, 2, 1],
    [[0, 2], 0, 0, 2],
    [[2], 2, 2, null],
    [[0, 1, 2], 2, 1, 2],
  ]) {
    const store = available.reduce((s, i) => putSlotInMemoryStore(s, slots[i]), createEmptyMemoryStore());
    store.lastSlotIndex = last;
    const oldSlots = store.slots.slice();
    const updated = removeSlotFromMemoryStore(store, remove);
    assert.deepEqual(updated, {
      version: 1,
      lastSlotIndex: expected,
      slots: oldSlots.map((r, i) => (i === remove ? null : r)),
    });
    assert.deepEqual(store.slots, oldSlots);
  }
});

test('authoritative entry binds a version before marking clean; a date reset remains dirty', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2025, 1, 3, 10) });
  assert.equal(DEFAULT_SERVER_NAME, '0001 源深镇');
  for (const old of [true, false]) {
    const raw = role(1);
    if (old) {
      raw.daily.dateKey = '2000-01-01';
      raw.serverName = '';
    }
    const { sync, calls } = recorder();
    const result = applyCloudSlotToSync({ slotIndex: 1, cloudVersion: 12, cloudSaveRaw: raw, saveSync: sync });
    assert.equal(result.serverName, old ? '0001 源深镇' : '测试岛');
    assert.equal(result.cloudSave.daily.dateKey, raw.daily.dateKey);
    assert.equal(result.hydrated.daily.dateKey, getRealTodayKey());
    assert.deepEqual(calls, [['dismiss'], ['bind', 1, 12], ...(old ? [] : [['confirm', result.hydrated]])]);
  }
});

test('legacy pending saves schedule only on matching versions, and conflict metadata records both snapshots', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2025, 1, 3, 10) });
  for (const [pending, haveLocal, expected, old] of [
    [undefined, true, 'cloud', false],
    [{ base: 1 }, false, 'cloud', true],
    [{ base: 9 }, true, 'local', false],
    [{ base: 8 }, true, 'conflict', false],
    [{ base: null }, true, 'conflict', true],
  ]) {
    const cloud = { ...role(2), pearls: 311 };
    const local = haveLocal ? { ...role(2), pearls: 455, serverName: '' } : null;
    if (old) cloud.daily.dateKey = '2000-01-01';
    const { sync, calls } = recorder();
    const result = applyLoadedSlotToSync({
      slotIndex: 2,
      cloudVersion: 9,
      cloudUpdatedAt: cloud.updatedAt,
      cloudSaveRaw: cloud,
      localSlot: local,
      pending,
      saveSync: sync,
      clearPending: (i) => calls.push(['clear', i]),
    });
    assert.equal(result.decision, expected);
    assert.equal(result.cloudSave.pearls, 311);
    assert.equal(result.hydrated.pearls, expected === 'cloud' ? 311 : 455);
    assert.equal(result.hydrated.daily.dateKey, getRealTodayKey());
    assert.equal(result.serverName, expected === 'cloud' ? '测试岛' : '0001 源深镇');
    if (expected === 'conflict') {
      assert.deepEqual(calls, [
        ['dismiss'],
        [
          'conflict',
          {
            slotIndex: 2,
            serverVersion: 9,
            updatedAt: cloud.updatedAt,
            serverSave: result.cloudSave,
            localSave: result.hydrated,
            localBaseVersion: pending.base,
          },
        ],
      ]);
    } else if (expected === 'local') {
      assert.deepEqual(calls, [['dismiss'], ['bind', 2, 9], ['write', result.hydrated]]);
    } else {
      assert.deepEqual(calls, [
        ['dismiss'],
        ['bind', 2, 9],
        ...(old ? [] : [['confirm', result.hydrated]]),
        ['clear', 2],
      ]);
    }
  }
});

test('conflict resolution updates only the matching pending or active role and clears world transients', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2025, 1, 3, 10) });
  const none = recorder(null);
  assert.equal(applyConflictResolutionUseServer({ saveSync: none.sync }), null);
  assert.deepEqual(none.calls, [['resolve']]);
  for (const [screen, pendingSlotIdx, pendingIsNew, active, old, pending, update, reset] of [
    ['server', 1, false, null, false, true, false, false],
    ['server', 1, true, 1, false, false, true, false],
    ['server', 0, false, 2, false, false, false, false],
    ['world', 1, false, null, true, true, true, true],
  ]) {
    const slot = role(1);
    if (old) {
      slot.daily.dateKey = '2000-01-01';
      slot.serverName = '';
    }
    const { sync, calls } = recorder(slot);
    const resolved = applyConflictResolutionUseServer({
      saveSync: sync,
      screen,
      pendingSlotIdx,
      pendingIsNew,
      activeSave: active === null ? null : role(active),
    });
    assert.equal(resolved.hydrated.daily.dateKey, getRealTodayKey());
    assert.deepEqual(resolved, {
      hydrated: resolved.hydrated,
      serverName: old ? '0001 源深镇' : '测试岛',
      shouldUpdatePending: pending,
      shouldUpdateActiveSave: update,
      shouldResetTransientWorldUi: reset,
    });
    assert.deepEqual(calls, [['resolve'], ...(old ? [] : [['confirm', resolved.hydrated]])]);
  }
});

test('a completed preload rechecks session, screen, epoch and the latest role before entering', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2025, 1, 3, 10) });
  const args = {
    sessionLocked: false,
    currentScreen: 'server',
    currentEpoch: 8,
    expectedEpoch: 8,
    hasConflict: false,
    pendingLoadedSave: null,
    fallbackStoreSlot: null,
    serverName: '测试岛',
  };
  assert.equal(prepareServerConfirmSave(args), null);
  assert.equal(finalizeServerConfirmOnReady(args), null);
  const fallback = role(1);
  for (const guard of [{ sessionLocked: true }, { currentScreen: 'login' }, { currentEpoch: 9 }]) {
    assert.equal(finalizeServerConfirmOnReady({ ...args, fallbackStoreSlot: fallback, ...guard }), null);
  }
  assert.equal(prepareServerConfirmSave({ ...args, fallbackStoreSlot: fallback }).chosen, fallback);
  assert.equal(finalizeServerConfirmOnReady({ ...args, fallbackStoreSlot: fallback }).finalSave, fallback);
  for (const previousDay of [true, false])
    for (const serverChanged of [true, false])
      for (const hasConflict of [true, false]) {
        const selected = { ...role(1), pearls: 765 };
        if (previousDay) selected.daily.dateKey = '2000-01-01';
        const serverName = serverChanged ? '另一个岛' : '测试岛';
        const options = {
          ...args,
          serverName,
          pendingLoadedSave: selected,
          fallbackStoreSlot: fallback,
          hasConflict,
        };
        const initial = prepareServerConfirmSave(options);
        const final = finalizeServerConfirmOnReady(options);
        const changed = previousDay || serverChanged;
        assert.equal(initial.chosen, selected);
        assert.equal(initial.changed, changed);
        assert.equal(initial.updated === selected, !changed);
        assert.equal(initial.shouldPersistLocal, !hasConflict);
        assert.equal(initial.shouldFlushCloud, changed && !hasConflict);
        assert.equal(final.changed, changed);
        assert.equal(final.shouldPersistLocal, changed && !hasConflict);
        assert.equal(final.shouldFlushCloud, changed && !hasConflict);
        assert.equal(final.finalSave === selected, !changed);
        assert.equal(final.finalSave.serverName, serverName);
        assert.equal(final.finalSave.pearls, 765);
        assert.equal(final.finalSave.daily.dateKey, getRealTodayKey());
        assert.deepEqual(final.finalSave, initial.updated);
        assert.equal(selected.serverName, '测试岛');
        assert.equal(selected.daily.dateKey, previousDay ? '2000-01-01' : getRealTodayKey());
      }
});

test('cloud-only selection can omit legacy pending storage entirely', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2025, 1, 3, 10) });
  const { sync, calls } = recorder();
  const save = role(0);
  const selected = applyLoadedSlotToSync({
    slotIndex: 0,
    cloudVersion: 6,
    cloudUpdatedAt: save.updatedAt,
    cloudSaveRaw: save,
    localSlot: null,
    pending: undefined,
    saveSync: sync,
  });
  assert.equal(selected.decision, 'cloud');
  assert.equal(selected.hydrated.playerName, save.playerName);
  assert.deepEqual(calls, [['dismiss'], ['bind', 0, 6], ['confirm', selected.hydrated]]);
});
