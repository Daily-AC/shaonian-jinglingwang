/* global document, window, navigator, fetch, localStorage, setTimeout, clearTimeout, CSS, Blob, URL, console */
const CARD_W = 256;
const CARD_H = 178; // 144 thumb + 34 footer
const LANE_PAD_X = 16;
const LANE_PAD_TOP = 46;
const LANE_PAD_BOTTOM = 18;
const NODE_GAP_X = 16;
const NODE_GAP_Y = 16;
const LANE_GAP_X = 76;
const STAGE_PAD_TOP = 60;
const STAGE_PAD = 28;
const MAX_SINGLE_COL_ROWS = 9;
const STAGE_W = 1280;
const STAGE_H = 720;

const state = {
  graph: null,
  nodeMap: new Map(),
  positions: new Map(),
  stageWidth: 2600,
  stageHeight: 1600,
  filterMode: 'all', // all | annotated | needs_fix
  searchQuery: '',
  hoveredId: null,
  panX: 20,
  panY: 12,
  scale: 0.68,

  // Focus modal state
  focusNodeId: null,
  mode: 'interact', // interact | annotate
  showBoxes: true,
  showRef: false,
  activeRefIdx: 0,
  selectedBoxId: null,
  draftBox: null, // pending new box awaiting inline comment
  activeMatte: 'magenta',
  iframeLoadedOnce: false,
  saveTimer: null,
  toastTimer: null,
};

const el = {
  progressSummary: document.getElementById('progressSummary'),
  searchInput: document.getElementById('searchInput'),
  btnTheme: document.getElementById('btnTheme'),
  btnExportBrief: document.getElementById('btnExportBrief'),
  graphViewport: document.getElementById('graphViewport'),
  graphStage: document.getElementById('graphStage'),
  laneLayer: document.getElementById('laneLayer'),
  edgeLayer: document.getElementById('edgeLayer'),
  nodeLayer: document.getElementById('nodeLayer'),
  btnZoomOut: document.getElementById('btnZoomOut'),
  btnZoomIn: document.getElementById('btnZoomIn'),
  zoomReadout: document.getElementById('zoomReadout'),
  btnFitAll: document.getElementById('btnFitAll'),

  focusBackdrop: document.getElementById('focusBackdrop'),
  focusWave: document.getElementById('focusWave'),
  focusTitle: document.getElementById('focusTitle'),
  flowJumpers: document.getElementById('flowJumpers'),
  btnModeInteract: document.getElementById('btnModeInteract'),
  btnModeAnnotate: document.getElementById('btnModeAnnotate'),
  btnToggleBoxes: document.getElementById('btnToggleBoxes'),
  btnToggleRef: document.getElementById('btnToggleRef'),
  refToggleText: document.getElementById('refToggleText'),
  btnCloseFocus: document.getElementById('btnCloseFocus'),

  liveStageFrame: document.getElementById('liveStageFrame'),
  liveGameFrame: document.getElementById('liveGameFrame'),
  annotOverlay: document.getElementById('annotOverlay'),
  annotRubberband: document.getElementById('annotRubberband'),
  annotBoxesLayer: document.getElementById('annotBoxesLayer'),
  inlineComposer: document.getElementById('inlineComposer'),
  composerBadge: document.getElementById('composerBadge'),
  composerCoords: document.getElementById('composerCoords'),
  composerInput: document.getElementById('composerInput'),
  btnComposerCancel: document.getElementById('btnComposerCancel'),
  btnComposerSave: document.getElementById('btnComposerSave'),
  stageModeHint: document.getElementById('stageModeHint'),
  saveStateText: document.getElementById('saveStateText'),

  refColumn: document.getElementById('refColumn'),
  refCounter: document.getElementById('refCounter'),
  btnZoomRef: document.getElementById('btnZoomRef'),
  refStageBox: document.getElementById('refStageBox'),
  refThumbs: document.getElementById('refThumbs'),

  statusPills: document.getElementById('statusPills'),
  boxListTitle: document.getElementById('boxListTitle'),
  btnStartBox: document.getElementById('btnStartBox'),
  boxList: document.getElementById('boxList'),
  generalNoteInput: document.getElementById('generalNoteInput'),
  moreDisclosure: document.getElementById('moreDisclosure'),
  btnRefreshSnap: document.getElementById('btnRefreshSnap'),
  linkOpenExternal: document.getElementById('linkOpenExternal'),
  annotFilePath: document.getElementById('annotFilePath'),
  btnRunAlpha: document.getElementById('btnRunAlpha'),
  alphaResult: document.getElementById('alphaResult'),
  miniAssetGrid: document.getElementById('miniAssetGrid'),
  miniSourceList: document.getElementById('miniSourceList'),

  exportDialog: document.getElementById('exportDialog'),
  btnCloseExport: document.getElementById('btnCloseExport'),
  btnDownloadBrief: document.getElementById('btnDownloadBrief'),
  btnCopyBrief: document.getElementById('btnCopyBrief'),
  briefPreview: document.getElementById('briefPreview'),

  lightboxDialog: document.getElementById('lightboxDialog'),
  lightboxTitle: document.getElementById('lightboxTitle'),
  lightboxBody: document.getElementById('lightboxBody'),
  btnCloseLightbox: document.getElementById('btnCloseLightbox'),
  toast: document.getElementById('toast'),
};

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('is-visible');
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 2200);
}

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function stageRectFromNorm(nr) {
  return {
    x: Math.round(nr.x * STAGE_W),
    y: Math.round(nr.y * STAGE_H),
    w: Math.max(8, Math.round(nr.w * STAGE_W)),
    h: Math.max(8, Math.round(nr.h * STAGE_H)),
  };
}

function currentFocusNode() {
  return state.focusNodeId ? state.nodeMap.get(state.focusNodeId) || null : null;
}

function computeVisibleNodeIds() {
  const q = state.searchQuery.trim().toLowerCase();
  const visible = new Set();
  for (const n of state.graph.nodes) {
    const hasAnnot = (n.annotations?.length || 0) > 0 || Boolean(n.generalNote?.trim());
    if (state.filterMode === 'annotated' && !hasAnnot) continue;
    if (state.filterMode === 'needs_fix' && n.status !== 'needs_fix') continue;
    if (q) {
      const hay = [
        n.title,
        n.id,
        n.generalNote || '',
        ...(n.annotations || []).map((a) => a.comment || ''),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) continue;
    }
    visible.add(n.id);
  }
  return visible;
}

function computeLayout() {
  state.positions.clear();
  const byWave = new Map();
  for (const w of state.graph.waves) byWave.set(w.id, []);
  for (const n of state.graph.nodes) {
    if (!byWave.has(n.wave)) byWave.set(n.wave, []);
    byWave.get(n.wave).push(n);
  }

  let maxH = 680;
  let xCursor = STAGE_PAD;
  const lanes = [];

  for (const w of state.graph.waves) {
    const list = byWave.get(w.id) || [];
    const cols = list.length > MAX_SINGLE_COL_ROWS ? 2 : 1;
    const rows = Math.ceil(list.length / cols);
    const laneW = cols * CARD_W + (cols - 1) * NODE_GAP_X + LANE_PAD_X * 2;
    const laneH = Math.max(
      320,
      LANE_PAD_TOP + rows * CARD_H + Math.max(0, rows - 1) * NODE_GAP_Y + LANE_PAD_BOTTOM,
    );
    if (STAGE_PAD_TOP + laneH + STAGE_PAD > maxH) maxH = STAGE_PAD_TOP + laneH + STAGE_PAD;
    lanes.push({ wave: w, x: xCursor, y: STAGE_PAD_TOP, width: laneW, height: laneH, nodes: list });

    list.forEach((node, idx) => {
      const col = cols === 1 ? 0 : Math.floor(idx / rows);
      const row = cols === 1 ? idx : idx % rows;
      const nx = xCursor + LANE_PAD_X + col * (CARD_W + NODE_GAP_X);
      const ny = STAGE_PAD_TOP + LANE_PAD_TOP + row * (CARD_H + NODE_GAP_Y);
      state.positions.set(node.id, {
        x: nx,
        y: ny,
        cx: nx + CARD_W / 2,
        cy: ny + CARD_H / 2,
        left: nx,
        right: nx + CARD_W,
        top: ny,
        bottom: ny + CARD_H,
        col,
      });
    });

    xCursor += laneW + LANE_GAP_X;
  }

  state.stageWidth = xCursor - LANE_GAP_X + STAGE_PAD;
  state.stageHeight = maxH;
  return lanes;
}

function applyStageTransform() {
  el.graphStage.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.scale})`;
  el.zoomReadout.textContent = `${Math.round(state.scale * 100)}%`;
}

function fitGraphToViewport() {
  const rect = el.graphViewport.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const sx = (rect.width - 36) / state.stageWidth;
  const sy = (rect.height - 60) / state.stageHeight;
  state.scale = Math.max(0.24, Math.min(0.95, Math.min(sx, sy)));
  state.panX = Math.max(16, Math.round((rect.width - state.stageWidth * state.scale) / 2));
  state.panY = Math.max(12, Math.round((rect.height - state.stageHeight * state.scale) / 2));
  applyStageTransform();
}

function renderSummary() {
  const nodes = state.graph.nodes;
  const passed = nodes.filter((n) => n.status === 'passed').length;
  el.laneLayer.querySelectorAll('[data-wave-count]').forEach((label) => {
    const members = nodes.filter(n => String(n.wave) === label.dataset.waveCount);
    label.textContent = members.filter(n => n.status === 'passed').length + '/' + members.length;
  });
  const openBoxes = nodes.reduce((acc, n) => acc + (n.annotations || []).filter((a) => !a.resolved).length, 0);
  el.progressSummary.textContent = `${passed}/${nodes.length} 已看 · ${openBoxes} 处待改批注`;
}

function buildCardInnerHtml(n) {
  const openCount = (n.annotations || []).filter((a) => !a.resolved).length;
  const totalCount = (n.annotations || []).length;
  const miniBoxes = (n.annotations || [])
    .map((a) => {
      const r = a.normRect;
      return `<div class="mini-box-preview${a.resolved ? ' is-resolved' : ''}" style="left:${(r.x * 100).toFixed(2)}%;top:${(r.y * 100).toFixed(2)}%;width:${(r.w * 100).toFixed(2)}%;height:${(r.h * 100).toFixed(2)}%"></div>`;
    })
    .join('');

  const thumbContent = n.snapshotUrl
    ? `<img src="${n.snapshotUrl}" alt="${escapeHtml(n.title)}" />`
    : `<div class="screen-thumb-placeholder">点击打开预览画面</div>`;

  let badgeHtml = '';
  if (openCount > 0) {
    badgeHtml = `<span class="box-count-pill" title="待修改框选批注">${openCount}</span>`;
  } else if (totalCount > 0) {
    badgeHtml = `<span class="box-count-pill is-done" title="框选批注已全部解决">${totalCount}</span>`;
  } else if (n.generalNote?.trim()) {
    badgeHtml = `<span class="box-count-pill" title="有整页备注">注</span>`;
  }

  return `
    <div class="screen-thumb">
      ${thumbContent}
      ${miniBoxes}
    </div>
    <div class="screen-foot">
      <div class="screen-foot-left">
        <i class="dot dot-${escapeHtml(n.status)}"></i>
        <span class="screen-title" title="${escapeHtml(n.title)}">${escapeHtml(n.title)}</span>
      </div>
      ${badgeHtml}
    </div>
  `;
}

function refreshSingleCanvasCard(node) {
  const card = el.nodeLayer.querySelector(`.screen-card[data-node-id="${CSS.escape(node.id)}"]`);
  if (card) {
    card.innerHTML = buildCardInnerHtml(node);
  }
}

function buildEdgePath(fromPos, toPos, fromWave, toWave, idxOffset) {
  if (fromWave === toWave && fromPos.col === toPos.col) {
    const sideX = Math.max(fromPos.right, toPos.right) + 22 + (idxOffset % 3) * 8;
    const midY = (fromPos.cy + toPos.cy) / 2;
    return {
      d: `M ${fromPos.right} ${fromPos.cy} C ${sideX} ${fromPos.cy}, ${sideX} ${toPos.cy}, ${toPos.right} ${toPos.cy}`,
      lx: sideX + 4,
      ly: midY,
    };
  }
  if (Math.abs(toWave - fromWave) >= 2) {
    const archY = Math.max(10, STAGE_PAD_TOP - 14 - (idxOffset % 4) * 10);
    return {
      d: `M ${fromPos.cx} ${fromPos.top} C ${fromPos.cx} ${archY}, ${toPos.cx} ${archY}, ${toPos.cx} ${toPos.top}`,
      lx: (fromPos.cx + toPos.cx) / 2,
      ly: archY + 6,
    };
  }
  const goingRight = toPos.left >= fromPos.right;
  const x1 = goingRight ? fromPos.right : fromPos.left;
  const y1 = fromPos.cy;
  const x2 = goingRight ? toPos.left : toPos.right;
  const y2 = toPos.cy;
  const dx = Math.max(40, Math.abs(x2 - x1) * 0.42);
  const c1x = goingRight ? x1 + dx : x1 - dx;
  const c2x = goingRight ? x2 - dx : x2 + dx;
  return {
    d: `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`,
    lx: (x1 + x2) / 2,
    ly: (y1 + y2) / 2,
  };
}

function renderGraphDom() {
  const lanes = computeLayout();
  el.graphStage.style.width = `${state.stageWidth}px`;
  el.graphStage.style.height = `${state.stageHeight}px`;

  el.laneLayer.innerHTML = lanes
    .map((lane) => {
      return `
        <div class="wave-lane" style="left:${lane.x}px;top:${lane.y}px;width:${lane.width}px;height:${lane.height}px">
          <div class="wave-lane-head">
            <span class="wave-lane-title">${escapeHtml(lane.wave.title)}</span>
            <span class="wave-lane-count" data-wave-count="${lane.wave.id}"></span>
          </div>
        </div>
      `;
    })
    .join('');

  el.nodeLayer.innerHTML = state.graph.nodes
    .map((n) => {
      const pos = state.positions.get(n.id);
      return `<div class="screen-card" data-node-id="${escapeHtml(n.id)}" style="left:${pos.x}px;top:${pos.y}px" role="button" tabindex="0">${buildCardInnerHtml(n)}</div>`;
    })
    .join('');

  el.nodeLayer.querySelectorAll('.screen-card').forEach((card) => {
    const nid = card.dataset.nodeId;
    card.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openFocusNode(nid);
    });
    card.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        openFocusNode(nid);
      }
    });
    card.addEventListener('mouseenter', () => {
      state.hoveredId = nid;
      updateGraphHighlight();
    });
    card.addEventListener('mouseleave', () => {
      if (state.hoveredId === nid) {
        state.hoveredId = null;
        updateGraphHighlight();
      }
    });
  });

  // Render SVG edges
  el.edgeLayer.setAttribute('width', String(state.stageWidth));
  el.edgeLayer.setAttribute('height', String(state.stageHeight));
  el.edgeLayer.setAttribute('viewBox', `0 0 ${state.stageWidth} ${state.stageHeight}`);

  const defs = `
    <defs>
      <marker id="arrDef" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--edge-default)"></path>
      </marker>
      <marker id="arrIn" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--edge-in)"></path>
      </marker>
      <marker id="arrOut" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--edge-out)"></path>
      </marker>
    </defs>
  `;

  const paths = state.graph.edges
    .map((e, i) => {
      const fromPos = state.positions.get(e.from);
      const toPos = state.positions.get(e.to);
      const fromNode = state.nodeMap.get(e.from);
      const toNode = state.nodeMap.get(e.to);
      if (!fromPos || !toPos || !fromNode || !toNode) return '';
      const geom = buildEdgePath(fromPos, toPos, fromNode.wave, toNode.wave, i);
      return `<path class="edge-path" data-idx="${i}" data-from="${escapeHtml(e.from)}" data-to="${escapeHtml(e.to)}" data-lx="${geom.lx.toFixed(1)}" data-ly="${geom.ly.toFixed(1)}" d="${geom.d}" marker-end="url(#arrDef)"></path>`;
    })
    .join('');

  el.edgeLayer.innerHTML = `${defs}<g>${paths}</g><g id="edgeLabelGroup"></g>`;
  updateGraphHighlight();
}

function updateGraphHighlight() {
  const visible = computeVisibleNodeIds();
  const focusId = state.hoveredId;
  const inSet = new Set();
  const outSet = new Set();

  if (focusId) {
    for (const e of state.graph.edges) {
      if (e.to === focusId) inSet.add(e.from);
      if (e.from === focusId) outSet.add(e.to);
    }
  }

  el.nodeLayer.querySelectorAll('.screen-card').forEach((card) => {
    const id = card.dataset.nodeId;
    const isVis = visible.has(id);
    card.classList.toggle('is-related-in', Boolean(focusId && inSet.has(id)));
    card.classList.toggle('is-related-out', Boolean(focusId && outSet.has(id)));
    let dim = !isVis;
    if (!dim && focusId) {
      dim = id !== focusId && !inSet.has(id) && !outSet.has(id);
    }
    card.classList.toggle('is-dimmed', dim);
  });

  const labels = [];
  el.edgeLayer.querySelectorAll('.edge-path').forEach((p) => {
    const from = p.dataset.from;
    const to = p.dataset.to;
    const idx = Number(p.dataset.idx);
    const edge = state.graph.edges[idx];
    const bothVis = visible.has(from) && visible.has(to);

    let isIn = false;
    let isOut = false;
    let dim = !bothVis;
    if (bothVis && focusId) {
      if (to === focusId) {
        isIn = true;
        dim = false;
      } else if (from === focusId) {
        isOut = true;
        dim = false;
      } else {
        dim = true;
      }
    }

    p.classList.toggle('is-in', isIn);
    p.classList.toggle('is-out', isOut);
    p.classList.toggle('is-dimmed', dim);
    p.setAttribute('marker-end', isIn ? 'url(#arrIn)' : isOut ? 'url(#arrOut)' : 'url(#arrDef)');

    if ((isIn || isOut) && edge?.label && labels.length < 8) {
      labels.push({ lx: Number(p.dataset.lx), ly: Number(p.dataset.ly), text: edge.label });
    }
  });

  const labelGroup = el.edgeLayer.querySelector('#edgeLabelGroup');
  if (labelGroup) {
    labelGroup.innerHTML = labels
      .map((item) => {
        const w = Math.max(58, item.text.length * 11 + 14);
        return `
          <g transform="translate(${(item.lx - w / 2).toFixed(1)}, ${(item.ly - 11).toFixed(1)})">
            <rect class="edge-label-bg" width="${w}" height="22"></rect>
            <text class="edge-label-text" x="${w / 2}" y="15" text-anchor="middle">${escapeHtml(item.text)}</text>
          </g>
        `;
      })
      .join('');
  }
}

/* ==================== FOCUS STAGE & SPATIAL BOX ANNOTATOR ==================== */

function setBoxesVisible(visible) {
  state.showBoxes = Boolean(visible);
  el.annotOverlay.classList.toggle('boxes-hidden', !state.showBoxes);
  el.btnToggleBoxes.textContent = state.showBoxes ? '隐藏框' : '已隐藏框（显示）';
  el.btnToggleBoxes.classList.toggle('is-boxes-off', !state.showBoxes);
}

function setInteractionMode(mode) {
  state.mode = mode === 'annotate' ? 'annotate' : 'interact';
  const isAnnot = state.mode === 'annotate';
  el.btnModeInteract.classList.toggle('is-active', !isAnnot);
  el.btnModeAnnotate.classList.toggle('is-active', isAnnot);
  el.btnModeInteract.setAttribute('aria-selected', !isAnnot ? 'true' : 'false');
  el.btnModeAnnotate.setAttribute('aria-selected', isAnnot ? 'true' : 'false');
  el.annotOverlay.classList.toggle('is-drawing-mode', isAnnot);
  if (isAnnot && !state.showBoxes) {
    setBoxesVisible(true);
  }
  el.stageModeHint.textContent = isAnnot
    ? '框选批注模式：直接在画面上拖拽画框，点击已有框可拖动或拉右下角调整大小。'
    : '场景直达预览，可能使用示例档。按 B 框选批注。';
}

function syncLiveIframe(node, forceReload = false) {
  const baseUrl = state.graph.meta.gamePreviewUrl;
  const targetUrl = `${baseUrl}/?reviewNode=${encodeURIComponent(node.reviewNodeId)}`;
  el.linkOpenExternal.href = targetUrl;

  if (!state.iframeLoadedOnce || forceReload) {
    state.iframeLoadedOnce = true;
    el.liveGameFrame.src = targetUrl;
    return;
  }
  try {
    if (el.liveGameFrame.contentWindow) {
      el.liveGameFrame.contentWindow.postMessage({ type: 'snjlw-review-goto', nodeId: node.reviewNodeId }, '*');
      return;
    }
  } catch {
    // fallback
  }
  el.liveGameFrame.src = targetUrl;
}

function renderRefPane(node) {
  const refs = node.officialRefs || [];
  el.refToggleText.textContent = state.showRef
    ? '收起参考图'
    : `看参考图 (${refs.length})`;
  el.btnToggleRef.classList.toggle('is-active', state.showRef);

  if (!state.showRef) {
    el.refColumn.classList.add('is-hidden');
    el.refStageBox.innerHTML = '';
    return;
  }

  el.refColumn.classList.remove('is-hidden');
  if (refs.length === 0) {
    el.refCounter.textContent = '0 / 0';
    el.refStageBox.innerHTML = '<span style="color:#B8B8BE;font-size:12px;">暂无参考图</span>';
    el.refThumbs.innerHTML = '';
    return;
  }

  const idx = Math.max(0, Math.min(state.activeRefIdx, refs.length - 1));
  state.activeRefIdx = idx;
  const active = refs[idx];
  el.refCounter.textContent = `${idx + 1} / ${refs.length}`;
  el.refStageBox.innerHTML = `<img src="${active.url}" alt="${escapeHtml(active.label)}" />`;

  el.refThumbs.innerHTML = refs
    .map(
      (r, i) =>
        `<button type="button" class="ref-thumb-btn${i === idx ? ' is-active' : ''}" data-ref-idx="${i}">${escapeHtml(r.label)}</button>`,
    )
    .join('');

  el.refThumbs.querySelectorAll('.ref-thumb-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRefIdx = Number(btn.dataset.refIdx || 0);
      renderRefPane(node);
    });
  });
}

function renderMoreAssets(node) {
  if (!el.moreDisclosure.open) {
    el.miniAssetGrid.innerHTML = '';
    return;
  }
  const assets = node.assets || [];
  if (assets.length === 0) {
    el.miniAssetGrid.innerHTML = '<span style="grid-column:1/-1;font-size:12px;color:var(--text-secondary)">无独立切片图片</span>';
    return;
  }
  el.miniAssetGrid.innerHTML = assets
    .slice(0, 18)
    .map(
      (a) =>
        `<div class="mini-asset-tile matte-${state.activeMatte}" title="${escapeHtml(a.name)}"><img src="${a.url}" alt="${escapeHtml(a.name)}" /></div>`,
    )
    .join('');
}

function renderOverlayBoxes(node) {
  const list = node.annotations || [];
  el.annotBoxesLayer.innerHTML = list
    .map((a) => {
      const r = a.normRect;
      const sel = a.id === state.selectedBoxId;
      return `
        <div
          class="annot-box${a.resolved ? ' is-resolved' : ''}${sel ? ' is-selected' : ''}"
          data-box-id="${escapeHtml(a.id)}"
          style="left:${(r.x * 100).toFixed(3)}%;top:${(r.y * 100).toFixed(3)}%;width:${(r.w * 100).toFixed(3)}%;height:${(r.h * 100).toFixed(3)}%"
        >
          <span class="annot-pin${r.y < 0.05 ? ' is-inside' : ''}" title="${escapeHtml(a.comment || '#' + a.index)}">#${a.index}</span>
          <span class="annot-resize-handle" data-resize-id="${escapeHtml(a.id)}"></span>
        </div>
      `;
    })
    .join('');

  // Attach move / resize / select interactions on each drawn box
  el.annotBoxesLayer.querySelectorAll('.annot-box').forEach((boxEl) => {
    const boxId = boxEl.dataset.boxId;
    const pin = boxEl.querySelector('.annot-pin');
    pin?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      selectBox(boxId, true);
    });

    boxEl.addEventListener('pointerdown', (ev) => {
      if (state.mode !== 'annotate') return;
      ev.stopPropagation();
      const targetBox = (node.annotations || []).find((x) => x.id === boxId);
      if (!targetBox) return;
      selectBox(boxId, false);

      const rect = el.annotOverlay.getBoundingClientRect();
      const isResize = Boolean(ev.target.closest('.annot-resize-handle'));
      const startX = ev.clientX;
      const startY = ev.clientY;
      const orig = { ...targetBox.normRect };

      const onMove = (mv) => {
        const dx = (mv.clientX - startX) / rect.width;
        const dy = (mv.clientY - startY) / rect.height;
        if (isResize) {
          targetBox.normRect.w = Math.max(0.02, Math.min(1 - orig.x, orig.w + dx));
          targetBox.normRect.h = Math.max(0.025, Math.min(1 - orig.y, orig.h + dy));
        } else {
          targetBox.normRect.x = Math.max(0, Math.min(1 - orig.w, orig.x + dx));
          targetBox.normRect.y = Math.max(0, Math.min(1 - orig.h, orig.y + dy));
        }
        targetBox.stageRect = stageRectFromNorm(targetBox.normRect);
        boxEl.style.left = `${(targetBox.normRect.x * 100).toFixed(3)}%`;
        boxEl.style.top = `${(targetBox.normRect.y * 100).toFixed(3)}%`;
        boxEl.style.width = `${(targetBox.normRect.w * 100).toFixed(3)}%`;
        boxEl.style.height = `${(targetBox.normRect.h * 100).toFixed(3)}%`;
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        renderBoxList(node);
        schedulePersist(node);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  });
}

function renderBoxList(node) {
  const list = node.annotations || [];
  el.boxListTitle.textContent = `框选批注 (${list.length})`;

  if (list.length === 0) {
    el.boxList.innerHTML =
      '<div class="empty-boxes-hint">还没有框选批注。<br/>点上方「框选批注 (B)」，直接在左侧游戏画面上拖出红框即可写修改意见。</div>';
    return;
  }

  el.boxList.innerHTML = list
    .map((a) => {
      const r = a.stageRect || stageRectFromNorm(a.normRect);
      const sel = a.id === state.selectedBoxId;
      return `
        <div class="box-item-card${sel ? ' is-selected' : ''}" data-card-box-id="${escapeHtml(a.id)}">
          <div class="box-item-head">
            <div class="box-item-left">
              <span class="box-num-badge${a.resolved ? ' is-resolved' : ''}">#${a.index}</span>
              <span class="coord-chip">${r.x},${r.y} · ${r.w}×${r.h}</span>
            </div>
            <div class="box-item-actions">
              <button type="button" class="mini-btn" data-toggle-resolve="${escapeHtml(a.id)}">${a.resolved ? '重开' : '已修'}</button>
              <button type="button" class="mini-btn" data-delete-box="${escapeHtml(a.id)}">删</button>
            </div>
          </div>
          <textarea class="box-comment-input" data-edit-box="${escapeHtml(a.id)}" rows="2" placeholder="写下这里的具体修改建议…">${escapeHtml(a.comment || '')}</textarea>
        </div>
      `;
    })
    .join('');

  el.boxList.querySelectorAll('.box-item-card').forEach((card) => {
    const bid = card.dataset.cardBoxId;
    card.addEventListener('click', () => selectBox(bid, false));
  });

  el.boxList.querySelectorAll('[data-edit-box]').forEach((ta) => {
    const bid = ta.dataset.editBox;
    ta.addEventListener('input', () => {
      const box = (node.annotations || []).find((x) => x.id === bid);
      if (!box) return;
      box.comment = ta.value;
      schedulePersist(node, 450);
    });
    ta.addEventListener('keydown', (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
        ev.preventDefault();
        ta.blur();
        void persistNodeNow(node, true);
      }
    });
  });

  el.boxList.querySelectorAll('[data-toggle-resolve]').forEach((btn) => {
    const bid = btn.dataset.toggleResolve;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const box = (node.annotations || []).find((x) => x.id === bid);
      if (!box) return;
      box.resolved = !box.resolved;
      renderOverlayBoxes(node);
      renderBoxList(node);
      void persistNodeNow(node, false);
    });
  });

  el.boxList.querySelectorAll('[data-delete-box]').forEach((btn) => {
    const bid = btn.dataset.deleteBox;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      node.annotations = (node.annotations || []).filter((x) => x.id !== bid);
      node.annotations.forEach((x, idx) => {
        x.index = idx + 1;
      });
      if (state.selectedBoxId === bid) state.selectedBoxId = null;
      renderOverlayBoxes(node);
      renderBoxList(node);
      void persistNodeNow(node, true);
    });
  });
}

function selectBox(boxId, scrollCardIntoView = false) {
  state.selectedBoxId = boxId;
  const node = currentFocusNode();
  if (!node) return;
  el.annotBoxesLayer.querySelectorAll('.annot-box').forEach((b) => {
    b.classList.toggle('is-selected', b.dataset.boxId === boxId);
  });
  el.boxList.querySelectorAll('.box-item-card').forEach((c) => {
    const active = c.dataset.cardBoxId === boxId;
    c.classList.toggle('is-selected', active);
    if (active && scrollCardIntoView) {
      c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      c.querySelector('textarea')?.focus();
    }
  });
}

function hideInlineComposer() {
  state.draftBox = null;
  el.inlineComposer.classList.add('is-hidden');
  el.annotRubberband.classList.add('is-hidden');
}

function showInlineComposerForDraft(normRect) {
  const node = currentFocusNode();
  if (!node) return;
  const nextIdx = (node.annotations?.length || 0) + 1;
  const sr = stageRectFromNorm(normRect);
  state.draftBox = { normRect, stageRect: sr };

  el.annotRubberband.classList.remove('is-hidden');
  el.annotRubberband.style.left = `${(normRect.x * 100).toFixed(3)}%`;
  el.annotRubberband.style.top = `${(normRect.y * 100).toFixed(3)}%`;
  el.annotRubberband.style.width = `${(normRect.w * 100).toFixed(3)}%`;
  el.annotRubberband.style.height = `${(normRect.h * 100).toFixed(3)}%`;

  el.composerBadge.textContent = `#${nextIdx} 新框选批注`;
  el.composerCoords.textContent = `${sr.x},${sr.y} · ${sr.w}×${sr.h}`;
  el.composerInput.value = '';
  el.inlineComposer.classList.remove('is-hidden');

  // Position composer smartly inside overlay bounds
  const ovRect = el.annotOverlay.getBoundingClientRect();
  const boxRightPx = (normRect.x + normRect.w) * ovRect.width;
  const boxLeftPx = normRect.x * ovRect.width;
  const boxTopPx = normRect.y * ovRect.height;
  const compW = 264;
  const compH = 128;

  let leftPx = boxRightPx + 10;
  if (leftPx + compW > ovRect.width - 8) {
    leftPx = Math.max(8, boxLeftPx - compW - 10);
  }
  if (leftPx + compW > ovRect.width - 8) {
    leftPx = Math.max(8, ovRect.width - compW - 8);
  }
  let topPx = Math.max(8, Math.min(ovRect.height - compH - 8, boxTopPx));

  el.inlineComposer.style.left = `${Math.round(leftPx)}px`;
  el.inlineComposer.style.top = `${Math.round(topPx)}px`;
  el.composerInput.focus();
}

function commitDraftBox() {
  const node = currentFocusNode();
  if (!node || !state.draftBox) return;
  const comment = el.composerInput.value.trim();
  const nextIdx = (node.annotations?.length || 0) + 1;
  const newBox = {
    id: `ann_${Date.now()}_${nextIdx}`,
    index: nextIdx,
    comment,
    resolved: false,
    normRect: state.draftBox.normRect,
    stageRect: state.draftBox.stageRect,
  };
  node.annotations = [...(node.annotations || []), newBox];
  if (node.status === 'pending') {
    node.status = 'needs_fix';
    renderStatusPills(node);
  }
  state.selectedBoxId = newBox.id;
  setBoxesVisible(true);
  hideInlineComposer();
  renderOverlayBoxes(node);
  renderBoxList(node);
  void persistNodeNow(node, true);
}

function schedulePersist(node, delayMs = 220) {
  el.saveStateText.textContent = '正在保存…';
  if (state.saveTimer) clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    void persistNodeNow(node, false);
  }, delayMs);
}

async function persistNodeNow(node, announce = false) {
  if (state.saveTimer) {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
  }
  const reqSeq = (node._saveSeq || 0) + 1;
  node._saveSeq = reqSeq;
  el.saveStateText.textContent = '保存中…';
  const res = await fetch(`/api/review/${encodeURIComponent(node.id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: node.status,
      generalNote: node.generalNote || '',
      annotations: node.annotations || [],
    }),
  });
  if (!res.ok) {
    if (node._saveSeq === reqSeq) el.saveStateText.textContent = '保存失败';
    showToast('保存批注失败，请检查本地服务');
    return;
  }
  const data = await res.json();
  // Drop stale responses if a newer mutation already occurred locally
  if (node._saveSeq !== reqSeq) return;
  node.status = data.review.status;
  node.generalNote = data.review.generalNote;
  node.annotations = data.review.annotations;
  node.updatedAt = data.review.updatedAt;

  if (state.focusNodeId === node.id) {
    el.saveStateText.textContent = `已保存 ${new Date(node.updatedAt).toLocaleTimeString('zh-CN', { hour12: false })}`;
    renderOverlayBoxes(node);
  }
  refreshSingleCanvasCard(node);
  renderSummary();
  updateGraphHighlight();
  if (announce) showToast('批注已写入本地结构化 JSON');
}

function renderStatusPills(node) {
  el.statusPills.querySelectorAll('.status-pill').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.status === node.status);
  });
}

function openFocusNode(nodeId) {
  const node = state.nodeMap.get(nodeId);
  if (!node) return;
  state.focusNodeId = nodeId;
  state.selectedBoxId = null;
  state.activeRefIdx = 0;
  hideInlineComposer();

  el.focusBackdrop.classList.remove('is-hidden');
  el.focusWave.textContent = `分组 ${node.wave}`;
  el.focusTitle.textContent = node.title;
  el.annotFilePath.textContent = node.annotationFile;
  el.generalNoteInput.value = node.generalNote || '';
  el.saveStateText.textContent = node.updatedAt
    ? `上次保存 ${new Date(node.updatedAt).toLocaleTimeString('zh-CN', { hour12: false })}`
    : '改动自动写入本地 JSON';

  // Quick flow jumpers (up to 1 upstream + 2 downstream)
  const incoming = state.graph.edges.filter((e) => e.to === node.id).slice(0, 1);
  const outgoing = state.graph.edges.filter((e) => e.from === node.id).slice(0, 2);
  el.flowJumpers.innerHTML = [
    ...incoming.map((e) => {
      const s = state.nodeMap.get(e.from);
      return `<button type="button" class="mini-btn" data-jump="${escapeHtml(e.from)}" title="上游入口">← ${escapeHtml(s?.title || e.from)}</button>`;
    }),
    ...outgoing.map((e) => {
      const d = state.nodeMap.get(e.to);
      return `<button type="button" class="mini-btn" data-jump="${escapeHtml(e.to)}" title="${escapeHtml(e.label || '下游页面')}">→ ${escapeHtml(d?.title || e.to)}</button>`;
    }),
  ].join('');
  el.flowJumpers.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => openFocusNode(btn.dataset.jump));
  });

  renderStatusPills(node);
  syncLiveIframe(node, false);
  renderOverlayBoxes(node);
  renderBoxList(node);
  renderRefPane(node);

  // Reset more disclosure content
  el.alphaResult.classList.add('is-hidden');
  renderMoreAssets(node);
  el.miniSourceList.innerHTML = (node.sourceFiles || [])
    .map(
      (sf) =>
        `<button type="button" class="mini-src-btn" data-copy-src="${escapeHtml(sf.path)}" title="点击复制路径">${escapeHtml(sf.path)}</button>`,
    )
    .join('');
  el.miniSourceList.querySelectorAll('[data-copy-src]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await copyText(btn.dataset.copySrc);
      showToast('已复制源码路径');
    });
  });

  setInteractionMode(state.mode);
}

function closeFocusModal() {
  hideInlineComposer();
  state.focusNodeId = null;
  el.focusBackdrop.classList.add('is-hidden');
  el.refStageBox.innerHTML = '';
  el.miniAssetGrid.innerHTML = '';
}

function setupDrawingOverlay() {
  let drawing = false;
  let startNx = 0;
  let startNy = 0;

  el.annotOverlay.addEventListener('pointerdown', (ev) => {
    if (state.mode !== 'annotate' || ev.button !== 0) return;
    if (ev.target.closest('.annot-box') || ev.target.closest('.inline-composer')) return;

    // Auto-commit an open draft box if the user already typed a comment and starts drawing the next box
    if (state.draftBox) {
      if (el.composerInput.value.trim()) {
        commitDraftBox();
      } else {
        hideInlineComposer();
      }
    }
    setBoxesVisible(true);
    const rect = el.annotOverlay.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    drawing = true;
    startNx = clamp01((ev.clientX - rect.left) / rect.width);
    startNy = clamp01((ev.clientY - rect.top) / rect.height);
    el.annotOverlay.setPointerCapture(ev.pointerId);

    el.annotRubberband.classList.remove('is-hidden');
    el.annotRubberband.style.left = `${(startNx * 100).toFixed(3)}%`;
    el.annotRubberband.style.top = `${(startNy * 100).toFixed(3)}%`;
    el.annotRubberband.style.width = '0%';
    el.annotRubberband.style.height = '0%';
  });

  el.annotOverlay.addEventListener('pointermove', (ev) => {
    if (!drawing) return;
    const rect = el.annotOverlay.getBoundingClientRect();
    const curNx = clamp01((ev.clientX - rect.left) / rect.width);
    const curNy = clamp01((ev.clientY - rect.top) / rect.height);
    const x = Math.min(startNx, curNx);
    const y = Math.min(startNy, curNy);
    const w = Math.abs(curNx - startNx);
    const h = Math.abs(curNy - startNy);

    el.annotRubberband.style.left = `${(x * 100).toFixed(3)}%`;
    el.annotRubberband.style.top = `${(y * 100).toFixed(3)}%`;
    el.annotRubberband.style.width = `${(w * 100).toFixed(3)}%`;
    el.annotRubberband.style.height = `${(h * 100).toFixed(3)}%`;
  });

  el.annotOverlay.addEventListener('pointerup', (ev) => {
    if (!drawing) return;
    drawing = false;
    const rect = el.annotOverlay.getBoundingClientRect();
    const curNx = clamp01((ev.clientX - rect.left) / rect.width);
    const curNy = clamp01((ev.clientY - rect.top) / rect.height);
    const x = Math.min(startNx, curNx);
    const y = Math.min(startNy, curNy);
    const w = Math.abs(curNx - startNx);
    const h = Math.abs(curNy - startNy);

    if (w < 0.015 || h < 0.02) {
      el.annotRubberband.classList.add('is-hidden');
      return;
    }
    showInlineComposerForDraft({
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      w: Number(w.toFixed(4)),
      h: Number(h.toFixed(4)),
    });
  });
}

function setupPanZoom() {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let origPanX = 0;
  let origPanY = 0;

  el.graphViewport.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || ev.target.closest('.screen-card')) return;
    dragging = true;
    startX = ev.clientX;
    startY = ev.clientY;
    origPanX = state.panX;
    origPanY = state.panY;
    el.graphViewport.classList.add('is-panning');
    el.graphViewport.setPointerCapture(ev.pointerId);
  });

  el.graphViewport.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    state.panX = origPanX + (ev.clientX - startX);
    state.panY = origPanY + (ev.clientY - startY);
    applyStageTransform();
  });

  const endPan = () => {
    dragging = false;
    el.graphViewport.classList.remove('is-panning');
  };
  el.graphViewport.addEventListener('pointerup', endPan);
  el.graphViewport.addEventListener('pointercancel', endPan);

  const zoomAtPoint = (mx, my, nextScale) => {
    const prev = state.scale;
    const clamped = Math.max(0.22, Math.min(2.2, nextScale));
    const wx = (mx - state.panX) / prev;
    const wy = (my - state.panY) / prev;
    state.scale = clamped;
    state.panX = mx - wx * clamped;
    state.panY = my - wy * clamped;
    applyStageTransform();
  };

  // macOS trackpad native ergonomics (matches Figma / Apple Freeform):
  // - Two-finger scroll (ctrlKey=false, metaKey=false) => smooth 2D pan
  // - Two-finger pinch (Chrome/Firefox sets ctrlKey=true) or Cmd/Ctrl + wheel => cursor-anchored zoom
  el.graphViewport.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const mult = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      const dx = ev.deltaX * mult;
      const dy = ev.deltaY * mult;

      if (ev.ctrlKey || ev.metaKey) {
        const rect = el.graphViewport.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        // Clamp extreme single-tick deltaY while preserving fine trackpad pinch precision
        const clampedDy = Math.max(-120, Math.min(120, dy));
        const factor = Math.exp(-clampedDy * 0.01);
        zoomAtPoint(mx, my, state.scale * factor);
      } else {
        state.panX -= dx;
        state.panY -= dy;
        applyStageTransform();
      }
    },
    { passive: false },
  );

  // Safari native trackpad pinch support
  let safariGestureBaseScale = 1;
  el.graphViewport.addEventListener(
    'gesturestart',
    (ev) => {
      ev.preventDefault();
      safariGestureBaseScale = state.scale;
    },
    { passive: false },
  );
  el.graphViewport.addEventListener(
    'gesturechange',
    (ev) => {
      ev.preventDefault();
      const rect = el.graphViewport.getBoundingClientRect();
      const mx = (ev.clientX ?? rect.left + rect.width / 2) - rect.left;
      const my = (ev.clientY ?? rect.top + rect.height / 2) - rect.top;
      if (typeof ev.scale === 'number' && Number.isFinite(ev.scale)) {
        zoomAtPoint(mx, my, safariGestureBaseScale * ev.scale);
      }
    },
    { passive: false },
  );
  el.graphViewport.addEventListener(
    'gestureend',
    (ev) => {
      ev.preventDefault();
    },
    { passive: false },
  );

  const zoomCenter = (deltaFactor) => {
    const rect = el.graphViewport.getBoundingClientRect();
    zoomAtPoint(rect.width / 2, rect.height / 2, state.scale * deltaFactor);
  };

  el.btnZoomIn.addEventListener('click', () => zoomCenter(1.18));
  el.btnZoomOut.addEventListener('click', () => zoomCenter(1 / 1.18));
  el.btnFitAll.addEventListener('click', () => fitGraphToViewport());
}

function wireEvents() {
  el.searchInput.addEventListener('input', () => {
    state.searchQuery = el.searchInput.value;
    updateGraphHighlight();
  });

  document.querySelectorAll('.seg-btn[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filterMode = btn.dataset.filter || 'all';
      document.querySelectorAll('.seg-btn[data-filter]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      updateGraphHighlight();
    });
  });

  el.btnTheme.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = cur === 'dark' || (!cur && prefersDark);
    const next = isDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('snjlw_review_theme', next);
    } catch {
      // ignore
    }
  });

  // Focus modal controls
  el.btnCloseFocus.addEventListener('click', closeFocusModal);
  el.focusBackdrop.addEventListener('click', (ev) => {
    if (ev.target === el.focusBackdrop) closeFocusModal();
  });

  el.btnModeInteract.addEventListener('click', () => setInteractionMode('interact'));
  el.btnModeAnnotate.addEventListener('click', () => setInteractionMode('annotate'));
  el.btnStartBox.addEventListener('click', () => {
    setBoxesVisible(true);
    setInteractionMode('annotate');
  });

  el.btnToggleBoxes.addEventListener('click', () => {
    setBoxesVisible(!state.showBoxes);
  });

  el.btnToggleRef.addEventListener('click', () => {
    state.showRef = !state.showRef;
    const node = currentFocusNode();
    if (node) renderRefPane(node);
  });

  const openLightbox = () => {
    const node = currentFocusNode();
    const ref = node?.officialRefs?.[state.activeRefIdx];
    if (!ref) return;
    el.lightboxTitle.textContent = `${node.title} · ${ref.label}`;
    el.lightboxBody.innerHTML = `<img src="${ref.url}" alt="${escapeHtml(ref.label)}" />`;
    el.lightboxDialog.showModal();
  };
  el.btnZoomRef.addEventListener('click', openLightbox);
  el.refStageBox.addEventListener('click', openLightbox);
  el.btnCloseLightbox.addEventListener('click', () => {
    el.lightboxDialog.close();
    el.lightboxBody.innerHTML = '';
  });
  el.lightboxDialog.addEventListener('close', () => {
    el.lightboxBody.innerHTML = '';
  });

  el.btnComposerCancel.addEventListener('click', hideInlineComposer);
  el.btnComposerSave.addEventListener('click', commitDraftBox);
  el.composerInput.addEventListener('keydown', (ev) => {
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      commitDraftBox();
    } else if (ev.key === 'Escape') {
      ev.stopPropagation();
      hideInlineComposer();
    }
  });

  el.statusPills.querySelectorAll('.status-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const node = currentFocusNode();
      if (!node) return;
      node.status = btn.dataset.status || 'pending';
      renderStatusPills(node);
      void persistNodeNow(node, true);
    });
  });

  el.generalNoteInput.addEventListener('input', () => {
    const node = currentFocusNode();
    if (!node) return;
    node.generalNote = el.generalNoteInput.value;
    schedulePersist(node, 450);
  });

  el.moreDisclosure.addEventListener('toggle', () => {
    const node = currentFocusNode();
    if (node) renderMoreAssets(node);
  });

  document.querySelectorAll('.matte-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeMatte = btn.dataset.matte || 'magenta';
      document.querySelectorAll('.matte-opt').forEach((b) => b.classList.toggle('is-active', b === btn));
      const node = currentFocusNode();
      if (node) renderMoreAssets(node);
    });
  });

  el.btnRunAlpha.addEventListener('click', async () => {
    const node = currentFocusNode();
    if (!node) return;
    el.alphaResult.classList.remove('is-hidden');
    el.alphaResult.textContent = '扫描透明通道中…';
    try {
      const res = await fetch(`/api/asset-report/${encodeURIComponent(node.id)}`);
      const data = await res.json();
      if (node !== currentFocusNode()) return;
      el.alphaResult.textContent = data.checkedCount
        ? `透明通道已查 ${data.checkedCount}/${data.totalCount} 张，${data.failed} 张异常。边缘需看图核实。`
        : data.error || '未检查，未收到检测结果';
    } catch {
      if (node === currentFocusNode()) el.alphaResult.textContent = '未检查，检查工具无响应';
    }
  });

  el.btnRefreshSnap.addEventListener('click', async () => {
    const node = currentFocusNode();
    if (!node) return;
    el.btnRefreshSnap.disabled = true;
    showToast('正在刷新此页画布快照…');
    try {
      const res = await fetch(`/api/snapshot/${encodeURIComponent(node.id)}`, { method: 'POST' });
      const data = await res.json();
      if (data.ok && data.snapshotUrl) {
        node.snapshotUrl = data.snapshotUrl;
        refreshSingleCanvasCard(node);
        showToast('画布快照已更新');
      } else {
        showToast(data.error || '刷新失败');
      }
    } finally {
      el.btnRefreshSnap.disabled = false;
    }
  });

  // Export brief
  el.btnExportBrief.addEventListener('click', async () => {
    const res = await fetch('/api/export-brief?scope=annotated');
    const data = await res.json();
    el.briefPreview.textContent = data.markdown || '';
    el.exportDialog.showModal();
  });
  el.btnCloseExport.addEventListener('click', () => el.exportDialog.close());
  el.btnCopyBrief.addEventListener('click', async () => {
    await copyText(el.briefPreview.textContent || '');
    showToast('已复制修改单到剪贴板');
  });
  el.btnDownloadBrief.addEventListener('click', () => {
    const blob = new Blob([el.briefPreview.textContent || ''], { type: 'text/markdown;charset=utf-8' });
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u;
    a.download = `snjlw-annotations-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(u);
    showToast('已下载 Markdown 修改单');
  });

  // Global keyboard shortcuts (B = toggle box annotate mode, Esc = close sheet)
  window.addEventListener('keydown', (ev) => {
    if (!state.focusNodeId) return;
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA';
    if (ev.key === 'Escape') {
      if (el.lightboxDialog.open || el.exportDialog.open) return;
      if (state.draftBox) {
        hideInlineComposer();
      } else {
        closeFocusModal();
      }
    } else if (!typing && (ev.key === 'b' || ev.key === 'B')) {
      setInteractionMode(state.mode === 'annotate' ? 'interact' : 'annotate');
    }
  });
}

async function init() {
  try {
    const saved = localStorage.getItem('snjlw_review_theme');
    if (saved === 'dark' || saved === 'light') {
      document.documentElement.setAttribute('data-theme', saved);
    }
  } catch {
    // ignore
  }

  setupPanZoom();
  setupDrawingOverlay();
  wireEvents();

  const res = await fetch('/api/graph', { cache: 'no-store' });
  const data = await res.json();
  state.graph = data;
  state.nodeMap = new Map(data.nodes.map((n) => [n.id, n]));

  renderGraphDom();
  renderSummary();
  setBoxesVisible(true);

  // Start comfortably framed on Wave 0–3 at legible visual thumbnail scale
  state.scale = 0.66;
  state.panX = 18;
  state.panY = 12;
  applyStageTransform();
}

init().catch((err) => {
  console.error(err);
  el.progressSummary.textContent = '加载失败';
});
