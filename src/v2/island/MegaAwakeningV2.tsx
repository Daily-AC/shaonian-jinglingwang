import React, { useState } from 'react';
import { AlertCircle, Archive, Check, Lock, Sparkles } from 'lucide-react';
import { MAPS } from '../../data/world.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { sequenceFor } from '../../engine/islandTour.ts';
import {
  evaluateRoute19Awakening,
  formatRoute19MissingBadgeSummary,
  formatRoute19PetMetReason,
  pickInitialRoute19AwakeningIndex,
  ROUTE19_AWAKENING_FRIENDSHIP,
  ROUTE19_AWAKENING_LEVEL,
  ROUTE19_AWAKENINGS,
} from '../../engine/route19Awakening.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import type { TourPanel } from './panels.ts';

const NOTES = ['日', '月', '星'] as const;

export function MegaAwakeningV2({ save, busy, submit }: TourPanel) {
  const [index, setIndex] = useState(() => pickInitialRoute19AwakeningIndex(save));
  const [input, setInput] = useState('');
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState(false);

  const count = ROUTE19_AWAKENINGS.length;
  const evalState = evaluateRoute19Awakening(save, index);
  const { info, status, partner, partnerGap, partyPool, storagePool } = evalState;
  const evolved = getSpecies(info.megaSpeciesId);
  const seq = sequenceFor(info.index);

  const choose = (i: number) => {
    setIndex((i + count) % count);
    setInput('');
    setError(false);
    setSuccess(false);
  };

  const play = async (i: number) => {
    if (busy || !partner) return;
    const next = input + i;
    if (!seq.startsWith(next)) {
      setInput('');
      setError(true);
      return;
    }
    setError(false);
    setInput(next);
    if (next === seq) {
      const r = await submit(partner.uid, next);
      setSuccess(!!r?.evolved);
      setInput('');
    }
  };

  const displayStatus = success ? 'just_awakened' : status;
  const partnerLabel = partner?.nickname?.trim() || info.baseName;
  const ownsLocationNote = evalState.ownsMegaInParty
    ? '（随身队伍中）'
    : evalState.ownsMegaInStorage
      ? '（精灵仓库中）'
      : '（图鉴已收录）';

  const renderConditionBlock = () => {
    if (success) {
      return (
        <div className='tour-awaken-card tour-awaken-card--done' data-route19-card='just_awakened'>
          <div className='tour-awaken-row tour-awaken-row--ok'>
            <Check size={16} strokeWidth={3} aria-hidden='true' />
            <span>心意相通！{evolved.name}已经回到随身队伍中。</span>
          </div>
        </div>
      );
    }

    if (status === 'ready' && partner && partnerGap) {
      return (
        <div className='tour-awaken-ready-wrap' data-route19-card='ready'>
          <div className='tour-awaken-ready-pills'>
            <span className='tour-awaken-chip tour-awaken-chip--ok'>
              <Check size={13} strokeWidth={3} aria-hidden='true' />
              第 {info.gymOrder} 馆{info.badgeName}
            </span>
            <span className='tour-awaken-chip tour-awaken-chip--ok'>
              <Check size={13} strokeWidth={3} aria-hidden='true' />
              {partnerLabel} · {formatRoute19PetMetReason(partnerGap)}
            </span>
            {evalState.hasAwakenedBefore && (
              <span className='tour-awaken-chip tour-awaken-chip--sky'>
                {evalState.awakenedBitSet ? '已觉醒过' : '已拥有该形态'}
              </span>
            )}
          </div>
          <p className='tour-awaken-rhythm'>
            {error ? '节奏断了，再来一次：' : '免费点亮符文：'}
            <strong>
              {seq
                .split('')
                .map((n, i) => (i < input.length ? '◆' : NOTES[Number(n)]))
                .join(' ')}
            </strong>
          </p>
        </div>
      );
    }

    if (status === 'already_awakened') {
      const doneHeadline = evalState.awakenedBitSet
        ? `已觉醒为「${evolved.name}」${ownsLocationNote}`
        : `已拥有觉醒形态「${evolved.name}」${ownsLocationNote}`;
      const doneSub = evalState.awakenedBitSet
        ? `本馆免费试炼已完成；携新${info.baseName}入队仍可免费再觉醒。`
        : `携带${info.baseName}入队仍可参加本馆免费试炼（无需晶核）。`;
      return (
        <div className='tour-awaken-card tour-awaken-card--done' data-route19-card='already_awakened'>
          <div className='tour-awaken-row tour-awaken-row--ok'>
            <Check size={16} strokeWidth={3} aria-hidden='true' />
            <span>{doneHeadline}</span>
          </div>
          <div className='tour-awaken-sub'>{doneSub}</div>
        </div>
      );
    }

    if (status === 'missing_badge') {
      const badgeLine = formatRoute19MissingBadgeSummary(evalState.badgeProgress, info, 'lab');
      const parenIdx = badgeLine.lastIndexOf('（');
      const badgeHead = parenIdx > 0 ? badgeLine.slice(0, parenIdx) : badgeLine;
      const badgeTail = parenIdx > 0 ? badgeLine.slice(parenIdx) : '';

      const partnerLine = partyPool.anyMeetsGrowth
        ? `队内${info.baseName}成长已达标，补齐勋章后才能觉醒`
        : partyPool.count > 0
          ? `队内${info.baseName}还差 ${partyPool.minLevelGap} 级达 Lv.${ROUTE19_AWAKENING_LEVEL}，或亲密差 ${partyPool.minFriendshipGap} 级`
          : storagePool.count > 0
            ? `${info.baseName}在仓库中，补齐勋章后取出入队即可`
            : `另需带${info.baseName}入队（Lv.${ROUTE19_AWAKENING_LEVEL} 或亲密≥${ROUTE19_AWAKENING_FRIENDSHIP}，二选一）`;

      return (
        <div className='tour-awaken-card tour-awaken-card--warn' data-route19-card='missing_badge'>
          <div className='tour-awaken-row tour-awaken-row--block'>
            <Lock size={15} strokeWidth={2.6} aria-hidden='true' />
            <span>
              {badgeHead}
              {badgeTail && <span className='tour-awaken-nowrap'>{badgeTail}</span>}
            </span>
          </div>
          <div
            className={
              'tour-awaken-row ' +
              (partyPool.anyMeetsGrowth ? 'tour-awaken-row--ok' : 'tour-awaken-row--muted')
            }
          >
            {partyPool.anyMeetsGrowth
              ? <Check size={15} strokeWidth={3} aria-hidden='true' />
              : <AlertCircle size={15} strokeWidth={2.4} aria-hidden='true' />}
            <span>{partnerLine}</span>
          </div>
        </div>
      );
    }

    if (status === 'in_storage') {
      const storageLine = evalState.storageHasReadyCandidate
        ? `${info.baseName}在精灵仓库（成长已达标），请取出放入随身队伍`
        : `${info.baseName}在精灵仓库，请取出入队；还差 ${storagePool.minLevelGap} 级达 Lv.${ROUTE19_AWAKENING_LEVEL}，或亲密差 ${storagePool.minFriendshipGap} 级`;

      return (
        <div className='tour-awaken-card tour-awaken-card--info' data-route19-card='in_storage'>
          <div className='tour-awaken-row tour-awaken-row--ok'>
            <Check size={15} strokeWidth={3} aria-hidden='true' />
            <span>第 {info.gymOrder} 馆「{info.badgeName}」已达成</span>
          </div>
          <div className='tour-awaken-row tour-awaken-row--warn'>
            <Archive size={15} strokeWidth={2.5} aria-hidden='true' />
            <span>{storageLine}</span>
          </div>
        </div>
      );
    }

    if (status === 'missing_species') {
      return (
        <div className='tour-awaken-card tour-awaken-card--warn' data-route19-card='missing_species'>
          <div className='tour-awaken-row tour-awaken-row--ok'>
            <Check size={15} strokeWidth={3} aria-hidden='true' />
            <span>第 {info.gymOrder} 馆「{info.badgeName}」已达成</span>
          </div>
          <div className='tour-awaken-row tour-awaken-row--block'>
            <AlertCircle size={15} strokeWidth={2.6} aria-hidden='true' />
            <span>尚未持有{info.baseName}，请先收服并放入随身队伍</span>
          </div>
          <div className='tour-awaken-sub'>
            需 Lv.{ROUTE19_AWAKENING_LEVEL} 或亲密≥{ROUTE19_AWAKENING_FRIENDSHIP}（二选一），免费试炼无需晶核。
          </div>
        </div>
      );
    }

    // status === 'missing_growth'
    return (
      <div className='tour-awaken-card tour-awaken-card--warn' data-route19-card='missing_growth'>
        <div className='tour-awaken-row tour-awaken-row--ok'>
          <Check size={15} strokeWidth={3} aria-hidden='true' />
          <span>
            第 {info.gymOrder} 馆「{info.badgeName}」已达成
            {evalState.awakenedBitSet
              ? ' · 已觉醒过'
              : evalState.hasAwakenedBefore
                ? ' · 已拥有该形态'
                : ''}
          </span>
        </div>
        <div className='tour-awaken-row tour-awaken-row--block'>
          <AlertCircle size={15} strokeWidth={2.6} aria-hidden='true' />
          <span>
            队内还差 {partyPool.minLevelGap} 级达 Lv.{ROUTE19_AWAKENING_LEVEL}，或亲密差{' '}
            {partyPool.minFriendshipGap} 级<span className='tour-awaken-nowrap'>（二选一）</span>
          </span>
        </div>
        {evalState.storageHasCloserCandidate && (
          <div className='tour-awaken-row tour-awaken-row--info'>
            <Archive size={14} strokeWidth={2.5} aria-hidden='true' />
            <span>
              {evalState.storageHasReadyCandidate
                ? `仓库中已有成长达标的${info.baseName}，请先取出入队`
                : `仓库的${info.baseName}更接近（差 ${storagePool.minLevelGap} 级或亲密差 ${storagePool.minFriendshipGap} 级），可取出入队`}
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className='tour-split'>
      <div
        className='tour-portrait tour-lab'
        style={{ backgroundImage: 'url(' + assetUrl(MAPS.route19.bgImage) + ')' }}
      >
        <span className='tour-awaken-free-seal'>
          <Sparkles size={14} strokeWidth={2.5} aria-hidden='true' />
          免费试炼 · 无需晶核
        </span>
        <img src={assetUrl('./assets/npcs/drzhang.png')} alt='张博士' />
        <strong>张博士 · 19号公路</strong>
      </div>
      <div
        className='tour-detail tour-awaken-detail'
        data-route19-status={displayStatus}
        data-route19-gym={info.gymOrder}
      >
        <div className='tour-switch'>
          <button disabled={busy} aria-label='前一馆' onClick={() => choose(index - 1)}>‹</button>
          <span className='tour-switch-label'>第 {info.gymOrder} 馆 · {info.baseName}</span>
          <button disabled={busy} aria-label='后一馆' onClick={() => choose(index + 1)}>›</button>
        </div>

        <div className='tour-awaken-hero'>
          <img className='tour-ace tour-awaken-ace' alt={evolved.name} src={assetUrl(getSpriteAssetPath(info.megaSpeciesId))} />
          {(success || status === 'already_awakened') && (
            <span className='tour-awaken-stamp tour-awaken-stamp--done'>
              <Check size={13} strokeWidth={3} aria-hidden='true' />
              {success || evalState.awakenedBitSet ? '已觉醒' : '已拥有'}
            </span>
          )}
          {!success && status === 'ready' && (
            <span className='tour-awaken-stamp tour-awaken-stamp--ready'>
              <Sparkles size={13} strokeWidth={2.5} aria-hidden='true' />
              可免费觉醒
            </span>
          )}
        </div>

        <b className='tour-awaken-title'>
          {success ? '觉醒成功！' : '超进化 · '}
          {evolved.name}
          <span className={'tour-tier tour-tier-' + evolved.starTier.metal}>{evolved.starTier.label}</span>
        </b>

        {renderConditionBlock()}

        {!success && partner
          ? (
            <div className='tour-notes'>
              {NOTES.map((n, i) => (
                <button
                  disabled={busy}
                  key={n}
                  onClick={() => play(i)}
                >
                  {n}
                </button>
              ))}
            </div>
          )
          : <ActionPlateButton tone='sapphire' label='下一只' onClick={() => choose(index + 1)} />}
      </div>
    </div>
  );
}
