import React, { useState } from 'react';
import { MAPS } from '../../data/world.ts';
import { AWAKENINGS } from '../../data/exp1Species.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { eligible, sequenceFor } from '../../engine/islandTour.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { ActionPlateButton } from '../postbattle/OpticalSprite.tsx';
import type { TourPanel } from './panels.ts';

export function MegaAwakeningV2({ save, busy, submit }: TourPanel) {
  const [index, setIndex] = useState(() => Math.max(0, ...save.party.map((p) => eligible(save, p.uid))));
  const [input, setInput] = useState('');
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState(false);
  const [base, mega] = AWAKENINGS[index]!;
  const evolved = getSpecies(mega);
  const partner = save.party.find((p) => eligible(save, p.uid) === index);
  const seq = sequenceFor(index);
  const notes = ['日', '月', '星'];
  const choose = (i: number) => {
    setIndex((i + 12) % 12);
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
  return (
    <div className='tour-split'>
      <div
        className='tour-portrait tour-lab'
        style={{ backgroundImage: 'url(' + assetUrl(MAPS.route19.bgImage) + ')' }}
      >
        <img src={assetUrl('./assets/npcs/drzhang.png')} alt='张博士' />
        <strong>张博士 · 19号公路</strong>
      </div>
      <div className='tour-detail'>
        <div className='tour-switch'>
          <button disabled={busy} aria-label='前一馆' onClick={() => choose(index - 1)}>‹</button>
          第 {index + 1} 馆 · {getSpecies(base).name}
          <button disabled={busy} aria-label='后一馆' onClick={() => choose(index + 1)}>›</button>
        </div>
        <img className='tour-ace' alt={evolved.name} src={assetUrl(getSpriteAssetPath(mega))} />
        <b>{success ? '觉醒成功！' : '超进化 · '}{evolved.name}
          <span className={'tour-tier tour-tier-' + evolved.starTier.metal}>{evolved.starTier.label}</span>
        </b>
        <p>
          {success ? '伙伴已经回到队伍中。' : partner
            ? (error ? '节奏断了，再来一次' : '依次点亮　') +
              seq.split('').map((n, i) => i < input.length ? '◆' : notes[Number(n)]).join(' ')
            : '获得本馆勋章，带上满级或满亲密的王牌。'}
        </p>
        {partner
          ? (
            <div className='tour-notes'>
              {notes.map((n, i) => (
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
