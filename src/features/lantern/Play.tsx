import React, { useEffect, useRef, useState } from 'react';
import { Lightbulb, RotateCcw, Wind } from 'lucide-react';
import {
  CHIMES_PER_SONG,
  STREETS,
  phrase,
  replyTo,
  type FestivalPlay,
  type Street,
} from '../../../shared/festival.ts';
import {
  LAMP_NAMES,
  lanternWatch,
  WATCH_LIMIT,
  type Lamp,
  type LanternMove,
} from '../../../shared/lanternGame.ts';
import { audio } from '../../engine/audio.ts';
import { LanternRow, useLampKeys } from './FestivalArt.tsx';

type Sound = (lamp: Lamp) => void;
export type Mood = 0 | 1 | 2 | 3;
interface PlayProps {
  variation: number;
  petUid: string;
  onEnd: (result: FestivalPlay) => void;
  sound: Sound;
  mood: (n: Mood) => void;
}

export const TUNE_RULES = ['照着顺序敲', '从最后一盏往回敲', '星月互换，叶灯不变'];
const TUNE_HINTS = [
  '留意发光的灯，还有它的声音。',
  '桥下有倒影，最后亮的灯要第一个敲。',
  '看见星灯敲月灯，看见月灯敲星灯。叶灯照常敲。',
];

export function Echo({ street, variation, petUid, onEnd, sound, mood }: PlayProps & { street: Street }) {
  const [round, setRound] = useState(0);
  const [step, setStep] = useState<'show' | 'respond' | 'miss' | 'next'>('show');
  const [lit, setLit] = useState<Lamp | null>(null);
  const [cursor, setCursor] = useState(0);
  const [guide, setGuide] = useState(false);
  const [repeat, setRepeat] = useState(0);
  const [misses, setMisses] = useState(0);
  const [hidden, setHidden] = useState(document.hidden);
  const [heard, setHeard] = useState(0);
  const log = useRef<Lamp[][]>([[], [], []]);
  const notes = phrase(street, round, variation);
  const answer = replyTo(street, notes);
  const count = notes.length;
  const clearLight = useRef<number | null>(null);
  const busy = useRef(true);
  const next = useRef(onEnd);
  next.current = onEnd;
  useEffect(() => {
    const cb = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', cb);
    return () => {
      document.removeEventListener('visibilitychange', cb);
      if (clearLight.current !== null) window.clearTimeout(clearLight.current);
    };
  }, []);
  useEffect(() => {
    if (hidden) return;
    const timers: number[] = [];
    const after = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    if (step === 'show') {
      busy.current = true;
      setLit(null);
      setHeard(0);
      mood(0);
      const beats = phrase(street, round, variation);
      const pace = misses ? 920 : 700;
      beats.forEach((lamp, i) => {
        after(600 + i * pace, () => {
          setHeard(i + 1);
          setLit(lamp);
          sound(lamp);
        });
        after(600 + i * pace + pace * 0.69, () => setLit(null));
      });
      after(600 + beats.length * pace, () => {
        setStep('respond');
        busy.current = false;
      });
    }
    if (step === 'miss') {
      mood(1);
      after(180, () => {
        mood(2);
        audio.playSfx('errorBuzz');
      });
      after(1380, () => {
        setStep('show');
        setCursor(0);
      });
    }
    if (step === 'next') {
      mood(3);
      after(870, () => {
        if (round + 1 === CHIMES_PER_SONG) {
          next.current({ kind: 'song', street, petUid, variation, rounds: log.current });
          return;
        }
        setCursor(0);
        setMisses(0);
        setRound((n) => n + 1);
        setStep('show');
      });
    }
    return () => timers.forEach((id) => clearTimeout(id));
  }, [hidden, step, round, street, variation, misses, repeat, petUid, mood, sound]);
  const pick = (i: Lamp) => {
    if (step !== 'respond' || busy.current || hidden) return;
    if (clearLight.current !== null) window.clearTimeout(clearLight.current);
    sound(i);
    setLit(i);
    clearLight.current = window.setTimeout(() => setLit(null), 230);
    const history = log.current[round];
    history.push(i);
    if (i !== answer[cursor]) {
      // Only the first two mistakes affect stars. Keep the retry log bounded
      // even if someone needs many more tries to learn this phrase.
      if (misses >= 2) history.splice(history.length - cursor - 1);
      busy.current = true;
      setStep('miss');
      setMisses((n) => n + 1);
      if (misses >= 1) setGuide(true);
      return;
    }
    setCursor(cursor + 1);
    if (cursor + 1 === count) {
      busy.current = true;
      setStep('next');
    }
  };
  useLampKeys(pick, step === 'respond' && !hidden);
  const replay = () => {
    // Replaying is not a wrong answer. Remove only the still-open prefix.
    const history = log.current[round];
    if (cursor) history.splice(history.length - cursor);
    busy.current = true;
    setCursor(0);
    setStep('show');
    setRepeat((r) => r + 1);
  };
  const line =
    step === 'miss'
      ? '阿嚏！没关系，这次咕噜会敲慢一点。'
      : step === 'next'
        ? ['第一串灯亮了！', '再来一句就接上啦！', '灯火回来啦！'][round]
        : step === 'show'
          ? TUNE_HINTS[street]
          : guide
            ? '跟着金色光圈点亮下一盏。'
            : street === 0 && round === 0 && variation === 0
              ? '先点星灯，再点叶灯。慢慢来，不计时。'
              : '不用赶时间，想不起来就再听一遍。';
  return (
    <>
      <div className="lf-instruction" aria-live="polite">
        <strong>
          {step === 'show'
            ? '先看亮灯'
            : step === 'respond'
              ? '轮到你，' + TUNE_RULES[street]
              : step === 'next'
                ? '接对了！'
                : '小小的意外'}
        </strong>
        <span>第 {round + 1} / 3 句</span>
      </div>
      <LanternRow
        onPick={pick}
        disabled={step !== 'respond'}
        lit={lit}
        hint={guide && step === 'respond' ? answer[cursor] : null}
      />
      <div className="lf-phrase" data-phase={step}>
        {notes.map((_, i) => {
          const visible = step === 'show' ? i < heard : i < cursor;
          const firstHint = street === 0 && round === 0 && step === 'respond' && variation === 0;
          const symbol = step === 'show' ? notes[i] : answer[i];
          return (
            <span
              key={i}
              className="lf-note"
              data-ready={visible}
              data-tone={visible ? symbol : undefined}
              data-hint={!visible && firstHint}
            >
              {visible || firstHint ? LAMP_NAMES[symbol].slice(0, 1) : '·'}
            </span>
          );
        })}
      </div>
      <div className="lf-console">
        <div className="lf-message" role="status">
          {line}
        </div>
        <button className="lf-tool" disabled={step !== 'respond'} onClick={replay}>
          <RotateCcw />
          再听
        </button>
        <button className="lf-tool" aria-pressed={guide} onClick={() => setGuide((v) => !v)}>
          <Lightbulb />
          {guide ? '收起提示' : '提示'}
        </button>
      </div>
    </>
  );
}

export function WatchBoard({
  seed,
  moves,
  mine,
  theirs,
  onTap,
  busy,
  pair,
  extra,
}: {
  seed: number;
  moves: readonly LanternMove[];
  mine: Lamp | null;
  theirs: Lamp | null;
  onTap: Sound;
  busy: boolean;
  pair: boolean;
  extra: React.ReactNode;
}) {
  const board = lanternWatch(seed, moves);
  const canPlay = !busy && mine === null && board.outcome === 'playing';
  useLampKeys(onTap, canPlay);
  const partner = pair ? theirs : board.wind;
  const gust = LAMP_NAMES[board.wind];
  const suggest = STREETS.filter((i) => i !== board.wind).sort(
    (a, b) => board.charge[a] - board.charge[b],
  )[0];
  const line =
    board.outcome === 'won'
      ? '三盏灯都亮了！'
      : board.outcome === 'lost'
        ? '最后一阵风过去了。'
        : mine !== null
          ? mine === board.wind
            ? '你守住了' + gust + '，等搭档选灯。'
            : '你选了' + LAMP_NAMES[mine] + '，等搭档护住' + gust + '。'
          : partner === board.wind
            ? '搭档守住了' + gust + '，你来点亮' + LAMP_NAMES[suggest] + '吧。'
            : partner !== null
              ? '搭档选了' + LAMP_NAMES[partner] + '。这回风吹' + gust + '，你来守住它！'
              : '这回风吹' + gust + '！分头点灯，没人守的灯会被风吹暗。';
  const last = moves.length > 0 ? moves[moves.length - 1] : undefined;
  const before = last ? lanternWatch(seed, moves.slice(0, -1)) : null;
  const detail =
    before && before.blownOut < board.blownOut
      ? '刚才' + LAMP_NAMES[before.wind] + '没人守，暗了一格'
      : last && last[0] === last[1]
        ? '刚才点了同一盏，只算一次'
        : '分头点灯，五回合内填满九格';
  return (
    <>
      <div className="lf-instruction">
        <strong>{pair ? '双人守灯' : '守灯挑战'}</strong>
        <span>
          第 {Math.min(board.turn + 1, WATCH_LIMIT)} / {WATCH_LIMIT} 回合
        </span>
      </div>
      <LanternRow
        onPick={onTap}
        disabled={!canPlay}
        charge={board.charge}
        wind={board.wind}
        mine={mine}
        theirs={partner}
      />
      <div className="lf-rule">
        <Wind size={23} />
        {detail}
      </div>
      <div className="lf-console">
        {extra}
        <div role="status" className="lf-message">
          {line}
        </div>
        <b className="lf-score">{board.charge.reduce((a, b) => a + b, 0)} / 9</b>
      </div>
    </>
  );
}

export function SoloWatch({
  variation,
  petUid,
  sound,
  mood,
  onEnd,
  onLoss,
}: PlayProps & { onLoss: () => void }) {
  const [turns, setTurns] = useState<LanternMove[]>([]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const choose = (lamp: Lamp) => {
    if (lock.current) return;
    lock.current = true;
    const { wind } = lanternWatch(variation, turns);
    const updated: LanternMove[] = [...turns, [lamp, wind]];
    const result = lanternWatch(variation, updated);
    sound(lamp);
    mood(lamp === wind ? 2 : 3);
    setBusy(true);
    setTurns(updated);
    timer.current = window.setTimeout(() => {
      if (result.outcome === 'won') onEnd({ kind: 'watch', variation, petUid, turns: updated });
      else if (result.outcome === 'lost') onLoss();
      else {
        setBusy(false);
        lock.current = false;
        mood(0);
      }
    }, 590);
  };
  return (
    <WatchBoard
      seed={variation}
      moves={turns}
      onTap={choose}
      busy={busy}
      mine={null}
      theirs={null}
      pair={false}
      extra={null}
    />
  );
}
