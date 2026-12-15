import assert from 'node:assert/strict';
import { test } from 'node:test';
import { globals } from './globals.mjs';

let seq = 0;
const install = () => import('../../../src/utils/pwaInstall.ts?profile=' + (++seq));

function profile(t, { listeners = 'modern', ua = 'Desktop', platform = 'Linux', touches = 0 } = {}) {
  const hooks = new Map();
  const device = { userAgent: ua, platform, maxTouchPoints: touches };
  const doc = { referrer: '' };
  let nativeChange;
  const modes = new Set();
  const win = {
    addEventListener(name, listener) {
      assert.ok(!hooks.has(name), 'duplicate listener: ' + name);
      hooks.set(name, listener);
    },
    matchMedia(query) {
      if (listeners === 'throw') throw Error('Unsupported media query');
      const pair = { matches: modes.has(query) };
      if (listeners === 'modern') pair.addEventListener = (name, listener) => {
        assert.equal(name, 'change');
        if (query === '(display-mode: standalone)') nativeChange = listener;
      };
      if (listeners === 'legacy') pair.addListener = listener => {
        if (query === '(display-mode: standalone)') nativeChange = listener;
      };
      return pair;
    },
  };
  if (listeners === 'none') delete win.matchMedia;
  globals(t, { document: doc, window: win, navigator: device });
  return {
    hooks, device, doc, modes,
    change() { nativeChange(); },
    offer(outcome, prompt = async () => {}) {
      let prevented = 0;
      hooks.get('beforeinstallprompt')({
        preventDefault() { ++prevented; },
        prompt,
        userChoice: Promise.resolve({ outcome, platform: 'web' }),
      });
      assert.equal(prevented, 1);
    },
  };
}

test('outside a browser no listener or native prompt is required', async t => {
  globals(t, { navigator: undefined, window: undefined, document: undefined });
  const p = await install();
  assert.equal(p.isStandaloneDisplayMode(), false);
  assert.equal(p.detectHomeScreenGuideKind(), 'desktop_generic');
  p.initPwaInstallCapture();
  assert.equal(await p.triggerNativeInstallPrompt(), 'unavailable');
});

test('home-screen instructions distinguish in-app webviews, platforms, Safari and iPad desktop mode', async t => {
  const b = profile(t);
  const p = await install();
  const copy = {
    ios_safari: ['3 步存到苹果手机桌面', ['分享', '添加到主屏幕', '游戏图标'], '没有地址栏'],
    ios_other: ['把游戏存到手机桌面', ['分享', '添加到主屏幕', '开玩'], 'Safari'],
    inapp_browser: ['存到桌面全屏畅玩', ['在浏览器中打开', '系统浏览器', '添加到桌面'], '手机桌面图标'],
    android_generic: ['3 步存到手机桌面', ['菜单', '添加到桌面', '一键全屏'], '隐藏地址栏'],
    desktop_generic: ['存成桌面快捷方式', ['安装图标', '快捷方式', '双击'], '书签'],
  };
  const profiles = [
    ['Android', 'android_generic'], ['Mobile', 'android_generic'], ['HarmonyOS', 'android_generic'],
    ['iPhone Safari', 'ios_safari'], ['iPad Safari', 'ios_safari'], ['iPod safari', 'ios_safari'],
    ['iPhone', 'ios_other'], ['iPod Mobile Safari MicroMessenger', 'inapp_browser'],
    ['QQ/8', 'inapp_browser'], ['Tencent QQ', 'desktop_generic'],
    ['Macintosh Safari', 'ios_safari', 'MacIntel', 2],
    ['Macintosh Safari', 'desktop_generic', 'MacIntel', 1],
    ['Macintosh Safari', 'desktop_generic', 'Win32', 6],
    ['Mozilla', 'desktop_generic', undefined, undefined],
    [undefined, 'desktop_generic', undefined, undefined],
    ...['CriOS', 'FxiOS', 'EdgiOS', 'OPiOS', 'Quark', 'UCBrowser', 'baiduboxapp']
      .map(name => ['iPhone Mobile Safari ' + name, 'ios_other']),
  ];
  for (const [ua, kind, os, points] of profiles) {
    Object.assign(b.device, { userAgent: ua, platform: os, maxTouchPoints: points });
    const state = p.getPwaInstallState();
    assert.equal(state.guideKind, kind, ua);
    const [title, keys, tip] = copy[kind];
    assert.equal(state.guideTitle, title);
    assert.equal(state.guideSteps.length, 3);
    keys.forEach((phrase, index) => assert.ok(state.guideSteps[index].includes(phrase), ua));
    assert.ok(state.guideTip.includes(tip));
    assert.equal(state.isStandalone, false);
    assert.equal(state.canNativePrompt, false);
  }
});

test('standalone, fullscreen, the iOS flag and Android app referrers are independent signals', async t => {
  const b = profile(t);
  const p = await install();
  for (const mode of ['standalone', 'fullscreen']) {
    b.modes.add('(display-mode: ' + mode + ')');
    assert.equal(p.isStandaloneDisplayMode(), true);
    b.modes.clear();
    assert.equal(p.isStandaloneDisplayMode(), false);
  }
  b.device.standalone = 'true';
  assert.equal(p.isStandaloneDisplayMode(), false);
  b.device.standalone = true;
  assert.equal(p.isStandaloneDisplayMode(), true);
  b.device.standalone = false;
  b.doc.referrer = 'https://example.invalid/android-app://';
  assert.equal(p.isStandaloneDisplayMode(), false);
  b.doc.referrer = 'android-app://example';
  assert.equal(p.isStandaloneDisplayMode(), true);
  b.doc.referrer = undefined;
  assert.equal(p.isStandaloneDisplayMode(), false);
  delete globalThis.document;
  assert.equal(p.isStandaloneDisplayMode(), false);
});

for (const listeners of ['modern', 'legacy']) {
  test(listeners + ' display listener notifies subscribers and leaves a pending prompt usable on return', async t => {
    const b = profile(t, { listeners });
    const p = await install();
    assert.deepEqual([...b.hooks.keys()].sort(), ['appinstalled', 'beforeinstallprompt']);
    const updates = [];
    const offError = p.subscribePwaInstall(() => { throw Error('Closed subscriber'); });
    const off = p.subscribePwaInstall(s => updates.push([s.isStandalone, s.canNativePrompt]));
    p.initPwaInstallCapture();
    let shown = 0;
    b.offer('dismissed', async () => { ++shown; });
    assert.equal(shown, 0);
    b.modes.add('(display-mode: standalone)');
    b.change();
    b.modes.clear();
    b.change();
    assert.equal(await p.triggerNativeInstallPrompt(), 'dismissed');
    assert.equal(shown, 1);
    assert.equal(await p.triggerNativeInstallPrompt(), 'unavailable');
    assert.deepEqual(updates, [[false, true], [true, false], [false, true], [false, false]]);
    off();
    offError();
    b.offer('accepted');
    assert.equal(updates.length, 4);
    assert.equal(await p.triggerNativeInstallPrompt(), 'accepted');
    assert.equal(p.getPwaInstallState().isStandalone, true);
  });
}

for (const listeners of ['throw', 'none', 'unsupported']) {
  test('works with ' + listeners + ' matchMedia support and recognizes browser installation events', async t => {
    const b = profile(t, { listeners });
    const p = await install();
    let shown = 0;
    const states = [];
    p.subscribePwaInstall(s => states.push([s.isStandalone, s.canNativePrompt]));
    b.offer('dismissed', async () => { ++shown; });
    b.hooks.get('appinstalled')();
    assert.equal(await p.triggerNativeInstallPrompt(), 'accepted');
    assert.equal(shown, 0);
    assert.deepEqual(states, [[false, true], [true, false], [true, false]]);
  });
}

test('only one user gesture consumes a prompt, and browser errors never retain it', async t => {
  const b = profile(t);
  const p = await install();
  assert.equal(await p.triggerNativeInstallPrompt(), 'unavailable');
  b.offer('dismissed', () => Promise.reject(new Error('Unavailable browser UI')));
  assert.equal(await p.triggerNativeInstallPrompt(), 'unavailable');
  assert.equal(p.getPwaInstallState().canNativePrompt, false);
  const states = [];
  p.subscribePwaInstall(s => states.push([s.isStandalone, s.canNativePrompt]));
  let release;
  b.offer('accepted', () => new Promise(resolve => { release = resolve; }));
  const pending = p.triggerNativeInstallPrompt();
  assert.equal(await p.triggerNativeInstallPrompt(), 'unavailable');
  release();
  assert.equal(await pending, 'accepted');
  assert.deepEqual(states, [[false, true], [false, false], [true, false]]);
});

test('a standalone launch revokes a captured prompt even if display mode changes again', async t => {
  const b = profile(t);
  const p = await install();
  let shown = 0;
  b.offer('dismissed', () => { ++shown; });
  b.modes.add('(display-mode: fullscreen)');
  assert.equal(await p.triggerNativeInstallPrompt(), 'accepted');
  b.modes.clear();
  assert.equal(await p.triggerNativeInstallPrompt(), 'unavailable');
  assert.equal(shown, 0);
});

test('subscribing after a server-side import starts installation capture in the new browser context', async t => {
  const p = await install();
  const b = profile(t);
  const states = [];
  p.subscribePwaInstall(state => states.push(state.canNativePrompt));
  b.offer('dismissed');
  assert.deepEqual(states, [true]);
  let reads = 0;
  Object.defineProperty(b.device, 'userAgent', {
    get() { ++reads; return 'Mozilla/5.0 Android'; },
  });
  assert.equal(p.detectHomeScreenGuideKind(), 'android_generic');
  assert.equal(reads, 1, 'classify each guide from one navigator snapshot');
});
