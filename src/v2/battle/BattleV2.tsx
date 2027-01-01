/**
 * Clean-Room V2 1.2 Battle Core Stage (`battle_wild`, `battle_gym`, `battle_boss`,
 * `battle_items`, `battle_switch`, `pvp_battle`).
 *
 * Unified PVE & PVP presentation kernel powered by PixiJS v8 + GSAP + real `src/engine/core.ts`
 * combat math + 100% bespoke hand-painted layered PNG HUD art (zero pure-CSS boxes/cards/bars
 * and zero native browser `title` tooltips).
 */

import { battleBackdrop } from '../../data/scenery.ts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CaptureReceipt,
  ElementType,
  LevelUpGain,
  SkillDef,
  SpriteInstance,
  StatStages,
  StatusEffect,
  WeatherType,
} from '../../data/types.ts';
import { getSkill, STRUGGLE_SKILL, STRUGGLE_SKILL_ID } from '../../data/skills.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import {
  getTypeEffectiveness,
  isImmuneToStatus,
  STATUS_META,
  WEATHER_META,
} from '../../data/typeChart.ts';
import { ITEMS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import {
  BATTLE_SWITCH_STAGE_RESET_TIP,
  canChooseGentleStrike,
  cycleBattleSpeed,
  gentleRecoil,
  initialBattleSpeed,
  rememberBattleSpeed,
  startingPlayerStages,
  type BattleSpeed,
} from '../../engine/battleSetup.ts';
import {
  addExp,
  applyStatStage,
  calcBattleExpReward,
  calcCatchChance,
  calcDamage,
  calcEndOfTurnStatus,
  calcPearlReward,
  calcStats,
  calcWave2BattleExpShare,
  checkPreActionStatus,
  cloneSprite,
  getCapturePityThreshold,
  getDisplaySpeciesId,
  getEffectiveSpeed,
  getSkillRemainingPp,
  hasUsableSkillPp,
  isSpriteShiny,
  pickAiSkill,
  resolveExecutableSkill,
  resolveTurnOrderByTurn,
} from '../../engine/core.ts';
import { resolveDamageTier } from './battleJuice.ts';
import { battleJuiceAudio } from './battleJuiceAudio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useSkillLongPressTooltip } from '../../utils/useSkillLongPressTooltip.ts';
import { CrownStripV2 } from '../postbattle/CrownStripV2.tsx';
import {
  useV2ActionLock,
  useV2EscapeHatch,
  useV2FocusTrap,
} from '../runtime/interactionGuards.ts';
import {
  getV2QualityState,
  subscribeV2Quality,
  type V2QualityState,
} from '../runtime/qualityManager.ts';
import { mountBattleStage, type BattleStageController } from './battleStagePixi.ts';
import {
  captureHpFloor,
  createBattleFighter,
  resolveSafeV2HurtAssetPath,
  type V2BattleBagSlot,
  type V2BattleCompleteResult,
  type V2BattleFighter,
  type V2BattlePreset,
  type V2BattleTrayTab,
} from './battleTypes.ts';
import {
  BattleDefeatPlate,
  BattleVictoryPlate,
} from '../postbattle/BattleSettlementV2.tsx';
import {
  ActionPlateButton,
  getSunnyTile9SliceStyle,
  useSpritePortrait,
} from '../postbattle/OpticalSprite.tsx';
import {
  buildDefeatSummary,
  V2_MEGA_CANDIDATES,
  type V2DefeatSummary,
  type V2VictorySummary,
} from '../postbattle/postBattleTypes.ts';
import { CaptureChoice, useGentleStrike } from './CaptureChoice.tsx';
import './BattleV2.css';

export interface BattleV2Props {
  preset: V2BattlePreset;
  screenShakeEnabled?: boolean;
  onExit: () => void;
  onComplete?: (result: V2BattleCompleteResult) => void | false;
  /** Pooled training points belong to the caller's settlement rules. */
  evPoolReward?: number;
  confirmCapture?: (result: V2BattleCompleteResult) => Promise<CaptureReceipt | undefined>;
  onVictoryContinue?: () => void;
  onRetry?: () => void;
  onOpenEvAllocator?: () => void;
  onOpenMegaEvo?: (candidateId?: string) => void;
  onStageReady?: (info: { backend: string }) => void;
  onStageError?: (reason: string) => void;
}

const STAT_LABELS: ReadonlyArray<{ key: keyof StatStages; label: string }> = [
  { key: 'atk', label: '攻击' },
  { key: 'def', label: '防御' },
  { key: 'spatk', label: '特攻' },
  { key: 'spdef', label: '特防' },
  { key: 'spd', label: '速度' },
];

type PlateFamily = 'fire' | 'water' | 'grass' | 'gold' | 'arcane' | 'earth';

function resolvePlateFamily(el: ElementType): PlateFamily {
  switch (el) {
    case '火':
    case '斗':
    case '龙':
      return 'fire';
    case '水':
      return 'water';
    case '草':
    case '虫':
    case '毒':
      return 'grass';
    case '电':
    case '圣':
      return 'gold';
    case '冰':
    case '超':
    case '鬼':
    case '恶':
    case '飞':
      return 'arcane';
    default:
      return 'earth';
  }
}

function resolveStatusPlatePath(status: Exclude<StatusEffect, 'none'>): string {
  switch (status) {
    case 'burn':
      return './assets/v2/battle/status_burn.png';
    case 'freeze':
      return './assets/v2/battle/status_freeze.png';
    case 'poison':
    case 'leech':
    case 'bruise':
    case 'bind':
      return './assets/v2/battle/status_poison.png';
    case 'paralyze':
    case 'stun':
    case 'delay':
      return './assets/v2/battle/status_paralyze.png';
    default:
      return './assets/v2/battle/status_sleep.png';
  }
}

function resolveWeatherMedallionPath(weather: WeatherType): string | null {
  switch (weather) {
    case 'sunny':
    case 'sand':
      return './assets/v2/battle/weather_sunny.png';
    case 'snow':
    case 'rain':
    case 'moon':
      return './assets/v2/battle/weather_snow.png';
    default:
      return null;
  }
}

function resolveElementShortLabel(el: ElementType): string {
  if (el.length <= 1) return el;
  return el.slice(0, 1);
}

function guaranteedLessonThrow(preset: V2BattlePreset, target: SpriteInstance): boolean {
  return preset.tutorialMode === 'capture' && target.hp <= Math.ceil(calcStats(target).hp * 0.65);
}

function firstAvailableSkill(pet: SpriteInstance): string | undefined {
  return pet.skillIds.find((id) => getSkillRemainingPp(pet, id) > 0);
}

function getHpTier(hp: number, maxHp: number): 'high' | 'mid' | 'low' {
  const pct = maxHp > 0 ? hp / maxHp : 0;
  if (pct > 0.5) return 'high';
  if (pct > 0.25) return 'mid';
  return 'low';
}

function getBestPartyCounterTag(
  pet: SpriteInstance,
  enemyTypes: readonly ElementType[],
): 'strong' | 'weak' | null {
  let bestMult = 1;
  for (const sid of pet.skillIds) {
    const sk = getSkill(sid);
    if (sk.category === '变化') continue;
    const m = getTypeEffectiveness(sk.type, enemyTypes).mult;
    if (m > bestMult) bestMult = m;
  }
  if (bestMult > 1) return 'strong';
  const sp = getSpecies(pet.speciesId);
  let worstDef = 1;
  for (const et of enemyTypes) {
    const m = getTypeEffectiveness(et, sp.types).mult;
    if (m > worstDef) worstDef = m;
  }
  if (worstDef > 1) return 'weak';
  return null;
}

/** Sunlit 3-slice cream-gold micro capsule backing for weather & party Pokéball holsters. */
const BattleSunnyPill: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => (
  <span className={`v2-bat-sunny-pill${className ? ` ${className}` : ''}`}>
    <span className="v2-bat-sunny-pill-art" aria-hidden="true">
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-bat-sunny-pill-cap" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-bat-sunny-pill-mid" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-bat-sunny-pill-cap" />
    </span>
    <span className="v2-bat-sunny-pill-content">{children}</span>
  </span>
);

function BattlePortrait({ pet }: { pet: SpriteInstance }) {
  const displayId = getDisplaySpeciesId(pet);
  const shiny = isSpriteShiny(pet);
  const { path, filter, onError } = useSpritePortrait(getSpriteAssetPath(displayId, shiny), displayId, shiny);
  return (
    <img
      src={assetUrl(path)}
      alt={getSpecies(pet.speciesId).name}
      className="v2-bat-pet-portrait-img"
      style={{ filter }}
      onError={onError}
    />
  );
}

export const BattleV2: React.FC<BattleV2Props> = ({
  preset,
  screenShakeEnabled = true,
  onExit,
  onComplete,
  evPoolReward,
  confirmCapture,
  onVictoryContinue,
  onRetry,
  onOpenEvAllocator,
  onOpenMegaEvo,
  onStageReady,
  onStageError,
}) => {
  const onStageErrorRef = useRef(onStageError);
  onStageErrorRef.current = onStageError;
  const playerCostumeBonus = preset.isOverrideTeam ? undefined : preset.costumeBonus;
  const [openingStages] = useState(() =>
    startingPlayerStages(preset.billBlessingStages, preset.mode === 'pvp' || preset.isOverrideTeam),
  );
  const canCatchEnemy = preset.canCatch ?? preset.mode === 'wild';
  const makePlayerFighter = useCallback(
    (instance: SpriteInstance, status: StatusEffect = 'none'): V2BattleFighter => ({
      ...createBattleFighter(instance),
      stages: { ...openingStages },
      status,
    }),
    [openingStages],
  );
  const { armed, toggle: toggleGentle, take: takeGentle } = useGentleStrike();
  const shakeRef = useRef(screenShakeEnabled);
  shakeRef.current = screenShakeEnabled;
  const [speed, setSpeed] = useState<BattleSpeed>(initialBattleSpeed);
  const speedRef = useRef<BattleSpeed>(speed);
  const waitForAction = useCallback((ms: number) =>
    new Promise<void>((resolve) => window.setTimeout(resolve, ms / speedRef.current)), []);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<BattleStageController | null>(null);
  const playerWingRef = useRef<HTMLDivElement | null>(null);
  const enemyWingRef = useRef<HTMLDivElement | null>(null);
  const wingShakeTimerRef = useRef<{ player: number | null; enemy: number | null }>({
    player: null,
    enemy: null,
  });

  const triggerWingHitShake = useCallback((side: 'player' | 'enemy', heavy: boolean) => {
    const el = side === 'player' ? playerWingRef.current : enemyWingRef.current;
    if (!el) return;
    const prevTimer = wingShakeTimerRef.current[side];
    if (prevTimer !== null) {
      window.clearTimeout(prevTimer);
      wingShakeTimerRef.current[side] = null;
    }
    el.classList.remove('v2-bat-wing-frame--hit', 'v2-bat-wing-frame--hit-heavy');
    void el.offsetWidth;
    const cls = heavy ? 'v2-bat-wing-frame--hit-heavy' : 'v2-bat-wing-frame--hit';
    el.classList.add(cls);
    wingShakeTimerRef.current[side] = window.setTimeout(() => {
      el.classList.remove('v2-bat-wing-frame--hit', 'v2-bat-wing-frame--hit-heavy');
      wingShakeTimerRef.current[side] = null;
    }, heavy ? 380 : 280);
  }, []);

  useEffect(() => {
    const timers = wingShakeTimerRef.current;
    return () => {
      if (timers.player !== null) window.clearTimeout(timers.player);
      if (timers.enemy !== null) window.clearTimeout(timers.enemy);
    };
  }, []);

  const [quality, setQuality] = useState<V2QualityState>(() => getV2QualityState());
  const [stageStatus, setStageStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadProgress, setLoadProgress] = useState<{ percent: number; label: string }>({
    percent: 10,
    label: '正在准备战斗舞台…',
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  // Real combat party & fighter states
  const [playerParty, setPlayerParty] = useState<SpriteInstance[]>(() => preset.buildPlayerParty());
  const [enemyParty, setEnemyParty] = useState<SpriteInstance[]>(() => preset.buildEnemyParty());
  const initialLeadIdx = useMemo(() => {
    const alive = playerParty.findIndex((p) => p.hp > 0);
    return alive >= 0 ? alive : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [playerIdx, setPlayerIdx] = useState(initialLeadIdx);
  const [enemyIdx, setEnemyIdx] = useState(0);

  const [playerFighter, setPlayerFighter] = useState<V2BattleFighter>(() =>
    makePlayerFighter(playerParty[initialLeadIdx] ?? playerParty[0]!),
  );
  const [enemyFighter, setEnemyFighter] = useState<V2BattleFighter>(() =>
    createBattleFighter(enemyParty[0]!),
  );

  const playerStatusesRef = useRef<Map<string, StatusEffect>>(new Map());
  const consumedItemsRef = useRef<Record<string, number>>({});
  const playerDeathsRef = useRef<number>(0);
  const caughtBallIdRef = useRef<string | undefined>(undefined);
  const captureMissesRef = useRef<number>(0);
  const [captureMisses, setCaptureMisses] = useState(0);
  const settlementRef = useRef<{
    outcome: 'win' | 'caught';
    preExpHeroPet: SpriteInstance;
    updatedParty: SpriteInstance[];
    earnedExp: number;
    earnedPearls: number;
    earnedStamps: number;
    earnedItems: { itemId: string; count: number }[];
    pendingEvolveUids: string[];
    anyLeveledUp: boolean;
    leadLevelUp: LevelUpGain | null;
    heroPet: SpriteInstance;
  } | null>(null);
  const emittedCompleteRef = useRef(false);
  const captureReceipt = useRef<CaptureReceipt | null>(null);
  const stageFailed = useRef(false);
  const [waitingForSave, setWaitingForSave] = useState(false);

  const [bag, setBag] = useState<V2BattleBagSlot[]>(() => preset.initialBag.map((b) => ({ ...b })));
  const [turn, setTurn] = useState(1);
  const [mustSwitch, setMustSwitch] = useState(false);
  const [trayTab, setTrayTab] = useState<V2BattleTrayTab>('fight');
  const [hoveredBagId, setHoveredBagId] = useState<string | null>(null);
  const [hoveredWeather, setHoveredWeather] = useState(false);
  const [narration, setNarration] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [capturedBallPath, setCapturedBallPath] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<'none' | 'victory' | 'defeat' | 'fled' | 'captured'>('none');
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const turnTimerSec = preset.tutorialMode ? null : preset.turnTimerSec;
  const [secondsLeft, setSecondsLeft] = useState<number | null>(turnTimerSec);
  const skipCaptureRef = useRef<(() => void) | null>(null);

  const { busy, runLocked } = useV2ActionLock();
  const animating = busy || waitingForSave;

  // Mutable refs for sequential async turn resolution without stale closures
  const playerPartyRef = useRef(playerParty);
  playerPartyRef.current = playerParty;
  const enemyPartyRef = useRef(enemyParty);
  enemyPartyRef.current = enemyParty;
  const playerIdxRef = useRef(playerIdx);
  playerIdxRef.current = playerIdx;
  const enemyIdxRef = useRef(enemyIdx);
  enemyIdxRef.current = enemyIdx;
  const playerFighterRef = useRef(playerFighter);
  playerFighterRef.current = playerFighter;
  const enemyFighterRef = useRef(enemyFighter);
  enemyFighterRef.current = enemyFighter;
  const turnRef = useRef(turn);
  turnRef.current = turn;

  useEffect(() => subscribeV2Quality(setQuality), []);

  useEffect(() => {
    stageRef.current?.applyQuality(quality);
  }, [quality]);

  // Mount PixiJS v8 battlefield stage (with 9s boot watchdog & guaranteed error propagation)
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    let bootSettled = false;
    let errorReported = false;
    setStageStatus('loading');
    setLoadProgress({ percent: 10, label: '正在准备战斗舞台…' });
    setErrorMsg(null);

    stageFailed.current = false;
    const reportStageError = (reason: string) => {
      if (cancelled || errorReported) return;
      errorReported = true;
      stageFailed.current = true;
      bootSettled = true;
      window.clearTimeout(bootWatchdog);
      setStageStatus('error');
      setErrorMsg(reason);
      onStageErrorRef.current?.(reason);
    };

    const bootWatchdog = window.setTimeout(() => {
      if (!cancelled && !bootSettled) {
        reportStageError('战斗画布加载超时，请重试。');
      }
    }, 9000);

    const boot = async () => {
      try {
        const ctrl = await mountBattleStage({
          hostEl: host,
          getPlaybackSpeed: () => speedRef.current,
          getScreenShake: () => shakeRef.current,
          bgImage: battleBackdrop(preset.bgImage),
          terrain: preset.terrain,
          weather: preset.weather,
          player: playerFighterRef.current.instance,
          enemy: enemyFighterRef.current.instance,
          playerCostumeBonus,
          hologramEnemy: preset.hologramEnemy,
          onProgress: (percent, label) => {
            if (cancelled || errorReported) return;
            setLoadProgress({ percent, label });
          },
          onReady: (info) => {
            if (cancelled || errorReported) return;
            bootSettled = true;
            setLoadProgress({ percent: 100, label: '战斗开始！' });
            window.clearTimeout(bootWatchdog);
            setStageStatus('ready');
            onStageReady?.(info);
          },
          onError: (reason) => {
            reportStageError(reason);
          },
          onImpactHudShake: (side, heavy) => {
            if (cancelled) return;
            triggerWingHitShake(side, heavy);
          },
        });
        if (cancelled) {
          ctrl.destroy();
          return;
        }
        stageRef.current = ctrl;
        ctrl.applyQuality(getV2QualityState());
        if (!errorReported) {
          audio.playSfx('turnBanner');
          ctrl.playTurnBanner('轮到你啦！');
        }
      } catch (err) {
        const msg = err instanceof Error && err.message ? err.message : '战斗画布初始化异常，请重试。';
        reportStageError(msg);
      }
    };

    void boot();

    return () => {
      cancelled = true;
      window.clearTimeout(bootWatchdog);
      stageRef.current?.destroy();
      stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset.id, retrySeq]);

  // Switch cleanly into the high-energy original battle/boss BGM for every V2 encounter
  useEffect(() => {
    try {
      audio.playBgm(preset.mode === 'boss' ? 'boss' : 'battle', 0.3);
    } catch {
      // Ignore autoplay lock before first gesture
    }
  }, [preset.mode, retrySeq]);

  // Victory / capture fanfare once per resolved battle
  useEffect(() => {
    if (outcome !== 'victory' && outcome !== 'captured') return;
    try {
      audio.playSfx('victoryFanfare');
    } catch {
      // Ignore audio errors
    }
  }, [outcome]);

  const blocked = stageStatus !== 'ready' || animating || confirmExitOpen || outcome !== 'none';
  const controlsLocked = blocked || mustSwitch;
  const skillTip = useSkillLongPressTooltip<string>({
    onHoverEnter: () => {
      audio.playSfx('hover');
    },
    onLongPressOpen: () => {
      audio.playSfx('hover');
    },
    resetDeps: [turn, playerIdx, enemyIdx, trayTab, animating, narration !== null, outcome, mustSwitch, confirmExitOpen],
  });
  const dismissSkillTip = skillTip.dismiss;
  const nextTurn = useCallback((nextTab: V2BattleTrayTab = 'fight') => {
    takeGentle();
    setTurn((t) => t + 1);
    setSecondsLeft(turnTimerSec);
    setNarration(null);
    setTrayTab(nextTab);
  }, [takeGentle, turnTimerSec]);

  // Helper to commit HP changes symmetrically into both active fighter state & party roster
  const updateFighterHp = useCallback(
    (side: 'player' | 'enemy', nextHp: number) => {
      if (side === 'player') {
        const idx = playerIdxRef.current;
        const cur = playerFighterRef.current;
        const maxHp = calcStats(cur.instance, playerCostumeBonus).hp;
        const clamped = Math.max(0, Math.min(maxHp, nextHp));
        const updatedInst: SpriteInstance = { ...cur.instance, hp: clamped };
        const updatedFighter: V2BattleFighter = { ...cur, instance: updatedInst };
        playerFighterRef.current = updatedFighter;
        setPlayerFighter(updatedFighter);
        setPlayerParty((list) => {
          const next = list.map((p, i) => (i === idx ? updatedInst : p));
          playerPartyRef.current = next;
          return next;
        });
        void stageRef.current?.syncFighter('player', updatedInst, false);
      } else {
        const idx = enemyIdxRef.current;
        const cur = enemyFighterRef.current;
        const maxHp = calcStats(cur.instance).hp;
        const clamped = Math.max(0, Math.min(maxHp, nextHp));
        const updatedInst: SpriteInstance = { ...cur.instance, hp: clamped };
        const updatedFighter: V2BattleFighter = { ...cur, instance: updatedInst };
        enemyFighterRef.current = updatedFighter;
        setEnemyFighter(updatedFighter);
        setEnemyParty((list) => {
          const next = list.map((p, i) => (i === idx ? updatedInst : p));
          enemyPartyRef.current = next;
          return next;
        });
        void stageRef.current?.syncFighter('enemy', updatedInst, false);
      }
    },
    [playerCostumeBonus],
  );

  const minimumHp = useCallback(() => captureHpFloor(preset, consumedItemsRef.current), [preset]);

  const executeSingleAction = useCallback(
    async (attackerSide: 'player' | 'enemy', skill: SkillDef, gentle = false): Promise<void> => {
      const defenderSide: 'player' | 'enemy' = attackerSide === 'player' ? 'enemy' : 'player';
      let atk = attackerSide === 'player' ? playerFighterRef.current : enemyFighterRef.current;
      const def = defenderSide === 'player' ? playerFighterRef.current : enemyFighterRef.current;
      if (atk.instance.hp <= 0 || def.instance.hp <= 0) return;

      const actorFloor = gentle && attackerSide === 'enemy' ? 1 : minimumHp();
      const atkSp = getSpecies(atk.instance.speciesId);
      const defSp = getSpecies(def.instance.speciesId);
      const atkCostume = attackerSide === 'player' ? playerCostumeBonus : undefined;
      const defCostume = defenderSide === 'player' ? playerCostumeBonus : undefined;
      const atkMaxHp = calcStats(atk.instance, atkCostume).hp;

      const preCheck = checkPreActionStatus(atk.status, atkMaxHp);
      if (preCheck.clearedStatus) {
        atk = { ...atk, status: 'none' };
        if (attackerSide === 'player') {
          playerStatusesRef.current.set(atk.instance.uid, 'none');
          playerFighterRef.current = atk;
          setPlayerFighter(atk);
        } else {
          enemyFighterRef.current = atk;
          setEnemyFighter(atk);
        }
      }
      if (!preCheck.canAct) {
        setNarration(preCheck.message || `【${atkSp.name}】因异常状态无法行动！`);
        if (preCheck.selfDamage > 0) {
          updateFighterHp(attackerSide, Math.max(actorFloor, atk.instance.hp - preCheck.selfDamage));
        }
        await waitForAction(520);
        return;
      }

      if (skill.id !== STRUGGLE_SKILL_ID) {
        const curPp = getSkillRemainingPp(atk.instance, skill.id);
        const nextPpInst: SpriteInstance = {
          ...atk.instance,
          skillPps: { ...atk.instance.skillPps, [skill.id]: Math.max(0, curPp - 1) },
        };
        if (attackerSide === 'player') {
          const nextF: V2BattleFighter = { ...atk, instance: nextPpInst };
          playerFighterRef.current = nextF;
          setPlayerFighter(nextF);
          setPlayerParty((list) => {
            const next = list.map((p, i) => (i === playerIdxRef.current ? nextPpInst : p));
            playerPartyRef.current = next;
            return next;
          });
        } else {
          const nextF: V2BattleFighter = { ...atk, instance: nextPpInst };
          enemyFighterRef.current = nextF;
          setEnemyFighter(nextF);
          setEnemyParty((list) => {
            const next = list.map((p, i) => (i === enemyIdxRef.current ? nextPpInst : p));
            enemyPartyRef.current = next;
            return next;
          });
        }
      }

      const floor = gentle && defenderSide === 'enemy' ? 1 : minimumHp();
      const dmgRes = calcDamage(
        atk.instance,
        def.instance,
        skill,
        preset.weather,
        atk.stages,
        def.stages,
        {
          protectLastHp: floor === 1,
          attackerStatus: atk.status,
          defenderStatus: def.status,
          defenderShieldReduce: def.shieldReduce,
          lastTakenDamage: atk.lastTakenDamage,
          lastTakenCategory: atk.lastTakenCategory,
          attackerCostume: atkCostume,
          defenderCostume: defCostume,
        },
      );

      let healAmt = dmgRes.drainHeal;
      if (skill.healRatio && skill.healRatio > 0) {
        healAmt = Math.max(healAmt, Math.round(atkMaxHp * skill.healRatio));
      }

      const statParts: string[] = [];
      const nextAtkStages: StatStages = { ...atk.stages };
      const nextDefStages: StatStages = { ...def.stages };
      if (skill.statChanges && skill.statChanges.length > 0) {
        for (const change of skill.statChanges) {
          const chance = change.chance ?? 1;
          if (Math.random() > chance) continue;
          const targetStages = change.target === 'self' ? nextAtkStages : nextDefStages;
          const actual = applyStatStage(targetStages, change.stat, change.stages);
          if (actual !== 0) {
            const lbl = STAT_LABELS.find((s) => s.key === change.stat)?.label ?? change.stat;
            statParts.push(`${lbl} ${actual > 0 ? `+${actual}` : actual}`);
          }
        }
      }
      const statSummary = statParts.join(' · ');

      let appliedStatus: Exclude<StatusEffect, 'none'> | null = null;
      if (
        skill.status &&
        skill.status.target !== 'self' &&
        def.status === 'none' &&
        !isImmuneToStatus(defSp.types, skill.status.effect) &&
        Math.random() < skill.status.chance
      ) {
        appliedStatus = skill.status.effect;
      }

      const damage = floor ? Math.min(dmgRes.damage, def.instance.hp - floor) : dmgRes.damage;
      const targetHpAfter = Math.max(0, def.instance.hp - damage);
      const recoil = gentle && attackerSide === 'player'
        ? gentleRecoil(dmgRes.recoilDamage, skill.recoil, damage)
        : dmgRes.recoilDamage;
      const attackerHpAfter = Math.max(
        actorFloor,
        Math.min(atkMaxHp, atk.instance.hp + healAmt - recoil),
      );
      const actualRecoil = Math.max(0, atk.instance.hp - attackerHpAfter);
      const recoilNote = recoil > 0 && actualRecoil > 0 ? `，承受了 ${actualRecoil} 点反冲伤害！` : '';
      const headline =
        dmgRes.damage > damage && defenderSide === 'enemy'
          ? '留住了 1 点体力！快从道具里选一颗精灵球吧！'
          : damage > 0
          ? `【${atkSp.name}】使用了【${skill.name}】${dmgRes.isCrit ? ' · 暴击！' : ''}${dmgRes.effectivenessLabel ? ` ${dmgRes.effectivenessLabel}` : ''}${recoilNote}`
          : healAmt > 0
            ? `【${atkSp.name}】使用了【${skill.name}】，恢复了 ${healAmt} 点体力！`
            : `【${atkSp.name}】使用了【${skill.name}】${statSummary ? `（${statSummary}）` : ''}！`;
      setNarration(headline);

      audio.playSfx('attack');

      const defMaxHp = calcStats(def.instance, defCostume).hp;
      const defShiny = isSpriteShiny(def.instance);
      const defHurtPath = resolveSafeV2HurtAssetPath(getDisplaySpeciesId(def.instance), defShiny);

      const applyImpact = () => {
        const juicePan = defenderSide === 'enemy' ? 0.28 : -0.28;
        if (dmgRes.damage > 0) {
          const isUltimate = skill.power >= 120;
          const tier = resolveDamageTier({
            tag: dmgRes.tag,
            isCrit: dmgRes.isCrit,
            isUltimate,
            multiplier: dmgRes.effectiveness,
          });
          if (dmgRes.isCrit) {
            audio.playSfx('hitstopBoom');
            audio.playSfx('crit');
          } else if (dmgRes.tag === 'strong') {
            audio.playSfx('superEffective');
          } else if (dmgRes.tag === 'immune') {
            audio.playSfx('immune');
          } else {
            audio.playSfx('hit');
          }
          if (skill.id !== 'suiyan_shenpao' || quality.reducedMotionActive) {
            battleJuiceAudio.play(isUltimate ? 'ultimateRelease' : 'hit', {
              tier: tier.id,
              element: skill.type,
              skillId: skill.id,
              pan: juicePan,
            });
          }
          updateFighterHp(defenderSide, targetHpAfter);
        } else if (healAmt > 0) {
          audio.playSfx('heal');
        } else {
          audio.playSfx('buff');
        }

        if (attackerHpAfter !== atk.instance.hp) {
          updateFighterHp(attackerSide, attackerHpAfter);
        }

        const nextAtkFighter: V2BattleFighter = {
          ...(attackerSide === 'player' ? playerFighterRef.current : enemyFighterRef.current),
          stages: nextAtkStages,
          status: skill.cleanseSelf ? 'none' : atk.status,
          shieldReduce: skill.shield ? skill.shield.reduceRatio : 0,
        };
        const nextDefFighter: V2BattleFighter = {
          ...(defenderSide === 'player' ? playerFighterRef.current : enemyFighterRef.current),
          stages: nextDefStages,
          status: appliedStatus ?? def.status,
          lastTakenDamage: damage > 0 ? damage : def.lastTakenDamage,
          lastTakenCategory: damage > 0 ? skill.category : def.lastTakenCategory,
        };

        if (attackerSide === 'player') {
          playerStatusesRef.current.set(nextAtkFighter.instance.uid, nextAtkFighter.status);
          playerFighterRef.current = nextAtkFighter;
          enemyFighterRef.current = nextDefFighter;
          setPlayerFighter(nextAtkFighter);
          setEnemyFighter(nextDefFighter);
        } else {
          playerStatusesRef.current.set(nextDefFighter.instance.uid, nextDefFighter.status);
          enemyFighterRef.current = nextAtkFighter;
          playerFighterRef.current = nextDefFighter;
          setEnemyFighter(nextAtkFighter);
          setPlayerFighter(nextDefFighter);
        }
      };

      if (stageRef.current) {
        await stageRef.current.playAttack(
          {
            attackerSide,
            defenderSide,
            attackerIsShiny: isSpriteShiny(atk.instance),
            defenderMaxHp: defMaxHp,
            gentle: gentle && defenderSide === 'enemy',
            defenderHurtAssetPath: defHurtPath,
            skill,
            damage,
            healAmount: healAmt,
            isCrit: dmgRes.isCrit,
            effectivenessTag: dmgRes.tag,
            effectivenessLabel: dmgRes.effectivenessLabel,
            statDeltaSummary: statSummary || undefined,
            statusApplied: appliedStatus,
          },
          applyImpact,
        );
      } else {
        applyImpact();
      }
    },
    [minimumHp, playerCostumeBonus, preset.weather, updateFighterHp, waitForAction],
  );

  // Check both fighters after every action. Recoil, confusion and a final
  // status tick can also leave the acting fighter at zero HP.
  const resolveKnockouts = useCallback(async (): Promise<'none' | 'replaced' | 'stop'> => {
    const playerDown = playerFighterRef.current.instance.hp <= 0;
    const enemyDown = enemyFighterRef.current.instance.hp <= 0;
    if (!playerDown && !enemyDown) return 'none';

    if (playerDown) {
      playerDeathsRef.current += 1;
      playerStatusesRef.current.delete(playerFighterRef.current.instance.uid);
    }
    await Promise.all([
      playerDown && stageRef.current?.playFaint('player'),
      enemyDown && stageRef.current?.playFaint('enemy'),
    ]);
    if (!stageRef.current || stageFailed.current) return 'stop';

    const enemyNext = enemyPartyRef.current.findIndex((p, i) => i !== enemyIdxRef.current && p.hp > 0);
    if (enemyDown && enemyNext < 0) {
      setNarration('对方精灵全部失去战斗能力，战斗胜利！');
      setOutcome('victory');
      return 'stop';
    }
    if (playerDown && !playerPartyRef.current.some((p, i) => i !== playerIdxRef.current && p.hp > 0)) {
      setNarration('随身精灵全部精疲力竭，请调整阵容再战！');
      setOutcome('defeat');
      return 'stop';
    }
    if (enemyDown) {
      const pet = enemyPartyRef.current[enemyNext]!;
      captureMissesRef.current = 0;
      setCaptureMisses(0);
      setEnemyIdx(enemyNext);
      enemyIdxRef.current = enemyNext;
      const fighter = createBattleFighter(pet);
      enemyFighterRef.current = fighter;
      setEnemyFighter(fighter);
      setNarration(`对手派出了【${getSpecies(pet.speciesId).name}】！`);
      await stageRef.current?.syncFighter('enemy', pet, true);
    }
    if (playerDown) {
      setNarration(null);
      dismissSkillTip();
      setHoveredBagId(null);
      setTrayTab('party');
      setMustSwitch(true);
      return 'stop';
    }
    return 'replaced';
  }, [dismissSkillTip]);

  const applyEndOfTurnTick = useCallback(async (gentle = false): Promise<boolean> => {
    for (const side of ['player', 'enemy'] as const) {
      const f = side === 'player' ? playerFighterRef.current : enemyFighterRef.current;
      if (f.instance.hp <= 0 || f.status === 'none') continue;
      const maxHp = calcStats(f.instance, side === 'player' ? playerCostumeBonus : undefined).hp;
      const tick = calcEndOfTurnStatus(maxHp, f.status);
      if (tick.damage > 0) {
        const sp = getSpecies(f.instance.speciesId);
        const floor = gentle && side === 'enemy' ? 1 : minimumHp();
        const nextHp = Math.max(floor, f.instance.hp - tick.damage);
        if (nextHp === f.instance.hp) continue;
        setNarration(`【${sp.name}】${tick.label}，损失 ${f.instance.hp - nextHp} 点体力！`);
        updateFighterHp(side, nextHp);
        if (tick.healOpponent > 0) {
          const oppSide = side === 'player' ? 'enemy' : 'player';
          const opp = oppSide === 'player' ? playerFighterRef.current : enemyFighterRef.current;
          if (opp.instance.hp > 0) {
            const heal = gentle ? Math.min(f.instance.hp - nextHp, tick.healOpponent) : tick.healOpponent;
            updateFighterHp(oppSide, opp.instance.hp + heal);
          }
        }
        await waitForAction(420);
        if (nextHp <= 0 && (await resolveKnockouts()) === 'stop') return true;
      }
    }
    return false;
  }, [minimumHp, playerCostumeBonus, resolveKnockouts, updateFighterHp, waitForAction]);

  const handleUseSkill = useCallback(
    (skillId: string) => {
      if (controlsLocked || !stageRef.current) return;
      battleJuiceAudio.unlockFromGesture();
      void runLocked(async () => {
        const pet = playerFighterRef.current.instance;
        const pSkill = resolveExecutableSkill(pet, skillId);
        if (!pSkill) {
          audio.playSfx('errorBuzz');
          return;
        }
        const gentle = takeGentle();
        dismissSkillTip();
        setHoveredBagId(null);
        setTrayTab('fight');

        const eSkillId = pickAiSkill(
          enemyFighterRef.current.instance,
          playerFighterRef.current.instance,
          preset.weather,
          {
            enemyStatus: enemyFighterRef.current.status,
            playerStatus: playerFighterRef.current.status,
            enemyStages: enemyFighterRef.current.stages,
            playerStages: playerFighterRef.current.stages,
          },
        );
        const eSkill = getSkill(eSkillId);

        const pSpd = getEffectiveSpeed(
          playerFighterRef.current.instance,
          playerFighterRef.current.stages,
          playerFighterRef.current.status,
          playerCostumeBonus,
        );
        const eSpd = getEffectiveSpeed(
          enemyFighterRef.current.instance,
          enemyFighterRef.current.stages,
          enemyFighterRef.current.status,
        );
        const turnOrder = resolveTurnOrderByTurn(
          pSpd,
          pSkill.priority ?? 0,
          eSpd,
          eSkill.priority ?? 0,
          turnRef.current,
        );

        const order: Array<{ side: 'player' | 'enemy'; skill: SkillDef }> =
          turnOrder.first === 'A'
            ? [
                { side: 'player', skill: pSkill },
                { side: 'enemy', skill: eSkill },
              ]
            : [
                { side: 'enemy', skill: eSkill },
                { side: 'player', skill: pSkill },
              ];

        for (const step of order) {
          await executeSingleAction(step.side, step.skill, gentle);
          const result = await resolveKnockouts();
          if (result === 'stop') return;
          if (result === 'replaced') break;
        }
        if (!(await applyEndOfTurnTick(gentle))) nextTurn();
      });
    },
    [applyEndOfTurnTick, controlsLocked, dismissSkillTip, executeSingleAction, nextTurn, preset.weather, resolveKnockouts, runLocked, takeGentle],
  );

  // Wall-clock seconds are independent of the animation speed. Pause while
  // choosing a replacement. Never schedule a move from a state updater.
  useEffect(() => {
    if (controlsLocked || secondsLeft === null) return;
    const timer = window.setTimeout(() => {
      if (secondsLeft > 0) {
        setSecondsLeft(secondsLeft - 1);
        return;
      }
      const pet = playerFighterRef.current.instance;
      const fallback = firstAvailableSkill(pet) ?? STRUGGLE_SKILL_ID;
      handleUseSkill(fallback);
    }, secondsLeft > 0 ? 1000 : 0);
    return () => window.clearTimeout(timer);
  }, [controlsLocked, secondsLeft, handleUseSkill]);

  const finishEnemyReply = useCallback(async (nextTab: V2BattleTrayTab = 'fight') => {
    const enemy = enemyFighterRef.current;
    const player = playerFighterRef.current;
    const move = pickAiSkill(enemy.instance, player.instance, preset.weather, {
      enemyStatus: enemy.status,
      playerStatus: player.status,
      enemyStages: enemy.stages,
      playerStages: player.stages,
    });
    await executeSingleAction('enemy', getSkill(move));
    if ((await resolveKnockouts()) === 'stop') return;
    if (!(await applyEndOfTurnTick())) nextTurn(nextTab);
  }, [applyEndOfTurnTick, executeSingleAction, nextTurn, preset.weather, resolveKnockouts]);

  const handleSwitchPet = useCallback(
    (targetIdx: number) => {
      if (blocked || !stageRef.current || targetIdx === playerIdxRef.current) return;
      battleJuiceAudio.unlockFromGesture();
      const candidate = playerPartyRef.current[targetIdx];
      if (!candidate || candidate.hp <= 0) return;

      void runLocked(async () => {
        audio.playSfx('click');
        setTrayTab('fight');
        if (!mustSwitch) {
          const outgoing = playerFighterRef.current;
          playerStatusesRef.current.set(outgoing.instance.uid, outgoing.status);
        }
        setPlayerIdx(targetIdx);
        playerIdxRef.current = targetIdx;
        const nextF = makePlayerFighter(candidate, playerStatusesRef.current.get(candidate.uid));
        playerFighterRef.current = nextF;
        setPlayerFighter(nextF);
        setNarration(`去吧，【${getSpecies(candidate.speciesId).name}】！`);
        await stageRef.current?.syncFighter('player', candidate, true);
        if (mustSwitch) {
          // The opponent has already had a turn. Replacing a fainted pet is free.
          setMustSwitch(false);
          nextTurn();
        } else {
          await finishEnemyReply();
        }
      });
    },
    [blocked, finishEnemyReply, makePlayerFighter, mustSwitch, nextTurn, runLocked],
  );

  // Compute victory/capture EXP, level-ups, and reward payload ONCE when battle resolves
  const ensureVictorySettlement = useCallback((isCaught = outcome === 'captured') => {
    if (settlementRef.current) return settlementRef.current;
    const baseExp = enemyPartyRef.current.reduce(
      (sum, ep) => sum + calcBattleExpReward(ep, preset.mode === 'gym', preset.mode === 'boss'),
      0,
    );
    const earnedExp = Math.max(1, Math.round(baseExp * (preset.rewardExpMult ?? 1)));
    const earnedPearls =
      preset.rewardPearls !== undefined
        ? preset.rewardPearls
        : calcPearlReward(enemyFighterRef.current.instance.level, preset.mode === 'boss');
    const earnedStamps = preset.rewardStamps ?? 0;
    const earnedItems = preset.rewardItems ? preset.rewardItems.map((it) => ({ ...it })) : [];

    const updatedParty = playerPartyRef.current.map(cloneSprite);
    const preExpLead = updatedParty[playerIdxRef.current] ?? updatedParty[0] ?? playerFighterRef.current.instance;
    const preExpHeroPet: SpriteInstance = cloneSprite(preExpLead);

    const pendingEvolveUids: string[] = [];
    let anyLeveledUp = false;
    let leadLevelUp: LevelUpGain | null = null;

    if (!preset.isOverrideTeam) {
      const highestPartyLv = updatedParty.reduce((maxLv, p) => Math.max(maxLv, p.level), 1);
      for (let i = 0; i < updatedParty.length; i += 1) {
        const pet = updatedParty[i]!;
        if (pet.hp <= 0) continue;
        const share = calcWave2BattleExpShare(
          earnedExp,
          pet.level,
          highestPartyLv,
          i === playerIdxRef.current,
        );
        const gain = addExp(pet, share, playerCostumeBonus);
        if (gain) {
          anyLeveledUp = true;
          if (i === playerIdxRef.current) {
            leadLevelUp = gain;
          }
          const petSp = getSpecies(pet.speciesId);
          if (petSp.evolvesTo && petSp.evolveLevel && pet.level >= petSp.evolveLevel) {
            pendingEvolveUids.push(pet.uid);
          }
        }
      }
    }

    const computed = {
      outcome: (isCaught ? 'caught' : 'win') as 'win' | 'caught',
      preExpHeroPet,
      updatedParty,
      earnedExp,
      earnedPearls,
      earnedStamps,
      earnedItems,
      pendingEvolveUids,
      anyLeveledUp,
      leadLevelUp,
      heroPet: updatedParty[playerIdxRef.current] ?? updatedParty[0] ?? playerFighterRef.current.instance,
    };
    settlementRef.current = computed;
    return computed;
  }, [outcome, playerCostumeBonus, preset]);

  const victoryResult = useCallback(
    (finalOutcome: 'win' | 'caught'): V2BattleCompleteResult => {
      const turnsPlayed = turnRef.current;
      const playerDeaths = playerDeathsRef.current;
      const consumedItems = { ...consumedItemsRef.current };
      const kind = preset.battleKind ?? preset.mode;

      const s = ensureVictorySettlement(finalOutcome === 'caught');
      const gymRank =
        kind === 'gym'
          ? turnsPlayed <= 5 && playerDeaths === 0
            ? ('3A' as const)
            : turnsPlayed <= 10
              ? ('2A' as const)
              : ('A' as const)
          : undefined;
      const legendRank =
        kind === 'legend'
          ? playerDeaths === 0
            ? 'S'
            : playerDeaths <= 2
              ? 'A'
              : 'B'
          : undefined;
      return {
        outcome: finalOutcome,
        updatedParty: s.updatedParty,
        caughtSprite:
          finalOutcome === 'caught' ? { ...enemyFighterRef.current.instance } : undefined,
        caughtBallId: finalOutcome === 'caught' ? caughtBallIdRef.current : undefined,
        consumedItems,
        earnedPearls: s.earnedPearls,
        earnedStamps: s.earnedStamps,
        earnedExp: s.earnedExp,
        earnedItems: s.earnedItems,
        pendingEvolveUids: s.pendingEvolveUids,
        turnsPlayed,
        turns: turnsPlayed,
        playerDeaths,
        gymRank,
        legendRank,
        anyLeveledUp: s.anyLeveledUp,
      };
    },
    [ensureVictorySettlement, preset.battleKind, preset.mode],
  );

  const handleUseBattleItem = useCallback(
    (itemId: string) => {
      if (controlsLocked || !stageRef.current || preset.forbidItems) return;
      battleJuiceAudio.unlockFromGesture();
      const item = ITEMS[itemId];
      const slot = bag.find((b) => b.itemId === itemId);
      if (!item || !slot || slot.count <= 0) return;
      if (item.category === 'ball' && !canCatchEnemy) {
        audio.playSfx('errorBuzz');
        setNarration('训练师/道馆/竞技对手的精灵无法使用精灵球捕捉！');
        return;
      }

      void runLocked(async () => {
        setHoveredBagId(null);
        setTrayTab('fight');

        consumedItemsRef.current[itemId] = (consumedItemsRef.current[itemId] ?? 0) + 1;
        setBag((prev) =>
          prev.map((b) => (b.itemId === itemId ? { ...b, count: Math.max(0, b.count - 1) } : b)),
        );

        if (item.category === 'ball') {
          const target = enemyFighterRef.current;
          const targetSp = getSpecies(target.instance.speciesId);
          const tutorialGuarantee = guaranteedLessonThrow(preset, target.instance);
          const catchRes = calcCatchChance(target.instance, item.catchBonus ?? 1, {
            status: target.status,
            guaranteed: Boolean(item.guaranteedCatch || tutorialGuarantee),
            priorMisses: captureMissesRef.current,
          });
          if (catchRes.caught && confirmCapture) {
            // Even the animation announces success. Wait before starting it.
            caughtBallIdRef.current = item.id;
            setNarration('正在记录新伙伴，请稍等…');
            setWaitingForSave(true);
            const receipt = await confirmCapture(victoryResult('caught'));
            if (!receipt || !stageRef.current || stageFailed.current) return;
            setWaitingForSave(false);
            captureReceipt.current = receipt;
          }
          setCapturing(true);
          setNarration(`投出了【${item.name}】，尝试收服【${targetSp.name}】…`);

          let skipRequested = false;
          skipCaptureRef.current = () => { skipRequested = true; };
          try {
            await stageRef.current?.playCapture(
              {
                ballItemId: item.id,
                ballAssetPath: item.iconPath ?? './assets/items/ball_normal.png',
                caught: catchRes.caught,
                isShiny: isSpriteShiny(target.instance),
                onWelcome: () => {
                  const friend = getSpecies(playerFighterRef.current.instance.speciesId);
                  setNarration(`${friend.name}跳起来迎接${targetSp.name}！`);
                },
                shakes: catchRes.shakes,
              },
              (skipFn) => {
                skipCaptureRef.current = skipFn;
                if (skipRequested) skipFn();
              },
            );
          } finally {
            skipCaptureRef.current = null;
            setCapturing(false);
          }

          if (stageFailed.current || !stageRef.current) return;
          if (catchRes.caught) {
            caughtBallIdRef.current = item.id;
            setCapturedBallPath(item.iconPath ?? './assets/items/ball_normal.png');
            setNarration(`成功收服了【${targetSp.name}】！已收入随身精灵球并登记图鉴。`);
            setOutcome('captured');
            return;
          }

          const nextMisses = captureMissesRef.current + 1;
          captureMissesRef.current = nextMisses;
          setCaptureMisses(nextMisses);
          const pityThreshold = getCapturePityThreshold(target.instance.speciesId);
          const remainingToPity = Math.max(1, pityThreshold - nextMisses);
          const pityHint =
            remainingToPity <= 1
              ? '下一球已触发锁扣必中！'
              : `捕获蓄力提升，再投 ${remainingToPity} 球内必中。`;
          const hasMoreBalls = bag.some(
            (b) => ITEMS[b.itemId]?.category === 'ball' && (b.itemId === itemId ? b.count - 1 : b.count) > 0,
          );
          setNarration(`差一点！【${targetSp.name}】挣脱了【${item.name}】！${pityHint}`);
          await waitForAction(340);
          await finishEnemyReply(hasMoreBalls ? 'bag' : 'fight');
          return;
        }

        const cur = playerFighterRef.current;
        const curMaxHp = calcStats(cur.instance, playerCostumeBonus).hp;
        if (item.healHp || item.healRatio) {
          const healAmt = item.healRatio
            ? Math.min(curMaxHp - cur.instance.hp, Math.round(curMaxHp * item.healRatio))
            : Math.min(curMaxHp - cur.instance.hp, item.healHp ?? 0);
          audio.playSfx('heal');
          setNarration(`使用了【${item.name}】，体力恢复 +${healAmt}！`);
          updateFighterHp('player', cur.instance.hp + healAmt);
          await waitForAction(560);
        } else if (item.restorePp) {
          audio.playSfx('buff');
          const nextPp: Record<string, number> = { ...cur.instance.skillPps };
          for (const sid of cur.instance.skillIds) {
            const sk = getSkill(sid);
            nextPp[sid] = Math.min(sk.pp, (nextPp[sid] ?? sk.pp) + item.restorePp);
          }
          const updatedInst: SpriteInstance = { ...cur.instance, skillPps: nextPp };
          playerFighterRef.current = { ...cur, instance: updatedInst };
          setPlayerFighter(playerFighterRef.current);
          setPlayerParty((list) => {
            const next = list.map((p, i) => (i === playerIdxRef.current ? updatedInst : p));
            playerPartyRef.current = next;
            return next;
          });
          setNarration(`使用了【${item.name}】，全技能 PP +${item.restorePp}！`);
          await waitForAction(560);
        } else if (item.cureStatus) {
          audio.playSfx('heal');
          playerStatusesRef.current.set(cur.instance.uid, 'none');
          playerFighterRef.current = { ...cur, status: 'none' };
          setPlayerFighter(playerFighterRef.current);
          setNarration(`使用了【${item.name}】，异常状态已全部净化！`);
          await waitForAction(560);
        }

        await finishEnemyReply();
      });
    },
    [
      bag,
      canCatchEnemy,
      confirmCapture,
      controlsLocked,
      finishEnemyReply,
      playerCostumeBonus,
      preset,
      runLocked,
      updateFighterHp,
      victoryResult,
      waitForAction,
    ],
  );

  const emitBattleResult = useCallback(
    (finalOutcome: 'win' | 'lose' | 'caught' | 'escape') => {
      if (emittedCompleteRef.current) return false;
      emittedCompleteRef.current = true;
      if (finalOutcome === 'caught' && captureReceipt.current) {
        captureReceipt.current.dismiss();
        return true;
      }
      const turnsPlayed = turnRef.current;
      const playerDeaths = playerDeathsRef.current;
      const consumedItems = { ...consumedItemsRef.current };

      if (finalOutcome === 'win' || finalOutcome === 'caught') {
        const result = victoryResult(finalOutcome);
        if (onComplete) return onComplete(result) !== false;
        if (onVictoryContinue) {
          onVictoryContinue();
          return;
        }
        onExit();
        return;
      }

      const result: V2BattleCompleteResult = {
        outcome: finalOutcome,
        updatedParty: playerPartyRef.current.map(cloneSprite),
        consumedItems,
        earnedPearls: 0,
        earnedStamps: 0,
        earnedExp: 0,
        earnedItems: [],
        pendingEvolveUids: [],
        turnsPlayed,
        turns: turnsPlayed,
        playerDeaths,
        anyLeveledUp: false,
      };
      if (onComplete) {
        onComplete(result);
        return;
      }
      onExit();
    },
    [onComplete, onExit, onVictoryContinue, victoryResult],
  );

  const focusReplacement = useCallback(() => {
    rootRef.current?.querySelector<HTMLButtonElement>('[data-v2-switch-idx]:enabled')?.focus();
  }, []);
  useEffect(() => {
    if (mustSwitch && !blocked) focusReplacement();
  }, [mustSwitch, blocked, focusReplacement]);
  useV2EscapeHatch('v2-battle-replacement', mustSwitch, focusReplacement, 33);

  // ESC Escape Hatch stack: 1. Close confirm dialog -> 2. Skip capture anim -> 3. Return Bag/Party to Fight -> 4. Open exit confirm
  useV2EscapeHatch('v2-battle-gentle', armed && !controlsLocked && trayTab === 'fight', takeGentle, 33);
  useV2EscapeHatch('v2-battle-confirm', confirmExitOpen, () => setConfirmExitOpen(false), 36);
  useV2EscapeHatch(
    'v2-battle-capture-skip',
    capturing,
    () => {
      skipCaptureRef.current?.();
    },
    35,
  );
  useV2EscapeHatch(
    'v2-battle-subtray',
    !controlsLocked && !capturing && trayTab !== 'fight',
    () => setTrayTab('fight'),
    32,
  );
  useV2EscapeHatch(
    'v2-battle-exit-prompt',
    !controlsLocked && !capturing && !preset.forbidRun && trayTab === 'fight',
    () => setConfirmExitOpen(true),
    28,
  );
  useV2EscapeHatch(
    'v2-battle-outcome-exit',
    outcome !== 'none',
    () => {
      if (outcome === 'victory') {
        emitBattleResult('win');
        return;
      }
      if (outcome === 'captured') {
        emitBattleResult('caught');
        return;
      }
      if (outcome === 'defeat') {
        emitBattleResult('lose');
        return;
      }
      emitBattleResult('escape');
    },
    34,
  );
  useV2FocusTrap(rootRef, stageStatus === 'ready');

  // Allow pressing Space to fast-forward capture animation (Escape Hatch)
  useEffect(() => {
    if (!capturing) return undefined;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.code === 'Space') {
        ev.preventDefault();
        skipCaptureRef.current?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [capturing]);

  const pSp = getSpecies(playerFighter.instance.speciesId);
  const eSp = getSpecies(enemyFighter.instance.speciesId);

  const pMaxHp = calcStats(playerFighter.instance, playerCostumeBonus).hp;
  const eMaxHp = calcStats(enemyFighter.instance).hp;
  const pHpPct = Math.max(0, Math.min(100, (playerFighter.instance.hp / Math.max(1, pMaxHp)) * 100));
  const eHpPct = Math.max(0, Math.min(100, (enemyFighter.instance.hp / Math.max(1, eMaxHp)) * 100));

  const pStagesList = useMemo(
    () => STAT_LABELS.filter((s) => playerFighter.stages[s.key] !== 0),
    [playerFighter.stages],
  );
  const eStagesList = useMemo(
    () => STAT_LABELS.filter((s) => enemyFighter.stages[s.key] !== 0),
    [enemyFighter.stages],
  );

  // Pre-resolved hand-painted asset URLs
  const art = useMemo(
    () => ({
      wingPlayer: assetUrl('./assets/v2/battle/hud_wing_player.png'),
      wingEnemy: assetUrl('./assets/v2/battle/hud_wing_enemy.png'),
      ballAlive: assetUrl('./assets/v2/battle/hud_ball_alive.png'),
      ballActive: assetUrl('./assets/v2/battle/hud_ball_active.png'),
      ballFainted: assetUrl('./assets/v2/battle/hud_ball_fainted.png'),
      badgeStrong: assetUrl('./assets/v2/battle/badge_strong.png'),
      badgeWeak: assetUrl('./assets/v2/battle/badge_weak.png'),
      badgeImmune: assetUrl('./assets/v2/battle/badge_immune.png'),
      statUp: assetUrl('./assets/v2/battle/stat_up.png'),
      statDown: assetUrl('./assets/v2/battle/stat_down.png'),
      narrationBanner: assetUrl('./assets/v2/battle/narration_banner.png'),
      modalRibbon: assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png'),
      activeRibbon: assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png'),
      closeRound: assetUrl('./assets/v2/overworld/btn_close_round.png'),
      hexFight: assetUrl('./assets/v2/battle/hex_fight.png'),
      hexBag: assetUrl('./assets/v2/battle/hex_bag.png'),
      hexParty: assetUrl('./assets/v2/battle/hex_party.png'),
      hexRun: assetUrl(
        preset.mode === 'pvp'
          ? './assets/v2/battle/hex_forfeit.png'
          : './assets/v2/battle/hex_run.png',
      ),
    }),
    [preset.mode],
  );

  const weatherMedallionPath = resolveWeatherMedallionPath(preset.weather);
  const weatherMedallionSrc = useMemo(
    () => (weatherMedallionPath ? assetUrl(weatherMedallionPath) : null),
    [weatherMedallionPath],
  );

  const offerGentle = canChooseGentleStrike(preset, {
    tutorial: Boolean(preset.tutorialMode),
    temporary: Boolean(preset.isOverrideTeam),
    opponents: enemyParty.length,
    canThrow: canCatchEnemy && !preset.forbidItems && bag.some(slot =>
      slot.count > 0 && ITEMS[slot.itemId]?.category === 'ball'),
  });
  const allPpsZero = !hasUsableSkillPp(playerFighter.instance);
  const showNarration = animating || narration !== null;
  const runBtnLabel = preset.mode === 'pvp' ? '认输' : '逃跑';

  const renderCrownStars = (inst: SpriteInstance) => {
    const grade = inst.crownGrade ?? 3;
    const shiny = isSpriteShiny(inst);
    return (
      <div className="v2-bat-stars-row" data-v2-crowns={grade}>
        <CrownStripV2 quality={grade} isShiny={shiny} size={19} showEmpty={false} />
      </div>
    );
  };

  const renderBalls = (party: SpriteInstance[], activeIndex: number, label: string) => (
    <BattleSunnyPill className="v2-bat-balls-pill">
      <div className="v2-bat-balls-row" aria-label={label}>
        {party.map((pet, idx) => {
          const fainted = pet.hp <= 0;
          const active = idx === activeIndex && !fainted;
          const src = fainted ? art.ballFainted : active ? art.ballActive : art.ballAlive;
          return (
            <img
              key={pet.uid}
              src={src}
              alt=""
              className={`v2-bat-ball-img${active ? ' v2-bat-ball-img--active' : ''}`}
            />
          );
        })}
      </div>
    </BattleSunnyPill>
  );

  const renderStatusAndStages = (fighter: V2BattleFighter, stagesList: typeof STAT_LABELS, isEnemy: boolean) => {
    if (fighter.instance.hp <= 0 || (fighter.status === 'none' && stagesList.length === 0)) return null;
    return (
      <div className={`v2-bat-status-cluster${isEnemy ? ' v2-bat-status-cluster--enemy' : ''}`}>
        {!isEnemy && openingStages.atk > 0 && (
          <span className="v2-bat-stat-text v2-bat-stat-text--up" role="status" aria-label="大善人的祝福">大善人比尔祝福</span>
        )}
        {fighter.status !== 'none' && (
          <div className="v2-bat-status-plaque" role="status">
            <img
              src={assetUrl(resolveStatusPlatePath(fighter.status))}
              alt=""
              className="v2-bat-status-plaque-img"
            />
            <span className="v2-bat-status-plaque-text">{STATUS_META[fighter.status].label}</span>
          </div>
        )}
        {stagesList.map((st) => {
          const v = fighter.stages[st.key];
          const up = v > 0;
          return (
            <div key={st.key} className="v2-bat-stat-badge">
              <img src={up ? art.statUp : art.statDown} alt="" className="v2-bat-stat-icon" />
              <span className={`v2-bat-stat-text ${up ? 'v2-bat-stat-text--up' : 'v2-bat-stat-text--down'}`}>
                {st.label}
                {up ? `+${v}` : v}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  const renderEffShield = (tag: 'strong' | 'weak' | 'immune', compact = false) => {
    const src =
      tag === 'strong' ? art.badgeStrong : tag === 'weak' ? art.badgeWeak : art.badgeImmune;
    const glyph = tag === 'strong' ? '强' : tag === 'weak' ? '弱' : '无';
    return (
      <span className={`v2-bat-eff-crest${compact ? ' v2-bat-eff-crest--compact' : ''}`}>
        <img src={src} alt="" className="v2-bat-eff-crest-img" />
        <span className="v2-bat-eff-crest-text">{glyph}</span>
      </span>
    );
  };

  return (
    <div
      ref={rootRef}
      className="v2-bat-root"
      role="region"
      aria-label={`战斗舞台：${preset.title}`}
      data-v2-screen={`battle_${preset.mode}`}
      data-v2-stage-status={stageStatus}
      data-v2-turn={turn}
      onKeyDown={(event) => {
        if (!mustSwitch || blocked || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
        if (/^[1-6]$/.test(event.key)) {
          event.preventDefault();
          handleSwitchPet(Number(event.key) - 1);
        }
      }}
    >
      <span className="v2-bat-sr-only" tabIndex={-1} data-v2-autofocus="true" />
      <div ref={pixiHostRef} className="v2-bat-pixi" />

      {/* Top Symmetric Hand-Painted Metallic Dual HP HUD */}
      <div className="v2-bat-top">
        {/* Left Wing: Player */}
        <div className="v2-bat-wing-wrap v2-bat-wing-wrap--player">
          <div ref={playerWingRef} className="v2-bat-wing-frame">
            {/* Layer 1: Live Animated HP Track behind punched-out metallic bezel */}
            <div className="v2-bat-hp-window v2-bat-hp-window--player">
              <div className="v2-bat-hp-chase" style={{ width: `${pHpPct}%` }} />
              <div
                className={`v2-bat-hp-fill v2-bat-hp-fill--${getHpTier(playerFighter.instance.hp, pMaxHp)}`}
                style={{ width: `${pHpPct}%` }}
              />
            </div>

            {/* Layer 2: Hand-Painted Sculpted Metallic Armor Frame */}
            <img src={art.wingPlayer} alt="" className="v2-bat-wing-img" />

            {/* Layer 3: Socketed Dynamic Overlays */}
            <div className="v2-bat-tab-socket v2-bat-tab-socket--player">
              <span className="v2-bat-lv">Lv.{playerFighter.instance.level}</span>
              <span
                className={`v2-bat-gender ${playerFighter.instance.gender === 'F' ? 'v2-bat-gender--f' : 'v2-bat-gender--m'}`}
              >
                {playerFighter.instance.gender === 'F' ? '♀' : '♂'}
              </span>
            </div>

            <div className="v2-bat-wing-badges v2-bat-wing-badges--player">
              <div className="v2-bat-el-orbs v2-bat-el-orbs--player">
                {pSp.types.map((t) => (
                  <span key={t} className="v2-bat-el-orb">
                    <img
                      src={assetUrl(`./assets/v2/battle/el_orb_${resolvePlateFamily(t)}.png`)}
                      alt=""
                      className="v2-bat-el-orb-img"
                    />
                    <span className="v2-bat-el-orb-char">{resolveElementShortLabel(t)}</span>
                  </span>
                ))}
              </div>

              <div className="v2-bat-stars-anchor v2-bat-stars-anchor--player">
                {renderCrownStars(playerFighter.instance)}
              </div>
            </div>

            <div className="v2-bat-name-socket v2-bat-name-socket--player">{pSp.name}</div>

            <div className="v2-bat-hp-num v2-bat-hp-num--player" data-v2-hp="player">
              {playerFighter.instance.hp} / {pMaxHp}
            </div>
          </div>

          <div className="v2-bat-sub-row v2-bat-sub-row--player">
            {renderBalls(playerParty, playerIdx, '我方出战阵容')}
            {renderStatusAndStages(playerFighter, pStagesList, false)}
          </div>
        </div>

        {/* Center Crest: Hand-Painted Weather Medallion + Dramatic Comic PVP Countdown */}
        <div className="v2-bat-center-crest">
          {weatherMedallionSrc && preset.weather !== 'clear' && (
            <div
              className="v2-bat-weather-crest"
              onMouseEnter={() => setHoveredWeather(true)}
              onMouseLeave={() => setHoveredWeather(false)}
            >
              <img src={weatherMedallionSrc} alt="" className="v2-bat-weather-img" />
              <BattleSunnyPill className="v2-bat-weather-pill">
                <span className="v2-bat-weather-name">{WEATHER_META[preset.weather].label}</span>
              </BattleSunnyPill>
              {hoveredWeather && (
                <div
                  className="v2-bat-weather-tip"
                  role="tooltip"
                  style={getSunnyTile9SliceStyle(14, 12)}
                >
                  <div className="v2-bat-weather-tip-body">
                    <strong>{WEATHER_META[preset.weather].label}</strong>
                    <span>{WEATHER_META[preset.weather].effectTip}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="v2-bat-speed"
            aria-label="切换战斗倍速"
            aria-pressed={speed > 1}
            disabled={controlsLocked}
            onClick={() => {
              battleJuiceAudio.unlockFromGesture();
              const next = cycleBattleSpeed(speedRef.current);
              speedRef.current = next;
              rememberBattleSpeed(next);
              setSpeed(next);
              audio.playSfx('click');
            }}
          >
            <BattleSunnyPill className="v2-bat-speed-pill">{speed}×</BattleSunnyPill>
          </button>
          {secondsLeft !== null && outcome === 'none' && !mustSwitch && (
            <div
              className={`v2-bat-pvp-numeral${secondsLeft <= 5 ? ' v2-bat-pvp-numeral--urgent' : ''}`}
              aria-label={`剩余操作时间 ${secondsLeft} 秒`}
            >
              {secondsLeft}
            </div>
          )}
        </div>

        {/* Right Wing: Opponent (Exact Mirrored Metallic Armor) */}
        <div className="v2-bat-wing-wrap v2-bat-wing-wrap--enemy">
          <div ref={enemyWingRef} className="v2-bat-wing-frame">
            <div className="v2-bat-hp-window v2-bat-hp-window--enemy">
              <div className="v2-bat-hp-chase" style={{ width: `${eHpPct}%` }} />
              <div
                className={`v2-bat-hp-fill v2-bat-hp-fill--${getHpTier(enemyFighter.instance.hp, eMaxHp)}`}
                style={{ width: `${eHpPct}%` }}
              />
            </div>

            <img src={art.wingEnemy} alt="" className="v2-bat-wing-img" />

            <div className="v2-bat-tab-socket v2-bat-tab-socket--enemy">
              <span
                className={`v2-bat-gender ${enemyFighter.instance.gender === 'F' ? 'v2-bat-gender--f' : 'v2-bat-gender--m'}`}
              >
                {enemyFighter.instance.gender === 'F' ? '♀' : '♂'}
              </span>
              <span className="v2-bat-lv">Lv.{enemyFighter.instance.level}</span>
            </div>

            <div className="v2-bat-wing-badges v2-bat-wing-badges--enemy">
              <div className="v2-bat-el-orbs v2-bat-el-orbs--enemy">
                {eSp.types.map((t) => (
                  <span key={t} className="v2-bat-el-orb">
                    <img
                      src={assetUrl(`./assets/v2/battle/el_orb_${resolvePlateFamily(t)}.png`)}
                      alt=""
                      className="v2-bat-el-orb-img"
                    />
                    <span className="v2-bat-el-orb-char">{resolveElementShortLabel(t)}</span>
                  </span>
                ))}
              </div>

              <div className="v2-bat-stars-anchor v2-bat-stars-anchor--enemy">
                {renderCrownStars(enemyFighter.instance)}
              </div>
            </div>

            <div className="v2-bat-name-socket v2-bat-name-socket--enemy">{eSp.name}</div>

            <div className="v2-bat-hp-num v2-bat-hp-num--enemy" data-v2-hp="enemy">
              {enemyFighter.instance.hp} / {eMaxHp}
            </div>
          </div>

          <div className="v2-bat-sub-row v2-bat-sub-row--enemy">
            {renderBalls(enemyParty, enemyIdx, '敌方阵容')}
            {renderStatusAndStages(enemyFighter, eStagesList, true)}
          </div>
        </div>
      </div>

      {offerGentle && !controlsLocked && trayTab === 'fight' && (
        <CaptureChoice
          hp={enemyFighter.instance.hp}
          armed={armed}
          onToggle={toggleGentle}
          onChooseBall={() => {
            dismissSkillTip();
            setTrayTab('bag');
          }}
        />
      )}

      {/* Bottom Asymmetric Comic Command Console */}
      <div className="v2-bat-console">
        <div className="v2-bat-deck-bg" aria-hidden="true">
          <div className="v2-bat-deck-bg-inner" />
        </div>

        <div className="v2-bat-deck-content">
          <div className="v2-bat-tray">
            {showNarration ? (
              <div className="v2-bat-narration-wrap" role="status" aria-live="polite">
                <img src={art.narrationBanner} alt="" className="v2-bat-narration-img" />
                <div className="v2-bat-narration-text">{narration ?? '战斗演出进行中…'}</div>
                {capturing && (
                  <ActionPlateButton
                    tone="bronze"
                    size="sm"
                    label="跳过演出"
                    className="v2-bat-capture-skip-btn"
                    onClick={() => skipCaptureRef.current?.()}
                    dataAttrs={{ 'data-v2-capture-skip': 'true' }}
                  />
                )}
              </div>
            ) : trayTab === 'fight' ? (
              <div className="v2-bat-skills-grid" role="group" aria-label="技能指令">
                {(playerFighter.instance.skillIds.length > 0
                  ? playerFighter.instance.skillIds.slice(0, 4)
                  : [STRUGGLE_SKILL_ID]
                ).map((sid) => {
                  const origSk = getSkill(sid);
                  const isVirtualSlot = sid === STRUGGLE_SKILL_ID;
                  const ppLeft = isVirtualSlot ? 0 : getSkillRemainingPp(playerFighter.instance, sid);
                  const displaySk = allPpsZero ? STRUGGLE_SKILL : origSk;
                  const eff =
                    allPpsZero || displaySk.category === '变化'
                      ? { mult: 1, immune: false, tag: 'normal' as const, label: '' }
                      : getTypeEffectiveness(displaySk.type, eSp.types);
                  const fam = resolvePlateFamily(displaySk.type);
                  const plateSrc = assetUrl(`./assets/v2/battle/skill_plate_${fam}.png`);
                  const isHovered = skillTip.activeKey === sid;
                  const disabled = controlsLocked || (ppLeft <= 0 && !allPpsZero);
                  const actionSkillId = allPpsZero ? STRUGGLE_SKILL_ID : sid;

                  return (
                    <div
                      key={sid}
                      className={`v2-bat-skill-wrap${disabled ? ' v2-bat-skill-wrap--disabled' : ''}`}
                      {...skillTip.getWrapProps(sid)}
                    >
                      {eff.tag !== 'normal' && renderEffShield(eff.tag)}

                      <button
                        type="button"
                        className={`v2-bat-skill-btn${isHovered && !disabled ? ' v2-bat-skill-btn--lit' : ''}${fam === 'gold' ? ' v2-bat-skill-btn--gold-plate' : ''}`}
                        data-v2-skill={actionSkillId}
                        disabled={disabled}
                        {...skillTip.getButtonProps(sid, () => handleUseSkill(actionSkillId))}
                      >
                        <img
                          src={plateSrc}
                          alt=""
                          className="v2-bat-skill-plate-img"
                        />

                        {/* Left Medallion Socket: Bold Element Kanji + Category */}
                        <div className="v2-bat-skill-orb-col">
                          <span className="v2-bat-skill-el-char">{resolveElementShortLabel(displaySk.type)}</span>
                          <span className="v2-bat-skill-cat">{displaySk.category}</span>
                        </div>

                        {/* Right Enamel Column: Name, Power, PP */}
                        <div className="v2-bat-skill-info-col">
                          <span className="v2-bat-skill-name">{displaySk.name}</span>
                          <div className="v2-bat-skill-stat-row">
                            <span className="v2-bat-skill-k">威力</span>
                            <span className="v2-bat-skill-v">{displaySk.power > 0 ? displaySk.power : '—'}</span>
                          </div>
                          <div className="v2-bat-skill-stat-row">
                            <span className="v2-bat-skill-k">PP</span>
                            <span className={`v2-bat-skill-v${ppLeft <= 2 ? ' v2-bat-skill-pp--low' : ''}`}>
                              {ppLeft}/{origSk.pp}
                            </span>
                          </div>
                        </div>
                      </button>

                      {isHovered && (
                        <div
                          className="v2-bat-skill-tip"
                          role="tooltip"
                          data-tip-source={skillTip.source ?? undefined}
                          style={getSunnyTile9SliceStyle(14, 12)}
                        >
                          <div className="v2-bat-skill-tip-inner">
                            <div className="v2-bat-skill-tip-head">
                              <span className="v2-bat-skill-tip-name">{displaySk.name}</span>
                              <span className="v2-bat-skill-tip-cat">
                                {displaySk.type}系 · {displaySk.category}
                              </span>
                            </div>
                            <p className="v2-bat-skill-tip-desc">{displaySk.description}</p>
                            {eff.label && <div className="v2-bat-skill-tip-eff">{eff.label}</div>}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : trayTab === 'party' ? (
              <div className="v2-bat-party-panel">
                <div className="v2-bat-party-rule-anchor">
                  <BattleSunnyPill className="v2-bat-party-rule-pill">
                    <span className="v2-bat-party-rule-text" data-battle-switch-rule="1">
                      {BATTLE_SWITCH_STAGE_RESET_TIP}
                    </span>
                  </BattleSunnyPill>
                </div>
                <div className="v2-bat-party-grid" role="group" aria-label="切换出战精灵">
                  {playerParty.map((pet, idx) => {
                    const sp = getSpecies(pet.speciesId);
                    const isActive = idx === playerIdx && pet.hp > 0;
                    const fainted = pet.hp <= 0;
                    const counter = !isActive && !fainted ? getBestPartyCounterTag(pet, eSp.types) : null;
                    const petMaxHp = calcStats(pet, playerCostumeBonus).hp;
                    const hpPct = Math.round((pet.hp / Math.max(1, petMaxHp)) * 100);
                    const hpTier = getHpTier(pet.hp, petMaxHp);

                    return (
                      <button
                        key={pet.uid}
                        type="button"
                        data-v2-switch-idx={idx}
                        className={`v2-bat-pet-slot${isActive ? ' v2-bat-pet-slot--active' : ''}${fainted ? ' v2-bat-pet-slot--fainted' : ''}`}
                        style={getSunnyTile9SliceStyle(10, 8)}
                        disabled={blocked || isActive || fainted}
                        onClick={() => handleSwitchPet(idx)}
                      >
                        <div className="v2-bat-pet-card-body">
                          {/* Left Heroic Portrait Pedestal */}
                          <div className="v2-bat-pet-portrait-well">
                            <span
                              className={`v2-bat-pet-stage-glow${isActive ? ' v2-bat-pet-stage-glow--active' : ''}`}
                              aria-hidden="true"
                            />
                            <BattlePortrait pet={pet} />
                          </div>

                          {/* Right Typography & Tactile HP Gauge Column */}
                          <div className="v2-bat-pet-info-col">
                            <span className="v2-bat-pet-name">{sp.name}</span>
                            <span className="v2-bat-pet-lv">Lv.{pet.level}</span>
                            <div className="v2-bat-pet-hpbar">
                              <div
                                className={`v2-bat-pet-hpfill v2-bat-hp-fill--${hpTier}`}
                                style={{ width: `${hpPct}%` }}
                              />
                            </div>
                            <span className="v2-bat-pet-hpnum">
                              {pet.hp}/{petMaxHp}
                            </span>
                          </div>
                        </div>

                        {isActive && (
                          <span className="v2-bat-pet-active-ribbon">
                            <img src={art.activeRibbon} alt="" className="v2-bat-pet-active-ribbon-img" />
                            <span className="v2-bat-pet-active-ribbon-text">出战</span>
                          </span>
                        )}
                        {counter && (
                          <span className="v2-bat-pet-counter-pos">{renderEffShield(counter, true)}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (() => {
              const ballSlots = bag.filter((s) => ITEMS[s.itemId]?.category === 'ball');
              const supportSlots = bag.filter((s) => ITEMS[s.itemId]?.category !== 'ball');
              const renderBagSlot = (slot: V2BattleBagSlot, isFirst: boolean, isLast: boolean) => {
                const item = ITEMS[slot.itemId];
                if (!item) return null;
                const isHovered = hoveredBagId === slot.itemId;
                const isBall = item.category === 'ball';
                return (
                  <div
                    key={slot.itemId}
                    className={`v2-bat-bag-wrap${isFirst ? ' v2-bat-bag-wrap--first' : ''}${isLast ? ' v2-bat-bag-wrap--last' : ''}`}
                  >
                    <button
                      type="button"
                      data-v2-bag-item={slot.itemId}
                      className={`v2-bat-item-card${isBall ? ' v2-bat-item-card--ball' : ' v2-bat-item-card--support'}`}
                      style={getSunnyTile9SliceStyle(11, 9)}
                      disabled={controlsLocked || slot.count <= 0 || (isBall && !canCatchEnemy)}
                      onMouseEnter={() => {
                        audio.playSfx('hover');
                        setHoveredBagId(slot.itemId);
                      }}
                      onMouseLeave={() =>
                        setHoveredBagId((cur) => (cur === slot.itemId ? null : cur))
                      }
                      onFocus={() => setHoveredBagId(slot.itemId)}
                      onBlur={() => setHoveredBagId((cur) => (cur === slot.itemId ? null : cur))}
                      onClick={() => handleUseBattleItem(slot.itemId)}
                    >
                      <span className="v2-bat-item-count">×{slot.count}</span>
                      <div className="v2-bat-item-pedestal-zone">
                        <span
                          className={`v2-bat-item-glow ${isBall ? 'v2-bat-item-glow--ball' : 'v2-bat-item-glow--support'}`}
                          aria-hidden="true"
                        />
                        {item.iconPath && (
                          <img
                            src={assetUrl(item.iconPath)}
                            alt={item.name}
                            className="v2-bat-item-img"
                          />
                        )}
                      </div>
                      <span className="v2-bat-item-name">{item.name}</span>
                    </button>

                    {isHovered && (
                      <div
                        className="v2-bat-bag-tip"
                        role="tooltip"
                        style={getSunnyTile9SliceStyle(14, 12)}
                      >
                        <div className="v2-bat-skill-tip-inner">
                          <div className="v2-bat-skill-tip-head">
                            <span className="v2-bat-skill-tip-name">{item.name}</span>
                            <span className="v2-bat-skill-tip-cat">
                              {isBall
                                ? (() => {
                                    if (item.guaranteedCatch || guaranteedLessonThrow(preset, enemyFighter.instance)) {
                                      return '100% 必中';
                                    }
                                    const preview = calcCatchChance(enemyFighter.instance, item.catchBonus ?? 1, {
                                      status: enemyFighter.status,
                                      priorMisses: captureMisses,
                                      rng: () => 1,
                                    });
                                    return preview.chance >= 1
                                      ? '100% 保底必中'
                                      : `预计 ${Math.round(preview.chance * 100)}%`;
                                  })()
                                : item.shortEffect}
                            </span>
                          </div>
                          <p className="v2-bat-skill-tip-desc">
                            {isBall && !item.guaranteedCatch
                              ? `${item.description} 压低对手体力或施加异常可大幅提升捕获率。${
                                  captureMisses > 0
                                    ? `（连投保底 ${captureMisses}/${getCapturePityThreshold(enemyFighter.instance.speciesId)}）`
                                    : ''
                                }`
                              : item.description}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              };

              return (
                <div className="v2-bat-bag-groups" role="group" aria-label="战斗道具栏">
                  <div className="v2-bat-bag-group v2-bat-bag-group--balls" aria-label="捕捉精灵球">
                    {ballSlots.map((slot, i) =>
                      renderBagSlot(slot, i === 0, supportSlots.length === 0 && i === ballSlots.length - 1),
                    )}
                  </div>
                  {ballSlots.length > 0 && supportSlots.length > 0 && (
                    <div className="v2-bat-bag-divider" aria-hidden="true">
                      <span className="v2-bat-bag-divider-gem" />
                    </div>
                  )}
                  <div className="v2-bat-bag-group v2-bat-bag-group--support" aria-label="回复与辅助道具">
                    {supportSlots.map((slot, i) =>
                      renderBagSlot(slot, ballSlots.length === 0 && i === 0, i === supportSlots.length - 1),
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        {mustSwitch ? (
          <div className="v2-bat-replacement" role="status">
            <strong>下一位派谁？</strong>
            <span>换上伙伴不耗回合</span>
          </div>
        ) : (
          <div className="v2-bat-hex-cluster" role="group" aria-label="战斗主操作">
            <button
              type="button"
              data-v2-hex="fight"
              aria-label="战斗技能"
              className={`v2-bat-hex-btn v2-bat-hex-btn--fight${trayTab === 'fight' ? ' v2-bat-hex-btn--active' : ''}`}
              disabled={controlsLocked}
              onClick={() => {
                audio.playSfx('click');
                setHoveredBagId(null);
                setTrayTab('fight');
              }}
            >
              <img src={art.hexFight} alt="" className="v2-bat-hex-img" />
              <span className="v2-bat-hex-label">战斗</span>
            </button>

            <button
              type="button"
              data-v2-hex="bag"
              aria-label={preset.forbidItems ? '当前赛制禁止使用道具' : '战斗道具与精灵球'}
              className={`v2-bat-hex-btn v2-bat-hex-btn--bag${trayTab === 'bag' ? ' v2-bat-hex-btn--active' : ''}`}
              disabled={controlsLocked || preset.forbidItems}
              onClick={() => {
                audio.playSfx('click');
                dismissSkillTip();
                setTrayTab('bag');
              }}
            >
              <img src={art.hexBag} alt="" className="v2-bat-hex-img" />
              <span className="v2-bat-hex-label">道具</span>
            </button>

            <button
              type="button"
              data-v2-hex="party"
              aria-label="切换出战精灵"
              className={`v2-bat-hex-btn v2-bat-hex-btn--party${trayTab === 'party' ? ' v2-bat-hex-btn--active' : ''}`}
              disabled={controlsLocked}
              onClick={() => {
                audio.playSfx('click');
                dismissSkillTip();
                setHoveredBagId(null);
                setTrayTab('party');
              }}
            >
              <img src={art.hexParty} alt="" className="v2-bat-hex-img" />
              <span className="v2-bat-hex-label">精灵</span>
            </button>

            <button
              type="button"
              data-v2-hex="run"
              aria-label={runBtnLabel}
              className="v2-bat-hex-btn v2-bat-hex-btn--run"
              disabled={controlsLocked || preset.forbidRun}
              onClick={() => {
                audio.playSfx('click');
                setConfirmExitOpen(true);
              }}
            >
              <img src={art.hexRun} alt="" className="v2-bat-hex-img" />
              <span className="v2-bat-hex-label">{runBtnLabel}</span>
            </button>
          </div>
        )}
      </div>

      {/* Safety Confirm Modal (Breakout Painted Ribbon + Close Crest + Sunny 9-Slice Plaque) */}
      {confirmExitOpen && outcome === 'none' && (
        <div className="v2-bat-modal-backdrop" role="dialog" aria-modal="true" aria-label="确认离开战斗">
          <div className="v2-bat-modal-shell">
            <div className="v2-bat-modal-ribbon" aria-hidden="true">
              <img src={art.modalRibbon} alt="" className="v2-bat-modal-ribbon-img" />
              <h3 className="v2-bat-modal-ribbon-title">
                {preset.mode === 'pvp' ? '确认认输退出对局？' : '确认撤离当前战斗？'}
              </h3>
            </div>
            <button
              type="button"
              className="v2-bat-modal-close"
              aria-label="取消并继续战斗"
              onClick={() => setConfirmExitOpen(false)}
            >
              <img src={art.closeRound} alt="" className="v2-bat-modal-close-img" />
            </button>
            <div className="v2-bat-modal-card" style={getSunnyTile9SliceStyle(20, 18)}>
              <div className="v2-bat-modal-inner">
                <div className="v2-bat-modal-lead">
                  <img src={art.hexRun} alt="" className="v2-bat-modal-emblem" />
                  <div className="v2-bat-modal-copy">
                    <p className="v2-bat-modal-body">
                      {preset.mode === 'pvp'
                        ? '认输将直接判定本局落败并结算竞技积分。'
                        : '撤离后将立即返回原地图场景。'}
                    </p>
                    <p className="v2-bat-modal-sub">
                      {preset.mode === 'pvp'
                        ? '确定要放弃当前竞技对局吗？'
                        : '你的随身精灵、道具与主线进度都不会丢失。'}
                    </p>
                  </div>
                </div>
                <div className="v2-bat-modal-divider" aria-hidden="true" />
                <div className="v2-bat-modal-actions">
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    label="继续战斗"
                    onClick={() => setConfirmExitOpen(false)}
                  />
                  <ActionPlateButton
                    tone="crimson"
                    size="sm"
                    label={preset.mode === 'pvp' ? '确认认输' : '确认离开'}
                    onClick={() => {
                      setConfirmExitOpen(false);
                      setOutcome('fled');
                      emitBattleResult(preset.mode === 'pvp' ? 'lose' : 'escape');
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1.4 Battle Settlement Plates — Victory / Captured (`victory_02/09`) & Defeat Tactical Analysis (`defeat_02b`) */}
      {(outcome === 'victory' || outcome === 'captured') && (() => {
        const s = ensureVictorySettlement();
        // Preserve the legacy preview defaults only when the caller supplies no reward.
        const evPoolGained = evPoolReward ?? (preset.mode === 'boss' ? 40 : preset.mode === 'gym' ? 30 : 20);
        const matchedMega = V2_MEGA_CANDIDATES.find(
          (c) => c.fromSpeciesId === s.heroPet.speciesId,
        );
        const victorySummary: V2VictorySummary = {
          kind: outcome === 'captured' ? 'captured' : 'victory',
          heroPet: s.preExpHeroPet,
          enemyName: eSp.name,
          expGained: s.earnedExp,
          pearlsGained: s.earnedPearls,
          evPoolGained,
          levelUp: null,
          costumeBonus: playerCostumeBonus,
          capturedSpeciesId: outcome === 'captured' ? enemyFighter.instance.speciesId : undefined,
          capturedLevel: outcome === 'captured' ? enemyFighter.instance.level : undefined,
          capturedIsShiny: outcome === 'captured' ? isSpriteShiny(enemyFighter.instance) : undefined,
          captureDestination: captureReceipt.current?.destination,
          capturedBallPath: capturedBallPath ?? undefined,
          megaEligible: Boolean(matchedMega),
        };
        return (
          <div data-v2-outcome={outcome}>
            <BattleVictoryPlate
              summary={victorySummary}
              onContinue={() => emitBattleResult(outcome === 'captured' ? 'caught' : 'win')}
              onOpenEvAllocator={
                onOpenEvAllocator
                  ? () => {
                      if (emitBattleResult(outcome === 'captured' ? 'caught' : 'win')) onOpenEvAllocator();
                    }
                  : undefined
              }
              onOpenMegaEvo={
                matchedMega && onOpenMegaEvo
                  ? () => {
                      if (emitBattleResult(outcome === 'captured' ? 'caught' : 'win')) onOpenMegaEvo(matchedMega.id);
                    }
                  : undefined
              }
              onUpdateHeroSkills={(nextSkillIds) => {
                captureReceipt.current?.updatePet(s.heroPet.uid, pet => {
                  // Keep skills learned from the quest after the battle reward.
                  const extra = pet.skillIds.slice(nextSkillIds.length).filter(id => !nextSkillIds.includes(id));
                  pet.skillIds = [...nextSkillIds, ...extra].slice(0, 4);
                });
                if (settlementRef.current) {
                  settlementRef.current = {
                    ...settlementRef.current,
                    updatedParty: settlementRef.current.updatedParty.map((p, idx) =>
                      idx === playerIdx ? { ...p, skillIds: [...nextSkillIds] } : p,
                    ),
                    heroPet: { ...settlementRef.current.heroPet, skillIds: [...nextSkillIds] },
                  };
                }
                setPlayerParty((list) =>
                  list.map((p, idx) =>
                    idx === playerIdx ? { ...p, skillIds: [...nextSkillIds] } : p,
                  ),
                );
              }}
            />
          </div>
        );
      })()}

      {outcome === 'defeat' && (() => {
        const defeatSummary: V2DefeatSummary = buildDefeatSummary(
          enemyFighter.instance,
          playerParty,
          playerCostumeBonus,
        );
        return (
          <div data-v2-outcome="defeat">
            <BattleDefeatPlate
              summary={defeatSummary}
              firstGymTip={preset.firstGymTip}
              onReturn={() => emitBattleResult('lose')}
              onRetry={onRetry}
            />
          </div>
        );
      })()}

      {/* Real 9-Ball Battle Resource Loading Progress Curtain (prevents naked/half-loaded battle frames) */}
      {stageStatus === 'loading' && (
        <div
          className="v2-bat-loading-curtain"
          role="progressbar"
          aria-label="正在加载战斗资源"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={loadProgress.percent}
        >
          <div className="v2-bat-loading-inner">
            <div className="v2-bat-loading-title">{preset.title || '精灵对战'}</div>
            <div className="v2-bat-loading-balls" aria-hidden="true">
              {Array.from({ length: 9 }, (_, i) => {
                const lit = i < Math.max(1, Math.round((loadProgress.percent / 100) * 9));
                return (
                  <img
                    key={i}
                    src={assetUrl(
                      lit
                        ? './assets/v2/loading/ball_lit.png'
                        : './assets/v2/loading/ball_dormant.png',
                    )}
                    alt=""
                    className={`v2-bat-loading-ball${lit ? ' v2-bat-loading-ball--lit' : ''}`}
                  />
                );
              })}
            </div>
            <div className="v2-bat-loading-meta">
              <span>{loadProgress.label}</span>
              <strong>{loadProgress.percent}%</strong>
            </div>
          </div>
        </div>
      )}

      {/* Graceful Degradation & Recovery Overlay */}
      {stageStatus === 'error' && errorMsg && !onStageError && (
        <div className="v2-bat-modal-backdrop" role="alertdialog" aria-modal="true">
          <div className="v2-bat-modal-shell">
            <div className="v2-bat-modal-ribbon" aria-hidden="true">
              <img src={art.modalRibbon} alt="" className="v2-bat-modal-ribbon-img" />
              <h3 className="v2-bat-modal-ribbon-title">战斗画布异常</h3>
            </div>
            <div className="v2-bat-modal-card" style={getSunnyTile9SliceStyle(20, 18)}>
              <div className="v2-bat-modal-inner">
                <div className="v2-bat-modal-lead">
                  <img src={art.hexFight} alt="" className="v2-bat-modal-emblem" />
                  <div className="v2-bat-modal-copy">
                    <p className="v2-bat-modal-body">{errorMsg}</p>
                  </div>
                </div>
                <div className="v2-bat-modal-divider" aria-hidden="true" />
                <div className="v2-bat-modal-actions">
                  <ActionPlateButton
                    tone="bronze"
                    size="sm"
                    label="退出战斗"
                    onClick={onExit}
                  />
                  <ActionPlateButton
                    tone="gold"
                    size="sm"
                    label="重试渲染"
                    onClick={() => setRetrySeq((s) => s + 1)}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
