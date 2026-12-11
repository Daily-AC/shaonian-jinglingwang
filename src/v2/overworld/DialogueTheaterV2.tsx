/**
 * Clean-Room V2 Sunny Comic Dual-Actor RPG Dialogue Stage (`DialogueTheaterV2.tsx`).
 *
 * Strictly enforces `docs/v2-art-bible.md` Rule 4 (Shot 2 Daily Dialogue Grammar):
 *   - Unified-scale dual-actor cast facing each other cleanly above the speech bubble:
 *     protagonist + companion starter on the left, speaking NPC on the right;
 *     active speaker lit & subtly lifted, listener genuinely dimmed (`brightness(0.74)`)!
 *   - Warm ivory-cream comic speech bubble (`story_bubble_frame.png`, L > 0.94),
 *     sky-blue ribbon nameplate (`story_nameplate_sky.png`) separated >32px from the
 *     curved speech tail (`bubble_tail_cream.png`), and `!`/`♪`/sweat comic stickers.
 *   - Quiet top-right paper ticket `离开` escape hatch (no cold blue metal close button on bubble)
 *     and zero banned manual footer copy (`点击继续` / `1 / 2`).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { NpcDef } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import { getSpriteAssetPath } from '../../data/sprites.ts';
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
  playerGender?: 'boy' | 'girl';
  followSpeciesId?: string;
  portraitOverridePath?: string;
  reducedMotion: boolean;
  actions: readonly DialogueActionSpec[];
  onClose: () => void;
}

const MOOD_EMOTE_MAP: Readonly<Record<string, string>> = {
  excited: './assets/v2/story/emote_exclaim.png',
  angry: './assets/v2/story/emote_exclaim.png',
  shock: './assets/v2/story/emote_exclaim.png',
  happy: './assets/v2/story/emote_sparkle.png',
  shy: './assets/v2/story/emote_sweat.png',
  sad: './assets/v2/story/emote_sweat.png',
};

export const DialogueTheaterV2: React.FC<DialogueTheaterV2Props> = ({
  npc,
  playerGender = 'boy',
  followSpeciesId = 'huoxintu',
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
  const showActions = isLastLine && !isTyping && actions.length > 0;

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
  const isPlayerSpeaking = lineNpcKey === 'player';
  const playerPortrait =
    playerGender === 'girl'
      ? './assets/v2/onboarding/trainer_girl_v2.png'
      : './assets/v2/onboarding/trainer_boy_v2.png';
  const companionSprite = getSpriteAssetPath(followSpeciesId, false);
  const npcPortrait = portraitOverridePath
    ? portraitOverridePath
    : lineNpcKey && lineNpcKey !== 'player' && lineNpcKey !== 'narrator'
      ? getNpcAssetPath(lineNpcKey)
      : getNpcAssetPath(npc.npcKey);
  const speakerName = currentLine.speaker || npc.name;
  const rawTitle = currentLine.speakerTitle ?? npc.title;
  const speakerTitle = rawTitle ? rawTitle.replace(/^[<《\s]+|[>》\s]+$/g, '').trim() : '';
  const emoteSrc = !showActions && currentLine.mood ? MOOD_EMOTE_MAP[currentLine.mood] ?? null : null;

  return (
    <div
      className={`v2-dlg-layer${reducedMotion ? ' v2-dlg-reduced' : ''}`}
      role="dialog"
      aria-modal="false"
      aria-label={`${speakerName} 对话`}
      data-testid="v2-dlg-theater"
    >
      {/* Quiet Top-Right Cream Paper Escape Ticket (consistent with 3.3r Theater) */}
      <button
        type="button"
        className="v2-dlg-exit-ticket"
        aria-label="结束对话"
        data-testid="v2-dlg-close"
        onClick={(ev) => {
          ev.stopPropagation();
          try {
            audio.playSfx('click');
          } catch {
            // ignore
          }
          onClose();
        }}
      >
        <img
          src={assetUrl('./assets/v2/story/story_episode_ticket.png')}
          alt=""
          className="v2-dlg-exit-bg"
          aria-hidden="true"
        />
        <span className="v2-dlg-exit-label">离开</span>
      </button>

      {/* Unified-Scale Dual-Actor Comic Stage (Player+Partner Left facing Speaking NPC Right!) */}
      <div className="v2-dlg-cast" aria-hidden="true">
        <div
          className={`v2-dlg-actor v2-dlg-actor--left ${
            isPlayerSpeaking ? 'v2-dlg-actor--speaking' : 'v2-dlg-actor--listening'
          }`}
        >
          {isPlayerSpeaking && emoteSrc && (
            <img src={assetUrl(emoteSrc)} alt="" className="v2-dlg-emote v2-dlg-emote--left" />
          )}
          <img
            src={assetUrl(playerPortrait)}
            alt=""
            className="v2-dlg-actor-img"
            data-testid={isPlayerSpeaking ? 'v2-dlg-portrait' : 'v2-dlg-player'}
          />
          <img
            src={assetUrl(companionSprite)}
            alt=""
            className="v2-dlg-companion-img"
          />
        </div>

        <div
          className={`v2-dlg-actor v2-dlg-actor--right ${
            !isPlayerSpeaking ? 'v2-dlg-actor--speaking' : 'v2-dlg-actor--listening'
          }`}
        >
          {!isPlayerSpeaking && emoteSrc && (
            <img src={assetUrl(emoteSrc)} alt="" className="v2-dlg-emote v2-dlg-emote--right" />
          )}
          <img
            src={assetUrl(npcPortrait)}
            alt=""
            className="v2-dlg-actor-img"
            data-testid={!isPlayerSpeaking ? 'v2-dlg-portrait' : 'v2-dlg-npc'}
          />
        </div>
      </div>

      {/* Contextual Comic Action Choices Floating Cleanly in Center Air Gap on Final Line */}
      {showActions && (
        <div className="v2-dlg-choices" data-testid="v2-dlg-choices">
          {actions.map((act, idx) => {
            const isFire = Boolean(act.primary);
            return (
              <div
                key={act.id}
                className={`v2-dlg-choice-wrap ${idx % 2 === 0 ? 'v2-dlg-choice-wrap--odd' : 'v2-dlg-choice-wrap--even'}`}
              >
                <button
                  type="button"
                  className={`v2-dlg-choice-btn${isFire ? ' v2-dlg-choice-btn--primary' : ''}`}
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
                    src={assetUrl(
                      isFire
                        ? './assets/v2/story/story_choice_fire.png'
                        : './assets/v2/story/story_choice_sky.png',
                    )}
                    alt=""
                    className="v2-dlg-choice-bg"
                    aria-hidden="true"
                  />
                  <span className="v2-dlg-choice-label">{act.label}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Bright Warm Ivory-Cream Comic Speech Bubble */}
      <div className="v2-dlg-stage">
        <img
          src={assetUrl('./assets/v2/story/bubble_tail_cream.png')}
          alt=""
          className={`v2-dlg-tail ${isPlayerSpeaking ? 'v2-dlg-tail--left' : 'v2-dlg-tail--right'}`}
          aria-hidden="true"
        />

        <div
          className={`v2-dlg-nameplate ${isPlayerSpeaking ? 'v2-dlg-nameplate--left' : 'v2-dlg-nameplate--right'}`}
          data-testid="v2-dlg-speaker"
        >
          <img
            src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
            alt=""
            className="v2-dlg-nameplate-bg"
            aria-hidden="true"
          />
          <span className="v2-dlg-speaker-text">
            {speakerName}
            {speakerTitle ? <span className="v2-dlg-speaker-title"> · {speakerTitle}</span> : null}
          </span>
        </div>

        <button
          type="button"
          className="v2-dlg-box"
          data-testid="v2-dlg-box"
          aria-disabled={showActions && actions.length > 1}
          onClick={handleAdvance}
        >
          <img
            src={assetUrl('./assets/v2/story/story_bubble_frame.png')}
            alt=""
            className="v2-dlg-box-bg"
            aria-hidden="true"
          />
          <div className="v2-dlg-body">
            <p className="v2-dlg-text" data-testid="v2-dlg-text">
              {fullText.slice(0, visibleChars)}
            </p>
            {!isTyping && !(showActions && actions.length > 1) && (
              <span className="v2-dlg-caret" aria-hidden="true">
                ▾
              </span>
            )}
          </div>
        </button>
      </div>
    </div>
  );
};

export default DialogueTheaterV2;
