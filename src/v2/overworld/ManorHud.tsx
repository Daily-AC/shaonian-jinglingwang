import { useRef, useState } from 'react';
import { Sparkle } from 'lucide-react';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import './ManorHud.css';

// Measured in the 1280 × 720 stage. The prop and its sign share one native
// button, so pointer, touch and keyboard all have exactly the same destination.
const facilities = [
  { id: 'summon_altar', name: '召唤祭坛', hit: [94, 132, 312, 326], sign: [263, 421, 200, 74] },
  { id: 'manor_games', name: '游艺牌', hit: [919, 117, 252, 156], sign: [1040, 235, 166, 64] },
  { id: 'manor_cook', name: '烹饪锅', hit: [1062, 275, 212, 154], sign: [1152, 395, 169, 65] },
  { id: 'manor_farm', name: '菜园', hit: [949, 431, 293, 155], sign: [1053, 554, 147, 64] },
] as const;

type Facility = typeof facilities[number]['id'];

function Picture({ path }: { path: string }) {
  return <img src={assetUrl('./assets/' + path)} alt="" draggable={false}
    onError={e => applyLocalAssetFallback(e.currentTarget)} />;
}

export function ManorHud({ upright, free, badge, onVisit, onHome }: {
  upright: boolean;
  free: boolean;
  badge: { x: number; y: number };
  onVisit: (id: Facility) => void;
  onHome: () => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }
  useV2EscapeHatch('manor-tools', open, close);

  return (
    <div className="courtyard" data-tools={open ? 'open' : 'closed'}>
      <strong className="courtyard-title"><Picture path="v3-scenes/b2-manor-ribbon.webp" />精灵庄园</strong>
      <div className="courtyard-glints" aria-hidden>
        <Sparkle size={10} style={{ left: 556, top: 310 }} />
        <Sparkle size={9} style={{ left: 677, top: 346 }} />
        <Sparkle size={11} style={{ left: 844, top: 260 }} />
        <Sparkle size={12} style={{ left: 736, top: 222 }} />
      </div>
      <div inert={open}>
        {facilities.map(({id, name, hit: [left, top, width, height], sign: [x, y, w, h]}) =>
          <button key={id} type="button" data-manor={id} style={upright ? undefined : {left, top, width, height}}
            onClick={() => onVisit(id)}>
            <span className="courtyard-sign" style={upright ? undefined : {left: x - left, top: y - top, width: w, height: h}}>
              <Picture path="v3-scenes/b2-manor-sign.webp" />{name}
            </span>
          </button>)}
        {free && <button className="courtyard-free" style={upright ? undefined : { left: badge.x, top: badge.y }} type="button" onClick={() => onVisit('summon_altar')}>
          <Picture path="v3-scenes/b2-manor-star.webp" />今日免费宠
          <Sparkle size={13} aria-hidden /><Sparkle size={8} aria-hidden />
        </button>}
        <button type="button" className="courtyard-door" tabIndex={-1} aria-label="进入小屋" title="进入小屋" onClick={onHome} />
      </div>
      <div className="courtyard-dock">
        <Picture path="v3-scenes/b2-manor-dock.webp" />
        <button type="button" disabled={open} aria-label="返回我的小屋" title="返回我的小屋 (H)" onClick={onHome}>
          <Picture path="v2/overworld/dock_home.png" /><span>回家</span>
        </button>
        <button type="button" aria-expanded={open} ref={toggle} onClick={() => setOpen(!open)}>
          <Picture path="v2/overworld/dock_shop.png" /><span>{open ? '收起' : '百宝箱'}</span>
        </button>
      </div>
      {open && <button type="button" tabIndex={-1} className="courtyard-dismiss" aria-label="收起百宝箱" onClick={close} />}
    </div>
  );
}
