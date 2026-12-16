/**
 * Production V2 UI Live Adapter Layer (`V2LiveModals.tsx`).
 *
 * Bridges all migrated clean-room V2 UI screens into the live production client
 * (`src/App.tsx`) onto the cloud-authoritative save & server-action spine, with
 * automatic WebGL/runtime fallbacks for PixiJS screens (`WorldMapV2`, `MegaEvoV2`).
 */

import React, { useCallback, useMemo, useState } from 'react';
import type {
  MapId,
  SaveSlot,
  Stats,
} from '../data/types.ts';
import { getSpriteAssetPath, getSpriteShinyFilter, type StarterId } from '../data/sprites.ts';
import { ITEMS } from '../data/world.ts';
import type { AuthoritativeActionBridge } from '../engine/api.ts';
import { ensureV3State } from '../engine/save.ts';
import type { RewardCelebrationPayload as V1RewardPayload } from '../engine/rewardParser.ts';
import type {
  BattleCenterLaunchPayload as V1BattleCenterLaunchPayload,
  BattleCenterMode,
} from './BattleCenterModal.tsx';
import { WorldMapModal } from './WorldMapModal.tsx';
import { MegaEvoCinema } from './EntryScreens.tsx';
import type { QuotaController } from './V3DailyModals.tsx';
import type { StoryPlayerPhase } from '../features/story/StoryEpisodePlayer.tsx';
import type { StoryEpisode, StoryProgressState } from '../../shared/protocol.ts';
import type { V2SaveState } from '../v2/runtime/v2SaveKernel.ts';
import { WorldMapV2 } from '../v2/screens/WorldMapV2.tsx';
import { MegaEvoV2 } from '../v2/postbattle/MegaEvoV2.tsx';
import {
  RewardCelebrationV2,
  type RewardCelebrationPayload as V2RewardPayload,
  type RewardGrantItem,
} from '../v2/overworld/RewardCelebrationV2.tsx';
import {
  BrawlArenaV2,
  DreamTowerV2,
  IllusionSpaceV2,
  KingBattleV2,
  TianjiRaceV2,
  type BattleCenterLaunchPayload as V2BattleCenterLaunchPayload,
} from '../v2/arena/BattleCenterV2.tsx';
import { ManorCookV2, ManorFarmV2 } from '../v2/manor/ManorFarmCookV2.tsx';
import { StoryJournalV2 } from '../v2/overworld/StoryJournalV2.tsx';
import {
  StoryEpisodePlayerV2,
  type StoryPlayerEntryMode,
} from '../v2/overworld/StoryEpisodePlayerV2.tsx';
import {
  completeV2StoryEpisode,
  type V2StoryCompletionResult,
} from '../v2/overworld/storyRuntime.ts';
import { getV2QualityState } from '../v2/runtime/qualityManager.ts';
import '../v2/v2-base.css';

export function asV2Save(save: SaveSlot): V2SaveState {
  return ensureV3State(save) as V2SaveState;
}

export function wrapV2Updater(
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void,
): (updater: (prev: V2SaveState) => V2SaveState) => void {
  return (updater) => {
    onUpdateSave((prev) => updater(ensureV3State(prev) as V2SaveState));
  };
}

/* ==================== 1. WebGL Error Boundary ==================== */

interface FallbackBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

class V2RenderErrorBoundary extends React.Component<
  FallbackBoundaryProps,
  { hasError: boolean }
> {
  constructor(props: FallbackBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

/* ==================== 2. WorldMapV2 Host (with WebGL fallback) ==================== */

export interface V2WorldMapHostProps {
  currentMapId: MapId;
  earnedBadges: readonly string[];
  activeQuestMapId: MapId | null;
  serverName: string;
  playerGender: 'M' | 'F';
  onTravel: (mapId: MapId) => void;
  onClose: () => void;
}

export const V2WorldMapHost: React.FC<V2WorldMapHostProps> = ({
  currentMapId,
  earnedBadges,
  activeQuestMapId,
  serverName,
  playerGender,
  onTravel,
  onClose,
}) => {
  const [fallbackClassic, setFallbackClassic] = useState(false);
  const handleFallbackClassic = useCallback(() => setFallbackClassic(true), []);

  const classicNode = (
    <WorldMapModal
      currentMapId={currentMapId}
      earnedBadges={[...earnedBadges]}
      activeQuestMapId={activeQuestMapId}
      serverName={serverName}
      playerGender={playerGender}
      onTravel={onTravel}
      onClose={onClose}
    />
  );

  if (fallbackClassic) return classicNode;

  return (
    <V2RenderErrorBoundary fallback={classicNode}>
      <WorldMapV2
        currentMapId={currentMapId}
        serverLabel={serverName}
        ownedBadges={earnedBadges}
        activeQuestTargetMapId={activeQuestMapId}
        playerGender={playerGender === 'F' ? 'girl' : 'boy'}
        onTravel={onTravel}
        onClose={onClose}
        onFallbackClassic={handleFallbackClassic}
      />
    </V2RenderErrorBoundary>
  );
};

/* ==================== 3. MegaEvoV2 Host (with WebGL fallback) ==================== */

export interface V2MegaEvoHostProps {
  fromSpeciesId: string;
  toSpeciesId: string;
  spriteName: string;
  isShiny: boolean;
  level?: number;
  statDelta: Stats;
  muted: boolean;
  onClose: () => void;
}

export const V2MegaEvoHost: React.FC<V2MegaEvoHostProps> = ({
  fromSpeciesId,
  toSpeciesId,
  spriteName,
  isShiny,
  level,
  statDelta,
  muted,
  onClose,
}) => {
  const [fallbackClassic, setFallbackClassic] = useState(false);
  const handleFallbackClassic = useCallback(() => setFallbackClassic(true), []);
  const liveData = useMemo(
    () => ({
      fromSpeciesId,
      toSpeciesId,
      spriteName,
      isShiny,
      level,
      statDelta: {
        hp: statDelta.hp,
        atk: statDelta.atk,
        def: statDelta.def,
        spatk: statDelta.spatk,
        spdef: statDelta.spdef,
        spd: statDelta.spd,
      },
    }),
    [
      fromSpeciesId,
      toSpeciesId,
      spriteName,
      isShiny,
      level,
      statDelta.hp,
      statDelta.atk,
      statDelta.def,
      statDelta.spatk,
      statDelta.spdef,
      statDelta.spd,
    ],
  );

  const classicNode = (
    <MegaEvoCinema
      fromSpeciesId={fromSpeciesId}
      toSpeciesId={toSpeciesId}
      spriteName={spriteName}
      isShiny={isShiny}
      statDelta={statDelta}
      muted={muted}
      onClose={onClose}
    />
  );

  if (fallbackClassic) return classicNode;

  return (
    <V2RenderErrorBoundary fallback={classicNode}>
      <div
        style={{ position: 'absolute', inset: 0, zIndex: 78 }}
        data-v2-overlay-host="mega_evo"
      >
        <MegaEvoV2
          liveData={liveData}
          onExit={onClose}
          onFallbackClassic={handleFallbackClassic}
        />
      </div>
    </V2RenderErrorBoundary>
  );
};

/* ==================== 4. RewardCelebrationV2 Host ==================== */

export function adaptRewardPayloadToV2(reward: V1RewardPayload): V2RewardPayload {
  const items: RewardGrantItem[] = reward.entries.map((entry) => {
    const amountText =
      entry.amount === undefined || entry.amount === null || entry.amount === ''
        ? entry.badge || '已获得'
        : typeof entry.amount === 'number'
          ? `+${entry.amount.toLocaleString()}`
          : entry.amount;

    if (entry.kind === 'pearls') {
      return { kind: 'pearl', label: entry.label, amountText };
    }
    if (entry.kind === 'stamps') {
      return { kind: 'stamp', label: entry.label, amountText };
    }
    if (entry.kind === 'sprite' && entry.speciesId) {
      return {
        kind: 'sprite',
        label: entry.label,
        amountText,
        iconPath: getSpriteAssetPath(entry.speciesId, Boolean(entry.isShiny)),
        shinyFilter: entry.isShiny
          ? getSpriteShinyFilter(entry.speciesId, true, false) || undefined
          : undefined,
      };
    }
    if (entry.kind === 'item' && entry.itemId) {
      const def = ITEMS[entry.itemId];
      return {
        kind: 'item',
        label: entry.label,
        amountText,
        iconPath: def?.iconPath ?? `./assets/items/${entry.itemId}.png`,
      };
    }
    if (entry.kind === 'title') {
      return { kind: 'badge', label: entry.label, amountText };
    }
    return { kind: 'gift', label: entry.label, amountText };
  });

  return {
    heading: reward.title || '恭喜获得！',
    subtitle: reward.subtitle,
    items: items.length > 0 ? items : [{ kind: 'gift', label: '冒险奖励', amountText: '已入袋' }],
  };
}

export const V2RewardCelebrationHost: React.FC<{
  reward: V1RewardPayload;
  onClose: () => void;
}> = ({ reward, onClose }) => {
  const adapted = useMemo(() => adaptRewardPayloadToV2(reward), [reward]);
  return (
    <RewardCelebrationV2
      reward={adapted}
      reducedMotion={getV2QualityState().reducedMotionActive}
      variant="sunny"
      primaryLabel={reward.ctaLabel || '开心收下！'}
      onDismiss={onClose}
    />
  );
};

/* ==================== 5. ManorFarm & Cook V2 Host ==================== */

export const V2ManorFarmCookHost: React.FC<{
  save: SaveSlot;
  initialTab?: 'farm' | 'cook';
  isAuthenticated: boolean;
  quota?: QuotaController;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}> = ({
  save,
  initialTab = 'farm',
  isAuthenticated,
  quota,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const [tab, setTab] = useState<'farm' | 'cook'>(initialTab);
  const v2Save = asV2Save(save);
  const v2Update = useMemo(() => wrapV2Updater(onUpdateSave), [onUpdateSave]);

  if (tab === 'cook') {
    return (
      <ManorCookV2
        save={v2Save}
        quota={quota}
        isAuthenticated={isAuthenticated}
        onSwitchTab={setTab}
        onUpdateSave={v2Update}
        onToast={onToast}
        onClose={onClose}
      />
    );
  }

  return (
    <ManorFarmV2
      save={v2Save}
      quota={quota}
      isAuthenticated={isAuthenticated}
      onSwitchTab={setTab}
      onUpdateSave={v2Update}
      onToast={onToast}
      onClose={onClose}
    />
  );
};

/* ==================== 6. BattleCenterV2 Host ==================== */

const BATTLE_CENTER_NPC_KEY: Record<V2BattleCenterLaunchPayload['modeId'], 'rock' | 'mark' | 'jenny' | 'sean' | 'allen'> = {
  king_war: 'rock',
  tianji: 'mark',
  illusion: 'jenny',
  brawl: 'sean',
  dream_tower: 'allen',
};

const BATTLE_CENTER_SUBMODE: Record<V2BattleCenterLaunchPayload['modeId'], BattleCenterMode> = {
  king_war: 'king',
  tianji: 'tianji',
  illusion: 'illusion',
  brawl: 'brawl',
  dream_tower: 'tower',
};

export function adaptBattleCenterLaunchToV1(
  payload: V2BattleCenterLaunchPayload,
): V1BattleCenterLaunchPayload {
  const { modeId, preset, meta } = payload;
  const subMode = BATTLE_CENTER_SUBMODE[modeId];
  const enemyTeam = preset.buildEnemyParty();
  const playerOverrideTeam = preset.isOverrideTeam ? preset.buildPlayerParty() : undefined;

  const v1Meta: Record<string, unknown> = {
    subMode,
  };
  if (modeId === 'brawl') {
    v1Meta.evReward = meta.bonusEvPool ?? 9;
    v1Meta.evStat = 'atk';
  } else if (modeId === 'dream_tower') {
    const floor = meta.towerFloor ?? 1;
    const clearsTower = floor >= 7;
    v1Meta.towerFloor = floor;
    v1Meta.nextFloor = clearsTower ? 1 : floor + 1;
    v1Meta.clearsTower = clearsTower;
  } else if (modeId === 'king_war') {
    const round = meta.kingRound ?? 0;
    const isKingFinal = round >= 3;
    v1Meta.kingRound = round;
    v1Meta.nextKingRound = isKingFinal ? 0 : round + 1;
    v1Meta.isKingFinal = isKingFinal;
  }

  return {
    mode: subMode,
    title: preset.title,
    enemyTeam,
    playerOverrideTeam,
    enemyTrainerName: preset.opponentTrainerName ?? '对战中心教官',
    enemyNpcKey: BATTLE_CENTER_NPC_KEY[modeId],
    rewardPearls: preset.rewardPearls ?? meta.bonusPearls ?? 2500,
    rewardStamps: modeId === 'king_war' && (meta.kingRound ?? 0) >= 3 ? 5 : 1,
    rewardExpMult: preset.rewardExpMult ?? 1.5,
    hologramEnemy: modeId === 'illusion',
    meta: v1Meta,
  };
}

export const V2BattleCenterHost: React.FC<{
  save: SaveSlot;
  initialMode?: BattleCenterMode;
  quota?: QuotaController;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onLaunchMatch: (payload: V1BattleCenterLaunchPayload) => boolean;
  onRequireHeal: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}> = ({
  save,
  initialMode = 'tianji',
  quota,
  onUpdateSave,
  onLaunchMatch,
  onRequireHeal,
  onToast,
  onClose,
}) => {
  const v2Save = asV2Save(save);
  const v2Update = useMemo(() => wrapV2Updater(onUpdateSave), [onUpdateSave]);

  const handleLaunchBattle = (v2Payload: V2BattleCenterLaunchPayload) => {
    const v1Payload = adaptBattleCenterLaunchToV1(v2Payload);
    onLaunchMatch(v1Payload);
  };

  const commonProps = {
    save: v2Save,
    quota,
    onUpdateSave: v2Update,
    onLaunchBattle: handleLaunchBattle,
    onRequireHeal,
    onClose,
    onToast,
  };

  switch (initialMode) {
    case 'brawl':
      return <BrawlArenaV2 {...commonProps} />;
    case 'illusion':
      return <IllusionSpaceV2 {...commonProps} />;
    case 'tower':
      return <DreamTowerV2 {...commonProps} />;
    case 'king':
      return <KingBattleV2 {...commonProps} />;
    case 'tianji':
    default:
      return <TianjiRaceV2 {...commonProps} />;
  }
};

/* ==================== 7. Story Journal & Episode Player V2 Host ==================== */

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

/* ==================== Re-exports for App.tsx cleanliness ==================== */
export type { AuthoritativeActionBridge };
export { PartyV2 } from '../v2/party/PartyV2.tsx';
export { PokedexV2 } from '../v2/dex/PokedexV2.tsx';
export { GoalsV2, GuideV2, MuseumV2 } from '../v2/dex/GoalsAndGuideV2.tsx';
export { HomeWorkshopV2 } from '../v2/workshop/HomeWorkshopV2.tsx';
export { EggHatcheryV2, HealMachineV2 } from '../v2/workshop/HealAndHatcheryV2.tsx';
export { BagV2, BillStampShopV2, ItemShopV2 } from '../v2/shop/BagAndShopV2.tsx';
export { CostumeRoomV2 } from '../v2/shop/CostumeRoomV2.tsx';
export { SummonCircleV2 } from '../v2/manor/SummonCircleV2.tsx';
export { ManorFlipCardV2 } from '../v2/manor/ManorFlipCardV2.tsx';
export { EvAllocatorV2 } from '../v2/postbattle/EvAllocatorV2.tsx';
export { PrologueV2 } from '../v2/ceremony/PrologueV2.tsx';
