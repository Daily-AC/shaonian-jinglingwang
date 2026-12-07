import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { DialogueChoice, DialogueLine } from '../data/types.ts';
import { audio } from '../engine/audio.ts';
import { resolveHeroCostumeSprite } from './FlashChrome.tsx';
import { assetUrl } from '../utils/assetUrl.ts';
import { SpriteBallIcon } from './Icons.tsx';

export type DialogueSpeakerOverride =
  | string
  | {
      speaker?: string;
      speakerTitle?: string;
      npcKey?: DialogueLine['npcKey'] | 'hero' | 'system';
    };

export interface DialogueOverlayProps {
  lines: DialogueLine[];
  speakerOverride?: DialogueSpeakerOverride;
  playerGender?: 'M' | 'F';
  /** 主角当前穿着服装 ID，用于对话立绘实时换装 */
  heroCostumeId?: string | null;
  playerName?: string;
  onComplete: () => void;
  onChoice?: (choice: DialogueChoice, index: number) => void;
}

interface TextSegment {
  text: string;
  bold: boolean;
}

const CHAR_INTERVAL_MS = 16;

/** 解析 **粗体** 并剥离孤立反引号，确保界面绝不出现原始 Markdown 符号 */
function parseRichSegments(raw: string): { segments: TextSegment[]; plainLength: number } {
  const cleaned = raw.replace(/`/g, '');
  const segments: TextSegment[] = [];
  const regex = /\*\*([^*]+)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(cleaned);

  while (match !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: cleaned.slice(lastIndex, match.index), bold: false });
    }
    segments.push({ text: match[1], bold: true });
    lastIndex = match.index + match[0].length;
    match = regex.exec(cleaned);
  }
  if (lastIndex < cleaned.length) {
    segments.push({ text: cleaned.slice(lastIndex).replace(/\*\*/g, ''), bold: false });
  }

  let plainLength = 0;
  for (const seg of segments) plainLength += seg.text.length;
  return { segments, plainLength };
}

function renderSlicedSegments(segments: TextSegment[], visibleChars: number): React.ReactNode {
  let remaining = visibleChars;
  const nodes: React.ReactNode[] = [];
  for (let i = 0; i < segments.length && remaining > 0; i += 1) {
    const seg = segments[i];
    const slice = seg.text.slice(0, remaining);
    remaining -= slice.length;
    if (seg.bold) {
      nodes.push(
        <strong key={i} style={{ color: '#8C2505', fontWeight: 900 }}>
          {slice}
        </strong>,
      );
    } else {
      nodes.push(<React.Fragment key={i}>{slice}</React.Fragment>);
    }
  }
  return nodes;
}

export const DialogueOverlay: React.FC<DialogueOverlayProps> = ({
  lines,
  speakerOverride,
  playerGender = 'M',
  heroCostumeId,
  playerName,
  onComplete,
  onChoice,
}) => {
  const [queue, setQueue] = useState<DialogueLine[]>(lines);
  const [index, setIndex] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [portraitFailed, setPortraitFailed] = useState(false);

  useEffect(() => {
    setQueue(lines);
    setIndex(0);
    setCharCount(0);
    setPortraitFailed(false);
  }, [lines]);

  const currentLine = queue[index];

  const { segments, plainLength } = useMemo(
    () => parseRichSegments(currentLine?.text ?? ''),
    [currentLine?.text],
  );

  const isTyping = charCount < plainLength;
  const choices = currentLine?.choices ?? [];
  const hasChoices = choices.length > 0;
  const showChoices = hasChoices && !isTyping;

  useEffect(() => {
    if (queue.length === 0) onComplete();
  }, [queue.length, onComplete]);

  useEffect(() => {
    if (!currentLine || charCount >= plainLength) return;
    const timer = window.setTimeout(() => {
      setCharCount((c) => Math.min(plainLength, c + 1));
    }, CHAR_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [currentLine, charCount, plainLength]);

  useEffect(() => {
    setPortraitFailed(false);
  }, [index, currentLine?.npcKey, heroCostumeId, playerGender]);

  const advance = useCallback(() => {
    if (!currentLine) {
      onComplete();
      return;
    }
    if (isTyping) {
      setCharCount(plainLength);
      return;
    }
    if (hasChoices) return;

    audio.playSfx('dialogue');
    if (index + 1 < queue.length) {
      setIndex((i) => i + 1);
      setCharCount(0);
    } else {
      onComplete();
    }
  }, [currentLine, isTyping, plainLength, hasChoices, index, queue.length, onComplete]);

  const pickChoice = useCallback(
    (choice: DialogueChoice, choiceIdx: number) => {
      audio.playSfx('click');
      onChoice?.(choice, choiceIdx);
      if (choice.replyLines && choice.replyLines.length > 0) {
        const nextQueue = [
          ...queue.slice(0, index + 1),
          ...choice.replyLines,
          ...queue.slice(index + 1),
        ];
        setQueue(nextQueue);
        setIndex(index + 1);
        setCharCount(0);
      } else if (index + 1 < queue.length) {
        setIndex(index + 1);
        setCharCount(0);
      } else {
        onComplete();
      }
    },
    [index, onChoice, onComplete, queue],
  );

  const skipDialogue = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      audio.playSfx('click');
      const nextChoiceIdx = queue.findIndex(
        (ln, i) => i >= index && ln.choices && ln.choices.length > 0,
      );
      if (nextChoiceIdx !== -1) {
        const parsed = parseRichSegments(queue[nextChoiceIdx].text);
        setIndex(nextChoiceIdx);
        setCharCount(parsed.plainLength);
        return;
      }
      onComplete();
    },
    [index, onComplete, queue],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        advance();
        return;
      }
      if (showChoices && e.key >= '1' && e.key <= '4') {
        const idx = Number(e.key) - 1;
        if (choices[idx]) {
          e.preventDefault();
          e.stopPropagation();
          pickChoice(choices[idx], idx);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [advance, choices, pickChoice, showChoices]);

  if (!currentLine) return null;

  const overrideObj =
    typeof speakerOverride === 'string' ? { speaker: speakerOverride } : speakerOverride;
  const resolvedKey = overrideObj?.npcKey ?? currentLine.npcKey ?? 'narrator';
  const isHero = resolvedKey === 'player' || resolvedKey === 'hero';
  const isNarrator = resolvedKey === 'narrator' || resolvedKey === 'system';

  const speakerName =
    overrideObj?.speaker ??
    (isHero && playerName ? playerName : currentLine.speaker) ??
    '旁白';
  const speakerTitle = overrideObj?.speakerTitle ?? currentLine.speakerTitle;

  const portraitSrc = isHero
    ? assetUrl(resolveHeroCostumeSprite(playerGender === 'F' ? 'girl' : 'boy', heroCostumeId))
    : !isNarrator
      ? assetUrl(`./assets/npcs/${resolvedKey}.png`)
      : null;

  const hasPortrait = Boolean(portraitSrc && !portraitFailed);
  const canSkip = queue.length > 1 && !hasChoices;

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={`${speakerName}的对话`}
      onClick={advance}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 'var(--z-dialogue, 42)',
        background: 'linear-gradient(180deg, transparent 52%, rgba(16, 6, 2, 0.48) 100%)',
        cursor: hasChoices && !isTyping ? 'default' : 'pointer',
      }}
    >
      <div
        className="parchment-box"
        onClick={(e) => {
          e.stopPropagation();
          advance();
        }}
        style={{
          position: 'absolute',
          left: 28,
          right: 28,
          bottom: 16,
          minHeight: 138,
          padding: hasPortrait ? '18px 22px 16px 168px' : '18px 24px 16px 24px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          overflow: 'visible',
          animation: 'fadeIn 140ms ease-out',
        }}
      >
        {/* 破框而出的角色全身/半身立绘 */}
        {hasPortrait && portraitSrc ? (
          <img
            src={portraitSrc}
            alt={speakerName}
            draggable={false}
            onError={() => setPortraitFailed(true)}
            style={{
              position: 'absolute',
              left: 6,
              bottom: 0,
              height: 176,
              width: 156,
              objectFit: 'contain',
              objectPosition: 'center bottom',
              pointerEvents: 'none',
              filter: 'drop-shadow(0 4px 5px rgba(27, 9, 4, 0.56))',
              transform: isHero && playerGender === 'M' && heroCostumeId && heroCostumeId !== 'starter_cap'
                ? 'scaleX(-1)'
                : undefined,
            }}
          />
        ) : (
          !isNarrator && (
            <div
              style={{
                position: 'absolute',
                left: 16,
                top: -28,
                width: 60,
                height: 60,
                borderRadius: '50%',
                background: '#2C1108',
                border: '3px solid #1B0904',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 3px 0 #1B0904',
              }}
            >
              <SpriteBallIcon size={42} />
            </div>
          )
        )}

        {/* 左上斜切橙金说话人铭牌缎带 */}
        <div
          style={{
            position: 'absolute',
            top: -19,
            left: hasPortrait ? 158 : 22,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              padding: '4px 20px',
              background: isNarrator
                ? 'linear-gradient(180deg, #6B3D1F 0%, #3A1B0B 100%)'
                : 'linear-gradient(180deg, #FFE26A 0%, #F48C14 54%, #C64407 100%)',
              border: '2.5px solid #1B0904',
              borderRadius: 6,
              transform: 'skewX(-12deg)',
              boxShadow:
                'inset 0 2px 0 rgba(255, 253, 224, 0.72), 0 3px 0 #1B0904',
            }}
          >
            <span
              className="stroke-text"
              style={{
                display: 'inline-block',
                transform: 'skewX(12deg)',
                fontSize: 15,
                fontWeight: 900,
                color: '#FFFDF5',
                letterSpacing: '0.03em',
                whiteSpace: 'nowrap',
              }}
            >
              {speakerName}
            </span>
          </div>

          {speakerTitle && (
            <span
              style={{
                padding: '2px 9px',
                fontSize: 12,
                fontWeight: 900,
                color: '#FFE89E',
                background: '#2D1007',
                border: '2px solid #1B0904',
                borderRadius: 5,
                boxShadow: '0 2px 0 #1B0904',
                whiteSpace: 'nowrap',
              }}
            >
              {speakerTitle}
            </span>
          )}
        </div>

        {/* 右上页码与跳过按钮 */}
        <div
          style={{
            position: 'absolute',
            top: -15,
            right: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          {queue.length > 1 && (
            <span
              className="tabular"
              style={{
                padding: '2px 9px',
                fontSize: 12,
                fontWeight: 900,
                color: '#FFE4A3',
                background: '#2A0F07',
                border: '2px solid #1B0904',
                borderRadius: 999,
                boxShadow: '0 2px 0 #1B0904',
              }}
            >
              {index + 1} / {queue.length}
            </span>
          )}
          {canSkip && (
            <button
              type="button"
              onClick={skipDialogue}
              className="flash-btn-secondary"
              style={{ padding: '2px 10px', fontSize: 12, borderRadius: 999 }}
            >
              跳过 &gt;&gt;
            </button>
          )}
        </div>

        {/* 对话正文（15px 暖深可可色，打字机逐字出现） */}
        <div
          style={{
            fontSize: 15,
            fontWeight: 700,
            lineHeight: 1.65,
            color: '#2B1203',
            minHeight: 54,
            wordBreak: 'break-word',
          }}
        >
          {renderSlicedSegments(segments, charCount)}
          {isTyping && (
            <span
              aria-hidden="true"
              style={{
                display: 'inline-block',
                width: 8,
                height: 15,
                marginLeft: 3,
                verticalAlign: 'middle',
                background: '#B44B0A',
                borderRadius: 2,
              }}
            />
          )}
        </div>

        {/* 分支选项按钮 */}
        {showChoices ? (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              marginTop: 10,
              display: 'grid',
              gridTemplateColumns:
                choices.length > 3
                  ? 'repeat(2, minmax(0, 1fr))'
                  : choices.length === 1
                    ? 'minmax(0, 260px)'
                    : `repeat(${choices.length}, minmax(0, 1fr))`,
              gap: 8,
            }}
          >
            {choices.map((ch, ci) => (
              <button
                key={`${ch.label}_${ci}`}
                type="button"
                className={ci === 0 ? 'flash-btn-primary' : 'flash-btn-secondary'}
                onClick={() => pickChoice(ch, ci)}
                style={{
                  padding: '8px 12px',
                  fontSize: 13,
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  textAlign: 'left',
                  gap: 2,
                  lineHeight: 1.3,
                }}
              >
                <span style={{ fontWeight: 900 }}>
                  {ci + 1}. {ch.label}
                </span>
                {ch.sublabel && (
                  <span style={{ fontSize: 12, opacity: 0.9, fontWeight: 700 }}>
                    {ch.sublabel}
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <div
            style={{
              marginTop: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 6,
              fontSize: 12,
              fontWeight: 800,
              color: '#6B360C',
              pointerEvents: 'none',
            }}
          >
            <span>{isTyping ? '点击 / 空格显示全文' : '点击 / 空格继续'}</span>
            <svg
              width={16}
              height={13}
              viewBox="0 0 16 13"
              aria-hidden="true"
              style={{
                animation: isTyping ? undefined : 'gentleFloat 0.85s ease-in-out infinite',
              }}
            >
              <polygon
                points="8,12 1,2 15,2"
                fill="#F59E0B"
                stroke="#2B1203"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        )}
      </div>
    </div>
  );
};
