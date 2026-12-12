import React, { useEffect, useMemo, useState } from 'react';
import { MUSEUM_ARCHIVE, QUIZ_QUESTIONS } from '../data/world.ts';
import type { BgmSource, QuizQuestion, SaveSlot } from '../data/types.ts';
import { audio } from '../engine/audio.ts';
import { recordDailyTask } from '../engine/save.ts';
import {
  clearAssetCache,
  inspectCacheStats,
  type CacheStorageStats,
} from '../engine/assetPreloader.ts';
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
import { FlashModal, PearlDot, UiIcon } from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';
import { GhibliSlider, J92Button, J92ChoiceGroup, J92Modal, J92Section, J92Toggle } from '../ui/j92/index.tsx';
import type { QuotaActivityKey, QuotaBatchCount } from '../../shared/protocol.ts';
import { BatchVoucherBar, QuotaStatusBar } from '../features/quota';
import { computeApproxIslandClock, formatCountdown } from '../features/quota/quotaMeta.ts';
import type { QuotaController } from './V3DailyModals.tsx';
import '../styles/trainer-card-ghibli.css';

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
const QUIZ_EXHAUSTED_MSG =
  '今日博士问答次数已用完，用重置券补充次数或明日 00:00 再来答题赢奖吧！';

function drawFiveQuestions(answeredIds: readonly string[]): QuizQuestion[] {
  const answeredSet = new Set(answeredIds);
  const unseen = QUIZ_QUESTIONS.filter((q) => !answeredSet.has(q.id)).sort(
    () => Math.random() - 0.5,
  );
  const seen = QUIZ_QUESTIONS.filter((q) => answeredSet.has(q.id)).sort(
    () => Math.random() - 0.5,
  );
  return [...unseen, ...seen].slice(0, QUIZ_ROUND_SIZE);
}

export const QuizModal: React.FC<QuizModalProps> = ({
  save,
  onUpdateSave,
  onToast,
  onClose,
  quota,
}) => {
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
    quota &&
      (quota.status === 'loading' || quota.status === 'offline' || quota.status === 'idle'),
  );
  const quizAct = quota?.status === 'ready' ? (quota.state?.activities.quiz_round ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !quizAct);
  const isLoadingQuota = quota?.status === 'loading' || quota?.status === 'idle';
  const isUnlimited = Boolean(
    quizAct && (quizAct.mode === 'unlimited' || quizAct.remaining === null),
  );
  const guestDayKey = save.daily.dateKey;
  const guestRoundsUsed =
    save.flags.quizRoundsDay === guestDayKey
      ? Math.max(0, Number(save.flags.quizRoundsUsed ?? 0))
      : 0;
  const guestRemaining = Math.max(0, GUEST_QUIZ_DAILY_LIMIT - guestRoundsUsed);
  const effectiveLimit = quizAct ? (quizAct.limit ?? GUEST_QUIZ_DAILY_LIMIT) : GUEST_QUIZ_DAILY_LIMIT;
  const effectiveRemaining = quizAct
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, quizAct.remaining ?? 0)
    : guestRemaining;
  const isExhausted = !isQuotaUnready && !isUnlimited && effectiveRemaining <= 0;
  const voucherBalance = quota?.state?.voucherBalance ?? 0;
  const showQuotaStrip = Boolean(quota && quota.status !== 'guest');
  const blockedBeforeStart =
    !finished && results.length === 0 && picked === null && (isQuotaUnready || isExhausted);

  const blockingMessage = isLoadingQuota
    ? '正在读取趣丸岛今日次数，请稍候…'
    : '当前网络有点波动，点右边按钮再试一次吧～';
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
      const mergedAnswered = Array.from(
        new Set([...prev.daily.quizAnsweredIds, ...answeredRightIds]),
      );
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
      onToast(
        `满分通关！获得 ${earnedPearls.toLocaleString()} 珍珠 + 品质胶囊 ×1 + 超级球 ×2！`,
      );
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

  return (
    <FlashModal
      title="趣味答题"
      icon="quiz"
      onClose={onClose}
      width={792}
      height={showQuotaStrip ? 536 : 504}
      headerLeft={
        <span
          className="tabular"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            borderRadius: 999,
            background: '#220903',
            border: '1.5px solid #D98A1C',
            color: '#FFE88A',
            fontSize: 13,
            fontWeight: 900,
            whiteSpace: 'nowrap',
          }}
        >
          {isQuotaUnready && isLoadingQuota && <InlineSpinner size={13} tone="gold" />}
          <span>
            {isQuotaUnready
              ? isLoadingQuota
                ? '读取次数中…'
                : '网络波动'
              : isUnlimited
                ? '今日不限轮次'
                : `今日余 ${effectiveRemaining}/${effectiveLimit} 轮`}
          </span>
        </span>
      }
      headerRight={
        <>
          <div className="flash-currency-pill">
            <span>
              得分 {correctCount}/{QUIZ_ROUND_SIZE}
            </span>
          </div>
          <div className="flash-currency-pill">
            <PearlDot size={15} />
            <span>奖励 {PEARLS_PER_CORRECT.toLocaleString()} 珍珠</span>
          </div>
        </>
      }
      bodyStyle={{
        display: 'flex',
        flexDirection: 'column',
        gap: showQuotaStrip ? 8 : 11,
        padding: showQuotaStrip ? '10px 14px' : 16,
        overflow: 'hidden',
      }}
    >
      {/* Compact Server Quota Status or Blocking Strip */}
      {showQuotaStrip && (
        <div style={{ flexShrink: 0 }}>
          {isQuotaUnready ? (
            <div
              role="status"
              data-quota-blocking={quota?.status}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '5px 10px',
                borderRadius: 9,
                background: isLoadingQuota
                  ? 'linear-gradient(180deg, #FFF7DC 0%, #F4DF9F 100%)'
                  : 'linear-gradient(180deg, #FFE8D4 0%, #F8C49E 100%)',
                border: '2px solid #1E0B03',
                boxShadow: 'inset 0 1.5px 0 rgba(255,255,244,0.85), 0 2px 0 #1E0B03',
                color: '#2B1203',
                fontSize: 12.5,
                fontWeight: 900,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                {isLoadingQuota ? (
                  <InlineSpinner size={13} tone="ink" />
                ) : (
                  <HandPaintedIcon name="warningSign" size={16} />
                )}
                <span>{blockingMessage}</span>
              </span>
              {!isLoadingQuota && typeof quota?.refresh === 'function' && (
                <button
                  type="button"
                  className="flash-btn-secondary"
                  disabled={retrying}
                  onClick={() => void handleRetryQuota()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 10px',
                    fontSize: 12,
                    minHeight: 24,
                    flexShrink: 0,
                  }}
                >
                  {retrying && <InlineSpinner size={13} tone="light" />}
                  <span>{retrying ? '重试中…' : '重试'}</span>
                </button>
              )}
            </div>
          ) : (
            <QuotaStatusBar
              activity={quizAct}
              activityKey="quiz_round"
              resetInMs={quota?.displayResetInMs}
              style={{ padding: '4px 10px', gap: 4 }}
            />
          )}
        </div>
      )}

      {/* Top Progress Dots */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {Array.from({ length: QUIZ_ROUND_SIZE }).map((_, i) => {
            const res = results[i];
            const isCur = !finished && !blockedBeforeStart && i === index;
            return (
              <div
                key={i}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: '50%',
                  background: res
                    ? res.correct
                      ? 'linear-gradient(180deg, #86EFAC, #16A34A)'
                      : 'linear-gradient(180deg, #FCA5A5, #DC2626)'
                    : isCur
                    ? 'linear-gradient(180deg, #FFF085, #E89614)'
                    : '#261009',
                  border: isCur ? '3px solid #FFFDF0' : '2.5px solid #1B0904',
                  boxShadow: isCur ? '0 0 12px rgba(255, 224, 90, 0.75)' : '0 2px 0 #1B0904',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 13,
                  fontWeight: 900,
                  color: res ? '#FFFFFF' : isCur ? '#2B1002' : '#D5B992',
                }}
                className="tabular"
              >
                {res ? (
                  res.correct ? (
                    <HandPaintedIcon name="check" size={16} color="#FFFFFF" />
                  ) : (
                    <HandPaintedIcon name="close" size={16} color="#FFFFFF" />
                  )
                ) : (
                  i + 1
                )}
              </div>
            );
          })}
        </div>

        <div style={{ fontSize: 12.5, fontWeight: 800, color: '#FFE4A3' }}>
          每答对 1 题奖励 3,000 珍珠 · 全对额外送品质胶囊 ×1！
        </div>
      </div>

      {blockedBeforeStart ? (
        <div
          className="parchment-box"
          style={{
            flex: 1,
            minHeight: 0,
            padding: '16px 20px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            textAlign: 'center',
          }}
        >
          <UiIcon name="quiz" size={52} />
          <div style={{ fontSize: 18, fontWeight: 900, color: '#3B1204' }}>
            {isQuotaUnready
              ? isLoadingQuota
                ? '正在翻开博士知识卷轴…'
                : '暂未连上今日问答啦！'
              : '今日博士问答次数已用完啦！'}
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: '#6E3208', maxWidth: 520, lineHeight: 1.5 }}>
            {isQuotaUnready
              ? isLoadingQuota
                ? '请稍等片刻，马上就能开始新一轮 5 题趣味问答赢取珍珠与品质胶囊哦！'
                : '点下方「重新读取次数」即可开启新一轮 5 题趣味问答，赢取珍珠与品质胶囊！'
              : QUIZ_EXHAUSTED_MSG}
          </div>
          {!isQuotaUnready && quizAct && quizAct.allowVoucher && (
            <div style={{ width: '100%', maxWidth: 620 }}>
              <BatchVoucherBar
                activity={quizAct}
                voucherBalance={voucherBalance}
                onUseBatch={handleUseBatch}
                onQuotaHit={quota?.onQuotaHit}
                onMessage={onToast}
                busy={quota?.busyActivity === 'quiz_round'}
                style={{ padding: '5px 12px', gap: '5px 10px' }}
              />
            </div>
          )}
          <div style={{ display: 'flex', gap: 10 }}>
            {isQuotaUnready && !isLoadingQuota && typeof quota?.refresh === 'function' && (
              <button
                type="button"
                className="flash-btn-primary"
                disabled={retrying}
                onClick={() => void handleRetryQuota()}
                style={{ padding: '8px 20px', fontSize: 14 }}
              >
                <span>{retrying ? '重试中…' : '重新读取次数'}</span>
              </button>
            )}
            <button
              type="button"
              className="flash-btn-green"
              onClick={onClose}
              style={{ padding: '8px 22px', fontSize: 14 }}
            >
              <span>返回冒险</span>
            </button>
          </div>
        </div>
      ) : !finished && currentQ ? (
        <>
          {/* Big Readable 15.5px Question Parchment Card */}
          <div
            className="parchment-box"
            style={{
              padding: showQuotaStrip ? '11px 16px' : '15px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="flash-gold-ribbon">
                第 {index + 1} / {QUIZ_ROUND_SIZE} 题 · {currentQ.category}
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 900,
                  color: '#8A4608',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <PearlDot size={14} /> +{currentQ.rewardPearls.toLocaleString()}
              </span>
            </div>
            <div
              style={{
                fontSize: 15.5,
                fontWeight: 900,
                color: '#2B1002',
                lineHeight: 1.48,
              }}
            >
              {currentQ.question}
            </div>
          </div>

          {/* 4 Chunky Glossy Answer Buttons (A / B / C / D) */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 9,
              flex: 1,
              minHeight: 0,
              alignContent: 'center',
            }}
          >
            {currentQ.options.map((opt, idx) => {
              const isPicked = picked === idx;
              const isAnswer = idx === currentQ.answerIndex;
              const revealed = picked !== null;

              let bg = 'linear-gradient(180deg, #4B2214 0%, #2D1109 100%)';
              let border = '2.5px solid #A86416';
              let textColor = '#FFF8EC';
              if (revealed && isAnswer) {
                bg = 'linear-gradient(180deg, #4ADE80 0%, #15803D 100%)';
                border = '3px solid #1B0904';
                textColor = '#FFFFFF';
              } else if (revealed && isPicked && !isAnswer) {
                bg = 'linear-gradient(180deg, #FB7185 0%, #BE123C 100%)';
                border = '3px solid #1B0904';
                textColor = '#FFFFFF';
              }

              return (
                <button
                  key={idx}
                  type="button"
                  disabled={revealed || submitting}
                  onClick={() => handlePickOption(idx)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 11,
                    padding: showQuotaStrip ? '10px 14px' : '12px 15px',
                    borderRadius: 10,
                    background: bg,
                    border,
                    boxShadow:
                      'inset 0 2px 0 rgba(255, 250, 224, 0.25), 0 3px 0 #1B0904',
                    color: textColor,
                    textAlign: 'left',
                    fontSize: 14,
                    fontWeight: 900,
                    lineHeight: 1.32,
                    cursor: revealed ? 'default' : 'pointer',
                    transition: 'transform 70ms ease, filter 70ms ease',
                  }}
                >
                  <span
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 7,
                      background:
                        revealed && isAnswer
                          ? '#14532D'
                          : revealed && isPicked
                          ? '#881337'
                          : 'linear-gradient(180deg, #FFE866, #D98A1C)',
                      color: revealed && (isAnswer || isPicked) ? '#FFFFFF' : '#2B1002',
                      border: '2px solid #1B0904',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 13.5,
                      fontWeight: 900,
                      flexShrink: 0,
                    }}
                  >
                    {OPTION_LETTERS[idx]}
                  </span>
                  <span style={{ flex: 1 }}>{opt}</span>
                  {revealed && isAnswer && <HandPaintedIcon name="check" size={18} color="#FFFDF5" />}
                  {revealed && isPicked && !isAnswer && <HandPaintedIcon name="close" size={18} color="#FFFDF5" />}
                </button>
              );
            })}
          </div>

          {/* Instant Feedback & Explanation Strip */}
          <div
            className="flash-subcard"
            style={{
              padding: '8px 13px',
              minHeight: 58,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              borderColor:
                picked === null
                  ? '#7A4316'
                  : picked === currentQ.answerIndex
                  ? '#4ADE80'
                  : '#FB7185',
            }}
          >
            {picked === null ? (
              <div style={{ fontSize: 13.5, fontWeight: 800, color: '#FFE4A3', display: 'flex', alignItems: 'center', gap: 8 }}>
                <HandPaintedIcon name="sparkle" size={18} color="#FFE85E" />
                <span>想一想，点击上面的 A / B / C / D 选项作答吧！</span>
              </div>
            ) : (
              <>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 900,
                      color: picked === currentQ.answerIndex ? '#86EFAC' : '#FDA4AF',
                    }}
                  >
                    {picked === currentQ.answerIndex
                      ? '回答正确！+3,000 珍珠已记入本轮奖励！'
                      : `差一点哦！正确答案是 ${OPTION_LETTERS[currentQ.answerIndex]}`}
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: '#FFF4DC', marginTop: 2, lineHeight: 1.38 }}>
                    {currentQ.explanation}
                  </div>
                </div>
                <button
                  type="button"
                  className="flash-btn-primary"
                  disabled={submitting || (index + 1 >= questions.length && (isQuotaUnready || isExhausted))}
                  onClick={() => void handleNextOrFinish()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '8px 18px',
                    fontSize: 13.5,
                    flexShrink: 0,
                  }}
                >
                  {(submitting || (index + 1 >= questions.length && isQuotaUnready && isLoadingQuota)) && (
                    <InlineSpinner size={13} tone="ink" />
                  )}
                  <span>
                    {submitting
                      ? '结算奖励中…'
                      : index + 1 < questions.length
                        ? '下一题'
                        : isQuotaUnready
                          ? blockingBtnLabel
                          : isExhausted
                            ? '今日次数已用完'
                            : '领取本轮奖励'}
                  </span>
                  {!(submitting || (index + 1 >= questions.length && isQuotaUnready && isLoadingQuota)) && (
                    <HandPaintedIcon name="chevronDown" size={15} color="#1E0B03" style={{ transform: 'rotate(-90deg)' }} />
                  )}
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        /* Joyful End-of-Round Reward Screen */
        <div
          className="parchment-box"
          style={{
            flex: 1,
            minHeight: 0,
            padding: isExhausted && quizAct?.allowVoucher ? '12px 18px' : 20,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: isExhausted && quizAct?.allowVoucher ? 8 : 12,
            textAlign: 'center',
          }}
        >
          <UiIcon name="quiz" size={isExhausted && quizAct?.allowVoucher ? 46 : 58} />
          <div style={{ fontSize: isExhausted && quizAct?.allowVoucher ? 18 : 21, fontWeight: 900, color: '#3B1204' }}>
            {correctCount === QUIZ_ROUND_SIZE
              ? '满分天才！不愧是博览群书的趣丸岛训练师！'
              : correctCount >= 3
              ? '太棒啦！不愧是博览群书的趣丸岛训练师！'
              : '加油哦！多逛逛趣丸岛就能记住所有小知识啦！'}
          </div>
          <div style={{ fontSize: 14.5, fontWeight: 900, color: '#6E3208' }} className="tabular">
            本轮答对 <strong>{correctCount}</strong> / {QUIZ_ROUND_SIZE} 题
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <div className="flash-currency-pill" style={{ padding: '6px 14px', fontSize: 14.5 }}>
              <PearlDot size={17} />
              <span>+{(correctCount * PEARLS_PER_CORRECT).toLocaleString()} 珍珠</span>
            </div>
            {correctCount === QUIZ_ROUND_SIZE && (
              <div
                className="flash-currency-pill"
                style={{ padding: '6px 14px', fontSize: 14, color: '#86EFAC' }}
              >
                <HandPaintedIcon name="trophy" size={17} />
                <span>满分额外奖：品质胶囊 ×1 + 超级球 ×2</span>
              </div>
            )}
          </div>

          {isExhausted && (
            <div style={{ fontSize: 13, fontWeight: 800, color: '#8A3808', maxWidth: 540 }}>
              {QUIZ_EXHAUSTED_MSG}
            </div>
          )}

          {isExhausted && quizAct && quizAct.allowVoucher && (
            <div style={{ width: '100%', maxWidth: 620 }}>
              <BatchVoucherBar
                activity={quizAct}
                voucherBalance={voucherBalance}
                onUseBatch={handleUseBatch}
                onQuotaHit={quota?.onQuotaHit}
                onMessage={onToast}
                busy={quota?.busyActivity === 'quiz_round'}
                style={{ padding: '4px 10px', gap: '4px 8px' }}
              />
            </div>
          )}

          <div style={{ display: 'flex', gap: 12, marginTop: 2 }}>
            <button
              type="button"
              className="flash-btn-primary"
              disabled={isQuotaUnready || isExhausted}
              onClick={handleRestart}
              style={{ padding: '8px 22px', fontSize: 14.5 }}
            >
              <HandPaintedIcon name="refresh" size={16} />
              <span>
                {isQuotaUnready
                  ? blockingBtnLabel
                  : isExhausted
                    ? '今日次数已用完'
                    : '再来一轮'}
              </span>
            </button>
            <button
              type="button"
              className="flash-btn-green"
              onClick={onClose}
              style={{ padding: '8px 22px', fontSize: 14.5 }}
            >
              <span>返回冒险</span>
            </button>
          </div>
        </div>
      )}
    </FlashModal>
  );
};

// ==================== 2. MuseumModal（时光记忆） ====================

export type MuseumTab = 'letter' | 'timeline' | 'memories' | 'trivia';

export interface MuseumModalProps {
  initialTab?: MuseumTab;
  onClose: () => void;
  onReplayPrologue?: () => void;
}

interface ExtraTriviaCard {
  id: string;
  kind: '彩蛋' | '辟谣' | '冷知识' | '音频考据';
  title: string;
  body: string;
}

const AUDIO_TRIVIA_CARD: ExtraTriviaCard = {
  id: 't6_audio',
  kind: '音频考据',
  title: '143.6 BPM 摇滚战斗曲与 81 BPM 钢琴旋律',
  body: '依据社区留存旋律谱面编排：战斗曲接近 143.6 BPM A 小调电吉他摇滚，城镇主题接近 81 BPM 大调抒情钢琴，内置精灵岛合成旋律引擎即按此节拍与音色逐曲编排。',
};

const TRIVIA_BADGE_STYLE: Record<
  ExtraTriviaCard['kind'],
  { bg: string; border: string; color: string }
> = {
  辟谣: { bg: '#451212', border: '#F87171', color: '#FECACA' },
  彩蛋: { bg: '#472D09', border: '#FBBF24', color: '#FDE68A' },
  冷知识: { bg: '#0B2F44', border: '#38BDF8', color: '#BAE6FD' },
  音频考据: { bg: '#2E1447', border: '#C084FC', color: '#E9D5FF' },
};

export const MuseumModal: React.FC<MuseumModalProps> = ({
  initialTab = 'letter',
  onClose,
  onReplayPrologue,
}) => {
  const [tab, setTab] = useState<MuseumTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const triviaCards: ExtraTriviaCard[] = useMemo(
    () => [...MUSEUM_ARCHIVE.trivia, AUDIO_TRIVIA_CARD],
    [],
  );

  return (
    <FlashModal
      title="时光记忆"
      icon="guide"
      onClose={onClose}
      width={832}
      height={498}
      headerLeft={
        onReplayPrologue ? (
          <button
            type="button"
            className="flash-btn-secondary"
            onClick={() => {
              audio.playSfx('click');
              onReplayPrologue();
            }}
            style={{ padding: '5px 10px', fontSize: 12.5 }}
          >
            <HandPaintedIcon name="sparkle" size={14} />
            <span>重温序章</span>
          </button>
        ) : undefined
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14, overflow: 'hidden' }}
    >
      <div className="sn-tabs" style={{ flexShrink: 0 }}>
        {(
          [
            { id: 'letter', label: '致训练师的信', icon: <HandPaintedIcon name="mailbox" size={14} /> },
            { id: 'timeline', label: '大事记', icon: <HandPaintedIcon name="calendar" size={14} /> },
            { id: 'memories', label: '社区摘录', icon: <HandPaintedIcon name="heart" size={14} /> },
            { id: 'trivia', label: '趣闻小记', icon: <HandPaintedIcon name="book" size={14} /> },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            className={`sn-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => {
              audio.playSfx('click');
              setTab(t.id);
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', paddingRight: 4 }}>
        {tab === 'letter' && (
          <div
            className="parchment-box"
            style={{
              padding: '20px 26px',
              display: 'flex',
              flexDirection: 'column',
              gap: 13,
              lineHeight: 1.75,
              fontSize: 14.5,
              fontWeight: 700,
              color: '#2B1203',
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 900, color: '#7C2D12', fontStyle: 'italic' }}>
              「{MUSEUM_ARCHIVE.openingQuote}」
            </div>
            {MUSEUM_ARCHIVE.letter.map((para, i) => (
              <p key={i} style={{ margin: 0 }}>
                {para}
              </p>
            ))}
            <div
              style={{
                marginTop: 6,
                paddingTop: 10,
                borderTop: '1.5px solid rgba(110, 62, 22, 0.28)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                fontSize: 13,
                color: '#5C2C07',
              }}
            >
              {MUSEUM_ARCHIVE.slogans.map((s, i) => (
                <div key={i}>· {s}</div>
              ))}
            </div>
          </div>
        )}

        {tab === 'timeline' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {MUSEUM_ARCHIVE.timeline.map((item, i) => (
              <div
                key={i}
                className="flash-subcard"
                style={{
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                }}
              >
                <span
                  style={{
                    minWidth: 96,
                    padding: '3px 8px',
                    borderRadius: 5,
                    background: '#1C0904',
                    border: '1.5px solid #E6931B',
                    color: '#FFE85E',
                    fontSize: 12.5,
                    fontWeight: 900,
                    textAlign: 'center',
                    flexShrink: 0,
                  }}
                  className="tabular"
                >
                  {item.date}
                </span>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 14.5, fontWeight: 900, color: '#FFF6D8' }}>
                      {item.title}
                    </span>
                    <span
                      style={{
                        padding: '1px 7px',
                        borderRadius: 4,
                        background: '#5A2A0E',
                        border: '1px solid #C97A18',
                        fontSize: 12,
                        fontWeight: 800,
                        color: '#FFE499',
                      }}
                    >
                      {item.badge}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: '#EAD3B0', marginTop: 3, lineHeight: 1.5 }}>
                    {item.detail}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'memories' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {MUSEUM_ARCHIVE.memories.map((m) => (
              <div
                key={m.id}
                className="parchment-box"
                style={{
                  padding: '12px 15px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 13.5, fontWeight: 800, lineHeight: 1.6, color: '#2B1203' }}>
                  {m.quote}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    fontWeight: 900,
                    color: '#6E350B',
                    borderTop: '1px solid rgba(110,53,11,0.22)',
                    paddingTop: 6,
                  }}
                >
                  <span>{m.tag}</span>
                  <span>
                    {m.source} · {m.likes}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'trivia' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {triviaCards.map((c) => {
              const st = TRIVIA_BADGE_STYLE[c.kind];
              return (
                <div
                  key={c.id}
                  className="flash-subcard"
                  style={{ padding: '11px 14px' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span
                      style={{
                        padding: '1px 8px',
                        borderRadius: 4,
                        background: st.bg,
                        border: `1.5px solid ${st.border}`,
                        color: st.color,
                        fontSize: 12,
                        fontWeight: 900,
                      }}
                    >
                      {c.kind}
                    </span>
                    <span style={{ fontSize: 14.5, fontWeight: 900, color: '#FFF6DC' }}>
                      {c.title}
                    </span>
                  </div>
                  <div style={{ fontSize: 13.5, color: '#EAD3B0', marginTop: 5, lineHeight: 1.55 }}>
                    {c.body}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </FlashModal>
  );
};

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

const TogglePill: React.FC<{
  on: boolean;
  onLabel?: string;
  offLabel?: string;
  onClick: () => void;
}> = ({ on, onLabel = '开', offLabel = '关', onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={on ? 'flash-btn-green' : 'flash-btn-secondary'}
    style={{ padding: '2px 12px', fontSize: 12.5, minWidth: 62 }}
  >
    {on ? onLabel : offLabel}
  </button>
);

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
  accountUsername,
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
  const [localBgmSource, setLocalBgmSource] = useState<BgmSource>(
    () => bgmSourceProp ?? audio.getBgmSource(),
  );
  const [localShake, setLocalShake] = useState(shakeProp ?? true);
  const [localGuide, setLocalGuide] = useState(guideProp ?? true);
  const [localRetro, setLocalRetro] = useState(retroProp ?? false);
  const [localAutoHeal, setLocalAutoHeal] = useState(autoHealProp ?? false);
  const [localCalendarMode, setLocalCalendarMode] = useState<'quwan' | 'gregorian'>(
    calendarModeProp ?? 'quwan',
  );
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
  const [fallbackResetMs, setFallbackResetMs] = useState<number>(
    () => computeApproxIslandClock().resetInMs,
  );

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
    const chosen =
      id === 'auto'
        ? '自动优选线路'
        : (next.mirrors.find((m) => m.id === id)?.label ?? id);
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
        onToast?.(
          active
            ? `线路检查完成，当前顺畅：${active.label}`
            : '线路检查完成！',
        );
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

  useEffect(() => {
    if (!showInstallGuide) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setShowInstallGuide(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [showInstallGuide]);

  return (
    <J92Modal
      title="游戏设置"
      icon="gearBronze"
      onClose={onClose}
      width={960}
      height={656}
      bodyStyle={{
        position: 'relative',
        padding: '6px 14px',
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: 5,
        alignContent: 'start',
        overflowY: 'auto',
      }}
      footer={
        <>
          <span style={{ color: '#D8BD96', fontWeight: 700 }}>
            你的冒险进度会自动保存哦！
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
            {onOpenUpdates && (
              <button
                type="button"
                onClick={() => {
                  audio.playSfx('click');
                  onOpenUpdates();
                }}
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: '#FFE49E',
                  textDecoration: 'underline',
                  textUnderlineOffset: 2,
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                更新公告
              </button>
            )}
            {onOpenFeedback && (
              <button
                type="button"
                onClick={() => {
                  audio.playSfx('click');
                  onOpenFeedback();
                }}
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: '#FFE49E',
                  textDecoration: 'underline',
                  textUnderlineOffset: 2,
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                意见信箱
              </button>
            )}
          </div>
        </>
      }
    >
      {/* Card 1: 音乐与音效 */}
      <J92Section
        title={
          <>
            <HandPaintedIcon name="soundOn" size={14} color="#FFE470" />
            <span>音乐与音效</span>
          </>
        }
        bodyStyle={{ gap: 5, padding: '6px 13px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 14.5, fontWeight: 900 }}>背景音乐</span>
          <J92ChoiceGroup
            ariaLabel="背景音乐源"
            value={activeBgmSource}
            onChange={(next) => {
              audio.playSfx('click');
              emitAudio({ bgmSource: next });
            }}
            options={[
              { value: 'original', label: '乐曲原声' },
              { value: 'synth', label: '合成旋律' },
            ]}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, opacity: muted ? 0.55 : 1 }}>
          <span style={{ fontSize: 14.5, fontWeight: 900 }}>音乐音量</span>
          <div style={{ pointerEvents: muted ? 'none' : 'auto' }}>
            <GhibliSlider
              ariaLabel="背景音乐音量"
              value={Math.round(bgmVol * 100)}
              min={0}
              max={100}
              step={1}
              onChange={(next) => emitAudio({ bgmVol: next / 100 })}
            />
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, opacity: muted ? 0.55 : 1 }}>
          <span style={{ fontSize: 14.5, fontWeight: 900 }}>游戏音效</span>
          <div style={{ pointerEvents: muted ? 'none' : 'auto' }}>
            <GhibliSlider
              ariaLabel="动作与界面音效"
              value={Math.round(sfxVol * 100)}
              min={0}
              max={100}
              step={1}
              onChange={(next) => emitAudio({ sfxVol: next / 100 })}
            />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto' }}>
          <span style={{ fontSize: 14.5, fontWeight: 900, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <HandPaintedIcon name={muted ? 'soundOff' : 'soundOn'} size={16} />
            静音模式
          </span>
          <TogglePill
            on={muted}
            onLabel="已静音"
            offLabel="正常"
            onClick={() => emitAudio({ muted: !muted })}
          />
        </div>
      </J92Section>

      {/* Card 2: 画面与体验 */}
      <J92Section
        title={
          <>
            <HandPaintedIcon name="sparkle" size={14} color="#FFE470" />
            <span>画面与体验</span>
          </>
        }
        right={
          !pwaState.isStandalone ? (
            <button
              type="button"
              className="mob-gh-settings-install-btn"
              onClick={handleSaveToDesktop}
              aria-expanded={showInstallGuide}
              title="把少年精灵王存到手机或电脑桌面，打开更大更清晰"
            >
              <span>存到桌面</span>
            </button>
          ) : undefined
        }
        bodyStyle={{ gap: 2.5, padding: '4px 13px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span style={{ fontSize: 13.5, fontWeight: 900, whiteSpace: 'nowrap' }}>画质省电</span>
          <J92ChoiceGroup
            ariaLabel="画质与省电模式"
            value={perfPref}
            onChange={handleSelectPerf}
            options={[
              { value: 'auto', label: '自动' },
              { value: 'saver', label: '省电' },
              { value: 'balanced', label: '流畅' },
              { value: 'ultra', label: '高清' },
            ]}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 13.5, fontWeight: 900 }}>外框与全屏</span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <J92ChoiceGroup
              ariaLabel="外框背景"
              value={theaterMode ? 'theater' : 'sky'}
              onChange={(next) => {
                if ((next === 'theater') !== theaterMode) {
                  audio.playSfx('click');
                  onToggleTheater();
                }
              }}
              options={[
                {
                  value: 'sky',
                  label: (
                    <>
                      <HandPaintedIcon name="sun" size={12} /> 晴空
                    </>
                  ),
                },
                {
                  value: 'theater',
                  label: (
                    <>
                      <HandPaintedIcon name="moon" size={12} /> 暗边
                    </>
                  ),
                },
              ]}
            />
            <J92Button variant="copper" onClick={handleFullscreen} style={{ padding: '2.5px 9px', fontSize: 12 }}>
              <HandPaintedIcon name={activeFs ? 'fullscreenExit' : 'fullscreenEnter'} size={12} />
              <span>{activeFs ? '退全屏' : '全屏'}</span>
            </J92Button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 14, fontWeight: 900 }}>战斗震屏</span>
          <J92Toggle
            ariaLabel="战斗震屏反馈"
            on={activeShake}
            onClick={() => {
              audio.playSfx('click');
              if (onToggleShake) onToggleShake();
              else setLocalShake((v) => !v);
            }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 14, fontWeight: 900 }}>20秒倒计时</span>
          <J92Toggle
            ariaLabel="战斗 20 秒倒计时"
            on={timerEnabled}
            onClick={() => {
              audio.playSfx('click');
              onToggleTimer();
            }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 14, fontWeight: 900 }}>新手引导提示</span>
          <J92Toggle
            ariaLabel="新手引导提示"
            on={activeGuide}
            onClick={() => {
              audio.playSfx('click');
              if (onToggleGuideHints) onToggleGuideHints();
              else setLocalGuide((v) => !v);
            }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
            <span style={{ fontSize: 13.5, fontWeight: 900, lineHeight: 1.2 }}>战后自动回复</span>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: '#6E3E16', lineHeight: 1.2 }}>
              野外与训练师战斗结束后自动回复全队体力与 PP
            </span>
          </div>
          <J92Toggle
            ariaLabel="战后自动回复"
            on={activeAutoHeal}
            onClick={() => {
              audio.playSfx('click');
              if (onToggleAutoHealAfterBattle) onToggleAutoHealAfterBattle();
              else setLocalAutoHeal((v) => !v);
            }}
          />
        </div>

        {onToggleV2Battle && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
              <span style={{ fontSize: 13.5, fontWeight: 900, lineHeight: 1.2 }}>新版高清战斗演出</span>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#6E3E16', lineHeight: 1.2 }}>
                启用技能特写、暴击顿帧与新版捕捉动效（老设备可切回经典版）
              </span>
            </div>
            <J92Toggle
              ariaLabel="新版高清战斗演出"
              on={v2BattleProp !== false}
              onClick={() => {
                audio.playSfx('click');
                onToggleV2Battle();
              }}
            />
          </div>
        )}
      </J92Section>

      {/* Row 2: 历法 / 温泉 / 每日休息（跨双列紧凑排布） */}
      {!pwaState.isStandalone && showInstallGuide && (
        <div
          className="mob-gh-install-overlay"
          role="region"
          aria-label="存到桌面步骤说明"
          onClick={() => setShowInstallGuide(false)}
        >
          <div
            className="mob-gh-install-card"
            role="note"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mob-gh-install-head">
              <span className="mob-gh-install-title">
                <HandPaintedIcon name="sparkle" size={15} color="#C26B10" />
                <span>{pwaState.guideTitle}</span>
              </span>
              <button
                type="button"
                className="mob-gh-install-close"
                onClick={() => setShowInstallGuide(false)}
                aria-label="收起桌面添加提示"
              >
                <HandPaintedIcon name="close" size={12} color="#4A1E05" />
              </button>
            </div>
            <ol className="mob-gh-install-steps">
              {pwaState.guideSteps.map((step, idx) => (
                <li key={idx} className="mob-gh-install-step">
                  <span className="mob-gh-install-num tabular">{idx + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            <div className="mob-gh-install-tip">{pwaState.guideTip}</div>
          </div>
        </div>
      )}

      <section
        data-modal-section="true"
        className="ghibli-section j92-section"
        style={{
          gridColumn: '1 / -1',
          padding: '5px 13px',
          display: 'grid',
          gridTemplateColumns: '0.92fr 1.05fr 1.12fr',
          gap: 10,
          alignItems: 'center',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span style={{ fontSize: 14, fontWeight: 900, color: '#5C2D0C', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <HandPaintedIcon name="calendar" size={14} color="#C26B10" /> 日期样式
          </span>
          <J92ChoiceGroup
            ariaLabel="纪年显示"
            value={activeCalendarMode === 'gregorian' ? 'gregorian' : activeRetro ? 'quwan213' : 'quwan214'}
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
            options={[
              { value: 'quwan214', label: '趣丸历 214年' },
              { value: 'quwan213', label: '213 复古' },
              { value: 'gregorian', label: '公历' },
            ]}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 14, fontWeight: 900, color: '#5C2D0C', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <HandPaintedIcon name="flame" size={14} color="#E85A34" /> 温泉泡汤
          </span>
          <J92ChoiceGroup
            ariaLabel="温泉泡汤速度"
            value={activeHotSpringSpeed}
            onChange={(next) => {
              audio.playSfx('click');
              setLocalHotSpringSpeed(next);
              onChangeHotSpringSpeedMode?.(next);
            }}
            options={[
              { value: 'fast30s', label: '快速泡汤 30秒' },
              { value: 'classic10m', label: '悠闲泡汤 10分钟' },
            ]}
          />
        </div>

        <div className="tcard-gh-refresh-col">
          <span className="tcard-gh-refresh-head">
            <HandPaintedIcon name="sun" size={14} color="#C26B10" />
            <span>趣丸岛刷新</span>
            {quotaSummary?.doubleGrowthActive && (
              <span className="tcard-gh-double-pill tcard-gh-double-pill--compact">
                双倍成长
              </span>
            )}
          </span>
          <div
            className="tcard-gh-refresh-box"
            title="全岛每日活动于 00:00 统一刷新"
          >
            <span>每天 00:00 刷新 · {formatCountdown(effectiveResetMs)}</span>
            {quotaSummary && (
              <span className="tcard-gh-refresh-voucher">
                重置券 {quotaSummary.voucherBalance} 张
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Row 3: 折叠收纳的高级「资源线路与离线缓存」维护抽屉 (GAME-8 减负) */}
      <details
        style={{
          gridColumn: '1 / -1',
          borderRadius: 9,
          border: '2px solid #2A1205',
          background: 'linear-gradient(180deg, rgba(255, 247, 223, 0.96) 0%, rgba(246, 226, 173, 0.96) 100%)',
          overflow: 'hidden',
        }}
      >
        <summary
          style={{
            padding: '7px 14px',
            background: 'linear-gradient(180deg, #7A3D17 0%, #52230B 100%)',
            color: '#FFE9A3',
            fontSize: 13.5,
            fontWeight: 900,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            listStyle: 'none',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <HandPaintedIcon name="cloudSync" size={14} color="#7CE8FF" />
            <span>高级维护 · 资源线路与离线包</span>
            <span className="tabular" style={{ fontSize: 12, fontWeight: 700, color: '#E8F7DC', marginLeft: 4 }}>
              当前：{activeMirrorObj ? activeMirrorObj.label : netSnap.activeMirrorId}
              {totalPackCount > 0 ? ` · 已存本地 ${cachedCount}/${totalPackCount}` : ''}
            </span>
          </span>
          <span style={{ fontSize: 11.5, color: '#FDE68A' }}>点击展开 ▾</span>
        </summary>
        <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <div className="j92-choices" role="radiogroup" aria-label="选择资源加载线路" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                role="radio"
                aria-checked={netSnap.preferredMirrorId === 'auto'}
                className={`j92-choice${netSnap.preferredMirrorId === 'auto' ? ' is-active' : ''}`}
                onClick={() => handleSelectMirror('auto')}
                title="进游戏自动挑选当前最流畅的线路"
              >
                自动优选
              </button>
              {visibleMirrors.map((m) => {
                const pinned = netSnap.preferredMirrorId === m.id;
                const dotCls = m.demoted || !m.ok ? 'bad' : (m.rttMs ?? 0) > 400 ? 'warn' : 'ok';
                const statusText = mirrorStatusText(m);
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={pinned}
                    className={`j92-choice tabular${pinned ? ' is-active' : ''}`}
                    onClick={() => handleSelectMirror(m.id)}
                    title={`${m.label} · ${statusText}`}
                  >
                    <span className={`j92-net-dot ${dotCls}`} aria-hidden="true" />
                    <span>{m.label}</span>
                    <span style={{ fontSize: 12, opacity: 0.85 }}>{statusText}</span>
                  </button>
                );
              })}
              {deadMirrors.length > 0 && (
                <button
                  type="button"
                  className="j92-choice"
                  onClick={() => setShowDeadMirrors((v) => !v)}
                  style={{ opacity: 0.82, fontSize: 12 }}
                  title="查看当前网络下不可达的备用线路"
                >
                  {showDeadMirrors ? '收起不可用 ▴' : `不可用 (${deadMirrors.length}) ▾`}
                </button>
              )}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {onDownloadAllAssets && (
                <J92Button
                  variant="green"
                  onClick={() => {
                    audio.playSfx('click');
                    onClose();
                    onDownloadAllAssets();
                  }}
                  style={{ padding: '2px 9px', fontSize: 12 }}
                  title="把全部精灵、服装和地图提前存到设备里，多人游玩不卡顿"
                >
                  <span>{cacheStats?.allReady ? '✓ 已存全量画面' : '预下全量资源'}</span>
                </J92Button>
              )}
              {cachedCount > 0 && (
                <J92Button
                  variant="copper"
                  disabled={clearingCache}
                  onClick={handleClearCache}
                  style={{ padding: '2px 8px', fontSize: 12 }}
                >
                  {clearingCache && <InlineSpinner size={13} tone="light" />}
                  <span>{clearingCache ? '清理中…' : '清理本地图'}</span>
                </J92Button>
              )}
              <J92Button
                variant="copper"
                disabled={probingNet}
                onClick={handleReprobeMirrors}
                aria-label="重新测速"
                style={{ padding: '2px 8px', fontSize: 12 }}
              >
                {probingNet ? (
                  <InlineSpinner size={13} tone="light" />
                ) : (
                  <HandPaintedIcon name="refresh" size={11} />
                )}
                <span>{probingNet ? '检查中…' : '检查线路'}</span>
              </J92Button>
            </div>
          </div>
          {mirrorHealth.originOnly && deadMirrors.length > 0 && (
            <span style={{ fontSize: 12, fontWeight: 800, color: '#166534' }}>
              已自动锁定「直连源」并优先读本地缓存，免去卡顿重试
            </span>
          )}
        </div>
      </details>

      {/* Row 4 Left: 冒险账号 */}
      <J92Section title="冒险账号" bodyStyle={{ gap: 5, padding: '5px 12px' }}>
        {quwanId ? (
          <div
            className="tcard-gh-settings-id-row"
            title={accountUsername ? `登录账号：${accountUsername} · 趣丸号 ${quwanId}` : `趣丸号 ${quwanId}`}
          >
            <div className="tcard-gh-settings-id-meta">
              <span className="tcard-gh-name--sm">
                角色：{playerName || '训练师'}
              </span>
              <span className="tcard-gh-id-chip tcard-gh-id-chip--sm tcard-gh-tabular">
                趣丸号 {quwanId}
              </span>
            </div>
            <button
              type="button"
              className={`tcard-gh-copy-btn${copiedId ? ' tcard-gh-copy-btn--copied' : ''}`}
              onClick={handleCopyQuwanId}
              aria-label="复制趣丸号"
              title={`点击复制趣丸号 ${quwanId}`}
            >
              {copiedId ? '已复制 ✓' : '复制'}
            </button>
          </div>
        ) : (
          <div style={{ fontSize: 13, color: '#5C2D0C', fontWeight: 800, lineHeight: 1.3 }}>
            进度会自动保存，随时可以切换角色哦！
          </div>
        )}

        <div style={{ marginTop: 'auto' }}>
          {!confirmLogout ? (
            <J92Button
              variant="danger"
              onClick={() => {
                audio.playSfx('click');
                setConfirmLogout(true);
              }}
              style={{ width: '100%', padding: '5px 12px', fontSize: 14 }}
            >
              <HandPaintedIcon name="exitDoor" size={16} />
              <span>返回登录界面</span>
            </J92Button>
          ) : (
            <div
              style={{
                padding: '4px 8px',
                borderRadius: 5,
                background: '#3B150B',
                border: '1.4px solid #FACC15',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 900, color: '#FFF4C8' }}>确认返回登录界面？</span>
              <div style={{ display: 'flex', gap: 5 }}>
                <J92Button
                  variant="danger"
                  onClick={() => {
                    audio.playSfx('click');
                    onReturnLogin();
                  }}
                  style={{ padding: '2.5px 10px', fontSize: 11.5 }}
                >
                  确认
                </J92Button>
                <J92Button
                  variant="copper"
                  onClick={() => setConfirmLogout(false)}
                  style={{ padding: '2.5px 9px', fontSize: 11.5 }}
                >
                  取消
                </J92Button>
              </div>
            </div>
          )}
        </div>
      </J92Section>

      {/* Row 4 Right: 常用按键（精简低密度、大字号易读） */}
      <J92Section
        title={
          <>
            <HandPaintedIcon name="keyboard" size={14} color="#FFE470" />
            <span>常用按键</span>
          </>
        }
        bodyStyle={{ padding: '5px 11px', gap: 0 }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
          {[
            ...SHORTCUTS.filter((s) => s.keys !== 'Esc').slice(0, 5),
            ...SHORTCUTS.filter((s) => s.keys === 'Esc'),
          ].map((sc) => (
            <div
              key={sc.keys}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '3px 8px',
                borderRadius: 6,
                background: '#3D1A08',
                border: '1.5px solid #7A431C',
              }}
            >
              <kbd
                style={{
                  padding: '1px 6px',
                  borderRadius: 4,
                  background: 'linear-gradient(180deg, #FFF3AE, #F2A926)',
                  border: '1.4px solid #1E0B03',
                  color: '#2B0F02',
                  fontSize: 11.5,
                  fontWeight: 900,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {sc.keys.replace(' / 方向键', '').replace('Space / ', '')}
              </kbd>
              <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FFF6DE', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sc.desc.replace('与最近 NPC / 物体互动', '对话互动').replace('移动主角', '走路')}
              </span>
            </div>
          ))}
        </div>
      </J92Section>
    </J92Modal>
  );
};
