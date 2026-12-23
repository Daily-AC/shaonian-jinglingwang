import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, mount, one } from '../dom.mjs';
import { button, choose, findButton, text } from '../menus/kit.mjs';
import { TutorialSpotlight } from '../../../src/components/TutorialSpotlight.tsx';

const style = (el, props) => {
  for (const [name, value] of Object.entries(props)) assert.equal(el.style[name], value, name);
};
const bounds = el => ['left', 'top', 'width', 'height'].map(name => parseFloat(el.style[name]));
const hover = (el, name) => act(() => { el.dispatchEvent(new MouseEvent(name,{ bubbles:true })); });
const message = '先点地图，去小屋找小武。';

function portrait(size) {
  const img = one('.parchment-box img');
  assert.ok(img.src.endsWith('/assets/v2/overworld/npc_xiaowu_v2.png'));
  assert.equal(img.draggable, false);
  style(img, { objectFit:'cover', objectPosition:'50% 6%', display:'block', transform:'scale(1.12)',
    width:'100%', height:'100%' });
  style(img.parentNode, { width:size + 'px', height:size + 'px', borderRadius:'50%', flexShrink:'0', overflow:'hidden' });
  assert.match(img.parentNode.style.background, /^radial-gradient/);
  assert.match(img.parentNode.style.boxShadow, /#FFF6C8/);
  assert.match(img.parentNode.style.border, /solid/);
}

test('the compact guide rests above the controls and ignores pointer events until confirmation is requested', async t => {
  const next = t.mock.fn(), skip = t.mock.fn();
  const patch = mount(TutorialSpotlight, { message, stepBadge:'本关不显示', onSkipGuides:skip });
  const region = one('[aria-label=新手冒险指引]');
  assert.equal(region.getAttribute('role'), 'region');
  style(region,{ pointerEvents:'none', position:'absolute', overflow:'hidden', zIndex:'var(--z-spotlight, 70)' });
  const box = one('.parchment-box');
  style(box,{ left:'50%', top:'50px', transform:'translateX(-50%)', display:'flex', alignItems:'center',
    maxWidth:'452px', width:'max-content', pointerEvents:'none', padding:'5px 14px 5px 8px', animation:'fadeIn 160ms ease-out' });
  assert.match(box.style.boxShadow, /inset/);
  assert.match(box.style.background, /linear-gradient/);
  assert.equal(box.textContent, '小武' + message);
  assert.equal(one('img').alt, '小武');
  portrait(34);
  assert.ok(!findButton('我知道了'));
  const dismiss = button('跳过指引');
  style(dismiss, { position:'absolute', top:'74px', right:'12px', opacity:'0.9', pointerEvents:'auto',
    whiteSpace:'nowrap', padding:'4px 11px', color:'rgb(255, 236, 192)' });
  assert.match(dismiss.style.transition, /opacity/);
  assert.match(dismiss.style.background, /linear-gradient/);
  assert.match(dismiss.style.border, /solid/);
  assert.match(dismiss.style.boxShadow, /inset/);
  hover(dismiss, 'mouseover');
  assert.equal(dismiss.style.opacity, '1');
  hover(dismiss, 'mouseout');
  assert.equal(dismiss.style.opacity, '0.9');
  patch({ speaker:'向导', onAdvance:next, subHint:'看右上角' });
  assert.equal(box.style.pointerEvents, 'auto');
  assert.equal(box.textContent, '向导' + message + '看右上角我知道了');
  expectRender(region, '7bdb82b05307a2c98af944814fe22800520bfe7e420936bab8b82c4fc3ac2aa4', 'wide guide with advance action');
  await choose('我知道了');
  await choose('跳过指引');
  assert.equal(next.mock.callCount(), 1);
  assert.equal(skip.mock.callCount(), 1);
});

test('world coordinates produce four disjoint blockers with the original target left clickable', async t => {
  const next = t.mock.fn();
  const patch = mount(TutorialSpotlight, {
    target:{x:120,y:70,w:90,h:56,isWorldCoords:true}, speaker:'向导', subHint:'点小屋',
    message, stepBadge:'步骤 2', advanceLabel:'下一站', onSkipGuides(){}, onAdvance:next,
  });
  const [top,bottom,left,right,hole,arrow] = one('[role=region]').children;
  const blockers = [top,bottom,left,right];
  assert.deepEqual(blockers.map(bounds), [
    [0,0,1280,86], [0,166,1280,554], [0,86,156,80], [284,86,996,80],
  ]);
  for (const mask of blockers) style(mask,{ pointerEvents:'auto', background:'rgba(10, 4, 2, 0.56)', position:'absolute' });
  assert.deepEqual(bounds(hole), [156,86,128,80]);
  style(hole, { pointerEvents:'none', borderRadius:'10px', position:'absolute' });
  assert.match(hole.style.animation, /spotlightPulse/);
  assert.match(hole.style.border, /3px solid/);
  style(arrow, { position:'absolute', left:'206px', top:'169px', pointerEvents:'none' });
  assert.match(arrow.style.animation, /gentleFloat/);
  assert.match(arrow.style.filter, /drop-shadow/);
  assert.deepEqual(all('polygon').map(el => el.getAttribute('points')), ['14,2 26,20 2,20','14,7 21,17 7,17']);
  const box = one('.parchment-box');
  style(box, { left:'32px', top:'192px', width:'376px', position:'absolute', padding:'10px 14px',
    display:'flex', alignItems:'center', pointerEvents:'auto' });
  assert.match(box.style.animation, /modalPop/);
  assert.match(box.style.background, /linear-gradient/);
  assert.equal(one('img').alt, '向导');
  portrait(58);
  assert.equal(box.textContent, '向导步骤 2' + message + '点小屋下一站');
  expectRender(one('[role=region]'), '20d2eaa1a3009624bef24e2739b750f1a8d4e9665b009ae151f174aa5e35bf37', 'world target with four blockers');
  await choose('下一站');
  assert.equal(next.mock.callCount(), 1);
  patch({ subHint:undefined, onAdvance:undefined, stepBadge:undefined, allowBackdropPassThrough:true });
  assert.equal(box.textContent, '向导' + message);
  for (const mask of blockers) assert.equal(mask.style.pointerEvents, 'none');
});

test('the pointer flips above low targets while the hole, bubble and arrow remain inside the stage edges', () => {
  const patch = mount(TutorialSpotlight, {
    target:{ x:1190, y:620, w:105, h:80, radius:14 }, message, onSkipGuides(){},
  });
  const hole = one('[role=region]').children[4], arrow = one('svg'), box = one('.parchment-box');
  assert.deepEqual(bounds(hole), [1186,616,94,88]);
  assert.equal(hole.style.borderRadius, '14px');
  style(box, { left:'888px', top:'454px' });
  style(arrow, { left:'1219px', top:'592px' });
  assert.deepEqual(all('polygon').map(el => el.getAttribute('points')), ['14,20 2,2 26,2','14,15 7,5 21,5']);
  patch({ target:{x:1,y:1,w:2,h:2} });
  assert.deepEqual(bounds(hole), [0,0,12,12]);
  style(box,{ left:'16px',top:'38px' });
  style(arrow,{ left:'24px',top:'15px' });
  patch({ target:{x:250,y:280,w:70,h:560} });
  assert.deepEqual(bounds(hole), [246,276,78,444]);
  style(box,{left:'97px',top:'568px'});
  style(arrow,{left:'271px',top:'684px'});
  patch({ target:{x:1262,y:281,w:16,h:15} });
  style(arrow,{left:'1228px',top:'253px'});
  assert.ok(text().includes(message));
});
