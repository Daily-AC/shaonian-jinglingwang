import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { hashPassword, verifyPassword } from '../../../server/db.ts';
import { createAppServer } from '../../../server/app.ts';
import { island } from './island.mjs';

const passphrase = () => crypto.randomBytes(16).toString('hex');
const create = 'auth/register';
const enter = 'auth/login';
const signedOut = { authenticated: false, user: null, slots: [] };

test('a cookie works over HTTPS, a new login displaces the old page and logout invalidates both credentials', async (t) => {
  const f = await island(t);
  const password = passphrase();
  const call = (path, headers, body) => fetch(f.url + '/api/' + path, {
    method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
  });
  const register = await call(create, { 'X-Forwarded-Proto': 'HTTPS, http' }, {
    username: '  Test_User  ', preferredQuwanId: ' 80001234 ', password,
  });
  assert.equal(register.status, 201);
  const session = await register.json();
  assert.equal(session.user.username, 'Test_User');
  assert.equal(session.user.quwanId, '80001234');
  assert.equal('password' in session.user, false);
  assert.equal('password_hash' in session.user, false);
  assert.deepEqual(session.slots, [null, null, null]);
  const cookie = register.headers.get('set-cookie');
  assert.ok(cookie.includes('HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000; Secure'));
  const browser = { Cookie: 'unknown; = ; bad=%xx; ' + cookie.split(';')[0] };
  const me = await (await call('auth/me', browser)).json();
  assert.equal(me.authenticated, true);
  assert.equal(me.user.id, session.user.id);
  const changed = await call('saves', { ...browser, 'X-Page-Account': '2' });
  assert.equal(changed.status, 401);
  assert.equal((await changed.json()).error, 'SESSION_REPLACED');
  const override = await call('auth/me', { ...browser, Authorization: 'Bearer unknown' });
  assert.deepEqual(await override.json(), signedOut);
  const ignored = await call('auth/me', { ...browser, Authorization: 'Other' });
  assert.equal((await ignored.json()).authenticated, true);
  const login = await call(enter, {}, { identifier: ' 80001234 ', password });
  assert.equal(login.status, 200);
  assert.equal(login.headers.get('set-cookie').includes('Secure'), false);
  const live = await login.json();
  assert.ok(live.token !== session.token);
  assert.equal(live.user.id, session.user.id);
  const stale = await call('auth/me', browser);
  assert.equal(stale.headers.get('x-session-replaced'), '1');
  assert.deepEqual(await stale.json(), signedOut);
  for (const path of ['saves', 'quota/state', 'pvp/history']) {
    const failed = await call(path, browser);
    assert.equal(failed.status, 401);
    assert.equal((await failed.json()).error, 'SESSION_REPLACED');
  }
  const bearer = { Authorization: 'bEaReR ' + live.token };
  const current = await call('auth/me', bearer);
  assert.equal((await current.json()).authenticated, true);
  const logout = await call('auth/logout', bearer, {});
  assert.equal(logout.status, 200);
  assert.ok(logout.headers.get('set-cookie').includes('Max-Age=0'));
  assert.deepEqual(await logout.json(), { ok: true });
  assert.deepEqual(await (await call('auth/me', bearer)).json(), signedOut);
  assert.equal((await call('auth/logout', {}, {})).status, 200);
});

test('registration and login accept only valid input and prevent username and trainer-number collisions', async (t) => {
  const f = await island(t);
  const { request } = f.user(1);
  const password = passphrase();
  const username = 'Sample-A';
  const register = (input, status = 400) => request(create, { password, username, ...input }, status, f.guest);
  for (const value of [undefined, ' ', 'ab', 'a'.repeat(25), 'with spaces']) {
    assert.equal((await register({ username: value })).error, 'INVALID_USERNAME');
  }
  for (const invalid of [false, 'short', 'z'.repeat(129), '\n' + password, password + '\u007f']) {
    assert.equal((await register({ password: invalid })).error, 'INVALID_PASSWORD');
  }
  assert.equal((await register({ preferredQuwanId: '00000000' })).error, 'INVALID_QUWAN_ID');
  assert.equal((await register({ preferredQuwanId: '70000001' }, 409)).error, 'QUWAN_ID_TAKEN');
  assert.equal((await register({ username: '70000001' }, 409)).error, 'USERNAME_TAKEN');
  const good = await register({ preferredQuwanId: '81000001' }, 201);
  assert.equal(good.user.displayName, username);
  assert.equal((await register({ preferredQuwanId: '81000002' }, 409)).error, 'USERNAME_TAKEN');
  f.tick(60000);
  for (const [identifier, invalid] of [[true, ''], ['', 'bad'], [username, ''], [username, false],
    [username, 'x'.repeat(129)], [username, 'not-the-same'], ['unknown', password]]) {
    assert.equal((await request(enter, { identifier, password: invalid }, 401, f.guest)).error, 'INVALID_CREDENTIALS');
  }
  const success = await request(enter, { identifier: username, password }, 200, f.guest);
  assert.equal(success.user.id, good.user.id);
  assert.equal(f.db.findUserByQuwanId(70000001), null);
  assert.equal(f.db.findUserByQuwanId(' '), null);
  assert.equal(f.db.findUserByQuwanId(' 81000001 ').id, good.user.id);
});

test('generated trainer numbers retry collisions but fail safely when allocation never finds a free value', async (t) => {
  const f = await island(t);
  f.user();
  const db = f.db;
  const password = passphrase();
  const random = t.mock.method(crypto, 'randomInt', (low, high) => {
    assert.equal(low, 10000000);
    assert.equal(high, 100000000);
    return 70000001;
  });
  assert.throws(() => db.createUser({ username: 'sample-a', password }), /Failed to allocate/);
  assert.equal(random.mock.callCount(), 64);
  random.mock.mockImplementation(() => 80000001);
  const made = db.createUser({ username: 'sample-a', password, preferredQuwanId: '' });
  assert.equal(made.user.quwanId, '80000001');
  const raw = db.getRawDb();
  for (const message of ['UNIQUE constraint failed', 'storage fault']) {
    raw.exec("CREATE TEMP TRIGGER block_create BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT,'" + message + "'); END");
    const createOne = () => db.createUser({ username: 'sample-b', password, preferredQuwanId: '80000002' });
    if (message.includes('UNIQUE')) assert.equal(createOne().error, 'ACCOUNT_EXISTS');
    else assert.throws(createOne, /storage fault/);
    raw.exec('DROP TRIGGER block_create');
    assert.equal(db.findUserByQuwanId('80000002'), null);
  }
});

test('failed session creation leaves the first login active, expiry is exact and replacement is idempotent', async (t) => {
  const f = await island(t);
  f.user();
  const db = f.db;
  const raw = db.getRawDb();
  const current = db.createSession(1);
  for (const invalid of [undefined, 'a', 'a'.repeat(15), 'a'.repeat(16), 'a'.repeat(256), 'a'.repeat(257)]) {
    assert.equal(db.getSessionState(invalid).status, 'missing');
  }
  raw.exec("CREATE TEMP TRIGGER block_login BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'unavailable'); END");
  assert.throws(() => db.createSession(1), /unavailable/);
  raw.exec('DROP TRIGGER block_login');
  assert.equal(db.getSessionUser(current.token).id, 1);
  f.tick(30 * 86400000 - 1);
  assert.equal(db.getSessionState(current.token).status, 'active');
  f.tick(1);
  assert.equal(db.getSessionState(current.token).status, 'missing');
  assert.equal(db.getSessionUser(current.token), null);
  const next = db.createSession(1);
  assert.equal(db.replaceUserSessions(1), 1);
  assert.equal(db.replaceUserSessions(1), 0);
  assert.equal(db.getSessionState(next.token).status, 'replaced');
  db.deleteSession(next.token);
  assert.equal(db.getSessionState(next.token).status, 'missing');
});

test('password hashes use independent salts and malformed stored data fails closed', () => {
  const sample = passphrase();
  const first = hashPassword(sample);
  const second = hashPassword(sample);
  assert.ok(first !== second);
  assert.ok(!first.includes(sample));
  assert.equal(verifyPassword(sample, first), true);
  assert.equal(verifyPassword(sample + 'x', second), false);
  const [algorithm, salt, digest] = second.split('$');
  for (const invalid of ['', 'invalid$hash$value', [algorithm, '', digest].join('$'), [algorithm, salt, ''].join('$'),
    [algorithm, salt, 'zz'].join('$'), [algorithm, 'zz', digest].join('$')]) {
    assert.equal(verifyPassword(sample, invalid), false);
  }
});

test('authentication throttles both endpoint and account buckets and releases them at the deadline', async (t) => {
  const f = await island(t);
  const { request } = f.user();
  for (const [path, input, status] of [[create, { username: 'Guest' }, 400], [enter, { identifier: 'Guest' }, 401]]) {
    const call = (expected, ip) => request(path, input, expected, { ...f.guest, retry: 60, headers: { 'X-Real-IP': ip } });
    for (let i = 0; i < 20; i++) await call(status, '127.0.0.1');
    const address = await call(429, '127.0.0.1');
    const account = await call(429, '127.0.0.2');
    assert.equal(address.error, 'RATE_LIMITED');
    assert.equal(account.error, 'RATE_LIMITED');
    assert.notEqual(address.message, account.message);
    f.tick(60000);
    await call(status, '127.0.0.1');
    f.tick(60000);
  }
  const app = createAppServer({ dbPath: ':memory:', assetArchiveDir: null, rateLimitMax: 0,
    rateLimitWindowMs: 1250, heartbeatIntervalMs: 0 });
  t.after(() => app.close());
  const { url } = await app.listen(0, '127.0.0.1');
  const denied = await fetch(url + '/api/auth/register', { method: 'POST', body: '{}' });
  assert.equal(denied.status, 429);
  assert.equal(denied.headers.get('retry-after'), '2');
  assert.equal((await denied.json()).error, 'RATE_LIMITED');
});

test('plain and gzipped telemetry share the same byte limits and reject invalid JSON without writes', async (t) => {
  const f = await island(t);
  const post = async (body, encoding = 'identity') => {
    const res = await fetch(f.url + '/api/telemetry', { method: 'POST', body, headers: { 'Content-Encoding': encoding } });
    const parsed = await res.json();
    return [res.status, parsed.error ?? parsed.accepted];
  };
  for (const invalid of ['{', 'null', '[]', '1']) assert.deepEqual(await post(invalid), [400, 'INVALID_JSON']);
  assert.deepEqual(await post('  '), [400, 'INVALID_SESSION_ID']);
  assert.deepEqual(await post('{}', 'br'), [400, 'INVALID_JSON']);
  assert.deepEqual(await post('{}', 'gzip'), [400, 'INVALID_JSON']);
  const full = JSON.stringify({ sessionId: 'request', events: [{ eventName: 'splash_view' }] }).padEnd(65536);
  assert.deepEqual(await post(full), [202, 1]);
  assert.deepEqual(await post(gzipSync(full), 'GZIP'), [202, 1]);
  assert.deepEqual(await post(full + ' '), [413, 'PAYLOAD_TOO_LARGE']);
  assert.deepEqual(await post(gzipSync(full + ' '), 'gzip'), [413, 'PAYLOAD_TOO_LARGE']);
  assert.equal(f.db.getTelemetrySummary().totalEvents, 2);
});
