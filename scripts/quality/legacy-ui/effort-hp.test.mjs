import assert from 'node:assert/strict';
import { test } from 'node:test';
import { one } from '../dom.mjs';
import { PartyModal } from '../../../src/components/PartyModal.tsx';
import { BagModal } from '../../../src/components/ShopAndCostumeModal.tsx';
import { calcStats, getTotalEvs } from '../../../src/engine/core.ts';
import { COSTUMES_BY_ID } from '../../../src/data/world.ts';
import { button, choose, demo, game } from '../menus/kit.mjs';

function trainer(hp, costume = 'starter_cap', evs = {}) {
  const save = demo();
  save.equippedCostumeId = costume;
  const pet = save.party[0];
  Object.assign(pet, {
    gender:'F', level:90, hp, charms:Array(6).fill(null),
    evs:{hp:0, atk:0, def:0, spatk:0, spdef:0, spd:0, ...evs},
  });
  pet.ivs.hp = 0;
  return save;
}

async function fruit(t, save, origin = 'party', amount = 'one') {
  const b = game(t, save);
  if (origin === 'party') {
    b.open(PartyModal, {initialTab:'feed', initialSelectedUid:save.party[0].uid});
    await choose('努力值与天赋石');
    await choose(/^努力值果实/);
    await choose('体力');
    if (amount === 'max') await choose('MAX');
    assert.equal(button(/^喂给它/).disabled, false);
    await choose(/^喂给它/);
  } else {
    b.open(BagModal);
    await choose(/^经验培育/);
    await choose(/^努力值果实/);
    await choose('体力');
    await choose(/^火爆兔/);
  }
  return b;
}

for (const origin of ['party','bag']) {
  for (const hp of [277,303,0]) {
    test(origin + ' HP fruit preserves missing HP and never revives a fainted companion at ' + hp, async t => {
      const before = trainer(hp);
      const bonus = COSTUMES_BY_ID.starter_cap.bonus;
      assert.equal(calcStats(before.party[0],bonus).hp, 303);
      const b = await fruit(t, before, origin);
      const pet = b.save.party[0];
      assert.equal(b.changes,1);
      assert.equal(pet.uid,before.party[0].uid);
      assert.deepEqual(pet.evs,{...before.party[0].evs,hp:15});
      assert.equal(b.save.items.ev_fruit,9);
      assert.equal(calcStats(pet,bonus).hp,306);
      assert.equal(pet.hp,hp === 0 ? 0 : hp + 3);
      assert.deepEqual(b.save.party.slice(1),before.party.slice(1));
    });
  }
}

for (const [costume, evs, end, total, left, hp] of [
  ['starter_cap',{hp:246},255,255,9,278],
  ['cute_duck',{atk:249,def:242},19,510,8,280],
  ['cool_guy',{},150,150,0,304],
]) {
  test('batch feeding applies the current costume once and respects the available points: ' + costume, async t => {
    const b = await fruit(t, trainer(277,costume,evs), 'party', 'max');
    const pet = b.save.party[0];
    assert.equal(pet.evs.hp,end);
    assert.equal(getTotalEvs(pet.evs),total);
    assert.equal(b.save.items.ev_fruit,left);
    assert.equal(pet.hp,hp);
    assert.ok(button(/^喂给它/).disabled);
    assert.match(one('.w24-item-preview').textContent, /上限|数量为 0/);
    assert.equal(b.changes,1);
  });
}

test('a retired costume in an old save still lets a partner receive its unmodified HP increase', async t => {
  const b = await fruit(t,trainer(277,'old-costume'));
  assert.equal(b.save.party[0].evs.hp,15);
  assert.equal(b.save.party[0].hp,279);
  assert.equal(b.save.items.ev_fruit,9);
});
