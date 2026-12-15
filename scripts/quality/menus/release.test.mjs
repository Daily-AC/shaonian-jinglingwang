import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { all, click } from '../dom.mjs';
import { SpriteStorageModal } from '../../../src/components/PartyModal.tsx';
import { button, choose, demo, findButton, game } from './kit.mjs';

function roster(t, mode = 'local') {
  const save = demo();
  const shiny = save.storage[0];
  const pet = save.storage[1];
  // One eligible and one protected companion with separate stable identities.
  save.storage = [{ ...shiny, nickname:'星光' }, { ...pet, nickname:'小灯', crownGrade:3, isShiny:false }];
  const b = game(t, save);
  const sent = [];
  const queued = [];
  const options = mode === 'callback' ? { onReleasePet: uid => sent.push(uid) }
    : mode === 'queued' ? { onUpdateSave: update => queued.push(update) }
    : {};
  b.open(SpriteStorageModal, options);
  return { b, pet, shiny, sent, queued };
}

async function confirmIfShown() {
  const stale = findButton('确认放生');
  if (stale) await click(stale);
}

for (const mode of ['local', 'callback']) {
  test(mode + ': re-locking a rare pet cancels single confirmation and unlocking cannot revive it', async t => {
    const { b, sent } = roster(t, mode);
    const before = structuredClone(b.save);
    await choose(/^星光/);
    assert.equal(button('保护中').disabled, true);
    await choose('满级/异色保护');
    await choose('爱心放生');
    assert.equal(button('确认放生').disabled, false);
    await choose('满级/异色保护');
    assert.equal(button('满级/异色保护').ariaPressed, 'true');
    assert.ok(!findButton('确认放生'));
    assert.deepEqual(sent, []);
    assert.ok(isDeepStrictEqual(b.save, before));
    assert.equal(button('保护中').disabled, true);
    await choose('满级/异色保护');
    assert.ok(!findButton('确认放生'));
  });

  test(mode + ': re-locking a bulk selection requires a fresh decision for the remaining eligible pet', async t => {
    const { b, sent, pet, shiny } = roster(t, mode);
    await choose('满级/异色保护');
    await choose('批量放生');
    await choose(/^星光/);
    await choose(/^小灯/);
    await choose('放生所选 (2)');
    assert.ok(findButton('确认批量放生'));
    await choose('满级/异色保护');
    assert.ok(!findButton('确认批量放生'));
    assert.equal(b.save.storage.length, 2);
    assert.deepEqual(sent, []);
    await choose('放生所选 (1)');
    await choose('确认批量放生');
    if (mode === 'local') {
      assert.deepEqual(b.save.storage.map(p => p.uid), [shiny.uid]);
      assert.equal(b.save.v3.releasedCount, 1);
    } else {
      assert.deepEqual(sent, [pet.uid]);
      assert.equal(b.changes, 0);
    }
  });

  test(mode + ': adding a pet during bulk confirmation requires reviewing the new selection', async t => {
    const { b, sent, pet, shiny } = roster(t, mode);
    await choose('满级/异色保护');
    await choose('批量放生');
    await choose(/^小灯/);
    await choose('放生所选 (1)');
    assert.ok(findButton('确认批量放生'));
    await choose(/^星光/);
    assert.ok(!findButton('确认批量放生'));
    assert.equal(b.changes, 0);
    assert.deepEqual(sent, []);
    await choose('放生所选 (2)');
    await choose('确认批量放生');
    if (mode === 'local') {
      assert.equal(b.save.storage.length, 0);
      assert.equal(b.save.v3.releasedCount, 2);
    } else {
      assert.deepEqual(sent, [pet.uid, shiny.uid]);
      assert.equal(b.changes, 0);
    }
  });

  for (const change of ['replaced', 'shiny', 'max', 'five', 'starter']) {
    test(mode + ': stale release is rejected when the selected pet changes to ' + change, async t => {
      const { b, sent } = roster(t, mode);
      await choose(/^小灯/);
      await choose('爱心放生');
      const updates = {
        replaced: { uid:'another-sample', nickname:'新伙伴' }, shiny: { isShiny:true },
        max: { level:100 }, five: { crownGrade:5 }, starter: { isStarter:true },
      };
      await b.update(s => ({ ...s, storage:[s.storage[0], { ...s.storage[1], ...updates[change] }] }));
      const changed = structuredClone(b.save);
      await confirmIfShown();
      assert.deepEqual(sent, []);
      assert.ok(isDeepStrictEqual(b.save, changed));
      assert.ok(!findButton('确认放生'));
      assert.deepEqual(b.toasts, ['伙伴或保护设置已变化，请重新选择。']);
      assert.equal(b.effects.at(-1), 'errorBuzz');
    });
  }

  test(mode + ': the last active teammate cannot be released after the roster shrinks', async t => {
    const { b, sent } = roster(t, mode);
    const [a, , candidate] = b.save.party;
    await b.update(s => ({ ...s, party:[a,candidate] }));
    await click(all('.party-hd-strip-slot')[1]);
    await choose('爱心放生');
    await b.update(s => ({ ...s, party:[candidate], followUid:candidate.uid }));
    await confirmIfShown();
    assert.deepEqual(sent, []);
    assert.deepEqual(b.save.party, [candidate]);
    assert.equal(b.save.followUid, candidate.uid);
  });

  test(mode + ': a normal confirmation uses the current companion, including its updated name', async t => {
    const { b, pet, sent } = roster(t, mode);
    await choose(/^小灯/);
    await choose('爱心放生');
    await b.update(s => ({ ...s, storage:[{ ...s.storage[1], nickname:'晚星' }, s.storage[0]] }));
    await choose('确认放生');
    assert.match(b.toasts.at(-1), /晚星/);
    if (mode === 'local') {
      assert.equal(b.save.storage.length, 1);
      assert.equal(b.save.storage.some(p => p.uid === pet.uid), false);
      assert.equal(b.save.v3.releasedCount, 1);
    } else {
      assert.deepEqual(sent, [pet.uid]);
      assert.equal(b.save.storage.length, 2);
    }
  });
}

test('choosing another target or entering bulk mode cancels a previous single release', async t => {
  const { b } = roster(t);
  await choose(/^小灯/);
  await choose('爱心放生');
  await choose(/^星光/);
  assert.ok(!findButton('确认放生'));
  await choose(/^小灯/);
  await choose('爱心放生');
  await choose('批量放生');
  await choose('退出放生');
  assert.ok(!findButton('确认放生'));
  assert.equal(b.changes, 0);
});

test('removing a regular lead keeps the remaining roster and selects the new first follower', async t => {
  const { b } = roster(t);
  const [starter, , regular] = b.save.party;
  await b.update(s => ({ ...s, party:[regular,starter], followUid:regular.uid }));
  await click(all('.party-hd-strip-slot')[0]);
  await choose('爱心放生');
  await choose('确认放生');
  assert.equal(b.save.party.length, 1);
  assert.equal(b.save.followUid, starter.uid);
  assert.equal(b.save.v3.releasedCount, 1);
});

for (const mode of ['single','bulk']) {
  test('the queued ' + mode + ' updater revalidates the stored identity and protection', async t => {
    const { b, queued } = roster(t, 'queued');
    if (mode === 'bulk') await choose('批量放生');
    await choose(/^小灯/);
    await choose(mode === 'bulk' ? '放生所选 (1)' : '爱心放生');
    await choose(mode === 'bulk' ? '确认批量放生' : '确认放生');
    assert.equal(queued.length, 1);
    const [locked, original] = b.save.storage;
    for (const storage of [[locked], [locked, { ...original,isShiny:true }], [locked, { ...original,isStarter:true }]]) {
      const updated = { ...b.save,storage };
      assert.equal(queued[0](updated) === updated, true, 'stale queued work is a no-op');
    }
    const result = queued[0](b.save);
    assert.equal(result.storage.length, 1);
    assert.equal(result.storage[0].uid, locked.uid);
    assert.equal(result.v3.releasedCount, 1);
  });
}

test('a delayed party update never follows the former target into storage or removes the last pet', async t => {
  const { b, queued } = roster(t, 'queued');
  const [starter, , ordinary] = b.save.party;
  await click(all('.party-hd-strip-slot')[2]);
  await choose('爱心放生');
  await choose('确认放生');
  const moved = { ...b.save, party:[starter], storage:[...b.save.storage,ordinary] };
  const alone = { ...b.save, party:[ordinary], followUid:ordinary.uid };
  assert.equal(queued[0](moved) === moved, true);
  assert.equal(queued[0](alone) === alone, true);
  const reordered = { ...b.save, followUid:b.save.party[1].uid };
  assert.equal(queued[0](reordered).followUid, reordered.followUid);
  const result = queued[0](b.save);
  assert.equal(result.party.length, 5);
  assert.equal(result.followUid, starter.uid);
});

test('the storage lock can be intentionally disabled without risking the only active pet', async t => {
  const { b, pet } = roster(t);
  await b.update(s => ({ ...s, party:[s.party[0]] }));
  const only = b.save.party[0].uid;
  await choose('满级/异色保护');
  await choose(/^星光/);
  await choose('爱心放生');
  await choose('确认放生');
  assert.deepEqual(b.save.storage.map(p => p.uid), [pet.uid]);
  assert.deepEqual(b.save.party.map(p => p.uid), [only]);
  assert.equal(b.save.followUid, only);
  assert.equal(b.save.v3.releasedCount, 1);
});
