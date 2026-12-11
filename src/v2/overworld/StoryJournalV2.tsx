/**
 * Clean-Room V2 3.2 Main Story Chapter Scroll Playback (`StoryJournalV2.tsx`).
 *
 * Editorial storybook journal for all 8 acts of `MAIN_QUESTS` using genuine
 * brushed-gold & deep-navy RGBA chrome (`hud_drawer_panel.png`, `dialogue_nameplate_v2.png`,
 * `dialogue_choice_btn.png`). Zero dense spreadsheet tables, ESC closes cleanly.
 */

import React, { useMemo, useState } from 'react';
import type { MapId } from '../../data/types.ts';
import { MAIN_QUESTS, MAPS } from '../../data/world.ts';
import { audio } from '../../engine/audio.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import { getNpcAssetPath } from '../runtime/scenePrewarmer.ts';
import './StoryJournalV2.css';

export interface StoryJournalV2Props {
  currentMapId: MapId;
  onNavigateMap: (targetMap: MapId) => void;
  onClose: () => void;
}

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

  useV2EscapeHatch('v2-story-esc', true, onClose, 82);

  return (
    <div
      className="v2-story-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="趣丸岛主线回放"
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

        {/* Top Header Ribbon */}
        <div className="v2-story-header">
          <div className="v2-story-title-ribbon">
            <img
              src={assetUrl('./assets/v2/overworld/dialogue_nameplate_v2.png')}
              alt=""
              className="v2-story-ribbon-bg"
              aria-hidden="true"
            />
            <span className="v2-story-ribbon-text">趣丸岛物语 · 主线回放</span>
          </div>
          <button
            type="button"
            className="v2-story-close"
            data-testid="v2-story-close"
            onClick={onClose}
          >
            关闭
          </button>
        </div>

        {/* Two-column editorial layout: left chapter chapters, right story focus */}
        <div className="v2-story-grid">
          <nav className="v2-story-chapters" aria-label="主线章节">
            {MAIN_QUESTS.map((q, idx) => (
              <button
                key={q.id}
                type="button"
                className={`v2-story-tab${idx === selectedIdx ? ' v2-story-tab--active' : ''}`}
                onClick={() => {
                  try {
                    audio.playSfx('click');
                  } catch {
                    // ignore
                  }
                  setSelectedIdx(idx);
                }}
              >
                <span className="v2-story-tab-code">{q.chapterCode}</span>
                <span className="v2-story-tab-title">{q.title}</span>
              </button>
            ))}
          </nav>

          <section className="v2-story-detail">
            <div className="v2-story-hero-row">
              <div className="v2-story-portrait-wrap" aria-hidden="true">
                <img src={assetUrl(portraitPath)} alt="" className="v2-story-portrait" />
              </div>
              <div className="v2-story-meta">
                <div className="v2-story-act-kicker">
                  {quest.chapterCode} · 目标地点：{targetMapDef?.name ?? quest.targetMap}
                </div>
                <h2 className="v2-story-act-title">{quest.title}</h2>
                <p className="v2-story-act-summary">{quest.summary}</p>
                <p className="v2-story-act-objective">✦ {quest.objective}</p>
              </div>
            </div>

            <div className="v2-story-quotes">
              {quest.introDialogue.slice(0, 2).map((line, i) => (
                <p key={i} className="v2-story-quote-line">
                  <span className="v2-story-quote-speaker">{line.speaker}：</span>
                  {line.text}
                </p>
              ))}
            </div>

            <div className="v2-story-bottom">
              <span className="v2-story-rewards">
                章节奖励：{quest.rewards.pearls.toLocaleString()} 珍珠 · {quest.rewards.stamps} 邮票
              </span>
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
                  {quest.targetMap === currentMapId ? '已在目标地点' : `前往 ${targetMapDef?.name ?? ''}`}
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
