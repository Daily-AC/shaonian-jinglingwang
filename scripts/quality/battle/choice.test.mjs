import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, h, mount, one } from '../dom.mjs';
import { CaptureChoice, useGentleStrike } from '../../../src/v2/battle/CaptureChoice.tsx';
import { audio } from '../../../src/engine/audio.ts';

test('the next decision can take the pending choice once, even if the turn timer kept an older callback', (t) => {
  const sounds = [];
  t.mock.method(audio, 'playSfx', (id) => sounds.push(id));
  let decisions,
    opened = 0;
  function Choice({ hp }) {
    decisions = useGentleStrike();
    return h(CaptureChoice, {
      hp,
      armed: decisions.armed,
      onToggle: decisions.toggle,
      onChooseBall: () => opened++,
    });
  }
  const update = mount(Choice, { hp: 2 });
  const button = one('button[data-wild-choice=gentle]');
  assert.equal(button.type, 'button');
  assert.equal(button.className, 'v2-capture-choice');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.match(button.style.borderImageSource, /sunny_drawer_tile\.png/);
  assert.equal(button.textContent, '留手下招至少留 1 点体力');
  const icon = one('button img');
  assert.match(icon.getAttribute('src'), /assets\/items\/ball_normal\.png$/);
  assert.equal(icon.draggable, false);
  assert.equal(icon.getAttribute('alt'), '');
  const queued = decisions.take;
  assert.equal(queued(), false);
  click(button);
  assert.equal(button.dataset.wildChoice, 'cancel');
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(button.textContent, '取消留手选招式，至少留 1 点体力');
  click(button);
  assert.equal(queued(), false);
  click(button);
  act(() => {
    assert.equal(queued(), true);
    assert.equal(queued(), false);
  });
  assert.equal(button.dataset.wildChoice, 'gentle');
  assert.equal(opened, 0);
  update({ hp: 1 });
  assert.equal(button.dataset.wildChoice, 'balls');
  assert.equal(button.hasAttribute('aria-pressed'), false);
  assert.equal(button.textContent, '选精灵球对手只剩 1 点体力');
  click(button);
  assert.equal(opened, 1);
  assert.equal(queued(), false);
  assert.deepEqual(sounds, ['click', 'click', 'click', 'click']);
});
