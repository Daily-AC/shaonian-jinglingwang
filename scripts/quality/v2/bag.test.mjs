import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import { act, all, choose, click, copy, key, one, trigger } from './support.mjs';
import { preview, by, pick } from './game.mjs';
import { BagV2 as Bag } from '../../../src/v2/shop/BagAndShopV2.tsx';
import { calcStats } from '../../../src/engine/core.ts';
import { ITEMS, COSTUMES_BY_ID, ALL_ITEMS } from '../../../src/data/world.ts';

const stock = save => {
  save.pearls=30000;save.stamps=88;
  save.items=Object.fromEntries(ALL_ITEMS.map(item=>[item.id,11]));
  save.party.forEach((p,i)=>{p.uid='traveler-'+i;});
};
const tab = id => pick('bag-tab',id);
const item = id => pick('bag-item',id);
const pet = n => by('bag-pet','traveler-'+n);
const grid = () => all('[data-v2-bag-item]').map(el=>el.dataset.v2BagItem);
const badges=['1.0×','1.6×','2.4×','100%','+45','+120','全满','PP+10','净化','+400','+2.2k','+1万','+1冠','性格','超进','天赋+2','+15','2.5k','1.2k','存池','幼态','+1级','白银','黄金','龙珠'];
test('each pocket shows the right micro badge, exact count and source item, even after switching tabs and pages',t=>{
  const p=preview(t,stock);
  p.draw(Bag);
  const seen=[];
  for(let page=0;page<3;page++){
    const batch=grid();
    assert.deepEqual(batch,ALL_ITEMS.slice(12*page,12*page+12).map(i=>i.id));
    assert.ok(copy().includes((page+1)+' / 3'));
    for(const id of batch){
      item(id);
      assert.ok(copy().includes(ITEMS[id].name));
      seen.push(id);
    }
    for(const img of all('img'))trigger(img,'error');
    if(page<2)choose('下一页');
  }
  assert.equal(seen.length,25);
  assert.ok(copy().includes('7 / 7'));
  choose('上一页');assert.equal(grid()[0],'quality_capsule');
  for(const cat of ['ball','heal','special','growth']){
    tab(cat);
    assert.deepEqual(grid(),ALL_ITEMS.filter(it=>it.bagCategory===cat).map(it=>it.id));
  }
  tab('all');assert.equal(grid()[0],'ball_normal');
  assert.equal(p.writes.length,0);
  pick('bag-close',1);key('Escape');
  assert.equal(p.calls('close').length,2);
  p.edit(s=>{s.items={};});assert.equal(grid().length,0);assert.equal(all('[data-v2-bag-pet]').length,0);
});

test('a wounded pet uses the selected quantity, caps at its missing HP and keeps the latest short-lived recovery label',t=>{
  const p=preview(t,s=>{stock(s);s.party=s.party.slice(0,3);s.party[0].hp=calcStats(s.party[0],COSTUMES_BY_ID[s.equippedCostumeId]?.bonus).hp-145;s.party[1].hp=0;});
  p.draw(Bag);item('potion_small');pick('bag-use','potion_small');
  assert.ok(!pet(0).disabled && pet(1).disabled && pet(2).disabled);
  expectRender(one('#root'), '5dd2921cc869d41596a0b18b6b72d2bdeb803d03cbe9c59fed72452bd49c0cdb', 'healing-pet');
  choose('增加数量');choose('减少数量');click(pet(0));
  assert.equal(p.read().items.potion_small,10);
  assert.equal(p.read().party[0].hp,p.original.party[0].hp+45);
  assert.equal(one('.v2-sh-pet-pop').textContent,'体力 +45');
  p.advance(600);
  choose('×10');choose('×1');choose('×5');click(pet(0));
  assert.equal(p.read().party[0].hp,p.original.party[0].hp+145);
  assert.equal(p.read().items.potion_small,7);
  p.advance(901);assert.ok(one('.v2-sh-pet-pop').textContent.includes('100'));
  p.advance(1600);assert.equal(all('.v2-sh-pet-pop').length,0);
  p.edit(s=>{s.party[2].hp=calcStats(s.party[2],COSTUMES_BY_ID[s.equippedCostumeId]?.bonus).hp-72;});
  choose('补满');click(pet(2));assert.equal(p.read().items.potion_small,5);
  assert.ok(pet(2).disabled);
});

test('experience, EVs, nature, quality, appearance and PP items only affect the chosen party member', t=>{
  const p=preview(t,s=>{
    stock(s);s.party[0].level=99;s.party[1].level=100;s.party[3].level=62;
    s.party[0].skillPps[s.party[0].skillIds[0]]=0;
    delete s.party[0].skillPps[s.party[0].skillIds[1]];
    s.party[0].nature='固执';
    s.party[2].evs={hp:0,atk:0,def:0,spatk:0,spdef:0,spd:0};
  });
  p.draw(Bag);
  const openUse = (id) => { item(id); pick('bag-use', id); };
  openUse('pp_elixir');assert.ok(pet(0).textContent.includes('PP '));click(pet(0));
  assert.equal(p.read().items.pp_elixir,10);
  key('Escape');
  tab('growth');openUse('donut_small');assert.ok(pet(1).disabled);
  choose('一键喂饱');click(pet(2));
  assert.ok(p.read().items.donut_small<11);
  key('Escape');
  openUse('dish_levelup');choose('×10');click(pet(0));
  assert.equal(p.read().items.dish_levelup,10);assert.equal(p.read().party[0].level,100);
  assert.equal(p.calls('sound').at(-1)[0],'levelUp');
  key('Escape');
  openUse('ev_fruit');choose('特攻');
  const ev=p.read().party[2].evs.spatk;
  click(pet(2));assert.equal(p.read().party[2].evs.spatk,ev+15);
  assert.ok(pet(2).textContent.includes('努力值 ') || pet(2).textContent.includes('EV '));
  key('Escape');
  tab('special');openUse('nature_tonic');choose('定向Ⅱ阶');choose('谨慎Ⅱ');
  click(pet(0));assert.equal(p.read().party[0].nature,'谨慎Ⅱ');
  choose('升阶当前');click(pet(0));assert.equal(p.read().party[0].nature,'谨慎Ⅲ');
  key('Escape');
  openUse('quality_capsule');click(pet(2));assert.equal(p.read().party[2].crownGrade,5);
  assert.equal(p.calls('sound').at(-1)[0],'badge');
});

test('hatchery and party links preserve quantities, onsen eggs exchange in the correct units, and the order is stable', t=>{
  const p=preview(t,stock);
  const patch=p.draw(Bag,{onOpenHatchery:p.action('hatch'),onOpenParty:p.action('party')});
  tab('special');item('egg_silver');choose(/前往孵化/);
  item('mega_core');choose(/前往精灵队伍/);
  assert.deepEqual([p.calls('hatch').length,p.calls('party').length,p.writes.length],[1,1,0]);
  patch({onOpenHatchery:undefined,onOpenParty:undefined});
  item('egg_gold');choose(/前往孵化/);item('mega_core');choose(/前往精灵队伍/);
  assert.equal(p.calls('close').length,2);
  item('hotspring_egg_red');pick('bag-exchange-egg',1);
  assert.equal(p.read().pearls,32500);assert.equal(p.read().items.hotspring_egg_red,10);
  item('hotspring_egg_white');choose(/全部兑换/);
  assert.equal(p.read().pearls,45700);assert.equal(p.read().items.hotspring_egg_white,0);
  p.delayed=true;item('hotspring_egg_red');choose(/全部兑换/);
  const stale={...p.read(),items:{}};
  assert.ok(p.callbacks[0](stale)===stale);
  p.settle({...stale,items:{hotspring_egg_red:2}});
  assert.equal(p.read().pearls,50700);
  assert.equal(p.read().items.hotspring_egg_red,0);
});
test('even direct calls to unavailable bag actions cannot consume an egg or use a ball as a potion', async t=>{
  const p=preview(t,s=>{stock(s);s.items={ball_normal:1,egg_silver:2};});
  p.draw(Bag,{onUpdateSave:()=>assert.fail('unexpected save')});
  item('ball_normal');
  assert.equal(all('[data-v2-bag-pet]').length,0);
  assert.ok(copy().includes('战斗中打开背包使用'));
  item('egg_silver');
  assert.equal(all('[data-v2-bag-pet]').length,0);
  assert.equal(p.writes.length,0);
});
