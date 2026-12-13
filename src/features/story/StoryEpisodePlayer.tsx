import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  StoryBattleHook,
  StoryDialogueChoice,
  StoryDialogueLine,
  StoryEpisode,
  StoryProgressState,
  StoryReward,
} from '../../../shared/protocol.ts';
import { STORY_CHAPTER_BY_NUMBER, STORY_EPISODES } from '../../data/storyEpisodes.ts';
import { audio } from '../../engine/audio.ts';
import {
  PearlDot,
  StampBadge,
  resolveHeroCostumeSprite,
} from '../../components/FlashChrome.tsx';
import { HandPaintedIcon, SpriteBallIcon } from '../../components/Icons.tsx';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import {
  isEpisodeCompleted,
  isEpisodeRewardClaimed,
  isStoryBattleWon,
  normalizeStoryProgress,
} from '../../engine/storyProgress.ts';
import {
  MOOD_META,
  StoryBadgeMedal,
  StoryGlyph,
  StoryGuestMedallion,
  StoryItemIcon,
  StoryMoodChip,
  StoryMousePrompt,
  StorySparkleStar,
  StorySpriteThumb,
  formatEpisodeNumberLabel,
  formatStoryItemName,
  getBattleKindLabel,
  getEpisodeBackdropFallback,
  getEpisodeBackdropImage,
  getSpeciesDisplayName,
  getSpeciesTypes,
  getStoryStageBackdrop,
} from './storyVisuals.tsx';
import '../../styles/story-ghibli.css';

export type StoryPlayerPhase =
  | 'intro'
  | 'dialogue'
  | 'battle'
  | 'post_battle'
  | 'reward'
  | 'preview_end';

interface BacklogEntry {
  key: string;
  speaker: string;
  speakerTitle?: string;
  mood?: StoryDialogueLine['mood'];
  text: string;
  isChoice?: boolean;
  isNarrator?: boolean;
}

interface StageActor {
  actorId: string;
  displayName: string;
  speakerRaw: string;
  speakerTitle?: string;
  npcKey?: StoryDialogueLine['npcKey'];
  isHero: boolean;
  portraitSrc: string | null;
  portraitKey: string;
}

export interface StoryEpisodePlayerProps {
  /** Episode to play, replay, or preview. */
  episode: StoryEpisode;
  /** Optional saved story progress used to infer replay / reward-claimed / battle-won states. */
  progress?: StoryProgressState;
  /** Explicit replay mode override (defaults to `isEpisodeCompleted(progress, episode.id)`). */
  replayMode?: boolean;
  /** Set true when returning after winning `episode.battleHook` to resume post-battle lines & reward. */
  battleWon?: boolean;
  /** Optional explicit initial phase override (e.g. `'post_battle'` after battle victory). */
  initialPhase?: StoryPlayerPhase;
  /** Player display name used when `npcKey === 'player'`. */
  playerName?: string;
  /** Player avatar gender (`'M' | 'F'`). */
  playerGender?: 'M' | 'F';
  /** Equipped costume ID for live hero portrait rendering. */
  heroCostumeId?: string | null;
  /** Close player / return to world or log modal. */
  onClose: () => void;
  /** Optional callback to jump back directly to the chapter directory modal. */
  onReturnToLog?: () => void;
  /** Invoked when player picks an interactive dialogue choice. */
  onChoice?: (choice: StoryDialogueChoice, episode: StoryEpisode) => void;
  /** Invoked when player clicks the battle trigger card button. */
  onTriggerBattle?: (battleHook: StoryBattleHook, episode: StoryEpisode) => void;
  /** Invoked ONCE on first reward claim; suppressed in replay / already-claimed mode. */
  onClaimReward?: (reward: StoryReward, episode: StoryEpisode) => void;
  /** Invoked when a playable episode is finished (even in replay, if parent wants to refresh state). */
  onCompleteEpisode?: (episode: StoryEpisode, opts: { isReplay: boolean }) => void;
  /** Optional jump directly to the next episode from the summary screen. */
  onSelectEpisode?: (nextEpisode: StoryEpisode, mode: 'play' | 'replay' | 'preview') => void;
}

const CHAR_INTERVAL_MS = 18;
const CHOICE_LETTERS = ['A', 'B', 'C', 'D'] as const;

/** Deterministic floating sunlit golden dust motes (no Math.random during render). */
const GOLDEN_MOTES: ReadonlyArray<{
  left: string;
  bottom: string;
  size: number;
  duration: string;
  delay: string;
}> = [
  { left: '8%', bottom: '28%', size: 8, duration: '7.4s', delay: '0s' },
  { left: '16%', bottom: '46%', size: 6, duration: '9.2s', delay: '-2.1s' },
  { left: '25%', bottom: '22%', size: 10, duration: '8.5s', delay: '-4.4s' },
  { left: '34%', bottom: '58%', size: 5, duration: '10.6s', delay: '-1.3s' },
  { left: '43%', bottom: '32%', size: 7, duration: '7.8s', delay: '-5.6s' },
  { left: '54%', bottom: '42%', size: 9, duration: '9.6s', delay: '-3.0s' },
  { left: '63%', bottom: '26%', size: 6, duration: '8.1s', delay: '-6.2s' },
  { left: '72%', bottom: '54%', size: 8, duration: '10.1s', delay: '-0.9s' },
  { left: '81%', bottom: '36%', size: 7, duration: '7.5s', delay: '-3.8s' },
  { left: '90%', bottom: '48%', size: 10, duration: '9.4s', delay: '-2.5s' },
  { left: '20%', bottom: '68%', size: 6, duration: '11.2s', delay: '-5.1s' },
  { left: '68%', bottom: '66%', size: 5, duration: '10.8s', delay: '-1.8s' },
];

/** Deterministic golden starlight sparkles framing the victory celebration cabinet. */
const CLEAR_SPARKLES: ReadonlyArray<{
  left: string;
  top: string;
  size: number;
  duration: string;
  delay: string;
}> = [
  { left: '9%', top: '18%', size: 22, duration: '2.6s', delay: '0s' },
  { left: '16%', top: '76%', size: 16, duration: '3.1s', delay: '-0.8s' },
  { left: '24%', top: '10%', size: 15, duration: '2.9s', delay: '-1.5s' },
  { left: '76%', top: '11%', size: 18, duration: '2.7s', delay: '-0.4s' },
  { left: '89%', top: '20%', size: 24, duration: '3.2s', delay: '-1.9s' },
  { left: '92%', top: '54%', size: 16, duration: '2.5s', delay: '-1.1s' },
  { left: '85%', top: '80%', size: 20, duration: '3.0s', delay: '-0.6s' },
  { left: '8%', top: '52%', size: 17, duration: '2.8s', delay: '-2.1s' },
  { left: '36%', top: '8%', size: 13, duration: '2.4s', delay: '-1.3s' },
  { left: '64%', top: '8%', size: 14, duration: '2.9s', delay: '-0.2s' },
];

function resolveInitialPhase(
  episode: StoryEpisode,
  explicit: StoryPlayerPhase | undefined,
  battleWonNow: boolean,
  isReplay: boolean,
): StoryPlayerPhase {
  if (explicit) return explicit;
  if (episode.playable && battleWonNow && !isReplay && episode.battleHook) {
    return episode.postBattleDialogue && episode.postBattleDialogue.length > 0
      ? 'post_battle'
      : 'reward';
  }
  return 'intro';
}

function buildStageActor(
  line: StoryDialogueLine,
  playerName: string | undefined,
  playerGender: 'M' | 'F',
  heroCostumeId: string | null | undefined,
): StageActor | null {
  if (line.npcKey === 'narrator') return null;
  const isHero = line.npcKey === 'player';
  const hasRealNpcKey = Boolean(line.npcKey && line.npcKey !== 'player');
  const rawPortraitPath = isHero
    ? resolveHeroCostumeSprite(playerGender === 'F' ? 'girl' : 'boy', heroCostumeId)
    : hasRealNpcKey && line.npcKey
      ? `./assets/npcs/${line.npcKey}.png`
      : null;

  return {
    actorId: isHero
      ? '__player__'
      : hasRealNpcKey && line.npcKey
        ? `npc:${line.npcKey}`
        : `guest:${line.speaker}`,
    displayName: isHero && playerName ? playerName : line.speaker,
    speakerRaw: line.speaker,
    speakerTitle: line.speakerTitle,
    npcKey: line.npcKey,
    isHero,
    portraitSrc: rawPortraitPath ? assetUrl(rawPortraitPath) : null,
    portraitKey: rawPortraitPath ?? `guest:${line.speaker}`,
  };
}

export const StoryEpisodePlayer: React.FC<StoryEpisodePlayerProps> = ({
  episode,
  progress: rawProgress,
  replayMode,
  battleWon: battleWonProp,
  initialPhase,
  playerName,
  playerGender = 'M',
  heroCostumeId,
  onClose,
  onReturnToLog,
  onChoice,
  onTriggerBattle,
  onClaimReward,
  onCompleteEpisode,
  onSelectEpisode,
}) => {
  const progress = useMemo(
    () => (rawProgress ? normalizeStoryProgress(rawProgress) : null),
    [rawProgress],
  );

  const isPreview = !episode.playable;
  const isCompletedInSave = progress ? isEpisodeCompleted(progress, episode.id) : false;
  const rewardClaimedInSave = progress ? isEpisodeRewardClaimed(progress, episode.id) : false;
  const isBattleWonInSave = progress ? isStoryBattleWon(progress, episode.id) : false;

  const [claimedThisSession, setClaimedThisSession] = useState(false);
  const [completedThisSession, setCompletedThisSession] = useState(false);
  const isReplay = replayMode ?? (isCompletedInSave && !completedThisSession);
  const effectiveBattleWon = Boolean(battleWonProp || (!isReplay && isBattleWonInSave));

  const [phase, setPhase] = useState<StoryPlayerPhase>(() =>
    resolveInitialPhase(episode, initialPhase, effectiveBattleWon, isReplay),
  );
  const [queue, setQueue] = useState<StoryDialogueLine[]>(() =>
    phase === 'post_battle' ? [...(episode.postBattleDialogue ?? [])] : [...episode.dialogue],
  );
  const [lineIndex, setLineIndex] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const [showBacklog, setShowBacklog] = useState(false);
  const [backlog, setBacklog] = useState<BacklogEntry[]>([]);
  const [stageSeats, setStageSeats] = useState<{
    left: StageActor | null;
    right: StageActor | null;
  }>({ left: null, right: null });
  const [failedPortraits, setFailedPortraits] = useState<Record<string, true>>({});
  const [opponentImgFailed, setOpponentImgFailed] = useState(false);
  const [heroClearImgFailed, setHeroClearImgFailed] = useState(false);
  const [bgStage, setBgStage] = useState<'primary' | 'fallback' | 'hidden'>('primary');

  const claimedRef = useRef(false);
  const completedRef = useRef(false);
  const rewardFanfarePlayedRef = useRef(false);
  const lastLoggedKeyRef = useRef<string>('');
  const backlogEndRef = useRef<HTMLDivElement | null>(null);
  const prevBattleWonRef = useRef(effectiveBattleWon);

  // Play soft opening sound on mount
  useEffect(() => {
    audio.playSfx('uiOpen');
  }, []);

  // Reset hero clear portrait fallback if costume or gender changes
  useEffect(() => {
    setHeroClearImgFailed(false);
  }, [heroCostumeId, playerGender]);

  // Reset cleanly when switching to a different episode
  useEffect(() => {
    const startPhase = resolveInitialPhase(episode, initialPhase, effectiveBattleWon, isReplay);
    setPhase(startPhase);
    setQueue(
      startPhase === 'post_battle'
        ? [...(episode.postBattleDialogue ?? [])]
        : [...episode.dialogue],
    );
    setLineIndex(0);
    setCharCount(0);
    setAutoPlay(false);
    setConfirmExit(false);
    setShowBacklog(false);
    setBacklog([]);
    setStageSeats({ left: null, right: null });
    setOpponentImgFailed(false);
    setHeroClearImgFailed(false);
    setBgStage('primary');
    setClaimedThisSession(false);
    setCompletedThisSession(false);
    claimedRef.current = false;
    completedRef.current = false;
    rewardFanfarePlayedRef.current = false;
    lastLoggedKeyRef.current = '';
    prevBattleWonRef.current = effectiveBattleWon;
  }, [episode.id]);

  // Trigger celebratory victory fanfare the instant the clear screen appears (non-replay first clear)
  useEffect(() => {
    if (
      phase === 'reward' &&
      !isPreview &&
      !isReplay &&
      !rewardClaimedInSave &&
      !rewardFanfarePlayedRef.current
    ) {
      rewardFanfarePlayedRef.current = true;
      audio.playSfx('victoryFanfare');
    }
  }, [isPreview, isReplay, phase, rewardClaimedInSave]);

  // Resume smoothly if battleWon flips true while waiting on battle trigger card
  useEffect(() => {
    const justWon = !prevBattleWonRef.current && effectiveBattleWon;
    prevBattleWonRef.current = effectiveBattleWon;
    if (justWon && phase === 'battle') {
      const postLines = episode.postBattleDialogue ?? [];
      setStageSeats({ left: null, right: null });
      if (postLines.length > 0) {
        setPhase('post_battle');
        setQueue([...postLines]);
        setLineIndex(0);
        setCharCount(0);
      } else {
        setPhase('reward');
      }
    }
  }, [effectiveBattleWon, episode.postBattleDialogue, phase]);

  const isDialoguePhase = phase === 'dialogue' || phase === 'post_battle';
  const currentLine = isDialoguePhase ? queue[lineIndex] : undefined;
  const plainText = currentLine?.text ?? '';
  const isTyping = isDialoguePhase && charCount < plainText.length;
  const choices = currentLine?.choices ?? [];
  const hasChoices = choices.length > 0;
  const showChoices = isDialoguePhase && hasChoices && !isTyping;

  const activeActor = useMemo(
    () =>
      currentLine
        ? buildStageActor(currentLine, playerName, playerGender, heroCostumeId)
        : null,
    [currentLine, heroCostumeId, playerGender, playerName],
  );

  // Update dual-seat visual-novel stage memory so listener softly dims & steps back
  useEffect(() => {
    if (!isDialoguePhase || !activeActor) return;
    setStageSeats((prev) => {
      if (activeActor.isHero) {
        return {
          left: activeActor,
          right: prev.right?.actorId === activeActor.actorId ? null : prev.right,
        };
      }
      if (prev.left?.actorId === activeActor.actorId) {
        return { ...prev, left: activeActor };
      }
      if (prev.right?.actorId === activeActor.actorId) {
        return { ...prev, right: activeActor };
      }
      if (!prev.right) {
        return { ...prev, right: activeActor };
      }
      if (!prev.left) {
        return { left: prev.right, right: activeActor };
      }
      if (prev.left.isHero) {
        return { left: prev.left, right: activeActor };
      }
      return { left: prev.right, right: activeActor };
    });
  }, [activeActor, isDialoguePhase]);

  // Append newly reached lines to the dialogue backlog
  useEffect(() => {
    if (!isDialoguePhase || !currentLine) return;
    const key = `${phase}:${lineIndex}:${currentLine.speaker}:${currentLine.text.slice(0, 16)}`;
    if (lastLoggedKeyRef.current === key) return;
    lastLoggedKeyRef.current = key;
    const isHero = currentLine.npcKey === 'player';
    const isNarr = currentLine.npcKey === 'narrator';
    setBacklog((prev) => [
      ...prev,
      {
        key: `${key}:${prev.length}`,
        speaker: isHero && playerName ? playerName : currentLine.speaker,
        speakerTitle: currentLine.speakerTitle,
        mood: currentLine.mood,
        text: currentLine.text,
        isNarrator: isNarr,
      },
    ]);
  }, [currentLine, isDialoguePhase, lineIndex, phase, playerName]);

  // Scroll backlog notebook to latest entry when opened
  useEffect(() => {
    if (showBacklog) {
      backlogEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [showBacklog, backlog.length]);

  // Pause auto-play when leaving dialogue
  useEffect(() => {
    if (!isDialoguePhase && autoPlay) {
      setAutoPlay(false);
    }
  }, [autoPlay, isDialoguePhase]);

  // Typewriter ticker
  useEffect(() => {
    if (!isDialoguePhase || !currentLine || charCount >= plainText.length) return;
    const timer = window.setTimeout(() => {
      setCharCount((c) => Math.min(plainText.length, c + 1));
    }, CHAR_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [charCount, currentLine, isDialoguePhase, plainText.length]);

  const enterAfterIntroDialogue = useCallback(() => {
    setAutoPlay(false);
    setConfirmExit(false);
    if (isPreview) {
      setPhase('preview_end');
      return;
    }
    if (episode.battleHook) {
      if (effectiveBattleWon && !isReplay) {
        const post = episode.postBattleDialogue ?? [];
        if (post.length > 0) {
          setStageSeats({ left: null, right: null });
          setPhase('post_battle');
          setQueue([...post]);
          setLineIndex(0);
          setCharCount(0);
        } else {
          setPhase('reward');
        }
      } else {
        setPhase('battle');
      }
      return;
    }
    const post = episode.postBattleDialogue ?? [];
    if (post.length > 0) {
      setStageSeats({ left: null, right: null });
      setPhase('post_battle');
      setQueue([...post]);
      setLineIndex(0);
      setCharCount(0);
    } else {
      setPhase('reward');
    }
  }, [effectiveBattleWon, episode.battleHook, episode.postBattleDialogue, isPreview, isReplay]);

  const startFromIntro = useCallback(() => {
    audio.playSfx('pageFlip');
    setConfirmExit(false);
    if (episode.dialogue.length === 0) {
      enterAfterIntroDialogue();
      return;
    }
    setStageSeats({ left: null, right: null });
    setQueue([...episode.dialogue]);
    setLineIndex(0);
    setCharCount(0);
    setPhase('dialogue');
  }, [enterAfterIntroDialogue, episode.dialogue]);

  const advance = useCallback(() => {
    if (phase === 'intro') {
      startFromIntro();
      return;
    }
    if (!isDialoguePhase || showBacklog || confirmExit) return;
    if (!currentLine) {
      if (phase === 'dialogue') enterAfterIntroDialogue();
      else setPhase('reward');
      return;
    }
    if (isTyping) {
      setCharCount(plainText.length);
      return;
    }
    if (hasChoices) return;

    audio.playSfx('dialogue');
    if (lineIndex + 1 < queue.length) {
      setLineIndex((i) => i + 1);
      setCharCount(0);
    } else if (phase === 'dialogue') {
      enterAfterIntroDialogue();
    } else {
      setAutoPlay(false);
      setPhase('reward');
    }
  }, [
    confirmExit,
    currentLine,
    enterAfterIntroDialogue,
    hasChoices,
    isDialoguePhase,
    isTyping,
    lineIndex,
    phase,
    plainText.length,
    queue.length,
    showBacklog,
    startFromIntro,
  ]);

  // Auto-play timer (pauses on typing, branching choices, backlog, or exit confirmation)
  useEffect(() => {
    if (!autoPlay || !isDialoguePhase || isTyping || hasChoices || showBacklog || confirmExit) {
      return;
    }
    const waitMs = Math.max(1500, Math.min(3400, plainText.length * 48));
    const timer = window.setTimeout(() => {
      advance();
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [advance, autoPlay, confirmExit, hasChoices, isDialoguePhase, isTyping, plainText.length, showBacklog]);

  const pickChoice = useCallback(
    (choice: StoryDialogueChoice) => {
      audio.playSfx('cardSnap');
      onChoice?.(choice, episode);
      setBacklog((prev) => [
        ...prev,
        {
          key: `choice:${choice.id}:${prev.length}`,
          speaker: playerName || '你',
          text: `【我的回答】${choice.label}`,
          isChoice: true,
        },
      ]);

      if (choice.replyLines && choice.replyLines.length > 0) {
        const nextQueue = [
          ...queue.slice(0, lineIndex + 1),
          ...choice.replyLines,
          ...queue.slice(lineIndex + 1),
        ];
        setQueue(nextQueue);
        setLineIndex(lineIndex + 1);
        setCharCount(0);
      } else if (lineIndex + 1 < queue.length) {
        setLineIndex(lineIndex + 1);
        setCharCount(0);
      } else if (phase === 'dialogue') {
        enterAfterIntroDialogue();
      } else {
        setPhase('reward');
      }
    },
    [enterAfterIntroDialogue, episode, lineIndex, onChoice, phase, playerName, queue],
  );

  const skipCurrentSegment = useCallback(() => {
    if (!isDialoguePhase) return;
    audio.playSfx('cardSnap');
    setAutoPlay(false);
    setConfirmExit(false);
    const nextChoiceIdx = queue.findIndex(
      (ln, idx) => idx >= lineIndex && ln.choices && ln.choices.length > 0,
    );
    if (nextChoiceIdx !== -1) {
      setBacklog((prev) => {
        const added: BacklogEntry[] = [];
        for (let i = lineIndex + 1; i < nextChoiceIdx; i += 1) {
          const ln = queue[i];
          added.push({
            key: `skip:${phase}:${i}:${prev.length + added.length}`,
            speaker: ln.npcKey === 'player' && playerName ? playerName : ln.speaker,
            speakerTitle: ln.speakerTitle,
            mood: ln.mood,
            text: ln.text,
            isNarrator: ln.npcKey === 'narrator',
          });
        }
        return added.length > 0 ? [...prev, ...added] : prev;
      });
      setLineIndex(nextChoiceIdx);
      setCharCount(queue[nextChoiceIdx].text.length);
      return;
    }

    setBacklog((prev) => {
      const added: BacklogEntry[] = [];
      for (let i = lineIndex + 1; i < queue.length; i += 1) {
        const ln = queue[i];
        added.push({
          key: `skip:${phase}:${i}:${prev.length + added.length}`,
          speaker: ln.npcKey === 'player' && playerName ? playerName : ln.speaker,
          speakerTitle: ln.speakerTitle,
          mood: ln.mood,
          text: ln.text,
          isNarrator: ln.npcKey === 'narrator',
        });
      }
      return added.length > 0 ? [...prev, ...added] : prev;
    });

    if (phase === 'dialogue') enterAfterIntroDialogue();
    else setPhase('reward');
  }, [enterAfterIntroDialogue, isDialoguePhase, lineIndex, phase, playerName, queue]);

  const restartEpisode = useCallback(() => {
    audio.playSfx('pageFlip');
    setAutoPlay(false);
    setConfirmExit(false);
    setShowBacklog(false);
    setStageSeats({ left: null, right: null });
    setQueue([...episode.dialogue]);
    setLineIndex(0);
    setCharCount(0);
    setBacklog([]);
    lastLoggedKeyRef.current = '';
    rewardFanfarePlayedRef.current = false;
    setPhase('dialogue');
  }, [episode.dialogue]);

  const handleSkipReplayBattle = useCallback(() => {
    audio.playSfx('cardSnap');
    const post = episode.postBattleDialogue ?? [];
    setStageSeats({ left: null, right: null });
    if (post.length > 0) {
      setPhase('post_battle');
      setQueue([...post]);
      setLineIndex(0);
      setCharCount(0);
    } else {
      setPhase('reward');
    }
  }, [episode.postBattleDialogue]);

  const handleSafeClose = useCallback(() => {
    audio.playSfx('uiClose');
    onClose();
  }, [onClose]);

  const isRewardAlreadyClaimed = isReplay || rewardClaimedInSave || claimedThisSession;

  const handleClaimAndFinish = useCallback(() => {
    if (isPreview) {
      handleSafeClose();
      return;
    }
    const shouldGrantReward =
      Boolean(episode.reward) && !isReplay && !rewardClaimedInSave && !claimedRef.current;

    if (shouldGrantReward && episode.reward) {
      claimedRef.current = true;
      setClaimedThisSession(true);
      if (!rewardFanfarePlayedRef.current) {
        rewardFanfarePlayedRef.current = true;
        audio.playSfx('victoryFanfare');
      } else {
        audio.playSfx(episode.reward.badgeName || episode.badgeAwarded ? 'badge' : 'cardSnap');
      }
      onClaimReward?.(episode.reward, episode);
    } else {
      audio.playSfx('cardSnap');
    }

    if (!completedRef.current) {
      completedRef.current = true;
      setCompletedThisSession(true);
      onCompleteEpisode?.(episode, { isReplay });
    }
  }, [
    episode,
    handleSafeClose,
    isPreview,
    isReplay,
    onClaimReward,
    onCompleteEpisode,
    rewardClaimedInSave,
  ]);

  // Keyboard shortcuts: Escape, Space/Enter advance, 1-4 & A-D choices
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (showBacklog) {
          setShowBacklog(false);
          return;
        }
        if (confirmExit) {
          setConfirmExit(false);
          return;
        }
        handleSafeClose();
        return;
      }

      if (showBacklog || confirmExit) return;

      const target = e.target as HTMLElement | null;
      const inInteractiveButton =
        target && (target.tagName === 'BUTTON' || target.closest('button') !== null);

      if ((e.key === ' ' || e.key === 'Enter') && !inInteractiveButton) {
        if (phase === 'intro' || isDialoguePhase) {
          e.preventDefault();
          e.stopPropagation();
          advance();
          return;
        }
      }

      if (showChoices) {
        let idx = -1;
        if (typeof e.key === 'string' && e.key >= '1' && e.key <= '4') {
          idx = Number(e.key) - 1;
        } else if (typeof e.key === 'string') {
          const upper = e.key.toUpperCase();
          idx = CHOICE_LETTERS.indexOf(upper as (typeof CHOICE_LETTERS)[number]);
        }
        if (idx >= 0 && choices[idx]) {
          e.preventDefault();
          e.stopPropagation();
          pickChoice(choices[idx]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    advance,
    choices,
    confirmExit,
    handleSafeClose,
    isDialoguePhase,
    phase,
    pickChoice,
    showBacklog,
    showChoices,
  ]);

  const chapterInfo = STORY_CHAPTER_BY_NUMBER[episode.chapter];
  const epNumLabel = formatEpisodeNumberLabel(episode);
  const nextEpisode = STORY_EPISODES[episode.seq] ?? null;
  const primaryBgPath = getEpisodeBackdropImage(episode);
  const fallbackBgPath = getEpisodeBackdropFallback(episode.chapter);
  const backdropImgSrc =
    bgStage === 'primary'
      ? assetUrl(primaryBgPath)
      : bgStage === 'fallback'
        ? assetUrl(fallbackBgPath)
        : null;
  const fallbackGradient = getStoryStageBackdrop(episode.arc, episode.mapId);

  const isHeroLine = currentLine?.npcKey === 'player';
  const isNarratorLine = currentLine?.npcKey === 'narrator';
  const speakerDisplayName = currentLine
    ? isHeroLine && playerName
      ? playerName
      : currentLine.speaker
    : '';

  // Identify only the quiet listening partner (never duplicate the active speaker shown in the portrait bay)
  const listenerActor: StageActor | null = useMemo(() => {
    if (!isDialoguePhase || isNarratorLine || !activeActor) return null;
    if (stageSeats.right && stageSeats.right.actorId !== activeActor.actorId) {
      return stageSeats.right;
    }
    if (stageSeats.left && stageSeats.left.actorId !== activeActor.actorId) {
      return stageSeats.left;
    }
    return null;
  }, [activeActor, isDialoguePhase, isNarratorLine, stageSeats.left, stageSeats.right]);

  const hasAnyStageActor = Boolean(stageSeats.left || stageSeats.right);

  const canClickStageToAdvance =
    phase === 'intro' || (isDialoguePhase && !showChoices && !showBacklog && !confirmExit);

  const earnedBadgeName = episode.reward?.badgeName ?? episode.badgeAwarded ?? null;

  const heroClearPortraitPath = resolveHeroCostumeSprite(
    playerGender === 'F' ? 'girl' : 'boy',
    heroCostumeId,
  );
  const heroClearPortraitSrc = assetUrl(heroClearPortraitPath);
  const shouldFlipClearHero =
    playerGender === 'M' && Boolean(heroCostumeId) && heroCostumeId !== 'starter_cap';

  const markPortraitFailed = (portraitKey: string) => {
    setFailedPortraits((prev) => (prev[portraitKey] ? prev : { ...prev, [portraitKey]: true }));
  };

  const renderListenerSlot = (actor: StageActor) => {
    const hasValidImg = Boolean(actor.portraitSrc && !failedPortraits[actor.portraitKey]);
    const shouldFlipHero =
      actor.isHero &&
      playerGender === 'M' &&
      Boolean(heroCostumeId) &&
      heroCostumeId !== 'starter_cap';

    return (
      <div
        key={actor.actorId}
        className={`story-gh-listener-slot${showChoices ? ' story-gh-listener-slot--receded' : ''}`}
      >
        <div className="story-gh-actor-shadow" aria-hidden="true" />
        {hasValidImg && actor.portraitSrc ? (
          <img
            src={actor.portraitSrc}
            alt={actor.displayName}
            draggable={false}
            className={`story-gh-listener-img${shouldFlipHero ? ' story-gh-actor-img--flipped' : ''}`}
            onError={(e) => {
              if (applyLocalAssetFallback(e.currentTarget)) return;
              markPortraitFailed(actor.portraitKey);
            }}
          />
        ) : (
          <div className="story-gh-actor-crest">
            <StoryGuestMedallion
              speaker={actor.displayName}
              arc={episode.arc}
              size={148}
            />
            {actor.speakerTitle && (
              <span className="story-gh-actor-title-tag">{actor.speakerTitle}</span>
            )}
          </div>
        )}
      </div>
    );
  };

  const hasActivePortrait = Boolean(
    activeActor?.portraitSrc && !failedPortraits[activeActor.portraitKey],
  );
  const shouldFlipActiveHero = Boolean(
    activeActor?.isHero &&
      playerGender === 'M' &&
      heroCostumeId &&
      heroCostumeId !== 'starter_cap',
  );

  const progressRatio =
    queue.length > 0 ? Math.min(100, Math.round(((lineIndex + 1) / queue.length) * 100)) : 100;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${epNumLabel} · ${episode.title}`}
      data-modal="story_player"
      data-story-phase={phase}
      className={`story-gh-theater${canClickStageToAdvance ? ' story-gh-theater--clickable' : ''}`}
      style={{ background: fallbackGradient }}
      onClick={canClickStageToAdvance ? advance : undefined}
    >
      {/* Full-Bleed Sunlit Hand-Painted Ghibli Backdrop */}
      <div className="story-gh-backdrop" aria-hidden="true">
        {backdropImgSrc && (
          <img
            src={backdropImgSrc}
            alt=""
            draggable={false}
            className="story-gh-backdrop-img"
            onError={(e) => {
              if (applyLocalAssetFallback(e.currentTarget)) return;
              if (bgStage === 'primary' && primaryBgPath !== fallbackBgPath) {
                setBgStage('fallback');
              } else {
                setBgStage('hidden');
              }
            }}
          />
        )}
        <div className="story-gh-sunbeam" />
        <div
          className={`story-gh-vignette${
            phase === 'intro' || phase === 'battle' || phase === 'reward' || phase === 'preview_end'
              ? ' story-gh-vignette--card'
              : ''
          }`}
        />
      </div>

      {/* Subtle Floating Golden Dust Motes */}
      <div className="story-gh-motes" aria-hidden="true">
        {GOLDEN_MOTES.map((m, idx) => (
          <span
            key={idx}
            className="story-gh-mote"
            style={{
              left: m.left,
              bottom: m.bottom,
              width: m.size,
              height: m.size,
              animationDuration: m.duration,
              animationDelay: m.delay,
            }}
          />
        ))}
      </div>

      {/* Top Floating Cedar-Wood Pill Bar */}
      <header
        className={`story-gh-topbar${phase === 'intro' ? ' story-gh-topbar--intro' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {phase !== 'intro' && (
          <div className="story-gh-title-pill">
            <HandPaintedIcon name="book" size={18} />
            <span className="story-gh-title-pill-text">
              {epNumLabel} · {episode.title}
            </span>

            {phase === 'post_battle' && (
              <span className="story-gh-mode-tag story-gh-mode-tag--post">战后</span>
            )}
            {isPreview && (
              <span className="story-gh-mode-tag story-gh-mode-tag--preview">预告</span>
            )}
            {!isPreview && isReplay && (
              <span className="story-gh-mode-tag story-gh-mode-tag--replay">重温</span>
            )}

            {isDialoguePhase && queue.length > 0 && (
              <div className="story-gh-steps" aria-label={`进度 第 ${lineIndex + 1} 句 共 ${queue.length} 句`}>
                {queue.length <= 12 ? (
                  <span className="story-gh-dots" aria-hidden="true">
                    {queue.map((_, idx) => (
                      <span
                        key={idx}
                        className={`story-gh-dot${
                          idx < lineIndex
                            ? ' story-gh-dot--done'
                            : idx === lineIndex
                              ? ' story-gh-dot--current'
                              : ''
                        }`}
                      />
                    ))}
                  </span>
                ) : (
                  <span className="story-gh-step-bar" aria-hidden="true">
                    <span
                      className="story-gh-step-bar-fill"
                      style={{ display: 'block', width: `${progressRatio}%` }}
                    />
                  </span>
                )}
                <span className="story-gh-step-num">
                  {Math.min(lineIndex + 1, queue.length)} / {queue.length}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="story-gh-controls">
          {isDialoguePhase && (
            <>
              <button
                type="button"
                className="story-gh-pill-btn"
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setConfirmExit(false);
                  setShowBacklog(true);
                }}
              >
                <StoryGlyph name="scroll" size={15} />
                <span>记录</span>
              </button>

              <button
                type="button"
                aria-pressed={autoPlay}
                className={`story-gh-pill-btn${autoPlay ? ' story-gh-pill-btn--active' : ''}`}
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setConfirmExit(false);
                  setAutoPlay((v) => !v);
                }}
              >
                <StoryGlyph
                  name={autoPlay ? 'pause' : 'auto'}
                  size={15}
                  color={autoPlay ? '#FFFFFF' : '#FFE885'}
                />
                <span>{autoPlay ? '自动中' : '自动'}</span>
              </button>

              <button
                type="button"
                className="story-gh-pill-btn"
                onClick={skipCurrentSegment}
              >
                <StoryGlyph name="skip" size={15} color="#FFE885" />
                <span>跳过</span>
              </button>
            </>
          )}

          {isDialoguePhase && confirmExit ? (
            <div className="story-gh-confirm-bar" role="group" aria-label="确认退出剧情">
              <span>确定退出？</span>
              <button
                type="button"
                className="story-gh-confirm-btn story-gh-confirm-btn--leave"
                onClick={onReturnToLog ?? handleSafeClose}
              >
                {onReturnToLog ? '回故事书' : '退出'}
              </button>
              <button
                type="button"
                className="story-gh-confirm-btn story-gh-confirm-btn--stay"
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setConfirmExit(false);
                }}
              >
                继续看
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="story-gh-pill-btn"
              onClick={() => {
                if (isDialoguePhase) {
                  audio.playSfx('cardSnap');
                  setAutoPlay(false);
                  setConfirmExit(true);
                } else {
                  handleSafeClose();
                }
              }}
            >
              <HandPaintedIcon name="exitDoor" size={16} />
              <span>退出</span>
            </button>
          )}
        </div>
      </header>

      {/* ====================================================================
       * PHASE 1: Episode Opening Title Card (`intro`)
       * ==================================================================== */}
      {phase === 'intro' && (
        <div className="story-gh-center-stage">
          <div
            className="story-gh-intro-card"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="story-gh-rivet story-gh-rivet--tl" aria-hidden="true" />
            <span className="story-gh-rivet story-gh-rivet--tr" aria-hidden="true" />
            <span className="story-gh-rivet story-gh-rivet--bl" aria-hidden="true" />
            <span className="story-gh-rivet story-gh-rivet--br" aria-hidden="true" />

            <div className="story-gh-intro-ribbon">
              <HandPaintedIcon name="star" size={16} />
              <span>
                {chapterInfo
                  ? `${chapterInfo.code} · ${chapterInfo.title}`
                  : episode.label}
              </span>
            </div>

            <div className="story-gh-intro-seq">
              {epNumLabel}
              {isPreview ? ' · 抢先预告' : isReplay ? ' · 故事重温' : ''}
            </div>

            <h1 className="story-gh-intro-title">{episode.title}</h1>

            <div className="story-gh-divider" aria-hidden="true">
              <span className="story-gh-divider-line" />
              <SpriteBallIcon size={22} />
              <span className="story-gh-divider-line" />
            </div>

            <p className="story-gh-intro-lead">{episode.summary}</p>

            {(episode.locations.length > 0 || episode.badgeAwarded) && (
              <div className="story-gh-intro-meta">
                {episode.locations.length > 0 && (
                  <span className="story-gh-chip">
                    <StoryGlyph name="pin" size={14} />
                    <span>{episode.locations.slice(0, 2).join(' · ')}</span>
                  </span>
                )}
                {episode.badgeAwarded && (
                  <span className="story-gh-chip story-gh-chip--badge">
                    <StoryBadgeMedal
                      badgeName={episode.badgeAwarded}
                      earned={isCompletedInSave}
                      size={16}
                    />
                    <span>{episode.badgeAwarded}</span>
                  </span>
                )}
              </div>
            )}

            <button
              type="button"
              className="story-gh-intro-cta"
              onClick={startFromIntro}
            >
              <span>
                {isPreview
                  ? '抢先看预告'
                  : isReplay
                    ? '重温这一集'
                    : '开始这一集'}
              </span>
              <StoryGlyph name="play" size={18} color="#210B02" />
            </button>
          </div>

          <span className="story-gh-intro-hint">点击画面任意处即可开始</span>
        </div>
      )}

      {/* ====================================================================
       * PHASE 2: Dialogue Scene (`dialogue` & `post_battle`)
       * ==================================================================== */}
      {isDialoguePhase && currentLine && (
        <>
          <div
            className={`story-gh-stage-actors${listenerActor ? ' story-gh-stage-actors--listener' : ''}`}
          >
            {isNarratorLine && !hasAnyStageActor ? (
              <div className="story-gh-narrator-banner">
                <span className="story-gh-narrator-kicker">{epNumLabel}</span>
                <span className="story-gh-narrator-title">{episode.title}</span>
              </div>
            ) : listenerActor ? (
              renderListenerSlot(listenerActor)
            ) : null}
          </div>

          {/* Big Tactile Centered Branching Choice Cards */}
          {showChoices && (
            <div
              className="story-gh-choices-overlay"
              role="group"
              aria-label="选择你的回答"
              onClick={(e) => e.stopPropagation()}
            >
              {choices.map((ch, idx) => (
                <button
                  key={ch.id}
                  type="button"
                  className="story-gh-choice-card"
                  onClick={() => pickChoice(ch)}
                >
                  <span className="story-gh-choice-medal">
                    {CHOICE_LETTERS[idx] ?? String(idx + 1)}
                  </span>
                  <span className="story-gh-choice-label">{ch.label}</span>
                  {ch.sublabel && (
                    <span className="story-gh-choice-sub">{ch.sublabel}</span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Classic Dual-Bay Break-Out Portrait + Warm Amber Parchment Dialogue Console */}
          <div className="story-gh-dialogue-wrap">
            <div
              className={`story-gh-dialogue-box${isNarratorLine ? ' story-gh-dialogue-box--narrator' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                if (!showChoices && !confirmExit) advance();
              }}
            >
              {/* Left Bay: Break-Out Q-Style Bust Portrait + Crimson Gold Name Plaque */}
              {!isNarratorLine && activeActor && (
                <div className="story-gh-portrait-bay">
                  <div
                    className={`story-gh-portrait-well${
                      activeActor.isHero ? ' story-gh-portrait-well--hero' : ''
                    }`}
                  >
                    <div className="story-gh-portrait-clip">
                      <div key={activeActor.actorId} className="story-gh-portrait-anim">
                        {hasActivePortrait && activeActor.portraitSrc ? (
                          <img
                            src={activeActor.portraitSrc}
                            alt={activeActor.displayName}
                            draggable={false}
                            className={`story-gh-portrait-img${
                              shouldFlipActiveHero ? ' story-gh-actor-img--flipped' : ''
                            }`}
                            onError={(e) => {
                              if (applyLocalAssetFallback(e.currentTarget)) return;
                              markPortraitFailed(activeActor.portraitKey);
                            }}
                          />
                        ) : (
                          <div className="story-gh-portrait-medallion">
                            <StoryGuestMedallion
                              speaker={activeActor.displayName}
                              arc={episode.arc}
                              size={134}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="story-gh-name-plaque">
                    <span
                      className={`story-gh-name-plaque-text${
                        speakerDisplayName.length >= 5
                          ? ' story-gh-name-plaque-text--compact'
                          : ''
                      }`}
                    >
                      <span className="story-gh-name-plaque-stroke" aria-hidden="true">
                        {speakerDisplayName}
                      </span>
                      <span className="story-gh-name-plaque-fill">
                        {speakerDisplayName}
                      </span>
                    </span>
                  </div>
                </div>
              )}

              {/* Right Bay: Warm Amber-Gold Parchment Speech Box */}
              <div className="story-gh-speech-pane">
                <div className="story-gh-speech-meta">
                  <div className="story-gh-speech-tags">
                    {isNarratorLine ? (
                      <span className="story-gh-narrator-tag">
                        <HandPaintedIcon name="book" size={14} />
                        <span>{speakerDisplayName || '旁白'}</span>
                      </span>
                    ) : (
                      <>
                        {currentLine.speakerTitle && (
                          <span className="story-gh-speaker-title">
                            {currentLine.speakerTitle}
                          </span>
                        )}
                        <StoryMoodChip mood={currentLine.mood} />
                      </>
                    )}
                  </div>

                  {episode.locations.length > 0 && (
                    <span className="story-gh-location-hint">
                      <StoryGlyph name="pin" size={13} color="#C86A14" />
                      <span>{episode.locations[0]}</span>
                    </span>
                  )}
                </div>

                <div className="story-gh-dialogue-text">
                  {plainText.slice(0, charCount)}
                  {isTyping && <span className="story-gh-typing-cursor" aria-hidden="true" />}
                </div>

                <div className="story-gh-dialogue-foot">
                  <span className="story-gh-advance-hint">
                    {isTyping ? (
                      <>
                        <span>点击显示全文</span>
                        <StoryMousePrompt active={false} size={23} />
                      </>
                    ) : showChoices ? (
                      <span>点选上方卡片回答</span>
                    ) : (
                      <>
                        <span>{autoPlay ? '自动播放中 · 点击继续' : '点击继续'}</span>
                        <StoryMousePrompt active size={26} />
                      </>
                    )}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ====================================================================
       * PHASE 3: Battle Hook Matchup Card (`battle`)
       * ==================================================================== */}
      {phase === 'battle' && episode.battleHook && (
        <div
          className="story-gh-center-stage"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="story-gh-story-card">
            <div className="story-gh-story-card-head">
              <div className="story-gh-story-card-heading">
                <HandPaintedIcon name="sword" size={22} />
                <span>{getBattleKindLabel(episode.battleHook.kind)}</span>
              </div>
              {episode.battleHook.recommendedLevel && (
                <span className="story-gh-header-pill">
                  推荐等级 Lv.{episode.battleHook.recommendedLevel}
                </span>
              )}
            </div>

            <div className="story-gh-story-card-surface">
              <div className="story-gh-battle-grid">
                {/* Opponent portrait / crest medallion */}
                <div className="story-gh-opponent-frame">
                  {episode.battleHook.npcKey && !opponentImgFailed ? (
                    <img
                      src={assetUrl(`./assets/npcs/${episode.battleHook.npcKey}.png`)}
                      alt={episode.battleHook.opponentName}
                      draggable={false}
                      className="story-gh-opponent-img"
                      onError={(e) => {
                        if (applyLocalAssetFallback(e.currentTarget)) return;
                        setOpponentImgFailed(true);
                      }}
                    />
                  ) : (
                    <div style={{ margin: 'auto' }}>
                      <StoryGuestMedallion
                        speaker={episode.battleHook.opponentName}
                        arc={episode.arc}
                        size={134}
                      />
                    </div>
                  )}
                </div>

                {/* Opponent details & sprite preview */}
                <div className="story-gh-battle-info">
                  <div className="story-gh-opponent-name-row">
                    <h2 className="story-gh-opponent-name">
                      {episode.battleHook.opponentName}
                    </h2>
                    <span className="story-gh-chip story-gh-chip--battle">
                      {episode.battleHook.label}
                    </span>
                    {episode.badgeAwarded && (
                      <span className="story-gh-chip story-gh-chip--badge">
                        <StoryBadgeMedal badgeName={episode.badgeAwarded} earned={isReplay} size={16} />
                        <span>{episode.badgeAwarded}</span>
                      </span>
                    )}
                  </div>

                  <p className="story-gh-battle-tip">
                    {episode.battleHook.forbidItemsAndRun
                      ? '小提示：这是正式道馆考核，比赛时不能用道具也不能逃跑，记得先给精灵伙伴补满体力哦！'
                      : isReplay
                        ? '小提示：现在是重温模式，你可以再切磋一次，也可以直接跳过对战看后面的故事！'
                        : '小提示：带上属性克制的精灵伙伴，就能更轻松赢得这场剧情对战！'}
                  </p>

                  <div className="story-gh-team-row">
                    {episode.battleHook.team.map((member, idx) => (
                      <div
                        key={`${member.speciesId}_${idx}`}
                        className={`story-gh-team-tile${member.isShiny ? ' story-gh-team-tile--shiny' : ''}`}
                      >
                        <StorySpriteThumb
                          speciesId={member.speciesId}
                          size={54}
                          isShiny={member.isShiny}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div className="story-gh-team-name">
                            {getSpeciesDisplayName(member.speciesId)}
                            {member.isShiny ? ' ★' : ''}
                          </div>
                          <div className="story-gh-team-meta">
                            Lv.{member.level}
                            {getSpeciesTypes(member.speciesId)
                              ? ` · ${getSpeciesTypes(member.speciesId)}`
                              : ''}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="story-gh-card-actions">
                <div className="story-gh-action-group">
                  <button
                    type="button"
                    className="story-gh-btn-cream"
                    onClick={onReturnToLog ?? handleSafeClose}
                  >
                    <span>稍后再打</span>
                  </button>
                  <button
                    type="button"
                    className="story-gh-btn-secondary"
                    onClick={restartEpisode}
                  >
                    <StoryGlyph name="replay" size={15} color="#FFF8E6" />
                    <span>重看对话</span>
                  </button>
                </div>

                <div className="story-gh-action-group">
                  {isReplay && (
                    <button
                      type="button"
                      className="story-gh-btn-azure"
                      onClick={handleSkipReplayBattle}
                    >
                      <StoryGlyph name="skip" size={15} color="#FFFFFF" />
                      <span>跳过对战</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="story-gh-btn-fire"
                    disabled={!onTriggerBattle}
                    onClick={() => {
                      if (!episode.battleHook || !onTriggerBattle) return;
                      audio.playSfx('cardSnap');
                      onTriggerBattle(episode.battleHook, episode);
                    }}
                  >
                    <HandPaintedIcon name="sword" size={20} />
                    <span>{isReplay ? '再次剧情对战！' : '开始剧情对战！'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
       * PHASE 4: Royal Crimson-Gold Clear Celebration (`reward`)
       * ==================================================================== */}
      {phase === 'reward' && (
        <div
          role="region"
          aria-label={isReplay ? '重温完成结算' : '顺利通关结算'}
          className="story-gh-clear-stage"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Rotating Golden Sunburst & Starlight Sparkle Layer (ZERO blur) */}
          <div className="story-gh-clear-backdrop" aria-hidden="true">
            <div className="story-gh-clear-sunburst" />
            <div className="story-gh-clear-glow" />
            <div className="story-gh-clear-sparkles">
              {CLEAR_SPARKLES.map((sp, idx) => (
                <span
                  key={idx}
                  className="story-gh-clear-sparkle"
                  style={{
                    left: sp.left,
                    top: sp.top,
                    animationDuration: sp.duration,
                    animationDelay: sp.delay,
                  }}
                >
                  <StorySparkleStar size={sp.size} />
                </span>
              ))}
            </div>
          </div>

          {/* Royal Crimson-Mahogany Chamfered Cabinet Shell */}
          <div className="story-gh-clear-frame">
            {/* Break-Out Red-Gold Celebration Ribbon Header */}
            <div className="story-gh-clear-ribbon">
              <span className="story-gh-clear-ribbon-wing story-gh-clear-ribbon-wing--left" aria-hidden="true" />
              <div className="story-gh-clear-ribbon-center">
                <StorySparkleStar size={20} fill="#FFF4A3" stroke="#5A1A04" />
                <span className="story-gh-clear-ribbon-title">
                  <span className="story-gh-clear-ribbon-stroke" aria-hidden="true">
                    {isReplay ? '重温完成！' : '顺利通关！'}
                  </span>
                  <span className="story-gh-clear-ribbon-fill">
                    {isReplay ? '重温完成！' : '顺利通关！'}
                  </span>
                </span>
                <StorySparkleStar size={20} fill="#FFF4A3" stroke="#5A1A04" />
              </div>
              <span className="story-gh-clear-ribbon-wing story-gh-clear-ribbon-wing--right" aria-hidden="true" />
            </div>

            {/* Subtle Claimed Status Tag (Top Right inside cabinet) */}
            {isRewardAlreadyClaimed && (
              <span className="story-gh-clear-status-pill">
                <HandPaintedIcon name="check" size={14} color="#8CE83A" />
                <span>{claimedThisSession ? '奖励已收下' : '奖励已领过'}</span>
              </span>
            )}

            <div className="story-gh-clear-inner">
              {/* Rich Centerpiece: Cheering Hero Spotlight + Badge Halo + Slanted Gold Stamp */}
              <div className="story-gh-clear-hero">
                <div className="story-gh-clear-spotlight">
                  <div className="story-gh-clear-halo" aria-hidden="true" />
                  <div className="story-gh-clear-pedestal" aria-hidden="true" />
                  {!heroClearImgFailed ? (
                    <img
                      src={heroClearPortraitSrc}
                      alt={playerName || '训练师主角'}
                      draggable={false}
                      className={`story-gh-clear-hero-img${
                        shouldFlipClearHero ? ' story-gh-actor-img--flipped' : ''
                      }`}
                      onError={(e) => {
                        if (applyLocalAssetFallback(e.currentTarget)) return;
                        setHeroClearImgFailed(true);
                      }}
                    />
                  ) : (
                    <div className="story-gh-clear-hero-fallback">
                      <SpriteBallIcon size={96} />
                    </div>
                  )}

                  {earnedBadgeName && (
                    <div
                      className="story-gh-clear-badge-orb"
                      title={earnedBadgeName}
                    >
                      <StoryBadgeMedal badgeName={earnedBadgeName} earned size={52} />
                    </div>
                  )}
                </div>

                <div className="story-gh-clear-meta">
                  <div className="story-gh-clear-kicker-row">
                    <span className="story-gh-clear-ep-badge">{epNumLabel}</span>
                    {chapterInfo && (
                      <span className="story-gh-clear-chapter">
                        {chapterInfo.code} · {chapterInfo.title}
                      </span>
                    )}
                  </div>

                  <h2 className="story-gh-clear-title">{episode.title}</h2>

                  {earnedBadgeName && (
                    <div className="story-gh-clear-badge-banner">
                      <StoryBadgeMedal badgeName={earnedBadgeName} earned size={22} />
                      <span>
                        {isReplay ? '已收藏道馆勋章' : '赢得全新道馆勋章'} ·{' '}
                        <strong>{earnedBadgeName}</strong>
                      </span>
                    </div>
                  )}

                  {episode.unlocks.length > 0 ? (
                    <div className="story-gh-clear-unlock-ribbon">
                      <StorySparkleStar size={16} fill="#FFE97A" stroke="#5E2004" />
                      <span>新解锁：{episode.unlocks.join(' · ')}</span>
                    </div>
                  ) : !earnedBadgeName ? (
                    <p className="story-gh-clear-milestone-note">
                      本集冒险圆满完成，继续向精灵王之路前进吧！
                    </p>
                  ) : null}
                </div>

                {/* Tilted Double-Stroked Gold Achievement Stamp */}
                <div className="story-gh-clear-stamp" aria-hidden="true">
                  <span className="story-gh-clear-stamp-text">
                    <span className="story-gh-clear-stamp-stroke">
                      {isReplay ? '重温达成' : '通关达成'}
                    </span>
                    <span className="story-gh-clear-stamp-fill">
                      {isReplay ? '重温达成' : '通关达成'}
                    </span>
                  </span>
                </div>
              </div>

              {/* Treasure Grid Reward Vault */}
              {episode.reward && (
                <ClearLootPanel
                  reward={episode.reward}
                  hideBadgeTile={Boolean(earnedBadgeName)}
                  dimmed={isRewardAlreadyClaimed && !claimedThisSession}
                  isOk={claimedThisSession}
                  bannerText={
                    claimedThisSession
                      ? '太棒啦！奖励已经放进背包和队伍里！'
                      : isRewardAlreadyClaimed
                        ? '重温模式：这份奖励之前已经领过啦，不会重复发放。'
                        : '首次通关战利品'
                  }
                />
              )}

              {/* Hierarchy-Clear Tactile Footer Actions */}
              <div className="story-gh-clear-actions">
                <div className="story-gh-action-group">
                  <button
                    type="button"
                    className="story-gh-clear-btn-sub"
                    onClick={restartEpisode}
                  >
                    <StoryGlyph name="replay" size={14} color="#FDE7B4" />
                    <span>再看一遍</span>
                  </button>
                  <button
                    type="button"
                    className="story-gh-clear-btn-sub"
                    onClick={onReturnToLog ?? handleSafeClose}
                  >
                    <span>{onReturnToLog ? '回故事书' : '关闭'}</span>
                  </button>
                </div>

                <div className="story-gh-action-group">
                  {!isRewardAlreadyClaimed && !completedThisSession ? (
                    <button
                      type="button"
                      className="story-gh-clear-btn-primary"
                      onClick={handleClaimAndFinish}
                    >
                      <StoryGlyph name="gift" size={22} />
                      <span>开心收下！</span>
                    </button>
                  ) : (
                    <>
                      {!completedThisSession && !isReplay && (
                        <button
                          type="button"
                          className="story-gh-clear-btn-primary"
                          onClick={handleClaimAndFinish}
                        >
                          <HandPaintedIcon name="check" size={18} color="#210B02" />
                          <span>开心收下！</span>
                        </button>
                      )}
                      {nextEpisode && onSelectEpisode ? (
                        <button
                          type="button"
                          className={
                            nextEpisode.playable
                              ? 'story-gh-clear-btn-primary'
                              : 'story-gh-clear-btn-azure'
                          }
                          onClick={() => {
                            audio.playSfx('pageFlip');
                            onSelectEpisode(
                              nextEpisode,
                              !nextEpisode.playable
                                ? 'preview'
                                : progress && isEpisodeCompleted(progress, nextEpisode.id)
                                  ? 'replay'
                                  : 'play',
                            );
                          }}
                        >
                          <StoryGlyph
                            name="play"
                            size={17}
                            color={nextEpisode.playable ? '#210B02' : '#FFFFFF'}
                          />
                          <span>
                            {nextEpisode.playable
                              ? `下一集 · ${nextEpisode.title}`
                              : `下一集预告 · ${nextEpisode.title}`}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="story-gh-clear-btn-primary"
                          onClick={onReturnToLog ?? handleSafeClose}
                        >
                          <span>开心返回</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
       * PHASE 5: Preview Ending Card (`preview_end`, Chapters 4–9)
       * ==================================================================== */}
      {phase === 'preview_end' && (
        <div
          className="story-gh-center-stage"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="story-gh-story-card" style={{ maxWidth: 760 }}>
            <div className="story-gh-story-card-head">
              <div className="story-gh-story-card-heading">
                <StoryGlyph name="eye" size={22} />
                <span>抢先预告 · 敬请期待</span>
              </div>
              <span className="story-gh-header-pill">{epNumLabel}</span>
            </div>

            <div className="story-gh-story-card-surface">
              <div className="story-gh-reward-header">
                <span className="story-gh-reward-kicker">
                  {chapterInfo ? `${chapterInfo.code} · ${chapterInfo.title}` : episode.label}
                </span>
                <h2 className="story-gh-reward-title">{episode.title}</h2>
                <span className="story-gh-reward-unlocks">
                  这一集的完整故事正在加紧制作中，先偷偷看看未来的对手和礼物吧！
                </span>
              </div>

              {episode.battleHook && (
                <div className="story-gh-preview-enemy">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    {episode.battleHook.team[episode.battleHook.team.length - 1] && (
                      <StorySpriteThumb
                        speciesId={
                          episode.battleHook.team[episode.battleHook.team.length - 1].speciesId
                        }
                        size={52}
                        isShiny={
                          episode.battleHook.team[episode.battleHook.team.length - 1].isShiny
                        }
                      />
                    )}
                    <div>
                      <div style={{ fontSize: 16, fontWeight: 900, color: '#3A1408' }}>
                        预告对手：{episode.battleHook.opponentName}
                      </div>
                      <div style={{ fontSize: 13.5, fontWeight: 700, color: '#6E2E18' }}>
                        {episode.battleHook.team
                          .map((m) => `${getSpeciesDisplayName(m.speciesId)} Lv.${m.level}`)
                          .join(' · ')}
                      </div>
                    </div>
                  </div>
                  {episode.battleHook.recommendedLevel && (
                    <span className="story-gh-chip story-gh-chip--battle">
                      预计 Lv.{episode.battleHook.recommendedLevel}
                    </span>
                  )}
                </div>
              )}

              {episode.reward && (
                <RewardTilesPanel
                  reward={episode.reward}
                  hideBadgeTile={false}
                  dimmed
                  isOk={false}
                  bannerText="正式开放后预计可获得："
                />
              )}

              <div className="story-gh-card-actions">
                <div className="story-gh-action-group">
                  <button
                    type="button"
                    className="story-gh-btn-cream"
                    onClick={restartEpisode}
                  >
                    <StoryGlyph name="replay" size={15} color="#2B1203" />
                    <span>再看一遍</span>
                  </button>
                  <button
                    type="button"
                    className="story-gh-btn-secondary"
                    onClick={onReturnToLog ?? handleSafeClose}
                  >
                    <span>{onReturnToLog ? '回故事书' : '关闭'}</span>
                  </button>
                </div>

                {nextEpisode && onSelectEpisode && (
                  <button
                    type="button"
                    className="story-gh-btn-azure"
                    onClick={() => {
                      audio.playSfx('pageFlip');
                      onSelectEpisode(nextEpisode, 'preview');
                    }}
                  >
                    <StoryGlyph name="play" size={15} color="#FFFFFF" />
                    <span>下一集预告 · {nextEpisode.title}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
       * Backlog Notebook Drawer (role="region", ZERO nested role="dialog"!)
       * ==================================================================== */}
      {showBacklog && (
        <div
          role="region"
          aria-label="对话记录"
          className="story-gh-backlog-overlay"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setShowBacklog(false);
          }}
        >
          <div className="story-gh-backlog-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="story-gh-backlog-head">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <StoryGlyph name="scroll" size={20} />
                <span>对话记录 · {episode.title}</span>
              </span>
              <button
                type="button"
                className="story-gh-pill-btn story-gh-pill-btn--gold"
                onClick={() => {
                  audio.playSfx('cardSnap');
                  setShowBacklog(false);
                }}
              >
                <HandPaintedIcon name="close" size={14} color="#1E0B03" />
                <span>返回剧情</span>
              </button>
            </div>

            <div className="story-gh-backlog-list">
              {backlog.length === 0 ? (
                <div
                  style={{
                    margin: 'auto',
                    fontSize: 15.5,
                    fontWeight: 800,
                    color: '#6E3E16',
                  }}
                >
                  还没有读过的对话哦。
                </div>
              ) : (
                backlog.map((entry) => (
                  <div
                    key={entry.key}
                    className={`story-gh-backlog-item${
                      entry.isChoice
                        ? ' story-gh-backlog-item--choice'
                        : entry.isNarrator
                          ? ' story-gh-backlog-item--narrator'
                          : ''
                    }`}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="story-gh-backlog-speaker">{entry.speaker}</span>
                      {entry.speakerTitle && !entry.isNarrator && (
                        <span style={{ fontSize: 12.5, fontWeight: 800, color: '#8A5A2B' }}>
                          {entry.speakerTitle}
                        </span>
                      )}
                      {entry.mood && entry.mood !== 'normal' && (
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 900,
                            padding: '1px 8px',
                            borderRadius: 999,
                            background: MOOD_META[entry.mood].bg,
                            color: MOOD_META[entry.mood].color,
                          }}
                        >
                          {MOOD_META[entry.mood].label}
                        </span>
                      )}
                    </div>
                    <div className="story-gh-backlog-text">{entry.text}</div>
                  </div>
                ))
              )}
              <div ref={backlogEndRef} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const RewardTilesPanel: React.FC<{
  reward: StoryReward;
  hideBadgeTile: boolean;
  dimmed: boolean;
  isOk: boolean;
  bannerText: string;
}> = ({ reward, hideBadgeTile, dimmed, isOk, bannerText }) => (
  <div className="story-gh-reward-box">
    <div className={`story-gh-reward-banner${isOk ? ' story-gh-reward-banner--ok' : ''}`}>
      {isOk ? (
        <HandPaintedIcon name="check" size={16} color="#24680A" />
      ) : (
        <StoryGlyph name="gift" size={17} />
      )}
      <span>{bannerText}</span>
    </div>

    <div className={`story-gh-reward-tiles${dimmed ? ' story-gh-reward-tiles--dim' : ''}`}>
      {!hideBadgeTile && reward.badgeName && (
        <div className="story-gh-reward-tile story-gh-reward-tile--gold">
          <StoryBadgeMedal badgeName={reward.badgeName} size={26} />
          <span>{reward.badgeName}</span>
        </div>
      )}

      {reward.title && (
        <div className="story-gh-reward-tile story-gh-reward-tile--gold">
          <HandPaintedIcon name="trophy" size={22} />
          <span>称号「{reward.title}」</span>
        </div>
      )}

      {reward.grantCounterStarter && (
        <div className="story-gh-reward-tile story-gh-reward-tile--special">
          <SpriteBallIcon size={24} />
          <span>获赠第二只主宠</span>
        </div>
      )}

      {reward.pearls ? (
        <div className="story-gh-reward-tile">
          <PearlDot size={22} />
          <span>珍珠 +{reward.pearls.toLocaleString()}</span>
        </div>
      ) : null}

      {reward.stamps ? (
        <div className="story-gh-reward-tile">
          <StampBadge size={22} />
          <span>邮票 +{reward.stamps}</span>
        </div>
      ) : null}

      {reward.expAll ? (
        <div className="story-gh-reward-tile">
          <HandPaintedIcon name="star" size={22} />
          <span>全队经验 +{reward.expAll.toLocaleString()}</span>
        </div>
      ) : null}

      {reward.items?.map((it, idx) => (
        <div key={`${it.itemId}_${idx}`} className="story-gh-reward-tile">
          <StoryItemIcon itemId={it.itemId} size={26} />
          <span>
            {formatStoryItemName(it.itemId)} ×{it.count}
          </span>
        </div>
      ))}
    </div>

    {reward.notes && reward.notes.length > 0 && (
      <div className="story-gh-reward-notes">{reward.notes.join(' · ')}</div>
    )}
  </div>
);

/** Tactile Treasure-Grid Loot Vault for the Phase 4 Crimson-Gold Clear Screen. */
const ClearLootPanel: React.FC<{
  reward: StoryReward;
  hideBadgeTile: boolean;
  dimmed: boolean;
  isOk: boolean;
  bannerText: string;
}> = ({ reward, hideBadgeTile, dimmed, isOk, bannerText }) => (
  <div className="story-gh-clear-loot">
    <div className={`story-gh-clear-loot-head${isOk ? ' story-gh-clear-loot-head--ok' : ''}`}>
      {isOk ? (
        <HandPaintedIcon name="check" size={16} color="#8CE83A" />
      ) : (
        <StoryGlyph name="gift" size={18} />
      )}
      <span>{bannerText}</span>
    </div>

    <div
      className={`story-gh-clear-loot-grid${dimmed ? ' story-gh-clear-loot-grid--dim' : ''}`}
    >
      {!hideBadgeTile && reward.badgeName && (
        <div className="story-gh-clear-loot-card story-gh-clear-loot-card--rare">
          <div className="story-gh-clear-loot-icon">
            <StoryBadgeMedal badgeName={reward.badgeName} size={42} />
          </div>
          <span className="story-gh-clear-loot-val">道馆勋章</span>
          <span className="story-gh-clear-loot-name">{reward.badgeName}</span>
        </div>
      )}

      {reward.title && (
        <div className="story-gh-clear-loot-card story-gh-clear-loot-card--rare">
          <div className="story-gh-clear-loot-icon">
            <HandPaintedIcon name="trophy" size={40} />
          </div>
          <span className="story-gh-clear-loot-val">新称号</span>
          <span className="story-gh-clear-loot-name">{reward.title}</span>
        </div>
      )}

      {reward.grantCounterStarter && (
        <div className="story-gh-clear-loot-card story-gh-clear-loot-card--rare">
          <div className="story-gh-clear-loot-icon">
            <SpriteBallIcon size={40} />
          </div>
          <span className="story-gh-clear-loot-val">新伙伴</span>
          <span className="story-gh-clear-loot-name">第二只主宠</span>
        </div>
      )}

      {reward.pearls ? (
        <div className="story-gh-clear-loot-card">
          <div className="story-gh-clear-loot-icon">
            <PearlDot size={38} />
          </div>
          <span className="story-gh-clear-loot-val">+{reward.pearls.toLocaleString()}</span>
          <span className="story-gh-clear-loot-name">珍珠</span>
        </div>
      ) : null}

      {reward.stamps ? (
        <div className="story-gh-clear-loot-card">
          <div className="story-gh-clear-loot-icon">
            <StampBadge size={38} />
          </div>
          <span className="story-gh-clear-loot-val">+{reward.stamps}</span>
          <span className="story-gh-clear-loot-name">邮票</span>
        </div>
      ) : null}

      {reward.expAll ? (
        <div className="story-gh-clear-loot-card">
          <div className="story-gh-clear-loot-icon">
            <HandPaintedIcon name="star" size={38} />
          </div>
          <span className="story-gh-clear-loot-val">+{reward.expAll.toLocaleString()}</span>
          <span className="story-gh-clear-loot-name">全队经验</span>
        </div>
      ) : null}

      {reward.items?.map((it, idx) => (
        <div key={`${it.itemId}_${idx}`} className="story-gh-clear-loot-card">
          <div className="story-gh-clear-loot-icon">
            <StoryItemIcon itemId={it.itemId} size={42} />
          </div>
          <span className="story-gh-clear-loot-val">×{it.count}</span>
          <span className="story-gh-clear-loot-name">{formatStoryItemName(it.itemId)}</span>
        </div>
      ))}
    </div>

    {reward.notes && reward.notes.length > 0 && (
      <div className="story-gh-clear-loot-notes">{reward.notes.join(' · ')}</div>
    )}
  </div>
);
