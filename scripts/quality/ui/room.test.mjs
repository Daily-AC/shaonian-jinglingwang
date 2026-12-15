import assert from 'node:assert/strict';
import test from 'node:test';
import { mount, act, unmount, clock } from '../dom.mjs';
import { useLanternRoom } from '../../../src/features/lantern/useLanternRoom.ts';
import { selectSlotForEffects, clearSlotEffects } from '../../../src/engine/slotEffects.ts';
import { bindPageAccount } from '../../../src/engine/pageAccount.ts';

const slot = 1;
const version = 71;
const account = 13;
const ok = room => Response.json({ ok:true,room });
const error = (status,code,retry) => Response.json({error:code,message:'测试提示'},{
  status,headers:retry ? {'retry-after':String(retry)} : {},
});
const waitRoom = {
  phase:'waiting',code:'158732',gameId:'sample-game',side:0,seed:2,moves:[],
  members:[{speciesId:'huoxintu',isShiny:false},null],pending:[null,null],rematchReady:[false,false],
};
const activeRoom={...waitRoom,phase:'playing',members:[waitRoom.members[0],{speciesId:'youyalu',isShiny:false}]};

async function session(t, options={}) {
  const tick=clock(t);
  const calls=[],terminal=[];
  const apply=async state=>{await act(async()=>{state();});};
  const reply=async(value,index=calls.length-1)=>apply(()=>calls[index].resolve(value));
  const step=ms=>apply(()=>t.mock.timers.tick(ms));
  const select=async(i=slot)=>selectSlotForEffects(i,Promise.resolve({slotIndex:i,version}));
  bindPageAccount(account);
  if(!options.skipSelection)await select();
  t.after(()=>{bindPageAccount(null);clearSlotEffects();});
  t.mock.method(globalThis,'fetch',(url,init)=>new Promise((resolve,reject)=>{
    const call={url,init,body:JSON.parse(init.body),resolve,reject};
    calls.push(call);
    if(options.abort) init.signal.addEventListener('abort',()=>reject(Error('Aborted')), {once:true});
  }));
  let current,changes=0;
  const snapshots=[];
  const view=mount(function Fixture(props){
    current=useLanternRoom(props);changes++;
    snapshots.push({ busy: current.busy, room: current.room });
    return null;
  },{slotIndex:slot,version,enabled:true,onSessionError:e=>terminal.push(e),...options});
  const online=()=>apply(()=>window.dispatchEvent(new Event('online')));
  const visible=()=>apply(()=>document.dispatchEvent(new Event('visibilitychange')));
  await apply(()=>{});
  return { snapshots,tick,calls,reply,terminal,step,select,apply,view,online,visible,get state(){return current;},get changes(){return changes;} };
}

test('an invalid version cannot bind to a room, and an autosave never changes the selected owner',async t=>{
  const s=await session(t,{enabled:false});
  assert.deepEqual([s.state.error,s.state.room,s.state.busy],[null,null,false]);
  await s.state.create('none');
  for(const v of [0,-1,1.2,Number.MAX_SAFE_INTEGER+1,undefined,null]){
    s.view({version:v,enabled:true});
    assert.equal(s.state.error,'训练师进度还没准备好，稍后再试吧。');
    assert.equal(s.calls.length,0);
  }
  s.view({version});
  assert.equal(s.calls.length,1);
  assert.ok(s.state.busy);
  const first=s.calls[0];
  assert.equal(first.url,'/api/lantern/room');
  assert.deepEqual(first.body,{slotIndex:slot,action:'sync'});
  assert.equal(first.init.method,'POST');
  assert.equal(first.init.headers['X-Slot-Version'],String(version));
  assert.equal(first.init.headers['X-Page-Account'],String(account));
  s.view({version:72});
  assert.equal(first.init.signal.aborted,false);
  assert.equal(s.calls.length,1);
  await s.reply(ok(waitRoom));
  assert.deepEqual(s.state.room,waitRoom);
  assert.equal(s.state.busy,false);
  const prev=s.state;
  await s.select(0);s.view({slotIndex:0,version:1});
  assert.equal(s.state.room,null);
  assert.equal(s.calls.at(-1).body.slotIndex,0);
  assert.equal(s.calls.length,2);
  await s.reply(ok(null));
  s.view({enabled:false});
  await prev.create('discard');
  assert.equal(s.calls.length,2);
});

test('changing or clearing a selection rejects delayed replies and detaches online listeners',async t=>{
  const s=await session(t);
  const old=s.state;
  unmount();
  assert.equal(s.calls[0].init.signal.aborted,true);
  await s.reply(ok(activeRoom));await s.online();await s.visible();
  assert.equal(s.calls.length,1);
  await old.join('158732','ghost');
  assert.equal(s.calls.length,1);
  const disabled=await s.state.leave();
  assert.equal(disabled,undefined);
});

test('without a selected role the client gives a recoverable message without issuing a request',async t=>{
  const s=await session(t,{skipSelection:true});
  assert.equal(s.state.error,'灯光闪了一下，稍后再试吧。');
  assert.equal(s.state.busy,false);
  await s.step(12500);assert.equal(s.calls.length,0);
  await s.select();await s.online();
  assert.equal(s.calls.length,1);
  await s.reply(ok(null));assert.equal(s.state.error,null);
});

test('actions preempt reads, late failures cannot interrupt a pending move, and double submissions serialize',async t=>{
  const s=await session(t,{abort:true});
  await s.online();await s.visible();
  assert.equal(s.calls.length,1);
  await s.apply(()=>{void s.state.create('starter');});
  const first=s.calls[1];assert.ok(s.calls[0].init.signal.aborted);
  assert.equal(first.body.action,'create');
  assert.equal(first.body.uid,'starter');
  assert.match(first.body.requestId,/^[a-f0-9]{24}$/);
  assert.equal(s.state.error,null);assert.ok(s.state.busy);
  await s.online();await s.apply(()=>{void s.state.join('123456','other');});
  assert.equal(s.calls.length,2);
  await s.reply(ok(activeRoom));
  await s.step(999);assert.equal(s.calls.length,2);
  await s.step(1);assert.equal(s.calls.length,3);assert.equal(s.state.busy,false);
  await s.apply(()=>{void s.state.choose(2);});
  assert.equal(s.calls[2].init.signal.aborted,true);
  assert.deepEqual(s.calls[3].body,{action:'choose',slotIndex:1,gameId:activeRoom.gameId,lamp:2,turn:0});
  await s.reply(ok({...activeRoom,pending:[2,null]}));
  await s.state.choose(0);await s.state.rematch();
  assert.equal(s.calls.length,4);
  await s.apply(()=>{void s.state.leave();});
  assert.deepEqual(s.calls.at(-1).body,{action:'leave',gameId:activeRoom.gameId,slotIndex:1});
  await s.reply(ok(null));assert.equal(s.state.error,null);
  await s.state.leave();await s.state.choose(1);await s.state.rematch();
  assert.equal(s.calls.length,5);
  await s.apply(()=>{void s.state.join('  123890  ','pet');});
  const {requestId,...body}=s.calls[5].body;
  assert.match(requestId,/^[a-f0-9]{24}$/);assert.notEqual(requestId,first.body.requestId);
  assert.deepEqual(body,{action:'join',code:'123890',uid:'pet',slotIndex:1});
  await s.reply(ok(activeRoom));
});

test('an older successful read cannot displace a newer seat or resolve its busy flag',async t=>{
  const s=await session(t);
  await s.apply(()=>{void s.state.create('mine');});
  await s.reply(ok(waitRoom),0);
  assert.equal(s.state.room,null);
  assert.equal(s.state.busy,true);
  await s.reply(ok(activeRoom),1);
  const count=s.changes;
  await s.step(1000);await s.reply(ok(structuredClone(activeRoom)));
  assert.equal(s.changes,count);
  await s.step(1000);await s.reply(ok(null));
  assert.equal(s.state.error,'房间已结束，可以重新开一局。');
  await s.step(10000);assert.equal(s.calls.length,4);
});

test('hidden tabs stop polling and rejoining restores only the next available vote',async t=>{
  const s=await session(t);
  let hidden=true;
  t.mock.getter(document,'hidden',()=>hidden);
  await s.reply(ok(waitRoom));
  await s.step(1700);await s.online();assert.equal(s.calls.length,1);
  hidden=false;await s.visible();assert.equal(s.calls.length,2);
  const room={...activeRoom,side:1,phase:'won'};
  await s.reply(ok(room));
  await s.apply(()=>{void s.state.rematch();});
  assert.deepEqual(s.calls.at(-1).body,{slotIndex:1,action:'rematch',gameId:room.gameId});
  await s.reply(ok({...room,rematchReady:[false,true]}));
  await s.state.rematch();assert.equal(s.calls.length,3);
  await s.step(1699);assert.equal(s.calls.length,3);
  await s.step(1);assert.equal(s.calls.length,4);
  await s.reply(ok({...room,phase:'lost'}));
  await s.apply(()=>{void s.state.rematch();});
  assert.equal(s.calls.length,5);
  await s.reply(ok({...room,peerLeft:true}));
  await s.state.rematch();await s.step(12000);
  assert.equal(s.calls.length,5);
  await s.online();await s.reply(ok({...room,phase:'left'}));
  await s.step(11000);assert.equal(s.calls.length,6);
});

test('network errors back off from 1.6s, cap at 10s and reset on a successful snapshot',async t=>{
  const s=await session(t);
  const failures=[Response.json({}), Response.json({ok:true}), error(500,'SERVER_ERROR'),error(503,'SERVER_ERROR'),error(409,'LANTERN_CHANGED')];
  for(const [i,delay] of [1600,3200,6400,10000,10000].entries()){
    await s.reply(failures[i]);
    if(i<2)assert.equal(s.state.error,'灯阵暂时没亮，正在重连。');
    assert.equal(s.state.busy,false);
    await s.step(delay-1);assert.equal(s.calls.length,i+1);
    await s.step(1);assert.equal(s.calls.length,i+2);
    assert.equal(s.calls.at(-1).body.action,'sync');
  }
  await s.reply(ok(waitRoom));assert.equal(s.state.error,null);
  await s.step(1700);await s.reply(error(409,'ALREADY_SEATED'));
  await s.step(1599);assert.equal(s.calls.length,7);
  await s.step(1);assert.equal(s.calls.length,8);
  await s.reply(ok(waitRoom));assert.equal(s.state.error,null);
});

test('a request times out, and the next poll uses retry-after or a five second default',async t=>{
  const s=await session(t,{abort:true});
  await s.step(9999);assert.ok(!s.calls[0].init.signal.aborted);
  await s.step(1);assert.ok(s.calls[0].init.signal.aborted);
  await s.step(1600);assert.equal(s.calls.length,2);
  await s.reply(error(429,'RATE_LIMITED',9));
  await s.step(8999);await s.online();assert.equal(s.calls.length,2);
  await s.step(1);assert.equal(s.calls.length,3);
  await s.reply(ok(null));
  await s.apply(()=>{void s.state.create('p');});
  await s.reply(error(429,'RATE_LIMITED'));
  await s.step(4999);await s.visible();assert.equal(s.calls.length,4);
  await s.step(1);await s.visible();assert.equal(s.calls.length,5);
  await s.reply(ok(waitRoom));
  assert.equal(s.state.error,null);
});

for(const status of [401,412]) test('terminal status '+status+' locks the selected role and cancels polling',async t=>{
  const s=await session(t);
  const reports=[];s.view({onSessionError:err=>reports.push(err.status)});
  await s.reply(error(status,status===401?'UNAUTHENTICATED':'SLOT_RETIRED'));
  assert.deepEqual(reports,[status]);assert.deepEqual(s.terminal,[]);
  assert.equal(s.state.error,'测试提示');assert.equal(s.state.busy,true);
  await s.step(20000);await s.online();await s.visible();
  await s.state.create('p');
  assert.equal(s.calls.length,1);
});

test('a fresh connection has no retained slot state, and cancellation detaches both listeners and polling',async t=>{
  const offWindow=t.mock.method(window,'removeEventListener');
  const offDocument=t.mock.method(document,'removeEventListener');
  const s=await session(t);
  assert.deepEqual(s.snapshots[0],{busy:false,room:null});
  const requestTimer=window.setTimeout.mock.calls.find(call=>call.arguments[1]===10000);
  await s.reply(ok(waitRoom));
  assert.ok(window.clearTimeout.mock.calls.some(call=>call.arguments[0]===requestTimer.result));
  const poll=window.setTimeout.mock.calls.findLast(call=>call.arguments[1]===1700);
  s.view({enabled:false});
  assert.ok(window.clearTimeout.mock.calls.some(call=>call.arguments[0]===poll.result));
  assert.ok(offWindow.mock.calls.some(call=>call.arguments[0]==='online'));
  assert.ok(offDocument.mock.calls.some(call=>call.arguments[0]==='visibilitychange'));
  await s.apply(()=>poll.arguments[0]());
  assert.equal(s.calls.length,1);
  const mark=s.snapshots.length;
  s.view({enabled:true});
  assert.deepEqual(s.snapshots[mark],{busy:false,room:null});
  await s.reply(ok(null));
});

test('an invalid success flag never opens a room and a permanent request failure stays idle',async t=>{
  const s=await session(t);
  await s.reply(Response.json({ok:false,room:activeRoom}));
  assert.equal(s.state.room,null);
  assert.equal(s.state.error,'灯阵暂时没亮，正在重连。');
  await s.step(1600);await s.reply(Response.json(null));
  assert.equal(s.state.error,'灯阵暂时没亮，正在重连。');
  await s.step(3200);await s.reply(ok(null));
  await s.apply(()=>{void s.state.join('100000','chosen')});
  await s.reply(error(400,'BAD_ROOM'));
  assert.equal(s.state.error,'测试提示');
  await s.step(30000);
  assert.equal(s.calls.length,4);
  assert.equal(s.state.busy,false);
});

test('the request ID is exactly 12 bytes, including bytes below 16, and a late terminal error stays with the old page',async t=>{
  const s=await session(t);
  await s.reply(ok(null));
  t.mock.method(crypto,'getRandomValues',bytes=>{
    for(let i=0;i<bytes.length;i++)bytes[i]=i;
    return bytes;
  });
  await s.apply(()=>{void s.state.create('my-pet');});
  assert.equal(s.calls[1].body.requestId,'000102030405060708090a0b');
  unmount();
  await s.reply(error(412,'SLOT_RETIRED'));
  assert.deepEqual(s.terminal,[]);
});
