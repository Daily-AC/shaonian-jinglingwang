#!/usr/bin/env node
/**
 * L0 Cross-File Global CSS Class Collision Gate — 《少年精灵王》
 *
 * Prevents unscoped class-name collisions across global stylesheets (like the
 * v0.3.5 `.j92-shell` / `.j92-btn` clash between `game.css` and `j92.css` that
 * pinned PartyModal/Storage/SkillSwap to (0,0) and sliced `[X]` in half).
 *
 * Scans every non-module `.css` file under `src/` (or directory passed via
 * `--dir <path>` for self-testing). Fails with exit code 1 if any non-modifier
 * class selector appears across 2 or more distinct CSS files.
 *
 * Zero external dependencies. Runs in <100ms.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Intentional generic state / utility modifier classes that are expected to be
// paired with scoped component selectors across multiple stylesheets.
const ALLOWED_SHARED_MODIFIERS = new Set([
  'is-active',
  'is-blue',
  'is-busy',
  'is-checked',
  'is-closed',
  'is-current',
  'is-disabled',
  'is-empty',
  'is-error',
  'is-fainted',
  'is-filled',
  'is-focused',
  'is-hidden',
  'is-level',
  'is-loading',
  'is-locked',
  'is-nature',
  'is-open',
  'is-ready',
  'is-selected',
  'is-shiny',
  'is-valid',
  'is-zero',
  'active',
  'disabled',
  'hidden',
  'open',
  'selected',
  'tabular',
  'sr-only',
  'has-footer',
  'ok',
  'bad',
  'warn',
]);

// Skip @-rules whose bodies contain non-selector blocks (keyframe stops or descriptors).
const NON_SELECTOR_AT_RULES = /^@(?:keyframes|-[a-z]+-keyframes|font-face|property|page|counter-style|font-feature-values)\b/i;
// Recursive grouping @-rules whose bodies contain nested style rules.
const GROUPING_AT_RULES = /^@(?:media|supports|layer|container|scope|document)\b/i;

function parseArgs(argv) {
  let targetDir = path.join(ROOT, 'src');
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dir' && argv[i + 1]) {
      targetDir = path.resolve(argv[++i]);
    } else if (argv[i] === '--json') {
      json = true;
    } else if (argv[i] === '-h' || argv[i] === '--help') {
      console.log('Usage: node scripts/verify-css-collisions.mjs [--dir <path>] [--json]');
      process.exit(0);
    }
  }
  return { targetDir, json };
}

function collectCssFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectCssFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.css') && !entry.name.endsWith('.module.css')) {
      out.push(full);
    }
  }
  return out.sort();
}

/**
 * Replace comments with equal-newline whitespace so line numbers remain exact.
 */
function stripCommentsPreserveLines(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function extractClassesFromSelectorBlock(selectorText, startOffset, fullText, fileRel, classMap) {
  // Remove attribute selectors ([class*="foo.bar"]) and string literals so dots inside values aren't misread.
  const sanitized = selectorText
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) => ' '.repeat(m.length))
    .replace(/\[[^\]]*\]/g, (m) => ' '.repeat(m.length));

  const re = /\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g;
  let m;
  while ((m = re.exec(sanitized)) !== null) {
    const cls = m[1];
    if (ALLOWED_SHARED_MODIFIERS.has(cls)) continue;
    const line = lineAt(fullText, startOffset + m.index);
    if (!classMap.has(cls)) classMap.set(cls, new Map());
    const byFile = classMap.get(cls);
    if (!byFile.has(fileRel)) byFile.set(fileRel, []);
    const lines = byFile.get(fileRel);
    if (lines.length < 5 && !lines.includes(line)) lines.push(line);
  }
}

function scanCssText(rawCss, fileRel, classMap) {
  const css = stripCommentsPreserveLines(rawCss);
  const len = css.length;
  // Stack entries: 'group' (inside @media/@supports), 'rule' (inside declaration block), 'skip' (@keyframes/@font-face)
  const stack = [];
  let bufStart = 0;
  let i = 0;
  let quote = null;

  while (i < len) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }

    const mode = stack.length ? stack[stack.length - 1] : 'group';

    if (ch === '{') {
      const header = css.slice(bufStart, i).trim();
      if (mode === 'skip' || mode === 'rule') {
        stack.push('skip');
      } else if (NON_SELECTOR_AT_RULES.test(header)) {
        stack.push('skip');
      } else if (GROUPING_AT_RULES.test(header)) {
        stack.push('group');
      } else if (header.startsWith('@')) {
        stack.push('skip');
      } else {
        extractClassesFromSelectorBlock(css.slice(bufStart, i), bufStart, css, fileRel, classMap);
        stack.push('rule');
      }
      bufStart = i + 1;
    } else if (ch === '}') {
      stack.pop();
      bufStart = i + 1;
    } else if (ch === ';' && mode === 'group') {
      // Top-level statement like @import / @charset / @layer order;
      bufStart = i + 1;
    }
    i++;
  }
}

const { targetDir, json } = parseArgs(process.argv.slice(2));
const files = collectCssFiles(targetDir);
const classMap = new Map();

for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  scanCssText(fs.readFileSync(file, 'utf8'), rel, classMap);
}

const collisions = [];
for (const [cls, byFile] of [...classMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  if (byFile.size > 1) {
    const sites = [...byFile.entries()].map(([file, lines]) => ({ file, lines }));
    collisions.push({ className: `.${cls}`, files: sites });
  }
}

if (json) {
  console.log(JSON.stringify({ ok: collisions.length === 0, filesScanned: files.length, uniqueClasses: classMap.size, collisions }, null, 2));
} else if (collisions.length === 0) {
  console.log(`CSS COLLISION GATE PASS: ${files.length} file(s), ${classMap.size} unique scoped class(es), 0 cross-file collisions.`);
} else {
  console.error(`CSS COLLISION GATE FAIL: ${collisions.length} cross-file class collision(s) detected!`);
  for (const c of collisions) {
    const where = c.files.map((f) => `${f.file}:${f.lines.join(',')}`).join('  <-->  ');
    console.error(`  ${c.className}  =>  ${where}`);
  }
  console.error('Rename the colliding component selector(s) to a distinct prefix (do NOT override across global CSS files).');
}

if (collisions.length > 0) process.exit(1);
