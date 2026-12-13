// Sunny Ghibli HD Story Theater — 9-Chapter Data-Driven Story System barrel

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

export {
  StoryLogModal,
  type StoryArcFilter,
  type StoryLogModalProps,
} from './StoryLogModal.tsx';

export {
  StoryEpisodePlayer,
  type StoryEpisodePlayerProps,
  type StoryPlayerPhase,
} from './StoryEpisodePlayer.tsx';

export {
  ARC_PALETTES,
  BADGE_COLORS,
  MOOD_META,
  STORY_CH1_ART,
  STORY_PROLOGUE_ART,
  StoryBadgeMedal,
  StoryGlyph,
  StoryGuestMedallion,
  StoryItemIcon,
  StoryMoodChip,
  StoryMousePrompt,
  StorySparkleStar,
  StorySpriteThumb,
  formatEpisodeNumberLabel,
  formatStoryItemName,
  getBattleKindLabel,
  getChapterBannerImage,
  getEpisodeBackdropFallback,
  getEpisodeBackdropImage,
  getSpeciesDisplayName,
  getSpeciesTypes,
  getStoryStageBackdrop,
  type ArcPalette,
  type StoryGlyphName,
} from './storyVisuals.tsx';

export { readSlotStory, writeSlotStory, storyRewardPatch } from '../../engine/storySave.ts';
