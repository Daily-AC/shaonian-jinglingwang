import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Film,
  Flame,
  HelpCircle,
  Keyboard,
  LogOut,
  Mail,
  Maximize2,
  MessageSquareHeart,
  Minimize2,
  Moon,
  Music,
  RefreshCw,
  Sparkles,
  Sun,
  Sunrise,
  Upload,
  Volume2,
  VolumeX,
  Wifi,
  XCircle,
} from 'lucide-react';
import { MUSEUM_ARCHIVE, QUIZ_QUESTIONS } from '../data/world.ts';
import type { BgmSource, QuizQuestion, SaveSlot } from '../data/types.ts';
import { audio } from '../engine/audio.ts';
import { recordDailyTask } from '../engine/save.ts';
import {
  getAssetRouterSnapshot,
  initAssetRouter,
  setPreferredMirror,
  type AssetRouterSnapshot,
} from '../utils/assetUrl.ts';
import { FlashModal, PearlDot, UiIcon } from './FlashChrome.tsx';
import { J92Button, J92ChoiceGroup, J92Modal, J92Section, J92Toggle } from '../ui/j92/index.tsx';

// ==================== 1. QuizModal（趣味答题） ====================

export interface QuizModalProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const QUIZ_ROUND_SIZE = 5;
const PEARLS_PER_CORRECT = 3000;
const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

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
}) => {
  const [questions, setQuestions] = useState<QuizQuestion[]>(() =>
    drawFiveQuestions(save.daily.quizAnsweredIds),
  );
  const [index, setIndex] = useState<number>(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [results, setResults] = useState<Array<{ id: string; correct: boolean }>>([]);
  const [finished, setFinished] = useState<boolean>(false);

  const currentQ = questions[index];
  const correctCount = results.filter((r) => r.correct).length;

  const handlePickOption = (optIdx: number) => {
    if (picked !== null || finished || !currentQ) return;
    setPicked(optIdx);
    const isCorrect = optIdx === currentQ.answerIndex;
    setResults((prev) => [...prev, { id: currentQ.id, correct: isCorrect }]);
    if (isCorrect) {
      audio.playSfx('coin');
    } else {
      audio.playSfx('immune');
    }
  };

  const handleNextOrFinish = () => {
    if (picked === null) return;
    audio.playSfx('click');
    if (index + 1 < questions.length) {
      setIndex((i) => i + 1);
      setPicked(null);
      return;
    }

    const totalCorrect = results.filter((r) => r.correct).length;
    const isPerfect = totalCorrect === QUIZ_ROUND_SIZE;
    const earnedPearls = totalCorrect * PEARLS_PER_CORRECT;
    const answeredRightIds = results.filter((r) => r.correct).map((r) => r.id);

    onUpdateSave((prev) => {
      const mergedAnswered = Array.from(
        new Set([...prev.daily.quizAnsweredIds, ...answeredRightIds]),
      );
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
      height={492}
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
        gap: 12,
        padding: 16,
        overflow: 'hidden',
      }}
    >
      {/* Top Progress Dots */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {Array.from({ length: QUIZ_ROUND_SIZE }).map((_, i) => {
            const res = results[i];
            const isCur = !finished && i === index;
            return (
              <div
                key={i}
                style={{
                  width: 34,
                  height: 34,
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
                  fontSize: 13.5,
                  fontWeight: 900,
                  color: res ? '#FFFFFF' : isCur ? '#2B1002' : '#D5B992',
                }}
                className="tabular"
              >
                {res ? (
                  res.correct ? (
                    <CheckCircle2 size={18} />
                  ) : (
                    <XCircle size={18} />
                  )
                ) : (
                  i + 1
                )}
              </div>
            );
          })}
        </div>

        <div style={{ fontSize: 13, fontWeight: 800, color: '#FFE4A3' }}>
          每答对 1 题奖励 3,000 珍珠 · 全对额外送品质胶囊 ×1！
        </div>
      </div>

      {!finished && currentQ ? (
        <>
          {/* Big Readable 16px Question Parchment Card */}
          <div
            className="parchment-box"
            style={{
              padding: '16px 20px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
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
                fontSize: 16,
                fontWeight: 900,
                color: '#2B1002',
                lineHeight: 1.55,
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
              gap: 11,
              flex: 1,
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
                  disabled={revealed}
                  onClick={() => handlePickOption(idx)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '13px 16px',
                    borderRadius: 10,
                    background: bg,
                    border,
                    boxShadow:
                      'inset 0 2px 0 rgba(255, 250, 224, 0.25), 0 3px 0 #1B0904',
                    color: textColor,
                    textAlign: 'left',
                    fontSize: 14.5,
                    fontWeight: 900,
                    lineHeight: 1.35,
                    cursor: revealed ? 'default' : 'pointer',
                    transition: 'transform 70ms ease, filter 70ms ease',
                  }}
                >
                  <span
                    style={{
                      width: 30,
                      height: 30,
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
                      fontSize: 14,
                      fontWeight: 900,
                      flexShrink: 0,
                    }}
                  >
                    {OPTION_LETTERS[idx]}
                  </span>
                  <span style={{ flex: 1 }}>{opt}</span>
                  {revealed && isAnswer && <CheckCircle2 size={20} color="#FFFDF5" />}
                  {revealed && isPicked && !isAnswer && <XCircle size={20} color="#FFFDF5" />}
                </button>
              );
            })}
          </div>

          {/* Instant Feedback & Explanation Strip */}
          <div
            className="flash-subcard"
            style={{
              padding: '10px 14px',
              minHeight: 68,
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
                <HelpCircle size={18} color="#FFE85E" />
                <span>想一想，点击上面的 A / B / C / D 选项作答吧！</span>
              </div>
            ) : (
              <>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 900,
                      color: picked === currentQ.answerIndex ? '#86EFAC' : '#FDA4AF',
                    }}
                  >
                    {picked === currentQ.answerIndex
                      ? '回答正确！+3,000 珍珠已记入本轮奖励！'
                      : `差一点哦！正确答案是 ${OPTION_LETTERS[currentQ.answerIndex]}`}
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#FFF4DC', marginTop: 2, lineHeight: 1.4 }}>
                    {currentQ.explanation}
                  </div>
                </div>
                <button
                  type="button"
                  className="flash-btn-primary"
                  onClick={handleNextOrFinish}
                  style={{ padding: '9px 20px', fontSize: 14, flexShrink: 0 }}
                >
                  <span>{index + 1 < questions.length ? '下一题' : '领取本轮奖励'}</span>
                  <ArrowRight size={16} />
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
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
            textAlign: 'center',
          }}
        >
          <UiIcon name="quiz" size={64} />
          <div style={{ fontSize: 22, fontWeight: 900, color: '#3B1204' }}>
            {correctCount === QUIZ_ROUND_SIZE
              ? '满分天才！不愧是博览群书的趣丸岛训练师！'
              : correctCount >= 3
              ? '太棒啦！不愧是博览群书的趣丸岛训练师！'
              : '加油哦！多逛逛趣丸岛就能记住所有小知识啦！'}
          </div>
          <div style={{ fontSize: 15, fontWeight: 900, color: '#6E3208' }} className="tabular">
            本轮答对 <strong>{correctCount}</strong> / {QUIZ_ROUND_SIZE} 题
          </div>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
            <div className="flash-currency-pill" style={{ padding: '7px 16px', fontSize: 15 }}>
              <PearlDot size={18} />
              <span>+{(correctCount * PEARLS_PER_CORRECT).toLocaleString()} 珍珠</span>
            </div>
            {correctCount === QUIZ_ROUND_SIZE && (
              <div
                className="flash-currency-pill"
                style={{ padding: '7px 16px', fontSize: 14.5, color: '#86EFAC' }}
              >
                <Award size={18} />
                <span>满分额外奖：品质胶囊 ×1 + 超级球 ×2</span>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
            <button
              type="button"
              className="flash-btn-primary"
              onClick={handleRestart}
              style={{ padding: '10px 24px', fontSize: 15 }}
            >
              <RefreshCw size={17} />
              <span>再来一轮</span>
            </button>
            <button
              type="button"
              className="flash-btn-green"
              onClick={onClose}
              style={{ padding: '10px 24px', fontSize: 15 }}
            >
              <span>返回冒险</span>
            </button>
          </div>
        </div>
      )}
    </FlashModal>
  );
};

// ==================== 2. MuseumModal（开发档案室 — 仅由设置页底部入口打开） ====================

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
  title: '143.6 BPM 摇滚战斗曲与 81 BPM 钢琴考据',
  body: '依据社区留存实况音频频谱测算：战斗曲接近 143.6 BPM A 小调电吉他摇滚（5.5kHz 温润低通质感），城镇主题接近 81 BPM 大调抒情钢琴，内置 Web Audio 合成器即按此节拍与音色逐曲编排。',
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
      title="开发档案室"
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
            <Film size={14} />
            <span>重温序章</span>
          </button>
        ) : undefined
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14, overflow: 'hidden' }}
    >
      <div className="sn-tabs" style={{ flexShrink: 0 }}>
        {(
          [
            { id: 'letter', label: '致训练师的信', icon: <Mail size={14} /> },
            { id: 'timeline', label: '大事记', icon: <Clock size={14} /> },
            { id: 'memories', label: '社区摘录', icon: <MessageSquareHeart size={14} /> },
            { id: 'trivia', label: '资料与辟谣', icon: <BookOpen size={14} /> },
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
                borderTop: '1.5px dashed #9F6318',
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
  /** V3 optional settings controls (safe local fallbacks) */
  calendarMode?: 'quwan' | 'gregorian';
  onChangeCalendarMode?: (mode: 'quwan' | 'gregorian') => void;
  hotSpringSpeedMode?: 'fast30s' | 'classic10m';
  onChangeHotSpringSpeedMode?: (mode: 'fast30s' | 'classic10m') => void;
  onRestToTomorrow?: () => void;
  simDayOffset?: number;
  onChangeAudio?: (next: AudioSettingsPatch) => void;
  onUpdateAudio?: (patch: Partial<AudioSettingsPatch>) => void;
  onToggleTheater: () => void;
  onToggleTimer: () => void;
  onToggleFullscreen?: () => void;
  onToggleShake?: () => void;
  onToggleGuideHints?: () => void;
  onToggleRetroDateEgg?: () => void;
  onExportSave: () => void;
  onImportSave?: (jsonText: string) => void;
  onReturnLogin: () => void;
  onOpenMuseum?: () => void;
  onOpenUpdates?: () => void;
  onOpenFeedback?: () => void;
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
  calendarMode: calendarModeProp,
  onChangeCalendarMode,
  hotSpringSpeedMode: hotSpringSpeedProp,
  onChangeHotSpringSpeedMode,
  onRestToTomorrow,
  simDayOffset = 0,
  onChangeAudio,
  onUpdateAudio,
  onToggleTheater,
  onToggleTimer,
  onToggleFullscreen,
  onToggleShake,
  onToggleGuideHints,
  onToggleRetroDateEgg,
  onExportSave,
  onImportSave,
  onReturnLogin,
  onOpenUpdates,
  onOpenFeedback,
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
  const [localCalendarMode, setLocalCalendarMode] = useState<'quwan' | 'gregorian'>(
    calendarModeProp ?? 'quwan',
  );
  const [localHotSpringSpeed, setLocalHotSpringSpeed] = useState<'fast30s' | 'classic10m'>(
    hotSpringSpeedProp ?? 'fast30s',
  );
  const [localFs, setLocalFs] = useState(() => Boolean(document.fullscreenElement));
  const [importStatus, setImportStatus] = useState<string>('');
  const [netSnap, setNetSnap] = useState<AssetRouterSnapshot>(() => getAssetRouterSnapshot());
  const [probingNet, setProbingNet] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSelectMirror = (id: string) => {
    audio.playSfx('click');
    const next = setPreferredMirror(id);
    setNetSnap(next);
    const chosen =
      id === 'auto'
        ? '自动测速选路'
        : (next.mirrors.find((m) => m.id === id)?.label ?? id);
    onToast?.(`已切换资源线路：${chosen}`);
  };

  const handleReprobeMirrors = () => {
    if (probingNet) return;
    audio.playSfx('click');
    setProbingNet(true);
    void initAssetRouter({ timeoutMs: 1200, force: true })
      .then((snap) => {
        setNetSnap(snap);
        const active = snap.mirrors.find((m) => m.id === snap.activeMirrorId);
        onToast?.(
          active
            ? `测速完成，当前最快：${active.label}${active.rttMs !== null ? ` (${active.rttMs}ms)` : ''}`
            : '线路测速完成！',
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

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (!text.trim()) {
        setImportStatus('文件为空，请重新选择存档文件。');
        return;
      }
      if (onImportSave) {
        onImportSave(text);
        setImportStatus(`已读取「${file.name}」！`);
      } else {
        setImportStatus('暂时无法读取这个文件，请回到登录页再试试。');
        onToast?.('暂时无法读取这个文件，请回到登录页再试试。');
      }
    };
    reader.readAsText(file);
  };

  const activeMirrorObj = netSnap.mirrors.find((m) => m.id === netSnap.activeMirrorId);

  return (
    <J92Modal
      title="游戏设置"
      icon="gearBronze"
      onClose={onClose}
      width={864}
      height={540}
      bodyStyle={{
        padding: '4px 10px',
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: 4,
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
            <Music size={13.5} color="#FFE470" />
            <span>音乐与音效</span>
          </>
        }
        bodyStyle={{ gap: 5, padding: '5px 10px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 800 }}>背景音乐源</span>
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

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 800 }}>
            <span>背景音乐音量</span>
            <span className="tabular" style={{ color: '#FFE85E' }}>
              {Math.round(bgmVol * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(bgmVol * 100)}
            disabled={muted}
            onChange={(e) => emitAudio({ bgmVol: Number(e.target.value) / 100 })}
            className="j92-range"
            style={{ accentColor: '#F59E0B' }}
          />
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 800 }}>
            <span>动作与界面音效</span>
            <span className="tabular" style={{ color: '#FFE85E' }}>
              {Math.round(sfxVol * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(sfxVol * 100)}
            disabled={muted}
            onChange={(e) => emitAudio({ sfxVol: Number(e.target.value) / 100 })}
            onMouseUp={() => audio.playSfx('click')}
            className="j92-range"
            style={{ accentColor: '#4ADE80' }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto' }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            {muted ? <VolumeX size={15} color="#FDA4AF" /> : <Volume2 size={15} color="#86EFAC" />}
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
            <Sparkles size={13.5} color="#FFE470" />
            <span>画面与体验</span>
          </>
        }
        bodyStyle={{ gap: 2, padding: '3px 10px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 800 }}>外框背景</span>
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
                    <Sun size={12} /> 晴空上午
                  </>
                ),
              },
              {
                value: 'theater',
                label: (
                  <>
                    <Moon size={12} /> 影院暗边
                  </>
                ),
              },
            ]}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12.5, fontWeight: 800 }}>全屏切换</span>
          <J92Button variant="copper" onClick={handleFullscreen} style={{ padding: '2px 9px', fontSize: 11.5 }}>
            {activeFs ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            <span>{activeFs ? '退出全屏' : '进入全屏'}</span>
          </J92Button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12, fontWeight: 800 }}>战斗震屏反馈</span>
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
          <span style={{ fontSize: 12, fontWeight: 800 }}>战斗 20 秒倒计时</span>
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
          <span style={{ fontSize: 12, fontWeight: 800 }}>新手引导提示</span>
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

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 12, fontWeight: 800, color: '#FFE4A3' }}>趣丸历 213年 样式</span>
          <J92Toggle
            ariaLabel="趣丸历 213年 样式"
            on={activeRetro}
            onClick={() => {
              audio.playSfx('click');
              if (onToggleRetroDateEgg) onToggleRetroDateEgg();
              else setLocalRetro((v) => !v);
            }}
          />
        </div>
      </J92Section>

      {/* Row 2: 历法 / 温泉 / 每日休息（跨双列紧凑排布） */}
      <div
        className="j92-section"
        style={{
          gridColumn: '1 / -1',
          padding: '4px 10px',
          display: 'grid',
          gridTemplateColumns: '1.05fr 1.25fr 0.95fr',
          gap: 12,
          alignItems: 'center',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span style={{ fontSize: 12, fontWeight: 900, color: '#FFE492', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Calendar size={13} color="#FFE470" /> 纪年显示
          </span>
          <J92ChoiceGroup
            ariaLabel="纪年显示"
            value={activeCalendarMode}
            onChange={(next) => {
              audio.playSfx('click');
              setLocalCalendarMode(next);
              onChangeCalendarMode?.(next);
            }}
            options={[
              { value: 'quwan', label: `趣丸历 ${activeRetro ? '213' : '214'}年` },
              { value: 'gregorian', label: '普通日期' },
            ]}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span style={{ fontSize: 12, fontWeight: 900, color: '#FFE492', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Flame size={13} color="#5EEAD4" /> 温泉泡汤速度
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

        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span style={{ fontSize: 12, fontWeight: 900, color: '#FFE492', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Sunrise size={13} color="#FDE047" /> 每日休息
            {simDayOffset > 0 && (
              <span className="tabular" style={{ fontSize: 11, color: '#99F6E4' }}>
                (+{simDayOffset}天)
              </span>
            )}
          </span>
          <J92Button
            variant="green"
            onClick={() => {
              audio.playSfx('heal');
              if (onRestToTomorrow) onRestToTomorrow();
              else onToast?.('新的一天已开启！');
            }}
            style={{ padding: '4px 10px', fontSize: 12 }}
            title="刷新召唤阵、温泉、星座免费星光与每日活跃度任务"
          >
            <Sunrise size={13} />
            <span>休息到明天</span>
          </J92Button>
        </div>
      </div>

      {/* Row 3: NEW 玩家可见「资源线路」多源无损切换器 */}
      <J92Section
        style={{ gridColumn: '1 / -1' }}
        title={
          <>
            <Wifi size={13.5} color="#7CE8FF" />
            <span>资源线路</span>
            <span className="tabular" style={{ fontSize: 11, fontWeight: 700, color: '#CFE8D2', marginLeft: 4 }}>
              当前：{activeMirrorObj ? activeMirrorObj.label : netSnap.activeMirrorId}
              {activeMirrorObj?.rttMs !== null && activeMirrorObj?.rttMs !== undefined
                ? ` (${activeMirrorObj.rttMs}ms)`
                : ''}
            </span>
          </>
        }
        right={
          <J92Button
            variant="copper"
            disabled={probingNet}
            onClick={handleReprobeMirrors}
            aria-label="重新测速"
            style={{ padding: '1.5px 8px', fontSize: 11 }}
          >
            <RefreshCw size={11} />
            <span>{probingNet ? '测速中…' : '重新测速'}</span>
          </J92Button>
        }
        bodyStyle={{ padding: '3px 10px', gap: 0 }}
      >
        <div className="j92-choices" role="radiogroup" aria-label="选择资源加载线路">
          <button
            type="button"
            role="radio"
            aria-checked={netSnap.preferredMirrorId === 'auto'}
            className={`j92-choice${netSnap.preferredMirrorId === 'auto' ? ' is-active' : ''}`}
            onClick={() => handleSelectMirror('auto')}
            title="进游戏自动测速并挑选当前最快线路"
          >
            自动优选
          </button>
          {netSnap.mirrors.map((m) => {
            const pinned = netSnap.preferredMirrorId === m.id;
            const dotCls = m.demoted || !m.ok ? 'bad' : (m.rttMs ?? 0) > 400 ? 'warn' : 'ok';
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={pinned}
                className={`j92-choice tabular${pinned ? ' is-active' : ''}`}
                onClick={() => handleSelectMirror(m.id)}
                title={m.ok ? `${m.label} · 延迟 ${m.rttMs ?? '-'}ms` : `${m.label} · 暂不可用`}
              >
                <span className={`j92-net-dot ${dotCls}`} aria-hidden="true" />
                <span>{m.label}</span>
                {m.ok && m.rttMs !== null && (
                  <span style={{ fontSize: 10, opacity: 0.85 }}>{m.rttMs}ms</span>
                )}
              </button>
            );
          })}
        </div>
      </J92Section>

      {/* Row 4 Left: 存档管理 */}
      <J92Section title="存档管理" bodyStyle={{ gap: 4, padding: '4px 10px' }}>
        <div style={{ fontSize: 11.5, color: '#DFC59D', lineHeight: 1.3 }}>
          导出冒险存档到本地妥善保管，或随时导入已有存档继续旅程。
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
          <J92Button
            variant="blue"
            onClick={() => {
              audio.playSfx('click');
              onExportSave();
            }}
            style={{ padding: '4.5px 10px', fontSize: 12 }}
          >
            <Download size={13.5} />
            <span>导出存档</span>
          </J92Button>
          <J92Button
            variant="copper"
            onClick={() => {
              audio.playSfx('click');
              fileInputRef.current?.click();
            }}
            style={{ padding: '4.5px 10px', fontSize: 12 }}
          >
            <Upload size={13.5} />
            <span>导入存档</span>
          </J92Button>
        </div>

        {importStatus && (
          <div style={{ fontSize: 11.5, fontWeight: 800, color: '#86EFAC' }}>{importStatus}</div>
        )}

        <div style={{ marginTop: 'auto' }}>
          {!confirmLogout ? (
            <J92Button
              variant="danger"
              onClick={() => {
                audio.playSfx('click');
                setConfirmLogout(true);
              }}
              style={{ width: '100%', padding: '4.5px 10px', fontSize: 12 }}
            >
              <LogOut size={13.5} />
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

      {/* Row 4 Right: 快捷键一览（全展示零裁切！） */}
      <J92Section
        title={
          <>
            <Keyboard size={13.5} color="#FFE470" />
            <span>快捷键一览</span>
          </>
        }
        bodyStyle={{ padding: '4px 9px', gap: 3 }}
      >
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3 }}>
          {SHORTCUTS.map((sc) => (
            <div
              key={sc.keys}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                padding: '1.5px 6px',
                borderRadius: 4,
                background: '#170703',
                border: '1px solid #6E3A18',
                gridColumn: sc.keys.length > 12 ? 'span 2' : undefined,
              }}
            >
              <kbd
                style={{
                  padding: '0.5px 5px',
                  borderRadius: 3,
                  background: 'linear-gradient(180deg, #FFF0A0, #E0921B)',
                  border: '1.2px solid #140602',
                  color: '#2B0F02',
                  fontSize: 10,
                  fontWeight: 900,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {sc.keys}
              </kbd>
              <span style={{ fontSize: 11, fontWeight: 800, color: '#FFF2D6', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {sc.desc}
              </span>
            </div>
          ))}
        </div>
      </J92Section>
    </J92Modal>
  );
};
