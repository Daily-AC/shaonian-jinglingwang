import assert from 'node:assert/strict';
import { test } from 'node:test';
import { one } from '../dom.mjs';
import { PartyModal } from '../../../src/components/PartyModal.tsx';
import { button, choose, demo, game, norm } from './kit.mjs';

function feeding(t, setup) {
  const save = demo();
  setup(save.party[1], save);
  const b = game(t, save);
  b.open(PartyModal, {
    initialTab:'feed', initialSelectedUid:save.party[1].uid,
    onRequestMegaEvo:b.action('mega'), onOpenEvWheel:b.action('wheel'),
  });
  return b;
}

for (const [hp, stock, requested, used, remainingHp] of [
  [66, 14, 'MAX', 3, 164],
  [160, 15, '×10', 1, 164],
  [10, 2, 'MAX', 2, 100],
  [14, 15, '×1', 1, 59],
]) {
  test('potion confirmation, preview and debit agree at ' + hp + ' HP with ' + requested, async t => {
    const b = feeding(t, (pet, save) => {
      pet.hp = hp;
      save.items.potion_small = stock;
    });
    await choose('体力与 PP 恢复');
    await choose(/^初级恢复药/);
    await choose(requested, one('.w24-item-chip').parentElement);
    const preview = norm(one('.w24-item-preview').textContent);
    const label = norm(button(/^使用/).textContent);
    await choose(/^使用/);
    assert.equal(b.save.party[1].hp, remainingHp);
    assert.equal(b.save.items.potion_small, stock - used);
    assert.equal(b.changes, 1);
    assert.ok(preview.includes('消耗 ×' + used));
    assert.equal(label, requested === '×1' ? '使用' : '使用 ×' + used);
    if (remainingHp === 164) assert.ok(button('使用').disabled);
  });
}

test('a full pet has no usable dose and cannot lose medicine', async t => {
  const b = feeding(t, () => {});
  await choose('体力与 PP 恢复');
  await choose(/^初级恢复药/);
  assert.ok(button('MAX').disabled);
  assert.ok(button('使用').disabled);
  await choose('使用');
  assert.equal(b.changes, 0);
});

test('the same batch button reflects the EV cap before feeding', async t => {
  const b = feeding(t, pet => { pet.evs.spatk = 201; });
  await choose('努力值与天赋石');
  await choose(/^努力值果实/);
  await choose('特攻');
  await choose('MAX');
  const label = norm(button(/^喂给它/).textContent);
  assert.match(one('.w24-item-preview').textContent, /消耗 ×2.*特攻努力 \+19/);
  await choose(/^喂给它/);
  assert.equal(b.save.party[1].evs.spatk, 220);
  assert.equal(b.save.items.ev_fruit, 8);
  assert.equal(label, '喂给它 ×2');
});
