import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calcStats, createSpriteInstance } from '../../../src/engine/core.ts';
import { COSTUMES_BY_ID } from '../../../src/data/world.ts';
import { SPECIES } from '../../../src/data/sprites.ts';
import { draws, fraction, game, keys, refuses, stats } from './fixture.mjs';

test('upgrades always resolve a current party member, never a missing or stored UID', (t) => {
  const { send, get } = game(t, (save) => { save.storage.push(createSpriteInstance('bobo', 15)); });
  const before = get();
  for (const action of ['petIvWash', 'petNatureRoll', 'petNatureUpgrade', 'petEvAllocate', 'petMegaEvolve']) {
    for (const spriteUid of [undefined, 2, ' ']) {
      refuses(() => send(action, { spriteUid }), 'INVALID_SPRITE_UID');
    }
    const spriteUid = before.save.storage[0].uid;
    refuses(() => send(action, { spriteUid, stat: 'hp', amount: 1 }), 'SPRITE_NOT_FOUND', 404, '在随身队伍里没有找到这只精灵哦！');
    if (action === 'petEvAllocate') refuses(() => send(action, { spriteUid, reset: true }), 'SPRITE_NOT_FOUND', 404);
  }
  assert.deepEqual(get(), before);
});

test('ordinary IV training advances the weakest available stats, respects 25 and spends a single attempt', (t) => {
  const { send, edit, uid, get, quotas } = game(t);
  const draw = draws(t);
  const wash = (useVoucher) => send('petIvWash', { spriteUid: ' ' + uid + ' ', useVoucher });
  edit((s) => {
    s.pearls = 799;
    s.party[0].ivs = { hp: 25, atk: 24, def: 23, spatk: 21, spdef: 22, spd: 8 };
  });
  refuses(wash, 'INSUFFICIENT_PEARLS', 409);
  assert.equal(quotas.getQuotaState(1).activities.iv_upgrade.usedCount, 0);
  edit((s) => { s.pearls = 1600; });
  draw(fraction(400000), [1, 4, 2], [1, 4, 3], [1, 4, 1]);
  const first = wash();
  assert.deepEqual(first.result.gains, { spd: 2, spatk: 3, spdef: 1 });
  assert.equal(first.result.usedStone, false);
  assert.equal(first.result.pearlsSpent, 800);
  assert.equal(first.save.pearls, 800);
  assert.equal(first.save.daily.ivAttemptsLeft, 4);
  assert.equal(first.quotaState.activities.iv_upgrade.remaining, 4);
  assert.deepEqual(first.save.party[0].ivs, { hp: 25, atk: 24, def: 23, spatk: 24, spdef: 23, spd: 10 });
  draw(fraction(399999), ...Array(4).fill([1, 4, 3]));
  const second = wash();
  assert.deepEqual(second.result.gains, { spd: 3, def: 2, spdef: 2, atk: 1 });
  assert.equal(second.save.pearls, 0);
  assert.equal(second.save.daily.ivAttemptsLeft, 3);
  edit((s) => { s.party[0].ivs = stats(25); });
  refuses(wash, 'IV_CAP_NEEDS_STONE', 409);
  assert.equal(get().save.daily.ivAttemptsLeft, 3);
  edit((s) => { s.party[0].ivs = stats(31); s.items.iv_stone = 1; });
  refuses(wash, 'ALREADY_MAX_IV', 409);
  assert.equal(get().save.items.iv_stone, 1);
});

test('stones apply to every eligible stat, cap at 31 and do not revive a fainted pet', (t) => {
  const { send, uid, edit, quotas } = game(t, (s) => {
    s.items.iv_stone = 2;
    s.pearls = 0;
    const pet = s.party[0];
    pet.ivs = { hp: 29, atk: 30, def: 31, spatk: 29, spdef: 30, spd: 29 };
    pet.hp = 0;
    pet.crownGrade = 4;
    pet.isShiny = false;
  });
  const got = send('petIvWash', { spriteUid: uid });
  assert.deepEqual(got.result, {
    spriteUid: uid, gains: { hp: 2, atk: 1, spatk: 2, spdef: 1, spd: 2 },
    usedStone: true, newCrownGrade: 5, unlockedShiny: true, crownedUp: true, pearlsSpent: 0,
  });
  assert.deepEqual(got.save.party[0].ivs, stats(31));
  assert.equal(got.save.party[0].hp, 0);
  assert.equal(got.save.party[0].isShiny, true);
  assert.equal(got.save.items.iv_stone, 1);
  quotas.updateQuotaConfig({ iv_upgrade: { mode: 'unlimited', limit: 0 } });
  edit((s) => { s.party[0].ivs = stats(8); s.party[0].hp = 3; });
  const retry = send('petIvWash', { spriteUid: uid });
  assert.equal(retry.result.unlockedShiny, false);
  assert.equal(retry.result.crownedUp, false);
  assert.equal(retry.save.party[0].isShiny, true);
  assert.equal(retry.save.daily.ivAttemptsLeft, 4);
  assert.equal(retry.save.items.iv_stone, 0);
});

test('EV training spends actual allocated points, enforces 255 and 510, and refunds once', (t) => {
  const { send, uid, edit, get } = game(t);
  const place = (stat, amount) => send('petEvAllocate', { spriteUid: uid, stat, amount });
  const reset = () => send('petEvAllocate', { spriteUid: uid, reset: true });
  refuses(reset, 'NO_EV_TO_RESET', 409);
  for (const invalid of [null, '', 'power', 'HP']) refuses(() => place(invalid, 1), 'INVALID_STAT');
  for (const value of [undefined, 0, 511, '1', 2.5]) refuses(() => place('hp', value), 'INVALID_AMOUNT');
  refuses(() => place('hp', 1), 'INSUFFICIENT_EV_POOL', 409, '努力值池点数不太够哦（当前可用 0 点）。');
  edit((s) => { s.v3.evPool = 1024; });
  for (const stat of keys) {
    const result = place(stat, 1);
    assert.equal(result.result.newStatEv, 1);
    assert.equal(result.save.party[0].evs[stat], 1);
  }
  assert.deepEqual(place('hp', 510).result, {
    spriteUid: uid, stat: 'hp', allocated: 254, newStatEv: 255, totalEv: 260, remainingEvPool: 764,
  });
  refuses(() => place('hp', 1), 'EV_STAT_LIMIT', 409, '这项能力的努力值已经达到 255 上限啦！');
  assert.equal(place('spd', 255).result.allocated, 250);
  refuses(() => place('atk', 1), 'EV_TOTAL_LIMIT', 409, '这只精灵的总努力值已经达到 510 上限啦！');
  refuses(reset, 'INSUFFICIENT_ITEMS', 409);
  assert.equal(get().save.v3.evPool, 514);
  edit((s) => { s.items.ev_reset_tonic = 1; });
  assert.deepEqual(reset().result, {
    spriteUid: uid, reset: true, allocated: 0, refunded: 510, remainingEvPool: 1024, totalEv: 0,
  });
  assert.deepEqual(get().save.party[0].evs, stats(0));
  assert.equal(get().save.items.ev_reset_tonic, 0);
  refuses(reset, 'NO_EV_TO_RESET', 409);
});

test('a nature reroll excludes the old base and upgrade prefers one tonic over currency', (t) => {
  const { send, uid, edit, quotas, get } = game(t, (s) => { s.pearls = 399; });
  const retry = (useVoucher) => send('petNatureRoll', { spriteUid: uid, useVoucher });
  const improve = () => send('petNatureUpgrade', { spriteUid: uid });
  refuses(retry, 'INSUFFICIENT_PEARLS', 409);
  refuses(improve, 'INSUFFICIENT_PEARLS', 409);
  edit((s) => { s.pearls = 4500; });
  const initial = improve();
  assert.deepEqual(initial.result, {
    spriteUid: uid, oldNature: '平常', newNature: '固执Ⅱ', usedTonic: false, cost: 4500, remainingPearls: 0,
  });
  refuses(improve, 'ALREADY_UPGRADED', 409, '这只精灵已经是高阶性格【固执Ⅱ】啦！');
  draws(t, 0);
  edit((s) => { s.pearls = 800; s.items.nature_tonic = 1; });
  const rolled = retry();
  const changed = rolled.result.newNature;
  assert.equal(rolled.result.oldNature, '固执Ⅱ');
  assert.notEqual(changed, '固执');
  assert.notEqual(changed, '平常');
  assert.equal(rolled.result.cost, 400);
  assert.equal(rolled.save.pearls, 400);
  assert.equal(rolled.save.daily.natureAttemptsLeft, 2);
  assert.equal(rolled.quotaState.activities.nature_roll.usedCount, 1);
  const next = improve();
  assert.deepEqual(next.result, {
    spriteUid: uid, oldNature: changed, newNature: changed + 'Ⅱ', usedTonic: true, cost: 0, remainingPearls: 400,
  });
  assert.equal(next.save.items.nature_tonic, 0);
  quotas.updateQuotaConfig({ nature_roll: { mode: 'unlimited', limit: 0 } });
  assert.notEqual(retry().result.newNature, changed);
  assert.equal(get().save.daily.natureAttemptsLeft, 2);
  assert.equal(get().save.pearls, 0);
});

test('mega evolution upgrades the chosen member in place and records full stat deltas without replacing the starter', (t) => {
  const { send, edit, uid, get } = game(t);
  const evolve = (spriteUid) => send('petMegaEvolve', { spriteUid });
  refuses(() => evolve(uid), 'CANNOT_MEGA_EVOLVE', 409);
  const guest = createSpriteInstance('huobaotu', 39, { ivs: stats(20), gender: 'M', nature: '平常' });
  edit((s) => { s.party.push(guest); });
  refuses(() => evolve(guest.uid), 'LEVEL_TOO_LOW', 409, '需要升到 Lv.40 才能觉醒超进化哦！');
  edit((s) => { s.party[1].level = 40; s.party[1].hp = 1; });
  const before = get().save;
  const bonus = COSTUMES_BY_ID[before.equippedCostumeId].bonus;
  const initial = calcStats(before.party[1], bonus);
  const { save, result } = evolve('  ' + guest.uid + ' ');
  assert.deepEqual(save.party[0], before.party[0]);
  assert.equal(result.spriteUid, guest.uid);
  assert.equal(result.fromSpeciesId, 'huobaotu');
  assert.equal(result.toSpeciesId, 'yanjingtu');
  assert.equal(result.fromName, SPECIES.huobaotu.name);
  assert.equal(result.toName, SPECIES.yanjingtu.name);
  assert.equal(result.isShiny, save.party[1].isShiny);
  assert.equal(result.newCrownGrade, save.party[1].crownGrade);
  assert.equal(save.party[1].uid, guest.uid);
  const updated = calcStats(save.party[1], bonus);
  assert.equal(save.party[1].hp, updated.hp);
  assert.deepEqual(result.statDelta, Object.fromEntries(keys.map((key) => [key, updated[key] - initial[key]])));
  assert.ok(save.caughtSpecies.includes('yanjingtu') && save.seenSpecies.includes('yanjingtu'));
  assert.equal(save.stats.megaEvolutions, 1);
  refuses(() => evolve(guest.uid), 'CANNOT_MEGA_EVOLVE', 409);
});

test('a pending regular evolution cannot be skipped by requesting a mega form', (t) => {
  const { uid, edit, send } = game(t);
  const first = SPECIES.huoxintu;
  try {
    SPECIES.huoxintu = { ...first, megaTo: 'yanjingtu', recommendedNature: '' };
    edit((s) => { s.party[0].level = 41; });
    refuses(() => send('petMegaEvolve', { spriteUid: uid }), 'NEEDS_REGULAR_EVOLVE', 409,
      '请先让伙伴完成常规进化，再来觉醒超进化吧！');
    assert.equal(send('petNatureUpgrade', { spriteUid: uid }).result.newNature, '固执Ⅱ');
  } finally {
    SPECIES.huoxintu = first;
  }
});
