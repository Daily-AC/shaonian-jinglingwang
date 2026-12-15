import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, all, click, key, one } from '../dom.mjs';
import { PartyModal, SpriteStorageModal } from '../../../src/components/PartyModal.tsx';
import { button, choose, demo, game, text } from '../menus/kit.mjs';

const slot = i => one('[data-party-slot="' + i + '"]');
const ids = rows => rows.map(p => p.uid);
const roster = save => ids([...save.party, ...save.storage]).sort();

function drag() {
  const data = new Map();
  const transfer = {
    get types() { return [...data.keys()]; },
    getData: name => data.get(name) ?? '',
    setData: (name, value) => data.set(name, value),
  };
  return (element, type) => {
    const event = new Event(type, { bubbles:true, cancelable:true });
    Object.defineProperty(event, 'dataTransfer', { value:transfer });
    act(() => { element.dispatchEvent(event); });
    return event.defaultPrevented;
  };
}

for (const [name, Panel] of [['party',PartyModal], ['storage',SpriteStorageModal]]) {
  test(name + ': keyboard swaps can be cancelled, and dragging the lead updates the follower', async t => {
    const b = game(t);
    b.open(Panel);
    const before = ids(b.save.party);
    await choose('调换可乐冰顺序');
    key('Escape');
    assert.deepEqual(b.events, []);
    assert.equal(key('Enter', {}, slot(2)), true);
    assert.equal(b.changes, 0);
    await choose('调换可乐冰顺序');
    assert.equal(key(' ', {}, slot(2)), true);
    assert.deepEqual(ids(b.save.party), [before[0], before[2], before[1], ...before.slice(3)]);
    assert.equal(b.save.followUid, before[0]);
    const start = slot(2);
    const target = slot(0);
    const send = drag();
    send(start, 'dragstart');
    assert.equal(send(start, 'dragover'), false);
    assert.equal(send(target, 'dragover'), true);
    send(target, 'dragleave');
    assert.equal(b.changes, 1);
    send(target, 'dragover');
    send(target, 'drop');
    send(start, 'dragend');
    assert.deepEqual(ids(b.save.party), [before[1], before[2], before[0], ...before.slice(3)]);
    assert.equal(b.save.followUid, before[1]);
    assert.equal(b.changes, 2);
  });
}

test('a fainted teammate cannot become the leader by dragging or clicking swap', async t => {
  const s = demo();
  s.party[2].hp = 0;
  const b = game(t, s);
  b.open(PartyModal);
  const before = structuredClone(b.save);
  const send = drag();
  send(slot(2), 'dragstart');
  send(slot(0), 'dragover');
  send(slot(0), 'drop');
  send(slot(2), 'dragend');
  assert.match(b.toasts.at(-1), /体力耗尽/);
  await choose('调换火爆兔顺序');
  await click(slot(2));
  assert.match(b.toasts.at(-1), /体力耗尽/);
  assert.deepEqual(b.save, before);
});

test('dragging a stored pet cannot replace the protected starter and preserves both IDs during a valid swap', async t => {
  const b = game(t);
  b.open(SpriteStorageModal);
  const before = structuredClone(b.save);
  const incoming = before.storage.find(p => p.speciesId === 'diaodenggui');
  for (const index of [0,2]) {
    const send = drag();
    const pet = button(/^吊灯鬼/);
    send(pet, 'dragstart');
    send(slot(index), 'dragover');
    send(slot(index), 'drop');
    send(pet, 'dragend');
    if (!index) assert.deepEqual(b.save, before);
  }
  assert.equal(b.save.party[2].uid, incoming.uid);
  assert.ok(ids(b.save.storage).includes(before.party[2].uid));
  assert.deepEqual(roster(b.save), roster(before));
  assert.equal(b.changes, 1);
});

test('the rating drawer and enlarged portrait consume Escape before closing the party', async t => {
  const b = game(t);
  b.open(PartyModal);
  await choose('查看六星评定明细');
  assert.match(text(), /六星评定（4\/6）.*总努力达标/);
  key('Escape');
  assert.doesNotMatch(text(), /六星评定（4\/6）/);
  await choose('放大查看火爆兔');
  assert.equal(one('[role=dialog]').ariaLabel, '火爆兔');
  key('Escape');
  assert.equal(all('[data-party-slot]').length, 6);
  assert.deepEqual(b.events, []);
  key('Escape');
  assert.deepEqual(b.events, [['close']]);
  assert.equal(b.changes, 0);
});
