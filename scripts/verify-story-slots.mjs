// node --import tsx scripts/verify-story-slots.mjs
import assert from 'node:assert/strict';
import { STORY_EPISODES } from '../src/data/storyEpisodes.ts';
import { createFreshSave, ensureV3State } from '../src/engine/save.ts';
import { createSpriteInstance } from '../src/engine/core.ts';
import { readSlotStory, writeSlotStory } from '../src/engine/storySave.ts';
import {
  isStoryBattleWon, markStoryBattleWon, recordStoryChoice,
} from '../src/engine/storyProgress.ts';
import { completeV2StoryEpisode } from '../src/v2/overworld/storyRuntime.ts';

const fresh = (slot) => ensureV3State(createFreshSave(slot, 'Sample', 'F', 'Test', 'huoxintu'));
const roundTrip = save => ensureV3State(JSON.parse(JSON.stringify(save)));
const anotherSlot = fresh(1);
const otherAccount = fresh(0);
const first = fresh(0);
first.party.push(...Array.from({ length: 5 }, () => createSpriteInstance('bobo', 5)));
let current = writeSlotStory(first, recordStoryChoice(readSlotStory(first), 'path', 'forest'));
const before = structuredClone(current);
const locked = STORY_EPISODES.find(e => e.playable && e.seq > 1);
assert.equal(completeV2StoryEpisode(current, locked.id).nextSave, current);
assert.deepEqual(current, before);

let chapters = 0;
for (const ep of STORY_EPISODES) {
  if (!ep.playable) {
    assert.equal(completeV2StoryEpisode(current, ep.id).nextSave, current);
    continue;
  }
  if (ep.battleHook) {
    assert.equal(completeV2StoryEpisode(current, ep.id).nextSave, current);
    const won = markStoryBattleWon(readSlotStory(current), ep.id);
    current = roundTrip(writeSlotStory(current, won));
    assert.equal(isStoryBattleWon(readSlotStory(current), ep.id), true);
  }
  const old = structuredClone(current);
  const { nextSave, result } = completeV2StoryEpisode(current, ep.id);
  assert.equal(result.firstClear, true, ep.id);
  assert.deepEqual(current, old);
  assert.equal(nextSave.pearls, current.pearls + ep.reward.pearls);
  assert.equal(nextSave.stamps, current.stamps + ep.reward.stamps);
  for (const { itemId, count } of ep.reward.items ?? []) {
    assert.equal(nextSave.items[itemId], (current.items[itemId] ?? 0) + count);
  }
  if (ep.reward.badgeId) assert.equal(nextSave.badges.filter(id => id === ep.reward.badgeId).length, 1);
  if (ep.reward.grantCounterStarter) {
    assert.equal(nextSave.storage.length, old.storage.length + 1);
    assert.equal(nextSave.flags.counterStarterGranted, true);
  }
  if (ep.reward.expAll && current.party[0].level < 100) {
    assert.ok(nextSave.party[0].level > current.party[0].level || nextSave.party[0].exp > current.party[0].exp);
  }
  current = roundTrip(nextSave);
  const saved = readSlotStory(current);
  assert.equal(saved.choices.path, 'forest');
  assert.ok(saved.completedEpisodeIds.includes(ep.id));
  assert.ok(saved.claimedRewardEpisodeIds.includes(ep.id));
  const replay = completeV2StoryEpisode(current, ep.id);
  assert.equal(replay.result.firstClear, false);
  assert.equal(replay.nextSave, current);
  chapters++;
}
assert.ok(chapters > 0);
for (const save of [anotherSlot, otherAccount]) {
  assert.equal(readSlotStory(save).completedEpisodeIds.length, 0);
  assert.equal(completeV2StoryEpisode(save, 'ep-01').result.firstClear, true);
}
console.log(`Story slots: ${chapters} playable episodes, independent roles, rewards and replays passed`);
