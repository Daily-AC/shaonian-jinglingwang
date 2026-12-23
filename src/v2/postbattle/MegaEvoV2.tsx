/**
 * Clean-Room V2 1.4 Mega Evolution Cinema Screen (`mega_evo`).
 *
 * Pairs the full-screen 1280×720 PixiJS v8 + GSAP awakening ritual (`megaEvoPixi.ts`)
 * with real authoritative `evolveSprite()` engine stats (`before -> after`, newly unlocked
 * signature Mega skills, and full-friendship `friendship >= 5` 5-grade Shiny promotion!),
 * plus `Space`/`ESC`/button skip hatch, 3-starter switcher, and replay controls.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CostumeBonus, Stats } from '../../data/types.ts';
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
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
  SculptedRibbon,
} from './OpticalSprite.tsx';
import {
  V2_MEGA_CANDIDATES,
  VICTORY_STAT_ROWS,
  type V2MegaCandidate,
} from './postBattleTypes.ts';
import { SkillSwapOverlayV2 } from './SkillSwapOverlayV2.tsx';
import './PostBattleV2.css';

export interface MegaEvoV2LiveData {
  fromSpeciesId: string;
  toSpeciesId: string;
  spriteName: string;
  isShiny: boolean;
  level?: number;
  statDelta: Stats;
}

export interface MegaEvoV2Props {
  initialCandidateId?: string;
  liveData?: MegaEvoV2LiveData;
  costumeBonus?: CostumeBonus;
  onExit: () => void;
  onStageReady?: (info: { backend: string }) => void;
  onFallbackClassic?: (reason: string) => void;
}

export const MegaEvoV2: React.FC<MegaEvoV2Props> = ({
  initialCandidateId,
  liveData,
  costumeBonus,
  onExit,
  onStageReady,
  onFallbackClassic,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const ctrlRef = useRef<MegaEvoStageController | null>(null);
  const onStageReadyRef = useRef(onStageReady);
  onStageReadyRef.current = onStageReady;
  const onFallbackClassicRef = useRef(onFallbackClassic);
  onFallbackClassicRef.current = onFallbackClassic;

  const [candidateId, setCandidateId] = useState<string>(
    () => initialCandidateId ?? V2_MEGA_CANDIDATES[0]!.id,
  );
  const [fullFriendship, setFullFriendship] = useState<boolean>(true);
  const [phase, setPhase] = useState<MegaRitualPhase>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [runSeq, setRunSeq] = useState<number>(0);
  const [skillHoverOpen, setSkillHoverOpen] = useState<boolean>(false);
  const [skillSwapOpen, setSkillSwapOpen] = useState<boolean>(false);

  const hasLiveData = Boolean(liveData);
  const liveFromSpeciesId = liveData?.fromSpeciesId;
  const liveToSpeciesId = liveData?.toSpeciesId;
  const liveSpriteName = liveData?.spriteName;
  const liveIsShiny = Boolean(liveData?.isShiny);
  const liveLevel = liveData?.level;

  const candidate: V2MegaCandidate = useMemo(() => {
    if (hasLiveData && liveFromSpeciesId && liveToSpeciesId) {
      const fromSp = getSpecies(liveFromSpeciesId);
      const toSp = getSpecies(liveToSpeciesId);
      const matched = V2_MEGA_CANDIDATES.find(
        (c) => c.fromSpeciesId === liveFromSpeciesId || c.toSpeciesId === liveToSpeciesId,
      );
      const leftLabel =
        liveSpriteName && liveSpriteName !== toSp.name && liveSpriteName !== fromSp.name
          ? `${liveSpriteName}（${fromSp.name}）`
          : fromSp.name;
      return {
        id: matched?.id ?? `live_${liveToSpeciesId}`,
        title: `${leftLabel} → ${toSp.name}`,
        subtitle: matched?.subtitle ?? '羁绊共鸣 · 超进化觉醒',
        fromSpeciesId: liveFromSpeciesId,
        toSpeciesId: liveToSpeciesId,
        level: liveLevel ?? matched?.level ?? 50,
        element: toSp.types[0] ?? fromSp.types[0] ?? '火',
        accentColor: matched?.accentColor ?? 0xf97316,
        accentHex: matched?.accentHex ?? '#f97316',
      };
    }
    return V2_MEGA_CANDIDATES.find((c) => c.id === candidateId) ?? V2_MEGA_CANDIDATES[0]!;
  }, [candidateId, hasLiveData, liveFromSpeciesId, liveToSpeciesId, liveSpriteName, liveLevel]);

  const effectiveShiny5P = hasLiveData ? liveIsShiny : fullFriendship;
  const bonusHpPct = costumeBonus?.hpPct;
  const bonusAtkPct = costumeBonus?.atkPct;
  const bonusDefPct = costumeBonus?.defPct;
  const bonusSpatkPct = costumeBonus?.spatkPct;
  const bonusSpdefPct = costumeBonus?.spdefPct;
  const bonusSpdPct = costumeBonus?.spdPct;
  const resolvedCostumeBonus = useMemo<CostumeBonus | undefined>(() => {
    if (
      bonusHpPct === undefined &&
      bonusAtkPct === undefined &&
      bonusDefPct === undefined &&
      bonusSpatkPct === undefined &&
      bonusSpdefPct === undefined &&
      bonusSpdPct === undefined
    ) {
      return undefined;
    }
    return {
      hpPct: bonusHpPct,
      atkPct: bonusAtkPct,
      defPct: bonusDefPct,
      spatkPct: bonusSpatkPct,
      spdefPct: bonusSpdefPct,
      spdPct: bonusSpdPct,
    };
  }, [bonusHpPct, bonusAtkPct, bonusDefPct, bonusSpatkPct, bonusSpdefPct, bonusSpdPct]);

  // Execute real authoritative `evolveSprite()` on a fresh pre-evolution instance to obtain exact stat deltas & skills
  const evoResult = useMemo(() => {
    const inst = createSpriteInstance(candidate.fromSpeciesId, candidate.level, {
      gender: 'M',
      isStarter: true,
      crownTarget: 4,
      nature: '固执',
    });
    inst.friendship = effectiveShiny5P ? 5 : 2;
    const cpBefore = calcPetCp(inst, resolvedCostumeBonus);
    const res = evolveSprite(inst, candidate.toSpeciesId, resolvedCostumeBonus);
    const cpAfter = calcPetCp(inst, resolvedCostumeBonus);
    return {
      res,
      cpBefore,
      cpAfter,
      evolvedPet: inst,
      fromSp: getSpecies(candidate.fromSpeciesId),
      toSp: getSpecies(candidate.toSpeciesId),
      newSkillDefs: res.newSkills.map((id) => getSkill(id)),
    };
  }, [candidate, effectiveShiny5P, resolvedCostumeBonus]);

  const [equippedSkillIds, setEquippedSkillIds] = useState<string[]>(() => [
    ...evoResult.evolvedPet.skillIds,
  ]);

  useEffect(() => {
    setEquippedSkillIds([...evoResult.evolvedPet.skillIds]);
    setSkillSwapOpen(false);
    setSkillHoverOpen(false);
  }, [evoResult]);

  const isRevealed = phase === 'revealed' || phase === 'complete';
  const showStatPlaque = phase === 'complete';

  const handleSkip = useCallback(() => {
    audio.playSfx('click');
    ctrlRef.current?.skipToReveal();
  }, []);

  const handleReplay = useCallback(() => {
    audio.playSfx('click');
    setSkillSwapOpen(false);
    setPhase('charging');
    ctrlRef.current?.replay();
  }, []);

  useV2FocusTrap(rootRef, !skillSwapOpen);
  // ESC: if still animating ritual, skip cleanly to reveal; once revealed, exit screen
  useV2EscapeHatch(
    'v2-pb-mega-esc',
    !skillSwapOpen,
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

  // Mount PixiJS v8 ritual stage ONLY when primitive ritual inputs or replay key change
  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return undefined;

    let cancelled = false;
    setPhase('loading');
    setErrorMsg(null);

    const fromPath = getSpriteAssetPath(candidate.fromSpeciesId, liveIsShiny);
    const toPath = getSpriteAssetPath(candidate.toSpeciesId, liveIsShiny);

    const boot = async () => {
      const ctrl = await mountMegaEvoStage({
        hostEl: host,
        fromSpritePath: fromPath,
        toSpritePath: toPath,
        accentColor: candidate.accentColor,
        shiny5P: effectiveShiny5P,
        onPhaseChange: (nextPhase) => {
          if (!cancelled) setPhase(nextPhase);
        },
        onReady: (backend) => {
          if (!cancelled) onStageReadyRef.current?.({ backend });
        },
        onError: (reason) => {
          if (cancelled) return;
          if (onFallbackClassicRef.current) {
            onFallbackClassicRef.current(reason);
            return;
          }
          setErrorMsg(reason);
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
  }, [
    candidate.fromSpeciesId,
    candidate.toSpeciesId,
    candidate.accentColor,
    effectiveShiny5P,
    liveIsShiny,
    runSeq,
  ]);

  const toPrimaryEl = evoResult.toSp.types[0] ?? candidate.element;
  const showQaDock = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('qa') === '1';
  }, []);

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
              effectiveShiny5P
                ? './assets/v2/battle/hud_star_rainbow.png'
                : './assets/v2/battle/hud_star_gold.png',
            )}
            alt=""
            className="v2-pb-mega-heading-star"
          />
          <div className="v2-pb-mega-heading-copy">
            <span className="v2-pb-mega-kicker">
              {!isRevealed
                ? '超进化觉醒 · 羁绊共鸣'
                : effectiveShiny5P
                  ? '满亲密共鸣 · 五品异色超进化觉醒！'
                  : '超进化觉醒完成！'}
            </span>
            <h1 className="v2-pb-mega-title">
              {!isRevealed ? candidate.title : `${evoResult.toSp.name} · 降临`}
            </h1>
          </div>
        </div>

        {/* Quiet Top-Right Ticket: Skip or Return */}
        {!showStatPlaque ? (
          <ActionPlateButton
            tone="bronze"
            size="sm"
            label="跳过"
            className="v2-pb-mega-top-action"
            dataAttrs={{ 'data-v2-mega-skip': '1' }}
            onClick={handleSkip}
          />
        ) : (
          <ActionPlateButton
            tone="bronze"
            size="sm"
            label="返回"
            className="v2-pb-mega-top-action"
            dataAttrs={{ 'data-v2-mega-exit': '1' }}
            onClick={() => {
              audio.playSfx('uiClose');
              onExit();
            }}
          />
        )}
      </div>

      {/* Left Bottom Hero Name Callout (after reveal, tucked cleanly below pedestal) */}
      {showStatPlaque && (
        <div className="v2-pb-mega-hero-badge">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_quest_pill.png')}
            alt=""
            className="v2-pb-mega-hero-badge-bg"
            aria-hidden="true"
          />
          <div className="v2-pb-mega-hero-badge-inner">
            <ElementOrbBadge element={toPrimaryEl} size={32} />
            <span className="v2-pb-mega-hero-name">{evoResult.toSp.name}</span>
            {(!liveData || typeof liveData.level === 'number') && (
              <span className="v2-pb-mega-hero-lv">Lv.{liveData?.level ?? candidate.level}</span>
            )}
            {(liveData ? liveData.isShiny : evoResult.res.promotedToShiny5P) && (
              <span className="v2-pb-mega-shiny-tag">五品异色晋升</span>
            )}
          </div>
        </div>
      )}

      {/* Right-Side Sunny 3-Band Vertical Stat Leap Plaque (slides in cleanly after Mega Reveal) */}
      {showStatPlaque && !skillSwapOpen && (
        <div className="v2-pb-mega-plaque" data-v2-mega-plaque="1">
          <div className="v2-pb-mega-plaque-bands" aria-hidden="true">
            <img
              src={assetUrl('./assets/v2/overworld/sunny_drawer_top.png')}
              alt=""
              className="v2-pb-mega-band-top"
            />
            <img
              src={assetUrl('./assets/v2/overworld/sunny_drawer_mid.png')}
              alt=""
              className="v2-pb-mega-band-mid"
            />
            <img
              src={assetUrl('./assets/v2/overworld/sunny_drawer_bot.png')}
              alt=""
              className="v2-pb-mega-band-bot"
            />
          </div>

          <div className="v2-pb-mega-tab-title">全能力觉醒</div>

          <div className="v2-pb-mega-plaque-inner">
            <div className="v2-pb-mega-plaque-head">
              {liveData ? (
                <div className="v2-pb-mega-cp-jump">
                  <span>六维总提升</span>
                  <em className="v2-pb-mega-cp-delta">
                    +
                    {Math.max(
                      0,
                      liveData.statDelta.hp +
                        liveData.statDelta.atk +
                        liveData.statDelta.def +
                        liveData.statDelta.spatk +
                        liveData.statDelta.spdef +
                        liveData.statDelta.spd,
                    )}
                  </em>
                </div>
              ) : (
                <div className="v2-pb-mega-cp-jump">
                  <span>综合战力</span>
                  <strong>{evoResult.cpBefore}</strong>
                  <span>→</span>
                  <strong className="v2-pb-mega-cp-after">{evoResult.cpAfter}</strong>
                  <em className="v2-pb-mega-cp-delta">
                    +{Math.max(0, evoResult.cpAfter - evoResult.cpBefore)}
                  </em>
                </div>
              )}
            </div>

            <div className="v2-pb-mega-ribbons">
              {VICTORY_STAT_ROWS.map((row) => {
                const before = evoResult.res.before[row.key];
                const delta = liveData
                  ? liveData.statDelta[row.key]
                  : evoResult.res.after[row.key] - before;
                const after = liveData ? before + delta : evoResult.res.after[row.key];
                return (
                  <SculptedRibbon key={row.key} label={row.label} variant="stat">
                    {!liveData && <span className="v2-pb-mega-stat-before">{before} →</span>}
                    {!liveData && <span className="v2-pb-ribbon-num">{after}</span>}
                    {delta !== 0 && (
                      <span className="v2-pb-ribbon-delta">
                        <img
                          src={assetUrl('./assets/v2/battle/stat_up.png')}
                          alt=""
                          className="v2-pb-delta-arrow"
                        />
                        {delta > 0 ? `+${delta}` : delta}
                      </span>
                    )}
                  </SculptedRibbon>
                );
              })}
            </div>

            {evoResult.newSkillDefs.length > 0 && (() => {
              const sk = evoResult.newSkillDefs[0]!;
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
                    className={`v2-pb-skill-banner v2-pb-skill-banner--mega${liveData ? '' : ' v2-pb-skill-banner--interactive'}`}
                    style={getSunnyTile9SliceStyle(22, 12)}
                    data-v2-mega-skill={sk.id}
                    disabled={Boolean(liveData)}
                    onClick={() => {
                      if (liveData) return;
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
                      <span className="v2-pb-skill-crest-label">专属技</span>
                    </span>
                    <div className="v2-pb-skill-banner-body">
                      <div className="v2-pb-skill-banner-main">
                        <ElementOrbBadge element={sk.type} size={28} />
                        <span className="v2-pb-skill-banner-name">{sk.name}</span>
                      </div>
                      <span
                        className={`v2-pb-skill-banner-cta${liveData || isEquipped ? ' v2-pb-skill-banner-cta--done' : ''}`}
                      >
                        {liveData ? '已觉醒 · 背包配招' : isEquipped ? '已装备' : '立即装备 ›'}
                      </span>
                    </div>
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* QA-Only Ritual Switcher & Replay Dock (hidden from player view unless ?qa=1) */}
      {showQaDock && (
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
                  <ElementOrbBadge element={cand.element} size={28} />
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

            <ActionPlateButton
              tone="gold"
              size="sm"
              label="重播仪式"
              iconPath="./assets/v2/battle/hud_star_rainbow.png"
              dataAttrs={{ 'data-v2-mega-replay': '1' }}
              onClick={handleReplay}
            />
          </div>
        </div>
      )}

      {/* In-Place Mega Signature Skill Swap Overlay */}
      {skillSwapOpen && evoResult.res.newSkills.length > 0 && (
        <SkillSwapOverlayV2
          petName={evoResult.toSp.name}
          newSkillIds={evoResult.res.newSkills}
          equippedSkillIds={equippedSkillIds}
          onChangeEquipped={setEquippedSkillIds}
          onClose={() => setSkillSwapOpen(false)}
        />
      )}

      {/* Graceful Degradation Overlay */}
      {errorMsg && (
        <div className="v2-pb-overlay" role="alertdialog" aria-modal="true">
          <div className="v2-pb-frame-wrap v2-pb-frame-wrap--error">
            <img
              src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
              alt=""
              className="v2-pb-frame-bg"
            />
            <div className="v2-pb-error-body">
              <h3>超进化舞台载入异常</h3>
              <p>{errorMsg}</p>
              <div className="v2-pb-actions-bar">
                <ActionPlateButton
                  tone="gold"
                  label="重试载入"
                  onClick={() => setRunSeq((n) => n + 1)}
                />
                <ActionPlateButton tone="bronze" label="返回" onClick={onExit} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
