import { expectRender } from '../rendered.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act,all,click,choose,copy,key,one,trigger } from './support.mjs';
import { by,pick,preview } from './game.mjs';
import { ALL_ITEMS, ITEMS, HONOR_VIP_TIERS } from '../../../src/data/world.ts';
import { getVirtualDayKey } from '../../../src/engine/save.ts';
import { ItemShopV2 as Shop,BillStampShopV2 as Stamps } from '../../../src/v2/shop/BagAndShopV2.tsx';
import { ActionPlateButton } from '../../../src/v2/postbattle/OpticalSprite.tsx';

const buy=id=>pick('shop-buy',id);
const sell=id=>pick('shop-sell',id);
const tab=id=>pick('shop-tab',id);
const quantity=n=>pick('shop-qty',n);
const confirm=()=>pick('shop-confirm',1);
const pending=()=>!!document.querySelector('[data-v2-shop-confirm]');
const exchange=id=>pick('bill-exchange','st_'+id);
const draw=()=>pick('bill-lottery',1);
const store=save=>Object.assign(save,{items:{},pearls:400000,stamps:400,charmInventory:[]});
function buttons(attr){return all('[data-v2-'+attr+']').map(b=>b.getAttribute('data-v2-'+attr));}
const silent=()=>{throw Error('silent browser');};

test('the supply and growth shelves sell every listed product at the published price and quantity',t=>{
  const p=preview(t,store);
  p.draw(Shop);
  const stocked=ALL_ITEMS.filter(i=>i.pricePearls>0);
  const supply=stocked.filter(i=>['heal','ball'].includes(i.category)).map(i=>i.id);
  assert.deepEqual(buttons('shop-buy'),supply);
  assert.equal(by('shop-qty',1).disabled,false);
  expectRender(one('#root'), '61f6e5705e3dd97864497e37b6693acb5931b20e48ef6ccca6e216dc1a74d5b2', 'battle-supplies');
  const bought=[];
  for(const segment of ['supply','growth']){
    tab(segment);
    for(let n=0;n<(segment==='supply'?1:2);n++){
      for(const id of buttons('shop-buy')){
        const item=ITEMS[id],wallet=p.read().pearls;
        buy(id);
        assert.equal(pending(),item.pricePearls>=10000);
        if(pending())confirm();
        assert.equal(p.read().pearls,wallet-item.pricePearls);
        assert.equal(p.read().items[id],1);
        assert.ok(p.notices().at(-1).includes(item.name));
        bought.push(id);
      }
      if(segment==='growth'&&n===0)choose('下一页');
    }
  }
  assert.deepEqual(bought,stocked.map(i=>i.id));
  choose('上一页');
  assert.equal(buttons('shop-buy')[0],'donut_small');
  quantity(5);buy('nature_tonic');
  expectRender(one('#root'), 'dd3246f364c18c5d05a95a34b703e2e7b81b3e13a89af3d94c556a5bd7ea0344', 'five-tonics');
  choose('取消');assert.equal(pending(),false);
  assert.equal(p.read().items.nature_tonic,1);
  buy('donut_mid');assert.equal(p.read().items.donut_mid,6);
  buy('donut_large');assert.ok(pending());tab('sell');assert.equal(pending(),false);
  quantity(5);
  assert.equal(buttons('shop-sell').length,9);
  expectRender(one('#root'), 'db4e767bc4997f1e736c58900f5c630af6699a472f7652ddf9a53fe5a623500f', 'trade-back');
  let wallet=p.read().pearls;
  sell('ball_normal');
  assert.equal(p.read().pearls,wallet+ITEMS.ball_normal.sellPrice);
  assert.equal(p.read().items.ball_normal,0);
  sell('ball_master');assert.ok(pending());confirm();
  assert.equal(p.read().items.ball_master,0);
  pick('shop-close',1); key('Escape');assert.equal(p.calls('close').length,2);
});

test('purchase and sale callbacks recheck the current stack and balance before a delayed commit',t=>{
  const p=preview(t,s=>{store(s);s.items={ball_normal:997,ball_great:2,hot_test:1};});
  p.delayed=true;p.draw(Shop);
  quantity(5);buy('ball_normal');
  assert.equal(p.callbacks.length,1);
  const update=p.callbacks[0];
  const full={...p.read(),items:{ball_normal:999}};
  const poor={...p.read(),pearls:399};
  assert.ok(update(full)===full);assert.ok(update(poor)===poor);
  const empty={...p.read(),items:{},pearls:400};
  assert.equal(update(empty).items.ball_normal,2);
  p.settle({...p.read(),items:{ball_normal:998,ball_great:2}});
  assert.equal(p.read().items.ball_normal,999);
  assert.equal(p.read().pearls,399800);
  assert.ok(by('shop-buy','ball_normal').disabled);
  tab('sell');quantity(5);sell('ball_great');
  const none={...p.read(),items:{}};
  assert.ok(p.callbacks[0](none)===none);
  p.settle({...p.read(),items:{ball_great:1}});
  assert.equal(p.read().pearls,399800+ITEMS.ball_great.sellPrice);
  assert.equal(buttons('shop-sell').length,0);
  assert.match(copy(),/暂时没有可回收/);
});

test('expensive confirmation cannot spend a disappearing balance, and bulk sales distinguish rare items',t=>{
  const p=preview(t,s=>{store(s);s.items={donut_small:150,donut_large:6,restore_card:6,hotspring_egg_red:2,hotspring_egg_white:1};});
  p.draw(Shop);
  buy('ball_master');assert.ok(pending());
  p.edit(s=>{s.pearls=0;});confirm();
  assert.match(p.notices().at(-1),/珍珠不足/);assert.equal(p.writes.length,0);
  choose('取消');
  tab('sell');quantity(5);
  choose('全卖');assert.ok(pending());confirm();
  assert.equal(p.read().items.donut_small,0);assert.equal(p.read().pearls,150*ITEMS.donut_small.sellPrice);
  sell('donut_large');assert.equal(pending(),false);assert.equal(p.read().items.donut_large,1);
  sell('restore_card');assert.ok(pending());confirm();assert.equal(p.read().items.restore_card,1);
  sell('hotspring_egg_white');assert.equal(p.read().items.hotspring_egg_white,0);
  p.sounds.mock.mockImplementation(silent);
  sell('hotspring_egg_red');assert.equal(p.read().items.hotspring_egg_red,0);
});

test('every stamp exchange pays the listed amount once and grants only its own items or charms',t=>{
  const p=preview(t,s=>{store(s);s.v3.honorVip={level:99};});
  p.draw(Stamps);
  expectRender(one('#root'), 'f00f008d23832eac3c80045a97a9ac22c977792d618b257a3d1e5a86c0110d0d', 'stamp-offers');
  const shop=[
    ['capsule','quality_capsule',1,20],['mega','mega_core',1,12],['master','ball_master',1,15],
    ['donut','donut_large',2,6],['nature','nature_tonic',1,5],
    ['charm_atk','charm_atk_3',1,10],['charm_spatk','charm_spatk_3',1,10],['charm_spd','charm_spd_3',1,10],
  ];
  assert.deepEqual(buttons('bill-exchange'),shop.map(([id])=>'st_'+id));
  for(const [id,target,count,cost] of shop){
    const before=p.read().stamps;
    exchange(id);
    assert.equal(p.read().stamps,before-cost);
    if(id.includes('charm'))assert.deepEqual(p.read().charmInventory.slice(-1),[target]);
    else assert.equal(p.read().items[target],count);
    assert.match(p.notices().at(-1),/成功兑换/);
  }
  exchange('capsule');exchange('charm_atk');
  assert.equal(p.read().items.quality_capsule,2);
  assert.equal(p.read().charmInventory.filter(c=>c==='charm_atk_3').length,2);
  const balance=p.read().stamps;
  pick('bill-blessing',1);
  assert.equal(p.read().v3.billBlessingDay,getVirtualDayKey(p.read()));
  assert.equal(p.read().stamps,balance);
  assert.match(copy(),/今日已领取祝福/);
  p.edit(s=>{s.v3.honorVip=HONOR_VIP_TIERS.at(-1);});
  assert.ok(copy().includes('+'+HONOR_VIP_TIERS.at(-1).billBlessingStages+' 级'));
  pick('bill-close',1); key('Escape');
  assert.equal(p.calls('close').length,2);
});

test('lottery buckets have fixed prizes and cost twenty stamps, and a simultaneous debit cannot overdraw',t=>{
  const p=preview(t,store);p.draw(Stamps);
  for(const [r,id,count]of [
    [0,'quality_capsule',1],[0.22,'quality_capsule',1],[0.221,'egg_gold',1],[0.381,'ball_master',1],
    [0.561,'mega_core',1],[0.721,'dish_levelup',2],[0.871,'donut_large',4],[0.9999,'donut_large',4],
  ]){
    p.random.mock.mockImplementation(()=>r);
    const before=p.read();
    draw();
    assert.equal(p.read().stamps,before.stamps-20);
    assert.equal(p.read().items[id],(before.items[id]??0)+count);
    assert.ok(p.notices().at(-1).includes('幸运抽奖命中'));
  }
  expectRender(one('#root'), '8c0822bdc318970fe58beb144a8cfd6c51cef2bef5d812a41153340962fde93c', 'lottery-receipt');
  p.delayed=true;
  draw();exchange('capsule');
  for(const change of p.callbacks){
    const stale={...p.read(),stamps:19};
    assert.ok(change(stale)===stale);
  }
  assert.equal(p.callbacks.length,2);
  p.edit(s=>{s.stamps=0;});
  assert.ok(by('bill-lottery',1).disabled);
  assert.ok(by('bill-exchange','st_donut').disabled);
});

test('defensive callbacks still reject missing funds and full stacks when activated without a pointer',async t=>{
  const renderer=await import('react-test-renderer');
  const p=preview(t,s=>{store(s);s.pearls=0;s.stamps=0;s.items.ball_normal=999;});
  const render=Type=>{
    let r;act(()=>{r=renderer.create(createElement(Type,{...p.props,save:p.read(),onUpdateSave:()=>assert.fail('unexpected debit')}));});
    return r;
  };
  const shop=render(Shop);
  for (const [id,reason] of [['ball_normal','背包上限'],['ball_great','珍珠不足']]){
    const el=shop.root.findByProps({'data-v2-shop-buy':id});
    assert.ok(el.props.disabled);act(()=>el.props.onClick());
    assert.ok(p.notices().at(-1).includes(reason));
  }
  act(()=>shop.unmount());
  const stamp=render(Stamps);
  for(const [key,value,reason] of [['bill-exchange','st_donut','邮票不足'],['bill-lottery','1','幸运抽奖需要']]){
    const item=stamp.root.findByProps({['data-v2-'+key]:value});
    assert.ok(item.props.disabled);act(()=>item.props.onClick());
    assert.ok(p.notices().at(-1).includes(reason));
  }
  act(()=>stamp.unmount());
});
