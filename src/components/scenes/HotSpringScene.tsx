import { useLayoutEffect, useState, type ReactNode } from 'react';
import { Sparkle } from 'lucide-react';
import { Art, Scene } from './Scene.tsx';
import './HotSpringScene.css';

type Egg = { id: 'hotspring_egg_red' | 'hotspring_egg_white'; name: string; count: number; price: number };
type Speed = 'fast30s' | 'classic10m';
type Props = {
  speedMode: Speed;
  expectedExp: number;
  monthlyRemaining: number;
  remaining: number | null;
  period: string;
  totalSoaks: number;
  pearls: number;
  eggs: readonly Egg[];
  busy: boolean;
  blockedLabel?: string;
  retry: boolean;
  soak?: { total: number; until: number };
  receipt: string;
  quota: ReactNode;
  onSpeed: (speed: Speed) => void;
  onExchange: (egg: Egg, all: boolean) => void;
  onEnter: () => void;
  onFinish: (claim: boolean) => void;
  onClose: () => void;
};

const art = (name: string) => './assets/v3-scenes/b3-spring-' + name + '.webp';
const modes = [
  { mode: 'classic10m', label: '10 分钟慢泡', plate: 'slow' },
  { mode: 'fast30s', label: '30 秒速泡', plate: 'quick' },
] as const;

function useTimeLeft(until?: number) {
  const [seconds, setSeconds] = useState(0);
  useLayoutEffect(() => {
    if (until === undefined) return;
    let timer: number;
    const tick = () => {
      const left = until - performance.now();
      setSeconds(Math.max(0, Math.ceil(left / 1000)));
      if (left > 0) timer = window.setTimeout(tick, Math.ceil(left % 1000 || 1000));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [until]);
  return seconds;
}

export function HotSpringScene({
  speedMode, expectedExp, monthlyRemaining, remaining, period, totalSoaks, pearls, eggs, busy,
  blockedLabel, retry, soak, receipt, quota, onSpeed, onExchange, onEnter, onFinish, onClose,
}: Props) {
  const [panel, setPanel] = useState<'basket' | 'leave'>();
  const close = () => setPanel(undefined);
  const left = useTimeLeft(soak?.until);
  const ready = !!soak && left === 0;
  const back = () => {
    if (busy) return;
    if (!soak) onClose();
    else setPanel('leave');
  };
  const exp = '+' + expectedExp.toLocaleString() + ' EXP';
  const count = remaining === null ? '次数未同步' :
    remaining === Infinity ? '不限次数' : period + '还可泡 ' + remaining + ' 次';
  const label = busy ? '请稍候…' : soak ? (ready ? '领取经验' : '提前离开') : blockedLabel ?? '下水泡汤';
  const basket = (
    <div className="spring-scroll">
      <p>持有 {pearls.toLocaleString()} 珍珠 · 本月剩 {monthlyRemaining} 次</p>
      {eggs.map(egg => <section className="spring-exchange" key={egg.id} aria-label={egg.name}>
        <Art path={'./assets/items/' + egg.id + '.png'} />
        <div><b>{egg.name} ×{egg.count}</b><br />每枚 {egg.price.toLocaleString()} 珍珠</div>
        <button type="button" disabled={!egg.count || busy} onClick={e => {
          if (e.detail < 2) onExchange(egg, false);
        }}>换一枚</button>
        <button type="button" disabled={egg.count < 2 || busy} onClick={e => {
          if (e.detail < 2) onExchange(egg, true);
        }}>全换</button>
      </section>)}
      <p>累计泡汤 {totalSoaks} 次。两种时长奖励相同，泡满后领取全队经验、珍珠和温泉蛋。提前离开也耗次，无法领奖。</p>
      {quota}
    </div>
  );
  const leave = ready ? <>
    <p>已经泡满啦，先领走经验和温泉蛋吧！</p>
    <button type="button" className="sc-confirm" onClick={() => { close(); onFinish(true); }}>领取经验</button>
  </> : <>
    <p>现在离开也会消耗这次机会，得不到经验和温泉蛋。</p>
    <button type="button" className="sc-confirm" onClick={close}>继续泡汤</button>
    <button type="button" className="sc-secondary" onClick={() => { close(); onFinish(false); }}>确认提前离开</button>
  </>;

  return <Scene id="hotspring_sign" title="15 号公路温泉" background="b3-spring-pool" onClose={back}
    panel={panel === 'basket' ? { title: '温泉蛋兑换', content: basket, close, side: 'left' } :
      panel === 'leave' && soak ? { title: ready ? '泡汤完成' : '提前离开温泉？', content: leave, close, side: 'center' } : undefined}>
    <div className="spring-pool">
      <h2>15 号公路温泉</h2>
      <div className="spring-boards" role="group" aria-label="泡汤时长">
        {modes.map(({ mode, label: title, plate }) => {
          const selected = soak ? (soak.total === 30) === (mode === 'fast30s') : speedMode === mode;
          return <button type="button" key={mode} className={'spring-' + plate} disabled={busy || !!soak}
            onClick={() => onSpeed(mode)} aria-pressed={selected}>
            <Art path={art(plate)} />
            <b>{title}</b>
            <span>{exp}</span>
            {selected && <>
              <Sparkle className="sc-glint spring-glint" aria-hidden size={19} />
              <Sparkle className="sc-glint spring-glint" aria-hidden size={14} />
            </>}
          </button>;
        })}
      </div>
      <button type="button" className="spring-basket" onClick={() => setPanel('basket')} disabled={busy}>
        <Art path={art('bamboo')} />
        <Art path="./assets/items/hotspring_egg_white.png" className="spring-white" />
        <Art path="./assets/items/hotspring_egg_red.png" className="spring-red" />
        <Art path={art('bamboo')} className="spring-rim" />
        <span>温泉蛋兑换</span>
        <Sparkle className="sc-glint spring-glint" aria-hidden size={16} />
      </button>
      {soak && <div className="spring-time">
        <progress aria-label="泡汤进度" max={soak.total} value={Math.max(0, soak.total - left)} />
        <time role="timer">{String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}</time>
      </div>}
      {!soak && receipt && <output className="spring-receipt">{receipt}</output>}
      <button type="button" className="spring-step" disabled={busy || (!soak && !!blockedLabel && !retry)}
        onClick={e => {
          if (e.detail > 1) return;
          if (!soak) onEnter();
          else if (ready) onFinish(true);
          else setPanel('leave');
        }}>
        <Art path={art('step')} />
        <span>{soak ? (ready ? '泡汤完成' : '泡汤中') : count} · {receipt && !soak ? '已领取' : exp}</span>
        <strong>{label}</strong>
        <Sparkle className="sc-glint spring-glint" aria-hidden size={16} />
        <Sparkle className="sc-glint spring-glint" aria-hidden size={14} />
      </button>
      <small>{ready ? '泡满啦，记得领经验' : !soak && remaining === 0 ? '点蛋篮查看次数与兑换' : '提前离开也会消耗次数'}</small>
    </div>
  </Scene>;
}
