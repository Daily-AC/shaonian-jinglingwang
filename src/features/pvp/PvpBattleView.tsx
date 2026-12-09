import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getSkill } from '../../data/skills.ts';
import {
  SHINY_HURT_SPRITE_IDS,
  getHurtSpriteAssetPath,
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
import type { BattleStatKey, ElementType } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import {
  CrownStrip,
  GhibliEmptySlot,
  GhibliFrame,
  UiIcon,
} from '../../components/FlashChrome.tsx';
import { HandPaintedIcon, SpriteBallIcon, WeatherBadge } from '../../components/Icons.tsx';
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
  formatDurationZh,
  formatEndReason,
  formatShieldLabel,
  hpBarColor,
} from './pvpCopy.ts';
import '../../styles/pvp-ghibli.css';

export interface PvpBattleViewProps {
  snapshot: PvpBattleSnapshot;
  connectionStatus: PvpConnectionStatus;
  battleLog: readonly PvpLogItem[];
  lastMatchEnd: PvpMatchEndSummary | null;
  pendingAction: { turn: number; action: PvpActionKind; index: number } | null;
  opponentDisconnectedUntil: number | null;
  serverTimeOffsetMs: number;
  errorMessage: string | null;
  onAction: (action: PvpActionKind, index: number) => void;
  onReconnect: () => void;
  onReturnToLobby: () => void;
  onPlayAgain?: () => void;
  onClearError?: () => void;
}

const BATTLE_STATS: readonly BattleStatKey[] = ['atk', 'def', 'spatk', 'spdef', 'spd'];
const ARENA_BG_PATH = './assets/maps/battle_pvp_arena_ghibli.jpg';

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

/** Subtle inscribed golden arena rune ellipse (never a flat yellow pancake!) */
const ArenaRuneRing: React.FC<{ isSelf: boolean }> = ({ isSelf }) => {
  const strokeMain = isSelf ? 'rgba(255, 224, 126, 0.72)' : 'rgba(138, 220, 255, 0.68)';
  const strokeSoft = isSelf ? 'rgba(255, 244, 196, 0.36)' : 'rgba(204, 242, 255, 0.36)';
  return (
    <svg
      className="pvp-gh-rune-ring"
      viewBox="0 0 240 56"
      aria-hidden="true"
    >
      <ellipse cx="120" cy="28" rx="112" ry="22" fill="none" stroke={strokeMain} strokeWidth="2.2" />
      <ellipse cx="120" cy="28" rx="94" ry="16" fill="none" stroke={strokeSoft} strokeWidth="1.4" />
      <polygon points="120,2 125,8 120,12 115,8" fill={strokeMain} />
      <polygon points="120,54 125,48 120,44 115,48" fill={strokeMain} />
      <polygon points="4,28 13,25 18,28 13,31" fill={strokeMain} />
      <polygon points="236,28 227,25 222,28 227,31" fill={strokeMain} />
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

  const sp = getSpecies(speciesId);
  const hurtPath = isLowHp && !hurtFailed ? getHurtSpriteAssetPath(speciesId, isShiny && !shinyFailed) : null;
  const rawPath = hurtPath ?? getSpriteAssetPath(speciesId, isShiny && !shinyFailed);
  const shinyFilter = getSpriteShinyFilter(
    speciesId,
    isShiny,
    shinyFailed || (Boolean(hurtPath) && !SHINY_HURT_SPRITE_IDS.has(sp.spriteKey)),
  );
  const hurtDesat = isLowHp && !hurtPath ? 'saturate(0.86) brightness(0.95)' : undefined;
  const combinedFilter = [shinyFilter, hurtDesat].filter(Boolean).join(' ') || undefined;

  return (
    <img
      key={`${activeKey}:${hurtFailed ? 1 : 0}:${shinyFailed ? 1 : 0}`}
      src={assetUrl(rawPath)}
      alt={alt}
      draggable={false}
      className={className}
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
          isShiny={activePet.isShiny}
          isLowHp={false}
          facingLeft={!isSelf}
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
                {activePet.isShiny && <span className="pvp-gh-shiny-pill">异色</span>}
                <span style={{ marginLeft: 'auto', marginRight: 10 }}>
                  <CrownStrip quality={activePet.crownGrade} isShiny={activePet.isShiny} size={13} showEmpty={false} />
                </span>
              </>
            )}
          </>
        ) : (
          <>
            {activePet && (
              <>
                <span style={{ marginRight: 'auto', marginLeft: 10 }}>
                  <CrownStrip quality={activePet.crownGrade} isShiny={activePet.isShiny} size={13} showEmpty={false} />
                </span>
                {activePet.isShiny && <span className="pvp-gh-shiny-pill">异色</span>}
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
              对手 · {player.nickname}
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
  const [selfHitAnim, setSelfHitAnim] = useState(false);
  const [oppHitAnim, setOppHitAnim] = useState(false);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const prevHpRef = useRef<{ self: number; opp: number; turn: number } | null>(null);

  const selfPub = snapshot.yourSide === 'p1' ? snapshot.p1 : snapshot.p2;
  const oppPub = snapshot.yourSide === 'p1' ? snapshot.p2 : snapshot.p1;
  const selfActiveFull = snapshot.yourParty[selfPub.active.activeIndex];
  const oppActivePub = oppPub.party[oppPub.active.activeIndex];
  const waitingOppSwitch = Boolean(oppActivePub?.fainted && !snapshot.mustSwitch);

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

  useEffect(() => {
    if (showLogDrawer) {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [showLogDrawer, battleLog.length]);

  // Subtle turn impact shake & SFX when HP drops on turn update
  useEffect(() => {
    const sHp = selfActiveFull?.hp ?? 0;
    const oHp = oppActivePub?.hp ?? 0;
    const prev = prevHpRef.current;
    prevHpRef.current = { self: sHp, opp: oHp, turn: snapshot.turn };
    if (!prev || prev.turn === snapshot.turn) return;

    const timers: number[] = [];
    if (oHp < prev.opp) {
      setOppHitAnim(true);
      audio.playSfx('hit');
      timers.push(window.setTimeout(() => setOppHitAnim(false), 400));
    }
    if (sHp < prev.self) {
      setSelfHitAnim(true);
      if (oHp >= prev.opp) audio.playSfx('hit');
      timers.push(window.setTimeout(() => setSelfHitAnim(false), 400));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [snapshot.turn, selfActiveFull?.hp, oppActivePub?.hp]);

  // Hotkeys 1-4 for skills, Escape cancels inline forfeit confirm / log drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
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
        audio.playSfx('attack');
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

  return (
    <div className="pvp-gh-battle" role="region" aria-label="趣丸竞技场对战画面">
      {/* Full-bleed Sunlit Festival Colosseum Backdrop */}
      <img
        src={assetUrl(ARENA_BG_PATH)}
        alt=""
        draggable={false}
        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
        className="pvp-gh-battle-bg"
      />
      <div className="pvp-gh-battle-top-shade" aria-hidden="true" />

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

      {/* Arena Floor Fighters with Feathered Contact Shadows + Subtle Golden Rune Rings */}
      <div className="pvp-gh-stage-fighters">
        {/* Left: Player Active Fighter (facing right -> scaleX(1)) */}
        {selfActiveFull && (
          <div className="pvp-gh-fighter pvp-gh-fighter--left">
            <ArenaRuneRing isSelf />
            <div className="pvp-gh-ground-shadow" aria-hidden="true" />
            <div
              className={[
                'pvp-gh-fighter-pose',
                selfActiveFull.fainted
                  ? 'pvp-gh-fighter-pose--fainted'
                  : selfHitAnim
                    ? 'pvp-gh-fighter-pose--hit'
                    : 'pvp-gh-fighter-pose--idle-left',
              ].join(' ')}
            >
              <FighterSpriteImage
                speciesId={selfActiveFull.displaySpeciesId ?? selfActiveFull.speciesId}
                isShiny={selfActiveFull.isShiny}
                isLowHp={selfLowHp}
                facingLeft={false}
                alt={selfActiveFull.nickname || getSpecies(selfActiveFull.speciesId).name}
                className="pvp-gh-fighter-img"
              />
            </div>
          </div>
        )}

        {/* Right: Opponent Active Fighter (facing left -> scaleX(-1)) */}
        {oppActivePub && (
          <div className="pvp-gh-fighter pvp-gh-fighter--right">
            <ArenaRuneRing isSelf={false} />
            <div className="pvp-gh-ground-shadow" aria-hidden="true" />
            <div
              className={[
                'pvp-gh-fighter-pose',
                oppActivePub.fainted
                  ? 'pvp-gh-fighter-pose--fainted'
                  : oppHitAnim
                    ? 'pvp-gh-fighter-pose--hit'
                    : 'pvp-gh-fighter-pose--idle-right',
              ].join(' ')}
            >
              <FighterSpriteImage
                speciesId={oppActivePub.displaySpeciesId ?? oppActivePub.speciesId}
                isShiny={oppActivePub.isShiny}
                isLowHp={oppLowHp}
                facingLeft
                alt={oppActivePub.nickname || getSpecies(oppActivePub.speciesId).name}
                className="pvp-gh-fighter-img"
              />
            </div>
          </div>
        )}
      </div>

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
                          audio.playSfx('attack');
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
                            isShiny={pet.isShiny}
                            isLowHp={false}
                            facingLeft={false}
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
                  返回竞技场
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

                <div className="pvp-gh-result-stats">
                  <div className="pvp-gh-result-tile">
                    <span className="pvp-gh-result-k">回合与用时</span>
                    <span className="pvp-gh-result-v pvp-gh-num">
                      {lastMatchEnd.turns} 回合 · {formatDurationZh(lastMatchEnd.durationMs)}
                    </span>
                  </div>
                  <div className="pvp-gh-result-tile">
                    <span className="pvp-gh-result-k">
                      {lastMatchEnd.mode === 'ranked_fair'
                        ? `${lastMatchEnd.season} 排位积分`
                        : '友谊赛积分'}
                    </span>
                    <span
                      className={[
                        'pvp-gh-result-v pvp-gh-num',
                        lastMatchEnd.mode === 'ranked_fair' && lastMatchEnd.ratingDelta > 0
                          ? 'pvp-gh-result-v--up'
                          : lastMatchEnd.mode === 'ranked_fair' && lastMatchEnd.ratingDelta < 0
                            ? 'pvp-gh-result-v--down'
                            : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {lastMatchEnd.ratingBefore} → {lastMatchEnd.ratingAfter}
                      {lastMatchEnd.mode === 'ranked_fair'
                        ? ` (${lastMatchEnd.ratingDelta >= 0 ? `+${lastMatchEnd.ratingDelta}` : lastMatchEnd.ratingDelta})`
                        : ' (不扣分)'}
                    </span>
                  </div>
                </div>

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
                    返回竞技场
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
