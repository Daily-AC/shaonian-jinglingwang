import type React from 'react';
import type {
  CaptureReceipt,
  ElementType,
  GymRank,
  LegendRank,
  LevelUpGain,
  NpcKey,
  SkillCategory,
  SkillVfxType,
  SpriteInstance,
  Stats,
  StatStages,
  StatusEffect,
  TerrainType,
  WeatherType,
} from '../../data/types.ts';

export type BattleMode =
  | 'wild'
  | 'trainer'
  | 'gym'
  | 'boss'
  | 'legend'
  | 'tianji'
  | 'brawl'
  | 'illusion'
  | 'tower'
  | 'king';

export interface BattleConfig {
  mode: BattleMode;
  title: string;
  bgImage: string;
  terrain: TerrainType;
  weather: WeatherType;
  enemyTeam: SpriteInstance[];
  enemyTrainerName?: string;
  enemyNpcKey?: NpcKey;
  playerOverrideTeam?: SpriteInstance[];
  canCatch?: boolean;
  /** Opt in only for ordinary roaming encounters, never for bosses or scripted events. */
  allowGentleStrike?: boolean;
  canEscape?: boolean;
  forbidItemsAndRun?: boolean;
  hideItems?: boolean;
  isLegendChallenge?: boolean;
  rewardPearls?: number;
  rewardStamps?: number;
  rewardExpMult?: number;
  rewardItems?: { itemId: string; count: number }[];
  gymId?: string;
  introLine?: string;
  winLine?: string;
  hologramEnemy?: boolean;
  forcedTimerEnabled?: boolean;
}

export interface BattleResult {
  outcome: 'win' | 'lose' | 'caught' | 'escape';
  updatedParty: SpriteInstance[];
  caughtSprite?: SpriteInstance;
  caughtBallId?: string;
  consumedItems: Record<string, number>;
  earnedPearls: number;
  earnedStamps: number;
  earnedExp: number;
  earnedItems: { itemId: string; count: number }[];
  pendingEvolveUids: string[];
  turnsPlayed: number;
  turns?: number;
  playerDeaths?: number;
  gymRank?: GymRank;
  legendRank?: LegendRank;
  anyLeveledUp?: boolean;
}

export type BattlePhase = 'intro' | 'input' | 'busy' | 'force_switch' | 'result';
export type DockMode = 'skills' | 'log' | 'items' | 'party';

export interface BattleSnapshot {
  phase: BattlePhase;
  dockMode: DockMode;
  turnCount: number;
  weather: WeatherType;
  player: {
    uid: string;
    speciesId: string;
    name: string;
    level: number;
    hp: number;
    maxHp: number;
    hpRatio: number;
    injured: boolean;
    status: StatusEffect;
    stages: StatStages;
    isShiny: boolean;
  };
  enemy: {
    uid: string;
    speciesId: string;
    name: string;
    level: number;
    hp: number;
    maxHp: number;
    hpRatio: number;
    injured: boolean;
    status: StatusEffect;
    stages: StatStages;
    isShiny: boolean;
  };
  logText: string;
  timerSeconds: number;
  timerEnabled: boolean;
}

export interface BattleDebugHandle {
  forcePlayerLowHp: (ratio?: number) => void;
  forceEnemyLowHp?: (ratio?: number) => void;
  forceLowHp?: (side?: 'player' | 'enemy', ratio?: number) => void;
  triggerCapture?: (ballId?: string) => void;
  triggerVictory?: () => void;
  triggerDefeat?: () => void;
  skipIntro?: () => void;
  setDockMode?: (mode: DockMode) => void;
  getSnapshot: () => BattleSnapshot;
  getState?: () => BattleSnapshot;
}

export interface BattleStageProps {
  config: BattleConfig;
  party: SpriteInstance[];
  inventory: Record<string, number>;
  costumeBonus?: import('../../data/types.ts').CostumeBonus;
  /** Active Bill blessing offensive stage boost (0 when inactive, 1..3 when blessed today). */
  billBlessingStages?: number;
  timerEnabled?: boolean;
  onToggleTimer?: () => void;
  onFinish: (result: BattleResult) => void;
  /** Commit once before celebrating a first capture. */
  confirmCapture?: (result: BattleResult) => Promise<CaptureReceipt | undefined>;
  battleDebugRef?: React.MutableRefObject<BattleDebugHandle | null>;
  debugRef?: React.Ref<BattleDebugHandle>;
  tutorialMode?: 'xiaowu' | 'capture';
  onSkipTutorial?: () => void;
  screenShakeEnabled?: boolean;
  battleTimerEnabled?: boolean;
  heroCostumeId?: string;
  heroGender?: 'boy' | 'girl';
  playerName?: string;
  hideItems?: boolean;
  battleMode?: BattleMode;
  gymBadgeCount?: number;
  honorVipLevel?: number;
  caughtSpecies?: readonly string[];
  storage?: readonly SpriteInstance[];
}

export type BallVariant = 'normal' | 'great' | 'ultra' | 'master';
export type IntroStage = 'shutter' | 'vs' | 'throw' | 'done';
export type SpritePoseAnim =
  | 'none'
  | 'windup'
  | 'lunge'
  | 'cast'
  | 'hit'
  | 'faint'
  | 'enter'
  | 'stagger'
  | 'healBounce';
export type ShakeTier = 'none' | 'light' | 'heavy' | 'crit';
export type ResultStep = 'summary' | 'skills' | 'evolve';
export type BattleItemTab = 'ball' | 'heal' | 'status_pp';
export type CaptureSummaryView = 'spotlight' | 'exp';

export interface ShieldState {
  kind: 'guard' | 'holy' | 'focus' | 'charge';
  turns: number;
  reduceRatio: number;
}

export interface CameraState {
  dx: number;
  dy: number;
  scale: number;
  rot: number;
}

export type DamageTone =
  | 'normal'
  | 'strong'
  | 'weak'
  | 'immune'
  | 'crit'
  | 'heal'
  | 'buff'
  | 'debuff'
  | 'miss';

export interface ArcDamagePopup {
  id: number;
  side: 'player' | 'enemy';
  text: string;
  badgeText?: string;
  tone: DamageTone;
  startX: number;
  startY: number;
  vx: number;
  vy: number;
  gravity: number;
  createdAt: number;
  durationMs: number;
}

export interface VfxOverlayState {
  id: number;
  kind: SkillVfxType;
  elementType?: ElementType;
  mode: 'beam' | 'burst';
  color: string;
  accent: string;
  fromSide: 'player' | 'enemy';
  toSide: 'player' | 'enemy';
  power?: number;
  isCrit?: boolean;
}

export interface UltimateCutInState {
  id: number;
  side: 'player' | 'enemy';
  attackerName: string;
  speciesId: string;
  displaySpeciesId: string;
  isShiny: boolean;
  crownGrade?: 1 | 2 | 3 | 4 | 5;
  skillName: string;
  skillType: ElementType;
  isBoss: boolean;
  isCrit: boolean;
}

export interface CaptureVisual {
  stage: 'throw' | 'absorb' | 'drop1' | 'drop2' | 'rest' | 'wobble' | 'caught' | 'fail';
  variant: BallVariant;
  lidDeg: number;
  wobbleDeg: number;
  x: number;
  y: number;
  flash: boolean;
  shakeStep?: number;
}

export interface MergedGain {
  uid: string;
  speciesId: string;
  displaySpeciesId: string;
  name: string;
  isShiny: boolean;
  crownGrade: 1 | 2 | 3 | 4 | 5;
  expGained: number;
  gain: LevelUpGain | null;
}

export interface PendingSkillPrompt {
  uid: string;
  spriteName: string;
  newSkillId: string;
}

export interface PendingEvoPrompt {
  uid: string;
  fromSpeciesId: string;
  toSpeciesId: string;
  isShiny: boolean;
  stage: 'ready' | 'morphing' | 'done';
  beforeStats?: Stats;
  afterStats?: Stats;
}

export interface ResolvedVisual {
  src: string;
  hurtMode: 'custom' | 'fallback' | 'none';
  shinyFilter?: string;
}

export interface LastTakenRecord {
  player: { dmg: number; cat: SkillCategory | null };
  enemy: { dmg: number; cat: SkillCategory | null };
}

/** Native 1280x720 HD Battle Coordinates (framed for +27% heroic fighter scale) */
export const LEFT_DISC = { x: 318, y: 508 } as const;
export const RIGHT_DISC = { x: 962, y: 508 } as const;
export const LEFT_HIT = { x: 318, y: 342 } as const;
export const RIGHT_HIT = { x: 962, y: 342 } as const;
export const TURN_TIMER_MAX = 20;
export const LOW_HP_RATIO = 0.30;

export const TERRAIN_PALETTES: Record<
  TerrainType,
  {
    rimTop: string;
    rimBot: string;
    core: string;
    coreEdge: string;
    rock: string;
    tuft: string;
    glow: string;
    aura: string;
  }
> = {
  grass: {
    rimTop: '#8BE82E',
    rimBot: '#2D7D12',
    core: '#E4CD78',
    coreEdge: '#B99844',
    rock: '#9E8D68',
    tuft: '#3EA822',
    glow: 'rgba(130,232,46,0.34)',
    aura: '#8CE83A',
  },
  ice: {
    rimTop: '#96F2FF',
    rimBot: '#1E7EA6',
    core: '#E5FBFF',
    coreEdge: '#8FD9EC',
    rock: '#6CBEDB',
    tuft: '#BCEEFF',
    glow: 'rgba(120,238,255,0.4)',
    aura: '#7CEEFF',
  },
  sand: {
    rimTop: '#F5C453',
    rimBot: '#9B6218',
    core: '#FCE39C',
    coreEdge: '#CFA045',
    rock: '#8C6233',
    tuft: '#C99B3B',
    glow: 'rgba(245,196,83,0.34)',
    aura: '#FCD34D',
  },
  tech: {
    rimTop: '#4BE0FF',
    rimBot: '#1D466E',
    core: '#416585',
    coreEdge: '#233B52',
    rock: '#7AA6C8',
    tuft: '#6FF3FF',
    glow: 'rgba(75,224,255,0.4)',
    aura: '#4BE0FF',
  },
  arena: {
    rimTop: '#FFE06B',
    rimBot: '#8A5612',
    core: '#F3DFAC',
    coreEdge: '#BC9348',
    rock: '#9E7D4A',
    tuft: '#FFD147',
    glow: 'rgba(255,224,107,0.36)',
    aura: '#FFE06B',
  },
  lotus: {
    rimTop: '#56D99C',
    rimBot: '#166E56',
    core: '#92E8B8',
    coreEdge: '#3EA87D',
    rock: '#4B8A79',
    tuft: '#FF9EC8',
    glow: 'rgba(86,217,156,0.34)',
    aura: '#56D99C',
  },
  volcano: {
    rimTop: '#FF7C38',
    rimBot: '#611D0D',
    core: '#54352C',
    coreEdge: '#2D1A15',
    rock: '#784839',
    tuft: '#FFAA33',
    glow: 'rgba(255,110,42,0.4)',
    aura: '#FF7C38',
  },
  wood: {
    rimTop: '#E6A856',
    rimBot: '#6E3B10',
    core: '#F2C98A',
    coreEdge: '#BD833E',
    rock: '#8A5322',
    tuft: '#D99B4E',
    glow: 'rgba(230,168,86,0.32)',
    aura: '#F5B82E',
  },
};
