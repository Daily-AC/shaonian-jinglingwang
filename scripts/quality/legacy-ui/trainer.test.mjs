import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, input, key, mount, one, unmount } from '../dom.mjs';
import { button, choose, game, text } from '../menus/kit.mjs';
import { StarterSelectScreen } from '../../../src/components/EntryScreens.tsx';

const form = { serverName:'0001 源深镇', quwanId:'样例训练师' };
function start(t, props = {}) {
  const b=game(t);
  const patch=mount(StarterSelectScreen,{...form,onConfirm:b.action('choose'),onBack:()=>b.action('back')(),...props});
  return {b,patch};
}

test('a signed certificate preserves gender and the trimmed nickname when returning to edit', async t=>{
  const {b,patch}=start(t);
  const field=one('#trainer-nickname-input');
  assert.equal(field.maxLength,10);
  assert.equal(field.value,'星火少年');
  assert.match(one('img[alt=男训练师]').src,/hero_boy\.png$/);
  expectRender(one('#root > div'), '708a7da3062079646a301e8c20d937b75a4149e5db784b10a5a645805fb58975', 'default trainer registration form');
  await choose('返回选服');
  await choose('女训练师');
  assert.match(one('img[alt=女训练师]').src,/hero_girl\.png$/);
  assert.ok(button('女训练师').classList.contains('flash-btn-primary'));
  input(field,'  云朵  ');
  key('ArrowUp',{},field);
  assert.ok(!button('签字出发！').disabled);
  key('Enter',{},field);
  assert.equal(field.value,'云朵');
  assert.ok(button('签字出发！').disabled);
  expectRender(one('#root > div'), 'ba8d1ebc586d93fb4e4b5f6cafa52143bd777f4ebeb1d023c778233d963bc4f0', 'signed form awaiting stamp');
  key('Enter',{},field);
  assert.equal(b.effects.filter(x=>x==='badge').length,1);
  b.advance(439);
  assert.ok(field.isConnected);
  b.advance(1);
  assert.match(text(),/云朵 · 女训练师/);
  expectRender(one('.f13w-starter-root'), 'cff0de24b1891661b2454bbc3daf6b8fd901932383d6a329f3a8621ce080614f', 'first partner selection');
  assert.equal(one('.f13w-pedestal-btn.is-selected').textContent,'火系火芯兔');
  assert.match(text(),/火芯兔›火尾兔›火爆兔/);
  await choose('修改登记表');
  assert.equal(one('input').value,'云朵');
  await choose('男训练师');
  await choose('签字出发！');
  b.advance(440);
  assert.match(text(),/云朵 · 男训练师/);
  await choose('就决定是你了！');
  assert.deepEqual(b.events,[['back'],['choose',{name:'云朵',gender:'M',starterId:'huoxintu'}]]);
  patch({submitting:true});
  assert.ok(button('正在出发...').disabled);
  await choose('正在出发...');
  assert.equal(b.events.length,2);
});

test('random naming avoids repeats, blank input receives a default and leaving cancels the pending stamp', async t=>{
  const {b}=start(t);
  const field=one('#trainer-nickname-input');
  const random=t.mock.method(Math,'random',()=>0);
  await choose('随机取名');
  assert.equal(field.value,'风铃小鹿');
  await choose('随机取名');
  assert.equal(field.value,'星火少年');
  random.mock.mockImplementation(()=>0.9999);
  await choose('随机取名');
  assert.equal(field.value,'甜橙芽芽');
  input(field,'   ');
  await choose('签字出发！');
  assert.equal(field.value,'星火少年');
  unmount();
  b.advance(1000);
  assert.equal(all('.f13w-starter-root').length,0);
  assert.deepEqual(b.events,[]);
});

test('hovering previews a partner without selecting it, and only explicit choices change the growth path', async t=>{
  const {b,patch}=start(t,{initialStep:'starter'});
  const water=button('水系波波熊');
  const art=el=>el.querySelector('.f13w-pedestal-sprite-wrap img');
  assert.equal(art(water).width,156);
  const stars=()=>water.querySelectorAll('svg').length;
  const count=stars();
  act(()=>{ water.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})); });
  assert.equal(stars(),count+2);
  assert.ok(!water.classList.contains('is-selected'));
  act(()=>{ water.dispatchEvent(new MouseEvent('mouseout',{bubbles:true})); });
  assert.equal(stars(),count);
  await choose('水系波波熊');
  assert.equal(art(water).width,174);
  assert.match(text(),/波波熊›波纳熊›烈波王/);
  expectRender(one('.f13w-starter-root'), 'ae1ea96d465a96a7e4f9f369538b2eb42847af03391c3d76e85320ef66f4f438', 'water partner and evolution route');
  await choose('就决定是你了！');
  await choose('草系幼芽鹿');
  assert.match(text(),/幼芽鹿›嫩叶鹿›花冠鹿/);
  expectRender(one('.f13w-starter-root'), 'fb5c2e7f528133905a6e4e1d2ad65e15c31d787b53adc76b4f91cc0e64b56c23', 'grass partner and growth summary');
  await choose('就决定是你了！');
  assert.deepEqual(b.events.map(([,v])=>v.starterId),['boboxiong','youyalu']);
  patch({initialStep:'register'});
  assert.equal(one('#trainer-nickname-input').value, '星火少年');
});

test('switching directly to partner selection with an empty registration still names the trainer', async t=>{
  const {b,patch}=start(t);
  input(one('#trainer-nickname-input'),'  ');
  patch({initialStep:'starter'});
  await choose('就决定是你了！');
  assert.deepEqual(b.events, [['choose',{name:'星火少年',gender:'M',starterId:'huoxintu'}]]);
});

test('the submit callback guards against a repeated activation while the new character is pending',async t=>{
  const {create}=await import('react-test-renderer');
  const {createElement}=await import('react');
  const confirm=t.mock.fn();
  game(t);
  let view;
  act(()=>{ view=create(createElement(StarterSelectScreen,{
    ...form,initialStep:'starter',submitting:true,onConfirm:confirm,onBack(){},
  })); });
  try{
    const go=view.root.findByProps({className:'f13w-starter-cta'});
    assert.ok(go.props.disabled);
    act(()=>{go.props.onClick();});
    assert.equal(confirm.mock.callCount(),0);
  }finally{act(()=>view.unmount());}
});

test('every random name in the catalogue is reachable after a custom name and none repeats on the next roll',async t=>{
  start(t);
  const field=one('#trainer-nickname-input');
  const random=t.mock.method(Math,'random',()=>0);
  const names=[];
  for(let i=0;i<8;++i){
    input(field,'本机测试');
    random.mock.mockImplementation(()=>(i+0.5)/8);
    await choose('随机取名');
    const chosen=field.value;
    assert.ok(chosen.trim().length>0 && chosen.length<=10);
    names.push(chosen);
    await choose('随机取名');
    assert.notEqual(field.value,chosen);
  }
  assert.equal(new Set(names).size,8);
});
