/**
 * Clean-Room V2 1.4 Battle Settlement Plates (`battle_victory` + `battle_defeat`).
 *
 * Authentic HD homage to 2014 《少年精灵王》 settlement & tactical analysis plaques:
 * - Victory / Captured: asymmetric chamfered mahogany-gold frame (`settle_frame_panel.png`),
 *   left optical hero spotlight + animated EXP bar + loot crest, right 7 tapered brushed-gold
 *   stat ribbons (`settle_stat_ribbon.png`) with animated GSAP level-up count & emerald `+Δ`.
 * - Defeat: fiery `战术分析` crest, counter sprite → `>> 克 >>` (`defeat_counter_badge.png`) →
 *   defeating enemy sprite, dynamic `[属性] 克 [属性]` jewel orbs (`el_orb_*.png`), concise
 *   tactical tip & party Combat Power (`calcPetCp`).
 */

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
  isSpriteShiny,
} from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import { createV2Timeline, getV2QualityState } from '../runtime/qualityManager.ts';
import { OpticalSprite } from './OpticalSprite.tsx';
import {
  cloneSpriteInstance,
  resolveOrbFamily,
  VICTORY_STAT_ROWS,
  type V2DefeatSummary,
  type V2VictorySummary,
} from './postBattleTypes.ts';
import './PostBattleV2.css';

export interface BattleVictoryPlateProps {
  summary: V2VictorySummary;
  standalone?: boolean;
  onContinue: () => void;
  onOpenEvAllocator?: () => void;
  onOpenMegaEvo?: () => void;
}

export interface BattleDefeatPlateProps {
  summary: V2DefeatSummary;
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

function resolveVictoryModel(summary: V2VictorySummary): ResolvedVictoryModel {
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
  const beforeStats = calcStats(beforePet);
  const beforeNeed = Math.max(1, expForLevel(beforePet.level));
  const beforeExpRatio = Math.min(1, beforePet.exp / beforeNeed);

  const afterPet = cloneSpriteInstance(summary.heroPet);
  const levelUp = summary.expGained > 0 ? addExp(afterPet, summary.expGained) : null;
  const afterStats = calcStats(afterPet);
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
}) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const expFillRef = useRef<HTMLDivElement | null>(null);
  const levelFlashRef = useRef<HTMLDivElement | null>(null);

  const model = useMemo(() => resolveVictoryModel(summary), [summary]);
  const [animProgress, setAnimProgress] = useState(0);
  const [leveledFlash, setLeveledFlash] = useState(false);

  useV2FocusTrap(modalRef, true);
  useV2EscapeHatch('v2-pb-victory-esc', true, onContinue, 48);

  const heroSp = getSpecies(model.afterPet.speciesId);
  const heroShiny = isSpriteShiny(model.afterPet);
  const displaySpeciesId =
    summary.kind === 'captured' && summary.capturedSpeciesId
      ? summary.capturedSpeciesId
      : model.afterPet.speciesId;
  const displayShiny =
    summary.kind === 'captured' && summary.capturedSpeciesId
      ? Boolean(summary.capturedIsShiny)
      : heroShiny;
  const displaySp = getSpecies(displaySpeciesId);
  const displaySpritePath = getSpriteAssetPath(displaySpeciesId, displayShiny);
  const primaryEl = displaySp.types[0] ?? '火';
  const orbPath = `./assets/v2/battle/el_orb_${resolveOrbFamily(primaryEl)}.png`;

  const learnedSkillDefs = useMemo(
    () => (model.levelUp?.newlyLearnedSkillIds ?? []).map((id) => getSkill(id)),
    [model.levelUp],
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
        { opacity: 0, scale: 0.9, y: 24 },
        { opacity: 1, scale: 1, y: 0, duration: 0.36, ease: 'back.out(1.45)' },
        0,
      );
    }

    if (fillEl) {
      fillEl.style.transform = `scaleX(${Math.max(0.03, model.beforeExpRatio)})`;
      if (model.levelUp) {
        tl.to(
          fillEl,
          { scaleX: 1, duration: 0.52, ease: 'power2.out' },
          0.24,
        )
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
          src={assetUrl('./assets/maps/battle_route11_ghibli.jpg')}
          alt=""
          className="v2-pb-standalone-bg"
          aria-hidden="true"
        />
      )}
      <div className="v2-pb-scrim" aria-hidden="true" />

      <div ref={cardRef} className="v2-pb-frame-wrap v2-pb-frame-wrap--victory">
        {/* Top Floating Emblem Crest */}
        <div className="v2-pb-crest-header">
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
          <div className="v2-pb-crest-sub">
            {summary.kind === 'captured'
              ? `【${displaySp.name}】已收入精灵球并登记图鉴`
              : `击败了对手【${summary.enemyName}】 · 战力 ${cpAfter}`}
          </div>
        </div>

        {/* Hand-Painted Asymmetric Chamfered Mahogany-Gold Frame */}
        <img
          src={assetUrl('./assets/v2/postbattle/settle_frame_panel.png')}
          alt=""
          className="v2-pb-frame-bg"
          aria-hidden="true"
        />

        {/* Corner Close Button */}
        <button
          type="button"
          className="v2-pb-close-x"
          aria-label="关闭结算面板"
          onClick={() => {
            audio.playSfx('uiClose');
            onContinue();
          }}
        >
          ×
        </button>

        {/* Two-Column 2014 Classic Layout: Left Spotlight + Right 7 Stat Ribbons */}
        <div className="v2-pb-victory-grid">
          {/* LEFT COLUMN: Optical Hero Showcase + EXP Bar + Loot Strip */}
          <div className="v2-pb-hero-col">
            <div className="v2-pb-hero-stage">
              <div className="v2-pb-hero-aura" aria-hidden="true" />
              <img
                src={assetUrl('./assets/v2/battle/pedestal_grass.png')}
                alt=""
                className="v2-pb-hero-pedestal"
                aria-hidden="true"
              />
              <OpticalSprite
                canonicalPath={displaySpritePath}
                alt={displaySp.name}
                targetHeight={176}
                className="v2-pb-hero-sprite"
              />
              {summary.kind === 'captured' && summary.capturedBallPath && (
                <img
                  src={assetUrl(summary.capturedBallPath)}
                  alt=""
                  className="v2-pb-captured-ball-badge"
                />
              )}
              {leveledFlash && (
                <div ref={levelFlashRef} className="v2-pb-lvlup-stamp">
                  LEVEL UP!
                </div>
              )}
            </div>

            {/* Hero Name + Type Orb + Shiny Crown */}
            <div className="v2-pb-hero-meta">
              <img src={assetUrl(orbPath)} alt={primaryEl} className="v2-pb-el-orb" />
              <span className="v2-pb-hero-name">{heroSp.name}</span>
              <img
                src={assetUrl(
                  heroShiny
                    ? './assets/v2/battle/hud_star_rainbow.png'
                    : './assets/v2/battle/hud_star_gold.png',
                )}
                alt=""
                className="v2-pb-crown-star"
              />
              <span className="v2-pb-hero-lv">Lv.{shownLevel}</span>
            </div>

            {/* Animated EXP Bar */}
            <div className="v2-pb-exp-block">
              <div className="v2-pb-exp-header">
                <span className="v2-pb-exp-label">EXP 经验值</span>
                <span className="v2-pb-exp-gain">+{summary.expGained}</span>
              </div>
              <div className="v2-pb-exp-track">
                <div ref={expFillRef} className="v2-pb-exp-fill" />
              </div>
              <div className="v2-pb-exp-foot">
                <span>
                  {model.afterPet.exp} / {model.afterExpNeed}
                </span>
                <span>{model.levelUp ? `升级 Lv.${model.levelUp.fromLevel} → Lv.${model.levelUp.toLevel}` : '距离升级蓄力中'}</span>
              </div>
            </div>

            {/* Loot Rewards Row */}
            <div className="v2-pb-loot-row">
              <div className="v2-pb-loot-item">
                <img
                  src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
                  alt=""
                  className="v2-pb-loot-icon"
                />
                <span className="v2-pb-loot-name">珍珠</span>
                <span className="v2-pb-loot-val">+{summary.pearlsGained}</span>
              </div>
              <div className="v2-pb-loot-item">
                <img
                  src={assetUrl('./assets/v2/postbattle/settle_ev_shield.png')}
                  alt=""
                  className="v2-pb-loot-icon"
                />
                <span className="v2-pb-loot-name">努力值</span>
                <span className="v2-pb-loot-val">+{summary.evPoolGained}</span>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: 7 Tapered Brushed-Gold Stat Ribbons (`等级` + 6 Stats) */}
          <div className="v2-pb-stats-col">
            <div className="v2-pb-ribbon-list">
              {/* Row 0: Level */}
              <div className="v2-pb-ribbon-row">
                <img
                  src={assetUrl('./assets/v2/postbattle/settle_stat_ribbon.png')}
                  alt=""
                  className="v2-pb-ribbon-bg"
                  aria-hidden="true"
                />
                <span className="v2-pb-ribbon-label">等级</span>
                <div className="v2-pb-ribbon-values">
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
                </div>
              </div>

              {/* Rows 1..6: HP / ATK / DEF / SPATK / SPDEF / SPD */}
              {VICTORY_STAT_ROWS.map((row) => {
                const delta = model.levelUp ? model.levelUp.delta[row.key] : 0;
                return (
                  <div key={row.key} className="v2-pb-ribbon-row">
                    <img
                      src={assetUrl('./assets/v2/postbattle/settle_stat_ribbon.png')}
                      alt=""
                      className="v2-pb-ribbon-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-pb-ribbon-label">{row.label}</span>
                    <div className="v2-pb-ribbon-values">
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
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Newly Learned Skill Strip (shown only if unlocked) */}
            {learnedSkillDefs.length > 0 && (
              <div className="v2-pb-learned-strip">
                <span className="v2-pb-learned-kicker">领悟新技能</span>
                {learnedSkillDefs.map((sk) => (
                  <div key={sk.id} className="v2-pb-learned-chip">
                    <img
                      src={assetUrl(`./assets/v2/battle/el_orb_${resolveOrbFamily(sk.type)}.png`)}
                      alt={sk.type}
                      className="v2-pb-learned-orb"
                    />
                    <span className="v2-pb-learned-name">{sk.name}</span>
                    <span className="v2-pb-learned-meta">
                      {sk.category} {sk.power > 0 ? `威力 ${sk.power}` : '辅助'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Painted Action Buttons */}
        <div className="v2-pb-actions-bar">
          {onOpenEvAllocator && (
            <button
              type="button"
              className="v2-pb-plate-btn"
              data-v2-pb-action="ev"
              onClick={() => {
                audio.playSfx('click');
                onOpenEvAllocator();
              }}
            >
              <img
                src={assetUrl('./assets/v2/battle/skill_plate_gold.png')}
                alt=""
                className="v2-pb-plate-btn-bg"
              />
              <img
                src={assetUrl('./assets/v2/postbattle/settle_ev_shield.png')}
                alt=""
                className="v2-pb-plate-btn-icon"
              />
              <span className="v2-pb-plate-btn-label">分配努力值</span>
            </button>
          )}
          {summary.megaEligible && onOpenMegaEvo && (
            <button
              type="button"
              className="v2-pb-plate-btn"
              data-v2-pb-action="mega"
              onClick={() => {
                audio.playSfx('click');
                onOpenMegaEvo();
              }}
            >
              <img
                src={assetUrl('./assets/v2/battle/skill_plate_fire.png')}
                alt=""
                className="v2-pb-plate-btn-bg"
              />
              <img
                src={assetUrl('./assets/v2/battle/hud_star_rainbow.png')}
                alt=""
                className="v2-pb-plate-btn-icon"
              />
              <span className="v2-pb-plate-btn-label">超进化觉醒</span>
            </button>
          )}
          <button
            type="button"
            className="v2-pb-plate-btn"
            data-v2-pb-action="continue"
            onClick={() => {
              audio.playSfx('click');
              onContinue();
            }}
          >
            <img
              src={assetUrl('./assets/v2/battle/skill_plate_water.png')}
              alt=""
              className="v2-pb-plate-btn-bg"
            />
            <img
              src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
              alt=""
              className="v2-pb-plate-btn-icon"
            />
            <span className="v2-pb-plate-btn-label">继续冒险</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export const BattleDefeatPlate: React.FC<BattleDefeatPlateProps> = ({
  summary,
  standalone = false,
  onReturn,
  onRetry,
  onOpenEvAllocator,
}) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useV2FocusTrap(modalRef, true);
  useV2EscapeHatch('v2-pb-defeat-esc', true, onReturn, 48);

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
      { opacity: 0, scale: 0.92, y: 20 },
      { opacity: 1, scale: 1, y: 0, duration: 0.34, ease: 'power3.out' },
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
        {/* Bold Fiery Crest Header (`战术分析`) */}
        <div className="v2-pb-crest-header">
          <div className="v2-pb-crest-title-row">
            <h2 className="v2-pb-crest-title v2-pb-crest-title--defeat">战术分析</h2>
          </div>
          <div className="v2-pb-crest-sub">
            面对 Lv.{summary.defeatingEnemy.level} 【{enemySp.name}】，可切换克制属性扭转战局
          </div>
        </div>

        {/* Hand-Painted Chamfered Frame */}
        <img
          src={assetUrl('./assets/v2/postbattle/settle_frame_panel.png')}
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
          ×
        </button>

        {/* Top-Right Elemental Formula Badge: [水] 克 [火] */}
        <div className="v2-pb-formula-strip" aria-label={`${counterPrimaryEl}属性克制${enemyPrimaryEl}属性`}>
          <span className="v2-pb-formula-orb-wrap">
            <img
              src={assetUrl(`./assets/v2/battle/el_orb_${resolveOrbFamily(counterPrimaryEl)}.png`)}
              alt={counterPrimaryEl}
              className="v2-pb-formula-orb"
            />
            <span className="v2-pb-formula-el">{counterPrimaryEl}</span>
          </span>
          <span className="v2-pb-formula-verb">克</span>
          <span className="v2-pb-formula-orb-wrap">
            <img
              src={assetUrl(`./assets/v2/battle/el_orb_${resolveOrbFamily(enemyPrimaryEl)}.png`)}
              alt={enemyPrimaryEl}
              className="v2-pb-formula-orb"
            />
            <span className="v2-pb-formula-el">{enemyPrimaryEl}</span>
          </span>
        </div>

        {/* 3-Slot Confrontation Stage: Counter Sprite -> >> 克 >> -> Enemy Sprite */}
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
                {summary.recommendedOwnedInParty ? '队伍可派克制手' : '推荐培养克制系'}
              </span>
            </div>
          </div>

          {/* Center: Bespoke Hand-Painted `>> (克) >>` Bronze-Gold Emblem */}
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

          {/* Right: Defeating Enemy Sprite */}
          <div className="v2-pb-matchup-side">
            <div className="v2-pb-matchup-stage v2-pb-matchup-stage--enemy">
              <div className="v2-pb-matchup-aura v2-pb-matchup-aura--enemy" aria-hidden="true" />
              <OpticalSprite
                canonicalPath={enemySpritePath}
                alt={enemySp.name}
                targetHeight={164}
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

        {/* Bottom Concise Tactical Tip + Combat Power */}
        <div className="v2-pb-defeat-footer">
          <div className="v2-pb-defeat-tip">
            优先派出【{counterPrimaryEl}】系精灵迎战【{enemySp.name}】，并通过努力值分配强化核心属性后再战。
          </div>
          <div className="v2-pb-cp-readout">
            <span className="v2-pb-cp-label">当前阵容战斗力</span>
            <span className="v2-pb-cp-value">{summary.partyTotalCp}</span>
          </div>
        </div>

        {/* Action Dock */}
        <div className="v2-pb-actions-bar">
          {onOpenEvAllocator && (
            <button
              type="button"
              className="v2-pb-plate-btn"
              data-v2-pb-action="ev"
              onClick={() => {
                audio.playSfx('click');
                onOpenEvAllocator();
              }}
            >
              <img
                src={assetUrl('./assets/v2/battle/skill_plate_gold.png')}
                alt=""
                className="v2-pb-plate-btn-bg"
              />
              <img
                src={assetUrl('./assets/v2/postbattle/settle_ev_shield.png')}
                alt=""
                className="v2-pb-plate-btn-icon"
              />
              <span className="v2-pb-plate-btn-label">强化努力值</span>
            </button>
          )}
          {onRetry && (
            <button
              type="button"
              className="v2-pb-plate-btn"
              data-v2-pb-action="retry"
              onClick={() => {
                audio.playSfx('click');
                onRetry();
              }}
            >
              <img
                src={assetUrl('./assets/v2/battle/skill_plate_fire.png')}
                alt=""
                className="v2-pb-plate-btn-bg"
              />
              <img
                src={assetUrl('./assets/v2/battle/el_orb_fire.png')}
                alt=""
                className="v2-pb-plate-btn-icon"
              />
              <span className="v2-pb-plate-btn-label">重新挑战</span>
            </button>
          )}
          <button
            type="button"
            className="v2-pb-plate-btn"
            data-v2-pb-action="return"
            onClick={() => {
              audio.playSfx('click');
              onReturn();
            }}
          >
            <img
              src={assetUrl('./assets/v2/battle/skill_plate_earth.png')}
              alt=""
              className="v2-pb-plate-btn-bg"
            />
            <img
              src={assetUrl('./assets/v2/battle/el_orb_earth.png')}
              alt=""
              className="v2-pb-plate-btn-icon"
            />
            <span className="v2-pb-plate-btn-label">返回整备</span>
          </button>
        </div>
      </div>
    </div>
  );
};
