import type {
  StoryEpisode,
  StoryProgressState,
  StoryReward,
} from '../../shared/protocol.ts';
import {
  STORY_CHAPTERS,
  STORY_EPISODE_BY_ID,
  STORY_EPISODES,
  STORY_LEGACY_QUEST_MAP,
  getStoryChapterEpisodes,
} from '../data/storyEpisodes.ts';

const BATTLE_WON_PREFIX = '__battle_won__:';
const FIRST_EPISODE_ID = STORY_EPISODES[0]?.id ?? 'ep-01';

export type StoryEpisodeStatus = 'completed' | 'available' | 'preview' | 'locked';

export interface StoryChapterProgress {
  chapter: number;
  total: number;
  playable: number;
  completed: number;
  completedPlayable: number;
  unlocked: number;
  previewCount: number;
  badgesTotal: number;
  badgesEarned: number;
  /** Completion percent across all episodes in this chapter (0..100). */
  percent: number;
  /** Completion percent across playable episodes in this chapter (0..100). */
  playablePercent: number;
}

export interface StoryOverallProgress {
  totalEpisodes: number;
  playableEpisodes: number;
  previewEpisodes: number;
  completedEpisodes: number;
  completedPlayable: number;
  badgesTotal: number;
  badgesEarned: number;
  percent: number;
  playablePercent: number;
}

export interface CompleteStoryEpisodeResult {
  progress: StoryProgressState;
  rewardGranted: boolean;
  reward: StoryReward | null;
  alreadyCompleted: boolean;
  alreadyClaimed: boolean;
  nextEpisodeId: string | null;
}

export interface ClaimStoryRewardResult {
  progress: StoryProgressState;
  granted: boolean;
  reward: StoryReward | null;
}

function uniqueKnownEpisodeIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item === 'string' && STORY_EPISODE_BY_ID[item] && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function battleWonKey(battleHookId: string): string {
  return `${BATTLE_WON_PREFIX}${battleHookId}`;
}

function resolveBattleHookId(episodeId: string, explicitHookId?: string): string | null {
  if (explicitHookId && explicitHookId.trim().length > 0) return explicitHookId.trim();
  const ep = STORY_EPISODE_BY_ID[episodeId];
  return ep?.battleHook?.id ?? null;
}

function clampChapter(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  const maxCh = STORY_CHAPTERS[STORY_CHAPTERS.length - 1]?.chapter ?? 9;
  return Math.max(0, Math.min(maxCh, Math.trunc(raw)));
}

/**
 * Create a clean initial progress state with episode 1 (`ep-01`) unlocked.
 */
export function createInitialStoryProgress(nowIso?: string): StoryProgressState {
  const base: StoryProgressState = {
    completedEpisodeIds: [],
    claimedRewardEpisodeIds: [],
    unlockedEpisodeIds: [FIRST_EPISODE_ID],
    activeEpisodeId: FIRST_EPISODE_ID,
    lastViewedChapter: 0,
    choices: {},
  };
  if (nowIso) base.updatedAt = nowIso;
  return base;
}

/**
 * Safely normalize persisted/unknown saved data into a valid `StoryProgressState`.
 * - Preserves `claimedRewardEpisodeIds` strictly so rewards can never be re-granted.
 * - Guarantees `ep-01` and immediate successors of completed episodes are unlocked.
 */
export function normalizeStoryProgress(raw: unknown): StoryProgressState {
  if (!raw || typeof raw !== 'object') {
    return createInitialStoryProgress();
  }
  const obj = raw as Record<string, unknown>;
  const completedEpisodeIds = uniqueKnownEpisodeIds(obj.completedEpisodeIds).filter(
    (id) => STORY_EPISODE_BY_ID[id]?.playable === true,
  );
  const completedSet = new Set(completedEpisodeIds);

  // Never drop claimed reward records for known episodes (strict anti-double-grant)
  const claimedRewardEpisodeIds = uniqueKnownEpisodeIds(obj.claimedRewardEpisodeIds);

  const unlockedSet = new Set<string>([
    FIRST_EPISODE_ID,
    ...uniqueKnownEpisodeIds(obj.unlockedEpisodeIds),
    ...completedEpisodeIds,
  ]);

  // Progressive unlock chain: completing an episode unlocks its immediate successor
  for (const ep of STORY_EPISODES) {
    if (ep.prevEpisodeId && completedSet.has(ep.prevEpisodeId)) {
      unlockedSet.add(ep.id);
    }
  }

  // Keep canonical seq order for deterministic serialization
  const unlockedEpisodeIds = STORY_EPISODES.filter((ep) => unlockedSet.has(ep.id)).map((ep) => ep.id);

  const choices: Record<string, string> = {};
  if (obj.choices && typeof obj.choices === 'object' && !Array.isArray(obj.choices)) {
    for (const [k, v] of Object.entries(obj.choices as Record<string, unknown>)) {
      if (typeof k === 'string' && k.length > 0 && typeof v === 'string') {
        choices[k] = v;
      }
    }
  }

  const rawActive = typeof obj.activeEpisodeId === 'string' ? obj.activeEpisodeId : null;
  let activeEpisodeId: string | null =
    rawActive && STORY_EPISODE_BY_ID[rawActive] && unlockedSet.has(rawActive) ? rawActive : null;

  if (!activeEpisodeId) {
    const nextPlayable = STORY_EPISODES.find(
      (ep) => ep.playable && unlockedSet.has(ep.id) && !completedSet.has(ep.id),
    );
    activeEpisodeId = nextPlayable?.id ?? null;
  }

  const normalized: StoryProgressState = {
    completedEpisodeIds: STORY_EPISODES.filter((ep) => completedSet.has(ep.id)).map((ep) => ep.id),
    claimedRewardEpisodeIds: STORY_EPISODES.filter((ep) =>
      claimedRewardEpisodeIds.includes(ep.id),
    ).map((ep) => ep.id),
    unlockedEpisodeIds,
    activeEpisodeId,
    lastViewedChapter: clampChapter(obj.lastViewedChapter),
    choices,
  };

  if (typeof obj.updatedAt === 'string' && obj.updatedAt.length > 0) {
    normalized.updatedAt = obj.updatedAt;
  }

  return normalized;
}

/**
 * Optional migration helper to seed chapter progress from an existing save's
 * legacy 8-step questIndex / earned badges without double-granting already received rewards.
 */
export function seedStoryProgressFromLegacy(
  legacyCompletedQuestIds: readonly string[],
  existing?: unknown,
  nowIso?: string,
): StoryProgressState {
  let state = normalizeStoryProgress(existing);
  const completedSet = new Set(state.completedEpisodeIds);
  const claimedSet = new Set(state.claimedRewardEpisodeIds);
  const unlockedSet = new Set(state.unlockedEpisodeIds);

  for (const qId of legacyCompletedQuestIds) {
    const mappedEpId = STORY_LEGACY_QUEST_MAP[qId];
    if (!mappedEpId) continue;
    const ep = STORY_EPISODE_BY_ID[mappedEpId];
    if (!ep || !ep.playable) continue;
    completedSet.add(ep.id);
    claimedSet.add(ep.id);
    unlockedSet.add(ep.id);
    const next = STORY_EPISODES[ep.seq]; // seq is 1-based, so index ep.seq is next episode
    if (next) unlockedSet.add(next.id);
  }

  state = normalizeStoryProgress({
    ...state,
    completedEpisodeIds: [...completedSet],
    claimedRewardEpisodeIds: [...claimedSet],
    unlockedEpisodeIds: [...unlockedSet],
    ...(nowIso ? { updatedAt: nowIso } : {}),
  });
  return state;
}

export function isEpisodeCompleted(progress: StoryProgressState, episodeId: string): boolean {
  return progress.completedEpisodeIds.includes(episodeId);
}

export function isEpisodeRewardClaimed(progress: StoryProgressState, episodeId: string): boolean {
  return progress.claimedRewardEpisodeIds.includes(episodeId);
}

export function isEpisodeUnlocked(progress: StoryProgressState, episodeId: string): boolean {
  const ep = STORY_EPISODE_BY_ID[episodeId];
  if (!ep) return false;
  if (ep.id === FIRST_EPISODE_ID || ep.seq === 1) return true;
  if (progress.completedEpisodeIds.includes(episodeId)) return true;
  if (progress.unlockedEpisodeIds.includes(episodeId)) return true;
  if (ep.prevEpisodeId && progress.completedEpisodeIds.includes(ep.prevEpisodeId)) return true;
  return false;
}

export function getEpisodeStatus(
  progress: StoryProgressState,
  episode: StoryEpisode,
): StoryEpisodeStatus {
  if (!episode.playable) return 'preview';
  if (isEpisodeCompleted(progress, episode.id)) return 'completed';
  if (isEpisodeUnlocked(progress, episode.id)) return 'available';
  return 'locked';
}

export function isStoryBattleWon(
  progress: StoryProgressState,
  episodeId: string,
  battleHookId?: string,
): boolean {
  if (isEpisodeCompleted(progress, episodeId)) return true;
  const hookId = resolveBattleHookId(episodeId, battleHookId);
  if (!hookId) return true;
  return progress.choices[battleWonKey(hookId)] === '1';
}

/**
 * Mark an episode's battle hook as won so the player can seamlessly resume
 * into `postBattleDialogue` and reward claim after returning from `BattleStage`.
 */
export function markStoryBattleWon(
  progress: StoryProgressState,
  episodeId: string,
  battleHookId?: string,
  nowIso?: string,
): StoryProgressState {
  const hookId = resolveBattleHookId(episodeId, battleHookId);
  if (!hookId) return progress;
  const key = battleWonKey(hookId);
  const unlocked = progress.unlockedEpisodeIds.includes(episodeId)
    ? progress.unlockedEpisodeIds
    : STORY_EPISODE_BY_ID[episodeId]
      ? [...progress.unlockedEpisodeIds, episodeId]
      : progress.unlockedEpisodeIds;

  return {
    ...progress,
    unlockedEpisodeIds: unlocked,
    activeEpisodeId: STORY_EPISODE_BY_ID[episodeId] ? episodeId : progress.activeEpisodeId,
    choices: {
      ...progress.choices,
      [key]: '1',
    },
    ...(nowIso ? { updatedAt: nowIso } : {}),
  };
}

/**
 * Record a player's interactive narrative choice flag.
 */
export function recordStoryChoice(
  progress: StoryProgressState,
  flag: string,
  value: string,
  nowIso?: string,
): StoryProgressState {
  if (!flag || flag.startsWith(BATTLE_WON_PREFIX)) return progress;
  return {
    ...progress,
    choices: {
      ...progress.choices,
      [flag]: value,
    },
    ...(nowIso ? { updatedAt: nowIso } : {}),
  };
}

/**
 * Extract only narrative player choices (excluding internal battle-won flags).
 */
export function getPlayerStoryChoices(progress: StoryProgressState): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(progress.choices)) {
    if (!k.startsWith(BATTLE_WON_PREFIX)) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Idempotently mark an episode's reward as claimed.
 * Never returns `granted: true` twice for the same episode or for preview-only episodes.
 */
export function markStoryRewardClaimed(
  progress: StoryProgressState,
  episodeId: string,
  nowIso?: string,
): ClaimStoryRewardResult {
  const ep = STORY_EPISODE_BY_ID[episodeId];
  if (!ep || !ep.playable || !ep.reward) {
    return { progress, granted: false, reward: null };
  }
  if (progress.claimedRewardEpisodeIds.includes(episodeId)) {
    return { progress, granted: false, reward: null };
  }
  const claimedSet = new Set([...progress.claimedRewardEpisodeIds, episodeId]);
  const next: StoryProgressState = {
    ...progress,
    claimedRewardEpisodeIds: STORY_EPISODES.filter((item) => claimedSet.has(item.id)).map(
      (item) => item.id,
    ),
    ...(nowIso ? { updatedAt: nowIso } : {}),
  };
  return { progress: next, granted: true, reward: ep.reward };
}

/**
 * Complete a playable story episode, unlock its immediate successor, and
 * return `rewardGranted: true` ONLY on the very first claim (replay NEVER double-grants!).
 */
export function completeStoryEpisode(
  progress: StoryProgressState,
  episodeId: string,
  opts?: { nowIso?: string; markRewardClaimed?: boolean },
): CompleteStoryEpisodeResult {
  const ep = STORY_EPISODE_BY_ID[episodeId];
  const nextEp = ep ? STORY_EPISODES[ep.seq] ?? null : null; // 1-based seq -> next index
  if (!ep || !ep.playable) {
    return {
      progress,
      rewardGranted: false,
      reward: null,
      alreadyCompleted: false,
      alreadyClaimed: false,
      nextEpisodeId: nextEp?.id ?? null,
    };
  }

  const alreadyCompleted = progress.completedEpisodeIds.includes(episodeId);
  const alreadyClaimed = progress.claimedRewardEpisodeIds.includes(episodeId);
  const reward = ep.reward ?? null;
  const shouldClaim = opts?.markRewardClaimed !== false && Boolean(reward) && !alreadyClaimed;

  const completedSet = new Set([...progress.completedEpisodeIds, episodeId]);
  const claimedSet = new Set(progress.claimedRewardEpisodeIds);
  if (shouldClaim) claimedSet.add(episodeId);

  const unlockedSet = new Set([...progress.unlockedEpisodeIds, FIRST_EPISODE_ID, episodeId]);
  if (nextEp) unlockedSet.add(nextEp.id);

  // Also record battle hook as won if the episode has one
  const nextChoices =
    ep.battleHook && progress.choices[battleWonKey(ep.battleHook.id)] !== '1'
      ? { ...progress.choices, [battleWonKey(ep.battleHook.id)]: '1' }
      : progress.choices;

  const nextPlayable =
    nextEp && nextEp.playable && !completedSet.has(nextEp.id)
      ? nextEp
      : STORY_EPISODES.find(
          (item) => item.playable && unlockedSet.has(item.id) && !completedSet.has(item.id),
        ) ?? null;

  const updated: StoryProgressState = {
    ...progress,
    completedEpisodeIds: STORY_EPISODES.filter((item) => completedSet.has(item.id)).map(
      (item) => item.id,
    ),
    claimedRewardEpisodeIds: STORY_EPISODES.filter((item) => claimedSet.has(item.id)).map(
      (item) => item.id,
    ),
    unlockedEpisodeIds: STORY_EPISODES.filter((item) => unlockedSet.has(item.id)).map(
      (item) => item.id,
    ),
    activeEpisodeId: nextPlayable?.id ?? null,
    lastViewedChapter: alreadyCompleted
      ? progress.lastViewedChapter
      : nextPlayable?.chapter ?? ep.chapter,
    choices: nextChoices,
    ...(opts?.nowIso ? { updatedAt: opts.nowIso } : {}),
  };

  return {
    progress: updated,
    rewardGranted: shouldClaim,
    reward: shouldClaim ? reward : null,
    alreadyCompleted,
    alreadyClaimed,
    nextEpisodeId: nextEp?.id ?? null,
  };
}

export function setLastViewedChapter(
  progress: StoryProgressState,
  chapter: number,
): StoryProgressState {
  const nextCh = clampChapter(chapter);
  if (progress.lastViewedChapter === nextCh) return progress;
  return {
    ...progress,
    lastViewedChapter: nextCh,
  };
}

export function getChapterProgress(
  progress: StoryProgressState,
  chapter: number,
): StoryChapterProgress {
  const eps = getStoryChapterEpisodes(chapter);
  const total = eps.length;
  let playable = 0;
  let completed = 0;
  let completedPlayable = 0;
  let unlocked = 0;
  let badgesTotal = 0;
  let badgesEarned = 0;

  for (const ep of eps) {
    const done = isEpisodeCompleted(progress, ep.id);
    if (ep.playable) playable += 1;
    if (done) {
      completed += 1;
      if (ep.playable) completedPlayable += 1;
    }
    if (isEpisodeUnlocked(progress, ep.id)) unlocked += 1;
    if (ep.badgeAwarded) {
      badgesTotal += 1;
      if (done) badgesEarned += 1;
    }
  }

  return {
    chapter,
    total,
    playable,
    completed,
    completedPlayable,
    unlocked,
    previewCount: total - playable,
    badgesTotal,
    badgesEarned,
    percent: total > 0 ? Math.round((completed / total) * 100) : 0,
    playablePercent: playable > 0 ? Math.round((completedPlayable / playable) * 100) : 0,
  };
}

export function getOverallStoryProgress(progress: StoryProgressState): StoryOverallProgress {
  const totalEpisodes = STORY_EPISODES.length;
  let playableEpisodes = 0;
  let completedEpisodes = 0;
  let completedPlayable = 0;
  let badgesTotal = 0;
  let badgesEarned = 0;

  for (const ep of STORY_EPISODES) {
    const done = isEpisodeCompleted(progress, ep.id);
    if (ep.playable) playableEpisodes += 1;
    if (done) {
      completedEpisodes += 1;
      if (ep.playable) completedPlayable += 1;
    }
    if (ep.badgeAwarded) {
      badgesTotal += 1;
      if (done) badgesEarned += 1;
    }
  }

  return {
    totalEpisodes,
    playableEpisodes,
    previewEpisodes: totalEpisodes - playableEpisodes,
    completedEpisodes,
    completedPlayable,
    badgesTotal,
    badgesEarned,
    percent: totalEpisodes > 0 ? Math.round((completedEpisodes / totalEpisodes) * 100) : 0,
    playablePercent:
      playableEpisodes > 0 ? Math.round((completedPlayable / playableEpisodes) * 100) : 0,
  };
}

/**
 * Return the next uncompleted playable episode the player should continue with,
 * or `null` when all currently playable episodes are complete.
 */
export function getNextPlayableEpisode(progress: StoryProgressState): StoryEpisode | null {
  if (progress.activeEpisodeId) {
    const active = STORY_EPISODE_BY_ID[progress.activeEpisodeId];
    if (
      active &&
      active.playable &&
      isEpisodeUnlocked(progress, active.id) &&
      !isEpisodeCompleted(progress, active.id)
    ) {
      return active;
    }
  }

  return (
    STORY_EPISODES.find(
      (ep) =>
        ep.playable &&
        isEpisodeUnlocked(progress, ep.id) &&
        !isEpisodeCompleted(progress, ep.id),
    ) ?? null
  );
}
