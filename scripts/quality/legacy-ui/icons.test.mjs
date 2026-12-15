import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, h, mount, one } from '../dom.mjs';
import {
  HandPaintedIcon, SpriteBallIcon, StarTierBadge, CrownGradeRow, GameTitleLogo, WeatherBadge, StatRadarChart,
} from '../../../src/components/Icons.tsx';

const controls = [
  'soundOn','soundOff','eyeAll','eyeSelf','eyeNone','megaphone','mailbox','feedbackQuill','gear',
  'fullscreenEnter','fullscreenExit','sun','clearBreeze','rain','snow','moon','sandstorm','calendar',
  'flame','sunrise','sparkle','keyboard','refresh','exportScroll','exitDoor','backpack','drawerHome',
  'chevronDown','warningSign','cloudSync','trophy','book','heart','shield','sword','boot','star','check','close',
];

test('HUD glyphs have recognizable silhouettes and retain their color and sizing in a dense toolbar', () => {
  const patch = mount(({options}) =>
    h('section',null,controls.map(name => h(HandPaintedIcon,{key:name,name,...options}))));
  const glyphs = all('section > svg');
  assert.equal(glyphs.length,39);
  assert.equal(new Set(glyphs.map(svg => svg.innerHTML)).size,39);
  expectRender(one('section'), 'c8707457416228dd7ec566babd18a8db30ce6187ff158459421b14e103b5243c', 'default navigation artwork');
  for (const svg of glyphs) {
    assert.equal(svg.getAttribute('aria-hidden'),'true');
    assert.equal(svg.getAttribute('width'),'18');
    assert.equal(svg.getAttribute('height'),'18');
    assert.ok(svg.childElementCount > 0);
  }
  patch({options:{ color:'#4477EE',size:32,className:'field-icon',style:{ marginLeft:3 } }});
  assert.equal(all('.field-icon').length,39);
  for (const svg of glyphs) {
    assert.equal(svg.getAttribute('width'),'32');
    assert.equal(svg.style.marginLeft,'3px');
    assert.equal(svg.style.verticalAlign,'middle');
  }
  assert.equal(glyphs.at(-1).querySelector('path').getAttribute('stroke'),'#4477EE');
  expectRender(one('section'), 'd773d28c6806c538eeebe145b4c9dee919adc9441c26b332b9dfb47e8243267b', 'tinted navigation artwork');
});

test('balls keep a triangular clasp across all four strengths, dimmed and fainted states', () => {
  const variants = [undefined, 'great', 'ultra', 'master', 'dim', 'fainted'];
  mount(() => h('section', null, variants.map((variant,i) => h(SpriteBallIcon,{key:i,variant,className:'ball'}))));
  const icons = all('.ball');
  assert.deepEqual(icons.map(el => el.querySelector('path').getAttribute('fill')),
    ['#E52521','#2563EB','#27272A','#7E22CE','#3B2822','#6B7280']);
  assert.deepEqual(icons.map(el => el.querySelectorAll('path').length), [1,3,2,1,1,1]);
  assert.deepEqual(icons.map(el => el.querySelectorAll('ellipse').length), [1,1,1,1,0,0]);
  assert.deepEqual(icons.map(el => el.querySelectorAll('polygon').length), [2,2,2,2,1,2]);
  expectRender(one('section'), '8d014d168d5fe8d9bf2ba902ca83bb14c29612d1c3c76278ec1062d50ff8fd0b', 'six ball finishes');
  for (const svg of icons) {
    assert.equal(svg.getAttribute('width'),'24');
    assert.equal(svg.querySelector('polygon').getAttribute('points'),'32,18 45,41 19,41');
  }
});

test('only the final crown goes rainbow and compact badges retain each medal color', () => {
  const patch = mount(CrownGradeRow, {grade:1});
  for (const grade of [1,2,3,4,5]) {
    patch({grade});
    const crowns = all('svg polygon');
    assert.equal(crowns.length,5);
    assert.equal(crowns.filter(c => c.getAttribute('fill') === '#F9C94A').length,Math.min(grade,4));
    assert.equal(all('polygon[fill="#3E2218"]').length,5-grade);
    assert.equal(one('svg').getAttribute('width'),'14');
    assert.equal(one('#root > span').title, grade === 5 ? '5品 · 稀有异色五皇冠' : grade+'品');
    assert.equal(all('#rainbowCrown stop').length, grade === 5 ? 3 : 0);
  }
  assert.equal(all('svg polygon').at(-1).getAttribute('fill'),'url(#rainbowCrown)');
  expectRender(one('#root > span'), 'ed79bc8b2a08bc796d65d06d45d9dd727b77b4885abe00043382b50c001133d6', 'five crowns');
  const tiers = ['bronze','silver','gold'];
  mount(() => h('section',null,...tiers.flatMap((metal,i) =>
    [false,true].map(compact=>h(StarTierBadge,{key:metal+compact,metal,stars:i+1,label:'星级',compact})))));
  const medals = all('section > span');
  expectRender(one('section'), '1b9c6f1cd3fb556b5ba7e10620c78f2bc4cb98e6eec2756f6b08325294b9104f', 'normal and compact ranking medals');
  for (const [index, badge] of medals.entries()) {
    const rank = Math.floor(index / 2), compact = index % 2 === 1;
    assert.equal(badge.textContent,compact ? '' : '星级');
    assert.equal(badge.querySelector('svg').getAttribute('width'),compact ? '10':'12');
    const filled = [...badge.querySelectorAll('polygon')].filter(p=>p.getAttribute('fill')!=='#3A231B');
    assert.equal(filled.length,rank+1);
    assert.equal(filled[0].getAttribute('fill'),['#D98647','#DCE6F2','#F9C94A'][rank]);
  }
});

test('the title stays readable and each weather label has a colored round badge, including unknown weather', () => {
  const patch = mount(GameTitleLogo);
  const logo = one('[role=img]');
  assert.equal(logo.ariaLabel,'少年精灵王');
  assert.equal(logo.getAttribute('viewBox'),'0 0 460 144');
  assert.equal(logo.getAttribute('width'),'340');
  assert.equal(all('text').at(-1).textContent,'趣丸岛物语');
  expectRender(logo, '892d05c3fb4a0b016aca2522ffe9a3572a2f458a4f8cf107476d2cced21a043f', 'title artwork');
  patch({width:284});
  assert.equal(logo.getAttribute('width'),'284');
  const skies = ['sunny','clear','rain','snow','moon','sand','unrecognized'];
  mount(() => h('section',null,skies.map(weather=>h(WeatherBadge,{weather,key:weather}))));
  const badges = all('section > div');
  assert.deepEqual(badges.map(el=>el.title), ['晴朗','微风','雨天','飘雪','夜月','沙暴','微风'].map(label=>'当前天气：'+label));
  assert.equal(new Set(badges.map(b=>b.style.background)).size,6);
  assert.equal(badges[1].innerHTML,badges.at(-1).innerHTML);
  expectRender(one('section'), '4aed628951e4ad81b89f7b3133c834bfd7f5660bd29df440e471f5829466bd47', 'weather badges');
  for (const item of badges) {
    assert.equal(item.style.width,'34px');
    assert.equal(item.querySelector('svg').getAttribute('width'),'19');
  }
});

test('the radar clamps every axis, centers absent values, and reports hover, selection and deselection', () => {
  const selected = [];
  const ratios = {hp:1.8,atk:-0.4,def:0,spatk:0.6,spd:0.72};
  const patch = mount(StatRadarChart,{ratios});
  const groups = all('svg > g');
  assert.equal(one('svg').getAttribute('viewBox'),'0 0 278 278');
  assert.deepEqual(groups.map(g=>g.textContent),['体力','特攻','特防','速度','防御','攻击']);
  assert.equal(groups[0].style.cursor,'default');
  assert.equal(groups[0].querySelector('rect').getAttribute('width'),'48');
  const outer = all('svg > polygon').at(-1);
  assert.equal(outer.getAttribute('fill'),'url(#radarFillAmber)');
  expectRender(one('svg'), 'b9dbd61b1d28f3e65ff92b309704a5af9c15aa39ec25af43300451bf61c9c2a5', 'unselected radar');
  const vertices = outer.getAttribute('points').split(' ').map(s=>s.split(',').map(Number));
  assert.deepEqual(vertices.map(([x,y])=>Math.round(Math.hypot(x-139,y-139)*10)), [820,492,410,590,148,148]);
  for (const [index,g] of groups.entries()) {
    const marker = g.querySelector('circle');
    assert.deepEqual(['cx','cy'].map(k=>Number(marker.getAttribute(k))),vertices[index]);
  }
  const values = {hp:88,spatk:34,spdef:50,spd:69,def:12,atk:0};
  patch({values});
  assert.equal(groups[0].querySelector('text:last-child').getAttribute('fill'),'#B44304');
  patch({values,size:240,variant:'dark',activeKey:'hp',onSelectAxis:k=>selected.push(k)});
  assert.equal(outer.getAttribute('fill'),'url(#radarFillBlue)');
  assert.equal(groups[0].querySelector('rect').getAttribute('fill'),'#FDE047');
  assert.equal(groups[0].querySelector('circle').getAttribute('r'),'5.5');
  assert.equal(groups[1].querySelector('circle').getAttribute('r'),'4.2');
  expectRender(one('svg'), '61f9146e728d4f37dd8a7bf8a502b4eb6cd440d3dd2292547ed383e33c570236', 'interactive dark radar');
  assert.deepEqual(groups.map(el=>el.textContent), ['体力88','特攻34','特防50','速度69','防御12','攻击0']);
  const fire = (i,name) => act(()=>{groups[i].dispatchEvent(new MouseEvent(name,{bubbles:true}));});
  fire(0,'click');
  fire(1,'mouseover');
  fire(1,'mouseout');
  for(const i of [1,2,3,4,5]) fire(i,'click');
  assert.deepEqual(selected,[null,'spatk',null,'spatk','spdef','spd','def','atk']);
});
