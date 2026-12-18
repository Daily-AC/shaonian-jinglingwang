/** The preview controller and the live dialogue queue share one controlled view. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { DialogueLine, NpcDef, NpcKey } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import { getSpriteAssetPath } from '../../data/sprites.ts';
import './DialogueTheaterV2.css';

export interface DialogueActionSpec {
  readonly id: string;
  readonly label: string;
  readonly primary?: boolean;
  readonly sublabel?: string;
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

  return (
    <DialogueTheaterV2View
      line={{
        ...currentLine,
        speaker: currentLine.speaker || npc.name,
        speakerTitle: currentLine.speakerTitle ?? npc.title,
        npcKey: currentLine.npcKey ?? npc.npcKey,
      }}
      text={fullText.slice(0, visibleChars)}
      playerGender={playerGender}
      followSpeciesId={followSpeciesId}
      portraitOverridePath={portraitOverridePath}
      npcKey={npc.npcKey}
      reducedMotion={reducedMotion}
      actions={showActions ? actions : []}
      onAdvance={handleAdvance}
      onSkip={onClose}
      skipLabel="离开"
      isTyping={isTyping}
    />
  );
};

export interface DialogueTheaterV2ViewProps {
  line: DialogueLine;
  text: React.ReactNode;
  playerGender: 'boy' | 'girl';
  heroPortrait?: string;
  followSpeciesId?: string;
  followShiny?: boolean;
  npcKey?: NpcKey;
  portraitOverridePath?: string;
  reducedMotion: boolean;
  isTyping: boolean;
  actions: readonly DialogueActionSpec[];
  onAdvance: () => void;
  onSkip?: () => void;
  skipLabel?: string;
}

// The caller owns progression, including replies, skip, keys and completion.
export const DialogueTheaterV2View: React.FC<DialogueTheaterV2ViewProps> = ({
  line: currentLine, text, playerGender, heroPortrait, followSpeciesId, followShiny,
  npcKey, portraitOverridePath, reducedMotion, isTyping, actions, onAdvance, onSkip, skipLabel = '跳过剧情',
}) => {
  const showActions = actions.length > 0;
  const isPlayerSpeaking = currentLine.npcKey === 'player';
  const isNarration = !currentLine.npcKey || currentLine.npcKey === 'narrator';
  const playerPortrait = heroPortrait ?? `./assets/v2/onboarding/trainer_${playerGender}_v2.png`;
  const companionSprite = followSpeciesId && getSpriteAssetPath(followSpeciesId, Boolean(followShiny));
  const speaker = currentLine.npcKey;
  const actor = speaker && speaker !== 'player' && speaker !== 'narrator' ? speaker : npcKey;
  const npcPortrait = portraitOverridePath ?? (actor === 'xiaowu' || actor === 'jenny'
    ? `./assets/v2/overworld/npc_${actor}_v2.png`
    : actor && `./assets/npcs/${actor}.png`);
  const speakerName = currentLine.speaker;
  const rawTitle = currentLine.speakerTitle;
  const speakerTitle = rawTitle ? rawTitle.replace(/^[<《\s]+|[>》\s]+$/g, '').trim() : '';
  const emoteSrc = !showActions && currentLine.mood ? MOOD_EMOTE_MAP[currentLine.mood] ?? null : null;

  return (
    <div
      className={`v2-dlg-layer${reducedMotion ? ' v2-dlg-reduced' : ''}`}
      role="dialog"
      aria-modal="true"
      onClick={onAdvance}
      aria-label={`${speakerName} 对话`}
      data-testid="v2-dlg-theater"
    >
      {onSkip && (
        <button
          type="button"
          className="v2-dlg-exit-ticket"
          data-testid="v2-dlg-close"
          onClick={(ev) => {
            ev.stopPropagation();
            onSkip();
          }}
        >
          <img src={assetUrl('./assets/v2/story/story_episode_ticket.png')} alt="" className="v2-dlg-exit-bg" />
          <span className="v2-dlg-exit-label">{skipLabel}</span>
        </button>
      )}

      {/* Unified-Scale Dual-Actor Comic Stage (Player+Partner Left facing Speaking NPC Right!) */}
      {!isNarration && <div className="v2-dlg-cast" data-choice={showActions || undefined} aria-hidden="true">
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
          {companionSprite && <img
            src={assetUrl(companionSprite)}
            alt=""
            className="v2-dlg-companion-img"
          />}
        </div>

        {npcPortrait && <div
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
        </div>}
      </div>}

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
                  <span className="v2-dlg-choice-label">
                    {act.label}
                    {act.sublabel && <small>{act.sublabel}</small>}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Bright Warm Ivory-Cream Comic Speech Bubble */}
      <div className="v2-dlg-stage">
        {!isNarration && <img
          src={assetUrl('./assets/v2/story/bubble_tail_cream.png')}
          alt=""
          className={`v2-dlg-tail ${isPlayerSpeaking ? 'v2-dlg-tail--left' : 'v2-dlg-tail--right'}`}
          aria-hidden="true"
        />}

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
          className="v2-dlg-box w24-dlg-box"
          data-testid="v2-dlg-box"
          aria-disabled={showActions}
          aria-label={isTyping ? '显示全文' : showActions ? '请选择' : '点击继续，或按空格继续'}
        >
          <img
            src={assetUrl('./assets/v2/story/story_bubble_frame.png')}
            alt=""
            className="v2-dlg-box-bg"
            aria-hidden="true"
          />
          <div className="v2-dlg-body">
            <p className="v2-dlg-text" data-testid="v2-dlg-text">
              {text}
            </p>
            {!isTyping && !showActions && (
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
