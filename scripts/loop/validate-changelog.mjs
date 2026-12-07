#!/usr/bin/env node
/**
 * Validates releases/changelog.json (the single source of truth for /updates,
 * in-game UpdatesModal, and QQ group announcements).
 *
 * Usage:
 *   node scripts/loop/validate-changelog.mjs [--file releases/changelog.json] [--quiet]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const args = process.argv.slice(2);
let filePath = path.join(repoRoot, 'releases/changelog.json');
let quiet = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-h' || a === '--help') {
    console.log('Usage: node scripts/loop/validate-changelog.mjs [--file <path>] [--quiet]');
    process.exit(0);
  } else if (a === '--file') {
    filePath = path.resolve(args[++i] || '');
  } else if (a === '--quiet') {
    quiet = true;
  } else {
    console.error(`Unknown option: ${a}`);
    process.exit(1);
  }
}

const VERSION_RE = /^v\d+\.\d+\.\d+(?:-[a-z0-9.]+)?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_KINDS = new Set(['added', 'fixed', 'improved']);

// Mirrors scripts/test-engine.ts forbiddenMeta plus obvious developer jargon.
const FORBIDDEN_META_RE =
  /重逢版|重逢号|重逢之约|回忆直通车|时光博物馆|7k7k|4399|停服|关服|老玩家|原版实证|原版铁律|原版特色|狂按 F5|Web Audio|snjlw_save_v1|青木镇|内容农场|营销号|2013|2014/;
const DEV_JARGON_RE =
  /\b(SQLite|WebSocket|HTTP|409|403|502|CDN|MIME|TypeError|useEffect|API|token|commit|worktree|gzip|brotli|JSON|DOM|CDP)\b/i;

const errors = [];

function checkPlayerText(where, text, maxLen) {
  if (typeof text !== 'string' || !text.trim()) {
    errors.push(`${where}: must be a non-empty string`);
    return;
  }
  if (maxLen && text.length > maxLen) {
    errors.push(`${where}: length ${text.length} exceeds limit ${maxLen}`);
  }
  if (text.includes('**') || text.includes('`')) {
    errors.push(`${where}: contains raw Markdown ('**' or '\`'): ${text}`);
  }
  const metaMatch = FORBIDDEN_META_RE.exec(text);
  if (metaMatch) {
    errors.push(`${where}: contains forbidden meta term '${metaMatch[0]}'`);
  }
  const jargonMatch = DEV_JARGON_RE.exec(text);
  if (jargonMatch) {
    errors.push(`${where}: contains developer jargon '${jargonMatch[0]}'`);
  }
}

if (!fs.existsSync(filePath)) {
  console.error(`Error: changelog not found at ${filePath}`);
  process.exit(1);
}

let data;
try {
  data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
} catch (err) {
  console.error(`Error: invalid JSON in ${filePath}: ${err.message}`);
  process.exit(1);
}

if (!data || typeof data !== 'object') {
  errors.push('root: must be a JSON object');
} else {
  if (typeof data.baseUrl !== 'string' || !/^https?:\/\/\S+$/.test(data.baseUrl)) {
    errors.push('baseUrl: must be a valid http(s) URL');
  }
  if (!Array.isArray(data.releases) || data.releases.length === 0) {
    errors.push('releases: must be a non-empty array');
  } else {
    const seen = new Set();
    for (let idx = 0; idx < data.releases.length; idx++) {
      const rel = data.releases[idx];
      const tag = `releases[${idx}]`;
      if (!rel || typeof rel !== 'object') {
        errors.push(`${tag}: must be an object`);
        continue;
      }
      if (typeof rel.version !== 'string' || !VERSION_RE.test(rel.version)) {
        errors.push(`${tag}.version: invalid semver '${rel.version}' (expected vX.Y.Z)`);
      } else if (seen.has(rel.version)) {
        errors.push(`${tag}.version: duplicate version '${rel.version}'`);
      } else {
        seen.add(rel.version);
      }
      if (typeof rel.date !== 'string' || !DATE_RE.test(rel.date)) {
        errors.push(`${tag}.date: invalid date '${rel.date}' (expected YYYY-MM-DD)`);
      }
      checkPlayerText(`${tag}.title`, rel.title, 48);
      if (rel.intro !== undefined) {
        checkPlayerText(`${tag}.intro`, rel.intro, 140);
      }
      if (!Array.isArray(rel.summary) || rel.summary.length < 1 || rel.summary.length > 6) {
        errors.push(`${tag}.summary: must contain 1..6 short bullet strings`);
      } else {
        rel.summary.forEach((line, j) => checkPlayerText(`${tag}.summary[${j}]`, line, 72));
      }
      if (!Array.isArray(rel.sections) || rel.sections.length === 0) {
        errors.push(`${tag}.sections: must be a non-empty array`);
      } else {
        rel.sections.forEach((sec, j) => {
          const stag = `${tag}.sections[${j}]`;
          if (!sec || typeof sec !== 'object') {
            errors.push(`${stag}: must be an object`);
            return;
          }
          if (!ALLOWED_KINDS.has(sec.kind)) {
            errors.push(`${stag}.kind: must be added|fixed|improved (got '${sec.kind}')`);
          }
          checkPlayerText(`${stag}.label`, sec.label, 16);
          if (!Array.isArray(sec.items) || sec.items.length === 0) {
            errors.push(`${stag}.items: must be a non-empty array`);
          } else {
            sec.items.forEach((it, k) => checkPlayerText(`${stag}.items[${k}]`, it, 160));
          }
        });
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`Changelog validation FAILED (${errors.length} error(s)) in ${filePath}:`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

if (!quiet) {
  const latest = data.releases[0];
  console.log(
    `OK: ${data.releases.length} release(s) validated; latest=${latest.version} (${latest.date}) "${latest.title}"`,
  );
}
