import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { browserGlobals, events } from './browser.mjs';
import { LEGACY_EVENT_CODES } from '../../../shared/telemetryTaxonomy.ts';

function parseBody(call) {
  const raw =
    typeof call.body === 'string'
      ? call.body
      : gunzipSync(Buffer.from(call.body)).toString('utf8');
  return JSON.parse(raw);
}

function setup(t, { window: win = {}, navigator = {}, uuid = 'abc-defgh-ijkl-mnop-qrst-uvwxyz' } = {}) {
  const calls = [];
  const storage = new Map();
  const window = {
    ...events(),
    location: { protocol: 'http:' },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    ...win,
  };
  browserGlobals(t, {
    window,
    navigator,
    crypto: { randomUUID: () => uuid },
    fetch: async (url, init) => {
      calls.push({ url, ...init });
      const parsed = parseBody({ body: init.body });
      return Response.json({ ok: true, accepted: parsed.ev?.length ?? 0 });
    },
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1234567890 });
  return { calls, storage, window };
}

const sid = 'snjlw_telemetry_sid';
const known = 's_abcdefghijklmnopqrst';

test('telemetry sessions are cached per page and invalid prior identifiers are replaced', async (t) => {
  const { storage } = setup(t);
  for (const [i, candidate] of ['abcde', 'not valid', 'x'.repeat(65), '?123456', '123456!', ''].entries()) {
    storage.set(sid, candidate);
    const telemetry = await import('../../../src/engine/telemetry.ts?invalid=' + i);
    assert.equal(telemetry.getTelemetrySessionId(), known);
    assert.equal(storage.get(sid), known);
  }
  for (const [i, candidate] of ['ab12:Z', 'A_-.:z', 'y'.repeat(64)].entries()) {
    storage.set(sid, candidate);
    const telemetry = await import('../../../src/engine/telemetry.ts?stored=' + i);
    assert.equal(telemetry.getTelemetrySessionId(), candidate);
    storage.clear();
    assert.equal(telemetry.getTelemetrySessionId(), candidate);
    assert.equal(storage.size, 0);
  }
});

test('a restricted window or missing browser APIs still yield a stable local session', async (t) => {
  setup(t);
  t.mock.method(Math, 'random', () => 0.123456789);
  const fallback = 's_' + (1234567890).toString(36) + '_' + (0.123456789).toString(36).slice(2, 12);
  const fail = () => {
    throw new Error('not available');
  };
  for (const [i, [browser, provider]] of [
    [undefined, undefined],
    [{}, {}],
    [
      {
        get sessionStorage() {
          return fail();
        },
      },
      { randomUUID: fail },
    ],
    [{ sessionStorage: { getItem: () => null, setItem: fail } }, undefined],
  ].entries()) {
    if (browser === undefined) delete globalThis.window;
    else globalThis.window = browser;
    globalThis.crypto = provider;
    const telemetry = await import('../../../src/engine/telemetry.ts?blocked=' + i);
    assert.equal(telemetry.getTelemetrySessionId(), fallback);
    assert.equal(telemetry.getTelemetrySessionId(), fallback);
  }
});

test('batches preserve order and pass only supported fields at 32 events via v2 /api/t', async (t) => {
  const { calls, window } = setup(t);
  const { trackEvent, flushTelemetry } = await import('../../../src/engine/telemetry.ts?batch');
  trackEvent('map_enter', { mapId: 'route11', tutorialStep: 0, meta: { score: 8 } });
  trackEvent('ftue_step', { mapId: null, tutorialStep: 2.5, meta: [] });
  trackEvent('ftue_step', { mapId: '', tutorialStep: '2', meta: 'invalid' });
  trackEvent('ftue_step', { mapId: undefined, tutorialStep: 2, meta: null });
  for (let i = 4; i < 31; i++) trackEvent('battle_start', { meta: { i } });
  t.mock.timers.tick(0);
  assert.equal(calls.length, 0);
  trackEvent('battle_win');
  t.mock.timers.tick(0);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
  assert.equal(window.count('pagehide'), 1);
  assert.equal(calls[0].url, '/api/t');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].keepalive, false);
  const body = parseBody(calls[0]);
  assert.equal(body.v, 2);
  assert.equal(body.sid, known);
  assert.equal(body.ev.length, 32);
  assert.equal(body.ev[0][1], LEGACY_EVENT_CODES.map_enter);
  assert.deepEqual(JSON.parse(body.ev[0][6]), { score: 8, mapId: 'route11', tutorialStep: 0 });
  assert.equal(body.ev[1][1], LEGACY_EVENT_CODES.ftue_step);
  assert.equal(body.ev[1][6], undefined);
  assert.equal(body.ev[2][1], LEGACY_EVENT_CODES.ftue_step);
  assert.equal(body.ev[2][6], undefined);
  assert.equal(body.ev[3][1], LEGACY_EVENT_CODES.ftue_step);
  assert.equal(body.ev[3][3], 2);
  assert.equal(body.ev[31][1], LEGACY_EVENT_CODES.battle_win);
  flushTelemetry();
  t.mock.timers.tick(15000);
  assert.equal(calls.length, 1);
});

test('a 12 second deadline starts with the first event; an explicit flush cancels it', async (t) => {
  const { calls } = setup(t);
  const { trackEvent, flushTelemetry } = await import('../../../src/engine/telemetry.ts?timer');
  trackEvent('splash_view');
  t.mock.timers.tick(11999);
  trackEvent('login_ok');
  assert.equal(calls.length, 0);
  t.mock.timers.tick(1);
  t.mock.timers.tick(0);
  assert.deepEqual(
    parseBody(calls[0]).ev.map((e) => e[1]),
    [LEGACY_EVENT_CODES.splash_view, LEGACY_EVENT_CODES.login_ok],
  );
  trackEvent('map_enter');
  t.mock.timers.tick(8000);
  flushTelemetry(false);
  assert.equal(calls.length, 2);
  trackEvent('battle_start');
  t.mock.timers.tick(4000);
  assert.equal(calls.length, 2);
  t.mock.timers.tick(8000);
  t.mock.timers.tick(0);
  assert.equal(calls.length, 3);
});

test('a transport callback may queue another event while the first batch is in flight', async (t) => {
  const { calls } = setup(t);
  const telemetry = await import('../../../src/engine/telemetry.ts?reentrant');
  const previous = globalThis.fetch;
  globalThis.fetch = (...args) => {
    globalThis.fetch = previous;
    telemetry.trackEvent('asset_fallback');
    return previous(...args);
  };
  telemetry.trackEvent('map_enter');
  telemetry.flushTelemetry();
  t.mock.timers.tick(12000);
  t.mock.timers.tick(0);
  assert.deepEqual(
    calls.map((c) => parseBody(c).ev[0][1]),
    [LEGACY_EVENT_CODES.map_enter, LEGACY_EVENT_CODES.asset_fallback],
  );
});

test('page exit uses beacon once, falling back to keepalive if denied, thrown or unsupported', async (t) => {
  const sent = [];
  const beacon = (url, payload) => {
    sent.push([url, payload]);
    return true;
  };
  const { window, calls } = setup(t, { navigator: { sendBeacon: beacon } });
  const { trackEvent } = await import('../../../src/engine/telemetry.ts?beacon');
  trackEvent('battle_catch');
  window.dispatch('pagehide');
  assert.equal(sent.length, 1);
  const [url, payload] = sent[0];
  assert.equal(url, '/api/t');
  const decoded = JSON.parse(typeof payload === 'string' ? payload : await payload.text());
  assert.equal(decoded.v, 2);
  assert.equal(decoded.sid, known);
  assert.deepEqual(
    decoded.ev.map((e) => e[1]),
    [LEGACY_EVENT_CODES.battle_catch],
  );
  assert.equal(calls.length, 0);
  for (const provider of [
    { sendBeacon: () => false },
    {
      sendBeacon: () => {
        throw new Error('blocked');
      },
    },
    {},
    undefined,
  ]) {
    if (provider === undefined) delete globalThis.navigator;
    else globalThis.navigator = provider;
    trackEvent('login_ok');
    window.dispatch('pagehide');
    const call = calls.shift();
    assert.ok(call, 'fallback keepalive fetch must be invoked');
    assert.equal(call.url, '/api/t');
    assert.equal(call.keepalive, true);
    assert.deepEqual(
      parseBody(call).ev.map((e) => e[1]),
      [LEGACY_EVENT_CODES.login_ok],
    );
  }
});

test('local files, missing windows and invalid diagnostic payloads never leak requests', async (t) => {
  const { window, calls } = setup(t);
  const telemetry = await import('../../../src/engine/telemetry.ts?offline');
  delete globalThis.window;
  telemetry.initTelemetryErrorCapture();
  telemetry.trackEvent('map_enter');
  telemetry.flushTelemetry();
  window.location.protocol = 'file:';
  globalThis.window = window;
  telemetry.trackEvent('login_ok');
  telemetry.flushTelemetry();
  Object.defineProperty(window, 'location', {
    get() {
      throw new Error('restricted');
    },
    configurable: true,
  });
  telemetry.trackEvent('login_ok');
  telemetry.flushTelemetry();
  Object.defineProperty(window, 'location', { value: { protocol: 'https:' }, configurable: true });
  const cyclic = {};
  cyclic.self = cyclic;
  telemetry.trackEvent('login_ok', { meta: cyclic });
  telemetry.flushTelemetry();
  assert.equal(calls.length, 0);
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  telemetry.trackEvent('login_ok');
  telemetry.flushTelemetry();
  await new Promise((resolve) => setImmediate(resolve));
});

test('error capture deduplicates listeners, caps diagnostics and keeps a detached five-item recent list', async (t) => {
  const { window, calls } = setup(t);
  const telemetry = await import('../../../src/engine/telemetry.ts?errors');
  telemetry.initTelemetryErrorCapture(() => 'sample-build');
  telemetry.initTelemetryErrorCapture(() => 'unrelated');
  for (const event of ['pagehide', 'error', 'unhandledrejection']) assert.equal(window.count(event), 1);
  for (let i = 0; i < 22; i++) telemetry.opsBreadcrumbs.push('map', 'visited ' + i);
  window.dispatch('error', { message: '  Broken   layout  ', filename: 'app.js?test=1', lineno: 6, colno: 2 });
  window.dispatch('unhandledrejection', { reason: 'Background response lost' });
  window.dispatch('error', { message: 'No line', filename: 'partial.js' });
  window.dispatch('error', { message: 'No column', filename: 'partial.js', lineno: 3 });
  window.dispatch('error', { message: 'Not on a page' });
  assert.deepEqual(telemetry.getRecentClientErrors(), [
    'Broken layout @ app.js:6:2',
    'Rejection: Background response lost',
    'No line @ partial.js',
    'No column @ partial.js:3',
    'Not on a page',
  ]);
  for (const message of ['first', 'second', 'third', 'fourth']) window.dispatch('error', { message });
  const recent = telemetry.getRecentClientErrors();
  assert.deepEqual(recent, ['No column @ partial.js:3', 'Not on a page', 'first', 'second', 'third']);
  recent.pop();
  assert.equal(telemetry.getRecentClientErrors().length, 5);
  telemetry.flushTelemetry();
  for (let i = 0; i < 200 && calls.length === 0; i++) {
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(calls.length, 1);
  const { ev: captured } = parseBody(calls[0]);
  assert.equal(captured.length, 8);
  assert.ok(
    captured.every((e) => {
      const meta = JSON.parse(e[6]);
      return e[1] === LEGACY_EVENT_CODES.client_error && meta.buildId === 'sample-build';
    }),
  );
  const firstMeta = JSON.parse(captured[0][6]);
  assert.equal(firstMeta.breadcrumbs.length, 15);
  assert.equal(firstMeta.breadcrumbs[0].message, 'visited 7');
});
