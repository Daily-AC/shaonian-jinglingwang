#!/usr/bin/env node
/**
 * Automated V2 Presentation Art-Discipline Gate (`npm run verify:v2`).
 *
 * Mechanically blocks the exact shortcuts that degrade clean-room V2 game screens:
 *   1. Native browser chrome (`title=` JSX attributes, `alert`/`confirm`/`prompt`)
 *   2. Banned CSS properties (`backdrop-filter`, `transition: all`)
 *   3. Unexempted pure-CSS card/bar/badge/modal shells in game screen stylesheets
 *      (rules combining background + border + border-radius/clip-path without an
 *      explicit `/* @v2-allow-css-chrome: <reason> *\/` annotation)
 *   4. Missing or non-RGBA (`colorType !== 6`) `./assets/v2/*.png` references
 *   5. Primitive-only VFX modules (`*Vfx*.ts` lacking real Sprite/Texture art)
 *   6. Legacy dark slate-navy panel spread (`hud_drawer_panel.png`, `dialogue_box_v2.png`,
 *      `dialogue_nameplate_v2.png`, `dialogue_choice_btn.png` frozen to existing allowlist;
 *      new V2 daytime modules MUST follow `docs/v2-art-bible.md`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const V2_DIR = path.join(ROOT, 'src', 'v2');
const PUBLIC_DIR = path.join(ROOT, 'public');

const failures = [];
const exemptions = [];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function stripCssComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '');
}

function checkPngHasAlpha(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 26) return false;
  // PNG magic signature
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return false;
  // IHDR colorType byte at offset 25: 6 = RGBA, 4 = Grayscale+Alpha
  const colorType = buf[25];
  return colorType === 6 || colorType === 4;
}

const files = walk(V2_DIR);
const referencedV2Pngs = new Set();

const LEGACY_DARK_CHROME_ASSETS = new Set([
  './assets/v2/overworld/hud_drawer_panel.png',
  './assets/v2/overworld/dialogue_box_v2.png',
  './assets/v2/overworld/dialogue_nameplate_v2.png',
  './assets/v2/overworld/dialogue_choice_btn.png',
]);

// Frozen allowlist — DO NOT add new files here. Remove Story* entries upon 3.3r sunny migration.
const LEGACY_DARK_CHROME_ALLOWLIST = new Set([
  'src/v2/overworld/OverworldV2.tsx',
  'src/v2/overworld/DialogueTheaterV2.tsx',
  'src/v2/overworld/RewardCelebrationV2.tsx',
  'src/v2/overworld/StoryJournalV2.tsx',
  'src/v2/overworld/StoryEpisodePlayerV2.tsx',
]);

for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const src = fs.readFileSync(file, 'utf8');

  // Collect every static `./assets/v2/...png` literal for existence + RGBA + era-lock verification
  const strippedForAssets = file.endsWith('.css')
    ? stripCssComments(src)
    : src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  const assetMatches = strippedForAssets.matchAll(/['"`](\.\/assets\/v2\/[^'"`$]+\.png)['"`]/g);
  for (const m of assetMatches) {
    referencedV2Pngs.add(m[1]);
    if (LEGACY_DARK_CHROME_ASSETS.has(m[1]) && !LEGACY_DARK_CHROME_ALLOWLIST.has(rel)) {
      failures.push(
        `${rel} — forbidden legacy dark chrome asset ${m[1]} (L≈0.18). New modules must use bright sunny V2 art per docs/v2-art-bible.md`,
      );
    }
  }

  if (file.endsWith('.tsx') || file.endsWith('.ts')) {
    const lines = src.split('\n');
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
      if (/\b(?:alert|confirm|prompt)\s*\(/.test(line)) {
        failures.push(`${rel}:${idx + 1} — banned native browser dialog call`);
      }
      if (file.endsWith('.tsx') && /\btitle\s*=\s*(?:["'{])/.test(line)) {
        failures.push(`${rel}:${idx + 1} — banned native HTML title="..." tooltip (use bespoke in-game plaque)`);
      }
    });

    // Enforce textured Sprite art in VFX modules (never primitive-only Graphics circles/lines)
    if (/Vfx.*\.ts$/i.test(path.basename(file))) {
      const usesSprite = /\bnew\s+Sprite\s*\(/.test(src);
      const usesTexture = /\bTexture\b/.test(src);
      if (!usesSprite || !usesTexture) {
        failures.push(`${rel} — VFX module must render hand-painted Sprite/Texture assets (no primitive-only Graphics doodles)`);
      }
    }
  }

  if (file.endsWith('.css')) {
    const stripped = stripCssComments(src);
    if (/backdrop-filter\s*:/i.test(stripped)) {
      failures.push(`${rel} — banned backdrop-filter property`);
    }
    if (/transition\s*:\s*all\b/i.test(stripped)) {
      failures.push(`${rel} — banned transition: all property`);
    }

    // Check game-screen CSS files (exclude dev harness `v2-base.css`) for unexempted CSS UI boxes
    const isGameScreenCss = path.basename(file) !== 'v2-base.css';
    if (isGameScreenCss) {
      const blockRe = /(\/\*[\s\S]*?\*\/\s*)?([^{}]+)\{([^{}]*)\}/g;
      let match;
      while ((match = blockRe.exec(src)) !== null) {
        const leadingComment = match[1] || '';
        const rawSelector = match[2];
        const selector = stripCssComments(rawSelector).trim().replace(/\s+/g, ' ');
        const body = stripCssComments(match[3]);
        const decls = body
          .split(';')
          .map((d) => d.trim())
          .filter(Boolean)
          .map((d) => {
            const idx = d.indexOf(':');
            return idx > 0
              ? { prop: d.slice(0, idx).trim().toLowerCase(), val: d.slice(idx + 1).trim().toLowerCase() }
              : null;
          })
          .filter(Boolean);

        const hasBg = decls.some(
          (d) =>
            (d.prop === 'background' || d.prop === 'background-color' || d.prop === 'background-image') &&
            d.val !== 'transparent' &&
            d.val !== 'none',
        );
        const hasBorder = decls.some(
          (d) =>
            (d.prop === 'border' ||
              d.prop === 'border-top' ||
              d.prop === 'border-right' ||
              d.prop === 'border-bottom' ||
              d.prop === 'border-left') &&
            d.val !== 'none' &&
            !/^0(?:px)?$/.test(d.val),
        );
        const hasShape = decls.some((d) => d.prop === 'border-radius' || d.prop === 'clip-path');

        if (hasBg && hasBorder && hasShape) {
          const allowMatch = /@v2-allow-css-chrome\s*:\s*([^\n*]+)/.exec(
            `${leadingComment}\n${rawSelector}\n${match[3]}`,
          );
          if (allowMatch) {
            exemptions.push(`${rel} (${selector}) -> ${allowMatch[1].trim()}`);
          } else {
            failures.push(
              `${rel} (${selector}) — pure-CSS UI box detected (background + border + border-radius/clip-path). Replace with hand-painted PNG cutout or document dynamic exemption with /* @v2-allow-css-chrome: <reason> */`,
            );
          }
        }
      }
    }
  }
}

// Verify every referenced `./assets/v2/*.png` exists on disk and carries a real alpha channel
for (const assetRel of referencedV2Pngs) {
  const diskPath = path.join(PUBLIC_DIR, assetRel.replace(/^\.\//, ''));
  if (!fs.existsSync(diskPath)) {
    failures.push(`Missing V2 art asset referenced in src/v2/: ${assetRel}`);
  } else if (!checkPngHasAlpha(diskPath)) {
    failures.push(`V2 art asset lacks PNG alpha channel (RGBA required): ${assetRel}`);
  }
}

if (failures.length > 0) {
  console.error(`V2 ART DISCIPLINE GATE FAILED (${failures.length} violation(s)):`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}

console.log(
  `V2 ART DISCIPLINE GATE PASS: ${files.length} source file(s), ${referencedV2Pngs.size} verified RGBA V2 PNG asset(s), ${exemptions.length} explicit dynamic CSS exemption(s), 0 violations.`,
);
if (exemptions.length > 0) {
  for (const e of exemptions) console.log(`  [exempt] ${e}`);
}

// Run full 15-map × dual-viewport (16:9 + 16:10) HUD safe-zone overlap check automatically
execFileSync(
  process.execPath,
  ['--experimental-strip-types', path.join(ROOT, 'scripts', 'verify-v2-hud-safezone.mjs')],
  { cwd: ROOT, stdio: 'inherit' },
);
