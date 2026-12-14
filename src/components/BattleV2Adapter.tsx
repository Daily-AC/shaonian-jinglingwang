import React, { useMemo } from 'react';
import type { SpriteInstance } from '../data/types.ts';
import { MAX_PARTY_SIZE } from '../engine/core.ts';
import { GYMS, ITEMS } from '../data/world.ts';
import { BattleV2 } from '../v2/battle/BattleV2.tsx';
import {
  mapDomainTerrainToV2,
  type V2BattleBagSlot,
  type V2BattleCompleteResult,
  type V2BattleMode,
  type V2BattlePreset,
} from '../v2/battle/battleTypes.ts';
import '../v2/v2-base.css';
import type { BattleResult, BattleStageProps } from './battle/types.ts';

const V2_EMBEDDED_STAGE_STYLE = {
  width: '100%',
  height: '100%',
  transform: 'none',
  boxShadow: 'none',
  '--v2-inset-x': '0px',
  '--v2-inset-y': '0px',
  '--v2-safe-fit': '1',
} as React.CSSProperties;

export interface BattleV2AdapterProps extends BattleStageProps {
  /** Active Bill blessing offensive stage boost (0 when inactive, 1..3 when blessed today). */
  billBlessingStages?: number;
  /** Invoked when WebGL/Pixi fails and caller should fall back to classic BattleStage. */
  onFallbackClassic?: () => void;
}

function cloneParty(list: readonly SpriteInstance[]): SpriteInstance[] {
  return list.map((p) => ({
    ...p,
    ivs: { ...p.ivs },
    evs: { ...p.evs },
    skillIds: [...p.skillIds],
    learnedSkillIds: [...p.learnedSkillIds],
    skillPps: { ...p.skillPps },
    charms: [...p.charms],
  }));
}

function resolveV2Mode(mode: BattleStageProps['config']['mode']): V2BattleMode {
  if (mode === 'wild') return 'wild';
  if (mode === 'boss' || mode === 'legend' || mode === 'tianji') return 'boss';
  return 'gym';
}

function buildBattleBagSlots(
  inventory: Record<string, number>,
  canCatch: boolean,
): V2BattleBagSlot[] {
  const orderedBallIds = ['ball_normal', 'ball_great', 'ball_ultra', 'ball_master'];
  const orderedSupportIds = [
    'potion_small',
    'potion_mid',
    'potion_large',
    'potion_full',
    'pp_elixir',
    'status_cure',
  ];

  const slots: V2BattleBagSlot[] = [];
  if (canCatch) {
    for (const id of orderedBallIds) {
      const count = Math.max(0, Math.floor(inventory[id] ?? 0));
      if (count > 0 && ITEMS[id]) {
        slots.push({ itemId: id, count });
      }
    }
  }
  for (const id of orderedSupportIds) {
    const count = Math.max(0, Math.floor(inventory[id] ?? 0));
    if (count > 0 && ITEMS[id]) {
      slots.push({ itemId: id, count });
    }
  }
  // Include any additional battle-usable items in inventory not listed above
  const seen = new Set(slots.map((s) => s.itemId));
  for (const [id, rawCount] of Object.entries(inventory)) {
    const count = Math.max(0, Math.floor(rawCount ?? 0));
    if (count <= 0 || seen.has(id)) continue;
    const item = ITEMS[id];
    if (!item) continue;
    if (item.category === 'ball' && canCatch) {
      slots.push({ itemId: id, count });
      seen.add(id);
    } else if (item.healHp || item.healRatio || item.restorePp || item.cureStatus) {
      slots.push({ itemId: id, count });
      seen.add(id);
    }
  }
  return slots;
}

class BattleV2ErrorBoundary extends React.Component<
  { onError: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { onError: () => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): React.ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

export const BattleV2Adapter: React.FC<BattleV2AdapterProps> = ({
  config,
  party,
  inventory,
  costumeBonus,
  billBlessingStages = 0,
  timerEnabled,
  tutorialMode,
  hideItems,
  gymBadgeCount,
  onFinish,
  confirmCapture,
  onFallbackClassic,
}) => {
  const canCatch = config.canCatch ?? config.mode === 'wild';
  const forbidItems = Boolean(config.forbidItemsAndRun || config.hideItems || hideItems);
  const forbidRun = Boolean(config.forbidItemsAndRun || config.canEscape === false);
  const isOverrideTeam = Boolean(config.playerOverrideTeam && config.playerOverrideTeam.length > 0);
  const sourcePlayerParty = isOverrideTeam ? config.playerOverrideTeam! : party;
  const gym = config.gymId ? GYMS[config.gymId] : undefined;
  let firstGymTip: string | undefined;
  if (gym?.order === 1 && gymBadgeCount === 0) {
    if (party.every(pet => pet.level < gym.recommendedLevel)) {
      firstGymTip = `回 11 号公路，把首发伙伴练到 ${gym.recommendedLevel} 级再来挑战！`;
    } else if (inventory.donut_small > 0) {
      firstGymTip = '打开背包，给伙伴喂一颗小甜甜圈，增加经验！';
    } else if (party.length < MAX_PARTY_SIZE && Object.entries(inventory).some(
      ([id, count]) => count > 0 && ITEMS[id]?.category === 'ball',
    )) {
      firstGymTip = '回扇贝镇收服新伙伴，带上它一起挑战吧！';
    } else {
      firstGymTip = '回 11 号公路，轮流让伙伴出战练级吧！';
    }
  }

  const preset = useMemo<V2BattlePreset>(
    () => ({
      id: `live_${config.mode}_${config.gymId ?? config.title}`,
      label: config.title,
      title: config.title,
      subtitle: config.introLine ?? '',
      mode: resolveV2Mode(config.mode),
      battleKind: config.mode,
      firstGymTip,
      terrain: mapDomainTerrainToV2(config.terrain),
      bgImage: config.bgImage || './assets/maps/map_route11.jpg',
      weather: config.weather ?? 'clear',
      opponentTrainerName: config.enemyTrainerName ?? null,
      canCatch,
      forbidItems,
      forbidRun,
      turnTimerSec: config.forcedTimerEnabled ? 20 : timerEnabled ? 20 : null,
      costumeBonus,
      billBlessingStages,
      rewardPearls: config.rewardPearls,
      rewardStamps: config.rewardStamps,
      rewardExpMult: config.rewardExpMult,
      rewardItems: config.rewardItems,
      tutorialMode,
      hologramEnemy: config.hologramEnemy,
      isOverrideTeam,
      buildPlayerParty: () => cloneParty(sourcePlayerParty),
      buildEnemyParty: () => cloneParty(config.enemyTeam),
      initialBag: buildBattleBagSlots(inventory, canCatch),
    }),
    // Intentional mount-locked battle snapshot so mid-battle state never resets
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config],
  );

  const handleComplete = (res: V2BattleCompleteResult) => {
    const mapped: BattleResult = {
      outcome: res.outcome,
      updatedParty: res.updatedParty,
      caughtSprite: res.caughtSprite,
      caughtBallId: res.caughtBallId,
      consumedItems: res.consumedItems,
      earnedPearls: res.earnedPearls,
      earnedStamps: res.earnedStamps,
      earnedExp: res.earnedExp,
      earnedItems: res.earnedItems,
      pendingEvolveUids: res.pendingEvolveUids,
      turnsPlayed: res.turnsPlayed,
      turns: res.turns,
      playerDeaths: res.playerDeaths,
      gymRank: res.gymRank,
      legendRank: res.legendRank,
      anyLeveledUp: res.anyLeveledUp,
    };
    onFinish(mapped);
  };

  return (
    <BattleV2ErrorBoundary onError={() => onFallbackClassic?.()}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          // Above map HUD/toasts (95), below conflict and reconnect controls (120+).
          zIndex: 110,
          userSelect: 'none',
          fontFamily:
            "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, -apple-system, sans-serif",
          color: '#f6efe2',
          background: '#101624',
        }}
        data-v2-root="1"
        data-v2-battle-bridge="1"
      >
        <div
          className="v2-stage"
          style={V2_EMBEDDED_STAGE_STYLE}
          aria-label={`新版高清战斗演出：${config.title}`}
        >
          <BattleV2
            preset={preset}
            onComplete={handleComplete}
            evPoolReward={0}
            confirmCapture={confirmCapture}
            onStageError={onFallbackClassic}
            onExit={() =>
              handleComplete({
                outcome: 'escape',
                updatedParty: cloneParty(sourcePlayerParty),
                consumedItems: {},
                earnedPearls: 0,
                earnedStamps: 0,
                earnedExp: 0,
                earnedItems: [],
                pendingEvolveUids: [],
                turnsPlayed: 1,
                turns: 1,
                playerDeaths: 0,
                anyLeveledUp: false,
              })
            }
          />
        </div>
      </div>
    </BattleV2ErrorBoundary>
  );
};

export default BattleV2Adapter;
