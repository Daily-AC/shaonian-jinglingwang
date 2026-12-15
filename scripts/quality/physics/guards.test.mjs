import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useRef } from 'react';
import { act, h, mount, unmount, key, one } from '../dom.mjs';
import {
  useV2EscapeHatch,
  useV2FocusTrap,
  useV2ActionLock,
} from '../../../src/v2/runtime/interactionGuards.ts';

function Escape({ id, priority, onClose, active = true }) {
  useV2EscapeHatch(id, active, onClose, priority);
  return h('div', { 'data-dialog': id });
}

test('a headless render never requests document focus or installs a listener on an absent window', async () => {
  const runner = await import('react-test-renderer');
  const doc = globalThis.document,
    win = globalThis.window;
  let instance;
  function Headless() {
    const ref = useRef(null);
    useV2FocusTrap(ref, true);
    useV2EscapeHatch('hidden', true, () => assert.fail('headless callback'));
    return h('aside', null, 'offline');
  }
  try {
    delete globalThis.document;
    delete globalThis.window;
    act(() => {
      instance = runner.create(h(Headless));
    });
    assert.equal(instance.toJSON().children[0], 'offline');
    act(() => instance.unmount());
  } finally {
    globalThis.window = win;
    globalThis.document = doc;
  }
});

test('Escape respects IME composition, explicit cancellation and the highest-priority recently opened dialog', (t) => {
  const closes = [],
    below = [];
  const on = (name) => () => closes.push(name);
  function Stack({ olderActive = true, confirm = false, inner = 'updated', priority }) {
    return h(
      'section',
      null,
      h(Escape, { id: 'entry', onClose: on('main'), priority: 9 }),
      h(Escape, { id: 'journal', onClose: on('journal'), active: olderActive }),
      h(Escape, { id: 'overlay', onClose: on(inner), priority }),
      h(Escape, { id: 'confirm', active: confirm, onClose: on('confirm'), priority: 80 }),
      h(Escape, { id: 'nested', onClose: on('ribbon'), priority: 8 }),
      h('input', { id: 'field' }),
    );
  }
  const add = t.mock.method(window, 'addEventListener');
  const update = mount(Stack, { inner: 'original' });
  const using = add.mock.calls.filter((c) => c.arguments[0] === 'keydown');
  assert.equal(using.length, 1);
  assert.equal(using[0].arguments[2], true);
  const field = one('#field');
  const lower = (e) => below.push(e.key);
  field.addEventListener('keydown', lower);
  assert.equal(key('Enter', {}, field), false);
  assert.equal(key('Escape', { isComposing: true }, field), false);
  const previous = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  previous.preventDefault();
  field.dispatchEvent(previous);
  const unknown = new Event('keydown', { bubbles: true, cancelable: true });
  field.dispatchEvent(unknown);
  assert.equal(unknown.defaultPrevented, false);
  assert.deepEqual(closes, []);
  assert.deepEqual(below, ['Enter', 'Escape', 'Escape', undefined]);
  const dismiss = (expected) => {
    assert.equal(key('Escape', {}, field), true);
    assert.equal(closes.at(-1), expected);
    assert.equal(below.length, 4);
  };
  dismiss('original');
  update({ inner: 'fresh' });
  dismiss('fresh');
  update({ priority: 5 });
  dismiss('journal');
  update({ confirm: true });
  dismiss('confirm');
  update({ confirm: false, olderActive: false });
  dismiss('main');
  update({ olderActive: true, priority: 10 });
  dismiss('fresh');
  update({ olderActive: false });
  dismiss('fresh');
  update({ olderActive: true });
  dismiss('journal');
  assert.deepEqual(closes, ['original', 'fresh', 'journal', 'confirm', 'main', 'fresh', 'fresh', 'journal']);
  unmount();
  assert.equal(key('Escape'), false);
  assert.equal(closes.length, 8);
});

test('two instances of the same panel have independent dismissal handlers', () => {
  const ids = [];
  function Parent({ show = true }) {
    return h(
      'section',
      null,
      h(Escape, { id: 'action', onClose: () => ids.push(1) }),
      show && h(Escape, { id: 'action', onClose: () => ids.push(2) }),
    );
  }
  const update = mount(Parent);
  assert.equal(key('Escape'), true);
  update({ show: false });
  assert.equal(key('Escape'), true);
  assert.deepEqual(ids, [2, 1]);
  unmount();
  assert.equal(key('Escape'), false);
});

function Focus({ active = true, empty = false, detached = false, autofocus = false, control }) {
  const ref = useRef(null);
  useV2FocusTrap(ref, active);
  if (detached) return null;
  const buttons = empty
    ? []
    : [
        h('button', { id: 'disabled', disabled: true, key: 'disabled' }),
        h('a', { id: 'link', href: '#help', key: 'link' }, '帮助'),
        h(
          'button',
          { id: 'submit', key: 'submit', 'data-v2-autofocus': autofocus ? 'true' : undefined },
          '提交',
        ),
        h('input', { id: 'text', key: 'text' }),
        h('textarea', { id: 'description', key: 'description' }),
        h('select', { id: 'step', key: 'step' }),
        h('div', { id: 'last', key: 'last', tabIndex: 0 }),
        h('div', { id: 'ignored', key: 'ignored', tabIndex: -1 }),
        h('button', { id: 'hidden', key: 'hidden', hidden: true }),
      ];
  return h('aside', { ref }, control ?? buttons);
}
function external() {
  const el = document.createElement('button');
  el.id = 'outer';
  document.body.prepend(el);
  el.focus();
  return el;
}
function show(...ids) {
  for (const id of ids)
    Object.defineProperty(one('#' + id), 'offsetParent', { configurable: true, value: one('aside') });
}
const focused = (id) => assert.equal(document.activeElement?.id, id);

test('focus stays in the visible modal and is restored when controls close or move away', () => {
  const origin = external();
  const update = mount(Focus, { active: false, autofocus: true });
  focused('outer');
  assert.equal(key('Tab'), false);
  update({ active: true });
  show('link', 'submit', 'text', 'description', 'step', 'last');
  focused('submit');
  assert.equal(key('Enter'), false);
  assert.equal(key('Tab'), false);
  assert.equal(key('Tab', { shiftKey: true }), false);
  one('#last').focus();
  assert.equal(key('Tab'), true);
  focused('link');
  assert.equal(key('Tab', { shiftKey: true }), true);
  focused('last');
  origin.focus();
  assert.equal(key('Tab'), true);
  focused('link');
  origin.focus();
  assert.equal(key('Tab', { shiftKey: true }), true);
  focused('last');
  update({ active: false });
  focused('outer');
  one('#last').focus();
  assert.equal(key('Tab'), false);
  focused('last');
  origin.focus();
  update({ active: true, autofocus: false });
  focused('link');
  origin.remove();
  unmount();
  assert.ok(!document.contains(origin));
  assert.equal(key('Tab'), false);
});

test('a missing panel, no choices or a non-HTML previous focus allow native keyboard behavior', () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('tabindex', '0');
  document.body.prepend(svg);
  svg.focus();
  assert.ok(document.activeElement === svg);
  mount(Focus, { detached: true });
  assert.equal(key('Tab'), false);
  unmount();
  mount(Focus, { empty: true });
  assert.equal(key('Tab', { shiftKey: true }), false);
  unmount();
  mount(Focus);
  focused('link');
  assert.equal(key('Tab'), false);
  unmount();
  svg.remove();
});

test('any supported single control can receive focus and wrap Tab without selecting a hidden or disabled sibling', () => {
  for (const [tag, props] of [
    ['button', {}],
    ['a', { href: '#settings' }],
    ['input', {}],
    ['textarea', {}],
    ['select', {}],
    ['span', { tabIndex: 0 }],
  ]) {
    const opener = external();
    const controls = [
      h('a', { key: 'href', id: 'nohref' }),
      h('input', { key: 'locked', disabled: true }),
      h('select', { key: 'disabled', disabled: true }),
      h('textarea', { key: 'inactive', disabled: true }),
      h('span', { key: 'negative', tabIndex: -1 }),
      h(tag, { ...props, key: 'sole', id: 'sole' }),
    ];
    mount(Focus, { control: controls });
    show('sole');
    focused('sole');
    assert.equal(key('Tab'), true);
    assert.equal(key('Tab', { shiftKey: true }), true);
    focused('sole');
    unmount();
    focused('outer');
    opener.remove();
  }
});

test('an action is locked synchronously through a delayed request, including repeated clicks and rejected submissions', async () => {
  let api;
  function Modal() {
    api = useV2ActionLock();
    return h('button', { disabled: api.busy }, api.busy ? '进行中' : '确认');
  }
  mount(Modal);
  assert.equal(one('button').disabled, false);
  const gate = Promise.withResolvers();
  const calls = [];
  let pending, duplicate;
  act(() => {
    pending = api.runLocked(async () => {
      calls.push('first');
      return gate.promise;
    });
    duplicate = api.runLocked(async () => calls.push('second'));
  });
  assert.equal(await duplicate, undefined);
  assert.deepEqual(calls, ['first']);
  assert.equal(one('button').disabled, true);
  assert.equal(one('button').textContent, '进行中');
  await act(async () => {
    gate.resolve('written');
    assert.equal(await pending, 'written');
  });
  assert.equal(one('button').disabled, false);
  await act(async () => {
    await assert.rejects(
      api.runLocked(async () => {
        throw Error('offline');
      }),
      /offline/,
    );
  });
  assert.equal(one('button').disabled, false);
  await act(async () =>
    assert.equal(
      await api.runLocked(async () => {
        calls.push('retry');
        return 7;
      }),
      7,
    ),
  );
  assert.deepEqual(calls, ['first', 'retry']);
});
