import React, { useCallback, useRef, useState } from 'react';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import './CaptureChoice.css';

/** A single pending command. A running decision timer reads the same choice as a click. */
export function useGentleStrike() {
  const pending = useRef(false);
  const [armed, setArmed] = useState(false);
  const toggle = useCallback(() => {
    pending.current = !pending.current;
    setArmed(pending.current);
  }, []);
  const take = useCallback(() => {
    if (!pending.current) return false;
    pending.current = false;
    setArmed(false);
    return true;
  }, []);
  return { armed, toggle, take };
}

interface CaptureChoiceProps {
  hp: number;
  armed: boolean;
  onToggle: () => void;
  onChooseBall: () => void;
}

export function CaptureChoice({ hp, armed, onToggle, onChooseBall }: CaptureChoiceProps) {
  const ready = hp === 1;
  return (
    <button
      type="button"
      className="v2-capture-choice"
      style={{ borderImageSource: `url("${assetUrl('./assets/v2/overworld/sunny_drawer_tile.png')}")` }}
      data-wild-choice={ready ? 'balls' : armed ? 'cancel' : 'gentle'}
      aria-pressed={ready ? undefined : armed}
      onClick={() => {
        audio.playSfx('click');
        if (ready) onChooseBall();
        else onToggle();
      }}
    >
      <img src={assetUrl('./assets/items/ball_normal.png')} alt="" draggable={false} />
      <span>
        <strong>{ready ? '选精灵球' : armed ? '取消留手' : '留手'}</strong>
        <span>{ready ? '对手只剩 1 点体力' : armed ? '选招式，至少留 1 点体力' : '下招至少留 1 点体力'}</span>
      </span>
    </button>
  );
}
