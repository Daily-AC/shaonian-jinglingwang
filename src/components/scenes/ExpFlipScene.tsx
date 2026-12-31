import { useState } from 'react';
import { Sparkle } from 'lucide-react';
import { useV2ActionLock } from '../../v2/runtime/interactionGuards.ts';
import type { ActivityHubTab } from '../V3DailyModals.tsx';
import { ActivityAlbum } from './MeicaoluScene.tsx';
import { Art, Scene } from './Scene.tsx';
import './ExpFlipScene.css';

export interface FlipEvent {
  flipped: number[];
  values: number[];
  remaining: number | null;
  doubleGrowth: boolean;
  busy: boolean;
  reveal: (index: number) => Promise<void>;
  reset: () => Promise<void>;
  retry?: () => Promise<void>;
  refill?: { cost: number; balance: number; confirm: () => Promise<void> };
}

const indices = Array.from({ length: 12 }, (_, i) => i);
const art = (name: string) => `./assets/v3-scenes/b2-flip-${name}.webp`;

function Glint({ x, y, size }: { x: number; y: number; size: number }) {
  return <Sparkle aria-hidden className="sc-glint exp-glint" strokeWidth={1.5} size={size} style={{ left: x + '%', top: y + '%' }} />;
}

export function ExpFlipScene({ event, activities, select, onClose, onOpenNewYearModal }: {
  event: FlipEvent;
  activities: readonly { id: ActivityHubTab; title: string }[];
  select: (id: ActivityHubTab) => void;
  onClose: () => void;
  onOpenNewYearModal?: () => void;
}) {
  const { flipped, values, remaining, doubleGrowth, reveal, reset, refill, retry } = event;
  const { busy, runLocked } = useV2ActionLock();
  const locked = busy || event.busy;
  const [panel, setPanel] = useState<'album' | { cost: number }>();
  const close = () => setPanel(undefined);
  const next = indices.find(i => !flipped.includes(i));
  const exhausted = remaining === 0;
  const count = remaining === null ? (retry ? '次数未同步' : '读取次数中')
    : Number.isFinite(remaining) ? `今日剩 ${remaining} 次` : '不限次数';
  const message = exhausted ? '明天再来呀' : flipped.length ? '好棒呀！' : doubleGrowth ? '双倍经验！' : '选一张吧！';
  const primary = (() => {
    if (locked) return { label: '请稍候…' };
    if (remaining === null) return retry ? { label: '重试', run: () => runLocked(retry) } : { label: '读取中…' };
    if (exhausted) return refill
      ? { label: '使用重置券', run: () => setPanel({ cost: refill.cost }) }
      : { label: '今日已翻完' };
    if (next === undefined) return { label: '换新星盘', run: () => runLocked(reset) };
    return { label: '再翻一张', run: () => runLocked(() => reveal(next)) };
  })();
  const drawer = panel === 'album' ? {
    title: '切换活动',
    content: (
      <ActivityAlbum
        activities={activities}
        current="flip"
        select={id => { close(); select(id); }}
        onOpenNewYearModal={onOpenNewYearModal ? () => { close(); onOpenNewYearModal(); } : undefined}
      />
    ),
  } : refill && panel?.cost === refill.cost ? {
    title: '补充翻牌次数',
    content: <>
      <p>用 {refill.cost} 张重置券增加 1 次翻牌机会？已翻开的星牌会保留。<br />持有 {refill.balance} 张，用后剩 {refill.balance - refill.cost} 张。</p>
      <button className="sc-confirm" type="button" disabled={locked} onClick={e => {
        if (e.detail > 1) return;
        close();
        void runLocked(refill.confirm);
      }}>确认使用 {refill.cost} 张重置券</button>
      <button className="sc-secondary" type="button" onClick={close}>先不用</button>
    </>,
  } : undefined;

  return <Scene id="activities_hub" title="经验翻翻乐" background="b2-flip-table" onClose={onClose}
    panel={drawer && { ...drawer, close, side: 'center' }}>
    <div className="exp-flip">
      <button
        type="button"
        className="exp-book"
        data-ny27-dot={onOpenNewYearModal ? 'true' : undefined}
        onClick={() => setPanel('album')}
      >
        <Art path="./assets/v3-scenes/album.webp" />切换活动
      </button>
      <h2>经验翻翻乐<Glint x={-7} y={36} size={15} /><Glint x={108} y={28} size={17} /><Glint x={113} y={56} size={7} /></h2>
      <div className="exp-count" role="status"><Art path={art('bronze')} />{count}</div>
      <div className="exp-board" role="group" aria-label="星牌" aria-busy={locked}>
        {indices.map(i => {
          const open = flipped.includes(i);
          const value = open && values[i] > 0 ? '+' + values[i].toLocaleString('en-US') : '';
          return <button key={i} type="button" className="exp-card" data-open={open}
            disabled={open || locked || remaining === null || exhausted}
            aria-label={`星牌 ${i + 1}，${open ? value ? value + ' EXP' : '已翻开' : '翻开'}`}
            onClick={e => { if (e.detail < 2) void runLocked(() => reveal(i)); }}>
            <span className="exp-turn">
              <Art className="exp-moon" path={art('moon')} />
              <span className="exp-sun">
                <Art path={art('sun')} />
                {open && <>
                  <b>{value || '已翻开'}</b>
                  {value && <small>EXP</small>}
                  <Glint x={9} y={8} size={13} /><Glint x={91} y={73} size={12} /><Glint x={86} y={80} size={7} />
                </>}
              </span>
            </span>
          </button>;
        })}
      </div>
      <div className="exp-banner"><Art path={art('banner')} />{message}</div>
      <div className="exp-cheer">
        <Art path={art('yanjingtu')} alt="炎晶兔" />
        <Glint x={15} y={20} size={17} /><Glint x={87} y={16} size={12} /><Glint x={83} y={5} size={8} />
      </div>
      <button type="button" className="sc-action exp-action" disabled={!primary.run}
        onClick={e => { if (e.detail < 2) void primary.run?.(); }}>
        <Art path={art('stargold')} /><span>{primary.label}</span>
        <Sparkle aria-hidden size={17} /><Sparkle aria-hidden size={13} /><Sparkle aria-hidden size={10} />
      </button>
    </div>
  </Scene>;
}
