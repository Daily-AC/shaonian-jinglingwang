import { useState, type ReactNode } from 'react';
import { formatCountdown } from '../../features/quota/quotaMeta.ts';
import { Art, Scene } from './Scene.tsx';
import './CalendarDeskScene.css';

const months = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const week = [...'日一二三四五六'];

interface CalendarProps {
  entry: 'island_calendar' | 's0_catchup';
  date: string;
  resetInMs: number;
  online: boolean;
  children: ReactNode;
  onClose: () => void;
}

export function CalendarDeskScene({ entry, date, resetInMs, online, children, onClose }: CalendarProps) {
  const [expanded, setExpanded] = useState(false);
  // The quota date is already an island day. Never shift it into the device time zone.
  const [year, month, day] = date.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weekday = week[(first + day - 1) % 7];
  const back = expanded ? () => setExpanded(false) : onClose;

  return (
    <Scene id={entry} title="趣丸岛日历与补给" background="b2-cal-desk" onClose={back}>
      <section className="cal-leaf" aria-label="趣丸岛日历">
        <div className="cal-print">
          <h2>
            <Art path="./assets/v2/battle/hud_star_gold.png" />
            {expanded ? year + '年' + month : months[month - 1]}月
            <Art path="./assets/v2/battle/hud_star_gold.png" />
          </h2>
          {expanded ? (
            <div className="cal-grid">
              {week.map(label => <strong key={label}>{label}</strong>)}
              {Array.from({ length: days }, (_, i) =>
                <span key={i} style={i === 0 ? { gridColumnStart: first + 1 } : undefined}
                  aria-current={i + 1 === day ? 'date' : undefined}>{i + 1}</span>)}
            </div>
          ) : (
            <>
              <time className="cal-day" dateTime={date}>{day}</time>
              <b className="cal-weekday">周{weekday} · {online ? '今日登录' : '趣丸岛'}</b>
              <Art className="cal-rule" path="./assets/v3-scenes/b2-cal-rule.webp" />
              <span className="cal-caption">距零点刷新还有</span>
              <time className="cal-count" role="timer">{formatCountdown(resetInMs).replaceAll(':', ' : ')}</time>
            </>
          )}
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <Art path="./assets/v3-scenes/b2-cal-teal.webp" />
            {expanded ? '回到今天' : '本月日历'}
          </button>
        </div>
      </section>
      {children}
    </Scene>
  );
}
