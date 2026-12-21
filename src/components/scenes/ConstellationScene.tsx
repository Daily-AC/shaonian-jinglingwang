import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, CircleHelp, Sparkle } from 'lucide-react';
import type { ZodiacSignDef, ZodiacStarNode } from '../../data/types.ts';
import { Art, Scene } from './Scene.tsx';
import './ConstellationScene.css';

export interface ConstellationProps {
  signs: readonly ZodiacSignDef[];
  lit: ReadonlySet<number>;
  currentIndex: number;
  cost: number;
  freeLeft: number;
  blockedLabel?: string;
  isLocked: boolean;
  isCompleted: boolean;
  allLit: boolean;
  lighting: boolean;
  pearls: number;
  quota?: ReactNode;
  onSign: (index: number) => void;
  onLight: (price: number) => void;
  onAdvance: () => void;
  onClose: () => void;
}

const art = (name: string) => './assets/v3-scenes/b3-stars-' + name + '.webp';

function Trails({ sign, lit, next }: { sign: ZodiacSignDef; lit: ReadonlySet<number>; next?: number }) {
  // The chart occupies 965 × 640 in the original artwork. Cut the lines short
  // at the hollow crystal so its centre stays transparent.
  return <svg className="stars-trails" viewBox="0 0 965 640" preserveAspectRatio="none" aria-hidden>
    {sign.edges.map(([i, j]) => {
      const a = sign.stars[i], b = sign.stars[j];
      const dx = (b.x - a.x) * 9.65, dy = (b.y - a.y) * 6.4;
      const length = Math.hypot(dx, dy);
      const trim = Math.min(53, length * .5);
      const gold = lit.has(i) && lit.has(j);
      const height = gold ? 20 : 14;
      return <image key={i + '-' + j} className={gold ? 'stars-beam' : 'stars-trail'}
        transform={`translate(${a.x * 9.65} ${a.y * 6.4}) rotate(${Math.atan2(dy, dx) * 180 / Math.PI})`}
        x={i === next ? trim : 0} y={-height / 2}
        width={length + 3 - (i === next || j === next ? trim : 0)} height={height}
        preserveAspectRatio="none" href={art(gold ? 'beam' : 'trail')} />;
    })}
  </svg>;
}

export function ConstellationScene({
  sign, signs, lit, nextStar, currentIndex, cost, freeLeft, blockedLabel, isLocked, isCompleted,
  allLit, lighting, quota, pearls, onSign, onLight, onAdvance, onClose, emblem,
}: ConstellationProps & { sign: ZodiacSignDef; nextStar: ZodiacStarNode | null; emblem: ReactNode }) {
  const index = signs.indexOf(sign);
  const [panel, setPanel] = useState<'rules' | { paidStar: number; price: number }>();
  // A second tap can land on the freshly mounted dialog (including its backdrop).
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!panel || panel === 'rules') return;
    const id = window.setTimeout(() => setArmed(true), 300);
    return () => window.clearTimeout(id);
  }, [panel]);
  const [selected, inspect] = useState<ZodiacStarNode>();
  const close = () => {
    if (panel === 'rules' || armed) setPanel(undefined);
  };
  const last = index === signs.length - 1;
  const complete = allLit || isCompleted;
  const shortage = cost - pearls;
  const light = () => {
    if (!nextStar || lighting || blockedLabel) return;
    inspect(undefined);
    if (!cost) onLight(0);
    else {
      setArmed(false);
      setPanel({ paidStar: nextStar.index, price: cost });
    }
  };
  const action = (() => {
    if (lighting) return { title: '请稍候…' };
    if (isLocked) return { title: '回到' + signs[currentIndex].name, run: () => onSign(currentIndex) };
    if (isCompleted) return { title: '前往' + signs[index + 1].name, run: () => onSign(index + 1) };
    if (allLit && last) return { title: '星宫已圆满' };
    if (blockedLabel) return { title: blockedLabel, run: () => setPanel('rules') };
    if (allLit) return { title: '开启' + signs[index + 1].name, run: onAdvance };
    return { title: cost ? cost + ' 珍珠点亮' : '免费点亮星辰', run: light };
  })();

  const rules = <>
    <p>{sign.name} · {sign.elementTag}<br />{sign.description}</p>
    <p>按顺序点亮星辰。每颗星都能增强全队，点亮本宫全部星辰额外增加 {sign.bonusCpComplete} 战力。</p>
    <p>{blockedLabel ?? (freeLeft === Infinity ? '免费次数不限' : `免费星光还剩 ${freeLeft} 次`)} · 持有 {pearls.toLocaleString()} 珍珠</p>
    {quota}
  </>;
  const payment = nextStar && <>
    <p>点亮「{nextStar.label}」，全队战力 +{nextStar.bonusCp}。<br />
      需要 {cost} 珍珠，持有 {pearls.toLocaleString()} 珍珠，{shortage > 0
        ? `还差 ${shortage} 珍珠。` : `用后剩 ${(pearls - cost).toLocaleString()} 珍珠。`}</p>
    {shortage <= 0 && <button type="button" className="sc-confirm" disabled={lighting || !armed}
      onClick={e => {
        if (e.detail > 1) return;
        close();
        onLight(cost);
      }}>确认使用 {cost} 珍珠</button>}
    <button type="button" className="sc-secondary" disabled={!armed} onClick={close}>{shortage > 0 ? '知道了' : '先不点亮'}</button>
  </>;
  const drawer = panel === 'rules' ? { title: '星宫与星光', content: rules } :
    panel && !blockedLabel && cost === panel.price && nextStar?.index === panel.paidStar
      ? { title: shortage > 0 ? '珍珠不足' : '使用珍珠点亮？', content: payment } : undefined;
  const hint = selected ? `${selected.label} · 全队战力 +${selected.bonusCp}` :
    isLocked ? `请先点亮${signs[index - 1].name}` :
    complete ? `${sign.name}圆满 · 额外战力 +${sign.bonusCpComplete}` :
    !blockedLabel && shortage > 0 ? `还差 ${shortage} 珍珠` : '';

  return <Scene id="constellation" title="星座占卜" background="b3-stars-sky"
    onClose={() => { if (!lighting) onClose(); }} panel={drawer && { ...drawer, close, side: 'center' }}>
    <div className="stars-sky">
      <h2>星座占卜</h2>
      <button className="stars-progress" type="button" onClick={() => setPanel('rules')}
        aria-label="查看星宫说明和免费次数">
        已点亮 {lit.size} / {sign.stars.length}<CircleHelp size={21} aria-hidden />
      </button>
      <button type="button" className="stars-dial" aria-label={`星宫拨盘，${sign.name}，切换到${signs[(index + 1) % signs.length].name}`}
        disabled={lighting} onClick={() => onSign((index + 1) % signs.length)}>
        <Art path={art('dial')} />
        {index !== 0 && <div className="stars-emblem" aria-hidden>{emblem}</div>}
        <b>{sign.name}</b>
        <span>第 {index + 1} 宫 · 共 {signs.length} 宫<ChevronRight aria-hidden /></span>
      </button>
      <div className="stars-chart" data-sign={sign.id} role="group" aria-label={sign.name + '星图'}>
        <Trails sign={sign} lit={lit} next={nextStar?.index} />
        {sign.stars.map(star => {
          const active = star.index === nextStar?.index;
          const gold = lit.has(star.index);
          const image = active ? 'crystal' : gold ? 'lit' : 'unlit';
          return <button type="button" key={star.index} className={'stars-node stars-' + image}
            style={{ left: star.x + '%', top: star.y + '%' }}
            disabled={lighting || (!active && !gold) || (active && !!blockedLabel)}
            aria-label={`${star.label}，${gold ? '已点亮' : active ? action.title : '未点亮'}，全队战力 +${star.bonusCp}`}
            onClick={e => {
              if (e.detail > 1) return;
              if (active) light();
              else inspect(star === selected ? undefined : star);
            }}>
            <Art path={art(image)} />
            {(active || gold) && <>
              <Sparkle className="sc-glint stars-glint" aria-hidden size={active ? 23 : 17} />
              <Sparkle className="sc-glint stars-glint" aria-hidden size={active ? 20 : 9} />
            </>}
          </button>;
        })}
      </div>
      <output className="stars-hint">{hint}</output>
      <button type="button" className="stars-action" disabled={!action.run}
        onClick={e => { if (e.detail < 2) action.run?.(); }}>
        <Art path="./assets/v3-scenes/b2-flip-stargold.webp" />
        <span>{action.title}</span>
        <Sparkle className="sc-glint stars-glint" aria-hidden size={16} />
        <Sparkle className="sc-glint stars-glint" aria-hidden size={10} />
      </button>
    </div>
  </Scene>;
}
