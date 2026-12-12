import React, { useEffect, useMemo, useState } from 'react';
import type { SpriteInstance } from '../data/types.ts';
import { ITEMS } from '../data/world.ts';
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

const STAGE_W = 1280;
const STAGE_H = 720;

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
  onFinish,
  onFallbackClassic,
}) => {
  const [stageScale, setStageScale] = useState(1);
  const [stageInsetX, setStageInsetX] = useState(0);
  const [stageInsetY, setStageInsetY] = useState(0);

  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth || STAGE_W;
      const vh = window.innerHeight || STAGE_H;
      const containScale = Math.min(vw / STAGE_W, vh / STAGE_H);
      const coverScale = Math.max(vw / STAGE_W, vh / STAGE_H);
      const aspect = vw / Math.max(1, vh);
      const useCover = aspect >= 1.32 && aspect <= 2.38;
      const nextScale = Math.max(0.25, useCover ? coverScale : containScale);
      setStageScale(nextScale);
      if (useCover) {
        setStageInsetX(Math.max(0, (STAGE_W - vw / nextScale) / 2));
        setStageInsetY(Math.max(0, (STAGE_H - vh / nextScale) / 2));
      } else {
        setStageInsetX(0);
        setStageInsetY(0);
      }
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, []);

  const canCatch = config.canCatch ?? config.mode === 'wild';
  const forbidItems = Boolean(config.forbidItemsAndRun || config.hideItems || hideItems);
  const forbidRun = Boolean(config.forbidItemsAndRun || config.canEscape === false);
  const isOverrideTeam = Boolean(config.playerOverrideTeam && config.playerOverrideTeam.length > 0);
  const sourcePlayerParty = isOverrideTeam ? config.playerOverrideTeam! : party;

  const preset = useMemo<V2BattlePreset>(
    () => ({
      id: `live_${config.mode}_${config.gymId ?? config.title}`,
      label: config.title,
      title: config.title,
      subtitle: config.introLine ?? '',
      mode: resolveV2Mode(config.mode),
      battleKind: config.mode,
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

  const safeFitScale = Math.min(
    (STAGE_W - 2 * stageInsetX) / STAGE_W,
    (STAGE_H - 2 * stageInsetY) / STAGE_H,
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
        className="v2-viewport"
        style={{ zIndex: 1200 }}
        data-v2-root="1"
        data-v2-battle-bridge="1"
      >
        <div
          className="v2-stage"
          style={
            {
              transform: `scale(${stageScale})`,
              '--v2-inset-x': `${stageInsetX.toFixed(1)}px`,
              '--v2-inset-y': `${stageInsetY.toFixed(1)}px`,
              '--v2-safe-fit': safeFitScale.toFixed(4),
            } as React.CSSProperties
          }
          aria-label={`新版战斗舞台：${config.title}`}
        >
          <BattleV2
            preset={preset}
            onComplete={handleComplete}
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
