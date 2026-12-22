import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QuwanTimesModal } from '../../../src/components/V3DailyModals.tsx';
import { choose, findButton, fresh, game, text } from './kit.mjs';
import { settle } from './actions.mjs';

test('the current issue unlocks a free catch on page two, while archived issues stay read-only', async t => {
  const b = game(t, fresh());
  b.open(QuwanTimesModal, { onPickupToast:b.action('pickup') });
  const start = structuredClone(b.save);
  await choose(/^逗一逗/);
  b.advance(680);
  await choose('翻页，阅读本周关注');
  await settle(/^扑抓/);
  assert.equal(b.save.party.length, start.party.length + 1);
  assert.equal(b.save.party.at(-1).level, 12);
  assert.equal(b.save.pearls, start.pearls);
  assert.equal(b.events.at(-1)[1].destination, 'bag');
  assert.ok(!findButton(/^扑抓/));
  if (findButton('翻回头版')) await choose('翻回头版');
  await choose('往期合订本');
  await choose(/^第 2 期/);
  assert.match(text(), /往期珍藏/);
  assert.ok(!findButton(/^逗一逗/));
  await choose('翻页，阅读本周关注');
  assert.ok(!findButton(/^扑抓/));
  assert.equal(b.save.party.length, start.party.length + 1);
});
