/**
 * Clean-Room V2 1.4 Mega Evolution Cinema Screen (`mega_evo`).
 *
 * Pairs the full-screen 1280×720 PixiJS v8 + GSAP awakening ritual (`megaEvoPixi.ts`)
 * with real authoritative `evolveSprite()` engine stats (`before -> after`, newly unlocked
 * signature Mega skills, and full-friendship `friendship >= 5` 5-grade Shiny promotion!),
 * plus `Space`/`ESC`/button skip hatch, 3-starter switcher, and replay controls.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSkill } from '../../data/skills.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { audio } from '../../engine/audio.ts';
import {
  calcPetCp,
  createSpriteInstance,
  evolveSprite,
} from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import { getV2QualityState, subscribeV2Quality } from '../runtime/qualityManager.ts';
import {
  mountMegaEvoStage,
  type MegaEvoStageController,
  type MegaRitualPhase,
} from './megaEvoPixi.ts';
import {
  resolveOrbFamily,
  V2_MEGA_CANDIDATES,
  VICTORY_STAT_ROWS,
  type V2MegaCandidate,
} from './postBattleTypes.ts';
import './PostBattleV2.css';

export interface MegaEvoV2Props {
  initialCandidateId?: string;
  onExit: () => void;
  onStageReady?: (info: { backend: string }) => void;
}

export const MegaEvoV2: React.FC<MegaEvoV2Props> = ({
  initialCandidateId,
  onExit,
  onStageReady,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const ctrlRef = useRef<MegaEvoStageController | null>(null);

  const [candidateId, setCandidateId] = useState<string>(
    () => initialCandidateId ?? V2_MEGA_CANDIDATES[0]!.id,
  );
  const [fullFriendship, setFullFriendship] = useState<boolean>(true);
  const [phase, setPhase] = useState<MegaRitualPhase>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [runSeq, setRunSeq] = useState<number>(0);

  const candidate: V2MegaCandidate = useMemo(
    () => V2_MEGA_CANDIDATES.find((c) => c.id === candidateId) ?? V2_MEGA_CANDIDATES[0]!,
    [candidateId],
  );

  // Execute real authoritative `evolveSprite()` on a fresh pre-evolution instance to obtain exact stat deltas & skills
  const evoResult = useMemo(() => {
    const inst = createSpriteInstance(candidate.fromSpeciesId, candidate.level, {
      gender: 'M',
      isStarter: true,
      crownTarget: fullFriendship ? 4 : 4,
      nature: '固执',
    });
    inst.friendship = fullFriendship ? 5 : 2;
    const cpBefore = calcPetCp(inst);
    const res = evolveSprite(inst, candidate.toSpeciesId);
    const cpAfter = calcPetCp(inst);
    return {
      res,
      cpBefore,
      cpAfter,
      evolvedPet: inst,
      fromSp: getSpecies(candidate.fromSpeciesId),
      toSp: getSpecies(candidate.toSpeciesId),
      newSkillDefs: res.newSkills.map((id) => getSkill(id)),
    };
  }, [candidate, fullFriendship]);

  const isRevealed = phase === 'revealed' || phase === 'complete';
  const showStatPlaque = phase === 'complete';

  const handleSkip = useCallback(() => {
    audio.playSfx('click');
    ctrlRef.current?.skipToReveal();
  }, []);

  const handleReplay = useCallback(() => {
    audio.playSfx('click');
    setPhase('charging');
    ctrlRef.current?.replay();
  }, []);

  useV2FocusTrap(rootRef, true);
  // ESC: if still animating ritual, skip cleanly to reveal; once revealed, exit screen
  useV2EscapeHatch(
    'v2-pb-mega-esc',
    true,
    () => {
      if (!showStatPlaque) {
        handleSkip();
      } else {
        onExit();
      }
    },
    52,
  );

  // Space bar skip escape hatch during ritual
  useEffect(() => {
    if (showStatPlaque) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        handleSkip();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSkip, showStatPlaque]);

  useEffect(() => subscribeV2Quality((q) => ctrlRef.current?.applyQuality(q)), []);

  // Mount PixiJS v8 ritual stage whenever candidate, shiny mode, or replay key changes
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    setPhase('loading');
    setErrorMsg(null);

    const fromPath = getSpriteAssetPath(candidate.fromSpeciesId, false);
    const toPath = getSpriteAssetPath(candidate.toSpeciesId, false);

    const boot = async () => {
      const ctrl = await mountMegaEvoStage({
        hostEl: host,
        fromSpritePath: fromPath,
        toSpritePath: toPath,
        accentColor: candidate.accentColor,
        shiny5P: fullFriendship,
        onPhaseChange: (nextPhase) => {
          if (!cancelled) setPhase(nextPhase);
        },
        onReady: (backend) => {
          if (!cancelled) onStageReady?.({ backend });
        },
        onError: (reason) => {
          if (!cancelled) setErrorMsg(reason);
        },
      });
      if (cancelled) {
        ctrl.destroy();
        return;
      }
      ctrlRef.current = ctrl;
      ctrl.applyQuality(getV2QualityState());
    };

    void boot();

    return () => {
      cancelled = true;
      ctrlRef.current?.destroy();
      ctrlRef.current = null;
    };
  }, [candidate, fullFriendship, runSeq, onStageReady]);

  const toPrimaryEl = evoResult.toSp.types[0] ?? candidate.element;
  const toOrbPath = `./assets/v2/battle/el_orb_${resolveOrbFamily(toPrimaryEl)}.png`;

  return (
    <div
      ref={rootRef}
      className="v2-pb-mega-root"
      data-v2-screen="mega_evo"
      data-v2-mega-phase={phase}
      aria-label="超进化觉醒仪式"
    >
      {/* Full-Screen 1280×720 PixiJS v8 Ritual Canvas */}
      <div ref={pixiHostRef} className="v2-pb-mega-pixi" />

      {/* Top Ritual Headline Banner */}
      <div className="v2-pb-mega-topbar">
        <div className="v2-pb-mega-heading">
          <img
            src={assetUrl(
              fullFriendship
                ? './assets/v2/battle/hud_star_rainbow.png'
                : './assets/v2/battle/hud_star_gold.png',
            )}
            alt=""
            className="v2-pb-mega-heading-star"
          />
          <div className="v2-pb-mega-heading-copy">
            <span className="v2-pb-mega-kicker">
              {!isRevealed
                ? 'MEGA EVOLUTION · 羁绊共鸣'
                : fullFriendship
                  ? '满亲密共鸣 · 五品异色超进化觉醒！'
                  : '超进化觉醒完成！'}
            </span>
            <h1 className="v2-pb-mega-title">
              {!isRevealed ? candidate.title : `${evoResult.toSp.name} · 降临`}
            </h1>
          </div>
        </div>

        {/* Escape Hatch: Skip Ritual or Return */}
        {!showStatPlaque ? (
          <button
            type="button"
            className="v2-pb-mega-skip-btn"
            data-v2-mega-skip="1"
            onClick={handleSkip}
          >
            <img
              src={assetUrl('./assets/v2/battle/skill_plate_earth.png')}
              alt=""
              className="v2-pb-plate-btn-bg"
            />
            <img
              src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
              alt=""
              className="v2-pb-plate-btn-icon v2-pb-plate-btn-icon--sm"
            />
            <span className="v2-pb-plate-btn-label">跳过演出</span>
          </button>
        ) : (
          <button
            type="button"
            className="v2-pb-mega-skip-btn"
            data-v2-mega-exit="1"
            onClick={() => {
              audio.playSfx('uiClose');
              onExit();
            }}
          >
            <img
              src={assetUrl('./assets/v2/battle/skill_plate_water.png')}
              alt=""
              className="v2-pb-plate-btn-bg"
            />
            <img
              src={assetUrl('./assets/v2/battle/el_orb_water.png')}
              alt=""
              className="v2-pb-plate-btn-icon v2-pb-plate-btn-icon--sm"
            />
            <span className="v2-pb-plate-btn-label">返回 (ESC)</span>
          </button>
        )}
      </div>

      {/* Left Bottom Hero Name Callout (after reveal, tucked cleanly below pedestal) */}
      {showStatPlaque && (
        <div className="v2-pb-mega-hero-badge">
          <img src={assetUrl(toOrbPath)} alt={toPrimaryEl} className="v2-pb-el-orb" />
          <span className="v2-pb-mega-hero-name">{evoResult.toSp.name}</span>
          <span className="v2-pb-mega-hero-lv">Lv.{candidate.level}</span>
          {evoResult.res.promotedToShiny5P && (
            <span className="v2-pb-mega-shiny-tag">五品异色晋升</span>
          )}
        </div>
      )}

      {/* Right-Side Clean Stat Leap Plaque (slides in smoothly after Mega Reveal) */}
      {showStatPlaque && (
        <div className="v2-pb-mega-plaque" data-v2-mega-plaque="1">
          <img
            src={assetUrl('./assets/v2/postbattle/settle_frame_panel.png')}
            alt=""
            className="v2-pb-frame-bg"
            aria-hidden="true"
          />

          <div className="v2-pb-mega-plaque-inner">
            <div className="v2-pb-mega-plaque-head">
              <div className="v2-pb-mega-plaque-title">形态飞跃 · 全能力觉醒</div>
              <div className="v2-pb-mega-cp-jump">
                <span>战斗力</span>
                <strong>{evoResult.cpBefore}</strong>
                <span>→</span>
                <strong className="v2-pb-mega-cp-after">{evoResult.cpAfter}</strong>
                <em className="v2-pb-mega-cp-delta">
                  +{Math.max(0, evoResult.cpAfter - evoResult.cpBefore)}
                </em>
              </div>
            </div>

            <div className="v2-pb-mega-ribbons">
              {VICTORY_STAT_ROWS.map((row) => {
                const before = evoResult.res.before[row.key];
                const after = evoResult.res.after[row.key];
                const delta = after - before;
                return (
                  <div key={row.key} className="v2-pb-ribbon-row v2-pb-ribbon-row--compact">
                    <img
                      src={assetUrl('./assets/v2/postbattle/settle_stat_ribbon.png')}
                      alt=""
                      className="v2-pb-ribbon-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-pb-ribbon-label">{row.label}</span>
                    <div className="v2-pb-ribbon-values">
                      <span className="v2-pb-mega-stat-before">{before} →</span>
                      <span className="v2-pb-ribbon-num">{after}</span>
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

            {evoResult.newSkillDefs.length > 0 && (
              <div className="v2-pb-learned-strip">
                <span className="v2-pb-learned-kicker">超进化专属技能</span>
                {evoResult.newSkillDefs.slice(0, 2).map((sk) => (
                  <div key={sk.id} className="v2-pb-learned-chip">
                    <img
                      src={assetUrl(`./assets/v2/battle/el_orb_${resolveOrbFamily(sk.type)}.png`)}
                      alt={sk.type}
                      className="v2-pb-learned-orb"
                    />
                    <span className="v2-pb-learned-name">{sk.name}</span>
                    <span className="v2-pb-learned-meta">
                      {sk.power > 0 ? `威力 ${sk.power}` : sk.category}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom Slim Ritual Switcher & Replay Dock */}
      <div className="v2-pb-mega-dock">
        <div className="v2-pb-mega-candidates" role="group" aria-label="切换超进化三主宠">
          {V2_MEGA_CANDIDATES.map((cand) => {
            const active = cand.id === candidate.id;
            return (
              <button
                key={cand.id}
                type="button"
                data-v2-mega-cand={cand.id}
                className={`v2-pb-mega-cand-btn${active ? ' v2-pb-mega-cand-btn--active' : ''}`}
                onClick={() => {
                  audio.playSfx('click');
                  setCandidateId(cand.id);
                }}
              >
                <img
                  src={assetUrl(`./assets/v2/battle/el_orb_${resolveOrbFamily(cand.element)}.png`)}
                  alt={cand.element}
                  className="v2-pb-mega-cand-orb"
                />
                <span>{cand.title}</span>
              </button>
            );
          })}
        </div>

        <div className="v2-pb-mega-dock-right">
          <button
            type="button"
            data-v2-mega-shiny-toggle="1"
            className={`v2-pb-mega-cand-btn${fullFriendship ? ' v2-pb-mega-cand-btn--active' : ''}`}
            onClick={() => {
              audio.playSfx('click');
              setFullFriendship((v) => !v);
            }}
          >
            <img
              src={assetUrl(
                fullFriendship
                  ? './assets/v2/battle/hud_star_rainbow.png'
                  : './assets/v2/battle/hud_star_gold.png',
              )}
              alt=""
              className="v2-pb-mega-cand-orb"
            />
            <span>满亲密五品异色：{fullFriendship ? '开' : '关'}</span>
          </button>

          <button
            type="button"
            className="v2-pb-plate-btn v2-pb-plate-btn--sm"
            data-v2-mega-replay="1"
            onClick={handleReplay}
          >
            <img
              src={assetUrl('./assets/v2/battle/skill_plate_gold.png')}
              alt=""
              className="v2-pb-plate-btn-bg"
            />
            <img
              src={assetUrl('./assets/v2/battle/hud_star_rainbow.png')}
              alt=""
              className="v2-pb-plate-btn-icon v2-pb-plate-btn-icon--sm"
            />
            <span className="v2-pb-plate-btn-label">重播仪式</span>
          </button>
        </div>
      </div>

      {/* Graceful Degradation Overlay */}
      {errorMsg && (
        <div className="v2-pb-overlay" role="alertdialog" aria-modal="true">
          <div className="v2-pb-frame-wrap v2-pb-frame-wrap--error">
            <img
              src={assetUrl('./assets/v2/battle/tooltip_plaque.png')}
              alt=""
              className="v2-pb-frame-bg"
            />
            <div className="v2-pb-error-body">
              <h3>超进化舞台载入异常</h3>
              <p>{errorMsg}</p>
              <div className="v2-pb-actions-bar">
                <button
                  type="button"
                  className="v2-pb-plate-btn"
                  onClick={() => setRunSeq((n) => n + 1)}
                >
                  <img
                    src={assetUrl('./assets/v2/battle/skill_plate_gold.png')}
                    alt=""
                    className="v2-pb-plate-btn-bg"
                  />
                  <span className="v2-pb-plate-btn-label">重试载入</span>
                </button>
                <button type="button" className="v2-pb-plate-btn" onClick={onExit}>
                  <img
                    src={assetUrl('./assets/v2/battle/skill_plate_earth.png')}
                    alt=""
                    className="v2-pb-plate-btn-bg"
                  />
                  <span className="v2-pb-plate-btn-label">返回</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
