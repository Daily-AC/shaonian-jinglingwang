import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type ChangelogSectionKind = 'added' | 'fixed' | 'improved';

export interface ChangelogSection {
  kind: ChangelogSectionKind;
  label: string;
  items: string[];
}

export interface ChangelogRelease {
  version: string;
  date: string;
  title: string;
  intro?: string;
  summary: string[];
  sections: ChangelogSection[];
}

export interface ChangelogDocument {
  baseUrl: string;
  latestVersion: string | null;
  updatedAt: string | null;
  releases: ChangelogRelease[];
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let cachedPath = '';
let cachedMtimeMs = -1;
let cachedDoc: ChangelogDocument | null = null;
let cachedHtml = '';

function resolveChangelogPath(customPath?: string): string | null {
  const candidates = [
    customPath,
    path.resolve(process.cwd(), 'releases/changelog.json'),
    path.resolve(__dirname, '../releases/changelog.json'),
    path.resolve(__dirname, '../../releases/changelog.json'),
    path.resolve(__dirname, '../../../releases/changelog.json'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function normalizeSection(raw: unknown): ChangelogSection | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const kind: ChangelogSectionKind =
    obj.kind === 'added' || obj.kind === 'fixed' || obj.kind === 'improved' ? obj.kind : 'improved';
  const defaultLabel = kind === 'added' ? '新增' : kind === 'fixed' ? '修复' : '优化';
  const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : defaultLabel;
  const items = Array.isArray(obj.items)
    ? obj.items.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    : [];
  if (items.length === 0) return null;
  return { kind, label, items };
}

function normalizeRelease(raw: unknown): ChangelogRelease | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const version = typeof obj.version === 'string' ? obj.version.trim() : '';
  const date = typeof obj.date === 'string' ? obj.date.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!version || !title) return null;
  const intro = typeof obj.intro === 'string' && obj.intro.trim() ? obj.intro.trim() : undefined;
  const summary = Array.isArray(obj.summary)
    ? obj.summary.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    : [];
  const sections = Array.isArray(obj.sections)
    ? obj.sections.map(normalizeSection).filter((s): s is ChangelogSection => s !== null)
    : [];
  return { version, date, title, intro, summary, sections };
}

export function loadChangelog(customPath?: string): ChangelogDocument {
  const filePath = resolveChangelogPath(customPath);
  if (!filePath) {
    return { baseUrl: 'https://snjlw.z10.dev', latestVersion: null, updatedAt: null, releases: [] };
  }
  try {
    const stat = fs.statSync(filePath);
    if (cachedDoc && cachedPath === filePath && cachedMtimeMs === stat.mtimeMs) {
      return cachedDoc;
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    const baseUrl =
      typeof raw.baseUrl === 'string' && /^https?:\/\//.test(raw.baseUrl)
        ? raw.baseUrl.replace(/\/+$/, '')
        : 'https://snjlw.z10.dev';
    const releases = Array.isArray(raw.releases)
      ? raw.releases.map(normalizeRelease).filter((r): r is ChangelogRelease => r !== null)
      : [];
    const doc: ChangelogDocument = {
      baseUrl,
      latestVersion: releases[0]?.version ?? null,
      updatedAt: releases[0]?.date ?? null,
      releases,
    };
    cachedPath = filePath;
    cachedMtimeMs = stat.mtimeMs;
    cachedDoc = doc;
    cachedHtml = '';
    return doc;
  } catch {
    return { baseUrl: 'https://snjlw.z10.dev', latestVersion: null, updatedAt: null, releases: [] };
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderUpdatesHtml(customPath?: string): string {
  const doc = loadChangelog(customPath);
  if (cachedHtml && cachedDoc === doc) return cachedHtml;

  const navLinks = doc.releases
    .map(
      (r, idx) =>
        `<a class="ver-pill${idx === 0 ? ' is-latest' : ''}" href="#${escapeHtml(r.version)}">${escapeHtml(r.version)}${idx === 0 ? '<em>最新</em>' : ''}</a>`,
    )
    .join('');

  const cards =
    doc.releases.length === 0
      ? `<section class="card empty"><h2>暂时还没有更新公告</h2><p>新的冒险进展会第一时间同步在这里。</p></section>`
      : doc.releases
          .map((rel, idx) => {
            const summaryHtml =
              rel.summary.length > 0
                ? `<div class="summary-box"><div class="summary-label">本版速览</div><ul>${rel.summary
                    .map((s) => `<li>${escapeHtml(s)}</li>`)
                    .join('')}</ul></div>`
                : '';
            const sectionsHtml = rel.sections
              .map(
                (sec) =>
                  `<div class="sec-group"><div class="sec-head"><span class="tag tag-${escapeHtml(sec.kind)}">${escapeHtml(sec.label)}</span></div><ul class="detail-list">${sec.items
                    .map((item) => `<li>${escapeHtml(item)}</li>`)
                    .join('')}</ul></div>`,
              )
              .join('');

            return `<article class="card" id="${escapeHtml(rel.version)}">
  <header class="card-head">
    <div class="meta-row">
      <span class="ver-badge${idx === 0 ? ' is-latest' : ''}">${escapeHtml(rel.version)}</span>
      ${idx === 0 ? '<span class="latest-chip">最新版本</span>' : ''}
      <time class="rel-date" datetime="${escapeHtml(rel.date)}">${escapeHtml(rel.date)}</time>
      <a class="anchor-link" href="#${escapeHtml(rel.version)}" aria-label="定位到 ${escapeHtml(rel.version)}">#</a>
    </div>
    <h2>${escapeHtml(rel.title)}</h2>
    ${rel.intro ? `<p class="intro">${escapeHtml(rel.intro)}</p>` : ''}
  </header>
  ${summaryHtml}
  <div class="sections">${sectionsHtml}</div>
</article>`;
          })
          .join('\n');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>更新公告 · 少年精灵王</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Ccircle cx='32' cy='32' r='29' fill='%23FFFFFF' stroke='%2324120B' stroke-width='5'/%3E%3Cpath d='M3 32A29 29 0 0 1 61 32Z' fill='%23E62B2B' stroke='%2324120B' stroke-width='5'/%3E%3Crect x='3' y='28' width='58' height='8' fill='%2324120B'/%3E%3Cpolygon points='32,18 45,42 19,42' fill='%23F7C948' stroke='%2324120B' stroke-width='4' stroke-linejoin='round'/%3E%3Cpolygon points='32,24 39,38 25,38' fill='%23FFF2A8'/%3E%3C/svg%3E" />
  <meta name="description" content="《少年精灵王》趣丸岛版本更新公告与详细改动记录" />
  <style>
    :root {
      --sky-top: #2f8cd8;
      --sky-mid: #6ec4f5;
      --cream-bg: #f6ead0;
      --paper: #fffaf0;
      --paper-soft: #fdf2d6;
      --wood: #5b250d;
      --wood-mid: #7a3818;
      --gold: #f2b431;
      --gold-deep: #c97c0c;
      --ink: #34180b;
      --ink-muted: #6c4a32;
      --line: #e4c996;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      color: var(--ink);
      background:
        radial-gradient(circle at 18% 0%, rgba(255, 245, 200, 0.72), transparent 44%),
        linear-gradient(180deg, #e7f5fe 0%, var(--cream-bg) 260px, #efe0bf 100%);
      min-height: 100vh;
      line-height: 1.65;
    }
    .hero {
      background: linear-gradient(180deg, var(--sky-top) 0%, var(--sky-mid) 78%, #8fd7fb 100%);
      border-bottom: 4px solid var(--wood);
      box-shadow: 0 4px 0 rgba(242, 180, 49, 0.75), 0 10px 24px rgba(52, 24, 11, 0.14);
      color: #fff;
      padding: 26px 18px 24px;
    }
    .hero-inner {
      max-width: 760px;
      margin: 0 auto;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
    }
    .brand {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .eyebrow {
      display: inline-block;
      align-self: flex-start;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 0.06em;
      padding: 2px 10px;
      border-radius: 999px;
      background: rgba(91, 37, 13, 0.85);
      color: #ffe680;
      border: 1.5px solid #ffd15c;
    }
    h1 {
      margin: 2px 0 0;
      font-size: clamp(24px, 4.5vw, 34px);
      font-weight: 900;
      letter-spacing: 0.03em;
      color: #fffbe6;
      text-shadow: 0 2px 0 #421806, 0 4px 12px rgba(26, 56, 92, 0.38);
      line-height: 1.2;
    }
    .subtitle {
      margin: 0;
      font-size: 14px;
      color: #f0f9ff;
      text-shadow: 0 1px 2px rgba(15, 42, 74, 0.45);
      font-weight: 600;
    }
    .play-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 10px 20px;
      border-radius: 999px;
      text-decoration: none;
      font-weight: 900;
      font-size: 15px;
      color: #421806;
      background: linear-gradient(180deg, #fff199 0%, #f8c033 56%, #e39512 100%);
      border: 2.5px solid #4d1e09;
      box-shadow: inset 0 2px 0 rgba(255, 255, 255, 0.72), 0 3px 0 #4d1e09;
      transition: transform 0.12s ease;
    }
    .play-btn:hover { transform: translateY(-1px); }
    .play-btn:active { transform: translateY(1px); }
    .wrap {
      max-width: 760px;
      margin: 0 auto;
      padding: 20px 16px 48px;
    }
    .ver-nav {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-bottom: 18px;
    }
    .ver-nav-label {
      font-size: 13px;
      font-weight: 800;
      color: var(--ink-muted);
      margin-right: 2px;
    }
    .ver-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 12px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 800;
      text-decoration: none;
      color: var(--wood);
      background: var(--paper);
      border: 1.5px solid #d2aa67;
      box-shadow: 0 1px 0 rgba(91, 37, 13, 0.14);
    }
    .ver-pill.is-latest {
      background: var(--wood);
      color: #ffe896;
      border-color: var(--wood);
    }
    .ver-pill em {
      font-style: normal;
      font-size: 11px;
      padding: 0 6px;
      border-radius: 999px;
      background: #f59e0b;
      color: #3b1404;
      line-height: 1.5;
    }
    .card {
      background: var(--paper);
      border: 2.5px solid var(--wood-mid);
      border-radius: 16px;
      padding: 20px 22px 22px;
      margin-bottom: 18px;
      box-shadow: 0 4px 0 rgba(122, 56, 24, 0.18), inset 0 1px 0 #ffffff;
      scroll-margin-top: 18px;
    }
    .card:target {
      border-color: var(--gold-deep);
      box-shadow: 0 0 0 4px rgba(242, 180, 49, 0.38), 0 6px 18px rgba(91, 37, 13, 0.14);
    }
    .card-head h2 {
      margin: 8px 0 4px;
      font-size: 21px;
      font-weight: 900;
      color: var(--wood);
      line-height: 1.3;
    }
    .meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .ver-badge {
      display: inline-block;
      padding: 2px 10px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 900;
      background: #ecd7ad;
      color: var(--wood);
      border: 1.5px solid #c59b52;
    }
    .ver-badge.is-latest {
      background: linear-gradient(180deg, #743114 0%, #4e1e0a 100%);
      color: #ffe57a;
      border-color: #441906;
    }
    .latest-chip {
      font-size: 11.5px;
      font-weight: 900;
      color: #7c2d12;
      background: #fde68a;
      border: 1px solid #f59e0b;
      border-radius: 999px;
      padding: 1px 9px;
    }
    .rel-date {
      font-size: 13px;
      font-weight: 700;
      color: var(--ink-muted);
    }
    .anchor-link {
      margin-left: auto;
      text-decoration: none;
      color: #a98153;
      font-weight: 900;
      font-size: 15px;
      padding: 0 6px;
      border-radius: 6px;
    }
    .anchor-link:hover {
      color: var(--wood);
      background: var(--paper-soft);
    }
    .intro {
      margin: 6px 0 0;
      font-size: 14.5px;
      color: var(--ink-muted);
    }
    .summary-box {
      margin-top: 14px;
      padding: 12px 15px;
      border-radius: 12px;
      background: var(--paper-soft);
      border: 1.5px solid var(--line);
    }
    .summary-label {
      font-size: 12px;
      font-weight: 900;
      color: #8a4b12;
      letter-spacing: 0.04em;
      margin-bottom: 4px;
    }
    .summary-box ul {
      margin: 0;
      padding-left: 18px;
      font-size: 14px;
      font-weight: 700;
      color: var(--ink);
    }
    .summary-box li + li { margin-top: 3px; }
    .sections {
      margin-top: 16px;
      display: flex;
      flex-direction: column;
      gap: 13px;
    }
    .sec-head { margin-bottom: 5px; }
    .tag {
      display: inline-block;
      font-size: 12px;
      font-weight: 900;
      padding: 2px 10px;
      border-radius: 999px;
      border: 1px solid transparent;
    }
    .tag-added {
      color: #14532d;
      background: #dcfce7;
      border-color: #86efac;
    }
    .tag-fixed {
      color: #9a3412;
      background: #ffedd5;
      border-color: #fdba74;
    }
    .tag-improved {
      color: #0c4a6e;
      background: #e0f2fe;
      border-color: #7dd3fc;
    }
    .detail-list {
      margin: 0;
      padding-left: 20px;
      font-size: 14.5px;
      color: #3f2111;
    }
    .detail-list li + li { margin-top: 5px; }
    .empty { text-align: center; padding: 36px 20px; }
    .foot {
      text-align: center;
      font-size: 13px;
      color: var(--ink-muted);
      margin-top: 26px;
      padding-top: 16px;
      border-top: 1px dashed #d7b882;
    }
    .foot a {
      color: var(--wood);
      font-weight: 800;
      text-underline-offset: 3px;
    }
    @media (max-width: 560px) {
      .hero { padding: 20px 14px 18px; }
      .card { padding: 16px 15px 18px; border-radius: 13px; }
      .card-head h2 { font-size: 18px; }
      .play-btn { width: 100%; justify-content: center; }
    }
  </style>
</head>
<body>
  <header class="hero">
    <div class="hero-inner">
      <div class="brand">
        <span class="eyebrow">趣丸岛物语 · 官方公告板</span>
        <h1>少年精灵王 · 更新公告</h1>
        <p class="subtitle">与游戏内公告板同步更新，遇到问题可在游戏顶部「意见信箱」附图留言</p>
      </div>
      <a class="play-btn" href="/">回到游戏 →</a>
    </div>
  </header>
  <main class="wrap">
    ${doc.releases.length > 0 ? `<nav class="ver-nav" aria-label="版本目录"><span class="ver-nav-label">快速跳转：</span>${navLinks}</nav>` : ''}
    ${cards}
    <footer class="foot">
      <span>共 ${doc.releases.length} 期更新记录 · </span>
      <a href="/">进入《少年精灵王》</a>
    </footer>
  </main>
</body>
</html>
`;

  cachedHtml = html;
  return html;
}
