#!/usr/bin/env node
// Legacy V2 technical checks used by npm run verify:v2. No art verdict.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const V2_DIR = path.join(ROOT, 'src', 'v2');
const PUBLIC_DIR = path.join(ROOT, 'public');

const failures = [];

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

if (!files.length) throw new Error('No maintenance V2 sources found');
for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const src = fs.readFileSync(file, 'utf8');

  // Collect every static `./assets/v2/...png` literal for existence and alpha header checks
  const strippedForAssets = file.endsWith('.css')
    ? stripCssComments(src)
    : src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  const assetMatches = strippedForAssets.matchAll(/['"`](\.\/assets\/v2\/[^'"`$]+\.png)['"`]/g);
  for (const m of assetMatches) {
    referencedV2Pngs.add(m[1]);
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
  }

  if (file.endsWith('.css')) {
    const stripped = stripCssComments(src);
    if (/backdrop-filter\s*:/i.test(stripped)) {
      failures.push(`${rel} — banned backdrop-filter property`);
    }
    if (/transition\s*:\s*all\b/i.test(stripped)) {
      failures.push(`${rel} — banned transition: all property`);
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
  console.error(`Maintenance V2 static checks failed (${failures.length} violation(s)):`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}

console.log(
  `Maintenance V2: ${files.length} source files, ${referencedV2Pngs.size} static PNG references. Resource and CSS checks only.`,
);

// Run 15-map OverworldV2 HUD safe-zone check only when experimental OverworldV2 offsets remain present.
if (fs.existsSync(path.join(V2_DIR, 'overworld', 'mapLayoutSafeOffsets.ts'))) {
  execFileSync(
    process.execPath,
    ['--experimental-strip-types', path.join(ROOT, 'scripts', 'verify-v2-hud-safezone.mjs')],
    { cwd: ROOT, stdio: 'inherit' },
  );
}
