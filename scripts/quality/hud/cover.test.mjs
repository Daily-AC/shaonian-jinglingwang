import { expectRender } from '../rendered.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, clock, key, label, mount, one, unmount } from '../dom.mjs';
import { SplashScreen } from '../../../src/components/splash/SplashScreenPsd.tsx';
import { SPLASH_BOOT_ASSET_PATHS } from '../../../src/engine/assetPreloader.ts';
import { audio } from '../../../src/engine/audio.ts';

const read = (el, attr) => el.getAttribute(attr);
const error = img => act(() => img.dispatchEvent(new Event('error')));
const pending = () => all('[role=progressbar]').length;

function cover(t, { tools = false, slow = false, platform = 'Linux', props = {} } = {}) {
  const location = window.location.href;
  window.history.replaceState(null, '', tools ? '/?splashTools=1' : '/');
  const originalImage = globalThis.Image;
  const requests = [];
  globalThis.Image = class {
    constructor() { requests.push(this); }
    complete = !slow;
    naturalWidth = slow ? 0 : 128;
  };
  t.after(() => {
    globalThis.Image = originalImage;
    window.history.replaceState(null, '', location);
  });
  t.mock.method(HTMLCanvasElement.prototype, 'getContext', () => null);
  const sounds = [];
  const actions = [];
  t.mock.method(audio, 'playSfx', sound => sounds.push(sound));
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
  t.after(() => { delete navigator.platform; });
  const advance = clock(t);
  const on = name => () => actions.push(name);
  const change = mount(SplashScreen, {
    onStart: on('start'), onRegister: on('register'), onOpenPrologue: on('intro'),
    onOpenUpdates: on('news'), onToggleMute: on('sound'), onToggleFullscreen: on('fullscreen'),
    isFullscreen: false, muted: false, ...props,
  });
  return { actions, sounds, change, requests, advance };
}

test('both chapter images render and may fail independently without losing the start or news controls', async t => {
  const { actions, sounds, change, requests } = cover(t);
  assert.equal(pending(), 0);
  assert.deepEqual(requests.map(img => img.src), SPLASH_BOOT_ASSET_PATHS);
  assert.ok(requests.every(img => img.decoding === 'async'));
  assert.equal(one('.spsd-root').dataset.splashMode, 'windchime');
  const bg = one('.spsd-layer.spsd-layer-bg');
  const poster = one('.spsd-layer-bg img.spsd-layer-img');
  assert.equal(read(poster, 'src'), './assets/ui/festival-poster.webp');
  assert.equal(poster.alt, '风铃街的夏夜，咕噜带着星光飞向训练师');
  assert.equal(poster.draggable, false);
  assert.equal(bg.style.left, '0%');
  assert.equal(bg.style.top, '0%');
  assert.equal(bg.style.width, '100%');
  assert.equal(bg.style.height, '100%');
  const title = one('.spsd-layer.spsd-festival-title .spsd-layer-promo-inner img');
  assert.equal(read(title, 'src'), './assets/ui/festival-lettering.webp');
  assert.equal(title.alt, '春雷灯会');
  assert.equal(title.draggable, false);
  const news = label('查看春雷灯会更新');
  assert.equal(news.className, 'spsd-festival-about');
  assert.equal(news.type, 'button');
  assert.equal(news.textContent, '首次收服后，点亮街灯 查看玩法');
  assert.equal(news.querySelector('span').textContent, '查看玩法');
  assert.equal(all('.spsd-top-bar-tools').length, 0);
  assert.equal(all('.spsd-notice-item').length, 8);
  expectRender(one('.spsd-root'), '63a65639b96dc76e0108e6de020370f1346a3f4eb9369bdcb29a8f4029101770', 'festival artwork and five entry controls');
  assert.deepEqual(all('[data-psd-widget]').map(b => b.ariaLabel),
    ['收藏游戏', '桌面图标', '开始游戏', '注册账号', '家长须知']);
  await error(title);
  assert.equal(one('.spsd-festival-title strong').textContent, '春雷灯会');
  assert.equal(all('.spsd-festival-title img').length, 0);
  assert.equal(poster.isConnected, true);
  expectRender(one('.spsd-root'), 'b58bd9dc7f19d75fcb951fb5daf213e25e2e8302628918fc82023a9857a97fd2', 'title illustration unavailable');
  await error(poster);
  assert.equal(bg.querySelectorAll('img').length, 0);
  expectRender(one('.spsd-root'), 'f8c1e9d5f62c37d956c0bc8c542ccf878724e24d1a7a404cbb787247f2d62fa4', 'poster unavailable with functional entry controls');
  assert.equal(one('.spsd-festival-title strong').textContent, '春雷灯会');
  for (const img of all('.spsd-root img')) {
    await error(img);
    assert.equal(img.dataset.cdnFallbackApplied, '1');
  }
  await click(news);
  assert.equal(sounds.pop(), 'pageFlip');
  await click(label('开始游戏'));
  await click(label('注册账号'));
  change({ onRegister: undefined, onOpenUpdates: undefined });
  assert.equal(all('.spsd-festival-about').length, 0);
  await click(label('注册账号'));
  assert.deepEqual(actions, ['news','start','register','start']);
});

test('the utility row replaces the chapter prompt and handles replay, sound and fullscreen', async t => {
  const { actions, change } = cover(t, { tools: true });
  assert.equal(all('.spsd-festival-about').length, 0);
  assert.equal(all('.spsd-top-bar-tools').length, 1);
  for (const name of ['开场动画','更新公告','静音','全屏']) await click(label(name));
  change({ onReplayPrologue: () => actions.push('replay'), isFullscreen: true, muted: true });
  expectRender(one('.spsd-top-bar-tools'), 'c8193773666999e2d828587222243a23612f058e1205e33e20b6acde828b74fb', 'muted fullscreen tools');
  for (const name of ['开场动画','开启声音','退出全屏']) await click(label(name));
  assert.deepEqual(actions, ['intro','news','sound','fullscreen','replay','sound','fullscreen']);
  change({ onReplayPrologue: undefined, onOpenPrologue: undefined, onOpenUpdates: undefined });
  assert.equal(all('.spsd-top-bar-tools button').length, 2);
});

test('slow or failed image loads count once; only the last decode removes the curtain', async t => {
  const { requests } = cover(t, { slow: true });
  const progress = () => one('[role=progressbar][aria-label="正在加载趣丸岛首页"]');
  assert.equal(progress().ariaValueNow, '0');
  assert.equal(requests.length, 13);
  await act(async () => {
    requests[0].onerror();
    requests[0].onerror();
    requests[1].decode = async () => { throw Error('unsupported'); };
    requests[1].onload();
  });
  assert.equal(progress().ariaValueNow, '15');
  const blocker = Promise.withResolvers();
  requests.at(-1).decode = () => blocker.promise;
  await act(async () => { for (const img of requests.slice(2)) img.onload(); });
  assert.equal(progress().ariaValueNow, '92');
  await act(async () => blocker.resolve());
  assert.equal(pending(), 0);
});

test('the launch deadline releases entry at six seconds and ignores late network callbacks', async t => {
  const { actions, requests, advance } = cover(t, { slow: true });
  await advance(5999);
  assert.equal(pending(), 1);
  await advance(1);
  assert.equal(pending(), 0);
  await act(async () => { requests[0].onerror(); });
  await click(label('开始游戏'));
  assert.deepEqual(actions, ['start']);
  unmount();
  await act(async () => { requests[1].onload(); });
  assert.equal(all('.spsd-root').length, 0);
});

test('pointer movement remains bounded, touch stays still and leaving restores neutral focus', t => {
  cover(t);
  const screen = one('.spsd-root');
  const start = label('开始游戏');
  const coords = () => ['--spsd-px','--spsd-py'].map(name => screen.style.getPropertyValue(name));
  const move = (x, y, pointerType = 'mouse') => act(() => screen.dispatchEvent(new PointerEvent('pointermove', {
    bubbles: true, clientX: x, clientY: y, pointerType,
  })));
  move(50, 40);
  assert.deepEqual(coords(), ['', '']);
  t.mock.method(screen, 'getBoundingClientRect', () => ({ left: 20, top: 10, width: 400, height: 200 }));
  move(320, 60);
  assert.deepEqual(coords(), ['0.500','-0.500']);
  move(420, 210, 'touch');
  assert.deepEqual(coords(), ['0.500','-0.500']);
  move(-3, 260);
  assert.deepEqual(coords(), ['-1.000','1.000']);
  act(() => start.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
  act(() => start.dispatchEvent(new PointerEvent('pointerout', { bubbles: true })));
  assert.deepEqual(coords(), ['0','0']);
});

test('popovers handle repeated selections, Escape and clicks outside their content', async t => {
  const { change } = cover(t, { platform: 'MacIntel', props: { initialInfoOpen: 'fav' } });
  assert.equal(one('.spsd-kbd').textContent, '⌘ Cmd');
  assert.equal(label('收藏游戏').ariaPressed, 'true');
  expectRender(one('[role=dialog]'), '4005f796b3055a2fa3297a64c181a9709b6f4764d6ab32771b3d1e106e418d9e', 'Mac favorite shortcut guidance');
  await click(one('[role=dialog]'));
  assert.equal(all('[role=dialog]').length, 1);
  await click(label('关闭收藏提示'));
  await click(label('收藏游戏'));
  await click(label('我知道了'));
  await click(label('收藏游戏'));
  await click(label('收藏游戏'));
  assert.equal(all('[role=dialog]').length, 0);
  await click(label('桌面图标'));
  assert.equal(all('.spsd-popover-steps li').length, 3);
  expectRender(one('[role=dialog]'), '2b7f55b4ba9fe3acb0eced17689d2fedb0a0666b17eb8f410841e770f206094e', 'manual installation guidance');
  await click(label('关闭桌面图标提示'));
  await click(label('桌面图标'));
  await click('.spsd-root');
  assert.equal(all('[role=dialog]').length, 0);
  change({ initialInfoOpen: 'parents' });
  assert.equal(all('.spsd-modal-list li').length, 4);
  expectRender(one('.spsd-modal-shell'), 'd24288e2b1edb80dfb5b169411cbc45c7f9328f93dc033fd5e5fc504b40ec746', 'parent notice and controls');
  assert.match(one('.spsd-modal-list').textContent, /游戏内无充值扣费/);
  assert.match(one('.spsd-modal-list').textContent, /30 分钟/);
  await click('.spsd-modal-shell');
  assert.equal(all('[role=dialog]').length, 1);
  await click(label('关闭家长须知'));
  await click(label('家长须知'));
  await click('.spsd-modal-scrim');
  await click(label('家长须知'));
  await click(label('我知道了'));
  await click(label('家长须知'));
  key('Enter');
  assert.equal(all('[role=dialog]').length, 1);
  key('Escape');
  assert.equal(all('[role=dialog]').length, 0);
});

function fakeShortcut(t) {
  const blobs = [];
  const links = [];
  const revoked = [];
  t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:local-fixture'; });
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () {
    links.push([this.download, this.href, this.isConnected]);
  });
  return { blobs, links, revoked };
}

test('desktop shortcut creation never opens an external link and frees its temporary URL', async t => {
  const { advance } = cover(t);
  const { links, blobs, revoked } = fakeShortcut(t);
  await click(label('收藏游戏'));
  assert.equal(one('.spsd-kbd').textContent, 'Ctrl');
  await click(label('桌面图标'));
  await click(label('保存桌面快捷方式'));
  assert.deepEqual(links, [['少年精灵王.url','blob:local-fixture',true]]);
  assert.equal(blobs[0].type, 'application/octet-stream');
  assert.equal(await blobs[0].text(), '[InternetShortcut]\r\nURL=http://127.0.0.1/\r\n');
  assert.equal(all('a[download]').length, 0);
  expectRender(one('[role=dialog]'), 'd3cc41c7cb0c814de84e4f449ed8face0bca30af83a3682fa3816898f6b9b24c', 'downloaded shortcut feedback');
  assert.match(one('.spsd-popover-body').textContent, /拖到桌面/);
  assert.deepEqual(revoked, []);
  await advance(1000);
  assert.deepEqual(revoked, ['blob:local-fixture']);
});

for (const outcome of ['dismissed','unavailable','accepted']) {
  test('in-memory install prompt: ' + outcome, async t => {
    const { links } = fakeShortcut(t);
    const offer = new Event('beforeinstallprompt', { cancelable: true });
    let attempts = 0;
    offer.prompt = async () => {
      ++attempts;
      if (outcome === 'unavailable') throw Error('unsupported in-app browser');
    };
    offer.userChoice = Promise.resolve({ outcome, platform: 'web' });
    window.dispatchEvent(offer);
    assert.equal(offer.defaultPrevented, true);
    cover(t);
    await click(label('桌面图标'));
    await click(label('立即添加到桌面'));
    assert.equal(attempts, 1);
    assert.equal(links.length, outcome === 'unavailable' ? 1 : 0);
    const text = one('.spsd-popover-body').textContent;
    if (outcome === 'accepted') assert.match(text, /已添加到桌面/);
    if (outcome === 'unavailable') assert.match(text, /已为你保存/);
    if (outcome === 'dismissed') assert.equal(all('.spsd-popover-steps li').length, 3);
  });
}

test('the safe interval expiring after a complete first paint never reinstates a loading screen', t => {
  const { advance, requests } = cover(t);
  assert.ok(requests.length > 0);
  assert.equal(pending(), 0);
  const screen = one('.spsd-root');
  advance(6000);
  assert.equal(pending(), 0);
  assert.equal(one('.spsd-root') === screen, true);
});

test('an empty optional cover pack lets the player continue without an image request', async t => {
  const keep = [...SPLASH_BOOT_ASSET_PATHS];
  try {
    SPLASH_BOOT_ASSET_PATHS.length = 0;
    const { actions, requests } = cover(t);
    assert.equal(pending(), 0);
    assert.deepEqual(requests, []);
    await click(label('开始游戏'));
    assert.deepEqual(actions, ['start']);
  } finally {
    SPLASH_BOOT_ASSET_PATHS.push(...keep);
  }
});

test('missing platform information falls back to the user agent and then the default keyboard', t => {
  const host = globalThis.navigator;
  t.mock.method(HTMLCanvasElement.prototype, 'getContext', () => null);
  try {
    for (const [agent, expected] of [[{ userAgent:'Sample iPad' },'⌘ Cmd'], [{},'Ctrl'], [undefined,'Ctrl']]) {
      globalThis.navigator = agent;
      mount(SplashScreen, { initialInfoOpen:'fav', onStart(){}, muted:true });
      assert.equal(one('.spsd-kbd').textContent, expected);
      unmount();
    }
  } finally { globalThis.navigator = host; }
});

test('a desktop shortcut made on a page without a location uses an HTTPS landing page', async t => {
  cover(t, { props:{ initialInfoOpen:'desktop' } });
  const { blobs, links } = fakeShortcut(t);
  const host = globalThis.window;
  try {
    globalThis.window = Object.create(host, { location:{ value:{} } });
    await click(label('保存桌面快捷方式'));
  } finally { globalThis.window = host; }
  assert.equal(links.length, 1);
  const url = new URL((await blobs[0].text()).split('URL=')[1].trim());
  assert.equal(url.protocol, 'https:');
  assert.equal(url.pathname, '/');
});
test('a disconnected cover handles pointer events without waking canvas animation', async t => {
  const { createElement } = await import('react');
  const { create } = await import('react-test-renderer');
  const request = t.mock.method(window, 'requestAnimationFrame', () => 1);
  let bare;
  act(() => { bare = create(createElement(SplashScreen, {
    initialInfoOpen:'fav', onStart(){}, muted:true,
  })); });
  try {
    const stage = bare.root.findByProps({ 'data-splash-mode':'windchime' });
    assert.doesNotThrow(() => stage.props.onPointerMove({ pointerType:'mouse' }));
    assert.doesNotThrow(() => stage.props.onPointerLeave());
    assert.equal(window.__SNJLW_SPLASH_FX__, undefined);
    assert.equal(request.mock.callCount(), 0);
  } finally {
    act(() => bare.unmount());
  }
});
