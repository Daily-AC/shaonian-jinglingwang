import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { useRef } from 'react';
import {
  MANOR_MIN_SAFE_FIT,
  MANOR_MIN_SAFE_FIT_Y,
  STAGE_WIDE_MAX_WIDTH,
  STAGE_WIDE_MIN_WIDTH,
  computeManorLandscapeFit,
  computeWideLandscapeStageWidth,
  useManorLandscapeFit,
  useWideLandscapeStageWidth,
} from '../../../src/utils/stageViewportFit.ts';
import { act, h, mount, one, unmount } from '../dom.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');

function collectCssFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectCssFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.css')) out.push(full);
  }
  return out.sort();
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

test('static CSS guard: zero tan/atan2/trig functions across all src/**/*.css (WebKit Bug #263000 & Chromium <111)', () => {
  const cssFiles = collectCssFiles(path.join(ROOT, 'src'));
  assert.ok(cssFiles.length >= 20, `expected >= 20 CSS files under src/, got ${cssFiles.length}`);

  const forbiddenTrig = /\b(?:atan2|tan|sin|cos|asin|acos|atan)\s*\(/i;
  const violations = [];
  for (const file of cssFiles) {
    const clean = stripCssComments(fs.readFileSync(file, 'utf8'));
    const lines = clean.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(forbiddenTrig);
      if (m) {
        const rel = path.relative(ROOT, file).replace(/\\/g, '/');
        violations.push(`${rel}:${i + 1}: ${m[0]}`);
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Found CSS trig functions that collapse to 0 in Safari 15.4-16.x (WebKit #263000) or fail in Chromium <111:\n${violations.join('\n')}`,
  );
});

test('static CSS fallback guard: ManorHud, SettingsDeskScene, and FairBuilderScene retain safe non-zero fallbacks', () => {
  const manorCss = stripCssComments(fs.readFileSync(path.join(ROOT, 'src/v2/overworld/ManorHud.css'), 'utf8'));
  const settingsCss = stripCssComments(fs.readFileSync(path.join(ROOT, 'src/components/scenes/SettingsDeskScene.css'), 'utf8'));
  const builderCss = stripCssComments(fs.readFileSync(path.join(ROOT, 'src/features/pvp/FairBuilderScene.css'), 'utf8'));

  assert.match(manorCss, /--manor-fit-safe:\s*var\(--manor-fit,\s*1\)/);
  assert.match(manorCss, /scale:\s*var\(--manor-fit-safe,\s*1\)\s+var\(--manor-fit-y-safe,\s*1\)/);
  assert.match(manorCss, /left:\s*calc\(602px\s*-\s*var\(--dock-step,\s*88px\)\)/);
  assert.match(manorCss, /left:\s*calc\(602px\s*\+\s*var\(--dock-step,\s*88px\)\)/);
  assert.match(settingsCss, /width:\s*var\(--desk-stage-width,\s*var\(--stage-w,\s*1280px\)\)/);
  assert.match(builderCss, /width:\s*var\(--fb-stage-width,\s*var\(--stage-w,\s*1280px\)\)/);
});

test('computeManorLandscapeFit matches exact design formula across iPad, phone, notch, and desktop viewports', () => {
  // iPad Air landscape (2360x1640 @2x => 1180x820 CSS, exact player u572 device)
  const ipadAir = computeManorLandscapeFit({
    viewportWidth: 1180,
    viewportHeight: 820,
    safeInsetLeft: 0,
    safeInsetRight: 0,
    safeInsetBottom: 20,
  });
  assert.equal(ipadAir.fitX, 1);
  assert.equal(ipadAir.fitY, 1);
  assert.equal(ipadAir.dockRisePx, 0);

  // Classic iPad landscape (1024x768)
  const ipadClassic = computeManorLandscapeFit({ viewportWidth: 1024, viewportHeight: 768 });
  assert.deepEqual(ipadClassic, { fitX: 1, fitY: 1, dockRisePx: 0 });

  // Narrow near-square landscape with heavy notch insets (391x390, side=47, bottom=21)
  const narrowNotch = computeManorLandscapeFit({
    viewportWidth: 391,
    viewportHeight: 390,
    safeInsetLeft: 47,
    safeInsetRight: 47,
    safeInsetBottom: 21,
  });
  assert.ok(Math.abs(narrowNotch.fitX - 297 / 391) < 1e-5, `expected ~0.759591, got ${narrowNotch.fitX}`);
  assert.equal(narrowNotch.fitY, 0.8);
  assert.equal(narrowNotch.dockRisePx, 0);

  // Compact landscape SE with notch & home bar (568x320, side=44, bottom=34)
  const seLandscape = computeManorLandscapeFit({
    viewportWidth: 568,
    viewportHeight: 320,
    safeInsetLeft: 44,
    safeInsetRight: 44,
    safeInsetBottom: 34,
  });
  assert.ok(Math.abs(seLandscape.fitX - 480 / 568) < 1e-5);
  assert.equal(seLandscape.fitY, seLandscape.fitX);
  assert.equal(seLandscape.dockRisePx, 67.5);

  // Short 16:9 landscape with home bar (667x375, side=0, bottom=34)
  const shortLandscape = computeManorLandscapeFit({
    viewportWidth: 667,
    viewportHeight: 375,
    safeInsetLeft: 0,
    safeInsetRight: 0,
    safeInsetBottom: 34,
  });
  assert.deepEqual(shortLandscape, { fitX: 1, fitY: 1, dockRisePx: 68 });

  // Ultrawide landscape iPhone (844x390, side=47, bottom=21): 750 > 693.33 => fitX=1
  const iphoneLandscape = computeManorLandscapeFit({
    viewportWidth: 844,
    viewportHeight: 390,
    safeInsetLeft: 47,
    safeInsetRight: 47,
    safeInsetBottom: 21,
  });
  assert.deepEqual(iphoneLandscape, { fitX: 1, fitY: 1, dockRisePx: 42 });

  // Desktop 1280x720 and 1440x900
  assert.deepEqual(computeManorLandscapeFit({ viewportWidth: 1280, viewportHeight: 720 }), { fitX: 1, fitY: 1, dockRisePx: 0 });
  assert.deepEqual(computeManorLandscapeFit({ viewportWidth: 1440, viewportHeight: 900 }), { fitX: 1, fitY: 1, dockRisePx: 0 });

  // Portrait and square viewports stay neutral (1, 1, 0)
  assert.deepEqual(
    computeManorLandscapeFit({ viewportWidth: 390, viewportHeight: 844, safeInsetLeft: 40, safeInsetRight: 40, safeInsetBottom: 34 }),
    { fitX: 1, fitY: 1, dockRisePx: 0 },
  );
  assert.deepEqual(
    computeManorLandscapeFit({ viewportWidth: 500, viewportHeight: 500, safeInsetLeft: 40, safeInsetRight: 40 }),
    { fitX: 1, fitY: 1, dockRisePx: 0 },
  );
});

test('computeManorLandscapeFit never outputs <= 0 or NaN for degenerate or extreme inputs', () => {
  const cases = [
    { viewportWidth: 0, viewportHeight: 0 },
    { viewportWidth: 1180, viewportHeight: 0 },
    { viewportWidth: 0, viewportHeight: 820 },
    { viewportWidth: -640, viewportHeight: -480 },
    { viewportWidth: Number.NaN, viewportHeight: 820 },
    { viewportWidth: 1180, viewportHeight: Number.NaN },
    { viewportWidth: Number.POSITIVE_INFINITY, viewportHeight: 820 },
    { viewportWidth: 320, viewportHeight: 200, safeInsetLeft: 500, safeInsetRight: 500, safeInsetBottom: Number.NaN },
    { viewportWidth: 10, viewportHeight: 5, safeInsetLeft: 4, safeInsetRight: 4 },
    { viewportWidth: 99999, viewportHeight: 50000, safeInsetLeft: -10, safeInsetRight: Number.POSITIVE_INFINITY },
  ];

  for (const c of cases) {
    const res = computeManorLandscapeFit(c);
    assert.ok(Number.isFinite(res.fitX) && res.fitX >= MANOR_MIN_SAFE_FIT && res.fitX <= 1, `bad fitX for ${JSON.stringify(c)}: ${res.fitX}`);
    assert.ok(Number.isFinite(res.fitY) && res.fitY >= MANOR_MIN_SAFE_FIT_Y && res.fitY <= 1, `bad fitY for ${JSON.stringify(c)}: ${res.fitY}`);
    assert.ok(Number.isFinite(res.dockRisePx) && res.dockRisePx >= 0, `bad dockRisePx for ${JSON.stringify(c)}: ${res.dockRisePx}`);
  }
});

test('computeWideLandscapeStageWidth computes exact aspect width and clamps safely', () => {
  assert.equal(computeWideLandscapeStageWidth(844, 390), 1558.15);
  assert.equal(computeWideLandscapeStageWidth(667, 375), 1280.64);
  assert.equal(computeWideLandscapeStageWidth(932, 430), 1560.56);
  assert.equal(computeWideLandscapeStageWidth(1280, 720), STAGE_WIDE_MIN_WIDTH);
  assert.equal(computeWideLandscapeStageWidth(1180, 820), STAGE_WIDE_MIN_WIDTH);
  assert.equal(computeWideLandscapeStageWidth(390, 844), STAGE_WIDE_MIN_WIDTH);
  assert.equal(computeWideLandscapeStageWidth(5000, 100), STAGE_WIDE_MAX_WIDTH);

  for (const [w, hVal] of [
    [0, 390],
    [844, 0],
    [-844, 390],
    [Number.NaN, 390],
    [844, Number.NaN],
    [Number.POSITIVE_INFINITY, 390],
  ]) {
    const out = computeWideLandscapeStageWidth(w, hVal);
    assert.equal(out, STAGE_WIDE_MIN_WIDTH, `expected fallback 1280 for (${w}, ${hVal}), got ${out}`);
  }
});

test('useManorLandscapeFit writes live CSS vars on mount/resize/rotate and cleans up completely on unmount', () => {
  let dims = { width: 391, height: 390, left: 47, right: 47, bottom: 21 };
  let roCallback = null;
  let roDisconnected = false;
  const origRO = globalThis.ResizeObserver;

  globalThis.ResizeObserver = class MockResizeObserver {
    constructor(cb) { roCallback = cb; }
    observe() {}
    disconnect() { roDisconnected = true; }
  };

  const shell = document.createElement('div');
  shell.className = 'viewport-shell';
  shell.style.paddingLeft = `${dims.left}px`;
  shell.style.paddingRight = `${dims.right}px`;
  shell.style.paddingBottom = `${dims.bottom}px`;
  shell.getBoundingClientRect = () => ({
    width: dims.width,
    height: dims.height,
    left: 0,
    top: 0,
    right: dims.width,
    bottom: dims.height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  const root = one('#root');
  root.parentElement.replaceChild(shell, root);
  shell.appendChild(root);

  function ManorHarness({ upright, show }) {
    return show ? h(ManorChild, { upright }) : null;
  }

  function ManorChild({ upright }) {
    const courtyardRef = useRef(null);
    useManorLandscapeFit(courtyardRef, upright);
    return h('div', { ref: courtyardRef, className: 'courtyard' });
  }

  try {
    const update = mount(ManorHarness, { upright: false, show: true });

    // Immediate first-frame sync (before paint) via useLayoutEffect
    assert.equal(shell.style.getPropertyValue('--manor-fit'), String(computeManorLandscapeFit({
      viewportWidth: 391, viewportHeight: 390, safeInsetLeft: 47, safeInsetRight: 47, safeInsetBottom: 21,
    }).fitX));
    assert.equal(shell.style.getPropertyValue('--manor-fit-y'), '0.8');
    assert.equal(shell.style.getPropertyValue('--manor-dock-rise'), '0px');

    // ResizeObserver notification when viewport / safe-area changes to 568x320
    dims = { width: 568, height: 320, left: 44, right: 44, bottom: 34 };
    shell.style.paddingLeft = '44px';
    shell.style.paddingRight = '44px';
    shell.style.paddingBottom = '34px';
    assert.ok(roCallback, 'expected ResizeObserver to attach to .viewport-shell');
    act(() => roCallback());
    assert.ok(Math.abs(Number(shell.style.getPropertyValue('--manor-fit')) - 480 / 568) < 1e-5);
    assert.equal(shell.style.getPropertyValue('--manor-dock-rise'), '67.5px');

    // Switching to upright portrait mode resets to neutral 1 / 1 / 0px
    update({ upright: true, show: true });
    assert.equal(shell.style.getPropertyValue('--manor-fit'), '1');
    assert.equal(shell.style.getPropertyValue('--manor-fit-y'), '1');
    assert.equal(shell.style.getPropertyValue('--manor-dock-rise'), '0px');

    // Rotating back to iPad Air landscape 1180x820 restores landscape calculation immediately
    dims = { width: 1180, height: 820, left: 0, right: 0, bottom: 20 };
    shell.style.paddingLeft = '0px';
    shell.style.paddingRight = '0px';
    shell.style.paddingBottom = '20px';
    update({ upright: false, show: true });
    assert.equal(shell.style.getPropertyValue('--manor-fit'), '1');
    assert.equal(shell.style.getPropertyValue('--manor-fit-y'), '1');
    assert.equal(shell.style.getPropertyValue('--manor-dock-rise'), '0px');

    // Leaving manor unmounts ManorHud -> zero inline variable leaks on .viewport-shell
    update({ upright: false, show: false });
    assert.equal(roDisconnected, true);
    assert.equal(shell.style.getPropertyValue('--manor-fit'), '');
    assert.equal(shell.style.getPropertyValue('--manor-fit-y'), '');
    assert.equal(shell.style.getPropertyValue('--manor-dock-rise'), '');
  } finally {
    unmount();
    globalThis.ResizeObserver = origRO;
  }
});

test('useWideLandscapeStageWidth sets and cleans up per-scene width vars without cross-scene leaks', () => {
  let dims = { width: 844, height: 390 };

  const shell = document.createElement('div');
  shell.className = 'viewport-shell';
  shell.getBoundingClientRect = () => ({
    width: dims.width,
    height: dims.height,
    left: 0,
    top: 0,
    right: dims.width,
    bottom: dims.height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  const stage = document.createElement('div');
  stage.className = 'game-stage';
  const root = one('#root');
  root.parentElement.replaceChild(shell, root);
  shell.appendChild(stage);
  stage.appendChild(root);

  function WideHarness({ showDesk, showFb }) {
    return h(
      'div',
      null,
      showDesk ? h(WideChild, { varName: '--desk-stage-width', className: 'desk-content' }) : null,
      showFb ? h(WideChild, { varName: '--fb-stage-width', className: 'fb-scene' }) : null,
    );
  }

  function WideChild({ varName, className }) {
    const ref = useRef(null);
    useWideLandscapeStageWidth(ref, varName);
    return h('div', { ref, className });
  }

  const update = mount(WideHarness, { showDesk: true, showFb: true });
  assert.equal(stage.style.getPropertyValue('--desk-stage-width'), '1558.15px');
  assert.equal(stage.style.getPropertyValue('--fb-stage-width'), '1558.15px');

  // Unmounting Settings leaves FairBuilder intact
  update({ showDesk: false, showFb: true });
  assert.equal(stage.style.getPropertyValue('--desk-stage-width'), '');
  assert.equal(stage.style.getPropertyValue('--fb-stage-width'), '1558.15px');

  // Resizing to 667x375 updates live var
  dims = { width: 667, height: 375 };
  act(() => { window.dispatchEvent(new Event('resize')); });
  assert.equal(stage.style.getPropertyValue('--fb-stage-width'), '1280.64px');

  // Unmounting FairBuilder leaves zero inline vars
  update({ showDesk: false, showFb: false });
  assert.equal(stage.style.getPropertyValue('--fb-stage-width'), '');
  unmount();
});
