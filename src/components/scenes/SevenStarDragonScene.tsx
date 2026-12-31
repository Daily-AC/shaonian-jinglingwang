import { useState, type ReactNode } from 'react';
import { Sparkle } from 'lucide-react';
import { useV2ActionLock } from '../../v2/runtime/interactionGuards.ts';
import { ActivityAlbum } from './MeicaoluScene.tsx';
import { ActivityTools, FestivalAction, type ActivitySceneProps } from './DreamPortalScene.tsx';
import { Art, Scene } from './Scene.tsx';
import './SevenStarDragonScene.css';

export interface DragonEvent {
  orbs: number;
  balance: number;
  cost: number;
  misses: number;
  summons: number;
  record: ReactNode;
  busy: boolean;
  collect: () => Promise<void>;
  summon: () => Promise<void>;
}

const digits = (value: number) => value.toLocaleString('en-US');
const art = (id: string) => './assets/v3-scenes/b3-dragon-' + id + '.webp';
const pearl = './assets/v2/overworld/icon_pearl_reward.png';

function Socket({ stars, lit }: { stars: number; lit: boolean }) {
  // The painted atlas ends at five. Layer two more painted stars on the four/five-star bases.
  const base = stars > 5 ? stars - 2 : stars;
  return <div className="dragon-socket" role="img" aria-label={(lit ? '已得' : '待寻') + stars + '星珠'} data-lit={lit}>
    {lit && <>
      <Art path={art('orb' + base)} className="dragon-orb" />
      {stars > 5 && <>
        <Art path={art('orb1')} className="dragon-star" />
        <Art path={art('orb1')} className="dragon-star" />
      </>}
      <Sparkle aria-hidden className="sc-glint" size={14} /><Sparkle aria-hidden className="sc-glint" size={6} />
      <Sparkle aria-hidden className="sc-glint" size={8} />
    </>}
  </div>;
}

export function SevenStarDragonScene({ event, activities, select, onClose, onOpenNewYearModal }: ActivitySceneProps & { event: DragonEvent }) {
  const { orbs, balance, cost, misses, summons, record, collect, summon } = event;
  const [panel, setPanel] = useState<'album' | 'rules' | 'collect' | 'summon'>();
  const { busy, runLocked } = useV2ActionLock();
  const locked = busy || event.busy;
  const close = () => setPanel(undefined);
  const ready = orbs >= 7;
  const short = balance < cost;
  const pity = misses >= 2 ? '下次必得龙珠' : `最多再寻 ${3 - misses} 次必得龙珠`;
  const status = ready ? '七星齐聚 · 可以召唤了' : short ? `还差 ${digits(cost - balance)} 珍珠`
    : misses ? pity : '集齐 7 颗召唤仙女龙';
  const drawer = panel === 'album' ? {
    title: '切换活动',
    content: (
      <ActivityAlbum
        activities={activities}
        current="dragon"
        select={id => { close(); select(id); }}
        onOpenNewYearModal={onOpenNewYearModal ? () => { close(); onOpenNewYearModal(); } : undefined}
      />
    ),
  } : panel === 'rules' ? {
    title: '规则与记录',
    content: <>
      <p>已收集 {orbs} 颗龙珠，累计召唤 {summons} 次。</p>
      <div className="dragon-record">{record}</div>
      <p>每次花 {digits(cost)} 珍珠。连续两次没找到龙珠，第三次必得。</p>
      <strong>连续未中 {misses} 次 · {pity}</strong>
      <p>每集齐 7 颗龙珠可换一只仙女龙，不再花珍珠。队伍满了就送进精灵仓库。</p>
    </>,
  } : panel ? {
    title: panel === 'summon' ? '召唤仙女龙' : '寻龙珠',
    content: <>
      {panel === 'summon'
        ? <p>用 7 颗龙珠召唤仙女龙？不花珍珠，队伍满了就送进精灵仓库。</p>
        : <p>本次花 {digits(cost)} 珍珠，持有 {digits(balance)} 珍珠。<br />
          {short ? `还差 ${digits(cost - balance)} 珍珠，攒够再来吧。` : `花费后剩 ${digits(balance - cost)} 珍珠。${pity}。`}</p>}
      {(panel === 'summon' ? ready : !ready && !short) &&
        <button type="button" className="sc-confirm" disabled={locked} onClick={e => {
          if (e.detail > 1) return;
          close();
          void runLocked(panel === 'summon' ? summon : collect);
        }}>{panel === 'summon' ? '确认使用 7 颗龙珠' : `确认花 ${digits(cost)} 珍珠`}</button>}
      <button type="button" className="sc-secondary" onClick={close}>返回龙坛</button>
    </>,
  } : undefined;
  return <Scene id="activities_hub" title="七星神龙" background="b3-dragon-altar" onClose={onClose}
    panel={drawer && { ...drawer, close, side: panel === 'rules' ? 'right' : 'center' }}>
    <div className="festival-stage dragon-altar" data-ready={ready}>
      <ActivityTools
        rules="规则与记录"
        onRules={() => setPanel('rules')}
        onAlbum={() => setPanel('album')}
        disabled={locked}
        hasNewYearBonus={Boolean(onOpenNewYearModal)}
      />
      <h2>七星神龙<Sparkle aria-hidden className="sc-glint" size={16} /><Sparkle aria-hidden className="sc-glint" size={13} /></h2>
      <strong className="dragon-status" role="status">{status}</strong>
      <div className="dragon-sockets" role="group" aria-label={`已收集 ${orbs} / 7`}>
        {[[1, 2, 3, 4], [5, 6, 7]].map(row => <div className="dragon-row" key={row[0]}>
          <Art className="dragon-mobile-art" path={art('altar')} />
          {row.map(stars => <Socket key={stars} stars={stars} lit={stars <= orbs} />)}
        </div>)}
      </div>
      <div className="dragon-bowl">
        <Art className="dragon-mobile-art" path={art('altar')} />
        <span><Art path={pearl} alt="珍珠" />持有 {digits(balance)}</span>
        <span><Art path={pearl} alt="珍珠" />{ready ? '本次免费' : '本次 ' + digits(cost)}</span>
      </div>
      <FestivalAction art="b3-dragon-jadekey" disabled={locked} label={locked ? '请稍候…' : ready ? '召唤仙女龙' : '寻龙珠'}
        onClick={() => setPanel(ready ? 'summon' : 'collect')} />
    </div>
  </Scene>;
}
