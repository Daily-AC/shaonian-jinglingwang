import assert from 'node:assert/strict';
import test from 'node:test';
import { all, click, copy, one } from './support.mjs';
import { by, pick, preview } from './game.mjs';
import { EVENT_LIMITED_SPECIES_IDS } from '../../../src/data/eventSpecies.ts';
import { PLAYABLE_SPECIES, SPECIES } from '../../../src/data/sprites.ts';
import { createSpriteInstance } from '../../../src/engine/core.ts';
import {
  buildDexCollectionSets,
  filterDexEntries,
  getHeldLocation,
  getMissingShinyHoldCopy,
  getMissingShinyHoldState,
  summarizeMissingShinyCounts,
} from '../../../src/v2/dex/pokedexFilters.ts';
import { PokedexV2 } from '../../../src/v2/dex/PokedexV2.tsx';

const VALID_IDS = new Set(Object.keys(SPECIES));
const PLAYABLE_IDS = PLAYABLE_SPECIES.map((sp) => sp.id);
const PLAYABLE_ENTRIES = PLAYABLE_SPECIES.map((sp) => ({
  key: sp.id,
  dexId: sp.dexId,
  name: sp.name,
  types: sp.types,
  metal: sp.starTier.metal,
  archiveNote: '-',
  species: sp,
}));

function makePet(speciesId, opts = {}) {
  const pet = createSpriteInstance(speciesId, opts.level ?? 25);
  pet.crownGrade = opts.crownGrade ?? 1;
  pet.isShiny = opts.isShiny ?? false;
  return pet;
}

test('buildDexCollectionSets & getMissingShinyHoldState classify shiny-owned vs 3 missing-shiny states accurately', () => {
  const shinyPartyPet = makePet('youyalu', { crownGrade: 5, isShiny: true });
  const shinyStorageByCrown = makePet('nenyelu', { crownGrade: 5, isShiny: false });
  const heldPartyNonShiny = makePet('huoxintu', { crownGrade: 3, isShiny: false });
  const heldStorageNonShiny = makePet('mianmianqiu', { crownGrade: 2, isShiny: false });
  const heldBothParty = makePet('boboxiong', { crownGrade: 1, isShiny: false });
  const heldBothStorage = makePet('boboxiong', { crownGrade: 4, isShiny: false });
  // Duplicate species: one normal in party + one shiny in storage -> must be treated as shiny-owned
  const dupNormal = makePet('bobo', { crownGrade: 2, isShiny: false });
  const dupShiny = makePet('bobo', { crownGrade: 5, isShiny: true });
  // Non-shiny currently held, but dex_shiny flag already unlocked -> still shiny-owned
  const heldFlagShiny = makePet('xiaoshun', { crownGrade: 2, isShiny: false });

  const sets = buildDexCollectionSets(
    {
      caughtSpecies: [
        'youyalu',
        'huoxintu',
        'huoweitu', // caught previously, no longer in party/storage -> caught_not_held
        'huobaotu', // caught previously, no longer in party/storage -> caught_not_held
        'nonexistent_species_id', // ignored invalid ID
      ],
      party: [shinyPartyPet, heldPartyNonShiny, heldBothParty, dupNormal, heldFlagShiny],
      storage: [shinyStorageByCrown, heldStorageNonShiny, heldBothStorage, dupShiny],
      flags: {
        shiny_caught_feifeitouling: true,
        dex_shiny_xiaoshun: true,
        dex_shiny_ghost_unknown: true,
        dex_shiny_false_flag: false,
      },
    },
    VALID_IDS,
  );

  // Already owns 5-crown shiny -> returns null (excluded from missing-shiny gap)
  assert.equal(getMissingShinyHoldState('youyalu', sets), null);
  assert.equal(getMissingShinyHoldState('nenyelu', sets), null);
  assert.equal(getMissingShinyHoldState('bobo', sets), null);
  assert.equal(getMissingShinyHoldState('xiaoshun', sets), null);
  assert.equal(getMissingShinyHoldState('feifeitouling', sets), null);

  // Held non-shiny (party, storage, or both)
  assert.equal(getMissingShinyHoldState('huoxintu', sets), 'held_non_shiny');
  assert.equal(getHeldLocation('huoxintu', sets), 'party');
  assert.equal(getMissingShinyHoldState('mianmianqiu', sets), 'held_non_shiny');
  assert.equal(getHeldLocation('mianmianqiu', sets), 'storage');
  assert.equal(getMissingShinyHoldState('boboxiong', sets), 'held_non_shiny');
  assert.equal(getHeldLocation('boboxiong', sets), 'both');

  // Caught previously but not currently held
  assert.equal(getMissingShinyHoldState('huoweitu', sets), 'caught_not_held');
  assert.equal(getHeldLocation('huoweitu', sets), null);
  assert.equal(getMissingShinyHoldState('huobaotu', sets), 'caught_not_held');

  // Uncaught species
  const uncaughtId = PLAYABLE_IDS.find(
    (id) => !sets.ownedSpeciesSet.has(id) && !sets.ownedShinySpeciesSet.has(id),
  );
  assert.ok(uncaughtId, 'should have at least one uncaught playable species');
  assert.equal(getMissingShinyHoldState(uncaughtId, sets), 'uncaught');
  assert.equal(getHeldLocation(uncaughtId, sets), null);

  // Exact count consistency across all playable species
  const summary = summarizeMissingShinyCounts(PLAYABLE_IDS, sets);
  assert.equal(sets.ownedShinySpeciesSet.size, 5);
  assert.equal(summary.heldNonShiny, 3);
  assert.equal(summary.caughtNotHeld, 2);
  assert.equal(summary.uncaught, PLAYABLE_IDS.length - 5 - 3 - 2);
  assert.equal(summary.heldNonShiny + summary.caughtNotHeld + summary.uncaught, summary.totalMissing);
  assert.equal(summary.totalMissing + sets.ownedShinySpeciesSet.size, PLAYABLE_IDS.length);

  // Copy helper produces distinct, player-friendly copy for each hold state & location
  assert.equal(getMissingShinyHoldCopy('held_non_shiny', 'party').slotBadge, '在库');
  assert.ok(getMissingShinyHoldCopy('held_non_shiny', 'party').detailHint.includes('随身队伍'));
  assert.ok(getMissingShinyHoldCopy('held_non_shiny', 'storage').detailHint.includes('精灵仓库'));
  assert.ok(getMissingShinyHoldCopy('held_non_shiny', 'both').detailHint.includes('队伍与仓库'));
  assert.equal(getMissingShinyHoldCopy('caught_not_held').slotBadge, '未在库');
  assert.equal(getMissingShinyHoldCopy('caught_not_held').statusTag, '图鉴已录（未在库）');
  assert.equal(getMissingShinyHoldCopy('uncaught').slotBadge, '未收服');
  assert.equal(getMissingShinyHoldCopy('uncaught').statusTag, '尚未收服');
});

test('filterDexEntries combines unshiny with tier, type, search query, and excludes archive-only entries', () => {
  const sets = buildDexCollectionSets(
    {
      caughtSpecies: ['huoxintu', 'boboxiong', 'youyalu'],
      party: [makePet('huoxintu', { crownGrade: 5, isShiny: true }), makePet('youyalu', { crownGrade: 2 })],
      storage: [],
      flags: {},
    },
    VALID_IDS,
  );

  const entriesWithArchive = [
    ...PLAYABLE_ENTRIES,
    {
      key: 'arch_999',
      dexId: 999,
      name: '典藏测试兽',
      types: ['火'],
      metal: 'gold',
      archiveNote: '仅档案收录',
    },
  ];

  // Unfiltered unshiny matches exact summary count and excludes shiny-owned + archive-only entries
  const allMissing = filterDexEntries(
    entriesWithArchive,
    { ownershipFilter: 'unshiny', tierFilter: 'all', typeFilter: 'ALL', query: '' },
    sets,
  );
  const summary = summarizeMissingShinyCounts(PLAYABLE_IDS, sets);
  assert.equal(allMissing.length, summary.totalMissing);
  assert.equal(allMissing.some((e) => e.key === 'huoxintu'), false, '5-crown shiny must be excluded');
  assert.equal(allMissing.some((e) => e.key === 'arch_999'), false, 'archive-only entry must be excluded');
  assert.equal(allMissing.some((e) => e.key === 'youyalu'), true, 'held non-shiny must be included');
  assert.equal(allMissing.some((e) => e.key === 'boboxiong'), true, 'caught_not_held must be included');

  // Combined with tier filter (gold / silver / bronze)
  for (const tier of ['gold', 'silver', 'bronze']) {
    const byTier = filterDexEntries(
      entriesWithArchive,
      { ownershipFilter: 'unshiny', tierFilter: tier, typeFilter: 'ALL', query: '' },
      sets,
    );
    assert.ok(byTier.length > 0, `tier=${tier} should have missing-shiny entries`);
    assert.ok(
      byTier.every((e) => e.metal === tier && e.species && !sets.ownedShinySpeciesSet.has(e.species.id)),
    );
  }

  // Combined with type filter (火)
  const fireMissing = filterDexEntries(
    entriesWithArchive,
    { ownershipFilter: 'unshiny', tierFilter: 'all', typeFilter: '火', query: '' },
    sets,
  );
  assert.ok(fireMissing.length > 0);
  assert.equal(fireMissing.some((e) => e.key === 'huoxintu'), false, 'shiny fire starter excluded');
  assert.ok(fireMissing.every((e) => e.types.includes('火') && e.species));

  // Combined with tier + type + search query
  const sampleTarget = fireMissing.find((e) => e.metal === 'gold') ?? fireMissing[0];
  const narrow = filterDexEntries(
    entriesWithArchive,
    {
      ownershipFilter: 'unshiny',
      tierFilter: sampleTarget.metal,
      typeFilter: '火',
      query: sampleTarget.name,
    },
    sets,
  );
  assert.ok(narrow.some((e) => e.key === sampleTarget.key));
  assert.ok(narrow.every((e) => e.metal === sampleTarget.metal && e.types.includes('火')));
});

test('PokedexV2 renders unshiny filter pill, 3-state card badges, detail panel status, and combines with tier/type filters', (t) => {
  const p = preview(t, (s) => {
    // #001 youyalu: 5-crown shiny -> MUST NOT appear in unshiny filter
    const shinyYouyalu = makePet('youyalu', { crownGrade: 5, isShiny: true });
    // #002 nenyelu: held non-shiny in party -> held_non_shiny
    const heldParty = makePet('nenyelu', { crownGrade: 3, isShiny: false });
    // #004 huoxintu: held non-shiny in storage -> held_non_shiny
    const heldStorage = makePet('huoxintu', { crownGrade: 2, isShiny: false });
    // #005 huoweitu: caught previously, NOT in party/storage -> caught_not_held
    // #003 huaguanlu, #006 huobaotu, ... -> uncaught
    s.party = [shinyYouyalu, heldParty];
    s.storage = [heldStorage];
    s.caughtSpecies = ['youyalu', 'nenyelu', 'huoxintu', 'huoweitu'];
    s.seenSpecies = [...s.caughtSpecies];
    s.flags = {};
  });

  p.draw(PokedexV2);

  const expectedMissing = PLAYABLE_SPECIES.length - EVENT_LIMITED_SPECIES_IDS.size - 1;
  const unshinyBtn = by('dex-filter', 'unshiny');
  assert.ok(unshinyBtn, 'should expose unshiny filter pill');
  assert.equal((unshinyBtn.textContent || '').trim(), `缺五品异色 (${expectedMissing})`);

  // Activate missing-shiny filter
  click(unshinyBtn);

  // Top 3-state legend summary matches exact counts: 2 held (party+storage), 1 caught_not_held, rest uncaught
  const summaryPill = one('[data-v2-dex-missing-shiny-summary="true"]');
  assert.ok(summaryPill.textContent.includes('在库 2'));
  assert.ok(summaryPill.textContent.includes('未在库 1'));
  assert.ok(summaryPill.textContent.includes(`未收服 ${expectedMissing - 3}`));

  // Shiny-owned youyalu must NOT be in the carousel
  assert.equal(all('[data-v2-dex-species="youyalu"]').length, 0);

  // Verify all 3 states on Page 1 cards & detail showcase
  const heldCard = by('dex-species', 'nenyelu');
  assert.ok(heldCard, 'nenyelu should appear on page 1 of unshiny filter');
  assert.equal(heldCard.dataset.v2DexHoldState, 'held_non_shiny');
  assert.ok(heldCard.textContent.includes('在库'));

  click(heldCard);
  assert.equal(one('[data-v2-dex-status-hold]').textContent.trim(), '在库待升五品');
  const heldDetail = one('[data-v2-dex-detail-hold-state="held_non_shiny"]');
  assert.ok(heldDetail.textContent.includes('在库待升五品'));
  assert.ok(heldDetail.textContent.includes('随身队伍'));

  // Storage-held pet shows 精灵仓库 hint
  const storageCard = by('dex-species', 'huoxintu');
  assert.ok(storageCard);
  assert.equal(storageCard.dataset.v2DexHoldState, 'held_non_shiny');
  click(storageCard);
  assert.ok(one('[data-v2-dex-detail-hold-state="held_non_shiny"]').textContent.includes('精灵仓库'));

  // Caught-not-held pet shows 未在库 card badge and 图鉴已录（未在库） detail state
  const loggedCard = by('dex-species', 'huoweitu');
  assert.ok(loggedCard);
  assert.equal(loggedCard.dataset.v2DexHoldState, 'caught_not_held');
  assert.ok(loggedCard.textContent.includes('未在库'));
  click(loggedCard);
  assert.equal(one('[data-v2-dex-status-hold]').textContent.trim(), '图鉴已录（未在库）');
  assert.ok(one('[data-v2-dex-detail-hold-state="caught_not_held"]').textContent.includes('已离队'));

  // Uncaught pet shows 未收服 card badge and 尚未收服 detail state
  const uncaughtCard = by('dex-species', 'huaguanlu');
  assert.ok(uncaughtCard, 'huaguanlu should appear on page 1 as uncaught');
  assert.equal(uncaughtCard.dataset.v2DexHoldState, 'uncaught');
  assert.ok(uncaughtCard.textContent.includes('未收服'));
  click(uncaughtCard);
  assert.equal(one('[data-v2-dex-status-hold]').textContent.trim(), '尚未收服');
  assert.ok(one('[data-v2-dex-detail-hold-state="uncaught"]').textContent.includes('尚未收服'));

  // Combine with gold tier filter seamlessly
  pick('dex-filter', 'gold');
  assert.ok(all('[data-v2-dex-species]').length > 0);
  assert.equal(all('[data-v2-dex-species="youyalu"]').length, 0);

  // Reset via 全部 restores default view and hides unshiny summary/hold banners
  pick('dex-filter', 'all');
  assert.equal(all('[data-v2-dex-missing-shiny-summary="true"]').length, 0);
  assert.equal(all('[data-v2-dex-detail-hold-state]').length, 0);
  assert.ok(by('dex-species', 'youyalu'), 'youyalu returns when reset to 全部');
  assert.ok(copy().includes('精灵图鉴'));
});
