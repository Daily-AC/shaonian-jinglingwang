import type { NpcKey, SpriteInstance } from './types.ts';

export type HomeWorkshopTab =
  | 'wheel'
  | 'iv'
  | 'nature'
  | 'charm'
  | 'breed'
  | 'daily'
  | 'badges';

export type ShopAndCostumeTab = 'costume' | 'shop' | 'stamp' | 'bag';

export type BattleCenterMode = 'tianji' | 'brawl' | 'illusion' | 'tower' | 'king';

export interface TianjiEnemySlot {
  speciesId: string;
  level: number;
  tier: '上等马' | '中等马' | '下等马';
  isShiny?: boolean;
}

export interface TianjiMatchState {
  seriesId: string;
  round: number; // 0, 1, 2 (3 = finished)
  playerWins: number;
  enemyWins: number;
  results: Array<'win' | 'lose' | null>;
  playerOrderUids: string[]; // length 3 (supports 'trial_0'..'trial_2' if party < 3)
  enemyOrder: TianjiEnemySlot[]; // length 3
}

export interface BattleCenterLaunchPayload {
  mode: BattleCenterMode;
  title: string;
  enemyTeam: SpriteInstance[];
  playerOverrideTeam?: SpriteInstance[];
  enemyTrainerName: string;
  enemyNpcKey: NpcKey;
  rewardPearls: number;
  rewardStamps: number;
  rewardExpMult?: number;
  rewardItems?: Array<{ itemId: string; count: number }>;
  hologramEnemy?: boolean;
  meta?: Record<string, unknown>;
}

export type StoryPlayerPhase =
  | 'intro'
  | 'dialogue'
  | 'battle'
  | 'post_battle'
  | 'reward'
  | 'preview_end';
