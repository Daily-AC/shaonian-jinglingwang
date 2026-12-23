import React, { useMemo, useRef, useState } from 'react';
import { getSpecies, getSpriteAssetPath } from '../data/sprites.ts';
import type { GymDef, MapDef, MapId } from '../data/types.ts';
import { ALL_GYMS, ALL_MAPS, MAPS } from '../data/world.ts';
import { IslandChart, MapTabs, type AtlasPage } from '../v2/island/IslandChart.tsx';
import { useV2FocusTrap } from '../v2/runtime/interactionGuards.ts';
import { isIsland, TOUR_BADGES } from '../data/exp1World.ts';
import { audio } from '../engine/audio.ts';
import { FlashModal, resolveHeroCostumeSprite } from './FlashChrome.tsx';
import { applyLocalAssetFallback, assetUrl } from '../utils/assetUrl.ts';
import '../styles/wave24-2013.css';

export interface WorldMapModalProps extends Partial<AtlasPage> {
  now?: number;
  currentMapId: MapId;
  earnedBadges: string[];
  activeQuestMapId?: MapId | null;
  serverName: string;
  /** 可选未解锁地图列表（生态区保持常驻开放） */
  lockedMapIds?: MapId[];
  playerGender?: 'M' | 'F';
  onTravel: (mapId: MapId) => void;
  onClose: () => void;
}

type LabelSide = 'left' | 'right' | 'top' | 'bottom';
type PillPlacement = LabelSide | 'top-right';

const PIN_LAYOUT: Partial<Record<MapId, { shortName: string; side: LabelSide; pillSide: PillPlacement }>> = {
  home: { shortName: '源深镇·小屋', side: 'right', pillSide: 'bottom' },
  manor: { shortName: '精灵庄园', side: 'left', pillSide: 'top' },
  route11: { shortName: '11号公路', side: 'right', pillSide: 'left' },
  shanbei: { shortName: '扇贝镇', side: 'left', pillSide: 'right' },
  gym_victory: { shortName: '胜利道馆', side: 'right', pillSide: 'top-right' },
  gym_steel: { shortName: '钢烈道馆', side: 'left', pillSide: 'bottom' },
  lanxing: { shortName: '蓝星镇', side: 'bottom', pillSide: 'top' },
  qijie: { shortName: '七节镇', side: 'top', pillSide: 'bottom' },
  route15: { shortName: '15号公路·温泉', side: 'left', pillSide: 'bottom' },
  chunlei: { shortName: '春雷市', side: 'bottom', pillSide: 'right' },
  gym_forest: { shortName: '森林道馆', side: 'right', pillSide: 'top' },
  eco_bamboo: { shortName: '生态一·竹林', side: 'left', pillSide: 'top' },
  eco_ice: { shortName: '生态二·冰洞', side: 'right', pillSide: 'bottom' },
  battle_center: { shortName: '对战中心', side: 'left', pillSide: 'bottom' },
  shenshou: { shortName: '神兽山', side: 'left', pillSide: 'bottom' },
};

const TOWN_LINKED_GYMS: Partial<Record<MapId, string[]>> = {
  shanbei: ['gym_victory'],
  chunlei: ['gym_forest'],
};

const ROUTE_LINKS: ReadonlyArray<readonly [MapId, MapId]> = [
  ['home', 'manor'],
  ['home', 'route11'],
  ['route11', 'shanbei'],
  ['shanbei', 'lanxing'],
  ['lanxing', 'qijie'],
  ['qijie', 'chunlei'],
  ['chunlei', 'route15'],
  ['route15', 'gym_steel'],
  ['chunlei', 'eco_bamboo'],
  ['route15', 'eco_ice'],
  ['eco_ice', 'shenshou'],
  ['qijie', 'battle_center'],
];

function getMapGyms(mapId: MapId): GymDef[] {
  const direct = ALL_GYMS.filter((g) => g.mapId === mapId);
  const linkedIds = TOWN_LINKED_GYMS[mapId] ?? [];
  const linked = ALL_GYMS.filter(
    (g) => linkedIds.includes(g.id) && !direct.some((d) => d.id === g.id),
  );
  return [...direct, ...linked];
}

function getCategoryStyle(map: MapDef): { label: string; bg: string; rim: string } {
  if (map.worldMapCategory === 'gym' || map.id === 'gym_steel') {
    return { label: '道馆', bg: '#DC2626', rim: '#FFE066' };
  }
  switch (map.worldMapCategory) {
    case 'home':
      return { label: '起点小屋', bg: '#EA580C', rim: '#FFF2A6' };
    case 'town':
      return { label: '城镇', bg: '#F59E0B', rim: '#FFF8C8' };
    case 'route':
      return map.hotSpringRect
        ? { label: '温泉公路', bg: '#0891B2', rim: '#CFFAFE' }
        : { label: '野外公路', bg: '#65A30D', rim: '#ECFCCB' };
    case 'eco':
      return { label: '生态区', bg: '#0D9488', rim: '#99F6E4' };
    case 'center':
      return { label: '对战殿堂', bg: '#C026D3', rim: '#FCE7F3' };
    case 'legend':
      return { label: '传说领域', bg: '#B45309', rim: '#FDE047' };
    default:
      return { label: '区域', bg: '#64748B', rim: '#F1F5F9' };
  }
}

function getLevelRangeText(map: MapDef, gyms: GymDef[]): string {
  const parts: string[] = [];
  if (map.wildSpawns.length > 0) {
    const lo = Math.min(...map.wildSpawns.map((s) => s.minLevel));
    const hi = Math.max(...map.wildSpawns.map((s) => s.maxLevel));
    parts.push(lo === hi ? `野外 Lv.${lo}` : `野外 Lv.${lo}–${hi}`);
  }
  if (gyms.length > 0) {
    const lo = Math.min(...gyms.map((g) => g.recommendedLevel));
    const hi = Math.max(...gyms.map((g) => g.recommendedLevel));
    parts.push(lo === hi ? `馆战 Lv.${lo}` : `馆战 Lv.${lo}–${hi}`);
  }
  if (parts.length > 0) return parts.join(' · ');
  if (map.id === 'battle_center') return 'Lv.15–100 · 五大玩法';
  if (map.id === 'home') return '休憩养成 · 温暖起点';
  if (map.id === 'shenshou') return '推荐 Lv.48–52';
  return '自由探索';
}

function getLabelPosStyle(side: LabelSide): React.CSSProperties {
  switch (side) {
    case 'left':
      return { right: 'calc(100% + 6px)', top: '50%', transform: 'translateY(-50%)' };
    case 'right':
      return { left: 'calc(100% + 6px)', top: '50%', transform: 'translateY(-50%)' };
    case 'top':
      return { bottom: 'calc(100% + 5px)', left: '50%', transform: 'translateX(-50%)' };
    case 'bottom':
    default:
      return { top: 'calc(100% + 5px)', left: '50%', transform: 'translateX(-50%)' };
  }
}

function getPillAnchorStyle(placement: PillPlacement): React.CSSProperties {
  switch (placement) {
    case 'left':
      return {
        right: 'calc(100% + 6px)',
        top: '50%',
        transform: 'translateY(-50%)',
        flexDirection: 'column',
        alignItems: 'flex-end',
      };
    case 'right':
      return {
        left: 'calc(100% + 6px)',
        top: '50%',
        transform: 'translateY(-50%)',
        flexDirection: 'column',
        alignItems: 'flex-start',
      };
    case 'top-right':
      return {
        left: 'calc(100% + 4px)',
        bottom: 'calc(100% - 2px)',
        flexDirection: 'row',
        alignItems: 'center',
      };
    case 'bottom':
      return {
        top: 'calc(100% + 4px)',
        left: '50%',
        transform: 'translateX(-50%)',
        flexDirection: 'row',
        alignItems: 'center',
      };
    case 'top':
    default:
      return {
        bottom: 'calc(100% + 4px)',
        left: '50%',
        transform: 'translateX(-50%)',
        flexDirection: 'row',
        alignItems: 'center',
      };
  }
}

const PinGlyph: React.FC<{ map: MapDef; locked: boolean }> = ({ map, locked }) => {
  if (locked) {
    return (
      <svg width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
        <rect x="3" y="7" width="10" height="7" rx="1.8" fill="#E2E8F0" stroke="#1B0904" strokeWidth="1.5" />
        <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="#E2E8F0" strokeWidth="1.8" />
      </svg>
    );
  }
  if (map.worldMapCategory === 'home') {
    return (
      <svg width={15} height={15} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 8L8 2.5L14 8H12V13.5H4V8H2Z" fill="#FFFDF4" stroke="#1B0904" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    );
  }
  if (map.worldMapCategory === 'legend') {
    return (
      <svg width={16} height={14} viewBox="0 0 18 14" aria-hidden="true">
        <polygon points="2,12 1,3 6,7 9,1.5 12,7 17,3 16,12" fill="#FFF7A6" stroke="#1B0904" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    );
  }
  if (map.worldMapCategory === 'gym' || map.id === 'gym_steel') {
    return (
      <svg width={14} height={15} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.5L13.5 4V8.5C13.5 11.7 11 13.7 8 14.8C5 13.7 2.5 11.7 2.5 8.5V4L8 1.5Z" fill="#FFF4B8" stroke="#1B0904" strokeWidth="1.3" />
      </svg>
    );
  }
  if (map.worldMapCategory === 'center') {
    return (
      <svg width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 13L13 3M13 13L3 3" stroke="#FFFDF4" strokeWidth="2.6" strokeLinecap="round" />
        <circle cx="8" cy="8" r="2.2" fill="#FFE066" />
      </svg>
    );
  }
  if (map.worldMapCategory === 'eco') {
    return (
      <svg width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
        <polygon points="8,1.5 10.2,6 15,8 10.2,10 8,14.5 5.8,10 1,8 5.8,6" fill="#ECFEFF" stroke="#1B0904" strokeWidth="1.2" />
      </svg>
    );
  }
  return (
    <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4" fill="#FFFDF4" stroke="#1B0904" strokeWidth="1.4" />
    </svg>
  );
};

const GoldStarIcon: React.FC<{ size?: number }> = ({ size = 12 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink: 0 }}>
    <polygon
      points="8,1.2 10.1,5.6 15,6.3 11.4,9.7 12.3,14.6 8,12.2 3.7,14.6 4.6,9.7 1,6.3 5.9,5.6"
      fill="#FFE14D"
      stroke="#1B0904"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
  </svg>
);

export const WorldMapModal: React.FC<WorldMapModalProps> = ({
  currentMapId,
  tour: page, changePage: onPage, preview, now = Date.now(),
  earnedBadges,
  activeQuestMapId,
  serverName,
  lockedMapIds,
  playerGender = 'M',
  onTravel,
  onClose,
}) => {
  const root = useRef<HTMLDivElement>(null);
  const [localTour, setLocalTour] = useState(isIsland(currentMapId));
  const tour = page ?? localTour;
  const changePage = onPage ?? setLocalTour;
  useV2FocusTrap(root, tour);
  const [selectedId, setSelectedId] = useState<MapId>(isIsland(currentMapId) ? 'gym_steel' : currentMapId);
  const [hoveredId, setHoveredId] = useState<MapId | null>(null);

  const progress = TOUR_BADGES.filter((id) => earnedBadges.includes(id)).length;
  const badgeSet = useMemo(() => new Set(earnedBadges), [earnedBadges]);
  const lockedSet = useMemo(() => {
    const s = new Set<MapId>(lockedMapIds ?? []);
    // 单机友好节奏：周末生态区保持开放
    s.delete('eco_bamboo');
    s.delete('eco_ice');
    return s;
  }, [lockedMapIds]);

  const visibleMaps = useMemo(
    () =>
      ALL_MAPS.filter(
        (m) => m.showOnWorldMap || m.id === currentMapId || m.id === activeQuestMapId,
      ),
    [currentMapId, activeQuestMapId],
  );

  const inspectedId = hoveredId ?? selectedId;
  const activeMap = MAPS[inspectedId] ?? MAPS[currentMapId] ?? ALL_MAPS[0];
  const activeGyms = useMemo(() => getMapGyms(activeMap.id), [activeMap.id]);
  const isLockedActive = lockedSet.has(activeMap.id);
  const isCurrentActive = activeMap.id === currentMapId;
  const catStyle = getCategoryStyle(activeMap);

  const previewSprites = useMemo(() => {
    const out: Array<{ speciesId: string; lv: string; isBoss?: boolean }> = [];
    const seen = new Set<string>();
    for (const ds of activeMap.displaySprites ?? []) {
      if (seen.has(ds.speciesId)) continue;
      seen.add(ds.speciesId);
      out.push({ speciesId: ds.speciesId, lv: `Lv.${ds.level}`, isBoss: ds.isBoss });
    }
    for (const ws of activeMap.wildSpawns) {
      if (seen.has(ws.speciesId)) continue;
      seen.add(ws.speciesId);
      out.push({
        speciesId: ws.speciesId,
        lv: ws.minLevel === ws.maxLevel ? `Lv.${ws.minLevel}` : `Lv.${ws.minLevel}-${ws.maxLevel}`,
      });
    }
    for (const npc of activeMap.npcs) {
      if (npc.bossSpeciesId && !seen.has(npc.bossSpeciesId)) {
        seen.add(npc.bossSpeciesId);
        out.push({
          speciesId: npc.bossSpeciesId,
          lv: npc.bossLevel ? `Lv.${npc.bossLevel}` : '传说',
          isBoss: true,
        });
      }
    }
    return out.slice(0, 4);
  }, [activeMap]);

  // 防遮挡：目标在右半区 (x > 52%) 时卡片停靠左下，目标在左半区 (x <= 52%) 时停靠右下
  const cardOnLeft = activeMap.worldMapPos.x > 52;

  const triggerTravel = (mapId: MapId) => {
    if (lockedSet.has(mapId)) {
      setSelectedId(mapId);
      return;
    }
    audio.playSfx('warp');
    onTravel(mapId);
  };

  const heroAvatarSrc = assetUrl(
    resolveHeroCostumeSprite(playerGender === 'F' ? 'girl' : 'boy'),
  );

  if (tour) return <div ref={root} className="v2-wmap-root" role="dialog" aria-label="世界地图" aria-modal="true">
    <MapTabs badges={earnedBadges} tour={tour} changePage={changePage}/>
    <IslandChart current={currentMapId} badges={earnedBadges} now={now} travel={onTravel} preview={preview} close={onClose}/>
    <button type="button" className="v2-wmap-close" aria-label="关闭世界地图" onClick={onClose}>
      <img src={assetUrl('./assets/v2/overworld/btn_close_round.png')} alt="" className="v2-wmap-close-img"/>
    </button>
  </div>;
  return (
    <FlashModal
      title="世界地图"
      icon="compass"
      variant="crimson"
      width={886}
      height={514}
      onClose={onClose}
      headerLeft={
        <span
          style={{
            padding: '3px 10px',
            fontSize: 12,
            fontWeight: 900,
            color: '#FFE89E',
            background: '#1E0A05',
            border: '2px solid #A86416',
            borderRadius: 999,
            whiteSpace: 'nowrap',
          }}
        >
          {serverName}
        </span>
      }
      headerRight={
        <div className="tour-classic-tabs">
          <MapTabs badges={earnedBadges} tour={false} changePage={changePage} />
        </div>
      }
      bodyStyle={{
        padding: 6,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
      footer={
        <>
          <span
          className="tabular"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 10px',
            fontSize: 12,
            fontWeight: 900,
            color: '#FFF6C8',
            background: '#1E0A05',
            border: '2px solid #E6931B',
            borderRadius: 999,
            whiteSpace: 'nowrap',
          }}
        >
          <GoldStarIcon size={13} />
          光照会勋章 {progress} / {TOUR_BADGES.length}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 12, fontWeight: 800, color: '#F5DFB0' }}>
            {[
              { color: '#F59E0B', text: '城镇' },
              { color: '#65A30D', text: '公路 / 温泉' },
              { color: '#0D9488', text: '生态区（周末异色 3×）' },
              { color: '#DC2626', text: '道馆' },
              { color: '#B45309', text: '神兽山' },
            ].map((it) => (
              <span key={it.text} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span
                  style={{
                    width: 11,
                    height: 11,
                    borderRadius: '50%',
                    background: it.color,
                    border: '2px solid #1B0904',
                    boxShadow: '0 0 0 1px #FFE89E',
                  }}
                />
                {it.text}
              </span>
            ))}
          </div>
          <span style={{ fontSize: 12, fontWeight: 800, color: '#FFE4A3', whiteSpace: 'nowrap' }}>
            点击任意已解锁地标即可前往
          </span>
        </>
      }
    >
      <div className="w24-map-frame">
        <img
          src={assetUrl('./assets/maps/world_map.jpg')}
          alt="趣丸岛世界地图"
          draggable={false}
          onError={(e) => applyLocalAssetFallback(e.currentTarget)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            userSelect: 'none',
          }}
        />

        {/* 柔和描金岛屿航路虚线 */}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
          }}
        >
          {ROUTE_LINKS.map(([aId, bId]) => {
            const a = MAPS[aId];
            const b = MAPS[bId];
            if (!a || !b) return null;
            const linkUnlocked = !lockedSet.has(aId) && !lockedSet.has(bId);
            return (
              <g key={`${aId}_${bId}`}>
                <line
                  x1={a.worldMapPos.x}
                  y1={a.worldMapPos.y}
                  x2={b.worldMapPos.x}
                  y2={b.worldMapPos.y}
                  stroke="#1B0904"
                  strokeWidth="1.05"
                  strokeDasharray="1.5 1.1"
                  strokeOpacity={linkUnlocked ? '0.45' : '0.22'}
                />
                <line
                  x1={a.worldMapPos.x}
                  y1={a.worldMapPos.y}
                  x2={b.worldMapPos.x}
                  y2={b.worldMapPos.y}
                  stroke={linkUnlocked ? '#FFE888' : '#94A3B8'}
                  strokeWidth="0.62"
                  strokeDasharray="1.5 1.1"
                  strokeOpacity={linkUnlocked ? '0.92' : '0.48'}
                />
              </g>
            );
          })}
        </svg>

        {/* 闪耀鎏金地标信标 */}
        {visibleMaps.map((m) => {
          const layout = PIN_LAYOUT[m.id] ?? { shortName: m.name, side: 'bottom' as LabelSide, pillSide: 'top' as PillPlacement };
          const isCurrent = m.id === currentMapId;
          const isQuest = m.id === activeQuestMapId;
          const isLocked = lockedSet.has(m.id);
          const isInspected = m.id === inspectedId;
          const style = getCategoryStyle(m);
          const gyms = getMapGyms(m.id);
          const clearedCount = gyms.filter((g) => badgeSet.has(g.badgeId)).length;
          const pinSize = isCurrent || m.worldMapCategory === 'legend' ? 32 : 27;
          const showGoldBeacon =
            !isLocked &&
            !isCurrent &&
            (isQuest || isInspected || m.worldMapCategory === 'gym' || m.worldMapCategory === 'legend');

          return (
            <button
              key={m.id}
              type="button"
              onMouseEnter={() => {
                setHoveredId(m.id);
                setSelectedId(m.id);
              }}
              onMouseLeave={() => setHoveredId(null)}
              onFocus={() => setSelectedId(m.id)}
              onClick={() => triggerTravel(m.id)}
              aria-label={`${m.id === 'gym_steel' ? '钢烈道馆' : m.name}${isCurrent ? '（当前位置）' : ''}${isLocked ? '（未解锁）' : ''}`}
              style={{
                position: 'absolute',
                left: `${m.worldMapPos.x}%`,
                top: `${m.worldMapPos.y}%`,
                transform: `translate(-50%, -50%) scale(${isInspected ? 1.14 : 1})`,
                zIndex: isCurrent ? 9 : isQuest ? 8 : isInspected ? 7 : 4,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: pinSize,
                height: pinSize,
                borderRadius: '50%',
                background: isLocked
                  ? 'linear-gradient(180deg, #64748B 0%, #334155 100%)'
                  : style.bg,
                border: '2.5px solid #160502',
                opacity: isLocked ? 0.78 : 1,
                filter: isLocked ? 'saturate(0.35)' : undefined,
                boxShadow: isInspected
                  ? '0 0 0 3px #FFE85E, 0 0 14px rgba(255, 226, 94, 0.78), 0 4px 8px rgba(0,0,0,0.68)'
                  : `0 0 0 2px ${isLocked ? '#94A3B8' : style.rim}, 0 3px 6px rgba(0,0,0,0.58)`,
                transition: 'transform 100ms ease, box-shadow 100ms ease',
                cursor: isLocked ? 'not-allowed' : 'pointer',
              }}
            >
              {isCurrent ? (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    borderRadius: '50%',
                    overflow: 'hidden',
                    background: '#FFE885',
                  }}
                >
                  <img
                    src={heroAvatarSrc}
                    alt="当前位置"
                    draggable={false}
                    onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      objectPosition: '50% 10%',
                      transform: 'scale(1.3)',
                      display: 'block',
                    }}
                  />
                </div>
              ) : (
                <PinGlyph map={m} locked={isLocked} />
              )}

              {/* 鎏金发光航标脉冲环（主线目标 / 选中节点 / 道馆 / 神兽山） */}
              {showGoldBeacon && <span className="w24-map-beacon-ring" aria-hidden="true" />}

              {/* 当前位置鲜绿雷达脉冲环 */}
              {isCurrent && <span className="w24-map-current-pulse" aria-hidden="true" />}

              {/* 防遮挡定位容器：你在这里 / 主线目标按节点空旷方向停靠，绝不遮挡相邻路名 */}
              {(isCurrent || isQuest) && (
                <span
                  style={{
                    position: 'absolute',
                    ...getPillAnchorStyle(layout.pillSide),
                    display: 'inline-flex',
                    gap: 3,
                    pointerEvents: 'none',
                    zIndex: 10,
                  }}
                >
                  {isCurrent && (
                    <span
                      style={{
                        padding: '1px 6px',
                        fontSize: 11,
                        fontWeight: 900,
                        lineHeight: 1.25,
                        color: '#FFFFFF',
                        background: 'linear-gradient(180deg, #6CE022 0%, #2D8A06 100%)',
                        border: '1.8px solid #1B0904',
                        borderRadius: 999,
                        whiteSpace: 'nowrap',
                        boxShadow: '0 2px 0 #1B0904',
                      }}
                    >
                      你在这里
                    </span>
                  )}
                  {isQuest && (
                    <span
                      aria-hidden="true"
                      style={{
                        display: 'inline-flex',
                        flexDirection: layout.pillSide === 'bottom' ? 'column-reverse' : layout.pillSide === 'left' ? 'row' : layout.pillSide === 'right' ? 'row-reverse' : 'column',
                        alignItems: 'center',
                        animation: 'gentleFloat 0.85s ease-in-out infinite',
                      }}
                    >
                      <span
                        style={{
                          padding: '1px 6px',
                          fontSize: 11,
                          fontWeight: 900,
                          lineHeight: 1.25,
                          color: '#2B0F02',
                          background: 'linear-gradient(180deg, #FFF59D 0%, #F5A615 100%)',
                          border: '1.8px solid #1B0904',
                          borderRadius: 999,
                          whiteSpace: 'nowrap',
                          boxShadow: '0 2px 0 #1B0904',
                        }}
                      >
                        主线目标
                      </span>
                      {!isCurrent && layout.pillSide === 'top' && (
                        <svg width={12} height={7} viewBox="0 0 14 9">
                          <polygon points="7,8.5 1,1 13,1" fill="#FFE14D" stroke="#1B0904" strokeWidth="1.8" />
                        </svg>
                      )}
                      {!isCurrent && layout.pillSide === 'bottom' && (
                        <svg width={12} height={7} viewBox="0 0 14 9">
                          <polygon points="7,0.5 1,8 13,8" fill="#FFE14D" stroke="#1B0904" strokeWidth="1.8" />
                        </svg>
                      )}
                      {!isCurrent && layout.pillSide === 'left' && (
                        <svg width={7} height={11} viewBox="0 0 9 14">
                          <polygon points="8.5,7 1,1 1,13" fill="#FFE14D" stroke="#1B0904" strokeWidth="1.8" />
                        </svg>
                      )}
                      {!isCurrent && layout.pillSide === 'right' && (
                        <svg width={7} height={11} viewBox="0 0 9 14">
                          <polygon points="0.5,7 8,1 8,13" fill="#FFE14D" stroke="#1B0904" strokeWidth="1.8" />
                        </svg>
                      )}
                    </span>
                  )}
                </span>
              )}

              {/* 粗描边地标名 + 已获徽章星 */}
              <span
                style={{
                  position: 'absolute',
                  ...getLabelPosStyle(layout.side),
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  padding: '1px 6px',
                  fontSize: 12,
                  fontWeight: 900,
                  lineHeight: 1.2,
                  color: isInspected ? '#FFE85E' : '#FFFDF5',
                  background: 'rgba(24, 9, 4, 0.82)',
                  border: `1.5px solid ${isInspected ? '#FFE85E' : '#1B0904'}`,
                  borderRadius: 5,
                  whiteSpace: 'nowrap',
                  textShadow: '0 1px 0 #1B0904',
                  pointerEvents: 'none',
                }}
              >
                <span>{layout.shortName}</span>
                {clearedCount > 0 &&
                  Array.from({ length: clearedCount }).map((_, si) => (
                    <GoldStarIcon key={si} size={11} />
                  ))}
              </span>
            </button>
          );
        })}

        {/* 智能防遮挡红木描金地标预览卡（右半区停左下，左半区停右下） */}
        <div
          className="w24-map-card"
          style={{
            left: cardOnLeft ? 10 : undefined,
            right: cardOnLeft ? undefined : 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <span
                className="stroke-text"
                style={{
                  fontSize: 15.5,
                  fontWeight: 900,
                  color: '#FFF9E8',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {activeMap.id === 'gym_steel' ? '钢烈道馆' : activeMap.name}
              </span>
              <span
                style={{
                  padding: '1px 7px',
                  fontSize: 11.5,
                  fontWeight: 900,
                  color: '#FFFDF5',
                  background: catStyle.bg,
                  border: '1.5px solid #160502',
                  borderRadius: 5,
                  flexShrink: 0,
                }}
              >
                {catStyle.label}
              </span>
            </div>
            {activeGyms.length > 0 && (
              <span
                className="tabular"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  padding: '1px 7px',
                  borderRadius: 999,
                  background: 'rgba(18, 6, 2, 0.72)',
                  border: '1.4px solid #F4C453',
                  fontSize: 11.5,
                  fontWeight: 900,
                  color: '#FFE878',
                  flexShrink: 0,
                }}
              >
                <GoldStarIcon />
                徽章 {activeGyms.filter((g) => badgeSet.has(g.badgeId)).length}/{activeGyms.length}
              </span>
            )}
          </div>

          <div
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: '#F0D5A8',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              flexWrap: 'wrap',
            }}
          >
            <span>{activeMap.id === 'gym_steel' ? '第 5 馆 · 通往环岛巡礼' : getLevelRangeText(activeMap, activeGyms)}</span>
            {activeMap.worldMapCategory === 'eco' && (
              <span
                style={{
                  padding: '1px 7px',
                  fontSize: 11.5,
                  fontWeight: 900,
                  color: '#064E3B',
                  background: '#A7F3D0',
                  border: '1.5px solid #047857',
                  borderRadius: 4,
                  whiteSpace: 'nowrap',
                }}
              >
                生态区开放中 · 周末异色概率 3×
              </span>
            )}
          </div>

          {activeGyms.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              {activeGyms.map((g) => {
                const earned = badgeSet.has(g.badgeId);
                return (
                  <span
                    key={g.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      padding: '1px 7px',
                      borderRadius: 5,
                      fontSize: 11,
                      fontWeight: 900,
                      background: earned ? '#3B2805' : '#260B04',
                      border: `1.3px solid ${earned ? '#FFE85E' : '#7C4418'}`,
                      color: earned ? '#FFF2A6' : '#D8BD96',
                    }}
                  >
                    <GoldStarIcon size={10} />
                    {g.badgeName}
                    {earned ? ' · 已获' : ''}
                  </span>
                );
              })}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
              {previewSprites.length > 0 ? (
                previewSprites.map((sp) => {
                  const spec = getSpecies(sp.speciesId);
                  return (
                    <div
                      key={sp.speciesId}
                      title={`${spec.name} ${sp.lv}`}
                      className={`w24-map-sprite-chip ${sp.isBoss ? 'w24-map-sprite-chip--boss' : ''}`}
                    >
                      <img
                        src={assetUrl(getSpriteAssetPath(sp.speciesId, false))}
                        alt={spec.name}
                        draggable={false}
                        onError={(e) => applyLocalAssetFallback(e.currentTarget)}
                        style={{ width: 34, height: 34, objectFit: 'contain' }}
                      />
                    </div>
                  );
                })
              ) : (
                <span style={{ fontSize: 12, fontWeight: 700, color: '#DEC298' }}>
                  {activeMap.regionTag}
                </span>
              )}
            </div>

            {isLockedActive ? (
              <span
                style={{
                  padding: '5px 10px',
                  fontSize: 12,
                  fontWeight: 900,
                  color: '#FFF6E0',
                  background: '#475569',
                  border: '2px solid #160502',
                  borderRadius: 6,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                击败上一座道馆解锁
              </span>
            ) : isCurrentActive ? (
              <span
                style={{
                  padding: '5px 12px',
                  fontSize: 12,
                  fontWeight: 900,
                  color: '#2B1203',
                  background: '#FFE478',
                  border: '2px solid #160502',
                  borderRadius: 6,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                当前位置
              </span>
            ) : (
              <button
                type="button"
                className="flash-btn-green"
                onClick={() => triggerTravel(activeMap.id)}
                style={{ padding: '6px 14px', fontSize: 13, flexShrink: 0 }}
              >
                立刻前往
              </button>
            )}
          </div>
        </div>
      </div>
    </FlashModal>
  );
};

export default WorldMapModal;
