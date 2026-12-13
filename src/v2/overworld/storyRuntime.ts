/**
 * Clean-Room V2 Story Runtime & Battle-Hook Adapter (`storyRuntime.ts`).
 *
 * Strictly imports read-only domain data (`src/data/*`, `shared/protocol.ts`) and pure engine
 * helpers (`src/engine/core.ts`). Persists progression cleanly in `localStorage` with idempotent
 * first-clear rewards and zero leakage of V2-internal fields into `StoryProgressState.choices`.
 */

import type {
  MapId,
  NpcKey,
  SpriteInstance,
  WeatherType,
} from '../../data/types.ts';
import type { StoryEpisode, StoryProgressState } from '../../../shared/protocol.ts';
import type { StarterId } from '../../data/sprites.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import {
  STORY_CHAPTERS,
  STORY_EPISODE_BY_ID,
  STORY_EPISODES,
  STORY_PLAYABLE_EPISODES,
  STORY_TOTAL_EPISODES,
  getStoryChapterEpisodes,
  getStoryEpisode,
} from '../../data/storyEpisodes.ts';
import { MAPS } from '../../data/world.ts';
import { createSpriteInstance } from '../../engine/core.ts';
import type {
  V2BattleBagSlot,
  V2BattleMode,
  V2BattlePreset,
  V2BattleTerrain,
} from '../battle/battleTypes.ts';
import { getNpcAssetPath } from '../runtime/scenePrewarmer.ts';

export const V2_STORY_STORAGE_KEY = 'snjlw_v2_story_progress_v1';

export type V2EpisodeStatus = 'completed' | 'available' | 'locked' | 'preview';

export interface V2StoryState {
  readonly progress: StoryProgressState;
  readonly wonBattleIds: readonly string[];
  readonly earnedBadges: readonly string[];
}

export interface V2StoryCompletionResult {
  readonly nextState: V2StoryState;
  readonly firstClear: boolean;
  readonly isPreview: boolean;
  readonly grantedPearls: number;
  readonly grantedStamps: number;
  readonly expAll: number;
  readonly badgeName: string | null;
  readonly rewardTitle: string | null;
}

export interface V2ChapterProgressSummary {
  readonly chapter: number;
  readonly total: number;
  readonly playable: number;
  readonly completed: number;
  readonly hasAvailable: boolean;
  readonly allPlayableDone: boolean;
}

export interface V2OverallStoryStats {
  readonly total: number;
  readonly playable: number;
  readonly completed: number;
  readonly badgeCount: number;
}

const DEFAULT_FALLBACK_BG = './assets/maps/map_shanbei.jpg';
const DEFAULT_FIRST_EP_ID = STORY_EPISODES[0]?.id ?? 'ep-01';

const STORY_BATTLE_BAG: readonly V2BattleBagSlot[] = [
  { itemId: 'ball_normal', count: 6 },
  { itemId: 'ball_great', count: 4 },
  { itemId: 'potion_mid', count: 5 },
  { itemId: 'pp_elixir', count: 3 },
  { itemId: 'status_cure', count: 4 },
];

export function createInitialV2StoryState(): V2StoryState {
  return {
    progress: {
      completedEpisodeIds: [],
      claimedRewardEpisodeIds: [],
      unlockedEpisodeIds: [DEFAULT_FIRST_EP_ID],
      activeEpisodeId: DEFAULT_FIRST_EP_ID,
      lastViewedChapter: 0,
      choices: {},
    },
    wonBattleIds: [],
    earnedBadges: [],
  };
}

function uniqueValidStrings(raw: unknown, allowSet?: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item) continue;
    if (allowSet && !allowSet.has(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function sanitizeChoices(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === 'string' && typeof val === 'string') {
      out[key] = val;
    }
  }
  return out;
}

const VALID_EPISODE_IDS = new Set<string>(STORY_EPISODES.map((ep) => ep.id));

export function loadV2StoryState(): V2StoryState {
  const fallback = createInitialV2StoryState();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(V2_STORY_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<{
      progress: Partial<StoryProgressState>;
      wonBattleIds: unknown;
      earnedBadges: unknown;
    }>;
    const prog = parsed?.progress;
    if (!prog || typeof prog !== 'object') return fallback;

    const completedEpisodeIds = uniqueValidStrings(prog.completedEpisodeIds, VALID_EPISODE_IDS);
    const claimedRewardEpisodeIds = uniqueValidStrings(
      prog.claimedRewardEpisodeIds,
      VALID_EPISODE_IDS,
    );
    const unlockedSet = new Set<string>(
      uniqueValidStrings(prog.unlockedEpisodeIds, VALID_EPISODE_IDS),
    );
    unlockedSet.add(DEFAULT_FIRST_EP_ID);

    for (const ep of STORY_EPISODES) {
      if (ep.playable && ep.prevEpisodeId && completedEpisodeIds.includes(ep.prevEpisodeId)) {
        unlockedSet.add(ep.id);
      }
    }

    const activeEpisodeId =
      typeof prog.activeEpisodeId === 'string' && VALID_EPISODE_IDS.has(prog.activeEpisodeId)
        ? prog.activeEpisodeId
        : DEFAULT_FIRST_EP_ID;

    const lastViewedChapter =
      typeof prog.lastViewedChapter === 'number' &&
      Number.isInteger(prog.lastViewedChapter) &&
      prog.lastViewedChapter >= 0 &&
      prog.lastViewedChapter < STORY_CHAPTERS.length
        ? prog.lastViewedChapter
        : 0;

    return {
      progress: {
        completedEpisodeIds,
        claimedRewardEpisodeIds,
        unlockedEpisodeIds: [...unlockedSet],
        activeEpisodeId,
        lastViewedChapter,
        choices: sanitizeChoices(prog.choices),
        updatedAt: typeof prog.updatedAt === 'string' ? prog.updatedAt : undefined,
      },
      wonBattleIds: uniqueValidStrings(parsed.wonBattleIds),
      earnedBadges: uniqueValidStrings(parsed.earnedBadges),
    };
  } catch {
    return fallback;
  }
}

export function saveV2StoryState(state: V2StoryState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(V2_STORY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private browsing errors gracefully
  }
}

export function getV2EpisodeStatus(state: V2StoryState, episode: StoryEpisode): V2EpisodeStatus {
  if (!episode.playable) return 'preview';
  if (state.progress.completedEpisodeIds.includes(episode.id)) return 'completed';
  if (
    episode.id === DEFAULT_FIRST_EP_ID ||
    state.progress.unlockedEpisodeIds.includes(episode.id) ||
    !episode.prevEpisodeId ||
    state.progress.completedEpisodeIds.includes(episode.prevEpisodeId)
  ) {
    return 'available';
  }
  return 'locked';
}

export function recordV2StoryChoice(
  state: V2StoryState,
  flag: string,
  value: string,
): V2StoryState {
  if (!flag || state.progress.choices[flag] === value) return state;
  return {
    ...state,
    progress: {
      ...state.progress,
      choices: {
        ...state.progress.choices,
        [flag]: value,
      },
      updatedAt: new Date().toISOString(),
    },
  };
}

export function isV2StoryBattleWon(state: V2StoryState, hookId: string): boolean {
  return state.wonBattleIds.includes(hookId);
}

export function markV2StoryBattleWon(state: V2StoryState, hookId: string): V2StoryState {
  if (!hookId || state.wonBattleIds.includes(hookId)) return state;
  return {
    ...state,
    wonBattleIds: [...state.wonBattleIds, hookId],
    progress: {
      ...state.progress,
      updatedAt: new Date().toISOString(),
    },
  };
}

export function completeV2StoryEpisode(
  state: V2StoryState,
  episodeId: string,
): V2StoryCompletionResult {
  const episode = getStoryEpisode(episodeId);
  if (!episode) {
    return {
      nextState: state,
      firstClear: false,
      isPreview: false,
      grantedPearls: 0,
      grantedStamps: 0,
      expAll: 0,
      badgeName: null,
      rewardTitle: null,
    };
  }

  if (!episode.playable) {
    const nextState: V2StoryState = {
      ...state,
      progress: {
        ...state.progress,
        lastViewedChapter: episode.chapter,
        updatedAt: new Date().toISOString(),
      },
    };
    return {
      nextState,
      firstClear: false,
      isPreview: true,
      grantedPearls: 0,
      grantedStamps: 0,
      expAll: 0,
      badgeName: null,
      rewardTitle: null,
    };
  }

  const completedSet = new Set(state.progress.completedEpisodeIds);
  completedSet.add(episode.id);

  const claimedSet = new Set(state.progress.claimedRewardEpisodeIds);
  const firstClear = !claimedSet.has(episode.id);

  const unlockedSet = new Set(state.progress.unlockedEpisodeIds);
  unlockedSet.add(DEFAULT_FIRST_EP_ID);
  unlockedSet.add(episode.id);

  const nextSeqEpisode = STORY_EPISODES.find((cand) => cand.seq === episode.seq + 1);
  if (nextSeqEpisode?.playable) {
    unlockedSet.add(nextSeqEpisode.id);
  }

  let grantedPearls = 0;
  let grantedStamps = 0;
  let expAll = 0;
  let badgeName: string | null = null;
  let rewardTitle: string | null = null;
  const badgeSet = new Set(state.earnedBadges);

  if (firstClear) {
    claimedSet.add(episode.id);
    grantedPearls = Math.max(0, episode.reward?.pearls ?? 0);
    grantedStamps = Math.max(0, episode.reward?.stamps ?? 0);
    expAll = Math.max(0, episode.reward?.expAll ?? 0);
    badgeName = episode.reward?.badgeName ?? episode.badgeAwarded ?? null;
    rewardTitle = episode.reward?.title ?? null;
    if (badgeName) {
      badgeSet.add(badgeName);
    }
  }

  const nextActive =
    STORY_EPISODES.find((cand) => cand.playable && !completedSet.has(cand.id)) ??
    STORY_EPISODES.find((cand) => cand.id === episode.id) ??
    STORY_EPISODES[0]!;

  const nextState: V2StoryState = {
    progress: {
      ...state.progress,
      completedEpisodeIds: [...completedSet],
      claimedRewardEpisodeIds: [...claimedSet],
      unlockedEpisodeIds: [...unlockedSet],
      activeEpisodeId: nextActive.id,
      lastViewedChapter: episode.chapter,
      updatedAt: new Date().toISOString(),
    },
    wonBattleIds: state.wonBattleIds,
    earnedBadges: [...badgeSet],
  };

  return {
    nextState,
    firstClear,
    isPreview: false,
    grantedPearls,
    grantedStamps,
    expAll,
    badgeName,
    rewardTitle,
  };
}

export function getV2NextPlayableEpisode(state: V2StoryState): StoryEpisode {
  const pending = STORY_EPISODES.find(
    (ep) => ep.playable && !state.progress.completedEpisodeIds.includes(ep.id),
  );
  if (pending) return pending;
  const lastPlayable = [...STORY_EPISODES].reverse().find((ep) => ep.playable);
  return lastPlayable ?? STORY_EPISODES[0]!;
}

export function getV2NextSequentialEpisode(episodeId: string): StoryEpisode | undefined {
  const current = STORY_EPISODE_BY_ID[episodeId];
  if (!current) return undefined;
  return STORY_EPISODES.find((cand) => cand.seq === current.seq + 1);
}

export function getV2ChapterProgress(
  state: V2StoryState,
  chapter: number,
): V2ChapterProgressSummary {
  const eps = getStoryChapterEpisodes(chapter);
  let playable = 0;
  let completed = 0;
  let hasAvailable = false;
  for (const ep of eps) {
    if (!ep.playable) continue;
    playable += 1;
    const status = getV2EpisodeStatus(state, ep);
    if (status === 'completed') completed += 1;
    if (status === 'available') hasAvailable = true;
  }
  return {
    chapter,
    total: eps.length,
    playable,
    completed,
    hasAvailable,
    allPlayableDone: playable > 0 && completed >= playable,
  };
}

export function getV2OverallStoryStats(state: V2StoryState): V2OverallStoryStats {
  let completed = 0;
  for (const id of state.progress.completedEpisodeIds) {
    if (STORY_EPISODE_BY_ID[id]?.playable) completed += 1;
  }
  return {
    total: STORY_TOTAL_EPISODES,
    playable: STORY_PLAYABLE_EPISODES,
    completed,
    badgeCount: state.earnedBadges.length,
  };
}

export function resolveStoryBackdrop(mapId?: MapId): string {
  if (mapId && mapId in MAPS) {
    return MAPS[mapId].bgImage;
  }
  return DEFAULT_FALLBACK_BG;
}

export function resolveStoryMusicTrack(mapId?: MapId): typeof MAPS.shanbei.musicTrack {
  if (mapId && mapId in MAPS) {
    return MAPS[mapId].musicTrack;
  }
  return MAPS.shanbei.musicTrack;
}

export function resolvePlayerPortrait(gender: 'boy' | 'girl'): string {
  return gender === 'girl'
    ? './assets/v2/onboarding/trainer_girl_v2.png'
    : './assets/v2/onboarding/trainer_boy_v2.png';
}

export function resolveStoryPortrait(
  npcKey: NpcKey | 'player' | 'narrator' | undefined,
  playerGender: 'boy' | 'girl',
): string | null {
  if (!npcKey || npcKey === 'narrator') return null;
  if (npcKey === 'player') return resolvePlayerPortrait(playerGender);
  return getNpcAssetPath(npcKey);
}

export function resolveEpisodeLeadPortrait(
  episode: StoryEpisode,
  playerGender: 'boy' | 'girl',
): string | null {
  for (const line of episode.dialogue) {
    const resolved = resolveStoryPortrait(line.npcKey, playerGender);
    if (resolved) return resolved;
  }
  if (episode.battleHook?.npcKey) {
    return getNpcAssetPath(episode.battleHook.npcKey);
  }
  return null;
}

/** Resolve the primary non-player NPC portrait for dual-actor staging (keeps co-star onscreen when player speaks). */
export function resolveEpisodeCoStarPortrait(episode: StoryEpisode): string | null {
  for (const line of episode.dialogue) {
    if (line.npcKey && line.npcKey !== 'narrator' && line.npcKey !== 'player') {
      return getNpcAssetPath(line.npcKey);
    }
  }
  if (episode.battleHook?.npcKey) {
    return getNpcAssetPath(episode.battleHook.npcKey);
  }
  return null;
}

/** Resolve classic non-shiny sprite path for the player's starter companion (verbatim in-repo asset). */
export function resolveStarterCompanionSprite(starterId: StarterId): string {
  return getSpriteAssetPath(starterId, false);
}

/** Resolve the opponent's ace spirit sprite path for balanced 2v2 VS cut-in staging. */
export function resolveBattleHookAceSprite(episode: StoryEpisode): string | null {
  const team = episode.battleHook?.team;
  if (!team || team.length === 0) return null;
  const ace = team[team.length - 1]!;
  return getSpriteAssetPath(ace.speciesId, Boolean(ace.isShiny));
}

/** Highlight iconic world-building nouns inside frameless narrator cinema subtitles. */
const NARRATOR_KEYWORDS_RE =
  /(精灵球|精灵训练师|精灵王|精灵|趣丸岛|王者之战|光照会|极英团|胜利道馆|胜利勋章|烈焰勋章|森林勋章|大地勋章|钢烈勋章|夏鲁鲁|超进化)/g;

export interface NarratorTextSegment {
  readonly text: string;
  readonly highlight: boolean;
}

export function splitNarratorHighlights(raw: string): NarratorTextSegment[] {
  if (!raw) return [];
  const segments: NarratorTextSegment[] = [];
  let cursor = 0;
  for (const match of raw.matchAll(NARRATOR_KEYWORDS_RE)) {
    const idx = match.index ?? 0;
    if (idx > cursor) {
      segments.push({ text: raw.slice(cursor, idx), highlight: false });
    }
    segments.push({ text: match[0], highlight: true });
    cursor = idx + match[0].length;
  }
  if (cursor < raw.length) {
    segments.push({ text: raw.slice(cursor), highlight: false });
  }
  return segments;
}

export function stripSpeakerAngleBrackets(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/^[<《\s]+|[>》\s]+$/g, '').trim();
}

function resolveBattleTerrain(mapId: MapId): V2BattleTerrain {
  switch (mapId) {
    case 'eco_ice':
    case 'shenshou':
      return 'ice';
    case 'gym_forest':
    case 'eco_bamboo':
      return 'lotus';
    case 'gym_steel':
    case 'battle_center':
    case 'chunlei':
      return 'tech';
    case 'lanxing':
    case 'qijie':
      return 'sand';
    default:
      return 'grass';
  }
}

function resolveBattleWeather(mapId: MapId): WeatherType {
  if (mapId === 'eco_ice' || mapId === 'shenshou') return 'snow';
  return 'clear';
}

function resolveScaledStarterSpecies(starterId: StarterId, level: number): string {
  if (starterId === 'huoxintu') {
    if (level >= 34) return getSpecies('huobaotu').id;
    return getSpecies('huoxintu').id;
  }
  if (starterId === 'boboxiong') {
    if (level >= 34) return getSpecies('mandouxiongmao').id;
    return getSpecies('boboxiong').id;
  }
  if (level >= 34) return getSpecies('caojingshou').id;
  return getSpecies('youyalu').id;
}

function buildStoryPlayerParty(starterId: StarterId, targetLevel: number): SpriteInstance[] {
  const leadLv = Math.max(8, Math.min(80, Math.round(targetLevel + 2)));
  const allyLv = Math.max(7, Math.min(78, Math.round(targetLevel + 1)));
  const leadSpecies = resolveScaledStarterSpecies(starterId, leadLv);

  const roster: SpriteInstance[] = [
    createSpriteInstance(leadSpecies, leadLv, {
      gender: 'M',
      isStarter: true,
      crownTarget: 4,
      nature: '固执',
    }),
    createSpriteInstance(getSpecies(allyLv >= 28 ? 'shuiyuehu' : 'bobo').id, allyLv, {
      gender: 'F',
      crownTarget: 4,
      nature: '温和',
    }),
    createSpriteInstance(getSpecies(allyLv >= 28 ? 'caojingshou' : 'mianmianqiu').id, allyLv, {
      gender: 'M',
      crownTarget: 4,
      nature: '大胆',
    }),
  ];

  if (targetLevel >= 18) {
    roster.push(
      createSpriteInstance(getSpecies('shandianliequan').id, allyLv, {
        gender: 'M',
        crownTarget: 4,
        nature: '顽皮',
      }),
    );
  }
  if (targetLevel >= 30) {
    roster.push(
      createSpriteInstance(getSpecies('mandouxiongmao').id, allyLv, {
        gender: 'M',
        crownTarget: 4,
        nature: '固执',
      }),
    );
  }
  return roster;
}

export function buildStoryBattlePreset(
  episode: StoryEpisode,
  starterId: StarterId = 'huoxintu',
): V2BattlePreset | null {
  const hook = episode.battleHook;
  if (!hook) return null;

  const mapId: MapId = hook.mapId ?? episode.mapId ?? 'shanbei';
  const bgImage = resolveStoryBackdrop(mapId);
  const terrain = resolveBattleTerrain(mapId);
  const weather = resolveBattleWeather(mapId);
  const mode: V2BattleMode =
    hook.kind === 'boss' ? 'boss' : hook.kind === 'wild' ? 'wild' : 'gym';

  const maxEnemyLv = hook.team.reduce((acc, entry) => Math.max(acc, entry.level), 8);
  const recommended = hook.recommendedLevel ?? maxEnemyLv;
  const forbid = Boolean(hook.forbidItemsAndRun);

  return {
    id: mode,
    label: hook.label,
    title: `${episode.label} · ${hook.opponentName}`,
    subtitle: forbid
      ? `${hook.label} · 禁止道具与逃跑（按 ESC 可返回剧情）`
      : `${hook.label} · 推荐 Lv.${recommended}`,
    mode,
    terrain,
    bgImage,
    weather,
    opponentTrainerName: hook.kind === 'wild' ? null : hook.opponentName,
    forbidItems: forbid,
    forbidRun: forbid,
    turnTimerSec: null,
    isOverrideTeam: true,
    buildPlayerParty: () => buildStoryPlayerParty(starterId, recommended),
    buildEnemyParty: () => {
      const source = hook.team.length > 0 ? hook.team : [{ speciesId: 'bobo', level: recommended }];
      return source.map((entry) =>
        createSpriteInstance(getSpecies(entry.speciesId).id, entry.level, {
          isShiny: entry.isShiny,
          crownTarget: hook.kind === 'boss' ? 5 : 3,
        }),
      );
    },
    initialBag: forbid ? [] : STORY_BATTLE_BAG,
  };
}
