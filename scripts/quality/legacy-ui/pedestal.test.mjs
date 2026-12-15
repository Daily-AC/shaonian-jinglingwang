import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, key, mount, one, unmount } from '../dom.mjs';
import { button, choose, demo, findButton, game } from '../menus/kit.mjs';
import { configuredModule, moduleUrl } from '../media/load-router.mjs';
import { SPECIES } from '../../../src/data/sprites.ts';
import { PartySpriteStrip } from '../../../src/components/party/PartySpriteStrip.tsx';
import { ElementalCrestGlyph, ElementalPedestal } from '../../../src/components/party/ElementalPedestal.tsx';

const fail = img => act(() => { img.dispatchEvent(new Event('error')); });
const notify = (target, name) => act(() => { target.dispatchEvent(new MouseEvent(name, { bubbles:true })); });
function expectStyles(el, expected) {
  for (const [name, value] of Object.entries(expected)) assert.equal(el.style[name], value, name);
}
function gradient(target, attribute, name) {
  const value = target.getAttribute(attribute);
  assert.ok(value?.startsWith('url(#' + name + '-'));
  const definition = document.getElementById(value.slice(5,-1));
  assert.ok(definition && definition.ownerSVGElement === target.ownerSVGElement);
  return [...definition.querySelectorAll('stop')].map(stop => stop.getAttribute('stop-color'));
}
const hero = { speciesId:'huobaotu', primaryType:'火', petName:'团团' };
const cleanAmbient = t => {
  delete window.__SNJLW_AMBIENT__;
  t.after(() => { unmount(); delete window.__SNJLW_AMBIENT__; });
};

test('an empty party position exposes the correct number and no actions', () => {
  mount(PartySpriteStrip, { inst:null, idx:3 });
  const empty = one('.party-hd-strip-slot.is-empty');
  assert.equal(empty.ariaLabel, '空出战位 4');
  assert.equal(empty.draggable, false);
  assert.equal(empty.querySelector('button'), null);
  const icon = one('.party-hd-strip-empty img');
  assert.match(icon.src, /party_ball_92jlw\.png$/);
  expectStyles(one('.party-hd-strip-empty'), { width:'100%', height:'60px', flexDirection:'row', gap:'8px', padding:'0px 14px' });
  expectStyles(icon, { width:'22px', height:'22px', opacity:'0.35', filter:'grayscale(0.9)' });
  expectStyles(icon.nextElementSibling, { fontSize:'12px', fontWeight:'900', color:'rgb(191, 160, 126)' });
  fail(icon);
  assert.equal(icon.dataset.cdnFallbackApplied, '1');
  assert.equal(empty.textContent, '空出战位 4');
});

test('the strip clamps the bar and changes its color at the two health thresholds', () => {
  const pet = demo().party[2];
  const update = mount(PartySpriteStrip, { inst:pet, idx:1, maxHp:100 });
  const icon = one('.party-hd-strip-hp-row img');
  fail(icon);
  assert.equal(icon.dataset.cdnFallbackApplied, '1');
  expectStyles(icon, { width:'15px', height:'15px', objectFit:'contain', flexShrink:'0' });
  const green = '156, 255, 72';
  const amber = '255, 224, 102';
  const red = '255, 123, 114';
  for (const [hp, pct, rgb] of [[120,100,green], [51,51,green], [50,50,amber], [23,23,amber],
    [22,22,red], [1,1,red], [0,0,'120, 105, 96']]) {
    update({ inst:{ ...pet, hp } });
    const bar = one('.party-hd-hp-fill');
    assert.equal(bar.style.width, pct + '%');
    assert.ok(bar.style.background.includes(rgb));
    assert.equal(one('.party-hd-hp-text').textContent, hp + '/100');
    assert.equal(one('.party-hd-strip-slot').classList.contains('is-fainted'), hp === 0);
    assert.equal(one('.party-hd-strip-portrait img').style.filter.includes('grayscale'), hp === 0);
  }
  update({ inst:{...pet,hp:1}, maxHp:0 });
  assert.equal(one('.party-hd-hp-fill').style.width, '100%');
  update({ maxHp:6 });
  assert.equal(one('.party-hd-hp-fill').style.width, '17%');
});

test('keyboard selection, hover hints and the reorder control stay independent', async t => {
  const b = game(t);
  const pet = { ...b.save.party[0], nickname:'  小灯  ', gender:'M' };
  const select = b.action('select');
  const update = mount(PartySpriteStrip, {
    inst:pet, idx:0, isActive:true, isLead:true, maxHp:230, canDrag:true,
    onStartSwap:b.action('swap'), onSelect:() => select(), onHoverTip:b.action('hint'),
  });
  const root = one('[data-party-slot="0"]');
  assert.equal(root.tabIndex, 0);
  assert.equal(root.className, 'party-hd-strip-slot is-active is-lead');
  assert.equal(one('.party-hd-strip-gender').style.color, 'rgb(96, 200, 255)');
  assert.ok(root.draggable);
  assert.equal(one('.party-hd-strip-name').textContent, '小灯');
  assert.equal(one('.party-hd-strip-lv').textContent, 'Lv.48');
  assert.equal(one('.party-hd-strip-gender').ariaLabel, '雄性');
  assert.equal(one('.party-hd-strip-gender').textContent, '♂');
  assert.equal(one('.party-hd-lead-pill').textContent, '首发');
  assert.equal(key('a', {}, root), false);
  assert.equal(key('Enter', {}, root), true);
  assert.equal(key(' ', {}, root), true);
  notify(root, 'mouseover');
  notify(root, 'mouseout');
  const swap = button('调换小灯顺序');
  assert.equal(swap.querySelector('svg').getAttribute('width'), '12');
  assert.equal(swap.querySelector('svg').getAttribute('height'), '12');
  await choose('调换小灯顺序');
  assert.deepEqual(b.events, [['select'],['select'],['hint',true],['hint',false],['swap']]);
  update({ inst:{ ...pet, gender:'F' }, isActive:false, isLead:false, isDragging:true,
    isDropTarget:true, isSwapSource:true, canDrag:false, onHoverTip:undefined });
  assert.equal(one('.party-hd-strip-gender').style.color, 'rgb(255, 126, 182)');
  assert.equal(one('.party-hd-strip-gender').ariaLabel, '雌性');
  assert.equal(root.className, 'party-hd-strip-slot party-hd-strip-slot--dragging party-hd-strip-slot--drop party-hd-strip-slot--swap');
  assert.equal(one('.party-hd-strip-gender').textContent, '♀');
  assert.equal(all('.party-hd-lead-pill').length, 0);
  assert.ok(!findButton('调换小灯顺序'));
  assert.ok(!root.draggable);
  assert.ok(!root.classList.contains('is-active') && !root.classList.contains('is-lead'));
  for (const label of ['dragging','drop','swap']) assert.ok(root.classList.contains('party-hd-strip-slot--' + label));
  const errors = [];
  const record = event => errors.push(event.message);
  window.addEventListener('error', record);
  t.after(() => window.removeEventListener('error', record));
  notify(root, 'mouseover');
  notify(root, 'mouseout');
  assert.deepEqual(errors, []);
  assert.equal(b.events.length, 5);
});

test('a catalogue entry missing a known element keeps its nickname and a readable neutral crest', t => {
  const id = 'sample_legacy_element';
  SPECIES[id] = { ...SPECIES.huoxintu, id, types:['旧'] };
  t.after(() => { delete SPECIES[id]; });
  mount(PartySpriteStrip, { inst:{ ...demo().party[2], speciesId:id, nickname:'旧友' }, idx:1, maxHp:200 });
  assert.equal(one('.party-hd-strip-name').textContent, '旧友');
  assert.equal(one('.party-hd-strip-bar').style.getPropertyValue('--party-strip-accent'), '#D44817');
  assert.equal(one('.party-hd-strip-badges text').textContent, '普');
});

test('elemental emblems keep distinct silhouettes and show the prism ring only on demand', () => {
  const update = mount(ElementalCrestGlyph, { type:'火' });
  assert.equal(one('svg').getAttribute('width'), '36');
  assert.equal(one('svg').getAttribute('height'), '36');
  assert.equal(one('circle').getAttribute('stroke'), '#F8D36A');
  assert.deepEqual(gradient(one('circle'), 'fill', 'crest'), ['#FF8A54','#D44817','#7D2206']);
  assert.equal(all('linearGradient').length, 0);
  for (const [type, kind, fill] of [['火','path','#FFE66D'], ['水','path','#B8F2FF'],
    ['草','path','#C4FF8A'], ['电','polygon','#FFF275'], ['龙','polygon','#FFF3A8'], ['圣','polygon','#FFF3A8']]) {
    update({ type, size:19, isPrismatic:true });
    assert.equal(one('svg').getAttribute('width'), '19');
    assert.equal(one('svg > ' + kind).getAttribute('fill'), fill);
    assert.equal(one('circle').getAttribute('stroke'), 'url(#' + one('linearGradient').id + ')');
    assert.equal(one('linearGradient').querySelectorAll('stop').length, 4);
  }
  update({ type:'冰' });
  assert.equal(all('svg line').length, 3);
  update({ type:'斗' });
  assert.equal(one('svg text').textContent, '斗');
});

test('the pedestal restores the previous ambient counters and supports disappearing scene state', t => {
  cleanAmbient(t);
  const read = () => ({ sky:2 });
  window.__SNJLW_AMBIENT__ = { getCounts:read, sky:2 };
  mount(ElementalPedestal, hero);
  const state = window.__SNJLW_AMBIENT__;
  assert.deepEqual(state.getCounts(), { sky:2, party:3 });
  assert.deepEqual(state.partyMotions, ['breathing-sprite','rising-aura-motes','rotating-pedestal-ring']);
  unmount();
  assert.equal(state.getCounts, read);
  assert.equal(state.party, undefined);
  assert.equal(state.partyMotions, undefined);
  delete window.__SNJLW_AMBIENT__;
  mount(ElementalPedestal, hero);
  assert.deepEqual(window.__SNJLW_AMBIENT__.getCounts(), {party:3});
  delete window.__SNJLW_AMBIENT__;
  assert.doesNotThrow(unmount);
});

test('the compact showcase centers a dimmed partner and preserves six evenly spaced runes', t => {
  cleanAmbient(t);
  const update = mount(ElementalPedestal, hero);
  const stage = one('[data-ambient-party="3"]');
  const picture = () => one('.party-hd-sprite-wrap img');
  assert.equal(picture().alt, '团团');
  assert.equal(picture().draggable, false);
  assert.equal(stage.className.trim(), 'party-hd-pedestal-stage');
  assert.equal(one('.party-hd-plinth').className.trim(), 'party-hd-plinth');
  expectStyles(picture(), { maxWidth:'min(220px, 100%)', width:'auto', height:'auto',
    objectFit:'contain', display:'block', filter:'drop-shadow(0 6px 10px rgba(16, 5, 2, 0.56))' });
  const halo = () => gradient(one('.party-hd-rune-halo circle'), 'stroke', 'halo');
  assert.deepEqual(halo(), ['#FF8A54','#FFF6CC','#D44817']);
  assert.deepEqual(gradient(one('.party-hd-stone-base path'), 'fill', 'stoneWall'), ['#8D5A36','#4A2611']);
  assert.deepEqual(gradient(one('.party-hd-stone-base ellipse[cy="24"]'), 'fill', 'stoneTop'), ['#F5D59B','#C88B4B','#854D22']);
  const ring = one('.party-hd-stone-base ellipse[rx="74"]');
  assert.equal(ring.getAttribute('fill'), 'rgba(255, 240, 178, 0.26)');
  assert.equal(ring.getAttribute('stroke'), '#FF8A54');
  assert.equal(picture().style.maxHeight, '220px');
  assert.ok(picture().classList.contains('party-hd-sprite-breathe'));
  const dots = all('.party-hd-mote');
  assert.equal(dots.length, 14);
  assert.deepEqual(dots.slice(0,4).map(el => el.style.left), ['14%','51%','16%','53%']);
  assert.deepEqual(dots.slice(0,4).map(el => el.style.width), ['5px','7.2px','9.4px','5px']);
  assert.deepEqual(dots.slice(0,4).map(el => el.style.animationDelay), ['0.00s','0.28s','0.56s','0.84s']);
  assert.deepEqual(dots.slice(0,4).map(el => el.style.animationDuration), ['2.10s','2.55s','3.00s','3.45s']);
  assert.deepEqual(dots.slice(0,2).map(el => el.style.background), ['rgb(255, 138, 84)','rgb(255, 244, 176)']);
  assert.equal(dots[2].style.background, dots[0].style.background);
  assert.equal(dots[1].style.boxShadow, '0 0 12px #FFF4B0');
  const runes = all('.party-hd-rune-halo circle[r="4.2"]');
  assert.deepEqual(runes.map(el => ['cx','cy'].map(k => Math.round(Number(el.getAttribute(k))))),
    [[200,110],[155,188],[65,188],[20,110],[65,32],[155,32]]);
  assert.equal(one('.party-hd-stone-base polygon').getAttribute('fill'), '#FF8A54');
  const root = picture().parentNode;
  update({ primaryType:'旧', fainted:true, crownGrade:5, compact:true, centered:true,
    maxSpriteSize:145, motionKey:'entry' });
  assert.ok(picture().parentNode !== root);
  assert.ok(one('.party-hd-plinth').classList.contains('is-compact'));
  assert.deepEqual(halo(), ['#FF6EC7','#FFE45E','#48DBFF']);
  assert.equal(one('.party-hd-rune-halo circle[r="82"]').getAttribute('stroke'), '#8CF7FF');
  assert.equal(one('.party-hd-stone-base path[fill="none"]').getAttribute('stroke'), '#7CEBFF');
  assert.equal(ring.getAttribute('fill'), 'rgba(130, 232, 255, 0.28)');
  assert.equal(ring.getAttribute('stroke'), '#FFE45E');
  for (const name of ['is-prismatic','is-compact','party-hd-pedestal-stage--centered']) assert.ok(stage.classList.contains(name));
  assert.equal(stage.style.getPropertyValue('--party-aura-mid'), '#D44817');
  assert.equal(picture().style.maxHeight, '145px');
  assert.match(picture().style.filter, /grayscale\(0.8\) brightness\(0.78\)/);
  assert.ok(!picture().classList.contains('party-hd-sprite-breathe'));
  const compact = all('.party-hd-mote');
  assert.equal(compact.length, 8);
  assert.deepEqual(compact.slice(0,3).map(el => el.style.height), ['4px','5.5px','7px']);
  assert.deepEqual(compact.slice(0,5).map(el => el.style.background), [
    'rgb(255, 114, 198)','rgb(255, 230, 102)','rgb(110, 242, 182)','rgb(86, 208, 255)','rgb(183, 136, 255)',
  ]);
  assert.equal(new Set(compact.map(el => el.style.background)).size, 5);
  const motion = picture().parentElement;
  update({ motionKey:'second' });
  assert.ok(!motion.isConnected);
  assert.equal(one('.party-hd-stone-base polygon').getAttribute('fill'), '#72F4FF');
});

for (const kind of ['pedestal','strip']) {
  test(kind + ': a shiny image tries the origin first and then uses a tinted normal portrait', async t => {
    cleanAmbient(t);
    const route = moduleUrl('../../../src/utils/assetUrl.ts');
    await configuredModule(route, { VITE_ASSET_MIRRORS:'demo|https://cdn.invalid' });
    const { ElementalPedestal, PartySpriteStrip } = await configuredModule(moduleUrl(
      '../../../src/components/party/' + (kind === 'pedestal' ? 'ElementalPedestal' : 'PartySpriteStrip') + '.tsx',
    ), {}, { '../../utils/assetUrl.ts':route });
    const inst = demo().party[0];
    const patch = kind === 'pedestal'
      ? mount(ElementalPedestal, { ...hero, isShiny:true })
      : mount(PartySpriteStrip, { inst, idx:0, maxHp:230 });
    const photo = () => one(kind === 'pedestal' ? '.party-hd-sprite-wrap img' : '.party-hd-strip-portrait img');
    const shiny = photo();
    assert.equal(shiny.draggable, false);
    assert.equal(photo().src, 'https://cdn.invalid/sprites/huobaotu_shiny.png');
    if (kind === 'strip') expectStyles(shiny, { width:'50px', height:'50px', objectFit:'contain', display:'block',
      filter:'drop-shadow(0 2px 3px rgba(16, 5, 2, 0.58))' });
    fail(photo());
    assert.equal(photo().src, 'http://127.0.0.1/assets/sprites/huobaotu_shiny.png');
    assert.doesNotMatch(photo().style.filter, /hue-rotate/);
    fail(photo());
    assert.ok(!shiny.isConnected);
    assert.match(photo().src, /\/huobaotu\.png$/);
    assert.match(photo().style.filter, /brightness\(0.95\) drop-shadow/);
    assert.match(photo().style.filter, /hue-rotate\(255deg\)/);
    fail(photo());
    fail(photo());
    assert.equal(photo().src, 'http://127.0.0.1/assets/sprites/huobaotu.png');
    patch({ isShiny:false, inst:{...inst, isShiny:false, crownGrade:4} });
    fail(photo());
    fail(photo());
    assert.doesNotMatch(photo().style.filter, /hue-rotate/);
    patch({ isShiny:true, inst });
    assert.match(photo().style.filter, /hue-rotate/);
    const previous = photo();
    patch({ speciesId:'kelebing', inst:demo().party[1] });
    assert.ok(!previous.isConnected);
    assert.match(photo().src, /kelebing_shiny\.png$/);
    assert.doesNotMatch(photo().style.filter, /hue-rotate/);
  });
}
