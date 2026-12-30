import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, key, mount, one } from '../dom.mjs';
import { SessionLockNotice } from '../../../src/components/SessionLockNotice.tsx';

function notice(kind, onReselect) {
  const calls = [];
  const props = {
    online: true, lock: { kind, message: '出战角色已变更，请重新选择训练师。' },
    onReselect: onReselect ?? (async () => { calls.push('roster'); }),
    onReload: () => calls.push('reload'), onRelogin: () => calls.push('login'),
  };
  return { update: mount(SessionLockNotice, props), calls };
}

test('retired role keeps one focused action without activating it on the backdrop or a held key', () => {
  const { calls } = notice('slot_retired');
  const action = one('button');
  assert.equal(one('[role="alertdialog"]').dataset.viewport, 'true');
  assert.equal(one('#sguard-lock-title').textContent, '角色已变更');
  assert.equal(one('#sguard-lock-desc').textContent, '出战角色已变更，请重新选择训练师。');
  assert.equal(all('button').length, 1);
  assert.equal(action.textContent, '重新选择训练师');
  assert.equal(document.activeElement, action);
  click('[role="alertdialog"]');
  click('#sguard-lock-desc');
  for (const name of ['Enter', ' ']) {
    assert(key(name, { repeat: true }, action));
    assert(!key(name, {}, action));
  }
  assert(key('Tab', { shiftKey: true }, action));
  assert.deepEqual(calls, []);
});

test('a failed roster read stays actionable, suppresses duplicate submissions and retries without login', async () => {
  const first = Promise.withResolvers();
  let attempts = 0;
  const { calls, update } = notice('slot_retired', () => ++attempts === 1 ? first.promise : Promise.resolve());
  const action = one('button');
  update({ online: false });
  assert.match(one('[role="status"]').textContent, /连上后/);
  click(action);
  click(action);
  assert.equal(attempts, 1);
  assert.equal(action.getAttribute('aria-disabled'), 'true');
  await act(async () => { first.reject(new Error('unavailable')); });
  assert.equal(action.getAttribute('aria-disabled'), null);
  update({ online: true });
  assert.match(one('[role="status"]').textContent, /再试/);
  assert.equal(document.activeElement, action);
  await act(async () => action.click());
  assert.equal(attempts, 2);
  assert.equal(all('[role="status"]').length, 0);
  assert.deepEqual(calls, []);
});

for (const [kind, label, destination] of [
  ['tab_superseded', '切回此页并重新加载', 'reload'],
  ['account_replaced', '重新登录', 'login'],
  ['unconfirmed', '重新选择训练师', 'roster'],
]) {
  test(kind + ' keeps its original recovery action and stage layout', () => {
    const { calls, update } = notice(kind);
    update({ online: false });
    assert.equal(one('[role="alertdialog"]').hasAttribute('data-viewport'), false);
    assert.equal(all('[role="status"]').length, 0);
    assert.equal(one('button').textContent, label);
    click('button');
    assert.deepEqual(calls, [destination]);
  });
}
