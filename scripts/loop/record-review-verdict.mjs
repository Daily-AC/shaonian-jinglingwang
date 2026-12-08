#!/usr/bin/env node
/**
 * Independent UI/UX Reviewer Verdict Recorder & Verifier — 《少年精灵王》
 *
 * Binds an independent ui-ux-reviewer PASS/VETO verdict to the exact git HEAD
 * commit SHA and requires >=1 real existing PNG/JPG screenshot file on disk.
 * Consumed by scripts/loop/preflight-deploy.sh to turn Gate B from a doc-only
 * promise into a fail-closed release gate.
 *
 * Usage:
 *   # Write a verdict for current HEAD:
 *   node scripts/loop/record-review-verdict.mjs write \
 *     --verdict PASS \
 *     --reviewer ui-ux-reviewer \
 *     --summary "Round 2 verified 19/19 checks across 14 screenshots" \
 *     --shot .shots/modals_l3/party_960.png --shot .shots/ftue_hotfix/step6_home_post_ftue.png
 *
 *   # Verify current HEAD has a fresh valid PASS verdict:
 *   node scripts/loop/record-review-verdict.mjs check [--head <sha>] [--max-age-hours 48]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function git(args) {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], { encoding: 'utf8' }).trim();
}

function getReportDir() {
  const gitCommon = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const commonRoot = path.resolve(gitCommon, '..');
  return path.join(commonRoot, '.shots', 'loop_reports');
}

function verdictPathFor(shortSha) {
  return path.join(getReportDir(), `ui-review-${shortSha}.json`);
}

function parseFlags(args) {
  const opts = { shots: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--verdict') opts.verdict = String(args[++i] || '').toUpperCase();
    else if (a === '--reviewer') opts.reviewer = String(args[++i] || '').trim();
    else if (a === '--summary') opts.summary = String(args[++i] || '').trim();
    else if (a === '--head') opts.head = String(args[++i] || '').trim();
    else if (a === '--max-age-hours') opts.maxAgeHours = Number(args[++i] || 48);
    else if (a === '--shot') opts.shots.push(String(args[++i] || '').trim());
    else if (a === '--report') opts.reportRef = String(args[++i] || '').trim();
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return opts;
}

function resolveShot(p) {
  return path.isAbsolute(p) ? p : path.resolve(REPO_ROOT, p);
}

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || cmd === '-h' || cmd === '--help') {
  console.log('Usage: record-review-verdict.mjs <write|check> [options]');
  process.exit(0);
}

const opts = parseFlags(rest);
const fullHead = git(['rev-parse', opts.head || 'HEAD']);
const shortHead = fullHead.slice(0, 7);
const outFile = verdictPathFor(shortHead);

if (cmd === 'write') {
  if (opts.verdict !== 'PASS' && opts.verdict !== 'VETO') {
    console.error('Error: --verdict must be PASS or VETO.');
    process.exit(1);
  }
  if (!opts.reviewer || /^(author|self|same)$/i.test(opts.reviewer)) {
    console.error('Error: --reviewer must identify an independent reviewer (cannot be author/self).');
    process.exit(1);
  }
  if (!opts.shots.length) {
    console.error('Error: pass at least one verified screenshot path via --shot <file.png>.');
    process.exit(1);
  }
  const verifiedShots = [];
  for (const s of opts.shots) {
    const abs = resolveShot(s);
    if (!fs.existsSync(abs) || fs.statSync(abs).size < 256) {
      console.error(`Error: screenshot missing or empty: ${abs}`);
      process.exit(1);
    }
    verifiedShots.push(abs);
  }

  const record = {
    schemaVersion: 1,
    head: fullHead,
    shortHead,
    verdict: opts.verdict,
    reviewer: opts.reviewer,
    independent: true,
    summary: opts.summary || '',
    reportRef: opts.reportRef || null,
    screenshots: verifiedShots,
    createdAt: new Date().toISOString(),
  };

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(record, null, 2) + '\n', 'utf8');
  console.log(`VERDICT_WRITTEN=${outFile} verdict=${record.verdict} head=${shortHead} shots=${verifiedShots.length}`);
  process.exit(0);
}

if (cmd === 'check') {
  const maxAgeHours = Number.isFinite(opts.maxAgeHours) && opts.maxAgeHours > 0 ? opts.maxAgeHours : 48;
  if (!fs.existsSync(outFile)) {
    console.error(`UI_REVIEW_MISSING: expected independent ui-ux-reviewer verdict at ${outFile}`);
    console.error('Run an independent ui-ux-reviewer subagent (agents/skills/ui-ux-reviewer/SKILL.md), then record:');
    console.error(`  node scripts/loop/record-review-verdict.mjs write --verdict PASS --reviewer <reviewer-id> --summary "..." --shot <png>`);
    process.exit(1);
  }

  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  } catch (err) {
    console.error(`UI_REVIEW_INVALID: failed to parse ${outFile}: ${err.message}`);
    process.exit(1);
  }

  const errs = [];
  if (doc.head !== fullHead) errs.push(`head mismatch (file=${doc.head}, expected=${fullHead})`);
  if (doc.verdict !== 'PASS') errs.push(`verdict is '${doc.verdict}', expected 'PASS'`);
  if (!doc.independent || !doc.reviewer || /^(author|self|same)$/i.test(String(doc.reviewer))) {
    errs.push(`reviewer '${doc.reviewer}' is not marked independent`);
  }
  if (!Array.isArray(doc.screenshots) || doc.screenshots.length === 0) {
    errs.push('screenshots[] must contain at least one verified screenshot path');
  } else {
    const missing = doc.screenshots.filter((p) => !fs.existsSync(p));
    if (missing.length > 0) errs.push(`missing screenshot file(s): ${missing.slice(0, 3).join(', ')}`);
  }
  const ts = Date.parse(doc.createdAt || '');
  if (!Number.isFinite(ts)) {
    errs.push('invalid createdAt timestamp');
  } else {
    const ageHours = (Date.now() - ts) / 3600000;
    if (ageHours > maxAgeHours) {
      errs.push(`verdict is stale (${ageHours.toFixed(1)}h > ${maxAgeHours}h limit)`);
    }
  }

  if (errs.length > 0) {
    console.error(`UI_REVIEW_REJECTED (${outFile}):`);
    for (const e of errs) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log(`UI_REVIEW_OK: verdict=PASS head=${shortHead} reviewer=${doc.reviewer} shots=${doc.screenshots.length} at=${doc.createdAt}`);
  process.exit(0);
}

console.error(`Unknown subcommand: ${cmd} (expected 'write' or 'check')`);
process.exit(2);
