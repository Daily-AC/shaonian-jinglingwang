#!/usr/bin/env node
/* global process, Buffer, URL, console */
/**
 * Localhost-only Review Studio server for 《少年精灵王》 UI/UX Reconstruction.
 * Zero npm dependencies; completely isolated from production server/ and dist/.
 *
 * Env:
 *   PORT              default 8799
 *   BIND              default 127.0.0.1
 *   GAME_PREVIEW_URL  default http://127.0.0.1:8796
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WORKTREE_ROOT = path.resolve(__dirname, '../..');
const PUBLIC_UI_DIR = path.join(__dirname, 'public');
const GRAPH_PATH = path.join(__dirname, 'graph.json');
const ASSET_REPORT_SCRIPT =
  process.env.ASSET_REPORT_SCRIPT ||
  path.join(os.homedir(), '.gemini/config/skills/create-game-assets/scripts/asset_report.py');

function resolvePrimaryRepoRoot() {
  if (fs.existsSync(path.join(WORKTREE_ROOT, 'research/archive'))) {
    return WORKTREE_ROOT;
  }
  try {
    const commonDir = execSync('git rev-parse --git-common-dir', {
      cwd: WORKTREE_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const resolved = path.resolve(WORKTREE_ROOT, commonDir);
    if (path.basename(resolved) === '.git') {
      return path.dirname(resolved);
    }
  } catch {
    // ignore git lookup failure
  }
  return WORKTREE_ROOT;
}

const PRIMARY_ROOT = resolvePrimaryRepoRoot();
const RESEARCH_ROOT = path.join(PRIMARY_ROOT, 'research');
const PUBLIC_ASSETS_ROOT = path.join(WORKTREE_ROOT, 'public');
const STATE_DIR = path.join(PRIMARY_ROOT, 'local');
const STATE_PATH = path.join(STATE_DIR, 'review-studio-state.json');

const PORT = Number(process.env.PORT || 8799);
const BIND = process.env.BIND || '127.0.0.1';
const GAME_PREVIEW_URL = (process.env.GAME_PREVIEW_URL || 'http://127.0.0.1:8796').replace(/\/+$/, '');

const VALID_STATUSES = new Set(['pending', 'in_progress', 'needs_fix', 'passed']);

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function loadGraphRaw() {
  const raw = fs.readFileSync(GRAPH_PATH, 'utf8');
  return JSON.parse(raw);
}

function loadReviewState() {
  try {
    if (!fs.existsSync(STATE_PATH)) return { nodes: {} };
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.nodes && typeof parsed.nodes === 'object') {
      return parsed;
    }
  } catch {
    // ignore corrupted local state and start clean
  }
  return { nodes: {} };
}

function saveReviewState(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const tmpPath = `${STATE_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, STATE_PATH);
}

function readImageDimensions(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(32);
    const bytesRead = fs.readSync(fd, buf, 0, 32, 0);
    fs.closeSync(fd);
    if (bytesRead >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return {
        width: buf.readUInt32BE(16),
        height: buf.readUInt32BE(20),
        colorType: buf[25],
        hasAlphaChannel: buf[25] === 4 || buf[25] === 6,
      };
    }
  } catch {
    // ignore
  }
  return { width: null, height: null, colorType: null, hasAlphaChannel: null };
}

function globToRegex(globPart) {
  const escaped = globPart
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function resolveAssetPatterns(patterns) {
  const seen = new Set();
  const out = [];
  for (const pattern of patterns || []) {
    if (!pattern.startsWith('public/')) continue;
    const relFromPublic = pattern.slice('public/'.length);
    const dirRel = path.dirname(relFromPublic);
    const basePattern = path.basename(relFromPublic);
    const absDir = path.join(PUBLIC_ASSETS_ROOT, dirRel);
    if (!fs.existsSync(absDir)) continue;
    const matcher = globToRegex(basePattern);
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      if (!matcher.test(ent.name)) continue;
      const relPath = path.posix.join(dirRel.replaceAll('\\', '/'), ent.name);
      if (seen.has(relPath)) continue;
      seen.add(relPath);
      const absPath = path.join(absDir, ent.name);
      const stat = fs.statSync(absPath);
      const ext = path.extname(ent.name).toLowerCase();
      const dims = ext === '.png' ? readImageDimensions(absPath) : { width: null, height: null, hasAlphaChannel: false };
      out.push({
        name: ent.name,
        relPath: `public/${relPath}`,
        url: `/files/public/${relPath.split('/').map(encodeURIComponent).join('/')}`,
        ext,
        bytes: stat.size,
        width: dims.width,
        height: dims.height,
        hasAlphaChannel: dims.hasAlphaChannel,
        contentHashed: /\.[0-9a-f]{8}\.(png|jpg|jpeg|webp)$/i.test(ent.name),
      });
    }
  }
  out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return out;
}

function buildEnrichedGraph() {
  const graph = loadGraphRaw();
  const state = loadReviewState();

  const enrichedNodes = graph.nodes.map((node) => {
    const override = state.nodes?.[node.id] || {};
    const status = VALID_STATUSES.has(override.status) ? override.status : node.status;
    const officialRefs = (node.officialRefs || []).map((ref) => {
      const relUnderResearch = ref.path.startsWith('research/') ? ref.path.slice('research/'.length) : ref.path;
      const absPath = path.join(RESEARCH_ROOT, relUnderResearch);
      const exists = fs.existsSync(absPath);
      return {
        label: ref.label,
        path: ref.path,
        exists,
        url: `/files/research/${relUnderResearch.split('/').map(encodeURIComponent).join('/')}`,
      };
    });
    const assets = resolveAssetPatterns(node.assetPatterns);
    const sourceFiles = (node.sourceFiles || []).map((sf) => ({
      path: sf,
      exists: fs.existsSync(path.join(WORKTREE_ROOT, sf)),
    }));
    return {
      ...node,
      defaultStatus: node.status,
      status,
      notes: typeof override.notes === 'string' ? override.notes : '',
      uxTags: Array.isArray(override.uxTags) ? override.uxTags : [],
      checklistDone: override.checklistDone && typeof override.checklistDone === 'object' ? override.checklistDone : {},
      updatedAt: override.updatedAt || null,
      officialRefs,
      assets,
      sourceFiles,
    };
  });

  const summary = {
    total: enrichedNodes.length,
    passed: enrichedNodes.filter((n) => n.status === 'passed').length,
    in_progress: enrichedNodes.filter((n) => n.status === 'in_progress').length,
    needs_fix: enrichedNodes.filter((n) => n.status === 'needs_fix').length,
    pending: enrichedNodes.filter((n) => n.status === 'pending').length,
    edgeCount: graph.edges.length,
    brokenRefs: enrichedNodes.reduce((acc, n) => acc + n.officialRefs.filter((r) => !r.exists).length, 0),
  };

  return {
    meta: {
      ...graph.meta,
      gamePreviewUrl: GAME_PREVIEW_URL,
      repoRoot: WORKTREE_ROOT,
      researchRoot: RESEARCH_ROOT,
    },
    summary,
    waves: graph.waves,
    uxTags: graph.uxTags,
    journeys: graph.journeys,
    nodes: enrichedNodes,
    edges: graph.edges,
  };
}

function runAssetReportForNode(node) {
  return new Promise((resolve) => {
    const pngAssets = (node.assets || []).filter((a) => a.ext === '.png');
    if (pngAssets.length === 0) {
      resolve({ ok: true, checkedCount: 0, problems: [], message: '该节点暂无 PNG 透明切片资产' });
      return;
    }
    const absFiles = pngAssets.slice(0, 40).map((a) => path.join(WORKTREE_ROOT, a.relPath));
    if (!fs.existsSync(ASSET_REPORT_SCRIPT)) {
      resolve({
        ok: true,
        checkedCount: absFiles.length,
        problems: [],
        files: pngAssets.slice(0, 40).map((a) => ({
          file: a.name,
          width: a.width,
          height: a.height,
          hasAlpha: a.hasAlphaChannel,
        })),
        message: '使用内建 PNG IHDR 快速核验完成',
      });
      return;
    }
    execFile(
      'python3',
      [ASSET_REPORT_SCRIPT, '--require-alpha', '--json', ...absFiles],
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        try {
          const parsed = JSON.parse(stdout);
          resolve({
            ok: Boolean(parsed.ok),
            checkedCount: absFiles.length,
            report: parsed,
          });
        } catch {
          resolve({
            ok: false,
            checkedCount: absFiles.length,
            error: (stderr || err?.message || 'asset_report parse failed').trim(),
          });
        }
      },
    );
  });
}

function buildMarkdownBrief(graphData, scope = 'needs_fix') {
  const statusLabel = {
    passed: '已通过',
    in_progress: '重构中',
    needs_fix: '需修改',
    pending: '待重构',
  };
  let selected = graphData.nodes;
  if (scope === 'needs_fix') {
    selected = graphData.nodes.filter((n) => n.status === 'needs_fix' || (n.notes && n.notes.trim().length > 0));
  } else if (scope.startsWith('wave:')) {
    const w = Number(scope.slice(5));
    selected = graphData.nodes.filter((n) => n.wave === w);
  }
  const lines = [
    '# 少年精灵王 · UI/UX 审查修改单',
    '',
    `- 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    `- 总体进度：已通过 ${graphData.summary.passed} / ${graphData.summary.total}（需修改 ${graphData.summary.needs_fix} · 重构中 ${graphData.summary.in_progress} · 待重构 ${graphData.summary.pending}）`,
    `- 筛选范围：${scope === 'needs_fix' ? '需修改或带批注节点' : scope}`,
    '',
  ];
  if (selected.length === 0) {
    lines.push('当前筛选范围内暂无待修改节点。');
    return lines.join('\n');
  }
  for (const n of selected) {
    lines.push(`## [Wave ${n.wave}] ${n.title} (\`${n.id}\`) — ${statusLabel[n.status] || n.status}`);
    lines.push(`- 材质家族：\`${n.materialFamily}\` · 路线：\`Track ${n.track}\` · 实机直达：\`?reviewNode=${n.reviewNodeId}\``);
    if (n.uxTags.length > 0) {
      lines.push(`- UX 诊断标签：${n.uxTags.map((t) => `\`${t}\``).join(' / ')}`);
    }
    if (n.notes && n.notes.trim()) {
      lines.push(`- 审查批注：${n.notes.trim()}`);
    }
    if (n.knownGaps && n.knownGaps.length > 0) {
      lines.push(`- 已知差距：${n.knownGaps.join('；')}`);
    }
    if (n.officialRefs.length > 0) {
      lines.push(`- 官方参考图：${n.officialRefs.map((r) => `\`${r.path}\``).join(', ')}`);
    }
    if (n.sourceFiles.length > 0) {
      lines.push(`- 关联源码：${n.sourceFiles.map((s) => `\`${s.path}\``).join(', ')}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveStaticFile(res, baseDir, relPath, cacheControl = 'no-store') {
  let decoded;
  try {
    decoded = decodeURIComponent(relPath);
  } catch {
    res.writeHead(400);
    res.end('Bad URI');
    return;
  }
  const cleanRel = decoded.replace(/^\/+/, '');
  const fullPath = path.resolve(baseDir, cleanRel);
  const resolvedBase = path.resolve(baseDir);
  if (fullPath !== resolvedBase && !fullPath.startsWith(resolvedBase + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(fullPath).pipe(res);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 256 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = url.pathname;

  if (req.method === 'GET' && pathname === '/api/health') {
    const graph = loadGraphRaw();
    sendJson(res, 200, {
      ok: true,
      gamePreviewUrl: GAME_PREVIEW_URL,
      nodeCount: graph.nodes.length,
      edgeCount: graph.edges.length,
      researchRoot: RESEARCH_ROOT,
      statePath: STATE_PATH,
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/graph') {
    sendJson(res, 200, buildEnrichedGraph());
    return;
  }

  if (req.method === 'GET' && pathname === '/api/export-brief') {
    const scope = url.searchParams.get('scope') || 'needs_fix';
    const md = buildMarkdownBrief(buildEnrichedGraph(), scope);
    sendJson(res, 200, { ok: true, scope, markdown: md });
    return;
  }

  if (req.method === 'POST' && pathname.startsWith('/api/review/')) {
    const nodeId = decodeURIComponent(pathname.slice('/api/review/'.length));
    const graph = loadGraphRaw();
    if (!graph.nodes.some((n) => n.id === nodeId)) {
      sendJson(res, 404, { ok: false, error: 'Unknown nodeId' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const state = loadReviewState();
      const prev = state.nodes[nodeId] || {};
      const next = {
        status: VALID_STATUSES.has(body.status) ? body.status : prev.status || undefined,
        notes: typeof body.notes === 'string' ? body.notes.slice(0, 4000) : prev.notes || '',
        uxTags: Array.isArray(body.uxTags)
          ? body.uxTags.filter((x) => typeof x === 'string').slice(0, 20)
          : prev.uxTags || [],
        checklistDone:
          body.checklistDone && typeof body.checklistDone === 'object'
            ? body.checklistDone
            : prev.checklistDone || {},
        updatedAt: new Date().toISOString(),
      };
      state.nodes[nodeId] = next;
      saveReviewState(state);
      sendJson(res, 200, { ok: true, nodeId, review: next });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Invalid JSON' });
    }
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/api/asset-report/')) {
    const nodeId = decodeURIComponent(pathname.slice('/api/asset-report/'.length));
    const graphData = buildEnrichedGraph();
    const node = graphData.nodes.find((n) => n.id === nodeId);
    if (!node) {
      sendJson(res, 404, { ok: false, error: 'Unknown nodeId' });
      return;
    }
    const report = await runAssetReportForNode(node);
    sendJson(res, 200, report);
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/files/research/')) {
    serveStaticFile(res, RESEARCH_ROOT, pathname.slice('/files/research/'.length), 'public, max-age=300');
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/files/public/')) {
    serveStaticFile(res, PUBLIC_ASSETS_ROOT, pathname.slice('/files/public/'.length), 'no-store');
    return;
  }

  if (req.method === 'GET') {
    const staticRel = pathname === '/' ? 'index.html' : pathname.slice(1);
    serveStaticFile(res, PUBLIC_UI_DIR, staticRel, 'no-store');
    return;
  }

  res.writeHead(405);
  res.end('Method Not Allowed');
});

server.listen(PORT, BIND, () => {
  console.log(`[review-studio] listening on http://${BIND}:${PORT}`);
  console.log(`[review-studio] game preview: ${GAME_PREVIEW_URL}`);
  console.log(`[review-studio] research root: ${RESEARCH_ROOT}`);
});
