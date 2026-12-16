/**
 * Production V2 UI Live Adapter Core (`V2LiveModals.tsx`).
 *
 * Keeps only shared zero-weight save/adapter helpers, WebGL error boundary, and
 * `v2-base.css`. Individual V2 modal screens and host wrappers are code-split
 * into independent lazy chunks under `src/components/v2hosts/` and `src/v2/`
 * so opening one modal never pulls the other V2 screens.
 */

import React from 'react';
import type { SaveSlot } from '../data/types.ts';
import type {
  BattleCenterLaunchPayload as V1BattleCenterLaunchPayload,
  BattleCenterMode,
} from '../data/uiTypes.ts';
import { getSpriteAssetPath, getSpriteShinyFilter } from '../data/sprites.ts';
import { ITEMS } from '../data/world.ts';
import type { AuthoritativeActionBridge } from '../engine/api.ts';
import { ensureV3State } from '../engine/save.ts';
import type { RewardCelebrationPayload as V1RewardPayload } from '../engine/rewardParser.ts';
import type { BattleCenterLaunchPayload as V2BattleCenterLaunchPayload } from '../v2/arena/battleCenterPresets.ts';
import type {
  RewardCelebrationPayload as V2RewardPayload,
  RewardGrantItem,
} from '../v2/overworld/RewardCelebrationV2.tsx';
import type { V2SaveState } from '../v2/runtime/v2SaveKernel.ts';
import '../v2/v2-base.css';

export type { AuthoritativeActionBridge };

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

export interface FallbackBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

export class V2RenderErrorBoundary extends React.Component<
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

const BATTLE_CENTER_NPC_KEY: Record<
  V2BattleCenterLaunchPayload['modeId'],
  'rock' | 'mark' | 'jenny' | 'sean' | 'allen'
> = {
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
