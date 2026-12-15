import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { all, click, h, mount, one } from '../dom.mjs';
import { button, choose, findButton, game } from '../menus/kit.mjs';
import { CollectionPortrait, PortraitButton } from '../../../src/components/CollectionPortrait.tsx';
import {
  J92PokeOrb, J92StageShell, J92Modal, J92Section, J92Button, J92ChoiceGroup, J92Toggle,
} from '../../../src/ui/j92/index.tsx';

test('standard, friend and locked emblems retain distinct caps, contrast and size', () => {
  const update = mount(J92PokeOrb, { className:'server-emblem' });
  for (const [variant, cap, gloss, base, badge, alpha] of [
    [undefined, '#E01E16', '#FF7C6E', '#FAF6EA', '#FFE038', '0.82'],
    ['friend', '#2563EB', '#93C5FD', '#FAF6EA', '#FFE038', '0.82'],
    ['dim', '#7A3D1C', '#B2673A', '#5A2C12', '#C27A34', '0.35'],
  ]) {
    update({ variant });
    const icon = one('svg.server-emblem');
    assert.equal(icon.getAttribute('aria-hidden'), 'true');
    assert.equal(icon.getAttribute('width'), '38');
    assert.equal(icon.getAttribute('height'), '38');
    for (const [selector, expected] of [['path',cap],['ellipse',gloss],['circle',base],['polygon',badge]]) {
      assert.equal(icon.querySelector(selector).getAttribute('fill'), expected);
    }
    assert.equal(icon.querySelector('ellipse').getAttribute('opacity'), alpha);
    assert.equal(icon.querySelector('circle').getAttribute('stroke'), '#1E0B03');
  }
});

test('the server stage reserves space for its footer only while present', () => {
  const update = mount(J92StageShell, {
    leftSlot:'退出', rightSlot:'刷新', title:'选服', children:'一区', innerStyle:{ padding:7 },
  });
  assert.equal(one('header').textContent, '退出选服刷新');
  assert.equal(one('.j92-shell-inner').textContent, '一区');
  assert.equal(one('.j92-shell-inner').style.padding, '7px');
  assert.equal(all('.has-footer, footer').length, 0);
  const watermarks = all('.j92-shell-watermark svg');
  assert.equal(watermarks.length, 2);
  for (const [index, svg] of watermarks.entries()) {
    const { style } = svg.parentElement;
    assert.equal(style.position, 'absolute');
    assert.equal(style[index ? 'right' : 'left'], '-34px');
    assert.equal(style.top, '100px');
    assert.equal(style.opacity, '0.72');
    assert.equal(svg.getAttribute('width'), '260');
    assert.equal(svg.getAttribute('height'), '260');
    assert.equal(svg.querySelector('circle').getAttribute('fill'), 'url(#j92WmBall)');
    assert.equal(svg.querySelectorAll('stop').length, 3);
  }
  update({ footer:h('strong',null,'进入') });
  assert.equal(one('.j92-shell-inner.has-footer + footer strong').textContent, '进入');
});

test('legacy settings preserve modal dimensions, accessible choices, toggles and dismissal policy', async t => {
  const b = game(t);
  const dialog = { title:'设置', onClose:b.action('close') };
  const html = renderToStaticMarkup(h(J92Modal, dialog));
  assert.match(html, /width:min\(100%, 860px\)/);
  assert.match(html, /height:min\(100%, 560px\)/);
  const update = mount(J92Modal, {
    ...dialog, headerRight:'高级', footer:'即时保存', bodyStyle:{padding:6},
    children:h(J92Section, { title:'画质', right:'已保存' },
      h(J92ChoiceGroup, { value:'low', options:[{value:'low',label:'流畅'},{value:'high',label:'高清'}],
        ariaLabel:'模式', onChange:b.action('mode') }),
      h(J92Toggle, { on:false, ariaLabel:'原声', onClick:b.action('toggle') }),
      h(J92Button, { onClick:b.action('apply') }, '应用')),
  });
  assert.equal(one('[role=dialog]').ariaLabel, '设置');
  assert.equal(one('.j92-win').dataset.modal, 'settings');
  assert.equal(one('.j92-win-body').style.padding, '6px');
  assert.equal(one('[data-modal-section=true] .ghibli-section-head').textContent, '画质已保存');
  const heading = one('.ghibli-section-head > span').style;
  assert.equal(heading.display, 'inline-flex');
  assert.equal(heading.alignItems, 'center');
  assert.equal(heading.gap, '5px');
  assert.equal(one('[role=radiogroup]').ariaLabel, '模式');
  assert.equal(button('流畅').ariaChecked, 'true');
  assert.equal(button('高清').ariaChecked, 'false');
  assert.equal(button('原声').ariaChecked, 'false');
  assert.ok(button('应用').classList.contains('ghibli-btn--wood'));
  await choose('高清');
  await choose('原声');
  await choose('应用');
  await click('[role=dialog]');
  assert.deepEqual(b.events[0], ['mode','high']);
  assert.deepEqual(b.events.map(([event]) => event), ['mode','toggle','apply','close']);
  update({ closeOnBackdrop:false, modalId:'sound' });
  await click('[role=dialog]');
  assert.equal(one('.j92-win').dataset.modal, 'sound');
  assert.equal(b.events.length, 4);
});

test('the collection portrait uses the chosen name, artwork, caption and optional adjacent controls', async t => {
  const b = game(t);
  mount(PortraitButton, { name:'小雨', onOpen:b.action('open') });
  await choose('放大查看小雨');
  assert.deepEqual(b.effects, ['click']);
  const update = mount(CollectionPortrait, { name:'小雨', caption:'雨中散步', controls:'稀有', children:h('img',{alt:'造型'}),
    onClose:b.action('close'), onPrevious:b.action('previous'), onNext:b.action('next') });
  assert.equal(one('[role=dialog]').ariaLabel, '小雨');
  assert.equal(one('.collection-portrait-art img').alt, '造型');
  assert.equal(one('.collection-caption').textContent, '雨中散步');
  assert.equal(button('返回').dataset.autofocus, 'true');
  await choose('上一只');
  await choose('下一只');
  update({ onPrevious:undefined, onNext:undefined });
  assert.ok(!findButton('上一只') && !findButton('下一只'));
  await choose('返回');
  assert.deepEqual(b.events.map(([event]) => event), ['open','previous','next','close']);
});
