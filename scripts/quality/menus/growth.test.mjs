import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all } from '../dom.mjs';
import {
  ConstellationModal, HotSpringSignModal, Hunt3TierModal,
} from '../../../src/components/V3DailyModals.tsx';
import { calcTrainerCpBreakdown } from '../../../src/engine/core.ts';
import { clearSlotEffects, selectSlotForEffects } from '../../../src/engine/slotEffects.ts';
import { button, choose, findButton, fresh, game, text, tick } from './kit.mjs';
import { settle } from './actions.mjs';
import { readyQuota } from './quota.mjs';

async function mockSpringTimers(t, b, { timers = [], startRes = null } = {}) {
  await selectSlotForEffects(0, Promise.resolve({ slotIndex: 0, version: 1 }));
  t.after(clearSlotEffects);
  const calls = [];
  b.transport.mock.mockImplementation(async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url: String(url), method, body: init.body ? JSON.parse(String(init.body)) : null });
    if (method === 'GET' && String(url).includes('/api/timers')) {
      return Response.json({ timers, serverTime: Date.now() });
    }
    if (method === 'POST' && String(url).includes('/api/timers/start')) {
      const now = Date.now();
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const timer = startRes ?? {
        kind: body.kind ?? 'hotspring_soak',
        refKey: body.refKey ?? 'default',
        startedAtMs: now,
        readyAtMs: now + Number(body.durationMs || 30_000),
        claimedAt: null,
        meta: body.meta ?? {},
      };
      return Response.json({ timer, serverTime: now });
    }
    throw new Error(`Unexpected transport: ${method} ${url}`);
  });
  return calls;
}

test('hot spring mode persists, completes a soak for full-party exp, and consumes online quota once', async t => {
  let nowPerf = 1000;
  t.mock.method(performance, 'now', () => nowPerf);
  const b = game(t, fresh());
  const startExp = b.save.party[0].exp;
  const startPearls = b.save.pearls;
  const patch = b.open(HotSpringSignModal);
  assert.equal(b.save.v3.hotSpring.speedMode, 'fast30s');
  await choose(/10 分钟慢泡/);
  assert.equal(b.save.v3.hotSpring.speedMode, 'classic10m');
  await choose(/30 秒速泡/);
  assert.equal(b.save.v3.hotSpring.speedMode, 'fast30s');

  // Offline soak runs for 30s and rewards EXP, pearls, and spring eggs on claim.
  await settle(/下水泡汤/);
  assert.ok(findButton(/提前离开/));
  nowPerf += 31_000;
  b.advance(31_000);
  await settle(/领取经验/);
  assert.ok(b.save.party[0].exp > startExp);
  assert.equal(b.save.pearls, startPearls + 1500);
  assert.equal(b.save.v3.hotSpring.totalSoaks, 1);

  // Online mode consumes quota exactly once and starts a server timer.
  const calls = await mockSpringTimers(t, b);
  const consume = t.mock.fn(async () => ({ ok: true, activity: { remaining: 0 } }));
  patch({ quota: readyQuota({ hotspring: 1 }, { consume }) });
  await tick();
  await choose(/10 分钟慢泡/);
  assert.equal(b.save.v3.hotSpring.speedMode, 'classic10m');
  await settle(/下水泡汤/);
  await tick();
  assert.deepEqual(consume.mock.calls.map((c) => c.arguments), [['hotspring', 1]]);
  assert.ok(calls.some((c) => c.method === 'POST' && c.url.includes('/api/timers/start') && c.body?.meta?.speedMode === 'classic10m'));
});

test('the two spring egg counters pay their respective rates and cannot go negative', async t => {
  const save = fresh();
  save.items.hotspring_egg_red = 3;
  save.items.hotspring_egg_white = 2;
  const b = game(t, save);
  b.open(HotSpringSignModal);
  await choose('温泉蛋兑换');
  const redSection = document.querySelector('section[aria-label="温泉红蛋"]');
  const whiteSection = document.querySelector('section[aria-label="温泉白蛋"]');
  assert.ok(redSection && whiteSection);
  await choose('换一枚', redSection);
  assert.equal(b.save.items.hotspring_egg_red, 2);
  assert.equal(b.save.pearls, save.pearls + 2500);
  await choose('全换', redSection);
  assert.equal(b.save.items.hotspring_egg_red, 0);
  await choose('全换', whiteSection);
  assert.equal(b.save.items.hotspring_egg_white, 0);
  assert.equal(b.save.pearls, save.pearls + 7500 + 2400);
  assert.ok(all('button').filter((btn) => btn.textContent === '换一枚').every((btn) => btn.disabled));
});

test('a feast reserves loot until collection and credits experience once without a second pearl charge', async t => {
  const b = game(t, fresh());
  const start = structuredClone(b.save);
  const startLeadExp = start.party[0].exp;
  const startLeadLevel = start.party[0].level;
  b.open(Hunt3TierModal, { onPickupToast: b.action('loot') });
  t.mock.method(Math, 'random', () => 0.5);
  await settle('揭开大餐');
  assert.equal(b.save.pearls, start.pearls - 100);
  assert.equal(b.save.v3.hunts.feast.tempBox.length, 1);
  assert.equal(b.save.items.donut_small, start.items.donut_small);
  await choose(/^暂存篮/);
  await settle('收进背包');
  assert.equal(b.save.v3.hunts.feast.totalExp, 5000);
  assert.ok(b.save.party[0].level > startLeadLevel || b.save.party[0].exp > startLeadExp);
  assert.equal(b.save.items.donut_small, (start.items.donut_small ?? 0) + 1);
  assert.deepEqual(b.save.v3.hunts.feast.tempBox, []);
  assert.equal(b.save.pearls, start.pearls - 100);
  assert.equal(b.events[0][0], 'loot');
  await choose(/^暂存篮/);
  assert.match(text(), /篮子还是空的/);
});

test('hunt selection switches all four modes and routes to the effort allocator without mutating save', async t => {
  const b = game(t, fresh());
  b.open(Hunt3TierModal, {
    onKindChange: b.action('kind'),
    onOpenEvAllocator: () => b.events.push(['allocate']),
  });
  await choose('护符寻宝');
  await choose('果实采摘');
  await choose('努力值特训');
  await choose('努力工坊');
  assert.deepEqual(b.events, [
    ['kind', 'charm'],
    ['kind', 'pick'],
    ['kind', 'train'],
    ['allocate'],
  ]);
  assert.equal(b.changes, 0);
});

test('constellation upgrades disclose the price only after all three daily stars are spent', async t => {
  const b = game(t, fresh());
  const start = b.save.pearls;
  b.open(ConstellationModal);
  for (let left = 2; left >= 0; --left) {
    await settle('免费点亮星辰');
    assert.equal(b.save.v3.constellation.todayFreeLeft, left);
    assert.equal(b.save.pearls, start);
  }
  await choose('400 珍珠点亮');
  b.advance(350);
  await settle('确认使用 400 珍珠');
  assert.equal(b.save.pearls, start - 400);
  assert.deepEqual(b.save.v3.constellation.litStars, [0, 1, 2, 3]);
  assert.equal(calcTrainerCpBreakdown(b.save).constellationCp, 60);
  assert.match(b.toasts.at(-1), /全队战力 \+18/);
});
