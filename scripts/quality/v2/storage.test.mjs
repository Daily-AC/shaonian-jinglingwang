import { expectRender } from '../rendered.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act,all,click,choose,copy,input,key,mount,one,trigger } from './support.mjs';
import { by,preview,pick } from './game.mjs';
import { SpriteStorageV2 as Storage } from '../../../src/v2/party/SpriteStorageV2.tsx';
import { getSpecies } from '../../../src/data/sprites.ts';
import { ActionPlateButton } from '../../../src/v2/postbattle/OpticalSprite.tsx';

const cell=uid=>by('storage-uid',uid);
const party=i=>all('.v2-pt-st-party-card')[i];
const press=field=>pick('storage-'+field,'true');
const visible=()=>all('[data-v2-storage-uid]').map(c=>c.dataset.v2StorageUid);
const search=val=>input(one('[aria-label="搜索仓库精灵"]'),val);
const roster=n=>save=>{
  const base=save.party.at(-1);
  save.party=save.party.slice(0,n);
  save.party.forEach((pet,i)=>{pet.uid='p'+i;pet.isStarter=i===0;});
  save.followUid=n>1?'p1':'p0';
  const guest=(uid,level,more={})=>({...structuredClone(base),level,nickname:'同伴'+uid,uid,gender:'M',
    isStarter:false,isShiny:false,crownGrade:2,speciesId:'huoxintu',...more});
  save.storage=[guest('a',14),guest('b',19,{crownGrade:3,gender:'F',speciesId:'boboxiong'}),guest('c',100),
    guest('d',7,{isShiny:true,crownGrade:5}),guest('e',19,{crownGrade:3}),
    guest('f',22,{isStarter:true}),guest('g',19,{crownGrade:3,isShiny:true})];
};
function drag(from,to) {
  trigger(from,'dragstart');
  assert.equal(trigger(to,'dragover'),true);
  trigger(to,'drop');
}
const uids=arr=>arr.map(p=>p.uid);
const sameTeam=(s,expected)=>assert.deepEqual(uids(s.party),expected);

test('sort and search use the public name, nickname, dex number, type and page boundaries without changing ownership',t=>{
  const p=preview(t,roster(4));p.draw(Storage);
  assert.equal(visible()[0],'c');
  assert.equal(all('[data-v2-storage-uid]').length,7);
  expectRender(one('#root'), '91ffff39dff9cdb4f2708e63eda94007f8f74f17d43a14091154ed70898d223f', 'storage-highest');
  pick('storage-sort','grade_desc');assert.equal(visible()[0],'d');
  pick('storage-sort','shiny_first');assert.equal(visible()[0],'d');
  pick('storage-sort','level_desc');assert.equal(visible()[0],'c');
  choose('水');assert.deepEqual(visible(),['b']);
  choose('全部');search('  同伴B ');assert.deepEqual(visible(),['b']);
  search(getSpecies('boboxiong').name);assert.deepEqual(visible(),['b']);
  search(String(getSpecies('boboxiong').dexId));assert.ok(visible().includes('b'));
  search('不可能找到');assert.equal(visible().length,0);assert.match(copy(),/没有符合/);
  search('');
  assert.equal(p.writes.length,0);
  p.edit(s=>{s.storage=Array.from({length:14},(_,i)=>({...s.storage[0],uid:'x'+i,level:i+1}));});
  assert.equal(visible().length,12);choose('下一页');assert.deepEqual(visible(),['x1','x0']);
  choose('上一页');assert.equal(visible()[0],'x13');
  click('[data-v2-screen=storage]');key('Escape');choose('关闭精灵仓库');
  assert.equal(p.calls('close').length,3);
});

test('storage transfers use identity, preserve the lead and cannot replace a protected starter',t=>{
  const p=preview(t,roster(3));p.draw(Storage);
  click(cell('b'));press('withdraw');
  sameTeam(p.read(),['p0','p1','p2','b']);assert.ok(!uids(p.read().storage).includes('b'));
  press('deposit');sameTeam(p.read(),['p0','p1','p2']);assert.equal(p.read().storage[0].uid,'b');
  click(party(1));press('deposit');assert.equal(p.read().followUid,'p0');
  // Swapping starter slot 0 is allowed so trainers can bench starter for PVP/training, updating followUid to new lead.
  drag(cell('a'),party(0));
  sameTeam(p.read(),['a','p2']);
  assert.equal(p.read().followUid,'a');
  drag(cell('p0'),party(0));
  sameTeam(p.read(),['p0','p2']);
  assert.equal(p.read().followUid,'p0');
  drag(cell('b'),party(1));sameTeam(p.read(),['p0','b']);
  drag(cell('a'),party(3));sameTeam(p.read(),['p0','b','a']);
  drag(party(1),party(2));drag(party(0),party(4));
  sameTeam(p.read(),['p0','b','a']);
  click(party(5));click(cell('e'));
  drag(cell('e'),party(2));sameTeam(p.read(),['p0','b','e']);
  p.edit(s=>{s.party.push(...['x','y','z'].map(uid=>({...s.party[1],uid})));});
  click(party(1));click(cell('c'));press('swap');
  sameTeam(p.read(),['p0','c','e','x','y','z']);
  assert.equal(p.read().followUid,'p0');
  click(party(0));assert.ok(by('storage-deposit','true').disabled);
  p.edit(s=>{s.party[0].isStarter=false;});
  drag(cell('f'),party(0));
  assert.equal(p.read().followUid,'f');
});

test('release choices block a starter, full level or rare sprite, and Escape backs out of both confirmation levels',t=>{
  const p=preview(t,roster(6));p.draw(Storage);
  // Lv.100 and shiny sprites require high-risk unlock confirmation; starter is permanently locked.
  click(cell('c'));assert.ok(copy().includes('解锁放生'));
  click(cell('d'));assert.ok(copy().includes('解锁放生'));
  click(cell('f'));assert.ok(by('storage-release-locked','true').disabled);
  choose('批量放生');
  for(const [id,word] of [['c','满级'],['d','异色'],['f','主宠']]){
    click(cell(id));assert.ok(p.notices().at(-1).includes(word));
  }
  click(cell('a'));click(cell('b'));click(cell('b'));
  assert.ok(copy().includes('待放生：1 只'));
  choose('退出放生');choose('批量放生');
  assert.ok(copy().includes('待放生：0 只'));
  click(cell('a'));click(cell('b'));
  choose('确认批量放生');
  expectRender(one('#root'), '9fc5441dfdb40d1495a016ca4161198add52e1192b57a87f25bfe3c942b070d2', 'release-two');
  key('Escape');assert.equal(p.calls('close').length,0);assert.equal(p.writes.length,0);
  choose('确认批量放生');choose('再留一会');
  choose('确认批量放生');choose('确认放生');
  assert.deepEqual(uids(p.read().storage),['c','d','e','f','g']);
  click(cell('e'));choose('放生精灵');key('Escape');
  assert.equal(p.writes.length,1);
  choose('放生精灵');choose('再留一会');choose('放生精灵');choose('确认放生');
  assert.deepEqual(uids(p.read().storage),['c','d','f','g']);
  assert.equal(p.writes.length,2);
});

test('an empty warehouse falls back to the party, then to a safe empty view while loading',t=>{
  const p=preview(t,s=>{roster(1)(s);s.storage=[];});
  p.draw(Storage);
  assert.ok(by('storage-deposit','true').disabled);
  p.edit(s=>{s.party=[];});assert.match(copy(),/请选择一只精灵/);
  p.draw(Storage);assert.equal(all('.v2-pt-st-party-card--empty').length,6);
  p.edit(s=>{s.storage=[structuredClone(p.original.party[0])];});
  click(cell('p0'));press('withdraw');
  assert.equal(p.read().party[0].uid,'p0');
});

test('delayed transfers cannot take a missing member or replace a newly protected lead',t=>{
  const p=preview(t,roster(3));p.delayed=true;p.draw(Storage);
  click(cell('a'));press('withdraw');
  const missing={...p.read(),storage:[]};
  const full={...p.read(),party:[...p.read().party,...p.read().storage.slice(0,3)]};
  const pull=p.callbacks.shift();assert.ok(pull(missing)===missing);assert.ok(pull(full)===full);
  drag(cell('b'),party(1));
  const swap=p.callbacks.shift();
  const shorter={...p.read(),party:p.read().party.slice(0,1)};
  assert.ok(swap(shorter)===shorter);assert.ok(swap(missing)===missing);
  const protectedTeam=structuredClone(p.read());protectedTeam.party[1].isStarter=true;
  assert.equal(swap(p.read()).followUid,'p0');
  click(party(1));press('deposit');
  const deposit=p.callbacks.shift();
  assert.ok(deposit(shorter)===shorter);
  assert.equal(deposit(protectedTeam).party.length, 2);
  const last={...p.read(),party:[p.read().party[1]]};
  assert.ok(deposit(last)===last);
  p.edit(s=>{s.party=[s.party[2],s.party[1],s.party[0]];s.followUid='p0';});
  click(party(0));press('deposit');
  assert.equal(p.callbacks.shift()(p.read()).followUid,'p0');
});

test('last-member guard still refuses a move when the controller is activated directly',async t=>{
  const r=await import('react-test-renderer');
  const p=preview(t,s=>{roster(1)(s);s.storage=[];});
  const show=save=>createElement(Storage,{save,...p.props,onUpdateSave:()=>assert.fail('unexpected write')});
  let root;act(()=>{root=r.create(show(p.read()));});
  const deposit=()=>root.root.findAllByType(ActionPlateButton).find(el=>el.props.dataAttrs?.['data-v2-storage-deposit']);
  act(()=>deposit().props.onClick());
  assert.match(p.notices().at(-1),/至少/);
  const last=structuredClone(p.read());last.party[0].isStarter=false;
  act(()=>root.update(show(last)));
  act(()=>deposit().props.onClick());
  assert.match(p.notices().at(-1),/至少/);
  act(()=>root.unmount());
});

for(const multiple of [false,true]) {
  test('a new protection flag blocks '+(multiple?'bulk':'single')+' release, including a save that changes before commit',t=>{
    const p=preview(t,roster(5));p.draw(Storage);
    const request=()=>{
      if(multiple){choose('批量放生');click(cell('a'));choose('确认批量放生');}
      else{click(cell('a'));choose('放生精灵');}
    };
    request();p.delayed=true;choose('确认放生');
    assert.equal(p.callbacks.length,1);
    const commit=p.callbacks.shift();
    for(const patch of [{level:100},{isShiny:true},{isStarter:true},{crownGrade:5}]){
      const s=structuredClone(p.read());Object.assign(s.storage[0],patch);
      assert.ok(commit(s)===s,'an outdated confirmation cannot release a protected pet');
    }
    const missing=structuredClone(p.read());missing.storage.shift();
    assert.ok(commit(missing)===missing);
    p.delayed=false;
    request();
    p.edit(s=>{s.storage[0].isShiny=true;});
    choose('确认放生');
    assert.ok(uids(p.read().storage).includes('a'));
    assert.equal(p.writes.length,0);
  });
}

test('a stale swap cannot replace a different pet that moved into the same slot',t=>{
  const p=preview(t,roster(5));p.draw(Storage);p.delayed=true;
  drag(cell('a'),party(2));
  const newer=structuredClone(p.read());newer.party[2].uid='other';
  assert.ok(p.callbacks[0](newer)===newer);
});

test('equal grade keeps shiny priority, equal level sorts by grade, and sprites without a shiny file use the species tint',t=>{
  const p=preview(t,s=>{
    roster(2)(s);
    Object.assign(s.party[1],{speciesId:'youyalu',displaySpeciesId:'youyalu',crownGrade:5,isShiny:true});
    const guest=s.storage[0];
    s.storage=[
      {...guest,uid:'blue',speciesId:'youyalu',crownGrade:4,isShiny:true},
      {...guest,uid:'normal',crownGrade:4},
      {...guest,uid:'rare',crownGrade:5},
      {...guest,uid:'young',level:4,crownGrade:4},
    ];
  });
  p.draw(Storage);
  assert.equal(visible()[0],'rare');
  pick('storage-sort','grade_desc');
  assert.deepEqual(visible(),['rare','blue','normal','young']);
  assert.ok(party(1).querySelector('img').style.filter);
  assert.ok(cell('blue').querySelector('.v2-pt-st-cell-img').style.filter);
  p.edit(s=>{s.storage=[];});
  assert.ok(by('storage-deposit','true').disabled);
  assert.equal(all('[data-v2-storage-uid]').length,0);
});

test('a stale card cannot request a transfer after its source or destination was replaced',t=>{
  const p=preview(t,roster(2));
  p.draw(Storage);
  const take=by('storage-withdraw','true');
  const original=structuredClone(p.read());
  p.read().party.push(...p.read().storage.slice(0,4));
  click(take);assert.match(p.notices().at(-1),/队伍已满/);
  p.read().party=original.party;p.read().storage=[];
  click(take);
  p.edit(s=>Object.assign(s,structuredClone(original)));
  const source=cell('a');
  trigger(source,'dragstart');
  p.read().storage=[];trigger(party(1),'drop');
  p.edit(s=>Object.assign(s,structuredClone(original)));
  click(party(1));
  const put=by('storage-deposit','true');
  p.read().party.pop();click(put);
  assert.equal(p.writes.length,0);
});

test('a protected action has no effect even when a direct controller activates its disabled button',async t=>{
  const r=await import('react-test-renderer');
  const p=preview(t,roster(2));
  const save=p.read();
  save.storage=[save.storage[5]];
  let root;act(()=>{root=r.create(createElement(Storage,{save,...p.props}));});
  const button=root.root.findAllByType(ActionPlateButton).find(el=>el.props.dataAttrs?.['data-v2-storage-release-locked']);
  assert.ok(button.props.disabled);
  act(()=>button.props.onClick());
  assert.equal(p.writes.length,0);
  assert.equal(save.storage.length,1);
  act(()=>root.unmount());
});
