import { expectRender } from '../rendered.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {act,all,choose,click,copy,hover,key,one,trigger} from './support.mjs';
import {by,pick,preview} from './game.mjs';
import {SKILLS} from '../../../src/data/skills.ts';
import {getSpecies} from '../../../src/data/sprites.ts';
import {SkillAwakenV2 as Skills} from '../../../src/v2/party/SkillAwakenV2.tsx';
import {ActionPlateButton} from '../../../src/v2/postbattle/OpticalSprite.tsx';

const slot=n=>pick('awaken-slot',n);
const pool=id=>pick('awaken-pool',id);
const setup=(t,skills=['zhuanao','huomiao','shandian_hudun','shouxialiuqing'])=>{
  const p=preview(t);
  const sprite={...p.read().party[0],speciesId:'huoxintu',level:1,skillIds:skills,learnedSkillIds:skills,skillPps:{zhuanao:2}};
  return {...p,sprite,ui:{sprite,onApplySkills:p.action('apply'),onToast:p.action('toast'),onClose:p.action('exit')}};
};

test('an equipped pool is read-only and a guaranteed status move uses its complete description',t=>{
  const p=setup(t);
  const update=p.draw(Skills,{...p.ui,initialSlot:1});
  const action=()=>by('awaken-confirm','true');
  assert.ok(action().disabled);
  expectRender(one('#root'), '5558459b1bce537c45177f51a4927cf0cc1eb1eb58c81094b037619c502cd3e0', 'equipped-pool');
  hover(by('awaken-slot',2));assert.match(one('.v2-pt-skill-detail-head').textContent,/必中/);
  trigger(by('awaken-slot',2),'mouseout');
  assert.equal(by('awaken-slot',0).textContent.includes('2/'),true);
  pool('shandian_hudun');
  assert.equal(one('.v2-pt-skill-detail-desc').textContent,SKILLS.shandian_hudun.description);
  assert.match(copy(),/威力 —/);
  slot(2);choose('卸下招式');
  update({sprite:{...p.sprite,skillIds:['zhuanao','huomiao','shandian_hudun'],skillPps:{}}});
  choose('确认卸下');
  assert.deepEqual(p.calls('apply'),[[['zhuanao','huomiao'],{}]]);
  slot(0);choose('卸下招式');
  update({sprite:{...p.sprite,skillIds:['zhuanao']}});
  choose('确认卸下');assert.match(p.notices().at(-1),/至少需要保留/);
  assert.equal(p.calls('apply').length,1);
});

test('a move removed before confirmation cannot consume a different slot',t=>{
  const p=setup(t);
  p.draw(Skills,p.ui);
  slot(3);choose('卸下招式');
  p.sprite.skillIds.pop();
  choose('确认卸下');
  assert.equal(p.calls('apply').length,0);
  assert.equal(all('.v2-pt-confirm-backdrop').length,0);
});

test('a species record with no learnset presents a safe empty pool until a move becomes available',async t=>{
  const p=setup(t,[]);
  const data=getSpecies(p.sprite.speciesId);
  const old=data.learnset;
  try {
    data.learnset=[];
    const update=p.draw(Skills,p.ui);
    // Universal shouxialiuqing is always available in the pool even with empty learnset
    assert.equal(all('.v2-pt-skill-detail-head').length,1);
    update({sprite:{...p.sprite,skillIds:['shandian_hudun']}});
    slot(0);
    assert.ok(one('.v2-pt-skill-detail-head').textContent.includes(SKILLS.shandian_hudun.name));
  } finally { data.learnset=old; }
});

test('a controller refuses empty or already-equipped skills even when the control is invoked directly', async t=>{
  const renderer=await import('react-test-renderer');
  const p=setup(t);
  const data=getSpecies(p.sprite.speciesId);const old=data.learnset;
  try{
    data.learnset=[];
    for(const assigned of [['zhuanao','shouxialiuqing']]){
      const sprite={...p.sprite,learnedSkillIds:assigned,skillIds:assigned};
      let instance;
      act(()=>{instance=renderer.create(createElement(Skills,{...p.ui,sprite}));});
      const apply=instance.root.findAllByType(ActionPlateButton).find(b=>b.props.label==='替换选中招式');
      assert.ok(apply.props.disabled);
      act(()=>apply.props.onClick());
      act(()=>instance.unmount());
    }
  }finally{data.learnset=old;}
  assert.equal(p.calls('apply').length,0);
  assert.equal(p.notices().length,1);
  assert.match(p.notices()[0],/已经在出战招式中/);
});
