import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORY_CHAPTERS, STORY_EPISODES } from '../../../src/data/storyEpisodes.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import { readSlotStory, writeSlotStory, storyRewardPatch } from '../../../src/engine/storySave.ts';
import {
  createInitialStoryProgress,
  normalizeStoryProgress,
  seedStoryProgressFromLegacy,
  isEpisodeCompleted,
  isEpisodeUnlocked,
  isEpisodeRewardClaimed,
  getEpisodeStatus,
  isStoryBattleWon,
  markStoryBattleWon,
  recordStoryChoice,
  getPlayerStoryChoices,
  markStoryRewardClaimed,
  completeStoryEpisode,
  setLastViewedChapter,
  getChapterProgress,
  getOverallStoryProgress,
  getNextPlayableEpisode,
} from '../../../src/engine/storyProgress.ts';
import { pet, withEntry } from './fixtures.mjs';

const first = 'ep-01',
  second = 'ep-02',
  third = 'ep-03';
const initialTime = '2023-01-01T00:00:00.000Z',
  later = '2023-01-02T00:00:00.000Z';
const start = () => createInitialStoryProgress();
const episodeId = (i) => 'ep-' + String(i).padStart(2, '0');
const role = (index = 0) => createFreshSave(index, '灯会游客', 'F', '测试岛', 'youyalu');

test('fresh progress and malformed saves unlock only the first episode; optional times are explicit', () => {
  const expected = {
    completedEpisodeIds: [],
    claimedRewardEpisodeIds: [],
    unlockedEpisodeIds: [first],
    activeEpisodeId: first,
    lastViewedChapter: 0,
    choices: {},
  };
  assert.deepEqual(start(), expected);
  assert.deepEqual(createInitialStoryProgress(initialTime), { ...expected, updatedAt: initialTime });
  for (const raw of [
    undefined,
    null,
    1,
    'text',
    false,
    {},
    [],
    { choices: ['invalid'], lastViewedChapter: NaN, updatedAt: '' },
  ])
    assert.deepEqual(normalizeStoryProgress(raw), expected);
  const changed = recordStoryChoice(start(), 'path', 'river', later);
  assert.deepEqual(changed, { ...expected, choices: { path: 'river' }, updatedAt: later });
  assert.deepEqual(start(), expected);
});

test('normalization restores canonical order, cleans invalid choices and remembers preview-era claims', () => {
  const raw = {
    completedEpisodeIds: [third, third, first, 2, 'unknown', 'ep-33'],
    claimedRewardEpisodeIds: ['ep-33', first, first, 'unknown', false],
    unlockedEpisodeIds: ['ep-05', 'ep-05', 'unknown'],
    activeEpisodeId: 'ep-82',
    lastViewedChapter: 11,
    updatedAt: initialTime,
    choices: { '': 'ignore', path: 'north', chose: false, draft: 1 },
  };
  const before = structuredClone(raw);
  const cleaned = normalizeStoryProgress(raw);
  assert.deepEqual(cleaned, {
    completedEpisodeIds: [first, third],
    claimedRewardEpisodeIds: [first, 'ep-33'],
    unlockedEpisodeIds: [first, second, third, 'ep-04', 'ep-05'],
    activeEpisodeId: second,
    lastViewedChapter: 9,
    updatedAt: initialTime,
    choices: { path: 'north' },
  });
  assert.deepEqual(raw, before);
  assert.deepEqual(normalizeStoryProgress(cleaned), cleaned);
  assert.equal(normalizeStoryProgress({ ...raw, activeEpisodeId: 'ep-05' }).activeEpisodeId, 'ep-05');
  assert.equal(normalizeStoryProgress({ ...raw, activeEpisodeId: 'unknown' }).activeEpisodeId, second);
  assert.deepEqual(normalizeStoryProgress({ ...raw, choices: 'not-a-map' }).choices, {});
  const complete = normalizeStoryProgress({ completedEpisodeIds: STORY_EPISODES.map((e) => e.id) });
  assert.equal(complete.activeEpisodeId, null);
  assert.equal(complete.completedEpisodeIds.length, 32);
  assert.equal(complete.unlockedEpisodeIds.length, 33);
});

test('legacy quests seed completed and claimed chapters once, never converting previews into earned rewards', () => {
  const base = normalizeStoryProgress({
    completedEpisodeIds: ['ep-05'],
    claimedRewardEpisodeIds: ['ep-06'],
    choices: { path: 'village' },
  });
  const legacy = ['q1_depart', 'q1_depart', 'q4_second_starter', 'q7_elite_philosophy', 'not-a-quest'];
  const migrated = seedStoryProgressFromLegacy(legacy, base, later);
  assert.deepEqual(migrated, {
    completedEpisodeIds: [first, 'ep-05', 'ep-19'],
    claimedRewardEpisodeIds: [first, 'ep-06', 'ep-19'],
    unlockedEpisodeIds: [first, second, 'ep-05', 'ep-06', 'ep-19', 'ep-20'],
    activeEpisodeId: first,
    lastViewedChapter: 0,
    updatedAt: later,
    choices: { path: 'village' },
  });
  assert.deepEqual(seedStoryProgressFromLegacy(legacy, migrated), migrated);
  assert.equal(markStoryRewardClaimed(migrated, 'ep-19').granted, false);
});

test('episode previews, indirect unlocks, direct unlocks and completion agree with the continuation target', () => {
  const fresh = start();
  const empty = { ...fresh, unlockedEpisodeIds: [] };
  assert.equal(isEpisodeUnlocked(empty, 'unknown'), false);
  assert.equal(isEpisodeUnlocked(empty, first), true);
  assert.equal(isEpisodeUnlocked(empty, second), false);
  assert.equal(isEpisodeUnlocked({ ...empty, completedEpisodeIds: [second] }, second), true);
  assert.equal(isEpisodeUnlocked({ ...empty, unlockedEpisodeIds: [second] }, second), true);
  assert.equal(isEpisodeUnlocked({ ...empty, completedEpisodeIds: [first] }, second), true);
  assert.equal(getEpisodeStatus(fresh, STORY_EPISODES[0]), 'available');
  assert.equal(getEpisodeStatus(fresh, STORY_EPISODES[1]), 'locked');
  assert.equal(getEpisodeStatus(fresh, STORY_EPISODES[32]), 'preview');
  assert.equal(getEpisodeStatus({ ...fresh, completedEpisodeIds: [first] }, STORY_EPISODES[0]), 'completed');
  for (const id of [third, 'unknown', 'ep-33', null])
    assert.equal(getNextPlayableEpisode({ ...fresh, activeEpisodeId: id }).id, first);
  assert.equal(getNextPlayableEpisode({ ...fresh, completedEpisodeIds: [first] }).id, second);
  assert.equal(
    getNextPlayableEpisode({ ...fresh, activeEpisodeId: third, unlockedEpisodeIds: [first, third] }).id,
    third,
  );
});

test('battle checkpoints and narrative choices cannot counterfeit each other', () => {
  const base = recordStoryChoice(start(), 'lane', 'west');
  assert.equal(recordStoryChoice(base, '', 'ignored'), base);
  assert.equal(recordStoryChoice(base, '__battle_won__:story_ep02_mo', '1'), base);
  assert.equal(isStoryBattleWon(base, first), true);
  assert.equal(isStoryBattleWon(base, second), false);
  assert.equal(markStoryBattleWon(base, first), base);
  const won = markStoryBattleWon(base, second, '   ', later);
  assert.deepEqual(won, {
    ...base,
    activeEpisodeId: second,
    unlockedEpisodeIds: [first, second],
    updatedAt: later,
    choices: { lane: 'west', '__battle_won__:story_ep02_mo': '1' },
  });
  assert.equal(isStoryBattleWon(won, second), true);
  assert.equal(isStoryBattleWon(won, second, 'different'), false);
  assert.equal(isStoryBattleWon({ ...base, completedEpisodeIds: [second] }, second), true);
  assert.equal(isStoryBattleWon({ ...base, choices: { '__battle_won__:story_ep02_mo': '0' } }, second), false);
  const repeat = markStoryBattleWon(won, second);
  assert.deepEqual(repeat, won);
  assert.equal(repeat.unlockedEpisodeIds, won.unlockedEpisodeIds);
  const custom = markStoryBattleWon(won, 'custom', ' explicit ');
  assert.equal(custom.activeEpisodeId, second);
  assert.equal(custom.unlockedEpisodeIds, won.unlockedEpisodeIds);
  assert.equal(custom.choices['__battle_won__:explicit'], '1');
  assert.equal(isStoryBattleWon(custom, 'custom', 'explicit'), true);
  const another = recordStoryChoice(custom, 'station', '2');
  assert.deepEqual(getPlayerStoryChoices(another), { lane: 'west', station: '2' });
  assert.deepEqual(getPlayerStoryChoices(base), { lane: 'west' });
});

test('claiming after deferred completion pays once and preserves prior choices and unlocks', () => {
  const base = createInitialStoryProgress(initialTime);
  const done = completeStoryEpisode(base, first, { markRewardClaimed: false, nowIso: later });
  assert.deepEqual(done, {
    alreadyCompleted: false,
    alreadyClaimed: false,
    nextEpisodeId: second,
    rewardGranted: false,
    reward: null,
    progress: {
      ...base,
      completedEpisodeIds: [first],
      unlockedEpisodeIds: [first, second],
      activeEpisodeId: second,
      updatedAt: later,
    },
  });
  const claim = markStoryRewardClaimed(done.progress, first, initialTime);
  assert.deepEqual(claim, {
    granted: true,
    reward: STORY_EPISODES[0].reward,
    progress: { ...done.progress, claimedRewardEpisodeIds: [first], updatedAt: initialTime },
  });
  assert.deepEqual(markStoryRewardClaimed(claim.progress, first), {
    progress: claim.progress,
    granted: false,
    reward: null,
  });
  const secondClaim = markStoryRewardClaimed(claim.progress, second);
  assert.equal(secondClaim.progress.updatedAt, initialTime);
  assert.deepEqual(secondClaim.progress.claimedRewardEpisodeIds, [first, second]);
  const replay = completeStoryEpisode(setLastViewedChapter(secondClaim.progress, 3), first);
  assert.deepEqual(
    [replay.rewardGranted, replay.reward, replay.alreadyCompleted, replay.alreadyClaimed],
    [false, null, true, true],
  );
  assert.equal(replay.progress.lastViewedChapter, 3);
  assert.equal(isEpisodeRewardClaimed(replay.progress, first), true);
  assert.equal(isEpisodeCompleted(replay.progress, second), false);
});

test('every playable episode advances to a single successor, then a replay cannot duplicate any reward', () => {
  let progress = start();
  for (let i = 1; i <= 32; i++) {
    const id = episodeId(i);
    assert.equal(getNextPlayableEpisode(progress)?.id, id);
    const before = structuredClone(progress);
    const result = completeStoryEpisode(progress, id);
    assert.deepEqual(progress, before);
    assert.deepEqual(
      [result.rewardGranted, result.alreadyClaimed, result.alreadyCompleted],
      [true, false, false],
    );
    assert.deepEqual(result.reward, STORY_EPISODES[i - 1].reward);
    assert.equal(result.nextEpisodeId, episodeId(i + 1));
    progress = result.progress;
    assert.equal(progress.completedEpisodeIds.length, i);
    assert.equal(progress.claimedRewardEpisodeIds.length, i);
    assert.equal(progress.activeEpisodeId, i < 32 ? episodeId(i + 1) : null);
    assert.equal(progress.lastViewedChapter, i === 32 ? 3 : STORY_EPISODES[i].chapter);
    assert.equal(progress.unlockedEpisodeIds.at(-1), episodeId(i + 1));
    const hook = STORY_EPISODES[i - 1].battleHook;
    if (hook) assert.equal(progress.choices['__battle_won__:' + hook.id], '1');
    const replay = completeStoryEpisode(progress, id);
    assert.deepEqual(replay.progress, progress);
    assert.equal(replay.progress.choices, progress.choices);
    assert.deepEqual(
      [replay.rewardGranted, replay.reward, replay.alreadyClaimed, replay.alreadyCompleted],
      [false, null, true, true],
    );
  }
  assert.equal(getNextPlayableEpisode(progress), null);
  assert.deepEqual(getOverallStoryProgress(progress), {
    totalEpisodes: 90,
    playableEpisodes: 32,
    previewEpisodes: 58,
    completedEpisodes: 32,
    completedPlayable: 32,
    badgesTotal: 24,
    badgesEarned: 15,
    percent: 36,
    playablePercent: 100,
  });
  assert.equal(completeStoryEpisode(progress, second).progress.activeEpisodeId, null);
});

test('sparse old slots repair out-of-order completions, reject previews, and tolerate an absent reward', () => {
  const sparse = { ...start(), completedEpisodeIds: [second], unlockedEpisodeIds: ['ep-04'] };
  const repaired = completeStoryEpisode(sparse, first);
  assert.deepEqual(repaired.progress.unlockedEpisodeIds, [first, second, 'ep-04']);
  assert.equal(repaired.progress.activeEpisodeId, 'ep-04');
  for (const [id, nextEpisodeId] of [
    ['unknown', null],
    ['ep-33', 'ep-34'],
    ['ep-90', null],
  ]) {
    assert.deepEqual(completeStoryEpisode(sparse, id), {
      progress: sparse,
      rewardGranted: false,
      reward: null,
      alreadyCompleted: false,
      alreadyClaimed: false,
      nextEpisodeId,
    });
    assert.deepEqual(markStoryRewardClaimed(sparse, id), { progress: sparse, granted: false, reward: null });
  }
  withEntry(STORY_EPISODES[0], 'reward', undefined, () => {
    assert.deepEqual(markStoryRewardClaimed(sparse, first), { progress: sparse, granted: false, reward: null });
    assert.equal(completeStoryEpisode(sparse, first).rewardGranted, false);
  });
});

test('chapter and aggregate counters separate previews, badges, unlocked episodes and completion', () => {
  const fresh = start();
  assert.equal(setLastViewedChapter(fresh, 0), fresh);
  assert.equal(setLastViewedChapter(fresh, Infinity), fresh);
  assert.equal(setLastViewedChapter(fresh, -1), fresh);
  assert.equal(setLastViewedChapter(fresh, 2.9).lastViewedChapter, 2);
  assert.equal(setLastViewedChapter(fresh, 10).lastViewedChapter, 9);
  const partial = { ...fresh, completedEpisodeIds: [first, 'ep-34'] };
  assert.deepEqual(getChapterProgress(partial, 0), {
    chapter: 0,
    total: 2,
    playable: 2,
    completed: 1,
    completedPlayable: 1,
    unlocked: 2,
    previewCount: 0,
    badgesTotal: 1,
    badgesEarned: 0,
    percent: 50,
    playablePercent: 50,
  });
  assert.deepEqual(getChapterProgress(partial, 4), {
    chapter: 4,
    total: 10,
    playable: 0,
    completed: 1,
    completedPlayable: 0,
    unlocked: 2,
    previewCount: 10,
    badgesTotal: 2,
    badgesEarned: 1,
    percent: 10,
    playablePercent: 0,
  });
  assert.deepEqual(getChapterProgress(fresh, 18), {
    chapter: 18,
    total: 0,
    playable: 0,
    completed: 0,
    completedPlayable: 0,
    unlocked: 0,
    previewCount: 0,
    badgesTotal: 0,
    badgesEarned: 0,
    percent: 0,
    playablePercent: 0,
  });
  assert.deepEqual(getOverallStoryProgress(partial), {
    totalEpisodes: 90,
    playableEpisodes: 32,
    previewEpisodes: 58,
    completedEpisodes: 2,
    completedPlayable: 1,
    badgesTotal: 24,
    badgesEarned: 1,
    percent: 2,
    playablePercent: 3,
  });
});

test('an incomplete episode catalog does not invent future unlocks or divide by zero', async () => {
  const episodes = STORY_EPISODES.slice(),
    chapters = STORY_CHAPTERS.slice();
  try {
    STORY_EPISODES.length = 1;
    const migrated = seedStoryProgressFromLegacy(['q1_depart']);
    assert.deepEqual(migrated.unlockedEpisodeIds, [first]);
    assert.equal(completeStoryEpisode(start(), first).nextEpisodeId, null);
    STORY_EPISODES.length = 0;
    STORY_CHAPTERS.length = 0;
    const partial = await import('../../../src/engine/storyProgress.ts?empty-catalog');
    assert.deepEqual(partial.createInitialStoryProgress(), start());
    assert.equal(partial.setLastViewedChapter(start(), 20).lastViewedChapter, 9);
    assert.deepEqual(partial.getOverallStoryProgress(start()), {
      totalEpisodes: 0,
      playableEpisodes: 0,
      previewEpisodes: 0,
      completedEpisodes: 0,
      completedPlayable: 0,
      badgesTotal: 0,
      badgesEarned: 0,
      percent: 0,
      playablePercent: 0,
    });
  } finally {
    STORY_EPISODES.splice(0, STORY_EPISODES.length, ...episodes);
    STORY_CHAPTERS.splice(0, STORY_CHAPTERS.length, ...chapters);
  }
});

test('slot progress survives serialization, stripped flags and malformed older history without leaking to another role', () => {
  const prev = role();
  const progress = recordStoryChoice(completeStoryEpisode(start(), first).progress, 'chosen', 'green');
  const updated = writeSlotStory(prev, progress);
  assert.equal(prev.flags.story_progress_v1, undefined);
  assert.equal(updated.flags.story_progress_v1, JSON.stringify(progress));
  assert.deepEqual(updated.flags, { ...prev.flags, story_progress_v1: JSON.stringify(progress) });
  assert.deepEqual(readSlotStory(updated), progress);
  assert.deepEqual(readSlotStory(role(1)), start());
  for (const raw of ['{', '', false, undefined]) {
    const fallback = readSlotStory({
      ...prev,
      completedQuests: ['q1_depart'],
      flags: { story_progress_v1: raw },
    });
    assert.deepEqual(fallback.completedEpisodeIds, [first]);
    assert.deepEqual(fallback.claimedRewardEpisodeIds, [first]);
  }
});

test('reward patches add both balances and all item stacks without mutating either original partner', () => {
  const prev = role();
  prev.party.push(pet('xiaoshun', 4));
  prev.items.ball_normal = 2;
  prev.items.potion_small = 3;
  prev.badges = ['badge_victory'];
  const before = structuredClone(prev);
  const patch = storyRewardPatch(prev, {
    pearls: 11,
    stamps: 7,
    items: [
      { itemId: 'ball_normal', count: 2 },
      { itemId: 'ball_normal', count: 3 },
      { itemId: 'local_reward', count: 1 },
    ],
    badgeId: 'badge_flame',
    expAll: 200,
  });
  assert.equal(patch.pearls, prev.pearls + 11);
  assert.equal(patch.stamps, prev.stamps + 7);
  assert.deepEqual(patch.items, { ...prev.items, ball_normal: 7, local_reward: 1 });
  assert.deepEqual(patch.badges, ['badge_victory', 'badge_flame']);
  assert.equal(patch.flags, prev.flags);
  assert.deepEqual(
    patch.party.map((p) => [p.level, p.exp]),
    [
      [6, 45],
      [5, 84],
    ],
  );
  for (const [i, partner] of patch.party.entries()) {
    assert.notEqual(partner, prev.party[i]);
    for (const key of ['ivs', 'evs', 'charms', 'skillIds', 'learnedSkillIds', 'skillPps'])
      assert.notEqual(partner[key], prev.party[i][key]);
  }
  assert.deepEqual(prev, before);
  const unchanged = storyRewardPatch(prev, { badgeId: 'badge_victory', expAll: -42 });
  assert.equal(unchanged.pearls, prev.pearls);
  assert.equal(unchanged.stamps, prev.stamps);
  assert.deepEqual(unchanged.party, prev.party);
  assert.deepEqual(unchanged.badges, prev.badges);
  assert.deepEqual(unchanged.items, prev.items);
});

test('counter partners use the last empty party slot or storage and never duplicate dex entries or grant flags', () => {
  for (const count of [5, 6]) {
    const prev = role();
    while (prev.party.length < count) prev.party.push(pet('bobo', 2));
    prev.storage = [pet('xiaoshun', 2)];
    if (count === 6) {
      prev.seenSpecies.push('huoxintu');
      prev.caughtSpecies.push('huoxintu');
    }
    const before = structuredClone(prev);
    const patch = storyRewardPatch(prev, { grantCounterStarter: true });
    assert.equal(patch.party.length, 6);
    assert.equal(patch.storage.length, count === 6 ? 2 : 1);
    const partner = (count === 6 ? patch.storage : patch.party).at(-1);
    assert.deepEqual(
      [partner.speciesId, partner.level, partner.crownGrade, partner.caughtMap],
      ['huoxintu', 10, 3, prev.mapId],
    );
    assert.equal(patch.seenSpecies.filter((id) => id === 'huoxintu').length, 1);
    assert.equal(patch.caughtSpecies.filter((id) => id === 'huoxintu').length, 1);
    assert.deepEqual(patch.flags, { ...prev.flags, counterStarterGranted: true });
    assert.deepEqual(prev, before);
    const replay = storyRewardPatch({ ...prev, ...patch }, { grantCounterStarter: true });
    assert.deepEqual(replay, patch);
  }
});

test('partial chapter metadata retains the first playable entry and the published chapter ceiling', () => {
  const partial = { ...start(), unlockedEpisodeIds: [] };
  withEntry(STORY_EPISODES[0], 'seq', 0, () => assert.equal(isEpisodeUnlocked(partial, first), true));
  withEntry(STORY_EPISODES[1], 'seq', 1, () => assert.equal(isEpisodeUnlocked(partial, second), true));
  const missing = STORY_CHAPTERS.splice(3);
  try {
    assert.equal(setLastViewedChapter(start(), 10).lastViewedChapter, 2);
  } finally {
    STORY_CHAPTERS.push(...missing);
  }
  assert.equal(isStoryBattleWon(partial, 'unknown'), true);
});

test('migrating legacy quests retains manual unlocks and favors the immediate next episode over an earlier detour', () => {
  const before = { ...start(), unlockedEpisodeIds: [first, second, 'ep-08'] };
  const migrated = seedStoryProgressFromLegacy(['q2_victory_gym'], before);
  assert.deepEqual(migrated.unlockedEpisodeIds, [first, second, third, 'ep-08']);
  const completed = completeStoryEpisode(before, second);
  assert.equal(completed.progress.activeEpisodeId, third);
  assert.equal(completed.nextEpisodeId, third);
});

test('a corrupted story flag cannot turn a stringified array into a valid cross-role claim', () => {
  const current = role();
  const serialized = JSON.stringify(completeStoryEpisode(start(), first).progress);
  const invalid = { ...current, flags: { story_progress_v1: [serialized] } };
  assert.deepEqual(readSlotStory(invalid), start());
});
