import test from 'node:test';
import assert from 'node:assert/strict';
import { act, click, key, label, mount, one } from '../dom.mjs';
import { SkillAwakenV2 } from '../../../src/v2/party/SkillAwakenV2.tsx';
import { audio } from '../../../src/engine/audio.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { getSkill } from '../../../src/data/skills.ts';

function setup(t){
  t.mock.method(audio,'playSfx',()=>{});
  HTMLElement.prototype.scrollIntoView=()=>{};
  window.requestAnimationFrame=cb=>window.setTimeout(()=>cb(16),0);
  window.cancelAnimationFrame=window.clearTimeout.bind(window);
  t.after(()=>{delete HTMLElement.prototype.scrollIntoView;});
}

test('the archived V2 skill panel preserves PP, confirms removals and never drops the last move',t=>{
  setup(t);
  const sprite=createSpriteInstance('huoxintu',22,{rng:()=>0.36});
  const old=['zhuangji','huohua'];
  const apply=[],toasts=[],closed=[];
  const instance={...sprite,skillIds:old,learnedSkillIds:[...old,'zhuanao'],skillPps:{zhuangji:4,huohua:3}};
  const view=mount(SkillAwakenV2,{sprite:instance,onApplySkills:(skills,pp)=>apply.push({skills,pp}),
    onToast:msg=>toasts.push(msg),onClose:()=>closed.push(true)});
  assert.ok(one('[data-v2-screen=skill_awaken]'));
  click('[data-v2-awaken-pool="huohua"]');
  assert.equal(one('[data-v2-awaken-confirm]').disabled,true);
  click('[data-v2-awaken-pool="zhuanao"]');
  click('[data-v2-awaken-slot="1"]');
  click('[data-v2-awaken-confirm]');
  assert.deepEqual(apply.at(-1).skills,['zhuangji','zhuanao']);
  assert.equal(apply.at(-1).pp.zhuanao,getSkill('zhuanao').pp);
  assert.equal(apply.at(-1).pp.zhuangji,4);
  assert.equal(apply.at(-1).pp.huohua,3);
  assert.deepEqual(instance.skillIds,old);
  assert.ok(toasts.at(-1).includes('已装配'));
  click(label('卸下招式'));click(label('暂不卸下'));
  assert.equal(apply.length,1);
  click(label('卸下招式'));key('Escape');
  assert.deepEqual(closed,[]);
  click(label('卸下招式'));click(label('确认卸下'));
  assert.deepEqual(apply.at(-1),{skills:['zhuangji'],pp:instance.skillPps});
  view({sprite:{...instance,skillIds:['zhuangji']}});
  assert.equal(label('卸下招式').disabled,true);
  click(label('空招式槽 3'));click('[data-v2-awaken-pool="huohua"]');click('[data-v2-awaken-confirm]');
  assert.deepEqual(apply.at(-1).skills,old);
  assert.equal(apply.at(-1).pp.huohua,3);
  act(()=>one('[data-v2-awaken-pool="huohua"]').dispatchEvent(new MouseEvent('mouseover',{bubbles:true})));
  assert.ok(one('.v2-pt-skill-detail-head').textContent.includes(getSkill('huohua').name));
  act(()=>one('[data-v2-awaken-pool="huohua"]').dispatchEvent(new MouseEvent('mouseout',{bubbles:true})));
  key('Escape');assert.deepEqual(closed,[true]);
  click('[aria-label=关闭技能替换]');assert.equal(closed.length,2);
  click('[data-v2-screen=skill_awaken]');assert.equal(closed.length,3);
});
