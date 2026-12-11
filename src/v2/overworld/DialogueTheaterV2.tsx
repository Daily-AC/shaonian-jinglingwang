/**
 * Clean-Room V2 3.2 RPG NPC Dialogue Theater (`DialogueTheaterV2.tsx`).
 *
 * Replaces transient narrow toast banners with a genuine RPG dialogue stage:
 *   - Grounded half-body NPC portrait anchored flush to dialogue frame (zero bottom leak)
 *   - Bespoke hand-painted brushed-gold & deep-navy RGBA dialogue plate, nameplate & action plaques
 *   - Smooth typewriter reveal (click/Space/Enter fast-finishes line, then advances)
 *   - Real context action buttons (`恢复全队体力`, `前往 11 号公路`, `主线回放`, `邮票兑换所`)
 *   - Unrelated overworld HUD fades cleanly out while active; ESC closes cleanly
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { NpcDef } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import { getNpcAssetPath } from '../runtime/scenePrewarmer.ts';
import './DialogueTheaterV2.css';

export interface DialogueActionSpec {
  readonly id: string;
  readonly label: string;
  readonly primary?: boolean;
  readonly onSelect: () => void;
}

export interface DialogueTheaterV2Props {
  npc: NpcDef;
  portraitOverridePath?: string;
  reducedMotion: boolean;
  actions: readonly DialogueActionSpec[];
  onClose: () => void;
}

export const DialogueTheaterV2: React.FC<DialogueTheaterV2Props> = ({
  npc,
  portraitOverridePath,
  reducedMotion,
  actions,
  onClose,
}) => {
  const lines = useMemo(() => {
    if (npc.lines && npc.lines.length > 0) return npc.lines;
    return [
      {
        speaker: npc.name,
        speakerTitle: npc.title,
        npcKey: npc.npcKey,
        text: npc.quote,
      },
    ];
  }, [npc]);

  const [lineIdx, setLineIdx] = useState(0);
  const currentLine = lines[lineIdx] ?? lines[0]!;
  const fullText = currentLine.text;
  const [visibleChars, setVisibleChars] = useState(() => (reducedMotion ? fullText.length : 0));

  useEffect(() => {
    setLineIdx(0);
  }, [npc.id]);

  // Smooth typewriter reveal per line
  useEffect(() => {
    if (reducedMotion) {
      setVisibleChars(fullText.length);
      return undefined;
    }
    setVisibleChars(0);
    let idx = 0;
    const timer = window.setInterval(() => {
      idx += 2;
      if (idx >= fullText.length) {
        setVisibleChars(fullText.length);
        window.clearInterval(timer);
      } else {
        setVisibleChars(idx);
      }
    }, 22);
    return () => window.clearInterval(timer);
  }, [fullText, lineIdx, reducedMotion]);

  const isTyping = visibleChars < fullText.length;
  const isLastLine = lineIdx >= lines.length - 1;

  const handleAdvance = useCallback(() => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    if (isTyping) {
      setVisibleChars(fullText.length);
      return;
    }
    if (!isLastLine) {
      setLineIdx((n) => Math.min(lines.length - 1, n + 1));
      return;
    }
    // On last line with no special actions besides close, clicking closes naturally
    if (actions.length <= 1) {
      onClose();
    }
  }, [actions.length, fullText.length, isLastLine, isTyping, lines.length, onClose]);

  useV2EscapeHatch('v2-dlg-esc', true, onClose, 75);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === ' ' || ev.key === 'Enter') {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag === 'BUTTON') return;
        ev.preventDefault();
        handleAdvance();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleAdvance]);

  const lineNpcKey = currentLine.npcKey;
  const portraitPath = portraitOverridePath
    ? portraitOverridePath
    : lineNpcKey === 'player'
      ? './assets/v2/onboarding/trainer_boy_v2.png'
      : lineNpcKey && lineNpcKey !== 'narrator'
        ? getNpcAssetPath(lineNpcKey)
        : getNpcAssetPath(npc.npcKey);
  const speakerName = currentLine.speaker || npc.name;
  const rawTitle = currentLine.speakerTitle ?? npc.title;
  const speakerTitle = rawTitle ? rawTitle.replace(/^[<《\s]+|[>》\s]+$/g, '').trim() : '';

  return (
    <div
      className="v2-dlg-layer"
      role="dialog"
      aria-modal="false"
      aria-label={`${speakerName} 对话`}
      data-testid="v2-dlg-theater"
    >
      {/* Contextual RPG Action Choices floating cleanly above right side on final line */}
      {isLastLine && !isTyping && actions.length > 0 && (
        <div className="v2-dlg-choices" data-testid="v2-dlg-choices">
          {actions.map((act) => (
            <button
              key={act.id}
              type="button"
              className={`v2-dlg-choice-btn${act.primary ? ' v2-dlg-choice-btn--primary' : ''}`}
              data-testid={`v2-dlg-action-${act.id}`}
              onClick={(ev) => {
                ev.stopPropagation();
                try {
                  audio.playSfx('click');
                } catch {
                  // ignore
                }
                act.onSelect();
              }}
            >
              <img
                src={assetUrl('./assets/v2/overworld/dialogue_choice_btn.png')}
                alt=""
                className="v2-dlg-choice-bg"
                aria-hidden="true"
              />
              <span className="v2-dlg-choice-label">{act.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Main Dialogue Stage Container */}
      <div className="v2-dlg-stage">
        {/* Grounded Half-Body Portrait — clipped flush against dialogue box bottom (zero bottom leak!) */}
        <div className="v2-dlg-portrait-clip" aria-hidden="true">
          <img
            src={assetUrl(portraitPath)}
            alt=""
            className="v2-dlg-portrait-img"
            data-testid="v2-dlg-portrait"
          />
        </div>

        {/* Sculpted Speaker Nameplate Ribbon */}
        <div className="v2-dlg-nameplate" data-testid="v2-dlg-speaker">
          <img
            src={assetUrl('./assets/v2/overworld/dialogue_nameplate_v2.png')}
            alt=""
            className="v2-dlg-nameplate-bg"
            aria-hidden="true"
          />
          <span className="v2-dlg-speaker-text">
            {speakerName}
            {speakerTitle ? <span className="v2-dlg-speaker-title"> · {speakerTitle}</span> : null}
          </span>
        </div>

        {/* Bespoke Hand-Painted Dialogue Frame */}
        <button
          type="button"
          className="v2-dlg-box"
          data-testid="v2-dlg-box"
          onClick={handleAdvance}
        >
          <img
            src={assetUrl('./assets/v2/overworld/dialogue_box_v2.png')}
            alt=""
            className="v2-dlg-box-bg"
            aria-hidden="true"
          />
          <div className="v2-dlg-body">
            <p className="v2-dlg-text" data-testid="v2-dlg-text">
              {fullText.slice(0, visibleChars)}
            </p>
            <div className="v2-dlg-footer">
              <span className="v2-dlg-page">
                {lineIdx + 1} / {lines.length}
              </span>
              <span className="v2-dlg-continue">
                {isTyping ? '点击快进' : isLastLine ? '按 ESC 退出对话' : '点击继续 ▾'}
              </span>
            </div>
          </div>
        </button>
      </div>
    </div>
  );
};

export default DialogueTheaterV2;
