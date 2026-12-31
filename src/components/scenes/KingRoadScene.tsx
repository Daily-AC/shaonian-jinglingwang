import { useState } from 'react';
import { Sparkle } from 'lucide-react';
import type { QuotaBatchCount } from '../../../shared/protocol.ts';
import { calcKingWarRewardPearls } from '../../data/economyConfig.ts';
import { getSpecies } from '../../data/sprites.ts';
import type { SpriteInstance } from '../../data/types.ts';
import { isSpriteShiny } from '../../engine/core.ts';
import { BuilderPet } from '../../features/pvp/FairBuilderStage.tsx';
import '../../features/pvp/FairBuilderScene.css';
import { QUOTA_BATCH_OPTIONS } from '../../features/quota/quotaMeta.ts';
import { useV2ActionLock } from '../../v2/runtime/interactionGuards.ts';
import type { ActivityHubTab } from '../V3DailyModals.tsx';
import { ActivityAlbum } from './MeicaoluScene.tsx';
import { Art, Scene, SceneAction } from './Scene.tsx';
import './KingRoadScene.css';

export interface KingRoadEvent {
  stage: number;
  titles: number;
  lead?: SpriteInstance;
  needsHealing: boolean;
  remaining: number | null;
  busy: boolean;
  doubleGrowth: boolean;
  challenge: () => Promise<void>;
  retry?: () => Promise<void>;
  refill?: {
    week: string;
    cost: number;
    balance: number;
    confirm: (count: QuotaBatchCount) => Promise<void>;
  };
}

// Match the trainer lineups in App.handleStartKingRoadBattle. The battle owns scaling and rewards.
const rounds = [
  { name: '12 强赛', trainer: '晨风', team: ['huoyantu', 'shuiyuehu'] },
  { name: '6 强赛', trainer: '星岚', team: ['chongfenglu', 'dukuoyu', 'dianmiemie'] },
  { name: '半决赛', trainer: '凌霄', team: ['huobaotu', 'liebowang', 'feifeitouling'] },
  { name: '决赛', trainer: '罗克', team: ['huaguanlu', 'cilijuxie', 'yagusi'] },
];

export function ActivityHeading({ title, open, hasNewYearBonus }: {
  title: string; open: () => void; hasNewYearBonus?: boolean;
}) {
  return <>
    <button
      type="button"
      className="trail-book"
      data-ny27-dot={hasNewYearBonus ? 'true' : undefined}
      onClick={open}
    >
      <Art path="./assets/v3-scenes/album.webp" />切换活动
    </button>
    <h2>{title}
      <Sparkle aria-hidden className="sc-glint" size={16} />
      <Sparkle aria-hidden className="sc-glint" size={13} />
      <Sparkle aria-hidden className="sc-glint" size={6} />
    </h2>
  </>;
}

const road = './assets/v3-scenes/b3-king-road.webp';

function Gates({ stage, crowned, open }: { stage: number; crowned: boolean; open: (i: number) => void }) {
  return <div className="kr-path">
    <Art className="kr-landscape" path={road} />
    {rounds.map(({ name }, i) => {
      const won = crowned || i < stage;
      const current = !won && i === stage;
      const state = won ? '已过关' : current ? '待战' : '未解锁';
      // Borrow the painted blue doors, dawn and sky from the other arches.
      const insert = current && i !== 1 ? 'sun' : won && i > 0 ? 'sky' : i === 1 && !current ? 'doors' : null;
      return <button key={name} type="button" className="kr-gate" data-round={i} data-status={state}
        aria-label={name + '，' + state + '，查看对手和规则'} onClick={() => open(i)}>
        {insert && <span className="kr-arch" data-fill={insert}><Art path={road} /></span>}
        {current && <span className="kr-light">
          <Sparkle aria-hidden className="sc-glint" size={18} />
          <Sparkle aria-hidden className="sc-glint" size={10} />
          <Sparkle aria-hidden className="sc-glint" size={8} />
        </span>}
        <span className="kr-label">
          <Art path={current ? './assets/v3-scenes/b2-manor-ribbon.webp' : './assets/v3-scenes/b2-builder-wing.webp'} />
          {name}
        </span>
        {won && <span className="kr-medal">
          <Art path="./assets/v3-scenes/b3-king-victory.webp" />
          <Sparkle aria-hidden className="sc-glint" size={15} /><Sparkle aria-hidden className="sc-glint" size={9} />
        </span>}
      </button>;
    })}
  </div>;
}

type Panel = 'album' | number | { count: QuotaBatchCount; week: string; cost: number };

export function KingRoadScene({ event, activities, select, onClose, onOpenNewYearModal }: {
  event: KingRoadEvent;
  activities: readonly { id: ActivityHubTab; title: string }[];
  select: (id: ActivityHubTab) => void;
  onClose: () => void;
  onOpenNewYearModal?: () => void;
}) {
  const { stage, titles, lead, remaining, refill, retry, challenge, needsHealing } = event;
  const [panel, setPanel] = useState<Panel>();
  const close = () => setPanel(undefined);
  const { busy, runLocked } = useV2ActionLock();
  const locked = busy || event.busy;
  // A final victory advances the title count and rolls the next match back to round zero.
  const crowned = stage === 0 && titles > 0;
  const count = remaining === null ? (retry ? '次数未同步' : '读取次数中')
    : Number.isFinite(remaining) ? `本周剩 ${remaining} 次` : '本周不限次';
  const useTickets = (n: QuotaBatchCount) => {
    if (refill) setPanel({ count: n, week: refill.week, cost: refill.cost * n });
  };
  const primary = (() => {
    if (locked) return { label: '请稍候…' };
    if (needsHealing) return { label: '去治疗仪', run: () => runLocked(challenge) };
    if (remaining === null) return retry ? { label: '重试', run: () => runLocked(retry) } : { label: '读取中…' };
    if (remaining === 0) return refill && refill.balance >= refill.cost
      ? { label: '使用重置券', run: () => useTickets(1) }
      : { label: '本周已用完', run: () => setPanel(stage) };
    return { label: (crowned ? '再战 ' : '出战 ') + rounds[stage].name, run: () => runLocked(challenge) };
  })();
  const drawer = panel === 'album' ? {
    title: '切换活动',
    content: (
      <ActivityAlbum
        activities={activities}
        current="king_road"
        select={id => { close(); select(id); }}
        onOpenNewYearModal={onOpenNewYearModal ? () => { close(); onOpenNewYearModal(); } : undefined}
      />
    ),
  } : typeof panel === 'number' ? {
    title: rounds[panel].name + ' · ' + rounds[panel].trainer,
    content: <>
      <p>对手将派出{rounds[panel].team.map(id => getSpecies(id).name).join('、')}。胜利可得 {calcKingWarRewardPearls(panel, titles).toLocaleString()} 珍珠。</p>
      <p>每次出战用掉 1 次机会，不能用道具或逃跑。赢了晋级，输了可以再战。赢下决赛就能加冕！</p>
      <strong>{count} · 下周一零点刷新{event.doubleGrowth && ' · 双倍成长中'}</strong>
      {refill && <>
        <p>持有 {refill.balance} 张重置券，每 {refill.cost} 张可补充 1 次。</p>
        <div className="kr-refill">
          {QUOTA_BATCH_OPTIONS.map(n => <button key={n} type="button" className="sc-secondary"
            disabled={locked || refill.balance < n * refill.cost} onClick={() => useTickets(n)}>加 {n} 次</button>)}
        </div>
      </>}
    </>,
  } : panel && refill && panel.week === refill.week && panel.cost === panel.count * refill.cost && refill.balance >= panel.cost ? {
    title: '补充历练次数',
    content: <>
      <p>使用 {panel.cost} 张重置券，增加 {panel.count} 次历练机会？当前赛程会保留。</p>
      <p>持有 {refill.balance} 张，用后剩 {refill.balance - panel.cost} 张。</p>
      <button className="sc-confirm" type="button" disabled={locked}
        onClick={e => {
          if (e.detail > 1) return;
          close();
          void runLocked(() => refill.confirm(panel.count));
        }}>确认使用 {panel.cost} 张重置券</button>
      <button className="sc-secondary" type="button" onClick={close}>先不用</button>
    </>,
  } : undefined;

  return <Scene id="activities_hub" title="精灵王之路" background="b3-king-road" onClose={onClose}
    panel={drawer && { ...drawer, close, side: 'center' }}>
    <div className="trail-scene kr-road" data-challenge="king_road" aria-label="精灵王之路操作" role="group">
      <ActivityHeading title="精灵王之路" open={() => setPanel('album')} hasNewYearBonus={Boolean(onOpenNewYearModal)} />
      <Gates stage={stage} crowned={crowned} open={setPanel} />
      {lead && <div className="kr-lead" data-actor><BuilderPet id={lead.speciesId} shiny={isSpriteShiny(lead)} /></div>}
      <button type="button" className="kr-flag" data-stage={stage} data-long={remaining !== null && remaining > 99} onClick={() => setPanel(stage)}
        aria-label={count + '，查看历练次数与规则'}>
        <Art path="./assets/v3-scenes/b3-king-flag.webp" /><span>{count}</span>
      </button>
      <SceneAction plate="match" disabled={!primary.run} onClick={e => { if (e.detail < 2) void primary.run?.(); }}>
        {primary.label}
      </SceneAction>
    </div>
  </Scene>;
}
