import React, { useEffect, useRef, useState } from 'react';
import { STREETS, type Street } from '../../../shared/festival.ts';
import { LAMP_NAMES, type Lamp } from '../../../shared/lanternGame.ts';
import type { SpriteInstance } from '../../data/types.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import { getDisplaySpeciesId, isSpriteShiny } from '../../engine/core.ts';
import { resolveBattleSpriteFlip } from '../../v2/battle/battleTypes.ts';
import { OpticalSprite } from '../../v2/postbattle/OpticalSprite.tsx';
import '../../v2/postbattle/PostBattleV2.css';

export const BACKDROPS = [
  './assets/maps/festival-night.webp',
  './assets/maps/festival-garden.webp',
  './assets/maps/festival-summit.webp',
];
export const LANTERNS = './assets/sprites/festival-lanterns.webp';
export const CLOUD = './assets/sprites/festival-cloud.webp';
export type Portrait = { speciesId: string; displaySpeciesId?: string; isShiny: boolean };

export function portraitOf(p: SpriteInstance): Portrait {
  return { speciesId: p.speciesId, displaySpeciesId: getDisplaySpeciesId(p), isShiny: isSpriteShiny(p) };
}

export function Friend({ pet, height, right = false }: { pet: Portrait; height: number; right?: boolean }) {
  const id = pet.displaySpeciesId || pet.speciesId;
  return (
    <OpticalSprite
      className="lf-optical"
      canonicalPath={getSpriteAssetPath(id, pet.isShiny)}
      speciesId={id}
      isShiny={pet.isShiny}
      targetHeight={height}
      maxCanvasHeight={height * 1.25}
      flipX={resolveBattleSpriteFlip(id, right ? 'enemy' : 'player')}
      alt={getSpecies(id).name}
    />
  );
}

export function Storm({ pose = 0 }: { pose?: 0 | 1 | 2 | 3 }) {
  return (
    <span
      className="lf-cloud"
      role="img"
      aria-label="雷云咕噜"
      data-pose={pose}
      style={{
        backgroundImage: 'url(' + CLOUD + ')',
        backgroundPosition: (pose % 2) * 100 + '% ' + Math.floor(pose / 2) * 100 + '%',
      }}
    />
  );
}

export function Silk({ lamp }: { lamp: Lamp }) {
  return (
    <span
      className="lf-silk"
      aria-hidden="true"
      style={{
        backgroundImage: 'url(' + LANTERNS + ')',
        backgroundPosition: lamp * 50 + '% 50%',
      }}
    />
  );
}

export function LanternRow({
  onPick,
  disabled,
  lit,
  charge,
  wind,
  mine,
  theirs,
  hint,
}: {
  onPick: (l: Lamp) => void;
  disabled: boolean;
  lit?: Lamp | null;
  charge?: readonly number[];
  wind?: Lamp;
  mine?: Lamp | null;
  theirs?: Lamp | null;
  hint?: Lamp | null;
}) {
  return (
    <div className="lf-lamps">
      {STREETS.map((i) => {
        const glow = i === lit || i === hint;
        const text =
          (charge ? '，亮度 ' + charge[i] + ' 格' : '') +
          (i === wind ? '，有风' : '') +
          (i === theirs ? '，伙伴已选' : '') +
          (i === mine ? '，我的选择' : '');
        return (
          <button
            key={i}
            type="button"
            className="lf-lamp"
            data-lamp={i}
            data-bright={glow}
            data-guard={i === wind}
            data-mine={i === mine}
            data-theirs={i === theirs}
            onClick={() => onPick(i)}
            disabled={disabled}
            aria-label={LAMP_NAMES[i] + text}
            aria-keyshortcuts={String(i + 1)}
          >
            <span className="lf-string" />
            {i === wind && <b className="lf-wind">起风了</b>}
            <span className="lf-light" />
            <Silk lamp={i} />
            <span className="lf-lamp-label">
              {LAMP_NAMES[i]}
              <kbd>{i + 1}</kbd>
            </span>
            {charge && (
              <span className="lf-power" aria-hidden="true">
                {STREETS.map((j) => (
                  <i key={j} data-on={j < charge[i]} />
                ))}
              </span>
            )}
            {(mine === i || theirs === i) && (
              <span className="lf-choice">{mine === i ? '你' : '搭档'}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function useLampKeys(pick: (i: Lamp) => void, enabled: boolean) {
  const latest = useRef(pick);
  latest.current = pick;
  useEffect(() => {
    if (!enabled) return;
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        !/^[123]$/.test(e.key) ||
        (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName))
      )
        return;
      e.preventDefault();
      latest.current((Number(e.key) - 1) as Lamp);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [enabled]);
}

// A stage is only interactive once the location and both pieces of interactive
// art have decoded. Failed downloads always leave a reachable exit and retry.
export function ReadyStreet({
  street,
  children,
  onClose,
}: {
  street: Street;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  useEffect(() => {
    let live = true;
    const timeout = window.setTimeout(() => {
      if (live) setState('error');
    }, 12000);
    const load = (src: string) =>
      new Promise<void>((ok, fail) => {
        const im = new Image();
        im.onload = () => ok();
        im.onerror = () => fail();
        im.src = src;
      });
    Promise.all([BACKDROPS[street], LANTERNS, CLOUD].map(load))
      .then(
        () => {
          if (live) setState('ready');
        },
        () => {
          if (live) setState('error');
        },
      )
      .finally(() => window.clearTimeout(timeout));
    return () => {
      live = false;
      window.clearTimeout(timeout);
    };
  }, [attempt, street]);
  if (state === 'ready') return <>{children}</>;
  return (
    <div className="lf-loading" role="status">
      <strong>{state === 'error' ? '街灯还没亮起来' : '正在挂起风铃…'}</strong>
      {state === 'error' && (
        <button
          className="lf-action"
          onClick={() => {
            setState('loading');
            setAttempt((v) => v + 1);
          }}
        >
          重新点灯
        </button>
      )}
      <button className="lf-action lf-secondary" onClick={onClose}>
        回到岛上
      </button>
    </div>
  );
}
