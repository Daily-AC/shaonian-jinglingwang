import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Sparkle } from 'lucide-react';
import { getSpriteAssetPath } from '../../data/sprites.ts';
import type { QuwanTimesIssueDef } from '../../data/types.ts';
import { Art, Scene } from './Scene.tsx';
import './QuwanTimesScene.css';

export interface TimesEvent {
  page: 1 | 2;
  currentIssueNo: number;
  onIssue: (no: number) => void;
  speciesSrc: string;
  speciesName: string;
  partnerSrc?: string;
  teased: boolean;
  claimed: boolean;
  catching: boolean;
  blocked: boolean;
  onPage: (page: 1 | 2) => void;
  onTease: () => void;
  onCatch: () => void;
}

const art = (name: string) => `./assets/v3-scenes/b3-times-${name}.webp`;
// Only the first featured species has a bespoke cover pose. The archive and
// commemorative photo always use the same species art as the captured pet.
const coverPoses: Record<string, string> = { nanguawawa: art('pumpkin') };
const prints = [[846, 639, 126, 31], [902, 659, 78, 35], [950, 627, 37, 29], [1003, 621, 73, 29], [1059, 646, 112, 31]];

function Trail({ active }: { active: boolean }) {
  return <div className="times-trail" data-active={active} aria-hidden>
    {prints.map(([x, y, angle, size], i) => <span key={x} style={{
      left: (x - 825) / 2.5 + '%', top: (y - 600) / .8 + '%', width: size / 2.5 + '%',
      rotate: angle + 'deg', animationDelay: i * 100 + 'ms',
    }}><Art path={art('paw')} /></span>)}
  </div>;
}

export function QuwanTimesScene({
  page, issue, issues, currentIssueNo, onIssue, speciesSrc, speciesName, partnerSrc,
  teased, claimed, catching, blocked, quota, onPage, onTease, onCatch, onClose,
}: TimesEvent & {
  issue: QuwanTimesIssueDef;
  issues: readonly QuwanTimesIssueDef[];
  quota?: ReactNode;
  onClose: () => void;
}) {
  const [archive, setArchive] = useState(false);
  const paper = useRef<HTMLDivElement>(null);
  const current = issue.issueNo === currentIssueNo;
  const caught = current && claimed;
  const hidden = current && !claimed && teased;
  const canTease = current && !claimed && !teased;
  const cover = coverPoses[issue.featuredSpeciesId] ?? speciesSrc;
  const hint = !current ? `往期珍藏 · ${issue.starName} · 只读`
    : caught ? `${issue.starName}已收服，下周一再见！`
    : teased ? '沿着脚印翻到下一页，抓住它！'
    : `戳戳${issue.starName}，再翻页捉它！`;
  const select = (no: number) => {
    setArchive(false);
    onIssue(no);
  };

  useEffect(() => {
    if (archive || catching) return;
    function navigate(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.target instanceof HTMLElement && e.target !== document.body &&
          !paper.current?.parentElement?.contains(e.target)) return;
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) onPage(e.key === 'ArrowLeft' || (e.key === ' ' && page === 2) ? 1 : 2);
    }
    window.addEventListener('keydown', navigate, true);
    return () => window.removeEventListener('keydown', navigate, true);
  }, [archive, catching, onPage, page]);

  return <Scene id="quwan_times" title="趣丸时报" background="b3-times-gazette" onClose={onClose}
    panel={archive ? {
      title: '往期合订本', side: 'center', close: () => setArchive(false),
      content: <div className="times-index">
        {issues.map(it => <button key={it.issueNo} type="button" onClick={() => select(it.issueNo)}
          aria-current={issue.issueNo === it.issueNo ? 'page' : undefined}>
          <Art path={getSpriteAssetPath(it.featuredSpeciesId)} />
          <span>第 {it.issueNo} 期{it.issueNo === currentIssueNo && ' · 本期'}<b>{it.headline}</b></span>
        </button>)}
      </div>,
    } : undefined}>
    <div ref={paper} className="times-paper">
      <header>
        <span><Art path={art('fleur')} />第 {issue.issueNo} 期</span>
        <h2>趣丸时报</h2>
        <span><Art path={art('fleur')} />{current ? '本周小明星' : '往期小明星'}</span>
      </header>
      <button type="button" className="times-archive" disabled={catching} onClick={() => setArchive(true)}>
        <Art path={art('archive')} />往期合订本
      </button>
      {!current && <button type="button" className="times-current" onClick={() => select(currentIssueNo)}>回到本期</button>}
      <div key={issue.issueNo + '-' + page} className="times-leaf" data-page={page}>
        {page === 1 ? <>
          <div className="times-star" data-teased={hidden}>
            {canTease
              ? <button type="button" disabled={blocked} aria-label={'逗一逗小明星，' + issue.starName}
                  onClick={e => { if (e.detail < 2) onTease(); }}><Art path={cover} alt={speciesName} /></button>
              : <Art path={cover} alt={speciesName} />}
            {[[37, 50, 18], [95, 64, 17], [93, 59, 9], [16, 20, 14]].map(([x, y, size]) =>
              <Sparkle key={x} className="sc-glint" aria-hidden size={size} style={{ left: x + '%', top: y + '%' }} />)}
          </div>
          {caught && <div className="times-photo">
            <Art path="./assets/v2/story/stamp_done_cream.png" />
            {partnerSrc && <Art path={partnerSrc} />}
            <Art path={speciesSrc} alt={speciesName} />
            <strong>已收服 · 合影留念</strong>
          </div>}
          <div className="times-headline">
            <h3>{issue.headline}</h3>
            {current && blocked && !caught ? quota : <p role="status">{hint}</p>}
          </div>
          <Trail active={hidden} />
        </> : <>
          <article className="times-news">
            <h3>本周关注</h3>
            <strong>{issue.headline}</strong>
            <p>{issue.subHeadline}</p>
            {issue.newsItems.map(item => <p key={item}>{item}</p>)}
          </article>
          {hidden && <button type="button" className="times-catch" disabled={blocked || catching}
            aria-label={'扑抓' + speciesName} onClick={e => { if (e.detail < 2) onCatch(); }}>
            <span><Art path={cover} alt={speciesName} /></span>
            <b>{catching ? '扑抓中…' : '扑抓！免费带走'}</b>
          </button>}
          <div className="times-caption">
            <strong>{issue.starName}{speciesName !== issue.starName && `（${speciesName}）`}</strong>
            {hidden && blocked ? quota : <p>{!current ? '往期珍藏 · 只读' : caught ? '本周小明星已收服' : issue.catchHint}</p>}
          </div>
        </>}
        <button type="button" className="times-curl" disabled={catching} aria-label={page === 1 ? '翻页，阅读本周关注' : '翻回头版'}
          onClick={e => { if (e.detail < 2) onPage(page === 1 ? 2 : 1); }}>
          <Art path={art('curl')} />
          <Sparkle className="sc-glint" aria-hidden size={23} /><Sparkle className="sc-glint" aria-hidden size={13} />
        </button>
      </div>
    </div>
  </Scene>;
}
