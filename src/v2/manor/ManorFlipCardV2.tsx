/**
 * Clean-Room V2 2014 Manor Lucky Flip Card (`ManorFlipCardV2`).
 *
 * Strictly aligned with `docs/v2-art-bible.md` and `modal_08_exp_cardflip_event_234780.png`:
 *  - Backed by real `save.v3.flipCard` (respects daily free flips, virtual day rollover,
 *    VIP 7 bonus try, and persistent revealed cards).
 *  - 3×3 sunlit golden card backs with ornate `?` emblem; clicking smoothly flips
 *    in 3D to award real Pearls, EXP donuts (`donut_small`/`donut_mid`/`donut_large`),
 *    or Pokéballs (`ball_great`/`ball_ultra`), plus `重新洗牌` while tries remain!
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ITEMS } from '../../data/world.ts';
import { actionGachaFlipCard } from '../../engine/api.ts';
import { audio } from '../../engine/audio.ts';
import { getVirtualDayKey, recordDailyTask } from '../../engine/save.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import {
  ActionPlateButton,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import {
  getV2QuotaActivity,
  getV2QuotaBlockingMessage,
  isV2QuotaExhausted,
  isV2QuotaUnready,
} from '../runtime/v2LiveBridge.ts';
import { cloneV2Save } from '../runtime/v2SaveKernel.ts';
import type { ManorModalBaseProps } from './SummonCircleV2.tsx';
import './ManorV2.css';

export type ManorFlipCardV2Props = ManorModalBaseProps;

interface FlipPrizeDef {
  code: number;
  label: string;
  amountText: string;
  iconPath: string;
  weight: number;
  pearls?: number;
  itemId?: string;
  count?: number;
  expValue?: number;
  jackpot?: boolean;
}

const FLIP_PRIZES: readonly FlipPrizeDef[] = [
  {
    code: 0,
    label: '珍珠礼袋',
    amountText: '+800',
    iconPath: './assets/v2/overworld/icon_pearl_reward.png',
    weight: 22,
    pearls: 800,
  },
  {
    code: 1,
    label: '闪亮珍珠',
    amountText: '+1,500',
    iconPath: './assets/v2/overworld/icon_pearl_reward.png',
    weight: 16,
    pearls: 1500,
  },
  {
    code: 2,
    label: '珍珠大奖',
    amountText: '+3,000',
    iconPath: './assets/v2/overworld/icon_pearl_reward.png',
    weight: 6,
    pearls: 3000,
    jackpot: true,
  },
  {
    code: 3,
    label: '小甜甜圈',
    amountText: '×2',
    iconPath: './assets/items/donut_small.png',
    weight: 18,
    itemId: 'donut_small',
    count: 2,
    expValue: (ITEMS.donut_small?.expAmount ?? 400) * 2,
  },
  {
    code: 4,
    label: '中甜甜圈',
    amountText: '×1',
    iconPath: './assets/items/donut_mid.png',
    weight: 14,
    itemId: 'donut_mid',
    count: 1,
    expValue: ITEMS.donut_mid?.expAmount ?? 2200,
  },
  {
    code: 5,
    label: '中甜甜圈',
    amountText: '×2',
    iconPath: './assets/items/donut_mid.png',
    weight: 6,
    itemId: 'donut_mid',
    count: 2,
    expValue: (ITEMS.donut_mid?.expAmount ?? 2200) * 2,
    jackpot: true,
  },
  {
    code: 6,
    label: '高级精灵球',
    amountText: '×2',
    iconPath: './assets/items/ball_great.png',
    weight: 11,
    itemId: 'ball_great',
    count: 2,
  },
  {
    code: 7,
    label: '超级精灵球',
    amountText: '×1',
    iconPath: './assets/items/ball_ultra.png',
    weight: 9,
    itemId: 'ball_ultra',
    count: 1,
  },
  {
    code: 8,
    label: '大甜甜圈',
    amountText: '×1',
    iconPath: './assets/items/donut_large.png',
    weight: 5,
    itemId: 'donut_large',
    count: 1,
    expValue: ITEMS.donut_large?.expAmount ?? 10000,
    jackpot: true,
  },
];

const CARD_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

function resolvePrizeByCode(code: number): FlipPrizeDef {
  if (code >= 0 && code < FLIP_PRIZES.length) {
    return FLIP_PRIZES[code]!;
  }
  if (code >= 100) {
    return {
      code,
      label: '首宠经验',
      amountText: `+${code.toLocaleString()}`,
      iconPath: './assets/items/donut_large.png',
      weight: 1,
      expValue: code,
      jackpot: code >= 5000,
    };
  }
  return FLIP_PRIZES[4]!;
}

function pickWeightedPrize(): FlipPrizeDef {
  const total = FLIP_PRIZES.reduce((sum, p) => sum + p.weight, 0);
  let r = Math.random() * total;
  for (const p of FLIP_PRIZES) {
    r -= p.weight;
    if (r <= 0) return p;
  }
  return FLIP_PRIZES[0]!;
}

const GoldenCardBackSvg: React.FC = () => (
  <svg viewBox="0 0 116 114" className="v2-mn-card-back-svg" aria-hidden="true">
    <defs>
      <linearGradient id="v2MnCardBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFE98A" />
        <stop offset="48%" stopColor="#F5A623" />
        <stop offset="100%" stopColor="#D97706" />
      </linearGradient>
      <radialGradient id="v2MnCardOrb" cx="46%" cy="42%" r="54%">
        <stop offset="0%" stopColor="#FFFDF2" />
        <stop offset="68%" stopColor="#FDE047" />
        <stop offset="100%" stopColor="#F59E0B" />
      </radialGradient>
    </defs>
    {/* Outer sculpted card frame */}
    <rect
      x="3"
      y="3"
      width="110"
      height="108"
      rx="14"
      fill="url(#v2MnCardBg)"
      stroke="#5C2D0C"
      strokeWidth="3.2"
    />
    {/* Inner golden trim */}
    <rect
      x="10"
      y="10"
      width="96"
      height="94"
      rx="9"
      fill="rgba(164, 72, 12, 0.16)"
      stroke="#FFF4B8"
      strokeWidth="2"
    />
    {/* Top & bottom stars (homage to modal_08_exp_cardflip_event_234780.png) */}
    <polygon
      points="58,14 60.2,18.6 65.2,19.2 61.5,22.6 62.5,27.5 58,25 53.5,27.5 54.5,22.6 50.8,19.2 55.8,18.6"
      fill="#FFF9D6"
      stroke="#7C3A06"
      strokeWidth="1.2"
    />
    <polygon
      points="58,86 60.2,90.6 65.2,91.2 61.5,94.6 62.5,99.5 58,97 53.5,99.5 54.5,94.6 50.8,91.2 55.8,90.6"
      fill="#FFF9D6"
      stroke="#7C3A06"
      strokeWidth="1.2"
    />
    {/* Corner diamond accents */}
    <circle cx="21" cy="21" r="3" fill="#FFF4B8" />
    <circle cx="95" cy="21" r="3" fill="#FFF4B8" />
    <circle cx="21" cy="93" r="3" fill="#FFF4B8" />
    <circle cx="95" cy="93" r="3" fill="#FFF4B8" />
    {/* Central medallion & bold ? emblem */}
    <circle
      cx="58"
      cy="57"
      r="24"
      fill="url(#v2MnCardOrb)"
      stroke="#7C3A06"
      strokeWidth="2.4"
    />
    <text
      x="58"
      y="59"
      textAnchor="middle"
      dominantBaseline="central"
      fontSize="30"
      fontWeight="900"
      fill="#B43606"
      stroke="#FFFDF2"
      strokeWidth="2.4"
      style={{ paintOrder: 'stroke fill' }}
    >
      ?
    </text>
  </svg>
);

export const ManorFlipCardV2: React.FC<ManorFlipCardV2Props> = ({
  save,
  quota,
  authoritativeAction,
  onUpdateSave,
  onClose,
  onToast,
  onRewardCelebration,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const shuffleTimerRef = useRef<number | null>(null);
  const flipBusyRef = useRef(false);
  const [shuffling, setShuffling] = useState(false);
  const [lastPrize, setLastPrize] = useState<FlipPrizeDef | null>(null);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
    return () => {
      if (shuffleTimerRef.current !== null) {
        window.clearTimeout(shuffleTimerRef.current);
      }
    };
  }, []);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-manor-flip-esc', true, onClose, 78);

  const flipQuotaAct = getV2QuotaActivity(quota, 'flip_card');
  const flipQuotaUnready = isV2QuotaUnready(quota, 'flip_card');
  const flipQuotaExhausted = isV2QuotaExhausted(quota, 'flip_card');
  const todayKey = quota?.status === 'ready' ? quota.displayDate : getVirtualDayKey(save);
  const vipLv = save.v3.honorVip.level;
  const dailyFreeCap = 3 + (vipLv >= 7 ? 1 : 0);
  const rawFlip = save.v3.flipCard;
  const isNewDay = rawFlip.lastDay !== todayKey;

  const todayLeft = flipQuotaAct
    ? flipQuotaAct.mode === 'unlimited' || flipQuotaAct.remaining === null
      ? 99
      : Math.max(0, flipQuotaAct.remaining)
    : isNewDay
      ? dailyFreeCap
      : Math.max(0, rawFlip.todayLeft);
  const flippedIndices = useMemo(
    () => (isNewDay ? [] : rawFlip.flipped),
    [isNewDay, rawFlip.flipped],
  );
  const revealedCodes = useMemo(
    () => (isNewDay ? [] : rawFlip.revealedValues),
    [isNewDay, rawFlip.revealedValues],
  );

  const prizeBySlot = useMemo(() => {
    const map = new Map<number, FlipPrizeDef>();
    const isIndexedBySlot =
      revealedCodes.length >= 9 &&
      flippedIndices.some((slotIdx) => (revealedCodes[slotIdx] ?? 0) >= 100);
    flippedIndices.forEach((slotIdx, i) => {
      const rawVal = isIndexedBySlot ? (revealedCodes[slotIdx] ?? 0) : (revealedCodes[i] ?? 0);
      map.set(slotIdx, resolvePrizeByCode(rawVal));
    });
    return map;
  }, [flippedIndices, revealedCodes]);

  const handleFlipCard = async (slotIdx: number) => {
    if (shuffling || flipBusyRef.current) return;
    if (prizeBySlot.has(slotIdx)) return;
    if (flipQuotaUnready) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast(getV2QuotaBlockingMessage(quota));
      return;
    }
    if (todayLeft <= 0 || flipQuotaExhausted) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast('今日免费翻牌次数已用完，明天回到庄园就能再翻啦！');
      return;
    }

    if (authoritativeAction?.enabled) {
      flipBusyRef.current = true;
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaFlipCard({
            slotIndex,
            expectedVersion,
            action: 'flip',
            cardIndex: slotIdx,
          }),
        );
        if (!res) return;
        const r = res.result;
        const serverPrize = resolvePrizeByCode(r.expReward);
        setLastPrize(serverPrize);
        try {
          audio.playSfx(r.expReward >= 5000 ? 'rouletteWin' : 'coin');
        } catch {
          // ignore
        }
        onToast(
          `翻开幸运金卡！首宠获得 +${r.expReward.toLocaleString()} 经验${r.doubleGrowthApplied ? '（双倍成长祝福 ×2！）' : ''}${r.bonusItems.donut_mid > 0 ? ' · 额外赠中甜甜圈 ×1！' : r.bonusItems.donut_large > 0 ? ' · 额外赠大甜甜圈 ×1！' : '！'}`,
        );
      } finally {
        flipBusyRef.current = false;
      }
      return;
    }

    const prize = pickWeightedPrize();

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const cur = next.v3.flipCard;
      const freshDay = cur.lastDay !== todayKey;
      const curLeft = freshDay ? dailyFreeCap : cur.todayLeft;
      if (curLeft <= 0) return prev;
      const curFlipped = freshDay ? [] : [...cur.flipped];
      const curRevealed = freshDay ? [] : [...cur.revealedValues];
      if (curFlipped.includes(slotIdx)) return prev;

      curFlipped.push(slotIdx);
      curRevealed.push(prize.code);

      next.v3.flipCard = {
        ...cur,
        lastDay: todayKey,
        todayLeft: Math.max(0, curLeft - 1),
        totalLeft: Math.max(0, cur.totalLeft - 1),
        flipped: curFlipped,
        revealedValues: curRevealed,
        earnedExp: cur.earnedExp + (prize.expValue ?? 0),
      };

      if (prize.pearls) {
        next.pearls += prize.pearls;
      }
      if (prize.itemId && prize.count) {
        next.items[prize.itemId] = (next.items[prize.itemId] ?? 0) + prize.count;
      }

      return recordDailyTask(next, 'act_flipcard').save;
    });

    setLastPrize(prize);
    try {
      audio.playSfx(prize.jackpot ? 'rouletteWin' : 'coin');
    } catch {
      // ignore
    }

    if (prize.jackpot && onRewardCelebration) {
      onRewardCelebration({
        heading: '翻牌大奖降临！',
        subtitle: `手气爆棚！从幸运金卡里翻出了【${prize.label} ${prize.amountText}】！`,
        items: [
          {
            kind: prize.pearls ? 'pearl' : 'item',
            label: prize.label,
            amountText: prize.amountText,
            iconPath: prize.iconPath,
          },
        ],
      });
    } else {
      onToast(`翻开了幸运金卡！获得【${prize.label} ${prize.amountText}】！`);
    }
  };

  const handleReshuffle = async () => {
    if (todayLeft <= 0 || flippedIndices.length === 0 || flipBusyRef.current) return;
    if (authoritativeAction?.enabled) {
      flipBusyRef.current = true;
      setShuffling(true);
      setLastPrize(null);
      try {
        const res = await authoritativeAction.run(({ slotIndex, expectedVersion }) =>
          actionGachaFlipCard({
            slotIndex,
            expectedVersion,
            action: 'reset',
          }),
        );
        if (!res) return;
        try {
          audio.playSfx('pageFlip');
        } catch {
          // ignore
        }
        onToast('重新洗牌完成！选一张新的幸运金卡吧！');
      } finally {
        flipBusyRef.current = false;
        if (shuffleTimerRef.current !== null) window.clearTimeout(shuffleTimerRef.current);
        shuffleTimerRef.current = window.setTimeout(() => setShuffling(false), 260);
      }
      return;
    }
    setShuffling(true);
    setLastPrize(null);
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      next.v3.flipCard = {
        ...next.v3.flipCard,
        lastDay: todayKey,
        todayLeft,
        flipped: [],
        revealedValues: [],
      };
      return next;
    });

    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore
    }
    if (shuffleTimerRef.current !== null) window.clearTimeout(shuffleTimerRef.current);
    shuffleTimerRef.current = window.setTimeout(() => setShuffling(false), 380);
    onToast('重新洗牌完成！选一张新的幸运金卡吧！');
  };

  return (
    <div
      ref={rootRef}
      className="v2-mn-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="庄园幸运翻牌"
      data-v2-screen="manor_flip_card"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-mn-shell v2-mn-shell--flip">
        <div className="v2-mn-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-mn-ribbon-img"
          />
          <h2 className="v2-mn-ribbon-title">庄园幸运翻牌</h2>
        </div>

        <button
          type="button"
          className="v2-mn-close-btn"
          aria-label="关闭庄园幸运翻牌"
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
            className="v2-mn-close-img"
          />
        </button>

        <div className="v2-mn-board" style={getSunnyTile9SliceStyle(24, 18)}>
          <div className="v2-mn-topbar">
            <div className="v2-mn-top-left">
              <span className="v2-mn-sec-title">3×3 阳光幸运翻牌 · 翻出惊喜好礼</span>
            </div>
            <div className="v2-mn-top-right">
              <span className="v2-mn-curr-chip">
                <img
                  src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                  alt=""
                  className="v2-mn-curr-ic"
                />
                <strong>{save.pearls.toLocaleString()}</strong>
              </span>
            </div>
          </div>

          <div className="v2-mn-flip-layout">
            {/* Left: 3×3 Sunny Golden Card Grid */}
            <div className="v2-mn-deck-panel" style={getSunnyTile9SliceStyle(14, 10)}>
              <div className="v2-mn-card-grid">
                {CARD_SLOTS.map((slotIdx) => {
                  const revealed = prizeBySlot.get(slotIdx) ?? null;
                  const isFlipped = Boolean(revealed);
                  return (
                    <button
                      key={slotIdx}
                      type="button"
                      disabled={isFlipped || todayLeft <= 0}
                      className={`v2-mn-card-slot${isFlipped ? ' v2-mn-card-slot--flipped' : ''}${shuffling ? ' v2-mn-card-slot--shuffling' : ''}`}
                      aria-label={
                        revealed
                          ? `第 ${slotIdx + 1} 张牌：${revealed.label} ${revealed.amountText}`
                          : `翻开第 ${slotIdx + 1} 张幸运牌`
                      }
                      data-v2-mn-card={slotIdx}
                      onClick={() => handleFlipCard(slotIdx)}
                    >
                      <div className="v2-mn-card-inner">
                        <div className="v2-mn-card-face">
                          <GoldenCardBackSvg />
                        </div>

                        <div
                          className={`v2-mn-card-face v2-mn-card-front${revealed?.jackpot ? ' v2-mn-card-front--jackpot' : ''}`}
                          style={getSunnyTile9SliceStyle(10, 6)}
                        >
                          {revealed && (
                            <>
                              <img
                                src={assetUrl(revealed.iconPath)}
                                alt={revealed.label}
                                className="v2-mn-card-prize-ic"
                              />
                              <span className="v2-mn-card-prize-amt">{revealed.amountText}</span>
                              <span className="v2-mn-card-prize-lbl">{revealed.label}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right: 2014 Rules, Counters, Latest Prize & Reshuffle */}
            <div className="v2-mn-flip-side" style={getSunnyTile9SliceStyle(14, 10)}>
              <div className="v2-mn-rules-box">
                <span className="v2-mn-rules-title">玩法说明</span>
                <ol className="v2-mn-rules-list">
                  <li>点击左侧任意金卡，立即翻出藏在后面的奖励。</li>
                  <li>
                    {authoritativeAction?.enabled
                      ? '奖池包含海量首宠成长经验与惊喜经验甜甜圈。'
                      : '奖池包含闪亮珍珠、经验甜甜圈与高级精灵球。'}
                  </li>
                  <li>今日还有剩余次数时，可随时点击「重新洗牌」。</li>
                </ol>
              </div>

              <div className="v2-mn-flip-counters">
                <div className="v2-mn-counter-tile">
                  <span className="v2-mn-counter-lbl">今日剩余</span>
                  <strong className="v2-mn-counter-num">{todayLeft} 次</strong>
                </div>
                <div className="v2-mn-counter-tile">
                  <span className="v2-mn-counter-lbl">本轮已翻</span>
                  <strong className="v2-mn-counter-num">{flippedIndices.length} / 9</strong>
                </div>
              </div>

              <div className="v2-mn-flip-result">
                {lastPrize ? (
                  <>
                    <img
                      src={assetUrl(lastPrize.iconPath)}
                      alt={lastPrize.label}
                      className="v2-mn-flip-result-ic"
                    />
                    <div className="v2-mn-flip-result-text">
                      <strong>
                        {lastPrize.jackpot ? '✦ 大奖！' : '获得 '}
                        {lastPrize.label} {lastPrize.amountText}
                      </strong>
                      <span>已自动收入你的行囊，快继续翻牌吧！</span>
                    </div>
                  </>
                ) : (
                  <div className="v2-mn-flip-result-text">
                    <strong>幸运金卡已就位！</strong>
                    <span>
                      {todayLeft > 0
                        ? '挑一张眼缘最好的金卡翻开，看看今天手气吧！'
                        : '今日翻牌次数已用完，明天再来试试手气吧！'}
                    </span>
                  </div>
                )}
              </div>

              <div className="v2-mn-flip-actions">
                {todayLeft > 0 ? (
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    label="重新洗牌"
                    disabled={flippedIndices.length === 0 || shuffling}
                    className="v2-mn-cta-pair"
                    dataAttrs={{ 'data-v2-mn-reshuffle': 'true' }}
                    onClick={handleReshuffle}
                  />
                ) : (
                  <span className="v2-mn-done-seal">✓ 今日翻牌次数已用完</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ManorFlipCardV2;
