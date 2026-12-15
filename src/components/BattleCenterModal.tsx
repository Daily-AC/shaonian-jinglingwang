import React, { useEffect, useRef, useState } from 'react';
import { COSTUMES_BY_ID } from '../data/world.ts';
import {
  getSpecies,
  getSpriteAssetPath,
  getSpriteShinyFilter,
} from '../data/sprites.ts';
import { TYPE_META } from '../data/typeChart.ts';
import { assetUrl } from '../utils/assetUrl.ts';
import type {
  ElementType,
  NpcKey,
  SaveSlot,
  SpriteInstance,
  StatKey,
} from '../data/types.ts';
import {
  addExp,
  createSpriteInstance,
  getDisplaySpeciesId,
  healParty,
  healSprite,
} from '../engine/core.ts';
import { audio } from '../engine/audio.ts';
import {
  FlashModal,
  PearlDot,
  QualityCrowns,
  StampBadge,
} from './FlashChrome.tsx';
import { HandPaintedIcon } from './Icons.tsx';
import { InlineSpinner } from './InlineSpinner.tsx';
import type { QuotaActivityKey, QuotaBatchCount } from '../../shared/protocol.ts';
import { BatchVoucherBar, QuotaStatusBar } from '../features/quota';
import type { QuotaController } from './V3DailyModals.tsx';
import '../styles/wave56-2013.css';

export type BattleCenterMode = 'tianji' | 'brawl' | 'illusion' | 'tower' | 'king';

export interface TianjiEnemySlot {
  speciesId: string;
  level: number;
  tier: '上等马' | '中等马' | '下等马';
  isShiny?: boolean;
}

export interface TianjiMatchState {
  seriesId: string;
  round: number; // 0, 1, 2 (3 = finished)
  playerWins: number;
  enemyWins: number;
  results: Array<'win' | 'lose' | null>;
  playerOrderUids: string[]; // length 3 (supports 'trial_0'..'trial_2' if party < 3)
  enemyOrder: TianjiEnemySlot[]; // length 3
}

export interface BattleCenterLaunchPayload {
  mode: BattleCenterMode;
  title: string;
  enemyTeam: SpriteInstance[];
  playerOverrideTeam?: SpriteInstance[];
  enemyTrainerName: string;
  enemyNpcKey: NpcKey;
  rewardPearls: number;
  rewardStamps: number;
  rewardExpMult?: number;
  rewardItems?: Array<{ itemId: string; count: number }>;
  hologramEnemy?: boolean;
  meta?: Record<string, unknown>;
}

export interface BattleCenterPanelProps {
  save: SaveSlot;
  onUpdateSave: (updater: (prev: SaveSlot) => SaveSlot) => void;
  onLaunchMatch: (payload: BattleCenterLaunchPayload) => boolean | void;
  onToast: (msg: string) => void;
  onClose: () => void;
  tianjiMatch?: TianjiMatchState | null;
  onChangeTianjiMatch?: (next: TianjiMatchState | null) => void;
  quota?: QuotaController;
}

export interface BattleCenterModalProps extends BattleCenterPanelProps {
  initialMode?: BattleCenterMode;
}

const EV_STATS: ReadonlyArray<{ key: StatKey; label: string }> = [
  { key: 'hp', label: '体力' },
  { key: 'atk', label: '攻击' },
  { key: 'def', label: '防御' },
  { key: 'spatk', label: '特攻' },
  { key: 'spdef', label: '特防' },
  { key: 'spd', label: '速度' },
];

const TRIAL_SPECIES = ['mianmianqiu', 'nuanyingwu', 'bobo'] as const;

const TIANJI_POOLS = {
  upper: ['ailuosi', 'kelebing', 'huobaotu', 'mandouxiongmao', 'tisitan', 'yitenuosi'],
  mid: ['shuiyuehu', 'diaodenggui', 'jiqiaomoling', 'cilijuxie', 'wushitanglang', 'shandianliequan'],
  lower: ['xiaoshun', 'zuandishu', 'pipinuo', 'juanjuanmao', 'xueweishi', 'pengkesanbao'],
} as const;

const SEAN_POOL = [
  'pengkesanbao',
  'mandouxiongmao',
  'shuiyuehu',
  'diaodenggui',
  'shandianliequan',
  'wushitanglang',
  'qiaoba',
  'yifulin',
  'baoshilong',
  'zhake',
] as const;

interface TowerFloorDef {
  floor: number;
  title: string;
  guards: [string, string, string, string];
  levelOffset: number;
  rewardPearls: number;
  rewardStamps: number;
}

const TOWER_FLOORS: readonly TowerFloorDef[] = [
  { floor: 1, title: '微光大厅', guards: ['shunmaoquan', 'mianmianqiu', 'zuandishu', 'feifeitouling'], levelOffset: -3, rewardPearls: 4500, rewardStamps: 1 },
  { floor: 2, title: '暖焰回廊', guards: ['nuanyingwu', 'juanjuanmao', 'bobo', 'pipinuo'], levelOffset: -1, rewardPearls: 6000, rewardStamps: 1 },
  { floor: 3, title: '疾风试炼层', guards: ['wushitanglang', 'jianjiashou', 'shandianliequan', 'xueweishi'], levelOffset: 0, rewardPearls: 8000, rewardStamps: 2 },
  { floor: 4, title: '幽影钟楼', guards: ['diaodenggui', 'jiqiaomoling', 'pengkesanbao', 'nainaihua'], levelOffset: 1, rewardPearls: 10000, rewardStamps: 2 },
  { floor: 5, title: '极光星台', guards: ['shuiyuehu', 'cilijuxie', 'qiaoba', 'yifulin'], levelOffset: 2, rewardPearls: 13000, rewardStamps: 3 },
  { floor: 6, title: '龙吟圣殿', guards: ['kelebing', 'mandouxiongmao', 'zhake', 'baoshilong'], levelOffset: 3, rewardPearls: 17000, rewardStamps: 3 },
  { floor: 7, title: '梦幻之巅', guards: ['yitenuosi', 'ailuosi', 'tisitan', 'liehunshou'], levelOffset: 5, rewardPearls: 26000, rewardStamps: 5 },
];

type TowerEventKind =
  | 'exp'
  | 'elite'
  | 'chest'
  | 'heal'
  | 'pearls'
  | 'stamps'
  | 'guard'
  | 'skip';

interface TowerWheelSlot {
  idx: number;
  kind: TowerEventKind;
  label: string;
  sub: string;
  accent: string;
  row: number;
  col: number;
}

// 8 clockwise slots framing the center tactile red lever (3x3 board)
const TOWER_SLOTS: readonly TowerWheelSlot[] = [
  { idx: 0, kind: 'exp', label: '双倍经验', sub: '全队经验暴涨', accent: '#38BDF8', row: 1, col: 1 },
  { idx: 1, kind: 'elite', label: '精英守卫', sub: '双倍邮票挑战', accent: '#F97316', row: 1, col: 2 },
  { idx: 2, kind: 'chest', label: '神秘宝箱', sub: '稀有道具惊喜', accent: '#E879F9', row: 1, col: 3 },
  { idx: 3, kind: 'heal', label: '全队回复', sub: '满血满 PP！', accent: '#4ADE80', row: 2, col: 3 },
  { idx: 4, kind: 'pearls', label: '珍珠大奖', sub: '闪亮珍珠雨', accent: '#FACC15', row: 3, col: 3 },
  { idx: 5, kind: 'stamps', label: '邮票惊喜', sub: '获赠邮票 ×2', accent: '#FB7185', row: 3, col: 2 },
  { idx: 6, kind: 'guard', label: '强敌挑战', sub: '击败晋级登楼', accent: '#EF4444', row: 3, col: 1 },
  { idx: 7, kind: 'skip', label: '直接登楼', sub: '传送门升一层', accent: '#A78BFA', row: 2, col: 1 },
];

interface KingStageDef {
  round: number;
  bracketLabel: string;
  stageName: string;
  trainerName: string;
  trainerTitle: string;
  npcKey: NpcKey;
  quote: string;
  speciesIds: string[];
  levelOffset: number;
  rewardPearls: number;
  rewardStamps: number;
  isFinal?: boolean;
}

const KING_STAGES: readonly KingStageDef[] = [
  {
    round: 0,
    bracketLabel: '12 强',
    stageName: '12 强揭幕战',
    trainerName: '小武',
    trainerTitle: '源深镇劲敌',
    npcKey: 'xiaowu',
    quote: '在王者之战的第一轮就撞见你啦！拿出全部实力吧！',
    speciesIds: ['shunmaoquan', 'wushitanglang', 'shandianliequan'],
    levelOffset: -2,
    rewardPearls: 15000,
    rewardStamps: 2,
  },
  {
    round: 1,
    bracketLabel: '6 强',
    stageName: '6 强晋级赛',
    trainerName: '艾米丽',
    trainerTitle: '烈焰杂技团长',
    npcKey: 'emily',
    quote: '刚吃饱拉面热完身！撑过我的烈焰连环就让你进半决赛！',
    speciesIds: ['juanjuanmao', 'huopushou', 'yifulin'],
    levelOffset: 0,
    rewardPearls: 30000,
    rewardStamps: 3,
  },
  {
    round: 2,
    bracketLabel: '半决赛',
    stageName: '荣耀半决赛',
    trainerName: 'J 博士',
    trainerTitle: '赛番市发明家',
    npcKey: 'drj',
    quote: '我的磁场模型推算出你有 48.7% 的胜率——用羁绊打破数据吧！',
    speciesIds: ['jiqiaomoling', 'cilijuxie', 'qiaoba', 'zhake'],
    levelOffset: 2,
    rewardPearls: 60000,
    rewardStamps: 5,
  },
  {
    round: 3,
    bracketLabel: '总决赛',
    stageName: '王者总决赛',
    trainerName: '尼古拉',
    trainerTitle: '极英团军师',
    npcKey: 'nicola',
    quote: '唯有站在巅峰的二人能听见全场欢呼。全力以赴，让我见识你的伙伴！',
    speciesIds: ['kelebing', 'yitenuosi', 'ailuosi', 'zhenyagusi'],
    levelOffset: 4,
    rewardPearls: 300000,
    rewardStamps: 12,
    isFinal: true,
  },
];

// ==================== Helpers ====================

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function getAvgPartyLevel(party: readonly SpriteInstance[]): number {
  if (party.length === 0) return 15;
  const sorted = [...party].sort((a, b) => b.level - a.level).slice(0, 3);
  const avg = sorted.reduce((acc, s) => acc + s.level, 0) / sorted.length;
  return Math.max(8, Math.min(95, Math.round(avg)));
}

function clampLv(v: number): number {
  return Math.max(5, Math.min(100, Math.round(v)));
}

function cloneSprite(s: SpriteInstance): SpriteInstance {
  return {
    ...s,
    ivs: { ...s.ivs },
    evs: { ...s.evs },
    skillIds: [...s.skillIds],
    learnedSkillIds: [...s.learnedSkillIds],
    skillPps: { ...s.skillPps },
    charms: [...s.charms],
  };
}

function buildTrialSprite(slotIdx: number, baseLv: number): SpriteInstance {
  const spId = TRIAL_SPECIES[slotIdx % TRIAL_SPECIES.length];
  const sp = createSpriteInstance(spId, clampLv(baseLv - 2 + slotIdx), { crownTarget: 3 });
  return { ...sp, uid: `trial_${slotIdx}`, nickname: `租借·${getSpecies(spId).name}` };
}

function generateTianjiSeries(party: readonly SpriteInstance[]): TianjiMatchState {
  const avgLv = getAvgPartyLevel(party);
  const rawEnemies: TianjiEnemySlot[] = [
    { speciesId: pickRandom(TIANJI_POOLS.upper), level: clampLv(avgLv + 6), tier: '上等马', isShiny: Math.random() < 0.2 },
    { speciesId: pickRandom(TIANJI_POOLS.mid), level: clampLv(avgLv), tier: '中等马' },
    { speciesId: pickRandom(TIANJI_POOLS.lower), level: clampLv(avgLv - 5), tier: '下等马' },
  ];
  const enemies = rawEnemies.sort(() => Math.random() - 0.5);

  const playerOrderUids: string[] = [];
  for (let i = 0; i < 3; i++) {
    playerOrderUids.push(party[i] ? party[i].uid : `trial_${i}`);
  }

  return {
    seriesId: `tj_${Date.now().toString(36)}`,
    round: 0,
    playerWins: 0,
    enemyWins: 0,
    results: [null, null, null],
    playerOrderUids,
    enemyOrder: enemies,
  };
}

const TypePill: React.FC<{ type: ElementType }> = ({ type }) => {
  const m = TYPE_META[type];
  return (
    <span
      style={{
        display: 'inline-flex',
        padding: '1px 6px',
        borderRadius: 4,
        background: `linear-gradient(180deg, ${m.highlight} 0%, ${m.bg} 55%, ${m.border} 100%)`,
        border: '1.5px solid #1B0904',
        fontSize: 12,
        fontWeight: 900,
        color: '#FFFFFF',
        textShadow: '0 1px 0 #1B0904',
        lineHeight: 1.2,
      }}
    >
      {m.short}
    </span>
  );
};

const CoachBanner: React.FC<{
  npcKey: NpcKey;
  name: string;
  role: string;
  quote: string;
  rightSlot?: React.ReactNode;
}> = ({ npcKey, name, role, quote, rightSlot }) => (
  <div
    className="parchment-box"
    style={{
      padding: '8px 14px',
      display: 'flex',
      alignItems: 'center',
      gap: 12,
      flexShrink: 0,
    }}
  >
    <div
      style={{
        width: 56,
        height: 56,
        borderRadius: '50%',
        overflow: 'hidden',
        background: 'radial-gradient(circle, #FFFDF0 0%, #F4C35B 100%)',
        border: '2.5px solid #1B0904',
        boxShadow: '0 2px 0 #1B0904',
        flexShrink: 0,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
      }}
    >
      <img
        src={assetUrl(`./assets/npcs/${npcKey}.png`)}
        alt={name}
        draggable={false}
        style={{ width: 64, height: 64, objectFit: 'cover', objectPosition: 'top center' }}
      />
    </div>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 15, fontWeight: 900, color: '#2B1002' }}>{name}</span>
        <span
          style={{
            fontSize: 12,
            fontWeight: 900,
            color: '#7C2D12',
            background: 'rgba(217, 119, 6, 0.2)',
            padding: '0 7px',
            borderRadius: 4,
            border: '1px solid #9A5510',
          }}
        >
          {role}
        </span>
      </div>
      <div style={{ fontSize: 13.5, fontWeight: 800, color: '#3F1D06', marginTop: 2, lineHeight: 1.35 }}>
        {quote}
      </div>
    </div>
    {rightSlot}
  </div>
);

const SpritePreviewImg: React.FC<{
  speciesId: string;
  isShiny?: boolean;
  size: number;
  hologram?: boolean;
  flipX?: boolean;
}> = ({ speciesId, isShiny = false, size, hologram = false, flipX = false }) => {
  const activeKey = `${speciesId}:${isShiny ? 1 : 0}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const fb = failedKey === activeKey;
  const src = assetUrl(fb ? getSpriteAssetPath(speciesId, false) : getSpriteAssetPath(speciesId, isShiny));
  const shinyF = getSpriteShinyFilter(speciesId, isShiny, fb);
  const filter = hologram
    ? 'hue-rotate(152deg) saturate(1.9) brightness(1.18) drop-shadow(0 0 12px rgba(56, 224, 255, 0.85))'
    : [shinyF, 'drop-shadow(0 4px 5px rgba(16, 5, 2, 0.55))'].filter(Boolean).join(' ');
  return (
    <img
      key={`${activeKey}:${fb ? 'fb' : 'raw'}`}
      src={src}
      alt={getSpecies(speciesId).name}
      draggable={false}
      onError={() => {
        if (isShiny && !fb) setFailedKey(activeKey);
      }}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        filter,
        transform: flipX ? 'scaleX(-1)' : undefined,
        opacity: hologram ? 0.9 : 1,
        flexShrink: 0,
      }}
    />
  );
};

// ==================== 1. TianjiRaceModal（马克 · 田忌赛马） ====================

export const TianjiRaceModal: React.FC<BattleCenterPanelProps> = ({
  save,
  onLaunchMatch,
  onToast,
  onClose,
  tianjiMatch,
  onChangeTianjiMatch,
}) => {
  const [localSeries, setLocalSeries] = useState<TianjiMatchState>(() =>
    tianjiMatch ?? generateTianjiSeries(save.party),
  );

  useEffect(() => {
    if (tianjiMatch) setLocalSeries(tianjiMatch);
  }, [tianjiMatch]);

  const series = tianjiMatch ?? localSeries;
  const setSeries = (next: TianjiMatchState) => {
    setLocalSeries(next);
    onChangeTianjiMatch?.(next);
  };

  const avgLv = getAvgPartyLevel(save.party);
  const resolvePlayerSlot = (uid: string, idx: number): SpriteInstance => {
    const found = save.party.find((p) => p.uid === uid);
    if (found) return found;
    if (uid.startsWith('trial_')) {
      const n = Number(uid.replace('trial_', '')) || idx;
      return buildTrialSprite(n, avgLv);
    }
    return save.party[idx] ?? buildTrialSprite(idx, avgLv);
  };

  const isFinished =
    series.round >= 3 || series.playerWins >= 2 || series.enemyWins >= 2;
  const playerWonSeries = series.playerWins >= 2;

  const swapSlots = (a: number, b: number) => {
    if (series.results[a] !== null || series.results[b] !== null) return;
    audio.playSfx('click');
    const nextOrder = [...series.playerOrderUids];
    const tmp = nextOrder[a];
    nextOrder[a] = nextOrder[b];
    nextOrder[b] = tmp;
    setSeries({ ...series, playerOrderUids: nextOrder });
  };

  const cyclePartySprite = (slotIdx: number) => {
    if (series.results[slotIdx] !== null || save.party.length <= 3) return;
    const usedElsewhere = new Set(
      series.playerOrderUids.filter((_, i) => i !== slotIdx),
    );
    const available = save.party.filter((p) => !usedElsewhere.has(p.uid));
    if (available.length <= 1) return;
    const curPos = available.findIndex((p) => p.uid === series.playerOrderUids[slotIdx]);
    const nextSp = available[(curPos + 1) % available.length];
    const nextOrder = [...series.playerOrderUids];
    nextOrder[slotIdx] = nextSp.uid;
    audio.playSfx('click');
    setSeries({ ...series, playerOrderUids: nextOrder });
  };

  const handleRefresh = () => {
    audio.playSfx('click');
    const fresh = generateTianjiSeries(save.party);
    setSeries(fresh);
    onToast('马克已为你重新安排了三匹对手！');
  };

  const handleLaunchRound = () => {
    if (isFinished) {
      handleRefresh();
      return;
    }
    const rIdx = series.round;
    const eSlot = series.enemyOrder[rIdx];
    const pInst = cloneSprite(resolvePlayerSlot(series.playerOrderUids[rIdx], rIdx));
    healSprite(pInst, COSTUMES_BY_ID[save.equippedCostumeId]?.bonus);

    const enemy = createSpriteInstance(eSlot.speciesId, eSlot.level, {
      isShiny: eSlot.isShiny,
      crownTarget: eSlot.tier === '上等马' ? 4 : eSlot.tier === '中等马' ? 3 : 2,
    });
    const isDecidingWin = series.playerWins === 1;

    audio.playSfx('turnBanner');
    onLaunchMatch({
      mode: 'tianji',
      title: `田忌赛马 · 第 ${rIdx + 1} 场（${eSlot.tier}）`,
      enemyTeam: [enemy],
      playerOverrideTeam: [pInst],
      enemyTrainerName: `马克 <田忌赛马>`,
      enemyNpcKey: 'mark',
      rewardPearls: isDecidingWin ? 9000 : 2800,
      rewardStamps: isDecidingWin ? 3 : 1,
      rewardItems: isDecidingWin ? [{ itemId: 'donut_mid', count: 2 }] : undefined,
      meta: {
        subMode: 'tianji',
        tianjiMatch: series,
        roundIndex: rIdx,
      },
    });
  };

  const tierColors: Record<TianjiEnemySlot['tier'], string> = {
    上等马: '#EF4444',
    中等马: '#F59E0B',
    下等马: '#22C55E',
  };

  return (
    <FlashModal
      title="田忌赛马"
      icon="challenge"
      onClose={onClose}
      width={856}
      height={502}
      headerRight={
        <>
          <div className="flash-currency-pill">
            <HandPaintedIcon name="trophy" size={15} color="#FFE85E" />
            <span>胜场 {save.stats.tianjiCleared}</span>
          </div>
          <div className="flash-currency-pill">
            <StampBadge size={15} />
            <span>{save.stamps}</span>
          </div>
        </>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, overflow: 'hidden' }}
    >
      <CoachBanner
        npcKey="mark"
        name="马克"
        role="<田忌赛马>"
        quote="「三局两胜！点击【← 互换 →】把弱精灵对上对方上等马，就能巧胜两场拿邮票！」"
        rightSlot={
          <div
            style={{
              padding: '6px 14px',
              borderRadius: 8,
              background: '#2B1006',
              border: '2px solid #1B0904',
              textAlign: 'center',
              flexShrink: 0,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 800, color: '#FFE4A3' }}>当前比分</div>
            <div style={{ fontSize: 20, fontWeight: 900, color: '#FFE85E' }} className="tabular">
              {series.playerWins} : {series.enemyWins}
            </div>
          </div>
        }
      />

      {/* 3-Round Matchup Columns with Inter-Column Swap Buttons */}
      <div
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr auto 1fr',
          gap: 6,
          alignItems: 'stretch',
          minHeight: 0,
        }}
      >
        {[0, 1, 2].map((i) => {
          const eSlot = series.enemyOrder[i];
          const eSp = getSpecies(eSlot.speciesId);
          const pInst = resolvePlayerSlot(series.playerOrderUids[i], i);
          const pSp = getSpecies(pInst.speciesId);
          const res = series.results[i];
          const isCurrent = !isFinished && series.round === i;
          const lvDiff = pInst.level - eSlot.level;
          const hint =
            lvDiff >= 3
              ? { text: '等级优势', color: '#4ADE80' }
              : lvDiff <= -4
              ? { text: '战略避锋', color: '#FDA4AF' }
              : { text: '势均力敌', color: '#FDE047' };

          return (
            <React.Fragment key={i}>
              <div
                className="flash-subcard"
                style={{
                  padding: '8px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 6,
                  border: isCurrent
                    ? '2.5px solid #FFE85E'
                    : res === 'win'
                    ? '2px solid #4ADE80'
                    : res === 'lose'
                    ? '2px solid #F87171'
                    : '2px solid #7A4316',
                  boxShadow: isCurrent ? '0 0 14px rgba(255, 232, 94, 0.35)' : undefined,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, fontWeight: 900, color: '#FFE899' }}>
                    第 {i + 1} 场
                  </span>
                  <span
                    style={{
                      padding: '1px 7px',
                      borderRadius: 4,
                      fontSize: 12,
                      fontWeight: 900,
                      background: tierColors[eSlot.tier],
                      color: '#FFFFFF',
                      border: '1.5px solid #1B0904',
                    }}
                  >
                    {eSlot.tier}
                  </span>
                </div>

                {/* Enemy Sprite Card — Level shown STRICTLY ONCE! */}
                <div
                  className="flash-inset"
                  style={{
                    padding: '6px 8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    background: 'linear-gradient(180deg, #321210 0%, #1C0806 100%)',
                  }}
                >
                  <SpritePreviewImg speciesId={eSlot.speciesId} isShiny={eSlot.isShiny} size={58} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 900, color: '#FFF6E8', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {eSp.name}
                    </div>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 3 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FCA5A5' }} className="tabular">
                        Lv.{eSlot.level}
                      </span>
                      {eSp.types.map((t) => (
                        <TypePill key={t} type={t} />
                      ))}
                    </div>
                  </div>
                </div>

                {/* Middle Status / VS Divider */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    fontSize: 12.5,
                    fontWeight: 900,
                  }}
                >
                  {res === 'win' ? (
                    <span style={{ color: '#4ADE80', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <HandPaintedIcon name="check" size={16} color="#4ADE80" /> 我方获胜
                    </span>
                  ) : res === 'lose' ? (
                    <span style={{ color: '#FCA5A5', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <HandPaintedIcon name="close" size={16} color="#FCA5A5" /> 惜败
                    </span>
                  ) : (
                    <>
                      <span
                        style={{
                          padding: '1px 8px',
                          borderRadius: 99,
                          background: '#1C0904',
                          border: '1.5px solid #E6931B',
                          color: '#FFE85E',
                        }}
                      >
                        VS
                      </span>
                      <span style={{ color: hint.color }}>{hint.text}</span>
                    </>
                  )}
                </div>

                {/* Player Sprite Card — Level shown STRICTLY ONCE! */}
                <div
                  className="flash-inset"
                  style={{
                    padding: '6px 8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    background: 'linear-gradient(180deg, #1E2E22 0%, #111C14 100%)',
                    borderColor: '#3E7A48',
                  }}
                >
                  <SpritePreviewImg
                    speciesId={getDisplaySpeciesId(pInst)}
                    isShiny={pInst.isShiny}
                    size={58}
                    flipX
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 900, color: '#FFFDF5', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {pInst.nickname || pSp.name}
                    </div>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 3 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 900, color: '#86EFAC' }} className="tabular">
                        Lv.{pInst.level}
                      </span>
                      {pSp.types.map((t) => (
                        <TypePill key={t} type={t} />
                      ))}
                    </div>
                  </div>
                </div>

                {save.party.length > 3 && res === null && (
                  <button
                    type="button"
                    className="flash-btn-secondary"
                    onClick={() => cyclePartySprite(i)}
                    style={{ width: '100%', padding: '4px 8px', fontSize: 12 }}
                  >
                    换一只出战精灵
                  </button>
                )}
              </div>

              {i < 2 && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="flash-btn-blue"
                    disabled={series.results[i] !== null || series.results[i + 1] !== null}
                    onClick={() => swapSlots(i, i + 1)}
                    title={`互换第 ${i + 1} 场与第 ${i + 2} 场的出战精灵`}
                    style={{
                      padding: '8px 6px',
                      fontSize: 12,
                      flexDirection: 'column',
                      gap: 2,
                      minWidth: 52,
                    }}
                  >
                    <HandPaintedIcon name="refresh" size={16} />
                    <span>互换</span>
                  </button>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Bottom Action Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <button
          type="button"
          className="flash-btn-secondary"
          onClick={handleRefresh}
          style={{ padding: '9px 16px', fontSize: 13.5 }}
        >
          <HandPaintedIcon name="refresh" size={16} />
          <span>刷新对手</span>
        </button>

        <div style={{ fontSize: 13, fontWeight: 800, color: '#FFE4A3' }}>
          {isFinished
            ? playerWonSeries
              ? '本轮三局两胜大获全胜！可以开启新一轮继续赢邮票！'
              : '差一点点！调整顺序再挑战一次吧！'
            : '获胜奖励：单场 2,800 珍珠 +1 邮票 · 胜出额外 9,000 珍珠 +3 邮票'}
        </div>

        <button
          type="button"
          className={isFinished ? 'flash-btn-green' : 'flash-btn-primary'}
          onClick={handleLaunchRound}
          style={{ padding: '10px 24px', fontSize: 15 }}
        >
          <HandPaintedIcon name="sword" size={18} />
          <span>{isFinished ? '再开新一轮！' : `出战第 ${series.round + 1} 场！`}</span>
        </button>
      </div>
    </FlashModal>
  );
};

// ==================== 2. BrawlBattleModal（西恩 · 精灵大乱斗） ====================

type BrawlDiff = 'easy' | 'normal' | 'hard';

const BRAWL_DIFFS: ReadonlyArray<{
  id: BrawlDiff;
  label: string;
  offset: number;
  pearls: number;
  stamps: number;
  ev: number;
  color: string;
}> = [
  { id: 'easy', label: '轻松', offset: -3, pearls: 2400, stamps: 0, ev: 6, color: '#4ADE80' },
  { id: 'normal', label: '标准', offset: 0, pearls: 4200, stamps: 1, ev: 12, color: '#FACC15' },
  { id: 'hard', label: '热血', offset: 4, pearls: 7200, stamps: 2, ev: 18, color: '#F97316' },
];

function drawSeanTeamIds(): [string, string, string] {
  const shuffled = [...SEAN_POOL].sort(() => Math.random() - 0.5);
  return [shuffled[0], shuffled[1], shuffled[2]];
}

export const BrawlBattleModal: React.FC<BattleCenterPanelProps> = ({
  save,
  onLaunchMatch,
  onClose,
}) => {
  const [difficulty, setDifficulty] = useState<BrawlDiff>('normal');
  const [evStat, setEvStat] = useState<StatKey>('atk');
  const [enemyIds, setEnemyIds] = useState<[string, string, string]>(() => drawSeanTeamIds());

  const diffDef = BRAWL_DIFFS.find((d) => d.id === difficulty) ?? BRAWL_DIFFS[1];
  const avgLv = getAvgPartyLevel(save.party);
  const enemyLv = clampLv(avgLv + diffDef.offset);
  const playerPreview = save.party.slice(0, 3);

  const handleLaunch = () => {
    const enemyTeam = enemyIds.map((id) =>
      createSpriteInstance(id, enemyLv, {
        crownTarget: difficulty === 'hard' ? 4 : 3,
        isShiny: difficulty === 'hard' && Math.random() < 0.25,
      }),
    );
    audio.playSfx('turnBanner');
    onLaunchMatch({
      mode: 'brawl',
      title: `精灵大乱斗 · ${diffDef.label}模式（3v3）`,
      enemyTeam,
      enemyTrainerName: '西恩 <精灵大乱斗>',
      enemyNpcKey: 'sean',
      rewardPearls: diffDef.pearls,
      rewardStamps: diffDef.stamps,
      rewardExpMult: difficulty === 'hard' ? 1.45 : difficulty === 'normal' ? 1.2 : 1.0,
      meta: {
        subMode: 'brawl',
        difficulty,
        evStat,
        evReward: diffDef.ev,
      },
    });
  };

  return (
    <FlashModal
      title="精灵大乱斗"
      icon="challenge"
      onClose={onClose}
      width={828}
      height={504}
      headerRight={
        <div className="flash-currency-pill" style={{ color: '#86EFAC' }}>
          <HandPaintedIcon name="sparkle" size={15} />
          <span>0 行动力消耗</span>
        </div>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 9, padding: '10px 12px', overflow: 'hidden' }}
    >
      <CoachBanner
        npcKey="sean"
        name="西恩"
        role="<精灵大乱斗>"
        quote="「不耗行动力、想打就打！随机 3v3 畅快乱斗，赢了还能直接给首宠涨努力值！」"
        rightSlot={
          <button
            type="button"
            className="flash-btn-secondary"
            onClick={() => {
              audio.playSfx('click');
              setEnemyIds(drawSeanTeamIds());
            }}
            style={{ padding: '7px 12px', fontSize: 12.5, flexShrink: 0 }}
          >
            <HandPaintedIcon name="refresh" size={15} />
            <span>换一批对手</span>
          </button>
        }
      />

      {/* Lively 3v3 Random Matchup Preview */}
      <div
        className="flash-subcard"
        style={{
          flex: 1,
          minHeight: 0,
          padding: '9px 12px',
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          gap: 12,
          background:
            'linear-gradient(90deg, rgba(30,130,90,0.22) 0%, #240D07 50%, rgba(190,48,32,0.24) 100%)',
        }}
      >
        {/* Your Top 3 */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 900, color: '#86EFAC', marginBottom: 8, textAlign: 'center' }}>
            我方首发阵容
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {[0, 1, 2].map((i) => {
              const sp = playerPreview[i];
              if (!sp) {
                return (
                  <div
                    key={i}
                    className="flash-inset"
                    style={{ height: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: '#B59B78' }}
                  >
                    空位
                  </div>
                );
              }
              return (
                <div
                  key={sp.uid}
                  className="flash-inset"
                  style={{ padding: '8px 6px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, borderColor: '#4ADE80' }}
                >
                  <SpritePreviewImg speciesId={getDisplaySpeciesId(sp)} isShiny={sp.isShiny} size={64} flipX />
                  <div style={{ fontSize: 12.5, fontWeight: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                    {sp.nickname || getSpecies(sp.speciesId).name}
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 800, color: '#86EFAC' }} className="tabular">
                    Lv.{sp.level}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Center VS Badge */}
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: '50%',
            background: 'linear-gradient(180deg, #FFE26A 0%, #EE4812 100%)',
            border: '3px solid #1B0904',
            boxShadow: '0 4px 0 #1B0904',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 20,
            fontWeight: 900,
            color: '#FFFDF5',
          }}
          className="stroke-text"
        >
          VS
        </div>

        {/* Enemy 3 */}
        <div>
          <div style={{ fontSize: 13, fontWeight: 900, color: '#FCA5A5', marginBottom: 8, textAlign: 'center' }}>
            西恩随机 3 宠
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {enemyIds.map((id, i) => {
              const def = getSpecies(id);
              return (
                <div
                  key={`${id}_${i}`}
                  className="flash-inset"
                  style={{ padding: '8px 6px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, borderColor: '#F87171' }}
                >
                  <SpritePreviewImg speciesId={id} size={64} />
                  <div style={{ fontSize: 12.5, fontWeight: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                    {def.name}
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 800, color: '#FCA5A5' }} className="tabular">
                    Lv.{enemyLv}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Difficulty Picker + Reward EV Stat */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 10 }}>
        <div className="flash-subcard" style={{ padding: '9px 12px' }}>
          <div style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE499', marginBottom: 6 }}>
            选择难度档位
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 7 }}>
            {BRAWL_DIFFS.map((d) => {
              const active = d.id === difficulty;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    audio.playSfx('click');
                    setDifficulty(d.id);
                  }}
                  style={{
                    padding: '7px 8px',
                    borderRadius: 7,
                    background: active
                      ? 'linear-gradient(180deg, #FFF099 0%, #F2A418 100%)'
                      : '#220B06',
                    border: active ? '2.5px solid #1B0904' : `2px solid ${d.color}`,
                    color: active ? '#2B1002' : '#FFF7E8',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: 14.5, fontWeight: 900 }}>{d.label}</div>
                  <div style={{ fontSize: 12, fontWeight: 800, marginTop: 1 }} className="tabular">
                    {d.pearls.toLocaleString()}珠 · +{d.ev}努力
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flash-subcard" style={{ padding: '9px 12px' }}>
          <div style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE499', marginBottom: 6 }}>
            胜利首宠努力值奖励（+{diffDef.ev}）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
            {EV_STATS.map((st) => {
              const active = st.key === evStat;
              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => {
                    audio.playSfx('click');
                    setEvStat(st.key);
                  }}
                  className={active ? 'sn-tab active' : 'sn-tab'}
                  style={{ padding: '4px 6px', fontSize: 12.5 }}
                >
                  {st.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, flexShrink: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 800, color: '#FFE4A3' }}>
          胜场奖：{diffDef.pearls.toLocaleString()} 珍珠
          {diffDef.stamps > 0 ? ` + ${diffDef.stamps} 邮票` : ''} + 首宠 {EV_STATS.find((s) => s.key === evStat)?.label} +{diffDef.ev}
        </span>
        <button
          type="button"
          className="flash-btn-primary"
          onClick={handleLaunch}
          style={{ padding: '9px 26px', fontSize: 15.5 }}
        >
          <HandPaintedIcon name="sword" size={18} />
          <span>开始大乱斗！</span>
        </button>
      </div>
    </FlashModal>
  );
};

// ==================== 3. IllusionBattleModal（珍妮 · 幻象大作战） ====================

export const IllusionBattleModal: React.FC<BattleCenterPanelProps> = ({
  save,
  onUpdateSave,
  onLaunchMatch,
  onToast,
  onClose,
  quota,
}) => {
  const [launching, setLaunching] = useState(false);
  // The previous modal must not start a fight after a new encounter or login.
  const activePanel = useRef(false);
  useEffect(() => {
    activePanel.current = true;
    return () => { activePanel.current = false; };
  }, []);
  const [retrying, setRetrying] = useState(false);

  const lead = save.party[0];
  if (!lead) return null;

  const isQuotaBlocking = Boolean(
    quota &&
      (quota.status === 'loading' || quota.status === 'offline' || quota.status === 'idle'),
  );
  const quotaAct = quota?.status === 'ready' ? (quota.state?.activities.illusion ?? null) : null;
  const isQuotaUnready = isQuotaBlocking || Boolean(quota && quota.status !== 'guest' && !quotaAct);
  const isLoadingQuota = quota?.status === 'loading' || quota?.status === 'idle';
  const isUnlimited = Boolean(
    quotaAct && (quotaAct.mode === 'unlimited' || quotaAct.remaining === null),
  );
  const limit = quotaAct ? (quotaAct.limit ?? 3) : 3;
  const left = quotaAct
    ? isUnlimited
      ? Number.POSITIVE_INFINITY
      : Math.max(0, quotaAct.remaining ?? 0)
    : Math.max(0, save.daily.illusionLeft);
  const isExhausted = !isQuotaUnready && !isUnlimited && left <= 0;
  const voucherBalance = quota?.state?.voucherBalance ?? 0;
  const showQuotaStrip = Boolean(quota && quota.status !== 'guest');
  const showVoucherBar = Boolean(quotaAct && isExhausted && quotaAct.allowVoucher);
  const arenaCircleSize = showVoucherBar ? 108 : showQuotaStrip ? 126 : 148;
  const arenaSpriteSize = showVoucherBar ? 96 : showQuotaStrip ? 114 : 134;

  const def = getSpecies(lead.speciesId);
  const leadName = lead.nickname || def.name;
  const dispId = getDisplaySpeciesId(lead);

  const blockingMessage = isLoadingQuota
    ? '正在读取趣丸岛今日次数，请稍候…'
    : '当前网络有点波动，点右边按钮再试一次吧～';
  const blockingBtnLabel = isLoadingQuota ? '读取次数中…' : '请先点重试';

  const handleRetryQuota = async () => {
    if (!quota?.refresh || retrying) return;
    audio.playSfx('click');
    setRetrying(true);
    try {
      await quota.refresh();
    } finally {
      setRetrying(false);
    }
  };

  const handleUseBatch = async (key: QuotaActivityKey, count: QuotaBatchCount) => {
    if (!quota) return;
    const res = await quota.useVoucherBatch(key, count);
    if (!activePanel.current) return;
    if (res) {
      if (res.activity.remaining !== null) {
        const nextRem = Math.max(0, res.activity.remaining);
        onUpdateSave((prev) => ({
          ...prev,
          daily: { ...prev.daily, illusionLeft: nextRem },
        }));
      }
      audio.playSfx('pickupSweep');
      onToast(
        `已消耗 ${res.vouchersSpent} 张重置券，成功补充 +${res.grantedPlays} 次！（剩余重置券 ${res.voucherBalance} 张）`,
      );
    }
  };

  const handleLaunch = async () => {
    if (launching) return;
    if (isQuotaUnready) {
      audio.playSfx('errorBuzz');
      onToast(blockingMessage);
      return;
    }
    if (isExhausted) {
      audio.playSfx('errorBuzz');
      onToast(`今日 ${limit} 次幻象大作战已全部完成，可用重置券加次或明日 00:00 再来挑战镜像吧！`);
      return;
    }

    const clone = createSpriteInstance(lead.speciesId, clampLv(lead.level), {
      isShiny: lead.isShiny,
      crownTarget: lead.crownGrade,
      customSkills: [...lead.skillIds],
      nickname: `幻象·${leadName}`,
    });

    const matchPayload: BattleCenterLaunchPayload = {
      mode: 'illusion',
      title: `幻象大作战 · 镜像 ${leadName}`,
      enemyTeam: [clone],
      enemyTrainerName: '珍妮 <幻象大作战>',
      enemyNpcKey: 'jenny',
      rewardPearls: 5500,
      rewardStamps: 2,
      rewardExpMult: 2.5,
      hologramEnemy: true,
      meta: { subMode: 'illusion' },
    };

    // Validate party health BEFORE consuming server quota so a knocked-out team never wastes a play,
    // while still delegating to onLaunchMatch so App opens the heal machine cleanly.
    const hasAlive = save.party.some((p) => p.hp > 0);
    if (!hasAlive) {
      onLaunchMatch(matchPayload);
      return;
    }

    let nextServerRemaining: number | null = null;
    if (quotaAct) {
      setLaunching(true);
      try {
        const qRes = await quota!.consume('illusion', 1);
        if (!activePanel.current) return;
        if (!qRes) {
          onToast('今日幻象大作战次数不足，可使用重置券补充次数哦！');
          return;
        }
        nextServerRemaining = qRes.activity.remaining;
      } finally {
        setLaunching(false);
      }
    }

    const launched = onLaunchMatch(matchPayload);

    if (quotaAct) {
      if (nextServerRemaining !== null) {
        const syncedLeft = Math.max(0, nextServerRemaining);
        onUpdateSave((prev) => ({
          ...prev,
          daily: { ...prev.daily, illusionLeft: syncedLeft },
        }));
      }
      if (launched !== false) {
        audio.playSfx('turnBanner');
      }
      return;
    }

    if (launched === false) return;

    onUpdateSave((prev) => ({
      ...prev,
      daily: {
        ...prev.daily,
        illusionLeft: Math.max(0, prev.daily.illusionLeft - 1),
      },
    }));
    audio.playSfx('turnBanner');
  };

  return (
    <FlashModal
      title="幻象大作战"
      icon="challenge"
      variant="blue_steel"
      onClose={onClose}
      width={792}
      height={showQuotaStrip ? 536 : 504}
      headerRight={
        <div className="flash-currency-pill" style={{ color: '#67E8F9' }}>
          {isQuotaUnready && isLoadingQuota ? (
            <InlineSpinner size={13} tone="gold" />
          ) : (
            <HandPaintedIcon name="sparkle" size={15} />
          )}
          <span>
            {isQuotaUnready
              ? isLoadingQuota
                ? '读取次数中…'
                : '网络波动'
              : isUnlimited
                ? '今日不限次数'
                : `今日 ${left}/${limit}`}
          </span>
        </div>
      }
      bodyStyle={{
        display: 'flex',
        flexDirection: 'column',
        gap: showQuotaStrip ? 7 : 10,
        padding: showQuotaStrip ? '9px 14px' : '11px 14px',
        overflow: 'hidden',
      }}
    >
      <CoachBanner
        npcKey="jenny"
        name="珍妮"
        role="<幻象大作战>"
        quote="「幻象投影仪会复制你的首发精灵！击败镜中的自己，可获得 2.5 倍丰厚经验哦！」"
      />

      {showQuotaStrip && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
          {isQuotaUnready ? (
            <div
              role="status"
              data-quota-blocking={quota?.status}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '5px 10px',
                borderRadius: 9,
                background: isLoadingQuota
                  ? 'linear-gradient(180deg, #FFF7DC 0%, #F4DF9F 100%)'
                  : 'linear-gradient(180deg, #FFE8D4 0%, #F8C49E 100%)',
                border: '2px solid #1E0B03',
                boxShadow: 'inset 0 1.5px 0 rgba(255,255,244,0.85), 0 2px 0 #1E0B03',
                color: '#2B1203',
                fontSize: 12.5,
                fontWeight: 900,
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                {isLoadingQuota ? (
                  <InlineSpinner size={13} tone="ink" />
                ) : (
                  <HandPaintedIcon name="warningSign" size={16} />
                )}
                <span>{blockingMessage}</span>
              </span>
              {!isLoadingQuota && typeof quota?.refresh === 'function' && (
                <button
                  type="button"
                  className="flash-btn-secondary"
                  disabled={retrying}
                  onClick={() => void handleRetryQuota()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 10px',
                    fontSize: 12,
                    minHeight: 24,
                    flexShrink: 0,
                  }}
                >
                  {retrying && <InlineSpinner size={13} tone="light" />}
                  <span>{retrying ? '重试中…' : '重试'}</span>
                </button>
              )}
            </div>
          ) : (
            <QuotaStatusBar
              activity={quotaAct}
              activityKey="illusion"
              resetInMs={quota?.displayResetInMs}
              style={{ padding: '4px 10px', gap: 4 }}
            />
          )}
          {showVoucherBar && quotaAct && (
            <BatchVoucherBar
              activity={quotaAct}
              voucherBalance={voucherBalance}
              onUseBatch={handleUseBatch}
              onQuotaHit={quota?.onQuotaHit}
              onMessage={onToast}
              busy={quota?.busyActivity === 'illusion'}
              style={{ padding: '4px 10px', gap: '4px 8px' }}
            />
          )}
        </div>
      )}

      {/* Glowing Cyan Hologram Arena Preview */}
      <div
        className="flash-subcard"
        style={{
          flex: 1,
          minHeight: 0,
          padding: showVoucherBar ? '4px 14px' : '5px 16px',
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          gap: 14,
          background:
            'radial-gradient(ellipse at 76% 50%, rgba(17, 221, 239, 0.28) 0%, #102030 48%, #220D08 100%)',
          borderColor: '#38BDF8',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        {/* Real Lead Sprite */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
          <span className="flash-gold-ribbon">我方首发</span>
          <div
            style={{
              width: arenaCircleSize,
              height: arenaCircleSize,
              borderRadius: '50%',
              background: 'radial-gradient(circle, rgba(255,216,102,0.22), transparent 72%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <SpritePreviewImg speciesId={dispId} isShiny={lead.isShiny} size={arenaSpriteSize} flipX />
          </div>
          <div style={{ fontSize: 15, fontWeight: 900, color: '#FFFDF0', lineHeight: 1.2 }}>{leadName}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12.5, fontWeight: 900, color: '#FFE499' }} className="tabular">
              Lv.{lead.level}
            </span>
            <QualityCrowns grade={lead.crownGrade} size={13} />
          </div>
        </div>

        {/* Center Mirror Crystal */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <div
            style={{
              width: showVoucherBar ? 54 : 62,
              height: showVoucherBar ? 54 : 62,
              borderRadius: '50%',
              background: 'radial-gradient(circle at 35% 30%, #E0FCFF, #0EA5E9 55%, #083344)',
              border: '3px solid #1B0904',
              boxShadow: '0 0 22px rgba(56, 224, 255, 0.85)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: showVoucherBar ? 19 : 21,
              fontWeight: 900,
              color: '#FFFFFF',
            }}
            className="stroke-text"
          >
            VS
          </div>
          <span
            style={{
              padding: '3px 12px',
              borderRadius: 99,
              background: '#082F49',
              border: '2px solid #38BDF8',
              fontSize: 12.5,
              fontWeight: 900,
              color: '#7DD3FC',
              whiteSpace: 'nowrap',
            }}
          >
            镜像克隆战 · 丰厚经验！
          </span>
        </div>

        {/* Glowing Cyan Hologram Sprite */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
          <span className="flash-blue-ribbon">全息镜像</span>
          <div
            style={{
              position: 'relative',
              width: arenaCircleSize,
              height: arenaCircleSize,
              borderRadius: '50%',
              background:
                'repeating-linear-gradient(to bottom, rgba(103,232,249,0.22) 0px, rgba(103,232,249,0.22) 2px, transparent 2px, transparent 6px), radial-gradient(circle, rgba(34,211,238,0.34), transparent 72%)',
              border: '2px solid rgba(103, 232, 249, 0.78)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 0 24px rgba(34, 211, 238, 0.42)',
            }}
          >
            <SpritePreviewImg speciesId={dispId} isShiny={lead.isShiny} size={arenaSpriteSize} hologram />
          </div>
          <div style={{ fontSize: 15, fontWeight: 900, color: '#A5F3FC', lineHeight: 1.2 }}>幻象 · {leadName}</div>
          <div style={{ fontSize: 12.5, fontWeight: 900, color: '#67E8F9' }} className="tabular">
            Lv.{lead.level} · 2.5× 经验
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexShrink: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: '#BAE6FD' }}>
          获胜奖励：<strong>2.5× 超高经验</strong> + 5,500 珍珠 + 2 邮票（可在精灵背包更换首发宠）
        </div>
        <button
          type="button"
          className="flash-btn-blue"
          disabled={launching || isQuotaUnready || isExhausted}
          onClick={() => void handleLaunch()}
          style={{ padding: '8px 24px', fontSize: 15, flexShrink: 0 }}
        >
          {launching || (isQuotaUnready && isLoadingQuota) ? (
            <InlineSpinner size={13} tone="light" />
          ) : (
            <HandPaintedIcon name="sparkle" size={17} />
          )}
          <span>
            {launching
              ? '启动投影中…'
              : isQuotaUnready
                ? blockingBtnLabel
                : isExhausted
                  ? '今日次数已用完'
                  : '挑战幻象！'}
          </span>
        </button>
      </div>
    </FlashModal>
  );
};

// ==================== 4. DreamTowerModal（阿伦 · 梦幻之塔） ====================

export const DreamTowerModal: React.FC<BattleCenterPanelProps> = ({
  save,
  onUpdateSave,
  onLaunchMatch,
  onToast,
  onClose,
}) => {
  const towerFloor = Math.max(1, Math.min(7, Number(save.flags.towerFloor ?? 1)));
  const floorDef = TOWER_FLOORS[towerFloor - 1] ?? TOWER_FLOORS[0];

  const [highlightIdx, setHighlightIdx] = useState<number>(0);
  const [spinning, setSpinning] = useState(false);
  const [leverPulled, setLeverPulled] = useState(false);
  const [landedSlot, setLandedSlot] = useState<TowerWheelSlot | null>(null);
  const [resultNote, setResultNote] = useState<string>('');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const costumeBonus = COSTUMES_BY_ID[save.equippedCostumeId]?.bonus;
  const avgLv = getAvgPartyLevel(save.party);

  const applyInstantSlot = (slot: TowerWheelSlot) => {
    if (slot.kind === 'exp') {
      const gain = 1800 + towerFloor * 900;
      onUpdateSave((prev) => {
        const nextParty = prev.party.map((m) => {
          const copy = cloneSprite(m);
          addExp(copy, gain, costumeBonus);
          return copy;
        });
        return { ...prev, party: nextParty };
      });
      const msg = `双倍经验祝福！全队每只精灵直接获得 +${gain.toLocaleString()} 经验！`;
      setResultNote(msg);
      onToast(msg);
    } else if (slot.kind === 'chest') {
      const prizes = [
        { id: 'ball_ultra', label: '超级精灵球 ×2', count: 2 },
        { id: 'donut_mid', label: '中甜甜圈 ×2', count: 2 },
        { id: 'iv_stone', label: '个体修炼石 ×1', count: 1 },
      ];
      const pick = pickRandom(prizes);
      onUpdateSave((prev) => ({
        ...prev,
        items: { ...prev.items, [pick.id]: (prev.items[pick.id] ?? 0) + pick.count },
      }));
      const msg = `打开神秘宝箱！获得了【${pick.label}】！`;
      setResultNote(msg);
      onToast(msg);
    } else if (slot.kind === 'heal') {
      onUpdateSave((prev) => {
        const nextParty = prev.party.map((m) => cloneSprite(m));
        healParty(nextParty, costumeBonus);
        return { ...prev, party: nextParty };
      });
      audio.playSfx('heal');
      const msg = '翠绿治愈光柱降临！全队体力与 PP 已完全恢复！';
      setResultNote(msg);
      onToast(msg);
    } else if (slot.kind === 'pearls') {
      const bonus = 2500 + towerFloor * 1200;
      onUpdateSave((prev) => ({ ...prev, pearls: prev.pearls + bonus }));
      audio.playSfx('coin');
      const msg = `珍珠大奖！闪亮珍珠 +${bonus.toLocaleString()} 已入账！`;
      setResultNote(msg);
      onToast(msg);
    } else if (slot.kind === 'stamps') {
      onUpdateSave((prev) => ({ ...prev, stamps: prev.stamps + 2 }));
      audio.playSfx('coin');
      const msg = '邮票惊喜！获得了 2 张闪亮邮票！';
      setResultNote(msg);
      onToast(msg);
    } else if (slot.kind === 'skip') {
      const clears = towerFloor >= 7;
      const nextFloor = clears ? 1 : towerFloor + 1;
      onUpdateSave((prev) => ({
        ...prev,
        pearls: prev.pearls + (clears ? floorDef.rewardPearls : 2000),
        stamps: prev.stamps + (clears ? floorDef.rewardStamps : 1),
        flags: { ...prev.flags, towerFloor: nextFloor },
        stats: {
          ...prev.stats,
          towerBestFloor: Math.max(prev.stats.towerBestFloor, towerFloor),
        },
      }));
      audio.playSfx('badge');
      const msg = clears
        ? `幸运传送门直达塔顶！登顶 7 层大奖 ${floorDef.rewardPearls.toLocaleString()} 珍珠 +${floorDef.rewardStamps} 邮票已入账！`
        : `开启直接登楼传送门！免战晋级第 ${nextFloor} 层！`;
      setResultNote(msg);
      onToast(msg);
    } else {
      const msg =
        slot.kind === 'elite'
          ? `转出【精英守卫】！击败它即可晋级并赢取双倍邮票！`
          : `转出【强敌挑战】！击败第 ${towerFloor} 层守卫即可登楼！`;
      setResultNote(msg);
    }
  };

  const handlePullLever = () => {
    if (spinning) return;
    setLeverPulled(true);
    window.setTimeout(() => setLeverPulled(false), 320);

    setSpinning(true);
    setLandedSlot(null);
    setResultNote('命运轮盘飞速转动中……');
    audio.playSfx('click');

    const targetIdx = Math.floor(Math.random() * 8);
    const totalSteps = 20 + ((targetIdx - highlightIdx + 8) % 8);
    let step = 0;
    let cur = highlightIdx;

    const tick = () => {
      cur = (cur + 1) % 8;
      step += 1;
      setHighlightIdx(cur);
      audio.playSfx('rouletteTick');

      if (step < totalSteps) {
        const progress = step / totalSteps;
        const delay = Math.round(52 + progress * progress * 240);
        timerRef.current = window.setTimeout(tick, delay);
      } else {
        timerRef.current = null;
        setSpinning(false);
        const slot = TOWER_SLOTS[cur];
        setLandedSlot(slot);
        audio.playSfx('rouletteWin');
        applyInstantSlot(slot);
      }
    };

    timerRef.current = window.setTimeout(tick, 60);
  };

  const handleLaunchGuardBattle = () => {
    const isElite = landedSlot?.kind === 'elite';
    const gA = floorDef.guards[isElite ? 3 : Math.floor(Math.random() * 3)];
    const gB = floorDef.guards[(Math.floor(Math.random() * 3) + 1) % 4];
    const lv = clampLv(avgLv + floorDef.levelOffset + (isElite ? 2 : 0));
    const enemyTeam =
      towerFloor >= 5 || isElite
        ? [
            createSpriteInstance(gA, lv, { crownTarget: isElite ? 4 : 3, isShiny: isElite && towerFloor >= 6 }),
            createSpriteInstance(gB, clampLv(lv - 1), { crownTarget: 3 }),
          ]
        : [createSpriteInstance(gA, lv, { crownTarget: 3 })];

    const clearsTower = towerFloor >= 7;
    const nextFloor = clearsTower ? 1 : towerFloor + 1;

    audio.playSfx('turnBanner');
    onLaunchMatch({
      mode: 'tower',
      title: `梦幻之塔 第 ${towerFloor} 层 · ${isElite ? '精英守卫' : '塔层守卫'}`,
      enemyTeam,
      enemyTrainerName: `阿伦 · ${floorDef.title}`,
      enemyNpcKey: 'allen',
      rewardPearls: floorDef.rewardPearls + (isElite ? 3000 : 0),
      rewardStamps: floorDef.rewardStamps * (isElite ? 2 : 1),
      rewardExpMult: isElite ? 1.5 : 1.25,
      meta: {
        subMode: 'tower',
        towerFloor,
        nextFloor,
        clearsTower,
      },
    });
  };

  const handleResetTower = () => {
    if (spinning) return;
    onUpdateSave((prev) => ({ ...prev, flags: { ...prev.flags, towerFloor: 1 } }));
    setLandedSlot(null);
    setResultNote('已回到第 1 层微光大厅，随时拉杆出发！');
    audio.playSfx('click');
  };

  const pendingBattle = landedSlot?.kind === 'guard' || landedSlot?.kind === 'elite';

  const renderSlotIcon = (kind: TowerEventKind) => {
    switch (kind) {
      case 'exp':
        return <HandPaintedIcon name="sparkle" size={18} color="#38BDF8" />;
      case 'elite':
        return <HandPaintedIcon name="star" size={18} color="#FB923C" />;
      case 'chest':
        return <HandPaintedIcon name="trophy" size={18} color="#E879F9" />;
      case 'heal':
        return <HandPaintedIcon name="heart" size={18} color="#4ADE80" />;
      case 'pearls':
        return <PearlDot size={18} />;
      case 'stamps':
        return <StampBadge size={18} />;
      case 'guard':
        return <HandPaintedIcon name="sword" size={18} color="#F87171" />;
      case 'skip':
        return <HandPaintedIcon name="sparkle" size={18} color="#C4B5FD" />;
    }
  };

  return (
    <FlashModal
      title="梦幻之塔"
      icon="challenge"
      variant="blue_steel"
      onClose={onClose}
      width={864}
      height={506}
      headerRight={
        <>
          <span className="w56-tower-exp-ring tabular" title="梦幻之塔通关可获得高额经验加成">
            <HandPaintedIcon name="sparkle" size={13} color="#FFFDF5" />
            <span>EXP UP ×{pendingBattle && landedSlot?.kind === 'elite' ? '1.5' : '1.25'}</span>
          </span>
          <div className="flash-currency-pill">
            <span>第 {towerFloor} / 7 层</span>
          </div>
          <div className="flash-currency-pill" style={{ color: '#C4B5FD' }}>
            <span>最高 {save.stats.towerBestFloor} 层</span>
          </div>
        </>
      }
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, overflow: 'hidden' }}
    >
      <CoachBanner
        npcKey="allen"
        name="阿伦"
        role="<梦幻之塔>"
        quote="「梦幻之塔讲究胆量与运气！拉下红色拉杆，看看命运会为你转出什么吧！」"
        rightSlot={
          towerFloor > 1 ? (
            <button
              type="button"
              className="flash-btn-secondary"
              disabled={spinning}
              onClick={handleResetTower}
              style={{ padding: '6px 10px', fontSize: 12, flexShrink: 0 }}
            >
              <HandPaintedIcon name="refresh" size={14} />
              <span>回 1 层</span>
            </button>
          ) : undefined
        }
      />

      <div style={{ flex: 1, display: 'flex', gap: 12, minHeight: 0 }}>
        {/* Left: Glowing Vertical 7-Floor Tower Spire Ladder */}
        <div className="w56-tower-ladder">
          <div className="w56-tower-ladder-head">
            <span>7 层梦幻塔阶</span>
            <span className="tabular" style={{ fontSize: 11.5, color: '#7DD3FC' }}>
              {towerFloor}F / 7F
            </span>
          </div>
          <div className="w56-tower-spire-rail">
            <div className="w56-tower-spire-line" aria-hidden="true" />
            {[...TOWER_FLOORS].reverse().map((fl) => {
              const isCur = fl.floor === towerFloor;
              const passed = fl.floor < towerFloor;
              const isTop = fl.floor === 7;
              const floorClass = [
                'w56-tower-floor',
                isCur ? 'w56-tower-floor--cur' : passed ? 'w56-tower-floor--done' : '',
                isTop ? 'w56-tower-floor--top' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <div key={fl.floor} className={floorClass}>
                  <span
                    style={{
                      width: 24,
                      height: 22,
                      borderRadius: 5,
                      background: isCur ? '#2B1002' : passed ? '#15803D' : isTop ? '#9A3412' : '#263B6E',
                      color: isCur ? '#FFE85E' : '#FFFFFF',
                      fontSize: 12,
                      fontWeight: 900,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                    className="tabular"
                  >
                    {fl.floor}F
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 900,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {fl.title}
                    </div>
                  </div>
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 900,
                      color: isCur ? '#5A2604' : passed ? '#86EFAC' : isTop ? '#FDE68A' : '#A5C4EB',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {isCur ? '当前' : passed ? '已过' : `+${fl.rewardStamps}票`}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: 8-Slot Lighted Roulette Ring + Tactile Clickable Red Lever */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 9, minWidth: 0 }}>
          <div className="w56-tower-board">
            {TOWER_SLOTS.map((slot) => {
              const lit = highlightIdx === slot.idx;
              const selected = !spinning && landedSlot?.idx === slot.idx;
              return (
                <div
                  key={slot.idx}
                  style={{
                    gridRow: slot.row,
                    gridColumn: slot.col,
                    padding: '8px 10px',
                    borderRadius: 9,
                    background: selected
                      ? 'linear-gradient(180deg, #FFF6BF 0%, #F7B52B 100%)'
                      : lit
                      ? 'linear-gradient(180deg, #6B2A8E 0%, #3E1559 100%)'
                      : 'linear-gradient(180deg, #32152E 0%, #1C0A18 100%)',
                    border: selected
                      ? '3px solid #1B0904'
                      : lit
                      ? '3px solid #FFE85E'
                      : `2px solid ${slot.accent}`,
                    boxShadow: selected
                      ? '0 0 18px #FFE85E, 0 3px 0 #1B0904'
                      : lit
                      ? '0 0 14px rgba(255, 232, 94, 0.85)'
                      : 'inset 0 1px 0 rgba(255,255,255,0.14)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 3,
                    textAlign: 'center',
                    color: selected ? '#2B1002' : '#FFF8ED',
                    transition: 'transform 70ms ease, box-shadow 70ms ease',
                    transform: lit || selected ? 'scale(1.03)' : 'scale(1)',
                  }}
                >
                  {renderSlotIcon(slot.kind)}
                  <div style={{ fontSize: 14, fontWeight: 900 }}>{slot.label}</div>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      color: selected ? '#5C2906' : '#E2C9F0',
                    }}
                  >
                    {slot.sub}
                  </div>
                </div>
              );
            })}

            {/* Center Tactile Clickable Red Lever! */}
            <button
              type="button"
              disabled={spinning}
              onClick={handlePullLever}
              style={{
                gridRow: 2,
                gridColumn: 2,
                borderRadius: 11,
                background:
                  'linear-gradient(180deg, #4B2214 0%, #2B0F08 100%)',
                border: '3px solid #FFD24C',
                boxShadow: 'inset 0 2px 0 rgba(255,244,196,0.35), 0 4px 0 #1B0904',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: spinning ? 'not-allowed' : 'pointer',
              }}
            >
              <svg width="46" height="66" viewBox="0 0 46 66" aria-hidden="true">
                {/* Brass mount slot */}
                <rect x="13" y="18" width="20" height="42" rx="7" fill="#1C0904" stroke="#E6931B" strokeWidth="2.5" />
                <rect x="20" y="25" width="6" height="28" rx="3" fill="#0A0402" />
                {/* Shaft & glossy red knob */}
                <g
                  style={{
                    transform: leverPulled ? 'translateY(18px)' : 'translateY(0px)',
                    transition: 'transform 160ms ease',
                  }}
                >
                  <rect x="20.5" y="16" width="5" height="24" rx="2" fill="#E5E7EB" stroke="#1B0904" strokeWidth="1.5" />
                  <circle cx="23" cy="15" r="12" fill="#E52521" stroke="#1B0904" strokeWidth="3" />
                  <ellipse cx="18.5" cy="10.5" rx="4" ry="2.4" transform="rotate(-25 18.5 10.5)" fill="#FFC2BE" />
                </g>
              </svg>
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontSize: 15, fontWeight: 900, color: '#FFE85E' }} className="stroke-text">
                  {spinning ? '旋转中' : '拉下拉杆'}
                </div>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#FFE4B8' }}>
                  点我转命运！
                </div>
              </div>
            </button>
          </div>

          {/* Bottom Outcome / Battle Launch Strip */}
          <div
            className="parchment-box"
            style={{
              padding: '8px 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              minHeight: 50,
            }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 900, color: '#3B1402' }}>
              {resultNote || `当前第 ${towerFloor} 层「${floorDef.title}」 · 点击中央红色拉杆开启命运转盘！`}
            </div>
            {pendingBattle && (
              <button
                type="button"
                className="flash-btn-danger"
                onClick={handleLaunchGuardBattle}
                style={{ padding: '7px 18px', fontSize: 14, flexShrink: 0 }}
              >
                <HandPaintedIcon name="sword" size={16} />
                <span>迎战守卫！</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </FlashModal>
  );
};

// ==================== 5. KingTourneyModal（罗克 · 王者之战） ====================

export const KingTourneyModal: React.FC<BattleCenterPanelProps> = ({
  save,
  onUpdateSave,
  onLaunchMatch,
  onToast,
  onClose,
}) => {
  const curRound = Math.max(0, Math.min(3, Number(save.flags.kingRound ?? 0)));
  const stage = KING_STAGES[curRound] ?? KING_STAGES[0];
  const hasCrownHonor = Boolean(save.flags.kingCrownHonor) || save.stats.kingWarTitles > 0;
  const ownsKingCape = save.ownedCostumes.includes('king_crown');
  const avgLv = getAvgPartyLevel(save.party);

  const handleLaunchStage = () => {
    const enemyTeam = stage.speciesIds.map((id, i) =>
      createSpriteInstance(id, clampLv(avgLv + stage.levelOffset + (i === stage.speciesIds.length - 1 ? 1 : 0)), {
        crownTarget: stage.isFinal ? 5 : curRound >= 2 ? 4 : 3,
        isShiny: Boolean(stage.isFinal && i === stage.speciesIds.length - 1),
      }),
    );

    audio.playSfx('turnBanner');
    onLaunchMatch({
      mode: 'king',
      title: `王者之战 · ${stage.stageName}`,
      enemyTeam,
      enemyTrainerName: `${stage.trainerName} <${stage.bracketLabel}>`,
      enemyNpcKey: stage.npcKey,
      rewardPearls: stage.rewardPearls,
      rewardStamps: stage.rewardStamps,
      rewardExpMult: stage.isFinal ? 2.0 : 1.4,
      meta: {
        subMode: 'king',
        nextKingRound: stage.isFinal ? 0 : curRound + 1,
        isKingFinal: Boolean(stage.isFinal),
      },
    });
  };

  const handleClaimKingCape = () => {
    if (ownsKingCape || !hasCrownHonor) return;
    onUpdateSave((prev) => ({
      ...prev,
      ownedCostumes: prev.ownedCostumes.includes('king_crown')
        ? prev.ownedCostumes
        : [...prev.ownedCostumes, 'king_crown'],
      equippedCostumeId: 'king_crown',
    }));
    audio.playSfx('badge');
    onToast('已领取并穿上总冠军荣耀神装【王者金冠披风】！');
  };

  return (
    <FlashModal
      title="王者之战"
      icon="challenge"
      variant="blue_steel"
      onClose={onClose}
      width={864}
      height={512}
      headerRight={
        <>
          <div className="flash-currency-pill">
            <HandPaintedIcon name="star" size={15} color="#FFE85E" />
            <span>冠军 {save.stats.kingWarTitles} 次</span>
          </div>
          <div className="flash-currency-pill">
            <PearlDot size={15} />
            <span>300,000</span>
          </div>
        </>
      }
      bodyStyle={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '12px 14px 18px',
        overflowY: 'auto',
      }}
    >
      <CoachBanner
        npcKey="rock"
        name="罗克"
        role="<王者之战>"
        quote="「四轮淘汰赛直指巅峰！总冠军独享 300,000 珍珠与【王者金冠披风】！」"
        rightSlot={
          <div
            style={{
              padding: '5px 12px',
              borderRadius: 8,
              background: 'linear-gradient(180deg, #521D08 0%, #2A0C04 100%)',
              border: '2px solid #FFD24C',
              color: '#FFE85E',
              fontSize: 12.5,
              fontWeight: 900,
              textAlign: 'center',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <HandPaintedIcon name="trophy" size={14} /> 总冠军大奖
            </div>
            <div style={{ fontSize: 12, color: '#FFF6C8', marginTop: 1 }}>
              300,000 珍珠 + 王者金冠披风
            </div>
          </div>
        }
      />

      {/* Crisp 4-Round Elimination Bracket Tree (12强 → 6强 → 半决赛 → 总决赛) */}
      <div
        className="flash-subcard"
        style={{
          padding: '12px 14px',
          background:
            'radial-gradient(ellipse at 50% 0%, rgba(255, 208, 76, 0.2) 0%, #240D07 72%)',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 24px 1fr 24px 1fr 24px 1fr',
            alignItems: 'center',
            gap: 2,
          }}
        >
          {KING_STAGES.map((st, idx) => {
            const cleared = idx < curRound;
            const active = idx === curRound;
            return (
              <React.Fragment key={st.round}>
                <div
                  style={{
                    padding: '9px 10px',
                    borderRadius: 9,
                    background: active
                      ? 'linear-gradient(180deg, #FFF2A6 0%, #F2A822 100%)'
                      : cleared
                      ? 'linear-gradient(180deg, #213A26 0%, #142418 100%)'
                      : '#1E0A05',
                    border: active
                      ? '3px solid #1B0904'
                      : cleared
                      ? '2px solid #4ADE80'
                      : st.isFinal
                      ? '2px solid #FFD24C'
                      : '2px solid #6E3A14',
                    boxShadow: active
                      ? '0 0 16px rgba(255, 224, 90, 0.55), 0 3px 0 #1B0904'
                      : '0 2px 0 #1B0904',
                    color: active ? '#2B1002' : '#FFF6E8',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 4,
                    textAlign: 'center',
                  }}
                >
                  <span
                    style={{
                      padding: '1px 8px',
                      borderRadius: 99,
                      fontSize: 12,
                      fontWeight: 900,
                      background: active ? '#2B1002' : st.isFinal ? '#B91C1C' : '#3E1C0E',
                      color: active ? '#FFE85E' : '#FFE899',
                    }}
                  >
                    {st.bracketLabel}
                  </span>
                  <div
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: '50%',
                      overflow: 'hidden',
                      border: '2px solid #1B0904',
                      background: '#3A190C',
                    }}
                  >
                    <img
                      src={assetUrl(`./assets/npcs/${st.npcKey}.png`)}
                      alt={st.trainerName}
                      draggable={false}
                      style={{
                        width: 54,
                        height: 54,
                        objectFit: 'cover',
                        objectPosition: 'top center',
                        filter: !active && !cleared ? 'brightness(0.72)' : undefined,
                      }}
                    />
                  </div>
                  <div style={{ fontSize: 13.5, fontWeight: 900 }}>{st.trainerName}</div>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      color: active ? '#7C2D12' : cleared ? '#86EFAC' : '#D5B992',
                    }}
                  >
                    {cleared ? '已晋级' : active ? '当前对手' : '待解锁'}
                  </div>
                </div>

                {idx < 3 && (
                  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M2 12 H18 M13 6 L20 12 L13 18"
                      fill="none"
                      stroke={idx < curRound ? '#4ADE80' : '#FFD24C'}
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Current Stage Spotlight Card (generous bottom padding — zero quote clipping!) */}
      <div
        className="parchment-box"
        style={{
          padding: '12px 16px 16px',
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            width: 82,
            height: 82,
            borderRadius: 12,
            overflow: 'hidden',
            border: '2.5px solid #1B0904',
            background: 'radial-gradient(circle, #FFF8D6, #D98A1C)',
            flexShrink: 0,
          }}
        >
          <img
            src={assetUrl(`./assets/npcs/${stage.npcKey}.png`)}
            alt={stage.trainerName}
            draggable={false}
            style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }}
          />
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="flash-gold-ribbon">{stage.stageName}</span>
            <span style={{ fontSize: 16, fontWeight: 900, color: '#2B1002' }}>
              {stage.trainerName}
            </span>
            <span style={{ fontSize: 12.5, fontWeight: 800, color: '#6E360C' }}>
              {stage.trainerTitle}
            </span>
          </div>

          <div
            style={{
              fontSize: 13.5,
              fontWeight: 800,
              color: '#3B1704',
              marginTop: 5,
              lineHeight: 1.45,
            }}
          >
            「{stage.quote}」
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 900, color: '#7C2D12' }}>出战阵容：</span>
            {stage.speciesIds.map((id) => (
              <span
                key={id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 8px',
                  borderRadius: 99,
                  background: 'rgba(62, 24, 8, 0.12)',
                  border: '1.5px solid #8A5016',
                  fontSize: 12,
                  fontWeight: 900,
                  color: '#2B1203',
                }}
              >
                <SpritePreviewImg speciesId={id} size={22} />
                {getSpecies(id).name}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Action Row with Generous Breathing Room */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginTop: 'auto',
          paddingBottom: 2,
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 900, color: '#FFE899', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>本轮胜奖：</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} className="tabular">
            <PearlDot size={15} /> {stage.rewardPearls.toLocaleString()}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} className="tabular">
            <StampBadge size={15} /> ×{stage.rewardStamps}
          </span>
          {stage.isFinal && (
            <span style={{ color: '#FDE047' }}>+ 王者金冠披风</span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {hasCrownHonor && !ownsKingCape && (
            <button
              type="button"
              className="flash-btn-green"
              onClick={handleClaimKingCape}
              style={{ padding: '9px 14px', fontSize: 13 }}
            >
              <HandPaintedIcon name="star" size={16} />
              <span>领取王者金冠披风</span>
            </button>
          )}
          <button
            type="button"
            className="flash-btn-primary"
            onClick={handleLaunchStage}
            style={{ padding: '10px 24px', fontSize: 15 }}
          >
            <HandPaintedIcon name="sword" size={18} />
            <span>出战 {stage.stageName}！</span>
          </button>
        </div>
      </div>
    </FlashModal>
  );
};

// ==================== Thin Dispatcher（零 5 标签栏！只打开对应教官单屏！） ====================

export const BattleCenterModal: React.FC<BattleCenterModalProps> = ({
  initialMode = 'tianji',
  save,
  onUpdateSave,
  onLaunchMatch,
  onToast,
  onClose,
  tianjiMatch,
  onChangeTianjiMatch,
  quota,
}) => {
  const [mode, setMode] = useState<BattleCenterMode>(initialMode);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const panelProps: BattleCenterPanelProps = {
    save,
    onUpdateSave,
    onLaunchMatch,
    onToast,
    onClose,
    tianjiMatch,
    onChangeTianjiMatch,
    quota,
  };

  switch (mode) {
    case 'brawl':
      return <BrawlBattleModal {...panelProps} />;
    case 'illusion':
      return <IllusionBattleModal {...panelProps} />;
    case 'tower':
      return <DreamTowerModal {...panelProps} />;
    case 'king':
      return <KingTourneyModal {...panelProps} />;
    case 'tianji':
    default:
      return <TianjiRaceModal {...panelProps} />;
  }
};
