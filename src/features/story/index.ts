// Sunny Ghibli HD Story Theater — 10-Chapter Data & Progress Barrel (UI rendered by StoryJournalV2 / StoryEpisodePlayerV2)

export {
  STORY_CHAPTERS,
  STORY_CHAPTER_BY_NUMBER,
  STORY_EPISODES,
  STORY_EPISODE_BY_ID,
  STORY_LEGACY_QUEST_MAP,
  STORY_PLAYABLE_EPISODES,
  STORY_TOTAL_BADGES,
  STORY_TOTAL_EPISODES,
  getStoryChapterEpisodes,
  getStoryEpisode,
} from '../../data/storyEpisodes.ts';

export {
  completeStoryEpisode,
  createInitialStoryProgress,
  getChapterProgress,
  getEpisodeStatus,
  getNextPlayableEpisode,
  getOverallStoryProgress,
  getPlayerStoryChoices,
  isEpisodeCompleted,
  isEpisodeRewardClaimed,
  isEpisodeUnlocked,
  isStoryBattleWon,
  markStoryBattleWon,
  markStoryRewardClaimed,
  normalizeStoryProgress,
  recordStoryChoice,
  seedStoryProgressFromLegacy,
  setLastViewedChapter,
  type ClaimStoryRewardResult,
  type CompleteStoryEpisodeResult,
  type StoryChapterProgress,
  type StoryEpisodeStatus,
  type StoryOverallProgress,
} from '../../engine/storyProgress.ts';

export type { StoryPlayerPhase } from '../../data/uiTypes.ts';

export { readSlotStory, writeSlotStory, storyRewardPatch } from '../../engine/storySave.ts';
