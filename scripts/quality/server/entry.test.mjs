import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { createAppServer as createGame } from '../../../server/app.ts';

const entry = new URL('../../../server/index.ts', import.meta.url).href;
const starts = [];
// Capture startup options before applying a hard safety boundary. Even an
// altered default must never bind an external port or open an existing store.
export function createAppServer(options) {
  const game = createGame({ dbPath: ':memory:', assetArchiveDir: null, heartbeatIntervalMs: 0 });
  const state = { options, game, closes: 0, drain: Promise.withResolvers() };
  starts.push(state);
  return {
    listen: async () => {
      state.address = await game.listen(0, '127.0.0.1');
      return state.address;
    },
    close: async () => {
      state.closes++;
      await state.drain.promise;
    },
  };
}

const cases = [
  { env: {}, port: 8795, host: '127.0.0.1', first: 'SIGINT' },
  { env: { PORT: 'bad', HOST: 'localhost' }, port: 8795, host: 'localhost', first: 'SIGTERM' },
  { env: { PORT: '0', BIND: '127.0.0.1', HOST: 'localhost', SNJLW_DB_PATH: ':memory:', SNJLW_DIST_DIR: 'test-assets' },
    port: 0, host: '127.0.0.1', first: 'SIGTERM' },
];
for (const [index, { env, port, host, first }] of cases.entries()) {
  test('server startup, loopback health and one graceful shutdown (' + first + ', case ' + index + ')', async t => {
    const hook = registerHooks({
      resolve(id, context, next) {
        if (id === './app.ts' && context.parentURL?.startsWith(entry + '?')) {
          return { shortCircuit: true, url: import.meta.url };
        }
        return next(id, context);
      },
    });
    t.after(() => hook.deregister());
    const signals = ['SIGTERM', 'SIGINT'];
    const existing = new Set(signals.flatMap(s => process.listeners(s)));
    const added = sig => process.listeners(sig).filter(fn => !existing.has(fn));
    t.after(async () => {
      for (const sig of signals) for (const fn of added(sig)) process.removeListener(sig, fn);
      for (const state of starts.splice(0)) {
        state.drain.resolve();
        await state.game.close();
      }
    });
    // Each test file has its own Node process.
    for (const key of ['PORT', 'HOST', 'BIND', 'SNJLW_DB_PATH', 'SNJLW_DIST_DIR']) delete process.env[key];
    Object.assign(process.env, env);
    const output = [], exits = [];
    t.mock.method(console, 'log', line => output.push(line));
    t.mock.method(process, 'exit', code => exits.push(code));
    await import(entry + '?case=' + index);
    assert.equal(starts.length, 1);
    const [{ address, options, drain, game }] = starts;
    assert.deepEqual(options, { port, host, dbPath: env.SNJLW_DB_PATH ?? resolve('data/snjlw.sqlite'),
      distDir: env.SNJLW_DIST_DIR ?? resolve('dist') });
    assert.deepEqual(output, ['[snjlw-server] listening on ' + address.url + ' (db=' + options.dbPath + ', dist=' + options.distDir + ')']);
    const response = await fetch(address.url + '/api/health', { signal: AbortSignal.timeout(2000), redirect: 'error' });
    assert.equal(response.status, 200);
    const health = await response.json();
    assert.equal(health.ok, true);
    assert.equal(health.wsOnlineCount, 0);
    const second = first === 'SIGINT' ? 'SIGTERM' : 'SIGINT';
    assert.deepEqual(signals.map(s => added(s).length), [1, 1]);
    added(first)[0]();
    added(second)[0]();
    assert.deepEqual(output.slice(1), ['[snjlw-server] received ' + first + ', closing...']);
    assert.equal(starts[0].closes, 1);
    assert.deepEqual(exits, []);
    await game.close();
    drain.resolve();
    await new Promise(done => setImmediate(done));
    assert.deepEqual(exits, [0]);
  });
}
