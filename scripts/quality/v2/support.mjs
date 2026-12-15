import assert from 'node:assert/strict';
import { after } from 'node:test';
import { registerHooks } from 'node:module';
import { act, all, click, clock, key, input, mount, one, unmount } from '../dom.mjs';
import { audio } from '../../../src/engine/audio.ts';

export { act, all, click, key, input, mount, one, unmount, audio };
export const flush = () => act(async () => { await new Promise(done => setImmediate(done)); });
export const selector = name => '[data-testid="' + name + '"]';
export const element = name => one(selector(name));
export const exists = name => !!document.querySelector(selector(name));
export const tap = name => click(element(name));
export const press = async name => { tap(name); await flush(); };
export const copy = () => document.body.textContent.replace(/\s+/g, ' ').trim();
export const named = (title, root = document) => {
  const match = s => s != null && (typeof title === 'string' ? s.trim() === title : title.test(s));
  const button = [...root.querySelectorAll('button,[role="button"]')]
    .find(el => [el.textContent,el.title,el.ariaLabel].some(match));
  assert.ok(button, 'Missing action ' + title);
  return button;
};
export const choose = (title, root) => click(named(title,root));
export const trigger = (el, type, values = {}) => {
  const event = Object.assign(new Event(type, { bubbles:true, cancelable:true }), values);
  act(() => { el.dispatchEvent(event); });
  return event.defaultPrevented;
};
export const hover = el => act(() => { el.dispatchEvent(new MouseEvent('mouseover', { bubbles:true })); });
export const focus = el => act(() => { el.focus(); });
export function isolate(deps, fixture = './stage.mjs') {
  const base = new URL('../../../src/v2/', import.meta.url).href;
  const swap = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(base) && deps.includes(specifier)) {
        return next(new URL(fixture, import.meta.url).href, context);
      }
      return next(specifier, context);
    },
  });
  after(() => swap.deregister());
}
export function prepare(t) {
  const advance = clock(t);
  const events = [];
  const action = name => (...args) => { events.push([name, ...args]); };
  const calls = name => events.filter(([k]) => k === name).map(([, ...xs]) => xs);
  const sounds = t.mock.method(audio, 'playSfx', action('sound'));
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected HTTP request'); });
  const now = globalThis.requestAnimationFrame, cancel = globalThis.cancelAnimationFrame;
  window.matchMedia = () => ({matches:false,addEventListener(){},removeEventListener(){}});
  globalThis.requestAnimationFrame = cb => window.setTimeout(() => cb(16), 16);
  globalThis.cancelAnimationFrame = id => window.clearTimeout(id);
  HTMLElement.prototype.scrollIntoView = action('scroll');
  t.after(() => {
    unmount();
    delete HTMLElement.prototype.scrollIntoView;
    globalThis.requestAnimationFrame = now;
    globalThis.cancelAnimationFrame = cancel;
  });
  return { advance, events, action, calls, sounds, fetch };
}
