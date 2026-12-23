/**
 * Clean-Room V2 1.4 Effort Value (EV) Allocator Console (`ev_allocator`).
 *
 * Authentic HD recreation of 2014 《少年精灵王》 `victory_10_ev_assign` console:
 * - Top floating amber-gold shield pool badge (`settle_ev_shield.png`)
 * - Left optical-aligned party pet switcher (`<` / `>`) with live `calcStats` & `calcPetCp` (`1 EV = +1 CP`)
 * - Right 2×3 sculpted gold stat ribbons (`settle_stat_ribbon.png`) paired with riveted `+` coins (`settle_plus_coin.png`)
 * - Authoritative `applyEv` engine math (`MAX_EV_SINGLE = 255`, `MAX_EV_TOTAL = 510`) + Undo & Confirm
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSpecies, getSpriteAssetPath, getSpriteShinyFilter } from '../../data/sprites.ts';
import type { CostumeBonus, SpriteInstance, StatKey } from '../../data/types.ts';
import {
  actionPetEvAllocate,
  type AuthoritativeActionBridge,
} from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import {
  applyEv,
  calcPetCp,
  calcStats,
  getDisplaySpeciesId,
  getTotalEvs,
  isSpriteShiny,
} from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { CrownStripV2 } from './CrownStripV2.tsx';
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
  EV_STAT_ROWS,
  MAX_EV_SINGLE,
  MAX_EV_TOTAL,
} from './postBattleTypes.ts';
import './PostBattleV2.css';

export interface EvAllocatorV2Props {
  party: SpriteInstance[];
  initialEvPool: number;
  initialPetIndex?: number;
  costumeBonus?: CostumeBonus;
  standalone?: boolean;
  authoritativeAction?: AuthoritativeActionBridge;
  onToast?: (msg: string) => void;
  onClose: () => void;
  onCommit?: (updatedParty: SpriteInstance[], remainingPool: number) => void;
}

type StepChoice = 1 | 5 | 25 | 'max';

const STEP_OPTIONS: ReadonlyArray<{ id: StepChoice; label: string }> = [
  { id: 1, label: '+1' },
  { id: 5, label: '+5' },
  { id: 25, label: '+25' },
  { id: 'max', label: '填满' },
];

export const EvAllocatorV2: React.FC<EvAllocatorV2Props> = ({
  party,
  initialEvPool,
  initialPetIndex = 0,
  costumeBonus,
  standalone = false,
  authoritativeAction,
  onToast,
  onClose,
  onCommit,
}) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const shieldRef = useRef<HTMLDivElement | null>(null);
  const commitBusyRef = useRef(false);
  const [committing, setCommitting] = useState(false);

  const [baselineParty, setBaselineParty] = useState<SpriteInstance[]>(() =>
    party.map(cloneSpriteInstance),
  );
  const [draftParty, setDraftParty] = useState<SpriteInstance[]>(() =>
    party.map(cloneSpriteInstance),
  );
  const [baselinePool, setBaselinePool] = useState<number>(initialEvPool);
  const [evPool, setEvPool] = useState<number>(initialEvPool);
  const [selectedIdx, setSelectedIdx] = useState<number>(() =>
    Math.max(0, Math.min(party.length - 1, initialPetIndex)),
  );
  const [stepChoice, setStepChoice] = useState<StepChoice>(5);
  const [lastBoostKey, setLastBoostKey] = useState<StatKey | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useV2FocusTrap(modalRef, true);
  useV2EscapeHatch('v2-pb-ev-esc', true, onClose, 50);

  // Sync if caller supplies a fresh party snapshot
  useEffect(() => {
    setBaselineParty(party.map(cloneSpriteInstance));
    setDraftParty(party.map(cloneSpriteInstance));
    setBaselinePool(initialEvPool);
    setEvPool(initialEvPool);
    setSelectedIdx((idx) => Math.max(0, Math.min(Math.max(0, party.length - 1), idx)));
  }, [party, initialEvPool]);

  useEffect(() => {
    audio.playSfx('uiOpen');
    const quality = getV2QualityState();
    const cardEl = cardRef.current;
    if (quality.reducedMotionActive || !cardEl) return undefined;

    const tl = createV2Timeline();
    tl.fromTo(
      cardEl,
      { opacity: 0, y: 18 },
      { opacity: 1, y: 0, duration: 0.34, ease: 'power3.out', clearProps: 'transform' },
      0,
    );
    return () => {
      tl.kill();
    };
  }, []);

  // Keyboard left/right party switching
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (draftParty.length <= 1) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        audio.playSfx('click');
        setSelectedIdx((i) => (i - 1 + draftParty.length) % draftParty.length);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        audio.playSfx('click');
        setSelectedIdx((i) => (i + 1) % draftParty.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftParty.length]);

  const activePet = draftParty[selectedIdx] ?? draftParty[0];
  const basePet = baselineParty[selectedIdx] ?? baselineParty[0];

  const statsNow = useMemo(
    () => (activePet ? calcStats(activePet, costumeBonus) : null),
    [activePet, costumeBonus],
  );
  const statsBase = useMemo(
    () => (basePet ? calcStats(basePet, costumeBonus) : null),
    [basePet, costumeBonus],
  );
  const cpNow = useMemo(
    () => (activePet ? calcPetCp(activePet, costumeBonus) : 0),
    [activePet, costumeBonus],
  );
  const cpBase = useMemo(
    () => (basePet ? calcPetCp(basePet, costumeBonus) : 0),
    [basePet, costumeBonus],
  );
  const totalEvNow = activePet ? getTotalEvs(activePet.evs) : 0;
  const totalSpent = Math.max(0, baselinePool - evPool);

  const pulseShield = useCallback(() => {
    const el = shieldRef.current;
    if (!el || getV2QualityState().reducedMotionActive) return;
    const tl = createV2Timeline();
    tl.fromTo(el, { scale: 1.09 }, { scale: 1, duration: 0.24, ease: 'back.out(2)' });
  }, []);

  const draftRef = useRef({ party: draftParty, pool: evPool });
  draftRef.current = { party: draftParty, pool: evPool };

  const handleAllocate = useCallback(
    (statKey: StatKey) => {
      const { party: curParty, pool: curPool } = draftRef.current;
      const pet = curParty[selectedIdx] ?? curParty[0];
      if (!pet || curPool <= 0) return;
      const roomStat = Math.max(0, MAX_EV_SINGLE - Math.trunc(pet.evs[statKey]));
      const roomTotal = Math.max(0, MAX_EV_TOTAL - getTotalEvs(pet.evs));
      const want =
        stepChoice === 'max'
          ? Math.min(curPool, roomStat, roomTotal)
          : Math.min(curPool, stepChoice);
      if (want <= 0) return;

      const cloned = cloneSpriteInstance(pet);
      const actuallyAdded = applyEv(cloned, statKey, want, costumeBonus);
      if (actuallyAdded <= 0) return;

      const nextParty = curParty.map((p, i) => (i === selectedIdx ? cloned : p));
      const nextPool = Math.max(0, curPool - actuallyAdded);
      draftRef.current = { party: nextParty, pool: nextPool };

      audio.playSfx(actuallyAdded >= 5 ? 'buff' : 'coin');
      setDraftParty(nextParty);
      setEvPool(nextPool);
      setLastBoostKey(statKey);
      setStatusNotice(null);
      pulseShield();
    },
    [costumeBonus, pulseShield, selectedIdx, stepChoice],
  );

  const handleUndo = useCallback(() => {
    if (totalSpent <= 0) return;
    audio.playSfx('click');
    const resetParty = baselineParty.map(cloneSpriteInstance);
    draftRef.current = { party: resetParty, pool: baselinePool };
    setDraftParty(resetParty);
    setEvPool(baselinePool);
    setLastBoostKey(null);
    setStatusNotice('已撤回本次未保存的努力值分配。');
  }, [baselineParty, baselinePool, totalSpent]);

  const handleConfirm = useCallback(async () => {
    if (commitBusyRef.current) return;
    if (authoritativeAction?.enabled) {
      const ops: Array<{ spriteUid: string; stat: StatKey; amount: number }> = [];
      for (let i = 0; i < draftParty.length; i += 1) {
        const draft = draftParty[i];
        const base = baselineParty[i];
        if (!draft || !base || draft.uid !== base.uid) continue;
        for (const row of EV_STAT_ROWS) {
          const delta = Math.trunc(draft.evs[row.key]) - Math.trunc(base.evs[row.key]);
          if (delta > 0) {
            ops.push({ spriteUid: draft.uid, stat: row.key, amount: delta });
          }
        }
      }
      if (ops.length === 0) {
        setStatusNotice('暂未新增努力值分配。');
        return;
      }
      commitBusyRef.current = true;
      setCommitting(true);
      try {
        let allocatedTotal = 0;
        for (const op of ops) {
          const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
            actionPetEvAllocate({
              slotIndex,
              expectedVersion,
              spriteUid: op.spriteUid,
              stat: op.stat,
              amount: op.amount,
            }),
          );
          if (!res) {
            setStatusNotice('部分努力值未写入，请检查网络后重试。');
            return;
          }
          allocatedTotal += res.result.allocated;
        }
        audio.playSfx('badge');
        setLastBoostKey(null);
        const msg = `已写入 ${allocatedTotal} 点努力值到精灵档案！`;
        setStatusNotice(msg);
        onToast?.(msg);
      } finally {
        commitBusyRef.current = false;
        setCommitting(false);
      }
      return;
    }

    audio.playSfx('badge');
    const committed = draftParty.map(cloneSpriteInstance);
    setBaselineParty(committed);
    setBaselinePool(evPool);
    setLastBoostKey(null);
    setStatusNotice('努力值已写入精灵档案！');
    onCommit?.(committed, evPool);
  }, [authoritativeAction, baselineParty, draftParty, evPool, onCommit, onToast]);

  if (!activePet || !basePet || !statsNow || !statsBase) return null;

  const sp = getSpecies(activePet.speciesId);
  const activeDisplayId = getDisplaySpeciesId(activePet);
  const shiny = isSpriteShiny(activePet);
  const spritePath = getSpriteAssetPath(activeDisplayId, shiny);
  const primaryEl = sp.types[0] ?? '火';
  const cpDelta = cpNow - cpBase;

  return (
    <div
      ref={modalRef}
      className={`v2-pb-overlay${standalone ? ' v2-pb-overlay--standalone-ev' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="努力值分配仪"
      data-v2-screen="ev_allocator"
    >
      {standalone && (
        <img
          src={assetUrl('./assets/maps/bg_hotspring_wood.jpg')}
          alt=""
          className="v2-pb-standalone-bg"
          aria-hidden="true"
        />
      )}
      <div className="v2-pb-scrim" aria-hidden="true" />

      <div ref={cardRef} className="v2-pb-frame-wrap v2-pb-frame-wrap--ev">
        {/* Top Floating Sunny Sky-Blue EV Pool Ribbon */}
        <div ref={shieldRef} className="v2-pb-ev-pool-banner" data-v2-ev-pool={evPool}>
          <img
            src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
            alt=""
            className="v2-pb-ev-pool-bg"
            aria-hidden="true"
          />
          <div className="v2-pb-ev-pool-row">
            <img
              src={assetUrl('./assets/v2/postbattle/settle_ev_shield.png')}
              alt=""
              className="v2-pb-ev-shield-icon"
            />
            <div className="v2-pb-ev-pool-text">
              <span className="v2-pb-ev-pool-label">待分配努力值</span>
              <span className="v2-pb-ev-pool-num">{evPool}</span>
            </div>
            {totalSpent > 0 && (
              <span className="v2-pb-ev-spent-tag">本次已投入 {totalSpent}</span>
            )}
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
          aria-label="关闭努力值分配"
          onClick={() => {
            audio.playSfx('uiClose');
            onClose();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-pb-close-img"
          />
        </button>

        <div className="v2-pb-ev-grid">
          {/* LEFT COLUMN: Party Pet Switcher + Optical Showcase + Live Stat Preview */}
          <div className="v2-pb-ev-left">
            <div className="v2-pb-ev-stage-row">
              <button
                type="button"
                className="v2-pb-nav-arrow"
                aria-label="切换上一只精灵"
                disabled={draftParty.length <= 1}
                onClick={() => {
                  audio.playSfx('click');
                  setSelectedIdx((i) => (i - 1 + draftParty.length) % draftParty.length);
                }}
              >
                ‹
              </button>

              <div className="v2-pb-ev-stage-center">
                <div className="v2-pb-hero-aura" aria-hidden="true" />
                <OpticalSprite
                  canonicalPath={spritePath}
                  alt={sp.name}
                  targetHeight={152}
                  speciesId={activeDisplayId}
                  isShiny={shiny}
                />
              </div>

              <button
                type="button"
                className="v2-pb-nav-arrow"
                aria-label="切换下一只精灵"
                disabled={draftParty.length <= 1}
                onClick={() => {
                  audio.playSfx('click');
                  setSelectedIdx((i) => (i + 1) % draftParty.length);
                }}
              >
                ›
              </button>
            </div>

            {/* Pet Nameplate + CP Readout */}
            <div className="v2-pb-hero-meta">
              <ElementOrbBadge element={primaryEl} size={32} />
              <span className="v2-pb-hero-name">{sp.name}</span>
              <CrownStripV2
                quality={activePet.crownGrade ?? 3}
                isShiny={shiny}
                size={17}
                showEmpty={false}
              />
              <span className="v2-pb-hero-lv">Lv.{activePet.level}</span>
            </div>

            <div className="v2-pb-ev-cp-strip" data-v2-ev-cp={cpNow}>
              <span className="v2-pb-ev-cp-kicker">实时战斗力</span>
              <span className="v2-pb-ev-cp-val">{cpNow}</span>
              {cpDelta > 0 && <span className="v2-pb-ev-cp-delta">+{cpDelta}</span>}
            </div>

            {/* Painted 9-Slice Compact 2×3 Real-Time Base Stat Card (Zero Stretch!) */}
            <div className="v2-pb-live-stats-grid" style={getSunnyTile9SliceStyle(26, 12)}>
              {EV_STAT_ROWS.map((row) => {
                const val = statsNow[row.key];
                const diff = val - statsBase[row.key];
                return (
                  <div
                    key={row.key}
                    className={`v2-pb-live-stat-cell${diff > 0 ? ' v2-pb-live-stat-cell--boosted' : ''}`}
                  >
                    <span className="v2-pb-live-stat-name">{row.shortLabel}</span>
                    <span className="v2-pb-live-stat-val">
                      {val}
                      {diff > 0 && <em className="v2-pb-live-stat-diff">+{diff}</em>}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Painted Mini Portrait Party Switcher (replaces banned pagination dots!) */}
            {draftParty.length > 1 && (
              <div className="v2-pb-party-thumbs" role="tablist" aria-label="切换队伍精灵">
                {draftParty.map((p, idx) => {
                  const pSp = getSpecies(p.speciesId);
                  const pDisplayId = getDisplaySpeciesId(p);
                  const pShiny = isSpriteShiny(p);
                  const active = idx === selectedIdx;
                  return (
                    <button
                      key={p.uid}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={`选择 ${pSp.name}`}
                      className={`v2-pb-party-thumb${active ? ' v2-pb-party-thumb--active' : ''}`}
                      onClick={() => {
                        audio.playSfx('click');
                        setSelectedIdx(idx);
                      }}
                    >
                      <img
                        src={assetUrl(
                          active
                            ? './assets/v2/story/stamp_active_gold.png'
                            : './assets/v2/overworld/sunny_drawer_tile.png',
                        )}
                        alt=""
                        className="v2-pb-party-thumb-bg"
                        aria-hidden="true"
                      />
                      <img
                        src={assetUrl(getSpriteAssetPath(pDisplayId, pShiny))}
                        alt={pSp.name}
                        className="v2-pb-party-thumb-sprite"
                        style={{ filter: getSpriteShinyFilter(pDisplayId, pShiny) }}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: Step Selector + 2×3 Sunny 3-Slice EV Rows + Totals */}
          <div className="v2-pb-ev-right">
            <div className="v2-pb-ev-toolbar">
              <span className="v2-pb-ev-toolbar-title">潜能特训</span>
              <div className="v2-pb-step-group" role="group" aria-label="单次投入步长">
                <span className="v2-pb-step-kicker">单次：</span>
                {STEP_OPTIONS.map((opt) => {
                  const active = stepChoice === opt.id;
                  return (
                    <button
                      key={String(opt.id)}
                      type="button"
                      data-v2-ev-step={String(opt.id)}
                      className={`v2-pb-step-btn${active ? ' v2-pb-step-btn--active' : ''}`}
                      onClick={() => {
                        audio.playSfx('click');
                        setStepChoice(opt.id);
                      }}
                    >
                      <img
                        src={assetUrl(
                          active
                            ? './assets/v2/story/tab_active_gold.png'
                            : './assets/v2/story/tab_idle_sky.png',
                        )}
                        alt=""
                        className="v2-pb-step-bg"
                        aria-hidden="true"
                      />
                      <span className="v2-pb-step-label">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="v2-pb-ev-rows-grid">
              {EV_STAT_ROWS.map((row) => {
                const curVal = Math.trunc(activePet.evs[row.key]);
                const baseVal = Math.trunc(basePet.evs[row.key]);
                const added = curVal - baseVal;
                const pct = Math.min(100, (curVal / MAX_EV_SINGLE) * 100);
                const canAdd = evPool > 0 && curVal < MAX_EV_SINGLE && totalEvNow < MAX_EV_TOTAL;
                const isJustBoosted = lastBoostKey === row.key;

                return (
                  <div
                    key={row.key}
                    className={`v2-pb-ev-row-shell${isJustBoosted ? ' v2-pb-ev-row-shell--pulse' : ''}`}
                    data-v2-ev-row={row.key}
                  >
                    <SculptedRibbon
                      label={row.shortLabel}
                      variant="ev"
                      className="v2-pb-ev-r3"
                    >
                      <div className="v2-pb-ev-row-meter">
                        <div className="v2-pb-ev-row-nums">
                          <span className="v2-pb-ev-row-val">{curVal}</span>
                          <span className="v2-pb-ev-row-cap">/{MAX_EV_SINGLE}</span>
                          {added > 0 && <span className="v2-pb-ev-row-added">+{added}</span>}
                        </div>
                        <div className="v2-pb-ev-mini-track">
                          <div className="v2-pb-ev-mini-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </SculptedRibbon>

                    <button
                      type="button"
                      className="v2-pb-plus-btn"
                      data-v2-ev-add={row.key}
                      aria-label={`增加${row.label}`}
                      disabled={!canAdd}
                      onClick={() => handleAllocate(row.key)}
                    >
                      <img
                        src={assetUrl('./assets/v2/postbattle/sunny_plus_orb.png')}
                        alt=""
                        className="v2-pb-plus-coin-img"
                      />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Total Progress & Rule Hint */}
            <div className="v2-pb-ev-summary">
              <div className="v2-pb-ev-summary-head">
                <span className="v2-pb-ev-total-label">
                  累计努力值 <strong>{totalEvNow}</strong> / {MAX_EV_TOTAL}
                </span>
                <span className="v2-pb-ev-rule-hint">
                  单项上限 {MAX_EV_SINGLE} · 1 努力值 = +1 战力
                </span>
              </div>
              <div className="v2-pb-ev-total-track">
                <div
                  className="v2-pb-ev-total-fill"
                  style={{ width: `${Math.min(100, (totalEvNow / MAX_EV_TOTAL) * 100)}%` }}
                />
              </div>
              {statusNotice && <div className="v2-pb-ev-notice">{statusNotice}</div>}
            </div>
          </div>
        </div>

        {/* Bottom Sunny Action Buttons (Undo appears only when points are spent!) */}
        <div className="v2-pb-actions-bar">
          {totalSpent > 0 && (
            <ActionPlateButton
              tone="bronze"
              label="撤回本次"
              dataAttrs={{ 'data-v2-ev-action': 'undo' }}
              onClick={handleUndo}
            />
          )}
          <ActionPlateButton
            tone="gold"
            label={committing ? '写入中…' : '确认写入'}
            disabled={committing}
            iconPath="./assets/v2/postbattle/settle_ev_shield.png"
            dataAttrs={{ 'data-v2-ev-action': 'confirm' }}
            onClick={() => void handleConfirm()}
          />
          <ActionPlateButton
            tone="sapphire"
            label="完成返回"
            dataAttrs={{ 'data-v2-ev-action': 'close' }}
            onClick={() => {
              audio.playSfx('uiClose');
              onClose();
            }}
          />
        </div>
      </div>
    </div>
  );
};
