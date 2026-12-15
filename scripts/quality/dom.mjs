import assert from 'node:assert/strict';
import { after, afterEach } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';

const dom = new JSDOM('<main><div id="root"></div></main>', {
  url: 'http://127.0.0.1/', pretendToBeVisual: true,
});
const win = dom.window;
for (const k of ['document', 'window', 'navigator', 'location', 'HTMLElement', 'HTMLInputElement',
  'HTMLButtonElement','HTMLTextAreaElement','HTMLCanvasElement','Image', 'Node', 'Event', 'KeyboardEvent',
  'MouseEvent', 'PointerEvent','Element', 'Storage','CustomEvent','localStorage','sessionStorage','getComputedStyle']) {
  Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: win[k] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = await import('react-dom/client');

export { act, createElement as h };
export const one = selector => {
  const item = document.querySelector(selector);
  assert.ok(item, 'Missing control ' + selector);
  return item;
};
export const all = selector => [...document.querySelectorAll(selector)];
export const label = (name, root = document) => {
  const target = [...root.querySelectorAll('button')].find(b => b.textContent.trim() === name || b.getAttribute('aria-label') === name);
  assert.ok(target, 'Missing button ' + name);
  return target;
};
export const click = target => act(() => (typeof target === 'string' ? one(target) : target).click());
export function key(value, overrides = {}, target = window) {
  const event = new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...overrides });
  act(() => { target.dispatchEvent(event); });
  return event.defaultPrevented;
}
export function input(el, next) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
export function clock(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1680000000000 });
  for (const name of ['setTimeout','clearTimeout','setInterval','clearInterval']) {
    t.mock.method(win, name, (...args) => globalThis[name](...args));
  }
  return (ms) => act(() => { t.mock.timers.tick(ms); });
}
let mounted;
export function mount(Type, props = {}) {
  unmount();
  mounted = createRoot(one('#root'));
  const update = (patch = {}) => {
    props = { ...props, ...patch };
    act(() => { mounted.render(createElement(Type, props)); });
  };
  update();
  return update;
}
export function unmount() {
  if (mounted) act(() => { mounted.unmount(); });
  mounted = null;
}
afterEach(() => {
  unmount();
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '<main><div id="root"></div></main>';
});
after(() => win.close());
