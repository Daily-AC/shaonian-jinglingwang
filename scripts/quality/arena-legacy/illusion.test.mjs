import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, all, one } from '../dom.mjs';
import { button, choose, findButton, quota, text } from '../menus/kit.mjs';
import { arena, roster } from './arena.mjs';

const challenge = '挑战幻象！';
const press = (name) =>
  act(async () => {
    button(name).click();
  });
function daily(remaining, { mode = 'daily_cap', limit = 3, allowVoucher = true, voucherCost = 1 } = {}) {
  return {
    activityKey: 'illusion',
    mode,
    limit,
    remaining,
    periodKey: '2023-03-28',
    usedCount: remaining === null ? 0 : Math.max(0, 3 - remaining),
    voucherUsed: 0,
    allowVoucher,
    voucherCost,
  };
}
function ready(activity, options = {}, voucherBalance = 0) {
  return quota('ready', { state: { activities: { illusion: activity }, voucherBalance }, ...options });
}

test('guest challenges copy only the lead and spend one play solely when the battle owner accepts', (t) => {
  const save = roster(32, 14);
  const lead = save.party[0];
  lead.nickname = '星火';
  lead.hp = 1;
  lead.isShiny = true;
  lead.crownGrade = 5;
  const { g, original, patch, matches } = arena(t, 'illusion', { save, launch: () => false });
  assert.match(text(), /今日 3\/3/);
  assert.match(text(), /幻象 · 星火/);
  const [normal, reflection] = all('img[src*="/sprites/"]');
  assert.equal(normal.src, reflection.src);
  assert.equal(reflection.style.opacity, '0.9');
  choose(challenge);
  assert.equal(matches.length, 1);
  assert.deepEqual(g.save, original);
  const payload = matches[0];
  assert.equal(payload.hologramEnemy, true);
  assert.deepEqual(
    [payload.mode, payload.rewardPearls, payload.rewardStamps, payload.rewardExpMult],
    ['illusion', 5500, 2, 2.5],
  );
  const [copy] = payload.enemyTeam;
  assert.deepEqual(
    [copy.speciesId, copy.level, copy.nickname, copy.isShiny],
    [lead.speciesId, 32, '幻象·星火', true],
  );
  assert.deepEqual(copy.skillIds, lead.skillIds);
  assert.notEqual(copy.uid, lead.uid);
  copy.skillIds.pop();
  copy.hp = 0;
  assert.deepEqual(save, original);
  patch({ quota: quota('guest'), onLaunchMatch: () => true });
  choose(challenge);
  assert.equal(g.changes, 1);
  assert.deepEqual(g.save, { ...original, daily: { ...original.daily, illusionLeft: 2 } });
  assert.equal(g.effects.at(-1), 'turnBanner');
  assert.equal(g.transport.mock.callCount(), 0);
});

test('guest lives stop at zero and a missing lead never opens a fight', (t) => {
  const save = roster(4);
  save.daily.illusionLeft = 1;
  const { g, matches } = arena(t, 'illusion', { save });
  choose(challenge);
  assert.equal(matches[0].enemyTeam[0].level, 5);
  const disabled = button('今日次数已用完');
  assert.equal(disabled.disabled, true);
  choose('今日次数已用完');
  assert.equal(g.save.daily.illusionLeft, 0);
  assert.equal(matches.length, 1);
  g.update((prev) => ({ ...prev, party: [] }));
  assert.ok(!document.querySelector('[role=dialog]'));
  assert.ok(!findButton(challenge));
  assert.equal(g.transport.mock.callCount(), 0);
});

test('offline or missing authoritative state blocks entry, while the retry control handles one request at a time', async (t) => {
  const gate = Promise.withResolvers();
  let retries = 0;
  const { g, matches, patch } = arena(t, 'illusion', { quota: quota('idle') });
  for (const status of ['idle', 'loading']) {
    patch({ quota: quota(status) });
    assert.equal(one('[data-quota-blocking]').dataset.quotaBlocking, status);
    assert.equal(button('读取次数中…').disabled, true);
    choose('读取次数中…');
    assert.ok(!findButton('重试'));
  }
  patch({
    quota: quota('offline', {
      refresh: () => {
        retries++;
        return gate.promise;
      },
    }),
  });
  assert.equal(button('请先点重试').disabled, true);
  choose('重试');
  assert.equal(button('重试中…').disabled, true);
  choose('重试中…');
  assert.equal(retries, 1);
  await act(async () => {
    gate.resolve();
    await gate.promise;
  });
  assert.equal(button('重试').disabled, false);
  patch({ quota: quota('ready') });
  assert.equal(button('请先点重试').disabled, true);
  assert.ok(!findButton('重试'));
  assert.equal(g.changes, 0);
  assert.deepEqual(matches, []);
  assert.deepEqual(g.toasts, []);
});

test('a fainted team reaches the healing handoff without consuming quota; a surviving partner permits a challenge', async (t) => {
  const save = roster(50, 14);
  save.party.forEach((p) => (p.hp = 0));
  let requests = 0;
  const state = ready(daily(2), {
    consume: async () => {
      requests++;
      return { activity: daily(1) };
    },
  });
  const { g, matches, original } = arena(t, 'illusion', { save, quota: state, launch: () => false });
  await press(challenge);
  assert.equal(matches.length, 1);
  assert.equal(requests, 0);
  assert.deepEqual(g.save, original);
  assert.ok(!g.effects.includes('turnBanner'));
  g.update((prev) => ({ ...prev, party: [prev.party[0], { ...prev.party[1], hp: 3 }] }));
  await press(challenge);
  assert.equal(requests, 1);
  assert.equal(matches.length, 2);
  // The accepted server debit is authoritative even if the caller is now blocked.
  assert.equal(g.save.daily.illusionLeft, 1);
  assert.deepEqual(
    g.save.party.map((p) => p.hp),
    [0, 3],
  );
  assert.ok(!g.effects.includes('turnBanner'));
});

test('server authorization precedes launch and a double click cannot consume a second play', async (t) => {
  const gate = Promise.withResolvers(),
    sent = [];
  const state = ready(daily(2), {
    consume: (...args) => {
      sent.push(args);
      return gate.promise;
    },
  });
  const { g, matches, original } = arena(t, 'illusion', { quota: state });
  assert.match(text(), /今日 2\/3/);
  choose(challenge);
  assert.equal(button('启动投影中…').disabled, true);
  choose('启动投影中…');
  assert.deepEqual(sent, [['illusion', 1]]);
  assert.deepEqual(matches, []);
  assert.deepEqual(g.save, original);
  g.update((prev) => ({ ...prev, pearls: prev.pearls + 6 }));
  await act(async () => {
    gate.resolve({ activity: daily(1) });
    await gate.promise;
  });
  assert.equal(matches.length, 1);
  assert.equal(g.effects.filter((x) => x === 'turnBanner').length, 1);
  assert.deepEqual(g.save, {
    ...original,
    pearls: original.pearls + 6,
    daily: { ...original.daily, illusionLeft: 1 },
  });
});

test('a declined reply returns to the same command without consuming local plays', async (t) => {
  const { g, matches, original } = arena(t, 'illusion', { quota: ready(daily(1)) });
  await press(challenge);
  assert.equal(button(challenge).disabled, false);
  assert.deepEqual(matches, []);
  assert.deepEqual(g.save, original);
  assert.match(g.toasts.at(-1), /次数不足/);
});

test('a challenge response delivered after close cannot start a fight in the next screen', async (t) => {
  const gate = Promise.withResolvers();
  const { g, matches, original } = arena(t, 'illusion', {
    quota: ready(daily(2), { consume: () => gate.promise }),
  });
  choose(challenge);
  choose('关闭');
  g.close();
  await act(async () => {
    gate.resolve({ activity: daily(1) });
    await gate.promise;
  });
  assert.deepEqual(g.events, [['close']]);
  assert.deepEqual(matches, []);
  assert.deepEqual(g.save, original);
  assert.deepEqual(g.toasts, []);
  assert.ok(!g.effects.includes('turnBanner'));
});

test('unlimited and capped activities use the returned balance and never offer vouchers for a free activity', async (t) => {
  const { g, matches, patch } = arena(t, 'illusion', {
    quota: ready(daily(null, { mode: 'unlimited', limit: null }), {
      consume: async () => ({ activity: daily(null) }),
    }),
  });
  assert.match(text(), /今日不限次数/);
  assert.ok(!findButton(/^×1 /));
  await press(challenge);
  assert.equal(g.changes, 0);
  assert.equal(matches.length, 1);
  patch({ quota: ready(daily(null), { consume: async () => ({ activity: daily(null) }) }) });
  assert.match(text(), /今日不限次数/);
  patch({ quota: ready(daily(1), { consume: async () => ({ activity: daily(0) }) }) });
  await press(challenge);
  assert.equal(g.save.daily.illusionLeft, 0);
  patch({ quota: ready(daily(0, { allowVoucher: false })) });
  assert.equal(button('今日次数已用完').disabled, true);
  assert.equal(all('.quota-gh-voucher-btn').length, 0);
});

test('voucher cost, pending state and insufficient balance are enforced before exchange; only a receipt updates the daily balance', async (t) => {
  const requests = [],
    errors = [];
  const exhausted = daily(0, { voucherCost: 2 });
  const originalSave = roster(50);
  originalSave.daily.illusionLeft = 0;
  let response = null;
  const actions = {
    useVoucherBatch: async (...args) => {
      requests.push(args);
      return response;
    },
    onQuotaHit: (report) => errors.push(report),
  };
  const { g, patch, matches, original } = arena(t, 'illusion', {
    save: originalSave,
    quota: ready(exhausted, actions, 21),
  });
  assert.equal(button('今日次数已用完').disabled, true);
  choose(/^×50 /);
  assert.match(g.toasts.at(-1), /还差 79 张/);
  assert.deepEqual(errors, [
    {
      activityKey: 'illusion',
      reason: 'insufficient_vouchers',
      requestedCount: 50,
      remaining: 0,
      voucherBalance: 21,
    },
  ]);
  patch({ quota: ready(exhausted, { ...actions, busyActivity: 'illusion' }, 21) });
  assert.ok(all('.quota-gh-voucher-btn').every((b) => b.disabled));
  choose(/^×10 /);
  assert.deepEqual(requests, []);
  patch({ quota: ready(exhausted, actions, 21) });
  await press(/^×1 /);
  assert.equal(g.changes, 0);
  response = { ok: true, activity: daily(null), vouchersSpent: 2, grantedPlays: 1, voucherBalance: 19 };
  await press(/^×1 /);
  assert.equal(g.changes, 0);
  response = { ok: true, activity: daily(10), vouchersSpent: 20, grantedPlays: 10, voucherBalance: 1 };
  await press(/^×10 /);
  assert.deepEqual(requests, [
    ['illusion', 1],
    ['illusion', 1],
    ['illusion', 10],
  ]);
  assert.deepEqual(matches, []);
  assert.deepEqual(g.save, { ...original, daily: { ...original.daily, illusionLeft: 10 } });
  assert.deepEqual(g.effects.slice(-2), ['cardSnap', 'pickupSweep']);
  assert.match(g.toasts.at(-1), /消耗 20 张.*\+10 次.*剩余重置券 1 张/);
});
