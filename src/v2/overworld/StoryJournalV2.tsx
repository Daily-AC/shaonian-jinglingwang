/**
 * Clean-Room V2 3.3 Editorial 10-Chapter × 90-Episode Main-Story Journal (`StoryJournalV2.tsx`).
 *
 * Upgraded from 8 hardcoded quests to browse all 90 canonical episodes (32 playable + 58 preview)
 * from `src/data/storyEpisodes.ts` in at most 2 clicks while staying low-density:
 *   - Row 1: Connected horizontal 10-chapter timeline strip (`序幕` + `1章`..`9章`), zero wrapping
 *   - Row 2 Left: Episode map vista with grounded lead NPC portrait (omitted cleanly when unset)
 *   - Row 2 Right: Episode title + 2-line summary, compact single-row numbered episode stepper
 *     (`‹` 1..N `›`), visual Pearl & Stamp icons, optional `前往地点` link + sculpted primary CTA
 *   - Generous inner bezel padding clearing all 4 mitered sapphire corners and top gold V-notch
 */

import React, { useMemo, useState } from 'react';
import type { MapId } from '../../data/types.ts';
import {
  STORY_CHAPTERS,
  STORY_EPISODE_BY_ID,
  STORY_EPISODES,
  getStoryChapterEpisodes,
} from '../../data/storyEpisodes.ts';
import { MAPS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import {
  getV2ChapterProgress,
  getV2EpisodeStatus,
  getV2NextPlayableEpisode,
  getV2OverallStoryStats,
  resolveEpisodeLeadPortrait,
  resolveStoryBackdrop,
  type V2EpisodeStatus,
  type V2StoryState,
} from './storyRuntime.ts';
import './StoryJournalV2.css';

export interface StoryJournalV2Props {
  currentMapId: MapId;
  playerGender: 'boy' | 'girl';
  storyState: V2StoryState;
  onPlayEpisode: (episodeId: string) => void;
  onNavigateMap: (targetMap: MapId) => void;
  onClose: () => void;
}

const CHAPTER_SHORT_NAMES: readonly string[] = [
  '序幕',
  '1章',
  '2章',
  '3章',
  '4章',
  '5章',
  '6章',
  '7章',
  '8章',
  '9章',
];

const STATUS_BADGE_TEXT: Record<V2EpisodeStatus, string> = {
  completed: '已通关',
  available: '可播放',
  locked: '待解锁',
  preview: '抢先预览',
};

const PRIMARY_CTA_TEXT: Record<V2EpisodeStatus, string> = {
  available: '开始播放',
  completed: '重温本集',
  preview: '抢先预览',
  locked: '去当前集',
};

export const StoryJournalV2: React.FC<StoryJournalV2Props> = ({
  currentMapId,
  playerGender,
  storyState,
  onPlayEpisode,
  onNavigateMap,
  onClose,
}) => {
  const nextPlayable = useMemo(() => getV2NextPlayableEpisode(storyState), [storyState]);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>(() => nextPlayable.id);

  const episode = useMemo(
    () => STORY_EPISODE_BY_ID[selectedEpisodeId] ?? nextPlayable ?? STORY_EPISODES[0]!,
    [nextPlayable, selectedEpisodeId],
  );
  const chapterEpisodes = useMemo(
    () => getStoryChapterEpisodes(episode.chapter),
    [episode.chapter],
  );
  const epIndexInChapter = useMemo(
    () => Math.max(0, chapterEpisodes.findIndex((item) => item.id === episode.id)),
    [chapterEpisodes, episode.id],
  );
  const overallStats = useMemo(() => getV2OverallStoryStats(storyState), [storyState]);
  const status = getV2EpisodeStatus(storyState, episode);
  const prevEpisode = episode.prevEpisodeId ? STORY_EPISODE_BY_ID[episode.prevEpisodeId] : null;
  const targetMapDef = episode.mapId ? MAPS[episode.mapId] : undefined;
  const sceneArtPath = resolveStoryBackdrop(episode.mapId);
  const portraitPath = useMemo(
    () => resolveEpisodeLeadPortrait(episode, playerGender),
    [episode, playerGender],
  );

  useV2EscapeHatch('v2-story-esc', true, onClose, 82);

  const playClick = (): void => {
    try {
      audio.playSfx('click');
    } catch {
      // ignore
    }
  };

  const handleSelectChapter = (chapterNum: number): void => {
    playClick();
    const eps = getStoryChapterEpisodes(chapterNum);
    if (eps.length === 0) return;
    const preferred =
      eps.find((item) => getV2EpisodeStatus(storyState, item) === 'available') ?? eps[0]!;
    setSelectedEpisodeId(preferred.id);
  };

  const handleStepEpisode = (delta: -1 | 1): void => {
    const nextIdx = epIndexInChapter + delta;
    if (nextIdx < 0 || nextIdx >= chapterEpisodes.length) return;
    playClick();
    setSelectedEpisodeId(chapterEpisodes[nextIdx]!.id);
  };

  const handlePrimaryAction = (): void => {
    playClick();
    if (status === 'locked') {
      setSelectedEpisodeId(nextPlayable.id);
      return;
    }
    onClose();
    onPlayEpisode(episode.id);
  };

  const pearlsReward = episode.reward?.pearls ?? 0;
  const stampsReward = episode.reward?.stamps ?? 0;

  return (
    <div
      className="v2-story-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="趣丸岛主线绘本"
      data-testid="v2-story-journal"
      onClick={onClose}
    >
      <div className="v2-story-frame" onClick={(ev) => ev.stopPropagation()}>
        <img
          src={assetUrl('./assets/v2/overworld/hud_drawer_panel.png')}
          alt=""
          className="v2-story-frame-bg"
          aria-hidden="true"
        />

        {/* Centered Top Title Ribbon */}
        <div className="v2-story-title-ribbon">
          <img
            src={assetUrl('./assets/v2/overworld/dialogue_nameplate_v2.png')}
            alt=""
            className="v2-story-ribbon-bg"
            aria-hidden="true"
          />
          <span className="v2-story-ribbon-text">
            趣丸岛物语 · {overallStats.completed}/{overallStats.playable} 集
          </span>
        </div>

        {/* Sculpted Round Metallic Close Medallion pinned cleanly on top-right corner */}
        <button
          type="button"
          className="v2-story-close"
          data-testid="v2-story-close"
          aria-label="关闭主线绘本"
          onClick={() => {
            playClick();
            onClose();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-story-close-img"
            aria-hidden="true"
          />
        </button>

        {/* Connected Horizontal 10-Chapter Timeline Strip (序幕 + 1章..9章, zero truncation) */}
        <nav className="v2-story-strip" aria-label="主线十章切换" data-testid="v2-story-chapters">
          <div className="v2-story-track" aria-hidden="true">
            <div
              className="v2-story-track-fill"
              style={{
                width: `${STORY_CHAPTERS.length > 1 ? (episode.chapter / (STORY_CHAPTERS.length - 1)) * 100 : 0}%`,
              }}
            />
          </div>
          {STORY_CHAPTERS.map((ch) => {
            const summary = getV2ChapterProgress(storyState, ch.chapter);
            const active = ch.chapter === episode.chapter;
            const isPreviewChapter = summary.playable === 0;
            const shortCode = CHAPTER_SHORT_NAMES[ch.chapter] ?? ch.code;
            const cls = [
              'v2-story-tab',
              active ? 'v2-story-tab--active' : '',
              summary.allPlayableDone ? 'v2-story-tab--done' : '',
              isPreviewChapter ? 'v2-story-tab--preview' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={ch.chapter}
                type="button"
                className={cls}
                data-testid={`v2-story-ch-${ch.chapter}`}
                aria-current={active ? 'step' : undefined}
                onClick={() => handleSelectChapter(ch.chapter)}
              >
                <span className="v2-story-tab-dot" aria-hidden="true" />
                <span className="v2-story-tab-code">{shortCode}</span>
              </button>
            );
          })}
        </nav>

        {/* Illustrated Storybook Spread: Scenic Map Vista + Lead Portrait Left | Focused Copy Right */}
        <div className="v2-story-spread">
          <div className="v2-story-scene-card">
            <img
              src={assetUrl(sceneArtPath)}
              alt={targetMapDef?.name ?? episode.title}
              className="v2-story-scene-img"
              onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
            />
            <div className="v2-story-scene-shade" aria-hidden="true" />
            {targetMapDef && (
              <span className="v2-story-scene-loc">✦ {targetMapDef.name}</span>
            )}
            {portraitPath && (
              <>
                <span className="v2-story-scene-shadow" aria-hidden="true" />
                <img
                  src={assetUrl(portraitPath)}
                  alt=""
                  className="v2-story-scene-npc"
                  aria-hidden="true"
                />
              </>
            )}
          </div>

          <section className="v2-story-detail">
            <div className="v2-story-head">
              <div className="v2-story-meta-row">
                <span className="v2-story-act-kicker">
                  {episode.label} · {STATUS_BADGE_TEXT[status]}
                </span>
                {episode.badgeAwarded && (
                  <span className="v2-story-badge-note">✦ {episode.badgeAwarded}</span>
                )}
              </div>
              <h2 className="v2-story-act-title" data-testid="v2-story-ep-title">
                {episode.title}
              </h2>
              <p className="v2-story-act-summary">{episode.summary}</p>
              {status === 'locked' && prevEpisode && (
                <p className="v2-story-lock-hint">
                  完成「{prevEpisode.label} · {prevEpisode.title}」后解锁
                </p>
              )}
            </div>

            {/* Single-row Episode Stepper (2 clicks total to reach any of the 90 episodes) */}
            <div className="v2-story-ep-picker" aria-label="本章节集数选择" data-testid="v2-story-ep-strip">
              <button
                type="button"
                className="v2-story-step-btn"
                aria-label="上一集"
                disabled={epIndexInChapter <= 0}
                onClick={() => handleStepEpisode(-1)}
              >
                ‹
              </button>
              <div className="v2-story-ep-dots">
                {chapterEpisodes.map((item, idx) => {
                  const itemStatus = getV2EpisodeStatus(storyState, item);
                  const active = item.id === episode.id;
                  const cls = [
                    'v2-story-ep-num',
                    `v2-story-ep-num--${itemStatus}`,
                    active ? 'v2-story-ep-num--active' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={cls}
                      data-testid={`v2-story-ep-${item.id}`}
                      aria-label={`${item.label} ${item.title}`}
                      aria-pressed={active}
                      onClick={() => {
                        playClick();
                        setSelectedEpisodeId(item.id);
                      }}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="v2-story-step-btn"
                aria-label="下一集"
                disabled={epIndexInChapter >= chapterEpisodes.length - 1}
                onClick={() => handleStepEpisode(1)}
              >
                ›
              </button>
            </div>

            <div className="v2-story-bottom">
              <div className="v2-story-rewards" aria-label="本集奖励">
                {pearlsReward > 0 && (
                  <span className="v2-story-reward-chip">
                    <img
                      src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                      alt=""
                      className="v2-story-reward-icon"
                      aria-hidden="true"
                    />
                    <span>{pearlsReward.toLocaleString()}</span>
                  </span>
                )}
                {stampsReward > 0 && (
                  <span className="v2-story-reward-chip">
                    <img
                      src={assetUrl('./assets/v2/overworld/icon_stamp_reward.png')}
                      alt=""
                      className="v2-story-reward-icon"
                      aria-hidden="true"
                    />
                    <span>×{stampsReward}</span>
                  </span>
                )}
                {pearlsReward === 0 && stampsReward === 0 && (
                  <span className="v2-story-reward-empty">
                    {episode.playable ? '主线推进章节' : '预告片断 · 90 集全收录'}
                  </span>
                )}
              </div>

              <div className="v2-story-actions">
                {episode.mapId && episode.mapId !== currentMapId && (
                  <button
                    type="button"
                    className="v2-story-map-link"
                    data-testid="v2-story-go-map"
                    onClick={() => {
                      try {
                        audio.playSfx('warp');
                      } catch {
                        // ignore
                      }
                      onClose();
                      onNavigateMap(episode.mapId!);
                    }}
                  >
                    前往地点
                  </button>
                )}

                <button
                  type="button"
                  className="v2-story-go-btn"
                  data-testid="v2-story-play-btn"
                  onClick={handlePrimaryAction}
                >
                  <img
                    src={assetUrl('./assets/v2/overworld/dialogue_choice_btn.png')}
                    alt=""
                    className="v2-story-go-bg"
                    aria-hidden="true"
                  />
                  <span className="v2-story-go-label">{PRIMARY_CTA_TEXT[status]}</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default StoryJournalV2;
