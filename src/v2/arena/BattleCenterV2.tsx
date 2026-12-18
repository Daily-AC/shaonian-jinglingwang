/**
 * Clean-Room V2 Battle Center Single-Purpose 2014 Mini-Windows (`BattleCenterV2.tsx`).
 *
 * Exports 4 authentic single-purpose 2014 arena windows (plus barrel re-export of `DreamTowerV2`):
 *   - `KingBattleV2`    (`王者之战` — 罗克, 8-challenger symmetrical tournament bracket + Crown Shield)
 *   - `TianjiRaceV2`    (`田忌赛马` — 马克, 3v3 visible lineup strategic reordering)
 *   - `IllusionSpaceV2` (`幻象大作战` — 珍妮, Player 3 pets vs Cyan Mirror Clones)
 *   - `BrawlArenaV2`    (`精灵大乱斗` — 西恩, 6-sprite shuffled 3v3 randomizer)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import type { SpriteInstance } from '../../data/types.ts';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../../data/sprites.ts';
import { getTypeEffectiveness } from '../../data/typeChart.ts';
import { getDisplaySpeciesId } from '../../engine/core.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import { getV2QualityState } from '../runtime/qualityManager.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import {
  getV2QuotaActivity,
  getV2QuotaBlockingMessage,
  isV2QuotaExhausted,
  isV2QuotaUnready,
} from '../runtime/v2LiveBridge.ts';
import {
  cloneV2Save,
  getV2PetName,
} from '../runtime/v2SaveKernel.ts';
import {
  buildBrawlBattlePayload,
  buildIllusionBattlePayload,
  buildKingWarBattlePayload,
  buildThreeMemberPlayerTeam,
  buildTianjiBattlePayload,
  buildTianjiOpponentLineup,
  getAlivePartySprites,
  getArenaBaseLevel,
  KING_BRACKET_LEFT_SLOTS,
  KING_BRACKET_RIGHT_SLOTS,
  KING_WAR_ROUNDS,
  rollBrawlMatchup,
  type BattleCenterModalProps,
} from './battleCenterPresets.ts';
import './BattleCenterV2.css';

export { DreamTowerV2 } from './DreamTowerV2.tsx';
export type {
  BattleCenterLaunchPayload,
  BattleCenterModalProps,
  BattleCenterModeId,
} from './battleCenterPresets.ts';

/* ==================== Shared Sunlit Shell & Painted Pill Primitives ==================== */

const BcPaintedPill: React.FC<{
  label: string;
  disabled?: boolean;
  onClick: () => void;
  dataAttr?: Record<string, string>;
}> = ({ label, disabled = false, onClick, dataAttr }) => (
  <button
    type="button"
    disabled={disabled}
    className="v2-bc-pill"
    onClick={onClick}
    {...dataAttr}
  >
    <span className="v2-bc-pill-art" aria-hidden="true">
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-bc-pill-cap" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-bc-pill-mid" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-bc-pill-cap" />
    </span>
    <span className="v2-bc-pill-txt">{label}</span>
  </button>
);

const BcShellHeader: React.FC<{
  ribbonLabel: string;
  closeLabel: string;
  onClose: () => void;
}> = ({ ribbonLabel, closeLabel, onClose }) => (
  <>
    <div className="v2-bc-ribbon" aria-hidden="true">
      <img
        src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
        alt=""
        className="v2-bc-ribbon-img"
      />
      <h2 className="v2-bc-ribbon-title">{ribbonLabel}</h2>
    </div>
    <button
      type="button"
      className="v2-bc-close-btn"
      aria-label={closeLabel}
      data-v2-autofocus="true"
      onClick={() => {
        try {
          audio.playSfx('click');
        } catch {
          // ignore
        }
        onClose();
      }}
    >
      <img
        src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
        alt=""
        className="v2-bc-close-img"
      />
    </button>
  </>
);

function evaluateTianjiMatchup(
  mine: SpriteInstance,
  foe: SpriteInstance,
): { verdict: 'adv' | 'even' | 'dis'; label: string } {
  const mySp = getSpecies(mine.speciesId);
  const foeSp = getSpecies(foe.speciesId);
  let bestMine = 1;
  for (const t of mySp.types) {
    bestMine = Math.max(bestMine, getTypeEffectiveness(t, foeSp.types).mult);
  }
  let bestFoe = 1;
  for (const t of foeSp.types) {
    bestFoe = Math.max(bestFoe, getTypeEffectiveness(t, mySp.types).mult);
  }
  const lvDiff = mine.level - foe.level;
  const score = lvDiff + (bestMine >= 2 ? 4 : bestMine < 1 ? -2 : 0) - (bestFoe >= 2 ? 4 : bestFoe < 1 ? -2 : 0);
  if (score >= 2) return { verdict: 'adv', label: '我方占优' };
  if (score <= -2) return { verdict: 'dis', label: '对手更强' };
  return { verdict: 'even', label: '势均力敌' };
}

/* ==================== 1. KingBattleV2 (`王者之战` — 罗克) ==================== */

export const KingBattleV2: React.FC<BattleCenterModalProps> = ({
  save,
  onLaunchBattle,
  onRequireHeal,
  onClose,
  onToast,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-bc-king-esc', true, onClose, 78);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
  }, []);

  const currentRound = Math.max(
    0,
    Math.min(
      KING_WAR_ROUNDS.length - 1,
      Math.floor(Number(save.flags.v2KingRound ?? save.flags.kingRound ?? 0)),
    ),
  );
  const kingTitles = Math.max(
    save.stats.kingWarTitles,
    Math.floor(Number(save.flags.v2KingTitles ?? 0)),
  );
  const roundDef = KING_WAR_ROUNDS[currentRound]!;
  const aliveParty = useMemo(() => getAlivePartySprites(save), [save]);
  const baseLv = useMemo(() => getArenaBaseLevel(save), [save]);
  const playerDisplayName = save.playerName.trim() || '星焰少年';
  const leadPet = aliveParty[0] ?? save.party[0] ?? null;

  const handleChallenge = () => {
    if (aliveParty.length === 0) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast('请先在治疗仪回复精灵体力！');
      onRequireHeal?.();
      return;
    }
    try {
      audio.playSfx('turnBanner');
    } catch {
      // ignore
    }
    onLaunchBattle(buildKingWarBattlePayload(save, currentRound));
  };

  const renderSlotState = (slotName: string, side: 'left' | 'right', idx: number): string => {
    if (side === 'left' && idx === 0) return 'player';
    if (side === 'left' && idx === 1 && currentRound === 0) return 'active-rival';
    if (side === 'left' && idx === 2 && currentRound === 1) return 'active-rival';
    if (side === 'right' && idx === 2 && currentRound === 2) return 'active-rival';
    if (side === 'right' && idx === 3 && currentRound === 3) return 'active-rival';
    if (side === 'left' && idx === 1 && currentRound > 0) return 'eliminated';
    if (side === 'left' && idx === 2 && currentRound > 1) return 'eliminated';
    if (side === 'right' && idx === 2 && currentRound > 2) return 'eliminated';
    return slotName ? 'idle' : 'idle';
  };

  return (
    <div
      ref={rootRef}
      className="v2-bc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="王者之战"
      data-v2-screen="king_war"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-bc-shell v2-bc-shell--king">
        <BcShellHeader ribbonLabel="王者之战" closeLabel="关闭王者之战" onClose={onClose} />

        <div className="v2-bc-board v2-bc-board--king" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Top Bar: Instructor 罗克 + Round Stage + Championship / Reputation Badges */}
          <div className="v2-bc-topbar">
            <div className="v2-bc-top-left">
              <div className="v2-bc-npc-badge">
                <img
                  src={assetUrl('./assets/npcs/rock.png')}
                  alt="王者教官 罗克"
                  className="v2-bc-npc-mini"
                  onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                />
                <span className="v2-bc-npc-badge-txt">王者教官 · 罗克</span>
              </div>
              <span className="v2-bc-stage-chip">
                当前赛程：<strong>{roundDef.stageName}</strong>（第 {currentRound + 1}/4 轮）
              </span>
            </div>
            <div className="v2-bc-top-right">
              <span className="v2-bc-gold-chip">
                已获冠军 <strong>{kingTitles}</strong> 次
              </span>
              <span className="v2-bc-sky-chip">
                声望 <strong>{save.reputation.toLocaleString()}</strong>
              </span>
            </div>
          </div>

          {/* Centerpiece: Symmetrical 8-Slot Tournament Bracket Tree + Glowing Golden Crown Shield */}
          <div className="v2-bc-king-bracket-box" style={getSunnyTile9SliceStyle(14, 10)}>
            {/* Left 4 Challengers */}
            <div className="v2-bc-king-col v2-bc-king-col--left">
              {KING_BRACKET_LEFT_SLOTS.map((rawName, idx) => {
                const label = rawName === 'PLAYER' ? playerDisplayName : rawName;
                const st = renderSlotState(rawName, 'left', idx);
                return (
                  <div
                    key={`kl-${idx}`}
                    className={`v2-bc-king-slot v2-bc-king-slot--${st}`}
                  >
                    {idx === 0 && leadPet && (
                      <img
                        src={assetUrl(getSpriteAssetPath(getDisplaySpeciesId(leadPet), leadPet.isShiny))}
                        alt=""
                        className="v2-bc-king-slot-pet"
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                    )}
                    <span className="v2-bc-king-slot-name">{label}</span>
                    {st === 'player' && <span className="v2-bc-king-mini-tag v2-bc-king-mini-tag--me">我方</span>}
                    {st === 'active-rival' && <span className="v2-bc-king-mini-tag v2-bc-king-mini-tag--foe">本轮</span>}
                  </div>
                );
              })}
            </div>

            {/* Center SVG Bracket Connectors + Radiant Golden Crown Shield + Current Match Card */}
            <div className="v2-bc-king-center">
              <svg
                viewBox="0 0 420 264"
                className="v2-bc-king-tree-svg"
                aria-hidden="true"
              >
                {/* Left Bracket Branches (4 -> 2 -> 1 -> Center) */}
                <path
                  d="M 2 34 H 46 V 98 H 2 M 46 66 H 98 V 132 H 146"
                  fill="none"
                  stroke={currentRound >= 0 ? '#F59E0B' : '#D6B27A'}
                  strokeWidth={currentRound >= 0 ? '4.5' : '3'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M 2 166 H 46 V 230 H 2 M 46 198 H 98 V 132"
                  fill="none"
                  stroke={currentRound >= 1 ? '#F59E0B' : '#D6B27A'}
                  strokeWidth={currentRound >= 1 ? '4.2' : '3'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Right Bracket Branches (4 -> 2 -> 1 -> Center) */}
                <path
                  d="M 418 34 H 374 V 98 H 418 M 374 66 H 322 V 132 H 274"
                  fill="none"
                  stroke="#D6B27A"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M 418 166 H 374 V 230 H 418 M 374 198 H 322 V 132"
                  fill="none"
                  stroke={currentRound >= 2 ? '#FF6B2B' : '#D6B27A'}
                  strokeWidth={currentRound >= 2 ? '4.5' : '3'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Final Championship Connector into Crown Shield */}
                <line
                  x1="146"
                  y1="132"
                  x2="274"
                  y2="132"
                  stroke={currentRound >= 3 ? '#FF5A36' : '#EAB308'}
                  strokeWidth={currentRound >= 3 ? '5' : '3.2'}
                  strokeDasharray={currentRound >= 3 ? undefined : '6 5'}
                />
                {/* Active Node Medallions */}
                <circle cx="46" cy="66" r="6" fill={currentRound >= 1 ? '#4ADE80' : '#FFE066'} stroke="#3E1F0D" strokeWidth="2.2" />
                <circle cx="98" cy="132" r="6.5" fill={currentRound >= 2 ? '#4ADE80' : '#FFE066'} stroke="#3E1F0D" strokeWidth="2.2" />
                <circle cx="322" cy="132" r="6.5" fill={currentRound >= 3 ? '#FF5A36' : '#FDE68A'} stroke="#3E1F0D" strokeWidth="2.2" />
                <circle cx="374" cy="198" r="6" fill={currentRound >= 2 ? '#FF5A36' : '#FDE68A'} stroke="#3E1F0D" strokeWidth="2.2" />
              </svg>

              {/* Glowing Central Golden Crown Shield (`世界总冠军`) */}
              <div className="v2-bc-king-emblem">
                <div className="v2-bc-king-sunburst" aria-hidden="true" />
                <svg
                  width="92"
                  height="100"
                  viewBox="0 0 92 100"
                  className="v2-bc-king-shield-svg"
                  role="img"
                  aria-label="世界总冠军金盾徽章"
                >
                  <defs>
                    <linearGradient id="v2BcShieldOuter" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FFF7B2" />
                      <stop offset="48%" stopColor="#F59E0B" />
                      <stop offset="100%" stopColor="#B45309" />
                    </linearGradient>
                    <linearGradient id="v2BcShieldInner" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#FF7A2F" />
                      <stop offset="100%" stopColor="#C81E1E" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M46 4 L82 18 V50 C82 72 67 86 46 95 C25 86 10 72 10 50 V18 Z"
                    fill="url(#v2BcShieldOuter)"
                    stroke="#3E1F0D"
                    strokeWidth="4.2"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M46 13 L73 24 V49 C73 66 61 77 46 85 C31 77 19 66 19 49 V24 Z"
                    fill="url(#v2BcShieldInner)"
                    stroke="#FFF4B8"
                    strokeWidth="2.5"
                    strokeLinejoin="round"
                  />
                  {/* Golden Crown */}
                  <path
                    d="M27 60 L24 37 L36 46 L46 31 L56 46 L68 37 L65 60 Z"
                    fill="#FFE14D"
                    stroke="#3E1F0D"
                    strokeWidth="2.8"
                    strokeLinejoin="round"
                  />
                  <rect x="27" y="61" width="38" height="7" rx="3" fill="#FBBF24" stroke="#3E1F0D" strokeWidth="2.2" />
                  <circle cx="46" cy="29" r="3.4" fill="#FFFDF0" stroke="#3E1F0D" strokeWidth="1.8" />
                  <circle cx="24" cy="35" r="2.8" fill="#FFFDF0" stroke="#3E1F0D" strokeWidth="1.6" />
                  <circle cx="68" cy="35" r="2.8" fill="#FFFDF0" stroke="#3E1F0D" strokeWidth="1.6" />
                </svg>
                <span className="v2-bc-king-crown-title">世界总冠军</span>
              </div>

              {/* Compact Current Opponent Lineup Strip */}
              <div className="v2-bc-king-rival-card" style={getSunnyTile9SliceStyle(9, 6)}>
                <div className="v2-bc-king-rival-head">
                  <span className="v2-bc-king-rival-kicker">本轮对手</span>
                  <strong>{roundDef.opponentName}</strong>
                  <span className="v2-bc-lv-chip">
                    Lv.{Math.max(15, Math.min(100, baseLv + roundDef.levelDelta))}~
                    {Math.max(17, Math.min(100, baseLv + roundDef.levelDelta + 2))}
                  </span>
                </div>
                <div className="v2-bc-king-rival-pets">
                  {roundDef.speciesIds.map((sid) => {
                    const sp = getSpecies(sid);
                    return (
                      <div key={sid} className="v2-bc-king-rival-pet">
                        <img
                          src={assetUrl(getSpriteAssetPath(sid))}
                          alt={sp.name}
                          className="v2-bc-king-rival-thumb"
                          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                        />
                        <ElementOrbBadge element={sp.types[0]} size={18} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right 4 Challengers */}
            <div className="v2-bc-king-col v2-bc-king-col--right">
              {KING_BRACKET_RIGHT_SLOTS.map((name, idx) => {
                const st = renderSlotState(name, 'right', idx);
                return (
                  <div
                    key={`kr-${idx}`}
                    className={`v2-bc-king-slot v2-bc-king-slot--${st}`}
                  >
                    <span className="v2-bc-king-slot-name">{name}</span>
                    {st === 'active-rival' && (
                      <span className="v2-bc-king-mini-tag v2-bc-king-mini-tag--foe">
                        {currentRound === 3 ? '决战' : '本轮'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bottom Reward Strip + ONE Giant Golden Primary CTA */}
          <div className="v2-bc-footer-bar" style={getSunnyTile9SliceStyle(10, 7)}>
            <div className="v2-bc-reward-strip">
              <span className="v2-bc-reward-main">
                本轮胜出：<strong>+{roundDef.rewardPearls.toLocaleString()} 珍珠</strong> ·{' '}
                <strong>+{roundDef.rewardReputation} 声望</strong>
              </span>
              <span className="v2-bc-reward-grand">
                夺冠大奖：30,000 珍珠 + 200 声望
              </span>
            </div>
            <ActionPlateButton
              tone="gold"
              size="md"
              className="v2-bc-cta-wide"
              label={currentRound === 3 ? '冲击世界总冠军' : '挑战本轮对手'}
              dataAttrs={{ 'data-v2-bc-launch': 'king_war' }}
              onClick={handleChallenge}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 2. TianjiRaceV2 (`田忌赛马` — 马克) ==================== */

export const TianjiRaceV2: React.FC<BattleCenterModalProps> = (props) => {
  // Save hydration recreates the party array. Reset the draft only when the eligible roster changes.
  const aliveParty = getAlivePartySprites(props.save);
  const rosterKey = JSON.stringify(aliveParty.map((pet) => pet.uid));
  return <TianjiLineup key={rosterKey} {...props} aliveParty={aliveParty} />;
};

const TianjiLineup: React.FC<BattleCenterModalProps & { aliveParty: SpriteInstance[] }> = ({
  aliveParty,
  save,
  onLaunchBattle,
  onRequireHeal,
  onClose,
  onToast,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-bc-tianji-esc', true, onClose, 78);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
  }, []);

  const baseLv = useMemo(() => getArenaBaseLevel(save), [save]);
  const [rivalSeed, setRivalSeed] = useState(0);

  const opponentLineup = useMemo(
    () => buildTianjiOpponentLineup(baseLv, rivalSeed),
    [baseLv, rivalSeed],
  );

  // Keep rentals stable, but resolve real pets against the latest HP, skills and stats.
  const [rentals] = useState(() =>
    aliveParty.length < 3
      ? buildThreeMemberPlayerTeam(aliveParty, baseLv, 'tj_init').team.slice(aliveParty.length)
      : [],
  );
  const roster = [...aliveParty, ...rentals];
  const [orderedTeamUids, setOrderedTeamUids] = useState(() => roster.slice(0, 3).map((pet) => pet.uid));
  const orderedTeam = orderedTeamUids.map((uid) => roster.find((pet) => pet.uid === uid)!);

  const moveSlot = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= orderedTeam.length) return;
    try {
      audio.playSfx('cardSnap');
    } catch {
      // ignore
    }
    setOrderedTeamUids((prev) => {
      const copy = [...prev];
      const a = copy[index]!;
      const b = copy[nextIdx]!;
      copy[index] = b;
      copy[nextIdx] = a;
      return copy;
    });
  };

  const cycleReserveIntoSlot = (slotIndex: number) => {
    if (aliveParty.length <= 3) return;
    const currentAliveIdx = aliveParty.findIndex((pet) => pet.uid === orderedTeamUids[slotIndex]);
    for (let step = 1; step <= aliveParty.length; step += 1) {
      const cand = aliveParty[(Math.max(0, currentAliveIdx) + step) % aliveParty.length]!;
      if (!orderedTeamUids.includes(cand.uid)) {
        try {
          audio.playSfx('click');
        } catch {
          // ignore
        }
        setOrderedTeamUids((prev) => {
          const copy = [...prev];
          copy[slotIndex] = cand.uid;
          return copy;
        });
        return;
      }
    }
  };

  const matchups = orderedTeam.map((mine, idx) => evaluateTianjiMatchup(mine, opponentLineup[idx]!.sprite));
  const advCount = matchups.filter((m) => m.verdict === 'adv').length;

  const handleStartRace = () => {
    if (aliveParty.length === 0) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast('请先在治疗仪回复精灵体力！');
      onRequireHeal?.();
      return;
    }
    try {
      audio.playSfx('turnBanner');
    } catch {
      // ignore
    }
    onLaunchBattle(buildTianjiBattlePayload(save, orderedTeam, opponentLineup));
  };

  return (
    <div
      ref={rootRef}
      className="v2-bc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="田忌赛马"
      data-v2-screen="tianji"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-bc-shell v2-bc-shell--tianji">
        <BcShellHeader ribbonLabel="田忌赛马" closeLabel="关闭田忌赛马" onClose={onClose} />

        <div className="v2-bc-board v2-bc-board--tianji" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Top-left: Instructor 马克 + Concise 2-Line Strategy Rule */}
          <div className="v2-bc-tj-header" style={getSunnyTile9SliceStyle(10, 7)}>
            <img
              src={assetUrl('./assets/npcs/mark.png')}
              alt="赛马教官 马克"
              className="v2-bc-tj-mark-img"
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            />
            <div className="v2-bc-tj-rule">
              <div className="v2-bc-tj-rule-head">
                <strong>赛马教官 · 马克</strong>
                <span className="v2-bc-gold-chip">胜场 +3,000 珍珠 · +30 声望</span>
              </div>
              <p className="v2-bc-tj-rule-txt">
                调整我方 3 只出战顺序，用弱宠消耗对方强宠，赢下三局两胜！
                {rentals.length > 0 ? '（不足 3 只已自动补齐助阵伙伴）' : ''}
              </p>
            </div>
            <BcPaintedPill
              label="换一组对手"
              onClick={() => {
                try {
                  audio.playSfx('cardSnap');
                } catch {
                  // ignore
                }
                setRivalSeed((n) => n + 1);
              }}
            />
          </div>

          {/* Center Matchup Board: 3 Side-by-Side VS Rows (`第 1 局 / 第 2 局 / 第 3 局`) */}
          <div className="v2-bc-tj-rows">
            {orderedTeam.map((myPet, idx) => {
              const foeSlot = opponentLineup[idx]!;
              const foePet = foeSlot.sprite;
              const myDisp = getDisplaySpeciesId(myPet);
              const mySp = getSpecies(myPet.speciesId);
              const foeSp = getSpecies(foePet.speciesId);
              const myShiny = getSpriteShinyFilter(myDisp, myPet.isShiny, false);
              const evalRes = matchups[idx]!;

              return (
                <div
                  key={`tj-row-${idx}`}
                  className="v2-bc-tj-row"
                  style={getSunnyTile9SliceStyle(11, 7)}
                >
                  {/* Player Side + 1-Click Reorder Controls */}
                  <div className="v2-bc-tj-side v2-bc-tj-side--player">
                    <div className="v2-bc-tj-order-btns">
                      <button
                        type="button"
                        className="v2-bc-order-btn"
                        disabled={idx === 0}
                        aria-label={`将第 ${idx + 1} 局精灵上移`}
                        data-v2-tj-up={String(idx)}
                        onClick={() => moveSlot(idx, -1)}
                      >
                        上移
                      </button>
                      <button
                        type="button"
                        className="v2-bc-order-btn"
                        disabled={idx === orderedTeam.length - 1}
                        aria-label={`将第 ${idx + 1} 局精灵下移`}
                        data-v2-tj-down={String(idx)}
                        onClick={() => moveSlot(idx, 1)}
                      >
                        下移
                      </button>
                    </div>

                    <div className="v2-bc-tj-pet-thumb-box">
                      <img
                        src={assetUrl(getSpriteAssetPath(myDisp, myPet.isShiny))}
                        alt={getV2PetName(myPet)}
                        className="v2-bc-tj-pet-img"
                        style={myShiny ? { filter: myShiny } : undefined}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                    </div>

                    <div className="v2-bc-tj-pet-info">
                      <div className="v2-bc-tj-pet-top">
                        <strong>{getV2PetName(myPet)}</strong>
                        <ElementOrbBadge element={mySp.types[0]} size={20} />
                      </div>
                      <div className="v2-bc-tj-pet-sub">
                        <span className="v2-bc-lv-chip">Lv.{myPet.level}</span>
                        {aliveParty.length > 3 && (
                          <button
                            type="button"
                            className="v2-bc-swap-mini"
                            onClick={() => cycleReserveIntoSlot(idx)}
                          >
                            换宠
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Center Round Badge + VS + Live Tactical Verdict */}
                  <div className="v2-bc-tj-mid">
                    <span className="v2-bc-tj-round-tag">第 {idx + 1} 局</span>
                    <span className="v2-bc-tj-vs">VS</span>
                    <span className={`v2-bc-tj-verdict v2-bc-tj-verdict--${evalRes.verdict}`}>
                      {evalRes.label}
                    </span>
                  </div>

                  {/* Opponent Side (Visible Strong / Mid / Weak Lineup) */}
                  <div className="v2-bc-tj-side v2-bc-tj-side--enemy">
                    <div className="v2-bc-tj-pet-info v2-bc-tj-pet-info--right">
                      <div className="v2-bc-tj-pet-top v2-bc-tj-pet-top--right">
                        <ElementOrbBadge element={foeSp.types[0]} size={20} />
                        <strong>{foeSp.name}</strong>
                      </div>
                      <div className="v2-bc-tj-pet-sub v2-bc-tj-pet-sub--right">
                        <span className={`v2-bc-tier-tag v2-bc-tier-tag--${foeSlot.tier}`}>
                          {foeSlot.tierLabel}
                        </span>
                        <span className="v2-bc-lv-chip">Lv.{foePet.level}</span>
                      </div>
                    </div>

                    <div className="v2-bc-tj-pet-thumb-box v2-bc-tj-pet-thumb-box--foe">
                      <img
                        src={assetUrl(getSpriteAssetPath(foePet.speciesId))}
                        alt={foeSp.name}
                        className="v2-bc-tj-pet-img v2-bc-flip-left"
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Bar: Tactical Summary + ONE Giant Golden Primary CTA */}
          <div className="v2-bc-footer-bar" style={getSunnyTile9SliceStyle(10, 7)}>
            <div className="v2-bc-reward-strip">
              <span className="v2-bc-reward-main">
                排阵预览：<strong>{advCount} / 3 局占优</strong>
                {advCount >= 2 ? '（好策略，稳操胜券！）' : '（试试调整上下顺序避开对方上等马！）'}
              </span>
            </div>
            <ActionPlateButton
              tone="gold"
              size="md"
              className="v2-bc-cta-wide"
              label="开始田忌赛马"
              dataAttrs={{ 'data-v2-bc-launch': 'tianji' }}
              onClick={handleStartRace}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 3. IllusionSpaceV2 (`幻象大作战` — 珍妮) ==================== */

export const IllusionSpaceV2: React.FC<BattleCenterModalProps> = ({
  save,
  quota,
  onUpdateSave,
  onLaunchBattle,
  onRequireHeal,
  onClose,
  onToast,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const illusionBusyRef = useRef(false);
  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-bc-illusion-esc', true, onClose, 78);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
  }, []);

  const aliveParty = useMemo(() => getAlivePartySprites(save), [save]);
  const topThree = useMemo(() => {
    const src = aliveParty.length > 0 ? aliveParty : save.party;
    return src.slice(0, 3);
  }, [aliveParty, save.party]);

  const illusionQuotaAct = getV2QuotaActivity(quota, 'illusion');
  const illusionQuotaUnready = isV2QuotaUnready(quota, 'illusion');
  const illusionQuotaExhausted = isV2QuotaExhausted(quota, 'illusion');

  const handleLaunchIllusion = async () => {
    if (illusionBusyRef.current) return;
    // Always verify alive party FIRST so all-0-HP NEVER deducts illusion quota or daily.illusionLeft!
    if (aliveParty.length === 0) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast('请先在治疗仪回复精灵体力！');
      onRequireHeal?.();
      return;
    }
    if (illusionQuotaUnready) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    if (illusionQuotaExhausted || (!illusionQuotaAct && (save.daily.illusionLeft ?? 0) <= 0)) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast('今日幻象大作战次数已用完，明日 00:00 准时刷新哦！');
      return;
    }
    if (illusionQuotaAct && quota) {
      illusionBusyRef.current = true;
      try {
        const qRes = await quota.consume('illusion', 1);
        if (!qRes) {
          onToast('今日幻象大作战次数不足，可使用重置券补充次数哦！');
          return;
        }
        const rem = qRes.activity.remaining;
        if (rem !== null) {
          onUpdateSave((prev) => {
            const next = cloneV2Save(prev);
            next.daily.illusionLeft = Math.max(0, rem);
            return next;
          });
        }
      } finally {
        illusionBusyRef.current = false;
      }
    } else {
      onUpdateSave((prev) => {
        const next = cloneV2Save(prev);
        next.daily.illusionLeft = Math.max(0, (next.daily.illusionLeft ?? 1) - 1);
        return next;
      });
    }
    try {
      audio.playSfx('turnBanner');
    } catch {
      // ignore
    }
    onLaunchBattle(buildIllusionBattlePayload(save, aliveParty.slice(0, 3)));
  };

  return (
    <div
      ref={rootRef}
      className="v2-bc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="幻象大作战"
      data-v2-screen="illusion"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-bc-shell v2-bc-shell--illusion">
        <BcShellHeader ribbonLabel="幻象大作战" closeLabel="关闭幻象大作战" onClose={onClose} />

        <div className="v2-bc-board v2-bc-board--illusion" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Dramatic Split Banner: Player Top 3 Alive Pets VS Glowing Cyan Mirror Clones */}
          <div className="v2-bc-il-banner" style={getSunnyTile9SliceStyle(14, 10)}>
            <div className="v2-bc-il-side v2-bc-il-side--real">
              <span className="v2-bc-il-side-tag v2-bc-il-side-tag--real">我方主力阵容</span>
              <div className="v2-bc-il-trio">
                {topThree.map((pet, idx) => {
                  const disp = getDisplaySpeciesId(pet);
                  const sp = getSpecies(pet.speciesId);
                  const shinyFilter = getSpriteShinyFilter(disp, pet.isShiny, false);
                  return (
                    <div
                      key={`il-real-${pet.uid}`}
                      className={`v2-bc-il-slot${idx === 0 ? ' v2-bc-il-slot--lead' : ''}`}
                    >
                      <img
                        src={assetUrl(getSpriteAssetPath(disp, pet.isShiny))}
                        alt={getV2PetName(pet)}
                        className="v2-bc-il-sprite v2-bc-breathe"
                        style={shinyFilter ? { filter: shinyFilter } : undefined}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                      <div className="v2-bc-il-cap">
                        <span className="v2-bc-il-cap-name">
                          <ElementOrbBadge element={sp.types[0]} size={16} />
                          <strong>{getV2PetName(pet)}</strong>
                        </span>
                        <span className="v2-bc-il-cap-lv">Lv.{pet.level}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bold Comic VS Emblem Center Divider */}
            <div className="v2-bc-il-vs-wrap" aria-hidden="true">
              <img
                src={assetUrl('./assets/v2/story/vs_emblem.png')}
                alt=""
                className="v2-bc-il-vs-img"
              />
            </div>

            {/* Right Half: Glowing Cyan Mirror Clones */}
            <div className="v2-bc-il-side v2-bc-il-side--mirror">
              <span className="v2-bc-il-side-tag v2-bc-il-side-tag--mirror">真实镜像幻象</span>
              <div className="v2-bc-il-trio">
                {topThree.map((pet, idx) => {
                  const disp = getDisplaySpeciesId(pet);
                  const sp = getSpecies(pet.speciesId);
                  return (
                    <div
                      key={`il-clone-${pet.uid}`}
                      className={`v2-bc-il-slot${idx === 0 ? ' v2-bc-il-slot--lead' : ''}`}
                    >
                      <img
                        src={assetUrl(getSpriteAssetPath(disp, pet.isShiny))}
                        alt={`${getV2PetName(pet)} 幻象`}
                        className="v2-bc-il-sprite v2-bc-il-mirror-img v2-bc-breathe"
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                      <div className="v2-bc-il-cap v2-bc-il-cap--mirror">
                        <span className="v2-bc-il-cap-name">
                          <ElementOrbBadge element={sp.types[0]} size={16} />
                          <strong>{sp.name}</strong>
                        </span>
                        <span className="v2-bc-il-cap-lv">Lv.{pet.level}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Bottom Row: Instructor 珍妮 + Rule Box + ONE Giant Golden Primary CTA */}
          <div className="v2-bc-npc-footer" style={getSunnyTile9SliceStyle(12, 8)}>
            <div className="v2-bc-npc-breakout">
              <img
                src={assetUrl('./assets/v2/overworld/npc_jenny_v2.png')}
                alt="幻象教官 珍妮"
                className="v2-bc-npc-breakout-img v2-bc-npc-breakout-img--jenny"
                onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              />
            </div>

            <div className="v2-bc-npc-rule-col">
              <div className="v2-bc-npc-rule-head">
                <strong>幻象教官 · 珍妮</strong>
                <span className="v2-bc-sky-chip">全队经验 ×1.85</span>
                <span className="v2-bc-gold-chip">胜场 +2,500 珍珠</span>
              </div>
              <p className="v2-bc-npc-rule-copy">
                珍妮会复制你的主力阵容制造真实幻象，战胜镜像平分全队丰厚经验！
              </p>
            </div>

            <ActionPlateButton
              tone="gold"
              size="md"
              className="v2-bc-cta-wide"
              label="挑战真实幻象"
              dataAttrs={{ 'data-v2-bc-launch': 'illusion' }}
              onClick={handleLaunchIllusion}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 4. BrawlArenaV2 (`精灵大乱斗` — 西恩) ==================== */

export const BrawlArenaV2: React.FC<BattleCenterModalProps> = ({
  save,
  onLaunchBattle,
  onRequireHeal,
  onClose,
  onToast,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const shuffleTweenRef = useRef<gsap.core.Tween | null>(null);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-bc-brawl-esc', true, onClose, 78);

  const [seed, setSeed] = useState<number>(() => Math.floor(Date.now() % 100000));
  const aliveParty = useMemo(() => getAlivePartySprites(save), [save]);
  const matchup = useMemo(() => rollBrawlMatchup(save, seed), [save, seed]);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
    return () => {
      shuffleTweenRef.current?.kill();
    };
  }, []);

  const handleReshuffle = () => {
    try {
      audio.playSfx('cardSnap');
    } catch {
      // ignore
    }
    setSeed((s) => s + 137 + Math.floor(Math.random() * 97));
    if (gridRef.current && !getV2QualityState().reducedMotionActive) {
      const cards = gridRef.current.querySelectorAll('.v2-bc-br-card');
      shuffleTweenRef.current?.kill();
      shuffleTweenRef.current = gsap.fromTo(
        cards,
        { scale: 0.84, y: 10, opacity: 0.55 },
        {
          scale: 1,
          y: 0,
          opacity: 1,
          duration: 0.34,
          stagger: 0.04,
          ease: 'back.out(1.7)',
        },
      );
    }
  };

  const handleStartBrawl = () => {
    if (aliveParty.length === 0) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast('请先在治疗仪回复精灵体力！');
      onRequireHeal?.();
      return;
    }
    try {
      audio.playSfx('turnBanner');
    } catch {
      // ignore
    }
    onLaunchBattle(buildBrawlBattlePayload(save, matchup));
  };

  const playerEntries = matchup.entries.filter((e) => e.assignedSide === 'player');
  const enemyEntries = matchup.entries.filter((e) => e.assignedSide === 'enemy');

  return (
    <div
      ref={rootRef}
      className="v2-bc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="精灵大乱斗"
      data-v2-screen="brawl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-bc-shell v2-bc-shell--brawl">
        <BcShellHeader ribbonLabel="精灵大乱斗" closeLabel="关闭精灵大乱斗" onClose={onClose} />

        <div className="v2-bc-board v2-bc-board--brawl" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Top Bar: Mode Tag + Reward Pill + Reshuffle Preview Button */}
          <div className="v2-bc-topbar">
            <div className="v2-bc-top-left">
              <span className="v2-bc-stage-chip">
                玩法：<strong>随机抽签 3v3</strong>
              </span>
              <span className="v2-bc-gold-chip">
                胜场奖励：<strong>+9 点努力值池 + 2,500 珍珠</strong>
              </span>
            </div>
            <BcPaintedPill
              label="重新洗牌预览"
              dataAttr={{ 'data-v2-br-shuffle': 'true' }}
              onClick={handleReshuffle}
            />
          </div>

          {/* Center Playful Randomizer Stage: 6-Sprite Shuffled 3v3 Showdown */}
          <div ref={gridRef} className="v2-bc-br-stage" style={getSunnyTile9SliceStyle(14, 10)}>
            {/* Left Squad: Shuffled Player 3 */}
            <div className="v2-bc-br-team v2-bc-br-team--player">
              <span className="v2-bc-br-team-badge v2-bc-br-team-badge--player">本局我方抽中</span>
              <div className="v2-bc-br-cards">
                {playerEntries.map((entry) => {
                  const sp = getSpecies(entry.sprite.speciesId);
                  const disp = getDisplaySpeciesId(entry.sprite);
                  const shiny = getSpriteShinyFilter(disp, entry.sprite.isShiny, false);
                  return (
                    <div key={entry.sprite.uid} className="v2-bc-br-card">
                      <span
                        className={`v2-bc-br-origin v2-bc-br-origin--${entry.origin}`}
                      >
                        {entry.origin === 'player' ? '我方池' : '西恩池'}
                      </span>
                      <img
                        src={assetUrl(getSpriteAssetPath(disp, entry.sprite.isShiny))}
                        alt={sp.name}
                        className="v2-bc-br-sprite"
                        style={shiny ? { filter: shiny } : undefined}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                      <div className="v2-bc-br-card-foot">
                        <ElementOrbBadge element={sp.types[0]} size={17} />
                        <strong>{sp.name}</strong>
                      </div>
                      <span className="v2-bc-br-lv">Lv.{entry.sprite.level}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Center VS Comic Burst */}
            <div className="v2-bc-br-vs" aria-hidden="true">
              <img
                src={assetUrl('./assets/v2/story/vs_emblem.png')}
                alt=""
                className="v2-bc-br-vs-img"
              />
            </div>

            {/* Right Squad: Shuffled Opponent 3 */}
            <div className="v2-bc-br-team v2-bc-br-team--enemy">
              <span className="v2-bc-br-team-badge v2-bc-br-team-badge--enemy">本局对手抽中</span>
              <div className="v2-bc-br-cards">
                {enemyEntries.map((entry) => {
                  const sp = getSpecies(entry.sprite.speciesId);
                  const disp = getDisplaySpeciesId(entry.sprite);
                  const shiny = getSpriteShinyFilter(disp, entry.sprite.isShiny, false);
                  return (
                    <div key={entry.sprite.uid} className="v2-bc-br-card v2-bc-br-card--enemy">
                      <span
                        className={`v2-bc-br-origin v2-bc-br-origin--${entry.origin}`}
                      >
                        {entry.origin === 'player' ? '我方池' : '西恩池'}
                      </span>
                      <img
                        src={assetUrl(getSpriteAssetPath(disp, entry.sprite.isShiny))}
                        alt={sp.name}
                        className="v2-bc-br-sprite v2-bc-flip-left"
                        style={shiny ? { filter: shiny } : undefined}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                      <div className="v2-bc-br-card-foot">
                        <ElementOrbBadge element={sp.types[0]} size={17} />
                        <strong>{sp.name}</strong>
                      </div>
                      <span className="v2-bc-br-lv">Lv.{entry.sprite.level}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Bottom Row: Instructor 西恩 + Rule Box + ONE Giant Golden Primary CTA */}
          <div className="v2-bc-npc-footer" style={getSunnyTile9SliceStyle(12, 8)}>
            <div className="v2-bc-npc-breakout">
              <img
                src={assetUrl('./assets/npcs/sean.png')}
                alt="大乱斗教官 西恩"
                className="v2-bc-npc-breakout-img"
                onError={(e) => applyLocalAssetFallback(e.currentTarget)}
              />
            </div>

            <div className="v2-bc-npc-rule-col">
              <div className="v2-bc-npc-rule-head">
                <strong>大乱斗教官 · 西恩</strong>
                <span className="v2-bc-sky-chip">三分实力 · 七分运气</span>
              </div>
              <p className="v2-bc-npc-rule-copy">
                双方各派 3 只精灵混入乱斗池，西恩随机洗牌分配 3v3 阵营，战胜对手赢取努力值与珍珠！
              </p>
            </div>

            <ActionPlateButton
              tone="gold"
              size="md"
              className="v2-bc-cta-wide"
              label="开始大乱斗"
              dataAttrs={{ 'data-v2-bc-launch': 'brawl' }}
              onClick={handleStartBrawl}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
