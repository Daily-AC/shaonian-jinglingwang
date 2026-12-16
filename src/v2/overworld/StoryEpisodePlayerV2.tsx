/**
 * Clean-Room V2 3.3r 4-Shot Sunny Shonen Comic Story Theater (`StoryEpisodePlayerV2.tsx`).
 *
 * Strictly enforces `docs/v2-art-bible.md`:
 *   - 100% UI-shell / character physical separation: blank sunlit RGBA cutouts composited live
 *     with verbatim in-repo characters & spirits (`trainer_boy_v2`, `npc_xiaowu_v2`, `huoxintu`,
 *     `mo`, `emily`, etc.) — ZERO AI character drift!
 *   - Shot 1 (Narrator / Worldview): FRAMELESS sunlit full-bleed CG + floating gold-highlighted
 *     cinema subtitles (matching 2013 `7k7k_574206_游戏背景`)
 *   - Shot 2 (Dual-Actor Comic Dialogue): unified-scale protagonist + starter on left & co-star
 *     NPC on right (active speaker highlighted, listener gently dimmed), dynamic comic reaction
 *     sticker (`!` / `♪` / sweatdrop), warm ivory-cream speech bubble (`L > 0.94`) with directional
 *     tail pointing to speaker, zero manual footer copy!
 *   - Shot 3 (Branching Choices): hides advance triangle (`▾`) to eliminate affordance conflict,
 *     presents opposing-tilt personality-colored fiery-orange & sky-blue shout-ribbons!
 *   - Shot 4 (Diagonal Manga VS Cut-In): full-bleed electric sky vs vermilion halftone split +
 *     sculpted `VS` impact crest + balanced 2v2 verbatim cast cleanly clipped above high-contrast
 *     slanted nameplates + bouncy `开战！` trigger & ultra-quiet top-left `先跳过` hatch!
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  StoryDialogueChoice,
  StoryDialogueLine,
  StoryEpisode,
} from '../../../shared/protocol.ts';
import type { StarterId } from '../../data/sprites.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { resolveBattleSpriteFlip } from '../battle/battleTypes.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import {
  RewardCelebrationV2,
  type RewardCelebrationPayload,
  type RewardGrantItem,
} from './RewardCelebrationV2.tsx';
import {
  getV2NextSequentialEpisode,
  resolveBattleHookAceSprite,
  resolveEpisodeCoStarPortrait,
  resolvePlayerPortrait,
  resolveStarterCompanionSprite,
  resolveStoryBackdrop,
  resolveStoryMusicTrack,
  resolveStoryPortrait,
  splitNarratorHighlights,
  stripSpeakerAngleBrackets,
  type V2StoryCompletionResult,
} from './storyRuntime.ts';
import './StoryEpisodePlayerV2.css';

export type StoryPlayerEntryMode = 'start' | 'after_battle_victory' | 'battle_prompt';

type TheaterPhase = 'dialogue' | 'battle_prompt' | 'post_battle' | 'complete';

interface QueuedDialogueItem {
  readonly uid: string;
  readonly line: StoryDialogueLine;
}

export interface StoryEpisodePlayerV2Props {
  episode: StoryEpisode;
  playerName: string;
  playerGender: 'boy' | 'girl';
  starterId?: StarterId;
  reducedMotion: boolean;
  battleAlreadyWon: boolean;
  entryMode?: StoryPlayerEntryMode;
  onRecordChoice: (flag: string, value: string) => void;
  onStartStoryBattle: (episode: StoryEpisode) => void;
  onCompleteEpisode: (episodeId: string) => V2StoryCompletionResult;
  onSelectEpisode: (nextEpisodeId: string) => void;
  onClose: () => void;
}

function wrapLines(prefix: string, lines: readonly StoryDialogueLine[]): QueuedDialogueItem[] {
  return lines.map((line, idx) => ({
    uid: `${prefix}-${idx}`,
    line,
  }));
}

function resolveMoodStickerPath(mood?: StoryDialogueLine['mood']): string | null {
  switch (mood) {
    case 'excited':
    case 'shock':
      return './assets/v2/story/emote_exclaim.png';
    case 'happy':
      return './assets/v2/story/emote_sparkle.png';
    case 'serious':
      return './assets/v2/story/emote_sweat.png';
    default:
      return null;
  }
}

function buildCompletionPayload(
  episode: StoryEpisode,
  result: V2StoryCompletionResult,
): RewardCelebrationPayload {
  if (result.isPreview) {
    return {
      heading: '抢先预览结束',
      subtitle: `${episode.label} · ${episode.title}`,
      items: [{ kind: 'gift', label: '后续章节敬请期待', amountText: '已浏览' }],
    };
  }

  if (!result.firstClear) {
    return {
      heading: '重温完成',
      subtitle: `${episode.label} · ${episode.title}（首通奖励已领取）`,
      items: [{ kind: 'gift', label: '主线收录', amountText: '已通关' }],
    };
  }

  const items: RewardGrantItem[] = [];
  if (result.grantedPearls > 0) {
    items.push({
      kind: 'pearl',
      label: '珍珠',
      amountText: `+${result.grantedPearls.toLocaleString()}`,
    });
  }
  if (result.grantedStamps > 0) {
    items.push({
      kind: 'stamp',
      label: '邮票',
      amountText: `+${result.grantedStamps}`,
    });
  }
  if (items.length === 0) {
    items.push({ kind: 'gift', label: '主线里程碑', amountText: '已达成' });
  }

  const subParts: string[] = [];
  if (result.badgeName) subParts.push(`获得徽章【${result.badgeName}】`);
  if (result.rewardTitle) subParts.push(`解锁称号「${result.rewardTitle}」`);
  if (result.expAll > 0) subParts.push(`全队经验 +${result.expAll.toLocaleString()}`);
  if (subParts.length === 0) subParts.push(`${episode.label} · ${episode.title}`);

  return {
    heading: '本集完结',
    subtitle: subParts.join(' · '),
    items,
  };
}

export const StoryEpisodePlayerV2: React.FC<StoryEpisodePlayerV2Props> = ({
  episode,
  playerName,
  playerGender,
  starterId = 'huoxintu',
  reducedMotion,
  battleAlreadyWon,
  entryMode = 'start',
  onRecordChoice,
  onStartStoryBattle,
  onCompleteEpisode,
  onSelectEpisode,
  onClose,
}) => {
  const needsBattleHook = Boolean(episode.playable && episode.battleHook && !battleAlreadyWon);
  const postBattleLines = useMemo(
    () => episode.postBattleDialogue ?? [],
    [episode.postBattleDialogue],
  );

  const [phase, setPhase] = useState<TheaterPhase>(() => {
    if (entryMode === 'after_battle_victory') {
      return postBattleLines.length > 0 ? 'post_battle' : 'complete';
    }
    if (entryMode === 'battle_prompt' && episode.playable && episode.battleHook) {
      return 'battle_prompt';
    }
    if (episode.dialogue.length === 0) {
      return needsBattleHook ? 'battle_prompt' : 'complete';
    }
    return 'dialogue';
  });

  const [queue, setQueue] = useState<QueuedDialogueItem[]>(() => {
    if (entryMode === 'after_battle_victory' && postBattleLines.length > 0) {
      return wrapLines(`${episode.id}-post`, postBattleLines);
    }
    return wrapLines(`${episode.id}-pre`, episode.dialogue);
  });

  const [lineIdx, setLineIdx] = useState(0);
  const [resolvedChoiceUids, setResolvedChoiceUids] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [completionResult, setCompletionResult] = useState<V2StoryCompletionResult | null>(null);
  const completedRef = useRef(false);
  const spliceCounterRef = useRef(0);

  // Track latest onscreen non-player NPC so dual-actor cast stays persistent when player replies
  const defaultCoStar = useMemo(() => resolveEpisodeCoStarPortrait(episode), [episode]);
  const [lastNpcPortrait, setLastNpcPortrait] = useState<string | null>(() => defaultCoStar);

  const finalizeEpisode = useCallback(() => {
    if (completedRef.current) {
      setPhase('complete');
      return;
    }
    completedRef.current = true;
    try {
      audio.playSfx('badge');
    } catch {
      // ignore
    }
    const result = onCompleteEpisode(episode.id);
    setCompletionResult(result);
    setPhase('complete');
  }, [episode.id, onCompleteEpisode]);

  useEffect(() => {
    if (phase === 'complete' && !completedRef.current) {
      finalizeEpisode();
    }
  }, [phase, finalizeEpisode]);

  const musicTrack = useMemo(() => resolveStoryMusicTrack(episode.mapId), [episode.mapId]);
  useEffect(() => {
    try {
      audio.playBgm(musicTrack, 0.42);
    } catch {
      // ignore autoplay block
    }
  }, [musicTrack]);

  const currentItem = queue[lineIdx] ?? null;
  const currentLine = currentItem?.line ?? null;
  const fullText = currentLine?.text ?? '';
  const [visibleChars, setVisibleChars] = useState(() => (reducedMotion ? fullText.length : 0));

  useEffect(() => {
    if (!currentLine) return;
    if (currentLine.npcKey && currentLine.npcKey !== 'narrator' && currentLine.npcKey !== 'player') {
      const resolved = resolveStoryPortrait(currentLine.npcKey, playerGender);
      if (resolved) setLastNpcPortrait(resolved);
    }
  }, [currentLine, playerGender]);

  useEffect(() => {
    if (phase !== 'dialogue' && phase !== 'post_battle') return undefined;
    if (reducedMotion) {
      setVisibleChars(fullText.length);
      return undefined;
    }
    setVisibleChars(0);
    let count = 0;
    const timer = window.setInterval(() => {
      count += 1;
      if (count >= fullText.length) {
        setVisibleChars(fullText.length);
        window.clearInterval(timer);
      } else {
        setVisibleChars(count);
      }
    }, 30);
    return () => window.clearInterval(timer);
  }, [phase, currentItem?.uid, fullText, reducedMotion]);

  const isTyping =
    (phase === 'dialogue' || phase === 'post_battle') && visibleChars < fullText.length;
  const pendingChoices = useMemo(() => {
    if (!currentItem || !currentLine?.choices || currentLine.choices.length === 0) return [];
    if (resolvedChoiceUids.has(currentItem.uid)) return [];
    return currentLine.choices;
  }, [currentItem, currentLine, resolvedChoiceUids]);

  const awaitingChoice = !isTyping && pendingChoices.length > 0;

  const finishCurrentDialogueBlock = useCallback(() => {
    if (phase === 'dialogue') {
      if (needsBattleHook) {
        setPhase('battle_prompt');
        return;
      }
      if (episode.playable && battleAlreadyWon && postBattleLines.length > 0) {
        setQueue(wrapLines(`${episode.id}-post`, postBattleLines));
        setLineIdx(0);
        setPhase('post_battle');
        return;
      }
    }
    finalizeEpisode();
  }, [
    battleAlreadyWon,
    episode.id,
    episode.playable,
    finalizeEpisode,
    needsBattleHook,
    phase,
    postBattleLines,
  ]);

  const handleAdvance = useCallback(() => {
    if (phase !== 'dialogue' && phase !== 'post_battle') return;
    if (awaitingChoice) return;
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    if (isTyping) {
      setVisibleChars(fullText.length);
      return;
    }
    if (lineIdx < queue.length - 1) {
      setLineIdx((n) => n + 1);
      return;
    }
    finishCurrentDialogueBlock();
  }, [
    awaitingChoice,
    finishCurrentDialogueBlock,
    fullText.length,
    isTyping,
    lineIdx,
    phase,
    queue.length,
  ]);

  const handlePickChoice = useCallback(
    (choice: StoryDialogueChoice) => {
      if (!currentItem) return;
      try {
        audio.playSfx('click');
      } catch {
        // ignore
      }
      if (choice.flag && choice.value !== undefined) {
        onRecordChoice(choice.flag, choice.value);
      }
      setResolvedChoiceUids((prev) => {
        const next = new Set(prev);
        next.add(currentItem.uid);
        return next;
      });
      const replies = choice.replyLines ?? [];
      if (replies.length > 0) {
        spliceCounterRef.current += 1;
        const inserted = wrapLines(`reply-${spliceCounterRef.current}-${choice.id}`, replies);
        setQueue((prev) => [
          ...prev.slice(0, lineIdx + 1),
          ...inserted,
          ...prev.slice(lineIdx + 1),
        ]);
        setLineIdx((n) => n + 1);
        return;
      }
      if (lineIdx < queue.length - 1) {
        setLineIdx((n) => n + 1);
      } else {
        finishCurrentDialogueBlock();
      }
    },
    [currentItem, finishCurrentDialogueBlock, lineIdx, onRecordChoice, queue.length],
  );

  const handleSkipEpisode = useCallback(() => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
    if (phase === 'dialogue' && needsBattleHook) {
      setPhase('battle_prompt');
      return;
    }
    finalizeEpisode();
  }, [finalizeEpisode, needsBattleHook, phase]);

  // LIFO ESC priority 84 (yields to RewardCelebrationV2 at priority 86)
  useV2EscapeHatch('v2-story-player-esc', phase !== 'complete', onClose, 84);

  useEffect(() => {
    if (phase !== 'dialogue' && phase !== 'post_battle') return undefined;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (typeof e.key !== 'string') return;
      if (e.key === ' ' || e.key === 'Enter') {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON') return;
        e.preventDefault();
        handleAdvance();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAdvance, phase]);

  const isInDialogue = (phase === 'dialogue' || phase === 'post_battle') && currentLine !== null;
  const isNarrator = currentLine?.npcKey === 'narrator';
  const isPlayerSpeaking = currentLine?.npcKey === 'player';
  const isUnillustratedSpeaker = Boolean(
    isInDialogue && !isNarrator && !isPlayerSpeaking && !currentLine?.npcKey,
  );

  // Use panoramic Quwan Island CG on ep-01 opening worldview narration, else episode sunlit map
  const backdropPath =
    episode.id === 'ep-01' && isNarrator && lineIdx <= 2
      ? './assets/maps/story_prologue_ghibli.jpg'
      : resolveStoryBackdrop(episode.mapId);

  const playerPortraitPath = resolvePlayerPortrait(playerGender);
  const starterSpritePath = resolveStarterCompanionSprite(starterId);
  const rightNpcPortraitPath = isUnillustratedSpeaker
    ? null
    : currentLine && !isNarrator && !isPlayerSpeaking
      ? resolveStoryPortrait(currentLine.npcKey, playerGender)
      : lastNpcPortrait;

  const mood = currentLine?.mood ?? 'normal';
  const moodStickerPath = resolveMoodStickerPath(mood);
  const speakerName = currentLine
    ? isPlayerSpeaking
      ? playerName
      : currentLine.speaker
    : '';
  const speakerTitle = stripSpeakerAngleBrackets(currentLine?.speakerTitle);
  const fullNarratorSegments = useMemo(
    () => (isNarrator ? splitNarratorHighlights(fullText) : []),
    [isNarrator, fullText],
  );
  const visibleText = fullText.slice(0, visibleChars);
  const hiddenText = fullText.slice(visibleChars);

  const battleHook = episode.battleHook ?? null;
  const opponentPortraitPath = battleHook?.npcKey
    ? resolveStoryPortrait(battleHook.npcKey, playerGender)
    : null;
  const opponentAceEntry =
    battleHook && battleHook.team.length > 0
      ? battleHook.team[battleHook.team.length - 1]!
      : null;
  const opponentAceSpritePath = useMemo(() => resolveBattleHookAceSprite(episode), [episode]);
  const flipStarterLeft = resolveBattleSpriteFlip(starterId, 'player');
  const flipAceRight = opponentAceEntry
    ? resolveBattleSpriteFlip(opponentAceEntry.speciesId, 'enemy')
    : true;
  const nextEpisode = useMemo(() => getV2NextSequentialEpisode(episode.id), [episode.id]);
  const rewardPayload = useMemo(
    () => (completionResult ? buildCompletionPayload(episode, completionResult) : null),
    [completionResult, episode],
  );

  // Determine bubble speech tail direction: points left for player, right for NPC, hidden when unillustrated
  const tailDirection: 'left' | 'right' | 'none' = isPlayerSpeaking
    ? 'left'
    : rightNpcPortraitPath
      ? 'right'
      : 'none';

  return (
    <div
      className={`v2-sep-root${reducedMotion ? ' v2-sep-reduced' : ''}`}
      data-v2-screen="story_player"
      data-v2-episode-id={episode.id}
      data-v2-phase={phase}
      role="dialog"
      aria-modal="true"
      aria-label={`${episode.label} ${episode.title}`}
      data-testid="v2-story-player"
    >
      {/* ==================== SCENE BACKDROP (SUNLIT MAP OR DIAGONAL VS SPLIT) ==================== */}
      {phase !== 'battle_prompt' && (
        <img
          src={assetUrl(backdropPath)}
          alt={episode.title}
          className="v2-sep-bg"
          onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
        />
      )}

      {/* ==================== MINIMAL AIRY TOP CONTROLS (NO DARK CURTAIN) ==================== */}
      {phase !== 'battle_prompt' && phase !== 'complete' && (
        <header className="v2-sep-header">
          <div className="v2-sep-ticket">
            <img
              src={assetUrl('./assets/v2/story/story_episode_ticket.png')}
              alt=""
              className="v2-sep-ticket-bg"
              aria-hidden="true"
            />
            <span className="v2-sep-ticket-text">
              {episode.label} · {episode.title}
            </span>
          </div>

          <div className="v2-sep-controls">
            {isInDialogue && (
              <button
                type="button"
                className="v2-sep-skip-pill"
                data-testid="v2-sep-skip"
                onClick={handleSkipEpisode}
              >
                <img
                  src={assetUrl('./assets/v2/story/story_episode_ticket.png')}
                  alt=""
                  className="v2-sep-ticket-bg"
                  aria-hidden="true"
                />
                <span className="v2-sep-skip-label">
                  {phase === 'dialogue' && needsBattleHook ? '去开战' : '跳过'}
                </span>
              </button>
            )}
            <button
              type="button"
              className="v2-sep-close-btn"
              data-testid="v2-sep-close"
              aria-label="退出剧情剧场"
              onClick={() => {
                try {
                  audio.playSfx('click');
                } catch {
                  // ignore
                }
                onClose();
              }}
            >
              <img
                src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
                alt=""
                className="v2-sep-close-img"
                aria-hidden="true"
              />
            </button>
          </div>
        </header>
      )}

      {/* ==================== SHOT 1: FRAMELESS WORLDVIEW / NARRATOR CINEMA SUBTITLE ==================== */}
      {isInDialogue && isNarrator && (
        <button
          type="button"
          className="v2-sep-narrator-stage"
          data-testid="v2-sep-box"
          onClick={handleAdvance}
        >
          <div className="v2-sep-narrator-band">
            <span className="v2-sep-sr-speaker" data-testid="v2-sep-speaker">
              旁白
            </span>
            <p className="v2-sep-narrator-text" data-testid="v2-sep-text">
              {(() => {
                let offset = 0;
                return fullNarratorSegments.map((seg, idx) => {
                  const start = offset;
                  const end = start + seg.text.length;
                  offset = end;
                  const shownLen = Math.max(0, Math.min(seg.text.length, visibleChars - start));
                  const shownPart = seg.text.slice(0, shownLen);
                  const hiddenPart = seg.text.slice(shownLen);
                  const cls = seg.highlight ? 'v2-sep-narrator-em' : undefined;
                  return (
                    <React.Fragment key={idx}>
                      {shownPart ? (
                        cls ? <span className={cls}>{shownPart}</span> : shownPart
                      ) : null}
                      {hiddenPart ? (
                        <span
                          className={cls ? `${cls} v2-sep-char-hidden` : 'v2-sep-char-hidden'}
                          aria-hidden="true"
                        >
                          {hiddenPart}
                        </span>
                      ) : null}
                    </React.Fragment>
                  );
                });
              })()}
              <span
                className={`v2-sep-narrator-caret${isTyping ? ' v2-sep-char-hidden' : ''}`}
                aria-hidden="true"
              >
                ▾
              </span>
            </p>
          </div>
        </button>
      )}

      {/* ==================== SHOT 2 & 3: DUAL-ACTOR SUNNY COMIC STAGE + PERSONALITY BRANCHING ==================== */}
      {isInDialogue && !isNarrator && currentLine && (
        <>
          {/* Unified-Scale Live Cast Layer (verbatim in-repo sprites, zero AI drift!) */}
          {!isUnillustratedSpeaker && (
            <div className="v2-sep-cast" aria-hidden="true">
              {/* Left Actor Slot: Protagonist + Leaping Classic Companion Starter */}
              <div
                className={`v2-sep-actor v2-sep-actor--left${isPlayerSpeaking ? ' v2-sep-actor--speaking' : ' v2-sep-actor--listening'}`}
              >
                {isPlayerSpeaking && moodStickerPath && !awaitingChoice && (
                  <img
                    key={`l-emote-${lineIdx}-${mood}`}
                    src={assetUrl(moodStickerPath)}
                    alt=""
                    className="v2-sep-emote v2-sep-emote--left"
                  />
                )}
                <img
                  src={assetUrl(playerPortraitPath)}
                  alt=""
                  className="v2-sep-actor-img v2-sep-actor-img--player"
                  data-testid={isPlayerSpeaking ? 'v2-sep-portrait' : undefined}
                />
                <img
                  src={assetUrl(starterSpritePath)}
                  alt=""
                  className="v2-sep-companion-img"
                />
              </div>

              {/* Right Actor Slot: Co-Star NPC at IDENTICAL chibi scale */}
              {rightNpcPortraitPath && (
                <div
                  key={`r-actor-${rightNpcPortraitPath}-${!isPlayerSpeaking ? `${lineIdx}-${mood}` : 'idle'}`}
                  className={`v2-sep-actor v2-sep-actor--right${!isPlayerSpeaking ? ` v2-sep-actor--speaking v2-sep-mood--${mood}` : ' v2-sep-actor--listening'}`}
                >
                  {!isPlayerSpeaking && moodStickerPath && !awaitingChoice && (
                    <img
                      key={`r-emote-${lineIdx}-${mood}`}
                      src={assetUrl(moodStickerPath)}
                      alt=""
                      className="v2-sep-emote v2-sep-emote--right"
                    />
                  )}
                  <img
                    src={assetUrl(rightNpcPortraitPath)}
                    alt=""
                    className="v2-sep-actor-img v2-sep-actor-img--npc"
                    data-testid={!isPlayerSpeaking ? 'v2-sep-portrait' : undefined}
                  />
                </div>
              )}
            </div>
          )}

          {/* Shot 3: Opposing-Tilt Personality-Colored Branching Choice Bubbles */}
          {awaitingChoice && (
            <div
              className="v2-sep-choices"
              data-testid="v2-sep-choices"
              role="group"
              aria-label="剧情回应选项"
            >
              {pendingChoices.map((choice, idx) => {
                const isFire = idx % 2 === 0;
                const choiceBg = isFire
                  ? './assets/v2/story/story_choice_fire.png'
                  : './assets/v2/story/story_choice_sky.png';
                return (
                  <div
                    key={choice.id}
                    className={`v2-sep-choice-wrap ${isFire ? 'v2-sep-choice-wrap--fire' : 'v2-sep-choice-wrap--sky'}`}
                  >
                    <button
                      type="button"
                      className={`v2-sep-choice-btn ${isFire ? 'v2-sep-choice-btn--fire' : 'v2-sep-choice-btn--sky'}`}
                      data-testid={`v2-sep-choice-${choice.id}`}
                      onClick={() => handlePickChoice(choice)}
                    >
                      <img
                        src={assetUrl(choiceBg)}
                        alt=""
                        className="v2-sep-choice-bg"
                        aria-hidden="true"
                      />
                      <span className="v2-sep-choice-label">{choice.label}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Warm Ivory-Cream Comic Speech Bubble (`L > 0.94`, ZERO manual copy!) */}
          <div className="v2-sep-dlg-layer">
            <div className="v2-sep-stage">
              {tailDirection !== 'none' && (
                <img
                  src={assetUrl('./assets/v2/story/bubble_tail_cream.png')}
                  alt=""
                  className={`v2-sep-tail v2-sep-tail--${tailDirection}`}
                  aria-hidden="true"
                />
              )}

              <div
                className={`v2-sep-nameplate v2-sep-nameplate--${tailDirection === 'right' ? 'right' : 'left'}`}
                data-testid="v2-sep-speaker"
              >
                <img
                  src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
                  alt=""
                  className="v2-sep-nameplate-bg"
                  aria-hidden="true"
                />
                <span className="v2-sep-speaker-text">
                  {speakerName}
                  {speakerTitle ? (
                    <span className="v2-sep-speaker-title"> · {speakerTitle}</span>
                  ) : null}
                </span>
              </div>

              <button
                type="button"
                className="v2-sep-box"
                data-testid="v2-sep-box"
                aria-disabled={awaitingChoice}
                onClick={handleAdvance}
              >
                <img
                  src={assetUrl('./assets/v2/story/story_bubble_frame.png')}
                  alt=""
                  className="v2-sep-box-bg"
                  aria-hidden="true"
                />
                <div className="v2-sep-body">
                  <p className="v2-sep-text" data-testid="v2-sep-text">
                    {visibleText}
                    {hiddenText ? (
                      <span className="v2-sep-char-hidden" aria-hidden="true">
                        {hiddenText}
                      </span>
                    ) : null}
                  </p>
                  {!awaitingChoice && !isTyping && (
                    <span
                      className="v2-sep-caret"
                      data-testid="v2-sep-caret"
                      aria-hidden="true"
                    >
                      ▾
                    </span>
                  )}
                </div>
              </button>
            </div>
          </div>
        </>
      )}

      {/* ==================== SHOT 4: HOT-BLOODED DIAGONAL MANGA VS CUT-IN ==================== */}
      {phase === 'battle_prompt' && battleHook && (
        <div className="v2-sep-vs" data-testid="v2-sep-battle-prompt">
          <img
            src={assetUrl('./assets/v2/story/vs_split_bg.jpg')}
            alt=""
            className="v2-sep-vs-bg"
            aria-hidden="true"
          />
          <img
            src={assetUrl(backdropPath)}
            alt=""
            className="v2-sep-vs-arena-echo"
            aria-hidden="true"
          />

          {/* Quiet Top-Left Escape Hatch + Top-Right Close */}
          <div className="v2-sep-vs-top">
            <button
              type="button"
              className="v2-sep-vs-skip"
              data-testid="v2-sep-skip-battle"
              onClick={onClose}
            >
              <img
                src={assetUrl('./assets/v2/story/story_episode_ticket.png')}
                alt=""
                className="v2-sep-ticket-bg"
                aria-hidden="true"
              />
              <span className="v2-sep-vs-skip-label">先跳过</span>
            </button>

            <button
              type="button"
              className="v2-sep-close-btn"
              data-testid="v2-sep-close"
              aria-label="退出剧情剧场"
              onClick={onClose}
            >
              <img
                src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
                alt=""
                className="v2-sep-close-img"
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Left Diagonal Wedge Cast (Player + Starter facing right, cleanly framed above bottom banner!) */}
          <div className="v2-sep-vs-side v2-sep-vs-side--left" aria-hidden="true">
            <img
              src={assetUrl(playerPortraitPath)}
              alt=""
              className="v2-sep-vs-hero"
            />
            <img
              src={assetUrl(starterSpritePath)}
              alt=""
              className={`v2-sep-vs-pet v2-sep-vs-pet--left${flipStarterLeft ? ' v2-sep-vs-flip' : ''}`}
            />
          </div>

          {/* Right Diagonal Wedge Cast (Balanced 2v2: Ace Spirit facing left + Opponent NPC!) */}
          <div className="v2-sep-vs-side v2-sep-vs-side--right" aria-hidden="true">
            {opponentAceSpritePath && (
              <img
                src={assetUrl(opponentAceSpritePath)}
                alt=""
                className={`v2-sep-vs-pet v2-sep-vs-pet--right${flipAceRight ? ' v2-sep-vs-flip' : ''}`}
              />
            )}
            {opponentPortraitPath && (
              <img
                src={assetUrl(opponentPortraitPath)}
                alt=""
                className="v2-sep-vs-rival"
                data-testid="v2-sep-vs-opponent-img"
              />
            )}
          </div>

          {/* Center Sculpted Comic VS Impact Emblem */}
          <img
            src={assetUrl('./assets/v2/story/vs_emblem.png')}
            alt="VS"
            className="v2-sep-vs-emblem"
          />

          {/* Matched High-Contrast Slanted Nameplate Banners */}
          <div className="v2-sep-vs-banner v2-sep-vs-banner--left">
            <img
              src={assetUrl('./assets/v2/story/vs_banner_left.png')}
              alt=""
              className="v2-sep-vs-banner-bg"
              aria-hidden="true"
            />
            <span className="v2-sep-vs-banner-text">{playerName}</span>
          </div>

          <div className="v2-sep-vs-banner v2-sep-vs-banner--right">
            <img
              src={assetUrl('./assets/v2/story/vs_banner_right.png')}
              alt=""
              className="v2-sep-vs-banner-bg"
              aria-hidden="true"
            />
            <span className="v2-sep-vs-banner-text" data-testid="v2-sep-vs-opponent-name">
              {battleHook.label.replace(/(?:考核战|挑战战|决战|对战)$/, '').trim().length <= 5
                ? `${battleHook.label.replace(/(?:考核战|挑战战|决战|对战)$/, '').trim()} · ${battleHook.opponentName}`
                : battleHook.opponentName}
            </span>
          </div>

          {/* Punchy Tilted Sunny Amber Battle Launch Trigger */}
          <button
            type="button"
            className="v2-sep-vs-start"
            data-testid="v2-sep-start-battle"
            onClick={() => {
              try {
                audio.playSfx('badge');
              } catch {
                // ignore
              }
              onStartStoryBattle(episode);
            }}
          >
            <img
              src={assetUrl('./assets/v2/story/story_cta_amber.png')}
              alt=""
              className="v2-sep-choice-bg"
              aria-hidden="true"
            />
            <span className="v2-sep-vs-start-label">开战！</span>
          </button>
        </div>
      )}

      {/* ==================== EPISODE COMPLETION OVERLAY (SUNNY VARIANT) ==================== */}
      {phase === 'complete' && rewardPayload && (
        <RewardCelebrationV2
          reward={rewardPayload}
          reducedMotion={reducedMotion}
          variant="sunny"
          primaryLabel={nextEpisode ? `下一集 · ${nextEpisode.label}` : '返回冒险'}
          secondaryAction={
            nextEpisode
              ? {
                  label: '返回冒险',
                  testId: 'v2-sep-return-overworld',
                  onSelect: onClose,
                }
              : undefined
          }
          onDismiss={nextEpisode ? () => onSelectEpisode(nextEpisode.id) : onClose}
        />
      )}
    </div>
  );
};

export default StoryEpisodePlayerV2;
