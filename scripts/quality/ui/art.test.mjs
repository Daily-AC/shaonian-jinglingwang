import test from 'node:test';
import assert from 'node:assert/strict';
import { act, all, one, click, key, label, h, mount, unmount, clock } from '../dom.mjs';
import { Friend, LanternRow, ReadyStreet, Storm, portraitOf, useLampKeys } from '../../../src/features/lantern/FestivalArt.tsx';
import { Stars } from '../../../src/features/lantern/Stars.tsx';
import { TrailBook } from '../../../src/features/lantern/TrailBook.tsx';
import { TRAILS } from '../../../src/features/lantern/trail.ts';
import { getSpecies } from '../../../src/data/sprites.ts';

test('all three lanterns have distinct symbols, charges and a separate vote for each trainer', () => {
  const picks = [];
  const render = mount(LanternRow, { onPick: i => picks.push(i), disabled: false });
  const buttons = all('.lf-lamps .lf-lamp');
  assert.deepEqual(buttons.map(b => b.getAttribute('aria-label')), ['星灯', '叶灯', '月灯']);
  assert.deepEqual(buttons.map(b => b.dataset.lamp), ['0','1','2']);
  assert.deepEqual(all('kbd').map(n => n.textContent), ['1', '2', '3']);
  for (const [i, button] of buttons.entries()) {
    assert.equal(button.getAttribute('aria-keyshortcuts'), String(i + 1));
    const art = button.querySelector('.lf-silk');
    assert.equal(art.style.backgroundPosition, String(i * 50) + '% 50%');
    assert.match(art.style.backgroundImage, /festival-lanterns\.webp/);
    click(button);
  }
  assert.deepEqual(picks, [0,1,2]);
  render({ charge: [0, 2, 3], wind: 1, lit: 2, hint: 0, mine: 1, theirs: 0, disabled: true });
  assert.deepEqual(buttons.map(b => b.getAttribute('aria-label')), [
    '星灯，亮度 0 格，伙伴已选','叶灯，亮度 2 格，有风，我的选择','月灯，亮度 3 格',
  ]);
  assert.deepEqual(buttons.map(b => b.querySelectorAll('i[data-on=true]').length), [0,2,3]);
  assert.deepEqual(buttons.map(b => b.dataset.bright), ['true','false','true']);
  assert.deepEqual(all('.lf-choice').map(n => n.textContent), ['搭档','你']);
  assert.equal(all('[data-guard=true]').length,1);
  assert.equal(all('.lf-wind').length,1);
  assert.equal(all('[data-theirs=true]').length,1);
  assert.equal(one('[data-guard=true] .lf-wind').textContent, '起风了');
  assert.equal(one('[data-theirs=true]').dataset.lamp, '0');
  assert.equal(one('[data-mine=true]').dataset.lamp, '1');
  click(buttons[0]);
  assert.equal(picks.length, 3);
  render({ mine: 0, theirs: 0 });
  assert.equal(one('.lf-choice').textContent,'你');
});

test('numeric shortcuts respect composition, text fields, modifiers, repeats, cancellation and unmount', () => {
  function Keys({ pick, enabled }) {
    useLampKeys(pick, enabled);
    return h('div', null, h('input'), h('textarea'), h('button'));
  }
  const presses = [];
  const update = mount(Keys, { pick: i => presses.push(i), enabled: false });
  assert.equal(key('2'), false);
  update({ enabled: true });
  for (const k of ['0', '4','12','X1','1X','Space']) assert.equal(key(k),false);
  for (const flag of ['metaKey', 'ctrlKey', 'altKey', 'repeat', 'isComposing']) {
    assert.equal(key('2', { [flag]: true }), false);
  }
  for (const tag of ['input','textarea']) assert.equal(key('2', {}, one(tag)), false);
  one('button').addEventListener('keydown', event => event.preventDefault(), { once: true });
  key('2', {}, one('button'));
  assert.deepEqual(presses, []);
  for (const tag of ['custom-input','input-hint']) {
    const child = document.body.appendChild(document.createElement(tag));
    assert.equal(key('2', {}, child), true);
  }
  assert.deepEqual(presses.splice(0),[1,1]);
  for (const k of ['1','2','3']) assert.equal(key(k),true);
  update({ pick: i => presses.push('later ' + i) });
  assert.equal(key('3', {}, one('button')), true);
  unmount();
  assert.equal(key('1'), false);
  assert.deepEqual(presses, [0,1,2,'later 2']);
});

test('companion portrait keeps its juvenile and shiny identity, then falls back to a tint', () => {
  const pet = portraitOf({ speciesId:'huobaotu', crownGrade:5, displaySpeciesId:'huoxintu' });
  assert.deepEqual(pet, { speciesId:'huobaotu', displaySpeciesId:'huoxintu', isShiny:true });
  const update = mount(Friend, { pet, height: 150 });
  const image = one('.lf-optical img');
  assert.equal(image.alt,'火芯兔');
  assert.match(image.src, /huoxintu_shiny\.png$/);
  assert.ok(parseFloat(image.style.height) >= 150 && parseFloat(image.style.height) <= 188);
  const transform = image.style.transform;
  update({ right: true });
  assert.notEqual(image.style.transform, transform);
  act(() => { image.dispatchEvent(new Event('error')); });
  assert.match(image.src, /huoxintu\.png$/);
  assert.ok(image.style.filter);
  update({ pet: { speciesId:'youyalu', isShiny:false } });
  assert.equal(image.alt, '幼芽鹿');
  assert.match(image.src, /youyalu\.png$/);
  assert.equal(image.style.filter,'');
});

test('star counts, accessible labels and all four cloud expressions use the right cells', () => {
  const set = mount(Stars, { count: 0 });
  for (const count of [0, 1, 2, 3]) {
    set({ count });
    assert.equal(one('.lf-stars').getAttribute('aria-label'), count + ' 颗星');
    assert.equal(all('.lf-stars svg').length,3);
    assert.equal(all('.lf-earned').length,count);
    for (const star of all('.lf-stars svg:not(.lf-earned)')) {
      assert.deepEqual([...star.classList], ['lucide','lucide-star']);
    }
  }
  const show = mount(Storm);
  assert.equal(one('.lf-cloud').dataset.pose,'0');
  for (const [pose, position] of ['0% 0%', '100% 0%', '0% 100%', '100% 100%'].entries()) {
    show({ pose });
    const cloud = one('.lf-cloud[role=img]');
    assert.equal(cloud.getAttribute('aria-label'),'雷云咕噜');
    assert.match(cloud.style.backgroundImage,/festival-cloud\.webp/);
    assert.equal(cloud.style.backgroundPosition,position);
  }
});

test('a slow street remains escapable, retries all assets, and rejects late results from earlier attempts', async t => {
  const tick = clock(t);
  const images = [];
  let closed = 0;
  const old = globalThis.Image;
  globalThis.Image = class { constructor() { images.push(this); } };
  t.after(() => { globalThis.Image = old; });
  const street = mount(ReadyStreet, { street: 0, children:'街灯就绪', onClose: () => closed++ });
  assert.equal(images.length,3);
  assert.equal(all('.lf-loading button').length,1);
  assert.deepEqual(images.map(i => i.src), ['./assets/maps/festival-night.webp','./assets/sprites/festival-lanterns.webp','./assets/sprites/festival-cloud.webp']);
  click(label('回到岛上'));
  assert.equal(closed,1);
  tick(11999);
  assert.match(one('[role=status]').textContent,/正在挂起/);
  tick(1);
  assert.match(one('[role=status]').textContent,/还没亮/);
  click(label('重新点灯'));
  assert.match(one('[role=status]').textContent,/正在挂起/);
  assert.equal(images.length,6);
  await act(async () => { images.slice(0,3).forEach(img=>img.onload()); });
  assert.match(one('[role=status]').textContent,/正在挂起/);
  // A task already queued for the previous attempt must not fail the next street.
  const oldTask = window.setTimeout.mock.calls.at(-1);
  const stale = oldTask.arguments[0];
  street({ street:1 });
  assert.ok(window.clearTimeout.mock.calls.some(q => q.arguments[0] === oldTask.result));
  act(() => { stale(); });
  assert.match(one('[role=status]').textContent,/正在挂起/);
  await act(async () => { images[4].onerror(); });
  assert.match(one('[role=status]').textContent,/正在挂起/);
  assert.equal(images[6].src,'./assets/maps/festival-garden.webp');
  await act(async () => { images[7].onerror(); });
  click(label('重新点灯'));
  await act(async () => { images.slice(9,11).forEach(img=>img.onload()); });
  assert.match(one('[role=status]').textContent,/正在挂起/);
  await act(async () => { images[11].onload(); });
  assert.equal(one('#root').textContent,'街灯就绪');
  tick(12000);
  assert.equal(one('#root').textContent,'街灯就绪');
  mount(ReadyStreet, { street:2, onClose:()=>closed++ });
  assert.equal(images[12].src,'./assets/maps/festival-summit.webp');
  unmount();
});

test('trail book honors collected species, unlocked streets, local and distant travel', () => {
  const met = [];
  let closed = 0;
  const save = { mapId:'route11', stamina:4, items:{ball_normal:1}, party:[{hp:1}], caughtSpecies:['baibaicao'] };
  const render = mount(TrailBook, {
    save, street: 2, progress:{songs:[1,0,0]}, canTravel:false, onMeet:p=>met.push(p), back:()=>closed++,
  });
  const accept = () => one('[data-accept-invite]');
  const info = () => one('.lf-trail-info p').textContent;
  const tabs = all('.lf-trail-tabs button');
  assert.equal(tabs[0].getAttribute('aria-pressed'),'true');
  assert.deepEqual(tabs.map(el=>el.textContent),['风铃街　1/5','流萤桥　0/4','摘星台　0/4']);
  assert.equal(one('[aria-label=已收服]').closest('button').dataset.invite,'baibaicao');
  assert.equal(one('.lf-trail-pets [aria-pressed=true]').dataset.invite,'haqicao');
  assert.match(one('.lf-trail > p').textContent,/还差 12 种/);
  click(accept());
  assert.equal(met[0].speciesId,'haqicao');
  click(one('[data-invite=haidanwan]'));
  assert.match(info(),/到扇贝镇再来，或先获得胜利勋章/);
  assert.ok(accept().disabled);
  click(tabs[1]); assert.equal(info(),'先点亮流萤桥，它们就会来。');
  assert.ok(accept().disabled);
  render({canTravel:true, progress:{songs:[3,1,3]}});
  for (const [i, tab] of tabs.entries()) {
    click(tab);
    for (const entry of TRAILS.filter(item=>item.street===i)) {
      click(one('[data-invite='+entry.speciesId+']'));
      assert.equal(info(),entry.clue);
      const image = one('[data-invite='+entry.speciesId+'] img');
      assert.equal(image.alt,getSpecies(entry.speciesId).name);
      assert.equal(image.getAttribute('src'),'./assets/sprites/'+getSpecies(entry.speciesId).spriteKey+'.png');
      assert.equal(image.style.filter,'');
      assert.ok(one('.lf-trail-info b').textContent.includes(getSpecies(entry.speciesId).name+' Lv.'+entry.level));
      click(accept());
      assert.equal(met.at(-1),entry);
    }
  }
  for(const [patch,msg] of [
    [{stamina:3},'还差一点行动力'],[{items:{ball_normal:0}},'带上精灵球'],[{party:[{hp:0}]},'到治疗仪'],
  ]) {
    render({save:{...save,...patch}});
    assert.ok(accept().disabled);assert.ok(info().includes(msg));
  }
  render({save:{...save,party:[{hp:0},{hp:1}],caughtSpecies:TRAILS.map(x=>x.speciesId)}});
  assert.equal(accept().disabled,false);
  assert.match(one('.lf-trail > p').textContent,/都见过/);
  click(tabs[1]);
  assert.equal(one('.lf-trail-pets [aria-pressed=true]').dataset.invite,'linglingmie');
  click(label('回街口'));
  assert.equal(closed,1);
  mount(TrailBook,{save,street:1,progress:{songs:[3,1,0]},canTravel:true});
  assert.equal(one('.lf-trail-tabs [aria-pressed=true]').textContent,'流萤桥　0/4');
});
