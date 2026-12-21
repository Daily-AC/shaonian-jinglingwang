import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BreadcrumbTracker } from '../../../src/features/ops/breadcrumbs.ts';
import {
  ModalTelemetryTracker, extractSafeHost, trackAssetCdnPick, trackAssetFallback,
  trackPvpQueue, trackPvpDisconnect, trackPvpMatchEnd, trackQuotaHit,
} from '../../../src/features/ops/trackers.ts';

function recorder() {
  const events = [];
  const crumbs = new BreadcrumbTracker({ now: () => 8 });
  return { events, crumbs, send: (...args) => events.push(args) };
}

test('modal open, duplicate, tab switch and close events are paired once and retain the original duration', () => {
  const { events, send, crumbs } = recorder();
  let now = 30;
  const modal = new ModalTelemetryTracker(send, { now: () => now, breadcrumbs: crumbs, maxDurationMs: 1234.99 });
  assert.equal(modal.getActiveModal(), null);
  assert.equal(modal.close(), null);
  modal.open('\u0000');
  modal.open(' book ', { tab: '  today\n ', source: 'a\t b' });
  now = 60;
  modal.open('book', { tab: 'today', source: 'ignored' });
  assert.equal(modal.close('other'), null);
  const copy = modal.getActiveModal();
  copy.openedAtMs = 0;
  assert.deepEqual(modal.getActiveModal(), { modalKind: 'book', tab: 'today', openedAtMs: 30 });
  now = 80.6;
  modal.sync({ kind: 'book', tab: 'past' });
  now = 9000;
  modal.sync({ kind: 'party' });
  now = 8900;
  modal.sync(null);
  modal.sync(null);
  modal.open('save');
  now = 9200;
  modal.dispose();
  modal.dispose();
  assert.equal(modal.getActiveModal(), null);
  assert.deepEqual(events, [
    ['modal_open', { modalKind: 'book', tab: 'today', source: 'a b' }],
    ['modal_close', { modalKind: 'book', tab: 'today', reason: 'switch', durationMs: 51 }],
    ['modal_open', { modalKind: 'book', tab: 'past' }],
    ['modal_close', { modalKind: 'book', tab: 'past', reason: 'switch', durationMs: 1234 }],
    ['modal_open', { modalKind: 'party' }],
    ['modal_close', { modalKind: 'party', reason: 'close', durationMs: 0 }],
    ['modal_open', { modalKind: 'save' }],
    ['modal_close', { modalKind: 'save', reason: 'unmount', durationMs: 300 }],
  ]);
  assert.deepEqual(crumbs.snapshot(), [
    { ts: 8, kind: 'modal', message: 'open book:today', data: { source: 'a b' } },
    { ts: 8, kind: 'modal', message: 'close book', data: { durationMs: 51, reason: 'switch' } },
    { ts: 8, kind: 'modal', message: 'open book:past' },
    { ts: 8, kind: 'modal', message: 'close book', data: { durationMs: 1234, reason: 'switch' } },
    { ts: 8, kind: 'modal', message: 'open party' },
    { ts: 8, kind: 'modal', message: 'close party', data: { durationMs: 0, reason: 'close' } },
    { ts: 8, kind: 'modal', message: 'open save' },
    { ts: 8, kind: 'modal', message: 'close save', data: { durationMs: 300, reason: 'unmount' } },
  ]);
});

test('modal dimensions have public length limits and duration is capped even in a suspended tab', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { send, events } = recorder();
  const modal = new ModalTelemetryTracker(send);
  modal.open('m'.repeat(49), { tab: 't'.repeat(33), source: 's'.repeat(33) });
  assert.deepEqual(events[0], ['modal_open', { modalKind: 'm'.repeat(48), tab: 't'.repeat(32), source: 's'.repeat(32) }]);
  t.mock.timers.tick(7200001);
  assert.equal(modal.close('m'.repeat(48)), 7200000);
  assert.equal(events[1][1].reason, 'close');
  const floor = new ModalTelemetryTracker(send, { maxDurationMs: 0 });
  floor.open('panel');
  t.mock.timers.tick(1001);
  assert.equal(floor.close('panel'), 1000);
  floor.open('first');
  floor.open('second');
  assert.equal(floor.close('second'), 0);
});

test('online queue and results expose only a room-presence bit, signed rating, bounded counts and a trace', () => {
  const { events, send, crumbs } = recorder();
  const mode = 'ranked_fair';
  trackPvpQueue(send, { action: 'join', mode, roomId: 'synthetic-room', waitMs: 12.5 }, crumbs);
  trackPvpQueue(send, { action: 'cancel', mode });
  trackPvpMatchEnd(send, { mode, reason: 'ko', result: 'loss', turns: 1300, durationMs: 32.6, ratingDelta: -4.6 }, crumbs);
  trackPvpMatchEnd(send, { mode, reason: 'forfeit', result: 'win', turns: 0.5, durationMs: Infinity });
  trackPvpDisconnect(send, { mode, phase: 'active', turn: 1300, reconnected: false, graceMs: -2.1, closeCode: 1006 }, crumbs);
  trackPvpDisconnect(send, { mode, phase: 'ended' });
  assert.deepEqual(events, [
    ['pvp_queue', { action: 'join', mode, hasRoom: true, waitMs: 13 }],
    ['pvp_queue', { action: 'cancel', mode }],
    ['pvp_match_end', { mode, reason: 'ko', result: 'loss', turns: 999, durationMs: 33, ratingDelta: -5 }],
    ['pvp_match_end', { mode, reason: 'forfeit', result: 'win', turns: 1, durationMs: 0 }],
    ['pvp_disconnect', { mode, phase: 'active', turn: 999, reconnected: false, graceMs: 0, closeCode: 1006 }],
    ['pvp_disconnect', { mode, phase: 'ended' }],
  ]);
  assert.deepEqual(crumbs.snapshot(), [
    { ts: 8, kind: 'ws', message: 'pvp_queue:join', data: { mode } },
    { ts: 8, kind: 'battle', message: 'pvp_end:loss', data: { mode, reason: 'ko', turns: 999 } },
    { ts: 8, kind: 'ws', message: 'pvp_disconnect:active', data: { mode } },
  ]);
  trackPvpQueue(send, { action: 'cancel', mode, waitMs: NaN });
  trackPvpMatchEnd(send, { ...events[3][1], ratingDelta: -Infinity });
  trackPvpDisconnect(send, { mode, phase: 'ended', turn: NaN, reconnected: 'yes', graceMs: Infinity, closeCode: 1000.5 });
  assert.deepEqual(events.slice(6), [events[1], events[3], events[5]]);
});

test('daily caps retain safe dimensions and reject invalid optional values', () => {
  const { events, send, crumbs } = recorder();
  trackQuotaHit(send, { activityKey: '  ', usedCount: -1, limit: Infinity, batchCount: NaN });
  trackQuotaHit(send, { activityKey: 'q'.repeat(49), policyMode: 'daily_cap', limit: 10.4,
    usedCount: 11.8, batchCount: 1300, source: 's'.repeat(36) }, crumbs);
  trackQuotaHit(send, { activityKey: 'gift', usedCount: 1e60, limit: 1e65 });
  assert.deepEqual(events, [
    ['quota_hit', { activityKey: 'unknown', usedCount: 0, limit: 0 }],
    ['quota_hit', { activityKey: 'q'.repeat(48), policyMode: 'daily_cap', limit: 10, usedCount: 12, batchCount: 1000, source: 's'.repeat(32) }],
    ['quota_hit', { activityKey: 'gift', usedCount: Number.MAX_SAFE_INTEGER, limit: Number.MAX_SAFE_INTEGER }],
  ]);
  assert.deepEqual(crumbs.snapshot(), [{ ts: 8, kind: 'action', message: 'quota_hit:' + 'q'.repeat(48),
    data: { usedCount: 12, limit: 10 } }]);
});

test('asset decisions include normalized hosts but never retain URLs or request details', () => {
  for (const [raw, expected] of [
    [' ', 'unknown'], ['https://[', 'unknown'], ['/local', 'unknown'], ['?detail', 'unknown'], ['xhttp://sample.invalid', 'xhttp:'], ['#frag', 'unknown'],
    ['  HTTP://QA.Invalid:8080/asset ', 'qa.invalid:8080'], ['https://LOCAL.Invalid/other', 'local.invalid'],
    ['A.InVaLiD/asset?detail', 'a.invalid'], ['B.test?x', 'b.test'], ['C.test#x', 'c.test'],
    ['Q'.repeat(65), 'q'.repeat(64)], ['https://' + 'X'.repeat(65) + '.test/', 'x'.repeat(64)],
  ]) assert.equal(extractSafeHost(raw), expected);
  const { events, send, crumbs } = recorder();
  const base = { fromHost: 'https://test.invalid/logo', toHost: 'ORIGIN' };
  trackAssetCdnPick(send, { host: 'https://TEST.invalid/path?x=1', latencyMs: 18.5,
    mirrorId: 'a'.repeat(40), webp: false, reason: 'probe' }, crumbs);
  trackAssetCdnPick(send, { host: 'origin', latencyMs: null }, crumbs);
  trackAssetCdnPick(send, { host: 'origin', latencyMs: NaN });
  trackAssetFallback(send, { ...base, failures: 1100, demoted: true, assetKind: 'image',
    fromMirrorId: 'x'.repeat(33), toMirrorId: 'y'.repeat(33), latencyMs: 4.7 }, crumbs);
  trackAssetFallback(send, base);
  trackAssetFallback(send, { ...base, latencyMs: NaN, failures: Infinity }, crumbs);
  assert.deepEqual(events, [
    ['asset_cdn_pick', { host: 'test.invalid', latencyMs: 19, mirrorId: 'a'.repeat(32), webp: false, reason: 'probe' }],
    ['asset_cdn_pick', { host: 'origin', latencyMs: null }],
    ['asset_cdn_pick', { host: 'origin', latencyMs: null }],
    ['asset_fallback', { fromHost: 'test.invalid', toHost: 'origin', failures: 1000, demoted: true, assetKind: 'image',
      fromMirrorId: 'x'.repeat(32), toMirrorId: 'y'.repeat(32), latencyMs: 5 }],
    ['asset_fallback', { fromHost: 'test.invalid', toHost: 'origin' }],
    ['asset_fallback', { fromHost: 'test.invalid', toHost: 'origin' }],
  ]);
  assert.deepEqual(crumbs.snapshot(), [
    { ts: 8, kind: 'network', message: 'cdn_pick:test.invalid', data: { latencyMs: 19 } },
    { ts: 8, kind: 'network', message: 'cdn_pick:origin', data: { latencyMs: null } },
    { ts: 8, kind: 'network', message: 'cdn_fallback:test.invalid->origin', data: { demoted: true } },
    { ts: 8, kind: 'network', message: 'cdn_fallback:test.invalid->origin', data: { demoted: false } },
  ]);
});
