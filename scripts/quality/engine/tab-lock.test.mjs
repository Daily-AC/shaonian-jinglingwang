import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAB_LOCK_CHANNEL_NAME, TAB_LOCK_STORAGE_KEY, createTabLock } from '../../../src/engine/tabLock.ts';
import { browserGlobals, events } from './browser.mjs';

const channelName = 'snjlw_active_tab_v1';
const storageKey = 'snjlw_active_tab_claim_v1';
const firstTime = 12345678;
const claimed = { type: 'claim', tabId: 'a', ownerKey: 'owner', ts: firstTime, seq: 1 };

function environment(t) {
  let next = 0;
  const calls = [],
    writes = [],
    channels = [];
  const ids = ['a', 'b', 'c', 'd'];
  class Channel {
    constructor(name) {
      this.name = name;
      this.closed = false;
      channels.push(this);
    }
    postMessage(data) {
      calls.push(data);
      for (const other of channels) if (!other.closed && other.name === this.name) other.onmessage?.({ data });
    }
    close() {
      this.closed = true;
    }
  }
  const window = {
    ...events(),
    localStorage: {
      setItem(k, v) {
        writes.push([k, v]);
      },
    },
  };
  browserGlobals(t, { BroadcastChannel: Channel, crypto: { randomUUID: () => ids[next++] }, window });
  t.mock.method(Date, 'now', () => firstTime);
  return { window, calls, writes, channels };
}

test('the latest claim replaces only a matching owner exactly once across both transports', (t) => {
  const { window, calls, writes, channels } = environment(t);
  let prior = 0,
    recent = 0;
  const a = createTabLock({
    onSuperseded() {
      prior++;
    },
  });
  const b = createTabLock({
    onSuperseded() {
      recent++;
    },
  });
  assert.equal(TAB_LOCK_CHANNEL_NAME, channelName);
  assert.equal(TAB_LOCK_STORAGE_KEY, storageKey);
  assert.deepEqual(
    channels.map((c) => c.name),
    [channelName, channelName],
  );
  assert.equal(window.count('storage'), 2);
  a.claim('   ');
  assert.equal(calls.length, 0);
  a.claim(' owner ');
  assert.deepEqual(calls, [claimed]);
  assert.deepEqual(writes, [[storageKey, JSON.stringify(claimed)]]);
  b.claim('another');
  assert.deepEqual([prior, recent], [0, 0]);
  b.claim('owner');
  assert.deepEqual([prior, recent], [1, 0]);
  assert.deepEqual(calls[2], { ...claimed, tabId: 'b', seq: 2 });
  window.dispatch('storage', { key: storageKey, newValue: writes[2][1] });
  b.claim('owner');
  assert.deepEqual([prior, recent], [1, 0]);
  a.claim('owner');
  assert.deepEqual([prior, recent], [1, 1]);
  b.release();
  a.release();
  b.claim('owner');
  assert.deepEqual([prior, recent], [1, 1]);
  const stale = channels[0].onmessage;
  a.dispose();
  a.dispose();
  assert.equal(channels[0].closed, true);
  assert.equal(channels[0].onmessage, null);
  assert.equal(window.count('storage'), 1);
  const n = calls.length;
  a.claim('owner');
  assert.equal(calls.length, n);
  stale({ data: { ...claimed, tabId: 'late' } });
  assert.deepEqual([prior, recent], [1, 1]);
  b.dispose();
  assert.equal(window.count('storage'), 0);
});

test('invalid claims, another owner, self-echo and delayed events cannot steal an active slot', (t) => {
  const { window, channels } = environment(t);
  let lost = 0;
  const lock = createTabLock({
    onSuperseded() {
      lost++;
    },
  });
  const receive = (data) => channels[0].onmessage({ data });
  const other = { ...claimed, tabId: 'remote' };
  receive(other);
  lock.claim('owner');
  for (const data of [
    null,
    undefined,
    3,
    'not JSON',
    'null',
    [],
    {},
    { ...other, type: 'other' },
    { ...other, tabId: '' },
    { ...other, tabId: 1 },
    { ...other, ownerKey: null },
    { ...other, ownerKey: '' },
    { ...other, ts: Infinity },
    { ...other, ts: NaN },
    { ...other, ts: String(firstTime) },
    { ...other, ts: firstTime - 1 },
    { ...other, ownerKey: 'owner2' },
    claimed,
  ])
    receive(data);
  window.dispatch('storage', { key: 'other', newValue: JSON.stringify(other) });
  window.dispatch('storage', { key: storageKey, newValue: null });
  assert.equal(lost, 0);
  receive({ ...other, seq: 'legacy' });
  assert.equal(lost, 1);
  lock.claim('owner');
  window.dispatch('storage', { key: storageKey, newValue: JSON.stringify({ ...other, ts: firstTime + 1 }) });
  assert.equal(lost, 2);
  lock.claim('owner');
  receive({ ...other, seq: NaN });
  assert.equal(lost, 3);
  lock.dispose();
});

test('storage-only takeover works without browser UUIDs, including a peer callback that throws', (t) => {
  const { window, writes } = environment(t);
  globalThis.crypto = undefined;
  globalThis.BroadcastChannel = undefined;
  t.mock.method(Math, 'random', () => 0.123456789);
  let count = 0;
  const lock = createTabLock({
    onSuperseded() {
      count++;
      throw new Error('detached page');
    },
  });
  lock.claim('owner');
  const expected = 'tab_' + firstTime.toString(36) + '_' + (0.123456789).toString(36).slice(2, 10);
  assert.deepEqual(JSON.parse(writes[0][1]), { ...claimed, tabId: expected });
  const event = { key: storageKey, newValue: JSON.stringify(claimed) };
  window.dispatch('storage', event);
  window.dispatch('storage', event);
  assert.equal(count, 1);
  lock.dispose();
  assert.equal(window.count('storage'), 0);
});

test('failure of one transport cannot suppress the other, and rejected cleanup remains safe', (t) => {
  const { writes, window, channels } = environment(t);
  const fail = () => {
    throw new Error('restricted WebView');
  };
  globalThis.crypto = { randomUUID: fail };
  const a = createTabLock({ onSuperseded: assert.fail });
  channels[0].postMessage = fail;
  a.claim('owner');
  assert.match(JSON.parse(writes[0][1]).tabId, /^tab_/);
  channels[0].close = fail;
  window.removeEventListener = fail;
  a.dispose();
  a.dispose();
  globalThis.crypto = {};
  globalThis.BroadcastChannel = class {
    constructor() {
      fail();
    }
  };
  window.addEventListener = fail;
  window.localStorage = { setItem: fail };
  const b = createTabLock({ onSuperseded: assert.fail });
  b.claim('guest');
  window.localStorage = undefined;
  b.claim('guest');
  b.release();
  b.dispose();
});

test('a headless session never requires window event or storage support', (t) => {
  browserGlobals(t, { window: undefined, BroadcastChannel: undefined, crypto: undefined });
  for (const win of [undefined, {}]) {
    globalThis.window = win;
    const lock = createTabLock({ onSuperseded: assert.fail });
    lock.claim('guest');
    lock.release();
    lock.dispose();
  }
});

test('a disposed channel cannot wake up by writing to storage or unregister handlers twice', (t) => {
  const { window, writes } = environment(t);
  const recording = t.mock.method(window, 'removeEventListener');
  const lock = createTabLock({ onSuperseded: assert.fail });
  lock.claim('owner');
  lock.dispose();
  lock.claim('owner');
  lock.dispose();
  assert.equal(writes.length, 1);
  assert.equal(recording.mock.callCount(), 1);
  assert.equal(recording.mock.calls[0].arguments[0], 'storage');
});

test('a partially initialized channel never receives an outgoing message', (t) => {
  const { writes } = environment(t);
  const sent = [];
  globalThis.BroadcastChannel = class {
    set onmessage(_value) {
      throw new Error('message binding unavailable');
    }
    postMessage(msg) {
      sent.push(msg);
    }
  };
  const lock = createTabLock({ onSuperseded: assert.fail });
  lock.claim('owner');
  assert.deepEqual(sent, []);
  assert.equal(writes.length, 1);
  lock.dispose();
});
