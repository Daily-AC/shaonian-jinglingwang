import assert from 'node:assert/strict';
import { test } from 'node:test';
import { island } from './island.mjs';

const sessionId = 'local:session-a_0';
const summary = 'admin/telemetry/summary';
const splash = { eventName: 'splash_view' };
const error = { event_name: 'client_error', tutorial_step: -1, map_id: ' \nroute11\t ', meta: { type: 'offline' } };

test('telemetry accepts beacon and JSON events, preserves the funnel and authorizes only the admin for summaries', async (t) => {
  const f = await island(t);
  const a = f.user();
  const slot = await a.create();
  const read = (query = '') => a.request(summary + query, undefined, 200, f.admin);
  for (const path of [summary, 'admin/ops/summary']) {
    assert.deepEqual(await a.request(path, undefined, 403, f.admin), { error: 'forbidden' });
  }
  f.setup();
  for (const auth of [f.guest, f.inbox, f.diagnostic, f.botBearer]) {
    assert.deepEqual(await a.request(summary, undefined, 403, auth), { error: 'forbidden' });
  }
  assert.equal((await a.request('admin/ops/summary', undefined, 200, f.admin)).ok, true);
  const empty = await read();
  assert.equal(empty.days, 7);
  assert.equal(empty.totalEvents, 0);
  assert.equal(empty.totalLast24h, 0);
  assert.deepEqual(empty.byEvent, []);
  assert.equal(empty.funnel.length, 9);
  const events = [false, [], null, {}, { eventName: 'unknown' }, splash, splash, { eventName: 'starter_pick' }, error];
  assert.deepEqual(await a.request('telemetry', { sessionId, events }, 202), { ok: true, accepted: 4 });
  f.tick(86400000);
  const opts = { ...f.guest, headers: { 'Content-Type': 'text/plain' } };
  const second = [splash, { ...error, tutorialStep: 1.5, mapId: '', meta: null }];
  assert.deepEqual(await a.request('telemetry', { sessionId: 'B', events: second }, 202, opts), { ok: true, accepted: 2 });
  assert.equal((await read('?days=0')).totalLast24h, 6);
  f.tick(1);
  const info = await read('?days=2.8');
  assert.equal(info.days, 2);
  assert.equal(info.totalEvents, 6);
  assert.equal(info.totalLast24h, 2);
  assert.equal(info.uniqueSessions, 2);
  assert.deepEqual(info.byEvent, [
    { eventName: 'splash_view', count: 3, uniqueSessions: 2, last24hCount: 1 },
    { eventName: 'client_error', count: 2, uniqueSessions: 2, last24hCount: 1 },
    { eventName: 'starter_pick', count: 1, uniqueSessions: 1, last24hCount: 0 },
  ]);
  assert.deepEqual(info.funnel.map(({ eventName }) => eventName), ['splash_view', 'register_ok', 'login_ok', 'starter_pick',
    'ftue_step', 'map_enter', 'battle_start', 'battle_win', 'battle_catch']);
  assert.deepEqual(info.funnel.map(({ count }) => count), [3, 0, 0, 1, 0, 0, 0, 0, 0]);
  const [guest, player] = info.recentClientErrors;
  assert.equal(guest.quwanId, null);
  assert.equal(guest.mapId, null);
  assert.equal(guest.tutorialStep, null);
  assert.equal(guest.meta, null);
  assert.equal(player.quwanId, slot.save.quwanId);
  assert.equal(player.mapId, 'route11');
  assert.equal(player.tutorialStep, -1);
  assert.deepEqual(player.meta, { type: 'offline' });
  assert.equal((await read('?days=1')).totalEvents, 2);
  assert.equal((await read('?days=1000')).days, 90);
  assert.equal((await read('?days=bad')).days, 7);
  assert.equal((await read('?days=')).days, 7);
  assert.equal(f.db.getTelemetrySummary(NaN, NaN).days, 7);
  assert.equal(f.db.getTelemetrySummary(7, 0).recentClientErrors.length, 1);
});

test('batch length, session syntax, event content and time windows are all enforced before storage', async (t) => {
  const f = await island(t);
  const a = f.user();
  for (const value of [null, ' ', 's'.repeat(65), 'bad/']) {
    assert.equal((await a.request('telemetry', { sessionId: value, events: [] }, 400)).error, 'INVALID_SESSION_ID');
  }
  assert.equal((await a.request('telemetry', { sessionId }, 400)).error, 'INVALID_EVENTS');
  assert.equal((await a.request('telemetry', { sessionId, events: Array(26).fill(splash) }, 400)).error, 'TOO_MANY_EVENTS');
  assert.equal((await a.request('telemetry', { sessionId, events: [null] }, 202)).accepted, 0);
  assert.equal((await a.request('telemetry', { sessionId: 'X'.repeat(64), events: Array(25).fill(splash) }, 202)).accepted, 25);
  f.tick(60000);
  for (let i = 0; i < 60; i++) {
    assert.equal((await a.request('telemetry', { sessionId, events: [] }, 202)).accepted, 0);
  }
  assert.equal((await a.request('telemetry', {}, 429, { retry: 60 })).error, 'RATE_LIMITED');
  f.tick(59999);
  assert.equal((await a.request('telemetry', {}, 429, { retry: 1 })).error, 'RATE_LIMITED');
  f.tick(1);
  assert.equal((await a.request('telemetry', { sessionId, events: [splash] }, 202)).accepted, 1);
  assert.equal(f.db.getTelemetrySummary().totalEvents, 26);
});

test('oversized metadata is still valid JSON, with a larger allowance for client errors', async (t) => {
  const f = await island(t);
  const a = f.user();
  const meta = (n) => ({ x: 'a'.repeat(n - 8) });
  const events = [{ ...splash, meta: meta(512) }, { ...splash, meta: meta(513) }, { ...error, meta: meta(4096) },
    { ...error, meta: meta(4097) }, { ...error, meta: { x: '"'.repeat(5000) } }, { ...splash, meta: true, tutorialStep: -2 }];
  assert.equal((await a.request('telemetry', { sessionId, events }, 202)).accepted, 6);
  const rows = f.db.getRawDb().prepare('SELECT meta_json AS value, tutorial_step AS step FROM telemetry_events ORDER BY id ASC').all();
  assert.deepEqual(JSON.parse(rows[0].value), meta(512));
  assert.deepEqual(JSON.parse(rows[2].value), meta(4096));
  for (const index of [1, 3, 4]) {
    const row = rows[index];
    assert.ok(row.value.length <= (index === 1 ? 512 : 4096));
    assert.ok(JSON.parse(row.value)._truncated);
  }
  assert.equal(rows[5].step, null);
  assert.equal(rows[5].value, 'true');
  const db = f.db;
  assert.equal(db.insertTelemetryBatch({ sessionId, events: [] }), 0);
  assert.equal(db.insertTelemetryBatch({ sessionId: 'a'.repeat(65), events: [
    { ...splash, metaJson: 'x'.repeat(520) }, { eventName: 'client_error', metaJson: '{' },
  ] }), 2);
  const saved = db.getTelemetrySummary().recentClientErrors[0];
  assert.equal(saved.meta, '{');
  assert.equal(saved.sessionId.length, 64);
  assert.throws(() => db.insertTelemetryBatch({ sessionId, events: [splash, { eventName: null }] }), /NOT NULL/);
  assert.equal(db.getTelemetrySummary().totalEvents, 8);
});
