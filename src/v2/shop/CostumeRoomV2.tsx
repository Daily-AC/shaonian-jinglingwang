/**
 * Clean-Room V2 5.2 Sunlit Fashion Costume Room (`CostumeRoomV2`).
 *
 * Faithful sunlit shonen homage to 2013 Cell 09 (`sheet_ref_pet_and_shops.jpg`):
 * - Left Live Dressing Mirror (`试衣镜舞台`) with grounded painted full-body
 *   costume art (`boy/girl` toggle), live charm & combat-power telemetry,
 *   six-stat bonus pill, and try-before-you-buy purchase/equip CTA.
 * - Right 3×2 Fashion Gallery (`6 套实装服装`) with starburst rarity tags,
 *   pedestal-grounded miniatures, instant try-on, Pearl or Stamp unlock,
 *   and zero washed-out disabled CTA states.
 */

import React, { useMemo, useRef, useState } from 'react';
import type { CostumeDef } from '../../data/types.ts';
import { COSTUMES, COSTUMES_BY_ID } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  ActionPlateButton,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import { cloneV2Save, type V2SaveState } from '../runtime/v2SaveKernel.ts';
import './ShopBagV2.css';

export interface CostumeRoomV2Props {
  save: V2SaveState;
  initialPreviewId?: string;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const COSTUME_TAG_STYLE: Record<CostumeDef['tag'], { fill: string; text: string }> = {
  初: { fill: '#2563EB', text: '#FFFFFF' },
  活: { fill: '#F59E0B', text: '#3E1F0D' },
  永: { fill: '#0891B2', text: '#FFFFFF' },
  稀: { fill: '#16A34A', text: '#FFFFFF' },
  神: { fill: '#DC2626', text: '#FFF9D6' },
};

const COSTUME_FILE_MAP: Record<string, { boy: string; girl: string }> = {
  starter_cap: {
    boy: './assets/v2/onboarding/trainer_boy_v2.png',
    girl: './assets/v2/onboarding/trainer_girl_v2.png',
  },
  cute_duck: {
    boy: './assets/npcs/costumes/boy_duck.png',
    girl: './assets/npcs/costumes/girl_duck.png',
  },
  cool_guy: {
    boy: './assets/npcs/costumes/boy_cool.png',
    girl: './assets/npcs/costumes/girl_cool.png',
  },
  sprite_knight: {
    boy: './assets/npcs/costumes/boy_knight.png',
    girl: './assets/npcs/costumes/girl_knight.png',
  },
  ice_penguin: {
    boy: './assets/npcs/costumes/boy_penguin.png',
    girl: './assets/npcs/costumes/girl_penguin.png',
  },
  king_crown: {
    boy: './assets/npcs/costumes/boy_king.png',
    girl: './assets/npcs/costumes/girl_king.png',
  },
};

export function resolveV2CostumeSprite(gender: 'boy' | 'girl', costumeId: string): string {
  const entry = COSTUME_FILE_MAP[costumeId] ?? COSTUME_FILE_MAP.starter_cap;
  return entry[gender];
}

const CostumeStarburstTag: React.FC<{ tag: CostumeDef['tag'] }> = ({ tag }) => {
  const st = COSTUME_TAG_STYLE[tag];
  return (
    <span className="v2-sh-starburst" aria-hidden="true">
      <svg width="28" height="28" viewBox="0 0 36 36" style={{ position: 'absolute', inset: 0 }}>
        <polygon
          points="18,1 22,8 30,5 28,13 35,18 28,23 30,31 22,28 18,35 14,28 6,31 8,23 1,18 8,13 6,5 14,8"
          fill={st.fill}
          stroke="#3E1F0D"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
      </svg>
      <span className="v2-sh-starburst-txt" style={{ color: st.text }}>
        {tag}
      </span>
    </span>
  );
};

const ShPill: React.FC<{
  label: string;
  active?: boolean;
  compact?: boolean;
  dataAttr?: Record<string, string>;
  onClick: () => void;
}> = ({ label, active = false, compact = false, dataAttr, onClick }) => (
  <button
    type="button"
    className={`v2-sh-pill${active ? ' v2-sh-pill--active' : ''}${compact ? ' v2-sh-pill--compact' : ''}`}
    onClick={onClick}
    {...dataAttr}
  >
    <span className="v2-sh-pill-art" aria-hidden="true">
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-sh-pill-cap" draggable={false} />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-sh-pill-mid" draggable={false} />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-sh-pill-cap" draggable={false} />
    </span>
    <span className="v2-sh-pill-txt">{label}</span>
  </button>
);

export const CostumeRoomV2: React.FC<CostumeRoomV2Props> = ({
  save,
  initialPreviewId,
  onUpdateSave,
  onToast,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [previewGender, setPreviewGender] = useState<'boy' | 'girl'>(
    save.gender === 'F' ? 'girl' : 'boy',
  );
  const [previewId, setPreviewId] = useState<string>(
    initialPreviewId && COSTUMES_BY_ID[initialPreviewId]
      ? initialPreviewId
      : save.equippedCostumeId || COSTUMES[0].id,
  );
  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-costume-esc', true, onClose, 76);

  const flashToast = (msg: string) => {
    onToast(msg);
  };

  const ownedSet = useMemo(() => {
    const s = new Set(save.ownedCostumes.length > 0 ? save.ownedCostumes : ['starter_cap']);
    s.add('starter_cap');
    return s;
  }, [save.ownedCostumes]);

  const { totalCharm, totalCostumeCp } = useMemo(() => {
    let sum = 0;
    for (const id of ownedSet) sum += COSTUMES_BY_ID[id]?.charmValue ?? 0;
    const charm = Math.max(COSTUMES_BY_ID[save.equippedCostumeId]?.charmValue ?? 120, sum);
    return { totalCharm: charm, totalCostumeCp: Math.floor(charm * 0.2) };
  }, [ownedSet, save.equippedCostumeId]);

  const activeCostume = COSTUMES_BY_ID[previewId] ?? COSTUMES[0];
  const equippedCostume = COSTUMES_BY_ID[save.equippedCostumeId] ?? COSTUMES[0];
  const isEquipped = save.equippedCostumeId === activeCostume.id;
  const isOwned = ownedSet.has(activeCostume.id) || activeCostume.pricePearls === 0;
  const canBuyPearls = save.pearls >= activeCostume.pricePearls;
  const canBuyStamps = Boolean(activeCostume.priceStamps && save.stamps >= activeCostume.priceStamps);

  const handleEquipOrBuy = (costume: CostumeDef, useStamps = false) => {
    if (save.equippedCostumeId === costume.id) return;

    if (ownedSet.has(costume.id) || costume.pricePearls === 0) {
      onUpdateSave((prev) => {
        const next = cloneV2Save(prev);
        if (!next.ownedCostumes.includes(costume.id)) next.ownedCostumes.push(costume.id);
        next.equippedCostumeId = costume.id;
        return next;
      });
      try {
        audio.playSfx('buff');
      } catch {
        // ignore
      }
      flashToast(`已换上【${costume.name}】！（${costume.bonusLabel}）`);
      return;
    }

    if (useStamps && costume.priceStamps) {
      if (save.stamps < costume.priceStamps) {
        try {
          audio.playSfx('errorBuzz');
        } catch {
          // ignore
        }
        flashToast(`邮票不足！兑换【${costume.name}】需要 ${costume.priceStamps} 张邮票。`);
        return;
      }
      onUpdateSave((prev) => {
        if (prev.stamps < costume.priceStamps!) return prev;
        const next = cloneV2Save(prev);
        next.stamps -= costume.priceStamps!;
        if (!next.ownedCostumes.includes(costume.id)) next.ownedCostumes.push(costume.id);
        next.equippedCostumeId = costume.id;
        return next;
      });
      try {
        audio.playSfx('rouletteWin');
      } catch {
        // ignore
      }
      flashToast(`用 ${costume.priceStamps} 张邮票兑换并穿戴【${costume.name}】！`);
      return;
    }

    if (save.pearls < costume.pricePearls) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      flashToast(`珍珠不足！购买【${costume.name}】需要 ${costume.pricePearls.toLocaleString()} 珍珠。`);
      return;
    }

    onUpdateSave((prev) => {
      if (prev.pearls < costume.pricePearls) return prev;
      const next = cloneV2Save(prev);
      next.pearls -= costume.pricePearls;
      if (!next.ownedCostumes.includes(costume.id)) next.ownedCostumes.push(costume.id);
      next.equippedCostumeId = costume.id;
      return next;
    });
    try {
      audio.playSfx('rouletteWin');
    } catch {
      // ignore
    }
    flashToast(`成功购买并穿戴【${costume.name}】！装扮战力 +${Math.floor(costume.charmValue * 0.2)}`);
  };

  return (
    <div className="v2-sh-backdrop" data-v2-modal="costume" role="dialog" aria-modal="true" aria-label="时尚制衣间">
      <div ref={rootRef} className="v2-sh-shell">
        <div className="v2-sh-ribbon">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-sh-ribbon-img"
            draggable={false}
          />
          <h2 className="v2-sh-ribbon-title">时尚制衣间</h2>
        </div>

        <button
          type="button"
          className="v2-sh-close-btn"
          aria-label="关闭时尚制衣间"
          data-v2-costume-close="1"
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
            className="v2-sh-close-img"
            draggable={false}
          />
        </button>

        <div className="v2-sh-board" style={getSunnyTile9SliceStyle(18, 12)}>
          {/* Top summary bar */}
          <div className="v2-sh-topbar">
            <div className="v2-sh-tabs">
              <span className="v2-sh-curr-pill v2-sh-curr-pill--sky">
                当前穿戴：{equippedCostume.name}
              </span>
              <span className="v2-sh-curr-pill">
                装扮战力 +{totalCostumeCp} · 总魅力 {totalCharm}
              </span>
              <span className="v2-sh-tag v2-sh-tag--ok">
                已收藏 {ownedSet.size} / {COSTUMES.length} 套
              </span>
            </div>

            <div className="v2-sh-currencies">
              <span className="v2-sh-curr-pill">
                <img
                  src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                  alt=""
                  className="v2-sh-curr-icon"
                  draggable={false}
                />
                {save.pearls.toLocaleString()}
              </span>
              <span className="v2-sh-curr-pill">
                <img
                  src={assetUrl('./assets/v2/overworld/icon_stamp_reward.png')}
                  alt=""
                  className="v2-sh-curr-icon"
                  draggable={false}
                />
                {save.stamps}
              </span>
            </div>
          </div>

          {/* Main 2-column body: Left Dressing Mirror + Right 3×2 Showcase Gallery */}
          <div className="v2-sh-costume-body">
            <div className="v2-sh-mirror-col" style={getSunnyTile9SliceStyle(14, 10)}>
              <div className="v2-sh-mirror-top">
                <span className="v2-sh-sec-title">阳光试衣镜</span>
                <div className="v2-sh-gender-row">
                  <ShPill
                    label="少年款"
                    compact
                    active={previewGender === 'boy'}
                    dataAttr={{ 'data-v2-costume-gender': 'boy' }}
                    onClick={() => {
                      audio.playSfx('click');
                      setPreviewGender('boy');
                    }}
                  />
                  <ShPill
                    label="少女款"
                    compact
                    active={previewGender === 'girl'}
                    dataAttr={{ 'data-v2-costume-gender': 'girl' }}
                    onClick={() => {
                      audio.playSfx('click');
                      setPreviewGender('girl');
                    }}
                  />
                </div>
              </div>

              <div className="v2-sh-mirror-stage">
                <span className="v2-sh-mirror-charm">
                  魅力 {activeCostume.charmValue} · 战力 +{Math.floor(activeCostume.charmValue * 0.2)}
                </span>
                <img
                  src={assetUrl('./assets/v2/onboarding/sunny_pedestal_active.png')}
                  alt=""
                  className="v2-sh-mirror-pedestal"
                  draggable={false}
                />
                <span className="v2-sh-mirror-shadow" aria-hidden="true" />
                <img
                  src={assetUrl(resolveV2CostumeSprite(previewGender, activeCostume.id))}
                  alt={activeCostume.name}
                  className="v2-sh-mirror-hero"
                  draggable={false}
                  onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                />
              </div>

              <div className="v2-sh-mirror-meta">
                <div className="v2-sh-mirror-name">{activeCostume.name}</div>
                <span className="v2-sh-mirror-bonus">{activeCostume.bonusLabel}</span>
                <div className="v2-sh-mirror-desc">{activeCostume.description}</div>
              </div>

              <div className="v2-sh-mirror-foot">
                {!isOwned && (
                  <span className="v2-sh-mirror-cost">
                    售价：{activeCostume.pricePearls.toLocaleString()} 珍珠
                    {activeCostume.priceStamps ? `（或 ${activeCostume.priceStamps} 邮票）` : ''}
                  </span>
                )}
                {isEquipped ? (
                  <span className="v2-sh-comic-seal" data-v2-costume-state="equipped">
                    ✓ 正在穿戴
                  </span>
                ) : isOwned ? (
                  <ActionPlateButton
                    tone="gold"
                    size="sm"
                    label="换上这件"
                    dataAttrs={{ 'data-v2-costume-action': 'equip' }}
                    onClick={() => handleEquipOrBuy(activeCostume)}
                  />
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <ActionPlateButton
                      tone="gold"
                      size="sm"
                      label="珍珠购买"
                      disabled={!canBuyPearls}
                      dataAttrs={{ 'data-v2-costume-action': 'buy-pearls' }}
                      onClick={() => handleEquipOrBuy(activeCostume, false)}
                    />
                    {activeCostume.priceStamps && (
                      <ActionPlateButton
                        tone="sapphire"
                        size="sm"
                        label="邮票兑换"
                        disabled={!canBuyStamps}
                        dataAttrs={{ 'data-v2-costume-action': 'buy-stamps' }}
                        onClick={() => handleEquipOrBuy(activeCostume, true)}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="v2-sh-rack-grid">
              {COSTUMES.map((c) => {
                const eq = save.equippedCostumeId === c.id;
                const own = ownedSet.has(c.id) || c.pricePearls === 0;
                const sel = previewId === c.id;

                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`v2-sh-costume-card${eq ? ' v2-sh-costume-card--eq' : sel ? ' v2-sh-costume-card--sel' : ''}`}
                    style={getSunnyTile9SliceStyle(12, 8)}
                    data-v2-costume-card={c.id}
                    onClick={() => {
                      audio.playSfx('click');
                      setPreviewId(c.id);
                    }}
                  >
                    <div className="v2-sh-costume-head">
                      <CostumeStarburstTag tag={c.tag} />
                      {eq ? (
                        <span className="v2-sh-tag v2-sh-tag--ok">穿戴中</span>
                      ) : own ? (
                        <span className="v2-sh-tag v2-sh-tag--sky">已拥有</span>
                      ) : (
                        <span className="v2-sh-tag">魅力 {c.charmValue}</span>
                      )}
                    </div>

                    <div className="v2-sh-costume-stage">
                      <img
                        src={assetUrl(
                          sel || eq
                            ? './assets/v2/onboarding/sunny_pedestal_active.png'
                            : './assets/v2/onboarding/sunny_pedestal_idle.png',
                        )}
                        alt=""
                        className="v2-sh-costume-pedestal"
                        draggable={false}
                      />
                      <span className="v2-sh-costume-shadow" aria-hidden="true" />
                      <img
                        src={assetUrl(resolveV2CostumeSprite(previewGender, c.id))}
                        alt={c.name}
                        className="v2-sh-costume-img"
                        draggable={false}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                      />
                    </div>

                    <div className="v2-sh-costume-name">{c.name}</div>
                    <div className="v2-sh-costume-bonus">{c.bonusLabel}</div>
                    <div className="v2-sh-costume-price">
                      {eq ? (
                        '✓ 已装备'
                      ) : own ? (
                        '试穿 / 换装'
                      ) : (
                        <>
                          <img
                            src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                            alt=""
                            className="v2-sh-curr-icon"
                            draggable={false}
                          />
                          <span>
                            {c.pricePearls.toLocaleString()}
                            {c.priceStamps ? ` / ${c.priceStamps}票` : ''}
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
