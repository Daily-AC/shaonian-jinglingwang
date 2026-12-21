/**
 * Clean-Room V2 4.1 Skill Awaken & Replacement Folio (`SkillAwakenV2`).
 *
 * Faithful sunny shonen re-creation of 2013 `19_skill_awaken_ui.jpg`:
 * - Breakout curved scroll ribbon (`sunny_arrival_ribbon.png`, exact 3.40:1)
 * - Left pane: OpticalSprite pet preview + 2×2 equipped hand-painted elemental
 *   skill plates (`skill_plate_*.png`, exact 2.805:1) + painted swap/remove CTAs
 * - Right pane: Full learnable & recalled move pool with equipped/available stamps
 * - Safe painted confirmation modal before removing a skill (always keeps >= 1 move)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { SkillDef, SpriteInstance } from '../../data/types.ts';
import { getSkill } from '../../data/skills.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { audio } from '../../engine/audio.ts';
import {
  getDisplaySpeciesId,
  getUnlockedSkillsAtLevel,
  isSpriteShiny,
} from '../../engine/core.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
  OpticalSprite,
} from '../postbattle/OpticalSprite.tsx';
import {
  getV2PetName,
  resolveV2PedestalPath,
  resolveV2SkillPlateFamily,
} from '../runtime/v2SaveKernel.ts';
import './PartyV2.css';

export interface SkillAwakenV2Props {
  sprite: SpriteInstance;
  initialSlot?: number;
  onApplySkills: (skillIds: string[], skillPps: Record<string, number>) => void;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

function renderSkillPlateCard(
  skill: SkillDef,
  opts: {
    ppLeft?: number;
    selected?: boolean;
    equippedTag?: boolean;
    slotNumber?: number;
    onClick: () => void;
    onHover?: (sid: string | null) => void;
    dataAttr?: Record<string, string>;
  },
) {
  const fam = resolveV2SkillPlateFamily(skill.type);
  const plateSrc = assetUrl(`./assets/v2/battle/skill_plate_${fam}.png`);
  const ppShow = opts.ppLeft ?? skill.pp;
  const shortEl = skill.type.slice(0, 1);

  return (
    <button
      type="button"
      className={`v2-pt-skplate${opts.selected ? ' v2-pt-skplate--selected' : ' v2-pt-skplate--idle'}${fam === 'gold' ? ' v2-pt-skplate--gold' : ''}`}
      onClick={opts.onClick}
      onMouseEnter={() => opts.onHover?.(skill.id)}
      onMouseLeave={() => opts.onHover?.(null)}
      {...opts.dataAttr}
    >
      <img src={plateSrc} alt="" className="v2-pt-skplate-img" aria-hidden="true" />
      <span className="v2-pt-skplate-orb">
        <span className="v2-pt-skplate-el">{shortEl}</span>
        <span className="v2-pt-skplate-cat">{skill.category}</span>
      </span>
      <span className="v2-pt-skplate-info">
        <span className="v2-pt-skplate-name">{skill.name}</span>
        <span className="v2-pt-skplate-row">
          <span className="v2-pt-skplate-k">威力</span>
          <span className="v2-pt-skplate-v">{skill.power > 0 ? skill.power : '—'}</span>
        </span>
        <span className="v2-pt-skplate-row">
          <span className="v2-pt-skplate-k">PP</span>
          <span className="v2-pt-skplate-v">
            {ppShow}/{skill.pp}
          </span>
        </span>
      </span>
      {opts.slotNumber !== undefined && (
        <span
          className={`v2-pt-skplate-slotnum${opts.selected ? ' v2-pt-skplate-slotnum--active' : ''}`}
        >
          {opts.selected ? `替换 ${opts.slotNumber}` : `${opts.slotNumber}`}
        </span>
      )}
      {opts.equippedTag && (
        <span className="v2-pt-skplate-eqstamp">
          <img
            src={assetUrl('./assets/v2/onboarding/sunny_name_ribbon.png')}
            alt=""
            className="v2-pt-skplate-eqstamp-bg"
            aria-hidden="true"
          />
          <span className="v2-pt-skplate-eqstamp-txt">已装</span>
        </span>
      )}
    </button>
  );
}

export const SkillAwakenV2: React.FC<SkillAwakenV2Props> = ({
  sprite,
  initialSlot = 0,
  onApplySkills,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [activeSlot, setActiveSlot] = useState<number>(() =>
    Math.max(0, Math.min(3, initialSlot)),
  );
  const [pendingRemoveSlot, setPendingRemoveSlot] = useState<number | null>(null);
  const [hoverSkillId, setHoverSkillId] = useState<string | null>(null);

  useEffect(() => {
    audio.playSfx('pageFlip');
  }, []);

  const confirmRef = useRef<HTMLDivElement | null>(null);
  useV2FocusTrap(rootRef, pendingRemoveSlot === null);
  useV2FocusTrap(confirmRef, pendingRemoveSlot !== null);
  useV2EscapeHatch(
    'v2-skill-awaken-esc',
    true,
    () => {
      if (pendingRemoveSlot !== null) {
        setPendingRemoveSlot(null);
      } else {
        onClose();
      }
    },
    83,
  );

  const sp = getSpecies(sprite.speciesId);
  const dispId = getDisplaySpeciesId(sprite);
  const shiny = isSpriteShiny(sprite);
  const petName = getV2PetName(sprite);

  const poolIds = useMemo(() => {
    const all = Array.from(
      new Set([
        ...sprite.skillIds,
        ...sprite.learnedSkillIds,
        ...getUnlockedSkillsAtLevel(sprite.speciesId, sprite.level),
      ]),
    );
    const unequipped = all.filter((id) => !sprite.skillIds.includes(id));
    const equipped = all.filter((id) => sprite.skillIds.includes(id));
    return [...unequipped, ...equipped];
  }, [sprite.skillIds, sprite.learnedSkillIds, sprite.speciesId, sprite.level]);

  const [selectedPoolId, setSelectedPoolId] = useState<string>(() => {
    const firstNew = poolIds.find((id) => !sprite.skillIds.includes(id));
    return firstNew ?? poolIds[0] ?? '';
  });
  const [inspectedSkillId, setInspectedSkillId] = useState<string>(() => {
    const initEquipped = sprite.skillIds[Math.max(0, Math.min(3, initialSlot))];
    return initEquipped ?? poolIds[0] ?? '';
  });

  const canSwap = Boolean(selectedPoolId && !sprite.skillIds.includes(selectedPoolId));
  const resolvedPreviewId =
    hoverSkillId ??
    (inspectedSkillId || sprite.skillIds[activeSlot] || selectedPoolId || poolIds[0] || '');
  const previewSkill: SkillDef | null = resolvedPreviewId ? getSkill(resolvedPreviewId) : null;
  const previewEquippedIdx = previewSkill ? sprite.skillIds.indexOf(previewSkill.id) : -1;
  const previewPpLeft = previewSkill ? (sprite.skillPps[previewSkill.id] ?? previewSkill.pp) : 0;

  const executeSwap = (targetSid = selectedPoolId) => {
    if (!targetSid) return;
    if (sprite.skillIds.includes(targetSid)) {
      audio.playSfx('errorBuzz');
      onToast?.(`「${getSkill(targetSid).name}」已经在出战招式中了！`);
      return;
    }
    const nextIds = [...sprite.skillIds];
    const nextPps = { ...sprite.skillPps };
    const sk = getSkill(targetSid);
    if (nextIds.length < 4 && !nextIds[activeSlot]) {
      setActiveSlot(nextIds.length);
      nextIds.push(targetSid);
    } else {
      nextIds[Math.min(activeSlot, nextIds.length - 1)] = targetSid;
    }
    if (nextPps[targetSid] === undefined) nextPps[targetSid] = sk.pp;
    onApplySkills(nextIds, nextPps);
    setInspectedSkillId(targetSid);
    setPendingRemoveSlot(null);
    audio.playSfx('buff');
    onToast?.(`「${petName}」已装配【${sk.name}】！`);
  };

  const confirmRemove = (slot: number) => {
    if (sprite.skillIds.length <= 1) {
      audio.playSfx('errorBuzz');
      onToast?.('至少需要保留 1 个出战招式！');
      setPendingRemoveSlot(null);
      return;
    }
    const sid = sprite.skillIds[slot];
    if (!sid) {
      setPendingRemoveSlot(null);
      return;
    }
    const nextIds = sprite.skillIds.filter((_, i) => i !== slot);
    onApplySkills(nextIds, { ...sprite.skillPps });
    const nextSlot = Math.max(0, Math.min(slot, nextIds.length - 1));
    setActiveSlot(nextSlot);
    if (nextIds[nextSlot]) setInspectedSkillId(nextIds[nextSlot]!);
    setPendingRemoveSlot(null);
    audio.playSfx('click');
    onToast?.(`已卸下【${getSkill(sid).name}】。`);
  };

  return (
    <div
      ref={rootRef}
      className="v2-pt-backdrop v2-pt-backdrop--sub"
      role="dialog"
      aria-modal="true"
      aria-label={`${petName} 技能替换`}
      data-v2-screen="skill_awaken"
      onErrorCapture={(event) => {
        if (event.target instanceof HTMLImageElement) applyLocalAssetFallback(event.target);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-pt-shell v2-pt-shell--awaken" data-modal="skill-awaken">
        {/* Breakout Curved Scroll Ribbon Header */}
        <div className="v2-pt-ribbon-header" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-pt-ribbon-img"
          />
          <h2 className="v2-pt-ribbon-title">技能觉醒与替换</h2>
        </div>

        {/* Breakout Painted Close Button */}
        <button
          type="button"
          className="v2-pt-close-btn"
          aria-label="关闭技能替换"
          data-v2-autofocus="true"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-pt-close-img"
          />
        </button>

        {/* Sunlit 9-Slice Main Board */}
        <div className="v2-pt-board v2-pt-board--awaken" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Left Pane: Pet Mini Pedestal + 2x2 Equipped Skill Plates + Actions */}
          <div className="v2-pt-awaken-left">
            <div className="v2-pt-awaken-hero" style={getSunnyTile9SliceStyle(14, 10)}>
              <div className="v2-pt-awaken-stage">
                <img
                  src={assetUrl(resolveV2PedestalPath(sp.types[0]))}
                  alt=""
                  className="v2-pt-awaken-pedestal"
                  aria-hidden="true"
                />
                <OpticalSprite
                  canonicalPath={getSpriteAssetPath(dispId, shiny)}
                  alt={petName}
                  targetHeight={106}
                  maxCanvasHeight={122}
                  className="v2-pt-awaken-sprite"
                />
              </div>
              <div className="v2-pt-awaken-meta">
                <div className="v2-pt-awaken-name-row">
                  <span className="v2-pt-awaken-name">{petName}</span>
                  <span className="v2-pt-awaken-lv">Lv.{sprite.level}</span>
                </div>
                <div className="v2-pt-awaken-types">
                  {sp.types.map((t) => (
                    <ElementOrbBadge key={t} element={t} size={28} />
                  ))}
                  <span className="v2-pt-awaken-dex">No.{String(sp.dexId).padStart(3, '0')}</span>
                </div>
                <div className="v2-pt-awaken-nature">
                  性格：{sprite.nature} · 招式库 {poolIds.length} 招
                </div>
              </div>
            </div>

            <div className="v2-pt-section-head">
              <span className="v2-pt-section-title">当前出战招式</span>
            </div>

            <div className="v2-pt-awaken-equipped-grid">
              {[0, 1, 2, 3].map((slotIdx) => {
                const sid = sprite.skillIds[slotIdx];
                if (!sid) {
                  return (
                    <button
                      key={`empty-${slotIdx}`}
                      type="button"
                      className={`v2-pt-empty-slot${activeSlot === slotIdx ? ' v2-pt-empty-slot--active' : ''}`}
                      style={getSunnyTile9SliceStyle(12, 8)}
                      onClick={() => {
                        audio.playSfx('click');
                        setActiveSlot(slotIdx);
                      }}
                    >
                      <span>空招式槽 {slotIdx + 1}</span>
                    </button>
                  );
                }
                const sk = getSkill(sid);
                return (
                  <div key={`${sid}-${slotIdx}`} className="v2-pt-awaken-slot-cell">
                    {renderSkillPlateCard(sk, {
                      ppLeft: sprite.skillPps[sid] ?? sk.pp,
                      selected: activeSlot === slotIdx,
                      slotNumber: slotIdx + 1,
                      onClick: () => {
                        audio.playSfx('click');
                        setActiveSlot(slotIdx);
                        setInspectedSkillId(sid);
                      },
                      onHover: setHoverSkillId,
                      dataAttr: { 'data-v2-awaken-slot': String(slotIdx) },
                    })}
                  </div>
                );
              })}
            </div>

            <div className="v2-pt-awaken-actions">
              <ActionPlateButton
                tone="gold"
                size="sm"
                label="替换选中招式"
                disabled={!canSwap}
                dataAttrs={{ 'data-v2-awaken-confirm': 'true' }}
                onClick={() => executeSwap()}
              />
              <ActionPlateButton
                tone="bronze"
                size="sm"
                label="卸下招式"
                disabled={sprite.skillIds.length <= 1 || !sprite.skillIds[activeSlot]}
                onClick={() => {
                  audio.playSfx('click');
                  setPendingRemoveSlot(activeSlot);
                }}
              />
            </div>
          </div>

          {/* Right Pane: Scrollable Learnable Pool + Live Move Detail Card */}
          <div className="v2-pt-awaken-right">
            <div className="v2-pt-section-head">
              <span className="v2-pt-section-title">领悟技能池</span>
            </div>

            <div className="v2-pt-awaken-pool">
              {poolIds.map((sid) => {
                const sk = getSkill(sid);
                const isEq = sprite.skillIds.includes(sid);
                return (
                  <div key={sid} className="v2-pt-awaken-pool-item">
                    {renderSkillPlateCard(sk, {
                      ppLeft: sprite.skillPps[sid],
                      selected: selectedPoolId === sid,
                      equippedTag: isEq,
                      onClick: () => {
                        audio.playSfx('click');
                        setSelectedPoolId(sid);
                        setInspectedSkillId(sid);
                      },
                      onHover: setHoverSkillId,
                      dataAttr: { 'data-v2-awaken-pool': sid },
                    })}
                  </div>
                );
              })}
            </div>

            {previewSkill && (
              <div
                className="v2-pt-skill-detail"
                style={getSunnyTile9SliceStyle(14, 10)}
                data-v2-awaken-detail="true"
                data-v2-awaken-detail-id={previewSkill.id}
              >
                <div className="v2-pt-skill-detail-head">
                  <div className="v2-pt-skill-detail-title">
                    <ElementOrbBadge element={previewSkill.type} size={22} />
                    <strong>{previewSkill.name}</strong>
                    <span className="v2-pt-skill-detail-src">
                      {previewEquippedIdx >= 0 ? `出战第 ${previewEquippedIdx + 1} 招` : '可学技能池'}
                    </span>
                    {Boolean(previewSkill.priority && previewSkill.priority !== 0) && (
                      <span className="v2-pt-skill-detail-prio">
                        {previewSkill.priority! > 0
                          ? `先制 +${previewSkill.priority}`
                          : `后制 ${previewSkill.priority}`}
                      </span>
                    )}
                  </div>
                  <span className="v2-pt-skill-detail-stats">
                    {previewSkill.type}系 · {previewSkill.category} · 威力{' '}
                    {previewSkill.power > 0 ? previewSkill.power : '—'} · PP {previewPpLeft}/
                    {previewSkill.pp} · 命中{' '}
                    {previewSkill.accuracy === 0 || previewSkill.accuracy >= 999
                      ? '必中'
                      : `${previewSkill.accuracy}%`}
                  </span>
                </div>
                <p className="v2-pt-skill-detail-desc">{previewSkill.description}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Painted Remove Confirmation Modal */}
      {pendingRemoveSlot !== null && sprite.skillIds[pendingRemoveSlot] && (
        <div
          ref={confirmRef}
          className="v2-pt-confirm-backdrop"
          role="alertdialog"
          aria-modal="true"
          aria-label="确认卸下招式"
        >
          <div className="v2-pt-confirm-shell">
            <div className="v2-pt-confirm-ribbon" aria-hidden="true">
              <img
                src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
                alt=""
                className="v2-pt-confirm-ribbon-img"
              />
              <h3 className="v2-pt-confirm-title">确认卸下招式？</h3>
            </div>
            <div className="v2-pt-confirm-card" style={getSunnyTile9SliceStyle(18, 16)}>
              <p className="v2-pt-confirm-body">
                卸下【{getSkill(sprite.skillIds[pendingRemoveSlot]!).name}】后仍保留在领悟技能池中，随时可以免费重新装配。
              </p>
              <div className="v2-pt-confirm-actions">
                <ActionPlateButton
                  tone="sapphire"
                  size="sm"
                  label="暂不卸下"
                  onClick={() => setPendingRemoveSlot(null)}
                />
                <ActionPlateButton
                  tone="crimson"
                  size="sm"
                  label="确认卸下"
                  onClick={() => confirmRemove(pendingRemoveSlot)}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
