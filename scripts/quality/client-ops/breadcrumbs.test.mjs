import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BreadcrumbTracker, DEFAULT_MAX_BREADCRUMBS, MAX_BREADCRUMB_MESSAGE_LEN, MAX_BREADCRUMB_DATA_KEYS,
  MAX_BREADCRUMB_KEY_LEN, MAX_BREADCRUMB_VALUE_LEN, collapseControlChars, sanitizeBreadcrumbData,
  sanitizeBreadcrumbEntry, stripSensitiveTokens,
} from '../../../src/features/ops/breadcrumbs.ts';

// These are invented strings, never request headers or real session data.
test('diagnostics retain printable text, remove ASCII controls and preserve only requested line breaks', () => {
  const dirty = ' \u0000\u0008岛\t灯\n  会\r\n  🌊\u001f \u007f\u0080';
  assert.equal(collapseControlChars(dirty), ' 岛 灯   会    🌊 \u0080');
  assert.equal(collapseControlChars(dirty, true), ' 岛 灯\n  会 \n  🌊 \u0080');
  assert.equal(stripSensitiveTokens(dirty), '岛 灯 会 🌊 \u0080');
  assert.equal(stripSensitiveTokens(dirty, true), '岛 灯\n会\n🌊 \u0080');
  assert.equal(stripSensitiveTokens('\n a \t b \n \n  c\n d  ', true), 'a b\nc\nd');
  assert.equal(stripSensitiveTokens('  ! " # $  % & +  🌊 '), '! " # $ % & + 🌊');
});

test('sensitive URL arguments, headers, two token formats and email addresses never reach the event queue', () => {
  const names = ['access_token', 'refresh_token', 'id_token', 'token', 'auth', 'authorization', 'api_key', 'apikey',
    'key', 'secret', 'password', 'passwd', 'pwd', 'session', 'session_id', 'sid', 'snjlw_sid', 'cookie', 'sig', 'signature', 'code', 'webhook'];
  for (const [i, name] of names.entries()) {
    const key = i % 2 ? name.toUpperCase() : name;
    for (const sep of ['?', '&']) {
      const start = '/local' + sep + key + '=';
      const cleaned = stripSensitiveTokens(start + 'fakeTest' + i + '#screen');
      // Header-shaped fields also remove trailing text in their field.
      assert.equal(cleaned, start + '[redacted]' + (['authorization', 'cookie'].includes(name) ? '' : '#screen'));
    }
  }
  for (const bound of ['&', '#', ' ', ')', '"', "'"]) {
    assert.equal(stripSensitiveTokens('?token=sample' + bound + 'next'), '?token=[redacted]' + bound + 'next');
  }
  assert.equal(stripSensitiveTokens('token=abc ?untoken=123 &unkey=value ?token='), 'token=abc ?untoken=123 &unkey=value ?token=');
  assert.equal(stripSensitiveTokens('?pwd=test1&auth=test2&note=ok'), '?pwd=[redacted]&auth=[redacted]&note=ok');
  for (const name of ['Authorization', 'Cookie', 'set-cookie', 'X-ADMIN-TOKEN']) {
    for (const sep of [': ', '=', '  :   ']) {
      assert.equal(stripSensitiveTokens(name + sep + 'fake; end'), name + sep.replace(/ +/g, ' ') + '[redacted]; end');
    }
  }
  for (const bound of [';', ',', "'", '"', '\n']) {
    assert.equal(stripSensitiveTokens('Cookie: demo' + bound + 'next', true), 'Cookie: [redacted]' + bound + 'next');
  }
  assert.equal(stripSensitiveTokens('unCookie:test Cookie:abc'), 'unCookie:test Cookie:abc');
  assert.equal(stripSensitiveTokens('Bearer a_+/=- BEARER xxxxxx'), 'Bearer [redacted] BEARER [redacted]');
  assert.equal(stripSensitiveTokens('NoBearer abcdef Bearer abcde'), 'NoBearer abcdef Bearer abcde');
  assert.equal(stripSensitiveTokens('Bearer abcdef~.x+123/='), 'Bearer [redacted]');
  const fake = (n, m = 8, p = 8) => ['eyJ' + 'x'.repeat(n), 'a'.repeat(m), 'T'.repeat(p)].join('.');
  assert.equal(stripSensitiveTokens(fake(8) + ' ' + fake(12, 12, 12)), '[jwt] [jwt]');
  for (const short of [fake(7), fake(8, 7), fake(8, 8, 7), 'x' + fake(8)]) assert.equal(stripSensitiveTokens(short), short);
  const address = (n, host, tld) => 'a'.repeat(n) + '@' + 'b'.repeat(host) + '.' + 'z'.repeat(tld);
  for (const [n, host, tld] of [[1, 1, 2], [64, 128, 16], [8, 9, 3]]) {
    assert.equal(stripSensitiveTokens(address(n, host, tld)), '[email]');
  }
  for (const value of [address(65, 1, 2), address(1, 129, 2), address(1, 1, 17), address(1, 1, 1)]) {
    assert.equal(stripSensitiveTokens(value), value);
  }
  assert.equal(stripSensitiveTokens('qa+guest@local.invalid another@sample.test'), '[email] [email]');
});

test('breadcrumb fields never retain a nested payload, oversized string or credential', () => {
  assert.deepEqual([DEFAULT_MAX_BREADCRUMBS, MAX_BREADCRUMB_MESSAGE_LEN, MAX_BREADCRUMB_DATA_KEYS,
    MAX_BREADCRUMB_KEY_LEN, MAX_BREADCRUMB_VALUE_LEN], [15, 160, 8, 32, 80]);
  for (const invalid of [null, [], 3, 'a', {}, { x: Infinity, y: NaN, z: {}, list: [], nested: () => 1 }]) {
    assert.equal(sanitizeBreadcrumbData(invalid), undefined);
  }
  const fields = sanitizeBreadcrumbData({
    '  ': 'bad', '\u0000': 'bad', bad: NaN, tree: { inner: true }, pile: [],
    ['L'.repeat(33)]: 'x'.repeat(81), ' key\t': 'ignored', ' n\u0000 ': 0, small: -2.5,
    flag: true, quiet: false, empty: null, eighth: '  /a?key=dummy  ', last: 'no',
  });
  assert.deepEqual(fields, { ['L'.repeat(32)]: 'x'.repeat(80), key: '[redacted]', n: 0, small: -2.5,
    flag: true, quiet: false, empty: null, eighth: '/a?key=[redacted]' });
  for (const name of ['token', 'secret', 'password', 'passwd', 'pwd', 'auth', 'authorization', 'cookie', 'session',
    'sid', 'apikey', 'api_key', 'key', 'sig', 'signature', 'webhook']) {
    for (const key of [name, 'x.' + name.toUpperCase(), 'x_' + name + '_tag', name + '-value']) {
      assert.deepEqual(sanitizeBreadcrumbData({ [key]: 123 }), { [key]: '[redacted]' });
    }
  }
  assert.deepEqual(sanitizeBreadcrumbData({ monkey: 10, notebook: 'abc', sigil: 'kept', key: null, pwd: false }),
    { monkey: 10, notebook: 'abc', sigil: 'kept', key: null, pwd: false });
  assert.equal(sanitizeBreadcrumbEntry({ ts: 2, kind: 'action', message: null }), null);
  assert.equal(sanitizeBreadcrumbEntry({ ts: 2, kind: 'action', message: '\t ' }), null);
  assert.deepEqual(sanitizeBreadcrumbEntry({ ts: 1.9, kind: 'bad', message: 'abcdef', data: { key: 'sample' } }, 3),
    { ts: 1, kind: 'custom', message: 'abc', data: { key: '[redacted]' } });
  for (const ts of ['1', Infinity]) {
    assert.deepEqual(sanitizeBreadcrumbEntry({ ts, kind: 'map', message: 2 }), { ts: 0, kind: 'map', message: '2' });
  }
});

test('breadcrumb history preserves input order, bounds, clear behavior and detached snapshots', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 34567 });
  const tracker = new BreadcrumbTracker();
  const kinds = ['action', 'modal', 'map', 'network', 'battle', 'ws', 'console', 'custom'];
  for (const kind of kinds) assert.deepEqual(tracker.push(kind, ' '), { ts: 34567, kind, message: kind });
  assert.equal(tracker.push('other', '').message, 'custom');
  assert.equal(tracker.push('map', 'x'.repeat(161)).message.length, 160);
  for (let i = 0; i < 16; i++) tracker.push('map', 'go ' + i);
  assert.equal(tracker.size, 15);
  assert.deepEqual(tracker.snapshot().map(x => x.message), Array.from({ length: 15 }, (_, i) => 'go ' + (i + 1)));
  tracker.clear();
  assert.equal(tracker.size, 0);
  const one = new BreadcrumbTracker({ maxItems: 0, maxMessageLen: 4, now: () => 55.9 });
  one.push('modal', 'old');
  const item = one.push('network', 'n'.repeat(25), { ok: true, nested: { bad: true } });
  assert.deepEqual(item, { kind: 'network', ts: 55, message: 'n'.repeat(24), data: { ok: true } });
  item.data.ok = false;
  item.message = 'modified';
  const copy = one.snapshot();
  assert.equal(copy.length, 1);
  assert.equal(copy[0].data.ok, true);
  copy[0].data.ok = false;
  copy[0].ts = 100;
  assert.deepEqual(one.snapshot(), [{ kind: 'network', ts: 55, message: 'n'.repeat(24), data: { ok: true } }]);
  const huge = new BreadcrumbTracker({ maxItems: 300, maxMessageLen: 1000 });
  for (let i = 0; i < 60; i++) huge.push('map', 'a'.repeat(410));
  assert.equal(huge.size, 50);
  assert.equal(huge.snapshot()[0].message.length, 400);
});

test('non-breaking spaces collapse in single-line messages and credentials can follow multiple spaces', () => {
  assert.equal(stripSensitiveTokens('a\u00a0b'), 'a b');
  assert.equal(stripSensitiveTokens('Bearer   sample'), 'Bearer [redacted]');
});
