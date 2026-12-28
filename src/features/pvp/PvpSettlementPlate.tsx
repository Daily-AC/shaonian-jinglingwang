/**
 * Commercial Hand-Painted PVP & Town Mirror Settlement Plate (`PvpSettlementPlate.tsx`).
 *
 * Shared by both `PvpBattleV2` (PixiJS+GSAP primary stage) and `PvpBattleView` (classic fallback),
 * matching the Sunny Shonen-Anime craftsmanship of `BattleSettlementV2`:
 * - Wide hand-painted `sunny_settlement_board.png` (landscape) & `sunny_auth_card.png` (portrait)
 * - Breakout celebration ribbons (`reward_ribbon_v2.png` / `story_choice_fire.png` / `story_nameplate_sky.png`)
 *   with `cap_star_burst.png` + `emote_sparkle.png` on victory
 * - Left ace sprite spotlight (`OpticalSprite` + slowly spinning `pact_seal_ring.png` + `wax_seal_badge.png` mode plaque)
 * - Right 3-Slice sculpted gold ribbons (`SculptedRibbon`) for match overview, rating/spar delta, pearl loot,
 *   and compact battle-party portraits
 * - Bottom chunky hand-painted `ActionPlateButton` bar with Escape & Enter support
 */

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import type { ElementType } from '../../data/types.ts';
import { audio } from '../../engine/audio.ts';
import { isSpriteShiny } from '../../engine/core.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { CrownStripV2 } from '../../v2/postbattle/CrownStripV2.tsx';
import {
  ActionPlateButton,
  ElementOrbBadge,
  OpticalSprite,
  SculptedRibbon,
  useSpritePortrait,
} from '../../v2/postbattle/OpticalSprite.tsx';
import { useV2EscapeHatch, useV2FocusTrap } from '../../v2/runtime/interactionGuards.ts';
import type { PvpBattleSnapshot, PvpSelfPetSnapshot } from '../../../shared/protocol.ts';
import type { PvpMatchEndSummary } from './pvpClient.ts';
import {
  formatBotDifficultyLabel,
  formatDurationZh,
  formatEndReason,
  formatMatchRatingNote,
  stripBotPrefix,
} from './pvpCopy.ts';
import './PvpSettlementPlate.css';

export interface PvpSettlementPlateProps {
  snapshot: PvpBattleSnapshot;
  lastMatchEnd: PvpMatchEndSummary;
  isWinner: boolean;
  isDraw: boolean;
  onRematch?: () => void;
  onClose: () => void;
}

type SettlementOutcome = 'victory' | 'defeat' | 'draw';

function resolveAcePet(snapshot: PvpBattleSnapshot): PvpSelfPetSnapshot | null {
  const selfPub = snapshot.yourSide === 'p1' ? snapshot.p1 : snapshot.p2;
  const activeIdx = selfPub.active.activeIndex;
  const active = snapshot.yourParty[activeIdx];
  if (active && !active.fainted) return active;
  const alive = snapshot.yourParty.find((p) => !p.fainted);
  if (alive) return alive;
  return active ?? snapshot.yourParty[0] ?? null;
}

const RosterMiniPortrait: React.FC<{ pet: PvpSelfPetSnapshot; isAce: boolean }> = ({ pet, isAce }) => {
  const displayId = pet.displaySpeciesId ?? pet.speciesId;
  const shiny = isSpriteShiny(pet);
  const { path, filter, onError } = useSpritePortrait(getSpriteAssetPath(displayId, shiny), displayId, shiny);
  const name = pet.nickname || getSpecies(pet.speciesId).name;
  const fainted = pet.fainted || pet.hp <= 0;
  return (
    <div
      className={`pvp-stl-roster-slot${isAce ? ' pvp-stl-roster-slot--ace' : ''}${fainted ? ' is-fainted' : ''}`}
    >
      <img
        src={assetUrl(path)}
        alt={name}
        className="pvp-stl-roster-img"
        style={filter ? { filter } : undefined}
        onError={onError}
        draggable={false}
      />
      <span className="pvp-stl-roster-lv">Lv.{pet.level}</span>
    </div>
  );
};

export const PvpSettlementPlate: React.FC<PvpSettlementPlateProps> = ({
  snapshot,
  lastMatchEnd,
  isWinner,
  isDraw,
  onRematch,
  onClose,
}) => {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const outcome: SettlementOutcome = isDraw ? 'draw' : isWinner ? 'victory' : 'defeat';

  const handleClose = useCallback(() => {
    audio.playSfx('uiClose');
    onClose();
  }, [onClose]);

  const handleRematch = useCallback(() => {
    if (!onRematch) return;
    audio.playSfx('cardSnap');
    onRematch();
  }, [onRematch]);

  useV2FocusTrap(modalRef, true);
  useV2EscapeHatch('pvp-settlement-esc', true, handleClose, 84);

  // Enter triggers primary action cleanly when focus is not already on a button
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.isComposing || e.repeat) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && active.tagName === 'BUTTON') return;
      e.preventDefault();
      e.stopPropagation();
      if (onRematch) handleRematch();
      else handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleClose, handleRematch, onRematch]);

  const acePet = useMemo(() => resolveAcePet(snapshot), [snapshot]);
  const oppPub = snapshot.yourSide === 'p1' ? snapshot.p2 : snapshot.p1;
  const oppDisplayName = oppPub.isBot ? stripBotPrefix(oppPub.nickname) : oppPub.nickname;

  const aceDisplayId = acePet ? (acePet.displaySpeciesId ?? acePet.speciesId) : 'huoxintu';
  const aceShiny = acePet ? isSpriteShiny(acePet) : false;
  const aceSpecies = getSpecies(acePet?.speciesId ?? 'huoxintu');
  const aceName = acePet?.nickname || aceSpecies.name;
  const aceSpritePath = getSpriteAssetPath(aceDisplayId, aceShiny);
  const acePrimaryType: ElementType = acePet?.types[0] ?? aceSpecies.types[0] ?? '火';

  const aliveCount = snapshot.yourParty.filter((p) => !p.fainted && p.hp > 0).length;
  const totalCount = snapshot.yourParty.length;

  const titleText =
    outcome === 'draw'
      ? '势均力敌 · 平局！'
      : outcome === 'victory'
        ? '对战大胜利！'
        : '惜败一局，加油！';

  const crestAsset =
    outcome === 'victory'
      ? './assets/v2/overworld/reward_ribbon_v2.png'
      : outcome === 'defeat'
        ? './assets/v2/story/story_choice_fire.png'
        : './assets/v2/story/story_nameplate_sky.png';

  const reasonText = formatEndReason(lastMatchEnd.reason, isWinner, isDraw);

  const identitySeal = useMemo(() => {
    if (lastMatchEnd.isTownMirror) {
      const ruleText = lastMatchEnd.mirrorRule === 'fair_100' ? '公平 100 级同步' : '原等级切磋';
      return {
        badge: '【城镇留影】',
        detail: `${lastMatchEnd.botSourceNickname ?? '训练师'} 的镜像 · ${ruleText}`,
      };
    }
    if (lastMatchEnd.isBotMatch) {
      const sourceText = lastMatchEnd.botSourceNickname
        ? `复制自 ${lastMatchEnd.botSourceNickname} 的阵容`
        : '联盟守门员';
      return {
        badge: '【镜像AI】',
        detail: `${sourceText} · ${formatBotDifficultyLabel(lastMatchEnd.botDifficulty)}`,
      };
    }
    if (lastMatchEnd.isFriendRoom) {
      return {
        badge: '好友约战',
        detail: `${lastMatchEnd.mode === 'ranked_fair' ? '公平 100 级' : '自由切磋'} · 对手 ${oppDisplayName}`,
      };
    }
    return {
      badge: lastMatchEnd.mode === 'ranked_fair' ? `公平排位 · ${lastMatchEnd.season}` : '自由友谊赛',
      detail: `对手 · ${oppDisplayName}`,
    };
  }, [lastMatchEnd, oppDisplayName]);

  const isRatedChange =
    !lastMatchEnd.isTownMirror &&
    !lastMatchEnd.isFriendRoom &&
    lastMatchEnd.mode === 'ranked_fair';

  const ratingDeltaTone =
    isRatedChange && lastMatchEnd.ratingDelta > 0
      ? 'up'
      : isRatedChange && lastMatchEnd.ratingDelta < 0
        ? 'down'
        : 'flat';

  const ratingSuffix = lastMatchEnd.mode === 'casual_free'
    ? '(不扣分)'
    : lastMatchEnd.isFriendRoom
      ? '(不计分)'
      : `(${lastMatchEnd.ratingDelta >= 0 ? `+${lastMatchEnd.ratingDelta}` : lastMatchEnd.ratingDelta})`;

  const ratingNote = lastMatchEnd.isTownMirror ? null : formatMatchRatingNote(lastMatchEnd);
  const mirrorReward = lastMatchEnd.townMirrorReward;

  return (
    <div
      ref={modalRef}
      className={`pvp-stl-overlay pvp-stl-overlay--${outcome}`}
      role="dialog"
      aria-modal="true"
      aria-label="对战结算"
      data-scene="pvp-settlement"
      data-pvp-settlement="1"
      data-pvp-outcome={outcome}
    >
      <div className={`pvp-stl-scrim pvp-stl-scrim--${outcome}`} aria-hidden="true" />

      <div className={`pvp-stl-board pvp-stl-board--${outcome}`}>
        {/* Hand-painted board surfaces (wide landscape board & winged portrait card) */}
        <img
          src={assetUrl('./assets/v2/postbattle/sunny_settlement_board.png')}
          alt=""
          className="pvp-stl-board-bg pvp-stl-board-bg--land"
          aria-hidden="true"
        />
        <img
          src={assetUrl('./assets/v2/onboarding/sunny_auth_card.png')}
          alt=""
          className="pvp-stl-board-bg pvp-stl-board-bg--port"
          aria-hidden="true"
        />

        {/* Top Breakout Celebration Crest Ribbon */}
        <div className={`pvp-stl-crest pvp-stl-crest--${outcome}`}>
          {outcome === 'victory' && (
            <>
              <img
                src={assetUrl('./assets/v2/capture/cap_star_burst.png')}
                alt=""
                className="pvp-stl-star-burst"
                aria-hidden="true"
              />
              <img
                src={assetUrl('./assets/v2/story/emote_sparkle.png')}
                alt=""
                className="pvp-stl-sparkle pvp-stl-sparkle--left"
                aria-hidden="true"
              />
              <img
                src={assetUrl('./assets/v2/story/emote_sparkle.png')}
                alt=""
                className="pvp-stl-sparkle pvp-stl-sparkle--right"
                aria-hidden="true"
              />
            </>
          )}
          <img
            src={assetUrl(crestAsset)}
            alt=""
            className="pvp-stl-crest-bg"
            aria-hidden="true"
          />
          <h2 className={`pvp-stl-crest-title pvp-stl-crest-title--${outcome}`}>
            {titleText}
          </h2>
        </div>

        {/* Round Hand-Painted Close Button */}
        <button
          type="button"
          className="pvp-stl-close-btn"
          aria-label="关闭对战结算"
          onClick={handleClose}
        >
          <img
            src={assetUrl('./assets/v2/overworld/btn_close_round.png')}
            alt=""
            className="pvp-stl-close-img"
            aria-hidden="true"
          />
        </button>

        {/* Two-Column Commercial Showcase Grid */}
        <div className="pvp-stl-grid">
          {/* LEFT (~42%): Ace Sprite Spotlight Stage + Hand-Painted Mode/Identity Seal */}
          <div className="pvp-stl-stage-col">
            <div className="pvp-stl-spotlight">
              <div className={`pvp-stl-aura pvp-stl-aura--${outcome}`} aria-hidden="true" />
              <img
                src={assetUrl('./assets/v2/ceremony/pact_seal_ring.png')}
                alt=""
                className={`pvp-stl-seal-ring pvp-stl-seal-ring--${outcome}`}
                aria-hidden="true"
              />
              {outcome === 'victory' && (
                <img
                  src={assetUrl('./assets/v2/loading/loading_spark_star.png')}
                  alt=""
                  className="pvp-stl-stage-spark"
                  aria-hidden="true"
                />
              )}
              <OpticalSprite
                canonicalPath={aceSpritePath}
                alt={aceName}
                targetHeight={164}
                speciesId={aceDisplayId}
                isShiny={aceShiny}
                className="pvp-stl-ace-sprite"
              />
              {outcome === 'victory' && (
                <img
                  src={assetUrl('./assets/v2/badges/badge_victory.png')}
                  alt=""
                  className="pvp-stl-victory-medal"
                  aria-hidden="true"
                />
              )}
            </div>

            <div className="pvp-stl-ace-meta">
              <ElementOrbBadge element={acePrimaryType} size={30} />
              <span className="pvp-stl-ace-name">{aceName}</span>
              {acePet && (
                <CrownStripV2
                  quality={aceShiny ? 5 : acePet.crownGrade}
                  isShiny={aceShiny}
                  size={15}
                  showEmpty={false}
                />
              )}
              {acePet && <span className="pvp-stl-ace-lv">Lv.{acePet.level}</span>}
            </div>

            {/* Hand-painted wax-seal mode / opponent plaque (replaces blue web pill) */}
            <div
              className="pvp-stl-identity-plaque"
              aria-label={
                lastMatchEnd.isTownMirror
                  ? '城镇留影对手信息'
                  : lastMatchEnd.isBotMatch
                    ? '镜像AI对手信息'
                    : '对战模式信息'
              }
            >
              <img
                src={assetUrl('./assets/v2/story/wax_seal_badge.png')}
                alt=""
                className="pvp-stl-wax-seal"
                aria-hidden="true"
              />
              <div className="pvp-stl-identity-copy">
                <span className="pvp-stl-identity-badge">{identitySeal.badge}</span>
                <span className="pvp-stl-identity-detail">{identitySeal.detail}</span>
              </div>
            </div>
          </div>

          {/* RIGHT (~58%): Sculpted 3-Slice Gold Ribbons + Compact Party Roster */}
          <div className="pvp-stl-results-col">
            <p className="pvp-stl-reason">{reasonText}</p>

            <div className="pvp-stl-ribbons">
              {/* Strip 1: Match Overview */}
              <SculptedRibbon label="战局" variant="ev" className="pvp-stl-ribbon-item">
                <span className="pvp-stl-strip-val">
                  {lastMatchEnd.turns} 回合 · {formatDurationZh(lastMatchEnd.durationMs)}
                </span>
                <span className={`pvp-stl-verdict pvp-stl-verdict--${outcome}`}>
                  {outcome !== 'defeat' && (
                    <img
                      src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
                      alt=""
                      className="pvp-stl-verdict-icon"
                      aria-hidden="true"
                    />
                  )}
                  {outcome === 'victory' ? '获胜' : outcome === 'draw' ? '平局' : '待复盘'}
                </span>
              </SculptedRibbon>

              {/* Strip 2: Rating / Spar Status */}
              <div className="pvp-stl-ribbon-group">
                <SculptedRibbon
                  label={
                    lastMatchEnd.isTownMirror
                      ? '排位'
                      : lastMatchEnd.mode === 'ranked_fair'
                        ? '排位'
                        : '友谊赛'
                  }
                  variant="ev"
                  className="pvp-stl-ribbon-item"
                >
                  <img
                    src={assetUrl('./assets/v2/postbattle/settle_plus_coin.png')}
                    alt=""
                    className="pvp-stl-strip-coin"
                    aria-hidden="true"
                  />
                  {lastMatchEnd.isTownMirror ? (
                    <span className="pvp-stl-strip-val">零排位分影响 (+0)</span>
                  ) : (
                    <div className="pvp-stl-rating-line">
                      <span className="pvp-stl-strip-val">
                        {lastMatchEnd.ratingBefore} → {lastMatchEnd.ratingAfter}
                      </span>
                      <span className={`pvp-stl-rating-delta pvp-stl-rating-delta--${ratingDeltaTone}`}>
                        {ratingDeltaTone === 'up' && (
                          <img
                            src={assetUrl('./assets/v2/battle/stat_up.png')}
                            alt=""
                            className="pvp-stl-delta-icon"
                            aria-hidden="true"
                          />
                        )}
                        {ratingDeltaTone === 'down' && (
                          <img
                            src={assetUrl('./assets/v2/battle/stat_down.png')}
                            alt=""
                            className="pvp-stl-delta-icon"
                            aria-hidden="true"
                          />
                        )}
                        {` ${ratingSuffix}`}
                      </span>
                    </div>
                  )}
                </SculptedRibbon>
                {ratingNote && (
                  <div className="pvp-stl-rating-sub">
                    <img
                      src={assetUrl('./assets/v2/battle/hud_star_gold.png')}
                      alt=""
                      className="pvp-stl-rating-sub-star"
                      aria-hidden="true"
                    />
                    <span>{ratingNote}</span>
                  </div>
                )}
              </div>

              {/* Strip 3 (Town Mirror): Pearl Loot Capsule Ribbon */}
              {lastMatchEnd.isTownMirror && (mirrorReward || lastMatchEnd.reason === 'forfeit') && (
                <SculptedRibbon
                  label="战利"
                  variant="ev"
                  className="pvp-stl-ribbon-item"
                  dataAttrs={{
                    'data-town-mirror-reward': mirrorReward ? '1' : 'forfeit',
                  }}
                >
                  <img
                    src={assetUrl('./assets/v2/overworld/icon_pearl_reward.png')}
                    alt=""
                    className={`pvp-stl-pearl-icon${!mirrorReward || mirrorReward.pearlsGranted <= 0 ? ' pvp-stl-pearl-icon--muted' : ''}`}
                    aria-hidden="true"
                  />
                  {mirrorReward && mirrorReward.pearlsGranted > 0 ? (
                    <div className="pvp-stl-loot-line">
                      <span className="pvp-stl-pearl-gain">+{mirrorReward.pearlsGranted} 珍珠</span>
                      <span className="pvp-stl-pearl-progress">
                        {` · 今日留影奖励 ${mirrorReward.dailyRewardedCount}/${mirrorReward.dailyRewardLimit}`}
                      </span>
                    </div>
                  ) : mirrorReward ? (
                    <span className="pvp-stl-strip-muted">
                      {mirrorReward.targetAlreadyRewarded
                        ? `今日已领过该训练师留影奖励（${mirrorReward.dailyRewardedCount}/${mirrorReward.dailyRewardLimit}）`
                        : mirrorReward.dailyCapReached
                          ? `今日切磋奖励 ${mirrorReward.dailyRewardedCount}/${mirrorReward.dailyRewardLimit} 已领完`
                          : '本场未发放奖励，不消耗今日次数'}
                    </span>
                  ) : (
                    <span className="pvp-stl-strip-muted">
                      主动认输未发放鼓励奖励，不消耗今日次数
                    </span>
                  )}
                </SculptedRibbon>
              )}
            </div>

            {/* Compact Battle Party Roster Strip */}
            {snapshot.yourParty.length > 0 && (
              <div className="pvp-stl-roster-block" aria-label="我方出战队伍">
                <div className="pvp-stl-roster-head">
                  <span className="pvp-stl-roster-title">我方出战阵容</span>
                  <span className="pvp-stl-roster-count">
                    存活 {aliveCount}/{totalCount}
                  </span>
                </div>
                <div className="pvp-stl-roster-row">
                  {snapshot.yourParty.map((pet) => (
                    <RosterMiniPortrait
                      key={pet.uid}
                      pet={pet}
                      isAce={acePet?.uid === pet.uid}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Chunky Hand-Painted Action Plate Buttons */}
        <div className="pvp-stl-actions">
          {onRematch && (
            <ActionPlateButton
              tone="gold"
              label="再来一局！"
              dataAttrs={{ 'data-pvp-stl-action': 'rematch' }}
              onClick={handleRematch}
            />
          )}
          <ActionPlateButton
            tone="sapphire"
            label={lastMatchEnd.isTownMirror ? '返回城镇' : '返回竞技场'}
            dataAttrs={{ 'data-pvp-stl-action': 'close' }}
            onClick={handleClose}
          />
        </div>
      </div>
    </div>
  );
};

export default PvpSettlementPlate;
