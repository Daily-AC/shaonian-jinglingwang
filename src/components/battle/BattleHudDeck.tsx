import React from 'react';
import { getSkill, STRUGGLE_SKILL, STRUGGLE_SKILL_ID } from '../../data/skills.ts';
import { getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import { getTypeEffectiveness, STATUS_META, TYPE_META, WEATHER_META } from '../../data/typeChart.ts';
import type {
  CostumeBonus,
  ElementType,
  ItemDef,
  SkillDef,
  SpeciesDef,
  SpriteInstance,
  StatusEffect,
  WeatherType,
} from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { getDecodedImage, rememberDecodedImage } from '../../engine/assetCache.ts';
import { BATTLE_SWITCH_STAGE_RESET_TIP } from '../../engine/battleSetup.ts';
import { calcStats, canUseItemOnPet, expForLevel, getDisplaySpeciesId, getSkillRemainingPp, isSpriteShiny, MAX_LEVEL } from '../../engine/core.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useSkillLongPressTooltip } from '../../utils/useSkillLongPressTooltip.ts';
import { GhibliEmptySlot, ItemSpriteIcon, UI_ICONS, UiIcon } from '../FlashChrome.tsx';
import { HandPaintedIcon, SpriteBallIcon, WeatherBadge } from '../Icons.tsx';
import type {
  BattleItemTab,
  BattleMode,
  BattlePhase,
  DockMode,
  ResolvedVisual,
} from './types.ts';

const ITEM_PAGE_SIZE = 5;

const getHpTier = (r: number): 'high' | 'mid' | 'low' => (r > 0.5 ? 'high' : r > 0.3 ? 'mid' : 'low');

export function getItemShortEffectKid(it: ItemDef): string {
  if (it.shortEffect) {
    return it.shortEffect.replace(/100%\s*必中/g, '必定命中');
  }
  if (it.category === 'ball') return it.guaranteedCatch ? '必定命中' : `捕获率 ${it.catchBonus ?? 1}×`;
  if (it.healRatio) return '体力全满';
  if (it.healHp) return `体力 +${it.healHp}`;
  if (it.cureStatus) return '净化异常';
  if (it.restorePp) return `全PP +${it.restorePp}`;
  return '战斗道具';
}

function getShortBlockReason(reason: string | undefined, hp: number): string {
  if (hp <= 0 || reason?.includes('倒下')) return '已倒下';
  if (reason?.includes('PP')) return 'PP已满';
  if (reason?.includes('体力已满') || reason?.includes('满血')) return '满血';
  if (reason?.includes('无异常')) return '无异常';
  return reason ? reason.slice(0, 6) : '不可用';
}

function hasStrongMoveAgainst(sprite: SpriteInstance, enemyTypes: readonly ElementType[]): boolean {
  if (sprite.hp <= 0) return false;
  return sprite.skillIds.some((sid) => {
    const sk = getSkill(sid);
    if (sk.category === '变化' && !sk.halfHp) return false;
    if ((sprite.skillPps[sid] ?? sk.pp) <= 0) return false;
    return getTypeEffectiveness(sk.type, enemyTypes).mult >= 2;
  });
}

export const ElementBadge: React.FC<{ type: ElementType; size?: number; fontSize?: number }> = ({
  type,
  size = 24,
  fontSize,
}) => {
  const m = TYPE_META[type];
  return (
    <span
      title={m.fullName}
      style={{
        width: size,
        height: size,
        borderRadius: 5,
        flexShrink: 0,
        lineHeight: 1,
        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 45%, ${m.border} 100%)`,
        border: '2px solid #1E0B03',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.55), 0 1px 0 rgba(0,0,0,0.6)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: fontSize ?? Math.max(11, Math.round(size * 0.56)),
        fontWeight: 900,
        color: '#FFFFFF',
        textShadow: '1px 0 0 #1E0B03, -1px 0 0 #1E0B03, 0 1px 0 #1E0B03, 0 -1px 0 #1E0B03, 0.8px 0.8px 0 #1E0B03, -0.8px 0.8px 0 #1E0B03, 0.8px -0.8px 0 #1E0B03, -0.8px -0.8px 0 #1E0B03',
      }}
    >
      {m.short}
    </span>
  );
};

export const StarRow: React.FC<{ metal: 'bronze' | 'silver' | 'gold'; stars: 1 | 2 | 3; align?: 'left' | 'right' }> = ({
  metal,
  stars,
  align = 'left',
}) => {
  const litCount = metal === 'gold' ? stars + 2 : metal === 'silver' ? stars + 1 : stars;
  const fill = metal === 'gold' ? '#FFD24C' : metal === 'silver' ? '#DCE8F5' : '#E08A48';
  const stroke = metal === 'gold' ? '#703D02' : metal === 'silver' ? '#3B4B5E' : '#572808';
  return (
    <span style={{ display: 'inline-flex', flexDirection: align === 'right' ? 'row-reverse' : 'row', gap: 2 }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} width="15" height="15" viewBox="0 0 20 20" aria-hidden="true">
          <polygon
            points="10,1.5 12.7,7.1 18.9,7.9 14.3,12.2 15.5,18.4 10,15.3 4.5,18.4 5.7,12.2 1.1,7.9 7.3,7.1"
            fill={i < litCount ? fill : '#251813'}
            stroke={i < litCount ? stroke : '#0E0704'}
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      ))}
    </span>
  );
};

const SkillEffShield: React.FC<{ mult: number }> = ({ mult }) => {
  if (mult === 0) {
    return (
      <span
        data-eff-badge="immune"
        title="属性无效 · 固定造成 1 点伤害"
        className="battle-hd-eff-badge battle-hd-eff-badge--immune"
      >
        1伤
      </span>
    );
  }
  if (mult >= 2) {
    return (
      <span
        data-eff-badge="strong"
        title={mult >= 4 ? '4× 超级克制！' : '2× 属性克制！'}
        className="battle-hd-eff-badge battle-hd-eff-badge--strong"
        style={{ width: mult >= 4 ? 38 : 32, height: 32 }}
      >
        <svg width="100%" height="100%" viewBox="0 0 34 32" aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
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
        <span className="battle-hd-eff-badge-txt" style={{ marginTop: 4, fontSize: mult >= 4 ? 11 : 13 }}>
          {mult >= 4 ? '4×强' : '强'}
        </span>
      </span>
    );
  }
  if (mult > 0 && mult < 1) {
    return (
      <span
        data-eff-badge="weak"
        title={mult <= 0.25 ? '0.25× 效果极微弱' : '0.5× 效果微弱'}
        className="battle-hd-eff-badge battle-hd-eff-badge--weak"
        style={{ width: 32, height: 32 }}
      >
        <svg width="100%" height="100%" viewBox="0 0 34 32" aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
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
            fillOpacity="0.48"
            stroke="#BBF7D0"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        <span className="battle-hd-eff-badge-txt" style={{ marginBottom: 4, fontSize: 13 }}>
          弱
        </span>
      </span>
    );
  }
  return null;
};

export interface TopHudProps {
  activePlayer: SpriteInstance;
  activeEnemy: SpriteInstance;
  pSpecies: SpeciesDef;
  eSpecies: SpeciesDef;
  pDisplayId: string;
  eDisplayId: string;
  pMaxHp: number;
  pHpRatio: number;
  eHpRatio: number;
  playerTeam: SpriteInstance[];
  enemyTeam: SpriteInstance[];
  weather: WeatherType;
  turnCount: number;
  speedMult: 1 | 2 | 4;
  onToggleSpeed: () => void;
  effectiveTimerEnabled: boolean;
  showTimerToggle: boolean;
  onToggleTimer: () => void;
  isGymRestricted: boolean;
  isBossMode: boolean;
  resolvedMode: BattleMode;
  spriteLabel: (s: SpriteInstance) => string;
}

const HudPortraitImg: React.FC<{
  displayId: string;
  isShiny: boolean;
  flip?: boolean;
}> = ({ displayId, isShiny, flip = false }) => {
  const activeKey = `${displayId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = React.useState<string | null>(null);
  const useTintFallback = isShiny && failedKey === activeKey;
  const rawPath = getSpriteAssetPath(displayId, isShiny && !useTintFallback);
  const cached = getDecodedImage(rawPath);
  const src = cached?.currentSrc || assetUrl(rawPath);
  const shinyFilter = getSpriteShinyFilter(displayId, isShiny, useTintFallback);

  return (
    <img
      key={`${activeKey}:${useTintFallback ? 1 : 0}`}
      src={src}
      alt=""
      draggable={false}
      onLoad={(e) => rememberDecodedImage(rawPath, e.currentTarget)}
      onError={(e) => {
        if (applyLocalAssetFallback(e.currentTarget)) return;
        if (isShiny && failedKey !== activeKey) setFailedKey(activeKey);
      }}
      style={{
        width: 48,
        height: 48,
        objectFit: 'contain',
        transform: flip ? 'scaleX(-1)' : undefined,
        filter: shinyFilter,
      }}
    />
  );
};

export const BattleTopHud: React.FC<TopHudProps> = ({
  activePlayer,
  activeEnemy,
  pSpecies,
  eSpecies,
  pDisplayId,
  eDisplayId,
  pMaxHp,
  pHpRatio,
  eHpRatio,
  playerTeam,
  enemyTeam,
  weather,
  turnCount,
  speedMult,
  onToggleSpeed,
  effectiveTimerEnabled,
  showTimerToggle,
  onToggleTimer,
  isGymRestricted,
  isBossMode,
  resolvedMode,
  spriteLabel,
}) => {
  const pNeedExp = expForLevel(activePlayer.level);
  const pExpRatio = activePlayer.level >= MAX_LEVEL ? 1 : Math.max(0, Math.min(1, activePlayer.exp / Math.max(1, pNeedExp)));
  const playerShiny = isSpriteShiny(activePlayer);
  const enemyShiny = isSpriteShiny(activeEnemy);

  return (
    <div className="battle-hd-topbar">
      {/* Left: Player Cedar-Wood & Burnished-Gold HP Cluster */}
      <div className="battle-hd-hud-side battle-hd-hud-side--left">
        <div className="battle-hd-medallion">
          <HudPortraitImg displayId={pDisplayId} isShiny={playerShiny} />
        </div>

        <div className="battle-hd-hud-bars">
          <div className="battle-hd-hud-meta">
            <span className="battle-hd-stroke tabular" style={{ fontSize: 16, fontWeight: 900, color: '#FFE85E' }}>
              Lv.{activePlayer.level}
            </span>
            <span
              className="battle-hd-stroke"
              style={{ fontSize: 15, fontWeight: 900, color: activePlayer.gender === 'M' ? '#4CE3FF' : '#FF78A8' }}
            >
              {activePlayer.gender === 'M' ? '♂' : '♀'}
            </span>
            {pSpecies.types.map((t) => (
              <ElementBadge key={t} type={t} size={22} />
            ))}
            {playerShiny && (
              <span className="battle-hd-shiny-tag">异色</span>
            )}
            <div style={{ marginLeft: 'auto', marginRight: 16 }}>
              <StarRow metal={pSpecies.starTier.metal} stars={pSpecies.starTier.stars} />
            </div>
          </div>

          <div className="battle-hd-hp-row">
            <div className="battle-hd-nameplate battle-hd-nameplate--player">
              <span className="battle-hd-stroke battle-hd-nameplate-text">{spriteLabel(activePlayer)}</span>
            </div>
            <div className="battle-hd-wood-rail battle-hd-wood-rail--left">
              <div className="hp-bar-slant-left battle-hd-hp-track" style={{ width: '100%', height: 22 }}>
                <div className="hp-trail" style={{ left: 0, width: `${(pHpRatio * 100).toFixed(2)}%` }} />
                <div className={`hp-fill ${getHpTier(pHpRatio)}`} style={{ width: `${(pHpRatio * 100).toFixed(2)}%` }} />
                <div className="battle-hd-hp-sheen" />
                <span className="tabular battle-hd-hp-val">
                  {activePlayer.hp}/{pMaxHp}
                </span>
              </div>
            </div>
          </div>

          <div className="battle-hd-hud-foot">
            <div style={{ display: 'inline-flex', gap: 4 }}>
              {Array.from({ length: 6 }).map((_, i) => (
                <SpriteBallIcon
                  key={i}
                  size={15}
                  variant={!playerTeam[i] ? 'dim' : playerTeam[i].hp <= 0 ? 'fainted' : 'normal'}
                />
              ))}
            </div>
            <div className="battle-hd-exp-track">
              <div className="battle-hd-exp-fill" style={{ width: `${(pExpRatio * 100).toFixed(1)}%` }} />
            </div>
          </div>
        </div>
      </div>

      {/* Center: Weather + Turn Counter (Kid-Friendly Copy) + Speed & Timer */}
      <div className="battle-hd-center-pill">
        <div className="battle-hd-turn-pill" title={WEATHER_META[weather].effectTip}>
          {weather !== 'clear' ? (
            <>
              <WeatherBadge weather={weather} size={22} />
              <span className="tabular">
                {WEATHER_META[weather].short} · 第{turnCount}回合
              </span>
            </>
          ) : (
            <span className="tabular">第 {turnCount} 回合</span>
          )}
        </div>
        <div style={{ display: 'inline-flex', gap: 5 }}>
          <button
            type="button"
            aria-label="切换战斗倍速"
            onClick={onToggleSpeed}
            className={`battle-hd-mini-pill ${speedMult > 1 ? 'is-active' : ''}`}
          >
            {speedMult}×
          </button>
          {showTimerToggle && (
            <button
              type="button"
              aria-label="切换回合倒计时"
              onClick={onToggleTimer}
              className={`battle-hd-mini-pill ${effectiveTimerEnabled ? 'battle-hd-mini-pill--on' : ''}`}
            >
              {effectiveTimerEnabled ? '计时开' : '计时关'}
            </button>
          )}
        </div>
      </div>

      {/* Right: Enemy Cedar-Wood & Burnished-Gold HP Cluster (NO numeric HP!) */}
      <div className="battle-hd-hud-side battle-hd-hud-side--right">
        <div className="battle-hd-hud-bars">
          <div className="battle-hd-hud-meta">
            <div style={{ marginLeft: 16 }}>
              <StarRow metal={eSpecies.starTier.metal} stars={eSpecies.starTier.stars} align="right" />
            </div>
            <div style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              {isBossMode && (
                <span className="battle-hd-boss-pill">
                  {resolvedMode === 'gym' ? '道馆首领' : '传说强敌'}
                </span>
              )}
              {enemyShiny && <span className="battle-hd-shiny-tag">异色</span>}
              {eSpecies.types.map((t) => (
                <ElementBadge key={t} type={t} size={22} />
              ))}
              <span
                className="battle-hd-stroke"
                style={{ fontSize: 15, fontWeight: 900, color: activeEnemy.gender === 'M' ? '#4CE3FF' : '#FF78A8' }}
              >
                {activeEnemy.gender === 'M' ? '♂' : '♀'}
              </span>
              <span className="battle-hd-stroke tabular" style={{ fontSize: 16, fontWeight: 900, color: '#FFE85E' }}>
                Lv.{activeEnemy.level}
              </span>
            </div>
          </div>

          <div className="battle-hd-hp-row">
            <div className="battle-hd-wood-rail battle-hd-wood-rail--right">
              <div className="hp-bar-slant-right battle-hd-hp-track" style={{ width: '100%', height: 22 }}>
                <div className="hp-trail" style={{ right: 0, width: `${(eHpRatio * 100).toFixed(2)}%` }} />
                <div
                  className={`hp-fill ${getHpTier(eHpRatio)}`}
                  style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: `${(eHpRatio * 100).toFixed(2)}%` }}
                />
                <div className="battle-hd-hp-sheen" />
              </div>
            </div>
            <div className="battle-hd-nameplate battle-hd-nameplate--enemy">
              <span className="battle-hd-stroke battle-hd-nameplate-text">{spriteLabel(activeEnemy)}</span>
            </div>
          </div>

          <div className="battle-hd-hud-foot" style={{ justifyContent: 'flex-end', paddingRight: 4 }}>
            {isGymRestricted && (
              <span className="battle-hd-restrict-tag">
                {resolvedMode === 'gym' ? '道馆考核 · 禁道具/逃跑' : '竞技规则 · 禁道具/逃跑'}
              </span>
            )}
            <div style={{ display: 'inline-flex', gap: 4 }}>
              {Array.from({ length: 6 }).map((_, i) => (
                <SpriteBallIcon
                  key={i}
                  size={15}
                  variant={!enemyTeam[i] ? 'dim' : enemyTeam[i].hp <= 0 ? 'fainted' : 'normal'}
                />
              ))}
            </div>
          </div>
        </div>

        <div className={`battle-hd-medallion ${isBossMode ? 'battle-hd-medallion--boss' : ''}`}>
          <HudPortraitImg displayId={eDisplayId} isShiny={enemyShiny} flip />
        </div>
      </div>
    </div>
  );
};

export interface CommandDeckProps {
  phase: BattlePhase;
  dockMode: DockMode;
  setDockMode: React.Dispatch<React.SetStateAction<DockMode>>;
  activePlayer: SpriteInstance;
  playerTeam: SpriteInstance[];
  pIdx: number;
  pStatus: StatusEffect;
  eSpecies: SpeciesDef;
  eStatus: StatusEffect;
  eHpRatio: number;
  eMaxHp: number;
  activeEnemy: SpriteInstance;
  allPpsZero: boolean;
  tutorialMode?: 'xiaowu' | 'capture';
  costumeBonus?: CostumeBonus;
  canUseItemsNow: boolean;
  canSwitchNow: boolean;
  showEscapeHex: boolean;
  canEscapeNow: boolean;
  canCatchNow: boolean;
  captureReady: boolean;
  hexPos: {
    fight: { left: number; top: number };
    items: { left: number; top: number };
    party: { left: number; top: number };
    escape: { left: number; top: number };
  };
  logText: string;
  onSkipIntroOrWait: () => void;
  onUseSkill: (sid: string) => void;
  setHoveredSkillId: React.Dispatch<React.SetStateAction<string | null>>;
  onSwitchSprite: (idx: number) => void;
  onEscape: () => void;
  // Item dock props
  itemTabs: Array<{ id: BattleItemTab; label: string }>;
  activeItemTab: BattleItemTab;
  setItemTab: (t: BattleItemTab) => void;
  pagedItems: ItemDef[];
  totalItemPages: number;
  safeItemPage: number;
  setItemPage: React.Dispatch<React.SetStateAction<number>>;
  getItemCount: (id: string) => number;
  setHoveredItemId: React.Dispatch<React.SetStateAction<string | null>>;
  pendingTargetItem: ItemDef | null;
  setPendingTargetItem: (it: ItemDef | null) => void;
  setConfirmMasterBall: (v: boolean) => void;
  clearDockFeedback: () => void;
  onUseItem: (it: ItemDef) => void;
  onApplyItemToAlly: (it: ItemDef, idx: number) => void;
  totalBallsLeft: number;
  onClaimTutorialBalls: () => void;
  battlePotionImgFailed: boolean;
  setBattlePotionImgFailed: (v: boolean) => void;
  resolveSpriteVisual: (displayId: string, isShiny: boolean, isLow: boolean) => ResolvedVisual;
  spriteLabel: (s: SpriteInstance) => string;
}

export const BattleCommandDeck: React.FC<CommandDeckProps> = ({
  phase,
  dockMode,
  setDockMode,
  activePlayer,
  playerTeam,
  pIdx,
  pStatus,
  eSpecies,
  allPpsZero,
  tutorialMode,
  costumeBonus,
  canUseItemsNow,
  canSwitchNow,
  showEscapeHex,
  canEscapeNow,
  canCatchNow,
  captureReady,
  hexPos,
  logText,
  onSkipIntroOrWait,
  onUseSkill,
  setHoveredSkillId,
  onSwitchSprite,
  onEscape,
  itemTabs,
  activeItemTab,
  setItemTab,
  pagedItems,
  totalItemPages,
  safeItemPage,
  setItemPage,
  getItemCount,
  setHoveredItemId,
  pendingTargetItem,
  setPendingTargetItem,
  setConfirmMasterBall,
  clearDockFeedback,
  onUseItem,
  onApplyItemToAlly,
  totalBallsLeft,
  onClaimTutorialBalls,
  battlePotionImgFailed,
  setBattlePotionImgFailed,
  resolveSpriteVisual,
  spriteLabel,
}) => {
  const skillTip = useSkillLongPressTooltip<string>({
    onHoverEnter: () => {
      audio.playSfx('uiHover');
    },
    onLongPressOpen: () => {
      audio.playSfx('uiHover');
    },
    onActiveKeyChange: (next) => {
      setHoveredSkillId(next);
    },
    resetDeps: [phase, dockMode, activePlayer.uid, pIdx],
  });

  return (
    <div className="battle-hd-deck">
      {/* Cedar-Wood & Burnished-Gold Illustrated Deck Frame */}
      <svg
        width="1280"
        height="144"
        viewBox="0 0 1280 144"
        aria-hidden="true"
        style={{ position: 'absolute', left: 0, bottom: 0, pointerEvents: 'none' }}
      >
        <defs>
          <linearGradient id="battleHdDeckWood" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8A4820" />
            <stop offset="16%" stopColor="#5C2A10" />
            <stop offset="68%" stopColor="#3B1808" />
            <stop offset="100%" stopColor="#210B03" />
          </linearGradient>
          <linearGradient id="battleHdDeckBrass" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#C26B10" />
            <stop offset="25%" stopColor="#FFF3A8" />
            <stop offset="50%" stopColor="#F5B82E" />
            <stop offset="75%" stopColor="#FFF3A8" />
            <stop offset="100%" stopColor="#C26B10" />
          </linearGradient>
        </defs>
        <polygon
          points="0,8 56,28 968,28 1008,10 1280,10 1280,144 0,144"
          fill="url(#battleHdDeckWood)"
          stroke="#1E0B03"
          strokeWidth="3.5"
        />
        <polyline
          points="0,11 56,30.5 968,30.5 1008,12.5 1280,12.5"
          fill="none"
          stroke="url(#battleHdDeckBrass)"
          strokeWidth="3.2"
        />
        <polyline
          points="0,14.5 56,34 968,34"
          fill="none"
          stroke="rgba(255, 248, 200, 0.25)"
          strokeWidth="1.5"
        />
        {/* Decorative brass diamond divider between skill cards and hex cluster */}
        <polygon points="974,84 982,72 990,84 982,96" fill="#FFE878" stroke="#1E0B03" strokeWidth="2" />
      </svg>

      {/* Left Command Zone */}
      <div className="battle-hd-deck-left">
        {/* 4 Beveled Elemental Skill Cards */}
        {dockMode === 'skills' && phase === 'input' && (
          <div className="battle-hd-skill-grid">
            {[0, 1, 2, 3].map((slot) => {
              const rawSid = activePlayer.skillIds[slot];
              const sid = rawSid ?? (allPpsZero && activePlayer.skillIds.length === 0 && slot === 0 ? STRUGGLE_SKILL_ID : undefined);
              if (!sid) {
                return (
                  <GhibliEmptySlot
                    key={slot}
                    dark
                    label="空槽"
                    className="battle-hd-empty-skill"
                    style={{ height: 96 }}
                  />
                );
              }
              const origSk: SkillDef = getSkill(sid);
              const sk: SkillDef = allPpsZero ? STRUGGLE_SKILL : origSk;
              const meta = TYPE_META[sk.type];
              const pp = sid === STRUGGLE_SKILL_ID ? 0 : getSkillRemainingPp(activePlayer, sid);
              const disabled = pp <= 0 && !allPpsZero;
              const isDamagingCard = sk.category === '物理' || sk.category === '特殊';
              const eff = !allPpsZero && isDamagingCard ? getTypeEffectiveness(sk.type, eSpecies.types) : null;
              const catCls =
                sk.category === '物理'
                  ? 'battle-hd-skill-cat--phys'
                  : sk.category === '特殊'
                    ? 'battle-hd-skill-cat--spec'
                    : 'battle-hd-skill-cat--stat';
              const powerText = sk.power > 0 ? String(sk.power) : sk.halfHp ? '半血' : sk.fixedDamage ? String(sk.fixedDamage) : '-';
              const actionSkillId = allPpsZero ? STRUGGLE_SKILL_ID : sid;

              return (
                <div
                  key={sid}
                  className={disabled ? 'battle-hd-skill-slot--disabled' : undefined}
                  style={{ position: 'relative', minWidth: 0 }}
                  {...skillTip.getWrapProps(sid)}
                >
                  {eff && (eff.mult >= 2 || (eff.mult > 0 && eff.mult < 1) || eff.mult === 0) && (
                    <SkillEffShield mult={eff.mult} />
                  )}
                  <button
                    type="button"
                    className={`skill-card-v2 battle-hd-skill-card${disabled ? ' is-disabled' : ''}`}
                    data-battle-skill={actionSkillId}
                    disabled={disabled}
                    {...skillTip.getButtonProps(sid, () => onUseSkill(actionSkillId))}
                    style={{
                      width: '100%',
                      height: 96,
                      background: disabled
                        ? undefined
                        : `linear-gradient(180deg, ${meta.highlight} 0%, ${meta.cardBg} 44%, ${meta.border} 100%)`,
                      animation:
                        tutorialMode === 'xiaowu' && eff?.tag === 'strong' && !disabled
                          ? 'spotlightPulse 1.1s ease-in-out infinite'
                          : undefined,
                    }}
                  >
                    <div className="skill-card-v2-inner">
                      <div className="battle-hd-skill-left">
                        <ElementBadge type={sk.type} size={40} fontSize={21} />
                        <span className={`battle-hd-skill-cat ${catCls}`}>
                          {sk.category}
                        </span>
                      </div>
                      <div className="battle-hd-skill-right">
                        <div className="battle-hd-stroke battle-hd-skill-name">
                          {sk.name}
                        </div>
                        <div className="battle-hd-skill-div" aria-hidden="true" />
                        <div className="battle-hd-skill-stats tabular">
                          <span className="battle-hd-skill-chip">威力 {powerText}</span>
                          <span
                            className={`battle-hd-skill-chip${
                              disabled
                                ? ' battle-hd-skill-chip--empty'
                                : pp <= 2
                                  ? ' battle-hd-skill-chip--low'
                                  : ''
                            }`}
                          >
                            {disabled ? 'PP 0' : `PP ${pp}/${origSk.pp}`}
                          </span>
                        </div>
                      </div>
                      <span className="battle-hd-hotkey">{slot + 1}</span>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Bench 6-Slot Switch Strip */}
        {dockMode === 'party' && (
          <div className="battle-hd-bench-wrap">
            <div className="battle-hd-bench-head">
              {phase === 'force_switch' && (
                <span className="battle-hd-bench-force">
                  当前伙伴体力耗尽啦，请选择下一位出战伙伴！
                </span>
              )}
              <span
                className={`battle-hd-bench-rule${phase === 'force_switch' ? ' battle-hd-bench-rule--paired' : ''}`}
                data-battle-switch-rule="1"
              >
                {BATTLE_SWITCH_STAGE_RESET_TIP}
              </span>
            </div>
            <div className="battle-hd-bench-grid">
              {Array.from({ length: 6 }).map((_, i) => {
                const m = playerTeam[i];
                const h = 76;
                if (!m) {
                  return (
                    <GhibliEmptySlot
                      key={i}
                      dark
                      label="空位"
                      style={{ height: h, padding: 4 }}
                    />
                  );
                }
                const mMax = calcStats(m, costumeBonus).hp;
                const mRatio = Math.max(0, Math.min(1, m.hp / Math.max(1, mMax)));
                const isActive = i === pIdx;
                const isDead = m.hp <= 0;
                const isStrong = !isActive && !isDead && hasStrongMoveAgainst(m, eSpecies.types);
                const thumb = resolveSpriteVisual(getDisplaySpeciesId(m), isSpriteShiny(m), m.hp > 0 && mRatio <= 0.3);
                return (
                  <div key={m.uid} style={{ position: 'relative' }}>
                    {isStrong && (
                      <span title="拥有 2× 以上克制技能！" className="battle-hd-bench-strong">
                        强
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={isActive || isDead}
                      onClick={() => onSwitchSprite(i)}
                      className={`battle-hd-bench-card ${isActive ? 'is-active' : ''} ${isDead ? 'is-fainted' : ''}`}
                      style={{
                        height: h,
                        borderColor: isActive ? '#FFE45E' : isStrong ? '#FF7833' : '#945B1E',
                      }}
                    >
                      <div className="battle-hd-bench-inner">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%' }}>
                          <img
                            src={thumb.src}
                            alt={spriteLabel(m)}
                            draggable={false}
                            style={{
                              width: 36,
                              height: 36,
                              objectFit: 'contain',
                              filter: [thumb.shinyFilter, isDead ? 'grayscale(1)' : undefined].filter(Boolean).join(' '),
                            }}
                          />
                          <div style={{ minWidth: 0, textAlign: 'left', flex: 1 }}>
                            <div
                              style={{
                                fontSize: 12,
                                fontWeight: 900,
                                color: '#FFF6DC',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {spriteLabel(m)}
                            </div>
                            <div className="tabular" style={{ fontSize: 11, fontWeight: 800, color: '#FFE082' }}>
                              Lv.{m.level}
                            </div>
                          </div>
                        </div>
                        <div className="battle-hd-bench-hp">
                          <div className={`hp-fill ${getHpTier(mRatio)}`} style={{ width: `${(mRatio * 100).toFixed(0)}%` }} />
                        </div>
                        <div
                          className="tabular"
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            color: isActive ? '#FFE85E' : isDead ? '#FF8A8A' : '#E6D0B2',
                          }}
                        >
                          {isActive ? '出战中' : isDead ? '已倒下' : `${m.hp}/${mMax}`}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tabbed Battle Item Dock & Inline 6-Slot Ally Target Picker */}
        {dockMode === 'items' && phase === 'input' && (
          pendingTargetItem ? (
            <div data-testid="battle-item-target-bar" className="battle-hd-target-wrap">
              <div className="battle-hd-target-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <ItemSpriteIcon itemId={pendingTargetItem.id} size={20} alt={pendingTargetItem.name} />
                  <span style={{ fontSize: 13.5, fontWeight: 900, color: '#FFE878', whiteSpace: 'nowrap' }}>
                    选择【{pendingTargetItem.name}】目标（{getItemShortEffectKid(pendingTargetItem)} · 含后备伙伴）
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="返回道具"
                  onClick={() => {
                    audio.playSfx('click');
                    clearDockFeedback();
                    setPendingTargetItem(null);
                  }}
                  className="battle-hd-back-btn"
                >
                  ◀ 返回道具
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 7, width: '100%' }}>
                {Array.from({ length: 6 }).map((_, i) => {
                  const m = playerTeam[i];
                  if (!m) {
                    return <GhibliEmptySlot key={i} dark label="空位" style={{ height: 76, padding: 4 }} />;
                  }
                  const isActive = i === pIdx;
                  const mMax = calcStats(m, costumeBonus).hp;
                  const mRatio = Math.max(0, Math.min(1, m.hp / Math.max(1, mMax)));
                  const totalPp = m.skillIds.reduce((a, sid) => a + (m.skillPps[sid] ?? getSkill(sid).pp), 0);
                  const totalMaxPp = m.skillIds.reduce((a, sid) => a + getSkill(sid).pp, 0);
                  const petStatus: StatusEffect = isActive ? pStatus : 'none';
                  const check = canUseItemOnPet(pendingTargetItem.id, m, 'battle', {
                    currentHp: m.hp,
                    maxHp: mMax,
                    status: petStatus,
                  });
                  const isDead = m.hp <= 0;
                  const thumb = resolveSpriteVisual(getDisplaySpeciesId(m), isSpriteShiny(m), m.hp > 0 && mRatio <= 0.3);
                  const healPreview =
                    check.ok && (pendingTargetItem.healHp || pendingTargetItem.healRatio)
                      ? Math.min(
                          mMax,
                          m.hp +
                            (pendingTargetItem.healRatio
                              ? Math.ceil(mMax * pendingTargetItem.healRatio)
                              : (pendingTargetItem.healHp ?? 0)),
                        )
                      : m.hp;
                  const healPreviewRatio = Math.max(0, Math.min(1, healPreview / Math.max(1, mMax)));
                  const blockTag = !check.ok ? getShortBlockReason(check.reason, m.hp) : null;
                  return (
                    <button
                      key={m.uid}
                      type="button"
                      aria-disabled={!check.ok}
                      data-target-slot={i}
                      data-target-valid={check.ok ? 'true' : 'false'}
                      onClick={() => onApplyItemToAlly(pendingTargetItem, i)}
                      className={`battle-hd-target-slot ${check.ok ? 'is-valid' : ''}`}
                      style={{
                        borderColor: check.ok ? (isActive ? '#22C55E' : '#FFE45E') : '#5B524D',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, width: '100%' }}>
                        <img
                          src={thumb.src}
                          alt={spriteLabel(m)}
                          draggable={false}
                          style={{
                            width: 30,
                            height: 30,
                            objectFit: 'contain',
                            flexShrink: 0,
                            filter: [thumb.shinyFilter, !check.ok || isDead ? 'grayscale(0.92)' : undefined]
                              .filter(Boolean)
                              .join(' '),
                          }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 12,
                              fontWeight: 900,
                              lineHeight: 1.15,
                              color: check.ok ? '#2A1205' : '#D2C8C0',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {spriteLabel(m)}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 3, marginTop: 1 }}>
                            <span
                              className="tabular"
                              style={{ fontSize: 10.5, fontWeight: 900, color: check.ok ? '#6E340B' : '#A69A90' }}
                            >
                              Lv.{m.level}
                            </span>
                            {isActive && <span className="battle-hd-active-badge">出战</span>}
                            {petStatus !== 'none' && (
                              <span
                                style={{
                                  padding: '0 3px',
                                  borderRadius: 3,
                                  fontSize: 9.5,
                                  fontWeight: 900,
                                  lineHeight: 1.3,
                                  background: STATUS_META[petStatus].bg,
                                  color: '#FFF',
                                }}
                              >
                                {STATUS_META[petStatus].label}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="battle-hd-bench-hp">
                        {healPreviewRatio > mRatio && (
                          <div
                            style={{
                              position: 'absolute',
                              left: 0,
                              top: 0,
                              bottom: 0,
                              width: `${(healPreviewRatio * 100).toFixed(0)}%`,
                              background: '#86EFAC',
                              opacity: 0.72,
                            }}
                          />
                        )}
                        <div
                          className={`hp-fill ${getHpTier(mRatio)}`}
                          style={{ position: 'relative', zIndex: 1, width: `${(mRatio * 100).toFixed(0)}%` }}
                        />
                      </div>

                      <div
                        className="tabular"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 2,
                          fontSize: 10.5,
                          fontWeight: 900,
                          lineHeight: 1.1,
                        }}
                      >
                        <span style={{ color: check.ok ? '#2A1205' : '#BFB4AB' }}>
                          {m.hp}/{mMax}
                        </span>
                        {blockTag ? (
                          <span
                            style={{
                              padding: '1px 4px',
                              borderRadius: 3,
                              fontSize: 10,
                              fontWeight: 900,
                              background: '#1B0D09',
                              color: isDead ? '#FCA5A5' : '#FDE68A',
                              border: `1px solid ${isDead ? '#DC2626' : '#92672A'}`,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {blockTag}
                          </span>
                        ) : (
                          <span style={{ color: pendingTargetItem.restorePp ? '#0369A1' : '#166534', whiteSpace: 'nowrap' }}>
                            PP {totalPp}/{totalMaxPp}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div data-testid="battle-item-dock" className="battle-hd-item-dock">
              <div className="battle-hd-item-tabs">
                {itemTabs.map((tab) => {
                  const active = activeItemTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        audio.playSfx('pageTurn');
                        clearDockFeedback();
                        setItemTab(tab.id);
                        setItemPage(0);
                        setConfirmMasterBall(false);
                        setHoveredItemId(null);
                      }}
                      className={`battle-hd-item-tab ${active ? 'is-active' : ''}`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 7, overflow: 'hidden' }}>
                {totalItemPages > 1 && (
                  <button
                    type="button"
                    aria-label="上一页道具"
                    disabled={safeItemPage <= 0}
                    onClick={() => {
                      audio.playSfx('pageTurn');
                      clearDockFeedback();
                      setItemPage((p) => Math.max(0, p - 1));
                    }}
                    className="battle-hd-page-btn"
                  >
                    ‹
                  </button>
                )}

                {tutorialMode === 'capture' && activeItemTab === 'ball' && totalBallsLeft === 0 ? (
                  <button
                    type="button"
                    className="flash-btn-primary"
                    onClick={onClaimTutorialBalls}
                    style={{ height: 84, padding: '8px 20px', fontSize: 15, display: 'inline-flex', alignItems: 'center', gap: 10 }}
                  >
                    <ItemSpriteIcon itemId="ball_normal" size={38} alt="普通精灵球" />
                    <span>小武补给：免费领 +3 普通精灵球</span>
                  </button>
                ) : (
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'grid',
                      gridTemplateColumns: `repeat(${Math.max(4, Math.min(ITEM_PAGE_SIZE, pagedItems.length))}, minmax(0, 1fr))`,
                      gap: 10,
                      overflow: 'hidden',
                    }}
                  >
                    {pagedItems.map((it) => {
                      const cnt = getItemCount(it.id);
                      const isBall = it.category === 'ball';
                      const isEmpty = cnt <= 0;
                      const glow = captureReady && isBall && !isEmpty;
                      const effectText = getItemShortEffectKid(it);
                      const eligibleCount = isBall
                        ? 1
                        : playerTeam.reduce((acc, ally, idx) => {
                            const aMax = calcStats(ally, costumeBonus).hp;
                            const st: StatusEffect = idx === pIdx ? pStatus : 'none';
                            return (
                              acc +
                              (canUseItemOnPet(it.id, ally, 'battle', { currentHp: ally.hp, maxHp: aMax, status: st }).ok
                                ? 1
                                : 0)
                            );
                          }, 0);
                      const noEligible = !isBall && !isEmpty && eligibleCount === 0;
                      const isUnavailable = isEmpty || noEligible;
                      return (
                        <button
                          key={it.id}
                          type="button"
                          aria-disabled={isUnavailable}
                          data-battle-item={it.id}
                          onMouseEnter={() => {
                            setHoveredItemId(it.id);
                            audio.playSfx('uiHover');
                          }}
                          onMouseLeave={() => setHoveredItemId((c) => (c === it.id ? null : c))}
                          onFocus={() => setHoveredItemId(it.id)}
                          onBlur={() => setHoveredItemId((c) => (c === it.id ? null : c))}
                          onClick={() => onUseItem(it)}
                          className={`battle-hd-item-card ${isEmpty ? 'is-empty' : noEligible ? 'is-disabled' : ''}`}
                          style={{
                            borderColor: glow ? '#FFF275' : isUnavailable ? '#6A615B' : '#7A3E10',
                            animation: glow ? 'spotlightPulse 1.05s ease-in-out infinite' : undefined,
                          }}
                        >
                          <span className="tabular battle-hd-item-count">×{cnt}</span>

                          {!isBall && !isEmpty && eligibleCount === 0 && (
                            <span className="battle-hd-item-full">全队满</span>
                          )}

                          <ItemSpriteIcon
                            itemId={it.id}
                            size={44}
                            alt={it.name}
                            style={
                              isEmpty
                                ? { filter: 'grayscale(0.95) opacity(0.7)' }
                                : noEligible
                                  ? { filter: 'grayscale(0.65) opacity(0.84)' }
                                  : undefined
                            }
                          />

                          <div
                            style={{
                              fontSize: 13.5,
                              fontWeight: 900,
                              lineHeight: 1.1,
                              color: isEmpty ? '#3B3430' : '#2A1205',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {it.name}
                          </div>

                          <span
                            className="battle-hd-item-effect"
                            style={{
                              color: isEmpty
                                ? '#E5DFDA'
                                : isBall
                                  ? it.guaranteedCatch
                                    ? '#F0ABFC'
                                    : '#FFE878'
                                  : activeItemTab === 'status_pp'
                                    ? '#7DD3FC'
                                    : '#86EFAC',
                            }}
                          >
                            {isEmpty ? '已用完' : effectText}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {totalItemPages > 1 && (
                  <button
                    type="button"
                    aria-label="下一页道具"
                    disabled={safeItemPage >= totalItemPages - 1}
                    onClick={() => {
                      audio.playSfx('pageTurn');
                      clearDockFeedback();
                      setItemPage((p) => Math.min(totalItemPages - 1, p + 1));
                    }}
                    className="battle-hd-page-btn"
                  >
                    ›
                  </button>
                )}
              </div>
            </div>
          )
        )}

        {/* Warm Sunlit Parchment Narration Box (hidden during victory/defeat/capture result plaques) */}
        {phase !== 'result' && (dockMode === 'log' || (phase !== 'input' && phase !== 'force_switch')) && (
          <button
            type="button"
            className="parchment-box battle-hd-log-box"
            onClick={onSkipIntroOrWait}
          >
            <span style={{ fontSize: 19, fontWeight: 900, lineHeight: 1.45, color: '#2B1203' }}>{logText}</span>
            <span style={{ fontSize: 14.5, fontWeight: 900, color: '#7A4310', whiteSpace: 'nowrap', flexShrink: 0 }}>
              {phase === 'intro' ? '点击跳过 ▶' : phase === 'busy' ? '空格快进 ▶' : ''}
            </span>
          </button>
        )}
      </div>

      {/* Right Zone: 4 Burnished Brass Hexagonal Action Buttons */}
      <div className="battle-hd-deck-right">
        {canUseItemsNow && (
          <div style={{ position: 'absolute', left: hexPos.items.left, top: hexPos.items.top }}>
            <div
              className={`hex-btn-wrap battle-hd-hex-wrap ${dockMode === 'items' ? 'active' : ''} ${phase !== 'input' ? 'disabled' : ''}`}
              style={{
                animation: captureReady && dockMode !== 'items' && phase === 'input' ? 'pulseRing 0.9s ease-in-out infinite' : undefined,
              }}
            >
              <button
                type="button"
                className="hex-btn battle-hd-hex-btn"
                disabled={phase !== 'input'}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  clearDockFeedback();
                  setPendingTargetItem(null);
                  setConfirmMasterBall(false);
                  setHoveredItemId(null);
                  setItemPage(0);
                  setDockMode((m) => {
                    const next = m === 'items' ? 'skills' : 'items';
                    if (next === 'items') {
                      setItemTab(canCatchNow ? 'ball' : 'heal');
                    }
                    return next;
                  });
                }}
              >
                {battlePotionImgFailed ? (
                  <ItemSpriteIcon itemId="potion_small" size={28} />
                ) : (
                  <img
                    src={assetUrl(UI_ICONS.battlePotion)}
                    width={30}
                    height={30}
                    alt=""
                    draggable={false}
                    onError={() => setBattlePotionImgFailed(true)}
                    style={{
                      width: 30,
                      height: 30,
                      objectFit: 'contain',
                      flexShrink: 0,
                      filter: 'drop-shadow(0 0 4px rgba(88, 255, 118, 0.72)) drop-shadow(0 2px 2px rgba(0,0,0,0.55))',
                    }}
                  />
                )}
                <span className="battle-hd-stroke" style={{ fontSize: 14, fontWeight: 900, color: '#FFE875', marginTop: -2 }}>
                  道具
                </span>
              </button>
            </div>
          </div>
        )}

        <div style={{ position: 'absolute', left: hexPos.fight.left, top: hexPos.fight.top }}>
          <div
            className={`hex-btn-wrap battle-hd-hex-wrap ${dockMode === 'skills' && phase === 'input' ? 'active' : ''} ${phase !== 'input' ? 'disabled' : ''}`}
          >
            <button
              type="button"
              className="hex-btn battle-hd-hex-btn"
              disabled={phase !== 'input'}
              onClick={() => {
                audio.playSfx('cardSnap');
                clearDockFeedback();
                setPendingTargetItem(null);
                setConfirmMasterBall(false);
                setDockMode('skills');
              }}
            >
              <UiIcon name="challenge" size={28} />
              <span className="battle-hd-stroke" style={{ fontSize: 14, fontWeight: 900, color: '#FFE875', marginTop: -2 }}>
                战斗
              </span>
            </button>
          </div>
        </div>

        {canSwitchNow && (
          <div style={{ position: 'absolute', left: hexPos.party.left, top: hexPos.party.top }}>
            <div
              className={`hex-btn-wrap battle-hd-hex-wrap ${dockMode === 'party' ? 'active' : ''} ${phase !== 'input' && phase !== 'force_switch' ? 'disabled' : ''}`}
            >
              <button
                type="button"
                className="hex-btn battle-hd-hex-btn"
                disabled={phase !== 'input' && phase !== 'force_switch'}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  clearDockFeedback();
                  setPendingTargetItem(null);
                  setConfirmMasterBall(false);
                  setDockMode((m) => (phase === 'force_switch' ? 'party' : m === 'party' ? 'skills' : 'party'));
                }}
              >
                <UiIcon name="party" size={28} />
                <span className="battle-hd-stroke" style={{ fontSize: 14, fontWeight: 900, color: '#FFE875', marginTop: -2 }}>
                  精灵
                </span>
              </button>
            </div>
          </div>
        )}

        {showEscapeHex && (
          <div style={{ position: 'absolute', left: hexPos.escape.left, top: hexPos.escape.top }}>
            <div
              className={`hex-btn-wrap battle-hd-hex-wrap ${phase !== 'input' || !canEscapeNow ? 'disabled' : ''}`}
              title={canEscapeNow ? '逃离战斗' : '本场对决不可逃跑'}
            >
              <button
                type="button"
                className="hex-btn battle-hd-hex-btn"
                disabled={phase !== 'input' || !canEscapeNow}
                onClick={onEscape}
              >
                <HandPaintedIcon name="boot" size={28} />
                <span className="battle-hd-stroke" style={{ fontSize: 14, fontWeight: 900, color: '#FFE875', marginTop: -2 }}>
                  逃跑
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
