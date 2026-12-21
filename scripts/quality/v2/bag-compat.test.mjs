import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {act,click,choose,copy,one,all,trigger} from './support.mjs';
import {preview,by,pick} from './game.mjs';
import {status} from './kernel-edges.mjs';
async function load(t,variant,replacements) {
  const view=new URL('../../../src/v2/shop/BagAndShopV2.tsx?'+variant,import.meta.url).href;
  const hooks=registerHooks({ resolve(specifier, context, next){
    if(context.parentURL===view && Object.hasOwn(replacements,specifier))
      return next(new URL(replacements[specifier],import.meta.url).href, context);
    return next(specifier,context);
  }});
  t.after(()=>hooks.deregister());
  return import(view);
}
const breakArt=()=>{for(const img of all('img'))trigger(img,'error');};
test('older records without optional catalogue decoration keep sensible prices, limits, badges and illustrations',async t=>{
  const {ItemShopV2, BagV2, BillStampShopV2}=await load(t,'catalog',{'../../data/world.ts':'./legacy-catalog.mjs'});
  const p=preview(t,s=>{s.items={potion_small:1,hotspring_egg_red:2,dragon_orb:1,legacy_token:1,gift_box:1};s.pearls=1010;s.stamps=100;});
  p.draw(BagV2);
  assert.ok(one('img[src$="potion_small.png"]'));
  assert.ok(copy().includes('1') && copy().includes('药'));
  pick('bag-tab','special');
  pick('bag-item','legacy_token');
  assert.ok(copy().includes('旧物'));
  pick('bag-item','gift_box');
  assert.ok(by('bag-item','gift_box').textContent.includes('礼袋'));
  assert.equal(all('[data-v2-bag-pet]').length,0);
  p.draw(ItemShopV2);breakArt();
  pick('shop-buy','potion_small');assert.equal(p.read().items.potion_small,2);
  assert.equal(p.read().pearls,860);
  pick('shop-tab','sell');breakArt();
  pick('shop-sell','potion_small');assert.equal(p.read().pearls,935);
  pick('shop-sell','hotspring_egg_red');assert.equal(p.read().pearls,3435);
  p.edit(s=>{s.v3.honorVip=undefined;});
  p.draw(BillStampShopV2);
  assert.ok(one('img[src$="quality_capsule.png"]'));
  assert.ok(one('img[src$="egg_gold.png"]'));
  assert.ok(copy().includes('20,000'));breakArt();
  const stale=by('bill-blessing',1);
  click(stale);assert.ok(copy().includes('今日已领取祝福'));
});
test('an unavailable effect keeps its short explanation and cannot be used, including old localized spellings',async t=>{
  const { BagV2 }=await load(t,'effects',{'../../engine/core.ts':'./kernel-edges.mjs','../runtime/v2SaveKernel.ts':'./kernel-edges.mjs'});
  const p=preview(t,s=>{s.items={potion_small:2};s.party=s.party.slice(0,1);});
  p.draw(BagV2);
  pick('bag-use','potion_small');
  for(const [reason,notice] of [['','不可用'],['满血','已满血'],['体力已满','已满血'],['濒死','先去治疗'],
    ['昏迷','先去治疗'],['PP','PP已满'],['满级','已满级'],['61','仅主宠'],['努力','努力已满'],
    ['个体','天赋已满'],['天赋','天赋已满'],['5 品','已满5品'],['五品','已满5品'],['战斗','仅战斗用'],
    ['初始形态','已为幼态'],['不可用于此处','不可用于此处'],['稍后再去看看吧','稍后再去看看…']]){
    status.reason=reason;p.refresh();
    const target=one('[data-v2-bag-pet]');
    assert.equal(target.disabled,true);
    assert.ok(target.textContent.includes(notice));
  }
  status.muted=true;p.refresh();click('[data-v2-bag-pet]');
  assert.deepEqual(p.notices(),['已消耗']);
  assert.equal(all('.v2-sh-pet-pop').length,0);
});
test('a rendered egg or sale must not yield pearls when inventory was consumed before the click', async t=>{
  const {BagV2,ItemShopV2}=await import('../../../src/v2/shop/BagAndShopV2.tsx');
  const p=preview(t,s=>{s.items={hotspring_egg_red:4};});
  p.draw(BagV2);
  const egg=by('bag-exchange-egg',1);
  delete p.read().items.hotspring_egg_red;
  click(egg);assert.equal(p.writes.length,0);
  p.edit(s=>{s.items.potion_small=2;});
  p.draw(ItemShopV2,{initialTab:'sell'});
  const bottle=by('shop-sell','potion_small');delete p.read().items.potion_small;
  click(bottle);assert.equal(p.writes.length,0);
});
test('a failed WebP tries the original PNG before a shiny portrait falls back to its standard art',async t=>{
  const {BagV2}=await import('../../../src/v2/shop/BagAndShopV2.tsx');
  const p=preview(t,s=>{s.items={nature_tonic:5};s.party[0].nature='固执Ⅲ';});
  p.draw(BagV2);
  pick('bag-use','nature_tonic');
  const img=one('[data-v2-bag-pet] img[alt]:not([alt=""])');
  img.src='./assets/sprites/huoxintu_shiny.webp';
  trigger(img,'error');
  assert.equal(img.getAttribute('src'),'./assets/sprites/huoxintu_shiny.png');
  assert.equal(img.dataset.cdnFallbackApplied,'1');
  trigger(img,'error');
  click('[data-v2-bag-pet]');
  assert.equal(p.read().party[0].nature,'固执Ⅱ');
});

test('only the first of two delayed daily blessings can change the daily record',async t=>{
  const {BillStampShopV2}=await import('../../../src/v2/shop/BagAndShopV2.tsx');
  const p=preview(t,s=>{delete s.v3.billBlessingDay;});
  p.delayed=true;
  p.draw(BillStampShopV2);
  pick('bill-blessing',1);pick('bill-blessing',1);
  assert.equal(p.callbacks.length,2);
  p.settle();const first=p.read();p.settle();
  assert.ok(first===p.read());
  assert.equal(p.writes.length,1);
  assert.equal(p.read().stamps,p.original.stamps);
});
