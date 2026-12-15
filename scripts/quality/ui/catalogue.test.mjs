import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, click, input, key, label, mount, one } from '../dom.mjs';
import { PokedexModal } from '../../../src/components/PokedexModal.tsx';
import { SkillAwakenV2 } from '../../../src/v2/party/SkillAwakenV2.tsx';
import { audio } from '../../../src/engine/audio.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { ALL_SPECIES, getSpecies } from '../../../src/data/sprites.ts';
import { getSkill } from '../../../src/data/skills.ts';
import { TRAILS } from '../../../src/features/lantern/trail.ts';
import { STREET_NAMES } from '../../../shared/festival.ts';
import { MAPS } from '../../../src/data/world.ts';

function setup(t){
  t.mock.method(audio,'playSfx',()=>{});
  HTMLElement.prototype.scrollIntoView=()=>{};
  window.requestAnimationFrame=cb=>window.setTimeout(()=>cb(16),0);
  window.cancelAnimationFrame=window.clearTimeout.bind(window);
  t.after(()=>{delete HTMLElement.prototype.scrollIntoView;});
}
const props={seenIds:['youyalu','huoxintu'],caughtIds:['huoxintu'],claimedMilestones:[],onClose:()=>{},onClaimMilestone:()=>{}};
const query=()=>one('input[aria-label="搜索精灵名或编号"]');
const copy=()=>one('[aria-label=精灵图鉴]').textContent;
const text=(s)=>{const b=all('button').find(v=>v.textContent.trim().startsWith(s));assert.ok(b,'missing '+s);click(b);};
test('all thirteen guests link their street and exact destination, while ordinary entries retain the original tip',t=>{
  setup(t);
  mount(PokedexModal,props);
  assert.ok(copy().includes(getSpecies('huoxintu').obtainTip));
  assert.equal(copy().includes('后到11 号公路赴约'),false);
  for(const entry of TRAILS){
    const spec=getSpecies(entry.speciesId);
    input(query(),spec.name);
    assert.ok(one('.collection-entry.is-selected').textContent.includes(spec.name));
    assert.ok(copy().includes('庄园召唤阵，或点亮'+STREET_NAMES[entry.street]+'后到'+MAPS[entry.map].name+'赴约。'));
  }
  input(query(),'不存在的伙伴');
  assert.match(copy(),/没有符合条件的精灵/);
  assert.equal(all('.collection-entry').length,0);
  text('查看全部精灵');assert.equal(all('.collection-entry').length,18);
  input(query(),'幼芽鹿');assert.ok(copy().includes(getSpecies('youyalu').obtainTip));
});

test('the reward panel counts held shiny species once, never the number of portraits, and clears unrelated filters',t=>{
  setup(t);
  const claimed=[],exited=[];
  const held=ALL_SPECIES.filter(s=>s.id!=='baibaicao').map(s=>s.id);
  const update=mount(PokedexModal,{...props,ownedShinySpeciesIds:[...held,held[0]],claimedShinyCount:164,
    onClaimShinyBonus:()=>claimed.push(1),onClose:()=>exited.push(1)});
  input(query(),'火爆兔');
  click(one('[title=查看五品收集进度和奖励]'));
  assert.match(copy(),/现有五品 165 \/ 166/);
  const reward=all('button').find(b=>b.textContent.includes('领取 +5,000'));
  assert.ok(reward);click(reward);assert.deepEqual(claimed,[1]);
  click('.collection-missing');
  assert.equal(query().value,'');
  assert.equal(all('.collection-entry').length,1);
  assert.match(one('.collection-entry.is-selected').textContent,/百百草/);
  assert.match(copy(),/风铃街/);
  update({ownedShinySpeciesIds:[...held,'baibaicao'],claimedShinyCount:166});
  click(one('[title=查看五品收集进度和奖励]'));
  assert.ok(one('.collection-complete'));
  assert.equal(all('.collection-missing').length,0);
  click('.ghibli-modal-close');assert.deepEqual(exited,[]);
  text('全岛档案');input(one('input[aria-label=搜索档案名、编号或备注]'),'三国');
  assert.ok(copy().includes('诸葛')||copy().includes('三国'));
  text('属性小助手');assert.equal(all('.collection-entry').length,0);
  text('趣丸图鉴');click('.ghibli-modal-close');assert.deepEqual(exited,[1]);
});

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
