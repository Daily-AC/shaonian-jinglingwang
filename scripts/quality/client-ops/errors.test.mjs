import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BreadcrumbTracker } from '../../../src/features/ops/breadcrumbs.ts';
import {
  attachGlobalErrorCapture, computeErrorFingerprint, createClientErrorMeta, isNoiseClientError,
  normalizeErrorMessage, normalizeErrorStack, normalizeStackFrame,
} from '../../../src/features/ops/errors.ts';

test('browser, third-party and opaque errors are ignored without hiding similar game messages', () => {
  for (const message of ['Script error.', 'Script error', ' uncaught SCRIPT ERROR. ', 'Uncaught  Script error',
    'ResizeObserver loop limit exceeded', 'ResizeObserver loop completed with undelivered notifications',
    'Ad loaded,but response or ad data is empty', 'Ad loaded,  but response or ad data is empty',
    'WeixinJSBridge is not defined', 'vivoNewsDetailPage', 'Object Not Found Matching Id: 7',
    'Non-Error promise rejection captured with value:undefined', 'Non-Error promise rejection captured with value:  undefined']) {
    assert.equal(isNoiseClientError({ message }), true, message);
  }
  for (const message of ['my Script error.', 'Script error. (battle)', 'Script errorx', 'UncaughtScript error.',
    'ResizeObserver on battle resize', 'Object Not Found Matching Id', 'Ad loaded', 'NetworkError']) {
    assert.equal(isNoiseClientError({ message }), false, message);
  }
  assert.equal(isNoiseClientError({}), false);
  assert.equal(isNoiseClientError({ name: 'Script error.' }), false);
  for (const field of ['message', 'source', 'stack']) {
    for (const scheme of ['chrome-extension', 'moz-extension', 'safari-extension', 'safari-web-extension',
      'ms-browser-extension', 'edge-extension', 'opera-extension', 'extension', 'WEBKIT-MASKED-URL']) {
      assert.equal(isNoiseClientError({ [field]: scheme + '://local/content.js' }), true);
    }
    for (const host of ['googlesyndication.com', 'doubleclick.net', 'googleadservices.com', 'adservice.google',
      'translate.googleapis.com', 'translate.google.', 'immersive-translate', 'caiyunapp.com', 'fanyi.youdao.com',
      'hm.baidu.com', 'bdstatic.com/hm.js', 'ucbrowser', 'baiduboxapp']) {
      assert.equal(isNoiseClientError({ [field]: 'at frame (' + host.toUpperCase() + ')' }), true, host);
    }
    assert.equal(isNoiseClientError({ [field]: 'extension:file' }), false);
    assert.equal(isNoiseClientError({ [field]: 'at game (doubleclickxnet)' }), false);
  }
});

test('stable signatures ignore source coordinates, UUIDs, cache parameters and build hashes', () => {
  assert.equal(normalizeErrorMessage(' attempt 1 in https://test.invalid/client/a/chunk-abcdef.mjs?x=55#next ' +
    ':137:3 ignored:9 | afa20283cbdc | 8901abcd-5678-1234-abcd-abcdef000012 '),
    'attempt <n> in a/chunk-[hash].mjs ignored | <hex> | <uuid>');
  assert.equal(normalizeErrorMessage('a:123 test:3:55 yet:5z 0123456789 012345678 1234a 0111111111111'),
    'a test yet:5z <hex> <n> 1234a <hex>');
  assert.equal(normalizeErrorMessage('a-abcdE.js b-abcDeF.ts c-abcDEF.tsx d-abcdef.css e-_abc-86.JS'),
    'a-abcdE.js b-[hash].ts c-[hash].tsx d-[hash].css e-[hash].JS');
  assert.equal(normalizeErrorMessage('a-abcdef.jsExtra + b-abcdefXjs'), 'a-abcdef.jsExtra + b-abcdefXjs');
  assert.equal(normalizeErrorMessage('Test (HTTP://case.invalid/aa/bb/abc.js) and https://other.invalid/a/b/c/d.css#k'),
    'Test (bb/abc.js) and c/d.css');
  assert.equal(normalizeErrorMessage('x'.repeat(222)).length, 220);
  assert.equal(normalizeErrorMessage('abcdef', 2), 'ab');
  assert.equal(normalizeStackFrame(' at run  (https://qa.invalid/run/dir/a-main.js?state=2:44:3) '), 'at run (dir/a-main.js)');
  assert.equal(normalizeStackFrame('at build (game-ab_Cd9.tsx:42:1)'), 'at build (game-[hash].tsx)');
  assert.equal(normalizeStackFrame('at test (app.js:22:7) at x (m.js:99)'), 'at test (app.js) at x (m.js)');
  assert.equal(normalizeStackFrame('at f (demo-abcdef.css:12:8)'), 'at f (demo-abcdef.css)');
  assert.equal(normalizeStackFrame('at w (demo.mjs?stage:12) at z (more.js#mode:3:2)'), 'at w (demo.mjs) at z (more.js)');
  assert.equal(normalizeStackFrame('at t:4z x:8:21'), 'at t:4z x');
  const raw = 'Error: X\r\n at one (app.js?build:2:3)\n @abc.js#t:23:44\r\n at other (abc.js:12:34)\n at x';
  assert.equal(normalizeErrorStack(raw), 'at one (app.js) | @abc.js | at other (abc.js)');
  assert.equal(normalizeErrorStack(raw, 2), 'at one (app.js) | @abc.js');
  assert.equal(normalizeErrorStack('Header\\n\rnext\n\n last '), 'next | last');
  assert.equal(normalizeErrorStack(null), '');
  assert.equal(normalizeErrorStack('single line'), '');
  assert.equal(normalizeErrorStack('Header\n in at call (x)\n not a frame\nat kept'), 'at kept');
  assert.equal(computeErrorFingerprint(''), 'fp_878f5675c3981e4c');
  assert.equal(computeErrorFingerprint('failure'), 'fp_7ee270f18d31841f');
  assert.equal(computeErrorFingerprint('éÿ水灯🌊'), 'fp_505a0e65234cddd3');
  assert.equal(computeErrorFingerprint('Error: 网络失败 34'), 'fp_d4f056012a16c237');
  assert.equal(computeErrorFingerprint('Error: 网络失败 2'), 'fp_d4f056012a16c237');
  const variant = (id, hash, host) => computeErrorFingerprint('assets missing',
    'Error header\n at enter (https://' + host + '/x/y/widget-' + hash + '.ts:' + id + ':12)',
    'https://' + host + '/q/y/z/game.js?cache=' + id);
  assert.equal(variant(42, 'abcdef', 'local.invalid'), 'fp_d13333a6cf1e8c8f');
  assert.equal(variant(1, '9_xu-12', 'other.invalid'), 'fp_d13333a6cf1e8c8f');
  assert.notEqual(computeErrorFingerprint('assets missing', raw), variant(1, '9_xu-12', 'other.invalid'));
});

test('client-error payloads keep only bounded diagnostics and the newest fifteen meaningful breadcrumbs', () => {
  for (const message of ['', '   ', '\u0000']) {
    assert.deepEqual(createClientErrorMeta({ message, stack: ' \n ', name: '  ', source: ' ', breadcrumbs: [] }, '   '), {
      message: 'Unknown error', buildId: null, fingerprint: 'fp_707d7b334c52b9fe', kind: 'manual', breadcrumbs: [],
    });
  }
  const crumbs = Array.from({ length: 18 }, (_, ts) => ({ ts, kind: 'custom', message: ts === 17 ? ' ' : 'step ' + ts }));
  const data = createClientErrorMeta({
    kind: 'error', message: 'm'.repeat(290), stack: 's'.repeat(810), name: 'n'.repeat(50),
    source: 'https://local.invalid/a/b/c/d.js?key=local', lineno: 1, colno: 2, breadcrumbs: crumbs,
  }, 'b'.repeat(66));
  assert.equal(data.kind, 'error');
  assert.equal(data.message, 'm'.repeat(260));
  assert.equal(data.stack, 's'.repeat(800));
  assert.equal(data.name, 'n'.repeat(48));
  assert.equal(data.source, 'b/c/d.js');
  assert.equal(data.buildId, 'b'.repeat(64));
  assert.equal(data.lineno, 1);
  assert.equal(data.colno, 2);
  assert.deepEqual(data.breadcrumbs, crumbs.slice(3, 17));
  assert.match(data.fingerprint, /^fp_[0-9a-f]{16}$/);
  for (const x of [-1, 0, 0.7, '5', NaN]) {
    const meta = createClientErrorMeta({ message: 'diagnostic', lineno: x, colno: x });
    assert.ok(!('lineno' in meta));
    assert.ok(!('colno' in meta));
  }
  for (const input of ['#ignored', 'https://local.invalid/', '?query', ' ']) {
    assert.equal(createClientErrorMeta({ message: 'test', source: input }).source, undefined);
  }
  assert.equal(createClientErrorMeta({ message: 'test', source: 'http://qa.invalid/' + 'a'.repeat(161) }).source, 'a'.repeat(160));
  assert.equal(createClientErrorMeta({ message: 'test', source: 'src/main.ts#frag' }).source, 'src/main.ts');
  assert.equal(createClientErrorMeta({ message: 'test', source: 'a'.repeat(161) }).source, 'a'.repeat(160));
});

function capture(options = {}) {
  const handlers = new Map();
  const removed = [];
  const events = [];
  const calls = [];
  const send = (...args) => events.push(args);
  const target = {
    addEventListener: (key, handler) => handlers.set(key, handler),
    removeEventListener: (key, handler) => {
      assert.equal(handlers.get(key), handler);
      handlers.delete(key);
      removed.push(key);
    },
  };
  const dispose = attachGlobalErrorCapture({ target, send, onCaptured: meta => calls.push(meta), ...options });
  return { events, calls, dispose, handlers, removed };
}

test('global capture deduplicates for exactly five seconds, suppresses noise and stops after disposal', () => {
  let now = 0;
  const breadcrumbs = new BreadcrumbTracker({ now: () => now });
  const view = capture({ now: () => now, buildId: 'ignored', getBuildId: () => 'local-build', breadcrumbs });
  const error = view.handlers.get('error');
  const promise = view.handlers.get('unhandledrejection');
  error({});
  error({ message: '' });
  error({ message: 'Script error.' });
  error({ message: 'bad', filename: 'extension://local/other' });
  promise({ reason: 'WeixinJSBridge is not defined' });
  assert.equal(view.events.length, 0);
  breadcrumbs.push('map', 'arrive');
  const failure = new TypeError('oops');
  failure.stack = 'TypeError: oops\nat act (main.js:1:3)';
  const packet = { error: failure, filename: 'local.js#x', message: 'ignored', lineno: 9, colno: 3 };
  error(packet);
  now = 4999;
  error(packet);
  assert.equal(view.events.length, 1);
  now = 5000;
  error(packet);
  assert.equal(view.events.length, 2);
  const [name, meta] = view.events[0];
  assert.equal(name, 'client_error');
  assert.deepEqual(meta, { name: 'TypeError', message: 'TypeError: oops', kind: 'error', buildId: 'local-build',
    stack: failure.stack, source: 'local.js', lineno: 9, colno: 3,
    breadcrumbs: [{ ts: 0, kind: 'map', message: 'arrive' }], fingerprint: meta.fingerprint });
  assert.deepEqual(view.calls, [meta, meta]);
  view.dispose();
  view.dispose();
  assert.equal(view.handlers.size, 0);
  assert.deepEqual(view.removed, ['error', 'unhandledrejection']);
  error({ message: 'later' });
  promise({ reason: 'later promise' });
  assert.equal(view.calls.length, 2);
});

test('promise capture handles cyclic, scalar, browser and Error rejection shapes with bounded reports', () => {
  const view = capture({ dedupeWindowMs: -10, now: () => 1, buildId: 'fixture', maxEvents: 14.9 });
  const promise = view.handlers.get('unhandledrejection');
  const cycle = { name: 'Cycle' };
  cycle.self = cycle;
  const unnamed = new Error('');
  unnamed.name = '';
  unnamed.stack = '';
  const failure = new TypeError('bad');
  failure.stack = 'TypeError: bad';
  const inputs = [failure, unnamed, 'string', { name: 'Named', message: 'data', stack: 'trace' }, cycle, { x: 32 },
    { message: ' ', name: 3, stack: 5 }, 0, undefined, null, false];
  inputs.forEach(reason => promise({ reason }));
  assert.deepEqual(view.calls.map(m => m.message), ['TypeError: bad', 'Error', 'string', 'data',
    'Unhandled rejection (object)', '{"x":32}', '{"message":" ","name":3,"stack":5}', '0',
    'Unhandled rejection', 'Unhandled rejection', 'false']);
  assert.equal(view.calls[3].stack, 'trace');
  assert.equal(view.calls[3].name, 'Named');
  assert.equal(view.calls[4].name, 'Cycle');
  assert.ok(view.calls.every(m => m.kind === 'unhandledrejection' && m.buildId === 'fixture'));
  const error = view.handlers.get('error');
  error({ message: 'standard', filename: 3, lineno: 'bad', colno: 'bad' });
  error({ error: unnamed, message: 'empty error' });
  unnamed.message = 'no name';
  error({ error: unnamed });
  error({ message: 'over budget' });
  assert.deepEqual(view.calls.slice(-3).map(item => item.message), ['standard', 'empty error', 'Error: no name']);
  assert.equal(view.calls.length, 14);
  view.dispose();
});

test('browser defaults limit diagnostics to twelve and a missing browser returns an inert cleanup', t => {
  const dispose = attachGlobalErrorCapture({ send: () => assert.fail('no event target') });
  dispose();
  const before = globalThis.window;
  globalThis.window = new EventTarget();
  t.after(() => { if (before === undefined) delete globalThis.window; else globalThis.window = before; });
  const events = [];
  const done = attachGlobalErrorCapture({ send: (key, meta) => events.push([key, meta]) });
  const fire = message => window.dispatchEvent(Object.assign(new Event('error'), { message }));
  for (let i = 0; i < 15; i++) fire('fault ' + String.fromCharCode(65 + i));
  assert.equal(events.length, 12);
  assert.equal(events[11][1].message, 'fault L');
  assert.ok(events.every(([key, meta]) => key === 'client_error' && meta.buildId === null));
  done();
  const small = capture({ maxEvents: 0 });
  small.handlers.get('error')({ message: 'first' });
  small.handlers.get('error')({ message: 'next' });
  assert.equal(small.calls.length, 1);
  small.dispose();
});

test('short URLs, blank frames and Firefox stack lines retain useful distinctions and stable padding', () => {
  assert.equal(normalizeErrorMessage('GET http://qa.invalid/only.js'), 'GET only.js');
  assert.equal(normalizeErrorMessage('GET http://qa.invalid'), 'GET');
  assert.equal(normalizeErrorMessage('x:1:abcd'), 'x:abcd');
  assert.equal(normalizeStackFrame('at f (http://qa.invalid/p/visible.js:7:9)'), 'at f (p/visible.js)');
  assert.equal(normalizeStackFrame('at b (demo-xyxyxy.js:3:5)'), 'at b (demo-[hash].js)');
  assert.equal(normalizeStackFrame('at fn HTTPS://qa.invalid/aa//only.js'), 'at fn aa/only.js');
  assert.equal(normalizeStackFrame('at foo ?tag bar'), 'at foo bar');
  assert.equal(normalizeStackFrame('at fn ?tag'), 'at fn');
  assert.equal(normalizeErrorStack('header\n\n\nfirst\nsecond\nthird', 2), 'first | second');
  assert.equal(normalizeErrorStack('Header\n?tag\nnext'), 'next');
  assert.equal(normalizeErrorStack('Error\n  at fn\nnoise\n skipped'), 'at fn');
  assert.equal(normalizeErrorStack('Error\nplain\ncall@/app.js:7:9\nnoise'), 'call@/app.js');
  assert.equal(normalizeErrorStack('Error\nnot a frame@/app.js:7:9\nat fn'), 'at fn');
  assert.equal(computeErrorFingerprint('V'), 'fp_17930b2903542978');
  assert.equal(computeErrorFingerprint('\\'), 'fp_04f1682b21f5df5a');
  const id = source => computeErrorFingerprint('load', null, source);
  assert.equal(id('http://qa.invalid'), id(''));
  assert.equal(id('https://qa.invalid/only.js'), id('only.js'));
  assert.equal(id('https://qa.invalid/app-ABccdd.js'), id('app-12BB_z.js'));
  assert.notEqual(id('xhttps://qa.invalid'), id('x'));
  assert.notEqual(id('app-A.js'), id('app-C.js'));
  assert.equal(createClientErrorMeta({ message: 'load', source: '/a/b/c/d.js' }).source, '/a/b/c/d.js');
  assert.equal(createClientErrorMeta({ message: 'load', source: 'xhttps://qa.invalid/file.js' }).source, 'xhttps://qa.invalid/file.js');
});

test('rejection capture ignores malformed names and uses elapsed time from the last accepted report', () => {
  let now = 9000;
  const box = capture({ now: () => now, dedupeWindowMs: 100 });
  const fail = box.handlers.get('unhandledrejection');
  const reason = { name: ['invalid'], message: 'network lost', stack: 'at load' };
  fail({ reason });
  now += 99;
  fail({ reason });
  assert.equal(box.events.length, 1);
  assert.equal(box.calls[0].name, undefined);
  now += 1;
  fail({ reason });
  assert.equal(box.events.length, 2);
  box.dispose();
});
