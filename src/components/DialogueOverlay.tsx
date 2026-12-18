import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DialogueChoice, DialogueLine } from '../data/types.ts';
import { audio } from '../engine/audio.ts';
import { resolveHeroCostumeSprite } from './FlashChrome.tsx';
import { DialogueTheaterV2View } from '../v2/overworld/DialogueTheaterV2.tsx';
import { getV2QualityState, subscribeV2Quality } from '../v2/runtime/qualityManager.ts';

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
  followSpeciesId?: string;
  followShiny?: boolean;
  portraitOverridePath?: string;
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
      nodes.push(<strong key={i}>{slice}</strong>);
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
  followSpeciesId,
  followShiny,
  portraitOverridePath,
  onComplete,
  onChoice,
}) => {
  const [queue, setQueue] = useState<DialogueLine[]>(lines);
  const [index, setIndex] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(() => getV2QualityState().reducedMotionActive);
  const completed = useRef(false);
  const picked = useRef(-1);
  const complete = useCallback(() => {
    if (completed.current) return;
    completed.current = true;
    onComplete();
  }, [onComplete]);

  useEffect(() => subscribeV2Quality((state) => setReducedMotion(state.reducedMotionActive)), []);

  useEffect(() => {
    setQueue(lines);
    setIndex(0);
    setCharCount(0);
    completed.current = false;
    picked.current = -1;
  }, [lines]);

  const currentLine = queue[index];

  const { segments, plainLength } = useMemo(
    () => parseRichSegments(currentLine?.text ?? ''),
    [currentLine?.text],
  );

  const isTyping = !reducedMotion && charCount < plainLength;
  const choices = currentLine?.choices ?? [];
  const hasChoices = choices.length > 0;
  const showChoices = hasChoices && !isTyping;

  useEffect(() => {
    if (queue.length === 0) complete();
  }, [queue.length, complete]);

  useEffect(() => {
    if (!currentLine || !isTyping) return;
    const timer = window.setTimeout(() => {
      setCharCount((c) => Math.min(plainLength, c + 1));
    }, CHAR_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [currentLine, charCount, isTyping, plainLength]);

  const advance = useCallback(() => {
    if (completed.current) return;
    if (!currentLine) {
      complete();
      return;
    }
    if (isTyping) {
      setCharCount(plainLength);
      return;
    }
    if (hasChoices) return;

    audio.playSfx('dialogue');
    if (index + 1 < queue.length) {
      setIndex(index + 1);
      setCharCount(0);
    } else {
      complete();
    }
  }, [currentLine, isTyping, plainLength, hasChoices, index, queue.length, complete]);

  const pickChoice = useCallback(
    (choice: DialogueChoice, choiceIdx: number) => {
      if (completed.current || picked.current === index) return;
      picked.current = index;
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
        complete();
      }
    },
    [index, onChoice, complete, queue],
  );

  const skipDialogue = useCallback(
    () => {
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
      complete();
    },
    [index, complete, queue],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || typeof e.key !== 'string') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat && !hasChoices) skipDialogue();
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        if (e.target instanceof HTMLButtonElement && e.target.closest('[data-testid="v2-dlg-theater"]')) {
          if (e.repeat) e.preventDefault();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) advance();
        return;
      }
      if (showChoices && e.key >= '1' && e.key <= '4') {
        const idx = Number(e.key) - 1;
        if (choices[idx]) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) pickChoice(choices[idx], idx);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [advance, choices, hasChoices, pickChoice, showChoices, skipDialogue]);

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

  const gender = playerGender === 'F' ? 'girl' : 'boy';
  const npc = (line: DialogueLine) =>
    line.npcKey && line.npcKey !== 'player' && line.npcKey !== 'narrator';
  const partner = queue.slice(0, index).reverse().find(npc) ?? queue.find(npc);
  const partnerKey = partner?.npcKey;
  return (
    <DialogueTheaterV2View
      line={{
        ...currentLine,
        speaker: speakerName,
        speakerTitle,
        npcKey: isHero ? 'player' : isNarrator ? 'narrator' : resolvedKey,
      }}
      npcKey={partnerKey === 'player' || partnerKey === 'narrator' ? undefined : partnerKey}
      text={renderSlicedSegments(segments, reducedMotion ? plainLength : charCount)}
      playerGender={gender}
      heroPortrait={heroCostumeId && heroCostumeId !== 'starter_cap'
        ? resolveHeroCostumeSprite(gender, heroCostumeId) : undefined}
      portraitOverridePath={portraitOverridePath}
      followSpeciesId={followSpeciesId}
      followShiny={followShiny}
      reducedMotion={reducedMotion}
      isTyping={isTyping}
      actions={showChoices ? choices.map((choice, idx) => ({
        id: `${index}-${choice.value ?? idx}-${idx}`,
        label: choice.label,
        sublabel: choice.sublabel,
        primary: idx === 0,
        onSelect: () => pickChoice(choice, idx),
      })) : []}
      onAdvance={advance}
      onSkip={queue.length > 1 && !hasChoices ? skipDialogue : undefined}
    />
  );
};
