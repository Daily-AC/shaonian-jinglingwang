#!/usr/bin/env node
/* global process, Buffer, URL, console */
/**
 * Localhost-only Visual Review & Spatial Box-Annotation Studio for 《少年精灵王》.
 * Zero npm dependencies; completely isolated from production server/ and dist/.
 *
 * Local notes only. Neither the graph nor saved annotations approve a build:
 *   local/review-annotations/index.json              (master summary index)
 *   local/review-annotations/nodes/<nodeId>.json     (per-screen boxes & notes, 1280x720 coords)
 *   local/review-annotations/snapshots/<nodeId>.jpg  (live-captured 16:9 screen thumbnails)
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
const CAPTURE_SCRIPT = path.join(__dirname, 'capture-snapshots.mjs');
const ASSET_REPORT_SCRIPT =
  process.env.ASSET_REPORT_SCRIPT ||
  path.join(os.homedir(), '.gemini/config/skills/create-game-assets/scripts/asset_report.py');

const STAGE_W = 1280;
const STAGE_H = 720;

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
const ANNOTATIONS_ROOT = path.join(PRIMARY_ROOT, 'local/review-annotations');
const ANNOTATIONS_NODES_DIR = path.join(ANNOTATIONS_ROOT, 'nodes');
const SNAPSHOTS_DIR = path.join(ANNOTATIONS_ROOT, 'snapshots');
const INDEX_PATH = path.join(ANNOTATIONS_ROOT, 'index.json');

const PORT = Number(process.env.PORT || 8799);
const BIND = process.env.BIND || '127.0.0.1';
const GAME_PREVIEW_URL = (process.env.GAME_PREVIEW_URL || 'http://127.0.0.1:8796').replace(/\/+$/, '');

const VALID_STATUSES = new Set(['pending', 'needs_fix', 'passed']);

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

function ensureDirs() {
  fs.mkdirSync(ANNOTATIONS_NODES_DIR, { recursive: true });
  fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function loadGraphRaw() {
  return JSON.parse(fs.readFileSync(GRAPH_PATH, 'utf8'));
}

function nodeAnnotationPath(nodeId) {
  const safe = nodeId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(ANNOTATIONS_NODES_DIR, `${safe}.json`);
}

function readNodeReview(nodeId) {
  const fp = nodeAnnotationPath(nodeId);
  try {
    if (!fs.existsSync(fp)) return null;
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // ignore corrupt single file
  }
  return null;
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function normalizeAnnotations(rawList) {
  if (!Array.isArray(rawList)) return [];
  const now = new Date().toISOString();
  const out = [];
  for (const item of rawList.slice(0, 60)) {
    if (!item || typeof item !== 'object') continue;
    const nr = item.normRect || {};
    const nx = clamp01(nr.x);
    const ny = clamp01(nr.y);
    const nw = Math.max(0.012, Math.min(1 - nx, clamp01(nr.w)));
    const nh = Math.max(0.015, Math.min(1 - ny, clamp01(nr.h)));
    const idx = out.length + 1;
    out.push({
      id: typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 64)
        : `ann_${Date.now()}_${idx}`,
      index: idx,
      comment: typeof item.comment === 'string' ? item.comment.slice(0, 2000) : '',
      resolved: Boolean(item.resolved),
      stageRect: {
        x: Math.round(nx * STAGE_W),
        y: Math.round(ny * STAGE_H),
        w: Math.max(8, Math.round(nw * STAGE_W)),
        h: Math.max(8, Math.round(nh * STAGE_H)),
      },
      normRect: {
        x: Number(nx.toFixed(4)),
        y: Number(ny.toFixed(4)),
        w: Number(nw.toFixed(4)),
        h: Number(nh.toFixed(4)),
      },
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
      updatedAt: now,
    });
  }
  return out;
}

function rebuildMasterIndex(graph) {
  ensureDirs();
  const entries = [];
  let totalBoxes = 0;
  let openBoxes = 0;
  let passedCount = 0;
  let needsFixCount = 0;
  let pendingCount = 0;

  for (const node of graph.nodes) {
    const saved = readNodeReview(node.id);
    const status = VALID_STATUSES.has(saved?.status) ? saved.status : 'pending';
    const generalNote = typeof saved?.generalNote === 'string' ? saved.generalNote.trim() : '';
    const annotations = Array.isArray(saved?.annotations) ? saved.annotations : [];
    const nodeOpenBoxes = annotations.filter((a) => !a.resolved).length;

    if (status === 'passed') passedCount += 1;
    else if (status === 'needs_fix') needsFixCount += 1;
    else pendingCount += 1;

    totalBoxes += annotations.length;
    openBoxes += nodeOpenBoxes;

    if (saved || status === 'needs_fix') {
      entries.push({
        nodeId: node.id,
        title: node.title,
        wave: node.wave,
        reviewNodeId: node.reviewNodeId,
        status,
        generalNote,
        boxCount: annotations.length,
        openBoxCount: nodeOpenBoxes,
        file: `local/review-annotations/nodes/${node.id}.json`,
        sourceFiles: node.sourceFiles || [],
        officialRefs: (node.officialRefs || []).map((r) => r.path),
        updatedAt: saved?.updatedAt || null,
      });
    }
  }

  const indexDoc = {
    schemaVersion: 2,
    scope: graph.meta.scope,
    stageResolution: { width: STAGE_W, height: STAGE_H },
    updatedAt: new Date().toISOString(),
    summary: {
      totalNodes: graph.nodes.length,
      passed: passedCount,
      needsFix: needsFixCount,
      pending: pendingCount,
      totalBoxes,
      openBoxes,
    },
    reviewedNodes: entries,
  };
  writeJsonAtomic(INDEX_PATH, indexDoc);
  return indexDoc;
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
        hasAlphaChannel: buf[25] === 4 || buf[25] === 6,
      };
    }
  } catch {
    // ignore
  }
  return { width: null, height: null, hasAlphaChannel: null };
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
      if (!ent.isFile() || !matcher.test(ent.name)) continue;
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

function getSnapshotInfo(nodeId) {
  const safe = nodeId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const jpgPath = path.join(SNAPSHOTS_DIR, `${safe}.jpg`);
  if (!fs.existsSync(jpgPath)) return { exists: false, url: null, mtimeMs: null };
  const stat = fs.statSync(jpgPath);
  return {
    exists: true,
    url: `/files/snapshots/${encodeURIComponent(safe + '.jpg')}?v=${Math.round(stat.mtimeMs)}`,
    mtimeMs: Math.round(stat.mtimeMs),
  };
}

function buildEnrichedGraph() {
  ensureDirs();
  const graph = loadGraphRaw();

  const enrichedNodes = graph.nodes.map((node) => {
    const saved = readNodeReview(node.id);
    const status = VALID_STATUSES.has(saved?.status) ? saved.status : 'pending';
    const annotations = Array.isArray(saved?.annotations) ? saved.annotations : [];
    const generalNote = typeof saved?.generalNote === 'string' ? saved.generalNote : '';

    const officialRefs = (node.officialRefs || []).map((ref) => {
      const relUnderResearch = ref.path.startsWith('research/') ? ref.path.slice('research/'.length) : ref.path;
      const absPath = path.join(RESEARCH_ROOT, relUnderResearch);
      return {
        label: ref.label,
        path: ref.path,
        exists: fs.existsSync(absPath),
        url: `/files/research/${relUnderResearch.split('/').map(encodeURIComponent).join('/')}`,
      };
    });

    const snap = getSnapshotInfo(node.id);
    const assets = resolveAssetPatterns(node.assetPatterns);
    const sourceFiles = (node.sourceFiles || []).map((sf) => ({
      path: sf,
      exists: fs.existsSync(path.join(WORKTREE_ROOT, sf)),
    }));

    return {
      ...node,
      status,
      generalNote,
      annotations,
      updatedAt: saved?.updatedAt || null,
      annotationFile: `local/review-annotations/nodes/${node.id}.json`,
      snapshotUrl: snap.url,
      snapshotExists: snap.exists,
      officialRefs,
      assets,
      sourceFiles,
    };
  });

  const summary = {
    total: enrichedNodes.length,
    passed: enrichedNodes.filter((n) => n.status === 'passed').length,
    needs_fix: enrichedNodes.filter((n) => n.status === 'needs_fix').length,
    pending: enrichedNodes.filter((n) => n.status === 'pending').length,
    annotatedNodes: enrichedNodes.filter((n) => n.annotations.length > 0 || n.generalNote.trim().length > 0).length,
    totalBoxes: enrichedNodes.reduce((acc, n) => acc + n.annotations.length, 0),
    openBoxes: enrichedNodes.reduce((acc, n) => acc + n.annotations.filter((a) => !a.resolved).length, 0),
    snapshotsReady: enrichedNodes.filter((n) => n.snapshotExists).length,
    edgeCount: graph.edges.length,
    brokenRefs: enrichedNodes.reduce((acc, n) => acc + n.officialRefs.filter((r) => !r.exists).length, 0),
  };

  return {
    meta: {
      ...graph.meta,
      gamePreviewUrl: GAME_PREVIEW_URL,
      stageWidth: STAGE_W,
      stageHeight: STAGE_H,
      annotationsDir: 'local/review-annotations',
      indexFile: 'local/review-annotations/index.json',
    },
    summary,
    waves: graph.waves,
    nodes: enrichedNodes,
    edges: graph.edges,
  };
}

function buildMarkdownBrief(graphData, scope = 'annotated') {
  const statusLabel = { passed: '已看', needs_fix: '需修改', pending: '待看' };
  let selected = graphData.nodes;
  if (scope === 'annotated') {
    selected = graphData.nodes.filter(
      (n) => n.status === 'needs_fix' || n.annotations.length > 0 || n.generalNote.trim().length > 0,
    );
  }
  const lines = [
    '# 少年精灵王 · 旧版页面批注',
    '',
    '这里记录旧版场景的人工标记。场景通过调试入口打开，可能使用示例档。批注不代表当前版本已验收，历史参考图需核实。',
    '',
    `- 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    `- 结构化数据目录：\`local/review-annotations/index.json\`（单页明细在 \`local/review-annotations/nodes/<id>.json\`）`,
    `- 基准舞台坐标系：\`1280×720\``,
    `- 人工标记已看  ${graphData.summary.passed}/${graphData.summary.total} · 需修改 ${graphData.summary.needs_fix} · 未解决框选批注 ${graphData.summary.openBoxes} 处`,
    '',
  ];
  if (selected.length === 0) {
    lines.push('当前还没有任何框选批注或标为「需修改」的页面。');
    return lines.join('\n');
  }
  for (const n of selected) {
    lines.push(`## [分组 ${n.wave}] ${n.title} (\`${n.id}\`) — ${statusLabel[n.status] || n.status}`);
    lines.push(`- 批注文件：\`${n.annotationFile}\` · 场景直达：\`?reviewNode=${n.reviewNodeId}\``);
    if (n.generalNote.trim()) {
      lines.push(`- 整页批注：${n.generalNote.trim()}`);
    }
    if (n.annotations.length > 0) {
      lines.push('- 框选定位批注（1280×720 坐标）：');
      for (const a of n.annotations) {
        const mark = a.resolved ? '[已解决]' : '[待修改]';
        const r = a.stageRect;
        lines.push(`  - #${a.index} ${mark} \`x=${r.x}, y=${r.y}, w=${r.w}, h=${r.h}\`：${a.comment || '（未填文字）'}`);
      }
    }
    if (n.officialRefs.length > 0) {
      lines.push(`- 待核对参考图：${n.officialRefs.map((r) => `\`${r.path}\``).join(', ')}`);
    }
    if (n.sourceFiles.length > 0) {
      lines.push(`- 关联源码：${n.sourceFiles.map((s) => `\`${s.path}\``).join(', ')}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function runAssetReportForNode(node) {
  return new Promise((resolve) => {
    const pngAssets = (node.assets || []).filter((a) => a.ext === '.png');
    const totalCount = pngAssets.length;
    const skipped = error => resolve({ok: false, checkedCount: 0, totalCount, error});
    if (!totalCount) return skipped('未检查，当前页没有独立 PNG');
    if (!fs.existsSync(ASSET_REPORT_SCRIPT)) return skipped('未检查，找不到透明通道检查工具');
    const absFiles = pngAssets.slice(0, 40).map(a => path.join(WORKTREE_ROOT, a.relPath));
    execFile(
      'python3',
      [ASSET_REPORT_SCRIPT, '--require-alpha', '--json', ...absFiles],
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        try {
          const { ok, assets } = JSON.parse(stdout);
          if (!Array.isArray(assets) || assets.length !== absFiles.length ||
              assets.some((a, i) => a.path !== absFiles[i] || !Array.isArray(a.problems))) {
            return skipped('未检查，透明通道报告与文件不符');
          }
          const failed = assets.filter(a => a.problems.length > 0).length;
          if (!failed && (err || ok !== true)) return skipped('未检查，工具未正常完成');
          resolve({
            ok: !failed && absFiles.length === totalCount,
            totalCount, checkedCount: absFiles.length, failed,
          });
        } catch {
          skipped('未检查，透明通道报告不可用');
        }
      },
    );
  });
}

let captureInFlight = false;
function captureSingleSnapshot(nodeId) {
  return new Promise((resolve, reject) => {
    if (captureInFlight) {
      reject(new Error('已有截图任务正在运行，请稍候'));
      return;
    }
    captureInFlight = true;
    execFile(
      process.execPath,
      [CAPTURE_SCRIPT, '--only', nodeId],
      {
        cwd: WORKTREE_ROOT,
        env: { ...process.env, GAME_PREVIEW_URL },
        timeout: 45000,
      },
      (err, stdout, stderr) => {
        captureInFlight = false;
        if (err) {
          reject(new Error((stderr || stdout || err.message).trim()));
          return;
        }
        resolve(getSnapshotInfo(nodeId));
      },
    );
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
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
      if (total > 512 * 1024) {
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

ensureDirs();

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
      annotationsRoot: ANNOTATIONS_ROOT,
      snapshotsDir: SNAPSHOTS_DIR,
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/graph') {
    sendJson(res, 200, buildEnrichedGraph());
    return;
  }

  if (req.method === 'GET' && pathname === '/api/export-brief') {
    const scope = url.searchParams.get('scope') || 'annotated';
    const md = buildMarkdownBrief(buildEnrichedGraph(), scope);
    sendJson(res, 200, { ok: true, scope, markdown: md });
    return;
  }

  if (req.method === 'POST' && pathname.startsWith('/api/review/')) {
    const nodeId = decodeURIComponent(pathname.slice('/api/review/'.length));
    const graph = loadGraphRaw();
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) {
      sendJson(res, 404, { ok: false, error: 'Unknown nodeId' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const prev = readNodeReview(nodeId) || {};
      const status = VALID_STATUSES.has(body.status)
        ? body.status
        : VALID_STATUSES.has(prev.status)
          ? prev.status
          : 'pending';
      const generalNote =
        typeof body.generalNote === 'string'
          ? body.generalNote.slice(0, 4000)
          : typeof prev.generalNote === 'string'
            ? prev.generalNote
            : '';
      const annotations =
        Array.isArray(body.annotations)
          ? normalizeAnnotations(body.annotations)
          : Array.isArray(prev.annotations)
            ? normalizeAnnotations(prev.annotations)
            : [];

      const doc = {
        schemaVersion: 2,
        nodeId: node.id,
        title: node.title,
        wave: node.wave,
        reviewNodeId: node.reviewNodeId,
        status,
        generalNote,
        sourceFiles: node.sourceFiles || [],
        officialRefs: (node.officialRefs || []).map((r) => r.path),
        annotations,
        updatedAt: new Date().toISOString(),
      };
      writeJsonAtomic(nodeAnnotationPath(nodeId), doc);
      const indexDoc = rebuildMasterIndex(graph);
      sendJson(res, 200, {
        ok: true,
        nodeId,
        review: doc,
        annotationFile: `local/review-annotations/nodes/${node.id}.json`,
        summary: indexDoc.summary,
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err?.message || 'Invalid JSON' });
    }
    return;
  }

  if (req.method === 'POST' && pathname.startsWith('/api/snapshot/')) {
    const nodeId = decodeURIComponent(pathname.slice('/api/snapshot/'.length));
    const graph = loadGraphRaw();
    if (!graph.nodes.some((n) => n.id === nodeId)) {
      sendJson(res, 404, { ok: false, error: 'Unknown nodeId' });
      return;
    }
    try {
      const snap = await captureSingleSnapshot(nodeId);
      sendJson(res, 200, { ok: true, nodeId, snapshotUrl: snap.url });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'Snapshot capture failed' });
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

  if (req.method === 'GET' && pathname.startsWith('/files/snapshots/')) {
    serveStaticFile(res, SNAPSHOTS_DIR, pathname.slice('/files/snapshots/'.length), 'no-store');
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
  console.log(`[review-studio] annotations dir: ${ANNOTATIONS_ROOT}`);
});
