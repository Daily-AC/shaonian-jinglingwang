import type { StoryProgressState, StoryReward } from '../../shared/protocol.ts';
import type { SaveSlot } from '../data/types.ts';
import { addExp, createSpriteInstance, getStarterCounter, MAX_PARTY_SIZE } from './core.ts';
import { seedStoryProgressFromLegacy } from './storyProgress.ts';

// Both clients own the same slot. Anonymous browser history has no verifiable
// player or slot identity and must never be assigned to whichever role logs in.
export function readSlotStory(save: SaveSlot): StoryProgressState {
  const raw = save.flags.story_progress_v1;
  let parsed: unknown;
  if (typeof raw === 'string' && raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Legacy slots can have only completed quests.
    }
  }
  return seedStoryProgressFromLegacy(save.completedQuests, parsed);
}

export function writeSlotStory<T extends SaveSlot>(save: T, progress: StoryProgressState): T {
  return {
    ...save,
    flags: { ...save.flags, story_progress_v1: JSON.stringify(progress) },
  };
}

// Caller must update the claim record together with this reward in one save.
export function storyRewardPatch(prevSave: SaveSlot, reward: StoryReward) {
  const nextItems = { ...prevSave.items };
  for (const it of reward.items ?? []) {
    nextItems[it.itemId] = (nextItems[it.itemId] ?? 0) + it.count;
  }
  const nextBadges = [...prevSave.badges];
  if (reward.badgeId && !nextBadges.includes(reward.badgeId)) {
    nextBadges.push(reward.badgeId);
  }
  const nextParty = prevSave.party.map((p) => ({
    ...p,
    ivs: { ...p.ivs },
    evs: { ...p.evs },
    skillIds: [...p.skillIds],
    learnedSkillIds: [...p.learnedSkillIds],
    skillPps: { ...p.skillPps },
    charms: [...p.charms],
  }));
  const nextStorage = [...prevSave.storage];
  const nextSeen = [...prevSave.seenSpecies];
  const nextCaught = [...prevSave.caughtSpecies];
  if (reward.expAll && reward.expAll > 0) {
    for (const pet of nextParty) {
      addExp(pet, reward.expAll);
    }
  }
  if (reward.grantCounterStarter && !prevSave.flags.counterStarterGranted) {
    const counterId = getStarterCounter(prevSave.starterId);
    const counterPet = createSpriteInstance(counterId, 10, {
      crownTarget: 3,
      caughtMap: prevSave.mapId,
    });
    if (nextParty.length < MAX_PARTY_SIZE) nextParty.push(counterPet);
    else nextStorage.push(counterPet);
    if (!nextSeen.includes(counterId)) nextSeen.push(counterId);
    if (!nextCaught.includes(counterId)) nextCaught.push(counterId);
  }
  return {
    pearls: prevSave.pearls + (reward.pearls ?? 0),
    stamps: prevSave.stamps + (reward.stamps ?? 0),
    items: nextItems,
    badges: nextBadges,
    party: nextParty,
    storage: nextStorage,
    seenSpecies: nextSeen,
    caughtSpecies: nextCaught,
    flags: reward.grantCounterStarter
      ? { ...prevSave.flags, counterStarterGranted: true }
      : prevSave.flags,
  };
}
