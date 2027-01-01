import { useId, useRef, useState } from 'react';
import { Sparkle } from 'lucide-react';
import { applyLocalAssetFallback, assetUrl } from '../../utils/assetUrl.ts';
import { useManorLandscapeFit } from '../../utils/stageViewportFit.ts';
import { useV2EscapeHatch } from '../runtime/interactionGuards.ts';
import { MANOR_FACILITIES, type ManorFacilityId } from './manorLayout.ts';
import './ManorHud.css';

function Picture({ path }: { path: string }) {
  return <img src={assetUrl('./assets/' + path)} alt="" draggable={false}
    onError={e => applyLocalAssetFallback(e.currentTarget)} />;
}

export function ManorHud({ upright, free, badge, onVisit, onHome }: {
  upright: boolean;
  free: boolean;
  badge: { x: number; y: number };
  onVisit: (id: ManorFacilityId) => void;
  onHome: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [holdingHome, setHoldingHome] = useState(false);
  const courtyardRef = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const homeHintId = useId();
  useManorLandscapeFit(courtyardRef, upright);
  function close() {
    setOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }
  useV2EscapeHatch('manor-tools', open, close);

  return (
    <div ref={courtyardRef} className="courtyard" data-tools={open ? 'open' : 'closed'}>
      <strong className="courtyard-title"><Picture path="v3-scenes/b2-manor-ribbon.webp" />精灵庄园</strong>
      <div className="courtyard-glints" aria-hidden>
        <Sparkle size={10} style={{ left: 556, top: 310 }} />
        <Sparkle size={9} style={{ left: 677, top: 346 }} />
        <Sparkle size={11} style={{ left: 844, top: 260 }} />
        <Sparkle size={12} style={{ left: 736, top: 222 }} />
      </div>
      <div inert={open}>
        {MANOR_FACILITIES.map(({id, name, hit: [left, top, width, height], sign: [x, y, w, h]}) =>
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
        <button type="button" className="courtyard-door" aria-label="进入小屋" onClick={onHome}>
          <span className="courtyard-sign"><Picture path="v3-scenes/b2-manor-sign.webp" />进入小屋</span>
        </button>
      </div>
      <div className="courtyard-dock">
        <Picture path="v3-scenes/b2-manor-dock.webp" />
        <button type="button" disabled={open} aria-label="返回我的小屋" aria-keyshortcuts="H"
          aria-describedby={homeHintId} data-held={holdingHome || undefined}
          onTouchStart={() => setHoldingHome(true)}
          onTouchEnd={event => {
            // Even a short slide off the sign can synthesize a click on the map.
            const touch = event.changedTouches[0];
            if (event.cancelable && touch && !event.currentTarget.contains(document.elementFromPoint(touch.clientX, touch.clientY))) {
              event.preventDefault();
            }
            setHoldingHome(false);
          }}
          onTouchCancel={() => setHoldingHome(false)}
          onClick={onHome}>
          <Picture path="v2/overworld/dock_home.png" /><span>回家 <kbd>(H)</kbd></span>
          <span className="courtyard-home-space">
            <strong id={homeHintId} className="courtyard-sign">
              <Picture path="v3-scenes/b2-manor-sign.webp" />返回我的小屋 (H)
            </strong>
          </span>
        </button>
        <button type="button" aria-expanded={open} ref={toggle} onClick={() => setOpen(!open)}>
          <Picture path="v2/overworld/dock_shop.png" /><span>{open ? '收起' : '百宝箱'}</span>
        </button>
      </div>
      {open && <button type="button" tabIndex={-1} className="courtyard-dismiss" aria-label="收起百宝箱" onClick={close} />}
    </div>
  );
}
