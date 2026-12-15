import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserGlobals } from './browser.mjs';
import { createPendingSyncStore, readPendingSync } from '../../../src/engine/pendingSync.ts';
import {
  SAVE_STORAGE_KEY,
  clearUserLocalCache,
  createFreshSave,
  createDemoMemorySave,
  deleteSlot,
  ensureV3State,
  exportSaveJson,
  generateQuwanId,
  getUserSaveStorageKey,
  importSaveJson,
  inspectLegacyLocalSaves,
  loadSaveStore,
  sanitizeStarterFlags,
  saveSlot,
} from '../../../src/engine/save.ts';

function keys(t) {
  const data = new Map();
  const writes = [];
  const storage = {
    get length() {
      return data.size;
    },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem(key, value) {
      data.set(key, value);
      writes.push(['set', key]);
    },
    removeItem(key) {
      data.delete(key);
      writes.push(['delete', key]);
    },
  };
  browserGlobals(t, { window: { localStorage: storage }, localStorage: storage });
  return { storage, data, writes };
}
const fresh = (idx, name = '样例角色') => createFreshSave(idx, name, 'F', '测试岛', 'youyalu', '00000001');
const empty = { version: 1, lastSlotIndex: null, slots: [null, null, null] };

test('slot changes are atomic per account, preserve the unscoped archive and clear pending markers with their owner', (t) => {
  const { data, storage } = keys(t);
  assert.equal(SAVE_STORAGE_KEY, 'snjlw_save_v1');
  for (const id of [null, undefined, -1, 0, 1.2, '11', NaN])
    assert.equal(getUserSaveStorageKey(id), SAVE_STORAGE_KEY);
  assert.equal(getUserSaveStorageKey(11), 'snjlw_save_v1:u_11');
  data.set('fixture_preference', 'on');
  saveSlot(fresh(0, '旧版'));
  const old = data.get(SAVE_STORAGE_KEY);
  saveSlot(fresh(1, '一号'), 11);
  saveSlot(fresh(1, '二号'), 12);
  createPendingSyncStore(11).mark(1, 5);
  createPendingSyncStore(12).mark(1, 2);
  assert.equal(loadSaveStore(11).slots[1].playerName, '一号');
  assert.equal(loadSaveStore(12).slots[1].playerName, '二号');
  clearUserLocalCache(11);
  assert.deepEqual(readPendingSync(11), {});
  assert.deepEqual(loadSaveStore(11), empty);
  assert.deepEqual(readPendingSync(12), { 1: { base: 2 } });
  assert.equal(loadSaveStore(12).slots[1].playerName, '二号');
  saveSlot(fresh(0, '新角色'), 13);
  // A key can disappear while the browser enumerates storage.
  const key = storage.key;
  storage.key = (i) => (i === 0 ? null : key(i));
  clearUserLocalCache();
  assert.deepEqual(
    [...data],
    [
      ['fixture_preference', 'on'],
      [SAVE_STORAGE_KEY, old],
    ],
  );
  assert.equal(inspectLegacyLocalSaves()[0].save.playerName, '旧版');
});

test('deleting the active slot selects the first remaining role and deleting a different slot keeps the selection', (t) => {
  keys(t);
  for (const i of [2, 1, 0]) saveSlot(fresh(i), 15);
  assert.equal(deleteSlot(1, 15).lastSlotIndex, 0);
  assert.equal(deleteSlot(0, 15).lastSlotIndex, 2);
  saveSlot(fresh(1), 15);
  assert.equal(deleteSlot(2, 15).lastSlotIndex, 1);
  saveSlot(fresh(2), 15);
  assert.equal(deleteSlot(2, 15).lastSlotIndex, 1);
  assert.deepEqual(deleteSlot(1, 15), empty);
  saveSlot(fresh(0), 15);
  saveSlot(fresh(1), 15);
  assert.equal(deleteSlot(1, 15).lastSlotIndex, 0);
  const noTeam = saveSlot({ ...fresh(1), party: undefined, storage: undefined }, 15).slots[1];
  assert.deepEqual([noTeam.party, noTeam.storage], [[], []]);
});

test('legacy discovery is read-only, repairs stale slot indices and excludes malformed roles', (t) => {
  const { data, writes } = keys(t);
  const good = fresh(0);
  for (const malformed of [
    null,
    {},
    { playerName: 1 },
    { ...good, playerName: '    ' },
    { ...good, party: [] },
    { ...good, mapId: false },
  ]) {
    const original = JSON.stringify({ slots: [malformed, null, good], lastSlotIndex: 7 });
    data.set(SAVE_STORAGE_KEY, original);
    const result = inspectLegacyLocalSaves();
    assert.equal(result.length, 1);
    assert.equal(result[0].slotIndex, 2);
    assert.equal(result[0].save.slotIndex, 2);
    assert.equal(result[0].save.party[0].uid, good.party[0].uid);
    assert.equal(data.get(SAVE_STORAGE_KEY), original);
    assert.equal(loadSaveStore().lastSlotIndex, null);
  }
  for (const raw of [null, '', '{broken', '{"slots":"wrong"}', 'null']) {
    data.set(SAVE_STORAGE_KEY, raw);
    assert.deepEqual(loadSaveStore(), empty);
    assert.deepEqual(inspectLegacyLocalSaves(), []);
  }
  assert.deepEqual(writes, []);
});

test('raw and wrapped backups restore into the selected account only; malformed imports leave it byte-identical', (t) => {
  const { data } = keys(t);
  const slot = fresh(1);
  const exported = exportSaveJson(slot);
  const wrapped = JSON.parse(exported);
  assert.equal(wrapped.version, 1);
  assert.equal(wrapped.format, 'snjlw_reunion_backup');
  assert.equal(wrapped.slot.slotIndex, 1);
  assert.equal(new Date(wrapped.exportedAt).toISOString(), wrapped.exportedAt);
  for (const raw of [exported, JSON.stringify(slot)]) {
    const result = importSaveJson(raw, 2, 19);
    assert.equal(result.ok, true);
    assert.equal(result.slot.slotIndex, 2);
    assert.equal(result.slot.party[0].uid, slot.party[0].uid);
    assert.equal(loadSaveStore(19).lastSlotIndex, 2);
    assert.deepEqual(loadSaveStore(20), empty);
  }
  const snapshot = data.get(getUserSaveStorageKey(19));
  for (const input of [
    '{',
    'null',
    '""',
    '{}',
    JSON.stringify({ ...slot, playerName: 0 }),
    JSON.stringify({ ...slot, party: {} }),
    JSON.stringify({ ...slot, party: [] }),
    JSON.stringify({ ...slot, mapId: 42 }),
  ]) {
    const result = importSaveJson(input, 0, 19);
    assert.equal(result.ok, false);
    assert.match(result.error, /无法解析|格式无效/);
    assert.equal(data.get(getUserSaveStorageKey(19)), snapshot);
  }
});

test('blocked reads, writes and deletes fall back to process-local slots and private mode cannot leak across users', (t) => {
  const { storage } = keys(t);
  const blocked = () => {
    throw new Error('blocked in private mode');
  };
  for (const name of ['getItem', 'setItem', 'removeItem', 'key']) storage[name] = blocked;
  Object.defineProperty(storage, 'length', { get: blocked });
  assert.deepEqual(loadSaveStore(21), empty);
  saveSlot(fresh(0, '离线一'), 21);
  saveSlot(fresh(2, '离线二'), 22);
  assert.equal(loadSaveStore(21).slots[0].playerName, '离线一');
  clearUserLocalCache(21);
  assert.deepEqual(loadSaveStore(21), empty);
  assert.equal(loadSaveStore(22).slots[2].playerName, '离线二');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: blocked });
  saveSlot(fresh(1, '离线三'), 23);
  assert.equal(loadSaveStore(23).slots[1].playerName, '离线三');
  clearUserLocalCache();
  assert.deepEqual(loadSaveStore(22), empty);
  assert.deepEqual(loadSaveStore(23), empty);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: null });
  saveSlot(fresh(0), 24);
  assert.equal(loadSaveStore(24).lastSlotIndex, 0);
  clearUserLocalCache(24);
});

test('starter identity follows the original evolution family even with legacy species, duplicate markers and stored starters', () => {
  const starter = Object.freeze({ uid: 'leaf', speciesId: 'youyalu', isStarter: true });
  const grown = Object.freeze({ uid: 'grown', speciesId: 'huobaotu', isStarter: true });
  const retired = Object.freeze({ uid: 'retired', speciesId: 'fixture_retired', isStarter: true });
  const spare = Object.freeze({ uid: 'spare', speciesId: 'bobo' });
  const original = [starter, grown, spare, retired],
    storage = [grown, spare];
  for (const [id, keeper] of [
    ['huoxintu', 1],
    ['huoweitu', 1],
    ['fixture_retired', 3],
    ['bobo', 0],
    ['', 0],
    [undefined, 0],
  ]) {
    const result = sanitizeStarterFlags(original, storage, id);
    assert.equal(result.changed, true);
    assert.deepEqual(
      result.party.map((x) => Boolean(x.isStarter)),
      original.map((x, i) => i === keeper),
    );
    assert.equal(result.party[keeper], original[keeper]);
    assert.equal(result.party[2], spare);
    assert.equal(result.storage[1], spare);
    assert.equal('isStarter' in result.storage[0], false);
    assert.equal(sanitizeStarterFlags(result.party, result.storage, id).changed, false);
  }
  const one = sanitizeStarterFlags([starter], storage);
  assert.equal(one.changed, true);
  assert.ok(!one.storage[0].isStarter);
  const unchanged = [spare];
  const pair = sanitizeStarterFlags([starter, grown], unchanged);
  assert.equal(pair.storage, unchanged);
});

test('old five-crown creatures regain their shiny palette and invalid stamina resets without changing the source', () => {
  const legacy = { uid: 'legacy', speciesId: 'huoxintu', crownGrade: 5, isShiny: false };
  const roster = { party: [legacy], storage: [legacy], maxStamina: NaN, stamina: Infinity };
  const upgraded = ensureV3State(roster);
  assert.equal(upgraded.party[0].isShiny, true);
  assert.equal(upgraded.storage[0].isShiny, true);
  assert.equal(legacy.isShiny, false);
  assert.deepEqual([upgraded.stamina, upgraded.maxStamina], [100, 100]);
  assert.deepEqual(ensureV3State({}).party, []);
  assert.equal(ensureV3State({ ...roster, stamina: -3 }).stamina, 0);
});

test('a fresh role sanitizes names and IDs and generates eight decimal digits at both random extremes', (t) => {
  const source = t.mock.method(Math, 'random', () => 0);
  assert.equal(generateQuwanId(), '10000000');
  source.mock.mockImplementation(() => 1 - Number.EPSILON);
  assert.equal(generateQuwanId(), '99999998');
  const slot = createFreshSave(0, '  1234567890123456  ', 'M', '', 'huoxintu', 'abc0123-45+6789');
  assert.equal(slot.playerName, '123456789012');
  assert.equal(slot.quwanId, '01234567');
  assert.equal(slot.serverName, '0001 源深镇');
  const fallback = createFreshSave(2, '   ', 'F', '测试岛', 'youyalu', 'not-a-number');
  assert.equal(fallback.playerName, '小精灵师');
  assert.match(fallback.quwanId, /^\d{8}$/);
});

test('generated preview roles are independent of real slot storage and never replace an active trainer', (t) => {
  const { writes } = keys(t);
  const trial = createDemoMemorySave(1);
  assert.equal(trial.isDemoMemory, true);
  assert.equal(trial.slotIndex, 1);
  assert.equal(trial.party.length, 6);
  assert.equal(trial.storage.length, 4);
  assert.equal(trial.party.filter((p) => p.isStarter).length, 1);
  trial.party[0].hp = 0;
  const second = createDemoMemorySave(2);
  assert.ok(second.party[0].hp > 0);
  assert.equal(second.slotIndex, 2);
  assert.deepEqual(writes, []);
  assert.deepEqual(loadSaveStore(45), empty);
});

test('clearing all account caches preserves an unscoped memory-only legacy role', (t) => {
  browserGlobals(t, { localStorage: undefined, window: undefined });
  const guest = createFreshSave(1, '旧角色', 'M', '测试岛', 'huoxintu');
  assert.match(guest.quwanId, /^\d{8}$/);
  saveSlot(guest);
  saveSlot(fresh(1, '临时角色'), 52);
  clearUserLocalCache();
  assert.deepEqual(loadSaveStore(52), empty);
  assert.equal(loadSaveStore().slots[1].party[0].uid, guest.party[0].uid);
  deleteSlot(1);
});
