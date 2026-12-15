import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { isAuthorizedQuotaAdmin } from '../../../server/quota/auth.ts';

// This test file runs in its own Node test process. Never inspect host credentials.
delete process.env.SNJLW_ADMIN_TOKEN;
const allowed = (headers, options) => isAuthorizedQuotaAdmin({ headers }, options);

test('a missing admin configuration fails closed even for nonempty headers', () => {
  const local = randomBytes(24).toString('hex');
  const headers = { authorization: 'Bearer ' + local };
  const unconfigured = { get headers() { throw new Error('Disabled admin routes must not inspect credentials'); } };
  for (const expectedToken of [null, '', '  ', '\t', 2, false]) {
    assert.equal(isAuthorizedQuotaAdmin(unconfigured, { expectedToken }), false);
  }
  assert.equal(allowed(headers), false);
  process.env.SNJLW_ADMIN_TOKEN = local;
  try {
    assert.equal(allowed(headers), true);
    assert.equal(allowed(headers, {}), true);
    for (const expectedToken of [null, undefined, '', '   ', 3, {}]) {
      assert.equal(allowed(headers, { expectedToken }), false);
    }
  } finally {
    delete process.env.SNJLW_ADMIN_TOKEN;
  }
});

test('a nonempty bearer takes priority; malformed or missing credentials never grant access', () => {
  const local = randomBytes(24).toString('hex');
  const options = { expectedToken: local };
  const fallback = { 'x-admin-token': '  ' + local + '  ' };
  assert.equal(allowed({ authorization: ' bEaReR \t  ' + local + '  ' }, options), true);
  assert.equal(allowed(fallback, options), true);
  assert.equal(allowed({ ...fallback, authorization: 'Basic ignored' }, options), true);
  assert.equal(allowed({ ...fallback, authorization: 'Bearer  ' }, options), true);
  assert.equal(allowed({ ...fallback, authorization: [local] }, options), true);
  assert.equal(allowed({ authorization: 'Bearer ' + local, 'x-admin-token': 'wrong' }, options), true);
  assert.equal(allowed({ ...fallback, authorization: 'Bearer wrong' }, options), false);
  for (const authorization of [
    undefined, [local], local, 'Bearer', 'Bearer  ', 'Bearer' + local, 'XBearer ' + local,
    'Basic ' + local, 'Bearer ' + local + 'x', 'Bearer ' + local.slice(1),
  ]) assert.equal(allowed({ authorization }, options), false);
  for (const value of [null, [local], '', ' ', false, local + 'x']) {
    assert.equal(allowed({ 'x-admin-token': value }, options), false);
  }
  const single = { expectedToken: 'x' };
  assert.equal(allowed({ authorization: 'Bearer x' }, single), true);
  assert.equal(allowed({ 'x-admin-token': 'x' }, single), true);
  assert.equal(allowed({ authorization: 'Bearer x\ntrailing' }, single), false);
});
