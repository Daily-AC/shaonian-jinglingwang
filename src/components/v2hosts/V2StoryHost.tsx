import React from 'react';
import type { MapId, SaveSlot } from '../../data/types.ts';
import type { StoryPlayerPhase } from '../../data/uiTypes.ts';
import type { StarterId } from '../../data/sprites.ts';
import type { StoryEpisode, StoryProgressState } from '../../../shared/protocol.ts';
import { StoryJournalV2 } from '../../v2/overworld/StoryJournalV2.tsx';
import {
  StoryEpisodePlayerV2,
  type StoryPlayerEntryMode,
} from '../../v2/overworld/StoryEpisodePlayerV2.tsx';
import {
  completeV2StoryEpisode,
  type V2StoryCompletionResult,
} from '../../v2/overworld/storyRuntime.ts';
import { getV2QualityState } from '../../v2/runtime/qualityManager.ts';
import { asV2Save } from '../V2LiveModals.tsx';

export const V2StoryHost: React.FC<{
  save: SaveSlot;
  storyProgress: StoryProgressState;
  activeEpisode?: StoryEpisode;
  initialPhase?: StoryPlayerPhase;
  battleWon: boolean;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onRecordChoice: (flag: string, value: string) => void;
  onStartStoryBattle: (episode: StoryEpisode) => void;
  onNavigateMap: (mapId: MapId) => void;
  onOpenEpisode: (episodeId: string) => void;
  onClose: () => void;
}> = ({
  save,
  storyProgress,
  activeEpisode,
  initialPhase,
  battleWon,
  onUpdateSave,
  onRecordChoice,
  onStartStoryBattle,
  onNavigateMap,
  onOpenEpisode,
  onClose,
}) => {
  const v2Save = asV2Save(save);
  const playerGender: 'boy' | 'girl' = save.gender === 'F' ? 'girl' : 'boy';

  if (activeEpisode) {
    const entryMode: StoryPlayerEntryMode =
      initialPhase === 'post_battle' || initialPhase === 'reward'
        ? 'after_battle_victory'
        : initialPhase === 'battle'
          ? 'battle_prompt'
          : 'start';

    const handleComplete = (epId: string): V2StoryCompletionResult => {
      const outcome = completeV2StoryEpisode(v2Save, epId);
      onUpdateSave((prev) => completeV2StoryEpisode(asV2Save(prev), epId).nextSave);
      return outcome.result;
    };

    return (
      <div
        style={{ position: 'absolute', inset: 0, zIndex: 78 }}
        data-v2-overlay-host="story_player"
      >
        <StoryEpisodePlayerV2
          key={`${activeEpisode.id}:${entryMode}`}
          episode={activeEpisode}
          playerName={save.playerName}
          playerGender={playerGender}
          starterId={save.starterId as StarterId}
          reducedMotion={getV2QualityState().reducedMotionActive}
          battleAlreadyWon={battleWon}
          entryMode={entryMode}
          onRecordChoice={onRecordChoice}
          onStartStoryBattle={onStartStoryBattle}
          onCompleteEpisode={handleComplete}
          onSelectEpisode={onOpenEpisode}
          onClose={onClose}
        />
      </div>
    );
  }

  return (
    <StoryJournalV2
      currentMapId={save.mapId}
      playerGender={playerGender}
      storyState={{
        progress: storyProgress,
        earnedBadges: save.badges,
      }}
      onPlayEpisode={onOpenEpisode}
      onNavigateMap={onNavigateMap}
      onClose={onClose}
    />
  );
};
