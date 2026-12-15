import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ManorFarmAndCookModal } from '../../../src/components/V3DailyModals.tsx';
import { clearSlotEffects, selectSlotForEffects } from '../../../src/engine/slotEffects.ts';
import { button, choose, game, tick } from './kit.mjs';
import { settle } from './actions.mjs';
import { frames } from './frames.mjs';

test('a full vegetable patch earns nine crops only at maturity and cooking spends exactly three', async t => {
  const b = game(t);
  const frame = frames(t);
  const start = b.save.pearls;
  b.open(ManorFarmAndCookModal);
  await choose(/^珍珠甜瓜/);
  await settle('一键播种空地（9 块）');
  assert.equal(b.save.pearls, start - 9 * 150);
  assert.ok(b.save.v3.farmPlots.every(p => p.cropId === 'pearl_melon'));
  frame(19000);
  b.advance(19000);
  assert.ok(button('一键收获（0）').disabled);
  frame(1000);
  b.advance(1000);
  await settle('一键收获（9）');
  assert.equal(b.save.pearls, start + 9 * 400);
  assert.equal(b.save.flags.manorCrops, 9);
  assert.ok(b.save.v3.farmPlots.every(p => !p.cropId));
  await choose(/^庄园烹饪/);
  await choose('立即烹饪');
  b.advance(449);
  assert.equal(b.save.flags.manorCrops, 9);
  b.advance(1);
  assert.equal(b.save.flags.manorCrops, 6);
  assert.equal(b.save.items.dish_levelup, 1);
  assert.equal(b.save.pearls, start + 9 * 400 - 800);
  assert.equal(b.transport.mock.callCount(), 0);
});

async function onlinePlot(t, responses) {
  const b = game(t);
  const frame = frames(t);
  const requests = [];
  const start = Date.now();
  await selectSlotForEffects(1, Promise.resolve({ slotIndex:1, version:5 }));
  t.after(clearSlotEffects);
  b.transport.mock.mockImplementation(async (path, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push([path, init.headers['X-Slot-Version'], body]);
    const serverTime = Date.now();
    if (init.method === 'GET') return Response.json({ ok:true, serverTime, timers:[] });
    const timer = { ...body, startedAtMs:start, readyAtMs:start + 20000 };
    const problem = path === '/api/timers/claim' && responses.shift();
    return problem ? Response.json(problem, { status:409 }) : Response.json({ ok:true, serverTime, timer });
  });
  b.open(ManorFarmAndCookModal, { isAuthenticated:true });
  await tick();
  await choose(/^珍珠甜瓜/);
  await settle('待播种');
  assert.deepEqual(requests, [
    ['/api/timers?slotIndex=1&kind=farm_plot','5',null],
    ['/api/timers/start','5',{ slotIndex:1, kind:'farm_plot', refKey:'plot_0', durationMs:20000, meta:{ cropId:'pearl_melon' } }],
  ]);
  const grow = ms => { frame(ms); b.advance(ms); };
  grow(20000);
  return { b, grow, requests };
}

test('an early harvest follows the corrected server deadline and never pays before acknowledgement', async t => {
  const { b, grow, requests } = await onlinePlot(t, [{ error:'TIMER_NOT_READY', remainingMs:3000 }]);
  const planted = b.save.pearls;
  await settle(/^成熟待收/);
  assert.equal(b.save.pearls, planted);
  assert.equal(b.save.v3.farmPlots[0].readyAt, Date.now() + 3000);
  assert.match(b.toasts.at(-1), /还需要 3 秒/);
  grow(3000);
  await settle(/^成熟待收/);
  assert.equal(b.save.pearls, planted + 550);
  assert.equal(b.save.flags.manorCrops, 1);
  assert.equal(b.save.v3.farmPlots[0].cropId, null);
  assert.deepEqual(requests.slice(2), Array(2).fill([
    '/api/timers/claim','5',{ slotIndex:1, kind:'farm_plot', refKey:'plot_0' },
  ]));
});

test('a plot already collected elsewhere is cleared without a second payment', async t => {
  const { b } = await onlinePlot(t, [{ error:'TIMER_ALREADY_CLAIMED' }]);
  const planted = b.save.pearls;
  await settle(/^成熟待收/);
  assert.equal(b.save.pearls, planted);
  assert.equal(b.save.flags.manorCrops ?? 0, 0);
  assert.equal(b.save.v3.farmPlots[0].cropId, null);
  assert.match(b.toasts.at(-1), /已经收获过/);
});

test('switching characters prevents the old patch from sending a claim against the new save', async t => {
  const { b, requests } = await onlinePlot(t, []);
  const planted = structuredClone(b.save);
  await selectSlotForEffects(2, Promise.resolve({ slotIndex:2, version:6 }));
  await settle(/^成熟待收/);
  assert.equal(requests.length, 2);
  assert.deepEqual(b.save, planted);
  assert.match(b.toasts.at(-1), /稍后再试收获/);
});
