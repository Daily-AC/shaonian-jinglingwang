import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, one, label, mount, click, input, clock } from '../dom.mjs';
import { Duet } from '../../../src/features/lantern/Duet.tsx';
import { selectSlotForEffects, clearSlotEffects } from '../../../src/engine/slotEffects.ts';
import { audio } from '../../../src/engine/audio.ts';

const first={speciesId:'huoxintu',isShiny:false};
const partner={speciesId:'youyalu',isShiny:false};
const pair=[first,partner];
const empty={
  code:'671235',gameId:'game-1',seed:0,side:0,phase:'waiting',members:[first,null],
  moves:[],pending:[null,null],rematchReady:[false,false],
};
const playing={...empty,phase:'playing',members:pair};
const won={...playing,phase:'won',moves:[[1,0],[2,1],[0,2]]};
const lost={...playing,phase:'lost',moves:Array(5).fill([0,0])};
const perform=fn=>act(async()=>{fn();});
const tap=name=>perform(()=>label(name).click());
const message=()=>one('.lf-duet p').textContent;
async function setup(t,room=null){
  const signals=[],moves=[],doors=[],selected=[],batches=[],copies=[],pending=[];
  const tick=clock(t);
  await selectSlotForEffects(1,Promise.resolve({slotIndex:1,version:46}));
  const state={room,fail:false,photoResult:{result:{hung:true}},refuseCopy:false};
  t.mock.method(audio,'playSfx',cue=>signals.push(cue));
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    async writeText(text){if(state.refuseCopy)throw Error('denied');copies.push(text);},
  }});
  t.after(()=>{clearSlotEffects();delete navigator.clipboard;});
  t.mock.method(globalThis,'fetch',async (path,init)=>{
    const body=JSON.parse(init.body);
    if(path==='/api/actions/festival/photo'){
      batches.push(body);
      return Response.json({ result:{hung:true} });
    }
    assert.equal(path,'/api/lantern/room');
    moves.push(body);
    if(state.fail)return Response.json({error:'BAD_ROOM',message:'请核对房号'},{status:400});
    if(body.action==='leave')state.room=null;
    return Response.json({ok:true,room:state.room});
  });
  const bridge={run:async action=>{await action({slotIndex:1,expectedVersion:46});return state.photoResult;}};
  const update=mount(Duet,{
    slotIndex:1,version:46,street:1,bridge,onPhotoPending:value=>pending.push(value),onSessionError:()=>assert.fail('unexpected expired session'),
    uid:'traveler',companion:first,sound:n=>signals.push(n),selectPet:()=>selected.push('pick'),back:()=>doors.push('back'),
  });
  await perform(()=>{});
  const poll=async room=>{state.room=room;await perform(()=>window.dispatchEvent(new Event('online')));};
  return {state,update,tick,batches,pending,doors,selected,signals,moves,copies,poll,bridge};
}

test('room creation shows the code only after confirmation, supports manual copying, and leaves once',async t=>{
  const q=await setup(t);
  assert.equal(one('h2').textContent,'两个人，一起守灯');
  assert.ok(one('.lf-visitor .lf-cloud'));
  assert.equal(one('.lf-player img').alt,'火芯兔');
  click(label('换搭档'));assert.deepEqual(q.selected,['pick']);
  click(label('回街口'));assert.deepEqual(q.doors,['back']);
  q.state.room=empty;
  await tap('开房间');
  assert.equal(q.moves.at(-1).action,'create');
  assert.equal(q.moves.at(-1).uid,'traveler');
  assert.equal(one('[data-room-code]').textContent,empty.code);
  assert.equal(one('h2').textContent,'把房号告诉搭档');
  assert.match(message(),/十分钟/);
  assert.equal(one('.lf-player b').textContent,'你 · 火芯兔');
  q.state.refuseCopy=true;
  await tap('复制房号');
  assert.ok(label('记下这六位数字吧'));
  q.state.refuseCopy=false;
  await tap('记下这六位数字吧');
  assert.deepEqual(q.copies,[empty.code]);
  assert.ok(label('房号已复制'));
  await tap('离开房间');
  assert.deepEqual(q.doors,['back','back']);
  assert.deepEqual(q.moves.at(-1),{slotIndex:1,action:'leave',gameId:empty.gameId});
});

test('join validates six digits and never lets a stale or duplicate form submission through',async t=>{
  const q=await setup(t);
  const field=one('input[aria-label=六位房号]');
  assert.equal(field.value,'');
  assert.equal(all('.lf-duet h2').length,1);
  assert.equal(field.maxLength,6);assert.equal(field.inputMode,'numeric');
  assert.equal(field.autocomplete,'off');assert.equal(field.placeholder,'输入六位房号');
  assert.equal(label('加入').disabled,true);
  input(field,'a1 2!3');assert.equal(field.value,'123');
  const submit=()=>{const event=new Event('submit',{bubbles:true,cancelable:true});one('form').dispatchEvent(event);assert.ok(event.defaultPrevented);};
  await perform(submit);
  assert.equal(q.moves.length,1);
  input(field,'a98-z7605xx4');assert.equal(field.value,'987605');
  assert.equal(label('加入').disabled,false);
  q.state.fail=true;await tap('加入');
  assert.equal(one('[role=alert]').textContent,'请核对房号');
  q.state.fail=false;
  q.state.room={...playing,side:1,pending:[2,null]};
  await perform(()=>{submit();submit();});
  assert.equal(q.moves.length,3);
  const {requestId,...cmd}=q.moves.at(-1);
  assert.match(requestId,/^[a-f0-9]{24}$/);
  assert.deepEqual(cmd,{slotIndex:1,action:'join',code:'987605',uid:'traveler'});
  assert.equal(one('.lf-player b').textContent,'你 · 幼芽鹿');
  assert.equal(one('.lf-visitor b').textContent,'同伴 · 火芯兔');
  assert.equal(one('.lf-lamp[data-theirs=true]').dataset.lamp,'2');
  q.state.room={...q.state.room,pending:[null,0]};
  await perform(()=>one('[data-lamp="0"]').click());
  assert.deepEqual(q.signals,[0]);
  assert.deepEqual(q.moves.at(-1),{slotIndex:1,action:'choose',gameId:playing.gameId,turn:0,lamp:0});
  assert.equal(one('.lf-lamp[data-mine=true]').dataset.lamp,'0');
  assert.equal(all('.lf-lamp:enabled').length,0);
  await tap('离开房间');
  assert.deepEqual(q.doors,['back']);
});

test('victory, defeat and rematches are distinct for both seats and a departed partner cannot be rematched',async t=>{
  const q=await setup(t,won);
  assert.equal(one('h2').textContent,'整条街都亮啦！');
  assert.equal(one('[data-duet-result]').dataset.duetResult,'won');
  assert.equal(all('.lf-earned').length,3);
  assert.deepEqual(q.signals,['victoryFanfare']);
  assert.equal(message(),'挂好最后一盏灯，和搭档一起留个影吧。');
  assert.ok(label('拍张合照'));
  await q.poll({...won,rematchReady:[false,true]});
  assert.equal(message(),'搭档想再来一局！');
  assert.deepEqual(q.signals,['victoryFanfare']);
  q.state.room={...won,rematchReady:[true,true]};
  await tap('再来一局');
  assert.deepEqual(q.moves.at(-1),{slotIndex:1,gameId:won.gameId,action:'rematch'});
  assert.equal(label('已准备').disabled,true);assert.equal(message(),'等搭档也准备好，就能再守一轮。');
  await q.poll({...lost,side:1});
  assert.equal(one('h2').textContent,'风又吹来了');
  assert.equal(message(),'分开点，照顾好起风的那一盏。');
  assert.equal(all('[data-hang-photo],.lf-stars').length,0);
  assert.equal(all('button').some(b=>b.textContent==='拍张合照'),false);
  await q.poll({...lost,side:1,rematchReady:[true,false]});
  assert.equal(message(),'搭档想再来一局！');
  await q.poll({...lost,side:1,rematchReady:[false,true]});
  assert.ok(label('已准备'));
  await q.poll({...won,peerLeft:true});
  assert.equal(message(),'搭档已经先回去了。');
  assert.equal(all('button').some(b=>b.textContent==='再来一局'),false);
  assert.equal(q.signals.filter(e=>e==='victoryFanfare').length,2);
  await q.poll({...playing,phase:'left'});
  assert.equal(one('h2').textContent,'搭档已经离开');
  await tap('回街口');assert.deepEqual(q.doors,['back']);
});

test('only an exact portrait match marks a picture as already hung and an in-flight request is exclusive',async t=>{
  const q=await setup(t,won);
  assert.ok(label('挂到小屋'));
  const previous={street:1,pair};
  q.update({photo:previous});
  assert.ok(label('已挂在小屋').disabled);
  const other=[{...previous,street:0},...[{speciesId:'bobo'},{displaySpeciesId:'huoxintu'},{isShiny:true}].map(change=>({
    street:1,pair:[first,{...partner,...change}],
  }))];
  for(const photo of other){
    q.update({photo});
    assert.ok(!label('替换小屋合照').disabled);
  }
  let settle;
  q.state.photoResult=new Promise(r=>{settle=r;});
  const pin=label('替换小屋合照');
  await perform(()=>{pin.click();pin.click();});
  assert.equal(label('正在挂好…').disabled,true);
  assert.deepEqual(q.pending,[true]);
  assert.equal(label('再来一局').disabled,true);
  assert.equal(label('离开房间').disabled,true);
  await perform(()=>settle({result:{hung:true}}));
  assert.deepEqual(q.batches,[{slotIndex:1,expectedVersion:46,action:'hang',street:1,gameId:won.gameId}]);
  assert.deepEqual(q.signals,['victoryFanfare','badge']);
  assert.deepEqual(q.pending,[true,false]);
  q.state.photoResult=null;
  await tap('替换小屋合照');assert.equal(q.signals.length,2);
  q.state.photoResult={result:{hung:false}};
  await tap('替换小屋合照');assert.equal(q.signals.length,2);
  assert.deepEqual(q.pending,[true,false,true,false,true,false]);
  await tap('离开房间');assert.deepEqual(q.doors,['back']);
});

test('an expired room cannot claim that its replacement code has been copied',async t=>{
  const q=await setup(t,empty);
  await tap('复制房号');assert.ok(label('房号已复制'));
  await q.poll(null);
  assert.equal(one('[role=alert]').textContent,'房间已结束，可以重新开一局。');
  q.state.room={...empty,code:'279871',gameId:'game-2'};
  await tap('开房间');
  assert.equal(one('.lf-code').textContent,'279871');
  assert.ok(label('复制房号'));
  await tap('复制房号');assert.deepEqual(q.copies,[empty.code,'279871']);
});

test('the host sees the guest and both submitted lamps without swapping the seats',async t=>{
  const q=await setup(t,{...playing,pending:[1,2]});
  assert.equal(one('.lf-player b').textContent,'你 · 火芯兔');
  assert.equal(one('.lf-visitor b').textContent,'同伴 · 幼芽鹿');
  assert.equal(one('[data-mine=true]').dataset.lamp,'1');
  assert.equal(one('[data-theirs=true]').dataset.lamp,'2');
  assert.equal(all('.lf-lamp:enabled').length,0);
  await q.poll({...won,rematchReady:undefined});
  assert.equal(message(),'挂好最后一盏灯，和搭档一起留个影吧。');
  assert.equal(one('[data-duet-result]').dataset.duetResult,'won');
  assert.equal(label('再来一局').disabled,false);
});

test('if leaving fails the room stays visible and an unrelated later timeout never closes the new screen',async t=>{
  const q=await setup(t,empty);
  q.state.fail=true;
  await tap('离开房间');
  assert.equal(one('.lf-code').textContent,empty.code);
  assert.deepEqual(q.doors,[]);
  assert.equal(one('[role=alert]').textContent,'请核对房号');
  q.state.fail=false;
  await q.poll(null);
  assert.deepEqual(q.doors,[]);
  assert.equal(one('h2').textContent,'两个人，一起守灯');
  await tap('回街口');assert.deepEqual(q.doors,['back']);
});
