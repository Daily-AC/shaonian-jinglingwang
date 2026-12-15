import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { browserGlobals, events } from './browser.mjs';
import { createFreshSave } from '../../../src/engine/save.ts';
import { SaveSyncManager } from '../../../src/engine/saveSync.ts';
import { createPendingSyncStore, readPendingSync } from '../../../src/engine/pendingSync.ts';

export function stamp(serial) {
  return new Date(Date.UTC(2027, 0, 1, 0, 0, serial)).toISOString();
}
export const success = (version) => ({ status: 200, body: { ok: true, version, updatedAt: stamp(version) } });
export const refusal = (status, error = 'VALIDATION_FAILED') => ({
  status,
  body: { error, message: 'fixture ' + status },
});
export const conflict = (save, version) => ({
  status: 409,
  body: { error: 'VERSION_CONFLICT', serverVersion: version, save, updatedAt: stamp(version) },
});
export const retirement = refusal(412, 'SLOT_RETIRED');
export const summary = (slotIndex) => ({
  slotIndex,
  version: 4,
  deleteTag: '"fixture-delete-' + slotIndex + '"',
});

export async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

export function cloud(t, { browser = true, enabled = true, seed = 4, track = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2027, 0, 1, 7, 0) });
  const data = new Map();
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
  const doc = { ...events(), querySelector: () => null, visibilityState: 'visible' };
  const win = { ...events(), setTimeout, clearTimeout, localStorage: storage };
  const sent = [],
    replies = [];
  const fetch = async (url, init) => {
    const body = init.body
      ? JSON.parse(
          typeof init.body === 'string' ? init.body : gunzipSync(Buffer.from(init.body)).toString('utf8'),
        )
      : {};
    const call = {
      url,
      method: init.method,
      keepalive: !!init.keepalive,
      expected: body.expectedVersion,
      save: body.save,
      match: new Headers(init.headers).get('if-match'),
    };
    sent.push(call);
    const answer = await replies.shift();
    if (answer === 'offline') throw new TypeError('no network in fixture');
    if (!answer) return Response.json({ error: 'UNEXPECTED_WRITE' }, { status: 400 });
    return Response.json(answer.body, { status: answer.status });
  };
  browserGlobals(t, { window: browser ? win : undefined, document: browser ? doc : undefined, fetch });
  const account = 41;
  const tracker = createPendingSyncStore(account);
  const sync = new SaveSyncManager();
  if (enabled) sync.setEnabled(true);
  if (seed !== null) sync.setSlotVersion(0, seed);
  if (track) sync.setPendingStore(tracker);
  const roles = [0, 1, 2].map((slot) =>
    createFreshSave(slot, '同步样例' + slot, 'F', '测试岛', 'huoxintu', '0000000' + slot),
  );
  t.mock.method(Math, 'random', () => 0);
  let counter = 500;
  const save = (pearls = 10, slotIndex = 0) => ({
    ...structuredClone(roles[slotIndex]),
    pearls,
    updatedAt: stamp(++counter),
  });
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  t.after(() => {
    sync.reset();
    assert.equal(replies.length, 0, 'a planned request was never sent');
  });
  return { sent, replies, sync, save, tick, win, doc, tracker, pending: () => readPendingSync(account) };
}
