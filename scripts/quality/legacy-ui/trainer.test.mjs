import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, input, mount, one } from '../dom.mjs';
import { button, choose, game, text, tick } from '../menus/kit.mjs';
import { StarterSelectScreen } from '../../../src/components/EntryScreens.tsx';

const form = { serverName: '0001 源深镇', quwanId: '样例训练师' };

async function start(t, props = {}) {
  const b = game(t);
  const patch = mount(StarterSelectScreen, {
    ...form,
    onConfirm: b.action('choose'),
    onBack: () => b.action('back')(),
    ...props,
  });
  await tick();
  await tick();
  return { b, patch };
}

test('registration preserves gender and trimmed nickname across starter selection and back navigation', async t => {
  const { b, patch } = await start(t);
  const field = one('[data-testid="v2-char-create-name"]');
  assert.equal(field.maxLength, 12);
  await choose('关闭新建训练师弹窗');
  assert.deepEqual(b.events, [['back']]);
  await click('[data-testid="v2-char-gender-f"]');
  input(field, '  云朵  ');
  await click('[data-testid="v2-char-create-confirm"]');
  await tick();
  await tick();
  assert.ok(one('[data-v2-screen="starter_select"]'));
  assert.equal(one('[data-v2-screen="starter_select"]').dataset.selectedStarter, 'huoxintu');
  await click('[data-testid="v2-starter-back"]');
  await tick();
  assert.equal(one('[data-testid="v2-char-create-name"]').value, '云朵');
  await click('[data-testid="v2-char-gender-m"]');
  await click('[data-testid="v2-char-create-confirm"]');
  await tick();
  await click('[data-testid="v2-starter-pick-boboxiong"]');
  assert.equal(one('[data-v2-screen="starter_select"]').dataset.selectedStarter, 'boboxiong');
  await click('[data-testid="v2-starter-confirm"]');
  await tick();
  assert.deepEqual(b.events.at(-1), ['choose', { name: '云朵', gender: 'M', starterId: 'boboxiong' }]);
  patch({ submitting: true });
  assert.equal(one('[data-testid="v2-starter-confirm"]').disabled, true);
  await click('[data-testid="v2-starter-confirm"]');
  assert.equal(b.events.length, 2);
});

test('random naming fills valid trainer names and rejects blank submission', async t => {
  const { b } = await start(t);
  const field = one('[data-testid="v2-char-create-name"]');
  input(field, '   ');
  await click('[data-testid="v2-char-create-confirm"]');
  assert.match(text(), /1~12 个字/);
  assert.equal(all('[data-v2-screen="starter_select"]').length, 0);
  await choose('随机');
  assert.ok(field.value.length >= 1 && field.value.length <= 12);
  await click('[data-testid="v2-char-gender-f"]');
  await choose('随机');
  assert.ok(field.value.length >= 1 && field.value.length <= 12);
  assert.deepEqual(b.events, []);
});

test('direct starter step uses default name and respects submitting guard', async t => {
  const { b, patch } = await start(t, { initialStep: 'starter', submitting: true });
  assert.ok(one('[data-v2-screen="starter_select"]'));
  assert.equal(one('[data-testid="v2-starter-confirm"]').disabled, true);
  await click('[data-testid="v2-starter-confirm"]');
  assert.equal(b.events.length, 0);
  patch({ submitting: false });
  await click('[data-testid="v2-starter-pick-youyalu"]');
  await click('[data-testid="v2-starter-confirm"]');
  await tick();
  assert.deepEqual(b.events, [['choose', { name: '星火少年', gender: 'M', starterId: 'youyalu' }]]);
});
