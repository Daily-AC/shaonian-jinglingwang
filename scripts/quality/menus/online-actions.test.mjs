import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act } from '../dom.mjs';
import { HomeWorkshopModal } from '../../../src/components/HomeWorkshopModal.tsx';
import { EggHatcheryModal, SummonCircleModal } from '../../../src/components/V3DailyModals.tsx';
import { button, choose, demo, game, tick } from './kit.mjs';
import { actions, settle } from './actions.mjs';

test('a second wash cannot start in flight, and switching companions preserves the original recipient', async t => {
  const b = game(t);
  const first = b.save.party[2];
  const response = Promise.withResolvers();
  const server = actions(b, response.promise);
  b.open(HomeWorkshopModal, {
    initialTab:'iv', initialSpriteUid:first.uid, authoritativeAction:server.bridge,
  });
  const wash = button(/^洗炼强化/);
  await act(async () => { wash.click(); wash.click(); });
  assert.deepEqual(server.calls, [
    ['/api/actions/pet/iv-wash', 'POST', { slotIndex:1, expectedVersion:3, spriteUid:first.uid }],
  ]);
  await choose(/^花冠鹿/);
  await act(async () => {
    response.resolve({
      spriteUid:first.uid, gains:{hp:2, atk:2}, newCrownGrade:5,
      crownedUp:true, unlockedShiny:true, usedStone:true, pearlsSpent:0,
    });
  });
  assert.match(b.toasts.at(-1), /蛮斗熊猫.*异色/);
  assert.equal(button(/^洗炼强化/).disabled, false);
  assert.equal(b.changes, 0);
});

test('roll and upgrade callbacks use the selected companion, with failed requests leaving no charge', async t => {
  const b = game(t);
  const spriteUid = b.save.party[2].uid;
  const server = actions(b, null,
    { spriteUid, oldNature:'固执', newNature:'大胆', cost:400, remainingPearls:119600 },
    { spriteUid, oldNature:'大胆', newNature:'大胆Ⅱ', usedTonic:true, cost:0, remainingPearls:119600 },
  );
  b.open(HomeWorkshopModal, { initialTab:'nature', initialSpriteUid:spriteUid, authoritativeAction:server.bridge });
  await settle(/^随机培育/);
  assert.deepEqual(server.errors, ['VERSION_CONFLICT']);
  assert.deepEqual(b.toasts, []);
  await settle(/^随机培育/);
  assert.match(b.toasts.at(-1), /蛮斗熊猫.*大胆/);
  await settle(/^进阶性格/);
  assert.match(b.toasts.at(-1), /蛮斗熊猫.*大胆Ⅱ/);
  const target = { slotIndex:1, expectedVersion:3, spriteUid };
  assert.deepEqual(server.calls, [
    ['/api/actions/pet/nature-roll', 'POST', target],
    ['/api/actions/pet/nature-roll', 'POST', target],
    ['/api/actions/pet/nature-upgrade', 'POST', target],
  ]);
  assert.equal(b.changes, 0);
});

test('the summon circle announces a confirmed shiny offer and stays quiet after version conflicts', async t => {
  const b = game(t);
  const server = actions(b, {
    mode:'free', level:1, exp:0, cap:90, pearlsSpent:0, speciesName:'火芯兔',
    offer:{ speciesId:'huoxintu', gender:'female', natureId:'平常', quality:5, isShiny:true, claimed:false, abandoned:false },
  });
  b.open(SummonCircleModal, { authoritativeAction:server.bridge });
  await settle(/^唤醒今日法阵/);
  assert.match(b.toasts.at(-1), /五品异色.*火芯兔/);
  await settle(/^珍珠召唤/);
  await settle(/^扩建/);
  const endpoint = '/api/actions/gacha/summon-roll';
  const base = { slotIndex:1, expectedVersion:3 };
  assert.deepEqual(server.calls, [
    [endpoint, 'POST', { ...base, action:'roll', tier:'free' }],
    [endpoint, 'POST', { ...base, action:'roll', tier:'pearl' }],
    [endpoint, 'POST', { ...base, action:'expand' }],
  ]);
  assert.deepEqual(server.errors, ['VERSION_CONFLICT','VERSION_CONFLICT']);
  assert.equal(b.toasts.length, 1);
  assert.equal(b.changes, 0);
});

for (const closed of [false,true]) {
  test('server hatch reveal ' + (closed ? 'does not reopen a closed panel' : 'waits for its final frame'), async t => {
    const start = demo();
    start.items.egg_silver = 1;
    const b = game(t, start);
    const server = actions(b, {
      action:'hatch', tier:'silver', itemId:'egg_silver', eggCount:0, sprite:b.save.storage[0],
      destination:'storage', speciesName:'伊特诺斯', isShiny:true, crownGrade:5,
    });
    b.open(EggHatcheryModal, { authoritativeAction:server.bridge, onPickupToast:b.action('pickup') });
    await settle('立即孵化');
    assert.deepEqual(server.calls, [
      ['/api/actions/gacha/egg-shop', 'POST', { slotIndex:1, expectedVersion:3, action:'hatch', tier:'silver' }],
    ]);
    if (closed) b.close();
    b.advance(759);
    assert.deepEqual(b.events, []);
    b.advance(1);
    await tick();
    if (closed) {
      assert.deepEqual(b.events, []);
      assert.deepEqual(b.toasts, []);
    } else {
      assert.equal(b.events[0][1].destination, 'warehouse');
      assert.match(b.toasts.at(-1), /伊特诺斯.*精灵仓库/);
    }
    assert.equal(b.changes, 0);
  });
}
