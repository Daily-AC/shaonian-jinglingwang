import React, { useEffect, useState } from 'react';
import { QUIZ_QUESTIONS } from '../data/quizQuestions.ts';
import type { BgmSource, QuizQuestion, SaveSlot } from '../data/types.ts';
import { audio } from '../engine/audio.ts';
import { recordDailyTask } from '../engine/save.ts';
import { clearAssetCache, inspectCacheStats, type CacheStorageStats } from '../engine/assetPreloader.ts';
import {
  getPerfPreference,
  getPerfSnapshot,
  setPerfPreference,
  type PerfPreference,
} from '../engine/perfProfile.ts';
import {
  getAssetRouterSnapshot,
  getMirrorHealthSummary,
  reprobeAssetMirrors,
  setPreferredMirror,
  type AssetRouterSnapshot,
} from '../utils/assetUrl.ts';
import {
  getPwaInstallState,
  subscribePwaInstall,
  triggerNativeInstallPrompt,
  type PwaInstallState,
} from '../utils/pwaInstall.ts';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import { V2EmptyState, V2GameButton, V2ModalFrame, V2PaperCard, V2TabsBar } from '../v2/kit/V2SurfaceKit.tsx';
import { BatchVoucherBar } from '../features/quota/QuotaStatusBar.tsx';
import '../styles/adventure-panels.css';
import type { QuotaActivityKey, QuotaBatchCount } from '../../shared/protocol.ts';
import { computeApproxIslandClock, formatCountdown } from '../features/quota/quotaMeta.ts';
import type { QuotaController } from './V3DailyModals.tsx';

async function copyQuwanIdToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// ==================== 1. QuizModal（趣味答题） ====================

export interface QuizModalProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
  quota?: QuotaController;
}

const QUIZ_ROUND_SIZE = 5;
const GUEST_QUIZ_DAILY_LIMIT = 3;
const PEARLS_PER_CORRECT = 3000;
const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;
const QUIZ_EXHAUSTED_MSG = '今日博士问答次数已用完，用重置券补充次数或明日 00:00 再来答题赢奖吧！';

function drawFiveQuestions(answeredIds: readonly string[]): QuizQuestion[] {
  const answeredSet = new Set(answeredIds);
  const unseen = QUIZ_QUESTIONS.filter((q) => !answeredSet.has(q.id)).sort(() => Math.random() - 0.5);
  const seen = QUIZ_QUESTIONS.filter((q) => answeredSet.has(q.id)).sort(() => Math.random() - 0.5);
  return [...unseen, ...seen].slice(0, QUIZ_ROUND_SIZE);
}

export const QuizModal: React.FC<QuizModalProps> = ({ save, onUpdateSave, onToast, onClose, quota }) => {
  const [questions, setQuestions] = useState<QuizQuestion[]>(() =>
    drawFiveQuestions(save.daily.quizAnsweredIds),
  );
  const [index, setIndex] = useState<number>(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [results, setResults] = useState<Array<{ id: string; correct: boolean }>>([]);
  const [finished, setFinished] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [retrying, setRetrying] = useState<boolean>(false);

  const isQuotaBlocking = Boolean(
    quota && (quota.status === 'loading' || quota.status === 'offline' || quota.status === 'idle'),
  );
  const quizAct = quota?.status === 'ready' ? (quota.state?.activities.quiz_round ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !quizAct);
  const isLoadingQuota = quota?.status === 'loading' || quota?.status === 'idle';
  const isUnlimited = Boolean(quizAct && (quizAct.mode === 'unlimited' || quizAct.remaining === null));
  const guestDayKey = save.daily.dateKey;
  const guestRoundsUsed =
    save.flags.quizRoundsDay === guestDayKey ? Math.max(0, Number(save.flags.quizRoundsUsed ?? 0)) : 0;
  const guestRemaining = Math.max(0, GUEST_QUIZ_DAILY_LIMIT - guestRoundsUsed);
  const effectiveLimit = quizAct ? (quizAct.limit ?? GUEST_QUIZ_DAILY_LIMIT) : GUEST_QUIZ_DAILY_LIMIT;
  const effectiveRemaining = quizAct
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, quizAct.remaining ?? 0)
    : guestRemaining;
  const isExhausted = !isQuotaUnready && !isUnlimited && effectiveRemaining <= 0;
  const voucherBalance = quota?.state?.voucherBalance ?? 0;
  const blockedBeforeStart =
    !finished && results.length === 0 && picked === null && (isQuotaUnready || isExhausted);

  const blockingMessage = isLoadingQuota
    ? '正在读取趣丸岛今日次数，请稍候…'
    : '当前网络有点波动，请重新读取次数。';
  const blockingBtnLabel = isLoadingQuota ? '读取次数中…' : '请先点重试';

  const currentQ = questions[index];
  const correctCount = results.filter((r) => r.correct).length;

  const handleRetryQuota = async () => {
    if (!quota?.refresh || retrying) return;
    audio.playSfx('click');
    setRetrying(true);
    try {
      await quota.refresh();
    } finally {
      setRetrying(false);
    }
  };

  const handleUseBatch = async (key: QuotaActivityKey, count: QuotaBatchCount) => {
    if (!quota) return;
    const res = await quota.useVoucherBatch(key, count);
    if (res) {
      audio.playSfx('pickupSweep');
      onToast(
        `已消耗 ${res.vouchersSpent} 张重置券，成功补充 +${res.grantedPlays} 次！（剩余重置券 ${res.voucherBalance} 张）`,
      );
    }
  };

  const handlePickOption = (optIdx: number) => {
    if (picked !== null || finished || !currentQ || submitting) return;
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(blockingMessage);
      return;
    }
    if (results.length === 0 && isExhausted) {
      audio.playSfx('errorBuzz');
      onToast(QUIZ_EXHAUSTED_MSG);
      return;
    }
    setPicked(optIdx);
    const isCorrect = optIdx === currentQ.answerIndex;
    setResults((prev) => [...prev, { id: currentQ.id, correct: isCorrect }]);
    if (isCorrect) {
      audio.playSfx('coin');
    } else {
      audio.playSfx('immune');
    }
  };

  const handleNextOrFinish = async () => {
    if (picked === null || submitting) return;
    audio.playSfx('click');
    if (index + 1 < questions.length) {
      setIndex((i) => i + 1);
      setPicked(null);
      return;
    }

    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(blockingMessage);
      return;
    }
    if (isExhausted) {
      audio.playSfx('errorBuzz');
      onToast(QUIZ_EXHAUSTED_MSG);
      return;
    }

    if (quizAct) {
      setSubmitting(true);
      try {
        const qRes = await quota!.consume('quiz_round', 1);
        if (!qRes) {
          onToast(QUIZ_EXHAUSTED_MSG);
          return;
        }
      } finally {
        setSubmitting(false);
      }
    }

    const totalCorrect = results.filter((r) => r.correct).length;
    const isPerfect = totalCorrect === QUIZ_ROUND_SIZE;
    const earnedPearls = totalCorrect * PEARLS_PER_CORRECT;
    const answeredRightIds = results.filter((r) => r.correct).map((r) => r.id);

    onUpdateSave((prev) => {
      const mergedAnswered = Array.from(new Set([...prev.daily.quizAnsweredIds, ...answeredRightIds]));
      const dayKey = prev.daily.dateKey;
      const prevUsed =
        prev.flags.quizRoundsDay === dayKey ? Math.max(0, Number(prev.flags.quizRoundsUsed ?? 0)) : 0;
      const baseNext: SaveSlot = {
        ...prev,
        pearls: prev.pearls + earnedPearls,
        items: isPerfect
          ? {
              ...prev.items,
              quality_capsule: (prev.items.quality_capsule ?? 0) + 1,
              ball_ultra: (prev.items.ball_ultra ?? 0) + 2,
            }
          : prev.items,
        flags: {
          ...prev.flags,
          quizRoundsDay: dayKey,
          quizRoundsUsed: prevUsed + 1,
        },
        daily: {
          ...prev.daily,
          quizAnsweredIds: mergedAnswered,
        },
      };
      return totalCorrect > 0 ? recordDailyTask(baseNext, 'act_quiz').save : baseNext;
    });

    setFinished(true);
    if (isPerfect) {
      audio.playSfx('badge');
      onToast(`满分通关！获得 ${earnedPearls.toLocaleString()} 珍珠 + 品质胶囊 ×1 + 超级球 ×2！`);
    } else if (earnedPearls > 0) {
      audio.playSfx('rouletteWin');
      onToast(`答题完成！答对 ${totalCorrect} 题，获得 ${earnedPearls.toLocaleString()} 珍珠！`);
    } else {
      onToast('本轮答题结束，下次一定能答对更多！');
    }
  };

  const handleRestart = () => {
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(blockingMessage);
      return;
    }
    if (isExhausted) {
      audio.playSfx('errorBuzz');
      onToast(QUIZ_EXHAUSTED_MSG);
      return;
    }
    audio.playSfx('click');
    setQuestions(drawFiveQuestions(save.daily.quizAnsweredIds));
    setIndex(0);
    setPicked(null);
    setResults([]);
    setFinished(false);
  };

  const remaining = isQuotaUnready
    ? blockingBtnLabel
    : isUnlimited
      ? '今日不限轮次'
      : `今日余 ${effectiveRemaining}/${effectiveLimit} 轮`;
  const retry = isQuotaUnready && !isLoadingQuota && quota?.refresh && (
    <V2GameButton tone="wood" disabled={retrying} onClick={handleRetryQuota}>
      {retrying ? '重试中…' : '重新读取次数'}
    </V2GameButton>
  );
  const finalQuestion = index + 1 === questions.length;
  return (
    <V2ModalFrame
      modalId="quiz"
      heading="趣味答题"
      width={872}
      height={534}
      quota={remaining}
      onClose={() => {
        if (!submitting) onClose();
      }}
    >
      <div className="isle-quiz isle-stack">
        {blockedBeforeStart || finished ? (
          <>
            {finished ? (
              <V2PaperCard
                heading={`本轮答对 ${correctCount} / ${QUIZ_ROUND_SIZE} 题`}
                illustration={<PanelArt name="icon_pearl_reward" />}
                meta={[
                  `+${(correctCount * PEARLS_PER_CORRECT).toLocaleString()} 珍珠`,
                  correctCount === QUIZ_ROUND_SIZE ? '满分额外奖 · 品质胶囊 ×1 + 超级球 ×2' : undefined,
                ]}
              />
            ) : (
              <div role="status" data-quota-blocking={isQuotaUnready ? quota?.status : undefined}>
                <V2EmptyState
                  icon="./assets/v2/overworld/mini_quiz.png"
                  heading={isQuotaUnready ? blockingMessage : '今日问答次数已用完'}
                  hint={isExhausted ? '可用重置券补充次数，或明天再来。' : undefined}
                />
              </div>
            )}
            {isExhausted && quizAct?.allowVoucher && (
              <BatchVoucherBar
                activity={quizAct}
                voucherBalance={voucherBalance}
                onUseBatch={handleUseBatch}
                onQuotaHit={quota?.onQuotaHit}
                onMessage={onToast}
                busy={quota?.busyActivity === 'quiz_round'}
              />
            )}
            <div className="isle-actions">
              <V2GameButton tone="wood" onClick={onClose}>
                返回冒险
              </V2GameButton>
              {retry}
              {finished && !isQuotaUnready && !isExhausted && (
                <V2GameButton onClick={handleRestart}>再来一轮</V2GameButton>
              )}
            </div>
          </>
        ) : (
          currentQ && (
            <>
              <div className="isle-row isle-sheet">
                <PanelArt name="mini_quiz" />
                <div>
                  <small>
                    第 {index + 1} / {QUIZ_ROUND_SIZE} 题 · {currentQ.category}　答对 {correctCount} 题
                  </small>
                  <h3>{currentQ.question}</h3>
                </div>
              </div>
              <div className="isle-answers">
                {currentQ.options.map((option, idx) => (
                  <V2GameButton
                    key={idx}
                    tone={
                      picked === null
                        ? 'wood'
                        : idx === currentQ.answerIndex
                          ? 'emerald'
                          : picked === idx
                            ? 'coral'
                            : 'wood'
                    }
                    data-result={picked !== null && idx === currentQ.answerIndex ? 'correct' : undefined}
                    disabled={picked !== null || submitting}
                    onClick={() => handlePickOption(idx)}
                  >
                    {OPTION_LETTERS[idx]}　{option}
                  </V2GameButton>
                ))}
              </div>
              <div className="isle-actions" aria-live="polite">
                {isQuotaUnready ? (
                  <>
                    {blockingMessage}
                    {retry}
                  </>
                ) : picked === null ? (
                  <small>每答对 1 题得 3,000 珍珠，全对额外送品质胶囊和超级球。</small>
                ) : (
                  <>
                    <div className="isle-explanation">
                      <strong>
                        {picked === currentQ.answerIndex
                          ? '回答正确！本轮奖励 +3,000 珍珠'
                          : `差一点！正确答案是 ${OPTION_LETTERS[currentQ.answerIndex]}`}
                      </strong>
                      <div>{currentQ.explanation}</div>
                    </div>
                    <V2GameButton
                      disabled={submitting || (finalQuestion && isExhausted)}
                      onClick={handleNextOrFinish}
                    >
                      {submitting
                        ? '结算奖励中…'
                        : !finalQuestion
                          ? '下一题'
                          : isExhausted
                            ? '今日次数已用完'
                            : '领取本轮奖励'}
                    </V2GameButton>
                  </>
                )}
              </div>
            </>
          )
        )}
      </div>
    </V2ModalFrame>
  );
};

function PanelArt({ name }: { name: string }) {
  return (
    <img
      className="isle-art"
      src={assetUrl(`./assets/v2/overworld/${name}.png`)}
      alt=""
      onError={(e) => applyLocalAssetFallback(e.currentTarget)}
    />
  );
}

// ==================== 3. SettingsModal（游戏设置） ====================

export interface AudioSettingsPatch {
  muted: boolean;
  bgmVol: number;
  sfxVol: number;
  bgmSource?: BgmSource;
}

export interface SettingsModalProps {
  muted: boolean;
  bgmVol: number;
  sfxVol: number;
  bgmSource?: BgmSource;
  theaterMode: boolean;
  timerEnabled: boolean;
  isFullscreen?: boolean;
  shakeEnabled?: boolean;
  guideHintsEnabled?: boolean;
  retroDateEgg?: boolean;
  autoHealAfterBattle?: boolean;
  v2BattleEnabled?: boolean;
  /** V3 optional settings controls (safe local fallbacks) */
  calendarMode?: 'quwan' | 'gregorian';
  onChangeCalendarMode?: (mode: 'quwan' | 'gregorian') => void;
  hotSpringSpeedMode?: 'fast30s' | 'classic10m';
  onChangeHotSpringSpeedMode?: (mode: 'fast30s' | 'classic10m') => void;
  quwanId?: string;
  playerName?: string;
  accountUsername?: string | null;
  quotaSummary?: {
    displayDate: string;
    resetInMs: number;
    voucherBalance: number;
    doubleGrowthActive: boolean;
  };
  onChangeAudio?: (next: AudioSettingsPatch) => void;
  onUpdateAudio?: (patch: Partial<AudioSettingsPatch>) => void;
  onToggleTheater: () => void;
  onToggleTimer: () => void;
  onToggleFullscreen?: () => void;
  onToggleShake?: () => void;
  onToggleGuideHints?: () => void;
  onToggleRetroDateEgg?: () => void;
  onToggleAutoHealAfterBattle?: () => void;
  onToggleV2Battle?: () => void;
  onExportSave: () => void;
  onReturnLogin: () => void;
  onOpenMuseum?: () => void;
  onOpenUpdates?: () => void;
  onOpenFeedback?: () => void;
  onDownloadAllAssets?: () => void;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

const SHORTCUTS: ReadonlyArray<{ keys: string; desc: string }> = [
  { keys: 'WASD / 方向键', desc: '移动主角' },
  { keys: 'Space / E', desc: '与最近 NPC / 物体互动' },
  { keys: 'M', desc: '世界地图' },
  { keys: 'P', desc: '精灵背包' },
  { keys: 'B', desc: '我的背包' },
  { keys: 'K', desc: '精灵图鉴' },
  { keys: 'H', desc: '回到小屋' },
  { keys: '1–4', desc: '战斗选招' },
  { keys: 'Esc', desc: '关闭窗口' },
];

function OptionToggle({ label, value, onChange }: { label: string; value: boolean; onChange: () => void }) {
  return (
    <div className="isle-row">
      {label}
      <V2GameButton
        tone={value ? 'emerald' : 'wood'}
        className="isle-compact"
        role="switch"
        aria-label={label}
        aria-checked={value}
        onClick={() => {
          audio.playSfx('click');
          onChange();
        }}
      >
        {value ? '已开启' : '已关闭'}
      </V2GameButton>
    </div>
  );
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  muted,
  bgmVol,
  sfxVol,
  bgmSource: bgmSourceProp,
  theaterMode,
  timerEnabled,
  isFullscreen: isFullscreenProp,
  shakeEnabled: shakeProp,
  guideHintsEnabled: guideProp,
  retroDateEgg: retroProp,
  autoHealAfterBattle: autoHealProp,
  v2BattleEnabled: v2BattleProp,
  calendarMode: calendarModeProp,
  onChangeCalendarMode,
  hotSpringSpeedMode: hotSpringSpeedProp,
  onChangeHotSpringSpeedMode,
  quwanId,
  playerName,
  quotaSummary,
  onChangeAudio,
  onUpdateAudio,
  onToggleTheater,
  onToggleTimer,
  onToggleFullscreen,
  onToggleShake,
  onToggleGuideHints,
  onToggleRetroDateEgg,
  onToggleAutoHealAfterBattle,
  onToggleV2Battle,
  onReturnLogin,
  onOpenUpdates,
  onOpenFeedback,
  onDownloadAllAssets,
  onToast,
  onClose,
}) => {
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [localBgmSource, setLocalBgmSource] = useState<BgmSource>(() => bgmSourceProp ?? audio.getBgmSource());
  const [localShake, setLocalShake] = useState(shakeProp ?? true);
  const [localGuide, setLocalGuide] = useState(guideProp ?? true);
  const [localRetro, setLocalRetro] = useState(retroProp ?? false);
  const [localAutoHeal, setLocalAutoHeal] = useState(autoHealProp ?? false);
  const [localCalendarMode, setLocalCalendarMode] = useState<'quwan' | 'gregorian'>(calendarModeProp ?? 'quwan');
  const [localHotSpringSpeed, setLocalHotSpringSpeed] = useState<'fast30s' | 'classic10m'>(
    hotSpringSpeedProp ?? 'fast30s',
  );
  const [localFs, setLocalFs] = useState(() => Boolean(document.fullscreenElement));
  const [netSnap, setNetSnap] = useState<AssetRouterSnapshot>(() => getAssetRouterSnapshot());
  const [probingNet, setProbingNet] = useState(false);
  const [showDeadMirrors, setShowDeadMirrors] = useState(false);
  const [perfPref, setPerfPref] = useState<PerfPreference>(() => getPerfPreference());
  const [cacheStats, setCacheStats] = useState<CacheStorageStats | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [pwaState, setPwaState] = useState<PwaInstallState>(() => getPwaInstallState());
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [fallbackResetMs, setFallbackResetMs] = useState<number>(() => computeApproxIslandClock().resetInMs);

  useEffect(() => {
    if (quotaSummary) return undefined;
    const id = window.setInterval(() => {
      setFallbackResetMs(computeApproxIslandClock().resetInMs);
    }, 1000);
    return () => window.clearInterval(id);
  }, [quotaSummary]);

  useEffect(() => {
    if (!copiedId) return undefined;
    const t = window.setTimeout(() => setCopiedId(false), 1800);
    return () => window.clearTimeout(t);
  }, [copiedId]);

  const effectiveResetMs = quotaSummary ? quotaSummary.resetInMs : fallbackResetMs;
  const handleCopyQuwanId = () => {
    if (!quwanId) return;
    audio.playSfx('click');
    void copyQuwanIdToClipboard(quwanId).then((ok) => {
      if (ok) {
        setCopiedId(true);
        onToast?.(`已复制趣丸号：${quwanId}`);
      } else {
        onToast?.(`请手动记下趣丸号：${quwanId}`);
      }
    });
  };

  useEffect(() => {
    setPwaState(getPwaInstallState());
    return subscribePwaInstall((next) => {
      setPwaState(next);
      if (next.isStandalone) setShowInstallGuide(false);
    });
  }, []);

  const handleSaveToDesktop = () => {
    audio.playSfx('click');
    if (pwaState.canNativePrompt) {
      void triggerNativeInstallPrompt().then((outcome) => {
        if (outcome === 'accepted') {
          onToast?.('已添加到桌面，以后点图标就能全屏开玩！');
        } else if (outcome === 'unavailable') {
          setShowInstallGuide(true);
        }
      });
      return;
    }
    setShowInstallGuide((open) => !open);
  };

  useEffect(() => {
    let alive = true;
    void inspectCacheStats().then((st) => {
      if (alive) setCacheStats(st);
    });
    return () => {
      alive = false;
    };
  }, []);

  const handleSelectPerf = (next: PerfPreference) => {
    audio.playSfx('click');
    setPerfPreference(next);
    setPerfPref(next);
    const snap = getPerfSnapshot();
    const labelMap: Record<PerfPreference, string> = {
      auto: `智能推荐（当前 ${snap.targetFps} 帧）`,
      saver: '省电降温（30 帧 · 手机推荐）',
      balanced: '流畅均衡（30 帧 · 清晰）',
      ultra: '高清高帧（60 帧）',
    };
    onToast?.(`画质已切换：${labelMap[next]}`);
  };

  const handleClearCache = () => {
    if (clearingCache) return;
    audio.playSfx('click');
    setClearingCache(true);
    void clearAssetCache()
      .then(() => inspectCacheStats())
      .then((st) => {
        setCacheStats(st);
        onToast?.('已清理本地资源缓存，下次进图将重新下载');
      })
      .finally(() => setClearingCache(false));
  };

  const handleSelectMirror = (id: string) => {
    audio.playSfx('click');
    const next = setPreferredMirror(id);
    setNetSnap(next);
    const chosen = id === 'auto' ? '自动优选线路' : (next.mirrors.find((m) => m.id === id)?.label ?? id);
    onToast?.(`已切换资源线路：${chosen}`);
  };

  const handleReprobeMirrors = () => {
    if (probingNet) return;
    audio.playSfx('click');
    setProbingNet(true);
    void reprobeAssetMirrors(2400)
      .then((snap) => {
        setNetSnap(snap);
        const active = snap.mirrors.find((m) => m.id === snap.activeMirrorId);
        onToast?.(active ? `线路检查完成，当前顺畅：${active.label}` : '线路检查完成！');
      })
      .finally(() => setProbingNet(false));
  };

  useEffect(() => {
    if (bgmSourceProp) setLocalBgmSource(bgmSourceProp);
  }, [bgmSourceProp]);

  const activeBgmSource = bgmSourceProp ?? localBgmSource;
  const activeShake = shakeProp ?? localShake;
  const activeGuide = guideProp ?? localGuide;
  const activeRetro = retroProp ?? localRetro;
  const activeAutoHeal = autoHealProp ?? localAutoHeal;
  const activeCalendarMode = calendarModeProp ?? localCalendarMode;
  const activeHotSpringSpeed = hotSpringSpeedProp ?? localHotSpringSpeed;
  const activeFs = isFullscreenProp ?? localFs;

  const emitAudio = (patch: Partial<AudioSettingsPatch>) => {
    const merged: AudioSettingsPatch = {
      muted: patch.muted ?? muted,
      bgmVol: patch.bgmVol ?? bgmVol,
      sfxVol: patch.sfxVol ?? sfxVol,
      bgmSource: patch.bgmSource ?? activeBgmSource,
    };
    if (patch.bgmSource) {
      setLocalBgmSource(patch.bgmSource);
      audio.setBgmSource(patch.bgmSource);
    }
    onUpdateAudio?.(patch);
    onChangeAudio?.(merged);
  };

  const handleFullscreen = () => {
    audio.playSfx('click');
    if (onToggleFullscreen) {
      onToggleFullscreen();
      return;
    }
    try {
      if (!document.fullscreenElement) {
        const p = document.documentElement.requestFullscreen?.();
        if (p && typeof p.then === 'function') {
          void p.then(() => setLocalFs(true)).catch(() => {});
        } else if (document.fullscreenElement) {
          setLocalFs(true);
        }
      } else {
        const p = document.exitFullscreen?.();
        if (p && typeof p.then === 'function') {
          void p.then(() => setLocalFs(false)).catch(() => {});
        } else if (!document.fullscreenElement) {
          setLocalFs(false);
        }
      }
    } catch {
      // 忽略旧版 WebView 全屏异常
    }
  };

  const activeMirrorObj = netSnap.mirrors.find((m) => m.id === netSnap.activeMirrorId);
  const mirrorHealth = getMirrorHealthSummary();
  const workingMirrors = netSnap.mirrors.filter((m) => !m.demoted && m.ok);
  const deadMirrors = netSnap.mirrors.filter((m) => m.demoted || !m.ok);
  const visibleMirrors = showDeadMirrors
    ? [...workingMirrors, ...deadMirrors]
    : workingMirrors.length > 0
      ? workingMirrors
      : netSnap.mirrors.filter((m) => m.id === 'origin');
  const cachedCount = cacheStats ? cacheStats.bootCached + cacheStats.mpCached : 0;
  const totalPackCount = cacheStats ? cacheStats.bootTotal + cacheStats.mpTotal : 0;
  const mirrorStatusText = (m: AssetRouterSnapshot['mirrors'][number]) =>
    m.demoted || !m.ok
      ? '暂不可用'
      : typeof m.rttMs === 'number'
        ? m.rttMs > 400
          ? `较慢 ${m.rttMs}ms`
          : `流畅 ${m.rttMs}ms`
        : '流畅';

  const [detail, setDetail] = useState<'resources' | 'display' | 'keys' | null>(null);
  const close = () => {
    if (showInstallGuide) setShowInstallGuide(false);
    else if (confirmLogout) setConfirmLogout(false);
    else if (detail) setDetail(null);
    else onClose();
  };
  const lines = (
    <div className="isle-row">
      <V2TabsBar
        label="选择资源加载线路"
        tabs={[{ id: 'auto', label: '自动优选' }, ...visibleMirrors.map((m) => ({ id: m.id, label: m.label }))]}
        value={netSnap.preferredMirrorId}
        onChange={handleSelectMirror}
      />
      <V2GameButton
        className="isle-compact"
        tone="wood"
        disabled={probingNet}
        onClick={handleReprobeMirrors}
        aria-label="重新测速"
      >
        {probingNet ? '检查中…' : '重新测速'}
      </V2GameButton>
    </div>
  );
  const guide = (
    <OptionToggle
      label="新手引导提示"
      value={activeGuide}
      onChange={onToggleGuideHints ?? (() => setLocalGuide(!activeGuide))}
    />
  );
  const heading = showInstallGuide
    ? '存到桌面'
    : detail === 'resources'
      ? '资源线路与缓存'
      : detail === 'display'
        ? '画面与战斗'
        : detail === 'keys'
          ? '常用按键'
          : '游戏设置';
  return (
    <V2ModalFrame
      modalId="settings"
      heading={heading}
      width={detail ? 808 : 1080}
      height={detail ? 550 : 612}
      onClose={close}
    >
      {detail || showInstallGuide ? (
        <div className="isle-stack isle-details">
          <div className="isle-scroll isle-sheet">
            {showInstallGuide ? (
              <div role="region" aria-label="存到桌面步骤说明">
                <h3>{pwaState.guideTitle}</h3>
                <ol>
                  {pwaState.guideSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <p>{pwaState.guideTip}</p>
              </div>
            ) : detail === 'resources' ? (
              <div className="isle-stack">
                {lines}
                <div className="isle-row">
                  <PanelArt name="hud_world_compass" />
                  <div className="isle-stack">
                    <h3>当前线路 · {activeMirrorObj?.label ?? netSnap.activeMirrorId}</h3>
                    {visibleMirrors.map((m) => (
                      <small key={m.id}>
                        {m.label}　{mirrorStatusText(m)}
                      </small>
                    ))}
                    {mirrorHealth.originOnly && deadMirrors.length > 0 && (
                      <small>已切换到直连源，优先读取本地缓存。</small>
                    )}
                  </div>
                  {deadMirrors.length > 0 && (
                    <V2GameButton
                      tone="wood"
                      className="isle-compact"
                      onClick={() => setShowDeadMirrors(!showDeadMirrors)}
                    >
                      {showDeadMirrors ? '收起不可用' : `不可用 (${deadMirrors.length})`}
                    </V2GameButton>
                  )}
                </div>
                <div className="isle-row">
                  <div>
                    <h3>离线资源</h3>
                    <small>{cacheStats ? `已缓存 ${cachedCount} / ${totalPackCount} 项` : '读取缓存中…'}</small>
                  </div>
                  {onDownloadAllAssets && (
                    <V2GameButton
                      onClick={() => {
                        onClose();
                        onDownloadAllAssets();
                      }}
                    >
                      {cacheStats?.allReady ? '已存全量画面' : '预下全量资源'}
                    </V2GameButton>
                  )}
                  {cachedCount > 0 && (
                    <V2GameButton tone="wood" disabled={clearingCache} onClick={handleClearCache}>
                      {clearingCache ? '清理中…' : '清理缓存'}
                    </V2GameButton>
                  )}
                </div>
                <details>
                  <summary>缓存有什么用？</summary>
                  提前下载精灵、服装和地图，进图更快。清理后将重新下载，冒险进度不受影响。
                </details>
              </div>
            ) : detail === 'display' ? (
              <div className="isle-stack">
                <div className="isle-row">
                  画质与省电
                  <V2TabsBar
                    label="画质与省电模式"
                    value={perfPref}
                    onChange={handleSelectPerf}
                    tabs={[
                      { id: 'auto', label: '自动' },
                      { id: 'saver', label: '省电' },
                      { id: 'balanced', label: '流畅' },
                      { id: 'ultra', label: '高清' },
                    ]}
                  />
                </div>
                <div className="isle-row">
                  外框背景
                  <V2TabsBar
                    label="外框背景"
                    tabs={[
                      { id: 'sky', label: '晴空' },
                      { id: 'theater', label: '暗边' },
                    ]}
                    value={theaterMode ? 'theater' : 'sky'}
                    onChange={(v) => {
                      if ((v === 'theater') !== theaterMode) onToggleTheater();
                    }}
                  />
                  <V2GameButton tone="wood" className="isle-compact" onClick={handleFullscreen}>
                    {activeFs ? '退全屏' : '全屏'}
                  </V2GameButton>
                </div>
                <OptionToggle
                  label="战斗震屏反馈"
                  value={activeShake}
                  onChange={onToggleShake ?? (() => setLocalShake(!activeShake))}
                />
                <OptionToggle label="战斗 20 秒倒计时" value={timerEnabled} onChange={onToggleTimer} />
                <OptionToggle
                  label="战后自动回复"
                  value={activeAutoHeal}
                  onChange={onToggleAutoHealAfterBattle ?? (() => setLocalAutoHeal(!activeAutoHeal))}
                />
                {onToggleV2Battle && (
                  <OptionToggle
                    label="新版高清战斗演出"
                    value={v2BattleProp !== false}
                    onChange={onToggleV2Battle}
                  />
                )}
              </div>
            ) : (
              <div className="isle-keys">
                {SHORTCUTS.map((s) => (
                  <div key={s.keys}>
                    <kbd>{s.keys}</kbd>　{s.desc}
                  </div>
                ))}
              </div>
            )}
          </div>
          <V2GameButton tone="wood" onClick={close}>
            {showInstallGuide ? '收起桌面添加提示' : '返回设置'}
          </V2GameButton>
        </div>
      ) : (
        <>
          <div className="isle-settings">
            <section data-modal-section className="isle-sheet">
              <div className="isle-row">
                <h3>
                  <PanelArt name="icon_sound_on" />
                  音乐与音效
                </h3>
                <V2TabsBar
                  label="背景音乐源"
                  value={activeBgmSource}
                  onChange={(bgmSource) => emitAudio({ bgmSource })}
                  tabs={[
                    { id: 'original', label: '乐曲原声' },
                    { id: 'synth', label: '合成旋律' },
                  ]}
                />
              </div>
              <label className="isle-row">
                音乐音量
                <input
                  aria-label="背景音乐音量"
                  type="range"
                  value={Math.round(bgmVol * 100)}
                  onChange={(e) => emitAudio({ bgmVol: e.currentTarget.valueAsNumber / 100 })}
                />
              </label>
              <label className="isle-row">
                游戏音效
                <input
                  aria-label="动作与界面音效"
                  type="range"
                  value={Math.round(sfxVol * 100)}
                  onChange={(e) => emitAudio({ sfxVol: e.currentTarget.valueAsNumber / 100 })}
                />
              </label>
              <OptionToggle label="静音模式" value={muted} onChange={() => emitAudio({ muted: !muted })} />
            </section>
            <section data-modal-section className="isle-sheet">
              <div className="isle-row">
                <h3>
                  <PanelArt name="mini_daily" />
                  冒险偏好
                </h3>
                <V2GameButton tone="wood" className="isle-compact" onClick={() => setDetail('display')}>
                  画面与战斗
                </V2GameButton>
              </div>
              {guide}
              <div className="isle-row">
                日期
                <V2TabsBar
                  label="纪年显示"
                  value={
                    activeCalendarMode === 'gregorian' ? 'gregorian' : activeRetro ? 'quwan213' : 'quwan214'
                  }
                  onChange={(next) => {
                    audio.playSfx('click');
                    if (next === 'gregorian') {
                      setLocalCalendarMode('gregorian');
                      onChangeCalendarMode?.('gregorian');
                    } else {
                      setLocalCalendarMode('quwan');
                      onChangeCalendarMode?.('quwan');
                      const wantRetro = next === 'quwan213';
                      if (wantRetro !== activeRetro) {
                        if (onToggleRetroDateEgg) onToggleRetroDateEgg();
                        else setLocalRetro(wantRetro);
                      }
                    }
                  }}
                  tabs={[
                    { id: 'quwan214', label: '趣丸历 214年' },
                    { id: 'quwan213', label: '213 复古' },
                    { id: 'gregorian', label: '公历' },
                  ]}
                />
              </div>
              <div className="isle-row">
                温泉
                <V2TabsBar
                  label="温泉泡汤速度"
                  value={activeHotSpringSpeed}
                  onChange={(speed) => {
                    setLocalHotSpringSpeed(speed);
                    onChangeHotSpringSpeedMode?.(speed);
                  }}
                  tabs={[
                    { id: 'fast30s', label: '快速泡汤 30秒' },
                    { id: 'classic10m', label: '悠闲泡汤 10分钟' },
                  ]}
                />
              </div>
            </section>
            <section data-modal-section className="isle-sheet">
              <div className="isle-row">
                <h3>
                  <PanelArt name="hud_world_compass" />
                  资源线路
                </h3>
                <small>当前 · {activeMirrorObj?.label ?? netSnap.activeMirrorId}</small>
              </div>
              {lines}
              <div className="isle-row">
                <small>{cacheStats ? `已缓存 ${cachedCount} / ${totalPackCount} 项` : '正在读取缓存…'}</small>
                <V2GameButton tone="wood" className="isle-compact" onClick={() => setDetail('resources')}>
                  线路与缓存
                </V2GameButton>
              </div>
            </section>
            <section data-modal-section className="isle-sheet">
              <div className="isle-row">
                <h3>
                  <PanelArt name="mini_friends" />
                  <span>{playerName || '冒险账号'}</span>
                </h3>
                {quwanId && (
                  <V2GameButton
                    tone="wood"
                    className="isle-compact"
                    onClick={handleCopyQuwanId}
                    aria-label="复制趣丸号"
                  >
                    {copiedId ? '已复制' : `趣丸号 ${quwanId} · 复制`}
                  </V2GameButton>
                )}
              </div>
              <small>
                {quotaSummary?.doubleGrowthActive && '双倍成长 · '}每日 00:00 刷新 ·{' '}
                {formatCountdown(effectiveResetMs)}
                {quotaSummary && ` · 重置券 ${quotaSummary.voucherBalance} 张`}
              </small>
              {confirmLogout ? (
                <div className="isle-row">
                  确认返回登录界面？
                  <V2GameButton className="isle-compact" onClick={onReturnLogin}>
                    确认
                  </V2GameButton>
                  <V2GameButton tone="wood" className="isle-compact" onClick={() => setConfirmLogout(false)}>
                    取消
                  </V2GameButton>
                </div>
              ) : (
                <div className="isle-row">
                  <small>冒险进度自动保存</small>
                  <V2GameButton tone="wood" className="isle-compact" onClick={() => setConfirmLogout(true)}>
                    返回登录界面
                  </V2GameButton>
                </div>
              )}
            </section>
          </div>
          <div className="isle-actions">
            <V2GameButton tone="wood" className="isle-compact" onClick={() => setDetail('keys')}>
              常用按键 · Esc 关闭
            </V2GameButton>
            {!pwaState.isStandalone && (
              <V2GameButton tone="wood" className="isle-compact" onClick={handleSaveToDesktop}>
                存到桌面
              </V2GameButton>
            )}
            {onOpenUpdates && (
              <V2GameButton tone="wood" className="isle-compact" onClick={onOpenUpdates}>
                更新公告
              </V2GameButton>
            )}
            {onOpenFeedback && (
              <V2GameButton className="isle-compact" onClick={onOpenFeedback}>
                意见信箱
              </V2GameButton>
            )}
          </div>
        </>
      )}
    </V2ModalFrame>
  );
};
