import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

/**
 * Regression guard for Item 44 (#127 / #128 + R1 blind-review hardening):
 * Android QQ in-app WebView (Tencent X5 TBS, Chromium 121) supports `-webkit-text-stroke`
 * on HTML text but ignores HTML `paint-order: stroke fill` (shipped in Chromium 123),
 * causing dark strokes to paint OVER light glyph fills and black out battle / PvP text.
 *
 * Guards:
 *  1. Active battle & PvP Fair Builder CSS files contain zero `-webkit-text-stroke`,
 *     zero HTML `paint-order`, and zero `@supports(paint-order)` fallback traps.
 *  2. Active battle & PvP Fair Builder TSX files contain zero inline `WebkitTextStroke`
 *     or HTML style `paintOrder:`.
 *  3. Cross-stylesheet leak guard: dynamically extracts EVERY class selector with
 *     nonzero `-webkit-text-stroke` from global stylesheets (`game.css`, `ghibli-ui.css`,
 *     `j92.css`, `Scene.css`, etc.) and forbids active battle/PvP TSX components from
 *     referencing any of those stroked global class names (or `Scene.tsx` stroked buttons).
 *  4. Token presence guard for `BattleV2.css` and `FairBuilderScene.css`.
 */

const ACTIVE_BATTLE_CSS_FILES = [
  '../../../src/v2/battle/BattleV2.css',
  '../../../src/styles/pvp-ghibli.css',
  '../../../src/styles/battle-feel-2013.css',
  '../../../src/styles/battle-slice.css',
  '../../../src/features/pvp/FairBuilderScene.css',
];

const ACTIVE_BATTLE_TSX_FILES = [
  '../../../src/v2/battle/BattleV2.tsx',
  '../../../src/v2/battle/CaptureChoice.tsx',
  '../../../src/components/battle/BattleHudDeck.tsx',
  '../../../src/components/BattleStage.tsx',
  '../../../src/features/pvp/PvpBattleV2.tsx',
  '../../../src/features/pvp/PvpBattleView.tsx',
  '../../../src/features/pvp/PvpFairTeamBuilder.tsx',
  '../../../src/features/pvp/FairBuilderStage.tsx',
];

const GLOBAL_CSS_FILES = [
  '../../../src/styles/game.css',
  '../../../src/styles/ghibli-ui.css',
  '../../../src/styles/j92.css',
  '../../../src/styles/flash-2013-onboarding.css',
  '../../../src/styles/quota-ghibli.css',
  '../../../src/styles/server-select-ghibli.css',
  '../../../src/components/scenes/Scene.css',
];

function stripCssComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Extract the subject (rightmost compound) class names from a CSS selector list
 * for every declaration block containing a nonzero `-webkit-text-stroke`.
 */
function extractStrokedGlobalClasses(cssPaths) {
  const stroked = new Map();
  for (const rel of cssPaths) {
    const stripped = stripCssComments(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
    const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
    let m;
    while ((m = ruleRe.exec(stripped)) !== null) {
      const selectorList = m[1].trim();
      const body = m[2];
      const strokeMatch = body.match(/-webkit-text-stroke(?:-width)?\s*:\s*([^;]+)/i);
      if (!strokeMatch) continue;
      const val = strokeMatch[1].trim();
      if (/^0(?:px|em|rem)?$/i.test(val)) continue;

      for (const rawSel of selectorList.split(',')) {
        // Strip attribute selectors and pseudo-classes/elements; take rightmost combinator segment (subject).
        const cleaned = rawSel
          .replace(/\[[^\]]*\]/g, '')
          .replace(/::?[a-zA-Z_-][a-zA-Z0-9_-]*(?:\([^)]*\))?/g, '')
          .trim();
        if (!cleaned) continue;
        const segments = cleaned.split(/[\s>+~]+/).filter(Boolean);
        const subject = segments[segments.length - 1] ?? '';
        for (const cm of subject.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
          const cls = cm[1];
          if (!stroked.has(cls)) stroked.set(cls, new Set());
          stroked.get(cls).add(`${rel.replace('../../../', '')} (${val})`);
        }
      }
    }
  }
  return stroked;
}

/**
 * Collect class tokens referenced in JSX `className="..."` or `className={...}` expressions.
 */
function extractClassNameTokens(tsxSource) {
  const tokens = new Set();
  // Match string literals inside className="..." or className={...}
  const attrRe = /\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]+)\})/g;
  let m;
  while ((m = attrRe.exec(tsxSource)) !== null) {
    const raw = m[1] ?? m[2] ?? '';
    if (raw) {
      for (const tok of raw.split(/\s+/)) if (tok) tokens.add(tok);
      continue;
    }
    const expr = m[3] ?? '';
    for (const sm of expr.matchAll(/['"`]([^'"`]+)['"`]/g)) {
      const literal = sm[1].replace(/\$\{[^}]*\}/g, ' ');
      for (const tok of literal.split(/\s+/)) if (tok) tokens.add(tok);
    }
  }
  return tokens;
}

test('Item 44: active battle & PvP Fair Builder CSS files never use -webkit-text-stroke, HTML paint-order, or @supports(paint-order)', () => {
  for (const rel of ACTIVE_BATTLE_CSS_FILES) {
    const raw = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    const stripped = stripCssComments(raw);

    assert.doesNotMatch(
      stripped,
      /-webkit-text-stroke\b/i,
      `${rel} must not use -webkit-text-stroke (use multi-directional text-shadow outlines for TBS Chrome/121 compatibility)`,
    );
    assert.doesNotMatch(
      stripped,
      /\bpaint-order\s*:/i,
      `${rel} must not rely on HTML paint-order (unsupported in Chromium <123 / Tencent X5 TBS)`,
    );
    assert.doesNotMatch(
      stripped,
      /@supports[^{]*paint-order/i,
      `${rel} must not probe paint-order via @supports (false positive in Chromium 35–122 due to SVG support)`,
    );
  }
});

test('Item 44: active battle & PvP Fair Builder TSX components never use inline WebkitTextStroke or HTML style paintOrder', () => {
  for (const rel of ACTIVE_BATTLE_TSX_FILES) {
    const raw = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

    assert.doesNotMatch(
      raw,
      /\bWebkitTextStroke(?:Width|Color)?\b|-webkit-text-stroke\b/i,
      `${rel} must not use inline WebkitTextStroke on battle UI text`,
    );
    assert.doesNotMatch(
      raw,
      /\bpaintOrder\s*:/,
      `${rel} must not use inline HTML style paintOrder (SVG <text paintOrder="..."> attribute is allowed, CSS style object property is not)`,
    );
  }
});

test('Item 44: active battle & PvP Fair Builder TSX never inherit stroked global classes from game.css / Scene.css / other global sheets', () => {
  const strokedGlobals = extractStrokedGlobalClasses(GLOBAL_CSS_FILES);

  // Sanity check: parser must actively detect known stroked global selectors (guard cannot silently become vacuous).
  for (const mustDetect of [
    'stroke-text',
    'sn-stat-pill',
    'sn-btn-slant',
    'flash-title-crown',
    'sn-flame-cp-banner',
    'sn-new-skill-ribbon',
    'sc-badge',
    'sc-action',
  ]) {
    assert.ok(
      strokedGlobals.has(mustDetect),
      `Global CSS scanner failed to detect expected stroked class .${mustDetect}`,
    );
  }

  const violations = [];
  for (const rel of ACTIVE_BATTLE_TSX_FILES) {
    const raw = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    const usedTokens = extractClassNameTokens(raw);
    for (const tok of usedTokens) {
      if (strokedGlobals.has(tok)) {
        violations.push(`${rel.replace('../../../', '')} references .${tok} from ${[...strokedGlobals.get(tok)].join(', ')}`);
      }
    }
    // Also forbid Scene.tsx stroked helper components (<Badge>, <SceneAction>) in guarded battle/builder TSX.
    if (/\b(?:Badge|SceneAction)\b/.test(raw) && /scenes\/Scene\.tsx/.test(raw)) {
      violations.push(`${rel.replace('../../../', '')} imports stroked Scene.tsx helper (Badge / SceneAction)`);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Active battle/PvP TSX must not inherit stroked global CSS classes:\n  ${violations.join('\n  ')}`,
  );
});

test('Item 44: BattleV2.css and FairBuilderScene.css define and apply cross-engine text-shadow outline tokens', () => {
  const battleCss = stripCssComments(
    fs.readFileSync(new URL('../../../src/v2/battle/BattleV2.css', import.meta.url), 'utf8'),
  );

  for (const token of [
    '--v2-bat-outline-sm',
    '--v2-bat-outline-md',
    '--v2-bat-outline-gender-m',
    '--v2-bat-outline-lg',
    '--v2-bat-outline-hero',
    '--v2-bat-outline-hero-urgent',
  ]) {
    assert.ok(battleCss.includes(`${token}:`), `BattleV2.css should define ${token}`);
  }

  for (const selector of [
    '.v2-bat-lv',
    '.v2-bat-gender',
    '.v2-bat-name-socket',
    '.v2-bat-hp-num',
    '.v2-bat-pvp-numeral',
    '.v2-bat-skill-name',
    '.v2-bat-skill-k',
    '.v2-bat-skill-v',
    '.v2-bat-eff-crest-text',
    '.v2-bat-hex-label',
  ]) {
    const escaped = selector.replace('.', '\\.');
    const ruleMatch = battleCss.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
    assert.ok(ruleMatch, `BattleV2.css should contain rule for ${selector}`);
    assert.match(
      ruleMatch[1],
      /text-shadow\s*:\s*var\(--v2-bat-outline-/,
      `${selector} must apply a cross-engine --v2-bat-outline-* text-shadow token`,
    );
  }

  const fbCss = stripCssComments(
    fs.readFileSync(new URL('../../../src/features/pvp/FairBuilderScene.css', import.meta.url), 'utf8'),
  );

  for (const token of [
    '--fb-outline-title',
    '--fb-outline-shortcut',
    '--fb-outline-wing',
    '--fb-outline-medal',
    '--fb-outline-card',
    '--fb-outline-card-sm',
    '--fb-outline-badge',
    '--fb-outline-action',
  ]) {
    assert.ok(fbCss.includes(`${token}:`), `FairBuilderScene.css should define ${token}`);
  }
});
