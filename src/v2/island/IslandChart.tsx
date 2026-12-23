import React, { useRef, useState } from 'react';
import { LockKeyhole, MapPin, X } from 'lucide-react';
import { hasIslandFile, ISLAND_IDS, islandBadge, islandChartFiles, type IslandId } from '../../data/exp1Assets.ts';
import { canVisit, isIsland, LINKS, ROAD_NAMES, SITES, tourRank } from '../../data/exp1World.ts';
import { MAPS, PLAYABLE_GYMS } from '../../data/world.ts';
import { getSpecies, getSpriteAssetPath } from '../../data/sprites.ts';
import type { MapId } from '../../data/types.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { getNpcAssetPath } from '../../utils/npcAssetPath.ts';
import { dreamAt } from '../../engine/islandTour.ts';
import { audio } from '../../engine/audio.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import { getSunnyTile9SliceStyle } from '../postbattle/OpticalSprite.tsx';
import layout from '../data/islandChart.json';
import './IslandChart.css';

const gyms = PLAYABLE_GYMS.filter((g) => g.faction === 'illuminati' && g.order <= 12);
const mapArt: Partial<Record<IslandId, { x: number; y: number; width?: number }>> = layout;
const point = (id: IslandId) => mapArt[id] ?? { x: SITES[id][3] * 12.8, y: SITES[id][4] * 7.2, width: 110 };
const hasChart = ISLAND_IDS.every((id) => mapArt[id]) && islandChartFiles().every(hasIslandFile);
const missing = (badges: readonly string[], n: number) =>
  gyms.slice(0, n).filter((g) => !badges.includes(g.badgeId));
const shortList = (badges: readonly string[], n: number) =>
  missing(badges, n).map((g) => g.badgeName.replace(/勋章$/, '')).join('、');

export interface AtlasPage {
  tour: boolean;
  changePage: (next: boolean) => void;
  preview?: IslandId;
}

export function MapTabs({ badges, tour, changePage }: AtlasPage & { badges: readonly string[] }) {
  const locked = tourRank(badges) < 5;
  const total = locked ? 5 : 12;
  const count = total - missing(badges, total).length;
  return (
    <div
      className='tour-tabs'
      role='tablist'
      aria-label='世界地图区域'
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const target = event.key === 'Home' ? false : event.key === 'End' ? true : !tour;
        changePage(target);
        event.currentTarget.querySelectorAll('button')[Number(target)]?.focus();
      }}
    >
      {[false, true].map((next) => (
        <button
          key={String(next)}
          type='button'
          role='tab'
          className={next ? 'tour-atlas' : 'tour-mainland'}
          aria-selected={tour === next}
          tabIndex={tour === next ? 0 : -1}
          onClick={() => {
            audio.playSfx('pageTurn');
            changePage(next);
          }}
        >
          {next ? '环岛巡礼' : '趣丸岛'}
          {next && <span>{locked && <LockKeyhole size={16} />}{locked ? '进度' : '已解锁'} {count}/{total} 馆
          </span>}
        </button>
      ))}
    </div>
  );
}

interface ChartProps {
  badges: readonly string[];
  current: MapId;
  travel: (id: MapId) => void;
  now: number;
  preview?: IslandId;
  close: () => void;
}

function Destination(
  { id, badges, current, travel, close }: Pick<ChartProps, 'badges' | 'current' | 'travel' | 'close'> & {
    id: IslandId;
  },
) {
  const scene = MAPS[id];
  const gym = gyms.find((g) => g.mapId === id || g.city === scene.name);
  const wild = scene.wildSpawns;
  const required = SITES[id][1];
  const locked = !canVisit(id, badges);
  const next = missing(badges, required)[0];
  const dest = next?.mapId ?? id;
  const level = wild.length
    ? 'Lv.' + Math.min(...wild.map((w) => w.minLevel)) + '–' + Math.max(...wild.map((w) => w.maxLevel))
    : gym
    ? '推荐 Lv.' + gym.recommendedLevel
    : '推荐 Lv.55';
  const goal = next ? '去挑战' + next.name : current === id ? '已在这里' : '前往' + scene.name;
  return (
    <aside
      className='tour-note'
      data-tour-preview={id}
      aria-label={scene.name + '旅行卡'}
      style={getSunnyTile9SliceStyle(19, 10)}
    >
      <div className='tour-scene' style={{ backgroundImage: 'url(' + assetUrl(scene.bgImage) + ')' }}>
      </div>
      <div className='tour-name'>
        <strong>{scene.name}</strong>
        <span>{level}</span>
      </div>
      <button type='button' className='tour-dismiss' aria-label='收起巡礼卡' onClick={close}>
        <X size={22} />
      </button>
      {gym
        ? (
          <div className='tour-guide'>
            <img src={assetUrl(getNpcAssetPath(gym.npcKey))} alt={gym.leaderName} />
            <div>
              第 {gym.order} 馆 · {gym.leaderName}
              <small>{gym.badgeName} · {badges.includes(gym.badgeId) ? '已获得' : '待挑战'}</small>
            </div>
            <img className='tour-seal' src={assetUrl(islandBadge(gym.badgeId))} alt={gym.badgeName} />
          </div>
        )
        : (
          <div className='tour-guide'>
            <div>
              {ROAD_NAMES[id] ?? '通往神兽山'}
              <small>{wild.slice(0, 2).map((w) => getSpecies(w.speciesId).name).join('、')}</small>
            </div>
            {wild.slice(0, 2).map((w) => (
              <img
                key={w.speciesId}
                src={assetUrl(getSpriteAssetPath(w.speciesId))}
                alt={getSpecies(w.speciesId).name}
              />
            ))}
          </div>
        )}
      {locked && (
        <div className='tour-condition'>
          <LockKeyhole size={16} />集齐前 {required} 馆勋章开放<br />
          {required <= 5
            ? '还缺' + shortList(badges, required) + '勋章'
            : '下一站 · ' + next?.city + ' · ' + next?.badgeName}
        </div>
      )}
      <button
        type='button'
        className='tour-go'
        disabled={!locked && id === current}
        onClick={() => {
          if (!canVisit(dest, badges)) return;
          travel(dest);
        }}
      >
        {goal}
      </button>
    </aside>
  );
}

export function IslandChart({ badges, current, travel, now, preview, close }: ChartProps) {
  const [selected, setSelected] = useState<IslandId | null>(preview ?? null);
  const [pinned, setPinned] = useState(!!preview);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const unlocked = tourRank(badges) >= 5;
  const dream = dreamAt(now).map;
  const reset = () => {
    setSelected(null);
    setPinned(false);
  };
  const dismiss = () => {
    trigger.current?.focus({ preventScroll: true });
    reset();
  };
  useV2EscapeHatch('tour-card', !!selected, dismiss, 85);
  const need = missing(badges, 5);
  return (
    <div
      className='tour-chart'
      ref={root}
      aria-label='环岛巡礼地图'
      data-new-art={hasChart}
      onClick={(e) => {
        if (e.target === e.currentTarget) reset();
      }}
    >
      <img
        className='tour-paper'
        alt=''
        src={assetUrl('./assets/v2/world-map/' + (hasChart ? 'island_tour_scroll_base.jpg' : 'scroll_base.png'))}
      />
      <svg viewBox='0 0 1280 720' className='tour-paths' aria-hidden='true'>
        {LINKS.map(([a, b]) =>
          isIsland(a) && isIsland(b) &&
          (
            <line
              key={a + b}
              x1={point(a).x}
              y1={point(a).y}
              x2={point(b).x}
              y2={point(b).y}
              stroke={canVisit(b, badges) ? '#af500f' : '#835632'}
              strokeDasharray='3 10'
              strokeWidth='5'
              strokeLinecap='round'
            />
          )
        )}
      </svg>
      {ISLAND_IDS.map((id, i) => {
        const [name, required, , , , fallback] = SITES[id];
        const pos = point(id);
        const road = id.startsWith('route');
        const locked = !canVisit(id, badges);
        const art = hasChart ? 'lm_' + id : id.startsWith('gym_') ? 'gym_steel' : fallback;
        return (
          <button
            type='button'
            key={id}
            className={'tour-pin' + (road ? ' tour-road' : '') + (locked ? ' tour-locked' : '')}
            style={{ left: pos.x / 12.8 + '%', top: pos.y / 7.2 + '%' }}
            aria-expanded={selected === id}
            data-tour={id}
            aria-current={current === id ? 'location' : undefined}
            aria-label={name + (locked ? '，前 ' + required + ' 馆后开放' : '，查看路线')}
            onPointerMove={(e) => {
              if (e.pointerType === 'mouse' && !pinned) {
                trigger.current = e.currentTarget;
                setSelected(id);
              }
            }}
            onFocus={(e) => {
              if (e.currentTarget.matches(':focus-visible')) {
                trigger.current = e.currentTarget;
                setSelected(id);
                setPinned(false);
              }
            }}
            onKeyDown={(e) => {
              const delta = ['ArrowLeft', 'ArrowUp'].includes(e.key)
                ? -1
                : ['ArrowRight', 'ArrowDown'].includes(e.key)
                ? 1
                : 0;
              if (!delta) return;
              e.preventDefault();
              root.current?.querySelectorAll<HTMLButtonElement>(
                '[data-tour]',
              )[(i + delta + ISLAND_IDS.length) % ISLAND_IDS.length]?.focus();
            }}
            onClick={(e) => {
              trigger.current = e.currentTarget;
              setSelected(id);
              setPinned(true);
              if (e.detail === 0) {
                requestAnimationFrame(() =>
                  (root.current?.querySelector<HTMLButtonElement>('.tour-go:not(:disabled)') ??
                    root.current?.querySelector<HTMLButtonElement>('.tour-dismiss'))?.focus()
                );
              }
            }}
          >
            {!road && (
              <img
                style={{ width: pos.width }}
                src={assetUrl('./assets/v2/world-map/landmarks/' + art + '.png')}
                alt=''
              />
            )}
            <b>{locked ? <LockKeyhole size={15} /> : current === id ? <MapPin size={16} /> : null}{name}</b>
            {!locked && dream === id && <small>幻梦</small>}
          </button>
        );
      })}
      {selected && (
        <Destination
          id={selected}
          badges={badges}
          current={current}
          travel={(id) => {
            if (current === id) {
              close();
              return;
            }
            travel(id);
          }}
          close={dismiss}
        />
      )}
      {!unlocked && !selected && (
        <div className='tour-progress' role='region' aria-label='前五馆解锁进度'>
          <div>
            初代道馆 {5 - need.length}/5<div
              className='tour-steps'
              role='progressbar'
              aria-valuenow={5 - need.length}
              aria-valuemax={5}
            >
              {gyms.slice(0, 5).map((g) => <i key={g.id} data-lit={badges.includes(g.badgeId)} />)}
            </div>
          </div>
          <div>
            还缺{shortList(badges, 5)}勋章<small>
              当前在{current === 'gym_steel' ? '钢烈道馆' : MAPS[current]?.name ?? MAPS.home.name} · 集齐后从赛番市出发
            </small>
          </div>
          <button
            type='button'
            onClick={() => {
              const target = need[0]!.mapId;
              if (target === current) close();
              else travel(target);
            }}
          >
            去{need[0]!.name}
          </button>
        </div>
      )}
    </div>
  );
}
