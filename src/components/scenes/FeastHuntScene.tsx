import { useRef, useState, type ReactNode } from 'react';
import { Gem, Sparkle } from 'lucide-react';
import type { HuntKind, HuntTempLoot } from '../../data/types.ts';
import { CHARMS_BY_ID } from '../../data/world.ts';
import { HUNT_TEMP_BOX_CAP, HUNT_TIERS } from '../../engine/core.ts';
import { useV2ActionLock } from '../../v2/runtime/interactionGuards.ts';
import { Art, Badge, Scene } from './Scene.tsx';
import './FeastHuntScene.css';

export interface FeastHuntEvent {
  tier: 1 | 2 | 3;
  tierName: string;
  tierHint: string;
  ticker: string;
  cost: number;
  round: number;
  remaining: number;
  tempBox: readonly HuntTempLoot[];
  canPickOne: boolean;
  rolling: boolean;
  blockedLabel?: string;
  canQuickBurst: boolean;
  pearls: number;
  onRoll: (count: number) => Promise<void>;
  onPickup: (lootId?: string) => Promise<void>;
  onOpenEv?: () => void;
}

const art = (name: string) => `./assets/v3-scenes/b3-feast-${name}.webp`;
const activities = {
  feast: { prop: 'cloche', title: '精灵大餐', action: '揭开大餐', rule: '每三轮有大厨馈赠，收取时首宠获得经验。' },
  charm: { prop: 'compass', title: '护符寻宝', action: '开启寻宝', rule: '收取后去护符盘镶嵌，五毒窟更容易找到优秀护符。' },
  pick: { prop: 'harvest', title: '果实采摘', action: '采摘', rule: '果实收进背包时化为个体修炼石。' },
  train: { prop: 'training', title: '努力值特训', action: '特训', rule: '收取后去努力工坊，把努力值分给伙伴。' },
};
const kinds = Object.keys(activities) as HuntKind[];

// Each roll can advance one tier or return to tier one. Tier three always resets.
function burstRange(kind: HuntKind, start: number) {
  const tiers = HUNT_TIERS[kind].tiers;
  const totals: number[] = [];
  function visit(level: number, count: number, sum: number) {
    const total = sum + tiers[level - 1].cost;
    if (count === 1) {
      totals.push(total);
      return;
    }
    visit(1, count - 1, total);
    if (level < 3) visit(level + 1, count - 1, total);
  }
  visit(start, 5, 0);
  return [Math.min(...totals), Math.max(...totals)];
}

function LootIcon({ entry }: { entry: HuntTempLoot }) {
  const charm = CHARMS_BY_ID[entry.iconId];
  return charm
    ? <Gem aria-hidden color="#fff0ae" fill={charm.color} strokeWidth={1.3} />
    : <Art path={`./assets/items/${entry.iconId}.png`} alt={entry.label} />;
}

function Basket({ tempBox, canPickOne, disabled, take }: Pick<FeastHuntEvent, 'tempBox' | 'canPickOne'> & {
  disabled: boolean;
  take: (id?: string) => void;
}) {
  const single = tempBox.length === 1;
  if (!tempBox.length) return <p>篮子还是空的。玩一轮，回来看看吧！</p>;
  return <>
    <div className="feast-goods">
      {tempBox.map(entry => <div key={entry.id}>
        <LootIcon entry={entry} />
        <span>{entry.label}<small>{entry.payload.exp ? `首宠经验 +${entry.payload.exp.toLocaleString()}` : entry.subLabel}</small></span>
        {canPickOne && !single && <button type="button" disabled={disabled} aria-label={'收取' + entry.label}
          onClick={e => { if (e.detail < 2) take(entry.id); }}>收取</button>}
      </div>)}
    </div>
    <button type="button" className="feast-confirm" disabled={disabled} onClick={e => { if (e.detail < 2) take(); }}>
      {disabled ? '收取中…' : single ? '收进背包' : '全部收进背包'}
    </button>
  </>;
}

export function FeastHuntScene({
  activeKind, onKindChange, quota, onClose, tier, tierName, tierHint, cost, round, remaining, tempBox,
  canPickOne, canQuickBurst, pearls, blockedLabel, ticker, rolling, onRoll, onPickup, onOpenEv,
}: FeastHuntEvent & {
  activeKind: HuntKind;
  onKindChange: (kind: HuntKind) => void;
  quota?: ReactNode;
  onClose: () => void;
}) {
  const [panel, setPanel] = useState<'rules' | 'basket' | 'burst'>();
  const close = () => setPanel(undefined);
  const { busy, runLocked } = useV2ActionLock();
  const locked = busy || rolling;
  // Touch taps may each have detail=1 even after a fast server round trip.
  const lastRoll = useRef(-Infinity);
  const available = HUNT_TEMP_BOX_CAP - tempBox.length;
  const full = available <= 0;
  const current = activities[activeKind];
  const primary = locked ? '请稍候…' : full ? '拾取战利品' : blockedLabel ?? current.action;
  const roll = (count: number) => {
    if (locked || blockedLabel || available < count || performance.now() - lastRoll.current < 450) return;
    lastRoll.current = performance.now();
    close();
    void runLocked(() => onRoll(count));
  };
  const take = (id?: string) => {
    if (locked) return;
    void runLocked(async () => {
      await onPickup(id);
      if (!id) close();
    });
  };

  function drawer() {
    if (panel === 'basket') return {
      title: `暂存篮 · ${tempBox.length}/${HUNT_TEMP_BOX_CAP}`,
      content: <Basket tempBox={tempBox} disabled={locked} canPickOne={canPickOne} take={take} />,
    };
    if (panel === 'burst') {
      const [min, max] = burstRange(activeKind, tier);
      const reason = !canQuickBurst ? '荣誉 VIP 2 解锁速成' : available < 5 ? '先腾出 5 格吧'
        : blockedLabel ?? (remaining < 5 ? '今日次数不足 5 次' : pearls < min ? '珍珠不足' : '');
      return {
        title: current.title + ' · 速成 5 次',
        content: <>
          <p>共占 5 格，暂存篮还空 {available} 格。</p>
          <p>按每轮阶梯计费，5 次共需 <b>{min.toLocaleString()}～{max.toLocaleString()} 珍珠</b>。</p>
          <p>持有 {pearls.toLocaleString()} 珍珠{pearls < max && !reason ? '，不够下一轮时会提前停止。' : '。'}</p>
          {reason && <strong>{reason}</strong>}
          {available < 5
            ? <button type="button" className="feast-confirm" onClick={() => setPanel('basket')}>打开暂存篮</button>
            : <button className="feast-confirm" type="button" disabled={locked || !!reason}
                onClick={e => { if (e.detail < 2) roll(5); }}>确认速成 5 次</button>}
        </>,
      };
    }
    if (panel === 'rules') return {
      title: current.title + ' · 玩法',
      content: <div className="feast-rules">
        <strong>第 {round} 轮 · {tierName}</strong>
        <p>{tierHint}</p>
        <p>{current.rule}</p>
        <p>前两阶有机会升阶，没升阶或完成第三阶就回到第一阶。每种玩法各有 {HUNT_TEMP_BOX_CAP} 格，记得收取。</p>
        <p>持有 {pearls.toLocaleString()} 珍珠。荣誉 VIP 2 解锁速成。</p>
        {quota}
      </div>,
    };
  }
  const details = drawer();
  return <Scene id="hunt_3tier" title={current.title} background="b3-feast-banquet" onClose={onClose}
    panel={details && { ...details, close, side: 'center' }}>
    <div className="feast-table">
      <h2>{current.title}</h2>
      <div className="feast-hero" key={activeKind + round} data-kind={activeKind}>
        <Art path={art(current.prop)} />
        {[[16, 33, 22], [19, 29, 9], [91, 64, 17], [94, 59, 13], [50, 5, 16], [61, 95, 13]].map(([x, y, size]) =>
          <Sparkle className="sc-glint feast-glint" aria-hidden key={x} size={size} style={{ left: x + '%', top: y + '%' }} />)}
      </div>
      {kinds.map(kind => {
        const { prop, title } = activities[kind];
        const active = activeKind === kind;
        return <button type="button" key={kind} className="feast-mode" data-mode={kind}
          aria-pressed={active} disabled={locked} onClick={() => onKindChange(kind)}>
          <Art path={art(prop)} />
          <span>{active && <Art path="./assets/v3-scenes/b2-manor-ribbon.webp" />}{title}</span>
          {active && <><Sparkle className="sc-glint feast-glint" size={16} /><Sparkle className="sc-glint feast-glint" size={18} /></>}
        </button>;
      })}
      <button type="button" className="feast-basket" aria-label={`暂存篮，${tempBox.length} 件，共 ${HUNT_TEMP_BOX_CAP} 格`}
        disabled={locked} onClick={() => setPanel('basket')}>
        <Art path={art('picnic')} />
        {tempBox.slice(-2).map(entry => <span key={entry.id}><LootIcon entry={entry} /></span>)}
        <Art className="feast-rim" path={art('picnic')} />
        <b>暂存篮 {tempBox.length}/{HUNT_TEMP_BOX_CAP}</b>
      </button>
      <div className="feast-price">
        <Art path="./assets/v3-scenes/b2-flip-bronze.webp" />
        {!full && <Art path="./assets/v2/overworld/icon_pearl_reward.png" />}
        {full ? '暂存篮已满' : cost + ' 珍珠'}
      </div>
      <button type="button" className="feast-main" disabled={locked || (!full && !!blockedLabel)}
        onClick={e => {
          if (e.detail > 1) return;
          if (full) setPanel('basket');
          else roll(1);
        }}>
        <Art path={art('feast')} /><span>{primary}</span>
        <Sparkle className="sc-glint feast-glint" size={12} /><Sparkle className="sc-glint feast-glint" size={14} />
      </button>
      <div className="feast-meta">
        <span>第 {tier} 阶 · {tierName}</span>
        <button type="button" disabled={locked} onClick={() => setPanel('burst')}>速成 5 次</button>
      </div>
      {ticker && <output className="feast-result" key={ticker}>{ticker}</output>}
      <div className="sc-tools feast-tools">
        {activeKind === 'train' && onOpenEv && <Badge icon="./assets/v2/overworld/spot_workshop.png"
          disabled={locked} aria-label="努力工坊，打开努力值分配仪" onClick={onOpenEv}>努力工坊</Badge>}
        <Badge icon="./assets/v3-scenes/album.webp" disabled={locked} onClick={() => setPanel('rules')}>玩法说明</Badge>
      </div>
    </div>
  </Scene>;
}
