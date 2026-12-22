/** Story presentation for the active character. Progress and rewards use the
 * same slot as the classic client. Older browser-only records cannot be
 * attributed safely, so leave those records untouched.
 */
import { SHANBEI_SCENE } from '../../data/scenery.ts';
import { completeStoryEpisode, getEpisodeStatus, isStoryBattleWon } from '../../engine/storyProgress.ts';
import { readSlotStory, storyRewardPatch, writeSlotStory } from '../../engine/storySave.ts';
import type { V2SaveState } from '../runtime/v2SaveKernel.ts';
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
  STORY_EPISODE_BY_ID,
  STORY_EPISODES,
  STORY_PLAYABLE_EPISODES,
  STORY_TOTAL_EPISODES,
  getStoryChapterEpisodes,
  getStoryEpisode,
} from '../../data/storyEpisodes.ts';
import { ITEMS, MAPS } from '../../data/world.ts';
import { createSpriteInstance } from '../../engine/core.ts';
import type {
  V2BattleBagSlot,
  V2BattleMode,
  V2BattlePreset,
  V2BattleTerrain,
} from '../battle/battleTypes.ts';
import { getNpcAssetPath } from '../runtime/scenePrewarmer.ts';

export type V2EpisodeStatus = 'completed' | 'available' | 'locked' | 'preview';

export interface V2StoryState {
  readonly progress: StoryProgressState;
  readonly earnedBadges: readonly string[];
}

export interface V2StoryCompletionResult {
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

const DEFAULT_FALLBACK_BG = SHANBEI_SCENE;

const STORY_BATTLE_BAG: readonly V2BattleBagSlot[] = [
  { itemId: 'ball_normal', count: 6 },
  { itemId: 'ball_great', count: 4 },
  { itemId: 'potion_mid', count: 5 },
  { itemId: 'pp_elixir', count: 3 },
  { itemId: 'status_cure', count: 4 },
];

export function getV2EpisodeStatus(state: V2StoryState, episode: StoryEpisode): V2EpisodeStatus {
  return getEpisodeStatus(state.progress, episode);
}

export function completeV2StoryEpisode(
  save: V2SaveState,
  episodeId: string,
): { nextSave: V2SaveState; result: V2StoryCompletionResult } {
  const episode = getStoryEpisode(episodeId);
  const progress = readSlotStory(save);
  const playable = episode?.playable && getEpisodeStatus(progress, episode) !== 'locked'
    && isStoryBattleWon(progress, episodeId);
  const completion = playable
    ? completeStoryEpisode(progress, episodeId, { nowIso: new Date().toISOString() })
    : null;
  const reward = completion?.reward;
  const updated = reward ? { ...save, ...storyRewardPatch(save, reward) } : save;
  return {
    nextSave: completion && (!completion.alreadyCompleted || completion.rewardGranted)
      ? writeSlotStory(updated, completion.progress)
      : save,
    result: {
      firstClear: Boolean(reward),
      isPreview: !playable,
      grantedPearls: reward?.pearls ?? 0,
      grantedStamps: reward?.stamps ?? 0,
      expAll: reward?.expAll ?? 0,
      badgeName: reward?.badgeName ?? (reward && episode?.badgeAwarded) ?? null,
      rewardTitle: reward?.title ?? null,
    },
  };
}

export function getV2NextPlayableEpisode(state: V2StoryState): StoryEpisode {
  const pending = STORY_EPISODES.find(
    (ep) => getV2EpisodeStatus(state, ep) === 'available',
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
  items: Readonly<Record<string, number>> = {},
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
    // A permanent catch must use a ball from this character. Other supplies
    // are borrowed with the story team and never debited from their bag.
    initialBag: forbid ? [] : STORY_BATTLE_BAG.flatMap((slot) => {
      if (ITEMS[slot.itemId]?.category !== 'ball') return [slot];
      const count = items[slot.itemId] ?? 0;
      return mode === 'wild' && count > 0 ? [{ ...slot, count }] : [];
    }),
  };
}
