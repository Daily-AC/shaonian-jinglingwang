/**
 * Clean-Room V2 3.3r Sunlit Illustrated Adventure Scrapbook (`StoryJournalV2.tsx`).
 *
 * Strictly follows `docs/v2-art-bible.md`:
 *   - 100% UI-shell / character physical separation: blank hand-painted RGBA scrapbook & stamp
 *     cutouts (`public/assets/v2/story/*`) + verbatim in-repo map & NPC sprites (zero AI redraw drift!)
 *   - Airy daytime sky-blue scrim (never muddy dark black curtain)
 *   - 10 chapter bookmark flags strictly inside anchor palette (gold active / sky playable / sand preview)
 *   - Left warm-cream page: tilted taped polaroid vista + breakout verbatim NPC portrait + crimson wax seal
 *   - Right warm-cream page: dark-chocolate legible typography + 2-row scalloped postage-stamp tickets
 *     with 1:1 visual-state binding (zero gray pagination dots, zero state mismatch) + clearly separated CTAs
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

const PRIMARY_CTA_TEXT: Record<V2EpisodeStatus, string> = {
  available: '出发！',
  completed: '重温',
  preview: '抢先看',
  locked: '回当前',
};

function resolveStampSprite(status: V2EpisodeStatus, active: boolean): string {
  // Never replace a locked episode's padlock with an unlocked golden star
  if (status === 'locked') return './assets/v2/story/stamp_locked_sky.png';
  if (active) return './assets/v2/story/stamp_active_gold.png';
  if (status === 'completed') return './assets/v2/story/stamp_done_cream.png';
  return './assets/v2/story/stamp_avail_cream.png';
}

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

  const handlePrimaryAction = (): void => {
    playClick();
    if (status === 'locked') {
      setSelectedEpisodeId(nextPlayable.id);
      return;
    }
    onClose();
    onPlayEpisode(episode.id);
  };

  const leftChapters = STORY_CHAPTERS.slice(0, 5);
  const rightChapters = STORY_CHAPTERS.slice(5, 10);
  const pearlsReward = episode.reward?.pearls ?? 0;
  const stampsReward = episode.reward?.stamps ?? 0;
  const isSixCol = chapterEpisodes.length > 10;

  const renderChapterTab = (ch: (typeof STORY_CHAPTERS)[number]) => {
    const summary = getV2ChapterProgress(storyState, ch.chapter);
    const active = ch.chapter === episode.chapter;
    const isPreviewChapter = summary.playable === 0;
    const isChapterUnlocked = summary.completed > 0 || summary.hasAvailable;
    const shortCode = CHAPTER_SHORT_NAMES[ch.chapter] ?? ch.code;
    const tabBg = active
      ? './assets/v2/story/tab_active_gold.png'
      : isChapterUnlocked
        ? './assets/v2/story/tab_idle_sky.png'
        : './assets/v2/story/tab_preview_amber.png';

    return (
      <button
        key={ch.chapter}
        type="button"
        className={`v2-sb-tab${active ? ' v2-sb-tab--active' : ''}${!isChapterUnlocked || isPreviewChapter ? ' v2-sb-tab--muted' : ''}`}
        data-testid={`v2-story-ch-${ch.chapter}`}
        aria-current={active ? 'step' : undefined}
        onClick={() => handleSelectChapter(ch.chapter)}
      >
        <img src={assetUrl(tabBg)} alt="" className="v2-sb-tab-bg" aria-hidden="true" />
        <span className="v2-sb-tab-code">{shortCode}</span>
      </button>
    );
  };

  return (
    <div
      className="v2-sb-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="主线手账"
      data-testid="v2-story-journal"
      onClick={onClose}
    >
      <div className="v2-sb-shell" onClick={(ev) => ev.stopPropagation()}>
        {/* 10 Top Bookmark Index Flags tucked cleanly behind top book edge */}
        <nav className="v2-sb-tabs" aria-label="主线十章切换" data-testid="v2-story-chapters">
          <div className="v2-sb-tabs-group">{leftChapters.map(renderChapterTab)}</div>
          <div className="v2-sb-tabs-spacer" aria-hidden="true" />
          <div className="v2-sb-tabs-group">{rightChapters.map(renderChapterTab)}</div>
        </nav>

        {/* Winged Sunny Ivory-Gold Crest Ribbon (`sunny_evo_scroll.png`) */}
        <div className="v2-sb-crest">
          <img
            src={assetUrl('./assets/v2/ceremony/sunny_evo_scroll.png')}
            alt=""
            className="v2-sb-crest-bg"
            aria-hidden="true"
          />
          <span className="v2-sb-crest-text">主线手账</span>
        </div>

        {/* Glossy Round Close Medallion outside top-right book corner */}
        <button
          type="button"
          className="v2-sb-close"
          data-testid="v2-story-close"
          aria-label="关闭主线手账"
          onClick={() => {
            playClick();
            onClose();
          }}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="v2-sb-close-img"
            aria-hidden="true"
          />
        </button>

        {/* Open Sunlit Ivory-Cream Adventure Scrapbook (`storybook_spread.png`) */}
        <div className="v2-sb-book">
          <img
            src={assetUrl('./assets/v2/story/storybook_spread.png')}
            alt=""
            className="v2-sb-book-bg"
            aria-hidden="true"
          />

          <div className="v2-sb-spread">
            {/* LEFT CREAM PAGE: Taped Tilted Postcard + Verbatim Breakout NPC + Wax Badge Seal */}
            <div className="v2-sb-page-left">
              <div className="v2-sb-polaroid">
                <span className="v2-sb-tape v2-sb-tape--tr" aria-hidden="true" />
                <span className="v2-sb-tape v2-sb-tape--bl" aria-hidden="true" />

                <div className="v2-sb-photo-crop">
                  <img
                    src={assetUrl(sceneArtPath)}
                    alt={targetMapDef?.name ?? episode.title}
                    className="v2-sb-photo-img"
                    onError={(ev) => applyLocalAssetFallback(ev.currentTarget)}
                  />
                </div>

                {episode.badgeAwarded && (
                  <div className="v2-sb-seal" data-testid="v2-story-wax-seal">
                    <img
                      src={assetUrl('./assets/v2/story/wax_seal_badge.png')}
                      alt=""
                      className="v2-sb-seal-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-sb-seal-text">{episode.badgeAwarded}</span>
                  </div>
                )}

                {portraitPath && (
                  <div className="v2-sb-npc-wrap" aria-hidden="true">
                    <span className="v2-sb-npc-shadow" />
                    <img
                      src={assetUrl(portraitPath)}
                      alt=""
                      className="v2-sb-npc-img"
                      data-testid="v2-story-npc"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT CREAM PAGE: Clean Editorial Copy + Scalloped Postage Stamps + Separated CTAs */}
            <section className="v2-sb-page-right">
              <div className="v2-sb-head">
                <div className="v2-sb-tag">
                  <img
                    src={assetUrl('./assets/v2/story/story_nameplate_sky.png')}
                    alt=""
                    className="v2-sb-tag-bg"
                    aria-hidden="true"
                  />
                  <span className="v2-sb-tag-text">
                    {episode.label}
                    {targetMapDef ? ` · ${targetMapDef.name}` : ''}
                  </span>
                </div>

                <h2 className="v2-sb-title" data-testid="v2-story-ep-title">
                  {episode.title}
                </h2>
                <p className="v2-sb-summary">{episode.summary}</p>
                {status === 'locked' && prevEpisode && (
                  <p className="v2-sb-lock-note">
                    完成「{prevEpisode.label} · {prevEpisode.title}」后解锁
                  </p>
                )}
              </div>

              {/* 2-Row Scalloped Postage-Stamp Episode Grid (strict 1:1 status sprite mapping!) */}
              <div
                className={`v2-sb-stamps${isSixCol ? ' v2-sb-stamps--six' : ''}`}
                aria-label="本章节集数选择"
                data-testid="v2-story-ep-strip"
              >
                {chapterEpisodes.map((item, idx) => {
                  const itemStatus = getV2EpisodeStatus(storyState, item);
                  const active = item.id === episode.id;
                  const stampBg = resolveStampSprite(itemStatus, active);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`v2-sb-stamp v2-sb-stamp--${itemStatus}${active ? ' v2-sb-stamp--active' : ''}`}
                      data-testid={`v2-story-ep-${item.id}`}
                      data-stamp-status={itemStatus}
                      aria-label={`${item.label} ${item.title}`}
                      aria-pressed={active}
                      onClick={() => {
                        playClick();
                        setSelectedEpisodeId(item.id);
                      }}
                    >
                      <img src={assetUrl(stampBg)} alt="" className="v2-sb-stamp-bg" aria-hidden="true" />
                      <span className="v2-sb-stamp-num">{idx + 1}</span>
                    </button>
                  );
                })}
              </div>

              {/* Bottom Rewards & Cleanly Separated Action Pair */}
              <div className="v2-sb-footer">
                <div className="v2-sb-rewards" aria-label="本集奖励">
                  {episode.playable && pearlsReward > 0 && (
                    <span className="v2-sb-reward-item">
                      <img
                        src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                        alt=""
                        className="v2-sb-reward-icon"
                        aria-hidden="true"
                      />
                      <span>{pearlsReward.toLocaleString()}</span>
                    </span>
                  )}
                  {episode.playable && stampsReward > 0 && (
                    <span className="v2-sb-reward-item">
                      <img
                        src={assetUrl('./assets/v2/overworld/icon_stamp_reward.png')}
                        alt=""
                        className="v2-sb-reward-icon"
                        aria-hidden="true"
                      />
                      <span>×{stampsReward}</span>
                    </span>
                  )}
                  {(!episode.playable || (pearlsReward === 0 && stampsReward === 0)) && (
                    <span className="v2-sb-reward-tag">
                      {episode.playable ? '主线推进' : '抢先预览 · 开放后可领奖'}
                    </span>
                  )}
                </div>

                <div className="v2-sb-actions">
                  {episode.mapId && episode.mapId !== currentMapId && (
                    <button
                      type="button"
                      className="v2-sb-map-btn"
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
                      <img
                        src={assetUrl('./assets/v2/story/story_episode_ticket.png')}
                        alt=""
                        className="v2-sb-btn-bg"
                        aria-hidden="true"
                      />
                      <span className="v2-sb-map-label">去城镇</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="v2-sb-go-btn"
                    data-testid="v2-story-play-btn"
                    onClick={handlePrimaryAction}
                  >
                    <img
                      src={assetUrl('./assets/v2/story/story_cta_amber.png')}
                      alt=""
                      className="v2-sb-btn-bg"
                      aria-hidden="true"
                    />
                    <span className="v2-sb-go-label">{PRIMARY_CTA_TEXT[status]}</span>
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};

export default StoryJournalV2;
