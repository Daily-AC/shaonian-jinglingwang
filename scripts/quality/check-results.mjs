#!/usr/bin/env node
// Check both independent reports against the same checkout and Git baseline.
// A partial run, a stale success or a score from a different tree cannot pass.
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { join } from 'node:path';
import { changed } from './changes.mjs';
import { fingerprint, read, settings } from './inventory.mjs';
import { fullyCovered, mutationVerdict } from './thresholds.mjs';

const { values, all, suites, scope } = settings('verify', {
  coverage: { type: 'string', default: '.shots/quality/coverage' },
  mutation: { type: 'string', default: '.shots/quality/mutation' },
  base: { type: 'string' },
});
strictEqual(scope, 'repository', 'A focused run cannot certify a release.');
const current = fingerprint();
const diff = values.base ? changed(values.base, all) : null;
const gate = diff ? 'changed' : 'repository';

function completed(dir, name) {
  const result = read(join(dir, name));
  strictEqual(result.status, 'complete', 'Report has not completed');
  strictEqual(result.fingerprint, current, 'The source or tests have changed since measurement');
  deepStrictEqual(result.suites, suites, 'Test list does not match the checkout');
  ok(/^run-[a-z0-9]+\/report$/i.test(result.reportDir), 'Invalid report directory');
  const folder = join(dir, result.reportDir);
  deepStrictEqual(read(join(folder, name)), result, 'Summary is inconsistent with the report');
  return { result, folder };
}

const coverage = completed(values.coverage, 'run.json');
const mutation = completed(values.mutation, 'result.json');
const c = coverage.result;
const m = mutation.result;
strictEqual(c.scope, 'repository');
strictEqual(c.gate, gate);
strictEqual(m.scope, gate);
deepStrictEqual(c.targets, all);
const targets = diff ? [...diff.ranges].flatMap(([file, ranges]) =>
  ranges.map(([start, end]) => file + ':' + start + '-' + end)) : all;
deepStrictEqual(m.targets, targets, 'Mutation ranges do not match the checkout');
if (diff) {
  strictEqual(c.base, diff.commit);
  strictEqual(m.base, diff.commit);
  const delta = read(join(coverage.folder, 'diff.json'));
  strictEqual(delta.base, diff.commit);
  deepStrictEqual(delta.totals, c.delta);
  deepStrictEqual(Object.keys(delta.files), [...diff.ranges.keys()]);
  for (const [file, ranges] of diff.ranges) deepStrictEqual(delta.files[file].ranges, ranges);
}
const raw = read(join(mutation.folder, 'mutation.json'));
const score = mutationVerdict(Object.values(raw.files).flatMap(f => f.mutants));
deepStrictEqual(score.counts, m.counts);
strictEqual(score.total, m.total);
strictEqual(score.killed, m.killed);
const stats = diff ? c.delta : c.summary;
const report = { gate, base: diff?.commit, tests: c.tests.tests, coverage: stats, mutation: score };
console.log(JSON.stringify(report, null, 2));
ok(c.tests.passed && c.ok && fullyCovered(stats), 'Coverage is below target');
ok(m.ok && score.ok, 'Strict mutation score is below target');
console.log('Verified matching reports for ' + current);
