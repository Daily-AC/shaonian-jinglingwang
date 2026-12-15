/**
 * Clean-Room V2 Dream Tower (`梦幻之塔` — Instructor 阿伦).
 *
 * Faithful 2014 3-column composition aligned with `dream_tower_official_2218699074_2.jpg`
 * and `docs/v2-art-bible.md`:
 *   - Left: Instructor `阿伦` + `昨日十万经验幸运榜` + `领走累计经验` cash-out action
 *   - Center: 8-wedge golden roulette SVG (`EXP +10万` ×2, `直接晋级` ×2, `水龙试炼` ×2, `守塔精锐` ×2)
 *     with interactive red-ball pull lever, GSAP deceleration + tick SFX, and bottom 6-digit
 *     blue LED digital odometer (`目前累计经验`)
 *   - Right: 7-floor stylized Chinese pagoda (`第七层`..`第一层`) with slanted green `已通过`
 *     stamps and trainer avatar perched on the active floor
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { addExp } from '../../engine/core.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import { getV2QualityState } from '../runtime/qualityManager.ts';
import {
  ActionPlateButton,
  ElementOrbBadge,
  getSunnyTile9SliceStyle,
} from '../postbattle/OpticalSprite.tsx';
import {
  cloneV2Save,
  getV2CostumeBonus,
} from '../runtime/v2SaveKernel.ts';
import {
  buildDreamTowerBattlePayload,
  DREAM_TOWER_FLOOR_NAMES,
  DREAM_TOWER_LUCKY_WINNERS,
  DREAM_TOWER_WEDGES,
  getAlivePartySprites,
  getArenaBaseLevel,
  getDreamTowerFloorBonusExp,
  type BattleCenterModalProps,
  type DreamTowerWedgeDef,
} from './battleCenterPresets.ts';
import './BattleCenterV2.css';

const WHEEL_CX = 180;
const WHEEL_CY = 180;
const WHEEL_R = 148;
const WEDGE_COUNT = DREAM_TOWER_WEDGES.length;
const WEDGE_SPAN = 360 / WEDGE_COUNT; // 45 deg
const ODOMETER_MAX = 999999;

function polarXY(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function buildWedgePath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const s = polarXY(cx, cy, r, startDeg);
  const e = polarXY(cx, cy, r, endDeg);
  return `M ${cx} ${cy} L ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 0 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)} Z`;
}

function pickWeightedDreamWedge(): number {
  const total = DREAM_TOWER_WEDGES.reduce((sum, w) => sum + w.weight, 0);
  let r = Math.random() * total;
  for (let i = 0; i < DREAM_TOWER_WEDGES.length; i += 1) {
    r -= DREAM_TOWER_WEDGES[i]!.weight;
    if (r <= 0) return i;
  }
  return 0;
}

const RIM_BULB_ANGLES = Array.from({ length: 12 }, (_, idx) => idx * 30 - 90);
const PAGODA_FLOORS_DESC = [7, 6, 5, 4, 3, 2, 1] as const;

export const DreamTowerV2: React.FC<BattleCenterModalProps> = ({
  save,
  onUpdateSave,
  onLaunchBattle,
  onRequireHeal,
  onClose,
  onToast,
  onRewardCelebration,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const wheelGroupRef = useRef<SVGGElement | null>(null);
  const leverKnobRef = useRef<HTMLDivElement | null>(null);
  const wheelRotRef = useRef<number>(0);
  const spinTweenRef = useRef<gsap.core.Tween | null>(null);
  const leverTlRef = useRef<gsap.core.Timeline | null>(null);
  const odoTweenRef = useRef<gsap.core.Tween | null>(null);
  const odoValRef = useRef<{ value: number }>({
    value: Math.max(0, Math.floor(Number(save.flags.v2DreamTowerBankExp ?? 0))),
  });

  const currentFloor = Math.max(
    1,
    Math.min(7, Math.floor(Number(save.flags.v2DreamTowerFloor ?? save.flags.towerFloor ?? 1))),
  );
  const bankExp = Math.max(0, Math.floor(Number(save.flags.v2DreamTowerBankExp ?? 0)));
  const clearCount = Math.max(0, Math.floor(Number(save.flags.v2DreamTowerClears ?? 0)));

  const [spinning, setSpinning] = useState(false);
  const [displayExp, setDisplayExp] = useState<number>(bankExp);
  const [pendingTrial, setPendingTrial] = useState<DreamTowerWedgeDef | null>(null);
  const [statusLine, setStatusLine] = useState<string>('拉动红色拉杆或点击「开始」，转动梦幻大轮盘！');
  const [stampFlashFloor, setStampFlashFloor] = useState<number | null>(null);

  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-bc-dream-tower-esc', true, onClose, 78);

  useEffect(() => {
    try {
      audio.playSfx('pageFlip');
    } catch {
      // ignore audio unlock edge
    }
    return () => {
      spinTweenRef.current?.kill();
      leverTlRef.current?.kill();
      odoTweenRef.current?.kill();
    };
  }, []);

  // Animate 6-digit blue digital odometer smoothly whenever banked EXP updates
  useEffect(() => {
    odoTweenRef.current?.kill();
    const reduced = getV2QualityState().reducedMotionActive;
    if (reduced) {
      odoValRef.current.value = bankExp;
      setDisplayExp(bankExp);
      return;
    }
    odoTweenRef.current = gsap.to(odoValRef.current, {
      value: bankExp,
      duration: 0.72,
      ease: 'power2.out',
      onUpdate: () => setDisplayExp(Math.round(odoValRef.current.value)),
    });
  }, [bankExp]);

  const aliveParty = useMemo(() => getAlivePartySprites(save), [save]);
  const baseLv = useMemo(() => getArenaBaseLevel(save), [save]);
  const floorTrialLv = Math.max(14, Math.min(100, baseLv - 3 + currentFloor * 2));
  const trainerHeadAsset =
    save.gender === 'F'
      ? './assets/v2/onboarding/trainer_girl_v2.png'
      : './assets/v2/onboarding/trainer_boy_v2.png';

  const odometerDigits = useMemo(() => {
    const clamped = Math.min(ODOMETER_MAX, Math.max(0, Math.floor(displayExp)));
    return String(clamped).padStart(6, '0').split('');
  }, [displayExp]);

  const triggerStampFlash = (floor: number) => {
    setStampFlashFloor(floor);
    window.setTimeout(() => {
      setStampFlashFloor((cur) => (cur === floor ? null : cur));
    }, 950);
  };

  const resolveWedgeLanding = (wedge: DreamTowerWedgeDef) => {
    if (wedge.kind === 'exp_100k') {
      const jackpotExp = 100000;
      onUpdateSave((prev) => {
        const next = cloneV2Save(prev);
        const curBank = Math.max(0, Math.floor(Number(next.flags.v2DreamTowerBankExp ?? 0)));
        next.flags.v2DreamTowerBankExp = curBank + jackpotExp;
        return next;
      });
      try {
        audio.playSfx('rouletteWin');
      } catch {
        // ignore
      }
      setPendingTrial(null);
      setStatusLine('超级幸运！抽中【EXP +10万】大奖，已存入累计经验池！');
      if (onRewardCelebration) {
        onRewardCelebration({
          heading: '抽中十万经验大奖！',
          subtitle: '阿伦教官为你的好运喝彩！十万经验已存入梦幻之塔累计经验，随时可领走分给队伍！',
          items: [
            {
              kind: 'gift',
              label: '梦幻之塔累计经验',
              amountText: '+100,000',
              iconPath: './assets/v2/overworld/icon_top_events.png',
            },
          ],
        });
      } else {
        onToast('恭喜抽中【EXP +10万】超级大奖！已存入梦幻之塔累计经验！');
      }
      return;
    }

    if (wedge.kind === 'advance') {
      const floorExp = getDreamTowerFloorBonusExp(currentFloor);
      if (currentFloor >= 7) {
        const summitExp = 50000;
        const summitPearls = 8000;
        const summitRep = 60;
        onUpdateSave((prev) => {
          const next = cloneV2Save(prev);
          const curBank = Math.max(0, Math.floor(Number(next.flags.v2DreamTowerBankExp ?? 0)));
          const prevClears = Math.max(0, Math.floor(Number(next.flags.v2DreamTowerClears ?? 0)));
          next.flags.v2DreamTowerBankExp = curBank + summitExp;
          next.flags.v2DreamTowerFloor = 1;
          next.flags.v2DreamTowerClears = prevClears + 1;
          next.pearls += summitPearls;
          next.reputation += summitRep;
          return next;
        });
        triggerStampFlash(7);
        try {
          audio.playSfx('victoryFanfare');
        } catch {
          // ignore
        }
        setPendingTrial(null);
        setStatusLine('恭喜登顶梦幻之塔第七层！已重置至第一层开启新一轮挑战！');
        if (onRewardCelebration) {
          onRewardCelebration({
            heading: '梦幻之塔登顶通关！',
            subtitle: '你已成功突破全部七层塔关！塔层已重置，随时开启下一轮冲刺！',
            items: [
              { kind: 'pearl', label: '通关奖金', amountText: `+${summitPearls.toLocaleString()}` },
              {
                kind: 'gift',
                label: '登顶累计经验',
                amountText: `+${summitExp.toLocaleString()}`,
              },
              { kind: 'badge', label: '训练师声望', amountText: `+${summitRep}` },
            ],
          });
        } else {
          onToast('梦幻之塔第七层登顶通关！获得 8,000 珍珠与 50,000 累计经验！');
        }
      } else {
        const clearedFloor = currentFloor;
        const nextFloor = currentFloor + 1;
        onUpdateSave((prev) => {
          const next = cloneV2Save(prev);
          const curBank = Math.max(0, Math.floor(Number(next.flags.v2DreamTowerBankExp ?? 0)));
          next.flags.v2DreamTowerFloor = nextFloor;
          next.flags.v2DreamTowerBankExp = curBank + floorExp;
          return next;
        });
        triggerStampFlash(clearedFloor);
        try {
          audio.playSfx('badge');
        } catch {
          // ignore
        }
        setPendingTrial(null);
        setStatusLine(
          `直接晋级！${DREAM_TOWER_FLOOR_NAMES[clearedFloor - 1]}盖上「已通过」印章，迈向${DREAM_TOWER_FLOOR_NAMES[nextFloor - 1]}！`,
        );
        onToast(
          `幸运直接晋级！闯过${DREAM_TOWER_FLOOR_NAMES[clearedFloor - 1]}，累计经验 +${floorExp.toLocaleString()}！`,
        );
      }
      return;
    }

    // Battle trial wedge (`water_dragon` | `guardian`)
    try {
      audio.playSfx('turnBanner');
    } catch {
      // ignore
    }
    setPendingTrial(wedge);
    setStatusLine(
      `转中【${wedge.label}】！击败${DREAM_TOWER_FLOOR_NAMES[currentFloor - 1]}守卫即可晋级并赢取经验！`,
    );
  };

  const handleSpin = () => {
    if (spinning) return;
    setSpinning(true);
    setPendingTrial(null);
    setStatusLine('轮盘高速旋转中……祝你转中十万经验！');

    const reduced = getV2QualityState().reducedMotionActive;
    const targetIdx = pickWeightedDreamWedge();
    const targetWedge = DREAM_TOWER_WEDGES[targetIdx]!;

    // Pull red lever down and spring back
    if (leverKnobRef.current) {
      leverTlRef.current?.kill();
      leverTlRef.current = gsap.timeline();
      leverTlRef.current
        .to(leverKnobRef.current, { y: 40, duration: reduced ? 0.08 : 0.16, ease: 'power2.in' })
        .to(leverKnobRef.current, {
          y: 0,
          duration: reduced ? 0.14 : 0.48,
          ease: 'elastic.out(1, 0.45)',
        });
    }

    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }

    const targetMod = (360 - targetIdx * WEDGE_SPAN) % 360;
    const curMod = ((wheelRotRef.current % 360) + 360) % 360;
    const deltaMod = (targetMod - curMod + 360) % 360;
    const extraTurns = reduced ? 2 : 5;
    const finalAngle = wheelRotRef.current + extraTurns * 360 + (deltaMod === 0 ? 360 : deltaMod);

    const animState = { rot: wheelRotRef.current };
    let lastTickSlot = Math.floor(wheelRotRef.current / WEDGE_SPAN);

    spinTweenRef.current?.kill();
    spinTweenRef.current = gsap.to(animState, {
      rot: finalAngle,
      duration: reduced ? 0.75 : 3.25,
      ease: 'power4.out',
      onUpdate: () => {
        wheelRotRef.current = animState.rot;
        if (wheelGroupRef.current) {
          wheelGroupRef.current.setAttribute(
            'transform',
            `rotate(${animState.rot.toFixed(2)} ${WHEEL_CX} ${WHEEL_CY})`,
          );
        }
        const slotNow = Math.floor(animState.rot / WEDGE_SPAN);
        if (slotNow !== lastTickSlot) {
          lastTickSlot = slotNow;
          try {
            audio.playSfx('rouletteTick');
          } catch {
            // ignore
          }
        }
      },
      onComplete: () => {
        wheelRotRef.current = finalAngle;
        if (wheelGroupRef.current) {
          wheelGroupRef.current.setAttribute(
            'transform',
            `rotate(${finalAngle.toFixed(2)} ${WHEEL_CX} ${WHEEL_CY})`,
          );
        }
        setSpinning(false);
        resolveWedgeLanding(targetWedge);
      },
    });
  };

  const handleLaunchTrialBattle = () => {
    if (!pendingTrial || spinning) return;
    if (aliveParty.length === 0) {
      try {
        audio.playSfx('errorBuzz');
      } catch {
        // ignore
      }
      onToast('请先在治疗仪回复精灵体力！');
      onRequireHeal?.();
      return;
    }
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    const payload = buildDreamTowerBattlePayload(save, currentFloor, pendingTrial);
    onLaunchBattle(payload);
  };

  const handleClaimBankExp = () => {
    if (bankExp <= 0 || spinning) return;
    if (save.party.length === 0) {
      onToast('随身背包里还没有可领取经验的精灵哦！');
      return;
    }
    const claimedTotal = bankExp;
    const previewSave = cloneV2Save(save);
    const previewBonus = getV2CostumeBonus(previewSave);
    const previewTargets = previewSave.party.filter((p) => p.hp > 0);
    const previewRecipients = previewTargets.length > 0 ? previewTargets : previewSave.party;
    const previewPerPet = Math.max(1, Math.floor(claimedTotal / Math.max(1, previewRecipients.length)));
    const leveledNames: string[] = [];
    for (const pet of previewRecipients) {
      const gain = addExp(pet, previewPerPet, previewBonus);
      if (gain) {
        leveledNames.push(`${pet.nickname || getSpecies(pet.speciesId).name} Lv.${gain.toLevel}`);
      }
    }

    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      const pool = Math.max(0, Math.floor(Number(next.flags.v2DreamTowerBankExp ?? 0)));
      if (pool <= 0 || next.party.length === 0) return prev;
      const bonus = getV2CostumeBonus(next);
      const targets = next.party.filter((p) => p.hp > 0);
      const recipients = targets.length > 0 ? targets : next.party;
      const perPet = Math.max(1, Math.floor(pool / recipients.length));
      for (const pet of recipients) {
        addExp(pet, perPet, bonus);
      }
      next.flags.v2DreamTowerBankExp = 0;
      return next;
    });

    try {
      audio.playSfx(leveledNames.length > 0 ? 'levelUp' : 'coin');
    } catch {
      // ignore
    }

    const summarySub =
      leveledNames.length > 0
        ? `累计经验已平分给队伍！升级伙伴：${leveledNames.slice(0, 3).join('、')}`
        : `已将 ${claimedTotal.toLocaleString()} 点梦幻之塔累计经验平分给全队精灵！`;
    setStatusLine('累计经验已全部领走并注入随身队伍！');

    if (onRewardCelebration) {
      onRewardCelebration({
        heading: '领取累计经验成功！',
        subtitle: summarySub,
        items: [
          {
            kind: 'gift',
            label: '队伍共享经验',
            amountText: `+${claimedTotal.toLocaleString()}`,
            iconPath: './assets/v2/overworld/icon_top_events.png',
          },
        ],
      });
    } else {
      onToast(summarySub);
    }
  };

  return (
    <div
      ref={rootRef}
      className="v2-bc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="梦幻之塔"
      data-v2-screen="dream_tower"
      onClick={(e) => {
        if (e.target === e.currentTarget && !spinning) onClose();
      }}
    >
      <div className="v2-bc-shell v2-bc-shell--dream">
        {/* Top Sculpted Sunny Ribbon */}
        <div className="v2-bc-ribbon" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-bc-ribbon-img"
          />
          <h2 className="v2-bc-ribbon-title">梦幻之塔</h2>
        </div>

        {/* Close Medallion at exact L1 geometry corner */}
        <button
          type="button"
          className="v2-bc-close-btn"
          aria-label="关闭梦幻之塔"
          data-v2-autofocus="true"
          disabled={spinning}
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
            className="v2-bc-close-img"
          />
        </button>

        {/* Sunlit 9-Slice Main Board */}
        <div className="v2-bc-board v2-bc-board--dream" style={getSunnyTile9SliceStyle(24, 18)}>
          <div className="v2-bc-dt-grid">
            {/* ==================== LEFT COLUMN: 阿伦 + 幸运榜 + 领走经验 ==================== */}
            <div className="v2-bc-dt-left">
              <div className="v2-bc-dt-npc-card" style={getSunnyTile9SliceStyle(12, 8)}>
                <div className="v2-bc-dt-npc-stage">
                  <div className="v2-bc-sun-halo" aria-hidden="true" />
                  <img
                    src={assetUrl('./assets/npcs/allen.png')}
                    alt="闯塔教官 阿伦"
                    className="v2-bc-dt-allen-img v2-bc-breathe"
                    onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                  />
                </div>
                <span className="v2-bc-npc-tag">闯塔教官 · 阿伦</span>
              </div>

              <div className="v2-bc-dt-lucky" style={getSunnyTile9SliceStyle(10, 7)}>
                <div className="v2-bc-dt-lucky-head">
                  <span>昨日</span>
                  <strong>十万经验</strong>
                  <span>幸运榜</span>
                </div>
                <ul className="v2-bc-dt-lucky-list">
                  {DREAM_TOWER_LUCKY_WINNERS.map((winner) => (
                    <li key={winner} className="v2-bc-dt-lucky-item">
                      {winner}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="v2-bc-dt-cashout">
                {bankExp > 0 ? (
                  <ActionPlateButton
                    tone="sapphire"
                    size="sm"
                    className="v2-bc-dt-claim-btn"
                    label="领走累计经验"
                    disabled={spinning}
                    dataAttrs={{ 'data-v2-dt-claim-exp': 'true' }}
                    onClick={handleClaimBankExp}
                  />
                ) : (
                  <div className="v2-bc-dt-hint-pill">累计经验随时可领走</div>
                )}
              </div>
            </div>

            {/* ==================== CENTER COLUMN: 8格金色大轮盘 + 红球拉杆 + 6位蓝色经验计 ==================== */}
            <div className="v2-bc-dt-center">
              <div className="v2-bc-dt-wheel-stage">
                {/* Iconic Red-Ball Pull Lever on the left of the wheel */}
                <button
                  type="button"
                  className={`v2-bc-dt-lever-btn${spinning ? ' v2-bc-dt-lever-btn--busy' : ''}`}
                  aria-label="拉动红色拉杆启动梦幻大轮盘"
                  disabled={spinning}
                  data-v2-dt-lever="true"
                  onClick={handleSpin}
                >
                  <span className="v2-bc-dt-lever-bracket" aria-hidden="true">
                    <span className="v2-bc-dt-lever-slot" />
                  </span>
                  <div ref={leverKnobRef} className="v2-bc-dt-lever-handle" aria-hidden="true">
                    <span className="v2-bc-dt-lever-ball" />
                    <span className="v2-bc-dt-lever-rod" />
                  </div>
                </button>

                {/* 8-Wedge Golden Roulette SVG */}
                <div className="v2-bc-dt-wheel-wrap">
                  <svg
                    width="306"
                    height="306"
                    viewBox="0 0 360 360"
                    role="img"
                    aria-label="梦幻之塔八格金色转盘"
                    className="v2-bc-dt-wheel-svg"
                  >
                    <defs>
                      <radialGradient id="v2BcWheelRim" cx="35%" cy="22%" r="78%">
                        <stop offset="0%" stopColor="#FFE98A" />
                        <stop offset="52%" stopColor="#E68A1E" />
                        <stop offset="100%" stopColor="#8E3D07" />
                      </radialGradient>
                      <radialGradient id="v2BcHubGold" cx="38%" cy="26%" r="72%">
                        <stop offset="0%" stopColor="#FFF7BE" />
                        <stop offset="48%" stopColor="#F59E0B" />
                        <stop offset="100%" stopColor="#9A3412" />
                      </radialGradient>
                      <radialGradient id="v2BcHubInner" cx="40%" cy="28%" r="75%">
                        <stop offset="0%" stopColor="#B45309" />
                        <stop offset="100%" stopColor="#5C2006" />
                      </radialGradient>
                    </defs>

                    {/* Outer Beveled Golden Wheel Rim */}
                    <circle
                      cx={WHEEL_CX}
                      cy={WHEEL_CY}
                      r={172}
                      fill="url(#v2BcWheelRim)"
                      stroke="#3E1F0D"
                      strokeWidth="5"
                    />
                    <circle
                      cx={WHEEL_CX}
                      cy={WHEEL_CY}
                      r={154}
                      fill="#7A3208"
                      stroke="#FFE599"
                      strokeWidth="2.5"
                    />

                    {/* 12 Carnival Rim Light Bulbs */}
                    {RIM_BULB_ANGLES.map((deg, idx) => {
                      const pt = polarXY(WHEEL_CX, WHEEL_CY, 163, deg);
                      return (
                        <circle
                          key={deg}
                          cx={pt.x}
                          cy={pt.y}
                          r={4.8}
                          fill={idx % 2 === 0 ? '#FFFDF0' : '#FFE066'}
                          stroke="#8C3B08"
                          strokeWidth="1.6"
                        />
                      );
                    })}

                    {/* Rotating 8-Wedge Disc */}
                    <g ref={wheelGroupRef} transform={`rotate(0 ${WHEEL_CX} ${WHEEL_CY})`}>
                      {DREAM_TOWER_WEDGES.map((wedge, idx) => {
                        const centerDeg = idx * WEDGE_SPAN - 90;
                        const startDeg = centerDeg - WEDGE_SPAN / 2;
                        const endDeg = centerDeg + WEDGE_SPAN / 2;
                        const pathD = buildWedgePath(WHEEL_CX, WHEEL_CY, WHEEL_R, startDeg, endDeg);
                        const rotTransform = `rotate(${idx * WEDGE_SPAN} ${WHEEL_CX} ${WHEEL_CY})`;
                        const leadSp = wedge.previewSpecies[0];

                        return (
                          <g key={wedge.id}>
                            <path
                              d={pathD}
                              fill={wedge.fill}
                              stroke="#6B2B08"
                              strokeWidth="3.2"
                              strokeLinejoin="round"
                            />
                            <g transform={rotTransform}>
                              {wedge.kind === 'exp_100k' && (
                                <g transform={`translate(${WHEEL_CX}, 78)`}>
                                  <text
                                    x="0"
                                    y="-4"
                                    textAnchor="middle"
                                    fontSize="24"
                                    fontWeight="900"
                                    fill="#0284C7"
                                    stroke="#FFFFFF"
                                    strokeWidth="5"
                                    paintOrder="stroke"
                                  >
                                    EXP
                                  </text>
                                  <text
                                    x="0"
                                    y="20"
                                    textAnchor="middle"
                                    fontSize="18"
                                    fontWeight="900"
                                    fill="#0369A1"
                                    stroke="#FFFFFF"
                                    strokeWidth="4.5"
                                    paintOrder="stroke"
                                  >
                                    +10万
                                  </text>
                                </g>
                              )}

                              {wedge.kind === 'advance' && (
                                <g transform={`translate(${WHEEL_CX}, 80)`}>
                                  {/* Iconic Portal Doorway + Green Upward Jump Arrow */}
                                  <path
                                    d="M -20 18 V -8 A 20 20 0 0 1 20 -8 V 18 Z"
                                    fill="#C2410C"
                                    stroke="#3E1F0D"
                                    strokeWidth="3"
                                  />
                                  <path
                                    d="M -12 18 V -4 A 12 12 0 0 1 12 -4 V 18 Z"
                                    fill="#2A1B12"
                                  />
                                  <path
                                    d="M -4 14 Q 10 8 10 -6 L 20 -6 L 5 -22 L -9 -6 L 1 -6 Q 1 4 -8 10 Z"
                                    fill="#4ADE80"
                                    stroke="#14532D"
                                    strokeWidth="2.4"
                                    strokeLinejoin="round"
                                  />
                                  <text
                                    x="0"
                                    y="32"
                                    textAnchor="middle"
                                    fontSize="11.5"
                                    fontWeight="900"
                                    fill="#14532D"
                                    stroke="#FFFDF0"
                                    strokeWidth="3"
                                    paintOrder="stroke"
                                  >
                                    直接晋级
                                  </text>
                                </g>
                              )}

                              {(wedge.kind === 'water_dragon' || wedge.kind === 'guardian') && leadSp && (
                                <g transform={`translate(${WHEEL_CX}, 78)`}>
                                  <image
                                    href={assetUrl(getSpriteAssetPath(leadSp))}
                                    x="-30"
                                    y="-34"
                                    width="60"
                                    height="60"
                                    preserveAspectRatio="xMidYMid meet"
                                  />
                                  <text
                                    x="0"
                                    y="34"
                                    textAnchor="middle"
                                    fontSize="11.5"
                                    fontWeight="900"
                                    fill={wedge.kind === 'water_dragon' ? '#9A3412' : '#4C1D95'}
                                    stroke="#FFFDF0"
                                    strokeWidth="3.2"
                                    paintOrder="stroke"
                                  >
                                    {wedge.label}
                                  </text>
                                </g>
                              )}
                            </g>
                          </g>
                        );
                      })}
                    </g>

                    {/* Fixed Central Medallion + Iconic Upward Pointer Spike */}
                    <g
                      className={`v2-bc-dt-hub${spinning ? ' v2-bc-dt-hub--busy' : ''}`}
                      role="button"
                      tabIndex={spinning ? -1 : 0}
                      aria-label={spinning ? '轮盘旋转中' : '点击开始转动梦幻之塔轮盘'}
                      data-v2-dt-spin="true"
                      onClick={handleSpin}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && !spinning) {
                          e.preventDefault();
                          handleSpin();
                        }
                      }}
                    >
                      {/* Upward Pointer Spike pointing cleanly into 12 o'clock wedge */}
                      <polygon
                        points="180,90 164,136 196,136"
                        fill="#FFE66D"
                        stroke="#5C2006"
                        strokeWidth="4.2"
                        strokeLinejoin="round"
                      />
                      <polygon points="180,101 171,131 189,131" fill="#FFFDF0" opacity="0.72" />

                      <circle
                        cx={WHEEL_CX}
                        cy={WHEEL_CY}
                        r={52}
                        fill="url(#v2BcHubGold)"
                        stroke="#3E1F0D"
                        strokeWidth="4.2"
                      />
                      <circle
                        cx={WHEEL_CX}
                        cy={WHEEL_CY}
                        r={43}
                        fill="url(#v2BcHubInner)"
                        stroke="#FFE680"
                        strokeWidth="2.4"
                      />
                      <text
                        x={WHEEL_CX}
                        y={WHEEL_CY + 2}
                        textAnchor="middle"
                        fontSize={spinning ? '21' : '25'}
                        fontWeight="900"
                        fill="#FFE66D"
                        stroke="#3E1F0D"
                        strokeWidth="3.5"
                        paintOrder="stroke"
                      >
                        {spinning ? '旋转中' : '开始'}
                      </text>
                      {/* 3 Classic Brass Studs below hub label */}
                      <circle cx={WHEEL_CX - 16} cy={WHEEL_CY + 22} r="4.5" fill="#FBBF24" stroke="#3E1F0D" strokeWidth="1.6" />
                      <circle cx={WHEEL_CX} cy={WHEEL_CY + 22} r="4.5" fill="#FBBF24" stroke="#3E1F0D" strokeWidth="1.6" />
                      <circle cx={WHEEL_CX + 16} cy={WHEEL_CY + 22} r="4.5" fill="#FBBF24" stroke="#3E1F0D" strokeWidth="1.6" />
                    </g>
                  </svg>
                </div>
              </div>

              {/* Dynamic Status Strip OR Guardian Trial Launch Bar */}
              {pendingTrial ? (
                <div className="v2-bc-dt-trial-bar" style={getSunnyTile9SliceStyle(10, 7)}>
                  <div className="v2-bc-dt-trial-info">
                    <div className="v2-bc-dt-trial-sprites">
                      {pendingTrial.previewSpecies.map((sid) => (
                        <img
                          key={sid}
                          src={assetUrl(getSpriteAssetPath(sid))}
                          alt={getSpecies(sid).name}
                          className="v2-bc-dt-trial-thumb"
                          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                        />
                      ))}
                    </div>
                    <div className="v2-bc-dt-trial-meta">
                      <div className="v2-bc-dt-trial-head">
                        <strong>{pendingTrial.label}</strong>
                        <span className="v2-bc-lv-chip">Lv.{floorTrialLv}</span>
                        {pendingTrial.previewSpecies[0] && (
                          <ElementOrbBadge
                            element={getSpecies(pendingTrial.previewSpecies[0]).types[0]}
                            size={20}
                          />
                        )}
                      </div>
                      <span className="v2-bc-dt-trial-sub">
                        击败{DREAM_TOWER_FLOOR_NAMES[currentFloor - 1]}守卫，赢取晋级印章！
                      </span>
                    </div>
                  </div>
                  <div className="v2-bc-dt-trial-actions">
                    <ActionPlateButton
                      tone="gold"
                      size="sm"
                      className="v2-bc-dt-fight-btn"
                      label="进入试炼"
                      dataAttrs={{ 'data-v2-dt-launch-trial': 'true' }}
                      onClick={handleLaunchTrialBattle}
                    />
                  </div>
                </div>
              ) : (
                <div className="v2-bc-dt-status-bar">{statusLine}</div>
              )}

              {/* Bottom 6-Digit Blue Digital Odometer (`目前累计经验`) */}
              <div className="v2-bc-dt-odo" aria-label={`目前累计经验 ${displayExp}`}>
                <div className="v2-bc-dt-odo-label">
                  <span>目前累</span>
                  <span>计经验</span>
                </div>
                <div className="v2-bc-dt-odo-digits">
                  {odometerDigits.map((digit, idx) => (
                    <span key={idx} className="v2-bc-dt-odo-cell">
                      {digit}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* ==================== RIGHT COLUMN: 7-Floor Chinese Pagoda Tower ==================== */}
            <div className="v2-bc-dt-right" style={getSunnyTile9SliceStyle(12, 8)}>
              <div className="v2-bc-dt-tower-head">
                <strong>梦幻七层塔</strong>
                <span className="v2-bc-dt-floor-pill">
                  第 {currentFloor}/7 层{clearCount > 0 ? ` · 通关×${clearCount}` : ''}
                </span>
              </div>

              <div className="v2-bc-pagoda" role="list" aria-label="梦幻之塔七层进度">
                {/* Golden Pagoda Finial Spire */}
                <div className="v2-bc-pagoda-spire" aria-hidden="true">
                  <span className="v2-bc-pagoda-orb" />
                </div>

                {PAGODA_FLOORS_DESC.map((floorNum) => {
                  const isCleared = floorNum < currentFloor;
                  const isCurrent = floorNum === currentFloor;
                  const isFlashing = stampFlashFloor === floorNum;
                  const label = DREAM_TOWER_FLOOR_NAMES[floorNum - 1] ?? `第${floorNum}层`;
                  const widthPct = 56 + (7 - floorNum) * 7.2;

                  return (
                    <div
                      key={floorNum}
                      role="listitem"
                      className={`v2-bc-pagoda-tier${isCurrent ? ' v2-bc-pagoda-tier--current' : ''}${isCleared ? ' v2-bc-pagoda-tier--cleared' : ''}`}
                      style={{ width: `${widthPct.toFixed(1)}%` }}
                    >
                      {/* Sweeping Terracotta-Gold Eave */}
                      <div className="v2-bc-pagoda-eave" aria-hidden="true" />

                      {/* Pagoda Floor Body */}
                      <div className="v2-bc-pagoda-body">
                        <span className="v2-bc-pagoda-name">{label}</span>

                        {isCleared && (
                          <span
                            className={`v2-bc-pass-stamp${isFlashing ? ' v2-bc-pass-stamp--pop' : ''}`}
                          >
                            已通过
                          </span>
                        )}

                        {isCurrent && (
                          <span className="v2-bc-pagoda-hero" aria-label="当前所在层">
                            <img
                              src={assetUrl(trainerHeadAsset)}
                              alt=""
                              className="v2-bc-pagoda-hero-img"
                              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                            />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DreamTowerV2;
