import assert from 'node:assert/strict';
import test from 'node:test';
import { act, click, one } from './support.mjs';
import { preview } from './game.mjs';
import { PartyV2 } from '../../../src/v2/party/PartyV2.tsx';

function party(t) {
  const ui = preview(t);
  const opened = [];
  ui.draw(PartyV2, { onOpenCharmBoard: uid => opened.push(uid) });
  click(one('[data-v2-party-slot="1"]'));
  const link = one('button[aria-label="打开护符盘"]');
  const uid = ui.read().party[1].uid;
  // jsdom has no layout. Replay the hit targets observed in the browser.
  const hitTest = document.elementFromPoint;
  document.elementFromPoint = x => x === 195 ? link : document.body;
  t.after(() => {
    if (hitTest) document.elementFromPoint = hitTest;
    else delete document.elementFromPoint;
  });
  function send(type, target, pointerId, x = 195) {
    act(() => {
      target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerType: 'touch', pointerId, isPrimary: true,
        clientX: x, clientY: 394, detail: type === 'click' ? 1 : 0,
      }));
    });
  }
  return { opened, link, uid, send };
}

test('dismissing the power explanation cannot activate the charm link revealed under the same finger', t => {
  const { opened, link, uid, send } = party(t);
  click(one('[data-v2-cp-info-toggle]'));
  assert.ok(link.hidden);
  send('pointerdown', document.body, 11);
  assert.equal(link.hidden, false);
  send('pointerup', document.body, 11);
  send('click', link, 11);
  assert.deepEqual(opened, []);
  for (const type of ['pointerdown', 'pointerup', 'click']) send(type, link, 12);
  send('click', link, 12);
  assert.deepEqual(opened, [uid]);
});

test('cancelled, dragged and mismatched contacts cannot open the board or consume the next activation', t => {
  const { opened, link, uid, send } = party(t);
  send('pointerdown', link, 13);
  send('pointercancel', link, 13);
  send('click', link, 13);
  send('pointerdown', link, 14);
  send('pointermove', link, 14, 5);
  send('pointerup', link, 14);
  send('click', link, 14);
  send('pointerdown', link, 15);
  send('pointerup', link, 15, 8);
  send('click', link, 15);
  send('pointerdown', link, 16);
  send('pointerup', link, 16);
  send('click', link, 17);
  assert.deepEqual(opened, []);
  click(link);
  assert.deepEqual(opened, [uid]);
});

test('a delayed compatibility click cannot be reassigned to the next selected pet', t => {
  const { opened, link, send } = party(t);
  send('pointerdown', link, 21);
  send('pointerup', link, 21);
  click(one('[data-v2-party-slot="0"]'));
  send('click', one('button[aria-label="打开护符盘"]'), 21);
  assert.deepEqual(opened, []);
});
