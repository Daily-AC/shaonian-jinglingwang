/**
 * V2 PixiJS v8 + GSAP Online PVP Battle Stage (`PvpBattleV2.tsx`).
 *
 * Unifies online PVP with PVE `BattleV2` by running the exact same PixiJS+GSAP battlefield
 * controller (`mountBattleStage`), 18-element anime VFX choreography, hit-stop, camera zoom,
 * impact-synced HP drops, original CrownStrip HUD, and shared 1×/2× battle speed — while
 * staying strictly driven by server-authoritative `PvpBattleSnapshot` & `PvpTurnResolution`.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSkill } from '../../data/skills.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import {
  getTypeEffectiveness,
  STATUS_META,
  WEATHER_META,
} from '../../data/typeChart.ts';
import { getNature } from '../../data/world.ts';
import type {
  BattleStatKey,
  ElementType,
  MusicTrackId,
  StatusEffect,
  WeatherType,
} from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import {
  cycleBattleSpeed,
  initialBattleSpeed,
  rememberBattleSpeed,
  type BattleSpeed,
} from '../../engine/battleSetup.ts';
import { isSpriteShiny } from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { CrownStripV2 } from '../../v2/postbattle/CrownStripV2.tsx';
import {
  getV2QualityState,
  subscribeV2Quality,
} from '../../v2/runtime/qualityManager.ts';
import { useV2EscapeHatch } from '../../v2/runtime/interactionGuards.ts';
import { mountBattleStage, type BattleStageController } from '../../v2/battle/battleStagePixi.ts';
import {
  resolveSafeV2HurtAssetPath,
  type V2BattleAttackCue,
} from '../../v2/battle/battleTypes.ts';
import {
  ActionPlateButton,
  getSunnyTile9SliceStyle,
  useSpritePortrait,
} from '../../v2/postbattle/OpticalSprite.tsx';
import {
  PVP_TURN_TIMEOUT_MS,
  type PvpActionKind,
  type PvpBattleSnapshot,
  type PvpPetSnapshot,
  type PvpPlayerSnapshot,
  type PvpSelfPetSnapshot,
} from '../../../shared/protocol.ts';
import type {
  PvpConnectionStatus,
  PvpLogItem,
  PvpMatchEndSummary,
  PvpTurnResolution,
} from './pvpClient.ts';
import {
  PVP_BATTLE_STAT_SHORT,
  formatBotDifficultyLabel,
  formatDurationZh,
  formatEndReason,
  formatMatchRatingNote,
  formatShieldLabel,
  formatTownMirrorRewardSummary,
  stripBotPrefix,
} from './pvpCopy.ts';
import {
  applyVisualFaint,
  applyVisualHpDelta,
  applyVisualSwitch,
  planPvpTurnBeats,
  pvpPetToVisualSprite,
  type PvpVisualSide,
} from './pvpTurnChoreography.ts';
import '../../v2/v2-base.css';
import '../../v2/battle/BattleV2.css';

const ARENA_BG_PATH = './assets/maps/battle_pvp_arena_ghibli.jpg';
const BATTLE_STATS: readonly BattleStatKey[] = ['atk', 'def', 'spatk', 'spdef', 'spd'];

const V2_PVP_EMBEDDED_STAGE_STYLE = {
  width: '100%',
  height: '100%',
  transform: 'none',
  boxShadow: 'none',
  '--v2-inset-x': '0px',
  '--v2-inset-y': '0px',
  '--v2-safe-fit': '1',
} as React.CSSProperties;

export interface PvpBattleV2Props {
  snapshot: PvpBattleSnapshot;
  lastTurnResolution: PvpTurnResolution | null;
  connectionStatus: PvpConnectionStatus;
  battleLog: readonly PvpLogItem[];
  lastMatchEnd: PvpMatchEndSummary | null;
  pendingAction: { turn: number; action: PvpActionKind; index: number } | null;
  opponentDisconnectedUntil: number | null;
  serverTimeOffsetMs: number;
  errorMessage: string | null;
  screenShakeEnabled?: boolean;
  onAction: (action: PvpActionKind, index: number) => void;
  onReconnect: () => void;
  onReturnToLobby: () => void;
  onPlayAgain?: () => void;
  onClearError?: () => void;
  onStageError?: (reason: string) => void;
}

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

function getHpTier(hp: number, maxHp: number): 'high' | 'mid' | 'low' {
  const pct = maxHp > 0 ? hp / maxHp : 0;
  if (pct > 0.5) return 'high';
  if (pct > 0.25) return 'mid';
  return 'low';
}

function formatPvpNatureDelta(natureName: string): string {
  const nat = getNature(natureName);
  if (!nat.plus && !nat.minus) return '均衡';
  const plusTxt = nat.plus ? `+${PVP_BATTLE_STAT_SHORT[nat.plus]}` : '';
  const minusTxt = nat.minus ? `-${PVP_BATTLE_STAT_SHORT[nat.minus]}` : '';
  return [plusTxt, minusTxt].filter(Boolean).join('/');
}

function hasStrongMove(pet: PvpSelfPetSnapshot, oppTypes: readonly ElementType[]): boolean {
  if (pet.fainted || oppTypes.length === 0) return false;
  return pet.skills.some((s) => {
    if (s.pp <= 0 || s.category === '变化') return false;
    return getTypeEffectiveness(s.type, oppTypes).mult >= 2;
  });
}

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

function PvpBenchPortrait({ pet }: { pet: PvpSelfPetSnapshot }) {
  const displayId = pet.displaySpeciesId ?? pet.speciesId;
  const shiny = isSpriteShiny(pet);
  const { path, filter, onError } = useSpritePortrait(getSpriteAssetPath(displayId, shiny), displayId, shiny);
  return (
    <img
      src={assetUrl(path)}
      alt={pet.nickname || getSpecies(pet.speciesId).name}
      className="v2-bat-pet-portrait-img"
      style={{ filter }}
      onError={onError}
    />
  );
}

class PvpBattleV2ErrorBoundary extends React.Component<
  { onError: (reason: string) => void; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { onError: (reason: string) => void; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(err: Error): void {
    this.props.onError(err?.message || 'PVP 高清画布渲染异常');
  }

  render(): React.ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

const PvpBattleV2Inner: React.FC<PvpBattleV2Props> = ({
  snapshot,
  lastTurnResolution,
  connectionStatus,
  battleLog,
  lastMatchEnd,
  pendingAction,
  opponentDisconnectedUntil,
  serverTimeOffsetMs,
  errorMessage,
  screenShakeEnabled = true,
  onAction,
  onReconnect,
  onReturnToLobby,
  onPlayAgain,
  onClearError,
  onStageError,
}) => {
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<BattleStageController | null>(null);
  const playerWingRef = useRef<HTMLDivElement | null>(null);
  const enemyWingRef = useRef<HTMLDivElement | null>(null);
  const wingTimersRef = useRef<{ player?: number; enemy?: number }>({});
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const [stageStatus, setStageStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadProgress, setLoadProgress] = useState({ percent: 10, label: '正在准备竞技场舞台…' });
  const [speed, setSpeed] = useState<BattleSpeed>(initialBattleSpeed);
  const speedRef = useRef<BattleSpeed>(speed);
  const shakeRef = useRef<boolean>(screenShakeEnabled);
  const onStageErrorRef = useRef(onStageError);

  const [displaySnapshot, setDisplaySnapshot] = useState<PvpBattleSnapshot>(snapshot);
  const displaySnapshotRef = useRef<PvpBattleSnapshot>(snapshot);
  const latestSnapshotRef = useRef<PvpBattleSnapshot>(snapshot);
  const [animating, setAnimating] = useState(false);
  const animatingRef = useRef(false);
  const [narration, setNarration] = useState<string | null>(null);
  const [deckTab, setDeckTab] = useState<'skill' | 'switch'>(() =>
    snapshot.mustSwitch ? 'switch' : 'skill',
  );
  const [hoveredSkillIdx, setHoveredSkillIdx] = useState<number | null>(null);
  const [hoveredWeather, setHoveredWeather] = useState(false);
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  const [showLogDrawer, setShowLogDrawer] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const prevTrackRef = useRef<MusicTrackId | null>(null);
  const playedMatchEndRef = useRef<string | null>(null);
  const lastPlayedSeqRef = useRef<number>(lastTurnResolution?.seq ?? 0);
  const animRunIdRef = useRef(0);
  const waitTimersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);
  useEffect(() => {
    shakeRef.current = screenShakeEnabled;
  }, [screenShakeEnabled]);
  useEffect(() => {
    onStageErrorRef.current = onStageError;
  }, [onStageError]);
  useEffect(() => {
    latestSnapshotRef.current = snapshot;
  }, [snapshot]);

  const clearWaitTimers = useCallback(() => {
    for (const id of waitTimersRef.current) window.clearTimeout(id);
    waitTimersRef.current.clear();
  }, []);

  const waitMs = useCallback((ms: number, runId: number): Promise<boolean> => {
    const scaled = Math.max(16, Math.round(ms / speedRef.current));
    return new Promise<boolean>((resolve) => {
      const id = window.setTimeout(() => {
        waitTimersRef.current.delete(id);
        resolve(animRunIdRef.current === runId);
      }, scaled);
      waitTimersRef.current.add(id);
    });
  }, []);

  const triggerWingHitShake = useCallback((side: PvpVisualSide, heavy: boolean) => {
    const el = side === 'player' ? playerWingRef.current : enemyWingRef.current;
    if (!el) return;
    const prevTimer = wingTimersRef.current[side];
    if (prevTimer !== undefined) window.clearTimeout(prevTimer);
    el.classList.remove('v2-bat-wing-frame--hit', 'v2-bat-wing-frame--hit-heavy');
    void el.offsetWidth;
    const cls = heavy ? 'v2-bat-wing-frame--hit-heavy' : 'v2-bat-wing-frame--hit';
    el.classList.add(cls);
    wingTimersRef.current[side] = window.setTimeout(() => {
      el.classList.remove(cls);
      wingTimersRef.current[side] = undefined;
    }, heavy ? 380 : 280);
  }, []);

  // Audio lifecycle: play boss (ranked) / battle (casual) BGM and restore prior track cleanly
  useEffect(() => {
    prevTrackRef.current = audio.getState().track;
    return () => {
      animRunIdRef.current += 1;
      clearWaitTimers();
      if (wingTimersRef.current.player !== undefined) window.clearTimeout(wingTimersRef.current.player);
      if (wingTimersRef.current.enemy !== undefined) window.clearTimeout(wingTimersRef.current.enemy);
      const prev = prevTrackRef.current;
      if (prev && prev !== 'battle' && prev !== 'boss') {
        audio.playBgm(prev, 0.25);
      } else if (!prev) {
        audio.stopBgm(0.25);
      } else {
        audio.playBgm('town', 0.25);
      }
    };
  }, [clearWaitTimers]);

  useEffect(() => {
    audio.unlock();
    const pvpTrack: MusicTrackId = snapshot.mode === 'ranked_fair' ? 'boss' : 'battle';
    audio.playBgm(pvpTrack, 0.15);
  }, [snapshot.mode]);

  // Boot unified PixiJS v8 + GSAP Battle Stage once per roomId using latestSnapshotRef
  // without remounting on mid-battle turn updates.
  useEffect(() => {
    const host = pixiHostRef.current;
    const bootSnap = latestSnapshotRef.current;
    const selfBootPub = bootSnap.yourSide === 'p1' ? bootSnap.p1 : bootSnap.p2;
    const oppBootPub = bootSnap.yourSide === 'p1' ? bootSnap.p2 : bootSnap.p1;
    const initialSelfPet = bootSnap.yourParty[selfBootPub.active.activeIndex] ?? bootSnap.yourParty[0];
    const initialOppPet = oppBootPub.party[oppBootPub.active.activeIndex] ?? oppBootPub.party[0];
    if (!host || !initialSelfPet || !initialOppPet) return;
    let cancelled = false;
    let bootSettled = false;
    let errorReported = false;

    setStageStatus('loading');
    setLoadProgress({ percent: 12, label: '正在准备竞技场舞台…' });

    const reportError = (reason: string) => {
      if (cancelled || errorReported) return;
      errorReported = true;
      bootSettled = true;
      window.clearTimeout(watchdog);
      setStageStatus('error');
      onStageErrorRef.current?.(reason);
    };

    const watchdog = window.setTimeout(() => {
      if (!cancelled && !bootSettled) {
        reportError('PVP 战斗画布加载超时');
      }
    }, 9000);

    const boot = async () => {
      try {
        const ctrl = await mountBattleStage({
          hostEl: host,
          bgImage: ARENA_BG_PATH,
          terrain: 'tech',
          weather: bootSnap.weather,
          player: pvpPetToVisualSprite(initialSelfPet),
          enemy: pvpPetToVisualSprite(initialOppPet),
          playerMaxHpOverride: initialSelfPet.maxHp,
          enemyMaxHpOverride: initialOppPet.maxHp,
          getPlaybackSpeed: () => speedRef.current,
          getScreenShake: () => shakeRef.current,
          onProgress: (percent, label) => {
            if (!cancelled && !errorReported) setLoadProgress({ percent, label });
          },
          onReady: () => {
            if (cancelled || errorReported) return;
            bootSettled = true;
            window.clearTimeout(watchdog);
            setLoadProgress({ percent: 100, label: '对决开始！' });
            setStageStatus('ready');
          },
          onError: reportError,
          onImpactHudShake: (side, heavy) => {
            if (!cancelled) triggerWingHitShake(side, heavy);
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
        reportError(err instanceof Error ? err.message : 'PVP 高清战斗画布初始化失败');
      }
    };

    void boot();
    const unsubQuality = subscribeV2Quality((q) => {
      stageRef.current?.applyQuality(q);
    });

    return () => {
      cancelled = true;
      window.clearTimeout(watchdog);
      unsubQuality();
      stageRef.current?.destroy();
      stageRef.current = null;
    };
  }, [snapshot.roomId, triggerWingHitShake]);

  // Synchronize displaySnapshot & drive PixiJS+GSAP turn choreography on each `pvp_turn_resolved`
  useEffect(() => {
    const resolution = lastTurnResolution;
    const isFreshResolution =
      resolution !== null &&
      resolution.roomId === snapshot.roomId &&
      resolution.seq > lastPlayedSeqRef.current;

    if (!isFreshResolution) {
      // Non-resolution update (initial match, reconnect resync, or ack): sync immediately if not animating
      if (!animatingRef.current) {
        displaySnapshotRef.current = snapshot;
        setDisplaySnapshot(snapshot);
        const ctrl = stageRef.current;
        if (ctrl && stageStatus === 'ready') {
          const selfPub = snapshot.yourSide === 'p1' ? snapshot.p1 : snapshot.p2;
          const oppPub = snapshot.yourSide === 'p1' ? snapshot.p2 : snapshot.p1;
          const sp = snapshot.yourParty[selfPub.active.activeIndex];
          const op = oppPub.party[oppPub.active.activeIndex];
          if (sp) void ctrl.syncFighter('player', pvpPetToVisualSprite(sp), false, sp.maxHp);
          if (op) void ctrl.syncFighter('enemy', pvpPetToVisualSprite(op), false, op.maxHp);
        }
      }
      return;
    }

    lastPlayedSeqRef.current = resolution.seq;
    const beats = planPvpTurnBeats(resolution.events, snapshot.yourSide);
    const hasVisualBeats = beats.some(
      (b) => b.type === 'attack' || b.type === 'switch' || b.type === 'faint' || b.type === 'status_tick',
    );
    const ctrl = stageRef.current;

    if (!ctrl || stageStatus !== 'ready' || !hasVisualBeats) {
      displaySnapshotRef.current = snapshot;
      setDisplaySnapshot(snapshot);
      animatingRef.current = false;
      setAnimating(false);
      setNarration(null);
      return;
    }

    const runId = ++animRunIdRef.current;
    clearWaitTimers();
    let working = resolution.beforeSnapshot;
    displaySnapshotRef.current = working;
    setDisplaySnapshot(working);
    animatingRef.current = true;
    setAnimating(true);
    setHoveredSkillIdx(null);

    const commitWorking = (next: PvpBattleSnapshot) => {
      if (animRunIdRef.current !== runId) return;
      working = next;
      displaySnapshotRef.current = next;
      setDisplaySnapshot(next);
    };

    const getPetForSide = (snap: PvpBattleSnapshot, side: PvpVisualSide): PvpPetSnapshot | undefined => {
      const pub = side === 'player'
        ? (snap.yourSide === 'p1' ? snap.p1 : snap.p2)
        : (snap.yourSide === 'p1' ? snap.p2 : snap.p1);
      return side === 'player'
        ? (snap.yourParty[pub.active.activeIndex] ?? pub.party[pub.active.activeIndex])
        : pub.party[pub.active.activeIndex];
    };

    const run = async () => {
      try {
        for (const beat of beats) {
          if (animRunIdRef.current !== runId) return;

          if (beat.type === 'switch') {
            setNarration(beat.text);
            const switched = applyVisualSwitch(working, beat.visualSide, beat.petIndex, resolution.afterSnapshot);
            commitWorking(switched);
            const incoming = getPetForSide(switched, beat.visualSide);
            if (incoming) {
              audio.playSfx('cardSnap');
              await ctrl.syncFighter(
                beat.visualSide,
                pvpPetToVisualSprite(incoming),
                true,
                incoming.maxHp,
              );
            }
            if (!(await waitMs(160, runId))) return;
            continue;
          }

          if (beat.type === 'attack') {
            const attackerPet = getPetForSide(working, beat.attackerSide);
            const defenderPet = getPetForSide(working, beat.defenderSide);
            setNarration(beat.narration);

            const defDisplayId = defenderPet
              ? (defenderPet.displaySpeciesId ?? defenderPet.speciesId)
              : null;
            const defShiny = defenderPet ? isSpriteShiny(defenderPet) : false;

            const cue: V2BattleAttackCue = {
              attackerSide: beat.attackerSide,
              defenderSide: beat.defenderSide,
              attackerIsShiny: attackerPet ? isSpriteShiny(attackerPet) : false,
              defenderMaxHp: defenderPet?.maxHp,
              defenderHurtAssetPath: defDisplayId
                ? resolveSafeV2HurtAssetPath(defDisplayId, defShiny)
                : null,
              skill: beat.skill,
              damage: beat.damage,
              healAmount: beat.healAmount,
              isCrit: beat.isCrit,
              effectivenessTag: beat.effectivenessTag,
              effectivenessLabel: beat.effectivenessLabel,
              statDeltaSummary: beat.statDeltaSummary,
              statusApplied: beat.statusApplied ?? null,
            };

            if (beat.missed) {
              audio.playSfx('immune');
            } else if (beat.damage > 0) {
              audio.playSfx('attack');
            } else if (beat.healAmount > 0) {
              audio.playSfx('heal');
            } else {
              audio.playSfx('buff');
            }

            await ctrl.playAttack(cue, () => {
              if (animRunIdRef.current !== runId) return;
              if (beat.impactNarration) setNarration(beat.impactNarration);
              let next = working;
              if (beat.damage > 0) {
                next = applyVisualHpDelta(next, beat.defenderSide, -beat.damage);
                if (beat.isCrit) {
                  audio.playSfx('hitstopBoom');
                  audio.playSfx('crit');
                } else if (beat.effectivenessTag === 'strong') {
                  audio.playSfx('superEffective');
                } else if (beat.effectivenessTag === 'immune') {
                  audio.playSfx('immune');
                } else {
                  audio.playSfx('hit');
                }
              }
              if (beat.healAmount > 0) {
                next = applyVisualHpDelta(next, beat.attackerSide, beat.healAmount);
                audio.playSfx('heal');
              }
              if (next !== working) commitWorking(next);
            });

            if (animRunIdRef.current !== runId) return;
            // Sync hurt pose if defender survived in low-HP range
            const postDef = getPetForSide(working, beat.defenderSide);
            if (postDef && postDef.hp > 0) {
              void ctrl.syncFighter(
                beat.defenderSide,
                pvpPetToVisualSprite(postDef),
                false,
                postDef.maxHp,
              );
            }
            if (!(await waitMs(120, runId))) return;
            continue;
          }

          if (beat.type === 'faint') {
            setNarration(beat.text);
            commitWorking(applyVisualFaint(working, beat.visualSide));
            audio.playSfx('hitstopBoom');
            await ctrl.playFaint(beat.visualSide);
            if (!(await waitMs(180, runId))) return;
            continue;
          }

          if (beat.type === 'status_tick') {
            setNarration(beat.text);
            const delta = beat.heal > 0 ? beat.heal : -beat.damage;
            if (delta !== 0) {
              commitWorking(applyVisualHpDelta(working, beat.visualSide, delta));
              if (beat.damage > 0) {
                triggerWingHitShake(beat.visualSide, false);
                audio.playSfx('hit');
              } else {
                audio.playSfx('heal');
              }
            }
            if (!(await waitMs(320, runId))) return;
            continue;
          }

          setNarration(beat.text);
          if (!(await waitMs(280, runId))) return;
        }
      } finally {
        if (animRunIdRef.current === runId) {
          const finalSnap = latestSnapshotRef.current;
          displaySnapshotRef.current = finalSnap;
          setDisplaySnapshot(finalSnap);
          animatingRef.current = false;
          setAnimating(false);
          setNarration(null);

          const selfPub = finalSnap.yourSide === 'p1'
            ? finalSnap.p1
            : finalSnap.p2;
          const oppPub = finalSnap.yourSide === 'p1'
            ? finalSnap.p2
            : finalSnap.p1;
          const sp = finalSnap.yourParty[selfPub.active.activeIndex];
          const op = oppPub.party[oppPub.active.activeIndex];
          if (sp && !sp.fainted) {
            void ctrl.syncFighter('player', pvpPetToVisualSprite(sp), false, sp.maxHp);
          }
          if (op && !op.fainted) {
            void ctrl.syncFighter('enemy', pvpPetToVisualSprite(op), false, op.maxHp);
          }
          if (
            finalSnap.phase === 'active' &&
            !selfPub.submittedAction &&
            !oppPub.party[oppPub.active.activeIndex]?.fainted
          ) {
            audio.playSfx('turnBanner');
            ctrl.playTurnBanner('轮到你啦！');
          }
        }
      }
    };

    void run();
  }, [clearWaitTimers, lastTurnResolution, snapshot, stageStatus, triggerWingHitShake, waitMs]);

  // If a reconnect snapshot arrives while animating, cancel stale animation and snap immediately
  useEffect(() => {
    if (lastTurnResolution === null && animatingRef.current) {
      animRunIdRef.current += 1;
      clearWaitTimers();
      displaySnapshotRef.current = snapshot;
      setDisplaySnapshot(snapshot);
      animatingRef.current = false;
      setAnimating(false);
      setNarration(null);
    }
  }, [clearWaitTimers, lastTurnResolution, snapshot]);

  // Keep local countdown ticking once per second
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const now = Date.now();
      setNowTick((prev) => (Math.floor(prev / 1000) === Math.floor(now / 1000) ? prev : now));
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (snapshot.mustSwitch) {
      setDeckTab('switch');
    } else {
      setDeckTab('skill');
    }
    setConfirmForfeit(false);
  }, [snapshot.mustSwitch, snapshot.turn]);

  useEffect(() => {
    if (showLogDrawer) {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [showLogDrawer, battleLog.length]);

  // Reveal match-end fanfare AFTER final hit animation finishes
  const showMatchEnd = Boolean(lastMatchEnd && !animating);
  const selfUserId = (snapshot.yourSide === 'p1' ? snapshot.p1 : snapshot.p2).userId;
  useEffect(() => {
    if (!showMatchEnd || !lastMatchEnd) return;
    const key = `${lastMatchEnd.roomId}:${lastMatchEnd.turns}`;
    if (playedMatchEndRef.current === key) return;
    playedMatchEndRef.current = key;
    if (lastMatchEnd.winnerUserId === selfUserId) {
      audio.playSfx('victoryFanfare');
    } else if (lastMatchEnd.winnerUserId === null) {
      audio.playSfx('questUnlock');
    } else {
      audio.playSfx('errorBuzz');
    }
  }, [lastMatchEnd, selfUserId, showMatchEnd]);

  // Visual values come from `displaySnapshot` (staged HP/active pet); input lock comes from authoritative `snapshot`
  const visSelfPub: PvpPlayerSnapshot =
    displaySnapshot.yourSide === 'p1' ? displaySnapshot.p1 : displaySnapshot.p2;
  const visOppPub: PvpPlayerSnapshot =
    displaySnapshot.yourSide === 'p1' ? displaySnapshot.p2 : displaySnapshot.p1;
  const visSelfActive = displaySnapshot.yourParty[visSelfPub.active.activeIndex];
  const visOppActive = visOppPub.party[visOppPub.active.activeIndex];

  const authSelfPub = snapshot.yourSide === 'p1' ? snapshot.p1 : snapshot.p2;
  const authOppPub = snapshot.yourSide === 'p1' ? snapshot.p2 : snapshot.p1;
  const authSelfActive = snapshot.yourParty[authSelfPub.active.activeIndex];
  const authOppActive = authOppPub.party[authOppPub.active.activeIndex];

  const isMatchFinished = snapshot.phase !== 'active' || lastMatchEnd !== null;
  const waitingOppSwitch = Boolean(
    !isMatchFinished && authOppActive?.fainted && !snapshot.mustSwitch,
  );
  const hasSubmittedThisTurn =
    authSelfPub.submittedAction ||
    (pendingAction !== null && pendingAction.turn === snapshot.turn);
  const allZeroPp = useMemo(
    () => Boolean(authSelfActive && authSelfActive.skills.every((s) => s.pp <= 0)),
    [authSelfActive],
  );
  const isActionDisabled =
    stageStatus !== 'ready' ||
    animating ||
    snapshot.phase !== 'active' ||
    connectionStatus !== 'connected' ||
    hasSubmittedThisTurn ||
    waitingOppSwitch;

  // Close forfeit confirm or log drawer before PvpArenaModal's battle Escape handler (priority 76)
  useV2EscapeHatch('pvp-battle-v2-overlay', confirmForfeit || showLogDrawer, () => {
    if (confirmForfeit) setConfirmForfeit(false);
    else if (showLogDrawer) setShowLogDrawer(false);
  }, 82);

  // Keyboard shortcuts: 1-4 skills, Escape closes forfeit confirm / log drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || typeof e.key !== 'string') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key === 'Escape') {
        if (confirmForfeit) {
          e.preventDefault();
          e.stopPropagation();
          setConfirmForfeit(false);
          return;
        }
        if (showLogDrawer) {
          e.preventDefault();
          e.stopPropagation();
          setShowLogDrawer(false);
        }
        return;
      }

      if (
        !isActionDisabled &&
        !snapshot.mustSwitch &&
        deckTab === 'skill' &&
        authSelfActive &&
        (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')
      ) {
        const idx = Number(e.key) - 1;
        const sk = authSelfActive.skills[idx];
        if (!sk) return;
        if (sk.pp <= 0 && !allZeroPp) return;
        e.preventDefault();
        audio.playSfx('cardSnap');
        onAction('skill', idx);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    allZeroPp,
    authSelfActive,
    confirmForfeit,
    deckTab,
    isActionDisabled,
    onAction,
    showLogDrawer,
    snapshot.mustSwitch,
  ]);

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
      hexForfeit: assetUrl('./assets/v2/battle/hex_forfeit.png'),
    }),
    [],
  );

  const serverNow = nowTick + serverTimeOffsetMs;
  const turnRemainMs =
    snapshot.phase === 'active' ? Math.max(0, snapshot.turnDeadlineAt - serverNow) : 0;
  const turnRemainSec = Math.min(Math.ceil(PVP_TURN_TIMEOUT_MS / 1000), Math.ceil(turnRemainMs / 1000));
  const oppDcRemainSec =
    opponentDisconnectedUntil !== null
      ? Math.max(0, Math.ceil((opponentDisconnectedUntil - serverNow) / 1000))
      : null;

  const chosenWaitingText = useMemo(() => {
    if (isMatchFinished) return '本场对决已结束，可查看上方战果或打开右侧战况记录。';
    if (waitingOppSwitch) return '对手的精灵倒下了，正在等待对手派出下一位伙伴…';
    if (pendingAction && pendingAction.turn === snapshot.turn) {
      if (pendingAction.action === 'skill' && authSelfActive) {
        const sk = authSelfActive.skills[pendingAction.index];
        const label = allZeroPp ? '全力挣扎' : sk?.name ?? '招式';
        return `已选择【${label}】，等待对手出招…`;
      }
      if (pendingAction.action === 'switch') {
        const target = snapshot.yourParty[pendingAction.index];
        const label = target ? target.nickname || getSpecies(target.speciesId).name : '伙伴';
        return `准备换上【${label}】，等待对手行动…`;
      }
    }
    return '指令已发出，等待对手出招…';
  }, [
    allZeroPp,
    authSelfActive,
    isMatchFinished,
    pendingAction,
    snapshot.turn,
    snapshot.yourParty,
    waitingOppSwitch,
  ]);

  const weatherMedallionPath = resolveWeatherMedallionPath(displaySnapshot.weather);
  const weatherMedallionSrc = useMemo(
    () => (weatherMedallionPath ? assetUrl(weatherMedallionPath) : null),
    [weatherMedallionPath],
  );

  const pHpPct = visSelfActive
    ? Math.max(0, Math.min(100, (visSelfActive.hp / Math.max(1, visSelfActive.maxHp)) * 100))
    : 0;
  const eHpPct = visOppActive
    ? Math.max(0, Math.min(100, (visOppActive.hp / Math.max(1, visOppActive.maxHp)) * 100))
    : 0;

  const oppTypes: readonly ElementType[] = visOppActive?.types ?? [];
  const modeBadgeLabel = snapshot.mode === 'ranked_fair' ? '排位' : '友谊';
  const showNarration = animating || narration !== null;
  const showWaiting = !showNarration && (isMatchFinished || hasSubmittedThisTurn || waitingOppSwitch);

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

  const renderBalls = (party: readonly PvpPetSnapshot[], activeIndex: number, label: string) => (
    <BattleSunnyPill className="v2-bat-balls-pill">
      <div className="v2-bat-balls-row" aria-label={label}>
        {party.map((pet, idx) => {
          const fainted = pet.fainted || pet.hp <= 0;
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

  const renderStatusCluster = (pub: PvpPlayerSnapshot, activePet: PvpPetSnapshot | undefined, isEnemy: boolean) => {
    const stageKeys = BATTLE_STATS.filter((k) => pub.active.stages[k] !== 0);
    const hasStatus = Boolean(activePet && activePet.status !== 'none');
    return (
      <div className={`v2-bat-status-cluster${isEnemy ? ' v2-bat-status-cluster--enemy' : ''}`}>
        <span className={`v2-bat-pvp-trainer-pill${isEnemy ? ' v2-bat-pvp-trainer-pill--opp' : ''}`}>
          {isEnemy && pub.isBot && (
            <span className="v2-bat-pvp-bot-chip">
              {pub.isTownMirror || snapshot.isTownMirror ? '【城镇留影】' : '【镜像AI】'}
            </span>
          )}
          {isEnemy
            ? pub.isBot
              ? stripBotPrefix(pub.nickname)
              : `对手 · ${pub.nickname}`
            : `我方 · ${pub.nickname}`}
          {(isEnemy ? authOppPub.submittedAction : hasSubmittedThisTurn) && (
            <span className="v2-bat-pvp-ready-tag">已就绪</span>
          )}
        </span>
        {hasStatus && activePet && activePet.status !== 'none' && (
          <div className="v2-bat-status-plaque" role="status">
            <img
              src={assetUrl(resolveStatusPlatePath(activePet.status))}
              alt=""
              className="v2-bat-status-plaque-img"
            />
            <span className="v2-bat-status-plaque-text">{STATUS_META[activePet.status].label}</span>
          </div>
        )}
        {pub.active.shield && (
          <span className="v2-bat-pvp-shield-tag">
            {formatShieldLabel(pub.active.shield.kind)} {pub.active.shield.turnsLeft}回
          </span>
        )}
        {stageKeys.map((k) => {
          const v = pub.active.stages[k];
          const up = v > 0;
          return (
            <div key={k} className="v2-bat-stat-badge">
              <img src={up ? art.statUp : art.statDown} alt="" className="v2-bat-stat-icon" />
              <span className={`v2-bat-stat-text ${up ? 'v2-bat-stat-text--up' : 'v2-bat-stat-text--down'}`}>
                {PVP_BATTLE_STAT_SHORT[k]}
                {up ? `+${v}` : v}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  const resultState = useMemo(() => {
    if (!lastMatchEnd) return null;
    const isDraw = lastMatchEnd.winnerUserId === null;
    const isWinner = lastMatchEnd.winnerUserId === selfUserId;
    return { isDraw, isWinner };
  }, [lastMatchEnd, selfUserId]);

  const selfName = visSelfActive ? visSelfActive.nickname || getSpecies(visSelfActive.speciesId).name : '—';
  const oppName = visOppActive ? visOppActive.nickname || getSpecies(visOppActive.speciesId).name : '—';

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        zIndex: 110,
        userSelect: 'none',
        fontFamily:
          "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, -apple-system, sans-serif",
        color: '#f6efe2',
        background: '#101624',
      }}
      data-v2-root="1"
      data-v2-pvp-battle="1"
    >
      <div
        className="v2-stage"
        style={V2_PVP_EMBEDDED_STAGE_STYLE}
        aria-label="新版高清竞技场对战画面"
      >
        <div
          className="v2-bat-root"
          role="region"
          aria-label="趣丸竞技场对战画面"
          data-v2-screen="battle_pvp"
          data-v2-stage-status={stageStatus}
          data-v2-turn={displaySnapshot.turn}
        >
          <div ref={pixiHostRef} className="v2-bat-pixi" />

          {/* Top Symmetric Hand-Painted Metallic Dual HP HUD */}
          <div className="v2-bat-top">
            {/* Left Wing: Self */}
            <div className="v2-bat-wing-wrap v2-bat-wing-wrap--player">
              <div ref={playerWingRef} className="v2-bat-wing-frame">
                <div className="v2-bat-hp-window v2-bat-hp-window--player">
                  <div className="v2-bat-hp-chase" style={{ width: `${pHpPct}%` }} />
                  <div
                    className={`v2-bat-hp-fill v2-bat-hp-fill--${getHpTier(visSelfActive?.hp ?? 0, visSelfActive?.maxHp ?? 1)}`}
                    style={{ width: `${pHpPct}%` }}
                  />
                </div>
                <img src={art.wingPlayer} alt="" className="v2-bat-wing-img" />

                {visSelfActive && (
                  <>
                    <div className="v2-bat-tab-socket v2-bat-tab-socket--player">
                      <span className="v2-bat-lv">Lv.{visSelfActive.level}</span>
                      <span
                        className={`v2-bat-gender ${visSelfActive.gender === 'F' ? 'v2-bat-gender--f' : 'v2-bat-gender--m'}`}
                      >
                        {visSelfActive.gender === 'F' ? '♀' : '♂'}
                      </span>
                    </div>

                    <div className="v2-bat-wing-badges v2-bat-wing-badges--player">
                      <div className="v2-bat-el-orbs v2-bat-el-orbs--player">
                        {visSelfActive.types.map((t) => (
                          <span key={t} className="v2-bat-el-orb">
                            <img
                              src={assetUrl(`./assets/v2/battle/el_orb_${resolvePlateFamily(t)}.png`)}
                              alt=""
                              className="v2-bat-el-orb-img"
                            />
                            <span className="v2-bat-el-orb-char">{t.slice(0, 1)}</span>
                          </span>
                        ))}
                      </div>
                      <div className="v2-bat-stars-anchor v2-bat-stars-anchor--player">
                        <div className="v2-bat-stars-row" data-v2-crowns={visSelfActive.crownGrade}>
                          <CrownStripV2
                            quality={visSelfActive.crownGrade}
                            isShiny={isSpriteShiny(visSelfActive)}
                            size={19}
                            showEmpty={false}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="v2-bat-name-socket v2-bat-name-socket--player">{selfName}</div>
                    <div className="v2-bat-hp-num v2-bat-hp-num--player" data-v2-hp="player">
                      {visSelfActive.hp} / {visSelfActive.maxHp}
                    </div>
                  </>
                )}
              </div>

              <div className="v2-bat-sub-row v2-bat-sub-row--player">
                {renderBalls(visSelfPub.party, visSelfPub.active.activeIndex, '我方队伍状态')}
                {renderStatusCluster(visSelfPub, visSelfActive, false)}
              </div>

              {/* Authoritative EV-Boosted Live Stat Pill Strip (LIVE-#47) — sits in flex flow below sub-row */}
              {visSelfActive && (
                <div className="v2-bat-pvp-stats" data-testid="pvp-live-stats">
                  <span className="v2-bat-pvp-stats-nature">
                    {visSelfActive.nature} ({formatPvpNatureDelta(visSelfActive.nature)})
                  </span>
                  <span className="v2-bat-pvp-stats-kv">
                    <span className="v2-bat-pvp-stats-k">体</span>
                    <span>{visSelfActive.stats.hp}</span>
                  </span>
                  <span className="v2-bat-pvp-stats-kv">
                    <span className="v2-bat-pvp-stats-k">攻</span>
                    <span>{visSelfActive.stats.atk}</span>
                  </span>
                  <span className="v2-bat-pvp-stats-kv">
                    <span className="v2-bat-pvp-stats-k">防</span>
                    <span>{visSelfActive.stats.def}</span>
                  </span>
                  <span className="v2-bat-pvp-stats-kv">
                    <span className="v2-bat-pvp-stats-k">特攻</span>
                    <span>{visSelfActive.stats.spatk}</span>
                  </span>
                  <span className="v2-bat-pvp-stats-kv">
                    <span className="v2-bat-pvp-stats-k">特防</span>
                    <span>{visSelfActive.stats.spdef}</span>
                  </span>
                  <span className="v2-bat-pvp-stats-kv">
                    <span className="v2-bat-pvp-stats-k">速</span>
                    <span>{visSelfActive.stats.spd}</span>
                  </span>
                </div>
              )}
            </div>

            {/* Center Crest: Weather + Speed Toggle + Comic PVP Timer + Round Pill */}
            <div className="v2-bat-center-crest">
              {weatherMedallionSrc && displaySnapshot.weather !== 'clear' && (
                <div
                  className="v2-bat-weather-crest"
                  onMouseEnter={() => setHoveredWeather(true)}
                  onMouseLeave={() => setHoveredWeather(false)}
                >
                  <img src={weatherMedallionSrc} alt="" className="v2-bat-weather-img" />
                  <BattleSunnyPill className="v2-bat-weather-pill">
                    <span className="v2-bat-weather-name">
                      {WEATHER_META[displaySnapshot.weather].label}
                    </span>
                  </BattleSunnyPill>
                  {hoveredWeather && (
                    <div
                      className="v2-bat-weather-tip"
                      role="tooltip"
                      style={getSunnyTile9SliceStyle(14, 12)}
                    >
                      <div className="v2-bat-weather-tip-body">
                        <strong>{WEATHER_META[displaySnapshot.weather].label}</strong>
                        <span>{WEATHER_META[displaySnapshot.weather].effectTip}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <BattleSunnyPill className="v2-bat-pvp-round-pill">
                第{displaySnapshot.turn}回合 · {modeBadgeLabel}
              </BattleSunnyPill>

              <button
                type="button"
                className="v2-bat-speed"
                aria-label="切换战斗倍速"
                aria-pressed={speed > 1}
                onClick={() => {
                  const next = cycleBattleSpeed(speedRef.current);
                  speedRef.current = next;
                  rememberBattleSpeed(next);
                  setSpeed(next);
                  audio.playSfx('click');
                }}
              >
                <BattleSunnyPill className="v2-bat-speed-pill">{speed}×</BattleSunnyPill>
              </button>

              {snapshot.phase === 'active' && (
                <div
                  className={`v2-bat-pvp-numeral${turnRemainSec <= 5 ? ' v2-bat-pvp-numeral--urgent' : ''}`}
                  aria-label="回合倒计时"
                >
                  {turnRemainSec}
                </div>
              )}

              {snapshot.phase === 'active' && (
                <button
                  type="button"
                  className="v2-bat-pvp-resync-btn"
                  aria-label="重新同步战况"
                  onClick={() => {
                    audio.playSfx('click');
                    onReconnect();
                  }}
                >
                  同步
                </button>
              )}

              {snapshot.roomCode && (
                <div className="v2-bat-pvp-room-tag" aria-label="对战房间号">
                  房号 {snapshot.roomCode}
                </div>
              )}
              {snapshot.isBotMatch && (
                <div className="v2-bat-pvp-bot-tag" aria-label={snapshot.isTownMirror ? '城镇留影切磋' : '镜像AI对局'}>
                  {snapshot.isTownMirror
                    ? `【城镇留影】${snapshot.mirrorRule === 'fair_100' ? '公平 100 级' : '原等级切磋'}`
                    : `【镜像AI】${formatBotDifficultyLabel(snapshot.botDifficulty)}`}
                </div>
              )}
            </div>

            {/* Right Wing: Opponent */}
            <div className="v2-bat-wing-wrap v2-bat-wing-wrap--enemy">
              <div ref={enemyWingRef} className="v2-bat-wing-frame">
                <div className="v2-bat-hp-window v2-bat-hp-window--enemy">
                  <div className="v2-bat-hp-chase" style={{ width: `${eHpPct}%` }} />
                  <div
                    className={`v2-bat-hp-fill v2-bat-hp-fill--${getHpTier(visOppActive?.hp ?? 0, visOppActive?.maxHp ?? 1)}`}
                    style={{ width: `${eHpPct}%` }}
                  />
                </div>
                <img src={art.wingEnemy} alt="" className="v2-bat-wing-img" />

                {visOppActive && (
                  <>
                    <div className="v2-bat-tab-socket v2-bat-tab-socket--enemy">
                      <span
                        className={`v2-bat-gender ${visOppActive.gender === 'F' ? 'v2-bat-gender--f' : 'v2-bat-gender--m'}`}
                      >
                        {visOppActive.gender === 'F' ? '♀' : '♂'}
                      </span>
                      <span className="v2-bat-lv">Lv.{visOppActive.level}</span>
                    </div>

                    <div className="v2-bat-wing-badges v2-bat-wing-badges--enemy">
                      <div className="v2-bat-el-orbs v2-bat-el-orbs--enemy">
                        {visOppActive.types.map((t) => (
                          <span key={t} className="v2-bat-el-orb">
                            <img
                              src={assetUrl(`./assets/v2/battle/el_orb_${resolvePlateFamily(t)}.png`)}
                              alt=""
                              className="v2-bat-el-orb-img"
                            />
                            <span className="v2-bat-el-orb-char">{t.slice(0, 1)}</span>
                          </span>
                        ))}
                      </div>
                      <div className="v2-bat-stars-anchor v2-bat-stars-anchor--enemy">
                        <div className="v2-bat-stars-row" data-v2-crowns={visOppActive.crownGrade}>
                          <CrownStripV2
                            quality={visOppActive.crownGrade}
                            isShiny={isSpriteShiny(visOppActive)}
                            size={19}
                            showEmpty={false}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="v2-bat-name-socket v2-bat-name-socket--enemy">{oppName}</div>
                    <div className="v2-bat-hp-num v2-bat-hp-num--enemy" data-v2-hp="enemy">
                      {visOppActive.hp} / {visOppActive.maxHp}
                    </div>
                  </>
                )}
              </div>

              <div className="v2-bat-sub-row v2-bat-sub-row--enemy">
                {renderBalls(visOppPub.party, visOppPub.active.activeIndex, '对手队伍状态')}
                {renderStatusCluster(visOppPub, visOppActive, true)}
              </div>
            </div>
          </div>

          {/* Reconnect / Opponent Disconnect / Error Floating Alerts */}
          {(connectionStatus !== 'connected' || oppDcRemainSec !== null || errorMessage) && (
            <div className="v2-bat-pvp-alerts">
              {connectionStatus !== 'connected' && snapshot.phase === 'active' && (
                <div className="v2-bat-pvp-alert-bar" role="status">
                  <span>网络暂时断开了，正在自动重连（30 秒内可回到本回合）…</span>
                  <button
                    type="button"
                    className="v2-bat-pvp-alert-btn"
                    onClick={() => {
                      audio.playSfx('click');
                      onReconnect();
                    }}
                  >
                    重新同步
                  </button>
                </div>
              )}
              {oppDcRemainSec !== null && snapshot.phase === 'active' && (
                <div className="v2-bat-pvp-alert-bar" role="status">
                  <span>对手暂时掉线，等待重连中（还剩 {oppDcRemainSec} 秒）</span>
                </div>
              )}
              {errorMessage && (
                <div className="v2-bat-pvp-alert-bar v2-bat-pvp-alert-bar--error" role="alert">
                  <span>{errorMessage}</span>
                  {onClearError && (
                    <button
                      type="button"
                      className="v2-bat-pvp-alert-btn"
                      onClick={() => {
                        audio.playSfx('click');
                        onClearError();
                      }}
                    >
                      知道了
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Expandable Turn History Drawer */}
          {showLogDrawer && (
            <div className="v2-bat-pvp-log-drawer" role="region" aria-label="本场战况记录">
              <div className="v2-bat-pvp-log-head">
                <span>本场战况记录</span>
                <button
                  type="button"
                  className="v2-bat-pvp-alert-btn"
                  onClick={() => setShowLogDrawer(false)}
                >
                  收起
                </button>
              </div>
              <div className="v2-bat-pvp-log-list" aria-live="polite">
                {battleLog.map((item) => {
                  const mod =
                    item.kind === 'turn_header'
                      ? ' v2-bat-pvp-log-line--turn'
                      : item.kind === 'damage' || item.kind === 'faint'
                        ? ' v2-bat-pvp-log-line--dmg'
                        : item.kind === 'heal'
                          ? ' v2-bat-pvp-log-line--heal'
                          : '';
                  return (
                    <div key={item.id} className={`v2-bat-pvp-log-line${mod}`}>
                      {item.text}
                    </div>
                  );
                })}
                <div ref={logEndRef} />
              </div>
            </div>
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
                  </div>
                ) : showWaiting ? (
                  <div className="v2-bat-narration-wrap v2-bat-pvp-wait-banner" role="status" aria-live="polite">
                    <img src={art.narrationBanner} alt="" className="v2-bat-narration-img" />
                    <div className="v2-bat-narration-text">{chosenWaitingText}</div>
                  </div>
                ) : !snapshot.mustSwitch && deckTab === 'skill' && authSelfActive ? (
                  <div className="v2-bat-skills-grid" role="group" aria-label="技能指令">
                    {authSelfActive.skills.slice(0, 4).map((sk, idx) => {
                      const fullDef = getSkill(sk.id);
                      const noPp = sk.pp <= 0 && !allZeroPp;
                      const isDamaging = sk.category === '物理' || sk.category === '特殊';
                      const eff =
                        !allZeroPp && isDamaging && oppTypes.length > 0
                          ? getTypeEffectiveness(sk.type, oppTypes)
                          : { mult: 1, immune: false, tag: 'normal' as const, label: '' };
                      const fam = resolvePlateFamily(sk.type);
                      const plateSrc = assetUrl(`./assets/v2/battle/skill_plate_${fam}.png`);
                      const isHovered = hoveredSkillIdx === idx;
                      const disabled = isActionDisabled || noPp;
                      const powerDisplay = allZeroPp
                        ? '50'
                        : sk.power > 0
                          ? String(sk.power)
                          : fullDef.halfHp
                            ? '半血'
                            : fullDef.counter
                              ? '反击'
                              : fullDef.fixedDamage
                                ? String(fullDef.fixedDamage)
                                : '—';

                      return (
                        <div key={`${sk.id}_${idx}`} className="v2-bat-skill-wrap">
                          {eff.tag !== 'normal' && renderEffShield(eff.tag)}

                          <button
                            type="button"
                            className={`v2-bat-skill-btn${isHovered && !disabled ? ' v2-bat-skill-btn--lit' : ''}${fam === 'gold' ? ' v2-bat-skill-btn--gold-plate' : ''}`}
                            data-v2-skill={sk.id}
                            disabled={disabled}
                            onMouseEnter={() => {
                              audio.playSfx('uiHover');
                              setHoveredSkillIdx(idx);
                            }}
                            onMouseLeave={() => setHoveredSkillIdx((cur) => (cur === idx ? null : cur))}
                            onFocus={() => setHoveredSkillIdx(idx)}
                            onBlur={() => setHoveredSkillIdx((cur) => (cur === idx ? null : cur))}
                            onClick={() => {
                              audio.playSfx('cardSnap');
                              onAction('skill', idx);
                            }}
                          >
                            <img src={plateSrc} alt="" className="v2-bat-skill-plate-img" />
                            <div className="v2-bat-skill-orb-col">
                              <span className="v2-bat-skill-el-char">{sk.type.slice(0, 1)}</span>
                              <span className="v2-bat-skill-cat">{sk.category}</span>
                            </div>
                            <div className="v2-bat-skill-info-col">
                              <span className="v2-bat-skill-name">
                                {allZeroPp ? '全力挣扎' : sk.name}
                              </span>
                              <div className="v2-bat-skill-stat-row">
                                <span className="v2-bat-skill-k">威力</span>
                                <span className="v2-bat-skill-v">{powerDisplay}</span>
                              </div>
                              <div className="v2-bat-skill-stat-row">
                                <span className="v2-bat-skill-k">PP</span>
                                <span className={`v2-bat-skill-v${sk.pp <= 2 ? ' v2-bat-skill-pp--low' : ''}`}>
                                  {sk.pp}/{sk.maxPp}
                                </span>
                              </div>
                            </div>
                          </button>

                          {isHovered && (
                            <div
                              className="v2-bat-skill-tip"
                              role="tooltip"
                              style={getSunnyTile9SliceStyle(14, 12)}
                            >
                              <div className="v2-bat-skill-tip-inner">
                                <div className="v2-bat-skill-tip-head">
                                  <span className="v2-bat-skill-tip-name">
                                    {allZeroPp ? '全力挣扎' : sk.name}
                                  </span>
                                  <span className="v2-bat-skill-tip-cat">
                                    {sk.type}系 · {sk.category}
                                  </span>
                                </div>
                                <p className="v2-bat-skill-tip-desc">{fullDef.description}</p>
                                {eff.label && <div className="v2-bat-skill-tip-eff">{eff.label}</div>}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="v2-bat-party-grid" role="group" aria-label="切换出战精灵">
                    {snapshot.yourParty.map((pet, idx) => {
                      const petName = pet.nickname || getSpecies(pet.speciesId).name;
                      const isActive = idx === authSelfPub.active.activeIndex && !pet.fainted;
                      const fainted = pet.fainted || pet.hp <= 0;
                      const isCounter = !isActive && !fainted && hasStrongMove(pet, oppTypes);
                      const hpPct = Math.round((pet.hp / Math.max(1, pet.maxHp)) * 100);
                      const hpTier = getHpTier(pet.hp, pet.maxHp);

                      return (
                        <button
                          key={pet.uid}
                          type="button"
                          data-v2-switch-idx={idx}
                          className={`v2-bat-pet-slot${isActive ? ' v2-bat-pet-slot--active' : ''}${fainted ? ' v2-bat-pet-slot--fainted' : ''}`}
                          style={getSunnyTile9SliceStyle(10, 8)}
                          disabled={isActionDisabled || isActive || fainted}
                          onClick={() => {
                            audio.playSfx('cardSnap');
                            onAction('switch', idx);
                          }}
                        >
                          <div className="v2-bat-pet-card-body">
                            <div className="v2-bat-pet-portrait-well">
                              <span
                                className={`v2-bat-pet-stage-glow${isActive ? ' v2-bat-pet-stage-glow--active' : ''}`}
                                aria-hidden="true"
                              />
                              <PvpBenchPortrait pet={pet} />
                            </div>
                            <div className="v2-bat-pet-info-col">
                              <span className="v2-bat-pet-name">{petName}</span>
                              <span className="v2-bat-pet-lv">Lv.{pet.level}</span>
                              <div className="v2-bat-pet-hpbar">
                                <div
                                  className={`v2-bat-pet-hpfill v2-bat-hp-fill--${hpTier}`}
                                  style={{ width: `${hpPct}%` }}
                                />
                              </div>
                              <span className="v2-bat-pet-hpnum">
                                {fainted ? '已倒下' : `${pet.hp}/${pet.maxHp}`}
                              </span>
                            </div>
                          </div>

                          {isActive && (
                            <span className="v2-bat-pet-active-ribbon">
                              <img src={art.activeRibbon} alt="" className="v2-bat-pet-active-ribbon-img" />
                              <span className="v2-bat-pet-active-ribbon-text">出战</span>
                            </span>
                          )}
                          {isCounter && (
                            <span className="v2-bat-pet-counter-pos">{renderEffShield('strong', true)}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {snapshot.mustSwitch && !animating ? (
              <div className="v2-bat-replacement" role="status">
                <strong>下一位派谁？</strong>
                <span>选择替补伙伴继续对决</span>
              </div>
            ) : (
              <div className="v2-bat-hex-cluster" role="group" aria-label="战斗主操作">
                <button
                  type="button"
                  data-v2-hex="fight"
                  aria-label="出招"
                  className={`v2-bat-hex-btn v2-bat-hex-btn--fight${!snapshot.mustSwitch && deckTab === 'skill' ? ' v2-bat-hex-btn--active' : ''}`}
                  disabled={snapshot.phase !== 'active' || snapshot.mustSwitch || animating}
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    setConfirmForfeit(false);
                    setDeckTab('skill');
                  }}
                >
                  <img src={art.hexFight} alt="" className="v2-bat-hex-img" />
                  <span className="v2-bat-hex-label">出招</span>
                </button>

                <button
                  type="button"
                  data-v2-hex="log"
                  aria-label={`战况记录 (${battleLog.length})`}
                  aria-expanded={showLogDrawer}
                  className={`v2-bat-hex-btn v2-bat-hex-btn--bag${showLogDrawer ? ' v2-bat-hex-btn--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('pageTurn');
                    setShowLogDrawer((v) => !v);
                  }}
                >
                  <img src={art.hexBag} alt="" className="v2-bat-hex-img" />
                  <span className="v2-bat-hex-label">战况</span>
                </button>

                <button
                  type="button"
                  data-v2-hex="party"
                  aria-label="换精灵"
                  className={`v2-bat-hex-btn v2-bat-hex-btn--party${snapshot.mustSwitch || deckTab === 'switch' ? ' v2-bat-hex-btn--active' : ''}`}
                  disabled={snapshot.phase !== 'active' || animating}
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    setConfirmForfeit(false);
                    setHoveredSkillIdx(null);
                    setDeckTab('switch');
                  }}
                >
                  <img src={art.hexParty} alt="" className="v2-bat-hex-img" />
                  <span className="v2-bat-hex-label">精灵</span>
                </button>

                <button
                  type="button"
                  data-v2-hex="run"
                  aria-label={snapshot.phase === 'active' ? '认输' : snapshot.isTownMirror ? '返回城镇' : '返回竞技场'}
                  className="v2-bat-hex-btn v2-bat-hex-btn--run"
                  onClick={() => {
                    audio.playSfx('click');
                    if (snapshot.phase === 'active') {
                      setConfirmForfeit(true);
                    } else {
                      onReturnToLobby();
                    }
                  }}
                >
                  <img src={art.hexForfeit} alt="" className="v2-bat-hex-img" />
                  <span className="v2-bat-hex-label">{snapshot.phase === 'active' ? '认输' : '返回'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Forfeit Confirm Dialog (Matching V2 Battle Modal) */}
          {confirmForfeit && snapshot.phase === 'active' && (
            <div className="v2-bat-modal-backdrop" role="dialog" aria-modal="true" aria-label="确认认输">
              <div className="v2-bat-modal-shell">
                <div className="v2-bat-modal-ribbon" aria-hidden="true">
                  <img src={art.modalRibbon} alt="" className="v2-bat-modal-ribbon-img" />
                  <h3 className="v2-bat-modal-ribbon-title">确认认输退出对局？</h3>
                </div>
                <button
                  type="button"
                  className="v2-bat-modal-close"
                  aria-label="取消并继续战斗"
                  onClick={() => setConfirmForfeit(false)}
                >
                  <img src={art.closeRound} alt="" className="v2-bat-modal-close-img" />
                </button>
                <div className="v2-bat-modal-card" style={getSunnyTile9SliceStyle(20, 18)}>
                  <div className="v2-bat-modal-inner">
                    <div className="v2-bat-modal-lead">
                      <img src={art.hexForfeit} alt="" className="v2-bat-modal-emblem" />
                      <div className="v2-bat-modal-copy">
                        <p className="v2-bat-modal-body">认输将直接判定本局落败并结算竞技积分。</p>
                        <p className="v2-bat-modal-sub">确定要放弃当前竞技对局吗？</p>
                      </div>
                    </div>
                    <div className="v2-bat-modal-divider" aria-hidden="true" />
                    <div className="v2-bat-modal-actions">
                      <ActionPlateButton
                        tone="sapphire"
                        size="sm"
                        label="继续打"
                        onClick={() => {
                          audio.playSfx('cardSnap');
                          setConfirmForfeit(false);
                        }}
                      />
                      <ActionPlateButton
                        tone="crimson"
                        size="sm"
                        label="确认认输"
                        onClick={() => {
                          audio.playSfx('click');
                          setConfirmForfeit(false);
                          onAction('forfeit', 0);
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Match End Result Overlay (Deferred until final hit choreography completes) */}
          {showMatchEnd && lastMatchEnd && resultState && (
            <div className="v2-bat-modal-backdrop" role="status" aria-live="polite" aria-label="对战结算">
              <div className="v2-bat-modal-shell">
                <div className="v2-bat-modal-ribbon" aria-hidden="true">
                  <img src={art.modalRibbon} alt="" className="v2-bat-modal-ribbon-img" />
                  <h3 className="v2-bat-modal-ribbon-title">
                    {resultState.isDraw
                      ? '势均力敌 · 平局！'
                      : resultState.isWinner
                        ? '对战大胜利！'
                        : '惜败一局，加油！'}
                  </h3>
                </div>
                <div className="v2-bat-modal-card" style={getSunnyTile9SliceStyle(20, 18)}>
                  <div className="v2-bat-modal-inner">
                    <p className="v2-bat-modal-body">
                      {formatEndReason(lastMatchEnd.reason, resultState.isWinner, resultState.isDraw)}
                    </p>
                    {lastMatchEnd.isBotMatch && (
                      <div className="v2-bat-pvp-bot-summary" aria-label={lastMatchEnd.isTownMirror ? '城镇留影对手信息' : '镜像AI对手信息'}>
                        <span className="v2-bat-pvp-bot-chip">
                          {lastMatchEnd.isTownMirror ? '【城镇留影】' : '【镜像AI】'}
                        </span>
                        <span>
                          {lastMatchEnd.isTownMirror
                            ? `${lastMatchEnd.botSourceNickname ?? '训练师'} 的镜像 · ${lastMatchEnd.mirrorRule === 'fair_100' ? '公平 100 级同步' : '原等级切磋'}`
                            : `${lastMatchEnd.botSourceNickname ? `复制自 ${lastMatchEnd.botSourceNickname} 的阵容` : '联盟守门员'} · ${formatBotDifficultyLabel(lastMatchEnd.botDifficulty)}`}
                        </span>
                      </div>
                    )}
                    <div className="v2-bat-pvp-result-stats">
                      <div className="v2-bat-pvp-result-tile">
                        <span className="v2-bat-pvp-result-k">回合与用时</span>
                        <span className="v2-bat-pvp-result-v">
                          {lastMatchEnd.turns} 回合 · {formatDurationZh(lastMatchEnd.durationMs)}
                        </span>
                      </div>
                      <div className="v2-bat-pvp-result-tile">
                        <span className="v2-bat-pvp-result-k">
                          {lastMatchEnd.isTownMirror
                            ? '排位积分影响'
                            : lastMatchEnd.mode === 'ranked_fair'
                              ? `${lastMatchEnd.season} 排位积分`
                              : '友谊赛积分'}
                        </span>
                        <span
                          className={[
                            'v2-bat-pvp-result-v',
                            !lastMatchEnd.isTownMirror &&
                            !lastMatchEnd.isFriendRoom &&
                            lastMatchEnd.mode === 'ranked_fair' &&
                            lastMatchEnd.ratingDelta > 0
                              ? 'v2-bat-pvp-result-v--up'
                              : !lastMatchEnd.isTownMirror &&
                                  !lastMatchEnd.isFriendRoom &&
                                  lastMatchEnd.mode === 'ranked_fair' &&
                                  lastMatchEnd.ratingDelta < 0
                                ? 'v2-bat-pvp-result-v--down'
                                : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                        >
                          {lastMatchEnd.isTownMirror
                            ? '零排位分影响 (+0)'
                            : `${lastMatchEnd.ratingBefore} → ${lastMatchEnd.ratingAfter}${
                                lastMatchEnd.mode === 'casual_free'
                                  ? ' (不扣分)'
                                  : lastMatchEnd.isFriendRoom
                                    ? ' (不计分)'
                                    : ` (${lastMatchEnd.ratingDelta >= 0 ? `+${lastMatchEnd.ratingDelta}` : lastMatchEnd.ratingDelta})`
                              }`}
                        </span>
                      </div>
                    </div>
                    {lastMatchEnd.isTownMirror && lastMatchEnd.townMirrorReward && (
                      <p className="v2-bat-pvp-result-note" data-town-mirror-reward="1">
                        {formatTownMirrorRewardSummary(lastMatchEnd.townMirrorReward)}
                      </p>
                    )}
                    {lastMatchEnd.isTownMirror && !lastMatchEnd.townMirrorReward && lastMatchEnd.reason === 'forfeit' && (
                      <p className="v2-bat-pvp-result-note" data-town-mirror-reward="forfeit">
                        主动认输未发放本次鼓励奖励，不消耗今日留影切磋奖励次数
                      </p>
                    )}
                    {(() => {
                      const note = formatMatchRatingNote(lastMatchEnd);
                      return note ? <p className="v2-bat-pvp-result-note">{note}</p> : null;
                    })()}
                    <div className="v2-bat-modal-divider" aria-hidden="true" />
                    <div className="v2-bat-modal-actions">
                      {onPlayAgain && (
                        <ActionPlateButton
                          tone="gold"
                          size="sm"
                          label="再来一局！"
                          onClick={() => {
                            audio.playSfx('cardSnap');
                            onPlayAgain();
                          }}
                        />
                      )}
                      <ActionPlateButton
                        tone="sapphire"
                        size="sm"
                        label={lastMatchEnd.isTownMirror ? '返回城镇' : '返回竞技场'}
                        onClick={() => {
                          audio.playSfx('uiClose');
                          onReturnToLobby();
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Warm Loading Curtain while PixiJS Stage Boots */}
          {stageStatus === 'loading' && (
            <div className="v2-bat-loading-curtain" role="status" aria-live="polite">
              <div className="v2-bat-loading-inner">
                <div className="v2-bat-loading-title">趣丸竞技场 · 正在登台</div>
                <div className="v2-bat-loading-meta">
                  <span>{loadProgress.label}</span>
                  <strong>{loadProgress.percent}%</strong>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const PvpBattleV2: React.FC<PvpBattleV2Props> = (props) => (
  <PvpBattleV2ErrorBoundary onError={(reason) => props.onStageError?.(reason)}>
    <PvpBattleV2Inner {...props} />
  </PvpBattleV2ErrorBoundary>
);

export default PvpBattleV2;
