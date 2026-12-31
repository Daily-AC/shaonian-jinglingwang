import assert from 'node:assert/strict';
import test from 'node:test';
import { all, click, flush, input, mount, one, prepare } from './support.mjs';
import { preview } from './game.mjs';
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
  formatRoute19PartyGuide,
  formatRoute19PokedexGuide,
  formatRoute19StorageHint,
  getRoute19AwakeningForBase,
  getRoute19AwakeningForMega,
  getRoute19AwakeningForSpecies,
  pickInitialRoute19AwakeningIndex,
  ROUTE19_AWAKENING_FRIENDSHIP,
  ROUTE19_AWAKENING_LEVEL,
  ROUTE19_AWAKENINGS,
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
  assert.match(text, /5\/6 馆/);
  assert.equal(text.includes('可免费觉醒'), false);
  assert.equal(all('[title]').length, 0);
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
  assert.match(text, /已觉醒/);
  assert.equal(text.includes('未达标'), false);
  assert.equal(text.includes('还差'), false);
  assert.equal(text.includes('缺少'), false);
  assert.equal(all('.tour-notes').length, 0);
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

  // Slot 2: orig_167 (awakened form) -> shows awakened origin without duplicate bare tip
  click(one('[data-v2-party-slot="2"]'));
  const leitingPartyText = textOf(one('.v2-pt-info-pane'));
  assert.match(leitingPartyText, /已觉醒形态/);
  const megaGuide = one('[data-v2-party-route19-guide="awakened"]');
  assert.match(textOf(megaGuide), /19 号公路找张博士免费觉醒/);
  assert.match(textOf(megaGuide), /无需晶核/);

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

test('all playable species produce valid non-empty evo chains with no cycles or duplicates', () => {
  for (const sp of PLAYABLE_SPECIES) {
    const chain = buildSpeciesEvoChain(sp);
    assert.ok(chain.length >= 1, `${sp.id} empty evo chain`);
    assert.ok(chain.some((s) => s.id === sp.id), `${sp.id} missing from its own evo chain`);
    assert.equal(new Set(chain.map((s) => s.id)).size, chain.length, `${sp.id} duplicate node in evo chain`);
  }
});
