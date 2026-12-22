import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ALL_SKILLS, getSkill } from '../../data/skills.ts';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import {
  STATUS_META,
  TYPE_META,
  WEATHER_META,
  getTypeEffectiveness,
} from '../../data/typeChart.ts';
import { getNature } from '../../data/world.ts';
import type { BattleStatKey, ElementType, MusicTrackId, SkillDef } from '../../data/types.ts';
import { getDecodedImage, predecodeBatch, rememberDecodedImage } from '../../engine/assetCache.ts';
import { audio } from '../../engine/audio.ts';
import { isSpriteShiny } from '../../engine/core.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import {
  CrownStrip,
  GhibliEmptySlot,
  GhibliFrame,
  UiIcon,
} from '../../components/FlashChrome.tsx';
import { HandPaintedIcon, SpriteBallIcon, WeatherBadge } from '../../components/Icons.tsx';
import {
  ElementalVfxBurst,
  resolveElementalVfxFamily,
  type ElementalVfxFamily,
} from '../../components/battle/ElementalVfxBurst.tsx';
import { getBattleHurtPath } from '../../engine/battleSetup.ts';
import { resolveBattleSpriteFlip } from '../../v2/battle/battleTypes.ts';
import { useTraumaShake } from '../../components/battle/useTraumaShake.ts';
import { useV2EscapeHatch } from '../../v2/runtime/interactionGuards.ts';
import type { DamageTone } from '../../components/battle/types.ts';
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
} from './pvpClient.ts';
import {
  PVP_BATTLE_STAT_SHORT,
  formatBotDifficultyLabel,
  formatDurationZh,
  formatEndReason,
  formatMatchRatingNote,
  formatShieldLabel,
  formatTownMirrorRewardSummary,
  hpBarColor,
  stripBotPrefix,
} from './pvpCopy.ts';
import '../../styles/pvp-ghibli.css';
import '../../styles/battle-feel-2013.css';

export interface PvpBattleViewProps {
  snapshot: PvpBattleSnapshot;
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
}

const BATTLE_STATS: readonly BattleStatKey[] = ['atk', 'def', 'spatk', 'spdef', 'spd'];
const ARENA_BG_PATH = './assets/maps/battle_pvp_arena_ghibli.jpg';
const PVP_HIT = {
  self: { x: 316, y: 374 },
  opp: { x: 964, y: 374 },
} as const;

const SKILL_BY_NAME: ReadonlyMap<string, SkillDef> = new Map(
  ALL_SKILLS.map((sk) => [sk.name, sk]),
);

type PvpFighterPose = 'idle' | 'lunge' | 'cast' | 'hit';

interface PvpVfxBurstState {
  id: number;
  side: 'self' | 'opp';
  family: ElementalVfxFamily;
  color: string;
  accent: string;
  isCrit: boolean;
}

interface PvpFloatingPopup {
  id: number;
  side: 'self' | 'opp';
  text: string;
  badgeText?: string;
  tone: DamageTone;
  offsetX: number;
  offsetY: number;
}

function formatPvpNatureDelta(natureName: string): string {
  const nat = getNature(natureName);
  if (!nat.plus && !nat.minus) return '均衡';
  const plusTxt = nat.plus ? `+${PVP_BATTLE_STAT_SHORT[nat.plus]}` : '';
  const minusTxt = nat.minus ? `-${PVP_BATTLE_STAT_SHORT[nat.minus]}` : '';
  return [plusTxt, minusTxt].filter(Boolean).join('/');
}

const TypeBadge: React.FC<{ type: ElementType; size?: number; fontSize?: number }> = ({
  type,
  size = 22,
  fontSize,
}) => {
  const m = TYPE_META[type];
  return (
    <span
      title={m.fullName}
      className="pvp-gh-type-badge"
      style={{
        width: size,
        height: size,
        fontSize: fontSize ?? Math.max(12, Math.round(size * 0.54)),
        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 46%, ${m.border} 100%)`,
      }}
    >
      {m.short}
    </span>
  );
};

/** Hand-painted effectiveness shield badge (强 / 4×强 / 弱 / 1伤) matching BattleHudDeck */
const EffShieldBadge: React.FC<{ mult: number }> = ({ mult }) => {
  if (mult === 0) {
    return (
      <span
        data-eff-badge="immune"
        title="属性无效 · 固定造成 1 点伤害"
        className="pvp-gh-eff pvp-gh-eff--immune"
      >
        1伤
      </span>
    );
  }
  if (mult >= 2) {
    const isQuad = mult >= 4;
    return (
      <span
        data-eff-badge="strong"
        title={isQuad ? '4× 超级克制！' : '2× 属性克制！'}
        className="pvp-gh-eff"
        style={{
          width: isQuad ? 42 : 34,
          height: 32,
          filter: 'drop-shadow(0 2px 0 #1E0B03) drop-shadow(0 0 5px rgba(255, 112, 24, 0.7))',
        }}
      >
        <svg
          width="100%"
          height="100%"
          viewBox="0 0 34 32"
          aria-hidden="true"
          style={{ position: 'absolute', inset: 0 }}
        >
          <polygon
            points="17,1.5 32,11 28.5,30 5.5,30 2,11"
            fill="#EE3E0C"
            stroke="#1E0B03"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <polygon
            points="17,4.2 29.2,12 26.4,27.6 7.6,27.6 4.8,12"
            fill="none"
            stroke="#FFE875"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        <span className="pvp-gh-eff-txt" style={{ marginTop: 4, fontSize: isQuad ? 12 : 13 }}>
          {isQuad ? '4×强' : '强'}
        </span>
      </span>
    );
  }
  if (mult > 0 && mult < 1) {
    return (
      <span
        data-eff-badge="weak"
        title={mult <= 0.25 ? '0.25× 效果极微弱' : '0.5× 效果微弱'}
        className="pvp-gh-eff"
        style={{
          width: 34,
          height: 32,
          filter: 'drop-shadow(0 2px 0 #1E0B03)',
        }}
      >
        <svg
          width="100%"
          height="100%"
          viewBox="0 0 34 32"
          aria-hidden="true"
          style={{ position: 'absolute', inset: 0 }}
        >
          <polygon
            points="5.5,2 28.5,2 32,21 17,30.5 2,21"
            fill="#22C55E"
            stroke="#1E0B03"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <polygon
            points="7.6,4.4 26.4,4.4 29.2,20 17,27.8 4.8,20"
            fill="#15803D"
            fillOpacity="0.46"
            stroke="#BBF7D0"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        <span className="pvp-gh-eff-txt" style={{ marginBottom: 4, fontSize: 13 }}>
          弱
        </span>
      </span>
    );
  }
  return null;
};

/** 3D Grounded Glowing Colosseum Pedestal Ring beneath each PVP fighter */
const ArenaRuneRing: React.FC<{ isSelf: boolean }> = ({ isSelf }) => {
  const strokeMain = isSelf ? '#FFE47A' : '#8ADFFF';
  const strokeSoft = isSelf ? 'rgba(255, 244, 196, 0.44)' : 'rgba(204, 242, 255, 0.44)';
  const rimTop = isSelf ? 'rgba(255, 224, 126, 0.42)' : 'rgba(138, 220, 255, 0.38)';
  const rimBot = isSelf ? 'rgba(154, 96, 20, 0.62)' : 'rgba(22, 92, 148, 0.62)';
  const gradId = isSelf ? 'pvpPedRimSelf' : 'pvpPedRimOpp';
  return (
    <svg
      className="pvp-gh-rune-ring"
      viewBox="0 0 280 74"
      aria-hidden="true"
      style={{ width: 296, height: 74, bottom: -18 }}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={rimTop} />
          <stop offset="100%" stopColor={rimBot} />
        </linearGradient>
      </defs>
      {/* 3D Perspective lower bevel */}
      <ellipse cx="140" cy="41" rx="126" ry="24" fill={`url(#${gradId})`} stroke="#1E0B03" strokeOpacity="0.45" strokeWidth="1.8" />
      {/* Upper face luminous rune rings */}
      <ellipse cx="140" cy="35" rx="120" ry="21" fill="rgba(255,250,230,0.16)" stroke={strokeMain} strokeWidth="2.4" className="bf13-pedestal-glow-ring" />
      <ellipse cx="140" cy="35" rx="94" ry="15" fill="none" stroke={strokeSoft} strokeWidth="1.5" />
      <polygon points="140,12 146,18 140,22 134,18" fill={strokeMain} />
      <polygon points="140,58 146,52 140,48 134,52" fill={strokeMain} />
      <polygon points="16,35 26,31 32,35 26,39" fill={strokeMain} />
      <polygon points="264,35 254,31 248,35 254,39" fill={strokeMain} />
    </svg>
  );
};

const FighterSpriteImage: React.FC<{
  speciesId: string;
  isShiny: boolean;
  isLowHp: boolean;
  facingLeft: boolean;
  alt: string;
  className?: string;
  size?: number;
}> = ({ speciesId, isShiny, isLowHp, facingLeft, alt, className, size }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}:${isLowHp ? 1 : 0}`;
  const [hurtFailedKey, setHurtFailedKey] = useState<string | null>(null);
  const [shinyFailedKey, setShinyFailedKey] = useState<string | null>(null);
  const hurtFailed = hurtFailedKey === activeKey;
  const shinyFailed = shinyFailedKey === activeKey;

  const hurtPath = isLowHp && !hurtFailed ? getBattleHurtPath(speciesId, isShiny) : null;
  const rawPath = hurtPath ?? getSpriteAssetPath(speciesId, isShiny && !shinyFailed);
  const resolvedSrc = getDecodedImage(rawPath)?.currentSrc || assetUrl(rawPath);
  const shinyFilter = getSpriteShinyFilter(speciesId, isShiny, shinyFailed);
  const hurtDesat = isLowHp && !hurtPath ? 'saturate(0.86) brightness(0.95)' : undefined;
  const combinedFilter = [shinyFilter, hurtDesat].filter(Boolean).join(' ') || undefined;

  return (
    <img
      key={`${activeKey}:${hurtFailed ? 1 : 0}:${shinyFailed ? 1 : 0}`}
      src={resolvedSrc}
      alt={alt}
      draggable={false}
      className={className}
      onLoad={(e) => rememberDecodedImage(rawPath, e.currentTarget)}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (hurtPath && !hurtFailed) {
          setHurtFailedKey(activeKey);
          return;
        }
        if (isShiny && !shinyFailed) {
          setShinyFailedKey(activeKey);
        }
      }}
      style={{
        ...(size ? { width: size, height: size, objectFit: 'contain' as const } : {}),
        transform: facingLeft ? 'scaleX(-1)' : 'scaleX(1)',
        filter: combinedFilter,
      }}
    />
  );
};

const SideTopHud: React.FC<{
  player: PvpPlayerSnapshot;
  isSelf: boolean;
  readyFlag: boolean;
}> = ({ player, isSelf, readyFlag }) => {
  const activePet: PvpPetSnapshot | undefined = player.party[player.active.activeIndex];
  const displayId = activePet ? (activePet.displaySpeciesId ?? activePet.speciesId) : 'huoxintu';
  const activeShiny = activePet ? isSpriteShiny(activePet) : false;
  const petName = activePet
    ? activePet.nickname || getSpecies(activePet.speciesId).name
    : '无精灵';
  const hpRatio =
    activePet && activePet.maxHp > 0 ? Math.max(0, Math.min(1, activePet.hp / activePet.maxHp)) : 0;
  const statusInfo =
    activePet && activePet.status !== 'none' ? STATUS_META[activePet.status] : null;
  const stageKeys = BATTLE_STATS.filter((k) => player.active.stages[k] !== 0);

  const medallion = (
    <div className={`pvp-gh-medallion${isSelf ? '' : ' pvp-gh-medallion--opp'}`}>
      {activePet && (
        <FighterSpriteImage
          speciesId={displayId}
          isShiny={activeShiny}
          isLowHp={false}
          facingLeft={resolveBattleSpriteFlip(displayId, isSelf ? 'player' : 'enemy')}
          alt=""
          size={50}
        />
      )}
    </div>
  );

  const barColumn = (
    <div className="pvp-gh-hud-col">
      <div className={`pvp-gh-hud-meta${isSelf ? '' : ' pvp-gh-hud-meta--right'}`}>
        {isSelf ? (
          <>
            <span className="pvp-gh-trainer-tag" title={`${player.nickname} · 积分 ${player.rating}`}>
              我方 · {player.nickname}
            </span>
            {activePet && (
              <>
                <span className="pvp-gh-lv-text pvp-gh-num">Lv.{activePet.level}</span>
                <span
                  className="pvp-gh-stroke-sm"
                  style={{
                    fontSize: 15,
                    fontWeight: 900,
                    color: activePet.gender === 'F' ? '#FF82B2' : '#58E4FF',
                  }}
                >
                  {activePet.gender === 'F' ? '♀' : '♂'}
                </span>
                {activePet.types.map((t) => (
                  <TypeBadge key={t} type={t} size={22} fontSize={12.5} />
                ))}
                {activeShiny && <span className="pvp-gh-shiny-pill">异色</span>}
                <span style={{ marginLeft: 'auto', marginRight: 10 }}>
                  <CrownStrip quality={activePet.crownGrade} isShiny={activeShiny} size={13} showEmpty={false} />
                </span>
              </>
            )}
          </>
        ) : (
          <>
            {activePet && (
              <>
                <span style={{ marginRight: 'auto', marginLeft: 10 }}>
                  <CrownStrip quality={activePet.crownGrade} isShiny={activeShiny} size={13} showEmpty={false} />
                </span>
                {activeShiny && <span className="pvp-gh-shiny-pill">异色</span>}
                {activePet.types.map((t) => (
                  <TypeBadge key={t} type={t} size={22} fontSize={12.5} />
                ))}
                <span
                  className="pvp-gh-stroke-sm"
                  style={{
                    fontSize: 15,
                    fontWeight: 900,
                    color: activePet.gender === 'F' ? '#FF82B2' : '#58E4FF',
                  }}
                >
                  {activePet.gender === 'F' ? '♀' : '♂'}
                </span>
                <span className="pvp-gh-lv-text pvp-gh-num">Lv.{activePet.level}</span>
              </>
            )}
            <span
              className="pvp-gh-trainer-tag pvp-gh-trainer-tag--opp"
              title={`${player.nickname} · 积分 ${player.rating}`}
            >
              {player.isBot && (
                <span className="pvp-gh-bot-chip">
                  {player.isTownMirror ? '【城镇留影】' : '【镜像AI】'}
                </span>
              )}
              {player.isBot ? stripBotPrefix(player.nickname) : `对手 · ${player.nickname}`}
            </span>
          </>
        )}
      </div>

      {/* Slanted Cedar-Wood HP Bar Row */}
      <div className="pvp-gh-hp-row">
        {isSelf && (
          <div className="pvp-gh-nameplate pvp-gh-nameplate--self">
            <span className="pvp-gh-nameplate-txt">{petName}</span>
          </div>
        )}
        <div
          className={`pvp-gh-wood-rail ${isSelf ? 'pvp-gh-wood-rail--left' : 'pvp-gh-wood-rail--right'}`}
        >
          <div
            className={`pvp-gh-hp-track ${isSelf ? 'pvp-gh-hp-track--left' : 'pvp-gh-hp-track--right'}`}
          >
            <div
              className={`pvp-gh-hp-fill${isSelf ? '' : ' pvp-gh-hp-fill--right'}`}
              style={{
                width: `${(hpRatio * 100).toFixed(2)}%`,
                background: hpBarColor(hpRatio),
              }}
            />
            <div className="pvp-gh-hp-sheen" />
            {activePet && (
              <span className="pvp-gh-hp-val pvp-gh-num">
                {activePet.hp}/{activePet.maxHp}
              </span>
            )}
          </div>
        </div>
        {!isSelf && (
          <div className="pvp-gh-nameplate pvp-gh-nameplate--opp">
            <span className="pvp-gh-nameplate-txt">{petName}</span>
          </div>
        )}
      </div>

      {/* Crisp Pokeball Team Pips + Status / Shield / Stage Badges */}
      <div className={`pvp-gh-hud-foot${isSelf ? '' : ' pvp-gh-hud-foot--right'}`}>
        <div className="pvp-gh-pips" aria-label={isSelf ? '我方队伍状态' : '对手队伍状态'}>
          {Array.from({ length: 6 }, (_, i) => {
            const p = player.party[i];
            const isCurrent = Boolean(p) && i === player.active.activeIndex;
            const label = p
              ? `${p.nickname || getSpecies(p.speciesId).name}（${p.fainted ? '已倒下' : `${p.hp}/${p.maxHp}`}）`
              : '空位';
            return (
              <span
                key={p ? p.uid : `empty_${i}`}
                title={label}
                className={`pvp-gh-pip-wrap${isCurrent ? ' pvp-gh-pip-wrap--active' : ''}`}
              >
                <SpriteBallIcon
                  size={16}
                  variant={!p ? 'dim' : p.fainted ? 'fainted' : isSelf ? 'normal' : 'great'}
                />
              </span>
            );
          })}
        </div>

        {statusInfo && (
          <span
            title={statusInfo.tip}
            className="pvp-gh-chip-tag"
            style={{ background: statusInfo.bg, borderColor: statusInfo.border }}
          >
            {statusInfo.label}
          </span>
        )}
        {player.active.shield && (
          <span className="pvp-gh-chip-tag pvp-gh-chip-tag--shield">
            {formatShieldLabel(player.active.shield.kind)} {player.active.shield.turnsLeft}回
          </span>
        )}
        {stageKeys.map((k) => {
          const v = player.active.stages[k];
          return (
            <span
              key={k}
              className={`pvp-gh-chip-tag ${v > 0 ? 'pvp-gh-chip-tag--up' : 'pvp-gh-chip-tag--down'}`}
            >
              {PVP_BATTLE_STAT_SHORT[k]}
              {v > 0 ? `+${v}` : v}
            </span>
          );
        })}
        {readyFlag && (
          <span className="pvp-gh-chip-tag pvp-gh-chip-tag--ready">已就绪</span>
        )}
      </div>
    </div>
  );

  return (
    <div className={`pvp-gh-hud-side ${isSelf ? 'pvp-gh-hud-side--left' : 'pvp-gh-hud-side--right'}`}>
      {isSelf ? (
        <>
          {medallion}
          {barColumn}
        </>
      ) : (
        <>
          {barColumn}
          {medallion}
        </>
      )}
    </div>
  );
};

function hasStrongMove(pet: PvpSelfPetSnapshot, oppTypes: readonly ElementType[]): boolean {
  if (pet.fainted || oppTypes.length === 0) return false;
  return pet.skills.some((s) => {
    if (s.pp <= 0) return false;
    if (s.category === '变化') return false;
    return getTypeEffectiveness(s.type, oppTypes).mult >= 2;
  });
}

export const PvpBattleView: React.FC<PvpBattleViewProps> = ({
  snapshot,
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
}) => {
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [deckTab, setDeckTab] = useState<'skill' | 'switch'>('skill');
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  const [showLogDrawer, setShowLogDrawer] = useState(false);
  const [selfPose, setSelfPose] = useState<PvpFighterPose>('idle');
  const [oppPose, setOppPose] = useState<PvpFighterPose>('idle');
  const [vfxBurst, setVfxBurst] = useState<PvpVfxBurstState | null>(null);
  const [impactFlash, setImpactFlash] = useState(false);
  const [hitstopFrozen, setHitstopFrozen] = useState(false);
  const [popups, setPopups] = useState<PvpFloatingPopup[]>([]);
  const [showTurnStamp, setShowTurnStamp] = useState(false);
  const [turnStampKey, setTurnStampKey] = useState(0);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const prevHpRef = useRef<{ self: number; opp: number; turn: number } | null>(null);
  const prevTrackRef = useRef<MusicTrackId | null>(null);
  const lastProcessedLogIdRef = useRef<number>(
    battleLog.length > 0 ? battleLog[battleLog.length - 1].id : 0,
  );
  const lastSubmittedSkillRef = useRef<string | null>(null);
  const playedMatchEndRef = useRef<string | null>(null);
  const animSeqRef = useRef(1);
  const animTimersRef = useRef<number[]>([]);
  const { targetRef: arenaShakeRef, addTrauma } = useTraumaShake<HTMLDivElement>({
    enabled: screenShakeEnabled,
    maxOffsetX: 16,
    maxOffsetY: 11,
    maxRollDeg: 1.7,
  });

  const selfPub = snapshot.yourSide === 'p1' ? snapshot.p1 : snapshot.p2;
  const oppPub = snapshot.yourSide === 'p1' ? snapshot.p2 : snapshot.p1;
  const selfActiveFull = snapshot.yourParty[selfPub.active.activeIndex];
  const oppActivePub = oppPub.party[oppPub.active.activeIndex];
  const waitingOppSwitch = Boolean(oppActivePub?.fainted && !snapshot.mustSwitch);
  const selfPetName = selfActiveFull
    ? selfActiveFull.nickname || getSpecies(selfActiveFull.speciesId).name
    : '';
  const oppPetName = oppActivePub
    ? oppActivePub.nickname || getSpecies(oppActivePub.speciesId).name
    : '';

  const hasSubmittedThisTurn =
    selfPub.submittedAction ||
    (pendingAction !== null && pendingAction.turn === snapshot.turn);

  const allZeroPp = useMemo(() => {
    if (!selfActiveFull) return false;
    return selfActiveFull.skills.every((s) => s.pp <= 0);
  }, [selfActiveFull]);

  const isActionDisabled =
    snapshot.phase !== 'active' ||
    connectionStatus !== 'connected' ||
    hasSubmittedThisTurn ||
    waitingOppSwitch;

  const scheduleAnim = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      animTimersRef.current = animTimersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    animTimersRef.current.push(id);
  }, []);

  const pushPvpPopup = useCallback(
    (side: 'self' | 'opp', text: string, tone: DamageTone, badgeText?: string, offsetY = 0) => {
      const id = animSeqRef.current++;
      const popup: PvpFloatingPopup = {
        id,
        side,
        text,
        badgeText,
        tone,
        offsetX: (Math.random() - 0.5) * 34,
        offsetY,
      };
      setPopups((prev) => [...prev.slice(-5), popup]);
      scheduleAnim(() => {
        setPopups((prev) => prev.filter((p) => p.id !== id));
      }, 1020);
    },
    [scheduleAnim],
  );

  // LIVE-#37-1: Play authentic battle/boss BGM on PVP mount & cleanly restore previous BGM on unmount
  useEffect(() => {
    prevTrackRef.current = audio.getState().track;
    return () => {
      for (const t of animTimersRef.current) window.clearTimeout(t);
      animTimersRef.current = [];
      const prev = prevTrackRef.current;
      if (prev && prev !== 'battle' && prev !== 'boss') {
        audio.playBgm(prev, 0.25);
      } else if (!prev) {
        audio.stopBgm(0.25);
      } else {
        audio.playBgm('town', 0.25);
      }
    };
  }, []);

  useEffect(() => {
    audio.unlock();
    const pvpTrack: MusicTrackId = snapshot.mode === 'ranked_fair' ? 'boss' : 'battle';
    audio.playBgm(pvpTrack, 0.15);
  }, [snapshot.mode]);

  // Pre-decode PVP arena backdrop + party sprites into LRU assetCache (LIVE-#37-2)
  useEffect(() => {
    const paths: string[] = [ARENA_BG_PATH];
    for (const p of [...snapshot.yourParty, ...oppPub.party]) {
      const did = p.displaySpeciesId ?? p.speciesId;
      const shiny = isSpriteShiny(p);
      paths.push(getSpriteAssetPath(did, shiny));
      const hurt = getBattleHurtPath(did, shiny);
      if (hurt) paths.push(hurt);
    }
    void predecodeBatch(paths, 6);
  }, [oppPub.party, snapshot.yourParty]);

  // Victory / match-end fanfare SFX
  useEffect(() => {
    if (!lastMatchEnd) return;
    const key = `${lastMatchEnd.roomId}:${lastMatchEnd.turns}`;
    if (playedMatchEndRef.current === key) return;
    playedMatchEndRef.current = key;
    if (lastMatchEnd.winnerUserId === selfPub.userId) {
      audio.playSfx('victoryFanfare');
    } else if (lastMatchEnd.winnerUserId === null) {
      audio.playSfx('questUnlock');
    } else {
      audio.playSfx('errorBuzz');
    }
  }, [lastMatchEnd, selfPub.userId]);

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
  }, [snapshot.mustSwitch, snapshot.turn]);

  useEffect(() => {
    setConfirmForfeit(false);
  }, [snapshot.turn]);

  // Crisp brief 「轮到你啦！」 turn stamp when player input opens on a new turn
  useEffect(() => {
    if (snapshot.phase !== 'active' || hasSubmittedThisTurn || waitingOppSwitch) return;
    setTurnStampKey((k) => k + 1);
    setShowTurnStamp(true);
    audio.playSfx('turnBanner');
    const tid = window.setTimeout(() => setShowTurnStamp(false), 620);
    return () => window.clearTimeout(tid);
  }, [snapshot.turn, snapshot.phase, hasSubmittedThisTurn, waitingOppSwitch]);

  useEffect(() => {
    if (showLogDrawer) {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [showLogDrawer, battleLog.length]);

  // LIVE-#37-1: Choreographed PVP combat lunge, 9-element VFX burst, Trauma² shake, 2-frame white hit-flash, knockback & comic popups!
  useEffect(() => {
    const sHp = selfActiveFull?.hp ?? 0;
    const oHp = oppActivePub?.hp ?? 0;
    const prev = prevHpRef.current;
    prevHpRef.current = { self: sHp, opp: oHp, turn: snapshot.turn };

    const freshItems = battleLog.filter((it) => it.id > lastProcessedLogIdRef.current);
    if (freshItems.length > 0) {
      lastProcessedLogIdRef.current = freshItems[freshItems.length - 1].id;
    }

    const actionable = freshItems.filter(
      (it) =>
        it.kind === 'skill_use' ||
        it.kind === 'damage' ||
        it.kind === 'miss' ||
        it.kind === 'heal' ||
        it.kind === 'faint' ||
        it.kind === 'stage_change' ||
        it.kind === 'shield_apply',
    );

    const resolveActorSide = (
      actorName: string,
      skillName: string | null,
      usedSelfInTurn: boolean,
      prevActor: 'self' | 'opp' | null,
    ): 'self' | 'opp' => {
      if (actorName && actorName === selfPetName && actorName !== oppPetName) return 'self';
      if (actorName && actorName === oppPetName && actorName !== selfPetName) return 'opp';
      if (skillName && !usedSelfInTurn && skillName === lastSubmittedSkillRef.current) return 'self';
      if (prevActor) return prevActor === 'self' ? 'opp' : 'self';
      return 'self';
    };

    if (actionable.length > 0) {
      let beatOffsetMs = 0;
      let lastActor: 'self' | 'opp' | null = null;
      let lastSkill: SkillDef | null = null;
      let usedSelfSkill = false;

      for (let i = 0; i < actionable.length; i += 1) {
        const item = actionable[i];
        if (!item) continue;

        if (item.kind === 'skill_use') {
          const m = item.text.match(/【([^】]+)】使出了「([^」]+)」/);
          const actorName = m?.[1] ?? '';
          const skillName = m?.[2] ?? '';
          const sk = (item.skillId && item.skillId !== '__struggle__' ? getSkill(item.skillId) : null)
            ?? SKILL_BY_NAME.get(skillName)
            ?? null;
          const actorSide: 'self' | 'opp' = item.side
            ? (item.side === snapshot.yourSide ? 'self' : 'opp')
            : resolveActorSide(actorName, skillName, usedSelfSkill, lastActor);
          if (actorSide === 'self') usedSelfSkill = true;
          lastActor = actorSide;
          lastSkill = sk;

          const nextItem = actionable[i + 1];
          const isPhys = !sk || sk.category === '物理';
          const startAt = beatOffsetMs;

          scheduleAnim(() => {
            if (actorSide === 'self') setSelfPose(isPhys ? 'lunge' : 'cast');
            else setOppPose(isPhys ? 'lunge' : 'cast');
            audio.playSfx('attack');
          }, startAt);

          scheduleAnim(() => {
            if (actorSide === 'self') setSelfPose((p) => (p === 'lunge' || p === 'cast' ? 'idle' : p));
            else setOppPose((p) => (p === 'lunge' || p === 'cast' ? 'idle' : p));
          }, startAt + 360);

          if (!nextItem || (nextItem.kind !== 'damage' && nextItem.kind !== 'miss' && nextItem.kind !== 'heal')) {
            const elemType: ElementType = sk?.type ?? '普';
            const tMeta = TYPE_META[elemType];
            const fam = resolveElementalVfxFamily(sk?.vfx ?? 'buff', elemType);
            const targetSide: 'self' | 'opp' =
              fam === 'heal' || fam === 'buff' || fam === 'shield' ? actorSide : actorSide === 'self' ? 'opp' : 'self';
            scheduleAnim(() => {
              setVfxBurst({
                id: animSeqRef.current++,
                side: targetSide,
                family: fam,
                color: tMeta.bg,
                accent: tMeta.highlight,
                isCrit: false,
              });
              audio.playSfx(fam === 'heal' ? 'heal' : 'buff');
            }, startAt + 140);
            scheduleAnim(() => setVfxBurst(null), startAt + 560);
            beatOffsetMs += 380;
          }
          continue;
        }

        if (item.kind === 'damage') {
          const dmgMatch = item.text.match(/(?:造成了?|承受了|损失了)\s*(\d+)\s*点/);
          const legacyAmount = dmgMatch ? Number(dmgMatch[1]) : 1;
          const isCrit = item.isCrit ?? /会心一击|暴击/.test(item.text);
          const isQuad = (item.effectiveness !== undefined ? item.effectiveness >= 4 : /超级克制/.test(item.text));
          const isStrong =
            item.effectivenessTag === 'strong' || isQuad || /效果拔群/.test(item.text);
          const isWeak = item.effectivenessTag === 'weak' || /效果微弱/.test(item.text);
          const isImmune = item.effectivenessTag === 'immune' || /攻击无效/.test(item.text);
          const isRecoil = /反冲/.test(item.text);
          const defMatch = item.text.match(/对【([^】]+)】/);
          const namedTarget = defMatch?.[1] ?? '';

          const legacyTarget: 'self' | 'opp' = isRecoil
            ? (lastActor ?? 'self')
            : namedTarget && namedTarget === selfPetName && namedTarget !== oppPetName
              ? 'self'
              : namedTarget && namedTarget === oppPetName && namedTarget !== selfPetName
                ? 'opp'
                : lastActor === 'self'
                  ? 'opp'
                  : 'self';

          // Counter and recoil text can omit the target or use different
          // number formats. The settled event identifies the pet that lost HP.
          const targetSide = item.side ? (item.side === snapshot.yourSide ? 'self' : 'opp') : legacyTarget;
          const elemType: ElementType = lastSkill?.type ?? '普';
          const tMeta = TYPE_META[elemType];
          const family = resolveElementalVfxFamily(lastSkill?.vfx ?? 'impact', elemType);
          const impactAt = beatOffsetMs + 140;
          const hitstopMs = isCrit || isStrong ? 115 : 65;

          scheduleAnim(() => {
            setHitstopFrozen(true);
            if (isCrit || isStrong) setImpactFlash(true);
            setVfxBurst({
              id: animSeqRef.current++,
              side: targetSide,
              family,
              color: tMeta.bg,
              accent: tMeta.highlight,
              isCrit,
            });
            if (isCrit) {
              audio.playSfx('hitstopBoom');
              audio.playSfx('crit');
            } else if (isStrong) {
              audio.playSfx('superEffective');
            } else if (isImmune) {
              audio.playSfx('immune');
            } else {
              audio.playSfx('hit');
            }
          }, impactAt);

          scheduleAnim(() => {
            setImpactFlash(false);
          }, impactAt + Math.min(48, hitstopMs));

          scheduleAnim(() => {
            setHitstopFrozen(false);
            addTrauma(isCrit ? 0.96 : isStrong ? 0.72 : 0.44);
            if (targetSide === 'self') setSelfPose('hit');
            else setOppPose('hit');

            const tone: DamageTone = isImmune
              ? 'immune'
              : isCrit
                ? 'crit'
                : isStrong
                  ? 'strong'
                  : isWeak
                    ? 'weak'
                    : 'normal';
            const badge = isImmune
              ? '免疫 · 1伤'
              : isCrit
                ? isStrong
                  ? isQuad
                    ? '会心·4×克制！'
                    : '会心·拔群！'
                  : '会心一击！'
                : isQuad
                  ? '超级克制×4！'
                  : isStrong
                    ? '效果拔群！'
                    : isWeak
                      ? '微弱'
                      : undefined;
            pushPvpPopup(targetSide, String(-(item.damage ?? legacyAmount)), tone, badge);
          }, impactAt + hitstopMs);

          scheduleAnim(() => {
            setVfxBurst(null);
            if (targetSide === 'self') setSelfPose((p) => (p === 'hit' ? 'idle' : p));
            else setOppPose((p) => (p === 'hit' ? 'idle' : p));
          }, impactAt + hitstopMs + 380);

          beatOffsetMs += 460;
          continue;
        }

        if (item.kind === 'miss') {
          const targetSide: 'self' | 'opp' = lastActor === 'self' ? 'opp' : 'self';
          const at = beatOffsetMs + 150;
          scheduleAnim(() => {
            audio.playSfx('immune');
            pushPvpPopup(targetSide, '未命中!', 'miss');
          }, at);
          beatOffsetMs += 340;
          continue;
        }

        if (item.kind === 'heal') {
          const healMatch = item.text.match(/回复了\s*(\d+)\s*点/);
          const healVal = item.heal ?? (healMatch ? Number(healMatch[1]) : 0);
          const actorMatch = item.text.match(/【([^】]+)】/);
          const healSide = item.side
            ? (item.side === snapshot.yourSide ? 'self' : 'opp')
            : resolveActorSide(actorMatch?.[1] ?? '', null, true, lastActor === 'self' ? 'opp' : 'self');
          const at = beatOffsetMs + 120;
          scheduleAnim(() => {
            setVfxBurst({
              id: animSeqRef.current++,
              side: healSide,
              family: 'heal',
              color: '#22C55E',
              accent: '#A7F3D0',
              isCrit: false,
            });
            audio.playSfx('heal');
            if (healVal > 0) pushPvpPopup(healSide, `+${healVal}`, 'heal', undefined, -10);
          }, at);
          scheduleAnim(() => setVfxBurst(null), at + 420);
          beatOffsetMs += 320;
          continue;
        }

        if (item.kind === 'faint') {
          const at = beatOffsetMs + 100;
          scheduleAnim(() => {
            addTrauma(0.66);
            audio.playSfx('hitstopBoom');
          }, at);
          beatOffsetMs += 260;
          continue;
        }

        if (item.kind === 'stage_change' || item.kind === 'shield_apply') {
          const at = beatOffsetMs + 100;
          const isShield = item.kind === 'shield_apply';
          const targetSide: 'self' | 'opp' = lastActor ?? 'self';
          scheduleAnim(() => {
            setVfxBurst({
              id: animSeqRef.current++,
              side: targetSide,
              family: isShield ? 'shield' : 'buff',
              color: isShield ? '#3B82F6' : '#F59E0B',
              accent: isShield ? '#BAE6FD' : '#FEF08A',
              isCrit: false,
            });
            audio.playSfx('buff');
          }, at);
          scheduleAnim(() => setVfxBurst(null), at + 380);
          beatOffsetMs += 260;
        }
      }
      lastSubmittedSkillRef.current = null;
      return;
    }

    // Fallback impact VFX if turn changed & HP dropped without fresh log lines (e.g. reconnect)
    if (!prev || prev.turn === snapshot.turn) return;
    if (oHp < prev.opp) {
      const delta = prev.opp - oHp;
      setOppPose('hit');
      addTrauma(0.52);
      audio.playSfx('hit');
      pushPvpPopup('opp', `-${delta}`, 'normal');
      scheduleAnim(() => setOppPose((p) => (p === 'hit' ? 'idle' : p)), 400);
    }
    if (sHp < prev.self) {
      const delta = prev.self - sHp;
      setSelfPose('hit');
      addTrauma(0.52);
      if (oHp >= prev.opp) audio.playSfx('hit');
      pushPvpPopup('self', `-${delta}`, 'normal');
      scheduleAnim(() => setSelfPose((p) => (p === 'hit' ? 'idle' : p)), 400);
    }
  }, [
    addTrauma,
    battleLog,
    oppActivePub?.hp,
    oppPetName,
    pushPvpPopup,
    scheduleAnim,
    selfActiveFull?.hp,
    selfPetName,
    snapshot.turn,
    snapshot.yourSide,
  ]);

  // Close forfeit confirm or log drawer before PvpArenaModal's battle Escape handler (priority 76)
  useV2EscapeHatch('pvp-battle-classic-overlay', confirmForfeit || showLogDrawer, () => {
    if (confirmForfeit) setConfirmForfeit(false);
    else if (showLogDrawer) setShowLogDrawer(false);
  }, 82);

  // Hotkeys 1-4 for skills, Escape cancels inline forfeit confirm / log drawer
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
        selfActiveFull &&
        (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')
      ) {
        const idx = Number(e.key) - 1;
        const sk = selfActiveFull.skills[idx];
        if (!sk) return;
        const noPp = sk.pp <= 0 && !allZeroPp;
        if (noPp) return;
        e.preventDefault();
        lastSubmittedSkillRef.current = allZeroPp ? '全力挣扎' : sk.name;
        audio.playSfx('cardSnap');
        onAction('skill', idx);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    allZeroPp,
    confirmForfeit,
    deckTab,
    isActionDisabled,
    onAction,
    selfActiveFull,
    showLogDrawer,
    snapshot.mustSwitch,
  ]);

  const serverNow = nowTick + serverTimeOffsetMs;
  const turnRemainMs =
    snapshot.phase === 'active' ? Math.max(0, snapshot.turnDeadlineAt - serverNow) : 0;
  const turnRemainSec = Math.ceil(turnRemainMs / 1000);
  const turnRatio = Math.max(0, Math.min(1, turnRemainMs / PVP_TURN_TIMEOUT_MS));

  const oppDcRemainSec =
    opponentDisconnectedUntil !== null
      ? Math.max(0, Math.ceil((opponentDisconnectedUntil - serverNow) / 1000))
      : null;

  const timerBg =
    turnRemainSec <= 4
      ? 'linear-gradient(90deg, #DC2626 0%, #F87171 100%)'
      : turnRemainSec <= 8
        ? 'linear-gradient(90deg, #D97706 0%, #FACC15 100%)'
        : 'linear-gradient(90deg, #16A34A 0%, #4ADE80 100%)';

  const latestNarration = useMemo(() => {
    if (snapshot.mustSwitch) {
      return '当前伙伴体力耗尽啦，快选一位新伙伴上场吧！';
    }
    if (waitingOppSwitch) {
      return '对手的精灵倒下了，正在等待对手派出下一位伙伴…';
    }
    const lastNonHeader = [...battleLog].reverse().find((it) => it.kind !== 'turn_header');
    const lastAny = battleLog[battleLog.length - 1];
    if (lastNonHeader) return lastNonHeader.text;
    if (lastAny) return lastAny.text;
    const petName = selfActiveFull
      ? selfActiveFull.nickname || getSpecies(selfActiveFull.speciesId).name
      : '伙伴';
    return `${petName} 已就位！选一个招式发起进攻吧！`;
  }, [battleLog, selfActiveFull, snapshot.mustSwitch, waitingOppSwitch]);

  const chosenWaitingText = useMemo(() => {
    if (waitingOppSwitch) return '等待对手派出替补精灵…';
    if (pendingAction && pendingAction.turn === snapshot.turn) {
      if (pendingAction.action === 'skill' && selfActiveFull) {
        const sk = selfActiveFull.skills[pendingAction.index];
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
  }, [allZeroPp, pendingAction, selfActiveFull, snapshot.turn, snapshot.yourParty, waitingOppSwitch]);

  const resultState = useMemo(() => {
    if (!lastMatchEnd) return null;
    const isDraw = lastMatchEnd.winnerUserId === null;
    const isWinner = lastMatchEnd.winnerUserId === selfPub.userId;
    return { isDraw, isWinner };
  }, [lastMatchEnd, selfPub.userId]);

  const modeBadgeLabel = snapshot.mode === 'ranked_fair' ? '公平排位赛' : '自由友谊赛';
  const weatherMeta = WEATHER_META[snapshot.weather];
  const oppTypes: readonly ElementType[] = oppActivePub?.types ?? [];

  const selfLowHp = Boolean(
    selfActiveFull && !selfActiveFull.fainted && selfActiveFull.maxHp > 0 && selfActiveFull.hp / selfActiveFull.maxHp <= 0.28,
  );
  const oppLowHp = Boolean(
    oppActivePub && !oppActivePub.fainted && oppActivePub.maxHp > 0 && oppActivePub.hp / oppActivePub.maxHp <= 0.28,
  );
  const selfIsShiny = selfActiveFull ? isSpriteShiny(selfActiveFull) : false;
  const oppIsShiny = oppActivePub ? isSpriteShiny(oppActivePub) : false;
  const arenaBgSrc = getDecodedImage(ARENA_BG_PATH)?.currentSrc || assetUrl(ARENA_BG_PATH);

  const selfPoseClass = selfActiveFull?.fainted
    ? 'pvp-gh-fighter-pose--fainted'
    : selfPose === 'hit'
      ? 'bf13-pose-hit-left'
      : selfPose === 'lunge'
        ? 'bf13-pose-lunge-right'
        : selfPose === 'cast'
          ? 'bf13-pose-cast-right'
          : 'pvp-gh-fighter-pose--idle-left';

  const oppPoseClass = oppActivePub?.fainted
    ? 'pvp-gh-fighter-pose--fainted'
    : oppPose === 'hit'
      ? 'bf13-pose-hit-right'
      : oppPose === 'lunge'
        ? 'bf13-pose-lunge-left'
        : oppPose === 'cast'
          ? 'bf13-pose-cast-left'
          : 'pvp-gh-fighter-pose--idle-right';

  return (
    <div className="pvp-gh-battle" role="region" aria-label="趣丸竞技场对战画面">
      {/* Persistent Trauma² Arena Shake Pivot (Background + Fighters + 9-Element VFX Burst) */}
      <div ref={arenaShakeRef} className="bf13-pvp-arena-shake">
        {/* Full-bleed Sunlit Festival Colosseum Backdrop */}
        <img
          src={arenaBgSrc}
          alt=""
          draggable={false}
          onLoad={(e) => rememberDecodedImage(ARENA_BG_PATH, e.currentTarget)}
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          className="pvp-gh-battle-bg"
        />
        <div className="pvp-gh-battle-top-shade" aria-hidden="true" />

        {/* Arena Floor Fighters (+29% Heroic Scale + 3D Grounded Pedestals + Lunge/Knockback/2-Frame Hit-Flash) */}
        <div className="pvp-gh-stage-fighters">
          {/* Left: Player Active Fighter (facing right -> scaleX(1)) */}
          {selfActiveFull && (
            <div className="bf13-pvp-fighter-box bf13-pvp-fighter-box--left">
              <ArenaRuneRing isSelf />
              <div className="pvp-gh-ground-shadow" aria-hidden="true" />
              <div
                className={[
                  'pvp-gh-fighter-pose',
                  selfPoseClass,
                  hitstopFrozen ? 'bf13-hitstop-freeze' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <FighterSpriteImage
                  speciesId={selfActiveFull.displaySpeciesId ?? selfActiveFull.speciesId}
                  isShiny={selfIsShiny}
                  isLowHp={selfLowHp}
                  facingLeft={resolveBattleSpriteFlip(
                    selfActiveFull.displaySpeciesId ?? selfActiveFull.speciesId,
                    'player',
                  )}
                  alt={selfActiveFull.nickname || getSpecies(selfActiveFull.speciesId).name}
                  className="bf13-pvp-fighter-img"
                />
              </div>
            </div>
          )}

          {/* Right: Opponent Active Fighter (facing left -> scaleX(-1)) */}
          {oppActivePub && (
            <div className="bf13-pvp-fighter-box bf13-pvp-fighter-box--right">
              <ArenaRuneRing isSelf={false} />
              <div className="pvp-gh-ground-shadow" aria-hidden="true" />
              <div
                className={[
                  'pvp-gh-fighter-pose',
                  oppPoseClass,
                  hitstopFrozen ? 'bf13-hitstop-freeze' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <FighterSpriteImage
                  speciesId={oppActivePub.displaySpeciesId ?? oppActivePub.speciesId}
                  isShiny={oppIsShiny}
                  isLowHp={oppLowHp}
                  facingLeft={resolveBattleSpriteFlip(
                    oppActivePub.displaySpeciesId ?? oppActivePub.speciesId,
                    'enemy',
                  )}
                  alt={oppActivePub.nickname || getSpecies(oppActivePub.speciesId).name}
                  className="bf13-pvp-fighter-img"
                />
              </div>
            </div>
          )}

          {/* 9-Element 2013 HD Flash VFX Burst directly over the hit fighter */}
          {vfxBurst && (
            <ElementalVfxBurst
              id={vfxBurst.id}
              family={vfxBurst.family}
              x={PVP_HIT[vfxBurst.side].x}
              y={PVP_HIT[vfxBurst.side].y}
              color={vfxBurst.color}
              accent={vfxBurst.accent}
              isCrit={vfxBurst.isCrit}
              size={vfxBurst.isCrit ? 404 : 360}
            />
          )}
        </div>
      </div>

      {/* Brief Hitstop Impact Flash */}
      {impactFlash && <div className="bf13-pvp-impact-flash" aria-hidden="true" />}

      {/* 2013 Comic Pop-Art Floating Damage / Heal / Miss Popups */}
      {popups.map((p) => {
        const anchor = PVP_HIT[p.side];
        const badgeCls =
          p.tone === 'crit'
            ? 'bf13-dmg-badge--crit'
            : p.tone === 'strong'
              ? 'bf13-dmg-badge--strong'
              : p.tone === 'weak'
                ? 'bf13-dmg-badge--weak'
                : p.tone === 'immune'
                  ? 'bf13-dmg-badge--immune'
                  : '';
        return (
          <div
            key={p.id}
            className="bf13-pvp-popup-anchor"
            style={{
              left: anchor.x + p.offsetX,
              top: anchor.y - 60 + p.offsetY,
            }}
          >
            <div className="bf13-dmg-wrap">
              {p.badgeText && <span className={`bf13-dmg-badge ${badgeCls}`}>{p.badgeText}</span>}
              <span className={`bf13-dmg-num bf13-dmg-num--${p.tone}`}>{p.text}</span>
            </div>
          </div>
        );
      })}

      {/* Crisp Brief 2013「轮到你啦！」Turn Stamp Banner */}
      {showTurnStamp && (
        <div key={turnStampKey} className="bf13-turn-stamp-anchor">
          <div className="bf13-turn-stamp">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ transform: 'skewX(12deg)' }}>
              <polygon points="8,1 15,8 8,15 1,8" fill="#FFF8B8" stroke="#1E0B03" strokeWidth="1.8" />
            </svg>
            <span className="bf13-turn-stamp-txt">轮到你啦！</span>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ transform: 'skewX(12deg)' }}>
              <polygon points="8,1 15,8 8,15 1,8" fill="#FFF8B8" stroke="#1E0B03" strokeWidth="1.8" />
            </svg>
          </div>
        </div>
      )}

      {/* Top Slanted Cedar-Wood & Burnished-Gold HUD */}
      <div className="pvp-gh-topbar">
        <SideTopHud player={selfPub} isSelf readyFlag={hasSubmittedThisTurn} />

        {/* Center Round & Countdown Pill */}
        <div className="pvp-gh-center-hud">
          <div className="pvp-gh-turn-pill" title={weatherMeta.effectTip}>
            {snapshot.weather !== 'clear' && <WeatherBadge weather={snapshot.weather} size={22} />}
            <span className="pvp-gh-num">
              {snapshot.weather !== 'clear'
                ? `${weatherMeta.short} · 第 ${snapshot.turn} 回合`
                : `第 ${snapshot.turn} 回合`}
            </span>
          </div>

          <div
            className={`pvp-gh-timer-pill${
              snapshot.phase === 'active' && turnRemainSec <= 4 ? ' pvp-gh-timer-pill--urgent' : ''
            }`}
            aria-label="回合倒计时"
          >
            <div
              className="pvp-gh-timer-fill"
              style={{
                width: `${snapshot.phase === 'ended' ? 0 : Math.round(turnRatio * 100)}%`,
                background: timerBg,
              }}
            />
            <span className="pvp-gh-timer-txt pvp-gh-num">
              {snapshot.phase === 'ended' ? '对战结束' : `剩余 ${turnRemainSec} 秒`}
            </span>
          </div>

          <span className="pvp-gh-mode-mini">
            {modeBadgeLabel}
            {snapshot.roomCode ? ` · 房号 ${snapshot.roomCode}` : ''}
          </span>
        </div>

        <SideTopHud player={oppPub} isSelf={false} readyFlag={oppPub.submittedAction} />
      </div>

      {/* LIVE-#47: Server-Authoritative EV-Boosted Live Stat Pill Strip for Self Active Fighter */}
      {selfActiveFull && (
        <div
          className="bf13-pvp-stat-strip"
          data-testid="pvp-live-stats"
          title={`服务端实时生效面板（含努力值与性格 ${selfActiveFull.nature} ${formatPvpNatureDelta(selfActiveFull.nature)}，${modeBadgeLabel}）`}
        >
          <span className="bf13-pvp-stat-nature">
            {selfActiveFull.nature} ({formatPvpNatureDelta(selfActiveFull.nature)})
          </span>
          <span className="bf13-pvp-stat-item">
            <span className="bf13-pvp-stat-k">体</span>
            <span className="bf13-pvp-stat-v">{selfActiveFull.stats.hp}</span>
          </span>
          <span className="bf13-pvp-stat-item">
            <span className="bf13-pvp-stat-k">攻</span>
            <span className="bf13-pvp-stat-v">{selfActiveFull.stats.atk}</span>
          </span>
          <span className="bf13-pvp-stat-item">
            <span className="bf13-pvp-stat-k">防</span>
            <span className="bf13-pvp-stat-v">{selfActiveFull.stats.def}</span>
          </span>
          <span className="bf13-pvp-stat-item">
            <span className="bf13-pvp-stat-k">特攻</span>
            <span className="bf13-pvp-stat-v">{selfActiveFull.stats.spatk}</span>
          </span>
          <span className="bf13-pvp-stat-item">
            <span className="bf13-pvp-stat-k">特防</span>
            <span className="bf13-pvp-stat-v">{selfActiveFull.stats.spdef}</span>
          </span>
          <span className="bf13-pvp-stat-item">
            <span className="bf13-pvp-stat-k">速</span>
            <span className="bf13-pvp-stat-v">{selfActiveFull.stats.spd}</span>
          </span>
        </div>
      )}

      {/* Soft Floating Warm Parchment Alerts */}
      {(connectionStatus !== 'connected' || oppDcRemainSec !== null || errorMessage) && (
        <div className="pvp-gh-battle-alerts">
          {connectionStatus !== 'connected' && snapshot.phase === 'active' && (
            <div className="pvp-gh-notice">
              <span className="pvp-gh-notice-text">
                <HandPaintedIcon name="cloudSync" size={18} />
                网络暂时断开了，正在自动重连（30 秒内可回到本回合）…
              </span>
              <button
                type="button"
                className="pvp-gh-notice-btn"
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
            <div className="pvp-gh-notice">
              <span className="pvp-gh-notice-text pvp-gh-num">
                <HandPaintedIcon name="sun" size={18} />
                对手暂时掉线，等待重连中（还剩 {oppDcRemainSec} 秒）
              </span>
            </div>
          )}

          {errorMessage && (
            <div className="pvp-gh-notice pvp-gh-notice--alert">
              <span className="pvp-gh-notice-text">
                <HandPaintedIcon name="warningSign" size={17} />
                {errorMessage}
              </span>
              {onClearError && (
                <button
                  type="button"
                  className="pvp-gh-notice-btn"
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

      {/* Optional Expandable Turn History Scroll Drawer */}
      {showLogDrawer && (
        <div className="pvp-gh-log-drawer" role="region" aria-label="本场战况记录">
          <div className="pvp-gh-log-drawer-head">
            <span>本场战况记录</span>
            <button
              type="button"
              className="pvp-gh-notice-btn"
              style={{ height: 24, padding: '0 9px', fontSize: 12 }}
              onClick={() => setShowLogDrawer(false)}
            >
              收起
            </button>
          </div>
          <div className="pvp-gh-log-drawer-list" aria-live="polite">
            {battleLog.map((item) => {
              const mod =
                item.kind === 'turn_header'
                  ? ' pvp-gh-log-line--turn'
                  : item.kind === 'damage' || item.kind === 'faint'
                    ? ' pvp-gh-log-line--dmg'
                    : item.kind === 'heal'
                      ? ' pvp-gh-log-line--heal'
                      : '';
              return (
                <div key={item.id} className={`pvp-gh-log-line${mod}`}>
                  {item.text}
                </div>
              );
            })}
            <div ref={logEndRef} />
          </div>
        </div>
      )}

      {/* Bottom Cedar-Brass Command Deck */}
      <div className="pvp-gh-deck">
        <svg
          className="pvp-gh-deck-svg"
          viewBox="0 0 1280 162"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="pvpGhDeckWood" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#8E4A20" />
              <stop offset="16%" stopColor="#5E2B10" />
              <stop offset="72%" stopColor="#3A1808" />
              <stop offset="100%" stopColor="#210B03" />
            </linearGradient>
            <linearGradient id="pvpGhDeckBrass" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#C26B10" />
              <stop offset="26%" stopColor="#FFF3A8" />
              <stop offset="50%" stopColor="#F5B82E" />
              <stop offset="74%" stopColor="#FFF3A8" />
              <stop offset="100%" stopColor="#C26B10" />
            </linearGradient>
          </defs>
          <polygon
            points="0,4 38,2 982,2 1002,4 1280,4 1280,162 0,162"
            fill="url(#pvpGhDeckWood)"
            stroke="#1E0B03"
            strokeWidth="3.5"
          />
          <line x1="0" y1="5" x2="1280" y2="5" stroke="url(#pvpGhDeckBrass)" strokeWidth="3.2" />
          <polygon
            points="978,94 985,82 992,94 985,106"
            fill="#FFE878"
            stroke="#1E0B03"
            strokeWidth="2"
          />
        </svg>

        <div className="pvp-gh-deck-inner">
          {/* Left Command Zone: 19px Narration Bar + 4 Big Elemental Skill Cards / 6 Switch Cards */}
          <div className="pvp-gh-deck-left">
            <div className="pvp-gh-narration" aria-live="polite">
              <span className="pvp-gh-narration-txt" title={latestNarration}>
                {latestNarration}
              </span>
              <button
                type="button"
                className="pvp-gh-narration-btn"
                aria-expanded={showLogDrawer}
                onClick={() => {
                  audio.playSfx('pageTurn');
                  setShowLogDrawer((v) => !v);
                }}
              >
                {showLogDrawer ? '收起记录' : `战况记录 (${battleLog.length})`}
              </button>
            </div>

            {hasSubmittedThisTurn || waitingOppSwitch ? (
              <div className="pvp-gh-wait-box">
                <span className="pvp-gh-compass-ball">
                  <SpriteBallIcon size={32} variant="normal" />
                </span>
                <span>{chosenWaitingText}</span>
              </div>
            ) : !snapshot.mustSwitch && deckTab === 'skill' && selfActiveFull ? (
              <div className="pvp-gh-skill-grid">
                {[0, 1, 2, 3].map((idx) => {
                  const sk = selfActiveFull.skills[idx];
                  if (!sk) {
                    return (
                      <GhibliEmptySlot
                        key={`empty_sk_${idx}`}
                        dark
                        label="空招式槽"
                        style={{ height: 88, fontSize: 13.5 }}
                      />
                    );
                  }
                  const fullDef = getSkill(sk.id);
                  const meta = TYPE_META[sk.type];
                  const noPp = sk.pp <= 0 && !allZeroPp;
                  const picked =
                    pendingAction?.turn === snapshot.turn &&
                    pendingAction.action === 'skill' &&
                    pendingAction.index === idx;
                  const isDamaging = sk.category === '物理' || sk.category === '特殊';
                  const eff =
                    !allZeroPp && isDamaging && oppTypes.length > 0
                      ? getTypeEffectiveness(sk.type, oppTypes)
                      : null;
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
                            : '-';

                  return (
                    <div key={`${sk.id}_${idx}`} className="pvp-gh-skill-wrap">
                      {eff && (eff.mult >= 2 || (eff.mult > 0 && eff.mult < 1) || eff.mult === 0) && (
                        <EffShieldBadge mult={eff.mult} />
                      )}
                      <button
                        type="button"
                        className={`pvp-gh-skill-card${picked ? ' pvp-gh-skill-card--picked' : ''}`}
                        style={{
                          background: `linear-gradient(180deg, ${meta.highlight} 0%, ${meta.cardBg} 44%, ${meta.border} 100%)`,
                        }}
                        disabled={isActionDisabled || noPp}
                        title={fullDef.description}
                        onMouseEnter={() => audio.playSfx('uiHover')}
                        onClick={() => {
                          lastSubmittedSkillRef.current = allZeroPp ? '全力挣扎' : sk.name;
                          audio.playSfx('cardSnap');
                          onAction('skill', idx);
                        }}
                      >
                        <span className="pvp-gh-skill-left">
                          <TypeBadge type={sk.type} size={38} fontSize={19} />
                          <span className="pvp-gh-skill-cat">{sk.category}</span>
                        </span>
                        <span className="pvp-gh-skill-body">
                          <span className="pvp-gh-skill-name">
                            {allZeroPp ? '全力挣扎' : sk.name}
                          </span>
                          <span className="pvp-gh-skill-stat pvp-gh-num">
                            威力 {powerDisplay}
                            {sk.priority > 0 ? ` · 先手` : ''}
                          </span>
                          <span
                            className={`pvp-gh-skill-pp pvp-gh-num${
                              sk.pp <= 2 ? ' pvp-gh-skill-pp--low' : ''
                            }`}
                          >
                            PP {sk.pp}/{sk.maxPp}
                          </span>
                        </span>
                        <span className="pvp-gh-skill-key pvp-gh-num">{idx + 1}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="pvp-gh-bench-grid">
                {Array.from({ length: 6 }, (_, idx) => {
                  const pet = snapshot.yourParty[idx];
                  if (!pet) {
                    return (
                      <GhibliEmptySlot
                        key={`bench_empty_${idx}`}
                        dark
                        label="空位"
                        style={{ height: 88, fontSize: 13 }}
                      />
                    );
                  }
                  const isActive = idx === selfPub.active.activeIndex;
                  const ratio = pet.maxHp > 0 ? Math.max(0, Math.min(1, pet.hp / pet.maxHp)) : 0;
                  const disabled = isActionDisabled || isActive || pet.fainted;
                  const petName = pet.nickname || getSpecies(pet.speciesId).name;
                  const isCounter = !isActive && !pet.fainted && hasStrongMove(pet, oppTypes);

                  return (
                    <div key={pet.uid} className="pvp-gh-bench-wrap">
                      {isCounter && (
                        <span className="pvp-gh-bench-strong" title="有克制对手的招式！">
                          强
                        </span>
                      )}
                      <button
                        type="button"
                        className={[
                          'pvp-gh-bench-card',
                          isActive ? 'pvp-gh-bench-card--active' : '',
                          pet.fainted ? 'pvp-gh-bench-card--fainted' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        disabled={disabled}
                        onClick={() => {
                          audio.playSfx('cardSnap');
                          onAction('switch', idx);
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                          <FighterSpriteImage
                            speciesId={pet.displaySpeciesId ?? pet.speciesId}
                            isShiny={isSpriteShiny(pet)}
                            isLowHp={false}
                            facingLeft={resolveBattleSpriteFlip(
                              pet.displaySpeciesId ?? pet.speciesId,
                              'player',
                            )}
                            alt={petName}
                            size={36}
                          />
                          <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                            <div
                              style={{
                                fontSize: 13,
                                fontWeight: 900,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                lineHeight: 1.2,
                              }}
                            >
                              {petName}
                            </div>
                            <div
                              className="pvp-gh-num"
                              style={{ fontSize: 12, fontWeight: 800, color: '#6E3E16' }}
                            >
                              Lv.{pet.level}
                            </div>
                          </div>
                        </div>
                        <div className="pvp-gh-bench-hp">
                          <div
                            style={{
                              width: `${Math.round(ratio * 100)}%`,
                              height: '100%',
                              background: hpBarColor(ratio),
                            }}
                          />
                        </div>
                        <div
                          className="pvp-gh-num"
                          style={{
                            fontSize: 12,
                            fontWeight: 900,
                            textAlign: 'center',
                            color: pet.fainted ? '#7F1D1D' : isActive ? '#4A2408' : '#3D1C07',
                          }}
                        >
                          {pet.fainted ? '已倒下' : isActive ? '出战中' : `${pet.hp}/${pet.maxHp}`}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Clean Non-Clipping Brass Action Deck: 出招 / 换精灵 / 认输 (inline 2-btn confirm) */}
          <div className="pvp-gh-deck-right">
            <div className="pvp-gh-act-pair">
              <button
                type="button"
                className={`pvp-gh-act-big${
                  !snapshot.mustSwitch && deckTab === 'skill' ? ' pvp-gh-act-big--gold' : ''
                }`}
                disabled={snapshot.phase !== 'active' || snapshot.mustSwitch}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setConfirmForfeit(false);
                  setDeckTab('skill');
                }}
              >
                <UiIcon name="challenge" size={28} />
                <span>出招</span>
              </button>
              <button
                type="button"
                className={`pvp-gh-act-big${
                  snapshot.mustSwitch || deckTab === 'switch' ? ' pvp-gh-act-big--meadow' : ''
                }`}
                disabled={snapshot.phase !== 'active'}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setConfirmForfeit(false);
                  setDeckTab('switch');
                }}
              >
                <UiIcon name="party" size={28} />
                <span>换精灵</span>
              </button>
            </div>

            <div className="pvp-gh-act-bottom">
              {snapshot.phase === 'active' ? (
                confirmForfeit ? (
                  <>
                    <button
                      type="button"
                      className="pvp-gh-btn pvp-gh-btn--crimson"
                      style={{ flex: 1, height: 42, fontSize: 14.5, padding: '0 8px' }}
                      onClick={() => {
                        audio.playSfx('click');
                        setConfirmForfeit(false);
                        onAction('forfeit', 0);
                      }}
                    >
                      确认认输
                    </button>
                    <button
                      type="button"
                      className="pvp-gh-btn pvp-gh-btn--gold"
                      style={{ flex: 1, height: 42, fontSize: 14.5, padding: '0 8px' }}
                      onClick={() => {
                        audio.playSfx('cardSnap');
                        setConfirmForfeit(false);
                      }}
                    >
                      继续打
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="pvp-gh-btn pvp-gh-btn--wood"
                      style={{ flex: 1, height: 42, fontSize: 15 }}
                      onClick={() => {
                        audio.playSfx('click');
                        setConfirmForfeit(true);
                      }}
                    >
                      <HandPaintedIcon name="exitDoor" size={18} />
                      认输
                    </button>
                    <button
                      type="button"
                      className="pvp-gh-btn pvp-gh-btn--wood"
                      style={{ width: 52, height: 42, padding: 0 }}
                      title="重新同步当前回合战况"
                      aria-label="重新同步战况"
                      onClick={() => {
                        audio.playSfx('click');
                        onReconnect();
                      }}
                    >
                      <HandPaintedIcon name="refresh" size={18} />
                    </button>
                  </>
                )
              ) : (
                <button
                  type="button"
                  className="pvp-gh-btn pvp-gh-btn--gold"
                  style={{ flex: 1, height: 42, fontSize: 15.5 }}
                  onClick={() => {
                    audio.playSfx('cardSnap');
                    onReturnToLobby();
                  }}
                >
                  {snapshot.isTownMirror ? '返回城镇' : '返回竞技场'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Match End Result Overlay (inline status layer, solid scrim, warm parchment GhibliFrame) */}
      {lastMatchEnd && resultState && (
        <div className="pvp-gh-result-scrim" role="status" aria-live="polite" aria-label="对战结算">
          <div className="pvp-gh-result-box">
            <GhibliFrame variant="wood_parchment" parchmentSurface showRivets>
              <div className="pvp-gh-result-inner">
                <div className="pvp-gh-result-crest">
                  <HandPaintedIcon
                    name={resultState.isWinner ? 'trophy' : resultState.isDraw ? 'star' : 'heart'}
                    size={38}
                  />
                </div>
                <div className="pvp-gh-result-title">
                  {resultState.isDraw
                    ? '势均力敌 · 平局！'
                    : resultState.isWinner
                      ? '对战大胜利！'
                      : '惜败一局，加油！'}
                </div>
                <div className="pvp-gh-result-reason">
                  {formatEndReason(lastMatchEnd.reason, resultState.isWinner, resultState.isDraw)}
                </div>

                {lastMatchEnd.isBotMatch && (
                  <div className="pvp-gh-bot-summary" aria-label={lastMatchEnd.isTownMirror ? '城镇留影对手信息' : '镜像AI对手信息'}>
                    <span className="pvp-gh-bot-chip">
                      {lastMatchEnd.isTownMirror ? '【城镇留影】' : '【镜像AI】'}
                    </span>
                    <span>
                      {lastMatchEnd.isTownMirror
                        ? `${lastMatchEnd.botSourceNickname ?? '训练师'} 的镜像 · ${lastMatchEnd.mirrorRule === 'fair_100' ? '公平 100 级同步' : '原等级切磋'}`
                        : `${lastMatchEnd.botSourceNickname ? `复制自 ${lastMatchEnd.botSourceNickname} 的阵容` : '联盟守门员'} · ${formatBotDifficultyLabel(lastMatchEnd.botDifficulty)}`}
                    </span>
                  </div>
                )}

                <div className="pvp-gh-result-stats">
                  <div className="pvp-gh-result-tile">
                    <span className="pvp-gh-result-k">回合与用时</span>
                    <span className="pvp-gh-result-v pvp-gh-num">
                      {lastMatchEnd.turns} 回合 · {formatDurationZh(lastMatchEnd.durationMs)}
                    </span>
                  </div>
                  <div className="pvp-gh-result-tile">
                    <span className="pvp-gh-result-k">
                      {lastMatchEnd.isTownMirror
                        ? '排位积分影响'
                        : lastMatchEnd.mode === 'ranked_fair'
                          ? `${lastMatchEnd.season} 排位积分`
                          : '友谊赛积分'}
                    </span>
                    <span
                      className={[
                        'pvp-gh-result-v pvp-gh-num',
                        !lastMatchEnd.isTownMirror &&
                        !lastMatchEnd.isFriendRoom &&
                        lastMatchEnd.mode === 'ranked_fair' &&
                        lastMatchEnd.ratingDelta > 0
                          ? 'pvp-gh-result-v--up'
                          : !lastMatchEnd.isTownMirror &&
                              !lastMatchEnd.isFriendRoom &&
                              lastMatchEnd.mode === 'ranked_fair' &&
                              lastMatchEnd.ratingDelta < 0
                            ? 'pvp-gh-result-v--down'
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
                  <div className="pvp-gh-result-note" data-town-mirror-reward="1">
                    {formatTownMirrorRewardSummary(lastMatchEnd.townMirrorReward)}
                  </div>
                )}
                {lastMatchEnd.isTownMirror && !lastMatchEnd.townMirrorReward && lastMatchEnd.reason === 'forfeit' && (
                  <div className="pvp-gh-result-note" data-town-mirror-reward="forfeit">
                    主动认输未发放本次鼓励奖励，不消耗今日留影切磋奖励次数
                  </div>
                )}
                {(() => {
                  const note = formatMatchRatingNote(lastMatchEnd);
                  return note ? <div className="pvp-gh-result-note">{note}</div> : null;
                })()}

                <div className="pvp-gh-result-actions">
                  {onPlayAgain && (
                    <button
                      type="button"
                      className="pvp-gh-btn pvp-gh-btn--gold"
                      style={{ flex: 1, height: 48, fontSize: 17 }}
                      onClick={() => {
                        audio.playSfx('cardSnap');
                        onPlayAgain();
                      }}
                    >
                      <HandPaintedIcon name="sword" size={18} />
                      再来一局！
                    </button>
                  )}
                  <button
                    type="button"
                    className="pvp-gh-btn pvp-gh-btn--wood"
                    style={{ flex: 1, height: 48, fontSize: 17 }}
                    onClick={() => {
                      audio.playSfx('uiClose');
                      onReturnToLobby();
                    }}
                  >
                    {lastMatchEnd.isTownMirror ? '返回城镇' : '返回竞技场'}
                  </button>
                </div>
              </div>
            </GhibliFrame>
          </div>
        </div>
      )}
    </div>
  );
};
