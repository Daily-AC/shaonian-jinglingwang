/**
 * Clean-Room V2 4.2 Trainer Goals, Adventure Guide & Nostalgia Museum (`GoalsAndGuideV2.tsx`).
 *
 * Three sunny storybook modals governed strictly by `docs/v2-art-bible.md`:
 * - `GoalsV2` (`训练师目标`): 10-tier official title ladder (`初来乍到 → 精灵王`),
 *   real live progress across `PLAYER_GOALS`, single & one-click Claim All awarding real pearls/stamps/items
 * - `GuideV2` (`冒险指引`): 4-tab illustrated sunlit handbook (`冒险起步 / 属性口诀 / 捕捉与进化 / 快捷键`)
 * - `MuseumV2` (`时光记忆`): 4-tab 2013–2014 nostalgia archive (`致训练师的信 / 大事记 / 社区摘录 / 趣闻小记`)
 *   with `重温序章` shortcut
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { GoalDef } from '../../data/types.ts';
import { MUSEUM_ARCHIVE } from '../../data/museumArchive.ts';
import { ITEMS, PLAYER_GOALS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch, useV2FocusTrap } from '../runtime/interactionGuards.ts';
import { ActionPlateButton, getSunnyTile9SliceStyle } from '../postbattle/OpticalSprite.tsx';
import { cloneV2Save, type V2SaveState } from '../runtime/v2SaveKernel.ts';
import './PokedexV2.css';

const OFFICIAL_TITLE_LADDER: readonly string[] = [
  '初来乍到',
  '小有名气',
  '超新星',
  '梦想追逐者',
  '独当一面',
  '超级大腕',
  '风云人物',
  '大明星',
  '重量级冠军',
  '精灵王',
];

const PaintedPagePill: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button type="button" className="v2-dx-pill" onClick={onClick}>
    <span className="v2-dx-pill-art" aria-hidden="true">
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
      <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
    </span>
    <span className="v2-dx-pill-txt">{label}</span>
  </button>
);

function getGoalProgress(save: V2SaveState, metric: GoalDef['metric']): number {
  switch (metric) {
    case 'wildCaught':
      return save.stats.wildCaught;
    case 'caughtSpecies':
      return save.caughtSpecies.length;
    case 'badges':
      return save.badges.length;
    case 'battlesWon':
      return save.stats.battlesWon;
    case 'towerBestFloor':
      return save.stats.towerBestFloor;
    case 'tianjiCleared':
      return save.stats.tianjiCleared;
    case 'hotSpringTicks':
      return save.stats.hotSpringTicks;
    case 'evWheelSpins':
      return save.stats.evWheelSpins;
    case 'megaEvolutions':
      return save.stats.megaEvolutions;
    case 'shinyOwned':
      return [...save.party, ...save.storage].filter((s) => s.isShiny).length;
    case 'kingWarTitles':
      return save.stats.kingWarTitles;
  }
}

/* ==================== 1. GoalsV2 (`训练师目标`) ==================== */

export interface GoalsV2Props {
  save: V2SaveState;
  onUpdateSave: (updater: (prev: V2SaveState) => V2SaveState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export const GoalsV2: React.FC<GoalsV2Props> = ({ save, onUpdateSave, onToast, onClose }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [goalPage, setGoalPage] = useState(1);
  useEffect(() => {
    audio.playSfx('pageFlip');
  }, []);
  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-goals-esc', true, onClose, 78);

  const enriched = useMemo(() => {
    return PLAYER_GOALS.map((g) => {
      const current = getGoalProgress(save, g.metric);
      const claimed = Boolean(save.flags[`goal_claimed_${g.id}`]);
      const completed = current >= g.target;
      const claimable = completed && !claimed;
      return { goal: g, current, claimed, completed, claimable };
    }).sort((a, b) => {
      if (a.claimable !== b.claimable) return a.claimable ? -1 : 1;
      if (a.claimed !== b.claimed) return a.claimed ? 1 : -1;
      return b.current / b.goal.target - a.current / a.goal.target;
    });
  }, [save]);

  const completedCount = enriched.filter((e) => e.completed || e.claimed).length;
  const claimableGoals = enriched.filter((e) => e.claimable).map((e) => e.goal);
  const tierIdx =
    save.stats.kingWarTitles > 0
      ? OFFICIAL_TITLE_LADDER.length - 1
      : Math.min(
          OFFICIAL_TITLE_LADDER.length - 1,
          Math.floor((completedCount / Math.max(1, PLAYER_GOALS.length)) * (OFFICIAL_TITLE_LADDER.length - 1)),
        );

  const claimGoals = (targets: GoalDef[]) => {
    if (targets.length === 0) return;
    let pearlsTotal = 0;
    let stampsTotal = 0;
    onUpdateSave((prev) => {
      const next = cloneV2Save(prev);
      for (const g of targets) {
        const key = `goal_claimed_${g.id}`;
        if (next.flags[key] || getGoalProgress(next, g.metric) < g.target) continue;
        next.flags[key] = true;
        next.pearls += g.rewardPearls;
        next.stamps += g.rewardStamps ?? 0;
        pearlsTotal += g.rewardPearls;
        stampsTotal += g.rewardStamps ?? 0;
        if (g.rewardItems) {
          for (const it of g.rewardItems) {
            next.items[it.itemId] = (next.items[it.itemId] ?? 0) + it.count;
          }
        }
      }
      return next;
    });
    audio.playSfx('questUnlock');
    const pSum = pearlsTotal || targets.reduce((a, g) => a + g.rewardPearls, 0);
    const sSum = stampsTotal || targets.reduce((a, g) => a + (g.rewardStamps ?? 0), 0);
    onToast(
      targets.length === 1
        ? `达成目标【${targets[0]!.title}】！获赠 ${pSum.toLocaleString()} 珍珠${sSum > 0 ? ` + ${sSum} 邮票` : ''}！`
        : `一键领取 ${targets.length} 项成长奖励！共获 ${pSum.toLocaleString()} 珍珠${sSum > 0 ? ` + ${sSum} 邮票` : ''}！`,
    );
  };

  return (
    <div
      ref={rootRef}
      className="v2-dx-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="训练师成长目标"
      data-v2-screen="goals"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-dx-shell v2-dx-shell--goals">
        <div className="v2-dx-ribbon-header" aria-hidden="true">
          <img
            src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')}
            alt=""
            className="v2-dx-ribbon-img"
          />
          <h2 className="v2-dx-ribbon-title">训练师成长目标</h2>
        </div>

        <button
          type="button"
          className="v2-dx-close-btn"
          aria-label="关闭训练师目标"
          data-v2-autofocus="true"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img src={assetUrl('./assets/v2/overworld/btn_close_round.png')} alt="" className="v2-dx-close-img" />
        </button>

        <div className="v2-dx-board v2-dx-board--col" style={getSunnyTile9SliceStyle(24, 18)}>
          {/* Official 10-Tier Title Ladder */}
          <div className="v2-dx-ladder-card" style={getSunnyTile9SliceStyle(14, 10)}>
            <div className="v2-dx-ladder-top">
              <div className="v2-dx-ladder-cur">
                <span className="v2-dx-ladder-k">当前荣耀称号</span>
                <strong>{OFFICIAL_TITLE_LADDER[tierIdx]}</strong>
                <span className="v2-dx-ladder-sub">
                  已达成 {completedCount} / {PLAYER_GOALS.length} 项成长目标
                </span>
              </div>
              {claimableGoals.length > 0 && (
                <ActionPlateButton
                  tone="gold"
                  size="sm"
                  label={`一键领取 (${claimableGoals.length})`}
                  dataAttrs={{ 'data-v2-goals-claim-all': 'true' }}
                  onClick={() => claimGoals(claimableGoals)}
                />
              )}
            </div>
            <div className="v2-dx-ladder-grid">
              {OFFICIAL_TITLE_LADDER.map((title, idx) => {
                const isCur = idx === tierIdx;
                const isDone = idx < tierIdx;
                const isLocked = idx > tierIdx;
                return (
                  <div
                    key={title}
                    className={`v2-dx-tier-step${isCur ? ' v2-dx-tier-step--cur' : isDone ? ' v2-dx-tier-step--done' : ' v2-dx-tier-step--lock'}`}
                  >
                    <span className="v2-dx-tier-num">{String(idx + 1).padStart(2, '0')}</span>
                    <span className="v2-dx-tier-name">{title}</span>
                    {isLocked && (
                      <svg width="11" height="11" viewBox="0 0 16 16" className="v2-dx-tier-lock-ic" aria-hidden="true">
                        <rect x="3" y="7" width="10" height="7" rx="2" fill="#8f6336" />
                        <path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" fill="none" stroke="#8f6336" strokeWidth="1.8" />
                      </svg>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Paginated Goal Cards (3 per page — generous vertical breathing room + fully visible pager!) */}
          {(() => {
            const perPage = 3;
            const totalPages = Math.max(1, Math.ceil(enriched.length / perPage));
            const curPage = Math.min(goalPage, totalPages);
            const slice = enriched.slice((curPage - 1) * perPage, curPage * perPage);
            return (
              <>
                <div className="v2-dx-goals-list v2-dx-goals-list--paged">
                  {slice.map(({ goal, current, claimed, claimable }) => {
                    const clamped = Math.min(current, goal.target);
                    const pct = Math.round((clamped / Math.max(1, goal.target)) * 100);
                    return (
                      <div
                        key={goal.id}
                        className={`v2-dx-ms-card${claimable ? ' v2-dx-ms-card--ready' : ''}`}
                        style={getSunnyTile9SliceStyle(11, 8)}
                      >
                        <div className="v2-dx-ms-left">
                          <div className="v2-dx-ms-head">
                            <span className="v2-dx-goal-cat">{goal.category}</span>
                            <strong>{goal.title}</strong>
                            <span className="v2-dx-ms-req">
                              {clamped} / {goal.target}
                            </span>
                          </div>
                          <div className="v2-dx-bar-track">
                            <div className="v2-dx-bar-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="v2-dx-ms-rewards">
                            <span className="v2-dx-ms-reward-pill">
                              <img src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')} alt="" className="v2-dx-ms-ic" />
                              {goal.rewardPearls.toLocaleString()} 珍珠
                            </span>
                            {(goal.rewardStamps ?? 0) > 0 && (
                              <span className="v2-dx-ms-reward-pill">
                                <img src={assetUrl('./assets/v2/overworld/icon_stamp_reward.png')} alt="" className="v2-dx-ms-ic" />
                                {goal.rewardStamps} 邮票
                              </span>
                            )}
                            {goal.rewardItems?.map((it) => (
                              <span key={it.itemId} className="v2-dx-ms-reward-pill">
                                {ITEMS[it.itemId]?.name ?? it.itemId} ×{it.count}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="v2-dx-ms-right">
                          {claimed ? (
                            <div className="v2-dx-seal v2-dx-seal--done">
                              <span className="v2-dx-pill-art" aria-hidden="true">
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
                              </span>
                              <span className="v2-dx-seal-txt">✓ 已领取</span>
                            </div>
                          ) : claimable ? (
                            <ActionPlateButton
                              tone="gold"
                              size="sm"
                              label="领取奖励"
                              onClick={() => claimGoals([goal])}
                            />
                          ) : (
                            <div className="v2-dx-seal v2-dx-seal--lock">
                              <span className="v2-dx-pill-art" aria-hidden="true">
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
                                <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
                              </span>
                              <span className="v2-dx-seal-txt">进度 {pct}%</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {totalPages > 1 && (
                  <div className="v2-dx-pager">
                    {curPage > 1 && (
                      <PaintedPagePill
                        label="‹ 上一页"
                        onClick={() => {
                          audio.playSfx('click');
                          setGoalPage((p) => Math.max(1, p - 1));
                        }}
                      />
                    )}
                    <span className="v2-dx-page-info">
                      第 {curPage} / {totalPages} 页
                    </span>
                    {curPage < totalPages && (
                      <PaintedPagePill
                        label="下一页 ›"
                        onClick={() => {
                          audio.playSfx('click');
                          setGoalPage((p) => Math.min(totalPages, p + 1));
                        }}
                      />
                    )}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
};

/* ==================== 2. GuideV2 (`冒险指引`) ==================== */

export interface GuideV2Props {
  tutorialSkipped?: boolean;
  onRestartTutorial?: () => void;
  onClose: () => void;
}

type GuideTabKey = 'start' | 'types' | 'catch' | 'keys';

const GUIDE_CARDS: Record<
  GuideTabKey,
  ReadonlyArray<{ title: string; body: string; tag: string; artPath: string }>
> = {
  start: [
    {
      tag: '探索地图',
      title: '跟着世界罗盘逛遍趣丸岛',
      body: '点击底部大罗盘打开世界地图，从源深镇出发，沿 11 号公路、扇贝镇、蓝星镇一路挑战 6 座道馆与神兽山。',
      artPath: './assets/v2/overworld/hud_world_compass.png',
    },
    {
      tag: '免费回复',
      title: '体力低了去治疗仪满血出发',
      body: '战斗后精灵血量不足时，点击扇贝镇发光的精灵治疗仪或回小屋点击波波熊小床，全队体力与招式 PP 立刻免费回满。',
      artPath: './assets/items/potion_high.png',
    },
    {
      tag: '随身养成',
      title: '精灵背包与小屋工坊随时变强',
      body: '在底部「精灵」里拖拽排兵布阵、切换幼体萌态、替换招式并喂食甜甜圈；在小屋「精灵工坊」精调努力值与品阶皇冠。',
      artPath: './assets/v2/overworld/dock_party.png',
    },
    {
      tag: '主线绘本',
      title: '点击左上角主线横条推进剧情',
      body: '10 章 90 节完整主线全收录，跟随小武、莫老师与艾米丽一步步揭开超进化与极英团背后的秘密。',
      artPath: './assets/v2/overworld/npc_xiaowu_v2.png',
    },
  ],
  types: [
    {
      tag: '核心循环',
      title: '火克草 · 草克水 · 水克火',
      body: '初始三主宠构成最经典的属性克制环，克制攻击造成 2 倍拔群伤害，双属性叠加最高可达 4 倍！',
      artPath: './assets/sprites/huobaotu.png',
    },
    {
      tag: '原版特色',
      title: '7 对属性无效固定扣 1 点血',
      body: '普打鬼、鬼打普、斗打鬼、地打飞、电打地、毒打钢、超打恶在原版规则下均固定造成 1 点保底伤害。',
      artPath: './assets/sprites/xialulu.png',
    },
    {
      tag: '状态免疫',
      title: '天生免疫对应异常状态',
      body: '火系免疫烧伤、草系免疫寄生、毒/钢系免疫中毒、冰系免疫冰冻，善用属性免疫能轻松破解道馆强敌。',
      artPath: './assets/sprites/youyalu.png',
    },
    {
      tag: '先手铁律',
      title: '同速交替先手 + 先制招式优先',
      body: '速度完全相同时不会纯拼随机，而是每回合交替先手；带有先制度的招式（如电光石火）始终抢先出手。',
      artPath: './assets/sprites/boboxiong.png',
    },
  ],
  catch: [
    {
      tag: '收服技巧',
      title: '压低血量 + 异常状态事半功倍',
      body: '野生战斗中把对手压到红血并附加睡眠/麻痹/冰冻状态后，再投出高级球或超级球，捕获成功率大幅飙升；大师球 100% 必中！',
      artPath: './assets/items/ball_master.png',
    },
    {
      tag: '品阶皇冠',
      title: '5 品皇冠觉醒稀有异色形态',
      body: '六项个体天赋均值达到 26 以上即为 5 品皇冠（4 金 + 1 彩冠），解锁暗紫火焰火爆兔等限定异色外观与更强属性。',
      artPath: './assets/items/quality_capsule.png',
    },
    {
      tag: '进化仪式',
      title: '升级自动解锁进化与超进化',
      body: '达到进化等级后在「精灵背包」一键触发进化；满亲密且拥有超进化晶核的主宠还能在超进化仪式中迎来终极蜕变。',
      artPath: './assets/items/mega_core.png',
    },
    {
      tag: '伴生铁律',
      title: '开局伴生主宠永久守护不丢',
      body: '开局领养的主宠不可放入仓库或误删放生，高阶仓库还默认开启「珍稀保护」，牢牢守住你的满级与异色伙伴。',
      artPath: './assets/sprites/huoxintu.png',
    },
  ],
  keys: [
    {
      tag: 'ESC 键',
      title: '层级逃生舱一键退回上一层',
      body: '无论打开图鉴、仓库、技能替换还是确认框，按 ESC 永远只收起最顶层窗口，绝不误退整个游戏。',
      artPath: './assets/v2/overworld/dock_dex.png',
    },
    {
      tag: '鼠标点击',
      title: '大世界自由点地走动与交互',
      body: '在大世界点击地面即可带伙伴走过去，点击场景里带光圈的设施、NPC 或野生明雷精灵即可直接互动开战。',
      artPath: './assets/v2/overworld/hud_avatar_clean.png',
    },
    {
      tag: '悬停预览',
      title: '战斗招式与克制盾牌免心算',
      body: '战斗里鼠标移到技能卡上直接浮现完整说明，卡片右上角的「强 / 弱 / 无」盾牌自动帮你算好克制倍率。',
      artPath: './assets/items/donut_large.png',
    },
    {
      tag: '画质与静音',
      title: '右上角菜单随时切画质与静音',
      body: '右上角「菜单」抽屉内置自动/高清/均衡/省电四档画质与一键静音开关，笔记本外放和低配设备都顺畅。',
      artPath: './assets/v2/overworld/icon_sound_on.png',
    },
  ],
};

export const GuideV2: React.FC<GuideV2Props> = ({
  tutorialSkipped = false,
  onRestartTutorial,
  onClose,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<GuideTabKey>('start');

  useEffect(() => {
    audio.playSfx('pageFlip');
  }, []);
  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-guide-esc', true, onClose, 78);

  return (
    <div
      ref={rootRef}
      className="v2-dx-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="冒险指引手册"
      data-v2-screen="guide"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-dx-shell v2-dx-shell--guide">
        <div className="v2-dx-ribbon-header" aria-hidden="true">
          <img src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')} alt="" className="v2-dx-ribbon-img" />
          <h2 className="v2-dx-ribbon-title">冒险指引手册</h2>
        </div>

        <button
          type="button"
          className="v2-dx-close-btn"
          aria-label="关闭冒险指引"
          data-v2-autofocus="true"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img src={assetUrl('./assets/v2/overworld/btn_close_round.png')} alt="" className="v2-dx-close-img" />
        </button>

        <div className="v2-dx-board v2-dx-board--col" style={getSunnyTile9SliceStyle(24, 18)}>
          <div className="v2-dx-nav-bar">
            <div className="v2-dx-tabs">
              {(
                [
                  { k: 'start', l: '冒险起步' },
                  { k: 'types', l: '属性口诀' },
                  { k: 'catch', l: '捕捉与进化' },
                  { k: 'keys', l: '快捷操作' },
                ] as const
              ).map((t) => (
                <button
                  key={t.k}
                  type="button"
                  className={`v2-dx-pill${tab === t.k ? ' v2-dx-pill--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setTab(t.k);
                  }}
                >
                  <span className="v2-dx-pill-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
                  </span>
                  <span className="v2-dx-pill-txt">{t.l}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="v2-dx-guide-grid">
            {GUIDE_CARDS[tab].map((card) => (
              <div key={card.title} className="v2-dx-guide-card" style={getSunnyTile9SliceStyle(14, 10)}>
                <div className="v2-dx-guide-illu" aria-hidden="true">
                  <img src={assetUrl(card.artPath)} alt="" className="v2-dx-guide-illu-img" />
                </div>
                <div className="v2-dx-guide-copy">
                  <span className="v2-dx-guide-tag">{card.tag}</span>
                  <h3>{card.title}</h3>
                  <p>{card.body}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="v2-dx-footer-cta">
            {tutorialSkipped && onRestartTutorial && (
              <ActionPlateButton
                tone="sapphire"
                size="md"
                label="重新开启教学指引"
                onClick={() => {
                  audio.playSfx('click');
                  onRestartTutorial();
                  onClose();
                }}
              />
            )}
            <ActionPlateButton tone="gold" size="sm" label="我知道啦！" onClick={onClose} />
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 3. MuseumV2 (`时光记忆馆`) ==================== */

export interface MuseumV2Props {
  onReplayPrologue?: () => void;
  onClose: () => void;
}

type MuseumTabKey = 'letter' | 'timeline' | 'memories' | 'trivia';

export const MuseumV2: React.FC<MuseumV2Props> = ({ onReplayPrologue, onClose }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<MuseumTabKey>('letter');

  useEffect(() => {
    audio.playSfx('pageFlip');
  }, []);
  useV2FocusTrap(rootRef, true);
  useV2EscapeHatch('v2-museum-esc', true, onClose, 78);

  return (
    <div
      ref={rootRef}
      className="v2-dx-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="时光记忆馆"
      data-v2-screen="museum"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-dx-shell v2-dx-shell--museum">
        <div className="v2-dx-ribbon-header" aria-hidden="true">
          <img src={assetUrl('./assets/v2/overworld/sunny_arrival_ribbon.png')} alt="" className="v2-dx-ribbon-img" />
          <h2 className="v2-dx-ribbon-title">时光记忆馆</h2>
        </div>

        <button
          type="button"
          className="v2-dx-close-btn"
          aria-label="关闭时光记忆馆"
          data-v2-autofocus="true"
          onClick={() => {
            audio.playSfx('click');
            onClose();
          }}
        >
          <img src={assetUrl('./assets/v2/overworld/btn_close_round.png')} alt="" className="v2-dx-close-img" />
        </button>

        <div className="v2-dx-board v2-dx-board--col" style={getSunnyTile9SliceStyle(24, 18)}>
          <div className="v2-dx-nav-bar">
            <div className="v2-dx-tabs">
              {(
                [
                  { k: 'letter', l: '致训练师的信' },
                  { k: 'timeline', l: '大事记' },
                  { k: 'memories', l: '社区摘录' },
                  { k: 'trivia', l: '趣闻小记' },
                ] as const
              ).map((t) => (
                <button
                  key={t.k}
                  type="button"
                  className={`v2-dx-pill${tab === t.k ? ' v2-dx-pill--active' : ''}`}
                  onClick={() => {
                    audio.playSfx('click');
                    setTab(t.k);
                  }}
                >
                  <span className="v2-dx-pill-art" aria-hidden="true">
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_l.png')} alt="" className="v2-dx-pill-cap" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_m.png')} alt="" className="v2-dx-pill-mid" />
                    <img src={assetUrl('./assets/v2/onboarding/sunny_pill_r.png')} alt="" className="v2-dx-pill-cap" />
                  </span>
                  <span className="v2-dx-pill-txt">{t.l}</span>
                </button>
              ))}
            </div>

            {onReplayPrologue && (
              <ActionPlateButton
                tone="sapphire"
                size="sm"
                label="重温开场序章"
                onClick={() => {
                  audio.playSfx('click');
                  onReplayPrologue();
                }}
              />
            )}
          </div>

          <div className="v2-dx-museum-scroll">
            {tab === 'letter' && (
              <div className="v2-dx-letter-card" style={getSunnyTile9SliceStyle(16, 12)}>
                <div className="v2-dx-letter-quote">「{MUSEUM_ARCHIVE.openingQuote}」</div>
                {MUSEUM_ARCHIVE.letter.map((p, idx) => (
                  <p key={idx} className="v2-dx-letter-p">
                    {p}
                  </p>
                ))}
                <div className="v2-dx-letter-foot">
                  <div className="v2-dx-letter-slogans">
                    {MUSEUM_ARCHIVE.slogans.map((s, idx) => (
                      <div key={idx}>✦ {s}</div>
                    ))}
                  </div>
                  <div className="v2-dx-letter-starters" aria-hidden="true">
                    <img src={assetUrl('./assets/sprites/youyalu.png')} alt="" />
                    <img src={assetUrl('./assets/sprites/huoxintu.png')} alt="" />
                    <img src={assetUrl('./assets/sprites/boboxiong.png')} alt="" />
                  </div>
                </div>
              </div>
            )}

            {tab === 'timeline' && (
              <div className="v2-dx-timeline-list">
                {MUSEUM_ARCHIVE.timeline.map((item) => (
                  <div
                    key={`${item.date}-${item.title}`}
                    className="v2-dx-tl-card"
                    style={getSunnyTile9SliceStyle(12, 9)}
                  >
                    <span className="v2-dx-tl-date">{item.date}</span>
                    <span className="v2-dx-tl-badge">{item.badge}</span>
                    <div className="v2-dx-tl-body">
                      <strong>{item.title}</strong>
                      <p>{item.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {tab === 'memories' && (
              <div className="v2-dx-guide-grid">
                {MUSEUM_ARCHIVE.memories.map((m) => (
                  <div
                    key={m.id}
                    className="v2-dx-guide-card v2-dx-guide-card--memory"
                    style={getSunnyTile9SliceStyle(14, 10)}
                  >
                    <div className="v2-dx-mem-head">
                      <span className="v2-dx-guide-tag">{m.tag}</span>
                      <span className="v2-dx-mem-likes">{m.likes}</span>
                    </div>
                    <p>{m.quote}</p>
                    <div className="v2-dx-mem-src">—— {m.source}</div>
                  </div>
                ))}
              </div>
            )}

            {tab === 'trivia' && (
              <div className="v2-dx-timeline-list">
                {MUSEUM_ARCHIVE.trivia.map((t) => (
                  <div key={t.id} className="v2-dx-tl-card" style={getSunnyTile9SliceStyle(12, 9)}>
                    <span className="v2-dx-tl-badge">{t.kind}</span>
                    <div className="v2-dx-tl-body">
                      <strong>{t.title}</strong>
                      <p>{t.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
