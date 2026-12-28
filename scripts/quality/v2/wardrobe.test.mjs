import { expectRender } from '../rendered.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {act, all, click, copy, key, one, trigger} from './support.mjs';
import {preview, by, pick} from './game.mjs';
import {COSTUMES} from '../../../src/data/world.ts';
import {CostumeRoomV2 as Wardrobe,resolveV2CostumeSprite} from '../../../src/v2/shop/CostumeRoomV2.tsx';
import {ActionPlateButton} from '../../../src/v2/postbattle/OpticalSprite.tsx';
const card=id=>pick('costume-card',id);
const action=id=>pick('costume-action',id);
const basic=save=>Object.assign(save,{equippedCostumeId:'starter_cap',ownedCostumes:['starter_cap'],gender:'M',pearls:4800,stamps:8});
const disabled=()=>{throw Error('muted');};
test('all six outfits, both silhouettes and currency-specific ownership stay separate when previewing',t=>{
  const p=preview(t,basic);
  p.draw(Wardrobe);
  assert.equal(all('[data-v2-costume-card]').length,6);
  assert.ok(by('costume-state','equipped'));
  expectRender(one('#root'), '2a224d6be5943877402bb3a0c1e2d3d676db640f479a51833cb251fcfacead60', 'wardrobe-base');
  for(const gender of ['girl','boy']){
    pick('costume-gender',gender);
    for(const outfit of COSTUMES){
      card(outfit.id);
      const expected=resolveV2CostumeSprite(gender,outfit.id);
      assert.ok(by('costume-card',outfit.id).querySelector('img[src="'+expected+'"]'));
      assert.ok(copy().includes(outfit.name));
      assert.equal(p.writes.length,0);
    }
    assert.equal(resolveV2CostumeSprite(gender,'retired'),resolveV2CostumeSprite(gender,'starter_cap'));
  }
  assert.equal(by('costume-action','buy-pearls').disabled,true);
  assert.equal(by('costume-action','buy-stamps').disabled,true);
  card('cute_duck');
  assert.equal(by('costume-action','buy-pearls').disabled,false);
  expectRender(one('#root'), '76c6f4f0c004703e2fe3c00c70ae9ee41a36346d9a987e72b31e47b1d322ac1f', 'wardrobe-budget');
  action('buy-pearls');
  assert.equal(p.read().pearls,0);assert.equal(p.read().stamps,8);
  assert.equal(p.read().equippedCostumeId,'cute_duck');
  assert.ok(p.notices().at(-1).includes('成功购买'));
  card('sprite_knight');action('buy-stamps');
  assert.equal(p.read().stamps,0);
  assert.deepEqual(p.read().ownedCostumes,['starter_cap','cute_duck','sprite_knight']);
  assert.match(p.notices().at(-1),/8 张邮票/);
  expectRender(one('#root'), '85c81131aebd2bf4160d4da769555a3dd12231a574cfd3686cf26ded0968407a', 'wardrobe-claimed');
  card('cute_duck');action('equip');
  assert.deepEqual(p.read().ownedCostumes,['starter_cap','cute_duck','sprite_knight']);
  assert.equal(p.read().equippedCostumeId,'cute_duck');
  assert.match(p.notices().at(-1),/已换上/);
  for(const img of all('img'))trigger(img,'error');
  key('Escape');pick('costume-close',1);
  assert.equal(p.calls('close').length,2);
});

test('legacy outfit names use the starter art and cached currency is checked again when the updater commits', t=>{
  const p=preview(t,s=>{basic(s);s.gender='F';s.equippedCostumeId='retired';s.ownedCostumes=['old'];});
  p.draw(Wardrobe,{initialPreviewId:'gone'});
  assert.ok(one('img[src$="trainer_girl_v2.png"]'));
  action('equip');
  assert.ok(p.read().ownedCostumes.includes('starter_cap'));
  assert.equal(p.read().pearls,4800);
  p.delayed=true;
  for(const [outfit,currency,verb] of [['cute_duck','pearls','buy-pearls'],['sprite_knight','stamps','buy-stamps']]){
    card(outfit);action(verb);
    assert.equal(p.callbacks.length,1);
    const before={...p.read(),[currency]:0};p.settle(before);
    assert.ok(p.read()===before);
    p.edit(s=>{s[currency]=currency==='pearls'?4800:8;});
    action(verb);
    const owned={...p.read(),ownedCostumes:[...p.read().ownedCostumes,outfit]};
    p.settle(owned);
    assert.equal(p.read().ownedCostumes.filter(id=>id===outfit).length,1);
    assert.equal(p.read()[currency],owned[currency]);
  }
  p.edit(s=>{s.ownedCostumes=[];s.equippedCostumeId='';});
  p.draw(Wardrobe,{initialPreviewId:'king_crown'});
  assert.ok(copy().includes(COSTUMES.at(-1).name));
  p.draw(Wardrobe,{initialPreviewId:'retired'});
  assert.ok(copy().includes(COSTUMES[0].name));
});

test('the controller refuses unaffordable operations even when invoked by an external control',async t=>{
  const p=preview(t,s=>{basic(s);s.pearls=0;s.stamps=0;});
  const renderer=await import('react-test-renderer');
  const denied={...p.props,save:p.read(),initialPreviewId:'sprite_knight',onUpdateSave:()=>assert.fail('unexpected debit')};
  let panel;
  act(()=>{panel=renderer.create(createElement(Wardrobe,denied));});
  p.sounds.mock.mockImplementation(disabled);
  for(const [label,reason] of [['珍珠购买','珍珠不足'],['邮票兑换','邮票不足']]){
    const control=panel.root.findAllByType(ActionPlateButton).find(b=>b.props.label===label);
    assert.ok(control.props.disabled);
    act(()=>control.props.onClick());
    assert.match(p.notices().at(-1),new RegExp(reason));
  }
  act(()=>panel.unmount());
  assert.equal(p.read().pearls,0);
});

test('two queued purchases of the same permanent costume debit the latest save once',t=>{
  const p=preview(t,s=>{basic(s);s.pearls=16000;});
  p.draw(Wardrobe,{initialPreviewId:'cute_duck'});
  p.delayed=true;
  action('buy-pearls');action('buy-pearls');
  assert.equal(p.callbacks.length,2);
  p.settle();const first=p.read();p.settle();
  assert.equal(p.read().pearls,11200);
  assert.equal(p.read().ownedCostumes.filter(c=>c==='cute_duck').length,1);
  assert.ok(p.read()===first);
});
