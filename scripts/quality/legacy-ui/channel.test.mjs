import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, input, key, mount, one, unmount } from '../dom.mjs';
import { button, choose, game, text, tick } from '../menus/kit.mjs';
import { ServerSelectScreen } from '../../../src/components/EntryScreens.tsx';

const channels = ['源深镇','扇贝镇','蓝星镇','赛番市','春雷市','幼芽鹿','嫩叶鹿','花冠鹿'];
function open(t, selectedServer, response) {
  const b=game(t);
  b.transport.mock.mockImplementation(async () => response());
  mount(ServerSelectScreen,{selectedServer,onConfirm:b.action('go'),onBack:b.action('back')});
  return b;
}
const current = () => one('.srv-gh-card.is-selected .srv-gh-code').textContent;

test('channel heat shows the live threshold, handles empty channels and labels friends', async t => {
  const counts=[0,1,5,6,15,16,30,31];
  const stats=counts.map((onlineCount,i)=>({
    code:'000'+(i+1),name:channels[i],fullName:'000'+(i+1)+' '+channels[i],
    onlineCount,friendOnlineCount:i===4 ? 2:0,
  }));
  const b=open(t,'上次登录蓝星镇',()=>Response.json({ok:true,totalOnline:104,channels:stats}));
  assert.equal(current(),'0003');
  assert.equal(all('.srv-gh-card').length,8);
  assert.equal(all('.srv-gh-status-dot--quiet').length,8);
  expectRender(one('.srv-gh-stage'), '43b96f0b73f00af5e77e7dc85b4250041f07cc23a9d77470d3b9af53fa5f1b1f', 'eight channels before statistics');
  await tick();
  assert.equal(b.transport.mock.calls[0].arguments[0],'/api/channels/stats');
  assert.equal(b.transport.mock.calls[0].arguments[1].cache,'no-store');
  assert.ok(one('.srv-gh-online-dot').classList.contains('is-active'));
  assert.match(text(),/104/);
  assert.deepEqual(all('.srv-gh-stars').map(x=>x.ariaLabel),
    [4,2,2,3,3,4,4,5].map((n,i)=>n+'星热度，当前'+counts[i]+'人在线'));
  assert.deepEqual(all('.srv-gh-card-meta').map(x=>x.title.split(' · ')[0]),
    ['顺畅','舒适','舒适','热闹','热闹','火爆','火爆','爆满']);
  assert.equal(all('.srv-gh-status-dot--quiet').length,1);
  assert.equal(all('.srv-gh-tag--friend').at(-1).textContent,'好友在线 (2)');
  expectRender(one('.srv-gh-stage'), '2fa5fb29a28692a19a8f9887af924ef19fa710718e16ffba1bc37598e9e075ce', 'live channel loads and friends');
  await click(all('.srv-gh-card')[4]);
  assert.equal(current(),'0005');
  assert.ok(one('.srv-gh-card.is-busy').ariaPressed === 'true');
  assert.deepEqual(b.events,[['go','0005 春雷市']]);
});

test('jump validates the whole code and never submits during composition', async t => {
  const b=open(t,'0004',()=>Promise.reject(Error('offline')));
  await tick();
  assert.equal(current(),'0004');
  const field=one('[aria-label="输入服务器编号"]');
  assert.equal(field.maxLength,4);
  assert.equal(field.inputMode,'numeric');
  await choose('进入服务器');
  assert.deepEqual(b.events,[['go','0004 赛番市']]);
  for (const invalid of ['0','9','2a','a3','1.5']) {
    input(field,invalid);
    assert.equal(field.ariaInvalid,'false');
    await choose('进入服务器');
    assert.equal(field.ariaInvalid,'true');
    assert.match(text(),/没找到该服号.*1~8/);
  }
  assert.equal(b.effects.filter(x=>x==='errorBuzz').length,5);
  expectRender(one('.srv-gh-stage'), 'ec36b118d2e2ab799e3d94c2e7f2b21a38219c20a67b20a743c4373024dbb018', 'invalid channel with original selection');
  assert.equal(b.events.length,1);
  input(field,' 06 ');
  assert.equal(key('Enter',{isComposing:true},field),false);
  assert.equal(key('Escape',{},field),false);
  assert.equal(b.events.length,1);
  assert.equal(key('Enter',{},field),true);
  assert.equal(current(),'0006');
  assert.deepEqual(b.events.at(-1),['go','0006 幼芽鹿']);
  input(field,'0001');
  await choose('进入服务器');
  assert.deepEqual(b.events.at(-1),['go','0001 源深镇']);
  input(field,'');
  assert.equal(key('Escape',{},field),true);
  assert.deepEqual(b.events.at(-1),['back']);
});

test('offline selection and return controls remain available if channel details are absent or retired', async t => {
  const b=open(t,'已合并的旧服',()=>Response.json({ok:true,channels:null,totalOnline:66}));
  await tick();
  assert.equal(current(),'0001');
  assert.ok(!one('.srv-gh-online-dot').classList.contains('is-active'));
  assert.equal(key('Escape',{isComposing:true}),false);
  const previous=new KeyboardEvent('keydown',{key:'Escape',cancelable:true});
  previous.preventDefault();
  act(()=>{ window.dispatchEvent(previous); });
  assert.deepEqual(b.events,[]);
  await choose('快速进入');
  await choose('返回登录');
  assert.equal(key('Escape'),true);
  assert.deepEqual(b.events,[['go','0001 源深镇'],['back'],['back']]);
  unmount();
  assert.equal(key('Escape'),false);
});

test('a delayed online status cannot update a hall that was closed', async t => {
  const response=Promise.withResolvers();
  const b=open(t,'0002',()=>response.promise);
  assert.equal(current(),'0002');
  unmount();
  await act(async()=>{response.resolve(Response.json({ok:true,channels:[],totalOnline:8}));});
  assert.equal(all('.srv-gh-stage').length,0);
  assert.deepEqual(b.events,[]);
});
