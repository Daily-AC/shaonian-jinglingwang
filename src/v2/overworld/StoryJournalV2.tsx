/**
 * Clean-Room V2 3.2p Editorial Storybook Main-Story Journal (`StoryJournalV2.tsx`).
 *
 * Rebuilt from a dense sidebar text wall into an illustrated storybook chapter card:
 *   - Compact horizontal chapter bookmark bar at top (ZERO truncated sidebar list!)
 *   - Left visual focus: high-res target map scenic vista with grounded lead NPC portrait
 *   - Right crisp 3-element editorial column: Chapter title & objective, ONE iconic quote,
 *     visual Pearl & Stamp reward icons + sculpted Primary Go-To CTA
 *   - Metallic circular `×` close medallion (`btn_close_round.png`) pinned to top-right frame bezel
 */

import React, { useMemo, useState } from 'react';
import type { MapId } from '../../data/types.ts';
import { MAIN_QUESTS, MAPS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import { getNpcAssetPath } from '../runtime/scenePrewarmer.ts';
import './StoryJournalV2.css';

export interface StoryJournalV2Props {
  currentMapId: MapId;
  onNavigateMap: (targetMap: MapId) => void;
  onClose: () => void;
}

const SHORT_CHAPTER_LABELS: readonly string[] = [
  '序章',
  '第1章',
  '第2章',
  '副宠篇',
  '第3章',
  '第4章',
  '第5章',
  '终章',
];

export const StoryJournalV2: React.FC<StoryJournalV2Props> = ({
  currentMapId,
  onNavigateMap,
  onClose,
}) => {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const quest = useMemo(() => MAIN_QUESTS[selectedIdx] ?? MAIN_QUESTS[0]!, [selectedIdx]);
  const targetMapDef = MAPS[quest.targetMap];
  const leadLine = quest.introDialogue[0];
  const leadKey = leadLine?.npcKey;
  const portraitPath =
    leadKey === 'player'
      ? './assets/v2/onboarding/trainer_boy_v2.png'
      : leadKey && leadKey !== 'narrator'
        ? getNpcAssetPath(leadKey)
        : getNpcAssetPath('xiaowu');

  const sceneArtPath = targetMapDef?.bgImage ?? './assets/maps/map_route11_ghibli.jpg';

  useV2EscapeHatch('v2-story-esc', true, onClose, 82);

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
          <span className="v2-story-ribbon-text">趣丸岛物语 · 主线绘本</span>
        </div>

        {/* Sculpted Round Metallic Close Medallion pinned cleanly on top-right corner */}
        <button
          type="button"
          className="v2-story-close"
          data-testid="v2-story-close"
          aria-label="关闭主线绘本"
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
            className="v2-story-close-img"
            aria-hidden="true"
          />
        </button>

        {/* Connected Horizontal Chapter Timeline Strip — unified Chinese names, zero truncation */}
        <nav className="v2-story-strip" aria-label="章节切换">
          <div className="v2-story-track" aria-hidden="true">
            <div
              className="v2-story-track-fill"
              style={{
                width: `${MAIN_QUESTS.length > 1 ? (selectedIdx / (MAIN_QUESTS.length - 1)) * 100 : 0}%`,
              }}
            />
          </div>
          {MAIN_QUESTS.map((q, idx) => {
            const active = idx === selectedIdx;
            const passed = idx < selectedIdx;
            const shortCode = SHORT_CHAPTER_LABELS[idx] ?? q.chapterCode;
            return (
              <button
                key={q.id}
                type="button"
                className={`v2-story-tab${active ? ' v2-story-tab--active' : passed ? ' v2-story-tab--passed' : ''}`}
                aria-current={active ? 'step' : undefined}
                onClick={() => {
                  try {
                    audio.playSfx('click');
                  } catch {
                    // ignore
                  }
                  setSelectedIdx(idx);
                }}
              >
                <span className="v2-story-tab-dot" aria-hidden="true" />
                <span className="v2-story-tab-code">{shortCode}</span>
              </button>
            );
          })}
        </nav>

        {/* Illustrated Storybook Spread: Scenic Map Vista + Grounded Portrait Left | Focused Copy Right */}
        <div className="v2-story-spread">
          <div className="v2-story-scene-card">
            <img
              src={assetUrl(sceneArtPath)}
              alt={targetMapDef?.name ?? quest.title}
              className="v2-story-scene-img"
              onError={(e) => applyLocalAssetFallback(e.currentTarget)}
            />
            <div className="v2-story-scene-shade" aria-hidden="true" />
            <span className="v2-story-scene-shadow" aria-hidden="true" />
            <img
              src={assetUrl(portraitPath)}
              alt=""
              className="v2-story-scene-npc"
              aria-hidden="true"
            />
          </div>

          <section className="v2-story-detail">
            <div className="v2-story-head">
              <span className="v2-story-act-kicker">{quest.chapterCode}</span>
              <h2 className="v2-story-act-title">{quest.title}</h2>
              <p className="v2-story-act-objective">✦ {quest.objective}</p>
            </div>

            {leadLine && (
              <blockquote className="v2-story-quote">
                <span className="v2-story-quote-speaker">{leadLine.speaker}</span>
                <span className="v2-story-quote-body">「{leadLine.text}」</span>
              </blockquote>
            )}

            <div className="v2-story-bottom">
              <div className="v2-story-rewards" aria-label="章节奖励">
                <span className="v2-story-reward-chip">
                  <img
                    src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                    alt=""
                    className="v2-story-reward-icon"
                    aria-hidden="true"
                  />
                  <span>{quest.rewards.pearls.toLocaleString()}</span>
                </span>
                {(quest.rewards.stamps ?? 0) > 0 && (
                  <span className="v2-story-reward-chip">
                    <img
                      src={assetUrl('./assets/v2/overworld/icon_stamp_reward.png')}
                      alt=""
                      className="v2-story-reward-icon"
                      aria-hidden="true"
                    />
                    <span>×{quest.rewards.stamps}</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                className="v2-story-go-btn"
                data-testid="v2-story-go-map"
                onClick={() => {
                  try {
                    audio.playSfx('warp');
                  } catch {
                    // ignore
                  }
                  onClose();
                  if (quest.targetMap !== currentMapId) {
                    onNavigateMap(quest.targetMap);
                  }
                }}
              >
                <img
                  src={assetUrl('./assets/v2/overworld/dialogue_choice_btn.png')}
                  alt=""
                  className="v2-story-go-bg"
                  aria-hidden="true"
                />
                <span className="v2-story-go-label">
                  {quest.targetMap === currentMapId ? '当前所在地点' : `前往 ${targetMapDef?.name ?? ''}`}
                </span>
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default StoryJournalV2;
