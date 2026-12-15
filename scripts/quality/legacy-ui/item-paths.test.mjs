import assert from 'node:assert/strict';
import { test } from 'node:test';
import { key } from '../dom.mjs';
import { PartyModal } from '../../../src/components/PartyModal.tsx';
import { BagModal } from '../../../src/components/ShopAndCostumeModal.tsx';
import { expForLevel } from '../../../src/engine/core.ts';
import { button, choose, demo, game, text } from '../menus/kit.mjs';

for (const origin of ['party','bag']) {
  function inventory(t, initial = {}) {
    const start = demo();
    Object.assign(start.items, { restore_card:2, ev_reset_tonic:1, dish_levelup:5 });
    Object.assign(start.party[2], initial);
    const b = game(t, start);
    const party = origin === 'party';
    b.open(party ? PartyModal : BagModal, { initialTab:'feed', initialSelectedUid:start.party[2].uid });
    const select = async (group, item) => {
      if (party) await choose(group);
      else await choose(group.includes('外观') ? /^特殊与蛋/ : /^经验培育/);
      await choose(item);
    };
    const use = () => choose(party ? /^(使用|喂给它)/ : /^蛮斗熊猫/);
    return { b, start, select, use };
  }

  test(origin + ': the final two levels consume two dishes and leave the rest of the stack intact', async t => {
    const { b, start, select, use } = inventory(t, { level:98, exp:0 });
    await select('经验甜甜圈与大餐', /^秘制升级大餐/);
    await choose('MAX');
    await use();
    assert.equal(b.save.items.dish_levelup, 3);
    assert.equal(b.save.party[2].level, 100);
    assert.deepEqual(b.save.party[0], start.party[0]);
    assert.match(text(), /Lv\.98 → Lv\.100/);
    await choose(origin === 'party' ? '确 定' : '太棒了！');
    assert.ok(button(origin === 'party' ? /^喂给它/ : /^蛮斗熊猫/).disabled);
    assert.equal(b.changes, 1);
  });

  test(origin + ': bulk XP feeding stops at the level 61 boundary for non-starters', async t => {
    const { b, start, select, use } = inventory(t, { level:60, exp:expForLevel(60) - 1 });
    await select('经验甜甜圈与大餐', /^小甜甜圈/);
    await choose(origin === 'party' ? 'MAX' : '×10');
    await use();
    assert.equal(b.save.items.donut_small, start.items.donut_small - 1);
    assert.equal(b.save.party[2].level, 61);
    assert.deepEqual(b.save.party[0], start.party[0]);
    key('Escape');
    assert.deepEqual(b.events, []);
    assert.equal(b.changes, 1);
  });

  test(origin + ': a reset transfers 510 points to the pool and leaves the rest of the roster untouched', async t => {
    const { b, start, select, use } = inventory(t);
    await select('努力值与天赋石', /^努力值重置药剂/);
    await use();
    assert.equal(b.save.items.ev_reset_tonic, 0);
    assert.equal(b.save.v3.evPool, start.v3.evPool + 510);
    assert.ok(Object.values(b.save.party[2].evs).every(value => value === 0));
    assert.deepEqual(b.save.party[1], start.party[1]);
    assert.equal(b.changes, 1);
  });

  test(origin + ': a form card changes only the displayed species and consumes exactly one card', async t => {
    const { b, start, select, use } = inventory(t);
    await select('性格/品阶/外观培育', /^精灵还原卡/);
    await use();
    assert.equal(b.save.items.restore_card, 1);
    assert.deepEqual(b.save.party[2], { ...start.party[2], displaySpeciesId:'haodouxiong' });
    assert.deepEqual(b.save.party[0], start.party[0]);
  });

  test(origin + ': a directed nature remains attached to the selected identity and costs one tonic', async t => {
    const { b, start, select, use } = inventory(t);
    await select('性格/品阶/外观培育', /^性格培育药剂/);
    await choose('定向Ⅱ阶');
    await choose(/^大胆Ⅱ/);
    await use();
    assert.equal(b.save.party[2].uid, start.party[2].uid);
    assert.equal(b.save.party[2].nature, '大胆Ⅱ');
    assert.equal(b.save.items.nature_tonic, start.items.nature_tonic - 1);
    assert.equal(b.save.pearls, start.pearls);
    assert.equal(b.changes, 1);
  });
}
