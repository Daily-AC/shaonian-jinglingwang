import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, h, mount, unmount } from '../dom.mjs';
import { choose } from '../menus/kit.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { BattleCenterModal } from '../../../src/components/BattleCenterModal.tsx';
import { useQuotaState } from '../../../src/features/quota/useQuotaState.ts';
import { createAppServer } from '../../../server/app.ts';
import { QuotaStore } from '../../../server/quota/store.ts';

test('a completed exchange for the previous login cannot edit another trainer or announce an award there', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'snjlw-illusion-'));
  const app = createAppServer({
    dbPath: join(folder, 'test.sqlite'),
    distDir: folder,
    port: 0,
    host: '127.0.0.1',
  });
  const store = new QuotaStore(app.db.getRawDb());
  const release = Promise.withResolvers();
  t.mock.method(audio, 'playSfx', () => {});
  try {
    const { url } = await app.listen(0, '127.0.0.1');
    assert.equal(new URL(url).hostname, '127.0.0.1');
    const network = globalThis.fetch.bind(globalThis);
    async function request(path, method = 'GET', cookie, body) {
      const reply = await network(url + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.ok(reply.ok, 'local HTTP status ' + reply.status);
      return reply;
    }
    async function createRole(slotIndex, playerName) {
      const credentials = {
        username: 'quota_' + randomBytes(4).toString('hex'),
        password: randomBytes(14).toString('hex'),
      };
      const signup = await request('/api/auth/register', 'POST', null, credentials);
      const id = (await signup.json()).user.id;
      const cookie = signup.headers.get('set-cookie')?.split(';')[0];
      assert.ok(cookie);
      const role = await (
        await request('/api/save/' + slotIndex + '/create', 'POST', cookie, {
          playerName,
          gender: 'F',
          starterId: 'huoxintu',
          serverName: '测试岛',
        })
      ).json();
      assert.equal(role.slotIndex, slotIndex);
      return { id, cookie, role: role.save, version: role.version, credentials };
    }
    const first = await createRole(0, '小荧');
    for (let n = 0; n < 3; n++) store.consumeQuota(first.id, 'illusion');
    store.grantVouchers(first.id, 4);
    let owner = first;
    let current = first.role;
    let hook, networkTask;
    const posts = [],
      writes = [],
      toasts = [],
      launch = [];
    const debited = Promise.withResolvers();
    t.mock.method(globalThis, 'fetch', (path, init) => {
      const selected = owner;
      const task = async () => {
        assert.ok(path.startsWith('/api/quota/'));
        assert.equal(new Headers(init.headers).get('X-Page-Account'), String(selected.id));
        const reply = await network(url + path, {
          ...init,
          headers: { ...init.headers, cookie: selected.cookie },
        });
        assert.equal(reply.status, 200);
        const data = await reply.json();
        if (init.method === 'POST') posts.push([selected.id, path]);
        if (path === '/api/quota/voucher/batch' && selected === first) {
          debited.resolve();
          await release.promise;
        }
        return Response.json(data);
      };
      networkTask = task();
      return networkTask;
    });
    function Screen({ enabled }) {
      hook = useQuotaState({ enabled, loadCatchupMail: false });
      if (!enabled) return null;
      return h(BattleCenterModal, {
        initialMode: 'illusion',
        save: current,
        quota: hook,
        onUpdateSave: (fn) => {
          current = fn(current);
          writes.push(current.slotIndex);
        },
        onToast: (message) => toasts.push(message),
        onLaunchMatch: (match) => {
          launch.push(match.mode);
          return true;
        },
        onClose() {},
      });
    }
    bindPageAccount(first.id);
    const render = mount(Screen, { enabled: true });
    await act(async () => {
      await networkTask;
    });
    assert.equal(hook.state.activities.illusion.remaining, 0);
    choose(/^×1 加次/);
    const previous = networkTask;
    await Promise.race([debited.promise, previous]);
    assert.equal(store.getQuotaState(first.id).voucherBalance, 3);
    choose('关闭');
    render({ enabled: false });
    bindPageAccount(null);
    await request('/api/auth/logout', 'POST', first.cookie);
    const other = await createRole(1, '小芽');
    owner = other;
    current = other.role;
    bindPageAccount(other.id);
    render({ enabled: true });
    await act(async () => {
      await networkTask;
    });
    assert.equal(hook.state.activities.illusion.remaining, 3);
    await act(async () => {
      release.resolve();
      await previous;
    });
    assert.deepEqual(
      [hook.state.activities.illusion.remaining, hook.state.voucherBalance, current.daily.illusionLeft],
      [3, 0, 3],
    );
    assert.deepEqual(writes, []);
    assert.deepEqual(toasts, []);
    assert.deepEqual(launch, []);
    assert.equal(store.getQuotaState(first.id).activities.illusion.remaining, 1);
    assert.equal(store.getQuotaState(other.id).activities.illusion.remaining, 3);
    choose('挑战幻象！');
    await act(async () => {
      await networkTask;
    });
    assert.deepEqual(launch, ['illusion']);
    assert.deepEqual(writes, [1]);
    assert.deepEqual(posts, [
      [first.id, '/api/quota/voucher/batch'],
      [other.id, '/api/quota/consume'],
    ]);
    assert.equal(current.daily.illusionLeft, 2);
    await request('/api/save/1', 'PUT', other.cookie, { save: current, expectedVersion: other.version });
    render({ enabled: false });
    bindPageAccount(null);
    await request('/api/auth/logout', 'POST', other.cookie);
    const relogin = await request('/api/auth/login', 'POST', null, {
      identifier: other.credentials.username,
      password: other.credentials.password,
    });
    const renewed = relogin.headers.get('set-cookie')?.split(';')[0];
    assert.ok(renewed);
    const loaded = await (await request('/api/save/1', 'GET', renewed)).json();
    const freshQuota = await (await request('/api/quota/state', 'GET', renewed)).json();
    assert.equal(freshQuota.activities.illusion.remaining, 2);
    assert.equal(freshQuota.voucherBalance, 0);
    assert.equal(loaded.save.daily.illusionLeft, 2);
    assert.equal(loaded.save.party[0].uid, other.role.party[0].uid);
    assert.equal(app.db.getSaveSlot(first.id, 0).version, first.version);
  } finally {
    release.resolve();
    unmount();
    bindPageAccount(null);
    await app.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
