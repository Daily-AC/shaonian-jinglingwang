import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all } from '../dom.mjs';
import {
  ConstellationModal, HotSpringSignModal, Hunt3TierModal,
} from '../../../src/components/V3DailyModals.tsx';
import { clearSlotEffects, selectSlotForEffects } from '../../../src/engine/slotEffects.ts';
import { button, choose, findButton, fresh, game, norm, quota, tick } from './kit.mjs';
import { settle } from './actions.mjs';
import { readyQuota } from './quota.mjs';

test('hotspring protects resources through sync, retry, denial and exhausted plays', async t => {
  await selectSlotForEffects(0, Promise.resolve({ slotIndex: 0, version: 1 }));
  t.after(clearSlotEffects);
  const b = game(t, fresh());
  let allowTimers = false;
  const postCalls = [];
  b.transport.mock.mockImplementation(async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    if (method === 'GET' && String(url).includes('/api/timers')) {
      if (!allowTimers) throw new Error('offline');
      return Response.json({ timers: [], serverTime: Date.now() });
    }
    postCalls.push({ url: String(url), method });
    throw new Error(`Unexpected transport: ${method} ${url}`);
  });

  const patch = b.open(HotSpringSignModal, { quota: quota('loading') });
  assert.ok(button(/读取次数中/).disabled);

  patch({ quota: quota('offline', { refresh: b.action('retry') }) });
  await tick();
  assert.equal(button(/重新同步/).disabled, false);
  await settle(/重新同步/);
  await tick();
  assert.deepEqual(b.events, [['retry']]);

  allowTimers = true;
  const consume = t.mock.fn(async () => null);
  patch({ quota: readyQuota({ hotspring: 1 }, { consume }) });
  if (findButton(/重新同步/)) {
    await settle(/重新同步/);
  }
  await tick();
  const play = button(/下水泡汤/);
  assert.equal(play.disabled, false);
  const before = structuredClone(b.save);
  await settle(/下水泡汤/);
  assert.deepEqual(consume.mock.calls.map((c) => c.arguments), [['hotspring', 1]]);
  assert.match(b.toasts.at(-1), /未能确认泡汤次数/);
  assert.deepEqual(b.save, before);
  assert.equal(postCalls.length, 0);

  patch({ quota: readyQuota({ hotspring: 0 }, { consume }) });
  assert.ok(button(/次数已用完/).disabled);
  assert.equal(consume.mock.callCount(), 1);
});

test('hunt_feast protects resources through sync, retry, denial and exhausted plays', async t => {
  const b = game(t, fresh());
  const patch = b.open(Hunt3TierModal, { quota: quota('loading') });
  assert.ok(button(/读取次数中/).disabled);

  patch({ quota: quota('offline', { refresh: b.action('retry') }) });
  assert.ok(button('请先点重试').disabled);
  await choose('玩法说明');
  await settle('重试');
  assert.deepEqual(b.events, [['retry']]);
  await choose(/^关闭/);

  const consume = t.mock.fn(async () => null);
  patch({ quota: readyQuota({ hunt_feast: 1 }, { consume }) });
  const play = button('揭开大餐');
  assert.equal(play.disabled, false);
  const before = structuredClone(b.save);
  await settle('揭开大餐');
  assert.deepEqual(consume.mock.calls.map((c) => c.arguments), [['hunt_feast', 1]]);
  assert.match(b.toasts.at(-1), /次数不足/);
  assert.deepEqual(b.save, before);
  assert.deepEqual(b.events, [['retry']]);

  patch({ quota: readyQuota({ hunt_feast: 0 }, { consume }) });
  assert.ok(button(/次数已用完/).disabled);
  assert.equal(consume.mock.callCount(), 1);
  assert.equal(b.transport.mock.callCount(), 0);
});

test('constellation protects resources through sync, retry, denial and exhausted free plays', async t => {
  const b = game(t, fresh());
  const patch = b.open(ConstellationModal, { quota: quota('loading') });
  const activeStar = () => document.querySelector('button.stars-crystal');
  assert.ok(activeStar()?.disabled);
  assert.ok(findButton(/读取次数中/));

  patch({ quota: quota('offline', { refresh: b.action('retry') }) });
  assert.ok(activeStar()?.disabled);
  await choose('请先点重试');
  await settle('重试');
  assert.deepEqual(b.events, [['retry']]);
  await choose('关闭星宫与星光');

  const consume = t.mock.fn(async () => null);
  patch({ quota: readyQuota({ constellation: 1 }, { consume }) });
  const play = all('button').find((el) => norm(el.textContent) === '免费点亮星辰');
  assert.ok(play);
  assert.equal(play.disabled, false);
  const before = structuredClone(b.save);
  await act(async () => { play.click(); });
  assert.deepEqual(consume.mock.calls.map((c) => c.arguments), [['constellation', 1]]);
  assert.match(b.toasts.at(-1), /次数不足/);
  assert.deepEqual(b.save, before);
  assert.deepEqual(b.events, [['retry']]);

  patch({ quota: readyQuota({ constellation: 0 }, { consume }) });
  assert.ok(findButton('400 珍珠点亮'));
  assert.equal(consume.mock.callCount(), 1);
  assert.equal(b.transport.mock.callCount(), 0);
});
