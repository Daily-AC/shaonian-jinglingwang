import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

/**
 * Regression guard for Item 44 (#127 / #128):
 * Android QQ in-app WebView (Tencent X5 TBS, Chromium 121) supports `-webkit-text-stroke`
 * on HTML text but ignores HTML `paint-order: stroke fill` (shipped in Chromium 123),
 * causing dark strokes to paint OVER light glyph fills and black out battle HUD / skill labels.
 *
 * Also guards against `@supports (paint-order: stroke fill)` fallback traps, which evaluate
 * to `true` on Chromium 35–122 due to SVG `paint-order` support.
 */

const ACTIVE_BATTLE_CSS_FILES = [
  '../../../src/v2/battle/BattleV2.css',
  '../../../src/styles/pvp-ghibli.css',
  '../../../src/styles/battle-feel-2013.css',
  '../../../src/styles/battle-slice.css',
];

const ACTIVE_BATTLE_TSX_FILES = [
  '../../../src/v2/battle/BattleV2.tsx',
  '../../../src/features/pvp/PvpBattleV2.tsx',
  '../../../src/features/pvp/PvpBattleView.tsx',
  '../../../src/components/battle/BattleHudDeck.tsx',
  '../../../src/components/BattleStage.tsx',
];

function stripCssComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '');
}

test('Item 44: active battle CSS files never use -webkit-text-stroke, HTML paint-order, or @supports(paint-order)', () => {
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

test('Item 44: active battle TSX components never use inline WebkitTextStroke or HTML style paintOrder', () => {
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

test('Item 44: BattleV2.css defines and applies cross-engine text-shadow outline tokens across key HUD and skill labels', () => {
  const css = stripCssComments(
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
    assert.ok(css.includes(`${token}:`), `BattleV2.css should define ${token}`);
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
    const ruleMatch = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
    assert.ok(ruleMatch, `BattleV2.css should contain rule for ${selector}`);
    assert.match(
      ruleMatch[1],
      /text-shadow\s*:\s*var\(--v2-bat-outline-/,
      `${selector} must apply a cross-engine --v2-bat-outline-* text-shadow token`,
    );
  }
});
