/**
 * Clean-Room V2 1.4 Battle Settlement Plates (`battle_victory` + `battle_defeat`).
 *
 * Authentic HD homage to 2014 《少年精灵王》 settlement & tactical analysis plaques:
 * - Victory / Captured: chamfered mahogany-gold frame (`settle_frame_panel.png`),
 *   left optical hero spotlight + big typography + animated EXP bar + loot crest,
 *   right 7 configurable 3-Slice gold stat ribbons (`SculptedRibbon`) tightly hugging
 *   22px bold stat labels with 26px animated level-up numbers & emerald `+Δ`,
 *   plus interactive sculpted New Skill banner (`settle_skill_banner.png`) with hover
 *   detail plaque and in-place 4-slot `SkillSwapOverlayV2`.
 * - Defeat: fiery `战术分析` crest, counter sprite -> `>> 克 >>` -> defeating enemy sprite,
 *   big 38px `(属性) 克 (属性)` gemstone orbs, concise tactical tip & 34px Combat Power.
 */

import { WINDMILL_ARENA } from '../../data/scenery.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getSkill } from '../../data/skills.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import type { LevelUpGain, SpriteInstance, StatKey, Stats } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import {
  addExp,
  calcPetCp,
  calcStats,
  expForLevel,
  getDisplaySpeciesId,
  isSpriteShiny,
} from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import { createV2Timeline, getV2QualityState } from '../runtime/qualityManager.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
  OpticalSprite,
  SculptedRibbon,
} from './OpticalSprite.tsx';
import {
  cloneSpriteInstance,
  VICTORY_STAT_ROWS,
  type V2DefeatSummary,
  type V2VictorySummary,
} from './postBattleTypes.ts';
import { SkillSwapOverlayV2 } from './SkillSwapOverlayV2.tsx';
import './PostBattleV2.css';

export interface BattleVictoryPlateProps {
  summary: V2VictorySummary;
  standalone?: boolean;
  onContinue: () => void;
  onOpenEvAllocator?: () => void;
  onOpenMegaEvo?: () => void;
  onUpdateHeroSkills?: (nextSkillIds: string[]) => void;
}

export interface BattleDefeatPlateProps {
  summary: V2DefeatSummary;
  firstGymTip?: string;
  standalone?: boolean;
  onReturn: () => void;
  onRetry?: () => void;
  onOpenEvAllocator?: () => void;
}

interface ResolvedVictoryModel {
  beforePet: SpriteInstance;
  afterPet: SpriteInstance;
  beforeStats: Stats;
  afterStats: Stats;
  levelUp: LevelUpGain | null;
  beforeExpRatio: number;
  afterExpRatio: number;
  afterExpNeed: number;
}

function resolveVictoryModel(
  summary: Pick<V2VictorySummary, 'heroPet' | 'levelUp' | 'expGained' | 'costumeBonus'>,
): ResolvedVictoryModel {
  if (summary.levelUp) {
    const afterPet = cloneSpriteInstance(summary.heroPet);
    const need = Math.max(1, expForLevel(afterPet.level));
    return {
      beforePet: { ...afterPet, level: summary.levelUp.fromLevel },
      afterPet,
      beforeStats: summary.levelUp.before,
      afterStats: summary.levelUp.after,
      levelUp: summary.levelUp,
      beforeExpRatio: 0.72,
      afterExpRatio: Math.min(1, afterPet.exp / need),
      afterExpNeed: need,
    };
  }

  const beforePet = cloneSpriteInstance(summary.heroPet);
  const beforeStats = calcStats(beforePet, summary.costumeBonus);
  const beforeNeed = Math.max(1, expForLevel(beforePet.level));
  const beforeExpRatio = Math.min(1, beforePet.exp / beforeNeed);

  const afterPet = cloneSpriteInstance(summary.heroPet);
  const levelUp =
    summary.expGained > 0 ? addExp(afterPet, summary.expGained, summary.costumeBonus) : null;
  const afterStats = calcStats(afterPet, summary.costumeBonus);
  const afterNeed = Math.max(1, expForLevel(afterPet.level));
  const afterExpRatio = Math.min(1, afterPet.exp / afterNeed);

  return {
    beforePet,
    afterPet,
    beforeStats,
    afterStats,
    levelUp,
    beforeExpRatio,
    afterExpRatio,
    afterExpNeed: afterNeed,
  };
}

export const BattleVictoryPlate: React.FC<BattleVictoryPlateProps> = ({
  summary,
  standalone = false,
  onContinue,
  onOpenEvAllocator,
  onOpenMegaEvo,
  onUpdateHeroSkills,
}) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const expFillRef = useRef<HTMLDivElement | null>(null);
  const levelFlashRef = useRef<HTMLDivElement | null>(null);

  // The world clock rebuilds the summary wrapper every second. Only a new
  // settlement should restart the animation or reset an open skill picker.
  const { heroPet, levelUp, expGained, costumeBonus } = summary;
  const model = useMemo(
    () => resolveVictoryModel({ heroPet, levelUp, expGained, costumeBonus }),
    [heroPet, levelUp, expGained, costumeBonus],
  );
  const [animProgress, setAnimProgress] = useState(0);
  const [leveledFlash, setLeveledFlash] = useState(false);
  const [equippedSkillIds, setEquippedSkillIds] = useState<string[]>(() => [
    ...model.afterPet.skillIds,
  ]);
  const [skillHoverOpen, setSkillHoverOpen] = useState(false);
  const [skillSwapOpen, setSkillSwapOpen] = useState(false);

  useEffect(() => {
    setEquippedSkillIds([...model.afterPet.skillIds]);
    setSkillSwapOpen(false);
    setSkillHoverOpen(false);
  }, [model]);

  useV2FocusTrap(modalRef, !skillSwapOpen);
  useV2EscapeHatch('v2-pb-victory-esc', !skillSwapOpen, onContinue, 48);

  const heroSp = getSpecies(model.afterPet.speciesId);
  const heroShiny = isSpriteShiny(model.afterPet);
  const displaySpeciesId =
    summary.kind === 'captured' && summary.capturedSpeciesId
      ? summary.capturedSpeciesId
      : getDisplaySpeciesId(model.afterPet);
  const displayShiny =
    summary.kind === 'captured' && summary.capturedSpeciesId
      ? Boolean(summary.capturedIsShiny)
      : heroShiny;
  const displaySp = getSpecies(displaySpeciesId);
  const displaySpritePath = getSpriteAssetPath(displaySpeciesId, displayShiny);
  const primaryEl = displaySp.types[0] ?? '火';

  const learnedSkillIds = useMemo(
    () => model.levelUp?.newlyLearnedSkillIds ?? [],
    [model.levelUp],
  );
  const learnedSkillDefs = useMemo(
    () => learnedSkillIds.map((id) => getSkill(id)),
    [learnedSkillIds],
  );

  useEffect(() => {
    audio.playSfx(summary.kind === 'captured' ? 'catchSuccess' : 'uiOpen');
    const quality = getV2QualityState();
    const cardEl = cardRef.current;
    const fillEl = expFillRef.current;

    if (quality.reducedMotionActive) {
      setAnimProgress(1);
      if (fillEl) fillEl.style.transform = `scaleX(${Math.max(0.03, model.afterExpRatio)})`;
      if (model.levelUp) setLeveledFlash(true);
      return undefined;
    }

    const driver = { t: 0 };
    const tl = createV2Timeline();

    if (cardEl) {
      tl.fromTo(
        cardEl,
        { opacity: 0, y: 24 },
        { opacity: 1, y: 0, duration: 0.36, ease: 'back.out(1.45)', clearProps: 'transform' },
        0,
      );
    }

    if (fillEl) {
      fillEl.style.transform = `scaleX(${Math.max(0.03, model.beforeExpRatio)})`;
      if (model.levelUp) {
        tl.to(fillEl, { scaleX: 1, duration: 0.52, ease: 'power2.out' }, 0.24)
          .call(
            () => {
              audio.playSfx('levelUp');
              setLeveledFlash(true);
            },
            undefined,
            0.76,
          )
          .set(fillEl, { scaleX: 0.02 }, 0.8)
          .to(
            fillEl,
            { scaleX: Math.max(0.05, model.afterExpRatio), duration: 0.45, ease: 'power2.out' },
            0.84,
          );
      } else {
        tl.to(
          fillEl,
          { scaleX: Math.max(0.05, model.afterExpRatio), duration: 0.65, ease: 'power2.out' },
          0.26,
        );
      }
    }

    tl.to(
      driver,
      {
        t: 1,
        duration: 0.72,
        ease: 'power2.out',
        onUpdate: () => setAnimProgress(driver.t),
      },
      model.levelUp ? 0.68 : 0.32,
    );

    return () => {
      tl.kill();
    };
  }, [model, summary.kind]);

  const lerpStat = (key: StatKey): number => {
    const a = model.beforeStats[key];
    const b = model.afterStats[key];
    return Math.round(a + (b - a) * animProgress);
  };

  const levelDelta = model.levelUp ? model.levelUp.toLevel - model.levelUp.fromLevel : 0;
  const shownLevel = Math.round(
    model.beforePet.level + (model.afterPet.level - model.beforePet.level) * animProgress,
  );
  const cpAfter = calcPetCp(model.afterPet);

  return (
    <div
      ref={modalRef}
      className={`v2-pb-overlay${standalone ? ' v2-pb-overlay--standalone-victory' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={summary.kind === 'captured' ? '精灵收服结算' : '战斗胜利结算'}
      data-v2-screen="victory"
    >
      {standalone && (
        <img
          src={assetUrl(WINDMILL_ARENA)}
          alt=""
          className="v2-pb-standalone-bg"
          aria-hidden="true"
        />
      )}
      <div className="v2-pb-scrim" aria-hidden="true" />

      {!skillSwapOpen && (
        <div ref={cardRef} className="v2-pb-frame-wrap v2-pb-frame-wrap--victory">
          {/* Top Sky-Blue Painted Crest Ribbon */}
          <div className="v2-pb-crest-header">
            <img
              src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
              alt=""
              className="v2-pb-crest-bg"
              aria-hidden="true"
            />
            <div className="v2-pb-crest-title-row">
              <img
                src={assetUrl(
                  summary.kind === 'captured'
                    ? './assets/v2/capture/cap_star_burst.png'
                    : './assets/v2/battle/hud_star_gold.png',
                )}
                alt=""
                className="v2-pb-crest-star"
              />
              <h2 className="v2-pb-crest-title">
                {summary.kind === 'captured' ? '收服成功' : '战斗胜利'}
              </h2>
              <img
                src={assetUrl(
                  summary.kind === 'captured'
                    ? './assets/v2/capture/cap_star_burst.png'
                    : './assets/v2/battle/hud_star_gold.png',
                )}
                alt=""
                className="v2-pb-crest-star"
              />
            </div>
          </div>

          {/* Sunny Warm Ivory-Cream Settlement Board */}
          <img
            src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
            alt=""
            className="v2-pb-frame-bg"
            aria-hidden="true"
          />

          {/* Round Painted Corner Close Button */}
          <button
            type="button"
            className="v2-pb-close-x"
            aria-label="关闭结算面板"
            onClick={() => {
              audio.playSfx('uiClose');
              onContinue();
            }}
          >
            <img
              src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
              alt=""
              className="v2-pb-close-img"
            />
          </button>

          {summary.kind === 'captured' ? (
            <div className="v2-pb-board-sub v2-pb-catch-heading">
              <span>{summary.captureDestination === 'storage'
                ? '队伍已满，新伙伴已送入精灵仓库'
                : summary.captureDestination === 'party'
                  ? `${displaySp.name}已加入随身队伍`
                  : `${displaySp.name}已登记图鉴`}</span>
              <span>{heroSp.name}的战斗成长</span>
            </div>
          ) : (
            <div className="v2-pb-board-sub">击败了【{summary.enemyName}】 · 当前战力 {cpAfter}</div>
          )}

          {/* Two-Column 2014 Classic Layout: Left Spotlight + Right 7 Sunny 3-Slice Stat Strips */}
          <div className="v2-pb-victory-grid">
            {/* LEFT COLUMN: Optical Hero Showcase + EXP Bar + Loot Strip */}
            <div className="v2-pb-hero-col">
              <div className="v2-pb-hero-stage">
                <div className="v2-pb-hero-aura" aria-hidden="true" />
                <OpticalSprite
                  canonicalPath={displaySpritePath}
                  alt={displaySp.name}
                  targetHeight={182}
                  speciesId={displaySpeciesId}
                  isShiny={displayShiny}
                  className="v2-pb-hero-sprite"
                />
                {summary.kind === 'captured' && summary.capturedBallPath && (
                  <img
                    src={assetUrl(summary.capturedBallPath)}
                    alt=""
                    className="v2-pb-captured-ball-badge"
                  />
                )}
                {leveledFlash && summary.kind !== 'captured' && (
                  <div ref={levelFlashRef} className="v2-pb-lvlup-stamp">
                    <img
                      src={assetUrl('./assets/v2/story/story_choice_fire.png')}
                      alt=""
                      className="v2-pb-lvlup-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-pb-lvlup-text">LEVEL UP!</span>
                  </div>
                )}
              </div>

              {/* Hero / Captured Name + Big Element Orb + Shiny Crown */}
              <div className="v2-pb-hero-meta">
                <ElementOrbBadge element={primaryEl} size={34} />
                <span className="v2-pb-hero-name">
                  {summary.kind === 'captured' && summary.capturedSpeciesId
                    ? displaySp.name
                    : heroSp.name}
                </span>
                <img
                  src={assetUrl(
                    displayShiny
                      ? './assets/v2/battle/hud_star_rainbow.png'
                      : './assets/v2/battle/hud_star_gold.png',
                  )}
                  alt=""
                  className="v2-pb-crown-star"
                />
                <span className="v2-pb-hero-lv">
                  Lv.
                  {summary.kind === 'captured' && summary.capturedLevel
                    ? summary.capturedLevel
                    : shownLevel}
                </span>
              </div>

              {/* Animated EXP Bar */}
              <div className="v2-pb-exp-block">
                <div className="v2-pb-exp-header">
                  <span className="v2-pb-exp-label">
                    {summary.kind === 'captured' ? `${heroSp.name} 经验` : '经验值 EXP'}
                  </span>
                  <span className="v2-pb-exp-gain">+{summary.expGained}</span>
                </div>
                <div className="v2-pb-exp-track">
                  <div ref={expFillRef} className="v2-pb-exp-fill" />
                </div>
                <div className="v2-pb-exp-foot">
                  <span>
                    {model.afterPet.exp} / {model.afterExpNeed}
                  </span>
                  <span>
                    {model.levelUp
                      ? `Lv.${model.levelUp.fromLevel} → Lv.${model.levelUp.toLevel}`
                      : '蓄力升级中'}
                  </span>
                </div>
              </div>

              {/* Loot Rewards Row */}
              <div className="v2-pb-loot-row">
                <div className="v2-pb-loot-item">
                  <img
                    src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                    alt=""
                    className="v2-pb-loot-icon"
                  />
                  <span className="v2-pb-loot-name">珍珠</span>
                  <span className="v2-pb-loot-val">+{summary.pearlsGained}</span>
                </div>
                {summary.evPoolGained > 0 && (
                  <div className="v2-pb-loot-item">
                    <img
                      src={assetUrl('./assets/v2/postbattle/settle_ev_shield.png')}
                      alt=""
                      className="v2-pb-loot-icon"
                    />
                    <span className="v2-pb-loot-name">努力值</span>
                    <span className="v2-pb-loot-val">+{summary.evPoolGained}</span>
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN: 7 Compact Sunny Stat Ribbons + Interactive Skill Banner */}
            <div className="v2-pb-stats-col">
              <div className="v2-pb-ribbon-list">
                <SculptedRibbon label="等级" variant="stat">
                  {levelDelta > 0 && (
                    <span className="v2-pb-ribbon-before">{model.beforePet.level} →</span>
                  )}
                  <span className="v2-pb-ribbon-num">{shownLevel}</span>
                  {levelDelta > 0 && (
                    <span className="v2-pb-ribbon-delta">
                      <img
                        src={assetUrl('./assets/v2/battle/stat_up.png')}
                        alt=""
                        className="v2-pb-delta-arrow"
                      />
                      +{levelDelta}
                    </span>
                  )}
                </SculptedRibbon>

                {VICTORY_STAT_ROWS.map((row) => {
                  const delta = model.levelUp ? model.levelUp.delta[row.key] : 0;
                  return (
                    <SculptedRibbon key={row.key} label={row.label} variant="stat">
                      {delta > 0 && (
                        <span className="v2-pb-ribbon-before">{model.beforeStats[row.key]} →</span>
                      )}
                      <span className="v2-pb-ribbon-num">{lerpStat(row.key)}</span>
                      {delta > 0 && (
                        <span className="v2-pb-ribbon-delta">
                          <img
                            src={assetUrl('./assets/v2/battle/stat_up.png')}
                            alt=""
                            className="v2-pb-delta-arrow"
                          />
                          +{delta}
                        </span>
                      )}
                    </SculptedRibbon>
                  );
                })}
              </div>

              {/* Interactive Sunny Newly Learned Skill Banner */}
              {learnedSkillDefs.length > 0 && (() => {
                const sk = learnedSkillDefs[0]!;
                const isEquipped = equippedSkillIds.includes(sk.id);
                return (
                  <div
                    className="v2-pb-skill-banner-anchor"
                    onMouseEnter={() => setSkillHoverOpen(true)}
                    onMouseLeave={() => setSkillHoverOpen(false)}
                  >
                    {skillHoverOpen && !skillSwapOpen && (
                      <div className="v2-pb-skill-hover-card" role="tooltip">
                        <img
                          src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
                          alt=""
                          className="v2-pb-skill-hover-bg"
                          aria-hidden="true"
                        />
                        <div className="v2-pb-skill-hover-inner">
                          <div className="v2-pb-skill-hover-head">
                            <ElementOrbBadge element={sk.type} size={30} />
                            <span className="v2-pb-skill-hover-name">{sk.name}</span>
                            <span className="v2-pb-skill-hover-stat">
                              {sk.category} · 威力 {sk.power || '—'} · PP {sk.pp}
                            </span>
                          </div>
                          <div className="v2-pb-skill-hover-desc">{sk.description}</div>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      className="v2-pb-skill-banner v2-pb-skill-banner--interactive"
                      style={getSunnyTile9SliceStyle(22, 12)}
                      data-v2-pb-learned-skill={sk.id}
                      data-v2-pb-skill-equipped={isEquipped ? '1' : '0'}
                      onClick={() => {
                        audio.playSfx('click');
                        setSkillHoverOpen(false);
                        setSkillSwapOpen(true);
                      }}
                    >
                      <span className="v2-pb-skill-banner-crest">
                        <img
                          src={assetUrl('./assets/v2/story/tab_active_gold.png')}
                          alt=""
                          className="v2-pb-skill-crest-bg"
                          aria-hidden="true"
                        />
                        <span className="v2-pb-skill-crest-label">新技能</span>
                      </span>
                      <div className="v2-pb-skill-banner-body">
                        <div className="v2-pb-skill-banner-main">
                          <ElementOrbBadge element={sk.type} size={28} />
                          <span className="v2-pb-skill-banner-name">{sk.name}</span>
                        </div>
                        <span
                          className={`v2-pb-skill-banner-cta${isEquipped ? ' v2-pb-skill-banner-cta--done' : ''}`}
                        >
                          {isEquipped ? '已装备' : '立即装备 ›'}
                        </span>
                      </div>
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Bottom Chunky Sunny Action Buttons */}
          <div className="v2-pb-actions-bar">
            {onOpenEvAllocator && (
              <ActionPlateButton
                tone="gold"
                label="分配努力值"
                iconPath="./assets/v2/postbattle/settle_ev_shield.png"
                dataAttrs={{ 'data-v2-pb-action': 'ev' }}
                onClick={() => {
                  audio.playSfx('click');
                  onOpenEvAllocator();
                }}
              />
            )}
            {summary.megaEligible && onOpenMegaEvo && (
              <ActionPlateButton
                tone="crimson"
                label="超进化觉醒"
                iconPath="./assets/v2/battle/hud_star_rainbow.png"
                dataAttrs={{ 'data-v2-pb-action': 'mega' }}
                onClick={() => {
                  audio.playSfx('click');
                  onOpenMegaEvo();
                }}
              />
            )}
            <ActionPlateButton
              tone="sapphire"
              label="继续冒险"
              dataAttrs={{ 'data-v2-pb-action': 'continue' }}
              onClick={() => {
                audio.playSfx('click');
                onContinue();
              }}
            />
          </div>
        </div>
      )}

      {/* In-Place New Skill Swap Overlay */}
      {skillSwapOpen && learnedSkillIds.length > 0 && (
        <SkillSwapOverlayV2
          petName={heroSp.name}
          newSkillIds={learnedSkillIds}
          equippedSkillIds={equippedSkillIds}
          onChangeEquipped={(next) => {
            setEquippedSkillIds(next);
            onUpdateHeroSkills?.(next);
          }}
          onClose={() => setSkillSwapOpen(false)}
        />
      )}
    </div>
  );
};

export const BattleDefeatPlate: React.FC<BattleDefeatPlateProps> = ({
  summary,
  firstGymTip,
  standalone = false,
  onReturn,
  onRetry,
  onOpenEvAllocator,
}) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useV2FocusTrap(modalRef, true);
  useV2EscapeHatch('v2-pb-defeat-esc', true, onReturn, 48);

  const suggestTraining = firstGymTip !== undefined && !summary.recommendedOwnedInParty;
  const enemySp = getSpecies(summary.defeatingEnemy.speciesId);
  const enemyShiny = isSpriteShiny(summary.defeatingEnemy);
  const enemySpritePath = getSpriteAssetPath(enemySp.id, enemyShiny);
  const enemyPrimaryEl = enemySp.types[0] ?? '火';

  const counterPrimaryEl = summary.counterTypes[0] ?? '水';
  const counterSpritePath = getSpriteAssetPath(summary.recommendedCounterSpeciesId, false);

  useEffect(() => {
    audio.playSfx('uiOpen');
    const quality = getV2QualityState();
    const cardEl = cardRef.current;
    if (quality.reducedMotionActive || !cardEl) return undefined;

    const tl = createV2Timeline();
    tl.fromTo(
      cardEl,
      { opacity: 0, y: 20 },
      { opacity: 1, y: 0, duration: 0.34, ease: 'power3.out', clearProps: 'transform' },
      0,
    );
    return () => {
      tl.kill();
    };
  }, []);

  return (
    <div
      ref={modalRef}
      className={`v2-pb-overlay${standalone ? ' v2-pb-overlay--standalone-defeat' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="战败战术分析"
      data-v2-screen="defeat"
    >
      {standalone && (
        <img
          src={assetUrl('./assets/maps/battle_pvp_arena_ghibli.jpg')}
          alt=""
          className="v2-pb-standalone-bg"
          aria-hidden="true"
        />
      )}
      <div className="v2-pb-scrim v2-pb-scrim--defeat" aria-hidden="true" />

      <div ref={cardRef} className="v2-pb-frame-wrap v2-pb-frame-wrap--defeat">
        {/* Bold Fiery Shonen Crest Ribbon (`战术分析`) */}
        <div className="v2-pb-crest-header v2-pb-crest-header--defeat">
          <img
            src={assetUrl('./assets/v2/story/story_choice_fire.png')}
            alt=""
            className="v2-pb-crest-bg"
            aria-hidden="true"
          />
          <div className="v2-pb-crest-title-row">
            <h2 className="v2-pb-crest-title v2-pb-crest-title--defeat">战术分析</h2>
          </div>
        </div>

        {/* Sunny Warm Ivory-Cream Board */}
        <img
          src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
          alt=""
          className="v2-pb-frame-bg"
          aria-hidden="true"
        />

        <button
          type="button"
          className="v2-pb-close-x"
          aria-label="关闭战术分析"
          onClick={() => {
            audio.playSfx('uiClose');
            onReturn();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-pb-close-img"
          />
        </button>

        <div className="v2-pb-board-sub">
          {suggestTraining
            ? `还没有${counterPrimaryEl}系伙伴？试试这样准备吧！`
            : `面对 Lv.${summary.defeatingEnemy.level} 【${enemySp.name}】，切换克制属性立刻反击！`}
        </div>

        {/* 3-Slot Confrontation Stage: Counter Sprite -> Formula + >> 克 >> -> Enemy Sprite */}
        <div className="v2-pb-defeat-arena">
          {/* Left: Recommended Counter Pet */}
          <div className="v2-pb-matchup-side">
            <div className="v2-pb-matchup-stage v2-pb-matchup-stage--ally">
              <div className="v2-pb-matchup-aura v2-pb-matchup-aura--ally" aria-hidden="true" />
              <OpticalSprite
                canonicalPath={counterSpritePath}
                alt={summary.recommendedCounterName}
                targetHeight={164}
              />
            </div>
            <div className="v2-pb-matchup-caption">
              <span className="v2-pb-matchup-name">{summary.recommendedCounterName}</span>
              <span className="v2-pb-matchup-tag v2-pb-matchup-tag--ally">
                {summary.recommendedOwnedInParty ? '队伍可派克制手' : suggestTraining ? '属性克制示例' : '推荐培养克制系'}
              </span>
            </div>
          </div>

          {/* Center: Unified Elemental Formula Badge + `>> (克) >>` Emblem */}
          <div className="v2-pb-counter-center">
            <div
              className="v2-pb-formula-strip"
              aria-label={`${counterPrimaryEl}属性克制${enemyPrimaryEl}属性`}
            >
              <ElementOrbBadge element={counterPrimaryEl} size={36} />
              <span className="v2-pb-formula-verb">克</span>
              <ElementOrbBadge element={enemyPrimaryEl} size={36} />
            </div>

            <div className="v2-pb-counter-emblem">
              <div className="v2-pb-counter-core-glow" aria-hidden="true" />
              <img
                src={assetUrl('./assets/v2/postbattle/defeat_counter_badge.png')}
                alt=""
                className="v2-pb-counter-img"
              />
              <span className="v2-pb-counter-kanji" aria-hidden="true">
                克
              </span>
            </div>
          </div>

          {/* Right: Defeating Enemy Sprite */}
          <div className="v2-pb-matchup-side">
            <div className="v2-pb-matchup-stage v2-pb-matchup-stage--enemy">
              <div className="v2-pb-matchup-aura v2-pb-matchup-aura--enemy" aria-hidden="true" />
              <OpticalSprite
                canonicalPath={enemySpritePath}
                alt={enemySp.name}
                targetHeight={164}
                speciesId={summary.defeatingEnemy.speciesId}
                isShiny={isSpriteShiny(summary.defeatingEnemy)}
                flipX
              />
            </div>
            <div className="v2-pb-matchup-caption">
              <span className="v2-pb-matchup-name">
                {enemySp.name} <em className="v2-pb-matchup-lv">Lv.{summary.defeatingEnemy.level}</em>
              </span>
              <span className="v2-pb-matchup-tag v2-pb-matchup-tag--enemy">
                {enemySp.types.join(' / ')}系强敌
              </span>
            </div>
          </div>
        </div>

        {/* Bottom Concise Tactical Tip + Big Combat Power */}
        <div className="v2-pb-defeat-footer">
          <div className="v2-pb-defeat-tip">
            {suggestTraining
              ? firstGymTip
              : `优先派出【${counterPrimaryEl}】系精灵迎战【${enemySp.name}】，特训后再战！`}
          </div>
          <div className="v2-pb-cp-readout">
            <span className="v2-pb-cp-label">阵容战斗力</span>
            <span className="v2-pb-cp-value">{summary.partyTotalCp}</span>
          </div>
        </div>

        {/* Action Dock */}
        <div className="v2-pb-actions-bar">
          {onOpenEvAllocator && (
            <ActionPlateButton
              tone="gold"
              label="强化努力值"
              iconPath="./assets/v2/postbattle/settle_ev_shield.png"
              dataAttrs={{ 'data-v2-pb-action': 'ev' }}
              onClick={() => {
                audio.playSfx('click');
                onOpenEvAllocator();
              }}
            />
          )}
          {onRetry && (
            <ActionPlateButton
              tone="crimson"
              label="重新挑战"
              dataAttrs={{ 'data-v2-pb-action': 'retry' }}
              onClick={() => {
                audio.playSfx('click');
                onRetry();
              }}
            />
          )}
          <ActionPlateButton
            tone="bronze"
            label="返回整备"
            dataAttrs={{ 'data-v2-pb-action': 'return' }}
            onClick={() => {
              audio.playSfx('click');
              onReturn();
            }}
          />
        </div>
      </div>
    </div>
  );
};
