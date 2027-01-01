import { useState } from 'react';
import { Sparkle } from 'lucide-react';
import { getSpecies } from '../../data/sprites.ts';
import { WEATHER_META } from '../../data/typeChart.ts';
import type { WeatherType } from '../../data/types.ts';
import { BuilderPet } from '../../features/pvp/FairBuilderStage.tsx';
import type { ActivityHubTab } from '../V3DailyModals.tsx';
import { ActivityHeading } from './KingRoadScene.tsx';
import { ActivityAlbum } from './MeicaoluScene.tsx';
import { Art, Scene } from './Scene.tsx';
import './WeatherObservatoryScene.css';

type Milestone = 3 | 6 | 9;
export interface WeatherEvent {
  speciesId: string;
  level: number;
  weather: WeatherType;
  weatherName: string;
  wins: number;
  claimed: number[];
  needsHealing: boolean;
  claim: (wins: Milestone) => void;
  challenge: () => void;
}

const hall = './assets/v3-scenes/b3-weather-glasshouse.webp';

function Chambers({ event }: { event: WeatherEvent }) {
  const { speciesId, wins, claimed, claim } = event;
  // The original painting shows the left lid open. Reuse its hinge and the opposite
  // closed dome, keeping the floor and the platform behind the middle chamber.
  const opened = (n: Milestone) => wins >= n || claimed.includes(n);
  return <div className="wo-rack">
    <Art className="wo-table" path={hall} />
    <Art className="wo-floor" path={hall} />
    {!opened(3) && <Art className="wo-shut" path={hall} />}
    {opened(6) && <>
      <Art className="wo-plinth" path={hall} />
      <Art className="wo-hinge" path={hall} />
    </>}
    {opened(9) && <Art className="wo-unlatched" path={hall} />}
    {([3, 6, 9] as const).map(n => {
      const taken = claimed.includes(n);
      const ready = !taken && wins >= n;
      const reward = n === 9 ? getSpecies(speciesId).name : '中甜甜圈 ×5';
      const action = taken ? '已领' : ready ? '领取' : `还差 ${n - wins} 胜`;
      return <button type="button" key={n} className="wo-chamber" data-wins={n} data-ready={ready}
        aria-label={`${n} 胜 · ${reward} · ${action}`} disabled={taken}
        onClick={e => { if (e.detail < 2) claim(n); }}>
        {!taken && <span className="wo-reward">
          {n === 9 ? <BuilderPet id={speciesId} /> : <Art path="./assets/items/donut_mid.png" />}
          {ready && [[-15,25,20],[-5,6,10],[121,67,19],[90,-17,13],[32,111,10]].map(([x,y,size]) =>
            <Sparkle key={x} aria-hidden className="sc-glint" size={size} style={{ left: x + '%', top: y + '%' }} />)}
        </span>}
        <span className="wo-plate">
          <Art path={ready ? './assets/v3-scenes/b2-flip-bronze.webp' : './assets/v3-scenes/b2-builder-wing.webp'} />
          {n} 胜{(ready || taken) && ' · ' + action}
        </span>
      </button>;
    })}
    {!opened(6) && <Art className="wo-rim" path={hall} />}
  </div>;
}

export function WeatherObservatoryScene({ event, activities, select, onClose, onOpenNewYearModal }: {
  event: WeatherEvent;
  activities: readonly { id: ActivityHubTab; title: string }[];
  select: (id: ActivityHubTab) => void;
  onClose: () => void;
  onOpenNewYearModal?: () => void;
}) {
  const { speciesId, weather, weatherName, wins, needsHealing, challenge } = event;
  const species = getSpecies(speciesId);
  const [panel, setPanel] = useState<'album' | 'rules'>();
  const close = () => setPanel(undefined);
  const rules = () => setPanel('rules');
  const content = panel === 'album' ? (
    <ActivityAlbum
      activities={activities}
      current="weather"
      select={id => { close(); select(id); }}
      onOpenNewYearModal={onOpenNewYearModal ? () => { close(); onOpenNewYearModal(); } : undefined}
    />
  ) : <>
    <strong>{weatherName} · {WEATHER_META[weather]?.effectTip}</strong>
    <p>本期对手是 {species.types.join('、')} 系的{species.name}，等级 {event.level}。{species.bio}</p>
    <p>赢满 3 场、6 场，各领 5 个中甜甜圈。赢满 9 场，领走 30 级的{species.name}。队伍满了会送到仓库。</p>
    <strong>领走精灵就会开启下一期，记得先领完甜甜圈。</strong>
  </>;

  return <Scene id="activities_hub" title="绝版气象馆" background="b3-weather-glasshouse" onClose={onClose}
    panel={panel && { title: panel === 'album' ? '切换活动' : '气象馆玩法', content, close, side: 'center' }}>
    <div className="trail-scene wo-hall" data-challenge="weather" aria-label="绝版气象馆操作" role="group">
      <ActivityHeading title="绝版气象馆" open={() => setPanel('album')} hasNewYearBonus={Boolean(onOpenNewYearModal)} />
      <div className="wo-score" role="status"><Art path="./assets/v3-scenes/b2-flip-bronze.webp" />本期 {wins} 胜</div>
      <button type="button" className="wo-sky" aria-label={weatherName + '，查看天气规则和精灵说明'} onClick={rules}>
        <span>{weatherName}</span>
      </button>
      <button type="button" className="wo-star" data-actor aria-label={'查看' + species.name + '和气象馆玩法'} onClick={rules}>
        <BuilderPet id={speciesId} />
      </button>
      <Chambers event={event} />
      <button type="button" className="sc-action wo-action" data-plate="sun" onClick={e => { if (e.detail < 2) challenge(); }}>
        <Art path="./assets/v3-scenes/b3-weather-sun.webp" />
        <span>{needsHealing ? '去治疗仪' : '挑战' + species.name}</span>
        <Sparkle aria-hidden size={15} /><Sparkle aria-hidden size={11} /><Sparkle aria-hidden size={8} />
        <Art className="wo-bell" path="./assets/v3-scenes/b3-weather-bell.webp" />
      </button>
    </div>
  </Scene>;
}
