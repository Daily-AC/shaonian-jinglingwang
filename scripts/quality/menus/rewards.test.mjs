import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, click } from '../dom.mjs';
import { EggHatcheryModal, SummonCircleModal, QuwanTimesModal } from '../../../src/components/V3DailyModals.tsx';
import { button, choose, demo, findButton, fresh, game, text } from './kit.mjs';
import { actions, settle } from './actions.mjs';

for (const full of [true, false]) {
  const destination = full ? 'warehouse' : 'bag';
  test('a free summon goes to the ' + destination + ' once and a paid expansion grants only XP', async t => {
    const b = game(t, full ? demo() : fresh());
    const open = () => b.open(SummonCircleModal, { onPickupToast:b.action('pickup') });
    open();
    const before = structuredClone(b.save);
    const field = full ? 'storage' : 'party';
    await settle(/^缔结契约/);
    const circle = b.save.v3.summonCircle;
    assert.equal(circle.totalContracted, before.v3.summonCircle.totalContracted + 1);
    assert.equal(circle.todayOffer.claimed, true);
    assert.equal(b.save[field].length, before[field].length + 1);
    assert.equal(b.save[field].at(-1).speciesId, circle.todayOffer.speciesId);
    assert.equal(b.events.at(-1)[1].destination, destination);
    assert.equal(b.save.pearls, before.pearls);
    assert.ok(!findButton(/^缔结契约/));
    await settle(/^扩建/);
    assert.equal(b.save.v3.summonCircle.exp, circle.exp + 15);
    assert.equal(b.save.pearls, before.pearls - 200);
    open();
    assert.ok(!findButton(/^缔结契约/));
    assert.equal(b.save[field].length, before[field].length + 1);
  });
}

test('declining the offer leaves the roster and wallet untouched, with one XP credit', async t => {
  const b = game(t, fresh());
  b.open(SummonCircleModal);
  const before = structuredClone(b.save);
  await settle(/^放弃/);
  assert.deepEqual(b.save.party, before.party);
  assert.deepEqual(b.save.storage, before.storage);
  assert.equal(b.save.pearls, before.pearls);
  assert.equal(b.save.v3.summonCircle.exp, 15);
  assert.equal(b.save.v3.summonCircle.todayOffer.abandoned, true);
  assert.ok(!findButton(/^放弃/));
  assert.ok(!findButton(/^缔结契约/));
});

for (const [tier, price, level] of [['silver',12000,10], ['gold',28000,15]]) {
  test('a ' + tier + ' egg becomes one partner only when the hatch animation finishes', async t => {
    const start = demo();
    const silver = tier === 'silver';
    if (!silver) start.party.pop();
    start.pearls = price;
    const field = silver ? 'storage' : 'party';
    const key = 'egg_' + tier;
    const b = game(t, start);
    b.open(EggHatcheryModal, { onPickupToast:b.action('pickup'), onSwitchToBreed:b.action('breed') });
    await settle(silver ? '购买 (12,000)' : '购买 (28,000)');
    assert.equal(b.save.items[key], 1);
    assert.equal(b.save.pearls, 0);
    const hatch = all('button').find(el => el.textContent.includes('立即孵化') && !el.disabled);
    await click(hatch);
    b.advance(759);
    assert.equal(b.save.items[key], 1);
    assert.equal(b.save[field].length, start[field].length);
    b.advance(1);
    assert.equal(b.save.items[key], 0);
    assert.equal(b.save[field].length, start[field].length + 1);
    assert.equal(b.save[field].at(-1).level, level);
    assert.equal(b.events.at(-1)[1].destination, silver ? 'warehouse' : 'bag');
    await choose(/^前往双树桩/);
    assert.deepEqual(b.events.at(-1), ['breed']);
  });
}

test('an unconfirmed egg purchase never spends a local balance or enables hatching', async t => {
  const b = game(t);
  const server = actions(b);
  b.open(EggHatcheryModal, { authoritativeAction:server.bridge });
  await settle('购买 (12,000)');
  assert.equal(server.calls.length, 1);
  assert.deepEqual(server.calls[0][2], { slotIndex:1, expectedVersion:3, tier:'silver', action:'buy' });
  assert.deepEqual(server.errors, ['VERSION_CONFLICT']);
  assert.ok(button('立即孵化').disabled);
  assert.equal(b.changes, 0);
});

test('the current issue unlocks a free catch on page two, while archived issues stay read-only', async t => {
  const b = game(t, fresh());
  b.open(QuwanTimesModal, { onPickupToast:b.action('pickup') });
  const start = structuredClone(b.save);
  assert.ok(button('上一页').disabled);
  await choose(/^逗一逗/);
  b.advance(680);
  await choose('下一页');
  assert.ok(button('下一页').disabled);
  await settle(/^扑抓/);
  assert.equal(b.save.party.length, start.party.length + 1);
  assert.equal(b.save.party.at(-1).level, 12);
  assert.equal(b.save.pearls, start.pearls);
  assert.equal(b.events.at(-1)[1].destination, 'bag');
  assert.ok(!findButton(/^扑抓/));
  await choose('上一页');
  await choose(/^\d+期$/);
  assert.match(text(), /往期第 1 页/);
  await choose(/^逗一逗/);
  await choose('下一页');
  assert.ok(!findButton(/^扑抓/));
  assert.equal(b.save.party.length, start.party.length + 1);
});
