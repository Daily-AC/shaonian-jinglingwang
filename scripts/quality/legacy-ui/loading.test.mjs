import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, clock, mount, one, unmount } from '../dom.mjs';
import { button, choose, findButton, game, text, tick } from '../menus/kit.mjs';
import { settle } from '../menus/actions.mjs';
import { AssetLoadingScreen, MobilePortraitBar, QuwanLoadingStage } from '../../../src/components/AssetLoadingScreen.tsx';
import { audio } from '../../../src/engine/audio.ts';

const pills = () => all('.f13w-telemetry-pill').map(el => el.textContent);
const progress = () => one('[role=progressbar]');

test('whole orb lighting, charging and the accessible percentage agree at both ends of the bar', t => {
  clock(t);
  const update = mount(QuwanLoadingStage, {title:'小屋', percent:0});
  const bar = progress();
  assert.equal(bar.ariaLabel, '小屋');
  assert.equal(bar.ariaValueMin, '0');
  assert.equal(bar.ariaValueMax, '100');
  assert.equal(bar.style.zIndex, '');
  assert.equal(one('.f13w-load-brand span').textContent, '趣丸岛航线加载中');
  assert.match(one('.f13w-load-bg').src, /loading_panorama_bg\.c58961a9\.jpg$/);
  assert.equal(all('.f13w-load-sub').length, 0);
  for (const [percent, expected, lit, charging] of [
    [-50,0,0,0], [NaN,0,0,0], [Infinity,0,0,0], [0,0,0,0], [0.1,0,0,1],
    [11,11,0,1], [11.5,12,1,1], [50,50,4,1], [99.49,99,8,1], [99.5,100,9,0], [150,100,9,0],
  ]) {
    update({percent});
    assert.equal(bar.ariaValueNow, String(expected));
    assert.equal(one('.f13w-load-pct').textContent, expected + '%');
    assert.equal(one('.f13w-9ball-dock').dataset.progress, String(expected));
    assert.equal(all('.f13w-ball-slot').length, 9);
    assert.equal(all('.f13w-ball-slot--lit .f13w-ball-spark').length, lit);
    assert.equal(all('.f13w-ball-slot--charging').length, charging);
    if (charging) assert.ok(all('.f13w-ball-slot')[lit].classList.contains('f13w-ball-slot--charging'));
  }
});

test('a burst stays at the chosen star, a replacement arrives later, and tips rotate independently', async t => {
  const b = game(t);
  const later = t.mock.method(window,'clearTimeout');
  const stop = t.mock.method(window,'clearInterval');
  mount(QuwanLoadingStage,{title:'启程',percent:45,tips:['一','二','三'],zIndex:73});
  const stars = () => all('button[aria-label="点亮星光球"]');
  const tip = () => one('.f13w-tip-text').textContent;
  assert.equal(progress().style.zIndex, '73');
  assert.equal(tip(), '一');
  expectRender(progress(), 'c487cba7c618126bbaf1a0aeb58d78f7809a8f623a368d5ac8d4070f69758f7d', 'first loading frame');
  assert.equal(stars().length, 5);
  assert.equal(one('.f13w-sky-score span').textContent, '点一点空中的星光球吧');
  const point = el => [el.style.left,el.style.top];
  const first = point(stars()[0]);
  assert.deepEqual(first,['14%','26%']);
  t.mock.method(Math,'random',()=>0.25);
  await click(stars()[0]);
  assert.deepEqual(b.effects, ['coin']);
  assert.equal(stars().length, 4);
  assert.deepEqual(point(one('.f13w-sky-burst')), first);
  assert.equal(one('.f13w-sky-score span').textContent, '已点亮星光 × 1');
  expectRender(one('.f13w-sky-layer'), 'fd786296a5348964130f43fa17f1a3f7e88dd2e5d60388c524c164778a492604', 'single collected star');
  b.advance(579);
  assert.equal(all('.f13w-sky-burst').length,1);
  b.advance(1);
  assert.equal(all('.f13w-sky-burst').length,0);
  b.advance(369);
  assert.equal(stars().length,4);
  b.advance(1);
  assert.equal(stars().length,5);
  assert.deepEqual(point(stars().at(-1)), ['30%','20%']);
  assert.ok(stars().at(-1).classList.contains('f13w-sky-orb--gold'));
  assert.equal(stars().at(-1).style.animationDelay,'0.35s');
  b.advance(2849);
  assert.equal(tip(),'一');
  b.advance(1);
  assert.equal(tip(),'二');
  b.advance(3800);
  assert.equal(tip(),'三');
  b.advance(3800);
  assert.equal(tip(),'一');
  await click(stars()[0]);
  await click(stars()[0]);
  assert.equal(all('.f13w-sky-burst').length,2);
  assert.equal(one('.f13w-sky-score span').textContent,'已点亮星光 × 3');
  assert.equal(progress().ariaValueNow,'45');
  unmount();
  assert.equal(stop.mock.callCount(),1);
  assert.equal(later.mock.callCount(),6);
  b.advance(5000);
  assert.equal(stars().length,0);
});

test('route and byte readouts clamp invalid amounts and distinguish network traffic from cache hits', async t => {
  clock(t);
  const update = mount(AssetLoadingScreen, { title:'上岛', percent:10 });
  await tick();
  const meta = () => all('.v2-ld-status-meta').map(n => n.textContent).join(' | ');
  assert.equal(one('[data-testid="v2-loading-status"]').textContent, '上岛');
  assert.equal(one('[data-testid="v2-loading-percent"]').textContent, '10%');
  assert.equal(meta(), '');
  update({ doneFiles:4, totalFiles:0, cachedHits:4, speedBps:0 });
  assert.equal(meta(), '');
  update({ totalFiles:10, doneFiles:7, cachedHits:6, downloadedBytes:524288, totalBytes:1048576, mirrorLabel:'测试线路', speedBps:1048576 });
  assert.match(meta(), /文件 7\/10 · 缓存 6/);
  assert.match(meta(), /0\.5 \/ 1\.0 MB/);
  assert.match(meta(), /测试线路/);
  assert.match(meta(), /1\.0 MB\/s/);
  update({ originOnly:true, isMultiplayerGate:true, subtitle:'正在同步', speedBps:1024 });
  assert.match(meta(), /正在同步/);
  assert.match(meta(), /多人广场/);
  assert.match(meta(), /直连源/);
  assert.match(meta(), /1 KB\/s/);
  for (const speedBps of [-1,0,Number.NaN,Infinity]) {
    update({ speedBps });
    assert.doesNotMatch(meta(), /\/s/);
  }
});

test('a partial failure offers only supported recovery paths and does not dismiss progress on its own', async t => {
  clock(t);
  const retry=t.mock.fn(), enter=t.mock.fn();
  const update=mount(AssetLoadingScreen, {title:'网速较慢',percent:80,failedCount:3});
  await tick();
  assert.equal(all('[data-testid="v2-loading-error-actions"]').length, 0);
  update({onRetry:retry});
  assert.equal(all('[data-testid="v2-loading-error-actions"] button').length,1);
  assert.match(text(), /3 项失败/);
  await choose('重试');
  update({onContinueAnyway:enter});
  assert.equal(all('[data-testid="v2-loading-error-actions"] button').length,2);
  update({onRetry:undefined});
  assert.ok(!findButton('重试'));
  await choose('继续进入');
  assert.equal(retry.mock.callCount(),1);
  assert.equal(enter.mock.callCount(),1);
  update({onContinueAnyway:undefined,failedCount:0});
  assert.equal(all('[data-testid="v2-loading-error-actions"]').length,0);
});

test('portrait guidance, a denied offer and standalone installation use only in-memory browser events', async t => {
  const dismiss=t.mock.fn(), fullscreen=t.mock.fn();
  const patch=mount(MobilePortraitBar,{onEnterLandscapeFullscreen:fullscreen});
  assert.equal(one('[role=region]').ariaLabel,'横屏游玩提示');
  assert.equal(one('.mob-gh-portrait-wrap').className,'mob-gh-portrait-wrap');
  assert.match(text(),/横过来玩画面大 2 倍/);
  await choose('全屏横屏');
  assert.equal(fullscreen.mock.callCount(),1);
  assert.ok(!findButton('收起横屏提示'));
  patch({onDismiss:dismiss, buttonLabel:'旋转', message:'横屏更加清楚',className:'mini'});
  assert.equal(one('.mini .mob-gh-portrait-text').textContent,'横屏更加清楚');
  assert.equal(one('.mob-gh-portrait-actions--grid .mob-gh-portrait-btn').textContent,'旋转');
  const save=button('存到桌面');
  assert.equal(save.querySelector('path').getAttribute('stroke'),'#FFFDF2');
  await choose('收起横屏提示');
  await choose('存到桌面');
  assert.equal(save.ariaExpanded,'true');
  assert.equal(one('[role=note]').ariaLabel,'添加到桌面步骤');
  expectRender(one('[role=region]'), 'f64778d1fc8ac9824afd0abbf01be7a456181af8e96f2fb01ed9b920107222ed', 'desktop installation instructions');
  assert.deepEqual(all('.mob-gh-install-num').map(node=>node.textContent), ['1','2','3']);
  await choose('关闭添加步骤');
  assert.equal(save.ariaExpanded,'false');
  await choose('存到桌面');
  await choose('存到桌面');
  assert.equal(all('[role=note]').length,0);
  const offer = async (broken) => {
    const e = new Event('beforeinstallprompt',{ cancelable:true });
    e.prompt = t.mock.fn(async () => { if (broken) throw Error('unavailable'); });
    e.userChoice = Promise.resolve({outcome:'dismissed',platform:'web'});
    act(() => { window.dispatchEvent(e); });
    assert.ok(e.defaultPrevented);
    await settle('存到桌面');
    assert.equal(e.prompt.mock.callCount(),1);
  };
  await offer(false);
  assert.equal(all('[role=note]').length,0);
  await offer(true);
  assert.equal(all('[role=note]').length,1);
  act(() => { window.dispatchEvent(new Event('appinstalled')); });
  assert.equal(all('[role=note]').length,0);
  assert.ok(!findButton('存到桌面'));
  assert.equal(all('.mob-gh-portrait-bar--dual, .mob-gh-portrait-actions--grid').length,0);
  assert.equal(one('.mob-gh-portrait-wrap > div').className,'mob-gh-portrait-bar');
  assert.equal(one('.mob-gh-portrait-actions').className,'mob-gh-portrait-actions');
  await choose('收起横屏提示');
  assert.equal(dismiss.mock.callCount(),2);
  patch({onDismiss:undefined});
  assert.ok(!findButton('收起横屏提示'));
});

test('all six loading hints remain readable as the player waits and replacing their list resets the rotation', t => {
  const advance=clock(t);
  const patch=mount(QuwanLoadingStage,{title:'候车',percent:2});
  const copy=()=>one('.f13w-tip-text').textContent;
  const first=copy();
  const hints=[];
  for(let i=0;i<6;i++){
    hints.push(copy());
    advance(3800);
  }
  assert.equal(copy(),first);
  assert.equal(new Set(hints).size,6);
  assert.ok(hints.every(line=>line.startsWith('小贴士：') && line.length>15));
  patch({tips:['A','B']});
  advance(3800);
  assert.equal(copy(),'B');
  advance(3800);
  assert.equal(copy(),'A');
});

test('overlapping sky bursts keep independent lifetimes and reappear in all three colors', async t=>{
  const b=game(t);
  t.mock.method(Math,'random',()=>0.875);
  mount(QuwanLoadingStage,{title:'星光',percent:30});
  const pop=()=>choose('点亮星光球');
  await pop();
  b.advance(100);
  await pop();
  b.advance(100);
  await pop();
  b.advance(380);
  assert.equal(all('.f13w-sky-burst').length,2);
  b.advance(100);
  assert.equal(all('.f13w-sky-burst').length,1);
  b.advance(500);
  assert.equal(all('.f13w-sky-burst').length,0);
  const latest=all('.f13w-sky-orb').slice(-3);
  assert.equal(latest.length,3);
  assert.deepEqual(latest.map(el=>[el.style.left,el.style.top]),Array(3).fill(['80%','33%']));
  assert.deepEqual(new Set(latest.map(el=>el.className)),new Set(['gold','ruby','aqua'].map(color=>'f13w-sky-orb f13w-sky-orb--'+color)));
  assert.equal(one('.f13w-sky-score span').textContent,'已点亮星光 × 3');
});

test('an origin-only route omits mirror label and ignores non-positive speed', async t=>{
  clock(t);
  const update=mount(AssetLoadingScreen,{title:'载入小屋',percent:10,totalFiles:9,doneFiles:1,cachedHits:0,
    originOnly:true,mirrorLabel:'外部镜像',speedBps:0});
  await tick();
  const meta = () => one('.v2-ld-status-meta').textContent;
  assert.match(meta(), /文件 1\/9 · 缓存 0/);
  assert.match(meta(), /直连源/);
  assert.doesNotMatch(meta(), /外部镜像/);
  assert.doesNotMatch(meta(), /\/s/);
  update({originOnly:false,mirrorLabel:'本地',speedBps:2048});
  assert.match(meta(), /本地 · 2 KB\/s/);
});

test('QuwanLoadingStage toggles and syncs audio mute state cleanly', async t => {
  t.after(() => { audio.setMuted(false); });
  audio.setMuted(false);
  game(t);
  mount(QuwanLoadingStage, { title: '启程', percent: 25 });
  const btn = () => one('[data-testid="f13w-loading-mute-toggle"]');
  assert.equal(btn().ariaLabel, '静音');
  assert.equal(btn().ariaPressed, 'false');
  await click(btn());
  assert.equal(audio.isMuted(), true);
  assert.equal(btn().ariaLabel, '开启声音');
  assert.equal(btn().ariaPressed, 'true');
  await click(btn());
  assert.equal(audio.isMuted(), false);
  assert.equal(btn().ariaPressed, 'false');
});
