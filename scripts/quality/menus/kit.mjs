import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, all, clock, h, mount, unmount } from '../dom.mjs';
import { audio } from '../../../src/engine/audio.ts';
import { createFreshSave, createDemoMemorySave } from '../../../src/engine/save.ts';

export const fresh = () => createFreshSave(0, '小星', 'F', '本机', 'huoxintu');
export const demo = () => createDemoMemorySave(1);
export const tick = () => act(async () => { await new Promise(resolve => setImmediate(resolve)); });
export const norm = text => text.replace(/\s+/g, ' ').trim();
export function findButton(text, parent = document) {
  const matches = value => typeof text === 'string' ? text === value : text.test(value);
  return [...parent.querySelectorAll('button')].find(el =>
    [norm(el.textContent), el.ariaLabel, el.title].some(value => value && matches(value)));
}
export const button = (text, parent) => {
  const result = findButton(text, parent);
  assert.ok(result, 'Missing player action: ' + text);
  return result;
};
export const choose = (text, parent) => act(() => button(text, parent).click());
export const text = () => norm(document.body.textContent);
export const names = (selector = 'button') => all(selector).map(el => el.ariaLabel || el.title || norm(el.textContent));

// Real components and save updaters, no server writes, media or device actions.
export function game(t, start = demo()) {
  const advance = clock(t);
  const effects = [];
  const events = [];
  const toasts = [];
  let save = start;
  let write;
  let changes = 0;
  t.mock.method(audio, 'playSfx', key => effects.push(key));
  const transport = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected transport'); });
  const action = name => (...values) => { events.push([name,...values]); };
  const onUpdateSave = fn => {
    const next = fn(save);
    if (next === save) return;
    ++changes;
    save = next;
    write(next);
  };
  const controls = { onToast: message => toasts.push(message), onUpdateSave, onClose: action('close') };
  const open = (Panel, props = {}) => {
    function Host(options) {
      const [snapshot,setSnapshot] = useState(save);
      write = setSnapshot;
      return h(Panel, { ...controls, ...options, save:snapshot });
    }
    return mount(Host, props);
  };
  return {
    open, advance, events, toasts, effects, action, transport,
    get save() { return save; },
    get changes() { return changes; },
    update: fn => act(() => onUpdateSave(fn)),
    close: unmount,
  };
}

export function quota(status, overrides = {}) {
  return {
    status, state:null, displayDate:'2023-03-28', displayResetInMs:65000, busyActivity:null,
    consume: async () => null, useVoucherBatch: async () => null, ...overrides,
  };
}
