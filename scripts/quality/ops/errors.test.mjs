import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { buildOpsSummary } from '../../../server/ops/summary.ts';
import { day, instant, iso, metricsDb, telemetry } from './fixture.mjs';

const fingerprints = (db, options = {}) =>
  buildOpsSummary(db, { now: () => instant, ...options }).errorFingerprints;

test('client errors are deduplicated across sessions and classified using both reporting windows', (t) => {
  const db = metricsDb(t);
  const push = telemetry(db);
  const error = (at, key, session, fields = {}) =>
    push(at, 'client_error', session, { fingerprint: key, message: key, ...fields });
  const hour = 3_600_000;
  error(instant - day - 1, 'repeat', 'before');
  error(instant - day, 'older', 'old');
  error(instant - hour, 'edge', 'a');
  error(instant - 1, 'repeat', 'now');
  error(instant - 10, 'fresh', 'one', { buildId: 'first', stack: 'old', breadcrumbs: [{ message: 'first' }] });
  error(instant - 11, 'fresh', 'two', { message: 'earlier' });
  error(instant, 'fresh', 'one', {
    message: ' most \n  recent  ', buildId: '  next  ', stack: '   frame   ',
    breadcrumbs: [{ kind: 'network', message: ' waiting ', ts: 1.9 }],
  });
  error(instant, 'tied', 'c');
  push(instant, 'modal_open', 'now', { message: 'not an exception' });
  const all = fingerprints(db);
  assert.deepEqual(all.map((item) => item.fingerprint), ['fresh', 'tied', 'repeat', 'edge', 'older']);
  assert.deepEqual(all[0], {
    fingerprint: 'fresh', count: 3, uniqueSessions: 2, firstSeenAt: iso(instant - 11), lastSeenAt: iso(instant),
    sampleMessage: 'most recent', sampleBuildId: 'next', sampleStack: 'frame',
    sampleBreadcrumbs: [{ kind: 'network', message: 'waiting', ts: 1 }], isNew: true,
  });
  assert.deepEqual(all.map((item) => item.isNew), [true, true, false, true, false]);
  assert.equal(all[2].count, 1);
  assert.equal(all[2].uniqueSessions, 1);
  assert.deepEqual(fingerprints(db, { errorFingerprintLimit: 0 }), all.slice(0, 1));
  assert.equal(fingerprints(db, { errorWindowHours: 1 }).length, 4);
  assert.equal(fingerprints(db, { errorWindowHours: -3, windowMinutes: 1440 }).length, 5);
});

test('truncated and malformed diagnostic payloads still give bounded, actionable samples', (t) => {
  const db = metricsDb(t);
  const push = telemetry(db);
  let index = 0;
  const add = (metadata) => push(instant - index++, 'client_error', 'sample', metadata);
  add({ _truncated: '{"fingerprint":"stable_1","message":"dropped request","buildId":"c1","rest":' });
  add({ _truncated: 'not a full object' });
  add({ _truncated: '   ' });
  add({ fingerprint: 'a'.repeat(64), message: 'b'.repeat(260), stack: 's'.repeat(630), buildId: 'v'.repeat(80) });
  add({ fingerprint: 'abc', message: 'short' });
  add({ fingerprint: 'q'.repeat(65), message: 'long' });
  add({ fingerprint: '  Q_9:  ', message: 'accepted' });
  add({ fingerprint: 'x!y_z', message: 'bad input' });
  add({ fingerprint: 'zzz!', message: 'trailing' });
  add({ fingerprint: '$xxxx', message: 'leading' });
  add({ message: '  ', stack: ' ', source: '   ', buildId: '  ', breadcrumbs: [] });
  add('{'.repeat(299));
  add('42');
  add('null');
  add(null);
  add({ message: 'dropped', source: 'https://example.invalid/one/two' });
  const rows = fingerprints(db);
  const byText = (text) => rows.find((item) => item.sampleMessage === text);
  assert.equal(byText('dropped request').fingerprint, 'stable_1');
  assert.equal(byText('dropped request').sampleBuildId, 'c1');
  assert.equal(byText('not a full object').sampleBuildId, null);
  const long = byText('b'.repeat(240));
  assert.equal(long.fingerprint, 'a'.repeat(64));
  assert.equal(long.sampleStack, 's'.repeat(600));
  assert.equal(long.sampleBuildId, 'v'.repeat(64));
  assert.equal(byText('accepted').fingerprint, 'Q_9:');
  for (const name of ['short', 'long', 'bad input', 'trailing', 'leading', '42', 'null', 'dropped', '{'.repeat(240)]) {
    assert.match(byText(name).fingerprint, /^fp_[a-f0-9]{16}$/);
  }
  const unknown = byText('Unknown client error');
  assert.equal(unknown.count, 3);
  assert.equal(unknown.sampleBuildId, null);
  assert.equal('sampleStack' in unknown, false);
  assert.equal('sampleBreadcrumbs' in unknown, false);
});

test('fallback grouping strips dynamic IDs, route prefixes, line numbers and build hashes', (t) => {
  const db = metricsDb(t);
  const push = telemetry(db);
  for (const [key, chunk, line] of [['first', 'abcdef', 12], ['other', 'Z_4e-8', 99]]) {
    push(instant, 'client_error', key, {
      message: 'Error ' + line + '  https://' + key + '.invalid/app/assets/view-' + chunk + '.js?x=3',
      stack: 'Task:' + line + ':74\r\n   \n at run:123\n retry 10\n extra ' + key,
      source: 'resource 01234567-89ab-cdef-0123-456789abcdef 0f1e2d3c4b',
    });
  }
  const [group] = fingerprints(db);
  assert.equal(group.count, 2);
  assert.equal(group.uniqueSessions, 2);
  const canonical = 'Error <n> assets/view-[hash].js\nTask | at run | retry <n>\nresource <uuid> <hex>';
  const expected = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  assert.equal(group.fingerprint, 'fp_' + expected);
});

test('breadcrumbs retain up to 15 recent actions, sanitize whitespace and cap scalar metadata', (t) => {
  const db = metricsDb(t);
  const push = telemetry(db);
  const kinds = ['action', 'modal', 'map', 'network', 'battle', 'ws', 'console', 'custom'];
  const crumbs = kinds.map((kind, i) => ({ kind, message: '  event  ' + i + ' ', ts: i + 0.5 }));
  const data = {
    first: 1, second: true, third: null, ['key'.repeat(14)]: 'z'.repeat(100),
    ignored: { nested: true }, list: [1], a: 2, b: 3, c: 4, d: 5, overflow: 6,
  };
  push(instant, 'client_error', 'a', {
    fingerprint: 'crumbs', message: 'issue',
    breadcrumbs: [{ message: 'too old' }, ...crumbs, null, [], {}, { message: ' ' }, 'bad',
      { kind: 'misc', message: 'test\n  event', ts: 'unknown', data: {} },
      { message: 's'.repeat(170), data }],
  });
  push(instant, 'client_error', 'b', { fingerprint: 'empty', breadcrumbs: [false, [], {}] });
  push(instant, 'client_error', 'c', { fingerprint: 'wrong', breadcrumbs: 'not a list' });
  const report = fingerprints(db);
  const timeline = report.find((item) => item.fingerprint === 'crumbs').sampleBreadcrumbs;
  assert.deepEqual(timeline.slice(0, 8), kinds.map((kind, i) => ({ kind, message: 'event ' + i, ts: i })));
  assert.deepEqual(timeline.slice(8), [
    { kind: 'custom', message: 'test event', ts: 0 },
    { kind: 'custom', message: 's'.repeat(160), ts: 0, data: {
      first: 1, second: true, third: null, ['key'.repeat(14).slice(0, 32)]: 'z'.repeat(80), a: 2, b: 3, c: 4, d: 5,
    } },
  ]);
  assert.equal(report.filter((row) => row.sampleBreadcrumbs).length, 1);
});
