import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getEventListeners } from 'node:events';
import { act, clock, mount, unmount } from '../dom.mjs';
import { fresh, text, tick } from './kit.mjs';
import { settle } from './actions.mjs';
import { configuredModule, moduleUrl } from '../media/load-router.mjs';
import { BYTES, MEDIA, READY, entry, manifest, moon, payload } from '../media/site.mjs';
import { child } from '../ui/app-boundary.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { WorldMultiplayerClient } from '../../../src/engine/multiplayer.ts';
import { clearAssetCache, getAssetCacheSignal } from '../../../src/engine/assetPreloader.ts';
import '../../../src/components/QuizAndMuseumModals.tsx';

const screens = Object.fromEntries(['EntryScreens','WorldStage','HomeHud','AssetLoadingScreen']
  .map(name => ['./components/' + name + '.tsx','../ui/app-boundary.mjs']));
const { default:App } = await configuredModule(moduleUrl('../../../src/App.tsx'),
  { VITE_PROD_LOCKDOWN:'1' }, screens);
const curtain = () => Boolean(document.querySelector('[data-child="resources"]'));
const listeners = signal => getEventListeners(signal, 'abort').length;
const press = async callback => { await act(async () => { await callback(); }); await tick(); };

async function session(t, preview = false) {
  const advance = clock(t);
  const save = fresh();
  Object.assign(save.flags, { tutorialStep:6, skipGuides:true, xiaowuWarmupDone:true });
  const user = { id:321, username:'island-test', displayName:'旅人', quwanId:'999001' };
  const server = '0001 源深镇';
  const slots = [{ slotIndex:0, version:7, playerName:save.playerName, serverName:server,
    mapId:save.mapId, starterId:save.starterId, pearls:save.pearls, badgeCount:0, updatedAt:save.updatedAt },null,null];
  const transfers = [];
  const queue = [];
  const result = { advance, transfers, queue, opens:0 };
  // Deleting a named cache detaches existing handles. A late put can resolve
  // on the old handle while the replacement cache still contains no entries.
  let files = new Set();
  const caches = {
    keys:async () => [MEDIA],
    delete:async () => { files = new Set(); return true; },
    async open() {
      ++result.opens;
      const store = files;
      return {
        keys:async () => [...store].map(url => ({ url })),
        async put(req) {
          if (req.url === new URL(moon, location.href).href) {
            transfers.push(req.url);
            if (queue.length) await queue.shift().promise;
          }
          store.add(req.url);
        },
      };
    },
  };
  Object.assign(window, {
    innerWidth:1280, innerHeight:720, requestIdleCallback:() => 1, cancelIdleCallback:() => {},
    matchMedia:() => ({ matches:false, addEventListener(){}, removeEventListener(){} }),
    caches,
  });
  for (const name of ['playSfx','playBgm','unlock']) t.mock.method(audio,name,() => false);
  for (const name of ['connect','setPresence']) t.mock.method(WorldMultiplayerClient.prototype,name,() => {});
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.startsWith('./assets-manifest.json')) {
      if (result.manifest) return result.manifest.promise;
      return Response.json(manifest([entry(moon)]));
    }
    if (url.startsWith('./assets/')) return payload();
    if (url === '/api/auth/me') return Response.json({ authenticated:true, user, slots });
    if (url === '/api/save/0') return Response.json({ slotIndex:0, save, version:7, updatedAt:save.updatedAt });
    if (url.includes('mails')) return Response.json({ mails:[],items:[] });
    return Response.json({ ok:true, slots, items:[], events:[], timers:[], activities:{}, unreadCount:0 });
  });
  await clearAssetCache();
  t.after(() => { unmount(); delete window.caches; });
  if (preview) {
    // A local review starts inside the cottage, without a preceding load gate.
    const env = { VITE_PROD_LOCKDOWN:'0' };
    const review = moduleUrl('../../../src/utils/reviewSandbox.ts');
    await configuredModule(review, env);
    const local = await configuredModule(moduleUrl('../../../src/App.tsx'), env,
      { ...screens, './utils/reviewSandbox.ts':review });
    window.history.replaceState(null, '', '/?reviewNode=home_iv');
    t.after(() => window.history.replaceState(null, '', '/'));
    mount(local.default);
    await tick();
    return result;
  }
  mount(App);
  await tick();
  await press(() => child.splash.onStart());
  await press(() => child.login.onSelectSlot(0));
  await press(() => child.server.onConfirm(server));
  assert.equal(listeners(getAssetCacheSignal()), 0, 'ordinary entry has no manual download listener');
  advance(250);
  await tick();
  assert.ok(document.querySelector('[data-child="home"]'));
  assert.equal(curtain(), false);
  return result;
}

async function settings() {
  await press(() => child.home.onOpenModal({ kind:'settings' }));
  const summary = document.querySelector('details summary');
  assert.ok(summary);
  await press(() => summary.click());
}

test('clearing a busy manual download removes its curtain and blocks stale completion', async t => {
  const b = await session(t);
  const pending = Promise.withResolvers();
  b.queue.push(pending);
  const signal = getAssetCacheSignal();
  await settings();
  await settle('预下全量资源');
  assert.equal(b.transfers.length, 1);
  assert.equal(curtain(), true);
  assert.equal(listeners(signal), 1);
  await settings();
  await settle('清理本地图');
  assert.equal(signal.aborted, true);
  assert.equal(listeners(signal), 0);
  assert.equal(curtain(), false);
  await press(() => pending.resolve());
  b.advance(2400);
  await tick();
  assert.equal(localStorage.getItem(READY), null);
  assert.equal(localStorage.getItem(BYTES), null);
  assert.equal(b.transfers.length, 1, 'clearing must not start an automatic replacement download');
  assert.doesNotMatch(text(), /全部离线资源已保存到本地/);
});

test('an uninterrupted entry can still warm the missing pack in the background', async t => {
  const b = await session(t);
  b.advance(1799);
  await tick();
  assert.equal(b.transfers.length, 0);
  b.advance(1);
  await tick();
  assert.equal(b.transfers.length, 1);
  assert.equal(JSON.parse(localStorage.getItem(READY)).multiplayer, 'test-5');
});

test('an old cache write cannot dismiss the new manual download before the retry finishes', async t => {
  const b = await session(t);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  b.queue.push(first, second);
  await settings();
  await settle('预下全量资源');
  await settings();
  await settle('清理本地图');
  const signal = getAssetCacheSignal();
  assert.equal(listeners(signal), 0);
  await settle('预下全量资源');
  assert.equal(b.transfers.length, 2);
  assert.equal(listeners(signal), 1);
  await press(() => first.resolve());
  b.advance(300);
  assert.equal(curtain(), true, 'the earlier task cannot dismiss the new curtain');
  assert.equal(localStorage.getItem(READY), null);
  await press(() => second.resolve());
  b.advance(220);
  await tick();
  assert.equal(curtain(), false);
  assert.equal(listeners(signal), 0, 'a successful download removes its cancellation listener');
  assert.match(text(), /全部离线资源已保存到本地/);
  assert.deepEqual(JSON.parse(localStorage.getItem(READY)), { boot:'test-5', multiplayer:'test-5' });
  b.advance(2500);
  await tick();
  assert.equal(b.transfers.length, 2);
});

test('clearing after the last write also cancels the delayed success receipt', async t => {
  const b = await session(t);
  await settings();
  await settle('预下全量资源');
  assert.equal(curtain(), true);
  assert.equal(JSON.parse(localStorage.getItem(READY)).multiplayer, 'test-5');
  b.advance(219);
  await settings();
  await settle('清理本地图');
  b.advance(1);
  await tick();
  assert.equal(curtain(), false);
  assert.doesNotMatch(text(), /全部离线资源已保存到本地/);
  assert.equal(localStorage.getItem(READY), null);
  assert.equal(localStorage.getItem(BYTES), null);
});

test('a late manifest cannot start another transfer after the download was cleared', async t => {
  const b = await session(t);
  await settings();
  await press(clearAssetCache);
  const before = b.opens;
  b.manifest = Promise.withResolvers();
  await settle('预下全量资源');
  assert.equal(curtain(), true);
  await press(clearAssetCache);
  await press(() => b.manifest.resolve(Response.json(manifest([entry(moon)]))));
  assert.equal(curtain(), false);
  assert.equal(b.opens, before);
  assert.equal(b.transfers.length, 0);
  assert.equal(localStorage.getItem(READY), null);
  assert.doesNotMatch(text(), /全部离线资源已保存到本地/);
});

test('replacing a pending download and unmounting the shell release all cancellation listeners', async t => {
  const b = await session(t);
  const signal = getAssetCacheSignal();
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  b.queue.push(first, second);
  for (const count of [1,2]) {
    await settings();
    await settle('预下全量资源');
    assert.equal(b.transfers.length, count);
    assert.equal(listeners(signal), 1);
  }
  unmount();
  assert.equal(listeners(signal), 0);
  first.resolve();
  second.resolve();
  await tick();
  assert.equal(signal.aborted, false);
});

test('a direct cottage preview has no prior controller and can still start its idle preload', async t => {
  const b = await session(t, true);
  assert.ok(document.querySelector('[data-child="home"]'));
  b.advance(1800);
  await tick();
  assert.equal(b.transfers.length, 1);
  assert.equal(JSON.parse(localStorage.getItem(READY)).multiplayer, 'test-5');
});
