/* global document, navigator, fetch, localStorage, setTimeout, clearTimeout, CSS, Blob, URL, console */
const STATUS_LABELS = {
  passed: '已通过',
  in_progress: '重构中',
  needs_fix: '需修改',
  pending: '待重构',
};

const MATERIAL_LABELS = {
  comic_cover: '漫画封面',
  crimson_mahogany: '深棕红金边',
  parchment: '羊皮纸卷轴',
  blue_steel: '蓝钢科技',
  themed_illustrated: '主题手绘',
};

const NODE_W = 224;
const NODE_H = 82;
const LANE_PAD_X = 16;
const LANE_PAD_TOP = 58;
const LANE_PAD_BOTTOM = 20;
const NODE_GAP_X = 16;
const NODE_GAP_Y = 14;
const LANE_GAP_X = 76;
const STAGE_PAD_TOP = 64;
const STAGE_PAD = 28;
const MAX_SINGLE_COL_ROWS = 9;

const state = {
  graph: null,
  nodeMap: new Map(),
  positions: new Map(),
  stageWidth: 2200,
  stageHeight: 1200,
  selectedId: 'splash',
  hoveredId: null,
  activeWave: 'all',
  activeStatus: 'all',
  activeJourney: 'none',
  searchQuery: '',
  viewMode: 'graph',
  activeTab: 'compare',
  activeMatte: 'magenta',
  activeRefIdx: 0,
  inspectorOpen: true,
  inspectorWide: false,
  iframeLoadedOnce: false,
  panX: 24,
  panY: 16,
  scale: 0.78,
  draftStatus: 'pending',
  draftTags: new Set(),
  toastTimer: null,
};

const el = {
  progressSummary: document.getElementById('progressSummary'),
  searchInput: document.getElementById('searchInput'),
  btnViewGraph: document.getElementById('btnViewGraph'),
  btnViewList: document.getElementById('btnViewList'),
  btnTheme: document.getElementById('btnTheme'),
  btnExportBrief: document.getElementById('btnExportBrief'),
  wavePills: document.getElementById('wavePills'),
  journeySelect: document.getElementById('journeySelect'),
  statusSelect: document.getElementById('statusSelect'),
  graphPane: document.getElementById('graphPane'),
  graphViewport: document.getElementById('graphViewport'),
  graphStage: document.getElementById('graphStage'),
  laneLayer: document.getElementById('laneLayer'),
  edgeLayer: document.getElementById('edgeLayer'),
  nodeLayer: document.getElementById('nodeLayer'),
  listPane: document.getElementById('listPane'),
  listTableBody: document.getElementById('listTableBody'),
  btnZoomOut: document.getElementById('btnZoomOut'),
  btnZoomIn: document.getElementById('btnZoomIn'),
  zoomReadout: document.getElementById('zoomReadout'),
  btnFitAll: document.getElementById('btnFitAll'),
  btnFocusSelected: document.getElementById('btnFocusSelected'),
  inspector: document.getElementById('inspector'),
  btnExpandInspector: document.getElementById('btnExpandInspector'),
  btnToggleInspector: document.getElementById('btnToggleInspector'),
  btnReopenInspector: document.getElementById('btnReopenInspector'),
  inspMetaBadges: document.getElementById('inspMetaBadges'),
  inspTitle: document.getElementById('inspTitle'),
  edgeNavStrip: document.getElementById('edgeNavStrip'),
  panelCompare: document.getElementById('panelCompare'),
  panelChecklist: document.getElementById('panelChecklist'),
  panelAssets: document.getElementById('panelAssets'),
  panelReview: document.getElementById('panelReview'),
  liveNodeBadge: document.getElementById('liveNodeBadge'),
  btnReloadIframe: document.getElementById('btnReloadIframe'),
  linkOpenExternal: document.getElementById('linkOpenExternal'),
  liveGameFrame: document.getElementById('liveGameFrame'),
  refCounter: document.getElementById('refCounter'),
  btnOpenLightbox: document.getElementById('btnOpenLightbox'),
  refViewerWrap: document.getElementById('refViewerWrap'),
  refMainImg: document.getElementById('refMainImg'),
  refCaption: document.getElementById('refCaption'),
  refThumbs: document.getElementById('refThumbs'),
  gapsBlock: document.getElementById('gapsBlock'),
  gapList: document.getElementById('gapList'),
  checklistItems: document.getElementById('checklistItems'),
  topoIncoming: document.getElementById('topoIncoming'),
  topoOutgoing: document.getElementById('topoOutgoing'),
  btnRunAssetReport: document.getElementById('btnRunAssetReport'),
  assetReportBanner: document.getElementById('assetReportBanner'),
  assetGrid: document.getElementById('assetGrid'),
  statusPicker: document.getElementById('statusPicker'),
  uxTagCloud: document.getElementById('uxTagCloud'),
  reviewNotes: document.getElementById('reviewNotes'),
  saveHint: document.getElementById('saveHint'),
  btnSaveReview: document.getElementById('btnSaveReview'),
  sourceList: document.getElementById('sourceList'),
  exportDialog: document.getElementById('exportDialog'),
  btnCloseExport: document.getElementById('btnCloseExport'),
  exportScopeSelect: document.getElementById('exportScopeSelect'),
  btnCopyBrief: document.getElementById('btnCopyBrief'),
  btnDownloadBrief: document.getElementById('btnDownloadBrief'),
  briefPreview: document.getElementById('briefPreview'),
  lightboxDialog: document.getElementById('lightboxDialog'),
  lightboxCaption: document.getElementById('lightboxCaption'),
  lightboxBody: document.getElementById('lightboxBody'),
  btnCloseLightbox: document.getElementById('btnCloseLightbox'),
  toast: document.getElementById('toast'),
};

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('is-visible');
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.toast.classList.remove('is-visible');
  }, 2400);
}

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function formatBytes(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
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

function computeVisibleNodeIds() {
  const q = state.searchQuery.trim().toLowerCase();
  const visible = new Set();
  for (const n of state.graph.nodes) {
    if (state.activeWave !== 'all' && n.wave !== Number(state.activeWave)) continue;
    if (state.activeStatus !== 'all' && n.status !== state.activeStatus) continue;
    if (q) {
      const hay = [
        n.id,
        n.title,
        n.group,
        MATERIAL_LABELS[n.materialFamily] || n.materialFamily,
        n.notes || '',
        ...(n.knownGaps || []),
        ...(n.sourceFiles || []).map((s) => s.path),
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

  let maxH = 540;
  let xCursor = STAGE_PAD;
  const lanes = [];

  for (const w of state.graph.waves) {
    const list = byWave.get(w.id) || [];
    const cols = list.length > MAX_SINGLE_COL_ROWS ? 2 : 1;
    const rows = Math.ceil(list.length / cols);
    const laneW = cols * NODE_W + (cols - 1) * NODE_GAP_X + LANE_PAD_X * 2;
    const laneH = Math.max(
      260,
      LANE_PAD_TOP + rows * NODE_H + Math.max(0, rows - 1) * NODE_GAP_Y + LANE_PAD_BOTTOM,
    );
    if (STAGE_PAD_TOP + laneH + STAGE_PAD > maxH) maxH = STAGE_PAD_TOP + laneH + STAGE_PAD;
    lanes.push({ wave: w, x: xCursor, y: STAGE_PAD_TOP, width: laneW, height: laneH, nodes: list });

    list.forEach((node, idx) => {
      const col = cols === 1 ? 0 : Math.floor(idx / rows);
      const row = cols === 1 ? idx : idx % rows;
      const nx = xCursor + LANE_PAD_X + col * (NODE_W + NODE_GAP_X);
      const ny = STAGE_PAD_TOP + LANE_PAD_TOP + row * (NODE_H + NODE_GAP_Y);
      state.positions.set(node.id, {
        x: nx,
        y: ny,
        cx: nx + NODE_W / 2,
        cy: ny + NODE_H / 2,
        left: nx,
        right: nx + NODE_W,
        top: ny,
        bottom: ny + NODE_H,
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
  const scaleX = (rect.width - 36) / state.stageWidth;
  const scaleY = (rect.height - 56) / state.stageHeight;
  state.scale = Math.max(0.32, Math.min(1.0, Math.min(scaleX, scaleY)));
  state.panX = Math.max(16, Math.round((rect.width - state.stageWidth * state.scale) / 2));
  state.panY = Math.max(12, Math.round((rect.height - state.stageHeight * state.scale) / 2));
  applyStageTransform();
}

function focusNodeInViewport(nodeId, targetScale = 0.88) {
  const pos = state.positions.get(nodeId);
  const rect = el.graphViewport.getBoundingClientRect();
  if (!pos || rect.width <= 0 || rect.height <= 0) return;
  state.scale = Math.max(0.45, Math.min(1.25, targetScale));
  state.panX = Math.round(rect.width / 2 - pos.cx * state.scale);
  state.panY = Math.round(rect.height / 2 - pos.cy * state.scale);
  applyStageTransform();
}

function renderSummaryAndFilters() {
  const nodes = state.graph.nodes;
  const passed = nodes.filter((n) => n.status === 'passed').length;
  const needsFix = nodes.filter((n) => n.status === 'needs_fix').length;
  const inProg = nodes.filter((n) => n.status === 'in_progress').length;
  el.progressSummary.textContent = `已通过 ${passed} / ${nodes.length} · 需修改 ${needsFix} · 重构中 ${inProg} · ${state.graph.edges.length} 条路径`;

  const waveCounts = new Map();
  for (const n of nodes) waveCounts.set(n.wave, (waveCounts.get(n.wave) || 0) + 1);

  const pillsHtml = [
    `<button type="button" class="wave-pill${state.activeWave === 'all' ? ' is-active' : ''}" data-wave="all">全部<span class="wave-pill-count">${nodes.length}</span></button>`,
    ...state.graph.waves.map(
      (w) =>
        `<button type="button" class="wave-pill${String(state.activeWave) === String(w.id) ? ' is-active' : ''}" data-wave="${w.id}">W${w.id} ${escapeHtml(w.title)}<span class="wave-pill-count">${waveCounts.get(w.id) || 0}</span></button>`,
    ),
  ].join('');
  el.wavePills.innerHTML = pillsHtml;

  el.wavePills.querySelectorAll('.wave-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeWave = btn.dataset.wave || 'all';
      renderSummaryAndFilters();
      updateGraphHighlight();
      renderListTable();
    });
  });

  if (el.journeySelect.options.length === 0) {
    const opts = [
      '<option value="none">关闭链路高亮</option>',
      ...state.graph.journeys.map((j) => `<option value="${escapeHtml(j.id)}">${escapeHtml(j.name)}</option>`),
    ];
    el.journeySelect.innerHTML = opts.join('');
  }
  el.journeySelect.value = state.activeJourney;
}

function renderGraphDom() {
  const lanes = computeLayout();
  el.graphStage.style.width = `${state.stageWidth}px`;
  el.graphStage.style.height = `${state.stageHeight}px`;

  el.laneLayer.innerHTML = lanes
    .map((lane) => {
      const doneCount = lane.nodes.filter((n) => n.status === 'passed').length;
      return `
        <div class="wave-lane" style="left:${lane.x}px;top:${lane.y}px;width:${lane.width}px;height:${lane.height}px">
          <div class="wave-lane-head">
            <span class="wave-lane-title">${escapeHtml(lane.wave.name)} · ${escapeHtml(lane.wave.title)}</span>
            <span class="wave-lane-sub">${doneCount}/${lane.nodes.length}</span>
          </div>
        </div>
      `;
    })
    .join('');

  el.nodeLayer.innerHTML = state.graph.nodes
    .map((n) => {
      const pos = state.positions.get(n.id);
      const hasNote = Boolean(n.notes && n.notes.trim()) || (n.uxTags && n.uxTags.length > 0);
      return `
        <div class="g-node" data-node-id="${escapeHtml(n.id)}" style="left:${pos.x}px;top:${pos.y}px" role="button" tabindex="0">
          <div class="g-node-top">
            <span class="g-node-status"><i class="dot dot-${escapeHtml(n.status)}"></i>${STATUS_LABELS[n.status] || n.status}</span>
            <span class="g-node-badges">
              ${hasNote ? '<span class="micro-tag is-note">有批注</span>' : ''}
              <span class="micro-tag">T${escapeHtml(n.track)}</span>
            </span>
          </div>
          <div class="g-node-title" title="${escapeHtml(n.title)}">${escapeHtml(n.title)}</div>
          <div class="g-node-foot">
            <span class="g-node-id">${escapeHtml(n.id)}</span>
            <span>${MATERIAL_LABELS[n.materialFamily] || n.materialFamily}</span>
          </div>
        </div>
      `;
    })
    .join('');

  el.nodeLayer.querySelectorAll('.g-node').forEach((card) => {
    const nid = card.dataset.nodeId;
    card.addEventListener('click', (ev) => {
      ev.stopPropagation();
      selectNode(nid, false);
    });
    card.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      selectNode(nid, true);
    });
    card.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        selectNode(nid, false);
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

  renderSvgEdges();
  updateGraphHighlight();
}

function buildEdgePath(fromPos, toPos, fromWave, toWave, idxOffset) {
  if (fromWave === toWave && fromPos.col === toPos.col) {
    // Same-column vertical loop routed cleanly along the right gutter
    const sideX = Math.max(fromPos.right, toPos.right) + 22 + (idxOffset % 3) * 8;
    const midY = (fromPos.cy + toPos.cy) / 2;
    return {
      d: `M ${fromPos.right} ${fromPos.cy} C ${sideX} ${fromPos.cy}, ${sideX} ${toPos.cy}, ${toPos.right} ${toPos.cy}`,
      lx: sideX + 4,
      ly: midY,
    };
  }
  // Long skip edges (>= 2 waves apart) arch gracefully above swimlanes instead of crossing middle cards
  if (Math.abs(toWave - fromWave) >= 2) {
    const archY = Math.max(12, STAGE_PAD_TOP - 16 - (idxOffset % 4) * 11);
    const midX = (fromPos.cx + toPos.cx) / 2;
    return {
      d: `M ${fromPos.cx} ${fromPos.top} C ${fromPos.cx} ${archY}, ${toPos.cx} ${archY}, ${toPos.cx} ${toPos.top}`,
      lx: midX,
      ly: archY + 6,
    };
  }
  const goingRight = toPos.left >= fromPos.right;
  const x1 = goingRight ? fromPos.right : fromPos.left;
  const y1 = fromPos.cy;
  const x2 = goingRight ? toPos.left : toPos.right;
  const y2 = toPos.cy;
  const dx = Math.max(42, Math.abs(x2 - x1) * 0.42);
  const c1x = goingRight ? x1 + dx : x1 - dx;
  const c2x = goingRight ? x2 - dx : x2 + dx;
  return {
    d: `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`,
    lx: (x1 + x2) / 2,
    ly: (y1 + y2) / 2,
  };
}

function renderSvgEdges() {
  const svgNS = 'http://www.w3.org/2000/svg';
  el.edgeLayer.setAttribute('width', String(state.stageWidth));
  el.edgeLayer.setAttribute('height', String(state.stageHeight));
  el.edgeLayer.setAttribute('viewBox', `0 0 ${state.stageWidth} ${state.stageHeight}`);

  const defs = `
    <defs>
      <marker id="arrowDefault" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--edge-default)"></path>
      </marker>
      <marker id="arrowIn" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--edge-in)"></path>
      </marker>
      <marker id="arrowOut" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--edge-out)"></path>
      </marker>
      <marker id="arrowJourney" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="var(--accent)"></path>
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
      return `<path class="edge-path" data-idx="${i}" data-from="${escapeHtml(e.from)}" data-to="${escapeHtml(e.to)}" data-lx="${geom.lx.toFixed(1)}" data-ly="${geom.ly.toFixed(1)}" d="${geom.d}" marker-end="url(#arrowDefault)"></path>`;
    })
    .join('');

  el.edgeLayer.innerHTML = `${defs}<g id="edgePathGroup">${paths}</g><g id="edgeLabelGroup"></g>`;
  void svgNS;
}

function updateGraphHighlight() {
  const visible = computeVisibleNodeIds();
  const activeFocusId = state.hoveredId || state.selectedId;
  const journey = state.graph.journeys.find((j) => j.id === state.activeJourney) || null;
  const journeySet = journey ? new Set(journey.nodeIds) : null;

  const incomingSet = new Set();
  const outgoingSet = new Set();
  if (activeFocusId) {
    for (const e of state.graph.edges) {
      if (e.to === activeFocusId) incomingSet.add(e.from);
      if (e.from === activeFocusId) outgoingSet.add(e.to);
    }
  }

  el.nodeLayer.querySelectorAll('.g-node').forEach((card) => {
    const id = card.dataset.nodeId;
    const isVis = visible.has(id);
    card.classList.toggle('is-selected', id === state.selectedId);
    card.classList.toggle('is-related-in', Boolean(activeFocusId && incomingSet.has(id)));
    card.classList.toggle('is-related-out', Boolean(activeFocusId && outgoingSet.has(id)));
    card.classList.toggle('is-journey', Boolean(journeySet && journeySet.has(id)));

    let dim = !isVis;
    if (!dim && journeySet) {
      dim = !journeySet.has(id);
    } else if (!dim && state.hoveredId) {
      dim = id !== state.hoveredId && !incomingSet.has(id) && !outgoingSet.has(id);
    }
    card.classList.toggle('is-dimmed', dim);
  });

  const labelGroup = el.edgeLayer.querySelector('#edgeLabelGroup');
  const activeLabels = [];

  el.edgeLayer.querySelectorAll('.edge-path').forEach((p) => {
    const from = p.dataset.from;
    const to = p.dataset.to;
    const idx = Number(p.dataset.idx);
    const edge = state.graph.edges[idx];
    const bothVisible = visible.has(from) && visible.has(to);

    let clsIn = false;
    let clsOut = false;
    let clsJourney = false;
    let dim = !bothVisible;

    if (bothVisible) {
      if (activeFocusId && to === activeFocusId) {
        clsIn = true;
        dim = false;
      } else if (activeFocusId && from === activeFocusId) {
        clsOut = true;
        dim = false;
      } else if (journeySet && journeySet.has(from) && journeySet.has(to)) {
        clsJourney = true;
        dim = false;
      } else if (activeFocusId || journeySet) {
        dim = true;
      }
    }

    p.classList.toggle('is-in', clsIn);
    p.classList.toggle('is-out', clsOut);
    p.classList.toggle('is-journey', clsJourney);
    p.classList.toggle('is-dimmed', dim);
    p.setAttribute(
      'marker-end',
      clsIn ? 'url(#arrowIn)' : clsOut ? 'url(#arrowOut)' : clsJourney ? 'url(#arrowJourney)' : 'url(#arrowDefault)',
    );

    if ((clsIn || clsOut) && state.hoveredId && edge?.label && activeLabels.length < 8) {
      activeLabels.push({
        lx: Number(p.dataset.lx),
        ly: Number(p.dataset.ly),
        text: edge.label,
      });
    }
  });

  if (labelGroup) {
    labelGroup.innerHTML = activeLabels
      .map((item) => {
        const w = Math.max(58, item.text.length * 11 + 14);
        const h = 22;
        return `
          <g transform="translate(${(item.lx - w / 2).toFixed(1)}, ${(item.ly - h / 2).toFixed(1)})">
            <rect class="edge-label-bg" width="${w}" height="${h}"></rect>
            <text class="edge-label-pill" x="${w / 2}" y="15" text-anchor="middle">${escapeHtml(item.text)}</text>
          </g>
        `;
      })
      .join('');
  }
}

function renderListTable() {
  const visible = computeVisibleNodeIds();
  const rows = state.graph.nodes
    .filter((n) => visible.has(n.id))
    .map((n) => {
      const noteText = n.notes?.trim() || (n.knownGaps && n.knownGaps[0]) || '—';
      return `
        <tr data-node-id="${escapeHtml(n.id)}" class="${n.id === state.selectedId ? 'is-selected' : ''}">
          <td>
            <div class="table-node-title">${escapeHtml(n.title)}</div>
            <div class="table-node-id">${escapeHtml(n.id)}</div>
          </td>
          <td>W${n.wave}</td>
          <td>${MATERIAL_LABELS[n.materialFamily] || n.materialFamily}</td>
          <td>Track ${escapeHtml(n.track)}</td>
          <td><span class="g-node-status"><i class="dot dot-${escapeHtml(n.status)}"></i>${STATUS_LABELS[n.status] || n.status}</span></td>
          <td>${n.officialRefs.length} 张</td>
          <td>${n.assets.length} 个</td>
          <td>${escapeHtml(noteText.slice(0, 68))}${noteText.length > 68 ? '…' : ''}</td>
        </tr>
      `;
    })
    .join('');

  el.listTableBody.innerHTML =
    rows || '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:28px;">没有匹配当前筛选条件的页面节点</td></tr>';

  el.listTableBody.querySelectorAll('tr[data-node-id]').forEach((tr) => {
    tr.addEventListener('click', () => {
      selectNode(tr.dataset.nodeId, false);
    });
  });
}

function syncLiveIframe(node, forceReload = false) {
  const baseUrl = state.graph.meta.gamePreviewUrl;
  const targetUrl = `${baseUrl}/?reviewNode=${encodeURIComponent(node.reviewNodeId)}`;
  el.liveNodeBadge.textContent = node.reviewNodeId;
  el.liveNodeBadge.title = `?reviewNode=${node.reviewNodeId}`;
  el.linkOpenExternal.href = targetUrl;

  if (!state.iframeLoadedOnce || forceReload) {
    state.iframeLoadedOnce = true;
    el.liveGameFrame.src = targetUrl;
    return;
  }

  try {
    if (el.liveGameFrame.contentWindow) {
      el.liveGameFrame.contentWindow.postMessage(
        { type: 'snjlw-review-goto', nodeId: node.reviewNodeId },
        '*',
      );
      return;
    }
  } catch {
    // fallback to full src change
  }
  el.liveGameFrame.src = targetUrl;
}

function renderOfficialRefViewer(node) {
  const refs = node.officialRefs || [];
  if (refs.length === 0) {
    el.refCounter.textContent = '0 / 0';
    el.refMainImg.removeAttribute('src');
    el.refCaption.textContent = '暂无官方参考图';
    el.refThumbs.innerHTML = '';
    return;
  }
  const idx = Math.max(0, Math.min(state.activeRefIdx, refs.length - 1));
  state.activeRefIdx = idx;
  const activeRef = refs[idx];
  el.refCounter.textContent = `${idx + 1} / ${refs.length}`;
  el.refMainImg.src = activeRef.url;
  el.refMainImg.alt = activeRef.label;
  el.refCaption.textContent = activeRef.label;

  el.refThumbs.innerHTML = refs
    .map(
      (r, i) =>
        `<button type="button" class="ref-thumb-btn${i === idx ? ' is-active' : ''}" data-ref-idx="${i}">${escapeHtml(r.label)}</button>`,
    )
    .join('');

  el.refThumbs.querySelectorAll('.ref-thumb-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRefIdx = Number(btn.dataset.refIdx || 0);
      renderOfficialRefViewer(node);
    });
  });
}

function renderAssetGrid(node) {
  if (state.activeTab !== 'assets') {
    el.assetGrid.innerHTML = '';
    return;
  }
  const assets = node.assets || [];
  if (assets.length === 0) {
    el.assetGrid.innerHTML =
      '<div class="info-block" style="grid-column:1/-1;color:var(--text-muted)">该节点主要使用代码材质框架渲染，无独立切片图片。</div>';
    return;
  }
  el.assetGrid.innerHTML = assets
    .slice(0, 60)
    .map((a) => {
      const dimText = a.width && a.height ? `${a.width}×${a.height}` : a.ext.replace('.', '').toUpperCase();
      const hashBadge = a.contentHashed ? '已哈希' : '无哈希';
      return `
        <div class="asset-card">
          <div class="asset-preview matte-${state.activeMatte}">
            <img src="${a.url}" alt="${escapeHtml(a.name)}" />
          </div>
          <div class="asset-meta">
            <div class="asset-name" title="${escapeHtml(a.relPath)}">${escapeHtml(a.name)}</div>
            <div class="asset-dims">
              <span>${dimText} · ${formatBytes(a.bytes)}</span>
              <span>${hashBadge}</span>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderInspector(node, forceIframeReload = false) {
  if (!node) return;

  el.inspTitle.textContent = node.title;
  el.inspMetaBadges.innerHTML = `
    <span class="micro-tag">Wave ${node.wave}</span>
    <span class="micro-tag">${MATERIAL_LABELS[node.materialFamily] || node.materialFamily}</span>
    <span class="micro-tag">Track ${escapeHtml(node.track)}</span>
    <span class="g-node-status"><i class="dot dot-${escapeHtml(node.status)}"></i>${STATUS_LABELS[node.status] || node.status}</span>
  `;

  // Edge navigation strip
  const incoming = state.graph.edges.filter((e) => e.to === node.id);
  const outgoing = state.graph.edges.filter((e) => e.from === node.id);
  const navChips = [
    ...incoming.map((e) => {
      const src = state.nodeMap.get(e.from);
      return `<button type="button" class="edge-jump-btn" data-jump-id="${escapeHtml(e.from)}"><span class="edge-dir is-in">←</span>${escapeHtml(src?.title || e.from)}</button>`;
    }),
    ...outgoing.map((e) => {
      const dst = state.nodeMap.get(e.to);
      return `<button type="button" class="edge-jump-btn" data-jump-id="${escapeHtml(e.to)}"><span class="edge-dir is-out">→</span>${escapeHtml(dst?.title || e.to)}</button>`;
    }),
  ];
  el.edgeNavStrip.innerHTML =
    navChips.join('') || '<span style="font-size:12px;color:var(--text-muted)">独立入口节点</span>';
  el.edgeNavStrip.querySelectorAll('.edge-jump-btn').forEach((btn) => {
    btn.addEventListener('click', () => selectNode(btn.dataset.jumpId, true));
  });

  // Tab 1: Live Game + Official Ref + Gaps
  syncLiveIframe(node, forceIframeReload);
  state.activeRefIdx = 0;
  renderOfficialRefViewer(node);

  const gaps = node.knownGaps || [];
  if (gaps.length > 0) {
    el.gapsBlock.classList.remove('is-hidden');
    el.gapList.innerHTML = gaps.map((g) => `<li>${escapeHtml(g)}</li>`).join('');
  } else {
    el.gapsBlock.classList.add('is-hidden');
  }

  // Tab 2: Checklist & Topology
  el.checklistItems.innerHTML = (node.checklist || [])
    .map((item, i) => {
      const checked = Boolean(node.checklistDone?.[String(i)]);
      return `
        <label class="check-row${checked ? ' is-checked' : ''}">
          <input type="checkbox" data-check-idx="${i}" ${checked ? 'checked' : ''} />
          <span>${escapeHtml(item)}</span>
        </label>
      `;
    })
    .join('');
  el.checklistItems.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const idx = cb.dataset.checkIdx;
      const nextMap = { ...(node.checklistDone || {}), [idx]: cb.checked };
      node.checklistDone = nextMap;
      cb.closest('.check-row')?.classList.toggle('is-checked', cb.checked);
      await persistReview(node, false);
    });
  });

  el.topoIncoming.innerHTML =
    incoming
      .map((e) => {
        const src = state.nodeMap.get(e.from);
        return `
          <button type="button" class="topo-item" data-jump-id="${escapeHtml(e.from)}">
            <span class="topo-item-title">${escapeHtml(src?.title || e.from)}</span>
            <span class="topo-item-edge">${escapeHtml(e.label)}</span>
          </button>
        `;
      })
      .join('') || '<div style="font-size:12px;color:var(--text-muted)">无上游节点</div>';

  el.topoOutgoing.innerHTML =
    outgoing
      .map((e) => {
        const dst = state.nodeMap.get(e.to);
        return `
          <button type="button" class="topo-item" data-jump-id="${escapeHtml(e.to)}">
            <span class="topo-item-title">${escapeHtml(dst?.title || e.to)}</span>
            <span class="topo-item-edge">${escapeHtml(e.label)}</span>
          </button>
        `;
      })
      .join('') || '<div style="font-size:12px;color:var(--text-muted)">终端状态节点</div>';

  el.panelChecklist.querySelectorAll('.topo-item').forEach((btn) => {
    btn.addEventListener('click', () => selectNode(btn.dataset.jumpId, true));
  });

  // Tab 3: Assets
  el.assetReportBanner.classList.add('is-hidden');
  renderAssetGrid(node);

  // Tab 4: Review status, UX tags, notes, source files
  state.draftStatus = node.status;
  state.draftTags = new Set(node.uxTags || []);
  el.reviewNotes.value = node.notes || '';
  el.saveHint.textContent = node.updatedAt
    ? `上次保存：${new Date(node.updatedAt).toLocaleString('zh-CN', { hour12: false })}`
    : '尚未保存本地批注';

  el.statusPicker.querySelectorAll('.status-opt').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.status === state.draftStatus);
  });

  el.uxTagCloud.innerHTML = (state.graph.uxTags || [])
    .map(
      (tag) =>
        `<button type="button" class="ux-chip${state.draftTags.has(tag) ? ' is-active' : ''}" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`,
    )
    .join('');

  el.uxTagCloud.querySelectorAll('.ux-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const t = chip.dataset.tag;
      if (state.draftTags.has(t)) state.draftTags.delete(t);
      else state.draftTags.add(t);
      chip.classList.toggle('is-active', state.draftTags.has(t));
    });
  });

  el.sourceList.innerHTML = (node.sourceFiles || [])
    .map(
      (sf) => `
        <div class="source-row">
          <span class="source-path" title="${escapeHtml(sf.path)}">${escapeHtml(sf.path)}</span>
          <button type="button" class="mini-btn" data-copy-path="${escapeHtml(sf.path)}">复制路径</button>
        </div>
      `,
    )
    .join('');
  el.sourceList.querySelectorAll('[data-copy-path]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await copyText(btn.dataset.copyPath);
      showToast('已复制源码路径');
    });
  });
}

async function persistReview(node, announce = true) {
  const payload = {
    status: state.draftStatus,
    notes: el.reviewNotes.value,
    uxTags: Array.from(state.draftTags),
    checklistDone: node.checklistDone || {},
  };
  const res = await fetch(`/api/review/${encodeURIComponent(node.id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    showToast('保存失败，请检查本地审查服务状态');
    return;
  }
  const data = await res.json();
  node.status = data.review.status || node.status;
  node.notes = data.review.notes;
  node.uxTags = data.review.uxTags;
  node.checklistDone = data.review.checklistDone;
  node.updatedAt = data.review.updatedAt;

  // Refresh card visual state & header counters without disturbing pan/zoom
  const card = el.nodeLayer.querySelector(`.g-node[data-node-id="${CSS.escape(node.id)}"]`);
  if (card) {
    const statusSpan = card.querySelector('.g-node-status');
    if (statusSpan) {
      statusSpan.innerHTML = `<i class="dot dot-${escapeHtml(node.status)}"></i>${STATUS_LABELS[node.status] || node.status}`;
    }
    const badges = card.querySelector('.g-node-badges');
    const hasNote = Boolean(node.notes && node.notes.trim()) || (node.uxTags && node.uxTags.length > 0);
    if (badges) {
      badges.innerHTML = `${hasNote ? '<span class="micro-tag is-note">有批注</span>' : ''}<span class="micro-tag">T${escapeHtml(node.track)}</span>`;
    }
  }

  el.inspMetaBadges.innerHTML = `
    <span class="micro-tag">Wave ${node.wave}</span>
    <span class="micro-tag">${MATERIAL_LABELS[node.materialFamily] || node.materialFamily}</span>
    <span class="micro-tag">Track ${escapeHtml(node.track)}</span>
    <span class="g-node-status"><i class="dot dot-${escapeHtml(node.status)}"></i>${STATUS_LABELS[node.status] || node.status}</span>
  `;
  el.saveHint.textContent = `已保存：${new Date(node.updatedAt).toLocaleString('zh-CN', { hour12: false })}`;
  renderSummaryAndFilters();
  renderListTable();
  if (announce) showToast(`已保存「${node.title}」的审查记录`);
}

function selectNode(nodeId, centerInCanvas = false) {
  const node = state.nodeMap.get(nodeId);
  if (!node) return;
  state.selectedId = nodeId;
  if (!state.inspectorOpen) {
    state.inspectorOpen = true;
    el.inspector.classList.remove('is-hidden');
    el.btnReopenInspector.classList.add('is-hidden');
  }
  renderInspector(node, false);
  updateGraphHighlight();
  renderListTable();
  if (centerInCanvas && state.viewMode === 'graph') {
    focusNodeInViewport(nodeId, Math.max(state.scale, 0.85));
  }
}

function setActiveTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.insp-tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  el.panelCompare.classList.toggle('is-hidden', tabName !== 'compare');
  el.panelChecklist.classList.toggle('is-hidden', tabName !== 'checklist');
  el.panelAssets.classList.toggle('is-hidden', tabName !== 'assets');
  el.panelReview.classList.toggle('is-hidden', tabName !== 'review');
  const node = state.nodeMap.get(state.selectedId);
  if (node) renderAssetGrid(node);
}

function setupPanZoom() {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let originPanX = 0;
  let originPanY = 0;

  el.graphViewport.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    if (ev.target.closest('.g-node')) return;
    dragging = true;
    startX = ev.clientX;
    startY = ev.clientY;
    originPanX = state.panX;
    originPanY = state.panY;
    el.graphViewport.classList.add('is-panning');
    el.graphViewport.setPointerCapture(ev.pointerId);
  });

  el.graphViewport.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    state.panX = originPanX + (ev.clientX - startX);
    state.panY = originPanY + (ev.clientY - startY);
    applyStageTransform();
  });

  const endDrag = () => {
    dragging = false;
    el.graphViewport.classList.remove('is-panning');
  };
  el.graphViewport.addEventListener('pointerup', endDrag);
  el.graphViewport.addEventListener('pointercancel', endDrag);

  el.graphViewport.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const rect = el.graphViewport.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const prevScale = state.scale;
      const factor = ev.deltaY < 0 ? 1.1 : 0.91;
      const nextScale = Math.max(0.3, Math.min(1.65, prevScale * factor));
      const worldX = (mx - state.panX) / prevScale;
      const worldY = (my - state.panY) / prevScale;
      state.scale = nextScale;
      state.panX = mx - worldX * nextScale;
      state.panY = my - worldY * nextScale;
      applyStageTransform();
    },
    { passive: false },
  );

  el.btnZoomIn.addEventListener('click', () => {
    state.scale = Math.min(1.65, Number((state.scale + 0.12).toFixed(2)));
    applyStageTransform();
  });
  el.btnZoomOut.addEventListener('click', () => {
    state.scale = Math.max(0.3, Number((state.scale - 0.12).toFixed(2)));
    applyStageTransform();
  });
  el.btnFitAll.addEventListener('click', () => fitGraphToViewport());
  el.btnFocusSelected.addEventListener('click', () => focusNodeInViewport(state.selectedId, 0.92));
}

async function openExportDialog() {
  const scope = el.exportScopeSelect.value;
  const res = await fetch(`/api/export-brief?scope=${encodeURIComponent(scope)}`);
  const data = await res.json();
  el.briefPreview.textContent = data.markdown || '';
  if (!el.exportDialog.open) el.exportDialog.showModal();
}

function wireEvents() {
  el.searchInput.addEventListener('input', () => {
    state.searchQuery = el.searchInput.value;
    updateGraphHighlight();
    renderListTable();
  });

  el.journeySelect.addEventListener('change', () => {
    state.activeJourney = el.journeySelect.value;
    updateGraphHighlight();
  });

  el.statusSelect.addEventListener('change', () => {
    state.activeStatus = el.statusSelect.value;
    updateGraphHighlight();
    renderListTable();
  });

  el.btnViewGraph.addEventListener('click', () => {
    state.viewMode = 'graph';
    el.btnViewGraph.classList.add('is-active');
    el.btnViewList.classList.remove('is-active');
    el.btnViewGraph.setAttribute('aria-selected', 'true');
    el.btnViewList.setAttribute('aria-selected', 'false');
    el.graphPane.classList.remove('is-hidden');
    el.listPane.classList.add('is-hidden');
  });

  el.btnViewList.addEventListener('click', () => {
    state.viewMode = 'list';
    el.btnViewList.classList.add('is-active');
    el.btnViewGraph.classList.remove('is-active');
    el.btnViewList.setAttribute('aria-selected', 'true');
    el.btnViewGraph.setAttribute('aria-selected', 'false');
    el.listPane.classList.remove('is-hidden');
    el.graphPane.classList.add('is-hidden');
  });

  el.btnTheme.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const next = isDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('snjlw_review_theme', next);
    } catch {
      // ignore
    }
  });

  el.btnExpandInspector.addEventListener('click', () => {
    state.inspectorWide = !state.inspectorWide;
    el.inspector.classList.toggle('is-wide', state.inspectorWide);
    document.querySelector('.workspace')?.classList.toggle('is-wide-inspector', state.inspectorWide);
  });

  el.btnToggleInspector.addEventListener('click', () => {
    state.inspectorOpen = false;
    el.inspector.classList.add('is-hidden');
    el.btnReopenInspector.classList.remove('is-hidden');
  });

  el.btnReopenInspector.addEventListener('click', () => {
    state.inspectorOpen = true;
    el.inspector.classList.remove('is-hidden');
    el.btnReopenInspector.classList.add('is-hidden');
  });

  document.querySelectorAll('.insp-tab').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  });

  el.btnReloadIframe.addEventListener('click', () => {
    const node = state.nodeMap.get(state.selectedId);
    if (node) syncLiveIframe(node, true);
  });

  const openLightbox = () => {
    const node = state.nodeMap.get(state.selectedId);
    const ref = node?.officialRefs?.[state.activeRefIdx];
    if (!ref) return;
    el.lightboxCaption.textContent = `${node.title} · ${ref.label}`;
    el.lightboxBody.innerHTML = `<img src="${ref.url}" alt="${escapeHtml(ref.label)}" />`;
    el.lightboxDialog.showModal();
  };
  el.btnOpenLightbox.addEventListener('click', openLightbox);
  el.refViewerWrap.addEventListener('click', openLightbox);
  el.btnCloseLightbox.addEventListener('click', () => {
    el.lightboxDialog.close();
    el.lightboxBody.innerHTML = '';
  });
  el.lightboxDialog.addEventListener('close', () => {
    el.lightboxBody.innerHTML = '';
  });

  document.querySelectorAll('.matte-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeMatte = btn.dataset.matte || 'magenta';
      document.querySelectorAll('.matte-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      const node = state.nodeMap.get(state.selectedId);
      if (node) renderAssetGrid(node);
    });
  });

  el.btnRunAssetReport.addEventListener('click', async () => {
    const node = state.nodeMap.get(state.selectedId);
    if (!node) return;
    el.btnRunAssetReport.disabled = true;
    el.assetReportBanner.classList.remove('is-hidden', 'is-ok', 'is-fail');
    el.assetReportBanner.textContent = '正在扫描透明通道与像素尺寸…';
    try {
      const res = await fetch(`/api/asset-report/${encodeURIComponent(node.id)}`);
      const data = await res.json();
      const ok = Boolean(data.ok);
      el.assetReportBanner.classList.add(ok ? 'is-ok' : 'is-fail');
      if (data.report?.files) {
        const problemCount = data.report.files.reduce((acc, f) => acc + (f.problems?.length || 0), 0);
        el.assetReportBanner.textContent = ok
          ? `Alpha 通道质检通过：共扫描 ${data.checkedCount} 张 PNG，发现 ${problemCount} 处边缘或尺寸异常。`
          : `发现 ${problemCount} 处异常（共 ${data.checkedCount} 张 PNG），请优先清理白边或补齐透明通道。`;
      } else {
        el.assetReportBanner.textContent = data.message || (ok ? '质检通过' : data.error || '质检失败');
      }
    } catch {
      el.assetReportBanner.classList.add('is-fail');
      el.assetReportBanner.textContent = '质检接口请求失败';
    } finally {
      el.btnRunAssetReport.disabled = false;
    }
  });

  el.statusPicker.querySelectorAll('.status-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.draftStatus = btn.dataset.status || 'pending';
      el.statusPicker.querySelectorAll('.status-opt').forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });

  el.btnSaveReview.addEventListener('click', async () => {
    const node = state.nodeMap.get(state.selectedId);
    if (node) await persistReview(node, true);
  });

  el.btnExportBrief.addEventListener('click', openExportDialog);
  el.exportScopeSelect.addEventListener('change', openExportDialog);
  el.btnCloseExport.addEventListener('click', () => el.exportDialog.close());
  el.btnCopyBrief.addEventListener('click', async () => {
    await copyText(el.briefPreview.textContent || '');
    showToast('修改单已复制到剪贴板');
  });
  el.btnDownloadBrief.addEventListener('click', () => {
    const blob = new Blob([el.briefPreview.textContent || ''], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `snjlw-review-brief-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('已下载 Markdown 修改单');
  });
}

async function init() {
  try {
    const savedTheme = localStorage.getItem('snjlw_review_theme');
    if (savedTheme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  } catch {
    // ignore
  }

  setupPanZoom();
  wireEvents();

  const res = await fetch('/api/graph', { cache: 'no-store' });
  const data = await res.json();
  state.graph = data;
  state.nodeMap = new Map(data.nodes.map((n) => [n.id, n]));

  renderSummaryAndFilters();
  renderGraphDom();
  renderListTable();

  const initialNode = state.nodeMap.has('splash') ? 'splash' : data.nodes[0]?.id;
  if (initialNode) {
    selectNode(initialNode, false);
  }
  // Frame Wave 0–2 at a crisp readable scale initially (user can click "适配全图" anytime)
  state.scale = 0.72;
  state.panX = 16;
  state.panY = 8;
  applyStageTransform();
}

init().catch((err) => {
  console.error(err);
  el.progressSummary.textContent = '加载图谱失败，请检查服务端日志';
});
