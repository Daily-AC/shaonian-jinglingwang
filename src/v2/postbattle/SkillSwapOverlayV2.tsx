/**
 * Clean-Room V2 1.4 In-Place New Skill Swap Overlay (`SkillSwapOverlayV2`).
 *
 * Triggered directly from the sculpted New Skill banner inside Battle Victory or Mega Evolution:
 * - Non-destructive skill pool (`learnedSkillIds`): old skills are NEVER lost; replacing simply returns
 *   the old move to the pet's backpack pool.
 * - Compares the newly unlocked skill side-by-side against the pet's 4 active combat slots rendered on
 *   authentic hand-painted `skill_plate_*.png` battle cards with big `ElementOrbBadge` & large typography.
 * - Supports multi-skill unlocks, one-click slot replacement, one-click Undo, and ESC escape hatch.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { getSkill } from '../../data/skills.ts';
import type { SkillDef } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import { ActionPlateButton, ElementOrbBadge, getSunnyTile9SliceStyle } from './OpticalSprite.tsx';
import { resolveOrbFamily } from './postBattleTypes.ts';
import './PostBattleV2.css';

export interface SkillSwapOverlayV2Props {
  petName: string;
  newSkillIds: readonly string[];
  equippedSkillIds: readonly string[];
  onChangeEquipped: (nextSkillIds: string[]) => void;
  onClose: () => void;
}

export const SkillSwapOverlayV2: React.FC<SkillSwapOverlayV2Props> = ({
  petName,
  newSkillIds,
  equippedSkillIds,
  onChangeEquipped,
  onClose,
}) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [initialSnapshot] = useState<string[]>(() => [...equippedSkillIds]);
  const [activeNewIdx, setActiveNewIdx] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);

  useV2FocusTrap(modalRef, true);
  useV2EscapeHatch('v2-pb-skill-swap-esc', true, onClose, 64);

  const newSkillDefs: SkillDef[] = useMemo(
    () => newSkillIds.map((id) => getSkill(id)),
    [newSkillIds],
  );
  const targetSkill = newSkillDefs[activeNewIdx] ?? newSkillDefs[0];

  const isDirty = useMemo(
    () =>
      initialSnapshot.length !== equippedSkillIds.length ||
      initialSnapshot.some((id, idx) => equippedSkillIds[idx] !== id),
    [initialSnapshot, equippedSkillIds],
  );

  const handleReplaceSlot = useCallback(
    (slotIdx: number) => {
      if (!targetSkill) return;
      const oldId = equippedSkillIds[slotIdx];
      if (oldId === targetSkill.id) return;

      const next = [...equippedSkillIds];
      const existingIdx = next.indexOf(targetSkill.id);
      if (existingIdx >= 0 && oldId) {
        // Move already-equipped new skill to requested slot by swapping positions
        next[existingIdx] = oldId;
        next[slotIdx] = targetSkill.id;
        audio.playSfx('click');
        onChangeEquipped(next);
        setFeedback(`已将【${targetSkill.name}】调整至第 ${slotIdx + 1} 格`);
        return;
      }

      const oldName = oldId ? getSkill(oldId).name : '';
      next[slotIdx] = targetSkill.id;
      audio.playSfx('badge');
      onChangeEquipped(next);
      setFeedback(
        oldName
          ? `已换上【${targetSkill.name}】！（原【${oldName}】保留在技能池，随时可换回）`
          : `已装配【${targetSkill.name}】到第 ${slotIdx + 1} 格！`,
      );
    },
    [equippedSkillIds, onChangeEquipped, targetSkill],
  );

  const handleUndo = useCallback(() => {
    if (!isDirty) return;
    audio.playSfx('click');
    onChangeEquipped([...initialSnapshot]);
    setFeedback('已恢复本次打开前的 4 格招式配置');
  }, [initialSnapshot, isDirty, onChangeEquipped]);

  if (!targetSkill) return null;

  const targetEquippedSlot = equippedSkillIds.indexOf(targetSkill.id);
  const targetAlreadyEquipped = targetEquippedSlot >= 0;

  return (
    <div
      ref={modalRef}
      className="v2-pb-swap-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`为${petName}装配新技能`}
      data-v2-skill-swap="1"
    >
      <div className="v2-pb-frame-wrap v2-pb-frame-wrap--swap">
        {/* Top Sky-Blue Ribbon Header */}
        <div className="v2-pb-crest-header">
          <img
            src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
            alt=""
            className="v2-pb-crest-bg"
            aria-hidden="true"
          />
          <div className="v2-pb-crest-title-row">
            <h3 className="v2-pb-crest-title v2-pb-crest-title--swap">装配新招式</h3>
          </div>
        </div>

        <img
          src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
          alt=""
          className="v2-pb-frame-bg"
          aria-hidden="true"
        />

        <button
          type="button"
          className="v2-pb-close-x"
          aria-label="关闭换招面板"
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

        <div className="v2-pb-swap-inner">
          {/* Concise Single-Line Instruction (zero duplicate footer guidance) */}
          <div className="v2-pb-swap-header">
            <p className="v2-pb-swap-sub">
              点选下方任意出战槽替换【{petName}】的招式，换下的招式会留在技能池随时换回
            </p>
          </div>

          {/* Multi-skill selector tabs when 2+ skills unlocked together */}
          {newSkillDefs.length > 1 && (
            <div className="v2-pb-swap-tabs" role="tablist">
              {newSkillDefs.map((sk, idx) => {
                const eq = equippedSkillIds.includes(sk.id);
                const active = idx === activeNewIdx;
                return (
                  <button
                    key={sk.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`v2-pb-step-btn${active ? ' v2-pb-step-btn--active' : ''}`}
                    onClick={() => {
                      audio.playSfx('click');
                      setActiveNewIdx(idx);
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
                    <span className="v2-pb-step-label">
                      {sk.name} {eq ? '✓' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Sunny 9-Slice Newly Unlocked Skill Spotlight (Zero Stretching!) */}
          <div className="v2-pb-swap-spotlight" style={getSunnyTile9SliceStyle(26, 14)}>
            <span className="v2-pb-swap-spot-crest">
              <img
                src={assetUrl('./assets/v2/story/tab_active_gold.png')}
                alt=""
                className="v2-pb-skill-crest-bg"
                aria-hidden="true"
              />
              <span className="v2-pb-skill-crest-label">
                {targetAlreadyEquipped ? `第 ${targetEquippedSlot + 1} 格` : '新领悟'}
              </span>
            </span>
            <div className="v2-pb-swap-spot-body">
              <div className="v2-pb-swap-spot-top">
                <ElementOrbBadge element={targetSkill.type} size={34} />
                <span className="v2-pb-swap-spot-name">{targetSkill.name}</span>
                <span className="v2-pb-swap-spot-meta">
                  {targetSkill.category} · {targetSkill.power > 0 ? `威力 ${targetSkill.power}` : '辅助'} · 命中{' '}
                  {targetSkill.accuracy} · PP {targetSkill.pp}
                </span>
              </div>
              <div className="v2-pb-swap-spot-desc">{targetSkill.description}</div>
            </div>
          </div>

          {/* Current 4 Active Battle Skill Slots (2x2 Hand-Painted Skill Cards) */}
          <div className="v2-pb-swap-slots-grid">
            {Array.from({ length: 4 }).map((_, idx) => {
              const sid = equippedSkillIds[idx];
              const sk = sid ? getSkill(sid) : null;
              const isNewHere = Boolean(sk && sk.id === targetSkill.id);
              const fam = sk ? resolveOrbFamily(sk.type) : 'earth';

              return (
                <button
                  key={`slot-${idx}`}
                  type="button"
                  data-v2-swap-slot={String(idx)}
                  className={`v2-pb-swap-card${isNewHere ? ' v2-pb-swap-card--equipped' : ''}`}
                  onClick={() => handleReplaceSlot(idx)}
                >
                  <img
                    src={assetUrl(`./assets/v2/battle/skill_plate_${fam}.png`)}
                    alt=""
                    className="v2-pb-swap-card-bg"
                    aria-hidden="true"
                  />
                  <div className="v2-pb-swap-card-orb">
                    {sk && <ElementOrbBadge element={sk.type} size={36} />}
                  </div>
                  <div className="v2-pb-swap-card-info">
                    <div className="v2-pb-swap-card-head">
                      <span className="v2-pb-swap-card-name">{sk ? sk.name : '空技能槽'}</span>
                      <span
                        className={`v2-pb-swap-card-action${isNewHere ? ' v2-pb-swap-card-action--ok' : ''}`}
                      >
                        {isNewHere ? '已装配' : '点击替换'}
                      </span>
                    </div>
                    <div className="v2-pb-swap-card-stats">
                      {sk
                        ? `${sk.category} · ${sk.power > 0 ? `威力 ${sk.power}` : '辅助'} · PP ${sk.pp}`
                        : '点击直接装入此槽'}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Live Feedback Line (only shown once player performs a swap) */}
          {feedback && (
            <div className="v2-pb-swap-feedback" data-v2-swap-feedback="1">
              {feedback}
            </div>
          )}
        </div>

        {/* Bottom Action Buttons (Zero disabled ghost buttons: Undo appears only when dirty!) */}
        <div className="v2-pb-actions-bar">
          {isDirty && (
            <ActionPlateButton
              tone="bronze"
              label="撤回替换"
              dataAttrs={{ 'data-v2-swap-undo': '1' }}
              onClick={handleUndo}
            />
          )}
          <ActionPlateButton
            tone="gold"
            label={targetAlreadyEquipped ? '完成装配' : '暂存技能池'}
            dataAttrs={{ 'data-v2-swap-done': '1' }}
            onClick={() => {
              audio.playSfx('click');
              onClose();
            }}
          />
        </div>
      </div>
    </div>
  );
};
