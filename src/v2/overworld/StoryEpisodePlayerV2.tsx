/**
 * Clean-Room V2 3.3 Full-Bleed Main-Story Episode Theater (`StoryEpisodePlayerV2.tsx`).
 *
 * Plays all 90 episodes from `src/data/storyEpisodes.ts` (32 playable + 58 preview):
 *   - Full-bleed inset-aware scenic backdrop with subtle Ken-Burns drift (paused in reducedMotion)
 *   - Narrator center-band framing (no empty portrait gutter or phantom actor)
 *   - Grounded character portraits across all 15 `npcKey` values (HD 2013 V2 remasters for Xiaowu
 *     & Jenny, chosen Boy/Girl V2 trainer for `player`, graceful omission when `npcKey` is unset)
 *   - All 5 mood entry kinetics (`excited`, `happy`, `normal`, `serious`, `shock`)
 *   - Live branching dialogue choices rendered via sculpted `dialogue_choice_btn.png` plaques,
 *     splicing `replyLines` immediately into the queue and persisting `flag -> value`
 *   - Duel-hook interlude launching live `BattleV2` (with optional skip escape hatch) plus
 *     automatic `postBattleDialogue` playback when returning victorious
 *   - Idempotent first-clear reward overlay reusing `RewardCelebrationV2` + `下一集` chaining
 *   - LIFO ESC hatch at priority 84 (yields to `RewardCelebrationV2` at 86)
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  StoryDialogueChoice,
  StoryDialogueLine,
  StoryEpisode,
} from '../../../shared/protocol.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import {
  RewardCelebrationV2,
  type RewardCelebrationPayload,
  type RewardGrantItem,
} from './RewardCelebrationV2.tsx';
import {
  getV2NextSequentialEpisode,
  resolveStoryBackdrop,
  resolveStoryMusicTrack,
  resolveStoryPortrait,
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
  reducedMotion: boolean;
  battleAlreadyWon: boolean;
  entryMode?: StoryPlayerEntryMode;
  onRecordChoice: (flag: string, value: string) => void;
  onStartStoryBattle: (episode: StoryEpisode) => void;
  onCompleteEpisode: (episodeId: string) => V2StoryCompletionResult;
  onSelectEpisode: (nextEpisodeId: string) => void;
  onClose: () => void;
}

const BATTLE_KIND_RIBBON: Record<'gym' | 'boss' | 'rival' | 'wild', string> = {
  gym: '道馆考核',
  boss: '传说对决',
  rival: '宿命切磋',
  wild: '剧情遭遇',
};

function wrapLines(prefix: string, lines: readonly StoryDialogueLine[]): QueuedDialogueItem[] {
  return lines.map((line, idx) => ({
    uid: `${prefix}-${idx}`,
    line,
  }));
}

function buildCompletionPayload(
  episode: StoryEpisode,
  result: V2StoryCompletionResult,
): RewardCelebrationPayload {
  if (result.isPreview) {
    return {
      heading: '剧情预览结束',
      subtitle: `${episode.label} · ${episode.title} · 完整演出与对战将在后续章节更新`,
      items: [{ kind: 'gift', label: '抢先预告', amountText: '敬请期待' }],
    };
  }

  if (!result.firstClear) {
    return {
      heading: '重温完成',
      subtitle: `${episode.label} · ${episode.title}（首通奖励已领取，不重复发放）`,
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
  if (subParts.length === 0) subParts.push(`${episode.label} · ${episode.title} 已通关！`);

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

  // Trigger completion immediately when entering straight into complete state (e.g. post-victory with no epilogue lines)
  useEffect(() => {
    if (phase === 'complete' && !completedRef.current) {
      finalizeEpisode();
    }
  }, [phase, finalizeEpisode]);

  // Ambient BGM matched to the episode backdrop map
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

  // Smooth typewriter reveal for each line
  useEffect(() => {
    if (phase !== 'dialogue' && phase !== 'post_battle') return undefined;
    if (reducedMotion) {
      setVisibleChars(fullText.length);
      return undefined;
    }
    setVisibleChars(0);
    let count = 0;
    const timer = window.setInterval(() => {
      count += 2;
      if (count >= fullText.length) {
        setVisibleChars(fullText.length);
        window.clearInterval(timer);
      } else {
        setVisibleChars(count);
      }
    }, 20);
    return () => window.clearInterval(timer);
  }, [phase, currentItem?.uid, fullText, reducedMotion]);

  const isTyping = (phase === 'dialogue' || phase === 'post_battle') && visibleChars < fullText.length;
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
  }, [battleAlreadyWon, episode.id, episode.playable, finalizeEpisode, needsBattleHook, phase, postBattleLines]);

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
  }, [awaitingChoice, finishCurrentDialogueBlock, fullText.length, isTyping, lineIdx, phase, queue.length]);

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
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === ' ' || ev.key === 'Enter') {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON') return;
        ev.preventDefault();
        handleAdvance();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAdvance, phase]);

  const backdropPath = resolveStoryBackdrop(episode.mapId);
  const isNarrator = currentLine?.npcKey === 'narrator';
  const portraitPath = currentLine
    ? resolveStoryPortrait(currentLine.npcKey, playerGender)
    : null;
  const mood = currentLine?.mood ?? 'normal';
  const speakerName = currentLine
    ? currentLine.npcKey === 'player'
      ? playerName
      : currentLine.speaker
    : '';
  const speakerTitle = stripSpeakerAngleBrackets(currentLine?.speakerTitle);

  const battleHook = episode.battleHook ?? null;
  const opponentPortraitPath = battleHook?.npcKey
    ? resolveStoryPortrait(battleHook.npcKey, playerGender)
    : null;
  const nextEpisode = useMemo(() => getV2NextSequentialEpisode(episode.id), [episode.id]);
  const rewardPayload = useMemo(
    () => (completionResult ? buildCompletionPayload(episode, completionResult) : null),
    [completionResult, episode],
  );

  const isInDialogue = (phase === 'dialogue' || phase === 'post_battle') && currentLine !== null;
  const hasPortrait = Boolean(isInDialogue && !isNarrator && portraitPath);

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
      {/* Full-bleed atmospheric scenic backdrop */}
      <img
        src={assetUrl(backdropPath)}
        alt={episode.title}
        className="v2-sep-bg"
        onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
      />
      <div className="v2-sep-vignette-top" aria-hidden="true" />
      <div className="v2-sep-vignette-bottom" aria-hidden="true" />

      {/* Minimal floating top cinema header */}
      <header className="v2-sep-header">
        <div className="v2-sep-heading">
          <span className="v2-sep-kicker">
            {episode.label}
            {!episode.playable ? ' · 抢先预览' : phase === 'post_battle' ? ' · 战后尾声' : ''}
          </span>
          <h1 className="v2-sep-title">{episode.title}</h1>
          {isInDialogue && (
            <span className="v2-sep-counter" data-testid="v2-sep-counter">
              {lineIdx + 1} / {queue.length}
            </span>
          )}
        </div>

        <div className="v2-sep-controls">
          {isInDialogue && (
            <button
              type="button"
              className="v2-sep-skip-btn"
              data-testid="v2-sep-skip"
              onClick={handleSkipEpisode}
            >
              {phase === 'dialogue' && needsBattleHook ? '跳至对战' : '跳过本集'}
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

      {/* Active visual-novel dialogue band */}
      {isInDialogue && currentLine && (
        <div className="v2-sep-dlg-layer">
          {awaitingChoice && (
            <div className="v2-sep-choices" data-testid="v2-sep-choices" role="group" aria-label="剧情回应选项">
              {pendingChoices.map((choice) => (
                <button
                  key={choice.id}
                  type="button"
                  className="v2-sep-choice-btn"
                  data-testid={`v2-sep-choice-${choice.id}`}
                  onClick={() => handlePickChoice(choice)}
                >
                  <img
                    src={assetUrl('./assets/v2/overworld/dialogue_choice_btn.png')}
                    alt=""
                    className="v2-sep-choice-bg"
                    aria-hidden="true"
                  />
                  <span className="v2-sep-choice-copy">
                    <span className="v2-sep-choice-label">{choice.label}</span>
                    {choice.sublabel && (
                      <span className="v2-sep-choice-sub">{choice.sublabel}</span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div
            className={`v2-sep-stage${hasPortrait ? ' v2-sep-stage--portrait' : ' v2-sep-stage--wide'}${isNarrator ? ' v2-sep-stage--narrator' : ''}`}
          >
            {hasPortrait && portraitPath && (
              <div
                key={`${phase}-${lineIdx}-${currentLine.npcKey}-${mood}`}
                className={`v2-sep-portrait-clip v2-sep-mood--${mood}`}
                aria-hidden="true"
              >
                <img
                  src={assetUrl(portraitPath)}
                  alt=""
                  className="v2-sep-portrait-img"
                  data-testid="v2-sep-portrait"
                />
              </div>
            )}

            <div className="v2-sep-nameplate" data-testid="v2-sep-speaker">
              <img
                src={assetUrl('./assets/v2/overworld/dialogue_nameplate_v2.png')}
                alt=""
                className="v2-sep-nameplate-bg"
                aria-hidden="true"
              />
              <span className="v2-sep-speaker-text">
                {isNarrator ? '旁白' : speakerName}
                {!isNarrator && speakerTitle ? (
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
                src={assetUrl('./assets/v2/overworld/dialogue_box_v2.png')}
                alt=""
                className="v2-sep-box-bg"
                aria-hidden="true"
              />
              <div className="v2-sep-body">
                <p className="v2-sep-text" data-testid="v2-sep-text">
                  {fullText.slice(0, visibleChars)}
                </p>
                <div className="v2-sep-footer">
                  <span className="v2-sep-hint">
                    {awaitingChoice ? '请选择你的回应' : '空格 / 回车 / 点击继续'}
                  </span>
                  <span className={`v2-sep-continue${awaitingChoice ? ' v2-sep-continue--wait' : ''}`}>
                    {isTyping
                      ? '快进显示'
                      : awaitingChoice
                        ? '等待选择'
                        : lineIdx < queue.length - 1
                          ? '继续 ▾'
                          : phase === 'dialogue' && needsBattleHook
                            ? '迎战对手 ▾'
                            : '完结本集 ▾'}
                  </span>
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Duel hook interlude launching live BattleV2 */}
      {phase === 'battle_prompt' && battleHook && (
        <div className="v2-sep-duel-layer" data-testid="v2-sep-battle-prompt">
          <div className="v2-sep-duel-card">
            <img
              src={assetUrl('./assets/v2/overworld/hud_drawer_panel.png')}
              alt=""
              className="v2-sep-duel-bg"
              aria-hidden="true"
            />
            <div className="v2-sep-duel-ribbon">
              <img
                src={assetUrl('./assets/v2/overworld/dialogue_nameplate_v2.png')}
                alt=""
                className="v2-sep-nameplate-bg"
                aria-hidden="true"
              />
              <span className="v2-sep-speaker-text">{BATTLE_KIND_RIBBON[battleHook.kind]}</span>
            </div>

            <div className={`v2-sep-duel-content${opponentPortraitPath ? '' : ' v2-sep-duel-content--solo'}`}>
              {opponentPortraitPath && (
                <div className="v2-sep-duel-actor" aria-hidden="true">
                  <span className="v2-sep-duel-shadow" />
                  <img
                    src={assetUrl(opponentPortraitPath)}
                    alt=""
                    className="v2-sep-duel-portrait"
                  />
                </div>
              )}

              <div className="v2-sep-duel-info">
                <span className="v2-sep-duel-kicker">{battleHook.label}</span>
                <h2 className="v2-sep-duel-opponent">{battleHook.opponentName}</h2>
                <p className="v2-sep-duel-meta">
                  推荐 Lv.{battleHook.recommendedLevel ?? 10} · {battleHook.team.length} 只参战精灵
                  {battleHook.forbidItemsAndRun ? ' · 禁用道具' : ''}
                </p>

                <div className="v2-sep-duel-actions">
                  <button
                    type="button"
                    className="v2-sep-duel-start"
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
                      src={assetUrl('./assets/v2/overworld/dialogue_choice_btn.png')}
                      alt=""
                      className="v2-sep-choice-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-sep-duel-start-label">开始剧情对战</span>
                  </button>

                  <button
                    type="button"
                    className="v2-sep-duel-skip"
                    data-testid="v2-sep-skip-battle"
                    onClick={finalizeEpisode}
                  >
                    跳过对战完结本集
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Episode completion overlay reusing RewardCelebrationV2 */}
      {phase === 'complete' && rewardPayload && (
        <RewardCelebrationV2
          reward={rewardPayload}
          reducedMotion={reducedMotion}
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
