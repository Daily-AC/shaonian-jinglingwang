import assert from 'node:assert/strict';
import test from 'node:test';
import { all, click, flush, input, mount, one, prepare } from './support.mjs';
import { preview } from './game.mjs';
import { EVENT_LIMITED_SPECIES_IDS } from '../../../src/data/eventSpecies.ts';
import { AWAKENINGS } from '../../../src/data/exp1Species.ts';
import { TOUR_BADGES } from '../../../src/data/exp1World.ts';
import { PLAYABLE_SPECIES, SPECIES } from '../../../src/data/sprites.ts';
import { GYMS_24_ARCHIVE } from '../../../src/data/world.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import { eligible, sequenceFor } from '../../../src/engine/islandTour.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import {
  buildSpeciesEvoChain,
  computeRoute19PetGap,
  evaluateRoute19Awakening,
  formatRoute19MissingBadgeSummary,
  formatRoute19PartyGuide,
  formatRoute19PokedexGuide,
  formatRoute19StorageGuide,
  formatRoute19StorageHint,
  getRoute19AwakeningForBase,
  getRoute19AwakeningForMega,
  getRoute19AwakeningForSpecies,
  pickInitialRoute19AwakeningIndex,
  ROUTE19_AWAKENING_FRIENDSHIP,
  ROUTE19_AWAKENING_LEVEL,
  ROUTE19_AWAKENINGS,
  summarizeRoute19Badges,
} from '../../../src/engine/route19Awakening.ts';
import { MegaAwakeningV2 } from '../../../src/v2/island/MegaAwakeningV2.tsx';
import { PartyV2 } from '../../../src/v2/party/PartyV2.tsx';
import { SpriteStorageV2 } from '../../../src/v2/party/SpriteStorageV2.tsx';
import { PokedexV2 } from '../../../src/v2/dex/PokedexV2.tsx';

const textOf = (el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

function makeBaseSave(overrides = {}) {
  const save = createFreshSave(0, '测试旅人', 'M', '0001 源深镇', 'huoxintu', '10082014');
  return {
    ...save,
    mapId: 'route19',
    badges: [...TOUR_BADGES],
    party: [createSpriteInstance('huobaotu', 65, { friendship: 3, isStarter: true })],
    storage: [],
    ...overrides,
  };
}

function renderLab(t, save, submit = async () => null) {
  prepare(t);
  return mount(MegaAwakeningV2, {
    save,
    now: Date.UTC(2026, 11, 31, 4),
    busy: false,
    submit,
    fight: () => {},
  });
}

test('single-source mapping covers all 12 gym aces & connects every evolution chain without affecting non-Route-19 species', () => {
  assert.equal(ROUTE19_AWAKENINGS.length, 12);
  assert.equal(AWAKENINGS.length, 12);

  const route19Ids = new Set();
  for (let i = 0; i < AWAKENINGS.length; i++) {
    const [baseId, megaId] = AWAKENINGS[i];
    route19Ids.add(baseId);
    route19Ids.add(megaId);

    const info = ROUTE19_AWAKENINGS[i];
    assert.equal(info.index, i);
    assert.equal(info.gymOrder, i + 1);
    assert.equal(info.badgeId, TOUR_BADGES[i]);
    assert.equal(info.badgeName, GYMS_24_ARCHIVE[i].badgeName);
    assert.equal(info.baseSpeciesId, baseId);
    assert.equal(info.megaSpeciesId, megaId);
    assert.equal(info.baseName, SPECIES[baseId].name);
    assert.equal(info.megaName, SPECIES[megaId].name);

    assert.equal(getRoute19AwakeningForBase(baseId)?.index, i);
    assert.equal(getRoute19AwakeningForMega(megaId)?.index, i);
    assert.equal(getRoute19AwakeningForSpecies(baseId)?.role, 'base');
    assert.equal(getRoute19AwakeningForSpecies(megaId)?.role, 'mega');

    const baseDexGuide = formatRoute19PokedexGuide(baseId);
    const megaDexGuide = formatRoute19PokedexGuide(megaId);
    assert.ok(baseDexGuide && baseDexGuide.text.includes('张博士') && baseDexGuide.text.includes('无需晶核'));
    assert.ok(baseDexGuide.text.includes(info.megaName) && baseDexGuide.text.includes(info.badgeName));
    assert.ok(megaDexGuide && megaDexGuide.text.includes('张博士') && megaDexGuide.text.includes('无需晶核'));
    assert.ok(megaDexGuide.text.includes(info.baseName) && megaDexGuide.text.includes(info.badgeName));

    // Evolution chain in PokedexV2 must connect base and awakened mega for all 12 lines
    const chainFromBase = buildSpeciesEvoChain(SPECIES[baseId]).map((s) => s.id);
    const chainFromMega = buildSpeciesEvoChain(SPECIES[megaId]).map((s) => s.id);
    assert.deepEqual(chainFromBase, chainFromMega, `evo chain mismatch for gym ${i + 1}`);
    assert.ok(chainFromBase.includes(baseId) && chainFromBase.includes(megaId));
    assert.ok(chainFromBase.indexOf(baseId) < chainFromBase.indexOf(megaId));
  }

  // Spot check 3-stage lines previously broken in PokedexV2
  assert.deepEqual(
    buildSpeciesEvoChain(SPECIES.shandianliequan).map((s) => s.id),
    ['orig_029', 'shandianliequan', 'orig_167'],
  );
  assert.deepEqual(
    buildSpeciesEvoChain(SPECIES.lianpaoyu).map((s) => s.id),
    ['orig_058', 'orig_059', 'lianpaoyu'],
  );
  assert.deepEqual(
    buildSpeciesEvoChain(SPECIES.orig_228).map((s) => s.id),
    ['orig_080', 'orig_081', 'orig_228'],
  );

  // Non-Route-19 species (starters, crystal-core megas, normal & legendary pets) stay 100% untouched
  for (const id of ['huoxintu', 'huobaotu', 'yanjingtu', 'caojingshou', 'shuijingxiong', 'kelebing', 'xiannvlong', 'orig_029']) {
    assert.equal(route19Ids.has(id), false);
    assert.equal(getRoute19AwakeningForSpecies(id), null);
    assert.equal(formatRoute19PokedexGuide(id), null);
    const pet = createSpriteInstance(id, 50, { friendship: 2 });
    assert.equal(formatRoute19PartyGuide({ badges: TOUR_BADGES }, pet), null);
    assert.equal(formatRoute19StorageHint({ badges: TOUR_BADGES }, pet, 'storage'), null);
  }

  // Starter 4-stage chain remains identical
  assert.deepEqual(
    buildSpeciesEvoChain(SPECIES.huobaotu).map((s) => s.id),
    ['huoxintu', 'huoweitu', 'huobaotu', 'yanjingtu'],
  );
});

test('anti-case 1: missing badge (0 badges, 5 badges, out-of-order badge) blocks awakening even with Lv.100 & friendship 5 pet', (t) => {
  const maxDog = createSpriteInstance('shandianliequan', 100, { friendship: 5 });

  for (const badges of [[], TOUR_BADGES.slice(0, 5), ['badge_thunder']]) {
    const save = makeBaseSave({ badges, party: [maxDog] });
    assert.equal(eligible(save, maxDog.uid), -1);
    const res = evaluateRoute19Awakening(save, 5);
    assert.equal(res.status, 'missing_badge');
    assert.equal(res.badgeMet, false);
    assert.equal(res.partner, null);
    assert.equal(res.partyPool.anyMeetsGrowth, true);
  }

  // Render MegaAwakeningV2 with 5 badges and Lv.100 shandianliequan
  const save5 = makeBaseSave({ badges: TOUR_BADGES.slice(0, 5), party: [maxDog] });
  renderLab(t, save5);
  assert.equal(one('[data-route19-status]').getAttribute('data-route19-status'), 'missing_badge');
  assert.equal(all('.tour-notes').length, 0);
  const text = textOf(one('.tour-detail'));
  assert.match(text, /缺少第 6 馆「天雷勋章」/);
  assert.match(text, /前 6 馆已集齐 5\/6/);
  assert.equal(text.includes('可免费觉醒'), false);
  assert.equal(all('[title]').length, 0);
});

test('out-of-order badges stay factually accurate and numerically consistent across Lab, Party and Storage', (t) => {
  // Case 1: 1-8 + 10 (9 badges total, missing ONLY Gym 9 斗士勋章)
  const badges1to8Plus10 = [...TOUR_BADGES.slice(0, 8), TOUR_BADGES[9]];
  const bugPet = createSpriteInstance('wushitanglang', 100, { friendship: 5 });
  const fightPet = createSpriteInstance('orig_076', 100, { friendship: 5 });
  const saveGap9 = makeBaseSave({
    badges: badges1to8Plus10,
    party: [bugPet, fightPet],
    storage: [createSpriteInstance('wushitanglang', 100, { friendship: 5 })],
  });

  // Gym 10 (虫群勋章): player ALREADY owns 虫群勋章; only missing predecessor Gym 9 斗士勋章 -> 9/10
  const eval10 = evaluateRoute19Awakening(saveGap9, 9);
  assert.equal(eval10.status, 'missing_badge');
  assert.equal(eval10.hasTargetBadgeDirectly, true);
  assert.equal(eval10.ownedInRequiredCount, 9);
  assert.equal(eval10.requiredRank, 10);
  assert.equal(eval10.missingBadgeCount, 1);
  assert.deepEqual(
    eval10.missingPredecessorBadges.map((b) => b.gymOrder),
    [9],
  );
  const lab10 = formatRoute19MissingBadgeSummary(eval10.badgeProgress, eval10.info, 'lab');
  const party10 = formatRoute19PartyGuide(saveGap9, bugPet);
  const storage10 = formatRoute19StorageGuide(saveGap9, saveGap9.storage[0], 'storage');
  assert.match(lab10, /已获「虫群勋章」/);
  assert.match(lab10, /缺前置第 9 馆「斗士勋章」/);
  assert.match(lab10, /前 10 馆已集齐 9\/10/);
  assert.equal(lab10.includes('8/10'), false);
  assert.match(party10.text, /缺前置第 9 馆斗士勋章/);
  assert.equal(party10.text.includes('缺第 10 馆虫群勋章'), false);
  assert.match(storage10.detail, /缺前置第9馆斗士勋章/);
  assert.equal(storage10.detail.includes('虫群勋章'), false);

  // Gym 9 (斗士勋章): missing target only -> 8/9 of first 9 gyms
  const eval9 = evaluateRoute19Awakening(saveGap9, 8);
  assert.equal(eval9.ownedInRequiredCount, 8);
  assert.equal(eval9.requiredRank, 9);
  const lab9 = formatRoute19MissingBadgeSummary(eval9.badgeProgress, eval9.info, 'lab');
  assert.match(lab9, /缺少第 9 馆「斗士勋章」（前 9 馆已集齐 8\/9）/);

  // Render Lab on Gym 10 (initial pick focuses first party ace wushitanglang -> index 9)
  renderLab(t, saveGap9);
  const renderedLab10 = textOf(one('.tour-detail'));
  assert.match(renderedLab10, /已获「虫群勋章」/);
  assert.match(renderedLab10, /缺前置第 9 馆「斗士勋章」/);
  assert.match(renderedLab10, /前 10 馆已集齐 9\/10/);
  assert.equal(renderedLab10.includes('8/10'), false);

  // Case 2: Missing Gyms 8 & 9 (has 1-7 + 10) viewing Gym 11 (冰雪勋章)
  const badgesMiss89 = [...TOUR_BADGES.slice(0, 7), TOUR_BADGES[9]];
  const icePet = createSpriteInstance('xueweishi', 80, { friendship: 2 });
  const saveMiss89 = makeBaseSave({ badges: badgesMiss89, party: [icePet], storage: [icePet] });
  const eval11 = evaluateRoute19Awakening(saveMiss89, 10);
  assert.equal(eval11.status, 'missing_badge');
  assert.equal(eval11.hasTargetBadgeDirectly, false);
  assert.equal(eval11.ownedInRequiredCount, 8);
  assert.equal(eval11.requiredRank, 11);
  assert.deepEqual(
    eval11.missingPredecessorBadges.map((b) => b.gymOrder),
    [8, 9],
  );
  const lab11 = formatRoute19MissingBadgeSummary(eval11.badgeProgress, eval11.info, 'lab');
  const party11 = formatRoute19PartyGuide(saveMiss89, icePet);
  const storage11 = formatRoute19StorageGuide(saveMiss89, icePet, 'storage');
  assert.match(lab11, /缺少第 11 馆「冰雪勋章」及前置 2 馆/);
  assert.match(lab11, /首缺第 8 馆「飓风勋章」/);
  assert.match(lab11, /前 11 馆 8\/11/);
  assert.match(party11.text, /缺第 11 馆冰雪勋章及前置 2 馆（首缺第 8 馆飓风勋章）/);
  assert.match(storage11.detail, /缺冰雪勋章及前置2馆/);

  // Case 3: Front 5 gyms out-of-order (has Gym 2 烈焰勋章 + Gym 5 钢烈勋章, missing 1, 3, 4)
  const front5OutOfOrder = [TOUR_BADGES[1], TOUR_BADGES[4]];
  const cat = createSpriteInstance('juanjuanmao', 100, { friendship: 5 });
  const crab = createSpriteInstance('cilijuxie', 60, { friendship: 2 });
  const ape = createSpriteInstance('feifeitouling', 100, { friendship: 5 });
  const saveFront5 = makeBaseSave({ badges: front5OutOfOrder, party: [cat, crab, ape] });

  // Gym 2 (has 烈焰勋章, missing Gym 1)
  const bp2 = summarizeRoute19Badges(front5OutOfOrder, ROUTE19_AWAKENINGS[1]);
  assert.equal(bp2.ownedInRequiredCount, 1);
  assert.equal(bp2.hasTargetBadgeDirectly, true);
  assert.match(formatRoute19MissingBadgeSummary(bp2, ROUTE19_AWAKENINGS[1], 'lab'), /已获「烈焰勋章」，缺前置第 1 馆「胜利勋章」（前 2 馆已集齐 1\/2）/);
  assert.match(formatRoute19PartyGuide(saveFront5, cat).text, /缺前置第 1 馆胜利勋章/);
  assert.equal(formatRoute19PartyGuide(saveFront5, cat).text.includes('缺第 2 馆烈焰勋章'), false);
  assert.match(formatRoute19StorageGuide(saveFront5, cat, 'storage').detail, /缺前置第1馆胜利勋章/);

  // Gym 5 (has 钢烈勋章, missing Gyms 1, 3, 4) + dual-path crystal core consistency in guide state
  const bp5 = summarizeRoute19Badges(front5OutOfOrder, ROUTE19_AWAKENINGS[4]);
  assert.equal(bp5.ownedInRequiredCount, 2);
  assert.equal(bp5.missingPredecessorBadges.length, 3);
  assert.match(formatRoute19MissingBadgeSummary(bp5, ROUTE19_AWAKENINGS[4], 'lab'), /已获「钢烈勋章」，缺前置 3 馆（首缺第 1 馆「胜利勋章」，前 5 馆 2\/5）/);
  const crabGuide = formatRoute19PartyGuide(saveFront5, crab);
  assert.match(crabGuide.text, /无需晶核，也可用晶核/);
  assert.match(crabGuide.text, /缺前置 3 馆（首缺第 1 馆胜利勋章）/);
  assert.equal(crabGuide.text.includes('缺第 5 馆钢烈勋章'), false);
  assert.match(formatRoute19StorageGuide(saveFront5, crab, 'storage').detail, /缺前置3馆·先补胜利勋章/);

  // Gym 1 (missing Gym 1 only)
  const bp1 = summarizeRoute19Badges(front5OutOfOrder, ROUTE19_AWAKENINGS[0]);
  assert.equal(bp1.ownedInRequiredCount, 0);
  assert.match(formatRoute19MissingBadgeSummary(bp1, ROUTE19_AWAKENINGS[0], 'lab'), /缺少第 1 馆「胜利勋章」（前 1 馆已集齐 0\/1）/);
  assert.match(formatRoute19PartyGuide(saveFront5, ape).text, /缺第 1 馆胜利勋章/);
  assert.match(formatRoute19PartyGuide(saveFront5, ape).text, /无需晶核，也可用晶核/);
});

test('anti-case 2: dual same-species pets in party (Lv.50 f4 + Lv.99 f1) & party+storage split stay 100% co-sourced with eligible()', (t) => {
  const dogA = createSpriteInstance('shandianliequan', 50, { friendship: 4 });
  const dogB = createSpriteInstance('shandianliequan', 99, { friendship: 1 });
  const saveDualParty = makeBaseSave({
    badges: TOUR_BADGES.slice(0, 6),
    party: [dogA, dogB],
    storage: [],
  });

  assert.equal(eligible(saveDualParty, dogA.uid), -1);
  assert.equal(eligible(saveDualParty, dogB.uid), -1);
  const evalDual = evaluateRoute19Awakening(saveDualParty, 5);
  assert.equal(evalDual.status, 'missing_growth');
  assert.equal(evalDual.partner, null);
  assert.equal(evalDual.partyPool.minLevelGap, 1);
  assert.equal(evalDual.partyPool.minFriendshipGap, 1);

  renderLab(t, saveDualParty);
  assert.equal(one('[data-route19-status]').getAttribute('data-route19-status'), 'missing_growth');
  assert.equal(all('.tour-notes').length, 0);
  const dualText = textOf(one('.tour-detail'));
  assert.match(dualText, /还差 1 级达 Lv\.100/);
  assert.match(dualText, /亲密差 1 级/);
  assert.match(dualText, /二选一/);
  assert.equal(dualText.includes('NaN'), false);

  // One weak pet in party + one Lv.100 pet in storage: NOT ready (eligible() requires party), plus storage hint!
  const dogPartyWeak = createSpriteInstance('shandianliequan', 50, { friendship: 1 });
  const dogStorageReady = createSpriteInstance('shandianliequan', 100, { friendship: 0 });
  const saveSplit = makeBaseSave({
    badges: TOUR_BADGES.slice(0, 6),
    party: [dogPartyWeak],
    storage: [dogStorageReady],
  });
  const evalSplit = evaluateRoute19Awakening(saveSplit, 5);
  assert.equal(evalSplit.status, 'missing_growth');
  assert.equal(evalSplit.partner, null);
  assert.equal(evalSplit.partyPool.minLevelGap, 50);
  assert.equal(evalSplit.partyPool.minFriendshipGap, 4);
  assert.equal(evalSplit.storageHasReadyCandidate, true);
  assert.equal(evalSplit.storageHasCloserCandidate, true);

  // Storage-only (0 in party, 1 in storage)
  const dogStorage88 = createSpriteInstance('shandianliequan', 88, { friendship: 2 });
  const saveStorageOnly = makeBaseSave({
    badges: TOUR_BADGES.slice(0, 6),
    party: [createSpriteInstance('huobaotu', 65)],
    storage: [dogStorage88],
  });
  const evalStorage = evaluateRoute19Awakening(saveStorageOnly, 5);
  assert.equal(evalStorage.status, 'in_storage');
  assert.equal(evalStorage.partner, null);
  assert.equal(evalStorage.storagePool.minLevelGap, 12);
  assert.equal(evalStorage.storagePool.minFriendshipGap, 3);

  // Missing species altogether (0 in party, 0 in storage) -> zero NaN
  const saveNone = makeBaseSave({
    badges: TOUR_BADGES.slice(0, 6),
    party: [createSpriteInstance('huobaotu', 65)],
    storage: [],
  });
  const evalNone = evaluateRoute19Awakening(saveNone, 5);
  assert.equal(evalNone.status, 'missing_species');
  assert.equal(evalNone.partyPool.minLevelGap, null);
  assert.equal(evalNone.storagePool.minLevelGap, null);
});

test('anti-case 3 & 4: level-only or friendship-only is immediately ready; extreme values clamp >= 0 without NaN', async (t) => {
  const overMax = computeRoute19PetGap({ uid: 'u1', level: 120, friendship: 9 });
  assert.equal(overMax.levelGap, 0);
  assert.equal(overMax.friendshipGap, 0);
  assert.equal(overMax.meetsGrowth, true);

  const exactMax = computeRoute19PetGap({ uid: 'u2', level: ROUTE19_AWAKENING_LEVEL, friendship: 0 });
  assert.equal(exactMax.levelGap, 0);
  assert.equal(exactMax.friendshipGap, ROUTE19_AWAKENING_FRIENDSHIP);
  assert.equal(exactMax.meetsGrowth, true);

  const friendOnly = computeRoute19PetGap({ uid: 'u3', level: 1, friendship: ROUTE19_AWAKENING_FRIENDSHIP });
  assert.equal(friendOnly.levelGap, 99);
  assert.equal(friendOnly.friendshipGap, 0);
  assert.equal(friendOnly.meetsGrowth, true);

  const malformed = computeRoute19PetGap({ uid: 'u4', level: Number.NaN, friendship: -3 });
  assert.equal(malformed.levelGap, ROUTE19_AWAKENING_LEVEL);
  assert.equal(malformed.friendshipGap, ROUTE19_AWAKENING_FRIENDSHIP);
  assert.equal(malformed.meetsGrowth, false);

  // Lv.100 & friendship 0 -> ready
  const lvOnlyPet = createSpriteInstance('shandianliequan', 100, { friendship: 0 });
  const saveLvOnly = makeBaseSave({ badges: TOUR_BADGES.slice(0, 6), party: [lvOnlyPet] });
  assert.equal(eligible(saveLvOnly, lvOnlyPet.uid), 5);
  assert.equal(evaluateRoute19Awakening(saveLvOnly, 5).status, 'ready');

  // Lv.1 & friendship 5 -> ready & interactive rhythm submits cleanly
  const fOnlyPet = createSpriteInstance('shandianliequan', 1, { friendship: 5 });
  const saveFOnly = makeBaseSave({ badges: TOUR_BADGES.slice(0, 6), party: [fOnlyPet] });
  assert.equal(eligible(saveFOnly, fOnlyPet.uid), 5);
  assert.equal(evaluateRoute19Awakening(saveFOnly, 5).status, 'ready');

  let submitted = null;
  renderLab(t, saveFOnly, async (uid, seq) => {
    submitted = { uid, seq };
    return { message: '心意相通，觉醒成功！', evolved: 'orig_167' };
  });
  assert.equal(one('[data-route19-status]').getAttribute('data-route19-status'), 'ready');
  const readyText = textOf(one('.tour-detail'));
  assert.match(readyText, /可免费觉醒/);
  assert.equal(readyText.includes('还差'), false);
  const noteBtns = all('.tour-notes button');
  assert.equal(noteBtns.length, 3);

  const seq = sequenceFor(5);
  for (const ch of seq) {
    click(noteBtns[Number(ch)]);
  }
  await flush();
  assert.deepEqual(submitted, { uid: fOnlyPet.uid, seq });
  assert.equal(one('[data-route19-status]').getAttribute('data-route19-status'), 'just_awakened');
  const doneText = textOf(one('.tour-detail'));
  assert.match(doneText, /觉醒成功/);
  assert.equal(doneText.includes('还差'), false);
});

test('already_awakened state shows clean completed state with zero unmet-gap copy, and legacy saves without v4 work read-only', (t) => {
  // Legacy save with v4 undefined
  const legacy = createFreshSave(0, '旧档旅人', 'F', '0001 源深镇', 'youyalu', '10082015');
  assert.equal(legacy.v4, undefined);
  const beforeJson = JSON.stringify(legacy);
  for (let i = 0; i < 12; i++) {
    const res = evaluateRoute19Awakening(legacy, i);
    assert.equal(res.status, 'missing_badge');
    assert.equal(res.partner, null);
  }
  assert.equal(JSON.stringify(legacy), beforeJson, 'evaluation must never mutate legacy save');

  // Already awakened state (bit set + mega in party, no unawakened base)
  const leiting = createSpriteInstance('orig_167', 100, { friendship: 5 });
  const saveAwakened = makeBaseSave({
    badges: [...TOUR_BADGES],
    party: [leiting],
    v4: {
      ver: 1,
      essence: 0,
      riftCoins: 0,
      domainShards: {},
      fusion: { count: 0, pity: 0, unlockedBitset: '', recent: [] },
      tower: { bestFloor: 0, bestScore: 0, meta: {}, run: null },
      chain: { target: '', streak: 0, best: 0, anomalies: 0 },
      rift: { seasonId: '', bossId: '', dmg: 0, hits: 0, claimedMask: 0 },
      qol: { speed: 1, autoSkill: false, camp: { lastClaimAt: 0, petUids: [], lv: 0 } },
      island: { day: 1, tree: 0, stars: 0, digs: 0, bounty: 0, dream: 0, week: 0, fossils: 0, awakened: 1 << 5 },
    },
  });
  assert.equal(pickInitialRoute19AwakeningIndex(saveAwakened), 5);
  assert.equal(evaluateRoute19Awakening(saveAwakened, 5).status, 'already_awakened');

  renderLab(t, saveAwakened);
  assert.equal(one('[data-route19-status]').getAttribute('data-route19-status'), 'already_awakened');
  const text = textOf(one('.tour-detail'));
  assert.match(text, /已觉醒为「雷霆战犬」/);
  assert.match(text, /本馆免费试炼已完成/);
  assert.equal(text.includes('未达标'), false);
  assert.equal(text.includes('还差'), false);
  assert.equal(text.includes('缺少'), false);
  assert.equal(all('.tour-notes').length, 0);
});

test('non-trial owned mega (awakenedBitSet=false) says 已拥有觉醒形态 without falsely claiming trial completed', (t) => {
  const lianpaoyu = createSpriteInstance('lianpaoyu', 100, { friendship: 5 });
  const saveNonTrialOwned = makeBaseSave({
    badges: [...TOUR_BADGES],
    party: [lianpaoyu],
  });
  assert.equal(pickInitialRoute19AwakeningIndex(saveNonTrialOwned), 6);
  const evalNonTrial = evaluateRoute19Awakening(saveNonTrialOwned, 6);
  assert.equal(evalNonTrial.status, 'already_awakened');
  assert.equal(evalNonTrial.awakenedBitSet, false);

  renderLab(t, saveNonTrialOwned);
  const nonTrialText = textOf(one('.tour-detail'));
  assert.match(nonTrialText, /已拥有觉醒形态「链炮鱼」/);
  assert.match(nonTrialText, /仍可参加本馆免费试炼/);
  assert.equal(nonTrialText.includes('本馆免费试炼已完成'), false);
  assert.match(textOf(one('.tour-awaken-stamp--done')), /已拥有/);
});

test('co-source invariant across all 12 gyms: status === ready iff eligible() matches a party pet', () => {
  const badgeSets = [
    [],
    TOUR_BADGES.slice(0, 5),
    TOUR_BADGES.slice(0, 6),
    TOUR_BADGES.slice(0, 8),
    [...TOUR_BADGES],
  ];
  for (let i = 0; i < 12; i++) {
    const [baseId] = AWAKENINGS[i];
    const partyVariants = [
      [],
      [createSpriteInstance(baseId, 88, { friendship: 2 })],
      [createSpriteInstance(baseId, 100, { friendship: 0 })],
      [createSpriteInstance(baseId, 1, { friendship: 5 })],
      [
        createSpriteInstance(baseId, 50, { friendship: 4 }),
        createSpriteInstance(baseId, 99, { friendship: 1 }),
      ],
    ];
    for (const badges of badgeSets) {
      for (const party of partyVariants) {
        const save = makeBaseSave({ badges, party });
        const evalRes = evaluateRoute19Awakening(save, i);
        const enginePartner = save.party.find((p) => eligible(save, p.uid) === i) ?? null;
        assert.equal(evalRes.partner?.uid ?? null, enginePartner?.uid ?? null);
        assert.equal(evalRes.status === 'ready', enginePartner !== null);
        if (evalRes.partyPool.minLevelGap !== null) {
          assert.ok(Number.isInteger(evalRes.partyPool.minLevelGap) && evalRes.partyPool.minLevelGap >= 0);
        }
        if (evalRes.partyPool.minFriendshipGap !== null) {
          assert.ok(
            Number.isInteger(evalRes.partyPool.minFriendshipGap) && evalRes.partyPool.minFriendshipGap >= 0,
          );
        }
      }
    }
  }
});

test('rendered PartyV2, SpriteStorageV2 and PokedexV2 show unified Route 19 guide for aces and leave non-aces untouched', (t) => {
  const shandian88 = createSpriteInstance('shandianliequan', 88, { friendship: 1 });
  const leiting = createSpriteInstance('orig_167', 100, { friendship: 5 });
  const huobaotu = createSpriteInstance('huobaotu', 65, { friendship: 3, isStarter: true });
  const kelebing = createSpriteInstance('kelebing', 50, { friendship: 2 });
  const shandianStorage = createSpriteInstance('shandianliequan', 90, { friendship: 2 });

  const ui = preview(t, (s) => {
    s.badges = [...TOUR_BADGES];
    s.party = [huobaotu, shandian88, leiting, kelebing];
    s.storage = [shandianStorage, createSpriteInstance('kelebing', 30)];
  });

  // 1. PartyV2
  ui.draw(PartyV2);
  // Slot 0: huobaotu (non-Route-19) -> zero Route 19 strip
  assert.equal(all('[data-v2-party-route19-guide]').length, 0);
  assert.equal(all('[title]').length, 0);

  // Slot 1: shandianliequan (Lv.88, f1) -> shows awakening evo & Route 19 gap guide
  click(one('[data-v2-party-slot="1"]'));
  const shandianPartyText = textOf(one('.v2-pt-info-pane'));
  assert.match(shandianPartyText, /觉醒超进化 → 雷霆战犬/);
  assert.equal(shandianPartyText.includes('已达最终形态'), false);
  const partyGuide = one('[data-v2-party-route19-guide="guide"]');
  assert.match(textOf(partyGuide), /张博士免费觉醒 → 雷霆战犬/);
  assert.match(textOf(partyGuide), /无需晶核/);
  assert.match(textOf(partyGuide), /还差 12 级达 Lv\.100/);
  assert.match(textOf(partyGuide), /亲密差 4 级/);

  // Slot 2: orig_167 (awakened form) -> shows awakened origin without duplicate bare tip or spaced 19 号公路
  click(one('[data-v2-party-slot="2"]'));
  const leitingPartyText = textOf(one('.v2-pt-info-pane'));
  assert.match(leitingPartyText, /已觉醒形态/);
  const megaGuide = one('[data-v2-party-route19-guide="awakened"]');
  assert.match(textOf(megaGuide), /19号公路觉醒/);
  assert.match(textOf(megaGuide), /由闪电猎犬找张博士免费觉醒/);
  assert.match(textOf(megaGuide), /无需晶核/);
  assert.equal(textOf(megaGuide).includes('19 号公路'), false);

  // Slot 3: kelebing (non-Route-19) -> untouched
  click(one('[data-v2-party-slot="3"]'));
  assert.equal(all('[data-v2-party-route19-guide]').length, 0);

  // 2. SpriteStorageV2
  ui.draw(SpriteStorageV2);
  const stTip = one('[data-v2-storage-route19-tip]');
  assert.match(textOf(stTip), /19号公路免费觉醒 → 雷霆战犬/);
  assert.match(textOf(stTip), /需入队/);
  assert.match(textOf(stTip), /无需晶核/);
  click(all('[data-v2-storage-uid]')[1]);
  assert.equal(all('[data-v2-storage-route19-tip]').length, 0);
  assert.equal(all('[title]').length, 0);

  // 3. PokedexV2
  ui.draw(PokedexV2);
  assert.equal(all('[data-v2-dex-route19-guide]').length, 0);

  const searchDex = (term, key) => {
    input(one('.v2-dx-search-input'), term);
    click(one(`[data-v2-dex-species="${key}"]`));
  };

  searchDex('闪电猎犬', 'shandianliequan');
  const dexBaseBanner = one('[data-v2-dex-route19-guide="base"]');
  assert.match(textOf(dexBaseBanner), /19号公路 · 免费觉醒/);
  assert.match(textOf(dexBaseBanner), /张博士免费觉醒为雷霆战犬/);
  assert.match(textOf(dexBaseBanner), /无需晶核/);
  assert.match(textOf(one('.v2-dx-evo-strip')), /小电犬.*闪电猎犬.*雷霆战犬/);

  searchDex('雷霆战犬', 'orig_167');
  const dexMegaBanner = one('[data-v2-dex-route19-guide="mega"]');
  assert.match(textOf(dexMegaBanner), /携带闪电猎犬找张博士免费觉醒/);
  assert.match(textOf(dexMegaBanner), /无需晶核/);
  const obtainMatches = textOf(one('.v2-dx-rsec--obtain')).match(/19号公路/g) ?? [];
  assert.equal(obtainMatches.length, 1);

  searchDex('链炮鱼', 'lianpaoyu');
  const dexLianBanner = one('[data-v2-dex-route19-guide="mega"]');
  assert.match(textOf(dexLianBanner), /携带炮弹鱼找张博士免费觉醒/);
  assert.match(textOf(one('.v2-dx-evo-strip')), /子弹鱼.*炮弹鱼.*链炮鱼/);
  assert.equal(all('[title]').length, 0);
});

test('all playable species (including event-limited nianshou) evo-chain invariant: non-Route-19 matches baseline byte-for-byte & all 12 Route-19 chains are node-invariant', () => {
  const baselineBuildEvoChain = (sp) => {
    const group = PLAYABLE_SPECIES.filter((s) => s.baseStageId === sp.baseStageId);
    if (group.length <= 1) return [sp];
    const out = [];
    const seen = new Set();
    const walk = (node) => {
      if (!node || seen.has(node.id)) return;
      seen.add(node.id);
      out.push(node);
      if (node.evolvesTo && SPECIES[node.evolvesTo]) walk(SPECIES[node.evolvesTo]);
      if (node.megaTo && SPECIES[node.megaTo]) walk(SPECIES[node.megaTo]);
    };
    walk(SPECIES[sp.baseStageId] ?? group[0]);
    for (const r of group) if (!seen.has(r.id)) out.push(r);
    return out;
  };

  // Collect all species belonging to the 12 Route 19 lines (pre-evos + bases + megas)
  const route19ChainIds = new Set();
  for (const [baseId, megaId] of AWAKENINGS) {
    const chain = buildSpeciesEvoChain(SPECIES[baseId]);
    const ids = chain.map((s) => s.id);
    assert.ok(ids.includes(baseId) && ids.includes(megaId));
    assert.ok(ids.indexOf(baseId) < ids.indexOf(megaId));
    // Every node in the Route 19 line must generate the exact same ordered array (zero flip on click)
    for (const node of chain) {
      route19ChainIds.add(node.id);
      assert.deepEqual(
        buildSpeciesEvoChain(node).map((s) => s.id),
        ids,
        `order flipped when clicking ${node.id} inside Route 19 line ${baseId}->${megaId}`,
      );
    }
  }

  // Explicit regression guard for shared megaTo hub: yadi / zhenyadi lineages must NEVER cross-merge or flip
  for (const id of ['yadi', 'yaqi', 'yagusi']) {
    assert.deepEqual(
      buildSpeciesEvoChain(SPECIES[id]).map((s) => s.id),
      ['yadi', 'yaqi', 'yagusi', 'zhenyagusi'],
      `${id} evo chain regression`,
    );
  }
  for (const id of ['zhenyadi', 'zhenyaqi', 'zhenyagusi']) {
    assert.deepEqual(
      buildSpeciesEvoChain(SPECIES[id]).map((s) => s.id),
      ['zhenyadi', 'zhenyaqi', 'zhenyagusi'],
      `${id} evo chain regression`,
    );
  }

  // Event-limited species (#544 nianshou) must remain standalone (length 1) and untouched by Route 19 guides
  assert.deepEqual(
    buildSpeciesEvoChain(SPECIES.nianshou).map((s) => s.id),
    ['nianshou'],
    'nianshou must remain standalone so PokedexV2 renders the limited tag branch',
  );
  assert.equal(getRoute19AwakeningForSpecies('nianshou'), null);
  assert.equal(formatRoute19PokedexGuide('nianshou'), null);

  // All playable species (206 standard + event-limited): valid acyclic chains, non-Route-19 matches baseline 100%
  const standardPlayableCount = PLAYABLE_SPECIES.filter(
    (s) => !EVENT_LIMITED_SPECIES_IDS.has(s.id),
  ).length;
  assert.equal(standardPlayableCount, 206);
  assert.equal(PLAYABLE_SPECIES.length, standardPlayableCount + EVENT_LIMITED_SPECIES_IDS.size);
  for (const sp of PLAYABLE_SPECIES) {
    const chain = buildSpeciesEvoChain(sp);
    const ids = chain.map((s) => s.id);
    assert.ok(ids.length >= 1, `${sp.id} empty evo chain`);
    assert.ok(ids.includes(sp.id), `${sp.id} missing from its own evo chain`);
    assert.equal(new Set(ids).size, ids.length, `${sp.id} duplicate node in evo chain`);
    if (!route19ChainIds.has(sp.id)) {
      const expected = baselineBuildEvoChain(sp).map((s) => s.id);
      assert.deepEqual(ids, expected, `non-Route-19 species ${sp.id} diverged from baseline evo chain`);
    }
  }

  // Copy hygiene: zero spaced "19 号公路" across all 12 gyms and states
  for (const info of ROUTE19_AWAKENINGS) {
    const dexBase = formatRoute19PokedexGuide(info.baseSpeciesId);
    const dexMega = formatRoute19PokedexGuide(info.megaSpeciesId);
    assert.equal(dexBase.text.includes('19 号公路'), false);
    assert.equal(dexMega.text.includes('19 号公路'), false);
    for (const pet of [
      createSpriteInstance(info.baseSpeciesId, 50, { friendship: 1 }),
      createSpriteInstance(info.baseSpeciesId, 100, { friendship: 5 }),
      createSpriteInstance(info.megaSpeciesId, 100, { friendship: 5 }),
    ]) {
      for (const badges of [[], [...TOUR_BADGES]]) {
        const pg = formatRoute19PartyGuide({ badges }, pet);
        assert.ok(pg && !pg.text.includes('19 号公路') && !pg.badgeLabel.includes('19 号公路'));
        const sg = formatRoute19StorageGuide({ badges }, pet, 'storage');
        if (sg) assert.equal(sg.text.includes('19 号公路'), false);
      }
    }
  }
});

test('PokedexV2 coexistence with v0.8.2 event-limited #544 nianshou (hidden when unowned; limited tag preserved when owned)', (t) => {
  // Unowned nianshou stays hidden and denominator stays 206
  const uiUnowned = preview(t, (s) => {
    s.party = [createSpriteInstance('huobaotu', 65, { isStarter: true })];
    s.storage = [];
    s.caughtSpecies = ['huobaotu'];
    s.seenSpecies = ['huobaotu'];
  });
  uiUnowned.draw(PokedexV2);
  assert.match(textOf(one('.v2-dx-counter-v')), /\/ 206 可玩/);
  input(one('.v2-dx-search-input'), '年兽');
  assert.equal(all('[data-v2-dex-species="nianshou"]').length, 0);
});

test('PokedexV2 owned #544 nianshou renders standalone evo-note with 元旦限定 tag and zero Route 19 interference', (t) => {
  const nianshou = createSpriteInstance('nianshou', 100, { crownGrade: 5, isShiny: true });
  const uiOwned = preview(t, (s) => {
    s.party = [createSpriteInstance('huobaotu', 65, { isStarter: true }), nianshou];
    s.storage = [];
    s.caughtSpecies = ['huobaotu', 'nianshou'];
    s.seenSpecies = ['huobaotu', 'nianshou'];
  });
  uiOwned.draw(PokedexV2);
  input(one('.v2-dx-search-input'), '年兽');
  click(one('[data-v2-dex-species="nianshou"]'));
  assert.equal(all('.v2-dx-evo-strip').length, 0);
  assert.match(textOf(one('[data-v2-dex-limited="true"]')), /元旦限定 · 纪念收录/);
  assert.equal(all('[data-v2-dex-route19-guide]').length, 0);
  assert.equal(all('[title]').length, 0);
});
