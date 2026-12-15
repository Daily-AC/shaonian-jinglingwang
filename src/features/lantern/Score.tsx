import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eraser,
  Lightbulb,
  MailOpen,
  Music2,
  Play,
  Repeat2,
  RotateCcw,
  Square,
  Undo2,
} from 'lucide-react';
import { LAMP_NAMES, type Lamp } from '../../../shared/lanternGame.ts';
import { useV2EscapeHatch } from '../../v2/runtime/interactionGuards.ts';
import { LanternRow, useLampKeys } from './FestivalArt.tsx';
import { decodeScore, encodeScore, MAX_BEATS, MIN_BEATS } from './scoreCode.ts';
import './score.css';

type Mode = 'write' | 'share' | 'receive' | 'answer' | 'won';
type Playback = 'preview' | 'listen' | 'hint' | 'miss';
type Sheet = { notes: Lamp[]; cleared?: Lamp[]; replyTo?: string };
type Flash = { lamp: Lamp; index: number; dim?: true };

interface Props {
  onBack: () => void;
  sound: (lamp: Lamp) => void;
  mood: (n: 0 | 1 | 2 | 3) => void;
}

function Share({ code, edit }: { code: string; edit: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<'ready' | 'done' | 'manual'>('ready');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied('done');
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopied('manual');
    }
  };
  return (
    <div className="lf-panel lf-scorecard-paper">
      <h2>你的风铃谱</h2>
      <input
        ref={field}
        className="lf-scorecard-code"
        aria-label="我的谱号"
        readOnly
        value={code}
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.currentTarget.select()}
      />
      <p role="status">
        {copied === 'manual' ? '长按或选中谱号，手动复制。' : '朋友在「风铃谱」点「接谱」就能听。'}
      </p>
      <div className="lf-actions">
        <button type="button" className="lf-action lf-secondary" onClick={edit}>
          继续写
        </button>
        <button type="button" className="lf-action" onClick={copy}>
          {copied === 'done' ? (
            <>
              <Check />
              已复制
            </>
          ) : (
            <>
              <Copy />
              复制谱号
            </>
          )}
        </button>
      </div>
    </div>
  );
}

export function Score({ onBack, sound, mood }: Props) {
  const [mode, setMode] = useState<Mode>('write');
  const [sheet, setSheet] = useState<Sheet>({ notes: [] });
  const [other, setOther] = useState<Sheet | null>(null);
  const [editAt, setEditAt] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Lamp[]>([]);
  const [matched, setMatched] = useState(0);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const release = useRef<number | undefined>(undefined);
  const effects = useRef({ sound, mood });
  effects.current = { sound, mood };

  const writing = mode === 'write';
  const won = mode === 'won';
  const notes = writing ? sheet.notes : target;
  const full = notes.length === MAX_BEATS;
  const isHint = playback === 'hint' || playback === 'miss';
  const canTap = !hidden && !playback && (mode === 'answer' || (writing && (!full || editAt !== null)));
  const code = sheet.notes.length >= MIN_BEATS ? encodeScore(sheet.notes) : null;
  const unchanged = code === sheet.replyTo;

  useEffect(() => {
    const changed = () => {
      setHidden(document.hidden);
      setFlash(null);
    };
    document.addEventListener('visibilitychange', changed);
    return () => {
      document.removeEventListener('visibilitychange', changed);
      clearTimeout(release.current);
    };
  }, []);

  // Chain the pulses, including a dark gap between identical notes. A hidden
  // tab cancels this chain and replays from the beginning when visible again.
  useEffect(() => {
    if (hidden || !playback) return;
    clearTimeout(release.current);
    let timer: number;
    const beat = (index: number) => {
      const lamp = notes[index];
      effects.current.sound(lamp);
      effects.current.mood(1);
      setFlash({ lamp, index });
      timer = window.setTimeout(
        () => {
          setFlash({ lamp, index, dim: true });
          timer = window.setTimeout(() => {
            if (isHint || index === notes.length - 1) {
              setFlash(null);
              setPlayback(null);
              effects.current.mood(won ? 3 : 0);
            } else beat(index + 1);
          }, 165);
        },
        isHint ? 660 : playback === 'preview' ? 310 : 440,
      );
    };
    timer = window.setTimeout(() => beat(isHint ? matched : 0), playback === 'miss' ? 690 : 250);
    return () => clearTimeout(timer);
  }, [playback, hidden, notes, matched, isHint, won]);

  const play = (kind: Playback) => {
    clearTimeout(release.current);
    setFlash(null);
    setPlayback(kind);
  };
  const stop = () => {
    clearTimeout(release.current);
    setPlayback(null);
    setFlash(null);
    mood(won ? 3 : 0);
  };
  const returnToSheet = () => {
    stop();
    mood(0);
    setEditAt(null);
    setMode('write');
  };
  useV2EscapeHatch(
    'windchime-score',
    true,
    () => {
      if (playback) stop();
      else if (!writing || editAt !== null) returnToSheet();
      else onBack();
    },
    91,
  );

  const pick = (lamp: Lamp) => {
    if (!canTap) return;
    clearTimeout(release.current);
    sound(lamp);
    if (writing) {
      const next = [...notes];
      next[editAt ?? notes.length] = lamp;
      setSheet({ ...sheet, notes: next, cleared: undefined });
      setEditAt(null);
      setFlash({ lamp, index: editAt ?? notes.length });
      mood(1);
    } else if (lamp !== target[matched]) {
      mood(2);
      play('miss');
      return;
    } else {
      setFlash({ lamp, index: matched });
      setMatched(matched + 1);
      if (matched + 1 === target.length) {
        setMode('won');
        mood(3);
      }
    }
    release.current = window.setTimeout(() => {
      setFlash(null);
      if (writing) effects.current.mood(0);
    }, 240);
  };
  useLampKeys(pick, canTap);

  const challenge = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const decoded = decodeScore(input);
    if (!decoded) {
      setError(
        /^\d{6}$/.test(input.trim().normalize('NFKC'))
          ? '这是双人守灯房号。谱号以 FL- 开头。'
          : '没认出这串谱号，和朋友核对一下吧。',
      );
      return;
    }
    setTarget(decoded);
    setMatched(0);
    setError('');
    setMode('answer');
    play('listen');
  };
  const remix = () => {
    if (!sheet.replyTo) setOther(sheet);
    setSheet({ notes: target, replyTo: encodeScore(target) });
    stop();
    mood(0);
    setEditAt(full ? notes.length - 1 : null);
    setMode('write');
  };
  const edit = (next: Lamp[], cleared?: Lamp[]) => {
    stop();
    setEditAt(null);
    setSheet({ ...sheet, notes: next, cleared });
  };

  if (mode === 'receive') {
    return (
      <form className="lf-panel lf-scorecard-paper" onSubmit={challenge}>
        <h2>接朋友的谱</h2>
        <p>输入谱号，听一遍，再照着灯光敲。</p>
        <input
          className="lf-scorecard-code"
          value={input}
          aria-label="朋友的谱号"
          maxLength={32}
          autoFocus
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder="FL- 开头的谱号"
          onChange={(event) => {
            setInput(event.currentTarget.value);
            setError('');
          }}
        />
        {error && (
          <p className="lf-scorecard-error" role="alert">
            {error}
          </p>
        )}
        <div className="lf-actions">
          <button type="button" className="lf-action lf-secondary" onClick={returnToSheet}>
            继续写谱
          </button>
          <button className="lf-action" disabled={!input.trim()}>
            <Play />
            听一遍
          </button>
        </div>
      </form>
    );
  }
  if (mode === 'share' && code) return <Share code={code} edit={returnToSheet} />;

  const title = writing
    ? sheet.replyTo
      ? '风铃回信'
      : '风铃谱'
    : won
      ? '全接上啦！'
      : playback
        ? isHint
          ? '再看这一拍'
          : '听朋友的风铃'
        : '轮到你敲了';
  const subtitle = writing
    ? '敲 3 到 12 拍，出题考考朋友'
    : won
      ? full
        ? '换掉一拍，看看朋友能不能接上。'
        : '添一声，传回给朋友猜。'
      : playback
        ? '留意亮灯的顺序'
        : '按刚才的顺序敲灯，不用赶时间';
  const line =
    playback && flash
      ? `第 ${flash.index + 1} 拍　${LAMP_NAMES[flash.lamp]}`
      : playback === 'miss'
        ? `第 ${matched + 1} 拍再试试，答对的都还在。`
        : playback
          ? isHint
            ? `看第 ${matched + 1} 拍`
            : `共 ${notes.length} 声风铃`
          : won
            ? `你接住了全部 ${target.length} 声风铃`
            : !writing
              ? `已接住 ${matched} / ${target.length} 声`
              : editAt !== null
                ? `再点一盏灯，换掉第 ${editAt + 1} 拍`
                : notes.length < MIN_BEATS
                  ? `再敲 ${MIN_BEATS - notes.length} 声就能生成谱号`
                  : unchanged
                    ? full
                      ? '换一拍，就能回传新谱号'
                      : '添一声或改一拍，就能回传新谱号'
                    : full
                      ? '已经写满，点一个音就能改'
                      : `已写 ${notes.length} 声，点一个音就能改`;

  return (
    <>
      <div className="lf-instruction lf-scorecard-heading">
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </div>
      <LanternRow onPick={pick} disabled={!canTap} lit={flash?.dim ? null : flash?.lamp} />
      <div className="lf-scorecard-sheet">
        <div
          className="lf-scorecard-track"
          data-won={won && !playback}
          role="group"
          aria-label={writing ? '我的旋律' : '朋友的旋律'}
        >
          {Array.from({ length: writing ? MAX_BEATS : target.length }, (_, i) => {
            const current = flash?.index === i && !flash.dim;
            const note = writing || i < matched || current ? notes[i] : undefined;
            const next = !playback && i === (writing ? (editAt ?? notes.length) : matched);
            const content = note === undefined ? '·' : LAMP_NAMES[note][0];
            const props = { 'data-tone': note, 'data-current': current, 'data-next': next };
            return writing && note !== undefined ? (
              <button
                key={i}
                type="button"
                {...props}
                className="lf-scorecard-note"
                disabled={Boolean(playback)}
                aria-label={`修改第 ${i + 1} 拍，${LAMP_NAMES[note]}`}
                aria-pressed={editAt === i}
                onClick={() => setEditAt(editAt === i ? null : i)}
              >
                {content}
              </button>
            ) : (
              <span
                key={i}
                className="lf-scorecard-note"
                {...props}
                style={won && !playback ? { animationDelay: `${i * 52}ms` } : undefined}
              >
                {content}
              </span>
            );
          })}
        </div>
        <p role="status">{line}</p>
      </div>
      <div className="lf-scorecard-actions">
        {writing ? (
          <>
            <button
              type="button"
              className="lf-action lf-secondary"
              disabled={Boolean(playback)}
              onClick={() => {
                stop();
                setMode('receive');
              }}
            >
              <MailOpen />
              接谱
            </button>
            {other && (
              <button
                type="button"
                className="lf-tool"
                disabled={Boolean(playback)}
                onClick={() => {
                  stop();
                  setSheet(other);
                  setOther(sheet);
                  setEditAt(null);
                }}
              >
                {sheet.replyTo ? '我的谱' : '回礼谱'}
              </button>
            )}
            <button
              type="button"
              className="lf-tool"
              disabled={!notes.length || Boolean(playback)}
              onClick={() => edit(notes.slice(0, -1))}
            >
              <Undo2 />
              退一拍
            </button>
            <button
              type="button"
              className="lf-tool"
              disabled={Boolean(playback) || (!notes.length && !sheet.cleared)}
              onClick={() => (notes.length ? edit([], notes) : edit(sheet.cleared ?? []))}
            >
              {sheet.cleared ? (
                <>
                  <RotateCcw />
                  恢复
                </>
              ) : (
                <>
                  <Eraser />
                  清空
                </>
              )}
            </button>
            <button
              type="button"
              className="lf-tool"
              disabled={!notes.length}
              onClick={() => (playback ? stop() : play('preview'))}
            >
              {playback ? (
                <>
                  <Square />
                  停止
                </>
              ) : (
                <>
                  <Play />
                  试听
                </>
              )}
            </button>
            <button
              type="button"
              className="lf-action"
              disabled={!code || unchanged || Boolean(playback)}
              onClick={() => {
                stop();
                setMode('share');
              }}
            >
              <Music2 />
              生成谱号
            </button>
          </>
        ) : (
          <>
            <button type="button" className="lf-link" onClick={returnToSheet}>
              回去写谱
            </button>
            <button type="button" className="lf-tool" onClick={() => (playback ? stop() : play('listen'))}>
              {playback ? (
                <>
                  <Square />
                  停止
                </>
              ) : (
                <>
                  <RotateCcw />
                  重听全曲
                </>
              )}
            </button>
            {won ? (
              <button type="button" className="lf-action" onClick={remix} disabled={Boolean(playback)}>
                <Repeat2 />
                改写回传
              </button>
            ) : (
              <button
                type="button"
                className="lf-tool"
                disabled={Boolean(playback)}
                onClick={() => play('hint')}
              >
                <Lightbulb />
                提示下一拍
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
