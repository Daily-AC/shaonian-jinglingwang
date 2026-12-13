import React, { useEffect, useMemo, useState } from 'react';
import type {
  StoryArc,
  StoryEpisode,
  StoryProgressState,
} from '../../../shared/protocol.ts';
import {
  STORY_CHAPTERS,
  STORY_EPISODE_BY_ID,
  STORY_EPISODES,
  getStoryChapterEpisodes,
} from '../../data/storyEpisodes.ts';
import { audio } from '../../engine/audio.ts';
import {
  GhibliEmptySlot,
  PearlDot,
  UnifiedModal,
} from '../../components/FlashChrome.tsx';
import { HandPaintedIcon } from '../../components/Icons.tsx';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import {
  getChapterProgress,
  getEpisodeStatus,
  getNextPlayableEpisode,
  getOverallStoryProgress,
  isEpisodeCompleted,
  normalizeStoryProgress,
} from '../../engine/storyProgress.ts';
import {
  ARC_PALETTES,
  StoryBadgeMedal,
  StoryGlyph,
  StoryItemIcon,
  StorySpriteThumb,
  formatEpisodeNumberLabel,
  formatStoryItemName,
  getChapterBannerImage,
  getEpisodeBackdropFallback,
} from './storyVisuals.tsx';
import '../../styles/story-ghibli.css';

export type StoryArcFilter = 'all' | StoryArc;

export interface StoryLogModalProps {
  /** Player story progress state (safely normalized internally). */
  progress: StoryProgressState;
  /** Close the log modal. */
  onClose: () => void;
  /** Launch an episode in `StoryEpisodePlayer` (playable, replay, or preview). */
  onOpenEpisode: (episode: StoryEpisode, mode: 'play' | 'replay' | 'preview') => void;
  /** Optional callback when the player selects a chapter tab. */
  onSelectChapter?: (chapter: number) => void;
  /** Optional initial chapter override (`0..9`). */
  initialChapter?: number;
}

const ARC_FILTER_OPTIONS: ReadonlyArray<{
  value: StoryArcFilter;
  label: string;
  dot?: string;
}> = [
  { value: 'all', label: '全部' },
  { value: '光照会', label: '光照会', dot: ARC_PALETTES['光照会'].dot },
  { value: '极英团', label: '极英团', dot: ARC_PALETTES['极英团'].dot },
  { value: '传说', label: '传说', dot: ARC_PALETTES['传说'].dot },
];

/** Shorten long episode summary into a crisp single-line teaser (≤ 26 chars). */
function toShortTeaser(raw: string, maxChars = 25): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const punctIdx = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('、'));
  if (punctIdx >= 14) {
    return `${cut.slice(0, punctIdx)}…`;
  }
  return `${cut}…`;
}

export const StoryLogModal: React.FC<StoryLogModalProps> = ({
  progress: rawProgress,
  onClose,
  onOpenEpisode,
  onSelectChapter,
  initialChapter,
}) => {
  const progress = useMemo(() => normalizeStoryProgress(rawProgress), [rawProgress]);
  const [selectedChapter, setSelectedChapter] = useState<number>(
    initialChapter ?? progress.lastViewedChapter ?? 0,
  );
  const [arcFilter, setArcFilter] = useState<StoryArcFilter>('all');
  const [heroImgStage, setHeroImgStage] = useState<'primary' | 'fallback' | 'hidden'>('primary');

  useEffect(() => {
    if (typeof initialChapter === 'number' && Number.isFinite(initialChapter)) {
      setSelectedChapter(initialChapter);
    }
  }, [initialChapter]);

  const overall = useMemo(() => getOverallStoryProgress(progress), [progress]);
  const nextEpisode = useMemo(() => getNextPlayableEpisode(progress), [progress]);

  const chapterMatchCounts = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const ch of STORY_CHAPTERS) {
      const eps = getStoryChapterEpisodes(ch.chapter);
      counts[ch.chapter] =
        arcFilter === 'all' ? eps.length : eps.filter((ep) => ep.arc === arcFilter).length;
    }
    return counts;
  }, [arcFilter]);

  const activeChapter =
    STORY_CHAPTERS.find((c) => c.chapter === selectedChapter) ?? STORY_CHAPTERS[0];

  useEffect(() => {
    setHeroImgStage('primary');
  }, [activeChapter.chapter]);

  const activeChapterProgress = useMemo(
    () => getChapterProgress(progress, activeChapter.chapter),
    [progress, activeChapter.chapter],
  );

  const activeChapterEpisodes = useMemo(
    () => getStoryChapterEpisodes(activeChapter.chapter),
    [activeChapter.chapter],
  );

  const visibleEpisodes = useMemo(() => {
    if (arcFilter === 'all') return activeChapterEpisodes;
    return activeChapterEpisodes.filter((ep) => ep.arc === arcFilter);
  }, [activeChapterEpisodes, arcFilter]);

  const handleSelectChapter = (chapterNum: number) => {
    if (chapterNum !== selectedChapter) {
      audio.playSfx('pageFlip');
    }
    setSelectedChapter(chapterNum);
    onSelectChapter?.(chapterNum);
  };

  const handleArcChange = (nextArc: StoryArcFilter) => {
    audio.playSfx('cardSnap');
    setArcFilter(nextArc);
    if (nextArc !== 'all') {
      const currentHasAny = getStoryChapterEpisodes(selectedChapter).some(
        (ep) => ep.arc === nextArc,
      );
      if (!currentHasAny) {
        const firstMatch = STORY_CHAPTERS.find((ch) =>
          getStoryChapterEpisodes(ch.chapter).some((ep) => ep.arc === nextArc),
        );
        if (firstMatch) {
          setSelectedChapter(firstMatch.chapter);
          onSelectChapter?.(firstMatch.chapter);
        }
      }
    }
  };

  const handleContinueMainline = () => {
    audio.playSfx('cardSnap');
    if (nextEpisode) {
      setSelectedChapter(nextEpisode.chapter);
      onSelectChapter?.(nextEpisode.chapter);
      onOpenEpisode(nextEpisode, 'play');
      return;
    }
    const firstEp = STORY_EPISODES[0];
    if (firstEp) {
      setSelectedChapter(firstEp.chapter);
      onSelectChapter?.(firstEp.chapter);
      onOpenEpisode(firstEp, isEpisodeCompleted(progress, firstEp.id) ? 'replay' : 'play');
    }
  };

  const primaryBannerPath = getChapterBannerImage(activeChapter.chapter);
  const fallbackBannerPath = getEpisodeBackdropFallback(activeChapter.chapter);
  const heroSrc =
    heroImgStage === 'primary'
      ? assetUrl(primaryBannerPath)
      : heroImgStage === 'fallback'
        ? assetUrl(fallbackBannerPath)
        : null;

  const isOverallDone =
    overall.playableEpisodes > 0 && overall.completedPlayable >= overall.playableEpisodes;

  const headerRight = (
    <div className="story-gh-header-stats">
      <span className="story-gh-header-pill">
        <StoryBadgeMedal badgeName="胜利勋章" size={16} />
        <span>
          勋章 {overall.badgesEarned} / {overall.badgesTotal}
        </span>
      </span>
    </div>
  );

  return (
    <UnifiedModal
      modalId="story_log"
      title="冒险故事书"
      icon="book"
      variant="wood_parchment"
      width={1060}
      height={636}
      maxHeight={644}
      onClose={onClose}
      headerRight={headerRight}
      bodyClassName="story-gh-modal-body"
    >
      {/* Top Hero Picture-Book Banner */}
      <section className="story-gh-hero" aria-label="当前章节封面">
        {heroSrc && (
          <img
            src={heroSrc}
            alt={`${activeChapter.code} ${activeChapter.title}`}
            className="story-gh-hero-img"
            draggable={false}
            onError={(e) => {
              if (applyLocalAssetFallback(e.currentTarget)) return;
              if (heroImgStage === 'primary' && primaryBannerPath !== fallbackBannerPath) {
                setHeroImgStage('fallback');
              } else {
                setHeroImgStage('hidden');
              }
            }}
          />
        )}
        <div className="story-gh-hero-scrim" aria-hidden="true" />
        <div className="story-gh-hero-frame" aria-hidden="true" />

        <div className="story-gh-hero-top">
          <div className="story-gh-progress-pill">
            <HandPaintedIcon name="star" size={16} />
            <span>
              已完成 {overall.completedPlayable} / {overall.playableEpisodes} 集
            </span>
            <span className="story-gh-progress-track" aria-hidden="true">
              <span
                className={`story-gh-progress-fill${isOverallDone ? ' story-gh-progress-fill--done' : ''}`}
                style={{ display: 'block', width: `${overall.playablePercent}%` }}
              />
            </span>
          </div>

          {activeChapter.badges.length > 0 && (
            <div className="story-gh-hero-badges" title="本章可收集的道馆勋章">
              <span>本章勋章</span>
              {activeChapter.badges.map((badgeName) => {
                const badgeEp = activeChapterEpisodes.find((e) => e.badgeAwarded === badgeName);
                const earned = badgeEp ? isEpisodeCompleted(progress, badgeEp.id) : false;
                return (
                  <span
                    key={badgeName}
                    title={earned ? `${badgeName}（已获得）` : `${badgeName}（未获得）`}
                    style={{ display: 'inline-flex', alignItems: 'center' }}
                  >
                    <StoryBadgeMedal badgeName={badgeName} earned={earned} size={18} />
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div className="story-gh-hero-bottom">
          <div className="story-gh-hero-copy">
            <h2 className="story-gh-hero-title">
              {activeChapter.code} · {activeChapter.title}
            </h2>
            <p className="story-gh-hero-sub" title={activeChapter.subtitle}>
              {activeChapter.subtitle || '踏上趣丸岛，和精灵伙伴一起开启新冒险！'}
            </p>
          </div>

          <button
            type="button"
            className="story-gh-hero-cta"
            onClick={handleContinueMainline}
          >
            <StoryGlyph name="play" size={17} color="#240D02" />
            <span>{nextEpisode ? '继续下一集' : '从头重温'}</span>
            {nextEpisode && (
              <span className="story-gh-hero-cta-sub">
                {formatEpisodeNumberLabel(nextEpisode)}
              </span>
            )}
          </button>
        </div>
      </section>

      {/* Clean Horizontal Chapter Bookmark Tabs + Single Compact Arc Filter */}
      <div className="story-gh-nav-group">
        <div
          className="story-gh-tabs-strip"
          role="tablist"
          aria-label="选择故事章节"
        >
          {STORY_CHAPTERS.map((ch) => {
            const isSelected = ch.chapter === activeChapter.chapter;
            const chProg = getChapterProgress(progress, ch.chapter);
            const isPreviewChapter = ch.playableCount === 0;
            const isAllDone =
              ch.playableCount > 0 && chProg.completedPlayable >= ch.playableCount;
            const hasNext = nextEpisode?.chapter === ch.chapter;
            const matchCount = chapterMatchCounts[ch.chapter] ?? 0;
            const dimmed = arcFilter !== 'all' && matchCount === 0;

            const classes = [
              'story-gh-tab',
              isSelected ? 'story-gh-tab--active' : '',
              isPreviewChapter ? 'story-gh-tab--preview' : '',
              dimmed ? 'story-gh-tab--dimmed' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <button
                key={ch.chapter}
                type="button"
                role="tab"
                aria-selected={isSelected}
                title={`${ch.code} · ${ch.title}`}
                className={classes}
                onClick={() => handleSelectChapter(ch.chapter)}
              >
                <span>{ch.code}</span>
                {isAllDone ? (
                  <HandPaintedIcon name="check" size={14} color="#2C8A0C" />
                ) : hasNext ? (
                  <span className="story-gh-tab-dot" aria-label="当前进度" />
                ) : isPreviewChapter ? (
                  <StoryGlyph name="lock" size={13} color={isSelected ? '#3D1E08' : '#7D5530'} />
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="story-gh-filter-row">
          <div className="story-gh-arc-pills" role="group" aria-label="按阵营筛选">
            <span className="story-gh-filter-label">篇章筛选</span>
            {ARC_FILTER_OPTIONS.map((opt) => {
              const active = arcFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  className={`story-gh-arc-pill${active ? ' story-gh-arc-pill--active' : ''}`}
                  onClick={() => handleArcChange(opt.value)}
                >
                  {opt.dot && (
                    <span
                      className="story-gh-arc-swatch"
                      style={{ background: opt.dot }}
                      aria-hidden="true"
                    />
                  )}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="story-gh-chapter-meta">
            {activeChapter.playableCount > 0 ? (
              <>
                <span>
                  本卷已完成 {activeChapterProgress.completedPlayable} / {activeChapter.playableCount} 集
                </span>
                <span className="story-gh-progress-track" aria-hidden="true">
                  <span
                    className={`story-gh-progress-fill${
                      activeChapterProgress.completedPlayable >= activeChapter.playableCount
                        ? ' story-gh-progress-fill--done'
                        : ''
                    }`}
                    style={{ display: 'block', width: `${activeChapterProgress.playablePercent}%` }}
                  />
                </span>
              </>
            ) : (
              <span>本卷共 {activeChapter.episodeCount} 集 · 抢先看预告</span>
            )}
          </div>
        </div>
      </div>

      {/* Airy 2-Column Large Episode Cards */}
      <div className="story-gh-deck-well">
        <div className="story-gh-episodes-scroll">
          {visibleEpisodes.length === 0 ? (
            <div className="story-gh-empty-wrap">
              <GhibliEmptySlot className="story-gh-empty-box">
                <HandPaintedIcon name="book" size={32} />
                <span style={{ fontSize: 16, fontWeight: 900, color: '#3A1C08' }}>
                  {activeChapter.code}里没有「{arcFilter}」的故事哦
                </span>
                <button
                  type="button"
                  className="story-gh-card-btn story-gh-card-btn--gold"
                  onClick={() => handleArcChange('all')}
                >
                  查看全部故事
                </button>
              </GhibliEmptySlot>
            </div>
          ) : (
            <div className="story-gh-episodes-grid">
              {visibleEpisodes.map((ep) => (
                <EpisodeCard
                  key={ep.id}
                  episode={ep}
                  progress={progress}
                  isNextTarget={nextEpisode?.id === ep.id}
                  onOpen={(target, mode) => {
                    audio.playSfx('cardSnap');
                    onOpenEpisode(target, mode);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </UnifiedModal>
  );
};

interface EpisodeCardProps {
  episode: StoryEpisode;
  progress: StoryProgressState;
  isNextTarget: boolean;
  onOpen: (episode: StoryEpisode, mode: 'play' | 'replay' | 'preview') => void;
}

const EpisodeCard: React.FC<EpisodeCardProps> = ({
  episode,
  progress,
  isNextTarget,
  onOpen,
}) => {
  const status = getEpisodeStatus(progress, episode);
  const prevEp = episode.prevEpisodeId ? STORY_EPISODE_BY_ID[episode.prevEpisodeId] : undefined;
  const aceMember = episode.battleHook?.team[episode.battleHook.team.length - 1];
  const epNumLabel = formatEpisodeNumberLabel(episode);

  const cardClasses = [
    'story-gh-card',
    `story-gh-card--${status}`,
    isNextTarget && status === 'available' ? 'story-gh-card--next' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const medallionClasses = [
    'story-gh-ep-medallion',
    isNextTarget && status === 'available' ? 'story-gh-ep-medallion--next' : '',
    status === 'locked' ? 'story-gh-ep-medallion--locked' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const statusLabel =
    status === 'available'
      ? '可游玩'
      : status === 'completed'
        ? '已通关'
        : status === 'preview'
          ? '预告'
          : '未解锁';

  const firstRewardItem = episode.reward?.items?.[0];

  return (
    <article className={cardClasses} data-episode-id={episode.id}>
      {/* Row 1: Episode Number Medallion + Status Pill */}
      <div className="story-gh-card-top">
        <span className={medallionClasses} title={`${episode.label} · ${episode.title}`}>
          {isNextTarget && status === 'available' && (
            <HandPaintedIcon name="sparkle" size={14} color="#FFFFFF" />
          )}
          <span>{epNumLabel}</span>
        </span>

        <span className={`story-gh-status-pill story-gh-status-pill--${status}`}>
          {status === 'completed' && <HandPaintedIcon name="check" size={12} color="#240E02" />}
          {status === 'locked' && <StoryGlyph name="lock" size={12} color="#FFF9F0" />}
          <span>{statusLabel}</span>
        </span>
      </div>

      {/* Row 2: Big Bold Title + 1 Short Plain-Language Line */}
      <div className="story-gh-card-mid">
        <h3 className="story-gh-card-title" title={episode.title}>
          {episode.title}
        </h3>
        <p className="story-gh-card-summary" title={episode.summary}>
          {toShortTeaser(episode.summary, 26)}
        </p>
      </div>

      {/* Row 3: Crisp Badge/Reward Chip + Tactile Action Button */}
      <div className="story-gh-card-bottom">
        <div className="story-gh-card-chips">
          {episode.badgeAwarded && (
            <span className="story-gh-chip story-gh-chip--badge">
              <StoryBadgeMedal
                badgeName={episode.badgeAwarded}
                earned={status === 'completed'}
                size={16}
              />
              <span>{episode.badgeAwarded}</span>
            </span>
          )}

          {!episode.badgeAwarded && episode.battleHook && aceMember && (
            <span className="story-gh-chip story-gh-chip--battle">
              <StorySpriteThumb
                speciesId={aceMember.speciesId}
                size={19}
                isShiny={aceMember.isShiny}
              />
              <span>战 · {episode.battleHook.opponentName}</span>
            </span>
          )}

          {episode.reward && (
            status === 'completed' ? (
              <span className="story-gh-chip story-gh-chip--claimed">
                <HandPaintedIcon name="check" size={12} color="#24680A" />
                <span>已领奖</span>
              </span>
            ) : episode.reward.grantCounterStarter ? (
              <span className="story-gh-chip story-gh-chip--badge">
                <StoryGlyph name="gift" size={14} />
                <span>赠第二主宠</span>
              </span>
            ) : episode.reward.pearls ? (
              <span className="story-gh-chip">
                <PearlDot size={14} />
                <span>{episode.reward.pearls.toLocaleString()}</span>
              </span>
            ) : firstRewardItem ? (
              <span className="story-gh-chip">
                <StoryItemIcon itemId={firstRewardItem.itemId} size={15} />
                <span>
                  {formatStoryItemName(firstRewardItem.itemId)}×{firstRewardItem.count}
                </span>
              </span>
            ) : null
          )}
        </div>

        {status === 'available' && (
          <button
            type="button"
            className={`story-gh-card-btn ${
              isNextTarget ? 'story-gh-card-btn--gold' : 'story-gh-card-btn--meadow'
            }`}
            onClick={() => onOpen(episode, 'play')}
          >
            <StoryGlyph
              name="play"
              size={14}
              color={isNextTarget ? '#1E0B03' : '#FFFFFF'}
            />
            <span>开始游玩</span>
          </button>
        )}

        {status === 'completed' && (
          <button
            type="button"
            className="story-gh-card-btn story-gh-card-btn--replay"
            onClick={() => onOpen(episode, 'replay')}
          >
            <StoryGlyph name="replay" size={14} color="#FFF8E6" />
            <span>重温</span>
          </button>
        )}

        {status === 'preview' && (
          <button
            type="button"
            className="story-gh-card-btn story-gh-card-btn--preview"
            onClick={() => onOpen(episode, 'preview')}
          >
            <StoryGlyph name="eye" size={15} />
            <span>看预告</span>
          </button>
        )}

        {status === 'locked' && (
          <button
            type="button"
            disabled
            className="story-gh-card-btn story-gh-card-btn--locked"
            title={
              prevEp
                ? `先通关${formatEpisodeNumberLabel(prevEp)}「${prevEp.title}」即可解锁`
                : '暂未解锁'
            }
          >
            <StoryGlyph name="lock" size={13} color="#3E362E" />
            <span>未解锁</span>
          </button>
        )}
      </div>
    </article>
  );
};
