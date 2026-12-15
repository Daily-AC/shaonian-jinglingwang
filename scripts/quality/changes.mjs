import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { json } from './inventory.mjs';

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

export function changed(base, targets) {
  const commit = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim();
  const ranges = new Map();
  const tracked = new Set(git('ls-files', '-z').split('\0'));
  for (const file of targets) {
    if (!tracked.has(file)) {
      ranges.set(file, [[1, readFileSync(file, 'utf8').split('\n').length]]);
      continue;
    }
    const diff = git('diff', '--no-renames', '--no-color', '--no-ext-diff', '--unified=0', commit, '--', file);
    const lines = Array.from(diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm),
      ([, first, count = '1']) => [Number(first), Number(first) + Number(count) - 1])
      .filter(([first, last]) => last >= first);
    if (lines.length) ranges.set(file, lines);
  }
  return { commit, ranges };
}

export function summarizeDiff(map, diff, out) {
  const files = {};
  const totals = Object.fromEntries(['lines', 'statements', 'functions', 'branches'].map(name =>
    [name, { covered: 0, total: 0 }]));

  for (const [file, ranges] of diff.ranges) {
    const matches = (line) => ranges.some(([a, b]) => a <= line && b >= line);
    const hits = map.fileCoverageFor(file);
    const stats = {};
    const missing = {};
    const count = (metric, line, value) => {
      if (!matches(line)) return;
      const stat = stats[metric] ??= { covered: 0, total: 0 };
      const total = totals[metric];
      stat.total++;
      total.total++;
      if (value > 0) {
        stat.covered++;
        total.covered++;
      } else (missing[metric] ??= []).push(line);
    };
    for (const [line, n] of Object.entries(hits.getLineCoverage())) count('lines', Number(line), n);
    for (const [id, loc] of Object.entries(hits.statementMap)) count('statements', loc.start.line, hits.s[id]);
    for (const [id, fn] of Object.entries(hits.fnMap)) count('functions', fn.decl.start.line, hits.f[id]);
    for (const [id, branch] of Object.entries(hits.branchMap)) {
      for (const [i, n] of hits.b[id].entries()) {
        count('branches', branch.locations[i]?.start.line ?? branch.loc.start.line, n);
      }
    }
    files[file] = { ranges, stats, missing };
  }
  json(join(out, 'diff.json'), { base: diff.commit, totals, files });
  console.log('Changed start lines against', diff.commit, totals);
  return totals;
}
