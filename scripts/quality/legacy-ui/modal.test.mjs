import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, h, key, mount, one, unmount } from '../dom.mjs';
import { game, button, choose, findButton } from '../menus/kit.mjs';
import { FlashCloseBtn, FlashModal, GhibliFrame, UnifiedModal } from '../../../src/components/FlashChrome.tsx';

function fixture(t) {
  const b = game(t);
  const close = t.mock.fn();
  const frames = new Map();
  let id = 0;
  t.mock.method(window, 'requestAnimationFrame', callback => { frames.set(++id,callback);return id; });
  t.mock.method(window, 'cancelAnimationFrame', token => frames.delete(token));
  const frame = () => {
    assert.equal(frames.size,1);
    const [token,draw] = frames.entries().next().value;
    frames.delete(token);
    act(() => draw(16));
  };
  return { b, close, frames, frame, props:{title:'图鉴',onClose:close,children:'星光'} };
}
function outside() {
  const before = document.createElement('button');
  before.textContent = '打开';
  document.body.append(before);
  before.focus();
  return before;
}

test('old and new material names produce the same four frame styles and safe fallback', () => {
  const patch = mount(GhibliFrame, {children:'任务'});
  assert.equal(one('.ghibli-frame').className,'ghibli-frame ghibli-frame--wood_parchment');
  assert.equal(all('.ghibli-frame-rivet').length,4);
  for (const [material, aliases] of [
    ['wood_parchment',['wood_parchment','parchment','plaid','unknown',null]],
    ['crimson_gold',['crimson','crimson_gold']],
    ['azure_brass',['blue_steel','azure_brass']],
    ['meadow_wood',['wood_spring','meadow_wood']],
  ]) {
    for (const variant of aliases) {
      patch({variant});
      assert.equal(one('.ghibli-frame').className,'ghibli-frame ghibli-frame--' + material);
    }
  }
  patch({parchmentSurface:true, showRivets:false, className:'popup'});
  assert.equal(one('.popup > .ghibli-frame-surface').textContent,'任务');
  assert.equal(all('.ghibli-frame-rivet').length,0);
});

test('visual variants accept both art families and only show the backdrop scrim when supplied', async t => {
  const { b, close, props }=fixture(t);
  const patch=mount(UnifiedModal, {
    ...props, variant:'crimson', modalId:'book', icon:'pokedex', width:810, height:490,
    breakingTitle:true, zoomFromParty:true, headerLeft:'左侧',headerRight:'右侧', footer:'底栏',
    backdropImage:'./assets/maps/map_shanbei.jpg',backdropScrim:'rgba(0,0,0,0.4)',
    className:'book',bodyClassName:'sheet',shellClassName:'viewport',
  });
  const root=one('[role=dialog]'), shell=one('[data-modal=book]');
  assert.equal(root.ariaModal,'true');
  assert.equal(root.ariaLabel,'图鉴');
  assert.ok(shell.classList.contains('sn-modal-zoom-party') && shell.classList.contains('has-breaking-title'));
  assert.equal(shell.style.maxHeight,'620px');
  assert.equal(one('.ghibli-modal-head').textContent,'图鉴左侧右侧');
  assert.equal(one('.ghibli-modal-foot').textContent,'底栏');
  assert.equal(one('.sheet').textContent,'星光');
  assert.equal(one('.ghibli-modal-title img').width,26);
  expectRender(root, '77392f211a69521dda1de0eace8af87bbaa10df268abd6bfeaf2c0bfeada1aba', 'brass portrait dialog with header and recovery actions');
  const bg=one('.flash-modal-backdrop-img');
  assert.equal(bg.draggable,false);
  assert.equal(one('.flash-modal-backdrop-scrim').style.background,'rgba(0, 0, 0, 0.4)');
  act(()=>{ bg.dispatchEvent(new Event('error')); });
  assert.equal(bg.dataset.cdnFallbackApplied,'1');
  await click(shell);
  assert.equal(close.mock.callCount(),0);
  patch({icon:'heart',backdropScrim:undefined});
  assert.equal(one('.ghibli-modal-title svg').getAttribute('width'),'24');
  assert.equal(all('.flash-modal-backdrop-scrim').length,0);
  patch({breakingTitle:false});
  assert.equal(one('.ghibli-modal-title svg').getAttribute('width'),'20');
  patch({icon:'pokedex'});
  assert.equal(one('.ghibli-modal-title img').width,22);
  patch({compact:true, breakingTitle:true});
  assert.equal(all('.ghibli-modal-head').length,0);
  assert.equal(shell.style.maxHeight,'640px');
  assert.ok(!shell.classList.contains('has-breaking-title'));
  await choose('关闭');
  await click(root);
  assert.equal(close.mock.callCount(),2);
  assert.deepEqual(b.effects,['uiOpen','uiClose']);
});

test('Escape stays inside a locked or composing dialog and does not dispatch duplicate close sounds', async t => {
  const { b, close, props }=fixture(t);
  const patch=mount(UnifiedModal,{...props,locked:true});
  assert.ok(button('关闭').disabled);
  assert.equal(button('关闭').title,'处理中，请稍候');
  expectRender(one('[role=dialog]'), '89276b89abf57898819fe17932706e57aa9c2ce4889d76a58800f81c32835717', 'locked modal with no header art');
  assert.equal(key('Escape'),true);
  await choose('关闭');
  await click('.ghibli-backdrop');
  assert.equal(close.mock.callCount(),0);
  patch({locked:false,closeOnEsc:false,closeOnBackdrop:false});
  assert.equal(key('Escape'),true);
  await click('.ghibli-backdrop');
  patch({closeOnEsc:true});
  assert.equal(key('Escape',{isComposing:true}),false);
  assert.equal(key('Enter'),false);
  assert.equal(close.mock.callCount(),0);
  const prior = new KeyboardEvent('keydown',{key:'Escape',cancelable:true,bubbles:true});
  prior.preventDefault();
  act(()=>{window.dispatchEvent(prior);});
  assert.equal(close.mock.callCount(),0);
  const leaked=t.mock.fn();
  window.addEventListener('keydown',leaked);
  t.after(()=>window.removeEventListener('keydown',leaked));
  assert.equal(key('Escape'),true);
  assert.equal(leaked.mock.callCount(),0);
  assert.equal(close.mock.callCount(),1);
  patch({silent:true});
  await choose('关闭');
  assert.equal(close.mock.callCount(),2);
  assert.deepEqual(b.effects,['uiOpen','uiClose']);
  unmount();
  assert.equal(key('Escape'),false);
  assert.equal(leaked.mock.callCount(),1);
});

test('the autofocus target wins unless focus has already entered, and the original launcher is restored', t => {
  const { props, frames, frame }=fixture(t);
  const launcher=outside();
  const options={...props,children:h('button',{'data-autofocus':'true'},'接受')};
  mount(UnifiedModal,options);
  frame();
  assert.equal(document.activeElement.textContent,'接受');
  unmount();
  assert.ok(document.activeElement===launcher);
  mount(UnifiedModal,options);
  button('关闭').focus();
  frame();
  assert.ok(document.activeElement===button('关闭'));
  unmount();
  mount(UnifiedModal,{...options,children:h('button',{'data-autofocus':'true',disabled:true},'等待')});
  frame();
  assert.ok(document.activeElement===one('.ghibli-modal-shell'));
  launcher.remove();
  unmount();
  mount(UnifiedModal,props);
  assert.equal(frames.size,1);
  unmount();
  assert.equal(frames.size,0);
});

test('Tab wraps only through visible controls, including when the focused element leaves the panel', t => {
  const { props, frame }=fixture(t);
  const other=outside();
  mount(UnifiedModal,{...props,hideClose:true,children:h('div',null,
    h('button',null,'首'),h('input'),h('button',{disabled:true},'停用'),h('button',null,'尾'),h('a',{href:'#hidden'},'隐藏'))});
  frame();
  const host=one('.ghibli-modal-shell');
  assert.equal(key('Tab'),true);
  assert.ok(document.activeElement===host);
  const first=button('首'), last=button('尾'), middle=one('input');
  for(const control of [first,middle])Object.defineProperty(control,'offsetParent',{value:host,configurable:true});
  t.mock.method(last,'getClientRects',()=>[{x:3,y:5,width:30,height:26}]);
  first.focus();
  assert.equal(key('Tab'),false);
  assert.equal(key('Tab',{shiftKey:true}),true);
  assert.ok(document.activeElement===last);
  assert.equal(key('Tab',{shiftKey:true}),false);
  assert.equal(key('Tab'),true);
  assert.ok(document.activeElement===first);
  middle.focus();
  assert.equal(key('Tab'),false);
  assert.equal(key('Tab',{shiftKey:true}),false);
  other.focus();
  assert.equal(key('Tab'),true);
  assert.ok(document.activeElement===first);
  other.focus();
  assert.equal(key('Tab',{shiftKey:true}),true);
  assert.ok(document.activeElement===last);
});

test('a detached or inaccessible launcher does not prevent dismissal', t => {
  const { props,frame }=fixture(t);
  const before=outside();
  mount(UnifiedModal,props);
  frame();
  t.mock.method(before,'focus',()=>{ throw Error('page hidden'); });
  assert.doesNotThrow(unmount);
  assert.equal(before.focus.mock.callCount(),1);
});

test('the legacy shell clamps height and restores its close affordance', async t => {
  const { props, close }=fixture(t);
  const update=mount(FlashModal,props);
  assert.equal(one('[tabindex="-1"]').style.maxHeight,'620px');
  assert.equal(button('关闭').title,'关闭 (Esc)');
  update({maxHeight:450,hideClose:true});
  assert.equal(one('[tabindex="-1"]').style.maxHeight,'560px');
  assert.ok(!findButton('关闭'));
  const patch=mount(FlashCloseBtn,{onClick:close});
  assert.equal(button('关闭').className,'flash-close-x');
  patch({label:'退出图鉴',className:'small'});
  assert.equal(button('退出图鉴').title,'退出图鉴');
  assert.ok(button('退出图鉴').classList.contains('small'));
  await choose('退出图鉴');
  assert.equal(close.mock.callCount(),1);
});
test('a hostless locked dialog rejects queued close callbacks and releases its focus listener', async t => {
  const { create } = await import('react-test-renderer');
  const { props, close, frame }=fixture(t);
  const previous=t.mock.getter(document, 'activeElement', () => null);
  let view;
  act(()=>{view=create(h(UnifiedModal,{...props,locked:true}));});
  try {
    frame();
    assert.equal(key('Tab'),false);
    const closeButton=view.root.findByProps({'aria-label':'关闭'});
    assert.equal(closeButton.props.disabled,true);
    act(()=>closeButton.props.onClick());
    assert.equal(close.mock.callCount(),0);
  } finally {
    act(()=>view.unmount());
    previous.mock.restore();
  }
});
