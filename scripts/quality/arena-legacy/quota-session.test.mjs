import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { act, h, unmount } from '../dom.mjs';
import { button, choose, fresh, game } from '../menus/kit.mjs';
import { BattleCenterModal } from '../../../src/components/BattleCenterModal.tsx';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';
import { useQuotaState } from '../../../src/features/quota/useQuotaState.ts';
import {
  getAuthoritativeIslandClock,
  setAuthoritativeIslandClock,
} from '../../../src/features/quota/quotaMeta.ts';
import { QuotaStore } from '../../../server/quota/store.ts';

const first = 41,
  second = 42;
const activity = (q) => q.state.activities.illusion.remaining;
const voucher = '/api/quota/voucher/batch';
const debit = '/api/quota/consume';
const claim = '/api/quota/catchup-mail/claim';
const mail = '/api/quota/catchup-mail';
const read = '/api/quota/state';

// The local store supplies the actual responses. Delay delivery only, after
// the debit succeeds, so a limbo UI cannot turn into an extra server credit.
async function session(t) {
  const db = new DatabaseSync(':memory:');
  const data = new QuotaStore(db);
  const g = game(t, fresh());
  t.after(() => {
    db.close();
    bindPageAccount(null);
    setAuthoritativeIslandClock(null);
  });
  data.grantVouchers(first, 12);
  data.grantVouchers(second, 24);
  const calls = [],
    hits = [],
    rollovers = [];
  const queue = [];
  const pause = (path, error) => {
    const gate = Promise.withResolvers();
    queue.push({ path, error, promise: gate.promise });
    return async () =>
      act(async () => {
        gate.resolve();
        await gate.promise;
      });
  };
  g.transport.mock.mockImplementation(async (url, init) => {
    const id = Number(new Headers(init.headers).get('X-Page-Account'));
    const req = JSON.parse(init.body ?? '{}');
    calls.push([url, id, req.activityKey]);
    const waiting = queue[0]?.path === url ? queue.shift() : null;
    const reply = waiting?.error
      ? null
      : url === read
        ? data.getQuotaState(id)
        : url === mail
          ? data.getCatchupMail(id)
          : url === claim
            ? data.claimCatchupMail(id)
            : url === voucher
              ? data.consumeVoucherBatch(id, req.activityKey, req.count)
              : url === debit
                ? data.consumeQuota(id, req.activityKey, req.count)
                : assert.fail('unexpected endpoint');
    if (waiting) await waiting.promise;
    if (waiting?.error)
      return Response.json({ error: waiting.error, message: '旧请求被拒绝' }, { status: 409 });
    return Response.json(reply);
  });
  let current;
  function Screen({ enabled, visible, ...options }) {
    current = useQuotaState({
      enabled,
      loadCatchupMail: false,
      onQuotaHit: (e) => hits.push(e),
      onRollover: (...a) => rollovers.push(a),
    });
    return visible
      ? h(BattleCenterModal, {
          ...options,
          quota: current,
          initialMode: 'illusion',
          onLaunchMatch: g.action('fight'),
        })
      : null;
  }
  bindPageAccount(first);
  let update;
  await act(async () => {
    update = g.open(Screen, { enabled: true, visible: false });
  });
  const render = (patch) =>
    act(async () => {
      update(patch);
    });
  const select = async (id, leave = true) => {
    if (leave) await render({ enabled: false, visible: false });
    bindPageAccount(id);
    await render({ enabled: true, visible: false });
  };
  const start = (method, ...args) => {
    let result;
    act(() => {
      result = current[method](...args);
    });
    return result;
  };
  return {
    g,
    data,
    calls,
    hits,
    rollovers,
    select,
    start,
    render,
    pause,
    get q() {
      return current;
    },
  };
}

test('a completed voucher replenishes the same account even after a regular rerender and refresh', async (t) => {
  const s = await session(t);
  const finish = s.pause(voucher);
  const pending = s.start('useVoucherBatch', 'illusion', 10);
  await s.render({ visible: true });
  await act(async () => {
    await s.q.refresh();
  });
  assert.equal(s.q.busyActivity, 'illusion');
  assert.equal(await s.start('consume', 'illusion'), null);
  assert.equal(await s.start('useVoucherBatch', 'illusion', 1), null);
  await finish();
  assert.equal((await pending).grantedPlays, 10);
  assert.equal(activity(s.q), 13);
  assert.equal(s.q.state.voucherBalance, 2);
  assert.equal(s.q.busyActivity, null);
  assert.equal(s.calls.filter(([path]) => path === voucher).length, 1);
});

for (const [method, path, args] of [
  ['useVoucherBatch', voucher, ['illusion', 1]],
  ['consume', debit, ['illusion', 1]],
  ['claimCatchupMail', claim, []],
]) {
  for (const failure of [false, true]) {
    test(
      method +
        ' late ' +
        (failure ? 'failure' : 'success') +
        ' cannot alter another login or unlock its newer request',
      async (t) => {
        const s = await session(t);
        const releaseOld = s.pause(path, failure ? 'INSUFFICIENT_VOUCHERS' : undefined);
        const old = s.start(method, ...args);
        await s.select(second);
        assert.equal(s.q.status, 'ready');
        assert.equal(s.q.busyActivity, null);
        assert.equal(s.q.claimingMail, false);
        const baseline = structuredClone(s.q.state);
        const releaseNew = s.pause(path);
        const active = s.start(method, ...args);
        const isMail = method === 'claimCatchupMail';
        assert.equal(s.q.busyActivity, isMail ? null : 'illusion');
        assert.equal(s.q.claimingMail, isMail);
        await releaseOld();
        assert.equal(await old, null);
        assert.deepEqual(s.q.state, baseline);
        assert.equal(s.q.catchupMail, null);
        assert.equal(s.q.errorMessage, null);
        assert.deepEqual(s.hits, []);
        assert.deepEqual(s.rollovers, []);
        assert.equal(s.q.busyActivity, isMail ? null : 'illusion');
        assert.equal(s.q.claimingMail, isMail);
        await releaseNew();
        assert.ok(await active);
        assert.equal(s.q.busyActivity, null);
        assert.equal(s.q.claimingMail, false);
        const server = s.data.getQuotaState(second);
        assert.equal(activity(s.q), server.activities.illusion.remaining);
        assert.equal(s.q.state.voucherBalance, server.voucherBalance);
        assert.deepEqual(
          s.calls.filter(([url]) => url === path).map(([, id]) => id),
          [first, second],
        );
      },
    );
  }
}

test('an old callback cannot send against the replacement account even before the next render', async (t) => {
  const s = await session(t);
  const finish = s.pause(debit);
  const prior = s.q;
  const pending = s.start('consume', 'illusion');
  bindPageAccount(second);
  await finish();
  assert.equal(await pending, null);
  assert.equal(activity(s.q), 3);
  await s.select(second, false);
  assert.equal(s.q.state.voucherBalance, 24);
  const before = s.calls.length;
  await act(async () => {
    assert.equal(await prior.useVoucherBatch('illusion', 1), null);
    assert.equal(await prior.consume('illusion'), null);
    assert.equal(await prior.claimCatchupMail(), null);
    await prior.refreshCatchupMail();
    await prior.refresh();
  });
  assert.equal(s.calls.length, before);
});

test('a late mail read must not repopulate the new inbox; fresh reads and current errors still work', async (t) => {
  const s = await session(t);
  const release = s.pause(mail);
  const old = s.start('refreshCatchupMail');
  await s.select(second);
  await release();
  await old;
  assert.equal(s.q.catchupMail, null);
  await act(async () => {
    await s.q.refreshCatchupMail();
  });
  assert.ok(s.q.catchupMail);
  const finish = s.pause(voucher, 'INSUFFICIENT_VOUCHERS');
  const denied = s.start('useVoucherBatch', 'illusion', 50);
  await finish();
  assert.equal(await denied, null);
  assert.equal(s.q.errorMessage, '旧请求被拒绝');
  assert.equal(s.hits[0].reason, 'insufficient_vouchers');
  assert.equal(s.q.busyActivity, null);
});

test('a new login for the same account invalidates stale receipts, even when its account ID is unchanged', async (t) => {
  const s = await session(t);
  const release = s.pause(voucher);
  const old = s.start('useVoucherBatch', 'illusion', 1);
  await s.select(first);
  assert.equal(activity(s.q), 4);
  await release();
  assert.equal(await old, null);
  assert.equal(activity(s.q), 4);
  assert.equal(s.q.busyActivity, null);
});

test('closing the old projection while a voucher is pending preserves the account credit but leaves the new role alone', async (t) => {
  const s = await session(t);
  for (let n = 0; n < 3; n++) s.data.consumeQuota(first, 'illusion');
  await act(async () => {
    await s.q.refresh();
  });
  await s.render({ visible: true });
  const release = s.pause(voucher);
  choose(/^×1 加次/);
  assert.equal(s.q.busyActivity, 'illusion');
  assert.equal(button('关闭').disabled, false);
  choose('关闭');
  await s.render({ visible: false });
  const replacement = { ...fresh(), slotIndex: 1 };
  s.g.update(() => replacement);
  await release();
  assert.equal(activity(s.q), 1);
  assert.equal(s.q.state.voucherBalance, 11);
  assert.deepEqual(s.g.save, replacement);
  assert.deepEqual(s.g.toasts, []);
  assert.deepEqual(s.g.events, [['close']]);
});

test('unmount releases ownership without publishing the successful request to a dead screen', async (t) => {
  const s = await session(t);
  const release = s.pause(voucher);
  const pending = s.start('useVoucherBatch', 'illusion', 1);
  unmount();
  await release();
  assert.equal(await pending, null);
  assert.equal(s.data.getQuotaState(first).activities.illusion.remaining, 4);
});

test('a stale adoption and a read for the previous account cannot supersede a newly loaded account', async (t) => {
  const s = await session(t);
  const prior = s.q;
  const finish = s.pause(read);
  const pending = s.start('refresh');
  await s.select(second, false);
  await finish();
  await pending;
  act(() => prior.adoptSnapshot(s.data.getQuotaState(first)));
  assert.equal(s.q.state.voucherBalance, 24);
  assert.equal(s.q.errorMessage, null);
  assert.equal(s.q.status, 'ready');
});

for (const failure of [false, true]) {
  test(
    'a pending refresh ' + (failure ? 'error' : 'reply') + ' before a page rebind cannot leak past logout',
    async (t) => {
      const s = await session(t);
      const finish = s.pause(read, failure ? 'FORBIDDEN' : undefined);
      const pending = s.start('refresh');
      bindPageAccount(second);
      await finish();
      await pending;
      assert.equal(s.q.errorMessage, null);
      assert.equal(s.q.status, 'ready');
      await s.select(second);
      assert.equal(s.q.state.voucherBalance, 24);
    },
  );
  test(
    'a more recent same-account credit wins over an older refresh ' + (failure ? 'error' : 'success'),
    async (t) => {
      const s = await session(t);
      const finish = s.pause(read, failure ? 'FORBIDDEN' : undefined);
      const pending = s.start('refresh');
      s.data.grantVouchers(first, 2);
      act(() => s.q.adoptSnapshot(s.data.getQuotaState(first)));
      await finish();
      await pending;
      assert.equal(s.q.state.voucherBalance, 14);
      assert.equal(s.q.errorMessage, null);
      assert.equal(s.q.status, 'ready');
    },
  );
}

test('same-login operation failures still release their buttons and report a usable error', async (t) => {
  const s = await session(t);
  for (const [path, method, args, code] of [
    [debit, 'consume', ['illusion'], 'QUOTA_EXCEEDED'],
    [debit, 'consume', ['illusion'], 'INSUFFICIENT_VOUCHERS'],
    [debit, 'consume', ['illusion'], 'VOUCHER_DISABLED'],
    [voucher, 'useVoucherBatch', ['illusion', 1], 'VOUCHER_DISABLED'],
    [claim, 'claimCatchupMail', [], 'MAIL_REJECTED'],
    [read, 'refresh', [], 'FAILED'],
  ]) {
    const release = s.pause(path, code);
    const pending = s.start(method, ...args);
    if (path === claim) assert.equal(await s.start(method), null);
    await release();
    await pending;
    assert.equal(s.q.errorMessage, '旧请求被拒绝');
    assert.equal(s.q.busyActivity, null);
    assert.equal(s.q.claimingMail, false);
    act(() => s.q.clearError());
    assert.equal(s.q.errorMessage, null);
  }
  assert.deepEqual(
    s.hits.map((h) => h.reason),
    ['quota_exceeded', 'insufficient_vouchers', 'voucher_disabled', 'voucher_disabled'],
  );
  assert.equal(s.q.status, 'offline');
  await act(async () => {
    await s.q.refresh();
  });
  assert.equal(s.q.status, 'ready');
});

test('changing accounts discards stale quota, busy state, date and mail before a slow initial fetch resolves', async (t) => {
  const s = await session(t);
  await act(async () => {
    await s.q.refreshCatchupMail();
  });
  const release = s.pause(read);
  const old = s.q;
  bindPageAccount(second);
  await s.render({ visible: true });
  assert.equal(s.q.status, 'loading');
  assert.equal(s.q.catchupMail, null);
  assert.equal(s.q.state, null);
  assert.equal(button('读取次数中…').disabled, true);
  act(() => old.adoptSnapshot(s.data.getQuotaState(first)));
  assert.equal(s.q.state, null);
  await release();
  assert.equal(s.q.state.voucherBalance, 24);
  assert.equal(s.q.status, 'ready');
  await s.render({ enabled: false, visible: false });
  assert.equal(s.q.state, null);
  assert.equal(s.q.status, 'guest');
});

test('leaving the game clears the previous account’s clock, quota error, and notifications until valid login', async (t) => {
  const s = await session(t);
  const release = s.pause(debit, 'QUOTA_EXCEEDED');
  const pending = s.start('consume', 'illusion');
  await release();
  await pending;
  assert.equal(s.q.errorMessage, '旧请求被拒绝');
  assert.equal(getAuthoritativeIslandClock().authoritative, true);
  await s.render({ enabled: false, visible: false });
  assert.equal(s.q.errorMessage, null);
  assert.equal(getAuthoritativeIslandClock().authoritative, false);
  assert.equal(s.q.status, 'guest');
  const before = s.calls.length;
  assert.equal(await s.start('useVoucherBatch', 'illusion', 1), null);
  assert.equal(await s.start('consume', 'illusion'), null);
  assert.equal(await s.start('claimCatchupMail'), null);
  await s.start('refreshCatchupMail');
  assert.equal(s.calls.length, before);
  await s.select(second, false);
  assert.equal(getAuthoritativeIslandClock().authoritative, true);
  assert.equal(s.q.state.voucherBalance, 24);
});

test('an active voucher response updates only this login, pays once and keeps the original roster', async (t) => {
  const s = await session(t);
  for (let n = 0; n < 3; n++) s.data.consumeQuota(first, 'illusion');
  await act(async () => {
    await s.q.refresh();
  });
  await s.render({ visible: true });
  const prior = structuredClone(s.g.save);
  const finish = s.pause(voucher);
  choose(/^×1 加次/);
  assert.equal(button(/^×1 加次/).disabled, true);
  assert.deepEqual(s.g.save, prior);
  await finish();
  assert.equal(activity(s.q), 1);
  assert.equal(s.q.state.voucherBalance, 11);
  assert.equal(s.g.changes, 1);
  assert.deepEqual(s.g.save, { ...prior, daily: { ...prior.daily, illusionLeft: 1 } });
  assert.equal(s.g.toasts.length, 1);
  assert.match(s.g.toasts[0], /补充 \+1 次/);
  assert.equal(button('挑战幻象！').disabled, false);
});
