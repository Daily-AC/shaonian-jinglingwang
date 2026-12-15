import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeRoute } from '../../../server/ops/metrics.ts';

test('metrics keep the method and canonical path, never host, query or fragment', () => {
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
    assert.equal(normalizeRoute('   ' + method.toLowerCase() + '   /api/info?q=1#x '), method + ' /api/info');
    assert.equal(normalizeRoute('///', '  ' + method.toLowerCase() + ' '), method + ' /');
  }
  assert.equal(normalizeRoute('/api/login', 'invalid'), '/api/login');
  assert.equal(normalizeRoute('post /api/login', 'invalid'), 'POST /api/login');
  assert.equal(normalizeRoute('put /api/login', 'delete'), 'DELETE /put/api/login');
  assert.equal(normalizeRoute('BAD /url'), '/BAD/url');
  for (const url of ['', '/','///', '?k=v', '#intro', 'http://[bad', 'https://']) {
    assert.equal(normalizeRoute(url), '/');
  }
  for (const scheme of ['http', 'https']) {
    assert.equal(normalizeRoute(scheme + '://events.invalid//api//site///?a=2#test', 'head'), 'HEAD /api/site');
  }
  assert.equal(normalizeRoute(' raw// path /  /go/ '), '/raw/path/go');
  assert.equal(normalizeRoute('/a/ ._!?%#'), '/a/.__');
});

test('numeric slot, generic ID, uploaded file and opaque path segments have separate buckets', () => {
  for (const [value, want] of [
    ['/api/saves/0', '/api/saves/:slot'], ['/API/SAVES/123456', '/API/SAVES/:slot'],
    ['/saves/8', '/saves/:id'], ['/world/saves/7', '/world/saves/:id'], ['/api/item/4', '/api/item/:id'],
    ['/api/saves/a1', '/api/saves/a1'], ['/api/saves/1a', '/api/saves/1a'],
    ['/attachments/avatar.png', '/attachments/:file'], ['/ATTACHMENTS/5', '/ATTACHMENTS/:file'],
    ['/files/9', '/files/:id'], ['/1234567890123', '/:id'],
    ['/users/01234567-89ab-cdef-0123-456789ABCDEF', '/users/:id'],
    ['/users/00000000-0000-0000-0000-000000000000', '/users/:id'],
    ['/users/abcdefab-CDEF-abcd-EFAB-abcdefABCDEF', '/users/:id'],
    ['/files/0123456789_ab12cd34.png', '/files/:file'],
    ['/files/01234567891_0FaC3215A.AZ128ABZ', '/files/:file'],
    ['/files/0123456789_99999999.0', '/files/:file'],
    ['/files/012345678_aabbccdd.png', '/files/012345678_aabbccdd.png'],
    ['/files/0123456789_aabbccd.png', '/files/0123456789_aabbccd.png'],
    ['/files/0123456789_ab12cd34.123456789', '/files/0123456789_ab12cd34.123456789'],
    ['/files/0123456789_ab12cd34?x', '/files/0123456789_ab12cd34'],
    ['/files/0123456789_ab12cd34.png_', '/files/0123456789_ab12cd34.png_'],
    ['/x/0123456789a', '/x/0123456789a'], ['/x/0123456789ab', '/x/:token'],
    ['/x/ABCDEFabcdef', '/x/:token'], ['/x/0123456789abz', '/x/0123456789abz'],
    ['/x/z0123456789ab', '/x/z0123456789ab'],
  ]) assert.equal(normalizeRoute(value), want, value);
});

test('room identifiers are masked without merging ordinary action names', () => {
  for (const parent of ['room', 'rooms', 'match', 'matches', 'pvp', 'invite', 'lobbies', 'ROOM']) {
    for (const code of ['a1bc', 'wxyz00', 'abcdef', 'abcdEFGHIJKlmnop', 'rm_1234', 'room-Az49', 'pvp_zzaz', 'm-00bc']) {
      assert.equal(normalizeRoute('/' + parent + '/' + code), '/' + parent + '/:code');
    }
  }
  for (const staticName of [
    'queue', 'state', 'history', 'leaderboard', 'ratings', 'create', 'join',
    'u9a', 'qwert', 'abcdefghijklmnopq', 'x-y_1', 'bad_abcdef', 'abc_99a_', 'r-abc1',
  ]) assert.equal(normalizeRoute('/pvp/' + staticName), '/pvp/' + staticName);
  for (const code of ['AZ_09', '-A-1-', 'Z9'.repeat(8)]) assert.equal(normalizeRoute('/x/' + code), '/x/:code');
  for (const literal of ['a1bcd', 'AZ09', 'ABCDEF', 'AZ-9.9', 'AZ_09'.repeat(3) + 'AA']) {
    assert.equal(normalizeRoute('/x/' + literal), '/x/' + literal);
  }
});

test('route names have hard segment and total size limits', () => {
  const lower = 'q'.repeat(19);
  for (const id of [lower + '3', '7' + lower, lower + '_9-', lower.toUpperCase() + '9']) {
    assert.equal(normalizeRoute('/x/' + id), '/x/:token');
  }
  for (const name of [lower.slice(1) + '9', lower + '.', lower + 'a', 'a'.repeat(20) + '-_']) {
    assert.equal(normalizeRoute('/x/' + name), '/x/' + name);
  }
  assert.equal(normalizeRoute('/x/:named-param-' + lower), '/x/:' + ('named-param-' + lower).slice(0, 23));
  assert.equal(normalizeRoute('/x/' + 'z'.repeat(45)), '/x/' + 'z'.repeat(32));
  assert.equal(normalizeRoute('/a/b/c/d/e/f/g/h/i/j'), '/a/b/c/d/e/f/g/h');
  const long = ('/' + 'g'.repeat(32)).repeat(4);
  assert.equal(normalizeRoute(long), long.slice(0, 96));
  assert.equal(normalizeRoute(long, 'POST'), ('POST ' + long).slice(0, 96));
  assert.equal(normalizeRoute('/a/Az09._-!%中~x'), '/a/Az09._-____x');
});

test('a dynamic identifier must occupy exactly one complete path segment', () => {
  const id = '12345678-1234-1234-1234-123456789012';
  assert.equal(normalizeRoute('/x/' + id), '/x/:id');
  for (const path of ['z' + id, id + 'z']) assert.equal(normalizeRoute('/x/' + path), '/x/:token');
  const body = 'z' + '1'.repeat(19);
  assert.equal(normalizeRoute('/x/' + body), '/x/:token');
  for (const path of ['.' + body, body + '.', '1'.repeat(19) + '-', '1--23', 'x0123456789_ab12cd34.png']) {
    assert.equal(normalizeRoute('/x/' + path), '/x/' + path);
  }
  assert.equal(normalizeRoute('GETx'), '/GETx');
  assert.equal(normalizeRoute(' post    https://map.invalid/room/ab12#info  '), 'POST /room/:code');
});
