import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { act, all, clock, mount, one, unmount } from '../dom.mjs';
import { NewYearNianshouModal, NY27_PORTRAIT_MEDIA_QUERY } from '../../../src/components/NewYearNianshouModal.tsx';
import { audio } from '../../../src/engine/audio.ts';
import { createFreshSave } from '../../../src/engine/save.ts';
import { WorldMultiplayerClient } from '../../../src/engine/multiplayer.ts';
import { child, resources } from './app-boundary.mjs';

const MODAL_CSS_URL = new URL('../../../src/components/NewYearNianshouModal.css', import.meta.url);
const MODAL_TSX_URL = new URL('../../../src/components/NewYearNianshouModal.tsx', import.meta.url);
const GAME_CSS_URL = new URL('../../../src/styles/game.css', import.meta.url);
const MOBILE_CSS_URL = new URL('../../../src/styles/loading-mobile.css', import.meta.url);

const DYNAMIC_VP_UNIT_RE = /\b\d*\.?\d+(?:dvh|svh|lvh|dvw|svw|lvw)\b/i;

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Parse every style rule block (including rules inside `@media` / `@supports`),
 * returning `{ selector, atRules, decls: Array<{ prop, value }> }`.
 */
function parseStyleRules(css) {
  const src = stripCssComments(css);
  const rules = [];
  let i = 0;
  const n = src.length;

  function skipWs() {
    while (i < n && /\s/.test(src[i])) i += 1;
  }

  function readUntil(stops) {
    const start = i;
    let paren = 0;
    let quote = null;
    while (i < n) {
      const ch = src[i];
      if (quote) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; i += 1; continue; }
      if (ch === '(') paren += 1;
      else if (ch === ')' && paren > 0) paren -= 1;
      if (paren === 0 && stops.includes(ch)) break;
      i += 1;
    }
    return src.slice(start, i);
  }

  function splitDecls(body) {
    const out = [];
    let cur = '';
    let paren = 0;
    let quote = null;
    for (let k = 0; k < body.length; k += 1) {
      const ch = body[k];
      if (quote) {
        cur += ch;
        if (ch === '\\' && k + 1 < body.length) { cur += body[++k]; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === '(') paren += 1;
      else if (ch === ')' && paren > 0) paren -= 1;
      if (ch === ';' && paren === 0) {
        const decl = cur.trim();
        cur = '';
        const colon = decl.indexOf(':');
        if (colon > 0) {
          out.push({
            prop: decl.slice(0, colon).trim().toLowerCase(),
            value: decl.slice(colon + 1).trim(),
          });
        }
      } else {
        cur += ch;
      }
    }
    const tail = cur.trim();
    const colon = tail.indexOf(':');
    if (colon > 0) {
      out.push({
        prop: tail.slice(0, colon).trim().toLowerCase(),
        value: tail.slice(colon + 1).trim(),
      });
    }
    return out;
  }

  function walk(atStack, isTop) {
    while (i < n) {
      skipWs();
      if (i >= n) break;
      if (!isTop && src[i] === '}') {
        i += 1;
        break;
      }
      const prelude = readUntil('{;}').trim();
      if (i >= n) break;
      const term = src[i];
      i += 1;
      if (term === ';') continue;
      if (term === '}') break;

      if (/^@(?:media|supports|layer)\b/i.test(prelude)) {
        walk([...atStack, prelude], false);
      } else if (/^@/i.test(prelude)) {
        let depth = 1;
        let quote = null;
        while (i < n && depth > 0) {
          const ch = src[i];
          if (quote) {
            if (ch === '\\') { i += 2; continue; }
            if (ch === quote) quote = null;
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === '{') {
            depth += 1;
          } else if (ch === '}') {
            depth -= 1;
          }
          i += 1;
        }
      } else {
        const bodyStart = i;
        let depth = 1;
        let quote = null;
        while (i < n && depth > 0) {
          const ch = src[i];
          if (quote) {
            if (ch === '\\') { i += 2; continue; }
            if (ch === quote) quote = null;
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === '{') {
            depth += 1;
          } else if (ch === '}') {
            depth -= 1;
          }
          i += 1;
        }
        const body = src.slice(bodyStart, i - 1);
        rules.push({ selector: prelude, atRules: atStack, decls: splitDecls(body) });
      }
    }
  }

  walk([], true);
  return rules;
}

function assertEveryDynamicViewportUnitHasFallback(rules, label) {
  const violations = [];
  let dynamicCount = 0;
  for (const rule of rules) {
    for (let idx = 0; idx < rule.decls.length; idx += 1) {
      const decl = rule.decls[idx];
      if (!DYNAMIC_VP_UNIT_RE.test(decl.value)) continue;
      dynamicCount += 1;
      const priorFallback = rule.decls
        .slice(0, idx)
        .some((prev) => prev.prop === decl.prop && !DYNAMIC_VP_UNIT_RE.test(prev.value));
      if (!priorFallback) {
        violations.push(`${label} :: ${rule.atRules.join(' > ')} ${rule.selector} { ${decl.prop}: ${decl.value} }`);
      }
    }
  }
  assert.ok(dynamicCount > 0, `${label}: expected at least one progressive-enhancement dvh/dvw rule`);
  assert.deepEqual(
    violations,
    [],
    `${label}: found dynamic viewport unit declarations without preceding vh/vw/% fallback:\n${violations.join('\n')}`,
  );
}

test('NewYearNianshouModal.css, game.css (.viewport-shell), and loading-mobile.css guard all dvh rules with standard fallbacks', () => {
  const modalRules = parseStyleRules(fs.readFileSync(MODAL_CSS_URL, 'utf8'));
  assertEveryDynamicViewportUnitHasFallback(modalRules, 'NewYearNianshouModal.css');

  const gameRules = parseStyleRules(fs.readFileSync(GAME_CSS_URL, 'utf8'));
  const viewportShellRules = gameRules.filter(
    (r) => r.selector === '.viewport-shell' || r.selector.includes('.stage-scaler:has([data-scene])'),
  );
  assert.ok(viewportShellRules.length >= 2, 'Expected .viewport-shell and portrait scene rules in game.css');
  assertEveryDynamicViewportUnitHasFallback(viewportShellRules, 'game.css (.viewport-shell)');

  const viewportShellBase = gameRules.find((r) => r.selector === '.viewport-shell' && r.atRules.length === 0);
  assert.ok(viewportShellBase, 'Expected base .viewport-shell rule');
  const shellHeights = viewportShellBase.decls.filter((d) => d.prop === 'height').map((d) => d.value);
  assert.deepEqual(shellHeights, ['100%', '100vh', '100dvh']);

  const mobileRules = parseStyleRules(fs.readFileSync(MOBILE_CSS_URL, 'utf8'));
  const mobileRootRules = mobileRules.filter((r) => r.selector.includes('html[data-mobile="1"] #root'));
  assertEveryDynamicViewportUnitHasFallback(mobileRootRules, 'loading-mobile.css (html[data-mobile="1"])');
});

test('NewYearNianshouModal.css contains zero legacy-Chromium breaking CSS and uses multi-direction text-shadow outlines', () => {
  const rawCss = stripCssComments(fs.readFileSync(MODAL_CSS_URL, 'utf8'));
  assert.equal(/-webkit-text-stroke/i.test(rawCss), false, 'Must not use -webkit-text-stroke (blacks out text on Chrome <123)');
  assert.equal(/\bpaint-order\s*:/i.test(rawCss), false, 'Must not rely on HTML paint-order (unsupported on Chrome <123)');
  assert.equal(/color-mix\s*\(/i.test(rawCss), false, 'Must not use color-mix() (unsupported on Chrome 97 / Safari 15.3)');
  assert.equal(/@container\b/i.test(rawCss), false, 'Must not use @container (unsupported on Chrome 97)');
  assert.equal(/:has\s*\(/i.test(rawCss), false, 'Must not use :has() (unsupported on Chrome 97)');
  assert.equal(/\bbackdrop-filter\s*:/i.test(rawCss), false, 'Must preserve zero backdrop-filter rule');

  const rules = parseStyleRules(rawCss);
  const stageRule = rules.find((r) => r.selector === '.ny27-stage' && r.atRules.length === 0);
  assert.ok(stageRule, 'Expected base .ny27-stage rule');
  const outlineTokens = stageRule.decls.filter((d) => d.prop.startsWith('--ny27-jade-outline-'));
  assert.ok(outlineTokens.length >= 4, 'Expected 4 responsive multi-direction text-shadow outline tokens');
  for (const tok of outlineTokens) {
    const vectorCount = tok.value.split('#5e1905').length - 1;
    assert.ok(vectorCount >= 8, `${tok.prop} must have >= 8 stroke shadow vectors (got ${vectorCount})`);
  }

  const backdropRule = rules.find((r) => r.selector === '.ny27-backdrop' && r.atRules.length === 0);
  assert.ok(
    backdropRule?.decls.some((d) => d.prop === 'color-scheme' && d.value === 'only light'),
    '.ny27-backdrop must opt out of browser AutoDark inversion',
  );

  const mobileRules = parseStyleRules(fs.readFileSync(MOBILE_CSS_URL, 'utf8'));
  const portraitWrap = mobileRules.find((r) => r.selector === '.mob-gh-portrait-wrap');
  assert.ok(
    portraitWrap?.decls.some((d) => d.prop === 'color-scheme' && d.value === 'only light'),
    '.mob-gh-portrait-wrap must opt out of browser AutoDark inversion',
  );
});

test('NewYearNianshouModal uses single <picture> frame with <source media> strictly matching CSS portrait breakpoint', () => {
  const modalRules = parseStyleRules(fs.readFileSync(MODAL_CSS_URL, 'utf8'));
  const portraitStageRules = modalRules.filter(
    (r) =>
      r.selector === '.ny27-stage' &&
      r.decls.some((d) => d.prop === 'aspect-ratio' && d.value.replace(/\s+/g, '') === '900/1560'),
  );
  assert.equal(portraitStageRules.length, 1, 'Expected exactly one portrait 900/1560 .ny27-stage rule in NewYearNianshouModal.css');
  assert.equal(portraitStageRules[0].atRules.length, 1, 'Portrait .ny27-stage rule must be inside a single @media block');
  const cssPortraitMedia = portraitStageRules[0].atRules[0].replace(/^@media\s+/i, '').trim().replace(/\s+/g, ' ');
  assert.equal(
    NY27_PORTRAIT_MEDIA_QUERY.replace(/\s+/g, ' '),
    cssPortraitMedia,
    'TSX <source media> constant must match CSS portrait @media query byte-for-byte',
  );

  const tsxSource = fs.readFileSync(MODAL_TSX_URL, 'utf8');
  assert.equal(tsxSource.includes('ny27-frame-overlay--land'), false, 'Legacy dual-img landscape class must be removed');
  assert.equal(tsxSource.includes('ny27-frame-overlay--port'), false, 'Legacy dual-img portrait class must be removed');

  const sampleStatus = {
    eventKey: 'new_year_2027_nianshou',
    phase: 'qualify',
    qualified: true,
    claimed: false,
    canClaimNow: true,
    claimedAt: null,
    claimedSlotIndex: null,
    summary: {
      speciesId: 'nianshou',
      dexId: 544,
      name: '年兽',
      types: ['火', '圣'],
      level: 100,
      cp: 2988,
      nature: '固执Ⅲ',
      crownGrade: 5,
      isShiny: true,
      signatureSkillName: '岁焰神咆',
    },
  };

  let claimedCount = 0;
  let closedCount = 0;
  const patch = mount(NewYearNianshouModal, {
    status: sampleStatus,
    tutorialStep: 6,
    onClaim: async () => { claimedCount += 1; },
    onClose: () => { closedCount += 1; },
  });
  try {
    const pictures = all('.ny27-stage picture');
    assert.equal(pictures.length, 1, 'Must render exactly one <picture> frame container');
    const sources = all('.ny27-stage picture source');
    assert.equal(sources.length, 1, 'Must render exactly one portrait <source>');
    const frameImgs = all('.ny27-frame-overlay');
    assert.equal(frameImgs.length, 1, 'Must render exactly one frame <img> (no dual-download sibling <img>)');
    assert.equal(sources[0].getAttribute('media'), cssPortraitMedia);
    assert.match(sources[0].getAttribute('srcset') || '', /ny27_frame_ornament_portrait\.png/);
    assert.match(frameImgs[0].getAttribute('src') || '', /ny27_frame_ornament\.png/);

    act(() => { one('[data-testid="ny27-claim-btn"]').click(); });
    assert.equal(claimedCount, 1);

    patch({ status: { ...sampleStatus, claimed: true, canClaimNow: false } });
    assert.ok(one('[data-testid="ny27-done-btn"]'));
    act(() => { one('[data-testid="ny27-close-btn"]').click(); });
    assert.equal(closedCount, 1);
  } finally {
    unmount();
  }
});

// ---- App-level handleToggleFullscreen & MobilePortraitBar unsupported/rejected toast checks ----
const appURL = new URL('../../../src/App.tsx', import.meta.url).href;
const isolated = new Set([
  './components/WorldStage.tsx',
  './components/EntryScreens.tsx',
  './components/AssetLoadingScreen.tsx',
  './components/HomeHud.tsx',
  './engine/assetPreloader.ts',
  './components/UpdatesModal.tsx',
  './features/lantern/Festival.tsx',
  './features/lantern/HomePhoto.tsx',
  './components/BattleV2Adapter.tsx',
  './components/BattleStage.tsx',
]);
const swap = registerHooks({
  resolve(specifier, ctx, next) {
    if (ctx.parentURL === appURL && (specifier === './features/lantern/Festival.tsx' || specifier === './features/lantern/HomePhoto.tsx')) {
      const component = specifier.split('/').at(-1).split('.')[0];
      return next(new URL('./app-late.mjs?component=' + component, import.meta.url).href, ctx);
    }
    if (ctx.parentURL === appURL && isolated.has(specifier)) {
      return next(new URL('./app-boundary.mjs', import.meta.url).href, ctx);
    }
    return next(specifier, ctx);
  },
});
after(() => swap.deregister());
const App = (await import(appURL)).default;
const flush = () => act(async () => { await new Promise((r) => setImmediate(r)); });
const press = async (fn) => { await act(async () => { await fn(); }); await flush(); };

async function bootAppForFullscreenTest(t, { width = 844, height = 390, mobile = true } = {}) {
  clock(t);
  const server = '0001 源深镇';
  const trainer = { id: 404, quwanId: '999404', displayName: '全屏测试', username: 'fs-test' };
  const slot0 = createFreshSave(0, '全屏测试', 'M', server, 'huoxintu');
  slot0.mapId = 'manor';
  slot0.flags.tutorialStep = 6;
  slot0.flags.skipGuides = true;
  slot0.flags.xiaowuWarmupDone = true;
  slot0.stats.wildCaught = 1;
  const summaries = () => [
    {
      slotIndex: 0,
      version: 3,
      playerName: slot0.playerName,
      serverName: server,
      mapId: slot0.mapId,
      starterId: slot0.starterId,
      pearls: slot0.pearls,
      badgeCount: 0,
      updatedAt: slot0.updatedAt,
    },
    null,
    null,
  ];
  for (const k of Object.keys(child)) delete child[k];
  resources.hold = null;
  Object.assign(window, {
    innerWidth: width,
    innerHeight: height,
    requestIdleCallback: () => 1,
    cancelIdleCallback: () => {},
    matchMedia: (q) => ({ matches: mobile && q.includes('coarse'), addEventListener() {}, removeEventListener() {} }),
  });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, writable: true, value: null });
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, writable: true, value: true });
  document.exitFullscreen = async () => {
    document.fullscreenElement = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  for (const k of ['playSfx', 'playBgm', 'unlock']) t.mock.method(audio, k, () => false);
  t.mock.method(WorldMultiplayerClient.prototype, 'connect', () => {});
  t.mock.method(WorldMultiplayerClient.prototype, 'setPresence', () => {});
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === '/api/auth/me') return Response.json({ authenticated: true, user: trainer, slots: summaries() });
    if (url === '/api/save/0') return Response.json({ slotIndex: 0, save: slot0, version: 3, updatedAt: slot0.updatedAt });
    if (url === '/api/saves') return Response.json({ slots: summaries() });
    return Response.json({ ok: true, slots: summaries(), mails: [], items: [], unreadCount: 0 });
  });
  t.after(() => {
    unmount();
    delete HTMLElement.prototype.requestFullscreen;
    delete document.fullscreenElement;
    delete document.fullscreenEnabled;
  });
  mount(App);
  await flush();
  return {
    resize: async (w, h, mob = true) => {
      mobile = mob;
      window.innerWidth = w;
      window.innerHeight = h;
      await press(() => window.dispatchEvent(new Event('resize')));
    },
  };
}

test('handleToggleFullscreen and portrait bar show friendly toast when fullscreen is unsupported or rejected, and stay silent on success', async (t) => {
  const expectedToast = '当前浏览器不支持网页全屏，可直接横屏游玩或添加到桌面';
  const ctl = await bootAppForFullscreenTest(t, { width: 844, height: 390, mobile: true });

  // 1. Supported fullscreen succeeds with zero error toast
  HTMLElement.prototype.requestFullscreen = async function () {
    document.fullscreenElement = this;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  await press(() => one('.mob-gh-fs-pill').click());
  assert.ok(document.fullscreenElement, 'Supported fullscreen must enter cleanly');
  assert.equal(all('.sn-toast').length, 0, 'Successful fullscreen must not display error toast');
  await press(() => document.exitFullscreen());

  // 2. document.fullscreenEnabled === false triggers toast
  document.fullscreenEnabled = false;
  await press(() => one('.mob-gh-fs-pill').click());
  assert.equal(one('.sn-toast').textContent, expectedToast);

  // 3. Missing requestFullscreen method triggers toast
  document.fullscreenEnabled = true;
  delete HTMLElement.prototype.requestFullscreen;
  await press(() => one('.mob-gh-fs-pill').click());
  assert.equal(one('.sn-toast').textContent, expectedToast);

  // 4. Rejected requestFullscreen() Promise triggers toast
  HTMLElement.prototype.requestFullscreen = () => Promise.reject(new Error('NotAllowedError'));
  await press(() => one('.mob-gh-fs-pill').click());
  assert.equal(one('.sn-toast').textContent, expectedToast);

  // 5. Portrait bar onEnterLandscapeFullscreen shows toast when fullscreen is disabled/rejected
  await ctl.resize(390, 844, true);
  assert.ok(child.rotate?.onEnterLandscapeFullscreen, 'Portrait bar must mount in mobile portrait mode');
  document.fullscreenEnabled = false;
  await press(() => child.rotate.onEnterLandscapeFullscreen());
  assert.equal(one('.sn-toast').textContent, expectedToast);
});
