import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { InlineSpinner, LazyModalLoadingOverlay } from '../../../src/components/InlineSpinner.tsx';
import { globals } from './globals.mjs';
import { moduleUrl } from './load-router.mjs';

const lazy = () => import(moduleUrl('../../../src/utils/lazyComponent.tsx'));
const Card = ({ title }) => h('strong', null, title);
const flush = () => new Promise(resolve => setImmediate(resolve));

function stage(t) {
  const dom = new JSDOM('<main></main>', { url: 'https://game.invalid/' });
  const { document, HTMLIFrameElement, HTMLElement } = dom.window;
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  const panel = document.querySelector('main');
  const timers = new Map();
  let tick = 0;
  let serial = 0;
  let reloads = 0;
  const win = {
    HTMLIFrameElement, HTMLElement, document,
    location: { reload() { ++reloads; } },
    setTimeout(callback, delay) {
      timers.set(++serial, { callback, due: tick + delay });
      return serial;
    },
    clearTimeout(id) {
      assert.ok(Number.isInteger(id) && id > 0 && id <= serial, 'only release an assigned timer');
      timers.delete(id);
    },
  };
  let root;
  t.after(async () => {
    if (root) await act(async () => { root.unmount(); });
    dom.window.close();
  });
  globals(t, { window: win, document, IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(panel);
  return {
    panel,
    reloadCount: () => reloads,
    render: element => act(async () => { root.render(element); }),
    delays: () => [...timers.values()].map(n => n.due - tick).sort((a, b) => a - b),
    click: label => act(async () => {
      const button = [...panel.querySelectorAll('button')].find(b => b.textContent === label);
      assert.ok(button, label);
      assert.equal(button.type, 'button');
      button.click();
    }),
    advance: ms => act(async () => {
      tick += ms;
      for (const [id, { callback, due }] of timers) {
        if (due <= tick) {
          timers.delete(id);
          callback();
        }
      }
    }),
  };
}

test('an already-prefetched component renders immediately and preserves props', async t => {
  const { lazyComponent, prefetchLazyComponents } = await lazy();
  const ui = stage(t);
  let calls = 0;
  let renders = 0;
  const Loaded = props => { ++renders; return h(Card, props); };
  const Lazy = lazyComponent(async () => { ++calls; return Loaded; });
  prefetchLazyComponents();
  prefetchLazyComponents();
  await ui.advance(180);
  await flush();
  assert.equal(calls, 1);
  await ui.render(h(Lazy, { title: '提前到达' }));
  assert.equal(ui.panel.textContent, '提前到达');
  assert.equal(renders, 1);
  assert.deepEqual(ui.delays(), []);
  assert.equal(calls, 1);
});

test('idle prefetch deduplicates module pickers and retries a rejected import on the next pass', async t => {
  const { lazyComponent, registerPrefetcher, prefetchLazyComponents } = await lazy();
  const ui = stage(t);
  let loads = 0;
  const importer = async () => {
    if (++loads === 1) throw Error('network unavailable');
    return { Card };
  };
  registerPrefetcher(importer);
  const First = lazyComponent(importer, m => m.Card);
  lazyComponent(importer, m => m.Card, { overlay: false });
  prefetchLazyComponents();
  prefetchLazyComponents();
  await ui.advance(180);
  await flush();
  assert.equal(loads, 1);
  prefetchLazyComponents();
  await ui.advance(180);
  await flush();
  assert.equal(loads, 2);
  prefetchLazyComponents();
  await ui.advance(180);
  assert.equal(loads, 2);
  await ui.render(h(First, { title: '工具' }));
  assert.equal(ui.panel.textContent, '工具');
  assert.equal(loads, 3);
});

test('a custom idle prefetch and an overlay-free pending mount stay independent', async t => {
  const { lazyComponent, prefetchLazyComponents } = await lazy();
  const ui = stage(t);
  const pending = Promise.withResolvers();
  let preloads = 0;
  let loads = 0;
  const Lazy = lazyComponent(() => { ++loads; return pending.promise; }, {
    prefetch: async () => { ++preloads; }, overlay: false,
  });
  prefetchLazyComponents();
  await ui.advance(180);
  assert.equal(preloads, 1);
  assert.equal(loads, 0);
  await ui.render(h(Lazy, { title: '展开' }));
  assert.equal(ui.panel.childElementCount, 0);
  assert.deepEqual(ui.delays(), []);
  await act(async () => pending.resolve(Card));
  assert.equal(ui.panel.textContent, '展开');
  assert.equal(loads, 1);
});

test('concurrent uncached mounts share one promise, delay the spinner and close independently', async t => {
  const { lazyComponent, prefetchLazyComponents } = await lazy();
  const ui = stage(t);
  const pending = Promise.withResolvers();
  let calls = 0;
  let closes = 0;
  const Lazy = lazyComponent(() => { ++calls; return pending.promise; });
  await ui.render(h(Fragment, null,
    h(Lazy, { title: '第一个', onClose: () => { ++closes; } }),
    h(Lazy, { title: '第二个', onClose: 'unavailable' })));
  assert.equal(calls, 1);
  await ui.advance(119);
  assert.equal(ui.panel.textContent, '');
  await ui.advance(1);
  const indicators = ui.panel.querySelectorAll('[role=status]');
  assert.equal(indicators.length, 2);
  assert.equal(indicators[0].getAttribute('aria-label'), '正在打开…');
  assert.match(indicators[1].textContent, /马上就好哦/);
  assert.equal(ui.panel.querySelectorAll('button').length, 1);
  await ui.click('先逛逛');
  assert.equal(closes, 1);
  await act(async () => pending.resolve(Card));
  assert.equal(ui.panel.textContent, '第一个第二个');
  prefetchLazyComponents();
  await ui.advance(180);
  await flush();
  assert.equal(calls, 1);
  assert.deepEqual(ui.delays(), []);
});

test('a third consecutive rejection offers retry, reload and close, and a new attempt can succeed', async t => {
  const { lazyComponent } = await lazy();
  const ui = stage(t);
  let calls = 0;
  let closed = 0;
  const Lazy = lazyComponent(async () => {
    if (++calls <= 3) throw Error('offline');
    return Card;
  }, { label: '等一等', sublabel: '正在修好', delayMs: 0 });
  await ui.render(h(Lazy, { title: '重新打开', onClose: () => { ++closed; } }));
  assert.equal(calls, 1);
  assert.match(ui.panel.textContent, /等一等正在修好/);
  assert.deepEqual(ui.delays(), [1000]);
  await ui.advance(999);
  assert.equal(calls, 1);
  await ui.advance(1);
  assert.equal(calls, 2);
  assert.deepEqual(ui.delays(), [2000]);
  await ui.advance(2000);
  assert.equal(calls, 3);
  assert.deepEqual(ui.delays(), []);
  const box = ui.panel.querySelector('[role=alertdialog]');
  assert.equal(box.getAttribute('aria-label'), '界面暂时没打开');
  assert.equal(box.className, 'fux-lazy-backdrop');
  assert.equal(box.querySelector('.fux-lazy-title').textContent, '这个界面暂时没打开');
  assert.equal(box.querySelector('.fux-lazy-sub').textContent, '网络有点慢，或趣丸岛刚刚更新过哦');
  const layout = box.querySelector('.fux-lazy-card').style;
  assert.equal(layout.maxWidth, '340px');
  assert.equal(layout.flexDirection, 'column');
  assert.equal(layout.alignItems, 'center');
  assert.equal(layout.textAlign, 'center');
  assert.equal(box.querySelector('.fux-lazy-copy').style.alignItems, 'center');
  const [retry, reload, close] = box.querySelectorAll('button');
  const controls = retry.parentElement.style;
  assert.equal(controls.display, 'flex');
  assert.equal(controls.alignItems, 'center');
  assert.equal(controls.justifyContent, 'center');
  assert.equal(controls.flexWrap, 'wrap');
  assert.equal(retry.style.padding, '6px 18px');
  assert.equal(reload.style.padding, '6px 16px');
  assert.equal(close.style.marginLeft, '0px');
  assert.deepEqual([...box.querySelectorAll('button')].map(b => b.className), [
    'flash-btn-primary', 'flash-btn-secondary', 'fux-lazy-cancel',
  ]);
  await ui.click('先逛逛');
  assert.equal(closed, 1);
  await ui.click('刷新页面');
  assert.equal(ui.reloadCount(), 1);
  await ui.click('再试一次');
  assert.equal(calls, 4);
  assert.equal(ui.panel.textContent, '重新打开');
});

test('when close is unavailable, the error panel has only recovery controls', async t => {
  const { lazyComponent } = await lazy();
  const ui = stage(t);
  const Lazy = lazyComponent(() => Promise.reject(Error('offline')), { overlay: false });
  await ui.render(h(Lazy));
  await ui.advance(1000);
  await ui.advance(2000);
  assert.deepEqual([...ui.panel.querySelectorAll('button')].map(b => b.textContent), ['再试一次','刷新页面']);
  await ui.click('再试一次');
  assert.equal(ui.panel.childElementCount, 0);
  assert.deepEqual(ui.delays(), [1000]);
  await ui.advance(1000);
  await ui.advance(2000);
  await ui.click('再试一次');
  assert.deepEqual(ui.delays(), [1000]);
  await ui.render(null);
  assert.deepEqual(ui.delays(), []);
});

for (const result of ['success', 'failure']) {
  test('unmounting before a late ' + result + ' prevents re-opening and scheduling retries', async t => {
    const { lazyComponent } = await lazy();
    const ui = stage(t);
    const pending = Promise.withResolvers();
    const Lazy = lazyComponent(() => pending.promise);
    await ui.render(h(Lazy, { title: '已离开' }));
    await ui.render(null);
    await act(async () => {
      if (result === 'success') pending.resolve(Card);
      else pending.reject(Error('ignored after unmount'));
    });
    assert.deepEqual(ui.delays(), []);
    assert.equal(ui.panel.childElementCount, 0);
  });
}

test('inline progress has a meaningful label only when requested and an immediate overlay can omit its subtitle', async t => {
  const ui = stage(t);
  await ui.render(h(InlineSpinner, { label: '正在进入' }));
  const spinner = ui.panel.querySelector('[role=status]');
  assert.equal(spinner.getAttribute('aria-label'), '正在进入');
  assert.equal(spinner.className, 'fux-spinner fux-spinner--gold');
  assert.equal(spinner.style.width, '15px');
  assert.equal(spinner.hasAttribute('aria-hidden'), false);
  await ui.render(h(LazyModalLoadingOverlay, { delayMs: 0, sublabel: '' }));
  assert.equal(ui.panel.querySelector('.fux-lazy-title').textContent, '正在翻开画卷…');
  assert.equal(ui.panel.querySelectorAll('.fux-lazy-sub').length, 0);
  assert.equal(ui.panel.querySelector('.fux-spinner').getAttribute('aria-hidden'), 'true');
  await ui.render(null);
  await ui.render(h(LazyModalLoadingOverlay));
  await ui.advance(120);
  assert.equal(ui.panel.querySelector('.fux-lazy-sub').textContent, '稍等片刻就好哦');
});

test('a zero-delay card is ready on first paint, before effects, and updates respect a new deadline', async t => {
  const immediate = renderToStaticMarkup(h(LazyModalLoadingOverlay, { delayMs: 0, label: '马上可见' }));
  assert.match(immediate, /马上可见/);
  assert.equal(renderToStaticMarkup(h(LazyModalLoadingOverlay)), '');
  const ui = stage(t);
  await ui.render(h(LazyModalLoadingOverlay, { delayMs: 280 }));
  await ui.advance(30);
  await ui.render(h(LazyModalLoadingOverlay, { delayMs: 10 }));
  assert.deepEqual(ui.delays(), [10]);
  await ui.advance(10);
  assert.ok(ui.panel.querySelector('[role=status]'));
});

test('a custom delay is measured from mount, including when it differs from the default', async t => {
  const { lazyComponent } = await lazy();
  const ui = stage(t);
  const pending = Promise.withResolvers();
  const Lazy = lazyComponent(() => pending.promise, { label: '旅行中', delayMs: 40 });
  await ui.render(h(Lazy));
  assert.deepEqual(ui.delays(), [40]);
  await ui.advance(39);
  assert.equal(ui.panel.childElementCount, 0);
  await ui.advance(1);
  assert.match(ui.panel.textContent, /旅行中/);
  await act(async () => pending.resolve(Card));
});
